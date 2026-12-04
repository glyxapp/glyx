//! Carry: lift, hang, swing, lower, release, fall and land (interact.md CAR-1..30; clips.md
//! CLIPS-62/63). Owner: task INTERACT.
//!
//! CAR-30: the page's dead state (`handVx`, `handAx`, `pet.vx` while hanging, `DRAG.x`, carrydrag
//! frames 0-2, `carryFrame`'s `k`) is dropped. Q5 (catching a falling pup, `vy` kept) and Q6 (edge
//! snap after landing) are faithful.

use super::super::scene::Name;
use super::petting::start_item;
use super::state::{
    js_round, Action, Carry, CarryPhase, Clip, ClipItem, Item, Posture, Press, Step, View, World, FADE, GRAV,
    LIFT_A, LIFT_DOWN, LIFT_MIN, RATE_LAND, RATE_SIT, SIT_PART,
};
use super::{clips, toys};

/// CAR constants (L768-775).
const CARRY_STEP: f64 = 9.0;
const CARRY_IDLE: f64 = 4.0;
/// `DRAG.y` px/s, `DRAG.hold` s.
const DRAG_Y: f64 = 300.0;
const DRAG_HOLD: f64 = 0.12;
const LEAN_MAX: f64 = 0.3;
const LEAN_K: f64 = 0.00025;
const SWING_V: f64 = 420.0;
const SWING_STEP: f64 = 12.0;
const SWING_CALM: f64 = 0.5;
/// CAR-7: lift progress speed, 1/s.
const LIFT_SPEED: f64 = 8.0;
/// CAR-16.3: the carrydrag pose used (legs reach down).
const DRAG_DOWN: i32 = 3;

fn is_carry_clip(name: &str) -> bool {
    matches!(name, "carry" | "carrydrag" | "carryswing")
}

fn clip_name(w: &World) -> Option<Name> {
    w.pet.clip.as_ref().map(|c| c.name)
}

/// The drawn sheet / frame override (CAR-17): carry rewrites `clip.name` and `pet.frame` in place.
fn set_frame(w: &mut World, name: Name, frame: usize) {
    if let Some(c) = w.pet.clip.as_mut() {
        c.name = name;
    }
    w.pet.frame = frame;
}

/// JS `indexOf` of `v` in `seq` (-1 when absent).
fn index_of(seq: &[usize], v: usize) -> f64 {
    seq.iter().position(|&x| x == v).map_or(-1.0, |i| i as f64)
}

/// `seq[round(i)]`, clamped to the sequence (the page's indices are always in range).
fn seq_at(seq: &[usize], i: f64) -> usize {
    let n = seq.len();
    if n == 0 {
        return 0;
    }
    seq[(js_round_idx(i)).min(n - 1)]
}

fn js_round_idx(v: f64) -> usize {
    js_round(v).max(0.0) as usize
}

/// CAR-5 / CAR-12: the lift clip built directly (not through `play`).
fn lift_clip(w: &World) -> Clip {
    Clip {
        name: "lift",
        sheet: None,
        seq: w.meta.seq("lift").to_vec(),
        looped: false,
        dur: f64::INFINITY,
        moves: 0.0,
        to: None,
        reach: 0.0,
        fast: 1.0,
        rate: 1.0,
        face: Some(1.0),
        v: 0.0,
        ph: 0.0,
        tilt_at: None,
        hop: None,
        snd_k: None,
    }
}

/// CAR-3: `(sit, p0, span)` for a pickup with the press started at `press_sy`.
pub fn lift_start(w: &World, press_sy: f64) -> (bool, f64, f64) {
    let has_sit = w.meta.has_sheet("sitdown");
    let mid_sit = has_sit && clip_name(w) == Some("sitdown");
    let sit = has_sit && w.pet.view == View::Front && (w.pet.posture == Posture::Sit || mid_sit);
    let ss = w.meta.seq("sitdown");
    let p0 = if mid_sit && ss.len() > 1 {
        (1.0 - index_of(ss, w.pet.frame) / (ss.len() - 1) as f64) * SIT_PART
    } else {
        0.0
    };
    let hang = w.meta.hang(w.pet.scale);
    let min = LIFT_MIN * w.sc() * if sit { 1.25 } else { 1.0 };
    (sit, p0, min.max(press_sy - (w.screen.floor_y - hang)))
}

