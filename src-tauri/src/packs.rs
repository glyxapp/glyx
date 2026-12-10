//! Packs (docs/packs.md): data a plugin reads but does not ship, such as the full word lists of
//! the Vocabulary widget, one language at a time, and its pictures. A pack is a zip of data files
//! only (JSON and pictures, never a script), unpacked to `<data>\packs\<plugin>\<pack>`.
//!
//! The official packs are listed in `packs.lock.json`, written by tools/vocab/build.mjs and built
//! into the app: id, version, file, size and SHA-256. They are published with each release
//! (release.yml) and downloaded when a widget's options need one: an option marked
//! `"packs": true` in the manifest, whose value a pack `provides`. Nothing else asks for a
//! download, so a user who only learns Japanese never gets the English words.
//!
//! The page reads a pack's JSON through the bridge (`packs.list`, `packs.read`, as its CSP
//! allows no fetch) and shows its pictures from `_packs/<pack>/<path>` (protocol.rs).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::error::{CallError, Code, CallResult, OrInternal};
use crate::state::{AppState, Runtime as Rt};

/// A pack as downloaded, before it is unpacked.
const MAX_DOWNLOAD: usize = 32 * 1024 * 1024;
const MAX_UNPACKED: u64 = 64 * 1024 * 1024;
const MAX_FILES: usize = 5000;
/// One JSON file read by a page.
const MAX_READ: u64 = 8 * 1024 * 1024;
/// The files a pack may hold: data, never code.
const EXTENSIONS: [&str; 5] = ["json", "svg", "png", "webp", "woff2"];
/// A failed download is tried again on the next reload, not sooner than this, and on its own
/// after this, twice that, four times that (a network that was not ready yet at sign-in); then
/// on a reload, a reconnect or a click only, so a missing file is not asked for all day.
const RETRY_AFTER: Duration = Duration::from_secs(30);
const AUTO_RETRIES: u32 = 3;
/// Where the release keeps the packs of this version (release.yml uploads them).
const RELEASE_URL: &str = concat!("https://github.com/glyxapp/glyx/releases/download/v", env!("CARGO_PKG_VERSION"), "/");

/// An official pack, as `packs.lock.json` lists it.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Official {
    pub id: String,
    #[serde(rename = "for")]
    pub plugin: String,
    /// The content's version (a hash of what is in it), not the zip's: compressing again does
    /// not make users download it again.
    pub version: String,
    pub file: String,
    pub size: u64,
    pub sha256: String,
    #[serde(default)]
    pub name: Value,
    /// Option values this pack serves: `{ "language": ["ja"] }`.
    #[serde(default)]
    pub provides: HashMap<String, Vec<String>>,
}

#[derive(Deserialize)]
struct Lock {
    packs: Vec<Official>,
}

/// `manifest.json` of a pack.
#[derive(Debug, Clone, Deserialize)]
struct PackManifest {
    id: String,
    kind: String,
    #[serde(rename = "for")]
    plugin: String,
    version: String,
    #[serde(default)]
    name: Value,
    #[serde(default)]
    provides: HashMap<String, Vec<String>>,
    #[serde(default)]
    credit: Value,
}

/// A pack on this computer.
#[derive(Debug, Clone, Serialize)]
pub struct Installed {
    pub id: String,
    pub version: String,
    pub name: Value,
    pub provides: HashMap<String, Vec<String>>,
    pub credit: Value,
    /// Bytes on disk.
    pub bytes: u64,
}

enum Status {
    Downloading,
    /// `tries`: failures in a row since the last reconnect or click.
    Failed { error: String, at: Instant, tries: u32 },
}

fn status() -> &'static Mutex<HashMap<(String, String), Status>> {
    static S: OnceLock<Mutex<HashMap<(String, String), Status>>> = OnceLock::new();
    S.get_or_init(Mutex::default)
}

pub fn official() -> &'static [Official] {
    static L: OnceLock<Vec<Official>> = OnceLock::new();
    L.get_or_init(|| match serde_json::from_str::<Lock>(include_str!("../packs.lock.json")) {
        Ok(l) => l.packs,
        Err(e) => {
            log::error!("packs.lock.json: {e}");
            Vec::new()
        }
    })
}

