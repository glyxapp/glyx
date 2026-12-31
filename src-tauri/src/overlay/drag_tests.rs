//! A pill's place while it is dragged and once it is dropped, on a real pill window.

use super::place::{monitor, work_area};
use super::*;

fn at(hwnd: HWND) -> (i32, i32) {
    let mut r = RECT::default();
    // SAFETY: a window of this test, a rectangle on this stack.
    unsafe { GetWindowRect(hwnd, &mut r) }.unwrap();
    (r.left, r.top)
}

fn say(text: &str) {
    global().shared.lock().unwrap().pills[0].label = Some(Label { text: Some(text.into()), ..Default::default() });
}

/// Whether `a` is in front of `b`.
fn before(a: HWND, b: HWND) -> bool {
    let mut at = b;
    for _ in 0..500 {
        // SAFETY: only walks the order of the windows.
        let Ok(next) = (unsafe { GetWindow(at, GW_HWNDPREV) }) else { return false };
        if next == a {
            return true;
        }
        at = next;
    }
    false
}

#[test]
fn a_pill_on_the_taskbar_sits_midway_across_it() {
    let screen = RECT { left: 0, top: 0, right: 1920, bottom: 1080 };
    let below = RECT { bottom: 1032, ..screen };
    assert!(bar::over(&screen, &below, 1032) && !bar::over(&screen, &below, 1031));
    assert_eq!(bar::top(&screen, &below, 1050, 38), Some(1037));
    // Taller than the taskbar: up from the screen's edge.
    assert_eq!(bar::top(&screen, &below, 1050, 82), Some(998));
    let above = RECT { top: 40, ..screen };
    assert!(bar::over(&screen, &above, 39) && !bar::over(&screen, &above, 1079));
    assert_eq!(bar::top(&screen, &above, 20, 38), Some(1));
    // A taskbar that hides itself takes no room.
    assert!(!bar::over(&screen, &screen, 1079));
    assert_eq!(bar::top(&screen, &screen, 1079, 38), None);
}

