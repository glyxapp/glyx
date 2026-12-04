//! Merging a state from a bundle or a backup snapshot into this computer's (docs/widget-data.md
//! §8.8, §9.4), exporting a plugin's data, and adopting the copy of an older data folder.

use super::*;

/// One state's value as a bundle or a backup snapshot carries it.
#[derive(Debug, Clone)]
pub struct Incoming {
    pub value: Value,
    /// Its item times (`@at/<key>`); an item without one counts as old.
    pub at: Map<String, Value>,
    /// The data version it was written at.
    pub v: u32,
    /// The items the computer that wrote it deleted, and when (`@meta.gone[<key>]`): given when
    /// it is the other computer of a shared data folder (outside.rs), and then deletes travel
    /// both ways (`without_gone`). None for a bundle, a backup or an older id's data: those
    /// bring back what was deleted here, as they are asked to.
    pub gone: Option<Map<String, Value>>,
    /// The places of a list's items there (`@meta.pos[<key>]`, order.rs), given with `gone`: an
    /// item moved on either computer then stands where it was last put.
    pub pos: Option<Map<String, Value>>,
}

/// How `merge_entry` merges.
#[derive(Debug, Clone, Copy, Default)]
pub struct MergeOpts {
    /// A `shape: "value"` state that differs takes the incoming value; else this computer's stays.
    pub take: bool,
    /// The version the installed plugin declares: a value of a later one is refused. None when
    /// the plugin is not installed.
    pub newest: Option<u32>,
    /// Only work out what would change.
    pub dry: bool,
}

/// What a merge changed of one key.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Counts {
    /// Items (set elements, map entries, list items; 1 for a value) this computer did not have.
    pub added: usize,
    /// Items here that newer incoming ones replaced.
    pub updated: usize,
    /// A `value` that differs and stays as it is here (`MergeOpts::take`).
    pub conflicts: usize,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Outcome {
    Merged(Counts),
    /// At another data version than the key here: kept in `@import/<key>` until a page of the
    /// plugin brings it to its own and merges it (`merge_held`).
    Held,
    /// Written by a later version of the plugin than the one installed: refused.
    TooNew,
}

/// One plugin's states as a bundle or a backup snapshot carries them (docs/widget-data.md §8.8).
#[derive(Debug, Clone, Default)]
pub struct Exported {
    /// The declarations of the states it holds, as written, so a computer without the plugin
    /// keeps them (`@meta.decl`).
    pub decl: Map<String, Value>,
    pub entries: Vec<Value>,
    /// Each exported key's revision, and the store's epoch (`@epoch`): what changed since.
    pub revs: Map<String, Value>,
}

/// What `Storage::adopt` took from the data file of an old id.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Adopted {
    /// Keys copied, or merged into the plugin's own with something new (or waiting to merge).
    pub copied: usize,
    /// Keys left in the old file: the plugin's own value differs, or it could not take them.
    pub left: Vec<String>,
}

impl Storage {
    /// Merges a value from a bundle or a backup into `key` of `plugin` (docs/widget-data.md §9.4)
    /// under the store's lock, its revision going up like any write's. A key this computer does
    /// not have takes it as it is, at its data version (a page migrates it as any old value, one
    /// open now when told: `Written::v`);
    /// one at the same version merges (`merge_value`); one at another version waits in
    /// `@import/<key>`. Returns what changed and, when it wrote the key, what the pages showing
    /// it are told.
    pub fn merge_entry(&self, plugin: &str, key: &str, decl: &Decl, inc: &Incoming, opts: MergeOpts) -> CallResult<(Outcome, Option<Written>)> {
        if opts.dry {
            return self.merge_dry(plugin, key, decl, inc, opts, 0).map(|(o, w, _)| (o, w));
        }
        let now = now_ms();
        let held = held_key(key);
        self.edit_with(StateKey { plugin, lab: None, key }, &[&held], decl.kind, Quota::Refuse, |m| {
            let out = merge_in(m, key, decl, inc, opts, now)?;
            let changed = out.1.is_some() || out.0 == Outcome::Held;
            Ok((out, changed))
        })
    }

    /// `merge_entry` worked out without writing, for a preview: also how many bytes it would add
    /// to the plugin's store, and refused as the real merge would be (QUOTA_EXCEEDED) when the
    /// store would end up past its quota and larger, `extra` being what the entries before it in
    /// the same merge would add (`edit_with` measures the same way).
    pub fn merge_dry(&self, plugin: &str, key: &str, decl: &Decl, inc: &Incoming, opts: MergeOpts, extra: usize) -> CallResult<(Outcome, Option<Written>, usize)> {
        let slot = self.slot(plugin);
        let mut files = slot.lock().unwrap();
        let f = self.open(&mut files, Doc::Data, plugin);
        let keys = [key.to_string(), at_key(key), META.to_string(), held_key(key)];
        if f.ensure(&keys) {
            self.mark(f);
        }
        if f.sizes.is_none() {
            f.sizes = Some(f.measure());
        }
        let total = f.sizes.as_ref().unwrap().total;
        let mut scratch: Map<String, Value> = keys.iter().filter_map(|k| f.map.get(k).cloned().map(|v| (k.clone(), v))).collect();
        let size = |m: &Map<String, Value>| keys.iter().map(|k| entry_bytes(k, m.get(k))).sum::<usize>();
        let before = size(&scratch);
        let (outcome, written) = merge_in(&mut scratch, key, decl, inc, MergeOpts { dry: true, ..opts }, now_ms())?;
        // A merge that changes nothing writes nothing, whatever the size.
        if written.is_none() && outcome != Outcome::Held {
            return Ok((outcome, written, 0));
        }
        let after = size(&scratch);
        if after > before && (total + extra + after).saturating_sub(before) > QUOTA_BYTES {
            return Err(CallError::new(Code::QuotaExceeded, QUOTA_TEXT));
        }
        Ok((outcome, written, after.saturating_sub(before)))
    }

