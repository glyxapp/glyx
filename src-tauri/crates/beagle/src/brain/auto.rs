//! Autoplay (clips.md §16, CLIPS-85..88): weights, follow-up boosts, drawn lengths, the pick.
//! Owner: task CLIPS.

use super::clips;
use super::state::{Action, World};
use super::toys;

/// `AUTO_W` (CLIPS-85), in the page's iteration order (the roulette depends on it). No bone;
/// `ball` and `house` kept (O-2 faithful).
pub const AUTO_W: [(Action, f64); 14] = [
    (Action::Walk, 4.0),
    (Action::Sniff, 2.5),
    (Action::Home, 3.0),
    (Action::Lie, 1.5),
    (Action::Sleep, 1.0),
    (Action::Yawn, 1.5),
    (Action::Idle, 2.0),
    (Action::Happy, 1.2),
    (Action::Run, 1.5),
    (Action::Jump, 1.0),
    (Action::Eat, 1.0),
    (Action::Dig, 1.0),
    (Action::Ball, 1.3),
    (Action::House, 0.5),
];

/// `AUTO_NEXT[last][a]` (CLIPS-85): follow-up multiplier, 1 when not listed.
pub fn auto_next_k(last: Option<Action>, a: Action) -> f64 {
    use Action::*;
    let Some(last) = last else { return 1.0 };
    match (last, a) {
        (Sleep, Yawn) => 4.0,
        (Sleep, Happy) => 1.5,
        (House, Yawn) => 4.0,
        (House, Walk) => 2.0,
        (Run, Home) => 2.5,
        (Run, Sniff) => 2.5,
        (Run, Idle) => 1.5,
        (Lie, Sleep) => 2.5,
        (Lie, Yawn) => 1.5,
        (Walk, Sniff) => 2.0,
        (Walk, Dig) => 1.5,
        (Walk, Run) => 1.2,
        (Sniff, Dig) => 2.5,
        (Sniff, Eat) => 1.5,
        (Yawn, Lie) => 2.0,
        (Yawn, Home) => 1.5,
        (Home, Yawn) => 1.5,
        (Home, Lie) => 1.5,
        (Home, Happy) => 1.2,
        (Dig, Sniff) => 2.0,
        _ => 1.0,
    }
}

/// `AUTO_LEN[a]` `[min, max]` s (CLIPS-85); yawn, happy, jump, ball: none.
pub fn auto_len(a: Action) -> Option<(f64, f64)> {
    use Action::*;
    Some(match a {
        Walk => (3.0, 7.0),
        Run => (2.0, 4.5),
        Sniff => (2.5, 5.0),
        Idle => (2.5, 5.0),
        Eat => (3.0, 5.5),
        Dig => (2.5, 4.5),
        Lie => (2.5, 4.5),
        Sleep => (6.0, 14.0),
        House => (8.0, 16.0),
        Home => (2.0, 5.0),
        _ => return None,
    })
}

/// CLIPS-87 availability: the sheets an act needs (the page's "a toolbar button exists"; all
/// present natively, kept as a check so a stray asset set cannot pick a missing act).
fn available(w: &World, a: Action) -> bool {
    use Action::*;
    let need: &[&str] = match a {
        Home => &[],
        Ball => &["run"],
        Lie => &["liedown"],
        Sleep => &["liedown", "sleep"],
        Walk => &["walk"],
        Run => &["run"],
        Sniff => &["sniff"],
        Jump | Happy => &["lift"],
        Yawn => &["yawn"],
        Dig => &["dig"],
        Eat => &["eat"],
        Idle => &["idle"],
        House => &["walk", "liedown", "sleep"],
        _ => return false,
    };
    need.iter().all(|s| w.meta.has_sheet(s))
}

/// `D(act, fallback)` (CLIPS-86).
pub fn len_or(w: &World, a: Action, fallback: f64) -> f64 {
    match w.pet.auto_len {
        Some((act, s)) if w.pet.auto && act == a => s,
        _ => fallback,
    }
}

