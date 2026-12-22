//! Sources the host provides (docs/widget-data.md §4.3.4): `system`, `keys`, `aiUsage` and
//! `clock`. A widget's page names one with `source: { from, args }` and has no `load`: the host
//! reads it on its own clock, with no page loading anything, and pushes what it read to every
//! page of the key as `glyx:source`, as it does what a page put (svc/source.rs). One reading
//! serves every widget of the same key, and the System widgets share one ring of samples, so two
//! of them never disagree on the CPU (a reading of the CPU is the change since the last one,
//! svc/system.rs).
//!
//! The host knows the pages of a key by frame, in the order it saw them: of each widget, one is
//! its runner (its card, or the frame that runs it while it is on another page, before its
//! panel), the page that runs what must happen once per reading, a notification say (§4.5).
//! `clock` reads nothing: it tells the host the tick a page wants, so while the window is hidden
//! the host ticks the pages of the widgets in the tray or a pill (`glyx:clock`, §5.1.4).

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::Mutex;

use serde_json::{json, Map, Value};

use crate::error::{CallError, Code, CallResult};
use crate::svc::source::{hash_ok, name_ok, Caller, Id, KEEP_MS, LEASE_MS};
use crate::svc::storage::Storage;

/// What the host reads for a source (`from`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum From {
    System,
    Keys,
    AiUsage,
    Clock,
}

impl From {
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "system" => From::System,
            "keys" => From::Keys,
            "aiUsage" => From::AiUsage,
            "clock" => From::Clock,
            _ => return None,
        })
    }

    pub fn as_str(self) -> &'static str {
        match self {
            From::System => "system",
            From::Keys => "keys",
            From::AiUsage => "aiUsage",
            From::Clock => "clock",
        }
    }
}

/// System samples are kept for the last half hour, at most this many.
const RING_MS: u64 = 30 * 60_000;
const RING_MAX: usize = 1800;
/// Readings of the system closer than this are one: two keys due in the same second, or a page
/// that asks right after the clock read it, would see the CPU of a few milliseconds.
const SAMPLE_GAP_MS: u64 = 1000;
/// What a System widget shows of the ring unless it says: the last 5 minutes, 60 samples.
const WINDOW_MS: u64 = 5 * 60_000;
const WINDOW_MAX: u64 = 60;
/// A system key is pushed every few seconds and written to the cache file at most this often (§6.2).
const SAVE_MS: u64 = 30_000;
/// While the user types, the counts are pushed once a step: what a page may read of them changes
/// no more often (svc/keys.rs `STEP_SECS`), so a push every second would be the same reading.
const TYPING_MS: u64 = super::keys::STEP_SECS * 1000;
/// Data this large goes in the event; a page reads larger data with `source.peek`.
const EVENT_DATA_BYTES: usize = 64 * 1024;
/// The arguments of a source are a few options.
const ARGS_BYTES: usize = 4096;
/// How many feeds (a source of the host's, with its arguments) one plugin's pages use at once.
const MAX_FEEDS: usize = 200;
/// A page that went away is remembered this long, so a claim it sent just before is refused.
const CLOSED_MS: u64 = 60_000;

/// One reading of the system: CPU and memory in percent, the network down and up in bytes per
/// second, and the battery in percent (none on a machine without one).
#[derive(Debug, Clone, Copy, PartialEq)]
struct Sample {
    t: u64,
    cpu: f64,
    ram: f64,
    rx: f64,
    tx: f64,
    bat: Option<f64>,
}

/// A page using a key, with the period its widget wants.
#[derive(Debug, Clone)]
struct User {
    instance: String,
    frame: String,
    every: u64,
}

/// A key of a source the host provides: who uses it, what it read last and when it reads again.
#[derive(Debug)]
struct Feed {
    from: From,
    args: Value,
    /// In the order the host saw them, which picks each widget's runner.
    users: Vec<User>,
    data: Option<Value>,
    at: Option<u64>,
    error: Option<Value>,
    keep: u64,
    next: Option<u64>,
    /// When it was last written to the cache file.
    saved: u64,
    /// A reading runs since then (aiUsage scans and calls the usage APIs in a blocking task).
    running: Option<u64>,
}

impl Feed {
    /// The shortest period of its pages; 0 when none has one.
    fn period(&self) -> u64 {
        self.users.iter().map(|u| u.every).filter(|e| *e > 0).min().unwrap_or(0)
    }

    /// The runner of each widget (§4.5): its first page that is not a panel, else its panel.
    fn runners(&self) -> Map<String, Value> {
        let mut out: Map<String, Value> = Map::new();
        for u in &self.users {
            let panel = |f: &str| f.starts_with("panel:");
            // The first page seen of the widget, unless a panel came before a page that is not.
            let take = out.get(&u.instance).and_then(Value::as_str).is_none_or(|f| panel(f) && !panel(&u.frame));
            if take {
                out.insert(u.instance.clone(), json!(u.frame));
            }
        }
        out
    }

