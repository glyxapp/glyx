//! Where Glyx keeps its files (docs/settings.md §2.1). Two folders, each movable on its own:
//!
//! - config: `glyx.yml`, `glyx.yml.bak` and `backup\`, worth syncing between computers;
//! - data: `data\` (widget storage with its `cache\` and `trash\`, pill positions), `state\`
//!   (this computer's prefs), `claude-status\` and `plugins\` (installed plugins), which belong
//!   to one computer.
//!
//! Both default to `%APPDATA%\Glyx`. Moving either writes `location.json` there, the one file
//! that never moves, so Glyx and `glyx --claude-statusline` can find the folders again.
//!
//! A data folder can be read-only for a while (docs/widget-data.md §5.4): while it moves, from
//! the copy until Glyx restarts, so nothing lands in the old folder once it is copied; and while
//! the folder the user chose is missing, so nothing goes to the default folder that stands in
//! for it. Everything that writes there asks `writing` first.

use std::path::{Path, PathBuf};
use std::sync::{RwLock, RwLockReadGuard};

use serde::{Deserialize, Serialize};

use crate::error::{CallError, Code, CallResult};

pub const POINTER: &str = "location.json";
pub const CONFIG_ITEMS: [&str; 7] = ["glyx.yml", "glyx.yaml", "glyx.json", "glyx.yml.bak", "glyx.yaml.bak", "glyx.json.bak", "backup"];
pub const DATA_ITEMS: [&str; 4] = ["data", "state", "claude-status", "plugins"];

#[derive(Debug, Default, Serialize, Deserialize)]
struct Pointer {
    #[serde(skip_serializing_if = "Option::is_none")]
    config: Option<PathBuf>,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<PathBuf>,
}

#[derive(Debug, Clone)]
pub struct Locations {
    pub config: PathBuf,
    pub data: PathBuf,
    /// `%APPDATA%\Glyx`: the default for both, and where `location.json` lives.
    pub default: PathBuf,
    /// A chosen config folder that is missing (an unplugged drive, say); the default is used instead.
    pub warnings: Vec<String>,
    /// The chosen data folder, when it is missing: `data` is the default then, read-only until the
    /// user chooses (`hold_missing`).
    pub missing_data: Option<PathBuf>,
    /// `location.json` is there but cannot be read: which folders the user chose is not known,
    /// so the default ones are read and nothing is written to them (`hold_missing`), and no new
    /// glyx.yml is made there. Says why, for the warning.
    pub unreadable: Option<String>,
    /// The chosen config folder, when it is missing (a drive that mounts after login, a share):
    /// `config` is the default then, with no sample dashboard made there, glyx.yml taking no
    /// writes and this computer's own option values kept (`hold_missing`).
    pub missing_config: Option<PathBuf>,
}

/// `%APPDATA%\Glyx` (Tauri's `config_dir()/Glyx`); computed here because the statusline
/// command runs without starting the app.
pub fn default_dir() -> Option<PathBuf> {
    let home = || std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from);
    let base = if cfg!(windows) {
        std::env::var_os("APPDATA").map(PathBuf::from)
    } else if cfg!(target_os = "macos") {
        home().map(|h| h.join("Library/Application Support"))
    } else {
        std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from).or_else(|| home().map(|h| h.join(".config")))
    }?;
    Some(base.join("Glyx"))
}

pub fn resolve() -> Option<Locations> {
    if let Some(dir) = crate::state::isolated_config_dir() {
        return Some(Locations { config: dir.clone(), data: dir.clone(), default: dir, warnings: Vec::new(), missing_data: None, unreadable: None, missing_config: None });
    }
    Some(resolve_in(default_dir()?))
}

