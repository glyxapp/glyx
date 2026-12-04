//! Where a folder group's files are (docs/sync.md §8): a folder on this computer's disk (a
//! network share, or one a sync program carries), a WebDAV share, or an S3 bucket. The group and
//! its blocks are the same files in each (folder.rs, member.rs); a place only reads, lists and
//! writes them. What this computer saw of them (folder.rs `kept`) is not the place's: it stays on
//! this computer's disk, whatever the place.
//!
//! Paths are `/`-separated and relative to the group's root: `o/<name>`, `d/<id>.json`,
//! `glyx-sync.json`.

mod http;
mod s3;
mod webdav;

use std::io;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde_json::{json, Value};

pub use s3::S3;
pub use webdav::WebDav;

/// What a place says of one file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Stat {
    pub size: u64,
    /// When it was last written, in ms since 1970, by the place's own clock (`Place::now_ms`).
    pub modified_ms: u64,
}

/// One place a group is kept in.
pub trait Place: Send + Sync {
    /// A file's bytes; None when it is not there.
    fn read(&self, path: &str) -> io::Result<Option<Vec<u8>>>;

    /// A file's bytes and what they were when read, in one go where the place gives both at once
    /// (a GET answers with the time): a look at a block that moved needs both.
    fn read_stat(&self, path: &str) -> io::Result<Option<(Vec<u8>, Stat)>> {
        let Some(stat) = self.stat(path)? else { return Ok(None) };
        Ok(self.read(path)?.map(|body| (body, stat)))
    }

    /// A file's size and time; None when it is not there, or is not a file.
    fn stat(&self, path: &str) -> io::Result<Option<Stat>>;

    /// The files of `dir` (not what is in its folders), with their size and time. A folder that
    /// is not there is `NotFound` where a place has folders; a bucket has none and lists nothing.
    fn list(&self, dir: &str) -> io::Result<Vec<(String, Stat)>>;

    /// Puts `bytes` in the file's place whole, as atomically as the place allows: beside it under
    /// a name with `by` (this computer) in it, then renamed over, on a disk; one PUT elsewhere.
    /// The folder it goes in must be there (`make_dir`). Returns what the file is now, when the
    /// place tells it without being asked again.
    fn write(&self, path: &str, bytes: &[u8], by: &str) -> io::Result<Option<Stat>>;

    /// Takes a file out; done already when it is not there.
    fn remove(&self, path: &str) -> io::Result<()>;

    /// Makes the folder `dir` ("" for the group's root), and those it is in, where a place has
    /// folders.
    fn make_dir(&self, dir: &str) -> io::Result<()>;

    /// Whether the group's root holds nothing at all, folders included: where a group is started.
    fn is_empty(&self) -> io::Result<bool>;

    /// The place's clock now, as near as this computer can tell, never ahead of it: a file's age
    /// (`Stat::modified_ms`) is worked out from it, and a server's clock can be off this one's.
    fn now_ms(&self) -> u64 {
        crate::svc::storage::now_ms()
    }

    /// How often a wait for a change looks at the place again. A look across a network is a
    /// few calls (a listing of the blocks, and of the records and the keyring), which a bucket
    /// bills by the thousand: those look less often than a disk.
    fn look_every(&self) -> std::time::Duration {
        std::time::Duration::from_secs(3)
    }

    /// Where it is, for a person: a folder's path, an address. Never a password.
    fn describe(&self) -> String;

    /// The folder on this computer's disk, when the place is one.
    fn local(&self) -> Option<&Path> {
        None
    }

    /// What is kept of it to reach it again (`from_json`): the address for the state file, the
    /// user and password or keys for Credential Manager.
    fn to_json(&self) -> (Value, Value);
}

