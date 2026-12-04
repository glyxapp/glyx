//! The desktop around the pet: the primary monitor, its work area and scale, world <-> physical px,
//! the cursor and primary button, full-screen apps, local time, cursor shapes. Owner: task WINDOW.

use std::time::{SystemTime, UNIX_EPOCH};

use windows::core::w;
use windows::Win32::Foundation::POINT;
use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTOPRIMARY};
use windows::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_DWORD};
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
use windows::Win32::UI::Shell::{SHQueryUserNotificationState, QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN};
use windows::Win32::UI::WindowsAndMessaging::{
    GetCursorPos, GetSystemMetrics, LoadCursorW, SetCursor, IDC_ARROW, IDC_HAND, IDC_SIZEALL, SM_SWAPBUTTON,
};

use super::super::events::CursorShape;
use super::super::scene::Screen;

/// The primary monitor in physical px.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Monitor {
    /// `[left, top, right, bottom]`.
    pub rect: [i32; 4],
    pub work: [i32; 4],
    pub dpr: f64,
}

impl Monitor {
    /// The monitor's top-left in physical screen px (where world (0, 0) is).
    pub fn origin(&self) -> (i32, i32) {
        (self.rect[0], self.rect[1])
    }
}

/// `MonitorFromPoint((0,0), PRIMARY)`, `GetMonitorInfoW`, `GetDpiForMonitor`.
pub fn primary() -> Monitor {
    let mut mi = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
    let mut dpi = (96u32, 96u32);
    // SAFETY: plain Win32 queries writing into locals.
    let ok = unsafe {
        let mon = MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY);
        let ok = GetMonitorInfoW(mon, &mut mi).as_bool();
        if GetDpiForMonitor(mon, MDT_EFFECTIVE_DPI, &mut dpi.0, &mut dpi.1).is_err() {
            dpi = (96, 96);
        }
        ok
    };
    if !ok {
        log::warn!("beagle: GetMonitorInfoW failed, assuming 1920 x 1080");
        return Monitor { rect: [0, 0, 1920, 1080], work: [0, 0, 1920, 1040], dpr: 1.0 };
    }
    let r = |r: windows::Win32::Foundation::RECT| [r.left, r.top, r.right, r.bottom];
    Monitor { rect: r(mi.rcMonitor), work: r(mi.rcWork), dpr: dpi.0.max(1) as f64 / 96.0 }
}

/// World geometry (CLIPS-10): `w, h` logical, `floor_y = min(h, (work.bottom - rect.top) / dpr) - 2`.
pub fn screen(m: &Monitor) -> Screen {
    let w = (m.rect[2] - m.rect[0]) as f64 / m.dpr;
    let h = (m.rect[3] - m.rect[1]) as f64 / m.dpr;
    let floor = ((m.work[3] - m.rect[1]) as f64 / m.dpr).min(h);
    Screen { w, h, floor_y: floor - 2.0 }
}

/// Physical screen px -> world px (interact.md §0).
pub fn to_world(m: &Monitor, x: i32, y: i32) -> (f64, f64) {
    ((x - m.rect[0]) as f64 / m.dpr, (y - m.rect[1]) as f64 / m.dpr)
}

/// The cursor in physical screen px.
pub fn cursor_px() -> Option<(i32, i32)> {
    let mut p = POINT::default();
    // SAFETY: writes into a local.
    unsafe { GetCursorPos(&mut p) }.ok().map(|_| (p.x, p.y))
}

/// `GetCursorPos` in world px (CUR-5). Off the primary monitor: outside `[0, W) x [0, H)`, as is.
pub fn cursor(m: &Monitor) -> Option<(f64, f64)> {
    cursor_px().map(|(x, y)| to_world(m, x, y))
}

/// The primary button is down, swap-aware (CUR-1).
pub fn primary_down() -> bool {
    // SAFETY: state queries without pointers.
    unsafe {
        let vk = if GetSystemMetrics(SM_SWAPBUTTON) != 0 { VK_RBUTTON } else { VK_LBUTTON };
        (GetAsyncKeyState(vk.0 as i32) as u16 & 0x8000) != 0
    }
}

/// A full-screen app, presentation or busy mode (`SHQueryUserNotificationState`).
pub fn fullscreen() -> bool {
    // SAFETY: no arguments.
    unsafe { SHQueryUserNotificationState() }
        .is_ok_and(|s| s == QUNS_BUSY || s == QUNS_RUNNING_D3D_FULL_SCREEN || s == QUNS_PRESENTATION_MODE)
}

/// Local "HH:MM" now (MSG-3 `at`): UTC + the registry's `ActiveTimeBias` (no time-zone crate).
pub fn local_hhmm() -> String {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    hhmm(secs, active_time_bias())
}

