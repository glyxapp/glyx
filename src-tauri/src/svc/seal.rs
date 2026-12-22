//! Sealing what must not be read off the disk, out of a synced folder or out of a backup
//! (docs/data-safety.md §4). Two keys, one way of sealing (svc/lock/vault.rs: encrypt-then-MAC
//! with HMAC-SHA256, the vault's own):
//!
//! - **This computer's data key**: 32 random bytes kept in Windows Credential Manager
//!   (`Glyx/@host/@seal/data`), made the first time something is sealed. It seals the states a
//!   plugin declares `"sealed": true` in their files (storage/pack.rs) and in the data backups and
//!   bundles (backup.rs), so what reaches OneDrive or a backup disk is ciphertext. Whoever signs
//!   in to Windows as the user can read it, as they can read Credential Manager: it keeps the
//!   data from other people's eyes on other disks, not from a program running as the user.
//! - **A passphrase**: PBKDF2-HMAC-SHA256 of it seals one file the user carries: the data key
//!   itself (a recovery key, for another computer or a Windows installed again), or what a
//!   plugin exports (the Authenticator's accounts). The file is JSON, `{ format: "glyx-sealed",
//!   v, kdf, rounds, salt, blob }`.

use base64::Engine as _;
use serde_json::{json, Value};

use crate::svc::lock::vault::{self, Key};

pub const FORMAT: &str = "glyx-sealed";
/// The shortest passphrase taken: what it seals leaves the computer, and is guessed offline.
pub const MIN_PASS: usize = 8;
const KDF: &str = "pbkdf2-sha256";
/// Where the data key is kept (svc/secret.rs `record_set`): `Glyx/@host/@seal/data`. No plugin's
/// id starts with `@`, so it is no plugin's record.
#[cfg(not(test))]
const HOLDER: &str = "@host";
#[cfg(not(test))]
const GROUP: &str = "seal";
#[cfg(not(test))]
const RECORD: &str = "data";

/// What a sealed file cannot be opened for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refused {
    /// Not a sealed file of Glyx, or one a later Glyx wrote.
    NotSealed(String),
    /// The passphrase is not the one it was sealed with, or the file was changed since.
    WrongPass,
}

impl Refused {
    pub fn text(&self) -> String {
        match self {
            Refused::NotSealed(why) => why.clone(),
            Refused::WrongPass => "That is not the passphrase this file was sealed with, or the file was changed since.".into(),
        }
    }
}

fn b64(b: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(b)
}

/// `plain` sealed with a passphrase, as the JSON a file of it holds. `what` says what it is
/// (`recovery-key`, `otp-accounts`), so a file of one kind is not opened as another.
pub fn seal_pass(pass: &str, what: &str, plain: &[u8]) -> Result<Value, String> {
    if pass.chars().count() < MIN_PASS {
        return Err(format!("The passphrase needs at least {MIN_PASS} characters."));
    }
    let salt = vault::random::<16>()?;
    let key = Key::from_pin(pass, &salt, vault::PIN_ROUNDS);
    Ok(json!({ "format": FORMAT, "v": 1, "what": what, "kdf": KDF, "rounds": vault::PIN_ROUNDS, "salt": b64(&salt), "blob": key.seal(plain)? }))
}

/// What a file sealed with a passphrase holds.
pub fn open_pass(pass: &str, what: &str, sealed: &Value) -> Result<Vec<u8>, Refused> {
    let text = |k: &str| sealed.get(k).and_then(Value::as_str);
    if text("format") != Some(FORMAT) {
        return Err(Refused::NotSealed("This is not a file sealed by Glyx.".into()));
    }
    if sealed.get("v").and_then(Value::as_u64) != Some(1) || text("kdf") != Some(KDF) {
        return Err(Refused::NotSealed("This file was sealed by a newer Glyx. Update Glyx to open it.".into()));
    }
    if text("what") != Some(what) {
        return Err(Refused::NotSealed("This sealed file holds something else.".into()));
    }
    // The rounds are the file's own, within reason: one made to take an hour is refused.
    let rounds = sealed.get("rounds").and_then(Value::as_u64).filter(|r| (100_000..=10_000_000).contains(r));
    let salt = text("salt").and_then(|s| base64::engine::general_purpose::STANDARD.decode(s).ok());
    let (Some(rounds), Some(salt), Some(blob)) = (rounds, salt, text("blob")) else {
        return Err(Refused::NotSealed("This sealed file is damaged.".into()));
    };
    Key::from_pin(pass, &salt, rounds as u32).open(blob).ok_or(Refused::WrongPass)
}

