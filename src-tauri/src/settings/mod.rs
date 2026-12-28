//! Settings IPC: read the config for the Settings UI and write changes back to the file
//! (docs/settings.md §8). The UI sends small patches, never the whole file, and a write
//! is refused when the file changed on disk since the UI read it.
//!
//! `patch` applies the patches to glyx.yml, `backups` keeps and brings back its earlier
//! versions, and `data` is Settings › Widget data (folders, sizes, clean-up).

pub mod backups;
pub mod data;
mod patch;
pub mod repair;
pub mod table;
#[cfg(test)]
mod tests;

use backups::*;
pub use backups::Backup;
pub(crate) use patch::*;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Deserialize;
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::config;
use crate::error::{CallError, Code, CallResult};
use crate::state::{assign_ids, widget_options, widgets_with_ids, AppState};
use crate::svc::secret;
use crate::svc::storage::{Decl, Kind, Scope, Shape, Storage};

/// One write at a time, so two Settings saves cannot interleave read-check-write. The commands
/// that write glyx.yml, reload it or read every plugin's data are `#[tauri::command(async)]`: a
/// plain command runs on the main thread, and every window would freeze while it works
/// (test/repo/structure.test.mjs).
static WRITE: Mutex<()> = Mutex::new(());

/// Content revision of the config file; the UI sends it back to detect concurrent edits.
pub fn rev(text: &str) -> String {
    // FNV-1a: stable across runs and builds, unlike DefaultHasher.
    let hash = text.bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ b as u64).wrapping_mul(0x100_0000_01b3));
    format!("{hash:016x}")
}

fn is_json(path: &Path) -> bool {
    path.extension().is_some_and(|e| e.eq_ignore_ascii_case("json"))
}

/// glyx.yml as Settings shows it, with what a write needs to know of it. No lock is held
/// while it is read: the file, the trash and the prefs may be on a slow disk.
struct Head {
    parsed: Option<config::Config>,
    json: Map<String, Value>,
}

fn head(state: &AppState, path: &Path) -> CallResult<Head> {
    let text = std::fs::read_to_string(path).map_err(|e| CallError::internal(format!("Cannot read {}: {e}", path.display())))?;
    let (mut file, parse_error) = match parse_value(&text, is_json(path)) {
        Ok(v) => (v, None),
        Err(e) => (Value::Null, Some(e)),
    };
    // A file still written with page columns is shown on the free grid, as saving writes it.
    config::columns_to_grid(&mut file);
    // Ids for the file as it is now, which may differ from the running config after an error.
    let parsed = config::from_value(&file).ok();
    // A file naming retired plugins is shown as migrated, so Settings lists the new widgets
    // and the ids below match it; saving then writes the new names.
    let file = match &parsed {
        Some(_) if config::has_retired_plugins(&file) => config::migrated_value(&file).unwrap_or(file),
        _ => file,
    };
    // A 1.0.0 file's assistant, written as its companion, is shown as the assistant (docs/assistant.md §6).
    let mut file = file;
    {
        let rt = state.runtime.read().unwrap();
        config::settle_assistant_value(&mut file, &|p| rt.plugins.get(p).is_some_and(|x| x.manifest.is_assistant()));
    }
    let parsed = parsed.map(|mut c| {
        let rt = state.runtime.read().unwrap();
        config::settle_assistant(&mut c, &|p| rt.plugins.get(p).is_some_and(|x| x.manifest.is_assistant()));
        c
    });
    let widget_ids = parsed.as_ref().map(assign_ids);
    let json = json!({
        "rev": rev(&text),
        "path": path,
        "format": if is_json(path) { "json" } else { "yaml" },
        "config": file,
        "parseError": parse_error,
        "widgetIds": widget_ids,
        // Ids of widgets in the trash, which a new widget does not get while they can be put back.
        "trashed": state.storage.trash().into_iter().map(|t| t.id).collect::<Vec<_>>(),
        "commentsWillBeLost": !is_json(path) && has_user_comments(&text) && !crate::prefs::drop_comments(&state.paths.data_root),
        // Still the sample a first run writes, word for word: the shell offers to start from a
        // template instead (welcome.js).
        "sample": text == config::SAMPLE,
    });
    let Value::Object(json) = json else { unreachable!("json! of an object") };
    Ok(Head { parsed, json })
}

/// What a small write reads first (config.js `readHead`: a card moved, a title-bar action, the
/// theme button): the file, its revision and the widgets' ids. `settings_get` without the saved
/// secrets (Credential Manager, one read per field) and every plugin's manifest.
#[tauri::command(async)]
pub fn settings_head(state: State<'_, AppState>) -> CallResult<Value> {
    let path = state.runtime.read().unwrap().config_path.clone();
    Ok(Value::Object(head(&state, &path)?.json))
}

