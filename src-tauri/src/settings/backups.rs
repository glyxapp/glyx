//! Backups of glyx.yml (`glyx.yml.bak`, `backup\glyx-<stamp>.yml`): written before every save,
//! listed and restored from Settings › Backups, and pruned to the newest few.

use super::*;
use crate::error::OrInternal;

/// Backups kept in `backup\` (glyx-*.yml / .json), newest first.
pub(super) const KEEP_BACKUPS: usize = 10;
/// A widget's own edits of glyx.yml (`config.patch`) within this of the newest config backup add
/// no other (`write_backed_up`).
pub(super) const COALESCE: std::time::Duration = std::time::Duration::from_secs(5 * 60);
/// The text the last of a widget's own small edits left in a config file, by its path (as a
/// hash): the next one shares that run's backup only while the file still is that text. A
/// save from Settings, a restore or an edit by hand in between left a text no backup held
/// once the second small edit had written over glyx.yml.bak.
static RUN_LEFT: Mutex<Vec<(PathBuf, u64)>> = Mutex::new(Vec::new());

fn text_hash(text: &str) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    text.hash(&mut h);
    h.finish()
}

/// Notes `new` as what a small edit left in `path` (`RUN_LEFT`), once it is written.
fn run_left(path: &Path, new: &str, written: std::io::Result<()>) -> std::io::Result<()> {
    written?;
    let mut all = RUN_LEFT.lock().unwrap_or_else(|e| e.into_inner());
    all.retain(|(p, _)| p != path);
    all.push((path.to_path_buf(), text_hash(new)));
    Ok(())
}

/// Earlier versions of the config, newest first: glyx.yml.bak and backup\glyx-*.
#[tauri::command(async)]
pub fn settings_backups(state: State<'_, AppState>) -> Vec<Value> {
    let path = state.runtime.read().unwrap().config_path.clone();
    let mut out: Vec<(u64, Value)> = backup_files(&path, &state.paths.config_dir.join("backup"))
        .into_iter()
        .filter_map(|(name, p)| {
            let meta = std::fs::metadata(&p).ok()?;
            let secs = meta.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_secs();
            // Whether it reads as a config, so a repair puts back the newest that does (Diagnostics).
            // An empty one reads as a config with no pages: put back, it would take every
            // widget off the dashboard, and their secrets with them.
            let valid = std::fs::read_to_string(&p).is_ok_and(|t| !t.trim().is_empty() && config::parse(&t).is_ok());
            Some((secs, json!({ "name": name, "modified": secs, "size": meta.len(), "valid": valid })))
        })
        .collect();
    out.sort_by_key(|a| std::cmp::Reverse(a.0));
    out.into_iter().map(|(_, v)| v).collect()
}

