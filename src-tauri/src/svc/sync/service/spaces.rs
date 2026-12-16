//! What Settings › Sync asks of spaces and collections (docs/sync.md §6.3, §6.7, §16.7;
//! engine/spaces.rs): the spaces and who is in each, a new one, a change of who is in one, and
//! which space a plugin or a collection is in.

use serde_json::{json, Value};

use std::collections::HashSet;

use super::{now_ms, say, Service};
use crate::svc::sync::engine::spaces::collection_in;
use crate::svc::sync::engine::Engine;
use crate::svc::sync::who::Who;

/// The X25519 public keys of the group's computers still in it, by id (who.rs `devices`): those a
/// member marked (who.rs `marked_of`), so a space's key never goes to a computer the server
/// lists on its own.
fn publics(m: &mut Who) -> Result<Vec<(String, [u8; 32], String)>, String> {
    let list = m.devices().map_err(|f| say(&f))?;
    let marked = m.marked_of(&list)?;
    Ok(list["devices"].as_array().into_iter().flatten().filter(|d| d["removed"].is_null()).filter(|d| marked.as_ref().is_none_or(|m| d["id"].as_str().is_some_and(|id| m.contains(id)))).filter_map(|d| {
        let key: [u8; 32] = crate::svc::sync::crypto::unb64(d["agree_pub"].as_str()?)?.try_into().ok()?;
        Some((d["id"].as_str()?.to_string(), key, d["name"].as_str().unwrap_or("").to_string()))
    }).collect())
}

/// How many spaces this computer is not in it holds data of, the user not having said to keep it.
pub(super) fn count_outside(e: &Engine, kept: &HashSet<String>) -> usize {
    e.outside_data().keys().filter(|id| !kept.contains(*id)).count()
}

impl Service {
    /// The spaces, who is in each and which this computer holds, and what goes where:
    /// `{ spaces: [{ id, name, members: [{ id, name }], held }], plugins: { plugin: space },
    /// collections: { plugin: { collection: space } } }` (a space "" is Everything).
    pub fn spaces(&self) -> Result<Value, String> {
        self.with_member(|m, e| {
            let names: std::collections::HashMap<String, String> = publics(m)?.into_iter().map(|(id, _, name)| (id, name)).collect();
            let list = e.spaces_view().map_err(|f| say(&f))?;
            let spaces: Vec<Value> = list.into_iter().map(|s| json!({
                "id": s.id, "name": s.name, "held": s.held,
                "members": s.members.iter().map(|d| json!({ "id": d, "name": names.get(d).cloned().unwrap_or_else(|| d.clone()) })).collect::<Vec<_>>(),
            })).collect();
            let pick = |v: &Value| v["space"].as_str().unwrap_or("").to_string();
            let plugins: serde_json::Map<String, Value> = e.spaces.list["plugins"].as_object().into_iter().flatten().map(|(p, v)| (p.clone(), json!(pick(v)))).collect();
            let collections: serde_json::Map<String, Value> = e.spaces.list["collections"].as_object().into_iter().flatten()
                .map(|(p, cols)| (p.clone(), json!(cols.as_object().into_iter().flatten().map(|(c, v)| (c.clone(), json!(pick(v)))).collect::<serde_json::Map<String, Value>>())))
                .collect();
            Ok(json!({ "spaces": spaces, "plugins": plugins, "collections": collections }))
        })
    }

