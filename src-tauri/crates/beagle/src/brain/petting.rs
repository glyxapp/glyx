//! Petting (interact.md PET-1..16). Owner: task INTERACT.
//!
//! PET-9 is ported as the page has it (Q4): `petting_branch` runs only from update step 24, so the
//! single-frame `petF` holds (non-looping, finished and held at step 20) never reach `pet_tick`.

use super::super::scene::{FxKind, Name};
use super::clips;
use super::planner::Planner;
use super::state::{Action, ClipItem, Item, PetSession, Posture, Press, Step, World, FADE, RATE_LIE};

/// `TILT_OUT` (L164): the six in-between frames out of the wag, with their hold times.
const TILT_OUT: [(Name, usize, f64); 6] = [
    ("b_tilt0", 0, 0.10),
    ("b_tilt0", 1, 0.09),
    ("b_tilt1", 0, 0.08),
    ("b_tilt1", 1, 0.08),
    ("b_tilt2", 0, 0.08),
    ("b_tilt2", 1, 0.08),
];

/// PET-1 step 3 / PET-6: the reaction needs these sheets; PET-9.5 the roll.
fn has(w: &World, k: &str) -> bool {
    w.meta.has_sheet(k)
}

/// `TILT_SHUT` (L215): `tiltshut/0`, else `tilt/3`.
fn tilt_shut(w: &World) -> (Name, usize) {
    if has(w, "tiltshut") {
        ("tiltshut", 0)
    } else {
        ("tilt", 3)
    }
}

/// `PET_PATH` (L224): TILT_OUT, `tilt/2`, `b_tilt3/0`, `b_tilt3/1`, TILT_SHUT (10 entries).
fn pet_path(w: &World) -> [(Name, usize); 10] {
    let t = |i: usize| (TILT_OUT[i].0, TILT_OUT[i].1);
    [t(0), t(1), t(2), t(3), t(4), t(5), ("tilt", 2), ("b_tilt3", 0), ("b_tilt3", 1), tilt_shut(w)]
}

/// `petF(c, i, d, face)` (L225): frame `i` of `c` held `d` s (rate 100 ends it on its first update).
fn pet_f(c: Name, i: usize, d: f64, face: f64) -> Item {
    Item::Clip(ClipItem::new(c).seq(vec![i]).dur(d).rate(100.0).face(face))
}

/// `petHold(face)` (L226): the fond look `tilt/2`, looping, held until replaced.
fn pet_hold(face: f64) -> Item {
    Item::Clip(ClipItem::new("tilt").seq(vec![2]).looped(true).rate(100.0).face(face))
}

/// Plays a queue item now: a clip through `clips::play` (a missing anim is skipped: the queue goes
/// on, CLIPS-30.1); anything else is put in front of the queue and run by `next()`.
pub fn start_item(w: &mut World, it: Item) {
    match it {
        Item::Clip(c) => {
            if !clips::play(w, c) {
                clips::next(w);
            }
        }
        other => {
            w.pet.queue.push_front(other);
            clips::next(w);
        }
    }
}

/// `clip.face ?? 1`.
fn clip_face(w: &World) -> f64 {
    w.pet.clip.as_ref().and_then(|c| c.face).unwrap_or(1.0)
}

/// `press.lastX - pet.x` of a pup press.
fn press_hx(w: &World) -> Option<f64> {
    match w.press {
        Some(Press::Pet { last_x, .. }) => Some(last_x - w.pet.x),
        _ => None,
    }
}

/// `petStart()` (PET-1).
pub fn pet_start(w: &mut World) {
    w.pet.petting = true;
    w.pet.since = 0.0;
    clips::set_auto(w, false);
    // PET-1.2 (LOOK-14: a look brings it to sitting itself)
    let hop = w.pet.clip.as_ref().is_some_and(|c| c.hop.is_some());
    if w.pet.carry.is_some() || hop || w.pet.action == Action::Look {
        return;
    }
    // PET-1.3
    if w.pet.posture != Posture::Sit || w.pet.action != Action::Home {
        clips::do_action(w, Action::Home, false);
        w.pet.petting = true;
    }
}