/// `ActiveTimeBias` in minutes (UTC = local + bias), 0 when unreadable.
fn active_time_bias() -> i64 {
    let mut value = 0u32;
    let mut size = size_of::<u32>() as u32;
    // SAFETY: the value and size point at locals of the right size.
    let err = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            w!(r"SYSTEM\CurrentControlSet\Control\TimeZoneInformation"),
            w!("ActiveTimeBias"),
            RRF_RT_REG_DWORD,
            None,
            Some(&mut value as *mut u32 as *mut _),
            Some(&mut size),
        )
    };
    if err.is_ok() {
        // A DWORD holding a signed number of minutes (east of UTC is negative).
        value as i32 as i64
    } else {
        0
    }
}

/// "HH:MM" of a Unix time shifted by `bias` minutes (local = UTC - bias).
fn hhmm(unix_secs: i64, bias: i64) -> String {
    let mins = (unix_secs.div_euclid(60) - bias).rem_euclid(24 * 60);
    format!("{:02}:{:02}", mins / 60, mins % 60)
}

/// Sets the cursor for a shape (CUR-9): Grab / Pet -> IDC_HAND, Grabbing -> IDC_SIZEALL, Pointer ->
/// IDC_HAND, Arrow -> IDC_ARROW (no stock open / closed hand cursors; see the brief).
pub fn set_cursor(shape: CursorShape) {
    let id = match shape {
        CursorShape::Grab | CursorShape::Pet | CursorShape::Pointer => IDC_HAND,
        CursorShape::Grabbing => IDC_SIZEALL,
        CursorShape::Arrow => IDC_ARROW,
    };
    // SAFETY: a shared system cursor; nothing to free.
    unsafe {
        if let Ok(c) = LoadCursorW(None, id) {
            SetCursor(Some(c));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A 1920 x 1080 logical monitor with a 40 px taskbar at the bottom, at scale `dpr`.
    fn mon(dpr: f64) -> Monitor {
        let px = |v: f64| (v * dpr).round() as i32;
        Monitor { rect: [0, 0, px(1920.0), px(1080.0)], work: [0, 0, px(1920.0), px(1040.0)], dpr }
    }

    #[test]
    fn screen_is_logical_with_the_floor_above_the_taskbar() {
        for dpr in [1.0, 1.25, 1.5] {
            let s = screen(&mon(dpr));
            assert!((s.w - 1920.0).abs() < 1e-9, "w at {dpr}");
            assert!((s.h - 1080.0).abs() < 1e-9, "h at {dpr}");
            assert!((s.floor_y - 1038.0).abs() < 1e-9, "floor at {dpr}: {}", s.floor_y);
        }
    }

    #[test]
    fn floor_never_below_the_screen() {
        // Auto-hidden taskbar: the work area is the whole monitor.
        let m = Monitor { rect: [0, 0, 2880, 1620], work: [0, 0, 2880, 1620], dpr: 1.5 };
        assert_eq!(screen(&m).floor_y, 1078.0);
        // Taskbar on top: the floor is the screen's bottom.
        let m = Monitor { rect: [0, 0, 2400, 1350], work: [0, 60, 2400, 1350], dpr: 1.25 };
        assert_eq!(screen(&m).floor_y, 1078.0);
    }

    #[test]
    fn to_world_divides_by_the_scale_from_the_monitor_origin() {
        assert_eq!(to_world(&mon(1.0), 960, 540), (960.0, 540.0));
        assert_eq!(to_world(&mon(1.25), 1200, 675), (960.0, 540.0));
        assert_eq!(to_world(&mon(1.5), 1440, 810), (960.0, 540.0));
        // A cursor on a monitor left of the primary stays outside [0, W) (CUR-5).
        assert_eq!(to_world(&mon(1.5), -300, 15), (-200.0, 10.0));
        let m = Monitor { rect: [100, 50, 2020, 1130], work: [100, 50, 2020, 1090], dpr: 1.0 };
        assert_eq!(to_world(&m, 100, 50), (0.0, 0.0));
        assert_eq!(screen(&m).floor_y, 1038.0);
    }

    #[test]
    fn hhmm_formats_local_time() {
        // 2026-11-09 12:34:56 UTC.
        let t = 1_794_227_696;
        assert_eq!(hhmm(t, 0), "12:34");
        // UTC+7 (bias -420) and UTC-5 (bias 300), wrapping round midnight.
        assert_eq!(hhmm(t, -420), "19:34");
        assert_eq!(hhmm(t, 300), "07:34");
        assert_eq!(hhmm(t, -720), "00:34");
        assert_eq!(hhmm(0, 60), "23:00");
        let s = local_hhmm();
        assert_eq!(s.len(), 5);
        assert_eq!(&s[2..3], ":");
        assert!(s[..2].parse::<u32>().unwrap() < 24 && s[3..].parse::<u32>().unwrap() < 60);
    }
}
