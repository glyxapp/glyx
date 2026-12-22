//! Per-plugin key-value storage (DESIGN.md §2.1 "Store") and the declared state kept in it
//! (docs/widget-data.md §4.4, §8.2): every write of a state is applied here under the store's
//! lock, so two frames never interleave between reading and writing.
//!
//! A plugin keeps three things (docs/widget-data.md §8.1): its data folder `data\<plugin>\` with
//! what the user made, the marks of where its widgets were and keys from before states were
//! declared, one file per key or shared by small keys (disk.rs; 16 MB in all, a declared
//! state's value 1 MB; a data file of the old layout, `data\<plugin>.json`, becomes a folder at
//! its first save); `data\cache\<plugin>.json` with what can be rebuilt, `host.cache` and
//! `kind: "cache"` states (4 MB, the oldest goes when full); and `data\trash\<plugin>.json` with
//! the own data of its widgets removed in the last 7 days. Writes change the copy in memory at
//! once; what the user made is saved at once, anything else a moment later (§5.3.8).
//!
//! While the data folder is read-only (locations.rs: it is moving, or the folder the user chose
//! is missing; §5.4) a write of what the user made or of a state is refused (READ_ONLY) and
//! changes nothing; a cache still changes in memory, and is saved once the folder takes writes
//! again, or never.
//!
//! `decl` is what a plugin declares of its states, `write` applies a write to one, `merge`
//! brings one in from a bundle or a backup snapshot, and `outside` takes in what a sync client
//! changed in the data folder behind the store.

mod decl;
mod disk;
mod merge;
mod outside;
mod order;
mod pack;
mod remote;
#[cfg(test)]
mod tests;
mod write;

pub use decl::*;
pub use merge::*;
pub use pack::How;
#[cfg(test)]
pub use remote::lost_key;
pub use remote::Take;
pub use write::*;

use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::{json, Map, Value};

use crate::error::{CallError, Code, CallResult, OrInternal};

/// All a plugin keeps in its data folder (`data\<plugin>\`, one file per key, disk.rs).
const QUOTA_BYTES: usize = 16 * 1024 * 1024;
/// One declared state's value; an undeclared key may still take the whole quota, as before.
const VALUE_BYTES: usize = 1024 * 1024;
/// The quota and a value's limit as errors say them.
const QUOTA_TEXT: &str = "plugin storage is limited to 16 MB";
/// A table's value (docs/data-tables.md §5): its rows, within the plugin's quota.
const TABLE_BYTES: usize = 8 * 1024 * 1024;
/// The most a declared state's value may hold.
fn value_bytes(decl: &Decl) -> usize {
    if decl.is_table() { TABLE_BYTES } else { VALUE_BYTES }
}
fn value_text(decl: &Decl) -> String {
    format!("state \"{}\" is limited to {} MB", decl.name, value_bytes(decl) >> 20)
}
/// Why a write of a state a newer version of the plugin stored is refused (READ_ONLY, §9.5): the
/// card's error line says it as it is.
pub const NEWER_PLUGIN: &str = "This data was made by a newer version of the plugin.";
/// Why a write of a plugin's data a newer Glyx wrote (`@meta.format` above FORMAT) is refused
/// (READ_ONLY): this Glyx only reads it, so it never damages what it does not understand.
pub const NEWER_FORMAT: &str = "This data was saved by a newer version of Glyx, so this version only reads it. Update Glyx, or put back the copy from before the upgrade (Settings › Data & backups).";
/// How often a file that could not be read is tried again when it is used.
const RETRY: Duration = if cfg!(test) { Duration::ZERO } else { Duration::from_secs(5) };
/// A plugin's cache file; when a write takes it past this, the oldest entries go until it is
/// under `CACHE_KEEP` (docs/widget-data.md §5.3.7). One entry is at most `CACHE_ITEM_BYTES`.
const CACHE_BYTES: usize = 4 * 1024 * 1024;
const CACHE_KEEP: usize = 3 * 1024 * 1024;
const CACHE_ITEM_BYTES: usize = 512 * 1024;
/// A plugin's trash: removed widgets stay this long, the oldest going first past `TRASH_BYTES`,
/// except those holding what the user made: the trash is its only copy, so it stays its 7 days
/// whatever its size (a plugin's data is held to `QUOTA_BYTES` in the first place).
const TRASH_BYTES: usize = 1024 * 1024;
pub const TRASH_MS: u64 = 7 * 86_400_000;
/// A batched write reaches the disk once no other came for `QUIET`, and never later than
/// `LATEST` after the first one; a save that failed is tried again `LATEST` later.
const QUIET: Duration = Duration::from_millis(300);
const LATEST: Duration = Duration::from_secs(2);
/// Revisions, versions and declarations of the plugin's states (docs/widget-data.md §8.1).
const META: &str = "@meta";
const FORMAT: u64 = 2;
/// The format of a plugin's folder that may hold files in another form than one line of JSON
/// (pack.rs: readable, compact, sealed), which its `_meta.json` says from the first save with
/// such a state declared: a Glyx from before those forms would take a compressed or sealed file
/// for a damaged one and set it aside, and reads the folder only instead (`NEWER_FORMAT`).
const PACKED: u64 = 3;
/// The newest format this Glyx reads and writes.
const READS: u64 = PACKED;
/// In `state\`: that this data folder was looked at for files an older Glyx wrote, and the copy
/// of them made then (`keep_old_data`, docs/widget-data.md §9.5).
const OLD_DATA_MARK: &str = "data-bak.json";
/// The copy's folder in the data folder: `data.bak-<stamp>`.
pub const OLD_DATA_PREFIX: &str = "data.bak-";

/// Which of a plugin's files.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum Doc {
    Data,
    Cache,
    Trash,
}

impl Doc {
    /// Its folder in the data folder. The cache and the trash are in `data\`, not beside it: a
    /// data folder may be one the user shares (Settings › Folders), where `cache\` or `trash\`
    /// could be someone else's, and moving it copies and deletes what DATA_ITEMS names.
    fn dir(self) -> PathBuf {
        match self {
            Doc::Data => PathBuf::from("data"),
            Doc::Cache => Path::new("data").join("cache"),
            Doc::Trash => Path::new("data").join("trash"),
        }
    }
}

/// One file as it is in memory, and since when it differs from the disk.
#[derive(Default)]
struct File {
    map: Map<String, Value>,
    dirty: Option<Dirty>,
    /// A data file: the keys changed since it was last saved (`None` in it for `@meta`), so a
    /// save writes theirs only; `None` when that is not known, and a save compares every key
    /// with what it last read or wrote (disk.rs).
    changed: Option<HashSet<Option<String>>>,
    /// A data file in its folder (disk.rs): what is on disk, and which keys were read. None for
    /// the one file of the old layout, read whole, and for a cache or a trash.
    layout: Option<disk::Layout>,
    /// When it was last used, so a file nothing used for a while leaves memory (`unload_idle`).
    used: Option<Instant>,
    /// Its encoded size by key, so a write measures only what it changed (docs/widget-data.md
    /// §8.2). Kept from one `edit` or `cache_set` to the next; any other change measures again.
    sizes: Option<Sizes>,
    /// The file is there but could not be read (a single file: the old layout, a cache, a trash;
    /// a folder says it in its layout): why. Never saved over until it reads (`Storage::reread`).
    unreadable: Option<String>,
    /// When it was last tried, so a file that cannot be read is not tried at every use.
    tried: Option<Instant>,
    /// A single file (a cache, a trash): what it was on disk when it was read or written, so one
    /// a sync client changed since is read again (`Storage::refresh_single`). None: not known.
    seen: Option<disk::Stamp>,
}

/// About the encoded size of a file: each key's entry, and their sum.
#[derive(Default)]
struct Sizes {
    total: usize,
    keys: HashMap<String, usize>,
}

impl File {
    /// Its size by key, with what of it was never read counted as it is on disk.
    fn measure(&self) -> Sizes {
        let mut s = Sizes::of(&self.map);
        s.total += self.layout.as_ref().map_or(0, disk::Layout::unread_bytes);
        s
    }

    /// Reads the keys of `keys` that were not read yet (a data file in its folder). True when it
    /// found a key in two places (a save cut off), which a save must then clear.
    fn ensure(&mut self, keys: &[String]) -> bool {
        let Some(l) = self.layout.as_mut() else { return false };
        if l.is_all() {
            return false;
        }
        let before = self.map.len();
        let stale = l.ensure(&mut self.map, keys.iter().filter_map(|k| disk::group_of(k)));
        self.note_read(before, stale)
    }

    /// Reads every key (what scans the whole file: Settings, the sweeps, a backup).
    fn ensure_all(&mut self) -> bool {
        let Some(l) = self.layout.as_mut() else { return false };
        if l.is_all() {
            return false;
        }
        let before = self.map.len();
        let stale = l.ensure_all(&mut self.map);
        self.note_read(before, stale)
    }

    fn note_read(&mut self, before: usize, stale: Vec<String>) -> bool {
        if self.map.len() != before || !stale.is_empty() {
            self.sizes = None;
        }
        if let Some(c) = self.changed.as_mut() {
            c.extend(stale.iter().cloned().map(Some));
        }
        !stale.is_empty()
    }

    /// Why what it holds of `keys` is not known now (a file holding them could not be read);
    /// None when it is.
    fn unreadable_for(&self, keys: &[String]) -> Option<String> {
        if let Some(why) = &self.unreadable {
            return Some(why.clone());
        }
        self.layout.as_ref().and_then(|l| l.unreadable(keys.iter().map(String::as_str)))
    }

    /// Why nothing of it is known now (the file, or its folder's list or `_meta.json`, could not
    /// be read): not even its epoch, so none is made up for a page to see.
    fn blocked(&self) -> Option<String> {
        self.unreadable.clone().or_else(|| self.layout.as_ref().and_then(|l| l.blocked().map(str::to_string)))
    }

    /// Notes that the entries `keys` changed, for the next save.
    fn touch(&mut self, keys: &[String]) {
        if let Some(c) = self.changed.as_mut() {
            c.extend(keys.iter().map(|k| disk::group_of(k).map(str::to_string)));
        }
    }
}

impl Sizes {
    fn of(m: &Map<String, Value>) -> Self {
        let keys: HashMap<String, usize> = m.iter().map(|(k, v)| (k.clone(), entry_bytes(k, Some(v)))).collect();
        Sizes { total: 2 + keys.values().sum::<usize>(), keys }
    }

    fn sum(&self, keys: &[String]) -> usize {
        keys.iter().map(|k| self.keys.get(k).copied().unwrap_or(0)).sum()
    }

    /// Takes the new sizes of `keys`, as `m` has them now.
    fn update(&mut self, m: &Map<String, Value>, keys: &[String]) {
        for k in keys {
            let n = entry_bytes(k, m.get(k));
            let old = if n == 0 { self.keys.remove(k) } else { self.keys.insert(k.clone(), n) };
            self.total = (self.total + n).saturating_sub(old.unwrap_or(0));
        }
    }
}

/// The encoded size of one entry of a file, 0 when there is none.
fn entry_bytes(k: &str, v: Option<&Value>) -> usize {
    v.map_or(0, |v| k.len() + 4 + bytes(Some(v)))
}

#[derive(Debug, Clone, Copy)]
struct Dirty {
    first: Instant,
    last: Instant,
}

impl Dirty {
    fn due(&self) -> Instant {
        (self.last + QUIET).min(self.first + LATEST)
    }
}

/// One plugin's files in memory (its data, cache and trash), under a lock of its own.
#[derive(Default)]
struct Files {
    open: HashMap<(Doc, String), File>,
    /// What its data held when it left memory (`unload_idle`), while it is out: its pages may
    /// still show it, and are told what another computer changed of it since (outside.rs).
    left: Option<outside::Left>,
}

