//! IPC commands used by the shell. Only the main window can call these (capabilities/main.json),
//! but for plugin_call, which a mini app's screen window also may, as its own widget (screen.rs);
//! plugin iframes reach them indirectly through the shell's postMessage bridge.

use std::time::Duration;

use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

use crate::svc::ai_usage::statusline;
use crate::error::{CallError, Code, CallResult, OrInternal};
use crate::perm;
use crate::plugins::Plugin;
use crate::state::{AppState, Instance};
use crate::svc::provided::{Answer, From as Provider, Job};
use crate::svc::source::Caller as SourceCaller;
use crate::svc::storage::{Decl, Kind, Loaded, Op, Scope, Write, Written};
use crate::svc::ai_usage::Options as AiOptions;
use crate::svc::net::{basic_auth, FetchArgs};
use crate::svc::secret;
use crate::label::Label;

mod acts;
mod call;
mod db;
mod data;
mod feeds;
mod git;
mod lock;
mod lan;
mod netinfo;
mod otp;
mod permissions;

// Async like every command that waits for the running config: a reload holds it for a moment,
// and a command on the main thread would hold every window with it.
#[tauri::command(async)]
pub fn layout_get(state: State<'_, AppState>) -> Value {
    if !cfg!(debug_assertions) {
        crate::rollback::page_up();
    }
    let rt = state.runtime.read().unwrap();
    let base = if cfg!(windows) { "http://plugin.localhost" } else { "plugin://localhost" };
    let pages: Vec<Value> = rt
        .config
        .pages
        .iter()
        .enumerate()
        .map(|(pi, page)| {
            let widgets: Vec<Value> = page
                .widgets
                .iter()
                .enumerate()
                .map(|(wi, place_cfg)| {
                    let id = &rt.widget_ids[pi][wi];
                    // Where it is on the page's grid, for every kind of card (docs/settings.md §3.2).
                    let w = place_cfg;
                    let place = json!({ "x": w.x, "y": w.y, "cols": w.cols, "rows": w.rows, "pinned": w.fixed });
                    // A widget placed again (docs/profiles.md §6.3) is the card of the widget it
                    // shows, at a place of its own; turned off here, or that one turned off, it is off.
                    let shown = w.uses.as_deref().map(|u| crate::config::owner_of(&rt.config, &rt.widget_ids, u).filter(|(op, ..)| *op != pi));
                    let twice = w.uses.is_some() && page.widgets[..wi].iter().any(|x| x.uses == w.uses);
                    let w = match shown {
                        Some(Some((_, _, owner))) if !twice => owner,
                        _ => w,
                    };
                    let mut card = if let (Some(None), _) | (Some(_), true) = (&shown, twice) {
                        let error = if twice || matches!(shown, Some(None)) && crate::config::owner_of(&rt.config, &rt.widget_ids, place_cfg.uses.as_deref().unwrap_or_default()).is_some() {
                            "This widget is on this page already"
                        } else {
                            "The widget it shows is not there"
                        };
                        // Twice on a page, it cannot have the card's id: one id is one card.
                        let id = if twice || error.contains("already") { format!("{id}~{wi}") } else { id.clone() };
                        json!({ "id": id, "plugin": "", "title": place_cfg.uses, "status": "invalid", "error": error })
                    } else if w.hidden || place_cfg.hidden {
                        let title = w.title.clone().or_else(|| rt.plugins.get(&w.plugin).map(|p| p.manifest.name.to_string()));
                        json!({ "id": id, "plugin": w.plugin, "title": title, "hidden": true })
                    } else {
                        match (rt.instances.get(id), rt.plugins.get(&w.plugin), rt.blocked.get(id)) {
                            (Some(inst), Some(p), _) => json!({
                                "id": id,
                                "plugin": w.plugin,
                                "title": inst.title,
                                "height": inst.height,
                                "fixed": inst.fixed,
                                "rows": inst.rows,
                                "x": inst.x,
                                "y": inst.y,
                                "cols": inst.cols,
                                "pinned": inst.pinned,
                                "minSize": p.manifest.size_limits(inst.variant.as_deref()).0,
                                "maxSize": p.manifest.size_limits(inst.variant.as_deref()).1,
                                "shapes": p.manifest.shapes(inst.variant.as_deref()),
                                "priority": p.manifest.size.priority.unwrap_or(2).clamp(1, 3),
                                "actions": p.manifest.shell_actions(),
                                "itemActions": p.manifest.item_actions,
                                // What a choice or toggle bound to an option or the variant shows now.
                                "actionValues": action_values(&p.manifest, inst),
                                "adaptive": p.manifest.size.adaptive,
                                "defaultSize": p.manifest.size.default.as_deref().and_then(crate::plugins::grid_size),
                                "width": inst.width,
                                "variant": inst.variant,
                                "style": w.style,
                                "stack": w.stack,
                                "src": format!("{base}/{}/{}", w.plugin, p.manifest.entry),
                                // The mini app this widget is the card of, with its screen (src/screen.js).
                                "app": p.manifest.app_card(base),
                                // It may share a summary with an assistant (manifest.share, host.share);
                                // never a card of a package that shares full texts (its app does).
                                "share": p.manifest.card_shares(false),
                                // A new version of the plugin (installed over it) starts its
                                // pages again, so none runs old code on migrated data.
                                "pluginVersion": p.manifest.version,
                                "apiVersion": p.manifest.api_version,
                                // Lets the shell keep a widget running across a reload and
                                // only tell it to re-read its options when they changed.
                                "configRev": config_rev(&inst.config, inst.refresh),
                            }),
                            (_, p, Some(b)) => json!({
                                "id": id,
                                "plugin": w.plugin,
                                "title": b.title,
                                "stack": w.stack,
                                "status": b.status,
                                "error": b.message,
                                // Its package is not installed: the shell offers it from the gallery.
                                "missing": p.is_none(),
                            }),
                            _ => json!({ "id": id, "plugin": w.plugin, "title": w.plugin, "status": "invalid", "error": "Widget unavailable" }),
                        }
                    };
                    // Blocked and hidden cards keep their place too.
                    if let (Some(o), Some(place)) = (card.as_object_mut(), place.as_object()) {
                        for (k, v) in place {
                            o.entry(k.clone()).or_insert_with(|| v.clone());
                        }
                    }
                    // One placed again has its own place, and says which page has the widget.
                    if let (Some(o), Some(Some((home, ..)))) = (card.as_object_mut(), shown) {
                        if let Some(own) = crate::state::own_place(place_cfg, page.grid).as_object() {
                            o.extend(own.clone());
                        }
                        o.insert("use".into(), json!(home));
                    }
                    card
                })
                .collect();
            json!({ "name": page.name, "profile": page.profile, "mode": page.mode, "grid": page.grid, "theme": page.theme, "sync": page.sync, "widgets": widgets })
        })
        .collect();
    json!({
        "edition": if cfg!(feature = "edition-advanced") { "advanced" } else { "minimal" },
        "theme": rt.config.theme,
        // Where the SDK is served, for the fonts of a skin (docs/themes.md §5.1).
        "sdk": format!("{base}/_sdk"),
        "window": rt.config.window,
        "pages": pages,
        // The groups of pages, and this computer's Windows name, which a profile made here
        // carries (docs/profiles.md §4.3).
        "profiles": rt.config.profiles,
        "computer": std::env::var("COMPUTERNAME").unwrap_or_default(),
        // The day's moments (docs/moments.md): the shell works out which one runs.
        "moments": rt.config.moments,
        "error": rt.error,
        "warnings": rt.warnings,
        // The tray and pills that show no widget, which the banner offers to mend.
        "labelMissing": rt.label_missing,
        "configPath": rt.config_path,
        // The widgets in the tray or a pill, in their order: one of them on another page runs in
        // a frame of its own, so its label stays right (docs/widget-data.md §5.1.4).
        "routed": routed_ids(&rt.label_routes),
        // A data folder that takes no writes: the shell offers what to do when it is missing (§5.4).
        "dataFolder": crate::settings::data::data_folder_state(&state),
        // The pet beside the dashboard (src/pet.js, docs/extension-kinds.md §4).
        "pet": slot_card(&rt, base, rt.config.pet.as_ref(), crate::config::PET_ID),
        // The assistant, in its drawer (src/assistant.js, docs/assistant.md).
        "assistant": slot_card(&rt, base, rt.config.assistant.as_ref(), crate::config::ASSISTANT_ID),
        // The skins of installed packages, listed beside the built-in ones (docs/themes.md §5).
        "skins": rt.plugins.values().flat_map(|p| p.manifest.skins()).collect::<Vec<_>>(),
        // The services, which the shell runs in hidden frames (docs/extension-kinds.md §5).
        "services": service_cards(&rt, base),
        // Each mini app's own instance, which opens its screen when no card of it is on the
        // pages (src/apps.js, docs/extension-kinds.md §3.6).
        "apps": app_cards(&rt, base),
    })
}

