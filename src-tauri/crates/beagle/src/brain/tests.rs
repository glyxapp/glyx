//! Scenario tests across the areas: a whole [`Brain`] stepped at 1/60 s on the testdata meta, with
//! input as the window layer sends it (a cursor sample every tick, one coalesced move per tick),
//! and the draw list built every tick so `view` runs on every state the scenarios reach.

use std::sync::Arc;

use super::super::events::{Input, MenuId, PetEvent};
use super::super::meta::Meta;
use super::super::scene::{FixedMeasure, Screen, ToyKind};
use super::state::{Action, CarryPhase, Posture, View, World, HOME_IDLE};
use super::Brain;

const DT: f64 = 1.0 / 60.0;
const SCREEN: Screen = Screen { w: 1920.0, h: 1080.0, floor_y: 1030.0 };

struct Sim {
    b: Brain,
    now: f64,
    /// Every clip name change, in order.
    clips: Vec<&'static str>,
    sounds: Vec<(&'static str, f64)>,
    quit: bool,
    /// The cursor the poll reports every tick (None: off the screen, no sample).
    cursor: Option<(f64, f64, bool)>,
}

impl Sim {
    fn new(seed: u64) -> Sim {
        let meta = Arc::new(Meta::parse(include_str!("../../../testdata/beagle/beagle.json")).unwrap());
        let b = Brain::new(meta, SCREEN, Box::new(FixedMeasure), seed, 0.0);
        let mut s = Sim { b, now: 0.0, clips: Vec::new(), sounds: Vec::new(), quit: false, cursor: None };
        s.note_clip();
        s
    }

    fn w(&self) -> &World {
        self.b.world()
    }

    fn clip(&self) -> &'static str {
        self.w().pet.clip.as_ref().map(|c| c.name).unwrap_or("")
    }

    fn note_clip(&mut self) {
        let c = self.clip();
        if self.clips.last() != Some(&c) {
            self.clips.push(c);
        }
    }

    fn input(&mut self, ev: Input) {
        self.b.input(ev, self.now);
        self.note_clip();
    }

    /// One 60 Hz tick: the cursor sample (ORD-2), the brain, the scene, the side effects.
    fn tick(&mut self) {
        self.now += DT * 1000.0;
        if let Some((x, y, down)) = self.cursor {
            self.b.input(Input::Cursor { x, y, down }, self.now);
        }
        self.b.tick(DT, self.now);
        let scene = self.b.scene();
        assert!(scene.pup.pose.is_some() || self.w().pet.clip.is_none(), "no pose at {}", self.now);
        self.check();
        let out = self.b.take_out();
        self.sounds.extend(out.sounds.iter().map(|s| (s.name, s.rate)));
        self.quit |= out.quit;
        self.note_clip();
    }

    /// Invariants every tick: the frame on screen (and the look frame) exists in its sheet, the
    /// pup and the toys are finite and not below the floor.
    fn check(&self) {
        let w = self.w();
        let at = self.now;
        if let Some(f) = super::clips::current_frame(w) {
            assert!(w.meta.frame(f.sheet, f.i).is_some(), "{at}: no frame {}/{} in {:?}", f.sheet, f.i, w.pet.clip);
        }
        if let Some(f) = w.pet.look_blend {
            assert!(w.meta.frame(f.sheet, f.i).is_some(), "{at}: no look frame {}/{}", f.sheet, f.i);
        }
        if let Some(f) = w.pet.prev {
            assert!(w.meta.frame(f.sheet, f.i).is_some(), "{at}: no fade frame {}/{}", f.sheet, f.i);
        }
        let p = &w.pet;
        assert!(p.x.is_finite() && p.y.is_finite() && p.face.abs() == 1.0, "{at}: pup {} {} {}", p.x, p.y, p.face);
        assert!(p.y <= SCREEN.floor_y + 1e-9, "{at}: below the floor {}", p.y);
        for t in &w.toys {
            assert!(t.x.is_finite() && t.y.is_finite() && t.y <= SCREEN.floor_y, "{at}: toy {t:?}");
        }
    }

    fn run(&mut self, secs: f64) {
        for _ in 0..(secs / DT).round() as usize {
            self.tick();
        }
    }

    /// Ticks until `done` holds (true) or `secs` pass (false).
    fn until(&mut self, secs: f64, done: impl Fn(&World) -> bool) -> bool {
        for _ in 0..(secs / DT).round() as usize {
            if done(self.w()) {
                return true;
            }
            self.tick();
        }
        done(self.w())
    }

