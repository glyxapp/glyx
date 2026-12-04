//! The pup's behaviour, pure Rust (no Win32): the page's `update()` and its event handlers over one
//! [`state::World`]. The window layer owns a [`Brain`], feeds it input and ticks, and draws its
//! [`Scene`]. FROZEN glue: the work is in the area files, each owned by one implementer.
//!
//! Areas (spec in research/native/spec/):
//! - `clips`, `planner`, `auto`, `update`: clip engine, planner, actions, autoplay, `update(dt)` (clips.md)
//! - `toys`, `notes`: toys, fetch, hold sheets, letters and the note layout (toys.md)
//! - `input`, `petting`, `carry`, `look`: pointer, menu, petting, carry / fall, mouse-look (interact.md)
//! - `view`: the draw list (draw.md semantics; pixels are render/)

pub mod auto;
pub mod carry;
pub mod clips;
pub mod input;
pub mod look;
pub mod math;
pub mod notes;
pub mod petting;
pub mod planner;
pub mod state;
#[cfg(test)]
mod tests;
pub mod toys;
pub mod update;
pub mod view;

use std::sync::Arc;

use super::events::{CursorShape, Input, Out};
use super::meta::Meta;
use super::scene::{Scene, Screen, TextMeasure};
use state::{World, FX_LIFE_MS};

/// What the window layer asks of a brain each tick (window/host.rs): the native [`Brain`], or one
/// behind a sandbox boundary (a pet folder's `brain.wasm` run by wasmi, src/wasm). Same
/// contract as the methods of [`Brain`]; the flags reflect the last `input` / `tick`.
pub trait BrainApi {
    fn input(&mut self, ev: Input, now_ms: f64);
    fn tick(&mut self, dt: f64, now_ms: f64);
    fn set_clock(&mut self, hhmm: String);
    fn scene(&mut self) -> Scene;
    fn take_out(&mut self) -> Out;
    fn hit_on(&self) -> bool;
    fn cursor(&self) -> CursorShape;
    fn pressing(&self) -> bool;
    fn wants_cursor(&self) -> bool;
    /// The brain has stopped for good (a sandboxed one faulted): the window closes even while
    /// paused, when no tick runs. The native brain never stops.
    fn dead(&self) -> bool {
        false
    }
}

pub struct Brain {
    w: World,
}

impl BrainApi for Brain {
    fn input(&mut self, ev: Input, now_ms: f64) {
        Brain::input(self, ev, now_ms);
    }

    fn tick(&mut self, dt: f64, now_ms: f64) {
        Brain::tick(self, dt, now_ms);
    }

    fn set_clock(&mut self, hhmm: String) {
        Brain::set_clock(self, hhmm);
    }

    fn scene(&mut self) -> Scene {
        Brain::scene(self)
    }

    fn take_out(&mut self) -> Out {
        Brain::take_out(self)
    }

    fn hit_on(&self) -> bool {
        Brain::hit_on(self)
    }

    fn cursor(&self) -> CursorShape {
        Brain::cursor(self)
    }

    fn pressing(&self) -> bool {
        Brain::pressing(self)
    }

    fn wants_cursor(&self) -> bool {
        Brain::wants_cursor(self)
    }
}

impl Brain {
    /// A pup on `screen`: boots and starts the entrance run (CLIPS-13, CLIPS-50).
    pub fn new(meta: Arc<Meta>, screen: Screen, text: Box<dyn TextMeasure>, seed: u64, now_ms: f64) -> Brain {
        let mut w = World::new(meta, screen, text, seed);
        w.now = now_ms;
        update::resize(&mut w, screen);
        update::boot(&mut w);
        Brain { w }
    }

    /// An event between ticks (toys.md ORDER-3, interact.md ORD-1/2).
    pub fn input(&mut self, ev: Input, now_ms: f64) {
        self.w.now = now_ms;
        input::handle(&mut self.w, ev);
    }

    /// One animation tick (LOOP-1): `dt` s, clamped to 0.05 here.
    pub fn tick(&mut self, dt: f64, now_ms: f64) {
        let w = &mut self.w;
        w.now = now_ms;
        update::update(w, dt.clamp(0.0, 0.05));
        notes::place_note(w);
        w.fx.retain(|f| now_ms - f.born < FX_LIFE_MS);
        if w.quit_at.is_some_and(|t| now_ms >= t) {
            w.quit_at = None;
            w.out.quit = true;
        }
    }

    /// Local "HH:MM" now, the `at` of a note the brain makes itself (the test letter, MSG-3/11).
    pub fn set_clock(&mut self, hhmm: String) {
        self.w.clock = hhmm;
    }

    /// The picture for this tick.
    pub fn scene(&self) -> Scene {
        view::scene(&self.w)
    }

    /// Side effects since the last call.
    pub fn take_out(&mut self) -> Out {
        std::mem::take(&mut self.w.out)
    }

    /// The pup's windows take clicks (`hitOn`, CUR-4).
    pub fn hit_on(&self) -> bool {
        self.w.hit_on
    }

    /// Cursor shape (CUR-9).
    pub fn cursor(&self) -> CursorShape {
        input::cursor_shape(&self.w)
    }

    /// A press is in progress (the window holds mouse capture while true).
    pub fn pressing(&self) -> bool {
        self.w.press.is_some()
    }

    /// Something needs a fresh cursor every tick (look, follow-all, press, the last sample in a CUR-2
    /// zone); else 10 Hz is enough (CUR-7).
    pub fn wants_cursor(&self) -> bool {
        input::wants_cursor(&self.w)
    }

    #[cfg(test)]
    pub fn world(&self) -> &World {
        &self.w
    }
}
