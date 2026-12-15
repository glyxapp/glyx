//! The pet on the desktop (docs/extension-kinds.md §4.2): a window of its own over the primary
//! screen's work area, clear, with no frame, on top of the other windows, out of the taskbar,
//! never taking the focus. It loads the shell's `pet.html`, which holds the pet's page in a
//! sandboxed frame as the dashboard does (src/pet-window.js); the main window answers the page
//! (src/pet.js, over events `glyx:pet` up and `glyx:pet-host` down), so this window may only
//! listen, emit to a window, and let the pointer through or not (`pet_through`,
//! capabilities/pet.json).
//!
//! The window lets the pointer through to the desktop everywhere (`set_ignore_cursor_events`)
//! until it is over what the pet draws. A window that lets it through hears no move, so a thread
//! reads where the pointer is (`glyx:pet-cursor`, in the window's logical px) while the window is
//! there; the page tests it as the dashboard's stage does, and takes the pointer while it is on
//! the pet. `pet.frameOnly` in glyx.yml keeps the pet inside Glyx's window instead (pet.js).

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// The window's label, which capabilities/pet.json names.
pub const LABEL: &str = "pet";
/// How often the pointer is read while the pet lets it through (about 30 times a second).
const CURSOR_EVERY: Duration = Duration::from_millis(33);
/// Counts openings, so the pointer thread of a window since closed stops.
static GEN: AtomicU64 = AtomicU64::new(0);

/// Opens the pet's window (`open`), or closes it. The main window calls it when the pet comes
/// and goes, and when it moves between the desktop and the dashboard (pet.js).
/// Async on purpose: building a window on the main thread waits for that same thread on Windows
/// (WebView2), so a sync command would hang the app (screen.rs screen_window).
#[tauri::command]
pub async fn pet_window(app: AppHandle, open: bool) -> Result<(), String> {
    if !open {
        GEN.fetch_add(1, Ordering::SeqCst);
        if let Some(w) = app.get_webview_window(LABEL) {
            let _ = w.destroy();
        }
        return Ok(());
    }
    if app.get_webview_window(LABEL).is_some() {
        return Ok(());
    }
    let origin = app.get_webview_window("main").and_then(|w| w.url().ok()).map(|u| u.origin()).filter(|o| o.is_tuple());
    let mut b = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App("pet.html".into()))
        .title("Glyx pet")
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .disable_drag_drop_handler()
        .initialization_script_for_all_frames(crate::window::NO_WEBRTC)
        .on_navigation(move |url| crate::screen::shell_page(url, origin.as_ref(), "/pet.html"));
    // The main window's browser arguments: WebView2 refuses a second webview on the same data
    // folder with other ones (screen.rs).
    if let Some(args) = app.config().app.windows.iter().find(|w| w.label == "main").and_then(|w| w.additional_browser_args.clone()) {
        b = b.additional_browser_args(&args);
    }
    if crate::state::offscreen() {
        let (x, y) = crate::window::OFFSCREEN;
        b = b.position(f64::from(x), f64::from(y)).inner_size(800.0, 600.0);
    } else if let Some(m) = app.primary_monitor().ok().flatten() {
        // Over the work area, not the taskbar: the pet walks on it.
        let s = m.scale_factor();
        let a = m.work_area();
        let (pos, size) = (a.position.to_logical::<f64>(s), a.size.to_logical::<f64>(s));
        b = b.position(pos.x, pos.y).inner_size(size.width, size.height);
    }
    let w = b.build().map_err(|e| {
        log::warn!("pet: cannot open its window: {e}");
        format!("Cannot open the pet's window: {e}")
    })?;
    let _ = w.set_ignore_cursor_events(true);
    if crate::state::offscreen() {
        // tao opens a window asked for beyond every screen where Windows puts a new one (on the
        // screen, over the user's windows): moved there once it is open, as the main window is.
        let _ = w.set_position(tauri::PhysicalPosition::new(crate::window::OFFSCREEN.0, crate::window::OFFSCREEN.1));
    }
    let gen = GEN.fetch_add(1, Ordering::SeqCst) + 1;
    let spawned = std::thread::Builder::new().name("glyx-pet-cursor".into()).spawn(move || follow(app, gen));
    if let Err(e) = spawned {
        log::warn!("pet: cannot follow the pointer: {e}");
    }
    log::info!("pet: on the desktop");
    Ok(())
}

/// Whether the pet's window takes the pointer (`on` false: over the pet) or lets it through to
/// what is under it. Only that window's own call counts.
#[tauri::command]
pub fn pet_through(window: WebviewWindow, on: bool) -> Result<(), String> {
    if window.label() != LABEL {
        return Err("Not the pet's window.".into());
    }
    window.set_ignore_cursor_events(on).map_err(|e| e.to_string())
}

/// Tells the window where the pointer is, in its logical px, each time it moves, until the
/// window of opening `gen` is gone.
fn follow(app: AppHandle, gen: u64) {
    let mut last: Option<(i32, i32)> = None;
    while GEN.load(Ordering::SeqCst) == gen {
        std::thread::sleep(CURSOR_EVERY);
        let Some(w) = app.get_webview_window(LABEL) else { return };
        let (Ok(c), Ok(p), Ok(s)) = (app.cursor_position(), w.outer_position(), w.scale_factor()) else { continue };
        let at = (((c.x - f64::from(p.x)) / s).round() as i32, ((c.y - f64::from(p.y)) / s).round() as i32);
        if last == Some(at) {
            continue;
        }
        last = Some(at);
        let _ = app.emit_to(LABEL, "glyx:pet-cursor", [at.0, at.1]);
    }
}
