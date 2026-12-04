//! Blocks kept as files in a folder (docs/sync.md §8): a network share two computers both see,
//! or a folder a sync program (OneDrive, Dropbox, Syncthing) carries between them. Every file is
//! a block as the engine sealed it, under the block's own name, so the folder holds nothing a
//! reader of it can make sense of.
//!
//! A folder numbers nothing and refuses nothing, so this computer keeps the numbers itself, in a
//! file of its own beside its sync state (not in the folder: each computer has seen the files
//! change in its own order). A file whose bytes are no longer the ones last seen is a change, and
//! gets the next number. `put` looks before it writes, which stops a write over what this
//! computer has not read yet, but not one over what a sync program has not carried here yet:
//! two computers can write past each other. That is safe because every block says which writes
//! it includes (engine.rs `Vector`): the one that finds its own missing merges and sends again.
//!
//! Being a member of a group kept this way (who is in it, the keyring, the invites, all as
//! files in the folder too) is `member.rs`. The folder can also be a WebDAV share or an S3
//! bucket: every touch of it goes through a `Place` (place.rs), with the same files in each.

pub mod member;
pub mod place;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::transport::{Acked, Change, Failure, PutError, Sum, Transport};
use place::{Place, Stat};

/// What this computer last saw of one file: the number it gave that sight, and what the file
/// was then (its size and time, looked at first; its digest, read only when those moved).
#[derive(Debug, Clone, PartialEq, Eq)]
struct Seen {
    seq: u64,
    size: u64,
    modified: u64,
    sum: String,
    /// The file had not been touched for a while when it was read. One read right after a
    /// write is read again next time: a disk that keeps times to two seconds (FAT) gives a
    /// second write of the same size the same time, and blocks are the same size more often
    /// than not (the engine rounds them up).
    settled: bool,
}

/// How long after its time a file is taken to be at rest.
const SETTLED_MS: u64 = 3000;

#[derive(Debug, Default)]
struct Sights {
    seq: u64,
    files: BTreeMap<String, Seen>,
    /// Whether they differ from what the file of them holds.
    unsaved: bool,
}

pub struct FolderTransport {
    /// Where the blocks are: `o/<name>` in it.
    place: Arc<dyn Place>,
    /// This computer, for the name of the file a block is written through.
    device: String,
    /// The file the sights are kept in, on this computer.
    kept: PathBuf,
    sights: Mutex<Sights>,
}


/// A block's name, as the engine makes them: letters and digits only. Anything else in the
/// folder is not a block: a file being written (`.tmp`), a sync program's "conflicted copy",
/// its own bookkeeping.
fn is_block(name: &str) -> bool {
    (16..=64).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_alphanumeric())
}

fn offline(e: std::io::Error) -> Failure {
    Failure::Offline(format!("the sync folder cannot be read or written: {e}"))
}

/// Where block `name` is in the place.
fn block(name: &str) -> String {
    format!("o/{name}")
}

impl FolderTransport {
    /// The blocks of `folder`, numbered as `kept` (a file of this computer's own) says they
    /// were seen. `kept` missing or unreadable: the files are numbered from the start again,
    /// which the engine takes as a place that went back, and meets it as a new computer does.
    /// (The app opens them through a member, `open_at`; the tests of a folder alone, here.)
    #[cfg(test)]
    pub fn open(folder: &Path, kept: &Path, device: &str) -> Result<Self, Failure> {
        Self::open_at(Arc::new(place::Local::new(folder)), kept, device)
    }

