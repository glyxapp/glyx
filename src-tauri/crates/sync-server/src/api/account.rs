//! An account's second step at sign-in and its email (docs/sync.md §4.4, §4.7; second.rs,
//! mail.rs). The calls:
//!
//! ```text
//! POST   /v1/account/totp          signed in   {}                      → { secret, uri }   an authenticator to set up
//! POST   /v1/account/totp/on       signed in   { code }                → { backup }        on once a code of it comes back
//! POST   /v1/account/totp/off                  { login, auth, code }   → { ok }            the password and a code in one call
//! PUT    /v1/account/email         signed in   { email }               → { sent }          a code is sent to it
//! POST   /v1/account/email/verify  signed in   { code }                → { email }         the address is the account's
//! DELETE /v1/account/email         signed in                           → { ok }
//! GET    /v1/g/{g}/account         a computer of the group             → { login, second }
//! ```
//!
//! `second` is `{ totp, backup, email, mail }`: whether the second step is on, how many backup
//! codes are left, the email, and whether the server sends mail. While the second step is on,
//! `POST /v1/sessions` (every way to sign in with the password goes through it) needs `code`: a
//! code of the authenticator, one step either side, never one taken before, or a backup code,
//! used up. With it off, an email address and `--mail`, a sign-in that no computer of the group
//! signs is a new computer, and needs a code sent to the email. Wanted and not given:
//! `401 { code: "CODE_NEEDED", how: "totp" | "email" }`; wrong: `401 WRONG_CODE`, counted as a
//! wrong password is (lib.rs `login_wait`, `may_guess`).

use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;

use axum::body::Bytes;
use axum::extract::{ConnectInfo, Path, State};
use axum::http::{HeaderMap, Method, StatusCode, Uri};
use axum::Json;
use serde_json::{json, Value};

use super::{bad, bearer, fresh_bearer, internal, login_of, missing, parse, password_ok, signed, slow_down, text, who, Fail, Refusal, Shared};
use crate::second::{self, Mailed};
use crate::store::{now_ms, Account, Store};
use crate::App;

/// What Glyx and the account page show of the account's second step and email.
pub(super) fn said(app: &App, a: &Account) -> Value {
    json!({ "totp": a.second.totp.is_some(), "backup": a.second.backup.len(), "email": a.second.email, "mail": app.mail.is_some() })
}

/// A wrong code: counted against the address and the login, as a wrong password is.
fn missed(app: &App, login: &str, who: IpAddr) -> Refusal {
    app.may_guess(who, true);
    app.login_missed(login, &who.to_string());
    Fail(StatusCode::UNAUTHORIZED, "WRONG_CODE", "the code is not right, or it was used already".into()).into()
}

fn no_mail() -> Fail {
    Fail(StatusCode::NOT_FOUND, "NO_MAIL", "this server sends no email".into())
}

/// Saves the accounts, and notes `what` in the log of the account's group (the account page and
/// the computers show it).
fn save_noting(store: &mut Store, login: &str, what: &str, from: IpAddr) -> Result<(), Fail> {
    store.save_accounts().map_err(internal)?;
    let group = store.accounts.get(login).and_then(|a| a.group.clone());
    if let Some((g, group)) = group.and_then(|g| store.groups.get_mut(&g).map(|x| (g, x))) {
        group.note(what, "the account", &from.to_string());
        store.save_group(&g).map_err(internal)?;
    }
    Ok(())
}

/// Takes `code` as the account's second step: a code of its authenticator not taken before, or
/// one of its backup codes, used up by it. Saved before it is said to be right.
fn take_code(app: &App, login: &str, code: &str, who: IpAddr) -> Result<(), Refusal> {
    let mut store = app.store.lock().unwrap();
    // A secret that does not open (the data folder came back without its secret.key) leaves the
    // backup codes, which are kept as hashes.
    let key = store.accounts.get(login).and_then(|a| a.second.totp.clone()).and_then(|s| store.unseal("totp", &s));
    let account = store.accounts.get_mut(login).ok_or_else(|| missing("no such account"))?;
    let step = key.and_then(|k| second::totp_match(&k, code, now_ms(), account.second.step));
    let taken = match (step, second::backup_form(code)) {
        (Some(s), _) => {
            account.second.step = s;
            true
        }
        (None, Some(b)) => {
            let hash = second::sha256_hex(b.as_bytes());
            let before = account.second.backup.len();
            account.second.backup.retain(|h| *h != hash);
            account.second.backup.len() < before
        }
        (None, None) => false,
    };
    if !taken {
        drop(store);
        return Err(missed(app, login, who));
    }
    store.save_accounts().map_err(internal)?;
    Ok(())
}

