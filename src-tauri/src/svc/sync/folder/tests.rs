//! The folder as a place: what it numbers and refuses, two computers on one folder, and two whose
//! folders a sync program carries between them, late and one file over the other. Each runs on a
//! folder on the disk and on a place in memory (place/testing.rs), and those that need no sync
//! program on a WebDAV share and in an S3 bucket too (place/remote_tests.rs).

use std::sync::Arc;

use super::place::testing::Spot;
use super::*;
use crate::svc::storage::{Decl, StateKey, Storage, Write};
use crate::svc::sync::crypto::SpaceKeys;
use crate::svc::sync::engine::{Engine, Index, Round};

const P: &str = "glyx.test";
const NAME: &str = "0123456789abcdef0123456789abcdef";

/// One computer: its store, its engine, and the folder as it sees it.
struct Pc {
    id: String,
    dir: PathBuf,
    place: Arc<dyn Place>,
    s: Arc<Storage>,
    e: Engine,
    decls: Vec<Decl>,
}

impl Pc {
    fn new(spot: &Spot, id: &str, place: &Arc<dyn Place>, keys: &SpaceKeys) -> Pc {
        let dir = spot.root.join(id);
        let decls = crate::plugins::decls_from_raw(P, &json!({ "notes": { "scope": "plugin", "kind": "user", "shape": "map" }, "draft": { "scope": "plugin", "kind": "user" } }));
        let s = Arc::new(Storage::new(dir.join("data")));
        s.declare(std::collections::HashMap::from([(P.to_string(), decls.clone())]));
        let t = FolderTransport::open_at(place.clone(), &dir.join("seen.json"), id).unwrap();
        let e = Engine::new(s.clone(), Box::new(t), keys.clone(), id, Index::default());
        Pc { id: id.to_string(), dir, place: place.clone(), s, e, decls }
    }

    /// Glyx is started again, with the index it kept.
    fn restart(&mut self) {
        let t = FolderTransport::open_at(self.place.clone(), &self.dir.join("seen.json"), &self.id).unwrap();
        self.e = Engine::new(self.s.clone(), Box::new(t), self.e.keys.clone(), &self.id, self.e.index.clone());
        self.e.note_all();
    }

    fn write(&mut self, key: &str, w: Write, now: u64) {
        let decl = self.decls.iter().find(|d| d.matches(key)).unwrap().clone();
        self.s.state_write_at(StateKey { plugin: P, lab: None, key }, &decl, w, 1, now).unwrap();
        self.e.note(P, &[key.to_string()]);
    }

    fn round(&mut self, now: u64) -> Round {
        self.e.round(Duration::ZERO, now).unwrap()
    }

    fn notes(&self) -> Vec<String> {
        let mut ids: Vec<String> = self.s.get(P, "notes").as_object().map(|o| o.keys().cloned().collect()).unwrap_or_default();
        ids.sort();
        ids
    }
}

fn patch(v: Value) -> Write {
    Write::Patch { patch: v, default: None }
}

/// What a sync program does, in time: the blocks of one computer's folder arrive in the
/// other's, each over the file of the same name there.
fn carry(s: &Spot, from: &str, to: &str) {
    for (name, _) in s.place(from).list("o").unwrap().into_iter().filter(|(n, _)| is_block(n)) {
        s.copy(from, to, &format!("o/{name}"));
    }
}

/// Every file of a place's `dir`, read.
fn held(place: &dyn Place, dir: &str) -> Vec<u8> {
    place.list(dir).unwrap().into_iter().flat_map(|(n, _)| place.read(&format!("{dir}/{n}")).unwrap().unwrap_or_default()).collect()
}