/// The manifest of every installed plugin, by id, as the running config has them: for what only
/// lists what is installed (the launcher, the palette's commands, the jump list). `settings_get`
/// has them too, after reading the file and every saved secret.
#[tauri::command(async)]
pub fn plugin_manifests(state: State<'_, AppState>) -> Map<String, Value> {
    let rt = state.runtime.read().unwrap();
    rt.plugins.iter().map(|(id, p)| (id.clone(), p.manifest.for_shell())).collect()
}

#[tauri::command(async)]
pub fn settings_get(state: State<'_, AppState>) -> CallResult<Value> {
    // What the running config knows, copied out: nothing below holds the lock every window's
    // calls wait on.
    let (path, plugins, issues) = {
        let rt = state.runtime.read().unwrap();
        (rt.config_path.clone(), rt.plugins.clone(), rt.issues())
    };
    let Head { parsed, mut json } = head(&state, &path)?;
    // Which secrets are saved, by widget id; never their values.
    let secrets: Map<String, Value> = parsed
        .as_ref()
        .map(|c| secret_fields(c, &plugins))
        .unwrap_or_default()
        .into_iter()
        .map(|(id, plugin, fields)| {
            let saved: Vec<String> = fields
                .into_iter()
                .filter(|f| if id == config::ASSISTANT_ID { crate::state::assistant_secret(&secret::get, &plugin, f).is_some() } else { secret::get(&plugin, &id, f).is_some() })
                .collect();
            (id, json!(saved))
        })
        .collect();
    let manifests: Map<String, Value> = plugins.iter().map(|(id, p)| (id.clone(), p.manifest.for_shell())).collect();
    // Widget sources waiting for the user to let them take over the data of an id they had
    // before (docs/widget-data.md §4.7), for Diagnostics.
    json.insert("adopt".into(), json!(crate::backup::pending(&state.storage, &plugins)));
    json.insert("secrets".into(), Value::Object(secrets));
    // This computer's own values of options, by widget id (docs/sync.md §6.4): the file has the shared ones.
    json.insert("deviceOptions".into(), Value::Object(crate::device_options::load(&state.paths.data_root)));
    json.insert("plugins".into(), Value::Object(manifests));
    // Where a package's files are served (protocol.rs), for pictures it names (a pet's preview).
    json.insert("pluginBase".into(), json!(if cfg!(windows) { "http://plugin.localhost" } else { "plugin://localhost" }));
    json.insert("issues".into(), issues);
    Ok(Value::Object(json))
}

/// Live preview from the widget settings drawer: runs the widget with a draft `config` without
/// writing the file; `null` goes back to the saved one. The draft is checked first and only
/// used when it has no errors, so the plugin never sees a config the file would not accept.
/// The net allowlist follows the draft, which is what the drawer's host list shows.
#[tauri::command(async)]
pub fn settings_preview(state: State<'_, AppState>, widget_id: String, config: Option<Value>) -> CallResult<Value> {
    // What the draft is checked against, copied out: the saved secrets are read (Credential
    // Manager) with the runtime's lock let go, as `AppState::load` reads them, so layout_get,
    // every plugin:// request and every plugin call do not wait for them.
    let (mut widget, plugin) = {
        let rt = state.runtime.read().unwrap();
        let widget = widgets_with_ids(&rt.config, &rt.widget_ids)
            .find(|(w, id)| **id == widget_id && w.uses.is_none())
            .map(|(w, _)| w.clone())
            .ok_or_else(|| CallError::bad_args("unknown widget"))?;
        let plugin = rt.plugins.get(&widget.plugin).cloned().ok_or_else(|| CallError::bad_args("plugin is not installed"))?;
        (widget, plugin)
    };
    // Only options other than the saved ones are a draft: the drawer previews as it opens.
    let previewing = config.as_ref().is_some_and(|c| differs(&widget.config, c));
    if let Some(draft) = config {
        widget.config = draft;
    }
    // Saved secrets count, so a widget whose token is set does not ask for it again.
    let (draft, secret_errors) = widget_options(&plugin, &widget, &secret::get);
    let mut report = crate::schema::check(&plugin.manifest.config, &draft);
    report.errors.extend(secret_errors);
    let resolved = plugin.resolve_config(&draft);
    let usable = report.errors.is_empty() && report.missing.is_empty();
    // Applied and noted as a draft in one hold of the lock, so a reload (which drops every
    // draft, AppState::load) comes before both or after both. A reload since the widget was read
    // runs it anew: the draft goes to the widget of that id still of that plugin, else nowhere.
    let applied = {
        let mut rt = state.runtime.write().unwrap();
        let applied = match rt.instances.get_mut(&widget_id) {
            Some(inst) if usable && inst.plugin_id == widget.plugin => {
                inst.config = resolved.clone();
                true
            }
            _ => false,
        };
        // While draft options show, the widget's pages write their states to an overlay that
        // goes when the preview ends (the drawer closes, or a draft goes back to the saved
        // options), so a draft feed never marks what the user has seen (docs/widget-data.md
        // §5.4). A draft that is not applied leaves the widget as it ran. The shell loads the
        // page again either way.
        if track_draft(&mut state.drafts.lock().unwrap(), &widget_id, previewing, applied) {
            state.storage.lab_clear(&crate::bridge::draft_overlay(&widget_id));
        }
        applied
    };
    Ok(json!({
        "applied": applied,
        "errors": report.errors,
        "missing": report.missing,
        "warnings": report.warnings,
        "hosts": crate::perm::net_hosts(&plugin, &resolved),
    }))
}

