//! What the installer asks of Glyx (`src-tauri/windows/hooks.nsh`, docs/install.md).
//!
//! Glyx writes four things outside its folders that name its exe: Claude Code's statusline
//! (`svc::ai_usage::statusline`) and hooks (`svc::ai_usage::claude_hooks`), the mini app shortcuts on the desktop (`app_launch`), and the
//! Credential Manager secrets of its widgets. Before files go,
//! the uninstaller runs `glyx --uninstall` (`--purge` with "Delete the application data"), and
//! after an install `glyx --installed` gives back a statusline and hooks the uninstall just took, for the
//! installer that removes the old copy before putting the new one in.

use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use crate::svc::ai_usage::{claude_hooks, statusline};

pub const UNINSTALL: &str = "--uninstall";
pub const PURGE: &str = "--purge";
pub const INSTALLED: &str = "--installed";

/// In Glyx's default folder: the statusline and hooks an uninstall removed, given back by an install that
/// follows within the hour, and dropped by any later one.
const TAKEN: &str = "claude-statusline-uninstalled.json";
const GIVE_BACK_SECS: u64 = 3600;

#[derive(Debug, PartialEq, Eq)]
enum Step {
    Uninstall { purge: bool },
    Installed,
}

/// The installer's step that `args` (the command line after the exe) asks for: its flags, as
/// hooks.nsh writes them, and nothing else. Found anywhere on the line, they would be taken
/// from a line Glyx was started with for something else: `"%1"` of the `glyx://` scheme is
/// filled in as it comes, and a link holding `" --uninstall --purge "`, opened by a program that
/// does not encode it, would delete the user's data folder and every secret without a question.
fn step(args: &[String]) -> Option<Step> {
    match args.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        [UNINSTALL] => Some(Step::Uninstall { purge: false }),
        [UNINSTALL, PURGE] => Some(Step::Uninstall { purge: true }),
        [INSTALLED] => Some(Step::Installed),
        _ => None,
    }
}

/// Runs the installer's step named in `args`; false when there is none.
pub fn run(args: &[String]) -> bool {
    match step(args) {
        Some(Step::Uninstall { purge }) => uninstall(purge),
        Some(Step::Installed) => installed(),
        None => return false,
    }
    true
}

fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

fn this_command() -> Option<String> {
    std::env::current_exe().ok().map(|exe| statusline::command_for(&exe))
}

/// The exe a statusline command runs: its first word, without quotes (`"C:/…/glyx.exe" --flag`,
/// `'…'`, PowerShell's `& "…"`, or unquoted up to the flag).
fn command_exe(command: &str) -> Option<PathBuf> {
    let c = command.trim();
    let c = c.strip_prefix('&').map_or(c, str::trim_start);
    let path = match c.chars().next()? {
        q @ ('"' | '\'') => c[1..].split(q).next()?,
        _ => c.split(statusline::FLAG).next()?.trim(),
    };
    (!path.is_empty()).then(|| PathBuf::from(path))
}

/// Whether a statusline command runs this Glyx (`exe`) or a copy of it that is gone: the same
/// file, however written (slashes, case, quotes), or an exe of the same name in this one's folder
/// or that no longer exists (an install moved since). One pointing at another Glyx that is still
/// there (a dev build) keeps working.
fn runs_this_glyx(command: &str, exe: &Path) -> bool {
    let Some(target) = command_exe(command) else { return false };
    let norm = |p: &Path| p.to_string_lossy().replace('/', "\\").trim_end_matches('\\').to_lowercase();
    if norm(&target) == norm(exe) {
        return true;
    }
    let name = |p: &Path| p.file_name().map(|n| n.to_string_lossy().to_lowercase());
    name(&target).is_some() && name(&target) == name(exe) && (!target.exists() || target.parent().map(norm) == exe.parent().map(norm))
}

