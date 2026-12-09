//! What Settings › Local network asks of the host (docs/lan-drop.md §6.5, §6.6): the shell's own
//! controls of sending on the LAN, which no plugin reaches. When it receives, its name and folder;
//! each plugin's `lan` scopes, which the user turns on and off; the access log.

use serde_json::{json, Map, Value};
use tauri::{AppHandle, Manager, State};

use crate::access::{self, Did, Filter};
use crate::error::{CallError, CallResult};
use crate::state::AppState;
use crate::svc::lan_drop::{self, Receive};

/// Plugins that ask for `lan`: `[{ id, name, asks, granted }]`.
fn lan_plugins(state: &AppState) -> Vec<Value> {
    let a = access::shared(&state.paths.data_root);
    let rt = state.runtime.read().unwrap();
    let mut list: Vec<Value> = rt
        .plugins
        .values()
        .filter(|p| !p.manifest.permissions.lan.is_empty())
        .map(|p| {
            let asks: Vec<String> = p.manifest.permissions.lan.iter().filter(|s| crate::perm::LAN_SCOPES.contains(&s.as_str())).cloned().collect();
            json!({ "id": p.manifest.id, "name": p.manifest.name, "asks": asks, "granted": a.granted(&p.manifest.id, "lan", &asks) })
        })
        .collect();
    list.sort_by(|x, y| x["id"].as_str().cmp(&y["id"].as_str()));
    list
}

/// Everything the page shows: the settings, how it runs, the plugins, the default folder.
#[tauri::command]
pub async fn lan_settings(app: AppHandle) -> CallResult<Value> {
    let state = app.state::<AppState>();
    let root = state.paths.data_root.clone();
    let s = lan_drop::settings(&root);
    Ok(json!({
        "receive": s.receive.as_str(),
        "name": s.name,
        "folder": lan_drop::downloads(&app, &s).to_string_lossy(),
        "customFolder": s.folder.is_some(),
        "blocked": s.blocked,
        "status": lan_drop::lan().status(&root).await,
        "plugins": lan_plugins(&state),
    }))
}

/// `{ receive?, name?, folder?, blocked? }`; the service starts again as they say now.
#[tauri::command]
pub async fn lan_settings_set(app: AppHandle, patch: Map<String, Value>) -> CallResult<Value> {
    if let Some(r) = patch.get("receive") {
        if r.as_str().and_then(Receive::parse).is_none() {
            return Err(CallError::bad_args("receive: off, open or always"));
        }
    }
    if let Some(n) = patch.get("name") {
        if n.as_str().is_none_or(|n| lan_drop::proto::clean_text(n, lan_drop::proto::MAX_ALIAS).is_empty()) {
            return Err(CallError::bad_args("name: a name others see"));
        }
    }
    let root = app.state::<AppState>().paths.data_root.clone();
    lan_drop::set_settings(&root, &patch);
    // Running or not as the new settings say: `always` starts it, `off` takes the server away.
    let l = lan_drop::lan();
    if l.node().await.is_some() || lan_drop::settings(&root).receive == Receive::Always {
        let _ = l.ensure(&app, &root).await;
    }
    lan_settings(app).await
}

/// The folder picker for where received files go.
#[tauri::command]
pub async fn lan_pick_folder(app: AppHandle) -> CallResult<Option<String>> {
    use tauri_plugin_dialog::DialogExt as _;
    let a = app.clone();
    let got = tauri::async_runtime::spawn_blocking(move || a.dialog().file().blocking_pick_folder()).await.ok().flatten();
    Ok(got.and_then(|f| f.into_path().ok()).map(|p| p.to_string_lossy().into_owned()))
}

/// `{ plugin, perm, scope, on }`: the user turns one scope of a plugin on or off (logged).
#[tauri::command(async)]
pub fn access_set_scope(state: State<'_, AppState>, plugin: String, perm: String, scope: String, on: bool) -> CallResult<Value> {
    if perm != "lan" || !crate::perm::LAN_SCOPES.contains(&scope.as_str()) {
        return Err(CallError::bad_args("only lan's scopes for now"));
    }
    let a = access::shared(&state.paths.data_root);
    a.set_scope(&plugin, &perm, &scope, on);
    Ok(json!(lan_plugins(&state)))
}

/// The log, newest first: `{ plugin?, perm?, limit? }`.
#[tauri::command(async)]
pub fn access_log(state: State<'_, AppState>, plugin: Option<String>, perm: Option<String>, limit: Option<usize>) -> Value {
    let a = access::shared(&state.paths.data_root);
    json!(a.log(&Filter { plugin, perm, target: None, limit }))
}

/// Empties the log, of one plugin or all; the clearing itself is the first line after.
#[tauri::command(async)]
pub fn access_clear(state: State<'_, AppState>, plugin: Option<String>) -> Value {
    let a = access::shared(&state.paths.data_root);
    a.clear(plugin.as_deref());
    a.record(&Did { plugin: plugin.as_deref().unwrap_or("*"), perm: "access", action: "clear", ..Default::default() });
    json!(true)
}
