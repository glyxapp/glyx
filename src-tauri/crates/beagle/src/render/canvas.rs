//! Pixel buffers and 2D affine maths shared by the renderer files. FROZEN.
//!
//! Pixels are premultiplied BGRA packed in a `u32` as `0xAARRGGBB` (little-endian bytes B, G, R, A):
//! what WIC's 32bppPBGRA and `UpdateLayeredWindow(ULW_ALPHA, AC_SRC_ALPHA)` use (draw.md DRAW-5).

/// A decoded, premultiplied image (atlas, prop, tail, blink, icon, glyph).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Image {
    pub w: usize,
    pub h: usize,
    pub px: Vec<u32>,
}

impl Image {
    pub fn new(w: usize, h: usize) -> Image {
        Image { w, h, px: vec![0; w * h] }
    }
}

/// A target buffer: one surface (layered window) in device px. `org` is where its pixel (0, 0)
/// sits in monitor device px (relative to the monitor's top-left), `dpr` the monitor scale, so a
/// world point `(X, Y)` lands at device `(X * dpr - org.0, Y * dpr - org.1)` (DRAW-1, DRAW-14).
pub struct Canvas<'a> {
    pub px: &'a mut [u32],
    pub w: usize,
    pub h: usize,
    pub org: (f64, f64),
    pub dpr: f64,
}

impl Canvas<'_> {
    pub fn clear(&mut self) {
        self.px.fill(0);
    }

    /// World px -> this canvas's device px.
    #[inline]
    pub fn to_dev(&self, x: f64, y: f64) -> (f64, f64) {
        (x * self.dpr - self.org.0, y * self.dpr - self.org.1)
    }

    /// The world -> device transform of this canvas.
    pub fn world(&self) -> Affine {
        Affine { a: self.dpr, b: 0.0, c: 0.0, d: self.dpr, e: -self.org.0, f: -self.org.1 }
    }
}

/// Canvas-style affine `[a c e; b d f]`: `x' = a x + c y + e`, `y' = b x + d y + f`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Affine {
    pub a: f64,
    pub b: f64,
    pub c: f64,
    pub d: f64,
    pub e: f64,
    pub f: f64,
}

impl Affine {
    pub const ID: Affine = Affine { a: 1.0, b: 0.0, c: 0.0, d: 1.0, e: 0.0, f: 0.0 };

    pub fn translate(x: f64, y: f64) -> Affine {
        Affine { e: x, f: y, ..Affine::ID }
    }

    pub fn scale(sx: f64, sy: f64) -> Affine {
        Affine { a: sx, d: sy, ..Affine::ID }
    }

    /// Canvas `rotate(t)`: clockwise on screen (y down), DRAW-4.
    pub fn rotate(t: f64) -> Affine {
        let (s, c) = t.sin_cos();
        Affine { a: c, b: s, c: -s, d: c, e: 0.0, f: 0.0 }
    }

    /// `self * o`: apply `o` first, then `self` (like successive canvas calls on `self`).
    pub fn then(self, o: Affine) -> Affine {
        Affine {
            a: self.a * o.a + self.c * o.b,
            b: self.b * o.a + self.d * o.b,
            c: self.a * o.c + self.c * o.d,
            d: self.b * o.c + self.d * o.d,
            e: self.a * o.e + self.c * o.f + self.e,
            f: self.b * o.e + self.d * o.f + self.f,
        }
    }

    #[inline]
    pub fn apply(&self, x: f64, y: f64) -> (f64, f64) {
        (self.a * x + self.c * y + self.e, self.b * x + self.d * y + self.f)
    }

    pub fn invert(&self) -> Option<Affine> {
        let det = self.a * self.d - self.b * self.c;
        if det.abs() < 1e-12 {
            return None;
        }
        let (a, b, c, d) = (self.d / det, -self.b / det, -self.c / det, self.a / det);
        Some(Affine { a, b, c, d, e: -(a * self.e + c * self.f), f: -(b * self.e + d * self.f) })
    }
}

/// A surface rectangle in monitor device px (integers), what a layered window covers.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub struct DevRect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

impl DevRect {
    /// The device rect covering a world rect at `dpr`, rounded outwards.
    pub fn cover(r: super::super::scene::Rect, dpr: f64) -> DevRect {
        let x0 = (r.x * dpr).floor() as i32;
        let y0 = (r.y * dpr).floor() as i32;
        let x1 = ((r.x + r.w) * dpr).ceil() as i32;
        let y1 = ((r.y + r.h) * dpr).ceil() as i32;
        DevRect { x: x0, y: y0, w: (x1 - x0).max(1), h: (y1 - y0).max(1) }
    }
}

/// Packs straight RGB + alpha (0..1) into premultiplied BGRA.
#[inline]
pub fn premul(rgb: [u8; 3], a: f64) -> u32 {
    let a = a.clamp(0.0, 1.0);
    let ch = |v: u8| ((v as f64) * a + 0.5) as u32;
    ((a * 255.0 + 0.5) as u32) << 24 | ch(rgb[0]) << 16 | ch(rgb[1]) << 8 | ch(rgb[2])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn affine_roundtrip() {
        let m = Affine::translate(10.0, 5.0).then(Affine::rotate(0.3)).then(Affine::scale(2.0, -1.5));
        let (x, y) = m.apply(3.0, 4.0);
        let (u, v) = m.invert().unwrap().apply(x, y);
        assert!((u - 3.0).abs() < 1e-9 && (v - 4.0).abs() < 1e-9);
    }
}
