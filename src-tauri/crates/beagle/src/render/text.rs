//! Text with GDI (no DirectWrite feature in the crate): widths for the note layout, text runs drawn
//! into a premultiplied canvas, and the fx glyphs (draw.md NOTE-14..18, FX-1..4; toys.md NOTE-2..4).
//! Owner: task NOTE.
//!
//! Everything here lives on the pet's thread (GDI DCs and fonts are thread-affine).
//!
//! - Widths: GDI only takes integer pixel heights, so the note's fractional sizes (11.5, 13.5) are
//!   measured with a font created at [`REF_SCALE`] x the size (184 px for 11.5) and scaled back to
//!   world px. `GdiMeasure` and `TextRaster::width` share [`Metrics`], so both return the same numbers.
//!   GDI applies no kerning; Chromium does (sub-pixel differences per pair).
//! - Drawing: white on black into a scratch 32-bit DIB (fx glyphs and the paw fallback with
//!   `ANTIALIASED_QUALITY`, greyscale; never ClearType: the surfaces carry alpha), coverage = the
//!   largest colour channel, then the run's
//!   colour premultiplied by coverage x alpha, `source-over`. Note runs are rendered bi-level at
//!   [`SS`] x the device size (`lfHeight = -round(size * dpr * SS)`, within 1 % of the fractional
//!   em) and box-filtered down (17 levels): GDI's hinting at the small whole-pixel em (14 px for
//!   11.5 at DPR 1.25) widened the glyphs past their unhinted advances, so "22:23" ran together,
//!   and its greyscale levels (none between 0 and 7/16) drew the stems about 8 % heavier than an
//!   unhinted (Chromium / FreeType) render. Each character is placed with
//!   `ExtTextOutW`'s `lpDx` at the reference-measured (unhinted) advance, to 1/SS device px, so drawn
//!   widths match the layout widths (the header's `· HH:MM` gap, the right-aligned `×`); the
//!   baseline sits on the nearest device px.
//! - Baselines: Canvas `top` / `middle` place the em box; the baseline sits [`EM_ASCENT`] em below
//!   its top (Segoe UI winAscent / (winAscent + winDescent) = 2210 / 2724 = 0.811 em, draw.md Q4: an
//!   estimate, not measured in WebView2).
//! - fx glyphs (FX-1, FX-3, FX-4): GDI has no font fallback chain, so the face is picked per text:
//!   Segoe UI Symbol for `♥ ✦`, Segoe UI Emoji for `👋 🔔 🔕 🐾`, Segoe UI otherwise. Deviation: GDI
//!   draws colour emoji fonts monochrome, so the emoji take the class colour (the page shows them in
//!   colour).

use std::collections::HashMap;

use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{COLORREF, SIZE};
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, CreateFontW, DeleteDC, DeleteObject, ExtTextOutW, GdiFlush,
    GetTextExtentExPointW, GetTextExtentPoint32W, SelectObject, SetBkMode, SetTextAlign, SetTextColor,
    ANTIALIASED_QUALITY, NONANTIALIASED_QUALITY, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, CLIP_DEFAULT_PRECIS, DEFAULT_CHARSET,
    DIB_RGB_COLORS, ETO_OPTIONS, HBITMAP, HDC, HFONT, OUT_TT_PRECIS, TA_BASELINE, TRANSPARENT,
};

use super::super::scene::{FxKind, NoteFont, TextMeasure};
use super::canvas::{premul, Canvas, Image};

/// Canvas em-box ascent of Segoe UI: 2210 / (2210 + 514), draw.md Q4 (estimate).
pub const EM_ASCENT: f64 = 2210.0 / 2724.0;
/// Segoe UI winAscent / winDescent per em (the CSS content area, FX-3).
const WIN_ASCENT: f64 = 2210.0 / 2048.0;
const WIN_DESCENT: f64 = 514.0 / 2048.0;
/// Widths are measured at this multiple of the size, then scaled back.
const REF_SCALE: f64 = 16.0;
/// The page's inherited `line-height: 1.35` (FX-1).
const LINE_HEIGHT: f64 = 1.35;
/// fx sprites are rendered at the end scale of the `up` keyframes (FX-2, FX-4).
const GLYPH_SCALE: f64 = 1.1;
/// The glyph cache never grows past this (texts are literals; only a DPR change adds entries).
const GLYPH_CACHE_MAX: usize = 64;
/// Note runs are rasterised at this multiple of the device size, then box-filtered down.
const SS: usize = 4;

