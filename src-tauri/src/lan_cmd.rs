//! What Settings › Permissions › Local network asks of the host (docs/lan-drop.md §6.5, §6.6): the shell's own
//! controls of sending on the LAN, which no plugin reaches. When it receives, its name and folder;
//! each plugin's `lan` scopes, which the user turns on and off; the access log.

use serde_json::{json, Map, Value};
use tauri::{AppHandle, Manager};

use crate::access::{self, Did};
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

/// The devices Settings shows by name: paired, blocked, those whose texts or files come in without
/// asking, found now, and the pairing history. Settings is the shell's, so it knows them by
/// fingerprint (`id`); no plugin sees these.
async fn lan_devices(root: &std::path::Path, s: &lan_drop::Settings) -> Value {
    let blocked = &s.blocked;
    // Each device once, with what of it comes in without asking.
    let mut quiet: Vec<String> = s.texts_from.iter().chain(&s.files_from).map(|f| f.to_ascii_lowercase()).collect();
    quiet.sort();
    quiet.dedup();
    let has = |list: &[String], fp: &str| list.iter().any(|f| f.eq_ignore_ascii_case(fp));
    let chat = lan_drop::lan().chat(root);
    let paired = chat.paired();
    let history = chat.history();
    let found = match lan_drop::lan().node().await {
        Some(n) => n.peers(),
        None => Vec::new(),
    };
    // A blocked device's name: from the list found now, the paired, or the history.
    let name_of = |fp: &str| -> String {
        found.iter().find(|p| p.info.fingerprint.eq_ignore_ascii_case(fp)).map(|p| p.info.alias.clone())
            .or_else(|| paired.get(fp).map(|p| p.name.clone()))
            .or_else(|| history.iter().find(|h| h.fp.eq_ignore_ascii_case(fp)).map(|h| h.name.clone()))
            .unwrap_or_else(|| fp.chars().take(8).collect())
    };
    json!({
        "paired": paired.iter().map(|(fp, p)| json!({ "id": fp, "name": p.name, "model": p.model, "at": p.at })).collect::<Vec<_>>(),
        "blocked": blocked.iter().map(|fp| json!({ "id": fp, "name": name_of(fp) })).collect::<Vec<_>>(),
        "withoutAsking": quiet.iter().map(|fp| json!({ "id": fp, "name": name_of(fp), "texts": has(&s.texts_from, fp), "files": has(&s.files_from, fp) })).collect::<Vec<_>>(),
        "found": found.iter().filter(|p| !blocked.iter().any(|b| b.eq_ignore_ascii_case(&p.info.fingerprint))).map(|p| json!({ "id": p.info.fingerprint, "name": p.info.alias, "model": p.info.device_model, "seen": p.seen })).collect::<Vec<_>>(),
        "history": history.iter().map(|h| json!({ "name": h.name, "at": h.at, "what": h.what })).collect::<Vec<_>>(),
    })
}

/// Everything the page shows: the settings, how it runs, the plugins, the default folder.
#[tauri::command]
pub async fn lan_settings(app: AppHandle) -> CallResult<Value> {
    let state = app.state::<AppState>();
    let root = state.paths.data_root.clone();
    let s = lan_drop::settings(&root);
    let devices = lan_devices(&root, &s).await;
    Ok(json!({
        "devices": devices,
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
    // Who is let in without asking is the dialog's to add (*Always from this device*) and
    // lan_ask_again's to take away, never a patch's.
    if patch.contains_key("textsFrom") || patch.contains_key("filesFrom") {
        return Err(CallError::bad_args("textsFrom and filesFrom change by the dialog and lan_ask_again only"));
    }
    let root = app.state::<AppState>().paths.data_root.clone();
    lan_drop::set_settings(&root, &patch);
    // Running or not as the new settings say: `always` starts it, `off` takes the server away.
    lan_drop::applied(&app, &root).await;
    lan_settings(app).await
}

/// `{ id }`: this computer forgets a paired device (Settings › Permissions › Local network).
#[tauri::command]
pub async fn lan_unpair(app: AppHandle, id: String) -> CallResult<Value> {
    let root = app.state::<AppState>().paths.data_root.clone();
    let was = match lan_drop::lan().node().await {
        Some(n) => n.unpair(&id),
        None => lan_drop::lan().chat(&root).unpair(&id),
    };
    access::shared(&root).record(&Did { plugin: "*", perm: "lan", action: "unpair", detail: Some("from Settings"), ..Default::default() });
    access::shared(&root).forget_device(&id);
    let _ = was;
    lan_settings(app).await
}

/// `{ id, on }`: a device blocked (nothing it sends is asked or taken) or let again.
#[tauri::command]
pub async fn lan_block(app: AppHandle, id: String, on: bool) -> CallResult<Value> {
    let root = app.state::<AppState>().paths.data_root.clone();
    let mut list = lan_drop::settings(&root).blocked;
    list.retain(|f| *f != id);
    if on {
        list.push(id.clone());
        access::shared(&root).forget_device(&id);
        // Blocked is not paired.
        match lan_drop::lan().node().await {
            Some(n) => n.unpair(&id),
            None => lan_drop::lan().chat(&root).unpair(&id),
        };
    }
    let mut patch = Map::new();
    patch.insert("blocked".into(), json!(list));
    lan_drop::set_settings(&root, &patch);
    lan_drop::applied(&app, &root).await;
    access::shared(&root).record(&Did { plugin: "*", perm: "lan", action: if on { "block" } else { "unblock" }, ..Default::default() });
    lan_settings(app).await
}

/// `{ id }`: what a device sends is asked about again, texts and files (it was *Always from this
/// device*). Turning it on is only the dialog's, when the device proved who it is.
#[tauri::command]
pub async fn lan_ask_again(app: AppHandle, id: String) -> CallResult<Value> {
    let root = app.state::<AppState>().paths.data_root.clone();
    let s = lan_drop::settings(&root);
    let keep = |list: Vec<String>| -> Vec<String> { list.into_iter().filter(|f| !f.eq_ignore_ascii_case(&id)).collect() };
    let mut patch = Map::new();
    patch.insert("textsFrom".into(), json!(keep(s.texts_from)));
    patch.insert("filesFrom".into(), json!(keep(s.files_from)));
    lan_drop::set_settings(&root, &patch);
    lan_drop::applied(&app, &root).await;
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
