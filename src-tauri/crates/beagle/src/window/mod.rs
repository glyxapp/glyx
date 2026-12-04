//! The pet's thread (interact.md ORD, CUR-5..9, MENU, WIN-1..5; draw.md DRAW-34, LOOP-1/2):
//! a hidden message window, a tick pacer at the display rate (about 60 Hz), the tick (input -> brain -> render -> layered windows),
//! cursor polling, the popup menu, monitor / work-area / DPI changes, hiding in full screen.
//! Owner: task WINDOW (all of window/, ../lib.rs, examples/beagle.rs).
//!
//! The state ([`host::Pet`]) lives in a thread-local `RefCell` on the pet's thread. Window procs
//! borrow it with `try_borrow_mut` and never hold the borrow across anything that dispatches
//! messages (the menu's modal loop, `SetCapture` / `ReleaseCapture`, `DestroyWindow`): those run
//! from [`host::After`] once the borrow is dropped. A message that finds the state busy (sent
//! re-entrantly) is deferred. Every proc catches panics: one logs, then the pet closes.

mod desktop;
mod dump;
mod host;
mod menu;
mod pacer;
mod surface;

use std::any::Any;
use std::cell::{Cell, RefCell};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicIsize, Ordering};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::{SystemTime, UNIX_EPOCH};

use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{ERROR_CLASS_ALREADY_EXISTS, GetLastError, HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::HiDpi::{SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetCapture, ReleaseCapture, SetCapture};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, EndMenu, GetMessagePos, GetMessageW, KillTimer, PostMessageW,
    PostQuitMessage, RegisterClassW, SetTimer, TranslateMessage, UnregisterClassW, HTCLIENT, MA_NOACTIVATE, MSG, SPI_SETWORKAREA,
    WINDOW_EX_STYLE, WM_ACTIVATEAPP, WM_APP, WM_CANCELMODE, WM_CAPTURECHANGED, WM_CLOSE, WM_DISPLAYCHANGE, WM_DPICHANGED,
    WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEACTIVATE, WM_MOUSEMOVE, WM_RBUTTONUP, WM_SETCURSOR, WM_SETTINGCHANGE, WM_TIMER, WNDCLASSW,
    WNDPROC, WS_POPUP,
};

use super::assets;
use super::brain::{Brain, BrainApi};
use super::events::{Command, CursorShape, MenuReq};
use super::render::text::GdiMeasure;
use super::render::Renderer;
use super::{BrainFactory, Config};
use host::{After, Pet};

/// The class of the layered surfaces (surface.rs).
const SURFACE_CLASS: PCWSTR = w!("GlyxBeagleSurface");
/// The class of the hidden message window.
const HOST_CLASS: PCWSTR = w!("GlyxBeagleHost");

/// Posted by the pacer once per display frame.
const WM_APP_TICK: u32 = WM_APP + 0x0B1;
/// Posted by `wake`: commands are queued.
const WM_APP_CMD: u32 = WM_APP + 0x0B2;
/// Close on the next message (after a panic, or retried while the state was busy).
const WM_APP_CLOSE: u32 = WM_APP + 0x0B3;
/// The 1.5 s check: display, full screen, z-order.
const CHECK_TIMER: usize = 1;
const CHECK_MS: u32 = 1500;

thread_local! {
    static PET: RefCell<Option<Pet>> = const { RefCell::new(None) };
    /// The message window, 0 when none.
    static HOST: Cell<isize> = const { Cell::new(0) };
    /// The pacer's "tick handled" flag, reachable without the state.
    static TICKER: RefCell<Option<pacer::Ticker>> = const { RefCell::new(None) };
    /// The last shape the brain asked for, for `WM_SETCURSOR` (which must not need the state).
    static CURSOR: Cell<CursorShape> = const { Cell::new(CursorShape::Arrow) };
    /// `TrackPopupMenu` is running: no capture changes or cursor shapes from nested ticks.
    static IN_MENU: Cell<bool> = const { Cell::new(false) };
    /// A release arrived while the state was busy: applied at the next tick.
    static DEFERRED_UP: Cell<bool> = const { Cell::new(false) };
    static CLOSING: Cell<bool> = const { Cell::new(false) };
}

