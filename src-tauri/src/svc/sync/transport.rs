//! What the engine asks of where the blocks are kept (docs/sync.md §8). The place understands
//! nothing of what it keeps: it numbers each write of a group (`seq`, only going up), lists what
//! changed after a number, and refuses a write that did not see the one before it.

use std::time::Duration;

/// One block that changed: its name, the number of the write, and the computer that wrote it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Change {
    pub name: String,
    pub seq: u64,
    pub by: String,
}

/// Why a call did not go through.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Failure {
    /// The place cannot be reached now: tried again later, nothing is lost.
    Offline(String),
    /// This computer was removed from the group: it stops, and forgets its keys.
    Removed,
    /// The place refuses (a block too large, a call it does not know): said to the user.
    Refused(String),
    /// The group is past its quota at the server (`QUOTA`): what changed here waits here.
    Full(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PutError {
    /// Another computer wrote the block since `expect`: it is at this number now.
    Conflict(u64),
    Failed(Failure),
}

/// What became of one write of several (`put_many`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Many {
    /// Written: its number.
    Done(u64),
    /// Another computer wrote the block since `expect`: it is at this number now.
    Conflict(u64),
    /// Not written, as another write of the batch was refused (a place that keeps all or none).
    NotWritten,
}

impl From<Failure> for PutError {
    fn from(f: Failure) -> Self {
        PutError::Failed(f)
    }
}

pub trait Transport: Send + Sync {
    /// The blocks written after `since`, oldest first, and the number to ask from next time.
    /// `wait`: how long to wait for one when there is none yet.
    fn changes(&self, since: u64, wait: Duration) -> Result<(Vec<Change>, u64), Failure>;
    /// A block and the number of its last write; None when there is none of that name.
    fn get(&self, name: &str) -> Result<Option<(Vec<u8>, u64)>, Failure>;
    /// Writes a block if its last write is still `expect` (None: there is none yet).
    fn put(&self, name: &str, body: &[u8], expect: Option<u64>) -> Result<u64, PutError>;
    /// Tells the place what this computer holds of some blocks (`sums`: name, the write it is
    /// at, a digest of the value), and how far it has read. Returns the names of the blocks
    /// another computer holds differently at the same write: this computer's, and any the place
    /// noted for it since it last asked.
    fn ack(&self, cursor: u64, sums: &[Sum]) -> Result<Acked, Failure>;
    /// The earlier writes the place still keeps of a block, oldest first; none where it keeps
    /// none (a place that does not, or a server told not to).
    fn versions(&self, _name: &str) -> Result<Vec<Version>, Failure> {
        Ok(Vec::new())
    }
    /// One of them, as it was sealed.
    fn version(&self, _name: &str, _seq: u64) -> Result<Option<Vec<u8>>, Failure> {
        Ok(None)
    }
    /// A count that moves when who is in the group may have changed, as the place last said
    /// it (None: it never did), and whether the group's key is to move on.
    fn news(&self) -> (Option<u64>, bool) {
        (None, false)
    }
    /// Deletes a block whose last write is still `expect`. False: the place cannot delete.
    fn delete(&self, _name: &str, _expect: u64) -> Result<bool, PutError> {
        Ok(false)
    }
    /// Whether there is a block of that name, without handing it out; None: the place cannot
    /// say so (then the block is sent, or fetched, to know).
    fn has(&self, _name: &str) -> Result<Option<bool>, Failure> {
        Ok(None)
    }
    /// Several writes: all or none where the place can keep them so (a server), one after
    /// another where it cannot (then a refused one leaves those before it written).
    fn put_many(&self, writes: &[(String, Vec<u8>, Option<u64>)]) -> Result<Vec<Many>, Failure> {
        let mut out = Vec::with_capacity(writes.len());
        for (name, body, expect) in writes {
            out.push(match self.put(name, body, *expect) {
                Ok(seq) => Many::Done(seq),
                Err(PutError::Conflict(seq)) => Many::Conflict(seq),
                Err(PutError::Failed(f)) => return Err(f),
            });
        }
        Ok(out)
    }
}

/// An earlier write of a block: its number, when it was written (ms) and by which computer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Version {
    pub seq: u64,
    pub at: u64,
    pub by: String,
}

/// What the place answers to `ack`.
#[derive(Debug, Clone, Default)]
pub struct Acked {
    /// The blocks another computer holds differently at the same write: to fetch again.
    pub differ: Vec<String>,
    /// The write every computer still in use has read up to (the least of their cursors).
    pub floor: u64,
}

/// What a computer holds of a block: its name, the write it is at, a digest of its value.
pub type Sum = (String, u64, String);

#[cfg(test)]
pub use mem::{MemPlace, MemTransport};

