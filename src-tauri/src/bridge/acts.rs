//! What a page asks the host for or to do: its options, a request to the network, an alarm, its
//! label, a notification, and what the shell then carries out once the host has checked it (a
//! link, another package's command, a card, the clipboard, a change to its own options).

use super::call::{Call, Method};
use super::*;

/// `config`: the options, with secrets as stand-ins: the page never holds a token
/// (docs/settings.md §6.1).
pub fn config(c: &Call<'_>) -> Value {
    secret::hide(&c.plugin.manifest.config, &c.inst.config)
}

/// `config.secrets`: whether a secret changed, as a fingerprint that tells nothing of it: the
/// stand-ins stay the same, so a page whose request carries one loads again when this changes.
pub fn config_secrets(c: &Call<'_>) -> Value {
    json!(secret::fingerprint(&secret::pairs(&c.plugin.manifest.config, &c.inst.config)))
}

/// `fetch`. The stand-ins become the secrets only here, for a request the allowlist lets through
/// (every hop is checked), and the secrets are taken out of what comes back.
pub async fn fetch(c: &Call<'_>, args: Value) -> CallResult<Value> {
    let mut args: FetchArgs = serde_json::from_value(args).map_err(|e| CallError::bad_args(e.to_string()))?;
    let mut secrets = secret::pairs(&c.plugin.manifest.config, &c.inst.config);
    if !secrets.is_empty() {
        args.url = secret::reveal(&args.url, &secrets, true);
        for v in args.headers.values_mut() {
            *v = secret::reveal(v, &secrets, false);
        }
        args.body = args.body.map(|b| secret::reveal(&b, &secrets, false));
    }
    // Basic auth is encoded here, from the secrets themselves: the page could only encode
    // their stand-ins (docs/settings.md §6.1).
    if let Some([user, password]) = args.auth.take().and_then(|a| a.basic) {
        if args.headers.keys().any(|k| k.eq_ignore_ascii_case("authorization")) {
            return Err(CallError::bad_args("auth.basic and an Authorization header: give only one"));
        }
        let value = basic_auth(&secret::reveal(&user, &secrets, false), &secret::reveal(&password, &secrets, false));
        // The encoded pair is as secret as its parts, should an API repeat the header.
        secrets.push(("__glyx_secret_basic__".into(), value.trim_start_matches("Basic ").to_string()));
        args.headers.insert("Authorization".into(), value);
    }
    // An assistant's requests to its AI provider are capped (docs/extension-kinds.md §4.5).
    perm::check_ai_rate(&c.state.limits, c.pid(), &args.url)?;
    let access = c.access();
    let mut resp = c
        .state
        .net
        .fetch(args, |url, private| {
            let r = perm::check_net(c.plugin, c.inst, &access, url, private);
            // Only a request to the local network is logged, refused or not (net.lan).
            if private { c.logged("net.lan", "fetch", url.host_str(), r) } else { r }
        })
        .await
        .map_err(|e| CallError { message: secret::redact(&e.message, &secrets), ..e })?;
    if !secrets.is_empty() {
        secret::redact_in(&mut resp.url, &secrets);
        secret::redact_in(&mut resp.text, &secrets);
        for v in resp.headers.values_mut() {
            secret::redact_in(v, &secrets);
        }
    }
    Ok(resp.into_value())
}

/// `alarm.set` (host.alarm, svc/alarm.rs): the host tells the widget at `at`, with a notification
/// when it has a title (the `notify` permission), even while its page does not run.
pub fn alarm_set(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let text = |k: &str| args.get(k).and_then(Value::as_str).unwrap_or("").trim().to_string();
    let (title, body) = (text("title"), text("body"));
    if !title.is_empty() {
        perm::check_notify(c.plugin)?;
    }
    let at = args.get("at").and_then(Value::as_f64).filter(|a| a.is_finite() && *a > 0.0);
    let at = at.ok_or_else(|| CallError::bad_args("at must be a time in epoch ms"))? as u64;
    let alarm = crate::svc::alarm::Alarm { plugin: c.pid().to_string(), instance: c.id.to_string(), name: text("name"), at, title, body };
    c.state.alarms.set(alarm, crate::svc::storage::now_ms())?;
    Ok(Value::Null)
}

/// `alarm.cancel`.
pub fn alarm_cancel(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let name = args.get("name").and_then(Value::as_str).ok_or_else(|| CallError::bad_args("name is required"))?;
    Ok(json!(c.state.alarms.cancel(c.id, name)))
}

/// `label.set`, `label.clear`: the widget's label on the tray or a pill.
pub fn label(c: &Call<'_>, method: Method, args: &Value) -> CallResult<Value> {
    let routed = c.state.runtime.read().unwrap().label_routes.iter().any(|r| r.instance == c.id);
    perm::check_label(c.plugin, routed)?;
    let channel = args.get("channel").and_then(Value::as_str).unwrap_or("").to_string();
    let label = if method == Method::LabelSet { Some(Label::parse(args)?) } else { None };
    c.state.label.update(c.app, c.id, &channel, label).map(|_| Value::Null)
}

/// `video.load`: checks that the widget may load this video; the shell draws the player (host.video).
pub fn video_load(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    perm::check_video(c.plugin, args).map(|_| Value::Null)
}

/// `packs.list`: the plugin's own packs (docs/packs.md), what is here and offered. It reads the
/// packs' folders, so on a blocking thread.
pub async fn packs_list(c: &Call<'_>) -> CallResult<Value> {
    let (app, pid) = (c.app.clone(), c.pid().to_string());
    blocking(move || Ok(crate::packs::list(&app.state::<AppState>(), &pid))).await
}

