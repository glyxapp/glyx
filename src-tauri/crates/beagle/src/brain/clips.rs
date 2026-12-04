//! Clip engine and actions (clips.md §3-§10, §13, §14): `play`, `next`, `crossfade`,
//! `currentFrame`, `holdSheet`, the queue's `fn` steps, `plan(action)`, `doAction`, entrance,
//! goodbye, the head tilt while wagging and the procedural hop.
//! Owner: task CLIPS. Other areas call the `pub fn`s below; their signatures are fixed.

use super::super::scene::{FxKind, Name};
use super::auto;
use super::input;
use super::math;
use super::notes;
use super::petting;
use super::planner::Planner;
use super::state::{
    sign, Action, Clip, ClipItem, FaceSrc, Frame, Hop, Item, Posture, Step, Target, View, World, FADE,
};
use super::toys;

// ---------------------------------------------------------------------------------------------
// Clip tables (CLIPS-25..28).

/// CLIPS-25 `ENDS[c]`: posture after forward / reverse play. None: posture unchanged.
fn ends(c: &str) -> Option<[Posture; 2]> {
    use Posture::*;
    Some(match c {
        "rollover" | "sleep" | "roll" | "chew" | "fallasleep" => [Lie, Lie],
        "sitdown" => [Sit, Stand],
        "liedown" => [Lie, Sit],
        "bonedown" | "lift" | "walk" | "run" | "sniff" | "turn" | "jump" | "dig" | "eat" | "idle" | "playbow" | "b_dig"
        | "b_eat" | "b_idle" | "b_sniff" | "b_walk" => [Stand, Stand],
        "wag" | "yawn" | "tilt" | "b_tilt0" | "b_tilt1" | "b_tilt2" | "b_tilt3" | "tiltshut" => [Sit, Sit],
        _ => return None,
    })
}

/// CLIPS-26 `MIRROR`: clips drawn with the live `pet.face`; all others draw at +1 unless the item
/// gives a `face`.
fn mirror(c: &str) -> bool {
    matches!(
        c,
        "walk" | "run" | "sniff" | "turn" | "dig" | "eat" | "idle" | "b_dig" | "b_eat" | "b_idle" | "b_sniff" | "b_walk" | "bonedown"
    )
}

/// CLIPS-27 `BRIDGE[c]`: view at the bridge's start / end.
fn bridge(c: &str) -> Option<[View; 2]> {
    match c {
        "b_dig" | "b_eat" | "b_idle" => Some([View::Front, View::Side]),
        "b_sniff" | "b_walk" => Some([View::Side, View::Side]),
        _ => None,
    }
}

/// CLIPS-28 `SIDE`: clips that leave it side-on.
fn side_clip(c: &str) -> bool {
    matches!(c, "walk" | "run" | "sniff" | "dig" | "eat" | "idle" | "bonedown")
}

/// CLIPS-73 `TILT_PATH`: (sheet, frame, seconds), 2.52 s in all.
pub const TILT_PATH: [(Name, usize, f64); 18] = [
    ("b_tilt0", 0, 0.10),
    ("b_tilt0", 1, 0.09),
    ("b_tilt1", 0, 0.08),
    ("b_tilt1", 1, 0.08),
    ("b_tilt2", 0, 0.08),
    ("b_tilt2", 1, 0.08),
    ("tilt", 2, 0.70),
    ("b_tilt3", 1, 0.035),
    ("tiltshut", 0, 0.08),
    ("b_tilt3", 1, 0.045),
    ("b_tilt3", 0, 0.04),
    ("tilt", 2, 0.60),
    ("b_tilt2", 1, 0.08),
    ("b_tilt2", 0, 0.08),
    ("b_tilt1", 1, 0.08),
    ("b_tilt1", 0, 0.08),
    ("b_tilt0", 1, 0.09),
    ("b_tilt0", 0, 0.10),
];

/// Hop length in s (CLIPS-80).
const HOP_DUR: f64 = 0.6;
/// Default hop height, u (CLIPS-80).
const HOP_H: f64 = 75.0;

// ---------------------------------------------------------------------------------------------
// The engine.