    fn at_home(w: &World) -> bool {
        w.pet.action == Action::Home
            && w.pet.posture == Posture::Sit
            && w.pet.queue.is_empty()
            && w.pet.clip.as_ref().is_some_and(|c| c.name == "wag")
    }

    /// The pup ran in and sits wagging.
    fn settled(seed: u64) -> Sim {
        let mut s = Sim::new(seed);
        assert!(s.until(15.0, Sim::at_home), "no home after the entrance: {:?}", s.clips);
        s.clips.clear();
        s.sounds.clear();
        s
    }

    fn saw(&self, name: &str) -> bool {
        self.clips.contains(&name)
    }

    fn heard(&self, name: &str) -> bool {
        self.sounds.iter().any(|s| s.0 == name)
    }

    /// A point on the pup's body (inside the IN-1 rectangle).
    fn body(&self) -> (f64, f64) {
        let p = &self.w().pet;
        (p.x - 10.0, p.y - 40.0)
    }
}

#[test]
fn entrance_runs_in_then_sits_and_wags() {
    let mut s = Sim::new(1);
    assert_eq!(s.clip(), "run");
    assert!(s.w().pet.offscreen && s.w().pet.x > SCREEN.w);
    assert!(s.until(15.0, Sim::at_home), "{:?}", s.clips);
    let w = s.w();
    assert!(!w.pet.offscreen);
    assert!((w.pet.x - SCREEN.w * 0.82).abs() < 10.0, "x {}", w.pet.x);
    assert_eq!((w.pet.view, w.pet.y), (View::Front, SCREEN.floor_y));
    assert!(s.heard("yip"), "the arrival yip");
    assert!(s.saw("sitdown") && s.clips.last() == Some(&"wag"), "{:?}", s.clips);
    assert!(s.now < 8000.0, "the entrance took {} ms", s.now);
}

#[test]
fn menu_ball_is_fetched_brought_back_then_play_bow_and_sit() {
    for seed in [1, 2, 3, 4] {
        let mut s = Sim::settled(seed);
        s.input(Input::Menu(MenuId::Ball));
        let ball = s.w().toy_of(ToyKind::Ball).copied().expect("a ball");
        assert_eq!(s.w().pet.action, Action::Fetch);
        assert!(s.until(20.0, |w| w.toy_of(ToyKind::Ball).is_some_and(|t| t.mouth)), "seed {seed}: never picked up {:?}", s.clips);
        assert!(s.until(20.0, |w| w.toy_of(ToyKind::Ball).is_some_and(|t| !t.mouth)), "seed {seed}: never put down");
        let w = s.w();
        assert!((w.pet.x - ball.home).abs() < 90.0 * w.sc() + 20.0, "seed {seed}: put down at {} for home {}", w.pet.x, ball.home);
        assert!(s.until(10.0, Sim::at_home), "seed {seed}: {:?}", s.clips);
        assert!(s.saw("run") && s.saw("b_sniff") && s.saw("playbow"), "seed {seed}: {:?}", s.clips);
        let after_bow = s.clips.iter().rposition(|c| *c == "playbow").unwrap();
        assert!(s.clips[after_bow..].contains(&"sitdown"), "seed {seed}: {:?}", s.clips);
        // The ball rests on the floor by the pup.
        s.run(2.0);
        let t = s.w().toy_of(ToyKind::Ball).unwrap();
        assert!(t.vx.abs() < 5.0 && (t.y - (SCREEN.floor_y - super::toys::toy_r(s.w(), ToyKind::Ball))).abs() < 1.0, "{t:?}");
    }
}