/// What a sign-in whose password is right is asked next (api.rs `session_new`). `known`: a
/// computer of the account's group signed the call.
pub(super) async fn step(app: &Arc<App>, login: &str, code: &str, who: IpAddr, known: bool) -> Result<(), Refusal> {
    let (totp, email) = {
        let store = app.store.lock().unwrap();
        let a = store.accounts.get(login).ok_or_else(|| missing("no such account"))?;
        (a.second.totp.is_some(), a.second.email.clone())
    };
    let code = code.trim();
    if totp {
        if code.is_empty() {
            return Err(Refusal::Code("totp"));
        }
        return take_code(app, login, code, who);
    }
    let (Some(to), true, false) = (email, app.mail.is_some(), known) else { return Ok(()) };
    let key = format!("sign-in {login}");
    match (code.is_empty(), check_mailed(app, &key, code)) {
        (false, Some(Ok(_))) => Ok(()),
        (false, Some(Err(()))) => Err(missed(app, login, who)),
        // None asked yet, or the one sent ran out: one is sent (not more than once a minute).
        _ => {
            let why = format!("Someone is signing in to the Glyx sync account {login} on a new computer or in a browser. To go on, type this code:");
            send_code(app, &key, &to, "Your Glyx sync sign-in code", &why).await?;
            Err(Refusal::Code("email"))
        }
    }
}

/// Sends a new code for `key` to `to`, unless one went there less than a minute ago (it is on
/// its way, and stays good). The one sent before stops being good.
async fn send_code(app: &App, key: &str, to: &str, subject: &str, why: &str) -> Result<(), Fail> {
    let mail = app.mail.as_ref().ok_or_else(no_mail)?;
    let now = now_ms();
    let code = {
        let mut all = app.pending.mailed.lock().unwrap();
        all.retain(|_, m| m.until > now);
        if all.get(key).is_some_and(|m| m.to == to && now.saturating_sub(m.sent) < second::RESEND_MS) {
            return Ok(());
        }
        let code = second::mail_code();
        all.insert(key.to_string(), Mailed { to: to.to_string(), hash: second::sha256_hex(code.as_bytes()), sent: now, until: now + second::CODE_MS, tries: 0 });
        code
    };
    let body = format!("{why}\n\n    {code}\n\nIt is good for 10 minutes. If you did not ask for it, someone may know your\npassword: change it in Glyx (Settings > Sync > Password).\n");
    if let Err(e) = mail.send(to, subject, body).await {
        log::warn!("could not send a code to {to}: {e}");
        app.pending.mailed.lock().unwrap().remove(key);
        return Err(Fail(StatusCode::BAD_GATEWAY, "MAIL", "the server could not send the email; try again later".into()));
    }
    Ok(())
}

/// Whether `code` is the one sent for `key`: right (it is used up; where it was sent), wrong
/// (after `CODE_TRIES` wrong ones it is dropped), or none waits.
fn check_mailed(app: &App, key: &str, code: &str) -> Option<Result<String, ()>> {
    let now = now_ms();
    let mut all = app.pending.mailed.lock().unwrap();
    let m = all.get_mut(key)?;
    if m.until <= now {
        all.remove(key);
        return None;
    }
    if second::is_code(code, &m.hash) {
        return all.remove(key).map(|m| Ok(m.to));
    }
    m.tries += 1;
    if m.tries >= second::CODE_TRIES {
        all.remove(key);
    }
    Some(Err(()))
}

/// Sends a note in the background: the call that caused it does not wait for the mail server.
fn tell(app: &Arc<App>, to: String, subject: String, body: String) {
    let app = app.clone();
    tokio::spawn(async move {
        if let Some(mail) = &app.mail {
            if let Err(e) = mail.send(&to, &subject, body).await {
                log::warn!("could not send a note to {to}: {e}");
            }
        }
    });
}

/// A computer that came into a group, for the note to its account's owner.
pub(super) struct Joined {
    pub name: String,
    pub via: String,
    pub from: IpAddr,
}

