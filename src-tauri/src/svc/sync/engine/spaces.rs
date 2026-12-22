//! Spaces and collections (docs/sync.md §6.3, §6.7, built as §16.7 says). A space other than
//! Everything has keys of its own; a key of a plugin, or of a collection, put in it has its
//! block named with the space's names key and sealed with its key (format 2), so a computer
//! outside the space neither names, opens nor takes it. Everything is the group's own keys
//! (`Engine::keys`).
//!
//! What spaces there are, and what goes in which, is one block of Everything (`@spaces`,
//! `list`); each generation of a space's key is another (`@spaces`, `<id>/<generation>`), only
//! ever added, wrapped to each member computer's public key, vouched for by the generation
//! before (or, the first, named in the list), and carrying the earlier generations sealed with
//! its own key (`past`), so a computer that comes in reads what was written before. Nothing of
//! this asks anything of the place: a server, a folder, WebDAV and S3 hold them alike.

use std::collections::BTreeMap;

use serde_json::{json, Map, Value};

use super::{decl_for, pack, unpack, Engine, Entry};
use crate::svc::storage::{Decl, Scope, Storage};
use crate::svc::sync::crypto::{self, AgreeKey, SpaceKey, SpaceKeys, Unopened};
use crate::svc::sync::transport::{Failure, PutError};

/// The plugin id the list and the keyrings of spaces are named under: no plugin's.
pub(super) const SPACES: &str = "@spaces";

/// What this computer knows of the group's spaces.
#[derive(Default)]
pub struct Spaces {
    /// The list as last taken or sent (`{ spaces, plugins, collections }`), and the write of its
    /// block it is at.
    pub list: Value,
    pub seq: Option<u64>,
    /// The keys of the spaces this computer is in, by id.
    pub held: BTreeMap<String, SpaceKeys>,
    /// This computer's own X25519 key, which the spaces' generations are wrapped to.
    pub agree: Option<AgreeKey>,
    /// A block came under a generation of a held space not read yet: the keyrings are read again.
    pub due: bool,
    /// This computer came into a space: the place is read from the start again, for the blocks
    /// of it that went by while it was outside.
    pub rescan: bool,
    /// The list and keyrings were read since the engine started.
    pub loaded: bool,
    /// What this computer holds of spaces it is not in may have changed: the service looks
    /// again (`outside_data`).
    pub outside_due: bool,
}

/// What a page and Settings are told of one space.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpaceView {
    pub id: String,
    pub name: String,
    /// The computers its newest generation is wrapped to.
    pub members: Vec<String>,
    /// Whether this computer is one of them, with the keys.
    pub held: bool,
}

/// A new space's id: 8 random bytes, as hex.
fn new_id() -> String {
    crypto::hex(&crypto::random::<8>())
}

/// The collection of `key` of a state that declares `"collection": "key"` (§16.7): the part of
/// the key its pattern's `*` stands for. None for any other state or key.
pub fn collection_of(decl: &Decl, key: &str) -> Option<String> {
    if decl.raw.get("collection").and_then(Value::as_str) != Some("key") {
        return None;
    }
    let pattern = decl.key.as_deref()?;
    let (before, after) = pattern.split_once('*')?;
    key.strip_prefix(before)?.strip_suffix(after).filter(|c| !c.is_empty()).map(str::to_string)
}

/// The collection of `key` of `plugin`: by its key's pattern (`"collection": "key"`), or as a
/// page set it (`"collection": "label"`, `@meta.col`). None for any other state.
pub fn collection_in(storage: &Storage, plugin: &str, decl: &Decl, key: &str) -> Option<String> {
    match decl.raw.get("collection").and_then(Value::as_str) {
        Some("label") if decl.scope == Scope::Plugin => storage.col(plugin, key).filter(|c| !c.is_empty()),
        Some("key") => collection_of(decl, key),
        _ => None,
    }
}

/// Whether `decl` puts its keys in collections by label: a key may move between spaces as its
/// label changes, so where it was is told (`leave_moved`).
fn labelled(decl: Option<&Decl>) -> bool {
    decl.is_some_and(|d| d.raw.get("collection").and_then(Value::as_str) == Some("label"))
}

/// An entry of the list's maps: the space it names, and when it was set (the later stands).
fn space_in(entry: Option<&Value>) -> (Option<String>, u64) {
    let space = entry.and_then(|e| e.get("space")).and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string);
    (space, entry.and_then(|e| e.get("at")).and_then(Value::as_u64).unwrap_or(0))
}

