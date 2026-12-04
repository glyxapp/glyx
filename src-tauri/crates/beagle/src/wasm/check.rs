//! What a WASM brain's replies may hold: the host decodes a `Scene` or an `Out` from the module and
//! checks it here before the renderer and the window layer see it, so a module cannot make them
//! allocate without bound, size a window past the screen, or post a menu of a million items. A
//! reply over a limit is a bad reply: the brain faults ([`super::WasmBrain`]).
//!
//! The limits sit far above what the real brain sends (the parity sessions run every one of their
//! scenes through them): a pup layer spans a few hundred world px (taller while it is carried, its
//! shadow left on the floor), a toy in the air as tall as the screen above its shadow, a note is
//! 270 px wide with a few lines of at most 400 chars, a menu has 10 entries.

use super::super::events::Out;
use super::super::scene::{Circle, Ellipse, FrameDraw, NoteDraw, PupLayer, Rect, Rgba, Scene, Screen, Seg, ToyDraw};

/// A reply longer than this is refused before it is decoded (a scene is well under 1 KB).
pub const MAX_REPLY: usize = 64 << 10;
/// Any coordinate, world px: far off any screen, and small enough for device px in an `i32`.
const COORD_MAX: f64 = 1.0e6;
/// The most one layer may span, world px: this wide, and this plus the screen's height tall (a
/// layer's window is at most that, times the DPI scale).
const SPAN_MAX: f64 = 1024.0;
/// The most a hit rectangle or circle may cover, world px (it takes the clicks there).
const HIT_MAX: f64 = 512.0;
/// The most entries of one list: puffs, speed lines, fx, sounds.
const LIST_MAX: usize = 64;
const TOYS_MAX: usize = 8;
/// Note title or body lines; menu entries.
const LINES_MAX: usize = 32;
/// Bytes of one note string (the brain cuts a note's text at 400 chars).
const TEXT_MAX: usize = 2048;

fn bad(what: impl std::fmt::Display) -> String {
    format!("bad reply: {what}")
}

fn num(what: &str, v: f64, max: f64) -> Result<(), String> {
    if v.is_finite() && v.abs() <= max {
        Ok(())
    } else {
        Err(bad(format_args!("{what} = {v}")))
    }
}

fn count(what: &str, n: usize, max: usize) -> Result<(), String> {
    if n <= max {
        Ok(())
    } else {
        Err(bad(format_args!("{n} {what} (at most {max})")))
    }
}

fn text(what: &str, s: &str) -> Result<(), String> {
    if s.len() <= TEXT_MAX {
        Ok(())
    } else {
        Err(bad(format_args!("{what} of {} bytes (at most {TEXT_MAX})", s.len())))
    }
}

fn color(c: &Rgba) -> Result<(), String> {
    num("alpha", c.a, 1.0e3)
}

/// The world-px box a layer covers, checked against [`SPAN_MAX`] once it is complete; `.1` is
/// the screen's height.
struct Span(Option<Rect>, f64);

impl Span {
    fn add(&mut self, what: &str, x: f64, y: f64, rx: f64, ry: f64) -> Result<(), String> {
        num(what, x, COORD_MAX)?;
        num(what, y, COORD_MAX)?;
        num(what, rx, SPAN_MAX)?;
        num(what, ry, SPAN_MAX)?;
        let r = Rect { x: x - rx.abs(), y: y - ry.abs(), w: 2.0 * rx.abs(), h: 2.0 * ry.abs() };
        self.0 = Some(self.0.map_or(r, |b| b.union(r)));
        Ok(())
    }

    fn circle(&mut self, what: &str, c: &Circle) -> Result<(), String> {
        color(&c.color)?;
        self.add(what, c.x, c.y, c.r, c.r)
    }

    fn ellipse(&mut self, what: &str, e: &Ellipse) -> Result<(), String> {
        color(&e.color)?;
        self.add(what, e.x, e.y, e.rx, e.ry)
    }

    fn seg(&mut self, s: &Seg) -> Result<(), String> {
        color(&s.color)?;
        num("line width", s.width, HIT_MAX)?;
        self.add("line", s.x0, s.y0, s.width, s.width)?;
        self.add("line", s.x1, s.y1, s.width, s.width)
    }

    fn rect(&mut self, what: &str, r: &Rect, max: f64) -> Result<(), String> {
        num(what, r.w, max)?;
        num(what, r.h, max)?;
        self.add(what, r.x + r.w / 2.0, r.y + r.h / 2.0, r.w / 2.0, r.h / 2.0)
    }

    fn done(self, layer: &str) -> Result<(), String> {
        match self.0 {
            Some(b) if b.w > SPAN_MAX || b.h > SPAN_MAX + self.1 => Err(bad(format_args!("the {layer} spans {:.0} x {:.0} px", b.w, b.h))),
            _ => Ok(()),
        }
    }
}