/// Whether `v` is a file sealed with a passphrase.
#[cfg(test)]
pub fn is_sealed(v: &Value) -> bool {
    v.get("format").and_then(Value::as_str) == Some(FORMAT)
}

// ---- This computer's data key ----

#[cfg(not(test))]
static KEY: std::sync::Mutex<Option<Key>> = std::sync::Mutex::new(None);

#[cfg(not(test))]
fn stored() -> Option<Key> {
    crate::svc::secret::records(HOLDER, GROUP).into_iter().find(|(id, _)| id == RECORD).and_then(|(_, text)| Key::from_text(&text))
}

/// This computer's data key; with `create`, made and kept when there is none yet. Err says why
/// there is none: nothing was ever sealed here, or what is sealed came from another computer
/// and its recovery key was not brought in yet (`recover`).
#[cfg(not(test))]
pub fn data_key(create: bool) -> Result<Key, String> {
    let mut kept = KEY.lock().unwrap();
    if let Some(k) = kept.as_ref() {
        return Ok(k.clone());
    }
    let key = match stored() {
        Some(k) => k,
        None if create => {
            let k = Key::new_random()?;
            crate::svc::secret::record_set(HOLDER, GROUP, RECORD, &k.to_text()).map_err(|e| format!("cannot keep this computer's data key in Credential Manager: {e}"))?;
            k
        }
        None => return Err(NO_KEY.into()),
    };
    *kept = Some(key.clone());
    Ok(key)
}

// A test's data key: one fixed key on every thread, which a test takes away (`None`) to stand
// for a computer that has none, or swaps for another computer's.
#[cfg(test)]
thread_local! {
    pub static TEST_KEY: std::cell::RefCell<Option<Key>> = std::cell::RefCell::new(Some(Key::from_text(&b64(&[7u8; 32])).unwrap()));
}

#[cfg(test)]
pub fn data_key(_create: bool) -> Result<Key, String> {
    TEST_KEY.with(|k| k.borrow().clone()).ok_or_else(|| NO_KEY.to_string())
}

pub const NO_KEY: &str = "it is sealed, and this computer has no key for it. Bring the recovery key of the computer that sealed it (Settings › Data & backups › Data health)";

/// Whether this computer has a data key (something was sealed here, or a recovery key came in).
pub fn has_data_key() -> bool {
    data_key(false).is_ok()
}

/// This computer's data key sealed with a passphrase: the recovery key, a file to keep off this
/// computer. With it and the passphrase, another computer (or this one after Windows is installed
/// again) opens what this one sealed.
pub fn recovery(pass: &str) -> Result<Value, String> {
    let key = data_key(true)?;
    seal_pass(pass, "recovery-key", key.to_text().as_bytes())
}

/// Where the keys of recovery keys brought in are kept beside this computer's own: a JSON list.
#[cfg(not(test))]
const ALSO: &str = "also";
/// How many of them are kept (a record holds a few kilobytes).
const ALSO_MAX: usize = 8;

/// The keys that open and never seal: those of recovery keys brought to a computer that has a
/// data key of its own (`recover`). Read each time one is wanted, which is only for what this
/// computer's own key does not open.
#[cfg(not(test))]
fn also() -> Vec<Key> {
    let text = crate::svc::secret::records(HOLDER, GROUP).into_iter().find(|(id, _)| id == ALSO).map(|(_, t)| t);
    let list: Vec<String> = text.and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    list.iter().filter_map(|t| Key::from_text(t)).collect()
}

#[cfg(not(test))]
fn keep_also(keys: &[Key]) -> Result<(), String> {
    let list: Vec<String> = keys.iter().map(Key::to_text).collect();
    crate::svc::secret::record_set(HOLDER, GROUP, ALSO, &json!(list).to_string()).map_err(|e| format!("cannot keep the key in Credential Manager: {e}"))
}

