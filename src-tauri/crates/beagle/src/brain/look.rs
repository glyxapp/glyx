//! Mouse-look blend space (interact.md LOOK-1, LOOK-3..15; toys.md FETCH-10). Owner: task INTERACT.
//!
//! Q7 faithful: `pet.look` persists across look sessions (`doAction('look')` does not reset it).

use super::super::meta::Meta;
use super::super::scene::Name;
use super::clips;
use super::math;
use super::planner::Planner;
use super::state::{
    sign, Action, ClipItem, FaceSrc, Frame, Item, Look, Step, Target, ToyRef, World, FADE, LOOK_IDLE, RATE_SIT,
};

/// A look direction (LOOK-1).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct LookDir {
    pub k: Name,
    pub a: f64,
    pub face: f64,
}

/// `lookDirs()` resolved for the native sheets (LOOK-1): lookside 0, lookupright 30, lookhighright 65,
/// lookupc 90, lookupleft 125, lookleft 180, all face 1. `pet.look.dir` indexes this list.
pub const DIRS: [LookDir; 6] = [
    LookDir { k: "lookside", a: 0.0, face: 1.0 },
    LookDir { k: "lookupright", a: 30.0, face: 1.0 },
    LookDir { k: "lookhighright", a: 65.0, face: 1.0 },
    LookDir { k: "lookupc", a: 90.0, face: 1.0 },
    LookDir { k: "lookupleft", a: 125.0, face: 1.0 },
    LookDir { k: "lookleft", a: 180.0, face: 1.0 },
];

/// LOOK constants (L814-819), amount/s, deg/s, deg, rad/s, s, share.
const LOOK_RATE: f64 = 3.2;
const LOOK_BACK: f64 = 4.5;
const LOOK_TURN: f64 = 320.0;
const LOOK_FAR: f64 = 130.0;
const LOOK_W: f64 = 9.0;
const LOOK_DWELL: f64 = 0.2;
const LOOK_HYST: f64 = 0.25;

/// Head point height above the feet (u x scale): LOOK-8, LOOK-13.
const HEAD_UP: f64 = 190.0;

/// The head angle (deg) toward `(x, y)` from the head point, in (-90, 270] (LOOK-8, LOOK-13).
fn angle_to(w: &World, x: f64, y: f64) -> f64 {
    let up = (w.pet.y - HEAD_UP * w.pet.scale) - y;
    let ang = math::atan2(up, x - w.pet.x).to_degrees();
    if ang < -90.0 {
        ang + 360.0
    } else {
        ang
    }
}

/// LOOK-4: the held toy the pup waits under, if it is still held and the current record of its kind.
fn wait_target(w: &World) -> Option<ToyRef> {
    let r = w.pet.look_target?;
    let held = w.toy(r).is_some_and(|t| t.held);
    let current = w.toy_of(r.kind).is_some_and(|t| t.id == r.id);
    (held && current).then_some(r)
}

