//! `resize`, boot and `update(dt)` (clips.md CLIPS-10, CLIPS-13, CLIPS-60..66, CLIPS-75, CLIPS-82):
//! the per-tick order of operations, gait speed / phase / motion, the edge clamp, HOME_IDLE sleep,
//! run dust and the sleep z's. Other areas' steps are called at their place in the order.
//! Owner: task CLIPS.

use super::super::scene::{FxKind, Screen};
use super::carry;
use super::clips;
use super::input;
use super::look;
use super::petting;
use super::state::{sign, Action, Clip, Puff, World, ACCEL, EASE_DIST, EDGE, HOME_IDLE, SPEED_RUN, SPEED_SNIFF, SPEED_WALK};
use super::toys;

/// Run-dust spawn interval, s (CLIPS-82).
const PUFF_EVERY: f64 = 0.07;
/// Puff life, s (CLIPS-82).
const PUFF_LIFE: f64 = 0.45;
/// Sleep z interval, s (CLIPS-61.28).
const ZZ_EVERY: f64 = 0.8;
/// Blink length / gap, s (CLIPS-61.6).
const BLINK_LEN: f64 = 0.15;
/// Move-gait bounce margin, px unscaled (CLIPS-65).
const BOUNCE: f64 = 90.0;
/// `DIG_AT` (S-7): dig frames with a stroke.
const DIG_AT: [usize; 6] = [2, 5, 8, 11, 14, 17];

/// `resize()` (CLIPS-10) for a new screen: floor, `pet.x` back on screen, `pet.y` on the floor
/// unless carried, `house_x`. `Screen::floor_y` arrives already computed by the window layer.
pub fn resize(w: &mut World, s: Screen) {
    w.screen = s;
    if w.pet.x < 60.0 || w.pet.x > s.w - 60.0 {
        w.pet.x = s.w * 0.82;
    }
    if w.pet.carry.is_none() {
        w.pet.y = s.floor_y;
    }
    w.house_x = (s.w * 0.14).max(150.0);
}

/// Boot (CLIPS-13): `pet.x = 0.55 W`, on the floor, `clips::entrance`.
pub fn boot(w: &mut World) {
    w.pet.x = 0.55 * w.screen.w;
    w.pet.y = w.screen.floor_y;
    clips::entrance(w);
}

/// `SPEED[name] or 120`, u/s (CLIPS-64).
fn speed_of(name: &str) -> f64 {
    match name {
        "run" => SPEED_RUN,
        "sniff" => SPEED_SNIFF,
        _ => SPEED_WALK,
    }
}

/// CLIPS-61.16: `k = floor(t * fps(sheet) * rate)`.
fn clip_k(w: &World, c: &Clip) -> usize {
    let v = (w.pet.t * w.meta.fps(c.sheet()) * c.rate).floor();
    if v > 0.0 {
        v as usize
    } else {
        0
    }
}

/// CLIPS-64 speed ramp: `v += clamp(want - v, -1.5 ACCEL sc dt, ACCEL sc dt)`.
fn ramp(v: f64, want: f64, sc: f64, dt: f64) -> f64 {
    v + (want - v).max(-ACCEL * 1.5 * sc * dt).min(ACCEL * sc * dt)
}