// A test's keys of recovery keys brought in, one list per thread.
#[cfg(test)]
thread_local! {
    pub static TEST_ALSO: std::cell::RefCell<Vec<Key>> = const { std::cell::RefCell::new(Vec::new()) };
}

#[cfg(test)]
fn also() -> Vec<Key> {
    TEST_ALSO.with(|a| a.borrow().clone())
}

#[cfg(test)]
fn keep_also(keys: &[Key]) -> Result<(), String> {
    TEST_ALSO.with(|a| *a.borrow_mut() = keys.to_vec());
    Ok(())
}

/// What `blob` seals, opened with this computer's data key, or with the key of a recovery key
/// brought in (`recover`); None when none of them opens it. Err when this computer has no key.
pub fn open_any(blob: &str) -> Result<Option<Vec<u8>>, String> {
    let key = data_key(false)?;
    Ok(key.open(blob).or_else(|| also().iter().find_map(|k| k.open(blob))))
}

/// Takes the data key of a recovery key: as this computer's own when it has none, else as a key
/// that opens what the other computer sealed, beside its own, which goes on sealing. It was
/// refused while this computer had a key of its own, and a computer can come by one before the
/// recovery key is brought: a plugin writing another key of its sealed state, or Save… clicked
/// where Use one… was meant, each made a new key, and the files waiting for the old one then
/// stayed locked for good.
pub fn recover(pass: &str, sealed: &Value) -> Result<(), String> {
    let text = open_pass(pass, "recovery-key", sealed).map_err(|e| e.text())?;
    let key = std::str::from_utf8(&text).ok().and_then(Key::from_text).ok_or("This recovery key is damaged.")?;
    match data_key(false) {
        Ok(mine) if mine == key => Ok(()),
        Ok(_) => {
            let mut keys = also();
            if keys.contains(&key) {
                return Ok(());
            }
            // The newest stay, should there ever be more than fit.
            keys.push(key);
            let from = keys.len().saturating_sub(ALSO_MAX);
            keep_also(&keys[from..])
        }
        Err(_) => own(key),
    }
}

/// Makes `key` this computer's data key, which has none.
#[cfg(not(test))]
fn own(key: Key) -> Result<(), String> {
    crate::svc::secret::record_set(HOLDER, GROUP, RECORD, &key.to_text()).map_err(|e| format!("cannot keep the key in Credential Manager: {e}"))?;
    *KEY.lock().unwrap() = Some(key);
    Ok(())
}

#[cfg(test)]
fn own(key: Key) -> Result<(), String> {
    TEST_KEY.with(|k| *k.borrow_mut() = Some(key));
    Ok(())
}

// ---- Values sealed with the data key, in a backup or a bundle ----

/// The field of a backup's or a bundle's entry that holds it sealed (`seal_entry`).
pub const SEALED_FIELD: &str = "sealed";

/// A backup's entry with what it holds (`value`, `at`) sealed with the data key: its name, key
/// and scope stay readable, so a restore can say what it is, and nothing of its content does.
pub fn seal_entry(entry: &mut Value) -> Result<(), String> {
    let Some(o) = entry.as_object_mut() else { return Ok(()) };
    let held = json!({ "value": o.get("value").cloned().unwrap_or(Value::Null), "at": o.get("at").cloned().unwrap_or(Value::Null) });
    let blob = data_key(true)?.seal(&serde_json::to_vec(&held).map_err(|e| e.to_string())?)?;
    o.shift_remove("value");
    o.shift_remove("at");
    o.insert(SEALED_FIELD.into(), json!(blob));
    Ok(())
}

