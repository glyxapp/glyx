//! Looking at a plugin's folder again after it was read (docs/widget-data.md §5.3.9): which
//! files a sync client changed, brought or took away behind this store, and what each group in
//! them is on disk now. What is done with that (the disk's copy replaces the one in memory, or
//! the two are merged) is `Storage::settle`'s to decide (outside.rs), with the plugin's
//! declarations at hand; this only finds it and keeps `Layout` right.
//!
//! - A file is the same while its size, time and identity are (`Layout::seen`): one renamed over
//!   it, as a sync client writes, is another file whatever size and time it was given. One that
//!   differs is read again; when its bytes are the same after all (only touched), nothing
//!   changed.
//! - A key's file that names a piece this store deleted (`dropped`), or one long missing, is
//!   read without it (`partial`) and merged into memory's group, never taken in its place.
//! - A file that changed and cannot be read now (the sync client still holds it, it is not
//!   whole yet, a piece it names has not come) keeps what memory has of its groups and takes no
//!   write (`bad`) until it reads. It is never set aside as damaged, and no piece is given up.
//! - A group in a shard and in a file of its own is the later of the two, by its `at`, as when
//!   the folder is first read; the other copy is left to the computer that is moving it.

use std::collections::BTreeMap;

use super::*;

/// Whether `name` is a file name this store gives a piece of a key (`<stem>~<hex>.json`), in the
/// folder itself: no path in it. The names of a key's pieces are read from its file, and one
/// written as a path (`..\\..\\state\\prefs.json`, by whoever can put a file in a shared data
/// folder) was read into the plugin's value, then deleted at the key's next write as a piece
/// no longer named.
pub(super) fn piece_name(name: &str) -> bool {
    (name.starts_with("k_") || name.starts_with("h_")) && name.contains('~') && name.ends_with(".json") && !name.contains(['/', '\\', ':'])
}

/// What a look at the folder found that is not what this store read or wrote.
#[derive(Default)]
pub struct Found {
    /// `_meta.json` as it is now, without the fields by key (empty: it is gone), and whether
    /// memory held something of it that was not saved.
    pub meta: Option<(Map<String, Value>, bool)>,
    pub groups: Vec<Changed>,
}

/// A group whose copy on disk is not the one this store read or wrote.
pub struct Changed {
    pub key: String,
    /// What the disk holds of it now, and where; None: nothing.
    pub disk: Option<(Value, Place)>,
    /// Whether memory holds a change of it that is not saved.
    pub unsaved: bool,
}

/// What a copy a sync client made holds: the rest of `@meta`, or groups (one, for a copy of a
/// group's own file), each naming its key.
pub enum CopyOf {
    Meta(Map<String, Value>),
    Groups(Vec<Value>),
}

/// What a look read of one group: its copy in its shard and in its own file. None: that file
/// was not read again; Some(None): read, and the group is not in it.
#[derive(Default)]
struct Parts {
    shard: Option<Option<Value>>,
    own: Option<Option<(Value, Place)>>,
}

/// What a listing says of a file (its size, None: not there); None: no listing, ask the disk.
type Listed = Option<Option<u64>>;

impl Layout {
    /// Looks at the files `names` of the folder (None: lists it, and looks at every file read or
    /// written), and returns what changed of what `map` holds. Nothing in `map` changes here.
    pub fn look(&mut self, map: &Map<String, Value>, names: Option<&HashSet<String>>) -> Found {
        let mut found = Found::default();
        // A folder a later Glyx wrote stays as it was read; one not listed yet has nothing read.
        if self.newer || self.blocked.is_some() {
            return found;
        }
        let mut listed: Option<HashMap<String, u64>> = None;
        let names: BTreeSet<String> = match names {
            Some(names) => names.iter().filter(|n| name_of(n) != Name::Other).cloned().collect(),
            None => {
                // Cannot be listed now: looked at again at the next look.
                let Ok(now) = self.names() else { return found };
                let now: HashMap<String, u64> = now.into_iter().collect();
                let known = self.seen.keys().chain(self.own.keys()).chain(self.copies.keys()).cloned();
                let all = now.keys().cloned().chain(known).chain(self.shards.keys().map(|n| shard_name(*n))).collect();
                listed = Some(now);
                all
            }
        };
        let mut parts: BTreeMap<String, Parts> = BTreeMap::new();
        for name in &names {
            let size: Listed = listed.as_ref().map(|l| l.get(name).copied());
            match name_of(name) {
                Name::Meta => found.meta = self.look_meta(map),
                Name::Shard(n) => self.look_shard(n, size, &mut parts),
                Name::Own => self.look_own(name, size, &mut parts),
                Name::Copy => self.look_copy(name, size),
                Name::Other => {}
            }
        }
        for (key, p) in parts {
            if let Some(disk) = self.resolve(&key, p) {
                // Read without a part (`partial`): merged into memory's like a change made here,
                // never taken for the whole of it.
                let partial = matches!(&disk, Some((_, Place::Unknown)));
                let unsaved = partial || self.unsaved(map, &key);
                found.groups.push(Changed { key, disk, unsaved });
            }
        }
        found
    }

