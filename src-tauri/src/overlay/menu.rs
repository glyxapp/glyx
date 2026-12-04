//! A pill's right-click menu, built for `show_menu` in mod.rs, which tracks it and does what was
//! picked: Hide (or Show) Glyx as the window is now, then for this pill only Click-through and
//! Hide, and a quiet line saying where to undo them, since both leave it out of reach of the mouse
//! and its menu with it.

use windows::core::{HSTRING, PCWSTR};
use windows::Win32::Graphics::Gdi::HBITMAP;
use windows::Win32::UI::WindowsAndMessaging::{AppendMenuW, CreatePopupMenu, HMENU, MF_GRAYED, MF_SEPARATOR, MF_STRING};

/// The menu with its items' ids `[open, click_through, hide]`, the first saying Hide Glyx while its
/// window is `shown`, Show Glyx when not, and icons of `icon_px` (menu_icons.rs, to
/// `menu_icons::free` once the menu is destroyed). None when Windows gives no menu.
pub unsafe fn build(shown: bool, [open, through, hide]: [usize; 3], icon_px: i32) -> Option<(HMENU, Vec<HBITMAP>)> {
    let say = |en: &str, vi: &str| HSTRING::from(crate::lang::say(en, vi));
    let glyx = if shown { say("Hide Glyx", "Ẩn Glyx") } else { say("Show Glyx", "Hiện Glyx") };
    // SAFETY: a new menu of this thread, its strings HSTRINGs that live through each call.
    unsafe {
        let menu = CreatePopupMenu().ok()?;
        let _ = AppendMenuW(menu, MF_STRING, open, &glyx);
        let _ = AppendMenuW(menu, MF_SEPARATOR, 0, PCWSTR::null());
        let _ = AppendMenuW(menu, MF_STRING, through, &say("Let clicks through this pill", "Cho chuột xuyên qua pill này"));
        let _ = AppendMenuW(menu, MF_STRING, hide, &say("Hide this pill", "Ẩn pill này"));
        let _ = AppendMenuW(menu, MF_SEPARATOR, 0, PCWSTR::null());
        let _ = AppendMenuW(menu, MF_STRING | MF_GRAYED, 0, &say("Undo from the tray icon › Pills", "Bật lại ở biểu tượng khay › Pill"));
        let icons = crate::menu_icons::attach(menu, &[(open, if shown { "eye-off" } else { "eye" }), (through, "pointer"), (hide, "eye-off")], icon_px);
        Some((menu, icons))
    }
}
