//! Window modes, tray icon and the global show/hide shortcut (DESIGN.md §13).

use tauri::menu::{CheckMenuItem, IconMenuItem, Menu, PredefinedMenuItem, Submenu};

use crate::lang::say;
use tauri::plugin::TauriPlugin;
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Runtime, WebviewWindow, WindowEvent};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_opener::OpenerExt;

use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::sync::Mutex;

use crate::state::AppState;

const SHORTCUT: &str = "ctrl+alt+g";
/// Opens the command palette from any app (src/palette.js, docs/extension-kinds.md §5). No
/// fallback: a key such as Ctrl+G or Alt+G would be taken from every app while Glyx runs (Go to
/// line, Find next). When another app holds it, Ctrl+K inside Glyx still opens the palette.
const PALETTE: &str = "ctrl+shift+g";

/// Run in every frame of every Glyx window before its own scripts (main window, mini app
/// windows): takes WebRTC away. A plugin page's CSP (`connect-src 'none'`) does not cover
/// `RTCPeerConnection`, whose STUN and TURN servers it names itself, so a page could send what it
/// read to a host its `net` rules do not name (over TCP to a TURN server, which the
/// `--force-webrtc-ip-handling-policy` browser argument still lets through). Nothing in Glyx
/// uses WebRTC. Every frame, so also a blank frame a page makes to find a fresh one.
pub(crate) const NO_WEBRTC: &str = r#"(() => {
  for (const name of Object.getOwnPropertyNames(globalThis)) {
    if (/^(webkit)?RTC/.test(name)) try { delete globalThis[name]; } catch {}
  }
})();"#;

pub fn setup(app: &mut tauri::App) -> tauri::Result<()> {
    // Built here rather than from tauri.conf.json (`create: false` there), the one way to give
    // its frames a script before their own (NO_WEBRTC).
    if let Some(cfg) = app.config().app.windows.iter().find(|w| w.label == "main").cloned() {
        tauri::WebviewWindowBuilder::from_config(app.handle(), &cfg)?.initialization_script_for_all_frames(NO_WEBRTC).build()?;
    }
    let handle = app.handle();
    build_tray(handle)?;
    // Another app may already own the shortcut; Glyx still works from the tray.
    if let Err(e) = handle.global_shortcut().register(SHORTCUT) {
        log::warn!("cannot register {SHORTCUT}: {e}");
    }
    if let Err(e) = handle.global_shortcut().register(PALETTE) {
        log::warn!("cannot register {PALETTE} for the command palette (another app holds it?): {e}; Ctrl+K in Glyx still opens it");
    }
    let mode = current_mode(handle);
    apply_mode(handle, &mode);
    if mode != "tray" {
        show(handle);
    }
    Ok(())
}

pub fn shortcut_plugin<R: Runtime>() -> TauriPlugin<R> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, shortcut, event| {
            if event.state() != ShortcutState::Pressed {
                return;
            }
            // Only the two are registered: anything not the show/hide one is the palette's.
            if SHORTCUT.parse::<tauri_plugin_global_shortcut::Shortcut>().is_ok_and(|p| &p == shortcut) {
                toggle(app);
            } else {
                // From another app (Glyx hidden, minimized or behind it): the palette is quick, and
                // goes back there once it is done (`palette_back`).
                let quick = note_return(app);
                show(app);
                let _ = tauri::Emitter::emit_to(app, "main", "glyx:palette", serde_json::json!({ "quick": quick }));
            }
        })
        .build()
}

/// Where the palette shortcut found the user, for `palette_back`: the window that had the focus
/// (its HWND) and how the main window was (`return_kind`).
static RETURN: Mutex<Option<(isize, u8)>> = Mutex::new(None);

/// How the main window was when the palette shortcut came: None when it was in front (the palette
/// is Glyx's own then), 1 hidden (or in the tray), 2 minimized, 3 shown behind another window.
pub(crate) fn return_kind(visible: bool, minimized: bool, main_is_fg: bool) -> Option<u8> {
    match (visible, minimized, main_is_fg) {
        (false, _, _) => Some(1),
        (true, true, _) => Some(2),
        (true, false, true) => None,
        (true, false, false) => Some(3),
    }
}

