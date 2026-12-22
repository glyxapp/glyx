//! The account page's sign-in with a provider (crate::sso says what it is for, and what not).
//! The calls:
//!
//! ```text
//! GET    /sso/{provider}               the browser goes to the provider (303)
//! GET    /sso/{provider}/back          it comes back: 303 to /#sso=<ticket>, /#sso-linked=<provider> or /#sso-error=<why>
//! POST   /v1/sso/session               { ticket, code }              → { session, login } | { account: false, email, signup }
//! POST   /v1/sso/signup                { ticket, login, auth, kdf }  → { session, login }
//! POST   /v1/account/sso               page session, fresh   { provider }  → { go }   connects one to the account
//! DELETE /v1/account/sso/{provider}    page session, fresh                 → { ok }
//! ```
//!
//! A sign-in belongs to the browser it began in: the server gives it a cookie as it leaves for
//! the provider (`COOKIE`: HttpOnly, SameSite=Lax, ten minutes), and takes the way back, and the
//! ticket after it, from that browser alone. A ticket was a bearer in a link (`/#sso=…`): someone
//! who signed in at the provider as themself could send it to another person, whose page then
//! offered to make an account, connected to the sender's sign-in.
//!
//! A session made here is the page's only (lib.rs `web_sessions`). An account made here has a
//! password as one made anywhere does: the page makes the key from it, as for signing up.

use std::collections::HashMap;
use std::net::SocketAddr;

use axum::body::Bytes;
use axum::extract::{ConnectInfo, Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use super::{account, bad, denied, fresh_bearer, internal, login_of, missing, parse, random_hex, sha256_hex, slow_down, text, unb64, web_bearer, who, Fail, Refusal, Shared};
use crate::sso::{self as flow, Back, Going, Provider};
use crate::store::{now_ms, Account, SsoLink};
use crate::App;

/// The providers the page offers: none without the server's own address, or without the page.
pub(super) fn offered(app: &App) -> Value {
    if app.cfg.url.is_none() || !app.cfg.web {
        return json!([]);
    }
    json!(app.cfg.sso.iter().map(|p| json!({ "id": p.id, "name": p.name })).collect::<Vec<_>>())
}

fn provider<'a>(app: &'a App, id: &str) -> Result<(&'a Provider, String), Fail> {
    let base = app.cfg.url.as_deref().filter(|_| app.cfg.web).ok_or_else(|| missing("no sign-in with a provider here"))?;
    let p = app.cfg.sso.iter().find(|p| p.id == id).ok_or_else(|| missing("no such provider"))?;
    Ok((p, format!("{}/sso/{}/back", base.trim_end_matches('/'), p.id)))
}

/// The cookie that says which browser a sign-in began in.
const COOKIE: &str = "glyx_sso";

/// `Set-Cookie` for a sign-in begun now: read by the server only, sent with the provider's
/// redirect back (a navigation from another site, which Lax lets through) and with the page's
/// own calls; over HTTPS only when the server's address is HTTPS.
fn cookie_for(app: &App, browser: &str) -> String {
    let secure = if app.cfg.url.as_deref().is_some_and(|u| u.starts_with("https://")) { "; Secure" } else { "" };
    format!("{COOKIE}={browser}; Path=/; Max-Age={}; HttpOnly; SameSite=Lax{secure}", flow::GOING_MS / 1000)
}

/// The cookie the browser sent, when it sent one.
fn browser_of(headers: &HeaderMap) -> Option<String> {
    let all = headers.get_all("cookie").iter().filter_map(|v| v.to_str().ok());
    all.flat_map(|v| v.split(';')).filter_map(|c| c.trim().strip_prefix(COOKIE)?.strip_prefix('=').map(str::to_string)).find(|v| !v.is_empty())
}

/// The browser, sent on: no referrer, nothing cached.
fn to(url: &str) -> Response {
    (StatusCode::SEE_OTHER, [("location", url), ("referrer-policy", "no-referrer"), ("cache-control", "no-store")]).into_response()
}

