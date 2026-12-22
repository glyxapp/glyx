//! The service as the app runs it, its rounds made by hand: two computers, each a store and a
//! service of its own, through a real glyx-sync started in the test.

use super::*;
use crate::svc::storage::Write;
use crate::svc::sync::client::tests::Host;

const P: &str = "glyx.test";

/// Where a computer's sync keys are kept, in memory.
#[derive(Default)]
struct MemVault(Mutex<Option<String>>);

impl Vault for MemVault {
    fn get(&self) -> Option<String> {
        self.0.lock().unwrap().clone()
    }

    fn set(&self, secret: &str) -> Result<(), String> {
        *self.0.lock().unwrap() = Some(secret.to_string());
        Ok(())
    }

    fn clear(&self) {
        *self.0.lock().unwrap() = None;
    }
}

/// The same keys for a service made again on the same computer (Glyx started again).
struct SameVault(Arc<MemVault>);

impl Vault for SameVault {
    fn get(&self) -> Option<String> {
        self.0.get()
    }

    fn set(&self, secret: &str) -> Result<(), String> {
        self.0.set(secret)
    }

    fn clear(&self) {
        self.0.clear();
    }
}

/// One computer.
struct Pc {
    dir: PathBuf,
    storage: Arc<Storage>,
    service: Arc<Service>,
    decls: Vec<Decl>,
}