/// The started thread and its message window (for `wake`).
pub struct Spawned {
    pub thread: JoinHandle<()>,
    pub hwnd: Arc<AtomicIsize>,
}

/// Spawns the pet's thread and waits until it is up (assets loaded, windows created) or failed.
pub fn spawn(cfg: Config, rx: Receiver<Command>) -> Result<Spawned, String> {
    let hwnd = Arc::new(AtomicIsize::new(0));
    let published = hwnd.clone();
    let (ready_tx, ready_rx) = sync_channel(1);
    let thread = std::thread::Builder::new()
        .name("glyx-beagle".into())
        .spawn(move || thread_main(cfg, rx, published, ready_tx))
        .map_err(|e| format!("beagle thread: {e}"))?;
    match ready_rx.recv() {
        Ok(Ok(())) => Ok(Spawned { thread, hwnd }),
        Ok(Err(e)) => {
            let _ = thread.join();
            Err(e)
        }
        Err(_) => {
            let _ = thread.join();
            Err("beagle: the pet's thread ended while starting".into())
        }
    }
}

/// Wakes the thread to read its command queue (PostMessageW to `hwnd`; 0 = closed: nothing).
pub fn wake(hwnd: isize) {
    if hwnd != 0 {
        // SAFETY: posting to a window of another thread; a destroyed window just fails.
        unsafe {
            let _ = PostMessageW(Some(HWND(hwnd as *mut _)), WM_APP_CMD, WPARAM(0), LPARAM(0));
        }
    }
}

fn thread_main(cfg: Config, rx: Receiver<Command>, published: Arc<AtomicIsize>, ready: SyncSender<Result<(), String>>) {
    let Config { assets, hide_fullscreen, stats, on_exit, dump, brain } = cfg;
    // SAFETY: COM and the DPI context for this thread only; undone at the end.
    let com = unsafe {
        SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok()
    };
    // The catch_unwind guards here help only in a build that unwinds (dev, tests, examples): the
    // release profile aborts on panic, and main.rs's panic hook logs it before the process ends.
    let started = catch_unwind(AssertUnwindSafe(|| init(&assets, hide_fullscreen, stats, dump, brain, rx, &published)))
        .unwrap_or_else(|e| Err(format!("beagle: panic while starting: {}", panic_text(&*e))));
    match started {
        Ok(()) => {
            let _ = ready.send(Ok(()));
            run_loop();
            teardown();
            unregister();
            if let Some(f) = on_exit {
                if let Err(e) = catch_unwind(AssertUnwindSafe(f)) {
                    log::error!("beagle: panic in on_exit: {}", panic_text(&*e));
                }
            }
        }
        Err(e) => {
            teardown();
            unregister();
            let _ = ready.send(Err(e));
        }
    }
    if com {
        // SAFETY: pairs the successful CoInitializeEx above.
        unsafe { CoUninitialize() };
    }
}