/// Tells the account's owner a computer joined (docs/sync.md §4.2). No link in it: the address
/// the call named the server by is the caller's to write, and a note that links where a stranger
/// chose is how a password is fished for.
pub(super) fn tell_joined(app: &Arc<App>, to: String, j: Joined) {
    let how = match j.via.as_str() {
        "login" => "signed in with your password",
        "invite" => "with an invite code",
        "recovery" => "with the recovery key",
        _ => "joined",
    };
    let body = format!(
        "{} joined your Glyx sync group at {} from {} ({how}).\n\nIf this was not you, remove it: in Glyx, Settings > Sync > Computers, or on your\nsync server's account page. Then change your password.\n",
        j.name, second::utc(now_ms()), j.from
    );
    tell(app, to, format!("{} joined your Glyx sync group", j.name), body);
}

/// An authenticator to set up: its secret, as text and as the link an app takes. On once a code
/// of it comes back (`totp_on`), within ten minutes.
pub(super) async fn totp_new(State(app): Shared, headers: HeaderMap) -> Result<Json<Value>, Fail> {
    let login = fresh_bearer(&app, &headers)?;
    if app.store.lock().unwrap().accounts.get(&login).is_some_and(|a| a.second.totp.is_some()) {
        return Err(Fail(StatusCode::CONFLICT, "ON", "the second step is on already; turn it off first".into()));
    }
    let secret = second::new_secret();
    let out = json!({ "secret": second::base32(&secret), "uri": second::otpauth(&secret, &login) });
    app.pending.setups.lock().unwrap().insert(login, (secret, now_ms()));
    Ok(Json(out))
}

/// Turns the second step on with a code of the authenticator being set up: gives the ten backup
/// codes, once (the server keeps their hashes).
pub(super) async fn totp_on(State(app): Shared, ConnectInfo(from): ConnectInfo<SocketAddr>, headers: HeaderMap, body: Bytes) -> Result<Json<Value>, Refusal> {
    // Begun by a session of the last ten minutes: here the code is the proof.
    let login = bearer(&app, &headers)?;
    let v = parse(&body)?;
    let who = who(&app, from, &headers);
    if !app.may_guess(who, false) {
        return Err(slow_down().into());
    }
    let now = now_ms();
    let setup = app.pending.setups.lock().unwrap().get(&login).cloned();
    let Some((secret, _)) = setup.filter(|(_, made)| now.saturating_sub(*made) < second::CODE_MS) else {
        return Err(Fail(StatusCode::CONFLICT, "NO_SETUP", "set up the authenticator again: none is waiting, or it took more than ten minutes".into()).into());
    };
    let Some(step) = second::totp_match(&secret, text(&v, "code"), now, 0) else { return Err(missed(&app, &login, who)) };
    let (shown, kept) = second::backup_codes();
    let mut store = app.store.lock().unwrap();
    let sealed = store.seal("totp", &secret);
    let account = store.accounts.get_mut(&login).ok_or_else(|| missing("no such account"))?;
    account.second = second::Second { totp: Some(sealed), step, backup: kept, email: account.second.email.take() };
    save_noting(&mut store, &login, "turned on the second step at sign-in", who)?;
    drop(store);
    app.pending.setups.lock().unwrap().remove(&login);
    Ok(Json(json!({ "backup": shown })))
}

/// Turns the second step off: the password and a code (of the authenticator, or a backup code)
/// in one call, so a code given to sign in is not asked again a moment later.
pub(super) async fn totp_off(State(app): Shared, ConnectInfo(from): ConnectInfo<SocketAddr>, headers: HeaderMap, body: Bytes) -> Result<Json<Value>, Refusal> {
    let v = parse(&body)?;
    let who = who(&app, from, &headers);
    let login = login_of(text(&v, "login")).unwrap_or_default();
    let account = password_ok(&app, who, &login, text(&v, "auth"))?;
    if account.second.totp.is_some() {
        let code = text(&v, "code").trim();
        if code.is_empty() {
            return Err(Refusal::Code("totp"));
        }
        take_code(&app, &login, code, who)?;
        let mut store = app.store.lock().unwrap();
        let account = store.accounts.get_mut(&login).ok_or_else(|| missing("no such account"))?;
        account.second = second::Second { email: account.second.email.take(), ..Default::default() };
        save_noting(&mut store, &login, "turned off the second step at sign-in", who)?;
    }
    Ok(Json(json!({ "ok": true })))
}

