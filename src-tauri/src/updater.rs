//! Check for updates and install them (tauri-plugin-updater). The release manifest
//! (`latest.json` on GitHub Releases) and the installer are fetched from Rust, so the shell
//! needs no extra IPC permission or CSP entry. Every change is sent as `glyx:update`.

use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::error::{CallError, Code, CallResult};
use crate::state::AppState;

/// Automatic checks, of Glyx and of the widgets and mini apps installed (plugin_updates.rs): the
/// first one shortly after start, then at most this often. The loop wakes hourly and compares
/// wall-clock time, so a PC that slept through the period still checks.
const EVERY: Duration = Duration::from_secs(6 * 3600);
const FIRST: Duration = Duration::from_secs(30);
/// `state/prefs.json` key; machine state, so not in glyx.yml (docs/settings.md §2).
const PREF: &str = "autoUpdateCheck";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    current: String,
    /// idle | checking | available | downloading | installing | error
    state: &'static str,
    /// The newer version, while one is known.
    version: Option<String>,
    notes: Option<String>,
    downloaded: u64,
    total: Option<u64>,
    /// Unix seconds of the last finished check.
    last_check: Option<u64>,
    error: Option<String>,
    auto_check: bool,
}

static STATUS: Mutex<Status> = Mutex::new(Status {
    current: String::new(),
    state: "idle",
    version: None,
    notes: None,
    downloaded: 0,
    total: None,
    last_check: None,
    error: None,
    auto_check: true,
});
/// The update found by the last check, so Install does not fetch the manifest again.
static PENDING: Mutex<Option<Update>> = Mutex::new(None);

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

fn auto_check<R: Runtime>(app: &AppHandle<R>) -> bool {
    let dir = &app.state::<AppState>().paths.data_root;
    crate::prefs::read(dir).get(PREF).and_then(Value::as_bool).unwrap_or(true)
}

fn snapshot<R: Runtime>(app: &AppHandle<R>) -> Status {
    let mut s = STATUS.lock().unwrap().clone();
    s.current = app.package_info().version.to_string();
    s.auto_check = auto_check(app);
    s
}

fn set<R: Runtime>(app: &AppHandle<R>, f: impl FnOnce(&mut Status)) -> Status {
    f(&mut STATUS.lock().unwrap());
    let s = snapshot(app);
    let _ = app.emit("glyx:update", &s);
    s
}

fn is_busy(state: &str) -> bool {
    matches!(state, "checking" | "downloading" | "installing")
}

fn busy() -> bool {
    is_busy(STATUS.lock().unwrap().state)
}

/// Starts a check or an install (`f` sets its state) unless one is running, both under one
/// lock: looked at and set apart, two could start at once. False when one is running.
fn claim(f: impl FnOnce(&mut Status)) -> bool {
    let mut s = STATUS.lock().unwrap();
    if is_busy(s.state) {
        return false;
    }
    f(&mut s);
    true
}

/// `claim`, telling the shell when it started.
fn begin<R: Runtime>(app: &AppHandle<R>, f: impl FnOnce(&mut Status)) -> bool {
    if !claim(f) {
        return false;
    }
    let _ = app.emit("glyx:update", &snapshot(app));
    true
}

/// `auto`: not asked for by the user, so a version they went back from is not offered again.
async fn check<R: Runtime>(app: &AppHandle<R>, auto: bool) -> Status {
    let started = begin(app, |s| {
        s.state = "checking";
        s.error = None;
    });
    if !started {
        return snapshot(app);
    }
    let found = match app.updater() {
        Ok(u) => u.check().await,
        Err(e) => Err(e),
    };
    let found = found.map_err(|e| e.to_string());
    let found = found.map(|u| u.filter(|u| !(auto && crate::rollback::went_back_from(&u.version))));
    let next = found.as_ref().ok().cloned().flatten();
    *PENDING.lock().unwrap() = next;
    set(app, |s| {
        s.last_check = Some(now());
        match found {
            Ok(Some(u)) => {
                s.state = "available";
                s.version = Some(u.version);
                s.notes = u.body;
            }
            Ok(None) => {
                s.state = "idle";
                s.version = None;
                s.notes = None;
            }
            Err(e) => {
                s.state = "error";
                s.error = Some(e);
            }
        }
    })
}

#[tauri::command]
pub fn update_status<R: Runtime>(app: AppHandle<R>) -> Status {
    snapshot(&app)
}

#[tauri::command]
pub async fn update_check<R: Runtime>(app: AppHandle<R>) -> Status {
    check(&app, false).await
}