/// Puts a backup back. It must be a valid config; the current file is backed up first. Its
/// widgets without an `id` get the one they had written down, so the data kept under it stays
/// theirs (`pin_ids`). Widgets it no longer has go to the trash, as from Settings, and those it
/// brings back that are in the trash come back with what they stored (docs/widget-data.md
/// §8.3). With `mode: "data"` the user's data of then (backup.rs snapshot) is merged in too: what
/// every widget shares is merged, never replaced, and a widget of the backup gets its own back
/// where this computer no longer has it, unless it came back from the trash (§8.8). Returns the new revision and, with data, what
/// the merge changed, or why the data could not be read (`dataError`: the config is restored all
/// the same).
#[tauri::command(async)]
pub fn settings_restore(app: AppHandle, state: State<'_, AppState>, name: String, mode: Option<String>) -> CallResult<Value> {
    let path = state.runtime.read().unwrap().config_path.clone();
    let backup_dir = state.paths.config_dir.join("backup");
    // Only names from the listing, so no path can be smuggled in.
    let source = backup_files(&path, &backup_dir)
        .into_iter()
        .find(|(n, _)| *n == name)
        .map(|(_, p)| p)
        .ok_or_else(|| CallError::bad_args("no such backup"))?;
    crate::locations::config_writable(&path)?;
    let restored = std::fs::read_to_string(&source).or_internal()?;
    config::parse(&restored).map_err(|e| CallError::new(Code::Invalid, format!("{name} is not a valid config: {e}")))?;
    // Read before the write below, whose pruning may take it. One that cannot be read does not
    // stop the config coming back: the result says so (`dataError`).
    let (snapshot, data_error) = match mode.as_deref() {
        Some("data") => match crate::backup::restorable(&backup_dir, &state.paths.data_root, &name).map(|(s, _)| crate::backup::load(&backup_dir, &s)).transpose() {
            Ok(s) => (s, None),
            Err(e) => (None, Some(e)),
        },
        _ => (None, None),
    };
    let (secrets_before, widgets_before) = {
        let rt = state.runtime.read().unwrap();
        (secret_fields(&rt.config, &rt.plugins), widget_keys(&rt))
    };
    // What the trash held before, as the preview saw it: those widgets get what they stored there,
    // not the snapshot's.
    let trashed: HashSet<(String, String)> = state.storage.trash().into_iter().map(|t| (t.plugin, t.id)).collect();
    let text = pin_ids(&restored, is_json(&path));
    {
        let _guard = WRITE.lock().unwrap();
        let current = read_config(&path)?;
        write_with_backup(&path, Backup::to(&backup_dir), &current, &text).or_internal()?;
    }
    config::reload(&app);
    let after = {
        let rt = state.runtime.read().unwrap();
        delete_removed_secrets(&secrets_before, &rt.config);
        widget_keys(&rt)
    };
    trash_removed(&state.storage, &widgets_before, &after);
    for w in after.iter().filter(|a| !widgets_before.iter().any(|b| b.plugin == a.plugin && b.id == a.id)) {
        if state.storage.restore_widget(&w.plugin, &w.id, &w.id).unwrap_or(false) {
            keep_secrets(&w.plugin, &w.id);
        }
    }
    let merged = snapshot.map(|data| {
        // The data as it is before the merge is kept too (backup.rs `safety`).
        crate::backup::safety(&state.storage, &backup_dir, SystemTime::now());
        let on: HashSet<(String, String)> = after.iter().map(|w| (w.plugin.clone(), w.id.clone())).collect();
        let report = {
            let rt = state.runtime.read().unwrap();
            let widget = crate::backup::restored_widget(&on, &trashed);
            let spec = crate::backup::MergeSpec { take: false, optional: false, dry: false, only_missing: true, widget: &widget };
            crate::backup::merge(&state.storage, &rt.plugins, &data, &spec)
        };
        crate::backup::tell(&app, &report);
        report.to_json()
    });
    Ok(json!({ "rev": rev(&text), "data": merged, "dataError": data_error }))
}

/// What of glyx.yml this computer shares with the others that share their dashboard, by part
/// (svc/sync/board.rs): None while the file does not read as a config, so a mistake in it stays
/// on the computer it was made on.
pub(crate) fn board_parts(app: &AppHandle) -> Option<crate::svc::sync::board::Parts> {
    let state = app.try_state::<AppState>()?;
    let path = {
        let rt = state.runtime.read().unwrap();
        if rt.error.is_some() {
            return None;
        }
        rt.config_path.clone()
    };
    board_parts_of(&read_config(&path).ok()?, is_json(&path))
}

