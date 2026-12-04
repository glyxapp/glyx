//! What a page keeps: the plugin's stored keys (`storage.*`), its declared states (`state.*`,
//! docs/widget-data.md §4.4, §8.4) and the widget's last data (`cache.*`).

use super::call::{Call, Method};
use super::*;

/// `storage.get`: shared by every widget of the plugin, or with `scope: "widget"` this widget's own.
pub fn storage_get(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    perm::check_storage(c.plugin)?;
    let key = scoped(args, c.id)?;
    // A `kind: "cache"` state is in the plugin's cache file.
    let decls = c.plugin.manifest.decls();
    match declared(decls, args, c.id)? {
        Some(t) if t.decl.kind == Kind::Cache => Ok(c.state.storage.state_load(c.pid(), c.lab, &t.skey, t.decl)?.value),
        _ => Ok(get(c.state, c.pid(), c.lab, &key)),
    }
}

/// `storage.set`, `storage.delete`. A key a state declares takes the state's way, so its revision
/// and the pages showing it stay right; old code writes with data version 1.
pub async fn storage_write(c: &Call<'_>, method: Method, args: &Value) -> CallResult<Value> {
    perm::check_storage(c.plugin)?;
    let key = scoped(args, c.id)?;
    let value = args.get("value").cloned().unwrap_or(Value::Null);
    let decls = c.plugin.manifest.decls();
    if let Some(t) = declared(decls, args, c.id)? {
        let w = if method == Method::StorageDelete || value.is_null() { Write::Delete } else { Write::Set(value) };
        let written = state_write(c.state, c.pid(), c.lab, &t, w, 1).await?;
        tell_state(c.app, c.pid(), c.id, c.frame, &t, &written, c.draft);
        return Ok(Value::Null);
    }
    match (method, c.lab) {
        (Method::StorageSet, _) => set(c.state, c.pid(), c.lab, &key, value).await.map(|_| Value::Null),
        (_, Some(lab)) => c.state.storage.lab_set(lab, &key, Value::Null).map(|_| Value::Null),
        _ => {
            let (storage, pid) = (c.state.storage.clone(), c.pid().to_string());
            blocking(move || storage.delete(&pid, &key)).await.map(|_| Value::Null)
        }
    }
}

/// `state.load`: several states at once, as a page reads them when it starts.
pub fn state_load(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let decls = c.plugin.manifest.decls();
    let names = args.get("names").and_then(Value::as_array).filter(|n| n.len() <= 64);
    let names = names.ok_or_else(|| CallError::bad_args("names must be a list of up to 64 { name, key }"))?;
    let mut out = Vec::with_capacity(names.len());
    for n in names {
        let t = target(c.plugin, decls, n, c.id)?;
        out.push(loaded_for(c, &t, c.state.storage.state_load(c.pid(), c.lab, &t.skey, t.decl)?));
    }
    Ok(Value::Array(out))
}

/// `state.get`.
pub fn state_get(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let decls = c.plugin.manifest.decls();
    let t = target(c.plugin, decls, args, c.id)?;
    Ok(loaded_for(c, &t, c.state.storage.state_load(c.pid(), c.lab, &t.skey, t.decl)?))
}

/// `state.set`, `state.patch`, `state.ops`, `state.cas`, `state.delete`: one write to a state,
/// which every page showing it then hears.
pub async fn state_write_call(c: &Call<'_>, method: Method, args: &Value) -> CallResult<Value> {
    let decls = c.plugin.manifest.decls();
    let t = target(c.plugin, decls, args, c.id)?;
    let (w, v) = write_of(&t, method, args)?;
    let written = state_write(c.state, c.pid(), c.lab, &t, w, v).await?;
    tell_state(c.app, c.pid(), c.id, c.frame, &t, &written, c.draft);
    Ok(json!({ "rev": written.rev, "epoch": written.epoch, "value": written.value }))
}