/// `lookAt(dt)` (LOOK-3..12), update step 19; `update` returns after it.
pub fn look_at(w: &mut World, dt: f64) {
    // LOOK-4
    let target = wait_target(w);
    if target.is_none() {
        w.pet.look_target = None;
    }
    // LOOK-6: M = T or the mouse
    let mut m = (w.mouse.x, w.mouse.y);
    if let Some(r) = target {
        // LOOK-5.1 (S-5)
        w.pet.wait_yip -= dt;
        if w.pet.wait_yip <= 0.0 {
            w.sound("yip", 0.28, 1.08, 0.0);
            w.pet.wait_yip = w.rnd(2.5, 5.0);
        }
        let (tx, ty) = w.toy(r).map(|t| (t.x, t.y)).unwrap_or(m);
        // LOOK-5.2 carried away: run after it (not eager)
        if (tx - w.pet.x).abs() > 220.0 + 300.0 * w.pet.scale {
            return run_after(w, r, tx);
        }
        m = (tx, ty);
    }
    // LOOK-7 idle: head to the front, then sit
    let idle = w.pet.petting || (target.is_none() && w.now - w.mouse.t > LOOK_IDLE * 1000.0);
    if idle && w.pet.look.p <= 0.02 {
        w.pet.look_blend = None;
        w.pet.queue = vec![
            Item::Clip(ClipItem::new("sitdown").rate(RATE_SIT)),
            Item::Clip(ClipItem::new("wag").looped(true).fade(FADE)),
        ]
        .into();
        w.pet.action = Action::Home;
        return clips::next(w);
    }
    // LOOK-8
    let s = w.pet.scale;
    let dx = m.0 - w.pet.x;
    let up = (w.pet.y - HEAD_UP * s) - m.1;
    let mut ang = angle_to(w, m.0, m.1);
    let (lo, hi) = (DIRS[0].a, DIRS[DIRS.len() - 1].a);
    if ang < lo || ang > hi {
        ang = if (ang - lo).abs() < (ang - hi).abs() { lo } else { hi };
    }
    let below = up < 0.0 && dx.abs() < (60.0 * s).max(-up * 0.6);
    let dist = math::hypot(dx, up);
    let amount = if idle || (below && !w.meta.has_sheet("lookdownright")) {
        0.0
    } else {
        ((dist - 35.0 * s) / (230.0 * s)).clamp(0.0, 1.0)
    };
    // LOOK-9..11
    let mut l = w.pet.look;
    springs(&mut l, ang, amount, dt);
    let fade = choose_dir(&mut l);
    if fade {
        clips::crossfade(w, 0.12);
    }
    w.pet.look = l;
    // LOOK-12
    let d = DIRS[l.dir.unwrap_or(0)];
    let i = frame_at(&w.meta, d.k, l.p);
    w.pet.look_blend = Some(Frame { sheet: d.k, i, face: d.face });
    let (meta, pet) = (&w.meta, &mut w.pet);
    if let Some(c) = pet.clip.as_mut() {
        if c.name != d.k || c.seq.as_slice() != meta.seq(d.k) {
            c.seq = meta.seq(d.k).to_vec();
        }
        c.name = d.k;
        c.face = Some(d.face);
    }
    pet.frame = i;
}

/// LOOK-5.2 / FETCH-10: the toy was carried away; reset the look and run after it.
fn run_after(w: &mut World, r: ToyRef, tx: f64) {
    if w.pet.look.p > 0.15 {
        clips::crossfade(w, 0.15);
    }
    w.pet.look_blend = None;
    w.pet.look.p = 0.0;
    w.pet.look.pv = 0.0;
    w.pet.look_target = None;
    let s = sign(tx - w.pet.x);
    let face = if s != 0.0 { s } else { w.pet.face };
    let mut p = Planner::new(w);
    p.side(FaceSrc::Num(face));
    p.clip(ClipItem::new("run").looped(true).fade(0.08).to(Target::MouthOver(r), 8.0 * w.pet.scale).dur(25.0));
    p.push(Item::Fn(Step::Reached(r)));
    w.pet.queue = p.into_queue().into();
    clips::next(w);
}

/// LOOK-9 (angle spring, through the front beyond LOOK_FAR) and LOOK-10 (amount spring).
fn springs(l: &mut Look, ang: f64, target: f64, dt: f64) {
    let mut want = target;
    let mut rate = LOOK_RATE;
    if (ang - l.a).abs() > LOOK_FAR {
        want = 0.0;
        rate = LOOK_BACK;
        if l.p <= 0.05 {
            l.a = ang;
        }
    } else {
        l.v += (LOOK_W * LOOK_W * (ang - l.a) - 2.0 * LOOK_W * l.v) * dt;
        l.v = l.v.clamp(-LOOK_TURN, LOOK_TURN);
        l.a += l.v * dt;
    }
    if rate == LOOK_BACK {
        l.v = 0.0;
    }
    l.since += dt;
    l.pv += (144.0 * (want - l.p) - 24.0 * l.pv) * dt;
    l.pv = l.pv.clamp(-rate, rate);
    l.p = (l.p + l.pv * dt).clamp(0.0, 1.0);
}

