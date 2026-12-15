//! Claude Code statusline bridge (docs/ai-usage.md).
//!
//! Claude Code passes `rate_limits` (exact 5-hour and 7-day usage) to its statusline
//! command. `glyx --claude-statusline` is that command: it saves the quota fields for the
//! AI usage widget and prints a short status line. `enable`/`disable` wire it into
//! Claude Code's settings.json, with a backup, after the user confirms in Glyx.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};

pub const FLAG: &str = "--claude-statusline";
const PREVIOUS_FILE: &str = "claude-statusline-previous.json";
const BACKUP_FILE: &str = "claude-settings.backup.json";

/// Claude Code's user settings file (`CLAUDE_CONFIG_DIR` or `~/.claude`).
pub fn settings_path() -> Option<PathBuf> {
    let base = std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from).or_else(|| home().map(|h| h.join(".claude")))?;
    Some(base.join("settings.json"))
}

/// Glyx's data folder, which holds `claude-status\` (`locations.rs`); found without
/// starting the app, since the statusline command runs on its own. None while the folder the
/// user chose is missing, or while `location.json` cannot be read: the default one does not stand
/// in for it (docs/widget-data.md §5.4).
pub fn glyx_data_dir() -> Option<PathBuf> {
    crate::locations::resolve().filter(|l| l.missing_data.is_none() && l.unreadable.is_none()).map(|l| l.data)
}

fn home() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from)
}

/// The command Claude Code runs. Forward slashes work in both cmd and Git Bash.
pub fn command_for(exe: &Path) -> String {
    format!("\"{}\" {FLAG}", exe.to_string_lossy().replace('\\', "/"))
}

fn is_ours(status_line: &Value) -> bool {
    status_line.get("command").and_then(Value::as_str).is_some_and(|c| c.contains(FLAG))
}

/// The command of Glyx's statusline, when that is the one configured.
pub fn command(settings: &Path) -> Option<String> {
    let sl = read_settings(settings).ok()?.get("statusLine").cloned().filter(is_ours)?;
    sl.get("command").and_then(Value::as_str).map(str::to_string)
}

/// "on", "off", or "other" (a different statusline is configured).
pub fn state(settings: &Path) -> &'static str {
    match read_settings(settings).ok().and_then(|s| s.get("statusLine").cloned()) {
        Some(sl) if is_ours(&sl) => "on",
        Some(_) => "other",
        None => "off",
    }
}

pub(crate) fn read_settings(path: &Path) -> Result<Map<String, Value>, String> {
    match std::fs::read_to_string(path) {
        Ok(text) if text.trim().is_empty() => Ok(Map::new()),
        Ok(text) => match serde_json::from_str::<Value>(&text) {
            Ok(Value::Object(m)) => Ok(m),
            Ok(_) => Err(format!("{} is not a JSON object", path.display())),
            Err(e) => Err(format!("{} is not valid JSON ({e}); not changing it", path.display())),
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Map::new()),
        Err(e) => Err(format!("Cannot read {}: {e}", path.display())),
    }
}

pub(crate) fn write_settings(path: &Path, settings: &Map<String, Value>) -> Result<(), String> {
    let io = |e: std::io::Error| format!("Cannot write {}: {e}", path.display());
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(io)?;
    }
    let mut text = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    text.push('\n');
    let tmp = path.with_extension("json.glyx-tmp");
    std::fs::write(&tmp, text).map_err(io)?;
    std::fs::rename(&tmp, path).map_err(io)
}

/// The copy of the settings kept in the backup folder: all of them but `env`, where an API key
/// may be (Claude mode puts `ANTHROPIC_API_KEY` there, claude_auth.rs). That folder is with
/// glyx.yml, which the user may keep in a synced or shared place, and nothing takes the copy
/// away when the key goes.
fn write_copy(backup: &Path, settings: &Map<String, Value>) -> Result<(), String> {
    let mut copy = settings.clone();
    copy.remove("env");
    let mut text = serde_json::to_string_pretty(&copy).map_err(|e| e.to_string())?;
    text.push('\n');
    std::fs::write(backup, text).map_err(|e| format!("Backup failed: {e}"))
}

/// A copy made by a Glyx that kept `env` in it loses it now. As well as it can: a copy that
/// cannot be read or written stays as it is.
fn scrub_copy(backup: &Path) {
    let Ok(text) = std::fs::read_to_string(backup) else { return };
    if let Ok(Value::Object(copy)) = serde_json::from_str::<Value>(&text) {
        if copy.contains_key("env") {
            let _ = write_copy(backup, &copy);
        }
    }
}

