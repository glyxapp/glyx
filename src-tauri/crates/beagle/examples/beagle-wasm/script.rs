//! A scripted session of ~24 000 ticks (6.8 min at 60 Hz) for a brain without windows: the
//! entrance, cursor looks, a carry and drop, petting, the ball from the menu, a grabbed and flung
//! ball, letters and their notes, the right-click menu and its picks, the tray, good / bad events,
//! two minutes of autoplay, a resize and the goodbye. Positions come from the scene the sink
//! returns (the reference brain's), so the same inputs reach every brain behind the sink. Used by
//! the micro-benchmark (`--bench`) and the native / WASM parity test.
//!
//! [`Session::base`] steps a fixed 1/60 s on a 1920x1080 screen. [`Session::varied`] is closer to
//! the app's own loop and reaches more inputs: a display-rate clock (about 144 Hz) with jitter and
//! pauses, `dt` derived from it as window/host.rs does, a 1366x768 screen, every tray item, icon /
//! toast / info / unicode / long letters, and the menu's Quit instead of the goodbye.

use beagle::events::{Input, MenuId, PetEvent};
use beagle::scene::{Scene, Screen, ToyKind};

pub const DT: f64 = 1.0 / 60.0;
pub const SCREEN: Screen = Screen { w: 1920.0, h: 1080.0, floor_y: 1030.0 };

/// The brain(s) the script drives.
pub trait Sink {
    fn input(&mut self, ev: Input, now_ms: f64);
    fn set_clock(&mut self, hhmm: &str);
    /// One tick (with the scene and the side effects taken): the reference brain's scene.
    fn tick(&mut self, dt: f64, now_ms: f64) -> Scene;
}

/// How the clock steps between ticks when it is not the fixed 1/60 s.
#[derive(Clone, Copy, Debug)]
pub struct Jitter {
    /// The shortest step, ms.
    pub base_ms: f64,
    /// Up to this much more, uniformly, ms.
    pub spread_ms: f64,
    /// Every this many ticks the clock also skips `gap_ms` (a stall, a hidden window).
    pub gap_every: u64,
    pub gap_ms: f64,
    /// Seeds the jitter.
    pub seed: u64,
}

/// What a scripted session varies.
#[derive(Clone, Copy, Debug)]
pub struct Session {
    pub screen: Screen,
    /// None: exactly 1/60 s a tick.
    pub jitter: Option<Jitter>,
    /// The extra inputs (tray items, unusual letters, menu Quit).
    pub extras: bool,
}

impl Session {
    pub const fn base() -> Session {
        Session { screen: SCREEN, jitter: None, extras: false }
    }

    /// Used by the parity test only.
    #[cfg_attr(not(test), allow(dead_code))]
    pub const fn varied() -> Session {
        let jitter = Jitter { base_ms: 1000.0 / 144.0, spread_ms: 7.5, gap_every: 900, gap_ms: 300.0, seed: 0x9E37_79B9 };
        Session { screen: Screen { w: 1366.0, h: 768.0, floor_y: 728.0 }, jitter: Some(jitter), extras: true }
    }
}

pub struct Script<'a> {
    sink: &'a mut dyn Sink,
    pub now: f64,
    pub ticks: u64,
    /// Sampled every tick while Some, like the window's poll does near the pup (CUR-5).
    cursor: Option<(f64, f64, bool)>,
    scene: Option<Scene>,
    session: Session,
    /// The jitter's generator state.
    rng: u64,
}