pub(in crate::svc::sync) fn numbering(s: &Spot) {
    let place = s.place("shared");
    let kept = s.kept("a");
    let t = FolderTransport::open_at(place.clone(), &kept, "a").unwrap();
    // New, then written again only by one who saw the write before.
    assert_eq!(t.put(NAME, b"one", None), Ok(1));
    assert_eq!(t.put(NAME, b"two", None), Err(PutError::Conflict(1)));
    assert_eq!(t.put(NAME, b"two", Some(1)), Ok(2));
    assert_eq!(t.get(NAME).unwrap(), Some((b"two".to_vec(), 2)));
    assert_eq!(t.changes(0, Duration::ZERO).unwrap(), (vec![Change { name: NAME.into(), seq: 2, by: String::new() }], 2));
    assert_eq!(t.changes(2, Duration::ZERO).unwrap(), (vec![], 2));
    // Another computer's write arrives: seen as a change, with the next number. Also one of the
    // very size of the last, written the moment after it was read.
    let file = block(NAME);
    place.write(&file, b"three!", "z").unwrap();
    assert_eq!(t.changes(2, Duration::ZERO).unwrap().0, [Change { name: NAME.into(), seq: 3, by: String::new() }]);
    place.write(&file, b"THREE!", "z").unwrap();
    assert_eq!(t.get(NAME).unwrap(), Some((b"THREE!".to_vec(), 4)));
    assert_eq!(t.put(NAME, b"five", Some(3)), Err(PutError::Conflict(4)), "not over what it has not read");
    // What is not a block is not there: a file half written, a sync program's own, an empty
    // one it made room for.
    for junk in [format!("{NAME}.b.tmp"), format!("{NAME} (conflicted copy)"), format!("{NAME}-HOME"), "desktop.ini".to_string()] {
        place.write(&format!("o/{junk}"), b"junk", "z").unwrap();
    }
    place.write("o/ffffffffffffffffffffffffffffffff", b"", "z").unwrap();
    assert_eq!(t.changes(0, Duration::ZERO).unwrap().0.len(), 1);
    assert_eq!((t.get("../seen").unwrap(), t.get("ffffffffffffffffffffffffffffffff").unwrap()), (None, None));
    assert!(matches!(t.put("not a name", b"x", None), Err(PutError::Failed(Failure::Refused(_)))));
    assert!(place.list("o").unwrap().iter().all(|(n, _)| !n.ends_with(".a.tmp")), "nothing of a write is left beside it");
    // The numbers are this computer's, kept on it: started again, it sees nothing new. Another
    // computer numbers the same files its own way, and one whose numbers are lost starts over.
    let again = FolderTransport::open_at(place.clone(), &kept, "a").unwrap();
    assert_eq!(again.changes(4, Duration::ZERO).unwrap(), (vec![], 4));
    let other = FolderTransport::open_at(place.clone(), &s.kept("b"), "b").unwrap();
    assert_eq!(other.changes(0, Duration::ZERO).unwrap(), (vec![Change { name: NAME.into(), seq: 1, by: String::new() }], 1));
    // A wait for a change ends when one comes.
    let writer = place.clone();
    let late = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(400));
        writer.write(&block(NAME), b"six, later", "z").unwrap();
    });
    let started = Instant::now();
    assert_eq!(again.changes(4, Duration::from_secs(20)).unwrap().0.len(), 1);
    assert!(started.elapsed() < place.look_every() + Duration::from_secs(7));
    late.join().unwrap();
    // A folder that cannot be made is said as a place that cannot be reached.
    if let Some(dir) = s.path("shared") {
        assert!(matches!(FolderTransport::open(&dir.join("o").join(NAME), &kept, "a"), Err(Failure::Offline(_))));
    }
}

#[test]
fn a_folder_is_numbered_by_the_computer_that_looks_and_refuses_what_it_can_see_was_not_read() {
    for s in Spot::both("folder-place") {
        numbering(&s);
    }
}

pub(in crate::svc::sync) fn two_on_one(s: &Spot) {
    let keys = SpaceKeys::new_random();
    let place = s.place("share");
    let (mut a, mut b) = (Pc::new(s, "a", &place, &keys), Pc::new(s, "b", &place, &keys));
    a.write("notes", patch(json!({ "n1": { "text": "one" } })), 10);
    a.write("draft", Write::Set(json!("a secret thought")), 10);
    assert_eq!(a.round(11).pushed, 2);
    assert_eq!(b.round(12).pulled, 2);
    assert_eq!((b.notes(), b.s.get(P, "draft")), (vec!["n1".to_string()], json!("a secret thought")));
    // The folder holds nothing a reader of it can make sense of.
    let held = held(&*place, "o");
    for word in ["a secret thought", "glyx.test", "notes"] {
        assert!(!held.windows(word.len()).any(|w| w == word.as_bytes()), "the folder holds {word:?}");
    }
    // Each changes the notes; the second to write sees the first's file, and merges before it writes.
    a.write("notes", patch(json!({ "a": { "text": "from A" } })), 20);
    b.write("notes", patch(json!({ "b": { "text": "from B" }, "n1": null })), 21);
    a.round(22);
    b.round(23);
    a.round(24);
    assert_eq!((a.notes(), b.notes()), (vec!["a".to_string(), "b".into()], vec!["a".to_string(), "b".into()]));
    let quiet = (a.round(30), b.round(31));
    assert_eq!((quiet.0.pushed + quiet.0.pulled, quiet.1.pushed + quiet.1.pulled), (0, 0));
    // Started again, a computer goes on from where it was.
    b.restart();
    let r = b.round(40);
    assert_eq!((r.pushed, r.pulled, r.reset), (0, 0, false));
}

#[test]
fn two_computers_on_one_folder_sync_as_through_a_server() {
    for s in Spot::both("folder-share") {
        two_on_one(&s);
    }
}

