//! The engine of sync (docs/sync.md §7): which keys changed here since the last agreement (the
//! index), the push of those, the pull of what other computers wrote and its merge into the
//! store, and the fuse that stops one computer's mistake before it reaches this one.
//!
//! It reads no clock and starts no thread: `now` comes with each call and the transport is given,
//! so a test drives several of them in any order and gets the same run again.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Map, Value};

use super::crypto::{SpaceKeys, Unopened};
use super::transport::{Failure, PutError, Transport};
use crate::svc::storage::{Decl, Kind, Scope, StateKey, Storage, Take, Written};

/// Told what a pull changed, for the pages showing it: a plugin, its states, the keys, and the
/// computer that wrote it (`{ id, name }`).
pub type Told = Box<dyn Fn(&str, &[Decl], &[(String, Written)], &Value) + Send + Sync>;

/// Told that another computer's copy of a key each keeps its own of changed: a plugin, the
/// state, the key, and that computer (`{ id, name }`).
pub type ToldCopy = Box<dyn Fn(&str, &Decl, &str, &Value) + Send + Sync>;

/// Where a state's data lives among a person's computers (docs/sync.md §6.1).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Class {
    /// One value for every computer, merged.
    Shared,
    /// Each computer its own, which the others get and may read, never write (§6.1): nothing
    /// to merge, so two computers never overwrite each other's.
    Device,
    /// On this computer only.
    Local,
}

/// The class a declaration asks for (`"sync"`), or the one of its kind: what the user made is
/// shared, marks and places stay. A widget's own keys stay on the computer (they go with the
/// dashboard: `widget_class`).
pub fn class_of(decl: &Decl) -> Class {
    if decl.scope == Scope::Widget {
        return Class::Local;
    }
    declared_class(decl)
}

/// The class of a widget's own state (`@w/<id>/<key>`) on a computer that shares its dashboard,
/// where the widgets are the same ones on every computer: as a plugin's state would be, but
/// never each computer's own (one computer's widget is the others' too).
pub fn widget_class(decl: &Decl) -> Class {
    match declared_class(decl) {
        Class::Device => Class::Local,
        class => class,
    }
}

fn declared_class(decl: &Decl) -> Class {
    match (decl.raw.get("sync").and_then(Value::as_str), decl.kind) {
        (_, Kind::Cache) => Class::Local,
        (Some("shared"), _) => Class::Shared,
        (Some("device"), _) => Class::Device,
        (Some("local"), _) => Class::Local,
        (_, Kind::User) => Class::Shared,
        _ => Class::Local,
    }
}

/// A widget's own key as the store names it, `@w/<id>/<key>`: the key, as its declaration names it.
fn widget_own(key: &str) -> Option<&str> {
    key.strip_prefix("@w/")?.split_once('/').map(|(_, own)| own)
}

/// The declaration of a stored key, a plugin's or a widget's own.
fn decl_for<'a>(key: &str, decls: &'a [Decl]) -> Option<&'a Decl> {
    match widget_own(key) {
        Some(own) => decls.iter().find(|d| d.scope == Scope::Widget && d.matches(own)),
        None => decls.iter().find(|d| d.scope == Scope::Plugin && d.matches(key)),
    }
}

/// What is wrong with `sync` in a declaration at `at` (plugins.rs).
pub fn check_class(raw: &Map<String, Value>, at: &str) -> Vec<String> {
    let mut out = Vec::new();
    match raw.get("sync") {
        None => {}
        Some(Value::String(s)) if ["shared", "device", "local"].contains(&s.as_str()) => {
            if raw.get("kind").and_then(Value::as_str) == Some("cache") && s != "local" {
                out.push(format!("{at}: a cache is never synced"));
            }
        }
        Some(_) => out.push(format!("{at}: sync must be \"shared\", \"device\" or \"local\"")),
    }
    // Its keys' collections (§6.7, §16.7): the part of the key its `*` stands for.
    match raw.get("collection") {
        None => {}
        Some(Value::String(c)) if c == "key" => {
            let pattern = raw.get("key").and_then(Value::as_str).unwrap_or("");
            if !pattern.contains('*') || raw.get("scope").and_then(Value::as_str) == Some("widget") {
                out.push(format!("{at}: \"collection\": \"key\" is for a plugin's state with a key pattern of a \"*\""));
            }
        }
        // Set by its pages, key by key (`host.state(...).collection(name)`, `@meta.col`).
        Some(Value::String(c)) if c == "label" => {
            if raw.get("scope").and_then(Value::as_str) == Some("widget") {
                out.push(format!("{at}: \"collection\": \"label\" is for a plugin's state"));
            }
        }
        Some(_) => out.push(format!("{at}: collection must be \"key\" or \"label\"")),
    }
    // A plain value its plugin merges itself when two computers changed it (§11.2).
    match raw.get("merge") {
        None => {}
        Some(Value::Bool(_)) if raw.get("shape").and_then(Value::as_str).is_none_or(|s| s == "value") => {}
        Some(Value::Bool(_)) => out.push(format!("{at}: merge is for a plain value; a set, a map, a list or a table is merged item by item")),
        Some(_) => out.push(format!("{at}: merge must be true or false")),
    }
    out
}

/// What this computer and the place last agreed on of one block.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Entry {
    pub plugin: String,
    pub key: String,
    /// The number of the block's last write this computer saw.
    pub seq: u64,
    /// The key's revision here when the two were the same; None: they are not (to push).
    pub rev: Option<u64>,
    /// Whose writes the value agreed on includes (`Vector`): this computer's own entry is the
    /// revision it last sent.
    pub vector: Vector,
}

/// Which writes a value of a key includes: per computer, that computer's revision of the key
/// when it sent the last of its writes that went into the value. A block carries the vector of
/// what it holds (`seen`), and a computer keeps the vector of what it last agreed on.
///
/// It answers the one question the place's numbers cannot when the place takes a write that did
/// not see the one before it (a folder two sync programs write to, a server that is wrong or
/// lies): did whoever wrote this block have what this computer last sent, and all it had taken?
/// A block whose vector is at least this computer's, entry by entry, did, and may take the
/// place of an unchanged value. One that is not is merged, and the result sent.
pub type Vector = BTreeMap<String, u64>;

/// Whether `theirs` includes all `mine` does.
fn includes(theirs: &Vector, mine: &Vector) -> bool {
    mine.iter().all(|(device, rev)| theirs.get(device).is_some_and(|r| r >= rev))
}

/// `into` raised to include what `other` does.
fn join(into: &mut Vector, other: &Vector) {
    for (device, rev) in other {
        let slot = into.entry(device.clone()).or_insert(0);
        *slot = (*slot).max(*rev);
    }
}

/// The vector a block carries; None for one written before blocks carried any, which is taken
/// by the place's numbers alone.
fn vector_of(doc: &Value) -> Option<Vector> {
    Some(doc.get("seen")?.as_object()?.iter().filter_map(|(d, r)| Some((d.clone(), r.as_u64()?))).collect())
}

