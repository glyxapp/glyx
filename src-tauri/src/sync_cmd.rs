//! What Settings › Sync asks of the sync service (svc/sync, docs/sync.md §10). Every command
//! may wait for the server, so each runs on a blocking thread, never the window's.

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use crate::error::{CallError, CallResult, OrInternal};
use crate::state::AppState;
use crate::svc::sync::client::Login;
use crate::svc::sync::service::Service;

/// glyx.yml as the sync engine reads it and replaces it (svc/sync/engine.rs `Dashboard`).
pub struct AppDashboard(pub AppHandle);

impl crate::svc::sync::engine::Dashboard for AppDashboard {
    fn parts(&self) -> Option<crate::svc::sync::board::Parts> {
        crate::settings::backups::board_parts(&self.0)
    }

    fn apply(&self, puts: &std::collections::BTreeMap<String, Value>, gone: &[String], by: &str, drop_comments: bool) -> Result<(), crate::svc::sync::board::Refused> {
        log::info!("sync: a change to the dashboard from computer {by} (glyx.yml backed up first)");
        crate::settings::backups::board_apply(&self.0, puts, gone, drop_comments)
    }

    fn claim(&self, name: &str, drop_comments: bool) -> Result<(), crate::svc::sync::board::Refused> {
        crate::settings::backups::board_claim(&self.0, name, drop_comments)
    }
}

/// Runs `f` on the service, off the window's thread.
async fn on<T: Send + 'static>(app: AppHandle, f: impl FnOnce(&Service) -> Result<T, String> + Send + 'static) -> CallResult<T> {
    tauri::async_runtime::spawn_blocking(move || f(&app.state::<AppState>().sync)).await.or_internal()?.map_err(refused)
}

/// The service's refusal as the page gets it. The sync server asking for the second step's code
/// is PERMISSION_DENIED: Settings shows the field for it (sync-account.js); anything else is said
/// as it is.
fn refused(e: String) -> CallError {
    if crate::svc::sync::client::needs_code(&e) {
        return CallError::denied(e);
    }
    CallError::bad_args(e)
}

/// The person at this computer says it is them, with Windows Hello, before what changes another
/// computer's place in the group (docs/sync.md §5.6): a PIN, a finger, a face, by a key of
/// Windows' own that signs a word only once they did. On a PC with no Windows Hello set up, the
/// dialog Settings showed first is all. A debug build run by a test may skip it
/// (`GLYX_SYNC_NO_HELLO`).
fn here_in_person(what: &str) -> CallResult<()> {
    use crate::svc::lock::hello::{Hello, Presence};
    if cfg!(debug_assertions) && std::env::var_os("GLYX_SYNC_NO_HELLO").is_some() {
        return Ok(());
    }
    let hello = Hello::new();
    if !hello.available() {
        return Ok(());
    }
    hello
        .sign(&crate::svc::secret::hello_name("@sync"), format!("glyx sync: {what}").as_bytes(), true)
        .map(|_| ())
        .map_err(|why| CallError::new(crate::error::Code::PermissionDenied, format!("Windows Hello did not confirm it: {why}.")))
}

/// This computer's name as the others will see it, unless the user gives one.
fn name_or_host(name: Option<String>) -> String {
    name.map(|n| n.trim().to_string()).filter(|n| !n.is_empty()).or_else(|| std::env::var("COMPUTERNAME").ok()).unwrap_or_else(|| "This computer".into())
}

/// Whether it syncs, with what, how the last round went. Never waits for the network.
#[tauri::command(async)]
pub fn sync_status(state: tauri::State<'_, AppState>) -> Value {
    let mut status = state.sync.status();
    status["host"] = serde_json::json!(name_or_host(None));
    status
}

/// Starts syncing: a group on `server`, this computer its first member. With `login` and
/// `password`, under that account (`signup`: it is made first). Returns the recovery key.
/// With `folder` instead: a group kept in that folder, with no server; returns the group's code.
/// `second`: the second step's code, when the server asked for one (an account that has it on).
/// `here`: what stays on this computer alone, from the start ([plugin, collection or null]).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn sync_start(app: AppHandle, server: Option<String>, folder: Option<String>, name: Option<String>, login: Option<String>, password: Option<String>, signup: Option<bool>, second: Option<String>, place: Option<Value>, here: Option<Vec<(String, Option<String>)>>) -> CallResult<String> {
    on(app, move |s| s.start_keeping(here.unwrap_or_default(), |s| {
        if place.is_some() || folder.as_ref().is_some_and(|f| !f.trim().is_empty()) {
            return s.start_folder(folder.as_deref().unwrap_or(""), &name_or_host(name), place.as_ref());
        }
        let server = server.unwrap_or_default();
        let account = match (&login, &password) {
            (Some(l), Some(p)) if !l.trim().is_empty() => Some(Login { login: l, password: p, new: signup.unwrap_or(false), code: second.as_deref() }),
            _ => None,
        };
        s.start(&server, &name_or_host(name), account)
    }))
    .await
}