/// LOOK-11: which clip (index into `DIRS`), with hysteresis and dwell; directions compare by index.
/// Sets `l.dir` / `l.since`; true when the switch wants the 0.12 s dissolve.
fn choose_dir(l: &mut Look) -> bool {
    let n = DIRS.len();
    let mut i = 0;
    while i < n - 2 && l.a > DIRS[i + 1].a {
        i += 1;
    }
    let (a, b) = (i, (i + 1).min(n - 1));
    let wgt = if a == b { 0.0 } else { ((l.a - DIRS[a].a) / (DIRS[b].a - DIRS[a].a)).clamp(0.0, 1.0) };
    let mut d = match l.dir {
        Some(cur) if cur == a || cur == b => cur,
        _ if wgt < 0.5 => a,
        _ => b,
    };
    if d == a && wgt > 1.0 - LOOK_HYST {
        d = b;
    } else if d == b && wgt < LOOK_HYST {
        d = a;
    }
    let away = l.dir.is_some_and(|cur| cur != a && cur != b);
    if let Some(cur) = l.dir {
        if d != cur && !away && l.since < LOOK_DWELL {
            d = cur;
        }
    }
    if l.dir == Some(d) {
        return false;
    }
    let fade = l.dir.is_some() && l.p > 0.15;
    l.dir = Some(d);
    l.since = 0.0;
    fade
}

/// `aimLook(M)` (LOOK-13 / FETCH-10): head angle straight at M (plain clamp), amount 0.
pub fn aim_look(w: &mut World, x: f64, y: f64) {
    let ang = angle_to(w, x, y).clamp(DIRS[0].a, DIRS[DIRS.len() - 1].a);
    w.pet.look = Look { a: ang, p: 0.0, v: 0.0, pv: 0.0, dir: None, since: 0.0 };
    w.pet.look_blend = None;
}

