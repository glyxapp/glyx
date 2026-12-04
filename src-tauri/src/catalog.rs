//! The gallery's catalogs (DESIGN.md §7.2, §9.4, docs/catalogs.md).
//!
//! The official one is glyx.org's: `catalog.json` and its `catalog.json.sig`, made with `tauri
//! signer sign` and the Glyx release key, the one app updates are signed with, so its public key
//! is the updater's (tauri.conf.json `plugins.updater.pubkey`). The user can add others on this
//! computer (`state/prefs.json` `catalogs`, never glyx.yml, so no shared file adds one), each with
//! the public key of its own signature or with none.
//!
//! A widget source package is checked against them before the install dialog shows: one whose
//! SHA-256, id and version a signed catalog lists is that catalog's; one downloaded from where a
//! signed catalog keeps a package, but not what it lists, is refused (changed on the way, or
//! swapped on the server); any other installs only with a plain warning, as before. An unsigned
//! catalog vouches for nothing.

use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use base64::Engine;
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use url::Url;

use crate::state::AppState;

/// Where the official catalog is; its signature is next to it, with `.sig` added.
pub const CATALOG_URL: &str = "https://glyx.org/catalog/catalog.json";
const SITE: &str = "https://glyx.org";
const MAX_CATALOG: usize = 2 * 1024 * 1024;
/// A catalog read this recently is used again (the gallery, then the install from it).
const FRESH: Duration = Duration::from_secs(10 * 60);
/// The catalogs the user can add, and the entries of each list read from one of them.
pub const MAX_EXTRA: usize = 8;
const MAX_ENTRIES: usize = 500;
const MAX_NAME: usize = 40;
const PREF: &str = "catalogs";
const LISTS: [&str; 3] = ["templates", "widgets", "sources"];

/// A catalog the gallery reads.
#[derive(Clone, Debug, PartialEq)]
pub struct Source {
    pub url: String,
    pub name: String,
    /// glyx.org's, signed with the release key.
    pub official: bool,
    /// The public key of an added catalog's signature (base64, as `tauri signer generate` writes
    /// it, or the bare key line of a minisign `.pub`); None: it is not signed.
    pub pubkey: Option<String>,
}

impl Source {
    pub fn official() -> Self {
        Self { url: CATALOG_URL.into(), name: "glyx.org".into(), official: true, pubkey: None }
    }

    /// Whether its signature is checked at all: the official one's always, an added one's with its key.
    fn signed(&self) -> bool {
        self.official || self.pubkey.is_some()
    }

    fn info(&self) -> Value {
        json!({ "url": self.url, "name": self.name, "official": self.official, "signed": self.signed() })
    }
}

/// A catalog as last read: its document, and whether its signature checked out (or why not).
#[derive(Clone)]
pub struct Read {
    pub catalog: Value,
    pub signed: Result<(), String>,
}

/// The catalogs as last read, by URL, each good for `FRESH` (`AppState::catalogs`).
#[derive(Default)]
pub struct Cache(Mutex<HashMap<String, (Instant, Read)>>);

impl Cache {
    fn get(&self, url: &str) -> Option<Read> {
        let guard = self.0.lock().unwrap();
        let (at, r) = guard.get(url)?;
        (at.elapsed() < FRESH).then(|| r.clone())
    }

    fn remember(&self, url: &str, r: &Read) {
        self.0.lock().unwrap().insert(url.to_string(), (Instant::now(), r.clone()));
    }

    fn forget(&self, url: &str) {
        self.0.lock().unwrap().remove(url);
    }
}

/// The release key's public half, as tauri.conf.json has it (base64 of a minisign public key).
/// Dev builds can take another from `GLYX_CATALOG_PUBKEY`, for a catalog signed with a test key.
fn pubkey<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    if let Some(k) = std::env::var("GLYX_CATALOG_PUBKEY").ok().filter(|_| cfg!(debug_assertions)) {
        return Some(k);
    }
    app.config().plugins.0.get("updater")?.get("pubkey")?.as_str().map(str::to_string)
}

