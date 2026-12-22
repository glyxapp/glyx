//! What the user granted each plugin, scope by scope, and what each plugin did with it
//! (docs/lan-drop.md §6.3, §6.4). A manifest says what a plugin asks for; this says what it has.
//! Both are this computer's, in `<data>\state\`, never synced: each computer decides for itself.
//!
//! - **Grants** (`access.json`): `{ "<plugin>": { "<perm>": { "scopes": { "<scope>": bool },
//!   "devices": "paired" | [ids] } } }`. A scope the manifest declares and the user never turned
//!   off is granted; one the manifest does not declare never is, whatever the file says.
//! - **The log** (`access-log.jsonl`): one line per thing done, written by the host and never by
//!   a plugin, with no content (no message text, no file bytes): who, what, with which device,
//!   how it went. The same plugin doing the same thing with the same device and outcome within
//!   MERGE_MS is one entry with a count; a merged entry is written again as a line with the same
//!   id, and the later line wins when read back. The file is written whole when opened, and
//!   again every REWRITE_AFTER lines added to it: the last KEEP_MS, at most MAX_ENTRIES.
//!
//! `lan` is held to this scope by scope; `net.lan`, `clipboard`, `media` and `keys` as a whole,
//! under the scope `*` (WHOLE); `commands` command by command, each `<plugin>/<command>` a
//! scope (perm.rs REVOCABLE).

use std::collections::{BTreeMap, HashMap, VecDeque};
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use serde::{Deserialize, Serialize};
#[cfg(test)]
use serde_json::json;

const GRANTS: &str = "access.json";
/// The scope of a permission the user grants or takes back as a whole.
pub const WHOLE: &str = "*";
const LOG: &str = "access-log.jsonl";
/// The same thing done again within this long is counted on one entry.
pub const MERGE_MS: u64 = 10 * 60_000;
pub const KEEP_MS: u64 = 30 * 24 * 3_600_000;
pub const MAX_ENTRIES: usize = 5000;

fn now_ms() -> u64 {
    crate::svc::storage::now_ms()
}

/// Which devices a plugin may reach with a permission.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Devices {
    /// `"paired"`: every device paired on this computer.
    All(String),
    /// Only these, by the ids of the host (never the ids a plugin sees).
    Only(Vec<String>),
}

impl Default for Devices {
    fn default() -> Self {
        Devices::All("paired".into())
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Grant {
    /// Scopes the user set; one not here is granted when declared.
    #[serde(default)]
    pub scopes: BTreeMap<String, bool>,
    #[serde(default)]
    pub devices: Devices,
}

type Grants = BTreeMap<String, BTreeMap<String, Grant>>;

/// One line of the log.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Entry {
    pub id: u64,
    pub plugin: String,
    /// The permission, such as `lan`.
    pub perm: String,
    /// What was done: `peers`, `send`, `message`, `receive`, `open`, `grant`…
    pub action: String,
    /// The device, by name as it was then (a name, not an address).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
    /// A few words more: a file's name and size, the scope turned on or off. Never content.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /// Done, or refused (and why, in `reason`).
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    pub first: u64,
    pub last: u64,
    pub count: u32,
}

/// What `record` is told.
#[derive(Debug, Clone, Default)]
pub struct Did<'a> {
    pub plugin: &'a str,
    pub perm: &'a str,
    pub action: &'a str,
    pub target: Option<&'a str>,
    pub detail: Option<&'a str>,
    /// None when done; why not when refused.
    pub refused: Option<&'a str>,
}

/// What `log` returns, newest first.
#[derive(Debug, Clone, Default)]
pub struct Filter {
    pub plugin: Option<String>,
    pub perm: Option<String>,
    pub target: Option<String>,
    pub limit: Option<usize>,
}

pub struct Access {
    dir: PathBuf,
    grants: Mutex<Grants>,
    log: Mutex<Log>,
    /// When the user last said no to a plugin asking a permission back (bridge/permissions.rs),
    /// by `<plugin>\0<perm>\0<scope>`; in memory only, a restart forgets it.
    refused: Mutex<HashMap<String, u64>>,
    /// The plugins Glyx is asking the user something for now (`asking`).
    asking: Mutex<std::collections::HashSet<String>>,
}

/// One question of a plugin on screen, until this goes (`Access::asking`).
pub struct Asking(Arc<Access>, String);

impl Drop for Asking {
    fn drop(&mut self) {
        self.0.asking.lock().unwrap().remove(&self.1);
    }
}