/// Before the palette shortcut shows the main window: records the window in front and how the main
/// one was (`RETURN`), and says whether the palette is quick (from another app). From Glyx in front
/// it keeps what an open quick palette recorded, so a second press does not lose the way back.
fn note_return<R: Runtime>(app: &AppHandle<R>) -> bool {
    let Some(w) = main_window(app) else { return false };
    #[cfg(windows)]
    let (fg, main_is_fg) = {
        // SAFETY: takes no argument and only reads which window is in front (null when none).
        let fg = unsafe { windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow() }.0 as isize;
        (fg, w.hwnd().is_ok_and(|h| h.0 as isize == fg))
    };
    #[cfg(not(windows))]
    let (fg, main_is_fg) = (0isize, w.is_focused().unwrap_or(false));
    let kind = return_kind(w.is_visible().unwrap_or(false), w.is_minimized().unwrap_or(false), main_is_fg);
    if let Some(k) = kind {
        *RETURN.lock().unwrap() = Some((fg, k));
    }
    kind.is_some()
}

/// A quick palette is done (window_action "palette-back" / "palette-hide", src/palette.js): the
/// main window goes back to how it was (hidden, minimized, or left behind the other app), and with
/// `refocus` the window that had the focus gets it again (a mini app's window too). Without it
/// (a mini app's window was just opened from the palette) the focus stays where it is.
pub fn palette_back<R: Runtime>(app: &AppHandle<R>, refocus: bool) {
    let Some((prev, kind)) = RETURN.lock().unwrap().take() else { return };
    // The focus first, while Glyx still has it and so may give it away; Windows may refuse it all
    // the same (an app run as administrator), and the focus then goes to the next window.
    #[cfg(windows)]
    if refocus && prev != 0 {
        use windows::Win32::{Foundation::HWND, UI::WindowsAndMessaging::{IsWindow, SetForegroundWindow}};
        let h = HWND(prev as _);
        // SAFETY: `h` is a handle noted earlier, and both calls take any value for one: IsWindow
        // says whether it still names a window, and SetForegroundWindow fails for one that does not.
        unsafe {
            if IsWindow(Some(h)).as_bool() {
                let _ = SetForegroundWindow(h);
            }
        }
    }
    #[cfg(not(windows))]
    let _ = (prev, refocus);
    match kind {
        1 => hide(app),
        2 => {
            if let Some(w) = main_window(app) {
                let _ = w.minimize();
            }
        }
        _ => {}
    }
}

/// A quick palette's command failed after its Esc (window_action "palette-stay"): Glyx is shown,
/// so the user sees what failed and the text they typed, and the way back is dropped.
pub fn palette_stay<R: Runtime>(app: &AppHandle<R>) {
    RETURN.lock().unwrap().take();
    show(app);
}

fn main_window<R: Runtime>(app: &AppHandle<R>) -> Option<WebviewWindow<R>> {
    app.get_webview_window("main")
}

pub fn current_mode<R: Runtime>(app: &AppHandle<R>) -> String {
    app.state::<AppState>().runtime.read().unwrap().config.window.mode.clone()
}

pub fn show<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = main_window(app) {
        if crate::state::offscreen() {
            show_offscreen(&w);
            tell_seen(&w, true);
            return;
        }
        match current_mode(app).as_str() {
            "tray" => place_near_tray(&w),
            // A pinned window is kept below every other window, focus included; lift it
            // until it loses focus (`on_event`), or the tray and Ctrl+Alt+G could never reach it.
            "widget" => {
                let _ = w.set_always_on_bottom(false);
            }
            _ => {}
        }
        set_low_memory(&w, false);
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
        tell_seen(&w, true);
    }
}

pub fn hide<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = main_window(app) {
        let _ = w.hide();
        set_low_memory(&w, true);
        tell_seen(&w, false);
    }
}

