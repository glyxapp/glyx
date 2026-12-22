//! Widget secrets such as tokens and API keys (docs/settings.md §6). They live in Windows
//! Credential Manager under `Glyx/<plugin>/<widget id>/<field>`, never in glyx.yml, and only
//! go one way: the shell can set or clear them but never read them back.
//!
//! A secret inside a list row (a private calendar link of Agenda) is written in glyx.yml as a
//! reference, `${secret:<id>}`, and kept under `Glyx/<plugin>/<widget id>/<list>/<id>`: the id
//! goes with the row, so reordering or removing rows never hands one row's secret to another.

use serde_json::{Map, Value};

fn target(plugin: &str, widget: &str, field: &str) -> String {
    format!("{}{plugin}/{widget}/{field}", root())
}

/// Where Glyx's secrets start: `Glyx/`. A dev build with a config folder of its own
/// (GLYX_CONFIG_DIR, state.rs isolated_config_dir) keeps its secrets apart, under
/// `GlyxDev/<hash of that folder>/`, so removing a widget there never deletes the installed
/// app's secret of the same id. A release build always uses `Glyx/`.
fn root() -> &'static str {
    static ROOT: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    ROOT.get_or_init(|| root_for(crate::state::isolated_config_dir().as_deref()))
}

fn root_for(isolated: Option<&std::path::Path>) -> String {
    match isolated {
        Some(dir) => {
            let hash = crate::import::sha256_hex(dir.to_string_lossy().to_lowercase().as_bytes());
            format!("GlyxDev/{}/", &hash[..12])
        }
        None => "Glyx/".into(),
    }
}

fn is_secret(spec: &Value) -> bool {
    spec.get("type").and_then(Value::as_str) == Some("secret")
}

/// Top-level fields of type `secret` in a plugin's config schema.
pub fn fields(schema: &Map<String, Value>) -> impl Iterator<Item = &String> {
    schema.iter().filter(|(_, s)| is_secret(s)).map(|(k, _)| k)
}

/// Secret fields of list rows, as (list option, field of the row).
pub fn row_fields(schema: &Map<String, Value>) -> Vec<(&String, &String)> {
    schema
        .iter()
        .filter(|(_, s)| s.get("type").and_then(Value::as_str) == Some("list"))
        .filter_map(|(k, s)| Some((k, s.get("item")?.as_object()?)))
        .flat_map(|(k, item)| item.iter().filter(|(_, f)| is_secret(f)).map(move |(f, _)| (k, f)))
        .collect()
}

/// Whether a widget of this schema can hold secrets at all.
pub fn any(schema: &Map<String, Value>) -> bool {
    fields(schema).next().is_some() || !row_fields(schema).is_empty()
}

/// The id of `${secret:<id>}`: 6 to 32 lowercase letters and digits, as the settings form makes them.
pub fn reference(s: &str) -> Option<&str> {
    s.strip_prefix("${secret:")?.strip_suffix('}').filter(|id| is_id(id))
}

fn is_id(id: &str) -> bool {
    (6..=32).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
}

/// The rows of `list` in `config` that are maps, with their index.
fn rows<'a>(config: &'a Value, list: &str) -> impl Iterator<Item = (usize, &'a Map<String, Value>)> {
    config.get(list).and_then(Value::as_array).into_iter().flatten().enumerate().filter_map(|(i, r)| Some((i, r.as_object()?)))
}

/// The keys of the row secrets a widget's options (as written) refer to, `<list>/<id>`: what
/// `get`, `set` and `delete` take as the field of such a secret.
pub fn row_keys(schema: &Map<String, Value>, config: &Value) -> Vec<String> {
    let mut out = Vec::new();
    for (list, field) in row_fields(schema) {
        for (_, row) in rows(config, list) {
            if let Some(id) = row.get(field).and_then(Value::as_str).and_then(reference) {
                out.push(format!("{list}/{id}"));
            }
        }
    }
    out
}

/// Whether `key` names a row secret this schema can hold: `<list>/<id>` of a list with a secret field.
pub fn is_row_key(schema: &Map<String, Value>, key: &str) -> bool {
    key.split_once('/').is_some_and(|(list, id)| is_id(id) && row_fields(schema).iter().any(|(l, _)| l.as_str() == list))
}

/// What a plugin's page gets in place of a secret (docs/settings.md §6.1): the page never holds
/// the token, only this stand-in, which `host.fetch` swaps for the token on its way to a host the
/// plugin may reach. Letters, digits and `_` only, so it survives `encodeURIComponent`.
pub fn stand_in(field: &str) -> String {
    format!("__glyx_secret_{field}__")
}

