//! The note bubble's pixels (draw.md NOTE-9..19, toys.md NOTE-7..11): outline path with arcTo
//! corners and the quadratic tail, Gaussian drop shadow, shaded lower edge, mitred stroke, header
//! icon and text, pop-in. Owner: task NOTE.
//!
//! - Pop-in (NOTE-9, Q3): the MAY variant. The bubble is rendered at alpha 1 and scale 1 into a
//!   scratch buffer, then composited with group alpha `e` and scale `0.9 + 0.1 e` about the tail tip
//!   (bilinear). Differs from the page (per-operation alpha) only during the 0.18 s pop; the shadow
//!   is scaled with the rest during the pop.
//! - Path (NOTE-10): arcs as quarter circles and the two quadratics, flattened to <= 0.25 device px.
//!   Fill coverage is the exact pixel area of the polygon (signed-area accumulation).
//! - Shadow (NOTE-11, Q5 as written): the fill's coverage offset (0, +4) DEVICE px, separable
//!   Gaussian of sigma 8 DEVICE px (not scaled by the DPR or the pop), truncated at 3 sigma,
//!   colour rgba(40,20,5,0.30); then the fill #fff8f1.
//! - Shade band (NOTE-12): the rect `(x, b - 4, w, 4 + 9)`'s pixel coverage x the path coverage.
//! - Stroke (NOTE-13): 1.6 world px centred on the path, miter joins (limit 10): coverage of the path
//!   offset outwards by 0.8 minus the path offset inwards by 0.8 (the tail tip comes to a point
//!   2.9 px beyond `(tx, ty)`).

use std::collections::hash_map::DefaultHasher;
use std::f64::consts::{FRAC_PI_2, PI};
use std::hash::{Hash, Hasher};

use super::super::scene::{NoteDraw, NoteFont, Rect};
use super::canvas::{premul, Canvas, Image};
use super::text::{blend_over, Align, Baseline, TextRaster, TextRun};

/// `NOTE` constants (toys.md NOTE-1).
const R: f64 = 12.0;
const TAIL: f64 = 9.0;
const PAD: f64 = 12.0;
const FILL: [u8; 3] = [0xff, 0xf8, 0xf1];
const SHADE: [u8; 3] = [0xfb, 0xe6, 0xd2];
const LINE: [u8; 3] = [0x9a, 0x4a, 0x1c];
const INK: [u8; 3] = [0x4a, 0x33, 0x24];
const SOFT: [u8; 3] = [0x6b, 0x50, 0x40];
const ACC: [u8; 3] = [0xb0, 0x70, 0x3f];
const GREY: [u8; 3] = [0xb8, 0x9a, 0x86];
/// NOTE-11: rgba(40,20,5,0.30), blur 16 (sigma 8), offset (0, 4), device px.
const SHADOW: [u8; 3] = [40, 20, 5];
const SHADOW_A: f64 = 0.30;
const SIGMA: f64 = 8.0;
const SHADOW_DY: usize = 4;
/// NOTE-13.
const STROKE: f64 = 1.6;
const MITER_LIMIT: f64 = 10.0;
/// Flattening tolerance, device px (NOTE-10).
const TOL: f64 = 0.25;

/// NOTE-18: `'+' + more + MORE_SUFFIX`, then the hint.
pub const MORE_SUFFIX: &str = " tin nữa";
pub const HINT: &str = " · bấm để đóng";
const CLOSE: &str = "×";
/// The paw when `props/paw.png` is not staged (toys.md NOTE-15): Segoe UI Emoji, drawn in `ACC`.
const PAW_GLYPH: &str = "🐾";

type Pt = (f64, f64);

/// The world rect the bubble can cover at `dpr`: box + tail + shadow (blur 3 sigma + offset, in
/// device px, so the widest at DPR 1) + stroke: `(3 * 8 + 4)` device px / dpr + the stroke + 2 px round
/// `[x, y, w, h + tail]` (the tail's miter tip is 2.9 px below `ty`, inside the stroke + 2 px).
pub fn bounds_at(n: &NoteDraw, dpr: f64) -> Rect {
    let reach = (3.0 * SIGMA + SHADOW_DY as f64) / dpr.max(0.5);
    Rect { x: n.x, y: n.y, w: n.w, h: n.h + TAIL }.pad(reach + STROKE + 2.0)
}

