//! The calls (docs/sync.md §9). Three kinds of caller: anyone (the server's own description, an
//! account's password costs, an invite or a recovery key looked up by its id, each counted
//! against the address that guesses); an account signed in (`Authorization: Bearer`); and a
//! device of a group, which signs every call (`x-glyx-device`, `-time`, `-nonce`, `-sig`).

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use axum::body::Bytes;
use axum::extract::{ConnectInfo, DefaultBodyLimit, Path, Query, State};
use axum::http::{HeaderMap, Method, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post, put};
use axum::{Json, Router};
use base64::Engine as _;
use serde_json::{json, Value};

use crate::store::{now_ms, safe, Account, Device, Group, Invite, Put};
use crate::{signing_input, App, CLOCK_SLACK_MS, MAX_BLOCK, SETTLE_MS};

type Shared = State<Arc<App>>;

/// A computer not seen for this long no longer holds back what the others keep for it (`ack`).
const STALE_MS: u64 = 180 * 86_400_000;

/// A refusal: the status, a code the computer acts on, and a sentence for a person.
pub struct Fail(StatusCode, &'static str, String);

impl IntoResponse for Fail {
    fn into_response(self) -> Response {
        // An order to erase carries, in place of its sentence, the proof a computer of the group
        // made of it (`gone`): the computer it is for checks that, not the server's word.
        if self.1 == "ERASE" {
            let proof: Value = serde_json::from_str(&self.2).unwrap_or(Value::Null);
            let message = "this computer was removed from the group, and asked to erase what it synced";
            return (self.0, Json(json!({ "code": self.1, "message": message, "proof": proof }))).into_response();
        }
        (self.0, Json(json!({ "code": self.1, "message": self.2 }))).into_response()
    }
}

fn bad(msg: &str) -> Fail {
    Fail(StatusCode::BAD_REQUEST, "BAD_REQUEST", msg.into())
}

fn denied(code: &'static str, msg: &str) -> Fail {
    Fail(StatusCode::FORBIDDEN, code, msg.into())
}

/// What a removed computer is told: that it was removed, and with `erase`, to erase what it
/// synced, with the proof of that order as the computer that gave it made it (none from a Glyx
/// before proofs: the removed computer then keeps its data).
fn gone(d: &crate::store::Device) -> Fail {
    if d.erase {
        Fail(StatusCode::FORBIDDEN, "ERASE", d.erase_proof.as_ref().map(Value::to_string).unwrap_or_default())
    } else {
        denied("REMOVED", "this computer was removed from the group")
    }
}

fn missing(msg: &str) -> Fail {
    Fail(StatusCode::NOT_FOUND, "NOT_FOUND", msg.into())
}

fn internal(e: std::io::Error) -> Fail {
    log::error!("cannot save: {e}");
    Fail(StatusCode::INTERNAL_SERVER_ERROR, "INTERNAL", "the server could not save".into())
}

fn unb64(s: &str) -> Option<Vec<u8>> {
    base64::engine::general_purpose::STANDARD.decode(s).ok()
}

pub fn random_hex(bytes: usize) -> String {
    use ring::rand::SecureRandom as _;
    let mut b = vec![0u8; bytes];
    // Without the system's randomness no token can be made: the call fails rather than guess.
    ring::rand::SystemRandom::new().fill(&mut b).expect("the system gives no random bytes");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn sha256_hex(b: &[u8]) -> String {
    ring::digest::digest(&ring::digest::SHA256, b).as_ref().iter().map(|x| format!("{x:02x}")).collect()
}

fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

fn parse(body: &[u8]) -> Result<Value, Fail> {
    serde_json::from_slice(body).map_err(|_| bad("the body is not JSON"))
}

/// The address a call is counted against (lib.rs `caller`).
fn who(app: &App, from: SocketAddr, headers: &HeaderMap) -> std::net::IpAddr {
    app.caller(from.ip(), headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()))
}

fn slow_down() -> Fail {
    Fail(StatusCode::TOO_MANY_REQUESTS, "SLOW_DOWN", "too many tries; wait ten minutes".into())
}

/// The latest generation of the space's key the keyring names. The server reads nothing else of
/// a keyring: the number says which invites carry every key there is.
fn latest_epoch(keyring: &Value) -> u64 {
    keyring.get("epochs").and_then(Value::as_object).into_iter().flatten().filter_map(|(n, _)| n.parse::<u64>().ok()).max().unwrap_or(0)
}

fn bearer(app: &App, headers: &HeaderMap) -> Result<String, Fail> {
    let token = headers.get("authorization").and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("Bearer ")).unwrap_or("");
    app.session(token).ok_or(Fail(StatusCode::UNAUTHORIZED, "SIGNED_OUT", "sign in again".into()))
}

/// `bearer`, for a change of the account itself (its password, second step, email, a computer
/// removed): the session was made in the last ten minutes (lib.rs `FRESH_MS`), else it signs
/// in again. The code that ends a change so begun (`totp_on`, `email_verify`) comes with any
/// session: it is the proof, and good for ten minutes itself.
pub(crate) fn fresh_bearer(app: &App, headers: &HeaderMap) -> Result<String, Fail> {
    bearer(app, headers)?;
    let token = headers.get("authorization").and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("Bearer ")).unwrap_or("");
    app.fresh_session(token).ok_or(Fail(StatusCode::UNAUTHORIZED, "SIGNED_OUT", "sign in again to change the account".into()))
}

/// `bearer` for the account page's own calls (see it, remove a computer, sign out): a password
/// session, or one made through a provider (sso.rs), which nothing else takes. `fresh`: made in
/// the last ten minutes.
fn web_bearer(app: &App, headers: &HeaderMap, fresh: bool) -> Result<String, Fail> {
    let token = headers.get("authorization").and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("Bearer ")).unwrap_or("");
    app.web_session(token, fresh).ok_or_else(|| {
        let why = if fresh && app.web_session(token, false).is_some() { "sign in again to change the account" } else { "sign in again" };
        Fail(StatusCode::UNAUTHORIZED, "SIGNED_OUT", why.into())
    })
}

/// The device that signed this call of group `g`. Its time must be near the server's and its
/// nonce new; a device that was removed is told so (`REMOVED`), and stops.
fn signed(app: &App, g: &str, method: &Method, uri: &Uri, headers: &HeaderMap, body: &[u8]) -> Result<String, Fail> {
    let h = |k: &str| headers.get(k).and_then(|v| v.to_str().ok()).unwrap_or("");
    let (id, nonce, sig) = (h("x-glyx-device").to_string(), h("x-glyx-nonce").to_string(), unb64(h("x-glyx-sig")).unwrap_or_default());
    let time: u64 = h("x-glyx-time").parse().unwrap_or(0);
    let unsigned = || Fail(StatusCode::UNAUTHORIZED, "UNSIGNED", "the call is not signed by a device of this group".into());
    let key = {
        let mut store = app.store.lock().unwrap();
        let group = store.groups.get_mut(g).ok_or_else(|| missing("no such group"))?;
        let device = group.devices.get_mut(&id).ok_or_else(unsigned)?;
        if device.removed.is_some() {
            return Err(gone(device));
        }
        unb64(&device.sign_pub).ok_or_else(unsigned)?
    };
    let now = now_ms();
    // Not from long ago, and not from ahead: a computer signs with the server's time as it last
    // read it. Nor from before the server (re)started, plus what a call may be ahead: the nonces
    // of before are forgotten, and with this a call caught then is not taken now.
    if now.saturating_sub(time) > CLOCK_SLACK_MS || time > now + SETTLE_MS || time < app.started + app.cfg.settle_ms {
        let wait = (app.started + app.cfg.settle_ms).saturating_sub(now);
        return Err(Fail(StatusCode::UNAUTHORIZED, "CLOCK", format!("the call's time is not the server's ({now}); read it and sign again in {wait} ms")));
    }
    if nonce.len() < 16 || nonce.len() > 64 {
        return Err(unsigned());
    }
    let path = uri.path_and_query().map_or(uri.path(), |p| p.as_str());
    let input = signing_input(method.as_str(), path, body, time, &nonce);
    ring::signature::UnparsedPublicKey::new(&ring::signature::ED25519, &key).verify(input.as_bytes(), &sig).map_err(|_| unsigned())?;
    // Checked last, so only a call that is the device's own uses a nonce up.
    let mut all = app.nonces.lock().unwrap();
    let used = all.entry(id.clone()).or_default();
    while used.front().is_some_and(|(t, _)| now.saturating_sub(*t) > 2 * CLOCK_SLACK_MS) {
        used.pop_front();
    }
    if used.iter().any(|(_, n)| *n == nonce) {
        return Err(Fail(StatusCode::UNAUTHORIZED, "REPLAYED", "this call was made before".into()));
    }
    used.push_back((now, nonce));
    drop(all);
    // Seen only now that the call is the device's own: anyone can name a device's id.
    if let Some(d) = app.store.lock().unwrap().groups.get_mut(g).and_then(|group| group.devices.get_mut(&id)) {
        d.seen = now;
    }
    Ok(id)
}

