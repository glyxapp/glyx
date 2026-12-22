use super::*;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

#[derive(Default)]
pub struct MapKept(pub Mutex<HashMap<String, String>>);

impl Kept for MapKept {
    fn get(&self, plugin: &str) -> Option<String> {
        self.0.lock().unwrap().get(plugin).cloned()
    }
    fn put(&self, plugin: &str, value: Option<&str>) -> Result<(), String> {
        match value {
            Some(v) => self.0.lock().unwrap().insert(plugin.into(), v.into()),
            None => self.0.lock().unwrap().remove(plugin),
        };
        Ok(())
    }
    fn hello_name(&self, plugin: &str) -> String {
        format!("test/{plugin}")
    }
}

/// Windows Hello as a test wants it: signs with a key of its own, counts how often it asked,
/// and can be told the user cancels or that each signature differs.
#[derive(Default)]
pub struct FakeHello {
    pub asked: AtomicUsize,
    pub cancel: AtomicBool,
    pub random: AtomicBool,
    pub gone: AtomicBool,
    pub missing: AtomicBool,
    made: AtomicBool,
}

impl Presence for FakeHello {
    fn available(&self) -> bool {
        !self.missing.load(Ordering::SeqCst)
    }
    fn sign(&self, name: &str, msg: &[u8], create: bool) -> Result<Vec<u8>, String> {
        if !self.made.load(Ordering::SeqCst) || self.gone.load(Ordering::SeqCst) {
            if !create {
                return Err("Windows Hello's key is gone".into());
            }
            self.made.store(true, Ordering::SeqCst);
            self.gone.store(false, Ordering::SeqCst);
        }
        let n = self.asked.fetch_add(1, Ordering::SeqCst);
        if self.cancel.load(Ordering::SeqCst) {
            return Err("Windows Hello was cancelled".into());
        }
        let salt = if self.random.load(Ordering::SeqCst) { n.to_string() } else { String::new() };
        Ok([name.as_bytes(), msg, salt.as_bytes()].concat())
    }
    fn forget(&self, _: &str) {
        self.made.store(false, Ordering::SeqCst);
    }
}

const P: &str = "glyx.authenticator";
const H: &Proof = &Proof::Hello;

fn locks() -> Locks<MapKept, FakeHello> {
    Locks::with_rounds(MapKept::default(), FakeHello::default(), 10)
}

/// Locks on a PC without Windows Hello (a Remote Desktop session, no PIN set up).
fn no_hello() -> Locks<MapKept, FakeHello> {
    let l = locks();
    l.hello.missing.store(true, Ordering::SeqCst);
    l
}

fn pin(p: &str) -> Proof {
    Proof::Pin(p.into())
}

fn asked(l: &Locks<MapKept, FakeHello>) -> usize {
    l.hello.asked.load(Ordering::SeqCst)
}

/// What `apply` was told, as (app, sealed items).
fn seen(c: &Change) -> (bool, Vec<String>) {
    (c.app, c.items.iter().cloned().collect())
}

fn ok(_: &Change) -> Result<(), String> {
    Ok(())
}

#[test]
fn off_by_default_nothing_to_open_and_nothing_asked() {
    let l = locks();
    let s = l.status(P, 0);
    assert_eq!((s["on"].as_bool(), s["unlocked"].as_bool(), s["autoLock"].as_u64(), s["passSeconds"].as_u64()), (Some(false), Some(false), Some(5), Some(30)));
    assert_eq!((s["items"].clone(), s["ways"].clone(), s["way"].clone()), (json!([]), json!({ "hello": false, "pin": false }), json!("hello")));
    l.unlock(P, H, 0).unwrap();
    assert_eq!(asked(&l), 0, "no lock, nothing asked");
    assert!(l.reveal(P, "a", H, 0).unwrap_err().contains("no lock"), "only a locked item is revealed");
    assert_eq!(no_hello().status(P, 0)["way"], "pin", "without Windows Hello, the PIN");
}