/// Two lists as one: each entry the later of the two, a space's generations all of both's.
pub fn merge_lists(a: &Value, b: &Value) -> Value {
    let mut out = json!({ "spaces": {}, "plugins": {}, "collections": {} });
    for part in ["spaces", "plugins"] {
        let mut keys: Vec<&String> = a[part].as_object().into_iter().flatten().chain(b[part].as_object().into_iter().flatten()).map(|(k, _)| k).collect();
        keys.sort();
        keys.dedup();
        for k in keys {
            let (x, y) = (&a[part][k], &b[part][k]);
            let later = if y["at"].as_u64().unwrap_or(0) > x["at"].as_u64().unwrap_or(0) || x.is_null() { y } else { x };
            let mut e = later.clone();
            if part == "spaces" {
                let mut gens: Vec<u64> = x["gens"].as_array().into_iter().chain(y["gens"].as_array()).flatten().filter_map(Value::as_u64).collect();
                gens.sort_unstable();
                gens.dedup();
                e["gens"] = json!(gens);
                // The later of two cuts.
                let cut = x["cut"].as_u64().unwrap_or(0).max(y["cut"].as_u64().unwrap_or(0));
                if cut > 0 {
                    e["cut"] = json!(cut);
                }
                // The first generation's mark is the one it was made with: whichever has it.
                if e["first"].is_null() {
                    e["first"] = if x["first"].is_null() { y["first"].clone() } else { x["first"].clone() };
                }
            }
            out[part][k] = e;
        }
    }
    let plugins: Vec<String> = a["collections"].as_object().into_iter().flatten().chain(b["collections"].as_object().into_iter().flatten()).map(|(k, _)| k.clone()).collect();
    for p in plugins {
        let merged = merge_lists(&json!({ "plugins": a["collections"][&p] }), &json!({ "plugins": b["collections"][&p] }));
        out["collections"][&p] = merged["plugins"].clone();
    }
    out
}

impl Engine {
    /// The space `key` of `plugin` is in (None: Everything): its collection's, else its
    /// plugin's. A computer's own copies, a widget's own and the dashboard stay in Everything.
    pub(super) fn space_for(&self, plugin: &str, key: &str, decls: &[Decl]) -> Option<String> {
        if key.starts_with('@') || plugin.starts_with('@') {
            return None;
        }
        let list = &self.spaces.list;
        let live = |s: Option<String>| s.filter(|id| list["spaces"][id]["gone"] != true);
        let col = decl_for(key, decls).filter(|d| d.scope == Scope::Plugin).and_then(|d| collection_in(&self.storage, plugin, d, key));
        if let Some(col) = col {
            let (space, at) = space_in(list["collections"][plugin].get(&col));
            if at > 0 {
                return live(space);
            }
        }
        live(space_in(list["plugins"].get(plugin)).0)
    }

    /// The generation of space `id` that last left a computer out (0: none did): a block of the
    /// space sealed under an earlier one is not taken (`outdated`), as a computer taken out may
    /// still have written it.
    pub(super) fn space_cut(&self, id: &str) -> u32 {
        self.spaces.list["spaces"][id]["cut"].as_u64().and_then(|c| u32::try_from(c).ok()).unwrap_or(0)
    }

    /// Seals every block of space `id` again with its newest generation, after a computer was
    /// taken out of it: from then on one under an older generation is not taken, and what was
    /// written before stays readable to the members, and to one brought in later. Parts are left
    /// as they are (a part holds what its name says). How many it sealed.
    pub fn reseal_space(&mut self, id: &str) -> Result<usize, Failure> {
        let Some((latest, _)) = self.spaces.held.get(id).and_then(|k| k.latest().map(|(n, k)| (n, k.clone()))) else { return Ok(0) };
        let (changes, _) = self.transport.changes(0, std::time::Duration::ZERO)?;
        let mut done = 0;
        for c in changes.into_iter().filter(|c| !c.name.starts_with('p')) {
            let Some((body, seq)) = self.transport.get(&c.name)? else { continue };
            match crypto::space_of(&body) {
                Some((s, e)) if s == id && e != latest => {}
                _ => continue,
            }
            let Some(sealed) = self.open_any(&c.name, &body).ok().and_then(|plain| self.seal_in(Some(id), &c.name, &plain)) else { continue };
            match self.transport.put(&c.name, &sealed, Some(seq)) {
                Ok(new) => {
                    done += 1;
                    if let Some(e) = self.index.blocks.get_mut(&c.name).filter(|e| e.seq == seq) {
                        e.seq = new;
                    }
                }
                Err(PutError::Conflict(_)) => {}
                Err(PutError::Failed(f)) => return Err(f),
            }
        }
        Ok(done)
    }

    /// The keys of space `space` (None: Everything), when this computer holds them.
    pub(super) fn keys_in(&self, space: Option<&str>) -> Option<&SpaceKeys> {
        match space {
            None => Some(&self.keys),
            Some(id) => self.spaces.held.get(id),
        }
    }