/// Whether `draft` from the drawer is other options than `saved`; a widget without options has no
/// `config` in the file, and the drawer sends it as `{}`.
fn differs(saved: &Value, draft: &Value) -> bool {
    let empty = |v: &Value| v.is_null() || v.as_object().is_some_and(|m| m.is_empty());
    saved != draft && !(empty(saved) && empty(draft))
}

/// Puts `id` in or out of `drafts` for a preview; true when its overlay is to go. A draft that
/// was not applied changes nothing: the widget runs what it ran before.
fn track_draft(drafts: &mut HashSet<String>, id: &str, previewing: bool, applied: bool) -> bool {
    if !previewing {
        drafts.remove(id)
    } else {
        if applied {
            drafts.insert(id.to_string());
        }
        false
    }
}

/// Live preview from the Tray & pills page: shows a draft `label` section on the tray and the
/// pills without writing the file; `null` goes back to the saved one. Returns the widgets
/// newly routed, which the shell refreshes so their labels appear right away.
#[tauri::command(async)]
pub fn settings_preview_label(app: AppHandle, state: State<'_, AppState>, label: Option<Value>) -> CallResult<Vec<String>> {
    let draft = label
        .map(|v| serde_json::from_value::<config::LabelCfg>(v).map_err(|e| CallError::bad_args(e.to_string())))
        .transpose()?;
    let (added, routed) = {
        let mut rt = state.runtime.write().unwrap();
        if let Some(d) = &draft {
            let mut cfg = rt.config.clone();
            cfg.label = d.clone();
            config::validate(&cfg).map_err(CallError::bad_args)?;
        }
        let before: Vec<String> = rt.label_routes.iter().map(|r| r.instance.clone()).collect();
        rt.preview_label(draft);
        let mut added: Vec<String> = rt.label_routes.iter().map(|r| r.instance.clone()).filter(|i| !before.contains(i)).collect();
        added.dedup();
        (added, crate::bridge::routed_ids(&rt.label_routes))
    };
    state.label.reconfigure(&app);
    // A widget given a pill on another page than the one shown runs off its page (main.js).
    let _ = app.emit_to("main", "glyx:routes", routed);
    Ok(added)
}

/// What the tray icon and each pill show now (label.rs `shown`), for Settings › Tray icon and
/// Pills to draw with the real values: `{ tray, pills: { <source>: label } }`, a label `null`
/// until its widget has sent one. Follows a draft shown with `settings_preview_label`.
#[tauri::command(async)]
pub fn label_shown(state: State<'_, AppState>) -> Value {
    let routes = state.runtime.read().unwrap().label_routes.clone();
    let (tray, pills) = state.label.shown(&routes);
    json!({ "tray": tray, "pills": pills.into_iter().map(|(source, l)| (source, json!(l))).collect::<Map<String, Value>>() })
}

/// `dropComments`: the user confirmed that comments in the file may be lost, "once" or "always".
#[tauri::command(async)]
pub fn settings_apply(
    app: AppHandle,
    state: State<'_, AppState>,
    rev: String,
    ops: Vec<Patch>,
    drop_comments: Option<String>,
    quick: Option<bool>,
) -> CallResult<Value> {
    let path = state.runtime.read().unwrap().config_path.clone();
    let data = state.paths.data_root.clone();
    let always = drop_comments.as_deref() == Some("always");
    let allow_drop = drop_comments.is_some() || crate::prefs::drop_comments(&data);
    let (before, widgets_before, assistants) = {
        let rt = state.runtime.read().unwrap();
        let assistants: HashSet<String> = rt.plugins.iter().filter(|(_, p)| p.manifest.is_assistant()).map(|(id, _)| id.clone()).collect();
        (secret_fields(&rt.config, &rt.plugins), widget_keys(&rt), assistants)
    };
    // A widget's own edit (config.patch, `quick`): its config backups are coalesced (§6.2).
    let backup_dir = state.paths.config_dir.join("backup");
    let backup = Backup { coalesce: quick == Some(true), ..Backup::with_data(&backup_dir, Some(&state.storage)) };
    let (new_rev, lost) = write_patched(&path, backup, &rev, &ops, allow_drop, &|p| assistants.contains(p))?;
    if always {
        crate::prefs::set_drop_comments(&data);
    }
    // A duplicated widget gets the states of the one it copies that say so, before it first opens.
    copy_duplicated(&state, &ops);
    config::reload(&app);
    let rt = state.runtime.read().unwrap();
    delete_removed_secrets(&before, &rt.config);
    trash_removed_later(&app, &widgets_before, &widget_keys(&rt), &lost);
    Ok(json!({
        "rev": new_rev,
        "issues": rt.issues(),
    }))
}

