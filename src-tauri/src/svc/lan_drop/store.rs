//! Where received files go, and how (docs/lan-drop.md §5.1). A file's name comes from another
//! device and is never trusted: no folders, nothing Windows forbids, no device names, never over
//! a file already there. Bytes go to a `.part` file as they come; only a whole file, whose SHA-256
//! matches when the sender gave one, is renamed to its name, then marked as come from another
//! computer (Mark-of-the-Web), as a browser marks what it downloads.

use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt as _;

const MAX_NAME: usize = 180;
const RESERVED: [&str; 22] = [
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// A file name another device sent, made safe to create in the folder: its last part only, no
/// character Windows forbids, no trailing dot or space, not a device name, not too long (the
/// extension kept).
pub fn clean_name(raw: &str) -> String {
    let last = raw.rsplit(['/', '\\']).next().unwrap_or("");
    let mut s: String = last
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}'))
        .map(|c| if matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*') { '_' } else { c })
        .collect();
    s = s.trim().trim_end_matches(['.', ' ']).to_string();
    // A name of dots only ("..") is nothing.
    if s.chars().all(|c| c == '.') {
        s.clear();
    }
    if s.is_empty() {
        return "file".into();
    }
    let stem = s.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    if RESERVED.contains(&stem.as_str()) {
        s = format!("_{s}");
    }
    if s.chars().count() > MAX_NAME {
        let ext: String = match s.rfind('.') {
            Some(i) if s.len() - i <= 16 && i > 0 => s[i..].to_string(),
            _ => String::new(),
        };
        let keep = MAX_NAME - ext.chars().count();
        s = s.chars().take(keep).collect::<String>() + &ext;
    }
    s
}

/// `name` in `dir`, or `name (2)`, `(3)`… when taken (by a file or a `.part` of one).
pub fn unique(dir: &Path, name: &str) -> PathBuf {
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    for n in 1.. {
        let candidate = if n == 1 { name.to_string() } else { format!("{stem} ({n}){ext}") };
        let path = dir.join(&candidate);
        if !path.exists() && !part_of(&path).exists() {
            return path;
        }
    }
    unreachable!()
}

fn part_of(path: &Path) -> PathBuf {
    let mut p = path.as_os_str().to_owned();
    p.push(".part");
    PathBuf::from(p)
}

/// Free bytes on the disk of `dir` (None when Windows will not say).
pub fn free_space(dir: &Path) -> Option<u64> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt as _;
        use windows::core::PCWSTR;
        use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
        let wide: Vec<u16> = dir.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
        let mut free = 0u64;
        // SAFETY: `wide` is a NUL-terminated UTF-16 path that outlives the call; the out pointer
        // is a valid u64; the other outs are None.
        unsafe { GetDiskFreeSpaceExW(PCWSTR(wide.as_ptr()), Some(&mut free), None, None) }.ok()?;
        Some(free)
    }
    #[cfg(not(windows))]
    {
        let _ = dir;
        None
    }
}

/// A file being received.
pub struct Incoming {
    part: PathBuf,
    target: PathBuf,
    file: tokio::fs::File,
    hash: Sha256,
    pub written: u64,
}

impl Incoming {
    /// Makes `<name>.part` in `dir` (the folder made if it is not there).
    pub async fn create(dir: &Path, raw_name: &str) -> std::io::Result<Self> {
        tokio::fs::create_dir_all(dir).await?;
        // Two files of one name sent at the same moment both found the name free, and the second
        // failed on the first's `.part` (which ended its transfer): it takes the next name.
        let mut tries = 0;
        loop {
            let target = unique(dir, &clean_name(raw_name));
            let part = part_of(&target);
            match tokio::fs::OpenOptions::new().write(true).create_new(true).open(&part).await {
                Ok(file) => return Ok(Incoming { part, target, file, hash: Sha256::new(), written: 0 }),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists && tries < 8 => tries += 1,
                Err(e) => return Err(e),
            }
        }
    }

    pub async fn write(&mut self, bytes: &[u8]) -> std::io::Result<()> {
        self.file.write_all(bytes).await?;
        self.hash.update(bytes);
        self.written += bytes.len() as u64;
        Ok(())
    }

    /// The whole file: checked against `size` and `sha256` (hex, when the sender gave one),
    /// renamed to its name (another if that was taken meanwhile), marked. Removed when it does not
    /// match. Returns where it is.
    pub async fn finish(mut self, size: u64, sha256: Option<&str>) -> Result<PathBuf, Finish> {
        self.file.flush().await.map_err(|e| Finish::Io(e.to_string()))?;
        drop(self.file);
        if self.written != size {
            let _ = tokio::fs::remove_file(&self.part).await;
            return Err(Finish::Size { got: self.written, want: size });
        }
        let got: String = self.hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
        if let Some(want) = sha256 {
            if !got.eq_ignore_ascii_case(want) {
                let _ = tokio::fs::remove_file(&self.part).await;
                return Err(Finish::Hash);
            }
        }
        let target = if self.target.exists() { unique(self.target.parent().unwrap_or(Path::new(".")), &self.target.file_name().unwrap_or_default().to_string_lossy()) } else { self.target };
        tokio::fs::rename(&self.part, &target).await.map_err(|e| Finish::Io(e.to_string()))?;
        mark_from_elsewhere(&target);
        Ok(target)
    }

