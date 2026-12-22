//! A second copy of the backups, somewhere else (docs/data-safety.md §2.4): another disk, a NAS
//! share, a synced folder. The backups beside glyx.yml are on the disk the data is on, unless
//! the user moved the config folder; a disk that fails takes both. With a folder chosen in
//! Settings › Data & backups (`backupMirror` in this computer's prefs), every backup written is
//! copied to `<folder>\Glyx backup\`, with glyx.yml as it is now, and what Glyx pruned here goes
//! there too. Only files with the names Glyx gives its own are ever written there, and only the
//! ones this computer put there are ever deleted: a folder that holds another Glyx's second copy
//! (this computer before Windows was installed again, or another computer) keeps it.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use serde_json::{json, Value};
use tauri::State;

use crate::error::{CallError, Code, CallResult};
use crate::state::AppState;

const PREF: &str = "backupMirror";
/// The folder made in the one the user chose, so nothing of theirs there has our names.
const FOLDER: &str = "Glyx backup";
/// What the last copy did, in the data folder's `state\`: { dir, at, copied, removed, error,
/// files }. `files`: what this computer put in that folder (`data/<name>` for a data snapshot,
/// the config file's name once its text went there), the only ones `sync` may delete there.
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

/// Glyx's own files in `dir`. A folder not made yet holds none; one that cannot be listed is not
/// an empty one, and says so: what was copied from it must not go from the second copy.
fn names(dir: &Path, in_data: bool) -> std::io::Result<Vec<String>> {
    match std::fs::read_dir(dir) {
        Ok(rd) => Ok(rd.flatten().filter(|e| e.path().is_file()).map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| ours(n, in_data)).collect()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(e),
    }
}

/// What this computer put in `dest` so far, as the note of its last copy there says.
fn put_there(data_root: &Path, dest: &Path) -> BTreeSet<String> {
    let note = std::fs::read(data_root.join("state").join(NOTE)).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).unwrap_or(Value::Null);
    if note["dir"].as_str() != Some(&*dest.to_string_lossy()) {
        return BTreeSet::new();
    }
    note["files"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_string).collect()
}

/// Makes `<dest>\Glyx backup\` hold what `backup_dir` holds of Glyx's own files, and the config
/// file beside it as it is now. A file is copied when it is not there or differs in size (a
/// backup is never changed once written); one this computer put there (`mine`) that is gone
/// here is deleted. A file of ours by its name that this computer did not put there is another
/// Glyx's second copy, perhaps the only one left of a disk that failed: it stays, and so does a
/// config file found there, under a name of its own. Returns how many were copied and removed,
/// and what this computer has there now.
pub fn sync(backup_dir: &Path, dest: &Path, mine: &BTreeSet<String>) -> Result<(usize, usize, BTreeSet<String>), String> {
    let io = |what: &str, p: &Path, e: std::io::Error| format!("cannot {what} {}: {e}", p.display());
    let root = dest.join(FOLDER);
    let (mut copied, mut removed) = (0, 0);
    let mut there_now = BTreeSet::new();
    for (from, to, in_data) in [(backup_dir.to_path_buf(), root.clone(), false), (backup_dir.join("data"), root.join("data"), true)] {
        let as_mine = |n: &str| if in_data { format!("data/{n}") } else { n.to_string() };
        std::fs::create_dir_all(&to).map_err(|e| io("make", &to, e))?;
        let here = names(&from, in_data).map_err(|e| io("list", &from, e))?;
        for n in &here {
            let (src, dst) = (from.join(n), to.join(n));
            let len = |p: &Path| std::fs::metadata(p).map(|m| m.len()).ok();
            if len(&dst).is_none() || len(&dst) != len(&src) {
                let bytes = std::fs::read(&src).map_err(|e| io("read", &src, e))?;
                crate::files::write_replace(&dst, &bytes).map_err(|e| io("write", &dst, e))?;
                copied += 1;
            }
            there_now.insert(as_mine(n));
        }
        for n in names(&to, in_data).map_err(|e| io("list", &to, e))?.into_iter().filter(|n| !here.contains(n) && mine.contains(&as_mine(n))) {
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
                let there = root.join(n);
                let had = std::fs::read(&there).ok();
                if had.as_deref() != Some(&bytes[..]) {
                    // Another Glyx's config, the newest text it had: kept beside, not written over.
                    if had.is_some() && !mine.contains(n) {
                        let aside = root.join(format!("{n}.found-{}", crate::stamp::utc_stamp(std::time::SystemTime::now())));
                        std::fs::rename(&there, &aside).map_err(|e| io("keep", &there, e))?;
                    }
                    crate::files::write_replace(&there, &bytes).map_err(|e| io("write", &there, e))?;
                    copied += 1;
                }
                there_now.insert(n.to_string());
            }
        }
    }
    Ok((copied, removed, there_now))
}