/// Points Claude Code's statusline at Glyx. A copy of the settings (without their `env`:
/// `write_copy`) and any statusline being replaced are saved in `backup_dir` first.
pub fn enable(settings_file: &Path, command: &str, backup_dir: &Path) -> Result<(), String> {
    let mut settings = read_settings(settings_file)?;
    std::fs::create_dir_all(backup_dir).map_err(|e| e.to_string())?;
    // The copy is of the settings before Glyx's status line: enabled again while it is there,
    // the settings now would take the place of that copy, and the user's own would be lost.
    let backup = backup_dir.join(BACKUP_FILE);
    let already = settings.get("statusLine").is_some_and(is_ours);
    if settings_file.exists() && (!already || !backup.exists()) {
        write_copy(&backup, &settings)?;
    } else {
        scrub_copy(&backup);
    }
    if let Some(prev) = settings.get("statusLine").filter(|sl| !is_ours(sl)) {
        let text = serde_json::to_string_pretty(prev).map_err(|e| e.to_string())?;
        std::fs::write(backup_dir.join(PREVIOUS_FILE), text).map_err(|e| format!("Backup failed: {e}"))?;
    }
    settings.insert("statusLine".into(), json!({ "type": "command", "command": command }));
    write_settings(settings_file, &settings)
}

/// Removes the Glyx statusline and restores the one it replaced, if any.
pub fn disable(settings_file: &Path, backup_dir: &Path) -> Result<(), String> {
    scrub_copy(&backup_dir.join(BACKUP_FILE));
    let mut settings = read_settings(settings_file)?;
    if !settings.get("statusLine").is_some_and(is_ours) {
        return Ok(());
    }
    let prev_path = backup_dir.join(PREVIOUS_FILE);
    match std::fs::read_to_string(&prev_path).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
        Some(prev) => {
            settings.insert("statusLine".into(), prev);
            let _ = std::fs::remove_file(prev_path);
        }
        None => {
            settings.remove("statusLine");
        }
    }
    write_settings(settings_file, &settings)
}