    fn runs(&self, now: u64) -> bool {
        self.running.is_some_and(|t| now < t + LEASE_MS)
    }

    /// Its data while within `keep`.
    fn usable(&self, now: u64) -> Option<&Value> {
        self.data.as_ref().filter(|_| self.at.is_some_and(|at| at.saturating_add(self.keep) >= now))
    }

    /// What it has in the cache file's form (svc/source.rs Entry), so that file is swept alike.
    fn entry(&self, now: u64) -> Value {
        json!({
            "data": self.data, "at": self.at, "error": self.error, "errAt": self.error.as_ref().map(|_| now),
            "fails": 0, "until": null, "users": [], "used": now, "keep": self.keep,
        })
    }

    /// A Widget lab card's key is its own and never written to disk; nor is a key the host only
    /// counts (keys, kept in state\keys.json) or only ticks (clock).
    fn kept_on_disk(&self, id: &Id) -> bool {
        id.owner.is_none() && matches!(self.from, From::System | From::AiUsage)
    }
}

/// A reading the host runs for a key: one a page asked for (`frame`), or one its clock found due.
#[derive(Debug, Clone)]
pub struct Job {
    pub id: Id,
    pub from: From,
    pub args: Value,
    /// The refresh button: past the caches of the service (ai_usage.rs).
    pub fresh: bool,
    pub frame: Option<String>,
    pub instance: Option<String>,
}

/// What a page's call comes to: a reply, or a reading to run before replying (`put`).
#[derive(Debug)]
pub enum Answer {
    Reply(Value),
    Run(Job),
}

/// What the clock found: readings to run, and ticks for the pages of the window hidden.
#[derive(Debug, Default)]
pub struct Due {
    pub jobs: Vec<Job>,
    pub clock: Vec<Value>,
}

struct Inner {
    feeds: HashMap<Id, Feed>,
    ring: VecDeque<Sample>,
    /// The last reading of the system and when, which a reading within SAMPLE_GAP_MS reuses.
    last: Option<(u64, Value)>,
    closed: HashMap<String, u64>,
    minute: Option<u64>,
}

pub struct Provided {
    inner: Mutex<Inner>,
    /// Held while the system is read (`system`), one reading at a time, and never with `inner`:
    /// the scheduler takes that one every second, for the clock, the keys and the alarms' loop,
    /// and a reading can take as long as a volume that does not answer.
    probing: Mutex<()>,
}

impl Default for Provided {
    fn default() -> Self {
        Self::new()
    }
}

impl Provided {
    pub fn new() -> Self {
        Provided { inner: Mutex::new(Inner { feeds: HashMap::new(), ring: VecDeque::new(), last: None, closed: HashMap::new(), minute: None }), probing: Mutex::new(()) }
    }

    /// `source.peek`, `source.claim` and `source.leave` of a source with `from` (§8.4): `peek`
    /// notes that the page uses the key and answers what the host has; `claim` reads it first
    /// (Answer::Run) when it is the refresh button, or what the host has is older than the period.
    pub fn call(&self, store: &Storage, c: &Caller, method: &str, args: &Value, now: u64) -> CallResult<Answer> {
        let from = args.get("from").and_then(Value::as_str).and_then(From::parse);
        let from = from.ok_or_else(|| CallError::bad_args("from must be \"system\", \"keys\", \"aiUsage\" or \"clock\""))?;
        let source = args.get("source").and_then(Value::as_str).filter(|s| name_ok(s));
        let source = source.ok_or_else(|| CallError::bad_args("source must be a name of 1–32 letters, digits, \"-\", \"_\" or \".\""))?;
        let key = args.get("key").and_then(Value::as_str).filter(|k| hash_ok(k));
        let key = key.ok_or_else(|| CallError::bad_args("key must be the source key's hash: 1–64 letters, digits, \"-\" or \"_\""))?;
        let host_args = args.get("args").cloned().unwrap_or(Value::Null);
        if crate::files::json_len(&host_args) > ARGS_BYTES {
            return Err(CallError::bad_args("args is limited to 4 KB"));
        }
        let keep = match args.get("keep") {
            None | Some(Value::Null) => KEEP_MS,
            Some(Value::String(s)) if s == "forever" => u64::MAX,
            Some(v) => v.as_u64().filter(|k| *k > 0).ok_or_else(|| CallError::bad_args("keep must be a number of ms or \"forever\""))?,
        };
        // A Widget lab card reads its own, which stays in memory and goes to the lab only.
        let owner = c.instance.starts_with("lab~").then(|| c.instance.to_string());
        let id = Id { plugin: c.plugin.to_string(), source: source.to_string(), key: key.to_string(), part: None, owner };
        let first = args.get("first").and_then(Value::as_bool).unwrap_or(true);
        let period = if from == From::Clock { 0 } else { c.period(None, first) };
        let mut inner = self.inner.lock().unwrap();
        if method == "source.leave" {
            inner.leave(store, &id, c.frame, now);
            return Ok(Answer::Reply(Value::Null));
        }
        if method != "source.peek" && method != "source.claim" {
            return Err(CallError::bad_args(format!("{method} is not for a source the host provides")));
        }
        // A call the page sent just before it went away: it would use the key again, and be the
        // runner of its widget that never runs anything.
        if inner.closed.contains_key(c.frame) {
            return Err(CallError::new(Code::FrameClosed, "this page was closed"));
        }
        // So many of a plugin at once, no more: a key is the page's to make up, each feed keeps
        // its arguments, and all of them are gone through at every tick of the clock.
        if !inner.feeds.contains_key(&id) && inner.feeds.keys().filter(|k| k.plugin == id.plugin).count() >= MAX_FEEDS {
            return Err(CallError::new(Code::QuotaExceeded, format!("a plugin's widgets read at most {MAX_FEEDS} of the host's sources at once")));
        }
        inner.watch(store, c, &id, Want { from, args: host_args, period, keep }, now);
        let f = inner.feeds.get_mut(&id).unwrap();
        if method == "source.peek" {
            return Ok(Answer::Reply(view(f, c.instance, c.frame, now)));
        }
        let reason = args.get("reason").and_then(Value::as_str).unwrap_or("manual");
        let fresh = args.get("fresh").and_then(Value::as_bool).unwrap_or(false);
        let p = f.period();
        let age = f.at.map_or(u64::MAX, |at| now.saturating_sub(at));
        // Reading costs the host little and its services keep their own caches (ai_usage.rs), so
        // a page that asks gets a reading, unless what the host has is of this period.
        let run = from != From::Clock
            && !f.runs(now)
            && match reason {
                "manual" | "retry" | "interval" => true,
                _ => f.usable(now).is_none() || p == 0 || age >= p,
            };
        if from == From::Clock || (!run && !fresh) {
            let mut r = view(f, c.instance, c.frame, now);
            r["decision"] = json!("skip");
            return Ok(Answer::Reply(r));
        }
        f.running = Some(now);
        Ok(Answer::Run(Job { id, from, args: f.args.clone(), fresh, frame: Some(c.frame.to_string()), instance: Some(c.instance.to_string()) }))
    }

