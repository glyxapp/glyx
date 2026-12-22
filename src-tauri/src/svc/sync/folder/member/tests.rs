//! A group kept in a folder: started, joined, and a computer removed from it, with each
//! computer's own store and engine on the one folder. Each runs on a folder on the disk and on a
//! place in memory (place/testing.rs); those that need no sync program between two copies of
//! the folder run on a WebDAV share and in an S3 bucket too (place/remote_tests.rs).

use std::time::Duration;

use super::*;
use crate::svc::storage::{Decl, StateKey, Storage, Write};
use crate::svc::sync::engine::{Engine, Index, Round};
use crate::svc::sync::folder::place::testing::Spot;

const P: &str = "glyx.test";

/// One computer: a member, its store and its engine, as the service puts them together.
struct Pc {
    m: FolderMember,
    s: Arc<Storage>,
    e: Engine,
    decls: Vec<Decl>,
}

impl Pc {
    fn new(spot: &Spot, id: &str, m: FolderMember) -> Pc {
        let decls = crate::plugins::decls_from_raw(P, &json!({ "notes": { "scope": "plugin", "kind": "user", "shape": "map" } }));
        let s = Arc::new(Storage::new(spot.root.join(id).join("data")));
        s.declare(std::collections::HashMap::from([(P.to_string(), decls.clone())]));
        let mut e = Engine::new(s.clone(), Box::new(m.transport()), m.keys.clone(), &m.device, Index::default());
        e.floor_epoch = m.floor;
        Pc { m, s, e, decls }
    }

    fn write(&mut self, patch: Value, now: u64) {
        self.s.state_write_at(StateKey { plugin: P, lab: None, key: "notes" }, &self.decls[0], Write::Patch { patch, default: None }, 1, now).unwrap();
        self.e.note(P, &["notes".to_string()]);
    }

    /// A round as the service makes it: a block under a key this computer lacks has it read
    /// the keyring and go again.
    fn round(&mut self, now: u64) -> Result<Round, Failure> {
        let r = self.e.round(Duration::ZERO, now)?;
        if r.need_keys && self.m.refresh_keys()? {
            self.e.keys = self.m.keys.clone();
            self.e.floor_epoch = self.m.floor;
            return self.e.round(Duration::ZERO, now + 1);
        }
        Ok(r)
    }

    fn notes(&self) -> Vec<String> {
        let mut ids: Vec<String> = self.s.get(P, "notes").as_object().map(|o| o.keys().cloned().collect()).unwrap_or_default();
        ids.sort();
        ids
    }
}

/// Who the group's computers are, as one of them sees it: (name, how it came, still in).
fn who(m: &mut FolderMember) -> Vec<(String, String, bool)> {
    let v = m.devices().unwrap();
    let mut out: Vec<(String, String, bool)> = v["devices"].as_array().unwrap().iter().map(|d| (d["name"].as_str().unwrap().to_string(), d["via"].as_str().unwrap().to_string(), d["removed"].is_null())).collect();
    out.sort();
    out
}

fn keyring(place: &Arc<dyn Place>) -> Value {
    read_keyring(&**place).unwrap().unwrap()
}

/// What the service keeps of a member, and the member it makes of that when Glyx starts again.
fn kept_and_back(s: &Spot, id: &str, m: FolderMember) -> FolderMember {
    let (public, secret) = m.to_json();
    drop(m);
    FolderMember::from_json(&public, &secret, &s.kept(id)).unwrap()
}