    /// A page running data version `v` brought what waited in `@import/<key>` at version `from`
    /// (`Loaded::held`; None: the first that waits) to its own: `value` merges into `key` as
    /// `merge_entry` merges, and that held value goes in the same write. Refused, and it keeps
    /// waiting, while the value here is at another version than the page's: one a newer plugin
    /// wrote is not the page's to change (STALE_CODE, as `write_in`), and an older one the page
    /// has not brought up yet. None when nothing waited (another page merged it first).
    /// `set`: `value` is what the page made of the value here and the held one together (a
    /// plain value its plugin merges itself, docs/sync.md §11.2): it stands as it is.
    pub fn merge_held(&self, at: StateKey, decl: &Decl, value: Value, v: u32, from: Option<u32>, set: bool) -> CallResult<Option<Written>> {
        let StateKey { plugin, key, .. } = at;
        let now = now_ms();
        let held = held_key(key);
        self.edit_with(StateKey { plugin, lab: None, key }, &[&held], decl.kind, Quota::Refuse, |m| {
            let mut all = held_entries(m.get(&held));
            let Some(i) = all.iter().position(|e| from.is_none_or(|f| e["v"].as_u64().unwrap_or(1) == f as u64)) else { return Ok((None, false)) };
            if all[i]["v"].as_u64().unwrap_or(1) > v as u64 {
                return Err(CallError::new(Code::StaleCode, format!("state \"{}\": the imported value was made by a later version than this page runs ({v})", decl.name)));
            }
            let here = m.get(key).is_some_and(|v| !v.is_null());
            let stored = revision(m, key).0;
            if here && stored > v {
                return Err(CallError::new(Code::StaleCode,
                    format!("state \"{}\" was stored by version {stored} of the widget's code; this page runs version {v}", decl.name),
                ));
            }
            if here && stored < v {
                return Err(CallError::new(Code::Conflict, format!("state \"{}\" is still at version {stored}; bring it to version {v} first", decl.name)));
            }
            let h = all.remove(i);
            put_held(m, key, all);
            let at = h.get("at").and_then(Value::as_object).cloned().unwrap_or_default();
            let take = set || h.get("take").and_then(Value::as_bool).unwrap_or(false);
            // What is here is at the page's version (checked above), and so is `value`.
            let (_, written) = merge_in(m, key, decl, &Incoming { value, at, v, gone: None, pos: None }, MergeOpts { take, ..MergeOpts::default() }, now)?;
            if set {
                // Later than both it was made of: it is what stands on every computer.
                let latest = super::remote::t_of(m, key).max(h.get("t").and_then(Value::as_u64).unwrap_or(0));
                super::remote::set_t(m, key, now.max(latest + 1));
            }
            let written = written.unwrap_or_else(|| {
                let (v, rev, epoch) = revision(m, key);
                Written { rev, epoch, value: m.get(key).cloned().unwrap_or(Value::Null), v }
            });
            Ok((Some(written), true))
        })
    }

    /// The states of every plugin of the kinds asked for (never a cache), or only the keys of
    /// `only` ((plugin, storage key)), for a bundle or a backup snapshot. Keys no state declares
    /// are left out: the host cannot tell what they are.
    pub fn export(&self, kinds: &[Kind], only: Option<&[(String, String)]>) -> Vec<(String, Exported)> {
        let mut out = Vec::new();
        for plugin in self.plugins() {
            if only.is_some_and(|o| !o.iter().any(|(p, _)| *p == plugin)) {
                continue;
            }
            let map = {
                let slot = self.slot(&plugin);
                let mut files = slot.lock().unwrap();
                let f = self.open(&mut files, Doc::Data, &plugin);
                if f.ensure_all() {
                    self.mark(f);
                }
                f.map.clone()
            };
            let decls = self.decls_of(&plugin, &map);
            let meta = map.get(META);
            let num = |field: &str, k: &str| meta.and_then(|m| m.get(field)).and_then(|o| o.get(k)).and_then(Value::as_u64);
            let mut e = Exported::default();
            for (k, v) in &map {
                if (k.starts_with('@') && !k.starts_with("@w/")) || v.is_null() {
                    continue;
                }
                if only.is_some_and(|o| !o.iter().any(|(p, sk)| *p == plugin && sk == k)) {
                    continue;
                }
                let (widget, own) = match k.strip_prefix("@w/").and_then(|r| r.split_once('/')) {
                    Some((id, own)) => (Some(id), own),
                    None => (None, k.as_str()),
                };
                let scope = if widget.is_some() { Scope::Widget } else { Scope::Plugin };
                let Some(d) = decls.iter().find(|d| d.scope == scope && d.matches(own)) else { continue };
                if d.kind == Kind::Cache || !kinds.contains(&d.kind) {
                    continue;
                }
                let mut entry = json!({ "name": d.name, "scope": scope.as_str(), "key": own, "shape": d.shape.as_str(), "v": num("v", k).unwrap_or(1), "value": v });
                if let Some(id) = widget {
                    entry["widget"] = json!(id);
                }
                if let Some(at) = map.get(&at_key(k)).filter(|a| a.is_object()) {
                    entry["at"] = at.clone();
                }
                if d.kind == Kind::State {
                    entry["optional"] = json!(true);
                }
                e.decl.insert(d.name.clone(), d.raw.clone());
                e.revs.insert(k.clone(), json!(num("rev", k).unwrap_or(0)));
                e.entries.push(entry);
            }
            if e.entries.is_empty() {
                continue;
            }
            e.revs.insert("@epoch".into(), meta.and_then(|m| m.get("epoch")).cloned().unwrap_or(Value::Null));
            out.push((plugin, e));
        }
        out
    }

