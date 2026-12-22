//! Several computers, each a store of its own and an engine, on one place in memory.

use std::path::PathBuf;
use std::sync::Mutex;

use super::*;
use crate::svc::storage::{lost_key, At, Op, StateKey, Write};
use crate::svc::sync::transport::{MemPlace, MemTransport};

const P: &str = "glyx.test";

fn raw() -> Value {
    json!({
        "notes": { "scope": "plugin", "kind": "user", "shape": "map" },
        "todo": { "scope": "plugin", "kind": "user", "shape": "list", "key": "todo:*", "collection": "key" },
        "note": { "scope": "plugin", "kind": "user", "key": "note:*", "collection": "label" },
        "known": { "scope": "plugin", "kind": "user", "shape": "set" },
        "draft": { "scope": "plugin", "kind": "user" },
        "memo": { "scope": "plugin", "kind": "user", "merge": true },
        "seen": { "scope": "plugin", "kind": "state", "shape": "map" },
        "read": { "scope": "plugin", "kind": "state", "shape": "set", "sync": "shared" },
        "here": { "scope": "plugin", "kind": "user", "sync": "local" },
        "days": { "scope": "plugin", "kind": "user", "shape": "map", "sync": "device" },
        "typed": { "scope": "plugin", "kind": "state", "key": "typed:*", "sync": "device" },
        "pos": { "scope": "widget", "kind": "user" }
    })
}

/// One computer.
struct Pc {
    dir: PathBuf,
    s: Arc<Storage>,
    e: Engine,
    offline: Arc<Mutex<bool>>,
    /// The place takes this computer's writes without asking what it last saw.
    blind: Arc<Mutex<bool>>,
    decls: Vec<Decl>,
    place: Arc<Mutex<MemPlace>>,
}

