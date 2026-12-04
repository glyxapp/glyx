//! Writing files so that a crash never leaves one half written, and reading them so that a file
//! that cannot be read now is never taken for one that is not there.

use std::io::Write as _;
use std::path::{Path, PathBuf};

/// Writes through `<file>.tmp` and renames it over the file, so a crash or a full disk never
/// leaves the file half written: it is either the old one or the new one. The new bytes reach
/// the disk before the rename, so a power cut right after cannot leave an empty file in its place.
pub fn write_replace(path: &Path, data: &[u8]) -> std::io::Result<()> {
    write_through_tmp(path, data, true)
}

/// `write_replace` for a file that can be made again (a cache): renamed into place the same way,
/// so a crash of Glyx leaves the old file or the new one, but the bytes are not forced to the
/// disk first. A power cut right after may leave it damaged, which its reader takes for no cache;
/// in exchange a cache of some hundred KB rewritten at every refresh costs no flush each time.
pub fn write_replace_unsynced(path: &Path, data: &[u8]) -> std::io::Result<()> {
    write_through_tmp(path, data, false)
}

fn write_through_tmp(path: &Path, data: &[u8], sync: bool) -> std::io::Result<()> {
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let tmp = path.with_file_name(format!("{name}.tmp"));
    held_retry(false, || {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(data)?;
        if sync {
            f.sync_all()?;
        }
        Ok(())
    })?;
    held_retry(true, || std::fs::rename(&tmp, path))?;
    if sync {
        // The rename is in the file system's journal, which reaches the disk some seconds later
        // by itself: a power cut before that would bring the old file back. A flush of the file
        // in its place writes the journal out now. The file is saved either way, so a refusal
        // here (a scanner has it open) is not an error of the write.
        let _ = std::fs::OpenOptions::new().write(true).open(path).and_then(|f| f.sync_all());
    }
    Ok(())
}

/// How long a write waits, in all, for another program to let go of the file.
const HELD_WAITS_MS: [u64; 4] = [10, 20, 40, 80];

/// Runs `f`, and again after a short wait while it fails because another program has the file
/// open: an antivirus or a sync client (OneDrive) reads a file right after it is written, and
/// the indexer and Explorer's preview do too. They let go within some ten ms; a write that gave
/// up at once would be refused for what the next try gets. `replacing`: `f` renames over the
/// file, which Windows refuses as "access denied" while someone has the old one open.
fn held_retry<T>(replacing: bool, mut f: impl FnMut() -> std::io::Result<T>) -> std::io::Result<T> {
    for ms in HELD_WAITS_MS {
        match f() {
            Err(e) if held(&e, replacing) => std::thread::sleep(std::time::Duration::from_millis(if cfg!(test) { 0 } else { ms })),
            done => return done,
        }
    }
    f()
}

/// Whether `e` says another program holds the file (Windows: a sharing or lock violation, and
/// for a rename over it, access denied).
fn held(e: &std::io::Error, replacing: bool) -> bool {
    const ACCESS_DENIED: i32 = 5;
    const SHARING_VIOLATION: i32 = 32;
    const LOCK_VIOLATION: i32 = 33;
    cfg!(windows) && matches!(e.raw_os_error(), Some(SHARING_VIOLATION | LOCK_VIOLATION) | Some(ACCESS_DENIED) if replacing || e.raw_os_error() != Some(ACCESS_DENIED))
}