/// A plugin's lock: the plugins' writes go on side by side, each plugin's one after another.
type Slot = Arc<Mutex<Files>>;

/// Files nothing used for this long leave memory once saved; the next use reads them again.
const IDLE: Duration = Duration::from_secs(10 * 60);

pub struct Storage {
    /// The data folder, which holds `data\` (see `Doc::dir`).
    root: PathBuf,
    /// Each plugin's files, by plugin id. A slot, once made, stays for the session (one plugin
    /// is never in two), and nothing takes this lock while it holds a plugin's: `freeze` takes
    /// it first, then every plugin's.
    slots: Mutex<HashMap<String, Slot>>,
    /// The last error saving a batched write, so the log says it once rather than every 2 s.
    failed: Mutex<Option<String>>,
    /// The plugins whose data file a later Glyx wrote (`@meta.format` above FORMAT), as read.
    newer: Mutex<BTreeSet<String>>,
    /// Wakes the thread that saves batched writes (`start`): true when a write came since it
    /// last looked.
    pending: Mutex<bool>,
    wake: Condvar,
    /// What each Widget lab instance (bridge.rs lab_open) wrote, by instance id: kept in memory
    /// over the plugin's store, so a preview shows the user's data but never changes it. A key
    /// it deleted is a null here.
    lab: Mutex<HashMap<String, Map<String, Value>>>,
    /// The states each installed plugin declares (AppState::reload), for what reads every
    /// plugin's data without its manifest at hand: backups and bundles (backup.rs).
    decls: Mutex<HashMap<String, Vec<Decl>>>,
    /// Whether `keep_old_data` looked already, this session.
    old_data: AtomicBool,
    /// What changed in the data folder behind the store, and who is told (outside.rs).
    outside: outside::Outside,
    /// Who is told of each save of a plugin's data (remote.rs `on_saved`): the sync service.
    saved: std::sync::OnceLock<remote::Saved>,
}

/// A widget removed in the last 7 days, as its plugin's trash keeps it.
#[derive(Debug, Clone, PartialEq)]
pub struct Trashed {
    pub plugin: String,
    pub id: String,
    /// When it was removed (ms).
    pub at: u64,
    /// Its object in glyx.yml, and the page it was on, to put it back.
    pub widget: Value,
    pub page: u64,
    /// The size of what it had stored.
    pub size: usize,
}

/// What Settings › Data & backups clears of one plugin (docs/widget-data.md §8.7). Each returns
/// the keys it removed, with the revision each declared one now has.
pub enum Clean<'a> {
    /// The cache file: `host.cache` and `kind: "cache"` states.
    Cache,
    /// The marks and places every widget shares: states of `kind: "state"`, `scope: "plugin"`.
    Marks(&'a [Decl]),
    /// One widget's own state and cache; its own user data stays.
    Widget(&'a str, &'a [Decl]),
    /// One key of the data file, user data included.
    Key(&'a str, &'a [Decl]),
    /// What an import left waiting for one key (`@import/<key>`, §9.4); the key itself stays.
    Held(&'a str),
}

/// Which keys of a file `clean` removes.
type Pick<'a> = Box<dyn Fn(&str) -> bool + 'a>;

/// A key of a plugin's store, or of a Widget lab instance's overlay of it (`lab`).
#[derive(Debug, Clone, Copy)]
pub struct StateKey<'a> {
    pub plugin: &'a str,
    pub lab: Option<&'a str>,
    pub key: &'a str,
}