#[test]
fn a_spot_saved_before_the_taskbar_was_one_still_reads() {
    let spot: Spot = serde_json::from_str(r#"{ "pos": [12, 982], "right": false }"#).unwrap();
    assert!(!spot.bar);
}

#[test]
fn a_hidden_pill_is_remembered() {
    let mut prefs: Prefs = serde_json::from_str(r#"{ "clickThrough": false, "through": ["a"] }"#).unwrap();
    assert!(prefs.hidden.is_empty(), "a file from before they were");
    prefs.hidden.insert("b".into());
    let again: Prefs = serde_json::from_slice(&serde_json::to_vec(&prefs).unwrap()).unwrap();
    assert!(again.hidden.contains("b") && again.through.contains("a"));
}

#[test]
fn a_dragged_pill_follows_the_pointer_and_goes_back_when_dropped() {
    let dir = std::env::temp_dir().join(format!("glyx-pill-drag-{}", std::process::id()));
    init(dir.join("overlay.json"), || {});
    {
        let mut s = global().shared.lock().unwrap();
        s.pills.push(Pill { name: "t".into(), detail: "full".into(), label: None, flash: None });
        s.cfg.opacity = 0.3;
        // A skin with a halo: it moves with its pill.
        s.look = look("neon", true, None);
    }
    say("1");
    // SAFETY: the pill's window is made, moved, drawn and destroyed on this thread.
    unsafe {
        let module = GetModuleHandleW(None).unwrap();
        RegisterClassW(&WNDCLASSW { lpfnWndProc: Some(pill_proc), hInstance: module.into(), lpszClassName: PILL_CLASS, ..Default::default() });
        let hwnd = create_pill().unwrap();
        LOCAL.with_borrow_mut(|l| l.windows.push(("t".into(), hwnd)));
        let (w, h) = { render(hwnd, "t", 0); LOCAL.with_borrow(|l| { let d = &l.drawn[&(hwnd.0 as isize)]; (d.w, d.h) }) };
        // Just above the taskbar, where a drop near it snaps to.
        let work = work_area(POINT::default(), MONITOR_DEFAULTTOPRIMARY);
        let margin = scale(hwnd, 12);
        let home = (work.left + margin, work.bottom - margin - h);
        global().shared.lock().unwrap().prefs.pills.insert("t".into(), Spot { pos: home, right: false, bar: false });
        render(hwnd, "t", 0);
        assert_eq!(at(hwnd), home);
        let (halo, m) = halo_of(hwnd).expect("neon has a halo");

        // Dragged a little down, its middle still above the taskbar.
        let away = (work.left + 2, work.bottom - h / 2 - 3);
        let drag = Drag { hwnd, cursor: POINT::default(), window: POINT { x: home.0, y: home.1 }, moved: true };
        LOCAL.with_borrow_mut(|l| l.drag = Some(drag));
        SetWindowPos(hwnd, None, away.0, away.1, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE).unwrap();
        render(hwnd, "t", 0);
        assert_eq!(at(hwnd), away, "a refresh with nothing new");
        say("2");
        render(hwnd, "t", 0);
        assert_eq!(at(hwnd), away, "a new label");
        assert_eq!(at(halo), (away.0 - m, away.1 - m));

        // Dropped: it snaps to the spot it had, so what it is drawn from has not changed.
        LOCAL.with_borrow_mut(|l| l.drag = None);
        snap_and_save(hwnd, "t", global());
        assert_eq!(global().shared.lock().unwrap().prefs.pills["t"].pos, home, "{w}x{h}");
        render(hwnd, "t", 0);
        assert_eq!(at(hwnd), home, "dropped");
        assert_eq!(at(halo), (home.0 - m, home.1 - m));

        // Dropped on the taskbar, it stays there. No taskbar at the bottom, nothing to try.
        let screen = monitor(POINT::default(), MONITOR_DEFAULTTOPRIMARY).0;
        if work.bottom < screen.bottom {
            SetWindowPos(hwnd, None, work.left + 300, work.bottom, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE).unwrap();
            snap_and_save(hwnd, "t", global());
            render(hwnd, "t", 0);
            let on = (work.left + 300, bar::top(&screen, &work, work.bottom, h).unwrap());
            assert_eq!(at(hwnd), on, "on the taskbar");
            assert_eq!(bar::pills(), [hwnd]);
            say("3");
            render(hwnd, "t", 0);
            assert_eq!(at(hwnd), on, "and with a new label");
            // The taskbar comes to the front, as when it is clicked: never over the pill.
            if let Ok(tray) = FindWindowW(w!("Shell_TrayWnd"), None) {
                assert_eq!(GetWindow(hwnd, GW_OWNER).ok(), Some(tray), "the taskbar's own");
                for _ in 0..20 {
                    let _ = SetWindowPos(tray, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
                    assert!(before(hwnd, tray), "in front of the taskbar");
                }
            }
            // Dragged off it, it is its own again.
            SetWindowPos(hwnd, None, work.left + 300, work.top + 200, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE).unwrap();
            snap_and_save(hwnd, "t", global());
            render(hwnd, "t", 0);
            assert!(bar::pills().is_empty() && GetWindow(hwnd, GW_OWNER).is_err(), "nobody's");
        }
        // Hidden from its menu, it is so in the file the next start reads; Show pills undoes both.
        let saved = || serde_json::from_slice::<Prefs>(&std::fs::read(dir.join("overlay.json")).unwrap()).unwrap().hidden;
        pills::hide(global(), "t".into());
        render(hwnd, "t", 0);
        assert!(saved().contains("t") && state().away == 1 && !IsWindowVisible(hwnd).as_bool(), "hidden");
        reveal();
        render(hwnd, "t", 0);
        assert!(saved().is_empty() && state().away == 0 && IsWindowVisible(hwnd).as_bool(), "back");
        // A window ended with its owner (Explorer's end takes the taskbar) is off the list, so
        // the next refresh makes the pill again.
        let _ = DestroyWindow(hwnd);
        assert!(LOCAL.with_borrow(|l| l.windows.is_empty() && l.halos.is_empty() && l.drawn.is_empty()));
    }
    let _ = std::fs::remove_dir_all(dir);
}