/// For each widget inserted as a copy of another (`duplicateOf`, docs/widget-data.md §5.4): that
/// one's own states whose declaration has `copyOnDuplicate` are copied to the new id. Nothing else
/// (`@w/<id>/` keys of other states, its cache, its secrets) goes with it. A copy that fails is
/// said in the log: the widget starts from its defaults, as without the flag.
fn copy_duplicated(state: &AppState, ops: &[Patch]) {
    for op in ops {
        let Patch::Insert { value, duplicate_of: Some(from), .. } = op else { continue };
        let (Some(plugin), Some(to)) = (value.get("plugin").and_then(Value::as_str), value.get("id").and_then(Value::as_str)) else { continue };
        // Its options kept on this computer come with it (device_options.rs).
        if from != to {
            crate::device_options::copy(&state.paths.data_root, from, to);
        }
        let decls: Vec<Decl> = {
            let rt = state.runtime.read().unwrap();
            let Some(p) = rt.plugins.get(plugin) else { continue };
            p.manifest.states().0.into_iter().filter(|d| d.scope == crate::svc::storage::Scope::Widget && d.raw.get("copyOnDuplicate") == Some(&Value::Bool(true))).collect()
        };
        if decls.is_empty() || from == to {
            continue;
        }
        if let Err(e) = state.storage.copy_widget(plugin, from, to, &decls) {
            log::warn!("{plugin}: cannot copy the states of {from} to {to}: {}", e.message);
        }
    }
}

/// A widget removed from the file takes its secrets with it (docs/settings.md §6), 10 s later, so
/// Undo can still put it back with them (`widget_restore`). Widgets with secrets always have an
/// `id` in the file, so moving others around cannot hand one over.
pub(crate) fn delete_removed_secrets(before: &[(String, String, Vec<String>)], now: &config::Config) {
    let mut doomed = DOOMED.lock().unwrap();
    let at = std::time::Instant::now();
    for (id, plugin, fields) in gone_from(before, now) {
        doomed.push((plugin.clone(), id.clone(), fields.clone(), at));
    }
    if !doomed.is_empty() {
        // Not started (no thread to be had): they go when Glyx exits (main.rs), or with the next.
        let _ = std::thread::Builder::new().name("glyx-secrets".into()).spawn(|| {
            std::thread::sleep(SECRETS_KEPT);
            delete_doomed_secrets(false);
        });
    }
}

/// Secrets of removed widgets, as (plugin, id, fields, when removed), until they are deleted.
type Doomed = (String, String, Vec<String>, std::time::Instant);
static DOOMED: Mutex<Vec<Doomed>> = Mutex::new(Vec::new());
const SECRETS_KEPT: std::time::Duration = std::time::Duration::from_secs(10);

/// Deletes the secrets of widgets removed 10 s ago, or of all removed widgets when Glyx exits.
pub fn delete_doomed_secrets(all: bool) {
    let due: Vec<Doomed> = {
        let mut doomed = DOOMED.lock().unwrap();
        let (due, wait): (Vec<Doomed>, Vec<Doomed>) = doomed.drain(..).partition(|d| all || d.3.elapsed() >= SECRETS_KEPT);
        *doomed = wait;
        due
    };
    for (plugin, id, fields, _) in due {
        for f in fields {
            let _ = secret::delete(&plugin, &id, &f);
        }
    }
}

/// A widget put back by Undo keeps its secrets.
fn keep_secrets(plugin: &str, id: &str) {
    DOOMED.lock().unwrap().retain(|d| d.0 != plugin || d.1 != id);
}

/// A widget as the file has it, by the key of what the host keeps for it (plugin, instance id).
#[derive(Debug, Clone)]
pub(crate) struct Placed {
    pub plugin: String,
    pub id: String,
    /// Its object in glyx.yml, and its page: where `widget_restore` puts it back.
    pub widget: Value,
    pub page: u64,
}

/// A widget removed from the file moves what the host kept for it in its plugin's storage
/// (its `scope: "widget"` keys) to the plugin's trash for 7 days, and its cache is deleted
/// (docs/widget-data.md §5.4), so neither piles up against the plugin's quota nor shows in a
/// later widget that gets the same id, and Undo or Settings can put it back. Like secrets,
/// only on a save from Settings or an import, not on every edit of the file by hand.
pub(crate) fn trash_removed(storage: &crate::svc::storage::Storage, before: &[Placed], after: &[Placed]) {
    trash_removed_with(storage, before, after, &[]);
}