/// The index: per block, and how far the place's changes were read.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Index {
    pub cursor: u64,
    pub blocks: BTreeMap<String, Entry>,
    /// The dashboard, when this computer syncs it: the number of its block's last write seen
    /// here, and the SHA-256 of glyx.yml when the two were the same.
    pub dashboard: Option<(u64, String)>,
    /// Parts of the dashboard this computer had changed that another computer's change replaced:
    /// kept with the index, so the user still chooses after Glyx was closed.
    pub board_replaced: Vec<ReplacedPart>,
    /// Parts of the dashboard another computer sent that do not go in glyx.yml here (the file
    /// would not be a valid config, does not read, or cannot be written), by block name: the
    /// seq that failed. This computer's of that part waits meanwhile; a newer one from there
    /// is tried, and that one again once glyx.yml is another or Glyx starts (board.rs
    /// `push_board`). Kept with the index: the pull is past it, and after a restart nothing
    /// else would ask for it.
    pub board_unfit: BTreeMap<String, u64>,
    /// The order of the shared pages as the group last had it (taken or sent): put in again
    /// with a page that comes after it, which would else be left at the end, and that order
    /// sent over the group's (board.rs `take_board_doc`).
    pub board_order: Option<Value>,
    /// Blocks left where they are because a later version of their plugin wrote them than this
    /// computer has, by block name: asked for again once the plugin here is another version
    /// (`pull`). Kept with the index: the pull is past them, and nothing else would ask.
    pub too_new: BTreeMap<String, TooNew>,
}

/// A block a later version of its plugin wrote (`Index::too_new`): whose it is, and the version
/// of that state this computer's plugin had when it was left.
#[derive(Debug, Clone, PartialEq)]
pub struct TooNew {
    pub plugin: String,
    pub key: String,
    pub version: u32,
}

impl Index {
    pub fn to_json(&self) -> Value {
        let blocks: Map<String, Value> = self.blocks.iter().map(|(n, e)| (n.clone(), json!({ "plugin": e.plugin, "key": e.key, "seq": e.seq, "rev": e.rev, "vector": e.vector }))).collect();
        let replaced: Vec<Value> = self.board_replaced.iter().map(|r| json!({ "key": r.key, "mine": r.mine, "by": r.by, "page": r.page, "how": r.how })).collect();
        let newer: Map<String, Value> = self.too_new.iter().map(|(n, t)| (n.clone(), json!({ "plugin": t.plugin, "key": t.key, "v": t.version }))).collect();
        let dashboard = self.dashboard.as_ref().map(|(seq, hash)| json!({ "seq": seq, "hash": hash }));
        json!({ "cursor": self.cursor, "blocks": blocks, "dashboard": dashboard, "replaced": replaced, "unfit": self.board_unfit, "order": self.board_order, "newer": newer })
    }

    pub fn from_json(v: &Value) -> Self {
        let blocks = v.get("blocks").and_then(Value::as_object).into_iter().flatten().filter_map(|(n, e)| {
            // An index kept before entries had a vector: empty, which asks nothing of a block.
            let vector = e.get("vector").and_then(Value::as_object).into_iter().flatten().filter_map(|(d, r)| Some((d.clone(), r.as_u64()?))).collect();
            Some((n.clone(), Entry { plugin: e.get("plugin")?.as_str()?.to_string(), key: e.get("key")?.as_str()?.to_string(), seq: e.get("seq")?.as_u64()?, rev: e.get("rev").and_then(Value::as_u64), vector }))
        });
        let dashboard = v.get("dashboard").and_then(|d| Some((d.get("seq")?.as_u64()?, d.get("hash")?.as_str()?.to_string())));
        let board_replaced = v.get("replaced").and_then(Value::as_array).into_iter().flatten().filter_map(|r| {
            let how = match r.get("how").and_then(Value::as_str) {
                Some("deleted_here") => "deleted_here",
                Some("deleted_there") => "deleted_there",
                _ => "changed",
            };
            Some(ReplacedPart { key: r.get("key")?.as_str()?.to_string(), mine: r.get("mine").cloned().unwrap_or(Value::Null), by: r.get("by")?.as_str()?.to_string(), page: r.get("page").and_then(Value::as_str).map(String::from), how })
        });
        let board_unfit = v.get("unfit").and_then(Value::as_object).into_iter().flatten().filter_map(|(n, s)| Some((n.clone(), s.as_u64()?))).collect();
        let too_new = v.get("newer").and_then(Value::as_object).into_iter().flatten().filter_map(|(n, t)| {
            Some((n.clone(), TooNew { plugin: t.get("plugin")?.as_str()?.to_string(), key: t.get("key")?.as_str()?.to_string(), version: u32::try_from(t.get("v")?.as_u64()?).ok()? }))
        });
        let order = v.get("order").filter(|o| o.is_array()).cloned();
        Index { cursor: v.get("cursor").and_then(Value::as_u64).unwrap_or(0), blocks: blocks.collect(), dashboard, board_replaced: board_replaced.collect(), board_unfit, board_order: order, too_new: too_new.collect() }
    }
}

pub use board::{Dashboard, HeldBoard, ReplacedPart};
use board::BOARD;

/// A change a pull did not apply, because it would take too much out (docs/sync.md §7.7).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Held {
    pub name: String,
    pub plugin: String,
    pub key: String,
    pub by: String,
    pub have: usize,
    pub lose: usize,
    /// The block's write that is held. The cursor stays before it, so it is asked for again
    /// until the user decides, also by a Glyx started since.
    pub seq: u64,
}

/// One thing a round did, for the log a person reads (service.rs): `what` is "sent",
/// "received", "merged" or "held"; `by` the computer that wrote what came.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Event {
    pub what: &'static str,
    pub plugin: String,
    pub key: String,
    pub by: String,
}

/// What one round did.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Round {
    pub pushed: usize,
    pub pulled: usize,
    /// Blocks sealed with a generation of the key this computer lacks: the keyring is asked again.
    pub need_keys: bool,
    /// Blocks that did not open or name another key than theirs: left alone, and said.
    pub rejected: Vec<String>,
    /// Keys another computer held differently at the same write, fetched again (plugin, key).
    pub differed: Vec<(String, String)>,
    /// Blocks this computer could not take for a reason of its own (a full store, a folder
    /// that takes no writes): asked for again, the cursor staying before the first of them.
    pub failed: Vec<(String, u64)>,
    /// The place numbers its writes from before where this computer had read (it was put back
    /// from a copy): this computer meets it again as a new one.
    pub reset: bool,
    /// A key left for later (a large value still being typed, `TYPING_QUIET`): a round is due
    /// in this many ms.
    pub later: Option<u64>,
    /// Blocks of a save of several keys whose other blocks are not at the place yet (batch.rs):
    /// asked for again, the cursor staying before the first of them.
    pub waiting: Vec<(String, u64)>,
}

/// How many blocks a round checks against the other computers beside those it sent or took.
const AUDIT: usize = 12;

/// A note of a deleted item is kept this long at least, whatever the computers have read: a
/// change held on one of them (the fuse) waits for its user that long.
const GONE_KEPT_MS: u64 = 30 * 86_400_000;

/// A plain value the user makes larger than this (a note being written) and changes again within
/// `TYPING_MOST` of sending it goes once it was left alone for `TYPING_QUIET`, or `TYPING_MOST`
/// after the first change not sent, instead of a second after each change (docs/sync.md
/// §7.11). Its first change after a quiet while goes at once; on disk each is saved at once.
const TYPING_BYTES: usize = 4 * 1024;
const TYPING_QUIET: u64 = 10_000;
const TYPING_MOST: u64 = 30_000;