/// Picture signature; None while `n.animating` (pop-in).
pub fn sig(n: &NoteDraw) -> Option<u64> {
    if n.animating {
        return None;
    }
    let mut h = DefaultHasher::new();
    for v in [n.x, n.y, n.w, n.h, n.tx, n.ty] {
        ((v * 2.0).round() as i64).hash(&mut h);
    }
    ((n.pop * 1000.0).round() as i64).hash(&mut h);
    n.icon_app.hash(&mut h);
    n.head.hash(&mut h);
    n.time.hash(&mut h);
    n.title.hash(&mut h);
    n.body.hash(&mut h);
    n.more.hash(&mut h);
    Some(h.finish())
}

/// Draws the bubble into a cleared canvas. `icon`: the app's cached icon (16 px) or None; `paw`: the
/// staged paw (15 px) or None (then the Segoe UI Emoji fallback or no icon, NOTE-15).
pub fn draw(c: &mut Canvas, n: &NoteDraw, text: &mut TextRaster, icon: Option<&Image>, paw: Option<&Image>) {
    if c.w == 0 || c.h == 0 || c.px.len() < c.w * c.h {
        return;
    }
    let e = n.pop.clamp(0.0, 1.0);
    if e <= 0.0 {
        return;
    }
    if e >= 1.0 {
        paint(c, n, text, icon, paw);
        return;
    }
    let mut buf = vec![0u32; c.w * c.h];
    {
        let mut s = Canvas { px: &mut buf, w: c.w, h: c.h, org: c.org, dpr: c.dpr };
        paint(&mut s, n, text, icon, paw);
    }
    let tip = c.to_dev(n.tx, n.ty);
    pop_composite(c, &buf, tip, 0.9 + 0.1 * e, e);
}

/// The bubble at alpha 1 and scale 1 (NOTE-10..18).
fn paint(c: &mut Canvas, n: &NoteDraw, text: &mut TextRaster, icon: Option<&Image>, paw: Option<&Image>) {
    let (w, h) = (c.w, c.h);
    let dev: Vec<Pt> = outline(n, c.dpr).iter().map(|p| c.to_dev(p.0, p.1)).collect();
    let cov = coverage(&dev, w, h);
    let shadow = blur(&shift_down(&cov, w, h, SHADOW_DY), w, h, SIGMA);
    let hw = STROKE * c.dpr / 2.0;
    let outer = coverage(&offset(&dev, hw), w, h);
    let inner = coverage(&offset(&dev, -hw), w, h);
    let b = n.y + n.h;
    let (sx0, sy0) = c.to_dev(n.x, b - 4.0);
    let (sx1, sy1) = c.to_dev(n.x + n.w, b + TAIL);
    for j in 0..h {
        let vy = overlap(j as f64, sy0, sy1);
        let row = j * w;
        for i in 0..w {
            let k = row + i;
            let (sh, fc) = (shadow[k] as f64, cov[k] as f64);
            let ring = (outer[k] - inner[k]).clamp(0.0, 1.0) as f64;
            if sh <= 0.0 && fc <= 0.0 && ring <= 0.0 {
                continue;
            }
            let mut p = c.px[k];
            if sh > 0.0 {
                p = blend_over(p, premul(SHADOW, SHADOW_A * sh));
            }
            if fc > 0.0 {
                p = blend_over(p, premul(FILL, fc));
                let band = fc * vy * overlap(i as f64, sx0, sx1);
                if band > 0.0 {
                    p = blend_over(p, premul(SHADE, band));
                }
            }
            if ring > 0.0 {
                p = blend_over(p, premul(LINE, ring));
            }
            c.px[k] = p;
        }
    }
    header_and_text(c, n, text, icon, paw);
}

fn run(font: NoteFont, text: &str, x: f64, y: f64, baseline: Baseline, align: Align, rgb: [u8; 3]) -> TextRun<'_> {
    TextRun { font, text, x, y, baseline, align, rgb, alpha: 1.0 }
}