/// `trash_removed`, each widget with the tray and pills the save took out with it (`lost`), kept
/// in its object under TRASH_LABEL for `widget_restore` to put back.
pub(crate) fn trash_removed_with(storage: &crate::svc::storage::Storage, before: &[Placed], after: &[Placed], lost: &[LostLabel]) {
    for t in removed(before, after, lost) {
        if let Err(e) = storage.trash_widget(&t.plugin, &t.id, &t.widget, t.page) {
            log::warn!("cannot keep what widget {} stored: {}", t.id, e.message);
        }
    }
}

/// `trash_removed_with` once the removed widgets' pages had `RETIRED_GRACE` to send their last
/// writes (state.rs): until then the host still answers them, and what they write lands with the
/// rest of what the widget stored, which then goes to the trash together. Sooner when an id comes
/// back (Undo, a new widget given it), and at exit.
pub(crate) fn trash_removed_later(app: &AppHandle, before: &[Placed], after: &[Placed], lost: &[LostLabel]) {
    let items = removed(before, after, lost);
    if items.is_empty() {
        return;
    }
    app.state::<AppState>().trash_later(items);
    let app = app.clone();
    // Not started (no thread to be had): they go with the next one, or when Glyx exits (main.rs).
    let _ = std::thread::Builder::new().name("glyx-trash".into()).spawn(move || {
        std::thread::sleep(crate::state::RETIRED_GRACE + std::time::Duration::from_millis(100));
        app.state::<AppState>().trash_due(false);
    });
}

/// The widgets of `before` that are not in `after`, each with the tray and pills the save took
/// out with it (`lost`) kept in its object under TRASH_LABEL.
fn removed(before: &[Placed], after: &[Placed], lost: &[LostLabel]) -> Vec<crate::state::TrashLater> {
    let at = std::time::Instant::now();
    before
        .iter()
        .filter(|b| !after.iter().any(|a| a.plugin == b.plugin && a.id == b.id))
        .map(|w| {
            let mut widget = w.widget.clone();
            let mine: Vec<Value> = lost.iter().filter(|l| l.id == w.id).map(|l| json!({ "slot": l.slot, "entry": l.entry })).collect();
            if let (false, Some(o)) = (mine.is_empty(), widget.as_object_mut()) {
                o.insert(TRASH_LABEL.into(), json!(mine));
            }
            crate::state::TrashLater { plugin: w.plugin.clone(), id: w.id.clone(), widget, page: w.page, at }
        })
        .collect()
}

/// Every widget in the file, with its instance id, object and page; not those placed again
/// (`use`): what they show is kept for the widget of its own.
pub(crate) fn widget_keys(rt: &crate::state::Runtime) -> Vec<Placed> {
    let pages = rt.config.pages.iter().zip(&rt.widget_ids).enumerate();
    pages
        .flat_map(|(pi, (page, ids))| {
            page.widgets.iter().zip(ids).filter(|(w, _)| w.uses.is_none()).map(move |(w, id)| Placed {
                plugin: w.plugin.clone(),
                id: id.clone(),
                widget: serde_json::to_value(w).unwrap_or(Value::Null),
                page: pi as u64,
            })
        })
        .collect()
}

/// Puts a removed widget back (Undo after Remove, or Restore in Settings › Widget data;
/// docs/widget-data.md §8.4): its object in glyx.yml, at `at` ({ page, index }) or where it
/// was, with `id` written in, then what it stored, from the trash. With `asId` it comes back
/// under that id instead. ID_TAKEN when a widget has the id now; CONFLICT when glyx.yml changed
/// on disk; COMMENTS_WOULD_BE_LOST as `settings_apply`, with `dropComments` the same.
#[tauri::command(async)]
// A command: its parameters are the fields of what the shell sends.
#[allow(clippy::too_many_arguments)]
pub fn widget_restore(
    app: AppHandle,
    state: State<'_, AppState>,
    plugin: String,
    id: String,
    config: Option<Value>,
    at: Option<Value>,
    as_id: Option<String>,
    drop_comments: Option<String>,
) -> CallResult<Value> {
    let as_id = as_id.unwrap_or_else(|| id.clone());
    if !config::valid_widget_id(&as_id) {
        return Err(CallError::bad_args("not a widget id"));
    }
    // Removed a moment ago: what it stored is on its way to the trash (`trash_removed_later`).
    state.trash_now(&plugin, &id);
    let trashed = restorable(&state.storage, &plugin, &id, &as_id)?;
    let mut widget = config.or_else(|| trashed.as_ref().map(|t| t.widget.clone())).filter(Value::is_object);
    let widget = widget.as_mut().ok_or_else(|| CallError::bad_args("this widget is no longer in the trash"))?;
    if widget.get("plugin").and_then(Value::as_str) != Some(plugin.as_str()) {
        return Err(CallError::bad_args("the widget is of another plugin"));
    }
    // The tray and pills it took with it come back too; the note is not part of glyx.yml.
    let labels: Vec<Value> = trashed.as_ref().and_then(|t| t.widget.get(TRASH_LABEL)).and_then(Value::as_array).cloned().unwrap_or_default();
    if let Some(o) = widget.as_object_mut() {
        o.shift_remove(TRASH_LABEL);
    }
    widget["id"] = json!(as_id);
    let path = state.runtime.read().unwrap().config_path.clone();
    let (op, rev) = {
        let rt = state.runtime.read().unwrap();
        let place = |k: &str| at.as_ref().and_then(|a| a.get(k)).and_then(Value::as_u64);
        let page = place("page").or(trashed.as_ref().map(|t| t.page));
        let lens: Vec<usize> = rt.config.pages.iter().map(|p| p.widgets.len()).collect();
        let mut ops = vec![restore_patch(&widget_keys(&rt), &lens, widget, page, place("index"))?];
        ops.extend(labels_back(&rt.config.label, &labels, &id, &as_id));
        (ops, rt.rev.clone())
    };
    let data = state.paths.data_root.clone();
    let allow_drop = drop_comments.is_some() || crate::prefs::drop_comments(&data);
    apply_to_file(&path, Backup::with_data(&state.paths.config_dir.join("backup"), Some(&state.storage)), &rev, &op, allow_drop)?;
    if drop_comments.as_deref() == Some("always") {
        crate::prefs::set_drop_comments(&data);
    }
    config::reload(&app);
    if trashed.is_some() {
        state.storage.restore_widget(&plugin, &id, &as_id)?;
    }
    if as_id == id {
        keep_secrets(&plugin, &id);
    }
    Ok(json!({ "id": as_id }))
}

