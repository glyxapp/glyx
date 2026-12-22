//! What widgets keep, beyond this computer's copy (docs/widget-data.md §4.7, §8.8, §9.3, §9.4):
//!
//! - Snapshots: a config backup (`backup\glyx-<stamp>.yml`, settings/backups.rs) gets one of the user's own
//!   data (`backup\data\<stamp>.<computer>.json`) when some of it changed since the last; Restore
//!   merges this computer's back (another install's or computer's when it has none, `restorable`).
//! - Bundles (`.glyx.json`): the user's data, and glyx.yml, carried to another computer; import.rs
//!   stages one like any import, and it is merged here.
//! - `formerly`: a plugin takes over the data of the id it had before; `obsolete`: the keys a
//!   plugin no longer uses go in a daily sweep.
//!
//! A merge never takes anything out (§9.4): sets join, maps and lists keep the newer item, a value
//! stays this computer's unless the user chose the other.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use serde_json::{json, Map, Value};
use tauri::{AppHandle, Manager, State};

use crate::error::{CallError, Code, CallResult, OrInternal};
use crate::plugins::{self, Plugin};
use crate::settings;
use crate::state::AppState;
use crate::svc::storage::{now_ms, Decl, Incoming, Kind, MergeOpts, Outcome, Scope, Storage, Written};

/// Past this a snapshot holds only the plugins that changed, on top of the one before it.
const SNAPSHOT_BYTES: usize = 5 * 1024 * 1024;
/// Snapshots are in `backup\data\`: not named `glyx*`, so the config backups' listing and pruning
/// never take one for a config (settings/backups.rs backup_files, prune_backups, old_backups). Each is
/// `<stamp>.<computer>.json` (its name, `<stamp>.<computer>`, is what `base` and `last` hold): the
/// config folder may be synced to other computers, each with data of its own, and a config backup
/// goes with the snapshot of the computer restoring it, never another's (`paired`).
const SNAPSHOTS: &str = "data";
/// This computer's record of its snapshots, in the data folder's `state\` (`index_path`): its id
/// among the computers sharing the config folder (`id`, random, made with its first snapshot),
/// each exported key's revision at its last snapshot, that snapshot's name, how deep its chain
/// is, and its times without snapshots. Not beside the snapshots: the config folder may be synced to
/// other computers, each with data and a switch of its own (§8.8), and one's revisions say
/// nothing of another's data, nor one's time with the switch off of another's snapshots.
const INDEX: &str = "backups.json";
/// One read, change and write of the index at a time: a config save's snapshot and a step's
/// `safety` run on threads of their own, and the later write was of what it had read before
/// the other's (a snapshot held for 30 days was no longer noted as held, and could be pruned).
static INDEX_TURN: std::sync::Mutex<()> = std::sync::Mutex::new(());
/// How deep a chain of snapshots on top of each other may go before it counts as damaged.
const CHAIN: usize = 64;
/// How many snapshots in a row may build on the one before; the next is whole again.
const DELTAS: usize = 16;
pub const BUNDLE_FORMAT: &str = "glyx-bundle";
pub const SNAPSHOT_FORMAT: &str = "glyx-data";

// ---- Snapshots with the config backups (§8.8) ----

/// Whether the user's data goes with the config backups (Settings › Data & backups, on unless
/// turned off). This computer's own setting (`state\prefs.json`), as the config folder may be
/// synced to others.
pub fn backs_up_data(data_root: &Path) -> bool {
    crate::prefs::read(data_root).get("backupData").and_then(Value::as_bool).unwrap_or(true)
}

/// Writes `backup\data\<stamp>.<computer>.json` beside the config backup `glyx-<stamp>.<ext>` when
/// a key of the user's own data (`kind: "user"`) changed since this computer's last snapshot (its
/// index, `INDEX`, keeps each one's revision): what every plugin keeps of it, by stable id. Past
/// 5 MB it holds only the plugins that changed and names the snapshot it builds on (`base`), always
/// one of this computer's. Returns whether it wrote.
pub fn snapshot(storage: &Storage, backup_dir: &Path, stamp: &str) -> Result<bool, String> {
    snapshot_within(storage, backup_dir, stamp, SNAPSHOT_BYTES)
}

/// `snapshot`, building on the last one past `limit` bytes.
fn snapshot_within(storage: &Storage, backup_dir: &Path, stamp: &str, limit: usize) -> Result<bool, String> {
    // Its index is in the data folder, which takes no writes now (locations.rs): none is taken,
    // and the next config backup's snapshot has what changed.
    if storage.read_only().is_some() {
        return Ok(false);
    }
    // What widgets wrote a moment ago is in memory and goes in either way; on disk it is too now.
    let _ = storage.flush();
    let dir = backup_dir.join(SNAPSHOTS);
    let _turn = INDEX_TURN.lock().unwrap_or_else(|e| e.into_inner());
    // The index there but not readable now (held, damaged): no snapshot this time. Taken for none,
    // a new computer id was made and the holds and gaps dropped: this computer's snapshots became
    // another install's, and the ones held for 30 days could go.
    let mut index = match crate::files::read_opt(&index_path(storage.root())) {
        Ok(None) => json!({}),
        Ok(Some(bytes)) => match serde_json::from_slice::<Value>(&bytes) {
            Ok(v) if v.is_object() => v,
            _ => return Err(format!("{} is damaged; no data backup is taken until it is mended", index_path(storage.root()).display())),
        },
        Err(e) => return Err(format!("{} cannot be read now ({e}); no data backup this time", index_path(storage.root()).display())),
    };
    let before = index.get("rev").and_then(Value::as_object).cloned();
    // The snapshots kept for a while whatever comes after them (`hold`) stay noted.
    let held = index.get("hold").cloned();
    let me = computer_of(&index).unwrap_or_else(new_computer);
    // This computer's last snapshot, while it is there: one pruned or deleted, or a config folder
    // moved, leaves nothing that holds this data, so the next is taken whole.
    let last = index.get("last").and_then(Value::as_str).filter(|l| by(l) == Some(me.as_str()) &&dir.join(format!("{l}.json")).is_file()).map(str::to_string);
    // Every config save comes here. While nothing of the data folders changed since the index's
    // revisions were taken (`print`, the folders as listed: Storage::data_print), they are the
    // revisions now, and nothing is read; else every plugin's data is, to compare.
    let print = storage.data_print();
    let known = before.is_some() && print.is_some() && index.get("print").and_then(Value::as_str) == print.as_deref();
    let export = || {
        let exported = storage.export(&[Kind::User], None);
        let revs: Map<String, Value> = exported.iter().map(|(p, e)| (p.clone(), Value::Object(e.revs.clone()))).collect();
        (exported, revs)
    };
    let (mut exported, mut revs) = if known { (None, before.clone().unwrap_or_default()) } else { let (e, r) = export(); (Some(e), r) };
    let unchanged = (last.is_some() && before.as_ref() == Some(&revs)) || (before.is_none() && revs.is_empty());
    // Read and found as they were: the next look needs not read them while the folders stay so.
    if unchanged && !known && last.is_some() {
        if let Some(p) = &print {
            index["print"] = json!(p);
            if let Err(e) = save_index(storage.root(), backup_dir, index.clone()) {
                log::warn!("cannot note the data backups' print: {e}");
            }
        }
    }
    let last = last.as_deref();
    // Times without snapshots (`gaps`, [from, to]): turned off in Settings, from the first config
    // backup taken once the data had changed since the last. A config backup in one goes with no
    // snapshot (`paired`): the one before would not be its data.
    let mut gaps: Vec<Value> = index.get("gaps").and_then(Value::as_array).cloned().unwrap_or_default();
    let open = gaps.last().and_then(Value::as_array).is_some_and(|g| g.len() == 1);
    if !backs_up_data(storage.root()) {
        if !unchanged && !open && before.is_some() {
            gaps.push(json!([stamp]));
            let mut index = index.clone();
            index["gaps"] = json!(gaps);
            save_index(storage.root(), backup_dir, index)?;
        }
        return Ok(false);
    }
    if unchanged {
        return Ok(false);
    }
    // Turned back on: the gap ends with this one.
    if open {
        if let Some(g) = gaps.last_mut().and_then(Value::as_array_mut) {
            g.push(json!(stamp));
        }
    }
    // Not read yet (the revisions were known, but the last snapshot is gone): read now.
    let exported = match exported.take() {
        Some(e) => e,
        None => {
            let (e, r) = export();
            revs = r;
            e
        }
    };
    // A state declared sealed leaves this computer sealed (svc/seal.rs): the backup folder may
    // be a synced one. One that cannot be sealed stops the snapshot rather than go in the clear.
    let mut data = Map::new();
    for (p, mut e) in exported {
        seal_sealed(&e.decl, &mut e.entries)?;
        data.insert(p, json!({ "decl": e.decl, "entries": e.entries }));
    }
    let name = format!("{stamp}.{me}");
    let mut doc = json!({ "format": SNAPSHOT_FORMAT, "version": 1, "stamp": stamp, "by": me, "data": data });
    let bytes = serde_json::to_vec(&doc).map_err(|e| e.to_string())?;
    // How many snapshots the last builds on: past DELTAS the next is whole again, so a chain
    // stays short enough to load and an old one can be pruned once no config backup uses it.
    let depth = index.get("depth").and_then(Value::as_u64).unwrap_or(DELTAS as u64) as usize;
    let mut next_depth = 0;
    if let (true, true, Some(last), Some(before)) = (bytes.len() > limit, depth + 1 < DELTAS, last, &before) {
        next_depth = depth + 1;
        // A plugin that has nothing left is written empty, so it does not come from the base.
        data.retain(|p, _| before.get(p) != revs.get(p));
        for p in before.keys().filter(|p| !revs.contains_key(*p)) {
            data.insert(p.clone(), json!({ "decl": {}, "entries": [] }));
        }
        doc = json!({ "format": SNAPSHOT_FORMAT, "version": 1, "stamp": stamp, "by": me, "base": last, "data": data });
    }
    // What it holds is summed, so a snapshot changed or cut short on its way through a sync
    // client or a failing disk is told from a whole one before anything is merged from it (`load`).
    doc["sum"] = json!(sum_of(&doc["data"]));
    let bytes = serde_json::to_vec(&doc).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = dir.join(format!("{name}.json"));
    crate::files::write_replace(&file, &bytes).map_err(|e| e.to_string())?;
    // Read back: a backup that did not arrive whole is no backup, and the index must not say
    // the data is kept when it is not.
    if std::fs::read(&file).ok().as_deref() != Some(&bytes[..]) {
        let _ = std::fs::remove_file(&file);
        return Err(format!("the data backup {name} did not read back as written"));
    }
    let mut index = json!({ "id": me, "last": name, "rev": revs, "depth": next_depth });
    if let Some(p) = print {
        index["print"] = json!(p);
    }
    if let Some(h) = held {
        index["hold"] = h;
    }
    if !gaps.is_empty() {
        index["gaps"] = json!(gaps);
    }
    save_index(storage.root(), backup_dir, index)?;
    Ok(true)
}

/// This computer's index of its snapshots (`INDEX`), in the data folder.
fn index_path(data_root: &Path) -> PathBuf {
    data_root.join("state").join(INDEX)
}

/// Writes this computer's index. A time without snapshots that ended before the oldest config
/// backup kept says nothing more, and goes.
fn save_index(data_root: &Path, backup_dir: &Path, mut index: Value) -> Result<(), String> {
    let ymls: Vec<String> = std::fs::read_dir(backup_dir)
        .map(|rd| rd.flatten().filter_map(|e| stamp_of(&e.file_name().to_string_lossy())).collect())
        .unwrap_or_default();
    if let (Some(oldest), Some(all)) = (ymls.iter().min_by_key(|y| order(y)), index.get_mut("gaps").and_then(Value::as_array_mut)) {
        all.retain(|g| g.get(1).and_then(Value::as_str).is_none_or(|to| order(to) > order(oldest)));
    }
    let path = index_path(data_root);
    let _writing = crate::locations::writing(&path).map_err(|e| e.message)?;
    std::fs::create_dir_all(path.parent().unwrap_or(data_root)).map_err(|e| e.to_string())?;
    crate::files::write_replace(&path, &serde_json::to_vec_pretty(&index).unwrap_or_default()).map_err(|e| e.to_string())
}

/// The stamp of a config backup (`glyx-20261101-091200[-2].yml` → `20261101-091200[-2]`).
pub fn stamp_of(file_name: &str) -> Option<String> {
    let rest = file_name.strip_prefix("glyx-")?;
    let stem = rest.rsplit_once('.').map_or(rest, |(s, _)| s);
    is_stamp(stem).then(|| stem.to_string())
}

/// `YYYYMMDD-HHMMSS`, maybe with `-<n>` (two backups in one second).
fn is_stamp(s: &str) -> bool {
    let b = s.as_bytes();
    let digits = |r: std::ops::Range<usize>| b.get(r).is_some_and(|d| d.iter().all(u8::is_ascii_digit));
    b.len() >= 15 && digits(0..8) && b[8] == b'-' && digits(9..15) && (b.len() == 15 || (b[15] == b'-' && b.len() > 16 && digits(16..b.len())))
}

/// Stamps in order of time: by the second, then the `-<n>` of a second backup in it.
pub fn order(stamp: &str) -> (String, u32) {
    match stamp.get(16..) {
        Some(n) if stamp.len() > 16 => (stamp[..15].to_string(), n.parse().unwrap_or(0)),
        _ => (stamp.to_string(), 1),
    }
}

/// This computer's id among the computers sharing the config folder (`INDEX` `id`).
fn computer_of(index: &Value) -> Option<String> {
    index.get("id").and_then(Value::as_str).filter(|c| is_computer(c)).map(str::to_string)
}

/// A computer's id: 1 to 32 lowercase letters and digits.
fn is_computer(s: &str) -> bool {
    (1..=32).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit() || b.is_ascii_lowercase())
}

/// A new id for this computer: random (the standard library's hasher keys come from the system's
/// randomness), with the time mixed in.
fn new_computer() -> String {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u128(SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_nanos()));
    h.write_u32(std::process::id());
    format!("{:016x}", h.finish())
}

/// The computer that took snapshot `name` (`<stamp>.<computer>`); None for a name that is not one.
fn by(name: &str) -> Option<&str> {
    let (stamp, computer) = name.split_once('.')?;
    (is_stamp(stamp) && is_computer(computer)).then_some(computer)
}

/// Snapshots in order of time, as `order` puts their stamps.
fn when(name: &str) -> (String, u32) {
    order(name.split_once('.').map_or(name, |(s, _)| s))
}