    /// The block name of `key` of `plugin` in the space it is in; None when this computer is not
    /// in that space.
    pub(super) fn name_for(&self, plugin: &str, key: &str, decls: &[Decl]) -> Option<String> {
        self.keys_in(self.space_for(plugin, key, decls).as_deref()).map(|k| k.name(plugin, key))
    }

    #[cfg(test)]
    pub fn block_name_for_test(&self, plugin: &str, key: &str) -> Option<String> {
        self.name_for(plugin, key, &self.storage.decls(plugin))
    }

    /// `plain` sealed for block `name` in space `space` (None: Everything, format 1).
    pub(super) fn seal_in(&self, space: Option<&str>, name: &str, plain: &[u8]) -> Option<Vec<u8>> {
        match space {
            None => self.keys.seal(name, plain),
            Some(id) => self.spaces.held.get(id)?.seal_as(crypto::space_id(id)?, name, plain),
        }
    }

    /// What block `name` holds, whichever space it is in. `Outside` for a space this computer is
    /// not in; `SpaceKey` for one it is in under a generation not read yet (and the keyrings
    /// are read again at the end of the pull).
    pub(super) fn open_any(&self, name: &str, body: &[u8]) -> Result<Vec<u8>, Unopened> {
        match crypto::space_of(body) {
            None => self.keys.open(name, body),
            Some((id, _)) => match self.spaces.held.get(&id) {
                None => Err(Unopened::Outside),
                Some(k) => k.open_as(name, body),
            },
        }
    }

    /// The space a block is sealed in (None: Everything).
    pub(super) fn block_space(body: &[u8]) -> Option<String> {
        crypto::space_of(body).map(|(id, _)| id)
    }

    /// The spaces, as Settings shows them: Everything is not one of them.
    pub fn spaces_view(&mut self) -> Result<Vec<SpaceView>, Failure> {
        self.refresh_spaces()?;
        let mut out = Vec::new();
        for (id, s) in self.spaces.list["spaces"].as_object().cloned().unwrap_or_default() {
            if s["gone"] == true {
                continue;
            }
            let newest = s["gens"].as_array().and_then(|g| g.iter().filter_map(Value::as_u64).max());
            let members = match newest {
                Some(n) => self.generation(&id, n as u32)?.and_then(|d| d["devices"].as_object().map(|m| m.keys().cloned().collect())).unwrap_or_default(),
                None => Vec::new(),
            };
            out.push(SpaceView { held: self.spaces.held.contains_key(&id), name: s["name"].as_str().unwrap_or("").to_string(), members, id });
        }
        out.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(out)
    }

    /// The list block as the place has it: its doc and its write.
    fn fetch_list(&self) -> Result<Option<(Value, u64)>, Failure> {
        let name = self.keys.name(SPACES, "list");
        let Some((body, seq)) = self.transport.get(&name)? else { return Ok(None) };
        let doc = self.keys.open(&name, &body).ok().and_then(|plain| unpack(&plain)).unwrap_or(Value::Null);
        Ok(Some((doc.get("list").cloned().unwrap_or(Value::Null), seq)))
    }

    /// Generation `n` of space `id`, as its block holds it (Everything opens it).
    fn generation(&self, id: &str, n: u32) -> Result<Option<Value>, Failure> {
        let name = self.keys.name(SPACES, &format!("{id}/{n}"));
        let Some((body, _)) = self.transport.get(&name)? else { return Ok(None) };
        Ok(self.keys.open(&name, &body).ok().and_then(|plain| unpack(&plain)))
    }