/// `play(it)` (CLIPS-30, HOLD-2/3): starts a clip item now. Returns false when its anim (after the
/// hold-sheet swap) does not exist: the item is skipped and the CALLER continues with the queue
/// (CLIPS-30.1; `next` loops instead of recursing, O-10). Emits S-1/S-2/S-3 and the after-run
/// dissolve (CLIPS-30.3/4).
///
/// Also skipped (false): an item whose resolved seq is empty (a bad `range` / `seq`), which the
/// page would play as an `undefined` frame; native would index out of bounds.
pub fn play(w: &mut World, it: ClipItem) -> bool {
    // 1. sheet / anim
    let sheet = hold_sheet(w, it.c);
    let meta = w.meta.clone();
    let Some(a) = meta.anim(sheet) else { return false };
    // 5. (computed early so an empty one is skipped before any side effect; no state is read)
    let mut seq: Vec<usize> = match (&it.seq, it.range) {
        (Some(s), _) => s.clone(),
        (None, Some((lo, hi))) => {
            let end = (hi + 1).min(a.seq.len());
            a.seq.get(lo.min(end)..end).unwrap_or(&[]).to_vec()
        }
        (None, None) => a.seq.clone(),
    };
    if it.reverse {
        seq.reverse();
    }
    if it.hold {
        seq = seq.last().map(|&f| vec![f]).unwrap_or_default();
    }
    if seq.is_empty() {
        return false;
    }
    // 2. S-1 / S-2
    if it.c == "jump" {
        if w.chance(0.5) {
            w.sound("yip", 0.5, 1.03, 0.0);
        }
    } else if it.c == "playbow" {
        w.sound("yip", 0.5, 1.03, 0.35);
        if w.chance(0.4) {
            w.sound("yip", 0.4, 1.04, 0.7);
        }
    }
    // 3. S-3: out of breath after a run (the pant bed's length rides in `vol`).
    let from_run = w.pet.clip.as_ref().is_some_and(|c| c.name == "run") && it.c != "run";
    if from_run {
        let s = w.rnd(2.5, 4.0);
        w.sound("pant_bed", s, 1.0, 0.0);
    }
    // 4. cross-fade from the outgoing frame
    if let Some(f) = it.fade.filter(|&f| f > 0.0) {
        crossfade(w, f);
    } else if from_run {
        crossfade(w, 0.1);
    }
    // 6. the clip record
    let rate = it.rate.filter(|&r| r != 0.0 && !r.is_nan()).unwrap_or(1.0);
    let clip = Clip {
        name: it.c,
        sheet: if sheet != it.c { Some(sheet) } else { None },
        seq,
        looped: it.looped.unwrap_or(a.looped),
        dur: it.dur.unwrap_or(f64::INFINITY),
        moves: it.moves.unwrap_or(0.0),
        to: it.to,
        reach: it.reach,
        fast: it.fast.filter(|&f| f != 0.0).unwrap_or(1.0),
        rate,
        face: it.face.or(if mirror(it.c) { None } else { Some(1.0) }),
        v: 0.0,
        ph: 0.0,
        tilt_at: None,
        hop: None,
        snd_k: None,
    };
    // 7.
    w.pet.t = 0.0;
    w.pet.frame = clip.seq[0];
    w.pet.clip = Some(clip);
    // 8. posture at clip START (CLIPS-31)
    if let Some(e) = ends(it.c) {
        w.pet.posture = e[usize::from(it.reverse)];
    }
    // 9. view
    w.pet.view = if it.c == "turn" {
        if it.reverse {
            View::Front
        } else {
            View::Side
        }
    } else if let Some(b) = bridge(it.c) {
        b[usize::from(!it.reverse)]
    } else if side_clip(it.c) {
        View::Side
    } else {
        View::Front
    };
    true
}

/// `next()` (CLIPS-33/34), iterative: pops items, runs `Fn` steps (`run_step`), starts hops
/// (`start_hop`), plays clips (skipping missing ones); an empty queue -> `auto::auto_next` when
/// `pet.auto`, else `do_action(Home, false)`. O-10: a loop, not recursion.
pub fn next(w: &mut World) {
    loop {
        match w.pet.queue.pop_front() {
            None => {
                if w.pet.auto {
                    auto::auto_next(w);
                } else {
                    do_action(w, Action::Home, false);
                }
                return;
            }
            Some(Item::Fn(s)) => run_step(w, s),
            Some(Item::Hop { h, fx }) => {
                // `startHop` without a lift sheet skips the item (CLIPS-80): keep popping here.
                if w.meta.anim("lift").is_some() {
                    start_hop(w, h, fx);
                    return;
                }
            }
            Some(Item::Clip(c)) => {
                if play(w, c) {
                    return;
                }
            }
        }
    }
}

/// Evaluates a `toSide` face source when its step runs (CLIPS-40, CLIPS-44).
fn eval_face(w: &World, f: FaceSrc) -> f64 {
    let or = |s: f64, d: f64| if s != 0.0 { s } else { d };
    match f {
        FaceSrc::Num(v) => v,
        FaceSrc::X(x) => or(sign(x - w.pet.x), w.pet.face),
        // The toy is gone (dismissed letter): keep the face.
        FaceSrc::Toy(t) => match w.toy(t) {
            Some(toy) => or(sign(toy.x - w.pet.x), w.pet.face),
            None => w.pet.face,
        },
        FaceSrc::Door => or(sign(door_x(w) - w.pet.x), 1.0),
    }
}