    /// A fingerprint of what `export` would read, without reading it: each plugin's data folder
    /// as listed (each file's name, size and time), its data file of the old layout, and the
    /// states it declares. A backup snapshot compares it with the one of its last look before it
    /// exports anything (backup.rs). None while a batched write is not on disk yet, or a folder
    /// cannot be listed: the disk does not say then what `export` would find.
    pub fn data_print(&self) -> Option<String> {
        use sha2::{Digest, Sha256};
        if self.all_slots().iter().any(|(_, s)| s.lock().unwrap().open.iter().any(|((doc, _), f)| *doc == Doc::Data && f.dirty.is_some())) {
            return None;
        }
        let mut h = Sha256::new();
        let file = |h: &mut Sha256, name: &str, m: &std::fs::Metadata| {
            let at = m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_nanos());
            h.update(format!("{name}\u{0}{}\u{0}{at}\u{0}", m.len()).as_bytes());
        };
        let decls = self.decls.lock().unwrap().clone();
        for plugin in self.plugins() {
            h.update(format!("\u{1}{plugin}\u{0}").as_bytes());
            if let Ok(m) = std::fs::metadata(self.old_path(&plugin)) {
                file(&mut h, "", &m);
            }
            let mut entries: Vec<(String, std::fs::Metadata)> = match std::fs::read_dir(self.path(Doc::Data, &plugin)) {
                Ok(rd) => rd.map(|e| e.and_then(|e| Ok((e.file_name().to_string_lossy().to_string(), e.metadata()?)))).collect::<std::io::Result<_>>().ok()?,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
                Err(_) => return None,
            };
            entries.sort_by(|a, b| a.0.cmp(&b.0));
            for (name, m) in &entries {
                file(&mut h, name, m);
            }
            for d in decls.get(&plugin).into_iter().flatten() {
                h.update(format!("{d:?}\u{0}").as_bytes());
            }
        }
        Some(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
    }

