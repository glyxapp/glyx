//! The account page's sign-in with a provider, against a running server and a small provider of
//! the test's own (OpenID Connect: discovery, a token endpoint that checks the code, the PKCE
//! verifier and the secret): an account made through it, signed in to again, connected to an
//! account made with a password; and what a session made through a provider cannot do.

use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};

use axum::body::Bytes;
use axum::extract::State;
use axum::routing::{get, post};
use axum::{Json, Router};
use base64::Engine as _;
use serde_json::{json, Value};

use crate::sso::Provider;
use crate::{serve, Config, Running};

/// What the provider was sent to its authorization page, and who signs in there.
#[derive(Default)]
struct Seen {
    nonce: String,
    challenge: String,
    sub: String,
    email: String,
}

type Provided = Arc<Mutex<Seen>>;

fn b64url(b: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(b)
}

/// The provider: its discovery, and a token endpoint that gives an ID token for the code "good"
/// when the verifier is the challenge's and the secret is right.
async fn provider(seen: Provided) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let issuer = base.clone();
    let discovery = json!({ "issuer": issuer, "authorization_endpoint": format!("{base}/authorize"), "token_endpoint": format!("{base}/token") });
    let token = move |State(seen): State<Provided>, body: Bytes| {
        let issuer = issuer.clone();
        async move {
            let form: HashMap<String, String> = reqwest::Url::parse(&format!("x:?{}", String::from_utf8_lossy(&body))).unwrap().query_pairs().into_owned().collect();
            let seen = seen.lock().unwrap();
            let verified = b64url(ring::digest::digest(&ring::digest::SHA256, form["code_verifier"].as_bytes()).as_ref()) == seen.challenge;
            if form["code"] != "good" || form["client_secret"] != "s3cret" || !verified {
                return (axum::http::StatusCode::BAD_REQUEST, Json(json!({ "error": "invalid_grant" })));
            }
            let claims = json!({ "iss": issuer, "aud": "client-1", "exp": crate::store::now_ms() / 1000 + 300, "nonce": seen.nonce, "sub": seen.sub, "email": seen.email, "email_verified": true });
            let id_token = format!("{}.{}.sig", b64url(b"{}"), b64url(claims.to_string().as_bytes()));
            (axum::http::StatusCode::OK, Json(json!({ "id_token": id_token, "access_token": "x" })))
        }
    };
    // GitHub's: an access token for the code, then who it is and their emails.
    let gh_token = |State(seen): State<Provided>, body: Bytes| async move {
        let form: HashMap<String, String> = reqwest::Url::parse(&format!("x:?{}", String::from_utf8_lossy(&body))).unwrap().query_pairs().into_owned().collect();
        let seen = seen.lock().unwrap();
        let verified = b64url(ring::digest::digest(&ring::digest::SHA256, form["code_verifier"].as_bytes()).as_ref()) == seen.challenge;
        // As GitHub does: 200 with `error` for a bad code.
        Json(if form["code"] == "good" && form["client_secret"] == "s3cret" && verified { json!({ "access_token": "gho_x" }) } else { json!({ "error": "bad_verification_code" }) })
    };
    let gh_user = |State(seen): State<Provided>, headers: axum::http::HeaderMap| async move {
        let seen = seen.lock().unwrap();
        let ok = headers.get("authorization").is_some_and(|v| v == "Bearer gho_x") && headers.contains_key("user-agent");
        Json(if ok { json!({ "id": seen.sub.parse::<u64>().unwrap(), "login": "octo" }) } else { json!({}) })
    };
    let gh_emails = |State(seen): State<Provided>| async move {
        let seen = seen.lock().unwrap();
        Json(json!([{ "email": "old@example.com", "primary": false, "verified": true }, { "email": seen.email, "primary": true, "verified": true }]))
    };
    let app = Router::new()
        .route("/.well-known/openid-configuration", get(move || async move { Json(discovery) }))
        .route("/token", post(token))
        .route("/login/oauth/access_token", post(gh_token))
        .route("/user", get(gh_user))
        .route("/user/emails", get(gh_emails))
        .with_state(seen);
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    base
}