/// Where the provider's page is, with a state, a nonce and a PKCE challenge kept for the way
/// back, and the cookie to give the browser that goes there.
async fn going(app: &App, p: &Provider, redirect: &str, link: Option<String>) -> Result<(String, String), Fail> {
    let (auth, _) = app.sso.endpoints(p).await.map_err(|e| {
        log::warn!("sso {}: {e}", p.id);
        Fail(StatusCode::BAD_GATEWAY, "PROVIDER", format!("{} cannot be reached now", p.name))
    })?;
    let (state, nonce) = (random_hex(16), random_hex(16));
    let (verifier, challenge) = flow::pkce();
    let browser = random_hex(16);
    if !app.sso.start(state.clone(), Going { provider: p.id.clone(), verifier, nonce: nonce.clone(), link, browser: browser.clone(), at: now_ms() }) {
        return Err(Fail(StatusCode::SERVICE_UNAVAILABLE, "BUSY", "too many sign-ins on their way; try again in a while".into()));
    }
    Ok((flow::authorize_url(&auth, p, redirect, &state, &nonce, &challenge), cookie_for(app, &browser)))
}

pub(super) async fn go(State(app): Shared, Path(id): Path<String>) -> Response {
    let (p, redirect) = match provider(&app, &id) {
        Ok(x) => x,
        Err(f) => return f.into_response(),
    };
    match going(&app, p, &redirect, None).await {
        Ok((url, cookie)) => (StatusCode::SEE_OTHER, [("location", url.as_str()), ("referrer-policy", "no-referrer"), ("cache-control", "no-store"), ("set-cookie", cookie.as_str())]).into_response(),
        Err(_) => to("/#sso-error=provider"),
    }
}

/// The account a provider's person is connected to.
fn linked(app: &App, issuer: &str, sub: &str) -> Option<String> {
    let store = app.store.lock().unwrap();
    store.accounts.values().find(|a| a.sso.iter().any(|l| l.issuer == issuer && l.sub == sub)).map(|a| a.login.clone())
}

pub(super) async fn back(State(app): Shared, Path(id): Path<String>, headers: HeaderMap, Query(q): Query<HashMap<String, String>>) -> Response {
    let Some(going) = q.get("state").and_then(|s| app.sso.take_going(s)).filter(|g| g.provider == id) else {
        return to("/#sso-error=expired");
    };
    // Back in another browser than it began in (the link passed on): not that browser's to end.
    if browser_of(&headers).as_deref() != Some(going.browser.as_str()) {
        return to("/#sso-error=expired");
    }
    if q.contains_key("error") {
        return to("/#sso-error=cancelled");
    }
    let Ok((p, redirect)) = provider(&app, &id) else { return to("/#sso-error=provider") };
    let code = q.get("code").map(String::as_str).unwrap_or("");
    let who = match app.sso.endpoints(p).await {
        Ok((_, token)) => flow::redeem(&token, p, &redirect, code, &going).await,
        Err(e) => Err(e),
    };
    let (sub, email) = match who {
        Ok(x) => x,
        Err(e) => {
            log::warn!("sso {id}: {e}");
            return to("/#sso-error=provider");
        }
    };
    if let Some(login) = going.link {
        // Connected to the account that asked, unless the person is another account's already.
        if linked(&app, &p.issuer, &sub).is_some_and(|l| l != login) {
            return to("/#sso-error=taken");
        }
        let mut store = app.store.lock().unwrap();
        let Some(account) = store.accounts.get_mut(&login) else { return to("/#sso-error=expired") };
        account.sso.retain(|l| l.provider != p.id);
        account.sso.push(SsoLink { provider: p.id.clone(), issuer: p.issuer.clone(), sub, email, at: now_ms() });
        if store.save_accounts().is_err() {
            return to("/#sso-error=provider");
        }
        return to(&format!("/#sso-linked={}", p.id));
    }
    let ticket = app.sso.ticket(Back { provider: p.id.clone(), issuer: p.issuer.clone(), sub, email, browser: going.browser, at: now_ms() });
    to(&format!("/#sso={ticket}"))
}

/// The ticket the page holds, for the browser the sign-in began in; from any other, as one run out.
fn ticket(app: &App, headers: &HeaderMap, v: &Value) -> Result<(String, Back), Fail> {
    let t = text(v, "ticket").to_string();
    let back = app.sso.peek(&t).filter(|b| browser_of(headers).as_deref() == Some(b.browser.as_str()));
    let back = back.ok_or_else(|| Fail(StatusCode::UNAUTHORIZED, "SSO_EXPIRED", "that sign-in has run out; start it again".into()))?;
    Ok((t, back))
}

