//! The webviews' own right-click menu and browser keys (WebView2). Glyx draws its menus itself (a
//! widget's, the page's, an item's: src/context-menu.js, sdk/glyx-sdk.js); a right-click the page
//! leaves to the webview shows only what edits text, where text can be typed or is selected (Cut,
//! Copy, Paste, Select all, Undo, Redo, the spelling fixes), and nothing elsewhere: no Back,
//! Reload, Save as, Print. The browser's own keys are off in a release build (F5 and Ctrl+R would
//! reload the app, Alt+Left go back, Ctrl+P print); a debug build keeps them. DevTools (F12,
//! Ctrl+Shift+I, Inspect in the menu) open in a debug build and in Developer mode (developer.rs),
//! which turns them on and off in every webview at once. F11 and Shift+F11 are the title bar's
//! wherever the main window has the keys. Every webview of the app gets this when
//! it is made (main window, a mini app's window, the overlays).

use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Emitter, Manager, Runtime};

pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("webview-menu").on_webview_ready(|wv| {
        harden(&wv);
        crate::motion::watch(&wv);
        crate::egress::watch(&wv);
    }).build()
}

/// Whether the webview's own menu keeps item `name` (WebView2's names): what edits text, and
/// Inspect while DevTools are allowed (`devtools`).
fn kept(name: &str, devtools: bool) -> bool {
    matches!(name, "cut" | "copy" | "paste" | "pasteAndMatchStyle" | "selectAll" | "undo" | "redo" | "emoji")
        || name.to_ascii_lowercase().contains("spell")
        || (devtools && name == "inspectElement")
}

/// Whether key `vk` with Ctrl and Shift as given opens DevTools: F12, Ctrl+Shift+I, J or C.
fn devtools_key(vk: u32, ctrl: bool, shift: bool) -> bool {
    vk == 0x7B || (ctrl && shift && matches!(vk, 0x49 | 0x4A | 0x43))
}

/// Whether key `vk` is the title bar's, F11 (full screen) or Shift+F11 (Auto-hide the title bar): with
/// Shift or not. The main window's page is told (`glyx:bar-key`), as a key pressed in a card's or
/// a mini app's frame never reaches it.
fn bar_key(vk: u32, ctrl: bool, shift: bool) -> Option<bool> {
    (vk == 0x7A && !ctrl).then_some(shift)
}

/// Lets webview `wv` open DevTools, or stops it (developer.rs). wry shuts them in a release build.
pub fn allow_devtools<R: Runtime>(wv: &tauri::Webview<R>, on: bool) {
    #[cfg(windows)]
    // SAFETY: as in `harden`: on the UI thread, with the live controller of this webview.
    let _ = wv.with_webview(move |pw| unsafe {
        if let Ok(s) = pw.controller().CoreWebView2().and_then(|c| c.Settings()) {
            let _ = s.SetAreDevToolsEnabled(on);
        }
    });
    #[cfg(not(windows))]
    let _ = (wv, on);
}