#[test]
fn letter_is_fetched_note_shows_and_a_press_on_it_dismisses() {
    let mut s = Sim::settled(5);
    let mut ev = PetEvent::letter("Mail", "Hello", "A short line of text.");
    ev.at = "09:41".into();
    s.input(Input::Event(ev));
    assert!(s.w().toy_of(ToyKind::Letter).is_some(), "a letter falls");
    assert_eq!(s.w().pending.len(), 1);
    assert!(s.until(25.0, |w| w.note.is_some()), "no note: {:?}", s.clips);
    let w = s.w();
    assert!(w.pending.is_empty() && w.note.as_ref().unwrap().items.len() == 1);
    assert_eq!(w.pet.posture, Posture::Sit);
    s.run(0.3);
    let r = s.w().note_rect.expect("placed");
    assert!(s.b.scene().note.is_some(), "the note is drawn");
    let (x, y) = (r[0] + r[2] / 2.0, r[1] + r[3] / 2.0);
    // Hovering the note: it takes clicks and shows the pointer.
    s.cursor = Some((x, y, false));
    s.tick();
    assert!(s.b.hit_on());
    assert_eq!(s.b.cursor(), super::super::events::CursorShape::Pointer);
    s.cursor = Some((x, y, true));
    s.input(Input::Down { x, y });
    assert!(s.w().note.is_none() && s.w().toy_of(ToyKind::Letter).is_none());
    assert!(!s.b.pressing(), "a dismiss press is not held");
    s.cursor = Some((x, y, false));
    s.input(Input::Up);
    s.run(1.0);
    assert!(s.b.scene().note.is_none() && !s.b.hit_on());
}

#[test]
fn a_second_letter_joins_the_open_note() {
    let mut s = Sim::settled(6);
    s.input(Input::Event(PetEvent::letter("A", "one", "first")));
    assert!(s.until(25.0, |w| w.note.is_some()));
    s.input(Input::Event(PetEvent::letter("B", "two", "second")));
    let n = s.w().note.as_ref().unwrap();
    assert_eq!(n.items.len(), 2);
    s.tick();
    let v = s.b.scene().note.expect("drawn");
    assert_eq!(v.more, 1);
}

#[test]
fn petting_strokes_roll_over_then_release_asks_for_more() {
    let mut s = Sim::settled(7);
    let (x0, y) = s.body();
    s.cursor = Some((x0, y, true));
    s.input(Input::Down { x: x0, y });
    assert!(s.b.pressing());
    // Strokes on the pup's left side, 20 px a tick, until 1 s into the roll-over (at most 14 s;
    // the fond-look holds do not count toward the 6 s, PET-9 / Q4).
    let mut rolled_at = None;
    for i in 0..(14.0 / DT) as usize {
        let x = x0 - 10.0 - if i % 2 == 0 { 0.0 } else { 20.0 };
        s.cursor = Some((x, y, true));
        s.input(Input::Move { x, y });
        s.tick();
        if rolled_at.is_none() && s.clip() == "rollover" {
            rolled_at = Some(s.now);
        }
        if rolled_at.is_some_and(|t| s.now - t > 1000.0) {
            break;
        }
    }
    let w = s.w();
    assert!(w.pet.petting && w.pet.enjoy, "petting {} enjoy {}", w.pet.petting, w.pet.enjoy);
    assert!(s.saw("b_tilt0") && s.saw("tilt") && s.saw("liedown"), "{:?}", s.clips);
    let rolled_at = rolled_at.unwrap_or_else(|| panic!("no roll-over: {:?}", s.clips));
    assert!(rolled_at > 6000.0, "rolled at {rolled_at} ms");
    assert!(w.pet.pet.is_some_and(|p| p.rolled && p.total > 6.0));
    assert_eq!(s.clip(), "rollover");
    // Let go: the roll eases back, then the pup asks for more and sits wagging.
    s.clips.clear();
    s.sounds.clear();
    s.cursor = Some((x0, y, false));
    s.input(Input::Up);
    assert!(!s.w().pet.petting && s.w().pet.action == Action::Home);
    assert!(s.until(10.0, Sim::at_home), "{:?}", s.clips);
    assert!(s.sounds.iter().any(|&(n, r)| n == "yip" && (r - 1.06).abs() < 1e-9), "ask-more yip: {:?}", s.sounds);
    assert!(s.saw("rollover") && s.saw("liedown"), "{:?}", s.clips);
    assert!(s.saw("playbow") || s.saw("lift"), "playbow or the hops: {:?}", s.clips);
}

#[test]
fn a_short_pet_ends_without_asking_for_more() {
    let mut s = Sim::settled(8);
    let (x0, y) = s.body();
    s.cursor = Some((x0, y, true));
    s.input(Input::Down { x: x0, y });
    for i in 0..30 {
        let x = x0 - if i % 2 == 0 { 0.0 } else { 20.0 };
        s.input(Input::Move { x, y });
        s.tick();
    }
    assert!(s.w().pet.petting);
    s.cursor = Some((x0, y, false));
    s.input(Input::Up);
    assert!(s.until(5.0, Sim::at_home), "{:?}", s.clips);
    assert!(!s.sounds.iter().any(|&(n, r)| n == "yip" && (r - 1.06).abs() < 1e-9));
}

