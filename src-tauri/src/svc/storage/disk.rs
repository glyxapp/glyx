//! How a plugin's data file is laid out on disk (docs/widget-data.md §5.3.7): a folder
//! `data\<plugin>\`. In memory it is one map (`File::map`), as before; on disk each key is a
//! *group*: the key with its item times (`@at/<key>`), what an import left waiting for it
//! (`@import/<key>`, `@import/@at/<key>`) and its revision and data version from `@meta`, so the
//! value and the revision a page compares it by are always written together.
//!
//! - A small group (under `SMALL` encoded) lives in one of `SHARDS` shared files `s_NN.json`,
//!   chosen by its key's hash: a plugin with thousands of small keys keeps a few dozen files,
//!   not thousands.
//! - A larger one has a file of its own, `k_<key>.json` (bytes outside `[a-z0-9.-]` as `_xx`, so
//!   `Note` and `note` are two files on a disk that ignores case, and no name is a device such as
//!   `con`; a long key by its hash, `h_<hash>.json`).
//! - In a file of its own, an entry over `CHUNK_OVER` (a big map, set or list) is split into
//!   pieces `<stem>~<hash>.json` named by their content, cut where the content says (a key, or an
//!   element's hash), so changing one item writes the piece it is in, not the whole value. The
//!   group's file lists its pieces; new pieces are written before it and old ones deleted after,
//!   so the group's file always names pieces that are there.
//! - `_meta.json` holds the rest of `@meta` (format, epoch, declarations, the keys widgets use).
//!
//! Every group written carries `at`, a time that only goes up: when a save is cut off while a
//! group moves between its own file and a shard, both copies may be there, and the later wins.
//!
//! Groups are read when first needed (`Layout::ensure`); what was never read is only listed, with
//! its size. A data file of the old layout, `data\<plugin>.json`, is read whole and written as a
//! folder by the first save (`Storage::save_data`).
//!
//! The folder may be one a sync client shares with another computer (Settings › Folders), so a
//! file can change behind this store. Each file read or written is remembered as it was on disk
//! (`Seen`: its size, its time, which file it is, a fingerprint of its bytes), and no save
//! replaces a file that is no longer that (`save`): what it holds now is taken in first
//! (`look.rs`, `outside.rs`). A
//! `.json` file that starts like one of these but does not carry the exact name is a copy a sync
//! client made when two computers wrote the same file: never a group's file (`copies`).

mod look;

pub(super) use look::{Changed, CopyOf};

use std::collections::{BTreeSet, HashMap, HashSet};
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use super::META;
// Each file through a `.tmp` beside it, renamed over it once its bytes are on the disk.
use crate::files::write_replace;

/// The file of what `@meta` keeps for the whole plugin.
pub(super) const META_FILE: &str = "_meta.json";
/// Shared files for the small groups.
pub(super) const SHARDS: u32 = 32;
/// A group encoded under this lives in a shard.
pub(super) const SMALL: usize = 4 * 1024;
/// An entry of a group of its own encoded over this is split into pieces of about
/// `PIECE_MIN`..`PIECE_MAX`.
pub(super) const CHUNK_OVER: usize = 64 * 1024;
const PIECE_MIN: usize = 16 * 1024;
const PIECE_MAX: usize = 64 * 1024;
/// A key's file name longer than this is named by the key's hash.
const NAME_MAX: usize = 120;
/// The fields of `@meta` that are by key, kept in each key's group.
/// `gone`: the items deleted of the key; `t`: when the key last changed (write.rs, remote.rs);
/// `pos`: the places of a list's items (order.rs); `col`: the collection a page set (remote.rs).
pub(super) const BY_KEY: [&str; 6] = ["rev", "v", "gone", "t", "pos", "col"];

/// The key a map entry belongs to: itself, or the key of an item-times or holding entry. None
/// for `@meta`, which has a file of its own.
pub(super) fn group_of(k: &str) -> Option<&str> {
    if k == META {
        return None;
    }
    let mut k = k;
    loop {
        match k.strip_prefix("@at/").or_else(|| k.strip_prefix("@import/")) {
            Some(rest) if !rest.is_empty() => k = rest,
            _ => return Some(k),
        }
    }
}

/// The file of group `g` when it has one of its own.
pub(super) fn file_name(g: &str) -> String {
    let mut out = String::from("k_");
    for b in g.bytes() {
        if b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-' {
            out.push(b as char);
        } else {
            out.push_str(&format!("_{b:02x}"));
        }
    }
    if out.len() > NAME_MAX {
        out = format!("h_{}", hex(&Sha256::digest(g.as_bytes())[..16]));
    }
    out.push_str(".json");
    out
}

/// The shard of group `g`.
pub(super) fn shard_of(g: &str) -> u32 {
    let h = Sha256::digest(g.as_bytes());
    u32::from_le_bytes([h[0], h[1], h[2], h[3]]) % SHARDS
}

pub(super) fn shard_name(n: u32) -> String {
    format!("s_{n:02}.json")
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|b| format!("{b:02x}")).collect()
}

/// A short fingerprint of some bytes, to tell what a save must write.
pub(super) fn fingerprint(b: &[u8]) -> u64 {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    b.hash(&mut h);
    h.finish()
}

/// What a file is on disk without reading it: its size, when it was last written, and which file
/// it is (`identity`); None when it is not there.
pub(super) type Stamp = Option<(u64, Option<SystemTime>, Option<u64>)>;

/// The stamp of the file at `path`. Something there that is not a file never equals a file's.
pub(super) fn stamp(path: &Path) -> std::io::Result<Stamp> {
    // Opened for no access at all: it asks nothing of what another program holds open.
    let mut open = std::fs::OpenOptions::new();
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // Any sharing; a folder opens too (FILE_FLAG_BACKUP_SEMANTICS).
        open.access_mode(0).share_mode(7).custom_flags(0x0200_0000);
    }
    #[cfg(not(windows))]
    open.read(true);
    match open.open(path) {
        Ok(f) => {
            let m = f.metadata()?;
            Ok(Some((if m.is_file() { m.len() } else { u64::MAX }, m.modified().ok(), identity(&f, &m))))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

/// When the file at `path` last changed on this disk: the later of its write time and the time
/// its record last changed (NTFS's change time, a Unix ctime). A sync client gives a file it
/// brings the time another computer wrote it, hours ago perhaps, but setting that time changes
/// the record, now. None when it cannot be told: nothing is taken for old then.
fn arrived(path: &Path) -> Option<SystemTime> {
    let f = std::fs::File::open(path).ok()?;
    let written = f.metadata().ok()?.modified().ok()?;
    Some(written.max(changed(&f)?))
}

#[cfg(windows)]
fn changed(f: &std::fs::File) -> Option<SystemTime> {
    use std::os::windows::io::AsRawHandle;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::Storage::FileSystem::{FileBasicInfo, GetFileInformationByHandleEx, FILE_BASIC_INFO};
    let mut info = FILE_BASIC_INFO::default();
    // SAFETY: the handle is the open file's for the whole call, and the struct, of the size
    // given, is ours to fill.
    unsafe { GetFileInformationByHandleEx(HANDLE(f.as_raw_handle()), FileBasicInfo, std::ptr::from_mut(&mut info).cast(), std::mem::size_of::<FILE_BASIC_INFO>() as u32) }.ok()?;
    // 100 ns steps since 1601.
    let since_1601 = Duration::from_nanos(u64::try_from(info.ChangeTime).ok()?.checked_mul(100)?);
    UNIX_EPOCH.checked_add(since_1601.checked_sub(Duration::from_secs(11_644_473_600))?)
}

#[cfg(unix)]
fn changed(f: &std::fs::File) -> Option<SystemTime> {
    use std::os::unix::fs::MetadataExt;
    let m = f.metadata().ok()?;
    UNIX_EPOCH.checked_add(Duration::new(u64::try_from(m.ctime()).ok()?, u32::try_from(m.ctime_nsec()).ok()?))
}

#[cfg(not(any(windows, unix)))]
fn changed(f: &std::fs::File) -> Option<SystemTime> {
    f.metadata().ok()?.modified().ok()
}

/// Which file an open file is on its volume (its file index; an inode elsewhere). A sync client
/// writes another computer's file beside the one here and renames it over it, as this store
/// does: the file then is another, whatever size and time it was given (a client keeps the other
/// computer's time, and a FAT or exFAT drive keeps times to 2 s or 10 ms). None: not known.
#[cfg(windows)]
fn identity(f: &std::fs::File, _: &std::fs::Metadata) -> Option<u64> {
    use std::os::windows::io::AsRawHandle;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::Storage::FileSystem::{GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION};
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: the handle is the open file's for the whole call, and the struct is ours to fill.
    unsafe { GetFileInformationByHandle(HANDLE(f.as_raw_handle()), &mut info) }.ok()?;
    Some((u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow))
}

#[cfg(not(windows))]
fn identity(_: &std::fs::File, m: &std::fs::Metadata) -> Option<u64> {
    use std::os::unix::fs::MetadataExt;
    Some(m.ino())
}

/// A file as this store last read or wrote it: what a look at the disk compares (its size, time
/// and identity), and a fingerprint of its bytes, which tells a file only touched from one that
/// changed.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Seen {
    len: u64,
    modified: Option<SystemTime>,
    id: Option<u64>,
    print: u64,
}

/// A file's bytes and what it is on disk, both through one handle so they go together; None only
/// when it is not there (as `files::read_opt`).
fn read_seen(path: &Path) -> std::io::Result<Option<(Vec<u8>, Seen)>> {
    use std::io::Read;
    let mut file = match std::fs::File::open(path) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e),
    };
    let meta = file.metadata()?;
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    file.read_to_end(&mut bytes)?;
    let seen = Seen { len: meta.len(), modified: meta.modified().ok(), id: identity(&file, &meta), print: fingerprint(&bytes) };
    Ok(Some((bytes, seen)))
}

