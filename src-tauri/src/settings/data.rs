//! Settings › Data & backups: where config and data live and how big they are, cleaning up
//! what widgets left, merging a key into another, and moving the data folder.

use super::*;
use crate::error::OrInternal;

/// Where config and data live, how big they are, and what can be cleaned up.
/// Measuring the WebView cache reads thousands of files, so it runs off the main thread.
#[tauri::command]
pub async fn storage_info(app: AppHandle) -> Value {
    tauri::async_runtime::spawn_blocking(move || storage_info_now(&app)).await.unwrap_or(Value::Null)
}

pub(super) fn storage_info_now(app: &AppHandle) -> Value {
    use crate::locations::{usage, CONFIG_ITEMS, DATA_ITEMS};
    use tauri::Manager as _;
    let state = app.state::<AppState>();
    // Sizes on disk include what widgets stored a moment ago.
    let _ = state.storage.flush();
    let p = &state.paths;
    let folder = |dir: &Path, items: &[&str]| {
        let (size, files) = items.iter().map(|n| usage(&dir.join(n))).fold((0, 0), |a, b| (a.0 + b.0, a.1 + b.1));
        json!({ "dir": dir, "isDefault": dir == p.default_dir, "size": size, "files": files })
    };
    let rt = state.runtime.read().unwrap();
    let placed = widget_keys(&rt);
    let page_name = |i: u64| rt.config.pages.get(i as usize).map_or(String::new(), |pg| pg.name.clone());
    let title = |w: &Value, plugin: &str| {
        let name = rt.plugins.get(plugin).map_or(plugin.to_string(), |pl| pl.manifest.name.to_string());
        w.get("title").and_then(Value::as_str).map_or(name, str::to_string)
    };
    let mut items = Vec::new();
    // Widget data: one row per plugin that stored anything (docs/widget-data.md §8.7).
    let mut plugins: Vec<Value> = state
        .storage
        .plugins()
        .into_iter()
        .map(|plugin| {
            let installed = rt.plugins.get(&plugin);
            let (data, cache) = state.storage.snapshot(&plugin);
            let decls = decls_of(&plugin, installed, &data);
            let widgets: Vec<Value> = placed
                .iter()
                .filter(|w| w.plugin == plugin)
                .map(|w| json!({ "id": w.id, "title": title(&w.widget, &plugin), "page": page_name(w.page) }))
                .collect();
            let name = installed.map_or(plugin.clone(), |pl| pl.manifest.name.to_string());
            plugin_item(&plugin, &name, installed.map(|pl| &*pl.manifest), &decls, &data, &cache, widgets)
        })
        .collect();
    plugins.sort_by_key(|w| (!w["used"].as_bool().unwrap_or(false), w["name"].as_str().map(str::to_lowercase)));
    let caches: u64 = plugins.iter().filter_map(|w| w["byKind"]["cache"].as_u64()).sum();
    items.extend(plugins);
    let trash = state.storage.trash();
    let trashed: Vec<Value> = trash
        .iter()
        .map(|t| json!({ "plugin": t.plugin, "id": t.id, "at": t.at, "title": title(&t.widget, &t.plugin), "page": page_name(t.page), "size": t.size }))
        .collect();
    items.push(json!({ "id": "trash", "kind": "trash", "widgets": trashed, "size": trash.iter().map(|t| t.size).sum::<usize>() }));
    items.push(json!({ "id": "caches", "kind": "caches", "size": caches }));
    let (old_backups, keep) = old_backups(&p.config_dir.join("backup"));
    let size: u64 = old_backups.iter().map(|f| usage(f).0).sum();
    items.push(json!({ "id": "backups", "kind": "backups", "count": old_backups.len(), "keep": keep, "size": size }));
    // This computer's data snapshots: they stay in the config folder, maybe synced, until deleted.
    let mine = crate::backup::mine(&p.config_dir.join("backup"), &p.data_root);
    items.push(json!({ "id": "data-backups", "kind": "data-backups", "count": mine.len(), "size": mine.iter().map(|f| usage(f).0).sum::<u64>() }));
    // Other computers' sharing the config folder, or an earlier install's whose data folder is gone.
    let others = crate::backup::others(&p.config_dir.join("backup"), &p.data_root);
    items.push(json!({ "id": "other-data-backups", "kind": "other-data-backups", "count": others.len(), "size": others.iter().map(|f| usage(f).0).sum::<u64>() }));
    let stale = stale_claude_status(&p.data_root.join("claude-status"));
    items.push(json!({ "id": "claude-status", "kind": "claude-status", "count": stale.len(), "size": stale.iter().map(|f| usage(f).0).sum::<u64>() }));
    let web = web_cache_dir(app).map_or(0, |d| usage(&d).0);
    items.push(json!({ "id": "web-cache", "kind": "web-cache", "size": web }));
    json!({
        "config": folder(&p.config_dir, &CONFIG_ITEMS),
        "data": folder(&p.data_root, &DATA_ITEMS),
        "defaultDir": p.default_dir,
        "items": items,
        "failed": state.storage.failed(),
        "backupData": crate::backup::backs_up_data(&p.data_root),
        "dataFolder": data_folder_state(&state),
        // The copies of what an older Glyx wrote (docs/widget-data.md §9.5), and the plugins whose
        // data a later one wrote, read above: putting a copy back is offered then.
        "oldData": old_data(&p.data_root),
        "newerFormat": state.storage.newer_format(),
    })
}