fn device_of(v: &Value, via: &str) -> Result<Device, Fail> {
    let d = v.get("device").ok_or_else(|| bad("no device"))?;
    let (id, name) = (text(d, "id"), text(d, "name"));
    let key = |k: &str, len: usize| unb64(text(d, k)).filter(|b| b.len() == len).map(|_| text(d, k).to_string());
    let (Some(sign_pub), Some(agree_pub)) = (key("sign_pub", 32), key("agree_pub", 32)) else { return Err(bad("the device's keys are not keys")) };
    if !safe(id) || name.is_empty() || name.chars().count() > 80 {
        return Err(bad("the device needs an id and a name of at most 80 characters"));
    }
    Ok(Device { id: id.into(), name: name.into(), sign_pub, agree_pub, joined: now_ms(), seen: now_ms(), via: via.into(), removed: None, cursor: 0, mark: None, erase: false, erase_proof: None })
}

async fn info(State(app): Shared) -> Json<Value> {
    let now = now_ms();
    // `settle`: how long until the server takes signed calls (it has just started, see `signed`).
    let settle = (app.started + app.cfg.settle_ms).saturating_sub(now);
    Json(json!({ "name": "glyx-sync", "version": env!("CARGO_PKG_VERSION"), "proto": 1, "time": now, "settle": settle, "signup": app.cfg.signup, "anonymous": app.cfg.anonymous, "maxBlock": MAX_BLOCK, "mail": app.mail.is_some(), "sso": sso::offered(&app) }))
}

// ---- Accounts ----

fn login_of(v: &str) -> Option<String> {
    let l = v.trim().to_lowercase();
    ((3..=64).contains(&l.len()) && l.bytes().all(|b| b.is_ascii_alphanumeric() || b"@._-+".contains(&b))).then_some(l)
}

async fn account_new(State(app): Shared, ConnectInfo(from): ConnectInfo<SocketAddr>, headers: HeaderMap, body: Bytes) -> Result<Json<Value>, Fail> {
    let v = parse(&body)?;
    if !app.cfg.signup {
        return Err(denied("SIGNUP_CLOSED", "this server takes no new accounts"));
    }
    // Made from Glyx or from the account page: either way a few from one address at a time.
    if !app.may_sign_up(who(&app, from, &headers)) {
        return Err(Fail(StatusCode::TOO_MANY_REQUESTS, "SLOW_DOWN", "too many accounts made from here lately; wait ten minutes".into()));
    }
    let login = login_of(text(&v, "login")).ok_or_else(|| bad("a login is 3 to 64 letters, digits and @ . _ - +"))?;
    let auth = unb64(text(&v, "auth")).filter(|a| a.len() == 32).ok_or_else(|| bad("no key from the password"))?;
    let kdf = v.get("kdf").filter(|k| k.is_object()).cloned().ok_or_else(|| bad("no password costs"))?;
    let mut store = app.store.lock().unwrap();
    if store.accounts.contains_key(&login) {
        return Err(Fail(StatusCode::CONFLICT, "TAKEN", "that login is taken".into()));
    }
    store.accounts.insert(login.clone(), Account { login: login.clone(), auth_hash: sha256_hex(&auth), kdf, group: None, created: now_ms(), second: Default::default(), sso: Vec::new() });
    store.save_accounts().map_err(internal)?;
    Ok(Json(json!({ "login": login })))
}

/// An account's password costs, asked before it signs in. A login no account has gets costs as
/// well, made up from the server's secret and the login (`Store::made_up_kdf`): the same at each
/// ask and like a real account's, so the answer does not say which logins exist. Signing in with
/// them fails as a wrong password does.
async fn account_kdf(State(app): Shared, ConnectInfo(from): ConnectInfo<SocketAddr>, headers: HeaderMap, Path(login): Path<String>) -> Result<Json<Value>, Fail> {
    let who = who(&app, from, &headers);
    if !app.may_guess(who, false) {
        return Err(slow_down());
    }
    let login = login_of(&login).unwrap_or_else(|| login.trim().to_lowercase());
    let store = app.store.lock().unwrap();
    // Both made, whichever is given: an unknown login takes no shorter a way than a known one.
    let made_up = store.made_up_kdf(&login);
    let kdf = store.accounts.get(&login).map(|a| a.kdf.clone());
    Ok(Json(json!({ "kdf": kdf.unwrap_or(made_up) })))
}

