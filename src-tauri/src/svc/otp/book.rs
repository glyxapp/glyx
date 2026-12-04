//! The accounts, in Credential Manager and in memory, and what a page is given of them. The locks
//! are svc/lock's, apart: with the app's lock on, every account's key is kept sealed with the vault
//! key; an account under a lock of its own is sealed always. A sealed key is opened only to make
//! a code, with the app's key while it is open or the account's own pass, and not kept after.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use serde_json::{json, Value};

use super::{clip, draft_of, totp, Account, Draft, MAX_ACCOUNTS};
use crate::svc::lock::hello::Presence;
use crate::svc::lock::vault::Key;
use crate::svc::lock::{Change, Kept, Locks};

/// The records' group under the plugin in Credential Manager: `Glyx/<plugin>/@otp/<id>`.
const GROUP: &str = "otp";

/// Where accounts are kept: Credential Manager, or a map in tests.
pub trait Store {
    fn list(&self, plugin: &str) -> Vec<(String, String)>;
    fn put(&self, plugin: &str, id: &str, value: &str) -> Result<(), String>;
    fn remove(&self, plugin: &str, id: &str) -> Result<(), String>;
}

pub struct CredStore;

impl Store for CredStore {
    fn list(&self, plugin: &str) -> Vec<(String, String)> {
        crate::svc::secret::records(plugin, GROUP)
    }
    fn put(&self, plugin: &str, id: &str, value: &str) -> Result<(), String> {
        crate::svc::secret::record_set(plugin, GROUP, id, value)
    }
    fn remove(&self, plugin: &str, id: &str) -> Result<(), String> {
        crate::svc::secret::record_delete(plugin, GROUP, id)
    }
}

/// What the book asks of the locks (svc/lock `Locks`, or a stand-in in tests).
pub trait Gate {
    fn app_on(&self, plugin: &str) -> bool;
    fn app_key(&self, plugin: &str, now: u64) -> Option<Key>;
    fn locked_item(&self, plugin: &str, item: &str) -> bool;
    fn pass_key(&self, plugin: &str, item: &str, now: u64) -> Option<Key>;
}

impl<K: Kept, P: Presence> Gate for Locks<K, P> {
    fn app_on(&self, plugin: &str) -> bool {
        Locks::app_on(self, plugin)
    }
    fn app_key(&self, plugin: &str, now: u64) -> Option<Key> {
        Locks::app_key(self, plugin, now)
    }
    fn locked_item(&self, plugin: &str, item: &str) -> bool {
        Locks::locked_item(self, plugin, item)
    }
    fn pass_key(&self, plugin: &str, item: &str, now: u64) -> Option<Key> {
        Locks::pass_key(self, plugin, item, now)
    }
}

/// An account as it is kept: its key in base32, or sealed.
fn record(a: &Account) -> String {
    let mut v = json!({
        "v": 1, "issuer": a.draft.issuer, "label": a.draft.label,
        "algo": a.draft.algo.as_str(), "digits": a.draft.digits, "period": a.draft.period,
        "order": a.order, "added": a.added,
    });
    match &a.sealed {
        Some(s) => v["sealed"] = json!(s),
        None => v["secret"] = json!(a.draft.secret),
    }
    v.to_string()
}

fn from_record(id: &str, text: &str) -> Option<Account> {
    let v: Value = serde_json::from_str(text).ok()?;
    let s = |k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let sealed = v.get("sealed").and_then(Value::as_str).map(String::from);
    // A sealed one is read with a stand-in key, then made keyless: its key is opened when a code is made.
    let secret = if sealed.is_some() { "AAAAAAAA".to_string() } else { s("secret") };
    let mut draft = draft_of(&s("issuer"), &s("label"), &secret, v.get("algo").and_then(Value::as_str), v.get("digits").and_then(Value::as_u64), v.get("period").and_then(Value::as_u64)).ok()?;
    if sealed.is_some() {
        draft.secret.clear();
    }
    Some(Account { id: id.to_string(), draft, order: v.get("order").and_then(Value::as_i64).unwrap_or(0), added: v.get("added").and_then(Value::as_u64).unwrap_or(0), sealed })
}

