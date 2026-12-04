//! The pet's state on its thread and one tick (interact.md ORD-1..4, WIN-1/4, CUR-5..9; draw.md
//! DRAW-33/34, LOOP-1; clips.md CLIPS-10, O-4/O-5): input -> brain -> layers -> layered windows.
//! Nothing here dispatches messages except the window calls of `Surface` (sent messages only, to
//! procs that never need this state); the menu, capture and close are left to the caller through
//! [`After`], run once the borrow is dropped. Owner: task WINDOW.

use std::sync::atomic::{AtomicIsize, Ordering};
use std::sync::mpsc::Receiver;
use std::sync::Arc;
use std::time::Instant;

use super::super::brain::BrainApi;
use super::super::events::{Command, CursorShape, Input, MenuId, MenuReq};
use super::super::render::canvas::DevRect;
use super::super::render::{Layer, Renderer};
use super::super::scene::{Scene, ToyKind};
use super::desktop::{self, Monitor};
use super::dump::Dumper;
use super::pacer::Pacer;
use super::surface::Surface;

/// Surfaces (DRAW-33 across windows), bottom -> top: pup, the toys in the scene's order (TOY-1:
/// ball under letter unless the ball came later, see [`stack_order`]), note, fx.
const LAYERS: usize = 5;
const PUP: usize = 0;
const BALL: usize = 1;
const LETTER: usize = 2;
const NOTE: usize = 3;
const FX: usize = 4;

/// Ticks between two cursor polls when nothing needs a fresh cursor (CUR-7: 10 Hz at 60 Hz).
const SLOW_POLL: u64 = 6;
/// The stats line period (`Config::stats`).
const STATS_MS: f64 = 10_000.0;
const NAMES: [&str; LAYERS] = ["pup", "ball", "letter", "note", "fx"];

/// Counters for the periodic stats line.
#[derive(Default)]
struct Stats {
    on: bool,
    since: f64,
    ticks: u64,
    /// Surface presents (redraws) per layer.
    presented: [u64; LAYERS],
    brain_ms: f64,
    render_ms: f64,
}

/// What the caller does after the borrow is dropped.
#[derive(Debug, Default)]
pub struct After {
    pub close: bool,
    /// Show the right-click menu (MENU-2) and feed the pick back.
    pub menu: Option<MenuReq>,
    /// No press: let go of the mouse capture if a surface still holds it.
    pub release: bool,
    /// Cursor shape (CUR-9), and whether the surfaces take input now (set it only then).
    pub cursor: CursorShape,
    pub input: bool,
}

/// One layer's window, made the first time the layer shows.
#[derive(Default)]
struct Slot {
    surface: Option<Surface>,
    /// The signature and device rect last pushed; None: redraw on the next show.
    drawn: Option<(Option<u64>, DevRect)>,
}

impl Slot {
    fn hide(&mut self) {
        if let Some(s) = self.surface.as_mut() {
            s.hide();
        }
        self.drawn = None;
    }
}

pub struct Pet {
    brain: Box<dyn BrainApi>,
    renderer: Renderer,
    mon: Monitor,
    slots: [Slot; LAYERS],
    rx: Receiver<Command>,
    pacer: Pacer,
    /// The thread's message window for `Handle::wake`; 0 once closed.
    published: Arc<AtomicIsize>,
    hide_fullscreen: bool,
    /// `Handle::hide`.
    hidden: bool,
    fullscreen: bool,
    /// Hidden or full screen: no ticks, no surfaces.
    paused: bool,
    clock: Instant,
    last_ms: f64,
    /// The latest captured move of this tick (WIN-4), world px.
    moved: Option<(f64, f64)>,
    /// Ticks run, for the slow cursor poll.
    ticks: u64,
    stats: Stats,
    /// `Config::dump` (test hook).
    dump: Option<Dumper>,
    /// The right-click menu is up: no restacking (the surfaces would go over it, DRAW-34).
    menu_open: bool,
    /// The ball's surface is stacked over the letter's (TOY-1).
    ball_over: bool,
}

impl Pet {
    pub fn new(
        brain: Box<dyn BrainApi>,
        renderer: Renderer,
        mon: Monitor,
        rx: Receiver<Command>,
        pacer: Pacer,
        published: Arc<AtomicIsize>,
        hide_fullscreen: bool,
    ) -> Pet {
        Pet {
            brain,
            renderer,
            mon,
            slots: Default::default(),
            rx,
            pacer,
            published,
            hide_fullscreen,
            hidden: false,
            fullscreen: false,
            paused: false,
            clock: Instant::now(),
            last_ms: 0.0,
            moved: None,
            ticks: 0,
            stats: Stats::default(),
            dump: None,
            menu_open: false,
            ball_over: false,
        }
    }