/// Text widths in world px, Segoe UI (the brain's `TextMeasure`). Lives on the pet's thread.
pub struct GdiMeasure {
    m: Metrics,
}

impl GdiMeasure {
    pub fn new() -> Result<GdiMeasure, String> {
        Ok(GdiMeasure { m: Metrics::new()? })
    }
}

impl TextMeasure for GdiMeasure {
    fn width(&self, font: NoteFont, text: &str) -> f64 {
        self.m.width(font, text)
    }
}

/// Canvas `textBaseline` (draw.md NOTE-14..18).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Baseline {
    Top,
    Middle,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Align {
    Left,
    Right,
}

/// One run of note text, world px.
#[derive(Clone, Copy, Debug)]
pub struct TextRun<'a> {
    pub font: NoteFont,
    pub text: &'a str,
    pub x: f64,
    pub y: f64,
    pub baseline: Baseline,
    pub align: Align,
    pub rgb: [u8; 3],
    pub alpha: f64,
}

/// Draws text runs and fx glyphs.
pub struct TextRaster {
    m: Metrics,
    /// Drawing fonts by (face, weight, pixel height).
    fonts: HashMap<(Face, u32, i32, bool), Font>,
    dib: Option<Dib>,
    /// fx sprites by (kind, text, dpr bits).
    glyphs: HashMap<(u8, String, u64), Image>,
}

impl TextRaster {
    pub fn new() -> Result<TextRaster, String> {
        Ok(TextRaster { m: Metrics::new()?, fonts: HashMap::new(), dib: None, glyphs: HashMap::new() })
    }

    /// Width in world px (the same numbers as `GdiMeasure`).
    pub fn width(&self, font: NoteFont, text: &str) -> f64 {
        self.m.width(font, text)
    }

    /// Draws one run into `c` (greyscale AA, supersampled, premultiplied, `source-over`).
    pub fn draw(&mut self, c: &mut Canvas, run: &TextRun) {
        if run.text.is_empty() || run.alpha <= 0.0 || c.w == 0 || c.h == 0 {
            return;
        }
        let wide: Vec<u16> = run.text.encode_utf16().collect();
        let adv = self.m.advances(run.font, &wide);
        let total = adv.last().copied().unwrap_or(0.0);
        let size = run.font.size();
        let dpr = c.dpr;
        let left = match run.align {
            Align::Left => run.x,
            Align::Right => run.x - total,
        };
        let em_top = match run.baseline {
            Baseline::Top => run.y,
            Baseline::Middle => run.y - size / 2.0,
        };
        let (px, py) = c.to_dev(left, em_top + EM_ASCENT * size);
        // The pen: baseline on a whole device px, x to 1/SS px from the device column `bx`.
        let (bx, by) = (px.floor() as i64, py.round() as i64);
        let k = SS as f64;
        let pen = ((px - bx as f64) * k).round() as i64;
        // Each character at its unhinted (reference) advance, rounded to supersampled px.
        let mut prev = 0i64;
        let dx: Vec<i32> = adv
            .iter()
            .map(|a| {
                let p = ((px - bx as f64) * k + a * dpr * k).round() as i64 - pen;
                let d = p - prev;
                prev = p;
                d as i32
            })
            .collect();
        let em = (size * dpr).max(1.0);
        let b = TextBox::new(em.round() as i32, total * dpr);
        let (ox, oy) = (bx - b.pad_l as i64, by - b.asc as i64);
        if !intersects(c, ox, oy, b.w, b.h) {
            return;
        }
        let height = (em * k).round() as i32;
        let Some(font) = self.font(Face::Ui, run.font.weight(), height, true) else { return };
        let big = TextBox { w: b.w * SS, h: b.h * SS, pad_l: b.pad_l * SS + pen as usize, asc: b.asc * SS };
        if let Some(cov) = self.render(font, &wide, Some(&dx), &big) {
            let cov = box_down(&cov, b.w, b.h, SS);
            composite(c, &Coverage { px: &cov, w: b.w, h: b.h, x: ox, y: oy }, run.rgb, run.alpha);
        }
    }