/// `board_parts` of the file's text. None for no file or an empty one (deleted, being replaced,
/// its drive away): read as a dashboard with no pages, it would tell the other computers that
/// every page was deleted. A widget with no `id` in the file on a page kept on this computer
/// is this computer's own under the id the dashboard numbers it by (config.rs `runtime_ids`),
/// which is where it keeps its data.
pub(crate) fn board_parts_of(text: &str, json: bool) -> Option<crate::svc::sync::board::Parts> {
    if text.trim().is_empty() {
        return None;
    }
    let mut value = parse_value(text, json).ok()?;
    let ids = config::runtime_ids(&value);
    config::columns_to_grid(&mut value);
    let mut parts = crate::svc::sync::board::parts_of(&value);
    let mut ids = ids.into_iter().flatten();
    for page in value.get("pages").and_then(Value::as_array).into_iter().flatten() {
        let own = page.get("sync") == Some(&Value::Bool(false));
        for w in page.get("widgets").and_then(Value::as_array).into_iter().flatten().filter(|w| w.is_object()) {
            // One placed again (`use`, docs/profiles.md §6.3) on this computer's own page: what
            // it shows is the widget's, whose own page says where it stays.
            if let (Some(Some(id)), true, None) = (ids.next(), own, w.get("use")) {
                parts.own_widgets.insert(id);
            }
        }
    }
    Some(parts)
}

/// Puts parts of another computer's dashboard in glyx.yml (svc/sync/board.rs `apply_to`): the
/// result must be a valid config, the file is backed up first, widgets it no longer has go to the
/// trash and those it brings back from there come with what they stored. A file with comments of
/// the user's is written only when they said it may be (`drop_comments`, or *Always save* in
/// Settings, prefs.rs): the write drops them.
pub(crate) fn board_apply(app: &AppHandle, puts: &std::collections::BTreeMap<String, Value>, gone: &[String], drop_comments: bool) -> Result<(), crate::svc::sync::board::Refused> {
    board_write(app, drop_comments, |value| crate::svc::sync::board::apply_to(value, puts, gone))
}

/// Makes this computer's pages a profile of its own, named `name` (its name in the group) and
/// made by this computer's Windows name, each page with an id, before it first meets the
/// others' dashboard (svc/sync/board.rs `claim`, docs/profiles.md §6.5). Written as
/// `board_apply` writes, glyx.yml backed up first.
pub(crate) fn board_claim(app: &AppHandle, name: &str, drop_comments: bool) -> Result<(), crate::svc::sync::board::Refused> {
    let device = std::env::var("COMPUTERNAME").unwrap_or_default();
    let mut new_id = |prefix: &str| format!("{prefix}{}", crate::svc::sync::crypto::hex(&crate::svc::sync::crypto::random::<4>()));
    board_write(app, drop_comments, |value| {
        crate::svc::sync::board::claim(value, &device, name, &mut new_id);
    })
}

/// glyx.yml with `change` made to it, as the dashboard of another computer goes in: the result
/// must be a valid config, the file is backed up first, widgets it no longer has go to the trash
/// and those it brings back from there come with what they stored.
fn board_write(app: &AppHandle, drop_comments: bool, change: impl FnOnce(&mut Value)) -> Result<(), crate::svc::sync::board::Refused> {
    use crate::svc::sync::board::Refused;
    let failed = |e: String| Refused::Failed(e);
    let state = app.state::<AppState>();
    let path = state.runtime.read().unwrap().config_path.clone();
    let backup_dir = state.paths.config_dir.join("backup");
    crate::locations::config_writable(&path).map_err(|e| failed(e.message))?;
    let json = is_json(&path);
    let (secrets_before, widgets_before) = {
        let rt = state.runtime.read().unwrap();
        (secret_fields(&rt.config, &rt.plugins), widget_keys(&rt))
    };
    {
        let _guard = WRITE.lock().unwrap();
        let current = read_config(&path).map_err(|e| failed(e.message))?;
        let mut value = parse_value(&current, json).map_err(|e| failed(format!("glyx.yml does not read: {e}")))?;
        config::columns_to_grid(&mut value);
        let before = value.clone();
        change(&mut value);
        // Nothing to change: nothing written, and nothing asked of the comments.
        if value == before {
            return Ok(());
        }
        config::from_value(&value).map_err(|e| failed(format!("the dashboard with the other computer's change is not a valid one: {e}")))?;
        let text = if json { serde_json::to_string_pretty(&value).map_err(|e| failed(e.to_string()))? + "\n" } else { config::to_yaml(&value).map_err(|e| failed(e.to_string()))? };
        let written = pin_ids(&text, json);
        if current == written {
            return Ok(());
        }
        if !json && has_user_comments(&current) && !drop_comments && !crate::prefs::drop_comments(&state.paths.data_root) {
            return Err(Refused::Comments);
        }
        write_with_backup(&path, Backup::to(&backup_dir), &current, &written).map_err(|e| failed(e.to_string()))?;
    }
    config::reload(app);
    let after = {
        let rt = state.runtime.read().unwrap();
        delete_removed_secrets(&secrets_before, &rt.config);
        widget_keys(&rt)
    };
    trash_removed(&state.storage, &widgets_before, &after);
    for w in after.iter().filter(|a| !widgets_before.iter().any(|b| b.plugin == a.plugin && b.id == a.id)) {
        if state.storage.restore_widget(&w.plugin, &w.id, &w.id).unwrap_or(false) {
            keep_secrets(&w.plugin, &w.id);
        }
    }
    Ok(())
}