/// The stand-in of a secret in row `i` of a list. By place, so it stays the same from one run to
/// the next and a source keyed by it keeps its cache; a new value there changes the fingerprint,
/// which loads the widget's sources again.
pub fn row_stand_in(list: &str, i: usize, field: &str) -> String {
    format!("__glyx_secret_{list}_{i}_{field}__")
}

/// The secrets set in a widget's filled options (`fill`), as (stand-in, value).
pub fn pairs(schema: &Map<String, Value>, config: &Value) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = fields(schema)
        .filter_map(|f| Some((stand_in(f), config.get(f)?.as_str().filter(|v| !v.is_empty())?.to_string())))
        .collect();
    for (list, field) in row_fields(schema) {
        for (i, row) in rows(config, list) {
            if let Some(v) = row.get(field).and_then(Value::as_str).filter(|v| !v.is_empty()) {
                out.push((row_stand_in(list, i, field), v.to_string()));
            }
        }
    }
    out
}

/// A widget's filled options as its page gets them (`host.config()`): each secret set is its
/// stand-in, so `if (cfg.token)` still tells whether one is set.
pub fn hide(schema: &Map<String, Value>, config: &Value) -> Value {
    let mut out = config.clone();
    if let Value::Object(map) = &mut out {
        for f in fields(schema) {
            if let Some(v) = map.get_mut(f).filter(|v| v.is_string()) {
                *v = Value::String(stand_in(f));
            }
        }
        for (list, field) in row_fields(schema) {
            for (i, row) in map.get_mut(list.as_str()).and_then(Value::as_array_mut).into_iter().flatten().enumerate() {
                if let Some(v) = row.get_mut(field.as_str()).filter(|v| v.is_string()) {
                    *v = Value::String(row_stand_in(list, i, field));
                }
            }
        }
    }
    out
}

/// Tells a page that a secret changed without telling it the secret: its stand-in stays the same
/// for every value, so no key the page works out can follow a new token (docs/widget-data.md
/// §12.5). A keyed hash, its key new at every start of Glyx, so the page cannot try values
/// against it; "" when none is set. Only compared within one run.
pub fn fingerprint(pairs: &[(String, String)]) -> String {
    use std::hash::BuildHasher;
    static KEY: std::sync::OnceLock<std::collections::hash_map::RandomState> = std::sync::OnceLock::new();
    if pairs.is_empty() {
        return String::new();
    }
    format!("{:016x}", KEY.get_or_init(Default::default).hash_one(pairs))
}

/// `text` with each stand-in replaced by its secret; `in_url` puts the secret percent-encoded,
/// as `encodeURIComponent` would have, except a stand-in the URL starts with: that secret is the
/// address itself (a private calendar link) and goes in as it is, `webcal://` and `webcals://`
/// read as the `https://` they stand for.
pub fn reveal(text: &str, pairs: &[(String, String)], in_url: bool) -> String {
    let mut out = text.to_string();
    for (stand, value) in pairs {
        if in_url && out.starts_with(stand.as_str()) {
            out = format!("{}{}", address(value), &out[stand.len()..]);
        }
        if out.contains(stand.as_str()) {
            let value = if in_url { url::form_urlencoded::byte_serialize(value.as_bytes()).collect() } else { value.clone() };
            out = out.replace(stand.as_str(), &value);
        }
    }
    out
}

/// A secret that is a whole address, with a calendar subscription's `webcal://` read as `https://`.
fn address(value: &str) -> String {
    for scheme in ["webcal://", "webcals://"] {
        if value.get(..scheme.len()).is_some_and(|s| s.eq_ignore_ascii_case(scheme)) {
            return format!("https://{}", &value[scheme.len()..]);
        }
    }
    value.to_string()
}

/// Secrets shorter than this are not taken out of what comes back: a short one would also match
/// ordinary text and corrupt it.
const MIN_REDACT: usize = 6;

/// `text` with each secret put back as its stand-in, in every form it can come back in (`forms`)
/// and whatever the case of its letters, for what a host answers and what Glyx itself says of
/// the request: an API that echoes it (an error naming the URL, a debug endpoint), the address
/// the answer came from, or a refusal naming the host must not hand the token to the page.
pub fn redact(text: &str, pairs: &[(String, String)]) -> String {
    let mut out = text.to_string();
    redact_in(&mut out, pairs);
    out
}

