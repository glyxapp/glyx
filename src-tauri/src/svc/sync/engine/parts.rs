//! A large value in parts (docs/sync.md §7.11). A group whose JSON is over `PART_OVER` is cut
//! where its bytes say (a rolling hash over a window, so a change in one item moves the cuts
//! near it only), each part a block of its own named by a keyed hash of what it holds. The key's
//! block then lists the parts instead of holding the group. A part the place has already is not
//! sent again: an edit of one row of a large table sends that row's part and the list.
//!
//! A part's name starts with `p` (a key's never does, it is hex), so a pull passes over parts
//! without fetching them, and the place learns which blocks are parts and no more. Nothing
//! deletes a block at a place, so a part no block lists for `PART_KEPT` is written over with an
//! empty one (`collect_parts`), which costs its name only.
//!
//! A computer keeps each part it received or sent in a folder of its own (`parts_dir`), as the
//! plain bytes it holds, named by its name: a part is named by what it holds, so a kept one is
//! never out of date, and a change of a large value fetches only the parts that are new.

use std::collections::HashSet;
use std::time::Duration;

use serde_json::{json, Value};

use super::{pack_bytes, unpack, unpack_bytes, Engine};
use crate::svc::sync::crypto::Unopened;
use crate::svc::sync::transport::{Failure, PutError};

/// A group larger than this as JSON goes in parts.
const PART_OVER: usize = 256 * 1024;
/// A part is at least this large (but the last) and at most `PART_MAX`; past the least, a cut
/// comes where the rolling hash has its low 16 bits clear: about 64 KB further on average.
const PART_MIN: usize = 64 * 1024;
const PART_MAX: usize = 1024 * 1024;
const PART_MASK: u64 = (1 << 16) - 1;
/// What a part's plain text starts with, then when it was written (8 bytes), then the part.
const PART_MAGIC: &[u8; 8] = b"glyxprt1";
/// A part no block lists is written over once it was written this long ago: as long as the
/// server keeps earlier versions (§7.5), whose blocks may list it.
const PART_KEPT: u64 = 30 * 86_400_000;
/// A part this computer sent or saw is believed to be at the place for this long; after, it is
/// sent again (and its time with it), so `collect_parts` never takes one that is listed anew.
const PART_TRUST: u64 = 86_400_000;
/// The most a sealed block is that holds a part written over as unused (`collect_parts`): the
/// smallest size a block is rounded up to (engine.rs `padded`), and what sealing adds. A place
/// that tells sizes takes one no larger for not there (client.rs `has`).
pub const EMPTIED_MOST: u64 = 1024 + 64;
/// The parts a computer keeps take this much at most; past it, those used longest ago go.
const PARTS_KEPT_BYTES: u64 = 256 * 1024 * 1024;
/// How long a block waits for a part the place does not have yet (a sync program behind).
const PART_WAIT: u64 = 10 * 60_000;

/// Whether block `name` is a part, or the list of a snapshot's parts (snapshots.rs): blocks a
/// pull passes over.
pub(super) fn is_part(name: &str) -> bool {
    name.starts_with('p') || name.starts_with('s')
}