/// What restoring backup `name` would do, for Settings to ask (docs/widget-data.md §8.8):
/// `data` false when no data snapshot goes with it; else what merging the user's data of then
/// would add (`changes`, as backup::Report), how many widgets would get their own back
/// (`widgets`), which snapshot (`stamp`) and whether it is this computer's (`own`; false for
/// another install's or computer's, offered when this one has none: backup::restorable), and how
/// many widgets of the backup come back from the trash either way (`untrash`). A snapshot that cannot be read is `data` false with `dataError`, so the config
/// can still be restored on its own.
#[tauri::command(async)]
pub fn settings_restore_preview(state: State<'_, AppState>, name: String) -> CallResult<Value> {
    let path = state.runtime.read().unwrap().config_path.clone();
    let backup_dir = state.paths.config_dir.join("backup");
    let source = backup_files(&path, &backup_dir)
        .into_iter()
        .find(|(n, _)| *n == name)
        .map(|(_, p)| p)
        .ok_or_else(|| CallError::bad_args("no such backup"))?;
    let text = std::fs::read_to_string(&source).or_internal()?;
    let cfg = config::parse(&text).map_err(|e| CallError::new(Code::Invalid, format!("{name} is not a valid config: {e}")))?;
    let ids = assign_ids(&cfg);
    let then: HashSet<(String, String)> = widgets_with_ids(&cfg, &ids).filter(|(w, _)| w.uses.is_none()).map(|(w, id)| (w.plugin.clone(), id.clone())).collect();
    let trashed: HashSet<(String, String)> = state.storage.trash().into_iter().map(|t| (t.plugin, t.id)).collect();
    let rt = state.runtime.read().unwrap();
    let now: HashSet<(String, String)> = widget_keys(&rt).into_iter().map(|w| (w.plugin, w.id)).collect();
    let untrash = then.iter().filter(|w| trashed.contains(*w) && !now.contains(*w)).count();
    let Some((stamp, own)) = crate::backup::restorable(&backup_dir, &state.paths.data_root, &name) else { return Ok(json!({ "data": false, "untrash": untrash })) };
    // A damaged data backup leaves the config backup to restore on its own.
    let data = match crate::backup::load(&backup_dir, &stamp) {
        Ok(d) => d,
        Err(e) => return Ok(json!({ "data": false, "untrash": untrash, "dataError": e })),
    };
    // A widget of the backup in the trash gets what it stored from there, not from the snapshot.
    let widget = crate::backup::restored_widget(&then, &trashed);
    let spec = crate::backup::MergeSpec { take: false, optional: false, dry: true, only_missing: true, widget: &widget };
    let report = crate::backup::merge(&state.storage, &rt.plugins, &data, &spec);
    let mut out = report.to_json();
    out["data"] = json!(true);
    out["stamp"] = json!(stamp);
    out["own"] = json!(own);
    out["untrash"] = json!(untrash);
    Ok(out)
}

