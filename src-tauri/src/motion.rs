//! Windows' Animation effects as the pages see them: `prefers-reduced-motion` (docs/themes.md,
//! Motion). WebView2 reads the setting once, as Glyx starts, and missed it changing afterwards: a
//! Glyx started while the user was in over Remote Desktop, where Windows turns animations off,
//! kept every scene still (the Weather scene, the skins' decoration) once the user was back at
//! the computer, until Glyx was quit and opened again.
//!
//! So the host reads the setting itself, each time Windows says a setting changed or the session
//! moved between this screen and a remote one (shutdown.rs's window hears both), and tells every
//! webview what Windows says now, through the DevTools protocol (Emulation.setEmulatedMedia):
//! the page, and each frame of it that runs in a process of its own (a widget's), which the page's
//! own call does not reach: each is attached as it comes (Target.setAutoAttach) and told too.
//! Until the setting first changes, nothing is told: WebView2's own reading is right then.

#[cfg(windows)]
use std::sync::atomic::{AtomicU8, Ordering};

use tauri::{AppHandle, Runtime};

/// What Windows said at the last reading: 0 not read yet, 1 animations on, 2 off.
#[cfg(windows)]
static WINDOWS: AtomicU8 = AtomicU8::new(0);
/// What the webviews are told: 0 nothing (WebView2's own reading stands), 1 on, 2 off.
#[cfg(windows)]
static TOLD: AtomicU8 = AtomicU8::new(0);

/// The value `prefers-reduced-motion` takes for Windows' Animation effects `on`.
pub(crate) fn media_value(on: bool) -> &'static str {
    if on {
        "no-preference"
    } else {
        "reduce"
    }
}

/// The parameters of Emulation.setEmulatedMedia for Animation effects `on`.
pub(crate) fn media_params(on: bool) -> String {
    serde_json::json!({ "features": [{ "name": "prefers-reduced-motion", "value": media_value(on) }] }).to_string()
}

/// After a reading `now` (1 on, 2 off) where the last was `was` (0 none yet): what the webviews
/// are to be told, or None. The first reading is what WebView2 read itself as it started.
pub(crate) fn news(was: u8, now: u8) -> Option<bool> {
    (was != 0 && was != now).then_some(now == 1)
}

/// Whether Windows' Animation effects are on now (on, when it cannot be read).
#[cfg(windows)]
fn animations_on() -> bool {
    // A dev build tried by a script reads the setting from a file it names ("off" or "on"), so a
    // test changes it without changing the user's Windows.
    #[cfg(debug_assertions)]
    if let Some(v) = std::env::var_os("GLYX_MOTION_FILE").and_then(|p| std::fs::read_to_string(p).ok()) {
        return v.trim() != "off";
    }
    use windows::Win32::UI::WindowsAndMessaging::{SystemParametersInfoW, SPI_GETCLIENTAREAANIMATION, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS};
    let mut on = windows_core::BOOL(1);
    // SAFETY: SPI_GETCLIENTAREAANIMATION writes one BOOL to the pointer given, a local here.
    let read = unsafe { SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, Some(&mut on as *mut _ as *mut _), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0)) };
    read.is_err() || on.as_bool()
}

/// The setting as Glyx starts, before any webview: what WebView2 reads too. Once, by main.rs.
pub fn start() {
    #[cfg(windows)]
    WINDOWS.store(if animations_on() { 1 } else { 2 }, Ordering::Relaxed);
}

/// Reads the setting again; when it changed, every webview is told the new one.
pub fn check<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(windows)]
    {
        use tauri::Manager;
        let now = if animations_on() { 1 } else { 2 };
        let Some(on) = news(WINDOWS.swap(now, Ordering::Relaxed), now) else { return };
        TOLD.store(now, Ordering::Relaxed);
        log::info!("Windows' animation effects turned {}: the pages are told", if on { "on" } else { "off" });
        for w in app.webview_windows().values() {
            tell(w.as_ref(), on);
        }
    }
    #[cfg(not(windows))]
    let _ = app;
}

/// The session moved between this screen and a remote one: Windows changes the setting a moment
/// after it says so, so it is read again then, and later once more.
pub fn session_changed<R: Runtime>(app: &AppHandle<R>) {
    check(app);
    let app = app.clone();
    let _ = std::thread::Builder::new().name("glyx-motion".into()).spawn(move || {
        for secs in [2, 10] {
            std::thread::sleep(std::time::Duration::from_secs(secs));
            check(&app);
        }
    });
}

