//! Exact Claude quota through the user's own Claude Code CLI sign-in.
//!
//! Glyx never runs an OAuth flow of its own and never refreshes tokens: sign-in is
//! `claude auth login` (Anthropic's official flow). The access token lasts about 8 hours
//! and only the CLI renews it, when it next calls the API; the widget's Renew button (or its
//! `autoRenew` option) runs one tiny `claude -p` call for that (`renew`). Glyx only reads
//! `~/.claude/.credentials.json`, in Rust, and sends the token to api.anthropic.com
//! for the usage numbers Claude Code's `/usage` shows. The token never reaches plugins
//! or logs.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::Value;

const USAGE_URL: &str = "https://api.anthropic.com/api/oauth/usage";
/// Treat tokens this close to expiry as expired.
const EXPIRY_MARGIN_MS: i64 = 60_000;
/// An automatic renewal waits this long after any earlier try, so a refresh token that no
/// longer works costs one call, not one a minute.
const AUTO_RENEW_GAP: Duration = Duration::from_secs(30 * 60);
/// When the last renewal ran; also makes renewals run one at a time.
static LAST_RENEW: Mutex<Option<Instant>> = Mutex::new(None);

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub struct Credentials {
    pub access_token: String,
    pub expires_at_ms: i64,
    pub has_refresh: bool,
}

/// "signedIn", "expired" (Renew can fix it), "signedOut", or "noCli".
pub fn account_state(now_ms: i64) -> &'static str {
    match read_credentials() {
        Some(c) if c.expires_at_ms > now_ms + EXPIRY_MARGIN_MS => "signedIn",
        Some(c) if c.has_refresh => "expired",
        _ if find_cli().is_none() => "noCli",
        _ => "signedOut",
    }
}

fn credentials_path() -> Option<PathBuf> {
    let base = std::env::var_os("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(|h| PathBuf::from(h).join(".claude")))?;
    Some(base.join(".credentials.json"))
}

pub fn read_credentials() -> Option<Credentials> {
    let v: Value = serde_json::from_slice(&std::fs::read(credentials_path()?).ok()?).ok()?;
    let o = v.get("claudeAiOauth")?;
    let access_token = o.get("accessToken").and_then(Value::as_str).filter(|t| !t.is_empty())?.to_string();
    Some(Credentials {
        access_token,
        expires_at_ms: o.get("expiresAt").and_then(Value::as_i64).unwrap_or(0),
        has_refresh: o.get("refreshToken").and_then(Value::as_str).is_some_and(|t| !t.is_empty()),
    })
}

/// The `claude` CLI: on PATH (npm or native install), else the copy bundled with the
/// Claude desktop app.
pub fn find_cli() -> Option<PathBuf> {
    let names: &[&str] = if cfg!(windows) { &["claude.exe", "claude.cmd"] } else { &["claude"] };
    if let Some(path) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path) {
            for n in names {
                let p = dir.join(n);
                if p.is_file() {
                    return Some(p);
                }
            }
        }
    }
    let bundled = std::env::var_os("APPDATA").map(|a| PathBuf::from(a).join("Claude").join("claude-code"))?;
    newest_named(&bundled, "claude.exe", 2)
}

fn newest_named(dir: &Path, name: &str, depth: u32) -> Option<PathBuf> {
    let mut best: Option<(std::time::SystemTime, PathBuf)> = None;
    for e in std::fs::read_dir(dir).ok()?.flatten() {
        let p = e.path();
        let found = if p.is_dir() && depth > 0 { newest_named(&p, name, depth - 1) } else if p.file_name().is_some_and(|n| n == name) { Some(p) } else { None };
        if let Some(f) = found {
            let t = std::fs::metadata(&f).and_then(|m| m.modified()).unwrap_or(std::time::UNIX_EPOCH);
            if best.as_ref().is_none_or(|(bt, _)| t > *bt) {
                best = Some((t, f));
            }
        }
    }
    best.map(|(_, p)| p)
}

/// Leaves out the `CLAUDE*` and `ANTHROPIC_*` variables Glyx inherited when it was started
/// from inside a Claude Code session (a terminal of the Claude desktop app, `npm run dev` there):
/// with them the CLI takes that session's host sign-in and never refreshes
/// `~/.credentials.json`, so Renew would do nothing. `CLAUDE_CONFIG_DIR` stays: it says where
/// that file is.
fn without_claude_env(cmd: &mut Command) {
    for (k, _) in std::env::vars_os() {
        let Some(name) = k.to_str() else { continue };
        let upper = name.to_ascii_uppercase();
        if (upper.starts_with("CLAUDE") || upper.starts_with("ANTHROPIC_")) && upper != "CLAUDE_CONFIG_DIR" {
            cmd.env_remove(&k);
        }
    }
}

