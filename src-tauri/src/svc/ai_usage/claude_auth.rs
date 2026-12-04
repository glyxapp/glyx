//! Which way Claude Code pays (docs/claude-mode.md): the user's subscription, or an API key.
//!
//! Claude Code uses `ANTHROPIC_API_KEY` whenever it finds one, even while signed in with a plan,
//! and bills the key. It finds it in the `env` of its settings.json (put into its environment at
//! start, so it wins), or in the environment it was started with: Windows' variables of the user
//! (`HKCU\Environment`) over those of the machine (`HKLM`). The Claude mode app turns the key on in
//! the place the user picked (settings.json or the user's variables) and off in both. The key is
//! kept in Credential Manager (`Glyx/glyx.claude-mode/@claude/apiKey`) while it is off, so turning
//! it on again needs no pasting; it never goes back to a page, only its last four characters.
//! A machine variable needs an administrator to change: Glyx says it is there and leaves it.

use serde_json::{json, Map, Value};

pub const VAR: &str = "ANTHROPIC_API_KEY";
const PLUGIN: &str = "glyx.claude-mode";
const GROUP: &str = "claude";
const KEY_ID: &str = "apiKey";

/// Where Glyx puts the key: Claude Code's settings.json, or the user's Windows variables.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Place {
    Settings,
    User,
}

impl Place {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "settings" => Some(Place::Settings),
            "user" => Some(Place::User),
            _ => None,
        }
    }
}

/// What a page may see of a key: its last four characters.
fn tail(key: &str) -> String {
    let chars: Vec<char> = key.chars().collect();
    let last: String = chars[chars.len().saturating_sub(4)..].iter().collect();
    format!("…{last}")
}

fn non_empty(s: Option<String>) -> Option<String> {
    s.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

fn settings_file() -> Result<std::path::PathBuf, String> {
    super::statusline::settings_path().ok_or_else(|| "cannot locate the Claude Code settings folder".to_string())
}

fn settings_key(settings: &Map<String, Value>) -> Option<String> {
    non_empty(settings.get("env").and_then(|e| e.get(VAR)).and_then(Value::as_str).map(str::to_string))
}

fn saved_key() -> Option<String> {
    crate::svc::secret::records(PLUGIN, GROUP).into_iter().find(|(id, _)| id == KEY_ID).map(|(_, v)| v)
}

/// Whether `key` looks like an Anthropic API key: `sk-ant-` and no spaces.
pub fn check_key(key: &str) -> Result<(), String> {
    let ok = key.starts_with("sk-ant-") && (20..=512).contains(&key.len()) && key.chars().all(|c| c.is_ascii_graphic());
    if ok { Ok(()) } else { Err("That is not an Anthropic API key: it starts with sk-ant- and has no spaces.".into()) }
}

/// Where a key is now, which one Claude Code uses, and what Glyx keeps.
pub fn status() -> Value {
    let file = super::statusline::settings_path();
    let settings = file.as_deref().and_then(|f| super::statusline::read_settings(f).ok());
    let in_settings = settings.as_ref().and_then(settings_key);
    let helper = settings.as_ref().is_some_and(|s| s.get("apiKeyHelper").and_then(Value::as_str).is_some_and(|h| !h.trim().is_empty()));
    let (user, machine) = (non_empty(env::get(false)), non_empty(env::get(true)));
    // settings.json is put into Claude Code's environment at start, over Windows' variables;
    // of those, the user's win over the machine's.
    let active = if in_settings.is_some() {
        Some("settings")
    } else if user.is_some() {
        Some("user")
    } else if machine.is_some() {
        Some("machine")
    } else {
        None
    };
    let now_ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64);
    json!({
        "mode": if active.is_some() || helper { "api" } else { "subscription" },
        "active": active,
        "places": {
            "settings": in_settings.as_deref().map(tail),
            "user": user.as_deref().map(tail),
            "machine": machine.as_deref().map(tail),
        },
        "helper": helper,
        "saved": saved_key().as_deref().map(tail),
        "account": super::claude_account::account_state(now_ms),
        "plan": super::claude_plan(),
        "settingsFile": file.map(|f| f.display().to_string()),
    })
}

fn write_settings_key(key: Option<&str>) -> Result<(), String> {
    write_settings_key_at(&settings_file()?, key)
}

