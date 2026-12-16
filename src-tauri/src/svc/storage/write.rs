//! Applying a write to a state in a plugin's store: revisions and item times, JSON merge
//! patches, list operations, pruning by age and count, and the quota.

use super::*;

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

pub(super) fn at_key(key: &str) -> String {
    format!("@at/{key}")
}

/// A state that reads an old key the plugin lists as `obsolete` (`state.legacy`, noted in
/// `@meta.legacy`) now has a value of its own: `@meta.migrated[<name>]` gets the widget's id, or
/// "*" for a state every widget shares, so the daily sweep may let the old key go (§4.7).
pub(super) fn note_migrated(meta: &mut Map<String, Value>, key: &str, name: &str) {
    if !meta.get("legacy").and_then(Value::as_object).is_some_and(|l| l.values().any(|n| n.as_str() == Some(name))) {
        return;
    }
    let who = key.strip_prefix("@w/").and_then(|r| r.split_once('/')).map_or("*", |(id, _)| id);
    let all = meta.entry("migrated").or_insert(Value::Null);
    if !all.is_object() {
        *all = json!({});
    }
    let list = all.as_object_mut().unwrap().entry(name).or_insert(Value::Null);
    if !list.is_array() {
        *list = json!([]);
    }
    let list = list.as_array_mut().unwrap();
    if !list.iter().any(|x| x.as_str() == Some(who)) {
        list.push(json!(who));
    }
}

/// Where an imported value of `key` at another data version waits for its page (§9.4).
pub(super) fn held_key(key: &str) -> String {
    format!("@import/{key}")
}

/// What waits in a holding key: one { v, value, at, take } per data version, oldest first. One
/// is kept as the object itself, several as a list of them.
pub(crate) fn held_entries(h: Option<&Value>) -> Vec<Value> {
    match h {
        Some(Value::Array(a)) => a.iter().filter(|e| e.is_object()).cloned().collect(),
        Some(e @ Value::Object(_)) => vec![e.clone()],
        _ => Vec::new(),
    }
}

/// Writes back what waits in the holding key of `key`; none removes it.
pub(super) fn put_held(m: &mut Map<String, Value>, key: &str, mut entries: Vec<Value>) {
    entries.sort_by_key(|e| e["v"].as_u64().unwrap_or(1));
    match entries.len() {
        0 => m.shift_remove(&held_key(key)),
        1 => m.insert(held_key(key), entries.pop().unwrap()),
        _ => m.insert(held_key(key), Value::Array(entries)),
    };
}

/// What `edit` does with a change that would leave the store past its quota and larger than it
/// was: refuse it (a write), keep it all the same (a delete, which only makes the store smaller),
/// or return without keeping it (the item times a read stamps: a read never fills the store).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Quota {
    Refuse,
    Ignore,
    Unsaved,
}

/// The encoded size of an entry, 0 when there is none.
pub(super) fn bytes(v: Option<&Value>) -> usize {
    v.map_or(0, crate::files::json_len)
}

/// Puts back the entries `edit` saved, after a write that failed.
pub(super) fn restore(m: &mut Map<String, Value>, keys: &[String], saved: &[Option<Value>]) {
    for (k, v) in keys.iter().zip(saved) {
        match v {
            Some(v) => m.insert(k.clone(), v.clone()),
            None => m.shift_remove(k),
        };
    }
}

/// A new name for the store's contents: a page that sees another epoch takes the host's value
/// whatever its revision, since revisions start over in a store that was cleared.
pub(super) fn new_epoch() -> String {
    static N: AtomicU64 = AtomicU64::new(0);
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos() as u64);
    let mut x = nanos ^ N.fetch_add(1, Ordering::Relaxed).wrapping_mul(0x9E37_79B9_7F4A_7C15);
    let mut out = String::new();
    for _ in 0..8 {
        out.push(char::from_digit((x % 36) as u32, 36).unwrap_or('0'));
        x /= 36;
    }
    out
}