/// Signs the page in as the account the person is connected to; the second step asked as for a
/// password. With none: what the page needs to make one.
pub(super) async fn session(State(app): Shared, ConnectInfo(from): ConnectInfo<SocketAddr>, headers: HeaderMap, body: Bytes) -> Result<Json<Value>, Refusal> {
    let v = parse(&body)?;
    let who = who(&app, from, &headers);
    if !app.may_guess(who, false) {
        return Err(slow_down().into());
    }
    let (t, back) = ticket(&app, &headers, &v)?;
    let Some(login) = linked(&app, &back.issuer, &back.sub) else {
        let name = app.cfg.sso.iter().find(|p| p.id == back.provider).map(|p| p.name.clone());
        return Ok(Json(json!({ "account": false, "email": back.email, "provider": name, "signup": app.cfg.signup })));
    };
    account::step(&app, &login, text(&v, "code"), who, false).await?;
    app.sso.take(&t);
    Ok(Json(json!({ "session": app.new_web_session(&login), "login": login })))
}

/// Makes an account for the person: a login and a password, as the page's sign-up makes them.
pub(super) async fn signup(State(app): Shared, ConnectInfo(from): ConnectInfo<SocketAddr>, headers: HeaderMap, body: Bytes) -> Result<Json<Value>, Fail> {
    let v = parse(&body)?;
    if !app.cfg.signup {
        return Err(denied("SIGNUP_CLOSED", "this server takes no new accounts"));
    }
    let (t, back) = ticket(&app, &headers, &v)?;
    if linked(&app, &back.issuer, &back.sub).is_some() {
        return Err(Fail(StatusCode::CONFLICT, "LINKED", "that sign-in has an account already".into()));
    }
    let login = login_of(text(&v, "login")).ok_or_else(|| bad("a login is 3 to 64 letters, digits and @ . _ - +"))?;
    let auth = unb64(text(&v, "auth")).filter(|a| a.len() == 32).ok_or_else(|| bad("no key from the password"))?;
    let kdf = v.get("kdf").filter(|k| k.is_object()).cloned().ok_or_else(|| bad("no password costs"))?;
    if !app.may_sign_up(who(&app, from, &headers)) {
        return Err(Fail(StatusCode::TOO_MANY_REQUESTS, "SLOW_DOWN", "too many accounts made from here lately; wait ten minutes".into()));
    }
    {
        let mut store = app.store.lock().unwrap();
        if store.accounts.contains_key(&login) {
            return Err(Fail(StatusCode::CONFLICT, "TAKEN", "that login is taken".into()));
        }
        let link = SsoLink { provider: back.provider.clone(), issuer: back.issuer.clone(), sub: back.sub.clone(), email: back.email.clone(), at: now_ms() };
        store.accounts.insert(login.clone(), Account { login: login.clone(), auth_hash: sha256_hex(&auth), kdf, group: None, created: now_ms(), second: Default::default(), sso: vec![link] });
        store.save_accounts().map_err(internal)?;
    }
    app.sso.take(&t);
    Ok(Json(json!({ "session": app.new_web_session(&login), "login": login })))
}

/// The login of a session that may change how the account signs in on the page: one made with
/// the password, in the last ten minutes. A session a provider made is sent to the password:
/// whoever holds that provider's account alone would else connect a provider of their own, and
/// still come in once the account's owner has disconnected the first.
fn by_password(app: &App, headers: &HeaderMap) -> Result<String, Fail> {
    fresh_bearer(app, headers).map_err(|e| match web_bearer(app, headers, false) {
        Ok(_) if super::bearer(app, headers).is_err() => denied("PASSWORD_NEEDED", "sign in with the password to change how this account signs in"),
        _ => e,
    })
}

/// Where the page sends the browser to connect a provider to the signed-in account.
pub(super) async fn link(State(app): Shared, headers: HeaderMap, body: Bytes) -> Result<Response, Fail> {
    let login = by_password(&app, &headers)?;
    let v = parse(&body)?;
    let (p, redirect) = provider(&app, text(&v, "provider"))?;
    let (go, cookie) = going(&app, p, &redirect, Some(login)).await?;
    Ok(([("set-cookie", cookie)], Json(json!({ "go": go }))).into_response())
}

pub(super) async fn unlink(State(app): Shared, headers: HeaderMap, Path(id): Path<String>) -> Result<Json<Value>, Fail> {
    let login = by_password(&app, &headers)?;
    let mut store = app.store.lock().unwrap();
    let account = store.accounts.get_mut(&login).ok_or_else(|| missing("no such account"))?;
    account.sso.retain(|l| l.provider != id);
    store.save_accounts().map_err(internal)?;
    Ok(Json(json!({ "ok": true })))
}

#[cfg(test)]
#[path = "sso_tests.rs"]
mod tests;