/// The entry `seal_entry` sealed, opened: `value` and `at` back in place. An entry that is not
/// sealed comes back as it is. Err when this computer cannot open it.
pub fn open_entry(entry: &Value) -> Result<Value, String> {
    let Some(blob) = entry.get(SEALED_FIELD).and_then(Value::as_str) else { return Ok(entry.clone()) };
    let plain = open_any(blob)?.ok_or("it was sealed with another computer's key")?;
    let held: Value = serde_json::from_slice(&plain).map_err(|_| "what it sealed is damaged".to_string())?;
    let mut out = entry.clone();
    let o = out.as_object_mut().ok_or("it is not an entry")?;
    o.shift_remove(SEALED_FIELD);
    o.insert("value".into(), held["value"].clone());
    if held["at"].is_object() {
        o.insert("at".into(), held["at"].clone());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_passphrase_opens_what_it_sealed_and_nothing_else() {
        let sealed = seal_pass("correct horse", "otp-accounts", b"[1,2,3]").unwrap();
        assert!(is_sealed(&sealed) && !sealed.to_string().contains("[1,2,3]"));
        assert_eq!(open_pass("correct horse", "otp-accounts", &sealed).unwrap(), b"[1,2,3]");
        assert_eq!(open_pass("correct horsf", "otp-accounts", &sealed), Err(Refused::WrongPass));
        // Changed on its way: refused like a wrong passphrase, never opened to something else.
        let mut bent = sealed.clone();
        let blob = bent["blob"].as_str().unwrap().to_string();
        let flip = if blob.as_bytes()[20] == b'A' { "B" } else { "A" };
        bent["blob"] = json!(format!("{}{flip}{}", &blob[..20], &blob[21..]));
        assert_eq!(open_pass("correct horse", "otp-accounts", &bent), Err(Refused::WrongPass));
        // One kind of file is not another, a short passphrase seals nothing, and rounds made to
        // cost nothing or an hour are refused before any work.
        assert!(matches!(open_pass("correct horse", "recovery-key", &sealed), Err(Refused::NotSealed(_))));
        assert!(seal_pass("short", "x", b"").is_err());
        for rounds in [1u64, 4_000_000_000] {
            let mut odd = sealed.clone();
            odd["rounds"] = json!(rounds);
            assert!(matches!(open_pass("correct horse", "otp-accounts", &odd), Err(Refused::NotSealed(_))));
        }
        assert!(matches!(open_pass("x", "x", &json!({ "pages": [] })), Err(Refused::NotSealed(_))));
    }

    #[test]
    fn a_recovery_key_carries_the_data_key_to_another_computer() {
        let file = recovery("a long passphrase").unwrap();
        let mine = data_key(false).unwrap();
        let mut entry = json!({ "name": "codes", "key": "codes", "value": { "a": 1 }, "at": { "a": 5 } });
        seal_entry(&mut entry).unwrap();
        assert!(entry.get("value").is_none() && !entry.to_string().contains("\"a\""), "{entry}");
        // A computer with no key cannot open it, and says what to bring.
        TEST_KEY.with(|k| *k.borrow_mut() = None);
        assert!(open_entry(&entry).unwrap_err().contains("recovery key"));
        assert!(recover("not the passphrase", &file).is_err() && !has_data_key());
        recover("a long passphrase", &file).unwrap();
        assert!(data_key(false).unwrap() == mine);
        let back = open_entry(&entry).unwrap();
        assert_eq!((&back["value"], &back["at"], back.get(SEALED_FIELD)), (&json!({ "a": 1 }), &json!({ "a": 5 }), None));
        // A computer with a key of its own (made before the recovery key was brought) keeps it,
        // and what it seals goes on being sealed with it; the other computer's key opens what
        // that one sealed, which stayed locked for good while the recovery key was refused.
        let own = Key::from_text(&b64(&[9u8; 32])).unwrap();
        TEST_KEY.with(|k| *k.borrow_mut() = Some(own.clone()));
        assert!(open_entry(&entry).unwrap_err().contains("another computer"));
        recover("a long passphrase", &file).unwrap();
        assert!(data_key(false).unwrap() == own);
        assert_eq!(open_entry(&entry).unwrap()["value"], json!({ "a": 1 }));
        let mut here = json!({ "name": "codes", "key": "codes", "value": { "b": 2 } });
        seal_entry(&mut here).unwrap();
        assert!(own.open(here[SEALED_FIELD].as_str().unwrap()).is_some(), "sealed with this computer's own key");
        assert_eq!(open_entry(&here).unwrap()["value"], json!({ "b": 2 }));
        // Brought again: kept once.
        recover("a long passphrase", &file).unwrap();
        assert_eq!(TEST_ALSO.with(|a| a.borrow().len()), 1);
        TEST_ALSO.with(|a| a.borrow_mut().clear());
    }
}
