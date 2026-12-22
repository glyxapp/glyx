//! Signing in to the account page with a provider (OpenID Connect: Google, or any other the
//! server is given), beside the password (docs/sync.md §4.8).
//!
//! What it is for: the account page, and making an account there. What it is not: a way into
//! the group's data, or a way for a computer to come in. The password stays the account's key
//! (it wraps the group's root, client.rs `password_keys`), so an account made through a provider
//! sets a password too, and a session made through one is a page's session only (lib.rs
//! `web_sessions`): it shows the account and removes a computer, and nothing a password session
//! does beside (a new password, the second step, the email, a computer joining by the login).
//!
//! The flow is the authorization code with PKCE, the server being the client: it keeps the
//! provider's secret, sends the browser there with a state and a nonce of its own, and on the way
//! back trades the code for the ID token itself, over TLS, with its secret (OpenID Connect Core
//! §3.1.3.7, 6: a token got so is taken by the TLS check of the provider, no signature check). It
//! keeps the provider's issuer and the person's `sub` for the account; no token of the provider.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

use base64::Engine as _;
use serde_json::Value;

use crate::store::now_ms;

/// One provider the server signs in with.
#[derive(Debug, Clone)]
pub struct Provider {
    /// In its addresses: `/sso/<id>`.
    pub id: String,
    /// What the button says: "Continue with <name>".
    pub name: String,
    /// Its issuer, as its ID tokens name it (`https://accounts.google.com`).
    pub issuer: String,
    pub client_id: String,
    pub secret: String,
    pub kind: Kind,
}

/// How the provider says who the person is.
#[derive(Debug, Clone)]
pub enum Kind {
    /// OpenID Connect: discovery, and an ID token from the token endpoint.
    Oidc,
    /// GitHub, which has OAuth 2 and no ID token: the token endpoint gives an access token, and
    /// its API says who the person is (`/user`) and their verified email (`/user/emails`).
    /// `web` and `api` are github.com's addresses, a test's own in a test.
    GitHub { web: String, api: String },
}

impl Provider {
    pub fn google(client_id: String, secret: String) -> Provider {
        Provider { id: "google".into(), name: "Google".into(), issuer: "https://accounts.google.com".into(), client_id, secret, kind: Kind::Oidc }
    }

    pub fn github(client_id: String, secret: String) -> Provider {
        let kind = Kind::GitHub { web: "https://github.com".into(), api: "https://api.github.com".into() };
        Provider { id: "github".into(), name: "GitHub".into(), issuer: "https://github.com".into(), client_id, secret, kind }
    }
}

/// A sign-in on its way: from the browser's going to the provider to its coming back.
pub(crate) struct Going {
    pub provider: String,
    /// The PKCE verifier and the nonce the ID token must carry.
    pub verifier: String,
    pub nonce: String,
    /// The account this connects the provider to, when that is what it is for.
    pub link: Option<String>,
    /// The browser it began in, by the cookie it was given then (api/sso.rs `COOKIE`).
    pub browser: String,
    pub at: u64,
}

/// Who came back from the provider, for the page to take up (once): sign in, or make an account.
#[derive(Clone)]
pub(crate) struct Back {
    pub provider: String,
    pub issuer: String,
    pub sub: String,
    /// The email the provider gave, verified by it: offered as the login, and shown.
    pub email: Option<String>,
    /// The browser the sign-in began in: the ticket is that browser's to take up.
    pub browser: String,
    pub at: u64,
}

/// How long the trip to the provider may take, and how long the page has to take up its ticket.
pub(crate) const GOING_MS: u64 = 10 * 60 * 1000;
pub(crate) const TICKET_MS: u64 = 10 * 60 * 1000;

#[derive(Default)]
pub(crate) struct Sso {
    /// By state.
    pub going: Mutex<HashMap<String, Going>>,
    /// By ticket.
    pub back: Mutex<HashMap<String, Back>>,
    /// Each provider's endpoints, read from its discovery document once.
    endpoints: Mutex<HashMap<String, (String, String)>>,
}

impl Sso {
    /// Keeps `going` under its state; what is older than `GOING_MS` goes, and at most 10 000 wait.
    pub fn start(&self, state: String, going: Going) -> bool {
        let now = now_ms();
        let mut all = self.going.lock().unwrap();
        all.retain(|_, g| now.saturating_sub(g.at) < GOING_MS);
        if all.len() >= 10_000 {
            return false;
        }
        all.insert(state, going);
        true
    }

    pub fn take_going(&self, state: &str) -> Option<Going> {
        self.going.lock().unwrap().remove(state).filter(|g| now_ms().saturating_sub(g.at) < GOING_MS)
    }

    pub fn ticket(&self, back: Back) -> String {
        let ticket = crate::api::random_hex(24);
        let now = now_ms();
        let mut all = self.back.lock().unwrap();
        all.retain(|_, b| now.saturating_sub(b.at) < TICKET_MS);
        all.insert(ticket.clone(), back);
        ticket
    }

    /// The ticket's person, left in place (a code may still be asked for); `take` uses it up.
    pub fn peek(&self, ticket: &str) -> Option<Back> {
        self.back.lock().unwrap().get(ticket).filter(|b| now_ms().saturating_sub(b.at) < TICKET_MS).cloned()
    }

