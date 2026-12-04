//! Toys (toys.md §1-§6): kinds, throwing, physics, fetch, hold sheets and the mouth point, toys in
//! the user's hand. No bone anywhere (the no-bone path). Owner: task TOYS.
//!
//! A toy that is gone (a dismissed letter, TOY-4 / FETCH-10) is looked up by [`ToyRef`] and simply
//! not found: every step that refers to it does nothing (stated per function).

use std::f64::consts::PI;

use super::super::scene::{Name, ToyKind};
use super::clips;
use super::math;
use super::planner::Planner;
use super::state::{
    js_round, sign, Action, ClipItem, FaceSrc, Frame, Item, Press, Step, Target, Toy, ToyRef, View, World, EAGER, GRAV,
};

/// Hold sheets (HOLD-1): `(plain clip, kind) -> hold sheet`.
pub const HOLD: [(&str, ToyKind, &str); 4] = [
    ("run", ToyKind::Ball, "run_ball"),
    ("run", ToyKind::Letter, "run_letter"),
    ("b_sniff", ToyKind::Ball, "b_sniff_ball"),
    ("b_sniff", ToyKind::Letter, "b_sniff_letter"),
];

/// `HOLD_SRC` (HOLD-1): the plain sheet a hold sheet was drawn from (frames map 1:1).
pub fn hold_src(sheet: &str) -> Option<Name> {
    match sheet {
        "run_ball" | "run_letter" => Some("run"),
        "b_sniff_ball" | "b_sniff_letter" => Some("b_sniff"),
        _ => None,
    }
}

/// `HOLD_SRC[sheet][1]` (HOLD-1): the plain frames, by hold-sheet frame index.
fn hold_src_frames(sheet: &str) -> &'static [usize] {
    match sheet {
        "run_ball" | "run_letter" => &[0, 1, 2, 3, 4, 5],
        "b_sniff_ball" | "b_sniff_letter" => &[0, 1],
        _ => &[],
    }
}

/// `PROPS[kind]` physics (TOY-1): bounce, ground friction 1/s, rolls.
struct Prop {
    bounce: f64,
    fric: f64,
    roll: bool,
}

fn prop(kind: ToyKind) -> Prop {
    match kind {
        ToyKind::Ball => Prop { bounce: 0.72, fric: 0.9, roll: true },
        ToyKind::Letter => Prop { bounce: 0.2, fric: 8.0, roll: false },
    }
}

/// S-1 / S-2 `knock(kind, vol)`: the sound hook name per kind.
fn knock_name(kind: ToyKind) -> &'static str {
    match kind {
        ToyKind::Ball => "knock_ball",
        ToyKind::Letter => "knock_letter",
    }
}

/// `walk` frame 7: the side stand closest to the turn's first frame (FETCH-9 `SETTLE_WALK`).
const SETTLE_WALK: usize = 7;
/// Toy physics step (PHYS-5, Q1): no sub-step is longer than this.
const PHYS_STEP: f64 = 1.0 / 60.0;
/// Fling velocity cap, px/s (THROW-5).
const FLING_CAP: f64 = 1800.0;
/// `mouthPos` fallback when no frame ever had a mouth point (HOLD-6), source px.
const MOUTH_FALLBACK: [f64; 2] = [110.0, -150.0];

/// JS `Math.max(lo, Math.min(hi, v))` (never panics, `lo` wins when the range is empty).
fn jclamp(v: f64, lo: f64, hi: f64) -> f64 {
    v.min(hi).max(lo)
}

/// `toyR(t)` (TOY-2): `PROPS.w * scale / 0.6 / 2` px.
pub fn toy_r(w: &World, kind: ToyKind) -> f64 {
    w.meta.prop_w(kind.key()) * w.sc() / 2.0
}

/// `heldToy()` (TOY-5): the first toy with `mouth`.
pub fn held_toy(w: &World) -> Option<ToyRef> {
    w.toys.iter().find(|t| t.mouth).map(|t| ToyRef { kind: t.kind, id: t.id })
}