struct Log {
    entries: VecDeque<Entry>,
    next_id: u64,
    /// Lines added to the file since it was last written whole.
    appended: usize,
}

/// How many lines are added to the log's file before it is written whole again, down to its
/// entries. Each thing recorded is a line, also one merged into an entry, and the file was pruned
/// only when Glyx started: a page calling in a loop grew it by gigabytes an hour, and the next
/// start read all of it.
const REWRITE_AFTER: usize = 2 * MAX_ENTRIES;
/// The most kept of what a call names, in characters: a name (`perm`, `action`) and a longer
/// text (`target`, `detail`). They come from the page, of any length.
const NAME_CHARS: usize = 64;
const TEXT_CHARS: usize = 200;

fn clip(s: &str, max: usize) -> &str {
    s.char_indices().nth(max).map_or(s, |(i, _)| &s[..i])
}

/// The one of this data folder (the app has one; tests make their own with `open`).
pub fn shared(data_root: &Path) -> Arc<Access> {
    static ALL: OnceLock<Mutex<HashMap<PathBuf, Arc<Access>>>> = OnceLock::new();
    let mut all = ALL.get_or_init(Default::default).lock().unwrap();
    all.entry(data_root.to_path_buf()).or_insert_with(|| Arc::new(Access::open(&data_root.join("state")))).clone()
}

impl Access {
    /// Reads the grants and the log of `dir` (`<data>\state`), and writes the log back pruned.
    pub fn open(dir: &Path) -> Self {
        let grants = crate::files::read_opt(&dir.join(GRANTS))
            .ok()
            .flatten()
            .and_then(|b| serde_json::from_slice::<Grants>(&b).ok())
            .unwrap_or_default();
        let mut by_id: BTreeMap<u64, Entry> = BTreeMap::new();
        if let Ok(Some(bytes)) = crate::files::read_opt(&dir.join(LOG)) {
            for line in String::from_utf8_lossy(&bytes).lines() {
                if let Ok(e) = serde_json::from_str::<Entry>(line) {
                    by_id.insert(e.id, e);
                }
            }
        }
        let cut = now_ms().saturating_sub(KEEP_MS);
        let mut entries: Vec<Entry> = by_id.into_values().filter(|e| e.last >= cut).collect();
        entries.sort_by_key(|e| (e.last, e.id));
        let skip = entries.len().saturating_sub(MAX_ENTRIES);
        let entries: VecDeque<Entry> = entries.into_iter().skip(skip).collect();
        let next_id = entries.iter().map(|e| e.id).max().map_or(1, |m| m + 1);
        let a = Access { dir: dir.to_path_buf(), grants: Mutex::new(grants), log: Mutex::new(Log { entries, next_id, appended: 0 }), refused: Mutex::default(), asking: Mutex::default() };
        a.write_log_whole(&a.log.lock().unwrap());
        a
    }

    // ---- Grants ----

    /// Whether `plugin` has `scope` of `perm`: declared in its manifest, and not turned off.
    pub fn allowed(&self, plugin: &str, perm: &str, scope: &str, declared: &[String]) -> bool {
        declared.iter().any(|s| s == scope) && self.grant(plugin, perm).scopes.get(scope).copied().unwrap_or(true)
    }

    /// The scopes of `perm` that `plugin` has now.
    pub fn granted(&self, plugin: &str, perm: &str, declared: &[String]) -> Vec<String> {
        let g = self.grant(plugin, perm);
        declared.iter().filter(|s| g.scopes.get(s.as_str()).copied().unwrap_or(true)).cloned().collect()
    }

    /// Whether `plugin` still has a permission granted whole (`net.lan`, `clipboard`…): its
    /// manifest declares it (the caller checked) and the user did not turn it off.
    pub fn on(&self, plugin: &str, perm: &str) -> bool {
        self.grant(plugin, perm).scopes.get(WHOLE).copied().unwrap_or(true)
    }

    /// When the user last said no to `plugin` asking `scope` of `perm` back.
    pub fn refused_at(&self, plugin: &str, perm: &str, scope: &str) -> Option<u64> {
        self.refused.lock().unwrap().get(&format!("{plugin}\0{perm}\0{scope}")).copied()
    }

    /// The user said no (`Some(when)`) or yes (None) to `plugin` asking `scope` of `perm` back.
    pub fn set_refused(&self, plugin: &str, perm: &str, scope: &str, at: Option<u64>) {
        let key = format!("{plugin}\0{perm}\0{scope}");
        let mut r = self.refused.lock().unwrap();
        match at {
            Some(at) => r.insert(key, at),
            None => r.remove(&key),
        };
    }

