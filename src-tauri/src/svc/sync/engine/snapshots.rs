//! Snapshots of a computer's data kept at the sync place (docs/sync.md §4.2): off this
//! computer, sealed like every block, and in parts like a large value (parts.rs), so one as large
//! as the whole of a person's data travels and a later one sends only what changed. A block whose
//! name starts with `s` lists a snapshot's parts, with when and by which computer it was taken; a
//! pull passes over it as over a part. Each computer keeps its own at 7 days, 4 weeks and 6
//! months (`prune_snapshots`); the parts no list names any more go with the others (parts.rs
//! `collect_parts`).

use serde_json::{json, Map, Value};

use super::parts::Whole;
use super::{pack, unpack, Engine};
use crate::svc::sync::transport::{Failure, PutError};

/// How many a computer keeps: the newest of each of the last days, weeks and months.
const KEEP_DAILY: usize = 7;
const KEEP_WEEKLY: usize = 4;
const KEEP_MONTHLY: usize = 6;
const DAY_MS: u64 = 86_400_000;

/// A snapshot at the sync place, as its list says.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Snapshot {
    /// Its list's block.
    pub name: String,
    /// When it was taken, as the local backup names it (backup.rs).
    pub stamp: String,
    /// When it was sent (ms).
    pub at: u64,
    /// The computer that took it: its id and name.
    pub by: String,
    pub by_name: String,
    /// How large its data is, in bytes.
    pub size: u64,
}

impl Engine {
    /// Sends snapshot `stamp` of this computer's data (`data`: by plugin, as backup.rs keeps
    /// it). False when the place has it already.
    pub fn put_snapshot(&mut self, stamp: &str, data: &Map<String, Value>, now: u64) -> Result<bool, Failure> {
        let name = self.keys.snapshot_name(&self.device, stamp);
        if self.transport.has(&name)? == Some(true) {
            return Ok(false);
        }
        let bytes = serde_json::to_vec(&json!({ "f": 1, "data": data })).unwrap_or_default();
        let parts = self.send_parts(&bytes, now, false, None)?;
        let doc = json!({ "f": 1, "snapshot": stamp, "by": self.device, "name": self.name, "at": now, "size": bytes.len(), "parts": parts });
        let Some(body) = self.keys.seal(&name, &pack(&doc)) else { return Err(Failure::Refused("this computer has no key of the space".into())) };
        match self.transport.put(&name, &body, None) {
            Ok(_) => {
                self.did("snapshot", "", stamp, "");
                // The snapshot is there either way.
                if let Err(f) = self.recheck_reused(now) {
                    log::warn!("sync: the parts of the data backup found at the sync place were not looked for again: {f:?}");
                }
                Ok(true)
            }
            Err(PutError::Conflict(_)) => Ok(false),
            Err(PutError::Failed(f)) => Err(f),
        }
    }

    /// The snapshots at the place, of every computer of the group, the newest first. One whose
    /// list does not open (a key this computer lacks) is left out.
    pub fn snapshots(&mut self) -> Result<Vec<Snapshot>, Failure> {
        let (changes, _) = self.transport.changes(0, std::time::Duration::ZERO)?;
        let mut out = Vec::new();
        for c in changes.into_iter().filter(|c| c.name.starts_with('s')) {
            let Some((body, _)) = self.transport.get(&c.name)? else { continue };
            // Sealed under a generation from before a computer was removed: maybe that one's.
            if crate::svc::sync::crypto::epoch_of(&body).is_some_and(|e| e < self.floor_epoch) {
                continue;
            }
            let Some(doc) = self.keys.open(&c.name, &body).ok().and_then(|plain| unpack(&plain)) else { continue };
            let text = |k: &str| doc.get(k).and_then(Value::as_str).unwrap_or("").to_string();
            // The name is made from the computer and the stamp: a list put under another's name
            // is not that snapshot's.
            if self.keys.snapshot_name(&text("by"), &text("snapshot")) != c.name {
                continue;
            }
            out.push(Snapshot {
                name: c.name, stamp: text("snapshot"), at: doc.get("at").and_then(Value::as_u64).unwrap_or(0), by: text("by"), by_name: text("name"),
                size: doc.get("size").and_then(Value::as_u64).unwrap_or(0),
            });
        }
        out.sort_by_key(|s| std::cmp::Reverse(s.at));
        Ok(out)
    }

