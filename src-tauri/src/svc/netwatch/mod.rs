//! Network watch (docs/network-app.md §3): one thread of the host reads three marks every minute
//! (the router, a server in the country, one abroad) and keeps when the line broke and how each
//! hour went, for the Network app (host.netinfo, bridge/netinfo.rs). It reads every few seconds
//! only while a failure is going on, every 5 minutes on a connection that costs by the byte or
//! while Windows saves battery, and not at all once the user turns it off.
//!
//! It starts the first time the app asks (`ensure`), and again at each start of Glyx after that
//! (`resume`, from this computer's prefs, `netwatch.record`). What it keeps goes to
//! `<data>\state\netwatch.jsonl`, a line at a time: the hour so far every 15 minutes, an outage
//! when it starts and when it ends; a line of the same hour or outage replaces the one before when
//! read back, and the file is written whole again (the last 30 days) once when it starts.

use std::collections::{BTreeMap, VecDeque};
use std::io::Write as _;
use std::net::{Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex, OnceLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub mod lan;
pub mod link;
pub mod probe;
pub mod speed;
pub mod tools;
pub mod track;

use track::{Agg, Hour, Outage, Probe, Sample, Tracker, HOUR_MS};

/// Readings a minute apart; every 5 s while a failure waits or has just begun; every 5 minutes
/// when the connection costs or Windows saves battery (§3.1, §3.5).
const EVERY_MS: u64 = 60_000;
const FAST_MS: u64 = 5_000;
/// While the app's screen is open (it asks for the status every few seconds), a reading every
/// 10 s, so its live line fills in as the user looks; back to a minute 15 s after it closes.
const LIVE_MS: u64 = 10_000;
const LIVE_FOR_MS: u64 = 15_000;
const THRIFTY_MS: u64 = 300_000;
/// The hour so far goes to the file this often.
const SAVE_MS: u64 = 15 * 60_000;
/// A server in the country counts as the mark when it answers this fast (§3.3).
const DOM_MAX_MS: u32 = 25;
/// The public DNS servers of the providers, by which the mark in the country is chosen: the one
/// that answers fastest on this network. Another provider's can be ten times slower (§3.3).
const DOMESTIC: [(&str, [u8; 4]); 5] = [
    ("Viettel", [203, 113, 131, 1]),
    ("VNPT", [203, 162, 4, 191]),
    ("VNPT", [203, 162, 4, 190]),
    ("FPT", [210, 245, 24, 20]),
    ("FPT", [210, 245, 24, 22]),
];
/// Abroad: AWS's regional endpoints, one region each, no anycast; the second read only when the
/// first does not answer.
const ABROAD: [(&str, &str); 2] = [("Singapore", "dynamodb.ap-southeast-1.amazonaws.com"), ("Tokyo", "ec2.ap-northeast-1.amazonaws.com")];
/// The readings of the last half hour stay in memory, for the screen's live line; never on disk.
const RECENT_MS: u64 = 30 * 60_000;
const FILE: &str = "netwatch.jsonl";
const PREF: &str = "netwatch";

fn now_ms() -> u64 {
    crate::svc::storage::now_ms()
}

/// The marks of the network the computer is on now, chosen again when the router changes.
#[derive(Debug, Default, Clone)]
struct Marks {
    /// The router last seen; a new one is a new network.
    router: Option<Ipv4Addr>,
    dom: Option<(&'static str, Ipv4Addr)>,
    /// Abroad, resolved: which one and its address.
    abroad: Vec<(&'static str, SocketAddr)>,
    /// The last that answered abroad.
    abroad_used: Option<&'static str>,
}

/// The fastest server in the country that answers within DOM_MAX_MS, by the middle of 3 echoes.
fn choose_domestic() -> Option<(&'static str, Ipv4Addr)> {
    DOMESTIC
        .iter()
        .filter_map(|(name, ip)| {
            let ip = Ipv4Addr::from(*ip);
            let mut ms: Vec<u32> = (0..3).filter_map(|_| probe::icmp(ip, 500).ms()).collect();
            ms.sort_unstable();
            // Two answers of three at least.
            (ms.len() >= 2).then(|| (ms[ms.len() / 2], *name, ip))
        })
        .filter(|(ms, _, _)| *ms <= DOM_MAX_MS)
        .min_by_key(|(ms, _, _)| *ms)
        .map(|(_, name, ip)| (name, ip))
}

/// One reading of the three marks, the marks chosen again first when the network changed.
fn read(marks: &mut Marks) -> Sample {
    let t = now_ms();
    let Some(router) = probe::route() else {
        // Off the network: what was chosen is for the next network.
        *marks = Marks::default();
        return Sample { t, online: false, gw: Probe::Absent, dom: Probe::Absent, intl: Probe::Absent };
    };
    if router != marks.router || marks.abroad.is_empty() {
        marks.router = router;
        marks.dom = choose_domestic();
        marks.abroad = ABROAD.iter().filter_map(|(name, host)| probe::resolve(host, 443).map(|a| (*name, a))).collect();
    }
    let gw = router.map_or(Probe::Absent, |ip| probe::icmp(ip, probe::ICMP_WAIT_MS));
    let dom = marks.dom.map_or(Probe::Absent, |(_, ip)| probe::icmp(ip, probe::ICMP_WAIT_MS));
    let mut intl = if marks.abroad.is_empty() { Probe::Lost } else { Probe::Absent };
    for (name, addr) in &marks.abroad {
        intl = probe::tcp(*addr, probe::TCP_WAIT);
        if intl != Probe::Lost {
            marks.abroad_used = Some(name);
            break;
        }
    }
    // Abroad unknown (DNS failed): resolve again next time.
    if marks.abroad.is_empty() {
        marks.router = None;
    }
    Sample { t, online: true, gw, dom, intl }
}

/// About how many bytes a reading puts on the wire, both ways, Ethernet headers in: an echo of
/// 32 bytes and its answer (74 each), a handshake closed by a reset (66 + 66 + 54).
fn wire_bytes(s: &Sample) -> u32 {
    let n = |p: Probe, b: u32| if p == Probe::Absent { 0 } else { b };
    n(s.gw, 148) + n(s.dom, 148) + n(s.intl, 186)
}

/// What the watch costs in the background, at the pace it reads with the screen closed (a
/// minute, or 5 on a metered connection or battery saver), from what its readings measured: the
/// bytes of a reading on the wire and the CPU time of one; and the bytes written a day (from the
/// last line's length and the 96 lines a day until it has run 3 hours). `nowHour`: the bytes of
/// the last hour as read, the screen's faster pace in.
fn cost(g: &Inner, now: u64) -> Value {
    let ran = now.saturating_sub(g.started).max(1);
    let base = if g.metered || g.saver { THRIFTY_MS } else { EVERY_MS };
    let reads_hour = HOUR_MS / base;
    let n = g.reads.len().max(1) as u64;
    let bytes: u64 = g.reads.iter().map(|r| u64::from(r.1)).sum();
    let disk_day = if ran >= 3 * HOUR_MS { g.written * 24 * HOUR_MS / ran } else { g.line_len.max(70) * (24 * HOUR_MS / SAVE_MS) };
    json!({
        "since": g.started,
        "reads": reads_hour,
        "netHour": bytes / n * reads_hour,
        "cpuHour": g.cpu_ms * reads_hour / g.reads_total.max(1),
        "diskDay": disk_day,
        "nowHour": bytes * HOUR_MS / HOUR_MS.min(ran),
        "file": g.root.as_ref().and_then(|r| std::fs::metadata(file(r)).ok()).map(|m| m.len()),
    })
}

/// The CPU time of the thread that calls, kernel and user, ms.
#[cfg(windows)]
fn thread_cpu_ms() -> u64 {
    use windows::Win32::Foundation::FILETIME;
    use windows::Win32::System::Threading::{GetCurrentThread, GetThreadTimes};
    let (mut a, mut b, mut k, mut u) = (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
    // SAFETY: four FILETIMEs owned here that the call fills; the pseudo handle needs no closing.
    if unsafe { GetThreadTimes(GetCurrentThread(), &mut a, &mut b, &mut k, &mut u) }.is_err() {
        return 0;
    }
    let t = |f: FILETIME| (u64::from(f.dwHighDateTime) << 32) | u64::from(f.dwLowDateTime);
    (t(k) + t(u)) / 10_000
}

#[cfg(not(windows))]
fn thread_cpu_ms() -> u64 {
    0
}

/// A line of the file.
#[derive(Debug, Serialize, Deserialize)]
#[serde(untagged)]
enum Line {
    Hour(Hour),
    Outage { o: Outage },
}

fn file(root: &Path) -> PathBuf {
    root.join("state").join(FILE)
}

/// What the file holds, the last line of each hour and each outage winning, the last 30 days.
fn load(path: &Path, now: u64) -> (Vec<Outage>, Vec<Hour>) {
    let Ok(Some(bytes)) = crate::files::read_opt(path) else { return Default::default() };
    let mut hours = BTreeMap::new();
    let mut events = BTreeMap::new();
    for line in String::from_utf8_lossy(&bytes).lines() {
        match serde_json::from_str::<Line>(line) {
            Ok(Line::Hour(h)) => drop(hours.insert(h.h, h)),
            Ok(Line::Outage { o }) => drop(events.insert(o.from, o)),
            Err(_) => {}
        }
    }
    let edge = now.saturating_sub(track::KEEP_MS);
    let mut events: Vec<Outage> = events.into_values().filter(|o| o.to.unwrap_or(now) >= edge).collect();
    // One left open by a Glyx that stopped: it ended when nothing more was read of it, unknown;
    // the last hour with readings is the nearest to it.
    let last_hour = hours.keys().next_back().copied();
    for o in events.iter_mut().filter(|o| o.to.is_none()) {
        o.to = Some(last_hour.map_or(o.from, |h| (h + HOUR_MS).min(now)).max(o.from));
    }
    (events, hours.into_values().filter(|h| h.h >= edge).collect())
}

fn line(l: &Line) -> String {
    let mut s = serde_json::to_string(l).unwrap_or_default();
    s.push('\n');
    s
}

/// What the thread shares with the calls.
#[derive(Default)]
struct Inner {
    root: Option<PathBuf>,
    /// The thread runs; `stop` asks it to end at its next wake.
    running: bool,
    stop: bool,
    tracker: Tracker,
    recent: VecDeque<Sample>,
    marks: Marks,
    metered: bool,
    saver: bool,
    every: u64,
    saved: u64,
    /// The screen is open until then (`status` with `live`).
    live_until: u64,
    /// Wakes the thread before its time: the screen just opened.
    kick: bool,
    /// The file could not be written (a read-only data folder): kept in memory only, said once.
    failed: bool,
    /// What running costs, measured (§3.5): when it started, the readings of the last hour (time,
    /// bytes on the wire), the thread's CPU time, the bytes appended to the file and the last line's.
    started: u64,
    reads: VecDeque<(u64, u32)>,
    reads_total: u64,
    cpu_ms: u64,
    written: u64,
    line_len: u64,
}

pub struct Watch {
    inner: Mutex<Inner>,
    wake: Condvar,
}

pub fn watch() -> &'static Watch {
    static W: OnceLock<Watch> = OnceLock::new();
    W.get_or_init(|| Watch { inner: Mutex::new(Inner::default()), wake: Condvar::new() })
}

/// Whether the user wants outages recorded: unset means yes, until turned off.
fn wanted(root: &Path) -> Option<bool> {
    crate::prefs::read(root).get(PREF).and_then(|p| p.get("record")).and_then(Value::as_bool)
}

fn set_wanted(root: &Path, on: bool) {
    crate::prefs::update(root, |m| {
        m.insert(PREF.into(), json!({ "record": on }));
    });
}

/// At Glyx's start: the watch runs again if it ran before and was not turned off.
pub fn resume(root: PathBuf) {
    if wanted(&root) == Some(true) {
        watch().start(root);
    }
}

/// When the app asks: starts the watch unless the user turned it off.
pub fn ensure(root: &Path) {
    let w = watch();
    if w.inner.lock().unwrap().running {
        return;
    }
    match wanted(root) {
        Some(false) => {}
        Some(true) => w.start(root.to_path_buf()),
        None => {
            set_wanted(root, true);
            w.start(root.to_path_buf());
        }
    }
}

impl Watch {
    fn start(&'static self, root: PathBuf) {
        let mut g = self.inner.lock().unwrap();
        if g.running {
            g.stop = false;
            return;
        }
        let now = now_ms();
        let path = file(&root);
        let (events, hours) = load(&path, now);
        g.tracker = Tracker::new(events, hours);
        // Written whole once: the last 30 days, a line each.
        let whole: String = g.tracker.hours.iter().map(|h| line(&Line::Hour(*h))).chain(g.tracker.events.iter().map(|o| line(&Line::Outage { o: *o }))).collect();
        g.failed = false;
        if let Err(e) = crate::locations::writing(&path).map_err(|e| e.message).and_then(|_w| crate::files::write_replace_unsynced(&path, whole.as_bytes()).map_err(|e| e.to_string())) {
            log::warn!("network watch: cannot write {}: {e}", path.display());
            g.failed = true;
        }
        g.root = Some(root);
        g.running = true;
        g.stop = false;
        g.saved = now;
        g.every = EVERY_MS;
        g.started = now;
        g.reads.clear();
        g.reads_total = 0;
        g.cpu_ms = 0;
        g.written = 0;
        drop(g);
        let spawned = std::thread::Builder::new().name("glyx-netwatch".into()).spawn(move || self.run());
        if let Err(e) = spawned {
            log::warn!("network watch: cannot start: {e}");
            self.inner.lock().unwrap().running = false;
        }
    }

    fn run(&'static self) {
        let mut marks = self.inner.lock().unwrap().marks.clone();
        loop {
            if self.inner.lock().unwrap().stop {
                break;
            }
            let (metered, saver) = probe::thrifty();
            let s = read(&mut marks);
            let mut g = self.inner.lock().unwrap();
            let thrifty = metered || saver;
            let base = if thrifty { THRIFTY_MS } else { EVERY_MS };
            // The gap a sleep is told by is the usual one, also while reading fast.
            let change = g.tracker.push(s, base);
            g.reads.push_back((s.t, wire_bytes(&s)));
            g.reads_total += 1;
            while g.reads.front().is_some_and(|r| r.0 + HOUR_MS < s.t) {
                g.reads.pop_front();
            }
            g.cpu_ms = thread_cpu_ms();
            g.recent.push_back(s);
            while g.recent.front().is_some_and(|r| r.t + RECENT_MS < s.t) {
                g.recent.pop_front();
            }
            // Fast while a failure waits or has just begun, unless the connection costs.
            let every = if thrifty {
                base
            } else if g.tracker.fast(s.t) {
                FAST_MS
            } else if g.live_until > s.t {
                LIVE_MS
            } else {
                base
            };
            g.marks = marks.clone();
            g.metered = metered;
            g.saver = saver;
            g.every = every;
            if change.opened || change.closed || s.t >= g.saved + SAVE_MS {
                self.append(&mut g, change, s.t);
            }
            let (mut g, _) = self.wake.wait_timeout_while(g, Duration::from_millis(every), |g| !g.stop && !g.kick).unwrap();
            g.kick = false;
            if g.stop {
                break;
            }
        }
        let mut g = self.inner.lock().unwrap();
        let t = now_ms();
        self.append(&mut g, track::Change { opened: false, closed: true }, t);
        g.running = false;
        g.stop = false;
    }

    /// Appends the hour so far, and the last outage when it began or ended.
    fn append(&self, g: &mut Inner, change: track::Change, t: u64) {
        g.saved = t;
        let Some(root) = g.root.clone() else { return };
        if g.failed {
            return;
        }
        let mut text = String::new();
        if let Some(h) = g.tracker.hours.last() {
            text += &line(&Line::Hour(*h));
        }
        if change.opened || change.closed {
            if let Some(o) = g.tracker.events.last() {
                text += &line(&Line::Outage { o: *o });
            }
        }
        let path = file(&root);
        let wrote = crate::locations::writing(&path).map_err(|e| e.message).and_then(|_w| {
            let mut f = std::fs::OpenOptions::new().create(true).append(true).open(&path).map_err(|e| e.to_string())?;
            f.write_all(text.as_bytes()).map_err(|e| e.to_string())
        });
        if wrote.is_ok() {
            g.written += text.len() as u64;
            g.line_len = text.lines().next().map_or(g.line_len, |l| l.len() as u64 + 1);
        }
        if let Err(e) = wrote {
            log::warn!("network watch: cannot write {}: {e}", path.display());
            g.failed = true;
        }
    }

    /// Turns the watch on or off for good (this computer's prefs).
    pub fn setup(&'static self, root: &Path, record: bool) {
        set_wanted(root, record);
        if record {
            self.start(root.to_path_buf());
        } else {
            self.inner.lock().unwrap().stop = true;
            self.wake.notify_all();
        }
    }

    /// `netinfo.status`: the marks now, an outage going on, this week's, how readings are paced.
    pub fn status(&self, root: &Path, live: bool) -> Value {
        let now = now_ms();
        let mut g = self.inner.lock().unwrap();
        if live {
            // Just opened: read now rather than at the end of a minute's wait.
            if g.live_until < now && g.tracker.last().is_some_and(|s| now.saturating_sub(s.t) > LIVE_MS) {
                g.kick = true;
                self.wake.notify_all();
            }
            g.live_until = now + LIVE_FOR_MS;
        }
        let s = g.tracker.last().copied();
        let ms = |p: Option<Probe>| p.and_then(Probe::ms);
        let (count, total) = g.tracker.since(now, 7 * 24 * HOUR_MS);
        json!({
            "record": wanted(root).unwrap_or(true),
            "running": g.running && !g.stop,
            "now": now,
            "at": s.map(|s| s.t),
            "every": g.every,
            "metered": g.metered,
            "saver": g.saver,
            "online": s.map(|s| s.online),
            "gateway": g.marks.router.map(|ip| json!({ "ip": ip.to_string(), "ms": ms(s.map(|s| s.gw)) })),
            "domestic": g.marks.dom.map(|(name, ip)| json!({ "name": name, "ip": ip.to_string(), "ms": ms(s.map(|s| s.dom)) })),
            "abroad": s.filter(|s| s.online).map(|s| json!({ "name": g.marks.abroad_used.unwrap_or(ABROAD[0].0), "ms": s.intl.ms() })),
            "level": s.as_ref().and_then(track::level_of),
            "outage": g.tracker.open(),
            "week": { "count": count, "ms": total },
            "split": g.tracker.split(now, 24),
            "ip": lan::own_ip().map(|ip| ip.to_string()),
            // The last half hour: [t, router, country, abroad], null where it did not answer.
            "recent": g.recent.iter().filter(|r| r.online).map(|r| json!([r.t, r.gw.ms(), r.dom.ms(), r.intl.ms()])).collect::<Vec<_>>(),
            "link": link::link(),
            "cost": cost(&g, now),
        })
    }

    /// The provider's DNS server chosen as the mark in the country, with its provider's name.
    pub fn domestic(&self) -> Option<(&'static str, Ipv4Addr)> {
        self.inner.lock().unwrap().marks.dom
    }

    /// The router of the network now, as the last reading saw it.
    pub fn router(&self) -> Option<Ipv4Addr> {
        self.inner.lock().unwrap().marks.router
    }

    /// `netinfo.history`: the outages and hours of the last `days` days, the hour so far with them.
    pub fn history(&self, days: u64) -> Value {
        let now = now_ms();
        let edge = now.saturating_sub(days.clamp(1, 30) * 24 * HOUR_MS);
        let g = self.inner.lock().unwrap();
        let agg = |a: &Agg| json!([a.0, a.1, a.mean().map(|m| (m * 10.0).round() / 10.0), a.min()]);
        json!({
            "now": now,
            "events": g.tracker.events.iter().filter(|o| o.to.unwrap_or(now) >= edge).collect::<Vec<_>>(),
            "hours": g.tracker.hours.iter().filter(|h| h.h + HOUR_MS > edge).map(|h| json!({ "h": h.h, "gw": agg(&h.gw), "dom": agg(&h.dom), "intl": agg(&h.intl) })).collect::<Vec<_>>(),
        })
    }
}

#[cfg(test)]
mod tests;