/// Assets, renderer, brain, classes, the message window and the pacer (LOOP-2: nothing shows yet).
fn init(
    dir: &Path,
    hide_fullscreen: bool,
    stats: bool,
    dump: Option<PathBuf>,
    brain: Option<BrainFactory>,
    rx: Receiver<Command>,
    published: &Arc<AtomicIsize>,
) -> Result<(), String> {
    CLOSING.set(false);
    let assets = assets::load(dir)?;
    let meta = assets.meta.clone();
    let mon = desktop::primary();
    let renderer = Renderer::new(assets, mon.dpr)?;
    let seed = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos() as u64).unwrap_or(0x5EED);
    let (screen, text) = (desktop::screen(&mon), Box::new(GdiMeasure::new()?));
    let brain: Box<dyn BrainApi> = match brain {
        Some(make) => make(meta, screen, text, seed, 0.0)?,
        None => Box::new(Brain::new(meta, screen, text, seed, 0.0)),
    };
    register(SURFACE_CLASS, Some(surface_proc))?;
    register(HOST_CLASS, Some(host_proc))?;
    // SAFETY: a hidden top-level popup on this thread (never shown); top-level so that it gets
    // WM_DISPLAYCHANGE and WM_SETTINGCHANGE broadcasts (a message-only window would not).
    let host = unsafe {
        let module = GetModuleHandleW(None).map_err(|e| format!("GetModuleHandleW: {e}"))?;
        CreateWindowExW(WINDOW_EX_STYLE(0), HOST_CLASS, w!("Glyx Beagle"), WS_POPUP, 0, 0, 0, 0, None, None, Some(module.into()), None)
    }
    .map_err(|e| format!("beagle: CreateWindowExW (host): {e}"))?;
    let raw = host.0 as isize;
    HOST.set(raw);
    let pacer = pacer::Pacer::start(raw, WM_APP_TICK)?;
    TICKER.set(Some(pacer.ticker()));
    // SAFETY: a timer on our own window.
    unsafe { SetTimer(Some(host), CHECK_TIMER, CHECK_MS, None) };
    let mut pet = Pet::new(brain, renderer, mon, rx, pacer, published.clone(), hide_fullscreen);
    pet.log_stats(stats);
    pet.set_dump(dump);
    PET.set(Some(pet));
    published.store(raw, Ordering::Release);
    log::info!("beagle: started on {:?} at scale {}", mon.rect, mon.dpr);
    Ok(())
}

fn register(name: PCWSTR, proc_: WNDPROC) -> Result<(), String> {
    // SAFETY: a class with static strings and a proc that lives for the program.
    unsafe {
        let module = GetModuleHandleW(None).map_err(|e| format!("GetModuleHandleW: {e}"))?;
        // No CS_DBLCLKS: a quick second click is a second button down (IN-5).
        let class = WNDCLASSW { lpfnWndProc: proc_, hInstance: module.into(), lpszClassName: name, ..Default::default() };
        if RegisterClassW(&class) == 0 && GetLastError() != ERROR_CLASS_ALREADY_EXISTS {
            return Err(format!("beagle: RegisterClassW: {:?}", GetLastError()));
        }
    }
    Ok(())
}

fn unregister() {
    // SAFETY: fails harmlessly while another pet still has windows of the class.
    unsafe {
        if let Ok(module) = GetModuleHandleW(None) {
            let _ = UnregisterClassW(SURFACE_CLASS, Some(module.into()));
            let _ = UnregisterClassW(HOST_CLASS, Some(module.into()));
        }
    }
}

fn run_loop() {
    let mut msg = MSG::default();
    // SAFETY: the standard loop of this thread's windows.
    unsafe {
        while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }
}

/// Runs `f` on the state when it is there and free; None otherwise (absent or busy).
fn with_pet<T>(f: impl FnOnce(&mut Pet) -> T) -> Option<T> {
    PET.with(|p| p.try_borrow_mut().ok().and_then(|mut g| g.as_mut().map(f)))
}

fn post(msg: u32) {
    let host = HOST.get();
    if host != 0 {
        // SAFETY: posting to our own window.
        unsafe {
            let _ = PostMessageW(Some(HWND(host as *mut _)), msg, WPARAM(0), LPARAM(0));
        }
    }
}

fn panic_text(e: &(dyn Any + Send)) -> String {
    e.downcast_ref::<&str>().map(|s| s.to_string()).or_else(|| e.downcast_ref::<String>().cloned()).unwrap_or_else(|| "?".into())
}