/// The own instance of each mini app with a card (`@app:<plugin>`, state.rs build_apps), in the
/// order of their names: as a card's config with its "app" when it runs, else why it does not
/// (no "app", so the shell does not open it).
fn app_cards(rt: &crate::state::Runtime, base: &str) -> Vec<Value> {
    let mut apps: Vec<(&String, &Plugin, Value)> = rt.plugins.iter().filter_map(|(pid, p)| Some((pid, p, p.manifest.app_card(base)?))).collect();
    apps.sort_by_key(|(pid, p, _)| (p.manifest.name.to_lowercase(), pid.to_string()));
    apps.into_iter()
        .filter_map(|(pid, p, app)| {
            let id = crate::config::app_id(pid);
            if let Some(b) = rt.blocked.get(&id) {
                return Some(json!({ "id": id, "plugin": pid, "title": b.title, "status": b.status, "error": b.message, "own": true }));
            }
            let inst = rt.instances.get(&id)?;
            Some(json!({
                "id": id,
                "plugin": pid,
                "title": inst.title,
                "app": app,
                // Its widget page, which runs its package's commands in a hidden frame with no card (src/headless.js).
                "src": format!("{base}/{pid}/{}", p.manifest.entry),
                "style": {},
                "variant": null,
                "pluginVersion": p.manifest.version,
                "apiVersion": p.manifest.api_version,
                "configRev": config_rev(&inst.config, inst.refresh),
                // What it may share with an assistant: its summary, and with `share.text` the
                // full texts the user marks (Notes), only from here (pet.js, main.js).
                "share": p.manifest.card_shares(true),
                "shareText": p.manifest.shares_text(),
                "own": true,
            }))
        })
        .collect()
}

/// What the shell needs to run each service in a hidden frame, as a card's config (src/headless.js), or why it does not run.
fn service_cards(rt: &crate::state::Runtime, base: &str) -> Vec<Value> {
    rt.config
        .services
        .iter()
        .filter(|s| !s.hidden)
        .filter_map(|s| {
            let id = crate::config::service_id(&s.plugin);
            if let Some(b) = rt.blocked.get(&id) {
                return Some(json!({ "id": id, "plugin": s.plugin, "title": b.title, "status": b.status, "error": b.message, "service": true }));
            }
            let (inst, p) = (rt.instances.get(&id)?, rt.plugins.get(&s.plugin)?);
            let entry = p.manifest.service()?.get("entry")?.as_str()?;
            Some(json!({
                "id": id,
                "plugin": s.plugin,
                "title": inst.title,
                "src": format!("{base}/{}/{entry}", s.plugin),
                "pluginVersion": p.manifest.version,
                "apiVersion": p.manifest.api_version,
                "configRev": config_rev(&inst.config, inst.refresh),
                "service": true,
            }))
        })
        .collect()
}

/// What the shell needs to run the pet or the assistant (`c`, instance `id`): its page and
/// permissions; or why it does not run.
fn slot_card(rt: &crate::state::Runtime, base: &str, c: Option<&crate::config::SlotCfg>, id: &str) -> Value {
    let Some(c) = c.filter(|c| !c.hidden) else { return Value::Null };
    if let Some(b) = rt.blocked.get(id) {
        return json!({ "id": id, "plugin": c.plugin, "title": b.title, "status": b.status, "error": b.message });
    }
    let (Some(inst), Some(p)) = (rt.instances.get(id), rt.plugins.get(&c.plugin)) else { return Value::Null };
    let found = if id == crate::config::ASSISTANT_ID { p.manifest.assistant() } else { p.manifest.pet() };
    let Some(x) = found else { return Value::Null };
    let entry = x.get("entry").and_then(Value::as_str).unwrap_or("index.html");
    json!({
        "id": id,
        "plugin": c.plugin,
        "title": x.get("name").cloned().unwrap_or_else(|| json!(p.manifest.name)),
        "src": format!("{base}/{}/{entry}", c.plugin),
        "pluginVersion": p.manifest.version,
        "apiVersion": p.manifest.api_version,
        // Tells the page to read its options again when they changed (pet.js mountPet).
        "configRev": config_rev(&inst.config, inst.refresh),
        "actions": p.manifest.shell_actions(),
        // A toggle bound to an option shows it checked or not in the pet's menu (pet.js menu).
        "actionValues": action_values(&p.manifest, inst),
        "cursor": p.manifest.permissions.cursor,
        "share": p.manifest.permissions.share,
        // The widgets the user lets it read (Settings › Assistant), when it may read any.
        "shareWith": if p.manifest.permissions.share { c.share.clone() } else { Vec::new() },
        // On the desktop unless kept inside Glyx's window (pet.js, pet_window.rs).
        "frameOnly": c.frame_only,
    })
}

/// The widgets the label routes name, each once, in the order of the routes.
pub fn routed_ids(routes: &[crate::label::Route]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for r in routes {
        if !out.contains(&r.instance) {
            out.push(r.instance.clone());
        }
    }
    out
}

/// Short fingerprint of a widget's options and refresh interval.
fn config_rev(config: &Value, refresh: Option<std::time::Duration>) -> String {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    config.to_string().hash(&mut h);
    refresh.hash(&mut h);
    format!("{:x}", h.finish())
}

/// `frame` names the page that called (the shell sets it per iframe: "card:3", "panel:4"), as a
/// card and its panel call with the same instance; it only goes back out on `glyx:state`, so a
/// page can tell its own writes from others' (docs/widget-data.md §5.3.5).
/// The main window calls for every page it runs; a mini app's screen window (`webview` another
/// one) only for its own frame, as its widget, and not for what needs the shell (screen.rs).
#[tauri::command]
pub async fn plugin_call(
    app: AppHandle,
    webview: tauri::Webview,
    state: State<'_, AppState>,
    instance_id: String,
    method: String,
    args: Value,
    frame: Option<String>,
) -> CallResult<Value> {
    let (plugin, inst) = state.resolve(&instance_id).ok_or_else(|| CallError::bad_args("unknown widget instance"))?;
    let pid = plugin.manifest.id.as_str();
    // Checked against the resolved plugin, not only the id: a widget id that moved to another
    // plugin since the window opened is not the one it was bound to. Any other label fails closed.
    if webview.label() != "main" && (!crate::screen::may_call(webview.label(), &instance_id, pid, frame.as_deref()) || crate::screen::shell_only(&method, &args)) {
        return Err(CallError::denied("a screen window calls only as its own app, and not for this"));
    }
    let method = call::Method::parse(&method).ok_or_else(|| CallError::bad_args(format!("unknown method \"{method}\"")))?;
    // A Widget lab card, or a widget previewed with draft options: its writes stay in an overlay.
    let draft = (!is_lab(&instance_id) && state.drafts.lock().unwrap().contains(&instance_id)).then(|| draft_overlay(&instance_id));
    let lab = if is_lab(&instance_id) { Some(instance_id.as_str()) } else { draft.as_deref() };
    let c = call::Call { app: &app, state: &state, plugin: &plugin, inst: &inst, id: &instance_id, frame: frame.as_deref(), lab, draft: draft.is_some() };
    call::dispatch(&c, method, args).await
}

/// The options glyx.yml holds for `id`, which `config.patch` merges onto: a widget on the
/// dashboard's, the pet's or the assistant's (`pet.config`, `assistant.config`, saved
/// by pet.js and assistant.js savePatch), or a mini
/// app's own instance's (`apps.<plugin>.config`, none yet when it saved nothing; saved by
/// settings.js saveWidget, apps.js appAt). A service has none it may change itself: the shell
/// does not save them (headless.js).
fn saved_options<'a>(cfg: &'a crate::config::Config, ids: &'a [Vec<String>], id: &str) -> Option<&'a Value> {
    static NONE_SAVED: Value = Value::Null;
    if id == crate::config::PET_ID {
        return cfg.pet.as_ref().map(|c| &c.config);
    }
    if id == crate::config::ASSISTANT_ID {
        return cfg.assistant.as_ref().map(|c| &c.config);
    }
    if let Some(plugin) = crate::config::app_of(id) {
        return Some(cfg.apps.get(plugin).map_or(&NONE_SAVED, |a| &a.config));
    }
    crate::state::widgets_with_ids(cfg, ids).find(|(w, wid)| *wid == id && w.uses.is_none()).map(|(w, _)| &w.config)
}