/// `petEnjoy()` (PET-6).
pub fn pet_enjoy(w: &mut World) {
    let hx = press_hx(w).unwrap_or(0.0);
    let next_t = w.rnd(1.5, 3.0);
    w.pet.enjoy = true;
    w.pet.pet = Some(PetSession { t: 0.0, total: 0.0, next_t, other: 0.0, rolled: false, hx });
    if !has(w, "tilt") || !has(w, "b_tilt3") {
        return;
    }
    let mut q = tilt_in(hand_face(w));
    let first = q.remove(0);
    w.pet.queue = q.into();
    let first = match first {
        Item::Clip(c) => Item::Clip(c.fade(0.06)),
        other => other,
    };
    start_item(w, first);
    // PET-6.3, section 12
    w.sound("pant", 0.3, 1.0, 0.0);
}

/// Update step 24 (CLIPS-61.24, PET-2, PET-9, PET-11), called only while `pet.petting`; the caller
/// returns from `update` after it.
pub fn petting_branch(w: &mut World, dt: f64) {
    // PET-2
    let wag = w.pet.clip.as_ref().is_some_and(|c| c.name == "wag");
    if !w.pet.enjoy && wag && w.pet.action == Action::Home && w.pet.queue.is_empty() {
        pet_enjoy(w);
    }
    // PET-9
    if w.pet.enjoy {
        pet_tick(w, dt);
    }
    // PET-11
    let rate = if w.pet.enjoy { 3.0 } else { 2.0 };
    if w.chance(dt * rate) {
        let x = w.pet.x + w.rnd(-30.0, 30.0) * w.sc();
        let up = if w.pet.posture == Posture::Lie { 110.0 } else { 190.0 };
        let y = w.pet.y - up * w.pet.scale;
        w.fx(FxKind::Heart, "♥", x, y);
    }
}

/// `petTick(dt)` (PET-8/9).
pub fn pet_tick(w: &mut World, dt: f64) {
    // PET-9.1, PET-8
    let Some(mut p) = w.pet.pet else { return };
    p.t += dt;
    p.total += dt;
    if let Some(hx) = press_hx(w) {
        p.hx += (hx - p.hx) * (dt * 2.5).min(1.0);
    }
    w.pet.pet = Some(p);
    // PET-9.2: only from the held fond look
    let tilt = w.pet.clip.as_ref().is_some_and(|c| c.name == "tilt");
    let face = clip_face(w);
    if !tilt || !w.pet.queue.is_empty() {
        return;
    }
    // PET-9.3 the hand on the other side
    if hand_face(w) != face {
        p.other += dt;
        if p.other > 0.4 {
            p.other = 0.0;
            w.pet.pet = Some(p);
            return pet_moment(w, tilt_in(-face));
        }
    } else {
        p.other = 0.0;
    }
    // PET-9.4
    if p.t < p.next_t {
        w.pet.pet = Some(p);
        return;
    }
    p.t = 0.0;
    p.next_t = w.rnd(1.5, 3.5);
    // PET-9.5 roll over
    if p.total > 6.0 && !p.rolled && has(w, "rollover") && has(w, "liedown") {
        p.rolled = true;
        w.pet.pet = Some(p);
        let n = w.meta.seq("rollover").len();
        let q = vec![
            Item::Clip(ClipItem::new("liedown").rate(RATE_LIE)),
            Item::Clip(ClipItem::new("rollover").range(0, 2)),
            Item::Clip(ClipItem::new("rollover").range(3, n.saturating_sub(1)).looped(true)),
        ];
        return pet_moment(w, q);
    }
    w.pet.pet = Some(p);
    // PET-9.6 a contented moment (45 %), eyes shut 0.8-1.6 s
    let r = w.rnd(0.0, 1.0);
    if r < 0.45 {
        let (ss, si) = tilt_shut(w);
        let shut = w.rnd(0.8, 1.6);
        w.pet.queue = vec![
            pet_f("b_tilt3", 1, 0.07, face),
            pet_f(ss, si, shut, face),
            pet_f("b_tilt3", 1, 0.07, face),
            pet_f("b_tilt3", 0, 0.08, face),
            pet_hold(face),
        ]
        .into();
        start_item(w, pet_f("b_tilt3", 0, 0.08, face));
    }
}