/// A backup's widgets without an `id` get the one they had (their number in it) written down, so
/// they keep it, and what is kept under it, whatever is added or moved later (docs/widget-data.md
/// §8.3). A YAML file with comments of its own goes back word for word: it numbers the same.
/// Numbered as the dashboard numbers it, after `migrate`: a widget of a retired plugin is not
/// pinned (it would hand its replacements ids they never had), and goes on being numbered as
/// before, as the widgets after it are.
pub(super) fn pin_ids(text: &str, json: bool) -> String {
    if !json && has_user_comments(text) {
        return text.to_string();
    }
    let Ok(mut value) = parse_value(text, json) else { return text.to_string() };
    let Some(ids) = config::runtime_ids(&value) else { return text.to_string() };
    // The ids follow the widgets as the dashboard lists them, columns of an older file included.
    config::columns_to_grid(&mut value);
    let mut pinned = false;
    for (w, id) in widgets_mut(&mut value).zip(ids) {
        let Some(id) = id else { continue };
        // One placed again (`use`, docs/profiles.md §6.3) goes by the id of the one it shows.
        if file_id(w).is_none() && !w.contains_key("use") && config::valid_widget_id(&id) {
            w.insert("id".into(), json!(id));
            pinned = true;
        }
    }
    let out = match (pinned, json) {
        (false, _) => None,
        (true, true) => serde_json::to_string_pretty(&value).ok().map(|t| t + "\n"),
        (true, false) => config::to_yaml(&value).ok(),
    };
    out.unwrap_or_else(|| text.to_string())
}

pub(super) fn backup_files(config_path: &Path, backup_dir: &Path) -> Vec<(String, PathBuf)> {
    let mut out = Vec::new();
    let name = config_path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let bak = config_path.with_file_name(format!("{name}.bak"));
    if bak.is_file() {
        out.push((format!("{name}.bak"), bak));
    }
    if let Ok(entries) = std::fs::read_dir(backup_dir) {
        for e in entries.flatten() {
            let n = e.file_name().to_string_lossy().into_owned();
            // Glyx's own backups (glyx-<time>.yml) and hand-made ones such as glyx.yml.before-x.
            if n.starts_with("glyx") && e.path().is_file() {
                out.push((format!("backup/{n}"), e.path()));
            }
        }
    }
    out
}

/// Where a write of glyx.yml keeps what it replaces.
#[derive(Clone, Copy)]
pub struct Backup<'a> {
    /// The backup folder, `<config>\backup`.
    pub dir: &'a Path,
    /// The user's own data, snapshotted into `backup\data\<utc time>.json` when it changed
    /// since the last snapshot (backup.rs, docs/widget-data.md §8.8); only saves from Settings
    /// and imports give it.
    pub data: Option<&'a Storage>,
    /// A widget's own small edits (a link dropped on Bookmarks, docs/widget-data.md §6.2): no new
    /// config backup while the newest is under `COALESCE` old. It holds the text from before this
    /// run of edits, and one burst of them does not push the older backups out (`KEEP_BACKUPS`).
    /// glyx.yml.bak is still the text before this write, and the data snapshot is still taken
    /// when the data changed, stamped now: glyx.yml.bak goes with this computer's newest
    /// snapshot, and each config backup with its newest at or before its stamp (backup.rs
    /// `paired`), so the pairs stay right and pruning keeps them.
    pub coalesce: bool,
}

impl<'a> Backup<'a> {
    /// A backup of the config only.
    pub fn to(dir: &'a Path) -> Self {
        Self { dir, data: None, coalesce: false }
    }