    /// Takes over what `plugin` declares from the data file of `from`, an id it had before
    /// (`formerly`, docs/widget-data.md §4.7): each key every widget shares that a state of it
    /// declares, with its item times, data version and a revision above both. One its own file
    /// holds too (a page wrote it before the user allowed this) merges by the rules of §9.4, the
    /// old value coming in as a bundle's would (`merge_in`). Never `@cache/`, a cache or `@w/`
    /// (its widgets have other ids now). The old file notes who copied (`@meta.copied`) and goes,
    /// with its cache, once each of `claimants` did, unless one left something there: a `value`
    /// that differs, one of a later version than the plugin's, one that would not fit
    /// (`@meta.kept`). None when there is no old file or `plugin` copied already.
    pub fn adopt(&self, plugin: &str, from: &str, decls: &[Decl], claimants: &[String]) -> CallResult<Option<Adopted>> {
        self.writable()?;
        // Two plugins' files, one after the other (never both locks at once).
        let (from_slot, to_slot) = (self.slot(from), self.slot(plugin));
        let mut files = from_slot.lock().unwrap();
        if !files.open.contains_key(&(Doc::Data, from.to_string())) && !self.on_disk(Doc::Data, from) {
            return Ok(None);
        }
        let old = self.file(&mut files, Doc::Data, from).map.clone();
        drop(files);
        let list = |field: &str| -> Vec<String> {
            old.get(META)
                .and_then(|m| m.get(field))
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
                .unwrap_or_default()
        };
        let (mut copied, mut kept) = (list("copied"), list("kept"));
        if copied.iter().any(|c| c == plugin) {
            return Ok(None);
        }
        let now = now_ms();
        let mut files = to_slot.lock().unwrap();
        let f = self.file(&mut files, Doc::Data, plugin);
        let before = f.map.clone();
        let mut out = Adopted::default();
        let mut wrote = false;
        for (k, v) in &old {
            if k.starts_with('@') || v.is_null() {
                continue;
            }
            let Some(d) = decls.iter().find(|d| d.scope == Scope::Plugin && d.kind != Kind::Cache && d.matches(k)) else { continue };
            let num = |field: &str| old.get(META).and_then(|m| m.get(field)).and_then(|o| o.get(k)).and_then(Value::as_u64);
            if f.map.get(k).is_some_and(|v| !v.is_null()) {
                let at = old.get(&at_key(k)).and_then(Value::as_object).cloned().unwrap_or_default();
                let inc = Incoming { value: v.clone(), at, v: num("v").unwrap_or(1) as u32, gone: None, pos: None };
                let touched = [k.clone(), at_key(k), META.to_string(), held_key(k)];
                let saved: Vec<Option<Value>> = touched.iter().map(|t| f.map.get(t).cloned()).collect();
                match merge_in(&mut f.map, k, d, &inc, MergeOpts { newest: Some(d.version), ..MergeOpts::default() }, now) {
                    Ok((Outcome::Merged(c), w)) => {
                        out.copied += usize::from(c.added + c.updated > 0);
                        wrote |= w.is_some();
                        if c.conflicts > 0 {
                            out.left.push(k.clone());
                        }
                    }
                    // It waits in `@import/<key>` for a page of the plugin, as an import's would.
                    Ok((Outcome::Held, _)) => {
                        out.copied += 1;
                        wrote = true;
                    }
                    Ok((Outcome::TooNew, _)) | Err(_) => {
                        restore(&mut f.map, &touched, &saved);
                        out.left.push(k.clone());
                    }
                }
                continue;
            }
            f.map.insert(k.clone(), v.clone());
            if let Some(at) = old.get(&at_key(k)) {
                f.map.insert(at_key(k), at.clone());
            }
            let (_, rev, _) = revision(&mut f.map, k);
            let meta = meta(&mut f.map);
            meta["rev"][k] = json!(rev.max(num("rev").unwrap_or(0)) + 1);
            if let Some(v) = num("v") {
                meta["v"][k] = json!(v);
            }
            meta["decl"][&d.name] = d.raw.clone();
            out.copied += 1;
            wrote = true;
        }
        // What an import left waiting for one of those keys (`@import/<key>`) comes along, after
        // the keys themselves: each version merges as the import's would have here, into the
        // key when it is at that version, else waiting beside what waits here. One that cannot
        // stays in the old file, which then stays too.
        for (hk, h) in &old {
            let Some(k) = hk.strip_prefix("@import/").filter(|k| !k.starts_with('@')) else { continue };
            let Some(d) = decls.iter().find(|d| d.scope == Scope::Plugin && d.kind != Kind::Cache && d.matches(k)) else { continue };
            let touched = [k.to_string(), at_key(k), META.to_string(), held_key(k)];
            let saved: Vec<Option<Value>> = touched.iter().map(|t| f.map.get(t).cloned()).collect();
            let mut took = false;
            for e in held_entries(Some(h)) {
                let at = e.get("at").and_then(Value::as_object).cloned().unwrap_or_default();
                let inc = Incoming { value: e.get("value").cloned().unwrap_or(Value::Null), at, v: e["v"].as_u64().unwrap_or(1) as u32, gone: None, pos: None };
                let take = e.get("take").and_then(Value::as_bool).unwrap_or(false);
                match merge_in(&mut f.map, k, d, &inc, MergeOpts { take, newest: Some(d.version), ..MergeOpts::default() }, now) {
                    Ok((Outcome::Merged(_), w)) => took |= w.is_some(),
                    Ok((Outcome::Held, _)) => took = true,
                    Ok((Outcome::TooNew, _)) | Err(_) => {
                        restore(&mut f.map, &touched, &saved);
                        out.left.push(hk.clone());
                        took = false;
                        break;
                    }
                }
            }
            if took {
                out.copied += 1;
                wrote = true;
            }
        }
        if wrote {
            if let Err(e) = self.save_now(Doc::Data, plugin, f) {
                f.map = before;
                return Err(e);
            }
        }
        copied.push(plugin.to_string());
        for k in &out.left {
            if !kept.contains(k) {
                kept.push(k.clone());
            }
        }
        drop(files);
        let mut files = from_slot.lock().unwrap();
        if kept.is_empty() && claimants.iter().all(|c| copied.contains(c)) {
            self.keep_old_data();
            for doc in [Doc::Data, Doc::Cache] {
                files.open.remove(&(doc, from.to_string()));
                self.remove_doc(doc, from)?;
            }
        } else {
            let o = self.file(&mut files, Doc::Data, from);
            let m = meta(&mut o.map);
            m.insert("copied".into(), json!(copied));
            if !kept.is_empty() {
                m.insert("kept".into(), json!(kept));
            }
            self.save(Doc::Data, from, o)?;
        }
        Ok(Some(out))
    }

    /// Who took over the data file of `from` (`adopt`) so far; None when it has none.
    pub fn adopted_by(&self, from: &str) -> Option<Vec<String>> {
        let slot = self.slot(from);
        let mut files = slot.lock().unwrap();
        if !files.open.contains_key(&(Doc::Data, from.to_string())) && !self.on_disk(Doc::Data, from) {
            return None;
        }
        let f = self.open(&mut files, Doc::Data, from);
        let by = f.map.get(META).and_then(|m| m.get("copied")).and_then(Value::as_array);
        Some(by.map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default())
    }

    /// Notes that state `name` reads keys like `pattern` (a key every widget shares, or
    /// `@w/*/<key>`) as `legacy`, for the daily sweep (§4.7). Saved with the next write.
    pub fn note_legacy(&self, plugin: &str, pattern: &str, name: &str) {
        let slot = self.slot(plugin);
        let mut files = slot.lock().unwrap();
        let f = self.open(&mut files, Doc::Data, plugin);
        f.touch(&[META.to_string()]);
        let changed = {
            let legacy = meta(&mut f.map).entry("legacy").or_insert(Value::Null);
            if !legacy.is_object() {
                *legacy = json!({});
            }
            let fresh = legacy.get(pattern).and_then(Value::as_str) != Some(name);
            if fresh {
                legacy[pattern] = json!(name);
            }
            fresh
        };
        if changed {
            self.mark(f);
        }
    }