    /// Reads the list and the keyrings of the spaces again: the keys of the generations wrapped
    /// to this computer, each taken only when the generation before vouches for it (or, the
    /// first, when the list names it).
    pub fn refresh_spaces(&mut self) -> Result<(), Failure> {
        if let Some((list, seq)) = self.fetch_list()? {
            self.spaces.list = merge_lists(&self.spaces.list, &list);
            self.spaces.seq = Some(seq);
        }
        self.spaces.due = false;
        let Some(agree) = self.spaces.agree.clone() else { return Ok(()) };
        for (id, s) in self.spaces.list["spaces"].as_object().cloned().unwrap_or_default() {
            let mut gens: Vec<u32> = s["gens"].as_array().into_iter().flatten().filter_map(|g| g.as_u64().and_then(|g| u32::try_from(g).ok())).collect();
            gens.sort_unstable();
            // Taken out: the newest generation is not wrapped to this computer. It lets go of the
            // space's keys and stops syncing what is in it; what it holds stays.
            let was_in = self.spaces.held.contains_key(&id);
            if let Some(&newest) = gens.last() {
                if was_in && !self.spaces.held[&id].epochs.contains_key(&newest) {
                    if let Some(doc) = self.generation(&id, newest)? {
                        if doc["devices"].get(&self.device).is_none() {
                            self.spaces.held.remove(&id);
                            self.spaces.outside_due = true;
                            self.did("left space", "", &id, "");
                            continue;
                        }
                    }
                }
            }
            let first_mark = s["first"].as_str().unwrap_or("").to_string();
            for n in gens {
                if self.spaces.held.get(&id).is_some_and(|k| k.epochs.contains_key(&n)) {
                    continue;
                }
                let Some(doc) = self.generation(&id, n)? else { continue };
                let Some(plain) = doc["devices"][&self.device].as_str().and_then(crypto::unb64).and_then(|w| agree.unwrap(&w)) else { continue };
                let Some(given) = serde_json::from_slice::<Value>(&plain).ok() else { continue };
                let bytes = |k: &str| -> Option<[u8; 32]> { crypto::unb64(given.get(k)?.as_str()?)?.try_into().ok() };
                let (Some(key), Some(names)) = (bytes("key").map(SpaceKey), bytes("names")) else { continue };
                // The earlier generations, sealed with this one's key.
                let held: BTreeMap<u32, SpaceKey> = self.spaces.held.get(&id).map(|k| k.epochs.clone()).unwrap_or_default();
                let mut known = held.clone();
                if let Some(past) = doc["past"].as_str().and_then(crypto::unb64).and_then(|b| key.open(&format!("past:{id}/{n}"), &b)) {
                    let earlier: Value = serde_json::from_slice(&past).unwrap_or(Value::Null);
                    for (g, k) in earlier.as_object().into_iter().flatten() {
                        if let (Ok(g), Some(k)) = (g.parse::<u32>(), k.as_str().and_then(crypto::unb64).and_then(|b| <[u8; 32]>::try_from(b).ok())) {
                            known.entry(g).or_insert(SpaceKey(k));
                        }
                    }
                }
                let mark = |k: &SpaceKey| self.keys.digest(&json!(crypto::b64(&k.0)));
                // The first generation: the one the list names. A later one: vouched for by a
                // holder of an earlier one. A computer in the space already takes that word from
                // any earlier generation it holds itself, and from none it was only handed with
                // this one (`past`). Held to the newest one before it, two computers changing the
                // members at once each made a generation on the one before, and whoever took one
                // refused the other: everything its maker then wrote stayed unread by the rest.
                // And with `past` counted, a member of the group outside the space could hand a
                // made-up earlier key with a generation of its own, vouch with that, and be read to.
                // A computer new to the space has only what comes with the generation, as before.
                let lowest = if held.is_empty() { known.iter().next() } else { held.iter().next() };
                let first_ok = lowest.map_or(mark(&key) == first_mark, |(_, k)| mark(k) == first_mark);
                let proof = doc["proof"].as_str().and_then(crypto::unb64);
                let says = |prev: &SpaceKey| proof.as_deref() == Some(&crypto::vouch(prev, &key)[..]);
                let vouched = if held.is_empty() {
                    known.range(..n).next_back().map_or(mark(&key) == first_mark, |(_, prev)| says(prev))
                } else if held.range(..n).next().is_none() {
                    mark(&key) == first_mark
                } else {
                    held.range(..n).any(|(_, prev)| says(prev))
                };
                if !first_ok || !vouched {
                    log::warn!("sync: generation {n} of a space came with no word of a holder of the one before; not taken");
                    continue;
                }
                known.insert(n, key);
                self.spaces.held.insert(id.clone(), SpaceKeys { epochs: known, names });
            }
            if !was_in && self.spaces.held.contains_key(&id) {
                self.spaces.rescan = true;
            }
        }
        Ok(())
    }

    /// Sends the list as this computer has it, merged with the place's when another computer
    /// wrote it meanwhile.
    pub(super) fn send_list(&mut self) -> Result<(), Failure> {
        let name = self.keys.name(SPACES, "list");
        for _ in 0..4 {
            let doc = json!({ "f": 1, "plugin": SPACES, "key": "list", "by": self.device, "list": self.spaces.list });
            let Some(body) = self.keys.seal(&name, &pack(&doc)) else { return Err(Failure::Refused("this computer has no key of the space".into())) };
            match self.transport.put(&name, &body, self.spaces.seq) {
                Ok(seq) => {
                    self.spaces.seq = Some(seq);
                    self.index.blocks.insert(name.clone(), super::Entry { plugin: SPACES.into(), key: "list".into(), seq, ..super::Entry::default() });
                    return Ok(());
                }
                Err(PutError::Conflict(_)) => {
                    if let Some((theirs, seq)) = self.fetch_list()? {
                        self.spaces.list = merge_lists(&self.spaces.list, &theirs);
                        self.spaces.seq = Some(seq);
                    } else {
                        self.spaces.seq = None;
                    }
                }
                Err(PutError::Failed(f)) => return Err(f),
            }
        }
        Err(Failure::Refused("the list of spaces kept changing on other computers; try again".into()))
    }

