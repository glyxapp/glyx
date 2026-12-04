//! The form a key's own file takes on disk (docs/data-safety.md §5). A state says in its
//! declaration what its data is for, and each answer is its own, taken or left alone:
//!
//! - `"store": "readable"`: the file is JSON set out over lines, one a person can open, read,
//!   diff and put in version control. A change made to it by hand is taken in like another
//!   computer's (outside.rs).
//! - `"store": "compact"`: the file is the same JSON compressed (zstd): a history or a table of
//!   thousands of rows takes a fifth to a tenth of the room, on disk and through a sync client.
//! - `"sealed": true`: the file is sealed with this computer's data key (svc/seal.rs), alone or
//!   over a compact one; never with `readable`, which is its opposite.
//!
//! A state with any of these keeps each of its keys in a file of the key's own, whatever its
//! size (never in a shard, shared with other keys, and never cut into pieces): the form is one
//! file's. Everything above the file is as before: in memory the value is plain, a write, a
//! merge or a backup sees no difference, and a file says by its first bytes what form it is in,
//! so a key reads whatever form it was last written in and takes its state's form at its next
//! write (`Storage::repack` brings the others over).

use std::borrow::Cow;

use super::*;

/// How the JSON of a file is laid out.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Form {
    /// One line, as every file was before.
    #[default]
    Plain,
    Readable,
    Compact,
}

/// The form of a state's files.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct How {
    pub form: Form,
    pub sealed: bool,
}

impl How {
    /// What a declaration, as written, asks for (`store`, `sealed`); anything else is plain.
    pub fn of(raw: &Value) -> How {
        let form = match raw.get("store").and_then(Value::as_str) {
            Some("readable") => Form::Readable,
            Some("compact") => Form::Compact,
            _ => Form::Plain,
        };
        let sealed = raw.get("sealed").and_then(Value::as_bool).unwrap_or(false);
        // Sealed wins over readable (plugins.rs refuses the pair; a declaration kept from an
        // older file is not checked again).
        How { form: if sealed && form == Form::Readable { Form::Plain } else { form }, sealed }
    }

    /// What is wrong with `store` and `sealed` in a declaration at `at` (plugins.rs).
    pub fn check(raw: &Map<String, Value>, at: &str) -> Vec<String> {
        let mut out = Vec::new();
        if raw.get("store").is_some_and(|s| !matches!(s.as_str(), Some("plain" | "readable" | "compact"))) {
            out.push(format!("{at}: store must be \"plain\", \"readable\" or \"compact\""));
        }
        if raw.get("sealed").is_some_and(|s| !s.is_boolean()) {
            out.push(format!("{at}: sealed must be true or false"));
        }
        if raw.get("sealed") == Some(&Value::Bool(true)) && raw.get("store").and_then(Value::as_str) == Some("readable") {
            out.push(format!("{at}: a sealed state cannot be stored readable"));
        }
        if raw.get("sealed") == Some(&Value::Bool(true)) && raw.get("kind").and_then(Value::as_str) == Some("cache") {
            out.push(format!("{at}: a cache is not sealed (it is one file for the whole plugin)"));
        }
        out
    }

    pub fn is_plain(self) -> bool {
        self == How::default()
    }

    /// The form as one number, to compare with what a file was found in (`decode`).
    pub fn tag(self) -> u8 {
        let form = match self.form {
            Form::Plain => 0,
            Form::Readable => 1,
            Form::Compact => 2,
        };
        form | if self.sealed { 4 } else { 0 }
    }
}

/// The states of a plugin that are not plain: (one widget's, the pattern of its keys, how).
pub type Rules = Vec<(bool, String, How)>;

pub fn rules(decls: &[Decl]) -> Rules {
    decls
        .iter()
        // A cache is one file for the whole plugin, not a folder of keys.
        .filter(|d| d.kind != Kind::Cache)
        .map(|d| (d.scope == Scope::Widget, d.key.clone().unwrap_or_else(|| d.name.clone()), How::of(&d.raw)))
        .filter(|(_, _, how)| !how.is_plain())
        .collect()
}

/// The form of group `g` (a storage key: a plugin's, or a widget's `@w/<id>/<key>`).
pub fn how_of(rules: &Rules, g: &str) -> How {
    if rules.is_empty() {
        return How::default();
    }
    let own = g.strip_prefix("@w/").and_then(|r| r.split_once('/')).map(|(_, k)| k);
    rules
        .iter()
        .find(|(widget, pattern, _)| match (widget, own) {
            (true, Some(k)) => key_matches(pattern, k),
            (false, None) => key_matches(pattern, g),
            _ => false,
        })
        .map_or_else(How::default, |r| r.2)
}