    /// The daily sweep of the keys a plugin lists as `obsolete` (docs/widget-data.md §4.7, §9.3):
    /// a pattern without "@" names keys every widget shares, `@w/*/<key>` a widget's own, and
    /// `@cache/*/<key>` `host.cache` entries in the cache file. A key a declared state claims is
    /// never touched. One a state reads as `legacy` (noted when a page read it, `@meta.legacy`)
    /// goes once the widgets that need it have a value of their own (`@meta.migrated`, or a
    /// stored value), and an old key of a map every widget shares, when what its pattern's "*"
    /// matched is an entry (`history:<url>` of "history"), once the map has that entry; one whose
    /// state is not known yet once its widget (for a shared key, any widget) has run the code
    /// that declares the plugin's states; either kind after 90 days at
    /// the latest, counted from the first sweep that saw the pattern. `on` are the ids of the
    /// plugin's widgets on the dashboard; a widget's key of an id not among them goes. Returns
    /// the keys removed.
    pub fn sweep_obsolete(&self, plugin: &str, decls: &[Decl], patterns: &[String], on: &[String], now: u64) -> Vec<String> {
        if self.read_only().is_some() {
            return Vec::new();
        }
        let slot = self.slot(plugin);
        let mut files = slot.lock().unwrap();
        let exists = |files: &Files, doc: Doc| files.open.contains_key(&(doc, plugin.to_string())) || self.on_disk(doc, plugin);
        if patterns.is_empty() || (!exists(&files, Doc::Data) && !exists(&files, Doc::Cache)) {
            return Vec::new();
        }
        let cache = self.file(&mut files, Doc::Cache, plugin);
        let mut gone: Vec<String> = cache.map.keys().filter(|k| patterns.iter().any(|p| p.starts_with("@cache/") && key_matches(p, k))).cloned().collect();
        for k in &gone {
            cache.map.shift_remove(k);
        }
        if !gone.is_empty() {
            self.mark(cache);
        }
        let f = self.file(&mut files, Doc::Data, plugin);
        if f.map.is_empty() {
            return gone;
        }
        let info = f.map.get(META).cloned().unwrap_or(Value::Null);
        let object = |k: &str| info.get(k).and_then(Value::as_object).cloned().unwrap_or_default();
        let (legacy, migrated, mut first) = (object("legacy"), object("migrated"), object("obsolete"));
        let written: Vec<String> = object("rev").keys().cloned().collect();
        // Since when each widget with keys here has been missing from the dashboard: one goes
        // only after a week of sweeps without it, so a glyx.yml that is not there for a while (a
        // synced folder still on its way, the sample written in its place) costs nothing.
        let before_absent = object("absent");
        let mut absent = Map::new();
        for id in f.map.keys().filter_map(|k| k.strip_prefix("@w/").and_then(|r| r.split_once('/')).map(|(id, _)| id)) {
            if !on.iter().any(|o| o == id) && !absent.contains_key(id) {
                absent.insert(id.to_string(), before_absent.get(id).filter(|t| t.is_u64()).cloned().unwrap_or_else(|| json!(now)));
            }
        }
        let gone_long = |id: &str| absent.get(id).and_then(Value::as_u64).is_some_and(|t| now.saturating_sub(t) >= ABSENT_MS);
        let mut doomed = Vec::new();
        {
            let own = |k: &str| k.strip_prefix("@w/").and_then(|r| r.split_once('/')).map(|(id, rest)| (id.to_string(), rest.to_string()));
            let declared = |k: &str| match own(k) {
                Some((_, rest)) => decls.iter().any(|d| d.scope == Scope::Widget && d.matches(&rest)),
                None => !k.starts_with('@') && decls.iter().any(|d| d.scope == Scope::Plugin && d.matches(k)),
            };
            let listed = |name: &str, who: &str| migrated.get(name).and_then(Value::as_array).is_some_and(|a| a.iter().any(|x| x.as_str() == Some(who)));
            // Whether widget `id` (None: the widgets together) has a value of state `d`.
            let holds = |id: Option<&str>, d: &Decl| {
                f.map.iter().any(|(k, v)| {
                    !v.is_null()
                        && match (id, own(k)) {
                            (Some(id), Some((w, rest))) => w == id && d.scope == Scope::Widget && d.matches(&rest),
                            (None, None) => d.scope == Scope::Plugin && !k.starts_with('@') && d.matches(k),
                            _ => false,
                        }
                })
            };
            // Whether widget `id` (None: any widget) ever wrote a declared state: a key with a
            // revision, not one old code left where a state is now declared in place (Timer's
            // `@w/<id>/timer:<variant>` from 0.2.0 says nothing of whether the new code ran).
            let ran = |id: Option<&str>| {
                let wrote = written.iter().any(|k| match own(k) {
                    Some((w, _)) => id.is_none_or(|id| id == w) && declared(k),
                    None => id.is_none() && declared(k),
                });
                wrote || migrated.values().filter_map(Value::as_array).flatten().any(|x| id.is_none_or(|id| x.as_str() == Some(id)))
            };
            for p in patterns.iter().filter(|p| !p.starts_with("@cache/")) {
                let since = match first.get(p).and_then(Value::as_u64) {
                    Some(t) => t,
                    None => {
                        first.insert(p.clone(), json!(now));
                        now
                    }
                };
                let expired = now.saturating_sub(since) >= OBSOLETE_GRACE_MS;
                for k in f.map.keys() {
                    let reserved = k == META || k.starts_with("@at/") || k.starts_with("@import/") || (!p.starts_with('@') && k.starts_with('@'));
                    if reserved || !key_matches(p, k) || declared(k) {
                        continue;
                    }
                    let named = |n: &Value| n.as_str().and_then(|n| decls.iter().find(|d| d.name == n));
                    // A map every widget shares whose old keys are its entries, one each ("history:*"
                    // becomes "history", an entry per address): each widget carries over its own
                    // addresses, so an old key waits for its entry, not for the map to have a value.
                    let entry = star_of(p, k);
                    let by_entry = |d: &Decl| d.scope == Scope::Plugin && d.shape == Shape::Map && entry.is_some() && d.fixed_key().is_some();
                    let has_entry = |d: &Decl| {
                        let map = d.fixed_key().and_then(|sk| f.map.get(sk));
                        map.and_then(|m| m.get(entry.unwrap_or_default())).is_some_and(|v| !v.is_null())
                    };
                    // A shared old key no page read yet (its widget did not open since) belongs to
                    // the map another key of its pattern was read for.
                    let state = legacy.iter().find(|(l, _)| key_matches(l, k)).and_then(|(_, n)| named(n)).or_else(|| {
                        let fed = legacy.iter().filter(|(l, _)| key_matches(p, l)).filter_map(|(_, n)| named(n)).find(|d| by_entry(d));
                        fed.filter(|_| own(k).is_none())
                    });
                    let mine = |id: &str, d: &Decl| listed(&d.name, id) || holds(Some(id), d);
                    let keep = !expired
                        && match (own(k).map(|(id, _)| id), state) {
                            (Some(id), _) if !on.contains(&id) => !gone_long(&id),
                            (Some(id), Some(d)) => !mine(&id, d),
                            (Some(id), None) => !ran(Some(&id)),
                            (None, Some(d)) if by_entry(d) => !has_entry(d),
                            (None, Some(d)) if d.scope == Scope::Plugin => !(listed(&d.name, "*") || holds(None, d)),
                            (None, Some(d)) => !on.iter().all(|id| mine(id, d)),
                            (None, None) => !ran(None),
                        };
                    if !keep {
                        doomed.push(k.clone());
                    }
                }
            }
        }
        for k in &doomed {
            f.map.shift_remove(k);
            f.map.shift_remove(&at_key(k));
        }
        let mut noted = info.get("obsolete").and_then(Value::as_object).map_or(0, |o| o.len()) != first.len();
        if noted {
            meta(&mut f.map).insert("obsolete".into(), Value::Object(first));
        }
        // Only the widgets that still have keys here are remembered.
        absent.retain(|id, _| f.map.keys().any(|k| k.strip_prefix("@w/").and_then(|r| r.split_once('/')).is_some_and(|(w, _)| w == id)));
        if absent != before_absent {
            noted = true;
            if absent.is_empty() {
                meta(&mut f.map).shift_remove("absent");
            } else {
                meta(&mut f.map).insert("absent".into(), Value::Object(absent));
            }
        }
        if noted || !doomed.is_empty() {
            self.mark(f);
        }
        gone.extend(doomed);
        gone
    }
}

