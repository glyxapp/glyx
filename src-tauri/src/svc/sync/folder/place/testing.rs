//! What the tests of a folder group run on: a place in memory, and a `Spot`, which makes the
//! places of one test on the disk, in memory, or on a WebDAV share or in an S3 bucket, so the
//! same test runs on each.

use std::collections::{BTreeMap, BTreeSet};
use std::io;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

use super::{Local, Place, Stat};

/// The time of a write in memory: later than any before it, so a test that carries the newer
/// of two files (as a sync program does) never finds two of the same time.
fn tick() -> u64 {
    static LAST: AtomicU64 = AtomicU64::new(0);
    let now = crate::svc::storage::now_ms();
    let mut prev = LAST.load(Ordering::Relaxed);
    loop {
        let next = now.max(prev + 1);
        match LAST.compare_exchange(prev, next, Ordering::Relaxed, Ordering::Relaxed) {
            Ok(_) => return next,
            Err(p) => prev = p,
        }
    }
}

/// The places in memory made so far, so one kept by `to_json` is found again by `from_json`.
fn made() -> &'static Mutex<BTreeMap<u64, Arc<Memory>>> {
    static MADE: std::sync::OnceLock<Mutex<BTreeMap<u64, Arc<Memory>>>> = std::sync::OnceLock::new();
    MADE.get_or_init(Default::default)
}

/// A place in memory, with folders as a disk has them (a write into a folder not made fails, as
/// it would on a disk or a WebDAV share), and like the places across a network it does not say
/// what a file is after a write.
pub struct Memory {
    id: u64,
    files: Mutex<BTreeMap<String, (Vec<u8>, u64)>>,
    dirs: Mutex<BTreeSet<String>>,
}

fn parent(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(dir, _)| dir)
}

fn clean(path: &str) -> String {
    path.split('/').filter(|p| !p.is_empty()).collect::<Vec<_>>().join("/")
}

fn missing(what: &str) -> io::Error {
    io::Error::new(io::ErrorKind::NotFound, format!("no folder {what:?} in memory"))
}

impl Memory {
    pub fn new() -> Arc<Memory> {
        static IDS: AtomicU64 = AtomicU64::new(1);
        let me = Arc::new(Memory { id: IDS.fetch_add(1, Ordering::Relaxed), files: Default::default(), dirs: Default::default() });
        made().lock().unwrap().insert(me.id, me.clone());
        me
    }

    pub fn found(public: &Value) -> Option<Arc<Memory>> {
        made().lock().unwrap().get(&public.get("id")?.as_u64()?).cloned()
    }

    /// Gives a file another time; false when it is not there.
    pub fn set_modified(&self, path: &str, ms: u64) -> bool {
        self.files.lock().unwrap().get_mut(&clean(path)).map(|f| f.1 = ms).is_some()
    }

    /// A file as another place had it, with its time: what a sync program brings.
    pub fn put_at(&self, path: &str, bytes: Vec<u8>, ms: u64) {
        let path = clean(path);
        self.make_dir(parent(&path)).unwrap();
        self.files.lock().unwrap().insert(path, (bytes, ms));
    }

    pub fn get_at(&self, path: &str) -> Option<(Vec<u8>, u64)> {
        self.files.lock().unwrap().get(&clean(path)).cloned()
    }
}

impl Place for Memory {
    fn read(&self, path: &str) -> io::Result<Option<Vec<u8>>> {
        Ok(self.get_at(path).map(|f| f.0))
    }

    fn stat(&self, path: &str) -> io::Result<Option<Stat>> {
        Ok(self.get_at(path).map(|(b, at)| Stat { size: b.len() as u64, modified_ms: at }))
    }

    fn list(&self, dir: &str) -> io::Result<Vec<(String, Stat)>> {
        let dir = clean(dir);
        if !self.dirs.lock().unwrap().contains(&dir) {
            return Err(missing(&dir));
        }
        Ok(self.files.lock().unwrap().iter().filter(|(k, _)| parent(k) == dir).map(|(k, (b, at))| (k.rsplit('/').next().unwrap_or(k).to_string(), Stat { size: b.len() as u64, modified_ms: *at })).collect())
    }

    fn write(&self, path: &str, bytes: &[u8], _by: &str) -> io::Result<Option<Stat>> {
        let path = clean(path);
        if !self.dirs.lock().unwrap().contains(parent(&path)) {
            return Err(missing(parent(&path)));
        }
        self.files.lock().unwrap().insert(path, (bytes.to_vec(), tick()));
        Ok(None)
    }

    fn remove(&self, path: &str) -> io::Result<()> {
        self.files.lock().unwrap().remove(&clean(path));
        Ok(())
    }

