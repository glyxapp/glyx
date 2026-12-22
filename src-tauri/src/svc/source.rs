//! Sources (docs/widget-data.md §4.3, §5.2): the data a widget's page loads by its options,
//! which the host keeps. The page still runs `load` (RSS parses its feeds with the browser's
//! DOMParser); the host keeps the last data of each key in the plugin's cache file, says which
//! page runs the next load (`claim`, with a lease), so widgets showing the same key load it once,
//! keeps when each key is due again, backs off after a failure and holds off while offline.
//!
//! A key is (plugin, source, hash of what the request depends on, part): the page hashes what
//! its request depends on, so the host only ever sees a short id. Entries are shared by the
//! widgets of a plugin that have the same key; a widget's own (`owner`) when the source says
//! `shared: false`, for a Widget lab card (kept in memory, never on disk), and always for a
//! plugin without the `storage` permission, which keeps no more than `host.cache` let it (§8.4).

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;

use serde_json::{json, Value};

use crate::error::{CallError, Code, CallResult};
use crate::svc::storage::Storage;

/// A lease ends this long after it was given, like the SDK's REFRESH_LIMIT.
pub const LEASE_MS: u64 = 90_000;
/// What the failures in a row wait before the next try; after the last, the period (§5.2.3).
const BACKOFF_MS: [u64; 4] = [30_000, 60_000, 120_000, 300_000];
/// A source GitHub (or another service) rate-limits is not asked again sooner than this.
const RATE_LIMIT_MS: u64 = 15 * 60_000;
/// The first failure after the computer woke or the network came back is tried again this
/// soon, without counting (§5.2.4): the network often needs a moment.
const RESUME_RETRY_MS: u64 = 10_000;
const RESUME_WINDOW_MS: u64 = 60_000;
/// How long data stays usable when its loads fail, unless the source says otherwise.
pub const KEEP_MS: u64 = 86_400_000;
/// The longest period a page's `every` asks for: 30 days. Longer is held to this.
const MAX_EVERY_MS: u64 = 30 * 86_400_000;
/// How many keys (with `each`, parts) of its sources one plugin's pages use at once.
const MAX_KEYS: usize = 2000;
/// Data this large goes in the event; a page reads larger data with `source.peek`.
const EVENT_DATA_BYTES: usize = 64 * 1024;
/// All the sources of a plugin without the `storage` permission.
const UNSHARED_BYTES: usize = 1024 * 1024;
/// A lease that ran out is remembered this long, so a late put can still land when nothing
/// newer did.
const EXPIRED_MS: u64 = 10 * 60_000;
/// How often entries no widget uses and past their `keep` are dropped.
const SWEEP_MS: u64 = 3_600_000;
/// A page that went away is remembered this long, so a claim it sent just before is not taken
/// for a page that uses the key: it would hold the lease and hear the ticks of a page no one runs.
const CLOSED_MS: u64 = 60_000;
/// What Widget lab cards put stays in memory: at most this many entries, the oldest go.
const LAB_ENTRIES: usize = 64;
/// A loop this much later than its second means the computer slept.
const SLEPT_MS: u64 = 60_000;

/// One cached key of a source.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Id {
    pub plugin: String,
    pub source: String,
    /// The page's hash of what the request depends on.
    pub key: String,
    /// With `each`, the part (a feed's URL, a repo).
    pub part: Option<String>,
    /// The widget whose own entry it is; none when shared.
    pub owner: Option<String>,
}

impl Id {
    /// Its key in the plugin's cache file.
    pub(crate) fn file_key(&self) -> String {
        let mut k = format!("@src/{}/{}", self.source, self.key);
        if let Some(o) = &self.owner {
            k.push('~');
            k.push_str(o);
        }
        if let Some(p) = &self.part {
            k.push('/');
            k.push_str(p);
        }
        k
    }

    fn lab(&self) -> bool {
        self.owner.as_deref().is_some_and(|o| o.starts_with("lab~"))
    }

    /// Siblings: the parts of one key of one source.
    fn same_key(&self, o: &Id) -> bool {
        self.plugin == o.plugin && self.source == o.source && self.key == o.key && self.owner == o.owner
    }
}

/// Who calls: a page (`frame`) of widget `instance`, and what the host knows of it.
pub struct Caller<'a> {
    pub plugin: &'a str,
    pub instance: &'a str,
    pub frame: &'a str,
    /// The plugin has the `storage` permission, so its widgets may share entries.
    pub storage: bool,
    /// The widget's refresh in ms: its own from glyx.yml when `own`, else the manifest's.
    pub refresh: Option<u64>,
    pub own: bool,
    /// The manifest's refresh in ms, for a source after the first (§4.3.3).
    pub manifest: Option<u64>,
}

impl Caller<'_> {
    fn lab(&self) -> bool {
        self.instance.starts_with("lab~")
    }

    /// The period of a source (§4.3): the widget's `refresh:` in glyx.yml, else the source's
    /// `every`, else the manifest's default. 0: only when the page asks. A source after the first
    /// of a widget's `sources` (`first`: false) does not follow the widget's own refresh (§4.3.3).
    pub(crate) fn period(&self, every: Option<u64>, first: bool) -> u64 {
        match every {
            Some(e) if !(first && self.own) => e,
            _ if first => self.refresh.unwrap_or(0),
            _ => self.manifest.unwrap_or(0),
        }
    }
}

/// Why a page asks to load (§5.2.2).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reason {
    Init,
    Interval,
    Manual,
    Config,
    Route,
    Resume,
    Retry,
}

impl Reason {
    fn parse(s: &str) -> CallResult<Self> {
        Ok(match s {
            "init" => Reason::Init,
            "interval" => Reason::Interval,
            "manual" => Reason::Manual,
            "config" => Reason::Config,
            "route" => Reason::Route,
            "resume" => Reason::Resume,
            "retry" => Reason::Retry,
            _ => return Err(CallError::bad_args(format!("unknown reason \"{s}\""))),
        })
    }
}

/// What the host keeps of a key (§5.2.1): the data last put and when, the last error and when,
/// the failures in a row, the widgets that put it, when it was last written and how long its
/// data stays usable.
#[derive(Debug, Clone, Default, PartialEq)]
struct Entry {
    data: Option<Value>,
    at: Option<u64>,
    error: Option<Value>,
    err_at: Option<u64>,
    fails: u32,
    /// A rate limit (RATE_LIMITED, or the service said when): no page loads it before this.
    until: Option<u64>,
    users: Vec<String>,
    used: u64,
    keep: u64,
}

impl Entry {
    fn of(v: &Value) -> Self {
        let n = |k: &str| v.get(k).and_then(Value::as_u64);
        Entry {
            data: v.get("data").filter(|d| !d.is_null()).cloned(),
            at: n("at"),
            error: v.get("error").filter(|e| !e.is_null()).cloned(),
            err_at: n("errAt"),
            fails: n("fails").unwrap_or(0) as u32,
            until: n("until"),
            users: v.get("users").and_then(Value::as_array).map(|u| u.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default(),
            used: n("used").unwrap_or(0),
            keep: n("keep").unwrap_or(KEEP_MS),
        }
    }

    fn to_value(&self) -> Value {
        json!({
            "data": self.data, "at": self.at, "error": self.error, "errAt": self.err_at,
            "fails": self.fails, "until": self.until, "users": self.users, "used": self.used, "keep": self.keep,
        })
    }

    /// Its data when still within `keep` (§5.2.3); older data is not shown.
    fn usable(&self, keep: u64, now: u64) -> Option<&Value> {
        self.data.as_ref().filter(|_| self.at.is_some_and(|at| at.saturating_add(keep) >= now))
    }
}

/// A page that runs a key's load, until it puts or fails, its frame closes or `LEASE_MS` pass.
#[derive(Debug, Clone)]
struct Lease {
    token: String,
    frame: String,
    started: u64,
    expires: u64,
}

/// A page that uses a key, with the period it wants.
#[derive(Debug, Clone)]
struct User {
    instance: String,
    every: u64,
}

/// What the host knows of a key while pages use it: who, who runs its load, who waits for it,
/// and when it is due.
#[derive(Debug, Default)]
struct Key {
    users: HashMap<String, User>,
    lease: Option<Lease>,
    waiting: HashSet<String>,
    /// When the period next runs it (ms), with none while no page wants a period.
    next: Option<u64>,
    /// When a failure is tried again.
    retry_at: Option<u64>,
    /// The resume (ms) whose free retry this key took.
    resume_used: Option<u64>,
}

impl Key {
    /// The shortest period of its pages; 0 when none has one.
    fn period(&self) -> u64 {
        self.users.values().map(|u| u.every).filter(|e| *e > 0).min().unwrap_or(0)
    }