/// The data folder while it takes no writes (docs/widget-data.md §5.4): why, and the folder the
/// user chose when it is missing; both null when it takes writes. `defaultDir` is the folder that
/// stands in for a missing one.
pub(crate) fn data_folder_state(state: &AppState) -> Value {
    let why = state.storage.read_only();
    let missing = why.as_ref().and(state.paths.missing_data.as_ref());
    json!({ "readOnly": why, "missing": missing, "defaultDir": state.paths.default_dir })
}

/// The copies `data.bak-<stamp>` in the data folder: [{ name, size, files }], newest first.
pub(super) fn old_data(data_root: &Path) -> Vec<Value> {
    use crate::svc::storage::OLD_DATA_PREFIX;
    let mut out: Vec<Value> = std::fs::read_dir(data_root)
        .map(|rd| {
            rd.flatten()
                .filter(|e| e.path().is_dir() && e.file_name().to_string_lossy().starts_with(OLD_DATA_PREFIX))
                .map(|e| {
                    let (size, files) = crate::locations::usage(&e.path());
                    json!({ "name": e.file_name().to_string_lossy(), "size": size, "files": files })
                })
                .collect()
        })
        .unwrap_or_default();
    out.sort_by(|a, b| b["name"].as_str().cmp(&a["name"].as_str()));
    out
}

/// A `data.bak-<stamp>` folder of the data folder by its name; none for any other name.
pub(super) fn old_data_dir(data_root: &Path, name: &str) -> Option<PathBuf> {
    let plain = name.starts_with(crate::svc::storage::OLD_DATA_PREFIX) && !name.contains(['/', '\\']) && !name.contains("..");
    plain.then(|| data_root.join(name)).filter(|d| d.is_dir())
}

/// The states a plugin declares; for one no longer installed, the declarations its data file
/// kept (`@meta.decl`), so Settings still names its data.
pub(crate) fn decls_of(plugin: &str, installed: Option<&crate::plugins::Plugin>, data: &Map<String, Value>) -> Vec<Decl> {
    if let Some(p) = installed {
        return p.manifest.states().0;
    }
    crate::plugins::decls_from_raw(plugin, data.get("@meta").and_then(|m| m.get("decl")).unwrap_or(&Value::Null))
}