/// While hidden, ask WebView2 to trim its memory (it may page out caches).
/// Measured on Windows 11: see DESIGN.md §14.
/// The main window stays "visible" to WebView2 even in the tray: its hidden frames (headless.js,
/// services) keep the tray, the pills and the services up to date, and WebView2 would throttle
/// them. Only the shell's own decoration stops then (`tell_seen`).
fn set_low_memory<R: Runtime>(w: &WebviewWindow<R>, low: bool) {
    tune_webview(w, low, false);
}

/// A mini app's window minimized (`seen` false) or back (screen.rs): WebView2 is told it is not
/// visible, so the page stops drawing and ticking and sees `visibilitychange` (screen-window.js
/// pauses the app), and trims its memory; WebView2 does neither by itself for a minimized window.
pub(crate) fn set_webview_seen<R: Runtime>(w: &WebviewWindow<R>, seen: bool) {
    tune_webview(w, !seen, true);
}

/// Sets the memory level, and with `visibility` whether the webview counts as visible: going away
/// it stops drawing first and then trims; coming back it gets its memory back before it draws.
fn tune_webview<R: Runtime>(w: &WebviewWindow<R>, low: bool, visibility: bool) {
    #[cfg(windows)]
    // SAFETY: `with_webview` runs this on the UI thread, the one WebView2's COM objects belong to,
    // with the live controller of this webview; every call is a method of an interface got from it
    // (the cast checks the runtime has it), and each result is checked or dropped.
    let _ = w.with_webview(move |wv| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
        };
        use windows_core::Interface;
        let controller = wv.controller();
        if visibility && low {
            let _ = controller.SetIsVisible(false);
        }
        let level = if low { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL };
        if let Ok(core) = controller.CoreWebView2().and_then(|c| c.cast::<ICoreWebView2_19>()) {
            let _ = core.SetMemoryUsageTargetLevel(level);
        }
        if visibility && !low {
            let _ = controller.SetIsVisible(true);
        }
    });
    #[cfg(not(windows))]
    let _ = (w, low, visibility);
}

/// What the main window's page was last told (`glyx:seen`): 0 nothing yet, 1 seen, 2 not.
static TOLD: AtomicU8 = AtomicU8::new(0);
/// Whether the main window is shown, as `tell_seen` last heard: 0 not heard yet, 1 shown, 2 not.
static SEEN: AtomicU8 = AtomicU8::new(0);
/// Whether the main window was minimized at its last Resized (`on_event`).
static MINIMIZED: AtomicBool = AtomicBool::new(false);

/// Tells the main window's page whether anyone can see it (`glyx:seen`, src/themes/effects.js),
/// so the skin's decoration and weather stop while it is in the tray or minimized. Its
/// `document.hidden` never says so: WebView2 is not told (`set_low_memory`).
fn tell_seen<R: Runtime, E: tauri::Emitter<R>>(w: &E, seen: bool) {
    SEEN.store(if seen { 1 } else { 2 }, Ordering::Relaxed);
    if changed(&TOLD, seen) {
        let _ = w.emit_to("main", "glyx:seen", seen);
        if let Some(cb) = ON_SEEN.get() {
            cb(seen);
        }
    }
}

/// The tray's first item, told when the window is shown or hidden so it says Hide or Show Glyx.
static ON_SEEN: std::sync::OnceLock<Box<dyn Fn(bool) + Send + Sync>> = std::sync::OnceLock::new();
/// The tray's *Receive on the local network* switch, told when Settings changes it.
static ON_RECEIVE: std::sync::OnceLock<Box<dyn Fn(bool) + Send + Sync>> = std::sync::OnceLock::new();

/// Sending on the LAN receives also while hidden (`always`) or not: the tray's switch says so.
pub fn receive_changed(always: bool) {
    if let Some(f) = ON_RECEIVE.get() {
        f(always);
    }
}

/// Whether the main window is shown now (not yet heard counts as shown, as Glyx starts so).
pub fn seen() -> bool {
    SEEN.load(Ordering::Relaxed) != 2
}

