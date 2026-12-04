//! The draw list (draw.md semantics: DRAW-9..29, TOY-1..7, FX-2/3, SIG-2.8): turns the world into a
//! `Scene` in world px. No pixels here (render/). Owner: task RENDER.

use super::super::scene::{
    BodyXf, Circle, Ellipse, FrameDraw, FxDraw, FxKind, Pose, PupLayer, Rect, Rgba, Scene, Seg, ToyDraw, ToyKind,
};
use super::state::{Frame, World};
use super::{clips, input, math, notes, toys};

/// The whole picture (DRAW-33 order): pup layer (puffs, speed lines, shadow, pose with dissolve,
/// hit rect), toys (skipping one in the mouth on a hold sheet, TOY-4), the note
/// (`notes::note_view`), fx at their wall-clock animation state.
pub fn scene(w: &World) -> Scene {
    let cur = clips::current_frame(w);
    let hit = if w.pet.leaving { None } else { Some(input::hit_rect(w)) };
    Scene {
        screen: w.screen,
        pup: pup_layer(w, cur, hit),
        toys: toy_draws(w, cur.as_ref()),
        note: notes::note_view(w),
        fx: fx_draws(w),
    }
}

/// `blinkAt(f)` (DRAW-20).
pub fn blink_at(w: &World, f: &Frame) -> Option<(f64, f64)> {
    if w.pet.blink.t <= 0.0 {
        return None;
    }
    if f.sheet == "wag" {
        return w.meta.blink_at("wag", f.i);
    }
    let look_clip = w.pet.clip.as_ref().is_some_and(|c| c.name.starts_with("look"));
    if w.pet.look_blend.is_some() && look_clip && w.pet.look.p < 0.1 {
        // Q1: the page's rule as is, the front look frame's patch for any look sheet / face.
        return w.meta.blink_at("lookside", 0);
    }
    None
}

/// `tailAngle()` (DRAW-19).
pub fn tail_angle(w: &World) -> f64 {
    let t = w.pet.tail_t;
    0.17 * math::sin(std::f64::consts::TAU * 1.7 * t) + 0.05 * math::sin(std::f64::consts::TAU * 0.43 * t)
}

/// A frame to draw with its tail / blink resolved (DRAW-16, DRAW-20; `blink` false for the old pose).
pub fn frame_draw(w: &World, f: &Frame, blink: bool) -> FrameDraw {
    FrameDraw {
        sheet: f.sheet,
        i: f.i,
        face: f.face,
        tail: w.meta.tail_on(f.sheet).then(|| tail_angle(w)),
        blink: if blink { blink_at(w, f) } else { None },
    }
}

const fn rgba(r: u8, g: u8, b: u8, a: f64) -> Rgba {
    Rgba { rgb: [r, g, b], a }
}

/// DRAW-28 `[dy, len]` of the three speed lines.
const LINES: [(f64, f64); 3] = [(70.0, 46.0), (100.0, 64.0), (128.0, 40.0)];

/// The page's `Math.random()` per draw for the speed-line jitter, derived from `(now, line)` so
/// `scene(&World)` stays pure: uniform in [0, 1).
fn jitter(now: f64, i: usize) -> f64 {
    let mut z = now.to_bits() ^ (i as u64 + 1).wrapping_mul(0x9E37_79B9_7F4A_7C15);
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^= z >> 31;
    (z >> 11) as f64 / (1u64 << 53) as f64
}

/// The body transform (DRAW-10..12).
fn body_xf(w: &World) -> BodyXf {
    let p = &w.pet;
    let held = p.carry.is_some() || p.y < w.screen.floor_y - 0.5;
    let pv = if held { w.meta.hang(p.scale) } else { 0.0 };
    let sq = if p.squash > 0.0 { 1.0 - 0.12 * math::sin(std::f64::consts::PI * (1.0 - p.squash / 0.16)) } else { 1.0 };
    let sy = p.hop_s * sq;
    let sx = 1.0 / sy.sqrt();
    BodyXf { x: p.x, y: p.y, pv, hop_y: p.hop_y, lean: p.lean, sx, sy, scale: p.scale }
}