/// Text written as minisign writes it, or the base64 of that text, as `tauri signer` writes it.
fn minisign_text(s: &str, what: &str) -> Result<String, String> {
    let s = s.trim();
    if s.starts_with("untrusted comment:") {
        return Ok(s.to_string());
    }
    base64::engine::general_purpose::STANDARD
        .decode(s)
        .ok()
        .and_then(|b| String::from_utf8(b).ok())
        .ok_or_else(|| format!("its {what} is not valid"))
}

/// A public key as `tauri signer generate` writes it (base64 of a minisign `.pub`), a minisign
/// `.pub` itself, or its bare key line (`RW…`).
pub fn parse_pubkey(s: &str) -> Result<minisign_verify::PublicKey, String> {
    let s = s.trim();
    let bad = |e: minisign_verify::Error| format!("the key is not valid: {e}");
    if s.starts_with("RW") && !s.contains('\n') {
        if let Ok(k) = minisign_verify::PublicKey::from_base64(s) {
            return Ok(k);
        }
    }
    minisign_verify::PublicKey::decode(&minisign_text(s, "key")?).map_err(bad)
}

/// Whether `sig` (a minisign signature, or base64 of one as `tauri signer sign` writes it) is
/// that of `pubkey` (see `parse_pubkey`) over `data`.
pub fn verify(data: &[u8], sig: &str, pubkey: &str) -> Result<(), String> {
    let key = parse_pubkey(pubkey)?;
    let sig = minisign_verify::Signature::decode(&minisign_text(sig, "signature")?).map_err(|e| format!("its signature is not valid: {e}"))?;
    key.verify(data, &sig, false).map_err(|_| "its signature does not match: it is not the catalog its publisher signed".to_string())
}

/// The catalogs added on this computer, in their order.
pub fn extras(data_root: &Path) -> Vec<Source> {
    let prefs = crate::prefs::read(data_root);
    let list = prefs.get(PREF).and_then(Value::as_array).cloned().unwrap_or_default();
    list.iter()
        .filter_map(|c| {
            let url = c.get("url")?.as_str()?.to_string();
            // One saved before glyx's names were kept from added catalogs is its host now.
            let name = c.get("name").and_then(Value::as_str).filter(|n| !glyx_like(n)).map(str::to_string).unwrap_or_else(|| host_of(&url));
            let pubkey = c.get("pubkey").and_then(Value::as_str).filter(|k| !k.trim().is_empty()).map(str::to_string);
            Some(Source { url, name, official: false, pubkey })
        })
        .take(MAX_EXTRA)
        .collect()
}

fn write_extras(data_root: &Path, list: &[Source]) {
    let v: Vec<Value> = list
        .iter()
        .map(|s| {
            let mut o = json!({ "url": s.url, "name": s.name });
            if let Some(k) = &s.pubkey {
                o["pubkey"] = json!(k);
            }
            o
        })
        .collect();
    crate::prefs::update(data_root, |prefs| {
        if v.is_empty() {
            prefs.remove(PREF);
        } else {
            prefs.insert(PREF.into(), Value::Array(v));
        }
    });
}

/// Whether an added catalog's `name` would pass for glyx.org's ("glyx.org", "Glyx gallery"): the
/// gallery and the install dialog say "from <name>" and "Listed by the <name> catalog", which must
/// not read as the official gallery vouching for someone else's package. Such a catalog goes by its host.
fn glyx_like(name: &str) -> bool {
    let squashed: String = name.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect();
    squashed == "glyx" || ["glyxorg", "glyxgallery", "glyxcatalog", "glyxofficial", "officialglyx"].iter().any(|n| squashed.contains(n))
}

fn host_of(url: &str) -> String {
    Url::parse(url).ok().and_then(|u| u.host_str().map(str::to_string)).unwrap_or_else(|| url.to_string())
}

/// The address of an added catalog, when Glyx can read one there: HTTPS on a public site, and
/// not glyx.org's own.
fn check_url(url: &str) -> Result<String, String> {
    let u = Url::parse(url.trim()).map_err(|_| "This is not a web address.".to_string())?;
    if u.scheme() != "https" || crate::import::is_local_host(u.host()) {
        return Err("A catalog must be on a public site, over HTTPS.".into());
    }
    if u.host_str().is_some_and(|h| h.eq_ignore_ascii_case("glyx.org") || h.to_ascii_lowercase().ends_with(".glyx.org")) {
        return Err("glyx.org's catalog is always in the gallery.".into());
    }
    Ok(u.to_string())
}

