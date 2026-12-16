//! What the readings mean, with no network in it: each reading of the three marks (the router,
//! one in the country, one abroad) is added to its hour, and a run of failures becomes an outage
//! with its level (docs/network-app.md §3.2). Tested in tests.rs with made-up readings.

use serde::{Deserialize, Serialize};

pub const HOUR_MS: u64 = 3_600_000;
/// What is kept: the last 30 days.
pub const KEEP_MS: u64 = 30 * 24 * HOUR_MS;
/// An outage seen this recently is still read every few seconds, to find its end to the second.
pub const FAST_FOR_MS: u64 = 120_000;
/// The mark abroad has to be this much slower than the one in the country, in the mean of the
/// hours looked at, for the two to tell apart where a slow line is (§3.3).
pub const SPLIT_MS: f64 = 15.0;

/// One mark of one reading.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Probe {
    /// It answered, in this many ms.
    Ok(u32),
    /// It did not answer in time.
    Lost,
    /// There is no such mark on this network (no server in the country answers fast enough).
    Absent,
}

impl Probe {
    pub fn ms(self) -> Option<u32> {
        match self {
            Probe::Ok(ms) => Some(ms),
            _ => None,
        }
    }
}

/// One reading: when, whether the computer has a network at all, and the three marks.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Sample {
    pub t: u64,
    /// A route out exists. Without one the computer is off the network (Wi-Fi off, cable out):
    /// not an outage.
    pub online: bool,
    pub gw: Probe,
    pub dom: Probe,
    pub intl: Probe,
}

/// Where the line broke, the nearest first: the router, the provider, the way abroad.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    Local,
    Isp,
    Intl,
}