    /// What a reading brought (or why it failed): kept, written to the cache file when it is
    /// kept there (system at most every 30 s), and pushed to the pages of the key. Returns the
    /// reply for the page that asked, and the `glyx:source` events.
    pub fn put(&self, store: &Storage, job: &Job, read: CallResult<Value>, now: u64) -> (Value, Vec<Value>) {
        let mut inner = self.inner.lock().unwrap();
        let Some(f) = inner.feeds.get_mut(&job.id) else {
            // Every page left while it ran: the one that asked still gets it.
            return (json!({ "decision": "host", "data": read.ok(), "at": now, "error": null, "runner": true }), Vec::new());
        };
        f.running = None;
        let kind = if read.is_ok() { "put" } else { "fail" };
        match read {
            Ok(data) => {
                f.data = Some(data);
                f.at = Some(now);
                f.error = None;
            }
            Err(e) => f.error = Some(json!({ "code": e.code, "message": e.message, "at": now })),
        }
        let p = f.period();
        f.next = (p > 0).then(|| now + p);
        let write = f.kept_on_disk(&job.id) && (f.from == From::AiUsage || now >= f.saved + SAVE_MS);
        if write {
            f.saved = now;
            if let Err(e) = store.source_set(&job.id.plugin, &job.id.file_key(), f.entry(now), None) {
                log::debug!(target: "plugin", "[{}] source \"{}\": {}", job.id.plugin, job.id.source, e.message);
            }
        }
        let ev = event(&job.id, f, kind, job.instance.as_deref(), job.frame.as_deref());
        let reply = match (&job.instance, &job.frame) {
            (Some(i), Some(fr)) => {
                let mut r = view(f, i, fr, now);
                r["decision"] = json!("host");
                r
            }
            _ => Value::Null,
        };
        (reply, vec![ev])
    }

    /// A reading of the system for a key with `args` ({ history: { window, max } }): the latest
    /// snapshot and the samples of the window, the newest `max`. One snapshot serves every key
    /// within SAMPLE_GAP_MS (`probe` is not called then), and goes in the ring once. `probe`
    /// runs with only `probing` held: a second reading waits for the first and then uses it.
    pub fn system(&self, args: &Value, now: u64, probe: impl FnOnce() -> Value) -> Value {
        let _one = self.probing.lock().unwrap();
        let fresh = |inner: &Inner| inner.last.as_ref().filter(|(t, _)| now < t + SAMPLE_GAP_MS).map(|(_, s)| s.clone());
        let kept = fresh(&self.inner.lock().unwrap());
        let snap = match kept {
            Some(s) => s,
            None => {
                let s = probe();
                let num = |k: &str| s.get(k).and_then(Value::as_f64);
                let ram = match (num("memUsed"), num("memTotal")) {
                    (Some(u), Some(t)) if t > 0.0 => u / t * 100.0,
                    _ => 0.0,
                };
                let round = |v: f64| (v * 10.0).round() / 10.0;
                let net = |k: &str| s.get("net").and_then(|n| n.get(k)).and_then(Value::as_f64).unwrap_or(0.0).round();
                let bat = s.get("battery").and_then(|b| b.get("percent")).and_then(Value::as_f64);
                let mut inner = self.inner.lock().unwrap();
                inner.ring.push_back(Sample { t: now, cpu: round(num("cpu").unwrap_or(0.0)), ram: round(ram), rx: net("rx"), tx: net("tx"), bat });
                inner.trim_ring(now);
                inner.last = Some((now, s.clone()));
                s
            }
        };
        let inner = self.inner.lock().unwrap();
        json!({ "now": snap, "history": inner.history(args, now) })
    }

