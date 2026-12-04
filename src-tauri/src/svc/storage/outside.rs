//! What changed in the data folder behind the store (docs/widget-data.md §5.3.9, §8.2). The
//! folder may be one a sync client (OneDrive, Dropbox, Syncthing) shares with another computer
//! that runs Glyx too: files then change, come and go without this store writing them.
//!
//! - **Noticed.** A watcher on `data\` marks the plugin whose file changed (`note_path`); the
//!   saving thread (`Storage::start`) looks at the marked files a moment later, under the
//!   plugin's lock (`settle`). Every minute it looks at every plugin in memory whole, for what
//!   the watcher missed; without a watcher, every few seconds. A write looks first at the files
//!   it may replace (`fresh`), so nothing is written over what it has not seen. A plugin whose
//!   data left memory (`unload_idle`) is read as it is when next used; its pages may still show
//!   what it held then, so what that was is kept (`Left`), and they hear what changed since,
//!   when the watcher marks the plugin or when it is used again (`back_in`).
//! - **Taken in** (`take_outside`), per key. Not changed here since it was saved: the disk's
//!   takes its place, its revision and item times too. Changed here and not saved yet, and
//!   changed outside: a declared state merges as an import does (merge.rs, §9.4), this
//!   computer's value staying where the shape cannot merge; a key no state declares keeps this
//!   computer's. Gone outside: gone here, unless it has changes not saved. A revision never
//!   goes down within an epoch, and a merged value gets one above both.
//! - **Copies.** A file a sync client wrote beside the store's own when two computers wrote the
//!   same one is merged in the same way (for a key no state declares, the later of the two
//!   stays), and renamed `<name>.merged` once the result is saved.
//! - **Parts gone.** The other computer's file of a big value may name a piece this store
//!   deleted when it changed that part (disk.rs `dropped`): read without it, and merged in, never
//!   taken in place of memory's.
//! - **Told.** The pages hear of each declared state that changed as of a change by the host
//!   (`on_outside`, set where the store is started), outside the plugin's lock.
//!
//! A plugin's cache and trash are one file each, which this computer rebuilds or owns: one that
//! changed outside is read again when nothing of it waits to be saved, and written over else.

use std::collections::BTreeSet;
use std::sync::{OnceLock, Weak};

use notify::{RecursiveMode, Watcher};

use super::*;

/// Who hears what a look at the disk changed of a plugin's declared states: the plugin, its
/// declarations, and each storage key with its new value and revision.
pub type Told = Box<dyn Fn(&str, &[Decl], &[(String, Written)]) + Send + Sync>;

/// What the pages of one plugin are to be told.
type News = (String, Vec<Decl>, Vec<(String, Written)>);

/// A file that changed is looked at once no other changed for this long (a sync client brings a
/// folder file by file), and never later than `LATEST` after the first.
const SETTLE: Duration = Duration::from_millis(200);
/// How often every plugin in memory is looked at whole, for what the watcher did not say.
const BACKSTOP: Duration = Duration::from_secs(60);
/// The same without a watcher.
const POLL: Duration = Duration::from_secs(5);

/// The store's knowledge of what changed outside, and who is told.
#[derive(Default)]
pub(super) struct Outside {
    marks: Mutex<Marks>,
    news: Mutex<Vec<News>>,
    told: OnceLock<Told>,
    /// Kept so that it goes on watching.
    watcher: Mutex<Option<notify::RecommendedWatcher>>,
}

/// The plugins whose files changed on disk since they were looked at.
#[derive(Default)]
struct Marks {
    plugins: HashMap<String, Mark>,
    first: Option<Instant>,
    last: Option<Instant>,
}

/// The files of one plugin's folder to look at; `whole`: the folder is listed.
#[derive(Default)]
struct Mark {
    names: HashSet<String>,
    whole: bool,
}