/// The key in the `env` of the settings file `file`, or out of it (and `env` gone when it was the
/// last); everything else in the file as it was.
fn write_settings_key_at(file: &std::path::Path, key: Option<&str>) -> Result<(), String> {
    let mut settings = super::statusline::read_settings(file)?;
    let had = settings_key(&settings).is_some() || settings.get("env").and_then(|e| e.get(VAR)).is_some();
    match key {
        Some(k) => {
            let env = settings.entry("env").or_insert_with(|| json!({}));
            let Some(env) = env.as_object_mut() else { return Err(format!("\"env\" in {} is not an object; not changing it", file.display())) };
            env.insert(VAR.into(), json!(k));
        }
        None if !had => return Ok(()),
        None => {
            if let Some(env) = settings.get_mut("env").and_then(Value::as_object_mut) {
                env.remove(VAR);
                if env.is_empty() {
                    settings.remove("env");
                }
            }
        }
    }
    super::statusline::write_settings(file, &settings)
}

/// Keeps `key` in Credential Manager.
fn keep(key: &str) -> Result<(), String> {
    crate::svc::secret::record_set(PLUGIN, GROUP, KEY_ID, key)
}

/// The API key on, in `place` (and out of the other place Glyx writes, so there is one).
/// `key`: a new key, else the one kept, else the one already set somewhere.
pub fn use_api(place: Place, key: Option<&str>) -> Result<Value, String> {
    let key = match key.map(str::trim).filter(|k| !k.is_empty()) {
        Some(k) => {
            check_key(k)?;
            keep(k)?;
            k.to_string()
        }
        None => saved_key()
            .or_else(|| settings_file().ok().and_then(|f| super::statusline::read_settings(&f).ok()).as_ref().and_then(settings_key))
            .or_else(|| non_empty(env::get(false)))
            .ok_or_else(|| "No API key yet: paste one first.".to_string())?,
    };
    match place {
        Place::Settings => {
            write_settings_key(Some(&key))?;
            env::set(None)?;
        }
        Place::User => {
            env::set(Some(&key))?;
            write_settings_key(None)?;
        }
    }
    if saved_key().is_none() {
        keep(&key)?;
    }
    Ok(status())
}

/// The subscription on: the key out of settings.json and the user's variables, kept first in
/// Credential Manager when Glyx does not have it yet. A machine variable stays (status says so).
pub fn use_subscription() -> Result<Value, String> {
    if saved_key().is_none() {
        let found = settings_file().ok().and_then(|f| super::statusline::read_settings(&f).ok()).as_ref().and_then(settings_key).or_else(|| non_empty(env::get(false)));
        if let Some(k) = found {
            keep(&k)?;
        }
    }
    write_settings_key(None)?;
    env::set(None)?;
    Ok(status())
}

/// A new key kept; where a key is on now (settings.json, the user's variables), it is the new one.
pub fn save_key(key: &str) -> Result<Value, String> {
    let key = key.trim();
    check_key(key)?;
    keep(key)?;
    let file = settings_file()?;
    if super::statusline::read_settings(&file).ok().as_ref().and_then(settings_key).is_some() {
        write_settings_key(Some(key))?;
    }
    if non_empty(env::get(false)).is_some() {
        env::set(Some(key))?;
    }
    Ok(status())
}

/// The kept key removed from Credential Manager; one that is on stays on.
pub fn forget_key() -> Result<Value, String> {
    crate::svc::secret::record_delete(PLUGIN, GROUP, KEY_ID)?;
    Ok(status())
}