    /// Takes away what a plugin was granted, when it is removed: installed again, it asks anew.
    pub fn forget_plugin(&self, plugin: &str) {
        let mut all = self.grants.lock().unwrap();
        if all.remove(plugin).is_some() {
            self.write_grants(&all);
        }
    }

    pub fn grant(&self, plugin: &str, perm: &str) -> Grant {
        self.grants.lock().unwrap().get(plugin).and_then(|p| p.get(perm)).cloned().unwrap_or_default()
    }

    /// Whether `plugin` may reach `device` (the host's id) with `perm`.
    pub fn device_allowed(&self, plugin: &str, perm: &str, device: &str) -> bool {
        match self.grant(plugin, perm).devices {
            Devices::All(_) => true,
            // A LocalSend device chosen under an earlier Glyx is in capitals (proto.rs `cleaned`).
            Devices::Only(list) => list.iter().any(|d| d.eq_ignore_ascii_case(device)),
        }
    }

    /// The user turns a scope on or off; logged.
    pub fn set_scope(&self, plugin: &str, perm: &str, scope: &str, on: bool) {
        self.change(plugin, perm, |g| {
            g.scopes.insert(scope.to_string(), on);
        });
        let state = if on { "on" } else { "off" };
        let detail = if scope == WHOLE { state.to_string() } else { format!("{scope} {state}") };
        self.record(&Did { plugin, perm, action: "grant", detail: Some(&detail), ..Default::default() });
    }

    /// The user picks the devices; logged.
    pub fn set_devices(&self, plugin: &str, perm: &str, devices: Devices) {
        let detail = match &devices {
            Devices::All(_) => "every paired device".to_string(),
            Devices::Only(l) => format!("{} chosen devices", l.len()),
        };
        self.change(plugin, perm, |g| g.devices = devices);
        self.record(&Did { plugin, perm, action: "devices", detail: Some(&detail), ..Default::default() });
    }

    /// A device unpaired or forgotten leaves every list it was in.
    pub fn forget_device(&self, device: &str) {
        let mut all = self.grants.lock().unwrap();
        for perms in all.values_mut() {
            for g in perms.values_mut() {
                if let Devices::Only(l) = &mut g.devices {
                    l.retain(|d| !d.eq_ignore_ascii_case(device));
                }
            }
        }
        self.write_grants(&all);
    }

    fn change(&self, plugin: &str, perm: &str, f: impl FnOnce(&mut Grant)) {
        let mut all = self.grants.lock().unwrap();
        f(all.entry(plugin.to_string()).or_default().entry(perm.to_string()).or_default());
        self.write_grants(&all);
    }

    fn write_grants(&self, all: &Grants) {
        let _ = std::fs::create_dir_all(&self.dir);
        if let Ok(bytes) = serde_json::to_vec_pretty(all) {
            if let Err(e) = crate::files::write_replace(&self.dir.join(GRANTS), &bytes) {
                log::warn!("access: grants not saved: {e}");
            }
        }
    }

    /// Glyx is about to ask the user something a page of `plugin` asked for (a permission back,
    /// receiving on the network): held until the answer, and None while another question of that
    /// plugin is on screen. Each call opened a dialog of its own, so a page calling a hundred
    /// times put up a hundred, and one Allow among them granted it over the refusals.
    pub fn asking(self: &Arc<Self>, plugin: &str) -> Option<Asking> {
        self.asking.lock().unwrap().insert(plugin.to_string()).then(|| Asking(self.clone(), plugin.to_string()))
    }

    // ---- The log ----

    /// Records one thing done (or refused), merged with the same thing done within MERGE_MS.
    pub fn record(&self, d: &Did<'_>) {
        self.record_at(d, now_ms());
    }