/// `throwToy(kind, vx, vy, x?, y?)` (THROW-1): get or create the slot (new `id` only on create),
/// set it flying, then `fetch_toy` unless the pup is carried. Returns the toy.
pub fn throw_toy(w: &mut World, kind: ToyKind, vx: f64, vy: f64, at: Option<(f64, f64)>) -> ToyRef {
    // THROW-1.2/3: x ?? pet.x, y ?? pet.y - 150 scale; home from the same x.
    let (x, y) = at.unwrap_or((w.pet.x, w.pet.y - 150.0 * w.pet.scale));
    let home = jclamp(x, 80.0, w.screen.w - 80.0);
    // THROW-1.4: the draw happens only for a ball (`&&` short-circuits).
    let nudges = if kind == ToyKind::Ball && w.chance(0.5) { 1 } else { 0 };
    // THROW-1.1 / TOY-4: get or create, appended in creation order; `rot` kept (THROW-1.5).
    let idx = match w.toys.iter().position(|t| t.kind == kind) {
        Some(i) => i,
        None => {
            w.toy_serial += 1;
            let id = w.toy_serial;
            w.toys.push(Toy {
                id,
                kind,
                x,
                y,
                vx,
                vy,
                rot: 0.0,
                held: false,
                mouth: false,
                kicks: 0,
                nudges: 0,
                home,
            });
            w.toys.len() - 1
        }
    };
    let t = &mut w.toys[idx];
    t.x = x;
    t.y = y;
    t.vx = vx;
    t.vy = vy;
    t.held = false;
    t.kicks = 0;
    t.mouth = false;
    t.home = home;
    t.nudges = nudges;
    let r = World::toy_ref(t);
    // THROW-1.6 (Q4 faithful): a throw while carried just flies.
    if w.pet.carry.is_none() {
        fetch_toy(w, r);
    }
    r
}

/// `throwVel(d)` DESKTOP (THROW-2).
pub fn throw_vel(w: &mut World, d: f64) -> (f64, f64) {
    let vx = d * w.rnd(520.0, 820.0);
    let vy = -w.rnd(650.0, 950.0);
    (vx, vy)
}

/// Menu "Ném bóng" (THROW-3); the caller checked `leaving`.
pub fn menu_ball(w: &mut World) {
    clips::set_auto(w, false);
    let d = if w.pet.x < w.screen.w / 2.0 { 1.0 } else { -1.0 };
    let (vx, vy) = throw_vel(w, d);
    let at = (w.pet.x + d * 30.0, w.pet.y - 160.0 * w.pet.scale);
    throw_toy(w, ToyKind::Ball, vx, vy, Some(at));
}

/// Autoplay throw (THROW-4 / CLIPS-88 `ball`); autoplay stays on.
pub fn auto_ball(w: &mut World) {
    let sw = w.screen.w;
    let d = if w.pet.x < 0.3 * sw {
        1.0
    } else if w.pet.x > 0.7 * sw || w.chance(0.5) {
        // the draw only in the middle band (`||` short-circuits, as the page's `?:`)
        -1.0
    } else {
        1.0
    };
    let far = w.rnd(0.45, 1.0);
    let vx = d * (380.0 + 520.0 * far);
    let vy = -w.rnd(550.0, 980.0);
    let at = (w.pet.x + d * 30.0, w.pet.y - 160.0 * w.pet.scale);
    throw_toy(w, ToyKind::Ball, vx, vy, Some(at));
}

/// The fetch run (FETCH-1.5, FETCH-5 `chase`, FETCH-10): `run` looped to `mouthOver(t)`, reach
/// `8 * scale`, 25 s; `fade` only where the page gives one.
fn run_to_toy(w: &World, t: ToyRef, fade: Option<f64>) -> ClipItem {
    let mut it = ClipItem::new("run").looped(true).to(Target::MouthOver(t), 8.0 * w.pet.scale).dur(25.0);
    it.fade = fade;
    it
}