/// `update(dt)` (CLIPS-61), `dt` already clamped to 0.05 by `Brain::tick`. Exact step order:
/// 1 speedMul, 2 fade, 3 `toys::update_toys`, 4 `carry::lean_step`, 5 tail, 6 blink, 7 squash,
/// 8 puffs, 10 `carry::carried_branch` / `carry::falling` + `carry::fall_step`, 12 `t += dt`,
/// 13 HOME_IDLE, 14 `input::set_hit` from `w.mouse` when no press, 15 edge clamp, 16 k,
/// 17 `clips::hop_step`, 18 `carry::carry_frame`, 19 `look::look_at`, 20 non-loop end,
/// 21 frame (+ S-7/S-8 frame sounds), 23 `clips::tilt_due`, 24 `petting::petting_branch`,
/// 25-26 gait, 27 dust, 28 z's, 29 duration.
///
/// Step 1's `soundTick` (S-10..12: pant bed, snore, sniff trains) is the audio port's; step 22
/// (`toward`) has no native user (bone only, CLIPS-90) and no field, so it is left out.
pub fn update(w: &mut World, dt: f64) {
    // 1
    let dt = dt * w.pet.speed_mul;
    // 2
    if w.pet.fade > 0.0 {
        w.pet.fade -= dt;
    }
    // 3
    toys::update_toys(w, dt);
    // 4
    carry::lean_step(w, dt);
    // 5
    w.pet.tail_t += dt;
    // 6
    w.pet.blink.next -= dt;
    w.pet.blink.t -= dt;
    if w.pet.blink.next <= 0.0 {
        w.pet.blink.t = BLINK_LEN;
        w.pet.blink.next = w.rnd(2.2, 5.0);
    }
    // 7
    if w.pet.squash > 0.0 {
        w.pet.squash -= dt;
    }
    // 8
    w.puffs.retain_mut(|q| {
        q.t += dt;
        q.x += q.vx * dt;
        q.t <= PUFF_LIFE
    });
    // 10
    if w.pet.carry.is_some() {
        if carry::carried_branch(w, dt) {
            return;
        }
    } else if carry::falling(w) {
        carry::fall_step(w, dt);
        return;
    }
    // 11
    if w.pet.clip.is_none() {
        return;
    }
    // 12
    w.pet.t += dt;
    // 13 (CLIPS-75, O-7 faithful: a 10 s sleep every 120 s; O-13 manual)
    if w.pet.action == Action::Home && !w.pet.petting {
        w.pet.since += dt;
        if w.pet.since > HOME_IDLE {
            clips::do_action(w, Action::Sleep, true);
            return;
        }
    }
    // 14
    if w.press.is_none() {
        let on = input::over_pet(w, w.mouse.x, w.mouse.y);
        input::set_hit(w, on);
    }
    // 15
    if w.pet.carry.is_none() && !w.pet.offscreen {
        let m = EDGE * w.sc();
        w.pet.x = w.pet.x.min(w.screen.w - m).max(m);
    }
    clip_steps(w, dt);
}

/// CLIPS-61 steps 16-29 (the clip exists).
fn clip_steps(w: &mut World, dt: f64) {
    // 16
    let Some(c) = w.pet.clip.as_ref() else { return };
    let n = c.seq.len();
    let k = clip_k(w, c);
    let name = c.name;
    // 17
    if c.hop.is_some() {
        clips::hop_step(w);
        return;
    }
    // 18
    if matches!(name, "carry" | "carrydrag" | "carryswing") && w.pet.carry.is_some() {
        carry::carry_frame(w, dt);
        return;
    }
    // 19
    if name.starts_with("look") {
        look::look_at(w, dt);
        return;
    }
    // A clip someone left without frames cannot be stepped (the page would show `undefined`).
    if n == 0 {
        return;
    }
    // 20 (CLIPS-66)
    if !c.looped && k >= n {
        let (last, dur) = (c.seq[n - 1], c.dur);
        w.pet.frame = last;
        if dur != f64::INFINITY && w.pet.t < dur {
            return;
        }
        clips::next(w);
        return;
    }
    // 21
    w.pet.frame = c.seq[k % n];
    frame_sound(w, k, n);
    // 23 (CLIPS-72)
    if name == "wag" && clips::tilt_due(w, k, n) {
        return;
    }
    // 24
    if w.pet.petting {
        petting::petting_branch(w, dt);
        return;
    }
    // 25-26
    if !gait(w, dt, n) {
        return;
    }
    let Some(c) = w.pet.clip.as_ref() else { return };
    let (is_gait, dur) = (c.to.is_some() || c.moves != 0.0, c.dur);
    // 27 (CLIPS-82)
    if name == "run" && is_gait {
        w.fx_t -= dt;
        if w.fx_t <= 0.0 {
            w.fx_t = PUFF_EVERY;
            let (face, sc, scale) = (w.pet.face, w.sc(), w.pet.scale);
            let x = w.pet.x - face * w.rnd(20.0, 50.0) * scale;
            let vx = -face * w.rnd(30.0, 90.0);
            let r = w.rnd(5.0, 9.0) * sc;
            w.puffs.push(Puff { x, y: w.screen.floor_y - 3.0, vx, t: 0.0, r });
        }
    }
    // 28
    if name == "sleep" {
        w.fx_t -= dt;
        if w.fx_t <= 0.0 {
            w.fx_t = ZZ_EVERY;
            let s = w.pet.scale;
            let (x, y) = (w.pet.x + 40.0 * s, w.pet.y - 120.0 * s);
            w.fx(FxKind::Zz, "z", x, y);
        }
    }
    // 29
    if w.pet.t > dur {
        clips::next(w);
    }
}