/// Calls a proc body, turning a panic into a log line and a close (it must not unwind into Win32).
/// Only in a build that unwinds: a release build aborts on panic, logged by main.rs's panic hook.
fn guarded(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM, body: fn(HWND, u32, WPARAM, LPARAM) -> Option<LRESULT>) -> LRESULT {
    match catch_unwind(AssertUnwindSafe(|| body(hwnd, msg, wp, lp))) {
        Ok(Some(r)) => r,
        // SAFETY: the default handling of our own window's message.
        Ok(None) => unsafe { DefWindowProcW(hwnd, msg, wp, lp) },
        Err(e) => {
            log::error!("beagle: panic on message {msg:#x}: {}", panic_text(&*e));
            CLOSING.set(true);
            post(WM_APP_CLOSE);
            LRESULT(0)
        }
    }
}

unsafe extern "system" fn host_proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    guarded(hwnd, msg, wp, lp, host_msg)
}

unsafe extern "system" fn surface_proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    guarded(hwnd, msg, wp, lp, surface_msg)
}

fn host_msg(_hwnd: HWND, msg: u32, wp: WPARAM, _lp: LPARAM) -> Option<LRESULT> {
    match msg {
        WM_APP_TICK => tick(),
        WM_APP_CMD => {
            if CLOSING.get() {
                return Some(LRESULT(0));
            }
            match with_pet(|p| p.commands()) {
                Some(a) => apply(a),
                // Busy (sent re-entrantly): try again from the queue.
                None if PET.with(|p| p.try_borrow().is_err()) => post(WM_APP_CMD),
                None => {}
            }
        }
        WM_APP_CLOSE | WM_CLOSE => close(),
        WM_TIMER if wp.0 == CHECK_TIMER => {
            if let Some(a) = with_pet(|p| p.check()) {
                apply(a);
            }
        }
        WM_DISPLAYCHANGE | WM_DPICHANGED => {
            with_pet(|p| p.display());
        }
        WM_SETTINGCHANGE => {
            if wp.0 == SPI_SETWORKAREA.0 as usize {
                with_pet(|p| p.display());
            }
            return None;
        }
        WM_ACTIVATEAPP => {
            if wp.0 == 0 {
                up();
            }
            return None;
        }
        _ => return None,
    }
    Some(LRESULT(0))
}