/// A pull takes out no more than this share of a key's items, of keys with at least `FUSE_MIN`.
const FUSE_PERCENT: usize = 30;
const FUSE_MIN: usize = 10;

pub struct Engine {
    storage: Arc<Storage>,
    transport: Box<dyn Transport>,
    pub keys: SpaceKeys,
    device: String,
    pub index: Index,
    /// The plugins the user keeps off this computer's sync (docs/sync.md §6.2).
    pub off: HashSet<String>,
    /// What to look at in the next push: a plugin's keys, or all of its keys (None).
    marks: HashMap<String, Option<HashSet<String>>>,
    pub held: Vec<Held>,
    /// The held changes the user let through.
    allowed: HashSet<String>,
    told: Option<Told>,
    told_copy: Option<ToldCopy>,
    /// Told that what another computer wrote of a key waits for a page of its plugin.
    told_held: Option<ToldCopy>,
    /// This computer's name, sent with what it writes so the others can say whose it is.
    pub name: String,
    /// glyx.yml, when this computer shares its dashboard with the others; None: it keeps its own.
    pub dashboard: Option<Arc<dyn Dashboard>>,
    /// A change to the dashboard that waits for the user (it would drop the file's comments),
    /// and what they said of it (true: put it in; false: keep this computer's).
    pub held_board: Option<HeldBoard>,
    board_say: Option<bool>,
    /// The shared parts of glyx.yml as the last push read them (None: not yet since Glyx
    /// started, or the file did not read): once they are another, the parts that did not go
    /// in (`Index::board_unfit`) are tried again.
    board_unfit_file: Option<u64>,
    /// The widgets on the pages this computer keeps its own of (`sync: false`): what they keep
    /// stays here too. As the dashboard was last read.
    pub board_own: HashSet<String>,
    /// Whether the dashboard's pages were read since it is shared (or Glyx started): until
    /// then no widget's own is sent or taken, as its page may be one this computer keeps.
    board_read: bool,
    /// Whether this computer's pages were made a profile of its own before it first meets the
    /// others' (`claim_board`, docs/profiles.md §6.5): until then no part goes or comes.
    board_claimed: bool,
    /// What this computer holds of the blocks it sent or took this round, to tell the place.
    sums: Vec<super::transport::Sum>,
    /// Where the walk over the index is, a few blocks a round (`audit`).
    walked: Option<String>,
    /// The blocks already fetched again for differing, by the write they were at: once each.
    healed: HashSet<(String, u64)>,
    /// The write every computer still in use has read up to, as the place last said.
    floor: u64,
    /// The cursor this computer last told the place.
    acked: u64,
    /// What was done since the service last asked (`take_events`).
    events: Vec<Event>,
    /// Only what the user made is sent (a metered connection, battery saver: §7.11); the rest
    /// stays marked for when this is off again.
    pub thrifty: bool,
    /// Everything marked goes now, typed or not (Quit).
    pub rush: bool,
    /// The large values being typed (`TYPING_BYTES`): per plugin and key, the first change not
    /// sent, the last, and the revision it was at.
    typing: HashMap<(String, String), (u64, u64, u64)>,
    /// When each large value the user makes was last sent.
    typed_sent: HashMap<(String, String), u64>,
    /// Keys the store saved in one save, to send together (batch.rs): the plugin, the keys,
    /// and how many times the place refused them as one.
    together: Vec<(String, Vec<String>, u8)>,
    /// How many saves of several keys this engine sent, for the marks' ids.
    batches: u64,
    /// Since when this computer waits for the rest of a save's blocks, by the save's id.
    batch_wait: HashMap<String, u64>,
    /// While a save's blocks are taken in one go: what the pages are to be told after.
    gather: Option<Vec<batch::Gathered>>,
    in_batch: bool,
    /// The parts of large values known to be at the place, and since when (parts.rs).
    parts_known: HashMap<String, u64>,
    /// Parts this push found at the place and listed without sending (`send_parts`), looked for
    /// again once it is through (`recheck_reused`).
    reused: Vec<(String, Vec<u8>, Option<String>)>,
    /// Where this computer keeps the parts it received or sent (parts.rs); None: nowhere.
    pub parts_dir: Option<std::path::PathBuf>,
    /// The group's spaces other than Everything, and what goes in which (spaces.rs).
    pub spaces: spaces::Spaces,
    /// The collections the user keeps off this computer's sync: (plugin, collection).
    pub off_cols: HashSet<(String, String)>,
    /// Blocks fetched this pull to see whether a save's others had come (batch.rs), and not
    /// taken then: the pull takes them from here instead of fetching them again.
    fetched: HashMap<String, (Vec<u8>, u64)>,
    /// A block sealed with a generation of the key below this is not taken (0: any is). A
    /// group with no server sets it to the generation made when a computer was last removed
    /// (folder/member.rs): with nobody to refuse that computer's writes, they are told by the
    /// key they are under.
    pub floor_epoch: u32,
}

/// One key's block as it is to be sent (`outgoing`), and what is noted once it went through.
struct Outgoing {
    name: String,
    plugin: String,
    key: String,
    rev: u64,
    vector: Vector,
    value: Value,
    body: Vec<u8>,
    expect: Option<u64>,
}

/// The key a computer's own copy of `key` is sent under: one block per computer, which only
/// that computer writes.
fn copy_key(device: &str, key: &str) -> String {
    format!("@dev/{device}/{key}")
}

/// A block's size is rounded up to a step, so the place cannot tell from it that a note grew by
/// a line (docs/sync.md §7.11): to the next 1 KB up to 16 KB, to the next 16 KB above.
fn padded(len: usize) -> usize {
    let step = if len <= 16 * 1024 { 1024 } else { 16 * 1024 };
    len.div_ceil(step) * step
}

fn pack(doc: &Value) -> Vec<u8> {
    pack_bytes(doc.to_string().as_bytes())
}

fn pack_bytes(plain: &[u8]) -> Vec<u8> {
    let mut out = zstd::stream::encode_all(plain, 3).unwrap_or_default();
    // The filling is a frame zstd skips (its magic number, its length, then that many bytes):
    // whoever unpacks reads past it without knowing of it.
    let fill = padded(out.len() + 8) - out.len() - 8;
    out.extend_from_slice(&0x184D_2A50u32.to_le_bytes());
    out.extend_from_slice(&(fill as u32).to_le_bytes());
    out.resize(out.len() + fill, 0);
    out
}

fn unpack(bytes: &[u8]) -> Option<Value> {
    serde_json::from_slice(&unpack_bytes(bytes)?).ok()
}

fn unpack_bytes(bytes: &[u8]) -> Option<Vec<u8>> {
    use std::io::Read;
    let mut out = Vec::new();
    zstd::stream::read::Decoder::new(bytes).ok()?.take(64 * 1024 * 1024).read_to_end(&mut out).ok()?;
    Some(out)
}

impl Engine {
    pub fn new(storage: Arc<Storage>, transport: Box<dyn Transport>, keys: SpaceKeys, device: &str, index: Index) -> Self {
        Engine { storage, transport, keys, device: device.to_string(), index, off: HashSet::new(), marks: HashMap::new(), held: Vec::new(), allowed: HashSet::new(), told: None, told_copy: None, told_held: None, name: String::new(), dashboard: None, held_board: None, board_say: None, board_unfit_file: None, board_own: HashSet::new(), board_read: false, board_claimed: false, sums: Vec::new(), walked: None, healed: HashSet::new(), floor: 0, acked: 0, events: Vec::new(), thrifty: false, rush: false, typing: HashMap::new(), typed_sent: HashMap::new(), together: Vec::new(), batches: 0, batch_wait: HashMap::new(), gather: None, in_batch: false, parts_known: HashMap::new(), reused: Vec::new(), parts_dir: None, spaces: Default::default(), off_cols: HashSet::new(), fetched: HashMap::new(), floor_epoch: 0 }
    }