/// `@meta`, made when the store has none (or a damaged one).
pub(super) fn meta(m: &mut Map<String, Value>) -> &mut Map<String, Value> {
    let entry = m.entry(META).or_insert(Value::Null);
    if !entry.is_object() {
        *entry = json!({ "format": FORMAT, "epoch": new_epoch() });
    }
    let o = entry.as_object_mut().unwrap();
    if !o.get("epoch").is_some_and(Value::is_string) {
        o.insert("epoch".into(), Value::String(new_epoch()));
    }
    for k in ["v", "rev", "decl"] {
        if !o.get(k).is_some_and(Value::is_object) {
            o.insert(k.into(), json!({}));
        }
    }
    o
}

/// The key's data version (1 when none is kept), revision (0 before the first write) and the
/// store's epoch.
pub(super) fn revision(m: &mut Map<String, Value>, key: &str) -> (u32, u64, String) {
    let meta = meta(m);
    let v = meta["v"].get(key).and_then(Value::as_u64).unwrap_or(1) as u32;
    let rev = meta["rev"].get(key).and_then(Value::as_u64).unwrap_or(0);
    (v, rev, meta["epoch"].as_str().unwrap_or("").to_string())
}

/// The id of one item: a set element, a list item's `id`. A text is its own id and a number gets
/// "#" (a text starting with "#" one more), so the text "1" and the number 1 are two elements,
/// as they are to the SDK.
pub(super) fn item_id(shape: Shape, item: &Value) -> Option<String> {
    match (shape, item) {
        (Shape::Set, Value::String(s)) if s.starts_with('#') => Some(format!("#{s}")),
        (Shape::Set, Value::String(s)) => Some(s.clone()),
        (Shape::Set, Value::Number(n)) => Some(format!("#{n}")),
        (Shape::List, _) => item.get("id").and_then(Value::as_str).map(str::to_string),
        _ => None,
    }
}

/// The items of a value in their stored order, as (id, item); a map's are its entries.
pub(super) fn items(shape: Shape, value: &Value) -> Vec<(String, Value)> {
    match (shape, value) {
        (Shape::Map, Value::Object(o)) => o.iter().map(|(k, v)| (k.clone(), v.clone())).collect(),
        (Shape::Set | Shape::List, Value::Array(a)) => a.iter().filter_map(|x| item_id(shape, x).map(|id| (id, x.clone()))).collect(),
        _ => Vec::new(),
    }
}

pub(super) fn retain_items(shape: Shape, value: &mut Value, keep: impl Fn(&str) -> bool) {
    match (shape, value) {
        (Shape::Map, Value::Object(o)) => o.retain(|k, _| keep(k)),
        (Shape::Set | Shape::List, Value::Array(a)) => a.retain(|x| item_id(shape, x).is_none_or(|id| keep(&id))),
        _ => {}
    }
}

/// Gives every item of `key` without a time one, so `maxAge` and `max` can cut it: by its place
/// in the stored order, newest first, a millisecond apart (docs/widget-data.md §5.3.6). Returns
/// whether it wrote any.
pub(super) fn stamp(m: &mut Map<String, Value>, key: &str, decl: &Decl, now: u64) -> bool {
    stamp_ids(m, key, decl, now).0
}

/// `stamp`, with the ids it gave a time.
pub(super) fn stamp_ids(m: &mut Map<String, Value>, key: &str, decl: &Decl, now: u64) -> (bool, Vec<String>) {
    if !decl.shape.has_items() {
        return (false, Vec::new());
    }
    let Some(ids) = m.get(key).filter(|v| !v.is_null()).map(|v| items(decl.shape, v)) else { return (false, Vec::new()) };
    let at = m.entry(at_key(key)).or_insert(Value::Null);
    let mut changed = !at.is_object();
    if changed {
        *at = json!({});
    }
    let at = at.as_object_mut().unwrap();
    let mut stamped = Vec::new();
    for (i, (id, _)) in ids.iter().enumerate() {
        if !at.contains_key(id) {
            at.insert(id.clone(), json!(now.saturating_sub(i as u64)));
            stamped.push(id.clone());
            changed = true;
        }
    }
    (changed, stamped)
}

