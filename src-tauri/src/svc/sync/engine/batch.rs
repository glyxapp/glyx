//! Keys saved together go together (docs/sync.md §7.10): a note and the list that names it, say.
//! The blocks of one save carry the same mark, `batch: { id, of: { <name>: <revision> } }`, where
//! each revision is the writer's of that key in the save. A computer that takes one of them
//! first waits until every other is at the place at that revision or later, then takes those of
//! the same save in one go and tells the pages once. One overwritten since by a later write is
//! taken on its own; one that does not come within `BATCH_WAIT` is not waited for any longer.
//!
//! It asks nothing of the place: a folder that a sync program carries file by file, or a server,
//! hands the blocks out one by one either way.

use std::collections::HashSet;

use serde_json::{json, Map, Value};

use super::{unpack, vector_of, Engine, Round};
use crate::svc::storage::{Decl, Kind, Written};
use crate::svc::sync::transport::{Failure, Many};

/// How long a computer waits for the rest of a save's blocks (a sync program that has not
/// carried a file yet) before it takes what came without them.
const BATCH_WAIT: u64 = 120_000;

/// What a page is told of a key taken in one go with others: the plugin, its states, the key,
/// what was written, and the computer that wrote it.
pub(super) type Gathered = (String, Vec<Decl>, String, Written, Value);

/// What the pages of one plugin are told of one writer's keys taken in one go: the plugin, its
/// states, the writer, the keys and what was written of each.
type Told = (String, Vec<Decl>, Value, Vec<(String, Written)>);

/// The most writes a place takes in one call (the sync server's `MAX_WRITES`): a save of more
/// keys goes key by key.
const BATCH_MOST: usize = 64;
/// How many times a save is tried as one when the place refuses it, before its keys go each on
/// its own: a server that stumbles answers the next time, one that will not take the call
/// (too large) never does.
const REFUSED_MOST: u8 = 3;

/// What `push_together` kept for the next push because the place refused it: the keys (plugin,
/// key) of those saves, and why the first was refused.
pub(super) type HeldBack = (HashSet<(String, String)>, Option<Failure>);

impl Engine {
    /// The store saved `keys` of `plugin` in one save: sent together when two or more of them
    /// are synced (`push_together`), each marked as `note` marks.
    pub fn note_saved(&mut self, plugin: &str, keys: &[String]) {
        self.note(plugin, keys);
        if keys.len() > 1 {
            self.together.push((plugin.to_string(), keys.to_vec(), 0));
        }
    }

    /// Sends the keys saved together, each block with the save's mark. A key alone of its save
    /// to send, or not synced, is left to `push`. A save that did not go stays together for
    /// the next push (§7.10): the keys of one the place refused, which `push` then does not
    /// send one by one, and why the first of them was refused.
    pub(super) fn push_together(&mut self, now: u64, round: &mut Round) -> Result<HeldBack, Failure> {
        let mut saves = std::mem::take(&mut self.together).into_iter();
        let (mut waiting, mut held_back, mut refused) = (Vec::new(), HashSet::new(), None);
        while let Some((plugin, keys, refusals)) = saves.next() {
            match self.push_save(&plugin, keys.clone(), now, round) {
                Ok(()) => {}
                // Refused (a server that stumbled, a full place, no key of its space): the
                // other saves and the other keys go on, or this one would stand before every
                // later push. Refused `REFUSED_MOST` times, it is one the place will not take
                // whole (too large for one call): its keys go each on its own from this push on.
                Err(f @ (Failure::Refused(_) | Failure::Full(_))) => {
                    if refusals + 1 < REFUSED_MOST {
                        held_back.extend(keys.iter().map(|k| (plugin.clone(), k.clone())));
                        waiting.push((plugin, keys, refusals + 1));
                    }
                    refused.get_or_insert(f);
                }
                // The place did not answer (or this computer was removed): nothing more goes.
                Err(f) => {
                    waiting.push((plugin, keys, refusals));
                    waiting.extend(saves);
                    waiting.append(&mut self.together);
                    self.together = waiting;
                    return Err(f);
                }
            }
        }
        waiting.append(&mut self.together);
        self.together = waiting;
        Ok((held_back, refused))
    }