pub(in crate::svc::sync) fn join(s: &Spot) {
    let place = s.place("shared");
    // Not in a folder that holds other things; an empty one, or one to be made.
    let used = s.place("used");
    used.make_dir("").unwrap();
    used.write("holiday.jpg", b"x", "z").unwrap();
    assert!(FolderMember::create_at(used.clone(), &s.kept("x"), "X").unwrap_err().contains("empty folder"));
    assert!(FolderMember::join_code_at(used.clone(), &s.kept("x"), "anything", "X").unwrap_err().contains("No group syncs"));
    let (mut office, code) = FolderMember::create_at(place.clone(), &s.kept("office"), "OFFICE").unwrap();
    assert_eq!(code.len(), 26 + 5 + 1);
    assert!(FolderMember::create_at(place.clone(), &s.kept("x"), "X").unwrap_err().contains("already"));

    // Home types the group's code: lower case, spaces for dashes. A code mistyped, and
    // another group's, are told apart.
    let home = FolderMember::join_code_at(place.clone(), &s.kept("home"), &code.to_lowercase().replace('-', " "), "HOME").unwrap();
    assert_eq!((home.group.as_str(), &home.keys, home.floor), (office.group.as_str(), &office.keys, 0));
    let slip = "ABCDEFGH".chars().map(|c| format!("{c}{}", &code[1..])).find(|s| *s != code && crypto::bytes_of(s, crypto::RECOVERY_BYTES).is_none()).unwrap();
    assert!(FolderMember::join_code_at(place.clone(), &s.kept("x"), &slip, "X").unwrap_err().contains("mistyped"));
    let (_, other) = FolderMember::create_at(s.place("other"), &s.kept("y"), "Y").unwrap();
    assert!(FolderMember::join_code_at(place.clone(), &s.kept("x"), &other, "X").unwrap_err().contains("not this folder's"));

    // An invite, for a computer that should not be given the group's code: good for days,
    // taken out when used, and of no use once it ran out, whatever the file beside it says.
    let (invite, expires) = office.invite(30).unwrap();
    assert!(invite.len() == 17 && expires <= now_ms() + 7 * DAY_MS, "a week at most");
    assert_eq!(office.devices().unwrap()["invites"].as_array().unwrap().len(), 1);
    let mut laptop = FolderMember::join_invite_at(place.clone(), &s.kept("laptop"), &invite, "LAPTOP").unwrap();
    assert_eq!(laptop.keys, office.keys);
    assert!(FolderMember::join_invite_at(place.clone(), &s.kept("x"), &invite, "X").unwrap_err().contains("No invite"));
    let secret = crypto::random::<{ crypto::INVITE_BYTES }>();
    let carried = crypto::carried(&secret, "invite");
    let blob = crypto::seal(&carried.key, b"invite", json!({ "group": office.group, "keys": office.keys.to_json(), "expires": now_ms() - 1 }).to_string().as_bytes());
    place.write(&format!("i/{}.json", carried.id), json!({ "blob": b64(&blob), "expires": now_ms() + DAY_MS }).to_string().as_bytes(), "z").unwrap();
    assert!(FolderMember::join_invite_at(place.clone(), &s.kept("x"), &crypto::code_of(&secret, 4), "X").unwrap_err().contains("ran out"));
    let (gone, _) = office.invite(1).unwrap();
    let id = office.devices().unwrap()["invites"][0]["id"].as_str().unwrap().to_string();
    office.cancel_invite(&id).unwrap();
    assert!(FolderMember::join_invite_at(place.clone(), &s.kept("x"), &gone, "X").is_err());

    // Every computer sees who is in, and how each came. The folder itself tells no name.
    let all = [("HOME", "code", true), ("LAPTOP", "invite", true), ("OFFICE", "first", true)].map(|(n, v, l)| (n.to_string(), v.to_string(), l));
    assert_eq!((who(&mut office), who(&mut laptop)), (all.to_vec(), all.to_vec()));
    office.rename(&laptop.device.clone(), "Travel laptop").unwrap();
    assert!(who(&mut laptop).iter().any(|(n, _, live)| n == "Travel laptop" && *live));
    let held: Vec<u8> = ["d", "i", ""].iter().flat_map(|d| place.list(d).unwrap().into_iter().map(move |(n, _)| if d.is_empty() { n } else { format!("{d}/{n}") })).flat_map(|p| place.read(&p).unwrap().unwrap_or_default()).collect();
    for word in ["OFFICE", "HOME", "Travel laptop"] {
        assert!(!held.windows(word.len()).any(|w| w == word.as_bytes()), "the folder tells the name {word:?}");
    }
    // What is kept of a membership reads back as the same member. A group on the disk is kept
    // by its path; one elsewhere by its address, with its password or keys in the secret part.
    let (public, secret) = home.to_json();
    assert!(!public.to_string().contains(&b64(&home.agree.to_bytes())));
    match s.path("shared") {
        Some(dir) => assert_eq!((public["folder"].as_str(), public.get("place")), (Some(dir.to_string_lossy().as_ref()), None)),
        None => {
            assert!(public["place"]["kind"].is_string() && public["folder"] == json!(place.describe()));
            for credential in secret["place"].as_object().unwrap().values().filter_map(Value::as_str).filter(|c| !c.is_empty()) {
                assert!(!public.to_string().contains(credential), "the state file holds a credential");
            }
        }
    }
    let again = FolderMember::from_json(&public, &secret, &s.kept("home")).unwrap();
    assert_eq!((again.device.as_str(), &again.keys, again.folder.as_path()), (home.device.as_str(), &home.keys, home.folder.as_path()));
    assert_eq!(again.place.describe(), place.describe());
    assert_eq!(who(&mut kept_and_back(s, "home", again)).len(), 3);

    // Whoever can write to the folder can put a key of its own in the keyring, wrapped to the
    // root's public half. A computer that comes in by the code takes no such key.
    place.write("k/9.json", json!({ "root": wrapped(9, &SpaceKey::new_random(), &office.keys.names, &office.root_pub), "devices": {} }).to_string().as_bytes(), "z").unwrap();
    assert!(FolderMember::join_code_at(place.clone(), &s.kept("x"), &code, "X").unwrap_err().contains("not ones a computer of the group made"));
    // Nor does one that is in already.
    assert!(!laptop.refresh_keys().unwrap() && laptop.keys.epochs.len() == 1);
}

#[test]
fn a_group_in_a_folder_is_started_and_joined_by_its_code_or_an_invite() {
    for s in Spot::both("foldergroup-join") {
        join(&s);
    }
}