    /// Whether file `name` may not be what this store last read: it differs on disk, or it could
    /// not be read the last time.
    fn moved(&mut self, name: &str) -> bool {
        self.bad.contains_key(name) || !self.unmoved(name)
    }

    /// The size of file `name` now, as a listing says it (None: not there).
    fn size(&mut self, name: &str) -> Option<u64> {
        self.stat(name).ok().flatten().map(|(len, ..)| if len == u64::MAX { 0 } else { len })
    }

    fn print_of(&self, name: &str) -> Option<u64> {
        self.seen.get(name).copied().flatten().map(|s| s.print)
    }

    /// `_meta.json` when it changed: as it is now. While it cannot be read, a save leaves it.
    fn look_meta(&mut self, map: &Map<String, Value>) -> Option<(Map<String, Value>, bool)> {
        if self.waits(META_FILE) || !self.moved(META_FILE) {
            return None;
        }
        let rest = match self.read_json(META_FILE, false) {
            Ok(doc) => doc.and_then(|v| v.as_object().cloned()).unwrap_or_default(),
            Err(why) => {
                self.fail(META_FILE, why);
                return None;
            }
        };
        self.bad.remove(META_FILE);
        let print_of = |m: &Map<String, Value>| (!m.is_empty()).then(|| fingerprint(&serde_json::to_vec(m).unwrap_or_default()));
        let print = print_of(&rest);
        if print == self.meta_print {
            return None;
        }
        // Memory's, as a save writes it: not what the disk had means not all of it was saved.
        let mut mine = map.get(META).and_then(Value::as_object).cloned().unwrap_or_default();
        for field in BY_KEY {
            mine.shift_remove(field);
        }
        let unsaved = print_of(&mine) != self.meta_print;
        self.meta_print = print;
        self.newer = rest.get("format").and_then(Value::as_u64).is_some_and(|f| f > crate::svc::storage::READS);
        Some((rest, unsaved))
    }

    /// Shard `n` when it changed: each group it holds now, and each this store had in it.
    fn look_shard(&mut self, n: u32, listed: Listed, parts: &mut BTreeMap<String, Parts>) {
        let name = shard_name(n);
        if !self.loaded_shards.contains(&n) {
            // Not read yet: only its size, which counts against the quota until it is.
            let size = listed.unwrap_or_else(|| self.size(&name));
            match size {
                Some(size) => self.shards.insert(n, size),
                None => self.shards.remove(&n),
            };
            return;
        }
        if self.waits(&name) || !self.moved(&name) {
            return;
        }
        let before = self.print_of(&name).filter(|_| !self.bad.contains_key(&name));
        let doc = match self.read_json(&name, false) {
            Ok(doc) => doc,
            Err(why) => {
                self.fail(&name, why);
                return;
            }
        };
        self.bad.remove(&name);
        match self.seen.get(&name).copied().flatten() {
            Some(seen) => self.shards.insert(n, seen.len),
            None => self.shards.remove(&n),
        };
        // Only touched: the same bytes.
        if before.is_some() && before == self.print_of(&name) {
            return;
        }
        let mut groups = doc.as_ref().and_then(|d| d.get("groups")).and_then(Value::as_object).cloned().unwrap_or_default();
        // A group that waits for its own file to be read waits with its copy of now.
        let held: Vec<String> = self.held.keys().filter(|g| shard_of(g) == n).cloned().collect();
        for g in held {
            match groups.shift_remove(&g) {
                Some(doc) => self.held.insert(g, doc),
                None => self.held.remove(&g),
            };
        }
        let had: Vec<String> = self.places.iter().filter(|(g, p)| matches!(p, Place::Shard { .. }) && shard_of(g) == n).map(|(g, _)| g.clone()).collect();
        for g in had {
            parts.entry(g).or_default().shard = Some(None);
        }
        for (g, doc) in groups {
            parts.entry(g).or_default().shard = Some(Some(doc));
        }
    }

