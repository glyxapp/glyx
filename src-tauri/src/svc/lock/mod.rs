//! App lock (docs/app-lock.md): locks that Glyx's own apps share through `host.lock` rather than
//! each making its own. Two of them, apart, per plugin:
//!
//! - **the app's lock**: on or off; while on, nothing of the app shows until it is opened
//!   (`unlock`), for `autoLock` minutes (0: until locked again), in memory only, so a new run of
//!   Glyx starts locked;
//! - **item locks**: the items the user locked one by one (an Authenticator code), kept here, not
//!   by the app. One shows only within a pass of its own (`reveal`), `passSeconds` long, whether
//!   the app's lock is on, open or closed; a reveal opens that item and nothing else.
//!
//! Either is opened one of two **ways**, as the user set them up: Windows Hello (PIN, finger or
//! face of Windows), or Glyx's own PIN, which the shell asks for in a dialog of its own (the page
//! never sees it). Both open one **vault key** (vault.rs), random, wrapped once for each way: what
//! the app keeps is sealed with it while the app's lock is on, and a locked item always. The app
//! does the sealing (`Change`); the lock says what, and with which key.
//!
//! Kept in Credential Manager, `Glyx/<plugin>/@lock/config`: on, autoLock, passSeconds, the locked
//! items, the check blob, the wrapped keys, and the PIN's wrong tries. The lock only says when;
//! what is withheld is the host's part for each app (otp.rs gives no code), so a page can never
//! open what it was not given.

pub mod hello;
pub mod vault;

use std::collections::{BTreeSet, HashMap};
use std::sync::{Mutex, OnceLock};

use serde_json::{json, Value};

use hello::{Hello, Presence};
use vault::{Key, CHALLENGE, PIN_ROUNDS};

/// The choices of `autoLock`, in minutes; 0 is until locked by hand or Glyx quits.
pub const AUTO_LOCK: &[u32] = &[0, 1, 5, 15, 60];
const DEFAULT_AUTO: u32 = 5;
/// The choices of `passSeconds`: how long a revealed item shows.
pub const PASS_SECONDS: &[u32] = &[10, 30, 60, 300];
const DEFAULT_PASS: u32 = 30;
/// Items an app may lock, and the length of an item's name.
const MAX_ITEMS: usize = 500;
const MAX_ITEM: usize = 64;
/// A PIN of Glyx: 6 to 32 characters (digits, or a passphrase).
pub const PIN_MIN: usize = 6;
const PIN_MAX: usize = 32;
/// Wrong PINs before each further one waits: 30 s, then twice as long each time, at most an hour.
const FREE_TRIES: u32 = 5;
const WAIT_MS: u64 = 30_000;
const WAIT_MAX_MS: u64 = 3_600_000;

/// How the user opens a lock this time.
#[derive(Clone, PartialEq, Eq)]
pub enum Proof {
    Hello,
    Pin(String),
}

impl std::fmt::Debug for Proof {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Proof::Hello => "Hello",
            Proof::Pin(_) => "Pin(…)",
        })
    }
}

/// Where each plugin's lock is kept: Credential Manager, or a map in tests.
pub trait Kept: Send + Sync {
    fn get(&self, plugin: &str) -> Option<String>;
    fn put(&self, plugin: &str, value: Option<&str>) -> Result<(), String>;
    fn hello_name(&self, plugin: &str) -> String;
    /// The most `put` takes, in bytes.
    fn max(&self) -> usize {
        usize::MAX
    }
}

pub struct CredKept;

impl Kept for CredKept {
    fn get(&self, plugin: &str) -> Option<String> {
        super::secret::records(plugin, "lock").into_iter().find(|(id, _)| id == "config").map(|(_, v)| v)
    }
    fn put(&self, plugin: &str, value: Option<&str>) -> Result<(), String> {
        match value {
            Some(v) => super::secret::record_set(plugin, "lock", "config", v),
            None => super::secret::record_delete(plugin, "lock", "config"),
        }
    }
    fn hello_name(&self, plugin: &str) -> String {
        super::secret::hello_name(plugin)
    }
    fn max(&self) -> usize {
        super::secret::record_max()
    }
}

/// The vault key wrapped for Glyx's PIN.
#[derive(Clone, Default)]
struct PinWrap {
    salt: String,
    rounds: u32,
    blob: String,
}

