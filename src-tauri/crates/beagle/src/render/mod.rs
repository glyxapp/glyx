//! Software compositor: a `Scene` layer -> premultiplied BGRA pixels of one surface (draw.md
//! DRAW-5..34, TOY-1..7, FX-4, SIG-1..3). The window layer decides the surfaces (one per layer:
//! pup, each toy, note, fx), asks `bounds` for each, and calls `draw` when `sig` changed.
//! Owner: task RENDER (this file, raster.rs, ../assets.rs, ../brain/view.rs). canvas.rs is frozen;
//! text.rs and note.rs belong to task NOTE.

pub mod canvas;
pub mod note;
pub mod raster;
pub mod text;

use std::collections::hash_map::DefaultHasher;
use std::collections::HashMap;
use std::hash::{Hash, Hasher};

use super::assets::{decode_icon, downscale, Assets};
use super::brain::state::{js_round, DESKTOP_SCALE};
use super::scene::{BodyXf, FrameDraw, FxDraw, FxKind, NoteDraw, PupLayer, Rect, ToyDraw};
use canvas::{Affine, Canvas, Image};
use raster::Op;
use text::TextRaster;

/// One layer of the scene, drawn on its own surface.
#[derive(Clone, Copy)]
pub enum Layer<'a> {
    Pup(&'a PupLayer),
    Toy(&'a ToyDraw),
    Note(&'a NoteDraw),
    Fx(&'a [FxDraw]),
}

pub struct Renderer {
    pix: Pix,
    /// NOTE-16 cache: first icon per app wins; None = failed (the paw shows from then on).
    icons: HashMap<String, Option<Image>>,
    /// The cached icons prefiltered for their 16 px draw at `dpr` (only those that needed it).
    icons_pre: HashMap<String, Image>,
    text: TextRaster,
    /// fx glyph boxes seen by `draw` (world px at the glyph's 1.1x size), for `bounds`.
    glyph_box: HashMap<(u8, &'static str), (f64, f64)>,
}

impl Renderer {
    /// `dpr` = the monitor's scale factor (prefilters the atlases for it, DRAW-30).
    pub fn new(assets: Assets, dpr: f64) -> Result<Renderer, String> {
        let text = TextRaster::new()?;
        let mut r = Renderer {
            pix: Pix::new(assets),
            icons: HashMap::new(),
            icons_pre: HashMap::new(),
            text,
            glyph_box: HashMap::new(),
        };
        r.set_dpr(dpr);
        Ok(r)
    }

    /// The monitor's scale changed: re-prefilter.
    pub fn set_dpr(&mut self, dpr: f64) {
        let dpr = if dpr.is_finite() && dpr > 0.0 { dpr } else { 1.0 };
        if dpr == self.pix.dpr {
            return;
        }
        self.pix.set_dpr(dpr);
        self.icons_pre.clear();
        for (app, img) in &self.icons {
            if let Some(p) = img.as_ref().and_then(|i| icon_prefilter(i, dpr)) {
                self.icons_pre.insert(app.clone(), p);
            }
        }
    }

    pub fn dpr(&self) -> f64 {
        self.pix.dpr
    }

    /// Caches an app's icon string (NOTE-16, first wins), before the event reaches the brain.
    pub fn remember_icon(&mut self, app: &str, icon: &str) {
        if app.is_empty() || self.icons.contains_key(app) {
            return;
        }
        let img = if icon.starts_with("rgba;") {
            // A bad pixel string is not cached: a later event may bring a good one.
            match decode_icon(icon) {
                Some(i) => Some(i),
                None => return,
            }
        } else if icon.starts_with("data:image/") {
            // The page caches a data URL even when it fails to load (the paw shows from then on).
            decode_icon(icon)
        } else {
            return;
        };
        if let Some(p) = img.as_ref().and_then(|i| icon_prefilter(i, self.pix.dpr)) {
            self.icons_pre.insert(app.to_string(), p);
        }
        self.icons.insert(app.to_string(), img);
    }

    /// The world rect the layer's pixels (and hit shapes) can cover, padded for antialiasing and
    /// shadows; None: nothing to show (hide the surface).
    pub fn bounds(&self, l: Layer) -> Option<Rect> {
        match l {
            Layer::Pup(p) => self.pix.pup_bounds(p),
            Layer::Toy(t) => self.pix.toy_bounds(t),
            Layer::Note(n) => Some(note::bounds_at(n, self.dpr())),
            Layer::Fx(f) => fx_bounds(f, &self.glyph_box),
        }
    }

    /// The layer's picture signature (SIG-1/2); None = redraw every tick (speed lines, note pop-in,
    /// live fx).
    pub fn sig(&self, l: Layer) -> Option<u64> {
        let dpr = self.dpr();
        match l {
            Layer::Pup(p) => pup_sig(p, dpr),
            Layer::Toy(t) => Some(toy_sig(t, dpr)),
            Layer::Note(n) => note::sig(n).map(|s| {
                let mut h = Sig::new(3, dpr);
                s.hash(&mut h.0);
                h.0.finish()
            }),
            Layer::Fx(f) => f.is_empty().then(|| Sig::new(4, dpr).0.finish()),
        }
    }

    /// Clears `c` and draws the layer into it (DRAW-32, DRAW-33), painting hit shapes at alpha 1/255.
    pub fn draw(&mut self, l: Layer, c: &mut Canvas) {
        match l {
            Layer::Pup(p) => self.pix.draw_pup(p, c),
            Layer::Toy(t) => self.pix.draw_toy(t, c),
            Layer::Note(n) => {
                c.clear();
                let icon = n
                    .icon_app
                    .as_ref()
                    .and_then(|a| self.icons_pre.get(a).or_else(|| self.icons.get(a).and_then(|i| i.as_ref())));
                let paw = self.pix.paw();
                note::draw(c, n, &mut self.text, icon, paw);
            }
            Layer::Fx(fx) => {
                c.clear();
                let dpr = self.pix.dpr;
                for f in fx {
                    let g = self.text.glyph(f.kind, f.text, dpr);
                    let (gw, gh) = (g.w as f64, g.h as f64);
                    let (dx, dy) = c.to_dev(f.cx, f.cy);
                    let m = Affine::translate(dx, dy)
                        .then(Affine::scale(f.scale / 1.1, f.scale / 1.1))
                        .then(Affine::translate(-gw / 2.0, -gh / 2.0));
                    raster::blit(c, g, [0.0, 0.0, gw, gh], m, f.alpha, Op::Over);
                    self.glyph_box.insert((fx_key(f.kind), f.text), (gw / dpr, gh / dpr));
                }
            }
        }
    }
}

/// An icon prefiltered for its 16 px draw (NOTE-14) when it is larger than that at `dpr`.
fn icon_prefilter(img: &Image, dpr: f64) -> Option<Image> {
    let k = 16.0 * dpr / img.w.max(img.h).max(1) as f64;
    (k < 1.0).then(|| downscale(img, k))
}

// ---------------------------------------------------------------------------------------------
// Prefiltered images (DRAW-30).

/// An image as drawn at the current DPR: a prefiltered copy (None = the staged image itself) and its
/// per-axis texel factors (drawn texels per staged texel), so the geometry stays exact.
struct Tex {
    img: Option<Image>,
    kx: f64,
    ky: f64,
}

impl Tex {
    const SAME: Tex = Tex { img: None, kx: 1.0, ky: 1.0 };

    /// Area-downscales `img` by `k` when `k < 1` (DRAW-30, Q7).
    fn new(img: &Image, k: f64) -> Tex {
        if !(k > 0.0 && k < 1.0) || img.w == 0 || img.h == 0 {
            return Tex::SAME;
        }
        let d = downscale(img, k);
        Tex { kx: d.w as f64 / img.w as f64, ky: d.h as f64 / img.h as f64, img: Some(d) }
    }

    /// The image to sample and its factors.
    fn pick<'a>(&'a self, staged: &'a Image) -> (&'a Image, f64, f64) {
        pick(Some(self), staged)
    }
}

/// The prefiltered image when there is one, else the staged one (factors 1).
fn pick<'a>(t: Option<&'a Tex>, staged: &'a Image) -> (&'a Image, f64, f64) {
    match t.and_then(|t| t.img.as_ref().map(|i| (i, t.kx, t.ky))) {
        Some(p) => p,
        None => (staged, 1.0, 1.0),
    }
}

/// One image draw of a pose or toy: `m` maps the image's texel rect (rect-local texels, (0,0) = the
/// rect's top-left) to world px.
struct Part<'a> {
    img: &'a Image,
    src: [f64; 4],
    m: Affine,
}

impl Part<'_> {
    /// The world hull of the transformed rect.
    fn hull(&self) -> Rect {
        let (w, h) = (self.src[2], self.src[3]);
        hull(&[self.m.apply(0.0, 0.0), self.m.apply(w, 0.0), self.m.apply(0.0, h), self.m.apply(w, h)])
    }

    fn draw(&self, c: &mut Canvas, alpha: f64, op: Op) {
        let m = c.world().then(self.m);
        raster::blit(c, self.img, self.src, m, alpha, op);
    }
}