fn resolve_in(default: PathBuf) -> Locations {
    let pointer = match read_pointer(&default) {
        Ok(p) => p,
        Err(e) => {
            // Not the default folders quietly: the user's may be elsewhere, and writing here would
            // start a second copy of their dashboard and data.
            log::warn!("{e}");
            let why = format!("{e}. Glyx shows the default folder {} read-only until it can be read; fix or remove the file, then restart Glyx.", default.display());
            return Locations { config: default.clone(), data: default.clone(), warnings: vec![why.clone()], default, missing_data: None, unreadable: Some(why), missing_config: None };
        }
    };
    let mut warnings = Vec::new();
    let (config, missing_config) = match pointer.config {
        Some(dir) if dir.is_dir() => (dir, None),
        Some(dir) => {
            warnings.push(format!("The config folder {} is not available, so Glyx shows the default folder and saves no change to the dashboard until it is back; restart Glyx once it is.", dir.display()));
            (default.clone(), Some(dir))
        }
        None => (default.clone(), None),
    };
    // A missing data folder is not stood in for quietly: two copies of the user's data would
    // part ways. The default is read, and written only once the user says so.
    let (data, missing_data) = match pointer.data {
        Some(dir) if dir.is_dir() => (dir, None),
        Some(dir) => (default.clone(), Some(dir)),
        None => (default.clone(), None),
    };
    Locations { config, data, default, warnings, missing_data, unreadable: None, missing_config }
}

/// What a page and Settings are told while the chosen data folder `dir` is missing.
pub fn missing_message(dir: &Path) -> String {
    format!(
        "The data folder {} is not available, so Glyx runs read-only and keeps nothing widgets save. Retry once it is back, or use the default folder (Settings › Data & backups).",
        dir.display()
    )
}

/// Makes the data folder read-only while the one the user chose is missing (`missing_data`).
/// So too while `location.json` cannot be read (`unreadable`).
pub fn hold_missing(locs: &Locations) {
    if let Some(dir) = &locs.missing_data {
        set_read_only(&locs.data, Some(missing_message(dir)));
    } else if let Some(why) = &locs.unreadable {
        set_read_only(&locs.data, Some(why.clone()));
    }
    // Which config folder the user chose is not known either: Settings, an import or a restore
    // writing glyx.yml here would start a second dashboard beside theirs.
    if let Some(why) = &locs.unreadable {
        hold_config(&locs.config, Some(format!("Settings are not saved: Glyx cannot read location.json, so it does not know which glyx.yml is yours. {why}")));
    } else if let Some(dir) = &locs.missing_config {
        // A dashboard saved here would part from the user's, in the folder that is back later.
        hold_config(&locs.config, Some(format!("Settings are not saved: your config folder {} is not available. Restart Glyx once it is back.", dir.display())));
    }
}

/// Config folders whose glyx.yml takes no writes now, with why (`hold_missing`).
static CONFIG_HELD: RwLock<Vec<(PathBuf, String)>> = RwLock::new(Vec::new());

/// Makes the config folder `dir` take no writes of glyx.yml (`why`), or take them again (None).
pub fn hold_config(dir: &Path, why: Option<String>) {
    let mut list = CONFIG_HELD.write().unwrap();
    list.retain(|(d, _)| d != dir);
    if let Some(why) = why {
        list.push((dir.to_path_buf(), why));
    }
}

/// READ_ONLY, with why, when config file `path` takes no writes now.
pub fn config_writable(path: &Path) -> CallResult<()> {
    match CONFIG_HELD.read().unwrap().iter().find(|(d, _)| path.starts_with(d)) {
        Some((_, why)) => Err(CallError::new(Code::ReadOnly, why.clone())),
        None => Ok(()),
    }
}

/// From now on the data folder is the default one: the chosen one, missing, is forgotten.
pub fn forget_data(default: &Path) -> std::io::Result<()> {
    let mut pointer = read_pointer(default).map_err(std::io::Error::other)?;
    pointer.data = None;
    write_pointer(default, &pointer)
}

/// The data folders that take no writes now, with why; by folder, so tests with folders of
/// their own never meet.
static READ_ONLY: RwLock<Vec<(PathBuf, String)>> = RwLock::new(Vec::new());

