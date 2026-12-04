//! A pill's right-click menu, built for `show_menu` in mod.rs, which tracks it and does what was
//! picked: Show / hide Glyx, Click-through, Hide pills, and a quiet line saying where to undo the
//! last two, since both leave the pills unclickable and their menu with them.

use windows::core::{HSTRING, PCWSTR};
use windows::Win32::Graphics::Gdi::HBITMAP;
use windows::Win32::UI::WindowsAndMessaging::{AppendMenuW, CreatePopupMenu, HMENU, MF_CHECKED, MF_GRAYED, MF_SEPARATOR, MF_STRING, MF_UNCHECKED};

/// The menu with its items' ids `[open, click_through, hide]`, the click-through one checked when
/// `click_through`, and icons of `icon_px` (menu_icons.rs, to `menu_icons::free` once the menu is
/// destroyed). None when Windows gives no menu.
pub unsafe fn build(click_through: bool, [open, through, hide]: [usize; 3], icon_px: i32) -> Option<(HMENU, Vec<HBITMAP>)> {
    let say = |en: &str, vi: &str| HSTRING::from(crate::lang::say(en, vi));
    let checked = if click_through { MF_CHECKED } else { MF_UNCHECKED };
    // SAFETY: a new menu of this thread, its strings HSTRINGs that live through each call.
    unsafe {
        let menu = CreatePopupMenu().ok()?;
        let _ = AppendMenuW(menu, MF_STRING, open, &say("Show / hide Glyx", "Hiện / ẩn Glyx"));
        let _ = AppendMenuW(menu, MF_SEPARATOR, 0, PCWSTR::null());
        let _ = AppendMenuW(menu, MF_STRING | checked, through, &say("Click-through", "Cho chuột xuyên qua"));
        let _ = AppendMenuW(menu, MF_STRING, hide, &say("Hide pills", "Ẩn pill"));
        let _ = AppendMenuW(menu, MF_SEPARATOR, 0, PCWSTR::null());
        let _ = AppendMenuW(menu, MF_STRING | MF_GRAYED, 0, &say("Undo from the tray icon › Pills", "Bật lại ở biểu tượng khay › Pill"));
        let icons = crate::menu_icons::attach(menu, &[(open, "eye"), (through, "pointer"), (hide, "eye-off")], icon_px);
        Some((menu, icons))
    }
}