/// `fetchToy(t)` (FETCH-1): drop what is in the mouth, plan the eager turn and the run to
/// `Target::MouthOver(t)`, then `Step::Reached(t)`, `next()`.
pub fn fetch_toy(w: &mut World, t: ToyRef) {
    drop_toys(w);
    w.pet.action = Action::Fetch;
    w.pet.petting = false;
    w.pet.look_target = None;
    let mut p = Planner::new(w);
    p.side(FaceSrc::Toy(t));
    p.scale_rates(EAGER);
    p.clip(run_to_toy(w, t, Some(0.08)));
    p.push(Item::Fn(Step::Reached(t)));
    w.pet.queue = p.into_queue().into();
    clips::next(w);
}

/// `mouthOver(t).x` (FETCH-3), live. Toy gone: `w.pet.x`.
pub fn mouth_over_x(w: &World, t: ToyRef) -> f64 {
    let Some(toy) = w.toy(t) else { return w.pet.x };
    let s = sign(toy.x - w.pet.x);
    let side = if s == 0.0 { w.pet.face } else { s };
    let m = 130.0 * w.sc();
    jclamp(toy.x - side * 112.0 * w.pet.scale, m, w.screen.w - m)
}

/// Puts items at the FRONT of the queue in their order (`pet.queue.unshift(...q)`).
fn unshift(w: &mut World, q: Vec<Item>) {
    for it in q.into_iter().rev() {
        w.pet.queue.push_front(it);
    }
}

/// `reached(t)` (FETCH-5/6, `Step::Reached`): wait under a held toy, nudge, chase, or pick up and
/// bring it back. Toy gone: nothing (the queue goes on).
pub fn reached(w: &mut World, t: ToyRef) {
    let Some(toy) = w.toy(t).copied() else { return };
    // FETCH-5.1
    if toy.held {
        wait_for(w, t);
        return;
    }
    // FETCH-5.2: nose the ball on.
    if toy.kind == ToyKind::Ball && toy.kicks < toy.nudges {
        let vx = w.pet.face * w.rnd(320.0, 520.0);
        let vy = -w.rnd(280.0, 460.0);
        if let Some(m) = w.toy_mut(t) {
            m.kicks += 1;
            m.vx = vx;
            m.vy = vy;
        }
        chase(w, t);
        return;
    }
    // FETCH-5.3: still rolling / bouncing.
    if toy.vx.abs() > 60.0 || toy.y < w.screen.floor_y - toy_r(w, toy.kind) - 4.0 {
        chase(w, t);
        return;
    }
    // FETCH-6
    let mut p = Planner::new(w);
    p.q.clear();
    pick_up(w, &mut p, t);
    let back = toy.home;
    let far = (back - w.pet.x).abs() > 90.0 * w.sc();
    if far {
        p.side(FaceSrc::X(back));
        p.clip(ClipItem::new("run").looped(true).to(Target::X(back), 10.0 * w.pet.scale).dur(20.0));
    }
    put_down(w, &mut p, t);
    match toy.kind {
        ToyKind::Letter => {
            p.front();
            p.sit();
            p.push(Item::Fn(Step::ShowNotes));
        }
        ToyKind::Ball => {
            p.front();
            if w.meta.has_sheet("playbow") {
                p.clip(ClipItem::new("playbow"));
            }
            p.sit();
        }
    }
    unshift(w, p.into_queue());
}

/// `chase()` (FETCH-5): run (no fade) + `reached` again, at the FRONT of the queue.
fn chase(w: &mut World, t: ToyRef) {
    let q = vec![Item::Clip(run_to_toy(w, t, None)), Item::Fn(Step::Reached(t))];
    unshift(w, q);
}