/// `petEnd()` (PET-14).
pub fn pet_end(w: &mut World) {
    // PET-14.1, 2
    w.pet.petting = false;
    w.pet.since = 0.0;
    w.mouse.t = w.now;
    let more = w.pet.pet.take().is_some_and(|p| p.total > 1.2);
    // PET-14.3
    if !w.pet.enjoy {
        return;
    }
    // PET-14.4
    w.pet.enjoy = false;
    let name = w.pet.clip.as_ref().map(|c| c.name).unwrap_or("");
    let face = clip_face(w);
    let mut q = match name {
        "rollover" => vec![
            Item::Clip(ClipItem::new("rollover").range(0, w.pet.frame.min(2)).reverse()),
            Item::Clip(ClipItem::new("liedown").hold().dur(0.15)),
        ],
        "liedown" => vec![Item::Clip(ClipItem::new("liedown").hold().dur(0.1))],
        _ => tilt_back(w, face),
    };
    // PET-14.5
    q.push(if more { Item::Fn(Step::AskMore) } else { Item::Clip(ClipItem::new("wag").looped(true).fade(0.06)) });
    // PET-14.6
    w.pet.action = Action::Home;
    let first = q.remove(0);
    w.pet.queue = q.into();
    if first == Item::Fn(Step::AskMore) {
        w.pet.queue.clear();
        ask_more(w);
        clips::next(w);
    } else {
        start_item(w, first);
    }
}

/// `askMore()` (PET-13, `Step::AskMore`): sets the queue and action; does not call `next()`.
pub fn ask_more(w: &mut World) {
    // PET-13.1
    let mut p = Planner::new(w);
    w.sound("yip", 0.35, 1.06, 0.0);
    // PET-13.2
    if has(w, "playbow") && w.chance(0.5) {
        p.front();
        p.clip(ClipItem::new("playbow"));
    } else if has(w, "lift") {
        p.front();
        p.push(Item::Hop { h: Some(60.0), fx: true });
        p.push(Item::Hop { h: Some(85.0), fx: true });
    }
    // PET-13.3, 4
    p.sit();
    p.clip(ClipItem::new("wag").looped(true).fade(FADE));
    w.pet.queue = p.into_queue().into();
    w.pet.action = Action::Home;
}

/// `handFace()` (PET-3): 1 = lean to our left (hand on the left), -1 = mirrored.
pub fn hand_face(w: &World) -> f64 {
    let dz = 3.0 * w.sc();
    let session = w.pet.pet;
    let hx = match session {
        Some(p) => p.hx,
        None => press_hx(w).unwrap_or(0.0),
    };
    if hx < -dz {
        1.0
    } else if hx > dz {
        -1.0
    } else if session.is_some() {
        clip_face(w)
    } else if hx <= 0.0 {
        1.0
    } else {
        -1.0
    }
}

/// `tiltIn(face)` (PET-4): the six TILT_OUT frames, then the held fond look.
pub fn tilt_in(face: f64) -> Vec<Item> {
    let mut q: Vec<Item> = TILT_OUT.iter().map(|&(c, i, d)| pet_f(c, i, d, face)).collect();
    q.push(pet_hold(face));
    q
}

/// `tiltBack(face)` (PET-5): from the frame on screen back along PET_PATH to `b_tilt0/0`, without
/// the frame it starts on; empty when the frame is not on the path.
pub fn tilt_back(w: &World, face: f64) -> Vec<Item> {
    let Some(clip) = w.pet.clip.as_ref() else { return Vec::new() };
    let path = pet_path(w);
    let Some(at) = path.iter().position(|&(c, i)| c == clip.name && i == w.pet.frame) else {
        return Vec::new();
    };
    path[..at]
        .iter()
        .rev()
        .map(|&(c, i)| {
            let d = match c {
                "tilt" => 0.2,
                "b_tilt3" => 0.06,
                _ => 0.08,
            };
            pet_f(c, i, d, face)
        })
        .collect()
}