/// The catalog of `src`: the one read in the last minutes, else read again. Dev builds read
/// the official one from `GLYX_CATALOG_FILE` (and its `.sig`) instead, as gallery_catalog does.
async fn read_source<R: Runtime>(app: &AppHandle<R>, src: &Source) -> Result<Read, String> {
    let cache = &app.state::<AppState>().catalogs;
    if let Some(r) = cache.get(&src.url) {
        return Ok(r);
    }
    let local = std::env::var("GLYX_CATALOG_FILE").ok().filter(|_| cfg!(debug_assertions) && src.official);
    let (bytes, sig) = match &local {
        Some(path) => (std::fs::read(path).map_err(|e| format!("{path}: {e}"))?, std::fs::read_to_string(format!("{path}.sig")).ok()),
        None => {
            let bytes = crate::import::download(&src.url, MAX_CATALOG).await?;
            let sig = if src.signed() {
                crate::import::download(&format!("{}.sig", src.url), 4096).await.ok().and_then(|b| String::from_utf8(b).ok())
            } else {
                None
            };
            (bytes, sig)
        }
    };
    let catalog: Value = serde_json::from_slice(&bytes).map_err(|e| format!("The catalog is damaged: {e}"))?;
    let catalog = if src.official { catalog } else { normalize(catalog, &src.url)? };
    let key = if src.official { pubkey(app) } else { src.pubkey.clone() };
    let signed = match (sig, key) {
        (_, None) if !src.official => Err("it is not signed".to_string()),
        (None, _) => Err("it has no signature".to_string()),
        (_, None) => Err("this build of Glyx has no release key".to_string()),
        (Some(sig), Some(key)) => verify(&bytes, &sig, &key),
    };
    let r = Read { catalog, signed };
    cache.remember(&src.url, &r);
    Ok(r)
}

/// How long the install verdict (import.rs stage_from) waits for the catalogs, all of them together.
pub const WAIT: Duration = Duration::from_secs(10);

/// Every catalog the gallery reads, the official one first, read side by side. With a `wait`,
/// each one not read within it is said not to have answered, on its own: one slow added catalog
/// must not cost the others' results (glyx.org's refusal of a changed package among them,
/// import.rs stage_from); its read goes on, and fills the cache for the next time. Without one,
/// each read ends on its own download timeouts: the Gallery (gallery_catalog) keeps what it is
/// given for the run, so a glyx.org that answers in 20 s must not be shown as not answering.
pub async fn read_all<R: Runtime>(app: &AppHandle<R>, wait: Option<Duration>) -> Vec<(Source, Result<Read, String>)> {
    let mut sources = vec![Source::official()];
    sources.extend(extras(&app.state::<AppState>().paths.data_root));
    let tasks: Vec<_> = sources
        .iter()
        .map(|s| {
            // Each task owns its source and app handle: it may run on after a `wait` gave up on it.
            let (app, s) = (app.clone(), s.clone());
            tauri::async_runtime::spawn(async move { read_source(&app, &s).await })
        })
        .collect();
    let deadline = wait.map(|w| tokio::time::Instant::now() + w);
    let mut out = Vec::new();
    for (s, t) in sources.into_iter().zip(tasks) {
        let joined = match deadline {
            Some(d) => tokio::time::timeout_at(d, t).await.ok(),
            None => Some(t.await),
        };
        let r = match joined {
            Some(r) => r.unwrap_or_else(|e| Err(e.to_string())),
            None => Err(format!("{} did not answer", s.name)),
        };
        out.push((s, r));
    }
    out
}