pub fn root(state: &AppState) -> PathBuf {
    state.paths.data_root.join("packs")
}

/// A name that is one plain path segment (a plugin or pack id).
fn plain(s: &str) -> bool {
    crate::plugins::valid_id(s)
}

/// `a/b/c.json` as a path under a pack, or None when a segment could leave it.
fn relative(rel: &str) -> Option<PathBuf> {
    if rel.is_empty() || rel.split('/').any(|s| s.is_empty() || s == "." || s == ".." || s.contains(['\\', ':', '%'])) {
        return None;
    }
    Some(PathBuf::from(rel))
}

fn extension_ok(p: &Path) -> bool {
    p.extension().and_then(|e| e.to_str()).is_some_and(|e| EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
}

/// The bytes each pack's folder takes, by folder: walked once, not at every `packs.list` (a pack
/// may hold thousands of pictures, and every page of a plugin with packs lists them), and
/// forgotten when a pack is installed or removed there (`forget_size`).
fn sizes() -> &'static Mutex<HashMap<PathBuf, u64>> {
    static S: OnceLock<Mutex<HashMap<PathBuf, u64>>> = OnceLock::new();
    S.get_or_init(Mutex::default)
}

fn size_of(dir: &Path) -> u64 {
    if let Some(n) = sizes().lock().unwrap().get(dir) {
        return *n;
    }
    let n = dir_size(dir);
    sizes().lock().unwrap().insert(dir.to_path_buf(), n);
    n
}

fn forget_size(dir: &Path) {
    sizes().lock().unwrap().remove(dir);
}

fn dir_size(p: &Path) -> u64 {
    std::fs::read_dir(p).map_or(0, |rd| {
        rd.flatten()
            .map(|e| match e.file_type() {
                Ok(t) if t.is_dir() => dir_size(&e.path()),
                Ok(_) => e.metadata().map_or(0, |m| m.len()),
                Err(_) => 0,
            })
            .sum()
    })
}

/// The packs of `plugin` on this computer.
pub fn installed(root: &Path, plugin: &str) -> Vec<Installed> {
    let Ok(rd) = std::fs::read_dir(root.join(plugin)) else { return Vec::new() };
    let mut out: Vec<Installed> = rd
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                return None;
            }
            let m: PackManifest = serde_json::from_slice(&std::fs::read(e.path().join("manifest.json")).ok()?).ok()?;
            (m.id == name && m.plugin == plugin && m.kind == "pack").then(|| Installed {
                id: m.id,
                version: m.version,
                name: m.name,
                provides: m.provides,
                credit: m.credit,
                bytes: size_of(&e.path()),
            })
        })
        .collect();
    out.sort_by(|a, b| a.id.cmp(&b.id));
    out
}

/// The official packs the widgets' options need: for each widget, each option marked
/// `"packs": true`, the pack of that plugin that provides its value (written or default).
pub fn wanted(rt: &Rt) -> Vec<Official> {
    let mut out: Vec<Official> = Vec::new();
    // Not a mini app's own instance (`@app:`): it runs for every installed app, card or not, so
    // installing Vocab would pull in a pack for a language nobody chose.
    for inst in rt.instances.iter().filter(|(id, _)| crate::config::app_of(id).is_none()).map(|(_, i)| i) {
        let Some(plugin) = rt.plugins.get(&inst.plugin_id) else { continue };
        for (key, spec) in &plugin.manifest.config {
            if spec.get("packs") != Some(&Value::Bool(true)) {
                continue;
            }
            let value = inst.config.get(key).filter(|v| !v.is_null()).or_else(|| spec.get("default"));
            let Some(value) = value.and_then(Value::as_str) else { continue };
            for o in official() {
                if o.plugin == inst.plugin_id && o.provides.get(key).is_some_and(|v| v.iter().any(|x| x == value)) && !out.iter().any(|x| x.id == o.id) {
                    out.push(o.clone());
                }
            }
        }
    }
    out
}

fn tell<R: Runtime>(app: &AppHandle<R>, plugin: &str) {
    let _ = app.emit_to("main", "glyx:packs", json!({ "plugin": plugin }));
}