/// The accounts of each plugin, read from the store once and kept in step with each change.
pub struct Book<S: Store> {
    pub(super) store: S,
    cache: Mutex<HashMap<String, Vec<Account>>>,
}

/// What `add` did with each draft.
#[derive(Debug, Default)]
pub struct Added {
    pub added: Vec<Account>,
    /// Drafts whose secret an account already has.
    pub duplicates: Vec<Draft>,
}

pub(super) fn new_id() -> String {
    let mut b = [0u8; 10];
    if getrandom::fill(&mut b).is_err() {
        use std::hash::{BuildHasher, Hasher};
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
        b[..8].copy_from_slice(&h.finish().to_le_bytes());
    }
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub(super) fn is_id(id: &str) -> bool {
    (1..=40).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric())
}

/// The key of an account in base32: as it is kept, or opened with `key`. None when sealed and
/// `key` is none or not its key.
fn key_of(a: &Account, key: Option<&Key>) -> Option<String> {
    match &a.sealed {
        None => Some(a.draft.secret.clone()),
        Some(blob) => String::from_utf8(key?.open(blob)?).ok(),
    }
}

impl<S: Store> Book<S> {
    pub fn new(store: S) -> Self {
        Self { store, cache: Mutex::new(HashMap::new()) }
    }

    fn with<T>(&self, plugin: &str, f: impl FnOnce(&mut Vec<Account>) -> T) -> T {
        let mut cache = self.cache.lock().unwrap();
        let list = cache.entry(plugin.to_string()).or_insert_with(|| {
            let mut list: Vec<Account> = self.store.list(plugin).iter().filter_map(|(id, v)| from_record(id, v)).collect();
            list.sort_by(|a, b| a.order.cmp(&b.order).then(a.added.cmp(&b.added)));
            list
        });
        f(list)
    }

    /// The accounts in their order.
    #[cfg(test)]
    pub fn accounts(&self, plugin: &str) -> Vec<Account> {
        self.with(plugin, |l| l.clone())
    }

    /// Reads the store again on the next call, as a new run would.
    #[cfg(test)]
    pub fn forget(&self, plugin: &str) {
        self.cache.lock().unwrap().remove(plugin);
    }

    /// Adds the drafts. With the app's lock on, it must be open: each key is sealed as it is kept.
    /// A sealed account whose key cannot be opened now is not compared for duplicates.
    pub fn add(&self, plugin: &str, drafts: Vec<Draft>, now: u64, gate: &impl Gate) -> Result<Added, String> {
        let on = gate.app_on(plugin);
        let key = gate.app_key(plugin, now);
        if on && key.is_none() {
            return Err("the Authenticator is locked".into());
        }
        self.with(plugin, |list| {
            let mut known: Vec<String> = list.iter().filter_map(|a| key_of(a, key.as_ref())).collect();
            let mut out = Added::default();
            for d in drafts {
                if known.contains(&d.secret) {
                    out.duplicates.push(d);
                    continue;
                }
                if list.len() >= MAX_ACCOUNTS {
                    return Err(format!("at most {MAX_ACCOUNTS} accounts"));
                }
                let order = list.iter().map(|a| a.order).max().map_or(0, |o| o + 1);
                let sealed = key.as_ref().map(|k| k.seal(d.secret.as_bytes())).transpose()?;
                known.push(d.secret.clone());
                let mut a = Account { id: new_id(), draft: d, order, added: now, sealed };
                if a.sealed.is_some() {
                    a.draft.secret.clear();
                }
                self.store.put(plugin, &a.id, &record(&a))?;
                list.push(a.clone());
                out.added.push(a);
            }
            Ok(out)
        })
    }

