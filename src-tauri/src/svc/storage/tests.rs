use super::*;

/// A plugin's data as saved in data folder `dir` (its folder of keys, disk.rs).
fn saved(dir: &Path, plugin: &str) -> Value {
    let (mut layout, meta) = disk::Layout::open(&dir.join("data").join(plugin), false);
    let mut map = Map::new();
    if !meta.is_empty() {
        map.insert(META.to_string(), Value::Object(meta));
    }
    layout.ensure_all(&mut map);
    Value::Object(map)
}

#[test]
fn keeps_a_damaged_file_aside() {
    let dir = std::env::temp_dir().join(format!("glyx-storage-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(dir.join("data")).unwrap();
    std::fs::write(dir.join("data/glyx.todo.json"), "{ not json").unwrap();
    let storage = Storage::new(dir.clone());
    assert_eq!(storage.get("glyx.todo", "todo:default"), Value::Null);
    storage.set("glyx.todo", "todo:default", serde_json::json!([1])).unwrap();
    assert_eq!(std::fs::read_to_string(dir.join("data/glyx.todo.json.damaged")).unwrap(), "{ not json");
    assert_eq!(saved(&dir, "glyx.todo"), json!({ "todo:default": [1] }));
    // The old file, set aside once its folder was written.
    assert!(!dir.join("data/glyx.todo.json").exists());
    // A second damaged file never takes the place of the first.
    std::fs::write(dir.join("data/glyx.notes.json.damaged"), "{ first").unwrap();
    std::fs::write(dir.join("data/glyx.notes.json"), "{ second").unwrap();
    assert_eq!(storage.get("glyx.notes", "k"), Value::Null);
    let kept: Vec<String> = std::fs::read_dir(dir.join("data")).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).filter(|n| n.starts_with("glyx.notes.json.damaged")).collect();
    assert_eq!(kept.len(), 2, "{kept:?}");
    assert_eq!(std::fs::read_to_string(dir.join("data/glyx.notes.json.damaged")).unwrap(), "{ first");
    assert!(!storage.plugins().iter().any(|p| p.contains("damaged")));
    std::fs::remove_dir_all(&dir).unwrap();
}

/// A damaged trash file that something holds (a scanner, a sync client) so it cannot be set
/// aside: it is not taken for an empty one and written over at the next trashing.
#[cfg(windows)]
#[test]
fn a_damaged_file_that_cannot_be_set_aside_is_not_written_over() {
    use std::os::windows::fs::OpenOptionsExt;
    let dir = std::env::temp_dir().join(format!("glyx-storage-held-damaged-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(dir.join("data/trash")).unwrap();
    let file = dir.join("data/trash/glyx.rss.json");
    std::fs::write(&file, b"{ \"rss-0\": { \"keys\": { \"a\": 1 }, \"widg").unwrap();
    // Held open with no sharing of delete: Windows refuses to rename it.
    let held = std::fs::OpenOptions::new().read(true).share_mode(1).open(&file).unwrap();
    let storage = Storage::new(dir.clone());
    storage.set("glyx.rss", "@w/rss-1/seen", json!(1)).unwrap();
    assert!(storage.trash_widget("glyx.rss", "rss-1", &json!({ "plugin": "glyx.rss" }), 0).is_err(), "not trashed over it");
    let _ = storage.flush();
    drop(held);
    assert_eq!(std::fs::read(&file).unwrap(), b"{ \"rss-0\": { \"keys\": { \"a\": 1 }, \"widg", "kept as it was, for what can be saved from it");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn trashes_what_one_widget_left() {
    let dir = std::env::temp_dir().join(format!("glyx-storage-widget-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let storage = Storage::new(dir.clone());
    for key in ["seen", "@cache/rss-1/view", "@w/rss-1/seen", "@cache/rss-10/view", "@w/rss-2/seen"] {
        storage.set("glyx.rss", key, serde_json::json!(1)).unwrap();
    }
    storage.trash_widget("glyx.rss", "rss-1", &json!({ "plugin": "glyx.rss" }), 0).unwrap();
    storage.flush().unwrap();
    let read = |f: &str| std::fs::read_to_string(dir.join(f)).unwrap();
    assert_eq!(saved(&dir, "glyx.rss"), json!({ "seen": 1, "@w/rss-2/seen": 1 }));
    // Its cache is gone, another widget's with a longer id stays.
    assert_eq!(read("data/cache/glyx.rss.json"), r#"{"@cache/rss-10/view":1}"#);
    let trash: Value = serde_json::from_str(&read("data/trash/glyx.rss.json")).unwrap();
    assert_eq!(trash["rss-1"]["keys"], json!({ "@w/rss-1/seen": 1 }));
    assert_eq!(trash["rss-1"]["widget"], json!({ "plugin": "glyx.rss" }));
    // A plugin that stored nothing gets no data file, but its widget is in the trash.
    storage.trash_widget("glyx.clock", "clock-1", &json!({ "plugin": "glyx.clock" }), 1).unwrap();
    assert!(!dir.join("data/glyx.clock.json").exists() && !dir.join("data/glyx.clock").exists());
    let mut ids: Vec<String> = storage.trash().into_iter().map(|t| t.id).collect();
    ids.sort();
    assert_eq!(ids, ["clock-1", "rss-1"]);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn a_lab_preview_never_changes_the_users_data() {
    let dir = std::env::temp_dir().join(format!("glyx-storage-lab-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let storage = Storage::new(dir.clone());
    storage.set("cleon.vocab", "known:en", serde_json::json!(["apple/n"])).unwrap();
    let lab = "lab~cleon.vocab";
    assert_eq!(storage.lab_get("cleon.vocab", lab, "known:en"), serde_json::json!(["apple/n"]));
    storage.lab_set(lab, "known:en", serde_json::json!(["apple/n", "bed/n"])).unwrap();
    storage.lab_set(lab, "@cache/lab~cleon.vocab/view", serde_json::json!(1)).unwrap();
    assert_eq!(storage.lab_get("cleon.vocab", lab, "known:en"), serde_json::json!(["apple/n", "bed/n"]));
    assert_eq!(storage.get("cleon.vocab", "known:en"), serde_json::json!(["apple/n"]));
    assert_eq!(saved(&dir, "cleon.vocab"), json!({ "known:en": ["apple/n"] }));
    // A delete in the lab hides the key there only.
    storage.lab_set(lab, "known:en", Value::Null).unwrap();
    assert_eq!(storage.lab_get("cleon.vocab", lab, "known:en"), Value::Null);
    storage.lab_clear(lab);
    assert_eq!(storage.lab_get("cleon.vocab", lab, "known:en"), serde_json::json!(["apple/n"]));
    assert!(storage.lab_set(lab, "big", Value::String("x".repeat(QUOTA_BYTES))).is_err_and(|e| e.code == "QUOTA_EXCEEDED"));
    // A delete is never refused, even with the lab's store full.
    storage.lab_set(lab, "fill", Value::String("x".repeat(QUOTA_BYTES - 100))).unwrap();
    storage.lab_set(lab, "known:en", Value::Null).unwrap();
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn drops_what_lab_previews_left_in_the_file() {
    let dir = std::env::temp_dir().join(format!("glyx-storage-lab-sweep-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(dir.join("data")).unwrap();
    std::fs::write(dir.join("data/glyx.rss.json"), r#"{"hidden":{},"@cache/lab~glyx.rss~1f/stories":1,"@w/lab~glyx.rss/seen":1,"@cache/rss-1/stories":1}"#).unwrap();
    let storage = Storage::new(dir.clone());
    assert_eq!(storage.get("glyx.rss", "@cache/lab~glyx.rss~1f/stories"), Value::Null);
    storage.set("glyx.rss", "hidden", serde_json::json!({})).unwrap();
    storage.flush().unwrap();
    // The widget's start-up cache moved to the cache file on the way.
    assert_eq!(saved(&dir, "glyx.rss"), json!({ "hidden": {} }));
    assert_eq!(std::fs::read_to_string(dir.join("data/cache/glyx.rss.json")).unwrap(), r#"{"@cache/rss-1/stories":1}"#);
    std::fs::remove_dir_all(&dir).unwrap();
}

const P: &str = "glyx.test";
const DAY: u64 = 86_400_000;

fn decl(name: &str, kind: Kind, shape: Shape) -> Decl {
    Decl {
        name: name.into(),
        scope: Scope::Plugin,
        kind,
        shape,
        key: None,
        version: 1,
        max_age: None,
        max: None,
        keep_max: None,
        label: None,
        count: None,
        fields: None,
        raw: json!({ "scope": "plugin", "kind": "state" }),
        plugin: String::new(),
    }
}

/// A store in a folder of its own, removed again when the test ends.
struct Temp(PathBuf, Storage);
impl Temp {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("glyx-state-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        Temp(dir.clone(), Storage::new(dir))
    }
    fn reopen(&self) -> Storage {
        Storage::new(self.0.clone())
    }
    /// The plugin's data file, its folder made.
    fn data(&self) -> PathBuf {
        std::fs::create_dir_all(self.0.join("data")).unwrap();
        self.0.join("data").join(format!("{P}.json"))
    }
    /// The data file as saved, batched writes included.
    fn file(&self) -> Value {
        self.file_of(P)
    }
    /// Another plugin's data file, as saved.
    fn file_of(&self, plugin: &str) -> Value {
        self.1.flush().unwrap();
        saved(&self.0, plugin)
    }
    /// The cache file as saved; an empty one is no file.
    fn cache(&self) -> Value {
        self.1.flush().unwrap();
        std::fs::read(self.0.join("data").join("cache").join(format!("{P}.json"))).map_or(json!({}), |b| serde_json::from_slice(&b).unwrap())
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn ops(shape: Shape, list: Value) -> Vec<Op> {
    list.as_array().unwrap().iter().map(|o| Op::parse(o, shape).unwrap()).collect()
}

#[test]
fn merge_patch_rfc7386() {
    // The examples of RFC 7386 §3.
    let cases = [
        (json!({"a":"b"}), json!({"a":"c"}), json!({"a":"c"})),
        (json!({"a":"b"}), json!({"b":"c"}), json!({"a":"b","b":"c"})),
        (json!({"a":"b"}), json!({"a":null}), json!({})),
        (json!({"a":"b","b":"c"}), json!({"a":null}), json!({"b":"c"})),
        (json!({"a":["b"]}), json!({"a":"c"}), json!({"a":"c"})),
        (json!({"a":"c"}), json!({"a":["b"]}), json!({"a":["b"]})),
        (json!({"a":{"b":"c"}}), json!({"a":{"b":"d","c":null}}), json!({"a":{"b":"d"}})),
        (json!({"a":[{"b":"c"}]}), json!({"a":[1]}), json!({"a":[1]})),
        (json!(["a","b"]), json!(["c","d"]), json!(["c","d"])),
        (json!({"a":"b"}), json!(["c"]), json!(["c"])),
        (json!({"a":"foo"}), json!(null), json!(null)),
        (json!({"a":"foo"}), json!("bar"), json!("bar")),
        (json!({"e":null}), json!({"a":1}), json!({"e":null,"a":1})),
        (json!([1,2]), json!({"a":"b","c":null}), json!({"a":"b"})),
        (json!({}), json!({"a":{"bb":{"ccc":null}}}), json!({"a":{"bb":{}}})),
    ];
    for (mut target, patch, want) in cases {
        merge_patch(&mut target, &patch);
        assert_eq!(target, want, "patch {patch}");
    }
    // A patch through the store: on what is stored, or on the page's default when nothing is.
    let t = Temp::new("patch");
    let page = decl("page", Kind::State, Shape::Value);
    let w = t.1.state_write(P, None, "page", &page, Write::Patch { patch: json!({"page": 2}), default: Some(json!({"page": 1, "extra": 0})) }, 1).unwrap();
    assert_eq!(w.value, json!({"page": 2, "extra": 0}));
    let w = t.1.state_write(P, None, "page", &page, Write::Patch { patch: json!({"extra": null}), default: None }, 1).unwrap();
    assert_eq!((w.rev, w.value), (2, json!({"page": 2})));
}

#[test]
fn ops_on_set_and_list() {
    let t = Temp::new("ops");
    let known = decl("known", Kind::User, Shape::Set);
    t.1.state_write(P, None, "known", &known, Write::Set(json!(["x", "y", "x"])), 1).unwrap();
    let w = t.1.state_write(P, None, "known", &known, Write::Ops { ops: ops(Shape::Set, json!([{"op":"add","values":["z","y"]},{"op":"remove","values":["x","q"]}])), default: None }, 1).unwrap();
    assert_eq!(w.value, json!(["y", "z"]));
    assert!(Op::parse(&json!({"op":"add","values":[{}]}), Shape::Set).is_err_and(|e| e.code == "BAD_ARGS"));
    assert!(Op::parse(&json!({"op":"insert","item":{"id":"1"}}), Shape::Set).is_err_and(|e| e.code == "BAD_ARGS"));

    let todo = decl("todo", Kind::User, Shape::List);
    let run = |list: Value| t.1.state_write(P, None, "todo", &todo, Write::Ops { ops: ops(Shape::List, list), default: None }, 1).unwrap().value;
    assert_eq!(run(json!([{"op":"insert","item":{"id":"1"}},{"op":"insert","item":{"id":"2"}}])), json!([{"id":"1"},{"id":"2"}]));
    // An id that is there already: nothing happens, the item keeps its place and content.
    assert_eq!(run(json!([{"op":"insert","item":{"id":"1","t":"again"},"at":"end"}])), json!([{"id":"1"},{"id":"2"}]));
    assert_eq!(run(json!([{"op":"insert","item":{"id":"3"},"at":"start"}])), json!([{"id":"3"},{"id":"1"},{"id":"2"}]));
    // After an item that is not there: at the end.
    assert_eq!(run(json!([{"op":"insert","item":{"id":"4"},"at":{"after":"nope"}}])), json!([{"id":"3"},{"id":"1"},{"id":"2"},{"id":"4"}]));
    assert_eq!(run(json!([{"op":"insert","item":{"id":"5"},"at":{"after":"3"}}])), json!([{"id":"3"},{"id":"5"},{"id":"1"},{"id":"2"},{"id":"4"}]));
    assert_eq!(run(json!([{"op":"remove","ids":["5","4","nope"]}])), json!([{"id":"3"},{"id":"1"},{"id":"2"}]));
    // Update: a shallow merge patch, null removes a field, an id that is not there is skipped.
    assert_eq!(
        run(json!([{"op":"update","id":"2","patch":{"done":true,"t":"x"}},{"op":"update","id":"9","patch":{"done":true}}])),
        json!([{"id":"3"},{"id":"1"},{"id":"2","done":true,"t":"x"}])
    );
    assert_eq!(run(json!([{"op":"update","id":"2","patch":{"t":null,"id":"7"}}])), json!([{"id":"3"},{"id":"1"},{"id":"2","done":true}]));
    assert_eq!(run(json!([{"op":"move","id":"2","to":0},{"op":"move","id":"3","to":{"after":"1"}}])), json!([{"id":"2","done":true},{"id":"1"},{"id":"3"}]));
    assert_eq!(run(json!([{"op":"move","id":"9","to":0},{"op":"move","id":"2","to":{"after":"nope"}}])), json!([{"id":"2","done":true},{"id":"1"},{"id":"3"}]));
    // Ops on a value or a map, or a list item without an id, are refused.
    let page = decl("page", Kind::State, Shape::Value);
    assert!(t.1.state_write(P, None, "page", &page, Write::Ops { ops: vec![], default: None }, 1).is_err_and(|e| e.code == "BAD_ARGS"));
    assert!(t.1.state_write(P, None, "todo", &todo, Write::Set(json!([{"t":1}])), 1).is_err_and(|e| e.code == "BAD_ARGS"));
    assert!(t.1.state_write(P, None, "known", &known, Write::Set(json!({"a":1})), 1).is_err_and(|e| e.code == "BAD_ARGS"));
    // The item times follow the items: inserted, kept, removed.
    let at = &t.file()["@at/todo"];
    assert_eq!(at.as_object().unwrap().keys().collect::<Vec<_>>(), ["2", "1", "3"]);
}

#[test]
fn keep_max_field() {
    let t = Temp::new("keepmax");
    let seen = Decl { keep_max: Some("date".into()), ..decl("seen", Kind::State, Shape::Map) };
    let patch = |p: Value| t.1.state_write(P, None, "seen", &seen, Write::Patch { patch: p, default: None }, 1).unwrap().value;
    patch(json!({"r": {"tag": "v2", "date": 9}, "s": {"tag": "a", "date": "2026-01-02"}}));
    // Releases never goes back to an older tag, by number or by ISO date.
    assert_eq!(patch(json!({"r": {"tag": "v1", "date": 5}, "s": {"tag": "b", "date": "2025-12-30"}})), json!({"r": {"tag": "v2", "date": 9}, "s": {"tag": "a", "date": "2026-01-02"}}));
    assert_eq!(patch(json!({"r": {"tag": "v3", "date": 10}})), json!({"r": {"tag": "v3", "date": 10}, "s": {"tag": "a", "date": "2026-01-02"}}));
    // A map patch sets entries whole and null removes one, with its time.
    assert_eq!(patch(json!({"r": {"tag": "v4", "date": 11, "x": 1}, "s": null})), json!({"r": {"tag": "v4", "date": 11, "x": 1}}));
    assert_eq!(patch(json!({"r": {"tag": "v5", "date": 12}})), json!({"r": {"tag": "v5", "date": 12}}));
    assert_eq!(t.file()["@at/seen"].as_object().unwrap().keys().collect::<Vec<_>>(), ["r"]);
    assert!(t.1.state_write(P, None, "seen", &seen, Write::Patch { patch: json!([1]), default: None }, 1).is_err_and(|e| e.code == "BAD_ARGS"));
}

#[test]
fn a_write_records_the_plugin_version() {
    let t = Temp::new("plugin-version");
    let mut d = decl("daily", Kind::State, Shape::Value);
    d.plugin = "1.2.0".into();
    // The first write of a fresh file adds @meta.plugin, the next one replaces it.
    t.1.state_write(P, None, "daily", &d, Write::Set(json!(1)), 1).unwrap();
    assert_eq!(t.file()["@meta"]["plugin"], "1.2.0");
    d.plugin = "1.3.0".into();
    t.1.state_write(P, None, "daily", &d, Write::Set(json!(2)), 1).unwrap();
    assert_eq!(t.file()["@meta"]["plugin"], "1.3.0");
}

#[test]
fn rev_never_decreases() {
    let t = Temp::new("rev");
    let d = decl("daily", Kind::State, Shape::Value);
    let load = |s: &Storage| s.state_load(P, None, "daily", &d).unwrap();
    let first = load(&t.1);
    assert_eq!((first.value.clone(), first.v, first.rev), (Value::Null, 1, 0));
    assert_eq!(t.1.state_write(P, None, "daily", &d, Write::Set(json!(1)), 1).unwrap().rev, 1);
    let gone = t.1.state_write(P, None, "daily", &d, Write::Delete, 1).unwrap();
    assert_eq!((gone.rev, gone.value), (2, Value::Null));
    // The key is gone but its revision stays in @meta, also in the file.
    assert!(t.file().get("daily").is_none());
    assert_eq!(t.file()["@meta"]["rev"]["daily"], 2);
    assert_eq!(t.1.state_write(P, None, "daily", &d, Write::Set(json!(3)), 1).unwrap().rev, 3);
    // An old storage write to an undeclared key and a widget's removal keep @meta.
    t.1.set(P, "other", json!(1)).unwrap();
    t.1.trash_widget(P, "x-1", &json!({}), 0).unwrap();
    let again = load(&t.reopen());
    assert_eq!((again.value, again.rev, again.epoch.clone()), (json!(3), 3, first.epoch.clone()));
    // A failed write changes nothing, revision included.
    assert!(t.1.state_write(P, None, "daily", &d, Write::Cas(1, json!(4)), 1).is_err());
    assert_eq!(load(&t.1).rev, 3);
    // Clearing the plugin's data starts its revisions over under a new epoch.
    t.1.clear(P).unwrap();
    let cleared = load(&t.1);
    assert_eq!((cleared.value, cleared.rev), (Value::Null, 0));
    assert_ne!(cleared.epoch, first.epoch);
}

/// Marks kept before states were declared get a time when first loaded; the page tells their
/// real ones (`atOf`), which `maxAge` then cuts by.
#[test]
fn dates_from_the_page() {
    let t = Temp::new("dates");
    let hidden = Decl { max_age: Some(Duration::from_millis(30 * DAY)), ..decl("hidden", Kind::State, Shape::Map) };
    let now = now_ms();
    std::fs::write(t.data(), serde_json::to_vec(&json!({ "hidden": { "a": now - 40 * DAY, "b": now - DAY } })).unwrap()).unwrap();
    let first = t.1.state_load(P, None, "hidden", &hidden).unwrap();
    assert_eq!(first.stamped, ["a", "b"]);
    assert!(t.1.state_load(P, None, "hidden", &hidden).unwrap().stamped.is_empty(), "once");
    let times = json!({ "a": now - 40 * DAY, "b": now - DAY, "gone": 1, "c": now + DAY }).as_object().unwrap().clone();
    assert_eq!(t.1.state_dates(P, None, "hidden", &hidden, &times).unwrap(), 2);
    assert_eq!(t.1.state_load(P, None, "hidden", &hidden).unwrap().value, json!({ "b": now - DAY }), "older than 30 days: cut");
    // A lab keeps none.
    assert_eq!(t.1.state_dates(P, Some("lab~x"), "hidden", &hidden, &times).unwrap(), 0);
}

/// A duplicated widget gets the original's states that say `copyOnDuplicate`, and no others.
#[test]
fn copy_on_duplicate() {
    let t = Temp::new("dup");
    let notes = Decl { raw: json!({ "scope": "widget", "kind": "user", "copyOnDuplicate": true }), ..widget_decl("notes", Kind::User, Shape::List) };
    let place = widget_decl("place", Kind::State, Shape::Value);
    t.1.state_write(P, None, "@w/n-1/notes", &notes, Write::Set(json!([{ "id": "a" }])), 2).unwrap();
    t.1.state_write(P, None, "@w/n-1/place", &place, Write::Set(json!(7)), 1).unwrap();
    assert_eq!(t.1.copy_widget(P, "n-1", "n-2", std::slice::from_ref(&notes)).unwrap(), 1);
    let copy = t.1.state_load(P, None, "@w/n-2/notes", &notes).unwrap();
    assert_eq!((copy.value, copy.v, copy.rev), (json!([{ "id": "a" }]), 2, 1));
    assert_eq!(t.file()["@at/@w/n-2/notes"], t.file()["@at/@w/n-1/notes"], "its item times came along");
    assert!(t.file().get("@w/n-2/place").is_none());
    // Saved at once (user data), and never over what the new widget has.
    assert_eq!(t.reopen().get(P, "@w/n-2/notes"), json!([{ "id": "a" }]));
    t.1.state_write(P, None, "@w/n-3/notes", &notes, Write::Set(json!([])), 2).unwrap();
    assert_eq!(t.1.copy_widget(P, "n-1", "n-3", &[notes]).unwrap(), 0);
    assert_eq!(t.1.get(P, "@w/n-3/notes"), json!([]));
}

#[test]
fn stale_code_rejected() {
    let t = Temp::new("stale");
    // The plugin installed now declares version 2.
    let seen = Decl { version: 2, ..decl("seen", Kind::State, Shape::Value) };
    // No version kept means version 1.
    assert_eq!(t.1.state_load(P, None, "seen", &seen).unwrap().v, 1);
    t.1.state_write(P, None, "seen", &seen, Write::Set(json!({"old": true})), 1).unwrap();
    let migrated = t.1.state_write(P, None, "seen", &seen, Write::Cas(1, json!({"new": true})), 2).unwrap();
    assert_eq!(migrated.rev, 2);
    assert_eq!(t.1.state_load(P, None, "seen", &seen).unwrap().v, 2);
    // A page still running the code from before (version 1) is refused, to be loaded again.
    for w in [Write::Set(json!({"old": true})), Write::Patch { patch: json!({}), default: None }, Write::Delete] {
        assert!(t.1.state_write(P, None, "seen", &seen, w, 1).is_err_and(|e| e.code == "STALE_CODE"));
    }
    assert_eq!(t.1.state_load(P, None, "seen", &seen).unwrap().value, json!({"new": true}));
    t.1.state_write(P, None, "seen", &seen, Write::Set(json!({"newer": true})), 3).unwrap();
    assert_eq!(t.file()["@meta"]["v"]["seen"], 3);
    // Version 2 of the plugin put back (§9.5): its pages read the data of version 3 and may
    // not write it, which loading them again would not change.
    let read = t.1.state_load(P, None, "seen", &seen).unwrap();
    assert_eq!((read.value, read.v), (json!({"newer": true}), 3));
    let refused = t.1.state_write(P, None, "seen", &seen, Write::Set(json!({"older": true})), 2).unwrap_err();
    assert_eq!((refused.code.as_str(), &*refused.message), ("READ_ONLY", NEWER_PLUGIN));
    assert_eq!(t.1.get(P, "seen"), json!({"newer": true}));
}

/// A table's rows worked out from the table as read (an upsert's merged row, a CSV) go only over
/// that: a write between has them worked out again, not laid over it.
#[test]
fn a_patch_at_a_revision_is_refused_once_it_moved() {
    let t = Temp::new("patch-at");
    let rows = decl("rows", Kind::State, Shape::Map);
    let first = t.1.state_write(P, None, "rows", &rows, Write::Patch { patch: json!({ "a": { "n": 1, "x": 1 } }), default: None }, 1).unwrap();
    // A page changes row a's `x` after an import read the table.
    t.1.state_write(P, None, "rows", &rows, Write::Patch { patch: json!({ "a": { "n": 1, "x": 2 } }), default: None }, 1).unwrap();
    let stale = Write::PatchAt { rev: first.rev, patch: json!({ "a": { "n": 5, "x": 1 } }), default: None };
    assert!(t.1.state_write(P, None, "rows", &rows, stale, 1).is_err_and(|e| e.code == "CONFLICT"));
    assert_eq!(t.1.get(P, "rows")["a"]["x"], json!(2), "the page's change stays");
    let now = t.1.state_load(P, None, "rows", &rows).unwrap().rev;
    let fresh = Write::PatchAt { rev: now, patch: json!({ "a": { "n": 5, "x": 2 } }), default: None };
    assert_eq!(t.1.state_write(P, None, "rows", &rows, fresh, 1).unwrap().value["a"], json!({ "n": 5, "x": 2 }));
}

#[test]
fn cas_conflict() {
    let t = Temp::new("cas");
    let seed = decl("seed", Kind::State, Shape::Value);
    // Two frames save a random seed for a key that never had one: the first wins.
    assert_eq!(t.1.state_write(P, None, "seed", &seed, Write::Cas(0, json!(7)), 1).unwrap().rev, 1);
    assert!(t.1.state_write(P, None, "seed", &seed, Write::Cas(0, json!(8)), 1).is_err_and(|e| e.code == "CONFLICT"));
    // The revision lives in the file, so it holds after a restart (which saves it first).
    t.1.flush().unwrap();
    let s = t.reopen();
    assert!(s.state_write(P, None, "seed", &seed, Write::Cas(0, json!(9)), 1).is_err_and(|e| e.code == "CONFLICT"));
    assert_eq!(s.state_write(P, None, "seed", &seed, Write::Cas(1, json!(9)), 1).unwrap().value, json!(9));
    assert_eq!(s.state_load(P, None, "seed", &seed).unwrap().value, json!(9));
}

#[test]
fn stamp_missing_at() {
    let t = Temp::new("stamp");
    std::fs::write(t.data(), r#"{"hidden":{"a":1,"b":2,"c":3},"later":[{"id":"x"}]}"#).unwrap();
    let hidden = Decl { max_age: Some(Duration::from_secs(86_400)), max: Some(2), ..decl("hidden", Kind::State, Shape::Map) };
    let now = 10 * DAY;
    // The first read stamps each item by its place, newest first, and saves that; it cuts nothing.
    let l = t.1.state_load_at(P, None, "hidden", &hidden, now).unwrap();
    assert_eq!(l.value, json!({"a":1,"b":2,"c":3}));
    assert_eq!(t.file()["@at/hidden"], json!({"a": now, "b": now - 1, "c": now - 2}));
    // A later read does not stamp again; a key that was never read is left alone.
    t.1.state_load_at(P, None, "hidden", &hidden, now + 5).unwrap();
    assert_eq!(t.file()["@at/hidden"]["a"], now);
    assert!(t.file().get("@at/later").is_none());
    // A day on, the oldest item is past maxAge: a read leaves it out without writing.
    assert_eq!(t.1.state_load_at(P, None, "hidden", &hidden, now + DAY - 1).unwrap().value, json!({"a":1,"b":2}));
    assert_eq!(t.file()["hidden"], json!({"a":1,"b":2,"c":3}));
    // A write to a key no read has stamped stamps it first, so it is only cut by max.
    let later = Decl { max: Some(5), ..decl("later", Kind::State, Shape::List) };
    let w = t.1.state_write_at(StateKey { plugin: P, lab: None, key: "later" }, &later, Write::Ops { ops: ops(Shape::List, json!([{"op":"insert","item":{"id":"y"}}])), default: None }, 1, now).unwrap();
    assert_eq!(w.value, json!([{"id":"x"},{"id":"y"}]));
    assert_eq!(t.file()["@at/later"], json!({"x": now, "y": now}));
}

#[test]
fn prune_max_age_and_max() {
    let t = Temp::new("prune");
    let opened = Decl { max_age: Some(Duration::from_secs(30 * 86_400)), max: Some(3), ..decl("opened", Kind::State, Shape::Map) };
    let patch = |p: Value, now: u64| t.1.state_write_at(StateKey { plugin: P, lab: None, key: "opened" }, &opened, Write::Patch { patch: p, default: None }, 1, now).unwrap().value;
    patch(json!({"a": 1}), DAY);
    patch(json!({"b": 1}), 2 * DAY);
    // 31 days after "a": it is past maxAge.
    assert_eq!(patch(json!({"c": 1}), 32 * DAY), json!({"b": 1, "c": 1}));
    patch(json!({"d": 1}), 33 * DAY);
    // Over max: the newest three stay, in their stored order.
    assert_eq!(patch(json!({"e": 1}), 34 * DAY), json!({"c": 1, "d": 1, "e": 1}));
    // Setting an entry again makes it new.
    patch(json!({"c": 2}), 35 * DAY);
    assert_eq!(patch(json!({"f": 1}), 36 * DAY), json!({"c": 2, "e": 1, "f": 1}));

    // User data is never cut: past max the write is refused, but one that shrinks it is not.
    let saved = Decl { max: Some(2), ..decl("saved", Kind::User, Shape::Set) };
    let add = |v: &str| t.1.state_write_at(StateKey { plugin: P, lab: None, key: "saved" }, &saved, Write::Ops { ops: ops(Shape::Set, json!([{"op":"add","values":[v]}])), default: None }, 1, DAY);
    add("a").unwrap();
    add("b").unwrap();
    assert!(add("c").is_err_and(|e| e.code == "QUOTA_EXCEEDED"));
    assert_eq!(t.1.state_load(P, None, "saved", &saved).unwrap().value, json!(["a", "b"]));
    let history = Decl { max: Some(2), ..decl("history", Kind::State, Shape::List) };
    for (i, id) in ["1", "2", "3"].iter().enumerate() {
        t.1.state_write_at(StateKey { plugin: P, lab: None, key: "history" }, &history, Write::Ops { ops: ops(Shape::List, json!([{"op":"insert","item":{"id":id}}])), default: None }, 1, DAY + i as u64).unwrap();
    }
    // For a list, the newest inserted stay.
    assert_eq!(t.1.state_load(P, None, "history", &history).unwrap().value, json!([{"id":"2"},{"id":"3"}]));
}

#[test]
fn size_limits() {
    let t = Temp::new("size");
    let big = decl("big", Kind::State, Shape::Value);
    t.1.state_write(P, None, "big", &big, Write::Set(json!("small")), 1).unwrap();
    let w = t.1.state_write(P, None, "big", &big, Write::Set(Value::String("x".repeat(VALUE_BYTES))), 1);
    assert!(w.is_err_and(|e| e.code == "TOO_LARGE"));
    let l = t.1.state_load(P, None, "big", &big).unwrap();
    assert_eq!((l.value, l.rev), (json!("small"), 1));
    // A table (docs/data-tables.md §5) holds up to 8 MB of rows: written a patch at a time.
    let fields = json!({ "note": { "type": "string" } }).as_object().cloned();
    let rows = Decl { fields, ..decl("rows", Kind::User, Shape::Map) };
    let row = |i: usize| (format!("r{i}"), json!({ "note": "x".repeat(3000) }));
    for chunk in 0..4 {
        let patch: Map<String, Value> = (chunk * 150..(chunk + 1) * 150).map(row).collect();
        t.1.state_write(P, None, "rows", &rows, Write::Patch { patch: Value::Object(patch), default: Some(json!({})) }, 1).unwrap();
    }
    let l = t.1.state_load(P, None, "rows", &rows).unwrap();
    assert_eq!(l.value.as_object().map(Map::len), Some(600), "about 1.8 MB, past what another state may hold");
    let huge: Map<String, Value> = (0..3000).map(row).collect();
    let w = t.1.state_write(P, None, "rows", &rows, Write::Set(Value::Object(huge)), 1);
    assert!(w.is_err_and(|e| e.code == "TOO_LARGE" && e.message.contains("8 MB")));
    t.1.state_write(P, None, "rows", &rows, Write::Delete, 1).unwrap();
    // The plugin's 1 MB still counts every key, declared or not.
    t.1.set(P, "old", Value::String("x".repeat(QUOTA_BYTES - 200_000))).unwrap();
    let w = t.1.state_write(P, None, "big", &big, Write::Set(Value::String("y".repeat(250_000))), 1);
    assert!(w.is_err_and(|e| e.code == "QUOTA_EXCEEDED"));
    assert_eq!(t.file()["big"], "small");
    assert_eq!(t.file()["@meta"]["rev"]["big"], 1);
    // A delete is never refused for the quota.
    assert_eq!(t.1.state_write(P, None, "big", &big, Write::Delete, 1).unwrap().rev, 2);
}

#[test]
fn concurrent_ops_lose_nothing() {
    let t = Temp::new("threads");
    let storage = std::sync::Arc::new(t.reopen());
    // Marks, saved a moment later, so the writes do not each write the file. 8 × 250, not
    // 8 × 1000: each write still copies and measures the whole set, slow in a debug build.
    let known = decl("known", Kind::State, Shape::Set);
    let threads: Vec<_> = (0..8)
        .map(|n| {
            let (storage, known) = (storage.clone(), known.clone());
            std::thread::spawn(move || {
                for i in 0..250 {
                    let op = vec![Op::Add(vec![json!(format!("{n}-{i}"))])];
                    storage.state_write(P, None, "known", &known, Write::Ops { ops: op, default: None }, 1).unwrap();
                }
            })
        })
        .collect();
    threads.into_iter().for_each(|t| t.join().unwrap());
    let l = storage.state_load(P, None, "known", &known).unwrap();
    assert_eq!((l.value.as_array().unwrap().len(), l.rev), (2000, 2000));
    storage.flush().unwrap();
    assert_eq!(saved(&t.0, P)["known"].as_array().unwrap().len(), 2000);
}

#[test]
fn a_lab_preview_never_changes_the_users_state() {
    let t = Temp::new("labstate");
    let known = decl("known", Kind::User, Shape::Set);
    t.1.state_write(P, None, "known", &known, Write::Set(json!(["a"])), 1).unwrap();
    let before = saved(&t.0, P);
    let lab = Some("lab~glyx.test");
    // The lab starts from the user's value and revision, and its writes stay in its overlay.
    assert_eq!(t.1.state_load(P, lab, "known", &known).unwrap().rev, 1);
    let w = t.1.state_write(P, lab, "known", &known, Write::Ops { ops: vec![Op::Add(vec![json!("b")])], default: None }, 1).unwrap();
    assert_eq!((w.rev, w.value), (2, json!(["a", "b"])));
    t.1.state_write(P, lab, "@w/lab~glyx.test/page", &decl("page", Kind::State, Shape::Value), Write::Set(json!(2)), 1).unwrap();
    assert_eq!(t.1.state_load(P, lab, "known", &known).unwrap().value, json!(["a", "b"]));
    assert_eq!(t.1.state_load(P, None, "known", &known).unwrap(), Loaded { value: json!(["a"]), v: 1, rev: 1, epoch: w.epoch.clone(), held: None, stamped: Vec::new() });
    assert_eq!(saved(&t.0, P), before);
    // A delete in the lab hides the value there only; a new opening starts from the user's again.
    assert_eq!(t.1.state_write(P, lab, "known", &known, Write::Delete, 1).unwrap().rev, 3);
    assert_eq!(t.1.state_load(P, lab, "known", &known).unwrap().value, Value::Null);
    t.1.lab_clear("lab~glyx.test");
    assert_eq!(t.1.state_load(P, lab, "known", &known).unwrap().value, json!(["a"]));
    assert_eq!(saved(&t.0, P), before);
}

#[test]
fn a_lab_revision_goes_with_its_value() {
    let t = Temp::new("labrev");
    let (hidden, known) = (decl("hidden", Kind::State, Shape::Map), decl("known", Kind::User, Shape::Set));
    t.1.state_write(P, None, "known", &known, Write::Set(json!(["a"])), 1).unwrap();
    let lab = Some("lab~glyx.test");
    // The lab writes another state, then a dashboard card writes `known`.
    t.1.state_write(P, lab, "hidden", &hidden, Write::Patch { patch: json!({"x": 1}), default: None }, 1).unwrap();
    t.1.state_write(P, None, "known", &known, Write::Set(json!(["a", "b"])), 1).unwrap();
    // The lab sees the user's newer value with its own revision, so a cas on the old one fails.
    let l = t.1.state_load(P, lab, "known", &known).unwrap();
    assert_eq!((l.value, l.rev), (json!(["a", "b"]), 2));
    assert!(t.1.state_write(P, lab, "known", &known, Write::Cas(1, json!([])), 1).is_err_and(|e| e.code == "CONFLICT"));
    assert_eq!(t.1.state_write(P, lab, "known", &known, Write::Cas(2, json!(["c"])), 1).unwrap().rev, 3);
    // What the lab wrote keeps the lab's revision, and the user's store never sees it.
    assert_eq!(t.1.state_load(P, lab, "hidden", &hidden).unwrap().rev, 1);
    assert_eq!(t.1.state_load(P, None, "hidden", &hidden).unwrap().rev, 0);
    assert_eq!(t.1.state_load(P, None, "known", &known).unwrap().rev, 2);
}

#[test]
fn a_read_never_fills_the_store() {
    let t = Temp::new("readquota");
    // 3000 entries without times, in a store just under 1 MB: their times would take it over.
    let hidden: Map<String, Value> = (0..3000).map(|i| (format!("k{i:04}"), json!(1))).collect();
    let file = json!({ "old": "x".repeat(QUOTA_BYTES - 60_000), "hidden": hidden });
    std::fs::write(t.data(), serde_json::to_vec(&file).unwrap()).unwrap();
    let d = decl("hidden", Kind::State, Shape::Map);
    let l = t.1.state_load_at(P, None, "hidden", &d, 10 * DAY).unwrap();
    assert_eq!((l.value.as_object().unwrap().len(), l.rev), (3000, 0));
    // Nothing is kept, so the store stays under its quota and other keys can still be written.
    assert!(t.file().get("@at/hidden").is_none());
    t.1.set(P, "small", json!(1)).unwrap();
    assert!(t.file().get("@at/hidden").is_none());
    // A write to the state needs its times, which do not fit: refused, the store unchanged.
    let w = t.1.state_write_at(StateKey { plugin: P, lab: None, key: "hidden" }, &d, Write::Patch { patch: json!({"k0000": null}), default: None }, 1, 10 * DAY);
    assert!(w.is_err_and(|e| e.code == "QUOTA_EXCEEDED"));
    assert_eq!(t.file()["hidden"].as_object().unwrap().len(), 3000);
}

#[test]
fn a_store_past_its_quota_can_still_shrink() {
    let t = Temp::new("overquota");
    let file = json!({ "old": "x".repeat(QUOTA_BYTES), "big": "y".repeat(100_000) });
    std::fs::write(t.data(), serde_json::to_vec(&file).unwrap()).unwrap();
    let big = decl("big", Kind::State, Shape::Value);
    assert!(t.1.set(P, "new", json!(1)).is_err_and(|e| e.code == "QUOTA_EXCEEDED"));
    assert!(t.1.state_write(P, None, "big", &big, Write::Set(Value::String("y".repeat(100_001))), 1).is_err_and(|e| e.code == "QUOTA_EXCEEDED"));
    // Smaller: allowed, though the store is still past 1 MB.
    assert_eq!(t.1.state_write(P, None, "big", &big, Write::Set(json!("small")), 1).unwrap().rev, 1);
    t.1.set(P, "old", Value::String("x".repeat(QUOTA_BYTES - 10))).unwrap();
    assert_eq!(t.file()["big"], "small");
}

#[test]
fn a_write_that_cannot_be_saved_changes_nothing() {
    // The store's folder is a file, so nothing can be saved there.
    let t = Temp::new("persist");
    std::fs::write(&t.0, "not a folder").unwrap();
    let known = decl("known", Kind::User, Shape::Set);
    let w = t.1.state_write(P, None, "known", &known, Write::Ops { ops: vec![Op::Add(vec![json!("x")])], default: None }, 1);
    assert!(w.is_err_and(|e| e.code == "INTERNAL"));
    let l = t.1.state_load(P, None, "known", &known).unwrap();
    assert_eq!((l.value, l.rev), (Value::Null, 0));
    assert!(t.1.set(P, "old", json!(1)).is_err());
    assert_eq!(t.1.get(P, "old"), Value::Null);
    let _ = std::fs::remove_file(&t.0);
}

#[test]
fn a_map_never_replaces_other_data() {
    let t = Temp::new("notmap");
    std::fs::write(t.data(), r#"{"saved":["a","b"]}"#).unwrap();
    let saved = decl("saved", Kind::User, Shape::Map);
    let w = t.1.state_write(P, None, "saved", &saved, Write::Patch { patch: json!({"c": 1}), default: None }, 1);
    assert!(w.is_err_and(|e| e.code == "BAD_ARGS"));
    assert_eq!(t.1.get(P, "saved"), json!(["a", "b"]));
    assert_eq!(t.1.state_load(P, None, "saved", &saved).unwrap().rev, 0);
    // Nothing stored: the patch starts from an empty map.
    let opened = decl("opened", Kind::State, Shape::Map);
    assert_eq!(t.1.state_write(P, None, "opened", &opened, Write::Patch { patch: json!({"c": 1}), default: None }, 1).unwrap().value, json!({"c": 1}));
}

#[test]
fn set_elements_keep_their_type() {
    let t = Temp::new("setids");
    let known = decl("known", Kind::User, Shape::Set);
    let run = |list: Value| t.1.state_write(P, None, "known", &known, Write::Ops { ops: ops(Shape::Set, list), default: None }, 1).unwrap().value;
    t.1.state_write(P, None, "known", &known, Write::Set(json!(["1", 1, "1", "#1"])), 1).unwrap();
    assert_eq!(t.1.get(P, "known"), json!(["1", 1, "#1"]));
    assert_eq!(run(json!([{"op":"add","values":[1, 2, "2"]}])), json!(["1", 1, "#1", 2, "2"]));
    assert_eq!(run(json!([{"op":"remove","values":["1", 2]}])), json!([1, "#1", "2"]));
    let at = t.file()["@at/known"].as_object().unwrap().keys().cloned().collect::<Vec<_>>();
    assert_eq!(at, ["#1", "##1", "2"]);
}

fn widget_decl(name: &str, kind: Kind, shape: Shape) -> Decl {
    Decl { scope: Scope::Widget, ..decl(name, kind, shape) }
}

#[test]
fn cache_moves_out_of_data() {
    let t = Temp::new("cachemove");
    let old = json!({ "known": ["a"], "@cache/vocab-1/view": { "value": 1, "at": 5 }, "@cache/vocab-2/view": { "value": 2, "at": 6 } });
    std::fs::write(t.data(), serde_json::to_vec(&old).unwrap()).unwrap();
    // Reading any key of the plugin moves its start-up caches, once: a cache read first too.
    assert_eq!(t.1.get(P, "@cache/vocab-1/view"), json!({ "value": 1, "at": 5 }));
    assert_eq!(t.1.get(P, "known"), json!(["a"]));
    assert_eq!(t.file(), json!({ "known": ["a"] }));
    assert_eq!(t.cache(), json!({ "@cache/vocab-1/view": { "value": 1, "at": 5 }, "@cache/vocab-2/view": { "value": 2, "at": 6 } }));
    // What an older host reads is still the plugin's data, without the caches.
    assert!(t.file().get("@cache/vocab-1/view").is_none());
    let again = t.reopen();
    assert_eq!(again.get(P, "@cache/vocab-2/view"), json!({ "value": 2, "at": 6 }));
    // A kind "cache" state is in the cache file too, with its own revisions.
    let view = widget_decl("view", Kind::Cache, Shape::Value);
    assert_eq!(t.1.state_write(P, None, "@w/vocab-1/view", &view, Write::Set(json!(3)), 1).unwrap().rev, 1);
    assert_eq!(t.cache()["@w/vocab-1/view"], 3);
    assert!(t.file().get("@w/vocab-1/view").is_none());
    assert_eq!(t.1.state_load(P, None, "@w/vocab-1/view", &view).unwrap().value, json!(3));
}

#[test]
fn quota_per_kind() {
    let t = Temp::new("quotakind");
    let entry = |i: u64| json!({ "value": "x".repeat(400_000), "at": i });
    // Eleven entries of 400 KB: past 4 MB the oldest go, and no write fails.
    for i in 0..11 {
        t.1.set(P, &format!("@cache/w-{i}/big"), entry(i)).unwrap();
    }
    let cache = t.cache();
    let size = serde_json::to_vec(&cache).unwrap().len();
    assert!(size <= CACHE_BYTES, "{size}");
    assert!(cache.get("@cache/w-0/big").is_none() && cache.get("@cache/w-10/big").is_some());
    // One entry over 512 KB is refused.
    assert!(t.1.set(P, "@cache/w-1/huge", json!("x".repeat(CACHE_ITEM_BYTES + 1))).is_err_and(|e| e.code == "TOO_LARGE"));
    // A full cache leaves the 1 MB of user data and marks alone, and the other way round.
    let known = decl("known", Kind::User, Shape::Value);
    t.1.state_write(P, None, "known", &known, Write::Set(json!("y".repeat(200_000))), 1).unwrap();
    t.1.set(P, "old", Value::String("z".repeat(QUOTA_BYTES - 210_000))).unwrap();
    let w = t.1.state_write(P, None, "known", &known, Write::Set(json!("y".repeat(250_000))), 1);
    assert!(w.is_err_and(|e| e.code == "QUOTA_EXCEEDED"));
    t.1.set(P, "@cache/w-11/big", entry(11)).unwrap();
    let view = decl("view", Kind::Cache, Shape::Value);
    t.1.state_write(P, None, "view", &view, Write::Set(json!("v".repeat(200_000))), 1).unwrap();
}

#[test]
fn batched_writes_reach_the_disk() {
    let t = Temp::new("batch");
    let seen = decl("seen", Kind::State, Shape::Value);
    let known = decl("known", Kind::User, Shape::Set);
    // A mark is in memory at once, on disk later.
    t.1.state_write(P, None, "seen", &seen, Write::Set(json!(1)), 1).unwrap();
    assert_eq!(t.1.state_load(P, None, "seen", &seen).unwrap().value, json!(1));
    assert!(!t.0.join("data").join(P).exists());
    // What the user made is saved at once, and the marks with it.
    t.1.state_write(P, None, "known", &known, Write::Set(json!(["a"])), 1).unwrap();
    let on_disk = saved(&t.0, P);
    assert_eq!((&on_disk["known"], &on_disk["seen"]), (&json!(["a"]), &json!(1)));
    // The saving thread writes what comes later, a moment after the last write.
    let storage = Arc::new(t.reopen());
    storage.start();
    for i in 2..5 {
        storage.state_write(P, None, "seen", &seen, Write::Set(json!(i)), 1).unwrap();
    }
    let read = || saved(&t.0, P)["seen"].clone();
    assert_eq!(read(), json!(1));
    let start = Instant::now();
    while read() != json!(4) && start.elapsed() < Duration::from_secs(5) {
        std::thread::sleep(Duration::from_millis(50));
    }
    assert_eq!(read(), json!(4));
    assert!(storage.failed().is_none());
}

#[test]
fn trash_and_restore() {
    let t = Temp::new("trash");
    let items = widget_decl("items", Kind::User, Shape::List);
    let page = widget_decl("page", Kind::State, Shape::Value);
    let ops = |id: &str| Write::Ops { ops: vec![Op::Insert { item: json!({ "id": id }), at: At::End }], default: None };
    t.1.state_write(P, None, "@w/todo-1/items", &items, ops("a"), 1).unwrap();
    t.1.state_write(P, None, "@w/todo-1/items", &items, ops("b"), 1).unwrap();
    t.1.state_write(P, None, "@w/todo-1/page", &page, Write::Set(json!(2)), 1).unwrap();
    t.1.state_write(P, None, "@w/todo-10/page", &page, Write::Set(json!(9)), 1).unwrap();
    t.1.set(P, "@cache/todo-1/view", json!({ "value": 1, "at": 1 })).unwrap();
    // Its own source entries go with its cache; shared ones and another widget's stay.
    for k in ["@src/main/k1~todo-1", "@src/main/k1~todo-1/https://a.example/x~y", "@src/main/k1~todo-10", "@src/main/k1", "@src/main/k1/todo-1"] {
        t.1.source_set(P, k, json!({ "data": 1 }), None).unwrap();
    }
    let widget = json!({ "plugin": P, "title": "Home" });
    t.1.trash_widget(P, "todo-1", &widget, 1).unwrap();
    let cache = t.cache();
    assert!(cache.get("@src/main/k1~todo-1").is_none() && cache.get("@src/main/k1~todo-1/https://a.example/x~y").is_none());
    assert!(["@src/main/k1~todo-10", "@src/main/k1", "@src/main/k1/todo-1"].iter().all(|k| cache.get(*k).is_some()));
    // Gone from the data file, revisions included; another widget's keys stay.
    let file = t.file();
    assert!(file.get("@w/todo-1/items").is_none() && file.get("@at/@w/todo-1/items").is_none());
    assert!(file["@meta"]["rev"].get("@w/todo-1/items").is_none());
    assert_eq!(file["@w/todo-10/page"], 9);
    assert!(t.cache().get("@cache/todo-1/view").is_none());
    let trashed = t.1.trash();
    assert_eq!((trashed[0].id.as_str(), trashed[0].page, &trashed[0].widget), ("todo-1", 1, &widget));
    // Put back: every key, item time and version, each revision one higher.
    assert!(t.1.restore_widget(P, "todo-1", "todo-1").unwrap());
    let l = t.1.state_load(P, None, "@w/todo-1/items", &items).unwrap();
    assert_eq!((l.value, l.rev), (json!([{ "id": "a" }, { "id": "b" }]), 3));
    assert_eq!(t.file()["@at/@w/todo-1/items"].as_object().unwrap().len(), 2);
    assert_eq!(t.1.state_load(P, None, "@w/todo-1/page", &page).unwrap().rev, 2);
    assert!(t.1.trash().is_empty());
    assert!(!t.0.join("data").join("trash").join(format!("{P}.json")).exists());
    // Nothing in the trash: nothing to put back.
    assert!(!t.1.restore_widget(P, "todo-1", "todo-1").unwrap());
    // Under another id, when its own was taken meanwhile.
    t.1.trash_widget(P, "todo-1", &widget, 0).unwrap();
    assert!(t.1.restore_widget(P, "todo-1", "todo-3").unwrap());
    assert_eq!(t.1.state_load(P, None, "@w/todo-3/items", &items).unwrap().value, json!([{ "id": "a" }, { "id": "b" }]));
    assert!(t.file().get("@w/todo-1/items").is_none());
    // After 7 days the trash lets it go.
    t.1.trash_widget_at(P, "todo-3", &widget, 0, now_ms() - TRASH_MS - 1).unwrap();
    assert!(t.reopen().trash().is_empty());
    // Also in a Glyx that kept the file open the whole time: listed no more, nothing to restore.
    assert!(t.1.trash().is_empty());
    assert!(!t.1.restore_widget(P, "todo-3", "todo-3").unwrap());
    t.1.flush().unwrap();
    assert!(!t.0.join("data").join("trash").join(format!("{P}.json")).exists());
    let rev = |s: &Storage| s.state_load(P, None, "@w/todo-3/items", &items).unwrap();
    assert_eq!(rev(&t.reopen()).value, Value::Null);
}

#[test]
fn a_full_trash_keeps_what_the_user_made_for_its_7_days() {
    let t = Temp::new("trashfull");
    let items = widget_decl("items", Kind::User, Shape::Value);
    let page = widget_decl("page", Kind::State, Shape::Value);
    t.1.declare(HashMap::from([(P.to_string(), vec![items.clone(), page.clone()])]));
    let big = || Write::Set(json!("x".repeat(400 * 1024)));
    // A page of three widgets, each with 400 KB of its own: 1.2 MB in the trash.
    for id in ["todo-1", "todo-2", "todo-3"] {
        t.1.state_write(P, None, &format!("@w/{id}/items"), &items, big(), 1).unwrap();
        t.1.trash_widget(P, id, &json!({ "plugin": P }), 0).unwrap();
    }
    assert_eq!(t.reopen().trash().len(), 3);
    for id in ["todo-1", "todo-2", "todo-3"] {
        assert!(t.1.restore_widget(P, id, id).unwrap(), "{id}");
        assert_eq!(t.1.state_load(P, None, &format!("@w/{id}/items"), &items).unwrap().value.as_str().map(str::len), Some(400 * 1024));
    }
    // What only marks a widget's place still goes, the oldest first.
    for id in ["clock-1", "clock-2", "clock-3"] {
        t.1.state_write(P, None, &format!("@w/{id}/page"), &page, big(), 1).unwrap();
        t.1.trash_widget(P, id, &json!({ "plugin": P }), 0).unwrap();
    }
    let mut left: Vec<String> = t.1.trash().into_iter().map(|w| w.id).collect();
    left.sort();
    assert_eq!(left, ["clock-2", "clock-3"]);
}

#[test]
fn a_trash_that_cannot_be_saved_keeps_the_data() {
    let t = Temp::new("trashfail");
    let items = widget_decl("items", Kind::User, Shape::List);
    t.1.state_write(P, None, "@w/todo-1/items", &items, Write::Set(json!([{ "id": "a" }])), 1).unwrap();
    // The trash folder is a file, so nothing can be saved there.
    std::fs::write(t.0.join("data").join("trash"), "not a folder").unwrap();
    assert!(t.1.trash_widget(P, "todo-1", &json!({}), 0).is_err());
    assert_eq!(t.1.state_load(P, None, "@w/todo-1/items", &items).unwrap().value, json!([{ "id": "a" }]));
    assert_eq!(t.file()["@meta"]["rev"]["@w/todo-1/items"], 1);
}

#[test]
fn state_keys_say_what_is_used() {
    let t = Temp::new("seen");
    let todo = Decl { key: Some("todo:*".into()), ..decl("items", Kind::User, Shape::List) };
    t.1.seen_at(P, "todo-1", &[(&todo, "todo:Work".into())], 1000);
    t.1.seen_at(P, "todo-2", &[(&todo, "todo:Work".into())], 1000);
    assert_eq!(t.file()["@meta"]["seen"], json!({ "todo:Work": { "todo-1": 1000, "todo-2": 1000 } }));
    // Another list for one widget: it no longer uses the first.
    t.1.seen_at(P, "todo-1", &[(&todo, "todo:Home".into())], 2000);
    assert_eq!(t.file()["@meta"]["seen"], json!({ "todo:Work": { "todo-2": 1000 }, "todo:Home": { "todo-1": 2000 } }));
    // The same again within the hour is not written again; removing the widget forgets it.
    t.1.seen_at(P, "todo-2", &[(&todo, "todo:Work".into())], 5000);
    assert_eq!(t.file()["@meta"]["seen"]["todo:Work"]["todo-2"], 1000);
    t.1.trash_widget(P, "todo-2", &json!({}), 0).unwrap();
    assert_eq!(t.file()["@meta"]["seen"], json!({ "todo:Home": { "todo-1": 2000 } }));
}

#[test]
fn clean_keeps_revisions() {
    let t = Temp::new("clean");
    let known = decl("known", Kind::User, Shape::Set);
    let hidden = decl("hidden", Kind::State, Shape::Map);
    let at = widget_decl("at", Kind::State, Shape::Value);
    let mine = widget_decl("mine", Kind::User, Shape::Value);
    let decls = [known.clone(), hidden.clone(), at.clone(), mine.clone()];
    t.1.state_write(P, None, "known", &known, Write::Set(json!(["a"])), 1).unwrap();
    t.1.state_write(P, None, "hidden", &hidden, Write::Patch { patch: json!({ "x": 1 }), default: None }, 1).unwrap();
    t.1.state_write(P, None, "@w/w-1/at", &at, Write::Set(json!("x")), 1).unwrap();
    t.1.state_write(P, None, "@w/w-1/mine", &mine, Write::Set(json!("keep")), 1).unwrap();
    t.1.set(P, "@w/w-1/old", json!(1)).unwrap();
    t.1.set(P, "@cache/w-1/view", json!({ "value": 1, "at": 1 })).unwrap();
    t.1.set(P, "loose", json!(1)).unwrap();
    // Marks: the shared states of kind "state" only, with a higher revision.
    let gone = t.1.clean(P, Clean::Marks(&decls)).unwrap();
    assert_eq!(gone.iter().map(|(k, w)| (k.as_str(), w.rev)).collect::<Vec<_>>(), [("hidden", 2)]);
    assert!(t.file().get("hidden").is_none() && t.file().get("@at/hidden").is_none());
    // Reset a widget: its state and its cache; its user data and its undeclared keys stay.
    let gone = t.1.clean(P, Clean::Widget("w-1", &decls)).unwrap();
    assert_eq!(gone.iter().map(|(k, w)| (k.as_str(), w.rev)).collect::<Vec<_>>(), [("@w/w-1/at", 2)]);
    let file = t.file();
    assert!(file.get("@w/w-1/at").is_none());
    assert_eq!((&file["@w/w-1/mine"], &file["@w/w-1/old"]), (&json!("keep"), &json!(1)));
    assert!(t.cache().get("@cache/w-1/view").is_none());
    // One key, user data or not.
    assert_eq!(t.1.clean(P, Clean::Key("known", &decls)).unwrap()[0].1.rev, 2);
    assert!(t.1.clean(P, Clean::Key("loose", &decls)).unwrap().is_empty());
    assert!(t.file().get("loose").is_none() && t.file().get("known").is_none());
    assert_eq!(t.1.state_load(P, None, "known", &known).unwrap().rev, 2);
}

fn inc(value: Value, at: Value, v: u32) -> Incoming {
    Incoming { value, at: at.as_object().cloned().unwrap_or_default(), v, gone: None, pos: None }
}

#[test]
fn merge_rules_per_shape() {
    let t = Temp::new("mergeshape");
    let opts = MergeOpts::default();
    let merged = |out: CallResult<(Outcome, Option<Written>)>| match out.unwrap() {
        (Outcome::Merged(c), _) => c,
        (o, _) => panic!("{o:?}"),
    };
    // A set: the union, this computer's order first.
    let known = decl("known", Kind::User, Shape::Set);
    t.1.state_write(P, None, "known", &known, Write::Set(json!(["a", "b"])), 1).unwrap();
    let c = merged(t.1.merge_entry(P, "known", &known, &inc(json!(["b", "c"]), json!({}), 1), opts));
    assert_eq!((c.added, c.updated), (1, 0));
    assert_eq!(t.1.get(P, "known"), json!(["a", "b", "c"]));
    // A map: by entry, the one written later winning; one this computer lacks comes in.
    let saved = decl("saved", Kind::User, Shape::Map);
    t.1.state_write_at(StateKey { plugin: P, lab: None, key: "saved" }, &saved, Write::Set(json!({ "x": 1 })), 1, 10).unwrap();
    t.1.state_write_at(StateKey { plugin: P, lab: None, key: "saved" }, &saved, Write::Patch { patch: json!({ "y": 1 }), default: None }, 1, 50).unwrap();
    let c = merged(t.1.merge_entry(P, "saved", &saved, &inc(json!({ "x": 2, "y": 2, "z": 3 }), json!({ "x": 20, "y": 40 }), 1), opts));
    assert_eq!((c.added, c.updated), (1, 1));
    assert_eq!(t.1.get(P, "saved"), json!({ "x": 2, "y": 1, "z": 3 }));
    // With keepMax the larger field wins, whatever the times.
    let seen = Decl { keep_max: Some("date".into()), ..decl("seen", Kind::State, Shape::Map) };
    t.1.state_write(P, None, "seen", &seen, Write::Set(json!({ "r": { "tag": "v2", "date": 9 } })), 1).unwrap();
    let c = merged(t.1.merge_entry(P, "seen", &seen, &inc(json!({ "r": { "tag": "v1", "date": 5 } }), json!({ "r": u64::MAX }), 1), opts));
    assert_eq!(c, Counts::default());
    merged(t.1.merge_entry(P, "seen", &seen, &inc(json!({ "r": { "tag": "v3", "date": 12 } }), json!({}), 1), opts));
    assert_eq!(t.1.get(P, "seen")["r"]["tag"], "v3");
    // A list: by id, the later item winning; one only the file has goes beside its neighbours.
    let items = decl("items", Kind::User, Shape::List);
    t.1.state_write_at(StateKey { plugin: P, lab: None, key: "items" }, &items, Write::Set(json!([{ "id": "a" }, { "id": "b" }, { "id": "c" }])), 1, 100).unwrap();
    let theirs = json!([{ "id": "z" }, { "id": "a", "text": "old" }, { "id": "x" }, { "id": "c", "done": true }, { "id": "y" }]);
    let c = merged(t.1.merge_entry(P, "items", &items, &inc(theirs, json!({ "a": 1, "c": 500 }), 1), opts));
    assert_eq!((c.added, c.updated), (3, 1));
    let ids: Vec<Value> = t.1.get(P, "items").as_array().unwrap().iter().map(|i| i["id"].clone()).collect();
    assert_eq!(ids, [json!("z"), json!("a"), json!("x"), json!("b"), json!("c"), json!("y")]);
    assert_eq!(t.1.get(P, "items")[1], json!({ "id": "a" }), "an older item stays as it is here");
    assert_eq!(t.1.get(P, "items")[4], json!({ "id": "c", "done": true }));
    // Nothing is ever taken out: an item this computer deleted comes back, one it has stays.
    assert_eq!(t.file()["@at/items"].as_object().unwrap().len(), 6);
    // A value stays this computer's unless the user took the file's.
    let place = decl("place", Kind::User, Shape::Value);
    t.1.state_write(P, None, "place", &place, Write::Set(json!("mine")), 1).unwrap();
    let c = merged(t.1.merge_entry(P, "place", &place, &inc(json!("theirs"), json!({}), 1), opts));
    assert_eq!((c.conflicts, t.1.get(P, "place")), (1, json!("mine")));
    let c = merged(t.1.merge_entry(P, "place", &place, &inc(json!("theirs"), json!({}), 1), MergeOpts { take: true, ..opts }));
    assert_eq!((c.updated, t.1.get(P, "place")), (1, json!("theirs")));
    // Each write raises the revision; a dry run writes nothing.
    let rev = t.1.state_load(P, None, "known", &known).unwrap().rev;
    let c = merged(t.1.merge_entry(P, "known", &known, &inc(json!(["q"]), json!({}), 1), MergeOpts { dry: true, ..opts }));
    assert_eq!(c.added, 1);
    assert_eq!(t.1.state_load(P, None, "known", &known).unwrap().rev, rev);
    assert_eq!(t.1.get(P, "known"), json!(["a", "b", "c"]));
    // A key this computer lacks takes the value as it is, with its times.
    let fresh = decl("fresh", Kind::User, Shape::Set);
    let c = merged(t.1.merge_entry(P, "fresh", &fresh, &inc(json!(["p", "q"]), json!({ "p": 7 }), 1), opts));
    assert_eq!(c.added, 2);
    assert_eq!(t.file()["@at/fresh"]["p"], 7);
}

#[test]
fn a_long_list_merges_in_order() {
    let list = decl("items", Kind::User, Shape::List);
    let item = |id: usize| json!({ "id": format!("i{id}") });
    // Here every other item; there all of them, so half come in, each beside its neighbours.
    let n = 4_000;
    let mine = Value::Array((0..n).filter(|i| i % 2 == 0).map(item).collect());
    let theirs = Value::Array((0..n).map(item).collect());
    let (out, at, c) = merge_value(&list, &mine, &Map::new(), &theirs, &Map::new(), false, 5);
    assert_eq!((c.added, c.updated), (n / 2, 0));
    assert_eq!(out, theirs);
    assert_eq!(at.len(), n / 2);
    // One only there before the first item both have goes before it; a repeated id once.
    let mine = json!([{ "id": "b" }, { "id": "c" }]);
    let theirs = json!([{ "id": "a" }, { "id": "b" }, { "id": "x" }, { "id": "b" }, { "id": "y" }, { "id": "x" }]);
    let (out, _, c) = merge_value(&list, &mine, &Map::new(), &theirs, &Map::new(), false, 5);
    assert_eq!(c.added, 3);
    assert_eq!(out, json!([{ "id": "a" }, { "id": "b" }, { "id": "y" }, { "id": "x" }, { "id": "c" }]));
}

#[test]
fn a_key_written_the_old_way_is_measured_by_itself() {
    let t = Temp::new("oldsizes");
    t.1.set(P, "big", json!("x".repeat(QUOTA_BYTES - 1024))).unwrap();
    t.1.set(P, "small", json!(1)).unwrap();
    let sizes = || {
        let slot = t.1.slot(P);
        let mut files = slot.lock().unwrap();
        let f = files.open.get_mut(&(Doc::Data, P.to_string())).unwrap();
        (f.sizes.as_ref().map(|s| s.total), f.measure().total)
    };
    // Kept from write to write, not measured again from the whole store.
    let (kept, measured) = sizes();
    assert_eq!(kept, Some(measured));
    // Still held to the quota, and right after a refusal and a delete.
    assert!(t.1.set(P, "more", json!("x".repeat(2048))).is_err_and(|e| e.code == "QUOTA_EXCEEDED"));
    assert_eq!(sizes().0, Some(sizes().1));
    t.1.delete(P, "big").unwrap();
    assert_eq!(sizes().0, Some(sizes().1));
    t.1.set(P, "more", json!("x".repeat(2048))).unwrap();
    assert_eq!(sizes().0, Some(sizes().1));
}

#[test]
fn an_edited_list_item_travels() {
    let t = Temp::new("mergeedit");
    let (here, there) = (decl("here", Kind::User, Shape::List), decl("there", Kind::User, Shape::List));
    let task = || Write::Set(json!([{ "id": "t1", "text": "Buy milk", "done": false }, { "id": "t2" }]));
    // Both computers hold t1 from the same moment; one ticks it off later.
    t.1.state_write_at(StateKey { plugin: P, lab: None, key: "here" }, &here, task(), 1, 1000).unwrap();
    t.1.state_write_at(StateKey { plugin: P, lab: None, key: "there" }, &there, task(), 1, 1000).unwrap();
    let tick = Write::Ops { ops: vec![Op::Update { id: "t1".into(), patch: json!({ "done": true }).as_object().unwrap().clone() }], default: None };
    t.1.state_write_at(StateKey { plugin: P, lab: None, key: "here" }, &here, tick, 1, 2000).unwrap();
    assert_eq!((&t.file()["@at/here"]["t1"], &t.file()["@at/here"]["t2"]), (&json!(2000), &json!(1000)), "an item is as new as its content");
    // Moving one changes no time.
    let to_top = Write::Ops { ops: vec![Op::Move { id: "t2".into(), to: At::Start }], default: None };
    t.1.state_write_at(StateKey { plugin: P, lab: None, key: "here" }, &here, to_top, 1, 3000).unwrap();
    assert_eq!(t.file()["@at/here"]["t2"], 1000);
    // The other computer imports it: the edit wins over its older copy.
    let file = t.file();
    let out = t.1.merge_entry(P, "there", &there, &inc(file["here"].clone(), file["@at/here"].clone(), 1), MergeOpts::default()).unwrap();
    assert_eq!(out.0, Outcome::Merged(Counts { updated: 1, ..Counts::default() }));
    assert_eq!(t.1.get(P, "there")[0]["done"], true);
}

#[test]
fn an_upgrade_keeps_item_times() {
    let t = Temp::new("upgrade");
    let todo = Decl { version: 2, ..decl("todo", Kind::User, Shape::List) };
    // An import wrote it at version 1, with the times the other computer gave its items.
    let opts = MergeOpts { newest: Some(2), ..MergeOpts::default() };
    t.1.merge_entry(P, "todo", &todo, &inc(json!([{ "id": "x", "t": "a" }, { "id": "y" }]), json!({ "x": 100, "y": 200 }), 1), opts).unwrap();
    // A page migrates it: every item reshaped, one added. The reshaped ones keep their times.
    let rev = t.1.state_load(P, None, "todo", &todo).unwrap().rev;
    let up = json!([{ "id": "x", "t": "a", "n": 1 }, { "id": "y", "n": 1 }, { "id": "z" }]);
    assert_eq!(t.1.state_write(P, None, "todo", &todo, Write::Upgrade(rev, up), 2).unwrap().v, 2);
    let at = t.file()["@at/todo"].clone();
    assert_eq!((&at["x"], &at["y"]), (&json!(100), &json!(200)));
    assert!(at["z"].as_u64().is_some_and(|t| t > 200));
    // At the version it is at already, it is an edit like a cas: what changed is new.
    let rev = t.1.state_load(P, None, "todo", &todo).unwrap().rev;
    let edit = json!([{ "id": "x", "t": "b", "n": 1 }, { "id": "y", "n": 1 }, { "id": "z" }]);
    t.1.state_write(P, None, "todo", &todo, Write::Upgrade(rev, edit), 2).unwrap();
    let at = t.file()["@at/todo"].clone();
    assert!(at["x"].as_u64().is_some_and(|t| t > 200) && at["y"] == 200);
    // A stale revision is refused, as a cas is.
    let err = t.1.state_write(P, None, "todo", &todo, Write::Upgrade(rev, json!([])), 2).unwrap_err();
    assert_eq!(err.code, "CONFLICT");
}

#[test]
fn an_item_without_a_time_counts_as_old() {
    let t = Temp::new("mergeold");
    let todo = decl("todo", Kind::User, Shape::List);
    // A list no page has read since it was written: its items have no times yet.
    std::fs::write(t.data(), serde_json::to_vec(&json!({ "todo:Archive": [{ "id": "a", "text": "old" }, { "id": "b" }] })).unwrap()).unwrap();
    let theirs = json!([{ "id": "a", "text": "new", "done": true }, { "id": "b" }, { "id": "c" }]);
    let (o, _) = t.1.merge_entry(P, "todo:Archive", &todo, &inc(theirs, json!({ "a": 1000, "b": 1000, "c": 1000 }), 1), MergeOpts::default()).unwrap();
    // The edit from the other computer wins; a time made up here would have beaten it.
    assert_eq!(o, Outcome::Merged(Counts { added: 1, updated: 1, ..Counts::default() }));
    assert_eq!(t.1.get(P, "todo:Archive")[0], json!({ "id": "a", "text": "new", "done": true }));
    let at = t.file()["@at/todo:Archive"].clone();
    assert_eq!((&at["a"], &at["c"]), (&json!(1000), &json!(1000)), "items that came in keep their times");
    assert!(at["b"].as_u64().is_some_and(|t| t > 1000), "one that stays is stamped for maxAge, as a read stamps it");
}

#[test]
fn written_says_its_data_version() {
    let t = Temp::new("mergev");
    let known = Decl { version: 2, ..decl("known", Kind::User, Shape::Set) };
    // A key this computer lacks takes an older value as it is: what the pages are told says
    // its version, so a page migrates it before showing it.
    let (_, w) = t.1.merge_entry(P, "known:vi", &known, &inc(json!(["x"]), json!({}), 1), MergeOpts { newest: Some(2), ..MergeOpts::default() }).unwrap();
    assert_eq!(w.map(|w| (w.v, w.value)), Some((1, json!(["x"]))));
    // Merged into one at the page's version, it is at that version.
    t.1.state_write(P, None, "known:en", &known, Write::Set(json!(["a"])), 2).unwrap();
    let (_, w) = t.1.merge_entry(P, "known:en", &known, &inc(json!(["b"]), json!({}), 2), MergeOpts::default()).unwrap();
    assert_eq!(w.map(|w| w.v), Some(2));
    assert_eq!(t.1.state_write(P, None, "known:en", &known, Write::Set(json!(["c"])), 2).unwrap().v, 2);
}

#[test]
fn a_held_value_keeps_to_the_limits() {
    let t = Temp::new("heldcap");
    let items = Decl { version: 2, max: Some(3), ..decl("items", Kind::User, Shape::List) };
    t.1.state_write(P, None, "todo", &items, Write::Set(json!([{ "id": "a" }])), 2).unwrap();
    let list = |n: usize| json!((0..n).map(|i| json!({ "id": format!("i{i}") })).collect::<Vec<_>>());
    let opts = MergeOpts { newest: Some(2), ..MergeOpts::default() };
    // More items than `max` could never merge: refused, and nothing waits.
    let err = t.1.merge_entry(P, "todo", &items, &inc(list(4), json!({}), 1), opts).unwrap_err();
    assert_eq!(err.code, "QUOTA_EXCEEDED");
    assert!(t.file().get("@import/todo").is_none());
    // Within it, it waits; a second import that would take it past `max` is refused, and
    // what waited stays as it was.
    t.1.merge_entry(P, "todo", &items, &inc(list(2), json!({}), 1), opts).unwrap();
    let more = json!([{ "id": "x" }, { "id": "y" }]);
    assert_eq!(t.1.merge_entry(P, "todo", &items, &inc(more, json!({}), 1), opts).unwrap_err().code, "QUOTA_EXCEEDED");
    assert_eq!(t.file()["@import/todo"]["value"], list(2));
    // Past 256 KB: refused too.
    let big = decl("big", Kind::User, Shape::Value);
    t.1.state_write(P, None, "big", &Decl { version: 2, ..big.clone() }, Write::Set(json!("x")), 2).unwrap();
    let err = t.1.merge_entry(P, "big", &big, &inc(json!("y".repeat(VALUE_BYTES)), json!({}), 1), MergeOpts::default());
    assert!(err.is_err_and(|e| e.code == "TOO_LARGE"));
    // Settings drops what waits and keeps the key.
    t.1.clean(P, Clean::Held("todo")).unwrap();
    assert!(t.file().get("@import/todo").is_none());
    assert_eq!(t.1.get(P, "todo"), json!([{ "id": "a" }]));
}

#[test]
fn a_preview_counts_the_quota() {
    let t = Temp::new("dryquota");
    let words = decl("words", Kind::User, Shape::Value);
    // Each value as large as one may be, and all of them 25 KB short of the quota.
    let fill = "w".repeat(VALUE_BYTES - 1600);
    for k in 0..QUOTA_BYTES / VALUE_BYTES {
        t.1.state_write(P, None, &format!("k{k}"), &words, Write::Set(json!(fill)), 1).unwrap();
    }
    let dry = MergeOpts { dry: true, ..MergeOpts::default() };
    let small = inc(json!("x".repeat(10 * 1024)), json!({}), 1);
    // One more key fits; what the entries before it in the same import add counts too.
    let (_, _, grown) = t.1.merge_dry(P, "f", &words, &small, dry, 0).unwrap();
    assert!(grown > 10 * 1024);
    assert!(t.1.merge_dry(P, "f", &words, &small, dry, 20 * 1024).is_err_and(|e| e.code == "QUOTA_EXCEEDED"));
    // As the import itself would refuse it.
    let big = inc(json!("y".repeat(30 * 1024)), json!({}), 1);
    assert!(t.1.merge_entry(P, "f", &words, &big, dry).is_err_and(|e| e.code == "QUOTA_EXCEEDED"));
    assert!(t.1.merge_entry(P, "f", &words, &big, MergeOpts::default()).is_err_and(|e| e.code == "QUOTA_EXCEEDED"));
    assert!(t.1.get(P, "f").is_null());
}

#[test]
fn version_mismatch_waits_for_its_page() {
    let t = Temp::new("held");
    let known = Decl { version: 2, ..decl("known", Kind::User, Shape::Set) };
    t.1.state_write(P, None, "known:en", &known, Write::Set(json!(["a"])), 2).unwrap();
    // Written at version 1, the key here at 2: it waits under @import/ for the page.
    let (o, w) = t.1.merge_entry(P, "known:en", &known, &inc(json!(["b"]), json!({ "b": 5 }), 1), MergeOpts { newest: Some(2), ..MergeOpts::default() }).unwrap();
    assert_eq!((o, w), (Outcome::Held, None));
    assert_eq!(t.1.get(P, "known:en"), json!(["a"]));
    let l = t.1.state_load(P, None, "known:en", &known).unwrap();
    assert_eq!(l.held.as_ref().map(|h| (h["v"].clone(), h["value"].clone())), Some((json!(1), json!(["b"]))));
    // A second import of that version joins what waits, never replaces it; another version
    // waits beside it.
    let held = |t: &Temp, v: u64| crate::svc::storage::held_entries(t.file().get("@import/known:en")).into_iter().find(|e| e["v"] == v).map(|e| e["value"].clone());
    t.1.merge_entry(P, "known:en", &known, &inc(json!(["b", "d"]), json!({}), 1), MergeOpts { newest: Some(2), ..MergeOpts::default() }).unwrap();
    assert_eq!(held(&t, 1), Some(json!(["b", "d"])));
    assert_eq!(t.1.state_load(P, None, "known:en", &known).unwrap().held.unwrap()["value"], json!(["b", "d"]));
    // The page migrated it and merges it: the holding key goes in the same write.
    let w = t.1.merge_held(StateKey { plugin: P, lab: None, key: "known:en" }, &known, json!(["b", "d"]), 2, Some(1), false).unwrap().unwrap();
    assert_eq!((w.value, w.rev), (json!(["a", "b", "d"]), 2));
    assert!(t.file().get("@import/known:en").is_none());
    assert_eq!(t.file()["@at/known:en"]["b"], 5, "its item time came along");
    assert!(t.1.merge_held(StateKey { plugin: P, lab: None, key: "known:en" }, &known, json!(["c"]), 2, Some(1), false).unwrap().is_none(), "only once");
    // Held at two versions: each waits, and goes on its own.
    let three = Decl { version: 3, ..known.clone() };
    t.1.state_write(P, None, "known:fr", &three, Write::Set(json!(["a"])), 3).unwrap();
    for v in [1, 2] {
        t.1.merge_entry(P, "known:fr", &three, &inc(json!([format!("v{v}")]), json!({}), v), MergeOpts { newest: Some(3), ..MergeOpts::default() }).unwrap();
    }
    assert!(t.file()["@import/known:fr"].as_array().is_some_and(|a| a.len() == 2));
    t.1.merge_held(StateKey { plugin: P, lab: None, key: "known:fr" }, &three, json!(["v2"]), 3, Some(2), false).unwrap().unwrap();
    assert_eq!(t.file()["@import/known:fr"]["v"], 1);
    // A page of an older version than the one that stored the key (a plugin downgraded) may
    // not merge into it: refused, and what waits stays.
    let err = t.1.merge_held(StateKey { plugin: P, lab: None, key: "known:fr" }, &known, json!(["v1"]), 2, Some(1), false).unwrap_err();
    assert_eq!(err.code, "STALE_CODE");
    assert_eq!(t.file()["@import/known:fr"]["v"], 1);
    assert_eq!(t.1.get(P, "known:fr"), json!(["a", "v2"]));
    // Deleting the row in Settings takes what waits for it too.
    t.1.clean(P, Clean::Key("known:fr", std::slice::from_ref(&three))).unwrap();
    assert!(t.file().get("@import/known:fr").is_none() && t.file().get("known:fr").is_none());
    // Written by a later version than the plugin installed: refused.
    let (o, _) = t.1.merge_entry(P, "known:en", &known, &inc(json!(["z"]), json!({}), 3), MergeOpts { newest: Some(2), ..MergeOpts::default() }).unwrap();
    assert_eq!(o, Outcome::TooNew);
    // A key this computer lacks takes an old version as it is; the page migrates it as any old value.
    t.1.merge_entry(P, "known:vi", &known, &inc(json!(["x"]), json!({}), 1), MergeOpts { newest: Some(2), ..MergeOpts::default() }).unwrap();
    assert_eq!(t.1.state_load(P, None, "known:vi", &known).unwrap().v, 1);
    // A widget's held value goes to the trash with it and comes back under its new id.
    let page = Decl { version: 2, ..widget_decl("page", Kind::User, Shape::Value) };
    t.1.state_write(P, None, "@w/w-1/page", &page, Write::Set(json!(2)), 2).unwrap();
    t.1.merge_entry(P, "@w/w-1/page", &page, &inc(json!(1), json!({}), 1), MergeOpts::default()).unwrap();
    t.1.trash_widget(P, "w-1", &json!({}), 0).unwrap();
    assert!(t.file().get("@import/@w/w-1/page").is_none());
    t.1.restore_widget(P, "w-1", "w-2").unwrap();
    assert!(t.file().get("@import/@w/w-2/page").is_some());
}

#[test]
fn formerly_copies_to_each() {
    let t = Temp::new("formerly");
    let old = "glyx.ai-usage";
    std::fs::create_dir_all(t.0.join("data")).unwrap();
    let file = json!({
        "alerts": { "5h": 80 }, "@at/alerts": { "5h": 3 }, "@w/ai-1/x": 1, "@cache/ai-1/last": 1, "theme": "dark",
        "@meta": { "rev": { "alerts": 7 }, "v": { "alerts": 1 } }
    });
    std::fs::write(t.0.join("data").join(format!("{old}.json")), serde_json::to_vec(&file).unwrap()).unwrap();
    let alerts = decl("alerts", Kind::User, Shape::Map);
    let claimants = ["glyx.claude-usage".to_string(), "glyx.chatgpt-usage".to_string()];
    let took = |n: usize| Some(Adopted { copied: n, left: Vec::new() });
    // Claude takes the key it declares, and nothing of the old widgets or caches.
    assert_eq!(t.1.adopt("glyx.claude-usage", old, std::slice::from_ref(&alerts), &claimants).unwrap(), took(1));
    let read = |p: &str| -> Value { t.1.flush().unwrap(); saved(&t.0, p) };
    let claude = read("glyx.claude-usage");
    assert_eq!((&claude["alerts"], &claude["@at/alerts"], &claude["@meta"]["rev"]["alerts"]), (&json!({ "5h": 80 }), &json!({ "5h": 3 }), &json!(8)));
    assert!(claude.get("theme").is_none() && claude.get("@w/ai-1/x").is_none() && claude.get("@cache/ai-1/last").is_none());
    // Once each: the old file waits for ChatGPT.
    assert_eq!(t.1.adopt("glyx.claude-usage", old, std::slice::from_ref(&alerts), &claimants).unwrap(), None);
    assert_eq!(t.1.adopted_by(old), Some(vec!["glyx.claude-usage".to_string()]));
    // ChatGPT has alerts of its own: the old ones merge into them (§9.4); and with that the
    // old file goes.
    t.1.state_write(P, None, "alerts", &alerts, Write::Set(json!({ "7d": 90 })), 1).unwrap();
    let chatgpt = "glyx.chatgpt-usage";
    t.1.state_write(chatgpt, None, "alerts", &alerts, Write::Set(json!({ "7d": 90 })), 1).unwrap();
    assert_eq!(t.1.adopt(chatgpt, old, std::slice::from_ref(&alerts), &claimants).unwrap(), took(1));
    assert_eq!(read(chatgpt)["alerts"], json!({ "7d": 90, "5h": 80 }));
    assert_eq!(read(chatgpt)["@at/alerts"]["5h"], 3, "with its time");
    assert!(!t.0.join("data").join(format!("{old}.json")).exists() && !t.0.join("data").join(old).exists());
    assert_eq!(t.1.adopted_by(old), None);
    // A value the plugin wrote first that differs from the old one stays, and so does the old
    // file, which says what it still holds.
    let (from, notes2) = ("acme.notes", "acme.notes2");
    let notes = decl("notes", Kind::User, Shape::Value);
    let file = json!({ "notes": "my old notes", "@meta": { "rev": { "notes": 4 }, "v": { "notes": 1 } } });
    std::fs::write(t.0.join("data").join(format!("{from}.json")), serde_json::to_vec(&file).unwrap()).unwrap();
    t.1.state_write(notes2, None, "notes", &notes, Write::Set(json!("")), 1).unwrap();
    let mine = [notes2.to_string()];
    assert_eq!(t.1.adopt(notes2, from, std::slice::from_ref(&notes), &mine).unwrap(), Some(Adopted { copied: 0, left: vec!["notes".into()] }));
    assert_eq!(read(from)["notes"], "my old notes");
    assert_eq!(read(from)["@meta"]["kept"], json!(["notes"]));
    assert_eq!(t.1.adopted_by(from), Some(mine.to_vec()));
    // A widget source not built in names only ids of its own namespace.
    let m: crate::plugins::Manifest = serde_json::from_value(json!({
        "id": "acme.words", "name": "Words", "version": "1", "apiVersion": 2, "formerly": ["other.words", "acme.old-words", "acme.words"]
    }))
    .unwrap();
    assert_eq!(m.formerly_ids(), ["acme.old-words"]);
}

#[test]
fn formerly_brings_what_waits_to_merge() {
    let t = Temp::new("formerly-held");
    let (old, new) = ("glyx.old", "glyx.new");
    let known = Decl { version: 2, ..decl("known", Kind::User, Shape::Set) };
    // An import left a value of version 1 waiting for the old plugin's page; the key is at 2.
    t.1.state_write(old, None, "known", &known, Write::Set(json!(["a"])), 2).unwrap();
    let (o, _) = t.1.merge_entry(old, "known", &known, &inc(json!(["b"]), json!({ "b": 5 }), 1), MergeOpts { newest: Some(2), ..MergeOpts::default() }).unwrap();
    assert_eq!(o, Outcome::Held);
    t.1.flush().unwrap();
    // Renamed: the new id takes the key and what waits for it, and only then the old file goes.
    let a = t.1.adopt(new, old, std::slice::from_ref(&known), &[new.to_string()]).unwrap();
    assert_eq!(a, Some(Adopted { copied: 2, left: Vec::new() }));
    let l = t.1.state_load(new, None, "known", &known).unwrap();
    assert_eq!((l.value, l.v), (json!(["a"]), 2));
    assert_eq!(l.held.map(|h| (h["v"].clone(), h["value"].clone(), h["at"]["b"].clone())), Some((json!(1), json!(["b"]), json!(5))));
    assert!(!t.0.join("data").join(format!("{old}.json")).exists() && !t.0.join("data").join(old).exists());
    // What waits at the version of the key here merges into it on the way.
    let (old2, new2) = ("glyx.old2", "glyx.new2");
    t.1.state_write(old2, None, "known", &known, Write::Set(json!(["a"])), 2).unwrap();
    t.1.merge_entry(old2, "known", &known, &inc(json!(["c"]), json!({}), 1), MergeOpts { newest: Some(2), ..MergeOpts::default() }).unwrap();
    t.1.state_write(new2, None, "known", &known, Write::Set(json!(["x"])), 1).unwrap();
    t.1.flush().unwrap();
    assert_eq!(t.1.adopt(new2, old2, std::slice::from_ref(&known), &[new2.to_string()]).unwrap().map(|a| a.left), Some(Vec::<String>::new()));
    let l = t.1.state_load(new2, None, "known", &known).unwrap();
    assert_eq!(l.value, json!(["x", "c"]));
    assert_eq!(l.held.map(|h| (h["v"].clone(), h["value"].clone())), Some((json!(2), json!(["a"]))));
}

#[test]
fn obsolete_sweep() {
    let t = Temp::new("sweep");
    let seen = Decl { key: Some("seen2".into()), version: 2, ..widget_decl("seen", Kind::State, Shape::Value) };
    let hidden = decl("hidden", Kind::State, Shape::Map);
    let decls = [seen.clone(), hidden.clone()];
    let patterns: Vec<String> = ["layout:*", "seen:*", "@w/*/seen", "@cache/*/stories"].map(String::from).into();
    for k in ["layout:a", "seen:feeds", "@w/rss-1/seen", "@w/rss-2/seen", "@w/rss-3/seen", "loose"] {
        t.1.set(P, k, json!(1)).unwrap();
    }
    t.1.set(P, "@cache/rss-1/stories", json!({ "value": 1, "at": 1 })).unwrap();
    let on = ["rss-1".to_string(), "rss-2".to_string()];
    let now = now_ms();
    let left = |t: &Temp| {
        let f = t.file();
        ["layout:a", "seen:feeds", "@w/rss-1/seen", "@w/rss-2/seen", "@w/rss-3/seen", "loose"].into_iter().filter(|k| f.get(*k).is_some()).collect::<Vec<_>>()
    };
    // Nothing ran the new code yet: only the old cache goes. The key of a widget not on the
    // dashboard waits a week of sweeps (glyx.yml may only be missing for a while).
    let gone = t.1.sweep_obsolete(P, &decls, &patterns, &on, now);
    assert_eq!(gone, ["@cache/rss-1/stories"]);
    assert_eq!(left(&t), ["layout:a", "seen:feeds", "@w/rss-1/seen", "@w/rss-2/seen", "@w/rss-3/seen", "loose"]);
    assert_eq!(t.file()["@meta"]["obsolete"]["@w/*/seen"], now);
    assert_eq!(t.file()["@meta"]["absent"], json!({ "rss-3": now }));
    // Every widget missing at once (glyx.yml not read): a week later at the earliest.
    assert!(t.1.sweep_obsolete(P, &decls, &patterns, &[], now + DAY).is_empty());
    assert!(t.1.sweep_obsolete(P, &decls, &patterns, &on, now + 2 * DAY).is_empty());
    assert_eq!(t.file()["@meta"]["absent"], json!({ "rss-3": now }), "back on the dashboard, rss-1 and rss-2 count again from the start");
    assert_eq!(t.1.sweep_obsolete(P, &decls, &patterns, &on, now + 7 * DAY), ["@w/rss-3/seen"]);
    assert!(t.file()["@meta"].get("absent").is_none());
    // rss-1 read its old key as `legacy` and wrote the new state: its old key goes, rss-2's
    // waits; the shared old keys go now that the new code runs. A key not listed stays.
    t.1.note_legacy(P, "@w/*/seen", "seen");
    t.1.state_write(P, None, "@w/rss-1/seen2", &seen, Write::Set(json!({ "keys": [] })), 2).unwrap();
    assert_eq!(t.file()["@meta"]["migrated"], json!({ "seen": ["rss-1"] }));
    t.1.sweep_obsolete(P, &decls, &patterns, &on, now + DAY);
    assert_eq!(left(&t), ["@w/rss-2/seen", "loose"]);
    // After 90 days it goes all the same.
    t.1.sweep_obsolete(P, &decls, &patterns, &on, now + 89 * DAY);
    assert_eq!(left(&t), ["@w/rss-2/seen", "loose"]);
    t.1.sweep_obsolete(P, &decls, &patterns, &on, now + 90 * DAY);
    assert_eq!(left(&t), ["loose"]);
    // A shared old key a shared state reads: kept until that state has a value.
    let q = "glyx.releases";
    let seen2 = Decl { key: Some("seen2".into()), ..decl("seen", Kind::State, Shape::Map) };
    t.1.set(q, "seen", json!({ "a/b": "v1" })).unwrap();
    t.1.state_write(q, None, "other", &hidden, Write::Set(json!({})), 1).unwrap();
    t.1.note_legacy(q, "seen", "seen");
    let decls = [seen2.clone(), hidden];
    let patterns = vec!["seen".to_string()];
    assert!(t.1.sweep_obsolete(q, &decls, &patterns, &[], now).is_empty());
    t.1.state_write(q, None, "seen2", &seen2, Write::Set(json!({ "a/b": { "tag": "v1", "date": 0 } })), 1).unwrap();
    assert_eq!(t.1.sweep_obsolete(q, &decls, &patterns, &[], now), ["seen"]);
    // Old keys that became the entries of a shared map (Monitor's history:<url>): each waits
    // for its own entry, also one no page read yet, as each widget carries over its own.
    let m = "glyx.monitor";
    let history = Decl { max_age: Some(Duration::from_secs(7 * 86_400)), ..decl("history", Kind::State, Shape::Map) };
    for k in ["history:a", "history:b", "history:c"] {
        t.1.set(m, k, json!([{ "t": 1, "up": true }])).unwrap();
    }
    t.1.note_legacy(m, "history:a", "history");
    t.1.note_legacy(m, "history:c", "history");
    t.1.state_write(m, None, "history", &history, Write::Set(json!({ "a": [{ "t": 1, "up": true }] })), 1).unwrap();
    assert_eq!(t.file_of(m)["@meta"]["migrated"], json!({ "history": ["*"] }));
    let decls = [history.clone()];
    let patterns = vec!["history:*".to_string()];
    let left = |t: &Temp| ["history:a", "history:b", "history:c"].into_iter().filter(|k| t.file_of(m).get(*k).is_some()).collect::<Vec<_>>();
    assert_eq!(t.1.sweep_obsolete(m, &decls, &patterns, &[], now), ["history:a"]);
    assert_eq!(left(&t), ["history:b", "history:c"]);
    t.1.state_write(m, None, "history", &history, Write::Patch { patch: json!({ "b": [] }), default: None }, 1).unwrap();
    assert_eq!(t.1.sweep_obsolete(m, &decls, &patterns, &[], now + DAY), ["history:b"]);
    // An address no widget checks any more: after 90 days.
    assert!(t.1.sweep_obsolete(m, &decls, &patterns, &[], now + 89 * DAY).is_empty());
    assert_eq!(t.1.sweep_obsolete(m, &decls, &patterns, &[], now + 90 * DAY), ["history:c"]);
    // A key old code left where a state is now declared in place is not the new code having
    // run: Timer's shared `timer:stopwatch` (no `:moved`, no page read it) stays while the
    // pomodoro widget only has its 0.2.0 key. It goes once a declared state wrote, whether
    // the stopwatch widget opened or not: why Timer keeps `timer:*` out of `obsolete`.
    let tm = "glyx.timer";
    let timer = Decl { key: Some("timer:*".into()), ..widget_decl("timer", Kind::State, Shape::Value) };
    t.1.set(tm, "timer:stopwatch", json!({ "acc": 5000, "laps": [] })).unwrap();
    t.1.set(tm, "@w/p1/timer:pomodoro", json!({ "running": false })).unwrap();
    let decls = [timer.clone()];
    let patterns = vec!["timer:*".to_string()];
    let on = ["p1".to_string(), "sw1".to_string()];
    assert!(t.1.sweep_obsolete(tm, &decls, &patterns, &on, now).is_empty());
    assert!(t.file_of(tm).get("timer:stopwatch").is_some());
    t.1.state_write(tm, None, "@w/p1/timer:pomodoro", &timer, Write::Set(json!({ "running": true })), 1).unwrap();
    assert_eq!(t.1.sweep_obsolete(tm, &decls, &patterns, &on, now + DAY), ["timer:stopwatch"]);
    // A plugin with no file gets none.
    assert!(t.1.sweep_obsolete("glyx.none", &decls, &patterns, &[], now).is_empty());
    assert!(!t.0.join("data").join("glyx.none.json").exists());
}

/// What `keep_old_data` copied: the `data.bak-*` folders of the data folder.
fn old_copies(root: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(root).map(|rd| rd.flatten().map(|e| e.path()).filter(|p| p.file_name().is_some_and(|n| n.to_string_lossy().starts_with(OLD_DATA_PREFIX))).collect()).unwrap_or_default()
}

#[test]
fn every_writer_respects_read_only() {
    use crate::svc::alarm::{Alarm, Alarms};
    let t = Temp::new("read-only");
    let marks = decl("marks", Kind::State, Shape::Set);
    let words = decl("words", Kind::User, Shape::Set);
    let feed = decl("feed", Kind::Cache, Shape::Value);
    let add = |d: &Decl, v: &str| t.1.state_write(P, None, &d.name, d, Write::Ops { ops: ops(Shape::Set, json!([{ "op": "add", "values": [v] }])), default: None }, 1);
    add(&marks, "a").unwrap();
    add(&words, "a").unwrap();
    t.1.set(P, "old", json!(1)).unwrap();
    t.1.trash_widget(P, "w1", &json!({ "plugin": P }), 0).unwrap();
    let (data, trash) = (t.file(), std::fs::read(t.0.join("data").join("trash").join(format!("{P}.json"))).unwrap());
    let now = now_ms();
    let alarms = Alarms::new(Some(t.0.join("state").join("alarms.json")), now);
    let alarm = |instance: &str| Alarm { plugin: P.into(), instance: instance.into(), name: "end".into(), at: now + 60_000, title: String::new(), body: String::new() };

    t.1.set_read_only(Some("The data folder is moving.".into()));
    let refused = |e: CallError| e.code == "READ_ONLY" && e.message == "The data folder is moving.";
    // Declared states, the old storage calls, the trash and Settings' clean-ups: refused...
    assert!(add(&marks, "b").is_err_and(refused));
    assert!(add(&words, "b").is_err_and(refused));
    assert!(t.1.set(P, "old", json!(2)).is_err_and(refused));
    assert!(t.1.delete(P, "old").is_err_and(refused));
    assert!(t.1.trash_widget(P, "w2", &json!({ "plugin": P }), 0).is_err_and(refused));
    assert!(t.1.restore_widget(P, "w1", "w1").is_err_and(refused));
    assert!(t.1.empty_trash().is_err_and(refused));
    assert!(t.1.clean(P, Clean::Cache).is_err_and(refused));
    assert!(t.1.clear(P).is_err_and(refused));
    let inc = Incoming { value: json!(["z"]), at: Map::new(), v: 1, gone: None, pos: None };
    assert!(t.1.merge_entry(P, "words", &words, &inc, MergeOpts::default()).is_err_and(refused));
    // ...and change nothing, in memory either.
    assert_eq!(t.1.state_load(P, None, "marks", &marks).unwrap().value, json!(["a"]));
    assert_eq!(t.1.state_load(P, None, "words", &words).unwrap().value, json!(["a"]));
    assert_eq!(t.1.get(P, "old"), json!(1));
    assert!(t.1.trash().iter().any(|w| w.id == "w1"));
    // A cache changes in memory only; the daily sweeps and a backup snapshot skip the folder.
    t.1.state_write(P, None, "feed", &feed, Write::Set(json!(1)), 1).unwrap();
    t.1.source_set(P, "@src/main/k", json!({ "data": 1, "used": 1 }), None).unwrap();
    assert_eq!(t.1.source_get(P, "@src/main/k")["data"], json!(1));
    assert!(t.1.sweep_obsolete(P, &[], &["old".to_string()], &[], now + 100 * DAY).is_empty());
    assert_eq!(crate::backup::snapshot(&t.1, &t.0.join("backup"), "20261102-000000"), Ok(false));
    // Alarms, the prefs: nothing reaches the folder.
    assert!(alarms.set(alarm("w1"), now).is_err_and(refused));
    alarms.set(alarm("lab~glyx.test~x"), now).unwrap();
    crate::prefs::write(&t.0, json!({ "backupData": false }).as_object().unwrap());
    t.1.flush().unwrap();
    assert_eq!(t.file(), data);
    assert_eq!(std::fs::read(t.0.join("data").join("trash").join(format!("{P}.json"))).unwrap(), trash);
    assert!(!t.0.join("data").join("cache").join(format!("{P}.json")).exists());
    for f in ["alarms.json", "prefs.json", "backups.json"] {
        assert!(!t.0.join("state").join(f).exists(), "{f}");
    }

    // Writable again: the cache kept in memory is saved, and writes go through.
    t.1.set_read_only(None);
    assert_eq!(t.cache()["@src/main/k"]["data"], json!(1));
    add(&marks, "b").unwrap();
    alarms.set(alarm("w1"), now).unwrap();
    assert!(t.0.join("state").join("alarms.json").is_file());
}

#[test]
fn old_data_is_copied_once() {
    let t = Temp::new("old-data");
    let old = r#"{"todo:Home":[{"id":"1"}]}"#;
    std::fs::write(t.data(), old).unwrap();
    std::fs::write(t.0.join("data").join("glyx.new.json"), r#"{"@meta":{"format":2,"epoch":"e"}}"#).unwrap();
    std::fs::write(t.0.join("data").join("overlay.json"), "{}").unwrap();
    std::fs::create_dir_all(t.0.join("data").join("cache")).unwrap();
    // Reading writes nothing, so copies nothing.
    assert_eq!(t.1.get(P, "todo:Home"), json!([{ "id": "1" }]));
    assert!(old_copies(&t.0).is_empty());
    // The first write: what an older Glyx wrote is copied first, as it was, without the cache.
    t.1.set(P, "x", json!(1)).unwrap();
    let copies = old_copies(&t.0);
    assert_eq!(copies.len(), 1);
    assert_eq!(std::fs::read_to_string(copies[0].join(format!("{P}.json"))).unwrap(), old);
    for f in ["glyx.new.json", "overlay.json"] {
        assert!(copies[0].join(f).is_file(), "{f}");
    }
    assert!(!copies[0].join("cache").exists());
    // Once per folder: Glyx started again, with another file of an older Glyx, copies nothing.
    std::fs::write(t.0.join("data").join("glyx.other.json"), r#"{"k":1}"#).unwrap();
    t.reopen().set("glyx.other", "k", json!(2)).unwrap();
    assert_eq!(old_copies(&t.0), copies);

    // Every file of this Glyx's format: nothing to copy, and it is not looked at again.
    let n = Temp::new("old-data-none");
    std::fs::write(n.data(), r#"{"@meta":{"format":2,"epoch":"e"},"k":1}"#).unwrap();
    n.1.set(P, "k", json!(2)).unwrap();
    assert!(old_copies(&n.0).is_empty());
    assert!(n.0.join("state").join(OLD_DATA_MARK).is_file());
    // Not while the folder is read-only: the copy waits for the first write that goes through.
    let r = Temp::new("old-data-ro");
    std::fs::write(r.data(), old).unwrap();
    r.1.set_read_only(Some("missing".into()));
    assert!(r.1.set(P, "x", json!(1)).is_err());
    assert!(old_copies(&r.0).is_empty() && !r.0.join("state").exists());
    r.1.set_read_only(None);
    r.1.set(P, "x", json!(1)).unwrap();
    assert_eq!(old_copies(&r.0).len(), 1);

    // A file a later Glyx wrote is noticed when read, for Settings to offer the copy.
    std::fs::write(n.0.join("data").join("glyx.later.json"), r#"{"@meta":{"format":4,"epoch":"e"}}"#).unwrap();
    assert!(n.1.newer_format().is_empty());
    n.1.get("glyx.later", "k");
    assert_eq!(n.1.newer_format(), ["glyx.later"]);
}

#[test]
fn expire_cuts_daily() {
    let t = Temp::new("expire");
    let month = Some(Duration::from_secs(30 * 86_400));
    let opened = Decl { max_age: month, ..decl("opened", Kind::State, Shape::Map) };
    let hidden = Decl { max_age: month, key: Some("hidden:*".into()), ..decl("hidden", Kind::State, Shape::Set) };
    let seen = Decl { max_age: month, ..widget_decl("seen", Kind::State, Shape::Set) };
    let saved = Decl { max: Some(5), ..decl("saved", Kind::User, Shape::Set) };
    let decls = [opened.clone(), hidden.clone(), seen.clone(), saved.clone()];
    let add = |k: &str, d: &Decl, v: &str, now: u64| t.1.state_write_at(StateKey { plugin: P, lab: None, key: k }, d, Write::Ops { ops: ops(Shape::Set, json!([{ "op": "add", "values": [v] }])), default: None }, 1, now).unwrap();
    t.1.state_write_at(StateKey { plugin: P, lab: None, key: "opened" }, &opened, Write::Patch { patch: json!({ "a": 1 }), default: None }, 1, DAY).unwrap();
    let rev = t.1.state_write_at(StateKey { plugin: P, lab: None, key: "opened" }, &opened, Write::Patch { patch: json!({ "b": 1 }), default: None }, 1, 20 * DAY).unwrap().rev;
    add("@w/w1/seen", &seen, "x", DAY);
    add("saved", &saved, "s", DAY);
    // Written by older code and never read since: its items have no time yet, so it stays.
    t.1.set(P, "hidden:feed", json!(["h"])).unwrap();
    // 32 days on, no page wrote: what passed its month goes, each key one revision up.
    let mut cut = t.1.expire(P, &decls, 32 * DAY);
    cut.sort_by(|a, b| a.0.cmp(&b.0));
    assert_eq!(cut.iter().map(|(k, w)| (k.as_str(), w.value.clone())).collect::<Vec<_>>(), [("@w/w1/seen", json!([])), ("opened", json!({ "b": 1 }))]);
    assert_eq!(cut[1].1.rev, rev + 1);
    let file = t.file();
    assert_eq!((file["opened"].clone(), file["@at/opened"].as_object().unwrap().len()), (json!({ "b": 1 }), 1));
    assert_eq!((file["hidden:feed"].clone(), file["saved"].clone()), (json!(["h"]), json!(["s"])));
    assert_eq!(file["@meta"]["rev"]["opened"], json!(rev + 1));
    // Nothing more to cut: nothing is written.
    assert!(t.1.expire(P, &decls, 33 * DAY).is_empty());
    // Not while the folder is read-only.
    t.1.set_read_only(Some("missing".into()));
    assert!(t.1.expire(P, &decls, 90 * DAY).is_empty());
    t.1.set_read_only(None);
    assert_eq!(t.1.expire(P, &decls, 90 * DAY).len(), 1);
}


/// The files of a plugin's folder: shards, keys of their own, pieces.
fn folder(t: &Temp, plugin: &str) -> (Vec<String>, Vec<String>, Vec<String>) {
    let mut out = (Vec::new(), Vec::new(), Vec::new());
    for e in std::fs::read_dir(t.0.join("data").join(plugin)).unwrap().flatten() {
        let n = e.file_name().to_string_lossy().to_string();
        if n.contains('~') {
            out.2.push(n);
        } else if n.starts_with("s_") {
            out.0.push(n);
        } else if n.starts_with("k_") || n.starts_with("h_") {
            out.1.push(n);
        }
    }
    out.0.sort();
    out.1.sort();
    out.2.sort();
    out
}

#[test]
fn the_old_file_becomes_a_folder() {
    let t = Temp::new("split");
    let old = json!({
        "known": ["a"], "@at/known": { "a": 5 }, "theme": "dark",
        "@meta": { "format": 2, "epoch": "e1", "rev": { "known": 7, "gone": 3 }, "v": { "known": 2 }, "decl": { "known": { "kind": "user" } } }
    });
    std::fs::write(t.data(), serde_json::to_vec(&old).unwrap()).unwrap();
    let known = Decl { version: 2, ..decl("known", Kind::User, Shape::Set) };
    // Read as it was, and written as a folder by the first save: small keys share files.
    assert_eq!(t.1.state_load(P, None, "known", &known).unwrap().rev, 7);
    t.1.flush().unwrap();
    let dir = t.0.join("data").join(P);
    let (shards, own, _) = folder(&t, P);
    assert!(dir.join("_meta.json").is_file() && !shards.is_empty() && own.is_empty());
    // The old file is kept aside, and the data reads back the same, a deleted key's revision too.
    assert!(!t.data().exists());
    assert_eq!(std::fs::read(t.0.join("data").join(format!("{P}.json.v2"))).unwrap(), serde_json::to_vec(&old).unwrap());
    assert_eq!(saved(&t.0, P), old);
    assert_eq!(t.1.plugins(), vec![P.to_string()]);
    // Another store finds the folder; a write goes on from the revision kept.
    let again = t.reopen();
    let w = again.state_write(P, None, "known", &known, Write::Set(json!(["a", "b"])), 2).unwrap();
    assert_eq!((w.rev, w.epoch.as_str()), (8, "e1"));
    let gone = decl("gone", Kind::State, Shape::Value);
    assert_eq!(again.state_write(P, None, "gone", &gone, Write::Set(json!(1)), 1).unwrap().rev, 4);
}

#[test]
fn an_old_file_that_cannot_be_set_aside_does_not_stop_the_saves() {
    let t = Temp::new("splitheld");
    std::fs::write(t.data(), r#"{"theme":"dark"}"#).unwrap();
    // Where the old file would be kept is taken (as by a program holding it): it cannot move.
    let kept = t.0.join("data").join(format!("{P}.json.v2"));
    std::fs::create_dir_all(kept.join("x")).unwrap();
    assert_eq!(t.1.get(P, "theme"), json!("dark"));
    t.1.flush().unwrap();
    assert!(t.0.join("data").join(P).is_dir() && t.data().is_file());
    // The saves go on to the folder, this session and the next.
    t.1.set(P, "theme", json!("light")).unwrap();
    assert_eq!(saved(&t.0, P), json!({ "theme": "light" }));
    t.1.set(P, "more", json!(1)).unwrap();
    t.1.flush().unwrap();
    assert_eq!(t.reopen().get(P, "more"), json!(1));
    // Once it can move, the next read of the folder sets it aside.
    std::fs::remove_dir_all(&kept).unwrap();
    assert_eq!(t.reopen().get(P, "theme"), json!("light"));
    assert!(!t.data().exists() && kept.is_file());
}

#[test]
fn small_keys_share_files_large_ones_have_their_own() {
    let t = Temp::new("shards");
    let small = Decl { key: Some("k:*".into()), ..decl("k", Kind::User, Shape::Value) };
    for i in 0..300 {
        t.1.state_write(P, None, &format!("k:{i}"), &small, Write::Set(json!(i)), 1).unwrap();
    }
    let (shards, own, _) = folder(&t, P);
    assert!(shards.len() <= disk::SHARDS as usize && own.is_empty(), "{shards:?}");
    // Grown past SMALL: a file of its own, gone from its shard; small again: back in it.
    let big = "x".repeat(disk::SMALL);
    t.1.state_write(P, None, "k:7", &small, Write::Set(json!(big)), 1).unwrap();
    assert_eq!(folder(&t, P).1, vec![disk::file_name("k:7")]);
    t.1.state_write(P, None, "k:7", &small, Write::Set(json!(7)), 1).unwrap();
    assert!(folder(&t, P).1.is_empty());
    let again = t.reopen();
    assert_eq!((again.get(P, "k:7"), again.get(P, "k:299")), (json!(7), json!(299)));
    assert_eq!(saved(&t.0, P)["@meta"]["rev"]["k:7"], json!(3));
}

#[test]
fn a_write_saves_only_its_key() {
    let t = Temp::new("onekey");
    let notes = Decl { key: Some("note:*".into()), ..decl("note", Kind::User, Shape::Value) };
    let text = |c: &str| json!(c.repeat(disk::SMALL));
    for k in ["note:a", "note:b"] {
        t.1.state_write(P, None, k, &notes, Write::Set(text(k)), 1).unwrap();
    }
    let dir = t.0.join("data").join(P);
    // Take b's file away behind the store: a save of a alone does not write it again.
    std::fs::remove_file(dir.join(disk::file_name("note:b"))).unwrap();
    t.1.state_write(P, None, "note:a", &notes, Write::Set(text("A")), 1).unwrap();
    assert!(!dir.join(disk::file_name("note:b")).exists());
    // Two small keys in two shards: a write of one writes its shard only.
    let other = (1..100).map(|i| format!("s:{i}")).find(|k| disk::shard_of(k) != disk::shard_of("s:0")).unwrap();
    let small = Decl { key: Some("s:*".into()), ..decl("s", Kind::User, Shape::Value) };
    t.1.state_write(P, None, "s:0", &small, Write::Set(json!(0)), 1).unwrap();
    t.1.state_write(P, None, &other, &small, Write::Set(json!(1)), 1).unwrap();
    std::fs::remove_file(dir.join(disk::shard_name(disk::shard_of(&other)))).unwrap();
    t.1.state_write(P, None, "s:0", &small, Write::Set(json!(2)), 1).unwrap();
    assert!(!dir.join(disk::shard_name(disk::shard_of(&other))).exists());
    // A delete leaves the key's revision, so the next write goes on from it.
    t.1.state_write(P, None, "note:a", &notes, Write::Delete, 1).unwrap();
    assert_eq!(saved(&t.0, P).get("note:a"), None);
    let again = t.reopen();
    assert_eq!(again.state_write(P, None, "note:a", &notes, Write::Set(json!("a3")), 1).unwrap().rev, 4);
    // The old calls write their key; a key removed loses its place.
    again.set(P, "loose", text("l")).unwrap();
    assert!(dir.join(disk::file_name("loose")).is_file());
    again.delete(P, "loose").unwrap();
    assert!(!dir.join(disk::file_name("loose")).exists());
    assert_eq!(t.reopen().get(P, "note:a"), json!("a3"));
}

#[test]
fn a_large_value_is_written_in_pieces() {
    let t = Temp::new("pieces");
    let map = decl("hist", Kind::State, Shape::Map);
    let value: Map<String, Value> = (0..4000).map(|i| (format!("d{i:05}"), json!({ "f": i, "pad": "p".repeat(80) }))).collect();
    t.1.state_write(P, None, "hist", &map, Write::Set(Value::Object(value)), 1).unwrap();
    t.1.flush().unwrap();
    let (_, own, before) = folder(&t, P);
    assert_eq!(own, vec![disk::file_name("hist")]);
    assert!(before.len() >= 5, "{}", before.len());
    // One entry changed: the piece it is in is written (and the piece of its time in
    // `@at/hist`, as large), the others stay as they are.
    t.1.state_write(P, None, "hist", &map, Write::Patch { patch: json!({ "d02000": { "f": -1 } }), default: None }, 1).unwrap();
    t.1.flush().unwrap();
    let after = folder(&t, P).2;
    let new: Vec<&String> = after.iter().filter(|n| !before.contains(n)).collect();
    assert_eq!((new.len(), after.len()), (2, before.len()));
    let again = t.reopen();
    let l = again.state_load(P, None, "hist", &map).unwrap();
    assert_eq!(l.value["d02000"], json!({ "f": -1 }));
    assert_eq!(l.value.as_object().unwrap().len(), 4000);
    // A list: an item added at the front changes the first piece only.
    let list = decl("log", Kind::State, Shape::List);
    let items: Vec<Value> = (0..3000).map(|i| json!({ "id": format!("i{i}"), "text": "t".repeat(60) })).collect();
    t.1.state_write(P, None, "log", &list, Write::Set(Value::Array(items.clone())), 1).unwrap();
    t.1.flush().unwrap();
    let before = folder(&t, P).2;
    let mut more = vec![json!({ "id": "new", "text": "n" })];
    more.extend(items);
    t.1.state_write(P, None, "log", &list, Write::Set(Value::Array(more)), 1).unwrap();
    t.1.flush().unwrap();
    let after = folder(&t, P).2;
    assert!(after.iter().filter(|n| !before.contains(n)).count() <= 2);
    assert_eq!(t.reopen().state_load(P, None, "log", &list).unwrap().value.as_array().unwrap().len(), 3001);
    // A piece gone: that key is left out, the other reads.
    std::fs::remove_file(t.0.join("data").join(P).join(&after[0])).unwrap();
    let broken = t.reopen();
    let lost = ["hist", "log"].iter().filter(|k| broken.get(P, k).is_null()).count();
    assert_eq!(lost, 1);
}

#[test]
fn keys_are_read_when_needed_and_let_go_when_idle() {
    let t = Temp::new("lazy");
    let notes = Decl { key: Some("note:*".into()), ..decl("note", Kind::User, Shape::Value) };
    for k in ["note:a", "note:b"] {
        t.1.state_write(P, None, k, &notes, Write::Set(json!(k.repeat(2000))), 1).unwrap();
    }
    let again = t.reopen();
    let unread = |s: &Storage| s.slot(P).lock().unwrap().open.get(&(Doc::Data, P.to_string())).and_then(|f| f.layout.as_ref()).map(disk::Layout::unread_bytes);
    assert_eq!(again.state_load(P, None, "note:a", &notes).unwrap().value, json!("note:a".repeat(2000)));
    // b was never read; it still counts against the quota by its size on disk.
    assert!(unread(&again).unwrap() > 10_000);
    again.snapshot(P);
    assert_eq!(unread(&again), Some(0));
    // A while unused and nothing to save: it leaves memory, and is read again when needed.
    again.unload_idle(Instant::now() + IDLE + Duration::from_secs(1));
    assert_eq!(unread(&again), None);
    assert_eq!(again.get(P, "note:b"), json!("note:b".repeat(2000)));
    // With a write waiting, it stays.
    let mark = decl("mark", Kind::State, Shape::Value);
    again.state_write(P, None, "mark", &mark, Write::Set(json!(1)), 1).unwrap();
    again.unload_idle(Instant::now() + IDLE + Duration::from_secs(1));
    assert!(unread(&again).is_some());
}

#[test]
fn a_damaged_file_loses_only_what_it_held() {
    let t = Temp::new("damagedkey");
    t.1.set(P, "big", json!("b".repeat(disk::SMALL))).unwrap();
    t.1.set(P, "small", json!(2)).unwrap();
    let dir = t.0.join("data").join(P);
    std::fs::write(dir.join(disk::file_name("big")), "{ not json").unwrap();
    let again = t.reopen();
    assert_eq!((again.get(P, "big"), again.get(P, "small")), (Value::Null, json!(2)));
    let mut damaged = dir.join(disk::file_name("big")).into_os_string();
    damaged.push(".damaged");
    assert_eq!(std::fs::read_to_string(damaged).unwrap(), "{ not json");
}

#[test]
fn a_move_cut_off_keeps_the_later_copy() {
    let t = Temp::new("moved");
    let k = decl("m", Kind::User, Shape::Value);
    let dir = t.0.join("data").join(P);
    t.1.state_write(P, None, "m", &k, Write::Set(json!("x".repeat(disk::SMALL))), 1).unwrap();
    let own = std::fs::read(dir.join(disk::file_name("m"))).unwrap();
    // Small again: in its shard, its own file gone; put the older own file back, as a save cut
    // off before it deleted it would have left it.
    std::thread::sleep(Duration::from_millis(5));
    t.1.state_write(P, None, "m", &k, Write::Set(json!("small")), 1).unwrap();
    std::fs::write(dir.join(disk::file_name("m")), &own).unwrap();
    let again = t.reopen();
    assert_eq!(again.get(P, "m"), json!("small"));
    // The next save clears the older copy.
    again.flush().unwrap();
    assert!(!dir.join(disk::file_name("m")).exists());
    // A plugin's folder put in place, its old file not yet set aside: the folder wins.
    std::fs::write(t.data(), r#"{"m":"old"}"#).unwrap();
    assert_eq!(t.reopen().get(P, "m"), json!("small"));
    assert!(!t.data().exists() && t.0.join("data").join(format!("{P}.json.v2")).is_file());
    // A folder written aside and never put in place is not a plugin's.
    std::fs::create_dir_all(t.0.join("data").join(format!("{P}~new"))).unwrap();
    assert_eq!(t.reopen().plugins(), vec![P.to_string()]);
}

#[test]
fn one_plugin_never_waits_for_another() {
    let t = Temp::new("locks");
    let storage = Arc::new(t.reopen());
    let busy = storage.slot("glyx.busy");
    let _held = busy.lock().unwrap();
    let (tx, rx) = std::sync::mpsc::channel();
    let s = storage.clone();
    std::thread::spawn(move || {
        let k = decl("k", Kind::User, Shape::Value);
        tx.send(s.state_write(P, None, "k", &k, Write::Set(json!(1)), 1).map(|w| w.rev)).unwrap();
    });
    assert_eq!(rx.recv_timeout(Duration::from_secs(5)).unwrap().unwrap(), 1);
}

#[test]
fn key_file_names_never_meet() {
    let names: Vec<String> = ["Note", "note", "a/b", "a_2fb", "con", "x".repeat(300).as_str(), "y".repeat(300).as_str(), "ghi chú"].iter().map(|k| disk::file_name(k)).collect();
    let unique: HashSet<&String> = names.iter().collect();
    assert_eq!(unique.len(), names.len());
    assert!(names.iter().all(|n| n.len() <= 130 && n.ends_with(".json") && n.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || "._-".contains(c))));
    assert_eq!(disk::group_of("@import/@at/@w/w1/known"), Some("@w/w1/known"));
    assert_eq!(disk::group_of(META), None);
}

/// A copy of a real data folder (GLYX_REAL_DATA, its `data\` folder) written as folders and
/// read back the same: `cargo test real_data_round_trip -- --ignored` before a release.
#[test]
#[ignore]
fn real_data_round_trip() {
    let src = PathBuf::from(std::env::var("GLYX_REAL_DATA").unwrap());
    let t = Temp::new("real");
    std::fs::create_dir_all(t.0.join("data")).unwrap();
    let mut n = 0;
    for e in std::fs::read_dir(&src).unwrap().flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if e.path().is_file() && name.ends_with(".json") && name != "overlay.json" {
            std::fs::copy(e.path(), t.0.join("data").join(&name)).unwrap();
            n += 1;
        }
    }
    let first = t.reopen();
    let plugins = first.plugins();
    let norm = |mut m: Map<String, Value>| {
        if let Some(meta) = m.get_mut(META).and_then(Value::as_object_mut) {
            meta.retain(|k, v| !((k == "rev" || k == "v") && v.as_object().is_some_and(|o| o.is_empty())));
        }
        Value::Object(m)
    };
    let before: Vec<Value> = plugins.iter().map(|p| norm(first.snapshot(p).0)).collect();
    first.flush().unwrap();
    let again = t.reopen();
    for (p, b) in plugins.iter().zip(&before) {
        assert!(t.0.join("data").join(p).is_dir(), "{p}");
        assert_eq!(&norm(again.snapshot(p).0), b, "{p}");
    }
    assert!(n > 0 && plugins.len() >= n, "{n} files, {} plugins", plugins.len());
}

/// Two keys in two shards.
fn two_shards() -> (String, String) {
    let other = (1..100).map(|i| format!("b{i}")).find(|k| disk::shard_of(k) != disk::shard_of("a")).unwrap();
    ("a".to_string(), other)
}

/// Stands in for a file that is there but cannot be read now (locked, a cloud file not
/// downloaded): a folder in its place. Returns what it held, to put back.
fn make_unreadable(path: &Path) -> Vec<u8> {
    let bytes = std::fs::read(path).unwrap();
    std::fs::remove_file(path).unwrap();
    std::fs::create_dir_all(path).unwrap();
    bytes
}

fn make_readable(path: &Path, bytes: &[u8]) {
    std::fs::remove_dir_all(path).unwrap();
    std::fs::write(path, bytes).unwrap();
}

#[test]
fn a_file_that_cannot_be_read_is_not_taken_for_none() {
    let t = Temp::new("unreadable");
    let (a, b) = two_shards();
    t.1.set(P, &a, json!(1)).unwrap();
    t.1.set(P, &b, json!(2)).unwrap();
    let shard = t.0.join("data").join(P).join(disk::shard_name(disk::shard_of(&a)));
    let held = make_unreadable(&shard);
    let s = t.reopen();
    // Not read, and not written over: a write of its key is refused.
    assert_eq!(s.get(P, &a), Value::Null);
    assert_eq!(s.set(P, &a, json!(9)).unwrap_err().code, "READ_ONLY");
    let words = decl(&a, Kind::User, Shape::Value);
    assert_eq!(s.state_write(P, None, &a, &words, Write::Set(json!(9)), 1).unwrap_err().code, "READ_ONLY");
    // A key in another shard goes on as before.
    s.set(P, &b, json!(3)).unwrap();
    assert!(shard.is_dir());
    // Readable again: read then, and written.
    make_readable(&shard, &held);
    assert_eq!(s.get(P, &a), json!(1));
    s.set(P, &a, json!(4)).unwrap();
    assert_eq!((t.reopen().get(P, &a), t.reopen().get(P, &b)), (json!(4), json!(3)));

    // A folder whose `_meta.json` cannot be read reads as nothing, and takes no write.
    let meta = t.0.join("data").join(P).join(disk::META_FILE);
    std::fs::write(&meta, r#"{"format":2,"epoch":"e"}"#).unwrap();
    let held = make_unreadable(&meta);
    let s = t.reopen();
    assert_eq!(s.get(P, &b), Value::Null);
    assert_eq!(s.set(P, &b, json!(5)).unwrap_err().code, "READ_ONLY");
    make_readable(&meta, &held);
    assert_eq!(s.get(P, &b), json!(3));

    // The old layout's one file: not set aside as `.v2` with an empty folder in its place.
    let o = Temp::new("unreadable-old");
    std::fs::write(o.data(), r#"{"k":1}"#).unwrap();
    let held = make_unreadable(&o.data());
    assert_eq!(o.1.get(P, "k"), Value::Null);
    assert_eq!(o.1.set(P, "k", json!(2)).unwrap_err().code, "READ_ONLY");
    o.1.flush().unwrap();
    assert!(!o.0.join("data").join(P).exists() && !o.0.join("data").join(format!("{P}.json.v2")).exists());
    make_readable(&o.data(), &held);
    assert_eq!(o.1.get(P, "k"), json!(1));
    o.1.set(P, "k", json!(2)).unwrap();
    assert_eq!(o.reopen().get(P, "k"), json!(2));

    // A trash that cannot be read is not replaced by one with only the new widget in it.
    let trash = o.0.join("data").join("trash").join(format!("{P}.json"));
    o.1.trash_widget(P, "w1", &json!({ "plugin": P }), 0).unwrap();
    let held = make_unreadable(&trash);
    let s = o.reopen();
    assert!(s.trash_widget(P, "w2", &json!({ "plugin": P }), 0).is_err());
    make_readable(&trash, &held);
    s.trash_widget(P, "w2", &json!({ "plugin": P }), 0).unwrap();
    let mut ids: Vec<String> = s.trash().into_iter().map(|w| w.id).collect();
    ids.sort();
    assert_eq!(ids, ["w1", "w2"]);
}

#[test]
fn a_missing_piece_holds_its_key_until_it_comes() {
    let t = Temp::new("piece-later");
    let map = decl("hist", Kind::User, Shape::Map);
    let value: Map<String, Value> = (0..3000).map(|i| (format!("d{i:05}"), json!({ "pad": "p".repeat(80) }))).collect();
    t.1.state_write(P, None, "hist", &map, Write::Set(Value::Object(value)), 1).unwrap();
    let dir = t.0.join("data").join(P);
    let piece = folder(&t, P).2[0].clone();
    let bytes = std::fs::read(dir.join(&piece)).unwrap();
    std::fs::remove_file(dir.join(&piece)).unwrap();
    let s = t.reopen();
    assert_eq!(s.get(P, "hist"), Value::Null);
    assert_eq!(s.state_write(P, None, "hist", &map, Write::Set(json!({})), 1).unwrap_err().code, "READ_ONLY");
    // A sync brings it: the key reads whole again.
    std::fs::write(dir.join(&piece), bytes).unwrap();
    assert_eq!(s.get(P, "hist").as_object().map(Map::len), Some(3000));
}

#[test]
fn data_a_newer_glyx_wrote_is_only_read() {
    let t = Temp::new("newer");
    t.1.set(P, "a", json!(1)).unwrap();
    let dir = t.0.join("data").join(P);
    let later_meta = r#"{"format":4,"epoch":"e","later":true}"#;
    std::fs::write(dir.join(disk::META_FILE), later_meta).unwrap();
    // A piece this Glyx would take for a stray, and a file of a name it does not know.
    let stray = dir.join("k_x~0123456789ab.json");
    std::fs::write(&stray, "[]").unwrap();
    let file = std::fs::File::options().write(true).open(&stray).unwrap();
    file.set_modified(SystemTime::now() - Duration::from_secs(7200)).unwrap();
    drop(file);
    std::fs::write(dir.join("x_later.json"), "{").unwrap();
    let s = t.reopen();
    assert_eq!(s.get(P, "a"), json!(1));
    assert_eq!(s.newer_format(), [P]);
    let e = s.set(P, "a", json!(2)).unwrap_err();
    assert_eq!((e.code.as_str(), e.message.as_str()), ("READ_ONLY", NEWER_FORMAT));
    let mark = decl("mark", Kind::State, Shape::Value);
    assert_eq!(s.state_write(P, None, "mark", &mark, Write::Set(json!(1)), 1).unwrap_err().code, "READ_ONLY");
    s.seen(P, "w1", &[(&mark, "mark".to_string())]);
    s.snapshot(P);
    s.flush().unwrap();
    assert!(stray.is_file() && dir.join("x_later.json").is_file());
    assert_eq!(std::fs::read_to_string(dir.join(disk::META_FILE)).unwrap(), later_meta);
    assert_eq!(t.reopen().get(P, "a"), json!(1));
    // In a folder of this Glyx's format, an old stray piece goes once every group is read: old on
    // this disk (none here: the wait is the tests').
    std::fs::write(dir.join(disk::META_FILE), r#"{"format":2,"epoch":"e"}"#).unwrap();
    let s = t.reopen();
    // Its file says two hours, but it changed on this disk a moment ago (its time was set): kept.
    s.snapshot(P);
    assert!(stray.is_file(), "changed here just now: kept");
    let s = t.reopen();
    s.get(P, "a");
    data_layout(&s, |l| l.set_stray_age(Duration::ZERO));
    s.snapshot(P);
    assert!(!stray.exists() && dir.join("x_later.json").is_file());
}

/// Does `f` to the folder store of `P`'s data, opened.
fn data_layout(s: &Storage, f: impl FnOnce(&mut disk::Layout)) {
    f(s.slot(P).lock().unwrap().open.get_mut(&(Doc::Data, P.to_string())).unwrap().layout.as_mut().unwrap());
}

#[test]
fn pieces_a_sync_brings_before_their_group_are_not_taken_for_strays() {
    // Another computer wrote a large key: its pieces, then its group file. A sync client brings
    // the pieces first, with the time they were written there (hours ago), and the group later.
    let t = Temp::new("strays-early");
    let map = decl("hist", Kind::User, Shape::Map);
    let value: Map<String, Value> = (0..3000).map(|i| (format!("d{i:05}"), json!({ "pad": "p".repeat(80) }))).collect();
    t.1.state_write(P, None, "hist", &map, Write::Set(Value::Object(value.clone())), 1).unwrap();
    t.1.flush().unwrap();
    let dir = t.0.join("data").join(P);
    let group = dir.join(disk::file_name("hist"));
    let held = std::fs::read(&group).unwrap();
    std::fs::remove_file(&group).unwrap();
    let pieces = folder(&t, P).2;
    assert!(pieces.len() >= 3, "{pieces:?}");
    for p in &pieces {
        let f = std::fs::File::options().write(true).open(dir.join(p)).unwrap();
        f.set_modified(SystemTime::now() - Duration::from_secs(5 * 3600)).unwrap();
    }
    // This computer reads the folder now (its daily repack, a save, an export): every group read,
    // none names them. They came to this disk a moment ago, whatever their time says: kept.
    let s = t.reopen();
    s.snapshot(P);
    s.flush().unwrap();
    assert_eq!(folder(&t, P).2, pieces, "no piece taken for a stray");
    // The group comes: the key reads whole.
    std::fs::write(&group, held).unwrap();
    assert_eq!(t.reopen().state_load(P, None, "hist", &map).unwrap().value, Value::Object(value));
}

#[test]
fn data_a_newer_glyx_wrote_does_not_keep_the_saving_thread_busy() {
    let t = Temp::new("newer-due");
    t.1.set(P, "a", json!(1)).unwrap();
    std::fs::write(t.0.join("data").join(P).join(disk::META_FILE), r#"{"format":4,"epoch":"e","later":true}"#).unwrap();
    let s = t.reopen();
    assert_eq!(s.get(P, "a"), json!(1));
    // A read stamps a time in memory, which is never saved over a later Glyx's data.
    let mark = decl("mark", Kind::State, Shape::Value);
    s.seen(P, "w1", &[(&mark, "mark".to_string())]);
    // The saving thread saves what is due and waits for the next; were this still due, it would
    // go round again at once, for good (start).
    let now = Instant::now() + LATEST;
    s.save_dirty(Some(now)).unwrap();
    assert!(s.next_due().is_none_or(|due| due > now), "still due after saving: the thread would spin");
    assert_eq!(t.reopen().get(P, "a"), json!(1));
}

#[test]
fn fields_a_later_glyx_keeps_with_a_group_are_written_back() {
    let t = Temp::new("group-fields");
    t.1.set(P, "a", json!(1)).unwrap();
    let shard = t.0.join("data").join(P).join(disk::shard_name(disk::shard_of("a")));
    let mut doc: Value = serde_json::from_slice(&std::fs::read(&shard).unwrap()).unwrap();
    doc["groups"]["a"]["later"] = json!({ "tag": "x" });
    std::fs::write(&shard, serde_json::to_vec(&doc).unwrap()).unwrap();
    let s = t.reopen();
    s.set(P, "a", json!(2)).unwrap();
    let doc: Value = serde_json::from_slice(&std::fs::read(&shard).unwrap()).unwrap();
    assert_eq!((doc["groups"]["a"]["later"].clone(), doc["groups"]["a"]["entries"]["a"].clone()), (json!({ "tag": "x" }), json!(2)));
}

#[test]
fn a_later_format_takes_its_own_copy_before_the_upgrade() {
    let t = Temp::new("old-data-format");
    // Looked at by a Glyx of an earlier format: its mark says so, and its folders say theirs.
    std::fs::create_dir_all(t.0.join("state")).unwrap();
    std::fs::write(t.0.join("state").join(OLD_DATA_MARK), r#"{"checked":1,"format":1}"#).unwrap();
    let dir = t.0.join("data").join(P);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join(disk::META_FILE), r#"{"format":1,"epoch":"e"}"#).unwrap();
    t.1.set("glyx.other", "k", json!(1)).unwrap();
    let copies = old_copies(&t.0);
    assert_eq!(copies.len(), 1);
    assert!(copies[0].join(P).join(disk::META_FILE).is_file());
    let mark: Value = serde_json::from_slice(&std::fs::read(t.0.join("state").join(OLD_DATA_MARK)).unwrap()).unwrap();
    assert_eq!((mark["format"].clone(), mark["version"].clone()), (json!(FORMAT), json!(env!("CARGO_PKG_VERSION"))));
    // Marked with this format now: never again.
    t.reopen().set("glyx.other", "k", json!(2)).unwrap();
    assert_eq!(old_copies(&t.0).len(), 1);
}

#[test]
fn one_file_that_cannot_be_read_blocks_only_its_keys() {
    let t = Temp::new("one-bad-file");
    let (a, b) = two_shards();
    t.1.set(P, &a, json!(1)).unwrap();
    t.1.set(P, &b, json!(2)).unwrap();
    let shard = t.0.join("data").join(P).join(disk::shard_name(disk::shard_of(&a)));
    let held = make_unreadable(&shard);
    let s = t.reopen();
    // What scans the whole file (Settings, the sweeps, the trash) reads what it can.
    s.snapshot(P);
    assert!(!s.has_widget_data(P, "w1"));
    // Keys that read go on being written, by `set` and by a state.
    s.set(P, &b, json!(3)).unwrap();
    let words = decl(&b, Kind::User, Shape::Value);
    s.state_write(P, None, &b, &words, Write::Set(json!(4)), 1).unwrap();
    s.trash_widget(P, "w1", &json!({ "plugin": P }), 0).unwrap();
    s.flush().unwrap();
    assert_eq!(s.set(P, &a, json!(9)).unwrap_err().code, "READ_ONLY");
    assert!(shard.is_dir());
    make_readable(&shard, &held);
    let s = t.reopen();
    assert_eq!((s.get(P, &a), s.get(P, &b)), (json!(1), json!(4)));

    // Nothing of a folder read when its `_meta.json` cannot be: no epoch is made up for a page.
    let meta = t.0.join("data").join(P).join(disk::META_FILE);
    std::fs::write(&meta, r#"{"format":2,"epoch":"e"}"#).unwrap();
    let held = make_unreadable(&meta);
    let s = t.reopen();
    assert_eq!(s.state_load(P, None, &b, &words).unwrap_err().code, "READ_ONLY");
    make_readable(&meta, &held);
    assert_eq!(s.state_load(P, None, &b, &words).unwrap().epoch, "e");
}

#[test]
fn a_piece_missing_for_good_is_given_up() {
    let t = Temp::new("piece-gone");
    let map = decl("hist", Kind::User, Shape::Map);
    let value: Map<String, Value> = (0..3000).map(|i| (format!("d{i:05}"), json!({ "pad": "p".repeat(80) }))).collect();
    t.1.state_write(P, None, "hist", &map, Write::Set(Value::Object(value)), 1).unwrap();
    let dir = t.0.join("data").join(P);
    let piece = folder(&t, P).2[0].clone();
    std::fs::remove_file(dir.join(&piece)).unwrap();
    let s = t.reopen();
    assert_eq!(s.get(P, "hist"), Value::Null);
    s.slot(P).lock().unwrap().open.get_mut(&(Doc::Data, P.to_string())).unwrap().layout.as_mut().unwrap().set_give_up(Duration::ZERO, Duration::ZERO);
    // Once it has been missing for several reads (the get above was one), the entry
    // is dropped and the key takes writes again.
    let tries = (0..10).position(|_| s.state_write(P, None, "hist", &map, Write::Set(json!({ "x": 1 })), 1).is_ok());
    assert!(tries.is_some(), "never given up");
    s.flush().unwrap();
    assert_eq!(t.reopen().get(P, "hist"), json!({ "x": 1 }));
}

#[test]
fn a_piece_a_sync_has_not_brought_yet_is_waited_for_not_given_up_with_its_entry() {
    // A sync client paused half-way: the group file came, one of its pieces not yet. However
    // many reads find it missing, the key waits (no write is taken over it) while the group file
    // is new here; the entry is never dropped, and comes whole when the piece does.
    let t = Temp::new("piece-late");
    let map = decl("hist", Kind::User, Shape::Map);
    let value: Map<String, Value> = (0..3000).map(|i| (format!("d{i:05}"), json!({ "pad": "p".repeat(80) }))).collect();
    t.1.state_write(P, None, "hist", &map, Write::Set(Value::Object(value.clone())), 1).unwrap();
    let dir = t.0.join("data").join(P);
    let piece = folder(&t, P).2[0].clone();
    let held = std::fs::read(dir.join(&piece)).unwrap();
    std::fs::remove_file(dir.join(&piece)).unwrap();
    let group = std::fs::read(dir.join(disk::file_name("hist"))).unwrap();
    let s = t.reopen();
    assert_eq!(s.get(P, "hist"), Value::Null);
    s.slot(P).lock().unwrap().open.get_mut(&(Doc::Data, P.to_string())).unwrap().layout.as_mut().unwrap().set_give_up(Duration::ZERO, Duration::from_secs(3600));
    assert!((0..10).all(|_| s.state_write(P, None, "hist", &map, Write::Set(json!({ "x": 1 })), 1).is_err()), "no write over a key whose piece is on its way");
    s.flush().unwrap();
    assert_eq!(std::fs::read(dir.join(disk::file_name("hist"))).unwrap(), group, "its group file is as the other computer wrote it");
    // The piece comes: the key reads whole.
    std::fs::write(dir.join(&piece), held).unwrap();
    assert_eq!(t.reopen().get(P, "hist"), Value::Object(value));
}

#[test]
fn a_file_that_cannot_be_read_is_tried_again_only_now_and_then() {
    let t = Temp::new("retry-throttle");
    let (a, b) = two_shards();
    t.1.set(P, &a, json!(1)).unwrap();
    t.1.set(P, &b, json!(2)).unwrap();
    let dir = t.0.join("data").join(P);
    let shard = dir.join(disk::shard_name(disk::shard_of(&a)));
    let held = make_unreadable(&shard);
    let (mut layout, _) = disk::Layout::open(&dir, true);
    layout.set_retry(Duration::from_secs(3600));
    let mut map = Map::new();
    layout.ensure(&mut map, [a.as_str()]);
    assert!(layout.unreadable([a.as_str()]).is_some());
    // Readable now, but tried a moment ago: not read again yet.
    make_readable(&shard, &held);
    layout.ensure(&mut map, [a.as_str()]);
    assert_eq!(map.get(&a), None);
    layout.set_retry(Duration::ZERO);
    layout.ensure(&mut map, [a.as_str()]);
    assert_eq!(map.get(&a), Some(&json!(1)));

    // The folder's list and `_meta.json` the same.
    let meta = dir.join(disk::META_FILE);
    std::fs::write(&meta, r#"{"format":2,"epoch":"e"}"#).unwrap();
    let held = make_unreadable(&meta);
    let (mut layout, _) = disk::Layout::open(&dir, true);
    layout.set_retry(Duration::from_secs(3600));
    make_readable(&meta, &held);
    let mut map = Map::new();
    layout.ensure(&mut map, [b.as_str()]);
    assert!(layout.blocked().is_some() && map.is_empty());
    layout.set_retry(Duration::ZERO);
    layout.ensure(&mut map, [b.as_str()]);
    assert!(layout.blocked().is_none());
    assert_eq!(map.get(&b), Some(&json!(2)));
}

// ---- Deleted items and the clock of a key (docs/data-safety.md §10) ----

/// The deleted items a store notes of `key`, with their times.
fn gone(s: &Storage, key: &str) -> Value {
    s.snapshot(P).0.get(META).and_then(|m| m.get("gone")).and_then(|g| g.get(key)).cloned().unwrap_or(Value::Null)
}

#[test]
fn a_deleted_item_is_noted_until_it_is_back_or_its_time_is_up() {
    let t = Temp::new("gone-note");
    let todo = decl("todo", Kind::User, Shape::List);
    let at = |w: Write, now: u64| t.1.state_write_at(StateKey { plugin: P, lab: None, key: "todo" }, &todo, w, 1, now).unwrap();
    let remove = |id: &str| Write::Ops { ops: vec![Op::RemoveIds(vec![id.to_string()])], default: None };
    let insert = |id: &str| Write::Ops { ops: vec![Op::Insert { item: json!({ "id": id }), at: At::End }], default: None };
    at(Write::Set(json!([{ "id": "a" }, { "id": "b" }, { "id": "c" }])), DAY);
    assert_eq!(gone(&t.1, "todo"), Value::Null);
    // Taken out by an op, and by a whole value that no longer has it.
    at(remove("a"), 2 * DAY);
    at(Write::Set(json!([{ "id": "c" }])), 3 * DAY);
    assert_eq!(gone(&t.1, "todo"), json!({ "a": 2 * DAY, "b": 3 * DAY }));
    // Back again: no longer deleted.
    at(insert("a"), 4 * DAY);
    assert_eq!(gone(&t.1, "todo"), json!({ "b": 3 * DAY }));
    // Another Glyx on the folder reads the note with the key.
    t.1.flush().unwrap();
    let again = Storage::new(t.0.clone());
    assert_eq!(gone(&again, "todo"), json!({ "b": 3 * DAY }));
    // Past its time, the note goes with the next write; the item stays deleted here all the same.
    at(insert("d"), 3 * DAY + GONE_MS + 1);
    assert_eq!(gone(&t.1, "todo"), Value::Null);
    assert!(t.1.snapshot(P).0[META].get("gone").is_none(), "no empty note is kept");
    // A key deleted whole keeps none.
    at(remove("d"), 3 * DAY + GONE_MS + 2);
    assert!(gone(&t.1, "todo").is_object());
    at(Write::Delete, 3 * DAY + GONE_MS + 3);
    assert_eq!(gone(&t.1, "todo"), Value::Null);
}

#[test]
fn what_a_limit_or_a_new_data_version_takes_out_is_not_a_delete() {
    let t = Temp::new("gone-cut");
    // Cut by `max`: the oldest goes, and is not noted as deleted.
    let seen = Decl { max: Some(2), ..decl("seen", Kind::State, Shape::Set) };
    for (i, w) in ["a", "b", "c"].iter().enumerate() {
        t.1.state_write_at(StateKey { plugin: P, lab: None, key: "seen" }, &seen, Write::Ops { ops: vec![Op::Add(vec![json!(w)])], default: None }, 1, DAY + i as u64).unwrap();
    }
    assert_eq!((t.1.get(P, "seen"), gone(&t.1, "seen")), (json!(["b", "c"]), Value::Null));
    // Brought to a new data version that drops an entry: reshaped, not deleted.
    let marks = decl("marks", Kind::State, Shape::Map);
    let two = Decl { version: 2, ..marks.clone() };
    let key = StateKey { plugin: P, lab: None, key: "marks" };
    let rev = t.1.state_write_at(key, &marks, Write::Set(json!({ "old": 1, "kept": 1 })), 1, DAY).unwrap().rev;
    t.1.state_write_at(key, &two, Write::Upgrade(rev, json!({ "kept": 1 })), 2, 2 * DAY).unwrap();
    assert_eq!(gone(&t.1, "marks"), Value::Null);
    // No more than the latest GONE_MAX are noted.
    let big = decl("big", Kind::State, Shape::Set);
    let key = StateKey { plugin: P, lab: None, key: "big" };
    let all: Vec<Value> = (0..GONE_MAX + 50).map(|i| json!(format!("w{i}"))).collect();
    t.1.state_write_at(key, &big, Write::Set(Value::Array(all[..50].to_vec())), 1, DAY).unwrap();
    t.1.state_write_at(key, &big, Write::Set(Value::Array(all[50..].to_vec())), 1, 2 * DAY).unwrap();
    t.1.state_write_at(key, &big, Write::Set(json!([])), 1, 3 * DAY).unwrap();
    let noted = gone(&t.1, "big");
    assert_eq!(noted.as_object().unwrap().len(), GONE_MAX);
    assert!(noted.get("w0").is_none() && noted.get("w50").is_some(), "the oldest notes went");
}

#[test]
fn the_clock_of_a_key_follows_a_later_one_within_reason() {
    let map = |v: Value| v.as_object().cloned().unwrap();
    let (at, deleted) = (map(json!({ "a": 1_000, "b": 5_000 })), map(json!({ "c": 7_000 })));
    // Behind everything seen: one past the latest. Ahead of it: its own time. Nothing seen: its own.
    assert_eq!(clock(2_000, &[&at, &deleted]), 7_001);
    assert_eq!(clock(2_000, &[&at]), 5_001);
    assert_eq!(clock(9_000, &[&at, &deleted]), 9_000);
    assert_eq!(clock(2_000, &[]), 2_000);
    // The same instant is not later: two writes in one millisecond keep their time.
    assert_eq!(clock(5_000, &[&at]), 5_000);
    // A time further ahead than a clock can honestly be is not followed; the rest still is.
    let wild = map(json!({ "a": 2_000 + AHEAD_MS + 1, "b": 2_000 + AHEAD_MS }));
    assert_eq!(clock(2_000, &[&wild]), 2_000 + AHEAD_MS + 1);
    assert_eq!(clock(2_000, &[&map(json!({ "a": u64::MAX }))]), 2_000);
    // A write after a later time was seen is stamped past it.
    let t = Temp::new("clock");
    let marks = decl("marks", Kind::State, Shape::Map);
    let key = StateKey { plugin: P, lab: None, key: "marks" };
    t.1.state_write_at(key, &marks, Write::Set(json!({ "x": 1 })), 1, 10 * DAY).unwrap();
    t.1.state_write_at(key, &marks, Write::Patch { patch: json!({ "y": 1 }), default: None }, 1, 9 * DAY).unwrap();
    assert_eq!(t.1.snapshot(P).0["@at/marks"], json!({ "x": 10 * DAY, "y": 10 * DAY + 1 }));
}

#[test]
fn an_import_brings_back_what_was_deleted_here() {
    let t = Temp::new("gone-import");
    let known = decl("known", Kind::User, Shape::Set);
    let key = StateKey { plugin: P, lab: None, key: "known" };
    t.1.state_write_at(key, &known, Write::Set(json!(["a", "b"])), 1, DAY).unwrap();
    t.1.state_write_at(key, &known, Write::Ops { ops: vec![Op::Remove(vec![json!("a")])], default: None }, 1, 2 * DAY).unwrap();
    assert_eq!(gone(&t.1, "known"), json!({ "a": 2 * DAY }));
    // A backup from before the delete, restored: the word is back (deleted by mistake, or the
    // user would not restore), and is no longer noted as deleted, so the other computer of a
    // shared folder does not take it out again.
    let (out, _) = t.1.merge_entry(P, "known", &known, &inc(json!(["a", "b"]), json!({ "a": DAY, "b": DAY }), 1), MergeOpts::default()).unwrap();
    assert_eq!(out, Outcome::Merged(Counts { added: 1, ..Counts::default() }));
    assert_eq!((t.1.get(P, "known"), gone(&t.1, "known")), (json!(["b", "a"]), Value::Null));
}

#[test]
fn a_piece_named_as_a_path_is_neither_read_nor_deleted() {
    let t = Temp::new("piece-path");
    let map = decl("hist", Kind::User, Shape::Map);
    let value: Map<String, Value> = (0..3000).map(|i| (format!("d{i:05}"), json!({ "pad": "p".repeat(80) }))).collect();
    t.1.state_write(P, None, "hist", &map, Write::Set(Value::Object(value)), 1).unwrap();
    let dir = t.0.join("data").join(P);
    // A file of someone else's, outside the plugin's folder, and the group file naming it as a piece.
    let outside = t.0.join("data").join("prefs.json");
    std::fs::write(&outside, r#"{"secret":"of another"}"#).unwrap();
    let piece = folder(&t, P).2[0].clone();
    let group = std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.path()).find(|p| std::fs::read_to_string(p).is_ok_and(|s| s.contains(&piece) && s.contains("\"pieces\""))).unwrap();
    let text = std::fs::read_to_string(&group).unwrap();
    for path in ["../prefs.json", "..\\\\prefs.json"] {
        std::fs::write(&group, text.replace(&piece, path)).unwrap();
        let s = t.reopen();
        // Not read into the plugin's value, and a write does not go through to delete it.
        assert!(!s.get(P, "hist").to_string().contains("of another"), "{path}");
        let _ = s.state_write(P, None, "hist", &map, Write::Set(json!({ "a": 1 })), 1);
        assert!(outside.is_file(), "{path}");
    }
}