/// Entry point for `glyx --claude-statusline`: stdin is Claude Code's statusline JSON.
/// Stores only quota-related fields, never prompt or transcript content.
pub fn run_statusline() {
    let mut input = String::new();
    let _ = std::io::stdin().read_to_string(&mut input);
    let Ok(data) = serde_json::from_str::<Value>(&input) else { return };
    let rate_limits = data.get("rate_limits").cloned().unwrap_or(Value::Null);
    if let Some(dir) = glyx_data_dir().map(|d| d.join("claude-status")) {
        let id: String = data
            .get("session_id")
            .and_then(Value::as_str)
            .unwrap_or("unknown")
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .collect();
        let record = json!({
            "v": 1,
            "writtenAt": std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs()),
            "sessionId": data.get("session_id"),
            "cwd": data.pointer("/workspace/current_dir").or_else(|| data.get("cwd")),
            "model": data.pointer("/model/id"),
            "rateLimits": rate_limits,
        });
        // Never break Claude Code's status line because of a write error.
        let _ = std::fs::create_dir_all(&dir).and_then(|_| {
            let tmp = dir.join(format!("{id}.json.tmp"));
            std::fs::write(&tmp, record.to_string())?;
            std::fs::rename(tmp, dir.join(format!("{id}.json")))
        });
    }
    let pct = |key: &str| {
        rate_limits.pointer(&format!("/{key}/used_percentage")).and_then(Value::as_f64).map_or("?".into(), |p| format!("{}%", p.round()))
    };
    let line = if rate_limits.is_object() {
        format!("5h {} · 7d {}", pct("five_hour"), pct("seven_day"))
    } else {
        data.pointer("/model/display_name").and_then(Value::as_str).unwrap_or_default().to_string()
    };
    let _ = std::io::stdout().write_all(line.as_bytes());
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("glyx-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn enable_keeps_other_settings_and_order() {
        let dir = temp_dir("enable");
        let settings = dir.join("settings.json");
        std::fs::write(&settings, r#"{ "model": "opus", "permissions": { "allow": ["Bash(ls)"] }, "theme": "dark" }"#).unwrap();
        enable(&settings, "\"C:/Glyx/glyx.exe\" --claude-statusline", &dir.join("backup")).unwrap();

        let text = std::fs::read_to_string(&settings).unwrap();
        let v: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(v["model"], "opus");
        assert_eq!(v["permissions"]["allow"][0], "Bash(ls)");
        assert_eq!(state(&settings), "on");
        // preserve_order: existing keys keep their position, statusLine is appended.
        assert!(text.find("\"model\"").unwrap() < text.find("\"theme\"").unwrap());
        assert!(text.find("\"theme\"").unwrap() < text.find("\"statusLine\"").unwrap());
        assert!(dir.join("backup").join(BACKUP_FILE).exists());
    }

    #[test]
    fn command_is_only_glyx_statusline() {
        let dir = temp_dir("command");
        let settings = dir.join("settings.json");
        assert_eq!(command(&settings), None);
        std::fs::write(&settings, r#"{ "statusLine": { "type": "command", "command": "my-line.sh" } }"#).unwrap();
        assert_eq!(command(&settings), None);
        enable(&settings, "\"C:/Glyx/glyx.exe\" --claude-statusline", &dir.join("backup")).unwrap();
        assert_eq!(command(&settings).as_deref(), Some("\"C:/Glyx/glyx.exe\" --claude-statusline"));
    }

    #[test]
    fn replaces_and_restores_existing_statusline() {
        let dir = temp_dir("restore");
        let settings = dir.join("settings.json");
        let backup = dir.join("backup");
        std::fs::write(&settings, r#"{ "statusLine": { "type": "command", "command": "my-line.sh" } }"#).unwrap();
        assert_eq!(state(&settings), "other");
        enable(&settings, "glyx --claude-statusline", &backup).unwrap();
        assert_eq!(state(&settings), "on");
        disable(&settings, &backup).unwrap();
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&settings).unwrap()).unwrap();
        assert_eq!(v["statusLine"]["command"], "my-line.sh");
    }

    #[test]
    fn enabling_again_keeps_the_first_backup() {
        let dir = temp_dir("again");
        let settings = dir.join("settings.json");
        let backup = dir.join("backup");
        let mine = r#"{ "statusLine": { "type": "command", "command": "my-line.sh" } }"#;
        std::fs::write(&settings, mine).unwrap();
        enable(&settings, "glyx --claude-statusline", &backup).unwrap();
        // A second enable (a new path to glyx.exe) leaves the copy from before Glyx's line.
        enable(&settings, "\"C:/Glyx/glyx.exe\" --claude-statusline", &backup).unwrap();
        let copy = |backup: &Path| serde_json::from_str::<Value>(&std::fs::read_to_string(backup.join(BACKUP_FILE)).unwrap()).unwrap();
        assert_eq!(copy(&backup), serde_json::from_str::<Value>(mine).unwrap());
        // With no copy there, one is made all the same.
        std::fs::remove_file(backup.join(BACKUP_FILE)).unwrap();
        enable(&settings, "glyx --claude-statusline", &backup).unwrap();
        assert!(backup.join(BACKUP_FILE).is_file());
        // Turned off and changed by the user: the next enable copies the settings as they are now.
        disable(&settings, &backup).unwrap();
        std::fs::write(&settings, r#"{ "model": "opus" }"#).unwrap();
        enable(&settings, "glyx --claude-statusline", &backup).unwrap();
        assert_eq!(copy(&backup), json!({ "model": "opus" }));
    }

    #[test]
    fn the_copy_of_the_settings_never_holds_their_env() {
        let dir = temp_dir("env");
        let settings = dir.join("settings.json");
        let backup = dir.join("backup");
        let copy = || std::fs::read_to_string(backup.join(BACKUP_FILE)).unwrap();
        // An API key where Claude mode puts it (claude_auth.rs), and a setting beside it.
        std::fs::write(&settings, r#"{ "env": { "ANTHROPIC_API_KEY": "sk-ant-secret" }, "model": "opus" }"#).unwrap();
        enable(&settings, "glyx --claude-statusline", &backup).unwrap();
        assert!(!copy().contains("sk-ant-secret") && !copy().contains("env"), "{}", copy());
        assert_eq!(serde_json::from_str::<Value>(&copy()).unwrap(), json!({ "model": "opus" }));
        // The settings themselves keep it: only the copy goes without.
        assert!(std::fs::read_to_string(&settings).unwrap().contains("sk-ant-secret"));

        // A copy an earlier Glyx made with the key in it loses it at the next switch, either way.
        let old = r#"{ "env": { "ANTHROPIC_API_KEY": "sk-ant-old" }, "theme": "dark" }"#;
        std::fs::write(backup.join(BACKUP_FILE), old).unwrap();
        enable(&settings, "glyx --claude-statusline", &backup).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&copy()).unwrap(), json!({ "theme": "dark" }), "kept, as the copy from before Glyx's line, without its env");
        std::fs::write(backup.join(BACKUP_FILE), old).unwrap();
        disable(&settings, &backup).unwrap();
        assert!(!copy().contains("sk-ant-old"));
        // One that is not JSON is left as it is, while Glyx's line is on.
        enable(&settings, "glyx --claude-statusline", &backup).unwrap();
        std::fs::write(backup.join(BACKUP_FILE), "not json").unwrap();
        enable(&settings, "glyx --claude-statusline", &backup).unwrap();
        assert_eq!(copy(), "not json");
        disable(&settings, &backup).unwrap();
        assert_eq!(copy(), "not json");
    }

    #[test]
    fn missing_file_and_invalid_json() {
        let dir = temp_dir("missing");
        let settings = dir.join("sub").join("settings.json");
        assert_eq!(state(&settings), "off");
        enable(&settings, "glyx --claude-statusline", &dir.join("b")).unwrap();
        assert_eq!(state(&settings), "on");
        disable(&settings, &dir.join("b")).unwrap();
        assert_eq!(state(&settings), "off");

        std::fs::write(&settings, "{ not json").unwrap();
        assert!(enable(&settings, "x", &dir.join("b")).is_err());
        assert_eq!(std::fs::read_to_string(&settings).unwrap(), "{ not json");
    }

    #[test]
    fn command_uses_forward_slashes() {
        assert_eq!(command_for(Path::new(r"C:\Program Files\Glyx\glyx.exe")), "\"C:/Program Files/Glyx/glyx.exe\" --claude-statusline");
    }
}