/// Runs one `fn` queue step (CLIPS-21 `fn`, Step docs in state.rs). Never calls `next()`.
pub fn run_step(w: &mut World, s: Step) {
    match s {
        Step::Face(f) => w.pet.face = eval_face(w, f),
        Step::FaceFade(f) => {
            let old = w.pet.face;
            w.pet.face = eval_face(w, f);
            if w.pet.face != old {
                crossfade(w, FADE);
            }
        }
        // CLIPS-50.2, S-5
        Step::Arrived => {
            w.pet.offscreen = false;
            w.sound("yip", 0.4, 1.05, 0.0);
        }
        // CLIPS-51.1, S-6
        Step::Wave => {
            w.pet.offscreen = true;
            w.sound("yip", 0.3, 0.95, 0.0);
            let (x, y) = (w.pet.x, w.pet.y - 210.0 * w.pet.scale);
            w.fx(FxKind::Heart, "👋", x, y);
        }
        Step::Quit => quit_now(w),
        Step::Cheer => cheer(w),
        // S-4
        Step::Whine => w.sound("whine", 0.4, 1.04, 0.0),
        // CLIPS-63 / CAR-20: `since` NOT reset (O-8).
        Step::Home => w.pet.action = Action::Home,
        Step::Reached(t) => toys::reached(w, t),
        Step::MouthOn(t) => toys::mouth_on(w, t),
        Step::MouthOff(t) => toys::mouth_off(w, t),
        Step::ShowNotes => notes::show_notes(w),
        Step::WaitLook(t) => toys::wait_look(w, t),
        Step::AskMore => petting::ask_more(w),
    }
}

/// `crossfade(sec)` (CLIPS-35): snapshot `current_frame()` into `pet.prev`, `fade = fade_dur = sec`.
pub fn crossfade(w: &mut World, sec: f64) {
    if let Some(f) = current_frame(w) {
        w.pet.prev = Some(f);
        w.pet.fade = sec;
        w.pet.fade_dur = sec;
    }
}

/// `currentFrame()` (CLIPS-35): `{clip.sheet ?? clip.name, pet.frame, clip.face ?? pet.face}`.
pub fn current_frame(w: &World) -> Option<Frame> {
    w.pet.clip.as_ref().map(|c| Frame { sheet: c.sheet(), i: w.pet.frame, face: c.face.unwrap_or(w.pet.face) })
}

/// `holdSheet(c)` (CLIPS-36, HOLD-1/2): the hold sheet for `c` while a toy is in the mouth
/// (`toys::held_toy`) and that sheet exists, else `c`.
pub fn hold_sheet(w: &World, c: Name) -> Name {
    let Some(t) = toys::held_toy(w) else { return c };
    toys::HOLD
        .iter()
        .find(|(plain, kind, _)| *plain == c && *kind == t.kind)
        .map(|&(_, _, h)| h)
        .filter(|h| w.meta.has_sheet(h))
        .unwrap_or(c)
}

/// The invisible house's door x (CLIPS-44, O-2 kept): `house.x + house.w * 0.12` with
/// `house.w = 300 * sc` (nothing is drawn natively, so the post-draw width applies from the start).
fn door_x(w: &World) -> f64 {
    w.house_x + 300.0 * w.sc() * 0.12
}

/// The live x of a gait target (CLIPS-21 `to`): fixed, `toys::mouth_over_x`, or the door
/// (CLIPS-44). A `MouthOver` toy that no longer exists: `pet.x` (arrives at once).
pub fn target_x(w: &World, t: &Target) -> f64 {
    match *t {
        Target::X(x) => x,
        Target::MouthOver(r) => toys::mouth_over_x(w, r),
        Target::Door => door_x(w),
    }
}

/// `b_<gait>` bridge sheet names (CLIPS-45 / 45b).
fn bridge_of(a: Action) -> Name {
    match a {
        Action::Walk => "b_walk",
        Action::Run => "b_run",
        Action::Sniff => "b_sniff",
        Action::Dig => "b_dig",
        Action::Eat => "b_eat",
        _ => "b_idle",
    }
}

fn clip_of(a: Action) -> Name {
    match a {
        Action::Walk => "walk",
        Action::Run => "run",
        Action::Sniff => "sniff",
        Action::Dig => "dig",
        Action::Eat => "eat",
        _ => "idle",
    }
}

