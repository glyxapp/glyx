//! The host's rate limits on what a plugin's page asks for, kept by `AppState` (`limits`): one
//! type, keyed by who is limited and for what ("url:<plugin>", "ai:<plugin>", "cmd:<plugin>",
//! "notify:<widget>"). Two rules, as the callers promise them: `take` for "a few at once, then
//! one every so often", `within` for "at most so many in any stretch of time".
//! (A label's own minimum gap is with what the label shows, in label.rs.)

use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Default)]
pub struct Limiter {
    inner: Mutex<Inner>,
}

#[derive(Default)]
struct Inner {
    /// `take`: the calls a key has left, and when that was counted.
    buckets: HashMap<String, (f64, Instant)>,
    /// `within`: when a key's recent calls were.
    recent: HashMap<String, VecDeque<Instant>>,
}

/// The keys held before those that say nothing are dropped, so the maps do not keep every key.
const SWEEP_OVER: usize = 256;

impl Limiter {
    /// Takes one call from the bucket `key`: it holds at most `burst` calls and gains one every
    /// `every`. False when it is empty (the call is refused and does not count).
    pub fn take(&self, key: &str, burst: u32, every: Duration) -> bool {
        self.take_at(key, burst, every, Instant::now())
    }

    pub fn take_at(&self, key: &str, burst: u32, every: Duration, now: Instant) -> bool {
        let buckets = &mut self.inner.lock().unwrap().buckets;
        let refill = |tokens: f64, at: Instant| (tokens + now.saturating_duration_since(at).as_secs_f64() / every.as_secs_f64()).min(burst as f64);
        let tokens = buckets.get(key).map_or(burst as f64, |(t, at)| refill(*t, *at));
        let ok = tokens >= 1.0;
        buckets.insert(key.to_string(), (if ok { tokens - 1.0 } else { tokens }, now));
        // A full bucket says nothing.
        if buckets.len() > SWEEP_OVER {
            buckets.retain(|_, (t, at)| refill(*t, *at) < burst as f64);
        }
        ok
    }

    /// Counts one call of `key` unless it already had `max` within the last `window`. False when
    /// it had (the call is refused and does not count).
    pub fn within(&self, key: &str, max: usize, window: Duration) -> bool {
        self.within_at(key, max, window, Instant::now())
    }

    pub fn within_at(&self, key: &str, max: usize, window: Duration, now: Instant) -> bool {
        let recent = &mut self.inner.lock().unwrap().recent;
        let old = |t: &Instant| now.saturating_duration_since(*t) >= window;
        // A key with no call left in the window says nothing.
        if recent.len() > SWEEP_OVER {
            recent.retain(|_, times| times.back().is_some_and(|t| !old(t)));
        }
        let times = recent.entry(key.to_string()).or_default();
        while times.front().is_some_and(old) {
            times.pop_front();
        }
        if times.len() >= max {
            return false;
        }
        times.push_back(now);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_bucket_holds_a_burst_and_gains_one_every_so_often() {
        let l = Limiter::default();
        let t0 = Instant::now();
        let every = Duration::from_secs(2);
        assert!((0..3).all(|_| l.take_at("url:x", 3, every, t0)));
        assert!(!l.take_at("url:x", 3, every, t0));
        assert!(l.take_at("url:y", 3, every, t0), "each key has its own");
        assert!(!l.take_at("url:x", 3, every, t0 + Duration::from_millis(1500)));
        assert!(l.take_at("url:x", 3, every, t0 + Duration::from_millis(2100)));
        assert!(!l.take_at("url:x", 3, every, t0 + Duration::from_millis(2200)));
        // Never more than the burst, however long it waited.
        let later = t0 + Duration::from_secs(3600);
        assert!((0..3).all(|_| l.take_at("url:x", 3, every, later)));
        assert!(!l.take_at("url:x", 3, every, later));
    }

    #[test]
    fn a_bucket_of_one_is_a_gap_between_calls() {
        let l = Limiter::default();
        let (t0, gap) = (Instant::now(), Duration::from_millis(300));
        assert!(l.take_at("cmd:p", 1, gap, t0));
        assert!(!l.take_at("cmd:p", 1, gap, t0 + Duration::from_millis(100)));
        // A refused call does not start the wait again.
        assert!(l.take_at("cmd:p", 1, gap, t0 + Duration::from_millis(310)));
    }

    #[test]
    fn so_many_in_any_stretch_of_time() {
        let l = Limiter::default();
        let (t0, minute) = (Instant::now(), Duration::from_secs(60));
        assert!((0..5).all(|i| l.within_at("notify:w", 5, minute, t0 + Duration::from_secs(i))));
        assert!(!l.within_at("notify:w", 5, minute, t0 + Duration::from_secs(30)));
        assert!(l.within_at("notify:v", 5, minute, t0 + Duration::from_secs(30)), "each key has its own");
        // The first one leaves the window a minute after it: room for one more, not for two.
        assert!(l.within_at("notify:w", 5, minute, t0 + Duration::from_secs(60)));
        assert!(!l.within_at("notify:w", 5, minute, t0 + Duration::from_millis(60_500)));
    }

    #[test]
    fn keys_that_say_nothing_are_dropped() {
        let l = Limiter::default();
        let t0 = Instant::now();
        for i in 0..=SWEEP_OVER {
            assert!(l.take_at(&format!("k{i}"), 1, Duration::from_secs(1), t0));
            assert!(l.within_at(&format!("k{i}"), 1, Duration::from_secs(1), t0));
        }
        let later = t0 + Duration::from_secs(5);
        assert!(l.take_at("new", 1, Duration::from_secs(1), later));
        assert!(l.within_at("new", 1, Duration::from_secs(1), later));
        let inner = l.inner.lock().unwrap();
        assert_eq!((inner.buckets.len(), inner.recent.len()), (1, 1));
    }
}