/// Held while a file of a data folder is written: the folder does not turn read-only before the
/// write is done, so nothing is written there once `set_read_only` returns.
pub struct Writing {
    _guard: RwLockReadGuard<'static, Vec<(PathBuf, String)>>,
}

/// Why `path`, in data folder `root`, takes no writes. Only Glyx's own items count: the config
/// folder may be the same folder, and stays writable.
fn why_of<'a>(list: &'a [(PathBuf, String)], path: &Path) -> Option<&'a str> {
    list.iter().find(|(root, _)| DATA_ITEMS.iter().any(|n| path.starts_with(root.join(n)))).map(|(_, why)| why.as_str())
}

/// Why `path` takes no writes now; None when it does.
pub fn read_only(path: &Path) -> Option<String> {
    why_of(&READ_ONLY.read().unwrap(), path).map(str::to_string)
}

/// Leave to write `path`, held until the write is done; READ_ONLY, with why, when the data folder
/// it is in takes no writes.
pub fn writing(path: &Path) -> CallResult<Writing> {
    let guard = READ_ONLY.read().unwrap();
    if let Some(why) = why_of(&guard, path) {
        return Err(CallError::new(Code::ReadOnly, why));
    }
    Ok(Writing { _guard: guard })
}

/// Makes data folder `root` read-only (`why`) or writable again (None). Waits for the writes
/// under way there.
pub fn set_read_only(root: &Path, why: Option<String>) {
    let mut list = READ_ONLY.write().unwrap();
    list.retain(|(r, _)| r != root);
    if let Some(why) = why {
        list.push((root.to_path_buf(), why));
    }
}

/// `location.json`: none when it is not there; an error when it is there but cannot be read or
/// is not one Glyx understands, so nothing takes the default folders for the user's quietly.
fn read_pointer(default: &Path) -> Result<Pointer, String> {
    let path = default.join(POINTER);
    match crate::files::read_opt(&path) {
        Ok(None) => Ok(Pointer::default()),
        Ok(Some(b)) => serde_json::from_slice(&b).map_err(|e| format!("{} is damaged ({e})", path.display())),
        Err(e) => Err(format!("{} cannot be read ({e})", path.display())),
    }
}

fn write_pointer(default: &Path, pointer: &Pointer) -> std::io::Result<()> {
    let path = default.join(POINTER);
    if pointer.config.is_none() && pointer.data.is_none() {
        return match std::fs::remove_file(&path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        };
    }
    std::fs::create_dir_all(default)?;
    crate::files::write_replace(&path, &serde_json::to_vec_pretty(pointer).unwrap_or_default())
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Kind {
    Config,
    Data,
}

impl Kind {
    fn items(self) -> &'static [&'static str] {
        match self {
            Kind::Config => &CONFIG_ITEMS,
            Kind::Data => &DATA_ITEMS,
        }
    }
}

/// Why a move did not happen; `Occupied` lets the UI offer to use what is already there.
#[derive(Debug, PartialEq)]
pub enum MoveError {
    Occupied,
    Failed(String),
}