/// NOTE-14..18.
fn header_and_text(c: &mut Canvas, n: &NoteDraw, text: &mut TextRaster, icon: Option<&Image>, paw: Option<&Image>) {
    let yy = n.y + PAD + 8.0;
    let mut hx = n.x + PAD;
    if let Some(img) = icon.filter(|i| i.w > 0 && i.h > 0) {
        draw_image(c, img, [hx, yy - 8.0, 16.0, 16.0]);
        hx += 16.0 + 5.0;
    } else if let Some(img) = paw.filter(|i| i.w > 0 && i.h > 0) {
        draw_image(c, img, [hx, yy - 7.5, 15.0, 15.0]);
        hx += 15.0 + 5.0;
    } else {
        text.symbol(c, PAW_GLYPH, (hx + 7.5, yy), 15.0, ACC);
        hx += 15.0 + 5.0;
    }
    text.draw(c, &run(NoteFont::Head, &n.head, hx, yy, Baseline::Middle, Align::Left, ACC));
    if !n.time.is_empty() {
        let hw = text.width(NoteFont::Head, &n.head);
        let t = format!("· {}", n.time);
        text.draw(c, &run(NoteFont::Small, &t, hx + hw + 6.0, yy, Baseline::Middle, Align::Left, GREY));
    }
    let close_x = n.x + n.w - PAD + 2.0;
    text.draw(c, &run(NoteFont::Close, CLOSE, close_x, yy - 1.0, Baseline::Middle, Align::Right, GREY));

    let x = n.x + PAD;
    let mut y = yy + 8.0 + 6.0;
    for l in &n.title {
        text.draw(c, &run(NoteFont::Title, l, x, y, Baseline::Top, Align::Left, INK));
        y += 18.0;
    }
    if !n.title.is_empty() && !n.body.is_empty() {
        y += 3.0;
    }
    for l in &n.body {
        text.draw(c, &run(NoteFont::Body, l, x, y, Baseline::Top, Align::Left, SOFT));
        y += 17.5;
    }
    if n.more > 0 {
        y += 4.0;
        let m = format!("+{}{MORE_SUFFIX}", n.more);
        text.draw(c, &run(NoteFont::Head, &m, x, y, Baseline::Top, Align::Left, ACC));
        let mw = text.width(NoteFont::Head, &m);
        text.draw(c, &run(NoteFont::Small, HINT, x + mw + 2.0, y, Baseline::Top, Align::Left, GREY));
    }
}

// ---- path ----------------------------------------------------------------------------------

/// The NOTE-10 outline in world px, flattened for `dpr` (<= 0.25 device px), closed implicitly (the
/// last point is not repeated), no zero-length edges.
fn outline(n: &NoteDraw, dpr: f64) -> Vec<Pt> {
    let tol = TOL / dpr.max(0.1);
    let (x, y, w, b, tx, ty) = (n.x, n.y, n.w, n.y + n.h, n.tx, n.ty);
    let mut p = vec![(x + R, y), (x + w - R, y)];
    arc(&mut p, (x + w - R, y + R), -FRAC_PI_2, 0.0, tol);
    p.push((x + w, b - R));
    arc(&mut p, (x + w - R, b - R), 0.0, FRAC_PI_2, tol);
    p.push((tx + TAIL, b));
    quad(&mut p, (tx + TAIL, b), (tx + 2.0, b + 2.0), (tx, ty), tol);
    quad(&mut p, (tx, ty), (tx - 2.0, b + 2.0), (tx - TAIL, b), tol);
    p.push((x + R, b));
    arc(&mut p, (x + R, b - R), FRAC_PI_2, PI, tol);
    p.push((x, y + R));
    arc(&mut p, (x + R, y + R), PI, PI + FRAC_PI_2, tol);
    let mut out: Vec<Pt> = Vec::with_capacity(p.len());
    for q in p {
        if out.last().is_none_or(|l| (l.0 - q.0).hypot(l.1 - q.1) > 1e-9) {
            out.push(q);
        }
    }
    while out.len() > 1 {
        let (f, l) = (out[0], out[out.len() - 1]);
        if (f.0 - l.0).hypot(f.1 - l.1) > 1e-9 {
            break;
        }
        out.pop();
    }
    out
}

/// Circle arc about `c` from angle `a0` to `a1` (y down), points after the start.
fn arc(p: &mut Vec<Pt>, c: Pt, a0: f64, a1: f64, tol: f64) {
    let step = 2.0 * (1.0 - (tol / R).min(1.0)).acos();
    let n = ((a1 - a0).abs() / step.max(1e-3)).ceil().max(1.0) as usize;
    for k in 1..=n {
        let a = a0 + (a1 - a0) * k as f64 / n as f64;
        p.push((c.0 + R * a.cos(), c.1 + R * a.sin()));
    }
}

/// Quadratic Bezier, points after `p0`: `n = ceil(sqrt(|p0 - 2 p1 + p2| / (8 tol)))` uniform
/// segments, plus short ones at both ends so the end chords follow the end tangents: the stroke's
/// miter joins (the 32 deg tail tip, the joins at `tx +- 9`) take their angle from them.
fn quad(p: &mut Vec<Pt>, p0: Pt, p1: Pt, p2: Pt, tol: f64) {
    let dd = (p0.0 - 2.0 * p1.0 + p2.0).hypot(p0.1 - 2.0 * p1.1 + p2.1);
    let n = (dd / (8.0 * tol)).sqrt().ceil().max(1.0) as usize;
    let mut ts: Vec<f64> = (1..=n).map(|k| k as f64 / n as f64).collect();
    ts.extend([1.0 / 512.0, 1.0 / 64.0, 1.0 - 1.0 / 64.0, 1.0 - 1.0 / 512.0]);
    ts.sort_by(f64::total_cmp);
    ts.dedup_by(|a, b| (*a - *b).abs() < 1e-9);
    for t in ts {
        let u = 1.0 - t;
        p.push((u * u * p0.0 + 2.0 * u * t * p1.0 + t * t * p2.0, u * u * p0.1 + 2.0 * u * t * p1.1 + t * t * p2.1));
    }
}

