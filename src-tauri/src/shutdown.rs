//! Windows shuts down, the user logs off, or the computer goes to sleep (docs/data-safety.md §6).
//! Glyx is not asked to quit then: Windows asks every top-level window whether the session may
//! end (WM_QUERYENDSESSION), gives each about five seconds, then ends the processes. Before this
//! module, what a page still held (a note's last second of typing) and what the host held to
//! save in a batch (two seconds of marks and places, a minute of key counts) went with them.
//!
//! A hidden window of its own, on a thread of its own, hears those messages:
//!
//! - **The session may end?** Windows is told Glyx is saving (the reason shows on its "closing
//!   apps" screen), the pages are asked to hand over what they hold (settle.rs, at most 1.5 s:
//!   the main thread goes on running meanwhile, as this is another thread), and what the host
//!   holds is saved. Then the answer is yes: Glyx never stops a shutdown.
//! - **The session ends.** Saved once more, for what came in between. When it does not end after
//!   all (another program refused), the pages are told they are seen again.
//! - **The computer goes to sleep.** What the host holds is saved: a battery that runs out in
//!   sleep, or a wake that never comes, loses nothing written before.
//!
//! The same window hears Windows change a setting, or the session move between this screen and
//! Remote Desktop: motion.rs reads Windows' Animation effects again then.
//!
//! Not heard: the process killed, the power cut. Those are what writing the user's own data at
//! once is for (docs/widget-data.md §5.3.8).

use tauri::{AppHandle, Manager};

use crate::state::AppState;

/// Saves what the host holds in memory: the key counts, the alarms, the AI usage read so far,
/// and the widgets' batched writes. A file another program holds for a moment is tried again.
fn save(app: &AppHandle) {
    let state = app.state::<AppState>();
    state.keys.save();
    state.alarms.flush();
    state.ai.save();
    // What widgets removed a moment ago stored goes to the trash before the save, as when Glyx
    // exits by itself (main.rs): Windows may end the process before that is reached, and their
    // keys then stayed in the data file, of no widget and in no trash.
    state.trash_due(true);
    for left in (0..3).rev() {
        match state.storage.flush() {
            Ok(()) => break,
            Err(e) if left == 0 => log::error!("widget data not saved before the session ended: {}", e.message),
            Err(_) => std::thread::sleep(std::time::Duration::from_millis(200)),
        }
    }
    // And what was just saved goes to the user's other computers, when the server answers.
    state.sync.flush(std::time::Duration::from_millis(1500));
    log::logger().flush();
}

/// The session is about to end: the pages hand over what they hold, then everything is saved.
fn before_end(app: &AppHandle) {
    tauri::async_runtime::block_on(crate::settle::pages(app));
    save(app);
}

#[cfg(windows)]
mod win {
    use std::sync::OnceLock;

    use tauri::AppHandle;
    use windows::core::w;
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::System::RemoteDesktop::{WTSRegisterSessionNotification, NOTIFY_FOR_THIS_SESSION};
    use windows::Win32::System::Shutdown::{ShutdownBlockReasonCreate, ShutdownBlockReasonDestroy};
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, RegisterClassW, TranslateMessage, MSG, PBT_APMSUSPEND, WINDOW_EX_STYLE, WM_ENDSESSION, WM_POWERBROADCAST,
        WM_QUERYENDSESSION, WM_SETTINGCHANGE, WM_WTSSESSION_CHANGE, WNDCLASSW, WS_EX_TOOLWINDOW, WS_POPUP,
    };

    /// The app, for the window procedure, which Windows calls with nothing of ours.
    static APP: OnceLock<AppHandle> = OnceLock::new();

    unsafe extern "system" fn proc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
        let Some(app) = APP.get() else {
            // SAFETY: the arguments are the ones Windows called this procedure with.
            return unsafe { DefWindowProcW(hwnd, msg, w, l) };
        };
        match msg {
            WM_QUERYENDSESSION => {
                // SAFETY: `hwnd` is this thread's own window, alive for as long as it is called;
                // the reason is a constant wide string.
                unsafe {
                    let _ = ShutdownBlockReasonCreate(hwnd, w!("Glyx is saving your data"));
                }
                super::before_end(app);
                // SAFETY: as above; the reason made a moment ago is taken back.
                unsafe {
                    let _ = ShutdownBlockReasonDestroy(hwnd);
                }
                LRESULT(1)
            }
            WM_ENDSESSION => {
                if w.0 != 0 {
                    super::save(app);
                    // The session does end: the secrets of widgets removed a moment ago go now,
                    // as at Glyx's own exit (main.rs). Their list is in memory alone, and they
                    // stayed in the credential store with no widget to name them.
                    crate::settings::delete_doomed_secrets(true);
                } else {
                    // Another program kept the session: the pages are seen again.
                    crate::settle::back(app);
                }
                LRESULT(0)
            }
            WM_SETTINGCHANGE => {
                crate::motion::check(app);
                LRESULT(0)
            }
            WM_WTSSESSION_CHANGE => {
                crate::motion::session_changed(app);
                LRESULT(0)
            }
            WM_POWERBROADCAST if w.0 as u32 == PBT_APMSUSPEND => {
                super::save(app);
                LRESULT(1)
            }
            // SAFETY: the arguments are the ones Windows called this procedure with.
            _ => unsafe { DefWindowProcW(hwnd, msg, w, l) },
        }
    }

    pub fn start(app: AppHandle) {
        if APP.set(app).is_err() {
            return;
        }
        let _ = std::thread::Builder::new().name("glyx-shutdown".into()).spawn(|| {
            // SAFETY: the class and the window are made, used and left on this one thread, which
            // runs their message loop until the process ends; `proc` is a window procedure with
            // the signature Windows asks for, and the strings are constants.
            unsafe {
                let Ok(module) = GetModuleHandleW(None) else { return };
                let class = WNDCLASSW { lpfnWndProc: Some(proc), hInstance: module.into(), lpszClassName: w!("GlyxSessionEnd"), ..Default::default() };
                RegisterClassW(&class);
                // A top-level window, never shown: a message-only one is not asked about the
                // session. A tool window, so it is in no taskbar and no Alt+Tab.
                let Ok(hwnd) = CreateWindowExW(WINDOW_EX_STYLE(WS_EX_TOOLWINDOW.0), w!("GlyxSessionEnd"), w!("Glyx"), WS_POPUP, 0, 0, 0, 0, None, None, Some(module.into()), None) else {
                    log::warn!("cannot hear Windows shutting down: what pages hold then is not saved");
                    return;
                };
                // The session moving to or from Remote Desktop (motion.rs).
                if let Err(e) = WTSRegisterSessionNotification(hwnd, NOTIFY_FOR_THIS_SESSION) {
                    log::warn!("cannot hear the session move to or from Remote Desktop: {e}");
                }
                let mut msg = MSG::default();
                while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            }
        });
    }
}

/// Starts hearing the end of the session and sleep. Once, by main.rs.
pub fn start(app: AppHandle) {
    #[cfg(windows)]
    win::start(app);
    #[cfg(not(windows))]
    let _ = (app, before_end as fn(&AppHandle), save as fn(&AppHandle));
}