    /// A new generation of space `id`'s key, wrapped to `members` (device id, X25519 public
    /// key): the space made anew when there is none of that id (`name`), its members changed
    /// otherwise. This computer must be one of the members it had. Returns the space's id.
    pub fn space_generation(&mut self, id: Option<&str>, name: &str, members: &[(String, [u8; 32])], now: u64) -> Result<String, String> {
        let failed = |f: Failure| format!("{f:?}");
        self.refresh_spaces().map_err(failed)?;
        let id = id.map_or_else(new_id, str::to_string);
        let exists = !self.spaces.list["spaces"][&id].is_null();
        let held = self.spaces.held.get(&id).cloned();
        if exists && held.is_none() {
            return Err("This computer is not in that space, so it cannot change who is.".into());
        }
        if !members.iter().any(|(d, _)| *d == self.device) {
            return Err("This computer stays in a space it changes: take another one out instead.".into());
        }
        let key = SpaceKey::new_random();
        let names = held.as_ref().map_or_else(|| crypto::derive_names(&key), |k| k.names);
        let latest = self.spaces.list["spaces"][&id]["gens"].as_array().and_then(|g| g.iter().filter_map(Value::as_u64).max()).unwrap_or(0) as u32;
        // A computer of the generation before that is not in this one: this one is a cut.
        let before: Vec<String> = match latest {
            0 => Vec::new(),
            n => self.generation(&id, n).map_err(failed)?.and_then(|d| d["devices"].as_object().map(|m| m.keys().cloned().collect())).unwrap_or_default(),
        };
        let cut = before.iter().any(|d| !members.iter().any(|(m, _)| m == d));
        let own = u32::from(u16::from_be_bytes(crypto::sha256(self.device.as_bytes())[..2].try_into().unwrap_or([0, 1])));
        let n = (((latest >> 16) + 1) << 16) | own;
        let given = json!({ "key": crypto::b64(&key.0), "names": crypto::b64(&names) }).to_string();
        let devices: Map<String, Value> = members.iter().map(|(d, public)| (d.clone(), json!(crypto::b64(&crypto::wrap_to(public, given.as_bytes()))))).collect();
        let proof = held.as_ref().and_then(|k| k.latest()).map(|(_, prev)| crypto::b64(&crypto::vouch(prev, &key)));
        let earlier: Map<String, Value> = held.iter().flat_map(|k| k.epochs.iter()).map(|(g, k)| (g.to_string(), json!(crypto::b64(&k.0)))).collect();
        let past = crypto::b64(&key.seal(&format!("past:{id}/{n}"), json!(earlier).to_string().as_bytes()));
        let block = self.keys.name(SPACES, &format!("{id}/{n}"));
        let doc = json!({ "f": 1, "plugin": SPACES, "key": format!("{id}/{n}"), "space": id, "gen": n, "by": self.device, "devices": devices, "proof": proof, "past": past });
        let body = self.keys.seal(&block, &pack(&doc)).ok_or("This computer has no key of the group.")?;
        match self.transport.put(&block, &body, None) {
            Ok(_) => {}
            Err(PutError::Conflict(_)) => return Err("Another change of that space came at the same moment; try again.".into()),
            Err(PutError::Failed(f)) => return Err(failed(f)),
        }
        let mut entry = self.spaces.list["spaces"][&id].clone();
        if entry.is_null() {
            entry = json!({ "name": name, "first": self.keys.digest(&json!(crypto::b64(&key.0))), "gens": [] });
        }
        let mut gens: Vec<u64> = entry["gens"].as_array().into_iter().flatten().filter_map(Value::as_u64).collect();
        gens.push(u64::from(n));
        entry["gens"] = json!(gens);
        entry["name"] = json!(name);
        entry["at"] = json!(now);
        entry["by"] = json!(self.device);
        if cut {
            entry["cut"] = json!(n);
        }
        self.spaces.list["spaces"][&id] = entry;
        let mut keys = held.unwrap_or(SpaceKeys { epochs: BTreeMap::new(), names });
        keys.epochs.insert(n, key);
        self.spaces.held.insert(id.clone(), keys);
        self.send_list().map_err(failed)?;
        if cut {
            self.reseal_space(&id).map_err(failed)?;
            self.did("space key", "", "", "");
        }
        Ok(id)
    }