/// `state.write`: several writes to states of the plugin, kept all or none, in one save
/// (`host.states.write`, docs/sync.md §7.10): `{ writes: [{ name, key?, method, value | patch |
/// ops, default?, rev?, v? }] }`, `method` one of "set", "patch", "ops", "cas" (with `rev`: refused
/// with CONFLICT, and every write with it, when the state is no longer at that revision), "delete".
pub async fn state_write_many_call(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let decls = c.plugin.manifest.decls();
    let list = args.get("writes").and_then(Value::as_array).filter(|w| (1..=32).contains(&w.len()));
    let list = list.ok_or_else(|| CallError::bad_args("writes must be a list of 1 to 32 writes"))?;
    let mut targets = Vec::with_capacity(list.len());
    let mut writes = Vec::with_capacity(list.len());
    for a in list {
        let t = target(c.plugin, decls, a, c.id)?;
        let method = match a.get("method").and_then(Value::as_str) {
            Some("set") => Method::StateSet,
            Some("patch") => Method::StatePatch,
            Some("ops") => Method::StateOps,
            Some("cas") => Method::StateCas,
            Some("delete") => Method::StateDelete,
            _ => return Err(CallError::bad_args("method must be \"set\", \"patch\", \"ops\", \"cas\" or \"delete\"")),
        };
        let (w, v) = write_of(&t, method, a)?;
        writes.push((t.skey.clone(), t.decl.clone(), w, v));
        targets.push(t);
    }
    let (storage, plugin, lab) = (c.state.storage.clone(), c.pid().to_string(), c.lab.map(str::to_string));
    let written = blocking(move || storage.state_write_many(&plugin, lab.as_deref(), writes)).await?;
    let mut out = Vec::with_capacity(written.len());
    for (t, w) in targets.iter().zip(&written) {
        tell_state(c.app, c.pid(), c.id, c.frame, t, w, c.draft);
        out.push(json!({ "rev": w.rev, "epoch": w.epoch, "value": w.value }));
    }
    Ok(Value::Array(out))
}

/// The write a call asks of state `t`, and the data version of the page's declaration.
fn write_of(t: &Target<'_>, method: Method, args: &Value) -> CallResult<(Write, u32)> {
    // A table takes a whole value only, every row checked (docs/data-tables.md §6).
    super::db::check_state_write(t.decl, method, args)?;
    let v = match args.get("v") {
        None | Some(Value::Null) => 1,
        Some(v) => v.as_u64().filter(|n| (1..=u32::MAX as u64).contains(n)).ok_or_else(|| CallError::bad_args("v must be a whole number from 1"))? as u32,
    };
    let value = || args.get("value").cloned().unwrap_or(Value::Null);
    let default = args.get("default").filter(|d| !d.is_null()).cloned();
    let w = match method {
        Method::StateSet => Write::Set(value()),
        Method::StatePatch => Write::Patch { patch: args.get("patch").cloned().ok_or_else(|| CallError::bad_args("patch is required"))?, default },
        Method::StateOps => {
            let ops = args.get("ops").and_then(Value::as_array).filter(|o| o.len() <= 1000);
            let ops = ops.ok_or_else(|| CallError::bad_args("ops must be a list of up to 1000 ops"))?;
            Write::Ops { ops: ops.iter().map(|o| Op::parse(o, t.decl.shape)).collect::<CallResult<_>>()?, default }
        }
        Method::StateCas => {
            let rev = args.get("rev").and_then(Value::as_u64).ok_or_else(|| CallError::bad_args("rev is required"))?;
            // A value the page brought to its data version: its items keep their times.
            if args.get("upgrade").and_then(Value::as_bool) == Some(true) { Write::Upgrade(rev, value()) } else { Write::Cas(rev, value()) }
        }
        _ => Write::Delete,
    };
    Ok((w, v))
}

/// `state.dates`: the real times of items the host stamped with the time it first saw them, as
/// the page tells them from the items (`atOf`, docs/widget-data.md §4.4).
pub fn state_dates(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let decls = c.plugin.manifest.decls();
    let t = target(c.plugin, decls, args, c.id)?;
    let at = args.get("at").and_then(Value::as_object).filter(|a| a.len() <= 10_000);
    let at = at.ok_or_else(|| CallError::bad_args("at must be an object of up to 10000 { item: ms }"))?;
    Ok(json!(c.state.storage.state_dates(c.pid(), c.lab, &t.skey, t.decl, at)?))
}

/// `state.keys`: the keys a widget's states have now (docs/widget-data.md §8.7), so Settings can
/// tell a list no widget shows any more. Only a card says it: a panel may look at another level.
pub fn state_keys(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let decls = c.plugin.manifest.decls();
    let keys = args.get("keys").and_then(Value::as_array).filter(|k| k.len() <= 64);
    let keys = keys.ok_or_else(|| CallError::bad_args("keys must be a list of up to 64 { name, key }"))?;
    let mut used = Vec::new();
    for k in keys {
        let t = target(c.plugin, decls, k, c.id)?;
        if t.decl.scope == Scope::Plugin {
            used.push((t.decl, t.key));
        }
    }
    if c.lab.is_none() && !c.frame.is_some_and(|f| f.starts_with("panel:")) {
        c.state.storage.seen(c.pid(), c.id, &used);
    }
    Ok(Value::Null)
}

