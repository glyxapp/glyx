//! `permissions.*`: a plugin asks the user for a permission after it is installed (DESIGN.md §4.3).
//!
//! Two ways a plugin gets more than it had, and only these two:
//! - **A permission its manifest does not declare**: never here. Only a version that declares it
//!   gets it, installed through the install dialog, which names what it adds to the installed
//!   version (import/mod.rs `added`). `request` answers UNDECLARED.
//! - **A permission it declares that the user turned off** in Settings › Permissions (perm.rs
//!   REVOCABLE): the plugin may ask for it back, on a click in a page the user sees (frame-calls.js),
//!   and Glyx asks in its own dialog. Yes turns it on as Settings would; no leaves it off, and the
//!   same plugin is not let ask for it again for NO_AGAIN_MS (`{ granted: false }` at once). Both
//!   are in the access log.
//!
//! A permission it has is `{ granted: true }` with no question; one that goes with the plugin
//! (storage, the hosts it calls…) it has as long as it is installed.

use super::call::Call;
use super::*;
use crate::access::{Access, Did, WHOLE};
use crate::access_cmd::declared;
use crate::perm::REVOCABLE;

/// After the user said no, the same plugin asking for the same permission is answered no without
/// a dialog for this long: a page cannot ask on every click.
pub const NO_AGAIN_MS: u64 = 10 * 60_000;

fn now_ms() -> u64 {
    crate::svc::storage::now_ms()
}

/// What `request` does for one permission, worked out before any dialog.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Step {
    /// The manifest does not declare it: only an update that does can give it.
    Undeclared,
    /// It has it (or it goes with the plugin and cannot be turned off).
    Granted,
    /// The user said no a moment ago.
    RefusedLately,
    /// Ask the user for these scopes, turned off now.
    Ask(Vec<String>),
}

/// The scopes `request` would turn on: `scope` of `perm` (WHOLE for one granted whole), and for a
/// `lan` scope `peers` too, which every other scope needs (perm.rs check_lan).
fn needs(perm: &str, scope: &str) -> Vec<String> {
    let mut out = vec![scope.to_string()];
    if perm == "lan" && scope != "peers" {
        out.push("peers".into());
    }
    out
}

/// Whether a no given at `at` still holds at `now`.
pub fn lately(at: Option<u64>, now: u64) -> bool {
    at.is_some_and(|at| now.saturating_sub(at) < NO_AGAIN_MS)
}

/// What to do for `perm`/`scope` of `pid`, which declares `asks` of it (perm.rs REVOCABLE ones;
/// `goes_with` when the manifest declares a permission that is not revocable); `refused` when the
/// user said no `lately`. Pure, for the tests.
pub fn step(access: &Access, pid: &str, perm: &str, scope: &str, asks: &[String], goes_with: bool, refused: bool) -> Step {
    if !REVOCABLE.contains(&perm) {
        return if goes_with { Step::Granted } else { Step::Undeclared };
    }
    let want = needs(perm, scope);
    if want.iter().any(|s| !asks.contains(s)) {
        return Step::Undeclared;
    }
    let off: Vec<String> = want.into_iter().filter(|s| !access.allowed(pid, perm, s, asks)).collect();
    if off.is_empty() {
        return Step::Granted;
    }
    if refused {
        return Step::RefusedLately;
    }
    Step::Ask(off)
}

/// Whether the manifest of `c` declares `perm`, for one that is not revocable.
fn goes_with(c: &Call<'_>, perm: &str) -> bool {
    let m = &c.plugin.manifest.permissions;
    match perm {
        "storage" => m.storage,
        "system" => m.system,
        "notify" => m.notify,
        "label" => m.label,
        "cursor" => m.cursor,
        "share" => m.share,
        "net" => !m.net.is_empty(),
        "images" => !m.images.is_empty(),
        "ai.usage" => !m.ai_usage.is_empty(),
        "video" => !m.video.is_empty(),
        _ => false,
    }
}