#[derive(Default)]
struct State {
    loaded: bool,
    on: bool,
    auto: u32,
    pass: u32,
    /// Sealed with the vault key: there is a vault, and this tells its key from another.
    check: Option<String>,
    /// The vault key wrapped for each way that is set up.
    hello: Option<String>,
    pin: Option<PinWrap>,
    /// Wrong PINs in a row, and when the next try may be made (ms).
    fails: u32,
    wait_until: u64,
    items: BTreeSet<String>,
    /// The app's lock: the vault key while open, and until when (ms; u64::MAX for "until locked").
    key: Option<Key>,
    until: u64,
    /// Revealed items: until when, with the key that opens that item alone.
    passes: HashMap<String, (u64, Key)>,
}

impl State {
    fn open(&self, now: u64) -> bool {
        self.on && self.key.is_some() && now < self.until
    }
    fn tidy(&mut self, now: u64) {
        if !self.open(now) {
            self.key = None;
        }
        self.passes.retain(|_, (t, _)| *t > now);
    }
    fn open_until(&self, now: u64) -> u64 {
        if self.auto == 0 { u64::MAX } else { now + self.auto as u64 * 60_000 }
    }
    /// Whether anything is sealed: the app's lock on, or an item locked.
    fn sealing(&self) -> bool {
        self.on || !self.items.is_empty()
    }
}

/// What the app is to seal: everything while the app's lock is on, else its locked items; the
/// rest is kept as it is. Sealing again with `key` what is sealed already changes nothing.
pub struct Change<'a> {
    pub key: &'a Key,
    pub app: bool,
    pub items: &'a BTreeSet<String>,
}

impl Change<'_> {
    pub fn sealed(&self, item: &str) -> bool {
        self.app || self.items.contains(item)
    }
}

pub struct Locks<K: Kept, P: Presence> {
    kept: K,
    hello: P,
    rounds: u32,
    state: Mutex<HashMap<String, State>>,
}

fn item_ok(item: &str) -> Result<(), String> {
    if item.is_empty() || item.len() > MAX_ITEM {
        return Err(format!("an item is 1 to {MAX_ITEM} characters"));
    }
    Ok(())
}

pub fn pin_ok(pin: &str) -> Result<(), String> {
    let n = pin.chars().count();
    if !(PIN_MIN..=PIN_MAX).contains(&n) {
        return Err(format!("a PIN is {PIN_MIN} to {PIN_MAX} characters"));
    }
    Ok(())
}

fn b64(b: &[u8]) -> String {
    use base64::Engine as _;
    base64::engine::general_purpose::STANDARD.encode(b)
}

fn unb64(s: &str) -> Vec<u8> {
    use base64::Engine as _;
    base64::engine::general_purpose::STANDARD.decode(s).unwrap_or_default()
}

/// What a change of the vault leaves to save once the app's data is sealed as it should be.
#[derive(Default)]
struct Saved {
    check: Option<String>,
    hello: Option<Option<String>>,
    pin: Option<Option<PinWrap>>,
}

impl<K: Kept, P: Presence> Locks<K, P> {
    pub fn new(kept: K, hello: P) -> Self {
        Self::with_rounds(kept, hello, PIN_ROUNDS)
    }

    /// With fewer PBKDF2 rounds: tests only, where 600 000 a try would be slow.
    pub fn with_rounds(kept: K, hello: P, rounds: u32) -> Self {
        Self { kept, hello, rounds, state: Mutex::new(HashMap::new()) }
    }