    /// `open`, for the blocks of a group kept in `place`.
    pub fn open_at(place: Arc<dyn Place>, kept: &Path, device: &str) -> Result<Self, Failure> {
        place.make_dir("o").map_err(offline)?;
        let read: Value = std::fs::read(kept).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null);
        let files = read.get("files").and_then(Value::as_object).into_iter().flatten().filter_map(|(name, f)| {
            let n = |k: &str| f.get(k).and_then(Value::as_u64);
            let settled = f.get("settled").and_then(Value::as_bool).unwrap_or(false);
            Some((name.clone(), Seen { seq: n("seq")?, size: n("size")?, modified: n("modified")?, sum: f.get("sum")?.as_str()?.to_string(), settled }))
        });
        let sights = Sights { seq: read.get("seq").and_then(Value::as_u64).unwrap_or(0), files: files.collect(), unsaved: false };
        Ok(FolderTransport { place, device: device.to_string(), kept: kept.to_path_buf(), sights: Mutex::new(sights) })
    }

    fn save(&self, sights: &mut Sights) {
        if !sights.unsaved {
            return;
        }
        let files: serde_json::Map<String, Value> = sights.files.iter().map(|(n, s)| (n.clone(), json!({ "seq": s.seq, "size": s.size, "modified": s.modified, "sum": s.sum, "settled": s.settled }))).collect();
        let doc = json!({ "seq": sights.seq, "files": files });
        if let Some(dir) = self.kept.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        // Not kept (a full disk): the files are seen as changed again next time, and taken
        // again, which changes nothing.
        if crate::files::write_replace(&self.kept, doc.to_string().as_bytes()).is_ok() {
            sights.unsaved = false;
        }
    }

    /// Looks at one file: its body and the number of the sight, a new one when its bytes are
    /// not the ones last seen. None when it is not there (or is empty: a file a sync program
    /// has made room for and not filled yet). `known`: what a listing just said of it.
    fn look(&self, sights: &mut Sights, name: &str, want_body: bool, known: Option<Stat>) -> Result<Option<(Vec<u8>, u64)>, Failure> {
        let path = block(name);
        if !want_body {
            let stat = match known {
                Some(stat) => Some(stat),
                None => self.place.stat(&path).map_err(offline)?,
            };
            let Some(stat) = stat.filter(|s| s.size > 0) else { return Ok(None) };
            let same = sights.files.get(name).filter(|s| s.settled && s.size == stat.size && s.modified == stat.modified_ms).map(|s| s.seq);
            if let Some(seq) = same {
                return Ok(Some((Vec::new(), seq)));
            }
        }
        // The body and what the file was when read, together (one GET, where the place is
        // across a network).
        let Some((body, stat)) = self.place.read_stat(&path).map_err(offline)?.filter(|(body, _)| !body.is_empty()) else { return Ok(None) };
        let (size, modified) = (stat.size, stat.modified_ms);
        let sum = super::crypto::sha256_hex(&body);
        let seq = match sights.files.get(name) {
            Some(s) if s.sum == sum => s.seq,
            _ => {
                sights.seq += 1;
                sights.seq
            }
        };
        // By the place's clock: a server's can be off this computer's.
        let settled = self.place.now_ms().saturating_sub(modified) >= SETTLED_MS;
        let seen = Seen { seq, size, modified, sum, settled };
        if sights.files.get(name) != Some(&seen) {
            sights.files.insert(name.to_string(), seen);
            sights.unsaved = true;
        }
        Ok(Some((body, seq)))
    }

    /// Looks at every block in the folder, and returns those seen changed after `since`. A look
    /// for what changed since a while (`since` > 0) passes over the parts of large values
    /// (names starting with `p`, engine/parts.rs): nobody waits for one, they are fetched when a
    /// block lists them, and a large value can be hundreds of them.
    fn scan(&self, sights: &mut Sights, since: u64) -> Result<Vec<Change>, Failure> {
        // One listing, with what each file is: a place across a network is not asked file by file.
        let mut names: Vec<(String, Stat)> = self.place.list("o").map_err(offline)?.into_iter().filter(|(n, _)| is_block(n) && (since == 0 || !n.starts_with('p'))).collect();
        // In one order every time: the numbers a first look gives do not depend on the disk's.
        names.sort_by(|a, b| a.0.cmp(&b.0));
        let mut out = Vec::new();
        for (name, stat) in names {
            if let Some((_, seq)) = self.look(sights, &name, false, Some(stat))? {
                if seq > since {
                    // Who wrote it is in the block, sealed; the folder does not say.
                    out.push(Change { name, seq, by: String::new() });
                }
            }
        }
        out.sort_by_key(|c| c.seq);
        Ok(out)
    }
}

