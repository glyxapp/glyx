//! Pointer input, hit tests, the cursor feed's per-sample rules, cursor shapes and the menu
//! (interact.md IN-1..9, CUR-3/4/7/9, MENU-1..6, LOOK-2 `onCursor`). Owner: task INTERACT.
//!
//! Native split (interact.md Q1, Q9, WIN-3/4): mouse capture, the popup menu itself (placement, Esc,
//! click-outside, MENU-2 styling and MENU-4 close) and move coalescing are the window layer's; this
//! file keeps the page's decisions.

use super::super::events::{CursorShape, Input, MenuEntry, MenuId, MenuReq};
use super::super::scene::{FxKind, Rect, ToyKind};
use super::state::{Action, Press, World, DESK_NEAR};
use super::{auto, carry, clips, math, notes, petting, toys, update};

/// MENU-3 labels, Vietnamese as in the page (`MENU()`, L1203). Sound and toasts are out of scope.
pub const LABEL_BALL: &str = "Ném bóng";
pub const LABEL_HOME: &str = "Ngồi xuống";
pub const LABEL_SLEEP: &str = "Đi ngủ";
pub const LABEL_AUTO: &str = "Tự chơi một mình";
pub const LABEL_FOLLOW: &str = "Nhìn theo chuột khắp màn hình";
pub const LABEL_TEST: &str = "Thử: gửi một lá thư";
pub const LABEL_QUIT: &str = "Tạm biệt cún (thoát)";

/// IN-7: stroke length (px, unscaled) that starts petting.
const STROKE_PET: f64 = 14.0;
/// IN-7 / CAR-1: hand rise (px, unscaled) that lifts the pup; while petting.
const LIFT_RISE: f64 = 14.0;
const LIFT_RISE_PET: f64 = 40.0;
/// IN-8.2 / THROW-5: fling cap, px/s.
const THROW_CAP: f64 = 1800.0;
/// LOOK-2: cursor dedupe, px; "away" after this long without a near move, ms.
const CURSOR_DEDUPE: f64 = 2.0;
const AWAY_MS: f64 = 30000.0;

/// Dispatches one `Input` (ORD-1/2, toys.md ORDER-3). `Input::Event` -> `notes::pet_event`,
/// `Goodbye` -> `clips::goodbye`, `Screen` -> `update::resize`, `Menu` -> `menu_pick`,
/// `Tray` -> `desktop_menu`.
pub fn handle(w: &mut World, ev: Input) {
    match ev {
        Input::Down { x, y } => press_down(w, x, y),
        Input::Move { x, y } => press_move(w, x, y),
        Input::Up => release(w),
        Input::RightClick { x, y } => right_click(w, x, y),
        Input::Cursor { x, y, down } => cursor_sample(w, x, y, down),
        Input::Menu(id) => menu_pick(w, id),
        Input::Tray(id) => desktop_menu(w, id),
        Input::Event(e) => notes::pet_event(w, e),
        Input::Goodbye => clips::goodbye(w),
        Input::Screen(s) => update::resize(w, s),
    }
}

/// IN-1 half-width and height above the feet: `384 s 0.38`, `343 s 0.9` (`S.canvas`).
fn hit_dims(w: &World) -> (f64, f64) {
    let s = w.pet.scale;
    (w.meta.canvas[0] * s * 0.38, w.meta.canvas[1] * s * 0.9)
}

/// IN-1 bottom: `pet.y + 10`, unscaled (Q8 faithful: reaches 8 px into the taskbar).
const HIT_BELOW: f64 = 10.0;

/// `hit(x, y)` (IN-1): the rectangle round the pup.
pub fn hit(w: &World, x: f64, y: f64) -> bool {
    let (hw, up) = hit_dims(w);
    (x - w.pet.x).abs() < hw && y < w.pet.y + HIT_BELOW && y > w.pet.y - up
}

/// The IN-1 rectangle itself (`view` paints it as the hit area, WIN-1): `|dx| < 384 s 0.38`,
/// `pet.y - 343 s 0.9 < y < pet.y + 10`.
pub fn hit_rect(w: &World) -> Rect {
    let (hw, up) = hit_dims(w);
    Rect { x: w.pet.x - hw, y: w.pet.y - up, w: 2.0 * hw, h: up + HIT_BELOW }
}