impl Storage {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            slots: Mutex::default(),
            failed: Mutex::default(),
            newer: Mutex::default(),
            pending: Mutex::new(false),
            wake: Condvar::new(),
            lab: Mutex::new(HashMap::new()),
            decls: Mutex::default(),
            old_data: AtomicBool::new(false),
            outside: outside::Outside::default(),
            saved: std::sync::OnceLock::new(),
        }
    }

    /// The lock of `plugin`'s files. Never called while holding a plugin's lock.
    fn slot(&self, plugin: &str) -> Slot {
        self.slots.lock().unwrap().entry(plugin.to_string()).or_default().clone()
    }

    /// Every plugin's lock made so far, by plugin id.
    fn all_slots(&self) -> Vec<(String, Slot)> {
        let mut all: Vec<(String, Slot)> = self.slots.lock().unwrap().iter().map(|(p, s)| (p.clone(), s.clone())).collect();
        all.sort_by(|a, b| a.0.cmp(&b.0));
        all
    }

    /// Why the data folder takes no writes now (docs/widget-data.md §5.4); None when it does.
    pub fn read_only(&self) -> Option<String> {
        crate::locations::read_only(&self.root.join(Doc::Data.dir()))
    }

    /// READ_ONLY, with why, while the data folder takes no writes.
    fn writable(&self) -> CallResult<()> {
        self.read_only().map_or(Ok(()), |why| Err(CallError::new(Code::ReadOnly, why)))
    }

    /// Saves every batched write, then makes the data folder read-only (`why`) under the same
    /// lock, so no write comes in between: before its files are copied to another folder. Not
    /// read-only when the save fails; the move should not go on then.
    pub fn freeze(&self, why: &str) -> CallResult<()> {
        let slots = self.slots.lock().unwrap();
        let mut all: Vec<(&String, &Slot)> = slots.iter().collect();
        all.sort_by(|a, b| a.0.cmp(b.0));
        let mut held: Vec<std::sync::MutexGuard<Files>> = all.iter().map(|(_, s)| s.lock().unwrap()).collect();
        let mut first = Ok(());
        for files in held.iter_mut() {
            let r = self.save_files(files, None);
            if first.is_ok() {
                first = r;
            }
        }
        first?;
        crate::locations::set_read_only(&self.root, Some(why.to_string()));
        Ok(())
    }

    /// Makes the data folder read-only (`why`) or writable again (None). What changed in memory
    /// meanwhile, caches, is saved then.
    pub fn set_read_only(&self, why: Option<String>) {
        crate::locations::set_read_only(&self.root, why);
        self.poke();
    }

    /// The plugins whose data a later Glyx wrote (a newer `@meta.format`), of those read so far.
    pub fn newer_format(&self) -> Vec<String> {
        self.newer.lock().unwrap().iter().cloned().collect()
    }

    /// The data folder (it holds `data\` and `state\`).
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Takes the states of the installed plugins, by plugin id.
    pub fn declare(&self, decls: HashMap<String, Vec<Decl>>) {
        *self.decls.lock().unwrap() = decls;
    }

    /// The states of `plugin`: its manifest's while it is installed, else those its data file
    /// kept (`@meta.decl`).
    fn decls_of(&self, plugin: &str, data: &Map<String, Value>) -> Vec<Decl> {
        if let Some(d) = self.decls.lock().unwrap().get(plugin) {
            return d.clone();
        }
        crate::plugins::decls_from_raw(plugin, data.get(META).and_then(|m| m.get("decl")).unwrap_or(&Value::Null))
    }

    /// Starts the thread that saves batched writes, after it drops what has been in the trash
    /// for 7 days, and that takes in what changed in the data folder behind the store
    /// (outside.rs). Called once, by AppState.
    pub fn start(self: &Arc<Self>) {
        let me = self.clone();
        let _ = std::thread::Builder::new().name("glyx-storage".into()).spawn(move || {
            me.trash();
            let mut swept = Instant::now();
            let mut outside = outside::Turns::new();
            loop {
                let now = Instant::now();
                let look = outside.turn(&me, now);
                let next = me.next_due();
                if next.is_some_and(|due| due <= now) {
                    let _ = me.save_dirty(Some(now));
                    continue;
                }
                if now.duration_since(swept) >= Duration::from_secs(60) {
                    me.unload_idle(now);
                    swept = now;
                }
                let mut pending = me.pending.lock().unwrap();
                if !*pending {
                    let due = next.map_or(look, |due| due.min(look));
                    let wait = due.saturating_duration_since(now).min(Duration::from_secs(60));
                    pending = me.wake.wait_timeout(pending, wait).unwrap().0;
                }
                *pending = false;
            }
        });
    }

    /// Wakes the saving thread: a write came, or the folder takes writes again.
    fn poke(&self) {
        *self.pending.lock().unwrap() = true;
        self.wake.notify_one();
    }

    /// Lets go of the files of plugins nothing used for `IDLE` and with nothing waiting to be
    /// saved: they are read again when next used. A plugin busy now is left for next time.
    fn unload_idle(&self, now: Instant) {
        for (plugin, slot) in self.all_slots() {
            let Ok(mut files) = slot.try_lock() else { continue };
            let idle = |f: &File| f.dirty.is_none() && f.used.is_some_and(|u| now.duration_since(u) >= IDLE);
            if let Some(f) = files.open.get(&(Doc::Data, plugin.clone())).filter(|f| idle(f)) {
                files.left = Some(outside::Left::of(&f.map));
            }
            files.open.retain(|_, f| !idle(f));
        }
    }

    /// When the next batched write is due. None while the folder is read-only: nothing is saved
    /// then, and the saving thread is woken when it takes writes again.
    fn next_due(&self) -> Option<Instant> {
        if self.read_only().is_some() {
            return None;
        }
        self.all_slots().iter().filter_map(|(_, s)| s.lock().unwrap().open.values().filter_map(|f| f.dirty.map(|d| d.due())).min()).min()
    }

    /// Saves every batched write now: before Glyx exits or restarts, before its folder moves and
    /// before Settings measures the files. Returns the first error. Saves nothing while the
    /// folder is read-only.
    pub fn flush(&self) -> CallResult<()> {
        self.save_dirty(None)
    }

    /// Saves the files whose batched writes are due by `now` (all of them for `None`), each
    /// plugin under its own lock. One that cannot be saved stays in memory and is tried again
    /// later.
    fn save_dirty(&self, now: Option<Instant>) -> CallResult<()> {
        if self.read_only().is_some() {
            return Ok(());
        }
        let mut first = Ok(());
        let mut failed = None;
        for (_, slot) in self.all_slots() {
            let mut files = slot.lock().unwrap();
            if let Err(e) = self.save_files(&mut files, now) {
                failed.get_or_insert(e.message.clone());
                if first.is_ok() {
                    first = Err(e);
                }
            }
        }
        let mut last = self.failed.lock().unwrap();
        if failed.is_some() && failed != *last {
            log::error!("{}", failed.as_deref().unwrap_or_default());
        }
        *last = failed;
        first
    }

    /// Saves one plugin's files whose batched writes are due by `now` (all for `None`).
    fn save_files(&self, files: &mut Files, now: Option<Instant>) -> CallResult<()> {
        if self.read_only().is_some() {
            return Ok(());
        }
        let mut first = Ok(());
        for ((doc, plugin), f) in files.open.iter_mut() {
            let Some(d) = f.dirty else { continue };
            if now.is_some_and(|now| d.due() > now) {
                continue;
            }
            // Kept in memory: a later Glyx's data is not written (`NEWER_FORMAT`). Nor is it ever
            // while this Glyx runs (`newer` only grows), so it is no longer due: left due, the
            // saving thread would find it due again at once and spin.
            if *doc != Doc::Cache && self.is_newer(plugin) {
                f.dirty = None;
                continue;
            }
            // What a sync client changed of the keys about to be written is taken in first.
            if *doc == Doc::Data {
                let groups: Option<HashSet<String>> = f.changed.as_ref().map(|c| c.iter().flatten().cloned().collect());
                self.fresh(plugin, f, groups.as_ref());
            }
            if let Err(e) = self.save(*doc, plugin, f) {
                let at = Instant::now();
                f.dirty = Some(Dirty { first: at, last: at + LATEST - QUIET });
                if first.is_ok() {
                    first = Err(e);
                }
            }
        }
        first
    }

    /// The last batched write that could not be saved, for Settings.
    pub fn failed(&self) -> Option<String> {
        self.failed.lock().unwrap().clone()
    }

    /// A key as Widget lab instance `lab` sees it: its own write, else the plugin's.
    pub fn lab_get(&self, plugin: &str, lab: &str, key: &str) -> Value {
        if let Some(v) = self.lab.lock().unwrap().get(lab).and_then(|m| m.get(key)) {
            return v.clone();
        }
        self.get(plugin, key)
    }

    /// Writes for Widget lab instance `lab` only; `Value::Null` deletes. Held to the same quota
    /// as the plugin's own store, except a delete, which never fails there either.
    pub fn lab_set(&self, lab: &str, key: &str, value: Value) -> CallResult<()> {
        let mut all = self.lab.lock().unwrap();
        let m = all.entry(lab.to_string()).or_default();
        let delete = value.is_null();
        let previous = m.insert(key.to_string(), value);
        if !delete && serde_json::to_vec(m).map_or(0, |v| v.len()) > QUOTA_BYTES {
            match previous {
                Some(v) => m.insert(key.to_string(), v),
                None => m.remove(key),
            };
            return Err(CallError::new(Code::QuotaExceeded, QUOTA_TEXT));
        }
        Ok(())
    }

    /// Forgets what Widget lab instance `lab` wrote, so its next preview starts from the user's data.
    pub fn lab_clear(&self, lab: &str) {
        self.lab.lock().unwrap().remove(lab);
    }

    /// A key of the plugin; `host.cache` keys (`@cache/<id>/`) are in its cache file.
    pub fn get(&self, plugin: &str, key: &str) -> Value {
        self.peek(doc_of(key), plugin, key)
    }

    fn peek(&self, doc: Doc, plugin: &str, key: &str) -> Value {
        let slot = self.slot(plugin);
        let mut files = slot.lock().unwrap();
        let f = self.open(&mut files, doc, plugin);
        if f.ensure(&[key.to_string()]) {
            self.mark(f);
        }
        f.map.get(key).cloned().unwrap_or(Value::Null)
    }

    /// Refused for the quota only when it makes the store larger, so a store that is past it
    /// (a cap from an older host, a lower quota) can still be made smaller. Saved at once: the
    /// host cannot tell what the user made from a mark among keys no state declares.
    pub fn set(&self, plugin: &str, key: &str, value: Value) -> CallResult<()> {
        if doc_of(key) == Doc::Cache {
            return self.cache_set(plugin, key, value);
        }
        let slot = self.slot(plugin);
        let mut files = slot.lock().unwrap();
        let f = self.open(&mut files, Doc::Data, plugin);
        let keys = [key.to_string()];
        f.ensure(&keys);
        self.fresh(plugin, f, Some(&groups_of(&keys)));
        if let Some(why) = f.unreadable_for(&keys) {
            return Err(unreadable_error(&why));
        }
        let grows = bytes(Some(&value)) > bytes(f.map.get(key));
        // Measured by key, as `edit_with` does: encoding the whole store at each write that grows
        // it would cost as much as the store is large.
        if f.sizes.is_none() {
            f.sizes = Some(f.measure());
        }
        let saved = [f.map.insert(key.to_string(), value)];
        let sizes = f.sizes.as_mut().unwrap();
        sizes.update(&f.map, &keys);
        if grows && sizes.total > QUOTA_BYTES {
            restore(&mut f.map, &keys, &saved);
            sizes.update(&f.map, &keys);
            return Err(CallError::new(Code::QuotaExceeded, QUOTA_TEXT));
        }
        f.touch(&keys);
        self.save_now(Doc::Data, plugin, f).inspect_err(|_| {
            restore(&mut f.map, &keys, &saved);
            if let Some(s) = f.sizes.as_mut() {
                s.update(&f.map, &keys);
            }
        })
    }

    pub fn delete(&self, plugin: &str, key: &str) -> CallResult<()> {
        let slot = self.slot(plugin);
        let mut files = slot.lock().unwrap();
        let f = self.open(&mut files, Doc::Data, plugin);
        let keys = [key.to_string()];
        f.ensure(&keys);
        self.fresh(plugin, f, Some(&groups_of(&keys)));
        if let Some(why) = f.unreadable_for(&keys) {
            return Err(unreadable_error(&why));
        }
        let Some(old) = f.map.shift_remove(key) else { return Ok(()) };
        if let Some(s) = f.sizes.as_mut() {
            s.update(&f.map, &keys);
        }
        f.touch(&keys);
        self.save_now(Doc::Data, plugin, f).inspect_err(|_| {
            f.map.insert(key.to_string(), old);
            if let Some(s) = f.sizes.as_mut() {
                s.update(&f.map, &keys);
            }
        })
    }

    /// A widget's start-up cache (`host.cache`, bridge.rs): never refused for being full, the
    /// oldest entries make room; one entry over 512 KB is.
    fn cache_set(&self, plugin: &str, key: &str, value: Value) -> CallResult<()> {
        self.source_set(plugin, key, value, None)
    }

    /// A source's entry (svc/source.rs, `@src/…`) in the plugin's cache file, or null.
    pub fn source_get(&self, plugin: &str, key: &str) -> Value {
        self.source_with(plugin, key, Value::clone)
    }

    /// `source_get` without a copy of the entry: `read` sees it where it is kept (null when
    /// there is none), under the plugin's lock, so it only reads.
    pub fn source_with<R>(&self, plugin: &str, key: &str, read: impl FnOnce(&Value) -> R) -> R {
        let slot = self.slot(plugin);
        let mut files = slot.lock().unwrap();
        read(self.open(&mut files, Doc::Cache, plugin).map.get(key).unwrap_or(&Value::Null))
    }

    /// Writes an entry of the plugin's cache file like `host.cache` does (a null removes it):
    /// never refused for being full, the oldest entries make room; one over 512 KB is. With
    /// `room`, the sources of the plugin (`@src/…`) take at most that much in all, the ones
    /// written longest ago going first: a plugin without `storage` keeps no more than
    /// `host.cache` let it (docs/widget-data.md §8.4).
    pub fn source_set(&self, plugin: &str, key: &str, value: Value, room: Option<usize>) -> CallResult<()> {
        if bytes(Some(&value)) > CACHE_ITEM_BYTES {
            return Err(CallError::new(Code::TooLarge, "a cache entry is limited to 512 KB"));
        }
        let slot = self.slot(plugin);
        let mut files = slot.lock().unwrap();
        let f = self.open(&mut files, Doc::Cache, plugin);
        let keys = [key.to_string()];
        let sizes = f.sizes.get_or_insert_with(|| Sizes::of(&f.map));
        if value.is_null() {
            if f.map.shift_remove(key).is_none() {
                return Ok(());
            }
        } else {
            f.map.insert(key.to_string(), value);
        }
        sizes.update(&f.map, &keys);
        let mut evicted = evict(&mut f.map, key, sizes.total);
        if let Some(limit) = room {
            let mut sources: Vec<(u64, String, usize)> = f
                .map
                .iter()
                .filter(|(k, _)| k.starts_with("@src/"))
                .map(|(k, v)| (v.get("used").and_then(Value::as_u64).unwrap_or(0), k.clone(), entry_bytes(k, Some(v))))
                .collect();
            let mut total: usize = sources.iter().map(|s| s.2).sum();
            sources.sort();
            for (_, k, n) in sources {
                if total <= limit {
                    break;
                }
                if k != key {
                    f.map.shift_remove(&k);
                    total -= n;
                    evicted = true;
                }
            }
        }
        if evicted {
            f.sizes = None;
        }
        self.mark(f);
        Ok(())
    }

    /// Drops the source entries of the open cache files that `keep` says are done with (past
    /// their `keep` with no widget using them, svc/source.rs). Files not open are left alone:
    /// no widget read them this session.
    pub fn source_sweep(&self, keep: impl Fn(&str, &str, &Value) -> bool) {
        for (_, slot) in self.all_slots() {
            let mut files = slot.lock().unwrap();
            for ((doc, plugin), f) in files.open.iter_mut() {
                if *doc != Doc::Cache {
                    continue;
                }
                let n = f.map.len();
                f.map.retain(|k, v| !k.starts_with("@src/") || keep(plugin, k, v));
                if f.map.len() != n {
                    f.sizes = None;
                    self.mark(f);
                }
            }
        }
    }

    /// Moves what one widget of the plugin kept for itself to the plugin's trash, for 7 days
    /// (docs/widget-data.md §8.2): its own keys (`@w/<id>/`, with their item times, revisions
    /// and versions), with its object in glyx.yml and its page to put it back. Its cache goes,
    /// as it can be rebuilt. The plugin's shared keys stay. A widget that stored nothing still
    /// gets an entry, so its id is not given to a new widget while it can be put back.
    pub fn trash_widget(&self, plugin: &str, id: &str, widget: &Value, page: u64) -> CallResult<()> {
        self.trash_widget_at(plugin, id, widget, page, now_ms())
    }

    pub(crate) fn trash_widget_at(&self, plugin: &str, id: &str, widget: &Value, page: u64, now: u64) -> CallResult<()> {
        let slot = self.slot(plugin);
        let mut files = slot.lock().unwrap();
        let data = self.file(&mut files, Doc::Data, plugin);
        let before = data.map.clone();
        let own: Vec<String> = data.map.keys().filter(|k| of_widget(k, id)).cloned().collect();
        let mut keys = Map::new();
        for k in own {
            if let Some(v) = data.map.shift_remove(&k) {
                keys.insert(k, v);
            }
        }
        let (mut rev, mut v) = (Map::new(), Map::new());
        let mut changed = !keys.is_empty();
        if let Some(meta) = data.map.get_mut(META).and_then(Value::as_object_mut) {
            for (field, out) in [("rev", &mut rev), ("v", &mut v)] {
                if let Some(o) = meta.get_mut(field).and_then(Value::as_object_mut) {
                    for k in o.keys().filter(|k| of_widget(k, id)).cloned().collect::<Vec<_>>() {
                        out.insert(k.clone(), o.shift_remove(&k).unwrap_or(Value::Null));
                    }
                }
            }
            // The keys it said it uses (state.keys) are no longer its.
            if let Some(seen) = meta.get_mut("seen").and_then(Value::as_object_mut) {
                for by in seen.values_mut().filter_map(Value::as_object_mut) {
                    changed |= by.shift_remove(id).is_some();
                }
                seen.retain(|_, by| by.as_object().is_none_or(|o| !o.is_empty()));
            }
            changed |= !rev.is_empty() || !v.is_empty();
        }
        // The trash first: a crash between the two saves leaves the keys in both files, not in neither.
        // One that could not be read (a scanner held it, a cloud file not here yet) is read again
        // now, before the entry goes into what memory has of it. Read again only at the save
        // (`reread` there), the file took memory's place, the entry just made went with it, the
        // save wrote the trash without it and said it went well, and the data file was then
        // saved without the widget's keys: they were in neither. Still unreadable: nothing moves.
        let trash = self.file(&mut files, Doc::Trash, plugin);
        self.reread(Doc::Trash, plugin, trash, true);
        if let Some(why) = trash.unreadable.clone() {
            self.file(&mut files, Doc::Data, plugin).map = before;
            return Err(unreadable_error(&why));
        }
        let trash = self.file(&mut files, Doc::Trash, plugin);
        let previous = trash.map.get(id).cloned();
        let mut kept = previous.as_ref().and_then(|p| p.get("keys")).and_then(Value::as_object).cloned().unwrap_or_default();
        kept.extend(keys);
        // Whether it holds what the user made, which the trash never drops for its size
        // (`purge_trash`): a key a `kind: "user"` state declares, or one no state declares (the
        // host cannot tell what that is).
        let decls = self.decls_of(plugin, &before);
        let user = kept.keys().any(|k| {
            let k = ["@at/", "@import/"].iter().find_map(|p| k.strip_prefix(p)).unwrap_or(k);
            let own = k.strip_prefix("@w/").and_then(|r| r.split_once('/')).map_or(k, |(_, own)| own);
            decls.iter().find(|d| d.scope == Scope::Widget && d.matches(own)).is_none_or(|d| d.kind == Kind::User)
        });
        let mut entry = json!({ "at": now, "page": page, "widget": widget, "keys": kept, "rev": rev, "v": v, "user": user });
        for field in ["rev", "v"] {
            if let Some(old) = previous.as_ref().and_then(|p| p.get(field)).and_then(Value::as_object) {
                for (k, n) in old {
                    entry[field].as_object_mut().unwrap().entry(k.clone()).or_insert(n.clone());
                }
            }
        }
        trash.map.insert(id.to_string(), entry);
        purge_trash(&mut trash.map, now, id);
        let saved = self.save_now(Doc::Trash, plugin, trash);
        if let Err(e) = saved {
            match previous {
                Some(p) => trash.map.insert(id.to_string(), p),
                None => trash.map.shift_remove(id),
            };
            self.file(&mut files, Doc::Data, plugin).map = before;
            return Err(e);
        }
        if changed {
            let data = self.file(&mut files, Doc::Data, plugin);
            if self.save_now(Doc::Data, plugin, data).is_err() {
                // In the trash already; the data file catches up on the next save.
                self.mark(data);
            }
        }
        let cache = self.file(&mut files, Doc::Cache, plugin);
        let n = cache.map.len();
        cache.map.retain(|k, _| !of_widget(k, id));
        if let Some(meta) = cache.map.get_mut(META).and_then(Value::as_object_mut) {
            for o in meta.values_mut().filter_map(Value::as_object_mut) {
                o.retain(|k, _| !of_widget(k, id));
            }
        }
        if cache.map.len() != n {
            self.mark(cache);
        }
        Ok(())
    }

    /// Puts back what `trash_widget` moved for widget `id`, as widget `as_id` (another id when
    /// `id` was taken in the meantime): its keys, item times and versions, each revision one
    /// higher than when it left. False when the trash has nothing for it.
    pub fn restore_widget(&self, plugin: &str, id: &str, as_id: &str) -> CallResult<bool> {
        let slot = self.slot(plugin);
        let mut files = slot.lock().unwrap();
        let trash = self.file(&mut files, Doc::Trash, plugin);
        if purge_trash(&mut trash.map, now_ms(), "") {
            self.mark(trash);
        }
        let Some(entry) = trash.map.get(id).cloned() else { return Ok(false) };
        let rename = |k: &str| {
            let (at, rest) = ["@at/", "@import/"].iter().find_map(|p| k.strip_prefix(p).map(|r| (*p, r))).unwrap_or(("", k));
            let rest = rest.strip_prefix(&format!("@w/{id}/")).map_or(rest.to_string(), |r| format!("@w/{as_id}/{r}"));
            format!("{at}{rest}")
        };
        let data = self.file(&mut files, Doc::Data, plugin);
        // Not over keys whose files could not be read: they may hold the widget's data already.
        let mut to: Vec<String> = entry.get("keys").and_then(Value::as_object).into_iter().flatten().map(|(k, _)| rename(k)).collect();
        to.push(META.to_string());
        if let Some(why) = data.unreadable_for(&to) {
            return Err(unreadable_error(&why));
        }
        let before = data.map.clone();
        for (k, v) in entry.get("keys").and_then(Value::as_object).into_iter().flatten() {
            data.map.entry(rename(k)).or_insert(v.clone());
        }
        let meta = meta(&mut data.map);
        for (k, n) in entry.get("rev").and_then(Value::as_object).into_iter().flatten() {
            let k = rename(k);
            let now = meta["rev"].get(&k).and_then(Value::as_u64).unwrap_or(0);
            meta["rev"][&k] = json!(now.max(n.as_u64().unwrap_or(0)) + 1);
        }
        for (k, n) in entry.get("v").and_then(Value::as_object).into_iter().flatten() {
            meta["v"][&rename(k)] = n.clone();
        }
        if let Err(e) = self.save_now(Doc::Data, plugin, data) {
            data.map = before;
            return Err(e);
        }
        let trash = self.file(&mut files, Doc::Trash, plugin);
        trash.map.shift_remove(id);
        if self.save_now(Doc::Trash, plugin, trash).is_err() {
            self.mark(trash);
        }
        Ok(true)
    }

    /// Copies widget `from`'s keys of `decls` (its own states, `@w/<from>/<key>`) to widget `to`, with
    /// their item times and data versions, when `to` has none of its own yet (docs/widget-data.md
    /// §5.4, `copyOnDuplicate`). The copies start a revision above any the key had; what the user
    /// made is saved at once, the rest a moment later. Returns how many keys it copied.
    pub fn copy_widget(&self, plugin: &str, from: &str, to: &str, decls: &[Decl]) -> CallResult<usize> {
        self.writable()?;
        let (src, dst) = (format!("@w/{from}/"), format!("@w/{to}/"));
        let slot = self.slot(plugin);
        let mut files = slot.lock().unwrap();
        let mut copied = 0;
        for doc in [Doc::Data, Doc::Cache] {
            let file = self.file(&mut files, doc, plugin);
            let keys: Vec<(String, &Decl)> = file
                .map
                .keys()
                .filter_map(|k| {
                    let rest = k.strip_prefix(&src)?;
                    let d = decls.iter().find(|d| d.matches(rest) && (d.kind == Kind::Cache) == (doc == Doc::Cache))?;
                    Some((rest.to_string(), d))
                })
                .collect();
            if keys.is_empty() {
                continue;
            }
            let to: Vec<String> = keys.iter().flat_map(|(rest, _)| [format!("{dst}{rest}"), at_key(&format!("{dst}{rest}"))]).chain([META.to_string()]).collect();
            if doc == Doc::Data {
                if let Some(why) = file.unreadable_for(&to) {
                    return Err(unreadable_error(&why));
                }
            }
            let mut user = false;
            for (rest, d) in keys {
                let (old, new) = (format!("{src}{rest}"), format!("{dst}{rest}"));
                if file.map.get(&new).is_some_and(|v| !v.is_null()) {
                    continue;
                }
                let value = file.map.get(&old).cloned().unwrap_or(Value::Null);
                file.map.insert(new.clone(), value);
                if let Some(at) = file.map.get(&at_key(&old)).cloned() {
                    file.map.insert(at_key(&new), at);
                }
                let m = meta(&mut file.map);
                let v = m["v"].get(&old).cloned();
                let rev = m["rev"].get(&new).and_then(Value::as_u64).unwrap_or(0);
                m["rev"][&new] = json!(rev + 1);
                if let Some(v) = v {
                    m["v"][&new] = v;
                }
                m["decl"][&d.name] = d.raw.clone();
                user |= d.kind == Kind::User;
                copied += 1;
            }
            file.sizes = None;
            if user {
                self.save_now(doc, plugin, file)?;
            } else {
                self.mark(file);
            }
        }
        Ok(copied)
    }

    /// Whether widget `id` of `plugin` keeps anything of its own in the plugin's data file
    /// (`@w/<id>/…`): Diagnostics names a widget a hand edit gave another id only then.
    pub fn has_widget_data(&self, plugin: &str, id: &str) -> bool {
        let prefix = format!("@w/{id}/");
        let slot = self.slot(plugin);
        let mut files = slot.lock().unwrap();
        self.file(&mut files, Doc::Data, plugin).map.keys().any(|k| k.starts_with(&prefix))
    }

    /// Every widget in the trash of any plugin, newest first; what has been there for 7 days
    /// is dropped on the way.
    pub fn trash(&self) -> Vec<Trashed> {
        let plugins = list_plugins(&self.root.join(Doc::Trash.dir()));
        let mut out = Vec::new();
        for plugin in plugins {
            let slot = self.slot(&plugin);
            let mut files = slot.lock().unwrap();
            let f = self.file(&mut files, Doc::Trash, &plugin);
            // Glyx may run for weeks: what passed its 7 days since the file was read goes now.
            if purge_trash(&mut f.map, now_ms(), "") {
                self.mark(f);
            }
            for (id, e) in &f.map {
                out.push(Trashed {
                    plugin: plugin.clone(),
                    id: id.clone(),
                    at: e.get("at").and_then(Value::as_u64).unwrap_or(0),
                    widget: e.get("widget").cloned().unwrap_or(Value::Null),
                    page: e.get("page").and_then(Value::as_u64).unwrap_or(0),
                    size: bytes(e.get("keys")),
                });
            }
        }
        out.sort_by_key(|a| std::cmp::Reverse(a.at));
        out
    }

    /// Empties every plugin's trash (Settings › Data & backups).
    pub fn empty_trash(&self) -> CallResult<()> {
        self.writable()?;
        let mut plugins = list_plugins(&self.root.join(Doc::Trash.dir()));
        plugins.extend(self.all_slots().into_iter().map(|(p, _)| p));
        plugins.sort();
        plugins.dedup();
        for plugin in plugins {
            let slot = self.slot(&plugin);
            let mut files = slot.lock().unwrap();
            files.open.remove(&(Doc::Trash, plugin.clone()));
            self.remove_doc(Doc::Trash, &plugin)?;
        }
        Ok(())
    }

    /// Records which keys of its states a widget uses now (`state.keys`, docs/widget-data.md
    /// §8.7), so Settings can tell a list no widget shows any more: `@meta.seen[key]` holds each
    /// widget that said so, with when. A widget saying another key for a state no longer uses
    /// the one it said before. Saved with the next write, and only when something changed or the
    /// time is an hour old.
    pub fn seen(&self, plugin: &str, instance: &str, keys: &[(&Decl, String)]) {
        self.seen_at(plugin, instance, keys, now_ms());
    }

    pub(crate) fn seen_at(&self, plugin: &str, instance: &str, keys: &[(&Decl, String)], now: u64) {
        let slot = self.slot(plugin);
        let mut files = slot.lock().unwrap();
        let f = self.open(&mut files, Doc::Data, plugin);
        f.touch(&[META.to_string()]);
        let meta = meta(&mut f.map);
        let seen = meta.entry("seen").or_insert(Value::Null);
        if !seen.is_object() {
            *seen = json!({});
        }
        let seen = seen.as_object_mut().unwrap();
        let mut changed = false;
        for (decl, key) in keys {
            for (k, by) in seen.iter_mut() {
                if k != key && decl.matches(k) {
                    changed |= by.as_object_mut().is_some_and(|o| o.shift_remove(instance).is_some());
                }
            }
            let by = seen.entry(key.clone()).or_insert(Value::Null);
            if !by.is_object() {
                *by = json!({});
            }
            let at = by.get(instance).and_then(Value::as_u64);
            if at.is_none_or(|t| now.saturating_sub(t) >= 3_600_000) {
                by[instance] = json!(now);
                changed = true;
            }
        }
        seen.retain(|_, by| by.as_object().is_none_or(|o| !o.is_empty()));
        if changed {
            self.mark(f);
        }
    }

    /// Copies of a plugin's data and cache files as they are now, for Settings to measure.
    pub fn snapshot(&self, plugin: &str) -> (Map<String, Value>, Map<String, Value>) {
        let slot = self.slot(plugin);
        let mut files = slot.lock().unwrap();
        let data = self.file(&mut files, Doc::Data, plugin).map.clone();
        (data, self.file(&mut files, Doc::Cache, plugin).map.clone())
    }

    /// The plugins with a data or cache file.
    pub fn plugins(&self) -> Vec<String> {
        let mut all = list_plugins(&self.root.join(Doc::Data.dir()));
        all.extend(list_folders(&self.root.join(Doc::Data.dir())));
        all.extend(list_plugins(&self.root.join(Doc::Cache.dir())));
        // overlay.json in data\ is the pills' positions, not a plugin's.
        all.retain(|p| p != "overlay");
        all.sort();
        all.dedup();
        all
    }

    /// Clears part of a plugin's data (Settings › Data & backups). `@meta` stays, and the
    /// revision of each declared key removed goes up (docs/widget-data.md §4.4.1), so a page
    /// still showing it takes the change. Returns those keys with their new revision.
    pub fn clean<'a>(&self, plugin: &str, what: Clean<'a>) -> CallResult<Vec<(String, Written)>> {
        self.writable()?;
        let slot = self.slot(plugin);
        let mut files = slot.lock().unwrap();
        if let Clean::Held(key) = what {
            // No page shows what waits, so none is told.
            let f = self.file(&mut files, Doc::Data, plugin);
            let Some(held) = f.map.shift_remove(&held_key(key)) else { return Ok(Vec::new()) };
            if let Err(e) = self.save_now(Doc::Data, plugin, f) {
                f.map.insert(held_key(key), held);
                return Err(e);
            }
            return Ok(Vec::new());
        }
        let (doc, decls, pick): (Doc, &'a [Decl], Pick<'a>) = match what {
            Clean::Cache => (Doc::Cache, &[], Box::new(|_| true)),
            Clean::Marks(decls) => {
                let marks: Vec<&Decl> = decls.iter().filter(|d| d.scope == Scope::Plugin && d.kind == Kind::State).collect();
                let pick = move |k: &str| marks.iter().any(|d| d.matches(k));
                (Doc::Data, decls, Box::new(pick))
            }
            Clean::Widget(id, decls) => {
                let prefix = format!("@w/{id}/");
                // Its declared state goes. Its own user data stays, and so do keys no state
                // declares: the host cannot tell them from what the user made (host.storage.widget).
                let marks: Vec<&Decl> = decls.iter().filter(|d| d.scope == Scope::Widget && d.kind == Kind::State).collect();
                let pick = move |k: &str| k.strip_prefix(&prefix).is_some_and(|k| marks.iter().any(|d| d.matches(k)));
                let id = id.to_string();
                let cache = self.file(&mut files, Doc::Cache, plugin);
                let n = cache.map.len();
                cache.map.retain(|k, _| !of_widget(k, &id));
                if cache.map.len() != n {
                    self.mark(cache);
                }
                (Doc::Data, decls, Box::new(pick))
            }
            Clean::Key(key, decls) => {
                let key = key.to_string();
                (Doc::Data, decls, Box::new(move |k: &str| k == key))
            }
            Clean::Held(_) => unreachable!(),
        };
        let f = self.file(&mut files, doc, plugin);
        let before = f.map.clone();
        // What an import left waiting for a key (`@import/<key>`) goes with it, or it would come
        // back the next time a page opens the key.
        let held: Vec<String> = f.map.keys().filter(|k| k.strip_prefix("@import/").is_some_and(|b| b != META && !b.starts_with("@at/") && pick(b))).cloned().collect();
        let gone: Vec<String> = f.map.keys().filter(|k| *k != META && !k.starts_with("@at/") && !k.starts_with("@import/") && pick(k)).cloned().collect();
        if gone.is_empty() && held.is_empty() {
            return Ok(Vec::new());
        }
        for k in &held {
            f.map.shift_remove(k);
        }
        let mut out = Vec::new();
        for k in &gone {
            f.map.shift_remove(k);
            f.map.shift_remove(&at_key(k));
            let declared = decls.iter().any(|d| d.matches(k.strip_prefix("@w/").and_then(|r| r.split_once('/')).map_or(k.as_str(), |(_, r)| r)));
            if declared || f.map.get(META).and_then(|m| m.get("rev")).and_then(|r| r.get(k)).is_some() {
                let (v, rev, epoch) = revision(&mut f.map, k);
                meta(&mut f.map)["rev"][k] = json!(rev + 1);
                out.push((k.clone(), Written { rev: rev + 1, epoch, value: Value::Null, v }));
            }
        }
        if doc == Doc::Cache {
            self.mark(f);
            return Ok(out);
        }
        if let Err(e) = self.save_now(doc, plugin, f) {
            f.map = before;
            return Err(e);
        }
        Ok(out)
    }

    /// Everything a plugin stored, data and cache, from memory and disk (Settings › Data ›
    /// Delete everything). Its trash stays. Revisions start over under a new epoch.
    pub fn clear(&self, plugin: &str) -> CallResult<()> {
        self.writable()?;
        let slot = self.slot(plugin);
        let mut files = slot.lock().unwrap();
        self.keep_old_data();
        for doc in [Doc::Data, Doc::Cache] {
            files.open.remove(&(doc, plugin.to_string()));
            self.remove_doc(doc, plugin)?;
        }
        Ok(())
    }

    /// A declared state's value as the page starts from: what is stored (null when nothing is),
    /// without items past `maxAge`, its data version and revision, and the store's epoch. Items
    /// without a time get one the first time their key is read (docs/widget-data.md §5.3.6).
    pub fn state_load(&self, plugin: &str, lab: Option<&str>, key: &str, decl: &Decl) -> CallResult<Loaded> {
        self.state_load_at(plugin, lab, key, decl, now_ms())
    }

    pub(crate) fn state_load_at(&self, plugin: &str, lab: Option<&str>, key: &str, decl: &Decl, now: u64) -> CallResult<Loaded> {
        self.edit(plugin, lab, key, decl.kind, Quota::Unsaved, |m| {
            let (changed, stamped) = stamp_ids(m, key, decl, now);
            let (v, rev, epoch) = revision(m, key);
            let mut value = m.get(key).cloned().unwrap_or(Value::Null);
            if let (Some(age), Some(at)) = (decl.max_age, m.get(&at_key(key)).and_then(Value::as_object)) {
                let cut = now.saturating_sub(age.as_millis() as u64);
                retain_items(decl.shape, &mut value, |id| at.get(id).and_then(Value::as_u64).is_none_or(|t| t >= cut));
            }
            // What a bundle brought at another data version waits here for the page (§9.4).
            let held = m.get(&held_key(key)).cloned();
            Ok((Loaded { value, v, rev, epoch, held, stamped }, changed))
        })
    }

    /// The times of some items of a declared state, as the page tells them from the items
    /// themselves (`atOf`, docs/widget-data.md §4.4): for items the host stamped with the time it
    /// first saw them (`Loaded::stamped`, or a value carried over from old keys at open), so data
    /// from before states were declared is cut by `maxAge` and `max`, and merged (§9.4), by when
    /// it was made. Only items the value holds; a time after `now` counts as `now`. No revision:
    /// the value is the same. Returns how many times it set. A lab's overlay keeps none.
    pub fn state_dates(&self, plugin: &str, lab: Option<&str>, key: &str, decl: &Decl, times: &Map<String, Value>) -> CallResult<usize> {
        if lab.is_some() || !decl.shape.has_items() {
            return Ok(0);
        }
        let now = now_ms();
        self.edit(plugin, None, key, decl.kind, Quota::Ignore, |m| {
            let ids: HashSet<String> = m.get(key).filter(|v| !v.is_null()).map(|v| items(decl.shape, v).into_iter().map(|(id, _)| id).collect()).unwrap_or_default();
            let Some(at) = m.get_mut(&at_key(key)).and_then(Value::as_object_mut) else { return Ok((0, false)) };
            let mut n = 0;
            for (id, t) in times {
                if let (true, Some(t)) = (ids.contains(id), t.as_u64()) {
                    at.insert(id.clone(), json!(t.min(now)));
                    n += 1;
                }
            }
            Ok((n, n > 0))
        })
    }

    /// Writes a declared state: applies `w` to what is stored, keeps the item times, cuts by
    /// `maxAge` / `max`, and raises its revision. `v` is the data version of the caller's
    /// declaration: lower than the key's (code from before a migration) is refused.
    pub fn state_write(&self, plugin: &str, lab: Option<&str>, key: &str, decl: &Decl, w: Write, v: u32) -> CallResult<Written> {
        self.state_write_at(StateKey { plugin, lab, key }, decl, w, v, now_ms())
    }

    /// `state_write` at time `now`.
    pub(crate) fn state_write_at(&self, sk: StateKey, decl: &Decl, w: Write, v: u32, now: u64) -> CallResult<Written> {
        let StateKey { plugin, lab, key } = sk;
        // A delete makes the store smaller, so like `delete` it is never refused for the quota.
        let quota = if matches!(w, Write::Delete) { Quota::Ignore } else { Quota::Refuse };
        self.edit(plugin, lab, key, decl.kind, quota, |m| {
            let out = write_in(m, key, decl, w, v, now)?;
            if decl.kind == Kind::Cache {
                // `used` is a map; one that is not (a cache file damaged or edited) is made one
                // again, where writing a key into it stopped the program.
                let used = meta(m).entry("used").or_insert(json!({}));
                if !used.is_object() {
                    *used = json!({});
                }
                used[key] = json!(now);
            }
            Ok((out, true))
        })
    }

    /// Several writes to declared states of one plugin in one go (`host.states.write`,
    /// data-safety.md §9): all of them or none, under one hold of the plugin's lock and one save,
    /// so neither a page nor another computer sees one without the others (docs/sync.md §7.10).
    /// Each is `(key, declaration, write, data version)`; a key at most once, no cache.
    pub fn state_write_many(&self, plugin: &str, lab: Option<&str>, writes: Vec<(String, Decl, Write, u32)>) -> CallResult<Vec<Written>> {
        self.state_write_many_at(plugin, lab, writes, now_ms())
    }

    /// `state_write_many` at time `now`.
    pub(crate) fn state_write_many_at(&self, plugin: &str, lab: Option<&str>, writes: Vec<(String, Decl, Write, u32)>, now: u64) -> CallResult<Vec<Written>> {
        if writes.iter().any(|(_, d, ..)| d.kind == Kind::Cache) {
            return Err(CallError::bad_args("a cache is not written together with other states"));
        }
        let mut keys = HashSet::new();
        if !writes.iter().all(|(k, ..)| keys.insert(k.as_str())) {
            return Err(CallError::bad_args("each state key at most once in one write"));
        }
        // A Widget lab's writes stay in its overlay, where nobody else looks: one after another.
        if lab.is_some() || writes.len() < 2 {
            return writes.into_iter().map(|(key, decl, w, v)| self.state_write_at(StateKey { plugin, lab, key: &key }, &decl, w, v, now)).collect();
        }
        let first = writes[0].0.clone();
        let extra: Vec<String> = writes[1..].iter().flat_map(|(k, ..)| [k.clone(), at_key(k)]).collect();
        let extra: Vec<&str> = extra.iter().map(String::as_str).collect();
        // What the user made among them is saved at once, the rest with it.
        let kind = if writes.iter().any(|(_, d, ..)| d.kind == Kind::User) { Kind::User } else { Kind::State };
        let quota = if writes.iter().all(|(_, _, w, _)| matches!(w, Write::Delete)) { Quota::Ignore } else { Quota::Refuse };
        self.edit_with(StateKey { plugin, lab: None, key: &first }, &extra, kind, quota, |m| {
            let mut out = Vec::with_capacity(writes.len());
            for (key, decl, w, v) in writes {
                out.push(write_in(m, &key, &decl, w, v, now)?);
            }
            Ok((out, true))
        })
    }

    /// Runs `f` on the entries of `key` (the key, its item times, `@meta`) under the lock: in the
    /// plugin's store (its cache file for `kind: "cache"`), or for a Widget lab instance on a
    /// copy whose result goes to its overlay only. `f` says whether it changed anything; nothing
    /// is kept when it fails, when it cannot be saved, or (see `Quota`) when it would leave the
    /// data file past its quota and larger. A cache makes room instead (`evict`).
    fn edit<T>(&self, plugin: &str, lab: Option<&str>, key: &str, kind: Kind, quota: Quota, f: impl FnOnce(&mut Map<String, Value>) -> CallResult<(T, bool)>) -> CallResult<T> {
        self.edit_with(StateKey { plugin, lab, key }, &[], kind, quota, f)
    }

    /// `edit`, with `extra` keys `f` may change too (an import's holding key, `@import/<key>`).
    fn edit_with<T>(&self, sk: StateKey, extra: &[&str], kind: Kind, quota: Quota, f: impl FnOnce(&mut Map<String, Value>) -> CallResult<(T, bool)>) -> CallResult<T> {
        let StateKey { plugin, lab, key } = sk;
        let doc = if kind == Kind::Cache { Doc::Cache } else { Doc::Data };
        let mut touched = vec![key.to_string(), at_key(key), META.to_string()];
        touched.extend(extra.iter().map(|k| k.to_string()));
        // Only the touched entries change, so comparing them says whether the store grew.
        let over_quota = |m: &Map<String, Value>, size: usize, saved: &[Option<Value>]| {
            quota != Quota::Ignore
                && size > QUOTA_BYTES
                && touched.iter().map(|k| bytes(m.get(k))).sum::<usize>() > saved.iter().map(|v| bytes(v.as_ref())).sum::<usize>()
        };
        let grown = |before: usize, after: usize, size: usize| quota != Quota::Ignore && size > QUOTA_BYTES && after > before;
        let refused = |out: T| match quota {
            Quota::Unsaved => Ok(out),
            _ => Err(CallError::new(Code::QuotaExceeded, QUOTA_TEXT)),
        };
        let Some(lab) = lab else {
            // A cache changes in memory while the folder is read-only; anything else is refused
            // before it changes anything. A read (`Unsaved`) only stamps item times in memory.
            if doc != Doc::Cache && quota != Quota::Unsaved {
                self.writable()?;
            }
            let slot = self.slot(plugin);
            let mut files = slot.lock().unwrap();
            let file = self.open(&mut files, doc, plugin);
            if file.ensure(&touched) {
                self.mark(file);
            }
            // Nothing of it read, not even its epoch: a read would show a made-up one, which the
            // real one replaces once it reads (the page would start over).
            if doc != Doc::Cache {
                if let Some(why) = file.blocked() {
                    return Err(unreadable_error(&why));
                }
                self.sync_newer(plugin, file);
            }
            // What could not be read is not written over; a read shows it as not there yet. Nor
            // is what a sync client changed since it was read: that is taken in first.
            if doc != Doc::Cache && quota != Quota::Unsaved {
                self.fresh(plugin, file, Some(&groups_of(&touched)));
                if let Some(why) = file.unreadable_for(&touched) {
                    return Err(unreadable_error(&why));
                }
                if self.is_newer(plugin) {
                    return Err(CallError::new(Code::ReadOnly, NEWER_FORMAT));
                }
            }
            if file.sizes.is_none() {
                file.sizes = Some(file.measure());
            }
            let before = file.sizes.as_ref().unwrap().sum(&touched);
            let m = &mut file.map;
            let saved: Vec<Option<Value>> = touched.iter().map(|k| m.get(k).cloned()).collect();
            let (out, changed) = f(m).inspect_err(|_| restore(m, &touched, &saved))?;
            if !changed {
                return Ok(out);
            }
            file.touch(&touched);
            // Measured by key, not by encoding the whole file each time.
            let mut sizes = file.sizes.take().unwrap_or_default();
            sizes.update(&file.map, &touched);
            let after = sizes.sum(&touched);
            if doc == Doc::Cache {
                let evicted = evict(&mut file.map, key, sizes.total);
                file.sizes = (!evicted).then_some(sizes);
                self.mark(file);
                return Ok(out);
            }
            if grown(before, after, sizes.total) {
                restore(&mut file.map, &touched, &saved);
                return refused(out);
            }
            // What the user made is saved at once, so a crash right after cannot lose it, and a
            // write that cannot be saved changes nothing; the rest is saved a moment later.
            if kind == Kind::User && quota != Quota::Unsaved {
                if let Err(e) = self.save_now(doc, plugin, file) {
                    restore(&mut file.map, &touched, &saved);
                    return Err(e);
                }
            } else {
                self.mark(file);
            }
            file.sizes = Some(sizes);
            return Ok(out);
        };
        let real: Vec<Value> = touched
            .iter()
            .map(|k| {
                let slot = self.slot(plugin);
                let mut files = slot.lock().unwrap();
                let f = self.open(&mut files, doc, plugin);
                f.ensure(std::slice::from_ref(k));
                if doc != Doc::Cache {
                    if let Some(why) = f.blocked() {
                        return Err(unreadable_error(&why));
                    }
                }
                let m = &mut f.map;
                Ok(if k == META { Value::Object(meta(m).clone()) } else { m.get(k).cloned().unwrap_or(Value::Null) })
            })
            .collect::<CallResult<_>>()?;
        let mut all = self.lab.lock().unwrap();
        let over = all.entry(lab.to_string()).or_default();
        let mut scratch = Map::new();
        for (k, r) in touched.iter().zip(real) {
            // @meta is the user's: the overlay keeps only the revision and version of the keys the
            // lab wrote, so another key's revision always goes with the value it names.
            let v = if k == META { r } else { over.get(k).cloned().unwrap_or(r) };
            if !v.is_null() {
                scratch.insert(k.clone(), v);
            }
        }
        if let Some(mine) = over.get(META) {
            let m = meta(&mut scratch);
            for f in ["rev", "v"] {
                if let Some(n) = mine.get(f).and_then(|o| o.get(key)) {
                    m[f][key] = n.clone();
                }
            }
        }
        let (out, changed) = f(&mut scratch)?;
        // A lab read stamps nothing into the overlay: it would hide the user's later writes there.
        if !changed || quota == Quota::Unsaved {
            return Ok(out);
        }
        let saved: Vec<Option<Value>> = touched.iter().map(|k| over.get(k).cloned()).collect();
        for k in &touched[..2] {
            over.insert(k.clone(), scratch.get(k).cloned().unwrap_or(Value::Null));
        }
        let mut mine = over.get(META).cloned().filter(Value::is_object).unwrap_or_else(|| json!({}));
        for f in ["rev", "v"] {
            mine[f][key] = scratch.get(META).and_then(|m| m.get(f)).and_then(|o| o.get(key)).cloned().unwrap_or(Value::Null);
        }
        over.insert(META.to_string(), mine);
        if over_quota(over, serde_json::to_vec(over).map_or(0, |v| v.len()), &saved) {
            restore(over, &touched, &saved);
            return refused(out);
        }
        Ok(out)
    }

    /// The file `doc` of `plugin` in memory, read from disk the first time. A plugin's data and
    /// cache files are read together, and `host.cache` entries an older host kept in the data
    /// file move to the cache file then, once (docs/widget-data.md §9.2): a `cache.get` before
    /// anything opened the data file finds them, and the file an older host reads still works.
    fn file<'a>(&self, files: &'a mut Files, doc: Doc, plugin: &str) -> &'a mut File {
        if doc == Doc::Trash {
            self.refresh_single(files, doc, plugin);
        }
        let f = self.open(files, doc, plugin);
        // Its caller may read or change any key: all are read, its size is measured again, and
        // its next save compares every key. What a sync client changed of the folder since it
        // was read is taken in first.
        f.ensure_all();
        if doc == Doc::Data {
            self.fresh(plugin, f, None);
        }
        f.sizes = None;
        f.changed = None;
        f
    }

    /// `file`, keeping what is known of its size, for `edit` and `cache_set`, which keep it right.
    fn open<'a>(&self, files: &'a mut Files, doc: Doc, plugin: &str) -> &'a mut File {
        let id = (doc, plugin.to_string());
        if let Some(f) = files.open.get_mut(&id) {
            self.reread(doc, plugin, f, false);
        }
        if !files.open.contains_key(&id) {
            if doc == Doc::Trash {
                let mut file = self.read_file(doc, plugin);
                if purge_trash(&mut file.map, now_ms(), "") && file.unreadable.is_none() {
                    self.mark(&mut file);
                }
                files.open.insert(id.clone(), file);
            } else {
                if let std::collections::hash_map::Entry::Vacant(e) = files.open.entry((Doc::Data, plugin.to_string())) {
                    e.insert(self.read_data(plugin));
                    // Back after leaving memory: its pages hear what changed meanwhile.
                    self.back_in(files, plugin);
                }
                files.open.entry((Doc::Cache, plugin.to_string())).or_insert_with(|| self.read_file(Doc::Cache, plugin));
                let data = files.open.get_mut(&(Doc::Data, plugin.to_string())).unwrap();
                // A later Glyx wrote it: this one only reads it, and Settings offers the copy
                // from before the upgrade (§9.5).
                let newer = data.map.get(META).and_then(|m| m.get("format")).and_then(Value::as_u64).is_some_and(|f| f > READS);
                if newer {
                    log::warn!("the data of {plugin} was saved by a newer version of Glyx: read only");
                    self.newer.lock().unwrap().insert(plugin.to_string());
                }
                let old: Vec<String> = data.map.keys().filter(|k| k.starts_with("@cache/")).cloned().collect();
                if !old.is_empty() && !newer && data.unreadable.is_none() {
                    let moved: Vec<(String, Value)> = old.into_iter().filter_map(|k| data.map.shift_remove(&k).map(|v| (k, v))).collect();
                    data.sizes = None;
                    data.changed = None;
                    self.mark(data);
                    let cache = files.open.get_mut(&(Doc::Cache, plugin.to_string())).unwrap();
                    for (k, v) in moved {
                        cache.map.entry(k).or_insert(v);
                    }
                    let size = crate::files::json_len(&cache.map);
                    evict(&mut cache.map, "", size);
                    cache.sizes = None;
                    self.mark(cache);
                }
            }
        }
        let f = files.open.get_mut(&id).unwrap();
        f.used = Some(Instant::now());
        if let Some(layout) = f.layout.as_mut() {
            // What an earlier use looked at on disk is not known to be so any more; and what
            // reading the folder found for the saving thread (a copy a sync client made) is told.
            layout.forget_looked();
            if layout.take_wants() {
                self.note_plugin(plugin);
            }
        }
        f
    }

    /// A plugin's data file as it is on disk: its folder (disk.rs), or the one file of the old
    /// layout, which the first save writes as a folder; then `changed` is unknown, and the file
    /// is marked so that save comes soon.
    fn read_data(&self, plugin: &str) -> File {
        let dir = self.path(Doc::Data, plugin);
        let old = self.old_path(plugin);
        let writable = self.read_only().is_none();
        let is_dir = match std::fs::metadata(&dir) {
            Ok(m) => m.is_dir(),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => false,
            Err(e) => {
                let why = format!("{} cannot be read ({e})", dir.display());
                log::warn!("{why}");
                return File { unreadable: Some(why), tried: Some(Instant::now()), ..File::default() };
            }
        };
        if is_dir {
            // Only `@meta` now; each key when it is first needed (`File::ensure`).
            let (layout, meta) = disk::Layout::open(&dir, writable);
            let newer = meta.get("format").and_then(Value::as_u64).is_some_and(|f| f > READS);
            let mut map = Map::new();
            if !meta.is_empty() {
                map.insert(META.to_string(), Value::Object(meta));
            }
            // A save that put the folder in place was cut off before it set the old file aside
            // (not in a folder a later Glyx wrote: it may read that file its own way).
            if writable && !newer && old.is_file() {
                let _ = std::fs::rename(&old, kept_path(&old));
            }
            return File { map, layout: Some(layout), changed: Some(HashSet::new()), ..File::default() };
        }
        // The old layout's one file: written as a folder by the first save, which then sets this
        // file aside. Not when it could not be read: that save would set aside the user's data
        // and leave an empty folder in its place.
        let mut file = self.read_file(Doc::Data, plugin);
        if file.unreadable.is_none() && old.is_file() {
            self.mark(&mut file);
        }
        file
    }

    /// A single file of `plugin` (a cache, a trash, a data file of the old layout) as it is on
    /// disk: empty when it is not there; `unreadable` when it is there but cannot be read now.
    fn read_file(&self, doc: Doc, plugin: &str) -> File {
        let path = if doc == Doc::Data { self.old_path(plugin) } else { self.path(doc, plugin) };
        // Taken before the read: a file replaced in between is then read again, not missed.
        let seen = disk::stamp(&path).ok();
        match self.read(&path, doc) {
            Ok(map) => File { map, seen, ..File::default() },
            Err(why) => {
                log::warn!("{why}; not written until it can be read");
                File { unreadable: Some(why), tried: Some(Instant::now()), ..File::default() }
            }
        }
    }

    /// Reads a file that could not be read before, at most every `RETRY` (`now`: whatever the
    /// time). Once it reads, it takes the place of what was in memory: nothing of it was saved.
    /// A cache keeps the entries written meanwhile; they are newer.
    fn reread(&self, doc: Doc, plugin: &str, f: &mut File, now: bool) {
        if f.unreadable.is_none() || (!now && f.tried.is_some_and(|t| t.elapsed() < RETRY)) {
            return;
        }
        f.tried = Some(Instant::now());
        let mut fresh = if doc == Doc::Data { self.read_data(plugin) } else { self.read_file(doc, plugin) };
        if fresh.unreadable.is_some() {
            f.unreadable = fresh.unreadable;
            return;
        }
        if doc == Doc::Data && fresh.map.get(META).and_then(|m| m.get("format")).and_then(Value::as_u64).is_some_and(|v| v > READS) {
            self.newer.lock().unwrap().insert(plugin.to_string());
        }
        if doc == Doc::Cache {
            for (k, v) in std::mem::take(&mut f.map) {
                if k != META {
                    fresh.map.insert(k, v);
                }
            }
            if f.dirty.is_some() {
                self.mark(&mut fresh);
            }
        }
        fresh.used = f.used;
        *f = fresh;
    }

    /// A single JSON file; empty when it is not there; Err, with why, when it is there but
    /// cannot be read now.
    fn read(&self, path: &Path, doc: Doc) -> Result<Map<String, Value>, String> {
        let Some(bytes) = crate::files::read_opt(path).map_err(|e| format!("{} cannot be read ({e})", path.display()))? else { return Ok(Map::new()) };
        let mut map: Map<String, Value> = match serde_json::from_slice(&bytes) {
            Ok(map) => map,
            Err(_) => {
                // A damaged file would be overwritten by the next save; keep it aside instead. A
                // damaged cache is only dropped: it is rebuilt. One set aside before stays. One
                // that cannot be set aside now (a scanner or a sync client holds it) cannot be
                // read either: no save goes over what may still be saved from it.
                if doc != Doc::Cache && self.read_only().is_none() && !crate::files::set_aside(path) {
                    return Err(format!("{} is damaged, and cannot be set aside now to keep it", path.display()));
                }
                Map::new()
            }
        };
        strip_lab(&mut map);
        Ok(map)
    }

    /// Whether a later Glyx wrote `plugin`'s data (as read so far).
    fn is_newer(&self, plugin: &str) -> bool {
        self.newer.lock().unwrap().contains(plugin)
    }

    /// Notes that a later Glyx wrote `plugin`'s data when its folder's `_meta.json`, read again
    /// after it could not be at first, says so. True when it did.
    fn sync_newer(&self, plugin: &str, f: &File) -> bool {
        if !f.layout.as_ref().is_some_and(disk::Layout::is_newer) {
            return false;
        }
        if self.newer.lock().unwrap().insert(plugin.to_string()) {
            log::warn!("the data of {plugin} was saved by a newer version of Glyx: read only");
        }
        true
    }

    /// Plugin ids are validated to `[a-z0-9.-]`, so they are safe as file names. A plugin's data
    /// is a folder (disk.rs), its cache and trash one file each.
    fn path(&self, doc: Doc, plugin: &str) -> PathBuf {
        match doc {
            Doc::Data => self.root.join(doc.dir()).join(plugin),
            _ => self.root.join(doc.dir()).join(format!("{plugin}.json")),
        }
    }

    /// A plugin's data file of the old layout, one file (disk.rs).
    fn old_path(&self, plugin: &str) -> PathBuf {
        self.root.join(Doc::Data.dir()).join(format!("{plugin}.json"))
    }

    /// Whether `doc` of `plugin` is on disk: for its data, the folder or the old file.
    fn on_disk(&self, doc: Doc, plugin: &str) -> bool {
        match doc {
            Doc::Data => self.path(doc, plugin).is_dir() || self.old_path(plugin).is_file(),
            _ => self.path(doc, plugin).is_file(),
        }
    }

    /// Deletes `doc` of `plugin` from disk: for its data, the folder and the old file.
    fn remove_doc(&self, doc: Doc, plugin: &str) -> CallResult<()> {
        if doc == Doc::Data {
            match std::fs::remove_dir_all(self.path(doc, plugin)) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(CallError::internal(format!("cannot delete: {e}"))),
                _ => {}
            }
            return remove_file(&self.old_path(plugin));
        }
        remove_file(&self.path(doc, plugin))
    }

    /// A batched write: saved by the thread `start` began, or by `flush`.
    fn mark(&self, f: &mut File) {
        let now = Instant::now();
        f.dirty = Some(Dirty { first: f.dirty.map_or(now, |d| d.first), last: now });
        self.poke();
    }

    /// Saves the file's map now; the file is then clean. An empty trash or cache leaves no file;
    /// a data file writes the files of the keys that changed (`save_data`).
    fn save_now(&self, doc: Doc, plugin: &str, f: &mut File) -> CallResult<()> {
        // A later Glyx's data (and its trash) is only read; a cache can be rebuilt either way.
        if doc != Doc::Cache && self.is_newer(plugin) {
            return Err(CallError::new(Code::ReadOnly, NEWER_FORMAT));
        }
        self.reread(doc, plugin, f, true);
        if let Some(why) = &f.unreadable {
            return Err(unreadable_error(why));
        }
        self.keep_old_data();
        // Held through the write: the folder does not turn read-only halfway (locations.rs).
        let _writing = crate::locations::writing(&self.path(doc, plugin))?;
        let io = |e: std::io::Error| CallError::internal(format!("storage write failed: {e}"));
        if doc == Doc::Data {
            // The keys this save writes, for who syncs them (remote.rs): none named when not known.
            let keys: Vec<String> = f.changed.as_ref().map(|c| c.iter().flatten().cloned().collect()).unwrap_or_default();
            let saved = self.save_data(plugin, f);
            if saved.is_ok() {
                if let Some(told) = self.saved.get() {
                    told(plugin, &keys);
                }
            }
            // `_meta.json` read again on the way (it could not be at first) says a later Glyx
            // wrote the folder: said as such, not as a failed write.
            if self.sync_newer(plugin, f) {
                return Err(CallError::new(Code::ReadOnly, NEWER_FORMAT));
            }
            // Something in the folder waits to be taken in (`_meta.json` changed outside).
            if f.layout.as_mut().is_some_and(disk::Layout::take_wants) {
                self.note_plugin(plugin);
            }
            saved.map_err(io)?;
        } else if f.map.is_empty() {
            remove_file(&self.path(doc, plugin))?;
            f.seen = Some(None);
        } else {
            let encoded = serde_json::to_vec(&f.map).or_internal()?;
            let dir = self.root.join(doc.dir());
            std::fs::create_dir_all(&dir).map_err(io)?;
            // A cache is read again from its source when lost (a damaged one is dropped, `read`).
            let write = if doc == Doc::Cache { crate::files::write_replace_unsynced } else { crate::files::write_replace };
            write(&self.path(doc, plugin), &encoded).map_err(io)?;
            f.seen = disk::stamp(&self.path(doc, plugin)).ok();
        }
        f.dirty = None;
        Ok(())
    }

    /// Writes a data file to its folder (disk.rs): only the keys that changed, or that differ
    /// from what was read or written when that is not known. The first save of a plugin whose
    /// data is the one file of the old layout (or none yet) writes the whole folder aside and
    /// puts it in place at once, then keeps the old file as `<plugin>.json.v2`. A save that
    /// fails keeps what it meant to write for the next one.
    fn save_data(&self, plugin: &str, f: &mut File) -> std::io::Result<()> {
        let dir = self.path(Doc::Data, plugin);
        // The form each state's keys are written in (pack.rs), as the plugin declares them now.
        let rules = pack::rules(&self.decls_of(plugin, &f.map));
        if !rules.is_empty() && f.map.get(META).and_then(|m| m.get("format")).and_then(Value::as_u64).unwrap_or(0) < PACKED {
            meta(&mut f.map).insert("format".into(), json!(PACKED));
            if let Some(changed) = f.changed.as_mut() {
                changed.insert(None);
            }
        }
        let Some(layout) = f.layout.as_mut() else {
            // `~` is never in a plugin id, so this is never a plugin's folder.
            let tmp = self.root.join(Doc::Data.dir()).join(format!("{plugin}~new"));
            let _ = std::fs::remove_dir_all(&tmp);
            let mut layout = disk::Layout::fresh(&tmp);
            layout.rules = rules;
            layout.save(&mut f.map, None)?;
            std::fs::rename(&tmp, &dir)?;
            layout.dir = dir;
            // The folder is in place and holds everything: from now on saves go to it, whatever
            // becomes of the old file. Left as it was, every later save would write the whole
            // folder again and fail on it being there.
            f.layout = Some(layout);
            f.changed = Some(HashSet::new());
            // One another program holds now (an antivirus, a sync) is set aside by `read_data`
            // the next time the folder is read; the folder is read first, so nothing is lost.
            let old = self.old_path(plugin);
            if old.is_file() {
                if let Err(e) = std::fs::rename(&old, kept_path(&old)) {
                    log::warn!("cannot set {} aside ({e}); tried again when its folder is next read", old.display());
                }
            }
            return Ok(());
        };
        layout.rules = rules;
        if f.changed.is_none() {
            layout.ensure_all(&mut f.map);
        }
        // Not known which keys changed, and not all could be read: every key read is compared,
        // and what could not be read stays as it is on disk, without blocking the rest.
        let known = (f.changed.is_none() && !layout.is_all()).then(|| layout.known(&f.map));
        layout.save(&mut f.map, f.changed.as_ref().or(known.as_ref()))?;
        f.changed = Some(HashSet::new());
        Ok(())
    }

    fn save(&self, doc: Doc, plugin: &str, f: &mut File) -> CallResult<()> {
        self.save_now(doc, plugin, f)
    }

    /// Before the first write of a data folder an older Glyx used, a copy of what it wrote: when a
    /// `data\*.json` has no `@meta.format` (or a lower one), or a plugin's folder a lower one in its
    /// `_meta.json`, every file and plugin folder of `data\` goes to `data.bak-<stamp>\`
    /// (docs/widget-data.md §9.5), as it was before this Glyx changed any. Once per data folder and
    /// format: `state\data-bak.json` says which format was looked at (and by which version), so a
    /// later Glyx with a higher FORMAT looks again and keeps a copy of what this one wrote; a mark
    /// without one was written by a Glyx of format 2. Never deleted by Glyx (Settings › Data &
    /// backups › Folders has a row for it). The cache and the trash, which an older Glyx never had,
    /// stay out of it. Called under the store's lock, so no write of this store comes first; a copy
    /// that fails is tried again the next time Glyx starts.
    fn keep_old_data(&self) {
        if self.old_data.load(Ordering::SeqCst) || self.read_only().is_some() {
            return;
        }
        self.old_data.store(true, Ordering::SeqCst);
        let mark = self.root.join("state").join(OLD_DATA_MARK);
        match crate::files::read_opt(&mark) {
            Ok(Some(b)) => {
                let looked = serde_json::from_slice::<Value>(&b).ok().map(|v| v.get("format").and_then(Value::as_u64).unwrap_or(2));
                if looked.is_some_and(|f| f >= FORMAT) {
                    return;
                }
            }
            Ok(None) => {}
            Err(e) => {
                // Not known whether a copy was made: none now, rather than one at every start.
                log::warn!("cannot read {OLD_DATA_MARK}: {e}");
                return;
            }
        }
        let dir = self.root.join(Doc::Data.dir());
        let entries: Vec<PathBuf> = std::fs::read_dir(&dir).map(|rd| rd.flatten().map(|e| e.path()).collect()).unwrap_or_default();
        let format_of = |p: &Path| std::fs::read(p).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).map(|v| v.get(META).and_then(|m| m.get("format")).and_then(Value::as_u64));
        let is_folder = |p: &PathBuf| p.is_dir() && p.file_name().is_some_and(|n| crate::plugins::valid_id(&n.to_string_lossy()));
        let old = |p: &PathBuf| {
            if is_folder(p) {
                // A folder's `_meta.json` holds `@meta` without its own name.
                let meta = std::fs::read(p.join(disk::META_FILE)).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok());
                return meta.and_then(|m| m.get("format").and_then(Value::as_u64)).is_some_and(|f| f < FORMAT);
            }
            let plugin = p.is_file() && p.extension().is_some_and(|x| x == "json") && p.file_stem().is_some_and(|n| n != "overlay");
            plugin && format_of(p).is_some_and(|f| f.is_none_or(|f| f < FORMAT))
        };
        let mut note = json!({ "checked": now_ms(), "format": FORMAT, "version": env!("CARGO_PKG_VERSION") });
        if entries.iter().any(old) {
            let name = format!("{OLD_DATA_PREFIX}{}", crate::stamp::utc_stamp(SystemTime::now()));
            let to = self.root.join(&name);
            let copied = std::fs::create_dir_all(&to).and_then(|_| {
                entries.iter().filter(|p| p.is_file() || is_folder(p)).try_for_each(|p| crate::locations::copy_all(p, &to.join(p.file_name().unwrap_or_default())))
            });
            if let Err(e) = copied {
                log::error!("cannot copy the data an older Glyx wrote to {name}: {e}");
                let _ = std::fs::remove_dir_all(&to);
                return;
            }
            note["copy"] = json!(name);
        }
        let saved = std::fs::create_dir_all(self.root.join("state")).and_then(|_| crate::files::write_replace(&mark, note.to_string().as_bytes()));
        if let Err(e) = saved {
            log::error!("cannot save {OLD_DATA_MARK}: {e}");
        }
    }

    /// The daily cut of declared states by `maxAge` and `max` (docs/widget-data.md §5.3.6): items
    /// past their age go even when no page writes the key. Only keys whose items have times (a
    /// page read or wrote them since states were declared); never `kind: "user"`. Nothing while
    /// the folder is read-only. Returns the keys cut with their new revision, for the pages.
    pub fn expire(&self, plugin: &str, decls: &[Decl], now: u64) -> Vec<(String, Written)> {
        let cut: Vec<&Decl> = decls.iter().filter(|d| d.kind != Kind::User && d.shape.has_items() && (d.max_age.is_some() || d.max.is_some())).collect();
        if cut.is_empty() || self.read_only().is_some() {
            return Vec::new();
        }
        let slot = self.slot(plugin);
        let mut files = slot.lock().unwrap();
        let exists = |files: &Files, doc: Doc| files.open.contains_key(&(doc, plugin.to_string())) || self.on_disk(doc, plugin);
        let mut out = Vec::new();
        for doc in [Doc::Data, Doc::Cache] {
            if !exists(&files, doc) {
                continue;
            }
            let f = self.file(&mut files, doc, plugin);
            let keys: Vec<String> = f.map.keys().filter(|k| !k.starts_with('@') || k.starts_with("@w/")).cloned().collect();
            let mut changed = false;
            for key in keys {
                let (scope, own) = match key.strip_prefix("@w/").and_then(|r| r.split_once('/')) {
                    Some((_, own)) => (Scope::Widget, own),
                    None => (Scope::Plugin, key.as_str()),
                };
                let in_doc = |d: &Decl| (d.kind == Kind::Cache) == (doc == Doc::Cache);
                let Some(decl) = cut.iter().find(|d| d.scope == scope && in_doc(d) && d.matches(own)) else { continue };
                // Not stamped yet: its items' times are not known (§5.3.6).
                let Some(mut at) = f.map.get(&at_key(&key)).and_then(Value::as_object).cloned() else { continue };
                let Some(mut value) = f.map.get(&key).filter(|v| !v.is_null()).cloned() else { continue };
                let n = at.len();
                if prune(decl, &mut value, &mut at, n, now).is_err() || at.len() == n {
                    continue;
                }
                f.map.insert(key.clone(), value.clone());
                f.map.insert(at_key(&key), Value::Object(at));
                let (v, rev, epoch) = revision(&mut f.map, &key);
                meta(&mut f.map)["rev"][&key] = json!(rev + 1);
                out.push((key, Written { rev: rev + 1, epoch, value, v }));
                changed = true;
            }
            if changed {
                self.mark(f);
            }
        }
        out
    }
}