    /// The right-click menu opens or closes. While it is up, nothing is raised over it (the page's
    /// menu is a DOM layer above the canvas); once it closes, the z-order is re-applied.
    pub fn set_menu_open(&mut self, on: bool) {
        self.menu_open = on;
        if !on && !self.paused {
            self.restack();
        }
    }

    /// Write PNG dumps of the surfaces to `dir` (`Config::dump`).
    pub fn set_dump(&mut self, dir: Option<std::path::PathBuf>) {
        self.dump = dir.map(Dumper::new);
    }

    /// Log a stats line every 10 s (`Config::stats`).
    pub fn log_stats(&mut self, on: bool) {
        self.stats.on = on;
    }

    /// Monotonic ms since the brain was made (its `now`).
    fn now(&self) -> f64 {
        self.clock.elapsed().as_secs_f64() * 1000.0
    }

    /// Closing: `Handle::running` turns false and `wake` stops posting.
    pub fn unpublish(&self) {
        self.published.store(0, Ordering::Release);
    }

    /// One animation tick (LOOP-1, ORD-1..4).
    pub fn tick(&mut self) -> After {
        if self.paused {
            return After::default();
        }
        let now = self.now();
        let dt = ((now - self.last_ms) / 1000.0).max(0.0);
        self.last_ms = now;
        // ORD-1: one coalesced captured move (WIN-4).
        if let Some((x, y)) = self.moved.take() {
            if self.brain.pressing() {
                self.brain.input(Input::Move { x, y }, now);
            }
        }
        // ORD-2: the cursor (CUR-5), every tick while a look, follow-all, a press (the CUR-6
        // watchdog), the hit or a CUR-2 zone round the last sample needs it, else at 10 Hz (CUR-7).
        self.ticks += 1;
        if self.brain.wants_cursor() || self.brain.hit_on() || self.ticks.is_multiple_of(SLOW_POLL) {
            if let Some((x, y)) = desktop::cursor(&self.mon) {
                self.brain.input(Input::Cursor { x, y, down: desktop::primary_down() }, now);
            }
        }
        // ORD-3.
        self.brain.tick(dt, now);
        let out = self.brain.take_out();
        for s in &out.sounds {
            log::debug!(target: "beagle::sound", "{} vol {:.2} rate {:.2} at +{:.2} s", s.name, s.vol, s.rate, s.at);
        }
        if out.quit {
            return After { close: true, ..After::default() };
        }
        // ORD-4. The scene is the brain's work (and a sandboxed brain's copy out): it counts as brain.
        let scene = self.brain.scene();
        let t0 = self.now();
        self.render(&scene);
        if self.stats.on {
            self.count(now, t0);
        }
        let input = self.brain.hit_on() || self.brain.pressing();
        for s in self.slots.iter_mut().filter_map(|s| s.surface.as_mut()) {
            s.set_click_through(!input);
        }
        After { close: false, menu: out.menu, release: !self.brain.pressing(), cursor: self.brain.cursor(), input }
    }

    /// Adds this tick to the stats (brain from `now` to `t0`, render from `t0`) and logs them every 10 s.
    fn count(&mut self, now: f64, t0: f64) {
        let end = self.now();
        let s = &mut self.stats;
        s.ticks += 1;
        s.brain_ms += t0 - now;
        s.render_ms += end - t0;
        if s.since == 0.0 {
            s.since = now;
        } else if end - s.since >= STATS_MS {
            let n = s.ticks.max(1) as f64;
            let frames: Vec<String> = NAMES.iter().zip(s.presented).map(|(k, v)| format!("{k} {v}")).collect();
            log::info!(
                "beagle: stats {:.1} s: {} ticks ({:.1}/s), presented [{}], avg brain {:.3} ms + render {:.3} ms per tick",
                (end - s.since) / 1000.0,
                s.ticks,
                n * 1000.0 / (end - s.since),
                frames.join(", "),
                s.brain_ms / n,
                s.render_ms / n
            );
            *s = Stats { on: true, since: end, ..Stats::default() };
        }
    }