/// Downloads the packs the widgets need and do not have (or have an older version of). Called
/// after every reload of glyx.yml, and with `now` when the computer is back online: what failed
/// offline is tried again at once, however recently.
pub fn ensure<R: Runtime>(app: &AppHandle<R>, now: bool) {
    let state = app.state::<AppState>();
    let want = wanted(&state.runtime.read().unwrap());
    let root = root(&state);
    for o in want {
        if !installed(&root, &o.plugin).iter().any(|i| i.id == o.id && i.version == o.version) {
            get(app, &root, o, now);
        }
    }
}

/// Starts downloading `o` unless it is under way, or failed a moment ago (unless `now`: a click
/// on Download, the network back). A pack already here is downloaded again (a click on Download
/// again, for one that is damaged).
fn get<R: Runtime>(app: &AppHandle<R>, root: &Path, o: Official, now: bool) {
    let key = (o.plugin.clone(), o.id.clone());
    let tries;
    {
        let mut s = status().lock().unwrap();
        tries = match s.get(&key) {
            Some(Status::Downloading) => return,
            Some(Status::Failed { at, .. }) if !now && at.elapsed() < RETRY_AFTER => return,
            Some(Status::Failed { tries, .. }) if !now => *tries,
            _ => 0,
        };
        s.insert(key.clone(), Status::Downloading);
    }
    tell(app, &o.plugin);
    let app = app.clone();
    let root = root.to_path_buf();
    tauri::async_runtime::spawn(async move {
        // Hashing, unzipping and writing tens of megabytes would hold an async worker: they run
        // on a blocking thread.
        let result = match fetch(&o).await {
            Ok(bytes) => {
                let o = o.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    check(&bytes, &o)?;
                    let files = unpack(&bytes, &o)?;
                    let installed = crate::import::install_dir(&root.join(&o.plugin), &o.id, &files);
                    forget_size(&root.join(&o.plugin).join(&o.id));
                    installed
                })
                .await
                .unwrap_or_else(|e| Err(format!("Cannot install the pack: {e}")))
            }
            Err(e) => Err(e),
        };
        {
            let mut s = status().lock().unwrap();
            match result {
                Ok(()) => s.remove(&key),
                Err(error) => {
                    log::warn!("pack {}: {error}", o.id);
                    let tries = tries + 1;
                    if tries <= AUTO_RETRIES {
                        let app = app.clone();
                        tauri::async_runtime::spawn(async move {
                            tokio::time::sleep(RETRY_AFTER * (1 << (tries - 1))).await;
                            // Only what is still wanted then (the widget may be gone).
                            ensure(&app, false);
                        });
                    }
                    s.insert(key, Status::Failed { error, at: Instant::now(), tries })
                }
            };
        }
        tell(&app, &o.plugin);
    });
}