/// A place in memory, for the tests: what a server does, and the ways a network fails.
#[cfg(test)]
mod mem {
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use super::{Change, Failure, Many, PutError, Transport};

#[derive(Default)]
pub struct MemPlace {
    /// What each computer said it holds: name → (write, device → digest).
    sums: HashMap<String, (u64, HashMap<String, String>)>,
    /// The blocks each computer is to fetch again.
    differ: HashMap<String, Vec<String>>,
    seq: u64,
    blocks: HashMap<String, (Vec<u8>, u64, String)>,
    /// How far each computer said it has read.
    cursors: HashMap<String, u64>,
    /// How many writes it took, to tell a push that sent nothing.
    pub puts: usize,
    /// How many blocks it handed out, to tell what a pull fetched.
    pub gets: usize,
    /// How many batches of writes it took whole (`put_many`).
    pub batches: usize,
    /// How many batches it refuses first, as a server that stumbles does.
    pub refuse_batches: usize,
    /// The writes each block had before its last, oldest first.
    old: HashMap<String, Vec<(Vec<u8>, u64, String)>>,
}

/// One computer's line to a `MemPlace`.
pub struct MemTransport {
    pub place: Arc<Mutex<MemPlace>>,
    pub device: String,
    /// Cut off: every call fails as a network that is down.
    pub offline: Arc<Mutex<bool>>,
    /// The place takes this computer's writes whatever it last saw, as a folder would that two
    /// sync programs write to: a write goes over one its writer never read.
    pub blind: Arc<Mutex<bool>>,
}

impl MemTransport {
    pub fn new(place: &Arc<Mutex<MemPlace>>, device: &str) -> Self {
        place.lock().unwrap().cursors.entry(device.to_string()).or_insert(0);
        MemTransport { place: place.clone(), device: device.to_string(), offline: Arc::default(), blind: Arc::default() }
    }

    fn up(&self) -> Result<(), Failure> {
        if *self.offline.lock().unwrap() {
            return Err(Failure::Offline("no network".into()));
        }
        Ok(())
    }
}

impl MemPlace {
    /// A hostile place: block `to` now holds what block `from` holds.
    pub fn swap(&mut self, from: &str, to: &str) {
        if let Some((body, _, by)) = self.blocks.get(from).cloned() {
            self.seq += 1;
            self.blocks.insert(to.to_string(), (body, self.seq, by));
        }
    }

    /// A hostile place: one byte of block `name` changed.
    pub fn bend(&mut self, name: &str) {
        self.seq += 1;
        if let Some((body, seq, _)) = self.blocks.get_mut(name) {
            if let Some(last) = body.last_mut() {
                *last ^= 1;
            }
            *seq = self.seq;
        }
    }

    /// A place put back from a copy made before anything was written: empty, and numbering
    /// its writes from the start again.
    pub fn rewind(&mut self) {
        self.blocks.clear();
        self.sums.clear();
        self.seq = 0;
        self.cursors.values_mut().for_each(|c| *c = 0);
    }

    /// A place that is wrong, or lies: the write before the last of block `name` is handed
    /// out again as if it were a new one, by the computer that wrote it then.
    pub fn roll_back(&mut self, name: &str) -> bool {
        let Some((body, _, by)) = self.old.get(name).and_then(|all| all.last()).cloned() else { return false };
        self.seq += 1;
        let seq = self.seq;
        self.blocks.insert(name.to_string(), (body, seq, by));
        true
    }

    pub fn names(&self) -> Vec<String> {
        self.blocks.keys().cloned().collect()
    }

    /// A place that has not carried the last write of block `name` yet (a sync program behind):
    /// it shows the write before, at its number. The write held back is returned, for `carry`.
    pub fn hold_back(&mut self, name: &str) -> Option<(Vec<u8>, u64, String)> {
        let before = self.old.get(name).and_then(|all| all.last()).cloned();
        match before {
            Some(b) => self.blocks.insert(name.to_string(), b),
            None => self.blocks.remove(name),
        }
    }

    /// The write held back (`hold_back`) arrives after all: numbered as a folder numbers a file
    /// it sees change, after everything before.
    pub fn carry(&mut self, name: &str, held: (Vec<u8>, u64, String)) {
        self.seq += 1;
        let seq = self.seq;
        self.blocks.insert(name.to_string(), (held.0, seq, held.2));
    }
}

impl Transport for MemTransport {
    fn changes(&self, since: u64, _wait: Duration) -> Result<(Vec<Change>, u64), Failure> {
        self.up()?;
        let place = self.place.lock().unwrap();
        let mut out: Vec<Change> = place.blocks.iter().filter(|(_, (_, seq, _))| *seq > since).map(|(name, (_, seq, by))| Change { name: name.clone(), seq: *seq, by: by.clone() }).collect();
        out.sort_by_key(|c| c.seq);
        Ok((out, place.seq))
    }