/// A zstd frame's first bytes.
const ZSTD: [u8; 4] = [0x28, 0xB5, 0x2F, 0xFD];
/// A sealed file's first line; the rest is the blob (svc/lock/vault.rs `Key::seal`), base64.
const SEALED: &[u8] = b"GLYX-SEALED-1\n";
const LEVEL: i32 = 9;
/// No file of the store opens to more than this (a plugin's whole quota is 16 MB).
const MAX_OPEN: u64 = 64 * 1024 * 1024;

/// Why a file cannot be read as a group's.
#[derive(Debug, PartialEq, Eq)]
pub enum Unread {
    /// It is there and whole, but cannot be opened now (sealed, and no key for it here): never
    /// set aside as damaged, never written over.
    Locked(String),
    /// It is not what the store writes.
    Damaged,
}

/// A group's file in form `how`.
pub fn encode(doc: &Value, how: How) -> std::io::Result<Vec<u8>> {
    let other = |e: String| std::io::Error::other(e);
    let mut bytes = match how.form {
        Form::Readable => {
            let mut b = serde_json::to_vec_pretty(doc).map_err(|e| other(e.to_string()))?;
            b.push(b'\n');
            b
        }
        _ => serde_json::to_vec(doc).map_err(|e| other(e.to_string()))?,
    };
    if how.form == Form::Compact {
        bytes = zstd::stream::encode_all(&bytes[..], LEVEL)?;
    }
    if how.sealed {
        let blob = crate::svc::seal::data_key(true).and_then(|k| k.seal(&bytes)).map_err(|e| other(format!("cannot seal: {e}")))?;
        bytes = [SEALED, blob.as_bytes()].concat();
    }
    Ok(bytes)
}

/// The JSON of a file, whatever form it is in, and that form's tag (`How::tag`).
pub fn decode(bytes: &[u8]) -> Result<(Cow<'_, [u8]>, u8), Unread> {
    let unzip = |b: &[u8]| -> Result<Vec<u8>, Unread> {
        use std::io::Read;
        let mut out = Vec::new();
        let decoder = zstd::stream::read::Decoder::new(b).map_err(|_| Unread::Damaged)?;
        decoder.take(MAX_OPEN + 1).read_to_end(&mut out).map_err(|_| Unread::Damaged)?;
        if out.len() as u64 > MAX_OPEN {
            return Err(Unread::Damaged);
        }
        Ok(out)
    };
    if let Some(blob) = bytes.strip_prefix(SEALED) {
        let blob = std::str::from_utf8(blob).map_err(|_| Unread::Damaged)?.trim();
        let key = crate::svc::seal::data_key(false).map_err(Unread::Locked)?;
        // Sealed with another computer's key, or changed: either way it is not this store's to
        // set aside. The key that opens it may yet come (a recovery key).
        let plain = key.open(blob).ok_or_else(|| Unread::Locked("it was sealed with another computer's key, or changed since".into()))?;
        return if plain.starts_with(&ZSTD) { Ok((Cow::Owned(unzip(&plain)?), 4 | 2)) } else { Ok((Cow::Owned(plain), 4)) };
    }
    if bytes.starts_with(&ZSTD) {
        return Ok((Cow::Owned(unzip(bytes)?), 2));
    }
    Ok((Cow::Borrowed(bytes), u8::from(bytes.starts_with(b"{\n"))))
}