/// `overPet(x, y)` (CUR-4) = pup || toy || note (the menu is a native popup: never part of it).
pub fn over_pet(w: &World, x: f64, y: f64) -> bool {
    hit(w, x, y) || toys::hit_toy(w, x, y).is_some() || notes::hit_note(w, x, y)
}

/// `setHit(on)` (CUR-4): `w.hit_on = on`.
pub fn set_hit(w: &mut World, on: bool) {
    w.hit_on = on;
}

/// Primary button down (IN-5). Step 2 (close the menu) is the native popup's; capture is the
/// window's (it reads `Brain::pressing`).
pub fn press_down(w: &mut World, x: f64, y: f64) {
    // IN-5.1
    if w.pet.leaving {
        return;
    }
    // IN-5.3: the note, or the letter while a note is open.
    let toy = toys::hit_toy(w, x, y);
    if notes::hit_note(w, x, y) || (w.note.is_some() && toy.is_some_and(|t| t.kind == ToyKind::Letter)) {
        notes::dismiss_notes(w);
        return;
    }
    // IN-5.4
    if let Some(t) = toy {
        toys::hold_start(w, t, x, y);
        return;
    }
    // IN-5.5 (no house on the desktop), IN-5.6
    if !hit(w, x, y) {
        return;
    }
    w.press = Some(Press::Pet { sx: x, sy: y, last_x: x, stroke: 0.0 });
}

/// One coalesced move while pressing (IN-6 via `toys::hold_move`, IN-7). WIN-4: the window sends at
/// most one per tick (latest position).
pub fn press_move(w: &mut World, x: f64, y: f64) {
    let sy = match w.press {
        None => return,
        Some(Press::Toy { .. }) => return toys::hold_move(w, x, y),
        Some(Press::Pet { sy, .. }) => sy,
    };
    // IN-7.1 lift test (CAR-1), against the press START y.
    let rise = if w.pet.petting { LIFT_RISE_PET } else { LIFT_RISE };
    if w.pet.carry.is_none() && sy - y > rise {
        carry::start_carry(w, x, y);
    }
    // IN-7.2
    if let Some(c) = w.pet.carry.as_mut() {
        c.px = x;
        c.py = y;
        return;
    }
    // IN-7.3 stroke (horizontal only)
    let Some(Press::Pet { last_x, stroke, .. }) = w.press.as_mut() else { return };
    let mx = (x - *last_x).abs();
    *last_x = x;
    *stroke += mx;
    let stroked = *stroke;
    // IN-7.4
    if stroked > STROKE_PET && !w.pet.petting {
        petting::pet_start(w);
    }
    // IN-7.5 hearts at the cursor
    if w.pet.petting && w.chance(mx * 0.02) {
        w.fx(FxKind::Heart, "♥", x, y - 20.0);
    }
}

/// `release()` (IN-8), idempotent.
pub fn release(w: &mut World) {
    // IN-8.1
    let Some(p) = w.press.take() else { return };
    match p {
        // IN-8.2 / THROW-5
        Press::Toy { toy, vx, vy, .. } => {
            let cap = |v: f64| v.clamp(-THROW_CAP, THROW_CAP);
            toys::hold_release(w, toy, cap(vx), cap(vy));
        }
        Press::Pet { .. } => {
            if w.pet.carry.is_some() {
                // IN-8.3 (CAR-20) / IN-8.4
                carry::release_carry(w);
            } else if w.pet.petting {
                // IN-8.5
                petting::pet_end(w);
            } else if w.meta.has_sheet("lift") {
                // IN-8.6 a plain click
                match w.pet.action {
                    Action::Look => clips::do_action(w, Action::Jump, true),
                    Action::Home => clips::do_action(w, Action::Happy, true),
                    _ => {}
                }
            }
        }
    }
}