/// `plan(action)` (CLIPS-41..45f) from the current posture / view, via `planner::Planner`.
/// Non-plannable actions return an empty plan.
pub fn plan(w: &mut World, a: Action) -> Vec<Item> {
    let mut p = Planner::new(w);
    let d = auto::len_or;
    match a {
        // CLIPS-41
        Action::Home => {
            p.sit();
            let mut it = ClipItem::new("wag").looped(true).fade(FADE);
            if w.pet.auto {
                it = it.dur(d(w, Action::Home, super::state::AUTO_SIT));
            }
            p.clip(it);
        }
        // CLIPS-42
        Action::Look => {
            p.front();
            p.clip(ClipItem::new("lookside").looped(true));
        }
        // CLIPS-43
        Action::Lie => {
            p.lie();
            p.clip(ClipItem::new("liedown").hold().dur(d(w, Action::Lie, 5.0)));
        }
        Action::Sleep => {
            p.lie();
            p.clip(ClipItem::new("liedown").hold().dur(0.4));
            p.fall_asleep(d(w, Action::Sleep, 10.0));
        }
        // CLIPS-44 (O-2: the invisible house, kept)
        Action::House => {
            p.side(FaceSrc::Door);
            p.clip(ClipItem::new("walk").to(Target::Door, 8.0).dur(30.0));
            p.lie();
            p.fall_asleep(d(w, Action::House, 14.0));
        }
        // CLIPS-45
        Action::Walk | Action::Run | Action::Sniff => {
            let (b, c) = (bridge_of(a), clip_of(a));
            let turn = w.meta.has_sheet("turn");
            let br = w.meta.has_sheet(b) && p.v != View::Side && turn;
            p.side(FaceSrc::Num(w.pet.face));
            if br {
                p.clip(ClipItem::new(b));
            }
            let fb = match a {
                Action::Walk => 6.0,
                Action::Run => 3.5,
                _ => 4.0,
            };
            let mut it = ClipItem::new(c).looped(true).dur(d(w, a, fb)).moves(1.0);
            if !turn {
                it = it.fade(FADE);
            }
            p.clip(it);
            if br {
                p.clip(ClipItem::new(b).reverse().fade(0.1));
            }
            p.front();
        }
        // CLIPS-45b: the planner's V is not updated.
        Action::Dig | Action::Eat | Action::Idle => {
            let (b, c) = (bridge_of(a), clip_of(a));
            p.stand();
            let br = w.meta.has_sheet(b) && p.v == View::Front;
            if br {
                p.clip(ClipItem::new(b));
            }
            let fb = match a {
                Action::Dig => 3.5,
                _ => 4.0,
            };
            let mut it = ClipItem::new(c).dur(d(w, a, fb));
            if !br {
                it = it.fade(FADE);
            }
            p.clip(it);
            p.clip(if br {
                ClipItem::new(b).reverse().fade(0.12)
            } else {
                ClipItem::new("sitdown").reverse().hold().fade(FADE).dur(0.2)
            });
        }
        // CLIPS-45c (jump sheet present: no hop fallback)
        Action::Jump => {
            p.stand();
            p.front();
            p.clip(ClipItem::new("jump").looped(false));
        }
        // CLIPS-45d
        Action::Happy => {
            p.stand();
            p.front();
            p.push(Item::Fn(Step::Cheer));
            p.clip(ClipItem::new("jump").looped(false));
            p.push(Item::Fn(Step::Cheer));
            p.clip(ClipItem::new("jump").looped(false));
            p.push(Item::Fn(Step::Whine));
        }
        // CLIPS-45e
        Action::Yawn => {
            p.sit();
            p.clip(ClipItem::new("yawn").fade(FADE));
        }
        // CLIPS-45f roll has no Action (unreachable); fetch / carry / fall / land / leave / ball are
        // not plannable.
        _ => {}
    }
    p.into_queue()
}

/// `doAction(action, manual)` (CLIPS-46): autoplay off when manual, `toys::drop_toys`, reset
/// action / petting / enjoy / look_target / since, queue = plan, `next()`.
pub fn do_action(w: &mut World, a: Action, manual: bool) {
    if manual {
        set_auto(w, false);
    }
    toys::drop_toys(w);
    w.pet.action = a;
    w.pet.petting = false;
    w.pet.enjoy = false;
    w.pet.look_target = None;
    w.pet.since = 0.0;
    let q = plan(w, a);
    w.pet.queue = q.into();
    next(w);
}

/// `setAuto(on)` (CLIPS-89a), the flag only (the menu's queue handling is input's).
pub fn set_auto(w: &mut World, on: bool) {
    w.pet.auto = on;
}

/// `entrance()` (CLIPS-50): run in from the right edge, turn front, sit, wag. O-11: `home = 0.82 W`
/// is always right of centre, so it always comes from the right (faithful).
pub fn entrance(w: &mut World) {
    let ww = w.screen.w;
    let home = ww * 0.82;
    let from = if home > ww / 2.0 { 1.0 } else { -1.0 };
    let pet = &mut w.pet;
    pet.x = if from > 0.0 { ww + 90.0 } else { -90.0 };
    pet.y = w.screen.floor_y;
    pet.posture = Posture::Stand;
    pet.view = View::Side;
    pet.face = -from;
    pet.offscreen = true;
    pet.action = Action::Home;
    let reach = 6.0 * w.pet.scale;
    let mut p = Planner::new(w);
    p.clip(ClipItem::new("run").looped(true).to(Target::X(home), reach).dur(12.0).fast(1.8));
    p.push(Item::Fn(Step::Arrived));
    p.front();
    p.sit();
    p.clip(ClipItem::new("wag").looped(true).fade(FADE));
    w.pet.queue = p.into_queue().into();
    next(w);
}