/// One list op of `config.patch` on `list` (docs/widget-data.md §6.2), so a widget that adds or
/// takes out one item (Bookmarks) does not write the whole list back as it read it a moment
/// before: `{ $append: item }` adds it at the end; `{ $removeAt: i, $expect: x }` takes item `i`
/// out while it still is `x` (an object: those of its fields), else CONFLICT. The shell applies
/// the same op again to glyx.yml as it saves it (main.js `patchConfig`).
pub fn list_op(list: &Value, op: &Map<String, Value>) -> CallResult<Value> {
    let mut items = match list {
        Value::Array(a) => a.clone(),
        Value::Null => Vec::new(),
        _ => return Err(CallError::bad_args("a list op needs an option that is a list")),
    };
    if let Some(k) = op.keys().find(|k| !matches!(k.as_str(), "$append" | "$removeAt" | "$expect" | "$default")) {
        return Err(CallError::bad_args(format!("\"{k}\" is not a list op (use $append, or $removeAt with $expect)")));
    }
    match (op.get("$append"), op.get("$removeAt")) {
        (Some(item), None) => items.push(item.clone()),
        (None, Some(at)) => {
            let i = at.as_u64().map(|i| i as usize).filter(|i| *i < items.len());
            let i = i.ok_or_else(|| CallError::new(Code::Conflict, "the list has no item there now"))?;
            if let Some(want) = op.get("$expect") {
                if !expected(&items[i], want) {
                    return Err(CallError::new(Code::Conflict, "the list changed: that item is not there now"));
                }
            }
            items.remove(i);
        }
        _ => return Err(CallError::bad_args("a list op is { $append: item } or { $removeAt: index, $expect: item }")),
    }
    Ok(Value::Array(items))
}

/// Whether `item` is what `$expect` says: the same fields of an object, or the same value.
fn expected(item: &Value, want: &Value) -> bool {
    match want.as_object() {
        Some(fields) => fields.iter().all(|(k, v)| item.get(k) == Some(v)),
        None => item == want,
    }
}

/// Starts Claude Code's own sign-in after the user confirms in a native dialog.
fn sign_in_claude(app: &AppHandle) -> CallResult<Value> {
    let confirmed = app
        .dialog()
        .message(
            "Glyx will open Claude Code's sign-in (claude auth login). Finish it in your browser with the account you use in Claude.\n\n\
             Afterwards Glyx reads the sign-in saved by Claude Code to show the same 5-hour and weekly usage as Claude's usage page. \
             The token stays on this computer and is only sent to api.anthropic.com. Glyx never renews it itself; Claude Code does, and the widget's Renew button asks it to.",
        )
        .title("Glyx: sign in with Claude")
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::OkCancelCustom("Sign in".into(), "Cancel".into()))
        .blocking_show();
    if !confirmed {
        return Ok(json!({ "started": false }));
    }
    crate::svc::ai_usage::claude_account::start_login().or_internal()?;
    Ok(json!({ "started": true }))
}

/// Changes Claude Code's settings only after the user confirms in a native dialog,
/// which a plugin cannot draw or click for them.
fn setup_statusline(app: &AppHandle, enable: bool, backup_dir: &std::path::Path) -> CallResult<Value> {
    let settings = statusline::settings_path().ok_or_else(|| CallError::internal("cannot locate the Claude Code settings folder"))?;
    let current = statusline::state(&settings);
    let message = if enable {
        let replace = if current == "other" {
            "\n\nYou already have a status line. Glyx will replace it and restore it if you turn this off."
        } else {
            ""
        };
        format!(
            "Glyx will set itself as Claude Code's status line so it can show your exact 5-hour and weekly quota.\n\n\
             File: {}\nA backup is saved in {}.{replace}\n\nOnly quota numbers are stored, never prompts or responses.",
            settings.display(),
            backup_dir.display()
        )
    } else {
        format!("Remove the Glyx status line from {}?", settings.display())
    };
    let ok_label = if enable { "Enable" } else { "Remove" };
    let confirmed = app
        .dialog()
        .message(message)
        .title("Glyx: Claude Code quota")
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::OkCancelCustom(ok_label.into(), "Cancel".into()))
        .blocking_show();
    if !confirmed {
        return Ok(json!({ "state": current, "changed": false }));
    }
    let result = if enable {
        let exe = std::env::current_exe().or_internal()?;
        statusline::enable(&settings, &statusline::command_for(&exe), backup_dir)
    } else {
        statusline::disable(&settings, backup_dir)
    };
    result.or_internal()?;
    Ok(json!({ "state": statusline::state(&settings), "changed": true }))
}

/// Asks, then puts Glyx's hooks into Claude Code's settings or takes them out (claude_hooks.rs).
fn setup_claude_hooks(app: &AppHandle, enable: bool) -> CallResult<Value> {
    use crate::svc::ai_usage::claude_hooks;
    let settings = statusline::settings_path().ok_or_else(|| CallError::internal("cannot locate the Claude Code settings folder"))?;
    let message = if enable {
        format!(
            "Claude Code will tell Glyx when a session starts working, asks for you, finishes or fails. Your own hooks stay as they are.\n\n\
             File: {}\n\nOnly the project folder, what happened and when are stored, never prompts, answers or commands. Sessions already open may need a restart.",
            settings.display()
        )
    } else {
        format!("Remove Glyx's hooks from {}?", settings.display())
    };
    let confirmed = app
        .dialog()
        .message(message)
        .title("Glyx: Claude Code sessions")
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::OkCancelCustom(if enable { "Turn on" } else { "Remove" }.into(), "Cancel".into()))
        .blocking_show();
    if confirmed && enable {
        let exe = std::env::current_exe().or_internal()?;
        claude_hooks::enable(&settings, &claude_hooks::command_for(&exe)).or_internal()?;
    } else if confirmed {
        claude_hooks::disable(&settings).or_internal()?;
    }
    Ok(json!({ "on": claude_hooks::command(&settings).is_some(), "changed": confirmed }))
}

/// The AI usage of `providers` (those the plugin may read) with the page's options in `args`
/// ({ tzOffsetMinutes, budget5h, budget7d }); `fresh` calls the usage APIs again now.
async fn ai_usage(state: &AppState, args: &Value, providers: Vec<String>, fresh: bool) -> CallResult<Value> {
    let budget = |k: &str| args.get(k).and_then(Value::as_f64).filter(|b| *b > 0.0);
    let opts = AiOptions {
        // JS getTimezoneOffset() is UTC minus local time, in minutes.
        tz_offset_secs: -args.get("tzOffsetMinutes").and_then(Value::as_i64).unwrap_or(0) * 60,
        budget_5h: budget("budget5h"),
        budget_7d: budget("budget7d"),
        providers,
        fresh,
    };
    let ai = state.ai.clone();
    let mut snap = tauri::async_runtime::spawn_blocking(move || ai.snapshot(&opts))
        .await
        .or_internal()?;
    snap["claudeBridge"] = json!(statusline::settings_path().map_or("off", |p| statusline::state(&p)));
    Ok(snap)
}

/// The keys' `daysSince` and `tzOffsetMinutes`: the count per local day from then (svc/keys.rs).
fn key_days(args: &Value) -> Option<(u64, i64)> {
    Some((args.get("daysSince")?.as_u64()?, args.get("tzOffsetMinutes").and_then(Value::as_i64).unwrap_or(0).clamp(-900, 900)))
}

/// The system probe, waiting for it on a blocking thread while it is still being built at start
/// (svc/system.rs LazyProbe, up to about 1.5 s): waiting on an async worker could park them all.
async fn probe(state: &AppState) -> &crate::svc::system::SystemProbe {
    if let Some(p) = state.system.ready() {
        return p;
    }
    let lazy = state.system.clone();
    let _ = tauri::async_runtime::spawn_blocking(move || {
        lazy.get();
    })
    .await;
    // Built now (or, if that thread failed, built here as before).
    state.system.get()
}