/// Right click (MENU-1/2): `release()`, then `w.out.menu = Some(MenuReq)` when over the pup or a toy.
/// The popup (placement, pop-in, styling, close) is the window's `TrackPopupMenu` (Q9).
pub fn right_click(w: &mut World, x: f64, y: f64) {
    // MENU-1
    if !(hit(w, x, y) || toys::hit_toy(w, x, y).is_some()) {
        return;
    }
    // MENU-2: release first (it may switch autoplay off), then the items with their checks.
    release(w);
    let items = menu_items(w);
    w.out.menu = Some(MenuReq { x, y, items });
    set_hit(w, true);
}

/// A cursor poll sample (CUR-3): the button-up watchdog, then `on_cursor` and `set_hit` when no press.
/// Step 2 (click outside the menu) is `TrackPopupMenu`'s.
pub fn cursor_sample(w: &mut World, x: f64, y: f64, down: bool) {
    // CUR-3.1 / CUR-6
    if w.press.is_some() && !down {
        release(w);
    }
    // CUR-3.3
    if w.press.is_none() {
        on_cursor(w, x, y);
        let on = over_pet(w, x, y);
        set_hit(w, on);
    }
}

/// `onCursor(x, y)` (LOOK-2): the 2 px dedupe, `mouse`, the near test, the look / happy trigger.
pub fn on_cursor(w: &mut World, x: f64, y: f64) {
    // LOOK-2.1, 2
    if math::hypot(x - w.mouse.x, y - w.mouse.y) < CURSOR_DEDUPE {
        return;
    }
    w.mouse.x = x;
    w.mouse.y = y;
    // LOOK-2.3: far moves are remembered but are not attention.
    let s = w.pet.scale;
    if !w.pet.follow_all && math::hypot(x - w.pet.x, y - (w.pet.y - 150.0 * s)) > DESK_NEAR * w.sc() {
        return;
    }
    // LOOK-2.4
    let away = w.mouse.t > 0.0 && w.now - w.mouse.t > AWAY_MS;
    w.mouse.t = w.now;
    // LOOK-2.5
    let p = &w.pet;
    if !p.auto && p.carry.is_none() && !p.petting && p.action == Action::Home && p.queue.is_empty() {
        let a = if away && w.meta.has_sheet("lift") { Action::Happy } else { Action::Look };
        clips::do_action(w, a, false);
    }
}

fn item(id: MenuId, label: &'static str, checked: bool) -> MenuEntry {
    MenuEntry::Item { id, label, checked }
}

/// The menu's items with their checks (MENU-3), Vietnamese as in the page, without sound / toasts.
/// Checks: auto (`pet.auto`), follow (`pet.followAll`).
pub fn menu_items(w: &World) -> Vec<MenuEntry> {
    let mut m = Vec::with_capacity(10);
    if w.meta.has_sheet("run") {
        m.push(item(MenuId::Ball, LABEL_BALL, false));
        m.push(MenuEntry::Separator);
    }
    m.push(item(MenuId::Home, LABEL_HOME, false));
    if w.meta.has_sheet("sleep") {
        m.push(item(MenuId::Sleep, LABEL_SLEEP, false));
    }
    m.push(item(MenuId::Auto, LABEL_AUTO, w.pet.auto));
    m.push(MenuEntry::Separator);
    m.push(item(MenuId::Follow, LABEL_FOLLOW, w.pet.follow_all));
    m.push(item(MenuId::Test, LABEL_TEST, false));
    m.push(MenuEntry::Separator);
    m.push(item(MenuId::Quit, LABEL_QUIT, false));
    m
}

/// `menuPick(id)` (MENU-5). `closeMenu` is the popup's.
pub fn menu_pick(w: &mut World, id: MenuId) {
    match id {
        MenuId::Quit => clips::goodbye(w),
        _ => desktop_menu(w, id),
    }
}