    /// Once a second (scheduler.rs): the keys due (their period, and the counts at each new step
    /// of `TYPING_MS` while the user types, `typing`), and while
    /// the window is hidden (`!shown`), ticks for the pages of the widgets in the tray or a pill
    /// (`routed`): every second for a page whose `clock` ticks by the second, and at each new
    /// minute for all of them. Hidden, only the keys of those widgets are read, as scheduler.rs.
    pub fn due(&self, now: u64, shown: bool, routed: &HashSet<String>, typing: bool) -> Due {
        let mut inner = self.inner.lock().unwrap();
        inner.closed.retain(|_, at| *at + CLOSED_MS > now);
        let mut out = Due::default();
        for (id, f) in inner.feeds.iter_mut() {
            if f.from == From::Clock || f.users.is_empty() || f.runs(now) {
                continue;
            }
            if !shown && !f.users.iter().any(|u| routed.contains(&u.instance)) {
                continue;
            }
            let p = f.period();
            let typed = f.from == From::Keys && typing && f.at.is_none_or(|at| now / TYPING_MS > at / TYPING_MS);
            let timed = p > 0 && f.next.is_some_and(|t| t <= now);
            if !typed && !timed {
                continue;
            }
            f.running = Some(now);
            f.next = (p > 0).then(|| now + p);
            out.jobs.push(Job { id: id.clone(), from: f.from, args: f.args.clone(), fresh: false, frame: None, instance: None });
        }
        let minute = now / 60_000;
        let turned = inner.minute.is_some_and(|m| m != minute);
        inner.minute = Some(minute);
        if !shown {
            let mut frames: Vec<String> = inner
                .feeds
                .values()
                .filter(|f| f.from == From::Clock && f.args.get("tick").and_then(Value::as_str) == Some("second"))
                .flat_map(|f| f.users.iter().filter(|u| routed.contains(&u.instance)).map(|u| u.frame.clone()))
                .collect();
            frames.sort();
            frames.dedup();
            if !frames.is_empty() {
                out.clock.push(json!({ "unit": "second", "at": now, "frames": frames }));
            }
            if turned {
                out.clock.push(json!({ "unit": "minute", "at": now, "frames": null }));
            }
        }
        out
    }

    /// A page went away (`frame_closed`): it no longer uses its keys, and a claim it sent just
    /// before is refused.
    pub fn frame_closed(&self, store: &Storage, frame: &str, now: u64) {
        let mut inner = self.inner.lock().unwrap();
        inner.closed.insert(frame.to_string(), now);
        let ids: Vec<Id> = inner.feeds.iter().filter(|(_, f)| f.users.iter().any(|u| u.frame == frame)).map(|(id, _)| id.clone()).collect();
        for id in ids {
            inner.leave(store, &id, frame, now);
        }
    }

    /// The widgets whose sources the host reads: scheduler.rs leaves them out of its own ticks.
    pub fn instances(&self) -> HashSet<String> {
        let inner = self.inner.lock().unwrap();
        inner.feeds.values().filter(|f| f.from != From::Clock).flat_map(|f| f.users.iter().map(|u| u.instance.clone())).collect()
    }
}

/// What a page asks of a feed: the host source and its arguments, how often it is read
/// (`period`) and how long its data stays usable (`keep`), in ms.
struct Want {
    from: From,
    args: Value,
    period: u64,
    keep: u64,
}

impl Inner {
    /// Page `c` uses key `id`: the key is made (from the cache file, the system's samples going
    /// into the ring) when it is new, and when the page was not among its users, it is now.
    fn watch(&mut self, store: &Storage, c: &Caller, id: &Id, want: Want, now: u64) {
        let Want { from, args, period, keep } = want;
        if !self.feeds.contains_key(id) {
            let mut f = Feed { from, args, users: Vec::new(), data: None, at: None, error: None, keep, next: None, saved: 0, running: None };
            if f.kept_on_disk(id) {
                let e = store.source_get(&id.plugin, &id.file_key());
                f.data = e.get("data").filter(|d| !d.is_null()).cloned();
                f.at = e.get("at").and_then(Value::as_u64);
                f.saved = f.at.unwrap_or(0);
            }
            if from == From::System {
                if let Some(h) = f.data.as_ref().and_then(|d| d.get("history")).and_then(Value::as_array) {
                    self.seed(h, now);
                }
            }
            self.feeds.insert(id.clone(), f);
        }
        let f = self.feeds.get_mut(id).unwrap();
        f.keep = keep;
        let before = f.period();
        match f.users.iter_mut().find(|u| u.frame == c.frame) {
            Some(u) => u.every = period,
            None => f.users.push(User { instance: c.instance.to_string(), frame: c.frame.to_string(), every: period }),
        }
        let p = f.period();
        if p == 0 {
            f.next = None;
        } else if f.next.is_some() && p != before {
            // A new refresh (the page peeks again with new options, glyx-sdk.js reconfigure), or a
            // page with another: one period after the last reading, at once when that is past.
            f.next = Some(f.at.map_or(now + p, |at| (at + p).max(now)));
        } else {
            let next = f.at.filter(|at| at + p > now).unwrap_or(now) + p;
            f.next = Some(f.next.map_or(next, |n| n.min(next)));
        }
    }