/// A merge on the entries of `key` (its value, item times, `@meta` and holding key): see
/// `Storage::merge_entry`.
pub(super) fn merge_in(m: &mut Map<String, Value>, key: &str, decl: &Decl, inc: &Incoming, opts: MergeOpts, now: u64) -> CallResult<(Outcome, Option<Written>)> {
    if decl.kind == Kind::Cache {
        return Err(CallError::bad_args(format!("state \"{}\" is a cache, which is never imported", decl.name)));
    }
    if opts.newest.is_some_and(|n| inc.v > n) {
        return Ok((Outcome::TooNew, None));
    }
    let theirs = normalize(decl, inc.value.clone())?;
    if theirs.is_null() {
        return Ok((Outcome::Merged(Counts::default()), None));
    }
    let (stored_v, rev, epoch) = revision(m, key);
    let mine = m.get(key).filter(|v| !v.is_null()).cloned();
    let mut places: Option<Map<String, Value>> = None;
    let (mut value, mut at, counts, before) = match &mine {
        None => {
            let at = times(decl, &theirs, &inc.at, now);
            let added = if decl.shape.has_items() { at.len() } else { 1 };
            (theirs, at, Counts { added, ..Counts::default() }, 0)
        }
        Some(mine) if stored_v == inc.v => {
            // The times as stored, not stamped first: an item here without one (a key no page
            // has read since it was written) counts as old, so a newer item that comes in wins.
            // `stamp`'s times are for `maxAge` and `max` only, and the merged value gets them
            // below, after the decision.
            let mine_at = m.get(&at_key(key)).and_then(Value::as_object).cloned().unwrap_or_default();
            // Two computers on one data folder: what either deleted after the other last changed
            // it is taken out of the other's first, so the merge below does not bring it back.
            let (mine_left, theirs_left, taken_out) = match &inc.gone {
                Some(their_gone) if decl.shape.has_items() => without_gone(decl, (mine, &mine_at, &gone_of(m, key)), (&theirs, &inc.at, their_gone)),
                _ => (mine.clone(), theirs.clone(), 0),
            };
            let (mut value, mut at, mut counts) = merge_value(decl, &mine_left, &mine_at, &theirs_left, &inc.at, opts.take, now);
            counts.updated += taken_out;
            // A list both computers know the places of: each item where it was last put.
            if let (Shape::List, Some(their_pos), Value::Array(list)) = (decl.shape, inc.pos.as_ref().filter(|p| !p.is_empty()), &mut value) {
                let mut mine_pos = super::order::pos_of(m, key);
                if mine_pos.is_empty() {
                    mine_pos = super::order::assign(&super::order::ids_of(mine), &Map::new(), 0);
                }
                let (pos, moved) = super::order::merged(list, &mine_pos, their_pos, now);
                places = Some(pos);
                counts.updated += usize::from(moved);
            }
            if decl.shape.has_items() {
                at = times(decl, &value, &at, now);
            }
            (value, at, counts, items(decl.shape, mine).len())
        }
        Some(_) => {
            // What an earlier import left waiting at this version takes this one in, by the same
            // rules; at another version it waits beside it. Nothing that waits is replaced.
            // What waits is held to the limits of a value here (`max`, 256 KB), or it could never
            // merge: it would wait for good, go to every page that opens the key and hold the
            // plugin's quota.
            let mut held = held_entries(m.get(&held_key(key)));
            let i = held.iter().position(|e| e["v"].as_u64() == Some(inc.v as u64));
            let earlier = i.and_then(|i| {
                let old = normalize(decl, held[i]["value"].clone()).ok().filter(|v| !v.is_null())?;
                let old_at = times(decl, &old, held[i]["at"].as_object().unwrap_or(&Map::new()), now);
                Some((old, old_at))
            });
            let (mut value, mut at, before) = match &earlier {
                Some((old, old_at)) => {
                    let (value, at, _) = merge_value(decl, old, old_at, &theirs, &inc.at, opts.take, now);
                    (value, at, old_at.len())
                }
                None => (theirs.clone(), times(decl, &theirs, &inc.at, now), 0),
            };
            if decl.shape.has_items() {
                prune(decl, &mut value, &mut at, before, now)?;
            }
            if bytes(Some(&value)) > value_bytes(decl) {
                return Err(CallError::new(Code::TooLarge, value_text(decl)));
            }
            let take = opts.take || i.is_some_and(|i| held[i]["take"].as_bool().unwrap_or(false));
            let entry = json!({ "v": inc.v, "value": value, "at": at, "take": take });
            match i {
                Some(i) => held[i] = entry,
                None => held.push(entry),
            }
            put_held(m, key, held);
            if bytes(m.get(&held_key(key))) > value_bytes(decl) {
                return Err(CallError::new(Code::TooLarge, format!("what waits to merge into state \"{}\" is limited to {} MB", decl.name, value_bytes(decl) >> 20)));
            }
            return Ok((Outcome::Held, None));
        }
    };
    if mine.is_some() && counts.added + counts.updated == 0 {
        return Ok((Outcome::Merged(counts), None));
    }
    if decl.shape.has_items() {
        prune(decl, &mut value, &mut at, before, now)?;
    }
    if bytes(Some(&value)) > value_bytes(decl) {
        return Err(CallError::new(Code::TooLarge, value_text(decl)));
    }
    m.insert(key.to_string(), value.clone());
    if decl.shape.has_items() {
        // The deleted items both computers know of, each at its later time; one that is there
        // after the merge (kept, or brought back by an import or a restore) is not deleted.
        let mut gone = gone_of(m, key);
        for (id, t) in inc.gone.iter().flatten() {
            if t.as_u64() > gone.get(id).and_then(Value::as_u64) {
                gone.insert(id.clone(), t.clone());
            }
        }
        gone.retain(|id, _| !at.contains_key(id));
        put_gone(m, key, gone, now);
        if decl.shape == Shape::List {
            // The places the merge chose, without those of items a limit cut since; a list that
            // came in whole, or from a file without places, gets them as a write gives them.
            let ids = super::order::ids_of(&value);
            let had = places.or_else(|| mine.is_none().then(|| inc.pos.clone()).flatten()).unwrap_or_else(|| super::order::pos_of(m, key));
            super::order::put_pos(m, key, Some(super::order::assign(&ids, &had, now)));
        }
        m.insert(at_key(key), Value::Object(at));
    } else {
        m.shift_remove(&at_key(key));
    }
    let v = if mine.is_none() { inc.v } else { stored_v };
    // The key changed now, unless who merges sets its time after (remote.rs `group_in`).
    super::remote::set_t(m, key, now.max(super::remote::t_of(m, key)));
    let meta = meta(m);
    meta["rev"][key] = json!(rev + 1);
    if mine.is_none() {
        meta["v"][key] = json!(v);
    }
    if !decl.raw.is_null() {
        meta["decl"][&decl.name] = decl.raw.clone();
    }
    note_migrated(meta, key, &decl.name);
    Ok((Outcome::Merged(counts), Some(Written { rev: rev + 1, epoch, value, v })))
}