pub(in crate::svc::sync) fn removed(s: &Spot) {
    let place = s.place("shared");
    let (a, code) = FolderMember::create_at(place.clone(), &s.kept("a"), "A").unwrap();
    let b = FolderMember::join_code_at(place.clone(), &s.kept("b"), &code, "B").unwrap();
    let c = FolderMember::join_code_at(place.clone(), &s.kept("c"), &code, "C").unwrap();
    // B as Glyx has it once started again: read back from what the service kept of it.
    let b = kept_and_back(s, "b", b);
    let (mut a, mut b, mut c) = (Pc::new(s, "a", a), Pc::new(s, "b", b), Pc::new(s, "c", c));
    a.write(json!({ "n1": { "text": "before" } }), 10);
    a.round(11).unwrap();
    b.round(12).unwrap();
    c.round(13).unwrap();
    assert_eq!((b.notes(), c.notes()), (vec!["n1".to_string()], vec!["n1".to_string()]));
    // What B holds as it is now: its keys, and a line to the folder that asks nobody.
    let (b_keys, b_id) = (b.m.keys.clone(), b.m.device.clone());

    // B is lost. A removes it: B's record is marked, the key moves on for A and C alone, and A
    // seals every block again with the new key.
    a.m.remove(&b_id, false).unwrap();
    a.e.keys = a.m.keys.clone();
    a.e.floor_epoch = a.m.floor;
    let two = a.m.keys.latest().unwrap().0;
    assert_eq!((two > 1, a.m.floor, a.e.reseal().unwrap()), (true, two, 1));
    let name = a.m.keys.name(P, "notes");
    let block = place.read(&format!("o/{name}")).unwrap().unwrap();
    assert_eq!((crypto::epoch_of(&block), b_keys.open(&name, &block)), (Some(two), Err(crypto::Unopened::NoKey(two))));
    assert!(a.m.remove(&a.m.device.clone(), false).is_err(), "not itself this way");
    // B, should it still run, is told as a server would tell it, and stops.
    assert_eq!((b.round(20).unwrap_err(), b.m.refresh_keys().unwrap()), (Failure::Removed, false));
    // C reads the keyring when it meets the new key, and goes on: it has what A writes now.
    a.write(json!({ "n2": { "text": "after" } }), 21);
    a.round(22).unwrap();
    assert_eq!(c.round(23).unwrap().pulled, 1);
    assert_eq!((c.notes(), c.m.keys.latest().unwrap().0, c.m.floor, c.e.floor_epoch), (vec!["n1".to_string(), "n2".into()], two, two, two));
    let after = [("A", true), ("B", false), ("C", true)].map(|(n, l)| (n.to_string(), l));
    assert_eq!(who(&mut c.m).into_iter().map(|(n, _, l)| (n, l)).collect::<Vec<_>>(), after);

    // B still has the folder, its old key, and Glyx's code. It writes its record as a member's
    // again, and a change of its own under the old key, past every check of its own.
    let rogue = FolderTransport::open_at(place.clone(), &s.root.join("b").join("rogue.json"), &b_id).unwrap();
    let mut rogue = Engine::new(b.s.clone(), Box::new(rogue), b_keys.clone(), &b_id, b.e.index.clone());
    b.s.state_write_at(StateKey { plugin: P, lab: None, key: "notes" }, &b.decls[0], Write::Patch { patch: json!({ "n1": null, "evil": { "text": "from B" } }), default: None }, 1, 30).unwrap();
    rogue.note_all();
    // (Its engine cannot read the block there now, so the write goes in as a file, as B could make it.)
    let doc = json!({ "f": 1, "plugin": P, "key": "notes", "by": b_id, "group": b.s.group_out(P, "notes").unwrap(), "seen": { "zz": 99 } });
    let packed = zstd::stream::encode_all(doc.to_string().as_bytes(), 3).unwrap();
    place.write(&format!("o/{name}"), &b_keys.seal(&name, &packed).unwrap(), "z").unwrap();
    drop(rogue);
    let stale = json!({ "id": b_id, "agree_pub": b64(&b.m.agree.public()), "joined": 1, "via": "code", "removed": null, "name": "", "epoch": 1, "tag": b64(&crypto::member_tag(&b_keys.epochs[&1], &b_id, &b.m.agree.public())) });
    place.write(&format!("d/{b_id}.json"), stale.to_string().as_bytes(), "z").unwrap();
    // Neither A nor C takes it: it is under a key from before B was removed. Each still has
    // its notes, and the first to look puts what it holds back in the block's place.
    let r = c.round(31).unwrap();
    assert_eq!((r.pulled, r.pushed, c.notes()), (0, 1, vec!["n1".to_string(), "n2".into()]));
    a.round(32).unwrap();
    assert_eq!(a.notes(), ["n1", "n2"]);
    assert_eq!(crypto::epoch_of(&place.read(&format!("o/{name}")).unwrap().unwrap()), Some(two));
    assert!(c.e.take_events().iter().any(|e| e.what == "outdated"));
    // And its record, tagged with the old key, is no member's: the next key is not wrapped for it.
    assert!(who(&mut a.m).contains(&(b_id.clone(), "code".to_string(), false)));
    a.m.rotate().unwrap();
    let three = a.m.keys.latest().unwrap().0;
    let ring = keyring(&place);
    assert!(three > two && ring["epochs"][three.to_string()]["devices"].get(&b_id).is_none() && ring["epochs"][three.to_string()]["devices"].get(&c.m.device).is_some());
    a.e.keys = a.m.keys.clone();
    a.e.floor_epoch = a.m.floor;
    a.e.reseal().unwrap();

    c.round(40).unwrap();
    assert_eq!(c.m.keys.latest().unwrap().0, three);
    let quiet = (a.round(50).unwrap(), c.round(51).unwrap());
    assert_eq!((quiet.0.pushed + quiet.0.pulled, quiet.1.pushed + quiet.1.pulled), (0, 0));
}

#[test]
fn a_computer_removed_from_a_folders_group_reads_nothing_new_and_what_it_writes_is_not_taken() {
    for s in Spot::both("foldergroup-removed") {
        removed(&s);
    }
}

/// What a sync program does, in time: the files of one computer's copy of the folder that are
/// new, or later than the other's, arrive there over the file of the same name; each only when
/// `pick` says so (a sync program halfway through).
fn carry_where(s: &Spot, from: &str, to: &str, pick: &mut dyn FnMut() -> bool) {
    const DIRS: [&str; 6] = ["", "o", "d", "i", "k", "r"];
    if let (Some(from), Some(to)) = (s.path(from), s.path(to)) {
        let time = |p: &Path| std::fs::metadata(p).and_then(|m| m.modified()).ok();
        for dir in DIRS {
            std::fs::create_dir_all(to.join(dir)).unwrap();
            for e in std::fs::read_dir(from.join(dir)).into_iter().flatten().flatten().filter(|e| e.path().is_file() && !e.file_name().to_string_lossy().ends_with(".tmp")) {
                let there = to.join(dir).join(e.file_name());
                if pick() && time(&there).is_none_or(|t| time(&e.path()).is_some_and(|mine| mine > t)) {
                    std::fs::copy(e.path(), there).unwrap();
                }
            }
        }
        return;
    }
    let (f, t) = (s.place(from), s.place(to));
    for dir in DIRS {
        t.make_dir(dir).unwrap();
        for (name, stat) in f.list(dir).unwrap_or_default().into_iter().filter(|(n, _)| !n.ends_with(".tmp")) {
            let path = if dir.is_empty() { name } else { format!("{dir}/{name}") };
            let there = t.stat(&path).unwrap();
            if pick() && there.is_none_or(|th| stat.modified_ms > th.modified_ms) {
                s.copy(from, to, &path);
            }
        }
    }
}

fn carry(s: &Spot, from: &str, to: &str) {
    carry_where(s, from, to, &mut || true);
}