/// One plugin's row of Settings › Data & backups › Widget data (docs/widget-data.md §8.7): its
/// size by kind, and an entry per stored key, the widgets' own keys and cache grouped by widget.
/// `widgets` are its widgets on the dashboard ({ id, title, page }); `installed`, its manifest
/// when it is installed. A mini app's own instance (`@app:<plugin>`, docs/extension-kinds.md
/// §3.6) is listed apart (`app`), and what it keeps is in use while the app is installed.
pub(super) fn plugin_item(plugin: &str, name: &str, installed: Option<&crate::plugins::Manifest>, decls: &[Decl], data: &Map<String, Value>, cache: &Map<String, Value>, widgets: Vec<Value>) -> Value {
    let on: HashSet<&str> = widgets.iter().filter_map(|w| w["id"].as_str()).collect();
    // An app's screen may show any of the plugin's keys, and never says which (key_used).
    let screen = installed.and_then(|m| m.contributes.as_ref()).is_some_and(|c| c.apps.iter().any(|a| a.get("screen").is_some()));
    let own_app = installed.filter(|m| m.app_card("").is_some()).map(|_| config::app_id(plugin));
    let in_use = |id: &str| on.contains(id) || own_app.as_deref() == Some(id);
    let installed = installed.is_some();
    let size_of = |m: &Map<String, Value>, k: &str| k.len() + 4 + json_len(m.get(k)) + m.get(&format!("@at/{k}")).map_or(0, |a| k.len() + 8 + json_len(Some(a)));
    let seen = data.get("@meta").and_then(|m| m.get("seen")).and_then(Value::as_object).cloned().unwrap_or_default();
    let mut by_kind: Map<String, Value> = ["user", "state", "cache", "other"].iter().map(|k| (k.to_string(), json!(0))).collect();
    let mut add = |kind: &str, n: usize| by_kind[kind] = json!(by_kind[kind].as_u64().unwrap_or(0) + n as u64);
    let mut entries = Vec::new();
    for (k, v) in data {
        // An imported value waiting for its widget (`@import/`) counts in the plugin's size, and
        // is listed apart (`held`).
        if k == "@meta" || k.starts_with("@at/") || k.starts_with("@import/") {
            continue;
        }
        let size = size_of(data, k);
        let (widget, own, scope) = match k.strip_prefix("@w/").and_then(|r| r.split_once('/')) {
            Some((id, own)) => (Some(id), own, Scope::Widget),
            None => (None, k.as_str(), Scope::Plugin),
        };
        let decl = decls.iter().find(|d| d.scope == scope && d.matches(own));
        let kind = decl.map_or("other", |d| kind_name(d.kind));
        add(kind, size);
        let mut e = json!({ "key": own, "storageKey": k, "kind": kind, "scope": scope.as_str(), "size": size });
        if let Some(id) = widget {
            e["widget"] = json!(id);
            e["used"] = json!(if in_use(id) { "yes" } else { "no" });
        }
        if let Some(d) = decl {
            e["name"] = json!(d.name);
            e["pattern"] = json!(d.key);
            e["shape"] = json!(d.shape.as_str());
            if d.is_table() {
                e["table"] = json!(true);
            }
            e["label"] = d.label.clone().unwrap_or(Value::Null);
            e["count"] = d.count.clone().unwrap_or(Value::Null);
            if let Some(n) = v.as_array().map(Vec::len).or_else(|| (d.shape == Shape::Map).then(|| v.as_object().map_or(0, |o| o.len()))) {
                e["n"] = json!(n);
            }
            if widget.is_none() {
                e["used"] = json!(key_used(d, own, &seen, &on, screen));
            }
        }
        entries.push(e);
    }
    // The cache: one entry per widget, and one for what the plugin's widgets share.
    let mut cached: Vec<(Option<String>, usize)> = Vec::new();
    for k in cache.keys().filter(|k| *k != "@meta" && !k.starts_with("@at/")) {
        let id = ["@w/", "@cache/"].iter().find_map(|p| k.strip_prefix(p)).and_then(|r| r.split_once('/')).map(|(id, _)| id.to_string());
        let size = size_of(cache, k);
        add("cache", size);
        match cached.iter_mut().find(|(w, _)| *w == id) {
            Some((_, n)) => *n += size,
            None => cached.push((id, size)),
        }
    }
    for (id, size) in cached {
        let mut e = json!({ "kind": "cache", "scope": if id.is_some() { "widget" } else { "plugin" }, "size": size });
        if let Some(id) = id {
            e["used"] = json!(if in_use(id.as_str()) { "yes" } else { "no" });
            e["widget"] = json!(id);
        }
        entries.push(e);
    }
    // What imports left waiting for a widget to bring it to its data version (§9.4): one entry
    // per key, so it can be dropped without the key.
    let held: Vec<Value> = data
        .iter()
        .filter_map(|(k, v)| {
            let skey = k.strip_prefix("@import/")?;
            let (widget, own, scope) = match skey.strip_prefix("@w/").and_then(|r| r.split_once('/')) {
                Some((id, own)) => (Some(id), own, Scope::Widget),
                None => (None, skey, Scope::Plugin),
            };
            let decl = decls.iter().find(|d| d.scope == scope && d.matches(own));
            let mut e = json!({ "key": own, "storageKey": skey, "scope": scope.as_str(), "size": k.len() + 4 + json_len(Some(v)) });
            if let Some(id) = widget {
                e["widget"] = json!(id);
            }
            if let Some(d) = decl {
                e["name"] = json!(d.name);
                e["pattern"] = json!(d.key);
                e["label"] = d.label.clone().unwrap_or(Value::Null);
            }
            Some(e)
        })
        .collect();
    let size = json_len(Some(&Value::Object(data.clone()))) + if cache.is_empty() { 0 } else { json_len(Some(&Value::Object(cache.clone()))) };
    json!({
        "id": format!("plugin:{plugin}"), "kind": "widget", "plugin": plugin, "name": name, "installed": installed,
        "used": !widgets.is_empty(), "size": size, "byKind": by_kind, "widgets": widgets, "entries": entries, "held": held,
        "app": own_app.map(|id| json!({ "id": id, "title": format!("{name}, opened from Mini apps"), "page": "" })),
    })
}

