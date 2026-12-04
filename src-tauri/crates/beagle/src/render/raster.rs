//! Raster primitives in premultiplied BGRA (draw.md DRAW-5, DRAW-13/14, DRAW-31): affine bilinear
//! image blit with alpha and `source-over` / `lighter`, antialiased circles, supersampled ellipses,
//! round-capped segments, invisible hit paint. Owner: task RENDER. task NOTE may call these.

use super::super::scene::{Circle, Ellipse, Rect, Rgba, Seg};
use super::canvas::{Affine, Canvas, Image};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Op {
    /// `dst = src + dst (1 - src.a)`.
    Over,
    /// `dst = min(1, src + dst)` per channel.
    Lighter,
}

/// Premultiplied channels in 0..255, packing order (B, G, R, A).
type Px = [f32; 4];

#[inline]
fn unpack(p: u32) -> Px {
    [(p & 255) as f32, ((p >> 8) & 255) as f32, ((p >> 16) & 255) as f32, (p >> 24) as f32]
}

#[inline]
fn pack(v: Px) -> u32 {
    let ch = |x: f32| (x + 0.5).clamp(0.0, 255.0) as u32;
    ch(v[0]) | ch(v[1]) << 8 | ch(v[2]) << 16 | ch(v[3]) << 24
}

/// Composites premultiplied `s` (already times alpha / coverage) onto `*d`.
#[inline]
fn put(d: &mut u32, s: Px, op: Op) {
    if s[3] <= 0.0 && op == Op::Over {
        return;
    }
    let o = unpack(*d);
    *d = match op {
        Op::Over => {
            let k = 1.0 - s[3] / 255.0;
            pack([s[0] + o[0] * k, s[1] + o[1] * k, s[2] + o[2] * k, s[3] + o[3] * k])
        }
        Op::Lighter => pack([
            (s[0] + o[0]).min(255.0),
            (s[1] + o[1]).min(255.0),
            (s[2] + o[2]).min(255.0),
            (s[3] + o[3]).min(255.0),
        ]),
    };
}

/// A CSS colour as premultiplied channels at full coverage (DRAW-5).
#[inline]
fn color(c: Rgba) -> Px {
    let a = c.a.clamp(0.0, 1.0) as f32;
    [c.rgb[2] as f32 * a, c.rgb[1] as f32 * a, c.rgb[0] as f32 * a, 255.0 * a]
}

#[inline]
fn scaled(v: Px, k: f32) -> Px {
    [v[0] * k, v[1] * k, v[2] * k, v[3] * k]
}

/// Device pixel range `[lo, hi)` on one axis covering the world-to-device span `[a, b]`, clipped to `n`.
#[inline]
fn span(a: f64, b: f64, n: usize) -> (usize, usize) {
    let lo = a.floor().max(0.0);
    let hi = b.ceil().min(n as f64);
    if lo.is_nan() || hi.is_nan() || hi <= lo {
        return (0, 0);
    }
    (lo as usize, hi as usize)
}

/// The texels of a source rect (centre-inside rule, so a fractional rect of a prefiltered atlas
/// keeps the frame's own texels, DRAW-14), intersected with the image.
struct Texels<'a> {
    img: &'a Image,
    x0: i64,
    x1: i64,
    y0: i64,
    y1: i64,
}