/// The groups on disk (disk.rs) of the entries `keys`.
fn groups_of(keys: &[String]) -> HashSet<String> {
    keys.iter().filter_map(|k| disk::group_of(k)).map(str::to_string).collect()
}

/// Which file a key of the old `storage.*` / `cache.*` calls is in.
fn doc_of(key: &str) -> Doc {
    if key.starts_with("@cache/") { Doc::Cache } else { Doc::Data }
}

/// Whether `key` is one widget's own: its keys, their item times, its `host.cache` entries, and
/// the entries of its sources it keeps for itself (`@src/<source>/<key>~<id>[/<part>]`,
/// svc/source.rs).
fn of_widget(key: &str, id: &str) -> bool {
    let key = key.strip_prefix("@at/").unwrap_or(key);
    let key = key.strip_prefix("@import/").unwrap_or(key);
    let src = || {
        let (_, rest) = key.strip_prefix("@src/")?.split_once('/')?;
        let (_, owner) = rest.split_once('/').map_or(rest, |(k, _)| k).split_once('~')?;
        Some(owner == id)
    };
    ["@w/", "@cache/"].iter().any(|p| key.strip_prefix(p).and_then(|r| r.strip_prefix(id)).is_some_and(|r| r.starts_with('/'))) || src() == Some(true)
}