/// The pose (DRAW-24) and its dissolve partner (DRAW-25).
fn pose(w: &World, cur: Option<Frame>) -> Option<Pose> {
    let look = w.pet.clip.as_ref().is_some_and(|c| c.name.starts_with("look"));
    let base = match w.pet.look_blend {
        Some(lb) if look => lb,
        _ => cur?,
    };
    let old = match w.pet.prev {
        Some(prev) if w.pet.fade > 0.0 && w.pet.fade_dur > 0.0 => {
            Some((frame_draw(w, &prev, false), (w.pet.fade / w.pet.fade_dur).min(1.0)))
        }
        _ => None,
    };
    Some(Pose { xf: body_xf(w), new: frame_draw(w, &base, true), old })
}

/// The pup's layer: puffs, speed lines, shadow, pose, hit rect (DRAW-27..29, DRAW-24/25).
fn pup_layer(w: &World, cur: Option<Frame>, hit: Option<Rect>) -> PupLayer {
    let p = &w.pet;
    let s = p.scale;
    let floor = w.screen.floor_y;
    let puffs = w
        .puffs
        .iter()
        .map(|q| Circle {
            x: q.x,
            y: q.y - q.t * 18.0,
            r: q.r * (1.0 + q.t * 3.0),
            color: rgba(160, 120, 80, 0.3 * (1.0 - q.t / 0.45)),
        })
        .collect();
    let running = p.clip.as_ref().is_some_and(|c| c.name == "run" && (c.to.is_some() || c.moves != 0.0));
    let mut lines = Vec::new();
    if running && !p.petting {
        for (k, (dy, len)) in LINES.iter().enumerate() {
            let x0 = p.x - p.face * (95.0 + jitter(w.now, k) * 10.0) * s;
            let y = p.y - dy * s;
            let x1 = x0 - p.face * len * s / 0.6;
            lines.push(Seg { x0, y0: y, x1, y1: y, width: 2.2, color: rgba(120, 85, 55, 0.28) });
        }
    }
    let lift = floor - p.y + p.hop_y;
    let sw = (1.0 - lift / 400.0).max(0.35);
    let shadow = Ellipse { x: p.x, y: floor + 2.0, rx: 95.0 * s * sw, ry: 12.0 * s * sw, color: rgba(90, 55, 30, 0.18) };
    PupLayer { puffs, lines, shadow, pose: pose(w, cur), hit, redraw: running }
}

/// The original prop aspect `h / w` (TOY-2): ball 201/205, letter 198/300.
fn aspect(kind: ToyKind) -> f64 {
    match kind {
        ToyKind::Ball => 201.0 / 205.0,
        ToyKind::Letter => 198.0 / 300.0,
    }
}

/// Toys in insertion order (TOY-1..7). `cur` = the current frame (TOY-4 hold-sheet test).
fn toy_draws(w: &World, cur: Option<&Frame>) -> Vec<ToyDraw> {
    let on_hold = cur.is_some_and(|f| toys::hold_src(f.sheet).is_some());
    let floor = w.screen.floor_y;
    w.toys
        .iter()
        .filter(|t| !(t.mouth && on_hold))
        .map(|t| {
            let tw = w.meta.prop_w(t.kind.key()) * w.sc() * if t.mouth { 0.85 } else { 1.0 };
            let th = tw * aspect(t.kind);
            let r = toys::toy_r(w, t.kind);
            if t.mouth {
                return ToyDraw { kind: t.kind, cx: t.x, cy: t.y, w: tw, h: th, rot: t.rot, shadow: None, hit: None };
            }
            let lift = floor - r - t.y;
            let sh = (1.0 - lift / 300.0).max(0.3);
            let shadow = Ellipse { x: t.x, y: floor + 2.0, rx: tw * 0.45 * sh, ry: 5.0 * sh, color: rgba(90, 55, 30, 0.16) };
            let cy = match t.kind {
                ToyKind::Ball => t.y,
                ToyKind::Letter => t.y + r - th / 2.0,
            };
            let hit = Circle { x: t.x, y: t.y, r: r * 1.6, color: rgba(0, 0, 0, 0.0) };
            ToyDraw { kind: t.kind, cx: t.x, cy, w: tw, h: th, rot: t.rot, shadow: Some(shadow), hit: Some(hit) }
        })
        .collect()
}