/// One side of a merge between two computers: its value, its items' times, its deleted items.
type Side<'a> = (&'a Value, &'a Map<String, Value>, &'a Map<String, Value>);

/// Both values without the items the other computer deleted at or after the time this one last
/// changed them (an item without a time counts as old), and how many `mine` lost. An item
/// changed, or added again, after the other deleted it stays: the later of the two stands,
/// whichever it is.
pub(super) fn without_gone(decl: &Decl, mine: Side, theirs: Side) -> (Value, Value, usize) {
    let time = |at: &Map<String, Value>, id: &str| at.get(id).and_then(Value::as_u64).unwrap_or(0);
    let deleted = |gone: &Map<String, Value>, at: &Map<String, Value>, id: &str| gone.get(id).and_then(Value::as_u64).is_some_and(|g| g >= time(at, id));
    let (mut left, mut right) = (mine.0.clone(), theirs.0.clone());
    let before = items(decl.shape, &left).len();
    retain_items(decl.shape, &mut left, |id| !deleted(theirs.2, mine.1, id));
    retain_items(decl.shape, &mut right, |id| !deleted(mine.2, theirs.1, id));
    let taken_out = before - items(decl.shape, &left).len();
    (left, right, taken_out)
}

/// A time for each item of `value` (none for a `value` state): the one `at` gives it, else by
/// its place, newest first, as `stamp` gives one. `prune` counts the items by their times, so
/// times of items `value` lacks are left out.
pub(super) fn times(decl: &Decl, value: &Value, at: &Map<String, Value>, now: u64) -> Map<String, Value> {
    let time = |i: usize, id: &str| at.get(id).filter(|t| t.is_u64()).cloned().unwrap_or_else(|| json!(now.saturating_sub(i as u64)));
    items(decl.shape, value).into_iter().enumerate().map(|(i, (id, _))| { let t = time(i, &id); (id, t) }).collect()
}