/// What `widget_restore` brings back from the trash for widget `id` of `plugin`, if anything.
/// While the data folder takes no writes, a widget removed then kept its data where it was
/// (`trash_removed` could not move it), so Undo puts back only its object, under the same id:
/// READ_ONLY only when what it stored is in the trash, or would have to follow it to `as_id`.
fn restorable(storage: &Storage, plugin: &str, id: &str, as_id: &str) -> CallResult<Option<crate::svc::storage::Trashed>> {
    let trashed = storage.trash().into_iter().find(|t| t.plugin == plugin && t.id == id);
    match storage.read_only() {
        Some(why) if trashed.is_some() || as_id != id => Err(CallError::new(Code::ReadOnly, why)),
        _ => Ok(trashed),
    }
}

/// Patches that put back the tray and pills a removed widget took with it (`kept`, from its
/// TRASH_LABEL), where they were: the tray only while it shows nothing else, a pill not shown
/// already. Restored under another id, they name that one.
fn labels_back(label: &config::LabelCfg, kept: &[Value], id: &str, as_id: &str) -> Vec<Patch> {
    let mut pills = label.pills.len();
    let mut out = Vec::new();
    let rename = |source: &str| match config::split_source(source) {
        (name, "") if name == id => as_id.to_string(),
        (name, channel) if name == id => format!("{as_id}#{channel}"),
        _ => source.to_string(),
    };
    // Back among what the smart pill chooses from, before a pill put back moves it.
    if let Some(i) = label.pills.iter().position(|p| p.source() == config::SMART_PILL) {
        let was = label.pills[i].sources();
        let mut from = was.to_vec();
        for e in kept.iter().filter_map(|k| k.get("entry")).filter(|e| label_source(e) == Some(config::SMART_PILL)) {
            let (Some(source), at) = (e["from"][0].as_str().map(rename), e["at"].as_u64().unwrap_or(u64::MAX) as usize) else { continue };
            if !from.contains(&source) {
                from.insert(at.min(from.len()), source);
            }
        }
        if from != was {
            out.push(Patch::Set { path: format!("/label/pills/{i}/from"), value: json!(from) });
        }
    }
    for k in kept.iter().filter(|k| k.get("entry").and_then(label_source) != Some(config::SMART_PILL)) {
        let Some(mut entry) = k.get("entry").cloned() else { continue };
        let Some(source) = label_source(&entry).map(str::to_string) else { continue };
        let renamed = rename(&source);
        if renamed != source {
            match entry.as_object_mut() {
                Some(o) => drop(o.insert("source".into(), json!(renamed))),
                None => entry = json!(renamed),
            }
        }
        let source = label_source(&entry).unwrap_or_default().to_string();
        match k.get("slot").and_then(Value::as_u64) {
            None if label.tray.is_none() => out.push(Patch::Set { path: "/label/tray".into(), value: entry }),
            None => {}
            Some(_) if label.pills.iter().any(|p| p.source() == source) => {}
            Some(_) if pills == 0 => {
                out.push(Patch::Set { path: "/label/pills".into(), value: json!([entry]) });
                pills = 1;
            }
            Some(i) => {
                out.push(Patch::Insert { path: format!("/label/pills/{}", (i as usize).min(pills)), value: entry, duplicate_of: None });
                pills += 1;
            }
        }
    }
    out
}