impl Texels<'_> {
    #[inline]
    fn at(&self, i: i64, j: i64) -> u32 {
        if i < self.x0 || i >= self.x1 || j < self.y0 || j >= self.y1 {
            return 0;
        }
        self.img.px[j as usize * self.img.w + i as usize]
    }

    /// The 2 x 2 texels with top-left `(i, j)`: direct reads when all four are inside the rect.
    #[inline]
    fn quad(&self, i: i64, j: i64) -> [u32; 4] {
        if i >= self.x0 && i + 1 < self.x1 && j >= self.y0 && j + 1 < self.y1 {
            let w = self.img.w;
            let k = j as usize * w + i as usize;
            let px = &self.img.px;
            [px[k], px[k + 1], px[k + w], px[k + w + 1]]
        } else {
            [self.at(i, j), self.at(i + 1, j), self.at(i, j + 1), self.at(i + 1, j + 1)]
        }
    }

    /// Bilinear on premultiplied texels at texel-space point `(tx, ty)` (texel `i` centred at
    /// `i + 0.5`, `tx, ty > -1.5`), packed; 0 where all four texels are transparent.
    #[inline]
    fn bilinear(&self, tx: f64, ty: f64) -> u32 {
        let fx = tx - 0.5;
        let fy = ty - 0.5;
        // floor for values > -2 without a libm call.
        let i0 = (fx + 2.0) as i64 - 2;
        let j0 = (fy + 2.0) as i64 - 2;
        let q = self.quad(i0, j0);
        if q[0] | q[1] | q[2] | q[3] == 0 {
            return 0;
        }
        let wx = (((fx - i0 as f64) * 256.0 + 0.5) as u32).min(256);
        let wy = (((fy - j0 as f64) * 256.0 + 0.5) as u32).min(256);
        lerp(lerp(q[0], q[1], wx), lerp(q[2], q[3], wx), wy)
    }
}

const RB: u32 = 0x00FF_00FF;
const ROUND: u32 = 0x0080_0080;

/// `p0 + (p1 - p0) * w / 256` per 8-bit channel, two channels per multiply, rounded.
#[inline]
fn lerp(p0: u32, p1: u32, w: u32) -> u32 {
    let iw = 256 - w;
    let rb = (((p0 & RB) * iw + (p1 & RB) * w + ROUND) >> 8) & RB;
    let ag = (((p0 >> 8) & RB) * iw + ((p1 >> 8) & RB) * w + ROUND) & !RB;
    rb | ag
}

/// Every channel times `k / 256`, rounded.
#[inline]
fn mul(p: u32, k: u32) -> u32 {
    let rb = (((p & RB) * k + ROUND) >> 8) & RB;
    let ag = (((p >> 8) & RB) * k + ROUND) & !RB;
    rb | ag
}

/// Per-channel saturating add.
#[inline]
fn add_sat(a: u32, b: u32) -> u32 {
    let (x, y) = (a.to_le_bytes(), b.to_le_bytes());
    u32::from_le_bytes([x[0].saturating_add(y[0]), x[1].saturating_add(y[1]), x[2].saturating_add(y[2]), x[3].saturating_add(y[3])])
}

/// Packed `source-over` / `lighter` of premultiplied `s` onto `*d`.
#[inline]
fn put_px(d: &mut u32, s: u32, op: Op) {
    let sa = s >> 24;
    *d = match op {
        Op::Over if sa == 255 || *d == 0 => s,
        // 255 - sa in 0..255 as a /256 factor (255 -> 256).
        Op::Over => add_sat(s, mul(*d, (255 - sa) + ((255 - sa) >> 7))),
        Op::Lighter => add_sat(s, *d),
    };
}

/// Narrows the pixel offsets `[lo, hi)` of a row to where `f0 + d t` lies in `(a, b)` (conservative:
/// the per-pixel test still runs).
#[inline]
fn clip_run(lo: &mut f64, hi: &mut f64, f0: f64, d: f64, a: f64, b: f64) {
    if d.abs() < 1e-12 {
        if f0 <= a || f0 >= b {
            *hi = *lo;
        }
        return;
    }
    let (t1, t2) = ((a - f0) / d, (b - f0) / d);
    *lo = lo.max(t1.min(t2).floor());
    *hi = hi.min(t1.max(t2).ceil() + 1.0);
}