/// `goodbye()` (CLIPS-51): leave by the nearer edge, then `Step::Quit`; arms `w.quit_at = now + 7000`.
/// Closes nothing itself (the menu is the window's); calls `input::release`, `notes::dismiss_notes`,
/// `toys::drop_toys`. O-3 faithful: airborne, the landing replaces the queue and the 7 s timer quits.
pub fn goodbye(w: &mut World) {
    if w.pet.leaving {
        return;
    }
    w.pet.leaving = true;
    set_auto(w, false);
    if w.note.is_some() {
        notes::dismiss_notes(w);
    }
    input::release(w);
    w.pet.petting = false;
    w.pet.enjoy = false;
    w.pet.pet = None;
    w.pet.look_target = None;
    toys::drop_toys(w);
    let ww = w.screen.w;
    let dir = if w.pet.x > ww / 2.0 { 1.0 } else { -1.0 };
    let mut p = Planner::new(w);
    p.side(FaceSrc::Num(dir));
    p.scale_rates(1.4);
    p.push(Item::Fn(Step::Wave));
    let to = if dir > 0.0 { ww + 120.0 } else { -120.0 };
    p.clip(ClipItem::new("run").looped(true).to(Target::X(to), 6.0).dur(8.0).fast(2.0));
    p.push(Item::Fn(Step::Quit));
    w.pet.action = Action::Leave;
    w.pet.queue = p.into_queue().into();
    next(w);
    w.quit_at = Some(w.now + 7000.0);
}

/// `quitNow`: `w.out.quit = true`.
pub fn quit_now(w: &mut World) {
    w.out.quit = true;
}

/// `startHop(it)` (CLIPS-80): the lift clip with a hop record; no crossfade, no ENDS lookup.
/// Without a lift sheet the page skips the item (`next()`); `next` checks that itself first.
pub fn start_hop(w: &mut World, h: Option<f64>, fx: bool) {
    let Some(seq) = w.meta.anim("lift").map(|a| a.seq.clone()) else {
        next(w);
        return;
    };
    // `it.h || 75`
    let h = h.filter(|&v| v != 0.0 && !v.is_nan()).unwrap_or(HOP_H);
    w.pet.clip = Some(Clip {
        name: "lift",
        sheet: None,
        seq,
        looped: false,
        dur: f64::INFINITY,
        moves: 0.0,
        to: None,
        reach: 0.0,
        fast: 1.0,
        rate: 1.0,
        face: Some(1.0),
        v: 0.0,
        ph: 0.0,
        tilt_at: None,
        hop: Some(Hop { dur: HOP_DUR, h, fx, done: false }),
        snd_k: None,
    });
    w.pet.t = 0.0;
    w.pet.frame = 0;
    w.pet.posture = Posture::Stand;
    w.pet.view = View::Front;
}

/// `hopStep(c)` (CLIPS-81), update step 17: crouch, parabola, land; one heart past the top.
pub fn hop_step(w: &mut World) {
    let Some(c) = w.pet.clip.as_ref() else { return };
    let Some(hop) = c.hop else { return };
    let ph = w.pet.t / hop.dur;
    let k_max = 16.min(c.seq.len().saturating_sub(1)) as f64;
    if ph >= 1.0 {
        w.pet.hop_y = 0.0;
        w.pet.hop_s = 1.0;
        next(w);
        return;
    }
    if ph < 0.16 {
        w.pet.hop_y = 0.0;
        w.pet.hop_s = 1.0 - 0.14 * math::sin(std::f64::consts::PI * ph / 0.16);
        w.pet.frame = 0;
        return;
    }
    if ph > 0.86 {
        w.pet.hop_y = 0.0;
        w.pet.hop_s = 1.0 - 0.12 * math::sin(std::f64::consts::PI * (ph - 0.86) / 0.14);
        w.pet.frame = 0;
        return;
    }
    let a = (ph - 0.16) / 0.7;
    let s = math::sin(std::f64::consts::PI * a);
    w.pet.hop_y = 4.0 * hop.h * a * (1.0 - a) * w.sc();
    w.pet.hop_s = 1.0 + 0.07 * s;
    w.pet.frame = super::state::js_round(k_max * s) as usize;
    if hop.fx && !hop.done && a > 0.45 {
        if let Some(h) = w.pet.clip.as_mut().and_then(|c| c.hop.as_mut()) {
            h.done = true;
        }
        let text = if w.chance(0.5) { "♥" } else { "✦" };
        let x = w.pet.x + w.rnd(-40.0, 40.0);
        let y = w.pet.y - w.pet.hop_y - 170.0 * w.pet.scale;
        w.fx(FxKind::Heart, text, x, y);
    }
}