/// `desktopMenu(id)` (MENU-6), also the tray's target. Ignored while leaving.
pub fn desktop_menu(w: &mut World, id: MenuId) {
    if w.pet.leaving {
        return;
    }
    match id {
        MenuId::Quit => clips::goodbye(w),
        MenuId::Ball => toys::menu_ball(w),
        MenuId::Auto => {
            let on = !w.pet.auto;
            clips::set_auto(w, on);
            if on {
                w.pet.queue.clear();
                auto::auto_next(w);
            } else {
                clips::do_action(w, Action::Home, false);
            }
        }
        MenuId::Follow => w.pet.follow_all = !w.pet.follow_all,
        MenuId::Test => notes::test_letter(w),
        MenuId::Home => clips::do_action(w, Action::Home, true),
        MenuId::Sleep => clips::do_action(w, Action::Sleep, true),
    }
}

/// `deskCursor()` (CUR-9).
pub fn cursor_shape(w: &World) -> CursorShape {
    match w.press {
        Some(p) => {
            if w.pet.carry.is_some() || matches!(p, Press::Toy { .. }) {
                CursorShape::Grabbing
            } else if w.pet.petting {
                CursorShape::Pet
            } else {
                CursorShape::Grab
            }
        }
        None if w.hit_on => {
            if notes::hit_note(w, w.mouse.x, w.mouse.y) {
                CursorShape::Pointer
            } else {
                CursorShape::Grab
            }
        }
        None => CursorShape::Arrow,
    }
}

/// CUR-7: a fresh cursor every tick is needed while a look clip runs, follow-all is on, a press
/// exists, or the last sample lies in a CUR-2 zone (the windows stay click-through until a sample
/// turns `hitOn` on, WIN-1 (b)); else 10 Hz is enough.
pub fn wants_cursor(w: &World) -> bool {
    w.pet.clip.as_ref().is_some_and(|c| c.name.starts_with("look")) || w.pet.follow_all || w.press.is_some() || near_zone(w)
}