/// Draws the texel rect `src = [x, y, w, h]` of `img` (texels outside it read transparent, DRAW-14)
/// mapped by `m` (rect-local texel coords, (0,0) = the rect's top-left corner -> canvas device px),
/// times `alpha`, composited with `op`. Bilinear on premultiplied texels.
pub fn blit(c: &mut Canvas, img: &Image, src: [f64; 4], m: Affine, alpha: f64, op: Op) {
    let [sx, sy, sw, sh] = src;
    if alpha <= 0.0 || sw <= 0.0 || sh <= 0.0 || img.w == 0 || img.h == 0 || c.w == 0 || c.h == 0 {
        return;
    }
    let Some(inv) = m.invert() else { return };
    // Loop bound: the transformed rect's axis-aligned hull, +1 px.
    let pts = [m.apply(0.0, 0.0), m.apply(sw, 0.0), m.apply(0.0, sh), m.apply(sw, sh)];
    let (mut lx, mut ly, mut hx, mut hy) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    for (x, y) in pts {
        lx = lx.min(x);
        ly = ly.min(y);
        hx = hx.max(x);
        hy = hy.max(y);
    }
    let (x0, x1) = span(lx - 1.0, hx + 1.0, c.w);
    let (y0, y1) = span(ly - 1.0, hy + 1.0, c.h);
    if x0 >= x1 || y0 >= y1 {
        return;
    }
    let tex = Texels {
        img,
        x0: ((sx - 0.5).floor() as i64 + 1).max(0),
        x1: ((sx + sw - 0.5).ceil() as i64).min(img.w as i64),
        y0: ((sy - 0.5).floor() as i64 + 1).max(0),
        y1: ((sy + sh - 0.5).ceil() as i64).min(img.h as i64),
    };
    if tex.x0 >= tex.x1 || tex.y0 >= tex.y1 {
        return;
    }
    let k = ((alpha.min(1.0) * 256.0 + 0.5) as u32).min(256);
    let w = c.w;
    for j in y0..y1 {
        let py = j as f64 + 0.5;
        let px = x0 as f64 + 0.5;
        let p0 = inv.a * px + inv.c * py + inv.e;
        let q0 = inv.b * px + inv.d * py + inv.f;
        // Only the run of this row whose samples can touch the rect.
        let (mut lo, mut hi) = (0.0, (x1 - x0) as f64);
        clip_run(&mut lo, &mut hi, p0, inv.a, -1.0, sw + 1.0);
        clip_run(&mut lo, &mut hi, q0, inv.b, -1.0, sh + 1.0);
        if hi <= lo {
            continue;
        }
        let (lo, hi) = (lo as usize, hi as usize);
        let mut p = p0 + inv.a * lo as f64;
        let mut q = q0 + inv.b * lo as f64;
        let row = &mut c.px[j * w..(j + 1) * w];
        for d in &mut row[x0 + lo..x0 + hi] {
            if p > -1.0 && q > -1.0 && p < sw + 1.0 && q < sh + 1.0 {
                let s = tex.bilinear(sx + p, sy + q);
                let s = if k < 256 { mul(s, k) } else { s };
                if s != 0 {
                    put_px(d, s, op);
                }
            }
            p += inv.a;
            q += inv.b;
        }
    }
}

/// Antialiased filled circle, world px (DRAW-27, DRAW-31).
pub fn fill_circle(c: &mut Canvas, s: &Circle) {
    let (cx, cy) = c.to_dev(s.x, s.y);
    let r = s.r * c.dpr;
    if r <= 0.0 || s.color.a <= 0.0 {
        return;
    }
    let col = color(s.color);
    let (x0, x1) = span(cx - r - 1.0, cx + r + 1.0, c.w);
    let (y0, y1) = span(cy - r - 1.0, cy + r + 1.0, c.h);
    for j in y0..y1 {
        let dy = j as f64 + 0.5 - cy;
        for i in x0..x1 {
            let dx = i as f64 + 0.5 - cx;
            let cov = (r + 0.5 - (dx * dx + dy * dy).sqrt()).clamp(0.0, 1.0);
            if cov > 0.0 {
                put(&mut c.px[j * c.w + i], scaled(col, cov as f32), Op::Over);
            }
        }
    }
}