    /// Draws each layer on its surface when its picture changed, else moves it (SIG-1, DRAW-34).
    fn render(&mut self, scene: &Scene) {
        let toy = |k: ToyKind| scene.toys.iter().rev().find(|t| t.kind == k).map(Layer::Toy);
        let kinds: Vec<ToyKind> = scene.toys.iter().map(|t| t.kind).collect();
        let mut reorder = false;
        if let Some(over) = ball_over_letter(&kinds) {
            reorder = over != self.ball_over;
            self.ball_over = over;
        }
        let mut layers: [Option<Layer>; LAYERS] = [None; LAYERS];
        layers[PUP] = Some(Layer::Pup(&scene.pup));
        layers[BALL] = toy(ToyKind::Ball);
        layers[LETTER] = toy(ToyKind::Letter);
        layers[NOTE] = scene.note.as_ref().map(Layer::Note);
        layers[FX] = (!scene.fx.is_empty()).then_some(Layer::Fx(&scene.fx));
        let note_open = scene.note.as_ref().map(|n| !n.animating && n.pop >= 1.0);
        let pose = self.dump.as_ref().and(scene.pup.pose.as_ref()).map(|p| {
            let f = &p.new;
            format!("{} #{} face {} tail {:?} old {:?}", f.sheet, f.i, f.face, f.tail, p.old.map(|(o, k)| (o.sheet, o.i, k)))
        });
        let (dpr, origin) = (self.mon.dpr, self.mon.origin());
        let mut appeared = false;
        for (k, (slot, layer)) in self.slots.iter_mut().zip(layers).enumerate() {
            let rect = layer.and_then(|l| self.renderer.bounds(l)).map(|r| DevRect::cover(r, dpr));
            let (Some(l), Some(rect)) = (layer, rect) else {
                slot.hide();
                continue;
            };
            if slot.surface.is_none() {
                match Surface::new() {
                    Ok(s) => slot.surface = Some(s),
                    Err(e) => {
                        log::error!("beagle: {e}");
                        continue;
                    }
                }
            }
            let Some(surface) = slot.surface.as_mut() else { continue };
            let sig = self.renderer.sig(l);
            let redraw = match slot.drawn {
                None => true,
                // The signature is the picture at its world place; a new device rect (even a
                // whole-pixel shift) moves the picture inside it, so that redraws too.
                Some((old, r)) => sig.is_none() || old != sig || r != rect,
            };
            let was = surface.shown();
            if redraw {
                let renderer = &mut self.renderer;
                surface.present(rect, origin, dpr, &mut |c| renderer.draw(l, c));
                slot.drawn = surface.shown().then_some((sig, rect));
                self.stats.presented[k] += 1;
            } else {
                surface.move_to(rect, origin);
                slot.drawn = Some((sig, rect));
            }
            appeared |= !was && surface.shown();
        }
        if (appeared || reorder) && !self.menu_open {
            self.restack();
        }
        self.dump_now(note_open, pose.as_deref());
    }

    /// The `Config::dump` moments (dump.rs).
    fn dump_now(&mut self, note_open: Option<bool>, pose: Option<&str>) {
        let now = self.now();
        let Some(tag) = self.dump.as_mut().and_then(|d| d.due(now, note_open)) else { return };
        let snaps: Vec<_> =
            self.slots.iter().zip(NAMES).filter_map(|(s, name)| s.surface.as_ref().and_then(|s| s.snap(name))).collect();
        let floor = self.mon.rect[1] + (desktop::screen(&self.mon).floor_y * self.mon.dpr).round() as i32;
        if let Some(d) = &self.dump {
            d.write(now, tag, &snaps, Some(floor));
            log::info!("beagle: dump pose {}", pose.unwrap_or("none"));
        }
    }

    /// Re-applies the z-order bottom -> top at the top of the topmost band (the taskbar steals it).
    fn restack(&self) {
        for k in stack_order(self.ball_over) {
            if let Some(s) = self.slots[k].surface.as_ref() {
                s.raise();
            }
        }
    }

    /// The primary monitor, its work area or its scale changed (CLIPS-10, O-4, O-5): refit.
    pub fn display(&mut self) {
        let mon = desktop::primary();
        if mon == self.mon {
            return;
        }
        log::info!("beagle: display {:?} work {:?} scale {}", mon.rect, mon.work, mon.dpr);
        let rescaled = mon.dpr != self.mon.dpr;
        self.mon = mon;
        if rescaled {
            self.renderer.set_dpr(mon.dpr);
        }
        let now = self.now();
        self.brain.input(Input::Screen(desktop::screen(&mon)), now);
        for s in &mut self.slots {
            s.drawn = None;
        }
    }

    /// The 1.5 s check: display, full screen, z-order.
    pub fn check(&mut self) -> After {
        self.display();
        self.fullscreen = self.hide_fullscreen && desktop::fullscreen();
        let after = self.repause();
        if !self.paused && !self.menu_open {
            self.restack();
        }
        after
    }

    /// Hidden or full screen -> hide the surfaces and stop ticking; back -> resume.
    fn repause(&mut self) -> After {
        let paused = self.hidden || self.fullscreen;
        if paused == self.paused {
            return After::default();
        }
        self.paused = paused;
        self.pacer.set_paused(paused);
        if paused {
            log::debug!("beagle: paused (hidden {}, full screen {})", self.hidden, self.fullscreen);
            self.moved = None;
            if self.brain.pressing() {
                let now = self.now();
                self.brain.input(Input::Up, now);
            }
            for s in &mut self.slots {
                s.hide();
            }
            After { release: true, ..After::default() }
        } else {
            log::debug!("beagle: resumed");
            // No catch-up step after the pause (the brain clamps dt anyway).
            self.last_ms = self.now();
            After::default()
        }
    }