struct Host {
    runtime: tokio::runtime::Runtime,
    running: Option<Running>,
    addr: SocketAddr,
    seen: Provided,
    dir: std::path::PathBuf,
    /// The test provider's address.
    base: String,
    /// The browser's cookie: what the server last set, sent with every call after (`call`).
    cookie: Mutex<Option<String>>,
}

impl Drop for Host {
    fn drop(&mut self) {
        if let Some(r) = self.running.take() {
            r.stop();
        }
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

/// An answer: its status, its `location` and its body.
type Answer = (u16, String, Value);

impl Host {
    fn start(tag: &str) -> Host {
        Host::start_as(tag, false)
    }

    /// `github`: the provider is GitHub's kind, at the test's provider.
    fn start_as(tag: &str, github: bool) -> Host {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        let seen = Provided::default();
        let issuer = runtime.block_on(provider(seen.clone()));
        let base = issuer.clone();
        let dir = std::env::temp_dir().join(format!("glyx-sync-sso-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let mut cfg = Config::new("127.0.0.1:0".parse().unwrap(), dir.clone());
        cfg.settle_ms = 0;
        cfg.url = Some("http://sync.test".into());
        cfg.sso = vec![if github {
            let kind = crate::sso::Kind::GitHub { web: issuer.clone(), api: issuer };
            Provider { id: "oidc".into(), name: "GitHub".into(), issuer: "https://github.com".into(), client_id: "client-1".into(), secret: "s3cret".into(), kind }
        } else {
            Provider { id: "oidc".into(), name: "Work".into(), issuer, client_id: "client-1".into(), secret: "s3cret".into(), kind: crate::sso::Kind::Oidc }
        }];
        let running = runtime.block_on(serve(cfg)).unwrap();
        Host { addr: running.addr, runtime, running: Some(running), seen, dir, base, cookie: Mutex::default() }
    }

    fn call(&self, method: &str, path: &str, session: Option<&str>, body: Option<Value>) -> Answer {
        let url = format!("http://{}{path}", self.addr);
        self.runtime.block_on(async move {
            let client = crate::sso::client();
            let mut req = client.request(reqwest::Method::from_bytes(method.as_bytes()).unwrap(), url);
            if let Some(s) = session {
                req = req.header("authorization", format!("Bearer {s}"));
            }
            if let Some(b) = body {
                req = req.header("content-type", "application/json").body(b.to_string());
            }
            if let Some(c) = self.cookie.lock().unwrap().clone() {
                req = req.header("cookie", c);
            }
            let res = req.send().await.unwrap();
            if let Some(set) = res.headers().get("set-cookie").and_then(|v| v.to_str().ok()) {
                *self.cookie.lock().unwrap() = set.split(';').next().map(str::to_string);
            }
            let status = res.status().as_u16();
            let location = res.headers().get("location").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
            (status, location, res.json().await.unwrap_or(Value::Null))
        })
    }

    fn provider_base(&self) -> &str {
        &self.base
    }

    /// A trip to the provider and back as `sub`: where the server sends the browser at the end.
    fn sign_in_there(&self, sub: &str, email: &str, start: &str) -> String {
        let (status, to, _) = self.call("GET", start, None, None);
        assert_eq!(status, 303, "{start}");
        let sent: HashMap<String, String> = reqwest::Url::parse(&to).unwrap().query_pairs().into_owned().collect();
        assert_eq!((sent["client_id"].as_str(), sent["redirect_uri"].as_str()), ("client-1", "http://sync.test/sso/oidc/back"));
        *self.seen.lock().unwrap() = Seen { nonce: sent["nonce"].clone(), challenge: sent["code_challenge"].clone(), sub: sub.into(), email: email.into() };
        let (status, back, _) = self.call("GET", &format!("/sso/oidc/back?state={}&code=good", sent["state"]), None, None);
        assert_eq!(status, 303);
        // The same state again: used up.
        assert_eq!(self.call("GET", &format!("/sso/oidc/back?state={}&code=good", sent["state"]), None, None).1, "/#sso-error=expired");
        back
    }
}

fn ticket(back: &str) -> String {
    back.strip_prefix("/#sso=").unwrap_or_else(|| panic!("no ticket in {back}")).to_string()
}

fn kdf() -> Value {
    json!({ "alg": "argon2id", "salt": b64url(&[4u8; 16]), "m": 65536, "t": 3, "p": 1 })
}

fn auth(n: u8) -> String {
    base64::engine::general_purpose::STANDARD.encode([n; 32])
}

#[test]
fn an_account_made_through_a_provider_has_a_password_and_its_session_is_the_pages_only() {
    let host = Host::start("made");
    let (_, _, info) = host.call("GET", "/v1/info", None, None);
    assert_eq!(info["sso"], json!([{ "id": "oidc", "name": "Work" }]));

    // Nobody is connected to that person yet: the page is told to make an account, with the email offered.
    let t = ticket(&host.sign_in_there("p-1", "Pat@Example.com", "/sso/oidc"));
    let (_, _, said) = host.call("POST", "/v1/sso/session", None, Some(json!({ "ticket": t })));
    assert_eq!((said["account"].clone(), said["email"].clone(), said["signup"].clone()), (json!(false), json!("pat@example.com"), json!(true)));
    let (status, _, made) = host.call("POST", "/v1/sso/signup", None, Some(json!({ "ticket": t, "login": "pat@example.com", "auth": auth(5), "kdf": kdf() })));
    assert_eq!(status, 200, "{made}");
    let web = made["session"].as_str().unwrap().to_string();
    // The ticket is used up.
    assert_eq!(host.call("POST", "/v1/sso/signup", None, Some(json!({ "ticket": t, "login": "other", "auth": auth(5), "kdf": kdf() }))).2["code"], "SSO_EXPIRED");

    // The page's session shows the account and the provider it signs in with…
    let (status, _, account) = host.call("GET", "/v1/account", Some(&web), None);
    assert_eq!(status, 200);
    assert_eq!(account["sso"]["linked"][0]["email"], "pat@example.com");
    // …and is no session anywhere a password's is asked for: no group made with it, no new
    // password, no second step, no computer let in by the login.
    let root = b64url(&[1u8; 32]);
    let group = json!({ "group": "00112233445566778899aabbccddeeff", "root_pub": root, "session": web, "device": { "id": "d1", "name": "X", "sign_pub": root, "agree_pub": root }, "keyring": {} });
    assert_eq!(host.call("POST", "/v1/groups", None, Some(group)).2["code"], "SIGNED_OUT");
    assert_eq!(host.call("PUT", "/v1/account/password", Some(&web), Some(json!({ "auth": auth(6), "kdf": kdf(), "old": auth(5) }))).2["code"], "SIGNED_OUT");
    assert_eq!(host.call("POST", "/v1/account/totp", Some(&web), Some(json!({}))).2["code"], "SIGNED_OUT");
    // The password signs in, as for any account.
    let (status, _, by_password) = host.call("POST", "/v1/sessions", None, Some(json!({ "login": "pat@example.com", "auth": auth(5) })));
    assert_eq!((status, by_password["group"].clone()), (200, Value::Null));

    // The same person again: signed in to that account.
    let t = ticket(&host.sign_in_there("p-1", "pat@example.com", "/sso/oidc"));
    let (_, _, again) = host.call("POST", "/v1/sso/session", None, Some(json!({ "ticket": t })));
    assert_eq!(again["login"], "pat@example.com");
    // Signing out ends the page's sessions too.
    let fresh = again["session"].as_str().unwrap().to_string();
    assert_eq!(host.call("DELETE", "/v1/sessions", Some(&fresh), None).0, 200);
    assert_eq!(host.call("GET", "/v1/account", Some(&web), None).2["code"], "SIGNED_OUT");
}

#[test]
fn a_provider_is_connected_to_an_account_made_with_a_password_and_to_one_account_only() {
    let host = Host::start("link");
    assert_eq!(host.call("POST", "/v1/accounts", None, Some(json!({ "login": "sam", "auth": auth(7), "kdf": kdf() }))).0, 200);
    let session = host.call("POST", "/v1/sessions", None, Some(json!({ "login": "sam", "auth": auth(7) }))).2["session"].as_str().unwrap().to_string();
    // Asked from the page: where to send the browser; back from there, connected.
    let (status, _, go) = host.call("POST", "/v1/account/sso", Some(&session), Some(json!({ "provider": "oidc" })));
    assert_eq!(status, 200);
    let start = go["go"].as_str().unwrap();
    let sent: HashMap<String, String> = reqwest::Url::parse(start).unwrap().query_pairs().into_owned().collect();
    *host.seen.lock().unwrap() = Seen { nonce: sent["nonce"].clone(), challenge: sent["code_challenge"].clone(), sub: "s-1".into(), email: "sam@example.com".into() };
    assert_eq!(host.call("GET", &format!("/sso/oidc/back?state={}&code=good", sent["state"]), None, None).1, "/#sso-linked=oidc");
    let t = ticket(&host.sign_in_there("s-1", "sam@example.com", "/sso/oidc"));
    assert_eq!(host.call("POST", "/v1/sso/session", None, Some(json!({ "ticket": t }))).2["login"], "sam");
    // A wrong code, or one with no PKCE verifier of its own, comes back with nothing.
    let (_, to, _) = host.call("GET", "/sso/oidc", None, None);
    let sent: HashMap<String, String> = reqwest::Url::parse(&to).unwrap().query_pairs().into_owned().collect();
    assert_eq!(host.call("GET", &format!("/sso/oidc/back?state={}&code=bad", sent["state"]), None, None).1, "/#sso-error=provider");
    // Someone else's account cannot take the same person.
    assert_eq!(host.call("POST", "/v1/accounts", None, Some(json!({ "login": "kim", "auth": auth(8), "kdf": kdf() }))).0, 200);
    let kim = host.call("POST", "/v1/sessions", None, Some(json!({ "login": "kim", "auth": auth(8) }))).2["session"].as_str().unwrap().to_string();
    let go = host.call("POST", "/v1/account/sso", Some(&kim), Some(json!({ "provider": "oidc" }))).2;
    let sent: HashMap<String, String> = reqwest::Url::parse(go["go"].as_str().unwrap()).unwrap().query_pairs().into_owned().collect();
    *host.seen.lock().unwrap() = Seen { nonce: sent["nonce"].clone(), challenge: sent["code_challenge"].clone(), sub: "s-1".into(), email: "sam@example.com".into() };
    assert_eq!(host.call("GET", &format!("/sso/oidc/back?state={}&code=good", sent["state"]), None, None).1, "/#sso-error=taken");
    // The page signed in by the provider sees the account, and changes nothing of how it signs
    // in: that takes the password.
    let by_provider = host.call("POST", "/v1/sso/session", None, Some(json!({ "ticket": ticket(&host.sign_in_there("s-1", "sam@example.com", "/sso/oidc")) }))).2;
    let by_provider = by_provider["session"].as_str().unwrap().to_string();
    assert_eq!(host.call("GET", "/v1/account", Some(&by_provider), None).0, 200);
    assert_eq!(host.call("DELETE", "/v1/account/sso/oidc", Some(&by_provider), None).2["code"], "PASSWORD_NEEDED");
    assert_eq!(host.call("POST", "/v1/account/sso", Some(&by_provider), Some(json!({ "provider": "oidc" }))).2["code"], "PASSWORD_NEEDED");
    assert_eq!(host.call("DELETE", "/v1/account/sso/oidc", Some("no such session"), None).2["code"], "SIGNED_OUT");
    // Disconnected: that person is nobody's again.
    assert_eq!(host.call("DELETE", "/v1/account/sso/oidc", Some(&session), None).0, 200);
    let t = ticket(&host.sign_in_there("s-1", "sam@example.com", "/sso/oidc"));
    assert_eq!(host.call("POST", "/v1/sso/session", None, Some(json!({ "ticket": t }))).2["account"], json!(false));
}

#[test]
fn github_signs_in_by_its_numeric_id_and_offers_its_primary_verified_email() {
    let host = Host::start_as("github", true);
    let t = ticket(&host.sign_in_there("583231", "Octo@Example.com", "/sso/oidc"));
    let (_, _, said) = host.call("POST", "/v1/sso/session", None, Some(json!({ "ticket": t })));
    assert_eq!((said["account"].clone(), said["email"].clone(), said["provider"].clone()), (json!(false), json!("octo@example.com"), json!("GitHub")));
    let made = host.call("POST", "/v1/sso/signup", None, Some(json!({ "ticket": t, "login": "octo", "auth": auth(5), "kdf": kdf() }))).2;
    assert_eq!(made["login"], "octo");
    // The same GitHub person again, whatever their email now: the same account.
    let t = ticket(&host.sign_in_there("583231", "new@example.com", "/sso/oidc"));
    assert_eq!(host.call("POST", "/v1/sso/session", None, Some(json!({ "ticket": t }))).2["login"], "octo");
    // A bad code: GitHub's 200 with an error, taken as no sign-in.
    let (_, to, _) = host.call("GET", "/sso/oidc", None, None);
    let sent: HashMap<String, String> = reqwest::Url::parse(&to).unwrap().query_pairs().into_owned().collect();
    assert_eq!(sent["scope"], "read:user user:email");
    assert!(to.starts_with(&format!("{}/login/oauth/authorize?", host.provider_base())));
    assert_eq!(host.call("GET", &format!("/sso/oidc/back?state={}&code=bad", sent["state"]), None, None).1, "/#sso-error=provider");
}

#[test]
fn a_sign_in_is_the_browsers_it_began_in() {
    let host = Host::start("browser");
    // The cookie the server gives as the browser leaves for the provider: its own to read only.
    let url = format!("http://{}/sso/oidc", host.addr);
    let set = host.runtime.block_on(async { crate::sso::client().get(url).send().await.unwrap().headers().get("set-cookie").unwrap().to_str().unwrap().to_string() });
    assert!(set.starts_with("glyx_sso=") && set.contains("HttpOnly") && set.contains("SameSite=Lax") && set.contains("Max-Age=600"), "{set}");
    // Someone signs in at the provider as themself, and passes the ticket's link on.
    let t = ticket(&host.sign_in_there("mallory", "mallory@example.com", "/sso/oidc"));
    let mine = host.cookie.lock().unwrap().take();
    // Another browser (no cookie, or one of its own sign-in): the ticket is as one run out.
    let body = json!({ "ticket": t, "login": "victim", "auth": auth(5), "kdf": kdf() });
    assert_eq!(host.call("POST", "/v1/sso/session", None, Some(json!({ "ticket": t }))).2["code"], "SSO_EXPIRED");
    assert_eq!(host.call("POST", "/v1/sso/signup", None, Some(body.clone())).2["code"], "SSO_EXPIRED");
    *host.cookie.lock().unwrap() = Some("glyx_sso=0123456789abcdef0123456789abcdef".into());
    assert_eq!(host.call("POST", "/v1/sso/signup", None, Some(body)).2["code"], "SSO_EXPIRED");
    // The browser it began in still takes it up.
    *host.cookie.lock().unwrap() = mine;
    assert_eq!(host.call("POST", "/v1/sso/session", None, Some(json!({ "ticket": t }))).2["account"], json!(false));
    // The way back from the provider, in another browser than the one that left for it: nothing.
    let (_, to, _) = host.call("GET", "/sso/oidc", None, None);
    let sent: HashMap<String, String> = reqwest::Url::parse(&to).unwrap().query_pairs().into_owned().collect();
    *host.seen.lock().unwrap() = Seen { nonce: sent["nonce"].clone(), challenge: sent["code_challenge"].clone(), sub: "mallory".into(), email: "mallory@example.com".into() };
    *host.cookie.lock().unwrap() = None;
    assert_eq!(host.call("GET", &format!("/sso/oidc/back?state={}&code=good", sent["state"]), None, None).1, "/#sso-error=expired");
}