    /// Page `frame` no longer uses `id`; a key no page uses goes, written to the cache file first.
    fn leave(&mut self, store: &Storage, id: &Id, frame: &str, now: u64) {
        let Some(f) = self.feeds.get_mut(id) else { return };
        f.users.retain(|u| u.frame != frame);
        if !f.users.is_empty() {
            return;
        }
        if f.kept_on_disk(id) && f.at.is_some_and(|at| at > f.saved) {
            let _ = store.source_set(&id.plugin, &id.file_key(), f.entry(now), None);
        }
        self.feeds.remove(id);
    }

    /// Samples of a cached history go into the ring, so a restart draws the last minutes at once.
    fn seed(&mut self, history: &[Value], now: u64) {
        for h in history {
            let (Some(t), Some(cpu), Some(ram)) = (h.get("t").and_then(Value::as_u64), h.get("cpu").and_then(Value::as_f64), h.get("ram").and_then(Value::as_f64)) else { continue };
            if t + RING_MS < now || t > now || self.ring.iter().any(|s| s.t == t) {
                continue;
            }
            let at = self.ring.iter().position(|s| s.t > t).unwrap_or(self.ring.len());
            // A history cached before the network and battery were read has neither.
            let rx = h.get("rx").and_then(Value::as_f64).unwrap_or(0.0);
            let tx = h.get("tx").and_then(Value::as_f64).unwrap_or(0.0);
            self.ring.insert(at, Sample { t, cpu, ram, rx, tx, bat: h.get("bat").and_then(Value::as_f64) });
        }
        self.trim_ring(now);
    }

    fn trim_ring(&mut self, now: u64) {
        while self.ring.front().is_some_and(|s| s.t + RING_MS < now) || self.ring.len() > RING_MAX {
            self.ring.pop_front();
        }
    }

    /// The samples a key shows: those of its window, the newest `max`.
    fn history(&self, args: &Value, now: u64) -> Vec<Value> {
        let h = args.get("history");
        let window = h.and_then(|h| h.get("window")).and_then(Value::as_str).and_then(crate::config::parse_duration).map_or(WINDOW_MS, |d| d.as_millis() as u64).clamp(1000, RING_MS);
        let max = h.and_then(|h| h.get("max")).and_then(Value::as_u64).unwrap_or(WINDOW_MAX).clamp(1, RING_MAX as u64) as usize;
        let mut out: Vec<Value> = self.ring.iter().rev().filter(|s| s.t + window > now).take(max).map(|s| json!({ "t": s.t, "cpu": s.cpu, "ram": s.ram, "rx": s.rx, "tx": s.tx, "bat": s.bat })).collect();
        out.reverse();
        out
    }
}

/// What a page is told of key `f`: its data within keep, when it is from, its error, its period,
/// when it is read next, and whether this page is its widget's runner.
fn view(f: &Feed, instance: &str, frame: &str, now: u64) -> Value {
    let runner = f.runners().get(instance).and_then(Value::as_str) == Some(frame);
    json!({ "data": f.usable(now), "at": f.at, "error": f.error, "every": f.period(), "next": f.next, "runner": runner })
}

/// A `glyx:source` event of a reading (§8.4): like a page's put, with `from` and the runner of
/// each widget of the key; `frame` is the page that asked for it, which has it already.
fn event(id: &Id, f: &Feed, kind: &str, instance: Option<&str>, frame: Option<&str>) -> Value {
    let mut ev = json!({
        "plugin": id.plugin, "source": id.source, "keyHash": id.key, "part": null, "owner": id.owner, "kind": kind, "at": f.at, "error": f.error, "instance": instance, "frame": frame, "from": f.from.as_str(), "runners": f.runners(),
    });
    if let Some(d) = &f.data {
        if crate::files::json_len(d) <= EVENT_DATA_BYTES {
            ev["data"] = d.clone();
        }
    }
    ev
}

#[cfg(test)]
mod tests {
    use super::*;

    const S: u64 = 1000;
    const MIN: u64 = 60 * S;

    struct Fixture {
        dir: std::path::PathBuf,
        store: Storage,
        p: Provided,
    }