/// `frameAt(k, p)` (LOOK-12): nearest ramp entry, first on ties.
pub fn frame_at(meta: &Meta, sheet: &str, p: f64) -> usize {
    let ramp = meta.ramp(sheet);
    let mut best = 0;
    for (i, q) in ramp.iter().enumerate() {
        if (q - p).abs() < (ramp[best] - p).abs() {
            best = i;
        }
    }
    best
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::super::super::scene::{FixedMeasure, Screen};
    use super::*;

    fn world() -> World {
        let meta = Arc::new(Meta::parse(include_str!("../../../testdata/beagle/beagle.json")).unwrap());
        let mut w = World::new(meta, Screen { w: 1920.0, h: 1080.0, floor_y: 1030.0 }, Box::new(FixedMeasure), 1);
        w.pet.x = 500.0;
        w.pet.y = 1030.0;
        w
    }

    fn look(a: f64, dir: Option<usize>, since: f64) -> Look {
        Look { a, p: 0.5, v: 0.0, pv: 0.0, dir, since }
    }

    #[test]
    fn frame_at_nearest_first_on_ties() {
        let w = world();
        assert_eq!(frame_at(&w.meta, "lookleft", 0.031), 5); // 0.031 at 5 and 6
        assert_eq!(frame_at(&w.meta, "lookleft", 0.988), 20); // 0.988 at 20..23
        assert_eq!(frame_at(&w.meta, "lookleft", 0.99), 20);
        assert_eq!(frame_at(&w.meta, "lookleft", 0.5), 11); // 0.529
        assert_eq!(frame_at(&w.meta, "lookleft", 0.0), 0);
        assert_eq!(frame_at(&w.meta, "lookside", 1.0), 16);
        assert_eq!(frame_at(&w.meta, "nosuch", 0.5), 0);
    }

    #[test]
    fn springs_reach_the_cursor() {
        let mut l = Look::default();
        for _ in 0..180 {
            springs(&mut l, 90.0, 1.0, 1.0 / 60.0);
        }
        assert!((l.a - 90.0).abs() < 0.1 && (l.p - 1.0).abs() < 1e-3);
        assert!(l.v.abs() <= LOOK_TURN && (l.since - 3.0).abs() < 1e-9);
        // amount speed is capped at LOOK_RATE
        let mut l = Look::default();
        springs(&mut l, 20.0, 1.0, 0.05);
        springs(&mut l, 20.0, 1.0, 0.05);
        assert!(l.pv <= LOOK_RATE + 1e-12);
        // beyond LOOK_FAR: the amount goes to 0 at LOOK_BACK, the angle jumps once it is front
        let mut l = Look { a: 0.0, p: 0.5, ..Look::default() };
        springs(&mut l, 180.0, 1.0, 0.05);
        assert_eq!((l.a, l.v), (0.0, 0.0));
        assert!(l.p < 0.5 && l.pv >= -LOOK_BACK);
        l.p = 0.04;
        springs(&mut l, 180.0, 1.0, 0.05);
        assert_eq!(l.a, 180.0);
    }

    #[test]
    fn direction_hysteresis_and_dwell() {
        // first pick: nearest by half-way, no dissolve
        let mut l = look(20.0, None, 0.0);
        assert!(!choose_dir(&mut l));
        assert_eq!(l.dir, Some(1));
        // on lookside, 20 deg (w 0.67): kept; 23 deg (w 0.77): switches to lookupright with a dissolve
        let mut l = look(20.0, Some(0), 1.0);
        assert!(!choose_dir(&mut l));
        assert_eq!(l.dir, Some(0));
        let mut l = look(23.0, Some(0), 1.0);
        assert!(choose_dir(&mut l));
        assert_eq!((l.dir, l.since), (Some(1), 0.0));
        // back from lookupright: only below 25 % (7.5 deg)
        let mut l = look(8.0, Some(1), 1.0);
        choose_dir(&mut l);
        assert_eq!(l.dir, Some(1));
        let mut l = look(7.0, Some(1), 1.0);
        choose_dir(&mut l);
        assert_eq!(l.dir, Some(0));
        // dwell: a switch within 0.2 s is held off
        let mut l = look(23.0, Some(0), 0.1);
        assert!(!choose_dir(&mut l));
        assert_eq!(l.dir, Some(0));
        // away: the gaze is past the next clip, switch at once despite the dwell
        let mut l = look(20.0, Some(5), 0.0);
        assert!(choose_dir(&mut l));
        assert_eq!(l.dir, Some(1));
        // the last pair (125..180) uses i = len - 2
        let mut l = look(180.0, None, 0.0);
        choose_dir(&mut l);
        assert_eq!(l.dir, Some(5));
    }

    #[test]
    fn aim_look_plain_clamp() {
        let mut w = world();
        w.pet.look = Look { a: 50.0, p: 0.7, v: 3.0, pv: 1.0, dir: Some(2), since: 1.0 };
        w.pet.look_blend = Some(Frame { sheet: "lookside", i: 3, face: 1.0 });
        aim_look(&mut w, 600.0, 1030.0 - 47.5 - 100.0); // up-right 45 deg
        assert!((w.pet.look.a - 45.0).abs() < 1e-9);
        assert_eq!((w.pet.look.p, w.pet.look.dir, w.pet.look_blend), (0.0, None, None));
        aim_look(&mut w, 600.0, 1100.0); // below-right: clamps to 0
        assert_eq!(w.pet.look.a, 0.0);
        aim_look(&mut w, 400.0, 1000.0); // left and a little below: 180 + a few deg -> 180
        assert_eq!(w.pet.look.a, 180.0);
    }

    #[test]
    fn look_at_follows_the_mouse() {
        let mut w = world();
        w.pet.clip = Some(super::super::state::Clip {
            name: "lookside",
            sheet: None,
            seq: w.meta.seq("lookside").to_vec(),
            looped: true,
            dur: f64::INFINITY,
            moves: 0.0,
            to: None,
            reach: 0.0,
            fast: 1.0,
            rate: 1.0,
            face: None,
            v: 0.0,
            ph: 0.0,
            tilt_at: None,
            hop: None,
            snd_k: None,
        });
        w.now = 10_000.0;
        w.mouse.t = 9_000.0;
        // cursor straight up from the head point, 200 px: angle 90, full amount
        w.mouse.x = 500.0;
        w.mouse.y = 1030.0 - 47.5 - 200.0;
        w.pet.look = Look { a: 90.0, p: 0.0, ..Look::default() };
        for _ in 0..3 {
            look_at(&mut w, 1.0 / 60.0);
        }
        let c = w.pet.clip.as_ref().unwrap();
        assert_eq!((c.name, c.face), ("lookupc", Some(1.0)));
        assert_eq!(w.pet.look.dir, Some(3));
        let lb = w.pet.look_blend.unwrap();
        assert_eq!((lb.sheet, lb.i), ("lookupc", w.pet.frame));
        assert!(w.pet.look.p > 0.0);
        assert_eq!(c.seq.len(), w.meta.seq("lookupc").len());
    }
}