/// An added catalog's document, kept to what the gallery reads: its `name`, and in each list at
/// most MAX_ENTRIES objects with a `glyx://` link, a relative `preview` or `file` made absolute
/// from `base` (one not on HTTPS dropped), and the arrays the gallery reads made arrays.
pub fn normalize(doc: Value, base: &str) -> Result<Value, String> {
    let Value::Object(o) = doc else { return Err("This is not a Glyx catalog (it is not a JSON object).".into()) };
    if !LISTS.iter().any(|k| o.get(*k).is_some_and(Value::is_array)) {
        return Err("This is not a Glyx catalog: it lists no templates or widgets.".into());
    }
    let base = Url::parse(base).map_err(|e| e.to_string())?;
    let mut out = Map::new();
    if let Some(n) = o.get("name").and_then(Value::as_str).map(str::trim).filter(|n| !n.is_empty() && !glyx_like(n)) {
        out.insert("name".into(), json!(n.chars().take(MAX_NAME).collect::<String>()));
    }
    let https = |v: Option<&Value>| v.and_then(Value::as_str).and_then(|p| base.join(p).ok()).filter(|u| u.scheme() == "https").map(|u| u.to_string());
    let strings = |v: Option<&Value>| -> Vec<Value> {
        v.and_then(Value::as_array).map(|a| a.iter().filter(|x| x.is_string()).take(50).cloned().collect()).unwrap_or_default()
    };
    for list in LISTS {
        let items = o.get(list).and_then(Value::as_array).cloned().unwrap_or_default();
        let kept: Vec<Value> = items
            .into_iter()
            .filter_map(|it| {
                let Value::Object(mut it) = it else { return None };
                it.get("link").and_then(Value::as_str).filter(|l| l.starts_with("glyx://"))?;
                for k in ["preview", "file"] {
                    match https(it.get(k)) {
                        Some(u) => it.insert(k.into(), json!(u)),
                        None => it.remove(k),
                    };
                }
                for k in ["tags", "permissions", "widgets"] {
                    let v = strings(it.get(k));
                    it.insert(k.into(), Value::Array(v));
                }
                // What a package brings (plugins.rs compute_kinds); left out, it is a widget.
                if it.contains_key("kinds") {
                    let v = strings(it.get("kinds"));
                    it.insert("kinds".into(), Value::Array(v));
                }
                for k in ["name", "description", "pluginName", "id", "version", "plugin"] {
                    if it.get(k).is_some_and(|v| !v.is_string()) {
                        it.remove(k);
                    }
                }
                if list == "sources" && it.get("id").is_none() {
                    return None;
                }
                Some(Value::Object(it))
            })
            .take(MAX_ENTRIES)
            .collect();
        out.insert(list.into(), Value::Array(kept));
    }
    Ok(Value::Object(out))
}

/// What a signed catalog says of a widget source package.
#[derive(Debug, PartialEq)]
pub enum Verdict {
    /// The catalog lists it: this SHA-256, id and version.
    Listed,
    /// Downloaded from where the catalog keeps that package, but not what it lists: refused.
    Changed,
    /// Not in the catalog (a package of its own, or a version it does not list).
    Unlisted,
    /// The catalog could not be read or its signature did not check out: why.
    Unknown(String),
}

/// The address a catalog entry's package is downloaded from: its link's `url`, else its `file`
/// (a path on glyx.org, or an address an added catalog's normalize made absolute).
fn entry_url(e: &Value) -> Option<String> {
    let link = e.get("link").and_then(Value::as_str).and_then(|l| Url::parse(l).ok());
    let from_link = link.and_then(|u| u.query_pairs().find(|(k, _)| k == "url").map(|(_, v)| v.into_owned()));
    from_link.or_else(|| {
        let f = e.get("file").and_then(Value::as_str)?;
        if f.starts_with('/') {
            Some(format!("{SITE}{f}"))
        } else {
            f.starts_with("https://").then(|| f.to_string())
        }
    })
}

fn sources(r: &Read) -> &[Value] {
    r.catalog.get("sources").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default()
}

fn lists(r: &Read, sha: &str, id: &str, version: &str) -> bool {
    let same = |e: &Value| e.get("sha256").and_then(Value::as_str).is_some_and(|h| h.eq_ignore_ascii_case(sha));
    sources(r).iter().any(|e| same(e) && e.get("id").and_then(Value::as_str) == Some(id) && e.get("version").and_then(Value::as_str) == Some(version))
}