    /// Renames space `id`, or with `gone` takes it out of use (its keys and blocks stay: what is
    /// in it is to be moved first).
    pub fn space_rename(&mut self, id: &str, name: &str, gone: bool, now: u64) -> Result<(), String> {
        let failed = |f: Failure| format!("{f:?}");
        self.refresh_spaces().map_err(failed)?;
        if self.spaces.list["spaces"][id].is_null() {
            return Err("No such space.".into());
        }
        let entry = &mut self.spaces.list["spaces"][id];
        entry["name"] = json!(name);
        entry["at"] = json!(now);
        if gone {
            entry["gone"] = json!(true);
        }
        self.send_list().map_err(failed)
    }

    /// Puts `plugin`, or its collection `col`, in space `space` (None: Everything), and moves
    /// what this computer holds of it: each key is sent under the space it goes to, and its
    /// block in the space it was in deleted. This computer must be in both. How many keys moved.
    pub fn assign(&mut self, plugin: &str, col: Option<&str>, space: Option<&str>, now: u64) -> Result<usize, String> {
        let failed = |f: Failure| format!("{f:?}");
        self.refresh_spaces().map_err(failed)?;
        if space.is_some_and(|s| !self.spaces.held.contains_key(s)) {
            return Err("This computer is not in that space.".into());
        }
        let decls = self.storage.decls(plugin);
        let keys: Vec<String> = self.storage.group_revs(plugin).into_iter().map(|(k, _)| k).filter(|k| {
            let c = decl_for(k, &decls).and_then(|d| collection_in(&self.storage, plugin, d, k));
            col.is_none_or(|col| c.as_deref() == Some(col))
        }).collect();
        // Where each key's block is now, before the list changes.
        let before: Vec<(String, Option<String>, Option<String>)> = keys.iter().map(|k| (k.clone(), self.space_for(plugin, k, &decls), self.name_for(plugin, k, &decls))).collect();
        if before.iter().any(|(_, s, name)| s.is_some() && name.is_none()) {
            return Err("This computer is not in the space that holds it now, so it cannot move it.".into());
        }
        let entry = json!({ "space": space.unwrap_or(""), "at": now });
        match col {
            Some(c) => self.spaces.list["collections"][plugin][c] = entry,
            None => self.spaces.list["plugins"][plugin] = entry,
        }
        self.send_list().map_err(failed)?;
        let mut moved = 0;
        for (key, was, old) in before {
            if self.space_for(plugin, &key, &decls) == was {
                continue;
            }
            if let Some(old) = old {
                if let Some(e) = self.index.blocks.remove(&old) {
                    match self.transport.delete(&old, e.seq) {
                        Ok(_) | Err(PutError::Conflict(_)) => {}
                        Err(PutError::Failed(f)) => return Err(failed(f)),
                    }
                }
            }
            self.note(plugin, std::slice::from_ref(&key));
            moved += 1;
        }
        Ok(moved)
    }

    /// The list came from another computer (`take`): where a key's space changed, the old
    /// index entry goes; in a space this computer is in, the key is sent anew (and meets the
    /// one sent there); in one it is not in, it no longer syncs, and this computer's copy waits
    /// for the person to say whether it stays (`outside_data`, `drop_outside`).
    pub(super) fn take_list(&mut self, list: &Value, seq: u64) {
        let old = std::mem::replace(&mut self.spaces.list, Value::Null);
        let merged = merge_lists(&old, list);
        // The keys of every plugin, where they were and where they are now.
        let mut changes = Vec::new();
        self.spaces.list = old;
        for plugin in self.storage.plugins() {
            let decls = self.storage.decls(&plugin);
            for (key, _) in self.storage.group_revs(&plugin) {
                changes.push((plugin.clone(), key.clone(), self.space_for(&plugin, &key, &decls), self.name_for(&plugin, &key, &decls)));
            }
        }
        self.spaces.list = merged;
        self.spaces.seq = Some(seq);
        self.spaces.due = true;
        for (plugin, key, was, old_name) in changes {
            let decls = self.storage.decls(&plugin);
            let to = self.space_for(&plugin, &key, &decls);
            if to == was {
                continue;
            }
            if let Some(old) = old_name {
                self.index.blocks.remove(&old);
            }
            if self.keys_in(to.as_deref()).is_some() {
                self.note(&plugin, std::slice::from_ref(&key));
            } else {
                self.spaces.outside_due = true;
                self.did("outside", &plugin, &key, "");
            }
        }
    }

