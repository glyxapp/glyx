//! Where a pill goes: its saved spot, on the taskbar (bar.rs) or its place in the stack; under the
//! pointer while it is dragged; and the spot a drop saves. Part of the overlay thread's module
//! (mod.rs `imp`), whose state it reads.

use super::*;

pub(super) fn work_area(pt: POINT, flags: MONITOR_FROM_FLAGS) -> RECT {
    monitor(pt, flags).1
}

/// The whole of the monitor at `pt`, and its work area (all but the taskbar).
pub(super) fn monitor(pt: POINT, flags: MONITOR_FROM_FLAGS) -> (RECT, RECT) {
    // SAFETY: the monitor's info is written into a struct on this stack that says its own
    // size; a monitor gone meanwhile fails and leaves the empty rectangle.
    unsafe {
        let mon = MonitorFromPoint(pt, flags);
        let mut mi = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
        let _ = GetMonitorInfoW(mon, &mut mi);
        (mi.rcMonitor, mi.rcWork)
    }
}

/// After a drag: onto the taskbar when dropped over it, else snap to edges within 24 px; and
/// remember which side the pill hugs.
pub(super) unsafe fn snap_and_save(hwnd: HWND, name: &str, g: &Global) {
    let mut r = RECT::default();
    let _ = GetWindowRect(hwnd, &mut r);
    let (w, h) = (r.right - r.left, r.bottom - r.top);
    let middle = r.top + h / 2;
    let (screen, work) = monitor(POINT { x: r.left + w / 2, y: middle }, MONITOR_DEFAULTTONEAREST);
    let on_bar = bar::top(&screen, &work, middle, h).filter(|_| bar::over(&screen, &work, middle));
    let (near, margin) = (scale(hwnd, 24), scale(hwnd, 12));
    let mut x = r.left.clamp(work.left, (work.right - w).max(work.left));
    let mut y = r.top.clamp(work.top, (work.bottom - h).max(work.top));
    if x - work.left < near {
        x = work.left + margin;
    } else if work.right - (x + w) < near {
        x = work.right - margin - w;
    }
    if y - work.top < near {
        y = work.top + margin;
    } else if work.bottom - (y + h) < near {
        y = work.bottom - margin - h;
    }
    if let Some(top) = on_bar {
        (x, y) = (r.left.clamp(screen.left, (screen.right - w).max(screen.left)), top);
    }
    let right = x + w / 2 > (work.left + work.right) / 2;
    let mut s = g.shared.lock().unwrap();
    s.prefs.pills.insert(name.to_string(), Spot { pos: (if right { x + w } else { x }, y), right, bar: on_bar.is_some() });
    save_prefs(g, &s.prefs);
}

/// Where the pill is now while it is being dragged: a refresh meanwhile (a new label) leaves it
/// under the pointer.
pub(super) fn dragged_to(hwnd: HWND) -> Option<POINT> {
    LOCAL.with_borrow(|l| l.drag).filter(|d| d.hwnd == hwnd && d.moved)?;
    let mut r = RECT::default();
    // SAFETY: fills a rectangle on this stack; a handle that names no window fails.
    unsafe { GetWindowRect(hwnd, &mut r) }.ok()?;
    Some(POINT { x: r.left, y: r.top })
}

/// Top-left corner for a `w`×`h` pill: its saved spot, else `offset` px into the stack that
/// starts at the configured corner, kept inside the work area of its monitor, or on its taskbar.
pub(super) fn place(hwnd: HWND, snap: &Snap, w: i32, h: i32) -> POINT {
    let margin = scale(hwnd, 16);
    let offset = snap.offset;
    let (x, y) = match snap.spot {
        Some(spot) => (if spot.right { spot.pos.0 - w } else { spot.pos.0 }, spot.pos.1),
        None => {
            let work = work_area(POINT::default(), MONITOR_DEFAULTTOPRIMARY);
            let corner = snap.cfg.corner.as_str();
            let step = offset;
            let x = if corner.ends_with("left") { work.left + margin } else { work.right - margin - w };
            let y = if corner.starts_with("bottom") { work.bottom - margin - h - step } else { work.top + margin + step };
            (x, y)
        }
    };
    let middle = y + h / 2;
    let (screen, work) = monitor(POINT { x: x + w / 2, y: middle }, MONITOR_DEFAULTTONEAREST);
    if let Some(top) = snap.spot.filter(|s| s.bar).and_then(|_| bar::top(&screen, &work, middle, h)) {
        return POINT { x: x.clamp(screen.left, (screen.right - w).max(screen.left)), y: top };
    }
    POINT { x: x.clamp(work.left, (work.right - w).max(work.left)), y: y.clamp(work.top, (work.bottom - h).max(work.top)) }
}