/// What `read` says of a package of SHA-256 `sha` (hex), plugin `id` at `version`, downloaded
/// from `from` (None: a file on this computer).
pub fn verdict(read: &Result<Read, String>, from: Option<&str>, sha: &str, id: &str, version: &str) -> Verdict {
    let r = match read {
        Ok(r) => r,
        Err(e) => return Verdict::Unknown(e.clone()),
    };
    if let Err(e) = &r.signed {
        return Verdict::Unknown(e.clone());
    }
    if lists(r, sha, id, version) {
        return Verdict::Listed;
    }
    // Only an entry that names its SHA-256 can say a download from its address is not it.
    if from.is_some_and(|u| sources(r).iter().any(|e| e.get("sha256").is_some() && entry_url(e).as_deref() == Some(u))) {
        return Verdict::Changed;
    }
    Verdict::Unlisted
}

/// What all the catalogs, together, say of a package.
#[derive(Debug, PartialEq)]
pub enum Overall {
    /// A signed catalog lists it: that catalog.
    Listed(Source),
    /// A signed catalog keeps another package at the address it came from: refused.
    Changed(Source),
    /// No signed catalog lists it; `by`: an unsigned catalog that does, named in the warning.
    Unlisted { by: Option<String> },
    /// The official catalog could not be checked (why), and no signed catalog lists it.
    Unknown(String),
}

/// What `reads` (the official catalog first, as read_all gives them) say of a package of SHA-256
/// `sha`, plugin `id` at `version`, downloaded from `from`.
pub fn verdict_all(reads: &[(Source, Result<Read, String>)], from: Option<&str>, sha: &str, id: &str, version: &str) -> Overall {
    let verdicts: Vec<(&Source, Verdict)> = reads.iter().filter(|(s, _)| s.signed()).map(|(s, r)| (s, verdict(r, from, sha, id, version))).collect();
    if let Some((s, _)) = verdicts.iter().find(|(_, v)| *v == Verdict::Listed) {
        return Overall::Listed((*s).clone());
    }
    if let Some((s, _)) = verdicts.iter().find(|(_, v)| *v == Verdict::Changed) {
        return Overall::Changed((*s).clone());
    }
    if let Some((_, Verdict::Unknown(why))) = verdicts.iter().find(|(s, _)| s.official) {
        return Overall::Unknown(why.clone());
    }
    let by = reads.iter().find(|(s, r)| !s.official && r.as_ref().is_ok_and(|r| lists(r, sha, id, version))).map(|(s, _)| s.name.clone());
    Overall::Unlisted { by }
}

/// One catalog of all `reads`, for the gallery: each list the official catalog's entries first,
/// each entry with its `catalog`; `catalogs`, one line per catalog with how it read; `signed`, the
/// official one's signature, as before. An error only when no catalog could be read.
pub fn merge(reads: Vec<(Source, Result<Read, String>)>) -> Result<Value, String> {
    let mut out = Map::new();
    for list in LISTS {
        out.insert(list.into(), json!([]));
    }
    let mut catalogs = Vec::new();
    let mut first_error = None;
    let mut any = false;
    for (src, r) in reads {
        let mut line = src.info();
        match r {
            Ok(r) => {
                any = true;
                let signed = r.signed.as_ref().map_or_else(|e| json!({ "ok": false, "why": e }), |_| json!({ "ok": true }));
                if src.official {
                    out.insert("signed".into(), signed.clone());
                    // The rest of its document (version and the like) as before.
                    if let Some(o) = r.catalog.as_object() {
                        for (k, v) in o {
                            if !LISTS.contains(&k.as_str()) {
                                out.entry(k.clone()).or_insert(v.clone());
                            }
                        }
                    }
                }
                line["verified"] = signed;
                let tag = json!({ "url": src.url, "name": src.name, "official": src.official, "signed": src.signed() && r.signed.is_ok() });
                for list in LISTS {
                    let items = r.catalog.get(list).and_then(Value::as_array).cloned().unwrap_or_default();
                    let target = out.get_mut(list).and_then(Value::as_array_mut).unwrap();
                    target.extend(items.into_iter().filter(Value::is_object).map(|mut it| {
                        it["catalog"] = tag.clone();
                        it
                    }));
                }
            }
            Err(e) => {
                line["error"] = json!(e);
                first_error.get_or_insert(e);
            }
        }
        catalogs.push(line);
    }
    if !any {
        return Err(first_error.unwrap_or_else(|| "No catalog could be read.".into()));
    }
    out.insert("catalogs".into(), Value::Array(catalogs));
    Ok(Value::Object(out))
}