    /// A backup of the config, and of the user's data with it when it changed.
    pub fn with_data(dir: &'a Path, data: Option<&'a Storage>) -> Self {
        Self { dir, data, coalesce: false }
    }
}

/// Saves the old text as `<file>.bak` and `backup\glyx-<utc time>.<ext>` (and the user's data,
/// `Backup::data`), then replaces the file through a temporary file so a crash never leaves a
/// half-written config.
pub fn write_with_backup(path: &Path, backup: Backup, old: &str, new: &str) -> std::io::Result<()> {
    let Backup { dir: backup_dir, data, coalesce } = backup;
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "glyx.yml".into());
    let ext = path.extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_else(|| "yml".into());
    std::fs::create_dir_all(backup_dir)?;
    // The file was missing or empty (it is being restored, or made): there is no text to keep,
    // and an empty backup would be the newest one, and `.bak` the last good text written over.
    if old.trim().is_empty() {
        return replace_unchanged(path, old, new);
    }
    crate::files::write_replace(&path.with_file_name(format!("{name}.bak")), old.as_bytes())?;
    let now = SystemTime::now();
    let in_run = coalesce && RUN_LEFT.lock().unwrap_or_else(|e| e.into_inner()).iter().any(|(p, h)| p == path && *h == text_hash(old));
    if in_run && newest_backup(backup_dir, now).is_some_and(|(_, age)| age < COALESCE) {
        if let Some(storage) = data {
            if let Err(e) = crate::backup::snapshot(storage, backup_dir, &free_stamp(backup_dir, &crate::stamp::utc_stamp(now))) {
                log::error!("cannot back up widget data: {e}");
            }
        }
        prune_backups(backup_dir, data.map(Storage::root));
        return run_left(path, new, replace_unchanged(path, old, new));
    }
    // A stamp neither a config backup nor a data snapshot has: the data snapshot of this save
    // takes the same one, and written under the stamp of a copy taken in the same second (before
    // a delete, and held for 30 days) it went over that copy, with the data as it is after.
    let stamp = free_stamp(backup_dir, &crate::stamp::utc_stamp(now));
    let target = backup_dir.join(format!("glyx-{stamp}.{ext}"));
    // Through a temporary file and onto the disk, like the config itself: a backup cut short by a
    // crash or a power cut would be the one the user reaches for.
    crate::files::write_replace(&target, old.as_bytes())?;
    if let (Some(storage), Some(stamp)) = (data, target.file_name().and_then(|n| crate::backup::stamp_of(&n.to_string_lossy()))) {
        // A snapshot that cannot be written does not stop the save: the config backup is there.
        if let Err(e) = crate::backup::snapshot(storage, backup_dir, &stamp) {
            log::error!("cannot back up widget data: {e}");
        }
    }
    prune_backups(backup_dir, data.map(Storage::root));
    let written = replace_unchanged(path, old, new);
    if coalesce { run_left(path, new, written) } else { written }
}

/// What `write_with_backup` fails with when the file is no longer the text the change was made
/// from (its callers say CONFLICT then, as for a revision that does not match).
pub const CHANGED_MEANWHILE: &str = "it changed on disk while it was being saved";

/// Replaces the file with `new` unless it is no longer `old`. The revision was checked when the
/// file was read, but the backups and the snapshot of the widgets' data written since take some
/// hundred ms: an editor or a sync client that saved the file in that time would be written
/// over, and its text would be in no backup (those hold `old`). Looked at again here, right
/// before the write, the change is refused instead and the caller starts over from the file.
fn replace_unchanged(path: &Path, old: &str, new: &str) -> std::io::Result<()> {
    if std::fs::read_to_string(path).is_ok_and(|now| now != old) {
        return Err(std::io::Error::other(CHANGED_MEANWHILE));
    }
    crate::files::write_replace(path, new.as_bytes())
}