/// `tiltDue(c, k, n)` (CLIPS-72/73), update step 23: true when it started the tilt path.
pub fn tilt_due(w: &mut World, k: usize, n: usize) -> bool {
    if !w.meta.has_sheet("tilt")
        || !w.meta.has_sheet("b_tilt3")
        || w.pet.petting
        || !w.pet.queue.is_empty()
        || w.pet.action != Action::Home
    {
        return false;
    }
    let t = w.pet.t;
    let Some(c) = w.pet.clip.as_ref() else { return false };
    let (tilt_at, dur) = (c.tilt_at, c.dur);
    let tilt_at = match tilt_at {
        Some(v) => v,
        None => {
            let v = w.rnd(5.0, 11.0);
            if let Some(c) = w.pet.clip.as_mut() {
                c.tilt_at = Some(v);
            }
            v
        }
    };
    if t < tilt_at || n == 0 || !k.is_multiple_of(n) {
        return false;
    }
    let left = if dur == f64::INFINITY { None } else { Some(dur - t) };
    if left.is_some_and(|l| l < 4.0) {
        return false;
    }
    let shut = w.meta.has_sheet("tiltshut");
    let mut steps = TILT_PATH.iter().map(|&(s, i, d)| {
        let (s, i) = if s == "tiltshut" && !shut { ("tilt", 3) } else { (s, i) };
        ClipItem::new(s).seq(vec![i]).dur(d).rate(100.0)
    });
    let Some(first) = steps.next() else { return false };
    let mut q: Vec<Item> = steps.map(Item::Clip).collect();
    let mut wag = ClipItem::new("wag").looped(true).fade(0.06);
    wag.dur = left;
    q.push(Item::Clip(wag));
    w.pet.queue = q.into();
    play(w, first.fade(0.06));
    true
}