/// `pickUp(t)` (FETCH-7), no-bone path: head down, jaws on it, head up.
fn pick_up(w: &World, p: &mut Planner, t: ToyRef) {
    let sniff = w.meta.has_sheet("b_sniff");
    if sniff {
        p.clip(ClipItem::new("b_sniff").rate(1.2));
    }
    p.push(Item::Fn(Step::MouthOn(t)));
    if sniff {
        p.clip(ClipItem::new("b_sniff").reverse().rate(1.2));
    }
}

/// `putDown(t)` (FETCH-8), no-bone path: head down, lets go, head up.
fn put_down(w: &World, p: &mut Planner, t: ToyRef) {
    let sniff = w.meta.has_sheet("b_sniff");
    if sniff {
        p.clip(ClipItem::new("b_sniff").rate(1.2).fade(0.1));
    }
    p.push(Item::Fn(Step::MouthOff(t)));
    if sniff {
        p.clip(ClipItem::new("b_sniff").reverse().rate(1.2));
    }
}

/// `Step::MouthOn` (FETCH-7.2): jaws close, knock (S-2). Toy gone: nothing.
pub fn mouth_on(w: &mut World, t: ToyRef) {
    let Some(toy) = w.toy_mut(t) else { return };
    toy.mouth = true;
    toy.vx = 0.0;
    toy.vy = 0.0;
    w.sound(knock_name(t.kind), 0.12, 1.0, 0.0);
}

/// `Step::MouthOff` (FETCH-8.2): dropped at the feet. Toy gone: nothing.
pub fn mouth_off(w: &mut World, t: ToyRef) {
    let face = w.pet.face;
    let Some(toy) = w.toy_mut(t) else { return };
    toy.mouth = false;
    toy.vx = face * if t.kind == ToyKind::Ball { 30.0 } else { 10.0 };
    toy.vy = -40.0;
}

/// `waitFor(t)` (FETCH-9): settle, turn front, `Step::WaitLook(t)`, `lookside` loop, at the FRONT of
/// the queue.
pub fn wait_for(w: &mut World, t: ToyRef) {
    let mut p = Planner::new(w);
    p.q.clear();
    // FETCH-9.1: `clip.name` is the plain name even on a hold sheet (HOLD-3).
    let name = w.pet.clip.as_ref().map(|c| c.name).unwrap_or("");
    let gait = (name.starts_with("run") || name.starts_with("walk"))
        && w.meta.has_sheet("walk")
        && w.pet.view == View::Side;
    if gait {
        p.clip(ClipItem::new("walk").seq(vec![SETTLE_WALK]).dur(0.14).rate(100.0).fade(0.16));
    }
    p.front();
    // FETCH-9.4: the first item toFront added, if any.
    if let Some(Item::Clip(c)) = p.q.get_mut(usize::from(gait)) {
        c.fade = Some(if gait { 0.06 } else { 0.12 });
        c.rate = Some(c.rate.unwrap_or(1.0) * 1.25);
    }
    p.push(Item::Fn(Step::WaitLook(t)));
    p.clip(ClipItem::new("lookside").looped(true).fade(0.1));
    unshift(w, p.into_queue());
}

/// `Step::WaitLook` (FETCH-9.5): `look_target = t; wait_yip = rnd(0.8, 2); look::aim_look(toy)`.
/// Toy gone: nothing (the look area would drop the stale target at once anyway, FETCH-10).
pub fn wait_look(w: &mut World, t: ToyRef) {
    let Some(toy) = w.toy(t).copied() else { return };
    w.pet.look_target = Some(t);
    w.pet.wait_yip = w.rnd(0.8, 2.0);
    super::look::aim_look(w, toy.x, toy.y);
}

/// `dropToys()` (FETCH-12, CLIPS-89).
pub fn drop_toys(w: &mut World) {
    let face = w.pet.face;
    for t in w.toys.iter_mut().filter(|t| t.mouth) {
        t.mouth = false;
        t.vx = face * 40.0;
        t.vy = -60.0;
    }
}

/// `mouthPos()` (HOLD-6): the mouth point of the frame on screen; updates `pet.mouth_last`.
pub fn mouth_pos(w: &mut World) -> (f64, f64) {
    let f = clips::current_frame(w);
    mouth_pos_at(w, f)
}