    /// The page that hears the key is due: a card before a panel, the same one each time. With
    /// `hidden` (the window is hidden), one of the widgets in the tray or a pill, which keep
    /// ticking; none when no widget of the key is there.
    fn runner(&self, hidden: Option<&HashSet<String>>) -> Option<(&String, &User)> {
        self.users
            .iter()
            .filter(|(_, u)| !u.instance.starts_with("lab~") && hidden.is_none_or(|r| r.contains(&u.instance)))
            .min_by_key(|(f, _)| (f.starts_with("panel:"), f.as_str()))
    }
}

struct Inner {
    online: bool,
    keys: HashMap<Id, Key>,
    /// Leases that ran out or whose page closed: token -> (key, started, when it ended).
    expired: HashMap<String, (Id, u64, u64)>,
    /// What Widget lab cards put: never written to disk.
    lab: HashMap<Id, Value>,
    /// Widget lab instances told to act as if offline (the lab's Data tab).
    lab_offline: HashSet<String>,
    /// Pages that went away (`frame_closed`), and when.
    closed: HashMap<String, u64>,
    seq: u64,
    seed: u64,
    /// When the computer last woke, or the network came back.
    resumed: Option<u64>,
    /// When `due` last ran (ms), to tell that the computer slept.
    last_due: Option<u64>,
    swept: u64,
}

pub struct Sources {
    inner: Mutex<Inner>,
}

impl Default for Sources {
    fn default() -> Self {
        Self::new()
    }
}

/// A key that is due: the page told (frame, instance), the key, and why ("interval", "retry").
type Tick = (String, String, Id, &'static str);
/// What the parts of one key have alike (`Id::same_key`): plugin, source, key, owner.
type Group<'a> = (&'a str, &'a str, &'a str, Option<&'a str>);

/// What the shell is told: `glyx:source` events and `glyx:tick` ticks of sources.
#[derive(Debug, Default, PartialEq)]
pub struct Due {
    pub ticks: Vec<Value>,
    pub events: Vec<Value>,
    /// The computer slept: the shell refreshes every page with "resume".
    pub woke: bool,
}

impl Sources {
    pub fn new() -> Self {
        let seed = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(1, |d| d.as_nanos() as u64) | 1;
        Sources {
            inner: Mutex::new(Inner {
                online: true,
                keys: HashMap::new(),
                expired: HashMap::new(),
                lab: HashMap::new(),
                lab_offline: HashSet::new(),
                closed: HashMap::new(),
                seq: 0,
                seed,
                resumed: None,
                last_due: None,
                swept: 0,
            }),
        }
    }

    /// `source.peek`, `source.claim`, `source.put`, `source.fail` and `source.leave` of a page
    /// (docs/widget-data.md §8.4): the reply, and the `glyx:source` events to send.
    pub fn call(&self, store: &Storage, c: &Caller, method: &str, args: &Value, now: u64) -> CallResult<(Value, Vec<Value>)> {
        let source = args.get("source").and_then(Value::as_str).filter(|s| name_ok(s));
        let source = source.ok_or_else(|| CallError::bad_args("source must be a name of 1–32 letters, digits, \"-\", \"_\" or \".\""))?;
        let key = args.get("key").and_then(Value::as_str).filter(|k| hash_ok(k));
        let key = key.ok_or_else(|| CallError::bad_args("key must be the source key's hash: 1–64 letters, digits, \"-\" or \"_\""))?;
        let part = match args.get("part") {
            None | Some(Value::Null) => None,
            Some(Value::String(p)) if !p.is_empty() && p.len() <= 512 && !p.chars().any(char::is_control) => Some(p.clone()),
            Some(_) => return Err(CallError::bad_args("part must be a text of 1–512 bytes")),
        };
        let shared = args.get("shared").and_then(Value::as_bool).unwrap_or(true);
        let owner = (c.lab() || !shared || !c.storage).then(|| c.instance.to_string());
        let id = Id { plugin: c.plugin.to_string(), source: source.to_string(), key: key.to_string(), part, owner };
        // Held to `MAX_EVERY_MS`: the page's number is added to the time now, and one near u64::MAX
        // would overflow (a panic, which ends the app in a release build).
        let every = match args.get("every") {
            None | Some(Value::Null) => None,
            Some(v) => Some(v.as_u64().ok_or_else(|| CallError::bad_args("every must be a number of ms"))?.min(MAX_EVERY_MS)),
        };
        let keep = match args.get("keep") {
            None | Some(Value::Null) => KEEP_MS,
            Some(Value::String(s)) if s == "forever" => u64::MAX,
            Some(v) => v.as_u64().filter(|k| *k > 0).ok_or_else(|| CallError::bad_args("keep must be a number of ms or \"forever\""))?,
        };
        let first = args.get("first").and_then(Value::as_bool).unwrap_or(true);
        let period = c.period(every, first);
        let lease = || args.get("lease").and_then(Value::as_str).ok_or_else(|| CallError::bad_args("lease is required"));
        let mut inner = self.inner.lock().unwrap();
        // So many keys of one plugin at once, and no more: each is looked at every second, and a
        // page could claim them without end (a part's name is its own to make up).
        if method == "source.claim" && !inner.keys.contains_key(&id) && inner.keys.keys().filter(|k| k.plugin == id.plugin).count() >= MAX_KEYS {
            return Err(CallError::new(Code::QuotaExceeded, format!("a plugin's widgets keep at most {MAX_KEYS} keys and parts of their sources at once")));
        }
        // A claim the page sent just before it went away: it would use the key again.
        if method == "source.claim" && inner.closed.contains_key(c.frame) {
            return Err(CallError::new(Code::FrameClosed, "this page was closed"));
        }
        match method {
            "source.peek" => {
                let e = inner.entry(store, &id);
                let next = inner.keys.get(&id).and_then(|k| k.next);
                Ok((json!({ "data": e.usable(keep, now), "at": e.at, "error": e.error, "every": period, "next": next }), Vec::new()))
            }
            "source.claim" => {
                let reason = Reason::parse(args.get("reason").and_then(Value::as_str).unwrap_or("manual"))?;
                let fresh = args.get("fresh").and_then(Value::as_bool).unwrap_or(false);
                Ok((inner.claim(Ask { store, c, id: &id, keep, now }, reason, fresh, period), Vec::new()))
            }
            "source.put" => {
                let data = args.get("data").cloned().unwrap_or(Value::Null);
                let error = match args.get("quality").and_then(Value::as_str) {
                    Some("partial") => Some(json!({ "code": Code::Partial, "message": args.get("error").and_then(Value::as_str).unwrap_or(""), "at": now })),
                    _ => None,
                };
                let room = (!c.storage).then_some(UNSHARED_BYTES);
                inner.put(Ask { store, c, id: &id, keep, now }, lease()?, data, error, room)
            }
            "source.fail" => {
                let error = args.get("error").cloned().unwrap_or(Value::Null);
                inner.fail(Ask { store, c, id: &id, keep, now }, lease()?, &error, period)
            }
            "source.leave" => Ok((Value::Null, inner.leave(&id, c.frame, now))),
            other => Err(CallError::bad_args(format!("unknown method \"{other}\""))),
        }
    }

    /// A page went away (`frame_closed`, §8.4): its leases end, the pages waiting for them may
    /// claim, and it no longer uses its keys.
    pub fn frame_closed(&self, frame: &str, now: u64) -> Vec<Value> {
        let mut inner = self.inner.lock().unwrap();
        inner.closed.insert(frame.to_string(), now);
        let ids: Vec<Id> = inner.keys.iter().filter(|(_, k)| k.users.contains_key(frame) || k.waiting.contains(frame) || k.lease.as_ref().is_some_and(|l| l.frame == frame)).map(|(id, _)| id.clone()).collect();
        ids.iter().flat_map(|id| inner.leave(id, frame, now)).collect()
    }

    /// The Widget lab opens `lab` again (bridge.rs lab_open): what an earlier preview put goes,
    /// so it starts from the user's data, as its storage does.
    pub fn lab_clear(&self, lab: &str) {
        let mut inner = self.inner.lock().unwrap();
        inner.lab.retain(|id, _| id.owner.as_deref() != Some(lab));
        inner.lab_offline.remove(lab);
    }

    /// What the Widget lab's Data tab shows of lab instance `lab` (docs/widget-data.md §11.3):
    /// each key its cards use or put, with its data's time, size and error, its failures, when
    /// it is tried again and whether a load runs. Only the lab's own entries, else the shared
    /// one it reads (never written).
    pub fn lab_info(&self, store: &Storage, lab: &str, now: u64) -> Value {
        let inner = self.inner.lock().unwrap();
        let mut ids: Vec<Id> = inner.keys.iter().filter(|(_, k)| k.users.values().any(|u| u.instance == lab)).map(|(id, _)| id.clone()).collect();
        ids.extend(inner.lab.keys().filter(|id| id.owner.as_deref() == Some(lab) && !inner.keys.contains_key(id)).cloned());
        ids.sort_by(|a, b| (&a.source, &a.key, &a.part).cmp(&(&b.source, &b.key, &b.part)));
        let keys: Vec<Value> = ids
            .iter()
            .map(|id| {
                let e = inner.entry(store, id);
                let k = inner.keys.get(id);
                json!({
                    "source": id.source, "keyHash": id.key, "part": id.part, "at": e.at, "error": e.error, "fails": e.fails,
                    "size": e.data.as_ref().map_or(0, crate::files::json_len),
                    "own": inner.lab.contains_key(id), "every": k.map_or(0, Key::period),
                    "retryAt": k.and_then(|k| k.retry_at), "loading": k.and_then(|k| k.lease.as_ref()).is_some_and(|l| l.expires > now),
                    "frames": k.map_or(0, |k| k.users.len()),
                })
            })
            .collect();
        json!({ "online": inner.online && !inner.lab_offline.contains(lab), "offline": inner.lab_offline.contains(lab), "keys": keys })
    }

    /// The lab's Data tab acts on lab instance `lab` only: `offline` makes its claims skip with
    /// OFFLINE (the app's network is left alone); `age` moves the data of its keys `ms` back, as
    /// its own entries (made from the shared ones it read), so a card drawn again finds it old.
    pub fn lab_act(&self, store: &Storage, lab: &str, offline: Option<bool>, age: Option<u64>) {
        let mut inner = self.inner.lock().unwrap();
        match offline {
            Some(true) => {
                inner.lab_offline.insert(lab.to_string());
            }
            Some(false) => {
                inner.lab_offline.remove(lab);
            }
            None => {}
        }
        let Some(ms) = age else { return };
        let ids: Vec<Id> = inner.keys.iter().filter(|(id, k)| id.lab() && id.owner.as_deref() == Some(lab) && !k.users.is_empty()).map(|(id, _)| id.clone()).collect();
        let ids: Vec<Id> = ids.into_iter().chain(inner.lab.keys().filter(|id| id.owner.as_deref() == Some(lab)).cloned()).collect::<HashSet<_>>().into_iter().collect();
        for id in ids {
            let mut e = inner.entry(store, &id);
            e.at = e.at.map(|t| t.saturating_sub(ms));
            e.err_at = e.err_at.map(|t| t.saturating_sub(ms));
            inner.lab.insert(id, e.to_value());
        }
    }

    /// The network went away or came back (`net_state`): while offline a claim is skipped with
    /// OFFLINE and nothing is due; coming back counts as a resume.
    pub fn set_online(&self, online: bool, now: u64) {
        let mut inner = self.inner.lock().unwrap();
        if online && !inner.online {
            inner.resumed = Some(now);
        }
        inner.online = online;
    }

    /// The widgets whose sources the host keeps the time of: scheduler.rs leaves them out of its
    /// own refresh ticks.
    pub fn instances(&self) -> HashSet<String> {
        let inner = self.inner.lock().unwrap();
        inner.keys.values().flat_map(|k| k.users.values().map(|u| u.instance.clone())).collect()
    }

    /// Run once a second (scheduler.rs): leases that ran out, keys that are due, and whether the
    /// computer slept. `shown`: the window is up; else only widgets in `routed` (the tray, a
    /// pill) are told, as scheduler.rs does.
    pub fn due(&self, store: &Storage, now: u64, shown: bool, routed: &HashSet<String>) -> Due {
        let mut guard = self.inner.lock().unwrap();
        let inner = &mut *guard;
        let mut out = Due::default();
        // A loop that ran far later than a second after the last: the computer slept (§5.2.4).
        if inner.last_due.is_some_and(|t| now > t + SLEPT_MS) {
            inner.resumed = Some(now);
            out.woke = true;
        }
        inner.last_due = Some(now);
        let ran_out: Vec<Id> = inner.keys.iter().filter(|(_, k)| k.lease.as_ref().is_some_and(|l| l.expires <= now)).map(|(id, _)| id.clone()).collect();
        for id in ran_out {
            out.events.extend(inner.release(&id, now));
        }
        inner.expired.retain(|_, (_, _, at)| *at + EXPIRED_MS > now);
        inner.closed.retain(|_, at| *at + CLOSED_MS > now);
        if now >= inner.swept + SWEEP_MS {
            inner.swept = now;
            let live: HashSet<String> = inner.keys.keys().map(Id::file_key).collect();
            store.source_sweep(|_, k, v| {
                let e = Entry::of(v);
                let last = [e.at, e.err_at, Some(e.used)].into_iter().flatten().max().unwrap_or(0);
                live.contains(k) || last.saturating_add(e.keep) >= now
            });
        }
        if !inner.online {
            return out;
        }
        let seed = &mut inner.seed;
        let hidden = (!shown).then_some(routed);
        let mut due: Vec<Tick> = Vec::new();
        for (id, k) in inner.keys.iter_mut() {
            let period = k.period();
            let Some((frame, user)) = k.runner(hidden).map(|(f, u)| (f.clone(), u.instance.clone())) else { continue };
            if k.lease.as_ref().is_some_and(|l| l.expires > now) {
                continue;
            }
            // While a failure waits for its retry, the period does not run it sooner.
            let reason = match k.retry_at {
                Some(t) if t <= now => "retry",
                Some(_) => continue,
                None if period > 0 && k.next.is_some_and(|t| t <= now) => "interval",
                None => continue,
            };
            k.retry_at = None;
            k.next = (period > 0).then(|| now.saturating_add(jitter(period, seed)));
            due.push((frame, user, id.clone(), reason));
        }
        // The other parts of a key due soon come along, so a widget loads its parts together: a
        // part not due itself, of a key (`same_key`) that has a part due for the same page. Each
        // key is looked at once, against what is due noted by key. Looked for from each due part
        // through every key, and each find against all that was due, thousands of parts of one
        // page took minutes here, under the lock every source call and the clock wait on.
        let have: HashSet<&Id> = due.iter().map(|d| &d.2).collect();
        let mut pages: HashMap<Group<'_>, Vec<(&String, &String)>> = HashMap::new();
        for (frame, user, id, _) in &due {
            let of = pages.entry((id.plugin.as_str(), id.source.as_str(), id.key.as_str(), id.owner.as_deref())).or_default();
            if !of.iter().any(|(f, _)| *f == frame) {
                of.push((frame, user));
            }
        }
        let mut more: Vec<Tick> = Vec::new();
        for (o, k) in inner.keys.iter_mut() {
            let Some(of) = pages.get(&(o.plugin.as_str(), o.source.as_str(), o.key.as_str(), o.owner.as_deref())).filter(|_| !have.contains(o)) else { continue };
            let soon = now.saturating_add(k.period() / 10);
            if k.lease.is_some() || !k.next.is_some_and(|t| t <= soon) {
                continue;
            }
            let Some((frame, user)) = k.runner(hidden).and_then(|(f, _)| of.iter().find(|(d, _)| *d == f)).copied() else { continue };
            k.next = Some(now.saturating_add(jitter(k.period(), &mut inner.seed)));
            more.push((frame.clone(), user.clone(), o.clone(), "interval"));
        }
        due.extend(more);
        // One tick per page, source, key and reason, with its parts.
        let mut ticks: Vec<(Tick, Vec<Option<String>>)> = Vec::new();
        for t in due {
            match ticks.iter_mut().find(|(o, _)| o.0 == t.0 && o.3 == t.3 && o.2.same_key(&t.2)) {
                Some((_, parts)) => parts.push(t.2.part.clone()),
                None => {
                    let part = t.2.part.clone();
                    ticks.push((t, vec![part]));
                }
            }
        }
        out.ticks = ticks
            .into_iter()
            .map(|((frame, instance, id, reason), parts)| {
                json!({ "plugin": id.plugin, "instance": instance, "frame": frame, "source": id.source, "keyHash": id.key, "owner": id.owner, "parts": parts, "reason": reason })
            })
            .collect();
        out
    }
}

/// What a page's claim, put or fail of a source key goes with: the store, the page, the key, how
/// long its data stays usable (`keep`, ms) and the time.
#[derive(Clone, Copy)]
struct Ask<'a> {
    store: &'a Storage,
    c: &'a Caller<'a>,
    id: &'a Id,
    keep: u64,
    now: u64,
}

impl Inner {
    /// A key's entry: a Widget lab card's own, else the plugin's.
    fn entry(&self, store: &Storage, id: &Id) -> Entry {
        if id.lab() {
            if let Some(v) = self.lab.get(id) {
                return Entry::of(v);
            }
            let shared = Id { owner: None, ..id.clone() };
            return store.source_with(&id.plugin, &shared.file_key(), Entry::of);
        }
        // Read where the store keeps it: one copy of its data, into the entry.
        store.source_with(&id.plugin, &id.file_key(), Entry::of)
    }