/// The catalogs added on this computer, for Settings › Gallery.
#[tauri::command(async)]
pub fn catalog_list(app: AppHandle) -> Vec<Value> {
    extras(&app.state::<AppState>().paths.data_root).iter().map(Source::info).collect()
}

/// Adds the catalog at `url`, once it reads as one (and, with `pubkey`, its signature is that
/// key's). Written to this computer's prefs at once, as Settings › Gallery says.
#[tauri::command]
pub async fn catalog_add(app: AppHandle, url: String, pubkey: Option<String>) -> Result<Value, String> {
    let root = app.state::<AppState>().paths.data_root.clone();
    let url = check_url(&url)?;
    let mut list = extras(&root);
    if list.iter().any(|s| s.url == url) {
        return Err("This catalog is in the gallery already.".into());
    }
    if list.len() >= MAX_EXTRA {
        return Err(format!("The gallery takes at most {MAX_EXTRA} other catalogs. Remove one first."));
    }
    let pubkey = pubkey.map(|k| k.trim().to_string()).filter(|k| !k.is_empty());
    if let Some(k) = &pubkey {
        parse_pubkey(k).map_err(|e| format!("The public key is not valid: {}", e.trim_start_matches("the key is not valid: ")))?;
    }
    let mut src = Source { name: host_of(&url), url: url.clone(), official: false, pubkey };
    app.state::<AppState>().catalogs.forget(&url);
    let r = read_source(&app, &src).await?;
    if src.pubkey.is_some() {
        if let Err(e) = &r.signed {
            app.state::<AppState>().catalogs.forget(&url);
            return Err(format!("The catalog could not be verified: {e}."));
        }
    }
    if let Some(n) = r.catalog.get("name").and_then(Value::as_str) {
        src.name = n.to_string();
    }
    list.push(src.clone());
    write_extras(&root, &list);
    let _ = app.emit("glyx:catalogs", ());
    Ok(src.info())
}

/// Takes the catalog at `url` out of the gallery.
#[tauri::command(async)]
pub fn catalog_remove(app: AppHandle, url: String) {
    let root = app.state::<AppState>().paths.data_root.clone();
    let mut list = extras(&root);
    list.retain(|s| s.url != url);
    write_extras(&root, &list);
    app.state::<AppState>().catalogs.forget(&url);
    let _ = app.emit("glyx:catalogs", ());
}

/// A preview picture of an added catalog (the window's CSP shows pictures from glyx.org only),
/// as a `data:` URI: from a public HTTPS site, at most 1 MB, a PNG, JPEG, WebP or GIF.
#[tauri::command]
pub async fn gallery_preview(url: String) -> Result<String, String> {
    let bytes = crate::import::download(&url, 1024 * 1024).await?;
    let mime = picture_type(&bytes).ok_or("This preview is not a picture.")?;
    Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(&bytes)))
}

