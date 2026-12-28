//! The way back when a new version does not start (docs/updates.md §6). Before an update installs,
//! its installer is kept and what comes is written down; the new version counts each of its starts
//! until its dashboard has been up for a moment. At the third start in a row that never got that
//! far, before anything else runs, it offers to install the version before it again.
//!
//! Only a version that gets as far as `main` can do this: one Windows cannot load at all cannot.

use std::path::{Path, PathBuf};
use std::sync::Once;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::Digest;

/// Starts that may fail before the offer: one may be a sign-out, a crash of something else.
const TRIES: u32 = 2;
/// How long the dashboard must have been up for the new version to count as working.
const SETTLED: Duration = Duration::from_secs(10);
const FILE: &str = "update.json";

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct Watch {
    /// The version updated from, and the one updated to while it is not known to work.
    from: String,
    to: String,
    /// Starts of `to` that never settled.
    tries: u32,
    /// The installers kept, `<version>` and their SHA-256.
    kept: std::collections::BTreeMap<String, String>,
    /// The version gone back from: the automatic check does not offer it again.
    failed: Option<String>,
}

/// Beside the log, on this computer only. A dev build watches nothing, unless `GLYX_UPDATES_DIR`
/// names a folder to try this with.
fn folder() -> Option<PathBuf> {
    if cfg!(debug_assertions) {
        return std::env::var_os("GLYX_UPDATES_DIR").map(PathBuf::from);
    }
    std::env::var_os("LOCALAPPDATA").map(|d| PathBuf::from(d).join("app.glyx.desktop").join("updates"))
}

fn sum(bytes: &[u8]) -> String {
    sha2::Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

impl Watch {
    fn read(dir: &Path) -> Self {
        std::fs::read(dir.join(FILE)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    fn write(&self, dir: &Path) -> std::io::Result<()> {
        std::fs::create_dir_all(dir)?;
        let tmp = dir.join("update.json.tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(self)?)?;
        std::fs::rename(tmp, dir.join(FILE))
    }

    /// A start of version `running`: whether to offer the way back.
    fn started(&mut self, running: &str) -> bool {
        if self.to != running {
            // Another version than the one waited for: installed by hand, or gone back to.
            self.settled();
            return false;
        }
        self.tries += 1;
        self.tries > TRIES
    }

    fn settled(&mut self) {
        self.to.clear();
        self.tries = 0;
    }
}

fn installer(dir: &Path, version: &str) -> PathBuf {
    let safe: String = version.chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '+')).collect();
    dir.join(format!("Glyx_{safe}_setup.exe"))
}

/// Version `to`, whose signed installer is `bytes`, is about to be installed over `from`.
pub fn updating(from: &str, to: &str, bytes: &[u8]) {
    let Some(dir) = folder() else { return };
    if let Err(e) = keep(&dir, from, to, bytes) {
        log::warn!("the installer of {to} was not kept, so Glyx cannot go back to it later: {e}");
    }
}

fn keep(dir: &Path, from: &str, to: &str, bytes: &[u8]) -> std::io::Result<()> {
    let mut w = Watch::read(dir);
    (w.from, w.to, w.tries, w.failed) = (from.into(), to.into(), 0, None);
    // Only the one running, to go back to now, and the new one, to go back to after the next.
    w.kept.retain(|v, _| {
        let stays = v == from;
        if !stays {
            let _ = std::fs::remove_file(installer(dir, v));
        }
        stays
    });
    // Written down first: a full disk may refuse the installer, and the watch works without it.
    w.write(dir)?;
    if bytes.starts_with(b"MZ") {
        std::fs::write(installer(dir, to), bytes)?;
        w.kept.insert(to.into(), sum(bytes));
        w.write(dir)?;
    }
    Ok(())
}

/// The update did not install after all: nothing to watch.
pub fn not_updated() {
    edit(Watch::settled);
}

fn edit(f: impl FnOnce(&mut Watch)) {
    let Some(dir) = folder() else { return };
    let mut w = Watch::read(&dir);
    let was = w.clone();
    f(&mut w);
    if w != was {
        if let Err(e) = w.write(&dir) {
            log::warn!("cannot write {}: {e}", dir.join(FILE).display());
        }
    }
}

/// Whether the automatic check leaves `version` out: the user went back from it.
pub fn went_back_from(version: &str) -> bool {
    folder().is_some_and(|d| Watch::read(&d).failed.as_deref() == Some(version))
}

/// The dashboard asked for its layout: once it has been up a moment, this version works.
pub fn page_up() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        let _ = std::thread::Builder::new().name("glyx-update-settled".into()).spawn(|| {
            std::thread::sleep(SETTLED);
            edit(Watch::settled);
        });
    });
}