/// The snapshots in `backup\data\`, every computer's, oldest first.
fn snapshots(dir: &Path) -> Vec<String> {
    let mut out: Vec<String> = std::fs::read_dir(dir)
        .map(|rd| rd.flatten().filter_map(|e| e.file_name().to_string_lossy().strip_suffix(".json").filter(|s| by(s).is_some()).map(str::to_string)).collect())
        .unwrap_or_default();
    out.sort_by_key(|s| when(s));
    out
}

/// The newest snapshot `computer` took at or before `stamp`.
fn at_or_before(snaps: &[String], computer: &str, stamp: &str) -> Option<String> {
    snaps.iter().rev().find(|s| by(s) == Some(computer) && when(s) <= order(stamp)).cloned()
}

/// The snapshot that goes with config backup `name` (as settings_backups lists it): this
/// computer's (`data_root`) newest at or before its stamp (most backups have none of their own, as
/// one is taken only when the data changed); for glyx.yml.bak, the text before the last write,
/// this computer's newest. Never another computer's: a config folder synced to several holds
/// theirs too, and their data is not this computer's data of then (`restorable` offers one only
/// when this computer has none). None for a file without a stamp (one made by hand), before this
/// computer's first snapshot, or in a time it took none.
fn paired(backup_dir: &Path, data_root: &Path, name: &str) -> Option<String> {
    let index = read_json(&index_path(data_root)).unwrap_or(Value::Null);
    let me = computer_of(&index)?;
    let snaps = snapshots(&backup_dir.join(SNAPSHOTS));
    let gaps = gaps(&index);
    if name.ends_with(".bak") && !name.contains('/') {
        // Taken with the newest config backup: none while the snapshots are off since.
        return snaps.iter().rev().find(|s| by(s) == Some(me.as_str())).cloned().filter(|_| !gaps.iter().any(|(_, to)| to.is_none()));
    }
    let stamp = stamp_of(name.strip_prefix("backup/")?)?;
    // A config backup taken while the snapshots were off and the data had changed has none.
    if in_gap(&gaps, &stamp) {
        return None;
    }
    at_or_before(&snaps, &me, &stamp)
}

/// The snapshot Restore offers with config backup `name`, and whether it is this computer's: its
/// own (`paired`) when it has one; else, outside a time its snapshots were off, the newest of
/// another computer's at or before that backup (for glyx.yml.bak, the newest). A data folder lost
/// or reset (Windows reinstalled, a new disk, the folder deleted) takes this computer's id with
/// it, and its snapshots in a synced config folder would otherwise never come back (M4). Settings
/// names it as data of another install or computer, so the user chooses knowing it may not be
/// this computer's; the merge takes nothing out either way (§9.4).
pub fn restorable(backup_dir: &Path, data_root: &Path, name: &str) -> Option<(String, bool)> {
    if let Some(own) = paired(backup_dir, data_root, name) {
        return Some((own, true));
    }
    let index = read_json(&index_path(data_root)).unwrap_or(Value::Null);
    let (me, gaps) = (computer_of(&index), gaps(&index));
    let snaps = snapshots(&backup_dir.join(SNAPSHOTS));
    let other = |s: &&String| by(s) != me.as_deref();
    let found = if name.ends_with(".bak") && !name.contains('/') {
        // Off since: the data now was not backed up, and another's is no stand-in for it.
        if gaps.iter().any(|(_, to)| to.is_none()) {
            return None;
        }
        snaps.iter().rev().find(other)
    } else {
        let stamp = stamp_of(name.strip_prefix("backup/")?)?;
        if in_gap(&gaps, &stamp) {
            return None;
        }
        snaps.iter().rev().find(|s| other(s) && when(s) <= order(&stamp))
    };
    found.map(|s| (s.clone(), false))
}

/// The times without snapshots an index notes (`snapshot_within`): (from, until; None while they
/// are still off).
fn gaps(index: &Value) -> Vec<(String, Option<String>)> {
    let text = |g: &Value, i: usize| g.get(i).and_then(Value::as_str).filter(|s| is_stamp(s)).map(str::to_string);
    index.get("gaps").and_then(Value::as_array).into_iter().flatten().filter_map(|g| Some((text(g, 0)?, text(g, 1)))).collect()
}

/// Whether a config backup taken at `stamp` is in one of `gaps`.
fn in_gap(gaps: &[(String, Option<String>)], stamp: &str) -> bool {
    gaps.iter().any(|(from, to)| order(from) <= order(stamp) && to.as_ref().is_none_or(|t| order(stamp) < order(t)))
}

/// What snapshot `name` holds, by plugin, with the ones it builds on applied under it.
pub fn load(backup_dir: &Path, name: &str) -> Result<Map<String, Value>, String> {
    let dir = backup_dir.join(SNAPSHOTS);
    let mut chain = Vec::new();
    let mut next = Some(name.to_string());
    while let Some(s) = next {
        if chain.len() >= CHAIN || by(&s).is_none() {
            return Err("the data backups are damaged (their chain does not end)".into());
        }
        let doc = read_json(&dir.join(format!("{s}.json"))).ok_or_else(|| format!("the data backup {s} is missing or damaged"))?;
        if !sum_holds(&doc) {
            return Err(format!("the data backup {s} is damaged (it is not what was written)"));
        }
        next = doc.get("base").and_then(Value::as_str).map(str::to_string);
        chain.push(doc);
    }
    let mut out = Map::new();
    for doc in chain.into_iter().rev() {
        for (p, v) in doc.get("data").and_then(Value::as_object).into_iter().flatten() {
            out.insert(p.clone(), v.clone());
        }
    }
    Ok(out)
}

/// Deletes the snapshots no kept config backup uses (§8.8), directly or as the base of one that
/// does, computer by computer: each config backup goes with each computer's newest at or before
/// it, as `paired` on that computer takes it. Each computer's newest stays too (the next one may
/// build on it, and glyx.yml.bak goes with it), except this computer's (`here`, its data folder,
/// when known) once its snapshots are off since its data changed: its config backups from then
/// go with none, so its snapshots go once the config backups before that time have gone. A kept
/// one that cannot be read now (a synced file still on its way, one a virus scan holds) may build
/// on any of its computer's before it: those stay, as nothing is deleted on what could not be
/// read. Another computer's newest stays whether or not that computer is still in use: nothing
/// here can tell (an earlier install's go from Clean up, `drop_others`).
///
/// With no `here` (a write of glyx.yml that has no data folder at hand: a restore, a dashboard
/// change from sync, an upgrade of the file) no snapshot goes: which of them are this computer's,
/// and held for 30 days (`safety`), is in the index of the data folder, unread then. The next
/// prune that knows the folder does it.
pub fn prune(backup_dir: &Path, here: Option<&Path>) {
    if here.is_none() {
        return;
    }
    prune_at(backup_dir, here, now_ms());
}

/// `prune` as at `now` (ms): what a hold keeps is held until then. A snapshot taken at a given
/// time prunes at that time, so its holds are not judged by another clock.
fn prune_at(backup_dir: &Path, here: Option<&Path>, now: u64) {
    let dir = backup_dir.join(SNAPSHOTS);
    let snaps = snapshots(&dir);
    if snaps.is_empty() {
        return;
    }
    let ymls: Vec<String> = std::fs::read_dir(backup_dir)
        .map(|rd| rd.flatten().filter_map(|e| stamp_of(&e.file_name().to_string_lossy())).collect())
        .unwrap_or_default();
    // This computer's index there but not readable now (held, damaged): nothing is pruned this
    // time. Read as none, this computer was nobody, no hold applied, and its own copies held for
    // 30 days went (`snapshot_within` stops for the same reason).
    let index = match here.map(|r| crate::files::read_opt(&index_path(r))) {
        None | Some(Ok(None)) => Value::Null,
        Some(Ok(Some(bytes))) => match serde_json::from_slice::<Value>(&bytes) {
            Ok(v) if v.is_object() => v,
            _ => return,
        },
        Some(Err(_)) => return,
    };
    let (me, gaps) = (computer_of(&index), gaps(&index));
    let off = gaps.iter().any(|(_, to)| to.is_none());
    let computers: BTreeSet<&str> = snaps.iter().filter_map(|s| by(s)).collect();
    let mut keep: HashSet<String> = HashSet::new();
    for c in computers {
        let mine = me.as_deref() == Some(c);
        keep.extend(ymls.iter().filter(|y| !(mine && in_gap(&gaps, y))).filter_map(|y| at_or_before(&snaps, c, y)));
        if !(mine && off) {
            keep.extend(snaps.iter().rev().find(|s| by(s) == Some(c)).cloned());
            // And by the clock: what a computer kept on a day, in a week, in a month stays for
            // some of them, with or without a config backup of then (`kept_by_time`).
            let own: Vec<&String> = snaps.iter().filter(|s| by(s) == Some(c)).collect();
            keep.extend(kept_by_time(&own));
        }
        if mine {
            // Taken before something was deleted or merged (`safety`): kept until its time is up.
            keep.extend(holds(&index, now).into_iter().filter(|s| by(s) == Some(c)));
        } else {
            // Another computer's holds are in its own index, which this one does not see: any of
            // its copies young enough to be held there stays. Pruned by the rules above alone, a
            // copy that computer took before a delete went at this one's next save, and the sync
            // client then took it away over there, days into the 30 it was promised for.
            let young = |s: &&String| crate::stamp::stamp_secs(stamp_in(s)).is_some_and(|secs| secs.saturating_mul(1000).saturating_add(HOLD_MS) > now);
            keep.extend(snaps.iter().filter(|s| by(s) == Some(c)).filter(young).cloned());
        }
    }
    let mut todo: Vec<String> = keep.iter().cloned().collect();
    while let Some(s) = todo.pop() {
        // A base no longer there has nothing under it to keep.
        if !snaps.contains(&s) {
            continue;
        }
        let Some(doc) = read_json(&dir.join(format!("{s}.json"))) else {
            keep.extend(snaps.iter().filter(|o| by(o) == by(&s) && when(o) < when(&s)).cloned());
            continue;
        };
        if let Some(b) = doc.get("base").and_then(Value::as_str).map(str::to_string).filter(|b| keep.insert(b.clone())) {
            todo.push(b);
        }
    }
    for s in snaps.iter().filter(|s| !keep.contains(*s)) {
        let _ = std::fs::remove_file(dir.join(format!("{s}.json")));
    }
}

// ---- Snapshots by the clock, and before something is taken out ----

/// A snapshot is taken by the clock when this computer's newest is this old (and its data
/// changed since: `snapshot`). Under a day, so a computer used every morning takes one each day.
const EVERY_SECS: u64 = 20 * 3600;
/// How many days, weeks and months keep their newest snapshot (`kept_by_time`).
const KEEP_DAILY: usize = 7;
const KEEP_WEEKLY: usize = 4;
const KEEP_MONTHLY: usize = 6;
/// How long a snapshot taken before a delete, an import or a restore is kept (`safety`).
const HOLD_MS: u64 = 30 * 86_400_000;

/// The stamp of snapshot `name` (`<stamp>.<computer>`).
fn stamp_in(name: &str) -> &str {
    name.split_once('.').map_or(name, |(s, _)| s)
}

/// Of one computer's snapshots: the newest of each of its `KEEP_DAILY` latest days that have
/// one, of its `KEEP_WEEKLY` latest weeks (Monday to Sunday, UTC) and of its `KEEP_MONTHLY`
/// latest months. Days without a snapshot are not counted: a computer back after a year away
/// still has its last week of work to go back to.
fn kept_by_time(names: &[&String]) -> HashSet<String> {
    let mut newest_first: Vec<&String> = names.to_vec();
    newest_first.sort_by_key(|s| std::cmp::Reverse(when(s)));
    let limits = [KEEP_DAILY, KEEP_WEEKLY, KEEP_MONTHLY];
    let mut seen: [Vec<i64>; 3] = Default::default();
    let mut keep = HashSet::new();
    for s in newest_first {
        let stamp = stamp_in(s);
        let (Some(secs), Some(month)) = (crate::stamp::stamp_secs(stamp), stamp.get(..6).and_then(|m| m.parse::<i64>().ok())) else { continue };
        let day = (secs / 86_400) as i64;
        // 1970-01-01 was a Thursday: three days on, weeks start on a Monday.
        let spans = [day, (day + 3).div_euclid(7), month];
        for i in 0..3 {
            if seen[i].len() < limits[i] && !seen[i].contains(&spans[i]) {
                seen[i].push(spans[i]);
                keep.insert(s.clone());
            }
        }
    }
    keep
}

/// The snapshots an index holds past their turn (`hold`: { name: until, ms }), whose time is not up.
fn holds(index: &Value, now: u64) -> Vec<String> {
    index.get("hold").and_then(Value::as_object).into_iter().flatten().filter(|(_, until)| until.as_u64().is_some_and(|u| u > now)).map(|(n, _)| n.clone()).collect()
}

/// This computer's newest snapshot in `backup\data\`.
fn newest_mine(backup_dir: &Path, data_root: &Path) -> Option<String> {
    let me = read_json(&index_path(data_root)).as_ref().and_then(computer_of)?;
    snapshots(&backup_dir.join(SNAPSHOTS)).into_iter().rev().find(|s| by(s) == Some(me.as_str()))
}

/// Takes a snapshot now, when the user's data changed since this computer's last, and prunes.
/// Returns whether it wrote one.
pub fn take(storage: &Storage, backup_dir: &Path, now: SystemTime) -> Result<bool, String> {
    if !backs_up_data(storage.root()) || storage.read_only().is_some() {
        return Ok(false);
    }
    std::fs::create_dir_all(backup_dir).map_err(|e| e.to_string())?;
    let stamp = settings::backups::free_stamp(backup_dir, &crate::stamp::utc_stamp(now));
    let wrote = snapshot(storage, backup_dir, &stamp)?;
    if wrote {
        let at = now.duration_since(SystemTime::UNIX_EPOCH).map_or_else(|_| now_ms(), |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX));
        prune_at(backup_dir, Some(storage.root()), at);
        // And to the second copy, when the user keeps one elsewhere (mirror.rs).
        crate::mirror::later(storage.root(), backup_dir);
    }
    Ok(wrote)
}

/// The snapshot by the clock: `take`, once this computer's newest is `EVERY_SECS` old (or it has
/// none). Config saves take theirs as before; this one is for the weeks nobody opens Settings,
/// while notes, tasks and rows go on being written.
pub fn scheduled(storage: &Storage, backup_dir: &Path, now: SystemTime) -> Result<bool, String> {
    let secs = now.duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let newest = newest_mine(backup_dir, storage.root()).and_then(|s| crate::stamp::stamp_secs(stamp_in(&s)));
    if newest.is_some_and(|t| secs < t.saturating_add(EVERY_SECS)) {
        return Ok(false);
    }
    take(storage, backup_dir, now)
}