/// A refusal of a sign-in: as any other, or one that says when to ask again (`Retry-After`, and
/// `retry` in seconds), for a login tried with too many wrong passwords lately (lib.rs
/// `login_wait`); the wait is in ms. Or the password is right and a second step's code is needed
/// (`CODE_NEEDED`, with `how`: `"totp"` or `"email"`; api/account.rs).
enum Refusal {
    No(Fail),
    Wait(u64),
    Code(&'static str),
}

impl From<Fail> for Refusal {
    fn from(f: Fail) -> Self {
        Refusal::No(f)
    }
}

impl IntoResponse for Refusal {
    fn into_response(self) -> Response {
        match self {
            Refusal::No(f) => f.into_response(),
            Refusal::Wait(ms) => {
                let secs = ms.div_ceil(1000).max(1);
                let body = json!({ "code": "SLOW_DOWN", "message": format!("too many wrong passwords for this login lately; try again in {secs} s"), "retry": secs });
                (StatusCode::TOO_MANY_REQUESTS, [("retry-after", secs.to_string())], Json(body)).into_response()
            }
            Refusal::Code(how) => {
                let message = if how == "email" { "type the code sent to the account's email" } else { "type the code from the authenticator app, or a backup code" };
                (StatusCode::UNAUTHORIZED, Json(json!({ "code": "CODE_NEEDED", "how": how, "message": message }))).into_response()
            }
        }
    }
}

/// The account `login` when `auth` is the key from its password. Counted as a sign-in is: a
/// login tried too soon after its last wrong one is not checked at all, and a wrong one counts
/// against the address and the login.
fn password_ok(app: &App, who: std::net::IpAddr, login: &str, auth: &str) -> Result<Account, Refusal> {
    if !app.may_guess(who, false) {
        return Err(slow_down().into());
    }
    // Too soon after the last wrong password for this login: not checked at all, and not counted.
    let wait = app.login_wait(login, &who.to_string());
    if wait > 0 {
        return Err(Refusal::Wait(wait));
    }
    let auth = unb64(auth).unwrap_or_default();
    let hash = sha256_hex(&auth);
    let found = {
        let store = app.store.lock().unwrap();
        store.accounts.get(login).cloned().filter(|a| a.auth_hash == hash && auth.len() == 32)
    };
    found.ok_or_else(|| {
        app.may_guess(who, true);
        app.login_missed(login, &who.to_string());
        Fail(StatusCode::UNAUTHORIZED, "WRONG_LOGIN", "the login or the password is not right".into()).into()
    })
}

async fn session_new(State(app): Shared, ConnectInfo(from): ConnectInfo<SocketAddr>, method: Method, uri: Uri, headers: HeaderMap, body: Bytes) -> Result<Json<Value>, Refusal> {
    let v = parse(&body)?;
    let who = who(&app, from, &headers);
    let login = login_of(text(&v, "login")).unwrap_or_default();
    let account = password_ok(&app, who, &login, text(&v, "auth"))?;
    // A computer of the account's group may sign the call with its key: it is no new computer,
    // and is asked no code by email (a code from an authenticator it is asked all the same).
    let known = match (&account.group, headers.contains_key("x-glyx-device")) {
        (Some(g), true) => match signed(&app, g, &method, &uri, &headers, &body) {
            Ok(_) => true,
            // Its clock: it reads the server's and asks again.
            Err(f) if f.1 == "CLOCK" => return Err(f.into()),
            Err(_) => false,
        },
        _ => false,
    };
    account::step(&app, &account.login, text(&v, "code"), who, known).await?;
    let session = app.new_session(&account.login);
    let store = app.store.lock().unwrap();
    let group = account.group.as_ref().and_then(|g| store.groups.get(g));
    Ok(Json(json!({
        "session": session, "login": account.login, "group": account.group,
        "root_pub": group.map(|g| g.root_pub.clone()), "password_wrap": group.and_then(|g| g.password_wrap.clone()),
    })))
}

/// A new password: the key the login is checked by, its costs, and the root wrapped again.
async fn account_password(State(app): Shared, ConnectInfo(from): ConnectInfo<SocketAddr>, headers: HeaderMap, body: Bytes) -> Result<Json<Value>, Fail> {
    let login = fresh_bearer(&app, &headers)?;
    let v = parse(&body)?;
    let auth = unb64(text(&v, "auth")).filter(|a| a.len() == 32).ok_or_else(|| bad("no key from the password"))?;
    let kdf = v.get("kdf").filter(|k| k.is_object()).cloned().ok_or_else(|| bad("no password costs"))?;
    let who = who(&app, from, &headers);
    if !app.may_guess(who, false) {
        return Err(slow_down());
    }
    let mut store = app.store.lock().unwrap();
    let group = {
        let account = store.accounts.get_mut(&login).ok_or_else(|| missing("no such account"))?;
        // The password it has, as well as a session: one let out does not set a new one.
        let old = unb64(text(&v, "old")).unwrap_or_default();
        if old.len() != 32 || sha256_hex(&old) != account.auth_hash {
            drop(store);
            app.may_guess(who, true);
            app.login_missed(&login, &who.to_string());
            return Err(Fail(StatusCode::UNAUTHORIZED, "WRONG_LOGIN", "the password it has is not right".into()));
        }
        // The root goes wrapped by the new password, or a computer that comes in by the login
        // could no longer open it.
        if account.group.is_some() && v.get("password_wrap").and_then(Value::as_str).is_none_or(str::is_empty) {
            return Err(bad("no root wrapped by the new password"));
        }
        account.auth_hash = sha256_hex(&auth);
        account.kdf = kdf;
        account.group.clone()
    };
    if let (Some(g), Some(wrap)) = (group, v.get("password_wrap").and_then(Value::as_str)) {
        if let Some(group) = store.groups.get_mut(&g) {
            group.password_wrap = Some(wrap.to_string());
        }
        store.save_group(&g).map_err(internal)?;
    }
    store.save_accounts().map_err(internal)?;
    // Whoever was signed in with the old password signs in again.
    app.sessions.lock().unwrap().retain(|_, (l, _)| *l != login);
    Ok(Json(json!({ "ok": true })))
}

/// A forgotten password set anew, from a computer of the group by one who holds the recovery
/// key: its id says so (it is made from the key), and the root comes wrapped by the new
/// password, which only the recovery key could open. Without the key the server cannot help:
/// it holds no key of the group.
async fn group_password(State(app): Shared, Path(g): Path<String>, method: Method, uri: Uri, headers: HeaderMap, body: Bytes) -> Result<Json<Value>, Fail> {
    let by = signed(&app, &g, &method, &uri, &headers, &body)?;
    let v = parse(&body)?;
    let auth = unb64(text(&v, "auth")).filter(|a| a.len() == 32).ok_or_else(|| bad("no key from the password"))?;
    let kdf = v.get("kdf").filter(|k| k.is_object()).cloned().ok_or_else(|| bad("no password costs"))?;
    let wrap = text(&v, "password_wrap");
    if wrap.is_empty() {
        return Err(bad("no root wrapped by the password"));
    }
    let mut store = app.store.lock().unwrap();
    let group = store.groups.get_mut(&g).ok_or_else(|| missing("no such group"))?;
    if group.recovery_id != text(&v, "recovery") {
        return Err(Fail(StatusCode::FORBIDDEN, "NO_RECOVERY", "that is not this group's recovery key".into()));
    }
    let login = group.account.clone().ok_or_else(|| bad("the group has no account"))?;
    group.password_wrap = Some(wrap.to_string());
    group.note("the account's password was set anew with the recovery key", &by, "a computer of the group");
    store.save_group(&g).map_err(internal)?;
    let account = store.accounts.get_mut(&login).ok_or_else(|| missing("no such account"))?;
    account.auth_hash = sha256_hex(&auth);
    account.kdf = kdf;
    store.save_accounts().map_err(internal)?;
    app.sessions.lock().unwrap().retain(|_, (l, _)| *l != login);
    Ok(Json(json!({ "ok": true })))
}

/// The account's group as its owner sees it without a device at hand: the computers in it,
/// the invites that wait, how full it is, and what happened to it.
async fn account_get(State(app): Shared, headers: HeaderMap) -> Result<Json<Value>, Fail> {
    let login = web_bearer(&app, &headers, false)?;
    let store = app.store.lock().unwrap();
    let account = store.accounts.get(&login).ok_or_else(|| missing("no such account"))?;
    let second = account::said(&app, account);
    // The providers it signs in with on this page, and those it could be connected to.
    let sso = json!({
        "linked": account.sso.iter().map(|l| json!({ "provider": l.provider, "email": l.email, "at": l.at })).collect::<Vec<_>>(),
        "providers": sso::offered(&app),
    });
    let Some(g) = account.group.as_ref().and_then(|g| store.groups.get(g)) else {
        return Ok(Json(json!({ "login": login, "created": account.created, "group": null, "devices": [], "invites": [], "log": [], "second": second, "sso": sso })));
    };
    let now = now_ms();
    let invites: Vec<Value> = g.invites.values().filter(|i| i.expires > now).map(|i| json!({ "expires": i.expires, "by": i.by, "made": i.made })).collect();
    Ok(Json(json!({
        "second": second, "sso": sso,
        "login": login, "created": account.created, "group": g.id, "devices": g.devices.values().map(|d| Group::device_view(d, g.seq)).collect::<Vec<_>>(),
        "invites": invites, "used": g.bytes(), "kept": g.old_bytes(), "quota": app.cfg.quota, "blocks": g.blocks.len(), "rotate": g.rotate_due, "time": now,
        "log": g.log.iter().rev().take(100).collect::<Vec<_>>(),
    })))
}

/// Signs the account out everywhere it is signed in on the web. The computers that sync go on:
/// they sign their calls with their own keys, not with a session.
async fn session_end(State(app): Shared, headers: HeaderMap) -> Result<Json<Value>, Fail> {
    let login = web_bearer(&app, &headers, false)?;
    app.sessions.lock().unwrap().retain(|_, (l, _)| *l != login);
    app.web_sessions.lock().unwrap().retain(|_, (l, _)| *l != login);
    Ok(Json(json!({ "ok": true })))
}

/// The earlier writes still kept of a block, oldest first: `{ seq, at, by, size }`.
async fn versions_get(State(app): Shared, Path((g, name)): Path<(String, String)>, method: Method, uri: Uri, headers: HeaderMap) -> Result<Json<Value>, Fail> {
    signed(&app, &g, &method, &uri, &headers, b"")?;
    let store = app.store.lock().unwrap();
    let block = store.groups[&g].blocks.get(&name).ok_or_else(|| missing("no such block"))?;
    let old: Vec<Value> = block.old.iter().map(|o| json!({ "seq": o.seq, "at": o.at, "by": o.by, "size": o.size })).collect();
    Ok(Json(json!({ "versions": old, "now": { "seq": block.seq, "at": block.at, "by": block.by, "size": block.size } })))
}

/// One of them, as it was sealed.
async fn version_get(State(app): Shared, Path((g, name, seq)): Path<(String, String, u64)>, method: Method, uri: Uri, headers: HeaderMap) -> Result<Response, Fail> {
    signed(&app, &g, &method, &uri, &headers, b"")?;
    let store = app.store.lock().unwrap();
    if !safe(&name) || !store.groups[&g].blocks.get(&name).is_some_and(|b| b.old.iter().any(|o| o.seq == seq)) {
        return Err(missing("no such version"));
    }
    let body = store.read_old(&g, &name, seq).ok_or_else(|| missing("no such version"))?;
    Ok(([("x-glyx-seq", seq.to_string())], body).into_response())
}

/// Removes a computer from the account's group with no device at hand: its calls are refused
/// from now on. The others change the space's key when they next come (they are told). As a
/// change of the account itself, by a session made in the last ten minutes.
async fn account_remove_device(State(app): Shared, headers: HeaderMap, Path(device): Path<String>) -> Result<Json<Value>, Fail> {
    let login = web_bearer(&app, &headers, true)?;
    let mut store = app.store.lock().unwrap();
    let g = store.accounts.get(&login).and_then(|a| a.group.clone()).ok_or_else(|| missing("the account has no group"))?;
    remove_device(&mut store, &g, &device, "the account", "web", None)?;
    drop(store);
    app.wake(&g).notify_waiters();
    Ok(Json(json!({ "ok": true })))
}

/// `erase`: the computer is asked to erase what it synced as well (Some), with the proof of the
/// order when the computer that asks gave one.
fn remove_device(store: &mut crate::store::Store, g: &str, device: &str, by: &str, from: &str, erase: Option<Option<Value>>) -> Result<(), Fail> {
    let group = store.groups.get_mut(g).ok_or_else(|| missing("no such group"))?;
    let d = group.devices.get_mut(device).ok_or_else(|| missing("no such computer"))?;
    // Asked to erase as well, now or when it was removed before. A proof said again (the key
    // moved on meanwhile, and the removed computer may hold the newer one) takes the place of
    // the one before; an order with none leaves a proof there as it is.
    if let Some(proof) = erase {
        let first = !d.erase;
        d.erase = true;
        if proof.is_some() {
            d.erase_proof = proof;
        }
        if first {
            let name = d.name.clone();
            group.note(&format!("asked {name} to erase what it synced"), by, from);
        }
    }
    let d = group.devices.get_mut(device).ok_or_else(|| missing("no such computer"))?;
    if d.removed.is_none() {
        d.removed = Some(now_ms());
        let name = d.name.clone();
        // An invite carries the space's keys as they were when it was made: one the removed
        // computer made (or knows) would let it back in. All go; the others make new ones.
        group.invites.clear();
        group.members += 1;
        // The space's key is to move on. Removed from the web, no key was at hand for it; removed
        // by a computer, that one does it next, and may never get there (the network drops,
        // Glyx is closed). Until a keyring says the key moved (`rotated`), the first computer
        // of the group that comes is told to do it (`changes`): left undone, everything written
        // from then on would still open for the computer that went.
        group.rotate_due = true;
        group.note(&format!("removed {name}"), by, from);
    }
    store.save_group(g).map_err(internal)
}

// ---- Groups and their devices ----

/// The most a group's first keyring (one generation, wrapped to one computer and the root) and
/// a wrapped root may be. A caller sends them, and they stay in memory for as long as the server runs.
const MAX_FIRST_KEYRING: usize = 64 * 1024;
const MAX_WRAP: usize = 4 * 1024;

async fn group_new(State(app): Shared, ConnectInfo(from): ConnectInfo<SocketAddr>, headers: HeaderMap, body: Bytes) -> Result<Json<Value>, Fail> {
    let v = parse(&body)?;
    let login = match v.get("session").and_then(Value::as_str) {
        Some(token) => Some(app.session(token).ok_or(Fail(StatusCode::UNAUTHORIZED, "SIGNED_OUT", "sign in again".into()))?),
        None if app.cfg.anonymous => None,
        None => return Err(denied("ACCOUNT_NEEDED", "this server makes groups for accounts only")),
    };
    let wraps = text(&v, "recovery_wrap").len().max(v.get("password_wrap").and_then(Value::as_str).map_or(0, str::len));
    if wraps > MAX_WRAP || v.get("keyring").is_some_and(|k| serde_json::to_vec(k).map_or(true, |b| b.len() > MAX_FIRST_KEYRING)) {
        return Err(bad("the group's keys are larger than any Glyx makes them"));
    }
    // An account makes one group; with none, a few from one address at a time.
    if login.is_none() && !app.may_make_group(who(&app, from, &headers)) {
        return Err(Fail(StatusCode::TOO_MANY_REQUESTS, "SLOW_DOWN", "too many groups made from here lately; wait ten minutes".into()));
    }
    let id = text(&v, "group");
    let root_pub = unb64(text(&v, "root_pub")).filter(|k| k.len() == 32).map(|_| text(&v, "root_pub").to_string()).ok_or_else(|| bad("no root key"))?;
    if !safe(id) || id.len() < 16 || !safe(text(&v, "recovery_id")) || text(&v, "recovery_wrap").is_empty() {
        return Err(bad("the group needs an id, a recovery id and the root wrapped by the recovery key"));
    }
    let device = device_of(&v, "first")?;
    let mut store = app.store.lock().unwrap();
    if store.groups.contains_key(id) {
        return Err(Fail(StatusCode::CONFLICT, "TAKEN", "that group exists".into()));
    }
    if let Some(login) = &login {
        if store.accounts.get(login).is_some_and(|a| a.group.is_some()) {
            return Err(Fail(StatusCode::CONFLICT, "HAS_GROUP", "this account syncs already; join it instead".into()));
        }
    }
    let mut group = Group {
        id: id.to_string(), root_pub, recovery_id: text(&v, "recovery_id").into(), recovery_wrap: text(&v, "recovery_wrap").into(),
        account: login.clone(), password_wrap: v.get("password_wrap").and_then(Value::as_str).map(String::from), created: now_ms(),
        keyring: v.get("keyring").cloned().unwrap_or(Value::Null), keyring_version: 1, ..Group::default()
    };
    group.note("made the group", &device.id, "first");
    group.devices.insert(device.id.clone(), device);
    store.groups.insert(id.to_string(), group);
    store.save_group(id).map_err(internal)?;
    if let Some(login) = login {
        if let Some(a) = store.accounts.get_mut(&login) {
            a.group = Some(id.to_string());
        }
        store.save_accounts().map_err(internal)?;
    }
    Ok(Json(json!({ "group": id })))
}

/// What a recovery key opens: the group it is the root of, and the root wrapped by it.
async fn recovery_get(State(app): Shared, ConnectInfo(from): ConnectInfo<SocketAddr>, headers: HeaderMap, Path(id): Path<String>) -> Result<Json<Value>, Fail> {
    let who = who(&app, from, &headers);
    if !app.may_guess(who, false) {
        return Err(slow_down());
    }
    let store = app.store.lock().unwrap();
    match store.group_of_recovery(&id) {
        Some(g) => Ok(Json(json!({ "group": g.id, "root_pub": g.root_pub, "wrap": g.recovery_wrap }))),
        None => {
            drop(store);
            app.may_guess(who, true);
            Err(missing("no group has that recovery key"))
        }
    }
}

/// What an invite code opens: the group, and what the inviting computer sealed for the code.
async fn invite_get(State(app): Shared, ConnectInfo(from): ConnectInfo<SocketAddr>, headers: HeaderMap, Path(id): Path<String>) -> Result<Json<Value>, Fail> {
    let who = who(&app, from, &headers);
    if !app.may_guess(who, false) {
        return Err(slow_down());
    }
    let store = app.store.lock().unwrap();
    match store.group_of_invite(&id) {
        Some(g) => Ok(Json(json!({ "group": g.id, "blob": g.invites[&id].blob, "expires": g.invites[&id].expires }))),
        None => {
            drop(store);
            app.may_guess(who, true);
            Err(missing("no such invite, or it has run out"))
        }
    }
}

/// A computer comes in, by an invite (used up by it), the recovery key, or a signed-in account.
async fn device_new(State(app): Shared, ConnectInfo(from): ConnectInfo<SocketAddr>, headers: HeaderMap, Path(g): Path<String>, body: Bytes) -> Result<Json<Value>, Fail> {
    let who = who(&app, from, &headers);
    if !app.may_guess(who, false) {
        return Err(slow_down());
    }
    let v = parse(&body)?;
    let (via, proof) = (text(&v, "via"), text(&v, "proof"));
    let login = if via == "login" { Some(app.session(proof).ok_or(Fail(StatusCode::UNAUTHORIZED, "SIGNED_OUT", "sign in again".into()))?) } else { None };
    let device = device_of(&v, via)?;
    let mut store = app.store.lock().unwrap();
    let group = store.groups.get_mut(&g).ok_or_else(|| missing("no such group"))?;
    let allowed = match via {
        "invite" => group.invites.get(proof).is_some_and(|i| i.expires > now_ms()),
        "recovery" => !proof.is_empty() && group.recovery_id == proof,
        "login" => group.account.is_some() && group.account == login,
        _ => false,
    };
    if !allowed {
        drop(store);
        app.may_guess(who, true);
        return Err(denied("NOT_INVITED", "this computer was not let into the group"));
    }
    if group.devices.contains_key(&device.id) {
        return Err(Fail(StatusCode::CONFLICT, "TAKEN", "a computer of that id is in the group".into()));
    }
    if via == "invite" {
        group.invites.remove(proof);
    }
    group.note(&format!("{} joined by {via}", device.name), &device.id, &who.to_string());
    let owner = group.account.clone();
    let joined = account::Joined { name: device.name.clone(), via: via.to_string(), from: who };
    group.devices.insert(device.id.clone(), device);
    // A computer that is moving the key on meanwhile read the list of computers before this one
    // was in it: its keyring is refused as out of date, and it wraps the new key for this one too.
    group.keyring_version += 1;
    group.members += 1;
    let out = json!({ "group": g, "root_pub": group.root_pub, "keyring": group.keyring, "keyring_version": group.keyring_version });
    store.save_group(&g).map_err(internal)?;
    // The account's owner is told by email, when it has one (api/account.rs).
    let to = owner.and_then(|l| store.accounts.get(&l)).and_then(|a| a.second.email.clone());
    drop(store);
    app.wake(&g).notify_waiters();
    if let Some(to) = to {
        account::tell_joined(&app, to, joined);
    }
    Ok(Json(out))
}

async fn devices_get(State(app): Shared, Path(g): Path<String>, method: Method, uri: Uri, headers: HeaderMap) -> Result<Json<Value>, Fail> {
    signed(&app, &g, &method, &uri, &headers, b"")?;
    let store = app.store.lock().unwrap();
    let group = &store.groups[&g];
    let now = now_ms();
    let invites: Vec<Value> = group.invites.iter().filter(|(_, i)| i.expires > now).map(|(id, i)| json!({ "id": id, "expires": i.expires, "by": i.by, "made": i.made })).collect();
    Ok(Json(json!({
        "devices": group.devices.values().map(|d| Group::device_view(d, group.seq)).collect::<Vec<_>>(), "invites": invites,
        "seq": group.seq, "used": group.bytes(), "quota": app.cfg.quota, "account": group.account, "time": now, "log": group.log.iter().rev().take(50).collect::<Vec<_>>(),
        "members": group.members, "rotate": group.rotate_due, "history": app.cfg.history_days, "kept": group.old_bytes(),
    })))
}

/// A computer's name (any computer of the group may give one), or its mark (each its own only).
async fn device_patch(State(app): Shared, Path((g, d)): Path<(String, String)>, method: Method, uri: Uri, headers: HeaderMap, body: Bytes) -> Result<Json<Value>, Fail> {
    let by = signed(&app, &g, &method, &uri, &headers, &body)?;
    let v = parse(&body)?;
    let name = v.get("name").and_then(Value::as_str).map(|n| n.trim().to_string());
    let mark = v.get("mark").and_then(Value::as_str).map(str::to_string);
    if name.as_ref().is_some_and(|n| n.is_empty() || n.chars().count() > 80) || (name.is_none() && mark.is_none()) {
        return Err(bad("a name of 1 to 80 characters"));
    }
    if mark.as_ref().is_some_and(|m| !safe(m)) || (mark.is_some() && by != d) {
        return Err(bad("a computer gives its own mark only, of letters and digits"));
    }
    let mut store = app.store.lock().unwrap();
    let group = store.groups.get_mut(&g).ok_or_else(|| missing("no such group"))?;
    let device = group.devices.get_mut(&d).ok_or_else(|| missing("no such computer"))?;
    if let Some(name) = name {
        device.name = name;
    }
    if mark.is_some() {
        device.mark = mark;
    }
    group.members += 1;
    store.save_group(&g).map_err(internal)?;
    drop(store);
    app.wake(&g).notify_waiters();
    Ok(Json(json!({ "ok": true })))
}

/// `?erase=1` on a removal: the computer is asked to erase what it synced (in the address, which
/// is signed). `&proof=`: what the removed computer checks that order by, JSON in URL-safe
/// base64, which the server keeps and gives it with `ERASE`.
#[derive(serde::Deserialize)]
struct EraseToo {
    erase: Option<String>,
    proof: Option<String>,
}

/// The most a proof of an order to erase may be, as JSON.
const MAX_ERASE_PROOF: usize = 8 * 1024;

async fn device_delete(State(app): Shared, Path((g, d)): Path<(String, String)>, Query(q): Query<EraseToo>, method: Method, uri: Uri, headers: HeaderMap) -> Result<Json<Value>, Fail> {
    let by = signed(&app, &g, &method, &uri, &headers, b"")?;
    let read = |p: &str| {
        let json = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(p).ok().filter(|b| b.len() <= MAX_ERASE_PROOF);
        json.and_then(|b| serde_json::from_slice::<Value>(&b).ok()).filter(Value::is_object).ok_or_else(|| bad("the proof of the order to erase is not one"))
    };
    let proof = q.proof.as_deref().map(read).transpose()?;
    let erase = (q.erase.as_deref() == Some("1")).then_some(proof);
    remove_device(&mut app.store.lock().unwrap(), &g, &d, &by, "a computer of the group", erase)?;
    app.wake(&g).notify_waiters();
    Ok(Json(json!({ "ok": true })))
}

/// The group joins an account: one of its computers says so, with the account signed in.
async fn group_account(State(app): Shared, Path(g): Path<String>, method: Method, uri: Uri, headers: HeaderMap, body: Bytes) -> Result<Json<Value>, Fail> {
    let by = signed(&app, &g, &method, &uri, &headers, &body)?;
    let v = parse(&body)?;
    let login = app.session(text(&v, "session")).ok_or(Fail(StatusCode::UNAUTHORIZED, "SIGNED_OUT", "sign in again".into()))?;
    let wrap = text(&v, "password_wrap");
    if wrap.is_empty() {
        return Err(bad("no root wrapped by the password"));
    }
    let mut store = app.store.lock().unwrap();
    if store.accounts.get(&login).is_some_and(|a| a.group.as_ref().is_some_and(|x| *x != g)) || store.groups[&g].account.as_ref().is_some_and(|a| *a != login) {
        return Err(Fail(StatusCode::CONFLICT, "HAS_GROUP", "the account, or the group, is taken already".into()));
    }
    let group = store.groups.get_mut(&g).ok_or_else(|| missing("no such group"))?;
    group.account = Some(login.clone());
    group.password_wrap = Some(wrap.to_string());
    group.note(&format!("joined the account {login}"), &by, "a computer of the group");
    store.save_group(&g).map_err(internal)?;
    if let Some(a) = store.accounts.get_mut(&login) {
        a.group = Some(g.clone());
    }
    store.save_accounts().map_err(internal)?;
    Ok(Json(json!({ "ok": true })))
}

// ---- The keyring and the invites ----

async fn keyring_get(State(app): Shared, Path(g): Path<String>, method: Method, uri: Uri, headers: HeaderMap) -> Result<Json<Value>, Fail> {
    signed(&app, &g, &method, &uri, &headers, b"")?;
    let store = app.store.lock().unwrap();
    let group = &store.groups[&g];
    Ok(Json(json!({ "keyring": group.keyring, "version": group.keyring_version, "root_pub": group.root_pub })))
}

async fn keyring_put(State(app): Shared, Path(g): Path<String>, method: Method, uri: Uri, headers: HeaderMap, body: Bytes) -> Result<Json<Value>, Fail> {
    let by = signed(&app, &g, &method, &uri, &headers, &body)?;
    let v = parse(&body)?;
    let mut store = app.store.lock().unwrap();
    let group = store.groups.get_mut(&g).ok_or_else(|| missing("no such group"))?;
    if v.get("version").and_then(Value::as_u64) != Some(group.keyring_version) {
        return Err(Fail(StatusCode::CONFLICT, "CHANGED", format!("the keyring is at version {}", group.keyring_version)));
    }
    group.keyring = v.get("keyring").cloned().unwrap_or(Value::Null);
    group.keyring_version += 1;
    let version = group.keyring_version;
    // An invite carries the keys there were when it was made: one made before the key moved on
    // would let a computer in that cannot read what is written now.
    let latest = latest_epoch(&group.keyring);
    group.invites.retain(|_, i| i.epoch >= latest);
    // The key moved on: what a removal from the web left to do is done.
    if v.get("rotated").and_then(Value::as_bool) == Some(true) {
        group.rotate_due = false;
    }
    group.note("changed the keys", &by, "a computer of the group");
    store.save_group(&g).map_err(internal)?;
    drop(store);
    app.wake(&g).notify_waiters();
    Ok(Json(json!({ "version": version })))
}

async fn invite_put(State(app): Shared, Path((g, id)): Path<(String, String)>, method: Method, uri: Uri, headers: HeaderMap, body: Bytes) -> Result<Json<Value>, Fail> {
    let by = signed(&app, &g, &method, &uri, &headers, &body)?;
    let v = parse(&body)?;
    let expires = v.get("expires").and_then(Value::as_u64).unwrap_or(0);
    let now = now_ms();
    // At most 31 days: an invite is a way in that waits.
    if !safe(&id) || text(&v, "blob").is_empty() || expires <= now || expires > now + 31 * 86_400_000 {
        return Err(bad("an invite needs an id, what it opens, and an end within 31 days"));
    }
    let mut store = app.store.lock().unwrap();
    let group = store.groups.get_mut(&g).ok_or_else(|| missing("no such group"))?;
    group.invites.retain(|_, i| i.expires > now);
    if group.invites.len() >= 20 {
        return Err(Fail(StatusCode::CONFLICT, "TOO_MANY", "twenty invites wait already; cancel one".into()));
    }
    // The latest generation of the key it carries: the inviting computer may not have the
    // newest yet (another one moved the key on a moment ago). It reads the keyring and asks again.
    let epoch = v.get("epoch").and_then(Value::as_u64).unwrap_or(0);
    if epoch < latest_epoch(&group.keyring) {
        return Err(Fail(StatusCode::CONFLICT, "CHANGED", "the group's key moved on; read the keyring and make the invite again".into()));
    }
    group.invites.insert(id, Invite { blob: text(&v, "blob").into(), expires, by: by.clone(), made: now, epoch });
    group.note("made an invite", &by, "a computer of the group");
    store.save_group(&g).map_err(internal)?;
    Ok(Json(json!({ "ok": true })))
}

async fn invite_delete(State(app): Shared, Path((g, id)): Path<(String, String)>, method: Method, uri: Uri, headers: HeaderMap) -> Result<Json<Value>, Fail> {
    signed(&app, &g, &method, &uri, &headers, b"")?;
    let mut store = app.store.lock().unwrap();
    store.groups.get_mut(&g).ok_or_else(|| missing("no such group"))?.invites.remove(&id);
    store.save_group(&g).map_err(internal)?;
    Ok(Json(json!({ "ok": true })))
}

// ---- Blocks ----

#[derive(serde::Deserialize)]
struct Since {
    #[serde(default)]
    since: u64,
    /// Seconds to wait for a change when there is none yet (30 at most).
    #[serde(default)]
    wait: u64,
    /// The count of the group's members the computer last saw: another one ends the wait too.
    m: Option<u64>,
}

async fn changes(State(app): Shared, Path(g): Path<String>, Query(q): Query<Since>, method: Method, uri: Uri, headers: HeaderMap) -> Result<Json<Value>, Fail> {
    let device = signed(&app, &g, &method, &uri, &headers, b"")?;
    let wake = app.wake(&g);
    let mut waited = q.wait == 0;
    loop {
        // Asked for before the look, so a write between the look and the wait still wakes it.
        let woken = wake.notified();
        tokio::pin!(woken);
        woken.as_mut().enable();
        let found = {
            let mut store = app.store.lock().unwrap();
            let group = store.groups.get_mut(&g).ok_or_else(|| missing("no such group"))?;
            if let Some(d) = group.devices.get_mut(&device) {
                if d.removed.is_some() {
                    return Err(gone(d));
                }
                d.cursor = d.cursor.max(q.since.min(group.seq));
            }
            let mut list: Vec<(&String, &crate::store::Block)> = group.blocks.iter().filter(|(_, b)| b.seq > q.since).collect();
            list.sort_by_key(|(_, b)| b.seq);
            let changes: Vec<Value> = list.into_iter().map(|(name, b)| json!({ "name": name, "seq": b.seq, "by": b.by, "size": b.size })).collect();
            json!({ "changes": changes, "next": group.seq, "keyring": group.keyring_version, "members": group.members, "rotate": group.rotate_due, "time": now_ms() })
        };
        // Also at once when who is in the group changed since the computer last looked (`m`).
        if waited || found["changes"].as_array().is_some_and(|c| !c.is_empty()) || q.m.is_some_and(|m| found["members"].as_u64() != Some(m)) {
            return Ok(Json(found));
        }
        let _ = tokio::time::timeout(Duration::from_secs(q.wait.min(30)), woken).await;
        waited = true;
    }
}

/// What a computer holds: how far it has read, and a digest of some blocks at the write it has
/// them at. Two computers at the same write of a block with different digests do not hold the
/// same: both are told (this one in the answer, the other at its next), and fetch it again. The
/// digests are keyed with a key the server does not have: it compares, and learns nothing.
async fn ack(State(app): Shared, Path(g): Path<String>, method: Method, uri: Uri, headers: HeaderMap, body: Bytes) -> Result<Json<Value>, Fail> {
    let device = signed(&app, &g, &method, &uri, &headers, &body)?;
    let v = parse(&body)?;
    // How far every computer still in use has read: what each of them was sent up to there, the
    // others may stop keeping for it (the notes of deleted items, docs/sync.md §7.6). One not
    // seen for `STALE_MS` no longer holds the others back.
    let floor = {
        let mut store = app.store.lock().unwrap();
        let Some(group) = store.groups.get_mut(&g) else { return Err(missing("no such group")) };
        if let Some(d) = group.devices.get_mut(&device) {
            d.cursor = d.cursor.max(v.get("cursor").and_then(Value::as_u64).unwrap_or(0));
        }
        let fresh = now_ms().saturating_sub(STALE_MS);
        group.devices.values().filter(|d| d.removed.is_none() && d.seen >= fresh).map(|d| d.cursor).min().unwrap_or(0)
    };
    let mut all = app.checks.lock().unwrap();
    let checks = all.entry(g).or_default();
    let mut mine: Vec<String> = checks.differ.remove(&device).unwrap_or_default();
    for s in v.get("sums").and_then(Value::as_array).into_iter().flatten().take(2000) {
        let (Some(name), Some(seq), Some(digest)) = (s.get(0).and_then(Value::as_str), s.get(1).and_then(Value::as_u64), s.get(2).and_then(Value::as_str)) else { continue };
        if !safe(name) || digest.len() > 64 {
            continue;
        }
        let entry = checks.sums.entry(name.to_string()).or_insert_with(|| (seq, Default::default()));
        if entry.0 < seq {
            *entry = (seq, Default::default());
        }
        if entry.0 > seq {
            continue;
        }
        let others: Vec<String> = entry.1.iter().filter(|(d, sum)| **d != device && sum.as_str() != digest).map(|(d, _)| d.clone()).collect();
        entry.1.insert(device.clone(), digest.to_string());
        if !others.is_empty() {
            mine.push(name.to_string());
            for d in others {
                checks.differ.entry(d).or_default().push(name.to_string());
            }
        }
    }
    mine.sort();
    mine.dedup();
    Ok(Json(json!({ "differ": mine, "floor": floor })))
}

async fn block_get(State(app): Shared, Path((g, name)): Path<(String, String)>, method: Method, uri: Uri, headers: HeaderMap) -> Result<Response, Fail> {
    signed(&app, &g, &method, &uri, &headers, b"")?;
    let store = app.store.lock().unwrap();
    let seq = store.groups[&g].blocks.get(&name).map(|b| b.seq).ok_or_else(|| missing("no such block"))?;
    let body = store.read_block(&g, &name).ok_or_else(|| missing("no such block"))?;
    Ok(([("x-glyx-seq", seq.to_string())], body).into_response())
}

#[derive(serde::Deserialize)]
struct Expect {
    expect: Option<String>,
}

async fn block_put(State(app): Shared, Path((g, name)): Path<(String, String)>, Query(q): Query<Expect>, method: Method, uri: Uri, headers: HeaderMap, body: Bytes) -> Result<Json<Value>, Fail> {
    let device = signed(&app, &g, &method, &uri, &headers, &body)?;
    if !safe(&name) || body.is_empty() {
        return Err(bad("a block needs a name of letters and digits, and a body"));
    }
    // What the computer saw last: a number, or "none" for a block that is new to it. In the
    // address, so that it is signed with the call: whoever carries the call cannot change it.
    let expect = match q.expect.as_deref() {
        Some("none") => None,
        Some(n) => Some(n.parse::<u64>().map_err(|_| bad("expect is a number or none"))?),
        None => return Err(bad("?expect= says what the computer saw last")),
    };
    let mut store = app.store.lock().unwrap();
    let group = &store.groups[&g];
    let grown = group.bytes() + body.len() as u64 - group.blocks.get(&name).map_or(0, |b| b.size);
    if grown > app.cfg.quota {
        return Err(Fail(StatusCode::PAYLOAD_TOO_LARGE, "QUOTA", format!("the group is full ({} MB)", app.cfg.quota >> 20)));
    }
    match store.put_block(&g, &name, &body, expect, &device, app.history()).map_err(internal)? {
        Ok(seq) => {
            drop(store);
            app.wake(&g).notify_waiters();
            Ok(Json(json!({ "seq": seq })))
        }
        Err(now) => Err(Fail(StatusCode::CONFLICT, "CONFLICT", now.to_string())),
    }
}

/// Deletes a block, when its last write is still `?expect=` (in the address, so it is signed):
/// its file and earlier writes go, the group's number moves on, and `changes` no longer lists it.
async fn block_delete(State(app): Shared, Path((g, name)): Path<(String, String)>, Query(q): Query<Expect>, method: Method, uri: Uri, headers: HeaderMap, body: Bytes) -> Result<Json<Value>, Fail> {
    signed(&app, &g, &method, &uri, &headers, &body)?;
    let expect = match q.expect.as_deref() {
        Some(n) => n.parse::<u64>().map_err(|_| bad("expect is the block's number"))?,
        None => return Err(bad("?expect= says the block's number the computer saw last")),
    };
    let mut store = app.store.lock().unwrap();
    match store.delete_block(&g, &name, expect).map_err(internal)? {
        Ok(seq) => {
            drop(store);
            app.wake(&g).notify_waiters();
            Ok(Json(json!({ "seq": seq })))
        }
        Err(Some(now)) => Err(Fail(StatusCode::CONFLICT, "CONFLICT", now.to_string())),
        Err(None) => Err(missing("no such block")),
    }
}

/// The most a batch may write together, its bodies counted as they are once decoded.
const MAX_BATCH: usize = MAX_BLOCK;
/// The most writes in a batch.
const MAX_WRITES: usize = 64;
/// The most a batch's call may take: its bodies in base64 (a third more), and room for the rest.
const MAX_BATCH_CALL: usize = MAX_BATCH / 3 * 4 + 1024 * 1024;

#[derive(serde::Deserialize)]
struct Batch {
    writes: Vec<BatchWrite>,
}

#[derive(serde::Deserialize)]
struct BatchWrite {
    name: String,
    /// The body, in standard base64.
    body: String,
    /// What the computer saw last of the block: its number, or null for one new to it.
    #[serde(default)]
    expect: Option<u64>,
}

/// A batch refused: as any call is, or because some of its writes did not see their block's
/// last write (each block's number now, 0 when there is none).
enum BatchRefusal {
    No(Fail),
    Moved(std::collections::BTreeMap<String, u64>),
}

impl From<Fail> for BatchRefusal {
    fn from(f: Fail) -> Self {
        BatchRefusal::No(f)
    }
}

impl IntoResponse for BatchRefusal {
    fn into_response(self) -> Response {
        match self {
            BatchRefusal::No(f) => f.into_response(),
            BatchRefusal::Moved(moved) => {
                let message = format!("{} of the blocks moved on; nothing was written", moved.len());
                (StatusCode::CONFLICT, Json(json!({ "code": "CONFLICT", "message": message, "conflicts": moved }))).into_response()
            }
        }
    }
}

/// Writes several blocks all together or none of them (`Store::put_blocks`): a value whose keys
/// go together is never seen half written, here or after a crash.
async fn batch(State(app): Shared, Path(g): Path<String>, method: Method, uri: Uri, headers: HeaderMap, body: Bytes) -> Result<Json<Value>, BatchRefusal> {
    let device = signed(&app, &g, &method, &uri, &headers, &body)?;
    let b: Batch = serde_json::from_slice(&body).map_err(|_| bad("the body is { writes: [{ name, body, expect }] }"))?;
    if b.writes.is_empty() || b.writes.len() > MAX_WRITES {
        return Err(bad(&format!("a batch is 1 to {MAX_WRITES} writes")).into());
    }
    let mut names = std::collections::HashSet::new();
    let mut bodies = Vec::with_capacity(b.writes.len());
    for w in &b.writes {
        if !safe(&w.name) || !names.insert(w.name.as_str()) {
            return Err(bad("each write needs a name of letters and digits of its own").into());
        }
        bodies.push(unb64(&w.body).filter(|b| !b.is_empty()).ok_or_else(|| bad("each write needs a body, in base64"))?);
    }
    let total: usize = bodies.iter().map(Vec::len).sum();
    if total > MAX_BATCH {
        return Err(Fail(StatusCode::PAYLOAD_TOO_LARGE, "TOO_LARGE", format!("a batch writes {} MB at most", MAX_BATCH >> 20)).into());
    }
    let writes: Vec<Put> = b.writes.iter().zip(&bodies).map(|(w, body)| Put { name: &w.name, body, expect: w.expect }).collect();
    let mut store = app.store.lock().unwrap();
    let group = &store.groups[&g];
    let grown = writes.iter().fold(group.bytes(), |sum, w| sum + w.body.len() as u64 - group.blocks.get(w.name).map_or(0, |b| b.size));
    if grown > app.cfg.quota {
        return Err(Fail(StatusCode::PAYLOAD_TOO_LARGE, "QUOTA", format!("the group is full ({} MB)", app.cfg.quota >> 20)).into());
    }
    match store.put_blocks(&g, &writes, &device, app.history()).map_err(internal)? {
        Ok(seqs) => {
            drop(store);
            app.wake(&g).notify_waiters();
            Ok(Json(json!({ "seqs": seqs })))
        }
        Err(moved) => Err(BatchRefusal::Moved(moved)),
    }
}

// ---- The account page ----

/// The page an account's owner manages its computers on, with no computer at hand (web/, built
/// into the program): the files by their address, each with its type.
const PAGE: [(&str, &str, &str); 7] = [
    ("/", "text/html; charset=utf-8", include_str!("../web/index.html")),
    ("/console.css", "text/css; charset=utf-8", include_str!("../web/console.css")),
    ("/console.js", "text/javascript; charset=utf-8", include_str!("../web/console.js")),
    ("/kdf.js", "text/javascript; charset=utf-8", include_str!("../web/kdf.js")),
    ("/argon2id.js", "text/javascript; charset=utf-8", include_str!("../web/argon2id.js")),
    ("/favicon.svg", "image/svg+xml", include_str!("../web/favicon.svg")),
    ("/theme.js", "text/javascript; charset=utf-8", include_str!("../web/theme.js")),
];

/// The page takes a password: it loads nothing from elsewhere, runs no script but its own
/// files, sends nothing anywhere but here, and is shown in no other site's frame.
const PAGE_RULES: &str = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

async fn page(State(app): Shared, uri: Uri) -> Response {
    let Some((_, kind, body)) = PAGE.iter().find(|(path, _, _)| app.cfg.web && *path == uri.path()) else {
        return missing("nothing here").into_response();
    };
    let headers = [
        ("content-type", *kind), ("content-security-policy", PAGE_RULES), ("x-content-type-options", "nosniff"),
        ("referrer-policy", "no-referrer"), ("cache-control", "no-cache"),
    ];
    (headers, *body).into_response()
}

pub(crate) fn router(app: Arc<App>) -> Router {
    Router::new()
        .route("/", get(page))
        .route("/console.css", get(page))
        .route("/console.js", get(page))
        .route("/kdf.js", get(page))
        .route("/argon2id.js", get(page))
        .route("/favicon.svg", get(page))
        .route("/theme.js", get(page))
        .route("/v1/info", get(info))
        .route("/sso/{provider}", get(sso::go))
        .route("/sso/{provider}/back", get(sso::back))
        .route("/v1/sso/session", post(sso::session))
        .route("/v1/sso/signup", post(sso::signup))
        .route("/v1/account/sso", post(sso::link))
        .route("/v1/account/sso/{provider}", delete(sso::unlink))
        .route("/v1/accounts", post(account_new))
        .route("/v1/accounts/{login}/kdf", get(account_kdf))
        .route("/v1/sessions", post(session_new).delete(session_end))
        .route("/v1/account", get(account_get))
        .route("/v1/account/password", put(account_password))
        .route("/v1/g/{g}/account/password", put(group_password))
        .route("/v1/account/devices/{device}", delete(account_remove_device))
        .route("/v1/account/totp", post(account::totp_new))
        .route("/v1/account/totp/on", post(account::totp_on))
        .route("/v1/account/totp/off", post(account::totp_off))
        .route("/v1/account/email", put(account::email_put).delete(account::email_delete))
        .route("/v1/account/email/verify", post(account::email_verify))
        .route("/v1/groups", post(group_new))
        .route("/v1/recovery/{id}", get(recovery_get))
        .route("/v1/invites/{id}", get(invite_get))
        .route("/v1/g/{g}/devices", get(devices_get).post(device_new))
        .route("/v1/g/{g}/devices/{d}", delete(device_delete).patch(device_patch))
        .route("/v1/g/{g}/account", put(group_account).get(account::of_group))
        .route("/v1/g/{g}/keyring", get(keyring_get).put(keyring_put))
        .route("/v1/g/{g}/invites/{id}", put(invite_put).delete(invite_delete))
        .route("/v1/g/{g}/changes", get(changes))
        .route("/v1/g/{g}/ack", put(ack))
        // `get` answers HEAD as well, with the headers and no body: whether a block is there,
        // and at which write (`x-glyx-seq`).
        .route("/v1/g/{g}/o/{name}", get(block_get).put(block_put).delete(block_delete))
        .route("/v1/g/{g}/batch", post(batch).layer(DefaultBodyLimit::max(MAX_BATCH_CALL)))
        .route("/v1/g/{g}/o/{name}/versions", get(versions_get))
        .route("/v1/g/{g}/o/{name}/versions/{seq}", get(version_get))
        .layer(DefaultBodyLimit::max(MAX_BLOCK + 1024))
        .with_state(app)
}

mod account;
mod sso;

#[cfg(test)]
mod tests;
