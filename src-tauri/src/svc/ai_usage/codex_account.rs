//! Exact Codex quota through the user's own Codex sign-in.
//!
//! The ChatGPT/Codex desktop app no longer writes `~/.codex/sessions` rollouts, so the
//! rate limits in those logs go stale. Glyx reads `~/.codex/auth.json` (written by the
//! Codex app or `codex login`), in Rust, and sends the access token to chatgpt.com for
//! the numbers Codex's `/status` shows. Glyx never refreshes the token; Codex does. The
//! token never reaches plugins or logs.

use std::path::PathBuf;
use std::time::Duration;

use serde_json::{json, Value};

const USAGE_URL: &str = "https://chatgpt.com/backend-api/wham/usage";

struct Credentials {
    access_token: String,
    account_id: Option<String>,
}

fn auth_path() -> Option<PathBuf> {
    let base = std::env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(|h| PathBuf::from(h).join(".codex")))?;
    Some(base.join("auth.json"))
}

fn read_credentials() -> Option<Credentials> {
    let v: Value = serde_json::from_slice(&std::fs::read(auth_path()?).ok()?).ok()?;
    let t = v.get("tokens")?;
    let access_token = t.get("access_token").and_then(Value::as_str).filter(|s| !s.is_empty())?.to_string();
    let account_id = t.get("account_id").and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string);
    Some(Credentials { access_token, account_id })
}

pub fn signed_in() -> bool {
    read_credentials().is_some()
}

/// Usage in the shape of the `rate_limits` Codex logs:
/// `{ plan_type, primary: { used_percent, window_minutes, resets_at }, secondary: { ... } }`.
pub fn fetch_usage() -> Result<Value, String> {
    let creds = read_credentials().ok_or("not signed in")?;
    tauri::async_runtime::block_on(async move {
        let client = crate::svc::net::client_builder()
            .timeout(Duration::from_secs(15))
            .user_agent(concat!("Glyx/", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|e| e.to_string())?;
        let mut req = client.get(USAGE_URL).bearer_auth(creds.access_token);
        if let Some(id) = creds.account_id {
            req = req.header("ChatGPT-Account-Id", id);
        }
        let resp = req.send().await.map_err(|e| e.without_url().to_string())?;
        let status = resp.status();
        let body = resp.text().await.map_err(|e| e.without_url().to_string())?;
        if !status.is_success() {
            return Err(format!("Codex usage API returned HTTP {}: {}", status.as_u16(), body.chars().take(200).collect::<String>()));
        }
        let v: Value = serde_json::from_str(&body).map_err(|e| format!("unexpected Codex usage response: {e}"))?;
        Ok(to_rate_limits(&v))
    })
}

fn to_rate_limits(v: &Value) -> Value {
    let window = |key: &str| {
        v.pointer(&format!("/rate_limit/{key}")).filter(|w| w.is_object()).map(|w| {
            json!({
                "used_percent": w.get("used_percent").and_then(Value::as_f64).unwrap_or(0.0),
                "window_minutes": w.get("limit_window_seconds").and_then(Value::as_i64).unwrap_or(0) / 60,
                "resets_at": w.get("reset_at").and_then(Value::as_i64),
            })
        })
    };
    json!({
        "plan_type": v.get("plan_type"),
        "primary": window("primary_window"),
        "secondary": window("secondary_window"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn api_shape() {
        let v = json!({
            "plan_type": "plus",
            "rate_limit": {
                "primary_window": { "used_percent": 1, "limit_window_seconds": 18000, "reset_at": 1_793_260_043 },
                "secondary_window": { "used_percent": 3, "limit_window_seconds": 604_800, "reset_at": 1_793_774_179 },
            },
        });
        let rl = to_rate_limits(&v);
        assert_eq!(rl["plan_type"], "plus");
        assert_eq!(rl["primary"]["window_minutes"], 300);
        assert_eq!(rl["primary"]["used_percent"], 1.0);
        assert_eq!(rl["secondary"]["window_minutes"], 10_080);
        assert_eq!(rl["secondary"]["resets_at"], 1_793_774_179);
    }
}