/// A line for glyx.log (in `%LOCALAPPDATA%`, folder app.glyx.desktop/logs): the uninstaller runs Glyx
/// without its log plugin, and what it left alone should still be found there.
fn note(line: &str) {
    let Some(dir) = std::env::var_os("LOCALAPPDATA").map(|d| PathBuf::from(d).join("app.glyx.desktop").join("logs")) else { return };
    let _ = std::fs::create_dir_all(&dir);
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(dir.join("glyx.log")) {
        use std::io::Write;
        let _ = writeln!(f, "[uninstall][WARN] {line}");
    }
}

/// The command of Glyx's statusline in Claude Code's settings.json (one with Glyx's flag), None
/// when another or none is set, or the error when the file does not read: then it is left alone.
fn statusline_command(settings: &Path) -> Result<Option<String>, String> {
    let text = match std::fs::read_to_string(settings) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("cannot read {}: {e}", settings.display())),
    };
    if text.trim().is_empty() {
        return Ok(None);
    }
    serde_json::from_str::<Value>(&text).map_err(|e| format!("{} is not valid JSON ({e}); left as it is", settings.display()))?;
    Ok(statusline::command(settings))
}

fn uninstall(purge: bool) {
    let Some(locs) = crate::locations::resolve() else { return };
    // Only a statusline that runs this copy (or one that is gone): one pointing at another Glyx
    // that is still there (a dev build) still works.
    if let (Some(settings), Ok(exe)) = (statusline::settings_path(), std::env::current_exe()) {
        let (mut line, mut hooks) = (false, false);
        if claude_hooks::command(&settings).is_some_and(|c| runs_this_glyx(&c, &exe)) {
            match claude_hooks::disable(&settings) {
                Ok(()) => hooks = true,
                Err(e) => note(&format!("Claude Code's hooks still run Glyx: {e}")),
            }
        }
        match statusline_command(&settings) {
            Ok(Some(c)) if runs_this_glyx(&c, &exe) => match statusline::disable(&settings, &locs.config.join("backup")) {
                Ok(()) => line = true,
                Err(e) => note(&format!("Claude Code's statusline still runs Glyx: {e}")),
            },
            Ok(_) => {}
            // settings.json that does not read is left as it is, and said.
            Err(e) => note(&format!("Claude Code's statusline was not checked: {e}")),
        }
        if (line || hooks) && !purge {
            let _ = std::fs::create_dir_all(&locs.default);
            let _ = std::fs::write(locs.default.join(TAKEN), json!({ "at": now(), "statusline": line, "hooks": hooks }).to_string());
        }
    }
    // The mini app shortcuts it put on the desktop would open nothing once the exe is gone.
    crate::app_launch::remove_shortcuts();
    if purge {
        let _ = crate::svc::secret::delete_all();
        // The default folder only: a folder the user chose (Settings › Folders) may be shared
        // with another computer, so it stays.
        let _ = std::fs::remove_dir_all(&locs.default);
    }
}

fn installed() {
    let Some(default) = crate::locations::default_dir() else { return };
    let file = default.join(TAKEN);
    let Ok(text) = std::fs::read_to_string(&file) else { return };
    let _ = std::fs::remove_file(&file);
    let taken = serde_json::from_str::<Value>(&text).unwrap_or_default();
    if now().saturating_sub(taken["at"].as_u64().unwrap_or(0)) > GIVE_BACK_SECS {
        return;
    }
    // Before 1.9.7 only the statusline was taken, and the file did not say so.
    if taken["statusline"].as_bool().unwrap_or(true) {
        give_back(&default);
    }
    if taken["hooks"].as_bool() == Some(true) {
        if let (Some(settings), Ok(exe)) = (statusline::settings_path(), std::env::current_exe()) {
            let _ = claude_hooks::enable(&settings, &claude_hooks::command_for(&exe));
        }
    }
}