/// What a `.json` file of the folder is, by its name alone.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Name {
    Meta,
    Shard(u32),
    /// A name `file_name` gives a key. Whether it is that key's file is known once it is read:
    /// its document names the key (`is_copy`).
    Own,
    /// Starts like a file of the store but is not named as one: a copy a sync client made when
    /// two computers wrote the same file (OneDrive `k_note-PC.json`, Dropbox `k_note (PC's
    /// conflicted copy 2026-11-24).json`, Google Drive `k_note (1).json`, Syncthing
    /// `k_note.sync-conflict-20261124-101500-ABCDEFG.json`).
    Copy,
    /// A piece (named by its content, so two computers never write two of one name), or a file
    /// that is not the store's.
    Other,
}

fn name_of(name: &str) -> Name {
    if !name.ends_with(".json") || name.contains('~') {
        Name::Other
    } else if name == META_FILE {
        Name::Meta
    } else if let Some(n) = (0..SHARDS).find(|n| shard_name(*n) == name) {
        Name::Shard(n)
    } else if key_of(name).is_some() || hashed(name) {
        Name::Own
    } else if ["s_", "k_", "h_", "_meta"].iter().any(|p| name.starts_with(p)) {
        Name::Copy
    } else {
        Name::Other
    }
}

/// The key a `k_….json` name spells, when `file_name` gives that key this very name.
fn key_of(name: &str) -> Option<String> {
    let stem = name.strip_prefix("k_")?.strip_suffix(".json")?;
    let bytes = stem.as_bytes();
    let mut key = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'_' {
            key.push(u8::from_str_radix(stem.get(i + 1..i + 3)?, 16).ok()?);
            i += 3;
        } else {
            key.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(key).ok().filter(|k| file_name(k) == name)
}

/// Whether `name` is one `file_name` gives a long key: `h_` and the 32 hex digits of its hash.
fn hashed(name: &str) -> bool {
    let hex = name.strip_prefix("h_").and_then(|r| r.strip_suffix(".json"));
    hex.is_some_and(|h| h.len() == 32 && h.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
}

/// Whether a group's document read from file `name` is not that file's own: it names another
/// key than the one the name is for (or none), so the file is a copy under another name.
fn is_copy(name: &str, doc: &Value) -> bool {
    doc.get("key").and_then(Value::as_str).is_none_or(|k| file_name(k) != name)
}

/// The files of a save that the caller looked at a moment ago, under the same lock: the save
/// does not ask the disk about them again.
#[derive(Debug, Default)]
enum Checked {
    #[default]
    Nothing,
    Files(HashSet<String>),
    All,
}

impl Checked {
    fn has(&self, name: &str) -> bool {
        match self {
            Checked::Nothing => false,
            Checked::Files(names) => names.contains(name),
            Checked::All => true,
        }
    }
}

/// A copy a sync client left in the folder, until what it holds is taken in and it is renamed.
#[derive(Debug, Default)]
struct Copied {
    /// What it holds is in memory; it is renamed once that is saved.
    taken: bool,
    /// When it was last tried and why it could not be read, so that is said once.
    tried: Option<Instant>,
    why: Option<String>,
}

/// Where a group read or written is on disk.
#[derive(Debug, Clone, PartialEq)]
pub(super) enum Place {
    /// In its own file, with the fingerprint of its content and its pieces.
    Own { print: u64, pieces: Vec<String> },
    /// In its shard, with the fingerprint of its content.
    Shard { print: u64 },
    /// Not on disk.
    None,
    /// Not known after a save that failed part way: the next save writes it, and clears the
    /// other place it may be in.
    Unknown,
}

/// A plugin's folder as this store knows it.
///
/// Only a file that is not there is absent. One that is there but cannot be read now (a cloud
/// file not downloaded yet, a file another program holds, a share gone away) leaves what it holds
/// unread: it is tried again at the next read or save, and no save writes anything it could hold
/// (its shard, its group) meanwhile, so nothing in it is lost. While the folder's list or
/// `_meta.json` cannot be read (`blocked`), nothing of it is read or written.
pub(super) struct Layout {
    pub dir: PathBuf,
    /// The files of groups of their own on disk, by name, with their size; and of shards.
    own: HashMap<String, u64>,
    shards: HashMap<u32, u64>,
    loaded_shards: HashSet<u32>,
    /// The own files read (their names), so what was never read can be counted.
    read_own: HashSet<String>,
    /// The groups read, or written, and where they are.
    places: HashMap<String, Place>,
    /// Every group was read.
    all: bool,
    meta_print: Option<u64>,
    /// The last `at` given, so the next is later.
    clock: u64,
    /// Files that could not be read as JSON are renamed `.damaged` when the folder takes writes.
    writable: bool,
    /// Why the folder's list or `_meta.json` could not be read.
    blocked: Option<String>,
    /// The files that are there but could not be read, by name, with why.
    bad: HashMap<String, String>,
    /// A group's copy in its shard while its own file, which may be later, could not be read.
    held: HashMap<String, Value>,
    /// Fields of a group this Glyx does not know (a later one wrote them), written back as read.
    extra: HashMap<String, Map<String, Value>>,
    /// `_meta.json` says a later Glyx wrote the folder (`@meta.format` above FORMAT): nothing in
    /// it is renamed, deleted or written.
    newer: bool,
    /// When a file that could not be read was last tried, by name ("" for the folder's list and
    /// `_meta.json`), so it is tried again at most every `retry`, not at every use under the lock.
    tried: HashMap<String, Instant>,
    retry: Duration,
    /// Pieces found missing (not there, rather than unreadable), with how many reads found them
    /// so and since when: one still missing after `MISSING_TRIES` reads and `MISSING_FOR` is given
    /// up and its entry dropped, so it does not block its key for ever.
    missing: HashMap<String, (u32, Instant)>,
    give_up: Duration,
    /// How long the group file must have been on this disk before a piece it names is given up.
    header_wait: Duration,
    /// How old a piece no group names must be, by `arrived`, before it goes (`STRAY_AGE`).
    stray_age: Duration,
    /// Each file read or written (`_meta.json`, a shard, a group's own file), by name, as it was
    /// on disk then; None when it was looked for and not there.
    seen: HashMap<String, Option<Seen>>,
    /// The `at` each group read or written carries: when it last changed, on whichever computer.
    ats: HashMap<String, u64>,
    /// The copies a sync client left in the folder, by name (see `Name::Copy`).
    copies: HashMap<String, Copied>,
    /// Something in the folder waits for `Storage::settle`: a copy found, or `_meta.json` changed
    /// outside when a save meant to write it.
    wants: bool,
    /// Groups gone from the disk whose revision stays in memory, so the next write of the key
    /// goes on above what a page has seen: not written until the key has a value again.
    floors: HashSet<String>,
    /// See `Checked`.
    checked: Checked,
    /// The pieces this store deleted since it was opened (a part of a value it changed, which a
    /// new piece holds now). Another computer's copy of the group may still name one: that part
    /// it did not change, so it is taken without it (`partial`).
    dropped: HashSet<String>,
    /// The group files (a key's own, or a copy of one) last read without some of the pieces they
    /// name, which are this store's dropped ones or long missing: what they hold merges into the
    /// group in memory, and never takes its place.
    partial: HashSet<String>,
    /// The states of the plugin that are not stored plain, as its store gives them before a
    /// save (pack.rs): a key of one is written in that form, in a file of its own.
    pub rules: super::pack::Rules,
    /// The form each file read or written was found in or given (pack.rs `How::tag`).
    found: HashMap<String, u8>,
    /// How many times the disk was asked what a file is (`stat`), and how many files of the
    /// folder were read (`read_json`), for the tests to count.
    #[cfg(test)]
    counts: (usize, usize),
}

/// A missing piece is given up after this many reads found it missing, over at least
/// `MISSING_FOR` (a read of a file that failed comes at most every `RETRY`).
const MISSING_TRIES: u32 = 3;
const MISSING_FOR: Duration = Duration::from_secs(60);
/// A piece missing from a file another computer wrote waits this many times longer.
const OUTSIDE_WAIT: u32 = 10;
/// And a piece is given up only once the group naming it has been here this long (`arrived`): a
/// sync paused half-way (Wi-Fi, a lid closed) brings the rest hours later.
const HEADER_WAIT: Duration = Duration::from_secs(24 * 3600);

/// The fields of a group's document this Glyx writes.
const GROUP_FIELDS: [&str; 10] = ["key", "entries", "rev", "v", "gone", "t", "pos", "col", "at", "pieces"];

/// A piece no group names is deleted only once it is this old, and has been nobody's this long
/// for this store: a sync may still be bringing the group that names it, and a client keeps the
/// time another computer wrote a file, so a piece just come can look hours old.
const STRAY_AGE: std::time::Duration = std::time::Duration::from_secs(3600);

impl Layout {
    /// A folder as it is on disk: listed, `_meta.json` read (returned, without the fields by
    /// key), no group read yet.
    pub fn open(dir: &Path, writable: bool) -> (Self, Map<String, Value>) {
        let mut me = Layout::empty(dir, writable);
        let meta = me.list().unwrap_or_default();
        (me, meta)
    }

    fn empty(dir: &Path, writable: bool) -> Self {
        Layout {
            dir: dir.to_path_buf(),
            own: HashMap::new(),
            shards: HashMap::new(),
            loaded_shards: HashSet::new(),
            read_own: HashSet::new(),
            places: HashMap::new(),
            all: false,
            meta_print: None,
            clock: 0,
            writable,
            blocked: None,
            bad: HashMap::new(),
            held: HashMap::new(),
            extra: HashMap::new(),
            newer: false,
            tried: HashMap::new(),
            retry: super::RETRY,
            missing: HashMap::new(),
            give_up: MISSING_FOR,
            header_wait: HEADER_WAIT,
            stray_age: STRAY_AGE,
            seen: HashMap::new(),
            ats: HashMap::new(),
            copies: HashMap::new(),
            wants: false,
            floors: HashSet::new(),
            checked: Checked::Nothing,
            dropped: HashSet::new(),
            partial: HashSet::new(),
            rules: Vec::new(),
            found: HashMap::new(),
            #[cfg(test)]
            counts: (0, 0),
        }
    }

    /// An empty folder about to be written whole (the first save of a plugin).
    pub fn fresh(dir: &Path) -> Self {
        Layout { loaded_shards: (0..SHARDS).collect(), all: true, checked: Checked::All, ..Layout::empty(dir, true) }
    }

    /// The `.json` files of the folder that may be the store's, with their size; none when the
    /// folder is not there.
    fn names(&self) -> std::io::Result<Vec<(String, u64)>> {
        let mut out = Vec::new();
        let rd = match std::fs::read_dir(&self.dir) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(out),
            r => r?,
        };
        for e in rd {
            let e = e?;
            let name = e.file_name().to_string_lossy().to_string();
            if name_of(&name) != Name::Other {
                out.push((name, e.metadata()?.len()));
            }
        }
        Ok(out)
    }

    /// Lists the folder and reads `_meta.json`; None (and `blocked`) when either cannot be read.
    fn list(&mut self) -> Option<Map<String, Value>> {
        let listed = match self.names() {
            Ok(l) => l,
            Err(e) => return self.block(format!("{} cannot be listed ({e})", self.dir.display())),
        };
        let meta = match self.read_doc(META_FILE) {
            Ok(m) => m.and_then(|v| v.as_object().cloned()).unwrap_or_default(),
            Err(why) => return self.block(why),
        };
        let (mut own, mut shards) = (HashMap::new(), HashMap::new());
        for (name, size) in listed {
            match name_of(&name) {
                Name::Shard(n) => {
                    shards.insert(n, size);
                }
                Name::Own => {
                    own.insert(name, size);
                }
                Name::Copy => self.copy_found(&name),
                Name::Meta | Name::Other => {}
            }
        }
        self.own = own;
        self.shards = shards;
        self.blocked = None;
        self.newer = meta.get("format").and_then(Value::as_u64).is_some_and(|f| f > super::READS);
        self.meta_print = (!meta.is_empty()).then(|| fingerprint(&serde_json::to_vec(&meta).unwrap_or_default()));
        Some(meta)
    }

    fn block(&mut self, why: String) -> Option<Map<String, Value>> {
        if self.blocked.as_deref() != Some(why.as_str()) {
            log::warn!("{why}; its data is not read or written until it can be read");
        }
        self.blocked = Some(why);
        self.tried.insert(String::new(), Instant::now());
        None
    }

    /// Whether file `name` ("" for the folder's list and `_meta.json`) could not be read and was
    /// tried less than `retry` ago: it is not tried again yet.
    fn waits(&self, name: &str) -> bool {
        let failed = if name.is_empty() { self.blocked.is_some() } else { self.bad.contains_key(name) };
        failed && self.tried.get(name).is_some_and(|t| t.elapsed() < self.retry)
    }

    /// How often what could not be read is tried again (tests).
    #[cfg(test)]
    pub fn set_retry(&mut self, d: Duration) {
        self.retry = d;
    }

    /// How long a missing piece is waited for, and its group file must have been here (tests).
    #[cfg(test)]
    pub fn set_give_up(&mut self, d: Duration, header_wait: Duration) {
        (self.give_up, self.header_wait) = (d, header_wait);
    }

    /// How long a piece no group names is kept here before it goes (tests).
    #[cfg(test)]
    pub fn set_stray_age(&mut self, d: Duration) {
        self.stray_age = d;
    }

    /// Why the folder's list or `_meta.json` cannot be read now, so nothing of it is known, not
    /// even its epoch.
    pub fn blocked(&self) -> Option<&str> {
        self.blocked.as_deref()
    }

    /// `_meta.json`, as last read, says a later Glyx wrote the folder.
    pub fn is_newer(&self) -> bool {
        self.newer
    }

    /// The groups a save compares with what was read or written when it is not known which
    /// changed and not every group could be read: those read (or written), those `map` holds,
    /// and `@meta` (None). What could not be read is left as it is on disk, and blocks no other.
    pub fn known(&self, map: &Map<String, Value>) -> HashSet<Option<String>> {
        let mut out: HashSet<Option<String>> = self.places.keys().cloned().map(Some).collect();
        out.extend(map.keys().filter_map(|k| group_of(k)).map(|g| Some(g.to_string())));
        let meta = map.get(META);
        for field in BY_KEY {
            out.extend(meta.and_then(|m| m.get(field)).and_then(Value::as_object).into_iter().flatten().map(|(k, _)| Some(group_of(k).unwrap_or(k).to_string())));
        }
        out.insert(None);
        out
    }

    /// Lists the folder again after it could not be: true once it reads, its `@meta` in `map`.
    fn retry(&mut self, map: &mut Map<String, Value>) -> bool {
        if self.blocked.is_none() {
            return true;
        }
        if self.waits("") {
            return false;
        }
        match self.list() {
            Some(meta) => {
                if !meta.is_empty() {
                    map.insert(META.to_string(), Value::Object(meta));
                }
                true
            }
            None => false,
        }
    }

    /// Whether the folder may be changed beyond writing what was read: setting aside a damaged
    /// file, dropping a stray piece. Never when a later Glyx wrote it.
    fn may_tidy(&self) -> bool {
        self.writable && !self.newer
    }

    pub fn is_all(&self) -> bool {
        self.all
    }

    /// Why what this store holds of `keys` is not all known now: a file that holds them is there
    /// but could not be read. None when they were read.
    pub fn unreadable<'a>(&self, keys: impl IntoIterator<Item = &'a str>) -> Option<String> {
        if let Some(why) = &self.blocked {
            return Some(why.clone());
        }
        if self.all && self.bad.is_empty() {
            return None;
        }
        keys.into_iter().filter_map(group_of).find_map(|g| match self.places.contains_key(g) {
            false if self.all => None,
            false => Some(self.why(g)),
            // Read once, but a file that holds it changed since and cannot be read now.
            true if self.bad.is_empty() => None,
            true => [shard_name(shard_of(g)), file_name(g)].iter().find_map(|n| self.bad.get(n).cloned()),
        })
    }

    /// Why group `g` is not read.
    fn why(&self, g: &str) -> String {
        [shard_name(shard_of(g)), file_name(g)]
            .iter()
            .find_map(|n| self.bad.get(n).cloned())
            .or_else(|| self.blocked.clone())
            .unwrap_or_else(|| format!("\"{g}\" in {} could not be read", self.dir.display()))
    }

    /// About the bytes on disk of what was never read: counted against the quota with the map.
    pub fn unread_bytes(&self) -> usize {
        if self.all {
            return 0;
        }
        let own: u64 = self.own.iter().filter(|(n, _)| !self.read_own.contains(*n)).map(|(_, s)| s).sum();
        let shards: u64 = self.shards.iter().filter(|(n, _)| !self.loaded_shards.contains(n)).map(|(_, s)| s).sum();
        (own + shards) as usize
    }

    /// Reads the groups `groups` into `map`, those not read yet. Returns the groups found in two
    /// places (a save cut off while one moved): the later copy is taken, and the caller saves
    /// them again so the other goes. A group whose files cannot be read now stays unread.
    pub fn ensure<'a>(&mut self, map: &mut Map<String, Value>, groups: impl IntoIterator<Item = &'a str>) -> Vec<String> {
        let mut stale = Vec::new();
        if self.all || !self.retry(map) {
            return stale;
        }
        for g in groups {
            if self.places.contains_key(g) {
                continue;
            }
            let n = shard_of(g);
            if !self.loaded_shards.contains(&n) {
                match self.load_shard(map, n) {
                    Ok(s) => stale.extend(s),
                    Err(()) => continue,
                }
            }
            if self.places.contains_key(g) {
                continue;
            }
            let name = file_name(g);
            if self.own.contains_key(&name) {
                match self.read_own_file(&name) {
                    Ok(Some((doc, place))) if doc.get("key").and_then(Value::as_str) == Some(g) => self.take_own(map, g, doc, place, &mut stale),
                    Ok(found) => {
                        // Another key's file under this key's name: a copy, never this key's.
                        if found.is_some() {
                            self.copy_found(&name);
                        }
                        self.take_held(map, g);
                    }
                    Err(()) => continue,
                }
            } else {
                self.take_held(map, g);
            }
        }
        stale
    }

    /// Group `g` from its own file, or from its shard's copy when that is later (`held`).
    fn take_own(&mut self, map: &mut Map<String, Value>, g: &str, doc: Value, place: Place, stale: &mut Vec<String>) {
        match self.held.remove(g) {
            Some(shard) => {
                stale.push(g.to_string());
                let later = if at_of(&shard) > at_of(&doc) { shard } else { doc };
                self.take(map, g, &later, Place::Unknown);
            }
            None => self.take(map, g, &doc, place),
        }
    }

    /// Group `g` has no own file (any more): its shard's copy if one waited for it, else none.
    fn take_held(&mut self, map: &mut Map<String, Value>, g: &str) {
        match self.held.remove(g) {
            Some(shard) => {
                let print = fingerprint(&serde_json::to_vec(&without_at(&shard)).unwrap_or_default());
                self.take(map, g, &shard, Place::Shard { print });
            }
            None => {
                self.places.insert(g.to_string(), Place::None);
            }
        }
    }

    /// Puts group `g`, read from `doc`, into `map`, at `place`.
    fn take(&mut self, map: &mut Map<String, Value>, g: &str, doc: &Value, place: Place) {
        self.clock = self.clock.max(at_of(doc));
        self.ats.insert(g.to_string(), at_of(doc));
        merge_in(map, doc);
        let extra: Map<String, Value> = doc.as_object().into_iter().flatten().filter(|(k, _)| !GROUP_FIELDS.contains(&k.as_str())).map(|(k, v)| (k.clone(), v.clone())).collect();
        if extra.is_empty() {
            self.extra.remove(g);
        } else {
            self.extra.insert(g.to_string(), extra);
        }
        self.places.insert(g.to_string(), place);
    }

    /// Reads every group, and drops the pieces no group names (left by a save cut off). What
    /// cannot be read now stays unread, and then the folder is not all read.
    pub fn ensure_all(&mut self, map: &mut Map<String, Value>) -> Vec<String> {
        if self.all || !self.retry(map) {
            return Vec::new();
        }
        let mut stale = Vec::new();
        for n in 0..SHARDS {
            if !self.loaded_shards.contains(&n) {
                if let Ok(s) = self.load_shard(map, n) {
                    stale.extend(s);
                }
            }
        }
        let unread: Vec<String> = self.own.keys().filter(|n| !self.read_own.contains(*n)).cloned().collect();
        for name in unread {
            let Ok(Some((doc, place))) = self.read_own_file(&name) else { continue };
            // A copy a sync client made of a key's file, under a name that is also a key's:
            // taken in by its own rules (`Storage::settle`), never as the key's file.
            if is_copy(&name, &doc) {
                self.copy_found(&name);
                continue;
            }
            let Some(g) = doc.get("key").and_then(Value::as_str).map(str::to_string) else { continue };
            if self.places.get(&g).is_some_and(|p| *p != Place::None) {
                continue;
            }
            self.take_own(map, &g, doc, place, &mut stale);
        }
        let held: Vec<String> = self.held.keys().cloned().collect();
        for g in held {
            if !self.bad.contains_key(&file_name(&g)) {
                self.take_held(map, &g);
            }
        }
        if !self.bad.is_empty() || !self.held.is_empty() {
            return stale;
        }
        // A group whose place is not known (found in two places, an entry dropped, a save cut
        // off) may name pieces on disk `places` does not list: none goes until it is written.
        // Nor while a copy another computer left waits to be taken in: the pieces it names are
        // ones no group here names.
        if self.may_tidy() && self.copies.is_empty() && !self.places.values().any(|p| *p == Place::Unknown) {
            let named: HashSet<&String> = self.places.values().filter_map(|p| if let Place::Own { pieces, .. } = p { Some(pieces) } else { None }).flatten().collect();
            for e in std::fs::read_dir(&self.dir).into_iter().flatten().flatten() {
                let name = e.file_name().to_string_lossy().to_string();
                // Only pieces as this store names them, and only old ones: on this disk, not by
                // the time it was written on whichever computer wrote it (`arrived`).
                let piece = look::piece_name(&name);
                let old = || arrived(&e.path()).and_then(|t| t.elapsed().ok()).is_some_and(|age| age >= self.stray_age);
                if piece && !named.contains(&name) && old() {
                    let _ = std::fs::remove_file(e.path());
                }
            }
        }
        self.all = true;
        stale
    }

    /// Notes that file `name` is there but could not be read (said once in the log).
    fn fail(&mut self, name: &str, why: String) {
        self.tried.insert(name.to_string(), Instant::now());
        if self.bad.get(name) != Some(&why) {
            log::warn!("{why}; what it holds is not read or written until it can be read");
            self.bad.insert(name.to_string(), why);
        }
    }

    /// Reads shard `n` into `map`: each group in it, unless its own file is later. Err when the
    /// shard cannot be read now: none of its groups is read then.
    fn load_shard(&mut self, map: &mut Map<String, Value>, n: u32) -> Result<Vec<String>, ()> {
        let mut stale = Vec::new();
        if !self.shards.contains_key(&n) {
            self.loaded_shards.insert(n);
            return Ok(stale);
        }
        let name = shard_name(n);
        if self.waits(&name) {
            return Err(());
        }
        let doc = match self.read_doc(&name) {
            Ok(d) => d,
            Err(why) => {
                self.fail(&name, why);
                return Err(());
            }
        };
        self.bad.remove(&name);
        self.loaded_shards.insert(n);
        for (g, gdoc) in doc.as_ref().and_then(|d| d.get("groups")).and_then(Value::as_object).into_iter().flatten() {
            if self.places.contains_key(g) {
                continue;
            }
            let print = fingerprint(&serde_json::to_vec(&without_at(gdoc)).unwrap_or_default());
            let mut chosen = (gdoc.clone(), Place::Shard { print });
            let mut both = false;
            let own_name = file_name(g);
            if self.own.contains_key(&own_name) {
                match self.read_own_file(&own_name) {
                    // Another key's file under this key's name is a copy, not this key's.
                    Ok(Some((own, _))) if is_copy(&own_name, &own) => self.copy_found(&own_name),
                    Ok(Some((own, place))) => {
                        both = true;
                        if at_of(&own) > at_of(gdoc) {
                            chosen = (own, place);
                        }
                    }
                    Ok(None) => {}
                    Err(()) => {
                        // Which copy is later is not known yet: the group waits for its own file.
                        self.held.insert(g.clone(), gdoc.clone());
                        continue;
                    }
                }
            }
            // In two places: the next save writes it where it belongs and clears the other.
            if both {
                stale.push(g.clone());
                chosen.1 = Place::Unknown;
            }
            self.take(map, g, &chosen.0, chosen.1);
        }
        Ok(stale)
    }

    /// A group's own file with its pieces put back, and where it is; None when it is not there
    /// or damaged (renamed `.damaged`); Err when it or a piece it names cannot be read now.
    fn read_own_file(&mut self, name: &str) -> Result<Option<(Value, Place)>, ()> {
        if self.waits(name) {
            return Err(());
        }
        match self.read_whole(name, true) {
            Ok(read) => {
                self.read_own.insert(name.to_string());
                self.bad.remove(name);
                Ok(read)
            }
            Err(why) => {
                self.fail(name, why);
                Err(())
            }
        }
    }

    /// `read_own_file` without noting anything of the file: Err says why it cannot be read now.
    /// `first`: the file is read as the folder is first read, when one that is not JSON is
    /// damaged (set aside) and a piece long missing is given up; a file read again because it
    /// changed on disk may still be on its way, so neither then.
    fn read_whole(&mut self, name: &str, first: bool) -> Result<Option<(Value, Place)>, String> {
        let Some(mut doc) = self.read_json(name, first)? else { return Ok(None) };
        let print = fingerprint(&serde_json::to_vec(&without_at(&doc)).unwrap_or_default());
        let mut pieces = Vec::new();
        let mut dropped = false;
        let mut partial = false;
        // The group file has been here long enough for what it names to have come (HEADER_WAIT).
        let settled = arrived(&self.dir.join(name)).and_then(|t| t.elapsed().ok()).is_some_and(|age| age >= self.header_wait);
        if let Some(split) = doc.get("pieces").and_then(Value::as_object).cloned() {
            let mut entries = doc.get("entries").and_then(Value::as_object).cloned().unwrap_or_default();
            'keys: for (k, s) in split {
                let array = s.get("array").and_then(Value::as_bool).unwrap_or(false);
                let names: Vec<String> = s.get("names").and_then(Value::as_array).map(|a| a.iter().filter_map(|n| n.as_str().map(str::to_string)).collect()).unwrap_or_default();
                let mut whole = if array { Value::Array(Vec::new()) } else { Value::Object(Map::new()) };
                for p in &names {
                    // A piece's own name, in this folder, never a path of someone else's file (look.rs `piece_name`).
                    look::piece_name(p).then_some(()).ok_or_else(|| format!("{}: \"{k}\" names a piece that is none of this store's ({p})", self.dir.join(name).display()))?;
                    // A piece not there yet (a sync bringing the folder file by file) or not
                    // readable: the key waits, rather than being lost by the next write.
                    let part = match crate::files::read_opt(&self.dir.join(p)) {
                        Ok(Some(b)) => serde_json::from_slice::<Value>(&b).map_err(|e| format!("a piece of \"{k}\" ({p}) is damaged ({e})")),
                        Ok(None) if first && self.given_up(p, self.give_up) && settled => {
                            // Still not there after several reads: what it held is lost already,
                            // and waiting longer only blocks the key.
                            log::warn!("{}: a piece of \"{k}\" ({p}) is still missing; the entry is dropped", self.dir.join(name).display());
                            pieces.extend(names.iter().cloned());
                            dropped = true;
                            continue 'keys;
                        }
                        // Read again because another computer wrote it: a piece this store
                        // deleted holds a part of the value the other computer did not change
                        // (it is named by its content) and this one did, which stands. One long
                        // missing is given up, later than at a first read: it may be the other
                        // computer's change, still on its way. Either way the group merges in
                        // without it (`partial`), and what memory holds of that part stays.
                        Ok(None) if !first && (self.dropped.contains(p) || (self.given_up(p, self.give_up * OUTSIDE_WAIT) && settled)) => {
                            if !self.dropped.contains(p) {
                                log::warn!("{}: a piece of \"{k}\" ({p}) is still missing; what the rest holds is merged in", self.dir.join(name).display());
                            }
                            partial = true;
                            continue;
                        }
                        Ok(None) => Err(format!("a piece of \"{k}\" ({p}) is missing")),
                        Err(e) => Err(format!("a piece of \"{k}\" ({p}) cannot be read ({e})")),
                    };
                    match (part, &mut whole) {
                        (Ok(Value::Array(a)), Value::Array(w)) => w.extend(a),
                        (Ok(Value::Object(o)), Value::Object(w)) => w.extend(o),
                        (part, _) => {
                            let why = part.err().unwrap_or_else(|| format!("a piece of \"{k}\" ({p}) is not what its file says"));
                            return Err(format!("{}: {why}", self.dir.join(name).display()));
                        }
                    }
                }
                pieces.extend(names);
                entries.insert(k, whole);
            }
            doc["entries"] = Value::Object(entries);
            if let Some(o) = doc.as_object_mut() {
                o.shift_remove("pieces");
            }
        }
        self.clock = self.clock.max(at_of(&doc));
        if partial {
            self.partial.insert(name.to_string());
        } else {
            self.partial.remove(name);
        }
        // An entry was dropped, or a part is not there: the group's next save writes it again.
        let place = if dropped || partial { Place::Unknown } else { Place::Own { print, pieces } };
        Ok(Some((doc, place)))
    }

    /// Whether a file found in form `found` (pack.rs `decode`) is in the form `how` asks for. A
    /// plain file someone set out over lines by hand is plain still.
    fn fits(found: u8, how: super::pack::How) -> bool {
        found == how.tag() || (how.is_plain() && found == 1)
    }

    /// Whether some group read is on disk in another form than `rules` give its state now
    /// (`Storage::repack`).
    pub fn differs(&self, rules: &super::pack::Rules) -> bool {
        self.places.iter().any(|(g, p)| {
            let how = super::pack::how_of(rules, g);
            match p {
                Place::Own { .. } => !Self::fits(self.found.get(&file_name(g)).copied().unwrap_or(0), how),
                Place::Shard { .. } => !how.is_plain(),
                _ => false,
            }
        })
    }

    /// Whether group file `name` was last read without some of its pieces (`partial`).
    pub fn is_partial(&self, name: &str) -> bool {
        self.partial.contains(name)
    }

    /// Notes that piece `p` was found missing once more; true once it has been missing for
    /// `MISSING_TRIES` reads and `after`.
    fn given_up(&mut self, p: &str, after: Duration) -> bool {
        let now = Instant::now();
        let (n, since) = self.missing.entry(p.to_string()).or_insert((0, now));
        *n += 1;
        *n >= MISSING_TRIES && now.duration_since(*since) >= after
    }

    /// A JSON file of the folder: None when it is not there, or when it cannot be read as JSON
    /// (renamed `.damaged` while the folder takes writes: only what it held is lost); Err, with
    /// why, when it is there but cannot be read now.
    fn read_doc(&mut self, name: &str) -> Result<Option<Value>, String> {
        self.read_json(name, true)
    }

    /// `read_doc`, noting what the file is on disk (`seen`). `first`: a file that is not JSON is
    /// damaged; else it is one a sync client may still be writing, which cannot be read now.
    fn read_json(&mut self, name: &str, first: bool) -> Result<Option<Value>, String> {
        #[cfg(test)]
        {
            self.counts.1 += 1;
        }
        let path = self.dir.join(name);
        let (bytes, seen) = match read_seen(&path) {
            Ok(Some(read)) => read,
            Ok(None) => {
                self.seen.insert(name.to_string(), None);
                return Ok(None);
            }
            Err(e) => return Err(format!("{} cannot be read ({e})", path.display())),
        };
        // The file in whatever form it was written (pack.rs): its JSON, and the form found. One
        // that is sealed and has no key here is whole, and cannot be read now: never damaged.
        let (plain, form) = match super::pack::decode(&bytes) {
            Ok(read) => read,
            Err(super::pack::Unread::Locked(why)) => return Err(format!("{} cannot be opened: {why}", path.display())),
            Err(super::pack::Unread::Damaged) => (std::borrow::Cow::Borrowed(&b""[..]), 0),
        };
        match serde_json::from_slice::<Value>(&plain) {
            Ok(v) if v.is_object() => {
                self.seen.insert(name.to_string(), Some(seen));
                self.found.insert(name.to_string(), form);
                Ok(Some(v))
            }
            _ if !first => Err(format!("{} is not whole yet", path.display())),
            _ => {
                let aside = self.may_tidy() && crate::files::set_aside(&path);
                // Not set aside (read-only, or held): unreadable, never taken for none and written over.
                if !aside {
                    return Err(format!("{} is damaged, and is kept as it is", path.display()));
                }
                self.seen.insert(name.to_string(), None);
                Ok(None)
            }
        }
    }

    /// What file `name` of the folder is on disk now.
    fn stat(&mut self, name: &str) -> std::io::Result<Stamp> {
        #[cfg(test)]
        {
            self.counts.0 += 1;
        }
        stamp(&self.dir.join(name))
    }

    /// Whether file `name` is on disk what this store last read or wrote (`now`: its stamp).
    fn same(&self, name: &str, now: &std::io::Result<Stamp>) -> bool {
        match (self.seen.get(name).copied().flatten(), now) {
            (None, Ok(None)) => true,
            // Another file under the name is another, whatever its size and time.
            (Some(seen), Ok(Some((len, modified, id)))) => {
                seen.len == *len && seen.modified.is_some() && seen.modified == *modified && (seen.id.is_none() || id.is_none() || seen.id == *id)
            }
            _ => false,
        }
    }

    /// Asks the disk whether file `name` is still what this store last read or wrote.
    fn unmoved(&mut self, name: &str) -> bool {
        let now = self.stat(name);
        self.same(name, &now)
    }

    /// Writes file `name` of the folder, and notes what it is on disk now.
    fn put(&mut self, name: &str, bytes: &[u8]) -> std::io::Result<()> {
        write_replace(&self.dir.join(name), bytes)?;
        // The size written rather than the one found: a file replaced in between differs in one.
        let (modified, id) = self.stat(name).ok().flatten().map_or((None, None), |(_, modified, id)| (modified, id));
        self.seen.insert(name.to_string(), Some(Seen { len: bytes.len() as u64, modified, id, print: fingerprint(bytes) }));
        Ok(())
    }

    /// Deletes file `name` of the folder, and notes that it is gone.
    fn take_away(&mut self, name: &str) -> std::io::Result<()> {
        remove(&self.dir.join(name))?;
        self.seen.insert(name.to_string(), None);
        Ok(())
    }

    /// Notes that file `name` is a copy a sync client made, for `Storage::settle` to take in.
    fn copy_found(&mut self, name: &str) {
        self.own.remove(name);
        if !self.copies.contains_key(name) {
            self.copies.insert(name.to_string(), Copied::default());
            self.wants = true;
        }
    }

    /// Group `g` as a save writes it (without its `at`), from `map`; None when it holds nothing.
    pub fn group(&self, map: &Map<String, Value>, g: &str) -> Option<Value> {
        let keys: Vec<String> = map.keys().filter(|k| group_of(k) == Some(g)).cloned().collect();
        let mut by_key = Map::new();
        for field in BY_KEY {
            for (k, n) in map.get(META).and_then(|m| m.get(field)).and_then(Value::as_object).into_iter().flatten() {
                if group_of(k).unwrap_or(k) == g {
                    by_key.entry(field).or_insert_with(|| json!({}))[k] = n.clone();
                }
            }
        }
        let with = With { extra: &self.extra, floors: &self.floors };
        build(map, g, Some(&keys), Some(&by_key).filter(|b| !b.is_empty()), &with)
    }

    /// A later `at` than any read or given.
    fn tick(&mut self) -> u64 {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
        self.clock = (self.clock + 1).max(now);
        self.clock
    }

    /// Writes the groups `changed` names (`None` in it for `@meta`), or, for `None`, every group
    /// that differs from what was read or written (then every group must have been read). Only
    /// what differs is written: a group's content is compared by its fingerprint. Order: new
    /// pieces, groups of their own, shards, `_meta.json`, then what is no longer named goes.
    pub fn save(&mut self, map: &mut Map<String, Value>, changed: Option<&HashSet<Option<String>>>) -> std::io::Result<()> {
        let refuse = |why: String| Err(std::io::Error::other(format!("{why}; not written, so nothing in it is lost (tried again later)")));
        if self.newer {
            return refuse(format!("{} was written by a newer version of Glyx", self.dir.display()));
        }
        if !self.retry(map) {
            return refuse(self.blocked.clone().unwrap_or_default());
        }
        // The groups to write are read first (a save of the whole folder has read them all).
        let mut groups: HashSet<String> = changed.map(|c| c.iter().flatten().cloned().collect()).unwrap_or_default();
        let stale = self.ensure(map, groups.clone().iter().map(String::as_str));
        groups.extend(stale);
        // What could not be read is never written over: a shard holds other groups too.
        if changed.is_none() && !self.all {
            let why = self.bad.values().next().cloned().unwrap_or_else(|| format!("{} could not be read whole", self.dir.display()));
            return refuse(why);
        }
        // Once all is read, a group with no place is in none; before, it could not be read.
        if let Some(g) = groups.iter().find(|g| !self.all && !self.places.contains_key(*g)) {
            return refuse(self.why(g));
        }
        // What each group holds, in one pass over the map.
        let mut index: HashMap<String, Vec<String>> = HashMap::new();
        for k in map.keys() {
            if let Some(g) = group_of(k) {
                index.entry(g.to_string()).or_default().push(k.clone());
            }
        }
        let meta = map.get(META).and_then(Value::as_object).cloned().unwrap_or_default();
        let mut by_key: HashMap<String, Map<String, Value>> = HashMap::new();
        for field in BY_KEY {
            for (k, n) in meta.get(field).and_then(Value::as_object).into_iter().flatten() {
                let g = group_of(k).unwrap_or(k).to_string();
                by_key.entry(g).or_default().entry(field).or_insert_with(|| json!({}))[k] = n.clone();
            }
        }
        if changed.is_none() {
            groups.extend(index.keys().cloned());
            groups.extend(by_key.keys().cloned());
            groups.extend(self.places.iter().filter(|(_, p)| **p != Place::None).map(|(g, _)| g.clone()));
        }
        let (unknown, floors) = (self.extra.clone(), self.floors.clone());
        let with = With { extra: &unknown, floors: &floors };
        let map = &*map;
        let build = |g: &str| build(map, g, index.get(g), by_key.get(g), &with);
        let mut pieces_new: Vec<(String, Vec<u8>)> = Vec::new();
        let mut own_writes: Vec<(String, String, Value, super::pack::How)> = Vec::new();
        let mut gone_own: Vec<String> = Vec::new();
        let mut gone_pieces: Vec<String> = Vec::new();
        let mut shard_dirty: HashSet<u32> = HashSet::new();
        // The groups this save writes anew: each gets a new `at`. One only written again with
        // its shard keeps the `at` of when it last changed, by which two copies are told apart.
        let mut anew: HashSet<String> = HashSet::new();
        let mut places = self.places.clone();
        for g in &groups {
            let old = places.get(g).cloned().unwrap_or(Place::Unknown);
            let doc = build(g);
            let Some(doc) = doc else {
                match &old {
                    Place::Own { pieces, .. } => {
                        gone_own.push(file_name(g));
                        gone_pieces.extend(pieces.iter().cloned());
                    }
                    Place::Shard { .. } => {
                        shard_dirty.insert(shard_of(g));
                    }
                    Place::Unknown => {
                        gone_own.push(file_name(g));
                        shard_dirty.insert(shard_of(g));
                    }
                    Place::None => {}
                }
                places.insert(g.clone(), Place::None);
                continue;
            };
            // A state stored readable, compact or sealed keeps each key in a file of its own, in
            // one piece: the form is the file's (pack.rs).
            let how = super::pack::how_of(&self.rules, g);
            let bytes = serde_json::to_vec(&doc).unwrap_or_default();
            if bytes.len() < SMALL && how.is_plain() {
                let print = fingerprint(&bytes);
                if old == (Place::Shard { print }) {
                    continue;
                }
                shard_dirty.insert(shard_of(g));
                match &old {
                    Place::Own { pieces, .. } => {
                        gone_own.push(file_name(g));
                        gone_pieces.extend(pieces.iter().cloned());
                    }
                    Place::Unknown => gone_own.push(file_name(g)),
                    _ => {}
                }
                anew.insert(g.clone());
                places.insert(g.clone(), Place::Shard { print });
                continue;
            }
            let (header, pieces) = if how.is_plain() { split(g, doc) } else { (doc, Vec::new()) };
            let print = fingerprint(&serde_json::to_vec(&header).unwrap_or_default());
            let names: Vec<String> = pieces.iter().map(|(n, _)| n.clone()).collect();
            // As it is on disk, content and form: nothing to write.
            if old == (Place::Own { print, pieces: names.clone() }) && Self::fits(self.found.get(&file_name(g)).copied().unwrap_or(0), how) {
                continue;
            }
            let had: HashSet<String> = if let Place::Own { pieces, .. } = &old { pieces.iter().cloned().collect() } else { HashSet::new() };
            pieces_new.extend(pieces.into_iter().filter(|(n, _)| !had.contains(n)));
            gone_pieces.extend(had.iter().filter(|n| !names.contains(n)).cloned());
            if matches!(old, Place::Shard { .. } | Place::Unknown) {
                shard_dirty.insert(shard_of(g));
            }
            own_writes.push((file_name(g), g.clone(), header, how));
            places.insert(g.clone(), Place::Own { print, pieces: names });
        }
        // A shard is written whole: not while a group in it waits for its own file to be read.
        if let Some(g) = self.held.keys().find(|g| shard_dirty.contains(&shard_of(g))) {
            return refuse(self.why(g));
        }
        // Every group of a shard written must be known, to write the shard whole.
        let shard_groups = |places: &HashMap<String, Place>, n: u32| -> Vec<String> {
            let mut gs: Vec<String> = places.iter().filter(|(g, p)| matches!(p, Place::Shard { .. }) && shard_of(g) == n).map(|(g, _)| g.clone()).collect();
            gs.sort();
            gs
        };
        // `_meta.json` as it is to be written (None: it goes), when it is not what the disk has.
        let mut meta_new = changed.is_none_or(|c| c.contains(&None)).then(|| {
            let mut rest = meta.clone();
            for field in BY_KEY {
                rest.shift_remove(field);
            }
            let bytes = serde_json::to_vec(&rest).unwrap_or_default();
            ((!rest.is_empty()).then(|| fingerprint(&bytes)), bytes)
        });
        if meta_new.as_ref().is_some_and(|(print, _)| *print == self.meta_print) {
            meta_new = None;
        }
        // No file is replaced or deleted that is not, on disk, what this store last read or
        // wrote: a sync client brought another computer's since, and what it holds now is taken
        // in first (`Storage::settle`). One stat each, but for those the caller just looked at.
        let checked = std::mem::take(&mut self.checked);
        let mut targets: Vec<String> = own_writes.iter().map(|(name, ..)| name.clone()).chain(gone_own.iter().cloned()).collect();
        targets.extend(shard_dirty.iter().map(|n| shard_name(*n)));
        for name in &targets {
            if let Some(why) = self.bad.get(name) {
                return refuse(why.clone());
            }
            if !checked.has(name) && !self.unmoved(name) {
                self.wants = true;
                return refuse(format!("{} changed on disk since it was read", self.dir.join(name).display()));
            }
        }
        // `_meta.json` changed outside: the groups are saved, and it waits for what it holds now
        // to be taken in (its print stays, so it is still to write).
        if meta_new.is_some() && (self.bad.contains_key(META_FILE) || (!checked.has(META_FILE) && !self.unmoved(META_FILE))) {
            meta_new = None;
            self.wants = true;
        }
        let mut ats: HashMap<String, u64> = HashMap::new();
        let result = (|| -> std::io::Result<()> {
            std::fs::create_dir_all(&self.dir)?;
            for (name, bytes) in &pieces_new {
                write_replace(&self.dir.join(name), bytes)?;
            }
            for (name, g, mut header, how) in own_writes {
                let at = self.tick();
                header["at"] = json!(at);
                let bytes = super::pack::encode(&header, how)?;
                self.put(&name, &bytes)?;
                self.found.insert(name.clone(), how.tag());
                ats.insert(g, at);
                self.own.insert(name.clone(), bytes.len() as u64);
                self.read_own.insert(name);
            }
            let mut dirty: Vec<u32> = shard_dirty.into_iter().collect();
            dirty.sort();
            for n in dirty {
                let gs = shard_groups(&places, n);
                if gs.is_empty() {
                    self.take_away(&shard_name(n))?;
                    self.shards.remove(&n);
                    continue;
                }
                let mut out = Map::new();
                for g in gs {
                    if let Some(mut d) = build(&g) {
                        let known = self.ats.get(&g).copied().filter(|at| *at > 0 && !anew.contains(&g));
                        let at = known.unwrap_or_else(|| self.tick());
                        d["at"] = json!(at);
                        ats.insert(g.clone(), at);
                        out.insert(g, d);
                    }
                }
                let bytes = serde_json::to_vec(&json!({ "groups": out })).unwrap_or_default();
                self.put(&shard_name(n), &bytes)?;
                self.shards.insert(n, bytes.len() as u64);
            }
            if let Some((print, bytes)) = &meta_new {
                match print {
                    Some(_) => self.put(META_FILE, bytes)?,
                    None => self.take_away(META_FILE)?,
                }
                self.meta_print = *print;
            }
            for name in &gone_own {
                self.take_away(name)?;
                self.own.remove(name);
            }
            for name in &gone_pieces {
                remove(&self.dir.join(name))?;
            }
            Ok(())
        })();
        match result {
            Ok(()) => {
                self.dropped.extend(gone_pieces);
                for g in &groups {
                    // A key with a value again is written with its revision: no longer a floor.
                    if places.get(g).is_some_and(|p| *p != Place::None) {
                        self.floors.remove(g);
                    } else {
                        self.ats.remove(g);
                    }
                }
                self.ats.extend(ats);
                self.places = places;
                Ok(())
            }
            Err(e) => {
                // What this save meant to change is not known now: written again by the next.
                for g in &groups {
                    self.places.insert(g.clone(), Place::Unknown);
                }
                self.meta_print = Some(0);
                Err(e)
            }
        }
    }
}