    /// Draws `text` (an emoji or symbol, face picked per text as for the fx glyphs) at `size` world
    /// px, weight 400, centred horizontally on `cx` with its em box's middle at `cy`. Used for the
    /// note's paw fallback (draw.md NOTE-14.1, toys.md NOTE-15).
    pub fn symbol(&mut self, c: &mut Canvas, text: &str, at: (f64, f64), size: f64, rgb: [u8; 3]) {
        if text.is_empty() || c.w == 0 || c.h == 0 {
            return;
        }
        let wide: Vec<u16> = text.encode_utf16().collect();
        let height = (size * c.dpr).round().max(1.0) as i32;
        let Some(font) = self.font(face_for(text), 400, height, false) else { return };
        let adv = self.m.extent(font, &wide);
        let (px, py) = c.to_dev(at.0, at.1 - size / 2.0 + EM_ASCENT * size);
        let (bx, by) = ((px - adv / 2.0).round() as i64, py.round() as i64);
        let b = TextBox::new(height, adv);
        let (ox, oy) = (bx - b.pad_l as i64, by - b.asc as i64);
        if !intersects(c, ox, oy, b.w, b.h) {
            return;
        }
        if let Some(cov) = self.render(font, &wide, None, &b) {
            composite(c, &Coverage { px: &cov, w: b.w, h: b.h, x: ox, y: oy }, rgb, 1.0);
        }
    }

    /// A pre-rendered glyph sprite for an fx particle at `dpr` (cached), drawn at 1.1x its natural
    /// size so the 0.6 -> 1.1 scale-up stays sharp (FX-1, FX-4). Its centre is the line box centre.
    ///
    /// The sprite has `1.1 * dpr` px per world px of the particle's natural (scale 1) box, so a
    /// particle at scale `s` draws it at `s / (1.1 * dpr)` world px per sprite px, centred on
    /// `(cx, cy)`. The line box (`L = 1.35 size` tall, the text's advance wide) is centred in the
    /// image, the baseline `(L - (A + D)) / 2 + A` below its top (FX-3).
    pub fn glyph(&mut self, kind: FxKind, text: &str, dpr: f64) -> &Image {
        let key = (kind as u8, text.to_string(), dpr.to_bits());
        if !self.glyphs.contains_key(&key) {
            if self.glyphs.len() >= GLYPH_CACHE_MAX {
                self.glyphs.clear();
            }
            let img = self.render_glyph(kind, text, dpr);
            self.glyphs.insert(key.clone(), img);
        }
        &self.glyphs[&key]
    }

    fn render_glyph(&mut self, kind: FxKind, text: &str, dpr: f64) -> Image {
        let (size, weight, rgb) = fx_style(kind);
        let k = GLYPH_SCALE * dpr.max(0.1);
        let height = (size * k).round().max(1.0) as i32;
        let Some(font) = self.font(face_for(text), weight, height, false) else { return Image::default() };
        let wide: Vec<u16> = text.encode_utf16().collect();
        let adv = self.m.extent(font, &wide);
        let line = LINE_HEIGHT * size;
        let (a, d) = (WIN_ASCENT * size, WIN_DESCENT * size);
        let base_from_top = (line - (a + d)) / 2.0 + a;
        let pad = (0.35 * size * k).ceil() as usize + 1;
        let iw = 2 * pad + (adv.ceil() as usize).max(1);
        let ih = 2 * pad + (line * k).ceil() as usize;
        // Line box centred in the image (to within half a device px).
        let left = (iw as f64 - adv) / 2.0;
        let top = (ih as f64 - line * k) / 2.0;
        let pen = (left.round() as usize, (top + base_from_top * k).round() as usize);
        let b = TextBox { w: iw, h: ih, pad_l: pen.0, asc: pen.1 };
        let Some(cov) = self.render(font, &wide, None, &b) else { return Image::default() };
        Image { w: iw, h: ih, px: cov.iter().map(|&v| premul(rgb, v as f64 / 255.0)).collect() }
    }

    /// The drawing font, created on first use.
    fn font(&mut self, face: Face, weight: u32, height: i32, mono: bool) -> Option<HFONT> {
        if let Some(f) = self.fonts.get(&(face, weight, height, mono)) {
            return Some(f.0);
        }
        let f = Font::new(face, weight, height, mono).ok()?;
        let h = f.0;
        self.fonts.insert((face, weight, height, mono), f);
        Some(h)
    }

    /// Grows the scratch DIB to at least `w x h`.
    fn ensure_dib(&mut self, w: usize, h: usize) -> Option<()> {
        let (cw, ch) = self.dib.as_ref().map(|d| (d.w, d.h)).unwrap_or((0, 0));
        if cw >= w && ch >= h {
            return Some(());
        }
        let (nw, nh) = (w.max(cw).max(64), h.max(ch).max(32));
        self.dib = None;
        self.dib = Some(Dib::new(self.m.dc.0, nw, nh)?);
        Some(())
    }

