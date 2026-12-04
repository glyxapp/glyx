//! The right-click menu as a native popup (`TrackPopupMenu`, interact.md Q9): Esc and click-outside
//! for free, check marks for auto / follow. Owner: task WINDOW.

use windows::core::PCWSTR;
use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
use windows::Win32::UI::WindowsAndMessaging::{
    AppendMenuW, CreatePopupMenu, DestroyMenu, GetForegroundWindow, IsWindow, PostMessageW, SetForegroundWindow, TrackPopupMenu,
    MF_CHECKED, MF_SEPARATOR, MF_STRING, TPM_NONOTIFY, TPM_RETURNCMD, TPM_RIGHTBUTTON, WM_NULL,
};

use super::super::events::{MenuEntry, MenuId};

const IDS: [MenuId; 7] = [MenuId::Ball, MenuId::Home, MenuId::Sleep, MenuId::Auto, MenuId::Follow, MenuId::Test, MenuId::Quit];

/// The menu command id of an item (1-based; 0 is "nothing picked").
fn cmd_of(id: MenuId) -> usize {
    IDS.iter().position(|&i| i == id).map_or(0, |p| p + 1)
}

fn id_of(cmd: usize) -> Option<MenuId> {
    cmd.checked_sub(1).and_then(|i| IDS.get(i)).copied()
}

/// Shows the menu at physical screen `(x, y)` owned by window `hwnd` (raw isize) and returns the pick.
/// Must be called with no `Brain` borrow held: the modal loop keeps dispatching the tick.
pub fn popup(hwnd: isize, items: &[MenuEntry], x: i32, y: i32) -> Option<MenuId> {
    let owner = HWND(hwnd as *mut _);
    // SAFETY: the menu is created, used and destroyed here; label buffers outlive AppendMenuW (it copies).
    unsafe {
        let menu = CreatePopupMenu().ok()?;
        for it in items {
            let _ = match it {
                MenuEntry::Separator => AppendMenuW(menu, MF_SEPARATOR, 0, PCWSTR::null()),
                MenuEntry::Item { id, label, checked } => {
                    let text: Vec<u16> = label.encode_utf16().chain(Some(0)).collect();
                    let flags = if *checked { MF_STRING | MF_CHECKED } else { MF_STRING };
                    AppendMenuW(menu, flags, cmd_of(*id), PCWSTR(text.as_ptr()))
                }
            };
        }
        // Without the foreground the menu does not close on a click elsewhere (KB135788). The pup's
        // windows never activate (WIN-2): the app that had the foreground gets it back afterwards.
        let prev = GetForegroundWindow();
        let _ = SetForegroundWindow(owner);
        let picked = TrackPopupMenu(menu, TPM_RETURNCMD | TPM_NONOTIFY | TPM_RIGHTBUTTON, x, y, None, owner, None).0;
        let _ = PostMessageW(Some(owner), WM_NULL, WPARAM(0), LPARAM(0));
        let _ = DestroyMenu(menu);
        if give_back(prev.0 as isize, owner.0 as isize, GetForegroundWindow().0 as isize) && IsWindow(Some(prev)).as_bool() {
            let _ = SetForegroundWindow(prev);
        }
        id_of(picked.max(0) as usize)
    }
}

/// After the menu: hand the foreground back to `prev` only when the host still has it (a click
/// outside the menu that activated another window wins) and `prev` is another real window.
fn give_back(prev: isize, owner: isize, now: isize) -> bool {
    prev != 0 && prev != owner && now == owner
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn command_ids_round_trip() {
        for id in IDS {
            assert_eq!(id_of(cmd_of(id)), Some(id));
        }
        assert_eq!(id_of(0), None);
        assert_eq!(id_of(99), None);
    }

    #[test]
    fn foreground_goes_back_only_from_the_host() {
        assert!(give_back(7, 3, 3));
        assert!(!give_back(7, 3, 9), "the user activated another window");
        assert!(!give_back(0, 3, 3), "nothing had the foreground");
        assert!(!give_back(3, 3, 3));
    }
}