    /// This computer's id in the group.
    pub fn device(&self) -> &str {
        &self.device
    }

    pub fn on_change(&mut self, told: Told) {
        self.told = Some(told);
    }

    pub fn on_copy(&mut self, told: ToldCopy) {
        self.told_copy = Some(told);
    }

    pub fn on_held(&mut self, told: ToldCopy) {
        self.told_held = Some(told);
    }

    fn did(&mut self, what: &'static str, plugin: &str, key: &str, by: &str) {
        // A log nobody reads (a test, a long run offline) does not grow without end.
        if self.events.len() < 2000 {
            self.events.push(Event { what, plugin: plugin.to_string(), key: key.to_string(), by: by.to_string() });
        }
    }

    /// What was done since the last call, in order.
    pub fn take_events(&mut self) -> Vec<Event> {
        std::mem::take(&mut self.events)
    }

    /// The keys this computer and the place agree on, by plugin: what has versions to look at.
    pub fn synced_keys(&self) -> BTreeMap<String, Vec<String>> {
        let mut out: BTreeMap<String, Vec<String>> = BTreeMap::new();
        // (None of a dashboard block noted without its key, board.rs `take_board`.)
        for e in self.index.blocks.values().filter(|e| !e.key.starts_with('@') && !e.key.is_empty()) {
            out.entry(e.plugin.clone()).or_default().push(e.key.clone());
        }
        out.values_mut().for_each(|keys| keys.sort());
        out
    }

    /// Notes that keys of `plugin` were saved (none named: any of them).
    pub fn note(&mut self, plugin: &str, keys: &[String]) {
        match (self.marks.entry(plugin.to_string()).or_insert_with(|| Some(HashSet::new())), keys.is_empty()) {
            (slot, true) => *slot = None,
            (Some(set), false) => set.extend(keys.iter().cloned()),
            (None, false) => {}
        }
    }

    /// Every plugin with data is looked at in the next push: at the start, and after a change
    /// of what this computer syncs.
    pub fn note_all(&mut self) {
        for p in self.storage.plugins() {
            self.marks.insert(p, None);
        }
    }

    pub fn has_marks(&self) -> bool {
        !self.marks.is_empty()
    }

    /// The declaration of `key` when it is one this computer syncs: a shared state of a plugin
    /// the user did not keep off.
    fn synced(&self, plugin: &str, key: &str, decls: &[Decl]) -> Option<Decl> {
        if self.off.contains(plugin) {
            return None;
        }
        // A widget's own: with the dashboard, on a computer that shares it.
        if let Some(own) = widget_own(key) {
            // A widget on a page this computer keeps its own of (board.rs): its data stays here too.
            let widget = key["@w/".len()..].split_once('/').map_or("", |(w, _)| w);
            if self.dashboard.is_none() || !self.board_read || own.starts_with('@') || self.board_own.contains(widget) {
                return None;
            }
            return decl_for(key, decls).filter(|d| d.kind != Kind::Cache && widget_class(d) == Class::Shared).cloned();
        }
        if key.starts_with('@') {
            return None;
        }
        let decl = decls.iter().find(|d| d.scope == Scope::Plugin && d.kind != Kind::Cache && d.matches(key)).filter(|d| class_of(d) == Class::Shared)?;
        // A collection kept off, or a space this computer is not in (spaces.rs).
        if spaces::collection_in(&self.storage, plugin, decl, key).is_some_and(|c| self.off_cols.contains(&(plugin.to_string(), c))) || self.name_for(plugin, key, decls).is_none() {
            return None;
        }
        Some(decl.clone())
    }

    /// Whether this computer syncs anything of a plugin with these states: shared ones (and
    /// with `device_too`, each computer's own), and its widgets' own while it shares the dashboard.
    fn shares(&self, decls: &[Decl], device_too: bool) -> bool {
        let plugin = decls.iter().any(|d| d.scope == Scope::Plugin && (class_of(d) == Class::Shared || (device_too && class_of(d) == Class::Device)));
        plugin || (self.dashboard.is_some() && decls.iter().any(|d| d.scope == Scope::Widget && widget_class(d) == Class::Shared))
    }

    /// This computer shares its dashboard (`board`), or keeps its own (None). Turned on, the
    /// widgets' own states come along: those of other computers it saw while it kept its own
    /// are asked for again, and met as two computers that both hold data meet.
    pub fn share_dashboard(&mut self, board: Option<Arc<dyn Dashboard>>) {
        let on = board.is_some();
        self.dashboard = board;
        self.index.dashboard = None;
        self.held_board = None;
        // What was kept or waits of the dashboard as it was shared before goes with it.
        self.board_say = None;
        self.index.board_replaced.clear();
        self.index.board_unfit.clear();
        self.index.board_order = None;
        self.board_read = false;
        self.board_claimed = false;
        self.read_board_own();
        if on {
            self.index.blocks.retain(|_, e| widget_own(&e.key).is_none() && e.plugin != BOARD);
            self.index.cursor = 0;
            self.note_all();
        }
    }

    /// The declaration of `key` when each computer keeps its own of it, which this one sends
    /// and takes the others' of.
    fn apart(&self, plugin: &str, key: &str, decls: &[Decl]) -> Option<Decl> {
        if key.starts_with('@') || self.off.contains(plugin) {
            return None;
        }
        decls.iter().find(|d| d.scope == Scope::Plugin && d.kind != Kind::Cache && d.matches(key)).filter(|d| class_of(d) == Class::Device).cloned()
    }