    /// A group's own file when it changed, came or went.
    fn look_own(&mut self, name: &str, listed: Listed, parts: &mut BTreeMap<String, Parts>) {
        if self.waits(name) {
            return;
        }
        // The key it is the file of, as far as its name or what was read says.
        let owner = key_of(name).or_else(|| self.places.keys().find(|g| file_name(g) == name).cloned());
        let was_read = self.read_own.contains(name) && !self.bad.contains_key(name);
        if !was_read && !self.bad.contains_key(name) && !self.seen.contains_key(name) {
            // Never read: listed with its size, and read when its key is first needed. Read now
            // when its key was asked for already, or when every key is in memory.
            let size = listed.unwrap_or_else(|| self.size(name));
            let Some(size) = size else {
                self.own.remove(name);
                return;
            };
            self.own.insert(name.to_string(), size);
            if !self.all && !owner.as_ref().is_some_and(|g| self.places.contains_key(g)) {
                // One that may be a copy of a known file is told by what it holds now: no key of
                // its name is ever asked for, so it would wait unread, and the other computer's
                // change with it.
                if self.may_be_copy(name) {
                    match self.read_json(name, false) {
                        Ok(Some(doc)) if is_copy(name, &doc) => self.copy_found(name),
                        // A key's own file after all: read when its key is asked for.
                        Ok(_) => {
                            self.seen.remove(name);
                        }
                        // Not whole yet: looked at again at the next look.
                        Err(_) => {}
                    }
                }
                return;
            }
        } else if !self.moved(name) {
            return;
        }
        let before = self.print_of(name).filter(|_| was_read);
        let read = match self.read_whole(name, false) {
            Ok(read) => read,
            Err(why) => {
                self.fail(name, why);
                return;
            }
        };
        self.bad.remove(name);
        let Some((doc, place)) = read else {
            self.own.remove(name);
            self.read_own.remove(name);
            if let Some(g) = owner {
                parts.entry(g).or_default().own = Some(None);
            }
            return;
        };
        self.read_own.insert(name.to_string());
        if let Some(seen) = self.seen.get(name).copied().flatten() {
            self.own.insert(name.to_string(), seen.len);
        }
        // Only touched: the same bytes (its pieces are named by their content).
        if before.is_some() && before == self.print_of(name) {
            return;
        }
        if is_copy(name, &doc) {
            self.copy_found(name);
            if let Some(g) = owner.filter(|g| matches!(self.places.get(g), Some(Place::Own { .. }))) {
                parts.entry(g).or_default().own = Some(None);
            }
            return;
        }
        let g = doc.get("key").and_then(Value::as_str).unwrap_or_default().to_string();
        parts.entry(g).or_default().own = Some(Some((doc, place)));
    }

    /// Whether `name`, a key's file name, may be a copy OneDrive made of a known key's file on a
    /// computer whose name is all lowercase: `k_note-laptop.json` beside `k_note.json`. (With a
    /// capital letter in it, the name is no key's, `Name::Copy`.)
    fn may_be_copy(&self, name: &str) -> bool {
        let Some(stem) = name.strip_prefix("k_").and_then(|s| s.strip_suffix(".json")) else { return false };
        stem.match_indices('-').any(|(i, _)| {
            let other = format!("k_{}.json", &stem[..i]);
            self.own.contains_key(&other) || self.seen.get(&other).is_some_and(Option::is_some) || key_of(&other).is_some_and(|g| self.places.contains_key(&g))
        })
    }