#[test]
fn the_apps_lock_opens_for_its_minutes_and_a_new_run_starts_closed() {
    let l = locks();
    let mut told = None;
    l.set_app(P, true, H, 0, |c| {
        told = Some((seen(c), c.key.clone()));
        Ok(())
    })
    .unwrap();
    let ((app, items), key) = told.unwrap();
    assert!(app && items.is_empty());
    assert_eq!(asked(&l), 2, "made, then signed twice to see it signs the same");
    assert_eq!(l.status(P, 0)["ways"], json!({ "hello": true, "pin": false }));
    assert_eq!(l.app_key(P, 1000), Some(key.clone()), "open right after");
    assert!(l.app_key(P, 5 * 60_000).is_none(), "closed after autoLock minutes");
    l.unlock(P, H, 6 * 60_000).unwrap();
    assert_eq!(asked(&l), 3, "one Windows Hello to open it again");
    assert_eq!(l.app_key(P, 6 * 60_000), Some(key.clone()));
    l.lock(P);
    assert!(l.app_key(P, 6 * 60_000).is_none(), "closed by hand");

    let kept = MapKept(Mutex::new(l.kept.0.lock().unwrap().clone()));
    let again = Locks::with_rounds(kept, FakeHello { made: AtomicBool::new(true), ..Default::default() }, 10);
    assert_eq!((again.status(P, 0)["on"].as_bool(), again.status(P, 0)["unlocked"].as_bool()), (Some(true), Some(false)));
    again.unlock(P, H, 0).unwrap();
    assert_eq!(again.app_key(P, 0), Some(key));
}

#[test]
fn an_items_lock_is_its_own_and_a_reveal_opens_that_item_and_nothing_else() {
    let l = locks();
    l.set_app(P, true, H, 0, ok).unwrap();
    l.lock(P);
    let mut told = None;
    l.set_item(P, "bank", true, H, 0, |c| {
        told = Some(seen(c));
        Ok(())
    })
    .unwrap();
    assert_eq!(told.unwrap(), (true, vec!["bank".to_string()]));
    assert!(l.app_key(P, 0).is_none(), "locking an item does not open the app");
    assert_eq!(l.status(P, 0)["items"], json!(["bank"]));

    l.reveal(P, "bank", H, 1000).unwrap();
    assert!(l.pass_key(P, "bank", 1000).is_some());
    assert!(l.app_key(P, 1000).is_none(), "a reveal leaves the app's lock closed");
    assert!(l.pass_key(P, "mail", 1000).is_none());
    assert!(l.pass_key(P, "bank", 1000 + 30_000).is_none(), "for passSeconds");
    l.set_times(P, None, Some(10), 0).unwrap();
    l.reveal(P, "bank", H, 0).unwrap();
    assert!(l.pass_key(P, "bank", 9_999).is_some() && l.pass_key(P, "bank", 10_000).is_none());
    assert!(l.set_times(P, None, Some(7), 0).is_err());

    l.unlock(P, H, 20_000).unwrap();
    assert!(l.app_key(P, 20_000).is_some() && l.pass_key(P, "bank", 20_000).is_none(), "the app open does not reveal it");
    l.reveal(P, "bank", H, 20_000).unwrap();
    l.lock(P);
    assert!(l.pass_key(P, "bank", 20_000).is_none(), "closing the app closes the passes too");
}

#[test]
fn with_no_windows_hello_a_pin_of_glyx_sets_up_and_opens_both_locks() {
    let l = no_hello();
    assert!(l.set_app(P, true, H, 0, ok).unwrap_err().contains("PIN"), "no Windows Hello, no PIN yet");
    assert!(l.set_pin(P, "12345", None, 0).unwrap_err().contains("6 to 32"));
    l.set_pin(P, "246810", None, 0).unwrap();
    assert_eq!((l.status(P, 0)["ways"].clone(), l.status(P, 0)["way"].clone()), (json!({ "hello": false, "pin": true }), json!("pin")));
    let mut key = None;
    l.set_app(P, true, &pin("246810"), 0, |c| {
        key = Some(c.key.clone());
        Ok(())
    })
    .unwrap();
    l.lock(P);
    assert!(l.unlock(P, &pin("000000"), 0).unwrap_err().contains("wrong PIN"));
    l.unlock(P, &pin("246810"), 0).unwrap();
    assert_eq!(l.app_key(P, 0), key);
    l.set_item(P, "bank", true, &pin("246810"), 0, ok).unwrap();
    l.reveal(P, "bank", &pin("246810"), 0).unwrap();
    assert_eq!(l.pass_key(P, "bank", 0), key, "one vault key");
    assert_eq!(asked(&l), 0, "Windows Hello never asked");
    assert!(l.unlock(P, H, 0).unwrap_err().contains("not one of"), "Windows Hello is not a way of this lock");
}