    fn save(&mut self, store: &Storage, id: &Id, e: &Entry, room: Option<usize>) -> CallResult<()> {
        if id.lab() {
            self.lab.insert(id.clone(), e.to_value());
            if self.lab.len() > LAB_ENTRIES {
                let oldest = self.lab.iter().min_by_key(|(_, v)| v.get("used").and_then(Value::as_u64).unwrap_or(0)).map(|(o, _)| o.clone());
                if let Some(o) = oldest {
                    self.lab.remove(&o);
                }
            }
            return Ok(());
        }
        store.source_set(&id.plugin, &id.file_key(), e.to_value(), room)
    }

    /// Notes page `c` uses key `id` with `period`, and when the key is next due.
    fn use_key(&mut self, c: &Caller, id: &Id, period: u64, at: Option<u64>, now: u64) -> &mut Key {
        let seed = &mut self.seed;
        let k = self.keys.entry(id.clone()).or_default();
        let before = k.period();
        k.users.insert(c.frame.to_string(), User { instance: c.instance.to_string(), every: period });
        let p = k.period();
        if p == 0 {
            k.next = None;
        } else if k.next.is_none() || p < before {
            // The first time is one period after the data it has (the page loads at once
            // when it has none), or after now.
            let base = at.filter(|at| at + p > now).unwrap_or(now);
            let next = base + jitter(p, seed);
            k.next = Some(k.next.map_or(next, |n| n.min(next)));
        }
        k
    }

    fn claim(&mut self, ask: Ask, reason: Reason, fresh: bool, period: u64) -> Value {
        let Ask { store, c, id, keep, now } = ask;
        let e = self.entry(store, id);
        // The Widget lab's Data tab may have a lab instance act offline.
        let online = self.online && !self.lab_offline.contains(c.instance);
        self.seq += 1;
        let token = format!("{:x}.{:x}", self.seq, jitter_seed(&mut self.seed));
        let k = self.use_key(c, id, period, e.at, now);
        // A rate limit outlives the pages that hit it: the key is tried again when it ends.
        let until = e.until.filter(|u| *u > now);
        if k.retry_at.is_none() {
            k.retry_at = until;
        }
        // The key's period: the shortest any page using it wants.
        let period = k.period();
        let next = k.next;
        if !online {
            return json!({ "decision": "skip", "error": { "code": Code::Offline, "message": "No network. Glyx tries again when it is back.", "at": now }, "every": period, "next": next });
        }
        if let Some(l) = k.lease.as_ref().filter(|l| l.expires > now && l.frame != c.frame) {
            k.waiting.insert(c.frame.to_string());
            return json!({ "decision": "wait", "startedAt": l.started, "every": period, "next": next });
        }
        // Rate-limited (§5.2.3): only its retry, or the refresh button, asks the service sooner.
        if let Some(until) = until.filter(|_| reason != Reason::Retry && !(reason == Reason::Manual && fresh)) {
            return json!({ "decision": "skip", "error": e.error, "retryAt": until, "every": period, "next": next });
        }
        let ok = e.usable(keep, now).is_some() && e.error.as_ref().is_none_or(|x| x.get("code").and_then(Value::as_str) == Some("PARTIAL"));
        let age = e.at.map_or(u64::MAX, |at| now.saturating_sub(at));
        // Fresh enough: a period of 0 keeps what it has while it is within keep.
        let recent = |within: u64| ok && (period == 0 || age < within);
        let skip = match reason {
            Reason::Manual if fresh => false,
            Reason::Init | Reason::Manual | Reason::Config | Reason::Route => recent(period / 2),
            // Another page ran it within half a period (two widgets on one key).
            Reason::Interval => ok && period > 0 && age < period / 2,
            Reason::Resume => recent(period.max(1)),
            Reason::Retry => false,
        };
        if skip {
            return json!({ "decision": "skip", "every": period, "next": next });
        }
        if let Some(old) = k.lease.take() {
            // The same page claimed again (a new key's load replaced the one it ran).
            self.expired.insert(old.token, (id.clone(), old.started, now));
        }
        let k = self.keys.get_mut(id).unwrap();
        k.waiting.remove(c.frame);
        k.lease = Some(Lease { token: token.clone(), frame: c.frame.to_string(), started: now, expires: now + LEASE_MS });
        json!({ "decision": "run", "lease": token, "startedAt": now, "every": period, "next": next })
    }