#[test]
fn carry_drop_fall_and_land() {
    let mut s = Sim::settled(9);
    let (x0, y0) = s.body();
    s.cursor = Some((x0, y0, true));
    s.input(Input::Down { x: x0, y: y0 });
    // Lift the hand 400 px over 0.6 s, then hold it up there.
    let mut y = y0;
    for _ in 0..40 {
        y = (y - 10.0).max(y0 - 400.0);
        s.cursor = Some((x0, y, true));
        s.input(Input::Move { x: x0, y });
        s.tick();
    }
    assert_eq!(s.w().pet.action, Action::Carry);
    assert!(s.saw("lift") || s.saw("sitdown"), "{:?}", s.clips);
    assert!(s.until(2.0, |w| w.pet.carry.is_some_and(|c| c.phase == CarryPhase::Hang)), "never hangs");
    s.run(0.5);
    let w = s.w();
    assert!(w.pet.y < SCREEN.floor_y - 200.0, "held up at {}", w.pet.y);
    assert!(s.clip().starts_with("carry"), "{}", s.clip());
    // Shake it sideways: the lean and the swing frames follow.
    for i in 0..30 {
        let x = x0 + if i % 10 < 5 { 60.0 } else { -60.0 };
        s.input(Input::Move { x, y });
        s.tick();
    }
    assert!(s.w().pet.lean.abs() > 0.01 || s.w().pet.lean_v.abs() > 0.01);
    s.clips.clear();
    s.cursor = Some((x0, y, false));
    s.input(Input::Up);
    assert_eq!(s.w().pet.action, Action::Fall);
    assert!(s.until(2.0, |w| w.pet.action == Action::Land), "never landed");
    assert!(s.heard("thud"));
    assert_eq!(s.w().pet.y, SCREEN.floor_y);
    assert!(s.w().pet.squash > 0.0);
    assert!(s.until(5.0, Sim::at_home), "{:?}", s.clips);
    assert!(s.saw("carrydrag") && s.saw("lift") && s.saw("sitdown"), "{:?}", s.clips);
}

#[test]
fn a_small_lift_let_go_eases_back_down() {
    let mut s = Sim::settled(10);
    let (x0, y0) = s.body();
    s.input(Input::Down { x: x0, y: y0 });
    for k in 1..=4 {
        let y = y0 - 8.0 * k as f64;
        s.input(Input::Move { x: x0, y });
        s.tick();
    }
    assert!(s.w().pet.carry.is_some_and(|c| c.phase == CarryPhase::Lift));
    s.input(Input::Up);
    assert_eq!(s.w().pet.action, Action::Land);
    assert!(s.until(5.0, Sim::at_home), "{:?}", s.clips);
}

#[test]
fn cursor_near_looks_then_sits_after_three_idle_seconds() {
    let mut s = Sim::settled(11);
    let p = s.w().pet.clone();
    let (x, y) = (p.x - 120.0, p.y - 150.0);
    s.cursor = Some((x, y, false));
    s.tick();
    assert_eq!(s.w().pet.action, Action::Look);
    assert!(s.until(1.0, |w| w.pet.clip.as_ref().is_some_and(|c| c.name.starts_with("look"))), "{:?}", s.clips);
    let t0 = s.w().mouse.t;
    // The head turns toward the cursor (up and to the left of the pup).
    s.run(0.8);
    let l = s.w().pet.look;
    assert!(l.p > 0.3, "amount {}", l.p);
    assert!(l.a > 90.0 && l.a < 180.0, "angle {}", l.a);
    assert!(s.w().pet.look_blend.is_some());
    // The cursor stays still: 3 s later the head comes back and the pup sits.
    assert!(s.until(6.0, |w| w.pet.action == Action::Home), "{:?}", s.clips);
    assert!(s.now - t0 > 3000.0, "sat after {} ms", s.now - t0);
    assert!(s.until(3.0, Sim::at_home), "{:?}", s.clips);
    assert!(s.w().pet.look_blend.is_none());
}

#[test]
fn a_click_at_home_cheers_with_two_jumps() {
    let mut s = Sim::settled(12);
    let (x, y) = s.body();
    s.input(Input::Down { x, y });
    s.input(Input::Up);
    assert_eq!(s.w().pet.action, Action::Happy);
    assert!(s.until(6.0, Sim::at_home), "{:?}", s.clips);
    assert!(s.saw("jump") && s.heard("whine"), "{:?}", s.clips);
    assert!(s.w().fx.is_empty() || s.w().fx.iter().all(|f| s.now - f.born < 2300.0));
}

