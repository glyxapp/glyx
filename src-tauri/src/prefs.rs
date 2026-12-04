//! This computer's prefs (`<data>\state\prefs.json`, docs/settings.md §2.1): what belongs to
//! this computer and not to glyx.yml, such as the wallpaper, the update channel and whether
//! saving from Settings may drop the comments of glyx.yml.
//!
//! Callers change one key with `update`, which reads, changes and writes the whole map back under
//! one lock, so two of them never interleave. A file that is there but cannot be read now (locked,
//! a cloud file not downloaded) is never written over: `read` gives no prefs then, and `update`
//! and `write` change nothing until a read succeeds again. A file that reads but is not JSON is
//! set aside as `prefs.json.damaged` and starts over.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde_json::{Map, Value};

/// The prefs files whose last read failed, so a write of what that read gave is refused.
static UNREADABLE: Mutex<Option<HashSet<PathBuf>>> = Mutex::new(None);
/// Held from the read to the write of `update` and through `write`.
static WRITING: Mutex<()> = Mutex::new(());

fn path(data_root: &Path) -> PathBuf {
    data_root.join("state").join("prefs.json")
}

fn note(path: &Path, failed: bool) {
    let mut set = UNREADABLE.lock().unwrap();
    let set = set.get_or_insert_with(HashSet::new);
    if failed {
        set.insert(path.to_path_buf());
    } else {
        set.remove(path);
    }
}

/// The prefs file as it is on disk: none when it is not there, an error when it cannot be read.
fn load(path: &Path) -> Result<Map<String, Value>, String> {
    let Some(bytes) = crate::files::read_opt(path).map_err(|e| e.to_string())? else { return Ok(Map::new()) };
    match serde_json::from_slice::<Value>(&bytes) {
        Ok(Value::Object(m)) => Ok(m),
        _ => {
            // Not JSON: kept aside, and the prefs start over (not while the folder takes no writes).
            let moved = crate::locations::writing(path).is_ok_and(|_w| crate::files::set_aside(path));
            if moved {
                log::warn!("{} was damaged; kept as prefs.json.damaged", path.display());
                Ok(Map::new())
            } else {
                Err("it is damaged".into())
            }
        }
    }
}

/// This computer's prefs; none when the file is missing, damaged or cannot be read now.
pub fn read(data_root: &Path) -> Map<String, Value> {
    let path = path(data_root);
    match load(&path) {
        Ok(m) => {
            note(&path, false);
            m
        }
        Err(e) => {
            log::warn!("cannot read {}: {e}", path.display());
            note(&path, true);
            Map::new()
        }
    }
}

/// The user chose "Always save" when saving from Settings drops the comments in glyx.yml.
pub fn drop_comments(data_root: &Path) -> bool {
    read(data_root).get("dropComments").and_then(Value::as_bool).unwrap_or(false)
}

pub fn set_drop_comments(data_root: &Path) {
    update(data_root, |prefs| {
        prefs.insert("dropComments".into(), Value::Bool(true));
    });
}

/// Changes the prefs with `f` and writes them back, the read and the write under one lock: a
/// read that failed is never written over by a write whose own read went through meanwhile.
/// Nothing is written when the file cannot be read now.
pub fn update(data_root: &Path, f: impl FnOnce(&mut Map<String, Value>)) {
    let _one = WRITING.lock().unwrap_or_else(|e| e.into_inner());
    let path = path(data_root);
    let mut prefs = match load(&path) {
        Ok(m) => m,
        Err(e) => {
            log::warn!("not saving {}: it cannot be read now ({e}), and saving would replace it", path.display());
            note(&path, true);
            return;
        }
    };
    note(&path, false);
    f(&mut prefs);
    put(&path, &prefs);
}

/// Writes the prefs, unless the data folder is read-only, or the file is there but could not be
/// read (the prefs given would replace what it holds). A change of one key goes through `update`.
pub fn write(data_root: &Path, prefs: &Map<String, Value>) {
    let _one = WRITING.lock().unwrap_or_else(|e| e.into_inner());
    put(&path(data_root), prefs);
}

fn put(path: &Path, prefs: &Map<String, Value>) {
    // Not while the data folder is read-only (locations.rs).
    let Ok(_writing) = crate::locations::writing(path) else { return };
    let failed = UNREADABLE.lock().unwrap().as_ref().is_some_and(|s| s.contains(path));
    if failed || crate::files::read_opt(path).is_err() {
        log::warn!("not saving {}: it is there but cannot be read now, and saving would replace it", path.display());
        return;
    }
    let _ = std::fs::create_dir_all(path.parent().unwrap());
    let _ = crate::files::write_replace(path, serde_json::to_string_pretty(prefs).unwrap_or_default().as_bytes());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_unreadable_file_is_never_written_over() {
        let root = std::env::temp_dir().join(format!("glyx-prefs-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let file = path(&root);
        // A folder in its place reads as an error, not as no prefs.
        std::fs::create_dir_all(&file).unwrap();
        assert!(read(&root).is_empty());
        set_drop_comments(&root);
        assert!(file.is_dir(), "the unreadable file was replaced");
        // Readable again: writes go through.
        std::fs::remove_dir_all(&file).unwrap();
        std::fs::write(&file, r#"{"wallpaper":"w"}"#).unwrap();
        set_drop_comments(&root);
        let back = read(&root);
        assert_eq!((back.get("wallpaper"), back.get("dropComments")), (Some(&Value::from("w")), Some(&Value::Bool(true))));
        // Damaged: set aside, and the prefs start over.
        std::fs::write(&file, "{ not json").unwrap();
        assert!(read(&root).is_empty());
        assert!(root.join("state").join("prefs.json.damaged").is_file());
        std::fs::remove_dir_all(&root).unwrap();
    }
}