/// Where `widget_restore` puts `widget` back (its `id` set already): on page `page` (the last
/// when there are fewer) at `index`, else at the end. ID_TAKEN when a widget has its id now: a
/// code of its own, as `apply_to_file` says CONFLICT when the file changed on disk.
fn restore_patch(placed: &[Placed], pages: &[usize], widget: &Value, page: Option<u64>, index: Option<u64>) -> CallResult<Patch> {
    let id = widget.get("id").and_then(Value::as_str).unwrap_or_default();
    if placed.iter().any(|w| w.id == id) {
        return Err(CallError::new(Code::IdTaken, format!("A widget with the id \"{id}\" is on the dashboard")));
    }
    let Some(last) = pages.len().checked_sub(1) else { return Err(CallError::bad_args("there is no page to put the widget on")) };
    let page = (page.unwrap_or(0) as usize).min(last);
    let len = pages[page];
    Ok(match index {
        _ if len == 0 => Patch::Set { path: format!("/pages/{page}/widgets"), value: json!([widget]) },
        Some(i) => Patch::Insert { path: format!("/pages/{page}/widgets/{}", (i as usize).min(len)), value: widget.clone(), duplicate_of: None },
        None => Patch::Insert { path: format!("/pages/{page}/widgets/-"), value: widget.clone(), duplicate_of: None },
    })
}

/// The id a new widget of `plugin` gets: `<short name>-<n>`, the smallest `n` whose id is not
/// in `taken` (the file's ids and the trash's, docs/widget-data.md §8.3), as Settings picks it.
pub(crate) fn fresh_id(plugin: &str, taken: &HashSet<String>) -> String {
    let short = plugin.rsplit('.').next().filter(|s| !s.is_empty()).unwrap_or(plugin);
    (1..).map(|n| format!("{short}-{n}")).find(|id| !taken.contains(id)).unwrap_or_default()
}

/// Gives each widget of a template without an `id` one of its own that is not in `taken`, so
/// it does not take over what the host keeps for a widget of yours, or for one in the trash,
/// under the id it would be numbered with. Returns (the id it would have had, the one it has).
pub(crate) fn pin_new_ids(value: &mut Value, mut taken: HashSet<String>) -> Vec<(String, String)> {
    taken.extend(widgets(value).filter_map(file_id).map(str::to_string));
    let auto = instance_ids(value);
    let mut out = Vec::new();
    for (w, was) in widgets_mut(value).zip(auto) {
        // One placed again (`use`) has no id of its own: it follows the one it shows, below.
        if file_id(w).is_some() || w.contains_key("use") {
            continue;
        }
        let plugin = w.get("plugin").and_then(Value::as_str).unwrap_or("").to_string();
        let id = fresh_id(&plugin, &taken);
        if !config::valid_widget_id(&id) {
            continue;
        }
        taken.insert(id.clone());
        w.insert("id".into(), json!(id));
        out.push((was, id));
    }
    for w in widgets_mut(value) {
        let Some(new) = w.get("use").and_then(Value::as_str).and_then(|u| out.iter().find(|(was, _)| was == u)).map(|(_, id)| id.clone()) else { continue };
        w.insert("use".into(), json!(new));
    }
    out
}

/// Of `before` (`secret_fields` as it was), the ones the file as it is now no longer names: by
/// what the file says, not by what loaded. A widget whose plugin did not load this time (a
/// manifest being edited, a folder a sync client has not brought yet) is still the user's, and
/// its secrets with it: nothing reads them back for the user to type them again.
pub(crate) fn gone_from<'a>(before: &'a [(String, String, Vec<String>)], now: &config::Config) -> Vec<&'a (String, String, Vec<String>)> {
    let named: std::collections::HashSet<(String, &str)> = now
        .pages
        .iter()
        .flat_map(|p| &p.widgets)
        .filter_map(|w| Some((w.id.clone()?, w.plugin.as_str())))
        .chain([(&now.pet, config::PET_ID), (&now.assistant, config::ASSISTANT_ID)].into_iter().filter_map(|(c, id)| Some((id.to_string(), c.as_ref()?.plugin.as_str()))))
        .chain(now.services.iter().map(|s| (config::service_id(&s.plugin), s.plugin.as_str())))
        .collect();
    before.iter().filter(|b| !named.contains(&(b.0.clone(), b.1.as_str()))).collect()
}

