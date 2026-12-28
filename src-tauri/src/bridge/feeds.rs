//! What a page reads through the host: its sources (`source.*`, docs/widget-data.md §4.3, §8.4),
//! and what the host reads itself for it: the system, what is playing, the keys, AI usage.

use super::call::{Call, Method};
use super::*;

/// Whether a `source.*` call names a source the host provides (`from`).
pub fn names_provider(args: &Value) -> bool {
    args.get("from").is_some_and(|f| !f.is_null())
}

/// The page of `c` as the sources know a caller.
fn caller<'a>(c: &'a Call<'_>) -> SourceCaller<'a> {
    SourceCaller {
        plugin: c.pid(),
        instance: c.id,
        frame: c.frame.unwrap_or(""),
        storage: c.plugin.manifest.permissions.storage,
        refresh: c.inst.refresh.map(|d| d.as_millis() as u64),
        own: c.inst.own_refresh,
        manifest: manifest_refresh(&c.plugin.manifest),
    }
}

/// `source.peek`, `source.claim`, `source.leave` of a source the host reads itself
/// (docs/widget-data.md §4.3.4): system, keys, AI usage and clock, under the permission each
/// needs; a claim may read it now, before replying.
pub async fn provided(c: &Call<'_>, method: Method, args: &Value) -> CallResult<Value> {
    match args.get("from").and_then(Value::as_str).and_then(Provider::parse) {
        Some(Provider::System) => perm::check_system(c.plugin)?,
        Some(Provider::Keys) => perm::check_keys(c.plugin, &c.access())?,
        Some(Provider::AiUsage) => drop(perm::check_ai_usage(c.plugin)?),
        _ => {}
    }
    let who = caller(c);
    match c.state.provided.call(&c.state.storage, &who, method.name(), args, crate::svc::storage::now_ms())? {
        Answer::Reply(v) => Ok(v),
        Answer::Run(job) => {
            let read = produce(c.state, c.plugin, &job).await;
            let (reply, events) = c.state.provided.put(&c.state.storage, &job, read, crate::svc::storage::now_ms());
            tell_sources(c.app, events);
            Ok(reply)
        }
    }
}

/// `source.*` of a page's own source: the host keeps what a widget's page loaded, says which page
/// loads a key next and when. Needs no permission; without `storage` a widget's entries are its
/// own (svc/source.rs).
pub fn source(c: &Call<'_>, method: Method, args: &Value) -> CallResult<Value> {
    let (reply, events) = c.state.sources.call(&c.state.storage, &caller(c), method.name(), args, crate::svc::storage::now_ms())?;
    tell_sources(c.app, events);
    Ok(reply)
}

/// `system`.
pub async fn system(c: &Call<'_>) -> CallResult<Value> {
    perm::check_system(c.plugin)?;
    Ok(probe(c.state).await.snapshot())
}

/// `media`: what is playing and its controls (svc/media.rs); WinRT blocks, so on a blocking
/// thread. `have`: the coverKey the page holds, so the cover is not sent again.
pub async fn media(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    // Read every few seconds while it shows: only a refusal is logged.
    if let Err(e) = perm::check_media(c.plugin, &c.access()) {
        return c.logged("media", "read", None, Err(e));
    }
    let have = args.get("have").and_then(Value::as_str).map(str::to_owned);
    tauri::async_runtime::spawn_blocking(move || crate::svc::media::snapshot(have.as_deref())).await.or_internal()?.or_internal()
}

/// `media.command`.
pub async fn media_command(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let action = args.get("action").and_then(Value::as_str).ok_or_else(|| CallError::bad_args("action must be play, pause, toggle, next or previous"))?.to_string();
    if !matches!(action.as_str(), "play" | "pause" | "toggle" | "next" | "previous") {
        return Err(CallError::bad_args("action must be play, pause, toggle, next or previous"));
    }
    c.logged("media", "control", Some(&action), perm::check_media(c.plugin, &c.access()))?;
    tauri::async_runtime::spawn_blocking(move || crate::svc::media::command(&action)).await.or_internal()?.map(Value::Bool).or_internal()
}

/// `keys`. One reading a step, of whole steps (svc/keys.rs snapshot_for): no finer timing of keys.
pub fn keys(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    if let Err(e) = perm::check_keys(c.plugin, &c.access()) {
        return c.logged("keys", "read", None, Err(e));
    }
    Ok(c.state.keys.snapshot_for(c.pid(), args.get("since").and_then(Value::as_u64), key_days(args)))
}

/// `aiUsage`.
pub async fn ai_usage_call(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let providers = perm::check_ai_usage(c.plugin)?;
    let fresh = args.get("fresh").and_then(Value::as_bool).unwrap_or(false);
    ai_usage(c.state, args, providers, fresh).await
}

/// `aiUsage.signIn`: only Glyx's own usage widget asks for these three.
pub async fn ai_sign_in(c: &Call<'_>) -> CallResult<Value> {
    perm::check_ai_usage_privileged(c.plugin, &c.state.paths.builtin_plugins)?;
    let app = c.app.clone();
    tauri::async_runtime::spawn_blocking(move || sign_in_claude(&app)).await.or_internal()?
}

