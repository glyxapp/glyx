//! Each computer's own copy of a key (`"sync": "device"`, docs/sync.md §6.1): sent under a
//! name only that computer writes, taken in beside this computer's value; and letting go of a
//! computer's copies, or taking them over (§5.7).

use std::collections::BTreeMap;

use serde_json::{json, Value};

use super::{copy_key, pack, Engine, Entry, Round};
use crate::svc::storage::{Decl, Kind, Scope, StateKey, Take};
use crate::svc::sync::transport::{Failure, PutError};

impl Engine {
    /// Erases on this computer what it synced (removed with an order to erase, docs/sync.md
    /// §5.3): every key of a state it shares or keeps its own copy of for the others, of every
    /// plugin it did not keep off, and the other computers' copies it kept. How many keys.
    pub fn erase_synced(&self) -> usize {
        let mut gone = 0;
        for plugin in self.storage.plugins() {
            if self.off.contains(&plugin) {
                continue;
            }
            let decls = self.storage.decls(&plugin);
            for (key, _) in self.storage.group_revs(&plugin) {
                let synced = self.synced(&plugin, &key, &decls).is_some() || self.apart(&plugin, &key, &decls).is_some();
                if synced && self.storage.delete(&plugin, &key).is_ok() {
                    gone += 1;
                }
            }
            for (key, by) in self.storage.copies_all(&plugin) {
                let Some(decl) = decls.iter().find(|d| d.scope == Scope::Plugin && d.matches(&key)).cloned() else { continue };
                for device in by.keys() {
                    let _ = self.storage.copy_in(&plugin, &key, &decl, device, None);
                }
            }
        }
        gone
    }

    /// The other computers whose copies this one keeps (`"sync": "device"`): per computer, its
    /// name and how many keys of which plugins.
    pub fn copies(&self) -> BTreeMap<String, (String, BTreeMap<String, usize>)> {
        let mut out: BTreeMap<String, (String, BTreeMap<String, usize>)> = BTreeMap::new();
        for plugin in self.storage.plugins() {
            for (_, by) in self.storage.copies_all(&plugin) {
                for (device, copy) in by {
                    let entry = out.entry(device).or_default();
                    if let Some(name) = copy.get("name").and_then(Value::as_str).filter(|n| !n.is_empty()) {
                        entry.0 = name.to_string();
                    }
                    *entry.1.entry(plugin.clone()).or_default() += 1;
                }
            }
        }
        out
    }

    /// Lets go of computer `device`'s copies, here and (by a block written in the place of each
    /// of its own) on every computer: for one that is gone for good. With `adopt`, this computer
    /// takes them over first (docs/sync.md §5.7: it is that computer, installed anew): each is
    /// added to this computer's own as an import adds, so nothing of either is lost, and from
    /// then on this computer's copy carries both. How many keys it let go of.
    pub fn forget(&mut self, device: &str, adopt: bool, now: u64) -> Result<usize, Failure> {
        if device == self.device {
            return Ok(0);
        }
        let mut done = 0;
        for plugin in self.storage.plugins() {
            let decls = self.storage.decls(&plugin);
            for (key, by) in self.storage.copies_all(&plugin) {
                let Some(copy) = by.get(device) else { continue };
                let Some(decl) = decls.iter().find(|d| d.scope == Scope::Plugin && d.kind != Kind::Cache && d.matches(&key)).cloned() else { continue };
                if adopt && copy.get("value").is_some_and(|v| !v.is_null()) {
                    let group = json!({ "entries": { &key: copy["value"] }, "rev": 0, "v": copy.get("v"), "t": copy.get("at") });
                    match self.storage.group_in(StateKey { plugin: &plugin, lab: None, key: &key }, &decl, &group, (Take::Import, None), false, now) {
                        Ok(taken) => {
                            if let (Some(told), Some(written)) = (&self.told, taken.written) {
                                told(&plugin, &decls, &[(key.clone(), written)], &Value::Null);
                            }
                            self.note(&plugin, std::slice::from_ref(&key));
                        }
                        Err(e) => {
                            // Not taken over: its copy stays where it is, for another try.
                            log::warn!("sync: {plugin} \"{key}\" of {device} was not taken over: {}", e.message);
                            continue;
                        }
                    }
                }
                // Its block in the place: written over with one that holds nothing and says
                // who moved it, which the others take as its end.
                let own = copy_key(device, &key);
                let name = self.keys.name(&plugin, &own);
                let doc = json!({ "f": 1, "plugin": plugin, "key": own, "by": self.device, "name": self.name, "copy": null, "moved": self.device });
                let Some(body) = self.keys.seal(&name, &pack(&doc)) else { return Err(Failure::Refused("this computer has no key of the space".into())) };
                let mut expect = self.index.blocks.get(&name).map(|e| e.seq);
                for _ in 0..3 {
                    match self.transport.put(&name, &body, expect) {
                        Ok(seq) => {
                            self.index.blocks.insert(name.clone(), Entry { plugin: plugin.clone(), key: own.clone(), seq, ..Entry::default() });
                            break;
                        }
                        Err(PutError::Conflict(seq)) => expect = (seq > 0).then_some(seq),
                        Err(PutError::Failed(f)) => return Err(f),
                    }
                }
                if self.storage.copy_in(&plugin, &key, &decl, device, None).unwrap_or(false) {
                    done += 1;
                    if let Some(told) = &self.told_copy {
                        told(&plugin, &decl, &key, &json!({ "id": device, "name": copy.get("name") }));
                    }
                }
            }
        }
        if done > 0 {
            self.did(if adopt { "adopted" } else { "forgotten" }, "", "", device);
        }
        Ok(done)
    }