#[test]
fn windows_hello_and_the_pin_open_the_same_vault_and_either_can_go_while_the_other_stays() {
    let l = locks();
    let mut key = None;
    l.set_app(P, true, H, 0, |c| {
        key = Some(c.key.clone());
        Ok(())
    })
    .unwrap();
    assert!(l.set_pin(P, "135790", None, 0).is_err(), "a PIN for a lock already set: open it first");
    l.set_pin(P, "135790", Some(H), 0).unwrap();
    l.lock(P);
    l.unlock(P, &pin("135790"), 0).unwrap();
    assert_eq!(l.app_key(P, 0), key, "the PIN opens what Windows Hello sealed");
    // A new PIN, the old one as proof.
    l.set_pin(P, "975310", Some(&pin("135790")), 0).unwrap();
    l.lock(P);
    assert!(l.unlock(P, &pin("135790"), 0).is_err());
    l.unlock(P, &pin("975310"), 0).unwrap();
    // Windows Hello away: the PIN alone opens it, and the last way stays while something is sealed.
    l.set_hello(P, false, &pin("975310"), 0).unwrap();
    assert_eq!(l.status(P, 0)["ways"], json!({ "hello": false, "pin": true }));
    assert!(!l.hello.made.load(Ordering::SeqCst), "its key is forgotten");
    assert!(l.remove_pin(P, &pin("975310"), 0).unwrap_err().contains("only way"));
    // Back: Windows Hello wraps the same vault key.
    l.set_hello(P, true, &pin("975310"), 0).unwrap();
    l.lock(P);
    l.unlock(P, H, 0).unwrap();
    assert_eq!(l.app_key(P, 0), key);
    l.remove_pin(P, H, 0).unwrap();
    assert_eq!(l.status(P, 0)["ways"], json!({ "hello": true, "pin": false }));
}

#[test]
fn wrong_pins_wait_longer_each_time_and_a_right_one_clears_them() {
    let l = no_hello();
    l.set_pin(P, "112233", None, 0).unwrap();
    l.set_app(P, true, &pin("112233"), 0, ok).unwrap();
    for i in 1..=4 {
        let e = l.unlock(P, &pin("999999"), 0).unwrap_err();
        assert!(e.contains(&format!("{} tries", 5 - i)), "{e}");
    }
    assert!(l.unlock(P, &pin("999999"), 0).is_err());
    let e = l.unlock(P, &pin("112233"), 1000).unwrap_err();
    assert!(e.contains("try again in 29 s"), "even the right PIN waits: {e}");
    assert_eq!(l.status(P, 1000)["pinWait"], 29);
    assert!(l.unlock(P, &pin("999999"), 30_000).is_err());
    assert!(l.unlock(P, &pin("112233"), 60_000).unwrap_err().contains("try again"), "twice as long after the next");
    // Kept: a new run waits too.
    let kept = MapKept(Mutex::new(l.kept.0.lock().unwrap().clone()));
    let again = Locks::with_rounds(kept, FakeHello::default(), 10);
    assert!(again.unlock(P, &pin("112233"), 60_000).is_err());
    again.unlock(P, &pin("112233"), 30_000 + 60_000).unwrap();
    assert_eq!(again.status(P, 100_000)["pinWait"], Value::Null);
    assert!(again.lock_and_try(P, "999999").unwrap_err().contains("4 tries"), "counted from nothing again");
}

impl<K: Kept, P2: Presence> Locks<K, P2> {
    fn lock_and_try(&self, plugin: &str, p: &str) -> Result<(), String> {
        self.lock(plugin);
        self.unlock(plugin, &Proof::Pin(p.into()), 200_000)
    }
}

#[test]
fn an_item_can_be_locked_with_the_apps_lock_off_and_the_vault_key_is_the_same_for_both() {
    let l = locks();
    let mut keys = Vec::new();
    l.set_item(P, "bank", true, H, 0, |c| {
        assert_eq!(seen(c), (false, vec!["bank".to_string()]));
        keys.push(c.key.clone());
        Ok(())
    })
    .unwrap();
    assert_eq!(l.status(P, 0)["on"], false);
    l.set_app(P, true, H, 0, |c| {
        keys.push(c.key.clone());
        Ok(())
    })
    .unwrap();
    assert_eq!(keys[0], keys[1], "one vault key: what an item sealed opens with the app's");
    assert_eq!(asked(&l), 3, "two signatures the first time, one after");
}

#[test]
fn the_last_lock_off_forgets_the_vault_unless_a_pin_was_set_up() {
    let l = locks();
    l.set_item(P, "bank", true, H, 0, ok).unwrap();
    let before = asked(&l);
    let mut told = None;
    l.set_item(P, "bank", false, H, 0, |c| {
        told = Some(seen(c));
        Ok(())
    })
    .unwrap();
    assert_eq!(asked(&l), before + 1, "taking a lock off asks");
    assert_eq!(told.unwrap(), (false, vec![]));
    assert!(!l.hello.made.load(Ordering::SeqCst), "no lock left: Windows Hello's key is forgotten");
    assert!(serde_json::from_str::<Value>(&l.kept.get(P).unwrap()).unwrap()["check"].is_null(), "and the vault");

    l.set_item(P, "mail", true, H, 0, ok).unwrap();
    let before = asked(&l);
    l.drop_item(P, "mail").unwrap();
    assert_eq!(asked(&l), before, "an item whose account goes loses its lock, nothing asked");

    // A PIN set up stays for the next lock.
    let l = no_hello();
    l.set_pin(P, "123123", None, 0).unwrap();
    l.set_item(P, "bank", true, &pin("123123"), 0, ok).unwrap();
    l.set_item(P, "bank", false, &pin("123123"), 0, ok).unwrap();
    assert_eq!(l.status(P, 0)["ways"]["pin"], true);
}