/// Opens Claude Code's own sign-in in a console window; it continues in the browser.
pub fn start_login() -> Result<(), String> {
    let cli = find_cli().ok_or("Claude Code CLI not found. Install it from https://claude.com/claude-code")?;
    // `start` gives the CLI its own console so the user can see and answer it.
    #[cfg(windows)]
    let mut cmd = {
        let mut c = Command::new("cmd");
        c.args(["/c", "start", "Claude sign-in", "/wait"]).arg(&cli);
        c
    };
    #[cfg(not(windows))]
    let mut cmd = Command::new(&cli);
    without_claude_env(&mut cmd);
    cmd.args(["auth", "login", "--claudeai"]).spawn().map_err(|e| format!("Cannot start Claude Code: {e}"))?;
    Ok(())
}

/// Renews an expired sign-in by making the CLI call the API once: it refreshes the
/// token before any request, while `claude auth status` does not. Costs one tiny Haiku
/// reply against the user's quota, so it runs only when the user clicks Renew or turned on the
/// widget's `autoRenew`; `auto` ones wait `AUTO_RENEW_GAP` after any earlier try. Renewals run
/// one at a time, and none runs while the sign-in is already good (another widget, or Claude
/// Code itself, renewed it). Hidden, in the temp folder, without tools, MCP servers, settings
/// or a saved session.
pub fn renew(auto: bool) -> Result<(), String> {
    let mut last = LAST_RENEW.lock().unwrap_or_else(|e| e.into_inner());
    let now_ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64);
    if read_credentials().is_some_and(|c| c.expires_at_ms > now_ms + EXPIRY_MARGIN_MS) {
        return Ok(());
    }
    if auto && last.is_some_and(|t| t.elapsed() < AUTO_RENEW_GAP) {
        return Err("tried a short while ago".into());
    }
    *last = Some(Instant::now());
    let cli = find_cli().ok_or("Claude Code CLI not found")?;
    let mut cmd = Command::new(cli);
    without_claude_env(&mut cmd);
    cmd.args(["-p", "Reply with OK", "--model", "haiku", "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--setting-sources", ""])
        .current_dir(std::env::temp_dir())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd.spawn().map_err(|e| format!("Cannot start Claude Code: {e}"))?;
    let deadline = Instant::now() + Duration::from_secs(60);
    let status = loop {
        if let Ok(Some(status)) = child.try_wait() {
            break status;
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            return Err("Claude Code did not answer within 60 s".into());
        }
        std::thread::sleep(Duration::from_millis(200));
    };
    let now_ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64);
    match read_credentials() {
        Some(c) if c.expires_at_ms > now_ms + EXPIRY_MARGIN_MS => Ok(()),
        _ if !status.success() => Err(format!("Claude Code exited with {status}; try Sign in again")),
        _ => Err("Claude Code did not renew the sign-in; try Sign in again".into()),
    }
}

/// Fetches `{ five_hour: { utilization, resets_at }, seven_day: {...}, ... }`.
/// Blocking; call from a blocking thread.
pub fn fetch_usage(now_ms: i64) -> Result<Value, String> {
    let creds = read_credentials().ok_or("not signed in")?;
    if creds.expires_at_ms <= now_ms + EXPIRY_MARGIN_MS {
        return Err("sign-in expired".into());
    }
    let token = creds.access_token;
    tauri::async_runtime::block_on(async move {
        let client = crate::svc::net::client_builder()
            .timeout(Duration::from_secs(15))
            .user_agent(concat!("Glyx/", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|e| e.to_string())?;
        let resp = client
            .get(USAGE_URL)
            .bearer_auth(token)
            .header("anthropic-beta", "oauth-2025-04-20")
            .send()
            .await
            .map_err(|e| e.without_url().to_string())?;
        let status = resp.status();
        let body = resp.text().await.map_err(|e| e.without_url().to_string())?;
        if !status.is_success() {
            // The body is an error object without secrets; keep it short.
            return Err(format!("usage API returned HTTP {}: {}", status.as_u16(), body.chars().take(200).collect::<String>()));
        }
        serde_json::from_str(&body).map_err(|e| format!("unexpected usage response: {e}"))
    })
}