/// Joins a group: `how` "invite" (code), "recovery" (code) or "login" (code is the login).
/// With `folder` instead of `server`: the group kept in that folder, by its code ("recovery")
/// or an invite. `second`: the second step's code, when the server asked for one ("login").
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn sync_join(app: AppHandle, server: Option<String>, folder: Option<String>, name: Option<String>, how: String, code: String, password: Option<String>, second: Option<String>, place: Option<Value>) -> CallResult<()> {
    on(app, move |s| match folder.filter(|f| !f.trim().is_empty()).or_else(|| place.as_ref().map(|_| String::new())) {
        Some(folder) => s.join_folder(&folder, &name_or_host(name), &how, &code, place.as_ref()),
        None => s.join(&server.unwrap_or_default(), &name_or_host(name), &how, &code, password.as_deref().unwrap_or(""), second.as_deref()),
    })
    .await
}

#[tauri::command]
pub async fn sync_leave(app: AppHandle) -> CallResult<()> {
    on(app, |s| {
        s.leave();
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn sync_pause(app: AppHandle, paused: bool) -> CallResult<()> {
    on(app, move |s| {
        s.pause(paused);
        Ok(())
    })
    .await
}

/// The group's computers, its waiting invites and how full it is.
#[tauri::command]
pub async fn sync_devices(app: AppHandle) -> CallResult<Value> {
    on(app, |s| s.devices()).await
}

#[tauri::command]
pub async fn sync_device_rename(app: AppHandle, device: String, name: String) -> CallResult<()> {
    on(app, move |s| s.device_rename(&device, &name)).await
}

#[tauri::command]
pub async fn sync_device_remove(app: AppHandle, device: String, erase: Option<bool>) -> CallResult<()> {
    tauri::async_runtime::spawn_blocking(|| here_in_person("remove a computer")).await.or_internal()??;
    on(app, move |s| s.device_remove(&device, erase.unwrap_or(false))).await
}

/// A new code for this folder's group (the old one got out); shown once.
#[tauri::command]
pub async fn sync_new_code(app: AppHandle) -> CallResult<String> {
    tauri::async_runtime::spawn_blocking(|| here_in_person("a new group's code")).await.or_internal()??;
    on(app, move |s| s.new_code()).await
}

/// An invite code good for `days` (7 when not said), and when it runs out.
#[tauri::command]
pub async fn sync_invite(app: AppHandle, days: Option<u64>) -> CallResult<Value> {
    on(app, move |s| s.invite(days.unwrap_or(7))).await
}

#[tauri::command]
pub async fn sync_invite_cancel(app: AppHandle, id: String) -> CallResult<()> {
    on(app, move |s| s.invite_cancel(&id)).await
}

/// Puts a group made without an account under one; needs the recovery key.
#[tauri::command]
pub async fn sync_attach(app: AppHandle, recovery: String, login: String, password: String, signup: Option<bool>, second: Option<String>) -> CallResult<()> {
    on(app, move |s| s.attach(&recovery, Login { login: &login, password: &password, new: signup.unwrap_or(false), code: second.as_deref() })).await
}

/// The plugins that keep data, what of it is shared, and whether this computer takes part.
#[tauri::command]
pub async fn sync_plugins(app: AppHandle) -> CallResult<Vec<Value>> {
    on(app, |s| Ok(s.plugins())).await
}

#[tauri::command]
pub async fn sync_plugin(app: AppHandle, plugin: String, synced: bool) -> CallResult<()> {
    on(app, move |s| {
        s.plugin_set(&plugin, synced);
        Ok(())
    })
    .await
}

/// A change to the dashboard that waits because it would drop the comments of glyx.yml: put it
/// in (`apply`), or keep this computer's.
#[tauri::command]
pub async fn sync_board(app: AppHandle, apply: bool) -> CallResult<()> {
    on(app, move |s| {
        s.board_say(apply);
        Ok(())
    })
    .await
}

/// A part of the dashboard another computer's change replaced: keep theirs, or put this
/// computer's back (`back`).
#[tauri::command]
pub async fn sync_board_back(app: AppHandle, key: String, back: bool) -> CallResult<()> {
    on(app, move |s| s.board_back(&key, back)).await
}

/// A new password for the account: by the one it has (`old`), or forgotten, by the recovery key.
#[tauri::command]
pub async fn sync_password(app: AppHandle, old: Option<String>, recovery: Option<String>, password: String, second: Option<String>) -> CallResult<()> {
    let given = |v: Option<String>| v.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let (old, recovery, second) = (old.filter(|o| !o.is_empty()), given(recovery), given(second));
    on(app, move |s| s.password(old.as_deref(), recovery.as_deref(), &password, second.as_deref())).await
}

/// The values that lost to a later one when two computers changed the same thing (docs/sync.md
/// §7.4), kept thirty days: `{ plugin, key, label, at, mine, text }`, `text` the start of it.
#[tauri::command]
pub async fn sync_lost(app: AppHandle) -> CallResult<Vec<Value>> {
    let listed = tauri::async_runtime::spawn_blocking(move || {
        let storage = app.state::<AppState>().storage.clone();
        let mut out = Vec::new();
        for plugin in storage.plugins() {
            let lost = storage.lost_list(&plugin);
            if lost.is_empty() {
                continue;
            }
            let decls = storage.decls(&plugin);
            for (key, kept) in lost {
                let label = decls.iter().find(|d| d.scope == crate::svc::storage::Scope::Plugin && d.matches(&key)).and_then(|d| d.label.clone());
                let text = match kept.get("value") {
                    Some(Value::String(s)) => s.clone(),
                    Some(v) => v.to_string(),
                    None => String::new(),
                };
                let text: String = text.chars().take(200).collect();
                out.push(json!({ "plugin": plugin, "key": key, "label": label, "at": kept.get("at"), "mine": kept.get("mine"), "text": text }));
            }
        }
        out
    });
    listed.await.or_internal()
}

/// The user's word on one of them: `restore` puts it back (what stands takes its place among
/// the kept, so it can be taken back), else it is forgotten.
#[tauri::command]
pub async fn sync_lost_decide(app: AppHandle, plugin: String, key: String, restore: bool) -> CallResult<()> {
    let done = tauri::async_runtime::spawn_blocking(move || -> CallResult<()> {
        let storage = app.state::<AppState>().storage.clone();
        if !restore {
            storage.lost_put(&plugin, &key, None, None);
            return Ok(());
        }
        let decls = storage.decls(&plugin);
        let decl = decls.iter().find(|d| d.scope == crate::svc::storage::Scope::Plugin && d.kind != crate::svc::storage::Kind::Cache && d.matches(&key));
        let decl = decl.ok_or_else(|| CallError::bad_args("no state of the plugin keeps this any more"))?;
        let written = storage.lost_restore(&plugin, &key, decl, crate::svc::storage::now_ms())?.ok_or_else(|| CallError::bad_args("nothing is kept of it"))?;
        crate::bridge::tell_host(&app, &plugin, &decls, &[(key.clone(), written)]);
        Ok(())
    });
    done.await.or_internal()?
}

/// What the sync did, the latest first (`{ t, what, plugin, key, by }`), and the file of it.
#[tauri::command]
pub async fn sync_log(app: AppHandle) -> CallResult<Value> {
    on(app, |s| Ok(s.log())).await
}

/// The user said whether this computer takes the place of the one it looks like (`replaces` of
/// the status, docs/sync.md §5.7): with `take`, after Windows Hello.
#[tauri::command]
pub async fn sync_replace(app: AppHandle, take: bool) -> CallResult<()> {
    if take {
        tauri::async_runtime::spawn_blocking(|| here_in_person("take another computer's place")).await.or_internal()??;
    }
    on(app, move |s| s.replace(take)).await
}

/// The user saw that a computer came into the group.
#[tauri::command]
pub async fn sync_joined_seen(app: AppHandle, id: String) -> CallResult<()> {
    on(app, move |s| {
        s.joined_seen(&id);
        Ok(())
    })
    .await
}

/// The other computers whose own copies this one keeps (`"sync": "device"`).
#[tauri::command]
pub async fn sync_copies(app: AppHandle) -> CallResult<Vec<Value>> {
    on(app, |s| Ok(s.copies())).await
}

/// Lets go of a computer's own copies on every computer; `adopt`: this computer takes them
/// over and that one is removed (this is that computer, installed anew). How many keys.
#[tauri::command]
pub async fn sync_forget(app: AppHandle, device: String, adopt: bool) -> CallResult<usize> {
    tauri::async_runtime::spawn_blocking(|| here_in_person("let go of another computer's data")).await.or_internal()??;
    on(app, move |s| s.forget(&device, adopt)).await
}

/// The keys this computer syncs, by plugin.
#[tauri::command]
pub async fn sync_keys(app: AppHandle) -> CallResult<Value> {
    on(app, |s| Ok(s.keys())).await
}

/// The earlier versions the server keeps of a key, the latest first.
#[tauri::command]
pub async fn sync_versions(app: AppHandle, plugin: String, key: String) -> CallResult<Vec<Value>> {
    on(app, move |s| s.versions(&plugin, &key)).await
}

/// What the key held at one of them: `{ text, count, gone }`.
#[tauri::command]
pub async fn sync_version(app: AppHandle, plugin: String, key: String, seq: u64) -> CallResult<Value> {
    on(app, move |s| s.version_look(&plugin, &key, seq)).await
}

/// Brings one of them back; false when there was nothing to bring back.
#[tauri::command]
pub async fn sync_restore(app: AppHandle, plugin: String, key: String, seq: u64) -> CallResult<bool> {
    on(app, move |s| s.restore(&plugin, &key, seq)).await
}

/// What a round would do now, with nothing done: `[{ plugin, add, both, send, same }]`.
#[tauri::command]
pub async fn sync_check(app: AppHandle) -> CallResult<Vec<Value>> {
    on(app, |s| s.check()).await
}

/// The group's spaces, who is in each, and what goes where (docs/sync.md §16.7).
#[tauri::command]
pub async fn sync_spaces(app: AppHandle) -> CallResult<Value> {
    on(app, |s| s.spaces()).await
}

/// A new space, with this computer and `devices` in it; after Windows Hello. Its id.
#[tauri::command]
pub async fn sync_space_new(app: AppHandle, name: String, devices: Vec<String>) -> CallResult<String> {
    tauri::async_runtime::spawn_blocking(|| here_in_person("make a space")).await.or_internal()??;
    on(app, move |s| s.space_new(&name, &devices)).await
}

/// Who is in space `id`: this computer and `devices`; after Windows Hello.
#[tauri::command]
pub async fn sync_space_members(app: AppHandle, id: String, devices: Vec<String>) -> CallResult<()> {
    tauri::async_runtime::spawn_blocking(|| here_in_person("change who is in a space")).await.or_internal()??;
    on(app, move |s| s.space_members(&id, &devices)).await
}

/// Renames space `id`, or with `gone` stops using it (what is in it goes back to Everything).
#[tauri::command]
pub async fn sync_space_rename(app: AppHandle, id: String, name: String, gone: Option<bool>) -> CallResult<()> {
    if gone == Some(true) {
        tauri::async_runtime::spawn_blocking(|| here_in_person("stop using a space")).await.or_internal()??;
    }
    on(app, move |s| s.space_rename(&id, &name, gone.unwrap_or(false))).await
}

/// Puts `plugin`, or its `collection`, in `space` ("": Everything); after Windows Hello, as the
/// computers outside that space delete their copy. How many keys moved.
#[tauri::command]
pub async fn sync_assign(app: AppHandle, plugin: String, collection: Option<String>, space: Option<String>) -> CallResult<usize> {
    tauri::async_runtime::spawn_blocking(|| here_in_person("move data to another space")).await.or_internal()??;
    on(app, move |s| s.assign(&plugin, collection.as_deref(), space.as_deref())).await
}

/// Which computers have what (Settings › Sync › Manage synced data): each of `items`, a plugin or
/// a collection of it, on this computer and `devices`, or with none said on every computer. All
/// the changes of the page at once, after Windows Hello once. How many keys moved.
#[tauri::command]
pub async fn sync_spread(app: AppHandle, items: Vec<crate::svc::sync::service::Spread>) -> CallResult<usize> {
    tauri::async_runtime::spawn_blocking(|| here_in_person("change which computers have what")).await.or_internal()??;
    on(app, move |s| s.spread(&items)).await
}

/// What this computer holds of spaces it is not in, by space.
#[tauri::command]
pub async fn sync_outside(app: AppHandle) -> CallResult<Value> {
    on(app, move |s| s.outside()).await
}

/// Deletes this computer's copy of what it holds of space `id` (`keep`: keeps it, and is no
/// longer asked). How many keys it deleted.
#[tauri::command]
pub async fn sync_outside_set(app: AppHandle, id: String, keep: bool) -> CallResult<usize> {
    on(app, move |s| {
        if keep {
            s.outside_keep(&id);
            return Ok(0);
        }
        s.outside_drop(&id)
    })
    .await
}

/// The collections of `plugin` this computer has, each with whether it syncs it.
#[tauri::command]
pub async fn sync_collections(app: AppHandle, plugin: String) -> CallResult<Vec<Value>> {
    on(app, move |s| Ok(s.collections(&plugin))).await
}

/// Whether this computer syncs collection `collection` of `plugin`.
#[tauri::command]
pub async fn sync_collection(app: AppHandle, plugin: String, collection: String, synced: bool) -> CallResult<()> {
    on(app, move |s| {
        s.collection_set(&plugin, &collection, synced);
        Ok(())
    })
    .await
}

/// The snapshots of the group's computers' data at the sync place, the newest first.
#[tauri::command]
pub async fn sync_snapshots(app: AppHandle) -> CallResult<Value> {
    on(app, |s| s.snapshots()).await
}

/// Restores snapshot `name` from the sync place as a data backup is restored (merged, nothing
/// taken out; `take`: a single value that differs becomes the snapshot's), or with `dry` says what
/// that would change. This computer's data is kept as a backup first.
#[tauri::command]
pub async fn sync_snapshot_restore(app: AppHandle, name: String, take: Option<bool>, dry: Option<bool>) -> CallResult<Value> {
    let data = on(app.clone(), move |s| s.snapshot_data(&name)).await?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        crate::backup::restore_from(&app, &state, &data, take.unwrap_or(false), dry.unwrap_or(false))
    })
    .await
    .or_internal()?
}

/// The changes held back because they would take much out of this computer's data.
#[tauri::command]
pub async fn sync_held(app: AppHandle) -> CallResult<Vec<Value>> {
    on(app, |s| Ok(s.held())).await
}

/// The answer to a held change: `keep` true keeps this computer's and sends it to the others.
#[tauri::command]
pub async fn sync_held_decide(app: AppHandle, name: String, keep: bool) -> CallResult<()> {
    on(app, move |s| s.held_decide(&name, keep)).await
}

/// A round now, where Settings does not wait for the thread's next.
#[tauri::command]
pub async fn sync_now(app: AppHandle) -> CallResult<bool> {
    on(app, |s| Ok(s.round())).await
}

// ---- The account: a second step at sign-in, and an email (svc/sync/client/account.rs) ----

/// The account of this computer's group: `{ login, second: { totp, backup, email, mail }, open }`.
#[tauri::command]
pub async fn sync_account(app: AppHandle) -> CallResult<Value> {
    on(app, |s| s.account()).await
}

/// Signs in to the account, for a while, to change its second step or email: its password, and
/// the second step's `code` when the server asked for one.
#[tauri::command]
pub async fn sync_account_open(app: AppHandle, password: String, code: Option<String>) -> CallResult<()> {
    on(app, move |s| s.account_open(&password, code.as_deref().filter(|c| !c.trim().is_empty()))).await
}

/// An authenticator to set up: `{ secret, uri }`.
#[tauri::command]
pub async fn sync_totp_begin(app: AppHandle) -> CallResult<Value> {
    on(app, |s| s.totp_begin()).await
}

/// Turns the second step on with a code of the authenticator; the backup codes, shown once.
#[tauri::command]
pub async fn sync_totp_on(app: AppHandle, code: String) -> CallResult<Vec<String>> {
    on(app, move |s| s.totp_on(&code)).await
}

/// Turns it off: the password and a code (of the authenticator, or a backup code).
#[tauri::command]
pub async fn sync_totp_off(app: AppHandle, password: String, code: String) -> CallResult<()> {
    on(app, move |s| s.totp_off(&password, &code)).await
}

/// Sends a code to `email`; returns where it went.
#[tauri::command]
pub async fn sync_email_set(app: AppHandle, email: String) -> CallResult<String> {
    on(app, move |s| s.email_set(&email)).await
}

/// The code sent to the new address: it is the account's.
#[tauri::command]
pub async fn sync_email_verify(app: AppHandle, code: String) -> CallResult<String> {
    on(app, move |s| s.email_verify(&code)).await
}

#[tauri::command]
pub async fn sync_email_remove(app: AppHandle) -> CallResult<()> {
    on(app, |s| s.email_remove()).await
}

/// The guide to running a sync server of one's own, in the browser, in Glyx's language
/// (Settings › Sync, under the server's address). Only this page: the shell names no address.
pub fn guide_url(vietnamese: bool) -> &'static str {
    if vietnamese {
        "https://github.com/glyxapp/glyx/blob/main/docs/guides/self-host-sync-server.vi.md"
    } else {
        "https://github.com/glyxapp/glyx/blob/main/docs/guides/self-host-sync-server.md"
    }
}

#[tauri::command(async)]
pub fn sync_guide_open(app: AppHandle) -> CallResult<()> {
    use tauri_plugin_opener::OpenerExt as _;
    app.opener().open_url(guide_url(crate::lang::vietnamese()), None::<&str>).or_internal()
}