    /// Sends what changed here since the last agreement. A block another computer wrote
    /// meanwhile is pulled and merged first, and the result sent.
    pub fn push(&mut self, now: u64) -> Result<Round, Failure> {
        let mut round = Round::default();
        // The dashboard first: which widgets are on pages this computer keeps its own of is
        // known before any of their keys goes.
        self.push_board(&mut round)?;
        // A save the place refused stays together for the next push: its keys do not go one
        // by one in this one, and the rest does.
        let (held_back, refused) = self.push_together(now, &mut round)?;
        let marks = std::mem::take(&mut self.marks);
        let mut left: HashMap<String, Option<HashSet<String>>> = HashMap::new();
        let mut failed = None;
        for (plugin, keys) in marks {
            if failed.is_some() {
                left.insert(plugin, keys);
                continue;
            }
            let decls = self.storage.decls(&plugin);
            // A plugin that shares nothing, or that the user keeps off this computer, is not
            // read at all: listing its keys reads its whole folder.
            if self.off.contains(&plugin) || !self.shares(&decls, true) {
                continue;
            }
            let keys: Vec<String> = match &keys {
                Some(set) => set.iter().cloned().collect(),
                None => self.storage.group_revs(&plugin).into_iter().map(|(k, _)| k).collect(),
            };
            let mut undone: HashSet<String> = HashSet::new();
            for key in keys {
                if failed.is_some() || held_back.contains(&(plugin.clone(), key.clone())) {
                    undone.insert(key);
                    continue;
                }
                let (shared, apart) = (self.synced(&plugin, &key, &decls), self.apart(&plugin, &key, &decls));
                // On a metered connection or battery saver, what the user did not make waits.
                if self.thrifty && !self.rush && shared.as_ref().or(apart.as_ref()).is_some_and(|d| d.kind != Kind::User) {
                    undone.insert(key);
                    continue;
                }
                let sent = if shared.is_some() {
                    self.push_key(&plugin, &key, &decls, now, &mut round)
                } else if apart.is_some() {
                    self.push_copy(&plugin, &key, &decls, &mut round)
                } else {
                    continue;
                };
                match sent {
                    Ok(()) => {}
                    Err(f) => {
                        failed = Some(f);
                        undone.insert(key);
                    }
                }
            }
            if !undone.is_empty() {
                left.insert(plugin, Some(undone));
            }
        }
        // What was not sent stays marked: the next push takes it up, the disk has it either way.
        for (plugin, keys) in left {
            match keys {
                Some(set) => self.note(&plugin, &set.into_iter().collect::<Vec<_>>()),
                None => {
                    self.marks.insert(plugin, None);
                }
            }
        }
        if let Some(f) = failed.or(refused) {
            return Err(f);
        }
        // Everything went: a place that does not answer now is asked at the next push, which
        // still has the parts to look for.
        if let Err(f) = self.recheck_reused(now) {
            log::warn!("sync: the parts found at the sync place were not looked for again: {f:?}");
        }
        Ok(round)
    }

    /// Sends `key` when it changed here since the last agreement.
    fn push_key(&mut self, plugin: &str, key: &str, decls: &[Decl], now: u64, round: &mut Round) -> Result<(), Failure> {
        // Twice at most: a block another computer wrote first is taken in, then the result goes.
        for _ in 0..3 {
            let Some(out) = self.outgoing(plugin, key, decls, now, round, None)? else { return Ok(()) };
            match self.transport.put(&out.name, &out.body, out.expect) {
                Ok(seq) => {
                    self.sent(out, seq, round);
                    return Ok(());
                }
                Err(PutError::Conflict(_)) => self.met(&out.name, now, round)?,
                Err(PutError::Failed(f)) => return Err(f),
            }
        }
        // Still not through (the other computer writes it again and again): left for the next push.
        self.note(plugin, &[key.to_string()]);
        Ok(())
    }

    /// The block of `key` to send now; None when there is nothing to send (the two agree, what
    /// another computer wrote waits for a page to merge it, a large value is being typed).
    /// `batch`: the mark of the save it was written in with others (batch.rs).
    fn outgoing(&mut self, plugin: &str, key: &str, decls: &[Decl], now: u64, round: &mut Round, batch: Option<&Value>) -> Result<Option<Outgoing>, Failure> {
        let space = self.space_for(plugin, key, decls);
        let Some(name) = self.name_for(plugin, key, decls) else { return Ok(None) };
        // Its label took it to another space since it was last sent: said where it was.
        self.leave_moved(plugin, key, decls, &name)?;
        // What another computer wrote of it waits for the plugin's page to merge with this
        // computer's (`"merge": true`): what the page makes of the two is what goes, not this
        // computer's over the other's.
        let own_merge = decl_for(key, decls).is_some_and(|d| d.raw.get("merge") == Some(&Value::Bool(true)));
        if own_merge && crate::svc::storage::held_entries(Some(&self.storage.get(plugin, &format!("@import/{key}")))).iter().any(|e| e["merge"] == true) {
            return Ok(None);
        }
        let Some(group) = self.storage.group_out(plugin, key) else { return Ok(None) };
        let rev = group.get("rev").and_then(Value::as_u64).unwrap_or(0);
        if self.index.blocks.get(&name).is_some_and(|e| e.rev == Some(rev)) || (batch.is_none() && self.typed(plugin, key, decls, &group, now, round)) {
            return Ok(None);
        }
        let known = self.index.blocks.get(&name);
        let decl = decl_for(key, decls).map(|d| json!({ &d.name: d.raw })).unwrap_or(Value::Null);
        // What this write includes: all the value agreed on did, and this computer's own now.
        let mut vector = known.map(|e| e.vector.clone()).unwrap_or_default();
        vector.insert(self.device.clone(), rev);
        let mut doc = json!({ "f": 1, "plugin": plugin, "key": key, "by": self.device, "name": self.name, "group": group, "decl": decl, "seen": vector });
        if let Some(batch) = batch {
            doc["batch"] = batch.clone();
        }
        let value = doc["group"]["entries"].get(key).cloned().unwrap_or(Value::Null);
        // Not written there yet (a key whose label moved it, spaces.rs `carry_agreement`): sent as new.
        let expect = known.map(|e| e.seq).filter(|s| *s > 0);
        // A large one goes in parts, sent first (parts.rs).
        let doc = self.parted(doc, now, space.as_deref())?;
        let Some(body) = self.seal_in(space.as_deref(), &name, &pack(&doc)) else { return Err(Failure::Refused("this computer has no key of the space".into())) };
        Ok(Some(Outgoing { name, plugin: plugin.to_string(), key: key.to_string(), rev, vector, value, body, expect }))
    }

    /// A block that went through at write `seq`: what the two agree on now.
    fn sent(&mut self, out: Outgoing, seq: u64, round: &mut Round) {
        self.sums.push((out.name.clone(), seq, self.keys.digest(&out.value)));
        self.did("sent", &out.plugin, &out.key, "");
        self.index.blocks.insert(out.name, Entry { plugin: out.plugin, key: out.key, seq, rev: Some(out.rev), vector: out.vector });
        round.pushed += 1;
    }

    /// A write refused because another computer wrote block `name` first: that one is taken in
    /// (merged), so the next try sends the result. Gone from the place since: sent as new.
    fn met(&mut self, name: &str, now: u64, round: &mut Round) -> Result<(), Failure> {
        match self.transport.get(name)? {
            Some((body, seq)) => self.take(name, seq, &body, None, now, round),
            None => {
                self.index.blocks.remove(name);
            }
        }
        Ok(())
    }

    /// Whether `key`, a large value the user is typing, waits (`TYPING_QUIET`): it stays
    /// marked, and the round says when to look again.
    fn typed(&mut self, plugin: &str, key: &str, decls: &[Decl], group: &Value, now: u64, round: &mut Round) -> bool {
        let slot = (plugin.to_string(), key.to_string());
        // Text being written: a plain value. A list or a map changes by a click at a time
        // (a task ticked), and each goes at once.
        let user = decl_for(key, decls).is_some_and(|d| d.kind == Kind::User && !d.shape.has_items());
        let rev = group.get("rev").and_then(Value::as_u64).unwrap_or(0);
        if self.rush || !user || group.get("entries").and_then(|e| e.get(key)).map_or(0, |v| v.to_string().len()) <= TYPING_BYTES {
            self.typing.remove(&slot);
            self.typed_sent.remove(&slot);
            return false;
        }
        if !self.typing.contains_key(&slot) {
            // Not sent lately: this change goes now; the next ones within a while wait.
            if self.typed_sent.get(&slot).is_none_or(|t| now >= t + TYPING_MOST) {
                self.typed_sent.insert(slot, now);
                return false;
            }
            self.typing.insert(slot.clone(), (now, now, rev));
        }
        let run = self.typing.get_mut(&slot).expect("just put");
        if run.2 != rev {
            (run.1, run.2) = (now, rev);
        }
        let due = (run.1 + TYPING_QUIET).min(run.0 + TYPING_MOST);
        if now >= due {
            self.typing.remove(&slot);
            self.typed_sent.insert(slot, now);
            return false;
        }
        round.later = Some(round.later.map_or(due - now, |l| l.min(due - now)));
        self.note(plugin, &[key.to_string()]);
        true
    }