#[test]
fn home_idle_falls_asleep() {
    // `since` counts from the boot: the entrance is `home` too (CLIPS-61.13).
    let mut s = Sim::settled(13);
    let settled = s.now;
    assert!(s.until(HOME_IDLE + 2.0, |w| w.pet.action == Action::Sleep), "never slept");
    let at = s.now / 1000.0;
    assert!(s.now > settled && (at - HOME_IDLE).abs() < 0.1, "slept at {at} s");
    assert!(s.until(6.0, |w| w.pet.clip.as_ref().is_some_and(|c| c.name == "sleep")), "{:?}", s.clips);
    assert_eq!(s.w().pet.posture, Posture::Lie);
    s.run(2.0);
    assert!(!s.w().fx.is_empty(), "z's");
    // A 10 s nap, then back home.
    assert!(s.until(20.0, Sim::at_home), "{:?}", s.clips);
    assert!(s.saw("liedown") && s.saw("fallasleep"), "{:?}", s.clips);
}

#[test]
fn a_bad_event_lies_down() {
    let mut s = Sim::settled(14);
    s.input(Input::Event(PetEvent { level: "bad".into(), ..Default::default() }));
    assert_eq!(s.w().pet.action, Action::Lie);
    s.tick();
    assert!(s.heard("whine"));
    assert!(s.until(3.0, |w| w.pet.posture == Posture::Lie));
    assert!(s.until(10.0, Sim::at_home), "{:?}", s.clips);
}

#[test]
fn goodbye_runs_off_and_quits() {
    let mut s = Sim::settled(15);
    s.input(Input::Goodbye);
    assert!(s.w().pet.leaving && s.w().pet.action == Action::Leave);
    assert!(s.until(8.0, |w| w.pet.x > SCREEN.w), "x {}", s.w().pet.x);
    for _ in 0..120 {
        if s.quit {
            break;
        }
        s.tick();
    }
    assert!(s.quit, "no quit");
    // Ignored once leaving.
    s.input(Input::Menu(MenuId::Ball));
    assert!(s.w().toy_of(ToyKind::Ball).is_none());
}

#[test]
fn autoplay_keeps_picking_acts_for_a_minute() {
    for seed in [16, 17, 18] {
        autoplay(seed);
    }
}

fn autoplay(seed: u64) {
    let mut s = Sim::settled(seed);
    s.input(Input::Tray(MenuId::Auto));
    assert!(s.w().pet.auto);
    s.run(60.0);
    let distinct: std::collections::HashSet<_> = s.clips.iter().collect();
    assert!(distinct.len() >= 5, "{:?}", s.clips);
    let x = s.w().pet.x;
    assert!((0.0..=SCREEN.w).contains(&x), "x {x}");
    s.input(Input::Tray(MenuId::Auto));
    assert!(!s.w().pet.auto);
    assert!(s.until(10.0, Sim::at_home), "{:?}", s.clips);
}

#[test]
fn right_click_asks_for_the_menu_and_a_pick_runs() {
    let mut s = Sim::settled(17);
    let (x, y) = s.body();
    s.input(Input::RightClick { x, y });
    let menu = s.b.take_out().menu.expect("a menu");
    assert!(menu.items.len() >= 7);
    s.input(Input::Menu(MenuId::Sleep));
    assert_eq!(s.w().pet.action, Action::Sleep);
    // Off the pup: no menu.
    s.input(Input::RightClick { x: 10.0, y: 10.0 });
    assert!(s.b.take_out().menu.is_none());
}

#[test]
fn the_menu_and_tray_test_letters_carry_the_time() {
    // MSG-3 / MSG-11: the test letter is a petEvent, stamped with the local time like any other.
    let mut s = Sim::settled(21);
    s.b.set_clock("07:05".into());
    s.input(Input::Menu(MenuId::Test));
    assert_eq!(s.w().pending.len(), 1);
    assert_eq!(s.w().pending[0].at, "07:05");
    assert!(s.until(25.0, |w| w.note.is_some()), "no note: {:?}", s.clips);
    s.run(0.3);
    assert_eq!(s.b.scene().note.expect("drawn").time, "07:05");
    s.b.set_clock("07:06".into());
    s.input(Input::Tray(MenuId::Test));
    let items = &s.w().note.as_ref().unwrap().items;
    assert_eq!((items.len(), items[1].at.as_str()), (2, "07:06"));
    // A shell event keeps the time the window layer stamped on it.
    let mut ev = PetEvent::letter("Mail", "Hi", "x");
    ev.at = "09:41".into();
    s.input(Input::Event(ev));
    assert_eq!(s.w().note.as_ref().unwrap().items[2].at, "09:41");
}