/// `redact` on a text held already: left as it is, without a copy, when it has no secret in it
/// (a response body may be 5 MB, and nearly none repeats a secret).
pub fn redact_in(text: &mut String, pairs: &[(String, String)]) {
    for (stand, value) in pairs.iter().filter(|(_, v)| v.len() >= MIN_REDACT) {
        for v in forms(value) {
            replace_any_case(text, &v, stand);
        }
    }
}

/// The forms a secret comes back in, the longest first: as it is; percent-encoded, as `reveal`
/// puts it into a URL; and, for one that is an address (`reveal`, `address`), as it was sent
/// (`webcal://` read as `https://`) and as a URL is written once read (the host in lower case,
/// a default port gone, a path where there was none).
fn forms(value: &str) -> Vec<String> {
    let sent = address(value);
    let mut all = vec![value.to_string(), url::form_urlencoded::byte_serialize(value.as_bytes()).collect()];
    all.extend(url::Url::parse(&sent).ok().filter(|u| u.has_host()).map(|u| u.to_string()));
    all.push(sent);
    all.retain(|f| f.len() >= MIN_REDACT);
    all.sort_by(|a, b| b.len().cmp(&a.len()).then_with(|| a.cmp(b)));
    all.dedup();
    all
}

/// `text` with every run that reads as `needle`, in whatever case its ASCII letters are,
/// replaced by `with`; left as it is, without a copy, when there is none. A host name is
/// written in lower case by whoever reads a URL, so a secret put where the host goes comes back
/// with its capitals gone.
fn replace_any_case(text: &mut String, needle: &str, with: &str) {
    let n = needle.as_bytes();
    let Some(first) = n.first().map(u8::to_ascii_lowercase) else { return };
    let mut out: Option<String> = None;
    let (mut from, mut i) = (0, 0);
    {
        let hay = text.as_bytes();
        while i + n.len() <= hay.len() {
            // A match starts and ends between characters: the bytes that are not ASCII letters
            // are the needle's own, and the needle is whole characters.
            if hay[i].to_ascii_lowercase() == first && hay[i..i + n.len()].eq_ignore_ascii_case(n) {
                let o = out.get_or_insert_with(|| String::with_capacity(text.len()));
                o.push_str(&text[from..i]);
                o.push_str(with);
                i += n.len();
                from = i;
            } else {
                i += 1;
            }
        }
    }
    if let Some(mut o) = out {
        o.push_str(&text[from..]);
        *text = o;
    }
}

/// `${env:NAME}` as the whole value names an environment variable.
fn env_name(s: &str) -> Option<&str> {
    let name = s.strip_prefix("${env:")?.strip_suffix('}')?;
    let ok = name.chars().next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    ok.then_some(name)
}

/// Whether `${env:` is anywhere in `v`: in a text, in a key, at any depth. `fill` reads the
/// environment for such a value, so only the user may write one into glyx.yml (by hand, or in
/// Settings): a value a widget or a manifest wrote would let the page read any environment
/// variable of Glyx, tokens included, and send it where it may. Refused there (bridge.rs
/// `patchable`, perm.rs `card_args`, plugins.rs `Manifest::prepare`), as imports are
/// (import/mod.rs).
pub fn has_env_ref(v: &Value) -> bool {
    const REF: &str = "${env:";
    match v {
        Value::String(s) => s.contains(REF),
        Value::Array(items) => items.iter().any(has_env_ref),
        Value::Object(map) => map.iter().any(|(k, v)| k.contains(REF) || has_env_ref(v)),
        _ => false,
    }
}

/// `v` without anything that names an environment variable: texts with `${env:` out of lists and
/// maps, and entries whose key has it. True when something was taken out.
pub fn scrub_env_refs(v: &mut Value) -> bool {
    let before = has_env_ref(v);
    match v {
        Value::Array(items) => {
            items.retain(|i| !matches!(i, Value::String(_)) || !has_env_ref(i));
            for i in items {
                scrub_env_refs(i);
            }
        }
        Value::Object(map) => {
            map.retain(|k, v| !k.contains("${env:") && (!matches!(v, Value::String(_)) || !has_env_ref(v)));
            for v in map.values_mut() {
                scrub_env_refs(v);
            }
        }
        _ => {}
    }
    before
}