    /// Drains the command queue (`Handle` -> thread).
    pub fn commands(&mut self) -> After {
        let mut after = After::default();
        while let Ok(c) = self.rx.try_recv() {
            let now = self.now();
            match c {
                Command::Stop => return After { close: true, ..After::default() },
                // Nothing to run off while paused: close at once.
                Command::Goodbye if self.paused => return After { close: true, ..After::default() },
                Command::Goodbye => self.brain.input(Input::Goodbye, now),
                Command::Show | Command::Hide => {
                    self.hidden = c == Command::Hide;
                    let a = self.repause();
                    after.release |= a.release;
                }
                Command::Event(mut ev) => {
                    ev.at = desktop::local_hhmm();
                    if let Some(icon) = ev.icon.as_deref().filter(|_| !ev.app.is_empty()) {
                        self.renderer.remember_icon(&ev.app, icon);
                    }
                    self.brain.input(Input::Event(ev), now);
                }
                Command::Tray(id) => {
                    self.brain.set_clock(desktop::local_hhmm());
                    self.brain.input(Input::Tray(id), now);
                }
            }
        }
        // A sandboxed brain that faulted on a command closes now, not when a tick next runs (none
        // does while paused).
        after.close |= self.brain.dead();
        after
    }

    /// Primary button down on a surface at physical `pt` (IN-5): whether a press started (capture
    /// it), and the cursor shape now.
    pub fn down(&mut self, pt: (i32, i32)) -> (bool, CursorShape) {
        if self.paused {
            return (false, CursorShape::Arrow);
        }
        let (x, y) = desktop::to_world(&self.mon, pt.0, pt.1);
        let now = self.now();
        self.moved = None;
        self.brain.input(Input::Down { x, y }, now);
        (self.brain.pressing(), self.brain.cursor())
    }

    /// A captured move: kept for the next tick (WIN-4). The shape to set while pressing.
    pub fn moved(&mut self, pt: (i32, i32)) -> Option<CursorShape> {
        if !self.brain.pressing() {
            return None;
        }
        self.moved = Some(desktop::to_world(&self.mon, pt.0, pt.1));
        Some(self.brain.cursor())
    }

    /// Button up, lost capture, cancel mode, deactivation (IN-8; idempotent in the brain).
    pub fn up(&mut self) {
        if let Some((x, y)) = self.moved.take() {
            if self.brain.pressing() {
                let now = self.now();
                self.brain.input(Input::Move { x, y }, now);
            }
        }
        let now = self.now();
        self.brain.input(Input::Up, now);
    }

    /// Right button up on a surface (WIN-5 -> MENU-1); the menu comes out of the next tick.
    pub fn right_click(&mut self, pt: (i32, i32)) {
        if self.paused {
            return;
        }
        let (x, y) = desktop::to_world(&self.mon, pt.0, pt.1);
        let now = self.now();
        self.brain.input(Input::RightClick { x, y }, now);
    }

    /// The popup's pick (MENU-5).
    pub fn menu_pick(&mut self, id: MenuId) {
        self.brain.set_clock(desktop::local_hhmm());
        let now = self.now();
        self.brain.input(Input::Menu(id), now);
    }
}

/// Whether the ball draws over the letter (TOY-1: toys in the scene's order, later ones on top; the
/// last of each kind is the one shown). None unless both are in the scene.
fn ball_over_letter(kinds: &[ToyKind]) -> Option<bool> {
    let last = |k: ToyKind| kinds.iter().rposition(|&t| t == k);
    Some(last(ToyKind::Ball)? > last(ToyKind::Letter)?)
}

/// The slots bottom -> top.
fn stack_order(ball_over: bool) -> [usize; LAYERS] {
    if ball_over {
        [PUP, LETTER, BALL, NOTE, FX]
    } else {
        [PUP, BALL, LETTER, NOTE, FX]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn toys_stack_in_scene_order() {
        use ToyKind::{Ball, Letter};
        assert_eq!(ball_over_letter(&[]), None);
        assert_eq!(ball_over_letter(&[Ball]), None);
        assert_eq!(ball_over_letter(&[Letter]), None);
        // The first ball thrown while a letter is out draws over it; a letter made later goes on top.
        assert_eq!(ball_over_letter(&[Letter, Ball]), Some(true));
        assert_eq!(ball_over_letter(&[Ball, Letter]), Some(false));
        assert_eq!(stack_order(true), [PUP, LETTER, BALL, NOTE, FX]);
        assert_eq!(stack_order(false), [PUP, BALL, LETTER, NOTE, FX]);
        // Every slot once.
        let mut o = stack_order(true);
        o.sort();
        assert_eq!(o, [0, 1, 2, 3, 4]);
    }
}