/// Twice the signed area (shoelace).
fn area2(poly: &[Pt]) -> f64 {
    let n = poly.len();
    (0..n).map(|i| {
        let (a, b) = (poly[i], poly[(i + 1) % n]);
        a.0 * b.1 - b.0 * a.1
    })
    .sum()
}

/// The polygon offset by `d` along its outward normals (`d < 0`: inwards), miter joins with
/// limit 10 (bevel beyond it, on the outer side of a turn).
fn offset(poly: &[Pt], d: f64) -> Vec<Pt> {
    let n = poly.len();
    if n < 3 {
        return poly.to_vec();
    }
    let side = if area2(poly) > 0.0 { 1.0 } else { -1.0 };
    // Unit outward normal and direction of edge a -> b.
    let edge = |a: Pt, b: Pt| -> (Pt, Pt) {
        let (dx, dy) = (b.0 - a.0, b.1 - a.1);
        let l = dx.hypot(dy).max(1e-12);
        ((side * dy / l, -side * dx / l), (dx / l, dy / l))
    };
    let mut out = Vec::with_capacity(n + 4);
    for i in 0..n {
        let (prev, v, next) = (poly[(i + n - 1) % n], poly[i], poly[(i + 1) % n]);
        let (n0, _) = edge(prev, v);
        let (n1, d1) = edge(v, next);
        let denom = 1.0 + n0.0 * n1.0 + n0.1 * n1.1;
        let outer = (n0.0 * d1.0 + n0.1 * d1.1) * d < 0.0;
        if denom < 1e-9 || (outer && (2.0 / denom).sqrt() > MITER_LIMIT) {
            out.push((v.0 + n0.0 * d, v.1 + n0.1 * d));
            out.push((v.0 + n1.0 * d, v.1 + n1.1 * d));
        } else {
            let k = d / denom;
            out.push((v.0 + (n0.0 + n1.0) * k, v.1 + (n0.1 + n1.1) * k));
        }
    }
    out
}

// ---- coverage ------------------------------------------------------------------------------

/// Exact-area antialiased coverage (0..1) of a closed polygon in device px on a `w x h` grid
/// (signed-area accumulation; non-zero winding for a simple polygon).
fn coverage(poly: &[Pt], w: usize, h: usize) -> Vec<f32> {
    let stride = w + 2;
    let mut acc = vec![0f64; stride * h];
    let n = poly.len();
    for i in 0..n {
        let (p0, p1) = (poly[i], poly[(i + 1) % n]);
        for (a, b) in clip_x(p0, p1, w as f64) {
            accumulate(&mut acc, stride, h, a, b);
        }
    }
    let mut out = vec![0f32; w * h];
    for (row, o) in acc.chunks(stride).zip(out.chunks_mut(w)) {
        let mut s = 0.0;
        for (a, v) in row.iter().zip(o.iter_mut()) {
            s += a;
            *v = s.abs().min(1.0) as f32;
        }
    }
    out
}

/// Splits an edge where it crosses x = 0 and x = `xmax` and clamps each piece into [0, xmax]: what
/// lies left of the grid still counts fully for the columns to its right.
fn clip_x(p0: Pt, p1: Pt, xmax: f64) -> Vec<(Pt, Pt)> {
    let mut ts = vec![0.0, 1.0];
    let dx = p1.0 - p0.0;
    if dx.abs() > 1e-12 {
        for xb in [0.0, xmax] {
            let t = (xb - p0.0) / dx;
            if t > 0.0 && t < 1.0 {
                ts.push(t);
            }
        }
    }
    ts.sort_by(f64::total_cmp);
    let at = |t: f64| ((p0.0 + dx * t).clamp(0.0, xmax), p0.1 + (p1.1 - p0.1) * t);
    ts.windows(2).map(|t| (at(t[0]), at(t[1]))).collect()
}