/// `frameSound(c, k, n)` (S-7 dig strokes, S-8 yawn), once per new `k` of a non-gait clip (the
/// gait's `snd_k` is the leg phase, S-14). Not while carried (dig).
fn frame_sound(w: &mut World, k: usize, n: usize) {
    let carried = w.pet.carry.is_some();
    let Some(c) = w.pet.clip.as_mut() else { return };
    if c.to.is_some() || c.moves != 0.0 || c.snd_k == Some(k) {
        return;
    }
    c.snd_k = Some(k);
    let i = k % n;
    match c.name {
        "dig" if DIG_AT.contains(&i) && !carried => {
            let v = w.rnd(0.3, 0.5);
            w.sound("dig", v, 1.0, 0.0);
        }
        "yawn" if i == 8 => w.sound("yawn", 0.7, 1.0, 0.0),
        _ => {}
    }
}

/// `pawSound(c, k, n)` (S-14) on a new leg-phase index, not while carried.
fn paw_sound(w: &mut World, k: usize, n: usize) {
    let carried = w.pet.carry.is_some();
    let Some(c) = w.pet.clip.as_mut() else { return };
    if c.snd_k == Some(k) {
        return;
    }
    c.snd_k = Some(k);
    let i = k % n;
    let hit = match c.name {
        "walk" => [0, 3, 6, 10].contains(&i),
        "run" => [0, 1, 3, 4].contains(&i),
        _ => false,
    };
    if hit && !carried {
        let v = if c.name == "walk" { w.rnd(0.06, 0.09) } else { w.rnd(0.1, 0.15) };
        w.sound("paw", v, 1.0, 0.0);
    }
}