    /// A copy a sync client made: noted while it is there.
    fn look_copy(&mut self, name: &str, listed: Listed) {
        let there = match listed {
            Some(size) => size.is_some(),
            None => !matches!(self.stat(name), Ok(None)),
        };
        if there {
            self.copy_found(name);
        } else {
            self.copies.remove(name);
            self.seen.remove(name);
        }
    }

    /// What the disk holds of group `g` now, when that is not what memory was read from or
    /// written to: None when it is. The copy in memory came from a file that did not change
    /// (or waits to be written, its place unknown): another copy counts only when it is later.
    fn resolve(&mut self, g: &str, mut parts: Parts) -> Option<Option<(Value, Place)>> {
        // Its shard's copy waited for its own file to be read, which it now is.
        if parts.shard.is_none() {
            parts.shard = self.held.remove(g).map(Some);
        }
        let place = self.places.get(g).cloned();
        let known = self.ats.get(g).copied().unwrap_or(0);
        let mut same = place == Some(Place::Unknown);
        let mut now: Vec<(Value, Place)> = Vec::new();
        match parts.shard {
            Some(Some(doc)) => {
                let print = fingerprint(&serde_json::to_vec(&without_at(&doc)).unwrap_or_default());
                now.push((doc, Place::Shard { print }));
            }
            Some(None) => {}
            None => same |= matches!(place, Some(Place::Shard { .. })),
        }
        match parts.own {
            Some(Some(read)) => now.push(read),
            Some(None) => {}
            None => same |= matches!(place, Some(Place::Own { .. })),
        }
        // Read again and the same content: the one in memory, whatever `at` it has now. (A place
        // not known is never the same: a copy read without a part has that place too.)
        if let Some(i) = now.iter().position(|(_, p)| *p != Place::Unknown && place.as_ref() == Some(p)) {
            let (doc, _) = now.remove(i);
            self.ats.insert(g.to_string(), known.max(at_of(&doc)));
            same = true;
        }
        let known = self.ats.get(g).copied().unwrap_or(0);
        // The shard's first: its own file wins only when it is later, as when first read.
        let newest = now.into_iter().reduce(|a, b| if at_of(&b.0) > at_of(&a.0) { b } else { a });
        match newest {
            Some(n) if same => (at_of(&n.0) > known).then_some(Some(n)),
            Some(n) => Some(Some(n)),
            None if same => None,
            // It was in a file, and is in none now.
            None => matches!(place, Some(Place::Shard { .. } | Place::Own { .. })).then_some(None),
        }
    }

    /// Whether memory holds a change of group `g` that is not on disk: what a save would write
    /// of it is not what was read or written.
    pub fn unsaved(&self, map: &Map<String, Value>, g: &str) -> bool {
        match (self.places.get(g), self.group(map, g)) {
            (None | Some(Place::None), doc) => doc.is_some(),
            (Some(Place::Unknown), _) | (Some(_), None) => true,
            (Some(Place::Shard { print }), Some(doc)) => fingerprint(&serde_json::to_vec(&doc).unwrap_or_default()) != *print,
            (Some(Place::Own { print, pieces }), Some(doc)) => {
                let (header, split) = split(g, doc);
                fingerprint(&serde_json::to_vec(&header).unwrap_or_default()) != *print || !split.iter().map(|(name, _)| name).eq(pieces.iter())
            }
        }
    }

    /// Whether memory's group `g` holds just what `doc`, a copy of it, holds.
    pub fn same_as(&self, map: &Map<String, Value>, g: &str, doc: &Value) -> bool {
        let print = |d: &Value| fingerprint(&serde_json::to_vec(d).unwrap_or_default());
        self.group(map, g).is_some_and(|mine| print(&mine) == print(&without_at(doc)))
    }

    /// When group `g`, as read or written, last changed (its `at`); 0 when it is in no file.
    pub fn at(&self, g: &str) -> u64 {
        self.ats.get(g).copied().unwrap_or(0)
    }