/// What a group is built with beside the map: the fields a later Glyx keeps with each group, and
/// the groups whose revision is only kept in memory (`Layout::floors`).
struct With<'a> {
    extra: &'a HashMap<String, Map<String, Value>>,
    floors: &'a HashSet<String>,
}

/// Group `g` as it is written (without its `at`): the entries `keys` of `map` and its fields of
/// `@meta` (`by_key`). None when it holds nothing.
fn build(map: &Map<String, Value>, g: &str, keys: Option<&Vec<String>>, by_key: Option<&Map<String, Value>>, with: &With) -> Option<Value> {
    let keys = keys.filter(|k| !k.is_empty());
    if keys.is_none() && (by_key.is_none() || with.floors.contains(g)) {
        return None;
    }
    // What a later Glyx keeps with the group goes back with it.
    let mut doc = Value::Object(with.extra.get(g).cloned().unwrap_or_default());
    doc["key"] = json!(g);
    if let Some(keys) = keys {
        doc["entries"] = Value::Object(keys.iter().filter_map(|k| map.get(k).map(|v| (k.clone(), v.clone()))).collect());
    }
    for (field, o) in by_key.into_iter().flatten() {
        doc[field] = o.clone();
    }
    Some(doc)
}

/// A group's content without its `at`, as its fingerprint is taken.
fn without_at(doc: &Value) -> Value {
    let mut d = doc.clone();
    if let Some(o) = d.as_object_mut() {
        o.shift_remove("at");
    }
    d
}

