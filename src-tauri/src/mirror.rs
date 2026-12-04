//! A second copy of the backups, somewhere else (docs/data-safety.md §2.4): another disk, a NAS
//! share, a synced folder. The backups beside glyx.yml are on the disk the data is on, unless
//! the user moved the config folder; a disk that fails takes both. With a folder chosen in
//! Settings › Data & backups (`backupMirror` in this computer's prefs), every backup written is
//! copied to `<folder>\Glyx backup\`, with glyx.yml as it is now, and what Glyx pruned here goes
//! there too. Only files with the names Glyx gives its own are ever written or deleted there.

use std::path::{Path, PathBuf};

use serde_json::{json, Value};
use tauri::State;

use crate::error::{CallError, Code, CallResult};
use crate::state::AppState;

const PREF: &str = "backupMirror";
/// The folder made in the one the user chose, so nothing of theirs there has our names.
const FOLDER: &str = "Glyx backup";
/// What the last copy did, in the data folder's `state\`: { dir, at, copied, removed, error }.
const NOTE: &str = "mirror.json";

/// The folder the user chose for the second copy, if any.
pub fn target(data_root: &Path) -> Option<PathBuf> {
    crate::prefs::read(data_root).get(PREF).and_then(Value::as_str).filter(|d| !d.trim().is_empty()).map(PathBuf::from)
}

/// Whether `name` is a file Glyx itself wrote in `backup\` (`in_data`: in `backup\data\`): a
/// config backup `glyx-<stamp>.<ext>`, or a data snapshot `<stamp>.<computer>.json`.
fn ours(name: &str, in_data: bool) -> bool {
    if in_data {
        return name.strip_suffix(".json").and_then(|s| s.split_once('.')).is_some_and(|(stamp, by)| crate::stamp::stamp_secs(stamp).is_some() && !by.is_empty() && by.bytes().all(|b| b.is_ascii_alphanumeric()));
    }
    crate::backup::stamp_of(name).is_some()
}

fn names(dir: &Path, in_data: bool) -> Vec<String> {
    std::fs::read_dir(dir).map(|rd| rd.flatten().filter(|e| e.path().is_file()).map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| ours(n, in_data)).collect()).unwrap_or_default()
}

/// Makes `<dest>\Glyx backup\` hold what `backup_dir` holds of Glyx's own files, and the config
/// file beside it as it is now. A file is copied when it is not there or differs in size (a
/// backup is never changed once written); one of ours there that is gone here is deleted.
/// Returns how many were copied and removed.
pub fn sync(backup_dir: &Path, dest: &Path) -> Result<(usize, usize), String> {
    let io = |what: &str, p: &Path, e: std::io::Error| format!("cannot {what} {}: {e}", p.display());
    let root = dest.join(FOLDER);
    let (mut copied, mut removed) = (0, 0);
    for (from, to, in_data) in [(backup_dir.to_path_buf(), root.clone(), false), (backup_dir.join("data"), root.join("data"), true)] {
        std::fs::create_dir_all(&to).map_err(|e| io("make", &to, e))?;
        let here = names(&from, in_data);
        for n in &here {
            let (src, dst) = (from.join(n), to.join(n));
            let len = |p: &Path| std::fs::metadata(p).map(|m| m.len()).ok();
            if len(&dst).is_none() || len(&dst) != len(&src) {
                let bytes = std::fs::read(&src).map_err(|e| io("read", &src, e))?;
                crate::files::write_replace(&dst, &bytes).map_err(|e| io("write", &dst, e))?;
                copied += 1;
            }
        }
        for n in names(&to, in_data).into_iter().filter(|n| !here.contains(n)) {
            let gone = to.join(&n);
            std::fs::remove_file(&gone).map_err(|e| io("delete", &gone, e))?;
            removed += 1;
        }
    }
    // The config as it is now: the newest config backup holds the text before the last save.
    if let Some(config_dir) = backup_dir.parent() {
        for n in ["glyx.yml", "glyx.json"] {
            let src = config_dir.join(n);
            if let Ok(bytes) = std::fs::read(&src) {
                if std::fs::read(root.join(n)).ok().as_deref() != Some(&bytes[..]) {
                    crate::files::write_replace(&root.join(n), &bytes).map_err(|e| io("write", &root.join(n), e))?;
                    copied += 1;
                }
            }
        }
    }
    Ok((copied, removed))
}

/// Copies now, when a folder is chosen, and notes how it went for Settings (`status`).
pub fn run(data_root: &Path, backup_dir: &Path) {
    let Some(dest) = target(data_root) else { return };
    let done = sync(backup_dir, &dest);
    if let Err(e) = &done {
        log::error!("the second copy of the backups was not made: {e}");
    }
    let (copied, removed) = done.clone().unwrap_or((0, 0));
    let note = json!({ "dir": dest.to_string_lossy(), "at": crate::svc::storage::now_ms(), "copied": copied, "removed": removed, "error": done.err() });
    let path = data_root.join("state").join(NOTE);
    if crate::locations::writing(&path).is_ok() {
        let _ = std::fs::create_dir_all(data_root.join("state"));
        let _ = crate::files::write_replace(&path, note.to_string().as_bytes());
    }
}