impl Drop for Pc {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

impl Pc {
    fn new(test: &str, id: &str, place: &Arc<Mutex<MemPlace>>, keys: &SpaceKeys) -> Self {
        let dir = std::env::temp_dir().join(format!("glyx-sync-{test}-{id}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let decls = crate::plugins::decls_from_raw(P, &raw());
        let s = Arc::new(Storage::new(dir.clone()));
        s.declare(HashMap::from([(P.to_string(), decls.clone())]));
        let transport = MemTransport::new(place, id);
        let (offline, blind) = (transport.offline.clone(), transport.blind.clone());
        let mut e = Engine::new(s.clone(), Box::new(transport), keys.clone(), id, Index::default());
        e.parts_dir = Some(dir.join("parts"));
        Pc { dir, s, e, offline, blind, decls, place: place.clone() }
    }

    /// Glyx is started again: the index is what was kept, all else of the engine is new.
    fn restart(&mut self) {
        let (device, keys, index) = (self.e.device.clone(), self.e.keys.clone(), self.e.index.clone());
        let transport = MemTransport::new(&self.place, &device);
        self.offline = transport.offline.clone();
        self.blind = transport.blind.clone();
        self.e = Engine::new(self.s.clone(), Box::new(transport), keys, &device, index);
        self.e.parts_dir = Some(self.dir.join("parts"));
        self.e.note_all();
    }

    fn decl(&self, key: &str) -> Decl {
        let own = key.strip_prefix("@w/").and_then(|r| r.split_once('/')).map(|(_, k)| k);
        self.decls.iter().find(|d| (d.scope == Scope::Widget) == own.is_some() && d.matches(own.unwrap_or(key))).unwrap().clone()
    }

    /// A page writes, and the store tells the engine what it saved.
    fn write(&mut self, key: &str, w: Write, now: u64) {
        let decl = self.decl(key);
        self.s.state_write_at(StateKey { plugin: P, lab: None, key }, &decl, w, 1, now).unwrap();
        self.e.note(P, &[key.to_string()]);
    }

    fn get(&self, key: &str) -> Value {
        self.s.get(P, key)
    }

    fn round(&mut self, now: u64) -> Round {
        self.e.round(Duration::ZERO, now).unwrap()
    }

    fn go_offline(&self, off: bool) {
        *self.offline.lock().unwrap() = off;
    }
}

fn pcs(test: &str, ids: &[&str]) -> (Arc<Mutex<MemPlace>>, Vec<Pc>) {
    let place = Arc::new(Mutex::new(MemPlace::default()));
    let keys = SpaceKeys::new_random();
    (place.clone(), ids.iter().map(|id| Pc::new(test, id, &place, &keys)).collect())
}

fn patch(v: Value) -> Write {
    Write::Patch { patch: v, default: None }
}

fn insert(id: &str) -> Write {
    Write::Ops { ops: vec![Op::Insert { item: json!({ "id": id, "text": id }), at: At::End }], default: None }
}

fn remove(id: &str) -> Write {
    Write::Ops { ops: vec![Op::RemoveIds(vec![id.to_string()])], default: None }
}

fn ids(v: &Value) -> Vec<String> {
    let mut out: Vec<String> = match v {
        Value::Object(o) => o.keys().cloned().collect(),
        Value::Array(a) => a.iter().map(|x| x.get("id").and_then(Value::as_str).or(x.as_str()).unwrap().to_string()).collect(),
        _ => Vec::new(),
    };
    out.sort();
    out
}

#[test]
fn what_one_computer_writes_reaches_the_other_and_back() {
    let (place, mut pc) = pcs("basic", &["a", "b"]);
    pc[0].write("notes", patch(json!({ "n1": { "text": "milk" } })), 10);
    pc[0].write("todo:Home", insert("t1"), 11);
    pc[0].write("draft", Write::Set(json!("hello")), 12);
    // What stays on a computer: a mark, a state its plugin keeps local, a widget's own.
    pc[0].write("seen", patch(json!({ "x": 1 })), 13);
    pc[0].write("here", Write::Set(json!("only A")), 14);
    pc[0].write("@w/w-1/pos", Write::Set(json!(3)), 15);
    // A mark its plugin asked to share goes.
    pc[0].write("read", Write::Ops { ops: vec![Op::Add(vec![json!("story")])], default: None }, 16);
    assert_eq!(pc[0].round(20).pushed, 4);
    // Nothing of the names or the text is readable at the place.
    let names = place.lock().unwrap().names();
    assert_eq!(names.len(), 4);
    assert!(names.iter().all(|n| n.len() == 32 && !n.contains("notes")));
    // B takes them in; its pages are told of each.
    let heard: Arc<Mutex<Vec<String>>> = Arc::default();
    let to = heard.clone();
    pc[1].e.on_change(Box::new(move |plugin, _, changed, _| {
        assert_eq!(plugin, P);
        to.lock().unwrap().extend(changed.iter().map(|(k, _)| k.clone()));
    }));
    let r = pc[1].round(30);
    assert_eq!((r.pulled, r.pushed), (4, 0));
    assert_eq!(pc[1].get("notes"), json!({ "n1": { "text": "milk" } }));
    assert_eq!(pc[1].get("todo:Home"), json!([{ "id": "t1", "text": "t1" }]));
    assert_eq!((pc[1].get("draft"), pc[1].get("read")), (json!("hello"), json!(["story"])));
    assert_eq!((pc[1].get("seen"), pc[1].get("here"), pc[1].get("@w/w-1/pos")), (Value::Null, Value::Null, Value::Null));
    let mut told = heard.lock().unwrap().clone();
    told.sort();
    assert_eq!(told, ["draft", "notes", "read", "todo:Home"]);
    // B changes one; A gets it. Then nothing more moves, either way.
    pc[1].write("notes", patch(json!({ "n2": { "text": "eggs" } })), 40);
    assert_eq!(pc[1].round(41).pushed, 1);
    assert_eq!(pc[0].round(42).pulled, 1);
    assert_eq!(ids(&pc[0].get("notes")), ["n1", "n2"]);
    let puts = place.lock().unwrap().puts;
    for i in [0, 1, 0, 1] {
        pc[i].e.note_all();
        assert_eq!(pc[i].round(50), Round::default());
    }
    assert_eq!(place.lock().unwrap().puts, puts);
    // The index reads back from what was kept of it.
    assert_eq!(Index::from_json(&pc[0].e.index.to_json()), pc[0].e.index);
}

#[test]
fn changes_made_apart_meet_and_deletes_stay_deleted() {
    let (_place, mut pc) = pcs("apart", &["a", "b"]);
    pc[0].write("notes", Write::Set(json!({ "x": { "n": 1 }, "y": { "n": 1 }, "z": { "n": 1 } })), 10);
    pc[0].write("todo:Home", Write::Set(json!([{ "id": "x" }, { "id": "y" }])), 10);
    pc[0].round(11);
    pc[1].round(12);
    // Off the network, each changes the same keys: A deletes x and adds a, B edits y and adds b.
    for p in &pc {
        p.go_offline(true);
    }
    pc[0].write("notes", patch(json!({ "x": null, "a": { "n": 2 } })), 20);
    pc[0].write("todo:Home", Write::Ops { ops: vec![Op::RemoveIds(vec!["x".into()])], default: None }, 20);
    pc[1].write("notes", patch(json!({ "y": { "n": 3 }, "b": { "n": 3 } })), 25);
    pc[1].write("todo:Home", insert("b"), 25);
    assert!(pc[0].e.round(Duration::ZERO, 26).is_err(), "no network: nothing sent, nothing lost");
    assert!(pc[0].e.has_marks());
    // Back on: A sends, B merges and sends the result, A takes it.
    for p in &pc {
        p.go_offline(false);
    }
    pc[0].round(30);
    pc[1].round(31);
    pc[0].round(32);
    for p in &pc {
        assert_eq!(p.get("notes"), pc[0].get("notes"));
        assert_eq!(ids(&p.get("notes")), ["a", "b", "y", "z"]);
        assert_eq!(p.get("notes")["y"], json!({ "n": 3 }));
        assert_eq!(ids(&p.get("todo:Home")), ["b", "y"]);
    }
    // A key deleted whole on one goes on the other.
    pc[1].write("draft", Write::Set(json!("soon gone")), 40);
    pc[1].round(41);
    pc[0].round(42);
    assert_eq!(pc[0].get("draft"), json!("soon gone"));
    pc[1].write("draft", Write::Delete, 43);
    pc[1].round(44);
    pc[0].round(45);
    assert_eq!(pc[0].get("draft"), Value::Null);
}

#[test]
fn of_two_plain_values_the_later_stands_on_both_and_the_other_is_kept() {
    let (_place, mut pc) = pcs("value", &["a", "b"]);
    pc[0].write("draft", Write::Set(json!("base")), 10);
    pc[0].round(11);
    pc[1].round(12);
    // Both change it apart; B's is the later.
    pc[0].write("draft", Write::Set(json!("from A")), 20);
    pc[1].write("draft", Write::Set(json!("from B")), 25);
    pc[0].round(30);
    pc[1].round(31);
    pc[0].round(32);
    pc[1].round(33);
    assert_eq!((pc[0].get("draft"), pc[1].get("draft")), (json!("from B"), json!("from B")));
    // A's lost. It is kept for a while on B, the computer that saw both and chose.
    assert_eq!(pc[1].get(&lost_key("draft"))["value"], json!("from A"));
    assert_eq!(pc[0].get(&lost_key("draft")), Value::Null);
    // Kept on disk, not in memory alone: B's own value stood, so nothing of it was to save, and
    // A's beside it went with the next start.
    pc[1].s.flush().unwrap();
    assert_eq!(Storage::new(pc[1].dir.clone()).get(P, &lost_key("draft"))["value"], json!("from A"));
    // B's user wants A's back: it stands again on both, and what stood is the one kept now.
    let decl = pc[1].decl("draft");
    assert!(pc[1].s.lost_restore(P, "draft", &decl, 34).unwrap().is_some());
    pc[1].e.note(P, &["draft".to_string()]);
    pc[1].round(35);
    pc[0].round(36);
    assert_eq!((pc[0].get("draft"), pc[1].get("draft")), (json!("from A"), json!("from A")));
    assert_eq!(pc[1].s.lost_list(P), [("draft".to_string(), json!({ "value": "from B", "t": 34, "at": 34, "mine": true }))]);
    // The other way round in time: A's later one stands, though B sends last.
    pc[1].write("draft", Write::Set(json!("B early")), 40);
    pc[0].write("draft", Write::Set(json!("A late")), 45);
    pc[0].round(50);
    pc[1].round(51);
    pc[0].round(52);
    pc[1].round(53);
    assert_eq!((pc[0].get("draft"), pc[1].get("draft")), (json!("A late"), json!("A late")));
    assert_eq!(pc[1].get(&lost_key("draft"))["value"], json!("B early"));
    // Kept a while (it lost at 51), then forgotten; at once when the user says so.
    assert!(!pc[1].s.lost_put(P, "draft", None, Some(51)));
    assert_eq!(pc[1].s.lost_list(P).len(), 1);
    assert!(pc[1].s.lost_put(P, "draft", None, Some(52)));
    assert!(pc[1].s.lost_list(P).is_empty() && pc[1].s.lost_restore(P, "draft", &decl, 60).unwrap().is_none());
    assert_eq!(pc[1].get("draft"), json!("A late"));
}

#[test]
fn a_plain_value_its_plugin_merges_waits_for_a_page_and_what_the_page_makes_stands_on_both() {
    let (_place, mut pc) = pcs("own-merge", &["a", "b"]);
    let heard = Arc::new(Mutex::new(Vec::new()));
    let h = heard.clone();
    pc[1].e.on_held(Box::new(move |plugin, decl, key, from| h.lock().unwrap().push(format!("{plugin} {} {key} {}", decl.name, from["id"].as_str().unwrap_or("")))));
    pc[0].write("memo", Write::Set(json!("milk")), 10);
    pc[0].round(11);
    pc[1].round(12);
    // Both add a line apart. B's is the later: by the clock alone A's line would be lost.
    pc[0].write("memo", Write::Set(json!("milk\neggs")), 20);
    pc[1].write("memo", Write::Set(json!("milk\nbread")), 25);
    pc[0].round(30);
    let r = pc[1].round(31);
    // B keeps its own for now; A's waits for a page of the plugin, which is told. Nothing is
    // sent over A's, and nothing is put among the values that lost.
    assert_eq!((pc[1].get("memo"), r.pushed), (json!("milk\nbread"), 0));
    assert_eq!(pc[1].get("@import/memo")["value"], json!("milk\neggs"));
    assert_eq!(*heard.lock().unwrap(), ["glyx.test memo memo a"]);
    assert_eq!(pc[1].get(&lost_key("memo")), Value::Null);
    pc[0].round(32);
    assert_eq!(pc[0].get("memo"), json!("milk\neggs"));
    // B's page merges the two (as the SDK does with the state's `merge`), and that stands:
    // sent to A, which had not changed it since and takes it as it is.
    let decl = pc[1].decl("memo");
    let w = pc[1].s.merge_held(StateKey { plugin: P, lab: None, key: "memo" }, &decl, json!("milk\nbread\neggs"), 1, Some(1), true).unwrap().unwrap();
    assert_eq!(w.value, json!("milk\nbread\neggs"));
    assert_eq!(pc[1].get("@import/memo"), Value::Null);
    pc[1].e.note(P, &["memo".to_string()]);
    assert_eq!(pc[1].round(40).pushed, 1);
    pc[0].round(41);
    assert_eq!((pc[0].get("memo"), pc[1].get("memo")), (json!("milk\nbread\neggs"), json!("milk\nbread\neggs")));
    assert_eq!(pc[0].get("@import/memo"), Value::Null);
    // A change by one alone still goes straight over, with no page asked.
    pc[0].write("memo", Write::Set(json!("done")), 50);
    pc[0].round(51);
    pc[1].round(52);
    assert_eq!((pc[1].get("memo"), heard.lock().unwrap().len()), (json!("done"), 1));
    // A manifest may ask for it of a plain value only.
    let said = |raw: Value| check_class(raw.as_object().unwrap(), "state.x");
    assert!(said(json!({ "merge": true })).is_empty() && said(json!({ "shape": "value", "merge": false })).is_empty());
    assert!(said(json!({ "shape": "map", "merge": true }))[0].contains("plain value") && said(json!({ "merge": "yes" }))[0].contains("true or false"));
}

#[test]
fn an_earlier_version_is_brought_back_and_goes_to_the_others() {
    let (_place, mut pc) = pcs("versions", &["a", "b"]);
    pc[0].write("notes", patch(json!({ "n1": { "text": "one" } })), 10);
    pc[0].write("draft", Write::Set(json!("first thoughts")), 10);
    pc[0].round(11);
    assert!(pc[0].e.versions(P, "notes").unwrap().is_empty(), "written once: nothing earlier");
    // A note is deleted and the draft written over, by mistake, and both reach the other computer.
    pc[0].write("notes", patch(json!({ "n1": null, "n2": { "text": "two" } })), 20);
    pc[0].write("draft", Write::Set(json!("second thoughts")), 20);
    pc[0].round(21);
    pc[1].round(22);
    assert_eq!((ids(&pc[1].get("notes")), pc[1].get("draft")), (vec!["n2".to_string()], json!("second thoughts")));
    // The place kept the write before. From either computer: what it held is looked at, then
    // brought back. A map gets its items back and loses none it has now.
    let old = pc[1].e.versions(P, "notes").unwrap();
    assert_eq!((old.len(), old[0].by.as_str()), (1, "a"));
    assert_eq!(pc[1].e.version_value(P, "notes", old[0].seq).unwrap(), json!({ "n1": { "text": "one" } }));
    assert!(pc[1].e.restore(P, "notes", old[0].seq, 30).unwrap());
    assert_eq!(ids(&pc[1].get("notes")), ["n1", "n2"]);
    // A plain value takes the earlier one's place; the one that stood is kept, to be put back.
    let old = pc[1].e.versions(P, "draft").unwrap();
    assert!(pc[1].e.restore(P, "draft", old[0].seq, 31).unwrap());
    assert_eq!((pc[1].get("draft"), pc[1].get(&lost_key("draft"))["value"].clone()), (json!("first thoughts"), json!("second thoughts")));
    // It is a change like any other: the first computer gets it.
    assert_eq!(pc[1].round(40).pushed, 2);
    pc[0].round(41);
    assert_eq!((ids(&pc[0].get("notes")), pc[0].get("draft")), (vec!["n1".to_string(), "n2".to_string()], json!("first thoughts")));
    assert!(pc[1].e.take_events().iter().any(|e| e.what == "restored" && e.key == "draft"));
    // A version that is not there, and one of a key this computer does not sync.
    assert!(pc[1].e.restore(P, "notes", 999, 50).is_err() && pc[1].e.versions(P, "here").unwrap().is_empty());
    assert_eq!(pc[1].e.synced_keys()[P], ["draft", "notes"]);
}

#[test]
fn a_computer_gone_for_good_is_let_go_of_everywhere_or_taken_over_by_the_one_that_replaces_it() {
    let (_place, mut pc) = pcs("replaced", &["a", "old", "new"]);
    pc[1].e.name = "LAPTOP".into();
    let of = |pc: &Pc, key: &str| {
        let mut ids: Vec<String> = pc.s.copies_of(P, key).keys().cloned().collect();
        ids.sort();
        ids
    };
    let all = |pc: &mut Vec<Pc>, now: u64| {
        for _ in 0..2 {
            for (i, c) in pc.iter_mut().enumerate() {
                let r = c.round(now + i as u64);
                assert!(r.rejected.is_empty(), "{:?}", r.rejected);
            }
        }
    };
    // Each counts its own days; the laptop is then installed anew, and is "new" from then on.
    pc[0].write("days", patch(json!({ "mon": 3 })), 1_000);
    pc[1].write("days", patch(json!({ "mon": 5, "tue": 1 })), 1_100);
    pc[1].write("typed:en", Write::Set(json!(40)), 1_100);
    pc[2].write("days", patch(json!({ "wed": 7 })), 1_200);
    all(&mut pc, 2_000);
    assert_eq!((of(&pc[0], "days"), of(&pc[2], "days")), (vec!["new".to_string(), "old".to_string()], vec!["a".to_string(), "old".to_string()]));
    assert_eq!(pc[2].e.copies()["old"], ("LAPTOP".to_string(), BTreeMap::from([(P.to_string(), 2)])));
    // "new" takes "old" over: what the old install counted is the new one's own from now on,
    // added to what it counted itself, and its copies are gone here.
    assert_eq!(pc[2].e.forget("old", true, 3_000).unwrap(), 2);
    assert_eq!(pc[2].get("days"), json!({ "mon": 5, "tue": 1, "wed": 7 }));
    assert_eq!((pc[2].get("typed:en"), of(&pc[2], "days")), (json!(40), vec!["a".to_string()]));
    assert!(!pc[2].e.copies().contains_key("old"));
    // The others hear of the end of the old one's copies, and get the new one's with both in it:
    // nothing is counted twice.
    pc[2].round(3_100);
    pc[0].round(3_200);
    assert_eq!(of(&pc[0], "days"), ["new"]);
    assert_eq!(pc[0].s.copies_of(P, "days")["new"]["value"], json!({ "mon": 5, "tue": 1, "wed": 7 }));
    assert!(pc[0].s.copies_of(P, "typed:en").keys().eq(["new"]));
    // Only the end of a copy is taken from another computer than its own: a value written in
    // its name is not.
    let name = pc[0].e.keys.name(P, &copy_key("a", "days"));
    let forged = json!({ "f": 1, "plugin": P, "key": copy_key("a", "days"), "by": "new", "moved": "new", "copy": { "value": { "mon": 999 } } });
    let seq = pc[2].e.index.blocks[&name].seq;
    let body = pc[2].e.keys.seal(&name, &pack(&forged)).unwrap();
    pc[2].e.transport.put(&name, &body, Some(seq)).unwrap();
    pc[2].e.index.blocks.remove(&name);
    assert_eq!(pc[2].round(4_000).rejected, [name]);
    assert_eq!(pc[2].s.copies_of(P, "days")["a"]["value"], json!({ "mon": 3 }));
    // Let go of without taking over: the copies go, this computer's own is untouched.
    assert_eq!(pc[0].e.forget("new", false, 5_000).unwrap(), 2);
    assert_eq!((pc[0].get("days"), of(&pc[0], "days").len(), pc[0].e.forget("new", false, 5_100).unwrap()), (json!({ "mon": 3 }), 0, 0));
    assert_eq!(pc[0].e.forget("a", true, 5_200).unwrap(), 0, "never its own");
}

#[test]
fn a_block_is_as_large_as_a_step_whatever_it_holds() {
    // What the place sees of a block is its size: rounded up, a line more in a note does not show.
    let short = json!({ "f": 1, "text": "a" });
    let longer = json!({ "f": 1, "text": "a".repeat(300) });
    assert_eq!((pack(&short).len(), pack(&longer).len()), (1024, 1024));
    assert_eq!((unpack(&pack(&short)), unpack(&pack(&longer))), (Some(short), Some(longer)));
    // Random text does not compress: 40 KB of it is the next 16 KB up.
    let large = json!({ "text": crate::svc::sync::crypto::hex(&crate::svc::sync::crypto::random::<20000>()) });
    let packed = pack(&large);
    assert!(packed.len().is_multiple_of(16 * 1024) && packed.len() < 40_000 + 16 * 1024, "{}", packed.len());
    assert_eq!(unpack(&packed), Some(large));
    assert_eq!((padded(1), padded(1024), padded(1025), padded(16 * 1024), padded(16 * 1024 + 1)), (1024, 1024, 2048, 16 * 1024, 32 * 1024));
}

#[test]
fn a_write_that_did_not_see_this_computers_last_one_is_merged_not_put_in_its_place() {
    let (place, mut pc) = pcs("vector", &["a", "b"]);
    let settle = |pc: &mut Vec<Pc>, now: u64| {
        for i in 0..4 {
            pc[i % 2].round(now + i as u64);
        }
        let quiet: Vec<usize> = (0..2).map(|i| pc[i].round(now + 10 + i as u64).pushed).collect();
        assert_eq!(quiet, [0, 0], "nothing left to send once both have all");
    };
    pc[0].write("notes", patch(json!({ "n1": { "text": "one" } })), 10);
    pc[1].write("draft", Write::Set(json!("b0")), 10);
    settle(&mut pc, 11);

    // Catching up over writes it never saw one by one is still a plain take: nothing changed
    // on B, and A's last write includes all B ever sent. No value of B's is put among the lost.
    pc[0].write("draft", Write::Set(json!("a1")), 20);
    pc[0].round(21);
    pc[0].write("draft", Write::Set(json!("a2")), 22);
    pc[0].round(23);
    pc[1].round(24);
    assert_eq!((pc[1].get("draft"), pc[1].get(&lost_key("draft"))), (json!("a2"), Value::Null));
    assert_eq!(pc[1].e.take_events().last().unwrap().what, "received");

    // A place that takes any write, whatever its writer last saw (a folder two sync programs
    // write to). Both add a note; A's reaches the place, then B's goes over it unseen.
    *pc[0].blind.lock().unwrap() = true;
    *pc[1].blind.lock().unwrap() = true;
    pc[0].write("notes", patch(json!({ "a": { "text": "from A" } })), 30);
    pc[1].write("notes", patch(json!({ "b": { "text": "from B" } })), 31);
    pc[0].round(32);
    assert_eq!(pc[1].e.push(33).unwrap().pushed, 1);
    // A changed nothing since it sent, and the place holds a later write: by the place's
    // numbers alone it would take B's in its own's place, and lose its note. The block says it
    // was written without A's last one, so A merges, and both end with both.
    pc[0].round(34);
    assert_eq!(ids(&pc[0].get("notes")), ["a", "b", "n1"]);
    assert_eq!(pc[0].e.take_events().iter().map(|e| e.what).collect::<Vec<_>>()[4..], ["sent", "merged", "sent"]);
    settle(&mut pc, 35);
    assert_eq!((ids(&pc[0].get("notes")), ids(&pc[1].get("notes"))), (vec!["a".to_string(), "b".into(), "n1".into()], vec!["a".to_string(), "b".into(), "n1".into()]));
    // The other way round, with a delete: B's reaches the place, A's goes over it. What A
    // deleted stays deleted on both, and what B added is on both.
    pc[0].write("notes", patch(json!({ "n1": null })), 50);
    pc[1].write("notes", patch(json!({ "c": { "text": "more from B" } })), 51);
    pc[1].round(52);
    assert_eq!(pc[0].e.push(53).unwrap().pushed, 1);
    settle(&mut pc, 54);
    assert_eq!((ids(&pc[0].get("notes")), ids(&pc[1].get("notes"))), (vec!["a".to_string(), "b".into(), "c".into()], vec!["a".to_string(), "b".into(), "c".into()]));
    // Two plain values written past each other: the later stands on both, the other is kept.
    pc[0].write("draft", Write::Set(json!("A's line")), 60);
    pc[1].write("draft", Write::Set(json!("B's line")), 61);
    pc[0].round(62);
    pc[1].e.push(63).unwrap();
    settle(&mut pc, 64);
    assert_eq!((pc[0].get("draft"), pc[1].get("draft")), (json!("B's line"), json!("B's line")));
    assert_eq!(pc[0].get(&lost_key("draft"))["value"], json!("A's line"));
    *pc[0].blind.lock().unwrap() = false;
    *pc[1].blind.lock().unwrap() = false;

    // A place that hands an earlier write out again as a new one (a server that is wrong, or
    // lies): it has the note that was deleted since, and lacks the last one. Neither computer
    // changed anything, and neither goes back to it.
    pc[0].write("notes", patch(json!({ "d": { "text": "the last" } })), 70);
    settle(&mut pc, 71);
    let name = pc[0].e.keys.name(P, "notes");
    assert!(place.lock().unwrap().roll_back(&name));
    settle(&mut pc, 80);
    assert_eq!((ids(&pc[0].get("notes")), ids(&pc[1].get("notes"))), (vec!["a".to_string(), "b".into(), "c".into(), "d".into()], vec!["a".to_string(), "b".into(), "c".into(), "d".into()]));

    // What a computer agreed on is kept with the index, and an index from before blocks said
    // what they include reads as one that asks nothing of them.
    let kept = pc[0].e.index.to_json();
    assert_eq!(Index::from_json(&kept), pc[0].e.index);
    assert!(pc[0].e.index.blocks[&name].vector.len() == 2 && kept["blocks"][&name]["vector"]["a"].is_u64());
    let before = json!({ "cursor": 3, "blocks": { "n": { "plugin": P, "key": "notes", "seq": 3, "rev": 2 } } });
    assert_eq!(Index::from_json(&before).blocks["n"], Entry { plugin: P.into(), key: "notes".into(), seq: 3, rev: Some(2), vector: Vector::new() });
    assert!(includes(&Vector::from([("a".into(), 2), ("b".into(), 5)]), &Vector::from([("a".into(), 2)])) && includes(&Vector::new(), &Vector::new()));
    assert!(!includes(&Vector::from([("a".into(), 1)]), &Vector::from([("a".into(), 2)])) && !includes(&Vector::new(), &Vector::from([("b".into(), 1)])));
}

#[test]
fn two_computers_that_both_hold_data_meet_and_nothing_is_taken_out() {
    let (_place, mut pc) = pcs("join", &["a", "b"]);
    // Each used Glyx on its own for a while. B deleted w2 long ago: it has no say over A's.
    pc[0].write("known", Write::Set(json!(["w1", "w2"])), 10);
    pc[1].write("known", Write::Set(json!(["w2", "w3"])), 11);
    pc[1].write("known", Write::Ops { ops: vec![Op::Remove(vec![json!("w2")])], default: None }, 12);
    pc[0].write("notes", Write::Set(json!({ "n": { "t": "A's" } })), 13);
    pc[1].write("notes", Write::Set(json!({ "n": { "t": "B's, later" }, "m": { "t": "B only" } })), 14);
    pc[0].round(20);
    pc[1].round(21);
    pc[0].round(22);
    for p in &pc {
        assert_eq!(ids(&p.get("known")), ["w1", "w2", "w3"]);
        assert_eq!(p.get("notes"), json!({ "n": { "t": "B's, later" }, "m": { "t": "B only" } }));
    }
}

#[test]
fn a_change_that_would_take_out_much_is_held_until_the_user_says() {
    let (_place, mut pc) = pcs("fuse", &["a", "b"]);
    let all: Map<String, Value> = (0..20).map(|i| (format!("n{i}"), json!({ "t": i }))).collect();
    pc[0].write("notes", Write::Set(Value::Object(all)), 10);
    pc[0].round(11);
    pc[1].round(12);
    assert_eq!(ids(&pc[1].get("notes")).len(), 20);
    // A's notes are emptied (a bug, a slip): B does not follow.
    pc[0].write("notes", Write::Set(json!({ "n0": { "t": 0 } })), 20);
    pc[0].round(21);
    let r = pc[1].round(22);
    assert_eq!(r.pulled, 0);
    assert_eq!(ids(&pc[1].get("notes")).len(), 20);
    assert_eq!(pc[1].e.held.len(), 1);
    let held = pc[1].e.held[0].clone();
    assert_eq!((held.key.as_str(), held.by.as_str(), held.have, held.lose), ("notes", "a", 20, 19));
    // Glyx is started again before the user said: it is held again, not forgotten, and B's
    // own next change of the key does not undo A's without a word either.
    pc[1].restart();
    assert!(pc[1].e.held.is_empty());
    let r = pc[1].round(22);
    assert_eq!((r.pulled, r.pushed, pc[1].e.held.len(), ids(&pc[1].get("notes")).len()), (0, 0, 1, 20));
    pc[1].restart();
    pc[1].write("notes", patch(json!({ "mine": { "t": 99 } })), 22);
    let r = pc[1].round(22);
    assert_eq!((r.pulled, r.pushed, pc[1].e.held.len(), ids(&pc[1].get("notes")).len()), (0, 0, 1, 21));
    pc[0].round(22);
    assert_eq!(ids(&pc[0].get("notes")), ["n0"]);
    pc[1].write("notes", patch(json!({ "mine": null })), 22);
    let held = pc[1].e.held[0].clone();
    // Asked again, it is still held, and B's later changes of other keys go on.
    pc[1].write("draft", Write::Set(json!("still syncing")), 23);
    pc[1].round(24);
    pc[0].round(25);
    assert_eq!((pc[0].get("draft"), ids(&pc[1].get("notes")).len()), (json!("still syncing"), 20));
    // The user keeps B's: it goes back to A.
    pc[1].e.keep_mine(&held.name, 30).unwrap();
    assert!(pc[1].e.held.is_empty());
    pc[0].round(31);
    assert_eq!(ids(&pc[0].get("notes")).len(), 20);
    // Emptied again, and this time the user lets it through.
    pc[0].write("notes", Write::Set(json!({ "n1": { "t": 1 } })), 40);
    pc[0].round(41);
    pc[1].round(42);
    let name = pc[1].e.held[0].name.clone();
    pc[1].e.allow(&name);
    assert_eq!(pc[1].round(43).pulled, 1);
    assert_eq!((ids(&pc[1].get("notes")), pc[1].e.held.len()), (vec!["n1".to_string()], 0));
    // A few items, or a few of many, are no alarm.
    pc[0].write("known", Write::Set(json!(["a", "b", "c"])), 50);
    pc[0].round(51);
    pc[1].round(52);
    pc[0].write("known", Write::Set(json!(["a"])), 53);
    pc[0].round(54);
    pc[1].round(55);
    assert_eq!((pc[1].get("known"), pc[1].e.held.len()), (json!(["a"]), 0));
}

#[test]
fn a_plugin_kept_off_this_computer_neither_sends_nor_takes() {
    let (place, mut pc) = pcs("off", &["a", "b"]);
    pc[1].e.off.insert(P.to_string());
    pc[0].write("notes", patch(json!({ "n": 1 })), 10);
    pc[1].write("notes", patch(json!({ "private": 1 })), 11);
    pc[0].round(12);
    assert_eq!(pc[1].round(13), Round::default());
    assert_eq!(pc[1].get("notes"), json!({ "private": 1 }));
    assert_eq!(place.lock().unwrap().puts, 1);
    // Turned on later: the two meet as two computers that both hold data.
    pc[1].e.off.clear();
    pc[1].e.index = Index::default();
    pc[1].e.note_all();
    pc[1].round(20);
    pc[0].round(21);
    for p in &pc {
        assert_eq!(ids(&p.get("notes")), ["n", "private"]);
    }
}

#[test]
fn a_place_that_swaps_or_changes_blocks_is_not_believed() {
    let (place, mut pc) = pcs("hostile", &["a", "b"]);
    pc[0].write("notes", patch(json!({ "n": 1 })), 10);
    pc[0].write("draft", Write::Set(json!("mine")), 11);
    pc[0].round(12);
    let (notes, draft) = (pc[0].e.keys.name(P, "notes"), pc[0].e.keys.name(P, "draft"));
    // The draft's block is given as the notes': it does not open under that name.
    place.lock().unwrap().swap(&draft, &notes);
    let r = pc[1].round(20);
    assert_eq!(r.rejected, std::slice::from_ref(&notes));
    assert_eq!((pc[1].get("notes"), pc[1].get("draft")), (Value::Null, json!("mine")));
    // A byte of a block changed: refused.
    place.lock().unwrap().bend(&draft);
    pc[1].e.index = Index::default();
    let r = pc[1].round(21);
    assert!(r.rejected.contains(&draft), "{r:?}");
    // A computer with another key reads nothing, and says so.
    let mut stranger = Pc::new("hostile", "c", &place, &SpaceKeys::new_random());
    let r = stranger.round(22);
    assert_eq!((r.pulled, r.rejected.len()), (0, 2));
    // One whose key is a generation behind asks for the keyring instead of dropping the block.
    let mut ahead = pc[0].e.keys.clone();
    ahead.epochs.insert(2, crate::svc::sync::crypto::SpaceKey::new_random());
    pc[0].e.keys = ahead;
    pc[0].write("known", Write::Set(json!(["w"])), 30);
    pc[0].round(31);
    let before = pc[1].e.index.cursor;
    let r = pc[1].round(32);
    assert!(r.need_keys);
    assert_eq!(pc[1].e.index.cursor, before, "read again once the key is here");
    pc[1].e.keys = pc[0].e.keys.clone();
    pc[1].round(33);
    assert_eq!(pc[1].get("known"), json!(["w"]));
}

/// A small generator with a seed, so a run that fails can be run again.
struct Rng(u64);
impl Rng {
    fn next(&mut self, n: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % n
    }
}

#[test]
fn three_computers_doing_anything_in_any_order_end_the_same() {
    for seed in [1u64, 7, 42, 2026, 99_991] {
        let test = format!("random-{seed}");
        let (_place, mut pc) = pcs(&test, &["a", "b", "c"]);
        let mut rng = Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
        let mut now = 100;
        for _ in 0..400 {
            now += 1 + rng.next(3);
            let i = rng.next(3) as usize;
            let id = format!("i{}", rng.next(6));
            match rng.next(12) {
                0 | 1 => pc[i].write("notes", patch(json!({ id.as_str(): { "n": now } })), now),
                2 => pc[i].write("notes", patch(json!({ id.as_str(): null })), now),
                3 | 4 => pc[i].write("todo:Home", insert(&id), now),
                5 => pc[i].write("todo:Home", Write::Ops { ops: vec![Op::RemoveIds(vec![id.clone()])], default: None }, now),
                6 => pc[i].write("known", Write::Ops { ops: vec![Op::Add(vec![json!(id)])], default: None }, now),
                7 => pc[i].write("known", Write::Ops { ops: vec![Op::Remove(vec![json!(id)])], default: None }, now),
                8 => pc[i].write("draft", Write::Set(json!(format!("{id} at {now} on {i}"))), now),
                9 => pc[i].go_offline(rng.next(2) == 0),
                _ => {
                    let _ = pc[i].e.round(Duration::ZERO, now);
                }
            }
        }
        // Everyone back on the network, and rounds until nothing moves.
        for p in &pc {
            p.go_offline(false);
        }
        let mut quiet = 0;
        for turn in 0..60 {
            now += 1;
            let r = pc[turn % 3].round(now);
            assert!(r.rejected.is_empty() && !r.need_keys, "seed {seed}: {r:?}");
            quiet = if r.pushed + r.pulled == 0 { quiet + 1 } else { 0 };
            if quiet >= 6 {
                break;
            }
        }
        assert!(quiet >= 6, "seed {seed}: never came to rest");
        for key in ["notes", "todo:Home", "known", "draft"] {
            let first = pc[0].get(key);
            for p in &pc[1..] {
                assert_eq!(p.get(key), first, "seed {seed}: {key} differs");
            }
        }
        assert!(pc.iter().all(|p| p.e.held.is_empty()), "seed {seed}");
    }
}

/// A dashboard in memory: the config as JSON; with `comments`, a file whose comments a change
/// would drop, which waits for the user; with `unfit`, one no change goes in.
#[derive(Default)]
struct Board {
    value: Mutex<Value>,
    comments: Mutex<bool>,
    unfit: Mutex<bool>,
    /// The file does not read as a config just now.
    unread: Mutex<bool>,
    applied: Mutex<usize>,
    /// The Windows name this computer's pages are claimed under before it first meets the
    /// others' (`Dashboard::claim`); none: they are not.
    device: Option<String>,
}

impl Board {
    fn new(value: Value) -> Arc<Self> {
        Arc::new(Board { value: Mutex::new(value), ..Board::default() })
    }
    fn pages(&self) -> Vec<String> {
        self.value.lock().unwrap()["pages"].as_array().unwrap().iter().map(|p| p["name"].as_str().unwrap().to_string()).collect()
    }
}

impl Dashboard for Board {
    fn parts(&self) -> Option<crate::svc::sync::board::Parts> {
        if *self.unread.lock().unwrap() {
            return None;
        }
        Some(crate::svc::sync::board::parts_of(&self.value.lock().unwrap()))
    }
    fn apply(&self, puts: &BTreeMap<String, Value>, gone: &[String], _by: &str, drop_comments: bool) -> Result<(), crate::svc::sync::board::Refused> {
        if *self.comments.lock().unwrap() && !drop_comments {
            return Err(crate::svc::sync::board::Refused::Comments);
        }
        if *self.unfit.lock().unwrap() {
            return Err(crate::svc::sync::board::Refused::Failed("not a valid config here".into()));
        }
        crate::svc::sync::board::apply_to(&mut self.value.lock().unwrap(), puts, gone);
        *self.applied.lock().unwrap() += 1;
        Ok(())
    }
    fn claim(&self, name: &str, drop_comments: bool) -> Result<(), crate::svc::sync::board::Refused> {
        let Some(device) = &self.device else { return Ok(()) };
        let mut value = self.value.lock().unwrap();
        let mut n = 0;
        let mut new_id = |prefix: &str| {
            n += 1;
            format!("{prefix}{device}-{n}")
        };
        let mut claimed = value.clone();
        if !crate::svc::sync::board::claim(&mut claimed, device, name, &mut new_id) {
            return Ok(());
        }
        if *self.comments.lock().unwrap() && !drop_comments {
            return Err(crate::svc::sync::board::Refused::Comments);
        }
        *value = claimed;
        // Written as a config is, without the comments.
        *self.comments.lock().unwrap() = false;
        Ok(())
    }
}

#[test]
fn two_dashboards_shared_the_first_time_sit_side_by_side_each_a_profile_of_its_own() {
    let (_place, mut pc) = pcs("board-claim", &["a", "b"]);
    let board = |device: &str, page: &str| Arc::new(Board { value: Mutex::new(json!({ "theme": { "preset": "dark" }, "pages": [{ "name": "Home" }, { "name": page }] })), device: Some(device.into()), ..Board::default() });
    let (home, office) = (board("HOME-PC", "Media"), board("OFFICE-PC", "Work"));
    // Office's glyx.yml has comments: making its profile waits for the user, and nothing goes.
    *office.comments.lock().unwrap() = true;
    pc[0].e.name = "Home".into();
    pc[1].e.name = "Office".into();
    pc[0].e.share_dashboard(Some(home.clone()));
    pc[1].e.share_dashboard(Some(office.clone()));
    pc[0].round(10);
    assert_eq!(pc[1].round(11).pushed, 0);
    assert!(pc[1].e.held_board.is_some());
    assert_eq!(office.pages(), ["Home", "Work"]);
    pc[1].e.say_board(true);
    for now in 12..16 {
        pc[(now % 2) as usize].round(now);
    }
    // Both Homes are there, each in the profile of its computer, on both.
    for b in [&home, &office] {
        let v = b.value.lock().unwrap().clone();
        let mut names = b.pages();
        names.sort();
        assert_eq!(names, ["Home", "Home", "Media", "Work"], "{v}");
        let profiles: Vec<&str> = v["profiles"].as_array().unwrap().iter().map(|p| p["device"].as_str().unwrap()).collect();
        assert_eq!(profiles.len(), 2, "{v}");
        assert!(profiles.contains(&"HOME-PC") && profiles.contains(&"OFFICE-PC"));
        let device_of = |page: &Value| v["profiles"].as_array().unwrap().iter().find(|p| p["id"] == page["profile"]).map(|p| p["device"].clone());
        let media = v["pages"].as_array().unwrap().iter().find(|p| p["name"] == "Media").unwrap();
        assert_eq!(device_of(media), Some(json!("HOME-PC")));
    }
    assert_eq!(home.value.lock().unwrap()["profiles"], office.value.lock().unwrap()["profiles"]);
}

#[test]
fn a_widgets_own_state_goes_with_the_dashboard_and_only_where_it_is_shared() {
    let (_place, mut pc) = pcs("widget-own", &["a", "b", "c"]);
    let boards: Vec<Arc<Board>> = (0..3).map(|_| Board::new(json!({ "pages": [] }))).collect();
    // Each keeps its own dashboard at first: what a widget keeps for itself stays.
    pc[0].write("@w/w-1/pos", Write::Set(json!({ "x": 1 })), 10);
    pc[1].write("@w/w-1/pos", Write::Set(json!({ "y": 2 })), 11);
    for (i, now) in [(0, 12), (1, 13), (2, 14)] {
        assert_eq!(pc[i].round(now).pushed, 0, "nothing of a widget's own leaves a computer that keeps its own dashboard");
    }
    // A and B share theirs. A's widget data goes to B; B's own met A's, and both are kept.
    pc[0].e.share_dashboard(Some(boards[0].clone()));
    pc[1].e.share_dashboard(Some(boards[1].clone()));
    pc[0].round(20);
    pc[1].round(21);
    pc[0].round(22);
    assert_eq!((pc[0].get("@w/w-1/pos"), pc[1].get("@w/w-1/pos")), (json!({ "y": 2 }), json!({ "y": 2 })));
    // A change of it on one reaches the other, as any state's does.
    pc[1].write("@w/w-1/pos", Write::Set(json!({ "y": 3 })), 30);
    pc[1].round(31);
    pc[0].round(32);
    assert_eq!(pc[0].get("@w/w-1/pos"), json!({ "y": 3 }));
    // C keeps its own dashboard: it gets none of it, and keeps none of it in its index as agreed.
    pc[2].round(33);
    assert_eq!(pc[2].get("@w/w-1/pos"), Value::Null);
    // Turned on later, C asks again for what it saw go by, and gets it.
    pc[2].e.share_dashboard(Some(boards[2].clone()));
    pc[2].round(40);
    assert_eq!(pc[2].get("@w/w-1/pos"), json!({ "y": 3 }));
    // Turned off again on A: it neither sends nor takes the widgets' own from then on.
    pc[0].e.share_dashboard(None);
    pc[0].write("@w/w-1/pos", Write::Set(json!({ "a": "only here" })), 50);
    assert_eq!(pc[0].round(51).pushed, 0);
    pc[1].round(52);
    assert_eq!(pc[1].get("@w/w-1/pos"), json!({ "y": 3 }));
    // A widget's state a plugin keeps for this computer only, or as each computer's own, never goes.
    let decl = |raw: Value| crate::plugins::decls_from_raw(P, &json!({ "s": raw }))[0].clone();
    assert_eq!(widget_class(&decl(json!({ "scope": "widget", "kind": "user", "sync": "device" }))), Class::Local);
    assert_eq!(widget_class(&decl(json!({ "scope": "widget", "kind": "state" }))), Class::Local);
    assert_eq!(widget_class(&decl(json!({ "scope": "widget", "kind": "user" }))), Class::Shared);
    assert_eq!(class_of(&decl(json!({ "scope": "widget", "kind": "user" }))), Class::Local);
}

#[test]
fn the_dashboard_is_shared_page_by_page_by_the_computers_that_ask_for_it() {
    let (place, mut pc) = pcs("dash", &["a", "b", "c"]);
    let page = |name: &str, plugin: &str| json!({ "name": name, "widgets": [{ "plugin": plugin }] });
    let boards = [
        Board::new(json!({ "theme": { "preset": "dark" }, "window": { "mode": "top" }, "pages": [page("Home", "glyx.clock")] })),
        Board::new(json!({ "window": { "mode": "normal" }, "pages": [page("Home", "glyx.notes"), { "name": "Laptop", "sync": false, "widgets": [{ "plugin": "glyx.todo", "id": "lw" }, { "plugin": "glyx.todo", "id": "lw2" }] }] })),
        Board::new(json!({ "pages": [page("Mine", "glyx.clock")] })),
    ];
    // A and B share theirs; C keeps its own.
    for i in [0, 1] {
        pc[i].e.dashboard = Some(boards[i].clone());
    }
    let value = |i: usize| boards[i].value.lock().unwrap().clone();
    // A's first: the settings every computer has alike, the order of the pages, and Home.
    assert_eq!(pc[0].round(10).pushed, 3);
    // B takes them: A's Home stands over its own (backed up, in the app), and A's theme; the
    // order is the same already. Its own page and window stay.
    assert_eq!(pc[1].round(11).pulled, 2);
    let b = value(1);
    assert_eq!((boards[1].pages(), b["pages"][0]["widgets"][0]["plugin"].clone()), (vec!["Home".to_string(), "Laptop".into()], json!("glyx.clock")));
    assert_eq!((b["theme"].clone(), b["window"].clone()), (json!({ "preset": "dark" }), json!({ "mode": "normal" })));
    assert_eq!(pc[2].round(12), Round::default());
    assert_eq!(boards[2].pages(), ["Mine"]);
    // Nothing moves while nothing changes.
    let puts = place.lock().unwrap().puts;
    for i in [0, 1, 0, 1] {
        assert_eq!(pc[i].round(13), Round::default());
    }
    assert_eq!(place.lock().unwrap().puts, puts);
    // What a widget on B's own page keeps stays on B.
    pc[1].write("@w/lw/pos", Write::Set(json!({ "x": 1 })), 14);
    assert_eq!(pc[1].round(15).pushed, 0);
    // Nor does it take what another computer's widget of that id keeps, though B has not pushed
    // since it started (the pull comes first in a round).
    pc[0].write("@w/lw2/pos", Write::Set(json!({ "from": "a" })), 16);
    assert_eq!(pc[0].round(17).pushed, 1, "A sends its widget's");
    pc[1].e.board_own.clear();
    pc[1].round(18);
    assert_eq!(pc[1].get("@w/lw2/pos"), Value::Null);
    // Nor while B's file does not read as a config (being written by hand): the pages it last
    // read stand, and B's own widget's data stays on B.
    pc[0].write("@w/lw2/pos", Write::Set(json!({ "from": "a again" })), 18);
    assert_eq!(pc[0].round(18).pushed, 1);
    *boards[1].unread.lock().unwrap() = true;
    pc[1].write("@w/lw/pos", Write::Set(json!({ "x": 2 })), 19);
    assert_eq!(pc[1].round(19).pushed, 0);
    assert_eq!(pc[1].get("@w/lw2/pos"), Value::Null);
    *boards[1].unread.lock().unwrap() = false;
    // Nor when Glyx starts while the file does not read: no widget's own is sent or taken
    // until its pages are known, and what came meanwhile for another page's widget is taken then.
    pc[1].e.board_own.clear();
    pc[1].e.board_read = false;
    *boards[1].unread.lock().unwrap() = true;
    pc[0].write("@w/hw/pos", Write::Set(json!({ "from": "a" })), 19);
    pc[0].write("@w/lw2/pos", Write::Set(json!({ "from": "a once more" })), 19);
    assert_eq!(pc[0].round(19).pushed, 2);
    pc[1].write("@w/lw/pos", Write::Set(json!({ "x": 3 })), 19);
    assert_eq!(pc[1].round(19).pushed, 0);
    assert_eq!((pc[1].get("@w/lw2/pos"), pc[1].get("@w/hw/pos")), (Value::Null, Value::Null));
    *boards[1].unread.lock().unwrap() = false;
    assert_eq!(pc[1].round(19).pushed, 0, "B's own widget's data stays on B");
    assert_eq!((pc[1].get("@w/lw2/pos"), pc[1].get("@w/hw/pos")), (Value::Null, json!({ "from": "a" })));
    // An engine that only looks (Check, the preview before joining) makes no round: it reads
    // the pages as it is given the dashboard, and counts a widget's own unless its page is B's.
    pc[1].e.board_own.clear();
    pc[1].e.board_read = false;
    pc[1].e.set_dashboard(Some(boards[1].clone()));
    let decls = pc[1].s.decls(P);
    assert!(pc[1].e.synced(P, "@w/hw/pos", &decls).is_some() && pc[1].e.synced(P, "@w/lw/pos", &decls).is_none());

    // B adds a page: A gets it, after Home.
    boards[1].value.lock().unwrap()["pages"].as_array_mut().unwrap().push(json!({ "id": "p-work", "name": "Work", "widgets": [] }));
    assert_eq!(pc[1].round(20).pushed, 2);
    pc[0].round(21);
    assert_eq!(boards[0].pages(), ["Home", "Work"]);
    // Each changes a page of its own apart: both changes stand on both.
    boards[0].value.lock().unwrap()["pages"][0]["mode"] = json!("fit");
    boards[1].value.lock().unwrap()["pages"][2]["mode"] = json!("fit");
    pc[0].round(30);
    pc[1].round(31);
    pc[0].round(32);
    let modes = |i: usize| -> Vec<Value> { value(i)["pages"].as_array().unwrap().iter().filter(|p| p.get("sync").is_none()).map(|p| p["mode"].clone()).collect() };
    assert_eq!((modes(0), modes(1)), (vec![json!("fit"), json!("fit")], vec![json!("fit"), json!("fit")]));
    // Both change Home: the one at the place first stands on both.
    boards[0].value.lock().unwrap()["pages"][0]["name"] = json!("Home");
    boards[0].value.lock().unwrap()["pages"][0]["widgets"] = json!([{ "plugin": "glyx.weather" }]);
    boards[1].value.lock().unwrap()["pages"][0]["widgets"] = json!([{ "plugin": "glyx.markets" }]);
    pc[0].round(40);
    pc[1].round(41);
    pc[0].round(42);
    assert_eq!((value(0)["pages"][0]["widgets"].clone(), value(1)["pages"][0]["widgets"].clone()), (json!([{ "plugin": "glyx.weather" }]), json!([{ "plugin": "glyx.weather" }])));
    // B's change is kept for its user: they put it back, and it goes to A as B's change.
    let lost = pc[1].e.index.board_replaced.clone();
    assert_eq!((lost.len(), lost[0].key.as_str(), lost[0].mine["widgets"].clone(), lost[0].by.as_str()), (1, "page:n:Home", json!([{ "plugin": "glyx.markets" }]), "a"));
    assert!(pc[0].e.index.board_replaced.is_empty(), "A's change stood: nothing of A's was replaced");
    pc[1].e.put_board_back("page:n:Home", true).unwrap();
    assert!(pc[1].e.index.board_replaced.is_empty());
    pc[1].round(43);
    pc[0].round(44);
    assert_eq!((value(0)["pages"][0]["widgets"].clone(), value(1)["pages"][0]["widgets"].clone()), (json!([{ "plugin": "glyx.markets" }]), json!([{ "plugin": "glyx.markets" }])));
    assert!(pc[0].e.index.board_replaced.is_empty(), "A had not changed it since: no change of A's was lost");
    // A deletes Work: it goes on B; B's own page stays.
    boards[0].value.lock().unwrap()["pages"].as_array_mut().unwrap().pop();
    pc[0].round(50);
    pc[1].round(51);
    assert_eq!(boards[1].pages(), ["Home", "Laptop"]);

    // A change that would drop the comments of B's file waits for B's user.
    *boards[1].comments.lock().unwrap() = true;
    boards[0].value.lock().unwrap()["theme"] = json!({ "preset": "light" });
    pc[0].round(60);
    pc[1].round(61);
    pc[1].round(62);
    assert_eq!((value(1)["theme"].clone(), pc[1].e.held_board.as_ref().map(|h| h.by.as_str())), (json!({ "preset": "dark" }), Some("a")));
    // Put in: it is, and nothing waits.
    pc[1].e.say_board(true);
    pc[1].round(63);
    assert_eq!((value(1)["theme"].clone(), pc[1].e.held_board.clone()), (json!({ "preset": "light" }), None));
    // Another: B keeps its own, which goes over A's.
    boards[0].value.lock().unwrap()["theme"] = json!({ "preset": "system" });
    pc[0].round(70);
    pc[1].round(71);
    assert!(pc[1].e.held_board.is_some());
    pc[1].e.say_board(false);
    pc[1].round(72);
    pc[0].round(73);
    assert_eq!((value(0)["theme"].clone(), value(1)["theme"].clone(), pc[1].e.held_board.clone()), (json!({ "preset": "light" }), json!({ "preset": "light" }), None));

    // C turns it on later: it takes the group's pages, though it read past those blocks long ago,
    // in the group's order, and gives its own page after them.
    pc[2].e.share_dashboard(Some(boards[2].clone()));
    pc[2].round(80);
    pc[0].round(81);
    assert_eq!((boards[2].pages(), boards[0].pages()), (vec!["Home".to_string(), "Mine".into()], vec!["Home".to_string(), "Mine".into()]));
    assert_eq!(Index::from_json(&pc[2].e.index.to_json()), pc[2].e.index);
}

#[test]
fn what_a_computer_had_of_a_page_the_other_replaced_says_how_and_goes_once_it_changes_it_again() {
    let (place, mut pc) = pcs("dash-replaced", &["a", "b"]);
    let page = |name: &str, plugin: &str| json!({ "id": format!("p-{name}"), "name": name, "widgets": [{ "plugin": plugin }] });
    let boards = [Board::new(json!({ "pages": [page("Home", "glyx.clock"), page("Work", "glyx.notes")] })), Board::new(json!({ "pages": [] }))];
    for i in [0, 1] {
        pc[i].e.dashboard = Some(boards[i].clone());
    }
    pc[0].round(10);
    pc[1].round(11);
    pc[0].round(12);
    assert_eq!(boards[1].pages(), ["Home", "Work"]);
    // B deletes Work while A changes it, A's first: B is told it had deleted that page.
    boards[0].value.lock().unwrap()["pages"][1]["mode"] = json!("fit");
    boards[1].value.lock().unwrap()["pages"].as_array_mut().unwrap().pop();
    pc[0].round(20);
    pc[1].round(21);
    let r = pc[1].e.index.board_replaced.clone();
    assert_eq!((r.len(), r[0].page.as_deref(), r[0].how, r[0].mine.clone()), (1, Some("Work"), "deleted_here", Value::Null));
    assert_eq!(boards[1].pages(), ["Home", "Work"], "A's change stands");
    pc[1].e.put_board_back("page:p-Work", false).unwrap();
    // A deletes Home while B changes it, A's first: B is told the other computer deleted it.
    boards[0].value.lock().unwrap()["pages"].as_array_mut().unwrap().remove(0);
    boards[1].value.lock().unwrap()["pages"][0]["mode"] = json!("fit");
    pc[0].round(30);
    pc[1].round(31);
    let r = pc[1].e.index.board_replaced.clone();
    assert_eq!((r[0].page.as_deref(), r[0].how), (Some("Home"), "deleted_there"));
    // B makes the page again and changes it: that is sent, and what it had of before is no
    // longer its to put back (it would go over the newer one).
    boards[1].value.lock().unwrap()["pages"].as_array_mut().unwrap().insert(0, json!({ "id": "p-Home", "name": "Home", "mode": "fill", "widgets": [] }));
    assert!(pc[1].round(32).pushed > 0);
    assert!(pc[1].e.index.board_replaced.is_empty());
    pc[0].round(33);
    assert_eq!(boards[0].pages(), ["Home", "Work"]);

    // A part from A that does not go in B's file: B does not ask for it round after round, and
    // its own of that part waits, not to go over A's.
    *boards[1].unfit.lock().unwrap() = true;
    boards[0].value.lock().unwrap()["pages"][1]["mode"] = json!("fill");
    pc[0].round(40);
    boards[1].value.lock().unwrap()["pages"][1]["mode"] = json!("fit-b");
    pc[1].round(41);
    let puts = place.lock().unwrap().puts;
    for now in [42, 43, 44] {
        assert_eq!(pc[1].round(now).pushed, 0, "B's Work waits");
    }
    assert_eq!(place.lock().unwrap().puts, puts, "nor does it try to put its own over A's");
    assert_eq!(boards[0].value.lock().unwrap()["pages"][1]["mode"], json!("fill"));
    // It goes in once B's file takes it: A's newer change comes, and B's waits no more.
    *boards[1].unfit.lock().unwrap() = false;
    boards[0].value.lock().unwrap()["pages"][1]["mode"] = json!("fit");
    pc[0].round(50);
    pc[1].round(51);
    assert_eq!(boards[1].value.lock().unwrap()["pages"][1]["mode"], json!("fit"));
    let kept = pc[1].e.index.board_replaced.clone();
    assert_eq!((kept.len(), kept[0].mine["mode"].clone()), (1, json!("fit-b")), "B's own of Work, kept for its user");

    // Or once B's file is another, with B's Work as the two last agreed on it: A's is asked
    // for again, though the pull is past it and B has nothing of Work to send.
    *boards[1].unfit.lock().unwrap() = true;
    boards[0].value.lock().unwrap()["pages"][1]["mode"] = json!("fill");
    pc[0].round(60);
    pc[1].round(61);
    assert_eq!(boards[1].value.lock().unwrap()["pages"][1]["mode"], json!("fit"), "not taken yet");
    *boards[1].unfit.lock().unwrap() = false;
    boards[1].value.lock().unwrap()["pages"][0]["mode"] = json!("fit");
    pc[1].round(62);
    pc[1].round(63);
    assert_eq!(boards[1].value.lock().unwrap()["pages"][1]["mode"], json!("fill"));
    // One that would drop the file's comments now waits for the user as any other does, and
    // what B has of the dashboard goes again once they said.
    *boards[1].unfit.lock().unwrap() = true;
    boards[0].value.lock().unwrap()["pages"][1]["mode"] = json!("fit");
    pc[0].round(64);
    pc[1].round(65);
    *boards[1].unfit.lock().unwrap() = false;
    *boards[1].comments.lock().unwrap() = true;
    boards[1].value.lock().unwrap()["pages"][0]["mode"] = json!("fill");
    pc[1].round(66);
    pc[1].round(67);
    assert!(pc[1].e.held_board.is_some(), "A's Work waits for B's user");
    pc[1].e.say_board(true);
    pc[1].round(68);
    assert_eq!(boards[1].value.lock().unwrap()["pages"][1]["mode"], json!("fit"));
    assert!(pc[1].e.held_board.is_none());
    *boards[1].comments.lock().unwrap() = false;
    // What B keeps of Work is told as A's stands now: deleted there, then there again.
    let work = boards[0].value.lock().unwrap()["pages"].as_array_mut().unwrap().pop().unwrap();
    pc[0].round(70);
    pc[1].round(71);
    assert_eq!((boards[1].pages(), pc[1].e.index.board_replaced[0].how), (vec!["Home".to_string()], "deleted_there"));
    boards[0].value.lock().unwrap()["pages"].as_array_mut().unwrap().push(work);
    pc[0].round(72);
    pc[1].round(73);
    let r = pc[1].e.index.board_replaced.clone();
    assert_eq!((boards[1].pages(), r.len(), r[0].how, r[0].mine["mode"].clone()), (vec!["Home".to_string(), "Work".to_string()], 1, "changed", json!("fit-b")));
    // A changed Work again and B had not: what B kept of before is still its user's to choose,
    // and is kept with the index (Glyx closed and opened again).
    assert_eq!(pc[1].e.index.board_replaced, kept);
    assert_eq!(Index::from_json(&pc[1].e.index.to_json()), pc[1].e.index);
}

#[test]
fn a_list_reordered_on_one_computer_and_added_to_on_the_other_keeps_both() {
    let (_place, mut pc) = pcs("order", &["a", "b"]);
    let order = |p: &Pc| -> Vec<String> { p.get("todo:Home").as_array().unwrap().iter().map(|x| x["id"].as_str().unwrap().to_string()).collect() };
    let to_top = |id: &str| Write::Ops { ops: vec![Op::Move { id: id.to_string(), to: At::Start }], default: None };
    pc[0].write("todo:Home", Write::Set(json!([{ "id": "x" }, { "id": "y" }, { "id": "z" }])), 10);
    pc[0].round(11);
    pc[1].round(12);
    // A drags z to the top; B, which has not seen that, adds w at the end.
    pc[0].write("todo:Home", to_top("z"), 20);
    pc[1].write("todo:Home", insert("w"), 25);
    pc[0].round(30);
    pc[1].round(31);
    pc[0].round(32);
    assert_eq!((order(&pc[0]), order(&pc[1])), (vec!["z", "x", "y", "w"].into_iter().map(String::from).collect(), order(&pc[0])));
    // The other way round: B drags y to the top and sends first; A adds v.
    pc[1].write("todo:Home", to_top("y"), 40);
    pc[0].write("todo:Home", insert("v"), 45);
    pc[1].round(50);
    pc[0].round(51);
    pc[1].round(52);
    assert_eq!(order(&pc[0]), ["y", "z", "x", "w", "v"]);
    assert_eq!(order(&pc[1]), order(&pc[0]));
    // Both move the same item: where it was last put stands, on both.
    pc[0].write("todo:Home", to_top("w"), 60);
    pc[1].write("todo:Home", Write::Ops { ops: vec![Op::Move { id: "w".into(), to: At::After("y".into()) }], default: None }, 65);
    pc[0].round(70);
    pc[1].round(71);
    pc[0].round(72);
    assert_eq!(order(&pc[0]), ["y", "w", "z", "x", "v"]);
    assert_eq!(order(&pc[1]), order(&pc[0]));
}

#[test]
fn each_computer_keeps_its_own_of_a_state_and_reads_the_others() {
    let (_, mut pc) = pcs("own", &["a", "b", "c"]);
    pc[0].e.name = "OFFICE".into();
    pc[1].e.name = "HOME".into();
    let heard = Arc::new(Mutex::new(Vec::new()));
    let h = heard.clone();
    pc[1].e.on_copy(Box::new(move |plugin, decl, key, from| h.lock().unwrap().push(format!("{plugin} {} {key} {}", decl.name, from["name"].as_str().unwrap()))));
    let of = |pc: &Pc, key: &str| pc.s.copies_of(P, key);
    let settle = |pc: &mut Vec<Pc>, now: u64| {
        for _ in 0..2 {
            for (i, c) in pc.iter_mut().enumerate() {
                c.round(now + i as u64);
            }
        }
        for c in pc.iter_mut() {
            let r = c.round(now + 50);
            assert_eq!((r.pushed, r.pulled, r.rejected.len()), (0, 0, 0), "quiet once all have all");
        }
    };

    // The same day counted on two computers: each its own number.
    pc[0].write("days", patch(json!({ "2026-11-30": 12 })), 1_000);
    pc[1].write("days", patch(json!({ "2026-11-30": 5 })), 1_100);
    let r = pc[0].round(2_000);
    assert_eq!((r.pushed, r.pulled), (1, 0));
    let r = pc[1].round(2_100);
    assert_eq!((r.pushed, r.pulled), (1, 1));
    settle(&mut pc, 2_200);
    // Neither took the other's place, and the third, which counted nothing, has no value.
    assert_eq!(pc[0].get("days"), json!({ "2026-11-30": 12 }));
    assert_eq!(pc[1].get("days"), json!({ "2026-11-30": 5 }));
    assert_eq!(pc[2].get("days"), Value::Null);
    assert_eq!(of(&pc[1], "days")["a"], json!({ "name": "OFFICE", "at": 1_000, "v": 1, "value": { "2026-11-30": 12 } }));
    assert_eq!(of(&pc[0], "days")["b"]["value"], json!({ "2026-11-30": 5 }));
    assert_eq!(of(&pc[0], "days")["b"]["name"], "HOME");
    assert!(!of(&pc[0], "days").contains_key("a"), "a computer's own is its value, not a copy");
    assert_eq!(of(&pc[2], "days").len(), 2);
    assert_eq!(*heard.lock().unwrap(), ["glyx.test days days OFFICE"]);

    // A change of one reaches the others, and comes back to no one as a change of theirs.
    pc[0].write("days", patch(json!({ "2026-11-30": 20 })), 3_000);
    let r = pc[0].round(3_100);
    assert_eq!((r.pushed, r.pulled), (1, 0));
    let r = pc[1].round(3_200);
    assert_eq!((r.pushed, r.pulled), (0, 1));
    assert_eq!(of(&pc[1], "days")["a"]["value"]["2026-11-30"], 20);
    assert_eq!(of(&pc[1], "days")["a"]["at"], 3_000);
    assert_eq!(pc[1].get("days"), json!({ "2026-11-30": 5 }));
    settle(&mut pc, 3_300);

    // A keyed state of the `state` kind: the same. Deleted on its computer, its copy goes.
    pc[1].write("typed:2026", Write::Set(json!(7)), 5_000);
    settle(&mut pc, 5_100);
    assert_eq!(of(&pc[0], "typed:2026")["b"]["value"], 7);
    assert_eq!(pc[0].get("typed:2026"), Value::Null);
    pc[1].write("typed:2026", Write::Delete, 6_000);
    settle(&mut pc, 6_100);
    assert!(of(&pc[0], "typed:2026").is_empty() && of(&pc[2], "typed:2026").is_empty());

    // A computer that lost its index takes its own block for its own, not for another's, and
    // goes on writing it.
    pc[0].e.index = Index::default();
    pc[0].e.note_all();
    settle(&mut pc, 7_000);
    assert!(!of(&pc[0], "days").contains_key("a"));
    assert_eq!(pc[0].get("days"), json!({ "2026-11-30": 20 }));
    pc[0].write("days", patch(json!({ "2026-12-01": 1 })), 8_000);
    settle(&mut pc, 8_100);
    assert_eq!(of(&pc[1], "days")["a"]["value"], json!({ "2026-11-30": 20, "2026-12-01": 1 }));

    // No computer writes another's copy: one that tries is not believed.
    let forged = copy_key("a", "days");
    let name = pc[2].e.keys.name(P, &forged);
    let doc = json!({ "f": 1, "plugin": P, "key": forged, "by": "c", "name": "C", "copy": { "value": { "x": 1 }, "at": 9, "v": 1 } });
    let body = pc[2].e.keys.seal(&name, &pack(&doc)).unwrap();
    let seq = pc[2].e.transport.get(&name).unwrap().unwrap().1;
    assert!(pc[2].e.transport.put(&name, &body, Some(seq)).is_ok());
    assert_eq!(pc[1].round(9_000).rejected, [name]);
    assert_eq!(of(&pc[1], "days")["a"]["value"]["2026-11-30"], 20);

    // A plugin this computer keeps off takes no one's copies.
    pc[2].e.off.insert(P.to_string());
    pc[1].write("days", patch(json!({ "2026-12-02": 3 })), 10_000);
    pc[1].round(10_100);
    pc[2].round(10_200);
    assert_eq!(of(&pc[2], "days")["b"]["value"], json!({ "2026-11-30": 5 }));
}

#[test]
fn a_look_at_what_joining_would_do_changes_nothing_and_what_was_done_is_said() {
    let (place, mut pc) = pcs("look", &["a", "b"]);
    let said = |pc: &mut Pc| {
        let mut out: Vec<String> = pc.e.take_events().into_iter().map(|e| format!("{} {} {}", e.what, e.key, e.by).trim().to_string()).collect();
        out.sort();
        out
    };
    // Nothing anywhere: nothing to look at. One computer with data and an empty place: it sends.
    assert!(pc[0].e.preview().unwrap().is_empty());
    pc[0].write("notes", patch(json!({ "x": 1, "y": 2 })), 10);
    pc[0].write("draft", Write::Set(json!("office")), 11);
    pc[0].write("todo:a", insert("one"), 12);
    pc[0].write("here", Write::Set(json!("stays")), 13);
    assert_eq!(pc[0].e.preview().unwrap(), [json!({ "plugin": P, "add": 0, "both": 0, "send": 3, "same": 0 })]);
    pc[0].e.name = "OFFICE".into();
    pc[0].round(20);
    assert_eq!(said(&mut pc[0]), ["sent draft", "sent notes", "sent todo:a"]);
    // B holds notes of its own, the same draft, and a list A lacks: one key to get, one that
    // both hold differently, one to send. What stays on a computer is not counted.
    pc[1].write("notes", patch(json!({ "z": 3 })), 14);
    pc[1].write("draft", Write::Set(json!("office")), 15);
    pc[1].write("todo:b", insert("two"), 16);
    pc[1].write("here", Write::Set(json!("mine")), 17);
    let puts = place.lock().unwrap().puts;
    assert_eq!(pc[1].e.preview().unwrap(), [json!({ "plugin": P, "add": 1, "both": 1, "send": 1, "same": 1 })]);
    assert_eq!((place.lock().unwrap().puts, pc[1].get("notes"), pc[1].get("todo:a")), (puts, json!({ "z": 3 }), Value::Null));
    assert_eq!(pc[1].e.index, Index::default());
    assert!(said(&mut pc[1]).is_empty());
    // Then it joins in: what it took and from whom, what it merged, what it sent.
    pc[1].round(30);
    assert_eq!(said(&mut pc[1]), ["merged notes OFFICE", "received todo:a OFFICE", "sent notes", "sent todo:b"]);
    assert_eq!(ids(&pc[1].get("notes")), ["x", "y", "z"]);
    // A computer with nothing only gets.
    let (_, mut pc) = pcs("look2", &["a", "b"]);
    pc[0].write("notes", patch(json!({ "x": 1 })), 10);
    pc[0].round(20);
    assert_eq!(pc[1].e.preview().unwrap(), [json!({ "plugin": P, "add": 1, "both": 0, "send": 0, "same": 0 })]);
}

#[test]
fn a_place_put_back_from_an_old_copy_is_met_again_and_nothing_is_lost() {
    let (place, mut pc) = pcs("rewind", &["a", "b"]);
    pc[0].write("notes", patch(json!({ "x": 1 })), 10);
    pc[0].round(11);
    pc[1].round(12);
    pc[1].write("notes", patch(json!({ "y": 2 })), 13);
    pc[1].round(14);
    pc[0].round(15);
    // The server's folder is put back from an old copy: its numbers start again, below what
    // both computers had read. Each says so, forgets what it knew of the numbers, and meets it
    // as a computer that holds data: what was written since is not skipped, nothing is lost.
    place.lock().unwrap().rewind();
    pc[0].write("notes", patch(json!({ "z": 3 })), 20);
    assert!(pc[0].round(21).reset);
    assert!(pc[1].round(22).reset);
    for t in 0..3 {
        assert!(!pc[0].round(30 + t).reset && !pc[1].round(40 + t).reset);
    }
    assert_eq!((ids(&pc[0].get("notes")), ids(&pc[1].get("notes"))), (vec!["x".to_string(), "y".into(), "z".into()], vec!["x".to_string(), "y".into(), "z".into()]));
    assert!(pc[1].e.take_events().iter().any(|e| e.what == "reset"));
}

#[test]
fn notes_of_deleted_items_go_once_every_computer_has_read_them() {
    const DAY: u64 = 86_400_000;
    let (place, mut pc) = pcs("gone", &["a", "b", "c"]);
    let gone = |pc: &Pc| pc.s.group_out(P, "todo:x").unwrap()["gone"].as_object().map_or(0, |g| g.len());
    let all = |pc: &mut Vec<Pc>, now: u64| {
        for _ in 0..3 {
            for (i, c) in pc.iter_mut().enumerate() {
                c.round(now + i as u64);
            }
        }
    };
    pc[0].write("todo:x", insert("one"), DAY);
    pc[0].write("todo:x", insert("two"), DAY + 1);
    all(&mut pc, DAY + 10);
    // Deleted at A while C is away: A and B keep the note of it.
    pc[0].write("todo:x", remove("one"), 2 * DAY);
    pc[0].round(2 * DAY + 1);
    pc[1].round(2 * DAY + 2);
    assert_eq!((gone(&pc[0]), gone(&pc[1]), ids(&pc[2].get("todo:x")).len()), (1, 1, 2));
    // Forty days on C has still not read it: the note stays, however old.
    let later = 42 * DAY;
    for i in 0..3 {
        pc[0].round(later + i);
        pc[1].round(later + i);
    }
    assert_eq!((gone(&pc[0]), gone(&pc[1])), (1, 1), "a computer still in use has not read the delete");
    // C is back and takes the delete; once all have said how far they read, the note goes
    // from each, and nothing is sent for that.
    all(&mut pc, later + 10);
    assert_eq!(ids(&pc[2].get("todo:x")), ["two"]);
    let puts = place.lock().unwrap().puts;
    all(&mut pc, later + 20);
    assert_eq!((gone(&pc[0]), gone(&pc[1]), gone(&pc[2])), (0, 0, 0));
    assert_eq!(place.lock().unwrap().puts, puts);
    // A young note stays, whatever was read: a change held on a computer waits for its user.
    pc[1].write("todo:x", remove("two"), later + DAY);
    all(&mut pc, later + DAY + 10);
    all(&mut pc, later + DAY + 20);
    assert_eq!((gone(&pc[0]), gone(&pc[1]), gone(&pc[2])), (1, 1, 1));
    assert!(pc.iter().all(|p| ids(&p.get("todo:x")).is_empty()));
}

#[test]
fn a_value_that_went_wrong_without_a_write_is_found_and_fetched_again() {
    let (_place, mut pc) = pcs("audit", &["a", "b"]);
    pc[0].write("notes", patch(json!({ "n": { "text": "the truth" } })), 10);
    pc[0].write("draft", Write::Set(json!("as written")), 11);
    pc[0].round(12);
    pc[1].round(13);
    assert!(pc[0].round(14).differed.is_empty() && pc[1].round(15).differed.is_empty());
    // B's copy changes behind the engine's back, and B goes on believing it holds what the
    // place has: a bug of Glyx's, or a file damaged and read back as something else.
    let decl = pc[1].decl("notes");
    pc[1].s.state_write_at(StateKey { plugin: P, lab: None, key: "notes" }, &decl, Write::Set(json!({ "n": { "text": "something else" } })), 1, 20).unwrap();
    let name = pc[1].e.keys.name(P, "notes");
    let rev = pc[1].s.group_rev(P, "notes");
    pc[1].e.index.blocks.get_mut(&name).unwrap().rev = Some(rev);
    // Nothing is written anywhere, and yet a round finds it: B says what it holds, the place
    // has A's word for another value at the same write, and B fetches the block again.
    let r = pc[1].round(21);
    assert_eq!(r.differed, [(P.to_string(), "notes".to_string())]);
    assert_eq!(pc[1].get("notes"), json!({ "n": { "text": "the truth" } }));
    assert_eq!(pc[1].get("draft"), json!("as written"));
    // Once: the same block is not fetched round after round, and A, which held the truth, is
    // told too and finds nothing to change.
    assert!(pc[1].round(22).differed.is_empty());
    pc[0].round(23);
    assert_eq!(pc[0].get("notes"), json!({ "n": { "text": "the truth" } }));
    // The digest is of the value, whatever order its keys were written in, and says nothing of it.
    let keys = &pc[0].e.keys;
    assert_eq!(keys.digest(&json!({ "a": 1, "b": [1, { "x": 1, "y": 2 }] })), keys.digest(&json!({ "b": [1, { "y": 2, "x": 1 }], "a": 1 })));
    assert_ne!(keys.digest(&json!({ "a": 1 })), keys.digest(&json!({ "a": 2 })));
    assert_ne!(keys.digest(&json!("x")), crate::svc::sync::crypto::SpaceKeys::new_random().digest(&json!("x")));
}

#[test]
fn a_large_value_being_typed_goes_once_quiet_and_a_metered_connection_sends_only_what_the_user_made() {
    let (_place, mut pc) = pcs("pace", &["a", "b"]);
    let long = |n: u64| Write::Set(json!(format!("{n} {}", "word ".repeat(1000))));
    // A note longer than 4 KB goes at once after a quiet while; changed again soon after, it is
    // not sent a moment after each change, but once it is quiet.
    pc[0].write("draft", long(1), 1_000);
    assert_eq!(pc[0].round(1_100).pushed, 1);
    pc[0].write("draft", long(2), 5_000);
    let r = pc[0].round(5_000);
    assert_eq!((r.pushed, r.later), (0, Some(10_000)));
    pc[0].write("draft", long(3), 9_000);
    assert_eq!(pc[0].round(9_000).later, Some(10_000));
    assert_eq!(pc[0].round(18_999).pushed, 0);
    assert_eq!(pc[0].round(19_000).pushed, 1);
    pc[1].round(19_001);
    assert_eq!(pc[1].get("draft"), pc[0].get("draft"));
    // Typed on and on, it still goes every 30 seconds.
    for t in [20_000, 28_000, 36_000, 44_000] {
        pc[0].write("draft", long(t), t);
        assert_eq!(pc[0].round(t).pushed, 0, "{t}");
    }
    assert_eq!(pc[0].round(50_000).pushed, 1);
    // A large list or map changes a click at a time: each change goes at once.
    let many: Map<String, Value> = (0..60).map(|i| (format!("k{i}"), json!({ "text": "x".repeat(100) }))).collect();
    pc[0].write("notes", patch(Value::Object(many)), 55_000);
    assert_eq!(pc[0].round(55_000).pushed, 1);
    pc[0].write("notes", patch(json!({ "k1": null })), 55_100);
    assert_eq!(pc[0].round(55_100).pushed, 1);
    // A short value goes at once, and at Quit everything does.
    pc[0].write("notes", patch(json!({ "n1": { "text": "milk" } })), 60_000);
    assert_eq!(pc[0].round(60_000).pushed, 1);
    pc[0].write("draft", long(4), 61_000);
    pc[0].e.rush = true;
    assert_eq!(pc[0].round(61_000).pushed, 1);
    pc[0].e.rush = false;

    // On a metered connection, what the user made goes; a shared mark waits for a free one.
    pc[0].e.thrifty = true;
    pc[0].write("read", Write::Ops { ops: vec![Op::Add(vec![json!("story")])], default: None }, 70_000);
    pc[0].write("notes", patch(json!({ "n2": { "text": "eggs" } })), 70_001);
    assert_eq!(pc[0].round(70_002).pushed, 1);
    assert!(pc[0].e.has_marks());
    pc[0].e.thrifty = false;
    assert_eq!(pc[0].round(80_000).pushed, 1);
    pc[1].round(80_001);
    assert_eq!(ids(&pc[1].get("read")), ["story"]);
    assert!(ids(&pc[1].get("notes")).contains(&"n2".to_string()));
}

#[test]
fn keys_saved_together_are_taken_together_and_wait_for_each_other() {
    let (place, mut pc) = pcs("together", &["a", "b"]);
    let heard: Arc<Mutex<Vec<usize>>> = Arc::default();
    let h = heard.clone();
    pc[1].e.on_change(Box::new(move |_, _, keys, _| h.lock().unwrap().push(keys.len())));
    // A note and the list that names it, in one write: kept all or none.
    let both = |pc: &mut Pc, n: &str, t: &str, now: u64| {
        let writes = vec![("notes".to_string(), pc.decl("notes"), patch(json!({ n: { "text": n } })), 1), ("todo:Home".to_string(), pc.decl("todo:Home"), insert(t), 1)];
        pc.s.state_write_many_at(P, None, writes, now).unwrap();
        pc.e.note_saved(P, &["notes".to_string(), "todo:Home".into()]);
    };
    let bad = vec![("notes".to_string(), pc[0].decl("notes"), patch(json!({ "n9": { "text": "no" } })), 1), ("draft".to_string(), pc[0].decl("draft"), Write::Cas(999, json!("x")), 1)];
    assert!(pc[0].s.state_write_many_at(P, None, bad, 5).is_err());
    assert!(pc[0].get("notes").is_null());

    both(&mut pc[0], "n1", "t1", 10);
    assert_eq!(pc[0].round(20).pushed, 2);
    assert_eq!(place.lock().unwrap().batches, 1, "the two in one call, kept all or none");
    pc[1].round(21);
    assert_eq!((ids(&pc[1].get("notes")), ids(&pc[1].get("todo:Home")), heard.lock().unwrap().clone()), (vec!["n1".to_string()], vec!["t1".to_string()], vec![2]));

    // The place has not carried the list yet: the note waits for it, then both come at once.
    both(&mut pc[0], "n2", "t2", 30);
    pc[0].round(31);
    let list = pc[0].e.keys.name(P, "todo:Home");
    let held = place.lock().unwrap().hold_back(&list).unwrap();
    assert_eq!(pc[1].round(32).waiting.len(), 1);
    assert_eq!(ids(&pc[1].get("notes")), ["n1"]);
    place.lock().unwrap().carry(&list, held);
    pc[1].round(33);
    assert_eq!((ids(&pc[1].get("notes")), ids(&pc[1].get("todo:Home"))), (vec!["n1".to_string(), "n2".into()], vec!["t1".to_string(), "t2".into()]));
    assert_eq!(heard.lock().unwrap().last(), Some(&2));

    // One that never comes is waited for two minutes, then what came is taken.
    both(&mut pc[0], "n3", "t3", 40);
    pc[0].round(41);
    let held = place.lock().unwrap().hold_back(&list).unwrap();
    assert_eq!(pc[1].round(42).waiting.len(), 1);
    assert_eq!(pc[1].round(60_000).waiting.len(), 1);
    assert!(pc[1].round(120_043).waiting.is_empty());
    assert_eq!((ids(&pc[1].get("notes")).len(), ids(&pc[1].get("todo:Home")).len()), (3, 2));
    place.lock().unwrap().carry(&list, held);
    pc[1].round(120_044);
    assert_eq!(ids(&pc[1].get("todo:Home")).len(), 3);
    // And the two are the same after all.
    pc[0].round(120_045);
    assert_eq!((pc[0].get("notes"), pc[0].get("todo:Home")), (pc[1].get("notes"), pc[1].get("todo:Home")));

    // A push the place does not answer (it went away after the pull): the save goes together
    // at the next push, not key by key.
    both(&mut pc[0], "n4", "t4", 130_000);
    pc[0].go_offline(true);
    assert!(pc[0].e.push(130_001).is_err());
    pc[0].go_offline(false);
    let batches = place.lock().unwrap().batches;
    assert_eq!(pc[0].round(130_002).pushed, 2);
    assert_eq!(place.lock().unwrap().batches, batches + 1, "the two in one call still");

    // A push the place refuses (a server that stumbles): the save stays together too, and its
    // keys do not go one by one meanwhile.
    both(&mut pc[0], "n5", "t5", 140_000);
    pc[0].write("draft", Write::Set(json!("d5")), 140_000);
    place.lock().unwrap().refuse_batches = 1;
    let puts = place.lock().unwrap().puts;
    assert!(matches!(pc[0].e.push(140_001), Err(Failure::Refused(_))));
    assert_eq!(place.lock().unwrap().puts, puts + 1, "the key of no save went on; neither of the save's went on its own");
    let batches = place.lock().unwrap().batches;
    assert_eq!(pc[0].round(140_002).pushed, 2);
    assert_eq!(place.lock().unwrap().batches, batches + 1, "the two in one call still");

    // Refused time after time (a call the place will not take whole): at the third its keys
    // go each on its own, not held back for ever.
    both(&mut pc[0], "n6", "t6", 150_000);
    place.lock().unwrap().refuse_batches = 9;
    let puts = place.lock().unwrap().puts;
    assert!(pc[0].e.push(150_001).is_err() && pc[0].e.push(150_002).is_err());
    assert_eq!(place.lock().unwrap().puts, puts);
    assert!(pc[0].e.push(150_003).is_err());
    assert_eq!(place.lock().unwrap().puts, puts + 2);
    place.lock().unwrap().refuse_batches = 0;
    assert_eq!(pc[0].round(150_004).pushed, 0);

    // A save of more keys than a place takes in one call goes key by key from the start.
    let many: Vec<String> = (0..65).map(|i| format!("todo:many{i}")).collect();
    for key in &many {
        pc[0].write(key, insert("x"), 160_000);
    }
    pc[0].e.note_saved(P, &many);
    let batches = place.lock().unwrap().batches;
    assert_eq!(pc[0].round(160_001).pushed, 65);
    assert_eq!(place.lock().unwrap().batches, batches);
}

#[test]
fn a_page_that_comes_after_the_order_naming_it_goes_where_the_order_says() {
    let (_place, mut pc) = pcs("dash-late-page", &["a", "b", "c"]);
    let page = |name: &str| json!({ "id": format!("p-{name}"), "name": name, "widgets": [] });
    let boards = [
        Board::new(json!({ "pages": [page("Home"), page("Work"), page("Desk")] })),
        Board::new(json!({ "pages": [] })),
        Board::new(json!({ "pages": [] })),
    ];
    for i in [0, 1] {
        pc[i].e.dashboard = Some(boards[i].clone());
    }
    pc[0].round(10);
    pc[1].round(11);
    // Work is changed after the order was last written: at the place it now comes after it.
    boards[0].value.lock().unwrap()["pages"][1]["mode"] = json!("fit");
    pc[0].round(20);
    pc[1].round(21);
    // C shares its dashboard from now on, and takes them in that order: Work goes where the
    // order says, and C sends no order of its own over the group's.
    pc[2].e.share_dashboard(Some(boards[2].clone()));
    assert_eq!(pc[2].round(30).pushed, 0);
    assert_eq!(boards[2].pages(), ["Home", "Work", "Desk"]);
    pc[0].round(31);
    assert_eq!(boards[0].pages(), ["Home", "Work", "Desk"]);
    assert_eq!(Index::from_json(&pc[2].e.index.to_json()), pc[2].e.index);
}

#[test]
fn a_held_change_met_again_while_glyx_yml_does_not_read_still_takes_the_users_word() {
    let (_place, mut pc) = pcs("dash-held-unread", &["a", "b"]);
    let boards = [Board::new(json!({ "pages": [{ "name": "Home", "widgets": [] }] })), Board::new(json!({ "pages": [] }))];
    for i in [0, 1] {
        pc[i].e.dashboard = Some(boards[i].clone());
    }
    pc[0].round(10);
    pc[1].round(11);
    // A's change would drop the comments of B's file: it waits for B's user.
    *boards[1].comments.lock().unwrap() = true;
    boards[0].value.lock().unwrap()["pages"][0]["mode"] = json!("fit");
    pc[0].round(20);
    pc[1].round(21);
    assert!(pc[1].e.held_board.is_some());
    // B's file does not read for a while, then reads again as it was: the change is asked for
    // again, and the user's word puts it in.
    *boards[1].unread.lock().unwrap() = true;
    pc[1].round(22);
    *boards[1].unread.lock().unwrap() = false;
    pc[1].round(23);
    pc[1].round(24);
    assert!(pc[1].e.held_board.is_some(), "still asked");
    pc[1].e.say_board(true);
    pc[1].round(25);
    pc[1].round(26);
    assert_eq!(boards[1].value.lock().unwrap()["pages"][0]["mode"], json!("fit"));
    assert!(pc[1].e.held_board.is_none());
}

#[test]
fn an_order_naming_a_page_a_computer_keeps_its_own_of_is_not_sent_back_and_forth() {
    let (_place, mut pc) = pcs("dash-order", &["a", "b"]);
    let boards = [
        Board::new(json!({ "pages": [{ "name": "Home", "widgets": [] }] })),
        Board::new(json!({ "pages": [{ "name": "Home", "widgets": [] }, { "name": "Den", "sync": false, "widgets": [] }] })),
    ];
    for i in [0, 1] {
        pc[i].e.dashboard = Some(boards[i].clone());
    }
    pc[0].round(10);
    pc[1].round(11);
    pc[0].round(12);
    // A makes a shared page under the name of the one B keeps its own of: B's stays as it
    // is, and B's order, which cannot name A's page, is not sent back over A's.
    boards[0].value.lock().unwrap()["pages"].as_array_mut().unwrap().push(json!({ "name": "Den", "widgets": [{ "plugin": "glyx.clock" }] }));
    for now in [20, 22, 24] {
        pc[0].round(now);
        pc[1].round(now + 1);
    }
    assert_eq!((pc[0].round(30).pushed, pc[1].round(31).pushed), (0, 0), "they settled");
    assert_eq!(boards[0].pages(), ["Home", "Den"]);
    assert_eq!(boards[1].value.lock().unwrap()["pages"][1]["widgets"], json!([]), "B's own Den is B's still");
}

#[test]
fn what_comes_of_the_dashboard_while_glyx_yml_does_not_read_waits_until_it_does() {
    let (_place, mut pc) = pcs("dash-unread", &["a", "b"]);
    let page = |name: &str| json!({ "id": format!("p-{name}"), "name": name, "widgets": [] });
    let boards = [Board::new(json!({ "pages": [page("Home"), page("Work")] })), Board::new(json!({ "pages": [] }))];
    for i in [0, 1] {
        pc[i].e.dashboard = Some(boards[i].clone());
    }
    pc[0].round(10);
    pc[1].round(11);
    pc[0].round(12);
    assert_eq!(boards[1].pages(), ["Home", "Work"]);
    // B's file does not read while A deletes Work and changes Home: nothing of it is compared
    // or put in (a page deleted there is not taken for deleted here too).
    *boards[1].unread.lock().unwrap() = true;
    boards[0].value.lock().unwrap()["pages"].as_array_mut().unwrap().pop();
    boards[0].value.lock().unwrap()["pages"][0]["mode"] = json!("fit");
    pc[0].round(20);
    pc[1].round(21);
    assert_eq!(boards[1].pages(), ["Home", "Work"]);
    // It reads again: A's changes go in, and Work is not sent back to A.
    *boards[1].unread.lock().unwrap() = false;
    pc[1].round(22);
    pc[1].round(23);
    pc[0].round(24);
    assert_eq!((boards[0].pages(), boards[1].pages()), (vec!["Home".to_string()], vec!["Home".to_string()]));
    assert_eq!(boards[1].value.lock().unwrap()["pages"][0]["mode"], json!("fit"));

    // A part that does not go in is kept with the index, and asked for again when Glyx starts
    // anew (updated since, a plugin installed): nothing else would ask for it.
    *boards[1].unfit.lock().unwrap() = true;
    boards[0].value.lock().unwrap()["pages"][0]["mode"] = json!("fill");
    pc[0].round(30);
    pc[1].round(31);
    assert_eq!(boards[1].value.lock().unwrap()["pages"][0]["mode"], json!("fit"));
    let kept = pc[1].e.index.to_json();
    assert_eq!(kept["unfit"].as_object().map(|u| u.len()), Some(1));
    pc[1].e.index = Index::from_json(&kept);
    pc[1].e.board_unfit_file = None;
    *boards[1].unfit.lock().unwrap() = false;
    pc[1].round(32);
    pc[1].round(33);
    assert_eq!(boards[1].value.lock().unwrap()["pages"][0]["mode"], json!("fill"));
    assert!(pc[1].e.index.board_unfit.is_empty());
}

#[test]
fn a_large_value_goes_in_parts_and_a_change_sends_only_the_part_it_is_in() {
    let (place, mut pc) = pcs("parts", &["a", "b"]);
    let item = |i: usize, v: &str| (format!("n{i:05}"), json!({ "text": format!("note {i} {v} {}", "x".repeat(180)) }));
    let all: Map<String, Value> = (0..3000).map(|i| item(i, "first")).collect();
    pc[0].write("notes", patch(Value::Object(all)), 10);
    let puts = |place: &Arc<Mutex<MemPlace>>| place.lock().unwrap().puts;
    assert_eq!(pc[0].round(20).pushed, 1);
    let first = puts(&place);
    let parts = place.lock().unwrap().names().into_iter().filter(|n| n.starts_with('p')).count();
    assert!(first > 3 && parts == first - 1, "{first} writes, {parts} parts");
    pc[1].round(21);
    assert_eq!(pc[1].get("notes"), pc[0].get("notes"));

    // One item changed: its part and the list go, the other parts are not sent again.
    let (k, v) = item(1500, "second");
    pc[0].write("notes", patch(json!({ k: v })), 40_000);
    pc[0].round(40_001);
    let sent = puts(&place) - first;
    assert!((2..=3).contains(&sent), "{sent} writes for one item");
    // And the other computer fetches the list and the new part, the rest it keeps.
    let gets = place.lock().unwrap().gets;
    pc[1].round(40_002);
    assert_eq!(pc[1].get("notes"), pc[0].get("notes"));
    let fetched = place.lock().unwrap().gets - gets;
    assert!(fetched <= sent, "{fetched} blocks fetched for one item, of {parts} parts");
    // A kept part that does not hold what its name says is not believed: fetched again.
    let kept: Vec<_> = std::fs::read_dir(pc[1].dir.join("parts")).unwrap().flatten().map(|e| e.path()).collect();
    assert_eq!(kept.len(), parts + sent - 1);
    std::fs::write(&kept[0], b"not that part").unwrap();
    pc[1].e.index = Index::default();
    pc[1].round(40_003);
    assert_eq!(pc[1].get("notes"), pc[0].get("notes"));
    // Past the ceiling, those used longest ago go; what is gone is fetched again when needed.
    let all: u64 = std::fs::read_dir(pc[1].dir.join("parts")).unwrap().flatten().map(|e| e.metadata().unwrap().len()).sum();
    assert!(pc[1].e.prune_parts_to(all / 2) > 0);
    let left: u64 = std::fs::read_dir(pc[1].dir.join("parts")).unwrap().flatten().map(|e| e.metadata().unwrap().len()).sum();
    assert!(left <= all / 2);

    // A part no block lists goes once it is old and was found so a day before too; what is
    // listed stays readable.
    let mut doomed = HashSet::new();
    assert_eq!(pc[0].e.collect_parts(40_003, &mut doomed).unwrap(), 0);
    assert_eq!(pc[0].e.collect_parts(31 * 86_400_000, &mut doomed).unwrap(), 0);
    assert!(!doomed.is_empty());
    let before = place.lock().unwrap().names().len();
    let gone = pc[0].e.collect_parts(32 * 86_400_000, &mut doomed).unwrap();
    assert!((1..=2).contains(&gone), "{gone}");
    assert_eq!(place.lock().unwrap().names().len(), before - gone, "deleted, not written over");
    pc[1].e.index = Index::default();
    pc[1].round(32 * 86_400_000 + 1);
    assert_eq!(pc[1].get("notes"), pc[0].get("notes"));
    // A part this computer believes is there but was written over is sent again.
    let (k, v) = item(1500, "first");
    pc[0].e.parts_known.clear();
    pc[0].write("notes", patch(json!({ k: v })), 31 * 86_400_000 + 2);
    pc[0].round(31 * 86_400_000 + 3);
    pc[1].round(31 * 86_400_000 + 4);
    assert_eq!(pc[1].get("notes"), pc[0].get("notes"));
    // A part found at the place and listed without being sent, which another computer deleted
    // meanwhile (no block listed it when it looked): looked for once the push is through, and
    // sent again; one still there is left as it is.
    let listed: Vec<String> = place.lock().unwrap().names().into_iter().filter(|n| n.starts_with('p')).take(2).collect();
    let held = place.lock().unwrap().hold_back(&listed[0]).unwrap();
    let puts_before = puts(&place);
    pc[0].e.reused = listed.iter().map(|n| (n.clone(), b"the part".to_vec(), None)).collect();
    pc[0].e.recheck_reused(31 * 86_400_000 + 5).unwrap();
    assert!(place.lock().unwrap().names().contains(&listed[0]), "sent again");
    assert_eq!(puts(&place) - puts_before, 1, "the other was there");
    // A part written over as unused is of the smallest size a block has, which a place that
    // tells sizes takes for not there (client.rs `has`): in a space, sealing adds 13 bytes more.
    let emptied = pc[0].e.keys.seal("p0", &pack_bytes(&[0u8; 16])).unwrap();
    assert!(emptied.len() as u64 + 13 <= EMPTIED_MOST, "{}", emptied.len());
    // The place does not answer: none is let go of, they are looked for at the next push.
    pc[0].e.reused = listed.iter().map(|n| (n.clone(), b"the part".to_vec(), None)).collect();
    pc[0].go_offline(true);
    assert!(pc[0].e.recheck_reused(31 * 86_400_000 + 6).is_err());
    assert_eq!(pc[0].e.reused.len(), 2);
    pc[0].go_offline(false);
    pc[0].e.reused.clear();
    drop(held);
}

#[test]
fn a_snapshot_of_a_computers_data_is_kept_at_the_place_read_back_whole_and_let_go_of_in_time() {
    let (place, mut pc) = pcs("snapshots", &["a", "b"]);
    pc[0].e.name = "OFFICE".into();
    // As large as data gets: in parts, a list naming them.
    let big: Map<String, Value> = (0..3000).map(|i| (format!("n{i:05}"), json!({ "text": format!("note {i} {}", "x".repeat(180)) }))).collect();
    let data: Map<String, Value> = [(P.to_string(), json!({ "notes": big }))].into_iter().collect();
    assert!(pc[0].e.put_snapshot("2026-11-30_10-00-00", &data, 10).unwrap());
    assert!(!pc[0].e.put_snapshot("2026-11-30_10-00-00", &data, 11).unwrap(), "there already");
    // A pull passes over it; another computer of the group lists it and reads it back whole.
    assert_eq!(pc[1].round(12).pulled, 0);
    let list = pc[1].e.snapshots().unwrap();
    assert_eq!((list.len(), list[0].by.as_str(), list[0].by_name.as_str(), list[0].stamp.as_str()), (1, "a", "OFFICE", "2026-11-30_10-00-00"));
    assert_eq!(pc[1].e.snapshot_data(&list[0].name, 13).unwrap(), data);
    // A day each for twenty days: the newest of each day is kept for a week, then of each week.
    for d in 1..20u64 {
        pc[0].e.put_snapshot(&format!("2026-12-{d:02}"), &data, d * 86_400_000 + 5).unwrap();
    }
    let gone = pc[0].e.prune_snapshots().unwrap();
    let left = pc[0].e.snapshots().unwrap();
    assert!(gone > 0 && left.len() <= 7 + 4 && left.len() + gone == 20, "{gone} {}", left.len());
    // Their parts are the same as the kept ones' (the data did not change): none is unlisted.
    let mut doomed = HashSet::new();
    assert_eq!(pc[0].e.collect_parts(400 * 86_400_000, &mut doomed).unwrap(), 0);
    assert!(doomed.is_empty());
    let _ = place;
}

#[test]
fn a_computer_asked_to_erase_erases_what_it_synced_and_keeps_what_never_left_it() {
    let (_place, mut pc) = pcs("erase", &["a", "b"]);
    pc[0].write("notes", patch(json!({ "n1": { "text": "milk" } })), 10);
    pc[0].write("days", patch(json!({ "mon": 3 })), 11);
    pc[0].write("here", Write::Set(json!("only here")), 12);
    pc[1].write("days", patch(json!({ "mon": 5 })), 13);
    pc[0].round(20);
    pc[1].round(21);
    pc[0].round(22);
    assert!(!pc[0].s.copies_of(P, "days").is_empty());
    assert!(pc[0].e.erase_synced() >= 2);
    // What it shared and its own copy for the others are gone, and the others' copies; what
    // stayed on it all along is there still.
    assert!(pc[0].get("notes").is_null() && pc[0].get("days").is_null() && pc[0].s.copies_of(P, "days").is_empty());
    assert_eq!(pc[0].get("here"), json!("only here"));
}

#[test]
fn a_space_keeps_what_is_in_it_from_computers_outside_it_and_what_moves_and_who_comes_and_goes() {
    use crate::svc::sync::crypto::AgreeKey;
    let (_place, mut pc) = pcs("spaces", &["a", "b", "w"]);
    let agree: Vec<AgreeKey> = (0..3).map(|_| AgreeKey::new_random()).collect();
    for (p, k) in pc.iter_mut().zip(&agree) {
        p.e.spaces.agree = Some(k.clone());
    }
    let member = |i: usize| (["a", "b", "w"][i].to_string(), agree[i].public());
    // A space for home, with A and B in it; W, the computer at work, is not.
    let id = pc[0].e.space_generation(None, "Personal", &[member(0), member(1)], 10).unwrap();
    pc[0].e.assign(P, Some("Home"), Some(&id), 11).unwrap();
    pc[0].write("todo:Home", insert("h1"), 12);
    pc[0].write("todo:Work", insert("w1"), 13);
    pc[0].write("notes", patch(json!({ "n1": { "text": "milk" } })), 14);
    pc[0].round(20);
    for i in [1, 2] {
        pc[i].round(21);
        pc[i].round(22);
    }
    assert_eq!((ids(&pc[1].get("todo:Home")), ids(&pc[1].get("todo:Work"))), (vec!["h1".to_string()], vec!["w1".to_string()]));
    assert!(pc[2].get("todo:Home").is_null());
    assert_eq!((ids(&pc[2].get("todo:Work")), ids(&pc[2].get("notes"))), (vec!["w1".to_string()], vec!["n1".to_string()]));
    // The Home list's block is named and sealed in the space: W can neither name nor open it.
    let decls = pc[0].decls.clone();
    let home = pc[0].e.name_for(P, "todo:Home", &decls).unwrap();
    assert_ne!(home, pc[2].e.keys.name(P, "todo:Home"));
    let (body, _) = pc[0].e.transport.get(&home).unwrap().unwrap();
    assert_eq!((body[0], pc[2].e.open_any(&home, &body)), (2, Err(Unopened::Outside)));
    // W keeps a Home list of its own: it stays on W.
    pc[2].write("todo:Home", insert("wh"), 30);
    assert_eq!(pc[2].round(31).pushed, 0);

    // The Work list moves into the space: it no longer syncs on W, whose copy stays until the
    // person says; B keeps it.
    assert_eq!(pc[0].e.assign(P, Some("Work"), Some(&id), 40).unwrap(), 1);
    pc[0].round(41);
    pc[1].round(42);
    pc[1].round(43);
    pc[2].round(44);
    assert_eq!(ids(&pc[2].get("todo:Work")), ["w1"]);
    let outside = pc[2].e.outside_data();
    let mut keys: Vec<String> = outside[&id].iter().map(|(_, k)| k.clone()).collect();
    keys.sort();
    assert_eq!((outside.len(), keys), (1, vec!["todo:Home".to_string(), "todo:Work".into()]));
    assert!(pc[0].e.outside_data().is_empty() && pc[1].e.outside_data().is_empty());
    // What W writes in it now stays on W; the person says to delete it here.
    pc[2].write("todo:Work", insert("w-late"), 45);
    assert_eq!(pc[2].round(46).pushed, 0);
    let wh = pc[2].get("todo:Home");
    assert_eq!(pc[2].e.outside_data()[&id].len(), 2);
    assert_eq!(pc[2].e.drop_outside(&id), 2);
    assert_eq!((pc[2].get("todo:Work"), pc[2].get("todo:Home"), pc[2].e.outside_data()), (Value::Null, Value::Null, BTreeMap::new()));
    assert_eq!(ids(&pc[1].get("todo:Work")), ["w1"]);
    // Its own Home list, which never left it, back for what follows.
    pc[2].write("todo:Home", Write::Set(wh), 47);

    // W comes into the space: it reads what was written before, with nobody sealing anything
    // again, and its own Home list meets the space's.
    pc[0].e.space_generation(Some(&id), "Personal", &[member(0), member(1), member(2)], 50).unwrap();
    for t in 51..55 {
        pc[2].round(t);
    }
    assert_eq!((ids(&pc[2].get("todo:Work")), ids(&pc[2].get("todo:Home"))), (vec!["w1".to_string()], vec!["h1".to_string(), "wh".into()]));
    pc[0].round(56);
    assert_eq!(ids(&pc[0].get("todo:Home")), ["h1", "wh"]);

    // B is taken out: it lets go of the space's keys, and what is written after does not reach it.
    pc[0].e.space_generation(Some(&id), "Personal", &[member(0), member(2)], 60).unwrap();
    // What B writes into the space before it hears, with the key it had, is not taken: A sends
    // its own over it.
    pc[1].write("todo:Home", insert("sneaked"), 60);
    pc[1].e.push(60).unwrap();
    pc[0].round(60);
    assert!(!ids(&pc[0].get("todo:Home")).contains(&"sneaked".to_string()));
    pc[1].round(61);
    pc[1].round(62);
    assert!(!pc[1].e.spaces.held.contains_key(&id));
    pc[0].write("todo:Home", insert("h2"), 63);
    pc[0].round(64);
    pc[1].round(65);
    // W reads the new generation at the end of one round, and takes the block at the next.
    pc[2].round(66);
    pc[2].round(67);
    assert!(!ids(&pc[1].get("todo:Home")).contains(&"h2".to_string()));
    assert!(ids(&pc[2].get("todo:Home")).contains(&"h2".to_string()) && !ids(&pc[2].get("todo:Home")).contains(&"sneaked".to_string()));
}

#[test]
fn three_computers_with_a_space_two_of_them_share_doing_anything_end_the_same_where_they_should() {
    use crate::svc::sync::crypto::AgreeKey;
    for seed in [5u64, 77, 2027] {
        let (_place, mut pc) = pcs(&format!("spaces-random-{seed}"), &["a", "b", "w"]);
        let agree: Vec<AgreeKey> = (0..3).map(|_| AgreeKey::new_random()).collect();
        for (p, k) in pc.iter_mut().zip(&agree) {
            p.e.spaces.agree = Some(k.clone());
        }
        let member = |i: usize| (["a", "b", "w"][i].to_string(), agree[i].public());
        let id = pc[0].e.space_generation(None, "Personal", &[member(0), member(1)], 10).unwrap();
        pc[0].e.assign(P, Some("Home"), Some(&id), 11).unwrap();
        let mut rng = Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
        let mut now = 100;
        let mut work_in_space = false;
        for _ in 0..250 {
            now += 1 + rng.next(3);
            let i = rng.next(3) as usize;
            let item = format!("i{}", rng.next(6));
            match rng.next(10) {
                0..=2 => pc[i].write("todo:Home", insert(&format!("{}{item}", ["a", "b", "w"][i])), now),
                3..=4 => pc[i].write("todo:Work", insert(&item), now),
                5 => pc[i].write("todo:Work", Write::Ops { ops: vec![Op::RemoveIds(vec![item.clone()])], default: None }, now),
                6 => {
                    // A moves the Work list into the space, or back out of it.
                    work_in_space = !work_in_space;
                    let to = work_in_space.then_some(id.as_str());
                    pc[0].e.assign(P, Some("Work"), to, now).unwrap();
                }
                _ => {
                    let _ = pc[i].e.round(Duration::ZERO, now);
                }
            }
        }
        // Back in Everything, and every computer catches up.
        pc[0].e.assign(P, Some("Work"), None, now + 1).unwrap();
        for t in 0..8 {
            for p in pc.iter_mut() {
                p.round(now + 10 + t);
            }
        }
        let work: Vec<Value> = pc.iter().map(|p| p.get("todo:Work")).collect();
        assert!(work[0] == work[1] && work[1] == work[2], "seed {seed}: {work:?}");
        let home: Vec<Value> = pc.iter().map(|p| p.get("todo:Home")).collect();
        assert_eq!(home[0], home[1], "seed {seed}");
        // What W kept in its own Home list never left it, and none of the space's reached it.
        assert!(ids(&home[0]).iter().all(|x| !x.starts_with('w')), "seed {seed}: {home:?}");
        assert!(ids(&home[2]).iter().all(|x| x.starts_with('w')), "seed {seed}: {home:?}");
    }
}

#[test]
fn a_note_a_page_puts_in_a_notebook_goes_where_the_notebook_is_and_says_so_where_it_was() {
    use crate::svc::sync::crypto::AgreeKey;
    let (_place, mut pc) = pcs("labels", &["a", "b", "w"]);
    let agree: Vec<AgreeKey> = (0..3).map(|_| AgreeKey::new_random()).collect();
    for (p, k) in pc.iter_mut().zip(&agree) {
        p.e.spaces.agree = Some(k.clone());
    }
    let member = |i: usize| (["a", "b", "w"][i].to_string(), agree[i].public());
    // The notebook Diary is in a space of A and B; Work is in Everything.
    let id = pc[0].e.space_generation(None, "Personal", &[member(0), member(1)], 10).unwrap();
    pc[0].e.assign(P, Some("Diary"), Some(&id), 11).unwrap();
    let decl = pc[0].decl("note:1");
    let label = |p: &mut Pc, col: &str| {
        assert!(p.s.set_col(P, "note:1", &decl, Some(col)).unwrap());
        p.e.note(P, &["note:1".to_string()]);
    };
    pc[0].write("note:1", Write::Set(json!("plan")), 12);
    label(&mut pc[0], "Work");
    pc[0].round(20);
    for t in 21..23 {
        pc[1].round(t);
        pc[2].round(t);
    }
    assert_eq!((pc[2].get("note:1"), pc[2].s.col(P, "note:1")), (json!("plan"), Some("Work".to_string())));

    // Into the Diary: B gets it there, with what was written since; W is told where it went,
    // gets nothing of it, and keeps its copy until its user says.
    label(&mut pc[0], "Diary");
    pc[0].write("note:1", Write::Set(json!("dear diary")), 30);
    pc[0].round(31);
    for t in 32..35 {
        pc[1].round(t);
        pc[2].round(t);
    }
    assert_eq!((pc[1].get("note:1"), pc[1].s.col(P, "note:1")), (json!("dear diary"), Some("Diary".to_string())));
    assert_eq!((pc[2].get("note:1"), pc[2].s.col(P, "note:1")), (json!("plan"), Some("Diary".to_string())));
    assert_eq!(pc[2].e.outside_data().get(&id), Some(&vec![(P.to_string(), "note:1".to_string())]));
    // B took it as the next of what the two held, not as data met for the first time: it sends nothing back.
    assert_eq!(pc[1].round(36).pushed, 0);
    // What W writes in it now stays on W.
    pc[2].write("note:1", Write::Set(json!("w edit")), 40);
    assert_eq!(pc[2].round(41).pushed, 0);
    pc[1].round(42);
    assert_eq!(pc[1].get("note:1"), json!("dear diary"));

    // Back to Work, from B: every computer has it again, the same.
    label(&mut pc[1], "Work");
    pc[1].round(50);
    for t in 51..56 {
        for p in pc.iter_mut() {
            p.round(t);
        }
    }
    let all: Vec<(Value, Option<String>)> = pc.iter().map(|p| (p.get("note:1"), p.s.col(P, "note:1"))).collect();
    assert!(all.iter().all(|x| *x == all[0]) && all[0].1.as_deref() == Some("Work"), "{all:?}");
    assert!(pc[2].e.outside_data().is_empty());
}

#[test]
fn two_computers_changing_a_spaces_members_at_once_both_end_with_every_key() {
    use crate::svc::sync::crypto::AgreeKey;
    let (_place, mut pc) = pcs("spaces-twice", &["a", "b", "w"]);
    let agree: Vec<AgreeKey> = (0..3).map(|_| AgreeKey::new_random()).collect();
    for (p, k) in pc.iter_mut().zip(&agree) {
        p.e.spaces.agree = Some(k.clone());
    }
    let member = |i: usize| (["a", "b", "w"][i].to_string(), agree[i].public());
    let all = [member(0), member(1), member(2)];
    let id = pc[0].e.space_generation(None, "Personal", &all, 10).unwrap();
    pc[0].e.assign(P, Some("Home"), Some(&id), 11).unwrap();
    pc[0].write("todo:Home", insert("h1"), 12);
    pc[0].round(20);
    for t in 21..24 {
        pc[1].round(t);
        pc[2].round(t);
    }
    assert!(pc.iter().all(|p| p.e.spaces.held[&id].epochs.len() == 1));
    // A and B each make a generation on the one they both hold: B has not taken A's key when it
    // makes its own (it reads no keyring meanwhile), so both are vouched for by the first.
    pc[0].e.space_generation(Some(&id), "Personal", &all, 30).unwrap();
    let key = pc[1].e.spaces.agree.take();
    pc[1].e.space_generation(Some(&id), "Personal", &all, 30).unwrap();
    pc[1].e.spaces.agree = key;
    assert_eq!(pc[1].e.spaces.held[&id].epochs.len(), 2, "B holds the first and its own");
    for t in 31..36 {
        for p in pc.iter_mut() {
            p.round(t);
        }
    }
    // Every computer holds both: whichever it took first, the other was vouched for by one it held.
    for p in &pc {
        assert_eq!(p.e.spaces.held[&id].epochs.len(), 3, "{}", p.e.device);
    }
    // What each writes in the space after that, the others read.
    pc[1].write("todo:Home", insert("from-b"), 40);
    pc[0].write("todo:Home", insert("from-a"), 41);
    for t in 42..48 {
        for p in pc.iter_mut() {
            p.round(t);
        }
    }
    for p in &pc {
        let got = ids(&p.get("todo:Home"));
        assert!(got.contains(&"from-a".to_string()) && got.contains(&"from-b".to_string()), "{}: {got:?}", p.e.device);
    }
}

#[test]
fn a_member_outside_a_space_cannot_hand_it_a_key_vouched_for_with_a_made_up_earlier_one() {
    use crate::svc::sync::crypto::{self, AgreeKey, SpaceKey};
    let (_place, mut pc) = pcs("spaces-forged", &["a", "b", "w"]);
    let agree: Vec<AgreeKey> = (0..3).map(|_| AgreeKey::new_random()).collect();
    for (p, k) in pc.iter_mut().zip(&agree) {
        p.e.spaces.agree = Some(k.clone());
    }
    let member = |i: usize| (["a", "b", "w"][i].to_string(), agree[i].public());
    // A and B share a space; W is in the group, not in the space.
    let id = pc[0].e.space_generation(None, "Personal", &[member(0), member(1)], 10).unwrap();
    pc[0].round(20);
    for t in 21..24 {
        pc[1].round(t);
        pc[2].round(t);
    }
    let first = *pc[1].e.spaces.held[&id].epochs.keys().next().unwrap();
    // W writes a generation of its own key for B: with it, an "earlier" key W made up, which
    // vouches for the new one. And W names the generation in the list.
    let (made_up, evil) = (SpaceKey::new_random(), SpaceKey::new_random());
    let n = (((first >> 16) + 2) << 16) | 7;
    let given = json!({ "key": crypto::b64(&evil.0), "names": crypto::b64(&[9u8; 32]) }).to_string();
    let past = json!({ (first + 1).to_string(): crypto::b64(&made_up.0) }).to_string();
    let doc = json!({
        "f": 1, "plugin": spaces::SPACES, "key": format!("{id}/{n}"), "space": id, "gen": n, "by": "w",
        "devices": { "b": crypto::b64(&crypto::wrap_to(&agree[1].public(), given.as_bytes())) },
        "proof": crypto::b64(&crypto::vouch(&made_up, &evil)),
        "past": crypto::b64(&evil.seal(&format!("past:{id}/{n}"), past.as_bytes())),
    });
    let block = pc[2].e.keys.name(spaces::SPACES, &format!("{id}/{n}"));
    let body = pc[2].e.keys.seal(&block, &pack(&doc)).unwrap();
    pc[2].e.transport.put(&block, &body, None).unwrap();
    pc[2].e.spaces.list["spaces"][&id]["gens"].as_array_mut().unwrap().push(json!(n));
    pc[2].e.send_list().unwrap();
    for t in 30..34 {
        pc[1].round(t);
    }
    // B takes a generation only on the word of one it holds itself: not this one.
    assert!(!pc[1].e.spaces.held[&id].epochs.contains_key(&n), "B took W's key");
    assert_eq!(pc[1].e.spaces.held[&id].epochs.len(), 1);
}

#[test]
fn a_block_a_later_version_of_its_plugin_wrote_is_asked_for_again_once_the_plugin_here_is_updated() {
    let (_place, mut pc) = pcs("too-new", &["home", "office"]);
    // The plugin's own declarations (not ones that came with a block), at a version of the state.
    let at = |v: u32| -> Vec<Decl> { crate::plugins::decls_from_raw(P, &raw()).into_iter().map(|d| Decl { plugin: P.into(), version: v, ..d }).collect() };
    let set = |p: &mut Pc, v: u32| {
        p.decls = at(v);
        p.s.declare(HashMap::from([(P.to_string(), p.decls.clone())]));
    };
    // Both on version 1, with the same draft.
    set(&mut pc[0], 1);
    set(&mut pc[1], 1);
    pc[0].write("draft", Write::Set(json!("as version 1 keeps it")), 5);
    pc[0].round(6);
    pc[1].round(7);
    pc[1].round(8);
    assert_eq!(pc[1].get("draft"), json!("as version 1 keeps it"));
    // HOME's plugin is updated and writes as version 2; OFFICE, on version 1, cannot read it and leaves it.
    set(&mut pc[0], 2);
    let decl = pc[0].decl("draft");
    pc[0].s.state_write_at(StateKey { plugin: P, lab: None, key: "draft" }, &decl, Write::Set(json!("as version 2 keeps it")), 2, 10).unwrap();
    pc[0].e.note(P, &["draft".to_string()]);
    pc[0].round(20);
    pc[1].round(21);
    pc[1].round(22);
    assert_eq!(pc[1].get("draft"), json!("as version 1 keeps it"));
    assert_eq!(pc[1].e.index.too_new.len(), 1);
    // Noted with the index, which is what is kept across a restart.
    assert_eq!(Index::from_json(&pc[1].e.index.to_json()), pc[1].e.index);
    pc[1].restart();
    pc[1].round(23);
    assert_eq!(pc[1].get("draft"), json!("as version 1 keeps it"), "still version 1 here: not asked for again");
    // OFFICE's plugin is updated: with no write of the key on either side, the block is asked
    // for again and taken. Its own value is still as version 1 keeps it, so HOME's waits for a
    // page of the plugin to bring that one up and merge the two (`@import/`), as an import's does.
    set(&mut pc[1], 2);
    pc[1].round(30);
    assert!(pc[1].e.index.too_new.is_empty());
    let waiting = crate::svc::storage::held_entries(Some(&pc[1].get("@import/draft")));
    assert_eq!(waiting.iter().map(|e| (e["v"].clone(), e["value"].clone())).collect::<Vec<_>>(), [(json!(2), json!("as version 2 keeps it"))]);
}