impl Marks {
    /// Marks a plugin. True for the first mark since they were taken: the saving thread is
    /// woken for that one, and finds the later ones when it comes for it.
    fn add(&mut self, plugin: &str, name: Option<&str>, whole: bool) -> bool {
        let mark = self.plugins.entry(plugin.to_string()).or_default();
        mark.names.extend(name.map(str::to_string));
        mark.whole |= whole;
        let now = Instant::now();
        self.last = Some(now);
        let first = self.first.is_none();
        if first {
            self.first = Some(now);
        }
        first
    }

    fn due(&self) -> Option<Instant> {
        Some((self.last? + SETTLE).min(self.first? + LATEST))
    }

    /// The marks, when they are due by `now` (None: whatever the time).
    fn take(&mut self, now: Option<Instant>) -> HashMap<String, Mark> {
        if now.is_some_and(|now| self.due().is_some_and(|due| due > now)) {
            return HashMap::new();
        }
        self.first = None;
        self.last = None;
        std::mem::take(&mut self.plugins)
    }
}

/// What the saving thread keeps between its looks outside.
pub(super) struct Turns {
    watching: bool,
    tried: Option<Instant>,
    looked: Instant,
    said: bool,
}

impl Turns {
    pub(super) fn new() -> Self {
        Turns { watching: false, tried: None, looked: Instant::now(), said: false }
    }

    /// One turn of the saving thread: starts the watcher when there is none yet, looks at what
    /// is marked and due, and at every plugin in memory when that is due. Returns when it wants
    /// the next turn at the latest.
    pub(super) fn turn(&mut self, storage: &Arc<Storage>, now: Instant) -> Instant {
        // The watcher says only what changes once it watches: what came before (the other
        // computer's first change, a moment after this one made the folder) is looked at now,
        // not at the next look every minute.
        let mut began = false;
        if !self.watching && self.tried.is_none_or(|t| now.duration_since(t) >= POLL) {
            self.tried = Some(now);
            let dir = storage.root.join(Doc::Data.dir());
            match storage.watch() {
                Ok(()) => (self.watching, began) = (true, true),
                // A folder not made yet (nothing was stored) is only tried again; said once else.
                Err(e) if !self.said && dir.is_dir() => {
                    self.said = true;
                    log::warn!("cannot watch {} ({e}): it is looked at every {} s instead", dir.display(), POLL.as_secs());
                }
                Err(_) => {}
            }
        }
        let every = if self.watching { BACKSTOP } else { POLL };
        if began || now.duration_since(self.looked) >= every {
            self.looked = now;
            storage.note_all();
            storage.settle(None);
        } else {
            storage.settle(Some(now));
        }
        let next = self.looked + every;
        // Marks wait while the folder takes no writes; the thread is woken when it does again.
        let marks = if storage.read_only().is_some() { None } else { storage.outside.marks.lock().unwrap().due() };
        marks.map_or(next, |due| due.min(next))
    }
}

impl Storage {
    /// Sets who is told when a look at the disk changed a declared state (bridge.rs `tell_host`).
    /// Once, where the store is started.
    pub fn on_outside(&self, told: Told) {
        let _ = self.outside.told.set(told);
    }