/// Whether "reset" may clear what `w` keeps of `plugin`: a widget's id, or that plugin's own app
/// instance (`@app:<plugin>`), never another plugin's.
pub(super) fn reset_target_ok(plugin: &str, w: &str) -> bool {
    config::valid_widget_id(w) || config::app_of(w) == Some(plugin)
}

pub(super) fn json_len(v: Option<&Value>) -> usize {
    v.map_or(0, crate::files::json_len)
}

pub(super) fn kind_name(k: Kind) -> &'static str {
    match k {
        Kind::User => "user",
        Kind::State => "state",
        Kind::Cache => "cache",
    }
}

/// Whether a key every widget shares is in use (docs/widget-data.md §8.7): "yes" when a widget
/// on the dashboard said it uses it (`state.keys`, `@meta.seen`); "no" when none did though
/// each has said which it uses since; else "unknown". A key with no pattern is in use while
/// the plugin is on the dashboard. A plugin with an app `screen` is never "no": its screen says
/// no keys (a panel's are not recorded), yet shows them all, Notes' every note, so a key no card
/// shows is not one nothing shows, and Settings must not offer it as one to merge or clean up.
pub(super) fn key_used(d: &Decl, key: &str, seen: &Map<String, Value>, on: &HashSet<&str>, screen: bool) -> &'static str {
    if on.is_empty() {
        return if screen { "unknown" } else { "no" };
    }
    if d.fixed_key().is_some() {
        return "yes";
    }
    let by = |k: &str| seen.get(k).and_then(Value::as_object).into_iter().flat_map(|o| o.keys().cloned()).collect::<Vec<String>>();
    if by(key).iter().any(|w| on.contains(w.as_str())) {
        return "yes";
    }
    let told: HashSet<String> = seen.keys().filter(|k| d.matches(k)).flat_map(|k| by(k)).collect();
    if !screen && on.iter().all(|w| told.contains(*w)) { "no" } else { "unknown" }
}

/// Glyx's own config backups beyond the newest one, oldest first; Claude Code settings
/// backups (claude-*.json) are kept, they restore the user's status line.
pub(super) fn old_backups(dir: &Path) -> (Vec<PathBuf>, usize) {
    let mut files: Vec<(SystemTime, PathBuf)> = std::fs::read_dir(dir)
        .map(|rd| {
            rd.flatten()
                .filter(|e| e.file_name().to_string_lossy().starts_with("glyx") && e.path().is_file())
                .map(|e| (e.metadata().and_then(|m| m.modified()).unwrap_or(UNIX_EPOCH), e.path()))
                .collect()
        })
        .unwrap_or_default();
    files.sort();
    let keep = files.len().min(1);
    files.truncate(files.len() - keep);
    (files.into_iter().map(|(_, p)| p).collect(), keep)
}

/// Status files of Claude Code sessions idle for a day; the newest quota is kept in
/// usage-api.json and in recent sessions.
pub(super) fn stale_claude_status(dir: &Path) -> Vec<PathBuf> {
    let day_ago = SystemTime::now() - std::time::Duration::from_secs(86_400);
    std::fs::read_dir(dir)
        .map(|rd| {
            rd.flatten()
                .filter(|e| e.file_name() != "usage-api.json")
                .filter(|e| e.metadata().and_then(|m| m.modified()).is_ok_and(|t| t < day_ago))
                .map(|e| e.path())
                .collect()
        })
        .unwrap_or_default()
}

/// WebView2's profile: HTTP cache, code cache and the like (`%LOCALAPPDATA%\<app id>`).
pub(super) fn web_cache_dir(app: &AppHandle) -> Option<PathBuf> {
    use tauri::Manager as _;
    app.path().app_local_data_dir().ok().map(|d| d.join("EBWebView"))
}