#[cfg(windows)]
fn harden<R: Runtime>(wv: &tauri::Webview<R>) {
    let label = wv.label().to_string();
    let app = (label == "main").then(|| wv.app_handle().clone());
    // SAFETY: `with_webview` runs this on the UI thread, the one WebView2's COM objects belong to,
    // with the live controller of this webview. Every call is a method of an interface got from
    // it or from the event's arguments (each cast checks the runtime has it); the handlers are
    // `'static` closures WebView2 keeps and calls on that same thread.
    let _ = wv.with_webview(move |pw| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2Settings3, ICoreWebView2_11, COREWEBVIEW2_KEY_EVENT_KIND, COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN,
            COREWEBVIEW2_PHYSICAL_KEY_STATUS,
        };
        use webview2_com::{AcceleratorKeyPressedEventHandler, ContextMenuRequestedEventHandler};
        use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyState, VK_CONTROL, VK_SHIFT};
        use windows_core::{Interface, BOOL};
        let debug = cfg!(debug_assertions);
        let controller = pw.controller();
        let Ok(core) = controller.CoreWebView2() else { return };
        if let Ok(s) = core.Settings() {
            let _ = s.SetAreDevToolsEnabled(crate::developer::devtools());
        }
        if !debug {
            if let Ok(s) = core.Settings().and_then(|s| s.cast::<ICoreWebView2Settings3>()) {
                let _ = s.SetAreBrowserAcceleratorKeysEnabled(false);
            }
        }
        // Pressed in the webview or in any frame in it (a widget's). The title bar's keys, in the
        // main window; and with the browser's keys off its DevTools keys are too, so Developer
        // mode opens them itself.
        let keys = AcceleratorKeyPressedEventHandler::create(Box::new(move |sender, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_KEY_EVENT_KIND::default();
            let mut vk = 0u32;
            args.KeyEventKind(&mut kind)?;
            args.VirtualKey(&mut vk)?;
            if kind != COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN {
                return Ok(());
            }
            let down = |k| GetKeyState(i32::from(k)) < 0;
            let (ctrl, shift) = (down(VK_CONTROL.0), down(VK_SHIFT.0));
            if let (Some(app), Some(shift)) = (&app, bar_key(vk, ctrl, shift)) {
                args.SetHandled(true)?;
                let mut status = COREWEBVIEW2_PHYSICAL_KEY_STATUS::default();
                args.PhysicalKeyStatus(&mut status)?;
                // Once a press: held down, the key repeats.
                if !status.WasKeyDown.as_bool() {
                    let _ = app.emit_to("main", "glyx:bar-key", shift);
                }
            } else if !debug && crate::developer::on() && devtools_key(vk, ctrl, shift) {
                args.SetHandled(true)?;
                if let Some(core) = sender.and_then(|c| c.CoreWebView2().ok()) {
                    let _ = core.OpenDevToolsWindow();
                }
            }
            Ok(())
        }));
        let mut token = 0i64;
        if let Err(e) = controller.add_AcceleratorKeyPressed(&keys, &mut token) {
            log::warn!("webview {label}: cannot take its keys: {e}");
        }
        let Ok(core11) = core.cast::<ICoreWebView2_11>() else { return };
        let handler = ContextMenuRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let target = args.ContextMenuTarget()?;
            let (mut editable, mut selection) = (BOOL(0), BOOL(0));
            let _ = target.IsEditable(&mut editable);
            let _ = target.HasSelection(&mut selection);
            let items = args.MenuItems()?;
            let mut count = 0u32;
            items.Count(&mut count)?;
            let text = editable.as_bool() || selection.as_bool();
            for i in (0..count).rev() {
                let item = items.GetValueAtIndex(i)?;
                let mut name = windows_core::PWSTR::null();
                let _ = item.Name(&mut name);
                let name = webview2_com::take_pwstr(name);
                // Separators go too: what is left is one short group.
                if !(text || name == "inspectElement") || !kept(&name, crate::developer::devtools()) {
                    items.RemoveValueAtIndex(i)?;
                }
            }
            items.Count(&mut count)?;
            if count == 0 {
                args.SetHandled(true)?;
            }
            Ok(())
        }));
        let mut token = 0i64;
        if let Err(e) = core11.add_ContextMenuRequested(&handler, &mut token) {
            log::warn!("webview {label}: cannot filter its context menu: {e}");
        }
    });
}

#[cfg(not(windows))]
fn harden<R: Runtime>(_: &tauri::Webview<R>) {}

#[cfg(test)]
mod tests {
    use super::kept;

    #[test]
    fn keeps_only_editing() {
        for n in ["cut", "copy", "paste", "selectAll", "undo", "redo", "spellCheck"] {
            assert!(kept(n, false), "{n}");
        }
        for n in ["back", "forward", "reload", "saveAs", "print", "inspectElement", "share", "webCapture", "createQrCode", ""] {
            assert!(!kept(n, false), "{n}");
        }
        assert!(kept("inspectElement", true));
    }

    #[test]
    fn title_bar_keys() {
        use super::bar_key;
        assert_eq!(bar_key(0x7A, false, false), Some(false));
        assert_eq!(bar_key(0x7A, false, true), Some(true));
        assert_eq!(bar_key(0x7A, true, false), None);
        assert_eq!(bar_key(0x7B, false, false), None);
    }

    #[test]
    fn devtools_keys() {
        use super::devtools_key;
        assert!(devtools_key(0x7B, false, false));
        for vk in [0x49, 0x4A, 0x43] {
            assert!(devtools_key(vk, true, true));
            assert!(!devtools_key(vk, true, false));
            assert!(!devtools_key(vk, false, true));
        }
        assert!(!devtools_key(0x52, true, true));
        assert!(!devtools_key(0x74, false, false));
    }
}
