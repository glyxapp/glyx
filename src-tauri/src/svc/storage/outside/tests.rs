//! Two computers on one synced data folder: two stores on one folder stand for them, and a file
//! copied in for what the sync client brings.

use super::*;

const P: &str = "glyx.test";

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

/// Two stores on one data folder, removed again when the test ends.
struct Two {
    dir: PathBuf,
    a: Storage,
    b: Storage,
}

impl Two {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("glyx-outside-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        Two { a: Storage::new(dir.clone()), b: Storage::new(dir.clone()), dir }
    }

    /// A third store on the folder, which reads it as it is now.
    fn open(&self) -> Storage {
        Storage::new(self.dir.clone())
    }

    /// The plugin's folder.
    fn folder(&self) -> PathBuf {
        self.dir.join("data").join(P)
    }

    fn declare(&self, decls: &[Decl]) {
        for s in [&self.a, &self.b] {
            s.declare(HashMap::from([(P.to_string(), decls.to_vec())]));
        }
    }

    /// Another computer that has the folder as it is now, in a folder of its own (before the
    /// sync client brings the two together again).
    fn fork(&self, decls: &[Decl]) -> Fork {
        let dir = self.dir.with_extension("other");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("data").join(P)).unwrap();
        for e in std::fs::read_dir(self.folder()).unwrap().flatten() {
            std::fs::copy(e.path(), dir.join("data").join(P).join(e.file_name())).unwrap();
        }
        let s = Storage::new(dir.clone());
        s.declare(HashMap::from([(P.to_string(), decls.to_vec())]));
        Fork { dir, s }
    }
}