/// Deletes one item from `storage_info` (docs/widget-data.md §8.7). Ids of a plugin's data say
/// what goes: `cache:<plugin>` its cache, `state:<plugin>` the marks and places its widgets
/// share, `reset:<plugin>:<widget>` one widget's own state and cache, `entry:<plugin>:<key>`
/// one key, `held:<plugin>:<key>` what an import left waiting for that key (§9.4), `all:<plugin>`
/// everything it stored; then `trash`, `caches` (every plugin's), and
/// the files Glyx can do without. The old `widget:<plugin>` is refused rather than guessed.
/// Pages showing a state that was cleared are told; returns the widget ids to reload, for
/// plugins that keep what they read.
#[tauri::command(async)]
pub fn storage_clean(app: AppHandle, state: State<'_, AppState>, id: String) -> CallResult<Vec<String>> {
    use crate::svc::storage::Clean;
    use tauri::Manager as _;
    let io = |e: std::io::Error| CallError::internal(e.to_string());
    let unknown = || CallError::bad_args("unknown item");
    // Only plugin ids, which are file-name safe; anything else names no file.
    let plugin_id = |p: &str| p.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '-') && !p.is_empty();
    if let Some((what, rest)) = id.split_once(':').filter(|(w, _)| ["cache", "state", "reset", "entry", "held", "all"].contains(w)) {
        let (plugin, arg) = rest.split_once(':').map_or((rest, None), |(p, a)| (p, Some(a)));
        if !plugin_id(plugin) {
            return Err(unknown());
        }
        let (decls, mut widgets) = {
            let rt = state.runtime.read().unwrap();
            let data = state.storage.snapshot(plugin).0;
            let decls = decls_of(plugin, rt.plugins.get(plugin), &data);
            (decls, rt.instances.iter().filter(|(_, i)| i.plugin_id == plugin).map(|(id, _)| id.clone()).collect::<Vec<_>>())
        };
        // What deletes something of the user's keeps the data as it is first (backup.rs `safety`):
        // a row, a widget's own, or everything a plugin stored.
        if ["reset", "entry", "all"].contains(&what) {
            crate::backup::safety(&state.storage, &state.paths.config_dir.join("backup"), std::time::SystemTime::now());
        }
        let changed = match (what, arg) {
            ("cache", None) => {
                widgets.clear();
                state.storage.clean(plugin, Clean::Cache)?
            }
            ("state", None) => state.storage.clean(plugin, Clean::Marks(&decls))?,
            ("reset", Some(w)) if reset_target_ok(plugin, w) => {
                widgets.retain(|id| id == w);
                state.storage.clean(plugin, Clean::Widget(w, &decls))?
            }
            ("entry", Some(key)) if !key.is_empty() && key != "@meta" && !key.starts_with("@at/") => state.storage.clean(plugin, Clean::Key(key, &decls))?,
            // What an import left waiting for a key: no widget shows it, so none reloads.
            ("held", Some(key)) if !key.is_empty() => {
                widgets.clear();
                state.storage.clean(plugin, Clean::Held(key))?
            }
            ("all", None) => {
                state.storage.clear(plugin)?;
                Vec::new()
            }
            _ => return Err(unknown()),
        };
        crate::bridge::tell_host(&app, plugin, &decls, &changed);
        return Ok(widgets);
    }
    match id.as_str() {
        "trash" => state.storage.empty_trash()?,
        "caches" => {
            for plugin in state.storage.plugins() {
                let changed = state.storage.clean(&plugin, Clean::Cache)?;
                let decls = decls_of(&plugin, state.runtime.read().unwrap().plugins.get(&plugin), &Map::new());
                crate::bridge::tell_host(&app, &plugin, &decls, &changed);
            }
        }
        "backups" => {
            let dir = state.paths.config_dir.join("backup");
            old_backups(&dir).0.iter().try_for_each(std::fs::remove_file).map_err(io)?;
            crate::backup::prune(&dir, Some(&state.paths.data_root));
        }
        "data-backups" => {
            crate::backup::drop_mine(&state.paths.config_dir.join("backup"), &state.paths.data_root).or_internal()?;
        }
        "other-data-backups" => {
            crate::backup::drop_others(&state.paths.config_dir.join("backup"), &state.paths.data_root).or_internal()?;
        }
        "claude-status" => {
            let dir = state.paths.data_root.join("claude-status");
            let _writing = crate::locations::writing(&dir)?;
            stale_claude_status(&dir).iter().try_for_each(std::fs::remove_file).map_err(io)?
        }
        // A copy of what an older Glyx wrote (Settings › Folders, docs/widget-data.md §9.5).
        name if name.starts_with("old-data:") => {
            let dir = old_data_dir(&state.paths.data_root, &name["old-data:".len()..]).ok_or_else(unknown)?;
            let _writing = crate::locations::writing(&state.paths.data_root.join("data"))?;
            std::fs::remove_dir_all(dir).map_err(io)?
        }
        "web-cache" => {
            let w = app.get_webview_window("main").ok_or_else(|| CallError::internal("no main window"))?;
            w.clear_all_browsing_data().or_internal()?;
        }
        _ => return Err(unknown()),
    }
    Ok(Vec::new())
}