/// The zip of `o`: from the release, or in dev builds from `GLYX_PACKS_DIR`, else the repo's
/// dist/packs when tools/vocab/build.mjs wrote it, checked against the SHA-256 the app was built with.
async fn fetch(o: &Official) -> Result<Vec<u8>, String> {
    let local = if cfg!(debug_assertions) {
        std::env::var_os("GLYX_PACKS_DIR")
            .map(PathBuf::from)
            .or_else(|| Some(PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../dist/packs"))).filter(|d| d.is_dir()))
    } else {
        None
    };
    match local {
        // Dev builds only, from this computer's disk.
        Some(dir) => std::fs::read(dir.join(&o.file)).map_err(|e| format!("{}: {e}", o.file)),
        None => crate::import::download(&format!("{RELEASE_URL}{}", o.file), MAX_DOWNLOAD).await,
    }
}

/// Whether `bytes` are the zip of `o` this version of Glyx was built with (its SHA-256).
fn check(bytes: &[u8], o: &Official) -> Result<(), String> {
    if !crate::import::sha256_hex(bytes).eq_ignore_ascii_case(&o.sha256) {
        return Err(format!("{} is not the file this version of Glyx expects (its SHA-256 differs).", o.file));
    }
    Ok(())
}

/// The files of a pack's zip, checked: safe paths, data files only, within the limits, and a
/// manifest that names `o`.
fn unpack(bytes: &[u8], o: &Official) -> Result<Vec<(PathBuf, Vec<u8>)>, String> {
    let data_only = |path: &Path| if extension_ok(path) { Ok(()) } else { Err(format!("{} contains {}, which is not a data file.", o.file, path.display())) };
    let files = crate::import::unzip(bytes, &o.file, MAX_FILES, MAX_UNPACKED, data_only)?;
    let raw = &files.iter().find(|(p, _)| p == Path::new("manifest.json")).ok_or_else(|| format!("{} has no manifest.json.", o.file))?.1;
    let m: PackManifest = serde_json::from_slice(raw).map_err(|e| format!("{}: manifest.json: {e}", o.file))?;
    if m.kind != "pack" || m.id != o.id || m.plugin != o.plugin || m.version != o.version {
        return Err(format!("{}: its manifest.json does not describe {} {}.", o.file, o.id, o.version));
    }
    Ok(files)
}

/// What the Settings and a plugin's page see of `plugin`'s packs: those here, and the official
/// ones with their state ("installed", "update", "missing", "downloading", "failed").
pub fn list(state: &AppState, plugin: &str) -> Value {
    let root = root(state);
    let here = installed(&root, plugin);
    let wanted = wanted(&state.runtime.read().unwrap());
    let s = status().lock().unwrap();
    let offered: Vec<Value> = official()
        .iter()
        .filter(|o| o.plugin == plugin)
        .map(|o| {
            let have = here.iter().find(|i| i.id == o.id);
            let (st, error) = match (s.get(&(o.plugin.clone(), o.id.clone())), have) {
                (Some(Status::Downloading), _) => ("downloading", None),
                (_, Some(i)) if i.version == o.version => ("installed", None),
                (Some(Status::Failed { error, .. }), _) => ("failed", Some(error.clone())),
                (_, Some(_)) => ("update", None),
                (None, None) => ("missing", None),
            };
            json!({
                "id": o.id, "name": o.name, "version": o.version, "size": o.size, "provides": o.provides,
                "state": st, "error": error, "used": wanted.iter().any(|w| w.id == o.id),
            })
        })
        .collect();
    json!({ "installed": here, "offered": offered })
}

/// `list` for every plugin that has packs here or offered.
pub fn list_all(state: &AppState) -> Value {
    let root = root(state);
    let mut plugins: Vec<String> = official().iter().map(|o| o.plugin.clone()).collect();
    if let Ok(rd) = std::fs::read_dir(&root) {
        plugins.extend(rd.flatten().map(|e| e.file_name().to_string_lossy().to_string()).filter(|n| plain(n)));
    }
    plugins.sort();
    plugins.dedup();
    let mut out = serde_json::Map::new();
    for p in plugins {
        out.insert(p.clone(), list(state, &p));
    }
    Value::Object(out)
}

/// A JSON file of one of `plugin`'s packs, for its page (`packs.read`).
pub fn read(state: &AppState, plugin: &str, pack: &str, rel: &str) -> CallResult<Value> {
    let rel = relative(rel).filter(|p| p.extension().is_some_and(|e| e == "json")).ok_or_else(|| CallError::bad_args("path must be a .json file in the pack"))?;
    if !plain(pack) {
        return Err(CallError::bad_args("pack must be a pack id"));
    }
    let path = root(state).join(plugin).join(pack).join(rel);
    let meta = std::fs::metadata(&path).map_err(|_| CallError::new(Code::NotFound, format!("{pack} has no such file")))?;
    if meta.len() > MAX_READ {
        return Err(CallError::new(Code::TooLarge, format!("files over {} MB are not read", MAX_READ >> 20)));
    }
    let bytes = std::fs::read(&path).or_internal()?;
    serde_json::from_slice(&bytes).map_err(|e| CallError::internal(format!("{pack}: {e}")))
}

/// The file `_packs/<pack>/<path>` of a plugin's page names (protocol.rs), when it is a data
/// file of one of that plugin's packs.
pub fn file(state: &AppState, plugin: &str, rest: &str) -> Option<PathBuf> {
    let (pack, rel) = rest.split_once('/')?;
    let rel = relative(rel).filter(|p| extension_ok(p))?;
    (plain(plugin) && plain(pack)).then(|| root(state).join(plugin).join(pack).join(rel))
}

fn find(plugin: &str, id: &str) -> Result<Official, String> {
    official().iter().find(|o| o.plugin == plugin && o.id == id).cloned().ok_or_else(|| format!("No pack {id} for {plugin}."))
}

/// Settings › Widget data: download a pack now (no widget needs it yet, or it failed).
#[tauri::command(async)]
pub fn packs_get(app: AppHandle, plugin: String, id: String) -> Result<(), String> {
    let o = find(&plugin, &id)?;
    let root = root(&app.state::<AppState>());
    get(&app, &root, o, true);
    Ok(())
}

/// Settings › Widget data: remove a pack no widget needs.
#[tauri::command(async)]
pub fn packs_remove(app: AppHandle, plugin: String, id: String) -> Result<(), String> {
    if !plain(&plugin) || !plain(&id) {
        return Err("Not a pack.".into());
    }
    let state = app.state::<AppState>();
    if wanted(&state.runtime.read().unwrap()).iter().any(|o| o.plugin == plugin && o.id == id) {
        return Err("A widget uses this pack: change its options first.".into());
    }
    // Held while it is removed, so a download of it does not start meanwhile.
    let mut s = status().lock().unwrap();
    if matches!(s.get(&(plugin.clone(), id.clone())), Some(Status::Downloading)) {
        return Err("This pack is downloading: remove it once that is done.".into());
    }
    let dir = root(&state).join(&plugin);
    let _writing = crate::locations::writing(&dir.join(&id)).map_err(|e| e.message)?;
    remove(&dir, &id)?;
    s.remove(&(plugin.clone(), id));
    drop(s);
    tell(&app, &plugin);
    Ok(())
}

/// Removes pack `id` from `dir` all at once: it is renamed aside first (a dot folder, which is
/// never listed as a pack), so a file that cannot be deleted (held open by an antivirus, say)
/// leaves no half pack behind; what is left aside goes the next time.
fn remove(dir: &Path, id: &str) -> Result<(), String> {
    let aside = dir.join(format!(".{id}.removing"));
    let _ = std::fs::remove_dir_all(&aside);
    std::fs::rename(dir.join(id), &aside).map_err(|e| format!("Cannot remove {id}: {e}"))?;
    forget_size(&dir.join(id));
    if let Err(e) = std::fs::remove_dir_all(&aside) {
        log::warn!("pack {id}: removed, but {} is left: {e}", aside.display());
    }
    Ok(())
}

#[tauri::command(async)]
pub fn packs_list(state: tauri::State<'_, AppState>) -> Value {
    list_all(&state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn zip_of(files: &[(&str, &[u8])]) -> Vec<u8> {
        let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, data) in files {
            w.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
            std::io::Write::write_all(&mut w, data).unwrap();
        }
        w.finish().unwrap().into_inner()
    }

    fn official_ja() -> Official {
        Official {
            id: "cleon.vocab-ja".into(),
            plugin: "cleon.vocab".into(),
            version: "abc".into(),
            file: "cleon.vocab-ja-abc.zip".into(),
            size: 0,
            sha256: String::new(),
            name: Value::Null,
            provides: HashMap::from([("language".into(), vec!["ja".into()])]),
        }
    }

    const MANIFEST: &[u8] = br#"{"id":"cleon.vocab-ja","kind":"pack","for":"cleon.vocab","version":"abc"}"#;

    #[test]
    fn unpacks_data_files() {
        let z = zip_of(&[("manifest.json", MANIFEST), ("jlpt-n5.json", b"{}"), ("img/1f34e.svg", b"<svg/>")]);
        let files = unpack(&z, &official_ja()).unwrap();
        assert_eq!(files.len(), 3);
    }

    #[test]
    fn refuses_code_and_other_packs() {
        let z = zip_of(&[("manifest.json", MANIFEST), ("evil.js", b"alert(1)")]);
        assert!(unpack(&z, &official_ja()).unwrap_err().contains("not a data file"));
        let other = br#"{"id":"cleon.vocab-en","kind":"pack","for":"cleon.vocab","version":"abc"}"#;
        let z = zip_of(&[("manifest.json", other)]);
        assert!(unpack(&z, &official_ja()).unwrap_err().contains("does not describe"));
        let z = zip_of(&[("jlpt-n5.json", b"{}")]);
        assert!(unpack(&z, &official_ja()).unwrap_err().contains("no manifest.json"));
    }

    #[test]
    fn a_pack_is_checked_as_a_package_is() {
        // The same checks as a widget source package (import::unzip): no two names that are one
        // file on Windows, no path out of the pack.
        let z = zip_of(&[("manifest.json", MANIFEST), ("a.json", b"{}"), ("A.JSON", b"[]")]);
        assert!(unpack(&z, &official_ja()).unwrap_err().contains("same file"));
        let z = zip_of(&[("manifest.json", MANIFEST), ("../a.json", b"{}")]);
        assert!(unpack(&z, &official_ja()).unwrap_err().contains("unsafe path"));
    }

    #[test]
    fn sizes_are_walked_once_until_the_pack_changes() {
        let root = std::env::temp_dir().join(format!("glyx-packs-size-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let pack = root.join("cleon.vocab").join("cleon.vocab-ja");
        std::fs::create_dir_all(pack.join("img")).unwrap();
        std::fs::write(pack.join("manifest.json"), MANIFEST).unwrap();
        let bytes = || installed(&root, "cleon.vocab")[0].bytes;
        assert_eq!(bytes(), MANIFEST.len() as u64);
        // Listed again: not walked again.
        std::fs::write(pack.join("img/a.svg"), b"<svg/>").unwrap();
        assert_eq!(bytes(), MANIFEST.len() as u64);
        // Installed again or removed: walked anew.
        forget_size(&pack);
        assert_eq!(bytes(), MANIFEST.len() as u64 + 6);
        remove(&root.join("cleon.vocab"), "cleon.vocab-ja").unwrap();
        assert!(!sizes().lock().unwrap().contains_key(&pack));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn paths_stay_in_the_pack() {
        assert!(relative("jlpt-n5.json").is_some());
        assert!(relative("img/flat/1f34e.svg").is_some());
        for bad in ["", "../x.json", "a//b.json", "a/./b.json", "a\\b.json", "c:x.json", "%2e%2e/x.json"] {
            assert!(relative(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn removes_a_pack_at_once() {
        let dir = std::env::temp_dir().join(format!("glyx-packs-remove-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("cleon.vocab-ja/img")).unwrap();
        std::fs::write(dir.join("cleon.vocab-ja/manifest.json"), MANIFEST).unwrap();
        std::fs::write(dir.join("cleon.vocab-ja/img/a.svg"), b"<svg/>").unwrap();
        // Left aside by a removal that could not finish.
        std::fs::create_dir_all(dir.join(".cleon.vocab-ja.removing")).unwrap();
        remove(&dir, "cleon.vocab-ja").unwrap();
        assert!(!dir.join("cleon.vocab-ja").exists());
        assert!(!dir.join(".cleon.vocab-ja.removing").exists());
        assert!(remove(&dir, "cleon.vocab-ja").is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A mini app's own instance wants no pack; a card of it with a language that has one does.
    #[test]
    fn an_apps_own_instance_wants_no_pack() {
        let mut plugins = HashMap::new();
        let root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        crate::plugins::discover(&root.join("../plugins"), true, &mut plugins, &mut Vec::new());
        // Vocabulary is a package from the gallery (packages/), as the user would install it.
        crate::plugins::discover(&root.join("../packages"), false, &mut plugins, &mut Vec::new());
        let (instances, _) = crate::state::build_apps(&Default::default(), &plugins, &|_, _, _| None);
        let mut own = instances["@app:cleon.vocab"].clone();
        let mut rt = Rt { plugins, instances, ..Default::default() };
        own.config["language"] = Value::String("ja".into());
        rt.instances.insert("@app:cleon.vocab".into(), own.clone());
        assert!(wanted(&rt).is_empty());
        rt.instances.insert("vocab-1".into(), own);
        if official().iter().any(|o| o.plugin == "cleon.vocab" && o.provides.get("language").is_some_and(|l| l.iter().any(|x| x == "ja"))) {
            assert!(!wanted(&rt).is_empty());
        }
    }

    #[test]
    fn the_lock_parses() {
        // Built into the app: a lock that does not parse would offer no packs at all.
        serde_json::from_str::<Lock>(include_str!("../packs.lock.json")).unwrap();
    }
}