/// Adds one edge's signed area to the accumulation rows (font-rs style), x already in [0, w].
fn accumulate(acc: &mut [f64], stride: usize, h: usize, p0: Pt, p1: Pt) {
    if (p0.1 - p1.1).abs() < 1e-12 {
        return;
    }
    let (dir, p0, p1) = if p0.1 < p1.1 { (1.0, p0, p1) } else { (-1.0, p1, p0) };
    let dxdy = (p1.0 - p0.0) / (p1.1 - p0.1);
    let (ys, ye) = (p0.1.max(0.0), p1.1.min(h as f64));
    if ys >= ye {
        return;
    }
    let mut y = ys.floor() as usize;
    let mut x = p0.0 + (ys - p0.1) * dxdy;
    while (y as f64) < ye && y < h {
        let dy = ((y + 1) as f64).min(ye) - (y as f64).max(ys);
        let xn = x + dxdy * dy;
        cells(&mut acc[y * stride..(y + 1) * stride], x, xn, dy * dir);
        x = xn;
        y += 1;
    }
}

/// One row's share of an edge crossing it from `xa` to `xb` with signed height `d`.
fn cells(row: &mut [f64], xa: f64, xb: f64, d: f64) {
    let (x0, x1) = if xa < xb { (xa, xb) } else { (xb, xa) };
    let x0f = x0.floor();
    let x0i = x0f.max(0.0) as usize;
    let x1c = x1.ceil();
    let x1i = (x1c.max(0.0) as usize).min(row.len() - 1);
    if x1i <= x0i + 1 {
        let xm = 0.5 * (xa + xb) - x0f;
        row[x0i] += d - d * xm;
        row[x0i + 1] += d * xm;
        return;
    }
    let s = 1.0 / (x1 - x0);
    let x0r = x0 - x0f;
    let a0 = 0.5 * s * (1.0 - x0r) * (1.0 - x0r);
    let x1r = x1 - x1c + 1.0;
    let am = 0.5 * s * x1r * x1r;
    row[x0i] += d * a0;
    if x1i == x0i + 2 {
        row[x0i + 1] += d * (1.0 - a0 - am);
    } else {
        let a1 = s * (1.5 - x0r);
        row[x0i + 1] += d * (a1 - a0);
        for v in &mut row[x0i + 2..x1i - 1] {
            *v += d * s;
        }
        let a2 = a1 + (x1i - x0i - 3) as f64 * s;
        row[x1i - 1] += d * (1.0 - a2 - am);
    }
    row[x1i] += d * am;
}

/// Overlap of the pixel span `[p, p + 1]` with `[a, b]`.
fn overlap(p: f64, a: f64, b: f64) -> f64 {
    ((p + 1.0).min(b) - p.max(a)).max(0.0)
}

// ---- shadow --------------------------------------------------------------------------------

fn shift_down(src: &[f32], w: usize, h: usize, dy: usize) -> Vec<f32> {
    let mut out = vec![0f32; w * h];
    if dy < h {
        out[dy * w..].copy_from_slice(&src[..(h - dy) * w]);
    }
    out
}

/// Normalised Gaussian taps, radius `ceil(3 sigma)`.
fn kernel(sigma: f64) -> Vec<f32> {
    let r = (3.0 * sigma).ceil() as i64;
    let k: Vec<f64> = (-r..=r).map(|i| (-((i * i) as f64) / (2.0 * sigma * sigma)).exp()).collect();
    let s: f64 = k.iter().sum();
    k.iter().map(|v| (v / s) as f32).collect()
}

/// Separable Gaussian blur (zero outside the grid).
fn blur(src: &[f32], w: usize, h: usize, sigma: f64) -> Vec<f32> {
    let k = kernel(sigma);
    let r = k.len() / 2;
    let mut tmp = vec![0f32; w * h];
    let mut live = vec![false; h];
    for ((s, t), l) in src.chunks(w).zip(tmp.chunks_mut(w)).zip(live.iter_mut()) {
        if s.iter().all(|&v| v == 0.0) {
            continue;
        }
        *l = true;
        for (x, o) in t.iter_mut().enumerate() {
            let (lo, hi) = (x.saturating_sub(r), (x + r).min(w - 1));
            *o = s[lo..=hi].iter().enumerate().map(|(i, v)| v * k[lo + i + r - x]).sum();
        }
    }
    let mut out = vec![0f32; w * h];
    for (y, o) in out.chunks_mut(w).enumerate() {
        let (lo, hi) = (y.saturating_sub(r), (y + r).min(h - 1));
        for yy in (lo..=hi).filter(|&yy| live[yy]) {
            let kv = k[yy + r - y];
            for (ov, tv) in o.iter_mut().zip(&tmp[yy * w..(yy + 1) * w]) {
                *ov += kv * tv;
            }
        }
    }
    out
}

// ---- images and the pop-in -----------------------------------------------------------------