#[test]
fn a_member_that_had_not_heard_of_the_new_key_writes_under_the_old_one_and_loses_nothing() {
    for s in Spot::both("foldergroup-late") {
        let s = &s;
        // Each computer has its own copy of the folder, which a sync program carries.
        let (fa, fc) = (s.place("a-folder"), s.place("c-folder"));
        let (a, code) = FolderMember::create_at(fa.clone(), &s.kept("a"), "A").unwrap();
        carry(s, "a-folder", "c-folder");
        let c = FolderMember::join_code_at(fc.clone(), &s.kept("c"), &code, "C").unwrap();
        carry(s, "c-folder", "a-folder");
        let (mut a, mut c) = (Pc::new(s, "a", a), Pc::new(s, "c", c));
        a.write(json!({ "n1": { "text": "one" } }), 10);
        a.round(11).unwrap();
        carry(s, "a-folder", "c-folder");
        c.round(12).unwrap();
        assert_eq!(c.notes(), ["n1"]);

        // A moves the key on (it removed a computer) and seals the blocks again. Before any of
        // that is carried to C, C writes a note, under the key it has.
        a.m.rotate().unwrap();
        a.e.keys = a.m.keys.clone();
        a.e.floor_epoch = a.m.floor;
        assert_eq!(a.e.reseal().unwrap(), 1);
        c.write(json!({ "late": { "text": "written before C heard" } }), 20);
        assert_eq!(c.round(21).unwrap().pushed, 1);
        let name = format!("o/{}", a.m.keys.name(P, "notes"));
        assert_eq!(crypto::epoch_of(&fc.read(&name).unwrap().unwrap()), Some(1));
        // C's file arrives at A over the one A sealed. A does not take a block under the old key:
        // it cannot tell it from one a removed computer wrote. It puts its own back.
        carry(s, "c-folder", "a-folder");
        a.round(22).unwrap();
        assert_eq!(a.notes(), ["n1"]);
        let two = a.m.keys.latest().unwrap().0;
        assert_eq!(crypto::epoch_of(&fa.read(&name).unwrap().unwrap()), Some(two));
        // The keyring and A's block reach C. C reads the new key, finds its note missing from the
        // block (the block says it was written without C's last write), merges, and sends again.
        carry(s, "a-folder", "c-folder");
        c.round(23).unwrap();
        assert_eq!((c.m.keys.latest().unwrap().0, c.m.floor, c.notes()), (two, two, vec!["late".to_string(), "n1".into()]));
        carry(s, "c-folder", "a-folder");
        a.round(24).unwrap();
        assert_eq!(a.notes(), ["late", "n1"]);
        // C's record, which A tagged with the new key for it, still says it is a member.
        assert!(who(&mut a.m).iter().all(|(_, _, live)| *live));
    }
}

#[test]
fn two_computers_that_remove_two_others_at_once_end_with_a_key_neither_removed_one_has() {
    for s in Spot::both("foldergroup-two-cuts") {
        let s = &s;
        // Four computers; A and B each keep their own copy of the folder, which a sync program carries.
        let (fa, fb) = (s.place("a-folder"), s.place("b-folder"));
        let (a, code) = FolderMember::create_at(fa.clone(), &s.kept("a"), "A").unwrap();
        let (x, y) = (FolderMember::join_code_at(fa.clone(), &s.kept("x"), &code, "X").unwrap(), FolderMember::join_code_at(fa.clone(), &s.kept("y"), &code, "Y").unwrap());
        carry(s, "a-folder", "b-folder");
        let b = FolderMember::join_code_at(fb.clone(), &s.kept("b"), &code, "B").unwrap();
        carry(s, "b-folder", "a-folder");
        let (mut a, mut b) = (Pc::new(s, "a", a), Pc::new(s, "b", b));
        a.write(json!({ "n1": { "text": "one" } }), 10);
        a.round(11).unwrap();
        carry(s, "a-folder", "b-folder");
        b.round(12).unwrap();
        assert_eq!(b.notes(), ["n1"]);

        // Before the sync program carries anything, A removes X and B removes Y. Each moves the
        // key on from the same generation: two files, two numbers, both kept.
        let first = a.m.keys.latest().unwrap().0;
        a.m.remove(&x.device, false).unwrap();
        b.m.remove(&y.device, false).unwrap();
        let (ga, gb) = (a.m.keys.latest().unwrap().0, b.m.keys.latest().unwrap().0);
        assert!(ga != gb && ga > first && gb > first, "{ga} {gb}");
        carry(s, "a-folder", "b-folder");
        carry(s, "b-folder", "a-folder");
        let ring = keyring(&fa);
        assert!(ring["epochs"].get(ga.to_string()).is_some() && ring["epochs"].get(gb.to_string()).is_some());
        // Each takes the other's generation: it was wrapped to it, and vouched for by a holder of
        // the first. The higher one is the newest on both, and each record still counts as a member.
        assert!(a.m.refresh_keys().unwrap() && b.m.refresh_keys().unwrap());
        let newest = ga.max(gb);
        assert_eq!((a.m.keys.latest().unwrap().0, b.m.keys.latest().unwrap().0), (newest, newest));
        let live = |m: &mut FolderMember| who(m).into_iter().filter(|(_, _, l)| *l).map(|(n, _, _)| n).collect::<Vec<_>>();
        assert_eq!((live(&mut a.m), live(&mut b.m)), (vec!["A".to_string(), "B".into()], vec!["A".to_string(), "B".into()]));
        // But the newest was made by a computer that had not seen the other removal: it is still
        // wrapped to the computer that one removed. Both see it; the key moves on once more.
        assert!(a.m.stale_ring() && b.m.stale_ring());
        a.m.rotate().unwrap();
        let last = a.m.keys.latest().unwrap().0;
        let ring = keyring(&fa);
        let wrapped_to = &ring["epochs"][last.to_string()]["devices"];
        assert!(last > newest && wrapped_to.get(&x.device).is_none() && wrapped_to.get(&y.device).is_none() && wrapped_to.get(&b.m.device).is_some());
        assert!(!a.m.stale_ring());
        carry(s, "a-folder", "b-folder");
        assert!(b.m.refresh_keys().unwrap() && !b.m.stale_ring());
        assert_eq!(b.m.keys.latest().unwrap().0, last);
        // Neither removed computer can open what is written with it.
        assert!(!x.keys.epochs.contains_key(&last) && !y.keys.epochs.contains_key(&last));

        // And the two still sync, through what each sealed with which generation.
        for pc in [&mut a, &mut b] {
            pc.e.keys = pc.m.keys.clone();
            pc.e.floor_epoch = pc.m.floor;
            pc.e.reseal().unwrap();
        }
        a.write(json!({ "n2": { "text": "after" } }), 20);
        a.round(21).unwrap();
        carry(s, "a-folder", "b-folder");
        b.round(22).unwrap();
        b.write(json!({ "n3": { "text": "from B" } }), 23);
        b.round(24).unwrap();
        carry(s, "b-folder", "a-folder");
        a.round(25).unwrap();
        assert_eq!((a.notes(), b.notes()), (vec!["n1".to_string(), "n2".into(), "n3".into()], vec!["n1".to_string(), "n2".into(), "n3".into()]));

        // A folder from before generations had files of their own (one keyring.json) still reads.
        let old = s.place("old");
        let (o, code) = FolderMember::create_at(old.clone(), &s.kept("o"), "O").unwrap();
        let entries = keyring(&old);
        old.write(KEYRING_FILE, entries.to_string().as_bytes(), "z").unwrap();
        for (n, _) in old.list(KEYRING_DIR).unwrap() {
            old.remove(&format!("{KEYRING_DIR}/{n}")).unwrap();
        }
        let joined = FolderMember::join_code_at(old.clone(), &s.kept("p"), &code, "P").unwrap();
        assert_eq!(joined.keys, o.keys);
    }
}