/// At the very start of a normal start: true when the version before is being installed instead,
/// and this one is to end.
pub fn starting(running: &str) -> bool {
    let Some(dir) = folder() else { return false };
    let mut w = Watch::read(&dir);
    if w.to.is_empty() {
        return false;
    }
    let offer = w.started(running);
    let _ = w.write(&dir);
    if !offer {
        return false;
    }
    let setup = installer(&dir, &w.from);
    // The very file that was checked when it was downloaded, or none.
    let whole = std::fs::read(&setup).is_ok_and(|b| w.kept.get(&w.from) == Some(&sum(&b)));
    let back = ask(running, &w.from, whole);
    if back {
        let went = if whole {
            // As the updater runs it: a progress bar, no questions, the user's data kept.
            std::process::Command::new(&setup).args(["/P", "/R", "/UPDATE"]).spawn()
        } else {
            std::process::Command::new("explorer.exe").arg(format!("https://github.com/glyxapp/glyx/releases/tag/v{}", w.from)).spawn()
        };
        if went.is_ok() {
            w.failed = Some(running.into());
            w.settled();
            let _ = w.write(&dir);
            return true;
        }
    }
    // Started again on the user's word: as many tries as before.
    w.tries = 0;
    let _ = w.write(&dir);
    false
}

#[cfg(windows)]
fn ask(running: &str, from: &str, kept: bool) -> bool {
    use windows::core::HSTRING;
    use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, IDYES, MB_ICONWARNING, MB_SETFOREGROUND, MB_YESNO};
    let vi = crate::lang::vietnamese();
    let text = match (vi, kept) {
        (false, true) => format!("Glyx {running} did not start {TRIES} times in a row.\n\nGo back to Glyx {from}? Your settings and data stay.\n\nNo tries {running} once more."),
        (false, false) => format!("Glyx {running} did not start {TRIES} times in a row.\n\nOpen the download page of Glyx {from}? Installing it over this one keeps your settings and data.\n\nNo tries {running} once more."),
        (true, true) => format!("Glyx {running} không khởi động được {TRIES} lần liên tiếp.\n\nQuay về Glyx {from}? Cài đặt và dữ liệu của bạn vẫn giữ nguyên.\n\nChọn No để thử lại {running}."),
        (true, false) => format!("Glyx {running} không khởi động được {TRIES} lần liên tiếp.\n\nMở trang tải Glyx {from}? Cài đè lên bản này vẫn giữ nguyên cài đặt và dữ liệu.\n\nChọn No để thử lại {running}."),
    };
    // SAFETY: both strings are null-terminated and outlive the call, which waits for the answer;
    // no window owns the box.
    unsafe { MessageBoxW(None, &HSTRING::from(text), &HSTRING::from("Glyx"), MB_YESNO | MB_ICONWARNING | MB_SETFOREGROUND) == IDYES }
}

#[cfg(not(windows))]
fn ask(_running: &str, _from: &str, _kept: bool) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offered_after_two_starts_that_never_settled() {
        let mut w = Watch { from: "1.0.0".into(), to: "1.0.1".into(), ..Watch::default() };
        assert!(!w.started("1.0.1") && !w.started("1.0.1"));
        assert!(w.started("1.0.1"));
        w.settled();
        assert!(!w.started("1.0.1"), "one that settled is not counted again");
        // Another version is running: what was waited for is over.
        let mut w = Watch { from: "1.0.0".into(), to: "1.0.1".into(), tries: 5, ..Watch::default() };
        assert!(!w.started("1.0.0"));
        assert_eq!((w.to.as_str(), w.tries), ("", 0));
    }

    #[test]
    fn keeps_the_installers_of_this_version_and_the_next() {
        let dir = std::env::temp_dir().join(format!("glyx-rollback-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        keep(&dir, "1.0.0", "1.0.1", b"MZ one").unwrap();
        keep(&dir, "1.0.1", "1.0.2", b"MZ two").unwrap();
        keep(&dir, "1.0.2", "1.0.3", b"MZ three").unwrap();
        let w = Watch::read(&dir);
        assert_eq!((w.from.as_str(), w.to.as_str()), ("1.0.2", "1.0.3"));
        assert_eq!(w.kept.keys().collect::<Vec<_>>(), ["1.0.2", "1.0.3"]);
        assert!(!installer(&dir, "1.0.1").exists());
        assert_eq!(w.kept["1.0.2"], sum(&std::fs::read(installer(&dir, "1.0.2")).unwrap()));
        // What is no installer is not kept, and the start is watched all the same.
        keep(&dir, "1.0.3", "1.0.4", b"PK zip").unwrap();
        let w = Watch::read(&dir);
        assert!(w.to == "1.0.4" && !w.kept.contains_key("1.0.4"));
        assert_eq!(installer(&dir, "..\\x/1"), dir.join("Glyx_..x1_setup.exe"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