fn hull(pts: &[(f64, f64)]) -> Rect {
    let (mut x0, mut y0, mut x1, mut y1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    for &(x, y) in pts {
        x0 = x0.min(x);
        y0 = y0.min(y);
        x1 = x1.max(x);
        y1 = y1.max(y);
    }
    Rect { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/// `M` of DRAW-12: anchor-relative source px -> world px.
fn body_m(xf: &BodyXf, face: f64) -> Affine {
    Affine::translate(xf.x, xf.y - xf.pv - xf.hop_y)
        .then(Affine::rotate(xf.lean))
        .then(Affine::translate(0.0, xf.pv))
        .then(Affine::scale(face * xf.scale * xf.sx, xf.scale * xf.sy))
}

fn union(a: Option<Rect>, b: Rect) -> Option<Rect> {
    Some(match a {
        Some(a) => a.union(b),
        None => b,
    })
}

fn circle_box(x: f64, y: f64, r: f64) -> Rect {
    Rect { x: x - r, y: y - r, w: 2.0 * r, h: 2.0 * r }
}

/// Pixel state: the assets, their prefiltered copies for `dpr`, and the dissolve layer.
struct Pix {
    assets: Assets,
    dpr: f64,
    sheets: HashMap<String, Tex>,
    tail: Tex,
    blink: Tex,
    props: HashMap<String, Tex>,
    paw: Tex,
    /// DRAW-25's offscreen layer, reused.
    scratch: Vec<u32>,
}

impl Pix {
    fn new(assets: Assets) -> Pix {
        Pix {
            assets,
            dpr: 0.0,
            sheets: HashMap::new(),
            tail: Tex::SAME,
            blink: Tex::SAME,
            props: HashMap::new(),
            paw: Tex::SAME,
            scratch: Vec::new(),
        }
    }

    /// DRAW-30: sheets, tail and blink by `k = s * dpr / 0.4`; props by their drawn width; the paw
    /// by its 15 px.
    fn set_dpr(&mut self, dpr: f64) {
        self.dpr = dpr;
        let a = &self.assets;
        let k = DESKTOP_SCALE * dpr / a.meta.scale;
        self.sheets = a.sheets.iter().map(|(n, img)| (n.clone(), Tex::new(img, k))).collect();
        self.tail = Tex::new(&a.tail, k);
        self.blink = Tex::new(&a.blink, k);
        self.props = a
            .props
            .iter()
            .map(|(key, img)| {
                let drawn = a.meta.prop_w(key) * DESKTOP_SCALE / 0.6 * dpr;
                (key.clone(), Tex::new(img, drawn / img.w.max(1) as f64))
            })
            .collect();
        self.paw = match &a.paw {
            Some(p) => Tex::new(p, 15.0 * dpr / p.w.max(1) as f64),
            None => Tex::SAME,
        };
    }

    fn paw(&self) -> Option<&Image> {
        self.assets.paw.as_ref().map(|p| self.paw.pick(p).0)
    }

    /// The image draws of one frame, in draw order: tail (DRAW-16..18), body (DRAW-13), blink
    /// (DRAW-22). Missing sheets / frames are skipped.
    fn frame_parts(&self, xf: &BodyXf, f: &FrameDraw) -> [Option<Part<'_>>; 3] {
        let meta = &self.assets.meta;
        let s = meta.scale;
        let [ax, ay] = meta.anchor_of(f.sheet);
        let m = body_m(xf, f.face);
        let tail = f.tail.map(|angle| {
            let (img, kx, ky) = self.tail.pick(&self.assets.tail);
            let (pv, at) = (meta.tail.pivot, meta.tail.at);
            let tm = m
                .then(Affine::translate(pv[0] - ax, pv[1] - ay))
                .then(Affine::rotate(angle))
                .then(Affine::translate(at[0] - pv[0], at[1] - pv[1]))
                .then(Affine::scale(1.0 / (s * kx), 1.0 / (s * ky)));
            Part { img, src: [0.0, 0.0, img.w as f64, img.h as f64], m: tm }
        });
        let body = self.assets.sheets.get(f.sheet).zip(meta.frame(f.sheet, f.i)).map(|(staged, r)| {
            let (img, kx, ky) = pick(self.sheets.get(f.sheet), staged);
            let [fx, fy, fw, fh, ox, oy] = r;
            let bm = m.then(Affine::translate(ox - ax, oy - ay)).then(Affine::scale(1.0 / (s * kx), 1.0 / (s * ky)));
            Part { img, src: [fx * kx, fy * ky, fw * kx, fh * ky], m: bm }
        });
        let blink = f.blink.map(|(dx, dy)| {
            let (img, _, _) = self.blink.pick(&self.assets.blink);
            let [rx, ry, rw, rh] = meta.blink.rect;
            let (w, h) = (img.w.max(1) as f64, img.h.max(1) as f64);
            let km = m.then(Affine::translate(rx + dx - ax, ry + dy - ay)).then(Affine::scale(rw / w, rh / h));
            Part { img, src: [0.0, 0.0, w, h], m: km }
        });
        [tail, body, blink]
    }

    /// The toy image draw (TOY-5..7).
    fn toy_part(&self, t: &ToyDraw) -> Option<Part<'_>> {
        let staged = self.assets.props.get(t.kind.key())?;
        let (img, _, _) = pick(self.props.get(t.kind.key()), staged);
        let (iw, ih) = (img.w.max(1) as f64, img.h.max(1) as f64);
        let m = Affine::translate(t.cx, t.cy)
            .then(Affine::rotate(t.rot))
            .then(Affine::translate(-t.w / 2.0, -t.h / 2.0))
            .then(Affine::scale(t.w / iw, t.h / ih));
        Some(Part { img, src: [0.0, 0.0, iw, ih], m })
    }

    fn pup_bounds(&self, l: &PupLayer) -> Option<Rect> {
        let e = &l.shadow;
        let mut b = Some(Rect { x: e.x - e.rx, y: e.y - e.ry, w: 2.0 * e.rx, h: 2.0 * e.ry });
        for q in &l.puffs {
            b = union(b, circle_box(q.x, q.y, q.r));
        }
        for s in &l.lines {
            let hw = s.width / 2.0;
            b = union(b, hull(&[(s.x0, s.y0), (s.x1, s.y1)]).pad(hw));
        }
        if let Some(p) = &l.pose {
            let frames = std::iter::once(&p.new).chain(p.old.as_ref().map(|(f, _)| f));
            for f in frames {
                for part in self.frame_parts(&p.xf, f).iter().flatten() {
                    b = union(b, part.hull());
                }
            }
        }
        if let Some(h) = l.hit {
            b = union(b, h);
        }
        b.map(|r| r.pad(2.0))
    }

    fn toy_bounds(&self, t: &ToyDraw) -> Option<Rect> {
        let mut b = self.toy_part(t).map(|p| p.hull());
        if let Some(e) = &t.shadow {
            b = union(b, Rect { x: e.x - e.rx, y: e.y - e.ry, w: 2.0 * e.rx, h: 2.0 * e.ry });
        }
        if let Some(h) = &t.hit {
            b = union(b, circle_box(h.x, h.y, h.r));
        }
        b.map(|r| r.pad(2.0))
    }

    /// One frame: tail, body, blink, each at `alpha` with `op` (DRAW-15..22).
    fn draw_frame(&self, c: &mut Canvas, xf: &BodyXf, f: &FrameDraw, alpha: f64, op: Op) {
        for part in self.frame_parts(xf, f).iter().flatten() {
            part.draw(c, alpha, op);
        }
    }

    /// DRAW-33 steps 4..8 plus the hit rect.
    fn draw_pup(&mut self, l: &PupLayer, c: &mut Canvas) {
        c.clear();
        for q in &l.puffs {
            raster::fill_circle(c, q);
        }
        for s in &l.lines {
            raster::stroke_seg(c, s);
        }
        raster::fill_ellipse(c, &l.shadow);
        if let Some(p) = &l.pose {
            match p.old {
                Some((old, k)) if k > 0.0 => {
                    // DRAW-25: (1-k) new over, then k old added (tail and body separately, Q2), then
                    // the layer composited 1:1.
                    let mut scratch = std::mem::take(&mut self.scratch);
                    scratch.clear();
                    scratch.resize(c.w * c.h, 0);
                    let mut o = Canvas { px: &mut scratch, w: c.w, h: c.h, org: c.org, dpr: c.dpr };
                    self.draw_frame(&mut o, &p.xf, &p.new, 1.0 - k, Op::Over);
                    self.draw_frame(&mut o, &p.xf, &old, k, Op::Lighter);
                    raster::composite(c, &scratch);
                    self.scratch = scratch;
                }
                _ => self.draw_frame(c, &p.xf, &p.new, 1.0, Op::Over),
            }
        }
        if let Some(h) = l.hit {
            raster::paint_hit_rect(c, h);
        }
    }

    /// TOY-6: shadow, image, hit circle.
    fn draw_toy(&self, t: &ToyDraw, c: &mut Canvas) {
        c.clear();
        if let Some(e) = &t.shadow {
            raster::fill_ellipse(c, e);
        }
        if let Some(p) = self.toy_part(t) {
            p.draw(c, 1.0, Op::Over);
        }
        if let Some(h) = &t.hit {
            raster::paint_hit_circle(c, h.x, h.y, h.r);
        }
    }
}

// ---------------------------------------------------------------------------------------------
// fx bounds and signatures.

fn fx_key(k: FxKind) -> u8 {
    match k {
        FxKind::Heart => 0,
        FxKind::Zz => 1,
    }
}

/// Union of the glyph boxes at their scale (FX-3/4): the size `draw` saw for that glyph, else an
/// estimate (line box `L` tall, `1.2 L` wide: colour emoji run wider than the text glyphs).
fn fx_bounds(fx: &[FxDraw], seen: &HashMap<(u8, &'static str), (f64, f64)>) -> Option<Rect> {
    let mut b = None;
    for f in fx {
        let l = match f.kind {
            FxKind::Heart => 27.0,
            FxKind::Zz => 24.3,
        };
        // Glyph sprites are drawn at 1.1x: their box at `scale` is `box * scale / 1.1`.
        let (gw, gh) = seen.get(&(fx_key(f.kind), f.text)).copied().unwrap_or((1.2 * l * 1.1, l * 1.1));
        let (hw, hh) = (gw * f.scale / 2.2, gh * f.scale / 2.2);
        b = union(b, Rect { x: f.cx - hw, y: f.cy - hh, w: 2.0 * hw, h: 2.0 * hh });
    }
    b.map(|r| r.pad(2.0))
}

/// SIG-1 quantisers: `r` = 0.5 px, `f3` = 3 decimals (JS `Math.round`).
fn r(v: f64) -> i64 {
    js_round(v * 2.0) as i64
}

fn f3(v: f64) -> i64 {
    js_round(v * 1000.0) as i64
}

struct Sig(DefaultHasher);

impl Sig {
    fn new(tag: u8, dpr: f64) -> Sig {
        let mut h = DefaultHasher::new();
        tag.hash(&mut h);
        f3(dpr).hash(&mut h);
        Sig(h)
    }

    fn r(&mut self, v: f64) {
        r(v).hash(&mut self.0);
    }

    fn f3(&mut self, v: f64) {
        f3(v).hash(&mut self.0);
    }

    fn frame(&mut self, f: &FrameDraw) {
        f.sheet.hash(&mut self.0);
        f.i.hash(&mut self.0);
        self.f3(f.face);
        match f.blink {
            Some((dx, dy)) => {
                self.f3(dx);
                self.f3(dy);
            }
            None => 0xB1u8.hash(&mut self.0),
        }
        self.f3(f.tail.unwrap_or(0.0));
    }
}

/// SIG-2 for the pup's surface (items 1-6, 8). None while running with a target (SIG-2.8).
fn pup_sig(l: &PupLayer, dpr: f64) -> Option<u64> {
    if l.redraw {
        return None;
    }
    let mut h = Sig::new(1, dpr);
    let e = &l.shadow;
    h.r(e.x);
    h.f3(e.y); // floorY
    h.f3(e.rx);
    h.f3(e.ry);
    if let Some(p) = &l.pose {
        let x = &p.xf;
        h.r(x.x);
        h.r(x.y);
        h.r(x.hop_y);
        h.f3(x.sx);
        h.f3(x.sy);
        h.f3(x.lean);
        h.f3(x.pv); // carry / in the air
        h.f3(x.scale);
        h.frame(&p.new);
        if let Some((old, k)) = &p.old {
            h.frame(old);
            h.f3(*k);
        }
    }
    l.puffs.len().hash(&mut h.0);
    for q in &l.puffs {
        h.r(q.x);
        h.f3(q.y);
        h.f3(q.r);
        h.f3(q.color.a);
    }
    l.lines.len().hash(&mut h.0);
    for s in &l.lines {
        h.r(s.x0);
        h.r(s.y0);
        h.r(s.x1);
    }
    if let Some(r) = l.hit {
        h.r(r.x);
        h.r(r.y);
        h.r(r.w);
        h.r(r.h);
    }
    Some(h.0.finish())
}

/// SIG-2.7 for one toy's surface.
fn toy_sig(t: &ToyDraw, dpr: f64) -> u64 {
    let mut h = Sig::new(2, dpr);
    t.kind.hash(&mut h.0);
    h.r(t.cx);
    h.r(t.cy);
    h.f3(t.rot);
    h.f3(t.w);
    h.f3(t.h);
    if let Some(e) = &t.shadow {
        h.r(e.x);
        h.f3(e.y);
        h.f3(e.rx);
        h.f3(e.ry);
    }
    if let Some(c) = &t.hit {
        h.r(c.x);
        h.r(c.y);
        h.f3(c.r);
    }
    h.0.finish()
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::super::meta::Meta;
    use super::super::scene::{Circle, Ellipse, Pose, Rgba, ToyKind};
    use super::*;

    fn meta() -> Meta {
        Meta::parse(include_str!("../../../testdata/beagle/beagle.json")).unwrap()
    }

    /// Assets with every image transparent, sized from the metadata.
    fn blank_assets(meta: Meta) -> Assets {
        let sheets = meta
            .sheets
            .iter()
            .map(|(n, s)| {
                let w = s.frames.iter().map(|f| (f[0] + f[2]) as usize).max().unwrap_or(1);
                let h = s.frames.iter().map(|f| (f[1] + f[3]) as usize).max().unwrap_or(1);
                (n.clone(), Image::new(w, h))
            })
            .collect();
        let props = [("ball".to_string(), Image::new(61, 60)), ("letter".to_string(), Image::new(85, 56))].into();
        Assets { meta: Arc::new(meta), sheets, tail: Image::new(30, 37), blink: Image::new(52, 19), props, paw: None }
    }

    fn xf(x: f64, y: f64) -> BodyXf {
        BodyXf { x, y, pv: 0.0, hop_y: 0.0, lean: 0.0, sx: 1.0, sy: 1.0, scale: DESKTOP_SCALE }
    }

    fn frame(sheet: &'static str, face: f64) -> FrameDraw {
        FrameDraw { sheet, i: 0, face, tail: None, blink: None }
    }

    fn layer(pose: Option<Pose>) -> PupLayer {
        let col = Rgba { rgb: [90, 55, 30], a: 0.18 };
        PupLayer {
            puffs: vec![],
            lines: vec![],
            shadow: Ellipse { x: 50.0, y: 102.0, rx: 23.75, ry: 3.0, color: col },
            pose,
            hit: None,
            redraw: false,
        }
    }

    /// One opaque texel at frame-local `(p, q)` of `wag` frame 0; at DPR 1.6 (k = 1, no prefilter)
    /// a texel is exactly 1 device px, so it must land on the device pixel DRAW-12 gives.
    fn single_texel_frame(face: f64) -> (Vec<u32>, (usize, usize)) {
        let m = meta();
        let [ax, ay, _aw, _ah, ox, oy] = m.frame("wag", 0).unwrap();
        let [anx, any] = m.anchor_of("wag");
        let mut a = blank_assets(m);
        let (p, q) = (10usize, 20usize);
        let img = a.sheets.get_mut("wag").unwrap();
        let iw = img.w;
        img.px[(ay as usize + q) * iw + ax as usize + p] = 0xFFFF_FFFF;
        let mut pix = Pix::new(a);
        pix.set_dpr(1.6);
        assert!(pix.sheets["wag"].img.is_none());
        // DRAW-12/13 with lean 0: X = x + F s u, Y = y + s v at the texel centre.
        let s = DESKTOP_SCALE;
        let u = ox - anx + (p as f64 + 0.5) / 0.4;
        let v = oy - any + (q as f64 + 0.5) / 0.4;
        // Pick pet.x / y so the texel centre falls on a device pixel centre (60.5, 80.5).
        let (dpr, dev) = (1.6, (60usize, 80usize));
        let x = (dev.0 as f64 + 0.5) / dpr - face * s * u;
        let y = (dev.1 as f64 + 0.5) / dpr - s * v;
        let (w, h) = (128, 128);
        let mut buf = vec![0u32; w * h];
        let mut c = Canvas { px: &mut buf, w, h, org: (0.0, 0.0), dpr };
        let pose = Pose { xf: xf(x, y), new: frame("wag", face), old: None };
        pix.draw_pup(&layer(Some(pose)), &mut c);
        (buf, dev)
    }

    #[test]
    fn frame_lands_where_draw12_says() {
        for face in [1.0, -1.0] {
            let (buf, (i, j)) = single_texel_frame(face);
            assert_eq!(buf[j * 128 + i], 0xFFFF_FFFF, "face {face}");
            let lit = buf.iter().filter(|&&p| p >> 24 > 200).count();
            assert_eq!(lit, 1, "face {face}");
        }
    }

    #[test]
    fn dissolve_mixes_weights() {
        // Both poses opaque white over the same frame: (1-k) new + k old = full, old alone adds k.
        let m = meta();
        let [ax, ay, aw, ah, ..] = m.frame("wag", 0).unwrap();
        let mut a = blank_assets(m);
        let img = a.sheets.get_mut("wag").unwrap();
        let iw = img.w;
        for y in ay as usize..(ay + ah) as usize {
            for x in ax as usize..(ax + aw) as usize {
                img.px[y * iw + x] = 0xFFFF_FFFF;
            }
        }
        let mut pix = Pix::new(a);
        pix.set_dpr(1.6);
        let (w, h) = (200, 200);
        let mut buf = vec![0u32; w * h];
        let mut c = Canvas { px: &mut buf, w, h, org: (0.0, 0.0), dpr: 1.6 };
        let pose = Pose { xf: xf(60.0, 110.0), new: frame("wag", 1.0), old: Some((frame("wag", 1.0), 0.25)) };
        pix.draw_pup(&layer(Some(pose)), &mut c);
        assert!(buf.contains(&0xFFFF_FFFF));
        // Same pose with the old one mirrored: where only the new one covers, alpha = 0.75.
        let mut buf = vec![0u32; w * h];
        let mut c = Canvas { px: &mut buf, w, h, org: (0.0, 0.0), dpr: 1.6 };
        let pose = Pose { xf: xf(60.0, 110.0), new: frame("wag", 1.0), old: Some((frame("wag", -1.0), 0.25)) };
        pix.draw_pup(&layer(Some(pose)), &mut c);
        assert!(buf.iter().any(|&p| p >> 24 == 191));
        assert!(buf.iter().any(|&p| p >> 24 == 64));
    }

    #[test]
    fn prefilter_factors() {
        let mut pix = Pix::new(blank_assets(meta()));
        pix.set_dpr(1.0);
        let staged = &pix.assets.sheets["wag"];
        let t = &pix.sheets["wag"];
        let img = t.img.as_ref().unwrap();
        assert!((t.kx - img.w as f64 / staged.w as f64).abs() < 1e-12);
        assert!((t.kx - 0.625).abs() < 0.01);
        // Ball: drawn 19.17 px from 61 texels.
        let b = &pix.props["ball"];
        assert!((b.kx - 46.0 * DESKTOP_SCALE / 0.6 / 61.0).abs() < 0.02);
        pix.set_dpr(2.0);
        assert!(pix.sheets["wag"].img.is_none());
    }

    #[test]
    fn pup_bounds_cover_the_frame() {
        let pix = {
            let mut p = Pix::new(blank_assets(meta()));
            p.set_dpr(1.0);
            p
        };
        let m = &pix.assets.meta;
        let [_, _, aw, ah, ox, oy] = m.frame("wag", 0).unwrap();
        let [anx, any] = m.anchor_of("wag");
        let s = DESKTOP_SCALE;
        let pose = Pose { xf: xf(500.0, 900.0), new: frame("wag", 1.0), old: None };
        let b = pix.pup_bounds(&layer(Some(pose))).unwrap();
        let (x0, y0) = (500.0 + s * (ox - anx), 900.0 + s * (oy - any));
        let (x1, y1) = (x0 + s * aw / 0.4, y0 + s * ah / 0.4);
        assert!(b.contains(x0 - 1.9, y0 - 1.9) && b.contains(x1 + 1.9, y1 + 1.9), "{b:?}");
        // Mirrored: the frame flips about pet.x.
        let pose = Pose { xf: xf(500.0, 900.0), new: frame("wag", -1.0), old: None };
        let b = pix.pup_bounds(&layer(Some(pose))).unwrap();
        assert!(b.contains(1000.0 - x1, y0) && b.contains(1000.0 - x0, y1), "{b:?}");
    }

    #[test]
    fn toy_hull_bounds() {
        let mut pix = Pix::new(blank_assets(meta()));
        pix.set_dpr(1.0);
        let rot = 0.5f64;
        let t = ToyDraw { kind: ToyKind::Letter, cx: 100.0, cy: 50.0, w: 26.0, h: 17.0, rot, shadow: None, hit: None };
        let b = pix.toy_bounds(&t).unwrap();
        let (c, s) = (rot.cos(), rot.sin());
        for (u, v) in [(-13.0, -8.5), (13.0, -8.5), (-13.0, 8.5), (13.0, 8.5)] {
            let (x, y) = (100.0 + c * u - s * v, 50.0 + s * u + c * v);
            assert!(b.contains(x, y), "{x},{y} {b:?}");
        }
        let hw = (13.0 * c + 8.5 * s) + 2.0;
        assert!((b.w - 2.0 * hw).abs() < 1e-6, "{b:?}");
        let hit = Circle { x: 100.0, y: 50.0, r: 40.0, color: Rgba { rgb: [0, 0, 0], a: 0.0 } };
        let b = pix.toy_bounds(&ToyDraw { hit: Some(hit), ..t }).unwrap();
        assert!((b.w - 84.0).abs() < 1e-9);
    }

    #[test]
    fn signatures() {
        let pose = Pose { xf: xf(500.0, 900.0), new: frame("wag", 1.0), old: None };
        let a = layer(Some(pose));
        let mut b = a.clone();
        if let Some(p) = b.pose.as_mut() {
            p.xf.x += 0.1; // under the 0.5 px quantiser
        }
        assert_eq!(pup_sig(&a, 1.0), pup_sig(&b, 1.0));
        assert_ne!(pup_sig(&a, 1.0), pup_sig(&a, 1.5));
        if let Some(p) = b.pose.as_mut() {
            p.new.i = 1;
        }
        assert_ne!(pup_sig(&a, 1.0), pup_sig(&b, 1.0));
        b.redraw = true;
        assert_eq!(pup_sig(&b, 1.0), None);
        let t = ToyDraw { kind: ToyKind::Ball, cx: 1.0, cy: 2.0, w: 19.0, h: 18.0, rot: 0.0, shadow: None, hit: None };
        assert_ne!(toy_sig(&t, 1.0), toy_sig(&ToyDraw { rot: 0.01, ..t }, 1.0));
    }

    #[test]
    fn fx_bounds_estimate() {
        assert!(fx_bounds(&[], &HashMap::new()).is_none());
        let f = FxDraw { kind: FxKind::Heart, text: "♥", cx: 10.0, cy: 20.0, scale: 1.1, alpha: 0.5 };
        let b = fx_bounds(&[f], &HashMap::new()).unwrap();
        assert!((b.h - (27.0 * 1.1 + 4.0)).abs() < 1e-9 && b.contains(10.0, 20.0));
    }

    /// DRAW budget: a pup draw (dissolve of two look frames, tail, blink) at DPR 1.5 with the
    /// staged assets (`GLYX_BEAGLE_DIR`); under 2 ms in release.
    #[test]
    fn pup_draw_budget() {
        let Some(dir) = std::env::var_os("GLYX_BEAGLE_DIR") else { return };
        let a = super::super::assets::load(std::path::Path::new(&dir)).unwrap();
        let mut pix = Pix::new(a);
        pix.set_dpr(1.5);
        let mut new = frame("lookside", 1.0);
        new.tail = Some(0.1);
        new.blink = pix.assets.meta.blink_at("lookside", 0);
        let old = FrameDraw { sheet: "wag", i: 3, face: 1.0, tail: None, blink: None };
        let pose = Pose { xf: xf(100.0, 120.0), new, old: Some((old, 0.4)) };
        let l = PupLayer { hit: Some(Rect { x: 63.5, y: 42.8, w: 73.0, h: 87.2 }), ..layer(Some(pose)) };
        let b = pix.pup_bounds(&l).unwrap();
        let dr = canvas::DevRect::cover(b, 1.5);
        let mut buf = vec![0u32; (dr.w * dr.h) as usize];
        // The best of 200 draws: the machine may be busy (parallel builds), the draw itself is not.
        let mut per = f64::MAX;
        for _ in 0..200 {
            let t0 = std::time::Instant::now();
            let mut c = Canvas {
                px: &mut buf,
                w: dr.w as usize,
                h: dr.h as usize,
                org: (dr.x as f64, dr.y as f64),
                dpr: 1.5,
            };
            pix.draw_pup(&l, &mut c);
            per = per.min(t0.elapsed().as_secs_f64() * 1000.0);
        }
        assert!(buf.iter().any(|&p| p >> 24 == 255));
        if !cfg!(debug_assertions) {
            assert!(per < 2.0, "{per} ms per pup draw");
        }
    }
}