/// `petMoment(q)` (PET-7): back to straight first, then `q`.
pub fn pet_moment(w: &mut World, q: Vec<Item>) {
    let face = clip_face(w);
    let b = tilt_back(w, face);
    let mut rest: Vec<Item> = if b.is_empty() { q } else { b.into_iter().chain(q).collect() };
    if rest.is_empty() {
        return;
    }
    let first = rest.remove(0);
    w.pet.queue = rest.into();
    start_item(w, first);
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::super::super::meta::Meta;
    use super::super::super::scene::{FixedMeasure, Screen};
    use super::super::state::Clip;
    use super::*;

    fn world() -> World {
        let meta = Arc::new(Meta::parse(include_str!("../../../testdata/beagle/beagle.json")).unwrap());
        let mut w = World::new(meta, Screen { w: 1920.0, h: 1080.0, floor_y: 1030.0 }, Box::new(FixedMeasure), 1);
        w.pet.x = 500.0;
        w.pet.y = 1030.0;
        w
    }

    fn clip(name: Name, face: Option<f64>) -> Clip {
        Clip {
            name,
            sheet: None,
            seq: vec![2],
            looped: true,
            dur: f64::INFINITY,
            moves: 0.0,
            to: None,
            reach: 0.0,
            fast: 1.0,
            rate: 100.0,
            face,
            v: 0.0,
            ph: 0.0,
            tilt_at: None,
            hop: None,
            snd_k: None,
        }
    }

    fn frames(q: &[Item]) -> Vec<(Name, usize, f64)> {
        q.iter()
            .map(|it| match it {
                Item::Clip(c) => (c.c, c.seq.as_ref().unwrap()[0], c.dur.unwrap_or(f64::INFINITY)),
                _ => panic!("not a clip"),
            })
            .collect()
    }

    #[test]
    fn hand_face_sides_and_dead_zone() {
        let mut w = world();
        assert_eq!(hand_face(&w), 1.0); // no press, no session: centre -> 1
        let press = |x: f64| Some(Press::Pet { sx: x, sy: 0.0, last_x: x, stroke: 0.0 });
        w.press = press(498.0);
        assert_eq!(hand_face(&w), 1.0);
        w.press = press(502.0);
        assert_eq!(hand_face(&w), -1.0);
        w.press = press(501.0); // inside the 1.25 px dead zone, right of centre
        assert_eq!(hand_face(&w), -1.0);
        w.press = press(500.0);
        assert_eq!(hand_face(&w), 1.0);
        // with a session the dead zone keeps the clip's face
        w.pet.pet = Some(PetSession { t: 0.0, total: 0.0, next_t: 2.0, other: 0.0, rolled: false, hx: 1.0 });
        w.pet.clip = Some(clip("tilt", Some(-1.0)));
        assert_eq!(hand_face(&w), -1.0);
        w.pet.clip = Some(clip("tilt", None));
        assert_eq!(hand_face(&w), 1.0);
        w.pet.pet.as_mut().unwrap().hx = -2.0;
        assert_eq!(hand_face(&w), 1.0);
    }

    #[test]
    fn tilt_in_ends_in_the_held_look() {
        let q = tilt_in(-1.0);
        assert_eq!(q.len(), 7);
        let Item::Clip(last) = &q[6] else { panic!() };
        assert_eq!((last.c, last.looped, last.dur, last.rate, last.face), ("tilt", Some(true), None, Some(100.0), Some(-1.0)));
        let total: f64 = frames(&q[..6]).iter().map(|f| f.2).sum();
        assert!((total - 0.51).abs() < 1e-9);
    }

    #[test]
    fn tilt_back_from_the_fond_look() {
        let mut w = world();
        w.pet.clip = Some(clip("tilt", Some(1.0)));
        w.pet.frame = 2;
        let q = tilt_back(&w, 1.0);
        assert_eq!(
            frames(&q),
            vec![
                ("b_tilt2", 1, 0.08),
                ("b_tilt2", 0, 0.08),
                ("b_tilt1", 1, 0.08),
                ("b_tilt1", 0, 0.08),
                ("b_tilt0", 1, 0.08),
                ("b_tilt0", 0, 0.08),
            ]
        );
        // from the eyes-shut frame: through b_tilt3 (0.06) and tilt (0.2)
        w.pet.clip = Some(clip("tiltshut", Some(1.0)));
        w.pet.frame = 0;
        let q = frames(&tilt_back(&w, 1.0));
        assert_eq!(q.len(), 9);
        assert_eq!(q[0], ("b_tilt3", 1, 0.06));
        assert_eq!(q[2], ("tilt", 2, 0.2));
        // the wag is not on the path; b_tilt0/0 starts it
        w.pet.clip = Some(clip("wag", None));
        assert!(tilt_back(&w, 1.0).is_empty());
        w.pet.clip = Some(clip("b_tilt0", None));
        assert!(tilt_back(&w, 1.0).is_empty());
    }

    #[test]
    fn pet_tick_counts_and_smooths_outside_the_look() {
        let mut w = world();
        w.pet.clip = Some(clip("wag", None));
        w.press = Some(Press::Pet { sx: 520.0, sy: 0.0, last_x: 520.0, stroke: 0.0 });
        w.pet.pet = Some(PetSession { t: 0.0, total: 0.0, next_t: 2.0, other: 0.0, rolled: false, hx: 0.0 });
        pet_tick(&mut w, 0.1);
        let p = w.pet.pet.unwrap();
        assert!((p.t - 0.1).abs() < 1e-12 && (p.total - 0.1).abs() < 1e-12);
        assert!((p.hx - 20.0 * 0.25).abs() < 1e-12);
    }
}