    /// Whether `token` may still write `id`: the live lease, or one that ended (ran out, its
    /// page closed, replaced) and started after the data now kept (§5.2.5). One that ran out
    /// but that `due` has not let go of yet is one that ended.
    fn check(&mut self, id: &Id, token: &str, at: Option<u64>, now: u64) -> CallResult<u64> {
        let newer = |started: u64| at.is_none_or(|at| started > at);
        let k = self.keys.get_mut(id);
        if let Some(l) = k.and_then(|k| k.lease.take_if(|l| l.token == token && (l.expires > now || newer(l.started)))) {
            return Ok(l.started);
        }
        match self.expired.get(token) {
            Some((of, started, _)) if of == id && newer(*started) => {
                let started = *started;
                self.expired.remove(token);
                Ok(started)
            }
            _ => Err(CallError::new(Code::StaleLease, "the lease of this load ran out or was replaced; nothing was kept")),
        }
    }

    fn put(&mut self, ask: Ask, token: &str, data: Value, error: Option<Value>, room: Option<usize>) -> CallResult<(Value, Vec<Value>)> {
        let Ask { store, c, id, keep, now } = ask;
        let mut e = self.entry(store, id);
        // A Widget lab card starts its own entry from the shared one it read.
        if id.lab() && !self.lab.contains_key(id) {
            e = Entry::default();
        }
        self.check(id, token, e.at, now)?;
        let event_data = crate::files::json_len(&data) <= EVENT_DATA_BYTES;
        e.data = Some(data);
        e.at = Some(now);
        e.err_at = error.as_ref().map(|_| now);
        e.error = error;
        e.fails = 0;
        e.until = None;
        e.used = now;
        e.keep = keep;
        if !e.users.iter().any(|u| u == c.instance) {
            e.users.push(c.instance.to_string());
            if e.users.len() > 16 {
                e.users.remove(0);
            }
        }
        let saved = self.save(store, id, &e, room);
        let seed = &mut self.seed;
        if let Some(k) = self.keys.get_mut(id) {
            k.retry_at = None;
            k.waiting.clear();
            let p = k.period();
            k.next = (p > 0).then(|| now.saturating_add(jitter(p, seed)));
        }
        // Too large to keep (§4.3.1): the page still shows it; the pages waiting are told they
        // may claim, as nothing came of the lease.
        if let Err(err) = saved {
            log::debug!(target: "plugin", "[{}] source \"{}\": {}", id.plugin, id.source, err.message);
            let mut ev = event(id, "release", Some(c), &Entry::default());
            ev["claimable"] = json!(true);
            return Ok((json!({ "at": null, "error": { "code": err.code, "message": err.message } }), vec![ev]));
        }
        let mut ev = event(id, "put", Some(c), &e);
        if event_data {
            ev["data"] = e.data.clone().unwrap_or(Value::Null);
        }
        Ok((json!({ "at": now }), vec![ev]))
    }

    fn fail(&mut self, ask: Ask, token: &str, error: &Value, period: u64) -> CallResult<(Value, Vec<Value>)> {
        let Ask { store, c, id, keep, now } = ask;
        let mut e = self.entry(store, id);
        if id.lab() && !self.lab.contains_key(id) {
            e.users.clear();
        }
        self.check(id, token, e.at, now)?;
        let text = |k: &str| error.get(k).and_then(Value::as_str).unwrap_or("").chars().take(500).collect::<String>();
        let code = Some(text("code")).filter(|s| !s.is_empty() && s.len() <= 32).unwrap_or_else(|| "ERROR".into());
        let retry_after = error.get("retryAfter").and_then(Value::as_u64);
        let limited = code == "RATE_LIMITED" || retry_after.is_some();
        // The first failure since a resume is tried again soon, without counting (§5.2.4); not a
        // rate limit, which says itself how long to wait.
        let resumed = self.resumed.filter(|r| now < r + RESUME_WINDOW_MS);
        let mut k = self.keys.get_mut(id);
        let period = k.as_ref().map_or(period, |k| k.period().max(period));
        let free = !limited && resumed.is_some() && k.as_ref().is_some_and(|k| k.resume_used != resumed);
        let wait = if free {
            RESUME_RETRY_MS
        } else {
            e.fails += 1;
            backoff(e.fails, period, &code, retry_after)
        };
        if let Some(k) = k.as_mut() {
            if free {
                k.resume_used = resumed;
            }
            k.retry_at = Some(now.saturating_add(wait));
            k.waiting.clear();
        }
        e.until = limited.then_some(now.saturating_add(wait));
        e.error = Some(json!({ "code": code, "message": text("message"), "at": now }));
        e.err_at = Some(now);
        e.keep = keep;
        e.used = now;
        // Data past keep goes (§5.2.3): the widget shows the error alone.
        if e.usable(keep, now).is_none() {
            e.data = None;
            e.at = None;
        }
        let _ = self.save(store, id, &e, None);
        Ok((json!({ "retryAt": now.saturating_add(wait) }), vec![event(id, "fail", Some(c), &e)]))
    }

    /// Page `frame` no longer uses `id`: its lease ends and the pages waiting may claim.
    fn leave(&mut self, id: &Id, frame: &str, now: u64) -> Vec<Value> {
        let Some(k) = self.keys.get_mut(id) else { return Vec::new() };
        k.users.remove(frame);
        k.waiting.remove(frame);
        let mine = k.lease.as_ref().is_some_and(|l| l.frame == frame);
        let out = if mine { self.release(id, now) } else { Vec::new() };
        if self.keys.get(id).is_some_and(|k| k.users.is_empty() && k.lease.is_none()) {
            self.keys.remove(id);
        }
        out
    }