    /// The disk's copy of group `g` takes the place of the one in memory (None: it goes).
    pub fn adopt(&mut self, map: &mut Map<String, Value>, g: &str, disk: Option<(Value, Place)>) {
        self.drop_group(map, g);
        self.floors.remove(g);
        match disk {
            Some((doc, place)) => self.take(map, g, &doc, place),
            None => {
                self.places.insert(g.to_string(), Place::None);
                self.ats.remove(g);
                self.extra.remove(g);
            }
        }
    }

    /// The entries of `doc`, another copy of group `g`, take the place of those in memory, which
    /// is then not what its file holds: the next save writes it.
    pub fn replace(&self, map: &mut Map<String, Value>, g: &str, doc: &Value) {
        self.drop_group(map, g);
        merge_in(map, doc);
    }

    /// Memory's group `g` stays though the disk holds another now (`disk`; None: none), which is
    /// noted as what is there: the next save writes memory's over it, and clears what that one
    /// had (its own file, its pieces).
    pub fn keep(&mut self, g: &str, disk: Option<&(Value, Place)>) {
        match disk {
            Some((doc, place)) => {
                self.clock = self.clock.max(at_of(doc));
                self.ats.insert(g.to_string(), at_of(doc));
                self.places.insert(g.to_string(), place.clone());
            }
            None => {
                self.ats.remove(g);
                self.places.insert(g.to_string(), Place::None);
            }
        }
    }

    /// Group `g` is gone from the disk, and its revision stays in memory only (`floors`).
    pub fn floor(&mut self, g: &str) {
        self.floors.insert(g.to_string());
    }

    /// The store has another epoch: revisions start over, so none is kept in memory only.
    pub fn clear_floors(&mut self, map: &mut Map<String, Value>) {
        for g in std::mem::take(&mut self.floors) {
            self.drop_group(map, &g);
        }
    }

    /// Takes group `g` out of `map`: its entries, and its revision and data version.
    fn drop_group(&self, map: &mut Map<String, Value>, g: &str) {
        map.retain(|k, _| group_of(k) != Some(g));
        let Some(meta) = map.get_mut(META).and_then(Value::as_object_mut) else { return };
        for field in BY_KEY {
            if let Some(o) = meta.get_mut(field).and_then(Value::as_object_mut) {
                o.retain(|k, _| group_of(k).unwrap_or(k) != g);
            }
        }
    }