    pub fn take(&self, ticket: &str) {
        self.back.lock().unwrap().remove(ticket);
    }

    /// The provider's authorization and token endpoints, from `<issuer>/.well-known/openid-configuration`.
    pub async fn endpoints(&self, p: &Provider) -> Result<(String, String), String> {
        if let Kind::GitHub { web, .. } = &p.kind {
            return Ok((format!("{web}/login/oauth/authorize"), format!("{web}/login/oauth/access_token")));
        }
        if let Some(e) = self.endpoints.lock().unwrap().get(&p.id) {
            return Ok(e.clone());
        }
        let url = format!("{}/.well-known/openid-configuration", p.issuer.trim_end_matches('/'));
        let doc: Value = client().get(&url).send().await.and_then(|r| r.error_for_status()).map_err(|e| format!("{url}: {e}"))?.json().await.map_err(|e| format!("{url}: {e}"))?;
        // https, or plain http on this machine for a test's provider (main.rs takes no other issuer).
        let local = p.issuer.starts_with("http://127.0.0.1:");
        let at = |k: &str| doc.get(k).and_then(Value::as_str).filter(|u| u.starts_with("https://") || (local && u.starts_with("http://127.0.0.1:"))).map(String::from).ok_or_else(|| format!("{url} names no https {k}"));
        let e = (at("authorization_endpoint")?, at("token_endpoint")?);
        if doc.get("issuer").and_then(Value::as_str) != Some(p.issuer.as_str()) {
            return Err(format!("{url} is for another issuer"));
        }
        self.endpoints.lock().unwrap().insert(p.id.clone(), e.clone());
        Ok(e)
    }
}

/// An HTTP client for the provider: rustls with ring, the system's roots (a container needs
/// `ca-certificates`), ten seconds.
pub(crate) fn client() -> reqwest::Client {
    static CRYPTO: std::sync::Once = std::sync::Once::new();
    CRYPTO.call_once(|| {
        if rustls::crypto::CryptoProvider::get_default().is_none() {
            #[allow(deprecated)]
            let _ = rustls::crypto::ring::default_provider().install_default();
        }
    });
    reqwest::Client::builder().timeout(Duration::from_secs(10)).redirect(reqwest::redirect::Policy::none()).build().expect("an HTTP client")
}

fn b64url(b: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(b)
}

/// PKCE: the verifier kept here, and the challenge sent (S256).
pub(crate) fn pkce() -> (String, String) {
    let verifier = crate::api::random_hex(32);
    let challenge = b64url(ring::digest::digest(&ring::digest::SHA256, verifier.as_bytes()).as_ref());
    (verifier, challenge)
}