    /// Watches the data folder, every plugin's in one watch. Its callback only marks.
    fn watch(self: &Arc<Self>) -> Result<(), String> {
        let me: Weak<Storage> = Arc::downgrade(self);
        let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
            let Some(storage) = me.upgrade() else { return };
            match res {
                Ok(ev) if !ev.need_rescan() => {
                    use notify::event::{EventKind, ModifyKind};
                    if matches!(ev.kind, EventKind::Access(_)) {
                        return;
                    }
                    let listing = matches!(ev.kind, EventKind::Create(_) | EventKind::Remove(_) | EventKind::Modify(ModifyKind::Name(_)));
                    for path in &ev.paths {
                        storage.note_path(path, listing);
                    }
                }
                // Events were lost: every plugin in memory is looked at whole.
                _ => {
                    storage.note_all();
                    storage.poke();
                }
            }
        })
        .map_err(|e| e.to_string())?;
        watcher.watch(&self.root.join(Doc::Data.dir()), RecursiveMode::Recursive).map_err(|e| e.to_string())?;
        *self.outside.watcher.lock().unwrap() = Some(watcher);
        Ok(())
    }

    /// Marks the plugin that `path`, something in the data folder that changed, belongs to.
    /// `listing`: it came, went or was renamed, rather than written. The store's own writes are
    /// marked too: looking at them is a stat that finds what was written.
    pub(super) fn note_path(&self, path: &Path, listing: bool) {
        let Ok(rel) = path.strip_prefix(self.root.join(Doc::Data.dir())) else { return };
        let parts: Vec<String> = rel.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect();
        let (plugin, name, whole) = match parts.as_slice() {
            // A plugin's cache or trash: one file, by the plugin's id.
            [dir, file] if dir == "cache" || dir == "trash" => match file.strip_suffix(".json") {
                Some(plugin) => (plugin, None, false),
                None => return,
            },
            // A file of a plugin's folder. A piece never changes (it is named by its content),
            // but one that came may be what the file of its key waited for: that one is marked.
            [plugin, file] if file.ends_with(".json") => match file.split_once('~') {
                Some((stem, _)) => (plugin.as_str(), Some(format!("{stem}.json")), false),
                None => (plugin.as_str(), Some(file.clone()), false),
            },
            // A plugin's folder came or went. (Its time changing says a file in it did, which
            // has an event of its own.)
            [plugin] if listing && !plugin.contains('~') && !plugin.ends_with(".json") && !plugin.ends_with(".tmp") => (plugin.as_str(), None, true),
            _ => return,
        };
        if self.outside.marks.lock().unwrap().add(plugin, name.as_deref(), whole) {
            self.poke();
        }
    }

    /// Marks a plugin's folder to be looked at whole.
    pub(super) fn note_plugin(&self, plugin: &str) {
        if self.outside.marks.lock().unwrap().add(plugin, None, true) {
            self.poke();
        }
    }

    /// Marks every plugin used so far.
    fn note_all(&self) {
        let ids: Vec<String> = self.slots.lock().unwrap().keys().cloned().collect();
        let mut marks = self.outside.marks.lock().unwrap();
        for id in ids {
            marks.add(&id, None, true);
        }
    }

    /// Looks at the marked plugins that are due by `now` (None: all of them), each under its
    /// own lock, and tells the pages what changed, under none. On the saving thread.
    pub(super) fn settle(&self, now: Option<Instant>) {
        // Nothing is looked at while the folder takes no writes (it is moving, or missing).
        let marks = if self.read_only().is_some() { HashMap::new() } else { self.outside.marks.lock().unwrap().take(now) };
        for (plugin, mark) in marks {
            // Only plugins in memory: no lock is made for a folder nothing uses.
            let Some(slot) = self.slots.lock().unwrap().get(&plugin).cloned() else { continue };
            let mut files = slot.lock().unwrap();
            // Its data left memory, and its pages may still show what it held then: read again,
            // and they hear what changed.
            if files.left.is_some() && !files.open.contains_key(&(Doc::Data, plugin.clone())) {
                let mut f = self.read_data(&plugin);
                f.used = Some(Instant::now());
                files.open.insert((Doc::Data, plugin.clone()), f);
                self.back_in(&mut files, &plugin);
                continue;
            }
            for doc in [Doc::Cache, Doc::Trash] {
                self.refresh_single(&mut files, doc, &plugin);
            }
            let Some(f) = files.open.get_mut(&(Doc::Data, plugin.clone())) else { continue };
            if f.layout.is_none() {
                self.fresh(&plugin, f, None);
            } else {
                self.take_outside(&plugin, f, (!mark.whole).then_some(&mark.names), true);
            }
            if let Some(layout) = f.layout.as_mut() {
                layout.forget_looked();
                layout.take_wants();
            }
        }
        self.deliver();
    }

    /// Tells the pages what the looks so far changed. Never under a plugin's lock.
    fn deliver(&self) {
        let news = std::mem::take(&mut *self.outside.news.lock().unwrap());
        let Some(told) = self.outside.told.get() else { return };
        for (plugin, decls, changed) in news {
            told(&plugin, &decls, &changed);
        }
    }

    /// Keeps what a look changed of `plugin`'s declared states for `deliver`.
    fn tell(&self, plugin: &str, decls: Vec<Decl>, changed: Vec<(String, Written)>) {
        if changed.is_empty() {
            return;
        }
        self.outside.news.lock().unwrap().push((plugin.to_string(), decls, changed));
        self.poke();
    }

    /// Before a write of the keys `groups` of a data file (None: of any) changes anything: asks
    /// the disk whether the files it may replace are what this store last read or wrote (a stat
    /// each), and takes in what changed. The save that follows does not ask again.
    pub(super) fn fresh(&self, plugin: &str, f: &mut File, groups: Option<&HashSet<String>>) {
        let Some(layout) = f.layout.as_mut() else {
            // It had no folder when it was read. One a sync client brought since is read now:
            // the first save would write another in its place, and fail on it being there.
            if f.unreadable.is_none() && self.path(Doc::Data, plugin).is_dir() {
                self.folder_came(plugin, f);
            }
            return;
        };
        let names = groups.map(|gs| layout.files_of(gs.iter().map(String::as_str)));
        if names.as_ref().is_some_and(|names| layout.unmoved_all(names)) {
            return;
        }
        self.take_outside(plugin, f, names.as_ref(), false);
        if let Some(layout) = f.layout.as_mut() {
            layout.looked(names);
        }
    }

    /// Looks at the files `names` of a plugin's folder (None: all of it) and brings memory in
    /// line with what changed (see the module's notes). `copies`: also takes in the copies a
    /// sync client left, saves, and renames them; only the saving thread does.
    fn take_outside(&self, plugin: &str, f: &mut File, names: Option<&HashSet<String>>, copies: bool) {
        let File { map, layout, changed, dirty, .. } = f;
        let Some(layout) = layout.as_mut() else { return };
        let found = layout.look(map, names);
        // A copy is taken in where its result can be saved and the copy renamed.
        let copies = copies && self.read_only().is_none() && !layout.is_newer();
        let pending = if copies { layout.copies() } else { Vec::new() };
        if found.meta.is_none() && found.groups.is_empty() && pending.is_empty() {
            if copies && dirty.is_none() {
                layout.retire_copies();
            }
            return;
        }
        let decls = self.decls_of(plugin, map);
        let now = now_ms();
        let mut told: Vec<String> = Vec::new();
        // What memory holds now that the disk does not: saved next.
        let mut ours: Vec<Option<String>> = Vec::new();
        // The keys of which that is only a revision raised here, not a change made here.
        let mut raised: HashSet<String> = HashSet::new();
        let mut new_epoch = false;
        if let Some((disk, unsaved)) = found.meta {
            let before = epoch_of(map);
            if take_meta(map, disk, unsaved) {
                ours.push(None);
            }
            // The other computer cleared the plugin: revisions start over, and every page takes
            // what is here now.
            new_epoch = epoch_of(map) != before;
            if new_epoch {
                layout.clear_floors(map);
                told.extend(map.keys().filter(|k| decl_of(&decls, k).is_some()).cloned());
            }
        }
        for disk::Changed { key, disk, unsaved } in found.groups {
            let before = state_of(map, &key);
            let decl = decl_of(&decls, &key);
            match (disk, unsaved) {
                (disk, false) => {
                    let there = disk.is_some();
                    layout.adopt(map, &key, disk);
                    // A revision a page has seen never goes down in an epoch, and names one
                    // value: the disk's value under a revision not above the one here goes on
                    // from here. Written back, or kept in memory when the key is in no file.
                    let (value, rev, _) = state_of(map, &key);
                    let floor = before.1 + u64::from(value != before.0);
                    if !new_epoch && before.1 > 0 && rev < floor {
                        set_rev(map, &key, floor);
                        if there {
                            raised.insert(key.clone());
                            ours.push(Some(key.clone()));
                        } else {
                            layout.floor(&key);
                        }
                    }
                }
                (Some(disk), true) => {
                    merge_group(layout, map, decl, &key, &disk.0, false, now);
                    layout.keep(&key, Some(&disk));
                    ours.push(Some(key.clone()));
                }
                (None, true) => {
                    layout.keep(&key, None);
                    ours.push(Some(key.clone()));
                }
            }
            if decl.is_some() && state_of(map, &key) != before && !told.contains(&key) {
                told.push(key);
            }
        }
        for name in pending {
            let Some(copy) = layout.read_copy(&name) else { continue };
            match copy {
                // Nothing of the user's: the declarations it has that this store lacks, by which
                // Settings names a state of a plugin that is gone.
                disk::CopyOf::Meta(theirs) => {
                    for (state, d) in theirs.get("decl").and_then(Value::as_object).into_iter().flatten() {
                        if meta(map)["decl"].get(state).is_none() {
                            meta(map)["decl"][state] = d.clone();
                            ours.push(None);
                        }
                    }
                }
                disk::CopyOf::Groups(docs) => {
                    let keys: Vec<&str> = docs.iter().filter_map(|d| d.get("key").and_then(Value::as_str)).collect();
                    // Each key it holds is read here first; while one cannot be, the copy waits.
                    let stale = layout.ensure(map, keys.iter().copied());
                    ours.extend(stale.into_iter().map(Some));
                    if layout.unreadable(keys.iter().copied()).is_some() {
                        continue;
                    }
                    for (key, doc) in keys.iter().copied().zip(&docs) {
                        // A key it has no value of was deleted there, and deletions do not travel.
                        let none = doc.get("entries").and_then(|e| e.get(key)).is_none_or(Value::is_null);
                        if none || layout.same_as(map, key, doc) {
                            continue;
                        }
                        let (before, group) = (state_of(map, key), layout.group(map, key));
                        let decl = decl_of(&decls, key);
                        // Where the two cannot merge, the later stays: this computer's when it
                        // is not saved yet.
                        let mine = if layout.unsaved(map, key) && !raised.contains(key) { u64::MAX } else { layout.at(key) };
                        // A copy read without a part never stays in place of this one.
                        let later = !layout.is_partial(&name) && doc.get("at").and_then(Value::as_u64).unwrap_or(0) > mine;
                        merge_group(layout, map, decl, key, doc, later, now);
                        if layout.group(map, key) != group {
                            ours.push(Some(key.to_string()));
                        }
                        if decl.is_some() && state_of(map, key) != before && !told.iter().any(|k| k.as_str() == key) {
                            told.push(key.to_string());
                        }
                    }
                }
            }
            layout.copy_taken(&name);
        }
        let told: Vec<(String, Written)> = told.into_iter().map(|key| { let w = written(map, &key); (key, w) }).collect();
        let touched = !ours.is_empty();
        if let Some(c) = changed.as_mut() {
            c.extend(ours);
        }
        f.sizes = None;
        if touched {
            self.mark(f);
        }
        self.sync_newer(plugin, f);
        // A copy goes out of the way only once what it brought is on disk.
        if copies && (f.dirty.is_none() || self.save_now(Doc::Data, plugin, f).is_ok()) {
            if let Some(layout) = f.layout.as_mut() {
                layout.retire_copies();
            }
        }
        self.tell(plugin, decls, told);
    }

    /// A plugin's data, read again after it left memory (`Files::left`): each declared state it
    /// held then that is not what it is now (another computer changed it meanwhile) is told to
    /// the pages, and a revision a page saw never goes down in an epoch, as in `take_outside`.
    /// Kept for later while nothing of it can be read.
    pub(super) fn back_in(&self, files: &mut Files, plugin: &str) {
        let Some(left) = files.left.take() else { return };
        let Some(f) = files.open.get_mut(&(Doc::Data, plugin.to_string())) else {
            files.left = Some(left);
            return;
        };
        if f.blocked().is_some() {
            files.left = Some(left);
            return;
        }
        let keys: Vec<String> = left.keys.keys().cloned().collect();
        f.ensure(&keys);
        let decls = self.decls_of(plugin, &f.map);
        let same_epoch = epoch_of(&f.map) == left.epoch;
        let mut told: Vec<String> = Vec::new();
        let mut raised: Vec<String> = Vec::new();
        for key in keys {
            // What cannot be read now is not known to have changed.
            if decl_of(&decls, &key).is_none() || f.unreadable_for(std::slice::from_ref(&key)).is_some() {
                continue;
            }
            let (value, rev, _) = state_of(&f.map, &key);
            let (seen, print) = left.keys[&key];
            let differs = print_of(&value) != print;
            if same_epoch {
                // The page's revision names its value: one the same value has stays; another
                // value goes above it.
                let floor = seen + u64::from(differs);
                if rev < floor {
                    set_rev(&mut f.map, &key, floor);
                    match (&value, f.layout.as_mut()) {
                        // Gone from the disk: the revision stays in memory only, as there.
                        (None, Some(layout)) => layout.floor(&key),
                        _ => raised.push(key.clone()),
                    }
                }
                if !differs {
                    continue;
                }
            }
            told.push(key);
        }
        if !raised.is_empty() {
            f.touch(&raised);
            self.mark(f);
        }
        let told: Vec<(String, Written)> = told.into_iter().map(|key| { let w = written(&f.map, &key); (key, w) }).collect();
        self.tell(plugin, decls, told);
    }

    /// A plugin's data had no folder when it was read, and a sync client brought one since: the
    /// folder is read in its place. Changes waiting to be saved are merged into it as changes
    /// made here; not those on top of the one file of the old layout, which a folder always
    /// wins over (`read_data`).
    fn folder_came(&self, plugin: &str, f: &mut File) {
        let keep = f.dirty.is_some() && !self.old_path(plugin).is_file();
        let mut fresh = self.read_data(plugin);
        if fresh.layout.is_none() || fresh.unreadable.is_some() {
            return;
        }
        fresh.used = f.used;
        let mine = std::mem::replace(f, fresh).map;
        let File { map, layout, changed, .. } = f;
        let Some(layout) = layout.as_mut() else { return };
        layout.ensure_all(map);
        let decls = self.decls_of(plugin, map);
        let now = now_ms();
        let mut ours: Vec<Option<String>> = Vec::new();
        if keep {
            let groups: BTreeSet<&str> = mine.keys().filter_map(|k| disk::group_of(k)).collect();
            for g in groups {
                let Some(doc) = layout.group(&mine, g) else { continue };
                let theirs = layout.group(map, g);
                layout.replace(map, g, &doc);
                if let Some(theirs) = theirs {
                    merge_group(layout, map, decl_of(&decls, g), g, &theirs, false, now);
                }
                ours.push(Some(g.to_string()));
            }
        }
        let keys: BTreeSet<&String> = mine.keys().chain(map.keys()).filter(|k| decl_of(&decls, k).is_some()).collect();
        let differs = |k: &str| state_of(&mine, k) != state_of(map, k) || epoch_of(&mine) != epoch_of(map);
        let told: Vec<(String, Written)> = keys.into_iter().filter(|k| differs(k)).map(|k| (k.clone(), written(map, k))).collect();
        let touched = !ours.is_empty();
        if let Some(c) = changed.as_mut() {
            c.extend(ours);
        }
        if touched {
            self.mark(f);
        }
        self.tell(plugin, decls, told);
    }

    /// A plugin's cache or trash file that changed on disk is read again, unless something of it
    /// waits to be saved: then this computer's is written. The revision of a `kind: "cache"`
    /// state never goes down for it, and goes up where the value is another.
    pub(super) fn refresh_single(&self, files: &mut Files, doc: Doc, plugin: &str) {
        let Some(f) = files.open.get_mut(&(doc, plugin.to_string())) else { return };
        let (Some(seen), None, None) = (f.seen, f.dirty, &f.unreadable) else { return };
        if !disk::stamp(&self.path(doc, plugin)).is_ok_and(|now| now != seen) {
            return;
        }
        let mut fresh = self.read_file(doc, plugin);
        // Not readable now: what memory has stays, and it is looked at again later.
        if fresh.unreadable.is_some() {
            return;
        }
        if doc == Doc::Cache && epoch_of(&fresh.map) == epoch_of(&f.map) {
            let revs = f.map.get(META).and_then(|m| m.get("rev")).and_then(Value::as_object).cloned().unwrap_or_default();
            for (key, rev) in revs {
                let floor = rev.as_u64().unwrap_or(0) + u64::from(fresh.map.get(&key) != f.map.get(&key));
                if state_of(&fresh.map, &key).1 < floor {
                    set_rev(&mut fresh.map, &key, floor);
                }
            }
        }
        fresh.used = f.used;
        *f = fresh;
    }
}