    impl Fixture {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("glyx-provided-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            Fixture { store: Storage::new(dir.clone()), dir, p: Provided::new() }
        }

        fn call(&self, c: &Caller, method: &str, args: Value, now: u64) -> Answer {
            self.p.call(&self.store, c, method, &args, now).unwrap()
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn page<'a>(plugin: &'a str, instance: &'a str, frame: &'a str) -> Caller<'a> {
        Caller { plugin, instance, frame, storage: false, refresh: Some(5 * S), own: false, manifest: Some(5 * S) }
    }

    fn reply(a: Answer) -> Value {
        match a {
            Answer::Reply(v) => v,
            Answer::Run(j) => panic!("ran {j:?}"),
        }
    }

    fn job(a: Answer) -> Job {
        match a {
            Answer::Run(j) => j,
            Answer::Reply(v) => panic!("replied {v}"),
        }
    }

    /// A snapshot of the system at `cpu` percent, half the memory used.
    fn snap(cpu: f64) -> Value {
        json!({ "cpu": cpu, "memUsed": 8, "memTotal": 16, "disks": [] })
    }

    #[test]
    fn one_system_ring_for_every_widget() {
        let f = Fixture::new("ring");
        let t0 = 1_000_000_000;
        let (a, b) = (page("glyx.system", "system-1", "card:1"), page("glyx.system", "system-2", "card:2"));
        let five = json!({ "history": { "window": "5m", "max": 60 } });
        let one = json!({ "history": { "window": "1m", "max": 3 } });
        // Two widgets, two keys (other windows): one reading of the system serves both.
        let ja = job(f.call(&a, "source.claim", json!({ "from": "system", "source": "main", "key": "k5", "args": five, "reason": "init" }), t0));
        let jb = job(f.call(&b, "source.claim", json!({ "from": "system", "source": "main", "key": "k1", "args": one, "reason": "init" }), t0));
        let mut probes = 0;
        for i in 0..10u64 {
            let now = t0 + i * 5 * S;
            for j in [&ja, &jb] {
                let r = f.p.system(&j.args, now, || {
                    probes += 1;
                    snap(i as f64)
                });
                f.p.put(&f.store, j, Ok(r), now);
            }
        }
        assert_eq!(probes, 10, "one snapshot per reading time, whatever the keys");
        let last = t0 + 45 * S;
        let ra = f.p.system(&five, last + 10, || unreachable!());
        let rb = f.p.system(&one, last + 10, || unreachable!());
        let cpus = |r: &Value| r["history"].as_array().unwrap().iter().map(|s| s["cpu"].as_f64().unwrap()).collect::<Vec<_>>();
        assert_eq!(cpus(&ra), (0..10).map(f64::from).collect::<Vec<_>>());
        // The other key keeps its window and its max, of the same samples.
        assert_eq!(cpus(&rb), [7.0, 8.0, 9.0]);
        assert_eq!(ra["history"][9], rb["history"][2]);
        assert_eq!((ra["now"]["cpu"].clone(), ra["history"][0]["ram"].clone()), (json!(9.0), json!(50.0)));
        // The history is written to the plugin's cache file every 30 s, and a host started again
        // puts it back in its ring: a restart draws the last minutes at once.
        f.p.frame_closed(&f.store, "card:1", last + 20);
        let cached = f.store.source_get("glyx.system", "@src/main/k5");
        assert_eq!(cached["data"]["history"].as_array().unwrap().len(), 10);
        let again = Provided::new();
        let peek = match again.call(&f.store, &a, "source.peek", &json!({ "from": "system", "source": "main", "key": "k5", "args": five }), last + MIN).unwrap() {
            Answer::Reply(v) => v,
            Answer::Run(_) => panic!(),
        };
        assert_eq!(peek["data"]["history"].as_array().unwrap().len(), 10);
        let r = again.system(&five, last + MIN, || snap(50.0));
        assert_eq!(cpus(&r).len(), 11);
    }

