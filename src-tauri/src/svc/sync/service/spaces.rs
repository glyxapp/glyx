//! What Settings › Sync asks of spaces and collections (docs/sync.md §6.3, §6.7, §16.7;
//! engine/spaces.rs): the spaces and who is in each, a new one, a change of who is in one, and
//! which space a plugin or a collection is in.

use serde_json::{json, Value};

use std::collections::{BTreeSet, HashSet};

use super::{keys_to, now_ms, say, Inner, Service};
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

/// Which computers a plugin's data, or one collection of it, is on (`Service::spread`).
#[derive(Debug, Clone, serde::Deserialize)]
pub struct Spread {
    pub plugin: String,
    #[serde(default)]
    pub collection: Option<String>,
    /// Beside this computer, which always has it; None: every computer of the group, and those
    /// that come in later (Everything).
    #[serde(default)]
    pub devices: Option<Vec<String>>,
}

/// The longest name of a space (`Service::space_new`).
const NAME: usize = 40;

/// The name of a space made for a set of computers: theirs, as much of it as a name takes.
fn name_of(names: &[&str]) -> String {
    let all = names.join(", ");
    if all.chars().count() <= NAME { all } else { all.chars().take(NAME - 1).chain(['…']).collect() }
}

/// Puts each of `items` in the space of exactly the computers it names: Everything, one the
/// group has already, or a new one. A space is never given other members for it, as other data
/// may be in it; one that still lists a computer since removed is not taken either, as that
/// computer has its key. How many keys moved.
pub(super) fn spread(m: &mut Who, e: &mut Engine, items: &[Spread]) -> Result<usize, String> {
    let me = m.device().to_string();
    let group = publics(m)?;
    let mut spaces: Vec<(String, BTreeSet<String>)> = e.spaces_view().map_err(|f| say(&f))?.into_iter().filter(|s| s.held).map(|s| (s.id, s.members.into_iter().collect())).collect();
    let mut moved = 0;
    for item in items {
        let space = match &item.devices {
            None => None,
            Some(ids) => {
                let want: BTreeSet<String> = ids.iter().cloned().chain([me.clone()]).collect();
                let members: Vec<&(String, [u8; 32], String)> = group.iter().filter(|(id, _, _)| want.contains(id)).collect();
                if members.len() != want.len() {
                    return Err("One of those computers is no longer in the group; look at the list again.".into());
                }
                Some(match spaces.iter().find(|(_, who)| *who == want) {
                    Some((id, _)) => id.clone(),
                    None => {
                        // This computer's name first.
                        let mut names: Vec<&str> = members.iter().filter(|(id, _, _)| *id == me).map(|(_, _, n)| n.as_str()).collect();
                        names.extend(members.iter().filter(|(id, _, _)| *id != me).map(|(_, _, n)| n.as_str()));
                        let keys: Vec<(String, [u8; 32])> = members.iter().map(|(id, key, _)| (id.clone(), *key)).collect();
                        let id = e.space_generation(None, &name_of(&names), &keys, now_ms())?;
                        spaces.push((id.clone(), want));
                        id
                    }
                })
            }
        };
        moved += e.assign(&item.plugin, item.collection.as_deref(), space.as_deref(), now_ms())?;
    }
    Ok(moved)
}

/// Moves on the key of every space this computer is in whose newest generation still goes to a
/// computer the group removed: a new one, wrapped to the others (`space_generation` seals the
/// space again with it). The group's own key moving on is not enough, as a space's blocks are
/// sealed with the space's: a removed computer that still reaches the folder would go on
/// reading what is written there. Only a computer in the space can do it, so each does for its
/// own: the one that removes at once (`device_remove`), the others when they look at the group
/// again. False when a member's record has not come yet (a folder a cloud service carries):
/// left out, it would lose the space, so it is looked at again.
fn shed(m: &mut Who, e: &mut Engine) -> Result<bool, String> {
    if e.spaces.loaded && e.spaces.held.is_empty() {
        return Ok(true);
    }
    let list = m.devices().map_err(|f| say(&f))?;
    let ids = |removed: bool| -> HashSet<String> {
        list["devices"].as_array().into_iter().flatten().filter(|d| d["removed"].is_null() != removed).filter_map(|d| d["id"].as_str().map(String::from)).collect()
    };
    let (gone, live) = (ids(true), ids(false));
    if gone.is_empty() {
        return Ok(true);
    }
    let group = publics(m)?;
    // The keyring was read with the list: what is written next goes under the newest key.
    keys_to(e, m);
    let mut all = true;
    for s in e.spaces_view().map_err(|f| say(&f))?.into_iter().filter(|s| s.held) {
        if !s.members.iter().any(|d| gone.contains(d)) {
            continue;
        }
        if s.members.iter().any(|d| !gone.contains(d) && !live.contains(d)) {
            all = false;
            continue;
        }
        let members: Vec<(String, [u8; 32])> = group.iter().filter(|(d, _, _)| s.members.contains(d)).map(|(d, key, _)| (d.clone(), *key)).collect();
        e.space_generation(Some(&s.id), &s.name, &members, now_ms())?;
    }
    Ok(all)
}

/// How many spaces this computer is not in it holds data of, the user not having said to keep it.
pub(super) fn count_outside(e: &Engine, kept: &HashSet<String>) -> usize {
    e.outside_data().keys().filter(|id| !kept.contains(*id)).count()
}

impl Service {
    /// The spaces' keys, moved on after a removal (`shed`); what could not be done is tried
    /// again at the next round.
    pub(super) fn shed(&self, inner: &mut Inner) {
        let Inner { member: Some(member), engine: Some(engine), .. } = inner else { return };
        let done = shed(member, engine);
        let _ = self.vault.set(&member.to_json().1.to_string());
        for e in engine.take_events() {
            self.say_log(e.what, &e.plugin, &e.key, &e.by);
        }
        inner.shed_due = !matches!(done, Ok(true));
        if let Err(why) = done {
            log::warn!("sync: the key of a space could not be moved on after a removal, and is tried again: {why}");
        }
    }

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
        if name.is_empty() || name.chars().count() > NAME {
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

    /// Which computers have what: each of `items` goes to the space of the computers it names
    /// (`spread`). What could not be moved is said; what was before it stays moved.
    pub fn spread(&self, items: &[Spread]) -> Result<usize, String> {
        let moved = self.with_member(|m, e| spread(m, e, items));
        for i in items.iter().filter(|_| moved.is_ok()) {
            self.say_log("moved", &i.plugin, i.collection.as_deref().unwrap_or(""), "");
        }
        self.poke();
        moved
    }

    /// Starts a group by `start` with `here` (a plugin, and one of its collections or all of it)
    /// kept on this computer from the first round on, so none of it is sent for every computer
    /// (`keep` puts it in its space before a round may run).
    pub fn start_keeping(&self, here: Vec<(String, Option<String>)>, start: impl FnOnce(&Self) -> Result<String, String>) -> Result<String, String> {
        self.inner.lock().unwrap().here_only = here;
        let out = start(self);
        self.inner.lock().unwrap().here_only.clear();
        out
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