/// Pick-up (CAR-1..6), from `input::press_move` when the hand rose far enough.
pub fn start_carry(w: &mut World, x: f64, y: f64) {
    let Some(Press::Pet { sx, sy, .. }) = w.press else { return };
    // CAR-2 (pet.vy is NOT reset, Q5)
    w.pet.petting = false;
    w.pet.enjoy = false;
    clips::set_auto(w, false);
    w.pet.action = Action::Carry;
    w.pet.vx = 0.0;
    w.pet.carry_v = [0.0, 0.0];
    w.pet.hop_y = 0.0;
    w.pet.hop_s = 1.0;
    toys::drop_toys(w);
    // CAR-3
    let (sit, p0, span) = lift_start(w, sy);
    let ox = sx - w.pet.x;
    if w.meta.has_sheet("lift") {
        // CAR-4: the dissolve is decided before the clip is replaced.
        let p = &w.pet;
        let no_join = p.view != View::Front || (p.posture != Posture::Stand && !sit);
        let head_turned = p.clip.as_ref().is_some_and(|c| c.name.starts_with("look")) && p.look.p > 0.1;
        if no_join {
            clips::crossfade(w, 0.2);
        } else if head_turned {
            clips::crossfade(w, 0.15);
        }
        // CAR-5
        w.pet.clip = Some(lift_clip(w));
        w.pet.t = 0.0;
        w.pet.view = View::Front;
        w.pet.carry = Some(Carry { ox, px: x, py: y, phase: CarryPhase::Lift, p: p0, p0, sy: y, span, ease: 0.0, sit });
    } else {
        start_item(w, Item::Clip(ClipItem::new("carry").looped(true).fade(FADE)));
        w.pet.carry = Some(Carry { ox, px: x, py: y, phase: CarryPhase::Hang, p: 0.0, p0: 0.0, sy: y, span, ease: 0.25, sit });
    }
    // CAR-6
    w.pet.queue.clear();
    w.pet.posture = Posture::Stand;
}

/// Lean spring (CAR-15), update step 4. Semi-implicit Euler: `lean_v` first, then `lean`.
pub fn lean_step(w: &mut World, dt: f64) {
    let p = &mut w.pet;
    if p.carry.is_some_and(|c| c.phase != CarryPhase::Lift) {
        let target = (p.carry_v[0] * LEAN_K * 0.6 / p.scale).clamp(-LEAN_MAX, LEAN_MAX);
        p.lean_v += ((target - p.lean) * 70.0 - p.lean_v * 5.0) * dt;
    } else {
        p.lean_v += (-p.lean * 90.0 - p.lean_v * 13.0) * dt;
    }
    p.lean += p.lean_v * dt;
}

/// CAR-8: the sheet and frame the lift progress shows.
pub fn lift_frame(w: &World, c: &Carry) -> (Name, usize) {
    if c.sit && c.p < SIT_PART {
        let ss = w.meta.seq("sitdown");
        let i = (1.0 - c.p / SIT_PART) * (ss.len().max(1) - 1) as f64;
        return ("sitdown", seq_at(ss, i));
    }
    let q = if c.sit { ((c.p - SIT_PART) / (1.0 - SIT_PART)).max(0.0) } else { c.p };
    let lift = w.meta.seq("lift");
    let n = lift.len().max(1) as f64;
    ("lift", seq_at(lift, LIFT_A as f64 + (n - 1.0 - LIFT_A as f64) * q))
}