/// Records `seen` in `told`; true when that is news.
fn changed(told: &AtomicU8, seen: bool) -> bool {
    let v = if seen { 1 } else { 2 };
    told.swap(v, Ordering::Relaxed) != v
}

/// Records `minimized` in `was` (a Resized): Some(true) when the window came back, Some(false)
/// when it was just minimized, None when that did not change. A Resized while an edge is dragged,
/// or while it is hidden in the tray (`place_near_tray`), says nothing: show and hide tell the
/// page themselves, and a Resized handled on the event loop can come after them.
pub(crate) fn flipped(was: &AtomicBool, minimized: bool) -> Option<bool> {
    (was.swap(minimized, Ordering::Relaxed) != minimized).then_some(!minimized)
}

pub fn is_shown<R: Runtime>(app: &AppHandle<R>) -> bool {
    main_window(app).is_some_and(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false))
}

/// `is_shown` for the scheduler, which asks every second: what show, hide and Resized last said,
/// kept here. Asking the window itself from another thread is two round trips to the event loop,
/// which would wake the UI thread each second while the app sits in the tray. Until the window is
/// first hidden, shown or minimized, it is asked once.
/// What show, hide and Resized last said of the window, without asking it: None until one did.
pub fn seen_now() -> Option<bool> {
    match SEEN.load(Ordering::Relaxed) {
        0 => None,
        v => Some(v == 1),
    }
}

pub fn is_seen<R: Runtime>(app: &AppHandle<R>) -> bool {
    match SEEN.load(Ordering::Relaxed) {
        0 => {
            let shown = is_shown(app);
            // Only if nothing was said meanwhile: what show or hide says is newer than this answer.
            let _ = SEEN.compare_exchange(0, if shown { 1 } else { 2 }, Ordering::Relaxed, Ordering::Relaxed);
            shown
        }
        v => v == 1,
    }
}

pub fn toggle<R: Runtime>(app: &AppHandle<R>) {
    // Pinned, the window counts as shown while it sits under other windows, so hiding
    // it would only make it vanish; bring it up instead. Its own ✕ still hides it.
    if is_shown(app) && current_mode(app) != "widget" {
        hide(app);
    } else {
        // Shown by the user (Ctrl+Alt+G, the tray): a quick palette still open is theirs now, and
        // its way back, recorded for another moment, would hide Glyx as they reach it.
        RETURN.lock().unwrap().take();
        show(app);
    }
}

pub fn apply_mode<R: Runtime>(app: &AppHandle<R>, mode: &str) {
    let Some(w) = main_window(app) else { return };
    let widget = mode == "widget";
    let tray = mode == "tray";
    let _ = w.set_skip_taskbar(widget || tray);
    // Pinning from the window itself: it sinks once the user clicks elsewhere (`on_event`),
    // not under the pointer right after the click.
    let _ = w.set_always_on_bottom(widget && !w.is_focused().unwrap_or(false));
    // After the line above: on Windows, clearing always-on-bottom makes the window
    // non-topmost, which would undo this when switching from widget to `top`.
    // `top` is a normal window that stays above other apps, focused or not.
    let _ = w.set_always_on_top(tray || mode == "top");
    if tray {
        place_near_tray(&w);
    }
    let state = app.state::<AppState>();
    let (backdrop, preset, bare) = {
        let rt = state.runtime.read().unwrap();
        let win = &rt.config.window;
        (win.backdrop.clone(), rt.config.theme.scheme(&rt.user_skins, state.time_scheme()).to_string(), win.bare_desktop(mode))
    };
    apply_backdrop(&w, if bare { "none" } else { &backdrop }, &preset);
}