/// Before the host deletes or merges something of the user's (Settings › Data: Delete, Clear,
/// a table's rows; an import; a restore): a snapshot of the data as it is, kept `HOLD_MS`
/// whatever is taken after it, so the step can be taken back from Settings › Backups. When the
/// data did not change since this computer's newest snapshot, that one is what is held. Never
/// stops the caller: one that cannot be taken is said in the log. Returns the snapshot held.
pub fn safety(storage: &Storage, backup_dir: &Path, now: SystemTime) -> Option<String> {
    if !backs_up_data(storage.root()) || storage.read_only().is_some() {
        return None;
    }
    if let Err(e) = take(storage, backup_dir, now) {
        log::error!("cannot back up widget data before changing it: {e}");
    }
    let _turn = INDEX_TURN.lock().unwrap_or_else(|e| e.into_inner());
    let name = newest_mine(backup_dir, storage.root())?;
    let mut index = read_json(&index_path(storage.root()))?;
    let ms = now.duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
    let mut hold: Map<String, Value> = holds(&index, ms).into_iter().filter_map(|n| Some((n.clone(), index["hold"].get(&n)?.clone()))).collect();
    hold.insert(name.clone(), json!(ms + HOLD_MS));
    index["hold"] = Value::Object(hold);
    if let Err(e) = save_index(storage.root(), backup_dir, index) {
        log::warn!("cannot note the data backup to keep: {e}");
    }
    Some(name)
}

/// This computer's snapshots (`data_root`: its data folder), for Settings › Clean up.
pub fn mine(backup_dir: &Path, data_root: &Path) -> Vec<PathBuf> {
    let Some(me) = read_json(&index_path(data_root)).as_ref().and_then(computer_of) else { return Vec::new() };
    let dir = backup_dir.join(SNAPSHOTS);
    snapshots(&dir).into_iter().filter(|s| by(s) == Some(me.as_str())).map(|s| dir.join(format!("{s}.json"))).collect()
}

/// The snapshots not this computer's, for Settings › Clean up: other computers' sharing the
/// config folder, or an earlier install's whose data folder (and id) is gone. Nothing tells a
/// computer still in use from one that is not (one whose data has not changed takes none), so
/// `prune` keeps each one's newest, and they go only when the user deletes them here.
pub fn others(backup_dir: &Path, data_root: &Path) -> Vec<PathBuf> {
    let me = read_json(&index_path(data_root)).as_ref().and_then(computer_of);
    let dir = backup_dir.join(SNAPSHOTS);
    snapshots(&dir).into_iter().filter(|s| by(s) != me.as_deref()).map(|s| dir.join(format!("{s}.json"))).collect()
}

/// Deletes the snapshots `others` lists. Returns how many went.
pub fn drop_others(backup_dir: &Path, data_root: &Path) -> Result<usize, String> {
    let files = others(backup_dir, data_root);
    for f in &files {
        std::fs::remove_file(f).map_err(|e| format!("Cannot delete {}: {e}", f.display()))?;
    }
    Ok(files.len())
}

/// Deletes this computer's snapshots (Settings › Clean up, or asked when the user turns them off):
/// the config folder may be synced, and they stay in it until deleted. Another computer's stay.
/// The index keeps only this computer's id: its next snapshot is whole, and its config backups
/// until then go with none. Returns how many went.
pub fn drop_mine(backup_dir: &Path, data_root: &Path) -> Result<usize, String> {
    let files = mine(backup_dir, data_root);
    for f in &files {
        std::fs::remove_file(f).map_err(|e| format!("Cannot delete {}: {e}", f.display()))?;
    }
    // The index keeps no `hold` either: what it named is gone.
    let _turn = INDEX_TURN.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(me) = read_json(&index_path(data_root)).as_ref().and_then(computer_of) {
        save_index(data_root, backup_dir, json!({ "id": me }))?;
    }
    Ok(files.len())
}

fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

/// Seals the entries of the states `decl` declares sealed (`"sealed": true`), as a snapshot or a
/// bundle carries them: name, key and scope stay, what they hold is sealed with this computer's
/// data key (svc/seal.rs `seal_entry`).
fn seal_sealed(decl: &Map<String, Value>, entries: &mut [Value]) -> Result<(), String> {
    for e in entries.iter_mut() {
        let sealed = e.get("name").and_then(Value::as_str).and_then(|n| decl.get(n)).is_some_and(|d| crate::svc::storage::How::of(d).sealed);
        if sealed {
            crate::svc::seal::seal_entry(e)?;
        }
    }
    Ok(())
}

/// The sum a snapshot carries of its `data`: SHA-256 of it as written.
fn sum_of(data: &Value) -> String {
    crate::import::sha256_hex(&serde_json::to_vec(data).unwrap_or_default())
}

/// Whether a snapshot's `data` is what its `sum` says; one from before sums has none, and holds.
fn sum_holds(doc: &Value) -> bool {
    doc.get("sum").and_then(Value::as_str).is_none_or(|sum| sum == sum_of(&doc["data"]))
}

/// The snapshots in `backup\data\` that cannot be restored: damaged themselves, or building on
/// one that is missing or damaged (`load`). For Settings › Data health.
pub fn damaged(backup_dir: &Path) -> Vec<String> {
    snapshots(&backup_dir.join(SNAPSHOTS)).into_iter().filter(|s| load(backup_dir, s).is_err()).collect()
}

/// This computer's newest snapshot and how many it keeps, for Settings › Data health.
pub fn kept(backup_dir: &Path, data_root: &Path) -> (Option<String>, usize) {
    let list = mine(backup_dir, data_root);
    (newest_mine(backup_dir, data_root), list.len())
}

// ---- Merging a snapshot or a bundle (§9.4) ----

/// How `merge` takes a snapshot's or a bundle's data.
pub struct MergeSpec<'a> {
    /// A `shape: "value"` state that differs takes the incoming value (else this computer's stays).
    pub take: bool,
    /// Places and marks (`kind: "state"`) too, not only the user's own data.
    pub optional: bool,
    /// Only work out what would change.
    pub dry: bool,
    /// A widget's own keys only where this computer has nothing for them (Restore).
    pub only_missing: bool,
    /// Which widget here a widget's own entry goes to: (plugin, its id in the file) → its id
    /// here, or None to leave it out.
    pub widget: &'a dyn Fn(&str, &str) -> Option<String>,
}

/// What a merge wrote of one plugin, for the pages showing it: its states, and each storage key
/// with what it holds now.
pub type Wrote = (String, Vec<Decl>, Vec<(String, Written)>);

/// What a merge changed, or would.
#[derive(Default)]
pub struct Report {
    /// Per plugin and state: { plugin, pluginName, name, label, count, scope, added, updated,
    /// optional (a place or mark) }.
    pub changes: Vec<Value>,
    /// The widgets (plugin, id here) whose own data changed.
    pub widgets: BTreeSet<(String, String)>,
    /// Values at another data version, kept for their widget to bring up to its own: one per
    /// plugin and state, `rows` saying how many keys.
    pub held: Vec<Value>,
    /// Values written by a later version of a plugin than the one installed, left out: as `held`.
    pub newer: Vec<Value>,
    /// Values (`shape: "value"`) that differ, kept as they are here unless `take`.
    pub conflicts: usize,
    /// Entries of places and marks (`kind: "state"`) it holds.
    pub optional: usize,
    /// What it left out or the host refused: one line per plugin and reason, however many
    /// entries it is about (`refused` counts them).
    pub warnings: Vec<String>,
    pub refused: usize,
    /// What was written, for the pages showing it: (plugin, its states, [(storage key, written)]).
    pub written: Vec<Wrote>,
}

impl Report {
    pub fn to_json(&self) -> Value {
        json!({
            "changes": self.changes, "widgets": self.widgets.len(), "held": self.held, "newer": self.newer,
            "conflicts": self.conflicts, "optional": self.optional, "warnings": self.warnings, "refused": self.refused,
        })
    }
}

/// Merges `data` (a snapshot's or a bundle's, by plugin: { plugin?, decl, entries }) into the
/// store (§9.4). An entry must be a state its plugin declares (the installed plugin's, else the
/// declarations that came with it, which then go into its data file for when it is installed),
/// with a key that fits it; never a cache. A widget's own entries go where `spec.widget` says.
pub fn merge(storage: &Storage, plugins: &HashMap<String, Plugin>, data: &Map<String, Value>, spec: &MergeSpec) -> Report {
    let mut r = Report::default();
    // (what was left out and why, how many entries)
    let mut left: Vec<(String, usize)> = Vec::new();
    let mut warn = |text: String| {
        match left.iter_mut().find(|(t, _)| *t == text) {
            Some((_, n)) => *n += 1,
            None => left.push((text, 1)),
        }
    };
    for (p, obj) in data {
        if !plugins::valid_id(p) {
            warn(format!("\"{p}\" is not a widget id; its data was left out"));
            continue;
        }
        let installed = plugins.get(p);
        let pname = installed.map_or(p.clone(), |pl| pl.manifest.name.to_string());
        let decls = match installed {
            Some(pl) => pl.manifest.states().0,
            None => plugins::decls_from_raw(p, obj.get("decl").unwrap_or(&Value::Null)),
        };
        let mut written = Vec::new();
        // What the entries before this one would add to the plugin's store, so a preview refuses
        // what the import would refuse for the quota.
        let mut grown = 0;
        for e in obj.get("entries").and_then(Value::as_array).into_iter().flatten() {
            // A sealed entry is opened with this computer's data key; one sealed with another
            // computer's waits for its recovery key, and is said so.
            let e = &match crate::svc::seal::open_entry(e) {
                Ok(e) => e,
                Err(why) => {
                    warn(format!("{pname}: \"{}\" cannot be opened ({why}); left out", e.get("name").and_then(Value::as_str).unwrap_or("?")));
                    continue;
                }
            };
            let text = |k: &str| e.get(k).and_then(Value::as_str);
            let (Some(name), Some(key)) = (text("name"), text("key")) else { continue };
            let scope = if text("scope") == Some("widget") { Scope::Widget } else { Scope::Plugin };
            let Some(d) = decls.iter().find(|d| d.name == name && d.scope == scope) else {
                warn(format!("{pname}: \"{name}\" is not something it keeps; left out"));
                continue;
            };
            if d.kind == Kind::Cache || key.is_empty() || key.len() > 128 || key.starts_with('@') || !d.matches(key) {
                continue;
            }
            let label = d.label.clone().unwrap_or_else(|| json!(d.name));
            if d.kind == Kind::State {
                r.optional += 1;
                if !spec.optional {
                    continue;
                }
            }
            let skey = match scope {
                Scope::Plugin => key.to_string(),
                Scope::Widget => {
                    let Some(id) = text("widget").filter(|w| crate::config::valid_widget_id(w)).and_then(|w| (spec.widget)(p, w)) else { continue };
                    let skey = format!("@w/{id}/{key}");
                    if spec.only_missing && !storage.get(p, &skey).is_null() {
                        continue;
                    }
                    skey
                }
            };
            let v = e.get("v").and_then(Value::as_u64).filter(|v| (1..=u32::MAX as u64).contains(v)).unwrap_or(1) as u32;
            let at = e.get("at").and_then(Value::as_object).cloned().unwrap_or_default();
            let inc = Incoming { value: e.get("value").cloned().unwrap_or(Value::Null), at, v, gone: None, pos: None };
            let opts = MergeOpts { take: spec.take, newest: installed.map(|_| d.version), dry: spec.dry };
            let about = json!({ "plugin": p, "pluginName": pname, "name": d.name, "label": label, "v": v, "version": d.version });
            let merged = if spec.dry {
                storage.merge_dry(p, &skey, d, &inc, opts, grown).map(|(o, w, n)| {
                    grown += n;
                    (o, w)
                })
            } else {
                storage.merge_entry(p, &skey, d, &inc, opts)
            };
            match merged {
                Ok((Outcome::Merged(c), w)) => {
                    r.conflicts += c.conflicts;
                    if c.added + c.updated > 0 {
                        if let Some(id) = skey.strip_prefix("@w/").and_then(|s| s.split_once('/')).map(|(id, _)| id) {
                            r.widgets.insert((p.clone(), id.to_string()));
                        }
                        let found = r.changes.iter_mut().find(|x| x["plugin"] == *p && x["name"] == d.name && x["scope"] == scope.as_str());
                        match found {
                            Some(x) => {
                                x["added"] = json!(x["added"].as_u64().unwrap_or(0) + c.added as u64);
                                x["updated"] = json!(x["updated"].as_u64().unwrap_or(0) + c.updated as u64);
                            }
                            None => r.changes.push(json!({
                                "plugin": p, "pluginName": pname, "name": d.name, "label": label, "count": d.count,
                                "scope": scope.as_str(), "added": c.added, "updated": c.updated, "optional": d.kind == Kind::State,
                            })),
                        }
                    }
                    written.extend(w.map(|w| (skey, w)));
                }
                Ok((Outcome::Held, _)) => once(&mut r.held, about),
                Ok((Outcome::TooNew, _)) => once(&mut r.newer, about),
                Err(err) => warn(format!("{pname}: {}; left out", err.message.trim_end_matches('.'))),
            }
        }
        if !written.is_empty() {
            r.written.push((p.clone(), decls, written));
        }
    }
    r.refused = left.iter().map(|(_, n)| n).sum();
    r.warnings = left.into_iter().map(|(t, n)| if n == 1 { format!("{t}.") } else { format!("{t} ({n} rows).") }).collect();
    r
}

/// Which widget here a widget's own entry of a snapshot goes to on Restore (settings/backups.rs): one of
/// the backup's (`of`), but not one the trash held, which gets back what it stored there
/// (`Storage::restore_widget`), not the snapshot's: what the user deleted of it before removing
/// it stays deleted, as the question before Restore says (§8.8).
pub fn restored_widget<'a>(of: &'a HashSet<(String, String)>, trashed: &'a HashSet<(String, String)>) -> impl Fn(&str, &str) -> Option<String> + 'a {
    move |p, w| {
        let key = (p.to_string(), w.to_string());
        (of.contains(&key) && !trashed.contains(&key)).then(|| w.to_string())
    }
}

/// One line per plugin and state, however many keys or widgets of it there are: `rows` counts them.
fn once(list: &mut Vec<Value>, mut about: Value) {
    match list.iter_mut().find(|x| x["plugin"] == about["plugin"] && x["name"] == about["name"]) {
        Some(x) => x["rows"] = json!(x["rows"].as_u64().unwrap_or(1) + 1),
        None => {
            about["rows"] = json!(1);
            list.push(about);
        }
    }
}

/// Tells the pages showing what a merge wrote (by the host: they take it whatever its revision).
pub fn tell(app: &AppHandle, r: &Report) {
    for (p, decls, written) in &r.written {
        crate::bridge::tell_host(app, p, decls, written);
    }
}

// ---- Bundles (§8.8) ----