/// `autoPick()` (CLIPS-87): never one of the last two, weights boosted by `AUTO_NEXT[last]`,
/// roulette in `AUTO_W` order; `home` when nothing is left.
pub fn auto_pick(w: &mut World) -> Action {
    let last = w.pet.auto_recent.last().copied();
    let mut ws: Vec<(Action, f64)> = Vec::with_capacity(AUTO_W.len());
    for (a, x) in AUTO_W {
        if w.pet.auto_recent.contains(&a) || !available(w, a) {
            continue;
        }
        ws.push((a, x * auto_next_k(last, a)));
    }
    let total: f64 = ws.iter().map(|(_, x)| x).sum();
    let mut r = w.rng.u() * total;
    for (a, x) in ws {
        r -= x;
        if r <= 0.0 {
            return a;
        }
    }
    Action::Home
}

/// `autoNext()` (CLIPS-88): pick, remember, draw a length, set the face for gaits, throw the ball
/// (`toys::auto_ball`, THROW-4) or `clips::do_action(a, false)`.
pub fn auto_next(w: &mut World) {
    let a = auto_pick(w);
    w.pet.auto_recent.push(a);
    if w.pet.auto_recent.len() > 2 {
        let cut = w.pet.auto_recent.len() - 2;
        w.pet.auto_recent.drain(..cut);
    }
    let len = auto_len(a).map(|(lo, hi)| (a, w.rnd(lo, hi)));
    w.pet.auto_len = len;
    if matches!(a, Action::Walk | Action::Run | Action::Sniff) {
        let ww = w.screen.w;
        let edge = if w.pet.x < ww * 0.25 {
            1.0
        } else if w.pet.x > ww * 0.75 {
            -1.0
        } else {
            0.0
        };
        w.pet.face = if edge != 0.0 {
            edge
        } else if w.chance(0.5) {
            -1.0
        } else {
            1.0
        };
    }
    if a == Action::Ball {
        toys::auto_ball(w);
        return;
    }
    clips::do_action(w, a, false);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::Arc;

    use super::super::super::meta::Meta;
    use super::super::super::scene::{FixedMeasure, Screen};

    fn world() -> World {
        let meta = Arc::new(Meta::parse(include_str!("../../../testdata/beagle/beagle.json")).unwrap());
        World::new(meta, Screen { w: 1920.0, h: 1080.0, floor_y: 1030.0 }, Box::new(FixedMeasure), 7)
    }

    #[test]
    fn pick_distribution_follows_weights() {
        let mut w = world();
        let n = 46_000;
        let mut got: HashMap<Action, usize> = HashMap::new();
        for _ in 0..n {
            *got.entry(auto_pick(&mut w)).or_default() += 1;
        }
        let total: f64 = AUTO_W.iter().map(|(_, x)| x).sum();
        assert!((total - 23.0).abs() < 1e-9);
        for (a, x) in AUTO_W {
            let want = x / total;
            let p = *got.get(&a).unwrap_or(&0) as f64 / n as f64;
            assert!((p - want).abs() < 0.012, "{a:?}: {p} vs {want}");
        }
    }

    #[test]
    fn pick_skips_recent_and_boosts_follow_ups() {
        let mut w = world();
        w.pet.auto_recent = vec![Action::Walk, Action::Sleep];
        let mut yawn = 0;
        let n = 20_000;
        for _ in 0..n {
            let a = auto_pick(&mut w);
            assert!(a != Action::Walk && a != Action::Sleep);
            if a == Action::Yawn {
                yawn += 1;
            }
        }
        // weights without walk and sleep: 18; yawn 1.5 x 4 = 6 -> 6 / (18 - 1.5 + 6 + 1.2 * 0.5)
        let want = 6.0 / (18.0 - 1.5 + 6.0 + 0.6);
        let p = yawn as f64 / n as f64;
        assert!((p - want).abs() < 0.015, "{p} vs {want}");
    }

    #[test]
    fn len_or_needs_auto_and_act() {
        let mut w = world();
        w.pet.auto_len = Some((Action::Walk, 4.2));
        assert_eq!(len_or(&w, Action::Walk, 6.0), 6.0);
        w.pet.auto = true;
        assert_eq!(len_or(&w, Action::Walk, 6.0), 4.2);
        assert_eq!(len_or(&w, Action::Run, 3.5), 3.5);
    }
}