    #[test]
    fn keys_since_midnight_and_typing() {
        let f = Fixture::new("keys");
        let t0 = 1_000_000_000;
        // A long period of its own, so what is due below is due to typing.
        let c = Caller { refresh: Some(10 * MIN), manifest: Some(10 * MIN), ..page("glyx.keys", "keys-1", "card:1") };
        let midnight = json!({ "since": 999_900 });
        // The page names the day it counts from; the reading carries it to KeyCounter::snapshot.
        let j = job(f.call(&c, "source.claim", json!({ "from": "keys", "source": "main", "key": "d1", "args": midnight, "reason": "init" }), t0));
        assert_eq!((j.from, j.args["since"].clone()), (From::Keys, json!(999_900)));
        f.p.put(&f.store, &j, Ok(json!({ "total": 1 })), t0);
        // Never in the cache file: the counts have a file of their own.
        assert_eq!(f.store.source_get("glyx.keys", "@src/main/d1"), Value::Null);
        let none = HashSet::new();
        assert!(f.p.due(t0 + S, true, &none, false).jobs.is_empty());
        // While the user types, once a step of the counts (15 s): a reading within the step of
        // the last one would be the same reading.
        let step = TYPING_MS - t0 % TYPING_MS;
        assert!(f.p.due(t0 + step - 1, true, &none, true).jobs.is_empty(), "the step of the last reading");
        let due = f.p.due(t0 + step, true, &none, true);
        assert_eq!(due.jobs.len(), 1);
        assert!(f.p.due(t0 + step + 1, true, &none, true).jobs.is_empty(), "one reading at a time");
        f.p.put(&f.store, &due.jobs[0], Ok(json!({ "total": 2 })), t0 + step);
        assert!(f.p.due(t0 + step + S, true, &none, true).jobs.is_empty());
        assert!(f.p.due(t0 + step + TYPING_MS - 1, true, &none, true).jobs.is_empty());
        assert!(f.p.due(t0 + step + TYPING_MS, true, &none, false).jobs.is_empty(), "nobody types");
        assert_eq!(f.p.due(t0 + step + TYPING_MS, true, &none, true).jobs.len(), 1);
        // A new day is a new key (its since), the old one goes when the page leaves it.
        f.call(&c, "source.leave", json!({ "from": "keys", "source": "main", "key": "d1" }), t0 + 2 * S);
        assert!(f.p.instances().is_empty());
    }

    #[test]
    fn ai_usage_push() {
        let f = Fixture::new("ai");
        let t0 = 1_000_000_000;
        let card = Caller { refresh: Some(MIN), manifest: Some(MIN), ..page("glyx.claude-usage", "claude-1", "card:1") };
        let panel = Caller { refresh: Some(MIN), manifest: Some(MIN), ..page("glyx.claude-usage", "claude-1", "panel:2") };
        let other = Caller { refresh: Some(MIN), manifest: Some(MIN), ..page("glyx.claude-usage", "claude-2", "card:3") };
        let args = json!({ "from": "aiUsage", "source": "main", "key": "a1", "args": { "tzOffsetMinutes": -420 }, "reason": "init" });
        let peek = reply(f.call(&panel, "source.peek", args.clone(), t0));
        assert_eq!((peek["data"].clone(), peek["every"].clone()), (Value::Null, json!(MIN)));
        let j = job(f.call(&card, "source.claim", args.clone(), t0));
        // A page asking while it runs is not read twice.
        assert_eq!(reply(f.call(&other, "source.claim", args.clone(), t0 + 1))["decision"], "skip");
        let (r, events) = f.p.put(&f.store, &j, Ok(json!({ "providers": [{ "id": "claude" }] })), t0 + 2);
        // The page that asked has it in its reply, and is its widget's runner (a card before its
        // panel); every page hears the push, each widget's runner named.
        assert_eq!((r["decision"].clone(), r["runner"].clone(), r["data"]["providers"][0]["id"].clone()), (json!("host"), json!(true), json!("claude")));
        assert_eq!(events.len(), 1);
        let ev = &events[0];
        assert_eq!((ev["kind"].clone(), ev["from"].clone(), ev["frame"].clone(), ev["data"]["providers"][0]["id"].clone()), (json!("put"), json!("aiUsage"), json!("card:1"), json!("claude")));
        assert_eq!(ev["runners"], json!({ "claude-1": "card:1", "claude-2": "card:3" }));
        // Kept in the cache file, so a restart draws it at once.
        assert_eq!(f.store.source_get("glyx.claude-usage", "@src/main/a1")["at"], json!(t0 + 2));
        // Fresh enough: a page that opens now is not read again; the refresh button is.
        assert_eq!(reply(f.call(&other, "source.claim", args.clone(), t0 + 3))["decision"], "skip");
        let fresh = job(f.call(&other, "source.claim", json!({ "from": "aiUsage", "source": "main", "key": "a1", "reason": "manual", "fresh": true }), t0 + 4));
        assert!(fresh.fresh);
        f.p.put(&f.store, &fresh, Err(CallError::new(Code::NetError, "down")), t0 + 5);
        // On its clock: a minute after the last reading; the error keeps the data.
        let none = HashSet::new();
        assert!(f.p.due(t0 + 5 + MIN - 1, true, &none, false).jobs.is_empty());
        let due = f.p.due(t0 + 5 + MIN, true, &none, false);
        assert_eq!(due.jobs.len(), 1);
        let (_, events) = f.p.put(&f.store, &due.jobs[0], Ok(json!({ "providers": [] })), t0 + 6 + MIN);
        assert_eq!((events[0]["frame"].clone(), events[0]["error"].clone()), (Value::Null, Value::Null));
        // The card goes (to another page): its panel is the widget's runner now.
        f.p.frame_closed(&f.store, "card:1", t0 + 7 + MIN);
        let peek = reply(f.call(&panel, "source.peek", args.clone(), t0 + 8 + MIN));
        assert_eq!(peek["runner"], true);
        assert!(f.p.call(&f.store, &card, "source.claim", &args, t0 + 9 + MIN).is_err(), "a claim of a closed page");
        assert!(f.p.call(&f.store, &card, "source.peek", &args, t0 + 9 + MIN).is_err(), "nor a peek: it would be its widget's runner");
        // The window hidden: only widgets in the tray or a pill are read.
        assert!(f.p.due(t0 + 10 * MIN, false, &none, false).jobs.is_empty());
        assert_eq!(f.p.due(t0 + 10 * MIN, false, &HashSet::from(["claude-2".to_string()]), false).jobs.len(), 1);
    }