    /// Rasterises `wide` white on black with the pen (baseline, left) at `(b.pad_l, b.asc)` of a
    /// `b.w x b.h` box; returns its coverage (0..255), row-major.
    fn render(&mut self, font: HFONT, wide: &[u16], dx: Option<&[i32]>, b: &TextBox) -> Option<Vec<u8>> {
        if b.w == 0 || b.h == 0 || b.w > 1 << 14 || b.h > 1 << 14 {
            return None;
        }
        self.ensure_dib(b.w, b.h)?;
        let d = self.dib.as_ref()?;
        let dc = self.m.dc.0;
        let stride = d.w;
        // SAFETY: `bits` is the DIB section's `d.w * d.h` pixels, alive while `self.dib` holds it;
        // GDI is flushed before the CPU touches them.
        unsafe {
            let _ = GdiFlush();
            let px = std::slice::from_raw_parts_mut(d.bits, d.w * d.h);
            for row in px.chunks_mut(stride).take(b.h) {
                row[..b.w].fill(0);
            }
            let old_b = SelectObject(dc, d.bmp.into());
            let old_f = SelectObject(dc, font.into());
            SetBkMode(dc, TRANSPARENT);
            SetTextColor(dc, COLORREF(0x00FF_FFFF));
            SetTextAlign(dc, TA_BASELINE);
            let _ = ExtTextOutW(
                dc,
                b.pad_l as i32,
                b.asc as i32,
                ETO_OPTIONS(0),
                None,
                PCWSTR(wide.as_ptr()),
                wide.len() as u32,
                dx.map(|v| v.as_ptr()),
            );
            let _ = GdiFlush();
            SelectObject(dc, old_f);
            SelectObject(dc, old_b);
        }
        // SAFETY: as above; GDI is done with the bitmap (flushed and deselected).
        let px = unsafe { std::slice::from_raw_parts(d.bits as *const u32, d.w * d.h) };
        let mut out = vec![0u8; b.w * b.h];
        for (src, dst) in px.chunks(stride).zip(out.chunks_mut(b.w)).take(b.h) {
            for (s, o) in src[..b.w].iter().zip(dst.iter_mut()) {
                *o = (s & 0xFF).max((s >> 8) & 0xFF).max((s >> 16) & 0xFF) as u8;
            }
        }
        Some(out)
    }
}

/// The fx classes (FX-1): size px, weight, colour.
fn fx_style(kind: FxKind) -> (f64, u32, [u8; 3]) {
    match kind {
        FxKind::Heart => (20.0, 400, [0xff, 0x6f, 0x8f]),
        FxKind::Zz => (18.0, 700, [0x7d, 0x86, 0xc8]),
    }
}

/// `source-over` of one premultiplied pixel onto another (draw.md DRAW-5), 8-bit.
#[inline]
pub fn blend_over(dst: u32, src: u32) -> u32 {
    let sa = src >> 24;
    if sa == 255 {
        return src;
    }
    if src == 0 {
        return dst;
    }
    let inv = 255 - sa;
    let ch = |sh: u32| -> u32 {
        let s = (src >> sh) & 0xFF;
        let d = (dst >> sh) & 0xFF;
        (s + (d * inv + 127) / 255).min(255) << sh
    };
    ch(24) | ch(16) | ch(8) | ch(0)
}

/// Averages each `k x k` block of a `(w k) x (h k)` coverage box into a `w x h` one.
fn box_down(src: &[u8], w: usize, h: usize, k: usize) -> Vec<u8> {
    let sw = w * k;
    let mut acc = vec![0u32; w * h];
    for (sy, row) in src.chunks(sw).enumerate().take(h * k) {
        let out = &mut acc[(sy / k) * w..(sy / k + 1) * w];
        for (o, block) in out.iter_mut().zip(row.chunks(k)) {
            *o += block.iter().map(|&v| v as u32).sum::<u32>();
        }
    }
    let n = (k * k) as u32;
    acc.iter().map(|&v| ((v + n / 2) / n) as u8).collect()
}

/// A rendered coverage box placed at device `(x, y)` of a canvas.
struct Coverage<'a> {
    px: &'a [u8],
    w: usize,
    h: usize,
    x: i64,
    y: i64,
}