/// What a write is told while the file holding its key could not be read (READ_ONLY: the card
/// says it as it is, and the next write tries again).
fn unreadable_error(why: &str) -> CallError {
    CallError::new(Code::ReadOnly, format!("Glyx cannot read this saved data right now ({why}), so it is not changed and nothing in it is lost. Try again in a moment."))
}

fn remove_file(path: &std::path::Path) -> CallResult<()> {
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(CallError::internal(format!("cannot delete: {e}"))),
        _ => Ok(()),
    }
}

/// The plugins with a file in `dir`.
fn list_plugins(dir: &std::path::Path) -> Vec<String> {
    let Ok(rd) = std::fs::read_dir(dir) else { return Vec::new() };
    rd.flatten().filter_map(|e| e.file_name().to_string_lossy().strip_suffix(".json").map(str::to_string)).filter(|p| crate::plugins::valid_id(p)).collect()
}

/// The plugins with a data folder in `dir` (disk.rs).
fn list_folders(dir: &std::path::Path) -> Vec<String> {
    let Ok(rd) = std::fs::read_dir(dir) else { return Vec::new() };
    rd.flatten().filter(|e| e.path().is_dir()).map(|e| e.file_name().to_string_lossy().to_string()).filter(|n| crate::plugins::valid_id(n)).collect()
}