/// A value as its shape holds it: a map is an object; a set has strings and numbers, each once;
/// a list has objects with a string `id`, each id once (the first stays).
pub(super) fn normalize(decl: &Decl, value: Value) -> CallResult<Value> {
    let bad = |what: &str| Err(CallError::bad_args(format!("state \"{}\" is a {what}", decl.name)));
    match (decl.shape, value) {
        (Shape::Value, v) | (Shape::Map, v @ Value::Object(_)) => Ok(v),
        (Shape::Map, _) => bad("map: an object of entries"),
        (Shape::Set | Shape::List, Value::Array(a)) => {
            let mut seen = HashSet::new();
            let mut out = Vec::with_capacity(a.len());
            for x in a {
                match item_id(decl.shape, &x) {
                    Some(id) if seen.insert(id.clone()) => out.push(x),
                    Some(_) => {}
                    None if decl.shape == Shape::Set => return bad("set of strings and numbers"),
                    None => return bad("list of objects with a string id"),
                }
            }
            Ok(Value::Array(out))
        }
        (Shape::Set, _) => bad("set: a list of strings and numbers"),
        (Shape::List, _) => bad("list of objects with a string id"),
    }
}

/// RFC 7386 JSON Merge Patch: objects merge, null deletes, anything else replaces.
pub(super) fn merge_patch(target: &mut Value, patch: &Value) {
    let Value::Object(p) = patch else {
        *target = patch.clone();
        return;
    };
    if !target.is_object() {
        *target = json!({});
    }
    let t = target.as_object_mut().unwrap();
    for (k, v) in p {
        if v.is_null() {
            t.shift_remove(k);
        } else {
            merge_patch(t.entry(k.clone()).or_insert(Value::Null), v);
        }
    }
}

/// A map's patch: each entry is set as a whole or, when null, deleted. With `keep_max`, an
/// entry whose field is already larger than the new one's stays (Releases never goes back).
pub(super) fn patch_map(t: &mut Map<String, Value>, patch: &Value, keep_max: Option<&str>) -> CallResult<()> {
    let p = patch.as_object().ok_or_else(|| CallError::bad_args("a map is patched with an object of entries"))?;
    for (k, v) in p {
        if v.is_null() {
            t.shift_remove(k);
        } else if !keep_max.is_some_and(|f| larger(t.get(k).and_then(|o| o.get(f)), v.get(f))) {
            t.insert(k.clone(), v.clone());
        }
    }
    Ok(())
}

/// Whether `a` is larger than `b`, both numbers or both texts (ISO dates compare as texts).
pub(super) fn larger(a: Option<&Value>, b: Option<&Value>) -> bool {
    match (a, b) {
        (Some(Value::Number(a)), Some(Value::Number(b))) => a.as_f64() > b.as_f64(),
        (Some(Value::String(a)), Some(Value::String(b))) => a > b,
        _ => false,
    }
}

/// One op on a set or list; one that cannot apply (an id that is not there) does nothing.
pub(super) fn apply_op(list: &mut Vec<Value>, op: Op) {
    let pos = |list: &[Value], id: &str| list.iter().position(|x| x.get("id").and_then(Value::as_str) == Some(id));
    match op {
        // By id, as normalize keeps a set's elements one per id.
        Op::Add(values) => {
            let mut ids: HashSet<String> = list.iter().filter_map(|x| item_id(Shape::Set, x)).collect();
            for v in values {
                if item_id(Shape::Set, &v).is_some_and(|id| ids.insert(id)) {
                    list.push(v);
                }
            }
        }
        Op::Remove(values) => {
            let ids: HashSet<String> = values.iter().filter_map(|x| item_id(Shape::Set, x)).collect();
            list.retain(|x| item_id(Shape::Set, x).is_none_or(|id| !ids.contains(&id)));
        }
        Op::Insert { item, at } => {
            let id = item.get("id").and_then(Value::as_str).unwrap_or("");
            if pos(list, id).is_none() {
                // After an item that is not there: at the end.
                let i = at.index(list).unwrap_or(list.len());
                list.insert(i, item);
            }
        }
        Op::Update { id, patch } => {
            if let Some(o) = pos(list, &id).and_then(|i| list[i].as_object_mut()) {
                // A shallow merge patch; the id stays, so ids stay one per item.
                for (k, v) in patch.into_iter().filter(|(k, _)| k != "id") {
                    if v.is_null() {
                        o.shift_remove(&k);
                    } else {
                        o.insert(k, v);
                    }
                }
            }
        }
        Op::RemoveIds(ids) => list.retain(|x| !x.get("id").and_then(Value::as_str).is_some_and(|id| ids.iter().any(|i| i == id))),
        Op::Move { id, to } => {
            let Some(from) = pos(list, &id) else { return };
            let item = list.remove(from);
            let i = to.index(list).unwrap_or(from);
            list.insert(i, item);
        }
    }
}