/// Carried branch (CLIPS-62, CAR-7..13), update step 10 while `pet.carry`. True: `update` returns
/// now (lift phase, lowered); false: it continues at step 11 (hang).
pub fn carried_branch(w: &mut World, dt: f64) -> bool {
    let Some(mut c) = w.pet.carry else { return false };
    let hang = w.meta.hang(w.pet.scale);
    let floor = w.screen.floor_y;
    let tx = c.px - c.ox;
    let h = floor - (c.py + hang);
    if c.phase == CarryPhase::Lift {
        // CAR-7
        let want = (c.p0 + (c.sy - c.py) / c.span).clamp(0.0, 1.0);
        c.p += (want - c.p).clamp(-LIFT_SPEED * dt, LIFT_SPEED * dt);
        // CAR-8
        let (name, frame) = lift_frame(w, &c);
        set_frame(w, name, frame);
        // CAR-9
        let up = ((c.p - 0.5) / 0.5).max(0.0);
        let rise = up * up;
        w.pet.x += (tx - w.pet.x) * (dt * 8.0).min(1.0) * c.p * c.p;
        w.pet.y = floor - h.max(0.0) * rise;
        w.pet.vx = 0.0;
        // CAR-10: all four paws up, hang (the lift ends on the carry key: no dissolve)
        if c.p > 0.995 && h >= 0.0 {
            c.phase = CarryPhase::Hang;
            c.ease = 0.25;
            w.pet.carry = Some(c);
            let p = &mut w.pet;
            p.drag = -1;
            p.drag_hold = 0.0;
            p.swing_i = None;
            p.calm = 0.0;
            p.carry_v = [0.0, 0.0];
            p.carry_i = 0.0;
            start_item(w, Item::Clip(ClipItem::new("carry").looped(true)));
        } else {
            w.pet.carry = Some(c);
        }
        // CAR-11
        return true;
    }
    // CAR-12 lowered to the floor by hand: scrub the lift back down
    if h < -4.0 * w.sc() && c.ease <= 0.0 {
        c.phase = CarryPhase::Lift;
        c.span = LIFT_DOWN * w.sc();
        c.sy = c.py + c.span;
        c.p = 1.0;
        c.p0 = 0.0;
        c.sit = false;
        w.pet.carry = Some(c);
        let clip = lift_clip(w);
        w.pet.frame = clip.seq.last().copied().unwrap_or(0);
        w.pet.clip = Some(clip);
        w.pet.t = 0.0;
        return true;
    }
    // CAR-13 follow the hand
    let p = &mut w.pet;
    let ty = floor.min(c.py + hang);
    let k = dt.max(1e-3);
    let vx = (tx - p.x) / k;
    let vy = (ty - p.y) / k;
    let a = (dt * 12.0).min(1.0);
    p.carry_v[0] += (vx - p.carry_v[0]) * a;
    p.carry_v[1] += (vy - p.carry_v[1]) * a;
    if c.ease > 0.0 {
        c.ease -= dt;
        let e = (dt * 14.0).min(1.0);
        p.x += (tx - p.x) * e;
        p.y += (ty - p.y) * e;
    } else {
        p.x = tx;
        p.y = ty;
    }
    p.carry = Some(c);
    // CAR-14
    false
}

/// The fall test of update step 10: `action == fall || y < floorY - 0.5 || vy < 0`.
pub fn falling(w: &World) -> bool {
    w.pet.action == Action::Fall || w.pet.y < w.screen.floor_y - 0.5 || w.pet.vy < 0.0
}

/// Falling branch (CLIPS-63, CAR-21) incl. the landing queue and S-13 sounds; `update` returns after it.
pub fn fall_step(w: &mut World, dt: f64) {
    // CAR-21.1
    w.pet.vy += GRAV * dt;
    w.pet.y += w.pet.vy * dt;
    // CAR-21.2 legs reach down, once
    let carried_pose = clip_name(w).is_some_and(is_carry_clip);
    if w.meta.has_sheet("carrydrag") && carried_pose && w.pet.drag != DRAG_DOWN {
        clips::crossfade(w, 0.08);
        set_frame(w, "carrydrag", DRAG_DOWN as usize);
        w.pet.drag = DRAG_DOWN;
    }
    // CAR-21.3 landing
    if w.pet.y < w.screen.floor_y {
        return;
    }
    let vy = w.pet.vy;
    w.sound("thud", (0.15 + vy / 2500.0).min(0.7), 1.0, 0.0);
    if vy > 1500.0 && w.chance(0.6) {
        w.sound("whimper", 0.35, 1.0, 0.15);
    }
    let p = &mut w.pet;
    p.y = w.screen.floor_y;
    p.vy = 0.0;
    p.action = Action::Land;
    p.posture = Posture::Stand;
    p.view = View::Front;
    p.squash = 0.16;
    let first = if w.meta.has_sheet("lift") {
        let last = w.meta.seq("lift").len().saturating_sub(1);
        ClipItem::new("lift").reverse().range(LIFT_A, last).rate(RATE_LAND)
    } else {
        ClipItem::new("sitdown").reverse().hold().fade(FADE).dur(0.15)
    };
    w.pet.queue = vec![
        Item::Clip(first),
        Item::Clip(ClipItem::new("sitdown").rate(RATE_SIT)),
        Item::Fn(Step::Home),
        Item::Clip(ClipItem::new("wag").looped(true).fade(FADE)),
    ]
    .into();
    clips::next(w);
}