fn unpack(p: u32) -> [f64; 4] {
    [(p >> 24) as f64, ((p >> 16) & 0xFF) as f64, ((p >> 8) & 0xFF) as f64, (p & 0xFF) as f64]
}

fn pack(v: [f64; 4]) -> u32 {
    let ch = |x: f64| (x + 0.5).clamp(0.0, 255.0) as u32;
    let a = ch(v[0]);
    a << 24 | ch(v[1]).min(a) << 16 | ch(v[2]).min(a) << 8 | ch(v[3]).min(a)
}

/// Per-axis resampling taps for drawing `n_src` texels over device span `[d0, d1]`: for each device
/// px `(index, coverage of the px by the span, [(texel, weight)])`. Box filter when minifying,
/// bilinear (edge-clamped) when magnifying.
type Taps = Vec<(usize, f64, Vec<(usize, f64)>)>;

fn taps(d0: f64, d1: f64, n_src: usize, n_dst: usize) -> Taps {
    let mut out = Vec::new();
    if n_src == 0 || d1 <= d0 {
        return out;
    }
    let scale = (d1 - d0) / n_src as f64;
    let first = d0.floor().max(0.0) as usize;
    let last = (d1.ceil().max(0.0) as usize).min(n_dst);
    for p in first..last {
        let pf = p as f64;
        let cov = overlap(pf, d0, d1);
        if cov <= 0.0 {
            continue;
        }
        let mut wts = Vec::new();
        if scale < 1.0 {
            let u0 = (pf.max(d0) - d0) / scale;
            let u1 = ((pf + 1.0).min(d1) - d0) / scale;
            let span = (u1 - u0).max(1e-12);
            for t in (u0.floor() as usize)..(u1.ceil() as usize).min(n_src) {
                let o = overlap(t as f64, u0, u1);
                if o > 0.0 {
                    wts.push((t, o / span));
                }
            }
        } else {
            let u = ((pf + 0.5 - d0) / scale - 0.5).clamp(0.0, (n_src - 1) as f64);
            let i0 = u.floor() as usize;
            let f = u - i0 as f64;
            wts.push((i0, 1.0 - f));
            if f > 0.0 && i0 + 1 < n_src {
                wts.push((i0 + 1, f));
            }
        }
        out.push((p, cov, wts));
    }
    out
}

/// Draws `img` (premultiplied) into the world rect `[x, y, w, h]`, high-quality, `source-over`.
fn draw_image(c: &mut Canvas, img: &Image, r: [f64; 4]) {
    let (x0, y0) = c.to_dev(r[0], r[1]);
    let (x1, y1) = c.to_dev(r[0] + r[2], r[1] + r[3]);
    let tx = taps(x0, x1, img.w, c.w);
    let ty = taps(y0, y1, img.h, c.h);
    for (py, cy, wy) in &ty {
        for (px, cx, wx) in &tx {
            let mut acc = [0.0; 4];
            for &(sy, ky) in wy {
                for &(sx, kx) in wx {
                    let t = unpack(img.px[sy * img.w + sx]);
                    for (a, v) in acc.iter_mut().zip(t) {
                        *a += v * kx * ky;
                    }
                }
            }
            let k = cx * cy;
            let src = pack(acc.map(|v| v * k));
            let i = py * c.w + px;
            c.px[i] = blend_over(c.px[i], src);
        }
    }
}

/// Bilinear sample of a premultiplied buffer at texel-centre coords `(u, v)` (transparent outside).
fn bilinear(src: &[u32], w: usize, h: usize, u: f64, v: f64) -> [f64; 4] {
    let (x0, y0) = (u.floor(), v.floor());
    let (fx, fy) = (u - x0, v - y0);
    let mut out = [0.0; 4];
    for (dy, ky) in [(0i64, 1.0 - fy), (1, fy)] {
        for (dx, kx) in [(0i64, 1.0 - fx), (1, fx)] {
            let (x, y) = (x0 as i64 + dx, y0 as i64 + dy);
            if x < 0 || y < 0 || x >= w as i64 || y >= h as i64 || kx * ky <= 0.0 {
                continue;
            }
            let t = unpack(src[y as usize * w + x as usize]);
            for (o, v) in out.iter_mut().zip(t) {
                *o += v * kx * ky;
            }
        }
    }
    out
}