/// The widget's options with secrets and `${env:NAME}` filled in, plus what is wrong. Runs
/// before the schema check, so a required secret that is not set shows as "needs setup".
/// `stored(field)` reads a saved secret. A secret typed into glyx.yml is never used: a shared
/// file must not carry a token, so it blocks the widget instead.
pub fn fill(schema: &Map<String, Value>, user: &Value, stored: impl Fn(&str) -> Option<String>) -> (Value, Vec<String>) {
    let mut errors = Vec::new();
    let mut map = match user {
        Value::Object(m) => m.clone(),
        Value::Null => Map::new(),
        // Not a map: the schema check reports it.
        other => return (other.clone(), errors),
    };
    for (key, spec) in schema {
        let ty = spec.get("type").and_then(Value::as_str).unwrap_or("");
        if ty != "secret" && ty != "string" {
            continue;
        }
        match map.get(key).and_then(Value::as_str).and_then(env_name).map(str::to_string) {
            Some(name) => match std::env::var(&name) {
                Ok(v) if !v.is_empty() => {
                    map.insert(key.clone(), Value::String(v));
                }
                _ => {
                    errors.push(format!("config.{key}: environment variable {name} is not set"));
                    map.remove(key);
                }
            },
            None if ty == "secret" => {
                if map.get(key).is_some_and(|v| !v.is_null()) {
                    errors.push(format!(
                        "config.{key}: a secret is not read from glyx.yml; enter it in the widget's settings or use ${{env:NAME}}"
                    ));
                    map.remove(key);
                } else if let Some(v) = stored(key) {
                    map.insert(key.clone(), Value::String(v));
                }
            }
            None => {}
        }
    }
    // Secrets in list rows: `${secret:<id>}` is read from Credential Manager under `<list>/<id>`,
    // `${env:NAME}` from the environment; a value typed into the file blocks the widget, as above.
    for (list, field) in row_fields(schema) {
        let Some(rows) = map.get_mut(list.as_str()).and_then(Value::as_array_mut) else { continue };
        for (i, row) in rows.iter_mut().enumerate() {
            let Some(row) = row.as_object_mut() else { continue };
            let Some(raw) = row.get(field.as_str()).filter(|v| !v.is_null()) else { continue };
            let at = format!("config.{list}[{i}].{field}");
            let raw = raw.as_str().unwrap_or("");
            let got = if let Some(name) = env_name(raw) {
                let v = std::env::var(name).ok().filter(|v| !v.is_empty());
                if v.is_none() {
                    errors.push(format!("{at}: environment variable {name} is not set"));
                }
                v
            } else if let Some(id) = reference(raw) {
                // Not saved on this computer (a config from elsewhere): missing, so "needs setup".
                stored(&format!("{list}/{id}"))
            } else {
                errors.push(format!("{at}: a secret is not read from glyx.yml; enter it in the widget's settings or use ${{env:NAME}}"));
                None
            };
            match got {
                Some(v) => row.insert(field.clone(), Value::String(v)),
                None => row.remove(field.as_str()),
            };
        }
    }
    (Value::Object(map), errors)
}

#[cfg(windows)]
mod store {
    use windows::core::{HSTRING, PWSTR};
    use windows::Win32::Foundation::ERROR_NOT_FOUND;
    use windows::Win32::Security::Credentials::{
        CredDeleteW, CredEnumerateW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
    };

    /// Longest secret accepted; Credential Manager allows 2560 bytes for a generic credential.
    pub const MAX_BYTES: usize = 2560;

    pub fn get(target: &str) -> Option<String> {
        let name = HSTRING::from(target);
        let mut cred: *mut CREDENTIALW = std::ptr::null_mut();
        // SAFETY: on success CredReadW has set `cred` to one credential it allocated, whose blob
        // is `CredentialBlobSize` bytes; they are copied out before CredFree gives it back, and
        // nothing of it is used after. On failure the `?` leaves before `cred` is read.
        unsafe {
            CredReadW(&name, CRED_TYPE_GENERIC, None, &mut cred).ok()?;
            let c = &*cred;
            let bytes = std::slice::from_raw_parts(c.CredentialBlob, c.CredentialBlobSize as usize).to_vec();
            CredFree(cred as *const _);
            String::from_utf8(bytes).ok()
        }
    }