/// Sends a code to an address the account is to have; it is the account's once the code comes
/// back (`email_verify`).
pub(super) async fn email_put(State(app): Shared, ConnectInfo(from): ConnectInfo<SocketAddr>, headers: HeaderMap, body: Bytes) -> Result<Json<Value>, Fail> {
    let login = fresh_bearer(&app, &headers)?;
    if app.mail.is_none() {
        return Err(no_mail());
    }
    let v = parse(&body)?;
    let to = crate::mail::address(text(&v, "email")).ok_or_else(|| bad("that is not an email address"))?;
    if !app.may_guess(who(&app, from, &headers), false) {
        return Err(slow_down());
    }
    let why = format!("To give the Glyx sync account {login} this email address, type this code in Glyx:");
    send_code(&app, &format!("verify {login}"), &to, "Your Glyx sync code", &why).await?;
    Ok(Json(json!({ "sent": to })))
}

/// The code sent to the new address came back: it is the account's. The address it replaces is
/// told.
pub(super) async fn email_verify(State(app): Shared, ConnectInfo(from): ConnectInfo<SocketAddr>, headers: HeaderMap, body: Bytes) -> Result<Json<Value>, Refusal> {
    // Begun by a session of the last ten minutes: here the code is the proof.
    let login = bearer(&app, &headers)?;
    let v = parse(&body)?;
    let who = who(&app, from, &headers);
    if !app.may_guess(who, false) {
        return Err(slow_down().into());
    }
    let to = match check_mailed(&app, &format!("verify {login}"), text(&v, "code")) {
        None => return Err(Fail(StatusCode::CONFLICT, "NO_CODE", "no code is waiting: ask for a new one".into()).into()),
        Some(Err(())) => return Err(missed(&app, &login, who)),
        Some(Ok(to)) => to,
    };
    let old = {
        let mut store = app.store.lock().unwrap();
        let account = store.accounts.get_mut(&login).ok_or_else(|| missing("no such account"))?;
        let old = account.second.email.replace(to.clone());
        save_noting(&mut store, &login, "changed the account's email", who)?;
        old
    };
    if let Some(old) = old.filter(|o| *o != to) {
        let body = format!("The Glyx sync account {login} now has the email {to}, not this one.\n\nIf this was not you, someone knows your password: change it in Glyx\n(Settings > Sync > Password).\n");
        tell(&app, old, "The email of your Glyx sync account was changed".into(), body);
    }
    Ok(Json(json!({ "email": to })))
}

/// The account has no email from now on; the address it had is told.
pub(super) async fn email_delete(State(app): Shared, ConnectInfo(from): ConnectInfo<SocketAddr>, headers: HeaderMap) -> Result<Json<Value>, Fail> {
    let login = fresh_bearer(&app, &headers)?;
    let old = {
        let mut store = app.store.lock().unwrap();
        let account = store.accounts.get_mut(&login).ok_or_else(|| missing("no such account"))?;
        let old = account.second.email.take();
        save_noting(&mut store, &login, "removed the account's email", who(&app, from, &headers))?;
        old
    };
    if let Some(old) = old {
        let body = format!("The Glyx sync account {login} no longer has this email.\n\nIf this was not you, someone knows your password: change it in Glyx\n(Settings > Sync > Password).\n");
        tell(&app, old, "The email of your Glyx sync account was removed".into(), body);
    }
    Ok(Json(json!({ "ok": true })))
}

/// The account of a group, as its computers show it: its login, and its second step and email.
pub(super) async fn of_group(State(app): Shared, Path(g): Path<String>, method: Method, uri: Uri, headers: HeaderMap) -> Result<Json<Value>, Fail> {
    signed(&app, &g, &method, &uri, &headers, b"")?;
    let store = app.store.lock().unwrap();
    let account = store.groups.get(&g).and_then(|x| x.account.as_ref()).and_then(|l| store.accounts.get(l));
    Ok(Json(match account {
        Some(a) => json!({ "login": a.login, "second": said(&app, a) }),
        None => json!({ "login": null, "second": { "totp": false, "backup": 0, "email": null, "mail": app.mail.is_some() } }),
    }))
}

#[cfg(test)]
mod tests;
