//! `planner()` (clips.md CLIPS-40): builds a queue that walks posture / view from where the queue so
//! far leaves the pup. The native sheet set is resolved (turn, fallasleep exist): no fallbacks.
//! Owner: task CLIPS.

use super::state::{ClipItem, FaceSrc, Item, Posture, Step, View, World, FADE, RATE_LIE, RATE_SIT, RATE_STAND, RATE_TURN};

pub struct Planner {
    pub q: Vec<Item>,
    /// Posture / view after the items so far.
    pub p: Posture,
    pub v: View,
}

impl Planner {
    /// From `pet.posture` / `pet.view`, empty queue.
    pub fn new(w: &World) -> Planner {
        Planner { q: Vec::new(), p: w.pet.posture, v: w.pet.view }
    }

    pub fn push(&mut self, it: Item) {
        self.q.push(it);
    }

    pub fn clip(&mut self, it: ClipItem) {
        self.q.push(Item::Clip(it));
    }

    /// `toStand()`, including the O-1 quirk (from lying it pushes ONLY liedown reversed).
    /// CLIPS-40: both tests read the ORIGINAL `P`, so at most one of them fires (faithful, O-1).
    pub fn stand(&mut self) {
        if self.p == Posture::Lie {
            self.clip(ClipItem::new("liedown").reverse().rate(RATE_LIE));
        }
        if self.p == Posture::Sit {
            self.clip(ClipItem::new("sitdown").reverse().rate(RATE_STAND));
        }
        self.p = Posture::Stand;
    }

    /// `toFront()` (CLIPS-40): stand, then `turn` reversed when side-on.
    pub fn front(&mut self) {
        self.stand();
        if self.v == View::Side {
            self.clip(ClipItem::new("turn").reverse().rate(RATE_TURN));
        }
        self.v = View::Front;
    }

    /// `toSit()` (CLIPS-40). Already sitting: nothing is pushed, even if side-on.
    pub fn sit(&mut self) {
        if self.p == Posture::Lie {
            self.clip(ClipItem::new("liedown").reverse().rate(RATE_LIE));
            self.p = Posture::Sit;
        }
        if self.p == Posture::Stand {
            self.front();
            self.clip(ClipItem::new("sitdown").rate(RATE_SIT));
        }
        self.p = Posture::Sit;
        self.v = View::Front;
    }

    /// `toLie()` (CLIPS-40).
    pub fn lie(&mut self) {
        if self.p != Posture::Lie {
            self.sit();
            self.clip(ClipItem::new("liedown").rate(RATE_LIE));
        }
        self.p = Posture::Lie;
    }

    /// `toSide(face)`: `Step::Face` + turn, or `Step::FaceFade` when already side-on (CLIPS-40).
    pub fn side(&mut self, face: FaceSrc) {
        self.stand();
        if self.v != View::Side {
            self.push(Item::Fn(Step::Face(face)));
            self.clip(ClipItem::new("turn").rate(RATE_TURN));
        } else {
            self.push(Item::Fn(Step::FaceFade(face)));
        }
        self.v = View::Side;
    }

    /// `fallAsleep(q, secs)` (CLIPS-43), fallasleep sheet present.
    pub fn fall_asleep(&mut self, secs: f64) {
        self.clip(ClipItem::new("fallasleep").rate(0.9));
        self.clip(ClipItem::new("sleep").fade(FADE).dur(secs));
        self.clip(ClipItem::new("fallasleep").reverse().rate(1.3));
    }

    /// Multiplies `rate` of every clip item that has one (EAGER x1.7 in FETCH-1.4, x1.4 in CLIPS-51).
    pub fn scale_rates(&mut self, k: f64) {
        for it in &mut self.q {
            if let Item::Clip(c) = it {
                if let Some(r) = c.rate.as_mut() {
                    *r *= k;
                }
            }
        }
    }

    pub fn into_queue(self) -> Vec<Item> {
        self.q
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    use super::super::super::meta::Meta;
    use super::super::super::scene::{FixedMeasure, Screen};

    fn world() -> World {
        let meta = Arc::new(Meta::parse(include_str!("../../../testdata/beagle/beagle.json")).unwrap());
        World::new(meta, Screen { w: 1920.0, h: 1080.0, floor_y: 1030.0 }, Box::new(FixedMeasure), 1)
    }

    fn names(q: &[Item]) -> Vec<String> {
        q.iter()
            .map(|i| match i {
                Item::Clip(c) => format!("{}{}", c.c, if c.reverse { "-" } else { "" }),
                Item::Fn(s) => format!("{s:?}"),
                Item::Hop { .. } => "hop".into(),
            })
            .collect()
    }

    #[test]
    fn stand_from_lie_is_only_liedown_reversed() {
        let mut w = world();
        w.pet.posture = Posture::Lie;
        let mut p = Planner::new(&w);
        p.stand();
        assert_eq!(names(&p.q), ["liedown-"]);
        assert_eq!(p.p, Posture::Stand);
    }

    #[test]
    fn transitions() {
        let mut w = world();
        // sit/front -> lie: liedown forward only.
        let mut p = Planner::new(&w);
        p.lie();
        assert_eq!(names(&p.q), ["liedown"]);
        // stand/side -> sit: turn back, sit down.
        w.pet.posture = Posture::Stand;
        w.pet.view = View::Side;
        let mut p = Planner::new(&w);
        p.sit();
        assert_eq!(names(&p.q), ["turn-", "sitdown"]);
        assert_eq!((p.p, p.v), (Posture::Sit, View::Front));
        // already side-on: a face fade, no turn.
        let mut p = Planner::new(&w);
        p.side(FaceSrc::Num(-1.0));
        assert_eq!(p.q, vec![Item::Fn(Step::FaceFade(FaceSrc::Num(-1.0)))]);
        // rates
        let mut p = Planner::new(&w);
        p.sit();
        p.scale_rates(1.4);
        let Item::Clip(c) = &p.q[0] else { panic!() };
        assert!((c.rate.unwrap() - 4.2).abs() < 1e-9);
    }

    #[test]
    fn fall_asleep_items() {
        let w = world();
        let mut p = Planner::new(&w);
        p.fall_asleep(10.0);
        assert_eq!(names(&p.q), ["fallasleep", "sleep", "fallasleep-"]);
        let Item::Clip(s) = &p.q[1] else { panic!() };
        assert_eq!((s.fade, s.dur), (Some(FADE), Some(10.0)));
    }
}