/// A bundle as import.rs stages it.
#[derive(Debug, Clone)]
pub struct Bundle {
    /// glyx.yml as it was, word for word; none in a bundle of a few rows.
    pub config: Option<String>,
    pub data: Map<String, Value>,
    pub exported: Option<String>,
    pub app: Option<String>,
}

pub fn is_bundle(v: &Value) -> bool {
    v.get("format").and_then(Value::as_str) == Some(BUNDLE_FORMAT)
}

/// Reads a bundle; data it does not understand is left to `merge`, which checks each entry.
pub fn parse_bundle(v: Value) -> Result<Bundle, String> {
    if !is_bundle(&v) {
        return Err("This is not a Glyx data file.".into());
    }
    if v.get("version").and_then(Value::as_u64) != Some(1) {
        return Err("This data file was made by a newer Glyx. Update Glyx to import it.".into());
    }
    let data = v.get("data").and_then(Value::as_object).cloned().unwrap_or_default();
    let config = v.get("config").and_then(Value::as_str).filter(|c| !c.trim().is_empty()).map(str::to_string);
    if data.is_empty() && config.is_none() {
        return Err("This data file holds nothing to import.".into());
    }
    let text = |k: &str| v.get(k).and_then(Value::as_str).map(str::to_string);
    Ok(Bundle { config, data, exported: text("exported"), app: text("app") })
}

/// A bundle of the user's data of every plugin (`state`: and the places and marks, marked
/// `optional`), by stable id, with glyx.yml word for word; never a cache, a secret or `state\`.
/// `only` limits it to some keys ((plugin, storage key)), without the config.
pub fn bundle(storage: &Storage, plugins: &HashMap<String, Plugin>, config: Option<String>, state: bool, only: Option<&[(String, String)]>) -> Value {
    let kinds: &[Kind] = if state { &[Kind::User, Kind::State] } else { &[Kind::User] };
    let data: Map<String, Value> = storage
        .export(kinds, only)
        .into_iter()
        .map(|(p, mut e)| {
            // Sealed states stay sealed in the file (svc/seal.rs): the computer that imports it
            // needs this one's recovery key. One that cannot be sealed is left out, never written
            // in the clear.
            if let Err(why) = seal_sealed(&e.decl, &mut e.entries) {
                log::error!("{p}: sealed data left out of the export: {why}");
                e.entries.retain(|x| !x.get("name").and_then(Value::as_str).and_then(|n| e.decl.get(n)).is_some_and(|d| crate::svc::storage::How::of(d).sealed) || x.get(crate::svc::seal::SEALED_FIELD).is_some());
            }
            let mut o = json!({ "decl": e.decl, "entries": e.entries });
            if let Some(pl) = plugins.get(&p) {
                o["plugin"] = json!(pl.manifest.version);
            }
            (p, o)
        })
        .collect();
    json!({
        "format": BUNDLE_FORMAT, "version": 1, "exported": crate::stamp::iso_utc(SystemTime::now()),
        "app": env!("CARGO_PKG_VERSION"), "config": config, "data": data,
    })
}

/// Writes a bundle of the user's data where the user picks (Settings › Data & backups › Export…,
/// or one row's Export): `state` adds the places and marks; `only` ([{ plugin, key }], storage
/// keys) makes it a bundle of those rows, without glyx.yml. Returns where it went, or null when
/// the user cancelled.
#[tauri::command]
pub async fn data_export(app: AppHandle, state: Option<bool>, only: Option<Vec<Value>>) -> CallResult<Option<String>> {
    use tauri_plugin_dialog::DialogExt as _;
    let only: Option<Vec<(String, String)>> = only.map(|o| {
        o.iter().filter_map(|x| Some((x.get("plugin")?.as_str()?.to_string(), x.get("key")?.as_str()?.to_string()))).collect()
    });
    let doc = {
        let s = app.state::<AppState>();
        let rt = s.runtime.read().unwrap();
        let config = if only.is_some() { None } else { std::fs::read_to_string(&rt.config_path).ok() };
        bundle(&s.storage, &rt.plugins, config, state.unwrap_or(false), only.as_deref())
    };
    if doc["data"].as_object().is_none_or(|d| d.is_empty()) && only.is_some() {
        return Err(CallError::bad_args("there is nothing of yours in that row to export"));
    }
    let day = crate::stamp::iso_utc(SystemTime::now()).get(..10).unwrap_or("").to_string();
    let file = format!("glyx-data-{day}.glyx.json");
    let dialog = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        dialog.dialog().file().set_title("Export your Glyx data").add_filter("Glyx data", &["json"]).set_file_name(&file).blocking_save_file()
    })
    .await
    .or_internal()?;
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
    let text = serde_json::to_string_pretty(&doc).or_internal()? + "\n";
    std::fs::write(&path, text).map_err(|e| CallError::internal(format!("Cannot write {}: {e}", path.display())))?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Settings › Data & backups › Import…: a file the user picks goes through the same import as a
/// file dropped on the window (import.rs), which shows what it would change. False when cancelled.
#[tauri::command]
pub async fn data_import_pick(app: AppHandle) -> CallResult<bool> {
    use tauri_plugin_dialog::DialogExt as _;
    let dialog = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        dialog.dialog().file().set_title("Import into Glyx").add_filter("Glyx data, templates and widgets", &["json", "yml", "yaml", "zip"]).blocking_pick_file()
    })
    .await
    .or_internal()?;
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else { return Ok(false) };
    crate::import::open_file(&app, &path);
    Ok(true)
}

/// Reads, or with `on` sets, whether the user's data is backed up with the config. READ_ONLY
/// while the data folder, which keeps the setting, takes no writes.
#[tauri::command(async)]
pub fn data_backup(state: State<'_, AppState>, on: Option<bool>) -> CallResult<bool> {
    let root = &state.paths.data_root;
    if let Some(on) = on {
        if let Some(why) = state.storage.read_only() {
            return Err(CallError::new(Code::ReadOnly, why));
        }
        crate::prefs::update(root, |prefs| {
            prefs.insert("backupData".into(), json!(on));
        });
    }
    Ok(backs_up_data(root))
}

/// The data backups in `backup\data\`, newest first, for Settings › Backups: [{ name, stamp, at
/// (seconds), own (this computer's), size, held (kept until, ms: taken before a delete, an import
/// or a restore) }]. One that builds on others (`base`) restores with them.
#[tauri::command(async)]
pub fn data_backups(state: State<'_, AppState>) -> Vec<Value> {
    let backup_dir = state.paths.config_dir.join("backup");
    let dir = backup_dir.join(SNAPSHOTS);
    let index = read_json(&index_path(&state.paths.data_root)).unwrap_or(Value::Null);
    let me = computer_of(&index);
    let held: HashSet<String> = holds(&index, now_ms()).into_iter().collect();
    snapshots(&dir)
        .into_iter()
        .rev()
        .map(|s| {
            let size = std::fs::metadata(dir.join(format!("{s}.json"))).map_or(0, |m| m.len());
            let until = held.contains(&s).then(|| index["hold"][&s].clone());
            let ok = load(&backup_dir, &s).is_ok();
            json!({ "name": s, "stamp": stamp_in(&s), "at": crate::stamp::stamp_secs(stamp_in(&s)), "own": by(&s) == me.as_deref(), "size": size, "held": until, "ok": ok })
        })
        .collect()
}

/// What data backup `name` holds, when it is one of the listing's.
fn listed(backup_dir: &Path, name: &str) -> CallResult<Map<String, Value>> {
    if !snapshots(&backup_dir.join(SNAPSHOTS)).iter().any(|s| s == name) {
        return Err(CallError::bad_args("no such data backup"));
    }
    load(backup_dir, name).map_err(|e| CallError::new(Code::Invalid, e))
}

/// This computer's newest data backup, whole (the ones it builds on applied): its stamp and
/// what it holds, by plugin. For the snapshot sent to the sync place (svc/sync/service.rs).
pub fn newest_whole(backup_dir: &Path, data_root: &Path) -> Option<(String, Map<String, Value>)> {
    let newest = mine(backup_dir, data_root).into_iter().filter_map(|p| p.file_stem().map(|s| s.to_string_lossy().into_owned())).max_by_key(|s| when(s))?;
    let data = load(backup_dir, &newest).ok()?;
    Some((stamp_in(&newest).to_string(), data))
}

/// `restore_data` for data from elsewhere (a snapshot at the sync place): merged as a data
/// backup is, after this computer's data is kept as a backup of its own (`safety`, named in
/// `kept`), unless `dry`.
pub fn restore_from(app: &AppHandle, state: &AppState, data: &Map<String, Value>, take: bool, dry: bool) -> CallResult<Value> {
    if dry {
        return Ok(restore_data(state, data, take, true).to_json());
    }
    if let Some(why) = state.storage.read_only() {
        return Err(CallError::new(Code::ReadOnly, why));
    }
    let kept = safety(&state.storage, &state.paths.config_dir.join("backup"), SystemTime::now());
    let report = restore_data(state, data, take, false);
    tell(app, &report);
    let mut out = report.to_json();
    out["kept"] = json!(kept);
    Ok(out)
}

/// Merges data backup `data` into the store, or with `dry` says what that would change. A
/// widget's own data goes to the widget of that id on the dashboard now; without `take`, only
/// where it has none.
fn restore_data(state: &AppState, data: &Map<String, Value>, take: bool, dry: bool) -> Report {
    let rt = state.runtime.read().unwrap();
    let on: HashSet<(String, String)> = settings::widget_keys(&rt).into_iter().map(|w| (w.plugin, w.id)).collect();
    let widget = |p: &str, w: &str| on.contains(&(p.to_string(), w.to_string())).then(|| w.to_string());
    let spec = MergeSpec { take, optional: false, dry, only_missing: !take, widget: &widget };
    merge(&state.storage, &rt.plugins, data, &spec)
}

/// What restoring data backup `name` alone would change (backup::Report), glyx.yml left as it is.
#[tauri::command(async)]
pub fn data_restore_preview(state: State<'_, AppState>, name: String, take: Option<bool>) -> CallResult<Value> {
    let data = listed(&state.paths.config_dir.join("backup"), &name)?;
    Ok(restore_data(&state, &data, take.unwrap_or(false), true).to_json())
}

/// Restores data backup `name` alone: merged into the data as it is (§9.4: nothing is taken
/// out; with `take`, a single value that differs becomes the backup's). The data from before is
/// kept as a backup of its own first (`safety`), named in `kept`.
#[tauri::command(async)]
pub fn data_restore(app: AppHandle, state: State<'_, AppState>, name: String, take: Option<bool>) -> CallResult<Value> {
    if let Some(why) = state.storage.read_only() {
        return Err(CallError::new(Code::ReadOnly, why));
    }
    let backup_dir = state.paths.config_dir.join("backup");
    let data = listed(&backup_dir, &name)?;
    let kept = safety(&state.storage, &backup_dir, SystemTime::now());
    let report = restore_data(&state, &data, take.unwrap_or(false), false);
    tell(&app, &report);
    let mut out = report.to_json();
    out["kept"] = json!(kept);
    Ok(out)
}

/// Settings › Data backups › Back up now: `take`, whatever the clock says. False when nothing of
/// the user's changed since this computer's newest, or the backups are turned off.
#[tauri::command(async)]
pub fn data_backup_now(state: State<'_, AppState>) -> CallResult<bool> {
    if let Some(why) = state.storage.read_only() {
        return Err(CallError::new(Code::ReadOnly, why));
    }
    take(&state.storage, &state.paths.config_dir.join("backup"), SystemTime::now()).or_internal()
}

// ---- Old ids: `formerly` (§4.7) ----

/// The plugins that take over the data of old id `from`: each installed one that may name it.
fn claimants(plugins: &HashMap<String, Plugin>, from: &str) -> Vec<String> {
    plugins.values().filter(|p| p.manifest.formerly_ids().iter().any(|f| f == from)).map(|p| p.manifest.id.clone()).collect()
}

/// After every plugin scan: a built-in plugin seen for the first time takes over the data of the
/// ids it had before (`formerly`); another plugin waits for the user (`pending`, `data_adopt`).
/// An old id that is installed itself still uses its file. Returns warnings for Diagnostics.
pub fn adopt_formerly(storage: &Storage, plugins: &HashMap<String, Plugin>) -> Vec<String> {
    let mut out = Vec::new();
    // Tried again at the first scan once the data folder takes writes (locations.rs).
    if storage.read_only().is_some() {
        return out;
    }
    for p in plugins.values().filter(|p| p.manifest.builtin_id()) {
        for from in p.manifest.formerly_ids().iter().filter(|f| !plugins.contains_key(*f)) {
            match storage.adopt(&p.manifest.id, from, &p.manifest.states().0, &claimants(plugins, from)) {
                Err(e) => out.push(format!("{}: cannot take over the data of {from}: {}", p.manifest.name, e.message)),
                Ok(Some(a)) if !a.left.is_empty() => out.push(format!(
                    "{}: kept its own {} and left the data of {from} there (data/{from}.json)",
                    p.manifest.name,
                    a.left.join(", ")
                )),
                Ok(_) => {}
            }
        }
    }
    out
}

/// Plugins not built in that would take over the data of an id they had before, which the user
/// has not allowed yet: [{ plugin, name, from }], for Diagnostics.
pub fn pending(storage: &Storage, plugins: &HashMap<String, Plugin>) -> Vec<Value> {
    let mut out = Vec::new();
    for p in plugins.values().filter(|p| !p.manifest.builtin_id()) {
        for from in p.manifest.formerly_ids().iter().filter(|f| !plugins.contains_key(*f)) {
            if storage.adopted_by(from).is_some_and(|by| !by.contains(&p.manifest.id)) {
                out.push(json!({ "plugin": p.manifest.id, "name": p.manifest.name, "from": from }));
            }
        }
    }
    out
}

/// The user allowed `plugin`, not built in, to take over the data of `from`, an id it had before
/// (Diagnostics). Returns how many keys it took, the keys it left in the old file (its own value
/// differs, or it could not take them: `Storage::adopt`) and the widgets to reload, which may
/// hold the data they read.
#[tauri::command(async)]
pub fn data_adopt(state: State<'_, AppState>, plugin: String, from: String) -> CallResult<Value> {
    let (decls, all, widgets) = {
        let rt = state.runtime.read().unwrap();
        let p = rt.plugins.get(&plugin).ok_or_else(|| CallError::bad_args("that widget is not installed"))?;
        if !p.manifest.formerly_ids().contains(&from) || rt.plugins.contains_key(&from) {
            return Err(CallError::bad_args(format!("{plugin} cannot take over the data of {from}")));
        }
        let widgets: Vec<String> = rt.instances.iter().filter(|(_, i)| i.plugin_id == plugin).map(|(id, _)| id.clone()).collect();
        (p.manifest.states().0, claimants(&rt.plugins, &from), widgets)
    };
    let a = state.storage.adopt(&plugin, &from, &decls, &all)?.unwrap_or_default();
    Ok(json!({ "copied": a.copied, "left": a.left, "reload": widgets }))
}

