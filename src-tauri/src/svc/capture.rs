//! Which programs use the microphone or the camera now, from what Windows itself writes down for
//! its Privacy settings (the ConsentStore of the registry): when each program last began to use
//! one, and when it stopped, 0 while it still does. Nothing is opened, heard or seen.

use serde_json::{json, Value};

/// `{ microphone: [names], camera: [names] }`, each name once.
pub fn in_use() -> Value {
    let started = boot_filetime();
    let read = |kind: &str| -> Vec<String> {
        let mut names: Vec<String> = entries(kind).into_iter().filter(|e| e.active(started)).map(|e| app_name(&e.key)).collect();
        names.sort_by_key(|n| n.to_lowercase());
        names.dedup();
        names
    };
    json!({ "microphone": read("microphone"), "camera": read("webcam") })
}

/// One program's line of the store: its key's name, and FILETIMEs (100 ns since 1601).
#[derive(Debug, Clone)]
struct Entry {
    key: String,
    start: u64,
    stop: u64,
}

impl Entry {
    /// Begun since Windows started and not stopped: one a crash or a power cut left open is not.
    fn active(&self, boot: u64) -> bool {
        // Windows' own parts listen for the wake word and for dictation.
        self.stop == 0 && self.start > boot && !self.key.to_lowercase().contains("#windows#system32#")
    }
}

/// "C:#Program Files#Zoom#bin#Zoom.exe" is Zoom; a Store app's "Microsoft.WindowsCamera_8wekyb3d8bbwe" WindowsCamera.
fn app_name(key: &str) -> String {
    let last = key.rsplit('#').next().unwrap_or(key);
    let lower = last.to_ascii_lowercase();
    if lower.ends_with(".exe") {
        let base = &last[..last.len() - 4];
        return match base.to_ascii_lowercase().as_str() {
            "msedge" => "Edge".into(),
            "ms-teams" => "Teams".into(),
            "obs64" => "OBS".into(),
            _ => {
                let mut c = base.chars();
                c.next().map_or_else(String::new, |f| f.to_uppercase().chain(c).collect())
            }
        };
    }
    let package = last.split('_').next().unwrap_or(last);
    package.rsplit('.').next().unwrap_or(package).to_string()
}

/// When Windows started, as a FILETIME.
fn boot_filetime() -> u64 {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
    (now.saturating_sub(sysinfo::System::uptime().unwrap_or(0)) + 11_644_473_600) * 10_000_000
}

#[cfg(windows)]
fn entries(kind: &str) -> Vec<Entry> {
    let root = format!(r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\{kind}");
    let desktop = format!(r"{root}\NonPackaged");
    [root, desktop]
        .iter()
        .flat_map(|path| {
            let one = |key: String| {
                let at = format!(r"{path}\{key}");
                Some(Entry { start: qword(&at, "LastUsedTimeStart")?, stop: qword(&at, "LastUsedTimeStop")?, key })
            };
            subkeys(path).into_iter().filter_map(one).collect::<Vec<_>>()
        })
        .collect()
}

#[cfg(windows)]
fn subkeys(path: &str) -> Vec<String> {
    use windows::core::{HSTRING, PWSTR};
    use windows::Win32::System::Registry::{RegCloseKey, RegEnumKeyExW, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, KEY_READ};
    let mut key = HKEY::default();
    // SAFETY: the path is a null-terminated string that outlives the call, and `key` a local it writes.
    if unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, &HSTRING::from(path), None, KEY_READ, &mut key) }.is_err() {
        return Vec::new();
    }
    let mut out = Vec::new();
    // A registry key's name is at most 255 characters.
    let mut name = [0u16; 256];
    for i in 0.. {
        let mut len = name.len() as u32;
        // SAFETY: `key` is open until RegCloseKey below; the name goes into a buffer whose length is given with it.
        let got = unsafe { RegEnumKeyExW(key, i, Some(PWSTR(name.as_mut_ptr())), &mut len, None, None, None, None) };
        if got.is_err() {
            break;
        }
        out.push(String::from_utf16_lossy(&name[..len as usize]));
    }
    // SAFETY: opened above, closed once, not used after.
    let _ = unsafe { RegCloseKey(key) };
    out
}

#[cfg(windows)]
fn qword(path: &str, name: &str) -> Option<u64> {
    use windows::core::HSTRING;
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_QWORD};
    let mut value = 0u64;
    let mut size = size_of::<u64>() as u32;
    // SAFETY: the value is read into a u64 whose size is given with it, and RRF_RT_REG_QWORD
    // refuses a value of any other type; the strings outlive the call.
    let err = unsafe {
        RegGetValueW(HKEY_CURRENT_USER, &HSTRING::from(path), &HSTRING::from(name), RRF_RT_REG_QWORD, None, Some(&mut value as *mut u64 as *mut _), Some(&mut size))
    };
    err.is_ok().then_some(value)
}

#[cfg(not(windows))]
fn entries(_kind: &str) -> Vec<Entry> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn in_use_is_begun_since_boot_and_not_stopped() {
        let e = |key: &str, start, stop| Entry { key: key.into(), start, stop };
        let zoom = r"C:#Program Files#Zoom#Zoom.exe";
        assert!(e(zoom, 200, 0).active(100));
        assert!(!e(zoom, 200, 300).active(100), "stopped");
        assert!(!e(zoom, 50, 0).active(100), "left open before this start of Windows");
        assert!(!e(r"C:#Windows#System32#svchost.exe", 200, 0).active(100));
    }

    #[test]
    fn programs_by_their_names() {
        assert_eq!(app_name(r"C:#Program Files#Zoom#bin#Zoom.exe"), "Zoom");
        assert_eq!(app_name(r"C:#x#chrome.exe"), "Chrome");
        assert_eq!(app_name(r"C:#x#ms-teams.exe"), "Teams");
        assert_eq!(app_name("Microsoft.WindowsCamera_8wekyb3d8bbwe"), "WindowsCamera");
        assert_eq!(app_name("MSTeams_8wekyb3d8bbwe"), "MSTeams");
    }

    #[cfg(windows)]
    #[test]
    fn reads_this_computers_store() {
        let v = in_use();
        assert!(v["microphone"].is_array() && v["camera"].is_array());
        assert!(boot_filetime() > 130_000_000_000_000_000);
    }
}