/// CAR-16.5: the carry-loop target index for lean rate `v` (nearest sway entry, first on ties).
fn sway_target(sw: &[f64], v: f64, carry_i: f64, dt: f64) -> f64 {
    if v.abs() < 0.25 {
        return carry_i + CARRY_IDLE * dt;
    }
    let lo = sw.iter().copied().fold(f64::INFINITY, f64::min);
    let hi = sw.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let want = if v > 0.0 { hi } else { lo };
    let f = ((v.abs() - 0.25) / 1.5).min(1.0);
    let off = sw[0] + (want - sw[0]) * f;
    let mut best = 0;
    for (i, o) in sw.iter().enumerate() {
        if (o - off).abs() < (sw[best] - off).abs() {
            best = i;
        }
    }
    best as f64
}

/// `carryFrame(dt)` (CAR-16), update step 18.
pub fn carry_frame(w: &mut World, dt: f64) {
    // CAR-16.1
    let [vx, vy] = w.pet.carry_v;
    let vp = if w.meta.has_sheet("carrydrag") && vy > DRAG_Y && vy > vx.abs() { DRAG_DOWN } else { -1 };
    // CAR-16.2 debounce
    if vp == w.pet.drag {
        w.pet.drag_hold = 0.0;
    } else {
        w.pet.drag_hold += dt;
        if w.pet.drag_hold >= DRAG_HOLD {
            clips::crossfade(w, 0.12);
            w.pet.drag = vp;
            w.pet.drag_hold = 0.0;
        }
    }
    // CAR-16.3
    if w.pet.drag >= 0 {
        let d = w.pet.drag as usize;
        return set_frame(w, "carrydrag", d);
    }
    // CAR-16.4 swing
    if w.meta.has_sheet("carryswing") {
        let n = w.meta.seq("carryswing").len().max(1);
        let mid = (n - 1) as f64 / 2.0;
        let want = mid + (vx / SWING_V).clamp(-1.0, 1.0) * mid;
        let mut si = w.pet.swing_i.unwrap_or(mid);
        si += (want - si).clamp(-SWING_STEP * dt, SWING_STEP * dt);
        w.pet.swing_i = Some(si);
        let i = js_round(si);
        w.pet.calm = if i == mid && vx.abs() < 40.0 { w.pet.calm + dt } else { 0.0 };
        if w.pet.calm < SWING_CALM {
            return set_frame(w, "carryswing", i.max(0.0) as usize);
        }
        if clip_name(w) == Some("carryswing") {
            clips::crossfade(w, 0.15);
        }
    }
    // CAR-16.5 the carry loop (step not wrap-aware)
    let sw = w.meta.sway("carry");
    let n = sw.len();
    if n == 0 {
        return set_frame(w, "carry", 0);
    }
    let tgt = sway_target(sw, w.pet.lean_v, w.pet.carry_i, dt);
    let nf = n as f64;
    let mut ci = w.pet.carry_i;
    ci += (tgt - ci).clamp(-CARRY_STEP * dt, CARRY_STEP * dt);
    ci = ((ci % nf) + nf) % nf;
    w.pet.carry_i = ci;
    set_frame(w, "carry", js_round_idx(ci) % n);
}