    /// Takes in what other computers wrote since the last pull.
    pub fn pull(&mut self, wait: Duration, now: u64) -> Result<Round, Failure> {
        let mut round = Round::default();
        // Which widgets are on pages this computer keeps its own of, known before any of their
        // keys is taken (`synced`): not only once a push has read the dashboard.
        self.read_board_own();
        self.claim_board();
        // The spaces this computer is in, read once a run before anything is taken.
        if !self.spaces.loaded {
            self.refresh_spaces()?;
            self.spaces.loaded = true;
            self.spaces.outside_due = true;
        }
        let (changes, next) = self.transport.changes(self.index.cursor, wait)?;
        // The place went back in its numbering (its folder was put back from a copy): its
        // latest number is below one this computer read or saw a block at, or a block is at a
        // lower number than the one this computer saw it at. What this computer believes of the numbers no longer holds: it
        // forgets it, and the next round meets the place as two that both hold data do.
        // Nothing is taken out on either side.
        let seen = self.index.blocks.values().map(|e| e.seq).chain(self.index.dashboard.iter().map(|d| d.0)).max().unwrap_or(0);
        let went_back = next < self.index.cursor.max(seen) || changes.iter().any(|c| self.index.blocks.get(&c.name).is_some_and(|e| e.seq > c.seq));
        if went_back {
            // What was kept of the dashboard for the user to choose is theirs still.
            self.index = Index { board_replaced: std::mem::take(&mut self.index.board_replaced), ..Index::default() };
            self.note_all();
            self.did("reset", "", "", "");
            round.reset = true;
            return Ok(round);
        }
        for c in changes {
            // A part of a large value: fetched when a block lists it (parts.rs).
            if parts::is_part(&c.name) {
                continue;
            }
            if self.index.blocks.get(&c.name).is_some_and(|e| e.seq >= c.seq) {
                continue;
            }
            // Held at this write already, and the user has not said: not fetched again.
            if !self.allowed.contains(&c.name) && self.held.iter().any(|h| h.name == c.name && h.seq >= c.seq) {
                continue;
            }
            let got = match self.fetched.remove(&c.name).filter(|(_, seq)| *seq >= c.seq) {
                Some(had) => Some(had),
                None => self.transport.get(&c.name)?,
            };
            let Some((body, seq)) = got else { continue };
            self.take(&c.name, seq, &body, Some(&c.by), now, &mut round);
        }
        self.fetched.clear();
        // What a later version of its plugin wrote, now that the plugin here is another version
        // than the one that could not read it: fetched and taken as any block is.
        let mut versions: HashMap<String, Vec<Decl>> = HashMap::new();
        let again: Vec<String> = self.index.too_new.iter().filter(|(_, t)| {
            let decls = versions.entry(t.plugin.clone()).or_insert_with(|| self.storage.decls(&t.plugin));
            decl_for(&t.key, decls).is_some_and(|d| d.version != t.version)
        }).map(|(name, _)| name.clone()).collect();
        for name in again {
            self.index.too_new.remove(&name);
            if let Some((body, seq)) = self.transport.get(&name)? {
                self.take(&name, seq, &body, None, now, &mut round);
            }
        }
        if self.spaces.due {
            self.refresh_spaces()?;
        }
        // A block that needs a key this computer lacks is asked for again once it has the key;
        // a held one until the user decides (the index is kept across runs, `held` is not).
        if !round.need_keys {
            let waits = self.held.iter().map(|h| h.seq).chain(round.failed.iter().chain(&round.waiting).map(|(_, seq)| *seq)).min();
            self.index.cursor = waits.map_or(next, |seq| seq.saturating_sub(1).min(next));
        }
        // Into a space since: what went by of it while outside is asked for again.
        if std::mem::take(&mut self.spaces.rescan) {
            self.index.cursor = 0;
            self.note_all();
        }
        Ok(round)
    }

    /// Seals every block of the place again with the newest generation of the key, after a
    /// computer was removed from a group with no server: from then on a block under an older
    /// generation is one the removed computer wrote, or one written by a computer that had
    /// not heard yet (which sends it again when it has). What the blocks hold does not
    /// change. How many it sealed.
    pub fn reseal(&mut self) -> Result<usize, Failure> {
        let Some((latest, _)) = self.keys.latest() else { return Ok(0) };
        let (changes, _) = self.transport.changes(0, Duration::ZERO)?;
        let mut done = 0;
        for c in changes {
            // A part holds what its name says, which only a holder of the names' key can make:
            // under an older generation it tells a removed computer nothing it did not have,
            // and what is written from now on is under the new one. Not sent again. (A
            // snapshot's list is: one under an older generation is not believed, snapshots.rs.)
            if c.name.starts_with('p') {
                continue;
            }
            let Some((body, seq)) = self.transport.get(&c.name)? else { continue };
            if super::crypto::epoch_of(&body) == Some(latest) {
                continue;
            }
            // One that does not open is not this computer's to seal: left as it is.
            let Some(sealed) = self.keys.open(&c.name, &body).ok().and_then(|plain| self.keys.seal(&c.name, &plain)) else { continue };
            match self.transport.put(&c.name, &sealed, Some(seq)) {
                Ok(new) => {
                    done += 1;
                    // The same value under another key: what was agreed on still is.
                    if let Some(e) = self.index.blocks.get_mut(&c.name).filter(|e| e.seq == seq) {
                        e.seq = new;
                    }
                }
                // Written meanwhile: by a member with the new key, or the next look meets it.
                Err(PutError::Conflict(_)) => {}
                Err(PutError::Failed(f)) => return Err(f),
            }
        }
        if done > 0 {
            self.did("resealed", "", "", "");
        }
        Ok(done)
    }

    /// A block under a generation of the key from before a computer was removed
    /// (`floor_epoch`): not taken. What this computer holds of it is sent in its place, so a
    /// write the removed computer made after it went does not stand, and one a member made
    /// before it heard is met again by that member's own next round.
    fn outdated(&mut self, name: &str, seq: u64, body: &[u8]) -> bool {
        // Everything's floor (a folder's group), or the cut of the space the block is in.
        let below = match super::crypto::space_of(body) {
            None => super::crypto::epoch_of(body).is_some_and(|e| e < self.floor_epoch),
            Some((id, e)) => e < self.space_cut(&id),
        };
        if !below {
            return false;
        }
        if let Some(e) = self.index.blocks.get_mut(name) {
            (e.seq, e.rev) = (seq, None);
            let (plugin, key) = (e.plugin.clone(), e.key.clone());
            // A computer's own copy is under its own name; the others' are theirs to send.
            match key.strip_prefix("@dev/").and_then(|r| r.split_once('/')) {
                Some((of, real)) if of == self.device => self.note(&plugin, &[real.to_string()]),
                Some(_) => {}
                None => self.note(&plugin, std::slice::from_ref(&key)),
            }
            self.did("outdated", &plugin, &key, "");
        }
        true
    }