/// HOLD-6 for a given `currentFrame()`. Lean, squash and the per-sheet anchor difference are NOT
/// applied (as the page).
fn mouth_pos_at(w: &mut World, f: Option<Frame>) -> (f64, f64) {
    let m = f.and_then(|f| match hold_src(f.sheet) {
        Some(src) => hold_src_frames(f.sheet).get(f.i).and_then(|&k| w.meta.mouth_at(src, k)),
        None => w.meta.mouth_at(f.sheet, f.i),
    });
    if m.is_some() {
        w.pet.mouth_last = m;
    }
    let mm = m.or(w.pet.mouth_last).unwrap_or(MOUTH_FALLBACK);
    let face = f.map(|f| f.face).unwrap_or(w.pet.face);
    let s = w.pet.scale;
    (w.pet.x + face * mm[0] * s, w.pet.y - w.pet.hop_y + mm[1] * s)
}

/// Sub-steps for a frame `dt` (Q1): equal steps of at most [`PHYS_STEP`].
fn sub_steps(dt: f64) -> usize {
    ((dt / PHYS_STEP - 1e-9).ceil().clamp(1.0, 60.0)) as usize
}

/// One free-toy step (PHYS-3.5..9). Returns the knock volume when it hit the floor hard (S-1).
fn step_toy(t: &mut Toy, r: f64, floor_y: f64, sw: f64, dt: f64) -> Option<f64> {
    let p = prop(t.kind);
    let mut knock = None;
    // PHYS-3.5
    t.vy += GRAV * dt;
    t.x += t.vx * dt;
    t.y += t.vy * dt;
    // PHYS-3.6
    if t.y > floor_y - r {
        let hit = t.vy.abs();
        if hit > 90.0 {
            knock = Some((hit / 2000.0).min(0.5));
        }
        t.y = floor_y - r;
        t.vy = if hit > 90.0 { -t.vy * p.bounce } else { 0.0 };
        t.vx -= t.vx * (p.fric * dt).min(1.0);
    }
    // PHYS-3.7
    if t.x < r {
        t.x = r;
        t.vx = t.vx.abs() * 0.6;
    }
    if t.x > sw - r {
        t.x = sw - r;
        t.vx = -t.vx.abs() * 0.6;
    }
    // PHYS-3.8/9
    let ground = t.y >= floor_y - r - 1.0;
    if p.roll {
        t.rot += t.vx / r * dt * if ground { 1.0 } else { 0.5 };
    } else if !ground {
        t.rot += t.vx * 0.006 * dt;
    } else {
        let flat = js_round(t.rot / PI) * PI;
        t.rot += (flat - t.rot) * (dt * 12.0).min(1.0);
    }
    knock
}

/// `updateToys(dt)` (PHYS-1..5), update step 3. Integrates in fixed 1/60 s sub-steps (Q1, PHYS-5);
/// held toys are skipped, toys in the mouth snap to `mouth_pos`. Knock sounds (S-1).
///
/// The frame's `dt` is cut into equal sub-steps of at most 1/60 s (World has no field for a step
/// accumulator): a resting toy gets at most 43 px/s per step and stays silent. The mouth snap runs
/// once per tick with the frame on screen before the clip advances (Q2: the page's one-tick lag).
pub fn update_toys(w: &mut World, dt: f64) {
    let n = sub_steps(dt);
    let h = dt / n as f64;
    let floor_y = w.screen.floor_y;
    let sw = w.screen.w;
    for idx in 0..w.toys.len() {
        let t = w.toys[idx];
        // PHYS-3.1
        if t.held {
            continue;
        }
        let r = toy_r(w, t.kind);
        // PHYS-3.3: in the jaws.
        if t.mouth {
            let (mx, my) = mouth_pos(w);
            let toy = &mut w.toys[idx];
            toy.x = mx;
            toy.y = my.min(floor_y - r * 0.5);
            toy.vx = 0.0;
            toy.vy = 0.0;
            if !prop(toy.kind).roll {
                toy.rot = 0.0;
            }
            continue;
        }
        for _ in 0..n {
            if let Some(v) = step_toy(&mut w.toys[idx], r, floor_y, sw, h) {
                w.sound(knock_name(t.kind), v, 1.0, 0.0);
            }
        }
    }
}