/// `aiUsage.renew`. `auto`: the widget's autoRenew, not a click; it waits after an earlier try.
pub async fn ai_renew(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    perm::check_ai_usage_privileged(c.plugin, &c.state.paths.builtin_plugins)?;
    let auto = args.get("auto").and_then(Value::as_bool).unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || crate::svc::ai_usage::claude_account::renew(auto))
        .await
        .or_internal()?
        .or_internal()?;
    c.state.ai.force_refresh();
    Ok(json!({ "renewed": true }))
}

/// `claudeAuth.*` (svc/ai_usage/claude_auth.rs): whether Claude Code bills the subscription or an
/// API key, for the Claude mode app that comes with Glyx. A key goes in (`set`, `saveKey`), never
/// back out: a page sees its last four characters.
pub async fn claude_auth(c: &Call<'_>, method: Method, args: &Value) -> CallResult<Value> {
    use crate::svc::ai_usage::claude_auth as auth;
    perm::check_ai_usage_privileged(c.plugin, &c.state.paths.builtin_plugins)?;
    let text = |k: &str| args.get(k).and_then(Value::as_str).map(str::to_string);
    let job: Box<dyn FnOnce() -> Result<Value, String> + Send> = match method {
        Method::ClaudeAuthStatus => Box::new(|| Ok(auth::status())),
        Method::ClaudeAuthSet => match text("mode").as_deref() {
            Some("subscription") => Box::new(auth::use_subscription),
            Some("api") => {
                let place = auth::Place::parse(text("place").as_deref().unwrap_or("settings")).ok_or_else(|| CallError::bad_args("place must be settings or user"))?;
                let key = text("key");
                Box::new(move || auth::use_api(place, key.as_deref()))
            }
            _ => return Err(CallError::bad_args("mode must be api or subscription")),
        },
        Method::ClaudeAuthSaveKey => {
            let key = text("key").ok_or_else(|| CallError::bad_args("key is a string"))?;
            Box::new(move || auth::save_key(&key))
        }
        Method::ClaudeAuthForgetKey => Box::new(auth::forget_key),
        _ => return Err(CallError::bad_args("not a claudeAuth call")),
    };
    tauri::async_runtime::spawn_blocking(job).await.or_internal()?.map_err(|e| CallError::new(Code::BadArgs, e))
}

/// `aiUsage.setup`: Claude Code's status line on or off.
pub async fn ai_setup(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    perm::check_ai_usage_privileged(c.plugin, &c.state.paths.builtin_plugins)?;
    let enable = match args.get("action").and_then(Value::as_str) {
        Some("enable") => true,
        Some("disable") => false,
        _ => return Err(CallError::bad_args("action must be enable or disable")),
    };
    let (app, backup_dir) = (c.app.clone(), c.state.paths.config_dir.join("backup"));
    tauri::async_runtime::spawn_blocking(move || setup_statusline(&app, enable, &backup_dir)).await.or_internal()?
}

/// `claudeSessions.status`: whether Glyx's hooks are in Claude Code's settings, and what its
/// sessions last said (svc/ai_usage/claude_hooks.rs). Glyx's own Claude Code widget only.
pub async fn claude_sessions(c: &Call<'_>) -> CallResult<Value> {
    use crate::svc::ai_usage::{claude_hooks, statusline};
    perm::check_ai_usage_privileged(c.plugin, &c.state.paths.builtin_plugins)?;
    let data = c.state.paths.data_root.clone();
    let read = move || json!({ "on": statusline::settings_path().and_then(|p| claude_hooks::command(&p)).is_some(), "sessions": claude_hooks::sessions(&data) });
    tauri::async_runtime::spawn_blocking(read).await.or_internal()
}

/// `claudeSessions.setup`: those hooks in or out, after the user confirms.
pub async fn claude_sessions_setup(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    perm::check_ai_usage_privileged(c.plugin, &c.state.paths.builtin_plugins)?;
    let enable = args.get("on").and_then(Value::as_bool).ok_or_else(|| CallError::bad_args("on must be true or false"))?;
    let app = c.app.clone();
    tauri::async_runtime::spawn_blocking(move || setup_claude_hooks(&app, enable)).await.or_internal()?
}

/// `capture.status`: the programs using the microphone or the camera (svc/capture.rs). Only for a
/// widget that comes with Glyx: `system`, which others may have, does not say what programs do.
pub async fn capture(c: &Call<'_>) -> CallResult<Value> {
    perm::check_system(c.plugin)?;
    if !c.plugin.manifest.builtin_id() || !c.plugin.dir.starts_with(&c.state.paths.builtin_plugins) {
        return Err(CallError::denied("only the widget that comes with Glyx can read this"));
    }
    tauri::async_runtime::spawn_blocking(crate::svc::capture::in_use).await.or_internal()
}