fn surface_msg(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> Option<LRESULT> {
    match msg {
        WM_MOUSEACTIVATE => return Some(LRESULT(MA_NOACTIVATE as isize)),
        WM_LBUTTONDOWN => {
            if let Some((pressing, shape)) = with_pet(|p| p.down(message_pos())) {
                CURSOR.set(shape);
                desktop::set_cursor(shape);
                if pressing {
                    // SAFETY: our own window; WM_CAPTURECHANGED may come back re-entrantly (no borrow held).
                    unsafe { SetCapture(hwnd) };
                }
            }
        }
        WM_MOUSEMOVE => {
            // Captured: no WM_SETCURSOR arrives, so the shape is set here (CUR-9).
            if let Some(Some(shape)) = with_pet(|p| p.moved(message_pos())) {
                CURSOR.set(shape);
                desktop::set_cursor(shape);
            }
        }
        WM_LBUTTONUP => {
            up();
            release_capture();
        }
        WM_CAPTURECHANGED => up(),
        WM_CANCELMODE => {
            up();
            return None;
        }
        WM_ACTIVATEAPP => {
            if wp.0 == 0 {
                up();
            }
            return None;
        }
        WM_RBUTTONUP => {
            with_pet(|p| p.right_click(message_pos()));
        }
        WM_SETCURSOR => {
            if (lp.0 & 0xffff) as u32 != HTCLIENT {
                return None;
            }
            desktop::set_cursor(CURSOR.get());
            return Some(LRESULT(1));
        }
        _ => return None,
    }
    Some(LRESULT(0))
}

/// Screen position (physical px) of the mouse when the current message was posted.
fn message_pos() -> (i32, i32) {
    // SAFETY: no arguments.
    let pos = unsafe { GetMessagePos() };
    ((pos & 0xffff) as u16 as i16 as i32, (pos >> 16) as u16 as i16 as i32)
}

/// Release (IN-8), now or at the next tick when the state is busy.
fn up() {
    if with_pet(|p| p.up()).is_none() {
        DEFERRED_UP.set(true);
    }
}

fn release_capture() {
    // SAFETY: GetCapture only sees this thread's windows; releasing sends WM_CAPTURECHANGED
    // (handled without a held borrow).
    unsafe {
        if !GetCapture().is_invalid() {
            let _ = ReleaseCapture();
        }
    }
}

fn tick() {
    TICKER.with_borrow(|t| {
        if let Some(t) = t {
            t.ticked();
        }
    });
    if CLOSING.get() {
        return;
    }
    let after = with_pet(|p| {
        if DEFERRED_UP.take() {
            p.up();
        }
        p.tick()
    });
    if let Some(a) = after {
        apply(a);
    }
}

/// The steps that may dispatch messages, with no borrow held.
fn apply(a: After) {
    if a.close {
        close();
        return;
    }
    let in_menu = IN_MENU.get();
    if a.input || a.release {
        CURSOR.set(a.cursor);
    }
    if a.input && !in_menu {
        desktop::set_cursor(a.cursor);
    }
    if a.release && !in_menu {
        release_capture();
    }
    if let Some(req) = a.menu {
        if !in_menu {
            show_menu(&req);
        }
    }
}

/// MENU-2: the native popup at the cursor; the pick goes back to the brain (MENU-5).
fn show_menu(req: &MenuReq) {
    let Some((x, y)) = desktop::cursor_px() else { return };
    IN_MENU.set(true);
    with_pet(|p| p.set_menu_open(true));
    let pick = menu::popup(HOST.get(), &req.items, x, y);
    IN_MENU.set(false);
    with_pet(|p| p.set_menu_open(false));
    if let Some(id) = pick {
        with_pet(|p| p.menu_pick(id));
    }
}

/// Closes the pet: stops the pacer, destroys the windows, ends the message loop.
fn close() {
    CLOSING.set(true);
    if IN_MENU.get() {
        // Let TrackPopupMenu return first; the close comes back from the queue.
        // SAFETY: ends this thread's menu loop.
        unsafe {
            let _ = EndMenu();
        }
        post(WM_APP_CLOSE);
        return;
    }
    if PET.with(|p| p.try_borrow().is_err()) {
        post(WM_APP_CLOSE);
        return;
    }
    let host = HOST.get();
    teardown();
    if host != 0 {
        // SAFETY: ends this thread's loop.
        unsafe { PostQuitMessage(0) };
    }
}

/// Idempotent cleanup on this thread: state (pacer, surfaces), capture, the message window.
fn teardown() {
    let pet = PET.with(|p| p.try_borrow_mut().ok().and_then(|mut g| g.take()));
    let had = pet.is_some();
    if let Some(pet) = pet {
        pet.unpublish();
        // Pacer joined, surfaces destroyed: with no borrow held.
        drop(pet);
    }
    TICKER.set(None);
    release_capture();
    let host = HOST.replace(0);
    if host != 0 {
        let hwnd = HWND(host as *mut _);
        // SAFETY: our own window, destroyed on its thread.
        unsafe {
            let _ = KillTimer(Some(hwnd), CHECK_TIMER);
            let _ = DestroyWindow(hwnd);
        }
    }
    if had {
        log::info!("beagle: closed");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_assets_folder_fails_before_any_window() {
        let (_tx, rx) = std::sync::mpsc::channel();
        let cfg = Config { assets: "no/such/beagle/folder".into(), hide_fullscreen: false, stats: false, on_exit: None, dump: None, brain: None };
        let err = spawn(cfg, rx).err().expect("start must fail");
        assert!(err.contains("beagle.json"), "{err}");
    }
}