/// Whether `name` is a part's name as `crypto::part_name` makes them: also a safe file name.
fn part_name_ok(name: &str) -> bool {
    name.len() == 31 && name.starts_with('p') && name[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

/// What a block whose group came in parts is, once its parts are looked for.
pub(super) enum Whole {
    Doc(Value),
    /// A part is not at the place (yet), or no longer is.
    Missing,
    /// A part is not what its name says, or the whole does not read.
    Bad,
}

/// A table of 256 random words for the rolling hash (splitmix64 from a fixed seed: every
/// computer cuts the same bytes the same way), made when the program is compiled.
const GEAR: [u64; 256] = gear();

const fn gear() -> [u64; 256] {
    let mut out = [0u64; 256];
    let mut x: u64 = 0x676c_7978_7061_7274;
    let mut i = 0;
    while i < 256 {
        x = x.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = x;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        out[i] = z ^ (z >> 31);
        i += 1;
    }
    out
}

/// `bytes` cut where their content says (`PART_MIN`, `PART_MASK`, `PART_MAX`).
pub(super) fn cut(bytes: &[u8]) -> Vec<&[u8]> {
    let gear = &GEAR;
    let mut out = Vec::new();
    let mut start = 0;
    let mut h: u64 = 0;
    for (i, b) in bytes.iter().enumerate() {
        h = (h << 1).wrapping_add(gear[*b as usize]);
        let len = i + 1 - start;
        if (len >= PART_MIN && h & PART_MASK == 0) || len >= PART_MAX {
            out.push(&bytes[start..=i]);
            start = i + 1;
            h = 0;
        }
    }
    if start < bytes.len() {
        out.push(&bytes[start..]);
    }
    out
}

impl Engine {
    /// `doc` as it is sent: as it is, or with its group in parts sent first when it is large.
    pub(super) fn parted(&mut self, mut doc: Value, now: u64, space: Option<&str>) -> Result<Value, Failure> {
        let bytes = serde_json::to_vec(&doc["group"]).unwrap_or_default();
        if bytes.len() <= PART_OVER {
            return Ok(doc);
        }
        let names = self.send_parts(&bytes, now, true, space)?;
        if let Some(o) = doc.as_object_mut() {
            o.remove("group");
            o.insert("parts".into(), json!(names));
        }
        Ok(doc)
    }

    /// Cuts `bytes` and sends the parts the place does not have: their names, in order. `keep`:
    /// each is kept on this computer too (`parts_dir`), for a value it changes again.
    /// `space`: the space the value is in (None: Everything), whose keys name and seal the parts.
    pub(super) fn send_parts(&mut self, bytes: &[u8], now: u64, keep: bool, space: Option<&str>) -> Result<Vec<String>, Failure> {
        let Some(keys) = self.keys_in(space).cloned() else { return Err(Failure::Refused("this computer is not in that space".into())) };
        let mut names = Vec::new();
        for part in cut(bytes) {
            let name = keys.part_name(part);
            names.push(name.clone());
            if keep {
                self.keep_part(&name, part);
            }
            if self.parts_known.get(&name).is_some_and(|t| now < t + PART_TRUST) {
                continue;
            }
            // A place that says what it has: not sent when it is there. It may be an old part
            // no block lists, which another computer is about to delete (`collect_parts`): it
            // is looked for again once the block that lists it went (`recheck_reused`).
            if self.transport.has(&name)? == Some(true) {
                self.parts_known.insert(name.clone(), now);
                self.reused.push((name, part.to_vec(), space.map(str::to_string)));
                continue;
            }
            self.put_part(&name, part, space, now)?;
        }
        Ok(names)
    }

    /// Sends part `name` (`part`, of `space`) with the time `now`.
    fn put_part(&mut self, name: &str, part: &[u8], space: Option<&str>, now: u64) -> Result<(), Failure> {
        let plain = [&PART_MAGIC[..], &now.to_be_bytes(), part].concat();
        let Some(body) = self.seal_in(space, name, &pack_bytes(&plain)) else { return Err(Failure::Refused("this computer has no key of the space".into())) };
        // There already (another computer's, or this one's before a restart; or a part
        // written over as unused): written again, as it holds the same, with a new time.
        let sent = match self.transport.put(name, &body, None) {
            Err(PutError::Conflict(seq)) if seq > 0 => self.transport.put(name, &body, Some(seq)),
            other => other,
        };
        match sent {
            Ok(_) | Err(PutError::Conflict(_)) => {}
            Err(PutError::Failed(f)) => return Err(f),
        }
        self.parts_known.insert(name.to_string(), now);
        Ok(())
    }

    /// The parts this push found at the place and listed without sending, looked for again now
    /// that the blocks listing them went: one another computer deleted meanwhile, as no block
    /// listed it when it looked, is sent again, so what lists it can be put back together.
    pub(super) fn recheck_reused(&mut self, now: u64) -> Result<(), Failure> {
        let mut left = std::mem::take(&mut self.reused).into_iter();
        while let Some((name, part, space)) = left.next() {
            let looked = match self.transport.has(&name) {
                Ok(Some(false)) => self.put_part(&name, &part, space.as_deref(), now),
                Ok(_) => Ok(()),
                Err(f) => Err(f),
            };
            match looked {
                Ok(()) => {}
                // Not to be sent by this computer (no key of its space any more): let go of,
                // or it would be looked for at every push and stand before the others.
                Err(Failure::Refused(why) | Failure::Full(why)) => log::warn!("sync: a part found at the sync place and gone since was not sent again: {why}"),
                // Not looked for: this one and those after it wait for the next push.
                Err(f) => {
                    self.reused.push((name, part, space));
                    self.reused.extend(left);
                    return Err(f);
                }
            }
        }
        Ok(())
    }

    /// `doc` with its group put back together from its parts, when it came in parts.
    pub(super) fn whole(&mut self, mut doc: Value, now: u64) -> Whole {
        let Some(names) = doc.get("parts").and_then(Value::as_array).cloned() else { return Whole::Doc(doc) };
        let bytes = match self.join_parts(&names, now, true) {
            Ok(b) => b,
            Err(w) => return w,
        };
        let Ok(group) = serde_json::from_slice::<Value>(&bytes) else { return Whole::Bad };
        if let Some(o) = doc.as_object_mut() {
            o.remove("parts");
            o.insert("group".into(), group);
        }
        Whole::Doc(doc)
    }

    /// The bytes the parts `names` hold, in order: from those this computer keeps, the others
    /// fetched (and, with `keep`, kept). Missing or Bad as `whole` says them.
    pub(super) fn join_parts(&mut self, names: &[Value], now: u64, keep: bool) -> Result<Vec<u8>, Whole> {
        let mut bytes = Vec::new();
        for name in names {
            let Some(name) = name.as_str().filter(|n| part_name_ok(n)) else { return Err(Whole::Bad) };
            if let Some(part) = self.kept_part(name) {
                bytes.extend_from_slice(&part);
                continue;
            }
            let Ok(Some((body, _))) = self.transport.get(name) else { return Err(Whole::Missing) };
            let plain = match self.open_any(name, &body) {
                Ok(p) => p,
                Err(Unopened::NoKey(_) | Unopened::SpaceKey(_) | Unopened::Outside) => return Err(Whole::Missing),
                Err(Unopened::Damaged) => return Err(Whole::Bad),
            };
            let keys = self.keys_in(Self::block_space(&body).as_deref()).cloned().unwrap_or_else(|| self.keys.clone());
            let Some(plain) = unpack_bytes(&plain).filter(|p| p.len() >= 16 && p.starts_with(PART_MAGIC)) else { return Err(Whole::Bad) };
            let part = &plain[16..];
            // An empty one in its place (a place that cannot delete, `collect_parts`): gone.
            if keys.part_name(part) != name {
                return Err(if part.is_empty() { Whole::Missing } else { Whole::Bad });
            }
            bytes.extend_from_slice(part);
            if keep {
                self.keep_part(name, part);
            }
            self.parts_known.insert(name.to_string(), now);
        }
        Ok(bytes)
    }

    /// Part `name` as this computer keeps it, when it is there and holds what its name says.
    /// Read, it is kept another while (`prune_parts`).
    fn kept_part(&self, name: &str) -> Option<Vec<u8>> {
        let path = self.parts_dir.as_ref()?.join(name);
        let part = std::fs::read(&path).ok()?;
        if self.keys.part_name(&part) != name {
            let _ = std::fs::remove_file(&path);
            return None;
        }
        let _ = std::fs::File::options().write(true).open(&path).and_then(|f| f.set_modified(std::time::SystemTime::now()));
        Some(part)
    }

    /// Keeps part `name` on this computer (`parts_dir`), unless it is there already.
    fn keep_part(&self, name: &str, part: &[u8]) {
        let Some(dir) = self.parts_dir.as_ref().filter(|_| part_name_ok(name)) else { return };
        let path = dir.join(name);
        if path.is_file() || std::fs::create_dir_all(dir).is_err() {
            return;
        }
        if let Err(e) = crate::files::write_replace_unsynced(&path, part) {
            log::warn!("sync: a part of a large value was not kept on this computer: {e}");
        }
    }

    /// Lets go of the parts kept on this computer that were not read or written for
    /// `PART_KEPT` (a large value that changed since has others), and of those used longest
    /// ago past `PARTS_KEPT_BYTES`. How many.
    pub fn prune_parts(&self) -> usize {
        self.prune_parts_to(PARTS_KEPT_BYTES)
    }

    pub(super) fn prune_parts_to(&self, most: u64) -> usize {
        let Some(dir) = &self.parts_dir else { return 0 };
        let old = std::time::SystemTime::now() - Duration::from_millis(PART_KEPT);
        let mut kept: Vec<(std::time::SystemTime, u64, std::path::PathBuf)> = std::fs::read_dir(dir).into_iter().flatten().flatten()
            .filter_map(|e| e.metadata().ok().and_then(|m| Some((m.modified().ok()?, m.len(), e.path()))))
            .collect();
        kept.sort();
        let mut total: u64 = kept.iter().map(|k| k.1).sum();
        let mut gone = 0;
        for (used, size, path) in kept {
            if used >= old && total <= most {
                break;
            }
            if std::fs::remove_file(&path).is_ok() {
                total -= size;
                gone += 1;
            }
        }
        gone
    }

    /// Whether block `name` waits for a part still (`PART_WAIT`), or is given up on.
    pub(super) fn part_late(&mut self, name: &str, now: u64) -> bool {
        let since = *self.batch_wait.entry(format!("parts:{name}")).or_insert(now);
        if now < since + PART_WAIT {
            return true;
        }
        self.batch_wait.remove(&format!("parts:{name}"));
        false
    }

    /// Adds the parts blocks `names` list to `listed`; false when one does not open (it may
    /// list parts: then none goes).
    fn parts_listed<'a>(&self, names: impl Iterator<Item = &'a str>, listed: &mut HashSet<String>) -> Result<bool, Failure> {
        for name in names {
            let Some((body, _)) = self.transport.get(name)? else { continue };
            // A space this computer is not in: its blocks list parts sealed in it, which this
            // computer cannot open either and so never takes for unlisted below.
            let plain = match self.open_any(name, &body) {
                Ok(p) => p,
                Err(Unopened::Outside) => continue,
                Err(_) => return Ok(false),
            };
            let doc = unpack(&plain).unwrap_or(Value::Null);
            listed.extend(doc.get("parts").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).map(String::from));
        }
        Ok(true)
    }

    /// Deletes each part no block lists that was written more than `PART_KEPT` ago and was
    /// found so at the look before too (`doomed`, a day earlier): a computer that has just
    /// found it at the place and is about to list it again has done so by then. Reads every
    /// block of the place; does nothing when one does not open (it may list parts). A place
    /// that cannot delete: the part is written over with an empty one. How many went.
    pub fn collect_parts(&mut self, now: u64, doomed: &mut HashSet<String>) -> Result<usize, Failure> {
        let (changes, next) = self.transport.changes(0, Duration::ZERO)?;
        let (parts, blocks): (Vec<_>, Vec<_>) = changes.into_iter().partition(|c| c.name.starts_with('p'));
        if parts.is_empty() {
            return Ok(0);
        }
        let mut listed = HashSet::new();
        if !self.parts_listed(blocks.iter().map(|c| c.name.as_str()), &mut listed)? {
            return Ok(0);
        }
        // Reading every block takes a while: one written meanwhile may list a part it found at
        // the place (`send_parts`). Read those too before anything goes.
        let (since, _) = self.transport.changes(next, Duration::ZERO)?;
        if !self.parts_listed(since.iter().filter(|c| !c.name.starts_with('p')).map(|c| c.name.as_str()), &mut listed)? {
            return Ok(0);
        }
        let mut done = 0;
        let before = std::mem::take(doomed);
        for c in parts.into_iter().filter(|c| !listed.contains(&c.name)) {
            let Some((body, seq)) = self.transport.get(&c.name)? else { continue };
            let Some(plain) = self.open_any(&c.name, &body).ok().and_then(|p| unpack_bytes(&p)) else { continue };
            if plain.len() < 16 || !plain.starts_with(PART_MAGIC) {
                continue;
            }
            let at = u64::from_be_bytes(plain[8..16].try_into().unwrap_or_default());
            if at + PART_KEPT > now {
                continue;
            }
            if !before.contains(&c.name) {
                doomed.insert(c.name.clone());
                continue;
            }
            match self.transport.delete(&c.name, seq) {
                Ok(true) => {
                    done += 1;
                    self.parts_known.remove(&c.name);
                    continue;
                }
                // Written again meanwhile: in use.
                Err(PutError::Conflict(_)) => continue,
                Err(PutError::Failed(f)) => return Err(f),
                Ok(false) => {}
            }
            if plain.len() == 16 {
                continue;
            }
            let empty = [&PART_MAGIC[..], &now.to_be_bytes()].concat();
            let Some(sealed) = self.seal_in(Self::block_space(&body).as_deref(), &c.name, &pack_bytes(&empty)) else { continue };
            match self.transport.put(&c.name, &sealed, Some(seq)) {
                Ok(_) => {
                    done += 1;
                    self.parts_known.remove(&c.name);
                }
                // Sent again meanwhile: in use.
                Err(PutError::Conflict(_)) => {}
                Err(PutError::Failed(f)) => return Err(f),
            }
        }
        Ok(done)
    }
}
