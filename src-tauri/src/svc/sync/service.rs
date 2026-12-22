//! The sync service as the app runs it (docs/sync.md §3): this computer's membership, kept
//! across runs, the engine on a thread of its own, and what Settings asks of both.
//!
//! - The keys are in Windows Credential Manager (`Glyx/@host/@sync/…`), the rest (where, who,
//!   what is kept off this computer, the index) in `<data>\state\sync.json`.
//! - The store tells of each save (`note`); the thread sends what changed a moment later and
//!   asks the server for what the other computers wrote every few seconds.
//! - A failure never stops a write: what could not be sent stays marked, and the thread tries
//!   again, more slowly while the server cannot be reached.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::Duration;

use serde_json::{json, Value};

use super::client::{Login, Member, Server};
use super::folder::member::FolderMember;
use super::who::Who;
use super::engine::{class_of, Class, Dashboard, Engine, Index, Told, ToldCopy};
use super::transport::Failure;
use crate::svc::storage::{Decl, Kind, Scope, Storage, Written};

/// Where the keys of this computer's membership are kept.
pub trait Vault: Send + Sync {
    fn get(&self) -> Option<String>;
    fn set(&self, secret: &str) -> Result<(), String>;
    fn clear(&self);
}

/// Windows Credential Manager, in pieces a credential can hold (2560 bytes each).
pub struct CredVault;

const HOLDER: &str = "@host";
const GROUP: &str = "sync";
const PIECE: usize = 2000;

impl Vault for CredVault {
    fn get(&self) -> Option<String> {
        let mut parts: Vec<(usize, String)> = crate::svc::secret::records(HOLDER, GROUP).into_iter().filter_map(|(id, v)| Some((id.strip_prefix("member-")?.parse().ok()?, v))).collect();
        parts.sort_by_key(|(n, _)| *n);
        (!parts.is_empty()).then(|| parts.into_iter().map(|(_, v)| v).collect())
    }

    fn set(&self, secret: &str) -> Result<(), String> {
        self.clear();
        let bytes = secret.as_bytes();
        for (n, piece) in bytes.chunks(PIECE).enumerate() {
            crate::svc::secret::record_set(HOLDER, GROUP, &format!("member-{n}"), &String::from_utf8_lossy(piece))?;
        }
        Ok(())
    }

    fn clear(&self) {
        for (id, _) in crate::svc::secret::records(HOLDER, GROUP) {
            let _ = crate::svc::secret::record_delete(HOLDER, GROUP, &id);
        }
    }
}

/// How often a round is made with nothing to wake it: a save here wakes it at once, and so does
/// a write of another computer (`watch`), so this is the net under those two.
const EVERY: Duration = Duration::from_secs(15);
/// The same while the server cannot be reached: sooner at first (a restart, a network that
/// blinks), then seldom.
const EVERY_AWAY: Duration = Duration::from_secs(10);
const EVERY_OFFLINE: Duration = Duration::from_secs(30);
/// How many rounds `EVERY_AWAY` apart before `EVERY_OFFLINE` (two minutes).
const AWAY_TRIES: u32 = 12;
/// How long a call waits at the server for the group's next change (`watch`).
const WAIT: Duration = Duration::from_secs(25);
/// How often a round is made while nobody looks at the window or Windows saves battery
/// (docs/sync.md §7.8): what another computer wrote waits that long, a save here still goes.
const CALM_SERVER: Duration = Duration::from_secs(5 * 60);
const CALM_FOLDER: Duration = Duration::from_secs(15 * 60);

/// What paces the sync on this computer now: the window not seen, battery saver, a metered
/// connection. Asked once a turn of the thread.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
struct Pace {
    hidden: bool,
    saver: bool,
    metered: bool,
}

impl Pace {
    fn now() -> Pace {
        if cfg!(test) {
            return Pace::default();
        }
        let (metered, saver) = crate::svc::netwatch::probe::thrifty();
        Pace { hidden: crate::window::seen_now() == Some(false), saver, metered }
    }

    /// Rounds seldom: nobody is looking, or the battery is to be spared.
    fn calm(self) -> bool {
        self.hidden || self.saver
    }

    /// Only what the user made is sent.
    fn thrifty(self) -> bool {
        self.metered || self.saver
    }

    /// Why sync is slower now, for Settings: None when it is not.
    fn why(self) -> Option<&'static str> {
        match (self.saver, self.metered, self.hidden) {
            (true, _, _) => Some("saver"),
            (_, true, _) => Some("metered"),
            (_, _, true) => Some("hidden"),
            _ => None,
        }
    }
}

#[derive(Default)]
struct Inner {
    member: Option<Who>,
    engine: Option<Engine>,
    paused: bool,
    off: HashSet<String>,
    /// The collections the user keeps off this computer's sync: (plugin, collection).
    off_cols: HashSet<(String, String)>,
    /// The spaces this computer is not in whose data the user said to keep here.
    kept_outside: HashSet<String>,
    /// What the group being started keeps on this computer: (plugin, collection) (`start_keeping`).
    here_only: Vec<(String, Option<String>)>,
    /// The index as last written to the state file.
    saved_index: Option<Value>,
    /// When this computer last made a round with the server (ms), kept across runs.
    last_ok: u64,
    /// `last_ok` as the state file has it.
    saved_last: u64,
    /// What joining would do, shown before it does it: this computer and the group both hold
    /// data, and it waits (paused) for the user's go (docs/sync.md §7.6).
    review: Option<Value>,
    /// The computers of the group this one has seen in it (None: it has not looked yet), and
    /// the server's count of the changes of who is in it when it last looked.
    known: Option<HashSet<String>>,
    seen_members: Option<u64>,
    /// Who is in the group changed: a space's key may still go to a computer removed from it
    /// (service/spaces.rs `shed`).
    shed_due: bool,
}

/// What Settings shows of the sync, kept apart from `Inner` so asking never waits for a round.
#[derive(Debug, Clone, Default)]
struct Status {
    state: String,
    error: Option<String>,
    /// Why it needs the person, for the strip under the title bar (sync-strip.js): "removed",
    /// "keys", "quota", "failed"; None when it does not.
    reason: Option<&'static str>,
    /// When a round last went through, kept across runs (`last` is this run's).
    last_ok: u64,
    /// When the last round went through (ms).
    last: u64,
    pushed: u64,
    pulled: u64,
    held: usize,
    /// Keys found not the same on two computers and fetched again, since Glyx started.
    differed: u64,
    /// Who this computer is in the group ({ server, device, name, login }), while it syncs;
    /// kept here so that asking never waits for a round, which holds `Inner`.
    member: Option<Value>,
    paused: bool,
    review: Option<Value>,
    /// The server's clock less this computer's, in ms, as last measured.
    clock: i64,
    /// The computers that came into the group since this one last looked, until the user has
    /// seen them (docs/sync.md §5.4): `{ id, name, via, joined }`.
    joined: Vec<Value>,
    /// The computer of the group this one looks like (the same PC, its mark: mark.rs), offered
    /// its place until the user says: `{ id, name }`.
    replaces: Option<Value>,
    /// The spaces this computer is not in that it holds data of, the user not having said yet
    /// whether it stays (service/spaces.rs `outside`).
    outside: usize,
    /// A change to the dashboard from that computer waits for the user: it would drop the
    /// comments of glyx.yml (engine/board.rs).
    board_held: Option<String>,
    /// Parts of the dashboard this computer had changed that another computer's change
    /// replaced: `{ key, page, by }`, `page` the page's name (none for the shared settings).
    board_replaced: Vec<Value>,
}

/// How many lines of the log are kept in memory and shown, and how large its file may grow
/// before it is cut back to them.
/// The others no longer keep, for a computer that did not sync for this long, the notes of
/// what they deleted meanwhile (docs/sync.md §7.6: the server leaves it out after the same
/// time, and the store keeps a note that long at most). It still goes on by its index: a key
/// it did not change is the others' as it is now, deletes and all, which starting over as a
/// new computer would bring back. Only where it changed the same list meanwhile may an item
/// deleted elsewhere return, so that is said, and what it holds is backed up first.
const STALE_MS: u64 = 180 * 86_400_000;
/// `last_ok` is written to the state file at least this often while rounds go through.
const LAST_EVERY_MS: u64 = 86_400_000;
/// How long a value that lost to a later one is kept for the user to put back.
const LOST_KEPT_MS: u64 = 30 * 86_400_000;
const LOG_SHOWN: usize = 400;
/// How much of an earlier version *Look* is given (`version_look`).
const LOOK_CHARS: usize = 20_000;
const LOG_BYTES: u64 = 512 * 1024;