/// Where the browser is sent: the provider's page, asking for who the person is and their email.
pub(crate) fn authorize_url(endpoint: &str, p: &Provider, redirect: &str, state: &str, nonce: &str, challenge: &str) -> String {
    let mut url = reqwest::Url::parse(endpoint).expect("an https address from discovery");
    url.query_pairs_mut()
        .append_pair("response_type", "code")
        .append_pair("client_id", &p.client_id)
        .append_pair("redirect_uri", redirect)
        .append_pair("scope", if matches!(p.kind, Kind::GitHub { .. }) { "read:user user:email" } else { "openid email" })
        .append_pair("state", state)
        .append_pair("nonce", nonce)
        .append_pair("code_challenge", challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("prompt", "select_account");
    url.to_string()
}

/// Trades the code for the ID token, and reads who it says the person is.
pub(crate) async fn redeem(endpoint: &str, p: &Provider, redirect: &str, code: &str, going: &Going) -> Result<(String, Option<String>), String> {
    let form = [("grant_type", "authorization_code"), ("code", code), ("redirect_uri", redirect), ("client_id", &p.client_id), ("client_secret", &p.secret), ("code_verifier", &going.verifier)];
    let res = client().post(endpoint).header("accept", "application/json").form(&form).send().await.map_err(|e| format!("token endpoint: {e}"))?;
    let status = res.status();
    let v: Value = res.json().await.map_err(|e| format!("token endpoint: {e}"))?;
    if !status.is_success() {
        return Err(format!("token endpoint answered {status}: {}", v.get("error").and_then(Value::as_str).unwrap_or("")));
    }
    if let Kind::GitHub { api, .. } = &p.kind {
        // GitHub answers an error with 200 and `error`.
        let access = v.get("access_token").and_then(Value::as_str).ok_or_else(|| format!("no access token: {}", v.get("error").and_then(Value::as_str).unwrap_or("")))?;
        return github_person(api, access).await;
    }
    let token = v.get("id_token").and_then(Value::as_str).ok_or("no ID token")?;
    claims(token, p, &going.nonce, now_ms() / 1000)
}

/// Who an access token of GitHub's is: their numeric id (a login can be renamed and taken by
/// someone else; the id cannot), and their primary email when GitHub has verified it.
async fn github_person(api: &str, access: &str) -> Result<(String, Option<String>), String> {
    let get = |path: &str| {
        client().get(format!("{api}{path}")).header("authorization", format!("Bearer {access}")).header("accept", "application/vnd.github+json").header("user-agent", "glyx-sync").send()
    };
    let user: Value = get("/user").await.and_then(|r| r.error_for_status()).map_err(|e| format!("GitHub /user: {e}"))?.json().await.map_err(|e| format!("GitHub /user: {e}"))?;
    let id = user.get("id").and_then(Value::as_u64).ok_or("GitHub names nobody")?;
    // No email (none verified, or the scope refused) is no failure: the page asks for a login.
    let emails: Value = match get("/user/emails").await.and_then(|r| r.error_for_status()) {
        Ok(r) => r.json().await.unwrap_or(Value::Null),
        Err(_) => Value::Null,
    };
    let email = emails.as_array().into_iter().flatten()
        .find(|e| e.get("primary") == Some(&Value::Bool(true)) && e.get("verified") == Some(&Value::Bool(true)))
        .and_then(|e| e.get("email").and_then(Value::as_str))
        .map(|e| e.trim().to_lowercase());
    Ok((id.to_string(), email))
}

/// The `sub` and the verified email of an ID token got from the token endpoint, once its issuer,
/// audience, time and nonce are the ones expected.
pub(crate) fn claims(token: &str, p: &Provider, nonce: &str, now_s: u64) -> Result<(String, Option<String>), String> {
    let payload = token.split('.').nth(1).ok_or("not a JWT")?;
    let c: Value = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(payload.trim_end_matches('=')).ok().and_then(|b| serde_json::from_slice(&b).ok()).ok_or("an unreadable ID token")?;
    if c.get("iss").and_then(Value::as_str) != Some(p.issuer.as_str()) {
        return Err("the ID token is another issuer's".into());
    }
    let aud_ok = match c.get("aud") {
        Some(Value::String(a)) => *a == p.client_id,
        Some(Value::Array(all)) => all.iter().any(|a| a.as_str() == Some(p.client_id.as_str())),
        _ => false,
    };
    if !aud_ok {
        return Err("the ID token is for another client".into());
    }
    if c.get("exp").and_then(Value::as_u64).is_none_or(|e| e + 60 < now_s) {
        return Err("the ID token has run out".into());
    }
    if c.get("nonce").and_then(Value::as_str) != Some(nonce) {
        return Err("the ID token is for another sign-in".into());
    }
    let sub = c.get("sub").and_then(Value::as_str).filter(|s| !s.is_empty() && s.len() <= 255).ok_or("the ID token names nobody")?;
    let verified = matches!(c.get("email_verified"), Some(Value::Bool(true))) || c.get("email_verified").and_then(Value::as_str) == Some("true");
    let email = c.get("email").and_then(Value::as_str).filter(|_| verified).map(|e| e.trim().to_lowercase());
    Ok((sub.to_string(), email))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn token(claims: Value) -> String {
        format!("{}.{}.sig", b64url(b"{\"alg\":\"RS256\"}"), b64url(claims.to_string().as_bytes()))
    }

    #[test]
    fn an_id_token_is_taken_only_for_this_client_this_sign_in_and_in_time() {
        let p = Provider::google("me.apps".into(), "s".into());
        let good = serde_json::json!({ "iss": "https://accounts.google.com", "aud": "me.apps", "exp": 2000, "nonce": "n1", "sub": "123", "email": "A@Example.com", "email_verified": true });
        assert_eq!(claims(&token(good.clone()), &p, "n1", 1900), Ok(("123".into(), Some("a@example.com".into()))));
        let with = |k: &str, v: Value| {
            let mut c = good.clone();
            c[k] = v;
            claims(&token(c), &p, "n1", 1900)
        };
        assert!(with("iss", "https://evil.example".into()).is_err());
        assert!(with("aud", "someone.else".into()).is_err());
        assert!(with("aud", serde_json::json!(["x", "me.apps"])).is_ok());
        assert!(with("exp", 1000.into()).is_err());
        assert!(with("nonce", "n2".into()).is_err());
        assert!(with("sub", "".into()).is_err());
        // An email the provider did not verify is not offered.
        assert_eq!(with("email_verified", false.into()).unwrap().1, None);
        assert!(claims("garbage", &p, "n1", 1900).is_err());
    }

    #[test]
    fn the_provider_is_sent_a_pkce_challenge_of_the_verifier_kept() {
        let (verifier, challenge) = pkce();
        assert_eq!(challenge, b64url(ring::digest::digest(&ring::digest::SHA256, verifier.as_bytes()).as_ref()));
        let p = Provider::google("id".into(), "s".into());
        let url = authorize_url("https://accounts.google.com/o/oauth2/v2/auth", &p, "https://sync.example/sso/google/back", "st", "no", &challenge);
        for part in ["response_type=code", "client_id=id", "state=st", "nonce=no", "code_challenge_method=S256", "scope=openid+email", "redirect_uri=https%3A%2F%2Fsync.example%2Fsso%2Fgoogle%2Fback"] {
            assert!(url.contains(part), "{part} in {url}");
        }
        assert!(!url.contains("secret") && !url.contains(&verifier));
    }
}