/// 4x4 supersampled filled ellipse, world px (DRAW-29, DRAW-31).
pub fn fill_ellipse(c: &mut Canvas, s: &Ellipse) {
    let (cx, cy) = c.to_dev(s.x, s.y);
    let (rx, ry) = (s.rx * c.dpr, s.ry * c.dpr);
    if rx <= 0.0 || ry <= 0.0 || s.color.a <= 0.0 {
        return;
    }
    let col = color(s.color);
    let (x0, x1) = span(cx - rx, cx + rx, c.w);
    let (y0, y1) = span(cy - ry, cy + ry, c.h);
    let (irx, iry) = (1.0 / rx, 1.0 / ry);
    for j in y0..y1 {
        for i in x0..x1 {
            let mut n = 0u32;
            for sj in 0..4 {
                let y = (j as f64 + (sj as f64 + 0.5) / 4.0 - cy) * iry;
                for si in 0..4 {
                    let x = (i as f64 + (si as f64 + 0.5) / 4.0 - cx) * irx;
                    if x * x + y * y <= 1.0 {
                        n += 1;
                    }
                }
            }
            if n > 0 {
                put(&mut c.px[j * c.w + i], scaled(col, n as f32 / 16.0), Op::Over);
            }
        }
    }
}

/// Round-capped segment, world px (DRAW-28).
pub fn stroke_seg(c: &mut Canvas, s: &Seg) {
    let (ax, ay) = c.to_dev(s.x0, s.y0);
    let (bx, by) = c.to_dev(s.x1, s.y1);
    let hw = s.width * 0.5 * c.dpr;
    if hw <= 0.0 || s.color.a <= 0.0 {
        return;
    }
    let col = color(s.color);
    let (x0, x1) = span(ax.min(bx) - hw - 1.0, ax.max(bx) + hw + 1.0, c.w);
    let (y0, y1) = span(ay.min(by) - hw - 1.0, ay.max(by) + hw + 1.0, c.h);
    let (vx, vy) = (bx - ax, by - ay);
    let ll = vx * vx + vy * vy;
    for j in y0..y1 {
        let py = j as f64 + 0.5;
        for i in x0..x1 {
            let px = i as f64 + 0.5;
            let t = if ll > 0.0 { (((px - ax) * vx + (py - ay) * vy) / ll).clamp(0.0, 1.0) } else { 0.0 };
            let (dx, dy) = (px - ax - vx * t, py - ay - vy * t);
            let cov = (hw + 0.5 - (dx * dx + dy * dy).sqrt()).clamp(0.0, 1.0);
            if cov > 0.0 {
                put(&mut c.px[j * c.w + i], scaled(col, cov as f32), Op::Over);
            }
        }
    }
}

/// `alpha = max(alpha, 1/255)`, colour channels untouched.
#[inline]
fn raise(p: &mut u32) {
    if *p >> 24 == 0 {
        *p |= 1 << 24;
    }
}

/// Raises alpha to at least 1/255 inside a world rect, so the layered window takes clicks there
/// (interact.md WIN-1).
pub fn paint_hit_rect(c: &mut Canvas, r: Rect) {
    let (ax, ay) = c.to_dev(r.x, r.y);
    let (bx, by) = c.to_dev(r.x + r.w, r.y + r.h);
    let (x0, x1) = span(ax, bx, c.w);
    let (y0, y1) = span(ay, by, c.h);
    for j in y0..y1 {
        for p in &mut c.px[j * c.w + x0..j * c.w + x1] {
            raise(p);
        }
    }
}