pub(in crate::svc::sync) fn new_code(s: &Spot) {
    let place = s.place("folder");
    let (a, old) = FolderMember::create_at(place.clone(), &s.kept("a"), "A").unwrap();
    let b = FolderMember::join_code_at(place.clone(), &s.kept("b"), &old, "B").unwrap();
    let (mut a, mut b) = (Pc::new(s, "a", a), Pc::new(s, "b", b));
    a.write(json!({ "n1": { "text": "before" } }), 10);
    a.round(11).unwrap();
    b.round(12).unwrap();
    let before = a.m.keys.latest().unwrap().0;

    // A new code: the key moves on, wrapped to a new root; every block is sealed with it.
    let new = a.m.new_code().unwrap();
    assert_ne!(new, old);
    a.e.keys = a.m.keys.clone();
    a.e.floor_epoch = a.m.floor;
    a.e.reseal().unwrap();
    let now = a.m.keys.latest().unwrap().0;
    assert!(now > before && a.m.floor == now);
    // The old code no longer comes in; the new one does, and reads all there is.
    assert!(FolderMember::join_code_at(place.clone(), &s.kept("x"), &old, "X").is_err());
    let c = FolderMember::join_code_at(place.clone(), &s.kept("c"), &new, "C").unwrap();
    assert_eq!(c.keys.latest().unwrap().0, now);
    let mut c = Pc::new(s, "c", c);
    c.e.floor_epoch = c.m.floor;
    c.round(20).unwrap();
    assert_eq!(c.notes(), ["n1"]);
    // Whoever kept the old group's file opens the generations from before, and none after.
    let ring = keyring(&place);
    assert!(ring["epochs"][now.to_string()]["root"].is_string() && ring["epochs"][now.to_string()]["first"].is_string());
    // B goes on without typing anything: it takes the new key, and the three sync.
    assert!(b.m.refresh_keys().unwrap());
    b.e.keys = b.m.keys.clone();
    b.e.floor_epoch = b.m.floor;
    b.write(json!({ "n2": { "text": "after" } }), 30);
    b.round(31).unwrap();
    a.round(32).unwrap();
    c.round(33).unwrap();
    assert_eq!((a.notes(), c.notes()), (vec!["n1".to_string(), "n2".into()], vec!["n1".to_string(), "n2".into()]));
    // A later removal on B wraps the key to the new root, so the new code still comes in after.
    b.m.remove(&c.m.device.clone(), false).unwrap();
    let d = FolderMember::join_code_at(place.clone(), &s.kept("d"), &new, "D").unwrap();
    assert_eq!(d.keys.latest().unwrap().0, b.m.keys.latest().unwrap().0);
}

#[test]
fn a_groups_code_that_got_out_is_changed_and_the_old_one_opens_nothing_new() {
    for s in Spot::both("foldergroup-new-code") {
        new_code(&s);
    }
}

/// A small random number maker for the run below, the same run for a seed.
struct Dice(u64);

impl Dice {
    fn next(&mut self, n: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % n
    }
}

/// `carry`, of each newer file only by chance: a sync program halfway through.
fn carry_some(s: &Spot, from: &str, to: &str, dice: &mut Dice) {
    carry_where(s, from, to, &mut || dice.next(3) > 0);
}