/// `state.collection`: puts a key of a state that declares `"collection": "label"` in the
/// collection `collection` (null: none), as Notes puts a note in a notebook (docs/sync.md §6.7).
/// The user can keep a collection off a computer, or in a space of some computers only.
pub fn state_collection(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let decls = c.plugin.manifest.decls();
    let t = target(c.plugin, decls, args, c.id)?;
    if t.decl.scope != Scope::Plugin || t.decl.raw.get("collection").and_then(Value::as_str) != Some("label") {
        return Err(CallError::bad_args("collection is for a plugin's state that declares \"collection\": \"label\""));
    }
    let col = match args.get("collection") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) if !s.trim().is_empty() && s.chars().count() <= 80 => Some(s.trim()),
        Some(_) => return Err(CallError::bad_args("collection must be a name of 1 to 80 characters, or null")),
    };
    if c.lab.is_some() {
        return Ok(json!(false));
    }
    Ok(json!(c.state.storage.set_col(c.pid(), &t.skey, t.decl, col)?))
}

/// `state.legacy`: a key from before the plugin declared its state, read once to carry it over:
/// any key of the plugin, or of this widget's own (`@w/<id>/`), never written here.
pub fn state_legacy(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    perm::check_storage(c.plugin)?;
    let key = args.get("key").and_then(Value::as_str).filter(|k| !k.is_empty() && k.len() <= 4096);
    let key = key.ok_or_else(|| CallError::bad_args("a key of 1–4096 bytes is required"))?;
    let own = format!("@w/{}/", c.id);
    if key.starts_with('@') && !key.starts_with(&own) {
        return Err(CallError::bad_args("of the keys starting with @, only this widget's own (@w/<id>/) can be read"));
    }
    // Which state reads an old key the plugin lists as obsolete, so the daily sweep keeps
    // it until that state has a value of its own (docs/widget-data.md §4.7).
    let name = args.get("name").and_then(Value::as_str);
    let pattern = match key.strip_prefix(&own) {
        Some(rest) => format!("@w/*/{rest}"),
        None => key.to_string(),
    };
    let obsolete = c.plugin.manifest.obsolete.iter().any(|p| crate::svc::storage::key_matches(p, key));
    if let (Some(name), None, true) = (name, c.lab, obsolete) {
        if c.plugin.manifest.decls().iter().any(|d| d.name == name) {
            c.state.storage.note_legacy(c.pid(), &pattern, name);
        }
    }
    Ok(get(c.state, c.pid(), c.lab, key))
}

/// `state.merge`: a value a bundle brought at another data version (`held` of state.load),
/// brought to this page's version by its `migrate`: merged on the host by the rules of an import,
/// and the holding key goes (docs/widget-data.md §9.4). Every page, this one too, hears it from
/// the host. A lab page leaves it for the widget.
pub async fn state_merge(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let decls = c.plugin.manifest.decls();
    let t = target(c.plugin, decls, args, c.id)?;
    let value = args.get("value").cloned().unwrap_or(Value::Null);
    // The data version this page runs, and the one of the held value it brought up.
    let version = |k: &str| match args.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => v.as_u64().filter(|n| (1..=u32::MAX as u64).contains(n)).map(|n| Some(n as u32)).ok_or_else(|| CallError::bad_args(format!("{k} must be a whole number from 1"))),
    };
    let (v, from) = (version("v")?.unwrap_or(1), version("from")?);
    // The page merged the held value with its own itself (`merge` of the state): what it sends stands.
    let set = args.get("set").and_then(Value::as_bool).unwrap_or(false);
    let written = match c.lab {
        Some(_) => None,
        None => {
            let (storage, pid, skey, decl) = (c.state.storage.clone(), c.pid().to_string(), t.skey.clone(), t.decl.clone());
            blocking(move || storage.merge_held(crate::svc::storage::StateKey { plugin: &pid, lab: None, key: &skey }, &decl, value, v, from, set)).await?
        }
    };
    let Some(w) = written else { return Ok(loaded(&t, c.state.storage.state_load(c.pid(), c.lab, &t.skey, t.decl)?)) };
    tell_host(c.app, c.pid(), decls, &[(t.skey.clone(), w.clone())]);
    Ok(json!({ "rev": w.rev, "epoch": w.epoch, "value": w.value }))
}

/// `cache.get`: the widget's last data, drawn at once on the next start
/// (docs/widget-architecture.md §13.3a). Needs no permission: it keeps only what the widget
/// already had, in its own file.
pub fn cache_get(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    Ok(get(c.state, c.pid(), c.lab, &format!("@cache/{}/{}", c.id, key(args)?)))
}

/// `cache.set`.
pub async fn cache_set(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
    let value = json!({ "value": args.get("value").cloned().unwrap_or(Value::Null), "at": at });
    set(c.state, c.pid(), c.lab, &format!("@cache/{}/{}", c.id, key(args)?), value).await.map(|_| Value::Null)
}