fn at_of(doc: &Value) -> u64 {
    doc.get("at").and_then(Value::as_u64).unwrap_or(0)
}

/// Puts a group's entries into `map`, and its revisions and versions into `@meta`.
fn merge_in(map: &mut Map<String, Value>, doc: &Value) {
    for (k, v) in doc.get("entries").and_then(Value::as_object).into_iter().flatten() {
        map.insert(k.clone(), v.clone());
    }
    for field in BY_KEY {
        let Some(o) = doc.get(field).and_then(Value::as_object) else { continue };
        let meta = map.entry(META).or_insert_with(|| json!({}));
        if !meta.is_object() {
            *meta = json!({});
        }
        let f = meta.as_object_mut().unwrap().entry(field).or_insert_with(|| json!({}));
        if !f.is_object() {
            *f = json!({});
        }
        for (k, n) in o {
            f[k] = n.clone();
        }
    }
}

/// A group of its own as its file holds it: an entry over `CHUNK_OVER` that is an array or an
/// object goes to pieces, cut where an element's hash (an object's key) says, at least
/// `PIECE_MIN` and at most `PIECE_MAX` each: an item changed, added or removed changes the piece
/// it is in, and its neighbours' cuts stay. Each piece is named by its content.
fn split(g: &str, mut doc: Value) -> (Value, Vec<(String, Vec<u8>)>) {
    let stem = file_name(g);
    let stem = stem.trim_end_matches(".json").to_string();
    let mut out = Vec::new();
    let mut listed = Map::new();
    if let Some(entries) = doc.get_mut("entries").and_then(Value::as_object_mut) {
        let big: Vec<String> = entries.iter().filter(|(_, v)| (v.is_array() || v.is_object()) && crate::files::json_len(v) > CHUNK_OVER).map(|(k, _)| k.clone()).collect();
        for k in big {
            let v = entries.shift_remove(&k).unwrap();
            let array = v.is_array();
            // Each element with what decides a cut: an object's key, an element's content.
            let items: Vec<(Value, Vec<u8>, u64)> = match v {
                Value::Array(a) => a
                    .into_iter()
                    .map(|e| {
                        let b = serde_json::to_vec(&e).unwrap_or_default();
                        let h = fingerprint(&b);
                        (e, b, h)
                    })
                    .collect(),
                Value::Object(o) => o
                    .into_iter()
                    .map(|(key, e)| {
                        let h = fingerprint(key.as_bytes());
                        let b = serde_json::to_vec(&e).unwrap_or_default();
                        (json!([key, e]), b, h)
                    })
                    .collect(),
                _ => unreachable!(),
            };
            let mut names = Vec::new();
            let mut piece: Vec<Value> = Vec::new();
            let mut size = 0;
            let flush = |piece: &mut Vec<Value>, out: &mut Vec<(String, Vec<u8>)>, names: &mut Vec<String>| {
                if piece.is_empty() {
                    return;
                }
                let body = if array {
                    Value::Array(std::mem::take(piece))
                } else {
                    Value::Object(std::mem::take(piece).into_iter().filter_map(|p| Some((p[0].as_str()?.to_string(), p[1].clone()))).collect())
                };
                let bytes = serde_json::to_vec(&body).unwrap_or_default();
                let name = format!("{stem}~{}.json", hex(&Sha256::digest(&bytes)[..12]));
                names.push(name.clone());
                out.push((name, bytes));
            };
            for (e, b, h) in items {
                size += b.len() + 1;
                piece.push(e);
                if (size >= PIECE_MIN && h % 8 == 0) || size >= PIECE_MAX {
                    flush(&mut piece, &mut out, &mut names);
                    size = 0;
                }
            }
            flush(&mut piece, &mut out, &mut names);
            listed.insert(k, json!({ "array": array, "names": names }));
        }
    }
    if !listed.is_empty() {
        doc["pieces"] = Value::Object(listed);
    }
    (doc, out)
}

fn remove(path: &Path) -> std::io::Result<()> {
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}