/// A reading of a source the host provides (svc/provided.rs): what `host.system()`, `host.keys()`
/// and `host.aiUsage()` give a page, with the arguments of its key. The keys are counted from
/// `since` (the page's local midnight, days back), within the 90 days they are kept.
async fn produce(state: &AppState, plugin: &Plugin, job: &Job) -> CallResult<Value> {
    let now = crate::svc::storage::now_ms();
    match job.from {
        Provider::System => {
            perm::check_system(plugin)?;
            // Waited for, and then read, outside Provided's lock, which the clock, keys and
            // AI-usage sources share (provided.rs `system`).
            let sys = probe(state).await;
            Ok(state.provided.system(&job.args, now, || sys.snapshot()))
        }
        Provider::Keys => {
            // Asked again at each reading: a feed opened before the user turned `keys` off in
            // Settings › Permissions kept being read for its page, on its period and at every
            // step of typing, and a call that named the feed as another kind got its counts.
            perm::check_keys(plugin, &crate::access::shared(&state.paths.data_root))?;
            let secs = now / 1000;
            let since = job.args.get("since").and_then(Value::as_u64).map(|s| s.clamp(secs.saturating_sub(90 * 86_400), secs));
            Ok(state.keys.snapshot_for(&plugin.manifest.id, since, key_days(&job.args)))
        }
        Provider::AiUsage => ai_usage(state, &job.args, perm::check_ai_usage(plugin)?, job.fresh).await,
        Provider::Clock => Ok(Value::Null),
    }
}

/// Reads the keys the host's clock found due (scheduler.rs) and pushes what came to their pages.
/// A reading of AI usage scans logs and may call the usage APIs, so each runs on a task of its own.
pub fn run_provided(app: &AppHandle, jobs: Vec<Job>) {
    for job in jobs {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let state = app.state::<AppState>();
            let plugin = state.runtime.read().unwrap().plugins.get(&job.id.plugin).cloned();
            let read = match &plugin {
                Some(p) => produce(&state, p, &job).await,
                None => Err(CallError::new(Code::NotInstalled, "the plugin is not installed")),
            };
            let (_, events) = state.provided.put(&state.storage, &job, read, crate::svc::storage::now_ms());
            tell_sources(&app, events);
        });
    }
}

/// The alarms whose time came (scheduler.rs): the notification of each that has a title, as the
/// widget's own (its title first, at most 5 a minute), and `glyx:alarm` for its pages. The alarm
/// of a widget no longer on the dashboard, nor in the Widget lab, is dropped.
pub fn fire_alarms(app: &AppHandle, now: u64) {
    let state = app.state::<AppState>();
    for a in state.alarms.due(now) {
        let widget = {
            let rt = state.runtime.read().unwrap();
            match rt.instances.get(&a.instance).or_else(|| rt.lab.get(&a.instance)) {
                Some(i) if i.plugin_id == a.plugin => i.title.clone(),
                _ => continue,
            }
        };
        if !a.title.is_empty() {
            if let Err(e) = notify(app, &state, &a.instance, &widget, &json!({ "title": a.title, "body": a.body })) {
                log::debug!(target: "plugin", "[{}] alarm \"{}\": {}", a.plugin, a.name, e.message);
            }
        }
        let _ = app.emit_to("main", "glyx:alarm", json!({ "plugin": a.plugin, "instance": a.instance, "name": a.name, "at": a.at }));
    }
}

/// A Widget lab instance (lab_open): its ids have a "~", which widget ids in glyx.yml cannot.
fn is_lab(instance_id: &str) -> bool {
    instance_id.starts_with("lab~")
}

/// The overlay of a widget previewed with draft options (`AppState::drafts`).
pub fn draft_overlay(instance_id: &str) -> String {
    format!("draft~{instance_id}")
}

/// Reads a stored key; a lab instance, or a widget in a draft preview, sees its own writes over
/// the plugin's store (`overlay`).
fn get(state: &AppState, plugin: &str, overlay: Option<&str>, key: &str) -> Value {
    match overlay {
        Some(o) => state.storage.lab_get(plugin, o, key),
        None => state.storage.get(plugin, key),
    }
}

/// Stores a key; a lab instance's writes, and a draft preview's, stay in memory, so a preview
/// never changes the user's data. A write to disk runs on a blocking thread (`blocking`).
async fn set(state: &AppState, plugin: &str, overlay: Option<&str>, key: &str, value: Value) -> CallResult<()> {
    match overlay {
        Some(o) => state.storage.lab_set(o, key, value),
        None => {
            let (storage, plugin, key) = (state.storage.clone(), plugin.to_string(), key.to_string());
            blocking(move || storage.set(&plugin, &key, value)).await
        }
    }
}

/// A write to the declared state `t`, on a blocking thread (`blocking`).
async fn state_write(state: &AppState, plugin: &str, lab: Option<&str>, t: &Target<'_>, w: Write, v: u32) -> CallResult<Written> {
    let (storage, plugin, lab, skey, decl) = (state.storage.clone(), plugin.to_string(), lab.map(str::to_string), t.skey.clone(), t.decl.clone());
    blocking(move || storage.state_write(&plugin, lab.as_deref(), &skey, &decl, w, v)).await
}

/// Runs `f` on a blocking thread: a storage write may sync its file to disk and measure it again,
/// a pack's folder is walked, and a slow or busy disk (an antivirus, OneDrive) must not park an
/// async worker that every other call and request needs too.
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> CallResult<T> + Send + 'static) -> CallResult<T> {
    tauri::async_runtime::spawn_blocking(f).await.or_internal()?
}

/// A storage key: the plugin's own, or one of this widget's with `scope: "widget"`. Keys that
/// start with "@" are kept for these and the cache, so a shared key never meets them.
fn scoped(args: &Value, instance_id: &str) -> CallResult<String> {
    let k = key(args)?;
    match args.get("scope").and_then(Value::as_str) {
        Some("widget") => Ok(format!("@w/{instance_id}/{k}")),
        None | Some("plugin") if !k.starts_with('@') => Ok(k.to_string()),
        None | Some("plugin") => Err(CallError::bad_args("keys starting with @ are reserved")),
        Some(s) => Err(CallError::bad_args(format!("scope must be \"widget\" or \"plugin\" (got \"{s}\")"))),
    }
}

/// A declared state as one call names it: its declaration, the key the page computed, and where
/// that is stored (`@w/<id>/<key>` for a widget's own, like scoped()).
struct Target<'a> {
    decl: &'a Decl,
    key: String,
    skey: String,
}

/// The state `args` names ({ name, key? }): declared, with a key that fits its pattern, and the
/// permission it needs.
fn target<'a>(plugin: &Plugin, decls: &'a [Decl], args: &Value, instance_id: &str) -> CallResult<Target<'a>> {
    let name = args.get("name").and_then(Value::as_str).ok_or_else(|| CallError::bad_args("name is required"))?;
    let decl = decls.iter().find(|d| d.name == name).ok_or_else(|| {
        CallError::new(Code::Undeclared, format!("state \"{name}\" is not declared in manifest.json, or its declaration has a problem (see Diagnostics)"))
    })?;
    let pattern = decl.key.as_deref().unwrap_or(&decl.name);
    let key = match args.get("key") {
        None | Some(Value::Null) => decl.fixed_key().ok_or_else(|| CallError::bad_args(format!("state \"{name}\" needs a key that fits \"{pattern}\"")))?,
        Some(Value::String(k)) => k.as_str(),
        Some(_) => return Err(CallError::bad_args("key must be a string")),
    };
    if key.is_empty() || key.len() > 128 || key.starts_with('@') {
        return Err(CallError::bad_args("a state key is 1–128 bytes and does not start with @"));
    }
    if !decl.matches(key) {
        return Err(CallError::bad_args(format!("key \"{key}\" does not fit \"{pattern}\" of state \"{name}\"")));
    }
    if decl.needs_storage() {
        perm::check_storage(plugin)?;
    }
    let skey = match decl.scope {
        Scope::Widget => format!("@w/{instance_id}/{key}"),
        Scope::Plugin => key.to_string(),
    };
    Ok(Target { decl, key: key.to_string(), skey })
}

/// The state an old `storage.*` call's key belongs to, if a declaration claims it.
fn declared<'a>(decls: &'a [Decl], args: &Value, instance_id: &str) -> CallResult<Option<Target<'a>>> {
    let k = key(args)?;
    let scope = if args.get("scope").and_then(Value::as_str) == Some("widget") { Scope::Widget } else { Scope::Plugin };
    Ok(decls.iter().find(|d| d.scope == scope && d.matches(k)).map(|decl| Target {
        decl,
        key: k.to_string(),
        skey: if scope == Scope::Widget { format!("@w/{instance_id}/{k}") } else { k.to_string() },
    }))
}