    /// What this computer holds of spaces it is not in, by space: (plugin, key). A key moved to
    /// such a space, or what it had of one it was taken out of, no longer syncs here; the
    /// person says whether its copy stays (Settings › Sync).
    pub fn outside_data(&self) -> BTreeMap<String, Vec<(String, String)>> {
        let mut out: BTreeMap<String, Vec<(String, String)>> = BTreeMap::new();
        let not_in = |id: &String| !self.spaces.held.contains_key(id);
        if !self.spaces.list["spaces"].as_object().is_some_and(|m| m.keys().any(not_in)) {
            return out;
        }
        for plugin in self.storage.plugins() {
            let decls = self.storage.decls(&plugin);
            for (key, _) in self.storage.group_revs(&plugin) {
                // Deleted here (its revision stays): nothing to ask about.
                let held = |k: &str| self.storage.group_out(&plugin, k).is_some_and(|g| g["entries"].get(k).is_some());
                if let Some(id) = self.space_for(&plugin, &key, &decls).filter(not_in).filter(|_| held(&key)) {
                    out.entry(id).or_default().push((plugin.clone(), key));
                }
            }
        }
        out
    }

    /// Deletes this computer's copy of what it holds of space `id`, which it is not in. How many
    /// keys it deleted.
    pub fn drop_outside(&mut self, id: &str) -> usize {
        let keys = self.outside_data().remove(id).unwrap_or_default();
        self.spaces.outside_due = true;
        let mut done = 0;
        for (plugin, key) in keys {
            let decls = self.storage.decls(&plugin);
            if self.drop_key(&plugin, &key, &decls) {
                self.did("left", &plugin, &key, "");
                done += 1;
            }
        }
        done
    }

    /// `key` of `plugin` is named `name` now: its label took it to another space. Where it was,
    /// a block of the space it left says so (`moved`, with its collection) in place of its value,
    /// for the computers of that space; one not in the new space then asks its user whether to
    /// keep its copy (`outside_data`). Only for a state labelled by its pages.
    pub(super) fn leave_moved(&mut self, plugin: &str, key: &str, decls: &[Decl], name: &str) -> Result<(), Failure> {
        let decl = decl_for(key, decls);
        if !labelled(decl) {
            return Ok(());
        }
        let stale: Vec<(String, u64)> = self.index.blocks.iter().filter(|(n, e)| e.plugin == plugin && e.key == key && n.as_str() != name && e.rev.is_some()).map(|(n, e)| (n.clone(), e.seq)).collect();
        if stale.is_empty() {
            return Ok(());
        }
        self.carry_agreement(plugin, key, decls);
        let col = decl.and_then(|d| collection_in(&self.storage, plugin, d, key));
        let doc = json!({ "f": 1, "plugin": plugin, "key": key, "by": self.device, "name": self.name, "moved": { "col": col } });
        let spaces: Vec<Option<String>> = std::iter::once(None).chain(self.spaces.held.keys().cloned().map(Some)).collect();
        for (old, seq) in stale {
            // The space it was in: the one whose names make that name.
            let Some(space) = spaces.iter().find(|s| self.keys_in(s.as_deref()).is_some_and(|k| k.name(plugin, key) == old)).cloned() else {
                self.index.blocks.remove(&old);
                continue;
            };
            let Some(body) = self.seal_in(space.as_deref(), &old, &pack(&doc)) else { continue };
            match self.transport.put(&old, &body, Some(seq)) {
                Ok(new) => {
                    if let Some(e) = self.index.blocks.get_mut(&old) {
                        (e.seq, e.rev) = (new, None);
                    }
                    self.did("moved", plugin, key, "");
                }
                // Another computer wrote it since: taken at the next pull, and told again then.
                Err(PutError::Conflict(_)) => {}
                Err(PutError::Failed(f)) => return Err(f),
            }
        }
        Ok(())
    }

    /// A `moved` block (`leave_moved`): `key` of `plugin` is in collection `col` now, and so in
    /// another space. Its label here follows; in a space this computer is in, it meets the block
    /// there; in one it is not in, its copy waits for the user (`outside_data`).
    pub(super) fn take_moved(&mut self, name: &str, seq: u64, plugin: &str, key: &str, moved: &Value) {
        if self.index.blocks.get(name).is_some_and(|e| e.seq >= seq) {
            return;
        }
        let decls = self.storage.decls(plugin);
        if let Some(decl) = decl_for(key, &decls).filter(|d| labelled(Some(d))) {
            let col = moved.get("col").and_then(Value::as_str);
            if let Err(e) = self.storage.take_col(plugin, key, decl, col) {
                log::warn!("sync: {plugin} \"{key}\" moved to another collection, which was not noted here: {}", e.message);
            }
            self.carry_agreement(plugin, key, &decls);
        }
        self.index.blocks.insert(name.to_string(), Entry { plugin: plugin.to_string(), key: key.to_string(), seq, ..Entry::default() });
        match self.space_for(plugin, key, &decls) {
            Some(s) if !self.spaces.held.contains_key(&s) => {
                self.spaces.outside_due = true;
                self.did("outside", plugin, key, "");
            }
            _ => self.note(plugin, &[key.to_string()]),
        }
    }