    pub fn set(target: &str, value: &str) -> Result<(), String> {
        let mut name: Vec<u16> = target.encode_utf16().chain([0]).collect();
        let mut user: Vec<u16> = "Glyx".encode_utf16().chain([0]).collect();
        let mut blob = value.as_bytes().to_vec();
        let cred = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: PWSTR(name.as_mut_ptr()),
            UserName: PWSTR(user.as_mut_ptr()),
            CredentialBlobSize: blob.len() as u32,
            CredentialBlob: blob.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        // SAFETY: `cred` points into `name`, `user` and `blob`, which live to the end of this
        // function, the strings ending in a zero and the blob as long as its size says;
        // CredWriteW copies what it keeps.
        unsafe { CredWriteW(&cred, 0) }.map_err(|e| e.message())
    }

    pub fn delete(target: &str) -> Result<(), String> {
        // SAFETY: the name is a string that lives through the call; nothing is given back.
        match unsafe { CredDeleteW(&HSTRING::from(target), CRED_TYPE_GENERIC, None) } {
            Err(e) if e.code() != ERROR_NOT_FOUND.to_hresult() => Err(e.message()),
            _ => Ok(()),
        }
    }

    /// The targets that start with `prefix`.
    pub fn list(prefix: &str) -> Vec<String> {
        let filter = HSTRING::from(format!("{prefix}*"));
        let mut count = 0u32;
        let mut creds: *mut *mut CREDENTIALW = std::ptr::null_mut();
        // SAFETY: on success CredEnumerateW has set `creds` to an array of `count` pointers to
        // credentials, all in one allocation; their names are copied to Strings before CredFree
        // gives it back, and nothing of it is used after.
        unsafe {
            if CredEnumerateW(&filter, None, &mut count, &mut creds).is_err() {
                return Vec::new();
            }
            let names = std::slice::from_raw_parts(creds, count as usize)
                .iter()
                .map(|c| &**c)
                .filter(|c| c.Type == CRED_TYPE_GENERIC)
                .filter_map(|c| c.TargetName.to_string().ok())
                .collect();
            CredFree(creds as *const _);
            names
        }
    }
}

#[cfg(not(windows))]
mod store {
    pub const MAX_BYTES: usize = 2560;
    pub fn get(_: &str) -> Option<String> {
        None
    }
    pub fn set(_: &str, _: &str) -> Result<(), String> {
        Err("saving secrets is only supported on Windows; use ${env:NAME} instead".into())
    }
    pub fn delete(_: &str) -> Result<(), String> {
        Ok(())
    }
    pub fn list(_: &str) -> Vec<String> {
        Vec::new()
    }
}

pub fn get(plugin: &str, widget: &str, field: &str) -> Option<String> {
    store::get(&target(plugin, widget, field))
}

pub fn set(plugin: &str, widget: &str, field: &str, value: &str) -> Result<(), String> {
    if value.len() > store::MAX_BYTES {
        return Err(format!("{field} is too long (at most {} bytes)", store::MAX_BYTES));
    }
    store::set(&target(plugin, widget, field), value)
}

pub fn delete(plugin: &str, widget: &str, field: &str) -> Result<(), String> {
    store::delete(&target(plugin, widget, field))
}

/// Records a plugin keeps whole in Credential Manager, each under
/// `Glyx/<plugin>/@<group>/<id>`: the Authenticator's accounts (svc/otp.rs), secret and name in one
/// blob. Not a widget's option, so no widget id and nothing in glyx.yml; the `@` keeps the group
/// apart from any widget id. Removed with every other secret by `delete_all`.
pub fn record_set(plugin: &str, group: &str, id: &str, value: &str) -> Result<(), String> {
    if value.len() > store::MAX_BYTES {
        return Err(format!("a record is at most {} bytes", store::MAX_BYTES));
    }
    store::set(&record_target(plugin, group, id), value)
}

/// The most a record holds, in bytes (`record_set` refuses more).
pub fn record_max() -> usize {
    store::MAX_BYTES
}

pub fn record_delete(plugin: &str, group: &str, id: &str) -> Result<(), String> {
    store::delete(&record_target(plugin, group, id))
}

/// Every record of `group`, as (id, value), in no order.
pub fn records(plugin: &str, group: &str) -> Vec<(String, String)> {
    let prefix = record_target(plugin, group, "");
    store::list(&prefix)
        .into_iter()
        .filter_map(|t| {
            let id = t.strip_prefix(&prefix)?.to_string();
            Some((id, store::get(&t)?))
        })
        .collect()
}

/// The name of a plugin's Windows Hello key (svc/lock): under the same root as its secrets, so a
/// dev build with a config folder of its own has a key of its own.
pub fn hello_name(plugin: &str) -> String {
    format!("{}{plugin}/@lock", root())
}