/// §9.4, on two values at one data version: a set is the union; a map merges by entry, the one
/// written later (or with the larger `keepMax` field) winning; a list by id, the later item
/// winning and one only `theirs` has going in beside the neighbours it had there; a value stays
/// this computer's unless `take`. An item without a time counts as old; one that comes in keeps
/// its time (now when it has none). Nothing is taken out here: what the other computer of a
/// shared data folder deleted is taken out before, by `without_gone`.
pub(super) fn merge_value(decl: &Decl, mine: &Value, mine_at: &Map<String, Value>, theirs: &Value, theirs_at: &Map<String, Value>, take: bool, now: u64) -> (Value, Map<String, Value>, Counts) {
    let time = |at: &Map<String, Value>, id: &str| at.get(id).and_then(Value::as_u64);
    let newer = |id: &str| time(theirs_at, id).unwrap_or(0) > time(mine_at, id).unwrap_or(0);
    let mut at = mine_at.clone();
    let mut c = Counts::default();
    let value = match (decl.shape, mine, theirs) {
        (Shape::Set, Value::Array(mine), Value::Array(theirs)) => {
            let mut out = mine.clone();
            let mut ids: HashSet<String> = out.iter().filter_map(|x| item_id(Shape::Set, x)).collect();
            for x in theirs {
                let Some(id) = item_id(Shape::Set, x).filter(|id| ids.insert(id.clone())) else { continue };
                at.insert(id.clone(), json!(time(theirs_at, &id).unwrap_or(now)));
                out.push(x.clone());
                c.added += 1;
            }
            Value::Array(out)
        }
        (Shape::Map, Value::Object(mine), Value::Object(theirs)) => {
            let mut out = mine.clone();
            for (k, t) in theirs {
                let wins = match out.get(k) {
                    None => {
                        c.added += 1;
                        true
                    }
                    Some(o) if o == t => false,
                    Some(o) => {
                        let wins = match decl.keep_max.as_deref() {
                            Some(f) => larger(t.get(f), o.get(f)),
                            None => newer(k),
                        };
                        c.updated += usize::from(wins);
                        wins
                    }
                };
                if wins {
                    out.insert(k.clone(), t.clone());
                    at.insert(k.clone(), json!(time(theirs_at, k).unwrap_or(now)));
                }
            }
            Value::Object(out)
        }
        (Shape::List, Value::Array(mine), Value::Array(theirs)) => {
            let mut out = mine.clone();
            let id_of = |x: &Value| item_id(Shape::List, x);
            // Where each id is first in `out`, found once rather than by a walk (and an id made)
            // for every item compared: kept right as items go in.
            let mut pos: HashMap<String, usize> = HashMap::new();
            for (p, x) in out.iter().enumerate() {
                if let Some(id) = id_of(x) {
                    pos.entry(id).or_insert(p);
                }
            }
            let ids: Vec<Option<String>> = theirs.iter().map(id_of).collect();
            // The nearest item before this one there: here too by now, found or put in.
            let mut prev: Option<&str> = None;
            for (i, t) in theirs.iter().enumerate() {
                let Some(id) = ids[i].as_deref() else { continue };
                match pos.get(id).copied() {
                    Some(p) if out[p] != *t && newer(id) => {
                        out[p] = t.clone();
                        at.insert(id.to_string(), json!(time(theirs_at, id).unwrap_or(now)));
                        c.updated += 1;
                    }
                    Some(_) => {}
                    None => {
                        // After the nearest item before it there that is here too, else before
                        // the nearest one after it, else at the end.
                        let after = prev.and_then(|p| pos.get(p)).map(|p| p + 1);
                        let place = after.or_else(|| ids[i + 1..].iter().flatten().find_map(|id| pos.get(id).copied())).unwrap_or(out.len());
                        out.insert(place, t.clone());
                        for p in pos.values_mut().filter(|p| **p >= place) {
                            *p += 1;
                        }
                        pos.insert(id.to_string(), place);
                        at.insert(id.to_string(), json!(time(theirs_at, id).unwrap_or(now)));
                        c.added += 1;
                    }
                }
                prev = Some(id);
            }
            Value::Array(out)
        }
        _ => {
            if mine != theirs {
                if take {
                    c.updated += 1;
                } else {
                    c.conflicts += 1;
                }
            }
            return (if take { theirs.clone() } else { mine.clone() }, Map::new(), c);
        }
    };
    (value, at, c)
}