/// `permissions.list`: the permissions this plugin may lose and ask back, each scope one entry:
/// `[{ perm, scope, granted, label }]`, `scope` "*" for one granted whole, `label` in the user's
/// language. The others go with the plugin and are not listed.
pub fn list(c: &Call<'_>) -> CallResult<Value> {
    let a = crate::access::shared(&c.state.paths.data_root);
    let pid = c.pid();
    let mut out = Vec::new();
    for perm in REVOCABLE {
        let asks = declared(c.plugin, perm);
        for scope in &asks {
            out.push(json!({ "perm": perm, "scope": scope, "granted": a.allowed(pid, perm, scope, &asks), "label": crate::perm::revocable_label(perm, scope) }));
        }
    }
    Ok(json!(out))
}

/// `permissions.request`: `{ perm, scope? }` (`scope` the lan scope, the commands entry; "*" or
/// none for one granted whole). `{ granted }`, after asking the user in Glyx's own dialog when it
/// was turned off; UNDECLARED when the manifest does not declare it. On a click only (frame-calls.js).
pub async fn request(c: &Call<'_>, args: &Value) -> CallResult<Value> {
    let perm = args.get("perm").and_then(Value::as_str).filter(|p| !p.is_empty()).ok_or_else(|| CallError::bad_args("perm: the permission's name, as the manifest says it"))?;
    let scope = args.get("scope").and_then(Value::as_str).filter(|s| !s.is_empty()).unwrap_or(WHOLE);
    if c.lab.is_some() {
        return Err(CallError::new(Code::ReadOnly, "a preview does not ask for permissions"));
    }
    let a = crate::access::shared(&c.state.paths.data_root);
    let pid = c.pid().to_string();
    let refused = lately(a.refused_at(&pid, perm, scope), now_ms());
    let asks = if REVOCABLE.contains(&perm) { declared(c.plugin, perm) } else { Vec::new() };
    let off = match step(&a, &pid, perm, scope, &asks, goes_with(c, perm), refused) {
        Step::Granted => return Ok(json!({ "granted": true })),
        Step::RefusedLately => return Ok(json!({ "granted": false })),
        Step::Undeclared => {
            a.record(&Did { plugin: &pid, perm, action: "request", detail: Some(scope), refused: Some("not declared"), ..Default::default() });
            return Err(CallError::new(Code::Undeclared, format!("\"{perm}\" {scope} is not in the manifest: a version that declares it asks for it when installed")));
        }
        Step::Ask(off) => off,
    };
    let lines: Vec<String> = off.iter().map(|s| format!("• {}", crate::perm::revocable_label(perm, s))).collect();
    // One question of a plugin at a time: its other calls are answered BUSY meanwhile.
    let Some(_asking) = a.asking(&pid) else { return Err(CallError::new(Code::Busy, "Glyx is already asking about a permission of this plugin")) };
    let yes = ask(c.app, &c.plugin.manifest.name, &lines.join("\n")).await;
    if !yes {
        a.set_refused(&pid, perm, scope, Some(now_ms()));
        a.record(&Did { plugin: &pid, perm, action: "request", detail: Some(scope), refused: Some("the user said no"), ..Default::default() });
        return Ok(json!({ "granted": false }));
    }
    a.set_refused(&pid, perm, scope, None);
    a.record(&Did { plugin: &pid, perm, action: "request", detail: Some(scope), ..Default::default() });
    for s in &off {
        a.set_scope(&pid, perm, s, true);
    }
    if perm == "keys" {
        let rt = c.state.runtime.read().unwrap();
        c.state.keys.set_enabled(c.state.counts_keys(&rt));
    }
    Ok(json!({ "granted": true }))
}