impl Level {
    /// The one nearer the computer: an outage that reached the router is the router's.
    fn nearer(self, other: Level) -> Level {
        self.min(other)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Outage {
    pub from: u64,
    /// Still going when none.
    pub to: Option<u64>,
    pub level: Level,
}

/// A mark's readings in an hour: how many, how many were lost, the sum and the least of the
/// times of the others. Kept as an array (`[n, lost, sum, min]`), the file being mostly these.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Agg(pub u32, pub u32, pub u64, pub u32);

impl Agg {
    fn add(&mut self, p: Probe) {
        match p {
            Probe::Ok(ms) => {
                if self.0 == self.1 || ms < self.3 {
                    self.3 = ms;
                }
                self.0 += 1;
                self.2 += u64::from(ms);
            }
            Probe::Lost => {
                self.0 += 1;
                self.1 += 1;
            }
            Probe::Absent => {}
        }
    }

    fn answered(&self) -> u32 {
        self.0 - self.1
    }

    /// The mean of the times that came back.
    pub fn mean(&self) -> Option<f64> {
        let n = self.answered();
        (n > 0).then(|| self.2 as f64 / f64::from(n))
    }

    pub fn min(&self) -> Option<u32> {
        (self.answered() > 0).then_some(self.3)
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Hour {
    /// The hour's start, epoch ms (UTC; the page shows it in local time).
    pub h: u64,
    pub gw: Agg,
    pub dom: Agg,
    pub intl: Agg,
}

/// What a reading changed that should reach the disk now rather than at the next write.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Change {
    pub opened: bool,
    pub closed: bool,
}

/// The outages and hours of the last 30 days, and what the last readings were.
#[derive(Debug, Default)]
pub struct Tracker {
    pub events: Vec<Outage>,
    pub hours: Vec<Hour>,
    last: Option<Sample>,
    /// The gap expected before the next reading, from the last one.
    last_every: u64,
    /// A failure seen once, waiting for a second to be an outage: when, and its level.
    pending: Option<(u64, Level)>,
}

/// Where the line is broken by this reading, if it is.
pub fn level_of(s: &Sample) -> Option<Level> {
    if !s.online {
        return None;
    }
    // The router not answering is the router's fault only when nothing past it does either:
    // many routers (offices, hotels, a VPN's) drop the echo while the line works.
    let beyond = matches!(s.dom, Probe::Ok(_)) || matches!(s.intl, Probe::Ok(_));
    if s.gw == Probe::Lost && !beyond {
        return Some(Level::Local);
    }
    match (s.dom, s.intl) {
        // Nothing past the router answers: the provider. Without a mark in the country, abroad
        // not answering is all that can be told.
        (Probe::Lost | Probe::Absent, Probe::Lost) => Some(Level::Isp),
        (Probe::Ok(_), Probe::Lost) => Some(Level::Intl),
        // The mark in the country alone not answering is that server's trouble, not the line's.
        _ => None,
    }
}

impl Tracker {
    pub fn new(events: Vec<Outage>, hours: Vec<Hour>) -> Self {
        Tracker { events, hours, ..Default::default() }
    }

    pub fn open(&self) -> Option<&Outage> {
        self.events.last().filter(|o| o.to.is_none())
    }

    fn close(&mut self, at: u64) -> bool {
        match self.events.last_mut() {
            Some(o) if o.to.is_none() => {
                o.to = Some(at.max(o.from));
                true
            }
            _ => false,
        }
    }

    /// Adds a reading. `every` is the gap planned until the next one, so the next reading can tell
    /// a sleep of the computer (nothing read for far longer than planned) from the line.
    pub fn push(&mut self, s: Sample, every: u64) -> Change {
        let mut change = Change::default();
        // A sleep, or Glyx stopped: what was going on is closed where the last reading saw it,
        // never stretched over the time nothing was read.
        if let Some(last) = self.last {
            if s.t > last.t + self.last_every.saturating_mul(3) + 5_000 {
                change.closed |= self.close(last.t);
                self.pending = None;
            }
        }
        if s.online {
            let h = s.t - s.t % HOUR_MS;
            if self.hours.last().is_none_or(|x| x.h != h) {
                self.hours.push(Hour { h, ..Default::default() });
            }
            let hour = self.hours.last_mut().expect("pushed above");
            hour.gw.add(s.gw);
            hour.dom.add(s.dom);
            hour.intl.add(s.intl);
        }
        match level_of(&s) {
            Some(level) => {
                if let Some(o) = self.events.last_mut().filter(|o| o.to.is_none()) {
                    o.level = o.level.nearer(level);
                } else if let Some((from, first)) = self.pending.take() {
                    // Twice in a row: an outage, from the first failure.
                    self.events.push(Outage { from, to: None, level: first.nearer(level) });
                    change.opened = true;
                } else {
                    self.pending = Some((s.t, level));
                }
            }
            None => {
                self.pending = None;
                change.closed |= self.close(s.t);
            }
        }
        self.last = Some(s);
        self.last_every = every;
        self.trim(s.t);
        change
    }

    /// Readings every few seconds while a failure waits to be told an outage, or one began in the
    /// last 2 minutes.
    pub fn fast(&self, now: u64) -> bool {
        self.pending.is_some() || self.open().is_some_and(|o| now.saturating_sub(o.from) < FAST_FOR_MS)
    }

    pub fn last(&self) -> Option<&Sample> {
        self.last.as_ref()
    }

    fn trim(&mut self, now: u64) {
        let edge = now.saturating_sub(KEEP_MS);
        if self.hours.first().is_some_and(|h| h.h < edge) {
            self.hours.retain(|h| h.h >= edge);
        }
        if self.events.first().is_some_and(|o| o.to.is_some_and(|to| to < edge)) {
            self.events.retain(|o| o.to.is_none_or(|to| to >= edge));
        }
    }

    /// The outages of the last `ms`, as many and how long in all (one still going up to now).
    pub fn since(&self, now: u64, ms: u64) -> (usize, u64) {
        let edge = now.saturating_sub(ms);
        self.events
            .iter()
            .filter(|o| o.to.unwrap_or(now) >= edge)
            .fold((0, 0), |(n, total), o| (n + 1, total + o.to.unwrap_or(now).saturating_sub(o.from.max(edge))))
    }

    /// Whether, on this network, abroad is far enough from the country to tell the two apart:
    /// the means of the last `hours` hours with at least 10 answers each. None when there are too
    /// few, or there is no mark in the country.
    pub fn split(&self, now: u64, hours: u64) -> Option<bool> {
        let edge = now.saturating_sub(hours * HOUR_MS);
        let (mut dom, mut intl) = (Agg::default(), Agg::default());
        for h in self.hours.iter().filter(|h| h.h + HOUR_MS > edge) {
            for (into, from) in [(&mut dom, h.dom), (&mut intl, h.intl)] {
                into.0 += from.0;
                into.1 += from.1;
                into.2 += from.2;
            }
        }
        if dom.answered() < 10 || intl.answered() < 10 {
            return None;
        }
        Some(intl.mean()? - dom.mean()? >= SPLIT_MS)
    }
}