    /// Stopped: the `.part` goes.
    pub async fn discard(self) {
        drop(self.file);
        let _ = tokio::fs::remove_file(&self.part).await;
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Finish {
    Size { got: u64, want: u64 },
    Hash,
    Io(String),
}

/// Mark-of-the-Web: the `Zone.Identifier` stream Windows reads to treat a file as come from the
/// Internet (SmartScreen, Office's Protected View, "this file came from another computer").
pub fn mark_from_elsewhere(path: &Path) {
    #[cfg(windows)]
    {
        let mut ads = path.as_os_str().to_owned();
        ads.push(":Zone.Identifier");
        if let Err(e) = std::fs::write(PathBuf::from(ads), b"[ZoneTransfer]\r\nZoneId=3\r\n") {
            log::warn!("lan: no Mark-of-the-Web on a received file: {e}");
        }
    }
    #[cfg(not(windows))]
    let _ = path;
}

/// SHA-256 of a file, hex, for what Glyx sends (read in chunks).
pub async fn sha256_of(path: &Path) -> std::io::Result<String> {
    use tokio::io::AsyncReadExt as _;
    let mut f = tokio::fs::File::open(path).await?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 256 * 1024];
    loop {
        let n = f.read(&mut buf).await?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

/// A file type from the name, for LocalSend's `fileType`.
pub fn mime_of(name: &str) -> &'static str {
    let ext = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "heic" => "image/heic",
        "mp4" => "video/mp4",
        "mov" => "video/quicktime",
        "mp3" => "audio/mpeg",
        "pdf" => "application/pdf",
        "zip" => "application/zip",
        "txt" | "md" | "log" => "text/plain",
        "json" => "application/json",
        "apk" => "application/vnd.android.package-archive",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("glyx-lanstore-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn hostile_names_are_made_safe() {
        assert_eq!(clean_name("..\\..\\Windows\\evil.exe"), "evil.exe");
        assert_eq!(clean_name("../../etc/passwd"), "passwd");
        assert_eq!(clean_name("C:\\x\\a.txt"), "a.txt");
        assert_eq!(clean_name("a:b*c?.txt"), "a_b_c_.txt");
        assert_eq!(clean_name("CON.txt"), "_CON.txt");
        assert_eq!(clean_name("nul"), "_nul");
        assert_eq!(clean_name("report.pdf. . "), "report.pdf");
        assert_eq!(clean_name(".."), "file");
        assert_eq!(clean_name(""), "file");
        assert_eq!(clean_name("photo\u{202E}gpj.exe"), "photogpj.exe");
        let long = format!("{}.pdf", "x".repeat(300));
        let c = clean_name(&long);
        assert_eq!(c.chars().count(), MAX_NAME);
        assert!(c.ends_with(".pdf"));
        assert_eq!(clean_name(".gitignore"), ".gitignore");
    }

    #[test]
    fn a_taken_name_gets_a_number() {
        let d = dir("unique");
        std::fs::create_dir_all(&d).unwrap();
        assert_eq!(unique(&d, "a.txt"), d.join("a.txt"));
        std::fs::write(d.join("a.txt"), b"x").unwrap();
        assert_eq!(unique(&d, "a.txt"), d.join("a (2).txt"));
        std::fs::write(d.join("a (2).txt.part"), b"x").unwrap();
        assert_eq!(unique(&d, "a.txt"), d.join("a (3).txt"));
        assert_eq!(unique(&d, "noext"), d.join("noext"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[tokio::test]
    async fn a_whole_file_is_renamed_and_a_bad_one_removed() {
        let d = dir("incoming");
        let mut f = Incoming::create(&d, "../note.txt").await.unwrap();
        f.write(b"hello ").await.unwrap();
        f.write(b"world").await.unwrap();
        let want = "b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9";
        let path = f.finish(11, Some(want)).await.unwrap();
        assert_eq!(path, d.join("note.txt"));
        assert_eq!(std::fs::read(&path).unwrap(), b"hello world");
        assert!(!d.join("note.txt.part").exists());

        let mut bad = Incoming::create(&d, "note.txt").await.unwrap();
        bad.write(b"hello there").await.unwrap();
        assert_eq!(bad.finish(11, Some(want)).await, Err(Finish::Hash));
        let mut short = Incoming::create(&d, "note.txt").await.unwrap();
        short.write(b"hi").await.unwrap();
        assert_eq!(short.finish(11, None).await, Err(Finish::Size { got: 2, want: 11 }));
        let left: Vec<_> = std::fs::read_dir(&d).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(left, vec![std::ffi::OsString::from("note.txt")], "no .part left behind");
        assert_eq!(sha256_of(&path).await.unwrap(), want);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn a_received_file_is_marked_as_from_elsewhere() {
        let d = dir("motw");
        let mut f = Incoming::create(&d, "x.bin").await.unwrap();
        f.write(b"1").await.unwrap();
        let path = f.finish(1, None).await.unwrap();
        let mut ads = path.as_os_str().to_owned();
        ads.push(":Zone.Identifier");
        let zone = std::fs::read_to_string(PathBuf::from(ads)).unwrap();
        assert!(zone.contains("ZoneId=3"));
        let _ = std::fs::remove_dir_all(&d);
    }
}