/// Widgets that can hold secrets: (id, plugin, secret fields), for those with an `id` in the file.
/// The fields of row secrets are their keys, `<list>/<id>`, from the references the file has.
pub(crate) fn secret_fields(cfg: &config::Config, plugins: &std::collections::HashMap<String, crate::plugins::Plugin>) -> Vec<(String, String, Vec<String>)> {
    cfg.pages
        .iter()
        .flat_map(|p| &p.widgets)
        .filter_map(|w| {
            let schema = &plugins.get(&w.plugin)?.manifest.config;
            let mut fields: Vec<String> = secret::fields(schema).cloned().collect();
            fields.extend(secret::row_keys(schema, &w.config));
            let id = w.id.clone()?;
            (!fields.is_empty()).then(|| (id, w.plugin.clone(), fields))
        })
        // The pet's, the assistant's (its API keys) and the services', under their own ids.
        .chain([(&cfg.pet, config::PET_ID), (&cfg.assistant, config::ASSISTANT_ID)].into_iter().filter_map(|(c, id)| {
            let c = c.as_ref()?;
            let fields: Vec<String> = secret::fields(&plugins.get(&c.plugin)?.manifest.config).cloned().collect();
            (!fields.is_empty()).then(|| (id.to_string(), c.plugin.clone(), fields))
        }))
        .chain(cfg.services.iter().filter_map(|s| {
            let fields: Vec<String> = secret::fields(&plugins.get(&s.plugin)?.manifest.config).cloned().collect();
            (!fields.is_empty()).then(|| (config::service_id(&s.plugin), s.plugin.clone(), fields))
        }))
        .collect()
}

/// Saves or clears a widget's secrets: `values` maps a secret field, or the key of a row secret
/// (`<list>/<id>`, whose `${secret:<id>}` the settings form wrote into the row), to its new
/// value, or to null to remove it. Values only travel into Credential Manager; nothing reads them back to
/// the shell. The widget must have an `id` in glyx.yml (the settings drawer writes it first),
/// so the secret stays with this widget when others are added or moved.
#[tauri::command(async)]
pub fn secret_set(app: AppHandle, state: State<'_, AppState>, widget_id: String, values: Map<String, Value>) -> CallResult<()> {
    let (plugin, fields) = {
        let rt = state.runtime.read().unwrap();
        // The pet's secrets (an assistant's API keys), and a service's, are under their own ids.
        let plugin = if widget_id == crate::config::PET_ID {
            rt.config.pet.as_ref().map(|c| c.plugin.clone()).ok_or_else(|| CallError::bad_args("save the pet once before setting its secrets"))?
        } else if widget_id == crate::config::ASSISTANT_ID {
            rt.config.assistant.as_ref().map(|c| c.plugin.clone()).ok_or_else(|| CallError::bad_args("save the assistant once before setting its secrets"))?
        } else if let Some(p) = widget_id.strip_prefix("@svc:") {
            rt.config.services.iter().find(|s| s.plugin == p).map(|s| s.plugin.clone()).ok_or_else(|| CallError::bad_args("save the service once before setting its secrets"))?
        } else {
            widgets_with_ids(&rt.config, &rt.widget_ids)
                .map(|(w, _)| w)
                .find(|w| w.id.as_deref() == Some(widget_id.as_str()))
                .ok_or_else(|| CallError::bad_args("save the widget once before setting its secrets"))?
                .plugin
                .clone()
        };
        let p = rt.plugins.get(&plugin).ok_or_else(|| CallError::bad_args("plugin is not installed"))?;
        (plugin, p.manifest.config.clone())
    };
    for (field, value) in &values {
        if !secret::fields(&fields).any(|f| f == field) && !secret::is_row_key(&fields, field) {
            return Err(CallError::bad_args(format!("{field} is not a secret option of {plugin}")));
        }
        match value {
            Value::Null => secret::delete(&plugin, &widget_id, field),
            Value::String(s) if !s.trim().is_empty() => secret::set(&plugin, &widget_id, field, s.trim()),
            _ => return Err(CallError::bad_args(format!("{field} must be text, or null to remove it"))),
        }
        .map_err(|e| CallError::internal(format!("Cannot save {field} in Credential Manager: {e}")))?;
        // The assistant's key 1.0.0 kept under the companion's id goes once a new one is saved or
        // it is removed, or it would come back (state.rs assistant_secret).
        if widget_id == crate::config::ASSISTANT_ID {
            let _ = secret::delete(&plugin, crate::config::LEGACY_COMPANION_ID, field);
        }
    }
    config::reload(&app);
    Ok(())
}

/// Turns "Start with Windows" on or off (`enable`), or only reads it. Machine state, so it is
/// not in glyx.yml (docs/settings.md §2).
#[tauri::command(async)]
pub fn app_autostart(app: AppHandle, enable: Option<bool>) -> CallResult<bool> {
    use tauri_plugin_autostart::ManagerExt as _;
    let launcher = app.autolaunch();
    let err = |e: tauri_plugin_autostart::Error| CallError::internal(e.to_string());
    match enable {
        Some(true) => launcher.enable().map_err(err)?,
        Some(false) => launcher.disable().map_err(err)?,
        None => {}
    }
    launcher.is_enabled().map_err(err)
}

/// Opens the config folder, or the data folder with `kind: "data"`.
#[tauri::command(async)]
pub fn config_folder_open(app: AppHandle, state: State<'_, AppState>, kind: Option<String>) {
    use tauri_plugin_opener::OpenerExt as _;
    let dir = if kind.as_deref() == Some("data") { &state.paths.data_root } else { &state.paths.config_dir };
    let _ = app.opener().open_path(dir.to_string_lossy(), None::<&str>);
}