impl Storage {
    /// Brings every key of `plugin` to the form its state declares now: a key is otherwise
    /// written in it only when it next changes, and one a plugin has just declared sealed should
    /// not wait in the clear for that. Reads the whole folder; writes only the files whose form
    /// differs. Nothing for a plugin without data.
    pub fn repack(&self, plugin: &str) -> CallResult<()> {
        let slot = self.slot(plugin);
        let mut files = slot.lock().unwrap();
        let f = self.file(&mut files, Doc::Data, plugin);
        if f.layout.is_none() || f.map.is_empty() {
            return Ok(());
        }
        let rules = rules(&self.decls_of(plugin, &f.map));
        let layout = f.layout.as_mut().unwrap();
        layout.ensure_all(&mut f.map);
        if !layout.differs(&rules) {
            return Ok(());
        }
        // Not known which keys: the save compares every one, form and content.
        f.changed = None;
        self.save_now(Doc::Data, plugin, f)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_form_reads_back_and_says_what_it_is() {
        let row = |n: usize| (format!("t{n}"), json!({ "date": "2026-11-29", "symbol": "FPT", "qty": 100 + n, "note": "bought on the dip" }));
        let doc = json!({ "key": "txns", "entries": { "txns": Value::Object((0..400).map(row).collect()) }, "rev": { "txns": 7 } });
        let plain = serde_json::to_vec(&doc).unwrap();
        let mut sizes = Vec::new();
        for how in [
            How::default(),
            How { form: Form::Readable, sealed: false },
            How { form: Form::Compact, sealed: false },
            How { form: Form::Plain, sealed: true },
            How { form: Form::Compact, sealed: true },
        ] {
            let bytes = encode(&doc, how).unwrap();
            let (back, tag) = decode(&bytes).unwrap();
            assert_eq!(serde_json::from_slice::<Value>(&back).unwrap(), doc, "{how:?}");
            assert_eq!(tag, how.tag(), "{how:?}");
            // Sealed: nothing of the content is in the file. (A compressed one still holds
            // words of it in the clear: compact is for room, not for secrets.)
            let shows = bytes.windows(17).any(|w| w == b"bought on the dip");
            assert!(if how.sealed { !shows } else { shows || how.form == Form::Compact }, "{how:?}");
            sizes.push(bytes.len());
        }
        // Readable is the largest, set out over lines; compact a small part of plain, sealed or not.
        assert!(sizes[1] > plain.len() && sizes[0] == plain.len());
        assert!(sizes[2] * 8 < plain.len(), "{} of {}", sizes[2], plain.len());
        assert!(sizes[4] * 5 < plain.len() && sizes[3] > plain.len());
        assert!(String::from_utf8(encode(&doc, How { form: Form::Readable, sealed: false }).unwrap()).unwrap().contains("\n  \"entries\": {\n"));
    }

    #[test]
    fn a_sealed_file_without_its_key_is_locked_not_damaged() {
        let doc = json!({ "key": "codes", "entries": { "codes": { "a": 1 } } });
        let bytes = encode(&doc, How { form: Form::Plain, sealed: true }).unwrap();
        crate::svc::seal::TEST_KEY.with(|k| *k.borrow_mut() = None);
        assert!(matches!(decode(&bytes), Err(Unread::Locked(why)) if why.contains("recovery key")));
        // Cut short on its way, with the key here: still not this store's to set aside.
        crate::svc::seal::TEST_KEY.with(|k| *k.borrow_mut() = {
            use base64::Engine as _;
            crate::svc::lock::vault::Key::from_text(&base64::engine::general_purpose::STANDARD.encode([9u8; 32]))
        });
        assert!(matches!(decode(&bytes), Err(Unread::Locked(_))));
        // A compressed file that is not one is damaged, as a file that is not JSON is.
        assert_eq!(decode(&[0x28, 0xB5, 0x2F, 0xFD, 1, 2, 3]).unwrap_err(), Unread::Damaged);
    }

    const P: &str = "glyx.pack";

    fn raw() -> Value {
        json!({
            "history": { "scope": "plugin", "kind": "user", "shape": "map", "store": "compact" },
            "note": { "scope": "plugin", "kind": "user", "key": "note:*", "store": "readable" },
            "codes": { "scope": "plugin", "kind": "user", "sealed": true },
            "seen": { "scope": "plugin", "kind": "user" }
        })
    }

    /// A store on `dir` whose plugin `P` declares `raw`.
    fn open(dir: &Path, raw: &Value) -> (Storage, Vec<Decl>) {
        let decls = crate::plugins::decls_from_raw(P, raw);
        let s = Storage::new(dir.to_path_buf());
        s.declare(HashMap::from([(P.to_string(), decls.clone())]));
        (s, decls)
    }

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("glyx-pack-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    fn of(decls: &[Decl], name: &str) -> Decl {
        decls.iter().find(|d| d.name == name).unwrap().clone()
    }

    fn shards(folder: &Path) -> String {
        let mut names: Vec<PathBuf> = std::fs::read_dir(folder).unwrap().flatten().map(|e| e.path()).filter(|p| p.file_name().unwrap().to_string_lossy().starts_with("s_")).collect();
        names.sort();
        names.iter().map(|p| std::fs::read_to_string(p).unwrap()).collect()
    }

    #[test]
    fn a_state_is_written_in_the_form_it_declares_and_reads_back() {
        let dir = temp("forms");
        let (s, decls) = open(&dir, &raw());
        let history: Value = Value::Object((0..300).map(|n| (format!("2026-11-{n}"), json!({ "up": true, "ms": 120 + n }))).collect());
        s.state_write(P, None, "history", &of(&decls, "history"), Write::Set(history.clone()), 1).unwrap();
        s.state_write(P, None, "note:a", &of(&decls, "note"), Write::Set(json!({ "title": "Shopping", "text": "milk\neggs" })), 1).unwrap();
        s.state_write(P, None, "codes", &of(&decls, "codes"), Write::Set(json!({ "bank": "JBSWY3DPEHPK3PXP" })), 1).unwrap();
        s.state_write(P, None, "seen", &of(&decls, "seen"), Write::Set(json!(3)), 1).unwrap();
        s.flush().unwrap();
        let folder = dir.join("data").join(P);
        let read = |name: &str| std::fs::read(folder.join(name)).unwrap();
        // Compact: a zstd frame, a small part of the JSON. Readable: set out over lines.
        assert!(read("k_history.json").starts_with(&ZSTD));
        assert!(read("k_history.json").len() * 4 < serde_json::to_vec(&history).unwrap().len());
        let note = String::from_utf8(read("k_note_3aa.json")).unwrap();
        assert!(note.starts_with("{\n") && note.contains("\"title\": \"Shopping\""), "{note}");
        // Sealed: nothing of it in its file, in the shards or in `_meta.json`.
        assert!(read("k_codes.json").starts_with(SEALED));
        let all: Vec<u8> = std::fs::read_dir(&folder).unwrap().flatten().flat_map(|e| std::fs::read(e.path()).unwrap()).collect();
        assert!(!all.windows(16).any(|w| w == b"JBSWY3DPEHPK3PXP"));
        // A plain state is where it always was, and a small key of a formed state is not there.
        assert!(shards(&folder).contains("\"seen\"") && !shards(&folder).contains("Shopping") && !folder.join("k_seen.json").exists());
        // An older Glyx would take these files for damaged ones: the folder says it is not for it.
        assert_eq!(serde_json::from_slice::<Value>(&read("_meta.json")).unwrap()["format"], json!(PACKED));
        // Another Glyx on the folder reads every one.
        let (again, _) = open(&dir, &raw());
        let value = |s: &Storage, key: &str, name: &str| s.state_load(P, None, key, &of(&decls, name)).map(|l| l.value);
        assert_eq!(value(&again, "history", "history").unwrap(), history);
        assert_eq!(value(&again, "note:a", "note").unwrap()["text"], "milk\neggs");
        assert_eq!(value(&again, "codes", "codes").unwrap(), json!({ "bank": "JBSWY3DPEHPK3PXP" }));
        assert_eq!(value(&again, "seen", "seen").unwrap(), json!(3));
        // A readable file changed by hand is what the next Glyx reads.
        std::fs::write(folder.join("k_note_3aa.json"), note.replace("milk\\neggs", "milk\\neggs\\nbread")).unwrap();
        let (third, _) = open(&dir, &raw());
        assert_eq!(value(&third, "note:a", "note").unwrap()["text"], "milk\neggs\nbread");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_sealed_key_without_its_key_waits_and_is_never_written_over() {
        let dir = temp("locked");
        let (s, decls) = open(&dir, &raw());
        s.state_write(P, None, "codes", &of(&decls, "codes"), Write::Set(json!({ "bank": "secret" })), 1).unwrap();
        s.state_write(P, None, "seen", &of(&decls, "seen"), Write::Set(json!(1)), 1).unwrap();
        let file = dir.join("data").join(P).join("k_codes.json");
        let sealed = std::fs::read(&file).unwrap();
        // A computer without the key: a read shows the key as not there yet (as for any file
        // that cannot be read now), a write is refused and says why, the file stays as it is
        // (not set aside as damaged), and the plugin's other keys go on.
        let mine = crate::svc::seal::TEST_KEY.with(|k| k.borrow_mut().take());
        let (other, _) = open(&dir, &raw());
        assert_eq!(other.state_load(P, None, "codes", &of(&decls, "codes")).unwrap().value, Value::Null);
        let refused = other.state_write(P, None, "codes", &of(&decls, "codes"), Write::Set(json!({ "bank": "other" })), 1).unwrap_err();
        assert!(refused.message.contains("recovery key"), "{}", refused.message);
        other.state_write(P, None, "seen", &of(&decls, "seen"), Write::Set(json!(2)), 1).unwrap();
        let _ = other.flush();
        assert_eq!(std::fs::read(&file).unwrap(), sealed);
        let names: Vec<String> = std::fs::read_dir(file.parent().unwrap()).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        assert!(!names.iter().any(|n| n.contains("damaged")), "{names:?}");
        // The key comes (a recovery key): it reads.
        crate::svc::seal::TEST_KEY.with(|k| *k.borrow_mut() = mine);
        let (back, _) = open(&dir, &raw());
        assert_eq!(back.state_load(P, None, "codes", &of(&decls, "codes")).unwrap().value, json!({ "bank": "secret" }));
        assert_eq!(back.state_load(P, None, "seen", &of(&decls, "seen")).unwrap().value, json!(2));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn repack_brings_a_key_to_the_form_declared_since() {
        let dir = temp("repack");
        let plain = json!({ "log": { "scope": "plugin", "kind": "user", "shape": "map" } });
        let (s, decls) = open(&dir, &plain);
        s.state_write(P, None, "log", &of(&decls, "log"), Write::Set(json!({ "monday": "walked the dog" })), 1).unwrap();
        let folder = dir.join("data").join(P);
        assert!(shards(&folder).contains("walked the dog") && !folder.join("k_log.json").exists());
        // The plugin now declares it sealed: nothing changed it, and it does not wait for that.
        let sealed = json!({ "log": { "scope": "plugin", "kind": "user", "shape": "map", "sealed": true, "store": "compact" } });
        let (s, decls) = open(&dir, &sealed);
        s.repack(P).unwrap();
        assert!(std::fs::read(folder.join("k_log.json")).unwrap().starts_with(SEALED));
        assert!(!shards(&folder).contains("walked the dog"));
        assert_eq!(s.state_load(P, None, "log", &of(&decls, "log")).unwrap().value, json!({ "monday": "walked the dog" }));
        // As declared already: nothing is written.
        let before = std::fs::metadata(folder.join("k_log.json")).unwrap().modified().unwrap();
        s.repack(P).unwrap();
        assert_eq!(std::fs::metadata(folder.join("k_log.json")).unwrap().modified().unwrap(), before);
        // Plain again: back in its shard, its own file gone.
        let (s, _) = open(&dir, &plain);
        s.repack(P).unwrap();
        assert!(shards(&folder).contains("walked the dog") && !folder.join("k_log.json").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_states_form_goes_by_its_keys() {
        let decls = crate::plugins::decls_from_raw(
            "glyx.x",
            &json!({
                "history": { "scope": "plugin", "kind": "state", "shape": "map", "key": "history:*", "store": "compact" },
                "note": { "scope": "plugin", "kind": "user", "store": "readable" },
                "codes": { "scope": "plugin", "kind": "user", "sealed": true, "store": "compact" },
                "draft": { "scope": "widget", "kind": "user", "sealed": true },
                "seen": { "scope": "plugin", "kind": "state" }
            }),
        );
        let r = rules(&decls);
        assert_eq!(r.len(), 4);
        assert_eq!(how_of(&r, "history:https://a"), How { form: Form::Compact, sealed: false });
        assert_eq!(how_of(&r, "note"), How { form: Form::Readable, sealed: false });
        assert_eq!(how_of(&r, "codes"), How { form: Form::Compact, sealed: true });
        assert_eq!(how_of(&r, "@w/x-1/draft"), How { form: Form::Plain, sealed: true });
        // Another state's key, a widget's key of a shared state's name, and the other way round.
        for g in ["seen", "history", "@w/x-1/note", "draft"] {
            assert!(how_of(&r, g).is_plain(), "{g}");
        }
        let wrong = |raw: Value| How::check(raw.as_object().unwrap(), "state.x").len();
        assert_eq!(wrong(json!({ "store": "tiny" })), 1);
        assert_eq!(wrong(json!({ "sealed": "yes" })), 1);
        assert_eq!(wrong(json!({ "sealed": true, "store": "readable" })), 1);
        assert_eq!(wrong(json!({ "sealed": true, "kind": "cache" })), 1);
        assert_eq!(wrong(json!({ "sealed": true, "store": "compact", "kind": "user" })), 0);
    }
}
