//! A pill dropped on the taskbar: where it sits there, and staying in front of it. Both are
//! always-on-top windows and Windows brings the taskbar to the front when it is clicked, so while
//! a pill is on it the overlay looks when the front window changes, and a few times a second for
//! what that misses.

use std::cell::Cell;

use windows::Win32::Foundation::{HWND, RECT};
use windows::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
use windows::Win32::UI::WindowsAndMessaging::{
    GetClassNameW, GetWindow, IsWindowVisible, KillTimer, SetTimer, SetWindowPos, EVENT_SYSTEM_FOREGROUND, GW_HWNDPREV, HWND_TOPMOST, SWP_NOACTIVATE,
    SWP_NOMOVE, SWP_NOSIZE, WINEVENT_OUTOFCONTEXT,
};

/// The host window's timer id for this (the overlay's others are 1 to 3).
pub const TIMER: usize = 4;
const EVERY_MS: u32 = 200;

thread_local! {
    static HOOK: Cell<HWINEVENTHOOK> = const { Cell::new(HWINEVENTHOOK(std::ptr::null_mut())) };
}

/// Whether a pill whose middle is at `middle` (y) is over the taskbar: past the work area, on a
/// side the taskbar takes.
pub fn over(screen: &RECT, work: &RECT, middle: i32) -> bool {
    (work.bottom < screen.bottom && middle >= work.bottom) || (work.top > screen.top && middle < work.top)
}

/// The top of a pill `h` high on the taskbar: midway across it, or from the screen's edge when it
/// is taller. None when the screen has no taskbar at its top or bottom (one that hides itself).
pub fn top(screen: &RECT, work: &RECT, middle: i32, h: i32) -> Option<i32> {
    let below = work.bottom < screen.bottom;
    let above = work.top > screen.top;
    if below && (!above || middle > (screen.top + screen.bottom) / 2) {
        Some(screen.bottom - h - ((screen.bottom - work.bottom - h) / 2).max(0))
    } else if above {
        Some(screen.top + ((work.top - screen.top - h) / 2).max(0))
    } else {
        None
    }
}

/// Starts looking while a pill is on the taskbar, and stops when none is.
pub unsafe fn run(host: HWND, on: bool) {
    let hook = HOOK.get();
    // SAFETY: a timer of the host window and a hook of this thread, whose message loop calls
    // `front_changed`, a function that lives as long as the process.
    unsafe {
        if on && hook.is_invalid() {
            let _ = SetTimer(Some(host), TIMER, EVERY_MS, None);
            HOOK.set(SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, None, Some(front_changed), 0, 0, WINEVENT_OUTOFCONTEXT));
        } else if !on {
            let _ = KillTimer(Some(host), TIMER);
            if !hook.is_invalid() {
                let _ = UnhookWinEvent(hook);
                HOOK.set(HWINEVENTHOOK::default());
            }
        }
    }
}

unsafe extern "system" fn front_changed(_: HWINEVENTHOOK, _: u32, _: HWND, _: i32, _: i32, _: u32, _: u32) {
    // SAFETY: called on the overlay's thread, by its message loop.
    unsafe { super::keep_over_taskbar() };
}

/// Puts `pill` back in front when the taskbar is over it (its halo, owned, goes with it).
pub unsafe fn keep(pill: HWND) {
    // SAFETY: a pill window of this thread; the others are only asked for their class.
    unsafe {
        if !IsWindowVisible(pill).as_bool() {
            return;
        }
        let mut at = pill;
        // Only always-on-top windows are in front of it: a few. Bounded, as the order may change
        // meanwhile.
        for _ in 0..200 {
            let Ok(next) = GetWindow(at, GW_HWNDPREV) else { return };
            at = next;
            let mut name = [0u16; 32];
            let n = GetClassNameW(at, &mut name).max(0) as usize;
            if matches!(String::from_utf16_lossy(&name[..n]).as_str(), "Shell_TrayWnd" | "Shell_SecondaryTrayWnd") && IsWindowVisible(at).as_bool() {
                let _ = SetWindowPos(pill, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
                return;
            }
        }
    }
}