#[test]
fn a_cancel_a_key_that_signs_differently_or_no_windows_hello_changes_nothing() {
    let l = locks();
    let mut called = false;
    l.hello.cancel.store(true, Ordering::SeqCst);
    assert!(l.set_app(P, true, H, 0, |_| { called = true; Ok(()) }).unwrap_err().contains("cancelled"));
    assert!(l.set_item(P, "bank", true, H, 0, |_| { called = true; Ok(()) }).is_err());
    l.hello.cancel.store(false, Ordering::SeqCst);
    l.hello.random.store(true, Ordering::SeqCst);
    assert!(l.set_app(P, true, H, 0, |_| { called = true; Ok(()) }).is_err());
    assert!(!called, "the data is never sealed with a key that cannot be had again");
    l.hello.random.store(false, Ordering::SeqCst);
    assert!(l.set_app(P, true, H, 0, |_| Err("disk full".into())).is_err(), "the app's own failure");
    assert_eq!(l.status(P, 0)["on"], false);
    assert!(l.kept.get(P).is_none());
    assert!(no_hello().set_item(P, "bank", true, H, 0, ok).unwrap_err().contains("not set up"));

    // Windows Hello set up again gives another key: it opens nothing; a PIN still does.
    let l = locks();
    l.set_app(P, true, H, 0, ok).unwrap();
    l.set_pin(P, "555666", Some(H), 0).unwrap();
    l.set_item(P, "bank", true, H, 0, ok).unwrap();
    l.lock(P);
    l.hello.gone.store(true, Ordering::SeqCst);
    l.hello.random.store(true, Ordering::SeqCst);
    assert!(l.unlock(P, H, 0).unwrap_err().contains("gone"));
    assert!(l.reveal(P, "bank", H, 0).unwrap_err().contains("gone"));
    l.unlock(P, &pin("555666"), 0).unwrap();
    assert!(l.app_key(P, 0).is_some(), "the PIN is a way back");
}

/// Kept as Credential Manager keeps it: a record of 2560 bytes at most.
#[derive(Default)]
struct SmallKept(MapKept);

impl Kept for SmallKept {
    fn get(&self, plugin: &str) -> Option<String> {
        self.0.get(plugin)
    }
    fn put(&self, plugin: &str, value: Option<&str>) -> Result<(), String> {
        match value {
            Some(v) if v.len() > self.max() => Err("a record is at most 2560 bytes".into()),
            _ => self.0.put(plugin, value),
        }
    }
    fn hello_name(&self, plugin: &str) -> String {
        self.0.hello_name(plugin)
    }
    fn max(&self) -> usize {
        2560
    }
}

#[test]
fn an_item_past_what_the_lock_can_keep_is_refused_before_it_is_sealed() {
    let l = Locks::with_rounds(SmallKept::default(), FakeHello::default(), 10);
    l.set_app(P, true, H, 0, ok).unwrap();
    l.set_pin(P, "246810", Some(H), 0).unwrap();
    // Accounts get a lock of their own one after another (ids of 20 hex digits, as the app's are).
    let mut sealed = Vec::new();
    let mut refused = None;
    for i in 0..200 {
        let item = format!("{i:020x}");
        let mut applied = false;
        let r = l.set_item(P, &item, true, H, 0, |_| {
            applied = true;
            Ok(())
        });
        match r {
            Ok(()) => sealed.push(item),
            Err(e) => {
                // Refused before anything was sealed: it was sealed first, and its lock then not kept.
                assert!(!applied, "{item} was sealed, then its lock was not kept: {e}");
                refused = Some(e);
                break;
            }
        }
    }
    assert!(refused.is_some_and(|e| e.contains("no more items")), "the record's size is reached well before 200 items");
    assert!(sealed.len() > 50, "{} items", sealed.len());
    // What is kept names every item that was sealed, and reads back after a restart.
    let kept = l.kept.get(P).unwrap();
    assert!(kept.len() <= 2560 && sealed.iter().all(|i| kept.contains(i.as_str())));
    assert!(sealed.iter().all(|i| l.locked_item(P, i)));
}
