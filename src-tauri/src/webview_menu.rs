//! The webviews' own right-click menu and browser keys (WebView2). Glyx draws its menus itself (a
//! widget's, the page's, an item's: src/context-menu.js, sdk/glyx-sdk.js); a right-click the page
//! leaves to the webview shows only what edits text, where text can be typed or is selected (Cut,
//! Copy, Paste, Select all, Undo, Redo, the spelling fixes), and nothing elsewhere: no Back,
//! Reload, Save as, Print. The browser's own keys are off in a release build (F5 and Ctrl+R would
//! reload the app, Alt+Left go back, Ctrl+P print, Ctrl+Shift+I open DevTools); a debug build keeps
//! them, and Inspect in the menu. Every webview of the app gets this when it is made (main window,
//! a mini app's window, the overlays).

use tauri::plugin::{Builder, TauriPlugin};
use tauri::Runtime;

pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("webview-menu").on_webview_ready(|wv| harden(&wv)).build()
}

/// Whether the webview's own menu keeps item `name` (WebView2's names): what edits text, and
/// Inspect in a debug build.
fn kept(name: &str, debug: bool) -> bool {
    matches!(name, "cut" | "copy" | "paste" | "pasteAndMatchStyle" | "selectAll" | "undo" | "redo" | "emoji")
        || name.to_ascii_lowercase().contains("spell")
        || (debug && name == "inspectElement")
}

#[cfg(windows)]
fn harden<R: Runtime>(wv: &tauri::Webview<R>) {
    let label = wv.label().to_string();
    // SAFETY: `with_webview` runs this on the UI thread, the one WebView2's COM objects belong to,
    // with the live controller of this webview. Every call is a method of an interface got from
    // it or from the event's arguments (each cast checks the runtime has it); the handlers are
    // `'static` closures WebView2 keeps and calls on that same thread.
    let _ = wv.with_webview(move |pw| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Settings3, ICoreWebView2_11};
        use webview2_com::ContextMenuRequestedEventHandler;
        use windows_core::{Interface, BOOL};
        let debug = cfg!(debug_assertions);
        let Ok(core) = pw.controller().CoreWebView2() else { return };
        if !debug {
            if let Ok(s) = core.Settings().and_then(|s| s.cast::<ICoreWebView2Settings3>()) {
                let _ = s.SetAreBrowserAcceleratorKeysEnabled(false);
            }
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
                if !(text || name == "inspectElement") || !kept(&name, debug) {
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
}