/// Where a data file of the old layout is kept once its folder is in place.
fn kept_path(old: &Path) -> PathBuf {
    let mut p = old.as_os_str().to_owned();
    p.push(".v2");
    PathBuf::from(p)
}

/// Widget lab previews wrote into a plugin's store before they had their own; dropped on read,
/// and by the next save.
fn strip_lab(map: &mut Map<String, Value>) {
    map.retain(|k, _| !k.starts_with("@cache/lab~") && !k.starts_with("@w/lab~") && !k.starts_with("@at/@w/lab~"));
}

/// Drops the widgets in a trash for 7 days, then the oldest while it is past its size (but
/// never `keep`, the one just put there). One holding what the user made (`user`; true when an
/// older Glyx did not say) stays its 7 days even past the size: the trash is the only copy of
/// it, and Undo must bring it back whole. Returns whether any went.
fn purge_trash(m: &mut Map<String, Value>, now: u64, keep: &str) -> bool {
    let n = m.len();
    let at = |e: &Value| e.get("at").and_then(Value::as_u64).unwrap_or(0);
    let user = |e: &Value| e.get("user").and_then(Value::as_bool).unwrap_or(true);
    m.retain(|id, e| id == keep || at(e) + TRASH_MS > now);
    let mut size = 2 + m.iter().map(|(id, e)| entry_bytes(id, Some(e))).sum::<usize>();
    while size > TRASH_BYTES {
        let Some(oldest) = m.iter().filter(|(id, e)| *id != keep && !user(e)).min_by_key(|(_, e)| at(e)).map(|(id, _)| id.clone()) else {
            log::warn!("a trash holds {size} bytes, past its {TRASH_BYTES}, of what the user made: kept for its 7 days");
            break;
        };
        let gone = m.shift_remove(&oldest);
        size = size.saturating_sub(entry_bytes(&oldest, gone.as_ref()));
    }
    m.len() != n
}