#[test]
fn three_computers_on_three_copies_of_a_folder_carried_late_and_in_part_end_the_same() {
    for kind in 0..2 {
        for seed in [3u64, 11, 2026] {
            let s = Spot::both(&format!("foldergroup-random-{seed}")).into_iter().nth(kind).unwrap();
            let s = &s;
            let folders: Vec<String> = ["a", "b", "c"].iter().map(|n| format!("{n}-folder")).collect();
            let (a, code) = FolderMember::create_at(s.place(&folders[0]), &s.kept("a"), "A").unwrap();
            let mut pcs = vec![Pc::new(s, "a", a)];
            for (i, n) in ["b", "c"].iter().enumerate() {
                carry(s, &folders[0], &folders[i + 1]);
                let m = FolderMember::join_code_at(s.place(&folders[i + 1]), &s.kept(n), &code, n).unwrap();
                pcs.push(Pc::new(s, n, m));
                carry(s, &folders[i + 1], &folders[0]);
            }
            for f in folders.iter().skip(1) {
                carry(s, &folders[0], f);
            }
            let mut dice = Dice(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
            let mut now = 1_000;
            let keyed = |pc: &mut Pc| {
                pc.e.keys = pc.m.keys.clone();
                pc.e.floor_epoch = pc.m.floor;
            };
            for _ in 0..120 {
                now += 1 + dice.next(5);
                let i = dice.next(3) as usize;
                let id = format!("n{}", dice.next(8));
                match dice.next(10) {
                    0..=2 => pcs[i].write(json!({ id.as_str(): { "at": now } }), now),
                    3 => pcs[i].write(json!({ id.as_str(): null }), now),
                    4..=6 => {
                        let _ = pcs[i].round(now);
                    }
                    7 | 8 => {
                        let j = (i + 1 + dice.next(2) as usize) % 3;
                        carry_some(s, &folders[i], &folders[j], &mut dice);
                    }
                    _ => {
                        // The key moves on (as at a removal), on whichever copy this computer sees.
                        if pcs[i].m.rotate().is_ok() {
                            keyed(&mut pcs[i]);
                            let _ = pcs[i].e.reseal();
                        }
                    }
                }
            }
            // The sync program catches up, and each computer makes its rounds, until all is the same.
            for _ in 0..12 {
                for i in 0..3 {
                    for j in 0..3 {
                        if i != j {
                            carry(s, &folders[i], &folders[j]);
                        }
                    }
                }
                for pc in pcs.iter_mut() {
                    now += 10;
                    if pc.m.refresh_keys().unwrap_or(false) {
                        keyed(pc);
                    }
                    if pc.m.stale_ring() && pc.m.rotate().is_ok() {
                        keyed(pc);
                        let _ = pc.e.reseal();
                    }
                    let _ = pc.round(now);
                }
            }
            let held: Vec<Value> = pcs.iter().map(|pc| pc.s.get(P, "notes")).collect();
            if held[0] != held[2] || held[0] != held[1] {
                for pc in pcs.iter_mut() {
                    now += 10;
                    let r = pc.round(now);
                    eprintln!("{}: latest {:?} floor {} efloor {} epochs {:?} round {:?}", pc.m.name, pc.m.keys.latest().map(|l| l.0), pc.m.floor, pc.e.floor_epoch, pc.m.keys.epochs.keys().collect::<Vec<_>>(), r.map(|r| (r.pushed, r.pulled, r.need_keys, r.rejected.len(), r.failed.len(), r.waiting.len())));
                    eprintln!("   live {:?} stale {}", who(&mut pc.m), pc.m.stale_ring());
                }
                let ring = keyring(&s.place(&folders[0]));
                for (n, e) in ring["epochs"].as_object().unwrap() {
                    eprintln!("ring {n}: devices {:?}", e["devices"].as_object().map(|d| d.keys().cloned().collect::<Vec<_>>()));
                }
                eprintln!("devices a={} b={} c={}", pcs[0].m.device, pcs[1].m.device, pcs[2].m.device);
            }
            assert!(held[0] == held[1] && held[1] == held[2], "{} seed {seed}: {held:?}", s.label);
        }
    }
}

#[test]
fn a_change_of_key_waits_a_day_at_most_for_a_record_whose_generation_has_not_come() {
    for s in Spot::both("foldergroup-pending") {
        let place = s.place("folder");
        let (mut a, _) = FolderMember::create_at(place.clone(), &s.kept("a"), "A").unwrap();
        // A record tagged with a generation from this step on that is not in the folder yet (a sync
        // program carried the record before the keyring).
        let unheard = ((a.floor >> 16) + 1) << 16 | 7;
        let path = "d/feedfacefeedface.json";
        place.write(path, json!({ "id": "feedfacefeedface", "agree_pub": b64(&[9u8; 32]), "epoch": unheard, "tag": "x" }).to_string().as_bytes(), "z").unwrap();
        assert!(a.rotate().unwrap_err().contains("still bringing"));
        assert!(a.devices().unwrap()["error"].as_str().is_some_and(|e| e.contains("a day at most")));
        // A day later it has not come: the key moves on without it.
        assert!(s.set_modified("folder", path, now_ms() - 25 * 3600 * 1000));
        a.rotate().unwrap();
        let ring = keyring(&place);
        assert!(ring["epochs"][a.keys.latest().unwrap().0.to_string()]["devices"].get("feedfacefeedface").is_none());
    }
}

#[test]
fn a_computer_removed_from_a_folders_group_with_an_order_to_erase_reads_it_in_its_mark() {
    for s in Spot::both("foldergroup-erase") {
        let (mut a, code) = FolderMember::create_at(s.place("folder"), &s.kept("a"), "A").unwrap();
        let b = FolderMember::join_code_at(s.place("folder"), &s.kept("b"), &code, "B").unwrap();
        let c = FolderMember::join_code_at(s.place("folder"), &s.kept("c"), &code, "C").unwrap();
        a.remove(&b.device, true).unwrap();
        a.remove(&c.device, false).unwrap();
        assert!(b.erase_asked() && !c.erase_asked());
        // Asked later of one removed before: the mark says so now, and the key does not move again.
        let generation = a.keys.latest().unwrap().0;
        a.remove(&c.device, true).unwrap();
        assert!(c.erase_asked() && a.keys.latest().unwrap().0 == generation);
    }
}

#[test]
fn whoever_can_write_to_the_folder_cannot_take_a_member_out_have_it_erase_or_be_given_the_key() {
    for s in Spot::both("foldergroup-forged") {
        let place = s.place("folder");
        let (mut a, code) = FolderMember::create_at(place.clone(), &s.kept("a"), "A").unwrap();
        let b = FolderMember::join_code_at(place.clone(), &s.kept("b"), &code, "B").unwrap();
        let c = FolderMember::join_code_at(place.clone(), &s.kept("c"), &code, "C").unwrap();
        let _ = a.records();
        let line = b.transport();
        // A removal mark for B, asking it to erase, as anyone could write one: no tag, then a
        // tag made up. B goes on, erases nothing; A still counts B a member; nothing is stale.
        let mark = format!("{REMOVED_DIR}/{}.json", b.device);
        place.make_dir(REMOVED_DIR).unwrap();
        for forged in [json!({ "at": 5, "by": "x", "erase": true }), json!({ "at": 5, "by": "x", "erase": true, "tags": { "1": b64(&[7u8; 32]) } })] {
            place.write(&mark, forged.to_string().as_bytes(), "x").unwrap();
            assert!(!b.erase_asked());
            assert!(line.still_in().is_ok());
            assert!(who(&mut a).contains(&("B".to_string(), "code".to_string(), true)), "{:?}", who(&mut a));
            assert!(!a.stale_ring());
        }
        // Its record's tag taken off as well: A knew B as a member, and keeps it.
        let path = FolderMember::record_path(&b.device);
        let mut rec = read_json(&*place, &path).unwrap().unwrap();
        rec.as_object_mut().unwrap().remove("tag");
        rec["removed"] = json!(5);
        place.write(&path, rec.to_string().as_bytes(), "x").unwrap();
        assert!(who(&mut a).contains(&("B".to_string(), "code".to_string(), true)));
        place.remove(&mark).unwrap();
        // A root of someone else's in the group's file: the next generation is still wrapped to the
        // group's own root, never to that one.
        let theirs = AgreeKey::new_random();
        let mut group = group_of(&*place).unwrap();
        let ours = group["root_pub"].clone();
        group["root_pub"] = json!(b64(&theirs.public()));
        place.write(GROUP_FILE, group.to_string().as_bytes(), "x").unwrap();
        a.remove(&c.device, false).unwrap();
        let now = a.keys.latest().unwrap().0;
        let ring = keyring(&place);
        assert!(unwrap_all(&json!({ "epochs": { now.to_string(): ring["epochs"][now.to_string()].clone() } }), &theirs, None).is_none(), "not wrapped to their root");
        assert_eq!(json!(b64(&a.root_pub)), ours);
        // A member's own removal mark still counts, and its order to erase.
        group["root_pub"] = ours;
        place.write(GROUP_FILE, group.to_string().as_bytes(), "x").unwrap();
        assert!(!c.erase_asked() && c.transport().still_in().is_err(), "C, removed by A, stops");
        a.remove(&c.device, true).unwrap();
        assert!(c.erase_asked());
    }
}

/// A computer removed from the group still has the folder, its own device key, and the
/// generations of the group's key from before its removal: what it writes with those is nobody's
/// word. (Run on a folder and a place in memory, and on a WebDAV share and an S3 bucket.)
pub(in crate::svc::sync) fn removed_forger(s: &Spot) {
    let place = s.place("folder");
    let (mut a, code) = FolderMember::create_at(place.clone(), &s.kept("a"), "A").unwrap();
    let mut b = FolderMember::join_code_at(place.clone(), &s.kept("b"), &code, "B").unwrap();
    let mut c = FolderMember::join_code_at(place.clone(), &s.kept("c"), &code, "C").unwrap();
    let x = FolderMember::join_code_at(place.clone(), &s.kept("x"), &code, "X").unwrap();
    // A removes X, and B hears of it: it reads the new key, and with it where the floor is now.
    a.remove(&x.device, false).unwrap();
    assert!(b.refresh_keys().unwrap());
    let cut = a.keys.latest().unwrap().0;
    assert_eq!((b.floor, b.keys.latest().unwrap().0), (cut, cut));
    let (old_n, old) = x.keys.latest().map(|(n, k)| (n, k.clone())).unwrap();
    assert!(old_n < cut && !x.keys.epochs.contains_key(&cut));
    let live = |m: &mut FolderMember| who(m).into_iter().filter(|(_, _, l)| *l).map(|(n, _, _)| n).collect::<Vec<_>>();

    // 1. A removal mark for B with an order to erase, tagged as a member's is, with the
    // generation X holds. B goes on and erases nothing, also as Glyx has it once started again;
    // A still counts B a member.
    let mark = format!("{REMOVED_DIR}/{}.json", b.device);
    let at = now_ms();
    let forged = json!({ "at": at, "by": x.device, "erase": true, "tags": { old_n.to_string(): b64(&crypto::removal_tag(&old, &b.device, at, true)) } });
    place.write(&mark, forged.to_string().as_bytes(), "x").unwrap();
    assert!(!b.erase_asked() && b.transport().still_in().is_ok());
    let mut b = kept_and_back(s, "b", b);
    assert!(!b.erase_asked() && b.transport().still_in().is_ok());
    assert_eq!(live(&mut a), ["A", "B", "C"]);
    assert!(!a.stale_ring());
    place.remove(&mark).unwrap();

    // 2. A generation of X's own making, newer than any, wrapped to every member and the root,
    // and vouched for with the generation X holds: as a Glyx before makers wrote one, in X's own
    // name, and in A's. Neither A nor B takes any of them.
    let to = [(a.device.clone(), a.agree.public()), (b.device.clone(), b.agree.public()), (c.device.clone(), c.agree.public())];
    let theirs = |n: u32, by: Option<&str>| {
        let key = SpaceKey::new_random();
        let wraps: Map<String, Value> = to.iter().map(|(id, public)| (id.clone(), json!(wrapped(n, &key, &x.keys.names, public)))).collect();
        let mut e = json!({ "root": wrapped(n, &key, &x.keys.names, &x.root_pub), "devices": wraps, "proof": b64(&crypto::vouch(&old, &key)), "cut": b64(&crypto::cut(&key)) });
        if let Some(by) = by {
            e["by"] = json!(by);
            e["gone"] = json!({ &to[0].0: 5 });
            let said = said_with(&e);
            let made: Map<String, Value> = to.iter().map(|(id, public)| (id.clone(), json!(b64(&crypto::made_tag(&x.agree.pair(public).unwrap(), n, &key, &said))))).collect();
            e["made"] = json!(made);
        }
        e
    };
    let high = ((cut >> 16) + 5) << 16;
    for (i, by) in [None, Some(x.device.clone()), Some(a.device.clone())].into_iter().enumerate() {
        place.write(&format!("{KEYRING_DIR}/{}.json", high + i as u32), theirs(high + i as u32, by.as_deref()).to_string().as_bytes(), "x").unwrap();
        assert!(!b.refresh_keys().unwrap() && !a.refresh_keys().unwrap(), "made by {by:?}");
        assert_eq!((b.keys.latest().unwrap().0, b.floor, a.keys.latest().unwrap().0, a.floor), (cut, cut, cut, cut));
        assert_eq!(live(&mut b), ["A", "B", "C"]);
    }

    // 3. A root of X's own in the group's file, tagged with the generation X holds. The key
    // still moves on, past the numbers X took: to the group's own root, never to X's, and to no
    // generation of X's making. A takes B's.
    let root = AgreeKey::new_random();
    let mut group = group_of(&*place).unwrap();
    let ours = group["root_pub"].clone();
    group["root_pub"] = json!(b64(&root.public()));
    group["root_epoch"] = json!(old_n);
    group["root_tag"] = json!(b64(&crypto::root_tag(&old, &root.public())));
    place.write(GROUP_FILE, group.to_string().as_bytes(), "x").unwrap();
    b.rotate().unwrap();
    let moved = b.keys.latest().unwrap().0;
    let ring = keyring(&place);
    assert!(moved > cut && moved < high && ring["epochs"][moved.to_string()]["devices"].get(&x.device).is_none());
    assert!(unwrap_all(&json!({ "epochs": { moved.to_string(): ring["epochs"][moved.to_string()].clone() } }), &root, None).is_none(), "not wrapped to X's root");
    assert_eq!(json!(b64(&b.root_pub)), ours);
    assert!(a.refresh_keys().unwrap());
    assert_eq!((a.keys.latest().unwrap().0, json!(b64(&a.root_pub))), (moved, ours.clone()));
    group["root_pub"] = ours;
    place.write(GROUP_FILE, group.to_string().as_bytes(), "x").unwrap();

    // 4. X takes its own removal mark out of the folder and writes its record as a member's
    // again. C, which has not looked since before X was removed, learns that X is gone from the
    // generation that removal made: its maker said so with it.
    place.remove(&format!("{REMOVED_DIR}/{}.json", x.device)).unwrap();
    let again = json!({ "id": x.device, "agree_pub": b64(&x.agree.public()), "joined": 1, "via": "code", "removed": null, "name": "", "epoch": old_n, "tag": b64(&crypto::member_tag(&old, &x.device, &x.agree.public())) });
    place.write(&FolderMember::record_path(&x.device), again.to_string().as_bytes(), "x").unwrap();
    // And X writes a mark for C itself with an order to erase, which by the floor C came with
    // would pass. C reads the keyring before it stops for a mark (`still_removed`, as the
    // service has it do), and then the mark says nothing.
    let mine = format!("{REMOVED_DIR}/{}.json", c.device);
    let forged = json!({ "at": at, "by": x.device, "erase": true, "tags": { old_n.to_string(): b64(&crypto::removal_tag(&old, &c.device, at, true)) } });
    place.write(&mine, forged.to_string().as_bytes(), "x").unwrap();
    assert!(c.transport().still_in().is_err(), "by the floor from before the removal");
    assert!(!c.still_removed() && !c.erase_asked() && c.transport().still_in().is_ok());
    place.remove(&mine).unwrap();
    assert_eq!((c.keys.latest().unwrap().0, live(&mut c)), (moved, vec!["A".to_string(), "B".into(), "C".into()]));
    let mut c = kept_and_back(s, "c", c);
    assert_eq!(live(&mut c), ["A", "B", "C"]);
    c.rotate().unwrap();
    assert!(keyring(&place)["epochs"][c.keys.latest().unwrap().0.to_string()]["devices"].get(&x.device).is_none());

    // 5. A generation as a Glyx before makers writes it (vouched for with the newest, nothing
    // said of who made it) is still taken from a member; and a member's own removal mark still
    // counts, with its order to erase.
    assert!(a.refresh_keys().unwrap() && b.refresh_keys().unwrap());
    let (newest, held) = a.keys.latest().map(|(n, k)| (n, k.clone())).unwrap();
    let (plain_n, plain) = (next_epoch(newest, &a.device).unwrap(), SpaceKey::new_random());
    let wraps: Map<String, Value> = [(&a.device, a.agree.public()), (&b.device, b.agree.public()), (&c.device, c.agree.public())].into_iter().map(|(id, public)| (id.clone(), json!(wrapped(plain_n, &plain, &a.keys.names, &public)))).collect();
    let entry = json!({ "root": wrapped(plain_n, &plain, &a.keys.names, &a.root_pub), "devices": wraps, "proof": b64(&crypto::vouch(&held, &plain)), "cut": b64(&crypto::cut(&plain)) });
    place.write(&format!("{KEYRING_DIR}/{plain_n}.json"), entry.to_string().as_bytes(), "a").unwrap();
    assert!(b.refresh_keys().unwrap() && a.refresh_keys().unwrap());
    assert_eq!((b.keys.latest().unwrap().0, b.floor), (plain_n, plain_n));
    a.remove(&c.device, true).unwrap();
    assert!(c.erase_asked() && c.transport().still_in().is_err(), "C, removed by A, stops and erases");
}

#[test]
fn a_computer_removed_from_a_folders_group_that_still_writes_to_the_folder_forges_no_removal_key_or_root() {
    for s in Spot::both("foldergroup-removed-forger") {
        removed_forger(&s);
    }
}

fn a_plugin_put_in_a_space(s: &Spot) {
    let (a, code) = FolderMember::create_at(s.place("folder"), &s.kept("a"), "A").unwrap();
    let b = FolderMember::join_code_at(s.place("folder"), &s.kept("b"), &code, "B").unwrap();
    let (mut a, mut b) = (Pc::new(s, "a", a), Pc::new(s, "b", b));
    for pc in [&mut a, &mut b] {
        pc.e.spaces.agree = Some(pc.m.agree.clone());
    }
    // A space with A alone, and the whole plugin in it: B, in the group, gets none of it.
    let id = a.e.space_generation(None, "Personal", &[(a.m.device.clone(), a.m.agree.public())], 10).unwrap();
    a.e.assign(P, None, Some(&id), 11).unwrap();
    a.write(json!({ "n1": { "text": "mine" } }), 12);
    a.round(13).unwrap();
    b.round(14).unwrap();
    b.round(15).unwrap();
    assert!(b.notes().is_empty());
    // B comes in: it reads what was written before.
    a.e.space_generation(Some(&id), "Personal", &[(a.m.device.clone(), a.m.agree.public()), (b.m.device.clone(), b.m.agree.public())], 20).unwrap();
    for t in 21..24 {
        b.round(t).unwrap();
    }
    assert_eq!(b.notes(), ["n1"]);
    b.write(json!({ "n2": { "text": "from B" } }), 30);
    b.round(31).unwrap();
    a.round(32).unwrap();
    assert_eq!(a.notes(), ["n1", "n2"]);
}

#[test]
fn a_plugin_put_in_a_space_reaches_only_its_members_through_a_folder() {
    for s in Spot::both("foldergroup-space") {
        a_plugin_put_in_a_space(&s);
    }
}