/// The name of the newest config backup in `dir` (`glyx-<stamp>…`, by its stamp: as text,
/// `-10` would come before `-2`) and how long ago it was written.
pub(super) fn newest_backup(dir: &Path, now: SystemTime) -> Option<(String, std::time::Duration)> {
    let (_, newest) = std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .filter_map(|e| crate::backup::stamp_of(&e.file_name().to_string_lossy()).map(|s| (crate::backup::order(&s), e)))
        .max_by(|a, b| a.0.cmp(&b.0))?;
    let written = newest.metadata().and_then(|m| m.modified()).ok()?;
    Some((newest.file_name().to_string_lossy().into_owned(), now.duration_since(written).unwrap_or_default()))
}

/// `stamp`, or `stamp-2`, `-3`… when a config backup or a data snapshot of that second has it: a
/// snapshot after the config backup of the same second sorts after it, so the backup keeps its own.
pub(crate) fn free_stamp(backup_dir: &Path, stamp: &str) -> String {
    let taken = |s: &str| {
        let has = |dir: &Path| std::fs::read_dir(dir).map(|rd| rd.flatten().any(|e| e.file_name().to_string_lossy().split_once('.').is_some_and(|(n, _)| n == s || n == format!("glyx-{s}")))).unwrap_or(false);
        has(backup_dir) || has(&backup_dir.join("data"))
    };
    let mut out = stamp.to_string();
    let mut n = 1;
    while taken(&out) {
        n += 1;
        out = format!("{stamp}-{n}");
    }
    out
}

/// Keeps the newest config backups (`KEEP_BACKUPS`), the newest of each of the last `KEEP_DAYS`
/// days that has one (so a mistake is not pushed out by ten layout tweaks the same afternoon),
/// and the data snapshots they go with (backup.rs `prune`; `here`: this computer's data folder,
/// when known).
pub(super) fn prune_backups(dir: &Path, here: Option<&Path>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let names: Vec<String> = entries.flatten().filter_map(|e| e.file_name().to_str().map(str::to_string)).filter(|n| n.starts_with("glyx-")).collect();
    for old in pruned(names) {
        let _ = std::fs::remove_file(dir.join(old));
    }
    crate::backup::prune(dir, here);
    // What was written and pruned goes to the second copy, when there is one (mirror.rs).
    if let Some(here) = here {
        crate::mirror::later(here, dir);
    }
}

/// Days with a config backup whose newest one is kept, beyond the newest `KEEP_BACKUPS`.
pub(super) const KEEP_DAYS: usize = 7;

/// Which of the config backups `names` (`glyx-YYYYMMDD-HHMMSS[-n].<ext>`) go: all but the newest
/// `KEEP_BACKUPS` and the newest of each of the `KEEP_DAYS` latest days. At most
/// `KEEP_BACKUPS + KEEP_DAYS` stay. A name without a stamp (one made by hand) is never one of them.
pub(super) fn pruned(names: Vec<String>) -> Vec<String> {
    // Newest first, by stamp: as text, `-10` would come before `-2`, and `.yml` after `-2.yml`.
    let mut names: Vec<((String, u32), String)> = names.into_iter().filter_map(|n| crate::backup::stamp_of(&n).map(|s| (crate::backup::order(&s), n))).collect();
    names.sort_by(|a, b| b.0.cmp(&a.0));
    let names: Vec<String> = names.into_iter().map(|(_, n)| n).collect();
    let day = |n: &str| n.strip_prefix("glyx-").and_then(|r| r.get(..8)).map(str::to_string);
    let mut keep: HashSet<&String> = names.iter().take(KEEP_BACKUPS).collect();
    let mut days: Vec<String> = Vec::new();
    for n in &names {
        let Some(d) = day(n) else { continue };
        if days.len() >= KEEP_DAYS {
            break;
        }
        if !days.contains(&d) {
            days.push(d);
            keep.insert(n);
        }
    }
    names.iter().filter(|n| !keep.contains(n)).cloned().collect()
}