/// Release of a pup press while carried (IN-8.3/4, CAR-20). The caller already took `w.press`.
pub fn release_carry(w: &mut World) {
    let Some(c) = w.pet.carry else { return };
    if c.phase == CarryPhase::Hang {
        // IN-8.4: drop; the fall branch (CAR-21) takes over next tick. No horizontal throw.
        let floor = w.screen.floor_y;
        let p = &mut w.pet;
        p.carry = None;
        p.vy = 0.0;
        p.action = Action::Fall;
        if p.y >= floor - 0.5 {
            p.y = floor - 1.0;
        }
        return;
    }
    // CAR-20 let go with the feet still down: ease back, then sit.
    let on_sit = clip_name(w) == Some("sitdown");
    let seq = w.meta.seq(if on_sit { "sitdown" } else { "lift" });
    let f = index_of(seq, w.pet.frame).max(0.0) as usize;
    let last = seq.len().saturating_sub(1);
    let p = &mut w.pet;
    p.carry = None;
    p.action = Action::Land;
    p.posture = Posture::Stand;
    p.view = View::Front;
    p.y = w.screen.floor_y;
    let mut q: Vec<Item> = if on_sit {
        vec![Item::Clip(ClipItem::new("sitdown").range(f, last).rate(RATE_SIT))]
    } else {
        vec![
            Item::Clip(ClipItem::new("lift").reverse().range(LIFT_A, LIFT_A.max(f)).rate(RATE_LAND)),
            Item::Clip(ClipItem::new("sitdown").rate(RATE_SIT)),
        ]
    };
    q.push(Item::Fn(Step::Home));
    q.push(Item::Clip(ClipItem::new("wag").looped(true).fade(FADE)));
    w.pet.queue = q.into();
    clips::next(w);
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::super::super::meta::Meta;
    use super::super::super::scene::{FixedMeasure, Screen};
    use super::*;

    fn world() -> World {
        let meta = Arc::new(Meta::parse(include_str!("../../../testdata/beagle/beagle.json")).unwrap());
        let mut w = World::new(meta, Screen { w: 1920.0, h: 1080.0, floor_y: 1030.0 }, Box::new(FixedMeasure), 1);
        w.pet.x = 500.0;
        w.pet.y = 1030.0;
        w
    }

    fn carry(p: f64, sit: bool) -> Carry {
        Carry { ox: 0.0, px: 500.0, py: 1000.0, phase: CarryPhase::Lift, p, p0: 0.0, sy: 1000.0, span: 20.0, ease: 0.0, sit }
    }

    #[test]
    fn span_and_p0_from_sitting() {
        let mut w = world();
        // sitting front, grabbed high: LIFT_MIN * sc * 1.25 = 20.833
        let (sit, p0, span) = lift_start(&w, 900.0);
        assert!(sit);
        assert_eq!(p0, 0.0);
        assert!((span - 40.0 * 0.25 / 0.6 * 1.25).abs() < 1e-9);
        // grabbed low: press.sy - (floorY - hang) = 1020 - (1030 - 56.775)
        let (_, _, span) = lift_start(&w, 1020.0);
        assert!((span - 46.775).abs() < 1e-9);
        // standing: no 1.25
        w.pet.posture = Posture::Stand;
        let (sit, _, span) = lift_start(&w, 900.0);
        assert!(!sit);
        assert!((span - 40.0 * 0.25 / 0.6).abs() < 1e-9);
        // half-way through sitdown (frame 9 of 18): p0 = (1 - 9/17) * 0.25, counts as sitting
        w.pet.clip = Some(Clip { name: "sitdown", ..lift_clip(&w) });
        w.pet.frame = 9;
        let (sit, p0, _) = lift_start(&w, 900.0);
        assert!(sit);
        assert!((p0 - (1.0 - 9.0 / 17.0) * 0.25).abs() < 1e-12);
        // side-on: never sitting
        w.pet.view = View::Side;
        w.pet.clip = None;
        w.pet.posture = Posture::Sit;
        assert!(!lift_start(&w, 900.0).0);
    }

    #[test]
    fn lift_scrub_frames() {
        let w = world();
        assert_eq!(lift_frame(&w, &carry(0.0, true)), ("sitdown", 17));
        assert_eq!(lift_frame(&w, &carry(0.125, true)), ("sitdown", 9)); // round(8.5) half up
        assert_eq!(lift_frame(&w, &carry(0.25, true)), ("lift", 9));
        assert_eq!(lift_frame(&w, &carry(1.0, true)), ("lift", 18));
        assert_eq!(lift_frame(&w, &carry(0.0, false)), ("lift", 9));
        assert_eq!(lift_frame(&w, &carry(0.5, false)), ("lift", 14)); // round(13.5)
    }

    #[test]
    fn lift_phase_moves_progress_and_frame() {
        let mut w = world();
        w.pet.clip = Some(lift_clip(&w));
        // hand 10 px above sy with span 20: want 0.5, at most 8 dt per tick
        w.pet.carry = Some(Carry { py: 990.0, ..carry(0.0, false) });
        assert!(carried_branch(&mut w, 0.05));
        let c = w.pet.carry.unwrap();
        assert!((c.p - 0.4).abs() < 1e-12);
        assert_eq!(w.pet.frame, 13); // round(9 + 9 * 0.4) = round(12.6)
        assert_eq!(w.pet.y, 1030.0); // rise 0 below p 0.5
        assert!(carried_branch(&mut w, 0.05));
        assert!((w.pet.carry.unwrap().p - 0.5).abs() < 1e-12);
    }

    #[test]
    fn hang_follows_the_hand_and_continues() {
        let mut w = world();
        w.pet.clip = Some(Clip { name: "carry", ..lift_clip(&w) });
        let hang = w.meta.hang(0.25);
        w.pet.carry = Some(Carry { phase: CarryPhase::Hang, px: 520.0, py: 800.0, ..carry(1.0, false) });
        assert!(!carried_branch(&mut w, 0.02));
        assert_eq!((w.pet.x, w.pet.y), (520.0, 800.0 + hang));
        assert!(w.pet.carry_v[0] > 0.0 && w.pet.carry_v[1] < 0.0);
        // lowered below the floor by more than 4 sc: back to the lift, scrubbed from its end
        w.pet.carry = Some(Carry { phase: CarryPhase::Hang, py: 1030.0 - hang + 2.0, ..carry(1.0, false) });
        assert!(carried_branch(&mut w, 0.02));
        let c = w.pet.carry.unwrap();
        assert_eq!(c.phase, CarryPhase::Lift);
        assert!((c.span - 18.75).abs() < 1e-9 && (c.sy - (c.py + c.span)).abs() < 1e-9);
        assert_eq!((w.pet.frame, w.pet.clip.as_ref().unwrap().name), (18, "lift"));
    }

    #[test]
    fn lean_spring_settles() {
        let mut w = world();
        w.pet.carry = Some(Carry { phase: CarryPhase::Hang, ..carry(1.0, false) });
        w.pet.carry_v = [300.0, 0.0]; // target 300 * 0.0006 = 0.18
        for _ in 0..600 {
            lean_step(&mut w, 1.0 / 60.0);
        }
        assert!((w.pet.lean - 0.18).abs() < 1e-6);
        w.pet.carry_v = [5000.0, 0.0]; // saturates at 0.3
        for _ in 0..600 {
            lean_step(&mut w, 1.0 / 60.0);
        }
        assert!((w.pet.lean - 0.3).abs() < 1e-6);
        w.pet.carry = None;
        for _ in 0..600 {
            lean_step(&mut w, 1.0 / 60.0);
        }
        assert!(w.pet.lean.abs() < 1e-6 && w.pet.lean_v.abs() < 1e-5);
    }

    #[test]
    fn swing_and_loop_targets() {
        let mut w = world();
        w.pet.clip = Some(Clip { name: "carry", ..lift_clip(&w) });
        w.pet.carry_v = [420.0, 0.0];
        carry_frame(&mut w, 0.05); // swing 3 -> 3.6
        assert_eq!((w.pet.clip.as_ref().unwrap().name, w.pet.frame), ("carryswing", 4));
        let sw = w.meta.sway("carry");
        assert_eq!(sway_target(sw, -1.0, 7.0, 0.1), 0.0); // sw[0] is the minimum
        assert_eq!(sway_target(sw, 2.0, 7.0, 0.1), 9.0); // 5.4
        assert!((sway_target(sw, 0.1, 7.0, 0.1) - 7.4).abs() < 1e-12);
    }

    #[test]
    fn drop_from_the_hang_falls() {
        let mut w = world();
        w.pet.carry = Some(Carry { phase: CarryPhase::Hang, ..carry(1.0, false) });
        w.pet.vy = -50.0;
        release_carry(&mut w);
        assert!(w.pet.carry.is_none());
        assert_eq!((w.pet.action, w.pet.vy, w.pet.y), (Action::Fall, 0.0, 1029.0));
        assert!(falling(&w));
        fall_step(&mut w, 0.01); // no clip: only the motion, not yet landed (1029 + 0.26)
        assert!((w.pet.vy - 26.0).abs() < 1e-9 && w.pet.y < 1030.0);
    }
}