/// `hitToy(x, y)` (IN-2, HELD-1): first toy not in the mouth within `toyR * 1.6`.
pub fn hit_toy(w: &World, x: f64, y: f64) -> Option<ToyRef> {
    w.toys
        .iter()
        .find(|t| !t.mouth && math::hypot(x - t.x, y - t.y) < toy_r(w, t.kind) * 1.6)
        .map(World::toy_ref)
}

/// Press on a toy (HELD-1 / IN-5.4 after the note checks): `held = true`, `w.press = Press::Toy`.
/// Toy gone: nothing.
pub fn hold_start(w: &mut World, t: ToyRef, x: f64, y: f64) {
    let now = w.now;
    let Some(toy) = w.toy_mut(t) else { return };
    toy.held = true;
    w.press = Some(Press::Toy { toy: t, lx: x, ly: y, vx: 0.0, vy: 0.0, tm: now });
}

/// Move while holding (HELD-2 / IN-6), one coalesced move per tick.
pub fn hold_move(w: &mut World, x: f64, y: f64) {
    let Some(Press::Toy { toy, lx, ly, vx, vy, tm }) = w.press else { return };
    let now = w.now;
    let k = (now - tm).max(1.0) / 1000.0;
    let vx = vx * 0.5 + (x - lx) / k * 0.5;
    let vy = vy * 0.5 + (y - ly) / k * 0.5;
    w.press = Some(Press::Toy { toy, lx: x, ly: y, vx, vy, tm: now });
    let floor = w.screen.floor_y - toy_r(w, toy.kind);
    if let Some(t) = w.toy_mut(toy) {
        t.x = x;
        t.y = y.min(floor);
        t.vx = 0.0;
        t.vy = 0.0;
    }
}

