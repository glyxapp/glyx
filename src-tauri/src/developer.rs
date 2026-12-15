//! Developer mode (docs/settings.md §2.1), a switch of this computer's in Settings › About &
//! updates › *For widget makers*: what someone writing a widget needs in the app as it is
//! installed, and nobody else sees. With it on, Settings shows the Widget lab, a widget's ⋯ menu
//! has *Open in Widget lab*, and every webview of the app opens DevTools (F12, Ctrl+Shift+I, and
//! Inspect in its right-click menu: webview_menu.rs), which a release build otherwise keeps shut.
//! A debug build has DevTools either way. Kept in this computer's prefs (`developer`), not in
//! glyx.yml: sync would turn it on on every computer of the user's.

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};

use crate::state::AppState;

const PREF: &str = "developer";
/// The switch as the prefs had it at start and as Settings last set it.
static ON: AtomicBool = AtomicBool::new(false);

/// Whether Developer mode is on.
pub fn on() -> bool {
    ON.load(Ordering::Relaxed)
}

/// Whether the webviews may open DevTools: in Developer mode, and always in a debug build.
pub fn devtools() -> bool {
    cfg!(debug_assertions) || on()
}

/// Reads the switch from this computer's prefs, before the first webview is made.
pub fn load(data_root: &Path) {
    ON.store(crate::prefs::read(data_root).get(PREF).and_then(Value::as_bool).unwrap_or(false), Ordering::Relaxed);
}

/// Reads or sets Developer mode. Set, it applies at once to every webview of the app (DevTools)
/// and is told to the pages (`glyx:developer`), which show or hide what is for widget makers.
#[tauri::command(async)]
pub fn developer_mode(app: AppHandle, enable: Option<bool>) -> bool {
    if let Some(on) = enable {
        let root = app.state::<AppState>().paths.data_root.clone();
        crate::prefs::update(&root, |prefs| {
            prefs.insert(PREF.into(), Value::Bool(on));
        });
        ON.store(on, Ordering::Relaxed);
        for w in app.webview_windows().values() {
            crate::webview_menu::allow_devtools(w.as_ref(), devtools());
        }
        let _ = app.emit("glyx:developer", on);
    }
    on()
}