/// Cuts a collection by `maxAge`, then to its `max` newest items (docs/widget-data.md §5.3.6).
/// User data is never cut: past `max` the write is refused instead, unless it shrinks.
pub(super) fn prune(decl: &Decl, value: &mut Value, at: &mut Map<String, Value>, before: usize, now: u64) -> CallResult<()> {
    let n = at.len();
    if decl.kind == Kind::User {
        return match decl.max {
            Some(max) if n > max && n > before => Err(CallError::new(Code::QuotaExceeded, format!("state \"{}\" holds at most {max} items", decl.name))),
            _ => Ok(()),
        };
    }
    let mut keep: Vec<(String, u64)> = at.iter().map(|(k, t)| (k.clone(), t.as_u64().unwrap_or(0))).collect();
    if let Some(age) = decl.max_age {
        let cut = now.saturating_sub(age.as_millis() as u64);
        keep.retain(|(_, t)| *t >= cut);
    }
    if let Some(max) = decl.max.filter(|m| keep.len() > *m) {
        keep.sort_by_key(|a| std::cmp::Reverse(a.1));
        keep.truncate(max);
    }
    if keep.len() == n {
        return Ok(());
    }
    let kept: HashSet<String> = keep.into_iter().map(|(k, _)| k).collect();
    retain_items(decl.shape, value, |id| kept.contains(id));
    at.retain(|k, _| kept.contains(k));
    Ok(())
}

// ---- Deleted items and the clock of a key (docs/data-safety.md §10) ----

/// How long the note of a deleted item (`@meta.gone[<key>]`) is kept: long enough for a computer
/// that was away to learn of it, and no longer, so a key edited for years does not carry every
/// item it ever had.
pub(super) const GONE_MS: u64 = 180 * 86_400_000;
/// The most deleted items a key keeps a note of, the latest ones.
pub(super) const GONE_MAX: usize = 2000;
/// How far ahead of this computer's clock a time written by another may be and still be
/// followed (`clock`). Past it, the other's clock is taken for wrong, not for later.
pub(super) const AHEAD_MS: u64 = 7 * 86_400_000;

/// The items of `key` that were deleted, and when: { item id: time }. Kept by key with its
/// revision (disk.rs `BY_KEY`), so it is written and read with the key. Only the merge of what
/// two computers wrote to one data folder reads it (merge.rs): an import or a restore brings
/// back what was deleted, as it is asked to.
pub(super) fn gone_of(m: &Map<String, Value>, key: &str) -> Map<String, Value> {
    m.get(META).and_then(|meta| meta.get("gone")).and_then(|g| g.get(key)).and_then(Value::as_object).cloned().unwrap_or_default()
}

/// Keeps `gone` as the deleted items of `key`: those of the last `GONE_MS`, at most `GONE_MAX`.
/// None left: the key keeps no note.
pub(super) fn put_gone(m: &mut Map<String, Value>, key: &str, mut gone: Map<String, Value>, now: u64) {
    let cut = now.saturating_sub(GONE_MS);
    gone.retain(|_, t| t.as_u64().is_some_and(|t| t >= cut));
    if gone.len() > GONE_MAX {
        let mut by_time: Vec<(String, u64)> = gone.iter().map(|(id, t)| (id.clone(), t.as_u64().unwrap_or(0))).collect();
        by_time.sort_by_key(|x| std::cmp::Reverse(x.1));
        by_time.truncate(GONE_MAX);
        gone = by_time.into_iter().map(|(id, t)| (id, json!(t))).collect();
    }
    let meta = meta(m);
    if gone.is_empty() {
        let none_left = meta.get_mut("gone").and_then(Value::as_object_mut).is_some_and(|all| {
            all.shift_remove(key);
            all.is_empty()
        });
        if none_left {
            meta.shift_remove("gone");
        }
        return;
    }
    let all = meta.entry("gone").or_insert(Value::Null);
    if !all.is_object() {
        *all = json!({});
    }
    all[key] = Value::Object(gone);
}