/// Blurs what is behind a see-through window, so text stays readable over any wallpaper.
/// The shell paints its own tint (`window.opacity`) on top. Desktop-widget mode with
/// `window.desktop: cards` passes `none`: there the cards float on the wallpaper and carry
/// their own background.
///
/// `auto` is clear: the desktop shows as it is and `window.opacity` alone sets how much of
/// the window covers it. Blur stays on while the window is in the background; Mica and
/// Acrylic are Windows 11 system backdrops that Windows draws solid when not focused.
pub fn apply_backdrop<R: Runtime>(w: &WebviewWindow<R>, backdrop: &str, preset: &str) {
    use tauri::window::{Color, Effect, EffectsBuilder};
    let dark = match preset {
        "dark" => Some(true),
        "light" => Some(false),
        _ => None,
    };
    let effect = match backdrop {
        "blur" => Some(Effect::Blur),
        "acrylic" => Some(Effect::Acrylic),
        "mica" => Some(match dark {
            Some(true) => Effect::MicaDark,
            Some(false) => Effect::MicaLight,
            None => Effect::Mica,
        }),
        _ => None,
    };
    let system = matches!(effect, Some(Effect::Mica | Effect::MicaDark | Effect::MicaLight))
        || (effect == Some(Effect::Acrylic) && is_windows_11());
    // Clear first: switching between the two Windows APIs (accent blur and system backdrop)
    // otherwise leaves the old one in place.
    let _ = w.set_effects(None);
    extend_frame(w, system);
    let _ = w.set_effects(effect.map(|e| {
        let tint = if dark == Some(false) { Color(240, 242, 247, 60) } else { Color(14, 17, 24, 70) };
        EffectsBuilder::new().effect(e).color(tint).build()
    }));
}

/// Where a window goes with `GLYX_OFFSCREEN` (dev builds, state.rs `offscreen`): left of and above
/// every screen, whatever their layout.
pub const OFFSCREEN: (i32, i32) = (-20000, -20000);

/// Shows a window beyond every screen without taking the focus from the app in front
/// (`GLYX_OFFSCREEN`): a window shown the usual way comes to the front with the focus.
pub fn show_offscreen<R: Runtime>(w: &WebviewWindow<R>) {
    let _ = w.set_position(tauri::PhysicalPosition::new(OFFSCREEN.0, OFFSCREEN.1));
    #[cfg(windows)]
    if let Ok(hwnd) = w.hwnd() {
        use windows::Win32::{Foundation::HWND, UI::WindowsAndMessaging::{ShowWindow, SW_SHOWNOACTIVATE}};
        // SAFETY: `hwnd` is this window's own handle, alive while `w` is.
        let _ = unsafe { ShowWindow(HWND(hwnd.0 as _), SW_SHOWNOACTIVATE) };
        return;
    }
    let _ = w.show();
}

/// System backdrops (Mica, Acrylic on Windows 11) are drawn in the window frame only, so a
/// frameless window has to extend its frame over the whole client area to show them.
fn extend_frame<R: Runtime>(w: &WebviewWindow<R>, on: bool) {
    #[cfg(windows)]
    if let Ok(hwnd) = w.hwnd() {
        use windows::Win32::{Foundation::HWND, Graphics::Dwm::DwmExtendFrameIntoClientArea, UI::Controls::MARGINS};
        let m = if on { -1 } else { 0 };
        let margins = MARGINS { cxLeftWidth: m, cxRightWidth: m, cyTopHeight: m, cyBottomHeight: m };
        // SAFETY: `hwnd` is this window's own handle, alive while `w` is, and `margins` is a
        // value on the stack that outlives the call.
        let _ = unsafe { DwmExtendFrameIntoClientArea(HWND(hwnd.0 as _), &margins) };
    }
    #[cfg(not(windows))]
    let _ = (w, on);
}

/// Mica needs Windows 11 (build 22000 or later).
fn is_windows_11() -> bool {
    cfg!(windows)
        && sysinfo::System::kernel_version()
            .ok()
            .and_then(|v| v.split('.').next_back().and_then(|b| b.parse::<u32>().ok()))
            .is_some_and(|build| build >= 22000)
}

/// Bottom-right corner of the current monitor, above the taskbar.
fn place_near_tray<R: Runtime>(w: &WebviewWindow<R>) {
    let Ok(Some(m)) = w.current_monitor() else { return };
    let scale = m.scale_factor();
    let size = m.size().to_logical::<f64>(scale);
    let pos = m.position().to_logical::<f64>(scale);
    let (width, height) = (380.0, (size.height - 80.0).min(640.0));
    let _ = w.set_size(LogicalSize::new(width, height));
    let _ = w.set_position(LogicalPosition::new(pos.x + size.width - width - 12.0, pos.y + size.height - height - 60.0));
}