    /// What snapshot `name` holds, by plugin.
    pub fn snapshot_data(&mut self, name: &str, now: u64) -> Result<Map<String, Value>, String> {
        let unreachable = |f: Failure| format!("{f:?}");
        let (body, _) = self.transport.get(name).map_err(unreachable)?.ok_or("That backup is no longer at the sync place.")?;
        let doc = self.keys.open(name, &body).ok().and_then(|plain| unpack(&plain)).ok_or("That backup does not open with this computer's keys.")?;
        let names = doc.get("parts").and_then(Value::as_array).cloned().unwrap_or_default();
        let bytes = match self.join_parts(&names, now, false) {
            Ok(b) => b,
            Err(Whole::Missing) => return Err("A part of that backup is not at the sync place (yet).".into()),
            Err(_) => return Err("That backup is damaged.".into()),
        };
        let whole: Value = serde_json::from_slice(&bytes).map_err(|_| "That backup is damaged.".to_string())?;
        whole.get("data").and_then(Value::as_object).cloned().ok_or_else(|| "That backup is damaged.".to_string())
    }

    /// Lets go of this computer's snapshots past the newest of each of the last `KEEP_DAILY`
    /// days, `KEEP_WEEKLY` weeks and `KEEP_MONTHLY` months (of 30 days). Their parts go once no
    /// list names them (`collect_parts`). How many went.
    pub fn prune_snapshots(&mut self) -> Result<usize, Failure> {
        let mine: Vec<Snapshot> = self.snapshots()?.into_iter().filter(|s| s.by == self.device).collect();
        let keep = kept(&mine);
        let mut gone = 0;
        for s in mine.iter().filter(|s| !keep.contains(&s.name)) {
            let Some((_, seq)) = self.transport.get(&s.name)? else { continue };
            match self.transport.delete(&s.name, seq) {
                Ok(true) => gone += 1,
                // A place that cannot delete keeps them all; one written again meanwhile stays.
                Ok(false) => break,
                Err(PutError::Conflict(_)) => {}
                Err(PutError::Failed(f)) => return Err(f),
            }
        }
        Ok(gone)
    }
}

/// Which of one computer's snapshots (newest first) are kept: the newest of each day, then of
/// each week, then of each month, as many of each as `KEEP_*` say.
fn kept(newest_first: &[Snapshot]) -> std::collections::HashSet<String> {
    let mut keep = std::collections::HashSet::new();
    for (span, most) in [(DAY_MS, KEEP_DAILY), (7 * DAY_MS, KEEP_WEEKLY), (30 * DAY_MS, KEEP_MONTHLY)] {
        let mut seen = Vec::new();
        for s in newest_first {
            let bucket = s.at / span;
            if !seen.contains(&bucket) {
                if seen.len() >= most {
                    break;
                }
                seen.push(bucket);
                keep.insert(s.name.clone());
            }
        }
    }
    keep
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_computer_keeps_the_newest_of_seven_days_four_weeks_and_six_months() {
        // One a day for a year, the newest first.
        let all: Vec<Snapshot> = (0..365u64).rev().map(|d| Snapshot { name: format!("s{d}"), stamp: String::new(), at: d * DAY_MS + 1, by: "a".into(), by_name: String::new(), size: 0 }).collect();
        let keep = kept(&all);
        // The last seven days, and older ones only as the newest of their week or month.
        assert!((358..365).all(|d| keep.contains(&format!("s{d}"))));
        assert!(keep.len() <= KEEP_DAILY + KEEP_WEEKLY + KEEP_MONTHLY && keep.len() >= 10, "{}", keep.len());
        assert!(!keep.contains("s0") && keep.contains("s364"));
    }
}