fn give_back(default: &Path) {
    let (Some(settings), Some(command)) = (statusline::settings_path(), this_command()) else { return };
    if statusline::state(&settings) == "on" {
        return;
    }
    let config = crate::locations::resolve().map_or_else(|| default.to_path_buf(), |l| l.config);
    let _ = statusline::enable(&settings, &command, &config.join("backup"));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_installers_flags_are_the_whole_command_line_or_nothing() {
        let line = |a: &[&str]| step(&a.iter().map(|s| s.to_string()).collect::<Vec<_>>());
        assert_eq!(line(&["--uninstall"]), Some(Step::Uninstall { purge: false }));
        assert_eq!(line(&["--uninstall", "--purge"]), Some(Step::Uninstall { purge: true }));
        assert_eq!(line(&["--installed"]), Some(Step::Installed));
        // A link's line, whatever came with it: `"glyx.exe" "glyx://x" --uninstall --purge ""`.
        assert_eq!(line(&["glyx://x", "--uninstall", "--purge", ""]), None);
        assert_eq!(line(&["--uninstall", "--purge", "glyx://x"]), None);
        assert_eq!(line(&["--purge"]), None);
        assert_eq!(line(&["--purge", "--uninstall"]), None);
        assert_eq!(line(&["C:\\x\\template.yml", "--installed"]), None);
        assert_eq!(line(&[]), None);
    }

    #[test]
    fn reads_the_statusline_or_leaves_a_broken_file() {
        let dir = std::env::temp_dir().join(format!("glyx-installer-sl-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("settings.json");
        assert_eq!(statusline_command(&f), Ok(None));
        std::fs::write(&f, r#"{ "statusLine": { "type": "command", "command": "glyx.exe --claude-statusline" } }"#).unwrap();
        assert_eq!(statusline_command(&f), Ok(Some("glyx.exe --claude-statusline".into())));
        std::fs::write(&f, r#"{ "statusLine": { "command": "other.exe" } }"#).unwrap();
        assert_eq!(statusline_command(&f), Ok(None));
        std::fs::write(&f, "{ broken").unwrap();
        assert!(statusline_command(&f).unwrap_err().contains("left as it is"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn finds_the_exe_of_a_statusline_command() {
        assert_eq!(command_exe("\"C:/Program Files/Glyx/glyx.exe\" --claude-statusline"), Some(PathBuf::from("C:/Program Files/Glyx/glyx.exe")));
        assert_eq!(command_exe(r"  & 'C:\Glyx\GLYX.EXE' --claude-statusline"), Some(PathBuf::from(r"C:\Glyx\GLYX.EXE")));
        assert_eq!(command_exe("C:/Glyx/glyx.exe --claude-statusline"), Some(PathBuf::from("C:/Glyx/glyx.exe")));
        assert_eq!(command_exe("   "), None);
    }

    #[test]
    fn a_statusline_of_this_glyx_however_written() {
        let dir = std::env::temp_dir().join(format!("glyx-installer-{}", std::process::id()));
        let exe = dir.join("Glyx").join("glyx.exe");
        std::fs::create_dir_all(exe.parent().unwrap()).unwrap();
        std::fs::write(&exe, b"").unwrap();
        let other = dir.join("dev").join("glyx.exe");
        std::fs::create_dir_all(other.parent().unwrap()).unwrap();
        std::fs::write(&other, b"").unwrap();
        let shout = exe.to_string_lossy().to_uppercase().replace('\\', "/");
        assert!(runs_this_glyx(&statusline::command_for(&exe), &exe));
        assert!(runs_this_glyx(&format!("{shout} --claude-statusline"), &exe), "case and slashes");
        assert!(runs_this_glyx(&format!("'{}' --claude-statusline", exe.display()), &exe), "other quotes");
        assert!(runs_this_glyx("\"D:/Old place/glyx.exe\" --claude-statusline", &exe), "a copy that is gone");
        assert!(!runs_this_glyx(&statusline::command_for(&other), &exe), "a dev build that is still there");
        assert!(!runs_this_glyx("\"D:/tools/status.exe\" --claude-statusline", &exe));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