    pub fn rename(&self, plugin: &str, id: &str, issuer: &str, label: &str) -> Result<Account, String> {
        if issuer.trim().is_empty() && label.trim().is_empty() {
            return Err("give the account a name".into());
        }
        self.with(plugin, |list| {
            let a = list.iter_mut().find(|a| a.id == id).ok_or("no such account")?;
            let mut next = a.clone();
            next.draft.issuer = clip(issuer);
            next.draft.label = clip(label);
            self.store.put(plugin, id, &record(&next))?;
            *a = next.clone();
            Ok(next)
        })
    }

    pub fn has(&self, plugin: &str, id: &str) -> bool {
        self.with(plugin, |list| list.iter().any(|a| a.id == id))
    }

    pub fn remove(&self, plugin: &str, id: &str) -> Result<bool, String> {
        if !is_id(id) {
            return Ok(false);
        }
        self.with(plugin, |list| {
            let Some(i) = list.iter().position(|a| a.id == id) else { return Ok(false) };
            self.store.remove(plugin, id)?;
            list.remove(i);
            Ok(true)
        })
    }

    /// Puts the accounts in the order of `ids`; those it leaves out keep theirs, after.
    pub fn reorder(&self, plugin: &str, ids: &[String]) -> Result<(), String> {
        self.with(plugin, |list| {
            let mut next: Vec<Account> = ids.iter().filter_map(|id| list.iter().find(|a| &a.id == id).cloned()).collect();
            next.dedup_by(|a, b| a.id == b.id);
            for a in list.iter() {
                if !next.iter().any(|n| n.id == a.id) {
                    next.push(a.clone());
                }
            }
            for (i, a) in next.iter_mut().enumerate() {
                let order = i as i64;
                if a.order != order {
                    a.order = order;
                    self.store.put(plugin, &a.id, &record(a))?;
                }
            }
            *list = next;
            Ok(())
        })
    }

    /// Seals and opens the keys as a lock's change says (svc/lock `set_app`, `set_item`). All are
    /// worked out first: one that does not open stops it before anything is written.
    pub fn reseal(&self, plugin: &str, c: &Change) -> Result<(), String> {
        self.with(plugin, |list| {
            let mut next = list.clone();
            let mut changed = Vec::new();
            for a in next.iter_mut() {
                let want = c.sealed(&a.id);
                if want == a.sealed.is_some() {
                    continue;
                }
                let k = key_of(a, Some(c.key)).ok_or_else(|| format!("the key of {} does not open", a.draft.issuer))?;
                if want {
                    a.sealed = Some(c.key.seal(k.as_bytes())?);
                    a.draft.secret.clear();
                } else {
                    a.sealed = None;
                    a.draft.secret = k;
                }
                changed.push(a.id.clone());
            }
            for a in next.iter().filter(|a| changed.contains(&a.id)) {
                self.store.put(plugin, &a.id, &record(a))?;
            }
            *list = next;
            Ok(())
        })
    }

    /// Every account with its key, as a sealed backup carries them (`carry`, docs/data-safety.md
    /// §4.3): the one way a key leaves Credential Manager, and only into a file sealed with the
    /// user's passphrase. Refused while any key cannot be opened now (the app's lock closed, an
    /// account under a lock of its own without a pass): a backup that left some out would look
    /// whole.
    pub fn export(&self, plugin: &str, now: u64, gate: &impl Gate) -> Result<Vec<Value>, String> {
        let app = gate.app_key(plugin, now);
        self.with(plugin, |list| {
            list.iter()
                .map(|a| {
                    let key = if gate.locked_item(plugin, &a.id) { gate.pass_key(plugin, &a.id, now) } else { app.clone() };
                    let name = if a.draft.issuer.is_empty() { &a.draft.label } else { &a.draft.issuer };
                    let secret = key_of(a, key.as_ref()).ok_or_else(|| format!("{name} is locked. Unlock the Authenticator, and each account with a lock of its own, then try again."))?;
                    Ok(json!({ "issuer": a.draft.issuer, "label": a.draft.label, "secret": secret, "algo": a.draft.algo.as_str(), "digits": a.draft.digits, "period": a.draft.period }))
                })
                .collect()
        })
    }