fn record_target(plugin: &str, group: &str, id: &str) -> String {
    format!("{}{plugin}/@{group}/{id}", root())
}

/// Every secret Glyx saved, of every widget (uninstalling with "Delete the application data").
pub fn delete_all() -> Result<(), String> {
    store::list(root()).iter().try_for_each(|t| store::delete(t))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// A real credential, under a prefix of its own so no secret of Glyx is touched.
    #[cfg(windows)]
    #[test]
    fn lists_by_prefix() {
        let prefix = format!("GlyxTest-{}/", std::process::id());
        let target = format!("{prefix}w/token");
        store::set(&target, "x").unwrap();
        let found = store::list(&prefix);
        store::delete(&target).unwrap();
        assert_eq!(found, vec![target]);
        assert!(store::list(&prefix).is_empty());
    }

    #[test]
    fn an_isolated_dev_build_keeps_its_secrets_apart() {
        assert_eq!(root_for(None), "Glyx/");
        let dev = root_for(Some(std::path::Path::new(r"C:\dev\glyx-cfg")));
        assert!(dev.starts_with("GlyxDev/") && dev.ends_with('/') && dev.len() == "GlyxDev/".len() + 13, "{dev}");
        assert_eq!(dev, root_for(Some(std::path::Path::new(r"c:\DEV\glyx-cfg"))));
        assert_ne!(dev, root_for(Some(std::path::Path::new(r"C:\dev\other"))));
        // Tests run without GLYX_CONFIG_DIR in release, and the format stays Glyx/<plugin>/<widget>/<field>.
        if crate::state::isolated_config_dir().is_none() {
            assert_eq!(target("p.x", "w-1", "token"), "Glyx/p.x/w-1/token");
        }
    }

    fn schema() -> Map<String, Value> {
        json!({
            "token": { "type": "secret", "required": true },
            "user": { "type": "string" },
            "limit": { "type": "number" }
        })
        .as_object()
        .unwrap()
        .clone()
    }

    #[test]
    fn stored_secret_is_filled_in() {
        let (v, errors) = fill(&schema(), &json!({ "limit": 3 }), |f| (f == "token").then(|| "s3cret".to_string()));
        assert!(errors.is_empty());
        assert_eq!(v, json!({ "limit": 3, "token": "s3cret" }));
        let (v, _) = fill(&schema(), &Value::Null, |_| None);
        assert_eq!(v, json!({}));
    }

    #[test]
    fn secret_in_the_file_is_refused() {
        let (v, errors) = fill(&schema(), &json!({ "token": "ghp_leaked" }), |_| Some("saved".into()));
        assert_eq!(v, json!({}));
        assert_eq!(errors.len(), 1);
        assert!(errors[0].starts_with("config.token: a secret is not read from glyx.yml"));
    }

    #[test]
    fn env_values() {
        std::env::set_var("GLYX_TEST_SECRET_TOKEN", "from-env");
        let (v, errors) = fill(
            &schema(),
            &json!({ "token": "${env:GLYX_TEST_SECRET_TOKEN}", "user": "${env:GLYX_TEST_SECRET_TOKEN}" }),
            |_| None,
        );
        assert!(errors.is_empty());
        assert_eq!(v, json!({ "token": "from-env", "user": "from-env" }));
        let (v, errors) = fill(&schema(), &json!({ "user": "${env:GLYX_TEST_SECRET_UNSET}" }), |_| None);
        assert_eq!(v, json!({}));
        assert_eq!(errors, ["config.user: environment variable GLYX_TEST_SECRET_UNSET is not set"]);
        // Only the whole value is a reference.
        let (v, _) = fill(&schema(), &json!({ "user": "a ${env:X}" }), |_| None);
        assert_eq!(v, json!({ "user": "a ${env:X}" }));
    }

    #[test]
    fn env_references_are_found_at_any_depth() {
        assert!(has_env_ref(&json!("${env:GITHUB_TOKEN}")));
        assert!(has_env_ref(&json!("a ${env:X} b")));
        assert!(has_env_ref(&json!({ "list": [{ "url": "${env:ICS}" }] })));
        assert!(has_env_ref(&json!({ "${env:X}": "label" })));
        assert!(!has_env_ref(&json!({ "note": "env:X", "n": 3, "s": "$env", "x": null })));
        let mut v = json!({ "a": "${env:X}", "b": ["ok", "${env:Y}", { "c": "${env:Z}", "d": 1 }], "${env:K}": "v", "keep": "yes" });
        assert!(scrub_env_refs(&mut v));
        assert_eq!(v, json!({ "b": ["ok", { "d": 1 }], "keep": "yes" }));
        assert!(!scrub_env_refs(&mut v));
    }

    #[test]
    fn the_page_gets_stand_ins() {
        let filled = json!({ "token": "ghp_s3cret+/x", "user": "me", "limit": 3 });
        assert_eq!(hide(&schema(), &filled), json!({ "token": "__glyx_secret_token__", "user": "me", "limit": 3 }));
        // A secret not set stays missing, so the page can tell.
        assert_eq!(hide(&schema(), &json!({ "user": "me" })), json!({ "user": "me" }));
        assert!(pairs(&schema(), &json!({ "token": "" })).is_empty());

        let p = pairs(&schema(), &filled);
        assert_eq!(reveal("Bearer __glyx_secret_token__", &p, false), "Bearer ghp_s3cret+/x");
        assert_eq!(reveal("https://a.com/?k=__glyx_secret_token__&q=1", &p, true), "https://a.com/?k=ghp_s3cret%2B%2Fx&q=1");
        assert_eq!(reveal("no secret here", &p, false), "no secret here");
        // What comes back: as sent, and as sent in a URL.
        assert_eq!(redact(r#"{"echo":"ghp_s3cret+/x"}"#, &p), r#"{"echo":"__glyx_secret_token__"}"#);
        assert_eq!(redact("https://a.com/?k=ghp_s3cret%2B%2Fx", &p), "https://a.com/?k=__glyx_secret_token__");
        // A short secret would match ordinary text, so it is left alone.
        let short = pairs(&schema(), &json!({ "token": "abc" }));
        assert_eq!(redact("abcdef", &short), "abcdef");
        // A secret put where a URL's host goes comes back in lower case in the refusal that
        // names the host (perm.rs): still the secret, still taken out.
        let key = vec![("__glyx_secret_token__".to_string(), "GHP_S3CRETKEY".to_string())];
        assert_eq!(redact("ghp_s3cretkey.x is not in this plugin's net allowlist", &key), "__glyx_secret_token__.x is not in this plugin's net allowlist");
        assert_eq!(redact("Đây: GHP_s3cretKEY, hết", &key), "Đây: __glyx_secret_token__, hết");
        // A private calendar link went out as the https:// address it stands for, and the answer
        // names the address it came from as a URL reader writes it.
        let link = vec![("__glyx_secret_calendars_0_url__".to_string(), "webcal://P.Example.com:443/cal/private-abc.ics".to_string())];
        assert_eq!(redact("https://p.example.com/cal/private-abc.ics", &link), "__glyx_secret_calendars_0_url__");
        assert_eq!(redact("at https://P.Example.com:443/cal/private-abc.ics?x=1", &link), "at __glyx_secret_calendars_0_url__?x=1");
        assert_eq!(redact("webcal://P.Example.com:443/cal/private-abc.ics", &link), "__glyx_secret_calendars_0_url__");
    }

    #[test]
    fn a_new_secret_shows_as_a_new_fingerprint() {
        let a = fingerprint(&pairs(&schema(), &json!({ "token": "ghp_one", "user": "me" })));
        assert_eq!(a.len(), 16);
        assert!(!a.contains("ghp_one"));
        // The same secrets give the same fingerprint, whatever else changed; another, another.
        assert_eq!(fingerprint(&pairs(&schema(), &json!({ "token": "ghp_one", "user": "you" }))), a);
        assert_ne!(fingerprint(&pairs(&schema(), &json!({ "token": "ghp_two" }))), a);
        assert_eq!(fingerprint(&pairs(&schema(), &json!({ "user": "me" }))), "");
    }

    fn row_schema() -> Map<String, Value> {
        json!({
            "calendars": { "type": "list", "item": {
                "url": { "type": "secret", "required": true },
                "name": { "type": "string" }
            } },
            "days": { "type": "number" }
        })
        .as_object()
        .unwrap()
        .clone()
    }

    #[test]
    fn row_secrets_are_read_by_reference() {
        let rs = row_schema();
        assert!(any(&rs) && any(&schema()) && !any(&Map::new()));
        assert_eq!(row_fields(&rs), [(&"calendars".to_string(), &"url".to_string())]);
        let user = json!({ "calendars": [
            { "url": "${secret:k3f9a2b7}", "name": "Work" },
            { "url": "${secret:zz9900aa}", "name": "Not saved here" },
            { "name": "No link yet" },
            "not a row"
        ] });
        assert_eq!(row_keys(&rs, &user), ["calendars/k3f9a2b7", "calendars/zz9900aa"]);
        let (v, errors) = fill(&rs, &user, |k| (k == "calendars/k3f9a2b7").then(|| "https://calendar.google.com/x/private-abc/basic.ics".to_string()));
        assert!(errors.is_empty(), "{errors:?}");
        assert_eq!(v["calendars"][0], json!({ "url": "https://calendar.google.com/x/private-abc/basic.ics", "name": "Work" }));
        // A reference saved on another computer is missing here, so the widget asks for it.
        assert_eq!(v["calendars"][1], json!({ "name": "Not saved here" }));

        // The page gets a stand-in by place, and only rows with a secret have one.
        let page = hide(&rs, &v);
        assert_eq!(page["calendars"][0]["url"], "__glyx_secret_calendars_0_url__");
        assert_eq!(page["calendars"][0]["name"], "Work");
        assert!(page["calendars"][1].get("url").is_none());
        let p = pairs(&rs, &v);
        assert_eq!(p, [("__glyx_secret_calendars_0_url__".to_string(), "https://calendar.google.com/x/private-abc/basic.ics".to_string())]);
    }

    #[test]
    fn row_secret_typed_into_the_file_is_refused() {
        let user = json!({ "calendars": [{ "url": "https://calendar.google.com/x/private-abc/basic.ics" }, { "url": "${secret:BAD}" }] });
        let (v, errors) = fill(&row_schema(), &user, |_| Some("saved".into()));
        assert_eq!(v, json!({ "calendars": [{}, {}] }));
        assert_eq!(errors.len(), 2);
        assert!(errors[0].starts_with("config.calendars[0].url: a secret is not read from glyx.yml"));
        std::env::set_var("GLYX_TEST_SECRET_ICS", "webcal://example.com/a.ics");
        let (v, errors) = fill(&row_schema(), &json!({ "calendars": [{ "url": "${env:GLYX_TEST_SECRET_ICS}" }] }), |_| None);
        assert!(errors.is_empty());
        assert_eq!(v["calendars"][0]["url"], "webcal://example.com/a.ics");
    }

    #[test]
    fn row_keys_are_checked() {
        let s = row_schema();
        assert!(is_row_key(&s, "calendars/k3f9a2b7"));
        assert!(!is_row_key(&s, "calendars/K3F9"));
        assert!(!is_row_key(&s, "days/k3f9a2b7"));
        assert!(!is_row_key(&s, "calendars"));
        assert!(!is_row_key(&s, "calendars/../token"));
    }

    #[test]
    fn a_whole_address_goes_in_as_it_is() {
        let p = vec![("__glyx_secret_calendars_0_url__".to_string(), "webcal://p.example.com/cal/a+b.ics?k=1&x=2".to_string())];
        assert_eq!(reveal("__glyx_secret_calendars_0_url__", &p, true), "https://p.example.com/cal/a+b.ics?k=1&x=2");
        // Anywhere else in a URL it is still a value, so it is encoded.
        assert_eq!(reveal("https://a.com/?u=__glyx_secret_calendars_0_url__", &p, true), "https://a.com/?u=webcal%3A%2F%2Fp.example.com%2Fcal%2Fa%2Bb.ics%3Fk%3D1%26x%3D2");
        let https = vec![("__glyx_secret_calendars_1_url__".to_string(), "https://outlook.office365.com/owa/calendar/x/reachcalendar.ics".to_string())];
        assert_eq!(reveal("__glyx_secret_calendars_1_url__", &https, true), "https://outlook.office365.com/owa/calendar/x/reachcalendar.ics");
    }

    #[cfg(windows)]
    #[test]
    fn credential_manager_round_trip() {
        let (p, w) = ("glyx.test", &format!("secret-test-{}", std::process::id()));
        assert_eq!(get(p, w, "token"), None);
        set(p, w, "token", "tõken ✓").unwrap();
        assert_eq!(get(p, w, "token").as_deref(), Some("tõken ✓"));
        set(p, w, "token", "second").unwrap();
        assert_eq!(get(p, w, "token").as_deref(), Some("second"));
        delete(p, w, "token").unwrap();
        assert_eq!(get(p, w, "token"), None);
        delete(p, w, "token").unwrap();
    }
}