fn frame(f: &FrameDraw) -> Result<(), String> {
    num("face", f.face, 1.0e3)?;
    if let Some(t) = f.tail {
        num("tail angle", t, 1.0e6)?;
    }
    if let Some((dx, dy)) = f.blink {
        num("blink", dx, SPAN_MAX)?;
        num("blink", dy, SPAN_MAX)?;
    }
    Ok(())
}

fn pup(l: &PupLayer, tall: f64) -> Result<(), String> {
    count("puffs", l.puffs.len(), LIST_MAX)?;
    count("speed lines", l.lines.len(), LIST_MAX)?;
    let mut span = Span(None, tall);
    span.ellipse("shadow", &l.shadow)?;
    for q in &l.puffs {
        span.circle("puff", q)?;
    }
    for s in &l.lines {
        span.seg(s)?;
    }
    if let Some(p) = &l.pose {
        let xf = &p.xf;
        // The frame's own size comes from the meta; the transform may not blow it up.
        num("pose scale", xf.scale, 1.0)?;
        num("pose sx", xf.sx, 4.0)?;
        num("pose sy", xf.sy, 4.0)?;
        num("pose lean", xf.lean, 1.0e6)?;
        num("pose pivot", xf.pv, SPAN_MAX)?;
        num("pose hop", xf.hop_y, SPAN_MAX)?;
        span.add("pose", xf.x, xf.y, 0.0, 0.0)?;
        frame(&p.new)?;
        if let Some((old, k)) = &p.old {
            frame(old)?;
            num("dissolve", *k, 1.0e3)?;
        }
    }
    if let Some(h) = &l.hit {
        span.rect("hit rect", h, HIT_MAX)?;
    }
    span.done("pup")
}

fn toy(t: &ToyDraw, tall: f64) -> Result<(), String> {
    num("toy rotation", t.rot, 1.0e6)?;
    let mut span = Span(None, tall);
    span.add("toy", t.cx, t.cy, t.w / 2.0, t.h / 2.0)?;
    if let Some(e) = &t.shadow {
        span.ellipse("toy shadow", e)?;
    }
    if let Some(h) = &t.hit {
        num("toy hit", h.r, HIT_MAX / 2.0)?;
        span.circle("toy hit", h)?;
    }
    span.done("toy")
}

fn note(n: &NoteDraw) -> Result<(), String> {
    count("note title lines", n.title.len(), LINES_MAX)?;
    count("note body lines", n.body.len(), LINES_MAX)?;
    num("note pop", n.pop, 1.0e3)?;
    let mut span = Span(None, 0.0);
    span.rect("note", &Rect { x: n.x, y: n.y, w: n.w, h: n.h }, SPAN_MAX)?;
    span.add("note tail", n.tx, n.ty, 0.0, 0.0)?;
    span.done("note")?;
    for (what, s) in [("note app", n.icon_app.as_deref().unwrap_or("")), ("note head", &n.head), ("note time", &n.time)] {
        text(what, s)?;
    }
    n.title.iter().chain(&n.body).try_for_each(|s| text("note line", s))
}

/// A decoded scene within the limits, or why not; `screen` is the host's own.
pub fn scene(s: &Scene, screen: Screen) -> Result<(), String> {
    num("screen width", s.screen.w, 1.0e5)?;
    num("screen height", s.screen.h, 1.0e5)?;
    num("floor", s.screen.floor_y, 1.0e5)?;
    let tall = screen.h.clamp(0.0, 1.0e5);
    pup(&s.pup, tall)?;
    count("toys", s.toys.len(), TOYS_MAX)?;
    s.toys.iter().try_for_each(|t| toy(t, tall))?;
    if let Some(n) = &s.note {
        note(n)?;
    }
    count("fx", s.fx.len(), LIST_MAX)?;
    let mut span = Span(None, tall);
    for f in &s.fx {
        num("fx scale", f.scale, 8.0)?;
        num("fx alpha", f.alpha, 1.0e3)?;
        span.add("fx", f.cx, f.cy, 0.0, 0.0)?;
    }
    span.done("fx")
}

/// Decoded side effects within the limits, or why not.
pub fn out(o: &Out) -> Result<(), String> {
    count("sounds", o.sounds.len(), LIST_MAX)?;
    for s in &o.sounds {
        num("sound vol", s.vol, 1.0e6)?;
        num("sound rate", s.rate, 1.0e6)?;
        num("sound delay", s.at, 1.0e6)?;
    }
    if let Some(m) = &o.menu {
        count("menu entries", m.items.len(), LINES_MAX)?;
        num("menu x", m.x, COORD_MAX)?;
        num("menu y", m.y, COORD_MAX)?;
    }
    Ok(())
}