impl Drop for Pc {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

impl Pc {
    fn new(test: &str, id: &str) -> Pc {
        let dir = std::env::temp_dir().join(format!("glyx-sync-service-{test}-{id}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let decls = crate::plugins::decls_from_raw(P, &json!({ "notes": { "scope": "plugin", "kind": "user", "shape": "map" } }));
        let storage = Arc::new(Storage::new(dir.join("data")));
        storage.declare(std::collections::HashMap::from([(P.to_string(), decls.clone())]));
        let service = Service::new(storage.clone(), &dir.join("data"), &dir.join("backup"), Box::new(MemVault::default()));
        let told = service.clone();
        storage.on_saved(Box::new(move |plugin, keys| told.note(plugin, keys)));
        Pc { dir, storage, service, decls }
    }

    fn write(&self, patch: Value) {
        self.storage.state_write(P, None, "notes", &self.decls[0], Write::Patch { patch, default: None }, 1).unwrap();
    }

    fn notes(&self) -> Value {
        self.storage.get(P, "notes")
    }

    /// What the log says was done, the oldest first.
    fn said(&self) -> Vec<String> {
        let log = self.service.log();
        log["entries"].as_array().unwrap().iter().rev().map(|e| format!("{} {} {}", e["what"].as_str().unwrap(), e["key"].as_str().unwrap(), e["by"].as_str().unwrap()).trim().to_string()).collect()
    }
}

#[test]
fn a_computer_that_holds_data_is_shown_what_joining_adds_and_what_is_done_is_logged() {
    let host = Host::start("service", |_| {});
    let (a, b) = (Pc::new("join", "a"), Pc::new("join", "b"));
    a.write(json!({ "x": 1 }));
    let recovery = a.service.start(&host.url, "OFFICE", None).unwrap();
    assert!(a.service.status()["review"].is_null(), "the first computer of a group has nothing to look at");
    a.service.round();
    assert_eq!(a.service.me(), Some((a.service.status()["member"]["device"].as_str().unwrap().to_string(), "OFFICE".to_string())));

    // B holds a note of its own: it is shown what joining adds, and nothing is merged meanwhile.
    b.write(json!({ "y": 2 }));
    b.service.join(&host.url, "HOME", "recovery", &recovery, "", None).unwrap();
    let status = b.service.status();
    assert_eq!((status["state"].as_str(), status["paused"].as_bool()), (Some("paused"), Some(true)));
    assert_eq!(status["review"], json!([{ "plugin": P, "add": 0, "both": 1, "send": 0, "same": 0 }]));
    b.service.round();
    a.service.round();
    assert_eq!((a.notes(), b.notes()), (json!({ "x": 1 }), json!({ "y": 2 })));
    // The user says go: both have both.
    b.service.pause(false);
    assert!(b.service.status()["review"].is_null());
    b.service.round();
    a.service.round();
    assert_eq!((a.notes(), b.notes()), (json!({ "x": 1, "y": 2 }), json!({ "x": 1, "y": 2 })));
    assert_eq!(a.said(), ["started  OFFICE", "sent notes", "device HOME recovery", "received notes HOME"]);
    assert_eq!(b.said(), ["joined  HOME", "resumed", "merged notes OFFICE", "sent notes"]);

    // B was away for longer than the others keep their notes of what they deleted for it. It
    // is said, what it holds is backed up, and it goes on by its index: a key it did not
    // change meanwhile is the others' as it is now, deletes and all.
    a.write(json!({ "x": null }));
    a.service.round();
    b.service.inner.lock().unwrap().last_ok = now_ms() - STALE_MS - 1000;
    b.service.round();
    assert_eq!(b.notes(), json!({ "y": 2 }));
    assert_eq!(b.said()[4..], ["stale", "received notes OFFICE"]);
    b.service.round();
    assert_eq!(b.said().len(), 6, "said once");

    // A computer that leaves forgets its keys; its data stays, and the other goes on.
    b.service.leave();
    assert!(b.service.me().is_none() && b.service.status()["state"] == "off");
    assert_eq!(b.notes(), json!({ "y": 2 }));
    assert!(!b.service.round());
}

#[test]
fn a_computer_that_comes_in_is_said_and_one_removed_from_the_web_has_the_key_moved_on() {
    let host = Host::start("news", |_| {});
    let (a, b) = (Pc::new("news", "a"), Pc::new("news", "b"));
    a.service.start(&host.url, "OFFICE", Some(Login { login: "owner", password: "a long password", new: true, code: None })).unwrap();
    a.service.round();
    assert_eq!(a.service.status()["joined"], json!([]), "alone in the group");
    // HOME signs in. OFFICE says so at its next round, once, until its user has seen it; HOME
    // itself takes the group as it finds it.
    b.service.join(&host.url, "HOME", "login", "owner", "a long password", None).unwrap();
    b.service.round();
    a.service.round();
    let joined = a.service.status()["joined"].clone();
    assert_eq!((joined[0]["name"].as_str(), joined[0]["via"].as_str(), joined.as_array().unwrap().len()), (Some("HOME"), Some("login"), 1));
    assert!(a.said().contains(&"device HOME login".to_string()));
    a.service.round();
    assert_eq!((a.service.status()["joined"].as_array().unwrap().len(), b.service.status()["joined"].clone()), (1, json!([])));
    let home = joined[0]["id"].as_str().unwrap().to_string();
    a.service.joined_seen(&home);
    assert_eq!(a.service.status()["joined"], json!([]));

    // What a round would do, with nothing done: all the same on both sides.
    a.write(json!({ "x": 1 }));
    a.service.round();
    b.service.round();
    assert_eq!(b.service.check().unwrap(), json!([{ "plugin": P, "add": 0, "both": 0, "send": 0, "same": 1 }]).as_array().unwrap().clone());
    // The server keeps the write before the last: brought back from the other computer.
    a.write(json!({ "x": null, "y": 2 }));
    a.service.round();
    b.service.round();
    assert_eq!((b.notes(), b.service.keys()), (json!({ "y": 2 }), json!({ P: ["notes"] })));
    let old = b.service.versions(P, "notes").unwrap();
    assert_eq!(old.len(), 1);
    let seq = old[0]["seq"].as_u64().unwrap();
    assert_eq!(b.service.version_look(P, "notes", seq).unwrap(), json!({ "text": "{\"x\":1}", "count": 1, "gone": false }));
    assert!(b.service.restore(P, "notes", seq).unwrap());
    b.service.round();
    a.service.round();
    assert_eq!((a.notes(), b.notes()), (json!({ "x": 1, "y": 2 }), json!({ "x": 1, "y": 2 })));

    // HOME is lost with no other computer at hand: its owner removes it on the web. The server
    // refuses it at once; the key is moved on by OFFICE, the first of the group to come.
    let seen = crate::svc::sync::client::tests::web(&host, "owner", "a long password", "GET", "/v1/account");
    assert_eq!((seen.0, seen.1["devices"].as_array().unwrap().len(), seen.1["rotate"].as_bool()), (200, 2, Some(false)));
    let removed = crate::svc::sync::client::tests::web(&host, "owner", "a long password", "DELETE", &format!("/v1/account/devices/{home}"));
    assert_eq!(removed.0, 200);
    b.service.round();
    assert_eq!(b.service.status()["state"], "removed");
    let epoch = |pc: &Pc| pc.service.inner.lock().unwrap().member.as_ref().unwrap().keys().latest().unwrap().0;
    assert_eq!(epoch(&a), 1);
    a.service.round();
    assert_eq!(epoch(&a), 2);
    assert!(a.said().contains(&"rotated".to_string()));
    let after = crate::svc::sync::client::tests::web(&host, "owner", "a long password", "GET", "/v1/account");
    assert_eq!(after.1["rotate"].as_bool(), Some(false));
    assert!(after.1["log"].as_array().unwrap().iter().any(|l| l["what"] == "removed HOME" && l["from"] == "web"));
    // Not moved on twice.
    a.service.round();
    assert_eq!(epoch(&a), 2);
}

#[test]
fn two_computers_sync_through_a_folder_with_no_server() {
    let root = std::env::temp_dir().join(format!("glyx-sync-service-folder-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let folder = root.join("shared").to_string_lossy().into_owned();
    let (mut a, b) = (Pc::new("folder", "a"), Pc::new("folder", "b"));
    // A's keys are kept where a service made again finds them.
    let vault = Arc::new(MemVault::default());
    a.service = Service::new(a.storage.clone(), &a.dir.join("data"), &a.dir.join("backup"), Box::new(SameVault(vault.clone())));
    let told = a.service.clone();
    // (The store tells the first service it was given; a round looks at every plugin anyway.)
    let _ = told;
    // What the strip under the title bar hears: a change of the status once, not every round.
    let heard: Arc<std::sync::Mutex<Vec<String>>> = Arc::default();
    let h = heard.clone();
    a.service.on_status(Box::new(move |s| h.lock().unwrap().push(s["state"].as_str().unwrap_or("").to_string())));
    a.write(json!({ "x": 1 }));
    assert!(a.service.start_folder("shared", "OFFICE", None).unwrap_err().contains("full path"));
    let code = a.service.start_folder(&folder, "OFFICE", None).unwrap();
    a.service.round();
    a.service.round();
    assert_eq!(*heard.lock().unwrap(), ["syncing", "ok"]);
    let member = a.service.status()["member"].clone();
    assert_eq!((member["folder"].as_str(), member["server"].is_null(), member["name"].as_str()), (Some(folder.as_str()), true, Some("OFFICE")));
    assert!(a.service.start_folder(&folder, "X", None).unwrap_err().contains("syncs already"));

    // Home comes in with the group's code and gets the note; the office says that it came.
    assert!(b.service.join_folder(&folder, "HOME", "login", &code, None).is_err());
    // HOME is the same PC as OFFICE (its mark): it is offered OFFICE's place, until it says no.
    *b.service.machine.lock().unwrap() = a.service.machine.lock().unwrap().clone().or(Some("one PC".into()));
    *a.service.machine.lock().unwrap() = b.service.machine.lock().unwrap().clone();
    a.service.leave_mark_for_test();
    b.service.join_folder(&folder, "HOME", "recovery", &code, None).unwrap();
    assert_eq!(b.service.status()["replaces"]["name"], "OFFICE");
    b.service.replace(false).unwrap();
    assert!(b.service.status()["replaces"].is_null());
    b.service.round();
    a.service.round();
    assert_eq!((a.notes(), b.notes()), (json!({ "x": 1 }), json!({ "x": 1 })));
    let joined = a.service.status()["joined"].clone();
    assert_eq!((joined[0]["name"].as_str(), joined[0]["via"].as_str()), (Some("HOME"), Some("code")));
    b.write(json!({ "y": 2 }));
    b.service.round();
    a.service.round();
    assert_eq!(a.notes(), json!({ "x": 1, "y": 2 }));
    let group = a.service.devices().unwrap();
    assert_eq!((group["devices"].as_array().unwrap().len(), group["me"].as_str()), (2, member["device"].as_str()));
    // What only a server has is said, not tried.
    assert!(a.service.password(Some("the old one"), None, "a new password", None).unwrap_err().contains("no account"));
    assert_eq!(a.service.check().unwrap(), json!([{ "plugin": P, "add": 0, "both": 0, "send": 0, "same": 1 }]).as_array().unwrap().clone());
    assert_eq!(a.service.invite(1).unwrap()["code"].as_str().unwrap().len(), 17);
    // This computer's newest data backup goes to the folder, sealed, once: read back whole.
    crate::backup::take(&a.storage, &a.dir.join("backup"), std::time::SystemTime::now()).unwrap();
    a.service.snapshot_up();
    a.service.snapshot_up();
    let snaps = a.service.snapshots().unwrap();
    assert_eq!((snaps.as_array().unwrap().len(), snaps[0]["own"].as_bool()), (1, Some(true)));
    let back = a.service.snapshot_data(snaps[0]["name"].as_str().unwrap()).unwrap();
    assert_eq!(back[P]["entries"][0]["value"], json!({ "x": 1, "y": 2 }), "{back:?}");

    // Started again, the office is the same member of the same folder.
    let again = Service::new(a.storage.clone(), &a.dir.join("data"), &a.dir.join("backup"), Box::new(SameVault(vault.clone())));
    again.load();
    assert_eq!((again.status()["member"]["folder"].as_str(), again.me()), (Some(folder.as_str()), a.service.me()));
    drop(again);

    // The office removes home: the key moves on, every block is sealed again, and home stops.
    let home = joined[0]["id"].as_str().unwrap().to_string();
    a.service.device_remove(&home, false).unwrap();
    let (epoch, floor) = {
        let inner = a.service.inner.lock().unwrap();
        (inner.member.as_ref().unwrap().keys().latest().unwrap().0, inner.engine.as_ref().unwrap().floor_epoch)
    };
    assert!(epoch > 1 && floor == epoch, "{epoch} {floor}");
    assert!(a.said().contains(&"resealed".to_string()));
    let kept: Value = serde_json::from_slice(&std::fs::read(a.dir.join("data").join("state").join("sync.json")).unwrap()).unwrap();
    assert_eq!(kept["member"]["floor"], epoch);
    b.service.round();
    assert_eq!(b.service.status()["state"], "removed");
    a.write(json!({ "z": 3 }));
    a.service.round();
    b.service.round();
    assert_eq!((a.notes(), b.notes()), (json!({ "x": 1, "y": 2, "z": 3 }), json!({ "x": 1, "y": 2 })));
    // Leaving forgets the keys and what was seen of the folder; the data stays.
    a.service.leave();
    assert!(!a.dir.join("data").join("state").join("sync-folder.json").exists() && a.service.status()["state"] == "off");
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_plugin_put_in_a_space_of_one_computer_stays_off_the_other_until_it_comes_in() {
    let root = std::env::temp_dir().join(format!("glyx-sync-service-spaces-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let folder = root.join("shared").to_string_lossy().into_owned();
    let (a, b) = (Pc::new("spaces", "a"), Pc::new("spaces", "b"));
    a.write(json!({ "x": 1 }));
    let code = a.service.start_folder(&folder, "OFFICE", None).unwrap();
    a.service.round();
    b.service.join_folder(&folder, "HOME", "recovery", &code, None).unwrap();
    b.service.pause(false);
    b.service.round();
    assert_eq!(b.notes(), json!({ "x": 1 }));
    // A space of the office's alone, with the plugin in it: home no longer gets it, keeps its
    // copy until the user says, and is asked.
    let id = a.service.space_new("Work", &[]).unwrap();
    assert_eq!(a.service.assign(P, None, Some(&id)).unwrap(), 1);
    let listed = a.service.spaces().unwrap();
    assert_eq!((listed["spaces"][0]["name"].as_str(), listed["spaces"][0]["held"].as_bool(), listed["plugins"][P].as_str()), (Some("Work"), Some(true), Some(id.as_str())));
    a.write(json!({ "y": 2 }));
    a.service.round();
    b.service.round();
    b.service.round();
    assert_eq!(b.notes(), json!({ "x": 1 }));
    let outside = b.service.outside().unwrap();
    assert_eq!((outside[0]["id"].as_str(), outside[0]["keys"].as_u64(), b.service.status()["outside"].as_u64()), (Some(id.as_str()), Some(1), Some(1)));
    b.service.outside_keep(&id);
    assert_eq!((b.service.status()["outside"].as_u64(), b.service.outside().unwrap()[0]["kept"].as_bool()), (Some(0), Some(true)));
    assert_eq!(b.service.outside_drop(&id).unwrap(), 1);
    assert!(b.notes().is_null(), "{}", b.notes());
    assert_eq!(b.service.outside().unwrap(), json!([]));
    assert_eq!(b.service.spaces().unwrap()["spaces"][0]["held"].as_bool(), Some(false));
    // Home comes into it: it gets what the space holds.
    let home = b.service.me().unwrap().0;
    a.service.space_members(&id, std::slice::from_ref(&home)).unwrap();
    for _ in 0..3 {
        b.service.round();
    }
    assert_eq!(b.notes(), json!({ "x": 1, "y": 2 }));
    drop((a, b));
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn data_goes_to_the_computers_named_for_it_and_what_stays_here_from_the_start_is_never_sent() {
    let root = std::env::temp_dir().join(format!("glyx-sync-service-spread-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let folder = root.join("shared").to_string_lossy().into_owned();
    let (a, b) = (Pc::new("spread", "a"), Pc::new("spread", "b"));
    a.write(json!({ "x": 1 }));
    let on = |devices: Option<Vec<String>>| [Spread { plugin: P.into(), collection: None, devices }];
    // Kept on the office from the start: home, let in by the group's code, gets none of it.
    let code = a.service.start_keeping(vec![(P.into(), None)], |s| s.start_folder(&folder, "OFFICE", None)).unwrap();
    let first = a.service.spaces().unwrap();
    let alone = first["spaces"][0]["id"].as_str().unwrap().to_string();
    assert_eq!((first["spaces"][0]["name"].as_str(), first["plugins"][P].as_str()), (Some("OFFICE"), Some(alone.as_str())));
    a.service.round();
    b.service.join_folder(&folder, "HOME", "recovery", &code, None).unwrap();
    b.service.pause(false);
    b.service.round();
    assert!(b.notes().is_null(), "{}", b.notes());
    // Ticked for home too: a space of the two, home has it.
    let home = b.service.me().unwrap().0;
    assert_eq!(a.service.spread(&on(Some(vec![home.clone()]))).unwrap(), 1);
    for _ in 0..3 {
        a.service.round();
        b.service.round();
    }
    assert_eq!(b.notes(), json!({ "x": 1 }));
    // On this computer alone again: the space it was in at first, no other one.
    a.service.spread(&on(Some(vec![]))).unwrap();
    let now = a.service.spaces().unwrap();
    assert_eq!((now["spaces"].as_array().unwrap().len(), now["plugins"][P].as_str()), (2, Some(alone.as_str())));
    // Every computer: Everything. A computer that is not in the group: refused, nothing moved.
    a.service.spread(&on(None)).unwrap();
    assert_eq!(a.service.spaces().unwrap()["plugins"][P], "");
    assert!(a.service.spread(&on(Some(vec!["nobody".into()]))).unwrap_err().contains("no longer in the group"));
    assert_eq!(a.service.spaces().unwrap()["plugins"][P], "");
    drop((a, b));
    let _ = std::fs::remove_dir_all(&root);
}

/// What the place holds of the note, in the space `pc` has it in, as `keys` of that space (a
/// computer's, kept from before) read it.
fn opens(pc: &Pc, keys: &crate::svc::sync::crypto::SpaceKeys) -> bool {
    let inner = pc.service.inner.lock().unwrap();
    let e = inner.engine.as_ref().unwrap();
    let name = e.block_name_for_test(P, "notes").unwrap();
    let (body, _) = inner.member.as_ref().unwrap().transport().get(&name).unwrap().unwrap();
    keys.open_as(&name, &body).is_ok()
}

fn held(pc: &Pc, id: &str) -> crate::svc::sync::crypto::SpaceKeys {
    pc.service.inner.lock().unwrap().engine.as_ref().unwrap().spaces.held[id].clone()
}

/// Who is in space `id`, as `pc` is told.
fn in_space(pc: &Pc, id: &str) -> Vec<String> {
    let all = pc.service.spaces().unwrap();
    let space = all["spaces"].as_array().unwrap().iter().find(|s| s["id"] == id).unwrap().clone();
    let mut names: Vec<String> = space["members"].as_array().unwrap().iter().map(|m| m["name"].as_str().unwrap().to_string()).collect();
    names.sort();
    names
}

/// OFFICE removes HOME, which was in a space with it and in one with LAPTOP alone: each space's
/// key moves on, by OFFICE at once, by LAPTOP at its next round. What HOME kept opens nothing
/// written since.
fn a_removal_moves_the_spaces_keys_on(a: &Pc, b: &Pc, c: &Pc) {
    let (home, laptop) = (b.service.me().unwrap().0, c.service.me().unwrap().0);
    let with_office = a.service.space_new("Work", std::slice::from_ref(&home)).unwrap();
    a.service.assign(P, None, Some(&with_office)).unwrap();
    let with_laptop = c.service.space_new("Trips", std::slice::from_ref(&home)).unwrap();
    for _ in 0..3 {
        [a, b, c].iter().for_each(|pc| _ = pc.service.round());
    }
    assert_eq!((in_space(a, &with_office), in_space(c, &with_laptop)), (vec!["HOME".to_string(), "OFFICE".into()], vec!["HOME".to_string(), "LAPTOP".into()]));
    let (kept, trips) = (held(b, &with_office), held(b, &with_laptop));
    assert!(opens(a, &kept), "home reads it while it is in the group");

    a.service.device_remove(&home, false).unwrap();
    assert_eq!(in_space(a, &with_office), ["OFFICE"]);
    a.write(json!({ "after": 1 }));
    a.service.round();
    assert!(!opens(a, &kept), "what is written after the removal opens with what home kept");
    // OFFICE is not in the other one, and has no key of it to move on.
    for _ in 0..2 {
        c.service.round();
    }
    assert_eq!(in_space(c, &with_laptop), ["LAPTOP"]);
    let now = held(c, &with_laptop);
    assert!(now.latest().unwrap().0 > trips.latest().unwrap().0);
    // Once, not at every round.
    for _ in 0..3 {
        [a, c].iter().for_each(|pc| _ = pc.service.round());
    }
    assert_eq!(held(c, &with_laptop).epochs.len(), now.epochs.len());
    assert_eq!((in_space(a, &with_office), laptop.is_empty()), (vec!["OFFICE".to_string()], false));
    assert_eq!(a.notes()["after"], 1);
}

#[test]
fn a_computer_removed_from_a_folder_reads_nothing_new_of_the_spaces_it_was_in() {
    let root = std::env::temp_dir().join(format!("glyx-sync-service-gone-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let folder = root.join("shared").to_string_lossy().into_owned();
    let (a, b, c) = (Pc::new("gone", "a"), Pc::new("gone", "b"), Pc::new("gone", "c"));
    a.write(json!({ "x": 1 }));
    let code = a.service.start_folder(&folder, "OFFICE", None).unwrap();
    a.service.round();
    for (pc, name) in [(&b, "HOME"), (&c, "LAPTOP")] {
        pc.service.join_folder(&folder, name, "recovery", &code, None).unwrap();
        pc.service.pause(false);
        pc.service.round();
    }
    a_removal_moves_the_spaces_keys_on(&a, &b, &c);
    drop((a, b, c));
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_space_that_kept_a_removed_computer_is_put_right_when_glyx_starts() {
    let root = std::env::temp_dir().join(format!("glyx-sync-service-late-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let folder = root.join("shared").to_string_lossy().into_owned();
    let (mut a, b) = (Pc::new("late", "a"), Pc::new("late", "b"));
    let vault = Arc::new(MemVault::default());
    let made = |a: &Pc| Service::new(a.storage.clone(), &a.dir.join("data"), &a.dir.join("backup"), Box::new(SameVault(vault.clone())));
    a.service = made(&a);
    a.write(json!({ "x": 1 }));
    let code = a.service.start_folder(&folder, "OFFICE", None).unwrap();
    a.service.round();
    b.service.join_folder(&folder, "HOME", "recovery", &code, None).unwrap();
    b.service.pause(false);
    b.service.round();
    let home = b.service.me().unwrap().0;
    let id = a.service.space_new("Work", std::slice::from_ref(&home)).unwrap();
    a.service.round();
    // Removed as Glyx did it before: the group's key moves on, the space's does not.
    a.service.with_member(|m, e| {
        m.remove(&home, false)?;
        a.service.moved_on(m, e)
    }).unwrap();
    {
        let mut inner = a.service.inner.lock().unwrap();
        a.service.save(&mut inner);
    }
    assert_eq!(in_space(&a, &id).len(), 2);
    a.service = made(&a);
    a.service.load();
    a.service.round();
    assert_eq!(in_space(&a, &id), ["OFFICE"]);
    drop((a, b));
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_computer_removed_from_a_server_is_left_out_of_the_spaces_it_was_in() {
    let host = Host::start("gone", |_| {});
    let (a, b, c) = (Pc::new("gone-s", "a"), Pc::new("gone-s", "b"), Pc::new("gone-s", "c"));
    a.write(json!({ "x": 1 }));
    a.service.start(&host.url, "OFFICE", Some(Login { login: "owner", password: "a long password", new: true, code: None })).unwrap();
    a.service.round();
    for (pc, name) in [(&b, "HOME"), (&c, "LAPTOP")] {
        pc.service.join(&host.url, name, "login", "owner", "a long password", None).unwrap();
        pc.service.pause(false);
        pc.service.round();
    }
    a_removal_moves_the_spaces_keys_on(&a, &b, &c);
}

#[test]
fn the_lan_key_is_said_while_a_round_holds_the_service() {
    let root = std::env::temp_dir().join(format!("glyx-sync-service-lan-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let folder = root.join("shared").to_string_lossy().into_owned();
    let a = Pc::new("lan", "a");
    assert_eq!(a.service.lan_key(), None);
    a.service.start_folder(&folder, "OFFICE", None).unwrap();
    let key = a.service.lan_key();
    assert!(key.is_some());
    // lan_drop's handlers ask on the async runtime's threads, which a round holding `inner`
    // waits on (client.rs `wait`): they get the key as last read, at once.
    let held = a.service.inner.lock().unwrap();
    let (tx, rx) = std::sync::mpsc::channel();
    let service = a.service.clone();
    std::thread::spawn(move || {
        let _ = tx.send(service.lan_key());
    });
    assert_eq!(rx.recv_timeout(Duration::from_secs(5)).expect("lan_key waited for the round"), key);
    drop(held);
    a.service.leave();
    assert_eq!(a.service.lan_key(), None);
    drop(a);
    let _ = std::fs::remove_dir_all(&root);
}

/// A computer that was off while another was removed comes back to a folder that one has written
/// to since: a removal mark for it with an order to erase, tagged with the key from before. It
/// reads the keyring before it stops for a mark, and passes that one over; a member's own order
/// it obeys.
#[test]
fn a_computer_back_from_being_away_obeys_no_mark_a_removed_one_wrote_and_does_a_members() {
    use crate::svc::sync::crypto::{b64, removal_tag};
    let root = std::env::temp_dir().join(format!("glyx-sync-service-forged-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let folder = root.join("shared").to_string_lossy().into_owned();
    let (a, b, x) = (Pc::new("forged", "a"), Pc::new("forged", "b"), Pc::new("forged", "x"));
    a.write(json!({ "x": 1 }));
    let code = a.service.start_folder(&folder, "OFFICE", None).unwrap();
    a.service.round();
    for (pc, name) in [(&b, "HOME"), (&x, "LOST")] {
        pc.service.join_folder(&folder, name, "recovery", &code, None).unwrap();
        pc.service.pause(false);
        pc.service.round();
    }
    a.service.round();
    assert_eq!(b.notes(), json!({ "x": 1 }));
    let held = |pc: &Pc| {
        let inner = pc.service.inner.lock().unwrap();
        let m = inner.member.as_ref().unwrap();
        (m.device().to_string(), m.keys().clone())
    };
    let ((b_id, _), (x_id, x_keys)) = (held(&b), held(&x));
    // The office removes the lost computer while home is off. The lost one still has the folder
    // and the key from before.
    a.service.device_remove(&x_id, false).unwrap();
    let (n, key) = x_keys.latest().unwrap();
    let at = now_ms();
    let mark = json!({ "at": at, "by": x_id, "erase": true, "tags": { n.to_string(): b64(&removal_tag(key, &b_id, at, true)) } });
    std::fs::write(Path::new(&folder).join("r").join(format!("{b_id}.json")), mark.to_string()).unwrap();
    // Home comes back: not removed, nothing erased, and it says once what it found.
    b.service.round();
    assert_eq!((b.service.status()["state"].as_str(), b.notes()), (Some("error"), json!({ "x": 1 })));
    assert!(b.service.status()["error"].as_str().unwrap().contains("no computer of the group made"));
    a.write(json!({ "y": 2 }));
    a.service.round();
    b.service.round();
    assert_eq!((b.service.status()["state"].as_str(), b.notes()), (Some("ok"), json!({ "x": 1, "y": 2 })));
    assert!(held(&b).1.latest().unwrap().0 > n, "home has the key the removal made");
    // The office's own order to home is one: home stops, and what it synced is gone from it.
    a.service.device_remove(&b_id, true).unwrap();
    b.service.round();
    assert_eq!(b.service.status()["state"], "removed");
    assert!(b.service.status()["error"].as_str().unwrap().contains("erase what it synced") && b.notes().is_null());
    assert!(b.said().iter().any(|l| l.starts_with("erased ")), "{:?}", b.said());
    let _ = std::fs::remove_dir_all(&root);
}