/// A place as `Place::to_json` kept it.
pub fn from_json(public: &Value, secret: &Value) -> Result<Arc<dyn Place>, String> {
    match public.get("kind").and_then(Value::as_str) {
        Some("folder") => Ok(Arc::new(Local::new(Path::new(public.get("path").and_then(Value::as_str).ok_or("a folder with no path")?)))),
        Some("webdav") => Ok(Arc::new(WebDav::from_json(public, secret)?)),
        Some("s3") => Ok(Arc::new(S3::from_json(public, secret)?)),
        #[cfg(test)]
        Some("memory") => testing::Memory::found(public).map(|m| m as Arc<dyn Place>).ok_or_else(|| "no such place in memory".into()),
        other => Err(format!("a place of a kind this Glyx does not know ({})", other.unwrap_or("none"))),
    }
}

/// A folder on this computer's disk.
pub struct Local {
    root: PathBuf,
}

fn stat_of(meta: &std::fs::Metadata) -> Stat {
    let modified_ms = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
    Stat { size: meta.len(), modified_ms }
}

/// `Ok(None)` for a file that is not there.
fn missing_is_none<T>(r: io::Result<T>) -> io::Result<Option<T>> {
    match r {
        Ok(v) => Ok(Some(v)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

impl Local {
    pub fn new(root: &Path) -> Local {
        Local { root: root.to_path_buf() }
    }

    fn at(&self, path: &str) -> PathBuf {
        let mut full = self.root.clone();
        for part in path.split('/').filter(|p| !p.is_empty()) {
            full.push(part);
        }
        full
    }
}

impl Place for Local {
    fn read(&self, path: &str) -> io::Result<Option<Vec<u8>>> {
        missing_is_none(std::fs::read(self.at(path)))
    }

    fn read_stat(&self, path: &str) -> io::Result<Option<(Vec<u8>, Stat)>> {
        let Some(stat) = self.stat(path)? else { return Ok(None) };
        Ok(missing_is_none(std::fs::read(self.at(path)))?.map(|body| (body, stat)))
    }

    fn stat(&self, path: &str) -> io::Result<Option<Stat>> {
        Ok(missing_is_none(std::fs::metadata(self.at(path)))?.filter(std::fs::Metadata::is_file).map(|m| stat_of(&m)))
    }

    fn list(&self, dir: &str) -> io::Result<Vec<(String, Stat)>> {
        let mut out = Vec::new();
        for e in std::fs::read_dir(self.at(dir))?.flatten() {
            // The file's own times, as a look at it alone gives them: a directory's listing of a
            // share can lag behind them.
            if let Some(m) = std::fs::metadata(e.path()).ok().filter(std::fs::Metadata::is_file) {
                out.push((e.file_name().to_string_lossy().into_owned(), stat_of(&m)));
            }
        }
        Ok(out)
    }

    /// Beside itself under a name of this computer's own, then renamed over: a reader, and a
    /// sync program, see the old file or the new one.
    fn write(&self, path: &str, bytes: &[u8], by: &str) -> io::Result<Option<Stat>> {
        use std::io::Write as _;
        let full = self.at(path);
        let tmp = full.with_extension(format!("{by}.tmp"));
        let written = (|| {
            let mut f = std::fs::File::create(&tmp)?;
            f.write_all(bytes)?;
            f.sync_all()?;
            std::fs::rename(&tmp, &full)
        })();
        if let Err(e) = written {
            let _ = std::fs::remove_file(&tmp);
            return Err(e);
        }
        Ok(std::fs::metadata(&full).ok().map(|m| stat_of(&m)))
    }

    fn remove(&self, path: &str) -> io::Result<()> {
        missing_is_none(std::fs::remove_file(self.at(path))).map(|_| ())
    }

    fn make_dir(&self, dir: &str) -> io::Result<()> {
        std::fs::create_dir_all(self.at(dir))
    }

    fn is_empty(&self) -> io::Result<bool> {
        Ok(std::fs::read_dir(&self.root)?.next().is_none())
    }

    fn describe(&self) -> String {
        self.root.display().to_string()
    }

    fn local(&self) -> Option<&Path> {
        Some(&self.root)
    }

    fn to_json(&self) -> (Value, Value) {
        (json!({ "kind": "folder", "path": self.root.to_string_lossy() }), json!({}))
    }
}

#[cfg(test)]
pub mod testing;

#[cfg(test)]
mod tests;

#[cfg(test)]
mod remote_tests;