fn loaded(t: &Target, l: Loaded) -> Value {
    json!({
        "name": t.decl.name, "key": t.key, "storageKey": t.skey, "shape": t.decl.shape.as_str(), "version": t.decl.version, "fields": t.decl.fields,
        "value": l.value, "v": l.v, "rev": l.rev, "epoch": l.epoch, "held": l.held, "stamped": l.stamped,
    })
}

/// `loaded`, with the other computers' copies when each computer keeps its own of the state.
fn loaded_for(c: &call::Call<'_>, t: &Target, l: Loaded) -> Value {
    let mut out = loaded(t, l);
    if c.lab.is_none() && t.decl.scope == Scope::Plugin && crate::svc::sync::engine::class_of(t.decl) == crate::svc::sync::engine::Class::Device {
        out["devices"] = copies(c.state, c.pid(), &t.skey);
    }
    out
}

/// A state value larger than this is left out of `glyx:state`; a page that needs it reads it.
const EVENT_VALUE_BYTES: usize = 64 * 1024;

/// The options a widget may change itself (host.config.patch, and host.actions.choose of an
/// option): only those marked `"quick": true`, never a secret or one naming the hosts it reaches,
/// and never to a value naming an environment variable, which glyx.yml would then fill in for the
/// page (svc/secret.rs `has_env_ref`).
fn patchable(plugin: &Plugin, patch: &serde_json::Map<String, Value>) -> CallResult<()> {
    for (key, value) in patch {
        if secret::has_env_ref(value) {
            return Err(CallError::new(Code::PermissionDenied, format!("option \"{key}\" cannot be set to a value naming an environment variable (${{env:…}}); only the user writes those in glyx.yml")));
        }
        if plugin.manifest.config.get(key).and_then(|s| s.get("quick")) != Some(&Value::Bool(true)) {
            return Err(CallError::new(Code::PermissionDenied, format!("option \"{key}\" cannot be changed from the widget (it is not \"quick\")")));
        }
        if plugin.manifest.locked_option(key) {
            return Err(CallError::new(Code::PermissionDenied, format!("option \"{key}\" is a secret or names the hosts the widget reaches, so only Settings changes it")));
        }
    }
    Ok(())
}

/// Tells the shell a state changed, which passes it to every page of the plugin (of the widget,
/// for a widget's own), the writer's too (docs/widget-data.md §5.3.5).
/// `draft`: written in a draft preview's overlay, so only that widget's pages hear it (main.js).
fn tell_state(app: &AppHandle, plugin: &str, instance_id: &str, frame: Option<&str>, t: &Target, w: &Written, draft: bool) {
    let mut event = json!({
        "plugin": plugin, "scope": t.decl.scope.as_str(), "instance": instance_id, "frame": frame,
        "name": t.decl.name, "key": t.key, "rev": w.rev, "epoch": w.epoch, "v": w.v,
    });
    if draft {
        event["draft"] = json!(true);
    }
    if crate::files::json_len(&w.value) <= EVENT_VALUE_BYTES {
        event["value"] = w.value.clone();
    }
    let _ = app.emit_to("main", "glyx:state", event);
}

/// Tells the shell what changed of the widgets' sources (`glyx:source`, docs/widget-data.md
/// §8.4): data put (inline up to 64 KB), a failure, or a key whose load a page may claim now.
pub fn tell_sources(app: &AppHandle, events: Vec<Value>) {
    for e in events {
        let _ = app.emit_to("main", "glyx:source", e);
    }
}

/// The shell took a page away or loaded it again (docs/widget-data.md §5.1.3): what it was
/// loading goes to the pages waiting for it.
#[tauri::command]
pub fn frame_closed(app: AppHandle, state: State<'_, AppState>, frame: String) {
    state.provided.frame_closed(&state.storage, &frame, crate::svc::storage::now_ms());
    let events = state.sources.frame_closed(&frame, crate::svc::storage::now_ms());
    tell_sources(&app, events);
}

/// Whether the network is up, as the shell's window sees it (docs/widget-data.md §5.2.3).
#[tauri::command]
pub fn net_state(app: AppHandle, state: State<'_, AppState>, online: bool) {
    state.sources.set_online(online, crate::svc::storage::now_ms());
    // A pack that failed to download offline is tried again (docs/packs.md).
    if online {
        crate::packs::ensure(&app, true);
    }
}

/// Tells the pages of a plugin that the host changed its states (Settings cleared them): with no
/// frame, a page takes the new value whatever its revision (docs/widget-data.md §5.3.5). `v` is
/// the data version of the value: one older than the page's (an import, a restore, a merged row)
/// it migrates and saves before showing it (§9.4).
pub fn tell_host(app: &AppHandle, plugin: &str, decls: &[Decl], changed: &[(String, Written)]) {
    tell_from(app, plugin, decls, changed, None);
}

/// The same for what the sync took from another of the user's computers (`from`: its
/// `{ id, name }`): the page hears it as `by: "sync"`, with that computer (docs/sync.md §11.3).
pub fn tell_sync(app: &AppHandle, plugin: &str, decls: &[Decl], changed: &[(String, Written)], from: &Value) {
    tell_from(app, plugin, decls, changed, Some(from));
}

/// Who this computer is and the other computers' copies of a state each keeps its own of
/// (`"sync": "device"`, docs/sync.md §11.2): what `devices` of the page's handle is made from.
/// `{ me: { id, name }, others: [{ id, name, value, at, v }] }`.
pub(crate) fn copies(state: &AppState, plugin: &str, key: &str) -> Value {
    let (id, name) = state.sync.me().unwrap_or_else(|| (String::new(), std::env::var("COMPUTERNAME").unwrap_or_default()));
    let others: Vec<Value> = state.storage.copies_of(plugin, key).into_iter().map(|(id, c)| json!({ "id": id, "name": c.get("name"), "value": c.get("value"), "at": c.get("at"), "v": c.get("v") })).collect();
    json!({ "me": { "id": id, "name": name }, "others": others })
}

/// Another computer's copy of such a state changed: every page of the plugin showing the key
/// hears it, with all the copies as they are now.
pub fn tell_copies(app: &AppHandle, plugin: &str, decl: &Decl, key: &str, from: &Value) {
    let Some(state) = app.try_state::<AppState>() else { return };
    let _ = app.emit_to("main", "glyx:state", json!({
        "plugin": plugin, "scope": Scope::Plugin.as_str(), "instance": null, "frame": null,
        "name": decl.name, "key": key, "sync": true, "device": from, "devices": copies(&state, plugin, key),
    }));
}

/// What another computer wrote of a key waits here for a page of the plugin (a value its
/// plugin merges itself, or one at another data version): the pages showing the key hear it
/// now, and the one that can merges it, as one that opens the state later would.
pub fn tell_held(app: &AppHandle, plugin: &str, decl: &Decl, key: &str, from: &Value) {
    let Some(state) = app.try_state::<AppState>() else { return };
    let Some(held) = state.storage.state_load(plugin, None, key, decl).ok().and_then(|l| l.held) else { return };
    let _ = app.emit_to("main", "glyx:state", json!({
        "plugin": plugin, "scope": Scope::Plugin.as_str(), "instance": null, "frame": null,
        "name": decl.name, "key": key, "sync": true, "device": from, "held": held,
    }));
}

/// `device`: this computer among the user's (docs/sync.md §11.3): its name, and its id in the
/// group while it syncs (null when it does not).
pub(crate) fn device(state: &AppState) -> Value {
    match state.sync.me() {
        Some((id, name)) => json!({ "id": id, "name": name }),
        None => json!({ "id": null, "name": std::env::var("COMPUTERNAME").unwrap_or_default() }),
    }
}

fn tell_from(app: &AppHandle, plugin: &str, decls: &[Decl], changed: &[(String, Written)], from: Option<&Value>) {
    for (skey, w) in changed {
        let (instance, key, scope) = match skey.strip_prefix("@w/").and_then(|r| r.split_once('/')) {
            Some((id, k)) => (Some(id), k, Scope::Widget),
            None => (None, skey.as_str(), Scope::Plugin),
        };
        let Some(decl) = decls.iter().find(|d| d.scope == scope && d.matches(key)) else { continue };
        let _ = app.emit_to("main", "glyx:state", json!({
            "plugin": plugin, "scope": scope.as_str(), "instance": instance, "frame": null,
            "name": decl.name, "key": key, "rev": w.rev, "epoch": w.epoch, "value": w.value, "v": w.v,
            "sync": from.is_some(), "device": from,
        }));
    }
}