/// Downloads the update, checks its signature and runs the installer. On Windows the
/// installer closes Glyx and starts the new version itself.
#[tauri::command]
pub async fn update_install<R: Runtime>(app: AppHandle<R>) -> CallResult<()> {
    if busy() {
        return Err(CallError::new(Code::Busy, "An update check or install is already running"));
    }
    let pending = PENDING.lock().unwrap().clone();
    let update = match pending {
        Some(u) => u,
        None => {
            check(&app, false).await;
            PENDING.lock().unwrap().clone().ok_or_else(|| CallError::new(Code::NoUpdate, "Glyx is up to date"))?
        }
    };
    // Another check or install may have started meanwhile (the check above awaits).
    let started = begin(&app, |s| {
        s.state = "downloading";
        s.downloaded = 0;
        s.total = None;
        s.error = None;
    });
    if !started {
        return Err(CallError::new(Code::Busy, "An update check or install is already running"));
    }
    let mut got = 0u64;
    let mut shown = 0u64;
    // Downloaded and checked first; on Windows `install` runs the installer and ends this process
    // at once (no RunEvent::Exit), so what is not saved yet is saved in between.
    let downloaded = update
        .download(
            |chunk, total| {
                got += chunk as u64;
                // About 100 events per download, not one per chunk.
                let step = total.map_or(256 * 1024, |t| (t / 100).max(1));
                if got - shown >= step || Some(got) == total {
                    shown = got;
                    set(&app, |s| {
                        s.downloaded = got;
                        s.total = total;
                    });
                }
            },
            || {
                set(&app, |s| s.state = "installing");
            },
        )
        .await;
    let result = match downloaded {
        Ok(bytes) => {
            // Before the pages are told: from there to the installer nothing else is to wait for.
            crate::rollback::updating(&update.current_version, &update.version, &bytes);
            // The pages first (settle.rs): what they hand over is in storage when it is saved.
            crate::settle::pages(&app).await;
            save_before_exit(&app);
            let installed = update.install(bytes);
            // Glyx stays: the pages, told nobody sees them, hear their context again.
            if installed.is_err() {
                crate::settle::back(&app);
                crate::rollback::not_updated();
            }
            installed
        }
        Err(e) => Err(e),
    };
    match result {
        Ok(()) => app.restart(),
        Err(e) => {
            let message = e.to_string();
            set(&app, |s| {
                s.state = "error";
                s.error = Some(message.clone());
            });
            Err(CallError::internal(message))
        }
    }
}

/// What Glyx saves as it exits (main.rs, RunEvent::Exit), before the installer ends it: widget
/// storage written a moment ago (batched, svc/storage), the key counts (saved once a minute) and
/// the deletion of the secrets of widgets removed just now.
fn save_before_exit<R: Runtime>(app: &AppHandle<R>) {
    let state = app.state::<AppState>();
    state.trash_due(true);
    if let Err(e) = state.storage.flush() {
        log::error!("before the update: {}", e.message);
    }
    state.keys.save();
    state.alarms.flush();
    state.ai.save();
    crate::settings::delete_doomed_secrets(true);
}

/// Turns automatic checks on or off (`enable`), or only reads the setting.
#[tauri::command(async)]
pub fn update_auto_check<R: Runtime>(app: AppHandle<R>, enable: Option<bool>) -> bool {
    if let Some(on) = enable {
        let dir = &app.state::<AppState>().paths.data_root;
        let mut prefs = crate::prefs::read(dir);
        prefs.insert(PREF.into(), Value::Bool(on));
        crate::prefs::write(dir, &prefs);
        set(&app, |_| {});
    }
    auto_check(&app)
}

/// Tray menu: check now and show the result on the dashboard.
pub fn check_from_tray<R: Runtime>(app: &AppHandle<R>) {
    crate::window::show(app);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let s = check(&app, false).await;
        let _ = app.emit("glyx:update-checked", &s);
    });
}

pub fn start<R: Runtime>(app: AppHandle<R>) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST).await;
        loop {
            let last = STATUS.lock().unwrap().last_check;
            let due = |last: Option<u64>| last.is_none_or(|t| now().saturating_sub(t) >= EVERY.as_secs());
            if auto_check(&app) && due(last) {
                check(&app, true).await;
            }
            // The widgets and mini apps installed, on a clock of their own: a Check now of
            // Glyx's must not put theirs off (plugin_updates.rs).
            if auto_check(&app) && due(crate::plugin_updates::last_check()) {
                crate::plugin_updates::check(&app).await;
            }
            tokio::time::sleep(Duration::from_secs(3600)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_one_check_or_install_starts() {
        let downloading = |s: &mut Status| s.state = "downloading";
        assert!(claim(downloading));
        assert!(!claim(downloading) && !claim(|s| s.state = "checking"));
        assert!(busy());
        STATUS.lock().unwrap().state = "available";
        assert!(claim(|s| s.state = "checking"));
        STATUS.lock().unwrap().state = "idle";
    }
}