impl Transport for FolderTransport {
    fn changes(&self, since: u64, wait: Duration) -> Result<(Vec<Change>, u64), Failure> {
        let until = Instant::now() + wait;
        loop {
            let found = {
                let mut sights = self.sights.lock().unwrap();
                let changes = self.scan(&mut sights, since)?;
                self.save(&mut sights);
                (changes, sights.seq)
            };
            let left = until.saturating_duration_since(Instant::now());
            if !found.0.is_empty() || left.is_zero() {
                return Ok(found);
            }
            // A folder tells nobody of a change: it is looked at again.
            std::thread::sleep(left.min(self.place.look_every()));
        }
    }

    fn get(&self, name: &str) -> Result<Option<(Vec<u8>, u64)>, Failure> {
        if !is_block(name) {
            return Ok(None);
        }
        let mut sights = self.sights.lock().unwrap();
        let got = self.look(&mut sights, name, true, None)?;
        self.save(&mut sights);
        Ok(got)
    }

    fn put(&self, name: &str, body: &[u8], expect: Option<u64>) -> Result<u64, PutError> {
        if !is_block(name) || body.is_empty() {
            return Err(PutError::Failed(Failure::Refused("a block needs a name of letters and digits, and a body".into())));
        }
        let mut sights = self.sights.lock().unwrap();
        // As far as this computer can see: what a sync program has not brought yet, it cannot.
        let now = self.look(&mut sights, name, false, None)?.map(|(_, seq)| seq);
        if now != expect {
            self.save(&mut sights);
            return Err(PutError::Conflict(now.unwrap_or(0)));
        }
        // Whole: a reader, and a sync program, see the old file or the new one (on a disk it is
        // written beside it under a name of this computer's own, then renamed over).
        let stat = self.place.write(&block(name), body, &self.device).map_err(|e| PutError::Failed(offline(e)))?;
        // A place that did not say what the file is now leaves its time unknown: the write is
        // not settled, so the next look reads it, and notes its time then.
        let stat = stat.unwrap_or(Stat { size: body.len() as u64, modified_ms: 0 });
        sights.seq += 1;
        let seq = sights.seq;
        sights.files.insert(name.to_string(), Seen { seq, size: stat.size, modified: stat.modified_ms, sum: super::crypto::sha256_hex(body), settled: false });
        sights.unsaved = true;
        self.save(&mut sights);
        Ok(seq)
    }

    /// Nobody compares what the computers hold, and nobody knows how far each has read: the
    /// notes of deleted items are kept their full time (docs/sync.md §7.6).
    fn ack(&self, _cursor: u64, _sums: &[Sum]) -> Result<Acked, Failure> {
        Ok(Acked::default())
    }

    /// The file goes, when it is still the write this computer last saw of it. (A sync program
    /// may bring a copy back from a computer that had not seen the delete; it is then one more
    /// unlisted part, and goes at a later look.)
    fn delete(&self, name: &str, expect: u64) -> Result<bool, PutError> {
        if !is_block(name) {
            return Ok(false);
        }
        let mut sights = self.sights.lock().unwrap();
        match self.look(&mut sights, name, false, None)?.map(|(_, seq)| seq) {
            Some(seq) if seq == expect => {
                self.place.remove(&block(name)).map_err(|e| PutError::Failed(offline(e)))?;
                sights.files.remove(name);
                sights.unsaved = true;
                self.save(&mut sights);
                Ok(true)
            }
            now => {
                self.save(&mut sights);
                Err(PutError::Conflict(now.unwrap_or(0)))
            }
        }
    }

    fn has(&self, name: &str) -> Result<Option<bool>, Failure> {
        if !is_block(name) {
            return Ok(Some(false));
        }
        Ok(Some(self.place.stat(&block(name)).map_err(offline)?.is_some_and(|s| s.size > 0)))
    }
}

#[cfg(test)]
pub(in crate::svc::sync) mod tests;
