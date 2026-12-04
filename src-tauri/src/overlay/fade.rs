//! While the pills let clicks through, the one under the pointer fades, with its halo, so the
//! window under it shows and it is plain that a click there goes through to that window. Click-
//! through pills get no mouse messages, so a timer on the overlay's host window looks where the
//! pointer is; it runs only while click-through is on.

use std::cell::Cell;

use windows::Win32::Foundation::{COLORREF, HWND, POINT, RECT};
use windows::Win32::Graphics::Gdi::{AC_SRC_ALPHA, AC_SRC_OVER, BLENDFUNCTION};
use windows::Win32::UI::WindowsAndMessaging::{GetCursorPos, GetWindowRect, IsWindowVisible, KillTimer, SetTimer, UpdateLayeredWindow, ULW_ALPHA};

/// The host window's timer id for this (the overlay's others are 1 and 2).
pub const TIMER: usize = 3;
/// How often it looks, in ms: quick enough to fade as the pointer arrives.
const EVERY_MS: u32 = 120;
/// How much of a faded pill shows, of 255.
const FADED: u8 = 70;

thread_local! {
    /// The pill faded now (its handle as a number), 0 for none.
    static FADED_PILL: Cell<isize> = const { Cell::new(0) };
}

/// Starts looking when click-through is on, stops and gives the faded pill back when it is off.
/// `halo` finds a pill's halo window.
pub unsafe fn run(host: HWND, on: bool, halo: impl Fn(HWND) -> Option<HWND>) {
    // SAFETY: a timer of the host window, which lives as long as the overlay thread.
    unsafe {
        if on {
            let _ = SetTimer(Some(host), TIMER, EVERY_MS, None);
        } else {
            let _ = KillTimer(Some(host), TIMER);
        }
    }
    if !on {
        let was = FADED_PILL.replace(0);
        if was != 0 {
            let pill = HWND(was as *mut _);
            // SAFETY: a pill window of this thread, or one destroyed since, which the call refuses.
            unsafe { show(pill, halo(pill), 255) };
        }
    }
}

/// The timer's tick: fades the pill under the pointer, if any, and shows the one before in full.
/// A pill drawn again in the meantime (UpdateLayeredWindow at full opacity) is faded again here.
pub unsafe fn tick(pills: &[HWND], halo: impl Fn(HWND) -> Option<HWND>) {
    let mut at = POINT::default();
    // SAFETY: fills a point on this stack.
    if unsafe { GetCursorPos(&mut at) }.is_err() {
        return;
    }
    let under = pills.iter().copied().find(|&h| {
        let mut r = RECT::default();
        // SAFETY: pill windows of this thread; a rectangle on this stack.
        let placed = unsafe { IsWindowVisible(h).as_bool() && GetWindowRect(h, &mut r).is_ok() };
        placed
            && (r.left..r.right).contains(&at.x)
            && (r.top..r.bottom).contains(&at.y)
    });
    let was = FADED_PILL.replace(under.map_or(0, |h| h.0 as isize));
    if was != 0 && Some(was) != under.map(|h| h.0 as isize) {
        let pill = HWND(was as *mut _);
        // SAFETY: as in `run`.
        unsafe { show(pill, halo(pill), 255) };
    }
    if let Some(pill) = under {
        // SAFETY: as in `run`.
        unsafe { show(pill, halo(pill), FADED) };
    }
}

/// Sets how much of a pill and its halo shows, keeping their pixels (no new content given).
unsafe fn show(pill: HWND, halo: Option<HWND>, alpha: u8) {
    let blend = BLENDFUNCTION { BlendOp: AC_SRC_OVER as u8, BlendFlags: 0, SourceConstantAlpha: alpha, AlphaFormat: AC_SRC_ALPHA as u8 };
    for hwnd in std::iter::once(pill).chain(halo) {
        // SAFETY: a layered window drawn with UpdateLayeredWindow; only its blend changes.
        let _ = unsafe { UpdateLayeredWindow(hwnd, None, None, None, None, None, COLORREF(0), Some(&blend), ULW_ALPHA) };
    }
}
