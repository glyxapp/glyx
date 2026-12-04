//! What the place keeps of a key's earlier writes (docs/sync.md §7.5), and the look at what a
//! first round would do before anything is merged (§7.6, *Check*).

use std::collections::{BTreeMap, HashSet};
use std::time::Duration;

use serde_json::{json, Value};

use super::parts::{is_part, Whole};
use super::{decl_for, unpack, Engine};
use crate::svc::storage::{Storage, StateKey, Take};
use crate::svc::sync::transport::{Failure, Version};

impl Engine {
    /// What this computer's first round would do, before anything is merged (docs/sync.md
    /// §7.6): per plugin, the keys the others hold that this one lacks (`add`), those both hold
    /// with different values (`both`: merged, nothing taken out) and those only this one holds
    /// (`send`). It reads every block of the place and changes nothing.
    pub fn preview(&mut self) -> Result<Vec<Value>, Failure> {
        let (changes, _) = self.transport.changes(0, Duration::ZERO)?;
        let mut by: BTreeMap<String, [usize; 4]> = BTreeMap::new();
        let mut there: HashSet<(String, String)> = HashSet::new();
        let value_here = |s: &Storage, plugin: &str, key: &str| s.group_out(plugin, key).and_then(|g| g.get("entries").and_then(|e| e.get(key)).cloned());
        for c in changes {
            if is_part(&c.name) {
                continue;
            }
            let Some((body, _)) = self.transport.get(&c.name)? else { continue };
            let Ok(plain) = self.open_any(&c.name, &body) else { continue };
            let Whole::Doc(doc) = self.whole(unpack(&plain).unwrap_or(Value::Null), 0) else { continue };
            let text = |k: &str| doc.get(k).and_then(Value::as_str).unwrap_or("");
            let (plugin, key) = (text("plugin"), text("key"));
            let theirs = doc.get("group").and_then(|g| g.get("entries")).and_then(|e| e.get(key)).filter(|v| !v.is_null());
            let Some(theirs) = theirs else { continue };
            let named = self.keys_in(Self::block_space(&body).as_deref()).map(|k| k.name(plugin, key));
            if !crate::plugins::valid_id(plugin) || named.as_deref() != Some(c.name.as_str()) {
                continue;
            }
            let mut decls = self.storage.decls(plugin);
            if decl_for(key, &decls).is_none() {
                decls = crate::plugins::decls_from_raw(plugin, doc.get("decl").unwrap_or(&Value::Null));
            }
            if self.synced(plugin, key, &decls).is_none() {
                continue;
            }
            there.insert((plugin.to_string(), key.to_string()));
            match value_here(&self.storage, plugin, key) {
                None => by.entry(plugin.to_string()).or_default()[0] += 1,
                Some(mine) if mine != *theirs => by.entry(plugin.to_string()).or_default()[1] += 1,
                Some(_) => by.entry(plugin.to_string()).or_default()[3] += 1,
            }
        }
        for plugin in self.storage.plugins() {
            let decls = self.storage.decls(&plugin);
            if self.off.contains(&plugin) || !self.shares(&decls, false) {
                continue;
            }
            for (key, _) in self.storage.group_revs(&plugin) {
                if self.synced(&plugin, &key, &decls).is_some() && !there.contains(&(plugin.clone(), key.clone())) && value_here(&self.storage, &plugin, &key).is_some() {
                    by.entry(plugin.clone()).or_default()[2] += 1;
                }
            }
        }
        Ok(by.into_iter().map(|(plugin, [add, both, send, same])| json!({ "plugin": plugin, "add": add, "both": both, "send": send, "same": same })).collect())
    }

    /// The earlier writes the place keeps of `key`, the latest first, with the write it is at
    /// now left out.
    pub fn versions(&self, plugin: &str, key: &str) -> Result<Vec<Version>, Failure> {
        let decls = self.storage.decls(plugin);
        let Some(name) = self.name_for(plugin, key, &decls) else { return Ok(Vec::new()) };
        let mut all = self.transport.versions(&name)?;
        all.reverse();
        Ok(all)
    }

    /// The group of `key` as it was at write `seq`, opened: what `restore` puts back.
    fn version_of(&mut self, plugin: &str, key: &str, seq: u64) -> Result<Value, String> {
        let decls = self.storage.decls(plugin);
        let name = self.name_for(plugin, key, &decls).ok_or("This computer is not in the space that holds it.")?;
        let body = self.transport.version(&name, seq).map_err(|f| format!("{f:?}"))?.ok_or("The server no longer keeps that version.")?;
        let plain = self.open_any(&name, &body).map_err(|_| "That version does not open with this computer's keys.".to_string())?;
        let Whole::Doc(doc) = self.whole(unpack(&plain).unwrap_or(Value::Null), 0) else { return Err("A part of that version is no longer kept.".into()) };
        if doc.get("plugin").and_then(Value::as_str) != Some(plugin) || doc.get("key").and_then(Value::as_str) != Some(key) {
            return Err("That version belongs to another entry.".into());
        }
        Ok(doc.get("group").cloned().unwrap_or(Value::Null))
    }

    /// The value `key` had at write `seq` (null: it was deleted then).
    pub fn version_value(&mut self, plugin: &str, key: &str, seq: u64) -> Result<Value, String> {
        Ok(self.version_of(plugin, key, seq)?.get("entries").and_then(|e| e.get(key)).cloned().unwrap_or(Value::Null))
    }

    /// Brings back what `key` held at write `seq` (docs/sync.md §7.5). A set, a map, a list or a
    /// table gets its items back as an import adds them: nothing that is here now is taken
    /// out. A plain value takes the old one's place, and the one that stood is kept among the
    /// values that lost, to be put back. Either way it is a change of this computer's, which
    /// goes to the others. False when there was nothing to bring back.
    pub fn restore(&mut self, plugin: &str, key: &str, seq: u64, now: u64) -> Result<bool, String> {
        let group = self.version_of(plugin, key, seq)?;
        let decls = self.storage.decls(plugin);
        let decl = self.synced(plugin, key, &decls).ok_or("This computer does not sync that.")?;
        let Some(old) = group.get("entries").and_then(|e| e.get(key)).filter(|v| !v.is_null()).cloned() else { return Ok(false) };
        let written = if decl.shape.has_items() {
            self.storage.group_in(StateKey { plugin, lab: None, key }, &decl, &group, (Take::Import, None), false, now).map_err(|e| e.message)?.written
        } else {
            self.storage.lost_put(plugin, key, Some(json!({ "value": old, "t": now, "at": now, "mine": false })), None);
            self.storage.lost_restore(plugin, key, &decl, now).map_err(|e| e.message)?
        };
        let Some(written) = written else { return Ok(false) };
        self.note(plugin, &[key.to_string()]);
        self.did("restored", plugin, key, "");
        if let Some(told) = &self.told {
            told(plugin, &decls, &[(key.to_string(), written)], &Value::Null);
        }
        Ok(true)
    }

}