    pub fn record_at(&self, d: &Did<'_>, now: u64) {
        let d = &Did {
            plugin: d.plugin,
            perm: clip(d.perm, NAME_CHARS),
            action: clip(d.action, NAME_CHARS),
            target: d.target.map(|t| clip(t, TEXT_CHARS)),
            detail: d.detail.map(|t| clip(t, TEXT_CHARS)),
            refused: d.refused,
        };
        let mut log = self.log.lock().unwrap();
        let same = |e: &Entry| {
            e.plugin == d.plugin
                && e.perm == d.perm
                && e.action == d.action
                && e.target.as_deref() == d.target
                && e.detail.as_deref() == d.detail
                && e.ok == d.refused.is_none()
                && e.reason.as_deref() == d.refused
                && now.saturating_sub(e.last) < MERGE_MS
        };
        let line = if let Some(e) = log.entries.iter_mut().rev().take(64).find(|e| same(e)) {
            e.last = now;
            e.count = e.count.saturating_add(1);
            e.clone()
        } else {
            let e = Entry {
                id: log.next_id,
                plugin: d.plugin.into(),
                perm: d.perm.into(),
                action: d.action.into(),
                target: d.target.map(Into::into),
                detail: d.detail.map(Into::into),
                ok: d.refused.is_none(),
                reason: d.refused.map(Into::into),
                first: now,
                last: now,
                count: 1,
            };
            log.next_id += 1;
            log.entries.push_back(e.clone());
            if log.entries.len() > MAX_ENTRIES {
                log.entries.pop_front();
            }
            e
        };
        log.appended += 1;
        if log.appended > REWRITE_AFTER {
            log.appended = 0;
            self.write_log_whole(&log);
        } else {
            self.append(&line);
        }
    }

    /// The log, newest first, filtered.
    pub fn log(&self, f: &Filter) -> Vec<Entry> {
        let log = self.log.lock().unwrap();
        let mut out: Vec<Entry> = log
            .entries
            .iter()
            .filter(|e| f.plugin.as_deref().is_none_or(|p| e.plugin == p))
            .filter(|e| f.perm.as_deref().is_none_or(|p| e.perm == p))
            .filter(|e| f.target.as_deref().is_none_or(|t| e.target.as_deref() == Some(t)))
            .cloned()
            .collect();
        out.sort_by(|a, b| b.last.cmp(&a.last).then(b.id.cmp(&a.id)));
        out.truncate(f.limit.unwrap_or(500));
        out
    }

    /// Empties the log (of one plugin, or all).
    pub fn clear(&self, plugin: Option<&str>) {
        let mut log = self.log.lock().unwrap();
        log.entries.retain(|e| plugin.is_some_and(|p| e.plugin != p));
        self.write_log_whole(&log);
    }

    fn append(&self, e: &Entry) {
        let _ = std::fs::create_dir_all(&self.dir);
        let res = std::fs::OpenOptions::new().create(true).append(true).open(self.dir.join(LOG)).and_then(|mut f| {
            let mut line = serde_json::to_vec(e).unwrap_or_default();
            line.push(b'\n');
            f.write_all(&line)
        });
        if let Err(err) = res {
            log::warn!("access: log line not written: {err}");
        }
    }

