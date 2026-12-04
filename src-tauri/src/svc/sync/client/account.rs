//! What an account has beside its password (docs/sync.md §4.4, §4.7): a second step at sign-in
//! (a code from an authenticator app, or a backup code) and an email address, kept by the server
//! (crates/sync-server, api/account.rs). Changing them needs the account signed in: the password
//! typed again, and the code when the server asks, for a session held in memory a while
//! (`Member::session`), never on disk.

use serde_json::{json, Value};

use super::{b64, now_ms, password_keys, say, sign_in, Member, Reply, Signer};

/// What a sign-in carries beside the password.
#[derive(Clone, Copy, Default)]
pub(super) struct Step<'a> {
    /// The second step's code, when the server asked for one.
    pub code: Option<&'a str>,
    /// The computer of the group that signs the call: not a new computer, so the server sends no
    /// code by email (an authenticator's code it asks all the same).
    pub by: Option<&'a Signer>,
}

/// What the person is told when the server asks for a code: Settings shows the field for it on
/// these words alone (`needs_code`, sync_cmd.rs).
pub const NEED_TOTP: &str = "Type the 6-digit code your authenticator app shows for this account, or one of your backup codes.";
pub const NEED_EMAIL: &str = "A code was sent to the account's email. Type it here.";
const WRONG_CODE: &str = "That code is not right, or it was used already.";
const SIGN_IN_AGAIN: &str = "Type the account's password again.";

/// Whether an error is the server asking for the second step's code.
pub fn needs_code(e: &str) -> bool {
    e == NEED_TOTP || e == NEED_EMAIL
}

/// A refusal that is about the second step, in words for the person.
pub(super) fn step_refused(r: &Reply) -> Option<String> {
    if r.status != 401 {
        return None;
    }
    let v = r.json();
    match v.get("code").and_then(Value::as_str)? {
        "CODE_NEEDED" if v.get("how").and_then(Value::as_str) == Some("email") => Some(NEED_EMAIL.into()),
        "CODE_NEEDED" => Some(NEED_TOTP.into()),
        "WRONG_CODE" => Some(WRONG_CODE.into()),
        _ => None,
    }
}

/// The server's other refusals of these calls, in Settings' words.
fn plain(r: Reply) -> Result<Value, String> {
    let said = match r.json().get("code").and_then(Value::as_str) {
        Some("NO_SETUP") => "Set it up again: it took more than ten minutes.",
        Some("NO_CODE") => "No code is waiting. Ask for a new one.",
        Some("NO_MAIL") => "This sync server sends no email.",
        Some("MAIL") => "The sync server could not send the email. Try again later.",
        Some("ON") => "The second step is on already.",
        Some("WRONG_LOGIN") => "The password is not right.",
        _ => return r.ok().map_err(say),
    };
    Err(said.into())
}

/// How long a session is used before the password is asked again: the server takes one for a
/// change of the account for ten minutes after it was made (sync-server lib.rs `FRESH_MS`).
const SESSION_MS: u64 = 9 * 60 * 1000;
/// How much longer it still carries the code that ends a change it began (`totp_on`,
/// `email_verify`): the code is good for ten minutes from when it was asked for.
const CODE_MS: u64 = 10 * 60 * 1000;

impl Member {
    /// The account as Settings shows it: `{ login, second: { totp, backup, email, mail }, open }`,
    /// `open` when it is signed in to change them.
    pub fn account(&self) -> Result<Value, String> {
        let mut v = self.call("GET", &format!("/v1/g/{}/account", self.group), None)?;
        v["open"] = json!(self.open_session().is_some());
        Ok(v)
    }

    fn open_session(&self) -> Option<&str> {
        self.session.as_ref().filter(|(_, until)| *until > now_ms()).map(|(s, _)| s.as_str())
    }

    /// The session for the code of a change it began: `open_session`, and a while past it.
    fn code_session(&self) -> Option<&str> {
        self.session.as_ref().filter(|(_, until)| *until + CODE_MS > now_ms()).map(|(s, _)| s.as_str())
    }