/// Settings › Data & backups › Merge…: one row of a state whose key has a pattern (a To-do list
/// no widget shows any more) merged into another row of that state, `into`, or moved under a new
/// name, by the rules of an import (docs/widget-data.md §8.7, §9.4); then it is deleted. Returns
/// the plugin's widgets to reload, as storage_clean does.
#[tauri::command(async)]
pub fn storage_merge_key(app: AppHandle, state: State<'_, AppState>, plugin: String, from: String, into: String) -> CallResult<Vec<String>> {
    if !crate::plugins::valid_id(&plugin) || into.is_empty() || into.starts_with('@') {
        return Err(CallError::bad_args("unknown item"));
    }
    if from == into {
        return Err(CallError::bad_args("That is the row itself. Pick another row, or a new name."));
    }
    if into.len() > 128 {
        return Err(CallError::bad_args("That name is too long. Pick a shorter one."));
    }
    crate::backup::safety(&state.storage, &state.paths.config_dir.join("backup"), std::time::SystemTime::now());
    let data = state.storage.snapshot(&plugin).0;
    let (decls, widgets) = {
        let rt = state.runtime.read().unwrap();
        let widgets = rt.instances.iter().filter(|(_, i)| i.plugin_id == plugin).map(|(id, _)| id.clone()).collect::<Vec<_>>();
        (decls_of(&plugin, rt.plugins.get(&plugin), &data), widgets)
    };
    let changed = merge_row(&state.storage, &plugin, &decls, &from, &into)?;
    crate::bridge::tell_host(&app, &plugin, &decls, &changed);
    Ok(widgets)
}

/// `storage_merge_key` on the store: merges row `from` into `into` and deletes it, only when all
/// of it went in. Returns the keys that changed, for the pages showing them.
pub(super) fn merge_row(storage: &Storage, plugin: &str, decls: &[Decl], from: &str, into: &str) -> CallResult<Vec<(String, crate::svc::storage::Written)>> {
    use crate::svc::storage::{Clean, Incoming, MergeOpts, Outcome};
    let data = storage.snapshot(plugin).0;
    let patterned = |d: &&Decl| d.scope == Scope::Plugin && d.kind != Kind::Cache && d.key.as_deref().is_some_and(|k| k.contains('*'));
    let decl = decls.iter().filter(patterned).find(|d| d.matches(from) && d.matches(into)).ok_or_else(|| CallError::bad_args("those are not two rows of one state"))?;
    let value = data.get(from).filter(|v| !v.is_null()).cloned().ok_or_else(|| CallError::bad_args("that row is empty"))?;
    let at = data.get(&format!("@at/{from}")).and_then(Value::as_object).cloned().unwrap_or_default();
    let v = data.get("@meta").and_then(|m| m.get("v")).and_then(|o| o.get(from)).and_then(Value::as_u64).unwrap_or(1) as u32;
    let row = Incoming { value, at, v, gone: None, pos: None };
    // What an import left waiting for the row would be lost with it.
    if [from, into].iter().any(|k| data.contains_key(&format!("@import/{k}"))) {
        return Err(CallError::new(Code::Conflict, "Imported data is waiting for a widget to open one of these rows. Open a widget that shows each of them once, then merge again."));
    }
    // Rows of two data versions would wait for a page to bring one up (`@import/`): not here. Two
    // values that differ (`shape: "value"`) cannot both stay, and the row goes after the merge.
    match storage.merge_entry(plugin, into, decl, &row, MergeOpts { dry: true, ..MergeOpts::default() })?.0 {
        Outcome::Held => {
            return Err(CallError::new(Code::Conflict, "These rows were saved by different versions of the widget. Open a widget that shows each of them once, then merge again."));
        }
        Outcome::Merged(c) if c.conflicts > 0 => {
            return Err(CallError::new(Code::Conflict, "Both rows hold a value of their own, and only one can stay. Delete the one you do not need instead."));
        }
        _ => {}
    }
    let (outcome, written) = storage.merge_entry(plugin, into, decl, &row, MergeOpts::default())?;
    // Only a row all of which went into the other is deleted.
    if !matches!(outcome, Outcome::Merged(c) if c.conflicts == 0) {
        return Err(CallError::new(Code::Conflict, "The rows changed while merging; nothing was deleted. Try again."));
    }
    // And only the row that was merged: a widget that wrote to it since (the merge above ran
    // without the row's lock held from the read) has something in it the other row lacks.
    let now = storage.snapshot(plugin).0;
    let same = |k: &str| now.get(k) == data.get(k);
    if !same(from) || !same(&format!("@at/{from}")) {
        return Err(CallError::new(Code::Conflict, "The rows changed while merging; nothing was deleted. Try again."));
    }
    let mut changed = storage.clean(plugin, Clean::Key(from, decls))?;
    changed.extend(written.map(|w| (into.to_string(), w)));
    Ok(changed)
}