    fn write_log_whole(&self, log: &Log) {
        let mut out = Vec::new();
        for e in &log.entries {
            if let Ok(mut line) = serde_json::to_vec(e) {
                line.push(b'\n');
                out.extend(line);
            }
        }
        let path = self.dir.join(LOG);
        if out.is_empty() && !path.exists() {
            return;
        }
        let _ = std::fs::create_dir_all(&self.dir);
        if let Err(e) = crate::files::write_replace(&path, &out) {
            log::warn!("access: log not written: {e}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("glyx-access-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn a_declared_scope_is_granted_until_turned_off_and_an_undeclared_one_never() {
        let d = dir("grants");
        let a = Access::open(&d);
        let declared = s(&["peers", "files"]);
        assert!(a.allowed("p", "lan", "peers", &declared));
        assert!(!a.allowed("p", "lan", "messages", &declared), "not declared");
        a.set_scope("p", "lan", "files", false);
        assert!(!a.allowed("p", "lan", "files", &declared));
        assert_eq!(a.granted("p", "lan", &declared), s(&["peers"]));
        // A grant in the file for an undeclared scope gives nothing.
        a.set_scope("p", "lan", "messages", true);
        assert!(!a.allowed("p", "lan", "messages", &declared));
        // Read back from disk.
        let b = Access::open(&d);
        assert!(!b.allowed("p", "lan", "files", &declared));
        assert!(b.allowed("p", "lan", "peers", &declared));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn devices_are_every_paired_one_or_a_list() {
        let d = dir("devices");
        let a = Access::open(&d);
        assert!(a.device_allowed("p", "lan", "x"));
        a.set_devices("p", "lan", Devices::Only(s(&["x", "y"])));
        assert!(a.device_allowed("p", "lan", "y"));
        assert!(!a.device_allowed("p", "lan", "z"));
        a.forget_device("y");
        assert!(!a.device_allowed("p", "lan", "y"));
        a.set_devices("p", "lan", Devices::default());
        assert!(a.device_allowed("p", "lan", "z"));
        assert_eq!(serde_json::to_value(Devices::default()).unwrap(), json!("paired"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_same_thing_within_ten_minutes_is_one_entry_with_a_count() {
        let d = dir("merge");
        let a = Access::open(&d);
        let did = Did { plugin: "p", perm: "lan", action: "peers", ..Default::default() };
        let t = 1_000_000_000;
        a.record_at(&did, t);
        a.record_at(&did, t + 60_000);
        a.record_at(&did, t + 120_000);
        let refused = Did { refused: Some("revoked"), ..did.clone() };
        a.record_at(&refused, t + 130_000);
        a.record_at(&did, t + 120_000 + MERGE_MS);
        let log = a.log(&Filter::default());
        assert_eq!(log.len(), 3);
        assert_eq!(log[0].count, 1, "after the gap: a new entry");
        assert_eq!(log[1].reason.as_deref(), Some("revoked"));
        assert!(!log[1].ok);
        assert_eq!(log[2].count, 3);
        assert_eq!((log[2].first, log[2].last), (t, t + 120_000));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_log_reads_back_merged_drops_what_is_old_and_clears() {
        let d = dir("reload");
        let a = Access::open(&d);
        let now = now_ms();
        let did = Did { plugin: "p", perm: "lan", action: "send", target: Some("An's Pixel"), detail: Some("a.pdf, 2 MB"), ..Default::default() };
        a.record_at(&did, now - 1000);
        a.record_at(&did, now);
        a.record_at(&Did { plugin: "q", perm: "lan", action: "peers", ..Default::default() }, now - KEEP_MS - 1);
        drop(a);
        let b = Access::open(&d);
        let log = b.log(&Filter::default());
        assert_eq!(log.len(), 1, "the old one is gone");
        assert_eq!(log[0].count, 2, "the later line of the same id wins");
        assert_eq!(b.log(&Filter { target: Some("An's Pixel".into()), ..Default::default() }).len(), 1);
        assert_eq!(b.log(&Filter { plugin: Some("q".into()), ..Default::default() }).len(), 0);
        b.clear(None);
        assert!(Access::open(&d).log(&Filter::default()).is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn changing_a_grant_is_in_the_log() {
        let d = dir("grantlog");
        let a = Access::open(&d);
        a.set_scope("p", "lan", "files", false);
        let log = a.log(&Filter { plugin: Some("p".into()), ..Default::default() });
        assert_eq!(log[0].action, "grant");
        assert_eq!(log[0].detail.as_deref(), Some("files off"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn one_question_of_a_plugin_is_on_screen_at_a_time() {
        let d = dir("asking");
        let a = Arc::new(Access::open(&d));
        let first = a.asking("p");
        assert!(first.is_some());
        assert!(a.asking("p").is_none(), "a second dialog for the same plugin");
        assert!(a.asking("q").is_some(), "another plugin's is its own");
        drop(first);
        assert!(a.asking("p").is_some(), "answered: it may ask again");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_logs_file_stays_small_whatever_a_page_calls() {
        let d = dir("bounded");
        let a = Access::open(&d);
        // What a call names is kept short, however long the page made it.
        let long = "é".repeat(100_000);
        a.record(&Did { plugin: "p", perm: &long, action: &long, target: Some(&long), detail: Some(&long), refused: Some("not declared") });
        let e = &a.log(&Filter::default())[0];
        assert_eq!((e.perm.chars().count(), e.action.chars().count()), (NAME_CHARS, NAME_CHARS));
        assert_eq!((e.target.as_deref().unwrap().chars().count(), e.detail.as_deref().unwrap().chars().count()), (TEXT_CHARS, TEXT_CHARS));
        // The same call in a loop is one entry, and its lines do not pile up in the file: it is
        // written whole again every REWRITE_AFTER lines.
        for _ in 0..(REWRITE_AFTER * 2 + 10) {
            a.record(&Did { plugin: "p", perm: "lan", action: "status", ..Default::default() });
        }
        assert_eq!(a.log(&Filter::default()).len(), 2);
        let lines = std::fs::read_to_string(d.join(LOG)).unwrap().lines().count();
        assert!(lines <= REWRITE_AFTER + 2, "{lines} lines");
        // Read back: the two entries, the loop's with its count.
        drop(a);
        let b = Access::open(&d);
        let log = b.log(&Filter::default());
        assert_eq!(log.len(), 2);
        assert_eq!(log.iter().find(|e| e.action == "status").unwrap().count, (REWRITE_AFTER * 2 + 10) as u32);
        let _ = std::fs::remove_dir_all(&d);
    }
}