/// Who tells the pages what a pull changed.
type Tell = dyn Fn(&str, &[Decl], &[(String, Written)], &Value) + Send + Sync;
type TellCopy = dyn Fn(&str, &Decl, &str, &Value) + Send + Sync;

pub struct Service {
    storage: Arc<Storage>,
    data_root: PathBuf,
    backup_dir: PathBuf,
    vault: Box<dyn Vault>,
    inner: Mutex<Inner>,
    status: Mutex<Status>,
    /// What the store saved since the thread last looked (`note`): taken under no other lock.
    marks: Mutex<Vec<(String, Vec<String>)>>,
    poke: Mutex<bool>,
    wake: Condvar,
    told: OnceLock<Arc<Tell>>,
    told_copy: OnceLock<Arc<TellCopy>>,
    told_held: OnceLock<Arc<TellCopy>>,
    /// What the sync did, the latest last: `{ t, what, plugin, key, by }` (`state\sync-log.jsonl`).
    log: Mutex<std::collections::VecDeque<Value>>,
    /// glyx.yml, as the app reads and replaces it (sync_cmd.rs `AppDashboard`).
    board: OnceLock<Arc<dyn Dashboard>>,
    /// What paces the sync now, as the thread last asked (`Pace`).
    pace: Mutex<Pace>,
    /// The parts of large values found unlisted and old at the last look (engine/parts.rs
    /// `collect_parts`): deleted at the next look if they still are.
    doomed_parts: Mutex<HashSet<String>>,
    /// This PC's id (mark.rs), for its mark in the group; a debug build run by a test gives one of
    /// its own (`GLYX_SYNC_MACHINE`: two Glyx on one PC are two computers there).
    pub machine: Mutex<Option<String>>,
    /// Who hears the status change (`on_status`), and the gist it was last told.
    told_status: OnceLock<ToldStatus>,
    status_told: Mutex<Option<Value>>,
    /// A key left for later in the last round (`Round::later`): the next is due by then.
    later: Mutex<Option<Duration>>,
    /// The LAN key as last read (`lan_key`): what is said while a round holds `inner`.
    lan: Mutex<Option<[u8; 32]>>,
}

/// Told the status when what the person sees of it changed (`on_status`).
pub type ToldStatus = Box<dyn Fn(&Value) + Send + Sync>;

/// The id of the computer an engine is (engine.rs keeps it to itself).
fn engine_device(engine: &Engine) -> String {
    engine.device().to_string()
}

fn now_ms() -> u64 {
    crate::svc::storage::now_ms()
}

/// The engine works with the keys the member holds now, and takes nothing sealed with one from
/// before the last computer was removed (a folder's group, who.rs `floor`).
fn keys_to(engine: &mut Engine, member: &Who) {
    engine.keys = member.keys().clone();
    engine.floor_epoch = member.floor();
}

/// Where a folder's group is kept: a WebDAV share or an S3 bucket (`place`, its address and
/// keys as Settings took them: `{ kind, url, user, password }` or `{ kind, endpoint, region,
/// bucket, prefix, access_key, secret_key }`), else the folder on this computer (folder/place.rs).
fn place_of(folder: &str, place: Option<&Value>) -> Result<Arc<dyn crate::svc::sync::folder::place::Place>, String> {
    match place.filter(|p| p.get("kind").and_then(Value::as_str).is_some_and(|k| k != "folder")) {
        Some(p) => crate::svc::sync::folder::place::from_json(p, p),
        None => Ok(Arc::new(crate::svc::sync::folder::place::Local::new(&folder_of(folder)?))),
    }
}

/// A folder as typed or picked: a full path, since Glyx is not started from anywhere in particular.
fn folder_of(typed: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(typed.trim());
    if typed.trim().is_empty() {
        return Err("Choose the folder to sync through.".into());
    }
    if !path.is_absolute() {
        return Err("Give the folder's full path (C:\\…, or \\\\server\\share\\…).".into());
    }
    Ok(path)
}

fn say(f: &Failure) -> String {
    match f {
        Failure::Offline(e) => format!("The sync server cannot be reached ({e})."),
        Failure::Removed => "This computer was removed from the group.".into(),
        Failure::Refused(e) => e.clone(),
        Failure::Full(e) => format!("The sync server is full ({e}). Your changes wait on this computer."),
    }
}

impl Service {
    pub fn new(storage: Arc<Storage>, data_root: &Path, backup_dir: &Path, vault: Box<dyn Vault>) -> Arc<Self> {
        Arc::new(Service {
            storage, data_root: data_root.to_path_buf(), backup_dir: backup_dir.to_path_buf(), vault,
            inner: Mutex::default(), status: Mutex::new(Status { state: "off".into(), ..Status::default() }), marks: Mutex::default(), poke: Mutex::new(false), wake: Condvar::new(), told: OnceLock::new(), told_copy: OnceLock::new(), told_held: OnceLock::new(), log: Mutex::default(), board: OnceLock::new(), pace: Mutex::default(), later: Mutex::default(), told_status: OnceLock::new(), status_told: Mutex::default(), doomed_parts: Mutex::default(), lan: Mutex::default(),
            machine: Mutex::new(if cfg!(debug_assertions) { std::env::var("GLYX_SYNC_MACHINE").ok() } else { None }.or_else(super::mark::machine)),
        })
    }

    fn state_file(&self) -> PathBuf {
        self.data_root.join("state").join("sync.json")
    }

    fn log_file(&self) -> PathBuf {
        self.data_root.join("state").join("sync-log.jsonl")
    }