/// A webview just made (webview_menu.rs): the frames it attaches are told what the webview is,
/// and so is the webview itself when the setting has changed since Glyx started.
pub fn watch<R: Runtime>(wv: &tauri::Webview<R>) {
    #[cfg(windows)]
    {
        let label = wv.label().to_string();
        // SAFETY: `with_webview` runs this on the UI thread, the one WebView2's COM objects
        // belong to, with the live controller of this webview; every call is a method of an
        // interface got from it (the cast checks the runtime has it), and the handler is a
        // `'static` closure WebView2 keeps and calls on that same thread.
        let _ = wv.with_webview(move |pw| unsafe {
            use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_11;
            use webview2_com::{CallDevToolsProtocolMethodCompletedHandler, DevToolsProtocolEventReceivedEventHandler};
            use windows_core::{Interface, HSTRING};
            let Ok(core) = pw.controller().CoreWebView2() else { return };
            let Ok(core11) = core.cast::<ICoreWebView2_11>() else { return };
            let Ok(receiver) = core.GetDevToolsProtocolEventReceiver(&HSTRING::from("Target.attachedToTarget")) else { return };
            let handler = DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut json = windows_core::PWSTR::null();
                args.ParameterObjectAsJson(&mut json)?;
                let json = webview2_com::take_pwstr(json);
                let Some(session) = serde_json::from_str::<serde_json::Value>(&json).ok().and_then(|v| v["sessionId"].as_str().map(HSTRING::from)) else { return Ok(()) };
                let told = TOLD.load(Ordering::Relaxed);
                let done = || CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
                if told != 0 {
                    core11.CallDevToolsProtocolMethodForSession(&session, &HSTRING::from("Emulation.setEmulatedMedia"), &HSTRING::from(media_params(told == 1)), &done())?;
                }
                // The frames of that frame, which run in a process of their own too.
                core11.CallDevToolsProtocolMethodForSession(&session, &HSTRING::from("Target.setAutoAttach"), &HSTRING::from(AUTO_ATTACH), &done())?;
                Ok(())
            }));
            let mut token = 0i64;
            if let Err(e) = receiver.add_DevToolsProtocolEventReceived(&handler, &mut token) {
                log::warn!("webview {label}: cannot follow Windows' animation effects in its frames: {e}");
            }
        });
        let told = TOLD.load(Ordering::Relaxed);
        if told != 0 {
            tell(wv, told == 1);
        }
    }
    #[cfg(not(windows))]
    let _ = wv;
}

/// Target.setAutoAttach's parameters: every frame in a process of its own, in one flat channel,
/// never held for a debugger.
#[cfg(windows)]
const AUTO_ATTACH: &str = r#"{"autoAttach":true,"waitForDebuggerOnStart":false,"flatten":true}"#;
/// Target.setAutoAttach's parameters that let go of every frame attached.
#[cfg(windows)]
const DETACH: &str = r#"{"autoAttach":false,"waitForDebuggerOnStart":false,"flatten":true}"#;

/// Tells webview `wv` and its frames that Windows' Animation effects are `on` or not.
#[cfg(windows)]
fn tell<R: Runtime>(wv: &tauri::Webview<R>, on: bool) {
    let label = wv.label().to_string();
    // SAFETY: as in `watch`: on the UI thread, with the live controller of this webview.
    let _ = wv.with_webview(move |pw| unsafe {
        use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
        use windows_core::HSTRING;
        let Ok(core) = pw.controller().CoreWebView2() else { return };
        let done = || CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
        if let Err(e) = core.CallDevToolsProtocolMethod(&HSTRING::from("Emulation.setEmulatedMedia"), &HSTRING::from(media_params(on)), &done()) {
            log::warn!("webview {label}: cannot tell it Windows' animation effects: {e}");
        }
        // Attaching tells the frames already there (`watch`'s handler), and each one after. Frames
        // attached before are let go first (which drops what they were told), so attaching them
        // again tells them the new setting: attaching again alone leaves them as they are.
        let _ = core.CallDevToolsProtocolMethod(&HSTRING::from("Target.setAutoAttach"), &HSTRING::from(DETACH), &done());
        let _ = core.CallDevToolsProtocolMethod(&HSTRING::from("Target.setAutoAttach"), &HSTRING::from(AUTO_ATTACH), &done());
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn told_only_once_the_setting_changed() {
        // The first reading is WebView2's own.
        assert_eq!(news(0, 1), None);
        assert_eq!(news(0, 2), None);
        assert_eq!(news(1, 1), None);
        assert_eq!(news(2, 2), None);
        // Back from Remote Desktop: on again; and off.
        assert_eq!(news(2, 1), Some(true));
        assert_eq!(news(1, 2), Some(false));
    }

    #[test]
    fn media_feature() {
        let v: serde_json::Value = serde_json::from_str(&media_params(false)).unwrap();
        assert_eq!(v["features"][0]["name"], "prefers-reduced-motion");
        assert_eq!(v["features"][0]["value"], "reduce");
        assert_eq!(media_value(true), "no-preference");
    }
}
