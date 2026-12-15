//! What Settings › Permissions asks of the host (docs/lan-drop.md §6.3 to §6.5): for each plugin,
//! the permissions the user may take back after installing it (perm.rs REVOCABLE) and whether
//! each is on now; turning one off or on; the access log, of one plugin or all, and clearing it.
//! Everything here is this computer's (access.rs), never synced. The permissions that go with the
//! plugin (storage, the hosts it calls…) the page reads from the manifest itself.

use serde_json::{json, Value};
use tauri::State;

use crate::access::{self, Access, Devices, Did, Filter, WHOLE};
use crate::error::{CallError, CallResult};
use crate::perm::{LAN_SCOPES, REVOCABLE};
use crate::plugins::Plugin;
use crate::state::AppState;

/// The scopes of `perm` that `p` declares: `lan`'s known ones, `commands`' entries, or WHOLE for
/// a permission granted whole when declared. Empty when it does not ask for it.
pub(crate) fn declared(p: &Plugin, perm: &str) -> Vec<String> {
    let m = &p.manifest.permissions;
    let whole = |on: bool| if on { vec![WHOLE.to_string()] } else { Vec::new() };
    match perm {
        "lan" => m.lan.iter().filter(|s| LAN_SCOPES.contains(&s.as_str())).cloned().collect(),
        "commands" => m.commands.iter().filter(|e| crate::perm::command_entry(e).is_some()).take(crate::perm::MAX_COMMANDS).cloned().collect(),
        "net.lan" => whole(m.net_lan),
        "clipboard" => whole(m.clipboard),
        "media" => whole(m.media),
        "keys" => whole(m.keys),
        _ => Vec::new(),
    }
}

/// `{ id, name, perms: { <perm>: { asks: [scopes], granted: [scopes] } } }`, the permissions it
/// may lose; a whole one asks for `["*"]`.
fn describe(p: &Plugin, a: &Access) -> Value {
    let perms: serde_json::Map<String, Value> = REVOCABLE
        .iter()
        .filter_map(|perm| {
            let asks = declared(p, perm);
            (!asks.is_empty()).then(|| {
                let mut v = json!({ "asks": asks, "granted": a.granted(&p.manifest.id, perm, &asks) });
                // lan's Allowed devices: "paired" (every one) or the host's ids of those chosen.
                if *perm == "lan" {
                    v["devices"] = json!(a.grant(&p.manifest.id, perm).devices);
                }
                (perm.to_string(), v)
            })
        })
        .collect();
    json!({ "id": p.manifest.id, "name": p.manifest.name, "perms": perms })
}

/// Every installed plugin with what it may lose, by id; one that asks for none has `perms: {}`.
#[tauri::command(async)]
pub fn access_plugins(state: State<'_, AppState>) -> Value {
    let a = access::shared(&state.paths.data_root);
    let rt = state.runtime.read().unwrap();
    let mut list: Vec<Value> = rt.plugins.values().map(|p| describe(p, &a)).collect();
    list.sort_by(|x, y| x["id"].as_str().cmp(&y["id"].as_str()));
    json!(list)
}

/// `{ plugin, perm, scope, on }`: the user turns a permission of a plugin on or off (logged), a
/// whole one with scope `*`. Takes effect at once: the next call is refused, and the keyboard is
/// no longer listened to when no widget counts keys any more. Returns the plugin as
/// `access_plugins` lists it.
#[tauri::command(async)]
pub fn access_set_scope(state: State<'_, AppState>, plugin: String, perm: String, scope: String, on: bool) -> CallResult<Value> {
    if !REVOCABLE.contains(&perm.as_str()) {
        return Err(CallError::bad_args(format!("\"{perm}\" cannot be turned off after install")));
    }
    let a = access::shared(&state.paths.data_root);
    let rt = state.runtime.read().unwrap();
    let p = rt.plugins.get(&plugin).ok_or_else(|| CallError::bad_args(format!("{plugin} is not installed")))?;
    if !declared(p, &perm).contains(&scope) {
        return Err(CallError::bad_args(format!("{plugin} does not ask for \"{scope}\" of {perm}")));
    }
    a.set_scope(&plugin, &perm, &scope, on);
    if perm == "keys" {
        state.keys.set_enabled(state.counts_keys(&rt));
    }
    Ok(describe(p, &a))
}

/// `{ plugin, devices }`: the devices a plugin may reach with `lan`, `"paired"` for every one or
/// the host's ids (fingerprints, which only Settings sees) of those chosen; logged. A plugin
/// that does not ask for `lan` is refused. Returns it as `access_plugins` lists it.
#[tauri::command(async)]
pub fn access_set_devices(state: State<'_, AppState>, plugin: String, devices: Value) -> CallResult<Value> {
    let devices = match devices {
        Value::String(s) if s == "paired" => Devices::All(s),
        Value::Array(list) => Devices::Only(list.iter().filter_map(Value::as_str).filter(|s| !s.is_empty() && s.len() <= 128).map(str::to_string).collect()),
        _ => return Err(CallError::bad_args("devices: \"paired\" or a list of device ids")),
    };
    let a = access::shared(&state.paths.data_root);
    let rt = state.runtime.read().unwrap();
    let p = rt.plugins.get(&plugin).ok_or_else(|| CallError::bad_args(format!("{plugin} is not installed")))?;
    if declared(p, "lan").is_empty() {
        return Err(CallError::bad_args(format!("{plugin} does not ask for lan")));
    }
    a.set_devices(&plugin, "lan", devices);
    Ok(describe(p, &a))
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