    #[test]
    fn a_new_refresh_is_heard_on_the_next_peek() {
        let f = Fixture::new("refresh");
        let t0 = 1_000_000_000;
        let card = Caller { refresh: Some(MIN), manifest: Some(MIN), ..page("glyx.claude-usage", "claude-1", "card:1") };
        let args = json!({ "from": "aiUsage", "source": "main", "key": "a1", "args": {}, "reason": "init" });
        let j = job(f.call(&card, "source.claim", args.clone(), t0));
        f.p.put(&f.store, &j, Ok(json!({})), t0);
        let none = HashSet::new();
        // 15 min in Settings: the page peeks again on the same key (glyx-sdk.js reconfigure), and
        // the next reading is 15 min after the last, not at the old minute.
        let slow = Caller { refresh: Some(15 * MIN), own: true, ..card };
        assert_eq!(reply(f.call(&slow, "source.peek", args.clone(), t0 + S))["every"], json!(15 * MIN));
        assert!(f.p.due(t0 + MIN, true, &none, false).jobs.is_empty());
        assert!(f.p.due(t0 + 15 * MIN - 1, true, &none, false).jobs.is_empty());
        let due = f.p.due(t0 + 15 * MIN, true, &none, false);
        assert_eq!(due.jobs.len(), 1);
        f.p.put(&f.store, &due.jobs[0], Ok(json!({})), t0 + 15 * MIN);
        // Back to 1 min 5 min later: what it has is older than that, so it is read at once.
        reply(f.call(&card, "source.peek", args.clone(), t0 + 20 * MIN));
        assert_eq!(f.p.due(t0 + 20 * MIN, true, &none, false).jobs.len(), 1);
    }

    #[test]
    fn a_plugin_reads_so_many_of_the_hosts_sources_at_once() {
        let f = Fixture::new("many");
        let t0 = 60 * MIN * 1000;
        let clock = page("glyx.clock", "clock-1", "card:5");
        let peek = |key: String| json!({ "from": "clock", "source": "main", "key": key, "args": { "tick": "second" } });
        for i in 0..MAX_FEEDS {
            f.call(&clock, "source.peek", peek(format!("k{i}")), t0);
        }
        // One more is refused; one it has is still its to ask; another plugin has its own count.
        let more = f.p.call(&f.store, &clock, "source.peek", &peek("one-more".into()), t0);
        assert!(matches!(more, Err(e) if e.code == Code::QuotaExceeded));
        f.call(&clock, "source.peek", peek("k0".into()), t0);
        f.call(&page("glyx.timer", "timer-1", "card:6"), "source.peek", peek("k0".into()), t0);
    }

    #[test]
    fn clock_ticks_the_pages_of_a_hidden_window() {
        let f = Fixture::new("clock");
        let t0 = 60 * MIN * 1000;
        let timer = page("glyx.timer", "timer-1", "headless:4");
        let clock = page("glyx.clock", "clock-1", "card:5");
        let second = json!({ "from": "clock", "source": "main", "key": "c2", "args": { "tick": "second" } });
        f.call(&timer, "source.peek", second.clone(), t0);
        f.call(&clock, "source.peek", second.clone(), t0);
        // Nothing to read: a claim never runs.
        assert_eq!(reply(f.call(&timer, "source.claim", json!({ "from": "clock", "source": "main", "key": "c2", "reason": "init" }), t0))["decision"], "skip");
        let routed = HashSet::from(["timer-1".to_string()]);
        // Shown, the pages keep their own time.
        assert!(f.p.due(t0 + S, true, &routed, false).clock.is_empty());
        // Hidden: every second for the routed page that ticks by the second, and at a new
        // minute for every page of the widgets in the tray or a pill.
        let d = f.p.due(t0 + 2 * S, false, &routed, false);
        assert_eq!(d.clock, [json!({ "unit": "second", "at": t0 + 2 * S, "frames": ["headless:4"] })]);
        assert!(d.jobs.is_empty());
        let d = f.p.due(t0 + MIN, false, &routed, false);
        assert_eq!(d.clock.len(), 2);
        assert_eq!((d.clock[1]["unit"].clone(), d.clock[1]["frames"].clone()), (json!("minute"), Value::Null));
        // A clock is no source the old refresh ticks need to leave out.
        assert!(f.p.instances().is_empty());
        f.p.frame_closed(&f.store, "headless:4", t0 + MIN + 1);
        assert_eq!(f.p.due(t0 + MIN + 2 * S, false, &routed, false).clock.len(), 0);
    }
}