    /// Signs in to the account to change its second step or email: the password, and the second
    /// step's code when the server asks for it. This computer signs the call, so the server asks
    /// no code by email.
    pub fn account_open(&mut self, password: &str, code: Option<&str>) -> Result<(), String> {
        let login = self.login.clone().ok_or("This group has no account.")?;
        let (session, _) = sign_in(&self.server, &login, password, false, Step { code, by: Some(&self.signer) })?;
        let token = session["session"].as_str().ok_or("The sync server gave no session.")?.to_string();
        self.session = Some((token, now_ms() + SESSION_MS));
        Ok(())
    }

    /// A call of the signed-in account; a session the server no longer knows is let go of.
    fn as_account(&mut self, method: &str, path: &str, body: &Value) -> Result<Value, String> {
        let token = self.open_session().ok_or(SIGN_IN_AGAIN)?.to_string();
        self.with_session(token, method, path, body)
    }

    /// `as_account` for the code that ends a change begun with the session (`code_session`).
    fn as_account_code(&mut self, path: &str, body: &Value) -> Result<Value, String> {
        let token = self.code_session().ok_or(SIGN_IN_AGAIN)?.to_string();
        self.with_session(token, "POST", path, body)
    }

    fn with_session(&mut self, token: String, method: &str, path: &str, body: &Value) -> Result<Value, String> {
        let body = (!body.is_null()).then(|| body.to_string().into_bytes());
        let r = self.server.call(method, path, body, None, &[("authorization", format!("Bearer {token}"))]).map_err(say)?;
        if r.status == 401 && r.json().get("code").and_then(Value::as_str) == Some("SIGNED_OUT") {
            self.session = None;
            return Err(SIGN_IN_AGAIN.into());
        }
        if let Some(e) = step_refused(&r) {
            return Err(e);
        }
        plain(r)
    }

    /// An authenticator to set up: `{ secret, uri }`, the secret in base32 and the `otpauth://`
    /// link. On once a code of it comes back (`totp_on`).
    pub fn totp_begin(&mut self) -> Result<Value, String> {
        self.as_account("POST", "/v1/account/totp", &json!({}))
    }

    /// Turns the second step on with a code of the authenticator being set up; the ten backup
    /// codes, shown once.
    pub fn totp_on(&mut self, code: &str) -> Result<Vec<String>, String> {
        let v = self.as_account_code("/v1/account/totp/on", &json!({ "code": code.trim() }))?;
        Ok(v.get("backup").and_then(Value::as_array).into_iter().flatten().filter_map(|c| c.as_str().map(String::from)).collect())
    }

    /// Turns the second step off: the password and a code (of the authenticator, or a backup
    /// code) in one call.
    pub fn totp_off(&mut self, password: &str, code: &str) -> Result<(), String> {
        let login = self.login.clone().ok_or("This group has no account.")?;
        let keys = password_keys(&self.server, &login, password, false)?;
        let body = json!({ "login": login, "auth": b64(&keys.auth), "code": code.trim() });
        let r = self.server.call("POST", "/v1/account/totp/off", Some(body.to_string().into_bytes()), None, &[]).map_err(say)?;
        if let Some(e) = step_refused(&r) {
            return Err(e);
        }
        plain(r).map(|_| ())
    }

    /// Sends a code to `email`; it is the account's once the code comes back (`email_verify`).
    pub fn email_set(&mut self, email: &str) -> Result<String, String> {
        let v = self.as_account("PUT", "/v1/account/email", &json!({ "email": email.trim() }))?;
        Ok(v.get("sent").and_then(Value::as_str).unwrap_or(email).to_string())
    }

    /// The code sent to the new address: the address is the account's.
    pub fn email_verify(&mut self, code: &str) -> Result<String, String> {
        let v = self.as_account_code("/v1/account/email/verify", &json!({ "code": code.trim() }))?;
        Ok(v.get("email").and_then(Value::as_str).unwrap_or("").to_string())
    }

    pub fn email_remove(&mut self) -> Result<(), String> {
        self.as_account("DELETE", "/v1/account/email", &Value::Null).map(|_| ())
    }
}

#[cfg(test)]
mod tests;