/// `packs.read`: one JSON file of a pack, read on a blocking thread.
pub async fn packs_read(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let pack = args.get("pack").and_then(Value::as_str).ok_or_else(|| CallError::bad_args("pack is required"))?.to_string();
    let path = args.get("path").and_then(Value::as_str).ok_or_else(|| CallError::bad_args("path is required"))?.to_string();
    let (app, pid) = (c.app.clone(), c.pid().to_string());
    blocking(move || crate::packs::read(&app.state::<AppState>(), &pid, &pack, &path)).await
}

/// `openUrl`.
pub fn open(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    open_url(c.app, &c.state.limits, c.pid(), args).map(|_| Value::Null)
}

/// `commands.run`: another package's command, one its manifest names: checked here, then
/// confirmed and run by the shell (src/extensions.js afterCall).
pub fn commands_run(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let entry = format!("{}/{}", args.get("plugin").and_then(Value::as_str).unwrap_or(""), args.get("id").and_then(Value::as_str).unwrap_or(""));
    let r = perm::check_command(c.plugin, &c.state.runtime.read().unwrap().plugins, args, &c.state.limits, &c.access());
    // Asked to run: the shell still confirms it with the user when there was no click.
    c.logged("commands", "run", Some(&entry), r)
}

/// `card.add`: a card of its own package on a page (host.addCard): checked here, then placed by
/// the user (src/add-card.js).
pub fn card_add(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    perm::card_args(c.plugin, c.id, args)
}

/// `clipboard.write`.
pub fn clipboard_write(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    c.logged("clipboard", "write", None, perm::check_clipboard(c.plugin, &c.access()))?;
    let text = args.get("text").and_then(Value::as_str).ok_or_else(|| CallError::bad_args("text must be a string"))?;
    if text.len() > 100_000 {
        return Err(CallError::bad_args("text is limited to 100 000 bytes"));
    }
    crate::svc::clipboard::write_text(text).or_internal()?;
    Ok(Value::Null)
}

/// The most a widget's options may come to, as JSON, after a change the widget makes itself.
const OPTIONS_BYTES: usize = 256 * 1024;

/// `config.patch`: checks a change to the widget's own options from the widget
/// (docs/widget-architecture.md §7): only options marked `"quick": true`, and only values the
/// schema accepts. The shell then saves it to glyx.yml like Settings does, against the file's
/// current revision.
pub fn config_patch(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let patch = args.get("patch").and_then(Value::as_object).ok_or_else(|| CallError::bad_args("patch must be an object of options"))?;
    patchable(c.plugin, patch)?;
    let rt = c.state.runtime.read().unwrap();
    let saved = saved_options(&rt.config, &rt.widget_ids, c.id)
        .ok_or_else(|| CallError::bad_args("only a widget on the dashboard, a mini app, the pet or the assistant can save its options"))?;
    let mut merged = saved.as_object().cloned().unwrap_or_default();
    let mut reply = patch.clone();
    for (key, v) in patch {
        // A list op (§6.2): applied to the list as glyx.yml has it, else the option's
        // default, which goes back with it so the shell starts from the same list.
        if let Some(op) = v.as_object().filter(|o| o.keys().any(|k| k.starts_with('$'))) {
            let default = c.plugin.manifest.config.get(key).and_then(|s| s.get("default")).cloned().unwrap_or(json!([]));
            let base = merged.get(key).cloned().unwrap_or_else(|| default.clone());
            merged.insert(key.clone(), list_op(&base, op)?);
            let mut op = op.clone();
            op.insert("$default".into(), default);
            reply.insert(key.clone(), Value::Object(op));
        } else {
            merged.insert(key.clone(), v.clone());
        }
    }
    let report = crate::schema::check(&c.plugin.manifest.config, &Value::Object(merged.clone()));
    if !report.errors.is_empty() {
        return Err(CallError::bad_args(report.errors.join("; ")));
    }
    // What a widget's options come to with the change: an option with no length of its own, or
    // a list added to in a loop, grew glyx.yml (its backups, and what sync sends) without end.
    if serde_json::to_vec(&merged).map_or(usize::MAX, |b| b.len()) > OPTIONS_BYTES {
        return Err(CallError::bad_args(format!("a widget's options are limited to {} KB in all", OPTIONS_BYTES / 1024)));
    }
    // An option kept on this computer only (docs/sync.md §6.4) is saved there, not in glyx.yml:
    // the shell writes the rest.
    let data = &c.state.paths.data_root;
    let own = crate::device_options::load(data);
    let marked = crate::device_options::marked(c.plugin);
    // A widget on a page only: a mini app's and the pet's options are the file's.
    let on_page = rt.widget_ids.iter().flatten().any(|id| id == c.id);
    let here: Map<String, Value> = reply.keys().filter(|_| on_page).filter(|k| marked.contains(k) || own.get(c.id).is_some_and(|o| o.get(k.as_str()).is_some()))
        .map(|k| (k.clone(), merged.get(k).cloned().unwrap_or(Value::Null))).collect();
    if !here.is_empty() {
        drop(rt);
        crate::device_options::set(data, c.id, &here).map_err(|e| CallError::internal(format!("device-config.json was not written: {e}")))?;
        reply.retain(|k, _| !here.contains_key(k));
        crate::config::reload(c.app);
    }
    Ok(Value::Object(reply))
}

/// `notify`.
pub fn notify_call(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    perm::check_notify(c.plugin)?;
    notify(c.app, c.state, c.id, &c.inst.title, args).map(|_| Value::Null)
}

/// `log`. What a page logs stays out of the log file: it may hold what the widget shows.
pub fn log_line(c: &Call<'_>, args: &Value) -> Value {
    log::debug!(target: "plugin", "[{}] {args}", c.pid());
    Value::Null
}