#[test]
fn a_held_ball_is_waited_for_followed_and_fetched_when_flung() {
    let mut s = Sim::settled(19);
    s.input(Input::Menu(MenuId::Ball));
    s.run(0.25);
    let b = *s.w().toy_of(ToyKind::Ball).unwrap();
    let (mut x, mut y) = (b.x, b.y);
    s.cursor = Some((x, y, true));
    s.input(Input::Down { x, y });
    assert!(s.b.pressing() && s.w().toy_of(ToyKind::Ball).unwrap().held);
    assert_eq!(s.b.cursor(), super::super::events::CursorShape::Grabbing);
    // Bring it to a spot over the floor and hold it there: the pup comes and waits under it.
    let (hx, hy) = (SCREEN.w * 0.5, SCREEN.floor_y - 160.0);
    for _ in 0..30 {
        x += (hx - x) / 10.0;
        y += (hy - y) / 10.0;
        s.cursor = Some((x, y, true));
        s.input(Input::Move { x, y });
        s.tick();
    }
    let waiting = |w: &World| w.pet.look_target.is_some() && w.pet.clip.as_ref().is_some_and(|c| c.name.starts_with("look"));
    for _ in 0..(8.0 / DT) as usize {
        if waiting(s.w()) {
            break;
        }
        s.input(Input::Move { x, y });
        s.tick();
    }
    assert!(waiting(s.w()), "not waiting under the ball: {:?}", s.clips);
    assert!((s.w().pet.x - x).abs() < 60.0, "waits at {} for {x}", s.w().pet.x);
    s.run(0.5);
    assert!(s.w().pet.look.p > 0.2, "looks up at it: {:?}", s.w().pet.look);
    // Carry it far away: the pup runs after it.
    s.clips.clear();
    for _ in 0..20 {
        x -= 35.0;
        s.cursor = Some((x, y, true));
        s.input(Input::Move { x, y });
        s.tick();
    }
    assert!(s.saw("turn") && s.w().pet.look_target.is_none(), "{:?}", s.clips);
    assert!(s.until(2.0, |w| w.pet.clip.as_ref().is_some_and(|c| c.name == "run")), "{:?}", s.clips);
    // Fling it right and let go: thrown, fetched, brought back.
    for _ in 0..3 {
        x += 25.0;
        y -= 10.0;
        s.input(Input::Move { x, y });
        s.tick();
    }
    s.cursor = Some((x, y, false));
    s.input(Input::Up);
    let b = *s.w().toy_of(ToyKind::Ball).unwrap();
    assert!(!b.held && b.vx > 500.0 && b.vy < 0.0, "{b:?}");
    assert_eq!(s.w().pet.action, Action::Fetch);
    assert!(s.until(25.0, |w| w.toy_of(ToyKind::Ball).is_some_and(|t| t.mouth)), "{:?}", s.clips);
    assert!(s.until(25.0, Sim::at_home), "{:?}", s.clips);
}

#[test]
fn resize_and_goodbye_while_carried() {
    let mut s = Sim::settled(20);
    s.input(Input::Screen(Screen { w: 1280.0, h: 720.0, floor_y: 680.0 }));
    assert!(s.w().pet.x <= 1280.0 - 60.0 && s.w().pet.y == 680.0);
    s.run(1.0);
    let (x0, y0) = s.body();
    s.input(Input::Down { x: x0, y: y0 });
    for k in 1..=30 {
        let y = y0 - 10.0 * k as f64;
        s.input(Input::Move { x: x0, y });
        s.tick();
    }
    assert!(s.w().pet.carry.is_some());
    // O-3: goodbye releases (a drop); the landing replaces the run-off and the 7 s timer quits.
    s.input(Input::Goodbye);
    assert!(s.w().pet.carry.is_none() && s.w().pet.leaving);
    let mut quit_at = None;
    for _ in 0..(9.0 / DT) as usize {
        s.tick();
        if s.quit {
            quit_at = Some(s.now);
            break;
        }
    }
    assert!(quit_at.is_some(), "no quit: {:?}", s.clips);
}