/// Moves one folder's files to `target` (`None`: back to the default) and points Glyx at it.
/// With `adopt`, files already in `target` are used as they are and the current ones stay where
/// they were, e.g. a glyx.yml in a folder synced from another computer. Glyx must restart after.
pub fn relocate(locs: &Locations, kind: Kind, target: Option<PathBuf>, adopt: bool) -> Result<(), MoveError> {
    let fail = |m: String| MoveError::Failed(m);
    let current = match kind {
        Kind::Config => &locs.config,
        Kind::Data => &locs.data,
    };
    let target = target.unwrap_or_else(|| locs.default.clone());
    if !target.is_absolute() {
        return Err(fail("Choose a full folder path.".into()));
    }
    if same_dir(&target, current) {
        return Ok(());
    }
    if kind.items().iter().any(|name| target.starts_with(current.join(name))) {
        return Err(fail("Choose a folder outside the one being moved.".into()));
    }
    // Read first: one that cannot be read is not written over, and nothing is copied for it.
    let mut pointer = read_pointer(&locs.default).map_err(fail)?;
    std::fs::create_dir_all(&target).map_err(|e| fail(format!("Cannot use {}: {e}", target.display())))?;
    let probe = target.join(".glyx-write-test");
    std::fs::write(&probe, b"").and_then(|_| std::fs::remove_file(&probe)).map_err(|_| fail(format!("Glyx cannot write to {}.", target.display())))?;
    let present = |dir: &Path| match kind {
        Kind::Config => ["glyx.yml", "glyx.yaml", "glyx.json"].iter().any(|n| dir.join(n).is_file()),
        Kind::Data => ["data", "state"].iter().any(|n| dir.join(n).is_dir()),
    };
    if !adopt {
        // Not only a dashboard or data of Glyx's: any folder or file of the names moved (a
        // `backup` of the user's own in a cloud folder's root) would get Glyx's merged in, be
        // taken away on a failed copy, and be moved along at the next move.
        if present(&target) || kind.items().iter().any(|name| target.join(name).exists()) {
            return Err(MoveError::Occupied);
        }
        let mut copied: Vec<PathBuf> = Vec::new();
        for name in kind.items() {
            let from = current.join(name);
            if !from.exists() {
                continue;
            }
            let to = target.join(name);
            if let Err(e) = copy_all(&from, &to) {
                for p in &copied {
                    let _ = remove_all(p);
                }
                let _ = remove_all(&to);
                return Err(fail(format!("Copying {name} failed: {e}")));
            }
            copied.push(to);
        }
        // On the disk before the originals go: a power cut or a drive pulled in the next
        // seconds would otherwise leave Glyx pointing at copies that never reached it.
        for p in &copied {
            if let Err(e) = flush_all(p) {
                for p in &copied {
                    let _ = remove_all(p);
                }
                return Err(fail(format!("The copy in {} could not be written to the disk: {e}", p.display())));
            }
        }
    }
    let value = (!same_dir(&target, &locs.default)).then_some(target);
    match kind {
        Kind::Config => pointer.config = value,
        Kind::Data => pointer.data = value,
    }
    write_pointer(&locs.default, &pointer).map_err(|e| fail(format!("Cannot save the new location: {e}")))?;
    if !adopt {
        // Copies are in place and Glyx points at them; the originals can go.
        for name in kind.items() {
            let _ = remove_all(&current.join(name));
        }
    }
    Ok(())
}

fn same_dir(a: &Path, b: &Path) -> bool {
    match (a.canonicalize(), b.canonicalize()) {
        (Ok(a), Ok(b)) => a == b,
        _ => a == b,
    }
}

pub fn copy_all(from: &Path, to: &Path) -> std::io::Result<()> {
    if from.is_dir() {
        std::fs::create_dir_all(to)?;
        for e in std::fs::read_dir(from)? {
            let e = e?;
            copy_all(&e.path(), &to.join(e.file_name()))?;
        }
        Ok(())
    } else {
        std::fs::copy(from, to).map(|_| ())
    }
}

/// Every file under `p` written through to the disk (`sync_all`).
fn flush_all(p: &Path) -> std::io::Result<()> {
    if p.is_dir() {
        for e in std::fs::read_dir(p)? {
            flush_all(&e?.path())?;
        }
        Ok(())
    } else {
        std::fs::OpenOptions::new().write(true).open(p)?.sync_all()
    }
}

fn remove_all(p: &Path) -> std::io::Result<()> {
    if p.is_dir() {
        std::fs::remove_dir_all(p)
    } else if p.exists() {
        std::fs::remove_file(p)
    } else {
        Ok(())
    }
}