    fn get(&self, name: &str) -> Result<Option<(Vec<u8>, u64)>, Failure> {
        self.up()?;
        let mut place = self.place.lock().unwrap();
        place.gets += 1;
        Ok(place.blocks.get(name).map(|(body, seq, _)| (body.clone(), *seq)))
    }

    fn ack(&self, cursor: u64, sums: &[super::Sum]) -> Result<super::Acked, Failure> {
        self.up()?;
        let mut place = self.place.lock().unwrap();
        let read = place.cursors.entry(self.device.clone()).or_insert(0);
        *read = (*read).max(cursor);
        let floor = place.cursors.values().copied().min().unwrap_or(0);
        let mut mine: Vec<String> = place.differ.remove(&self.device).unwrap_or_default();
        for (name, seq, digest) in sums {
            let entry = place.sums.entry(name.clone()).or_insert_with(|| (*seq, HashMap::new()));
            if entry.0 < *seq {
                *entry = (*seq, HashMap::new());
            }
            if entry.0 > *seq {
                continue;
            }
            let others: Vec<String> = entry.1.iter().filter(|(d, sum)| **d != self.device && *sum != digest).map(|(d, _)| d.clone()).collect();
            entry.1.insert(self.device.clone(), digest.clone());
            if !others.is_empty() {
                mine.push(name.clone());
                for d in others {
                    place.differ.entry(d).or_default().push(name.clone());
                }
            }
        }
        mine.sort();
        mine.dedup();
        Ok(super::Acked { differ: mine, floor })
    }

    fn put(&self, name: &str, body: &[u8], expect: Option<u64>) -> Result<u64, PutError> {
        self.up()?;
        let mut place = self.place.lock().unwrap();
        let now = place.blocks.get(name).map(|(_, seq, _)| *seq);
        if now != expect && !*self.blind.lock().unwrap() {
            return Err(PutError::Conflict(now.unwrap_or(0)));
        }
        place.seq += 1;
        place.puts += 1;
        let seq = place.seq;
        if let Some(before) = place.blocks.insert(name.to_string(), (body.to_vec(), seq, self.device.clone())) {
            place.old.entry(name.to_string()).or_default().push(before);
        }
        Ok(seq)
    }

    fn versions(&self, name: &str) -> Result<Vec<super::Version>, Failure> {
        self.up()?;
        let place = self.place.lock().unwrap();
        Ok(place.old.get(name).into_iter().flatten().map(|(_, seq, by)| super::Version { seq: *seq, at: *seq, by: by.clone() }).collect())
    }

    fn version(&self, name: &str, seq: u64) -> Result<Option<Vec<u8>>, Failure> {
        self.up()?;
        let place = self.place.lock().unwrap();
        Ok(place.old.get(name).into_iter().flatten().find(|(_, s, _)| *s == seq).map(|(body, _, _)| body.clone()))
    }

    fn delete(&self, name: &str, expect: u64) -> Result<bool, PutError> {
        self.up()?;
        let mut place = self.place.lock().unwrap();
        match place.blocks.get(name).map(|(_, seq, _)| *seq) {
            Some(seq) if seq == expect => {
                place.blocks.remove(name);
                place.seq += 1;
                Ok(true)
            }
            now => Err(PutError::Conflict(now.unwrap_or(0))),
        }
    }

    fn has(&self, name: &str) -> Result<Option<bool>, Failure> {
        self.up()?;
        Ok(Some(self.place.lock().unwrap().blocks.contains_key(name)))
    }

    /// All or none, as a server keeps them.
    fn put_many(&self, writes: &[(String, Vec<u8>, Option<u64>)]) -> Result<Vec<Many>, Failure> {
        self.up()?;
        let mut place = self.place.lock().unwrap();
        if place.refuse_batches > 0 {
            place.refuse_batches -= 1;
            return Err(Failure::Refused("the server answered 502".into()));
        }
        let blind = *self.blind.lock().unwrap();
        let now: Vec<Option<u64>> = writes.iter().map(|(name, _, _)| place.blocks.get(name).map(|(_, seq, _)| *seq)).collect();
        if !blind && writes.iter().zip(&now).any(|((_, _, expect), now)| now != expect) {
            return Ok(writes.iter().zip(&now).map(|((_, _, expect), now)| if now == expect { Many::NotWritten } else { Many::Conflict(now.unwrap_or(0)) }).collect());
        }
        place.batches += 1;
        Ok(writes.iter().map(|(name, body, _)| {
            place.seq += 1;
            place.puts += 1;
            let seq = place.seq;
            if let Some(before) = place.blocks.insert(name.clone(), (body.clone(), seq, self.device.clone())) {
                place.old.entry(name.clone()).or_default().push(before);
            }
            Many::Done(seq)
        }).collect())
    }
}
}