/// Glyx's own dialog: `name` asks back what `what` says.
async fn ask(app: &tauri::AppHandle, name: &str, what: &str) -> bool {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let text = crate::lang::say(
        "{name} asks for a permission you turned off:\n\n{what}\n\nYou can turn it off again in Settings › Permissions.",
        "{name} xin lại một quyền bạn đã tắt:\n\n{what}\n\nBạn tắt lại được trong Cài đặt › Quyền.",
    )
    .replace("{name}", name)
    .replace("{what}", what);
    app.dialog()
        .message(text)
        .title(crate::lang::say("Glyx: allow again?", "Glyx: cho phép lại?"))
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::OkCancelCustom(crate::lang::say("Allow", "Cho phép").into(), crate::lang::say("Don't allow", "Không cho").into()))
        .show(move |ok| {
            let _ = tx.send(ok);
        });
    rx.await.unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scopes(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn only_a_declared_permission_turned_off_is_asked_for() {
        let dir = std::env::temp_dir().join(format!("glyx-perm-req-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let a = Access::open(&dir);
        let none: &[String] = &[];
        // Not declared: only a version that declares it gets it, through the install dialog.
        assert_eq!(step(&a, "acme.x", "keys", WHOLE, none, false, false), Step::Undeclared);
        assert_eq!(step(&a, "acme.x", "lan", "files", &scopes(&["peers"]), false, false), Step::Undeclared);
        assert_eq!(step(&a, "acme.x", "storage", WHOLE, none, false, false), Step::Undeclared);
        // One that goes with the plugin, declared: it has it.
        assert_eq!(step(&a, "acme.x", "storage", WHOLE, none, true, false), Step::Granted);
        // Declared and never turned off: it has it, nobody is asked.
        let whole = scopes(&[WHOLE]);
        assert_eq!(step(&a, "acme.x", "keys", WHOLE, &whole, false, false), Step::Granted);
        // Turned off: asked; a no a moment ago is no again, later it may ask again.
        a.set_scope("acme.x", "keys", WHOLE, false);
        assert_eq!(step(&a, "acme.x", "keys", WHOLE, &whole, false, false), Step::Ask(whole.clone()));
        assert!(lately(Some(1_000), 1_000 + NO_AGAIN_MS - 1) && !lately(Some(1_000), 1_000 + NO_AGAIN_MS) && !lately(None, 0));
        assert_eq!(step(&a, "acme.x", "keys", WHOLE, &whole, false, true), Step::RefusedLately);
        // A lan scope brings peers, which it needs, when that is off too.
        let lan = scopes(&["peers", "files"]);
        a.set_scope("acme.x", "lan", "peers", false);
        a.set_scope("acme.x", "lan", "files", false);
        assert_eq!(step(&a, "acme.x", "lan", "files", &lan, false, false), Step::Ask(scopes(&["files", "peers"])));
        a.set_scope("acme.x", "lan", "peers", true);
        assert_eq!(step(&a, "acme.x", "lan", "files", &lan, false, false), Step::Ask(scopes(&["files"])));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// v1 does not ask for a permission, v2 does: v1 can never get it at run time, v2 has it once
    /// installed (the install dialog named it, import tests `an_update_that_asks_for_more_says_so`),
    /// and one the user turned off under v2 stays off when v3 comes.
    #[test]
    fn a_permission_comes_with_the_version_that_declares_it() {
        let dir = std::env::temp_dir().join(format!("glyx-perm-upd-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let a = Access::open(&dir);
        let v1: Vec<String> = Vec::new();
        let v2 = scopes(&["peers", "files"]);
        assert_eq!(step(&a, "acme.x", "lan", "files", &v1, false, false), Step::Undeclared);
        assert!(!a.allowed("acme.x", "lan", "files", &v1));
        assert_eq!(step(&a, "acme.x", "lan", "files", &v2, false, false), Step::Granted);
        assert!(a.allowed("acme.x", "lan", "files", &v2));
        // Turned off under v2: v3, declaring it still, does not turn it back on; asking does.
        a.set_scope("acme.x", "lan", "files", false);
        let v3 = scopes(&["peers", "messages", "files"]);
        assert!(!a.allowed("acme.x", "lan", "files", &v3));
        assert!(a.allowed("acme.x", "lan", "messages", &v3));
        assert_eq!(step(&a, "acme.x", "lan", "files", &v3, false, false), Step::Ask(scopes(&["files"])));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