    /// The files a save of `groups` may replace: each one's shard and its own file.
    pub fn files_of<'a>(&self, groups: impl IntoIterator<Item = &'a str>) -> HashSet<String> {
        groups.into_iter().flat_map(|g| [shard_name(shard_of(g)), file_name(g)]).collect()
    }

    /// Asks the disk whether the files `names` are all what this store last read or wrote (one
    /// stat each). When they are, the save that follows under the same lock does not ask again.
    pub fn unmoved_all(&mut self, names: &HashSet<String>) -> bool {
        self.checked = Checked::Nothing;
        if names.iter().any(|name| self.moved(name)) {
            return false;
        }
        self.checked = Checked::Files(names.clone());
        true
    }

    /// Notes that the files `names` (None: every file) were looked at just now, for the save
    /// that follows under the same lock.
    pub fn looked(&mut self, names: Option<HashSet<String>>) {
        self.checked = names.map_or(Checked::All, Checked::Files);
    }

    /// The lock was let go since the last look: a save asks the disk again.
    pub fn forget_looked(&mut self) {
        self.checked = Checked::Nothing;
    }

    /// Whether something in the folder waits for `Storage::settle` (told once).
    pub fn take_wants(&mut self) -> bool {
        std::mem::take(&mut self.wants)
    }

    /// The copies a sync client left that are not taken in yet, those that could not be read a
    /// moment ago left out.
    pub fn copies(&self) -> Vec<String> {
        let mut names: Vec<String> = self.copies.iter().filter(|(_, c)| !c.taken && c.tried.is_none_or(|t| t.elapsed() >= self.retry)).map(|(n, _)| n.clone()).collect();
        names.sort();
        names
    }

    /// What copy `name` holds; None when it cannot be read now (it waits, said once) or is not
    /// there any more.
    pub fn read_copy(&mut self, name: &str) -> Option<CopyOf> {
        let read = if name.starts_with("_meta") {
            self.read_json(name, false).map(|doc| doc.and_then(|d| d.as_object().cloned()).map(CopyOf::Meta))
        } else if name.starts_with("s_") {
            self.read_json(name, false).map(|doc| {
                let groups = doc.as_ref().and_then(|d| d.get("groups")).and_then(Value::as_object).cloned();
                // Each group names its key, as one in a file of its own does.
                groups.map(|gs| CopyOf::Groups(gs.into_iter().filter(|(_, d)| d.is_object()).map(|(g, d)| named(&g, d)).collect()))
            })
        } else {
            // One that names no key holds nothing to take in: it only goes out of the way.
            self.read_whole(name, false).map(|read| read.map(|(doc, _)| CopyOf::Groups(Some(doc).filter(|d| d.get("key").is_some_and(Value::is_string)).into_iter().collect())))
        };
        match read {
            Ok(Some(copy)) => Some(copy),
            // Gone, or not a file of the store after all: nothing to take in.
            Ok(None) => {
                self.copies.remove(name);
                self.seen.remove(name);
                None
            }
            Err(why) => {
                let copy = self.copies.entry(name.to_string()).or_default();
                copy.tried = Some(Instant::now());
                if copy.why.as_deref() != Some(why.as_str()) {
                    log::warn!("{why}; this copy from another computer is merged in once it can be read");
                    copy.why = Some(why);
                }
                None
            }
        }
    }

    /// What copy `name` holds is in memory now: it is renamed once that is saved.
    pub fn copy_taken(&mut self, name: &str) {
        if let Some(copy) = self.copies.get_mut(name) {
            copy.taken = true;
        }
    }

    /// Renames the copies taken in to `<name>.merged`, so they are not read again. Never
    /// deleted: they are the user's data. One the sync client holds now is tried at a later look.
    pub fn retire_copies(&mut self) {
        if !self.may_tidy() {
            return;
        }
        let taken: Vec<String> = self.copies.iter().filter(|(_, c)| c.taken).map(|(n, _)| n.clone()).collect();
        for name in taken {
            let from = self.dir.join(&name);
            let to = beside(&from, ".merged");
            match std::fs::rename(&from, &to) {
                Ok(()) => log::info!("{} held what another computer wrote: merged in, and kept as {}", from.display(), to.display()),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(_) => continue,
            }
            self.copies.remove(&name);
            self.seen.remove(&name);
        }
    }

    /// Keeps `doc`, what the disk held of group `g`, in a file beside the group's
    /// (`<name>.unmerged`) when it could not be merged with what memory holds, which is written
    /// in its place: nothing of either is dropped.
    pub fn keep_aside(&self, g: &str, doc: &Value) {
        let path = beside(&self.dir.join(file_name(g)), ".unmerged");
        match write_replace(&path, &serde_json::to_vec(doc).unwrap_or_default()) {
            Ok(()) => log::warn!("\"{g}\" changed on this computer and on another, and the two could not be merged: this one's is kept, the other's is in {}", path.display()),
            Err(e) => log::error!("cannot keep the other computer's \"{g}\" in {} ({e})", path.display()),
        }
    }

    /// How many times the disk was asked what a file is, and how many files were read.
    #[cfg(test)]
    pub fn counts(&self) -> (usize, usize) {
        self.counts
    }
}

/// A group of a shard, naming its key as one in a file of its own does.
fn named(g: &str, mut doc: Value) -> Value {
    doc["key"] = json!(g);
    doc
}

/// `<path><suffix>`, or with a stamp (and a number) when that is taken: a file put beside
/// another never takes the place of one put there before. None of these ends in `.json`.
fn beside(path: &Path, suffix: &str) -> PathBuf {
    let with = |more: &str| {
        let mut p = path.as_os_str().to_owned();
        p.push(suffix);
        p.push(more);
        PathBuf::from(p)
    };
    let taken = |p: &Path| std::fs::symlink_metadata(p).is_ok();
    let first = with("");
    if !taken(&first) {
        return first;
    }
    let stamp = crate::stamp::utc_stamp(SystemTime::now());
    (1..).map(|n| with(&if n == 1 { format!("-{stamp}") } else { format!("-{stamp}-{n}") })).find(|p| !taken(p)).unwrap_or(first)
}