/// Release of a held toy (HELD-4 / IN-8.2): `w.press` already taken by the caller and passed here.
/// Thrown with the last smoothed velocity (Q3, faithful), capped (THROW-5). Toy gone: nothing.
pub fn hold_release(w: &mut World, t: ToyRef, vx: f64, vy: f64) {
    let Some(toy) = w.toy(t).copied() else { return };
    let cap = |v: f64| v.clamp(-FLING_CAP, FLING_CAP);
    throw_toy(w, t.kind, cap(vx), cap(vy), Some((toy.x, toy.y)));
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::super::super::meta::Meta;
    use super::super::super::scene::{FixedMeasure, Screen};
    use super::*;

    fn world() -> World {
        let meta = Meta::parse(include_str!("../../../testdata/beagle/beagle.json")).unwrap();
        let screen = Screen { w: 1920.0, h: 1080.0, floor_y: 1030.0 };
        let mut w = World::new(Arc::new(meta), screen, Box::new(FixedMeasure), 1);
        w.pet.x = 500.0;
        w.pet.y = 1030.0;
        w
    }

    fn add(w: &mut World, kind: ToyKind, x: f64, y: f64) -> ToyRef {
        w.toy_serial += 1;
        let id = w.toy_serial;
        w.toys.push(Toy {
            id,
            kind,
            x,
            y,
            vx: 0.0,
            vy: 0.0,
            rot: 0.0,
            held: false,
            mouth: false,
            kicks: 0,
            nudges: 0,
            home: x,
        });
        ToyRef { kind, id }
    }

    fn close(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-9
    }

    #[test]
    fn toy_radius() {
        let w = world();
        assert!((toy_r(&w, ToyKind::Ball) - 9.583_333).abs() < 1e-5);
        assert!((toy_r(&w, ToyKind::Letter) - 13.333_333).abs() < 1e-5);
    }

    #[test]
    fn resting_toy_stays_silent() {
        for dt in [1.0 / 60.0, 0.05] {
            let mut w = world();
            let rb = toy_r(&w, ToyKind::Ball);
            let rl = toy_r(&w, ToyKind::Letter);
            let b = add(&mut w, ToyKind::Ball, 300.0, 1030.0 - rb);
            let l = add(&mut w, ToyKind::Letter, 700.0, 1030.0 - rl);
            for _ in 0..200 {
                update_toys(&mut w, dt);
            }
            assert!(w.out.sounds.is_empty(), "dt {dt}: {:?}", w.out.sounds);
            assert!(close(w.toy(b).unwrap().y, 1030.0 - rb));
            assert!(close(w.toy(l).unwrap().y, 1030.0 - rl));
            assert!(close(w.toy(b).unwrap().x, 300.0));
        }
    }

    #[test]
    fn falling_ball_knocks_and_settles() {
        let mut w = world();
        let b = add(&mut w, ToyKind::Ball, 300.0, 600.0);
        w.toy_mut(b).unwrap().vx = 200.0;
        for _ in 0..600 {
            update_toys(&mut w, 0.05);
        }
        assert!(!w.out.sounds.is_empty());
        assert!(w.out.sounds.iter().all(|s| s.name == "knock_ball" && s.vol <= 0.5));
        let t = w.toy(b).unwrap();
        assert!(close(t.y, 1030.0 - toy_r(&w, ToyKind::Ball)));
        assert!(t.vx.abs() < 1.0);
    }

    #[test]
    fn walls_bounce_and_held_is_skipped() {
        let mut w = world();
        let b = add(&mut w, ToyKind::Ball, 5.0, 500.0);
        w.toy_mut(b).unwrap().vx = -100.0;
        update_toys(&mut w, 1.0 / 60.0);
        let t = *w.toy(b).unwrap();
        assert!(close(t.x, toy_r(&w, ToyKind::Ball)));
        assert!(close(t.vx, 60.0));
        let l = add(&mut w, ToyKind::Letter, 800.0, 100.0);
        w.toy_mut(l).unwrap().held = true;
        update_toys(&mut w, 0.05);
        assert!(close(w.toy(l).unwrap().y, 100.0));
    }

    #[test]
    fn letter_settles_flat() {
        let mut w = world();
        let r = toy_r(&w, ToyKind::Letter);
        let l = add(&mut w, ToyKind::Letter, 800.0, 1030.0 - r);
        w.toy_mut(l).unwrap().rot = 2.9;
        for _ in 0..120 {
            update_toys(&mut w, 1.0 / 60.0);
        }
        assert!((w.toy(l).unwrap().rot - PI).abs() < 1e-6);
    }

    #[test]
    fn sub_step_counts() {
        assert_eq!(sub_steps(1.0 / 60.0), 1);
        assert_eq!(sub_steps(0.05), 3);
        assert_eq!(sub_steps(0.0), 1);
        assert_eq!(sub_steps(0.02), 2);
    }

    #[test]
    fn mouth_pos_examples() {
        // HOLD-7
        let mut w = world();
        let p = mouth_pos_at(&mut w, Some(Frame { sheet: "run", i: 0, face: 1.0 }));
        assert!(close(p.0, 523.75) && close(p.1, 1030.0 - 30.75));
        let p = mouth_pos_at(&mut w, Some(Frame { sheet: "b_sniff", i: 1, face: -1.0 }));
        assert!(close(p.0, 500.0 - 29.5) && close(p.1, 1012.0));
        // a hold sheet takes the plain frame it was drawn from
        let p = mouth_pos_at(&mut w, Some(Frame { sheet: "run_ball", i: 0, face: 1.0 }));
        assert!(close(p.0, 523.75) && close(p.1, 999.25));
        assert_eq!(w.pet.mouth_last, Some([95.0, -123.0]));
        // a frame with no point reuses the last one; hop lifts it
        w.pet.hop_y = 10.0;
        let p = mouth_pos_at(&mut w, Some(Frame { sheet: "sit", i: 3, face: 1.0 }));
        assert!(close(p.0, 523.75) && close(p.1, 989.25));
        // nothing ever known: [110, -150], pet.face
        let mut w = world();
        w.pet.face = -1.0;
        let p = mouth_pos_at(&mut w, None);
        assert!(close(p.0, 500.0 - 27.5) && close(p.1, 1030.0 - 37.5));
        assert_eq!(w.pet.mouth_last, None);
    }

    #[test]
    fn mouth_over_follows_the_toy() {
        let mut w = world();
        let b = add(&mut w, ToyKind::Ball, 800.0, 1000.0);
        assert!(close(mouth_over_x(&w, b), 772.0));
        w.toy_mut(b).unwrap().x = 200.0;
        assert!(close(mouth_over_x(&w, b), 228.0));
        // same x: pet.face
        w.toy_mut(b).unwrap().x = 500.0;
        assert!(close(mouth_over_x(&w, b), 472.0));
        // the edge margin
        w.toy_mut(b).unwrap().x = 10.0;
        assert!(close(mouth_over_x(&w, b), 130.0 * w.sc()));
        // gone
        w.toys.clear();
        assert!(close(mouth_over_x(&w, b), 500.0));
    }

    #[test]
    fn hit_and_hold() {
        let mut w = world();
        let b = add(&mut w, ToyKind::Ball, 300.0, 1000.0);
        assert_eq!(hit_toy(&w, 310.0, 1005.0), Some(b));
        assert_eq!(hit_toy(&w, 316.0, 1000.0), None);
        w.toy_mut(b).unwrap().mouth = true;
        assert_eq!(hit_toy(&w, 300.0, 1000.0), None);
        w.toy_mut(b).unwrap().mouth = false;

        w.now = 1000.0;
        hold_start(&mut w, b, 300.0, 1000.0);
        assert!(w.toy(b).unwrap().held);
        w.now = 1020.0;
        hold_move(&mut w, 320.0, 1100.0);
        let Some(Press::Toy { vx, vy, lx, tm, .. }) = w.press else { panic!() };
        assert!(close(vx, 500.0) && close(vy, 2500.0) && close(lx, 320.0) && close(tm, 1020.0));
        let t = w.toy(b).unwrap();
        assert!(close(t.x, 320.0) && close(t.y, 1030.0 - toy_r(&w, ToyKind::Ball)));
        // k is at least 1 ms
        hold_move(&mut w, 321.0, 1000.0);
        let Some(Press::Toy { vx, .. }) = w.press else { panic!() };
        assert!(close(vx, 250.0 + 500.0));
    }

    #[test]
    fn drop_and_mouth_steps() {
        let mut w = world();
        let b = add(&mut w, ToyKind::Ball, 300.0, 1000.0);
        let l = add(&mut w, ToyKind::Letter, 400.0, 1000.0);
        mouth_on(&mut w, l);
        assert_eq!(held_toy(&w), Some(l));
        assert_eq!(w.out.sounds[0].name, "knock_letter");
        assert!(close(w.out.sounds[0].vol, 0.12));
        w.pet.face = -1.0;
        drop_toys(&mut w);
        let t = w.toy(l).unwrap();
        assert!(!t.mouth && close(t.vx, -40.0) && close(t.vy, -60.0));
        mouth_on(&mut w, b);
        mouth_off(&mut w, b);
        let t = w.toy(b).unwrap();
        assert!(!t.mouth && close(t.vx, -30.0) && close(t.vy, -40.0));
    }

    #[test]
    fn throw_velocities() {
        let mut w = world();
        for _ in 0..50 {
            let (vx, vy) = throw_vel(&mut w, -1.0);
            assert!((-820.0..=-520.0).contains(&vx));
            assert!((-950.0..=-650.0).contains(&vy));
        }
    }
}