    /// A new space, with this computer and `devices` in it. Its id.
    pub fn space_new(&self, name: &str, devices: &[String]) -> Result<String, String> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 40 {
            return Err("Give the space a name of 1 to 40 characters.".into());
        }
        let id = self.with_member(|m, e| {
            let me = m.device().to_string();
            let members: Vec<(String, [u8; 32])> = publics(m)?.into_iter().filter(|(id, _, _)| *id == me || devices.contains(id)).map(|(id, key, _)| (id, key)).collect();
            e.space_generation(None, name, &members, now_ms())
        })?;
        self.say_log("space", "", name, "");
        self.poke();
        Ok(id)
    }

    /// Who is in space `id`: this computer and `devices`. A new generation of its key, wrapped
    /// to them; one taken out reads nothing written after.
    pub fn space_members(&self, id: &str, devices: &[String]) -> Result<(), String> {
        self.with_member(|m, e| {
            let me = m.device().to_string();
            let name = e.spaces.list["spaces"][id]["name"].as_str().unwrap_or("").to_string();
            let members: Vec<(String, [u8; 32])> = publics(m)?.into_iter().filter(|(d, _, _)| *d == me || devices.contains(d)).map(|(d, key, _)| (d, key)).collect();
            e.space_generation(Some(id), &name, &members, now_ms()).map(|_| ())
        })?;
        self.poke();
        Ok(())
    }

    /// Renames space `id`, or with `gone` stops using it (what is in it goes back to
    /// Everything first).
    pub fn space_rename(&self, id: &str, name: &str, gone: bool) -> Result<(), String> {
        self.with_member(|_, e| {
            if gone {
                let list = e.spaces.list.clone();
                for (plugin, v) in list["plugins"].as_object().into_iter().flatten() {
                    if v["space"].as_str() == Some(id) {
                        e.assign(plugin, None, None, now_ms())?;
                    }
                }
                for (plugin, cols) in list["collections"].as_object().into_iter().flatten() {
                    for (col, v) in cols.as_object().into_iter().flatten() {
                        if v["space"].as_str() == Some(id) {
                            e.assign(plugin, Some(col), None, now_ms())?;
                        }
                    }
                }
            }
            e.space_rename(id, name, gone, now_ms())
        })?;
        self.poke();
        Ok(())
    }

    /// Puts `plugin`, or its collection `col`, in space `space` ("" or None: Everything), and
    /// moves what is in it there. How many keys moved.
    pub fn assign(&self, plugin: &str, col: Option<&str>, space: Option<&str>) -> Result<usize, String> {
        let space = space.filter(|s| !s.is_empty());
        let moved = self.with_member(|_, e| e.assign(plugin, col, space, now_ms()))?;
        self.say_log("moved", plugin, col.unwrap_or(""), "");
        self.poke();
        Ok(moved)
    }

    /// What this computer holds of spaces it is not in (it was taken out, or the data was moved
    /// to one): `[{ id, name, keys, plugins, kept }]`. It no longer syncs; the user says whether
    /// it stays here (`outside_drop`, `outside_keep`).
    pub fn outside(&self) -> Result<Value, String> {
        let kept = self.inner.lock().unwrap().kept_outside.clone();
        self.with_member(|_, e| {
            let list: Vec<Value> = e.outside_data().into_iter().map(|(id, keys)| {
                let mut plugins: Vec<&str> = keys.iter().map(|(p, _)| p.as_str()).collect();
                plugins.dedup();
                let name = e.spaces.list["spaces"][&id]["name"].as_str().unwrap_or("a space");
                json!({ "id": id, "name": name, "keys": keys.len(), "plugins": plugins, "kept": kept.contains(&id) })
            }).collect();
            Ok(Value::Array(list))
        })
    }

    /// Deletes this computer's copy of what it holds of space `id`, which it is not in. How many
    /// keys it deleted.
    pub fn outside_drop(&self, id: &str) -> Result<usize, String> {
        let done = self.with_member(|_, e| Ok(e.drop_outside(id)))?;
        self.say_log("deleted here", "", &format!("{done} keys"), "");
        self.outside_said(id, false);
        Ok(done)
    }

    /// Keeps this computer's copy of what it holds of space `id`: no longer asked about.
    pub fn outside_keep(&self, id: &str) {
        self.outside_said(id, true);
    }

    fn outside_said(&self, id: &str, keep: bool) {
        let mut inner = self.inner.lock().unwrap();
        if keep { inner.kept_outside.insert(id.to_string()) } else { inner.kept_outside.remove(id) };
        let n = inner.engine.as_ref().map_or(0, |e| count_outside(e, &inner.kept_outside));
        self.save(&mut inner);
        drop(inner);
        self.status.lock().unwrap().outside = n;
        self.tell_status();
    }

    /// The collections of `plugin` this computer has keys of (`"collection": "key"`), each with
    /// whether this computer syncs it.
    pub fn collections(&self, plugin: &str) -> Vec<Value> {
        let off = self.inner.lock().unwrap().off_cols.clone();
        let decls = self.storage.decls(plugin);
        let mut cols: Vec<String> = self.storage.group_revs(plugin).into_iter().filter_map(|(k, _)| decls.iter().find(|d| d.matches(&k)).and_then(|d| collection_in(&self.storage, plugin, d, &k))).collect();
        cols.sort();
        cols.dedup();
        cols.into_iter().map(|c| json!({ "collection": c, "synced": !off.contains(&(plugin.to_string(), c.clone())) })).collect()
    }

    /// Whether this computer syncs collection `col` of `plugin`. Turned on again, what it holds
    /// meets the others' as two computers that both have data do.
    pub fn collection_set(&self, plugin: &str, col: &str, on: bool) {
        let mut inner = self.inner.lock().unwrap();
        let pair = (plugin.to_string(), col.to_string());
        if on { inner.off_cols.remove(&pair) } else { inner.off_cols.insert(pair) };
        let off = inner.off_cols.clone();
        if let Some(e) = inner.engine.as_mut() {
            e.off_cols = off;
            if on {
                e.index.cursor = 0;
                e.note(plugin, &[]);
            }
        }
        self.save(&mut inner);
        drop(inner);
        self.poke();
    }
}