    fn with<T>(&self, plugin: &str, f: impl FnOnce(&mut State) -> T) -> T {
        let mut all = self.state.lock().unwrap();
        let s = all.entry(plugin.to_string()).or_default();
        if !s.loaded {
            s.loaded = true;
            s.auto = DEFAULT_AUTO;
            s.pass = DEFAULT_PASS;
            if let Some(v) = self.kept.get(plugin).and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
                let n = |k: &str| v.get(k).and_then(Value::as_u64);
                let st = |k: &str| v.get(k).and_then(Value::as_str).map(String::from);
                s.on = v.get("on").and_then(Value::as_bool).unwrap_or(false);
                s.check = st("check");
                s.auto = n("autoLock").map(|m| m as u32).filter(|m| AUTO_LOCK.contains(m)).unwrap_or(DEFAULT_AUTO);
                s.pass = n("passSeconds").map(|m| m as u32).filter(|m| PASS_SECONDS.contains(m)).unwrap_or(DEFAULT_PASS);
                s.items = v.get("items").and_then(Value::as_array).into_iter().flatten().filter_map(|i| i.as_str().map(String::from)).collect();
                s.hello = v.pointer("/ways/hello").and_then(Value::as_str).map(String::from);
                s.pin = v.pointer("/ways/pin").and_then(|p| {
                    Some(PinWrap { salt: p.get("salt")?.as_str()?.into(), rounds: p.get("rounds")?.as_u64()? as u32, blob: p.get("blob")?.as_str()?.into() })
                });
                s.fails = n("fails").unwrap_or(0) as u32;
                s.wait_until = n("waitUntil").unwrap_or(0);
                // Before PINs (v2) the vault key was Windows Hello's own: it is its own wrap.
                if s.check.is_some() && s.hello.is_none() && s.pin.is_none() && v.get("v").and_then(Value::as_u64) == Some(2) {
                    s.hello = Some(String::new());
                }
            }
        }
        f(s)
    }

    fn save(&self, plugin: &str, s: &State) -> Result<(), String> {
        self.kept.put(plugin, Some(&Self::text(s, &s.items)))
    }

    /// The lock as it is kept, with `items` as its locked items.
    fn text(s: &State, items: &BTreeSet<String>) -> String {
        let pin = s.pin.as_ref().map(|p| json!({ "salt": p.salt, "rounds": p.rounds, "blob": p.blob }));
        let v = json!({
            "v": 3, "on": s.on, "autoLock": s.auto, "passSeconds": s.pass, "items": items,
            "check": s.check, "ways": { "hello": s.hello, "pin": pin },
            "fails": s.fails, "waitUntil": s.wait_until,
        });
        v.to_string()
    }

    /// Windows Hello's wrapping key, made the first time with two signatures that must be the
    /// same, or nothing wrapped with it could be opened again.
    fn hello_key(&self, plugin: &str, first: bool) -> Result<Key, String> {
        let name = self.kept.hello_name(plugin);
        let sig = self.hello.sign(&name, CHALLENGE, first)?;
        if first && self.hello.sign(&name, CHALLENGE, false)? != sig {
            return Err("Windows Hello's key signs differently each time on this PC, so it cannot lock the app's data".into());
        }
        Ok(Key::from_signature(&sig))
    }

    /// The vault key, opened the way `proof` says. Asked outside the state's lock: Windows Hello
    /// waits for the user, and a PIN's rounds take a moment; the pages' calls go on meanwhile.
    fn open_vault(&self, plugin: &str, proof: &Proof, now: u64) -> Result<Key, String> {
        let (check, hello, pin, wait) = self.with(plugin, |s| (s.check.clone(), s.hello.clone(), s.pin.clone(), s.wait_until));
        let check = check.ok_or("no lock is set up yet")?;
        let key = match proof {
            Proof::Hello => {
                let wrap = hello.ok_or("Windows Hello is not one of this lock's ways: use the PIN")?;
                let w = self.hello_key(plugin, false)?;
                // v2: Windows Hello's key was the vault key.
                if wrap.is_empty() { Some(w) } else { w.unwrap_key(&wrap) }
            }
            Proof::Pin(p) => {
                let wrap = pin.ok_or("no PIN is set up for this lock: use Windows Hello")?;
                if now < wait {
                    return Err(format!("too many wrong PINs: try again in {} s", (wait - now).div_ceil(1000)));
                }
                Key::from_pin(p, &unb64(&wrap.salt), wrap.rounds).unwrap_key(&wrap.blob)
            }
        };
        match key.filter(|k| k.fits(&check)) {
            Some(k) => {
                if matches!(proof, Proof::Pin(_)) {
                    self.with(plugin, |s| {
                        if s.fails > 0 {
                            s.fails = 0;
                            s.wait_until = 0;
                            let _ = self.save(plugin, s);
                        }
                    });
                }
                Ok(k)
            }
            None if matches!(proof, Proof::Pin(_)) => {
                let left = self.with(plugin, |s| {
                    s.fails += 1;
                    if s.fails >= FREE_TRIES {
                        let wait = WAIT_MS.saturating_mul(1 << (s.fails - FREE_TRIES).min(16)).min(WAIT_MAX_MS);
                        s.wait_until = now + wait;
                    }
                    let _ = self.save(plugin, s);
                    FREE_TRIES.saturating_sub(s.fails)
                });
                Err(if left > 0 { format!("wrong PIN ({left} tries before a wait)") } else { "wrong PIN".to_string() })
            }
            None => Err("Windows Hello gave another key than the one the lock was set with".into()),
        }
    }

    /// The vault key to seal with: opened when there is a vault; else a new one, wrapped for
    /// Windows Hello (`proof` Hello) — a PIN is set up with `set_pin`, where it is typed twice.
    fn vault_for(&self, plugin: &str, proof: &Proof, now: u64) -> Result<(Key, Saved), String> {
        if self.with(plugin, |s| s.check.is_some()) {
            return Ok((self.open_vault(plugin, proof, now)?, Saved::default()));
        }
        if *proof != Proof::Hello {
            return Err("set up a PIN first".into());
        }
        if !self.hello.available() {
            return Err("Windows Hello is not set up on this PC: set up a PIN of Glyx to lock".into());
        }
        let key = Key::new_random()?;
        let wrap = self.hello_key(plugin, true)?.wrap(&key)?;
        Ok((key.clone(), Saved { check: Some(key.check()?), hello: Some(Some(wrap)), pin: None }))
    }

    fn keep(s: &mut State, saved: Saved) {
        if let Some(c) = saved.check {
            s.check = Some(c);
        }
        if let Some(h) = saved.hello {
            s.hello = h;
        }
        if let Some(p) = saved.pin {
            s.pin = p;
        }
    }

    /// The way a page means when it says none: Windows Hello when it is one of the ways and set
    /// up on this PC, else the PIN.
    pub fn default_way(&self, plugin: &str) -> &'static str {
        let hello = self.with(plugin, |s| s.hello.is_some() || s.check.is_none());
        if hello && self.hello.available() { "hello" } else { "pin" }
    }

    /// What a page sees of the locks.
    pub fn status(&self, plugin: &str, now: u64) -> Value {
        let available = self.hello.available();
        let way = self.default_way(plugin);
        self.with(plugin, |s| {
            s.tidy(now);
            let open = s.open(now);
            json!({
                "available": available, "on": s.on, "unlocked": open,
                "until": if open && s.until != u64::MAX { Some(s.until) } else { None },
                "autoLock": s.auto, "passSeconds": s.pass,
                "items": s.items,
                "revealed": s.passes.iter().map(|(i, (t, _))| (i.clone(), json!(t))).collect::<serde_json::Map<_, _>>(),
                // The ways it opens: Windows Hello (and whether it works on this PC now), Glyx's PIN.
                "ways": { "hello": s.hello.is_some(), "pin": s.pin.is_some() },
                "way": way,
                "pinWait": if now < s.wait_until { Some((s.wait_until - now).div_ceil(1000)) } else { None },
            })
        })
    }

    pub fn app_on(&self, plugin: &str) -> bool {
        self.with(plugin, |s| s.on)
    }

    /// The vault key while the app's lock is on and open.
    pub fn app_key(&self, plugin: &str, now: u64) -> Option<Key> {
        self.with(plugin, |s| {
            s.tidy(now);
            s.key.clone()
        })
    }

    pub fn locked_item(&self, plugin: &str, item: &str) -> bool {
        self.with(plugin, |s| s.items.contains(item))
    }

    /// The vault key for `item` alone, within its pass.
    pub fn pass_key(&self, plugin: &str, item: &str, now: u64) -> Option<Key> {
        self.with(plugin, |s| {
            s.tidy(now);
            s.passes.get(item).map(|(_, k)| k.clone())
        })
    }

    /// Opens the app's lock for its minutes. Nothing to open, nothing asked.
    pub fn unlock(&self, plugin: &str, proof: &Proof, now: u64) -> Result<(), String> {
        if !self.app_on(plugin) {
            return Ok(());
        }
        let key = self.open_vault(plugin, proof, now)?;
        self.with(plugin, |s| {
            s.until = s.open_until(now);
            s.key = Some(key);
        });
        Ok(())
    }

    /// Lets one locked item show for `passSeconds`. The app's lock stays as it is: closed, the
    /// item shows and nothing else.
    pub fn reveal(&self, plugin: &str, item: &str, proof: &Proof, now: u64) -> Result<(), String> {
        item_ok(item)?;
        if !self.locked_item(plugin, item) {
            return Err("this item has no lock of its own".into());
        }
        let key = self.open_vault(plugin, proof, now)?;
        self.with(plugin, |s| {
            let until = now + s.pass as u64 * 1000;
            s.passes.insert(item.to_string(), (until, key));
        });
        Ok(())
    }

    /// Closes the app's lock and every pass.
    pub fn lock(&self, plugin: &str) {
        self.with(plugin, |s| {
            s.key = None;
            s.until = 0;
            s.passes.clear();
        })
    }

    /// The minutes the app's lock stays open, and the seconds a revealed item shows.
    pub fn set_times(&self, plugin: &str, auto: Option<u32>, pass: Option<u32>, now: u64) -> Result<(), String> {
        if auto.is_some_and(|m| !AUTO_LOCK.contains(&m)) {
            return Err(format!("autoLock is one of {AUTO_LOCK:?} minutes"));
        }
        if pass.is_some_and(|p| !PASS_SECONDS.contains(&p)) {
            return Err(format!("passSeconds is one of {PASS_SECONDS:?}"));
        }
        self.with(plugin, |s| {
            if let Some(m) = auto {
                s.auto = m;
                if s.open(now) {
                    s.until = s.open_until(now);
                }
            }
            if let Some(p) = pass {
                s.pass = p;
            }
            self.save(plugin, s)
        })
    }

    /// Turns the app's lock on or off; `apply` seals or opens the app's data as `Change` says
    /// before the lock is saved, so a failure leaves it as it was.
    pub fn set_app(&self, plugin: &str, on: bool, proof: &Proof, now: u64, apply: impl FnOnce(&Change) -> Result<(), String>) -> Result<(), String> {
        if self.app_on(plugin) == on {
            return Ok(());
        }
        let (key, saved) = self.vault_for(plugin, proof, now)?;
        let items = self.with(plugin, |s| s.items.clone());
        apply(&Change { key: &key, app: on, items: &items })?;
        self.with(plugin, |s| {
            Self::keep(s, saved);
            s.on = on;
            if on {
                s.until = s.open_until(now);
                s.key = Some(key);
            } else {
                s.key = None;
                s.until = 0;
            }
            self.save(plugin, s)
        })?;
        self.forget_if_unused(plugin);
        Ok(())
    }

    /// Puts one item under a lock of its own, or takes it off; both ask the user (the vault key
    /// seals it, and taking it off is theirs to do). `apply` seals or opens it.
    pub fn set_item(&self, plugin: &str, item: &str, on: bool, proof: &Proof, now: u64, apply: impl FnOnce(&Change) -> Result<(), String>) -> Result<(), String> {
        item_ok(item)?;
        if self.locked_item(plugin, item) == on {
            return Ok(());
        }
        if on && self.with(plugin, |s| s.items.len()) >= MAX_ITEMS {
            return Err(format!("at most {MAX_ITEMS} items can be locked"));
        }
        let (key, saved) = self.vault_for(plugin, proof, now)?;
        let (app, mut items) = self.with(plugin, |s| (s.on, s.items.clone()));
        if on {
            items.insert(item.to_string());
        } else {
            items.remove(item);
        }
        // Whether the lock still fits where it is kept, asked before anything is sealed: the list
        // of items is part of one record of a few kilobytes. Found out after `apply`, the item
        // was sealed and the list not saved, so after a restart it was locked with no lock of
        // its own to open it by. What a vault just made adds is counted in.
        let made = saved.check.as_ref().map_or(0, String::len)
            + saved.hello.iter().flatten().map(String::len).sum::<usize>()
            + saved.pin.iter().flatten().map(|p| p.salt.len() + p.blob.len() + 32).sum::<usize>();
        if on && self.with(plugin, |s| Self::text(s, &items).len()) + made > self.kept.max() {
            return Err("no more items can have a lock of their own: take one off another item first".into());
        }
        apply(&Change { key: &key, app, items: &items })?;
        self.with(plugin, |s| {
            Self::keep(s, saved);
            s.items = items;
            s.passes.remove(item);
            self.save(plugin, s)
        })?;
        self.forget_if_unused(plugin);
        Ok(())
    }

    /// An item gone from the app (an account removed): its lock goes with it, nothing asked.
    pub fn drop_item(&self, plugin: &str, item: &str) -> Result<(), String> {
        let had = self.with(plugin, |s| {
            s.passes.remove(item);
            s.items.remove(item)
        });
        if had {
            self.with(plugin, |s| self.save(plugin, s))?;
            self.forget_if_unused(plugin);
        }
        Ok(())
    }

    /// Sets Glyx's PIN (typed twice in the shell's dialog): a new vault wrapped for it alone when
    /// there is none, else the vault opened the way `proof` says (Windows Hello, or the PIN it had)
    /// and wrapped for the new PIN as well.
    pub fn set_pin(&self, plugin: &str, pin: &str, proof: Option<&Proof>, now: u64) -> Result<(), String> {
        pin_ok(pin)?;
        let key = match (self.with(plugin, |s| s.check.is_some()), proof) {
            (true, Some(p)) => self.open_vault(plugin, p, now)?,
            (true, None) => return Err("open the lock first, with Windows Hello or the PIN it has".into()),
            (false, _) => Key::new_random()?,
        };
        let salt = vault::random::<16>()?;
        let wrap = PinWrap { salt: b64(&salt), rounds: self.rounds, blob: Key::from_pin(pin, &salt, self.rounds).wrap(&key)? };
        let check = key.check()?;
        self.with(plugin, |s| {
            if s.check.is_none() {
                s.check = Some(check);
            }
            s.pin = Some(wrap);
            s.fails = 0;
            s.wait_until = 0;
            self.save(plugin, s)
        })
    }

    /// Adds Windows Hello as a way, the vault opened by its PIN; or takes it away.
    pub fn set_hello(&self, plugin: &str, on: bool, proof: &Proof, now: u64) -> Result<(), String> {
        let (has, check) = self.with(plugin, |s| (s.hello.is_some(), s.check.is_some()));
        if has == on {
            return Ok(());
        }
        if on {
            if !self.hello.available() {
                return Err("Windows Hello is not set up on this PC".into());
            }
            let key = if check { self.open_vault(plugin, proof, now)? } else { Key::new_random()? };
            let wrap = self.hello_key(plugin, true)?.wrap(&key)?;
            let c = key.check()?;
            self.with(plugin, |s| {
                if s.check.is_none() {
                    s.check = Some(c);
                }
                s.hello = Some(wrap);
                self.save(plugin, s)
            })
        } else {
            self.drop_way(plugin, proof, now, |s| s.hello = None)?;
            self.hello.forget(&self.kept.hello_name(plugin));
            Ok(())
        }
    }

    /// Takes Glyx's PIN away as a way.
    pub fn remove_pin(&self, plugin: &str, proof: &Proof, now: u64) -> Result<(), String> {
        if self.with(plugin, |s| s.pin.is_none()) {
            return Ok(());
        }
        self.drop_way(plugin, proof, now, |s| s.pin = None)
    }

    /// Takes a way away, the user's to do (`proof`): never the last while something is sealed,
    /// which could not be opened again; with none left and nothing sealed, the vault goes.
    fn drop_way(&self, plugin: &str, proof: &Proof, now: u64, take: impl FnOnce(&mut State)) -> Result<(), String> {
        self.open_vault(plugin, proof, now)?;
        self.with(plugin, |s| {
            let ways = s.hello.is_some() as u8 + s.pin.is_some() as u8;
            if ways <= 1 && s.sealing() {
                return Err("this is the only way to open what is locked: turn the locks off first, or set up another way".to_string());
            }
            take(s);
            if s.hello.is_none() && s.pin.is_none() {
                s.check = None;
            }
            self.save(plugin, s)
        })
    }

    /// With no lock left and no PIN set up, nothing is sealed and nothing will be: the vault, its
    /// Windows Hello key and the check go. A PIN the user set up stays, for the next lock.
    fn forget_if_unused(&self, plugin: &str) {
        let unused = self.with(plugin, |s| {
            let unused = !s.sealing() && s.pin.is_none() && s.check.is_some();
            if unused {
                s.check = None;
                s.hello = None;
                let _ = self.save(plugin, s);
            }
            unused
        });
        if unused {
            self.hello.forget(&self.kept.hello_name(plugin));
        }
    }
}

/// The one lock service of the app.
pub fn locks() -> &'static Locks<CredKept, Hello> {
    static LOCKS: OnceLock<Locks<CredKept, Hello>> = OnceLock::new();
    LOCKS.get_or_init(|| Locks::new(CredKept, Hello::new()))
}

#[cfg(test)]
pub mod tests;