#[test]
fn two_computers_whose_folders_a_sync_program_carries_write_past_each_other_and_lose_nothing() {
    for s in Spot::both("folder-carried") {
        let keys = SpaceKeys::new_random();
        // Each computer has the folder as its sync program last left it.
        let (fa, fb) = (s.place("a-folder"), s.place("b-folder"));
        let (mut a, mut b) = (Pc::new(&s, "a", &fa, &keys), Pc::new(&s, "b", &fb, &keys));
        a.write("notes", patch(json!({ "n1": { "text": "one" } })), 10);
        a.round(11);
        carry(&s, "a-folder", "b-folder");
        b.round(12);
        assert_eq!(b.notes(), ["n1"]);

        // Both add a note before the sync program has carried anything: each writes its file,
        // and neither can see the other's.
        a.write("notes", patch(json!({ "a": { "text": "from A" } })), 20);
        b.write("notes", patch(json!({ "b": { "text": "from B" } })), 21);
        assert_eq!((a.round(22).pushed, b.round(23).pushed), (1, 1));
        // A's file arrives at B over B's own, which the sync program sets aside as a copy.
        let name = a.e.keys.name(P, "notes");
        fb.write(&format!("o/{name}-B (conflicted copy)"), &fb.read(&block(&name)).unwrap().unwrap(), "z").unwrap();
        carry(&s, "a-folder", "b-folder");
        // B changed nothing since it wrote, and finds a file that is not its own: one written
        // without B's note. It does not take it in its own's place. It merges, and writes again.
        let r = b.round(24);
        assert_eq!((r.pulled, r.pushed, b.notes()), (1, 1, vec!["a".to_string(), "b".into(), "n1".into()]), "{}", s.label);
        // Carried back, A takes it as it is: it includes what A wrote.
        carry(&s, "b-folder", "a-folder");
        a.round(25);
        assert_eq!(a.notes(), ["a", "b", "n1"]);
        carry(&s, "a-folder", "b-folder");
        let quiet = (a.round(26), b.round(27));
        assert_eq!((quiet.0.pushed + quiet.0.pulled, quiet.1.pushed + quiet.1.pulled), (0, 0), "nothing left to say once both have all");

        // The other way round, with a delete: this time B's file is the one that stands in both
        // folders. What A deleted stays deleted, what B added is on both.
        a.write("notes", patch(json!({ "n1": null })), 30);
        b.write("notes", patch(json!({ "c": { "text": "more from B" } })), 31);
        a.round(32);
        b.round(33);
        carry(&s, "b-folder", "a-folder");
        a.round(34);
        carry(&s, "a-folder", "b-folder");
        b.round(35);
        assert_eq!((a.notes(), b.notes()), (vec!["a".to_string(), "b".into(), "c".into()], vec!["a".to_string(), "b".into(), "c".into()]));

        // B loses the file its numbers are kept in (its Glyx state was put back from a copy): the
        // files number from the start again, B meets the folder as a computer that has data does,
        // and nothing is taken out on either side.
        std::fs::remove_file(b.dir.join("seen.json")).unwrap();
        b.write("notes", patch(json!({ "d": { "text": "after" } })), 40);
        b.restart();
        assert!(b.round(41).reset);
        b.round(42);
        carry(&s, "b-folder", "a-folder");
        a.round(43);
        carry(&s, "a-folder", "b-folder");
        b.round(44);
        assert_eq!((a.notes(), b.notes()), (vec!["a".to_string(), "b".into(), "c".into(), "d".into()], vec!["a".to_string(), "b".into(), "c".into(), "d".into()]));
    }
}

pub(in crate::svc::sync) fn parts_look(s: &Spot) {
    let t = FolderTransport::open_at(s.place("shared"), &s.root.join("seen.json"), "a").unwrap();
    let block = "0123456789abcdef0123456789abcdef";
    let part = format!("p{}", "a".repeat(30));
    t.put(block, b"block", None).unwrap();
    t.put(&part, b"part", None).unwrap();
    // A whole listing has both; one since a while has the block only, and a part is still had.
    let all: Vec<String> = t.changes(0, Duration::ZERO).unwrap().0.into_iter().map(|c| c.name).collect();
    assert_eq!(all.len(), 2);
    t.put(&part, b"part, again", t.get(&part).unwrap().map(|g| g.1)).unwrap();
    let since: Vec<String> = t.changes(1, Duration::ZERO).unwrap().0.into_iter().map(|c| c.name).collect();
    assert!(!since.contains(&part), "{since:?}");
    assert_eq!(t.get(&part).unwrap().map(|g| g.0), Some(b"part, again".to_vec()));
}

#[test]
fn a_look_for_what_changed_passes_over_the_parts_of_large_values() {
    for s in Spot::both("folder-parts-look") {
        parts_look(&s);
    }
}

pub(in crate::svc::sync) fn deletes(s: &Spot) {
    let t = FolderTransport::open_at(s.place("shared"), &s.root.join("seen.json"), "a").unwrap();
    let part = format!("p{}", "b".repeat(30));
    assert_eq!(t.has(&part).unwrap(), Some(false));
    let first = t.put(&part, b"one", None).unwrap();
    assert_eq!(t.has(&part).unwrap(), Some(true));
    let second = t.put(&part, b"two", Some(first)).unwrap();
    assert_eq!(t.delete(&part, first), Err(PutError::Conflict(second)));
    assert_eq!(t.delete(&part, second), Ok(true));
    assert_eq!((t.has(&part).unwrap(), t.get(&part).unwrap()), (Some(false), None));
}

#[test]
fn a_block_is_deleted_only_at_the_write_last_seen_and_a_folder_says_what_it_has() {
    for s in Spot::both("folder-delete") {
        deletes(&s);
    }
}