/// Colour x coverage x alpha, `source-over` onto the canvas.
fn composite(c: &mut Canvas, cov: &Coverage, rgb: [u8; 3], alpha: f64) {
    for (j, row) in cov.px.chunks(cov.w).enumerate().take(cov.h) {
        let y = cov.y + j as i64;
        if y < 0 || y >= c.h as i64 {
            continue;
        }
        for (i, &v) in row.iter().enumerate() {
            let x = cov.x + i as i64;
            if v == 0 || x < 0 || x >= c.w as i64 {
                continue;
            }
            let k = y as usize * c.w + x as usize;
            c.px[k] = blend_over(c.px[k], premul(rgb, v as f64 / 255.0 * alpha));
        }
    }
}

fn intersects(c: &Canvas, x: i64, y: i64, w: usize, h: usize) -> bool {
    x < c.w as i64 && y < c.h as i64 && x + w as i64 > 0 && y + h as i64 > 0
}

/// The raster box round a run: pen at `(pad_l, asc)`, room for the ascent, descent and overhangs
/// (generous: GDI font linking can bring taller fallback faces).
struct TextBox {
    w: usize,
    h: usize,
    pad_l: usize,
    asc: usize,
}

impl TextBox {
    fn new(em: i32, advance: f64) -> TextBox {
        let em = em as f64;
        let pad_l = (0.5 * em).ceil() as usize + 1;
        let asc = (1.35 * em).ceil() as usize + 1;
        let desc = (0.6 * em).ceil() as usize + 1;
        TextBox { w: 2 * pad_l + advance.max(0.0).ceil() as usize, h: asc + desc, pad_l, asc }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
enum Face {
    Ui,
    Symbol,
    Emoji,
}

/// GDI has no fallback chain to the page's colour emoji font: pick the face per text (FX-1, Q6).
fn face_for(text: &str) -> Face {
    if text.chars().any(|ch| ch as u32 >= 0x1F000) {
        Face::Emoji
    } else if text.chars().any(|ch| (0x2190..=0x2BFF).contains(&(ch as u32))) {
        Face::Symbol
    } else {
        Face::Ui
    }
}

/// GDI keeps Segoe UI Semibold as its own family (weight 600); 400 and 700 are in "Segoe UI".
fn face_name(face: Face, weight: u32) -> PCWSTR {
    match face {
        Face::Ui if weight == 600 => w!("Segoe UI Semibold"),
        Face::Ui => w!("Segoe UI"),
        Face::Symbol => w!("Segoe UI Symbol"),
        Face::Emoji => w!("Segoe UI Emoji"),
    }
}

/// An owned GDI font.
struct Font(HFONT);

impl Font {
    /// `height` = the em in px (`lfHeight = -height`); greyscale antialiased, or bi-level when
    /// `mono` (for supersampled runs: GDI's greyscale levels carry a contrast boost, no level
    /// between 0 and 7/16, which drew the stems heavier once filtered down).
    fn new(face: Face, weight: u32, height: i32, mono: bool) -> Result<Font, String> {
        // SAFETY: plain GDI object creation; the face name is a static wide string.
        let f = unsafe {
            CreateFontW(
                -height.max(1),
                0,
                0,
                0,
                weight as i32,
                0,
                0,
                0,
                DEFAULT_CHARSET,
                OUT_TT_PRECIS,
                CLIP_DEFAULT_PRECIS,
                if mono { NONANTIALIASED_QUALITY } else { ANTIALIASED_QUALITY },
                0,
                face_name(face, weight),
            )
        };
        if f.is_invalid() {
            Err(format!("CreateFontW failed ({face:?} {weight} {height} px, mono {mono})"))
        } else {
            Ok(Font(f))
        }
    }
}

impl Drop for Font {
    fn drop(&mut self) {
        // SAFETY: owned font, never selected into a DC past a call.
        unsafe {
            let _ = DeleteObject(self.0.into());
        }
    }
}

/// An owned memory DC.
struct Dc(HDC);

impl Drop for Dc {
    fn drop(&mut self) {
        // SAFETY: owned memory DC.
        unsafe {
            let _ = DeleteDC(self.0);
        }
    }
}

/// The scratch 32-bit top-down DIB section text is drawn into.
struct Dib {
    bmp: HBITMAP,
    bits: *mut u32,
    w: usize,
    h: usize,
}

impl Dib {
    fn new(dc: HDC, w: usize, h: usize) -> Option<Dib> {
        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w as i32,
                biHeight: -(h as i32),
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits = std::ptr::null_mut();
        // SAFETY: valid header; GDI allocates the pixels and returns them in `bits`.
        let bmp = unsafe { CreateDIBSection(Some(dc), &bmi, DIB_RGB_COLORS, &mut bits, None, 0) }.ok()?;
        if bits.is_null() {
            // SAFETY: just created, owned.
            unsafe {
                let _ = DeleteObject(bmp.into());
            }
            return None;
        }
        Some(Dib { bmp, bits: bits as *mut u32, w, h })
    }
}

impl Drop for Dib {
    fn drop(&mut self) {
        // SAFETY: owned bitmap, deselected after every use.
        unsafe {
            let _ = DeleteObject(self.bmp.into());
        }
    }
}

/// The note fonts at the reference size, on their own DC: the one width measure both
/// `GdiMeasure` and `TextRaster` use.
struct Metrics {
    // Field order: fonts are deleted before the DC.
    fonts: Vec<(Font, f64)>,
    dc: Dc,
}

const NOTE_FONTS: [NoteFont; 5] = [NoteFont::Head, NoteFont::Small, NoteFont::Title, NoteFont::Body, NoteFont::Close];

fn note_index(f: NoteFont) -> usize {
    match f {
        NoteFont::Head => 0,
        NoteFont::Small => 1,
        NoteFont::Title => 2,
        NoteFont::Body => 3,
        NoteFont::Close => 4,
    }
}

impl Metrics {
    fn new() -> Result<Metrics, String> {
        // SAFETY: a memory DC compatible with the screen.
        let hdc = unsafe { CreateCompatibleDC(None) };
        if hdc.is_invalid() {
            return Err("CreateCompatibleDC failed".into());
        }
        let dc = Dc(hdc);
        let mut fonts = Vec::with_capacity(NOTE_FONTS.len());
        for f in NOTE_FONTS {
            let px = (f.size() * REF_SCALE).round().max(1.0);
            // world px per reference px
            fonts.push((Font::new(Face::Ui, f.weight(), px as i32, false)?, f.size() / px));
        }
        Ok(Metrics { fonts, dc })
    }

    /// Advance of the whole of `wide` with `font` selected, device px.
    fn extent(&self, font: HFONT, wide: &[u16]) -> f64 {
        if wide.is_empty() {
            return 0.0;
        }
        let mut sz = SIZE::default();
        // SAFETY: our DC and a live font; the old font is restored.
        unsafe {
            let old = SelectObject(self.dc.0, font.into());
            let _ = GetTextExtentPoint32W(self.dc.0, wide, &mut sz);
            SelectObject(self.dc.0, old);
        }
        sz.cx as f64
    }

    /// Cumulative advance after each UTF-16 unit of `wide`, world px (unhinted: reference size).
    fn advances(&self, font: NoteFont, wide: &[u16]) -> Vec<f64> {
        if wide.is_empty() {
            return Vec::new();
        }
        let (f, k) = &self.fonts[note_index(font)];
        let mut dx = vec![0i32; wide.len()];
        let mut sz = SIZE::default();
        // SAFETY: our DC, a live font, `dx` holds one entry per unit; the old font is restored.
        let ok = unsafe {
            let old = SelectObject(self.dc.0, f.0.into());
            let ok = GetTextExtentExPointW(
                self.dc.0,
                PCWSTR(wide.as_ptr()),
                wide.len() as i32,
                0,
                None,
                Some(dx.as_mut_ptr()),
                &mut sz,
            )
            .as_bool();
            SelectObject(self.dc.0, old);
            ok
        };
        if !ok {
            return vec![0.0; wide.len()];
        }
        dx.iter().map(|&v| v as f64 * k).collect()
    }

    fn width(&self, font: NoteFont, text: &str) -> f64 {
        let wide: Vec<u16> = text.encode_utf16().collect();
        self.advances(font, &wide).last().copied().unwrap_or(0.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ink(px: &[u32], w: usize) -> Option<(usize, usize, usize, usize)> {
        let mut r: Option<(usize, usize, usize, usize)> = None;
        for (k, &p) in px.iter().enumerate() {
            if p >> 24 > 0 {
                let (x, y) = (k % w, k / w);
                r = Some(match r {
                    None => (x, y, x, y),
                    Some((a, b, c, d)) => (a.min(x), b.min(y), c.max(x), d.max(y)),
                });
            }
        }
        r
    }

    #[test]
    fn widths_match_and_order() {
        let m = GdiMeasure::new().unwrap();
        let t = TextRaster::new().unwrap();
        for f in NOTE_FONTS {
            for s in ["Thông báo", "· 09:41", "×", "+2 tin nữa", ""] {
                assert_eq!(m.width(f, s), t.width(f, s), "{f:?} {s}");
            }
        }
        assert_eq!(m.width(NoteFont::Body, ""), 0.0);
        let regular = m.width(NoteFont::Small, "Thông báo mới");
        let semibold = m.width(NoteFont::Head, "Thông báo mới");
        assert!(semibold > regular, "{semibold} > {regular}");
        // Plausible Segoe UI widths: about half an em per char.
        assert!(regular > 50.0 && regular < 90.0, "{regular}");
        // Additive: the width of a string is the sum of its halves (no kerning under GDI).
        let ab = m.width(NoteFont::Title, "Hello world");
        let a = m.width(NoteFont::Title, "Hello ");
        let b = m.width(NoteFont::Title, "world");
        assert!((ab - a - b).abs() < 0.2, "{ab} {a} {b}");
    }

    #[test]
    fn run_draws_inside_its_em_box() {
        let mut t = TextRaster::new().unwrap();
        let (w, h) = (200usize, 60usize);
        let mut px = vec![0u32; w * h];
        let mut c = Canvas { px: &mut px, w, h, org: (0.0, 0.0), dpr: 1.0 };
        let run = TextRun {
            font: NoteFont::Body,
            text: "Hello",
            x: 10.0,
            y: 20.0,
            baseline: Baseline::Top,
            align: Align::Left,
            rgb: [0x6b, 0x50, 0x40],
            alpha: 1.0,
        };
        t.draw(&mut c, &run);
        let (x0, y0, x1, y1) = ink(&px, w).expect("ink");
        assert!((9..=12).contains(&x0), "{x0}");
        let wd = t.width(NoteFont::Body, "Hello");
        assert!((x1 as f64) <= 10.0 + wd + 1.0, "{x1} {wd}");
        // Cap height of 'H' starts a little below the em top; the baseline is 0.811 em below it.
        assert!((20..=24).contains(&y0), "{y0}");
        assert!((y1 as f64) <= 20.0 + EM_ASCENT * 13.0 + 1.0, "{y1}");
        // Straight colour comes back out of the premultiplied pixels.
        let full = px.iter().copied().find(|p| p >> 24 == 255).expect("solid ink");
        assert_eq!(full & 0xFF_FFFF, 0x6b5040);
    }

    /// Ink per device column of `text` drawn alone at x = 10, DPR 1.25.
    fn columns(t: &mut TextRaster, font: NoteFont, text: &str) -> Vec<u32> {
        let (w, h) = (160usize, 40usize);
        let mut px = vec![0u32; w * h];
        let mut c = Canvas { px: &mut px, w, h, org: (0.0, 0.0), dpr: 1.25 };
        let run = TextRun { font, text, x: 10.0, y: 5.0, baseline: Baseline::Top, align: Align::Left, rgb: [0, 0, 0], alpha: 1.0 };
        t.draw(&mut c, &run);
        (0..w).map(|x| (0..h).map(|y| px[y * w + x] >> 24).max().unwrap_or(0)).collect()
    }

    #[test]
    fn time_digits_keep_their_gaps() {
        // "22:23" at 11.5 px x 1.25: hinted 14 px glyphs at unhinted advances ran together.
        let mut t = TextRaster::new().unwrap();
        let col = columns(&mut t, NoteFont::Small, "22:23");
        // Separate inked runs (a column under 40 % coverage splits them): 2, 2, :, 2, 3.
        let mut runs = 0;
        let mut inside = false;
        for &v in &col {
            if v >= 100 && !inside {
                runs += 1;
            }
            inside = v >= 100;
        }
        assert_eq!(runs, 5, "{col:?}");
        // The ink spans the layout width (no glyph sticks out past its advance).
        let wd = t.width(NoteFont::Small, "22:23") * 1.25;
        let last = col.iter().rposition(|&v| v > 0).unwrap() as f64;
        let first = col.iter().position(|&v| v > 0).unwrap() as f64;
        assert!(first >= 12.0 && last <= 12.5 + wd, "{first} {last} {wd}");
        // Each glyph drawn alone sits where the run puts it (advances, not hinted widths).
        let adv = t.m.advances(NoteFont::Small, &"22:23".encode_utf16().collect::<Vec<_>>());
        let three = columns(&mut t, NoteFont::Small, "3");
        let end = |c: &[u32]| c.iter().rposition(|&v| v > 0).unwrap() as f64;
        let want = end(&three) + adv[3] * 1.25;
        assert!((end(&col) - want).abs() <= 1.0, "{} {want}", end(&col));
    }

    #[test]
    fn edge_coverage_is_linear() {
        // GDI's own greyscale levels skip 1/16..6/16 (a contrast boost that thickened the stems);
        // the supersampled bi-level render keeps faint edge pixels faint.
        let mut t = TextRaster::new().unwrap();
        let (w, h) = (200usize, 40usize);
        let mut px = vec![0u32; w * h];
        let mut c = Canvas { px: &mut px, w, h, org: (0.0, 0.0), dpr: 1.25 };
        let text = "Hello world";
        let run = TextRun { font: NoteFont::Body, text, x: 2.0, y: 5.0, baseline: Baseline::Top, align: Align::Left, rgb: [0, 0, 0], alpha: 1.0 };
        t.draw(&mut c, &run);
        let faint = px.iter().filter(|&&p| (1..96).contains(&(p >> 24))).count();
        let ink: f64 = px.iter().map(|&p| (p >> 24) as f64 / 255.0).sum();
        assert!(faint > 20, "{faint}");
        // Segoe UI's own ink area for the run (FreeType, 4x and box-filtered: 0.088 em^2 per char);
        // GDI's boosted greyscale came to about 0.095.
        let per_char = ink / text.len() as f64 / (13.0 * 1.25f64).powi(2);
        assert!(per_char > 0.075 && per_char < 0.092, "{per_char}");
    }

    #[test]
    fn right_align_and_middle() {
        let mut t = TextRaster::new().unwrap();
        let (w, h) = (120usize, 40usize);
        let mut px = vec![0u32; w * h];
        let mut c = Canvas { px: &mut px, w, h, org: (0.0, 0.0), dpr: 1.5 };
        let run = TextRun {
            font: NoteFont::Close,
            text: "×",
            x: 60.0,
            y: 12.0,
            baseline: Baseline::Middle,
            align: Align::Right,
            rgb: [0xb8, 0x9a, 0x86],
            alpha: 0.5,
        };
        t.draw(&mut c, &run);
        let (_, y0, x1, y1) = ink(&px, w).expect("ink");
        assert!(x1 as f64 <= 60.0 * 1.5 + 1.0, "{x1}");
        let mid = (y0 + y1) as f64 / 2.0 / 1.5;
        assert!((mid - 12.0).abs() < 3.0, "{mid}");
        assert!(px.iter().all(|p| p >> 24 <= 128));
    }

    #[test]
    fn glyphs_are_cached_and_coloured() {
        let mut t = TextRaster::new().unwrap();
        let (w, h) = {
            let g = t.glyph(FxKind::Heart, "♥", 1.0);
            assert!(g.w > 10 && g.h >= 30, "{} {}", g.w, g.h);
            let p = g.px.iter().copied().max_by_key(|p| p >> 24).unwrap();
            assert!(p >> 24 > 200);
            assert!((p >> 16) & 0xFF > p & 0xFF, "pink: {p:08x}");
            (g.w, g.h)
        };
        assert_eq!(t.glyphs.len(), 1);
        let g = t.glyph(FxKind::Heart, "♥", 1.0);
        assert_eq!((g.w, g.h), (w, h));
        assert_eq!(t.glyphs.len(), 1);
        let z = t.glyph(FxKind::Zz, "z", 1.5);
        assert!(z.px.iter().any(|p| p >> 24 > 0));
        let e = t.glyph(FxKind::Heart, "👋", 1.25);
        assert!(e.px.iter().any(|p| p >> 24 > 0));
        assert_eq!(face_for("🐾"), Face::Emoji);
        assert_eq!(face_for("✦"), Face::Symbol);
        assert_eq!(face_for("z"), Face::Ui);
    }

    #[test]
    fn blend_over_is_source_over() {
        assert_eq!(blend_over(0xFF00_00FF, 0xFFFF_0000), 0xFFFF_0000);
        assert_eq!(blend_over(0xFF00_00FF, 0), 0xFF00_00FF);
        let half = blend_over(0xFF00_00FF, 0x8080_0000);
        assert_eq!(half >> 24, 255);
        assert!(((half >> 16) & 0xFF) == 0x80 && (half & 0xFF) == 0x7F);
    }
}