// ---- Old keys: `obsolete` (§4.7, §9.3) ----

/// Removes the keys each installed plugin lists as `obsolete` (Storage::sweep_obsolete says when
/// one may go). Returns how many went. Not while glyx.yml is not what the user made (it does not
/// read, or it is the sample written because none was found): the dashboard would look empty,
/// and every widget's old keys look like a removed widget's.
pub fn sweep(state: &AppState) -> usize {
    // (plugin, its states, its obsolete patterns, its widgets on the dashboard)
    type Job = (String, Vec<Decl>, Vec<String>, Vec<String>);
    let jobs: Vec<Job> = {
        let rt = state.runtime.read().unwrap();
        if !dashboard_known(&rt) {
            return 0;
        }
        let placed = settings::widget_keys(&rt);
        rt.plugins
            .values()
            .filter_map(|p| {
                let patterns = p.manifest.obsolete_patterns().0;
                (!patterns.is_empty()).then(|| (p.manifest.id.clone(), p.manifest.states().0, patterns, sweep_on(&placed, &p.manifest)))
            })
            .collect()
    };
    jobs.iter().map(|(p, decls, patterns, on)| state.storage.sweep_obsolete(p, decls, patterns, on, now_ms()).len()).sum()
}

/// The ids whose widget keys of installed plugin `m` are in use for the sweep (its `on`): its
/// widgets on the dashboard, and for a mini app with a card its own instance (`@app:<plugin>`,
/// docs/extension-kinds.md §3.6), whose keys wait for their migration as a card's do, opened
/// lately or not; Settings › Data counts them in use the same way (settings/data.rs).
fn sweep_on(placed: &[settings::Placed], m: &plugins::Manifest) -> Vec<String> {
    let mut on: Vec<String> = placed.iter().filter(|w| w.plugin == m.id).map(|w| w.id.clone()).collect();
    if m.app_card("").is_some() {
        on.push(crate::config::app_id(&m.id));
    }
    on
}

/// Whether the dashboard in effect is the user's: glyx.yml read without an error, and not the
/// sample Glyx writes when it finds none.
fn dashboard_known(rt: &crate::state::Runtime) -> bool {
    rt.error.is_none() && std::fs::read_to_string(&rt.config_path).is_ok_and(|t| t != crate::config::SAMPLE)
}

/// A plugin, its states, and the keys of them a sweep changed with what their pages are told.
pub type Cut = (String, Vec<Decl>, Vec<(String, Written)>);

/// The daily cut of the installed plugins' states by `maxAge` and `max` (Storage::expire,
/// docs/widget-data.md §5.3.6): what each plugin's pages are told, with its states.
pub fn expire(state: &AppState, now: u64) -> Vec<Cut> {
    let jobs: Vec<(String, Vec<Decl>)> = state.runtime.read().unwrap().plugins.values().map(|p| (p.manifest.id.clone(), p.manifest.states().0)).collect();
    jobs.into_iter()
        .filter_map(|(plugin, decls)| {
            let cut = state.storage.expire(&plugin, &decls, now);
            (!cut.is_empty()).then_some((plugin, decls, cut))
        })
        .collect()
}