impl<'a> Script<'a> {
    pub fn new(sink: &'a mut dyn Sink) -> Script<'a> {
        Script::with(sink, Session::base())
    }

    pub fn with(sink: &'a mut dyn Sink, session: Session) -> Script<'a> {
        let rng = session.jitter.map_or(0, |j| j.seed);
        Script { sink, now: 0.0, ticks: 0, cursor: None, scene: None, session, rng }
    }

    /// The next jitter fraction in [0, 1) (an LCG: the same on every run).
    fn unit(&mut self) -> f64 {
        self.rng = self.rng.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
        (self.rng >> 11) as f64 / (1u64 << 53) as f64
    }

    fn step(&mut self) {
        let dt = match self.session.jitter {
            None => {
                self.now += DT * 1000.0;
                DT
            }
            Some(j) => {
                let last = self.now;
                self.now += j.base_ms + j.spread_ms * self.unit();
                if self.ticks > 0 && self.ticks.is_multiple_of(j.gap_every) {
                    self.now += j.gap_ms;
                }
                ((self.now - last) / 1000.0).max(0.0)
            }
        };
        if let Some((x, y, down)) = self.cursor {
            self.sink.input(Input::Cursor { x, y, down }, self.now);
        }
        self.scene = Some(self.sink.tick(dt, self.now));
        self.ticks += 1;
    }

    /// About `secs` of clock time (with jitter: as many ticks as its mean step makes).
    fn run(&mut self, secs: f64) {
        let step = self.session.jitter.map_or(DT, |j| (j.base_ms + j.spread_ms / 2.0) / 1000.0);
        for _ in 0..(secs / step).round() as usize {
            self.step();
        }
    }

    fn send(&mut self, ev: Input) {
        self.sink.input(ev, self.now);
    }

    /// Where a press grabs the pup (the scenario tests' `body()`).
    fn body(&self) -> (f64, f64) {
        let xf = self.scene.as_ref().and_then(|s| s.pup.pose).map(|p| p.xf);
        let sc = self.session.screen;
        xf.map(|x| (x.x - 10.0, x.y - 40.0)).unwrap_or((sc.w * 0.8, sc.floor_y - 40.0))
    }

    fn ball(&self) -> Option<(f64, f64)> {
        let s = self.scene.as_ref()?;
        let t = s.toys.iter().rev().find(|t| t.kind == ToyKind::Ball)?;
        Some(t.hit.map(|h| (h.x, h.y)).unwrap_or((t.cx, t.cy)))
    }

    fn note_centre(&self) -> Option<(f64, f64)> {
        let n = self.scene.as_ref()?.note.as_ref()?;
        Some((n.x + n.w / 2.0, n.y + n.h / 2.0))
    }

    /// Press at `p`, drag along `path` one point a tick, let go there.
    fn drag(&mut self, p: (f64, f64), path: &[(f64, f64)]) {
        self.cursor = Some((p.0, p.1, true));
        self.send(Input::Down { x: p.0, y: p.1 });
        for &(x, y) in path {
            self.cursor = Some((x, y, true));
            self.send(Input::Move { x, y });
            self.step();
        }
        let (x, y) = path.last().copied().unwrap_or(p);
        self.cursor = Some((x, y, false));
        self.send(Input::Up);
    }

    /// Hover the open note, then click it away.
    fn dismiss_note(&mut self) {
        let Some((x, y)) = self.note_centre() else { return };
        self.cursor = Some((x, y, false));
        self.run(0.5);
        self.drag((x, y), &[]);
        self.step();
        self.cursor = None;
    }

    fn letter(&mut self, app: &str, title: &str, text: &str) {
        let mut ev = PetEvent::letter(app, title, text);
        ev.at = "09:41".into();
        self.send(Input::Event(ev));
    }

    fn menu(&mut self, id: MenuId) {
        self.sink.set_clock("10:15");
        self.send(Input::Menu(id));
    }

    pub fn play(&mut self) {
        // Entrance, then the cursor circles near the pup and goes away.
        self.run(10.0);
        let (bx, by) = self.body();
        for i in 0..360 {
            let a = i as f64 * 0.05;
            self.cursor = Some((bx + 220.0 * a.cos(), by - 150.0 + 90.0 * a.sin(), false));
            self.step();
        }
        self.cursor = Some((50.0, 50.0, false));
        self.run(4.0);
        self.cursor = None;
        // Carry: lift 400 px, shake, drop.
        let (x0, y0) = self.body();
        let mut path: Vec<(f64, f64)> = (1..=40).map(|k| (x0, (y0 - 10.0 * k as f64).max(y0 - 400.0))).collect();
        path.extend((0..60).map(|_| (x0, y0 - 400.0)));
        path.extend((0..30).map(|i| (x0 + if i % 10 < 5 { 60.0 } else { -60.0 }, y0 - 400.0)));
        self.drag((x0, y0), &path);
        self.cursor = None;
        self.run(6.0);
        // Petting: strokes on the left side for 8 s.
        let (x0, y) = self.body();
        let path: Vec<(f64, f64)> = (0..480).map(|i| (x0 - 10.0 - if i % 2 == 0 { 0.0 } else { 20.0 }, y)).collect();
        self.drag((x0, y), &path);
        self.cursor = None;
        self.run(6.0);
        // The ball from the menu, fetched.
        self.menu(MenuId::Ball);
        self.run(15.0);
        // Grab the ball, hold it over the floor, carry it left, fling it right.
        if let Some((mut x, mut y)) = self.ball() {
            let (hx, hy) = (self.session.screen.w * 0.5, self.session.screen.floor_y - 160.0);
            let mut path = Vec::new();
            for _ in 0..30 {
                x += (hx - x) / 10.0;
                y += (hy - y) / 10.0;
                path.push((x, y));
            }
            path.extend((0..180).map(|_| (x, y)));
            for _ in 0..20 {
                x -= 35.0;
                path.push((x, y));
            }
            for _ in 0..3 {
                x += 25.0;
                y -= 10.0;
                path.push((x, y));
            }
            let start = self.ball().unwrap_or((x, y));
            self.drag(start, &path);
            self.cursor = None;
        }
        self.run(20.0);
        // Letters: one, then two more while the note is up.
        self.letter("Mail", "Hello", "A short line of text.");
        self.run(20.0);
        self.dismiss_note();
        self.run(3.0);
        self.letter("A", "one", "first");
        self.run(15.0);
        self.letter("B", "two", "A second, longer letter whose body wraps over more than one line of the note.");
        self.letter("C", "three", "third");
        self.run(5.0);
        self.dismiss_note();
        self.run(3.0);
        // The right-click menu, then its picks.
        let (x, y) = self.body();
        self.send(Input::RightClick { x, y });
        self.step();
        self.menu(MenuId::Sleep);
        self.run(20.0);
        self.menu(MenuId::Home);
        self.run(10.0);
        self.menu(MenuId::Follow);
        for i in 0..600 {
            let a = i as f64 * 0.01;
            let w = self.session.screen.w;
            self.cursor = Some((w * (0.5 + 0.4 * a.sin()), 300.0 + 200.0 * (a * 1.7).cos(), false));
            self.step();
        }
        self.cursor = None;
        self.menu(MenuId::Follow);
        self.run(5.0);
        self.menu(MenuId::Test);
        self.run(25.0);
        self.dismiss_note();
        self.send(Input::Tray(MenuId::Ball));
        self.run(15.0);
        self.send(Input::Event(PetEvent { level: "bad".into(), ..PetEvent::default() }));
        self.run(10.0);
        self.send(Input::Event(PetEvent { level: "good".into(), ..PetEvent::default() }));
        self.run(10.0);
        // Two minutes of autoplay.
        self.menu(MenuId::Auto);
        self.run(120.0);
        self.menu(MenuId::Auto);
        self.run(5.0);
        // The work area shrinks, then comes back.
        self.send(Input::Screen(Screen { w: 1280.0, h: 720.0, floor_y: 680.0 }));
        self.run(10.0);
        self.send(Input::Screen(self.session.screen));
        self.run(10.0);
        if self.session.extras {
            self.extras();
            self.menu(MenuId::Quit);
        } else {
            self.send(Input::Goodbye);
        }
        self.run(9.0);
    }

    /// Every tray item but Quit, and letters the base session does not send.
    fn extras(&mut self) {
        for id in [MenuId::Ball, MenuId::Home, MenuId::Sleep, MenuId::Auto, MenuId::Follow, MenuId::Test, MenuId::Auto] {
            self.send(Input::Tray(id));
            self.run(6.0);
        }
        // The tray's test letter, delivered, then put away; each letter below waits for its own
        // note (an open note shows its newest item, and one click puts the whole note away).
        self.run(12.0);
        self.dismiss_note();
        self.run(3.0);
        // One opaque white pixel (NOTE-16's "rgba;W;H;<base64>").
        let icon = PetEvent { icon: Some("rgba;1;1;/////w==".into()), ..PetEvent::letter("Zalo", "Zalo \u{b7} Hi there", "With an icon.") };
        self.send(Input::Event(icon));
        self.run(15.0);
        self.dismiss_note();
        for kind in ["toast", "info"] {
            self.send(Input::Event(PetEvent { kind: kind.into(), ..PetEvent::letter("Glyx", kind, "A short one.") }));
            self.run(15.0);
            self.dismiss_note();
        }
        let title = "Ch\u{e0}o b\u{1ea1}n \u{1f44b}";
        self.letter("Th\u{1b0}", title, "Ti\u{1ebf}ng Vi\u{1ec7}t, \u{65e5}\u{672c}\u{8a9e}, emoji \u{1f436}\u{1f3be} and a combining e\u{301}.");
        self.run(15.0);
        self.dismiss_note();
        let long = "A long letter that keeps going, ".repeat(28);
        self.letter("Mail", &long[..120], &long);
        self.run(15.0);
        self.dismiss_note();
        self.run(3.0);
    }
}