fn key(args: &Value) -> CallResult<&str> {
    args.get("key")
        .and_then(Value::as_str)
        .filter(|k| !k.is_empty() && k.len() <= 128)
        .ok_or_else(|| CallError::bad_args("a non-empty string key is required"))
}

fn open_url<R: Runtime>(app: &AppHandle<R>, limits: &crate::limit::Limiter, plugin: &str, args: &Value) -> CallResult<()> {
    let raw = args.get("url").and_then(Value::as_str).ok_or_else(|| CallError::bad_args("url is required"))?;
    let url = url::Url::parse(raw).map_err(|_| CallError::bad_args("invalid URL"))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(CallError::bad_args("only http and https URLs can be opened"));
    }
    // Per plugin across all its instances, so a misbehaving plugin cannot flood the browser by
    // opening more widgets; a link the user clicked has room for a quick run of them.
    let gesture = args.get("gesture").and_then(Value::as_bool).unwrap_or(false);
    perm::check_open_url_rate(limits, plugin, gesture)?;
    app.opener().open_url(url.as_str(), None::<&str>).or_internal()
}

/// At most this many notifications per widget in any minute, so a plugin cannot flood
/// the Action Center; a monitor may still report a few servers going down at once.
const NOTIFY_PER_MINUTE: usize = 5;

/// Shows a Windows notification. The title always starts with the widget's title, so a
/// plugin cannot pass itself off as Windows or another app.
fn notify<R: Runtime>(app: &AppHandle<R>, state: &AppState, instance_id: &str, widget: &str, args: &Value) -> CallResult<()> {
    // Control characters are dropped; the body may keep its line breaks.
    let clip = |k: &str, max: usize, lines: bool| -> String {
        let s = args.get(k).and_then(Value::as_str).unwrap_or("").trim();
        let mut out: String = s.chars().filter(|c| !c.is_control() || (lines && *c == '\n')).take(max).collect();
        if s.chars().count() > max {
            out.push('…');
        }
        out
    };
    let title = clip("title", 80, false);
    if title.is_empty() {
        return Err(CallError::bad_args("title is required"));
    }
    let body = clip("body", 240, true);
    if !state.limits.within(&format!("notify:{instance_id}"), NOTIFY_PER_MINUTE, Duration::from_secs(60)) {
        return Err(CallError::new(Code::RateLimited, "too many notifications"));
    }
    let title = if widget.is_empty() || title.to_lowercase().starts_with(&widget.to_lowercase()) {
        title
    } else {
        format!("{widget}: {title}")
    };
    let mut n = app.notification().builder().title(title);
    if !body.is_empty() {
        n = n.body(body);
    }
    n.show().or_internal()
}

#[tauri::command]
pub fn window_action(app: AppHandle, action: String) -> Result<String, String> {
    let w = app.get_webview_window("main").ok_or("main window missing")?;
    match action.as_str() {
        "hide" => crate::window::hide(&app),
        "minimize" => w.minimize().map_err(|e| e.to_string())?,
        // The main window up and in front: host.addCard from a mini app's window asks there (src/add-card.js).
        "show" => crate::window::show(&app),
        // A quick palette (Ctrl+Shift+G from another app) is done: back to that app, or, once it
        // opened a mini app's window, only the main window back to how it was (src/palette.js).
        "palette-back" => crate::window::palette_back(&app, true),
        "palette-hide" => crate::window::palette_back(&app, false),
        // Its command failed after its Esc: Glyx shows, to say so with the text kept.
        "palette-stay" => crate::window::palette_stay(&app),
        // The title bar's full screen button and F11: on or off, says which.
        "fullscreen" => {
            let on = !w.is_fullscreen().map_err(|e| e.to_string())?;
            w.set_fullscreen(on).map_err(|e| e.to_string())?;
            return Ok(if on { "on" } else { "off" }.to_string());
        }
        // The window's mode in the title bar's ⋯: normal -> top -> widget -> normal. Only the
        // running app changes; the shell saves the mode to glyx.yml.
        "cycle-mode" => {
            let state = app.state::<AppState>();
            let mode = {
                let mut rt = state.runtime.write().unwrap();
                let next = match rt.config.window.mode.as_str() {
                    "normal" => "top",
                    "top" => "widget",
                    _ => "normal",
                };
                rt.config.window.mode = next.to_string();
                next
            };
            crate::window::apply_mode(&app, mode);
            return Ok(mode.to_string());
        }
        // Back from Focus, which may have put the window on top and taken its backdrop away:
        // the mode it is in (normal, on top, pinned to the desktop) again, with its backdrop.
        "reapply-mode" => crate::window::apply_mode(&app, &crate::window::current_mode(&app)),
        // Once the pages handed over what they hold (settle.rs): the call is answered first.
        "quit" => crate::settle::exit(&app),
        // The scheme of the `time` preset now, "scheme:dark|light": the shell has the clock. The
        // pills take it at once; the backdrop the shell sends with "backdrop:…".
        other if other.starts_with("scheme:") => {
            if app.state::<AppState>().set_time_scheme(&other["scheme:".len()..]) {
                crate::label::sync_overlay(&app);
            }
        }
        // The mark in the skin's material (src/facet.js), for the window and the tray.
        other if other.starts_with("brand-icon:") => crate::label::set_brand_icon(&app, &other["brand-icon:".len()..])?,
        // Preview from Settings, "backdrop:<kind>:<theme preset as the skin allows it>[:<window.desktop>]";
        // nothing is saved. Pinned to the desktop with the cards alone (desktop `cards`, the
        // default), the window has none.
        other if other.starts_with("backdrop:") => {
            let mut parts = other.split(':').skip(1);
            let (kind, preset) = (parts.next().unwrap_or("auto"), parts.next().unwrap_or("dark"));
            if !crate::config::BACKDROPS.contains(&kind) {
                return Err(format!("unknown backdrop {kind}"));
            }
            let bare = crate::window::current_mode(&app) == "widget" && parts.next() != Some("window");
            crate::window::apply_backdrop(&w, if bare { "none" } else { kind }, preset);
        }
        other => return Err(format!("unknown action {other}")),
    }
    Ok(String::new())
}

/// Current values of the actions bound to an option (`config`) or to the variant.
fn action_values(m: &crate::plugins::Manifest, inst: &Instance) -> Value {
    let mut out = serde_json::Map::new();
    for (id, a) in &m.actions {
        // An action bound to a locked option (a secret, or one naming hosts) is unbound
        // (shell_actions), so it shows no value either.
        if let Some(key) = a.get("config").and_then(Value::as_str).filter(|k| !m.locked_option(k)) {
            out.insert(id.clone(), inst.config.get(key).cloned().unwrap_or(Value::Null));
        } else if a.get("variant") == Some(&Value::Bool(true)) {
            out.insert(id.clone(), inst.variant.clone().map(Value::String).unwrap_or(Value::Null));
        }
    }
    Value::Object(out)
}

/// Copy in a widget's item menu (src/item-menu.js): the user picked it, so no permission is asked.
#[tauri::command]
pub fn clipboard_write(text: String) -> CallResult<()> {
    if text.len() > 100_000 {
        return Err(CallError::bad_args("text is limited to 100 000 bytes"));
    }
    crate::svc::clipboard::write_text(&text).or_internal()
}

/// Plugins the Widget lab can show (docs/widget-architecture.md §13.5a), by name.
#[tauri::command]
pub fn lab_plugins(state: State<'_, AppState>) -> Value {
    let rt = state.runtime.read().unwrap();
    // Its version too: the lab loads its cards again when a new one is installed.
    let mut list: Vec<Value> = rt.plugins.values().map(|p| json!({ "id": p.manifest.id, "name": p.manifest.name, "version": p.manifest.version })).collect();
    list.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
    Value::Array(list)
}

/// The dashboard's widget `instance` raised an alert (host.setPresence): its pills blink once.
/// The shell sends it as the alert starts or gets worse, not on every refresh.
#[tauri::command]
pub fn pill_alert(app: tauri::AppHandle, instance: String, level: crate::label::Level) {
    app.state::<AppState>().label.alert(&app, &instance, level);
}