/// CSS `ease-out` = `cubic-bezier(0, 0, 0.58, 1)` at time fraction `tau` (FX-2).
fn ease_out(tau: f64) -> f64 {
    let tau = tau.clamp(0.0, 1.0);
    let bx = |u: f64| 3.0 * 0.58 * (1.0 - u) * u * u + u * u * u;
    let (mut lo, mut hi) = (0.0f64, 1.0f64);
    for _ in 0..40 {
        let m = 0.5 * (lo + hi);
        if bx(m) < tau {
            lo = m;
        } else {
            hi = m;
        }
    }
    let u = 0.5 * (lo + hi);
    3.0 * (1.0 - u) * u * u + u * u * u
}

/// fx glyphs at their wall-clock state (FX-2/3); finished ones (after their duration) are dropped.
fn fx_draws(w: &World) -> Vec<FxDraw> {
    w.fx
        .iter()
        .filter_map(|f| {
            let (dur, l) = match f.kind {
                FxKind::Heart => (1.2, 27.0),
                FxKind::Zz => (2.2, 24.3),
            };
            let tau = ((w.now - f.born) / 1000.0 / dur).max(0.0);
            if tau >= 1.0 {
                return None;
            }
            let e = ease_out(tau);
            Some(FxDraw {
                kind: f.kind,
                text: f.text,
                cx: f.x + f.dx * e,
                cy: f.y + l / 2.0 - 70.0 * e,
                scale: 0.6 + 0.5 * e,
                alpha: 1.0 - e,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::super::super::meta::Meta;
    use super::super::super::scene::{FixedMeasure, Screen};
    use super::super::state::{Carry, CarryPhase, Clip, Fx, Puff, Toy, DESKTOP_SCALE};
    use super::*;

    fn world() -> World {
        let meta = Meta::parse(include_str!("../../../testdata/beagle/beagle.json")).unwrap();
        let screen = Screen { w: 1920.0, h: 1080.0, floor_y: 1030.0 };
        let mut w = World::new(Arc::new(meta), screen, Box::new(FixedMeasure), 7);
        w.pet.x = 800.0;
        w.pet.y = 1030.0;
        w.now = 10_000.0;
        w
    }

    fn clip(name: &'static str) -> Clip {
        Clip {
            name,
            sheet: None,
            seq: vec![0, 1, 2],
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
        }
    }

    fn toy(kind: ToyKind, mouth: bool) -> Toy {
        Toy { id: 1, kind, x: 700.0, y: 1000.0, vx: 0.0, vy: 0.0, rot: 0.3, held: false, mouth, kicks: 0, nudges: 0, home: 0.0 }
    }

    fn close(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-9
    }

    #[test]
    fn hold_sheet_toy_skipped() {
        let mut w = world();
        w.toys.push(toy(ToyKind::Ball, true));
        let run_ball = Frame { sheet: "run_ball", i: 0, face: 1.0 };
        assert!(toy_draws(&w, Some(&run_ball)).is_empty());
        let wag = Frame { sheet: "wag", i: 0, face: 1.0 };
        let t = toy_draws(&w, Some(&wag));
        assert_eq!(t.len(), 1);
        let sc = DESKTOP_SCALE / 0.6;
        assert!(close(t[0].w, 46.0 * sc * 0.85));
        assert!(close(t[0].h, t[0].w * 201.0 / 205.0));
        assert!(t[0].shadow.is_none() && t[0].hit.is_none());
        assert_eq!((t[0].cx, t[0].cy, t[0].rot), (700.0, 1000.0, 0.3));
    }

    #[test]
    fn free_letter_geometry() {
        let mut w = world();
        w.toys.push(toy(ToyKind::Ball, false));
        let mut l = toy(ToyKind::Letter, false);
        l.id = 2;
        w.toys.push(l);
        let t = toy_draws(&w, None);
        assert_eq!(t.len(), 2);
        assert_eq!(t[1].kind, ToyKind::Letter);
        let sc = DESKTOP_SCALE / 0.6;
        let (lw, r) = (64.0 * sc, 64.0 * sc / 2.0);
        let lh = lw * 198.0 / 300.0;
        assert!(close(t[1].w, lw) && close(t[1].h, lh));
        assert!(close(t[1].cy, 1000.0 + r - lh / 2.0));
        let hit = t[1].hit.unwrap();
        assert!(close(hit.r, r * 1.6) && close(hit.y, 1000.0));
        let sh = t[1].shadow.unwrap();
        let k = (1.0f64 - (1030.0 - r - 1000.0) / 300.0).max(0.3);
        assert!(close(sh.y, 1032.0) && close(sh.rx, lw * 0.45 * k) && close(sh.ry, 5.0 * k));
        assert_eq!(sh.color, rgba(90, 55, 30, 0.16));
    }

    #[test]
    fn dissolve_weights_and_blink() {
        let mut w = world();
        w.pet.clip = Some(clip("wag"));
        w.pet.blink.t = 0.1;
        w.pet.prev = Some(Frame { sheet: "lookside", i: 2, face: -1.0 });
        w.pet.fade = 0.05;
        w.pet.fade_dur = 0.15;
        w.pet.tail_t = 0.3;
        let cur = Frame { sheet: "wag", i: 3, face: 1.0 };
        let l = pup_layer(&w, Some(cur), None);
        let pose = l.pose.unwrap();
        assert_eq!(pose.new.sheet, "wag");
        assert_eq!(pose.new.blink, w.meta.blink_at("wag", 3));
        assert!(pose.new.blink.is_some());
        assert!(pose.new.tail.is_none());
        let (old, k) = pose.old.unwrap();
        assert!(close(k, 1.0 / 3.0));
        assert_eq!((old.sheet, old.i, old.face), ("lookside", 2, -1.0));
        assert!(old.blink.is_none());
        assert_eq!(old.tail, Some(tail_angle(&w)));
        // No fade left: no old pose.
        w.pet.fade = 0.0;
        assert!(pup_layer(&w, Some(cur), None).pose.unwrap().old.is_none());
        // No frame: no pose.
        assert!(pup_layer(&w, None, None).pose.is_none());
    }

    #[test]
    fn look_blend_base_and_lookside_blink() {
        let mut w = world();
        w.pet.clip = Some(clip("lookupright"));
        w.pet.look_blend = Some(Frame { sheet: "lookupright", i: 1, face: 1.0 });
        w.pet.blink.t = 0.1;
        w.pet.look.p = 0.05;
        let cur = Frame { sheet: "wag", i: 0, face: 1.0 };
        let pose = pup_layer(&w, Some(cur), None).pose.unwrap();
        assert_eq!(pose.new.sheet, "lookupright");
        assert_eq!(pose.new.blink, w.meta.blink_at("lookside", 0));
        assert!(pose.new.tail.is_some());
        w.pet.look.p = 0.2;
        assert!(pup_layer(&w, Some(cur), None).pose.unwrap().new.blink.is_none());
        w.pet.blink.t = 0.0;
        w.pet.look.p = 0.0;
        assert!(pup_layer(&w, Some(cur), None).pose.unwrap().new.blink.is_none());
    }

    #[test]
    fn body_xf_hang_and_squash() {
        let mut w = world();
        let xf = body_xf(&w);
        assert_eq!((xf.pv, xf.sx, xf.sy), (0.0, 1.0, 1.0));
        w.pet.carry = Some(Carry {
            ox: 0.0,
            px: 0.0,
            py: 0.0,
            phase: CarryPhase::Hang,
            p: 0.0,
            p0: 0.0,
            sy: 1.0,
            span: 0.0,
            ease: 0.0,
            sit: false,
        });
        assert!(close(body_xf(&w).pv, 56.775));
        w.pet.carry = None;
        w.pet.squash = 0.08;
        let xf = body_xf(&w);
        assert!(close(xf.sy, 0.88) && close(xf.sx, 1.0 / 0.88f64.sqrt()));
    }

    #[test]
    fn speed_lines_puffs_shadow() {
        let mut w = world();
        let mut c = clip("run");
        c.moves = 1.0;
        w.pet.clip = Some(c);
        w.pet.face = -1.0;
        w.puffs.push(Puff { x: 780.0, y: 1027.0, vx: 0.0, t: 0.15, r: 3.0 });
        let l = pup_layer(&w, None, Some(Rect::default()));
        assert!(l.redraw);
        assert_eq!(l.lines.len(), 3);
        let s = w.pet.scale;
        for (seg, (dy, len)) in l.lines.iter().zip(LINES) {
            let back = seg.x0 - 800.0; // face -1: behind = +x
            assert!(back >= 95.0 * s && back < 105.0 * s, "{back}");
            assert!(close(seg.x1 - seg.x0, len * s / 0.6));
            assert!(close(seg.y0, 1030.0 - dy * s));
        }
        let q = l.puffs[0];
        assert!(close(q.y, 1027.0 - 0.15 * 18.0) && close(q.r, 3.0 * 1.45) && close(q.color.a, 0.3 * (1.0 - 0.15 / 0.45)));
        assert!(close(l.shadow.rx, 95.0 * s) && close(l.shadow.ry, 12.0 * s) && close(l.shadow.y, 1032.0));
        // Petting: no lines, still redrawn (SIG-2.8).
        w.pet.petting = true;
        let l = pup_layer(&w, None, None);
        assert!(l.lines.is_empty() && l.redraw);
        // Lifted 400 px: the shadow shrinks to 35 %.
        w.pet.y = 630.0;
        assert!(close(pup_layer(&w, None, None).shadow.rx, 95.0 * s * 0.35));
    }

    #[test]
    fn fx_bezier_endpoints() {
        let mut w = world();
        w.fx.push(Fx { kind: FxKind::Heart, text: "♥", x: 100.0, y: 200.0, dx: 10.0, born: w.now });
        w.fx.push(Fx { kind: FxKind::Zz, text: "z", x: 100.0, y: 200.0, dx: -10.0, born: w.now - 2199.0 });
        w.fx.push(Fx { kind: FxKind::Heart, text: "♥", x: 0.0, y: 0.0, dx: 0.0, born: w.now - 1200.0 });
        let f = fx_draws(&w);
        assert_eq!(f.len(), 2);
        assert_eq!((f[0].cx, f[0].cy, f[0].scale, f[0].alpha), (100.0, 213.5, 0.6, 1.0));
        assert!((f[1].cx - 90.0).abs() < 1e-3 && (f[1].cy - (200.0 + 12.15 - 70.0)).abs() < 1e-2);
        assert!((f[1].scale - 1.1).abs() < 1e-3 && f[1].alpha < 1e-3);
        assert!(close(ease_out(0.0), 0.0) && (ease_out(1.0) - 1.0).abs() < 1e-9);
        // ease-out runs ahead of linear time.
        assert!(ease_out(0.5) > 0.6 && ease_out(0.5) < 0.75);
    }

    #[test]
    fn jitter_is_uniformish() {
        let v: Vec<f64> = (0..1000).map(|k| jitter(k as f64 * 16.7, k % 3)).collect();
        assert!(v.iter().all(|x| (0.0..1.0).contains(x)));
        let mean = v.iter().sum::<f64>() / v.len() as f64;
        assert!((mean - 0.5).abs() < 0.05);
    }
}