    fn make_dir(&self, dir: &str) -> io::Result<()> {
        let mut dirs = self.dirs.lock().unwrap();
        let mut at = clean(dir);
        loop {
            dirs.insert(at.clone());
            if at.is_empty() {
                return Ok(());
            }
            at = parent(&at).to_string();
        }
    }

    fn is_empty(&self) -> io::Result<bool> {
        let dirs = self.dirs.lock().unwrap();
        if !dirs.contains("") {
            return Err(missing(""));
        }
        Ok(dirs.len() == 1 && self.files.lock().unwrap().is_empty())
    }

    fn describe(&self) -> String {
        format!("memory {}", self.id)
    }

    fn to_json(&self) -> (Value, Value) {
        (json!({ "kind": "memory", "id": self.id }), json!({}))
    }
}

/// Makes the place a name stands for, on a WebDAV share or in a bucket.
pub type Maker = Box<dyn Fn(&str) -> Arc<dyn Place> + Send + Sync>;

pub enum Kind {
    Disk,
    Memory,
    Remote(Maker),
}

/// Where one test's places are made.
pub struct Spot {
    /// The test's own folder on this computer: each computer's own files (what it saw of the
    /// place, its store), and the places themselves when they are on the disk.
    pub root: PathBuf,
    pub label: String,
    test: String,
    kind: Kind,
    places: Mutex<BTreeMap<String, Arc<dyn Place>>>,
    memories: Mutex<BTreeMap<String, Arc<Memory>>>,
}

impl Spot {
    pub fn new(test: &str, label: &str, kind: Kind) -> Spot {
        let root = std::env::temp_dir().join(format!("glyx-sync-{test}-{label}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        Spot { root, label: label.into(), test: test.into(), kind, places: Default::default(), memories: Default::default() }
    }

    /// The test on a disk, and in memory.
    pub fn both(test: &str) -> [Spot; 2] {
        [Spot::new(test, "disk", Kind::Disk), Spot::new(test, "memory", Kind::Memory)]
    }

    pub fn is_remote(&self) -> bool {
        matches!(self.kind, Kind::Remote(_))
    }

    /// The place `name` stands for: the same one each time.
    pub fn place(&self, name: &str) -> Arc<dyn Place> {
        let mut places = self.places.lock().unwrap();
        places.entry(name.to_string()).or_insert_with(|| match &self.kind {
            Kind::Disk => Arc::new(Local::new(&self.root.join(name))),
            Kind::Memory => {
                let m = Memory::new();
                self.memories.lock().unwrap().insert(name.to_string(), m.clone());
                m
            }
            Kind::Remote(make) => make(&format!("{}-{name}", self.test)),
        }).clone()
    }

    /// The folder of place `name`, when it is on the disk.
    pub fn path(&self, name: &str) -> Option<PathBuf> {
        matches!(self.kind, Kind::Disk).then(|| self.root.join(name))
    }

    fn memory(&self, name: &str) -> Option<Arc<Memory>> {
        self.place(name);
        self.memories.lock().unwrap().get(name).cloned()
    }

    /// Where computer `id` keeps what it saw of the place.
    pub fn kept(&self, id: &str) -> PathBuf {
        self.root.join(id).join("seen.json")
    }

    /// Gives a file of place `name` the time `ms`, where a test can (the disk, the memory).
    pub fn set_modified(&self, name: &str, path: &str, ms: u64) -> bool {
        if let Some(dir) = self.path(name) {
            let file = path.split('/').fold(dir, |p, part| p.join(part));
            let at = std::time::UNIX_EPOCH + std::time::Duration::from_millis(ms);
            return std::fs::File::options().write(true).open(file).and_then(|f| f.set_modified(at)).is_ok();
        }
        self.memory(name).is_some_and(|m| m.set_modified(path, ms))
    }

    /// A file of place `from` copied over the one of place `to`, with its time where the place
    /// keeps it, as a sync program brings it.
    pub fn copy(&self, from: &str, to: &str, path: &str) {
        if let (Some(f), Some(t)) = (self.path(from), self.path(to)) {
            let (src, dst) = (path.split('/').fold(f, |p, part| p.join(part)), path.split('/').fold(t, |p, part| p.join(part)));
            std::fs::create_dir_all(dst.parent().unwrap()).unwrap();
            std::fs::copy(src, dst).unwrap();
        } else if let (Some(f), Some(t)) = (self.memory(from), self.memory(to)) {
            let (bytes, at) = f.get_at(path).unwrap();
            t.put_at(path, bytes, at);
        } else {
            let bytes = self.place(from).read(path).unwrap().unwrap();
            let to = self.place(to);
            to.make_dir(parent(path)).unwrap();
            to.write(path, &bytes, "carry").unwrap();
        }
    }
}

impl Drop for Spot {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}