/// A native folder picker; `null` when cancelled.
#[tauri::command]
pub async fn storage_pick_folder(app: AppHandle) -> Option<String> {
    use tauri_plugin_dialog::DialogExt as _;
    tauri::async_runtime::spawn_blocking(move || app.dialog().file().set_title("Choose a folder for Glyx").blocking_pick_folder())
        .await
        .ok()
        .flatten()
        .and_then(|p| p.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned())
}

/// Moves the config or data folder (`kind`) to `dir` (`null`: the default) and restarts Glyx.
/// `OCCUPIED` means the folder already has Glyx files; with `adopt` they are used as they are.
#[tauri::command]
pub async fn storage_move(app: AppHandle, kind: String, dir: Option<String>, adopt: bool) -> CallResult<Value> {
    use crate::locations::{relocate, Kind, MoveError};
    let kind = match kind.as_str() {
        "config" => Kind::Config,
        "data" => Kind::Data,
        _ => return Err(CallError::bad_args("kind must be config or data")),
    };
    use tauri::Manager as _;
    let locs = {
        let p = &app.state::<AppState>().paths;
        crate::locations::Locations { config: p.config_dir.clone(), data: p.data_root.clone(), default: p.default_dir.clone(), warnings: Vec::new(), missing_data: None, unreadable: None, missing_config: None }
    };
    let target = dir.filter(|d| !d.trim().is_empty()).map(PathBuf::from);
    // What widgets stored a moment ago goes with the files; from then on the data folder takes no
    // writes, so nothing lands in the old folder once it is copied (docs/widget-data.md §5.4). The
    // pages hand over what they still hold first (settle.rs: text a widget saves a moment after
    // the last key), while the folder still takes it; a write that comes after that, in the
    // moments before the restart, is refused and lost, as the page is.
    let storage = (kind == Kind::Data).then(|| app.state::<AppState>().storage.clone());
    let before = storage.as_ref().and_then(|s| s.read_only());
    if let Some(s) = &storage {
        crate::settle::pages(&app).await;
        if let Err(e) = s.freeze(MOVING) {
            crate::settle::back(&app);
            return Err(e);
        }
    }
    // Not while a Settings save is writing glyx.yml.
    let moved = tauri::async_runtime::spawn_blocking(move || {
        let _guard = WRITE.lock().unwrap();
        relocate(&locs, kind, target, adopt)
    })
        .await
        .or_internal()
        .and_then(|r| {
            r.map_err(|e| match e {
                MoveError::Occupied => CallError::new(Code::Occupied, "That folder already has Glyx files."),
                MoveError::Failed(m) => CallError::internal(m),
            })
        });
    if let Err(e) = moved {
        // Nothing moved: the folder takes writes again, as it did before, and the pages are
        // told they are seen again.
        if let Some(s) = &storage {
            s.set_read_only(before);
            crate::settle::back(&app);
        }
        return Err(e);
    }
    restart_soon(app);
    Ok(json!({ "restarting": true }))
}

/// What a page's write is told while the data folder moves.
pub(super) const MOVING: &str = "The data folder is moving, so nothing widgets save now is kept; Glyx restarts in a moment.";

/// Restarts Glyx a moment from now, so the call that asked for it gets its answer first. Every
/// path (storage, watcher, overlay prefs, plugins) is set at startup.
pub(super) fn restart_soon(app: AppHandle) {
    let wait = std::thread::Builder::new().name("glyx-restart".into()).spawn({
        let app = app.clone();
        move || {
            std::thread::sleep(std::time::Duration::from_millis(400));
            // Once the pages handed over what they hold (settle.rs).
            crate::settle::restart(&app);
        }
    });
    // No thread to wait on: restarted now, the answer of the call that asked may be lost.
    if wait.is_err() {
        app.restart();
    }
}