/// CUR-2's zone circles round the last sample (`w.mouse`), where the page's shell polled at 60 Hz:
/// the pup (`DESK_NEAR * sc` round `(pet.x, pet.y - 150 s)`), every toy not in the mouth
/// (`toyR * 1.6 + 40`) and the note (half its diagonal + 24 round its centre).
pub fn near_zone(w: &World) -> bool {
    let (x, y) = (w.mouse.x, w.mouse.y);
    let s = w.pet.scale;
    if math::hypot(x - w.pet.x, y - (w.pet.y - 150.0 * s)) <= DESK_NEAR * w.sc() {
        return true;
    }
    if w.toys.iter().any(|t| !t.mouth && math::hypot(x - t.x, y - t.y) <= toys::toy_r(w, t.kind) * 1.6 + 40.0) {
        return true;
    }
    w.note_rect.is_some_and(|r| math::hypot(x - (r[0] + r[2] / 2.0), y - (r[1] + r[3] / 2.0)) <= math::hypot(r[2], r[3]) / 2.0 + 24.0)
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::super::super::meta::Meta;
    use super::super::super::scene::{FixedMeasure, Screen};
    use super::super::state::ToyRef;
    use super::*;

    fn world() -> World {
        let meta = Arc::new(Meta::parse(include_str!("../../../testdata/beagle/beagle.json")).unwrap());
        let mut w = World::new(meta, Screen { w: 1920.0, h: 1080.0, floor_y: 1030.0 }, Box::new(FixedMeasure), 1);
        w.pet.x = 500.0;
        w.pet.y = 1030.0;
        w
    }

    #[test]
    fn hit_rect_matches_table() {
        let w = world();
        let r = hit_rect(&w);
        assert!((r.x - (500.0 - 36.48)).abs() < 1e-9);
        assert!((r.w - 72.96).abs() < 1e-9);
        assert!((r.y - (1030.0 - 77.175)).abs() < 1e-9);
        assert!((r.h - 87.175).abs() < 1e-9);
        assert!(hit(&w, 536.47, 1000.0));
        assert!(!hit(&w, 536.49, 1000.0));
        assert!(hit(&w, 500.0, 1039.99));
        assert!(!hit(&w, 500.0, 1040.0));
        assert!(!hit(&w, 500.0, 952.82));
        assert!(hit(&w, 500.0, 952.83));
    }

    #[test]
    fn menu_checks_and_labels() {
        let mut w = world();
        w.pet.auto = true;
        let m = menu_items(&w);
        assert_eq!(m.len(), 10);
        assert_eq!(m[0], MenuEntry::Item { id: MenuId::Ball, label: "Ném bóng", checked: false });
        assert_eq!(m[4], MenuEntry::Item { id: MenuId::Auto, label: LABEL_AUTO, checked: true });
        assert_eq!(m[6], MenuEntry::Item { id: MenuId::Follow, label: LABEL_FOLLOW, checked: false });
        assert_eq!(m[9], MenuEntry::Item { id: MenuId::Quit, label: "Tạm biệt cún (thoát)", checked: false });
    }

    #[test]
    fn cursor_shapes_and_rate() {
        let mut w = world();
        assert_eq!(cursor_shape(&w), CursorShape::Arrow);
        assert!(!wants_cursor(&w));
        w.press = Some(Press::Pet { sx: 0.0, sy: 0.0, last_x: 0.0, stroke: 0.0 });
        assert_eq!(cursor_shape(&w), CursorShape::Grab);
        assert!(wants_cursor(&w));
        w.pet.petting = true;
        assert_eq!(cursor_shape(&w), CursorShape::Pet);
        let toy = ToyRef { kind: ToyKind::Ball, id: 1 };
        w.press = Some(Press::Toy { toy, lx: 0.0, ly: 0.0, vx: 0.0, vy: 0.0, tm: 0.0 });
        assert_eq!(cursor_shape(&w), CursorShape::Grabbing);
        w.press = None;
        w.pet.follow_all = true;
        assert!(wants_cursor(&w));
    }

    #[test]
    fn zones_ask_for_every_tick() {
        let mut w = world();
        w.mouse = super::super::state::Mouse { x: 1500.0, y: 300.0, t: -1e9 };
        assert!(!near_zone(&w) && !wants_cursor(&w));
        // The pup's circle: 216.67 px round (500, 1030 - 37.5).
        w.mouse.x = 500.0 + 210.0;
        w.mouse.y = 992.5;
        assert!(near_zone(&w) && wants_cursor(&w));
        w.mouse.x = 500.0 + 220.0;
        assert!(!near_zone(&w));
        // A free toy's circle (toyR * 1.6 + 40); none while it is in the mouth.
        let r = toys::toy_r(&w, ToyKind::Ball) * 1.6 + 40.0;
        let ball = super::super::state::Toy {
            id: 1,
            kind: ToyKind::Ball,
            x: 1200.0,
            y: 500.0,
            vx: 0.0,
            vy: 0.0,
            rot: 0.0,
            held: false,
            mouth: false,
            kicks: 0,
            nudges: 0,
            home: 0.0,
        };
        w.toys.push(ball);
        w.mouse.x = 1200.0 + r - 1.0;
        w.mouse.y = 500.0;
        assert!(near_zone(&w));
        w.toys[0].mouth = true;
        assert!(!near_zone(&w));
        // The note's circle.
        w.note_rect = Some([1100.0, 100.0, 270.0, 80.0]);
        w.mouse.x = 1235.0 + math::hypot(270.0, 80.0) / 2.0 + 23.0;
        w.mouse.y = 140.0;
        assert!(near_zone(&w));
        w.mouse.x += 2.0;
        assert!(!near_zone(&w));
    }

    #[test]
    fn on_cursor_dedupe_and_near() {
        let mut w = world();
        w.pet.auto = true; // no trigger (do_action belongs to another area)
        w.now = 5000.0;
        on_cursor(&mut w, 1500.0, 500.0); // far: remembered, not attention
        assert_eq!((w.mouse.x, w.mouse.y, w.mouse.t), (1500.0, 500.0, -1e9));
        on_cursor(&mut w, 1501.0, 500.5); // < 2 px: ignored
        assert_eq!(w.mouse.x, 1500.0);
        on_cursor(&mut w, 520.0, 990.0); // near (DESK_NEAR 216.67 round pet.y - 37.5)
        assert_eq!(w.mouse.t, 5000.0);
    }

    #[test]
    fn release_is_idempotent_without_press() {
        let mut w = world();
        release(&mut w);
        assert!(w.press.is_none());
    }
}