    /// Notes one thing the sync did: in memory for Settings, and as a line of a file a person
    /// can read or send (names of plugins and keys, never a value).
    fn say_log(&self, what: &str, plugin: &str, key: &str, by: &str) {
        let line = json!({ "t": now_ms(), "what": what, "plugin": plugin, "key": key, "by": by });
        let mut log = self.log.lock().unwrap();
        log.push_back(line.clone());
        while log.len() > LOG_SHOWN {
            log.pop_front();
        }
        let path = self.log_file();
        let Ok(_writing) = crate::locations::writing(&path) else { return };
        let _ = std::fs::create_dir_all(self.data_root.join("state"));
        if std::fs::metadata(&path).is_ok_and(|m| m.len() > LOG_BYTES) {
            // Grown past its size: cut back to what is shown.
            let kept: String = log.iter().map(|l| format!("{l}\n")).collect();
            let _ = crate::files::write_replace(&path, kept.as_bytes());
            return;
        }
        use std::io::Write as _;
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
            let _ = writeln!(f, "{line}");
        }
    }

    /// What the sync did, the latest first, and the file that has it all.
    pub fn log(&self) -> Value {
        let entries: Vec<Value> = self.log.lock().unwrap().iter().rev().cloned().collect();
        json!({ "entries": entries, "file": self.log_file().to_string_lossy() })
    }

    /// Who tells the pages what a pull changed (bridge.rs `tell_host`). Once.
    pub fn on_change(&self, told: Told) {
        let _ = self.told.set(Arc::from(told));
    }

    /// Who tells the pages that another computer's copy of a key changed (bridge.rs
    /// `tell_copies`). Once.
    pub fn on_copy(&self, told: ToldCopy) {
        let _ = self.told_copy.set(Arc::from(told));
    }

    /// Who tells the pages that what another computer wrote of a key waits for one of them to
    /// merge it (bridge.rs `tell_held`). Once.
    pub fn on_held(&self, told: ToldCopy) {
        let _ = self.told_held.set(Arc::from(told));
    }

    /// What a plugin's page may know of the sync (`host.sync.status()`, docs/sync.md §11.3):
    /// whether what it wrote is on the user's other computers, never where or as whom.
    pub fn status_for_pages(&self) -> Value {
        let s = self.status.lock().unwrap();
        let state = match s.state.as_str() {
            "ok" | "held" => "synced",
            "syncing" => "syncing",
            "offline" => "offline",
            "paused" => "paused",
            "error" => "error",
            _ => "off",
        };
        json!({ "state": state, "last": (s.last > 0).then_some(s.last), "waiting": s.held > 0 })
    }

    /// This computer in the group, while it syncs: its id and its name.
    pub fn me(&self) -> Option<(String, String)> {
        let status = self.status.lock().unwrap();
        let m = status.member.as_ref()?;
        Some((m.get("device")?.as_str()?.to_string(), m.get("name")?.as_str()?.to_string()))
    }

    /// What reads and replaces glyx.yml for the computers that share their dashboard. Once.
    pub fn on_dashboard(&self, board: Arc<dyn Dashboard>) {
        let _ = self.board.set(board);
    }

    /// The store saved keys of `plugin`. Called under the plugin's lock: it only notes.
    pub fn note(&self, plugin: &str, keys: &[String]) {
        self.marks.lock().unwrap().push((plugin.to_string(), keys.to_vec()));
        self.poke();
    }

    fn poke(&self) {
        *self.poke.lock().unwrap() = true;
        self.wake.notify_all();
    }

    /// Where a folder group's member keeps what it saw of the folder (folder.rs).
    fn folder_kept(&self) -> PathBuf {
        self.data_root.join("state").join("sync-folder.json")
    }

    /// An engine for `member`. The dashboard is always shared (docs/profiles.md §6.5).
    fn engine_for(&self, member: &Who, index: Index, off: &HashSet<String>) -> Engine {
        let mut engine = Engine::new(self.storage.clone(), member.transport(), member.keys().clone(), member.device(), index);
        engine.floor_epoch = member.floor();
        engine.parts_dir = Some(self.parts_dir());
        engine.spaces.agree = Some(member.agree().clone());
        engine.off = off.clone();
        engine.set_dashboard(self.board.get().cloned());
        engine.name = member.name().to_string();
        if let Some(told) = self.told.get().cloned() {
            engine.on_change(Box::new(move |plugin, decls, changed, from| told(plugin, decls, changed, from)));
        }
        if let Some(told) = self.told_copy.get().cloned() {
            engine.on_copy(Box::new(move |plugin, decl, key, from| told(plugin, decl, key, from)));
        }
        if let Some(told) = self.told_held.get().cloned() {
            engine.on_held(Box::new(move |plugin, decl, key, from| told(plugin, decl, key, from)));
        }
        engine.note_all();
        engine
    }

    /// What was kept of this computer's membership, read at the start. Nothing kept: sync is off.
    pub fn load(&self) {
        let kept: Value = std::fs::read(self.state_file()).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null);
        if let Ok(text) = std::fs::read_to_string(self.log_file()) {
            let lines: Vec<Value> = text.lines().filter_map(|l| serde_json::from_str(l).ok()).collect();
            *self.log.lock().unwrap() = lines.into_iter().rev().take(LOG_SHOWN).rev().collect();
        }
        let secret: Option<Value> = self.vault.get().and_then(|s| serde_json::from_str(&s).ok());
        let mut inner = self.inner.lock().unwrap();
        inner.paused = kept.get("paused").and_then(Value::as_bool).unwrap_or(false);
        inner.off = kept.get("off").and_then(Value::as_array).into_iter().flatten().filter_map(|p| p.as_str().map(String::from)).collect();
        inner.off_cols = kept.get("offCollections").and_then(Value::as_array).into_iter().flatten().filter_map(|p| Some((p.get(0)?.as_str()?.to_string(), p.get(1)?.as_str()?.to_string()))).collect();
        inner.kept_outside = kept.get("keptOutside").and_then(Value::as_array).into_iter().flatten().filter_map(|p| p.as_str().map(String::from)).collect();
        // Kept by a Glyx that had the Dashboard switch: off, the dashboard was not shared, and
        // now is, met as when it was turned on (engine.rs share_dashboard): this computer's
        // pages become a profile of its own first, and the two dashboards sit side by side.
        // Written true since: so a state file without it is of one that did not share it either.
        let shared_before = kept.get("dashboard").and_then(Value::as_bool).unwrap_or(false);
        inner.last_ok = kept.get("last").and_then(Value::as_u64).unwrap_or(0);
        self.status.lock().unwrap().last_ok = inner.last_ok;
        inner.known = kept.get("devices").and_then(Value::as_array).map(|a| a.iter().filter_map(|d| d.as_str().map(String::from)).collect());
        inner.saved_last = inner.last_ok;
        let member = secret.as_ref().and_then(|secret| Who::from_json(kept.get("member")?, secret, &self.folder_kept()));
        match member {
            Some(member) => {
                let mut engine = self.engine_for(&member, Index::from_json(kept.get("index").unwrap_or(&Value::Null)), &inner.off);
                engine.off_cols = inner.off_cols.clone();
                if !shared_before {
                    engine.share_dashboard(self.board.get().cloned());
                }
                // What waits for the user's choice is shown before the first round (none comes
                // while sync is paused).
                self.status.lock().unwrap().board_replaced = replaced_json(&engine);
                inner.saved_index = kept.get("index").cloned();
                inner.engine = Some(engine);
                inner.member = Some(member);
                self.note_lan_key(&inner);
                self.status.lock().unwrap().state = if inner.paused { "paused" } else { "syncing" }.into();
                self.describe(&inner);
            }
            None if kept.get("member").is_some() => {
                // The state file names a group, and its keys are gone (Credential Manager was
                // cleared, or the data folder came from another computer): said, not guessed.
                let mut status = self.status.lock().unwrap();
                status.state = "error".into();
                status.reason = Some("keys");
                status.error = Some("This computer's sync keys are missing. Join the group again with an invite, your account or the recovery key.".into());
            }
            None => {}
        }
    }

    /// Writes the state file: who this computer is in the group, and how far it has synced.
    fn save(&self, inner: &mut Inner) {
        let path = self.state_file();
        let Ok(_writing) = crate::locations::writing(&path) else { return };
        let (member, index) = match (&inner.member, &inner.engine) {
            (Some(m), Some(e)) => (Some(m.to_json().0), Some(e.index.to_json())),
            _ => (None, None),
        };
        let off: Vec<&String> = inner.off.iter().collect();
        let devices: Option<Vec<&String>> = inner.known.as_ref().map(|k| k.iter().collect());
        let off_cols: Vec<Value> = inner.off_cols.iter().map(|(p, c)| json!([p, c])).collect();
        let kept_outside: Vec<&String> = inner.kept_outside.iter().collect();
        let doc = json!({
            "member": member, "paused": inner.paused, "off": off, "offCollections": off_cols, "keptOutside": kept_outside, "dashboard": true, "index": index,
            "last": inner.last_ok, "devices": devices,
        });
        let _ = std::fs::create_dir_all(self.data_root.join("state"));
        if crate::files::write_replace(&path, doc.to_string().as_bytes()).is_ok() {
            inner.saved_index = index;
            inner.saved_last = inner.last_ok;
        }
    }

    /// `look`: this computer comes into a group that may hold data already; when both do, it
    /// waits for the user to see what joining adds before anything is merged.
    fn keep(&self, mut member: Who, look: bool) -> Result<(), String> {
        self.vault.set(&member.to_json().1.to_string()).map_err(|e| format!("This computer's sync keys could not be kept in Credential Manager: {e}"))?;
        // What this computer holds as it is before it meets the others' (backup.rs).
        crate::backup::safety(&self.storage, &self.backup_dir, std::time::SystemTime::now());
        let (off, off_cols) = {
            let inner = self.inner.lock().unwrap();
            (inner.off.clone(), inner.off_cols.clone())
        };
        let mut engine = self.engine_for(&member, Index::default(), &off);
        engine.off_cols = off_cols;
        // Read with the service's lock let go: a large group takes a while, and Settings and
        // the status are asked meanwhile. No round runs, as there is no member yet. Not read
        // (the server went away since the join): nothing to show, and the safety backup above
        // stands for it.
        let found = if look { engine.preview().unwrap_or_default() } else { Vec::new() };
        let replaces = self.mark_and_match(&mut member, look);
        let mut inner = self.inner.lock().unwrap();
        let inner = &mut *inner;
        let sum = |field: &str| found.iter().filter_map(|p| p.get(field).and_then(Value::as_u64)).sum::<u64>();
        let both_hold = sum("both") > 0 || (sum("add") > 0 && sum("send") > 0);
        self.say_log(if look { "joined" } else { "started" }, "", "", member.name());
        for (plugin, collection) in std::mem::take(&mut inner.here_only) {
            let item = spaces::Spread { plugin: plugin.clone(), collection: collection.clone(), devices: Some(Vec::new()) };
            if let Err(why) = spaces::spread(&mut member, &mut engine, std::slice::from_ref(&item)) {
                // Not sent for every computer all the same: off here until the user says.
                log::warn!("sync: {plugin} was to stay on this computer, and its space could not be made: {why}");
                match collection {
                    Some(c) => inner.off_cols.insert((plugin, c)),
                    None => inner.off.insert(plugin),
                };
                engine.off.clone_from(&inner.off);
                engine.off_cols.clone_from(&inner.off_cols);
            }
        }
        inner.engine = Some(engine);
        inner.member = Some(member);
        self.note_lan_key(inner);
        inner.last_ok = 0;
        inner.known = None;
        inner.seen_members = None;
        inner.paused = both_hold;
        inner.review = both_hold.then_some(Value::Array(found));
        self.save(inner);
        *self.status.lock().unwrap() = Status { state: if both_hold { "paused" } else { "syncing" }.into(), replaces, ..Status::default() };
        self.describe(inner);
        self.tell_status();
        self.poke();
        Ok(())
    }

    /// Who is told when the status changes in what the person sees of it (the strip under the
    /// title bar, sync-strip.js). Once.
    pub fn on_status(&self, told: ToldStatus) {
        let _ = self.told_status.set(told);
    }

    /// Tells the status when its state, its reason, what is held or paused, or why it is slow
    /// changed since it was last told: not at every round.
    fn tell_status(&self) {
        let Some(told) = self.told_status.get() else { return };
        let now = self.status();
        let gist = json!([now["state"], now["reason"], now["held"], now["paused"], now["review"].is_null(), now["slow"], now["error"], now["outside"], now["boardHeld"], now["boardReplaced"]]);
        let mut last = self.status_told.lock().unwrap();
        if last.as_ref() != Some(&gist) {
            *last = Some(gist);
            drop(last);
            told(&now);
        }
    }

    fn off_now(&self) -> Result<(), String> {
        if self.inner.lock().unwrap().member.is_some() {
            return Err("This computer syncs already. Leave the group first.".into());
        }
        Ok(())
    }

    /// Makes a group on `server` with this computer in it; with `account`, under that account.
    /// Returns the recovery key, to show once.
    pub fn start(&self, server: &str, name: &str, account: Option<Login>) -> Result<String, String> {
        self.off_now()?;
        let (member, recovery) = Member::create(Server::new(server)?, name, account)?;
        self.keep(Who::Server(member), false)?;
        Ok(recovery)
    }

    /// Makes a group kept in `folder`, with no server (folder/member.rs): a folder both
    /// computers see, or one a sync program carries between them. Returns the group's code, to
    /// show once: what the other computers type to come in.
    pub fn start_folder(&self, folder: &str, name: &str, place: Option<&Value>) -> Result<String, String> {
        self.off_now()?;
        let (member, code) = FolderMember::create_at(place_of(folder, place)?, &self.folder_kept(), name)?;
        self.keep(Who::Folder(member), false)?;
        Ok(code)
    }

    /// Comes into the group kept in `folder`: by the group's code (`how` "recovery") or an invite.
    pub fn join_folder(&self, folder: &str, name: &str, how: &str, code: &str, place: Option<&Value>) -> Result<(), String> {
        self.off_now()?;
        let (place, kept) = (place_of(folder, place)?, self.folder_kept());
        let member = match how {
            "invite" => FolderMember::join_invite_at(place, &kept, code, name)?,
            "recovery" => FolderMember::join_code_at(place, &kept, code, name)?,
            _ => return Err("A folder's group is joined with its code or an invite.".into()),
        };
        self.keep(Who::Folder(member), true)
    }

    /// Comes into a group: by an invite code, the recovery key, or an account (with `second`,
    /// the second step's code, when the server asked for one).
    pub fn join(&self, server: &str, name: &str, how: &str, code: &str, password: &str, second: Option<&str>) -> Result<(), String> {
        self.off_now()?;
        let server = Server::new(server)?;
        let member = match how {
            "invite" => Member::join_invite(server, code, name)?,
            "recovery" => Member::join_recovery(server, code, name)?,
            "login" => Member::join_login(server, code, password, second, name)?,
            _ => return Err("how is invite, recovery or login".into()),
        };
        self.keep(Who::Server(member), true)
    }

    /// This computer stops syncing and forgets its keys. Its data stays as it is; the others
    /// are told nothing but that it no longer comes (it is removed from their list when asked).
    pub fn leave(&self) {
        let mut inner = self.inner.lock().unwrap();
        if let Some(member) = inner.member.take() {
            member.forget();
        }
        self.note_lan_key(&inner);
        inner.engine = None;
        inner.review = None;
        inner.known = None;
        inner.paused = false;
        self.vault.clear();
        self.save(&mut inner);
        *self.status.lock().unwrap() = Status { state: "off".into(), ..Status::default() };
        drop(inner);
        // The parts of large values it kept: of a group it is no longer in.
        let _ = std::fs::remove_dir_all(self.parts_dir());
        self.say_log("left", "", "", "");
        self.tell_status();
    }

    pub fn pause(&self, on: bool) {
        let mut inner = self.inner.lock().unwrap();
        inner.paused = on;
        if !on {
            // The user saw what joining adds, and said go.
            inner.review = None;
        }
        self.say_log(if on { "paused" } else { "resumed" }, "", "", "");
        self.save(&mut inner);
        if inner.member.is_some() {
            self.status.lock().unwrap().state = if on { "paused" } else { "syncing" }.into();
        }
        self.describe(&inner);
        drop(inner);
        self.poke();
    }

    /// What Settings shows; never waits for the network, nor for a round.
    pub fn status(&self) -> Value {
        let s = self.status.lock().unwrap().clone();
        json!({
            "state": s.state, "error": s.error, "last": s.last, "pushed": s.pushed, "pulled": s.pulled, "held": s.held, "differed": s.differed,
            "member": s.member, "paused": s.paused, "review": s.review, "joined": s.joined, "replaces": s.replaces, "clock": s.clock,
            "slow": self.pace.lock().unwrap().why(), "reason": s.reason, "lastOk": s.last_ok, "outside": s.outside, "boardHeld": s.board_held, "boardReplaced": s.board_replaced,
        })
    }

    /// Notes in the status who this computer is in the group, after anything that changes it.
    fn describe(&self, inner: &Inner) {
        let mut status = self.status.lock().unwrap();
        status.member = inner.member.as_ref().map(Who::describe);
        status.paused = inner.paused;
        status.review = inner.review.clone();
    }

    fn with_member<T>(&self, f: impl FnOnce(&mut Who, &mut Engine) -> Result<T, String>) -> Result<T, String> {
        let mut inner = self.inner.lock().unwrap();
        let inner = &mut *inner;
        match (&mut inner.member, &mut inner.engine) {
            (Some(m), Some(e)) => f(m, e),
            _ => Err("This computer does not sync.".into()),
        }
    }

    /// The group's computers and waiting invites, as the server lists them, and which is this one.
    pub fn devices(&self) -> Result<Value, String> {
        self.with_member(|m, e| {
            let mut v = m.devices().map_err(|f| say(&f))?;
            v["me"] = json!(m.device());
            // A folder's keyring is read with the list: a key that moved on is this computer's now.
            if e.keys.epochs.len() != m.keys().epochs.len() || e.floor_epoch != m.floor() {
                keys_to(e, m);
                self.vault.set(&m.to_json().1.to_string())?;
            }
            Ok(v)
        })
    }

    pub fn device_rename(&self, device: &str, name: &str) -> Result<(), String> {
        self.with_member(|m, _| m.rename(device, name))?;
        let mut inner = self.inner.lock().unwrap();
        let Inner { member, engine, .. } = &mut *inner;
        if let (Some(m), Some(e)) = (member, engine) {
            e.name = m.name().to_string();
        }
        self.save(&mut inner);
        self.describe(&inner);
        Ok(())
    }

    /// What follows a computer's removal on this one: the engine has the new key, it is kept,
    /// and in a group with no server every block is sealed again with it, since nobody is
    /// there to refuse what the removed computer writes from now on (engine.rs `reseal`).
    fn moved_on(&self, m: &Who, e: &mut Engine) -> Result<(), String> {
        keys_to(e, m);
        self.vault.set(&m.to_json().1.to_string())?;
        if m.is_folder() {
            e.reseal().map_err(|f| say(&f))?;
        }
        Ok(())
    }

    /// A new code for this folder's group, for one that got out: shown once by the caller.
    pub fn new_code(&self) -> Result<String, String> {
        let code = self.with_member(|m, e| {
            let code = m.new_code()?;
            self.moved_on(m, e)?;
            Ok(code)
        })?;
        self.say_log("new code", "", "", "");
        self.save(&mut self.inner.lock().unwrap());
        Ok(code)
    }

    /// Removes another computer, and moves the space's key on (client.rs `remove`,
    /// folder/member.rs `remove`).
    pub fn device_remove(&self, device: &str, erase: bool) -> Result<(), String> {
        self.with_member(|m, e| {
            m.remove(device, erase)?;
            self.moved_on(m, e)
        })?;
        for e in self.with_member(|_, e| Ok(e.take_events())).unwrap_or_default() {
            self.say_log(e.what, &e.plugin, &e.key, &e.by);
        }
        let mut inner = self.inner.lock().unwrap();
        // The spaces it was in with this computer have keys of their own.
        self.shed(&mut inner);
        // What the state file says of the membership changed too (a folder group's floor).
        self.save(&mut inner);
        Ok(())
    }

    pub fn invite(&self, days: u64) -> Result<Value, String> {
        self.with_member(|m, e| {
            let made = m.invite(days).map(|(code, expires)| json!({ "code": code, "expires": expires }))?;
            // It read the keyring first: a generation of the key it lacked is this computer's now.
            if e.keys.epochs.len() != m.keys().epochs.len() {
                keys_to(e, m);
                self.vault.set(&m.to_json().1.to_string())?;
            }
            Ok(made)
        })
    }

    pub fn invite_cancel(&self, id: &str) -> Result<(), String> {
        self.with_member(|m, _| m.cancel_invite(id))
    }

    /// Puts the group under an account (client.rs `attach`).
    pub fn attach(&self, recovery: &str, account: Login) -> Result<(), String> {
        self.with_member(|m, _| m.server()?.attach(recovery, account))?;
        let mut inner = self.inner.lock().unwrap();
        self.save(&mut inner);
        self.describe(&inner);
        Ok(())
    }

    /// Each plugin that keeps data, with what of it is shared, and whether this computer takes
    /// part: [{ plugin, synced, shared: [state labels], here: [...] }].
    pub fn plugins(&self) -> Vec<Value> {
        let off = self.inner.lock().unwrap().off.clone();
        let mut out: Vec<Value> = self.storage.plugins().into_iter().filter_map(|plugin| {
            let decls = self.storage.decls(&plugin);
            let of = |class: Class| -> Vec<Value> {
                decls.iter().filter(|d| d.kind != Kind::Cache && d.scope == Scope::Plugin && class_of(d) == class).map(|d| d.label.clone().unwrap_or_else(|| json!(d.name))).collect()
            };
            let (shared, each, here) = (of(Class::Shared), of(Class::Device), of(Class::Local));
            (!shared.is_empty() || !each.is_empty() || !here.is_empty()).then(|| json!({ "plugin": plugin, "synced": !off.contains(&plugin), "shared": shared, "each": each, "here": here }))
        }).collect();
        out.sort_by(|a, b| a["plugin"].as_str().cmp(&b["plugin"].as_str()));
        out
    }

    /// Whether this computer takes part in the sync of `plugin`. Turned on again, what it holds
    /// meets what the others hold as two computers that both have data do.
    pub fn plugin_set(&self, plugin: &str, on: bool) {
        let mut inner = self.inner.lock().unwrap();
        if on { inner.off.remove(plugin) } else { inner.off.insert(plugin.to_string()) };
        let off = inner.off.clone();
        if let Some(e) = inner.engine.as_mut() {
            e.off = off;
            if on {
                e.index.blocks.retain(|_, b| b.plugin != plugin);
                e.index.cursor = 0;
                e.note(plugin, &[]);
            }
        }
        self.save(&mut inner);
        drop(inner);
        self.poke();
    }

    /// The user's word on a change to the dashboard held for the comments of glyx.yml: put it in
    /// (`apply`, which drops them), or keep this computer's, which goes over it.
    /// Keeps the other computer's change to part `key` of the dashboard, or (`back`) puts this
    /// computer's back.
    pub fn board_back(&self, key: &str, back: bool) -> Result<(), String> {
        let mut inner = self.inner.lock().unwrap();
        let Some(e) = inner.engine.as_mut() else { return Err("This computer does not sync.".into()) };
        e.put_board_back(key, back)?;
        let list = replaced_json(e);
        // Kept now: no round may come before Glyx closes (paused, the place away), and the
        // part would be offered again, to be put back over what the user wrote since.
        self.save(&mut inner);
        drop(inner);
        self.status.lock().unwrap().board_replaced = list;
        self.say_log(if back { "board put back" } else { "board theirs kept" }, "", key, "");
        self.tell_status();
        self.poke();
        Ok(())
    }

    pub fn board_say(&self, apply: bool) {
        if let Some(e) = self.inner.lock().unwrap().engine.as_mut() {
            e.say_board(apply);
        }
        self.say_log(if apply { "board applied" } else { "board kept" }, "", "", "");
        self.poke();
    }

    /// Changes the account's password by the one it has, or sets a forgotten one anew by the
    /// recovery key. `second`: the second step's code, when the server asked for one.
    pub fn password(&self, old: Option<&str>, recovery: Option<&str>, new: &str, second: Option<&str>) -> Result<(), String> {
        self.with_member(|m, _| match (old, recovery) {
            (Some(old), _) => m.server()?.change_password(old, new, second),
            (None, Some(key)) => m.server()?.reset_password(key, new),
            (None, None) => Err("Type the password you have now, or the recovery key.".into()),
        })?;
        self.say_log("password", "", "", "");
        Ok(())
    }

    /// Who is in the group, looked at again when the server says it changed: a computer that
    /// came in is noted for the user to see (a computer nobody invited is how a leaked password
    /// shows, docs/sync.md §5.4), and a key left to move on by a removal from the web is moved
    /// on now, by this computer, which holds it.
    fn look(&self, inner: &mut Inner) {
        let Inner { member: Some(member), engine: Some(engine), .. } = inner else { return };
        let (members, rotate) = member.news();
        if members.is_none() || (members == inner.seen_members && !rotate && inner.known.is_some()) {
            return;
        }
        let Ok(v) = member.devices() else { return };
        // A folder's keyring is read with the list: the key may have moved on (a computer was
        // removed on another one), and with it what is no longer taken.
        if engine.keys.epochs.len() != member.keys().epochs.len() || engine.floor_epoch != member.floor() {
            keys_to(engine, member);
            let _ = self.vault.set(&member.to_json().1.to_string());
        }
        let me = member.device().to_string();
        let live: Vec<&Value> = v.get("devices").and_then(Value::as_array).into_iter().flatten().filter(|d| d["removed"].is_null()).collect();
        let ids: HashSet<String> = live.iter().filter_map(|d| d["id"].as_str().map(String::from)).collect();
        if let Some(known) = &inner.known {
            let new: Vec<Value> = live.iter().filter(|d| d["id"].as_str().is_some_and(|id| id != me && !known.contains(id))).map(|d| json!({ "id": d["id"], "name": d["name"], "via": d["via"], "joined": d["joined"] })).collect();
            for d in &new {
                self.say_log("device", "", d["name"].as_str().unwrap_or(""), d["via"].as_str().unwrap_or(""));
            }
            if !new.is_empty() {
                let mut status = self.status.lock().unwrap();
                status.joined.retain(|j| ids.contains(j["id"].as_str().unwrap_or("")));
                status.joined.extend(new);
            }
        }
        // The first look takes the group as it is: nobody is news to a computer that just came.
        inner.known = Some(ids);
        // Marked a member in the keyring, once (a computer that came in before marks, or whose
        // mark did not reach the server as it came in): a new generation goes only to marked ones.
        if let Err(e) = member.mark() {
            log::warn!("sync: this computer could not mark itself a member of the group: {e}");
        }
        inner.seen_members = v.get("members").and_then(Value::as_u64);
        inner.shed_due = true;
        if rotate || v.get("rotate").and_then(Value::as_bool) == Some(true) {
            match member.rotate() {
                Ok(()) => {
                    keys_to(engine, member);
                    let _ = self.vault.set(&member.to_json().1.to_string());
                    // In a folder, what is there is sealed again with it, as after a removal.
                    if member.is_folder() {
                        if let Err(f) = engine.reseal() {
                            log::warn!("sync: the folder could not be sealed again with the new key: {f:?}");
                        }
                    }
                    self.say_log("rotated", "", "", "");
                }
                Err(e) => log::warn!("sync: the group's key could not be moved on after a removal from the web: {e}"),
            }
        }
        self.save(inner);
    }

    /// The user has seen that computer `id` came in.
    /// Gives the group this PC's mark (mark.rs), and, as it comes in (`look`), the computer of
    /// the group that has the same one and is not this one: the same PC, installed anew (§5.7).
    fn mark_and_match(&self, member: &mut Who, look: bool) -> Option<Value> {
        let machine = self.machine.lock().unwrap().clone()?;
        if let Err(e) = member.set_mark(&machine) {
            log::warn!("sync: this computer's mark was not given to the group: {e}");
        }
        if !look {
            return None;
        }
        let mine = member.keys().machine_mark(&machine);
        let list = member.devices().ok()?;
        let me = member.device().to_string();
        list["devices"].as_array()?.iter().find(|d| d["mark"].as_str() == Some(mine.as_str()) && d["id"].as_str() != Some(me.as_str()) && d["removed"].is_null()).map(|d| json!({ "id": d["id"], "name": d["name"] }))
    }

    /// Gives the group this computer's mark now (a test that set `machine` after it came in).
    #[cfg(test)]
    pub fn leave_mark_for_test(&self) {
        let mut inner = self.inner.lock().unwrap();
        if let Some(m) = inner.member.as_mut() {
            let _ = self.mark_and_match(m, false);
        }
    }

    /// The user said whether this computer takes the place of the one it looks like: it does
    /// (`take`: its data is taken over, then it is removed, `forget`, `device_remove`), or it
    /// does not. Either way it is not offered again.
    pub fn replace(&self, take: bool) -> Result<(), String> {
        let Some(old) = self.status.lock().unwrap().replaces.take() else { return Ok(()) };
        if take {
            let id = old["id"].as_str().unwrap_or_default().to_string();
            self.forget(&id, true)?;
            self.device_remove(&id, false)?;
        }
        self.tell_status();
        Ok(())
    }

    pub fn joined_seen(&self, id: &str) {
        self.status.lock().unwrap().joined.retain(|j| j["id"].as_str() != Some(id));
    }

    /// The other computers whose own copies this one keeps: `[{ device, name, plugins: { id: keys } }]`.
    pub fn copies(&self) -> Vec<Value> {
        let inner = self.inner.lock().unwrap();
        inner.engine.iter().flat_map(|e| e.copies()).map(|(device, (name, plugins))| json!({ "device": device, "name": name, "plugins": plugins })).collect()
    }

    /// Lets go of a computer's own copies on every computer (it is gone for good), or, with
    /// `adopt`, has this computer take them over and that one removed: this is that computer,
    /// installed anew (docs/sync.md §5.7). What this computer holds is backed up first.
    pub fn forget(&self, device: &str, adopt: bool) -> Result<usize, String> {
        crate::backup::safety(&self.storage, &self.backup_dir, std::time::SystemTime::now());
        let done = self.with_member(|m, e| {
            let done = e.forget(device, adopt, now_ms()).map_err(|f| say(&f))?;
            if adopt {
                // Still in the group: removed, as the computer this one now is.
                let live = m.devices().map_err(|f| say(&f))?["devices"].as_array().is_some_and(|all| all.iter().any(|d| d["id"].as_str() == Some(device) && d["removed"].is_null()));
                if live {
                    m.remove(device, false)?;
                    self.moved_on(m, e)?;
                }
            }
            Ok(done)
        })?;
        for e in self.with_member(|_, e| Ok(e.take_events())).unwrap_or_default() {
            self.say_log(e.what, &e.plugin, &e.key, &e.by);
        }
        self.poke();
        Ok(done)
    }

    /// The key this computer proves it is of the group with on the LAN (docs/lan-drop.md §3.4);
    /// None while it does not sync.
    ///
    /// Asked on the async runtime's own threads (lan_drop's handlers), so it never waits for
    /// `inner`: a round holds it while it waits for the server on that same runtime (client.rs
    /// `wait`), and handlers waiting here could take every thread the round's call needs, and
    /// neither would move again. While `inner` is held, the key as last read is said: one that
    /// moved on meanwhile is said once it is let go.
    pub fn lan_key(&self) -> Option<[u8; 32]> {
        match self.inner.try_lock() {
            Ok(inner) => self.note_lan_key(&inner),
            Err(_) => *self.lan.lock().unwrap(),
        }
    }

    /// Reads the LAN key of `inner` and keeps it for `lan_key`.
    fn note_lan_key(&self, inner: &Inner) -> Option<[u8; 32]> {
        let key = inner.member.as_ref().and_then(|m| m.keys().latest()).map(|(_, k)| super::crypto::lan_key(k));
        *self.lan.lock().unwrap() = key;
        key
    }

    /// The keys this computer syncs, by plugin: what earlier versions can be asked of.
    pub fn keys(&self) -> Value {
        let inner = self.inner.lock().unwrap();
        json!(inner.engine.as_ref().map(Engine::synced_keys).unwrap_or_default())
    }

    /// The earlier versions the server keeps of a key, the latest first: `{ seq, at, by }`.
    pub fn versions(&self, plugin: &str, key: &str) -> Result<Vec<Value>, String> {
        self.with_member(|_, e| {
            let all = e.versions(plugin, key).map_err(|f| say(&f))?;
            Ok(all.into_iter().map(|v| json!({ "seq": v.seq, "at": v.at, "by": v.by })).collect())
        })
    }

    /// What a key held at one of them: the start of it as text (enough for Look to show 50
    /// items of a list), and how many items.
    pub fn version_look(&self, plugin: &str, key: &str, seq: u64) -> Result<Value, String> {
        self.with_member(|_, e| {
            let value = e.version_value(plugin, key, seq)?;
            let count = match &value {
                Value::Array(a) => Some(a.len()),
                Value::Object(o) => Some(o.len()),
                _ => None,
            };
            let text: String = match &value {
                Value::String(s) => s.clone(),
                Value::Null => String::new(),
                v => v.to_string(),
            };
            Ok(json!({ "text": text.chars().take(LOOK_CHARS).collect::<String>(), "count": count, "gone": value.is_null() }))
        })
    }

    /// Brings one of them back (engine.rs `restore`); what this computer holds is backed up first.
    pub fn restore(&self, plugin: &str, key: &str, seq: u64) -> Result<bool, String> {
        crate::backup::safety(&self.storage, &self.backup_dir, std::time::SystemTime::now());
        let done = self.with_member(|_, e| e.restore(plugin, key, seq, now_ms()))?;
        self.poke();
        Ok(done)
    }

    /// What a round would do now, with nothing done (docs/sync.md §7.12): per plugin, how many
    /// keys the server has that this computer lacks, how many differ, how many only this one
    /// holds, and how many are the same on both. Reads every block of the group.
    pub fn check(&self) -> Result<Vec<Value>, String> {
        // With an engine of its own, and the service's lock let go: reading a large group takes
        // a while, and the rounds go on meanwhile.
        let mut engine = self.side_engine()?;
        engine.preview().map_err(|f| say(&f))
    }

    /// An engine on the same group and choices as the service's, with an index of its own, for
    /// what reads every block (`check`, `collect_parts`) without holding `inner` meanwhile.
    fn side_engine(&self) -> Result<Engine, String> {
        let inner = self.inner.lock().unwrap();
        let member = inner.member.as_ref().ok_or("This computer does not sync.")?;
        let mut engine = Engine::new(self.storage.clone(), member.transport(), member.keys().clone(), member.device(), Index::default());
        engine.floor_epoch = member.floor();
        engine.parts_dir = Some(self.parts_dir());
        engine.spaces.agree = Some(member.agree().clone());
        engine.off = inner.off.clone();
        engine.off_cols = inner.off_cols.clone();
        engine.set_dashboard(self.board.get().cloned());
        Ok(engine)
    }

    /// Where this computer keeps the parts of large values it received or sent (engine/parts.rs).
    fn parts_dir(&self) -> PathBuf {
        self.data_root.join("state").join("sync-parts")
    }

    /// Sends this computer's newest data backup to the sync place when it is not there yet
    /// (engine/snapshots.rs), and lets go of its own past 7 days, 4 weeks and 6 months. Once a
    /// day, by an engine of its own: the rounds go on meanwhile.
    fn snapshot_up(&self) {
        if !crate::backup::backs_up_data(&self.data_root) {
            return;
        }
        let Some((stamp, mut data)) = crate::backup::newest_whole(&self.backup_dir, &self.data_root) else { return };
        let Ok(mut engine) = self.side_engine() else { return };
        // Sealed with Everything's key: what is in another space stays out of it (§16.7).
        if engine.refresh_spaces().is_err() {
            return;
        }
        engine.everything_only(&mut data);
        match engine.put_snapshot(&stamp, &data, now_ms()).and_then(|sent| Ok((sent, engine.prune_snapshots()?))) {
            Ok((sent, gone)) => {
                if sent {
                    self.say_log("snapshot", "", &stamp, "");
                }
                if gone > 0 {
                    log::info!("sync: {gone} older snapshot(s) of this computer let go of at the sync place");
                }
            }
            Err(f) => log::warn!("sync: this computer's data backup was not sent to the sync place: {}", say(&f)),
        }
    }

    /// The snapshots at the sync place, of every computer of the group, the newest first.
    pub fn snapshots(&self) -> Result<Value, String> {
        let mut engine = self.side_engine()?;
        let me = engine_device(&engine);
        let list = engine.snapshots().map_err(|f| say(&f))?;
        Ok(json!(list.into_iter().map(|s| json!({ "name": s.name, "stamp": s.stamp, "at": s.at, "by": s.by_name, "own": s.by == me, "size": s.size })).collect::<Vec<_>>()))
    }

    /// What snapshot `name` at the sync place holds, by plugin, to restore (backup.rs `restore_from`).
    pub fn snapshot_data(&self, name: &str) -> Result<serde_json::Map<String, Value>, String> {
        self.side_engine()?.snapshot_data(name, now_ms())
    }

    /// Writes over the parts of large values no block lists any more (engine/parts.rs), and
    /// lets go of those this computer kept and has not used for a while.
    fn collect_parts(&self) {
        let Ok(mut engine) = self.side_engine() else { return };
        engine.prune_parts();
        match engine.collect_parts(now_ms(), &mut self.doomed_parts.lock().unwrap()) {
            Ok(0) => {}
            Ok(n) => log::info!("sync: {n} part(s) of large values no block lists were written over"),
            Err(f) => log::warn!("sync: the parts of large values were not looked at: {}", say(&f)),
        }
    }

    /// The changes held back because they would take much out (engine.rs `Held`).
    pub fn held(&self) -> Vec<Value> {
        let inner = self.inner.lock().unwrap();
        inner.engine.iter().flat_map(|e| e.held.iter()).map(|h| json!({ "name": h.name, "plugin": h.plugin, "key": h.key, "by": h.by, "have": h.have, "lose": h.lose })).collect()
    }

    /// The user's answer to a held change: let it through, or keep this computer's and send it.
    pub fn held_decide(&self, name: &str, keep_mine: bool) -> Result<(), String> {
        self.with_member(|_, e| {
            if keep_mine {
                e.keep_mine(name, now_ms()).map_err(|f| say(&f))
            } else {
                // The data as it is before the change is let through (backup.rs).
                crate::backup::safety(&self.storage, &self.backup_dir, std::time::SystemTime::now());
                e.allow(name);
                Ok(())
            }
        })?;
        self.poke();
        Ok(())
    }

    /// One round now: what the thread does every few seconds. Returns whether anything moved.
    pub fn round(&self) -> bool {
        let marks: Vec<(String, Vec<String>)> = std::mem::take(&mut *self.marks.lock().unwrap());
        let mut inner = self.inner.lock().unwrap();
        let inner = &mut *inner;
        let (Some(member), Some(engine)) = (&mut inner.member, &mut inner.engine) else { return false };
        for (plugin, keys) in &marks {
            engine.note_saved(plugin, keys);
        }
        if inner.paused {
            return false;
        }
        engine.thrifty = self.pace.lock().unwrap().thrifty();
        let now = now_ms();
        if inner.last_ok != 0 && now.saturating_sub(inner.last_ok) > STALE_MS {
            // Away too long (`STALE_MS`): what it holds is backed up before it catches up.
            crate::backup::safety(&self.storage, &self.backup_dir, std::time::SystemTime::now());
            inner.last_ok = now;
            self.say_log("stale", "", "", "");
        }
        let mut done = engine.round(Duration::ZERO, now);
        // A block sealed with a generation of the key this computer lacks: the keyring has it
        // (another computer was removed, and the key moved on).
        if matches!(&done, Ok(r) if r.need_keys) {
            match member.refresh_keys() {
                Ok(true) => {
                    keys_to(engine, member);
                    let _ = self.vault.set(&member.to_json().1.to_string());
                    done = engine.round(Duration::ZERO, now_ms());
                }
                Ok(false) => {}
                Err(f) => done = Err(f),
            }
        }
        *self.later.lock().unwrap() = done.as_ref().ok().and_then(|r| r.later).map(Duration::from_millis);
        let held = engine.held.len();
        let outside = std::mem::take(&mut engine.spaces.outside_due).then(|| spaces::count_outside(engine, &inner.kept_outside));
        let board_held = engine.held_board.as_ref().map(|h| h.by.clone());
        let board_replaced = replaced_json(engine);
        for e in engine.take_events() {
            self.say_log(e.what, &e.plugin, &e.key, &e.by);
        }
        if let Ok(r) = &done {
            for name in &r.rejected {
                self.say_log("rejected", "", name, "");
            }
            for (plugin, key) in &r.differed {
                self.say_log("differed", plugin, key, "");
            }
        }
        let mut looked = false;
        let mut status = self.status.lock().unwrap();
        status.held = held;
        if let Some(n) = outside {
            status.outside = n;
        }
        status.board_held = board_held;
        status.board_replaced = board_replaced;
        status.clock = member.clock_offset();
        let was = status.state.clone();
        status.reason = None;
        let moved = match done {
            Ok(r) => {
                status.state = if held > 0 { "held" } else { "ok" }.into();
                status.error = (!r.rejected.is_empty()).then(|| format!("{} block(s) from the server did not open and were left alone.", r.rejected.len()));
                if !r.failed.is_empty() {
                    status.state = "error".into();
                    status.reason = Some("failed");
                    status.error = Some(format!("{} change(s) from another computer could not be saved here (a full store, or a data folder that takes no writes). They are tried again.", r.failed.len()));
                } else if r.need_keys {
                    // Still, after the keyring was read again: no computer wrapped the newest
                    // generation of the key for this one (it came in while the key moved on).
                    status.state = "error".into();
                    status.reason = Some("keys");
                    status.error = Some("This computer lacks the group's newest key, so it cannot read what the others write now. Leave and join again with a new invite, your account or the recovery key.".into());
                }
                if !r.differed.is_empty() {
                    status.differed += r.differed.len() as u64;
                }
                status.last = now_ms();
                inner.last_ok = status.last;
                status.last_ok = status.last;
                status.pushed += r.pushed as u64;
                status.pulled += r.pulled as u64;
                looked = true;
                r.pushed + r.pulled > 0
            }
            // A removal mark in the folder that is no member's word once the keyring was read
            // (one a computer removed before could tag): passed over, and said once.
            Err(Failure::Removed) if inner.member.as_mut().is_some_and(|m| !m.still_removed()) => {
                // The keyring was read for it: the keys it gave are the engine's from now on.
                if let Inner { member: Some(member), engine: Some(engine), .. } = &mut *inner {
                    keys_to(engine, member);
                    let _ = self.vault.set(&member.to_json().1.to_string());
                }
                status.state = "error".into();
                status.error = Some("The sync folder holds a removal mark for this computer that no computer of the group made. It was passed over.".into());
                false
            }
            Err(Failure::Removed) => {
                // Removed by another computer: this one stops and forgets its keys. Its data
                // stays, unless it was asked to erase what it synced (§5.3).
                let erase = inner.member.as_ref().is_some_and(Who::erase_asked);
                let said = if erase {
                    "This computer was removed from the group by another computer, which asked it to erase what it synced: that data, its data backups and what it kept of the others' are gone from it. It no longer syncs."
                } else {
                    "This computer was removed from the group by another computer. Its data stays here; it no longer syncs."
                };
                *status = Status { state: "removed".into(), reason: Some("removed"), error: Some(said.into()), ..Status::default() };
                drop(status);
                if erase {
                    let gone = inner.engine.as_ref().map_or(0, Engine::erase_synced);
                    let backups = crate::backup::drop_mine(&self.backup_dir, &self.data_root).unwrap_or(0);
                    let _ = std::fs::remove_dir_all(self.parts_dir());
                    self.say_log("erased", "", &format!("{gone} keys, {backups} data backups"), "");
                }
                self.say_log("removed", "", "", "");
                inner.member = None;
                inner.engine = None;
                self.note_lan_key(inner);
                self.vault.clear();
                self.save(inner);
                self.describe(inner);
                self.tell_status();
                return false;
            }
            Err(f) => {
                status.state = if matches!(f, Failure::Offline(_)) { "offline" } else { "error" }.into();
                // The server's answer when the group is past its quota (`QUOTA`, client.rs).
                status.reason = matches!(&f, Failure::Full(_)).then_some("quota");
                status.error = Some(say(&f));
                false
            }
        };
        // Going offline and coming back are said once each, not every round.
        let now = status.state.clone();
        let (error, offline) = (status.error.clone().unwrap_or_default(), now == "offline" || now == "error");
        drop(status);
        if offline && was != now {
            self.say_log(if now == "offline" { "offline" } else { "error" }, "", &error, "");
        } else if !offline && (was == "offline" || was == "error") {
            self.say_log("online", "", "", "");
        }
        if looked {
            self.look(inner);
            if inner.shed_due {
                self.shed(inner);
            }
        }
        if inner.engine.as_ref().map(|e| e.index.to_json()) != inner.saved_index || inner.last_ok.saturating_sub(inner.saved_last) > LAST_EVERY_MS {
            self.save(inner);
        }
        self.tell_status();
        moved
    }

    /// Forgets the values that lost to a later one more than `LOST_KEPT_MS` ago (docs/sync.md
    /// §7.4). Once a run, on a computer that syncs: it reads every plugin's folder.
    fn sweep_lost(&self) {
        if self.inner.lock().unwrap().member.is_none() {
            return;
        }
        let before = now_ms().saturating_sub(LOST_KEPT_MS);
        for plugin in self.storage.plugins() {
            for (key, _) in self.storage.lost_list(&plugin) {
                self.storage.lost_put(&plugin, &key, None, Some(before));
            }
        }
    }

    /// The thread: a round when the store saved something, when the server says another
    /// computer wrote (`watch`), and every few seconds all the same.
    pub fn run(self: &Arc<Self>) {
        self.watch();
        let me = self.clone();
        let sweeper = self.clone();
        let _ = std::thread::Builder::new().name("glyx-sync-sweep".into()).spawn(move || {
            // Not at the start, where the disk is busy with everything else; then once a day.
            std::thread::sleep(Duration::from_secs(90));
            loop {
                sweeper.sweep_lost();
                sweeper.snapshot_up();
                sweeper.collect_parts();
                std::thread::sleep(Duration::from_secs(86_400));
            }
        });
        let mut away = 0u32;
        let _ = std::thread::Builder::new().name("glyx-sync".into()).spawn(move || loop {
            let offline = me.status.lock().unwrap().state == "offline";
            away = if offline { away.saturating_add(1) } else { 0 };
            let pace = Pace::now();
            *me.pace.lock().unwrap() = pace;
            let folder = me.inner.try_lock().map(|i| i.member.as_ref().is_some_and(Who::is_folder)).unwrap_or(false);
            let every = match (offline, away <= AWAY_TRIES, pace.calm()) {
                (false, _, true) if folder => CALM_FOLDER,
                (false, _, true) => CALM_SERVER,
                (false, _, false) => EVERY,
                (true, true, _) => EVERY_AWAY,
                (true, false, _) => EVERY_OFFLINE,
            };
            // A large value being typed is due before that.
            let every = me.later.lock().unwrap().map_or(every, |l| every.min(l + Duration::from_millis(100)));
            {
                let poked = me.poke.lock().unwrap();
                let (mut poked, _) = me.wake.wait_timeout_while(poked, every, |p| !*p).unwrap();
                *poked = false;
            }
            // A save is followed by others (a page writes several keys): they go together.
            std::thread::sleep(Duration::from_millis(250));
            me.round();
        });
    }

    /// Waits at the server for the group's next change, and wakes the thread when one comes:
    /// what another computer wrote is here within a second or so, where asking every few
    /// seconds would make it wait for the next turn. It holds no lock while it waits, and
    /// changes nothing itself.
    fn watch(self: &Arc<Self>) {
        let me = self.clone();
        // The place it last woke the thread for: still there after the round (a block whose key
        // this computer lacks yet), it leaves the matter to the thread's own turns for a while.
        let mut woke_at = None;
        let mut calm = false;
        let _ = std::thread::Builder::new().name("glyx-sync-watch".into()).spawn(move || loop {
            let line = {
                let inner = me.inner.lock().unwrap();
                match (&inner.member, &inner.engine, inner.paused) {
                    (Some(m), Some(e), false) => Some((m.transport(), e.index.cursor)),
                    _ => None,
                }
            };
            let Some((transport, cursor)) = line else {
                // Off or paused: looked at again soon, so the first change after a resume
                // does not wait for the thread's own turn.
                std::thread::sleep(Duration::from_secs(1));
                continue;
            };
            // Nobody looks, or the battery is spared: the thread's calm turns take what came.
            // The window seen again, what came meanwhile is taken at once.
            if me.pace.lock().unwrap().calm() {
                calm = true;
                std::thread::sleep(Duration::from_secs(1));
                let seen = crate::window::seen_now() != Some(false);
                if seen && !me.pace.lock().unwrap().saver {
                    me.pace.lock().unwrap().hidden = false;
                    calm = false;
                    me.poke();
                }
                continue;
            }
            if std::mem::take(&mut calm) {
                me.poke();
            }
            if woke_at == Some(cursor) {
                woke_at = None;
                std::thread::sleep(EVERY_OFFLINE);
                continue;
            }
            let news = transport.news();
            match transport.changes(cursor, WAIT) {
                Ok((changes, _)) if changes.iter().any(|c| c.seq > cursor) => {
                    woke_at = Some(cursor);
                    me.poke();
                    // The thread takes them in and moves the cursor on before the next wait.
                    std::thread::sleep(Duration::from_millis(1500));
                }
                // A computer came in or went, or the key is to move on: the thread looks.
                Ok(_) if transport.news() != news && news.0.is_some() => {
                    me.poke();
                    std::thread::sleep(Duration::from_millis(1500));
                }
                Ok(_) => {}
                // Removed, offline, refused: the thread's own rounds find out and say so.
                Err(_) => std::thread::sleep(EVERY_AWAY),
            }
        });
    }

    /// At Quit, a shutdown or before an update: what is marked is sent, within `within`. A
    /// server that does not answer in that time is left to the next start: the round goes on
    /// behind, and the app does not wait for it.
    pub fn flush(self: &Arc<Self>, within: Duration) {
        let has = !self.marks.lock().unwrap().is_empty() || self.inner.try_lock().map(|i| i.engine.as_ref().is_some_and(Engine::has_marks)).unwrap_or(false);
        if !has {
            return;
        }
        let (done, wait) = std::sync::mpsc::channel();
        let me = self.clone();
        let started = std::thread::Builder::new().name("glyx-sync-flush".into()).spawn(move || {
            if let Some(e) = me.inner.lock().unwrap().engine.as_mut() {
                e.rush = true;
            }
            me.round();
            let _ = done.send(());
        });
        if started.is_ok() {
            let _ = wait.recv_timeout(within);
        }
    }
}

/// The account's second step at sign-in and its email, for Settings (service/account.rs).
mod account;
mod spaces;
pub use spaces::Spread;

#[cfg(test)]
mod tests;

/// The parts of the dashboard another computer's change replaced, for the status:
/// `{ key, page, how, by }` (engine/board.rs ReplacedPart).
fn replaced_json(e: &Engine) -> Vec<Value> {
    e.index.board_replaced.iter().map(|r| json!({ "key": r.key, "page": r.page, "how": r.how, "by": r.by })).collect()
}