/// Makes the Widget lab's instance of a plugin (`lab~<plugin>`) and returns what the lab needs
/// to show it. Its options are `config` when given (a preset, previewed in Add widget; then the
/// instance is `lab~<plugin>~<hash of config>`, so previews of other presets keep theirs), else
/// those of `widget` (the widget settings' size previews), else of the first widget of the
/// plugin on the dashboard, so it shows the user's own data; else the plugin's defaults, else
/// its first template's.
#[tauri::command(async)]
pub fn lab_open(state: State<'_, AppState>, plugin: String, widget: Option<String>, config: Option<Value>) -> CallResult<Value> {
    let mut rt = state.runtime.write().unwrap();
    let p = rt.plugins.get(&plugin).cloned().ok_or_else(|| CallError::bad_args("plugin is not installed"))?;
    let m = &p.manifest;
    let default_refresh = || m.refresh.as_ref().and_then(|r| crate::config::parse_duration(&r.default));
    let given = config.filter(Value::is_object);
    let own = widget.and_then(|id| rt.instances.get(&id)).filter(|i| i.plugin_id == plugin);
    let from = own.or_else(|| rt.instances.iter().find(|(id, i)| i.plugin_id == plugin && crate::config::app_of(id).is_none()).map(|(_, i)| i)).map(|i| (i.config.clone(), i.refresh));
    let (config, refresh, missing) = match (&given, from) {
        (Some(user), _) => (p.resolve_config(user), default_refresh(), crate::schema::check(&m.config, user).missing),
        (None, Some((config, refresh))) => (config, refresh, Vec::new()),
        (None, None) => {
            let mut user = Value::Object(Default::default());
            if !crate::schema::check(&m.config, &user).missing.is_empty() {
                if let Some(c) = m.presets.first().and_then(|t| t.get("config")) {
                    user = c.clone();
                }
            }
            let missing = crate::schema::check(&m.config, &user).missing;
            (p.resolve_config(&user), default_refresh(), missing)
        }
    };
    let id = match &given {
        Some(user) => {
            use std::hash::{Hash, Hasher};
            let mut h = std::collections::hash_map::DefaultHasher::new();
            user.to_string().hash(&mut h);
            format!("lab~{plugin}~{:x}", h.finish())
        }
        None => format!("lab~{plugin}"),
    };
    let base = if cfg!(windows) { "http://plugin.localhost" } else { "plugin://localhost" };
    // Each opening starts from the user's data, not from what an earlier preview wrote.
    state.storage.lab_clear(&id);
    state.sources.lab_clear(&id);
    rt.lab.insert(id.clone(), Instance {
        plugin_id: plugin.clone(),
        title: m.name.to_string(),
        config,
        refresh,
        own_refresh: false,
        height: m.size.default_height.unwrap_or(200),
        fixed: true,
        rows: None,
        x: None,
        y: None,
        cols: None,
        pinned: false,
        width: None,
        variant: m.variants.keys().next().cloned(),
    });
    Ok(json!({ "id": id, "src": format!("{base}/{plugin}/{}", m.entry), "manifest": m, "missing": missing }))
}

/// The Widget lab's Data tab (docs/widget-data.md §11.3): the sources of lab instance `id` (what
/// its cards use, from svc/source.rs), after acting on them when asked: `offline` has its claims
/// skip as if the network were down, `age` (ms, at most 30 days) makes its data that much older.
/// Only an instance the lab opened, and never the user's entries: what it changes stays in the
/// lab's memory.
#[tauri::command(async)]
pub fn lab_sources(state: State<'_, AppState>, id: String, offline: Option<bool>, age: Option<u64>) -> CallResult<Value> {
    if !is_lab(&id) || !state.runtime.read().unwrap().lab.contains_key(&id) {
        return Err(CallError::bad_args("not a Widget lab instance"));
    }
    if offline.is_some() || age.is_some() {
        state.sources.lab_act(&state.storage, &id, offline, age.map(|a| a.min(30 * 86_400_000)));
    }
    Ok(state.sources.lab_info(&state.storage, &id, crate::svc::storage::now_ms()))
}

/// The manifest's refresh in ms (at least its `min`), the period of a widget's second source.
fn manifest_refresh(m: &crate::plugins::Manifest) -> Option<u64> {
    let r = m.refresh.as_ref()?;
    let d = crate::config::parse_duration(&r.default).filter(|d| !d.is_zero())?;
    let min = r.min.as_deref().and_then(crate::config::parse_duration);
    Some(min.map_or(d, |m| d.max(m)).as_millis() as u64)
}