/// CLIPS-64 / CLIPS-65: gait speed, leg phase and motion while the clip has `to` or `move`.
/// False when the clip arrived (`next()` ran: the rest of the tick is skipped).
fn gait(w: &mut World, dt: f64, n: usize) -> bool {
    let sc = w.sc();
    let Some(c) = w.pet.clip.as_ref() else { return false };
    let (to, moves) = (c.to, c.moves);
    if to.is_none() && moves == 0.0 {
        return true;
    }
    // `c.fast || 1`: a clip built outside `play` may carry 0.
    let fast = if c.fast != 0.0 { c.fast } else { 1.0 };
    let vmax = speed_of(c.name) * sc * fast;
    let (reach, fps, rate) = (c.reach, w.meta.fps(c.sheet()), c.rate);
    let mut want = vmax;
    let tx = to.map(|t| clips::target_x(w, &t));
    // CLIPS-64: toward a (moving) target, ease off near it.
    if let Some(tx) = tx {
        let d = tx - w.pet.x;
        if d.abs() <= reach {
            clips::next(w);
            return false;
        }
        if sign(d) != w.pet.face && d.abs() > reach + 20.0 * sc {
            // O-12: a mirror flip on the spot, no turn clip.
            clips::crossfade(w, 0.12);
            w.pet.face = sign(d);
            if let Some(c) = w.pet.clip.as_mut() {
                c.v = 0.0;
            }
        }
        want = vmax * ((d.abs() - reach) / (EASE_DIST * sc)).clamp(0.2, 1.0);
    }
    let Some(c) = w.pet.clip.as_mut() else { return false };
    c.v = ramp(c.v, want, sc, dt);
    c.ph += dt * fps * rate * (0.45 + 0.55 * c.v / vmax);
    let (v, ph) = (c.v, c.ph);
    let pk = if ph > 0.0 { ph.floor() as usize } else { 0 };
    w.pet.frame = c.seq[pk % n];
    paw_sound(w, pk, n);
    // CLIPS-65: motion.
    if let Some(tx) = tx {
        // The target is live: re-read it (the page recomputes `d`).
        let d = to.map(|t| clips::target_x(w, &t)).unwrap_or(tx) - w.pet.x;
        w.pet.x += w.pet.face * d.abs().min(v * dt);
    } else {
        w.pet.x += w.pet.face * v * moves * dt;
        let ww = w.screen.w;
        if (w.pet.face > 0.0 && w.pet.x > ww - BOUNCE) || (w.pet.face < 0.0 && w.pet.x < BOUNCE) {
            w.pet.x = w.pet.x.min(ww - BOUNCE).max(BOUNCE);
            clips::crossfade(w, 0.15);
            w.pet.face = -w.pet.face;
            if let Some(c) = w.pet.clip.as_mut() {
                c.v *= 0.3;
            }
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    use super::super::super::meta::Meta;
    use super::super::super::scene::FixedMeasure;
    use super::super::state::{ClipItem, Target};

    fn world() -> World {
        let meta = Arc::new(Meta::parse(include_str!("../../../testdata/beagle/beagle.json")).unwrap());
        World::new(meta, Screen { w: 1920.0, h: 1080.0, floor_y: 1030.0 }, Box::new(FixedMeasure), 1)
    }

    /// Ticks at 60 Hz until step 20 would end the (non-loop) clip; returns the elapsed time.
    fn end_time(w: &mut World, it: ClipItem) -> f64 {
        assert!(clips::play(w, it));
        let dt = 1.0 / 60.0;
        for _ in 0..10_000 {
            w.pet.t += dt;
            let c = w.pet.clip.as_ref().unwrap();
            let (n, k) = (c.seq.len(), clip_k(w, c));
            if !c.looped && k >= n && !(c.dur != f64::INFINITY && w.pet.t < c.dur) {
                return w.pet.t;
            }
        }
        panic!("never ends")
    }

    #[test]
    fn timings_clips_67_at_60hz() {
        let mut w = world();
        let tick = 1.0 / 60.0;
        let cases: [(ClipItem, f64); 9] = [
            (ClipItem::new("sitdown").rate(2.6), 0.793),
            (ClipItem::new("sitdown").reverse().rate(3.64), 0.566),
            (ClipItem::new("liedown").rate(1.25), 1.650),
            (ClipItem::new("liedown").reverse().rate(1.75), 1.179),
            (ClipItem::new("turn").rate(3.0), 0.667),
            (ClipItem::new("turn").rate(4.2), 0.476),
            (ClipItem::new("turn").rate(3.0 * 1.7), 0.392),
            (ClipItem::new("fallasleep").rate(0.9), 2.153),
            (ClipItem::new("fallasleep").reverse().rate(1.3), 1.490),
        ];
        for (it, want) in cases {
            let name = it.c;
            let t = end_time(&mut w, it);
            // ends on the first tick at or past n / (fps * rate)
            assert!(t >= want - 0.001 && t < want + tick + 0.001, "{name}: {t} vs {want}");
        }
        let t = end_time(&mut w, ClipItem::new("lift").reverse().range(9, 18).rate(4.2));
        assert!(t >= 0.148 && t < 0.149 + tick + 0.001, "lift: {t}");
        let t = end_time(&mut w, ClipItem::new("b_walk"));
        assert!(t >= 0.25 - 1e-9 && t < 0.25 + tick + 1e-9, "bridge: {t}");
        // a hold with a dur ends on the first tick with t >= dur
        let t = end_time(&mut w, ClipItem::new("liedown").hold().dur(0.4));
        assert!(t >= 0.4 - 1e-9 && t < 0.4 + tick + 1e-9, "hold: {t}");
        // the tilt's 0.035 s step lasts 3 ticks (O-6)
        let t = end_time(&mut w, ClipItem::new("b_tilt3").seq(vec![1]).dur(0.035).rate(100.0));
        assert!((t - 3.0 * tick).abs() < 1e-9, "tilt blink: {t}");
    }

    fn walker(w: &mut World, it: ClipItem) {
        assert!(clips::play(w, it));
        w.pet.x = 900.0;
        w.pet.face = 1.0;
    }

    #[test]
    fn gait_accelerates_to_top_speed() {
        let mut w = world();
        walker(&mut w, ClipItem::new("walk").looped(true).moves(1.0));
        let dt = 1.0 / 60.0;
        let sc = w.sc();
        assert!(gait(&mut w, dt, 13));
        let v1 = w.pet.clip.as_ref().unwrap().v;
        assert!((v1 - ACCEL * sc * dt).abs() < 1e-9);
        // top speed 50 px/s after 120 / 1400 s
        for _ in 0..10 {
            gait(&mut w, dt, 13);
        }
        assert!((w.pet.clip.as_ref().unwrap().v - SPEED_WALK * sc).abs() < 1e-9);
        assert!(w.pet.x > 900.0);
    }

    #[test]
    fn gait_eases_off_near_a_target() {
        let mut w = world();
        walker(&mut w, ClipItem::new("run").looped(true).to(Target::X(2000.0), 1.5).fast(2.0));
        let sc = w.sc();
        let vmax = SPEED_RUN * sc * 2.0;
        w.pet.clip.as_mut().unwrap().v = vmax;
        // within EASE_DIST: want = vmax * (d - reach) / (90 sc), and the slow-down is 1.5 x ACCEL
        w.pet.x = 2000.0 - 1.5 - 0.5 * EASE_DIST * sc;
        let dt = 1.0 / 60.0;
        assert!(gait(&mut w, dt, 6));
        let v = w.pet.clip.as_ref().unwrap().v;
        assert!((v - (vmax - ACCEL * 1.5 * sc * dt)).abs() < 1e-9, "{v}");
        // arrival
        w.pet.x = 2000.0 - 1.0;
        w.pet.queue.push_back(super::super::state::Item::Clip(ClipItem::new("turn").reverse()));
        assert!(!gait(&mut w, dt, 6));
        assert_eq!(w.pet.clip.as_ref().unwrap().name, "turn");
    }

    #[test]
    fn gait_turns_round_and_bounces() {
        let mut w = world();
        walker(&mut w, ClipItem::new("run").looped(true).to(Target::X(100.0), 1.5));
        w.pet.clip.as_mut().unwrap().v = 50.0;
        gait(&mut w, 1.0 / 60.0, 6);
        assert_eq!(w.pet.face, -1.0);
        assert!(w.pet.prev.is_some());
        assert_eq!(w.pet.fade, 0.12);
        // move gait at the right edge
        walker(&mut w, ClipItem::new("walk").looped(true).moves(1.0));
        w.pet.x = 1920.0 - 90.0;
        w.pet.clip.as_mut().unwrap().v = 50.0;
        gait(&mut w, 1.0 / 60.0, 13);
        assert_eq!((w.pet.face, w.pet.x), (-1.0, 1830.0));
        assert!((w.pet.clip.as_ref().unwrap().v - 50.0 * 0.3).abs() < 1e-9);
    }

    #[test]
    fn resize_and_ramp() {
        let mut w = world();
        w.pet.x = 10.0;
        resize(&mut w, Screen { w: 1000.0, h: 800.0, floor_y: 750.0 });
        assert_eq!((w.pet.x, w.pet.y, w.house_x), (820.0, 750.0, 150.0));
        assert_eq!(ramp(0.0, 100.0, 1.0, 0.01), 14.0);
        assert_eq!(ramp(100.0, 0.0, 1.0, 0.01), 79.0);
    }
}