    /// A block of `key` came from space `space` with label `col`, which this computer's label of
    /// it does not match: the later write's label is the key's, so where the block was sealed is
    /// where the key is now (`take`, before it asks whether this computer syncs the key there).
    pub(super) fn follow_label(&mut self, plugin: &str, key: &str, decls: &[Decl], space: Option<&str>, col: Option<&str>) {
        let Some(decl) = decl_for(key, decls).filter(|d| labelled(Some(d))) else { return };
        if collection_in(&self.storage, plugin, decl, key).as_deref() == col || self.keys_in(space).is_none() {
            return;
        }
        let _ = self.storage.take_col(plugin, key, decl, col);
        self.carry_agreement(plugin, key, decls);
    }

    /// What the computers last held alike of `key` (its `Entry`) goes from the name it had to the
    /// name its label gives it now, as one not written there yet (`seq` 0): what comes there is
    /// taken as the next of it, not as another computer's data met for the first time. The old
    /// name is let go of: no `moved` is left there by this computer.
    fn carry_agreement(&mut self, plugin: &str, key: &str, decls: &[Decl]) {
        let Some(now) = self.name_for(plugin, key, decls) else { return };
        let old: Vec<String> = self.index.blocks.iter().filter(|(n, e)| e.plugin == plugin && e.key == key && **n != now && e.rev.is_some()).map(|(n, _)| n.clone()).collect();
        for n in old {
            let Some(e) = self.index.blocks.get_mut(&n) else { continue };
            let carried = Entry { seq: 0, ..e.clone() };
            e.rev = None;
            self.index.blocks.entry(now.clone()).or_insert(carried);
        }
    }

    /// Deletes this computer's copy of `key` of `plugin` and tells the pages showing it. Not as a
    /// write of the state: that would note its items as deleted here, and when this computer
    /// comes into the space those notes would take them out on the others too.
    fn drop_key(&mut self, plugin: &str, key: &str, decls: &[Decl]) -> bool {
        if let Err(e) = self.storage.delete(plugin, key) {
            log::warn!("sync: {plugin} \"{key}\", now in a space this computer is not in, was not deleted: {}", e.message);
            return false;
        }
        if let (Some(decl), Some(told)) = (decl_for(key, decls), &self.told) {
            if let Ok(l) = self.storage.state_load(plugin, None, key, decl) {
                let written = crate::svc::storage::Written { rev: l.rev, epoch: l.epoch, value: l.value, v: l.v };
                told(plugin, decls, &[(key.to_string(), written)], &Value::Null);
            }
        }
        true
    }

    /// Leaves out of `data` (a data backup, by plugin, as backup.rs keeps it) what is in a space
    /// other than Everything: a snapshot sent to the sync place is sealed with Everything's key.
    pub fn everything_only(&self, data: &mut Map<String, Value>) {
        for (plugin, v) in data.iter_mut() {
            let decls = self.storage.decls(plugin);
            if let Some(entries) = v.get_mut("entries").and_then(Value::as_array_mut) {
                entries.retain(|e| e.get("key").and_then(Value::as_str).is_none_or(|k| self.space_for(plugin, k, &decls).is_none()));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn two_lists_merge_entry_by_entry_the_later_standing_and_generations_adding_up() {
        let a = json!({ "spaces": { "s1": { "name": "Home", "at": 5, "gens": [65537], "first": "f" } }, "plugins": { "p": { "space": "s1", "at": 5 } }, "collections": { "todo": { "Work": { "space": "s1", "at": 3 } } } });
        let b = json!({ "spaces": { "s1": { "name": "Personal", "at": 9, "gens": [131074] } }, "plugins": { "p": { "space": "", "at": 2 } }, "collections": { "todo": { "Work": { "space": "", "at": 7 } } } });
        let m = merge_lists(&a, &b);
        assert_eq!((m["spaces"]["s1"]["name"].as_str(), m["spaces"]["s1"]["gens"].clone(), m["spaces"]["s1"]["first"].as_str()), (Some("Personal"), json!([65537, 131074]), Some("f")));
        assert_eq!((m["plugins"]["p"]["space"].as_str(), m["collections"]["todo"]["Work"]["space"].as_str()), (Some("s1"), Some("")));
        assert_eq!(merge_lists(&m, &Value::Null), m);
    }
}