fn picture_type(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if b.starts_with(b"\xFF\xD8\xFF") {
        Some("image/jpeg")
    } else if b.len() > 12 && &b[..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        Some("image/webp")
    } else if b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") {
        Some("image/gif")
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // A throwaway key made for this test (`tauri signer generate`, no password), and its
    // signature over DATA (`tauri signer sign`): not the release key.
    const PUBKEY: &str = include_str!("../testdata/catalog-test.pub");
    const SIG: &str = include_str!("../testdata/catalog-test.json.sig");
    const DATA: &[u8] = include_bytes!("../testdata/catalog-test.json");

    #[test]
    fn a_catalog_signed_with_the_key_checks_out() {
        assert_eq!(verify(DATA, SIG, PUBKEY), Ok(()));
        let mut changed = DATA.to_vec();
        changed[10] ^= 1;
        assert!(verify(&changed, SIG, PUBKEY).unwrap_err().contains("does not match"));
        assert!(verify(DATA, "nope", PUBKEY).unwrap_err().contains("signature"));
    }

    #[test]
    fn keys_and_signatures_read_as_minisign_or_tauri_writes_them() {
        let b64 = |s: &str| String::from_utf8(base64::engine::general_purpose::STANDARD.decode(s.trim()).unwrap()).unwrap();
        // The .pub and .sig as minisign writes them, and the bare key line.
        let (pub_text, sig_text) = (b64(PUBKEY), b64(SIG));
        assert_eq!(verify(DATA, &sig_text, &pub_text), Ok(()));
        let line = pub_text.lines().nth(1).unwrap();
        assert_eq!(verify(DATA, SIG, line), Ok(()));
        assert!(parse_pubkey("not a key").is_err());
    }

    fn signed(sources: Value) -> Result<Read, String> {
        Ok(Read { catalog: json!({ "sources": sources }), signed: Ok(()) })
    }

    #[test]
    fn a_package_is_the_gallerys_by_its_sha256_id_and_version() {
        let sha = "ab".repeat(32);
        let r = signed(json!([{ "id": "cleon.pomodoro", "version": "1.0.0", "sha256": sha, "link": "glyx://install?url=https://glyx.org/catalog/sources/cleon.pomodoro.zip" }]));
        let from = Some("https://glyx.org/catalog/sources/cleon.pomodoro.zip");
        assert_eq!(verdict(&r, from, &sha.to_uppercase(), "cleon.pomodoro", "1.0.0"), Verdict::Listed);
        // From a file on this computer too.
        assert_eq!(verdict(&r, None, &sha, "cleon.pomodoro", "1.0.0"), Verdict::Listed);
        // The gallery's address, other bytes: changed on the way or on the server.
        assert_eq!(verdict(&r, from, &"cd".repeat(32), "cleon.pomodoro", "1.0.0"), Verdict::Changed);
        // Somewhere else, or another version of it: not the gallery's, nothing more said.
        assert_eq!(verdict(&r, Some("https://example.com/p.zip"), &"cd".repeat(32), "cleon.pomodoro", "1.0.0"), Verdict::Unlisted);
        assert_eq!(verdict(&r, None, &sha, "cleon.pomodoro", "1.0.1"), Verdict::Unlisted);
    }

    #[test]
    fn an_unsigned_catalog_vouches_for_nothing() {
        let sha = "ab".repeat(32);
        let r = Ok(Read { catalog: json!({ "sources": [{ "id": "a.b", "version": "1", "sha256": sha }] }), signed: Err("it has no signature".into()) });
        assert_eq!(verdict(&r, None, &sha, "a.b", "1"), Verdict::Unknown("it has no signature".into()));
        assert_eq!(verdict(&Err("offline".into()), None, &sha, "a.b", "1"), Verdict::Unknown("offline".into()));
        // An entry without its SHA-256 (an older catalog) says nothing of a download from its address.
        let old = signed(json!([{ "id": "a.b", "version": "1", "file": "/catalog/sources/a.b.zip" }]));
        assert_eq!(verdict(&old, Some("https://glyx.org/catalog/sources/a.b.zip"), &sha, "a.b", "1"), Verdict::Unlisted);
    }

    fn extra(name: &str, key: bool) -> Source {
        Source { url: format!("https://{name}.example/catalog.json"), name: name.into(), official: false, pubkey: key.then(|| "k".into()) }
    }

    #[test]
    fn every_catalog_is_asked_and_only_signed_ones_vouch() {
        let sha = "ab".repeat(32);
        let entry = json!([{ "id": "acme.x", "version": "1", "sha256": sha, "link": "glyx://install?url=https://acme.example/x.zip" }]);
        let official = (Source::official(), signed(json!([])));
        let unsigned_read = Ok(Read { catalog: json!({ "sources": entry }), signed: Err("it is not signed".into()) });
        // Listed by a signed added catalog.
        let reads = vec![official.clone(), (extra("acme", true), signed(entry.clone()))];
        assert_eq!(verdict_all(&reads, None, &sha, "acme.x", "1"), Overall::Listed(extra("acme", true)));
        // Its address, other bytes: refused.
        assert_eq!(verdict_all(&reads, Some("https://acme.example/x.zip"), &"cd".repeat(32), "acme.x", "1"), Overall::Changed(extra("acme", true)));
        // An unsigned catalog lists it: still unverified, but named.
        let reads = vec![official.clone(), (extra("acme", false), unsigned_read)];
        assert_eq!(verdict_all(&reads, None, &sha, "acme.x", "1"), Overall::Unlisted { by: Some("acme".into()) });
        // Nor can an unsigned catalog refuse a download from its address.
        assert_eq!(verdict_all(&reads, Some("https://acme.example/x.zip"), &"cd".repeat(32), "acme.x", "1"), Overall::Unlisted { by: None });
        // glyx.org offline and nothing signed lists it: unknown, as before.
        let reads = vec![(Source::official(), Err("offline".into())), (extra("acme", true), signed(json!([])))];
        assert_eq!(verdict_all(&reads, None, &sha, "acme.x", "1"), Overall::Unknown("offline".into()));
    }

    #[test]
    fn an_added_catalog_is_kept_to_what_the_gallery_reads() {
        let doc = json!({
            "name": "  Acme plugins  ",
            "sources": [
                { "id": "acme.x", "version": "1", "link": "glyx://install?url=https://acme.example/x.zip", "preview": "previews/x.png", "permissions": "all", "tags": ["dev", 3], "kinds": ["companion", 1] },
                { "id": "acme.y", "link": "https://elsewhere/y.zip" },
                { "link": "glyx://install?url=https://acme.example/z.zip" },
                "nope"
            ],
            "templates": [{ "name": "T", "link": "glyx://import?url=https://acme.example/t.yml", "preview": "http://acme.example/t.png" }]
        });
        let n = normalize(doc, "https://acme.example/glyx/catalog.json").unwrap();
        assert_eq!(n["name"], "Acme plugins");
        let s = n["sources"].as_array().unwrap();
        assert_eq!(s.len(), 1);
        assert_eq!(s[0]["preview"], "https://acme.example/glyx/previews/x.png");
        assert_eq!(s[0]["permissions"], json!([]));
        assert_eq!(s[0]["tags"], json!(["dev"]));
        assert_eq!(s[0]["kinds"], json!(["companion"]));
        assert!(n["templates"][0].get("preview").is_none());
        assert_eq!(n["widgets"], json!([]));
        // A name that would pass for glyx.org's is dropped: the catalog goes by its host (catalog_add).
        for name in ["glyx.org", "Glyx", "GLYX Gallery", "The glyx-org catalog", "Official Glyx"] {
            assert!(normalize(json!({ "name": name, "sources": [] }), "https://a.example/c.json").unwrap().get("name").is_none(), "{name}");
        }
        assert_eq!(normalize(json!({ "name": "Glyx widgets by Acme", "sources": [] }), "https://a.example/c.json").unwrap()["name"], "Glyx widgets by Acme");
        assert!(normalize(json!({ "pages": [] }), "https://a.example/c.json").is_err());
        assert!(normalize(json!([]), "https://a.example/c.json").is_err());
    }

    #[test]
    fn the_gallery_gets_one_catalog_naming_where_each_entry_is_from() {
        let reads = vec![
            (Source::official(), Ok(Read { catalog: json!({ "version": 1, "sources": [{ "id": "glyx.a" }] }), signed: Ok(()) })),
            (extra("acme", false), Ok(Read { catalog: json!({ "sources": [{ "id": "acme.x" }], "templates": [] }), signed: Err("it is not signed".into()) })),
            (extra("down", false), Err("offline".into())),
        ];
        let m = merge(reads).unwrap();
        assert_eq!(m["version"], 1);
        assert_eq!(m["signed"], json!({ "ok": true }));
        assert_eq!(m["sources"][0]["catalog"]["official"], true);
        assert_eq!(m["sources"][1]["catalog"]["name"], "acme");
        assert_eq!(m["sources"][1]["catalog"]["signed"], false);
        assert_eq!(m["catalogs"][2]["error"], "offline");
        assert!(merge(vec![(Source::official(), Err("offline".into()))]).is_err());
    }

    #[test]
    fn only_public_https_catalogs_can_be_added() {
        assert!(check_url("https://acme.example/catalog.json").is_ok());
        assert!(check_url("http://acme.example/catalog.json").is_err());
        assert!(check_url("https://192.168.1.4/catalog.json").is_err());
        assert!(check_url("https://glyx.org/catalog/catalog.json").is_err());
        assert!(check_url("catalog.json").is_err());
        assert_eq!(picture_type(b"\x89PNG\r\n\x1a\nrest"), Some("image/png"));
        assert_eq!(picture_type(b"<svg"), None);
    }
}