    /// What a page gets: each account's name, its code now and the next one, and when the code
    /// changes; never the key. A code is null while its lock is closed: its own lock without a
    /// pass, or the app's lock.
    pub fn codes(&self, plugin: &str, now_ms: u64, gate: &impl Gate) -> Value {
        let unix = now_ms / 1000;
        let on = gate.app_on(plugin);
        let app = gate.app_key(plugin, now_ms);
        let accounts: Vec<Value> = self.with(plugin, |list| {
            list.iter()
                .map(|a| {
                    let own = gate.locked_item(plugin, &a.id);
                    let key = if own { gate.pass_key(plugin, &a.id, now_ms) } else { app.clone() };
                    let open = if own || on { key.is_some() } else { true };
                    let secret = if open { key_of(a, key.as_ref()) } else { None };
                    view(a, unix, secret.as_deref(), own)
                })
                .collect()
        });
        json!({ "now": now_ms, "accounts": accounts })
    }
}

/// An account as a page sees it: with its codes only when `secret` is given, its key opened.
pub fn view(a: &Account, unix: u64, secret: Option<&str>, own_lock: bool) -> Value {
    let p = a.draft.period.max(1);
    let code = |t: u64| secret.map(|s| totp(&Draft { secret: s.to_string(), ..a.draft.clone() }, t));
    json!({
        "id": a.id, "issuer": a.draft.issuer, "label": a.draft.label,
        "digits": a.draft.digits, "period": p, "algo": a.draft.algo.as_str(),
        "code": code(unix), "next": code(unix + p),
        // A lock of its own (svc/lock items); its code is withheld (`locked`) by that or the app's lock.
        "guard": own_lock, "locked": secret.is_none(),
        // When this code stops, in seconds since the epoch.
        "until": (unix / p + 1) * p,
    })
}

/// A draft named for a page: a duplicate, which it shows without its secret.
pub fn draft_view(d: &Draft) -> Value {
    json!({ "issuer": d.issuer, "label": d.label })
}

/// What a sealed backup of the accounts holds once opened (`Book::export` wrote it).
pub const CARRIED: &str = "otp-accounts";

/// The accounts as the JSON a sealed backup holds.
pub fn carry(accounts: Vec<Value>) -> Vec<u8> {
    json!({ "v": 1, "accounts": accounts }).to_string().into_bytes()
}

/// The drafts of a sealed backup, opened: each checked as an account typed in is (`draft_of`).
/// One that does not check stops it: the file is not what `carry` wrote.
pub fn carried(plain: &[u8]) -> Result<Vec<Draft>, String> {
    let v: Value = serde_json::from_slice(plain).map_err(|_| "This backup of the accounts is damaged.".to_string())?;
    let list = v.get("accounts").and_then(Value::as_array).ok_or("This backup of the accounts is damaged.")?;
    if list.len() > MAX_ACCOUNTS {
        return Err(format!("at most {MAX_ACCOUNTS} accounts"));
    }
    list.iter()
        .map(|a| {
            let s = |k: &str| a.get(k).and_then(Value::as_str).unwrap_or("");
            draft_of(s("issuer"), s("label"), s("secret"), a.get("algo").and_then(Value::as_str), a.get("digits").and_then(Value::as_u64), a.get("period").and_then(Value::as_u64))
        })
        .collect()
}

/// The one book of the app.
pub fn book() -> &'static Book<CredStore> {
    static BOOK: OnceLock<Book<CredStore>> = OnceLock::new();
    BOOK.get_or_init(|| Book::new(CredStore))
}