/// `run` on a thread of its own: a save from Settings does not wait for another disk or a share.
pub fn later(data_root: &Path, backup_dir: &Path) {
    if target(data_root).is_none() {
        return;
    }
    let (root, dir) = (data_root.to_path_buf(), backup_dir.to_path_buf());
    let _ = std::thread::Builder::new().name("glyx-mirror".into()).spawn(move || run(&root, &dir));
}

/// The second copy as Settings shows it: { dir (null: none chosen), at, copied, removed, error }
/// of the last copy to that folder.
pub fn status(data_root: &Path) -> Value {
    let dir = target(data_root).map(|d| d.to_string_lossy().into_owned());
    let last = std::fs::read(data_root.join("state").join(NOTE)).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).filter(|n| n["dir"].as_str() == dir.as_deref());
    let last = last.unwrap_or(Value::Null);
    json!({ "dir": dir, "at": last["at"], "copied": last["copied"], "removed": last["removed"], "error": last["error"] })
}

/// Reads the second copy's state; with `dir`, chooses its folder (empty: none) and copies now.
/// A folder Glyx cannot write to is refused, and the choice stays as it was.
#[tauri::command(async)]
pub fn data_backup_mirror(state: State<'_, AppState>, dir: Option<String>) -> CallResult<Value> {
    let root = &state.paths.data_root;
    if let Some(dir) = dir {
        if let Some(why) = state.storage.read_only() {
            return Err(CallError::new(Code::ReadOnly, why));
        }
        let dir = dir.trim().to_string();
        let backup_dir = state.paths.config_dir.join("backup");
        if !dir.is_empty() {
            let dest = PathBuf::from(&dir);
            if !dest.is_absolute() || dest.starts_with(&backup_dir) {
                return Err(CallError::bad_args("Choose a folder outside Glyx's own backup folder."));
            }
            // Tried before it is kept: a folder that cannot be written to protects nothing.
            let _ = std::fs::create_dir_all(&backup_dir);
            sync(&backup_dir, &dest).map_err(CallError::bad_args)?;
        }
        crate::prefs::update(root, |prefs| {
            prefs.insert(PREF.into(), json!(dir));
        });
        run(root, &backup_dir);
    }
    Ok(status(root))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_second_copy_follows_the_backups_and_touches_nothing_else() {
        let dir = std::env::temp_dir().join(format!("glyx-mirror-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let (config, dest) = (dir.join("config"), dir.join("usb"));
        let backup = config.join("backup");
        std::fs::create_dir_all(backup.join("data")).unwrap();
        std::fs::create_dir_all(&dest).unwrap();
        let put = |p: PathBuf, text: &str| std::fs::write(p, text).unwrap();
        put(config.join("glyx.yml"), "pages: [1]\n");
        put(backup.join("glyx-20261101-090000.yml"), "pages: []\n");
        put(backup.join("glyx.yml.before-grid"), "mine\n");
        put(backup.join("data").join("20261101-090000.ab12.json"), "{\"data\":{}}");
        put(backup.join("data").join("notes.txt"), "mine\n");
        // The user's own files in the folder chosen, one of them named like a backup of ours
        // but not in our folder.
        put(dest.join("glyx-20200101-000000.yml"), "theirs\n");
        assert_eq!(sync(&backup, &dest).unwrap(), (3, 0));
        let there = dest.join(FOLDER);
        let read = |p: PathBuf| std::fs::read_to_string(p).ok();
        assert_eq!(read(there.join("glyx-20261101-090000.yml")).as_deref(), Some("pages: []\n"));
        assert_eq!(read(there.join("data").join("20261101-090000.ab12.json")).as_deref(), Some("{\"data\":{}}"));
        assert_eq!(read(there.join("glyx.yml")).as_deref(), Some("pages: [1]\n"));
        // Not ours by name: not copied.
        assert!(read(there.join("glyx.yml.before-grid")).is_none() && read(there.join("data").join("notes.txt")).is_none());
        // Nothing changed: nothing copied again.
        assert_eq!(sync(&backup, &dest).unwrap(), (0, 0));
        // A backup pruned here goes there; a new one and the config's new text come; a file of
        // the user's put in our folder there stays, and so does theirs beside it.
        std::fs::remove_file(backup.join("data").join("20261101-090000.ab12.json")).unwrap();
        put(backup.join("data").join("20261102-090000.ab12.json"), "{\"data\":{\"a\":1}}");
        put(config.join("glyx.yml"), "pages: [1, 2]\n");
        put(there.join("data").join("readme.txt"), "theirs\n");
        assert_eq!(sync(&backup, &dest).unwrap(), (2, 1));
        assert!(read(there.join("data").join("20261101-090000.ab12.json")).is_none());
        assert_eq!(read(there.join("glyx.yml")).as_deref(), Some("pages: [1, 2]\n"));
        assert_eq!(read(there.join("data").join("readme.txt")).as_deref(), Some("theirs\n"));
        assert_eq!(read(dest.join("glyx-20200101-000000.yml")).as_deref(), Some("theirs\n"));
        // A folder that cannot be made says so.
        put(dir.join("file"), "");
        assert!(sync(&backup, &dir.join("file")).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