pub fn on_event<R: Runtime>(window: &tauri::Window<R>, event: &WindowEvent) {
    // The main window's only: a mini app's window (screen.rs) closes when its ✕ is clicked, and
    // focusing it does not hide the dashboard.
    if window.label() != "main" {
        return;
    }
    match event {
        // Closing hides to the tray; "Quit Glyx" in the tray menu exits.
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            hide(window.app_handle());
        }
        WindowEvent::Focused(false) if current_mode(window.app_handle()) == "tray" => {
            hide(window.app_handle());
        }
        // Back under other windows once the user is done with a lifted pinned window.
        WindowEvent::Focused(false) if current_mode(window.app_handle()) == "widget" => {
            let _ = window.set_always_on_bottom(true);
        }
        // Minimized or back, however (its own button, Win+D, the taskbar, restored maximized).
        WindowEvent::Resized(_) => {
            if let Some(restored) = flipped(&MINIMIZED, window.is_minimized().unwrap_or(false)) {
                tell_seen(window, restored && window.is_visible().unwrap_or(true));
            }
        }
        _ => {}
    }
}

pub fn open_config_file<R: Runtime>(app: &AppHandle<R>) {
    let path = app.state::<AppState>().runtime.read().unwrap().config_path.clone();
    let _ = app.opener().open_path(path.to_string_lossy(), None::<&str>);
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let autostart = app.autolaunch().is_enabled().unwrap_or(false);
    // A pill hidden or letting clicks through from its own menu is out of reach of the mouse, so
    // the tray brings them back ("Show pills (n)", only while some are); "Click-through all" is
    // the one switch for every pill. Both follow what the pills' menus change.
    let state = crate::overlay::state();
    let click_through = CheckMenuItem::with_id(app, "clickthrough", say("Click-through for all pills", "Cho chuột xuyên qua mọi pill"), true, state.all_through, None::<&str>)?;
    // Grouped so the top level stays short: what is used every day first, the pills and
    // glyx.yml one level down, then Windows and updates, then Quit. "Show pills" also turns
    // click-through off (overlay::reveal), since clicking them is why one shows them again.
    // Icons as the shell's menus draw them (menu_icons.rs), in colours that read on a light menu
    // and a dark one; a checked item shows its check instead.
    let ico = |name: &str| crate::menu_icons::rgba(name).map(|px| tauri::image::Image::new(px, crate::menu_icons::SIZE, crate::menu_icons::SIZE));
    let item = |id: &str, text: &str, icon: &str| IconMenuItem::with_id(app, id, text, true, ico(icon), None::<&str>);
    let show_pills = IconMenuItem::with_id(app, "overlay", pills_text(state), state.away > 0 || state.all_through, ico("eye"), None::<&str>)?;
    let pills = Submenu::with_id_and_items(app, "pills", say("Pills", "Pill"), true, &[&show_pills, &click_through])?;
    pills.set_icon(ico("pill"))?;
    let config = Submenu::with_id_and_items(app, "config", "glyx.yml", true, &[
        &item("reload", say("Reload", "Nạp lại"), "refresh")?,
        &item("edit", say("Edit", "Sửa"), "edit")?,
        &item("folder", say("Open its folder", "Mở thư mục"), "folder")?,
    ])?;
    config.set_icon(ico("file"))?;
    let toggle_item = IconMenuItem::with_id(app, "toggle", glyx_text(seen()), true, ico(if seen() { "eye-off" } else { "eye" }), Some("Ctrl+Alt+G"))?;
    // Send on the LAN (docs/lan-drop.md §7.1): checked while others can send to this computer
    // also when Glyx is hidden (`always`); a click turns that off, or on.
    let root = app.state::<AppState>().paths.data_root.clone();
    let receiving = crate::svc::lan_drop::settings(&root).receive == crate::svc::lan_drop::Receive::Always;
    let receive_item = CheckMenuItem::with_id(app, "lanreceive", say("Receive on the local network", "Nhận trong mạng nội bộ"), true, receiving, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &toggle_item,
            &pills,
            &config,
            &PredefinedMenuItem::separator(app)?,
            &receive_item,
            &CheckMenuItem::with_id(app, "autostart", say("Start with Windows", "Chạy cùng Windows"), true, autostart, None::<&str>)?,
            &item("update", say("Check for updates", "Kiểm tra cập nhật"), "download")?,
            &item("feedback", say("Send feedback", "Gửi góp ý"), "chat")?,
            &PredefinedMenuItem::separator(app)?,
            &item("quit", say("Quit Glyx", "Thoát Glyx"), "power")?,
        ],
    )?;
    // What the pills' menus and the window change, said in the tray's items. Each change is one
    // main-thread job, as the pet's below.
    let (mark, show, note) = (click_through.clone(), show_pills.clone(), app.clone());
    crate::overlay::on_change(move |st| {
        let (mark, show, app) = (mark.clone(), show.clone(), note.clone());
        let _ = note.run_on_main_thread(move || {
            let _ = mark.set_checked(st.all_through);
            let _ = show.set_text(pills_text(st));
            let _ = show.set_enabled(st.away > 0 || st.all_through);
            // A pill letting clicks through looks as before but takes no click, not even for its
            // own menu: said once, with the way back (it also fades under the pointer, fade.rs).
            if st.just_through {
                use tauri_plugin_notification::NotificationExt;
                let _ = app
                    .notification()
                    .builder()
                    .title(say("Clicks go through", "Chuột đang xuyên qua pill"))
                    .body(say("Bring the pill back from the Glyx icon in the tray › Pills.", "Lấy lại pill ở biểu tượng Glyx trên khay › Pill."))
                    .show();
            }
        });
    });
    let (recv, recv_app) = (receive_item.clone(), app.clone());
    let _ = ON_RECEIVE.set(Box::new(move |on| {
        let recv = recv.clone();
        let _ = recv_app.run_on_main_thread(move || {
            let _ = recv.set_checked(on);
        });
    }));
    let (first, seen_app) = (toggle_item.clone(), app.clone());
    let _ = ON_SEEN.set(Box::new(move |seen| {
        let first = first.clone();
        let _ = seen_app.run_on_main_thread(move || {
            let _ = first.set_text(glyx_text(seen));
            let ico = crate::menu_icons::rgba(if seen { "eye-off" } else { "eye" }).map(|px| tauri::image::Image::new(px, crate::menu_icons::SIZE, crate::menu_icons::SIZE));
            let _ = first.set_icon(ico);
        });
    }));
    // The native pet's item sits after "Pills", only while glyx.yml has `pet`. Changes
    // come from several threads (reload, the pet's own, a failed start): each one becomes a
    // single main-thread job that reads the state as it is then, so two never interleave and the
    // last one shows the latest state.
    let pet = IconMenuItem::with_id(app, "pet", say("Hide pet", "Ẩn thú cưng"), true, ico("paw"), None::<&str>)?;
    let pet_menu = menu.clone();
    let pet_app = app.clone();
    crate::pet_host::on_change(move |_| {
        let (menu, item) = (pet_menu.clone(), pet.clone());
        let _ = pet_app.run_on_main_thread(move || pet_item(&menu, &item, crate::pet_host::status()));
    });
    let icon = app.default_window_icon().cloned().expect("bundled app icon");
    TrayIconBuilder::with_id("main")
        .icon(icon)
        .tooltip("Glyx")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "toggle" => toggle(app),
            "overlay" => crate::overlay::reveal(),
            "pet" => crate::pet_host::toggle(),
            "clickthrough" => crate::overlay::set_click_through(!crate::overlay::click_through()),
            // Off the UI thread, which this handler runs on: a reload reads glyx.yml, every
            // manifest and the saved secrets.
            "reload" => {
                let app = app.clone();
                tauri::async_runtime::spawn_blocking(move || crate::config::reload(&app));
            }
            "edit" => open_config_file(app),
            "folder" => {
                let dir = app.state::<AppState>().paths.config_dir.clone();
                let _ = app.opener().open_path(dir.to_string_lossy(), None::<&str>);
            }
            "autostart" => {
                let launcher = app.autolaunch();
                let _ = if launcher.is_enabled().unwrap_or(false) { launcher.disable() } else { launcher.enable() };
            }
            "lanreceive" => {
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    use crate::svc::lan_drop::{self, Receive};
                    let root = app.state::<AppState>().paths.data_root.clone();
                    let now = lan_drop::settings(&root).receive;
                    lan_drop::set_receive(&app, &root, if now == Receive::Always { Receive::Off } else { Receive::Always }).await;
                });
            }
            "update" => crate::updater::check_from_tray(app),
            "feedback" => crate::feedback::open(app, None),
            // Once the pages handed over what they hold (settle.rs), not at once.
            "quit" => crate::settle::exit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                toggle(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

/// Adds, relabels or removes the tray's pet item (after "Show overlay", index 2).
/// The tray's first item: what a click does now.
fn glyx_text(seen: bool) -> &'static str {
    if seen { say("Hide Glyx", "Ẩn Glyx") } else { say("Show Glyx", "Hiện Glyx") }
}

