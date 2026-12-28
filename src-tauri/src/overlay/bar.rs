//! A pill dropped on the taskbar: where it sits there, and staying in front of it. Both are
//! always-on-top windows, and Windows brings the taskbar to the front each time it is clicked. So
//! a pill there is owned by the taskbar: Windows keeps an owned window in front of its owner, with
//! no moment between when the taskbar covers it (put back in front after the fact, it blinked).
//! A window goes with its owner: when Explorer ends, the overlay makes the pill again (mod.rs
//! WM_NCDESTROY) and it is given to the new taskbar here.

use super::*;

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

/// The taskbar of the screen `pill` is on: the main one, or another screen's.
unsafe fn taskbar_of(pill: HWND) -> Option<HWND> {
    // SAFETY: only looks for windows by their class and asks which screen they are on.
    unsafe {
        let screen = MonitorFromWindow(pill, MONITOR_DEFAULTTONEAREST);
        let here = |h: &HWND| MonitorFromWindow(*h, MONITOR_DEFAULTTONEAREST) == screen;
        if let Some(main) = FindWindowW(w!("Shell_TrayWnd"), None).ok().filter(here) {
            return Some(main);
        }
        let mut last = None;
        while let Ok(next) = FindWindowExW(None, last, w!("Shell_SecondaryTrayWnd"), None) {
            if here(&next) {
                return Some(next);
            }
            last = Some(next);
        }
        None
    }
}

/// Gives `pill` to the taskbar it is on, or takes it back when it is `on` none. Nothing while it
/// is dragged: the drop settles it.
pub unsafe fn own(pill: HWND, on: bool) {
    if dragged_to(pill).is_some() {
        return;
    }
    // SAFETY: a pill window of this thread, given an owner that is a window or none.
    unsafe {
        let owner = if on { taskbar_of(pill) } else { None };
        if owner != GetWindow(pill, GW_OWNER).ok() {
            SetWindowLongPtrW(pill, GWLP_HWNDPARENT, owner.map_or(0, |h| h.0 as isize));
            // A new owner does not order them by itself.
            let _ = SetWindowPos(pill, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
    }
}

/// The pills whose place is on the taskbar.
pub fn pills() -> Vec<HWND> {
    let all = LOCAL.with_borrow(|l| l.windows.clone());
    let s = global().shared.lock().unwrap();
    all.into_iter().filter(|(n, _)| s.prefs.pills.get(n).is_some_and(|p| p.bar)).map(|(_, h)| h).collect()
}