/// `ANTHROPIC_API_KEY` among Windows' variables.
#[cfg(windows)]
mod env {
    use windows::core::{w, HSTRING};
    use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, LPARAM, WPARAM};
    use windows::Win32::System::Registry::{RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, REG_SZ, RRF_RT_REG_EXPAND_SZ, RRF_RT_REG_SZ, RRF_NOEXPAND};
    use windows::Win32::UI::WindowsAndMessaging::{SendMessageTimeoutW, HWND_BROADCAST, SMTO_ABORTIFHUNG, WM_SETTINGCHANGE};

    const USER_KEY: &str = "Environment";
    const MACHINE_KEY: &str = r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment";

    /// The variable of the user, or of the machine.
    pub fn get(machine: bool) -> Option<String> {
        let (root, key) = if machine { (HKEY_LOCAL_MACHINE, MACHINE_KEY) } else { (HKEY_CURRENT_USER, USER_KEY) };
        let (key, name) = (HSTRING::from(key), HSTRING::from(super::VAR));
        let mut size = 0u32;
        let flags = RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ | RRF_NOEXPAND;
        // SAFETY: a first call with no buffer only asks the size; the second reads into `buf`,
        // whose size in bytes is given with it, and the flags refuse a value that is not text.
        unsafe {
            if RegGetValueW(root, &key, &name, flags, None, None, Some(&mut size)).is_err() {
                return None;
            }
            let mut buf = vec![0u16; (size as usize).div_ceil(2) + 1];
            let mut size = (buf.len() * 2) as u32;
            if RegGetValueW(root, &key, &name, flags, None, Some(buf.as_mut_ptr() as *mut _), Some(&mut size)).is_err() {
                return None;
            }
            let len = (size as usize / 2).saturating_sub(1).min(buf.len());
            Some(String::from_utf16_lossy(&buf[..len]))
        }
    }

    /// Sets or removes the user's variable, then tells running programs the environment changed,
    /// so a terminal or Explorer started after it has the new one.
    pub fn set(value: Option<&str>) -> Result<(), String> {
        let (key, name) = (HSTRING::from(USER_KEY), HSTRING::from(super::VAR));
        // SAFETY: the value is a NUL-ended UTF-16 string whose size in bytes is given with it;
        // the key and name are HSTRINGs that live through the call.
        let err = unsafe {
            match value {
                Some(v) => {
                    let wide: Vec<u16> = v.encode_utf16().chain(std::iter::once(0)).collect();
                    RegSetKeyValueW(HKEY_CURRENT_USER, &key, &name, REG_SZ.0, Some(wide.as_ptr() as *const _), (wide.len() * 2) as u32)
                }
                None => match RegDeleteKeyValueW(HKEY_CURRENT_USER, &key, &name) {
                    e if e == ERROR_FILE_NOT_FOUND => return Ok(()),
                    e => e,
                },
            }
        };
        if err.is_err() {
            return Err(format!("Could not change {} in your Windows variables ({})", super::VAR, err.0));
        }
        // SAFETY: a broadcast of a constant string that lives for the whole program; programs that
        // do not answer within 2 seconds are skipped.
        unsafe {
            SendMessageTimeoutW(HWND_BROADCAST, WM_SETTINGCHANGE, WPARAM(0), LPARAM(w!("Environment").as_ptr() as isize), SMTO_ABORTIFHUNG, 2000, None);
        }
        Ok(())
    }
}

#[cfg(not(windows))]
mod env {
    pub fn get(machine: bool) -> Option<String> {
        if machine { None } else { std::env::var(super::VAR).ok() }
    }

    pub fn set(value: Option<&str>) -> Result<(), String> {
        match value {
            None => Ok(()),
            Some(_) => Err("Setting the variable for the user is for Windows; use settings.json here".into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_sees_only_the_last_four() {
        assert_eq!(tail("sk-ant-api03-abcdefWXYZ"), "…WXYZ");
        assert_eq!(tail("ab"), "…ab");
    }

    #[test]
    fn keys() {
        assert!(check_key("sk-ant-api03-0123456789abcdef").is_ok());
        assert!(check_key("sk-ant-api03 0123456789abcdef").is_err());
        assert!(check_key("sk-proj-0123456789abcdef").is_err());
        assert!(check_key("sk-ant-").is_err());
    }

    #[test]
    fn the_key_goes_in_and_out_of_settings_json_and_nothing_else_moves() {
        let dir = std::env::temp_dir().join(format!("glyx-claude-auth-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("settings.json");
        std::fs::write(&file, r#"{"model":"opus","env":{"FOO":"1"}}"#).unwrap();
        write_settings_key_at(&file, Some("sk-ant-api03-0123456789abcdef")).unwrap();
        let s = super::super::statusline::read_settings(&file).unwrap();
        assert_eq!(settings_key(&s).as_deref(), Some("sk-ant-api03-0123456789abcdef"));
        assert_eq!(s["env"]["FOO"], "1");
        assert_eq!(s["model"], "opus");
        write_settings_key_at(&file, None).unwrap();
        let s = super::super::statusline::read_settings(&file).unwrap();
        assert!(settings_key(&s).is_none());
        assert_eq!(s["env"], json!({ "FOO": "1" }));
        // The last of `env` out: no empty `env` left behind.
        std::fs::write(&file, r#"{"env":{"ANTHROPIC_API_KEY":"sk-ant-x"}}"#).unwrap();
        write_settings_key_at(&file, None).unwrap();
        assert!(super::super::statusline::read_settings(&file).unwrap().get("env").is_none());
        // A file that is not JSON is left alone.
        std::fs::write(&file, "{ not json").unwrap();
        assert!(write_settings_key_at(&file, Some("sk-ant-api03-0123456789abcdef")).is_err());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "{ not json");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn places() {
        assert_eq!(Place::parse("settings"), Some(Place::Settings));
        assert_eq!(Place::parse("user"), Some(Place::User));
        assert_eq!(Place::parse("machine"), None);
    }
}