/// Makes a cache file of `size` bytes that grew past 4 MB smaller than 3 MB, the entries
/// written longest ago going first (a `host.cache` entry by its `at`, a source's by its `used`,
/// a state by `@meta.used`), never `keep`. Their revisions stay in `@meta`, which never go down.
/// Returns whether any went.
fn evict(m: &mut Map<String, Value>, keep: &str, mut size: usize) -> bool {
    if size <= CACHE_BYTES {
        return false;
    }
    let used = m.get(META).and_then(|m| m.get("used")).cloned().unwrap_or(Value::Null);
    let mut old: Vec<(u64, String)> = m
        .iter()
        .filter(|(k, _)| *k != META && !k.starts_with("@at/") && *k != keep)
        .map(|(k, v)| {
            let at = if k.starts_with("@cache/") { v.get("at") } else if k.starts_with("@src/") { v.get("used") } else { used.get(k) };
            (at.and_then(Value::as_u64).unwrap_or(0), k.clone())
        })
        .collect();
    old.sort();
    for (_, k) in old {
        if size <= CACHE_KEEP {
            break;
        }
        for k in [k.clone(), at_key(&k)] {
            if let Some(v) = m.shift_remove(&k) {
                size = size.saturating_sub(k.len() + 4 + bytes(Some(&v)));
            }
        }
        if let Some(u) = m.get_mut(META).and_then(|m| m.get_mut("used")).and_then(Value::as_object_mut) {
            u.shift_remove(&k);
        }
    }
    true
}