    /// Ends a key's lease (it ran out, or its page closed or left the key); the pages waiting
    /// for it are told they may claim.
    fn release(&mut self, id: &Id, now: u64) -> Vec<Value> {
        let Some(k) = self.keys.get_mut(id) else { return Vec::new() };
        let Some(l) = k.lease.take() else { return Vec::new() };
        self.expired.insert(l.token, (id.clone(), l.started, now));
        let mut ev = event(id, "release", None, &Entry::default());
        ev["claimable"] = json!(true);
        vec![ev]
    }
}

/// A `glyx:source` event (§8.4): what changed of which key, and which page did it.
fn event(id: &Id, kind: &str, c: Option<&Caller>, e: &Entry) -> Value {
    json!({
        "plugin": id.plugin, "source": id.source, "keyHash": id.key, "part": id.part, "owner": id.owner, "kind": kind,
        "at": e.at, "error": e.error, "instance": c.map(|c| c.instance), "frame": c.map(|c| c.frame),
    })
}

/// How long the `fails`-th failure in a row waits (§5.2.3): 30 s, 1 min, 2 min, 5 min, then the
/// period, never longer than the period; a rate limit at least 15 min, or what the service said.
fn backoff(fails: u32, period: u64, code: &str, retry_after: Option<u64>) -> u64 {
    let step = BACKOFF_MS.get(fails.saturating_sub(1) as usize).copied().unwrap_or(if period > 0 { period } else { BACKOFF_MS[3] });
    let mut wait = if period > 0 { step.min(period) } else { step };
    if code == "RATE_LIMITED" {
        wait = wait.max(RATE_LIMIT_MS);
    }
    if let Some(s) = retry_after {
        wait = wait.max(s.saturating_mul(1000).min(86_400_000));
    }
    wait
}

pub(crate) fn name_ok(s: &str) -> bool {
    (1..=32).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
}

pub(crate) fn hash_ok(s: &str) -> bool {
    (1..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn jitter_seed(seed: &mut u64) -> u64 {
    *seed ^= *seed << 13;
    *seed ^= *seed >> 7;
    *seed ^= *seed << 17;
    *seed
}

/// ±10% of `ms`, like scheduler.rs, so keys of one period do not all load at the same moment.
fn jitter(ms: u64, seed: &mut u64) -> u64 {
    let factor = 0.9 + (jitter_seed(seed) % 2001) as f64 / 10_000.0;
    (ms as f64 * factor) as u64
}

#[cfg(test)]
mod tests {
    use super::*;

    const MIN: u64 = 60_000;

    struct Fixture {
        dir: std::path::PathBuf,
        store: Storage,
        sources: Sources,
    }

    impl Fixture {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("glyx-source-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            Fixture { store: Storage::new(dir.clone()), dir, sources: Sources::new() }
        }

        fn call(&self, c: &Caller, method: &str, args: Value, now: u64) -> CallResult<(Value, Vec<Value>)> {
            self.sources.call(&self.store, c, method, &args, now)
        }

        /// `Sources::due`, as the clock calls it every second: the jumps of a test's time are
        /// not a computer that slept.
        fn due(&self, now: u64, shown: bool, routed: &HashSet<String>) -> Due {
            self.sources.inner.lock().unwrap().last_due = Some(now.saturating_sub(1000));
            self.sources.due(&self.store, now, shown, routed)
        }

        fn claim(&self, c: &Caller, reason: &str, now: u64) -> Value {
            self.call(c, "source.claim", json!({ "source": "main", "key": "k1", "reason": reason }), now).unwrap().0
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn page<'a>(instance: &'a str, frame: &'a str) -> Caller<'a> {
        Caller { plugin: "glyx.rss", instance, frame, storage: true, refresh: Some(10 * MIN), own: false, manifest: Some(10 * MIN) }
    }

    #[test]
    fn a_part_due_soon_comes_along_with_one_due_for_the_same_page_only() {
        let f = Fixture::new("along");
        let t0 = 1_000_000_000;
        let mut p = page("rss-5", "card:5");
        p.refresh = Some(10 * MIN);
        let other = Caller { refresh: Some(10 * MIN), ..page("rss-6", "card:6") };
        let id = |part: &str, owner: Option<&str>| Id { plugin: "glyx.rss".into(), source: "main".into(), key: "k7".into(), part: Some(part.into()), owner: owner.map(str::to_string) };
        let claim = |c: &Caller, part: &str, shared: bool| {
            let run = f.call(c, "source.claim", json!({ "source": "main", "key": "k7", "part": part, "reason": "init", "shared": shared }), t0).unwrap().0;
            f.call(c, "source.put", json!({ "source": "main", "key": "k7", "part": part, "shared": shared, "lease": run["lease"], "data": part }), t0).unwrap();
        };
        for part in ["a", "b", "c"] {
            claim(&p, part, true);
        }
        // The same key's part of another page, and a part of this page's own (unshared) key.
        claim(&other, "d", true);
        claim(&p, "e", false);
        let now = t0 + 20 * MIN;
        {
            let mut inner = f.sources.inner.lock().unwrap();
            let mut at = |i: Id, next: u64| inner.keys.get_mut(&i).unwrap().next = Some(next);
            at(id("a", None), now - 1);
            at(id("b", None), now + MIN / 4);
            at(id("c", None), now + 5 * MIN);
            at(id("d", None), now + MIN / 4);
            at(id("e", Some("rss-5")), now + MIN / 4);
        }
        let due = f.due(now, true, &HashSet::new());
        assert_eq!(due.ticks.len(), 1, "{:?}", due.ticks);
        let mut parts: Vec<&str> = due.ticks[0]["parts"].as_array().unwrap().iter().map(|p| p.as_str().unwrap()).collect();
        parts.sort();
        // b is due within a tenth of its period; c is not; d is another page's to load; e is another key.
        assert_eq!((due.ticks[0]["frame"].clone(), parts), (json!("card:5"), vec!["a", "b"]));
    }

    #[test]
    fn a_plugin_keeps_so_many_keys_at_once_and_thousands_due_together_are_found_at_once() {
        let f = Fixture::new("many");
        let t0 = 1_000_000_000;
        let mut p = page("rss-5", "card:5");
        p.refresh = Some(MIN);
        for i in 0..MAX_KEYS {
            f.call(&p, "source.claim", json!({ "source": "main", "key": "k", "part": format!("p{i}"), "reason": "init", "first": false }), t0).unwrap();
        }
        // One more is refused; one already there is asked about again; another plugin has its own count.
        let more = f.call(&p, "source.claim", json!({ "source": "main", "key": "k", "part": "one-more", "reason": "init" }), t0).unwrap_err();
        assert_eq!(more.code, Code::QuotaExceeded);
        assert!(f.call(&p, "source.claim", json!({ "source": "main", "key": "k", "part": "p0", "reason": "init" }), t0).is_ok());
        let weather = Caller { plugin: "glyx.weather", ..page("weather-1", "card:9") };
        assert!(f.call(&weather, "source.claim", json!({ "source": "main", "key": "k", "reason": "init" }), t0).is_ok());
        // All of them due in the same second: found in one pass, in one tick.
        let now = t0 + 5 * MIN;
        for k in f.sources.inner.lock().unwrap().keys.values_mut() {
            (k.lease, k.retry_at, k.next) = (None, None, Some(now - 1));
        }
        let started = std::time::Instant::now();
        let due = f.due(now, true, &HashSet::new());
        assert!(started.elapsed() < std::time::Duration::from_secs(5), "{:?}", started.elapsed());
        let tick = due.ticks.iter().find(|t| t["frame"] == "card:5").unwrap();
        assert_eq!(tick["parts"].as_array().unwrap().len(), MAX_KEYS);
    }

    #[test]
    fn source_claim() {
        let f = Fixture::new("claim");
        let (a, b) = (page("rss-1", "card:1"), page("rss-3", "card:2"));
        let t0 = 1_000_000_000;
        // One page runs a key's load; another page of the same key waits.
        let run = f.claim(&a, "init", t0);
        assert_eq!(run["decision"], "run");
        assert_eq!(run["every"], 10 * MIN);
        assert_eq!(f.claim(&b, "init", t0 + 1)["decision"], "wait");
        let (_, events) = f.call(&a, "source.put", json!({ "source": "main", "key": "k1", "lease": run["lease"], "data": [1, 2] }), t0 + 2).unwrap();
        assert_eq!(events.len(), 1);
        assert_eq!((events[0]["kind"].clone(), events[0]["data"].clone(), events[0]["frame"].clone()), (json!("put"), json!([1, 2]), json!("card:1")));
        // Kept, and fresh: a page that opens now does not load it again; the refresh button does.
        let peek = f.call(&b, "source.peek", json!({ "source": "main", "key": "k1" }), t0 + 3).unwrap().0;
        assert_eq!((peek["data"].clone(), peek["at"].clone()), (json!([1, 2]), json!(t0 + 2)));
        assert_eq!(f.claim(&b, "init", t0 + 3)["decision"], "skip");
        assert_eq!(f.claim(&b, "interval", t0 + 3)["decision"], "skip");
        let fresh = f.call(&b, "source.claim", json!({ "source": "main", "key": "k1", "reason": "manual", "fresh": true }), t0 + 4).unwrap().0;
        assert_eq!(fresh["decision"], "run");
        // Past half its period it runs again.
        f.call(&b, "source.put", json!({ "source": "main", "key": "k1", "lease": fresh["lease"], "data": [3] }), t0 + 5).unwrap();
        assert_eq!(f.claim(&a, "init", t0 + 5 + 5 * MIN + 1)["decision"], "run");
        // A lease runs out after 90 s: then another page may run it.
        assert_eq!(f.claim(&b, "init", t0 + 5 * MIN + 10 + LEASE_MS)["decision"], "run");
        // The data is the plugin's file, by key: another key, or another plugin, is not.
        assert_eq!(f.store.source_get("glyx.rss", "@src/main/k1")["data"], json!([3]));
        let other = f.call(&a, "source.peek", json!({ "source": "main", "key": "k2" }), t0).unwrap().0;
        assert_eq!(other["data"], Value::Null);
    }

    #[test]
    fn lease_and_frame_closed() {
        let f = Fixture::new("lease");
        let (a, b) = (page("rss-1", "card:1"), page("rss-3", "card:2"));
        let t0 = 1_000_000_000;
        let first = f.claim(&a, "init", t0);
        assert_eq!(f.claim(&b, "init", t0)["decision"], "wait");
        // The page that runs it closes: the one waiting may claim, and runs.
        let events = f.sources.frame_closed("card:1", t0 + 10);
        assert_eq!(events.len(), 1);
        assert_eq!((events[0]["claimable"].clone(), events[0]["keyHash"].clone()), (json!(true), json!("k1")));
        let second = f.claim(&b, "init", t0 + 11);
        assert_eq!(second["decision"], "run");
        f.call(&b, "source.put", json!({ "source": "main", "key": "k1", "lease": second["lease"], "data": "new" }), t0 + 20).unwrap();
        // The old lease's late put would replace newer data: refused, nothing kept or told.
        let late = f.call(&a, "source.put", json!({ "source": "main", "key": "k1", "lease": first["lease"], "data": "old" }), t0 + 30);
        assert_eq!(late.unwrap_err().code, "STALE_LEASE");
        assert_eq!(f.store.source_get("glyx.rss", "@src/main/k1")["data"], json!("new"));
        let made_up = f.call(&b, "source.fail", json!({ "source": "main", "key": "k1", "lease": "1.2", "error": { "code": "X" } }), t0 + 30);
        assert_eq!(made_up.unwrap_err().code, "STALE_LEASE");
        // A lease that ran out with nothing newer kept may still put.
        let c = page("rss-1", "card:3");
        let third = f.claim(&c, "manual", t0 + 40);
        let fourth = f.call(&c, "source.claim", json!({ "source": "main", "key": "k2", "reason": "init" }), t0 + 40).unwrap().0;
        let due = f.due(t0 + 40 + LEASE_MS, true, &HashSet::new());
        assert_eq!(due.events.iter().filter(|e| e["claimable"] == true).count(), 1, "{due:?}");
        f.call(&c, "source.put", json!({ "source": "main", "key": "k2", "lease": fourth["lease"], "data": 1 }), t0 + 41 + LEASE_MS).unwrap();
        // The page left the key: its lease ends.
        assert_eq!(third["decision"], "skip");
        let run = f.claim(&b, "manual", t0 + 50 + 6 * MIN);
        let (_, events) = f.call(&b, "source.leave", json!({ "source": "main", "key": "k1" }), t0 + 51 + 6 * MIN).unwrap();
        assert_eq!(events[0]["claimable"], true);
        assert_eq!(f.call(&b, "source.put", json!({ "source": "main", "key": "k1", "lease": run["lease"], "data": 2 }), t0 + 52 + 6 * MIN).unwrap().0["at"], json!(t0 + 52 + 6 * MIN));
    }

    #[test]
    fn offline_skips_without_backoff() {
        let f = Fixture::new("offline");
        let a = page("rss-1", "card:1");
        let t0 = 1_000_000_000;
        f.sources.set_online(false, t0);
        let skip = f.claim(&a, "init", t0);
        assert_eq!((skip["decision"].clone(), skip["error"]["code"].clone()), (json!("skip"), json!("OFFLINE")));
        // Nothing is due while offline, and nothing failed.
        let due = f.due(t0 + 60 * MIN, true, &HashSet::new());
        assert!(due.ticks.is_empty());
        assert_eq!(f.store.source_get("glyx.rss", "@src/main/k1"), Value::Null);
        // Back online it runs, and the first failure after it is tried again in 10 s, uncounted.
        f.sources.set_online(true, t0 + 61 * MIN);
        let run = f.claim(&a, "resume", t0 + 61 * MIN);
        assert_eq!(run["decision"], "run");
        let (r, events) = f.call(&a, "source.fail", json!({ "source": "main", "key": "k1", "lease": run["lease"], "error": { "code": "NET_ERROR", "message": "down" } }), t0 + 61 * MIN + 1).unwrap();
        assert_eq!(r["retryAt"], json!(t0 + 61 * MIN + 1 + RESUME_RETRY_MS));
        assert_eq!(events[0]["error"]["code"], "NET_ERROR");
        assert_eq!(f.store.source_get("glyx.rss", "@src/main/k1")["fails"], 0);
    }

    #[test]
    fn backoff_schedule() {
        assert_eq!((1..=6).map(|n| backoff(n, 60 * MIN, "NET_ERROR", None)).collect::<Vec<_>>(), [30_000, 60_000, 120_000, 300_000, 60 * MIN, 60 * MIN]);
        // Never longer than the period.
        assert_eq!(backoff(4, 2 * MIN, "NET_ERROR", None), 2 * MIN);
        // A rate limit waits 15 min at least, or what the service said.
        assert_eq!(backoff(1, 60 * MIN, "RATE_LIMITED", None), 15 * MIN);
        assert_eq!(backoff(1, 60 * MIN, "RATE_LIMITED", Some(1800)), 30 * MIN);
        // Through the calls: each failure waits longer, and the retry is due then.
        let f = Fixture::new("backoff");
        let a = page("rss-1", "card:1");
        let mut now = 1_000_000_000;
        for want in [30_000, 60_000, 120_000, 300_000, 10 * MIN] {
            let run = f.claim(&a, "retry", now);
            let r = f.call(&a, "source.fail", json!({ "source": "main", "key": "k1", "lease": run["lease"], "error": { "code": "NET_ERROR" } }), now).unwrap().0;
            assert_eq!(r["retryAt"], json!(now + want));
            assert!(f.due(now + want - 1, true, &HashSet::new()).ticks.is_empty());
            let due = f.due(now + want, true, &HashSet::new());
            assert_eq!((due.ticks.len(), due.ticks[0]["reason"].clone()), (1, json!("retry")));
            now += want;
        }
        // A put ends it.
        let run = f.claim(&a, "retry", now);
        f.call(&a, "source.put", json!({ "source": "main", "key": "k1", "lease": run["lease"], "data": 1 }), now).unwrap();
        assert_eq!(f.store.source_get("glyx.rss", "@src/main/k1")["fails"], 0);
    }

    #[test]
    fn schedule_by_key() {
        let f = Fixture::new("schedule");
        let t0 = 1_000_000_000;
        // A card and its panel use one key: the card hears when it is due, the panel never.
        let (card, panel) = (page("rss-1", "card:1"), page("rss-1", "panel:2"));
        let run = f.claim(&panel, "init", t0);
        f.call(&panel, "source.put", json!({ "source": "main", "key": "k1", "lease": run["lease"], "data": 1 }), t0).unwrap();
        f.claim(&card, "init", t0);
        // Not before 90% of the period, at the latest at 110%.
        assert!(f.due(t0 + 9 * MIN - 1, true, &HashSet::new()).ticks.is_empty());
        let due = f.due(t0 + 11 * MIN, true, &HashSet::new());
        assert_eq!(due.ticks.len(), 1);
        assert_eq!((due.ticks[0]["frame"].clone(), due.ticks[0]["reason"].clone(), due.ticks[0]["parts"].clone()), (json!("card:1"), json!("interval"), json!([null])));
        // A hidden window ticks only widgets in the tray or a pill.
        assert!(f.due(t0 + 23 * MIN, false, &HashSet::new()).ticks.is_empty());
        assert_eq!(f.due(t0 + 23 * MIN, false, &HashSet::from(["rss-1".to_string()])).ticks.len(), 1);
        // The glyx.yml refresh wins over the source's every; every over the manifest's.
        let own = Caller { own: true, ..page("rss-2", "card:3") };
        let r = f.call(&own, "source.claim", json!({ "source": "main", "key": "k9", "reason": "init", "every": 60_000 }), t0).unwrap().0;
        assert_eq!(r["every"], 10 * MIN);
        let r = f.call(&page("rss-4", "card:4"), "source.claim", json!({ "source": "main", "key": "k8", "reason": "init", "every": 60_000 }), t0).unwrap().0;
        assert_eq!(r["every"], 60_000);
        // Parts of one key come in one tick.
        let mut p = page("rss-5", "card:5");
        p.refresh = Some(MIN);
        for part in ["a", "b"] {
            let run = f.call(&p, "source.claim", json!({ "source": "main", "key": "k7", "part": part, "reason": "init" }), t0).unwrap().0;
            f.call(&p, "source.put", json!({ "source": "main", "key": "k7", "part": part, "lease": run["lease"], "data": part }), t0).unwrap();
        }
        let due = f.due(t0 + 2 * MIN, true, &HashSet::new());
        let tick = due.ticks.iter().find(|t| t["keyHash"] == "k7").unwrap();
        let mut parts: Vec<String> = tick["parts"].as_array().unwrap().iter().map(|p| p.as_str().unwrap().to_string()).collect();
        parts.sort();
        assert_eq!(parts, ["a", "b"]);
        // The computer slept: said once.
        assert!(f.sources.due(&f.store, t0 + 4 * 60 * MIN, true, &HashSet::new()).woke);
        assert!(!f.sources.due(&f.store, t0 + 4 * 60 * MIN + 1000, true, &HashSet::new()).woke);
    }

    #[test]
    fn keep_expiry() {
        let f = Fixture::new("keep");
        let a = page("rss-1", "card:1");
        let t0 = 1_000_000_000;
        let run = f.claim(&a, "init", t0);
        f.call(&a, "source.put", json!({ "source": "main", "key": "k1", "lease": run["lease"], "data": "old", "keep": 3_600_000 }), t0).unwrap();
        // Failing within keep, the old data stays, marked with the error.
        let run = f.call(&a, "source.claim", json!({ "source": "main", "key": "k1", "reason": "manual", "fresh": true }), t0 + 10 * MIN).unwrap().0;
        f.call(&a, "source.fail", json!({ "source": "main", "key": "k1", "lease": run["lease"], "error": { "code": "HTTP_ERROR", "message": "HTTP 500" }, "keep": 3_600_000 }), t0 + 10 * MIN).unwrap();
        let peek = |now: u64| f.call(&a, "source.peek", json!({ "source": "main", "key": "k1", "keep": 3_600_000 }), now).unwrap().0;
        assert_eq!((peek(t0 + 11 * MIN)["data"].clone(), peek(t0 + 11 * MIN)["error"]["message"].clone()), (json!("old"), json!("HTTP 500")));
        // Past keep it is not shown, and the next failure drops it.
        assert_eq!(peek(t0 + 61 * MIN)["data"], Value::Null);
        let run = f.call(&a, "source.claim", json!({ "source": "main", "key": "k1", "reason": "retry" }), t0 + 62 * MIN).unwrap().0;
        f.call(&a, "source.fail", json!({ "source": "main", "key": "k1", "lease": run["lease"], "error": { "code": "HTTP_ERROR" }, "keep": 3_600_000 }), t0 + 62 * MIN).unwrap();
        assert_eq!(f.store.source_get("glyx.rss", "@src/main/k1")["data"], Value::Null);
        // "forever" keeps it whatever its age.
        let run = f.claim(&a, "manual", t0 + 63 * MIN);
        f.call(&a, "source.put", json!({ "source": "main", "key": "k1", "lease": run["lease"], "data": "pack", "keep": "forever" }), t0 + 63 * MIN).unwrap();
        assert_eq!(f.call(&a, "source.peek", json!({ "source": "main", "key": "k1", "keep": "forever" }), t0 + 9_000 * 60 * MIN).unwrap().0["data"], json!("pack"));
        // An entry no page uses and past its keep is swept; one in use stays.
        f.sources.frame_closed("card:1", t0 + 64 * MIN);
        let b = page("rss-2", "card:2");
        let run = f.call(&b, "source.claim", json!({ "source": "main", "key": "k2", "reason": "init" }), t0).unwrap().0;
        f.call(&b, "source.put", json!({ "source": "main", "key": "k2", "lease": run["lease"], "data": 2, "keep": 60_000 }), t0).unwrap();
        let run = f.call(&b, "source.claim", json!({ "source": "main", "key": "k3", "reason": "init" }), t0).unwrap().0;
        f.call(&b, "source.put", json!({ "source": "main", "key": "k3", "lease": run["lease"], "data": 3, "keep": 60_000 }), t0).unwrap();
        f.call(&b, "source.leave", json!({ "source": "main", "key": "k3" }), t0).unwrap();
        f.due(t0 + 2 * SWEEP_MS, true, &HashSet::new());
        assert_eq!(f.store.source_get("glyx.rss", "@src/main/k2")["data"], json!(2));
        assert_eq!(f.store.source_get("glyx.rss", "@src/main/k3"), Value::Null);
    }

    #[test]
    fn shared_dedupe() {
        let f = Fixture::new("shared");
        let t0 = 1_000_000_000;
        // Five widgets on one key: one load, every page hears it.
        let pages: Vec<Caller> = (1..=5).map(|i| page(["rss-1", "rss-2", "rss-3", "rss-4", "rss-5"][i - 1], ["card:1", "card:2", "card:3", "card:4", "card:5"][i - 1])).collect();
        let decisions: Vec<Value> = pages.iter().map(|p| f.claim(p, "init", t0)).collect();
        assert_eq!(decisions.iter().filter(|d| d["decision"] == "run").count(), 1);
        let (_, events) = f.call(&pages[0], "source.put", json!({ "source": "main", "key": "k1", "lease": decisions[0]["lease"], "data": 1 }), t0 + 1).unwrap();
        assert_eq!(events[0]["owner"], Value::Null);
        // When due, one of them hears it.
        assert_eq!(f.due(t0 + 12 * MIN, true, &HashSet::new()).ticks.len(), 1);
        // A source that is not shared has an entry per widget.
        let own = |p: &Caller, now| f.call(p, "source.claim", json!({ "source": "main", "key": "k1", "reason": "manual", "fresh": true, "shared": false }), now).unwrap().0;
        assert_eq!(own(&pages[1], t0 + 2)["decision"], "run");
        assert_eq!(own(&pages[2], t0 + 2)["decision"], "run");
        let peek = f.call(&pages[1], "source.peek", json!({ "source": "main", "key": "k1", "shared": false }), t0 + 3).unwrap().0;
        assert_eq!(peek["data"], Value::Null);
    }

    #[test]
    fn permission_limits() {
        let f = Fixture::new("perm");
        let t0 = 1_000_000_000;
        // Without `storage` a widget's entries are its own, whatever the page asks.
        let a = Caller { storage: false, ..page("hn-1", "card:1") };
        let b = Caller { storage: false, ..page("hn-2", "card:2") };
        let run = f.claim(&a, "init", t0);
        assert_eq!(f.claim(&b, "init", t0)["decision"], "run");
        let (_, events) = f.call(&a, "source.put", json!({ "source": "main", "key": "k1", "lease": run["lease"], "data": "a" }), t0).unwrap();
        assert_eq!(events[0]["owner"], "hn-1");
        assert_eq!(f.call(&b, "source.peek", json!({ "source": "main", "key": "k1" }), t0).unwrap().0["data"], Value::Null);
        assert_eq!(f.store.source_get("glyx.rss", "@src/main/k1~hn-1")["data"], "a");
        // And all of them keep at most 1 MB: the oldest go.
        let big = "x".repeat(400 * 1024);
        for (i, key) in ["k2", "k3", "k4"].iter().enumerate() {
            let now = t0 + 1 + i as u64;
            let run = f.call(&a, "source.claim", json!({ "source": "main", "key": key, "reason": "init" }), now).unwrap().0;
            f.call(&a, "source.put", json!({ "source": "main", "key": key, "lease": run["lease"], "data": big }), now).unwrap();
        }
        assert_eq!(f.store.source_get("glyx.rss", "@src/main/k1~hn-1"), Value::Null);
        assert_eq!(f.store.source_get("glyx.rss", "@src/main/k2~hn-1"), Value::Null);
        assert_eq!(f.store.source_get("glyx.rss", "@src/main/k4~hn-1")["data"], json!(big));
        // An entry over 512 KB is not kept; the lease still ends.
        let run = f.claim(&a, "manual", t0 + 10);
        let (r, events) = f.call(&a, "source.put", json!({ "source": "main", "key": "k1", "lease": run["lease"], "data": "y".repeat(600 * 1024) }), t0 + 11).unwrap();
        assert_eq!((r["error"]["code"].clone(), events[0]["claimable"].clone()), (json!("TOO_LARGE"), json!(true)));
        assert_eq!(f.store.source_get("glyx.rss", "@src/main/k1~hn-1"), Value::Null);
        let panel = Caller { storage: false, ..page("hn-1", "panel:9") };
        assert_eq!(f.claim(&panel, "manual", t0 + 12)["decision"], "run");
        // A Widget lab card reads the shared entry, but what it puts stays in memory.
        let shared = page("rss-1", "card:7");
        let run = f.call(&shared, "source.claim", json!({ "source": "main", "key": "k5", "reason": "init" }), t0).unwrap().0;
        f.call(&shared, "source.put", json!({ "source": "main", "key": "k5", "lease": run["lease"], "data": "real" }), t0).unwrap();
        let lab = page("lab~glyx.rss", "lab:8");
        let peek = f.call(&lab, "source.peek", json!({ "source": "main", "key": "k5" }), t0 + 1).unwrap().0;
        assert_eq!(peek["data"], "real");
        let run = f.call(&lab, "source.claim", json!({ "source": "main", "key": "k5", "reason": "manual", "fresh": true }), t0 + 2).unwrap().0;
        f.call(&lab, "source.put", json!({ "source": "main", "key": "k5", "lease": run["lease"], "data": "lab" }), t0 + 3).unwrap();
        assert_eq!(f.call(&lab, "source.peek", json!({ "source": "main", "key": "k5" }), t0 + 4).unwrap().0["data"], "lab");
        assert_eq!(f.store.source_get("glyx.rss", "@src/main/k5")["data"], "real");
        assert_eq!(f.store.source_get("glyx.rss", "@src/main/k5~lab~glyx.rss"), Value::Null);
        // Bad names are refused.
        assert_eq!(f.call(&a, "source.peek", json!({ "source": "a/b", "key": "k1" }), t0).unwrap_err().code, "BAD_ARGS");
        assert_eq!(f.call(&a, "source.peek", json!({ "source": "main", "key": "k 1" }), t0).unwrap_err().code, "BAD_ARGS");
    }

    #[test]
    fn hidden_window_ticks_a_routed_user() {
        let f = Fixture::new("routed");
        let t0 = 1_000_000_000;
        // Two widgets share a key; the second shows its glance in the tray.
        let (a, b) = (page("rss-1", "card:1"), page("rss-2", "card:2"));
        let run = f.claim(&a, "init", t0);
        f.call(&a, "source.put", json!({ "source": "main", "key": "k1", "lease": run["lease"], "data": 1 }), t0).unwrap();
        f.claim(&b, "init", t0);
        // Hidden, the key is due for the one in the tray, not the one first in line.
        let routed = HashSet::from(["rss-2".to_string()]);
        let due = f.due(t0 + 11 * MIN, false, &routed);
        assert_eq!(due.ticks.len(), 1);
        assert_eq!((due.ticks[0]["frame"].clone(), due.ticks[0]["instance"].clone()), (json!("card:2"), json!("rss-2")));
        // Shown, the first in line again; hidden with neither routed, none.
        let due = f.due(t0 + 23 * MIN, true, &routed);
        assert_eq!(due.ticks[0]["frame"], "card:1");
        assert!(f.due(t0 + 35 * MIN, false, &HashSet::new()).ticks.is_empty());
    }

    #[test]
    fn rate_limit_holds_every_claim() {
        let f = Fixture::new("limit");
        let a = page("rel-1", "card:1");
        let t0 = 1_000_000_000;
        let run = f.claim(&a, "init", t0);
        let r = f.call(&a, "source.fail", json!({ "source": "main", "key": "k1", "lease": run["lease"], "error": { "code": "RATE_LIMITED", "message": "403" } }), t0).unwrap().0;
        assert_eq!(r["retryAt"], json!(t0 + 15 * MIN));
        // The card is built again (another page and back), a second widget opens: no load sooner.
        f.sources.frame_closed("card:1", t0 + MIN);
        for (p, reason) in [(page("rel-1", "card:3"), "init"), (page("rel-2", "card:4"), "config"), (page("rel-1", "panel:5"), "route"), (page("rel-1", "card:3"), "resume")] {
            let skip = f.claim(&p, reason, t0 + 2 * MIN);
            assert_eq!((skip["decision"].clone(), skip["error"]["code"].clone(), skip["retryAt"].clone()), (json!("skip"), json!("RATE_LIMITED"), json!(t0 + 15 * MIN)), "{reason}");
        }
        // The retry is due when it ends, for the rebuilt card; the refresh button may ask sooner.
        assert!(f.due(t0 + 15 * MIN - 1, true, &HashSet::new()).ticks.is_empty());
        let due = f.due(t0 + 15 * MIN, true, &HashSet::new());
        assert_eq!((due.ticks[0]["reason"].clone(), due.ticks[0]["frame"].clone()), (json!("retry"), json!("card:3")));
        let fresh = f.call(&page("rel-1", "card:3"), "source.claim", json!({ "source": "main", "key": "k1", "reason": "manual", "fresh": true }), t0 + 3 * MIN).unwrap().0;
        assert_eq!(fresh["decision"], "run");
        // Retry-After after a wake: the service's time wins over the free 10 s retry.
        f.sources.set_online(false, t0 + 4 * MIN);
        f.sources.set_online(true, t0 + 4 * MIN);
        let r = f.call(&page("rel-1", "card:3"), "source.fail", json!({ "source": "main", "key": "k1", "lease": fresh["lease"], "error": { "code": "HTTP_ERROR", "retryAfter": 1200 } }), t0 + 4 * MIN).unwrap().0;
        assert_eq!(r["retryAt"], json!(t0 + 24 * MIN));
        // A put ends it.
        let run = f.claim(&page("rel-1", "card:3"), "retry", t0 + 24 * MIN);
        f.call(&page("rel-1", "card:3"), "source.put", json!({ "source": "main", "key": "k1", "lease": run["lease"], "data": 1 }), t0 + 24 * MIN).unwrap();
        assert_eq!(f.store.source_get("glyx.rss", "@src/main/k1")["until"], Value::Null);
    }

    #[test]
    fn a_closed_page_claims_no_more() {
        let f = Fixture::new("closed");
        let t0 = 1_000_000_000;
        // The drawer reloads a card: the old page's claim reaches the host after frame_closed.
        f.sources.frame_closed("card:12", t0);
        let late = f.call(&page("rss-1", "card:12"), "source.claim", json!({ "source": "main", "key": "k1", "reason": "init" }), t0 + 1);
        assert_eq!(late.unwrap_err().code, "FRAME_CLOSED");
        // So the new page runs it, and is the one that hears it is due.
        let new = page("rss-1", "card:13");
        let run = f.claim(&new, "init", t0 + 2);
        assert_eq!(run["decision"], "run");
        f.call(&new, "source.put", json!({ "source": "main", "key": "k1", "lease": run["lease"], "data": 1 }), t0 + 3).unwrap();
        let due = f.due(t0 + 12 * MIN, true, &HashSet::new());
        assert_eq!(due.ticks[0]["frame"], "card:13");
        // Long after, the id may be used again (a reloaded shell counts from 1).
        assert_eq!(f.claim(&page("rss-1", "card:12"), "manual", t0 + 12 * MIN)["decision"], "run");
    }

    #[test]
    fn a_lease_that_just_ran_out_still_puts() {
        let f = Fixture::new("ranout");
        let a = page("rss-1", "card:1");
        let t0 = 1_000_000_000;
        // The clock last looked just before the lease ran out; the put comes just after.
        let run = f.claim(&a, "init", t0);
        f.due(t0 + LEASE_MS - 200, true, &HashSet::new());
        let (r, _) = f.call(&a, "source.put", json!({ "source": "main", "key": "k1", "lease": run["lease"], "data": 1 }), t0 + LEASE_MS + 300).unwrap();
        assert_eq!(r["at"], json!(t0 + LEASE_MS + 300));
        // A failure likewise: its retry is set.
        let run = f.claim(&a, "retry", t0 + 2 * LEASE_MS);
        let (r, _) = f.call(&a, "source.fail", json!({ "source": "main", "key": "k1", "lease": run["lease"], "error": { "code": "NET_ERROR" } }), t0 + 3 * LEASE_MS + 1).unwrap();
        assert_eq!(r["retryAt"], json!(t0 + 3 * LEASE_MS + 1 + 30_000));
        // Not when newer data was kept meanwhile.
        let old = f.claim(&a, "retry", t0 + 4 * LEASE_MS);
        let b = page("rss-2", "card:2");
        f.due(t0 + 5 * LEASE_MS, true, &HashSet::new());
        let new = f.claim(&b, "retry", t0 + 5 * LEASE_MS + 1);
        f.call(&b, "source.put", json!({ "source": "main", "key": "k1", "lease": new["lease"], "data": 2 }), t0 + 5 * LEASE_MS + 2).unwrap();
        let late = f.call(&a, "source.put", json!({ "source": "main", "key": "k1", "lease": old["lease"], "data": 0 }), t0 + 5 * LEASE_MS + 3);
        assert_eq!(late.unwrap_err().code, "STALE_LEASE");
    }

    #[test]
    fn lab_starts_from_the_users_data() {
        let f = Fixture::new("lab");
        let t0 = 1_000_000_000;
        let (card, lab) = (page("rss-1", "card:1"), page("lab~glyx.rss", "lab:2"));
        let put = |c: &Caller, data: &str, now: u64| {
            let run = f.call(c, "source.claim", json!({ "source": "main", "key": "k1", "reason": "manual", "fresh": true }), now).unwrap().0;
            f.call(c, "source.put", json!({ "source": "main", "key": "k1", "lease": run["lease"], "data": data }), now).unwrap();
        };
        put(&card, "old", t0);
        put(&lab, "preview", t0 + 1);
        f.sources.frame_closed("lab:2", t0 + 2);
        put(&card, "new", t0 + 3);
        // Opened again: the user's newer data, not what the earlier preview loaded.
        f.sources.lab_clear("lab~glyx.rss");
        let lab = page("lab~glyx.rss", "lab:3");
        assert_eq!(f.call(&lab, "source.peek", json!({ "source": "main", "key": "k1" }), t0 + 4).unwrap().0["data"], "new");
        // Previews of many presets keep a bounded number of entries.
        for i in 0..LAB_ENTRIES + 10 {
            let (id, frame) = (format!("lab~glyx.rss~{i}"), format!("lab:{}", 10 + i));
            put(&page(&id, &frame), "x", t0 + 10 + i as u64);
        }
        assert_eq!(f.sources.inner.lock().unwrap().lab.len(), LAB_ENTRIES);
    }

    #[test]
    fn sources_after_the_first() {
        let f = Fixture::new("first");
        let t0 = 1_000_000_000;
        // The widget's own refresh is the first source's period, not the others'.
        let own = Caller { own: true, refresh: Some(2 * MIN), manifest: Some(10 * MIN), ..page("mk-1", "panel:1") };
        let claim = |c: &Caller, key: &str, extra: Value| {
            let mut args = json!({ "source": "detail", "key": key, "reason": "init" });
            args.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            f.call(c, "source.claim", args, t0).unwrap().0["every"].clone()
        };
        assert_eq!(claim(&own, "k1", json!({})), 2 * MIN);
        assert_eq!(claim(&own, "k2", json!({ "first": false })), 10 * MIN);
        assert_eq!(claim(&own, "k3", json!({ "first": false, "every": 30_000 })), 30_000);
        assert_eq!(claim(&page("mk-2", "card:2"), "k4", json!({ "first": false })), 10 * MIN);
    }

    #[test]
    fn a_huge_every_is_held_to_30_days() {
        let f = Fixture::new("huge");
        let t0 = 1_000_000_000;
        let c = page("rss-9", "card:9");
        // u64::MAX added to the time now overflowed: a panic, which ends a release build.
        let run = f.call(&c, "source.claim", json!({ "source": "main", "key": "k1", "reason": "init", "every": u64::MAX }), t0).unwrap().0;
        assert_eq!(run["every"], MAX_EVERY_MS);
        f.call(&c, "source.put", json!({ "source": "main", "key": "k1", "lease": run["lease"], "data": 1 }), t0).unwrap();
        let next = f.call(&c, "source.peek", json!({ "source": "main", "key": "k1" }), t0).unwrap().0["next"].as_u64().unwrap();
        assert!((t0 + MAX_EVERY_MS * 9 / 10..=t0 + MAX_EVERY_MS * 11 / 10).contains(&next), "{next}");
        assert!(f.due(t0 + 1000, true, &HashSet::new()).ticks.is_empty());
    }

    #[test]
    fn lab_data_tab() {
        let f = Fixture::new("labdata");
        let t0 = 1_000_000_000;
        let (card, lab) = (page("rss-1", "card:1"), page("lab~glyx.rss", "lab:1"));
        let run = f.claim(&card, "init", t0);
        f.call(&card, "source.put", json!({ "source": "main", "key": "k1", "lease": run["lease"], "data": "real" }), t0).unwrap();
        // The lab reads the user's entry, and says so.
        assert_eq!(f.claim(&lab, "init", t0 + 1)["decision"], "skip");
        let info = f.sources.lab_info(&f.store, "lab~glyx.rss", t0 + 1);
        assert_eq!(info["keys"].as_array().unwrap().len(), 1);
        assert_eq!((info["keys"][0]["at"].as_u64(), info["keys"][0]["own"].as_bool(), info["keys"][0]["size"].as_u64()), (Some(t0), Some(false), Some(6)));
        // Offline for the lab alone: its claims skip, the widget's still run.
        f.sources.lab_act(&f.store, "lab~glyx.rss", Some(true), None);
        let skip = f.call(&lab, "source.claim", json!({ "source": "main", "key": "k1", "reason": "manual", "fresh": true }), t0 + 2).unwrap().0;
        assert_eq!((skip["decision"].as_str(), skip["error"]["code"].as_str()), (Some("skip"), Some("OFFLINE")));
        assert_eq!(f.call(&card, "source.claim", json!({ "source": "main", "key": "k1", "reason": "manual", "fresh": true }), t0 + 2).unwrap().0["decision"], "run");
        assert_eq!(f.sources.lab_info(&f.store, "lab~glyx.rss", t0 + 2)["offline"], true);
        // A day older for the lab; the user's entry is left as it was.
        f.sources.lab_act(&f.store, "lab~glyx.rss", None, Some(86_400_000));
        let peek = |c: &Caller| f.call(c, "source.peek", json!({ "source": "main", "key": "k1", "keep": 3 * 86_400_000u64 }), t0 + 3).unwrap().0["at"].as_u64();
        assert_eq!((peek(&lab), peek(&card)), (Some(t0 - 86_400_000), Some(t0)));
        assert_eq!(f.store.source_get("glyx.rss", "@src/main/k1")["at"], t0);
        assert_eq!(f.sources.lab_info(&f.store, "lab~glyx.rss", t0 + 3)["keys"][0]["own"], true);
        // Opened again: online, from the user's data.
        f.sources.lab_clear("lab~glyx.rss");
        assert_eq!(f.sources.lab_info(&f.store, "lab~glyx.rss", t0 + 4)["offline"], false);
        assert_eq!(peek(&page("lab~glyx.rss", "lab:2")), Some(t0));
    }
}