/// Copies now, when a folder is chosen, and notes how it went for Settings (`status`).
pub fn run(data_root: &Path, backup_dir: &Path) {
    let Some(dest) = target(data_root) else { return };
    let mine = put_there(data_root, &dest);
    let done = sync(backup_dir, &dest, &mine);
    if let Err(e) = &done {
        log::error!("the second copy of the backups was not made: {e}");
    }
    // A copy that failed part way keeps the list as it was: what it names is still this computer's.
    let (copied, removed, files) = done.clone().unwrap_or((0, 0, mine));
    let note = json!({ "dir": dest.to_string_lossy(), "at": crate::svc::storage::now_ms(), "copied": copied, "removed": removed, "error": done.err(), "files": files });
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
            sync(&backup_dir, &dest, &put_there(root, &dest)).map_err(CallError::bad_args)?;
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
        let none = BTreeSet::new();
        let (copied, removed, mine) = sync(&backup, &dest, &none).unwrap();
        assert_eq!((copied, removed), (3, 0));
        assert_eq!(mine.iter().map(String::as_str).collect::<Vec<_>>(), ["data/20261101-090000.ab12.json", "glyx-20261101-090000.yml", "glyx.yml"]);
        let there = dest.join(FOLDER);
        let read = |p: PathBuf| std::fs::read_to_string(p).ok();
        assert_eq!(read(there.join("glyx-20261101-090000.yml")).as_deref(), Some("pages: []\n"));
        assert_eq!(read(there.join("data").join("20261101-090000.ab12.json")).as_deref(), Some("{\"data\":{}}"));
        assert_eq!(read(there.join("glyx.yml")).as_deref(), Some("pages: [1]\n"));
        // Not ours by name: not copied.
        assert!(read(there.join("glyx.yml.before-grid")).is_none() && read(there.join("data").join("notes.txt")).is_none());
        // Nothing changed: nothing copied again.
        let (copied, removed, mine) = sync(&backup, &dest, &mine).unwrap();
        assert_eq!((copied, removed), (0, 0));
        // A backup pruned here goes there; a new one and the config's new text come; a file of
        // the user's put in our folder there stays, and so does theirs beside it.
        std::fs::remove_file(backup.join("data").join("20261101-090000.ab12.json")).unwrap();
        put(backup.join("data").join("20261102-090000.ab12.json"), "{\"data\":{\"a\":1}}");
        put(config.join("glyx.yml"), "pages: [1, 2]\n");
        put(there.join("data").join("readme.txt"), "theirs\n");
        let (copied, removed, mine) = sync(&backup, &dest, &mine).unwrap();
        assert_eq!((copied, removed), (2, 1));
        assert!(mine.contains("data/20261102-090000.ab12.json") && !mine.contains("data/20261101-090000.ab12.json"));
        assert!(read(there.join("data").join("20261101-090000.ab12.json")).is_none());
        assert_eq!(read(there.join("glyx.yml")).as_deref(), Some("pages: [1, 2]\n"));
        assert_eq!(read(there.join("data").join("readme.txt")).as_deref(), Some("theirs\n"));
        assert_eq!(read(dest.join("glyx-20200101-000000.yml")).as_deref(), Some("theirs\n"));
        // A folder that cannot be made says so.
        put(dir.join("file"), "");
        assert!(sync(&backup, &dir.join("file"), &mine).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_folder_that_holds_another_glyxs_second_copy_keeps_it() {
        let dir = std::env::temp_dir().join(format!("glyx-mirror-found-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let (data, config, dest) = (dir.join("data"), dir.join("config"), dir.join("nas"));
        let backup = config.join("backup");
        let there = dest.join(FOLDER);
        std::fs::create_dir_all(there.join("data")).unwrap();
        std::fs::create_dir_all(&backup).unwrap();
        let put = |p: PathBuf, text: &str| std::fs::write(p, text).unwrap();
        let read = |p: PathBuf| std::fs::read_to_string(p).ok();
        // What the disk that failed left there; Glyx installed again has a sample config and no
        // backup yet (no `backup\data` at all).
        put(there.join("glyx.yml"), "pages: [mine]\n");
        put(there.join("glyx-20261101-090000.yml"), "pages: [older]\n");
        put(there.join("data").join("20261101-090000.ab12.json"), "{\"data\":{\"todo\":1}}");
        put(config.join("glyx.yml"), "pages: [sample]\n");
        // Chosen in Settings: tried, then copied with the note kept (data_backup_mirror).
        sync(&backup, &dest, &put_there(&data, &dest)).unwrap();
        crate::prefs::update(&data, |prefs| {
            prefs.insert(PREF.into(), json!(dest.to_string_lossy()));
        });
        run(&data, &backup);
        assert_eq!(read(there.join("glyx-20261101-090000.yml")).as_deref(), Some("pages: [older]\n"));
        assert_eq!(read(there.join("data").join("20261101-090000.ab12.json")).as_deref(), Some("{\"data\":{\"todo\":1}}"));
        assert_eq!(read(there.join("glyx.yml")).as_deref(), Some("pages: [sample]\n"));
        let found: Vec<_> = std::fs::read_dir(&there).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| n.starts_with("glyx.yml.found-")).collect();
        assert_eq!(found.len(), 1, "the config found there is kept beside: {found:?}");
        assert_eq!(read(there.join(&found[0])).as_deref(), Some("pages: [mine]\n"));
        assert_eq!(status(&data)["removed"], json!(0));
        // This computer's own backups come and go there as before, the other's still untouched,
        // and its own config's next text is written over its last, with nothing more kept beside.
        put(backup.join("glyx-20261222-090000.yml"), "pages: [sample]\n");
        put(config.join("glyx.yml"), "pages: [sample, 2]\n");
        run(&data, &backup);
        assert_eq!(read(there.join("glyx-20261222-090000.yml")).as_deref(), Some("pages: [sample]\n"));
        std::fs::remove_file(backup.join("glyx-20261222-090000.yml")).unwrap();
        run(&data, &backup);
        assert!(read(there.join("glyx-20261222-090000.yml")).is_none());
        assert_eq!(status(&data)["removed"], json!(1));
        assert_eq!(read(there.join("glyx-20261101-090000.yml")).as_deref(), Some("pages: [older]\n"));
        assert_eq!(read(there.join("glyx.yml")).as_deref(), Some("pages: [sample, 2]\n"));
        assert_eq!(std::fs::read_dir(&there).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with("glyx.yml.found-")).count(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