/// The data folder while the one the user chose is missing (docs/widget-data.md §5.4): as
/// `data_folder_state` has it, or with `action` the user's choice. "retry" restarts Glyx once
/// that folder is back (its storage, plugins and watchers are all set at startup), READ_ONLY
/// while it is not; "default" makes the default folder, read until now, the data folder from now
/// on, and it takes writes at once.
#[tauri::command(async)]
pub fn data_folder(app: AppHandle, state: State<'_, AppState>, action: Option<String>) -> CallResult<Value> {
    let Some(missing) = state.paths.missing_data.clone().filter(|_| state.storage.read_only().is_some()) else {
        return match action {
            None => Ok(data_folder_state(&state)),
            Some(_) => Err(CallError::bad_args("the data folder is not missing")),
        };
    };
    match action.as_deref() {
        None => Ok(data_folder_state(&state)),
        Some("retry") if missing.is_dir() => {
            restart_soon(app);
            Ok(json!({ "restarting": true }))
        }
        Some("retry") => Err(CallError::new(Code::ReadOnly, format!("{} is still not available.", missing.display()))),
        Some("default") => {
            crate::locations::forget_data(&state.paths.default_dir).map_err(|e| CallError::internal(format!("Cannot save the new location: {e}")))?;
            state.storage.set_read_only(None);
            // The default folder's own plugins folder, and the warnings without the missing one.
            config::reload(&app);
            Ok(data_folder_state(&state))
        }
        Some(_) => Err(CallError::bad_args("action must be retry or default")),
    }
}

/// Puts back the files of `data.bak-<stamp>` (`name`), the copy of what an older Glyx wrote
/// (docs/widget-data.md §9.5), over those of `data\`, and restarts Glyx. Offered when a data file
/// is of a later format than this Glyx reads. Files the copy does not have stay.
#[tauri::command(async)]
pub fn data_restore_old(app: AppHandle, state: State<'_, AppState>, name: String) -> CallResult<Value> {
    let from = old_data_dir(&state.paths.data_root, &name).ok_or_else(|| CallError::bad_args("unknown copy"))?;
    if let Some(why) = state.storage.read_only() {
        return Err(CallError::new(Code::ReadOnly, why));
    }
    // Nothing a page writes from now on lands over what is put back.
    state.storage.freeze("Glyx is putting back the data from before the upgrade, and restarts in a moment.")?;
    if let Err(e) = put_back(&from, &state.paths.data_root.join("data"), &crate::stamp::utc_stamp(std::time::SystemTime::now())) {
        state.storage.set_read_only(None);
        crate::settle::back(&app);
        return Err(CallError::internal(format!("Cannot put back {name}: {e}")));
    }
    restart_soon(app);
    Ok(json!({ "restarting": true }))
}

/// Copies what `from` (a `data.bak-*` copy) holds over data folder `to`. A plugin's data is a
/// folder now, or one file of the old layout (svc/storage): what is in `to` for a plugin the copy
/// has goes aside first, as `<plugin>~newer-<stamp>` (never a plugin's name, never deleted), or
/// the folder a later Glyx wrote would still be read in place of the copy's file. Each plugin's
/// is moved aside once, before anything is copied (a copy may hold both its folder and its
/// file), and never onto an earlier `~newer-` of the same stamp.
pub(super) fn put_back(from: &Path, to: &Path, stamp: &str) -> std::io::Result<()> {
    let plugin_of = |name: &str| {
        let id = name.strip_suffix(".json").unwrap_or(name);
        crate::plugins::valid_id(id).then(|| id.to_string())
    };
    let mut entries = Vec::new();
    for e in std::fs::read_dir(from)? {
        let e = e?;
        let name = e.file_name().to_string_lossy().into_owned();
        let path = e.path();
        if path.is_file() || (path.is_dir() && crate::plugins::valid_id(&name)) {
            entries.push((name, path));
        }
    }
    let mut plugins: Vec<String> = entries.iter().filter_map(|(n, _)| plugin_of(n)).filter(|p| p != "overlay").collect();
    plugins.sort();
    plugins.dedup();
    for plugin in &plugins {
        for (here, aside) in [(to.join(plugin), format!("{plugin}~newer-{stamp}")), (to.join(format!("{plugin}.json")), format!("{plugin}.json~newer-{stamp}"))] {
            if !here.exists() {
                continue;
            }
            let mut dest = to.join(&aside);
            let mut n = 2;
            while dest.exists() {
                dest = to.join(format!("{aside}-{n}"));
                n += 1;
            }
            std::fs::rename(&here, dest)?;
        }
    }
    for (name, path) in entries {
        crate::locations::copy_all(&path, &to.join(&name))?;
    }
    Ok(())
}