    /// `push_together` for one save: `keys` of `plugin`, saved together.
    fn push_save(&mut self, plugin: &str, keys: Vec<String>, now: u64, round: &mut Round) -> Result<(), Failure> {
        if self.off.contains(plugin) {
            return Ok(());
        }
        let decls = self.storage.decls(plugin);
        let mut members = Vec::new();
        for key in keys {
            let Some(decl) = self.synced(plugin, &key, &decls) else { continue };
            if self.thrifty && !self.rush && decl.kind != Kind::User {
                continue;
            }
            let Some(name) = self.name_for(plugin, &key, &decls) else { continue };
            let rev = self.storage.group_rev(plugin, &key);
            if self.index.blocks.get(&name).is_none_or(|e| e.rev != Some(rev)) {
                members.push((key, name, rev));
            }
        }
        // More than a place takes in one call: each on its own, as `push` marks them.
        if members.len() < 2 || members.len() > BATCH_MOST {
            return Ok(());
        }
        self.batches += 1;
        let of: Map<String, Value> = members.iter().map(|(_, name, rev)| (name.clone(), json!(rev))).collect();
        let tag = json!({ "id": format!("{}.{now}.{}", self.device, self.batches), "of": of });
        // In one call: a server keeps all of them or none; a block another computer wrote
        // first is taken in, and what is left goes again, twice at most.
        let mut left: Vec<String> = members.into_iter().map(|(key, ..)| key).collect();
        for _ in 0..3 {
            let mut out = Vec::new();
            for key in &left {
                out.extend(self.outgoing(plugin, key, &decls, now, round, Some(&tag))?);
            }
            left.clear();
            if out.is_empty() {
                break;
            }
            let writes: Vec<(String, Vec<u8>, Option<u64>)> = out.iter().map(|o| (o.name.clone(), o.body.clone(), o.expect)).collect();
            for (o, done) in out.into_iter().zip(self.transport.put_many(&writes)?) {
                match done {
                    Many::Done(seq) => self.sent(o, seq, round),
                    Many::Conflict(_) => {
                        self.met(&o.name, now, round)?;
                        left.push(o.key);
                    }
                    Many::NotWritten => left.push(o.key),
                }
            }
            if left.is_empty() {
                break;
            }
        }
        // Still not through: left for the next push, each on its own.
        for key in left {
            self.note(plugin, &[key]);
        }
        Ok(())
    }

    /// The other blocks of the save block `name` (written by `writer`) is one of, to be taken
    /// with it: those at the place at that save. None while one is not there yet at the save's
    /// revision or later, for `BATCH_WAIT` at most.
    pub(super) fn batch_members(&mut self, name: &str, writer: &str, tag: &Value, now: u64) -> Option<Vec<(String, u64, Vec<u8>)>> {
        let id = tag.get("id").and_then(Value::as_str).unwrap_or("").to_string();
        let mut out = Vec::new();
        let mut missing = false;
        for (other, rev) in tag.get("of").and_then(Value::as_object).into_iter().flatten() {
            if other == name {
                continue;
            }
            let rev = rev.as_u64().unwrap_or(0);
            let got = self.transport.get(other).ok().flatten();
            let doc = got.as_ref().and_then(|(body, _)| self.open_any(other, body).ok()).and_then(|plain| unpack(&plain));
            let Some((doc, (body, seq))) = doc.zip(got) else {
                missing = true;
                continue;
            };
            if vector_of(&doc).and_then(|v| v.get(writer).copied()).unwrap_or(0) < rev {
                missing = true;
            } else if doc.get("batch").and_then(|t| t.get("id")).and_then(Value::as_str) == Some(id.as_str()) {
                out.push((other.clone(), seq, body));
            } else {
                // At a later write of that key: it holds this save's, and is taken on its own,
                // from what was fetched here.
                self.fetched.insert(other.clone(), (body, seq));
            }
        }
        if missing {
            let since = *self.batch_wait.entry(id.clone()).or_insert(now);
            if now < since + BATCH_WAIT {
                return None;
            }
            log::warn!("sync: a change of several keys came only in part within {} s; what came is taken", BATCH_WAIT / 1000);
        }
        self.batch_wait.remove(&id);
        Some(out)
    }

    /// Takes block `name` and the other blocks of its save in one go; the pages are told once
    /// per plugin and writer.
    pub(super) fn take_batch(&mut self, first: (&str, u64, &[u8]), members: Vec<(String, u64, Vec<u8>)>, now: u64, round: &mut Round) {
        self.in_batch = true;
        self.gather = Some(Vec::new());
        self.take(first.0, first.1, first.2, None, now, round);
        for (name, seq, body) in members {
            if self.index.blocks.get(&name).is_none_or(|e| e.seq < seq) {
                self.take(&name, seq, &body, None, now, round);
            }
        }
        self.in_batch = false;
        let gathered = self.gather.take().unwrap_or_default();
        let Some(told) = &self.told else { return };
        let mut groups: Vec<Told> = Vec::new();
        for (plugin, decls, key, written, from) in gathered {
            match groups.iter_mut().find(|g| g.0 == plugin && g.2["id"] == from["id"]) {
                Some(g) => g.3.push((key, written)),
                None => groups.push((plugin, decls, from, vec![(key, written)])),
            }
        }
        for (plugin, decls, from, keys) in groups {
            told(&plugin, &decls, &keys, &from);
        }
    }
}