    /// Takes block `name` as the place has it (`seq`) into the store.
    fn take(&mut self, name: &str, seq: u64, body: &[u8], by: Option<&str>, now: u64, round: &mut Round) {
        if self.outdated(name, seq, body) {
            return;
        }
        let plain = match self.open_any(name, body) {
            Ok(p) => p,
            Err(Unopened::NoKey(_)) => {
                round.need_keys = true;
                return;
            }
            // A space this computer is not in: not its to take, and no fault of the block's.
            Err(Unopened::Outside) => return,
            // A space it is in, under a generation it has not read: asked for again once it has.
            Err(Unopened::SpaceKey(_)) => {
                self.spaces.due = true;
                return round.waiting.push((name.to_string(), seq));
            }
            Err(Unopened::Damaged) => {
                round.rejected.push(name.to_string());
                return;
            }
        };
        // A large value came in parts: put back together, or waited for while a part is not there.
        let doc = match self.whole(unpack(&plain).unwrap_or(Value::Null), now) {
            parts::Whole::Doc(doc) => doc,
            parts::Whole::Missing if self.part_late(name, now) => return round.waiting.push((name.to_string(), seq)),
            _ => return round.rejected.push(name.to_string()),
        };
        let text = |k: &str| doc.get(k).and_then(Value::as_str).unwrap_or("");
        let (plugin, key) = (text("plugin").to_string(), text("key").to_string());
        // A part of another computer's dashboard (board.rs), in Everything.
        if plugin == BOARD && Self::block_space(body).is_none() && self.keys.name(&plugin, &key) == name {
            return self.take_board_doc(name, seq, &doc, round);
        }
        // The list of spaces and their keyrings (spaces.rs), in Everything.
        if plugin == spaces::SPACES && Self::block_space(body).is_none() && self.keys.name(&plugin, &key) == name {
            if key == "list" {
                let list = doc.get("list").cloned().unwrap_or(Value::Null);
                self.take_list(&list, seq);
            } else {
                self.spaces.due = true;
            }
            self.index.blocks.insert(name.to_string(), Entry { plugin, key, seq, ..Entry::default() });
            return;
        }
        // The name is made from the plugin and the key, with the names key of the space it is
        // sealed in: a block put under another's name (a place that swaps them) is not that key's.
        let named = self.keys_in(Self::block_space(body).as_deref()).map(|k| k.name(&plugin, &key));
        if doc.get("f").and_then(Value::as_u64) != Some(1) || !crate::plugins::valid_id(&plugin) || key.is_empty() || named.as_deref() != Some(name) {
            round.rejected.push(name.to_string());
            return;
        }
        // Who wrote it is what the block itself says (sealed with it), not what the place says.
        let _ = by;
        let by = text("by").to_string();
        if let Some((of, real)) = key.strip_prefix("@dev/").and_then(|r| r.split_once('/')) {
            return self.take_copy(name, seq, &doc, (&plugin, of, real), round);
        }
        // Moved by its label to another space (spaces.rs `leave_moved`).
        if let Some(moved) = doc.get("moved") {
            return self.take_moved(name, seq, &plugin, &key, moved);
        }
        let known = self.index.blocks.get(name).cloned();
        let mine = by == self.device && known.as_ref().is_some_and(|e| e.seq == seq);
        if mine || known.as_ref().is_some_and(|e| e.seq >= seq) {
            return;
        }
        // The plugin's own declaration when it is installed here; else the one that came.
        let mut decls = self.storage.decls(&plugin);
        if decl_for(&key, &decls).is_none() {
            decls = crate::plugins::decls_from_raw(&plugin, doc.get("decl").unwrap_or(&Value::Null));
        }
        // What the block includes, and with it what this computer will hold once it is taken.
        let theirs = vector_of(&doc);
        // A page's label of the key, which is what put it in the space the block is in.
        if let Some(col) = doc.pointer("/group/col") {
            self.follow_label(&plugin, &key, &decls, Self::block_space(body).as_deref(), col.as_str());
        }
        let mut vector = known.as_ref().map(|e| e.vector.clone()).unwrap_or_default();
        let forward = theirs.as_ref().is_none_or(|t| includes(t, &vector));
        join(&mut vector, theirs.as_ref().unwrap_or(&Vector::new()));
        let Some(decl) = self.synced(&plugin, &key, &decls) else {
            // A widget's own while the dashboard's pages are not read yet (glyx.yml does not
            // read as a config): asked for again once they are, when it is known whether its
            // page is one this computer keeps its own of.
            if widget_own(&key).is_some() && self.dashboard.is_some() && !self.board_read {
                return round.waiting.push((name.to_string(), seq));
            }
            // Not one this computer syncs: seen, and left where it is.
            self.index.blocks.insert(name.to_string(), Entry { plugin, key, seq, rev: known.and_then(|e| e.rev), vector });
            return;
        };
        // One of several keys saved together: taken with the others once they are all here.
        if !self.in_batch {
            if let Some(tag) = doc.get("batch").filter(|t| t.get("of").and_then(Value::as_object).is_some_and(|o| o.len() > 1)) {
                match self.batch_members(name, &by, tag, now) {
                    None => round.waiting.push((name.to_string(), seq)),
                    Some(members) => self.take_batch((name, seq, body), members, now, round),
                }
                return;
            }
        }
        let group = doc.get("group").cloned().unwrap_or(Value::Null);
        let rev_here = self.storage.group_rev(&plugin, &key);
        let how = match &known {
            None if rev_here > 0 => Take::Import,
            None => Take::Replace,
            Some(e) if e.rev != Some(rev_here) => Take::Merge,
            // Nothing changed here since the two agreed, but the block was written without
            // what this computer last sent or had taken (`Vector`): in its place, that would
            // be lost. Merged, nothing is, and what comes of it is sent.
            Some(_) if !forward => Take::Merge,
            Some(_) => Take::Replace,
        };
        if how != Take::Import && decl.kind == Kind::User && !self.allowed.contains(name) {
            let (have, lose) = self.storage.group_loss(&plugin, &key, &decl, &group, how);
            if have >= FUSE_MIN && lose * 100 > have * FUSE_PERCENT {
                self.held.retain(|h| h.name != name);
                self.did("held", &plugin, &key, &by);
                self.held.push(Held { name: name.to_string(), plugin, key, by, have, lose, seq });
                return;
            }
        }
        let agreed = known.as_ref().and_then(|e| e.rev);
        let taken = match self.storage.group_in(StateKey { plugin: &plugin, lab: None, key: &key }, &decl, &group, (how, agreed), by > self.device, now) {
            Ok(t) => t,
            Err(e) => {
                // This computer's own trouble (its store is full, its folder takes no writes),
                // not the block's: asked for again, not passed over.
                log::warn!("sync: {plugin} \"{key}\" from another computer was not taken: {}", e.message);
                round.failed.push((name.to_string(), seq));
                return;
            }
        };
        if taken.newer {
            // Written by a later version of the plugin than this computer has. Left as it is:
            // the index still says the block's number before it, so what this computer writes
            // of the key meets it (and merges) instead of going over it. Noted, to be asked for
            // again once the plugin here is updated: the pull is past it by then, and with no
            // write of the key on either side the old value stayed here, said to be in sync.
            self.index.too_new.insert(name.to_string(), TooNew { plugin, key, version: decl.version });
            return;
        }
        self.index.too_new.remove(name);
        self.allowed.remove(name);
        self.held.retain(|h| h.name != name);
        // The same here as there now: agreed. Else what is here is to send (a merge kept
        // something of this computer's).
        let here = self.storage.group_out(&plugin, &key);
        let value = |g: Option<&Value>| g.and_then(|g| g.get("entries")).and_then(|e| e.get(&key)).cloned();
        let same = value(here.as_ref()) == value(Some(&group)) && !taken.held;
        // The revision of the very value compared, not one read after: a page may write between.
        let rev = same.then(|| here.as_ref().and_then(|g| g.get("rev")).and_then(Value::as_u64).unwrap_or(0));
        if same {
            self.sums.push((name.to_string(), seq, self.keys.digest(&value(here.as_ref()).unwrap_or(Value::Null))));
        }
        // An older version's value waits for this computer's page to bring it up and merge it:
        // that write is what goes, not this computer's as it is, which the other would only
        // send back.
        if !same && !taken.held {
            self.note(&plugin, std::slice::from_ref(&key));
        }
        self.index.blocks.insert(name.to_string(), Entry { plugin: plugin.clone(), key: key.clone(), seq, rev, vector });
        round.pulled += 1;
        if taken.written.is_some() {
            let writer = if text("name").is_empty() { by.as_str() } else { text("name") };
            self.did(if how == Take::Replace { "received" } else { "merged" }, &plugin, &key, writer);
        }
        if let (true, Some(told)) = (taken.held, &self.told_held) {
            told(&plugin, &decl, &key, &json!({ "id": by, "name": text("name") }));
        }
        let from = json!({ "id": by, "name": text("name") });
        match (self.gather.as_mut(), &self.told, taken.written) {
            (Some(gather), _, Some(written)) => gather.push((plugin, decls, key, written, from)),
            (None, Some(told), Some(written)) => told(&plugin, &decls, &[(key, written)], &from),
            _ => {}
        }
    }