/// The tray's "Show pills", with how many are out of reach on their own.
fn pills_text(st: crate::overlay::PillsState) -> String {
    match st.away {
        0 => say("Show pills", "Hiện pill").to_string(),
        n => format!("{} ({n})", say("Show hidden pills", "Hiện pill đang ẩn")),
    }
}

fn pet_item<R: Runtime>(menu: &Menu<R>, item: &IconMenuItem<R>, status: crate::pet_host::Status) {
    use crate::pet_host::Status;
    let present = menu.get(item.id()).is_some();
    let text = match status {
        Status::Off => {
            if present {
                let _ = menu.remove(item);
            }
            return;
        }
        Status::Shown => say("Hide pet", "Ẩn thú cưng"),
        Status::Hidden => say("Show pet", "Hiện thú cưng"),
        Status::Failed => say("Pet unavailable (see glyx.log)", "Không có thú cưng (xem glyx.log)"),
    };
    let _ = item.set_text(text);
    let _ = item.set_enabled(status != Status::Failed);
    if !present {
        let _ = menu.insert(item, 2);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The page hears only news: shown twice says it once, and hidden after shown says it again.
    #[test]
    fn tells_only_changes() {
        let told = AtomicU8::new(0);
        assert!(changed(&told, true));
        assert!(!changed(&told, true));
        assert!(changed(&told, false));
        assert!(!changed(&told, false));
        assert!(changed(&told, true));
    }

    /// The palette shortcut goes back only when it came from another app, and to how Glyx was.
    #[test]
    fn palette_return_kinds() {
        // In front: Glyx's own palette, nothing to go back to.
        assert_eq!(return_kind(true, false, true), None);
        // Hidden or in the tray (whatever the foreground says), minimized, behind another window.
        assert_eq!(return_kind(false, false, false), Some(1));
        assert_eq!(return_kind(false, false, true), Some(1));
        assert_eq!(return_kind(false, true, false), Some(1));
        assert_eq!(return_kind(true, true, false), Some(2));
        assert_eq!(return_kind(true, true, true), Some(2));
        assert_eq!(return_kind(true, false, false), Some(3));
    }

    /// Minimized and back are told once each; a resize that leaves it as it was says nothing.
    #[test]
    fn minimize_flips() {
        let was = AtomicBool::new(false);
        assert_eq!(flipped(&was, false), None);
        assert_eq!(flipped(&was, true), Some(false));
        assert_eq!(flipped(&was, true), None);
        // Back, whether restored or maximized: both are a Resized with is_minimized false.
        assert_eq!(flipped(&was, false), Some(true));
        assert_eq!(flipped(&was, false), None);
    }
}