/// What a plugin's data held when it left memory: its epoch, and each key read then with the
/// revision and a fingerprint of the value its pages were told.
#[derive(Default)]
pub(super) struct Left {
    epoch: String,
    keys: HashMap<String, (u64, u64)>,
}

impl Left {
    pub(super) fn of(map: &Map<String, Value>) -> Self {
        let revs = map.get(META).and_then(|m| m.get("rev")).and_then(Value::as_object);
        let keys = revs.into_iter().flatten().map(|(k, _)| {
            let (value, rev, _) = state_of(map, k);
            (k.clone(), (rev, print_of(&value)))
        });
        Left { epoch: epoch_of(map), keys: keys.collect() }
    }
}

/// A fingerprint of a key's value (None: it has none).
fn print_of(value: &Option<Value>) -> u64 {
    disk::fingerprint(&serde_json::to_vec(value).unwrap_or_default())
}

/// The declaration of storage key `skey` in a plugin's data folder (never a cache's), if any.
fn decl_of<'a>(decls: &'a [Decl], skey: &str) -> Option<&'a Decl> {
    let (scope, own) = match skey.strip_prefix("@w/").and_then(|r| r.split_once('/')) {
        Some((_, own)) => (Scope::Widget, own),
        None if skey.starts_with('@') => return None,
        None => (Scope::Plugin, skey),
    };
    decls.iter().find(|d| d.scope == scope && d.kind != Kind::Cache && d.matches(own))
}

