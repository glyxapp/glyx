//! What Settings › Sync asks of the account beside its password (docs/sync.md §4.7; client/
//! account.rs): its second step at sign-in and its email. Only a group on a server has an
//! account; a folder's group answers why not (who.rs `server`).

use serde_json::Value;

use super::Service;

impl Service {
    /// The account: `{ login, second: { totp, backup, email, mail }, open }`.
    pub fn account(&self) -> Result<Value, String> {
        self.with_member(|m, _| m.server()?.account())
    }

    /// Signs in to the account to change what follows: the password, and the code when asked.
    pub fn account_open(&self, password: &str, code: Option<&str>) -> Result<(), String> {
        self.with_member(|m, _| m.server()?.account_open(password, code))
    }

    /// An authenticator to set up: `{ secret, uri }`.
    pub fn totp_begin(&self) -> Result<Value, String> {
        self.with_member(|m, _| m.server()?.totp_begin())
    }

    /// On, with a code of it: the backup codes, to show once.
    pub fn totp_on(&self, code: &str) -> Result<Vec<String>, String> {
        self.with_member(|m, _| m.server()?.totp_on(code))
    }

    pub fn totp_off(&self, password: &str, code: &str) -> Result<(), String> {
        self.with_member(|m, _| m.server()?.totp_off(password, code))
    }

    /// Sends a code to `email`; returns the address it went to.
    pub fn email_set(&self, email: &str) -> Result<String, String> {
        self.with_member(|m, _| m.server()?.email_set(email))
    }

    pub fn email_verify(&self, code: &str) -> Result<String, String> {
        self.with_member(|m, _| m.server()?.email_verify(code))
    }

    pub fn email_remove(&self) -> Result<(), String> {
        self.with_member(|m, _| m.server()?.email_remove())
    }
}