/// Same for a circle.
pub fn paint_hit_circle(c: &mut Canvas, x: f64, y: f64, r: f64) {
    let (cx, cy) = c.to_dev(x, y);
    let rr = r * c.dpr + 0.5;
    let (x0, x1) = span(cx - rr, cx + rr, c.w);
    let (y0, y1) = span(cy - rr, cy + rr, c.h);
    for j in y0..y1 {
        let dy = j as f64 + 0.5 - cy;
        for i in x0..x1 {
            let dx = i as f64 + 0.5 - cx;
            if dx * dx + dy * dy <= rr * rr {
                raise(&mut c.px[j * c.w + i]);
            }
        }
    }
}

/// `source-over` of a same-size premultiplied layer onto `c` (the dissolve layer, DRAW-25.4).
pub fn composite(c: &mut Canvas, layer: &[u32]) {
    for (d, &s) in c.px.iter_mut().zip(layer) {
        match s >> 24 {
            0 => {}
            255 => *d = s,
            _ => put(d, unpack(s), Op::Over),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn canvas(px: &mut [u32], w: usize, h: usize, dpr: f64) -> Canvas<'_> {
        Canvas { px, w, h, org: (0.0, 0.0), dpr }
    }

    #[test]
    fn blit_identity_copies_texels() {
        let mut img = Image::new(3, 2);
        for (k, p) in img.px.iter_mut().enumerate() {
            *p = 0xFF00_0000 | (k as u32 * 40) << 16 | 7;
        }
        let mut buf = vec![0u32; 10 * 10];
        let mut c = canvas(&mut buf, 10, 10, 1.0);
        blit(&mut c, &img, [0.0, 0.0, 3.0, 2.0], Affine::translate(4.0, 5.0), 1.0, Op::Over);
        for j in 0..2 {
            for i in 0..3 {
                assert_eq!(buf[(5 + j) * 10 + 4 + i], img.px[j * 3 + i]);
            }
        }
        assert_eq!(buf.iter().filter(|&&p| p != 0).count(), 6);
    }

    #[test]
    fn blit_reads_outside_rect_as_transparent() {
        // A 4x1 strip, opaque; draw only texels [1, 3): the neighbours must not bleed in.
        let img = Image { w: 4, h: 1, px: vec![0xFFFF_FFFF; 4] };
        let mut buf = vec![0u32; 8];
        let mut c = canvas(&mut buf, 8, 1, 1.0);
        blit(&mut c, &img, [1.0, 0.0, 2.0, 1.0], Affine::translate(2.0, 0.0), 1.0, Op::Over);
        assert_eq!(buf, vec![0, 0, 0xFFFF_FFFF, 0xFFFF_FFFF, 0, 0, 0, 0]);
    }

    #[test]
    fn blit_mirrored() {
        let mut img = Image::new(2, 1);
        img.px = vec![0xFF11_1111, 0xFF22_2222];
        let mut buf = vec![0u32; 6];
        let mut c = canvas(&mut buf, 6, 1, 1.0);
        // x' = 5 - x: texel 0 lands at device px 4, texel 1 at px 3.
        let m = Affine::translate(5.0, 0.0).then(Affine::scale(-1.0, 1.0));
        blit(&mut c, &img, [0.0, 0.0, 2.0, 1.0], m, 1.0, Op::Over);
        assert_eq!(buf[4], 0xFF11_1111);
        assert_eq!(buf[3], 0xFF22_2222);
    }

    #[test]
    fn lighter_saturates() {
        let img = Image { w: 1, h: 1, px: vec![0xC8C8_C8C8] }; // 200 in every channel
        let mut buf = vec![0u32; 1];
        let mut c = canvas(&mut buf, 1, 1, 1.0);
        blit(&mut c, &img, [0.0, 0.0, 1.0, 1.0], Affine::ID, 1.0, Op::Lighter);
        assert_eq!(buf[0], 0xC8C8_C8C8);
        let mut c = canvas(&mut buf, 1, 1, 1.0);
        blit(&mut c, &img, [0.0, 0.0, 1.0, 1.0], Affine::ID, 0.5, Op::Lighter);
        assert_eq!(buf[0], 0xFFFF_FFFF);
    }

    #[test]
    fn over_half_alpha() {
        let img = Image { w: 1, h: 1, px: vec![0xFF00_00FF] };
        let mut buf = vec![0xFFFF_0000u32];
        let mut c = canvas(&mut buf, 1, 1, 1.0);
        blit(&mut c, &img, [0.0, 0.0, 1.0, 1.0], Affine::ID, 0.5, Op::Over);
        // src (B 127.5, A 127.5) + dst (R 255, A 255) * 0.5, within the 8-bit fixed point's 1 LSB.
        let want = 0xFF80_0080u32;
        for k in 0..4 {
            let (a, b) = ((buf[0] >> (8 * k)) & 255, (want >> (8 * k)) & 255);
            assert!(a.abs_diff(b) <= 1, "{:08x}", buf[0]);
        }
    }

    #[test]
    fn ellipse_area() {
        let (w, h) = (80, 20);
        let mut buf = vec![0u32; w * h];
        let mut c = canvas(&mut buf, w, h, 1.5);
        let e = Ellipse { x: 26.0, y: 6.5, rx: 23.75, ry: 3.0, color: Rgba { rgb: [0, 0, 0], a: 1.0 } };
        fill_ellipse(&mut c, &e);
        let area: f64 = buf.iter().map(|p| (p >> 24) as f64 / 255.0).sum();
        let want = std::f64::consts::PI * 23.75 * 1.5 * 3.0 * 1.5;
        assert!((area - want).abs() / want < 0.02, "{area} vs {want}");
    }

    #[test]
    fn circle_area_and_seg() {
        let mut buf = vec![0u32; 40 * 40];
        let mut c = canvas(&mut buf, 40, 40, 1.0);
        fill_circle(&mut c, &Circle { x: 20.0, y: 20.0, r: 8.0, color: Rgba { rgb: [255, 0, 0], a: 1.0 } });
        let area: f64 = buf.iter().map(|p| (p >> 24) as f64 / 255.0).sum();
        assert!((area - std::f64::consts::PI * 64.0).abs() < 2.0, "{area}");
        let mut buf = vec![0u32; 40 * 10];
        let mut c = canvas(&mut buf, 40, 10, 1.0);
        let col = Rgba { rgb: [0, 0, 0], a: 1.0 };
        stroke_seg(&mut c, &Seg { x0: 10.0, y0: 5.0, x1: 30.0, y1: 5.0, width: 2.2, color: col });
        let area: f64 = buf.iter().map(|p| (p >> 24) as f64 / 255.0).sum();
        let want = 20.0 * 2.2 + std::f64::consts::PI * 1.1 * 1.1;
        assert!((area - want).abs() < 1.0, "{area} vs {want}");
    }

    #[test]
    fn hit_paint_raises_alpha_only() {
        let mut buf = vec![0u32, 0x8040_2010, 0, 0];
        let mut c = canvas(&mut buf, 4, 1, 1.0);
        paint_hit_rect(&mut c, Rect { x: 0.0, y: 0.0, w: 2.0, h: 1.0 });
        assert_eq!(buf, vec![0x0100_0000, 0x8040_2010, 0, 0]);
        let mut buf = vec![0u32; 9];
        let mut c = canvas(&mut buf, 3, 3, 1.0);
        paint_hit_circle(&mut c, 1.5, 1.5, 0.6);
        assert_eq!(buf[4], 0x0100_0000);
        assert_eq!(buf[0], 0);
    }

    #[test]
    fn composite_over() {
        let mut buf = vec![0xFF00_00FFu32, 0xFF00_00FF];
        let layer = [0u32, 0x8080_0000];
        let mut c = canvas(&mut buf, 2, 1, 1.0);
        composite(&mut c, &layer);
        assert_eq!(buf[0], 0xFF00_00FF);
        assert_eq!(buf[1], 0xFF80_007F);
    }
}