/// A key as a page compares it: its value (None: none), its revision and its data version.
pub(super) fn state_of(map: &Map<String, Value>, key: &str) -> (Option<Value>, u64, u32) {
    let num = |field: &str| map.get(META).and_then(|m| m.get(field)).and_then(|o| o.get(key)).and_then(Value::as_u64);
    (map.get(key).filter(|v| !v.is_null()).cloned(), num("rev").unwrap_or(0), num("v").unwrap_or(1) as u32)
}

pub(super) fn epoch_of(map: &Map<String, Value>) -> String {
    map.get(META).and_then(|m| m.get("epoch")).and_then(Value::as_str).unwrap_or_default().to_string()
}

pub(super) fn set_rev(map: &mut Map<String, Value>, key: &str, rev: u64) {
    meta(map)["rev"][key] = json!(rev);
}

/// What the pages showing `key` are told it is now.
fn written(map: &Map<String, Value>, key: &str) -> Written {
    let (value, rev, v) = state_of(map, key);
    Written { rev, epoch: epoch_of(map), value: value.unwrap_or(Value::Null), v }
}

/// `_meta.json` changed outside: the disk's takes the place of memory's, the revisions and data
/// versions (which each key's file holds) staying. A new epoch comes with it. What this computer
/// noted and did not save yet (`unsaved`: a declaration, a widget's keys in use, a sweep's
/// marks) goes on top entry by entry, and is then to save: true. Gone (the plugin was cleared
/// on the other computer, or its folder is on its way): memory's stays, and is written with the
/// next write.
fn take_meta(map: &mut Map<String, Value>, disk: Map<String, Value>, unsaved: bool) -> bool {
    if disk.is_empty() {
        return false;
    }
    let mine = map.get(META).and_then(Value::as_object).cloned().unwrap_or_default();
    let mut next = disk;
    for (field, value) in mine {
        if super::disk::BY_KEY.contains(&field.as_str()) {
            next.insert(field, value);
            continue;
        }
        match next.get_mut(&field) {
            Some(Value::Object(theirs)) if unsaved => theirs.extend(value.as_object().cloned().unwrap_or_default()),
            Some(_) => {}
            None if unsaved || field == "epoch" => {
                next.insert(field, value);
            }
            None => {}
        }
    }
    map.insert(META.to_string(), Value::Object(next));
    unsaved
}