/// The bytes `v` takes written as JSON (0 if it cannot be), counted as they are written: what a
/// quota or a size limit asks of a value is its length, not a copy of it in memory.
pub fn json_len<T: serde::Serialize + ?Sized>(v: &T) -> usize {
    struct Count(usize);
    impl std::io::Write for Count {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            self.0 += buf.len();
            Ok(buf.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let mut count = Count(0);
    match serde_json::to_writer(&mut count, v) {
        Ok(()) => count.0,
        Err(_) => 0,
    }
}

/// A file's bytes; `None` only when it is not there (`NotFound`). Any other error (a file locked
/// by another program, a cloud file not downloaded yet, a share gone away) is an error: the file
/// is there, and writing over it as if it were not would lose what it holds.
pub fn read_opt(path: &Path) -> std::io::Result<Option<Vec<u8>>> {
    match std::fs::read(path) {
        Ok(b) => Ok(Some(b)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

/// Sets a damaged file aside as `<file>.damaged`, so what it held is kept for the user while a
/// new one is written. False when it could not be moved (then nothing may be written over it).
pub fn set_aside(path: &Path) -> bool {
    std::fs::rename(path, damaged_path(path, std::time::SystemTime::now())).is_ok()
}

/// Where `set_aside` keeps a damaged file: `<file>.damaged`, or, when one damaged before is kept
/// there, `<file>.damaged-<stamp>` (`-<stamp>-2` and on within one second), so a second damage
/// never takes the place of the first. None of these end in `.json`: the folders' listings
/// never take one for a file of theirs.
fn damaged_path(path: &Path, now: std::time::SystemTime) -> PathBuf {
    let with = |suffix: &str| {
        let mut p = path.as_os_str().to_owned();
        p.push(suffix);
        PathBuf::from(p)
    };
    let taken = |p: &Path| std::fs::symlink_metadata(p).is_ok();
    let first = with(".damaged");
    if !taken(&first) {
        return first;
    }
    let stamp = crate::stamp::utc_stamp(now);
    (1..)
        .map(|n| with(&if n == 1 { format!(".damaged-{stamp}") } else { format!(".damaged-{stamp}-{n}") }))
        .find(|p| !taken(p))
        .unwrap_or(first)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_value_is_as_long_as_its_json() {
        for v in [serde_json::json!(null), serde_json::json!("hà \"nội\"\n"), serde_json::json!({ "a": [1, 2.5, { "b": "c" }], "d": true })] {
            assert_eq!(json_len(&v), serde_json::to_vec(&v).unwrap().len(), "{v}");
        }
        assert_eq!(json_len(&Some(&serde_json::json!([1, 2]))), 5);
    }

    #[test]
    #[cfg(windows)]
    fn a_file_another_program_holds_is_tried_again() {
        let held_by = |code: i32| std::io::Error::from_raw_os_error(code);
        // A scanner lets go after two tries: the write gets through.
        let mut tries = 0;
        let r = held_retry(false, || {
            tries += 1;
            if tries < 3 { Err(held_by(32)) } else { Ok(tries) }
        });
        assert_eq!(r.unwrap(), 3);
        // Still held after every wait: the error goes back, once per try and one last.
        let mut tries = 0;
        let r: std::io::Result<()> = held_retry(true, || {
            tries += 1;
            Err(held_by(5))
        });
        assert_eq!((r.unwrap_err().raw_os_error(), tries), (Some(5), HELD_WAITS_MS.len() + 1));
        // "Access denied" to a file being made is not someone holding it, and no other error is.
        for (code, replacing) in [(5, false), (2, true), (112, true)] {
            let mut tries = 0;
            let r: std::io::Result<()> = held_retry(replacing, || {
                tries += 1;
                Err(held_by(code))
            });
            assert_eq!((r.is_err(), tries), (true, 1), "{code}");
        }
    }

    #[test]
    fn a_cache_file_is_replaced_whole_too() {
        let dir = std::env::temp_dir().join(format!("glyx-files-unsynced-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("c.json");
        write_replace_unsynced(&f, b"one").unwrap();
        write_replace_unsynced(&f, b"two").unwrap();
        assert_eq!(std::fs::read(&f).unwrap(), b"two");
        assert!(!dir.join("c.json.tmp").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn replaces_whole_and_tells_missing_from_unreadable() {
        let dir = std::env::temp_dir().join(format!("glyx-files-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("a.json");
        assert!(read_opt(&f).unwrap().is_none());
        write_replace(&f, b"one").unwrap();
        write_replace(&f, b"two").unwrap();
        assert_eq!(read_opt(&f).unwrap().as_deref(), Some(&b"two"[..]));
        assert!(!dir.join("a.json.tmp").exists());
        // A folder where the file should be cannot be read: an error, not "not there".
        std::fs::create_dir_all(dir.join("b.json")).unwrap();
        assert!(read_opt(&dir.join("b.json")).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_second_damaged_file_never_replaces_the_first() {
        let dir = std::env::temp_dir().join(format!("glyx-files-damaged-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("a.json");
        for bytes in ["{ one", "{ two", "{ three"] {
            std::fs::write(&f, bytes).unwrap();
            assert!(set_aside(&f));
        }
        let mut kept: Vec<String> = std::fs::read_dir(&dir).unwrap().flatten().map(|e| std::fs::read_to_string(e.path()).unwrap()).collect();
        kept.sort();
        assert_eq!(kept, ["{ one", "{ three", "{ two"]);
        assert_eq!(std::fs::read_to_string(dir.join("a.json.damaged")).unwrap(), "{ one");
        // Within one second: numbered.
        let t = std::time::UNIX_EPOCH;
        assert_eq!(damaged_path(&f, t), dir.join("a.json.damaged-19700101-000000"));
        std::fs::write(dir.join("a.json.damaged-19700101-000000"), "").unwrap();
        assert_eq!(damaged_path(&f, t), dir.join("a.json.damaged-19700101-000000-2"));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