impl Drop for Two {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

struct Fork {
    dir: PathBuf,
    s: Storage,
}

impl Fork {
    fn folder(&self) -> PathBuf {
        self.dir.join("data").join(P)
    }
}

impl Drop for Fork {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

/// What the pages were told.
type Heard = Arc<Mutex<Vec<(String, Written)>>>;

fn hear(s: &Storage) -> Heard {
    let heard = Heard::default();
    let to = heard.clone();
    s.on_outside(Box::new(move |plugin, _, changed| {
        assert_eq!(plugin, P);
        to.lock().unwrap().extend(changed.iter().cloned());
    }));
    heard
}

/// The other computer writes a moment later: a file's time on disk tells two writes apart, and
/// two in one tick of the clock would not differ.
fn later() {
    std::thread::sleep(Duration::from_millis(30));
}

/// What the watcher does when `file` of the plugin's folder changed, and the saving thread's
/// turn after it.
fn noticed(s: &Storage, t: &Two, file: &str) {
    s.note_path(&t.folder().join(file), true);
    s.settle(None);
}

/// A key in the shard of `like` (or, `same` false, in another), named `<prefix><n>`.
fn key_in(prefix: &str, like: &str, same: bool) -> String {
    (0..).map(|i| format!("{prefix}{i}")).find(|k| (disk::shard_of(k) == disk::shard_of(like)) == same).unwrap()
}

fn shard_of(key: &str) -> String {
    disk::shard_name(disk::shard_of(key))
}

/// How many times the store asked the disk what a file is, and how many files it read.
fn counts(s: &Storage) -> (usize, usize) {
    s.slot(P).lock().unwrap().open.get(&(Doc::Data, P.to_string())).unwrap().layout.as_ref().unwrap().counts()
}

fn add(word: &str) -> Write {
    Write::Ops { ops: vec![Op::Add(vec![json!(word)])], default: None }
}

fn has(set: &Value, word: &str) -> bool {
    set.as_array().is_some_and(|a| a.iter().any(|x| x == word))
}

/// Stands in for a file that is there but cannot be read now (the sync client holds it): a
/// folder in its place. Returns what it held, to put back.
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
fn a_write_keeps_what_the_other_computer_wrote_in_the_same_shard() {
    let t = Two::new("shard");
    let y = key_in("y", "x", true);
    t.a.set(P, "x", json!(1)).unwrap();
    t.a.set(P, &y, json!(1)).unwrap();
    // B has read the shard; A changes x in it; B writes y, which rewrites the shard.
    assert_eq!((t.b.get(P, "x"), t.b.get(P, &y)), (json!(1), json!(1)));
    later();
    t.a.set(P, "x", json!(2)).unwrap();
    later();
    t.b.set(P, &y, json!(9)).unwrap();
    assert_eq!(t.b.get(P, "x"), json!(2));
    let disk = t.open();
    assert_eq!((disk.get(P, "x"), disk.get(P, &y)), (json!(2), json!(9)));
    // And the other way round: A, which last read the shard before B wrote it.
    later();
    t.a.set(P, "x", json!(3)).unwrap();
    assert_eq!(t.a.get(P, &y), json!(9));
    let disk = t.open();
    assert_eq!((disk.get(P, "x"), disk.get(P, &y)), (json!(3), json!(9)));
}

#[test]
fn a_write_keeps_what_the_other_computer_wrote_in_a_key_file() {
    let t = Two::new("own");
    let words = decl("words", Kind::User, Shape::Set);
    t.declare(std::slice::from_ref(&words));
    let base: Vec<Value> = (0..600).map(|i| json!(format!("word-{i:04}"))).collect();
    t.a.state_write(P, None, "words", &words, Write::Set(json!(base)), 1).unwrap();
    assert!(t.folder().join(disk::file_name("words")).is_file());
    assert_eq!(t.b.state_load(P, None, "words", &words).unwrap().value.as_array().unwrap().len(), 600);
    later();
    let a = t.a.state_write(P, None, "words", &words, add("from-a"), 1).unwrap();
    later();
    // B adds to what it read before A's change: the file A wrote is taken in first.
    let b = t.b.state_write(P, None, "words", &words, add("from-b"), 1).unwrap();
    assert!(has(&b.value, "from-a") && has(&b.value, "from-b") && b.rev > a.rev);
    let disk = t.open().get(P, "words");
    assert!(has(&disk, "from-a") && has(&disk, "from-b") && disk.as_array().unwrap().len() == 602);
}

#[test]
fn a_key_file_that_comes_after_the_folder_was_listed_is_found() {
    let t = Two::new("late");
    let words = decl("words", Kind::User, Shape::Set);
    t.declare(std::slice::from_ref(&words));
    t.a.set(P, "seed", json!(1)).unwrap();
    // B lists the folder, and asks for keys that are not there yet.
    assert_eq!((t.b.get(P, "seed"), t.b.get(P, "late"), t.b.get(P, "words")), (json!(1), Value::Null, Value::Null));
    later();
    let big = json!("l".repeat(disk::SMALL));
    t.a.set(P, "late", big.clone()).unwrap();
    let base: Vec<Value> = (0..600).map(|i| json!(format!("word-{i:04}"))).collect();
    t.a.state_write(P, None, "words", &words, Write::Set(json!(base)), 1).unwrap();
    // The watcher's mark: B knows the file from then on.
    noticed(&t.b, &t, &disk::file_name("late"));
    assert_eq!(t.b.get(P, "late"), big);
    t.b.set(P, "seed", json!(2)).unwrap();
    assert_eq!(t.open().get(P, "late"), big);
    // With no mark at all: a write of the key itself looks for its file first.
    let b = t.b.state_write(P, None, "words", &words, add("from-b"), 1).unwrap();
    assert_eq!(b.value.as_array().unwrap().len(), 601);
    assert_eq!(t.open().get(P, "words").as_array().unwrap().len(), 601);
}

#[test]
fn a_change_from_outside_reaches_memory_and_the_pages_without_a_write() {
    let t = Two::new("told");
    let note = decl("note", Kind::User, Shape::Value);
    t.declare(std::slice::from_ref(&note));
    let heard = hear(&t.b);
    t.a.state_write(P, None, "note", &note, Write::Set(json!("one")), 1).unwrap();
    let had = t.b.state_load(P, None, "note", &note).unwrap();
    assert_eq!(had.value, json!("one"));
    later();
    let a = t.a.state_write(P, None, "note", &note, Write::Set(json!("two")), 1).unwrap();
    noticed(&t.b, &t, &shard_of("note"));
    let now = t.b.state_load(P, None, "note", &note).unwrap();
    assert_eq!((now.value, now.rev, &now.epoch), (json!("two"), a.rev, &had.epoch));
    let heard = heard.lock().unwrap();
    assert_eq!(heard.len(), 1, "{heard:?}");
    assert_eq!(heard[0], ("note".to_string(), Written { rev: a.rev, epoch: had.epoch.clone(), value: json!("two"), v: 1 }));
    assert!(heard[0].1.rev >= had.rev);
}

#[test]
fn a_change_here_not_saved_yet_merges_with_one_from_outside() {
    let t = Two::new("merge");
    let known = decl("known", Kind::State, Shape::Set);
    let marks = decl("marks", Kind::State, Shape::Map);
    let todo = decl("todo", Kind::State, Shape::List);
    let theme = decl("theme", Kind::State, Shape::Value);
    t.declare(&[known.clone(), marks.clone(), todo.clone(), theme.clone()]);
    let heard = hear(&t.b);
    let insert = |id: &str| Write::Ops { ops: vec![Op::Insert { item: json!({ "id": id, "text": id }), at: At::End }], default: None };
    let patch = |k: &str| Write::Patch { patch: json!({ k: { "by": k } }), default: None };
    t.a.state_write(P, None, "known", &known, Write::Set(json!(["base"])), 1).unwrap();
    t.a.state_write(P, None, "marks", &marks, Write::Set(json!({ "base": { "by": "base" } })), 1).unwrap();
    t.a.state_write(P, None, "todo", &todo, Write::Set(json!([{ "id": "base", "text": "base" }])), 1).unwrap();
    t.a.state_write(P, None, "theme", &theme, Write::Set(json!("auto")), 1).unwrap();
    t.a.flush().unwrap();
    for (k, d) in [("known", &known), ("marks", &marks), ("todo", &todo), ("theme", &theme)] {
        assert_eq!(t.b.state_load(P, None, k, d).unwrap().rev, 1);
    }
    // B changes each; a batched kind waits a moment for its save. Meanwhile A changes each too.
    let mine = [
        t.b.state_write(P, None, "known", &known, add("b"), 1).unwrap().rev,
        t.b.state_write(P, None, "marks", &marks, patch("b"), 1).unwrap().rev,
        t.b.state_write(P, None, "todo", &todo, insert("b"), 1).unwrap().rev,
        t.b.state_write(P, None, "theme", &theme, Write::Set(json!("dark")), 1).unwrap().rev,
    ];
    later();
    let theirs = [
        t.a.state_write(P, None, "known", &known, add("a"), 1).unwrap().rev,
        t.a.state_write(P, None, "marks", &marks, patch("a"), 1).unwrap().rev,
        t.a.state_write(P, None, "todo", &todo, insert("a"), 1).unwrap().rev,
        t.a.state_write(P, None, "theme", &theme, Write::Set(json!("light")), 1).unwrap().rev,
    ];
    t.a.flush().unwrap();
    later();
    t.b.flush().unwrap();
    t.b.settle(None);
    let ids = |v: &Value| -> Vec<String> { v.as_array().unwrap().iter().map(|x| x["id"].as_str().unwrap().to_string()).collect() };
    let check = |s: &Storage, who: &str| {
        let v = s.state_load(P, None, "known", &known).unwrap();
        assert!(has(&v.value, "base") && has(&v.value, "a") && has(&v.value, "b"), "{who}: {}", v.value);
        assert!(v.rev > mine[0].max(theirs[0]), "{who}");
        let v = s.state_load(P, None, "marks", &marks).unwrap();
        assert_eq!(v.value, json!({ "base": { "by": "base" }, "b": { "by": "b" }, "a": { "by": "a" } }), "{who}");
        assert!(v.rev > mine[1].max(theirs[1]), "{who}");
        let v = s.state_load(P, None, "todo", &todo).unwrap();
        let mut list = ids(&v.value);
        list.sort();
        assert_eq!(list, ["a", "b", "base"], "{who}");
        assert!(v.rev > mine[2].max(theirs[2]), "{who}");
        // A plain value cannot merge: this computer's, not saved yet, is the later one and stays.
        let v = s.state_load(P, None, "theme", &theme).unwrap();
        assert_eq!(v.value, json!("dark"), "{who}");
        assert!(v.rev > mine[3].max(theirs[3]), "{who}");
    };
    check(&t.b, "in B");
    check(&t.open(), "on disk");
    let mut keys: Vec<String> = heard.lock().unwrap().iter().map(|(k, _)| k.clone()).collect();
    keys.sort();
    assert_eq!(keys, ["known", "marks", "theme", "todo"]);
    assert!(heard.lock().unwrap().iter().all(|(k, w)| k != "known" || (has(&w.value, "a") && has(&w.value, "b"))));
    // A, with nothing of its own waiting, takes B's merged values as they are.
    t.a.note_plugin(P);
    t.a.settle(None);
    check(&t.a, "in A");
}

#[test]
fn a_key_deleted_outside_goes_unless_it_changed_here() {
    let t = Two::new("gone");
    let own = |name: &str| Decl { scope: Scope::Widget, ..decl(name, Kind::State, Shape::Value) };
    let (note, seen) = (own("note"), own("seen"));
    t.declare(&[note.clone(), seen.clone()]);
    let heard = hear(&t.b);
    t.a.set(P, "gone", json!(1)).unwrap();
    t.a.set(P, "stay", json!(1)).unwrap();
    t.a.state_write(P, None, "@w/w1/note", &note, Write::Set(json!("theirs")), 1).unwrap();
    t.a.state_write(P, None, "@w/w1/seen", &seen, Write::Set(json!(1)), 1).unwrap();
    t.a.flush().unwrap();
    assert_eq!((t.b.get(P, "gone"), t.b.get(P, "stay")), (json!(1), json!(1)));
    assert_eq!(t.b.state_load(P, None, "@w/w1/seen", &seen).unwrap().rev, 1);
    // B changes one of the widget's keys and has not saved it when A removes the widget.
    assert_eq!(t.b.state_write(P, None, "@w/w1/note", &note, Write::Set(json!("mine")), 1).unwrap().rev, 2);
    later();
    t.a.delete(P, "gone").unwrap();
    t.a.trash_widget(P, "w1", &json!({ "plugin": P }), 0).unwrap();
    t.a.flush().unwrap();
    assert_eq!(t.open().get(P, "@w/w1/note"), Value::Null);
    later();
    t.b.note_plugin(P);
    t.b.settle(None);
    assert_eq!((t.b.get(P, "gone"), t.b.get(P, "stay")), (Value::Null, json!(1)));
    // The key it did not change is gone here too, and its pages are told, a revision higher.
    assert_eq!(t.b.state_load(P, None, "@w/w1/seen", &seen).unwrap().value, Value::Null);
    let told: Vec<(String, Value, u64)> = heard.lock().unwrap().iter().map(|(k, w)| (k.clone(), w.value.clone(), w.rev)).collect();
    assert_eq!(told, [("@w/w1/seen".to_string(), Value::Null, 2)]);
    // The one it changed stays, and is saved again.
    t.b.flush().unwrap();
    assert_eq!(t.b.get(P, "@w/w1/note"), json!("mine"));
    assert_eq!(t.open().get(P, "@w/w1/note"), json!("mine"));
    // The next write of the key that went goes on above what its pages saw.
    assert_eq!(t.b.state_write(P, None, "@w/w1/seen", &seen, Write::Set(json!(2)), 1).unwrap().rev, 3);
}

#[test]
fn a_plugin_cleared_on_the_other_computer_starts_over_here() {
    let t = Two::new("cleared");
    let note = decl("note", Kind::User, Shape::Value);
    let mark = decl("mark", Kind::State, Shape::Value);
    t.declare(&[note.clone(), mark.clone()]);
    let heard = hear(&t.b);
    for text in ["one", "one more", "and one more"] {
        t.a.state_write(P, None, "note", &note, Write::Set(json!(text)), 1).unwrap();
    }
    t.a.state_write(P, None, "mark", &mark, Write::Set(json!(1)), 1).unwrap();
    t.a.flush().unwrap();
    let had = t.b.state_load(P, None, "note", &note).unwrap();
    assert_eq!(had.rev, 3);
    // A change of B's waits to be saved when A deletes everything of the plugin and starts again.
    t.b.state_write(P, None, "mark", &mark, Write::Set(json!(5)), 1).unwrap();
    later();
    t.a.clear(P).unwrap();
    let again = t.a.state_write(P, None, "note", &note, Write::Set(json!("two")), 1).unwrap();
    assert!(again.epoch != had.epoch && again.rev == 1);
    later();
    t.b.note_plugin(P);
    t.b.settle(None);
    // The other computer's epoch and its value, whatever the revision was here.
    let now = t.b.state_load(P, None, "note", &note).unwrap();
    assert_eq!((now.value, now.rev, &now.epoch), (json!("two"), 1, &again.epoch));
    let told = heard.lock().unwrap().iter().find(|(k, _)| k == "note").map(|(_, w)| w.clone()).unwrap();
    assert_eq!((told.value, told.rev, &told.epoch), (json!("two"), 1, &again.epoch));
    // What B had not saved is not lost: saved under the new epoch.
    t.b.flush().unwrap();
    let disk = t.open();
    let saved = disk.state_load(P, None, "mark", &mark).unwrap();
    assert_eq!((saved.value, &saved.epoch), (json!(5), &again.epoch));
    assert_eq!(disk.get(P, "note"), json!("two"));
}

/// The names a sync client gives the copy it keeps of `name` when two computers wrote it.
fn conflict_names(name: &str) -> [(&'static str, String); 4] {
    let stem = name.strip_suffix(".json").unwrap();
    [
        ("onedrive", format!("{stem}-DESKTOP-AB12CD3.json")),
        ("dropbox", format!("{stem} (DESKTOP-AB12CD3's conflicted copy 2026-11-24).json")),
        ("gdrive", format!("{stem} (1).json")),
        ("syncthing", format!("{stem}.sync-conflict-20261124-101500-ABCDEFG.json")),
    ]
}

/// A key's own file written on two computers: this one's stays, the other's comes as `copy`.
fn a_copy_of_a_key_file(tag: &str, copy: &str, read_whole: bool) {
    let t = Two::new(&format!("copy-own-{tag}"));
    let words = decl("words", Kind::User, Shape::Set);
    t.declare(std::slice::from_ref(&words));
    let heard = hear(&t.b);
    let base: Vec<Value> = (0..600).map(|i| json!(format!("word-{i:04}"))).collect();
    t.a.state_write(P, None, "words", &words, Write::Set(json!(base)), 1).unwrap();
    let other = t.fork(std::slice::from_ref(&words));
    other.s.state_write(P, None, "words", &words, add("from-c"), 1).unwrap();
    later();
    t.b.state_write(P, None, "words", &words, add("from-b"), 1).unwrap();
    let name = disk::file_name("words");
    std::fs::copy(other.folder().join(&name), t.folder().join(copy)).unwrap();
    // Never read as the key's file, by a store that reads the whole folder either.
    let fresh = t.open();
    fresh.snapshot(P);
    let v = fresh.get(P, "words");
    assert!(has(&v, "from-b") && !has(&v, "from-c"), "{tag}");
    // The watcher's mark (a copy named like a key's file is known for one once the folder is
    // read whole, as Settings and the daily sweeps do), and the saving thread's turn.
    if read_whole {
        t.b.snapshot(P);
    }
    noticed(&t.b, &t, copy);
    let v = t.b.get(P, "words");
    assert!(has(&v, "from-b") && has(&v, "from-c") && v.as_array().unwrap().len() == 602, "{tag}");
    assert!(heard.lock().unwrap().iter().any(|(k, w)| k == "words" && has(&w.value, "from-c") && has(&w.value, "from-b")), "{tag}");
    // Saved, and the copy out of the way under a name no listing takes: kept, not deleted.
    assert!(!t.folder().join(copy).exists(), "{tag}");
    assert!(t.folder().join(format!("{copy}.merged")).is_file(), "{tag}");
    let v = t.open().get(P, "words");
    assert!(has(&v, "from-b") && has(&v, "from-c"), "{tag}");
    // A store that read the key before all this writes it: on top of the merged value.
    later();
    let a = t.a.state_write(P, None, "words", &words, add("from-a"), 1).unwrap();
    assert!(has(&a.value, "from-a") && has(&a.value, "from-b") && has(&a.value, "from-c"), "{tag}");
}

#[test]
fn a_conflicted_copy_of_a_key_file_is_merged_in_and_set_aside() {
    for (tag, copy) in conflict_names(&disk::file_name("words")) {
        a_copy_of_a_key_file(tag, &copy, false);
    }
    // OneDrive on a computer whose name is all lowercase: the copy's name is one a key's file
    // could have, and only its content says it is not that key's. Told by the watcher's mark
    // alone, as by a look at the whole folder.
    a_copy_of_a_key_file("onedrive-lower", "k_words-desktop-ab12cd3.json", false);
    a_copy_of_a_key_file("onedrive-lower-whole", "k_words-desktop-ab12cd3.json", true);
}

#[test]
fn a_file_replaced_with_its_size_and_time_kept_is_seen() {
    let t = Two::new("same-stamp");
    let note = decl("note", Kind::User, Shape::Value);
    t.declare(std::slice::from_ref(&note));
    let heard = hear(&t.b);
    t.a.state_write(P, None, "note", &note, Write::Set(json!("one")), 1).unwrap();
    assert_eq!(t.b.state_load(P, None, "note", &note).unwrap().value, json!("one"));
    // The other computer's file, as a sync client brings it: as many bytes, the time it had (a
    // client keeps the other computer's, and a FAT drive keeps two seconds), renamed over.
    let shard = t.folder().join(shard_of("note"));
    let before = std::fs::metadata(&shard).unwrap();
    let bytes = String::from_utf8(std::fs::read(&shard).unwrap()).unwrap().replace("\"one\"", "\"two\"");
    let tmp = t.folder().join("s_sync.tmp");
    std::fs::write(&tmp, &bytes).unwrap();
    std::fs::File::options().write(true).open(&tmp).unwrap().set_modified(before.modified().unwrap()).unwrap();
    std::fs::rename(&tmp, &shard).unwrap();
    let after = std::fs::metadata(&shard).unwrap();
    assert_eq!((after.len(), after.modified().unwrap()), (before.len(), before.modified().unwrap()));
    noticed(&t.b, &t, &shard_of("note"));
    assert_eq!(t.b.state_load(P, None, "note", &note).unwrap().value, json!("two"));
    assert!(heard.lock().unwrap().iter().any(|(k, w)| k == "note" && w.value == json!("two")));
}

#[test]
fn what_changed_before_the_watcher_began_is_looked_at_when_it_does() {
    let t = Two::new("watch-late");
    let note = decl("note", Kind::User, Shape::Value);
    t.declare(std::slice::from_ref(&note));
    let b = Arc::new(t.open());
    b.declare(HashMap::from([(P.to_string(), vec![note.clone()])]));
    let heard = hear(&b);
    let mut turns = Turns::new();
    let t0 = Instant::now();
    // No data folder yet: nothing to watch.
    turns.turn(&b, t0);
    assert!(!turns.watching);
    // B writes first, which makes the folder; the other computer's change comes right after,
    // before the watcher is up, so the watcher never says it.
    b.state_write(P, None, "note", &note, Write::Set(json!("one")), 1).unwrap();
    later();
    let a = t.a.state_write(P, None, "note", &note, Write::Set(json!("two")), 1).unwrap();
    // The turn that starts the watcher looks at everything at once, not a minute later.
    turns.turn(&b, t0 + POLL);
    assert!(turns.watching);
    assert_eq!(b.state_load(P, None, "note", &note).unwrap().value, json!("two"));
    assert!(heard.lock().unwrap().iter().any(|(k, w)| k == "note" && w.value == json!("two") && w.rev >= a.rev), "{:?}", heard.lock().unwrap());
}

#[test]
fn a_plugin_out_of_memory_has_its_pages_told_what_changed() {
    let t = Two::new("left");
    let note = decl("note", Kind::User, Shape::Value);
    let mark = decl("mark", Kind::User, Shape::Value);
    t.declare(&[note.clone(), mark.clone()]);
    let heard = hear(&t.b);
    t.a.state_write(P, None, "note", &note, Write::Set(json!("one")), 1).unwrap();
    t.a.state_write(P, None, "mark", &mark, Write::Set(json!(1)), 1).unwrap();
    let seen = t.b.state_load(P, None, "note", &note).unwrap();
    t.b.state_load(P, None, "mark", &mark).unwrap();
    // B's page shows the note, and nothing used the plugin for a while: its data leaves memory.
    t.b.unload_idle(Instant::now() + IDLE + Duration::from_secs(1));
    assert!(!t.b.slot(P).lock().unwrap().open.contains_key(&(Doc::Data, P.to_string())));
    later();
    t.a.state_write(P, None, "note", &note, Write::Set(json!("two")), 1).unwrap();
    noticed(&t.b, &t, &shard_of("note"));
    let told = heard.lock().unwrap().clone();
    assert_eq!(told.len(), 1, "only what changed: {told:?}");
    assert_eq!((told[0].0.as_str(), &told[0].1.value, &told[0].1.epoch), ("note", &json!("two"), &seen.epoch));
    assert!(told[0].1.rev > seen.rev);
    // Once more, found as the plugin is used again rather than by the watcher.
    heard.lock().unwrap().clear();
    t.b.unload_idle(Instant::now() + IDLE + Duration::from_secs(1));
    later();
    let a = t.a.state_write(P, None, "mark", &mark, Write::Set(json!(2)), 1).unwrap();
    assert_eq!(t.b.state_load(P, None, "note", &note).unwrap().value, json!("two"));
    t.b.settle(None);
    let told = heard.lock().unwrap().clone();
    assert!(told.iter().any(|(k, w)| k == "mark" && w.value == json!(2) && w.rev == a.rev), "{told:?}");
    assert!(!told.iter().any(|(k, _)| k == "note"), "{told:?}");
}

/// A key's file with a value of many pieces, changed on two computers in two parts: the other
/// computer's file still names a piece this one deleted when it changed its part.
fn pieces_changed_on_two(tag: &str, as_copy: bool) {
    let t = Two::new(&format!("pieces-{tag}"));
    let hist = decl("hist", Kind::User, Shape::Map);
    t.declare(std::slice::from_ref(&hist));
    let heard = hear(&t.b);
    let pad = json!({ "pad": "p".repeat(80) });
    let value: Map<String, Value> = (0..3000).map(|i| (format!("d{i:05}"), pad.clone())).collect();
    t.a.state_write(P, None, "hist", &hist, Write::Set(Value::Object(value)), 1).unwrap();
    assert_eq!(t.b.get(P, "hist").as_object().map(Map::len), Some(3000));
    let pieces = |dir: &Path| -> BTreeSet<String> { std::fs::read_dir(dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).filter(|n| n.contains('~')).collect() };
    let base = pieces(&t.folder());
    let patch = |k: &str, v: &str| Write::Patch { patch: json!({ k: { "pad": v } }), default: None };
    let other = t.fork(std::slice::from_ref(&hist));
    other.s.state_write(P, None, "hist", &hist, patch("d00100", "from c"), 1).unwrap();
    later();
    t.b.state_write(P, None, "hist", &hist, patch("d02900", "from b"), 1).unwrap();
    // The sync client brings the other computer's new pieces, and its key file: beside B's as a
    // conflicted copy, or in its place. The piece B deleted stays deleted (it went there too).
    let name = disk::file_name("hist");
    let gone: Vec<String> = base.difference(&pieces(&t.folder())).cloned().collect();
    assert!(!gone.is_empty());
    for n in pieces(&other.folder()).difference(&base) {
        std::fs::copy(other.folder().join(n), t.folder().join(n)).unwrap();
    }
    let target = if as_copy { format!("{}-DESKTOP-C.json", name.strip_suffix(".json").unwrap()) } else { name.clone() };
    std::fs::copy(other.folder().join(&name), t.folder().join(&target)).unwrap();
    noticed(&t.b, &t, &target);
    // Both parts, and nothing of the 3000 lost; the pages hear it; nothing waits.
    let check = |v: Value, who: &str| {
        assert_eq!((&v["d00100"]["pad"], &v["d02900"]["pad"]), (&json!("from c"), &json!("from b")), "{tag} {who}");
        assert_eq!(v.as_object().map(Map::len), Some(3000), "{tag} {who}");
    };
    check(t.b.get(P, "hist"), "in B");
    assert!(heard.lock().unwrap().iter().any(|(k, w)| k == "hist" && w.value["d00100"]["pad"] == json!("from c")), "{tag}");
    t.b.flush().unwrap();
    check(t.open().get(P, "hist"), "on disk");
    if as_copy {
        assert!(!t.folder().join(&target).exists() && t.folder().join(format!("{target}.merged")).is_file(), "{tag}");
    }
    // And the key takes writes.
    t.b.state_write(P, None, "hist", &hist, patch("d00001", "later"), 1).unwrap();
    assert_eq!(t.open().get(P, "hist")["d00001"]["pad"], json!("later"), "{tag}");
}

#[test]
fn a_big_value_changed_on_two_computers_merges_though_a_piece_it_names_is_gone() {
    pieces_changed_on_two("copy", true);
    pieces_changed_on_two("replaced", false);
}

/// A shard written on two computers: this one's stays, the other's comes as `copy`.
fn a_copy_of_a_shard(tag: &str, copy: &str) {
    let t = Two::new(&format!("copy-shard-{tag}"));
    let tags = decl("tags", Kind::User, Shape::Set);
    t.declare(std::slice::from_ref(&tags));
    let (mine, theirs, only) = (key_in("mine", "tags", true), key_in("theirs", "tags", true), key_in("only", "tags", true));
    t.a.state_write(P, None, "tags", &tags, Write::Set(json!(["base"])), 1).unwrap();
    t.a.set(P, &mine, json!("base")).unwrap();
    t.a.set(P, &theirs, json!("base")).unwrap();
    let other = t.fork(std::slice::from_ref(&tags));
    other.s.state_write(P, None, "tags", &tags, add("from-c"), 1).unwrap();
    other.s.set(P, &mine, json!("c, earlier")).unwrap();
    other.s.set(P, &only, json!("c only")).unwrap();
    later();
    t.b.state_write(P, None, "tags", &tags, add("from-b"), 1).unwrap();
    t.b.set(P, &mine, json!("b, later")).unwrap();
    t.b.set(P, &theirs, json!("b, earlier")).unwrap();
    later();
    other.s.set(P, &theirs, json!("c, later")).unwrap();
    std::fs::copy(other.folder().join(shard_of("tags")), t.folder().join(copy)).unwrap();
    // Not one of the folder's shards: a store reading the folder does not take it for one.
    let fresh = t.open();
    fresh.snapshot(P);
    assert!(!has(&fresh.get(P, "tags"), "from-c") && fresh.get(P, &only).is_null(), "{tag}");
    noticed(&t.b, &t, copy);
    let check = |s: &Storage, who: &str| {
        let v = s.get(P, "tags");
        // A declared state merges; of a key no state declares, the one written later stays; a
        // key only the other computer has comes in.
        assert!(has(&v, "base") && has(&v, "from-b") && has(&v, "from-c"), "{tag} {who}: {v}");
        assert_eq!((s.get(P, &mine), s.get(P, &theirs), s.get(P, &only)), (json!("b, later"), json!("c, later"), json!("c only")), "{tag} {who}");
    };
    check(&t.b, "in B");
    assert!(!t.folder().join(copy).exists() && t.folder().join(format!("{copy}.merged")).is_file(), "{tag}");
    check(&t.open(), "on disk");
    // A store that read the shard before all this writes another key of it: the shard is not
    // written over with what it read then.
    later();
    t.a.set(P, &mine, json!("a")).unwrap();
    assert_eq!(t.open().get(P, &mine), json!("a"), "{tag}");
    assert!(has(&t.open().get(P, "tags"), "from-c") && has(&t.open().get(P, "tags"), "from-b"), "{tag}");
    assert_eq!(t.open().get(P, &only), json!("c only"), "{tag}");
}

#[test]
fn a_conflicted_copy_of_a_shard_is_merged_in_and_set_aside() {
    for (tag, copy) in conflict_names(&shard_of("tags")) {
        a_copy_of_a_shard(tag, &copy);
    }
}

#[test]
fn a_file_that_cannot_be_read_when_looked_at_blocks_only_what_it_holds() {
    let t = Two::new("held");
    let z = key_in("z", "x", false);
    t.a.set(P, "x", json!(1)).unwrap();
    t.a.set(P, &z, json!(1)).unwrap();
    assert_eq!((t.b.get(P, "x"), t.b.get(P, &z)), (json!(1), json!(1)));
    later();
    t.a.set(P, "x", json!(2)).unwrap();
    // The sync client still holds the shard it is bringing.
    let shard = t.folder().join(shard_of("x"));
    let held = make_unreadable(&shard);
    noticed(&t.b, &t, &shard_of("x"));
    // What B had of it stays, and nothing of it is written; the other shard goes on.
    assert_eq!(t.b.get(P, "x"), json!(1));
    assert_eq!(t.b.set(P, "x", json!(5)).unwrap_err().code, "READ_ONLY");
    t.b.set(P, &z, json!(7)).unwrap();
    t.b.flush().unwrap();
    assert!(shard.is_dir());
    // Readable: what the other computer wrote is there, and the key takes writes again.
    make_readable(&shard, &held);
    noticed(&t.b, &t, &shard_of("x"));
    assert_eq!(t.b.get(P, "x"), json!(2));
    t.b.set(P, "x", json!(5)).unwrap();
    let disk = t.open();
    assert_eq!((disk.get(P, "x"), disk.get(P, &z)), (json!(5), json!(7)));
}

#[test]
fn the_stores_own_writes_cause_no_reading_and_tell_no_page() {
    let t = Two::new("own-writes");
    let note = decl("note", Kind::User, Shape::Value);
    let words = decl("words", Kind::User, Shape::Set);
    t.declare(&[note.clone(), words.clone()]);
    let heard = hear(&t.b);
    let base: Vec<Value> = (0..600).map(|i| json!(format!("word-{i:04}"))).collect();
    t.b.state_write(P, None, "words", &words, Write::Set(json!(base)), 1).unwrap();
    t.b.state_write(P, None, "note", &note, Write::Set(json!("one")), 1).unwrap();
    t.b.state_write(P, None, "note", &note, Write::Set(json!("two")), 1).unwrap();
    let read = counts(&t.b).1;
    // The watcher says each file the store wrote (and the `.tmp` it wrote it through).
    for file in [shard_of("note"), disk::file_name("words"), disk::META_FILE.to_string(), format!("{}.tmp", shard_of("note"))] {
        t.b.note_path(&t.folder().join(file), true);
    }
    t.b.settle(None);
    // And the look at the whole folder that comes every minute.
    t.b.note_plugin(P);
    t.b.settle(None);
    assert_eq!(counts(&t.b).1, read);
    assert!(heard.lock().unwrap().is_empty());
    assert_eq!(t.b.get(P, "note"), json!("two"));
}

#[test]
fn a_write_asks_the_disk_about_the_files_it_replaces_and_a_read_about_none() {
    let t = Two::new("stats");
    let note = decl("note", Kind::User, Shape::Value);
    t.b.state_write(P, None, "note", &note, Write::Set(json!("one")), 1).unwrap();
    let before = counts(&t.b);
    // Two when it begins (the key's shard, and the name its own file would have), one after
    // the shard is replaced; no file is read, and the folder is not listed.
    t.b.state_write(P, None, "note", &note, Write::Set(json!("two")), 1).unwrap();
    let after = counts(&t.b);
    assert_eq!((after.0 - before.0, after.1 - before.1), (3, 0));
    t.b.set(P, "loose", json!(1)).unwrap();
    let before = counts(&t.b);
    t.b.set(P, "loose", json!(2)).unwrap();
    assert_eq!(counts(&t.b).0 - before.0, 3);
    // A read of a key in memory asks nothing.
    let before = counts(&t.b);
    assert_eq!(t.b.state_load(P, None, "note", &note).unwrap().value, json!("two"));
    assert_eq!(t.b.get(P, "loose"), json!(2));
    assert_eq!(counts(&t.b), before);
}

#[test]
fn a_folder_that_comes_for_a_plugin_with_none_is_read() {
    let t = Two::new("first");
    let note = decl("note", Kind::User, Shape::Value);
    let mark = decl("mark", Kind::User, Shape::Value);
    t.declare(&[note.clone(), mark.clone()]);
    let heard = hear(&t.b);
    // B's page opens the state before the other computer's folder is there.
    assert_eq!(t.b.state_load(P, None, "note", &note).unwrap().value, Value::Null);
    later();
    let a = t.a.state_write(P, None, "note", &note, Write::Set(json!("hello")), 1).unwrap();
    t.b.note_plugin(P);
    t.b.settle(None);
    let now = t.b.state_load(P, None, "note", &note).unwrap();
    assert_eq!((now.value, now.rev, &now.epoch), (json!("hello"), a.rev, &a.epoch));
    assert!(heard.lock().unwrap().iter().any(|(k, w)| k == "note" && w.value == json!("hello") && w.epoch == a.epoch));
    // With no mark: the first write here finds the folder rather than writing one over it.
    let o = Two::new("first-write");
    o.declare(&[note.clone(), mark.clone()]);
    assert_eq!(o.b.state_load(P, None, "note", &note).unwrap().value, Value::Null);
    o.a.state_write(P, None, "note", &note, Write::Set(json!("hello")), 1).unwrap();
    o.b.state_write(P, None, "mark", &mark, Write::Set(json!(1)), 1).unwrap();
    let disk = o.open();
    assert_eq!((disk.get(P, "note"), disk.get(P, "mark")), (json!("hello"), json!(1)));
}

#[test]
fn a_trash_changed_outside_is_read_again_when_nothing_of_it_waits() {
    let t = Two::new("trash");
    let ids = |s: &Storage| {
        let mut ids: Vec<String> = s.trash().into_iter().map(|w| w.id).collect();
        ids.sort();
        ids
    };
    t.a.trash_widget(P, "w1", &json!({ "plugin": P }), 0).unwrap();
    assert_eq!(ids(&t.b), ["w1"]);
    later();
    t.a.trash_widget(P, "w2", &json!({ "plugin": P }), 0).unwrap();
    assert_eq!(ids(&t.b), ["w1", "w2"]);
    // What B then puts there is written with both.
    t.b.trash_widget(P, "w3", &json!({ "plugin": P }), 0).unwrap();
    assert_eq!(ids(&t.open()), ["w1", "w2", "w3"]);
}

#[test]
fn a_key_file_whose_piece_has_not_come_yet_waits_for_it() {
    let t = Two::new("piece");
    let hist = decl("hist", Kind::User, Shape::Map);
    t.declare(std::slice::from_ref(&hist));
    let pad = json!({ "pad": "p".repeat(80) });
    let value: Map<String, Value> = (0..3000).map(|i| (format!("d{i:05}"), pad.clone())).collect();
    t.a.state_write(P, None, "hist", &hist, Write::Set(Value::Object(value)), 1).unwrap();
    assert_eq!(t.b.get(P, "hist").as_object().map(Map::len), Some(3000));
    let pieces = || -> BTreeSet<String> { std::fs::read_dir(t.folder()).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).filter(|n| n.contains('~')).collect() };
    let before = pieces();
    later();
    let patch = |k: &str, v: &str| Write::Patch { patch: json!({ k: { "pad": v } }), default: None };
    t.a.state_write(P, None, "hist", &hist, patch("d01500", "changed"), 1).unwrap();
    // The sync client brought the key's file; one of the pieces it names is still on its way.
    let new: Vec<String> = pieces().difference(&before).cloned().collect();
    assert!(!new.is_empty());
    let bytes = std::fs::read(t.folder().join(&new[0])).unwrap();
    std::fs::remove_file(t.folder().join(&new[0])).unwrap();
    noticed(&t.b, &t, &disk::file_name("hist"));
    // What B had stays whole (no entry is given up), and the key takes no write meanwhile.
    for _ in 0..5 {
        noticed(&t.b, &t, &disk::file_name("hist"));
    }
    assert_eq!(t.b.get(P, "hist")["d01500"], pad);
    assert_eq!(t.b.state_write(P, None, "hist", &hist, patch("mine", "b"), 1).unwrap_err().code, "READ_ONLY");
    // The piece comes: the watcher says the piece, and the key's file is read with it.
    std::fs::write(t.folder().join(&new[0]), bytes).unwrap();
    noticed(&t.b, &t, &new[0]);
    let now = t.b.get(P, "hist");
    assert_eq!((&now["d01500"], now.as_object().map(Map::len)), (&json!({ "pad": "changed" }), Some(3000)));
    t.b.state_write(P, None, "hist", &hist, patch("mine", "b"), 1).unwrap();
    assert_eq!(t.open().get(P, "hist").as_object().map(Map::len), Some(3001));
}

#[test]
fn a_folder_a_newer_glyx_writes_meanwhile_is_only_read_from_then_on() {
    let t = Two::new("newer");
    let note = decl("note", Kind::User, Shape::Value);
    t.declare(std::slice::from_ref(&note));
    t.a.state_write(P, None, "note", &note, Write::Set(json!("one")), 1).unwrap();
    assert_eq!(t.b.state_load(P, None, "note", &note).unwrap().value, json!("one"));
    // The other computer took a later Glyx, which wrote the folder its way.
    later();
    let file = t.folder().join(disk::META_FILE);
    let mut meta: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    meta["format"] = json!(READS + 1);
    let later_meta = serde_json::to_vec(&meta).unwrap();
    std::fs::write(&file, &later_meta).unwrap();
    noticed(&t.b, &t, disk::META_FILE);
    assert_eq!(t.b.newer_format(), [P]);
    let e = t.b.state_write(P, None, "note", &note, Write::Set(json!("two")), 1).unwrap_err();
    assert_eq!((e.code.as_str(), e.message.as_str()), ("READ_ONLY", NEWER_FORMAT));
    t.b.flush().unwrap();
    assert_eq!(std::fs::read(&file).unwrap(), later_meta);
    assert_eq!(t.b.get(P, "note"), json!("one"));
}

#[test]
fn the_watcher_marks_what_another_computer_wrote() {
    let t = Two::new("watch");
    let note = decl("note", Kind::User, Shape::Value);
    t.declare(std::slice::from_ref(&note));
    t.a.state_write(P, None, "note", &note, Write::Set(json!("one")), 1).unwrap();
    let b = Arc::new(t.open());
    b.declare(HashMap::from([(P.to_string(), vec![note.clone()])]));
    let heard = hear(&b);
    assert_eq!(b.state_load(P, None, "note", &note).unwrap().value, json!("one"));
    b.start();
    // The other computer goes on writing; B's thread hears of it with no call from here. (The
    // first writes may come before its watcher is up.)
    let until = Instant::now() + Duration::from_secs(30);
    let mut n = 0;
    while heard.lock().unwrap().is_empty() && Instant::now() < until {
        n += 1;
        t.a.state_write(P, None, "note", &note, Write::Set(json!(format!("two {n}"))), 1).unwrap();
        std::thread::sleep(Duration::from_millis(400));
    }
    let told = heard.lock().unwrap().first().cloned().expect("the pages were never told");
    assert!(told.0 == "note" && told.1.value.as_str().is_some_and(|v| v.starts_with("two")), "{told:?}");
    assert!(b.get(P, "note").as_str().is_some_and(|v| v.starts_with("two")));
}

// ---- Deleted items, and two clocks that differ (docs/data-safety.md §10) ----

/// The three shapes with items, each with `x`, `y` and `z`, written by A and read by B.
fn three_shapes(t: &Two) -> (Decl, Decl, Decl) {
    let (known, marks, todo) = (decl("known", Kind::State, Shape::Set), decl("marks", Kind::State, Shape::Map), decl("todo", Kind::State, Shape::List));
    t.declare(&[known.clone(), marks.clone(), todo.clone()]);
    t.a.state_write(P, None, "known", &known, Write::Set(json!(["x", "y", "z"])), 1).unwrap();
    t.a.state_write(P, None, "marks", &marks, Write::Set(json!({ "x": { "n": 1 }, "y": { "n": 1 }, "z": { "n": 1 } })), 1).unwrap();
    t.a.state_write(P, None, "todo", &todo, Write::Set(json!([{ "id": "x" }, { "id": "y" }, { "id": "z" }])), 1).unwrap();
    t.a.flush().unwrap();
    for (k, d) in [("known", &known), ("marks", &marks), ("todo", &todo)] {
        assert_eq!(t.b.state_load(P, None, k, d).unwrap().rev, 1);
    }
    (known, marks, todo)
}

/// The ids a set, a map or a list holds, in order of name.
fn ids_of(v: &Value) -> Vec<String> {
    let mut ids: Vec<String> = match v {
        Value::Object(o) => o.keys().cloned().collect(),
        Value::Array(a) => a.iter().map(|x| x.get("id").and_then(Value::as_str).or(x.as_str()).unwrap().to_string()).collect(),
        _ => Vec::new(),
    };
    ids.sort();
    ids
}

/// What each of `stores` holds of the three keys, which must be the same.
fn held(stores: &[(&Storage, &str)], decls: &(Decl, Decl, Decl)) -> [Vec<String>; 3] {
    let of = |s: &Storage| [("known", &decls.0), ("marks", &decls.1), ("todo", &decls.2)].map(|(k, d)| ids_of(&s.state_load(P, None, k, d).unwrap().value));
    let first = of(stores[0].0);
    for (s, who) in &stores[1..] {
        assert_eq!(of(s), first, "{who} differs from {}", stores[0].1);
    }
    first
}

fn take_out(shape: Shape, id: &str) -> Write {
    match shape {
        Shape::Set => Write::Ops { ops: vec![Op::Remove(vec![json!(id)])], default: None },
        Shape::List => Write::Ops { ops: vec![Op::RemoveIds(vec![id.to_string()])], default: None },
        _ => Write::Patch { patch: json!({ id: null }), default: None },
    }
}

fn put_in(shape: Shape, id: &str, n: u64) -> Write {
    match shape {
        Shape::Set => add(id),
        Shape::List => Write::Ops { ops: vec![Op::Insert { item: json!({ "id": id, "n": n }), at: At::End }], default: None },
        _ => Write::Patch { patch: json!({ id: { "n": n } }), default: None },
    }
}

/// B's batched writes are saved, find A's files changed since, merge, and A takes the result.
fn meet(t: &Two) {
    t.a.flush().unwrap();
    later();
    t.b.flush().unwrap();
    t.b.settle(None);
    t.a.note_plugin(P);
    t.a.settle(None);
}

#[test]
fn an_item_one_computer_deleted_is_not_brought_back_by_the_other() {
    let t = Two::new("gone");
    let d = three_shapes(&t);
    let each = [("known", &d.0), ("marks", &d.1), ("todo", &d.2)];
    // B deletes x of each (not saved yet); A, which still has x, adds a to each.
    for (k, decl) in each {
        t.b.state_write(P, None, k, decl, take_out(decl.shape, "x"), 1).unwrap();
    }
    later();
    for (k, decl) in each {
        t.a.state_write(P, None, k, decl, put_in(decl.shape, "a", 1), 1).unwrap();
    }
    meet(&t);
    // Both changes stand on both computers and on disk: a is there, x is not.
    let all = held(&[(&t.b, "B"), (&t.a, "A"), (&t.open(), "the disk")], &d);
    assert_eq!(all, [["a", "y", "z"], ["a", "y", "z"], ["a", "y", "z"]].map(|l| l.map(String::from).to_vec()));
    // The other way round: A deletes y and saves, while B, which still has it, adds b.
    for (k, decl) in each {
        t.b.state_write(P, None, k, decl, put_in(decl.shape, "b", 1), 1).unwrap();
    }
    later();
    for (k, decl) in each {
        t.a.state_write(P, None, k, decl, take_out(decl.shape, "y"), 1).unwrap();
    }
    meet(&t);
    let all = held(&[(&t.b, "B"), (&t.a, "A"), (&t.open(), "the disk")], &d);
    assert_eq!(all, [["a", "b", "z"], ["a", "b", "z"], ["a", "b", "z"]].map(|l| l.map(String::from).to_vec()));
    // Deleted on both: gone, and nothing odd.
    for s in [&t.b, &t.a] {
        s.state_write(P, None, "marks", &d.1, take_out(Shape::Map, "z"), 1).unwrap();
        later();
    }
    meet(&t);
    assert_eq!(held(&[(&t.b, "B"), (&t.a, "A"), (&t.open(), "the disk")], &d)[1], ["a", "b"]);
}

#[test]
fn the_later_of_a_delete_and_a_change_stands() {
    let t = Two::new("gonelater");
    let d = three_shapes(&t);
    // B deletes x, then A changes x: the change is the later, and x stays, as A has it.
    t.b.state_write(P, None, "marks", &d.1, take_out(Shape::Map, "x"), 1).unwrap();
    later();
    t.a.state_write(P, None, "marks", &d.1, put_in(Shape::Map, "x", 2), 1).unwrap();
    // A changes y, then B deletes y: the delete is the later, and y goes.
    t.a.state_write(P, None, "marks", &d.1, put_in(Shape::Map, "y", 2), 1).unwrap();
    later();
    t.b.state_write(P, None, "marks", &d.1, take_out(Shape::Map, "y"), 1).unwrap();
    // B deletes z and puts it back: it is not deleted, and A, which never touched it, keeps it.
    t.b.state_write(P, None, "marks", &d.1, take_out(Shape::Map, "z"), 1).unwrap();
    t.b.state_write(P, None, "marks", &d.1, put_in(Shape::Map, "z", 3), 1).unwrap();
    meet(&t);
    for (s, who) in [(&t.b, "B"), (&t.a, "A"), (&t.open(), "the disk")] {
        assert_eq!(s.state_load(P, None, "marks", &d.1).unwrap().value, json!({ "x": { "n": 2 }, "z": { "n": 3 } }), "{who}");
    }
    // What was deleted is noted with the key, on disk too, and what is there is not.
    let noted = |s: &Storage| ids_of(&s.snapshot(P).0[META]["gone"]["marks"]);
    assert_eq!((noted(&t.b), noted(&t.open())), (vec!["y".to_string()], vec!["y".to_string()]));
}

#[test]
fn a_computer_whose_clock_is_behind_does_not_lose_its_later_changes() {
    let t = Two::new("skew");
    let marks = decl("marks", Kind::State, Shape::Map);
    t.declare(std::slice::from_ref(&marks));
    let key = StateKey { plugin: P, lab: None, key: "marks" };
    // A's clock is an hour ahead of B's.
    let ahead = now_ms() + 3_600_000;
    t.a.state_write_at(key, &marks, Write::Set(json!({ "x": { "n": 1 }, "y": { "n": 1 } })), 1, ahead).unwrap();
    t.a.flush().unwrap();
    assert_eq!(t.b.state_load(P, None, "marks", &marks).unwrap().rev, 1);
    // B, having seen A's, changes x and deletes y: later than A's by any honest count, though
    // B's own clock says an hour earlier. Then A changes another entry, so both changed.
    t.b.state_write(P, None, "marks", &marks, put_in(Shape::Map, "x", 2), 1).unwrap();
    t.b.state_write(P, None, "marks", &marks, take_out(Shape::Map, "y"), 1).unwrap();
    later();
    t.a.state_write_at(key, &marks, put_in(Shape::Map, "z", 1), 1, ahead + 1000).unwrap();
    meet(&t);
    for (s, who) in [(&t.b, "B"), (&t.a, "A"), (&t.open(), "the disk")] {
        assert_eq!(s.state_load(P, None, "marks", &marks).unwrap().value, json!({ "x": { "n": 2 }, "z": { "n": 1 } }), "{who}");
    }
    // B's times went past A's rather than back to its own clock.
    let at = t.b.snapshot(P).0["@at/marks"].clone();
    assert!(at["x"].as_u64().unwrap() > ahead, "{at}");
}

#[test]
fn a_list_moved_on_one_computer_and_added_to_on_the_other_keeps_both() {
    let t = Two::new("order");
    let todo = decl("todo", Kind::State, Shape::List);
    t.declare(std::slice::from_ref(&todo));
    let order = |s: &Storage| -> Vec<String> { s.state_load(P, None, "todo", &todo).unwrap().value.as_array().unwrap().iter().map(|x| x["id"].as_str().unwrap().to_string()).collect() };
    t.a.state_write(P, None, "todo", &todo, Write::Set(json!([{ "id": "x" }, { "id": "y" }, { "id": "z" }])), 1).unwrap();
    t.a.flush().unwrap();
    assert_eq!(t.b.state_load(P, None, "todo", &todo).unwrap().rev, 1);
    // B drags z to the top (not saved yet); A adds w at the end.
    t.b.state_write(P, None, "todo", &todo, Write::Ops { ops: vec![Op::Move { id: "z".into(), to: At::Start }], default: None }, 1).unwrap();
    later();
    t.a.state_write(P, None, "todo", &todo, put_in(Shape::List, "w", 1), 1).unwrap();
    meet(&t);
    for (s, who) in [(&t.b, "B"), (&t.a, "A"), (&t.open(), "the disk")] {
        assert_eq!(order(s), ["z", "x", "y", "w"], "{who}");
    }
    // The places are kept with the key, on disk too.
    assert_eq!(ids_of(&t.open().snapshot(P).0[META]["pos"]["todo"]), ["w", "x", "y", "z"]);
}