    /// The user let a held change through: the next pull applies it.
    pub fn allow(&mut self, name: &str) {
        if self.held.iter().any(|h| h.name == name) {
            self.allowed.insert(name.to_string());
            // The cursor stayed before it (`pull`): the next pull fetches it.
        }
    }

    /// The user keeps this computer's instead: it is sent over the held change.
    pub fn keep_mine(&mut self, name: &str, now: u64) -> Result<(), Failure> {
        let Some(h) = self.held.iter().find(|h| h.name == name).cloned() else { return Ok(()) };
        if let Some((body, seq)) = self.transport.get(name)? {
            // This computer's goes over the held one knowingly: it says it has seen it, so the
            // others take it in the held one's place and do not merge the two again.
            let mut vector = self.index.blocks.get(name).map(|e| e.vector.clone()).unwrap_or_default();
            if let Some(theirs) = self.open_any(name, &body).ok().and_then(|plain| vector_of(&unpack(&plain)?)) {
                join(&mut vector, &theirs);
            }
            self.index.blocks.insert(name.to_string(), Entry { plugin: h.plugin.clone(), key: h.key.clone(), seq, rev: None, vector });
        }
        self.held.retain(|x| x.name != name);
        self.note(&h.plugin, &[h.key]);
        self.push(now).map(|_| ())
    }

    /// A few of the blocks this computer believes it holds as the place has them, with what it
    /// holds of them now: `AUDIT` a round, walking the index round and round, so a value that
    /// went wrong without a write (a bug, a damaged file) is found within the hour, not at its
    /// next change.
    fn audit(&mut self, now: u64) {
        let from = self.walked.take();
        let next: Vec<(String, Entry)> = self.index.blocks.range::<String, _>((from.as_ref().map_or(std::ops::Bound::Unbounded, std::ops::Bound::Excluded), std::ops::Bound::Unbounded)).take(AUDIT).map(|(n, e)| (n.clone(), e.clone())).collect();
        self.walked = (next.len() == AUDIT).then(|| next.last().map(|(n, _)| n.clone())).flatten();
        for (name, e) in next {
            if e.rev.is_none() || self.off.contains(&e.plugin) {
                continue;
            }
            let Some(group) = self.storage.group_out(&e.plugin, &e.key) else { continue };
            if group.get("rev").and_then(Value::as_u64) != e.rev {
                continue;
            }
            // Every computer still in use has read this very write: the items it notes as
            // deleted are deleted on all of them, and the notes may go (§7.6).
            if self.floor >= e.seq && group.get("gone").and_then(Value::as_object).is_some_and(|g| !g.is_empty()) {
                self.storage.gone_trim(&e.plugin, &e.key, now.saturating_sub(GONE_KEPT_MS), now);
            }
            if !self.sums.iter().any(|s| s.0 == name) {
                let value = group["entries"].get(&e.key).cloned().unwrap_or(Value::Null);
                self.sums.push((name, e.seq, self.keys.digest(&value)));
            }
        }
    }

    /// Tells the place what this computer holds, and fetches again what another holds
    /// differently at the same write: the place's block stands, as for a key nothing changed here.
    fn cross_check(&mut self, now: u64, round: &mut Round) -> Result<(), Failure> {
        self.audit(now);
        let sums = std::mem::take(&mut self.sums);
        if sums.is_empty() && self.index.cursor <= self.acked {
            return Ok(());
        }
        let acked = self.transport.ack(self.index.cursor, &sums)?;
        self.acked = self.index.cursor;
        self.floor = acked.floor;
        for name in acked.differ {
            let Some(e) = self.index.blocks.get(&name).cloned() else { continue };
            // Changed here since: what is here is on its way there, and is compared after.
            if e.rev != Some(self.storage.group_rev(&e.plugin, &e.key)) || !self.healed.insert((name.clone(), e.seq)) {
                continue;
            }
            let Some((body, seq)) = self.transport.get(&name)? else { continue };
            log::warn!("sync: {} \"{}\" was not the same on two computers; fetched again", e.plugin, e.key);
            // Taken as a block this computer has not seen: it replaces what is here.
            self.index.blocks.insert(name.clone(), Entry { seq: 0, ..e.clone() });
            self.take(&name, seq, &body, None, now, round);
            round.differed.push((e.plugin, e.key));
        }
        self.sums.clear();
        Ok(())
    }

    /// One round: what others wrote is taken in, then what changed here is sent.
    pub fn round(&mut self, wait: Duration, now: u64) -> Result<Round, Failure> {
        let mut pulled = self.pull(wait, now)?;
        let mut pushed = self.push(now)?;
        self.cross_check(now, &mut pushed)?;
        pulled.differed = std::mem::take(&mut pushed.differed);
        pulled.pushed = pushed.pushed;
        pulled.pulled += pushed.pulled;
        pulled.need_keys |= pushed.need_keys;
        pulled.rejected.extend(pushed.rejected);
        pulled.failed.extend(pushed.failed);
        pulled.waiting.extend(pushed.waiting);
        pulled.later = pushed.later;
        Ok(pulled)
    }
}

mod batch;
mod board;
mod copies;
mod history;
mod parts;
pub use parts::EMPTIED_MOST;
mod snapshots;
pub mod spaces;



#[cfg(test)]
mod tests;