    /// Sends this computer's own copy of a key each computer keeps its own of, under a name no
    /// other computer writes: there is nothing to merge, and nothing of another's to lose.
    pub(super) fn push_copy(&mut self, plugin: &str, key: &str, decls: &[Decl], round: &mut Round) -> Result<(), Failure> {
        let own = copy_key(&self.device, key);
        let name = self.keys.name(plugin, &own);
        for _ in 0..3 {
            let Some(group) = self.storage.group_out(plugin, key) else { return Ok(()) };
            let rev = group.get("rev").and_then(Value::as_u64).unwrap_or(0);
            let known = self.index.blocks.get(&name);
            if known.is_some_and(|e| e.rev == Some(rev)) {
                return Ok(());
            }
            let decl = decls.iter().find(|d| d.scope == Scope::Plugin && d.matches(key)).map(|d| json!({ &d.name: d.raw })).unwrap_or(Value::Null);
            let copy = json!({ "value": group["entries"].get(key), "at": group.get("t"), "v": group.get("v") });
            let doc = json!({ "f": 1, "plugin": plugin, "key": own, "by": self.device, "name": self.name, "copy": copy, "decl": decl });
            let Some(body) = self.keys.seal(&name, &pack(&doc)) else { return Err(Failure::Refused("this computer has no key of the space".into())) };
            let entry = |seq, rev| Entry { plugin: plugin.to_string(), key: own.clone(), seq, rev, ..Entry::default() };
            match self.transport.put(&name, &body, known.map(|e| e.seq)) {
                Ok(seq) => {
                    self.index.blocks.insert(name, entry(seq, Some(rev)));
                    round.pushed += 1;
                    self.did("sent", plugin, key, "");
                    return Ok(());
                }
                // This computer's own block from before its index was lost: written over.
                Err(PutError::Conflict(seq)) => {
                    self.index.blocks.insert(name.clone(), entry(seq, None));
                }
                Err(PutError::Failed(f)) => return Err(f),
            }
        }
        self.note(plugin, &[key.to_string()]);
        Ok(())
    }

    /// Another computer's copy of a key each keeps its own of (`of` is that computer): put
    /// beside this computer's value, for its pages to read.
    pub(super) fn take_copy(&mut self, name: &str, seq: u64, doc: &Value, (plugin, of, key): (&str, &str, &str), round: &mut Round) {
        if self.index.blocks.get(name).is_some_and(|e| e.seq >= seq) {
            return;
        }
        let seen = Entry { plugin: plugin.to_string(), key: copy_key(of, key), seq, ..Entry::default() };
        if of == self.device {
            // This computer's own, from before its index was lost: what is here now goes over it.
            self.index.blocks.insert(name.to_string(), seen);
            self.note(plugin, &[key.to_string()]);
            return;
        }
        // A computer writes its own copy and no other's, but for one thing: a computer that
        // took another's over, or let go of one that is gone for good, writes its end (`forget`).
        let by = doc.get("by").and_then(Value::as_str).unwrap_or("");
        let ended = doc.get("moved").and_then(Value::as_str) == Some(by) && doc.get("copy").is_none_or(Value::is_null);
        if by != of && !ended {
            round.rejected.push(name.to_string());
            return;
        }
        let mut decls = self.storage.decls(plugin);
        if !decls.iter().any(|d| d.scope == Scope::Plugin && d.matches(key)) {
            decls = crate::plugins::decls_from_raw(plugin, doc.get("decl").unwrap_or(&Value::Null));
        }
        let Some(decl) = self.apart(plugin, key, &decls) else {
            // Not one this computer syncs, or not kept apart here: seen, and left.
            self.index.blocks.insert(name.to_string(), seen);
            return;
        };
        let from = json!({ "id": of, "name": doc.get("name").and_then(Value::as_str).unwrap_or("") });
        let copy = doc.get("copy").filter(|c| c.get("value").is_some_and(|v| !v.is_null()));
        let copy = copy.map(|c| json!({ "name": from["name"], "at": c.get("at"), "v": c.get("v"), "value": c.get("value") }));
        match self.storage.copy_in(plugin, key, &decl, of, copy) {
            Ok(changed) => {
                self.index.blocks.insert(name.to_string(), seen);
                if changed {
                    round.pulled += 1;
                    self.did("received", plugin, key, from["name"].as_str().filter(|n| !n.is_empty()).unwrap_or(of));
                    if let Some(told) = &self.told_copy {
                        told(plugin, &decl, key, &from);
                    }
                }
            }
            Err(e) => {
                log::warn!("sync: {plugin} \"{key}\" of another computer was not taken: {}", e.message);
                round.failed.push((name.to_string(), seq));
            }
        }
    }

}