/// `fx` helper for the happy cheer (CLIPS-45d): 3 glyphs ♥ ✦ ♥.
pub fn cheer(w: &mut World) {
    for i in 0..3 {
        let text = if i % 2 == 1 { "✦" } else { "♥" };
        let x = w.pet.x + w.rnd(-40.0, 40.0);
        let y = w.pet.y - w.rnd(150.0, 200.0) * w.pet.scale;
        w.fx(FxKind::Heart, text, x, y);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    use super::super::super::meta::Meta;
    use super::super::super::scene::{FixedMeasure, Screen, ToyKind};
    use super::super::state::Toy;

    fn world() -> World {
        let meta = Arc::new(Meta::parse(include_str!("../../../testdata/beagle/beagle.json")).unwrap());
        World::new(meta, Screen { w: 1920.0, h: 1080.0, floor_y: 1030.0 }, Box::new(FixedMeasure), 1)
    }

    /// `name[-][@rate]` per item, for compact expansion checks.
    fn names(q: &[Item]) -> Vec<String> {
        q.iter()
            .map(|i| match i {
                Item::Clip(c) => {
                    let mut s = c.c.to_string();
                    if c.reverse {
                        s.push('-');
                    }
                    if let Some(r) = c.rate {
                        s += &format!("@{r}");
                    }
                    s
                }
                Item::Fn(Step::Face(_)) => "face".into(),
                Item::Fn(Step::FaceFade(_)) => "facefade".into(),
                Item::Fn(s) => format!("{s:?}"),
                Item::Hop { .. } => "hop".into(),
            })
            .collect()
    }

    fn clip_at(q: &[Item], i: usize) -> &ClipItem {
        match &q[i] {
            Item::Clip(c) => c,
            other => panic!("not a clip: {other:?}"),
        }
    }

    #[test]
    fn expansions_clips_47() {
        let mut w = world();
        // sit / front
        let q = plan(&mut w, Action::Home);
        assert_eq!(names(&q), ["wag"]);
        let c = clip_at(&q, 0);
        assert_eq!((c.looped, c.fade, c.dur), (Some(true), Some(0.15), None));

        let q = plan(&mut w, Action::Walk);
        assert_eq!(names(&q), ["sitdown-@2.6", "face", "turn@3", "b_walk", "walk", "b_walk-", "turn-@3"]);
        let g = clip_at(&q, 4);
        assert_eq!((g.looped, g.moves, g.dur, g.fade), (Some(true), Some(1.0), Some(6.0), None));
        assert_eq!(clip_at(&q, 5).fade, Some(0.1));

        let q = plan(&mut w, Action::Sleep);
        assert_eq!(names(&q), ["liedown@1.25", "liedown", "fallasleep@0.9", "sleep", "fallasleep-@1.3"]);
        assert!(clip_at(&q, 1).hold);
        assert_eq!(clip_at(&q, 1).dur, Some(0.4));
        assert_eq!(clip_at(&q, 3).dur, Some(10.0));

        // stand / front (after any gait): run has no bridge.
        w.pet.posture = Posture::Stand;
        let q = plan(&mut w, Action::Run);
        assert_eq!(names(&q), ["face", "turn@3", "run", "turn-@3"]);

        let q = plan(&mut w, Action::Dig);
        assert_eq!(names(&q), ["b_dig", "dig", "b_dig-"]);
        assert_eq!(clip_at(&q, 2).fade, Some(0.12));

        let q = plan(&mut w, Action::Happy);
        assert_eq!(names(&q), ["Cheer", "jump", "Cheer", "jump", "Whine"]);

        // side-on dig: no bridge, a fade in and the sitdown-hold out.
        w.pet.view = View::Side;
        let q = plan(&mut w, Action::Idle);
        assert_eq!(names(&q), ["idle", "sitdown-"]);
        assert_eq!(clip_at(&q, 0).fade, Some(FADE));
        assert!(clip_at(&q, 1).hold);

        // auto lengths
        w.pet.auto = true;
        w.pet.auto_len = Some((Action::Home, 2.5));
        w.pet.posture = Posture::Sit;
        w.pet.view = View::Front;
        let q = plan(&mut w, Action::Home);
        assert_eq!(clip_at(&q, 0).dur, Some(2.5));
        assert!(plan(&mut w, Action::Fetch).is_empty());
    }

    #[test]
    fn house_walks_to_the_door() {
        let mut w = world();
        w.house_x = 268.8;
        let q = plan(&mut w, Action::House);
        assert_eq!(
            names(&q),
            ["sitdown-@2.6", "face", "turn@3", "walk", "turn-@3", "sitdown@2.6", "liedown@1.25", "fallasleep@0.9", "sleep", "fallasleep-@1.3"]
        );
        assert_eq!(clip_at(&q, 3).to, Some(Target::Door));
        assert!((target_x(&w, &Target::Door) - (268.8 + 15.0)).abs() < 1e-9);
    }

    #[test]
    fn play_sets_posture_view_and_face() {
        let mut w = world();
        assert!(play(&mut w, ClipItem::new("sitdown").reverse().hold()));
        let c = w.pet.clip.as_ref().unwrap();
        assert_eq!(c.seq, vec![0]);
        assert_eq!((w.pet.frame, w.pet.posture, w.pet.view), (0, Posture::Stand, View::Front));
        assert_eq!(c.face, Some(1.0));

        assert!(play(&mut w, ClipItem::new("liedown").hold()));
        assert_eq!((w.pet.frame, w.pet.posture), (40, Posture::Lie));

        assert!(play(&mut w, ClipItem::new("turn").rate(3.0)));
        assert_eq!((w.pet.view, w.pet.posture), (View::Side, Posture::Stand));
        assert_eq!(w.pet.clip.as_ref().unwrap().face, None);
        assert!(play(&mut w, ClipItem::new("turn").reverse()));
        assert_eq!(w.pet.view, View::Front);
        assert_eq!(w.pet.frame, 31);

        assert!(play(&mut w, ClipItem::new("b_dig")));
        assert_eq!(w.pet.view, View::Side);
        assert!(play(&mut w, ClipItem::new("b_dig").reverse()));
        assert_eq!(w.pet.view, View::Front);
        assert!(play(&mut w, ClipItem::new("walk").looped(true)));
        assert_eq!(w.pet.view, View::Side);
        assert!(play(&mut w, ClipItem::new("wag")));
        assert_eq!((w.pet.view, w.pet.posture), (View::Front, Posture::Sit));

        // range + reverse
        assert!(play(&mut w, ClipItem::new("lift").reverse().range(9, 18).rate(4.2)));
        let c = w.pet.clip.as_ref().unwrap();
        assert_eq!(c.seq, (9..=18).rev().collect::<Vec<_>>());
        assert_eq!(c.rate, 4.2);
        // a missing anim is skipped without touching the clip
        assert!(!play(&mut w, ClipItem::new("roll")));
        assert_eq!(w.pet.clip.as_ref().unwrap().name, "lift");
    }

    #[test]
    fn play_after_run_dissolves_and_pants() {
        let mut w = world();
        assert!(play(&mut w, ClipItem::new("run").looped(true)));
        w.pet.frame = 3;
        assert!(play(&mut w, ClipItem::new("turn").reverse().rate(3.0)));
        assert_eq!(w.pet.fade, 0.1);
        assert_eq!(w.pet.prev.unwrap().sheet, "run");
        assert_eq!(w.pet.prev.unwrap().i, 3);
        assert_eq!(w.out.sounds.last().unwrap().name, "pant_bed");
        // an item fade wins over the after-run 0.1
        assert!(play(&mut w, ClipItem::new("run")));
        assert!(play(&mut w, ClipItem::new("wag").fade(0.06)));
        assert_eq!(w.pet.fade, 0.06);
    }

    #[test]
    fn hold_sheet_with_a_toy_in_the_mouth() {
        let mut w = world();
        w.toys.push(Toy {
            id: 1,
            kind: ToyKind::Ball,
            x: 0.0,
            y: 0.0,
            vx: 0.0,
            vy: 0.0,
            rot: 0.0,
            held: false,
            mouth: true,
            kicks: 0,
            nudges: 0,
            home: 0.0,
        });
        assert_eq!(hold_sheet(&w, "run"), "run_ball");
        assert_eq!(hold_sheet(&w, "walk"), "walk");
        assert!(play(&mut w, ClipItem::new("run").looped(true)));
        let c = w.pet.clip.as_ref().unwrap();
        assert_eq!((c.name, c.sheet, c.looped), ("run", Some("run_ball"), true));
        assert_eq!(current_frame(&w).unwrap().sheet, "run_ball");
    }

    #[test]
    fn entrance_runs_in_from_the_right() {
        let mut w = world();
        entrance(&mut w);
        assert_eq!(w.pet.x, 1920.0 + 90.0);
        assert_eq!(w.pet.face, -1.0);
        let c = w.pet.clip.as_ref().unwrap();
        assert_eq!(c.name, "run");
        assert_eq!(c.to, Some(Target::X(1920.0 * 0.82)));
        assert_eq!((c.reach, c.fast, c.dur), (1.5, 1.8, 12.0));
        assert_eq!(names(w.pet.queue.make_contiguous()), ["Arrived", "turn-@3", "sitdown@2.6", "wag"]);
        // the arrival step
        run_step(&mut w, Step::Arrived);
        assert!(!w.pet.offscreen);
        assert_eq!(w.out.sounds.last().unwrap().name, "yip");
    }

    #[test]
    fn face_steps() {
        let mut w = world();
        w.pet.x = 500.0;
        w.pet.face = 1.0;
        run_step(&mut w, Step::Face(FaceSrc::X(100.0)));
        assert_eq!(w.pet.face, -1.0);
        run_step(&mut w, Step::Face(FaceSrc::X(500.0)));
        assert_eq!(w.pet.face, -1.0);
        w.house_x = 900.0;
        run_step(&mut w, Step::Face(FaceSrc::Door));
        assert_eq!(w.pet.face, 1.0);
        // gone toy: keep the face
        run_step(&mut w, Step::Face(FaceSrc::Toy(super::super::state::ToyRef { kind: ToyKind::Letter, id: 9 })));
        assert_eq!(w.pet.face, 1.0);
        // FaceFade dissolves only on a change
        play(&mut w, ClipItem::new("walk"));
        run_step(&mut w, Step::FaceFade(FaceSrc::Num(1.0)));
        assert!(w.pet.prev.is_none());
        run_step(&mut w, Step::FaceFade(FaceSrc::Num(-1.0)));
        // the page dissolves AFTER the face changed, so the snapshot carries the new face
        assert_eq!(w.pet.prev.unwrap().face, -1.0);
        assert_eq!(w.pet.fade, FADE);
    }

    #[test]
    fn tilt_path_and_tilt_due() {
        let total: f64 = TILT_PATH.iter().map(|s| s.2).sum();
        assert!((total - 2.52).abs() < 1e-9);
        let mut w = world();
        play(&mut w, ClipItem::new("wag").looped(true).fade(FADE));
        w.pet.clip.as_mut().unwrap().tilt_at = Some(6.0);
        w.pet.t = 5.0;
        assert!(!tilt_due(&mut w, 0, 14));
        w.pet.t = 7.0;
        assert!(!tilt_due(&mut w, 3, 14));
        assert!(tilt_due(&mut w, 28, 14));
        let c = w.pet.clip.as_ref().unwrap();
        assert_eq!((c.name, c.seq.clone(), c.dur, c.rate), ("b_tilt0", vec![0], 0.10, 100.0));
        assert_eq!(w.pet.fade, 0.06);
        assert_eq!(w.pet.queue.len(), 18);
        let Some(Item::Clip(last)) = w.pet.queue.back() else { panic!() };
        assert_eq!((last.c, last.dur, last.fade), ("wag", None, Some(0.06)));
        // a finite wag with < 4 s left does not tilt
        w.pet.queue.clear();
        play(&mut w, ClipItem::new("wag").looped(true).dur(10.0));
        w.pet.clip.as_mut().unwrap().tilt_at = Some(5.0);
        w.pet.t = 6.5;
        assert!(!tilt_due(&mut w, 0, 14));
    }

    #[test]
    fn hop_arc() {
        let mut w = world();
        start_hop(&mut w, None, true);
        assert_eq!(w.pet.clip.as_ref().unwrap().hop.unwrap().h, 75.0);
        w.pet.t = 0.6 * (0.16 + 0.35);
        hop_step(&mut w);
        // peak: 75 u at a = 0.5
        assert!((w.pet.hop_y - 75.0 * w.sc()).abs() < 1e-9);
        assert_eq!(w.pet.frame, 16);
        assert!(w.pet.clip.as_ref().unwrap().hop.unwrap().done);
        assert_eq!(w.fx.len(), 1);
        w.pet.t = 0.05;
        hop_step(&mut w);
        assert_eq!((w.pet.hop_y, w.pet.frame), (0.0, 0));
        assert!(w.pet.hop_s < 1.0);
    }
}
