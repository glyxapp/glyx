//! Settings › Data & backups › Data health (docs/data-safety.md §3): whether what widgets keep is
//! saved, what the store set aside because it could not read or merge it, and whether the data
//! backups can be restored. Nothing here changes any data: it reads and counts.

use std::path::Path;

use serde_json::{json, Value};
use tauri::State;

use crate::state::AppState;

/// What the store leaves in a plugin's data folder for the user: a file it could not read
/// (`.damaged`, `.damaged-<stamp>`), another computer's copy it could not merge (`.unmerged`),
/// and a sync client's conflict copy it merged (`.merged`, kept, never deleted by Glyx).
#[derive(Default)]
struct Aside {
    damaged: Vec<String>,
    unmerged: Vec<String>,
    merged: Vec<String>,
}

/// The files set aside under `data\`, as paths from it (`glyx.notes/k_note.json.damaged`).
fn aside(data: &Path) -> Aside {
    let mut out = Aside::default();
    let mut look = |dir: &Path, under: &str| {
        for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            let at = if under.is_empty() { name.clone() } else { format!("{under}/{name}") };
            if name.contains(".damaged") {
                out.damaged.push(at);
            } else if name.ends_with(".unmerged") {
                out.unmerged.push(at);
            } else if name.ends_with(".merged") {
                out.merged.push(at);
            }
        }
    };
    look(data, "");
    for e in std::fs::read_dir(data).into_iter().flatten().flatten().filter(|e| e.path().is_dir()) {
        look(&e.path(), &e.file_name().to_string_lossy());
    }
    for list in [&mut out.damaged, &mut out.unmerged, &mut out.merged] {
        list.sort();
    }
    out
}

/// The state of the user's data: `unsaved` (why the last save failed, while it does), `readOnly`
/// (why the data folder takes no writes), `aside` (files the store set aside, by kind), and
/// `backups` (`on`; this computer's `count` and `newest` stamp; `damaged`, the ones that cannot
/// be restored), `mirror` (the second copy of the backups, mirror.rs) and `sealed` (whether this
/// computer has a data key, svc/seal.rs). With `deep`, every plugin's data is read first, so a file that no longer reads
/// is found now, and set aside as it would be when its widget next asked for it; `plugins` and
/// `keys` say how much was read.
#[tauri::command(async)]
pub fn data_health(state: State<'_, AppState>, deep: Option<bool>) -> Value {
    let storage = &state.storage;
    let backup_dir = state.paths.config_dir.join("backup");
    let mut read = Value::Null;
    if deep == Some(true) {
        let plugins = storage.plugins();
        let keys: usize = plugins.iter().map(|p| storage.snapshot(p).0.keys().filter(|k| !k.starts_with('@')).count()).sum();
        read = json!({ "plugins": plugins.len(), "keys": keys });
        // And every key is brought to the form its state declares now (storage/pack.rs).
        if storage.read_only().is_none() {
            for p in &plugins {
                let _ = storage.repack(p);
            }
        }
    }
    let a = aside(&storage.root().join("data"));
    let (newest, count) = crate::backup::kept(&backup_dir, storage.root());
    json!({
        "unsaved": storage.failed(),
        "readOnly": storage.read_only(),
        "read": read,
        "aside": { "damaged": a.damaged, "unmerged": a.unmerged, "merged": a.merged },
        "backups": {
            "on": crate::backup::backs_up_data(storage.root()),
            "count": count,
            "newest": newest.as_deref().and_then(|n| n.split_once('.')).map(|(stamp, _)| stamp),
            "damaged": crate::backup::damaged(&backup_dir),
        },
        "mirror": crate::mirror::status(storage.root()),
        "sync": state.sync.status(),
        "sealed": crate::svc::seal::has_data_key(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_set_aside_are_found_by_kind() {
        let dir = std::env::temp_dir().join(format!("glyx-health-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let notes = dir.join("glyx.notes");
        std::fs::create_dir_all(&notes).unwrap();
        for f in ["k_a.json", "k_a.json.damaged", "k_a.json.damaged-20261101-090000", "k_b-laptop.json.merged", "k_c.json.unmerged", "_meta.json"] {
            std::fs::write(notes.join(f), "{}").unwrap();
        }
        std::fs::write(dir.join("glyx.todo.json.damaged"), "{").unwrap();
        let a = aside(&dir);
        assert_eq!(a.damaged, ["glyx.notes/k_a.json.damaged", "glyx.notes/k_a.json.damaged-20261101-090000", "glyx.todo.json.damaged"]);
        assert_eq!(a.unmerged, ["glyx.notes/k_c.json.unmerged"]);
        assert_eq!(a.merged, ["glyx.notes/k_b-laptop.json.merged"]);
        // No data folder yet: nothing, and no error.
        assert!(aside(&dir.join("none")).damaged.is_empty());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