/// Total size in bytes and number of files under `p`.
pub fn usage(p: &Path) -> (u64, u64) {
    match std::fs::metadata(p) {
        Ok(m) if m.is_dir() => std::fs::read_dir(p)
            .map(|rd| rd.flatten().map(|e| usage(&e.path())).fold((0, 0), |a, b| (a.0 + b.0, a.1 + b.1)))
            .unwrap_or((0, 0)),
        Ok(m) => (m.len(), 1),
        Err(_) => (0, 0),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("glyx-loc-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn moves_and_points_back() {
        let root = temp("move");
        let default = root.join("default");
        std::fs::create_dir_all(default.join("backup")).unwrap();
        std::fs::write(default.join("glyx.yml"), "pages: []").unwrap();
        std::fs::write(default.join("backup").join("glyx-1.yml"), "x").unwrap();
        std::fs::create_dir_all(default.join("data")).unwrap();
        std::fs::write(default.join("data").join("p.json"), "{}").unwrap();

        let locs = resolve_in(default.clone());
        let synced = root.join("synced");
        relocate(&locs, Kind::Config, Some(synced.clone()), false).unwrap();
        assert!(synced.join("glyx.yml").is_file() && synced.join("backup").join("glyx-1.yml").is_file());
        assert!(!default.join("glyx.yml").exists());
        // Data stays where it was.
        assert!(default.join("data").join("p.json").is_file());
        let locs = resolve_in(default.clone());
        assert_eq!((locs.config.clone(), locs.data.clone()), (synced.clone(), default.clone()));

        // A folder that already has a config is not overwritten unless the user adopts it.
        let other = root.join("other");
        std::fs::create_dir_all(&other).unwrap();
        std::fs::write(other.join("glyx.yml"), "theirs").unwrap();
        assert_eq!(relocate(&locs, Kind::Config, Some(other.clone()), false), Err(MoveError::Occupied));
        relocate(&locs, Kind::Config, Some(other.clone()), true).unwrap();
        assert_eq!(std::fs::read_to_string(other.join("glyx.yml")).unwrap(), "theirs");
        assert!(synced.join("glyx.yml").is_file(), "adopting leaves the old files alone");

        // A folder with a `backup` of the user's own (not Glyx's): not taken for an empty one.
        let cloud = root.join("cloud");
        std::fs::create_dir_all(cloud.join("backup")).unwrap();
        std::fs::write(cloud.join("backup").join("photos.zip"), "mine").unwrap();
        let locs = resolve_in(default.clone());
        assert_eq!(relocate(&locs, Kind::Config, Some(cloud.clone()), false), Err(MoveError::Occupied));
        assert_eq!(std::fs::read_to_string(cloud.join("backup").join("photos.zip")).unwrap(), "mine");

        // A chosen config folder that is missing as Glyx starts (a drive mounted later): the
        // default is shown, glyx.yml there takes no write, and it is said which folder is missing.
        let gone = root.join("unplugged");
        let mut pointer = read_pointer(&default).unwrap();
        pointer.config = Some(gone.clone());
        write_pointer(&default, &pointer).unwrap();
        let locs = resolve_in(default.clone());
        assert_eq!((locs.config.clone(), locs.missing_config.clone()), (default.clone(), Some(gone.clone())));
        hold_missing(&locs);
        assert!(config_writable(&default.join("glyx.yml")).is_err());
        hold_config(&default, None);
        pointer.config = Some(other.clone());
        write_pointer(&default, &pointer).unwrap();

        // Back to the default removes the pointer.
        let locs = resolve_in(default.clone());
        relocate(&locs, Kind::Config, None, false).unwrap();
        assert!(!default.join(POINTER).exists());
        assert_eq!(std::fs::read_to_string(default.join("glyx.yml")).unwrap(), "theirs");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_shared_folders_own_cache_and_trash_are_left_alone() {
        let root = temp("shared");
        let default = root.join("default");
        std::fs::create_dir_all(default.join("data").join("cache")).unwrap();
        std::fs::write(default.join("data").join("cache").join("p.json"), "{}").unwrap();
        // The user's own folders that happen to have the names of Glyx's cache and trash.
        let shared = root.join("shared");
        for name in ["cache", "trash"] {
            std::fs::create_dir_all(shared.join(name)).unwrap();
            std::fs::write(shared.join(name).join("mine.txt"), "mine").unwrap();
        }
        let locs = resolve_in(default.clone());
        relocate(&locs, Kind::Data, Some(shared.clone()), false).unwrap();
        assert!(shared.join("data").join("cache").join("p.json").is_file());
        assert!(!shared.join("cache").join("p.json").exists());
        // Moving away again takes Glyx's files only.
        let locs = resolve_in(default.clone());
        relocate(&locs, Kind::Data, None, false).unwrap();
        assert!(default.join("data").join("cache").join("p.json").is_file());
        for name in ["cache", "trash"] {
            assert_eq!(std::fs::read_to_string(shared.join(name).join("mine.txt")).unwrap(), "mine");
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    /// An alarm of a widget a minute from `now`.
    fn alarm(now: u64) -> crate::svc::alarm::Alarm {
        crate::svc::alarm::Alarm { plugin: "glyx.timer".into(), instance: "timer-1".into(), name: "end".into(), at: now + 60_000, title: String::new(), body: String::new() }
    }

    #[test]
    fn read_only_fallback() {
        use crate::svc::{alarm::Alarms, storage::Storage};
        let root = temp("missing");
        write_pointer(&root, &Pointer { config: Some(root.join("gone-config")), data: Some(root.join("gone")) }).unwrap();
        let locs = resolve_in(root.clone());
        // A missing config folder still falls back, with a warning; a missing data folder is read
        // from the default one, which takes no writes.
        assert_eq!((locs.config.clone(), locs.warnings.len()), (root.clone(), 1));
        assert_eq!((locs.data.clone(), locs.missing_data.clone()), (root.clone(), Some(root.join("gone"))));
        hold_missing(&locs);
        let storage = Storage::new(locs.data.clone());
        let e = storage.set("glyx.todo", "todo:Home", serde_json::json!([1])).unwrap_err();
        assert_eq!(e.code, "READ_ONLY");
        assert!(e.message.contains(&root.join("gone").display().to_string()), "{}", e.message);
        assert_eq!(storage.read_only(), Some(e.message.clone()));
        let now = crate::svc::storage::now_ms();
        assert_eq!(Alarms::new(Some(root.join("state").join("alarms.json")), now).set(alarm(now), now).unwrap_err().code, "READ_ONLY");
        crate::prefs::write(&root, serde_json::json!({ "backupData": false }).as_object().unwrap());
        storage.flush().unwrap();
        for name in DATA_ITEMS {
            assert!(!root.join(name).exists(), "nothing goes to the default folder: {name}");
        }
        // The folder is back: Retry finds it (and restarts). Or the user takes the default folder
        // from now on: it takes writes at once, and Glyx no longer looks for the other.
        std::fs::create_dir_all(root.join("gone")).unwrap();
        assert!(resolve_in(root.clone()).missing_data.is_none());
        std::fs::remove_dir_all(root.join("gone")).unwrap();
        forget_data(&root).unwrap();
        storage.set_read_only(None);
        storage.set("glyx.todo", "todo:Home", serde_json::json!([1])).unwrap();
        let again = resolve_in(root.clone());
        assert_eq!((again.data, again.missing_data), (root.clone(), None));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn an_unreadable_pointer_is_not_taken_for_the_default_folders() {
        use crate::svc::storage::Storage;
        let root = temp("pointer");
        for broken in ["dir", "json"] {
            let _ = std::fs::remove_dir_all(&root);
            std::fs::create_dir_all(&root).unwrap();
            if broken == "dir" {
                std::fs::create_dir_all(root.join(POINTER)).unwrap();
            } else {
                std::fs::write(root.join(POINTER), "{ not json").unwrap();
            }
            let locs = resolve_in(root.clone());
            assert!(locs.unreadable.is_some() && locs.warnings.len() == 1, "{broken}");
            hold_missing(&locs);
            let storage = Storage::new(locs.data.clone());
            assert_eq!(storage.set("glyx.todo", "k", serde_json::json!(1)).unwrap_err().code, "READ_ONLY");
            // Nothing writes the pointer over either.
            assert!(forget_data(&root).is_err());
            assert!(relocate(&locs, Kind::Config, Some(root.join("other")), false).is_err());
            // Nor glyx.yml: Settings, an import and a restore are refused, and say why.
            std::fs::write(root.join("glyx.yml"), "pages: []
").unwrap();
            let rev = crate::settings::rev("pages: []
");
            let e = crate::settings::replace_file(&root.join("glyx.yml"), crate::settings::Backup::to(&root.join("backup")), &rev, "pages: [{ name: A }]
").unwrap_err();
            assert!(e.code == "READ_ONLY" && e.message.contains("location.json"), "{}", e.message);
            let e = crate::settings::apply_to_file(&root.join("glyx.yml"), crate::settings::Backup::to(&root.join("backup")), &rev, &[], true).unwrap_err();
            assert_eq!(e.code, "READ_ONLY");
            assert_eq!(std::fs::read_to_string(root.join("glyx.yml")).unwrap(), "pages: []
");
            hold_config(&root, None);
            set_read_only(&root, None);
            assert!(!root.join("data").exists());
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_move_saves_first_then_takes_no_writes() {
        use crate::svc::{alarm::Alarms, storage::Storage};
        use serde_json::json;
        let root = temp("move-ro");
        let default = root.join("default");
        let locs = resolve_in(default.clone());
        let storage = Storage::new(default.clone());
        // A batched write not saved yet, and one saved at once.
        storage.source_set("glyx.rss", "@src/main/k", json!({ "data": 1, "used": 1 }), None).unwrap();
        storage.set("glyx.todo", "todo:Home", json!([1])).unwrap();
        assert!(!default.join("data").join("cache").join("glyx.rss.json").exists());
        storage.freeze("moving").unwrap();
        assert!(default.join("data").join("cache").join("glyx.rss.json").is_file(), "saved before the copy");
        let now = crate::svc::storage::now_ms();
        let alarms = Alarms::new(Some(default.join("state").join("alarms.json")), now);
        relocate(&locs, Kind::Data, Some(root.join("new")), false).unwrap();
        assert!(root.join("new").join("data").join("cache").join("glyx.rss.json").is_file());
        // After the copy: a write is refused, a cache stays in memory, and nothing makes the old
        // folder again.
        assert_eq!(storage.set("glyx.todo", "todo:Home", json!([2])).unwrap_err().code, "READ_ONLY");
        storage.source_set("glyx.rss", "@src/main/k", json!({ "data": 2, "used": 2 }), None).unwrap();
        storage.flush().unwrap();
        assert_eq!(alarms.set(alarm(now), now).unwrap_err().code, "READ_ONLY");
        assert_eq!(alarms.due(now + 120_000).len(), 0);
        crate::prefs::write(&default, json!({ "backupData": false }).as_object().unwrap());
        for name in DATA_ITEMS {
            assert!(!default.join(name).exists(), "{name} is not made again in the old folder");
        }
        // A failed save stops the move before anything is read-only.
        let other = root.join("other");
        let busy = Storage::new(other.clone());
        std::fs::create_dir_all(other.join("data").join("cache").join("glyx.rss.json")).unwrap();
        busy.source_set("glyx.rss", "@src/main/k", json!({ "data": 1, "used": 1 }), None).unwrap();
        assert!(busy.freeze("moving").is_err());
        assert_eq!(busy.read_only(), None);
        set_read_only(&default, None);
        let _ = std::fs::remove_dir_all(&root);
    }
}