/// Takes what another computer wrote of `key` (`doc`: its group as a file holds it) into the one
/// in memory, of which this computer has a version too. A declared state merges by the rules of
/// an import (§9.4): a set is the union, a map and a list merge by item, the later of two
/// winning; a plain value stays this computer's unless `take` (the other is the later one); a
/// value at another data version waits for its page (`@import/<key>`), as does what waited
/// there. A key no state declares stays, or with `take` is replaced. One that cannot merge (the
/// result would pass a limit) stays, and the other is kept beside its file. The revision ends
/// above the other's unless the value is just the other's, and above this one's unless it stays.
fn merge_group(layout: &disk::Layout, map: &mut Map<String, Value>, decl: Option<&Decl>, key: &str, doc: &Value, take: bool, now: u64) {
    let entry = |k: &str| doc.get("entries").and_then(|e| e.get(k));
    let num = |field: &str| doc.get(field).and_then(|o| o.get(key)).and_then(Value::as_u64);
    let theirs = entry(key).filter(|v| !v.is_null()).cloned();
    let (mine, mine_rev, _) = state_of(map, key);
    match decl {
        Some(decl) => {
            let touched = [key.to_string(), at_key(key), META.to_string(), held_key(key)];
            let saved = |map: &Map<String, Value>| -> Vec<Option<Value>> { touched.iter().map(|k| map.get(k).cloned()).collect() };
            let before = saved(map);
            let at = entry(&at_key(key)).and_then(Value::as_object).cloned().unwrap_or_default();
            // With what the other computer deleted of it, so its deletes are taken here too and
            // this one's are not undone by its copy (merge.rs `without_gone`).
            let gone = doc.get("gone").and_then(|o| o.get(key)).and_then(Value::as_object).cloned().unwrap_or_default();
            let inc = Incoming { value: theirs.clone().unwrap_or(Value::Null), at, v: num("v").unwrap_or(1) as u32, gone: Some(gone), pos: doc.get("pos").and_then(|o| o.get(key)).and_then(Value::as_object).cloned() };
            if merge_in(map, key, decl, &inc, MergeOpts { take, ..MergeOpts::default() }, now).is_err() {
                restore(map, &touched, &before);
                layout.keep_aside(key, doc);
            }
            for held in held_entries(entry(&held_key(key))) {
                let before = saved(map);
                let at = held.get("at").and_then(Value::as_object).cloned().unwrap_or_default();
                let inc = Incoming { value: held.get("value").cloned().unwrap_or(Value::Null), at, v: held["v"].as_u64().unwrap_or(1) as u32, gone: None, pos: None };
                let take = held.get("take").and_then(Value::as_bool).unwrap_or(false);
                if merge_in(map, key, decl, &inc, MergeOpts { take, ..MergeOpts::default() }, now).is_err() {
                    restore(map, &touched, &before);
                }
            }
        }
        None if take => layout.replace(map, key, doc),
        None => {}
    }
    let their_rev = num("rev").unwrap_or(0);
    let (value, rev, _) = state_of(map, key);
    let floor = (their_rev + u64::from(value != theirs)).max(mine_rev + u64::from(value != mine));
    if (their_rev > 0 || mine_rev > 0) && rev < floor {
        set_rev(map, key, floor);
    }
}

#[cfg(test)]
mod tests;
