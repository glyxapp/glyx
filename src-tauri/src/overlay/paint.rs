// The pills' arithmetic of colour and shape (overlay.rs draws with it): no window, no GDI.

use super::Shape;

/// Signed distance from the pill's outline (negative inside), in physical px.
pub(super) fn outline_distance(shape: Shape, scale: f64, w: f64, h: f64, x: f64, y: f64) -> f64 {
    let (hw, hh) = (w / 2.0, h / 2.0);
    let (qx, qy) = ((x - hw).abs(), (y - hh).abs());
    let rounded = |r: f64| {
        let r = r.min(hh).min(hw);
        let (ax, ay) = (qx - (hw - r), qy - (hh - r));
        (ax.max(0.0).hypot(ay.max(0.0))) + ax.max(ay).min(0.0) - r
    };
    match shape {
        Shape::Capsule => rounded(hh),
        Shape::Round(r) => rounded(r * scale),
        Shape::Leaf(r) => rounded(if (x < hw) == (y < hh) { hh } else { r * scale }),
        Shape::Cut(k, diagonal) => {
            let k = (k * scale).min(hh);
            let square = (qx - hw).max(qy - hh);
            // Distance into the cut of the nearest corner, measured from both edges.
            let corner = (k - ((hw - qx) + (hh - qy))) / std::f64::consts::SQRT_2;
            let cut = !diagonal || (x < hw) == (y < hh);
            if cut { square.max(corner) } else { square }
        }
    }
}

pub(super) fn mix(a: [u8; 3], b: [u8; 3], t: f64) -> [u8; 3] {
    std::array::from_fn(|i| (a[i] as f64 + (b[i] as f64 - a[i] as f64) * t).round() as u8)
}

pub(super) fn mixf(a: [f64; 3], b: [u8; 3], t: f64) -> [f64; 3] {
    std::array::from_fn(|i| a[i] + (b[i] as f64 - a[i]) * t)
}

pub(super) fn rgbf(c: [u8; 3]) -> [f64; 3] {
    c.map(|v| v as f64)
}

/// A value in -1..1 that looks random but is the same for the same cell.
pub(super) fn noise(x: i64, y: i64) -> f64 {
    let mut n = (x.wrapping_mul(374_761_393) ^ y.wrapping_mul(668_265_263)) as u64;
    n = (n ^ (n >> 13)).wrapping_mul(1_274_126_177);
    ((n ^ (n >> 16)) & 0xffff) as f64 / 32_767.5 - 1.0
}

/// Two passes of a box blur of radius `r` over a `w`×`h` map.
pub(super) fn blur(src: &[f64], w: usize, h: usize, r: usize) -> Vec<f64> {
    let mut a = src.to_vec();
    let mut b = vec![0.0; a.len()];
    let n = (2 * r + 1) as f64;
    for _ in 0..2 {
        for y in 0..h {
            for x in 0..w {
                let (x0, x1) = (x.saturating_sub(r), (x + r).min(w - 1));
                b[y * w + x] = a[y * w + x0..=y * w + x1].iter().sum::<f64>() / n;
            }
        }
        for y in 0..h {
            for x in 0..w {
                let (y0, y1) = (y.saturating_sub(r), (y + r).min(h - 1));
                a[y * w + x] = (y0..=y1).map(|yy| b[yy * w + x]).sum::<f64>() / n;
            }
        }
    }
    a
}

/// Paints `color` at `alpha` over a premultiplied pixel (colour 0-255, alpha 0-1).
pub(super) fn over(acc: &mut [f64; 4], color: [f64; 3], alpha: f64) {
    let a = alpha.clamp(0.0, 1.0);
    for c in 0..3 {
        acc[c] = color[c] * a + acc[c] * (1.0 - a);
    }
    acc[3] = a + acc[3] * (1.0 - a);
}