/// The daily sweep: a minute after Glyx starts, then every 24 hours while it runs. Both skip a
/// data folder that is read-only.
pub fn start(app: AppHandle) {
    let _ = std::thread::Builder::new().name("glyx-sweep".into()).spawn(move || {
        std::thread::sleep(Duration::from_secs(60));
        loop {
            let state = app.state::<AppState>();
            let n = sweep(&state);
            if n > 0 {
                log::info!("removed {n} key(s) widgets no longer use");
            }
            // Pages showing a state that was cut take the new value.
            for (plugin, decls, cut) in expire(&state, now_ms()) {
                crate::bridge::tell_host(&app, &plugin, &decls, &cut);
            }
            // The snapshot by the clock is looked at every hour of the day that follows: a
            // computer asleep at the hour a day is over takes it soon after it wakes.
            // A key is written in the form its state declares when it next changes; the ones
            // nothing changed since a plugin declared another are brought over now (pack.rs).
            if state.storage.read_only().is_none() {
                for plugin in state.storage.plugins() {
                    if let Err(e) = state.storage.repack(&plugin) {
                        log::warn!("{plugin}: cannot bring its data to the form it declares: {}", e.message);
                    }
                }
            }
            for _ in 0..24 {
                let backup_dir = state.paths.config_dir.join("backup");
                match scheduled(&state.storage, &backup_dir, SystemTime::now()) {
                    Ok(true) => log::info!("backed up the user's data"),
                    Ok(false) => {}
                    Err(e) => log::error!("cannot back up widget data: {e}"),
                }
                std::thread::sleep(Duration::from_secs(3600));
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::svc::storage::{Op, Write, At};

    const TODO: &str = "glyx.todo";
    const WORDS: &str = "cleon.vocab";

    /// A folder of its own, removed when the test ends.
    struct Temp(std::path::PathBuf);
    impl Temp {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("glyx-backup-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Temp(dir)
        }
        fn backup(&self) -> std::path::PathBuf {
            self.0.join("backup")
        }
        fn storage(&self, name: &str) -> Storage {
            let s = Storage::new(self.0.join(name));
            s.declare(HashMap::from([(TODO.to_string(), todo_decls()), (WORDS.to_string(), word_decls())]));
            s
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn todo_raw() -> Value {
        json!({
            "items": { "scope": "plugin", "kind": "user", "shape": "list", "key": "todo:*", "label": "Tasks", "count": "{n} tasks" },
            "note": { "scope": "widget", "kind": "user" },
            "pinned": { "scope": "widget", "kind": "user" },
            "seen": { "scope": "plugin", "kind": "state", "shape": "map" }
        })
    }
    fn todo_decls() -> Vec<Decl> {
        plugins::decls_from_raw(TODO, &todo_raw())
    }
    fn word_decls() -> Vec<Decl> {
        plugins::decls_from_raw(WORDS, &json!({ "known": { "scope": "plugin", "kind": "user", "shape": "set", "key": "known:*", "count": "{n} words known" } }))
    }
    fn decl(decls: &[Decl], name: &str) -> Decl {
        decls.iter().find(|d| d.name == name).unwrap().clone()
    }
    fn installed() -> HashMap<String, Plugin> {
        let todo: plugins::Manifest = serde_json::from_value(json!({
            "id": TODO, "name": "To-do", "version": "1.2.0", "apiVersion": 2, "permissions": { "storage": true }, "state": todo_raw()
        }))
        .unwrap();
        HashMap::from([(TODO.to_string(), Plugin::new(todo, Default::default()))])
    }
    fn insert(id: &str) -> Write {
        Write::Ops { ops: vec![Op::Insert { item: json!({ "id": id }), at: At::End }], default: None }
    }
    fn files(dir: &Path) -> Vec<String> {
        let mut out: Vec<String> = std::fs::read_dir(dir).map(|rd| rd.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect()).unwrap_or_default();
        out.sort();
        out
    }
    /// The id of the computer whose data folder `s` has.
    fn me(s: &Storage) -> String {
        computer_of(&read_json(&index_path(s.root())).unwrap()).unwrap()
    }
    /// That computer's snapshot taken at `stamp`: its name.
    fn snap(s: &Storage, stamp: &str) -> String {
        format!("{stamp}.{}", me(s))
    }
    /// The stamps of the snapshots in `backup\data\`, whichever computer's, oldest first.
    fn stamps(backup: &Path) -> Vec<String> {
        snapshots(&backup.join("data")).iter().map(|n| n.split_once('.').unwrap().0.to_string()).collect()
    }
    /// The stamp of the snapshot config backup `name` goes with on the computer of `s`.
    fn pair(backup: &Path, s: &Storage, name: &str) -> Option<String> {
        paired(backup, s.root(), name).map(|n| n.split_once('.').unwrap().0.to_string())
    }

    #[test]
    fn snapshots_by_the_clock_and_before_a_delete() {
        let t = Temp::new("clock");
        let s = t.storage("root");
        let items = decl(&todo_decls(), "items");
        let at = |stamp: &str| SystemTime::UNIX_EPOCH + Duration::from_secs(crate::stamp::stamp_secs(stamp).unwrap());
        // Nothing of the user's: none. Then one, with no config save anywhere near.
        assert!(!scheduled(&s, &t.backup(), at("20261101-090000")).unwrap());
        s.state_write(TODO, None, "todo:Home", &items, insert("a"), 1).unwrap();
        assert!(scheduled(&s, &t.backup(), at("20261101-090100")).unwrap());
        // Changed again within the day: not yet. A day on: taken.
        s.state_write(TODO, None, "todo:Home", &items, insert("b"), 1).unwrap();
        assert!(!scheduled(&s, &t.backup(), at("20261101-150000")).unwrap());
        assert!(scheduled(&s, &t.backup(), at("20261102-090100")).unwrap());
        // Nothing changed since: none, however long.
        assert!(!scheduled(&s, &t.backup(), at("20261109-090100")).unwrap());
        assert_eq!(stamps(&t.backup()), ["20261101-090100", "20261102-090100"]);
        // Before a delete: the data as it is, whatever the clock says, and held.
        s.state_write(TODO, None, "todo:Home", &items, insert("c"), 1).unwrap();
        let held = safety(&s, &t.backup(), at("20261109-100000")).unwrap();
        assert_eq!(held, snap(&s, "20261109-100000"));
        assert_eq!(load(&t.backup(), &held).unwrap()[TODO]["entries"][0]["value"], json!([{ "id": "a" }, { "id": "b" }, { "id": "c" }]));
        // Nothing changed since the newest: that one is held, and no other is written.
        assert_eq!(safety(&s, &t.backup(), at("20261109-100500")).unwrap(), held);
        // Two more on the same day: the held one is neither the day's newest nor a config
        // backup's, and stays all the same; the one between them goes.
        for (id, stamp) in [("d", "20261109-110000"), ("e", "20261109-120000")] {
            s.state_write(TODO, None, "todo:Home", &items, insert(id), 1).unwrap();
            assert!(take(&s, &t.backup(), at(stamp)).unwrap());
        }
        assert_eq!(stamps(&t.backup()), ["20261101-090100", "20261102-090100", "20261109-100000", "20261109-120000"]);
        // A prune that does not know the data folder (a restore, a dashboard from sync) takes
        // none of them: the hold is in that folder's index.
        prune(&t.backup(), None);
        assert_eq!(stamps(&t.backup()), ["20261101-090100", "20261102-090100", "20261109-100000", "20261109-120000"]);
        // Its time up, it goes with the next pruning.
        let mut index = read_json(&index_path(s.root())).unwrap();
        index["hold"][&held] = json!(1);
        save_index(s.root(), &t.backup(), index).unwrap();
        prune(&t.backup(), Some(s.root()));
        assert_eq!(stamps(&t.backup()), ["20261101-090100", "20261102-090100", "20261109-120000"]);
        // Another computer on the same config folder holds none of this one's copies in its own
        // index: it leaves those young enough to be held here, and prunes them once they are not.
        index = read_json(&index_path(s.root())).unwrap();
        s.state_write(TODO, None, "todo:Home", &items, insert("g"), 1).unwrap();
        let again = safety(&s, &t.backup(), at("20261110-100000")).unwrap();
        s.state_write(TODO, None, "todo:Home", &items, insert("h"), 1).unwrap();
        assert!(take(&s, &t.backup(), at("20261110-110000")).unwrap());
        let other = t.storage("other");
        let ms = |stamp: &str| crate::stamp::stamp_secs(stamp).unwrap() * 1000;
        prune_at(&t.backup(), Some(other.root()), ms("20261111-090000"));
        assert!(stamps(&t.backup()).contains(&"20261110-100000".to_string()), "held on the computer that took it: {again}");
        prune_at(&t.backup(), Some(other.root()), ms("20261220-090000"));
        assert!(!stamps(&t.backup()).contains(&"20261110-100000".to_string()));
        // This computer's index damaged: nothing of anyone's is pruned until it reads again.
        let before = stamps(&t.backup());
        std::fs::write(index_path(s.root()), "{ not json").unwrap();
        s.state_write(TODO, None, "todo:Home", &items, insert("i"), 1).unwrap();
        prune_at(&t.backup(), Some(s.root()), ms("20270301-090000"));
        assert_eq!(stamps(&t.backup()), before);
        save_index(s.root(), &t.backup(), index).unwrap();
        // Turned off in Settings: none of either.
        crate::prefs::write(s.root(), &json!({ "backupData": false }).as_object().unwrap().clone());
        s.state_write(TODO, None, "todo:Home", &items, insert("f"), 1).unwrap();
        assert!(!scheduled(&s, &t.backup(), at("20261201-090000")).unwrap());
        assert!(safety(&s, &t.backup(), at("20261201-090000")).is_none());
    }

    #[test]
    fn sealed_states_stay_sealed_in_backups_and_bundles() {
        let t = Temp::new("sealed");
        let raw = json!({ "codes": { "scope": "plugin", "kind": "user", "shape": "map", "sealed": true }, "items": { "scope": "plugin", "kind": "user", "shape": "list", "key": "todo:*" } });
        let decls = plugins::decls_from_raw(TODO, &raw);
        let open = |name: &str| {
            let s = Storage::new(t.0.join(name));
            s.declare(HashMap::from([(TODO.to_string(), decls.clone())]));
            s
        };
        let s = open("root");
        s.state_write(TODO, None, "codes", &decl(&decls, "codes"), Write::Set(json!({ "bank": "JBSWY3DPEHPK3PXP" })), 1).unwrap();
        s.state_write(TODO, None, "todo:Home", &decl(&decls, "items"), insert("a"), 1).unwrap();
        assert!(snapshot(&s, &t.backup(), "20261101-090100").unwrap());
        let name = snap(&s, "20261101-090100");
        let file = std::fs::read_to_string(t.backup().join("data").join(format!("{name}.json"))).unwrap();
        // The task is readable, the codes are not; the entry still says what it is.
        assert!(file.contains(r#"{"id":"a"}"#) && !file.contains("JBSWY3DPEHPK3PXP") && file.contains(r#""name":"codes""#), "{file}");
        let manifest: plugins::Manifest = serde_json::from_value(json!({ "id": TODO, "name": "To-do", "version": "1.2.0", "apiVersion": 2, "permissions": { "storage": true }, "state": raw })).unwrap();
        let installed = HashMap::from([(TODO.to_string(), Plugin::new(manifest, Default::default()))]);
        let none = |_: &str, _: &str| None;
        let spec = MergeSpec { take: true, optional: false, dry: false, only_missing: false, widget: &none };
        // A bundle carries it the same way.
        let b = bundle(&s, &installed, None, false, None);
        assert!(!b.to_string().contains("JBSWY3DPEHPK3PXP") && b["data"][TODO]["entries"].as_array().unwrap().iter().any(|e| e.get("sealed").is_some()));
        // Restored on a computer with the key (this one, its data folder lost): both come back.
        let fresh = open("fresh");
        let r = merge(&fresh, &installed, &load(&t.backup(), &name).unwrap(), &spec);
        assert!(r.warnings.is_empty(), "{:?}", r.warnings);
        assert_eq!(fresh.get(TODO, "codes"), json!({ "bank": "JBSWY3DPEHPK3PXP" }));
        assert_eq!(fresh.get(TODO, "todo:Home"), json!([{ "id": "a" }]));
        // On one without it: the sealed entry is left out and said, the rest restores.
        let mine = crate::svc::seal::TEST_KEY.with(|k| k.borrow_mut().take());
        let other = open("other");
        let r = merge(&other, &installed, &load(&t.backup(), &name).unwrap(), &spec);
        crate::svc::seal::TEST_KEY.with(|k| *k.borrow_mut() = mine);
        assert!(r.warnings.len() == 1 && r.warnings[0].contains("recovery key"), "{:?}", r.warnings);
        assert_eq!((other.get(TODO, "codes"), other.get(TODO, "todo:Home")), (Value::Null, json!([{ "id": "a" }])));
    }

    /// The index of this computer's snapshots there but damaged: no snapshot, rather than one
    /// under a new computer id with the holds and gaps forgotten. Mended, they go on.
    #[test]
    fn a_damaged_index_takes_no_snapshot_under_a_new_name() {
        let t = Temp::new("index");
        let s = t.storage("root");
        let items = decl(&todo_decls(), "items");
        s.state_write(TODO, None, "todo:Home", &items, insert("a"), 1).unwrap();
        assert!(snapshot(&s, &t.backup(), "20261101-090100").unwrap());
        let text = std::fs::read(index_path(s.root())).unwrap();
        std::fs::write(index_path(s.root()), &text[..text.len() / 2]).unwrap();
        s.state_write(TODO, None, "todo:Home", &items, insert("b"), 1).unwrap();
        assert!(snapshot(&s, &t.backup(), "20261101-090200").unwrap_err().contains("damaged"));
        assert_eq!(stamps(&t.backup()), ["20261101-090100"]);
        std::fs::write(index_path(s.root()), &text).unwrap();
        assert!(snapshot(&s, &t.backup(), "20261101-090200").unwrap());
        assert_eq!(by(&snap(&s, "20261101-090200")), by(&snap(&s, "20261101-090100")), "the same computer's");
    }

    #[test]
    fn a_snapshot_changed_since_it_was_written_is_not_restored() {
        let t = Temp::new("sum");
        let s = t.storage("root");
        let items = decl(&todo_decls(), "items");
        s.state_write(TODO, None, "todo:Home", &items, insert("a"), 1).unwrap();
        assert!(snapshot(&s, &t.backup(), "20261101-090100").unwrap());
        let name = snap(&s, "20261101-090100");
        let file = t.backup().join("data").join(format!("{name}.json"));
        assert!(load(&t.backup(), &name).is_ok() && damaged(&t.backup()).is_empty());
        // Still JSON, but not what was written: a task's id changed on the way.
        let text = std::fs::read_to_string(&file).unwrap();
        assert!(text.contains(r#"{"id":"a"}"#), "{text}");
        std::fs::write(&file, text.replace(r#"{"id":"a"}"#, r#"{"id":"z"}"#)).unwrap();
        assert!(load(&t.backup(), &name).unwrap_err().contains("damaged"));
        assert_eq!(damaged(&t.backup()), std::slice::from_ref(&name));
        // One from before sums were written has none, and restores as before.
        let mut doc: Value = serde_json::from_str(&text).unwrap();
        doc.as_object_mut().unwrap().remove("sum");
        std::fs::write(&file, doc.to_string()).unwrap();
        assert!(load(&t.backup(), &name).is_ok());
    }

    #[test]
    fn days_weeks_and_months_keep_their_newest() {
        let name = |stamp: &str| format!("{stamp}.aa");
        // Two a day for ten days of November, one a month back to January, one of last year.
        let mut all: Vec<String> = (10..20).flat_map(|d| [name(&format!("202611{d}-080000")), name(&format!("202611{d}-200000"))]).collect();
        all.extend((1..=10).map(|m| name(&format!("2026{m:02}15-120000"))));
        all.push(name("20251215-120000"));
        let kept = kept_by_time(&all.iter().collect::<Vec<_>>());
        let mut kept: Vec<&str> = kept.iter().map(|s| stamp_in(s)).collect();
        kept.sort();
        assert_eq!(
            kept,
            [
                // Months: November is the newest's; five more before it.
                "20260615-120000", "20260715-120000", "20260815-120000", "20260915-120000",
                // Weeks: 2026-11-19 is a Thursday; its week, and the three before it that have one
                // (Sunday the 15th, 15 October, 15 September).
                "20261015-120000",
                // Days: the evening one of each of the last seven, the 15th among them.
                "20261113-200000", "20261114-200000", "20261115-200000", "20261116-200000", "20261117-200000", "20261118-200000", "20261119-200000",
            ]
        );
    }

    #[test]
    fn snapshot_only_on_rev_change() {
        let t = Temp::new("snap");
        let s = t.storage("root");
        let (items, seen) = (decl(&todo_decls(), "items"), decl(&todo_decls(), "seen"));
        // Nothing of the user's yet: nothing to keep.
        assert!(!snapshot(&s, &t.backup(), "20261101-090000").unwrap());
        s.state_write(TODO, None, "todo:Home", &items, insert("a"), 1).unwrap();
        assert!(snapshot(&s, &t.backup(), "20261101-090100").unwrap());
        // A mark changed, or nothing: no new snapshot.
        s.state_write(TODO, None, "seen", &seen, Write::Set(json!({ "x": 1 })), 1).unwrap();
        assert!(!snapshot(&s, &t.backup(), "20261101-090200").unwrap());
        // The user's data changed: one, with every user key of every plugin, and no mark.
        s.state_write(TODO, None, "todo:Home", &items, insert("b"), 1).unwrap();
        assert!(snapshot(&s, &t.backup(), "20261101-090300").unwrap());
        let data = load(&t.backup(), &snap(&s, "20261101-090300")).unwrap();
        let entries = data[TODO]["entries"].as_array().unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!((&entries[0]["key"], &entries[0]["value"]), (&json!("todo:Home"), &json!([{ "id": "a" }, { "id": "b" }])));
        assert_eq!(data[TODO]["decl"]["items"]["key"], "todo:*");
        assert_eq!(files(&t.backup().join("data")), [format!("{}.json", snap(&s, "20261101-090100")), format!("{}.json", snap(&s, "20261101-090300"))]);
        let doc = read_json(&t.backup().join("data").join(format!("{}.json", snap(&s, "20261101-090300")))).unwrap();
        assert_eq!((doc["stamp"].as_str(), doc["by"].as_str()), (Some("20261101-090300"), Some(me(&s).as_str())));
        // Turned off in Settings: none.
        crate::prefs::write(s.root(), &json!({ "backupData": false }).as_object().unwrap().clone());
        s.state_write(TODO, None, "todo:Home", &items, insert("c"), 1).unwrap();
        assert!(!snapshot(&s, &t.backup(), "20261101-090400").unwrap());
    }

    #[test]
    fn a_snapshot_reads_no_data_while_nothing_changed() {
        let t = Temp::new("snapprint");
        let s = t.storage("root");
        let items = decl(&todo_decls(), "items");
        s.state_write(TODO, None, "todo:Home", &items, insert("a"), 1).unwrap();
        assert!(snapshot(&s, &t.backup(), "20261101-090100").unwrap());
        // Another Glyx on the same folders. A file of the data changed in a way its listing does
        // not show: read, it would be set aside as damaged and a snapshot taken without it.
        let again = t.storage("root");
        let folder = t.0.join("root").join("data").join(TODO);
        let shard = std::fs::read_dir(&folder).unwrap().flatten().map(|e| e.path()).find(|p| p.file_name().unwrap().to_string_lossy().starts_with("s_")).unwrap();
        let (len, at) = (std::fs::metadata(&shard).unwrap().len(), std::fs::metadata(&shard).unwrap().modified().unwrap());
        std::fs::write(&shard, " ".repeat(len as usize)).unwrap();
        std::fs::File::options().write(true).open(&shard).unwrap().set_modified(at).unwrap();
        assert!(!snapshot(&again, &t.backup(), "20261101-090200").unwrap());
        assert!(shard.is_file(), "nothing was read");
        // A change the listing shows is read and compared, as before.
        std::fs::write(&shard, " ").unwrap();
        assert!(snapshot(&again, &t.backup(), "20261101-090300").unwrap());
        // Read and found as they were: noted, and not read again.
        let third = t.storage("root");
        third.state_write(TODO, None, "todo:Home", &items, insert("b"), 1).unwrap();
        assert!(snapshot(&third, &t.backup(), "20261101-090400").unwrap());
        let print = read_json(&index_path(third.root())).unwrap()["print"].clone();
        assert!(print.is_string());
        assert!(!snapshot(&third, &t.backup(), "20261101-090500").unwrap());
        assert_eq!(read_json(&index_path(third.root())).unwrap()["print"], print);
    }

    #[test]
    fn delta_chain_and_pairing() {
        let t = Temp::new("chain");
        let s = t.storage("root");
        let (items, known) = (decl(&todo_decls(), "items"), decl(&word_decls(), "known"));
        s.state_write(TODO, None, "todo:Home", &items, insert("a"), 1).unwrap();
        s.state_write(WORDS, None, "known:en", &known, Write::Set(json!(["w1"])), 1).unwrap();
        // Past the limit, a snapshot holds what changed only, on top of the one before.
        assert!(snapshot_within(&s, &t.backup(), "20261101-100000", 10).unwrap());
        s.state_write(TODO, None, "todo:Home", &items, insert("b"), 1).unwrap();
        assert!(snapshot_within(&s, &t.backup(), "20261101-110000", 10).unwrap());
        s.state_write(WORDS, None, "known:en", &known, Write::Ops { ops: vec![Op::Add(vec![json!("w2")])], default: None }, 1).unwrap();
        assert!(snapshot_within(&s, &t.backup(), "20261101-120000", 10).unwrap());
        let doc = read_json(&t.backup().join("data").join(format!("{}.json", snap(&s, "20261101-120000")))).unwrap();
        assert_eq!((doc["base"].as_str(), doc["data"].as_object().unwrap().keys().map(String::as_str).collect::<Vec<_>>()), (Some(snap(&s, "20261101-110000").as_str()), vec![WORDS]));
        // The chain applied from the first: each plugin as it was at that time.
        let at = |stamp: &str, p: &str| load(&t.backup(), &snap(&s, stamp)).unwrap()[p]["entries"][0]["value"].clone();
        assert_eq!((at("20261101-120000", TODO), at("20261101-120000", WORDS)), (json!([{ "id": "a" }, { "id": "b" }]), json!(["w1", "w2"])));
        assert_eq!((at("20261101-110000", TODO), at("20261101-110000", WORDS)), (json!([{ "id": "a" }, { "id": "b" }]), json!(["w1"])));
        // A config backup goes with the newest snapshot at or before it.
        let paired = |name: &str| pair(&t.backup(), &s, name);
        assert_eq!(paired("backup/glyx-20261101-100000.yml").as_deref(), Some("20261101-100000"));
        assert_eq!(paired("backup/glyx-20261101-115959-2.yml").as_deref(), Some("20261101-110000"));
        assert_eq!(paired("backup/glyx-20261101-120000-2.yml").as_deref(), Some("20261101-120000"));
        assert_eq!(paired("backup/glyx-20261101-095959.yml"), None);
        assert_eq!(paired("glyx.yml.bak").as_deref(), Some("20261101-120000"));
        assert_eq!(paired("backup/glyx.yml.before-grid"), None);
        // A chain that does not end is damaged, not followed for ever.
        let loop_ = snap(&s, "20261101-130000");
        std::fs::write(t.backup().join("data").join(format!("{loop_}.json")), json!({ "base": loop_, "data": {} }).to_string()).unwrap();
        assert!(load(&t.backup(), &loop_).is_err());
        assert!(order("20261101-120000-10") > order("20261101-120000-9") && order("20261101-120000-2") > order("20261101-120000"));
    }

    #[test]
    fn pruning_keeps_used_bases() {
        let t = Temp::new("prune");
        let s = t.storage("root");
        let items = decl(&todo_decls(), "items");
        let big = usize::MAX;
        // 1 and 2 whole, 3 on top of 2, 4 whole.
        for (i, (stamp, limit)) in [("20261101-010000", big), ("20261101-020000", big), ("20261101-030000", 10), ("20261101-040000", big)].into_iter().enumerate() {
            s.state_write(TODO, None, "todo:Home", &items, insert(&format!("t{i}")), 1).unwrap();
            assert!(snapshot_within(&s, &t.backup(), stamp, limit).unwrap());
        }
        // The config backups kept: one taken a bit after 3, which uses 3 and so 2.
        std::fs::write(t.backup().join("glyx-20261101-031500.yml"), "pages: []\n").unwrap();
        prune(&t.backup(), Some(s.root()));
        assert_eq!(stamps(&t.backup()), ["20261101-020000", "20261101-030000", "20261101-040000"]);
        // The config backups themselves never see a snapshot (they are not glyx-* in backup\).
        assert_eq!(files(&t.backup()), ["data", "glyx-20261101-031500.yml"]);
        // 3 cannot be read for now (a synced file still on its way): it may build on anything
        // before it, so nothing before it goes; once it reads again, its base alone stays.
        let three = t.backup().join("data").join(format!("{}.json", snap(&s, "20261101-030000")));
        let text = std::fs::read(&three).unwrap();
        std::fs::write(t.backup().join("data").join(format!("{}.json", snap(&s, "20261101-005000"))), r#"{"data":{}}"#).unwrap();
        std::fs::write(&three, &text[..text.len() / 2]).unwrap();
        prune(&t.backup(), Some(s.root()));
        assert_eq!(stamps(&t.backup()).len(), 4);
        std::fs::write(&three, &text).unwrap();
        prune(&t.backup(), Some(s.root()));
        assert_eq!(stamps(&t.backup()), ["20261101-020000", "20261101-030000", "20261101-040000"]);
    }

    #[test]
    fn chains_stay_short() {
        let t = Temp::new("deltas");
        let s = t.storage("root");
        let items = decl(&todo_decls(), "items");
        let dir = t.backup().join("data");
        let stamp = |i: usize| format!("20261101-{:02}0000", i);
        // Every snapshot past the limit: one in DELTAS is whole again.
        for i in 0..(DELTAS + 3) {
            s.state_write(TODO, None, "todo:Home", &items, insert(&format!("t{i}")), 1).unwrap();
            assert!(snapshot_within(&s, &t.backup(), &stamp(i), 10).unwrap());
        }
        let based = |i: usize| read_json(&dir.join(format!("{}.json", snap(&s, &stamp(i))))).unwrap().get("base").is_some();
        assert!(!based(0) && based(1) && based(DELTAS - 1) && !based(DELTAS) && based(DELTAS + 1));
        assert_eq!(load(&t.backup(), &snap(&s, &stamp(DELTAS + 2))).unwrap()[TODO]["entries"][0]["value"].as_array().unwrap().len(), DELTAS + 3);
        // Once no config backup uses the old chain, it goes.
        std::fs::write(t.backup().join(format!("glyx-{}.yml", stamp(DELTAS + 1))), "pages: []
").unwrap();
        prune(&t.backup(), Some(s.root()));
        assert_eq!(stamps(&t.backup()), [stamp(DELTAS), stamp(DELTAS + 1), stamp(DELTAS + 2)]);
    }

    #[test]
    fn no_snapshot_while_off() {
        let t = Temp::new("off");
        let s = t.storage("root");
        let items = decl(&todo_decls(), "items");
        let off = |on: bool| crate::prefs::write(s.root(), &json!({ "backupData": on }).as_object().unwrap().clone());
        s.state_write(TODO, None, "todo:Home", &items, insert("a"), 1).unwrap();
        assert!(snapshot(&s, &t.backup(), "20261101-010000").unwrap());
        // Turned off: a config backup while nothing changed still goes with the last snapshot;
        // once the data changed, the ones after it go with none.
        off(false);
        assert!(!snapshot(&s, &t.backup(), "20261101-020000").unwrap());
        s.state_write(TODO, None, "todo:Home", &items, insert("b"), 1).unwrap();
        assert!(!snapshot(&s, &t.backup(), "20261101-030000").unwrap());
        assert!(!snapshot(&s, &t.backup(), "20261101-040000").unwrap());
        let paired = |name: &str| pair(&t.backup(), &s, name);
        assert_eq!(paired("backup/glyx-20261101-020000.yml").as_deref(), Some("20261101-010000"));
        assert_eq!((paired("backup/glyx-20261101-030000.yml"), paired("backup/glyx-20261101-040000.yml"), paired("glyx.yml.bak")), (None, None, None));
        // On again: the next snapshot ends the gap; the backups in it still have none.
        off(true);
        assert!(snapshot(&s, &t.backup(), "20261101-050000").unwrap());
        assert_eq!(paired("backup/glyx-20261101-040000.yml"), None);
        assert_eq!(paired("backup/glyx-20261101-050000-2.yml").as_deref(), Some("20261101-050000"));
        assert_eq!(paired("glyx.yml.bak").as_deref(), Some("20261101-050000"));
        // A gap older than every config backup kept is forgotten with the next snapshot.
        std::fs::write(t.backup().join("glyx-20261101-060000.yml"), "pages: []
").unwrap();
        s.state_write(TODO, None, "todo:Home", &items, insert("c"), 1).unwrap();
        assert!(snapshot(&s, &t.backup(), "20261101-060000").unwrap());
        assert!(read_json(&index_path(s.root())).unwrap()["gaps"].as_array().unwrap().is_empty());
    }

    #[test]
    fn computers_sharing_the_config_folder() {
        // Two computers whose config folder is synced: one backup\, a data folder each.
        let t = Temp::new("shared");
        let (a, b) = (t.storage("a"), t.storage("b"));
        let items = decl(&todo_decls(), "items");
        b.state_write(TODO, None, "todo:Home", &items, insert("b1"), 1).unwrap();
        assert!(snapshot(&b, &t.backup(), "20261101-005000").unwrap());
        a.state_write(TODO, None, "todo:Home", &items, insert("a1"), 1).unwrap();
        assert!(snapshot(&a, &t.backup(), "20261101-010000").unwrap());
        // B turns its switch off and changes its data: a time without snapshots, B's alone.
        crate::prefs::write(b.root(), &json!({ "backupData": false }).as_object().unwrap().clone());
        b.state_write(TODO, None, "todo:Home", &items, insert("b2"), 1).unwrap();
        assert!(!snapshot(&b, &t.backup(), "20261101-020000").unwrap());
        // A's data has not changed since its own snapshot, whatever B's revisions: none taken,
        // and A's config backups and glyx.yml.bak still go with it.
        assert!(!snapshot(&a, &t.backup(), "20261101-030000").unwrap());
        assert_eq!(pair(&t.backup(), &a, "backup/glyx-20261101-030000.yml").as_deref(), Some("20261101-010000"));
        assert_eq!(pair(&t.backup(), &a, "glyx.yml.bak").as_deref(), Some("20261101-010000"));
        assert_eq!(pair(&t.backup(), &b, "backup/glyx-20261101-030000.yml"), None);
        assert_eq!(pair(&t.backup(), &b, "glyx.yml.bak"), None);
    }

    #[test]
    fn each_computer_restores_its_own_data() {
        // Two computers whose config folder is synced: one backup\, a data folder each.
        let t = Temp::new("own");
        let (a, b) = (t.storage("a"), t.storage("b"));
        let items = decl(&todo_decls(), "items");
        let yml = |stamp: &str| std::fs::write(t.backup().join(format!("glyx-{stamp}.yml")), "pages: []\n").unwrap();
        // 01:00 A saves with its data changed; 02:00 B does; 03:00 A saves, its data as it was.
        a.state_write(TODO, None, "todo:Home", &items, insert("a1"), 1).unwrap();
        assert!(snapshot(&a, &t.backup(), "20261101-010000").unwrap());
        yml("20261101-010000");
        b.state_write(TODO, None, "todo:Home", &items, insert("b1"), 1).unwrap();
        assert!(snapshot(&b, &t.backup(), "20261101-020000").unwrap());
        yml("20261101-020000");
        assert!(!snapshot(&a, &t.backup(), "20261101-030000").unwrap());
        yml("20261101-030000");
        assert_ne!(me(&a), me(&b));
        // A's backups, glyx.yml.bak too, go with A's data, never B's newer snapshot; B's with B's,
        // and none before B took one.
        assert_eq!(pair(&t.backup(), &a, "backup/glyx-20261101-030000.yml").as_deref(), Some("20261101-010000"));
        assert_eq!(pair(&t.backup(), &a, "glyx.yml.bak").as_deref(), Some("20261101-010000"));
        assert_eq!(pair(&t.backup(), &b, "backup/glyx-20261101-030000.yml").as_deref(), Some("20261101-020000"));
        assert_eq!(pair(&t.backup(), &b, "backup/glyx-20261101-010000.yml"), None);
        // Restore offers B A's only as another computer's, B having none from then.
        let a1 = snap(&a, "20261101-010000");
        assert_eq!(restorable(&t.backup(), b.root(), "backup/glyx-20261101-010000.yml"), Some((a1.clone(), false)));
        assert_eq!(restorable(&t.backup(), a.root(), "backup/glyx-20261101-030000.yml"), Some((a1, true)));
        let then = load(&t.backup(), &paired(&t.backup(), a.root(), "glyx.yml.bak").unwrap()).unwrap();
        assert_eq!(then[TODO]["entries"][0]["value"], json!([{ "id": "a1" }]));
        // Once glyx-…010000.yml has gone, A's snapshot still stays: A's later backups go with it,
        // whichever computer prunes.
        std::fs::remove_file(t.backup().join("glyx-20261101-010000.yml")).unwrap();
        prune(&t.backup(), Some(b.root()));
        prune(&t.backup(), Some(a.root()));
        assert_eq!(files(&t.backup().join("data")), [format!("{}.json", snap(&a, "20261101-010000")), format!("{}.json", snap(&b, "20261101-020000"))]);
        // Each computer's chain builds on its own snapshot only.
        a.state_write(TODO, None, "todo:Home", &items, insert("a2"), 1).unwrap();
        assert!(snapshot_within(&a, &t.backup(), "20261101-040000", 10).unwrap());
        let doc = read_json(&t.backup().join("data").join(format!("{}.json", snap(&a, "20261101-040000")))).unwrap();
        assert_eq!(doc["base"].as_str(), Some(snap(&a, "20261101-010000").as_str()));
    }

    #[test]
    fn data_backups_turned_off_can_go() {
        let t = Temp::new("drop");
        let (a, b) = (t.storage("a"), t.storage("b"));
        let items = decl(&todo_decls(), "items");
        let yml = |stamp: &str| std::fs::write(t.backup().join(format!("glyx-{stamp}.yml")), "pages: []\n").unwrap();
        a.state_write(TODO, None, "todo:Home", &items, insert("a1"), 1).unwrap();
        assert!(snapshot(&a, &t.backup(), "20261101-010000").unwrap());
        yml("20261101-010000");
        b.state_write(TODO, None, "todo:Home", &items, insert("b1"), 1).unwrap();
        assert!(snapshot(&b, &t.backup(), "20261101-015000").unwrap());
        yml("20261101-015000");
        // A turns its switch off and its data changes: its config backups from then go with
        // none, so once the ones before have gone, so does its snapshot. B's stays.
        crate::prefs::write(a.root(), &json!({ "backupData": false }).as_object().unwrap().clone());
        a.state_write(TODO, None, "todo:Home", &items, insert("a2"), 1).unwrap();
        assert!(!snapshot(&a, &t.backup(), "20261101-020000").unwrap());
        yml("20261101-020000");
        prune(&t.backup(), Some(a.root()));
        assert_eq!(stamps(&t.backup()), ["20261101-010000", "20261101-015000"], "a config backup from before still goes with it");
        std::fs::remove_file(t.backup().join("glyx-20261101-010000.yml")).unwrap();
        std::fs::remove_file(t.backup().join("glyx-20261101-015000.yml")).unwrap();
        prune(&t.backup(), Some(a.root()));
        assert_eq!(files(&t.backup().join("data")), [format!("{}.json", snap(&b, "20261101-015000"))]);
        assert!(mine(&t.backup(), a.root()).is_empty());
        // On again, then Clean up deletes A's: B's stay; A's backups go with none, and its next
        // is whole.
        crate::prefs::write(a.root(), &json!({ "backupData": true }).as_object().unwrap().clone());
        assert!(snapshot_within(&a, &t.backup(), "20261101-030000", 10).unwrap());
        a.state_write(TODO, None, "todo:Home", &items, insert("a3"), 1).unwrap();
        assert!(snapshot_within(&a, &t.backup(), "20261101-040000", 10).unwrap());
        assert_eq!(mine(&t.backup(), a.root()).len(), 2);
        assert_eq!(drop_mine(&t.backup(), a.root()).unwrap(), 2);
        assert_eq!(files(&t.backup().join("data")), [format!("{}.json", snap(&b, "20261101-015000"))]);
        assert_eq!((pair(&t.backup(), &a, "backup/glyx-20261101-020000.yml"), pair(&t.backup(), &a, "glyx.yml.bak")), (None, None));
        assert!(snapshot_within(&a, &t.backup(), "20261101-050000", 10).unwrap(), "nothing of A's holds its data now");
        let doc = read_json(&t.backup().join("data").join(format!("{}.json", snap(&a, "20261101-050000")))).unwrap();
        assert!(doc.get("base").is_none());
        assert_eq!(drop_mine(&t.backup(), b.root()).unwrap(), 1);
        assert_eq!(stamps(&t.backup()), ["20261101-050000"]);
    }

    #[test]
    fn a_lost_data_folder_leaves_its_snapshots_usable() {
        // The config folder synced (OneDrive), the data folder lost: Windows reinstalled, and
        // OneDrive brings back glyx.yml, its backups and the snapshots of the install before.
        let t = Temp::new("lost");
        let old = t.storage("old");
        let items = decl(&todo_decls(), "items");
        let yml = |stamp: &str| std::fs::write(t.backup().join(format!("glyx-{stamp}.yml")), "pages: []\n").unwrap();
        old.state_write(TODO, None, "todo:Home", &items, insert("a1"), 1).unwrap();
        assert!(snapshot(&old, &t.backup(), "20261101-010000").unwrap());
        yml("20261101-010000");
        let lost = snap(&old, "20261101-010000");
        let new = t.storage("new");
        // No index here: the old install's snapshot is offered, as not this computer's.
        assert_eq!(paired(&t.backup(), new.root(), "backup/glyx-20261101-010000.yml"), None);
        assert_eq!(restorable(&t.backup(), new.root(), "backup/glyx-20261101-010000.yml"), Some((lost.clone(), false)));
        assert_eq!(restorable(&t.backup(), new.root(), "glyx.yml.bak"), Some((lost.clone(), false)));
        assert_eq!(restorable(&t.backup(), new.root(), "backup/glyx-20261101-005959.yml"), None);
        // Its own first snapshot, under a new id, does not hide it for the backups before it.
        new.state_write(TODO, None, "todo:Home", &items, insert("n1"), 1).unwrap();
        assert!(snapshot(&new, &t.backup(), "20261101-020000").unwrap());
        assert_eq!(restorable(&t.backup(), new.root(), "backup/glyx-20261101-010000.yml"), Some((lost.clone(), false)));
        assert_eq!(restorable(&t.backup(), new.root(), "glyx.yml.bak"), Some((snap(&new, "20261101-020000"), true)));
        // Restored, it merges: the old install's tasks come back beside the new ones.
        let data = load(&t.backup(), &lost).unwrap();
        let widget = |_: &str, w: &str| Some(w.to_string());
        merge(&new, &installed(), &data, &MergeSpec { take: false, optional: false, dry: false, only_missing: true, widget: &widget });
        let ids: Vec<Value> = new.get(TODO, "todo:Home").as_array().unwrap().iter().map(|i| i["id"].clone()).collect();
        assert_eq!(ids, [json!("n1"), json!("a1")]);
        // Not in a time this computer's snapshots were off: its own data then was not kept.
        crate::prefs::write(new.root(), &json!({ "backupData": false }).as_object().unwrap().clone());
        new.state_write(TODO, None, "todo:Home", &items, insert("n2"), 1).unwrap();
        assert!(!snapshot(&new, &t.backup(), "20261101-030000").unwrap());
        assert_eq!(restorable(&t.backup(), new.root(), "backup/glyx-20261101-030000.yml"), None);
        assert_eq!(restorable(&t.backup(), new.root(), "glyx.yml.bak"), None);
        // Clean up lists the old install's apart from this computer's, and deletes them alone.
        assert_eq!(others(&t.backup(), new.root()).len(), 1);
        assert_eq!(mine(&t.backup(), new.root()).len(), 1);
        assert_eq!(drop_others(&t.backup(), new.root()).unwrap(), 1);
        assert_eq!(files(&t.backup().join("data")), [format!("{}.json", snap(&new, "20261101-020000"))]);
        assert!(others(&t.backup(), new.root()).is_empty());
        // With no index at all, every snapshot is another's.
        assert_eq!(others(&t.backup(), &t.0.join("none")).len(), 1);
    }

    /// A mini app's own instance keeps its old widget keys past a week while the app is
    /// installed (they wait for its migration, as a card's do); with the app gone they go.
    #[test]
    fn the_sweep_keeps_an_apps_own_keys() {
        let t = Temp::new("app-own");
        let s = t.storage("root");
        let app: plugins::Manifest = serde_json::from_value(json!({
            "id": TODO, "name": "To-do", "version": "1.2.0", "apiVersion": 3, "permissions": { "storage": true }, "state": todo_raw(),
            "contributes": { "apps": [{ "id": "todo", "widget": {}, "screen": { "entry": "index.html", "surfaces": ["page"] } }] }
        }))
        .unwrap();
        let placed = [settings::Placed { plugin: TODO.into(), id: "todo-1".into(), widget: Value::Null, page: 0 }];
        let on = sweep_on(&placed, &app);
        assert_eq!(on, ["todo-1", "@app:glyx.todo"]);
        assert_eq!(sweep_on(&placed, &installed()[TODO].manifest), ["todo-1"], "a widget alone has no own instance");
        s.set(TODO, "@w/@app:glyx.todo/old", json!(1)).unwrap();
        let patterns = vec!["@w/*/old".to_string()];
        let now = now_ms();
        let week = 7 * 24 * 3600 * 1000;
        assert!(s.sweep_obsolete(TODO, &todo_decls(), &patterns, &on, now).is_empty());
        assert!(s.sweep_obsolete(TODO, &todo_decls(), &patterns, &on, now + 2 * week).is_empty());
        let gone = ["todo-1".to_string()];
        assert!(s.sweep_obsolete(TODO, &todo_decls(), &patterns, &gone, now + 3 * week).is_empty(), "missing for a week first");
        assert_eq!(s.sweep_obsolete(TODO, &todo_decls(), &patterns, &gone, now + 4 * week), ["@w/@app:glyx.todo/old"]);
    }

    #[test]
    fn no_sweep_without_the_users_config() {
        let t = Temp::new("known");
        let mut rt = crate::state::Runtime { config_path: t.0.join("glyx.yml"), ..Default::default() };
        // No file, the sample written in its place, or one that does not read: not swept.
        assert!(!dashboard_known(&rt));
        std::fs::write(&rt.config_path, crate::config::SAMPLE).unwrap();
        assert!(!dashboard_known(&rt));
        std::fs::write(&rt.config_path, "pages: [}
").unwrap();
        rt.error = Some("glyx.yml: did not parse".into());
        assert!(!dashboard_known(&rt));
        rt.error = None;
        std::fs::write(&rt.config_path, "pages: []
").unwrap();
        assert!(dashboard_known(&rt));
    }

    #[test]
    fn one_line_per_state_held_or_too_new() {
        let t = Temp::new("lines");
        let s = t.storage("root");
        let items = Decl { version: 2, ..decl(&todo_decls(), "items") };
        for k in ["todo:Home", "todo:Work"] {
            s.state_write(TODO, None, k, &items, insert("a"), 2).unwrap();
        }
        let mut plugins = installed();
        plugins.get_mut(TODO).unwrap().manifest_mut().state["items"]["version"] = json!(2);
        let entries = |v: u32| {
            let list = ["todo:Home", "todo:Work", "todo:Old"].map(|k| json!({ "name": "items", "scope": "plugin", "key": k, "v": v, "value": [{ "id": "b" }] }));
            json!({ TODO: { "entries": list } })
        };
        let widget = |_: &str, w: &str| Some(w.to_string());
        let spec = MergeSpec { take: false, optional: false, dry: true, only_missing: false, widget: &widget };
        // Two lists here at version 2 wait for their page; the third is new here and goes in.
        let r = merge(&s, &plugins, entries(1).as_object().unwrap(), &spec);
        assert_eq!((r.held.len(), &r.held[0]["rows"], r.changes.len()), (1, &json!(2), 1));
        let r = merge(&s, &plugins, entries(3).as_object().unwrap(), &spec);
        assert_eq!((r.newer.len(), &r.newer[0]["rows"]), (1, &json!(3)));
    }

    #[test]
    fn restore_merge_counts() {
        let t = Temp::new("restore");
        let s = t.storage("root");
        let decls = todo_decls();
        let (items, note) = (decl(&decls, "items"), decl(&decls, "note"));
        // Then: three tasks, and two widgets with a note each.
        s.state_write(TODO, None, "todo:Home", &items, Write::Set(json!([{ "id": "a" }, { "id": "b" }, { "id": "c" }])), 1).unwrap();
        s.state_write(TODO, None, "@w/todo-1/note", &note, Write::Set(json!("then 1")), 1).unwrap();
        s.state_write(TODO, None, "@w/todo-2/note", &note, Write::Set(json!("then 2")), 1).unwrap();
        assert!(snapshot(&s, &t.backup(), "20261101-090000").unwrap());
        // Since: b and c deleted, d added, a note changed; todo-2's own data is gone.
        s.state_write(TODO, None, "todo:Home", &items, Write::Set(json!([{ "id": "a" }, { "id": "d" }])), 1).unwrap();
        s.state_write(TODO, None, "@w/todo-1/note", &note, Write::Set(json!("now 1")), 1).unwrap();
        s.state_write(TODO, None, "@w/todo-2/note", &note, Write::Delete, 1).unwrap();
        let data = load(&t.backup(), &snap(&s, "20261101-090000")).unwrap();
        let widget = |_: &str, w: &str| Some(w.to_string());
        let spec = |dry| MergeSpec { take: false, optional: false, dry, only_missing: true, widget: &widget };
        let plugins = installed();
        let preview = merge(&s, &plugins, &data, &spec(true));
        let change = |r: &Report| r.changes.iter().map(|c| (c["name"].as_str().unwrap().to_string(), c["added"].as_u64().unwrap())).collect::<Vec<_>>();
        // Merged, never replaced: b and c come back, d stays; only todo-2 gets its own back.
        assert_eq!(change(&preview), [("items".to_string(), 2), ("note".to_string(), 1)]);
        assert_eq!(preview.widgets.iter().cloned().collect::<Vec<_>>(), [(TODO.to_string(), "todo-2".to_string())]);
        assert_eq!(s.get(TODO, "todo:Home"), json!([{ "id": "a" }, { "id": "d" }]), "a preview writes nothing");
        let done = merge(&s, &plugins, &data, &spec(false));
        assert_eq!(change(&done), change(&preview));
        let ids: Vec<Value> = s.get(TODO, "todo:Home").as_array().unwrap().iter().map(|i| i["id"].clone()).collect();
        assert_eq!(ids, [json!("a"), json!("b"), json!("c"), json!("d")]);
        assert_eq!((s.get(TODO, "@w/todo-1/note"), s.get(TODO, "@w/todo-2/note")), (json!("now 1"), json!("then 2")));
        assert_eq!(done.written.iter().map(|w| w.2.len()).sum::<usize>(), 2, "the pages showing them are told");
        // Again: nothing more.
        assert!(merge(&s, &plugins, &data, &spec(false)).changes.is_empty());
    }

    #[test]
    fn restore_leaves_widgets_from_the_trash_as_they_were() {
        let t = Temp::new("untrash");
        let s = t.storage("root");
        let decls = todo_decls();
        let (note, pinned) = (decl(&decls, "note"), decl(&decls, "pinned"));
        // Then: the widget had a note and a pin.
        s.state_write(TODO, None, "@w/todo-1/note", &note, Write::Set(json!("n")), 1).unwrap();
        s.state_write(TODO, None, "@w/todo-1/pinned", &pinned, Write::Set(json!(true)), 1).unwrap();
        assert!(snapshot(&s, &t.backup(), "20261101-090000").unwrap());
        // Since: the pin cleared, then the widget removed, to the trash with its note.
        s.state_write(TODO, None, "@w/todo-1/pinned", &pinned, Write::Delete, 1).unwrap();
        s.trash_widget(TODO, "todo-1", &json!({}), 0).unwrap();
        let on = HashSet::from([(TODO.to_string(), "todo-1".to_string())]);
        let trashed: HashSet<(String, String)> = s.trash().into_iter().map(|t| (t.plugin, t.id)).collect();
        assert!(trashed.contains(&(TODO.to_string(), "todo-1".to_string())));
        // Restore: the widget comes back from the trash; the snapshot gives it nothing, so the
        // pin the user cleared stays cleared.
        assert!(s.restore_widget(TODO, "todo-1", "todo-1").unwrap());
        let data = load(&t.backup(), &snap(&s, "20261101-090000")).unwrap();
        let widget = restored_widget(&on, &trashed);
        let r = merge(&s, &installed(), &data, &MergeSpec { take: false, optional: false, dry: false, only_missing: true, widget: &widget });
        assert!(r.changes.is_empty() && r.widgets.is_empty());
        assert_eq!((s.get(TODO, "@w/todo-1/note"), s.get(TODO, "@w/todo-1/pinned")), (json!("n"), Value::Null));
        // One not from the trash gets its own back where it has none.
        let none = HashSet::new();
        let widget = restored_widget(&on, &none);
        let r = merge(&s, &installed(), &data, &MergeSpec { take: false, optional: false, dry: true, only_missing: true, widget: &widget });
        assert_eq!(r.widgets.len(), 1);
    }

    #[test]
    fn one_warning_per_reason() {
        let t = Temp::new("warn");
        let s = t.storage("root");
        let rows: Vec<Value> = (0..60).map(|i| json!({ "name": "tags", "scope": "plugin", "key": format!("tags:{i}"), "value": 1 })).collect();
        let mut data = json!({ TODO: { "entries": rows } });
        data[TODO]["entries"].as_array_mut().unwrap().push(json!({ "name": "nope", "scope": "plugin", "key": "x", "value": 1 }));
        let widget = |_: &str, w: &str| Some(w.to_string());
        let spec = MergeSpec { take: false, optional: false, dry: true, only_missing: false, widget: &widget };
        let r = merge(&s, &installed(), data.as_object().unwrap(), &spec);
        assert_eq!(r.warnings, ["To-do: \"tags\" is not something it keeps; left out (60 rows).", "To-do: \"nope\" is not something it keeps; left out."]);
        assert_eq!((r.refused, &r.to_json()["refused"]), (61, &json!(61)));
    }

    #[test]
    fn bundle_round_trip() {
        let t = Temp::new("bundle");
        let here = t.storage("here");
        let decls = todo_decls();
        let (items, note, seen) = (decl(&decls, "items"), decl(&decls, "note"), decl(&decls, "seen"));
        here.state_write(TODO, None, "todo:Home", &items, Write::Set(json!([{ "id": "a", "text": "Milk" }])), 1).unwrap();
        here.state_write(TODO, None, "@w/todo-1/note", &note, Write::Set(json!("hi")), 1).unwrap();
        here.state_write(TODO, None, "seen", &seen, Write::Set(json!({ "x": 1 })), 1).unwrap();
        here.state_write(WORDS, None, "known:en", &decl(&word_decls(), "known"), Write::Set(json!(["w1", "w2"])), 1).unwrap();
        here.set(TODO, "@cache/todo-1/view", json!({ "value": 1, "at": 1 })).unwrap();
        here.set(TODO, "loose", json!(1)).unwrap();
        let plugins = installed();
        // Your own data by default: no marks, no cache, nothing undeclared.
        let mine = bundle(&here, &plugins, Some("pages: []\n".into()), false, None);
        let todo = mine["data"][TODO]["entries"].as_array().unwrap();
        assert_eq!(todo.iter().map(|e| e["key"].as_str().unwrap()).collect::<Vec<_>>(), ["todo:Home", "note"]);
        assert_eq!((&mine["data"][TODO]["plugin"], &mine["format"], &mine["config"]), (&json!("1.2.0"), &json!(BUNDLE_FORMAT), &json!("pages: []\n")));
        // With places and marks, those are marked optional.
        let all = bundle(&here, &plugins, None, true, None);
        let seen_entry = all["data"][TODO]["entries"].as_array().unwrap().iter().find(|e| e["name"] == "seen").cloned().unwrap();
        assert_eq!(seen_entry["optional"], true);
        // Read on a computer that has none of it, and the Vocabulary widget not installed.
        let text = serde_json::to_vec(&all).unwrap();
        let b = parse_bundle(serde_json::from_slice(&text).unwrap()).unwrap();
        let there = Storage::new(t.0.join("there"));
        there.declare(HashMap::from([(TODO.to_string(), decls.clone())]));
        let widget = |p: &str, w: &str| (p == TODO && w == "todo-1").then(|| w.to_string());
        let spec = MergeSpec { take: false, optional: true, dry: false, only_missing: false, widget: &widget };
        let r = merge(&there, &plugins, &b.data, &spec);
        assert!(r.warnings.is_empty(), "{:?}", r.warnings);
        assert_eq!(there.get(TODO, "todo:Home"), json!([{ "id": "a", "text": "Milk" }]));
        assert_eq!((there.get(TODO, "@w/todo-1/note"), there.get(TODO, "seen")), (json!("hi"), json!({ "x": 1 })));
        assert_eq!(there.get(WORDS, "known:en"), json!(["w1", "w2"]));
        // A plugin not installed keeps the declarations that came with it.
        there.flush().unwrap();
        let words: Value = serde_json::from_slice(&std::fs::read(t.0.join("there/data/cleon.vocab/_meta.json")).unwrap()).unwrap();
        assert_eq!(words["decl"]["known"]["key"], "known:*");
        assert!(there.get(TODO, "@cache/todo-1/view").is_null() && there.get(TODO, "loose").is_null());
        // The same again changes nothing; what a bundle cannot be is refused.
        assert!(merge(&there, &plugins, &b.data, &spec).changes.is_empty());
        assert!(parse_bundle(json!({ "format": BUNDLE_FORMAT, "version": 2, "data": {} })).unwrap_err().contains("newer Glyx"));
        assert!(parse_bundle(json!({ "format": BUNDLE_FORMAT, "version": 1 })).is_err());
        // An entry no state declares, with a key of another, or a cache: left out.
        let odd = json!({ TODO: { "entries": [
            { "name": "nope", "scope": "plugin", "key": "x", "value": 1 },
            { "name": "items", "scope": "plugin", "key": "@meta", "value": [] },
            { "name": "items", "scope": "plugin", "key": "other:x", "value": [] }
        ] } });
        let r = merge(&there, &plugins, odd.as_object().unwrap(), &spec);
        assert!(r.changes.is_empty() && r.warnings.len() == 1);
    }
}