/// Composites the scale-1 bubble scaled by `k` about the device point `tip`, times `alpha`.
fn pop_composite(c: &mut Canvas, src: &[u32], tip: Pt, k: f64, alpha: f64) {
    let (w, h) = (c.w, c.h);
    for j in 0..h {
        let v = tip.1 + (j as f64 + 0.5 - tip.1) / k - 0.5;
        if v < -1.0 || v > h as f64 {
            continue;
        }
        for i in 0..w {
            let u = tip.0 + (i as f64 + 0.5 - tip.0) / k - 0.5;
            let s = bilinear(src, w, h, u, v);
            if s[0] <= 0.0 {
                continue;
            }
            let p = pack(s.map(|x| x * alpha));
            let q = j * w + i;
            c.px[q] = blend_over(c.px[q], p);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::canvas::DevRect;
    use super::*;

    fn note(title: &[&str], body: &[&str], more: usize) -> NoteDraw {
        let (x, w) = (100.0, 270.0);
        let h = 44.0
            + 18.0 * title.len() as f64
            + if !title.is_empty() && !body.is_empty() { 3.0 } else { 0.0 }
            + 17.5 * body.len() as f64
            + if more > 0 { 20.0 } else { 0.0 };
        let y = 60.0;
        NoteDraw {
            x,
            y,
            w,
            h,
            tx: 230.3,
            ty: y + h + TAIL,
            pop: 1.0,
            icon_app: None,
            head: "Zalo".into(),
            time: "09:41".into(),
            title: title.iter().map(|s| s.to_string()).collect(),
            body: body.iter().map(|s| s.to_string()).collect(),
            more,
            animating: false,
        }
    }

    fn inside(poly: &[Pt], p: Pt) -> bool {
        let mut c = false;
        let n = poly.len();
        for i in 0..n {
            let (a, b) = (poly[i], poly[(i + 1) % n]);
            if (a.1 > p.1) != (b.1 > p.1) && p.0 < a.0 + (p.1 - a.1) * (b.0 - a.0) / (b.1 - a.1) {
                c = !c;
            }
        }
        c
    }

    #[test]
    fn outline_closes_and_holds_the_tip() {
        let n = note(&["Title"], &["Body"], 0);
        for dpr in [1.0, 1.5, 2.0] {
            let p = outline(&n, dpr);
            assert!(p.len() > 20);
            // Closed: the implicit last edge is one short arc step, like every other edge there.
            // Flattening error: every chord's sagitta <= tol.
            let step = 2.0 * (1.0 - (TOL / dpr / R)).acos();
            assert!(R * (1.0 - (step / 2.0).cos()) <= TOL / dpr + 1e-9);
            let (f, l) = (p[0], p[p.len() - 1]);
            let close = (f.0 - l.0).hypot(f.1 - l.1);
            assert!(close > 1e-9 && close <= R * step + 1e-9, "{close}");
            assert!((l.0 - n.x - R).powi(2) + (l.1 - n.y - R).powi(2) - R * R < 1e-9, "on the top-left arc");
            assert!(p.iter().any(|q| (q.0 - n.tx).abs() < 1e-9 && (q.1 - n.ty).abs() < 1e-9));
            assert!(inside(&p, (n.tx, n.ty - 1.0)));
            assert!(inside(&p, (n.x + n.w / 2.0, n.y + n.h / 2.0)));
            assert!(!inside(&p, (n.x + 1.0, n.y + 1.0)), "rounded corner");
        }
    }

    #[test]
    fn coverage_sums_to_area() {
        let sq = vec![(2.25, 3.5), (12.75, 3.5), (12.75, 10.75), (2.25, 10.75)];
        let a: f32 = coverage(&sq, 20, 20).iter().sum();
        assert!((a as f64 - 10.5 * 7.25).abs() < 1e-3, "{a}");
        // Clipped at the left and top: only the visible part counts.
        let off = vec![(-5.0, -5.0), (4.5, -5.0), (4.5, 6.0), (-5.0, 6.0)];
        let a: f32 = coverage(&off, 10, 10).iter().sum();
        assert!((a as f64 - 4.5 * 6.0).abs() < 1e-3, "{a}");
        let n = note(&["Title", "Two"], &["Body"], 2);
        let dpr = 1.25;
        let org = (90.0 * dpr, 50.0 * dpr);
        let dev: Vec<Pt> = outline(&n, dpr).iter().map(|p| (p.0 * dpr - org.0, p.1 * dpr - org.1)).collect();
        let shoelace = area2(&dev).abs() / 2.0;
        let sum: f64 = coverage(&dev, 400, 300).iter().map(|&v| v as f64).sum();
        assert!((sum - shoelace).abs() < 1e-3 * shoelace, "{sum} {shoelace}");
        let true_area = (n.w * n.h - (4.0 - PI) * R * R) * dpr * dpr;
        assert!((shoelace - true_area).abs() / true_area < 0.01, "{shoelace} {true_area}");
    }

    #[test]
    fn kernel_is_normalised() {
        let k = kernel(SIGMA);
        assert_eq!(k.len(), 49);
        let s: f32 = k.iter().sum();
        assert!((s - 1.0).abs() < 1e-5, "{s}");
        assert!(k[24] > k[23] && (k[0] - k[48]).abs() < 1e-9);
        // Blurring a constant field keeps it where the kernel fits.
        let (w, h) = (60, 60);
        let b = blur(&vec![1.0; w * h], w, h, SIGMA);
        assert!((b[30 * w + 30] - 1.0).abs() < 1e-4);
    }

    #[test]
    fn stroke_tip_is_mitred() {
        let n = note(&["Title"], &[], 0);
        let p = outline(&n, 1.0);
        let o = offset(&p, STROKE / 2.0);
        let low = o.iter().map(|q| q.1).fold(f64::MIN, f64::max);
        let beyond = low - n.ty;
        assert!((beyond - 2.9).abs() < 0.4, "{beyond}");
        let i = offset(&p, -STROKE / 2.0);
        assert!(area2(&o).abs() > area2(&p).abs() && area2(&i).abs() < area2(&p).abs());
    }

    #[test]
    fn bounds_contain_the_shadow() {
        let mut text = TextRaster::new().unwrap();
        for (dpr, pop) in [(1.0, 1.0), (1.5, 1.0), (1.25, 0.5)] {
            let mut n = note(&["A title that is long"], &["Body one", "Body two"], 1);
            n.pop = pop;
            n.animating = pop < 1.0;
            let b = bounds_at(&n, dpr);
            assert!(bounds_at(&n, 1.0).w >= b.w);
            // A canvas much larger than the bounds: nothing may land outside them.
            let big = b.pad(60.0);
            let r = DevRect::cover(big, dpr);
            let (w, h) = (r.w as usize, r.h as usize);
            let mut px = vec![0u32; w * h];
            let mut c = Canvas { px: &mut px, w, h, org: (r.x as f64, r.y as f64), dpr };
            draw(&mut c, &n, &mut text, None, None);
            let inner = DevRect::cover(b, dpr);
            let mut painted = 0;
            for (k, &p) in px.iter().enumerate() {
                if p == 0 {
                    continue;
                }
                painted += 1;
                let (x, y) = ((k % w) as i32 + r.x, (k / w) as i32 + r.y);
                assert!(x >= inner.x && x < inner.x + inner.w && y >= inner.y && y < inner.y + inner.h, "{x},{y}");
            }
            assert!(painted > 1000);
            // The fill is opaque inside the box (pop 1) and the shadow shows below it.
            let at = |wx: f64, wy: f64| {
                let (dx, dy) = ((wx * dpr - r.x as f64) as usize, (wy * dpr - r.y as f64) as usize);
                px[dy * w + dx]
            };
            if pop >= 1.0 {
                assert_eq!(at(n.x + 200.0, n.y + 60.0) >> 24, 255);
                let below = at(n.x + 40.0, n.y + n.h + 6.0) >> 24;
                assert!(below > 5 && below < 100, "{below}");
            } else {
                assert!(at(n.x + 200.0, n.y + 60.0) >> 24 <= 128);
            }
        }
    }

    #[test]
    fn icons_draw_in_their_square() {
        let mut text = TextRaster::new().unwrap();
        let n = note(&[], &["x"], 0);
        let paw = Image { w: 48, h: 48, px: vec![0xFF10_2030; 48 * 48] };
        let (w, h) = (400, 200);
        let mut px = vec![0u32; w * h];
        let mut c = Canvas { px: &mut px, w, h, org: (50.0, 30.0), dpr: 1.0 };
        draw(&mut c, &n, &mut text, None, Some(&paw));
        // The paw square (x + 12, y + 12.5, 15, 15) is the paw colour in its middle.
        let (cx, cy) = ((n.x + 19.5 - 50.0) as usize, (n.y + 20.0 - 30.0) as usize);
        assert_eq!(px[cy * w + cx], 0xFF10_2030);
    }

    #[test]
    fn sig_is_stable_and_gated() {
        let a = note(&["T"], &["B"], 1);
        let b = a.clone();
        assert_eq!(sig(&a), sig(&b));
        assert!(sig(&a).is_some());
        let mut c = a.clone();
        c.tx += 0.1;
        assert_eq!(sig(&a), sig(&c), "0.5 px quantum");
        c.tx += 1.0;
        assert_ne!(sig(&a), sig(&c));
        let mut d = a.clone();
        d.body = vec!["B2".into()];
        assert_ne!(sig(&a), sig(&d));
        let mut e = a.clone();
        e.animating = true;
        assert_eq!(sig(&e), None);
    }
}