/// The time a change of a key is stamped with: this computer's clock, or one past the latest
/// time the key already holds (`seen`: its items' times and its deleted items') when that is
/// ahead. Two computers whose clocks differ share the key: what the one behind changes after it
/// saw the other's is then still the later of the two, where its own clock would have said the
/// earlier and lost every merge. A time more than `AHEAD_MS` ahead is not followed.
pub(super) fn clock(now: u64, seen: &[&Map<String, Value>]) -> u64 {
    let limit = now.saturating_add(AHEAD_MS);
    let latest = seen.iter().flat_map(|m| m.values()).filter_map(Value::as_u64).filter(|t| *t <= limit).max().unwrap_or(0);
    if latest > now { latest + 1 } else { now }
}

/// The write itself, on a store that `edit` puts back when it fails.
pub(super) fn write_in(m: &mut Map<String, Value>, key: &str, decl: &Decl, w: Write, v: u32, now: u64) -> CallResult<Written> {
    stamp(m, key, decl, now);
    let (stored_v, rev, epoch) = revision(m, key);
    // A page older than the plugin installed now (installed over it while the page ran) is told
    // so, and the shell loads it again with the new code (§4.4.1). A page as new as the plugin
    // installed, which is older than the data (the plugin was put back to an older version, §9.5),
    // may only read it: loading it again would not help.
    if v < stored_v && v < decl.version {
        return Err(CallError::new(Code::StaleCode,
            format!("state \"{}\" was stored by version {stored_v} of the widget's code; this page runs version {v}", decl.name),
        ));
    }
    if v < stored_v {
        return Err(CallError::new(Code::ReadOnly, NEWER_PLUGIN));
    }
    let current = m.get(key).filter(|v| !v.is_null()).cloned();
    let upgrade = matches!(w, Write::Upgrade(..)) && v > stored_v;
    let empty = || match decl.shape {
        Shape::Map => json!({}),
        Shape::Set | Shape::List => json!([]),
        Shape::Value => Value::Null,
    };
    let next = match w {
        Write::Set(value) => Some(value),
        Write::Cas(expected, value) | Write::Upgrade(expected, value) if expected == rev => Some(value),
        Write::Cas(expected, _) | Write::Upgrade(expected, _) => {
            return Err(CallError::new(Code::Conflict, format!("state \"{}\" changed (revision {rev}, not {expected})", decl.name)));
        }
        Write::PatchAt { rev: expected, .. } if expected != rev => {
            return Err(CallError::new(Code::Conflict, format!("state \"{}\" changed (revision {rev}, not {expected})", decl.name)));
        }
        Write::Delete => None,
        Write::Patch { patch, default } | Write::PatchAt { patch, default, .. } => {
            let mut base = current.clone().or(default).unwrap_or_else(empty);
            if decl.shape == Shape::Map {
                // Something else stored under a map's key (older code's data) is refused, as ops
                // refuse it, never replaced by the patch's entries.
                let entries = base.as_object_mut().ok_or_else(|| CallError::bad_args(format!("state \"{}\" does not hold a map", decl.name)))?;
                patch_map(entries, &patch, decl.keep_max.as_deref())?;
            } else {
                merge_patch(&mut base, &patch);
            }
            Some(base)
        }
        Write::Ops { ops, default } => {
            if !matches!(decl.shape, Shape::Set | Shape::List) {
                return Err(CallError::bad_args(format!("state \"{}\" is a {}; ops are for a set or a list", decl.name, decl.shape.as_str())));
            }
            let mut base = current.clone().or(default).unwrap_or_else(empty);
            let list = base.as_array_mut().ok_or_else(|| CallError::bad_args(format!("state \"{}\" does not hold a list", decl.name)))?;
            for op in ops {
                apply_op(list, op);
            }
            Some(base)
        }
    };
    let mut next = next.map(|value| normalize(decl, value)).transpose()?;
    let mut at = Map::new();
    let mut gone = Map::new();
    let mut places = None;
    if let (Some(value), true) = (&mut next, decl.shape.has_items()) {
        let old_at = m.get(&at_key(key)).and_then(Value::as_object).cloned().unwrap_or_default();
        let old: HashMap<String, Value> = current.as_ref().map(|c| items(decl.shape, c)).unwrap_or_default().into_iter().collect();
        gone = gone_of(m, key);
        let stamp = clock(now, &[&old_at, &gone]);
        for (id, item) in items(decl.shape, value) {
            // An item is as new as its content: a set element keeps the time it was added, a map
            // entry or list item gets a new one when it changes (a task ticked off, retitled), so
            // a merge (§9.4) can tell the newer of two. Moving a list item changes no time, and
            // neither does bringing it to a new data version (`Write::Upgrade`).
            let kept = old.get(&id).is_some_and(|o| upgrade || *o == item);
            let t = old_at.get(&id).filter(|_| kept).and_then(Value::as_u64).unwrap_or(stamp);
            at.insert(id, json!(t));
        }
        // An item this write took out is noted, with when: the other computer of a shared data
        // folder then takes it out too, rather than bring it back (merge.rs). Not one a new data
        // version reshaped away, and not one cut by `maxAge` or `max` below: neither is a delete.
        if !upgrade {
            for id in old.keys().filter(|id| !at.contains_key(*id)) {
                gone.insert(id.clone(), json!(stamp));
            }
        }
        // One that is there (again) is not deleted.
        gone.retain(|id, _| !at.contains_key(id));
        prune(decl, value, &mut at, old.len(), now)?;
        // A list's order is its items' places (order.rs): what this write put in or moved gets
        // a place of its own, at the time of the write; the rest keep theirs.
        if decl.shape == Shape::List {
            places = Some(super::order::assign(&super::order::ids_of(value), &super::order::pos_of(m, key), stamp));
        }
    }
    if next.as_ref().is_some_and(|value| crate::files::json_len(value) > value_bytes(decl)) {
        return Err(CallError::new(Code::TooLarge, value_text(decl)));
    }
    match &next {
        Some(value) => m.insert(key.to_string(), value.clone()),
        None => m.shift_remove(key),
    };
    match (&next, decl.shape.has_items()) {
        (Some(_), true) => m.insert(at_key(key), Value::Object(at)),
        _ => m.shift_remove(&at_key(key)),
    };
    // A key deleted whole, or a plain value, keeps no note of deleted items.
    put_gone(m, key, gone, now);
    super::order::put_pos(m, key, places);
    // When the key last changed, by its clock: of two computers that both changed a plain value,
    // the later one's stands (remote.rs `group_in`).
    let before = super::remote::t_of(m, key);
    super::remote::set_t(m, key, if before > now && before <= now.saturating_add(AHEAD_MS) { before + 1 } else { now });
    let meta = meta(m);
    meta["rev"][key] = json!(rev + 1);
    meta["v"][key] = json!(v);
    meta["decl"][&decl.name] = decl.raw.clone();
    if !decl.plugin.is_empty() {
        meta.insert("plugin".into(), json!(decl.plugin));
    }
    if next.is_some() {
        note_migrated(meta, key, &decl.name);
    }
    Ok(Written { rev: rev + 1, epoch, value: next.unwrap_or(Value::Null), v })
}

// ---- Bundles, backups, old ids and old keys (docs/widget-data.md §4.7, §8.8, §9.4) ----

/// How long a key a plugin lists as `obsolete` waits for the widgets that still read it.
pub(super) const OBSOLETE_GRACE_MS: u64 = 90 * 86_400_000;
/// How long a widget's key waits once the widget is missing from the dashboard (`sweep_obsolete`).
pub(super) const ABSENT_MS: u64 = 7 * 86_400_000;