#[tauri::command(async)]
pub fn config_open(app: AppHandle) {
    crate::window::open_config_file(&app);
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn storage_scopes() {
        assert_eq!(scoped(&json!({ "key": "seen" }), "rss-1").unwrap(), "seen");
        assert_eq!(scoped(&json!({ "key": "seen", "scope": "widget" }), "rss-1").unwrap(), "@w/rss-1/seen");
        assert!(scoped(&json!({ "key": "@cache/rss-1/x" }), "rss-1").is_err());
        assert!(scoped(&json!({ "key": "seen", "scope": "page" }), "rss-1").is_err());
    }

    fn plugin(storage: bool) -> Plugin {
        let manifest = serde_json::from_value(json!({
            "id": "glyx.words", "name": "Words", "version": "1", "apiVersion": 2, "permissions": { "storage": storage },
            "state": {
                "known": { "scope": "plugin", "kind": "user", "shape": "set", "key": "known:*" },
                "hidden": { "scope": "plugin", "kind": "state", "shape": "map" },
                "at": { "scope": "widget", "kind": "state", "key": "at:*" },
                "view": { "scope": "widget", "kind": "cache" },
                "broken": { "scope": "plugin" }
            }
        }))
        .unwrap();
        Plugin::new(manifest, Default::default())
    }

    #[test]
    fn config_patch_merges_onto_the_pets_options_too() {
        let cfg = crate::config::parse(
            r#"
pages: [{ name: A, widgets: [{ plugin: glyx.todo, config: { list: work } }] }]
pet: { plugin: glyx.assistant, config: { model: small } }
services: [{ plugin: cleon.uptime, config: { every: 5 } }]
"#,
        )
        .unwrap();
        let ids = crate::state::assign_ids(&cfg);
        let widget = ids[0][0].clone();
        assert_eq!(saved_options(&cfg, &ids, &widget), Some(&json!({ "list": "work" })));
        assert_eq!(saved_options(&cfg, &ids, crate::config::PET_ID), Some(&json!({ "model": "small" })));
        // The shell saves no service's own edits, so the host does not check one.
        assert_eq!(saved_options(&cfg, &ids, &crate::config::service_id("cleon.uptime")), None);
        assert_eq!(saved_options(&cfg, &ids, "nope"), None);
        // An app opened with no card: none until it saves some, then those of `apps:`.
        assert_eq!(saved_options(&cfg, &ids, &crate::config::app_id("glyx.todo")), Some(&Value::Null));
        let apps = crate::config::parse("apps:
  glyx.calendar:
    config: { firstDay: sunday }
").unwrap();
        assert_eq!(saved_options(&apps, &[], &crate::config::app_id("glyx.calendar")), Some(&json!({ "firstDay": "sunday" })));
    }

    /// layout_get's "apps": each mini app's own instance, sorted by name, with its screen when it
    /// runs and why not when it does not.
    #[test]
    fn apps_open_without_a_card() {
        let mut plugins = std::collections::HashMap::new();
        crate::plugins::discover(&std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../plugins"), true, &mut plugins, &mut Vec::new());
        let (instances, _) = crate::state::build_apps(&Default::default(), &plugins, &|_, _, _| None);
        let mut rt = crate::state::Runtime { plugins, instances, ..Default::default() };
        let apps = app_cards(&rt, "http://plugin.localhost");
        let notes = apps.iter().find(|a| a["plugin"] == "glyx.notes").unwrap();
        assert_eq!(notes["id"], "@app:glyx.notes");
        assert!(notes["app"]["src"].as_str().unwrap().ends_with("/glyx.notes/index.html"));
        assert!(notes["app"]["surfaces"].as_array().unwrap().iter().any(|s| s == "window"));
        // Its widget page too, so a command of Notes runs with no card (src/headless.js).
        assert_eq!(notes["src"], format!("http://plugin.localhost/glyx.notes/{}", rt.plugins["glyx.notes"].manifest.entry));
        // It shares the notes the user marks, in full (a Notes card on a page shares nothing).
        assert_eq!((&notes["share"], &notes["shareText"]), (&json!(true), &json!(true)));
        assert!(!rt.plugins["glyx.notes"].manifest.card_shares(false));
        let network = apps.iter().find(|a| a["plugin"] == "glyx.network").unwrap();
        assert_eq!((&network["share"], &network["shareText"]), (&json!(false), &json!(false)));
        // A summary only: its own instance shares its glance (share.js fromFrame), no texts.
        let calendar = apps.iter().find(|a| a["plugin"] == "glyx.calendar").unwrap();
        assert_eq!((&calendar["share"], &calendar["shareText"]), (&json!(true), &json!(false)));
        assert!(!apps.iter().any(|a| a["plugin"] == "glyx.clock"));
        let names: Vec<String> = apps.iter().map(|a| a["title"].as_str().unwrap().to_lowercase()).collect();
        let mut sorted = names.clone();
        sorted.sort();
        assert_eq!(names, sorted);
        // Blocked: why, and no "app", so the shell does not open it.
        rt.instances.remove("@app:glyx.notes");
        rt.blocked.insert("@app:glyx.notes".into(), crate::state::Blocked { title: "Notes".into(), status: "setup", message: "Needs setup".into() });
        let apps = app_cards(&rt, "");
        let notes = apps.iter().find(|a| a["plugin"] == "glyx.notes").unwrap();
        assert_eq!((&notes["error"], &notes["status"], &notes["app"]), (&json!("Needs setup"), &json!("setup"), &Value::Null));
        assert_eq!(notes["src"], Value::Null, "a blocked own instance gets no frame");
        assert_eq!(rt.issues_blocked().len(), 0, "an app's own instance warns nothing in Diagnostics");
    }

    #[test]
    fn options_a_widget_may_change() {
        let manifest: crate::plugins::Manifest = serde_json::from_value(json!({
            "id": "glyx.tv", "name": "TV", "version": "1", "apiVersion": 2,
            "config": {
                "scanlines": { "type": "boolean", "quick": true },
                "startMuted": { "type": "boolean" },
                "apiKey": { "type": "secret", "quick": true }
            }
        }))
        .unwrap();
        let plugin = Plugin::new(manifest, Default::default());
        let code = |patch: Value| patchable(&plugin, patch.as_object().unwrap()).err().map(|e| e.code.as_str());
        assert_eq!(code(json!({ "scanlines": false })), None);
        // Not quick (a toggle in the title row bound to it does not change that: host.actions.choose
        // of an option comes here too), a secret, or not an option at all.
        assert_eq!(code(json!({ "startMuted": true })), Some("PERMISSION_DENIED"));
        assert_eq!(code(json!({ "apiKey": "x" })), Some("PERMISSION_DENIED"));
        assert_eq!(code(json!({ "nope": 1 })), Some("PERMISSION_DENIED"));
        assert_eq!(code(json!({ "scanlines": true, "startMuted": true })), Some("PERMISSION_DENIED"));
    }

    #[test]
    fn a_widget_cannot_write_an_environment_reference() {
        let manifest: crate::plugins::Manifest = serde_json::from_value(json!({
            "id": "acme.note", "name": "Note", "version": "1", "apiVersion": 2,
            "config": { "note": { "type": "string", "quick": true }, "links": { "type": "list", "quick": true, "item": { "url": { "type": "string" } } } }
        }))
        .unwrap();
        let plugin = Plugin::new(manifest, Default::default());
        let code = |patch: Value| patchable(&plugin, patch.as_object().unwrap()).err().map(|e| e.code.as_str());
        assert_eq!(code(json!({ "note": "hello" })), None);
        // glyx.yml would fill these in from Glyx's environment, and the page would read the token.
        assert_eq!(code(json!({ "note": "${env:GITHUB_TOKEN}" })), Some("PERMISSION_DENIED"));
        assert_eq!(code(json!({ "links": [{ "url": "${env:AWS_SECRET_ACCESS_KEY}" }] })), Some("PERMISSION_DENIED"));
        assert_eq!(code(json!({ "links": { "$append": { "url": "${env:HOME}" } } })), Some("PERMISSION_DENIED"));
    }

    #[test]
    fn config_list_ops() {
        let links = json!([{ "url": "a" }, { "url": "b" }]);
        let op = |v: Value| v.as_object().unwrap().clone();
        assert_eq!(list_op(&links, &op(json!({ "$append": { "url": "c" } }))).unwrap(), json!([{ "url": "a" }, { "url": "b" }, { "url": "c" }]));
        assert_eq!(list_op(&links, &op(json!({ "$removeAt": 1, "$expect": { "url": "b" } }))).unwrap(), json!([{ "url": "a" }]));
        assert_eq!(list_op(&Value::Null, &op(json!({ "$append": 1 }))).unwrap(), json!([1]));
        // The list changed since the page read it: nothing is taken out.
        assert_eq!(list_op(&links, &op(json!({ "$removeAt": 0, "$expect": { "url": "b" } }))).unwrap_err().code, "CONFLICT");
        assert_eq!(list_op(&links, &op(json!({ "$removeAt": 5 }))).unwrap_err().code, "CONFLICT");
        assert_eq!(list_op(&links, &op(json!({ "$insert": 1 }))).unwrap_err().code, "BAD_ARGS");
        assert_eq!(list_op(&json!("x"), &op(json!({ "$append": 1 }))).unwrap_err().code, "BAD_ARGS");
    }

    #[test]
    fn state_targets() {
        let p = plugin(true);
        let decls = p.manifest.states().0;
        let t = |args: Value| target(&p, &decls, &args, "words-1").map(|t| (t.decl.name.clone(), t.key, t.skey));
        assert_eq!(t(json!({ "name": "known", "key": "known:en" })).unwrap(), ("known".into(), "known:en".into(), "known:en".into()));
        assert_eq!(t(json!({ "name": "hidden" })).unwrap(), ("hidden".into(), "hidden".into(), "hidden".into()));
        assert_eq!(t(json!({ "name": "at", "key": "at:en/a1" })).unwrap(), ("at".into(), "at:en/a1".into(), "@w/words-1/at:en/a1".into()));
        let code = |args: Value| t(args).unwrap_err().code.as_str();
        // Not declared, or left out for a problem in its declaration.
        assert_eq!(code(json!({ "name": "nope" })), "UNDECLARED");
        assert_eq!(code(json!({ "name": "broken" })), "UNDECLARED");
        // Keys must fit the pattern, be the plugin's own and not too long.
        assert_eq!(code(json!({ "name": "known" })), "BAD_ARGS");
        assert_eq!(code(json!({ "name": "known", "key": "learning:en" })), "BAD_ARGS");
        assert_eq!(code(json!({ "name": "hidden", "key": "hidden2" })), "BAD_ARGS");
        assert_eq!(code(json!({ "name": "at", "key": "@meta" })), "BAD_ARGS");
        assert_eq!(code(json!({ "name": "known", "key": format!("known:{}", "x".repeat(130)) })), "BAD_ARGS");
        assert_eq!(code(json!({ "name": "known", "key": 5 })), "BAD_ARGS");
        assert_eq!(code(json!({ "key": "known:en" })), "BAD_ARGS");
        // A widget's own cache needs no permission; the plugin then declares nothing else.
        let p = plugin(false);
        let decls = p.manifest.states().0;
        assert_eq!(decls.iter().map(|d| d.name.as_str()).collect::<Vec<_>>(), ["view"]);
        assert!(target(&p, &decls, &json!({ "name": "view" }), "words-1").is_ok());
        // A declaration the manifest check let through still needs the permission when called.
        let mut known = plugin(true).manifest.states().0.remove(0);
        known.kind = crate::svc::storage::Kind::State;
        assert!(target(&p, &[known], &json!({ "name": "known", "key": "known:en" }), "words-1").is_err_and(|e| e.code == "PERMISSION_DENIED"));
    }

    #[test]
    fn old_storage_keys_of_a_state() {
        let decls = plugin(true).manifest.states().0;
        let d = |args: Value| declared(&decls, &args, "words-1").unwrap().map(|t| (t.decl.name.clone(), t.skey));
        assert_eq!(d(json!({ "key": "known:en" })), Some(("known".into(), "known:en".into())));
        assert_eq!(d(json!({ "key": "at:en", "scope": "widget" })), Some(("at".into(), "@w/words-1/at:en".into())));
        // A widget's key never takes a shared state's way, nor the other way round.
        assert_eq!(d(json!({ "key": "at:en" })), None);
        assert_eq!(d(json!({ "key": "hidden", "scope": "widget" })), None);
        assert_eq!(d(json!({ "key": "todo:x" })), None);
    }
}
