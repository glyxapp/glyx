//! Imports (DESIGN.md §9.4): templates (a whole config), widgets (one configured widget),
//! widget sources (plugin packages) and bundles of the user's data (`.glyx.json`,
//! docs/widget-data.md §8.8). They arrive as `glyx://` links from glyx.org, as files dropped on
//! the window or picked in Settings, or as a path on the command line. Nothing changes until the
//! user confirms the summary in the shell.
//!
//! - `glyx://import?c=<base64url(deflate-raw(json))>` or `glyx://import?url=<https .yml/.json>`
//! - `glyx://add?w=<base64url(deflate-raw(json))>` or `glyx://add?url=<https .json>`
//! - `glyx://install?url=<https .zip>` (Advanced edition)

use std::collections::{HashMap, HashSet};
use std::io::{Cursor, Read};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

use base64::Engine;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
use url::{Host, Url};

use crate::backup::{self, Bundle};
use crate::catalog;
use crate::config::{self, Config, WidgetCfg};
use crate::plugins::{self, Manifest, Plugin};
use crate::error::{CallError, Code, CallResult, OrInternal};
use crate::settings::{self, Patch};
use crate::state::AppState;

mod diff;
use diff::{fixed_secrets, follow_label, keep_share, page_label, rekey, summarize};

/// Templates and widgets are small; anything bigger is rejected (also guards the inflater).
const MAX_TEXT: usize = 512 * 1024;
/// A widget source package, downloaded and unpacked.
const MAX_PACKAGE: usize = 12 * 1024 * 1024;
/// A bundle of the user's data: their own data alone may take 5 MB, encoded more (§8.8).
const MAX_BUNDLE: usize = 16 * 1024 * 1024;
const MAX_UNPACKED: u64 = 16 * 1024 * 1024;
const MAX_FILES: usize = 300;

#[derive(Clone, Copy, Debug, PartialEq)]
enum Kind {
    Template,
    Widget,
    Source,
    Bundle,
}

/// What a template adds: its pages, named so none takes the name of one of yours, and its look
/// (`theme`, and `moments` when you have none), used only when the dialog asks for it.
struct Pages {
    pages: Vec<Value>,
    /// The id the template ran each widget of each page under (written in it, or its number):
    /// what a widget of it placed again (`use`) names.
    ran: Vec<Vec<String>>,
    theme: Option<Value>,
    moments: Option<Value>,
    /// The revision of glyx.yml the summary was made against.
    rev: String,
}

#[derive(Debug)]
struct Package {
    manifest: Manifest,
    files: Vec<(PathBuf, Vec<u8>)>,
}

enum Pending {
    /// A config that replaces glyx.yml (a bundle's), and the revision of glyx.yml its summary
    /// was made against.
    Template(Value, String),
    /// A template's pages, added beside yours (DESIGN.md §9.4).
    Pages(Box<Pages>),
    Widget(Value),
    Source(Box<Package>),
    /// A bundle, and the revision of glyx.yml its summary was made against.
    Bundle(Box<(Bundle, String)>),
}

#[derive(Default)]
pub struct ImportSlot {
    pending: Option<Pending>,
    /// Names the import the shell shows; Apply must name it too (see `import_apply`).
    nonce: u64,
    /// What the shell shows: the summary, or the error for an import that failed.
    summary: Option<Value>,
}

/// The arguments of a second launch as the running Glyx is to read them: a file named from the
/// folder that launch was started in (`glyx template.yml` in a terminal) is looked for there, not
/// in the folder the running one started in, where it was not found and nothing happened.
pub fn args_from(cwd: &Path, args: &[String]) -> Vec<String> {
    let there = |a: &String| !a.starts_with("glyx://") && !a.starts_with('-') && Path::new(a).is_relative() && is_import_file(Path::new(a));
    args.iter().map(|a| if there(a) { cwd.join(a).to_string_lossy().into_owned() } else { a.clone() }).collect()
}

/// Handles startup / second-instance arguments: `glyx://` links and file paths.
pub fn handle_args<R: Runtime>(app: &AppHandle<R>, args: &[String]) {
    for arg in args {
        if arg.starts_with("glyx://") {
            return from_link(app, arg);
        }
        let path = Path::new(arg);
        if is_import_file(path) && path.is_file() {
            return open_file(app, path);
        }
    }
}

/// A file to import, from the command line or picked in Settings (backup.rs data_import_pick).
pub fn open_file<R: Runtime>(app: &AppHandle<R>, path: &Path) {
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let max = max_size(&name);
    let read = std::fs::metadata(path)
        .map_err(|e| e.to_string())
        .and_then(|m| if m.len() as usize > max { Err(format!("the file is larger than {} MB", max >> 20)) } else { Ok(()) })
        .and_then(|_| std::fs::read(path).map_err(|e| e.to_string()));
    match read {
        Ok(bytes) => from_bytes(app, &name, bytes),
        Err(e) => fail(app, format!("the file {name}"), e),
    }
}

/// How large a file of this name may be: a package 12 MB; anything else may be a
/// bundle (16 MB), and templates and widgets are held to 512 KB once read (prepare).
fn max_size(name: &str) -> usize {
    if name.to_ascii_lowercase().ends_with(".zip") { MAX_PACKAGE } else { MAX_BUNDLE }
}

fn is_import_file(path: &Path) -> bool {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_ascii_lowercase();
    ["yml", "yaml", "json", "zip"].contains(&ext.as_str())
}

/// A dropped or opened file.
fn from_bytes<R: Runtime>(app: &AppHandle<R>, name: &str, bytes: Vec<u8>) {
    let source = format!("the file {name}");
    stage(app, kind_of(name, &bytes), bytes, source);
}

/// `.zip` is a widget source; a document with `"format": "glyx-bundle"` a bundle, before
/// anything else: read as a template it would be a config without pages, and replace the
/// dashboard with nothing (docs/widget-data.md §8.8); one with `plugin` and no `pages` a widget;
/// anything else a template (which `prepare` refuses when it has a `format` of another kind).
fn kind_of(name: &str, bytes: &[u8]) -> Kind {
    let name = name.to_ascii_lowercase();
    if name.ends_with(".zip") {
        return Kind::Source;
    }
    let text = decode_text(bytes);
    match text.as_deref().map(parse_value) {
        Some(Ok(v)) if backup::is_bundle(&v) => Kind::Bundle,
        Some(Ok(Value::Object(m))) if m.contains_key("plugin") && !m.contains_key("pages") => Kind::Widget,
        Some(Ok(_)) => Kind::Template,
        // One that does not read (cut short by a sync, a comma left by a hand edit) but says it is
        // a bundle, or is named as one, is still one: the user hears where it is damaged, not that
        // it is too large for a template.
        _ if name.ends_with(".glyx.json") || text.as_deref().is_some_and(says_bundle) => Kind::Bundle,
        _ => Kind::Template,
    }
}

/// Whether the start of a document names the bundle format (`"format": "glyx-bundle"`, which an
/// export writes first).
fn says_bundle(text: &str) -> bool {
    let head: String = text.chars().take(4096).filter(|c| !c.is_whitespace()).collect();
    head.contains(&format!("\"format\":\"{}\"", backup::BUNDLE_FORMAT))
}

/// The text of an imported file: UTF-8, with or without a byte order mark, or UTF-16 with one
/// (what PowerShell 5's `>` and `Out-File` write). None when it is not text.
fn decode_text(bytes: &[u8]) -> Option<String> {
    let utf16 = |rest: &[u8], unit: fn([u8; 2]) -> u16| String::from_utf16(&rest.as_chunks::<2>().0.iter().map(|c| unit(*c)).collect::<Vec<_>>()).ok();
    match bytes {
        [0xFF, 0xFE, rest @ ..] => utf16(rest, u16::from_le_bytes),
        [0xFE, 0xFF, rest @ ..] => utf16(rest, u16::from_be_bytes),
        _ => std::str::from_utf8(without_bom(bytes)).ok().map(str::to_string),
    }
}

/// A link names what it brings (`import` a template, `add` a widget), but what came is checked
/// all the same: a widget behind an `import` link is a widget (as a template it would be a
/// config without pages). Never the other way: a template behind an `add` link stays a widget,
/// which it is not, rather than replace the dashboard. A bundle is refused: its glyx.yml could
/// replace the whole config, its pet and services included, so it comes only from a file
/// the user opens themselves (Settings › Data & backups › Import…, or dropped on the window).
fn link_kind(named: Kind, bytes: &[u8]) -> Result<Kind, String> {
    match (named, kind_of("", bytes)) {
        (Kind::Source, _) => Ok(Kind::Source),
        (_, Kind::Bundle) => Err(BUNDLE_BY_LINK.into()),
        (Kind::Template, Kind::Widget) => Ok(Kind::Widget),
        (k, _) => Ok(k),
    }
}

const BUNDLE_BY_LINK: &str = "This is a file of Glyx data, which Glyx does not import from a link. Save the file, then open it from Settings › Data & backups › Import….";

/// A document that says what it is (`format`) and is not a template or a widget is refused
/// rather than read as one: a config with no pages would replace the dashboard with nothing.
fn foreign_format(value: &Value) -> Option<String> {
    let f = value.get("format")?;
    Some(match f.as_str() {
        Some(backup::SNAPSHOT_FORMAT) => "This is a backup of your widget data, made with a config backup. Restore that config backup in Settings › Data & backups › Backups › Config, and choose Config and data.".into(),
        Some(backup::BUNDLE_FORMAT) => "This is a file of your Glyx data; import it from Settings › Data & backups › Import….".into(),
        Some(f) => format!("This file is in a format Glyx does not know (\"{f}\"). Update Glyx to import it."),
        None => "This file is in a format Glyx does not know.".into(),
    })
}

fn from_link<R: Runtime>(app: &AppHandle<R>, link: &str) {
    let source = "a glyx:// link".to_string();
    let parsed = Url::parse(link).ok().filter(|u| u.scheme() == "glyx");
    let Some(u) = parsed else { return fail(app, source, "This is not a valid Glyx link.".into()) };
    // glyx://app?plugin=<id>: opens a mini app (a desktop shortcut, the taskbar's jump list).
    if u.host_str() == Some("app") {
        let param = |k: &str| u.query_pairs().find(|(n, _)| n == k).map(|(_, v)| v.into_owned());
        return crate::app_launch::open(app, &param("plugin").unwrap_or_default(), param("surface").as_deref());
    }
    // glyx://palette?text=…, glyx://settings, glyx://add-widget: a view of the shell (the jump list's tasks).
    if let Some(what @ ("palette" | "settings" | "add-widget")) = u.host_str() {
        let text = u.query_pairs().find(|(n, _)| n == "text").map(|(_, v)| v.into_owned());
        return crate::app_launch::open_view(app, what, text.as_deref());
    }
    let kind = match u.host_str() {
        Some("import") => Kind::Template,
        Some("add") => Kind::Widget,
        Some("install") => Kind::Source,
        _ => return fail(app, source, "Unsupported glyx:// link. Update Glyx to open it.".into()),
    };
    let param = |k: &str| u.query_pairs().find(|(n, _)| n == k).map(|(_, v)| v.into_owned());
    let inline = if kind == Kind::Source { None } else { param(if kind == Kind::Template { "c" } else { "w" }) };
    if let Some(c) = inline {
        return match decode_inline(&c).and_then(|text| Ok((link_kind(kind, text.as_bytes())?, text))) {
            Ok((kind, text)) => stage(app, kind, text.into_bytes(), source),
            Err(e) => fail(app, source, e),
        };
    }
    let Some(url) = param("url") else { return fail(app, source, "The link contains nothing to import.".into()) };
    // A package link may name the SHA-256 of what it points at (the gallery's do): a download
    // host that serves anything else, changed or swapped since, is refused.
    let expected = if kind == Kind::Source { param("sha256") } else { None };
    if expected.as_deref().is_some_and(|h| h.len() != 64 || !h.bytes().all(|b| b.is_ascii_hexdigit())) {
        return fail(app, source, "The link is damaged (its sha256 is not a SHA-256).".into());
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let host = Url::parse(&url).ok().and_then(|u| u.host_str().map(str::to_string)).unwrap_or_default();
        let source = format!("{host} (glyx:// link)");
        let max = if kind == Kind::Source { MAX_PACKAGE } else { MAX_TEXT };
        match download(&url, max).await.and_then(|bytes| check_sha256(bytes, expected.as_deref())).and_then(|bytes| Ok((link_kind(kind, &bytes)?, bytes))) {
            Ok((kind, bytes)) => stage_from(&app, kind, bytes, source, Some(url)),
            Err(e) => fail(&app, source, e),
        }
    });
}

/// The bytes, when they are the ones `expected` (hex SHA-256, any case) names, or nothing is.
fn check_sha256(bytes: Vec<u8>, expected: Option<&str>) -> Result<Vec<u8>, String> {
    match expected {
        Some(want) if !sha256_hex(&bytes).eq_ignore_ascii_case(want) => {
            Err("The downloaded package is not the one the link names (its SHA-256 differs). It may have been changed since it was listed; nothing was installed.".into())
        }
        _ => Ok(bytes),
    }
}

/// `base64url(deflate-raw(text))`, limited to 512 KB once inflated.
fn decode_inline(c: &str) -> Result<String, String> {
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(c.trim_end_matches('='))
        .map_err(|_| "The link is damaged (not valid base64url).")?;
    let mut text = String::new();
    flate2::read::DeflateDecoder::new(&bytes[..])
        .take(MAX_TEXT as u64 + 1)
        .read_to_string(&mut text)
        .map_err(|_| "The link is damaged (cannot decompress).")?;
    if text.len() > MAX_TEXT {
        return Err("The content of the link is larger than 512 KB.".into());
    }
    Ok(text)
}

/// HTTPS only, public hosts only (also after redirects), at most `max` bytes. Names are
/// checked where they are resolved, so one that resolves to a private address is refused too.
pub(crate) async fn download(url: &str, max: usize) -> Result<Vec<u8>, String> {
    download_from(url, max).await.map(|(_, bytes)| bytes)
}

/// [`download`], with the address the bytes came from after any redirects.
pub(crate) async fn download_from(url: &str, max: usize) -> Result<(Url, Vec<u8>), String> {
    let u = Url::parse(url).map_err(|_| "The link has an invalid download address.")?;
    let public = |u: &Url| u.scheme() == "https" && !is_local_host(u.host());
    if !public(&u) {
        return Err("Glyx only downloads imports over HTTPS from public sites.".into());
    }
    let client = crate::svc::net::client_builder()
        .dns_resolver(std::sync::Arc::new(crate::svc::net::PublicOnly))
        .redirect(reqwest::redirect::Policy::custom(move |a| {
            if a.previous().len() >= 5 {
                a.error("too many redirects")
            } else if a.url().scheme() != "https" || is_local_host(a.url().host()) {
                a.error("redirected away from a public HTTPS site")
            } else {
                a.follow()
            }
        }))
        .timeout(Duration::from_secs(30))
        .connect_timeout(Duration::from_secs(8))
        .user_agent(concat!("Glyx/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())?;
    let host = u.host_str().unwrap_or_default().to_string();
    let mut resp = client.get(u).send().await.map_err(|e| format!("Cannot download from {host}: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("{host} answered {} for this download.", resp.status()));
    }
    let at = resp.url().clone();
    let mut out = Vec::new();
    while let Some(chunk) = resp.chunk().await.map_err(|e| format!("Download from {host} failed: {e}"))? {
        out.extend_from_slice(&chunk);
        if out.len() > max {
            return Err(format!("The download is larger than {} KB.", max / 1024));
        }
    }
    Ok((at, out))
}

/// The text of a file without the byte order mark an editor may have put first (Notepad's
/// "UTF-8 with BOM", PowerShell 5's `-Encoding UTF8`): the YAML reader takes it, the JSON one not.
fn without_bom(bytes: &[u8]) -> &[u8] {
    bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes)
}

fn parse_value(text: &str) -> Result<Value, String> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    if text.trim_start().starts_with('{') {
        serde_json::from_str(text).map_err(|e| e.to_string())
    } else {
        yaml_serde::from_str(text).map_err(|e| e.to_string())
    }
}

fn fail<R: Runtime>(app: &AppHandle<R>, source: String, error: String) {
    show(app, None, json!({ "source": source, "error": error }));
}

fn stage<R: Runtime>(app: &AppHandle<R>, kind: Kind, bytes: Vec<u8>, source: String) {
    stage_from(app, kind, bytes, source, None)
}

/// A widget source package is first checked against the gallery's catalogs (catalog.rs): glyx.org's
/// and those added on this computer; `from` is where it was downloaded from (a link), None for a
/// file on this computer. Each catalog is waited for 10 s at most (catalog.rs read_all), so one
/// slow added catalog cannot drop glyx.org's answer: offline, the package is only not vouched for.
fn stage_from<R: Runtime>(app: &AppHandle<R>, kind: Kind, bytes: Vec<u8>, source: String, from: Option<String>) {
    if kind != Kind::Source {
        return stage_now(app, kind, bytes, source, None);
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let reads = catalog::read_all(&app, Some(catalog::WAIT)).await;
        stage_now(&app, kind, bytes, source, Some((reads, from)));
    });
}

/// What each catalog said, as catalog::read_all gives it.
type CatalogReads = Vec<(catalog::Source, Result<catalog::Read, String>)>;

fn stage_now<R: Runtime>(app: &AppHandle<R>, kind: Kind, bytes: Vec<u8>, source: String, gallery: Option<(CatalogReads, Option<String>)>) {
    let state = app.state::<AppState>();
    if kind == Kind::Bundle {
        let path = state.runtime.read().unwrap().config_path.clone();
        let rev = settings::rev(&std::fs::read_to_string(path).unwrap_or_default());
        let staged = read_bundle(&bytes).and_then(backup::parse_bundle).map(|b| {
            let rt = state.runtime.read().unwrap();
            let summary = bundle_summary(&state.storage, &rt, &b, &state.paths.user_plugins);
            (b, summary)
        });
        return match staged {
            Ok((b, mut summary)) => {
                summary["source"] = json!(source);
                show(app, Some(Pending::Bundle(Box::new((b, rev)))), summary)
            }
            Err(e) => fail(app, source, e),
        };
    }
    let prepared = {
        let rt = state.runtime.read().unwrap();
        match kind {
            Kind::Template => prepare_pages(bytes, &rt.config, |id| rt.plugins.get(id)),
            _ => prepare(kind, bytes, &rt.config, |id| rt.plugins.get(id), &state.paths.user_plugins),
        }
    };
    match prepared {
        Ok((mut pending, mut summary)) => {
            if let Pending::Pages(p) = &mut pending {
                let path = state.runtime.read().unwrap().config_path.clone();
                p.rev = settings::rev(&std::fs::read_to_string(path).unwrap_or_default());
            }
            // What the gallery's catalogs say of the package (DESIGN.md §7.2, docs/catalogs.md §6):
            // listed by a signed one, refused, or said plainly that nobody vouches for who made it.
            if let Some((reads, from)) = &gallery {
                let s = |k: &str| summary[k].as_str().unwrap_or_default().to_string();
                let warning = match catalog::verdict_all(reads, from.as_deref(), &s("sha256"), &s("id"), &s("version")) {
                    catalog::Overall::Listed(c) => {
                        summary["verified"] = if c.official { json!("gallery") } else { json!({ "catalog": c.name }) };
                        None
                    }
                    // Each a whole sentence, which the shell says in its language (src/locales/vi/host.js).
                    catalog::Overall::Changed(c) => {
                        let said = if c.official {
                            "This package is not the one the Glyx gallery lists at that address (its SHA-256 differs). It may have been changed on the way or on the server; nothing was installed.".to_string()
                        } else {
                            format!("This package is not the one the {} catalog lists at that address (its SHA-256 differs). It may have been changed on the way or on the server; nothing was installed.", c.name)
                        };
                        return fail(app, source, said);
                    }
                    catalog::Overall::Unlisted { by: Some(name) } => {
                        Some(format!("Glyx cannot verify who made this package: the {name} catalog lists it, but that catalog is not signed. Install it only if you trust {source}."))
                    }
                    catalog::Overall::Unlisted { by: None } => Some(format!("Glyx cannot verify who made this package: it is not in the Glyx gallery. Install it only if you trust {source}.")),
                    catalog::Overall::Unknown(why) => {
                        Some(format!("Glyx cannot verify who made this package (the Glyx gallery could not be checked: {why}). Install it only if you trust {source}."))
                    }
                };
                if let (Some(text), Some(w)) = (warning, summary["warnings"].as_array_mut()) {
                    w.insert(0, json!(text));
                }
            }
            summary["source"] = json!(source);
            show(app, Some(pending), summary)
        }
        Err(e) => fail(app, source, e),
    }
}

/// A bundle's document, or where it does not read.
fn read_bundle(bytes: &[u8]) -> Result<Value, String> {
    let text = decode_text(bytes).ok_or("This Glyx data file is damaged: it is not text.")?;
    serde_json::from_str(&text).map_err(|e| format!("This Glyx data file is damaged ({e}). It may have been cut short while it was copied, or changed by hand."))
}

fn show<R: Runtime>(app: &AppHandle<R>, pending: Option<Pending>, mut summary: Value) {
    {
        let state = app.state::<AppState>();
        let mut slot = state.import.lock().unwrap();
        slot.nonce += 1;
        summary["nonce"] = json!(slot.nonce);
        slot.pending = pending;
        slot.summary = Some(summary.clone());
    }
    crate::window::show(app);
    let _ = app.emit_to("main", "glyx:import", &summary);
}

fn prepare<'a>(
    kind: Kind,
    bytes: Vec<u8>,
    current: &Config,
    plugin: impl Fn(&str) -> Option<&'a Plugin>,
    user_plugins: &Path,
) -> Result<(Pending, Value), String> {
    if kind == Kind::Source {
        let pkg = unpack(&bytes)?;
        let mut summary = summarize_source(&pkg, plugin(&pkg.manifest.id), user_plugins);
        summary["sha256"] = json!(sha256_hex(&bytes));
        return Ok((Pending::Source(Box::new(pkg)), summary));
    }
    let mut value = read_doc(&bytes)?;
    if kind == Kind::Template {
        // Without `pages` it is no template (a widget, some other file): read as one, it would
        // replace the dashboard with nothing. `pages: []` is said on purpose, and its summary
        // lists every page it removes.
        if !value.get("pages").is_some_and(Value::is_array) {
            return Err("This is not a Glyx template: it has no pages. Importing it would remove every page of your dashboard.".into());
        }
        // A template made before the free grid has page columns.
        config::columns_to_grid(&mut value);
        // A template of an earlier Glyx: its `companion:` is the pet, or the assistant of 1.0.0
        // (docs/assistant.md §6).
        config::settle_assistant_value(&mut value, &|p| plugin(p).is_some_and(|x| x.manifest.is_assistant()));
        let mut warnings = rekey(&mut value, current, &plugin, true);
        warnings.extend(keep_share(&mut value, current));
        let cfg = config::from_value(&value)?;
        // A pet or service it changes does not keep what you saved for yours (fixed_secrets).
        for (_, _, _, who) in fixed_secrets(current, &cfg, &plugin) {
            let said = format!("{who} is set up differently, so it does not use the sign-in or keys saved for yours; enter them again in its settings.");
            // The assistant's two ids (its own and 1.0.0's) are one to the user.
            if !warnings.contains(&said) {
                warnings.push(said);
            }
        }
        let mut summary = summarize(current, &cfg, &plugin);
        if let Some(w) = summary["warnings"].as_array_mut() {
            w.extend(warnings.into_iter().map(Value::String));
        }
        return Ok((Pending::Template(value, String::new()), summary));
    }
    let mut warnings = if value.is_object() { rekey(&mut value, current, &plugin, false) } else { Vec::new() };
    let w: WidgetCfg = serde_json::from_value(value.clone()).map_err(|e| format!("This is not a widget: {e}"))?;
    let installed = plugin(&w.plugin);
    if installed.is_none() {
        warnings.push(format!("The widget \"{}\" is not installed; install it from glyx.org/widgets first.", w.plugin));
    }
    let mut local = Vec::new();
    collect_local_urls(&w.config, &mut local);
    warnings.extend(local.iter().take(5).map(|u| format!("Reaches your local network: {u}")));
    let summary = json!({
        "kind": "widget",
        "title": w.title.clone().or_else(|| installed.map(|p| p.manifest.name.to_string())).unwrap_or_else(|| w.plugin.clone()),
        "plugin": w.plugin,
        "description": installed.map(|p| p.manifest.description.clone()).unwrap_or_default(),
        "warnings": warnings,
    });
    Ok((Pending::Widget(value), summary))
}

/// A template or widget as data: text of at most 512 KB, not some other kind of Glyx file, and
/// reading no environment variable of this PC.
fn read_doc(bytes: &[u8]) -> Result<Value, String> {
    let text = decode_text(bytes).ok_or("The file is not text.")?;
    if text.len() > MAX_TEXT {
        return Err("The file is larger than 512 KB.".into());
    }
    let value = parse_value(&text)?;
    if let Some(e) = foreign_format(&value) {
        return Err(e);
    }
    let mut env = Vec::new();
    env_refs(&value, &mut env);
    if let Some(first) = env.first() {
        return Err(format!(
            "This import reads an environment variable of your PC ({first}). Glyx does not import those; enter the value in the widget's settings instead."
        ));
    }
    Ok(value)
}

/// A template adds its pages beside yours (DESIGN.md §9.4): none of your pages, widgets,
/// tray or pills changes. A page named as one of yours is added as "News 2". Its widgets get
/// ids of their own when it is applied, so they start empty. Its look (`theme`, and its
/// `moments` when you have none) is offered apart (`look` in the summary) and used only when
/// asked for; its window mode, tray, pills, pet, services, apps and pet are never used.
fn prepare_pages<'a>(bytes: Vec<u8>, current: &Config, plugin: impl Fn(&str) -> Option<&'a Plugin>) -> Result<(Pending, Value), String> {
    let mut value = read_doc(&bytes)?;
    if !value.get("pages").is_some_and(Value::is_array) {
        return Err("This is not a Glyx template: it has no pages.".into());
    }
    // A template made before the free grid has page columns.
    config::columns_to_grid(&mut value);
    let tpl = config::from_value(&value)?;
    if tpl.pages.is_empty() {
        return Err("This template has no pages to add.".into());
    }
    let mut taken: HashSet<String> = current.pages.iter().map(|p| p.name.to_lowercase()).collect();
    let mut renamed: Vec<(String, String)> = Vec::new();
    let mut pages = Vec::new();
    let ran = crate::state::assign_ids(&tpl);
    let mut changes = Vec::new();
    for page in &tpl.pages {
        let base = page.name.trim().to_string();
        let name = if taken.contains(&base.to_lowercase()) {
            (2..).map(|n| format!("{base} {n}")).find(|n| !taken.contains(&n.to_lowercase())).unwrap_or_default()
        } else {
            base.clone()
        };
        taken.insert(name.to_lowercase());
        let mut p = page.clone();
        p.name = name.clone();
        for w in &mut p.widgets {
            w.id = None;
        }
        let n = p.widgets.len();
        let mut detail = format!("{n} widget{}", if n == 1 { "" } else { "s" });
        if name != page.name {
            detail.push_str(&format!(" · you have a page \"{}\" already", page.name));
        }
        changes.push(json!({ "op": "add", "text": page_label(&name), "detail": detail }));
        renamed.push((page.name.clone(), name));
        pages.push(serde_json::to_value(&p).map_err(|e| e.to_string())?);
    }
    // Its look, as a change of yours: the theme it writes, and its moments when you have none.
    let mut warnings: Vec<Value> = Vec::new();
    let mut looked = current.clone();
    let has_theme = value.get("theme").is_some_and(Value::is_object);
    if has_theme {
        looked.theme = tpl.theme.clone();
    }
    if !tpl.moments.is_empty() {
        if current.moments.is_empty() {
            looked.moments = tpl.moments.clone();
            for m in &mut looked.moments {
                if let Some((_, new)) = m.page.as_ref().and_then(|p| renamed.iter().find(|(old, _)| old == p)) {
                    m.page = Some(new.clone());
                }
            }
        } else {
            warnings.push(json!("Its moments of the day are left out: you have your own."));
        }
    }
    let look = summarize(current, &looked, &plugin)["changes"].clone();
    let as_value = |t: &config::Theme| serde_json::to_value(t).map_err(|e| e.to_string());
    let theme = has_theme.then(|| as_value(&looked.theme)).transpose()?.filter(|t| as_value(&current.theme).ok().as_ref() != Some(t));
    let moments = (looked.moments != current.moments).then(|| serde_json::to_value(&looked.moments)).transpose().map_err(|e| e.to_string())?;
    // What its widgets need or reach, as for any template.
    if let Some(w) = summarize(&Config::default(), &tpl, &plugin)["warnings"].as_array() {
        warnings.splice(0..0, w.iter().cloned());
    }
    let summary = json!({ "kind": "template", "changes": changes, "look": look, "warnings": warnings, "unchanged": false });
    Ok((Pending::Pages(Box::new(Pages { pages, ran, theme, moments, rev: String::new() })), summary))
}

/// The ids a new widget may not get: those of the dashboard, of the widgets in the trash
/// (docs/widget-data.md §8.3), and those the pet may read (`pet.share`): an id left
/// there by a widget since removed would let the next widget given it share with the assistant
/// without the user turning that on.
fn taken_ids(state: &AppState) -> HashSet<String> {
    let mut taken: HashSet<String> = state.storage.trash().into_iter().map(|t| t.id).collect();
    let rt = state.runtime.read().unwrap();
    taken.extend(rt.widget_ids.iter().flatten().cloned());
    taken.extend(shared_ids(&rt.config));
    taken
}

/// The widget ids `pet.share` and `assistant.share` name.
fn shared_ids(cfg: &Config) -> impl Iterator<Item = String> + '_ {
    cfg.pet.iter().chain(&cfg.assistant).flat_map(|c| c.share.iter()).filter(|id| config::app_of(id).is_none()).cloned()
}

/// `${env:NAME}` values anywhere in an import. They read this PC's environment (svc::secret::fill),
/// so an imported widget could send a variable such as a token to any host; imports never carry them.
fn env_refs(v: &Value, out: &mut Vec<String>) {
    match v {
        Value::String(s) => {
            if s.contains("${env:") && !out.contains(s) {
                out.push(s.clone());
            }
        }
        Value::Array(items) => items.iter().for_each(|i| env_refs(i, out)),
        Value::Object(map) => map.values().for_each(|i| env_refs(i, out)),
        _ => {}
    }
}

/// URLs pointing at loopback, private ranges or LAN-only names, anywhere in a widget config.
fn collect_local_urls(v: &Value, out: &mut Vec<String>) {
    match v {
        Value::String(s) => {
            if let Ok(u) = Url::parse(s) {
                if matches!(u.scheme(), "http" | "https") && is_local_host(u.host()) && !out.contains(s) {
                    out.push(s.clone());
                }
            }
        }
        Value::Array(items) => items.iter().for_each(|i| collect_local_urls(i, out)),
        Value::Object(map) => map.values().for_each(|i| collect_local_urls(i, out)),
        _ => {}
    }
}

pub(crate) fn is_local_host(host: Option<Host<&str>>) -> bool {
    match host {
        Some(Host::Ipv4(ip)) => crate::svc::net::is_private(ip.into()),
        Some(Host::Ipv6(ip)) => crate::svc::net::is_private(ip.into()),
        Some(Host::Domain(d)) => {
            let d = d.to_ascii_lowercase();
            !d.contains('.') || [".localhost", ".local", ".lan", ".internal", ".home.arpa", ".corp"].iter().any(|s| d.ends_with(s))
        }
        None => true,
    }
}

/// Refuses names Windows would write somewhere other than where they say: two names that are
/// one file on NTFS (`manifest.json` and `MANIFEST.JSON`, or `manifest.json.`, whose trailing
/// dot Windows drops), a stream (`manifest.json::$DATA`), a device (`con.js`), or a name of the
/// kind NTFS gives a long one as its short name (`MANIFE~1.JSO` opens `manifest.json` where 8.3
/// names are kept, as on the system drive). Otherwise a package could have one manifest checked
/// and shown in the dialog and another written over it. `install_dir` also writes no file over
/// another, whatever names turn out to be one.
pub(crate) fn same_on_disk(files: &[(PathBuf, Vec<u8>)]) -> Result<(), String> {
    const DEVICES: [&str; 4] = ["con", "prn", "aux", "nul"];
    let mut seen = HashSet::new();
    for (path, _) in files {
        let mut key = Vec::new();
        for c in path.components() {
            let name = c.as_os_str().to_string_lossy();
            let stem = name.split('.').next().unwrap_or("").trim_end().to_ascii_lowercase();
            let device = DEVICES.contains(&stem.as_str())
                || (stem.len() == 4 && (stem.starts_with("com") || stem.starts_with("lpt")) && stem.as_bytes()[3].is_ascii_digit());
            let bad_char = name.chars().any(|ch| ch.is_control() || matches!(ch, ':' | '<' | '>' | '"' | '|' | '?' | '*'));
            // `~` then a digit, as in a short name: which long name it stands for is the disk's to say.
            let short = name.as_bytes().windows(2).any(|w| w[0] == b'~' && w[1].is_ascii_digit());
            if name.ends_with(['.', ' ']) || bad_char || device || short {
                return Err(format!("The package contains a name Windows cannot keep as it is: {}", path.display()));
            }
            key.push(name.to_lowercase());
        }
        if !seen.insert(key.join("/")) {
            return Err(format!("The package contains two files that would be the same file on Windows: {}", path.display()));
        }
    }
    Ok(())
}

/// The files of a zip (a widget source package, or a pack: packs.rs), checked as both need: at
/// most `max_files`; each path plain names only (no `..`, root or drive), and taken by `allow`;
/// at most `max_bytes` unpacked in all; and no two that are one file on Windows
/// (`same_on_disk`). `what` names the zip in what goes wrong ("The package").
pub(crate) fn unzip(bytes: &[u8], what: &str, max_files: usize, max_bytes: u64, allow: impl Fn(&Path) -> Result<(), String>) -> Result<Vec<(PathBuf, Vec<u8>)>, String> {
    let bad = |e: zip::result::ZipError| format!("{what} is not a valid zip file: {e}");
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(bad)?;
    if zip.len() > max_files {
        return Err(format!("{what} has more than {max_files} files."));
    }
    let mut files = Vec::new();
    let mut total = 0u64;
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).map_err(bad)?;
        if f.is_dir() {
            continue;
        }
        let path = f.enclosed_name().filter(|p| p.components().all(|c| matches!(c, Component::Normal(_))));
        let Some(path) = path else { return Err(format!("{what} contains an unsafe path: {}", f.name().unwrap_or_default())) };
        allow(&path)?;
        // The sizes in the zip headers can lie, so the limit counts the bytes actually unpacked,
        // and what is set aside beforehand is no more than a small file's: entries that each
        // claim megabytes and hold nothing would otherwise take that much memory apiece.
        let budget = max_bytes - total;
        let mut data = Vec::with_capacity(f.size().min(budget).min(64 * 1024) as usize);
        (&mut f).take(budget + 1).read_to_end(&mut data).map_err(|e| format!("Cannot read {}: {e}", path.display()))?;
        total += data.len() as u64;
        if total > max_bytes {
            return Err(format!("{what} is larger than {} MB unpacked.", max_bytes >> 20));
        }
        files.push((path, data));
    }
    same_on_disk(&files)?;
    Ok(files)
}

/// Reads a widget source package: a zip with `manifest.json` at its root or in one top folder.
fn unpack(bytes: &[u8]) -> Result<Package, String> {
    let files = unzip(bytes, "The package", MAX_FILES, MAX_UNPACKED, |_| Ok(()))?;
    // Packages zipped from their folder have it as a prefix; drop it.
    let manifest_at = files
        .iter()
        .map(|(p, _)| p)
        .filter(|p| p.file_name().is_some_and(|n| n == "manifest.json") && p.components().count() <= 2)
        .min_by_key(|p| p.components().count())
        .cloned()
        .ok_or("The package has no manifest.json.")?;
    let prefix = manifest_at.parent().map(Path::to_path_buf).unwrap_or_default();
    let files: Vec<(PathBuf, Vec<u8>)> = files
        .into_iter()
        .filter_map(|(p, d)| p.strip_prefix(&prefix).ok().map(|r| (r.to_path_buf(), d)))
        .collect();
    let raw = &files.iter().find(|(p, _)| p == Path::new("manifest.json")).ok_or("The package has no manifest.json.")?.1;
    let mut manifest: Manifest = serde_json::from_slice(raw).map_err(|e| format!("manifest.json: {e}"))?;
    manifest.prepare();
    if !plugins::valid_id(&manifest.id) {
        return Err(format!("\"{}\" is not a valid plugin id.", manifest.id));
    }
    if manifest.id.starts_with("glyx.") {
        return Err("The glyx.* names are reserved for the widgets built into Glyx.".into());
    }
    if !(1..=plugins::API_VERSION).contains(&manifest.api_version) {
        return Err(format!("This package needs Glyx API {}; this Glyx supports {}. Update Glyx to install it.", manifest.api_version, plugins::API_VERSION));
    }
    if let Some(why) = manifest.incompatible() {
        return Err(why);
    }
    if let Some(e) = manifest.check_contributes().into_iter().next() {
        return Err(format!("manifest.json: {e}"));
    }
    // A data widget has no page of its own; the host serves one (protocol.rs).
    if let Some(missing) = manifest.entries().into_iter().find(|e| !files.iter().any(|(p, _)| p == Path::new(e))) {
        return Err(format!("The package is missing its page {missing}."));
    }
    // A skin's CSS runs in the main window: it is checked now, as the shell checks it before use.
    for t in manifest.themes() {
        let (Some(id), Some(css)) = (t.get("id").and_then(Value::as_str), t.get("css").and_then(Value::as_str)) else { continue };
        let text = files.iter().find(|(p, _)| p == Path::new(css)).and_then(|(_, d)| String::from_utf8(d.clone()).ok()).ok_or_else(|| format!("{css} is not text."))?;
        let has = |f: &str| files.iter().any(|(p, _)| p == Path::new(f));
        crate::skin_css::check(&text, &format!("{}/{id}", manifest.id), &manifest.id, "", &has).map_err(|e| format!("The skin {id} cannot be used: {e}."))?;
    }
    if let Some(w) = crate::schema::check_schema(&manifest.config).into_iter().next() {
        return Err(format!("manifest.json: {w}"));
    }
    Ok(Package { manifest, files })
}

/// What a plugin may do, in words, for the install dialog.
/// How many of the hosts a package's settings start with the dialog names, the rest counted.
const HOSTS_SAID: usize = 12;

fn describe_permissions(m: &Manifest) -> Vec<String> {
    let p = &m.permissions;
    let mut out = Vec::new();
    let (fixed, from_config): (Vec<&String>, Vec<&String>) = p.net.iter().partition(|h| !h.starts_with("$config."));
    if !fixed.is_empty() {
        out.push(format!("Connect to {}", fixed.iter().map(|h| h.as_str()).collect::<Vec<_>>().join(", ")));
    }
    if !from_config.is_empty() {
        // The addresses its options start with are reached with nothing entered: named, as the
        // fixed ones are (a default was an allowed host the dialog never said).
        let starts = crate::perm::default_hosts(m);
        if !starts.is_empty() {
            let more = starts.len().saturating_sub(HOSTS_SAID);
            let list = starts.iter().take(HOSTS_SAID).map(String::as_str).collect::<Vec<_>>().join(", ");
            out.push(format!("Connect to the addresses its settings start with: {list}{}", if more > 0 { format!(" and {more} more") } else { String::new() }));
        }
        out.push("Connect to the addresses you enter in its settings".into());
    }
    if p.net_lan {
        out.push("Reach devices on your local network".into());
    }
    // One line a scope (docs/lan-drop.md §6.2); each can be turned off in Settings › Permissions › Local network.
    for (scope, line) in [("peers", "See the names of nearby devices on your local network"), ("messages", "Message itself on devices you paired"), ("files", "Send files you pick to other devices, and see files you received")] {
        if p.lan.iter().any(|s| s == scope) {
            out.push(line.into());
        }
    }
    if p.images.iter().any(|h| h == "*") {
        out.push("Show images from any website".into());
    } else if !p.images.is_empty() {
        out.push(format!("Show images from {}", p.images.join(", ")));
    }
    if p.storage {
        out.push("Keep its own data on this PC".into());
    }
    if p.system {
        out.push("Read CPU, memory and disk usage".into());
    }
    if p.keys {
        out.push("Count the keys you press and words you type in any app (not which keys)".into());
    }
    if p.notify {
        out.push("Show notifications".into());
    }
    if p.label {
        out.push("Show text in the tray icon and pills".into());
    }
    if p.clipboard {
        out.push("Put text on the clipboard".into());
    }
    if p.media {
        out.push("See what is playing in any app, and play, pause or skip it".into());
    }
    if !p.ai_usage.is_empty() {
        out.push(format!("Read your usage of {}", p.ai_usage.join(", ")));
    }
    if p.video.iter().any(|v| v == "youtube") {
        out.push("Play YouTube videos you choose (YouTube sees what is played)".into());
    }
    if p.cursor {
        out.push("See where your pointer is while it shows".into());
    }
    if p.share {
        out.push("Read what the widgets and apps you allow in Settings › Assistant share: their summaries, and the full text of notes you mark".into());
    }
    out.extend(crate::perm::describe_commands(p));
    out
}

pub(crate) fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::Digest;
    sha2::Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

fn summarize_source(pkg: &Package, existing: Option<&Plugin>, user_plugins: &Path) -> Value {
    let m = &pkg.manifest;
    let mut warnings = Vec::new();
    if !cfg!(feature = "edition-advanced") {
        warnings.push("Installing widgets from outside Glyx needs Glyx Advanced.".to_string());
    }
    // Installed by the user before (not built in): this is an update, or a step back.
    let installed = existing.filter(|p| p.dir.starts_with(user_plugins)).map(|p| &*p.manifest);
    let previous = installed.map(|p| p.version.clone());
    let older = installed.is_some_and(|p| plugins::cmp_version(&m.version, &p.version).is_lt());
    // What it may do that the installed version may not, so an update cannot slip one in.
    let had = installed.map(describe_permissions).unwrap_or_default();
    let added: Vec<String> = if installed.is_some() { describe_permissions(m).into_iter().filter(|p| !had.contains(p)).collect() } else { Vec::new() };
    if older {
        warnings.push(format!("This is an older version ({}) than the one installed ({}).", m.version, previous.as_deref().unwrap_or_default()));
    }
    json!({
        "kind": "source",
        "id": m.id,
        "title": m.name,
        "version": m.version,
        "description": m.description,
        // What it brings (plugins.rs compute_kinds): one with no widget is not put on a page.
        "kinds": m.kinds,
        "permissions": describe_permissions(m),
        "previous": previous,
        "older": older,
        "added": added,
        "files": pkg.files.len(),
        "warnings": warnings,
        "canInstall": cfg!(feature = "edition-advanced"),
    })
}

#[tauri::command]
pub fn import_pending(state: State<'_, AppState>) -> Option<Value> {
    state.import.lock().unwrap().summary.clone()
}

#[tauri::command]
pub fn import_cancel(state: State<'_, AppState>) {
    // The nonce keeps counting, so a summary from before can never match a later import.
    let mut slot = state.import.lock().unwrap();
    slot.pending = None;
    slot.summary = None;
}

/// A file dropped on the window; `data` is base64.
#[tauri::command(async)]
pub fn import_file(app: AppHandle, name: String, data: String) -> Result<(), String> {
    if !is_import_file(Path::new(&name)) {
        return Err("Glyx imports .yml, .json and .zip files.".into());
    }
    let bytes = decode_file(&name, &data)?;
    from_bytes(&app, &name, bytes);
    Ok(())
}

/// A dropped file's bytes from base64, its size checked first on the text, so a file far over
/// the limit is never decoded.
fn decode_file(name: &str, data: &str) -> Result<Vec<u8>, String> {
    let max = max_size(name);
    let too_large = || format!("The file is larger than {} MB.", max >> 20);
    if data.len() > max.div_ceil(3) * 4 {
        return Err(too_large());
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|e| e.to_string())?;
    if bytes.len() > max {
        return Err(too_large());
    }
    Ok(bytes)
}

/// What the user chose in the import dialog (`import_apply`).
struct Choice {
    page: Option<usize>,
    mode: Option<String>,
    values: Option<String>,
    optional: Option<bool>,
    look: Option<bool>,
    /// Whether comments in glyx.yml may be lost (asked first, as Settings does).
    allow_drop: bool,
}

/// Applies the pending import. `page`: where a widget goes (index into `pages`); for a
/// widget source, also add one of its widgets there when set. `nonce` is the one of the
/// summary the user reviewed: a link that arrived since replaced the pending import, and
/// applying that one instead would install something nobody looked at. A bundle takes `mode`
/// ("data", the default, or "config": its glyx.yml too, as a template), `values` ("mine", the
/// default, or "theirs": which of two differing values stays) and `optional` (its places and
/// marks too, the default); it returns what the merge changed (backup::Report). Adding a
/// template's pages or a widget writes glyx.yml as Settings does: with comments in it, the first
/// try is refused with COMMENTS_WOULD_BE_LOST and the import stays pending, and the shell asks,
/// then tries again with `dropComments` ("once" or "always").
#[tauri::command(async)]
// A command: its parameters are the fields of what the shell sends.
#[allow(clippy::too_many_arguments)]
pub fn import_apply(
    app: AppHandle,
    state: State<'_, AppState>,
    nonce: u64,
    page: Option<usize>,
    mode: Option<String>,
    values: Option<String>,
    optional: Option<bool>,
    look: Option<bool>,
    drop_comments: Option<String>,
) -> CallResult<Value> {
    let data = state.paths.data_root.clone();
    let allow_drop = drop_comments.is_some() || crate::prefs::drop_comments(&data);
    if !allow_drop {
        let slot = state.import.lock().unwrap();
        let patches = match &slot.pending {
            Some(Pending::Pages(_) | Pending::Widget(_)) => true,
            Some(Pending::Source(pkg)) => page.is_some() && pkg.manifest.has_widget(),
            _ => false,
        };
        if slot.nonce == nonce && patches && comments_in(&state.runtime.read().unwrap().config_path) {
            return Err(CallError::new(Code::CommentsWouldBeLost, "Adding this to glyx.yml removes the comments in it"));
        }
    }
    let choice = Choice { page, mode, values, optional, look, allow_drop };
    let out = apply(&app, &state, nonce, choice).or_internal()?;
    if drop_comments.as_deref() == Some("always") {
        crate::prefs::set_drop_comments(&data);
    }
    Ok(out)
}

/// Whether glyx.yml at `path` has comments a write by patch would lose (not JSON, which has none).
fn comments_in(path: &Path) -> bool {
    let json = path.extension().is_some_and(|e| e.eq_ignore_ascii_case("json"));
    !json && std::fs::read_to_string(path).is_ok_and(|t| settings::has_user_comments(&t))
}

fn apply(app: &AppHandle, state: &AppState, nonce: u64, choice: Choice) -> Result<Value, String> {
    let Choice { page, mode, values, optional, look, allow_drop } = choice;
    let pending = {
        let mut slot = state.import.lock().unwrap();
        if slot.nonce != nonce {
            return Err("Another import arrived in the meantime; review that one instead.".into());
        }
        slot.summary = None;
        slot.pending.take().ok_or("There is nothing to import.")?
    };
    let path = state.runtime.read().unwrap().config_path.clone();
    let backup_dir = state.paths.config_dir.join("backup");
    let mut secrets_before = None;
    let before = || {
        let rt = state.runtime.read().unwrap();
        (settings::secret_fields(&rt.config, &rt.plugins), settings::widget_keys(&rt))
    };
    let mut bundle = None;
    match pending {
        Pending::Template(value, rev) => {
            secrets_before = Some(before());
            use_template(state, &path, &backup_dir, value, &rev)?;
        }
        Pending::Pages(p) => add_pages(state, &path, &backup_dir, *p, look.unwrap_or(false), allow_drop)?,
        Pending::Bundle(staged) => {
            let (b, rev) = *staged;
            // Its glyx.yml as a template would go, checked against the dashboard as it is now.
            let mut moved = None;
            if let (Some("config"), Some(text)) = (mode.as_deref(), &b.config) {
                // The ids the exporting computer gave its widgets, which its data names: numbered
                // before `rekey` renames any, since a rename frees an id the numbering then takes.
                let there = exported_ids(text);
                let (prepared, reset) = {
                    let rt = state.runtime.read().unwrap();
                    let prepared = prepare(Kind::Template, text.clone().into_bytes(), &rt.config, |id| rt.plugins.get(id), &state.paths.user_plugins)?;
                    let Pending::Template(value, _) = prepared.0 else { unreachable!() };
                    let reset = fixed_secrets(&rt.config, &config::from_value(&value)?, &|id: &str| rt.plugins.get(id));
                    (value, reset)
                };
                secrets_before = Some(before());
                let here = use_template(state, &path, &backup_dir, prepared, &rev)?;
                // Only once the new config is written (a refused or failed import deletes
                // nothing), and before it is loaded (`config::reload` below), so the pet or
                // service it changes never runs with what was saved for yours.
                for (plugin, id, fields, _) in &reset {
                    for f in fields {
                        if let Err(e) = crate::svc::secret::delete(plugin, id, f) {
                            log::warn!("import: cannot delete a saved secret of {id} ({plugin}): {e}");
                        }
                    }
                }
                // Widget by widget, in order (neither renaming nor pinning moves one), both sides
                // numbered from the config `migrate` made, as the dashboard numbers it: one widget
                // of a retired plugin is two there and here alike.
                let pairs: HashMap<(String, String), String> = there.into_iter().zip(here).filter(|(t, h)| t.0 == h.0).map(|(t, h)| (t, h.1)).collect();
                moved = Some(pairs);
            }
            bundle = Some((b, moved));
        }
        Pending::Widget(value) => add_widget(state, &path, &backup_dir, page.unwrap_or(0), value, allow_drop)?,
        Pending::Source(pkg) => {
            if !cfg!(feature = "edition-advanced") {
                return Err("Installing widgets from outside Glyx needs Glyx Advanced.".into());
            }
            install(&state.paths.user_plugins, &pkg)?;
            // A pet, service or skin has no card: whatever the dialog sent, it goes on no page.
            if let Some(page) = page.filter(|_| pkg.manifest.has_widget()) {
                add_widget(state, &path, &backup_dir, page, json!({ "plugin": pkg.manifest.id }), allow_drop)?;
            }
        }
    }
    config::reload(app);
    // A template replaces widgets; the ones it removed take their secrets with them, as in Settings.
    if let Some((before, widgets_before)) = secrets_before {
        let rt = state.runtime.read().unwrap();
        settings::delete_removed_secrets(&before, &rt.config);
        settings::trash_removed_later(app, &widgets_before, &settings::widget_keys(&rt), &[]);
    }
    let Some((b, moved)) = bundle else { return Ok(Value::Null) };
    // A widget's own data goes to the widget of that id on the dashboard; with its config, to the
    // widget of that config it belonged to, under the id that one got here. Any other is left out
    // (§8.8): with the config replaced, an id it does not name would be some other widget's.
    // The data as it is before the merge is kept, so the import can be taken back (backup.rs).
    backup::safety(&state.storage, &backup_dir, std::time::SystemTime::now());
    let report = {
        let rt = state.runtime.read().unwrap();
        let on: HashSet<(String, String)> = settings::widget_keys(&rt).into_iter().map(|w| (w.plugin, w.id)).collect();
        let widget = |p: &str, w: &str| {
            let key = (p.to_string(), w.to_string());
            let id = match &moved {
                Some(m) => m.get(&key)?.clone(),
                None => w.to_string(),
            };
            on.contains(&(key.0, id.clone())).then_some(id)
        };
        let take = values.as_deref() == Some("theirs");
        let spec = backup::MergeSpec { take, optional: optional.unwrap_or(true), dry: false, only_missing: false, widget: &widget };
        backup::merge(&state.storage, &rt.plugins, &b.data, &spec)
    };
    backup::tell(app, &report);
    Ok(report.to_json())
}

/// Replaces glyx.yml with a template (or a bundle's config) under revision `rev`. A widget of it
/// without an id gets one of its own, so it starts empty rather than with what one of yours, or
/// one in the trash, stored under that number. Returns each widget as (plugin, id), in order,
/// as the dashboard will run them (`runtime_widgets`).
fn use_template(state: &AppState, path: &Path, backup_dir: &Path, mut value: Value, rev: &str) -> Result<Vec<(String, String)>, String> {
    let pinned = settings::pin_new_ids(&mut value, taken_ids(state));
    follow_label(&mut value, &pinned);
    let ids = runtime_widgets(&value);
    let text = if path.extension().is_some_and(|e| e.eq_ignore_ascii_case("json")) {
        serde_json::to_string_pretty(&value).map_err(|e| e.to_string())? + "\n"
    } else {
        config::to_yaml(&value)?
    };
    settings::replace_file(path, settings::Backup::with_data(backup_dir, Some(&state.storage)), rev, &text).map_err(|e| match e.code {
        Code::Conflict => "glyx.yml changed since this import was shown, so its list of changes is out of date. Open the import again to see what it changes now.".to_string(),
        _ => e.message,
    })?;
    Ok(ids)
}

/// What a bundle would change (docs/widget-data.md §8.8): its data by plugin, with counts,
/// values a newer plugin made, and its glyx.yml as a template would replace yours.
fn bundle_summary(storage: &crate::svc::storage::Storage, rt: &crate::state::Runtime, b: &Bundle, user_plugins: &Path) -> Value {
    let on: HashSet<(String, String)> = settings::widget_keys(rt).into_iter().map(|w| (w.plugin, w.id)).collect();
    let widget = |p: &str, w: &str| on.contains(&(p.to_string(), w.to_string())).then(|| w.to_string());
    let spec = backup::MergeSpec { take: false, optional: true, dry: true, only_missing: false, widget: &widget };
    let report = backup::merge(storage, &rt.plugins, &b.data, &spec);
    let mut plugins: Vec<Value> = Vec::new();
    for (p, obj) in &b.data {
        let installed = rt.plugins.get(p);
        let entries = obj.get("entries").and_then(Value::as_array).map_or(0, Vec::len);
        let changes: Vec<&Value> = report.changes.iter().filter(|c| c["plugin"] == *p).collect();
        plugins.push(json!({
            "plugin": p, "name": installed.map_or(p.clone(), |pl| pl.manifest.name.to_string()), "installed": installed.is_some(),
            "version": obj.get("plugin"), "entries": entries, "changes": changes,
            "widgets": report.widgets.iter().filter(|(wp, _)| wp == p).count(),
        }));
    }
    // With its config, a widget's own data goes to the widgets of that config.
    let (config, in_config) = match &b.config {
        Some(text) => match prepare(Kind::Template, text.clone().into_bytes(), &rt.config, |id| rt.plugins.get(id), user_plugins) {
            Ok((_, summary)) => (summary, bundle_widgets(text, &b.data)),
            Err(e) => (json!({ "error": e }), 0),
        },
        None => (Value::Null, 0),
    };
    let mut out = report.to_json();
    out["kind"] = json!("bundle");
    out["exported"] = json!(b.exported);
    out["app"] = json!(b.app);
    out["plugins"] = json!(plugins);
    out["config"] = config;
    out["configWidgets"] = json!(in_config);
    out
}

/// The widgets of a bundle's config, in order, as (plugin, id) with the ids the computer that
/// exported it gave them (a widget without an `id` numbered as there). Empty when it does not read.
fn exported_ids(text: &str) -> Vec<(String, String)> {
    parse_value(text).map(|v| runtime_widgets(&v)).unwrap_or_default()
}

/// The widgets of a config as the dashboard runs them, in order, as (plugin, id): after
/// `migrate` (a widget of a retired plugin is two), numbered as state.rs assign_ids numbers
/// them. Empty when it does not read.
fn runtime_widgets(value: &Value) -> Vec<(String, String)> {
    let Ok(cfg) = config::from_value(value) else { return Vec::new() };
    let ids = crate::state::assign_ids(&cfg);
    crate::state::widgets_with_ids(&cfg, &ids).filter(|(w, _)| w.uses.is_none()).map(|(w, id)| (w.plugin.clone(), id.clone())).collect()
}

/// How many widgets of a bundle's config have data of their own in it.
fn bundle_widgets(text: &str, data: &serde_json::Map<String, Value>) -> usize {
    let placed: HashSet<(String, String)> = exported_ids(text).into_iter().collect();
    let mut own = HashSet::new();
    for (p, obj) in data {
        for w in obj.get("entries").and_then(Value::as_array).into_iter().flatten().filter_map(|e| e.get("widget").and_then(Value::as_str)) {
            if placed.contains(&(p.clone(), w.to_string())) {
                own.insert((p.clone(), w.to_string()));
            }
        }
    }
    own.len()
}

/// Adds a template's pages after yours under revision `rev`, each widget with an id of its own
/// (as Add widget gives one), and with `look` its theme and moments. Your widgets keep theirs,
/// written or not (apply_to_file).
fn add_pages(state: &AppState, path: &Path, backup_dir: &Path, p: Pages, look: bool, allow_drop: bool) -> Result<(), String> {
    let mut taken = taken_ids(state);
    let wrapped = json!({ "pages": own_ids(p.pages, &p.ran, &mut taken) });
    let mut ops = Vec::new();
    for page in wrapped["pages"].as_array().cloned().unwrap_or_default() {
        ops.push(Patch::Insert { path: "/pages/-".into(), value: page, duplicate_of: None });
    }
    if look {
        ops.extend(p.theme.map(|value| Patch::Set { path: "/theme".into(), value }));
        ops.extend(p.moments.map(|value| Patch::Set { path: "/moments".into(), value }));
    }
    settings::apply_to_file(path, settings::Backup::with_data(backup_dir, Some(&state.storage)), &p.rev, &ops, allow_drop).map(|_| ()).map_err(|e| match e.code {
        Code::Conflict => "glyx.yml changed since this template was shown, so its list of changes is out of date. Open it again to see what it changes now.".to_string(),
        _ => e.message,
    })
}

/// Gives the widgets of a template's pages ids nothing here has (`taken`), so they start empty,
/// and has each widget of it placed again (`use`, docs/profiles.md §6.3) follow the one it shows.
/// `ran[page][widget]` is the id the template ran that widget under, which is what a `use` in it
/// names: the ids were dropped before anything was noted, so a `use` kept the template's name
/// for a widget that now had another, and its place showed nothing, or one of the user's own
/// widgets that happened to have that id. A `use` of a widget the template does not bring is
/// left out: its page cannot show what it does not have.
fn own_ids(pages: Vec<Value>, ran: &[Vec<String>], taken: &mut HashSet<String>) -> Vec<Value> {
    let mut pages = pages;
    let mut renamed = Vec::new();
    for (pi, page) in pages.iter_mut().enumerate() {
        for (wi, w) in page.get_mut("widgets").and_then(Value::as_array_mut).into_iter().flatten().enumerate() {
            let Some(w) = w.as_object_mut().filter(|w| !w.contains_key("use")) else { continue };
            let plugin = w.get("plugin").and_then(Value::as_str).unwrap_or("").to_string();
            let id = settings::fresh_id(&plugin, taken);
            if config::valid_widget_id(&id) {
                taken.insert(id.clone());
                w.insert("id".into(), json!(id));
                if let Some(old) = ran.get(pi).and_then(|p| p.get(wi)) {
                    renamed.push((old.clone(), id));
                }
            }
        }
    }
    for page in &mut pages {
        if let Some(list) = page.get_mut("widgets").and_then(Value::as_array_mut) {
            list.retain(|w| w.get("use").and_then(Value::as_str).is_none_or(|u| renamed.iter().any(|(old, _)| old == u)));
        }
    }
    let mut wrapped = json!({ "pages": pages });
    diff::follow_uses(&mut wrapped, &renamed);
    wrapped["pages"].take().as_array().cloned().unwrap_or_default()
}

/// Gives a widget added on its own an id nothing here has, so it starts empty (docs/widget-data.md
/// §8.3): the one it came with while that is free, else one as Add widget gives. `rekey` knows
/// the ids written in the file only; an id that came with the widget may also be one a widget
/// here runs under without it being written (`rss-1`, as the first dashboard's are), one in the
/// trash, or one the pet or the assistant is told to read. Kept, it would be written for the
/// newcomer, which then took that widget's data, its pill and what it shares, the user's own
/// widget moving on to the next number.
fn id_of_its_own(o: &mut serde_json::Map<String, Value>, taken: &HashSet<String>) {
    if o.get("id").and_then(Value::as_str).is_some_and(|id| !taken.contains(id)) {
        return;
    }
    let plugin = o.get("plugin").and_then(Value::as_str).unwrap_or("").to_string();
    let id = settings::fresh_id(&plugin, taken);
    if config::valid_widget_id(&id) {
        o.insert("id".into(), json!(id));
    } else {
        o.remove("id");
    }
}

/// Appends the widget to `page`; with no place of its own, the dashboard puts it where it fits.
fn add_widget(state: &AppState, path: &Path, backup_dir: &Path, page: usize, widget: Value, allow_drop: bool) -> Result<(), String> {
    // Before the read below: taking `runtime` twice on one thread can deadlock behind a writer.
    let taken = taken_ids(state);
    let (op, rev) = {
        let rt = state.runtime.read().unwrap();
        rt.config.pages.get(page).ok_or("That page no longer exists.")?;
        let mut widget = widget;
        if let Some(o) = widget.as_object_mut() {
            o.remove("y");
            id_of_its_own(o, &taken);
        }
        let op = Patch::Insert { path: format!("/pages/{page}/widgets/-"), value: widget, duplicate_of: None };
        (op, rt.rev.clone())
    };
    settings::apply_to_file(path, settings::Backup::with_data(backup_dir, Some(&state.storage)), &rev, &[op], allow_drop).map(|_| ()).map_err(|e| e.message)
}

/// Writes the package to `<user plugins>/<id>`, replacing an older version in one step.
fn install(root: &Path, pkg: &Package) -> Result<(), String> {
    install_dir(root, &pkg.manifest.id, &pkg.files)
}

/// Writes `files` to `<root>/<id>`, replacing what was there in one step (plugins, and the
/// packs of packs.rs).
pub(crate) fn install_dir(root: &Path, id: &str, files: &[(PathBuf, Vec<u8>)]) -> Result<(), String> {
    // The plugins folder is in the data folder, which may be read-only (locations.rs).
    let _writing = crate::locations::writing(&root.join(id)).map_err(|e| format!("Cannot install {id}: {}", e.message))?;
    // Checked again here for the packs, which come through this too: no file writes over another.
    same_on_disk(files).map_err(|e| format!("Cannot install {id}: {e}"))?;
    let io = |e: std::io::Error| format!("Cannot install {id}: {e}");
    std::fs::create_dir_all(root).map_err(io)?;
    let tmp = root.join(format!(".{id}.installing"));
    let _ = std::fs::remove_dir_all(&tmp);
    for (rel, data) in files {
        let target = tmp.join(rel);
        if let Some(dir) = target.parent() {
            std::fs::create_dir_all(dir).map_err(io)?;
        }
        // Each file is new in a folder that is new: a name that opens one written before it (two
        // names the disk takes for one file in a way same_on_disk does not know) stops the
        // install here, with nothing of it in place.
        let written = std::fs::OpenOptions::new().write(true).create_new(true).open(&target).and_then(|mut f| std::io::Write::write_all(&mut f, data));
        if let Err(e) = written {
            let _ = std::fs::remove_dir_all(&tmp);
            return Err(if e.kind() == std::io::ErrorKind::AlreadyExists {
                format!("Cannot install {id}: the package contains two files that would be the same file on this disk: {}", rel.display())
            } else {
                io(e)
            });
        }
    }
    // The old version is moved aside, not deleted, until the new one is in place: if a step
    // fails (a file held open by antivirus, say), the old version is put back.
    let dest = root.join(id);
    let old = root.join(format!(".{id}.old"));
    let _ = std::fs::remove_dir_all(&old);
    let had_old = dest.exists();
    if had_old {
        std::fs::rename(&dest, &old).map_err(io)?;
    }
    if let Err(e) = std::fs::rename(&tmp, &dest) {
        if had_old {
            let _ = std::fs::rename(&old, &dest);
        }
        let _ = std::fs::remove_dir_all(&tmp);
        return Err(io(e));
    }
    let _ = std::fs::remove_dir_all(&old);
    Ok(())
}

/// The templates, widgets and widget sources of glyx.org and of the catalogs added on this
/// computer, as one catalog (catalog.rs `merge`, docs/catalogs.md §5), for the app's Gallery
/// (src/gallery.js): each entry with its `catalog`, `catalogs` with how each read, and `signed`:
/// whether glyx.org's signature checked out, else why not. Dev builds can read a local copy of
/// glyx.org's from `GLYX_CATALOG_FILE` (e.g. the website repo before it is pushed), and its
/// signature from that path with `.sig`.
#[tauri::command]
pub async fn gallery_catalog(app: AppHandle) -> Result<Value, String> {
    // No cap: gallery.js keeps a merge that worked for the run, so it waits for each read to end.
    catalog::merge(catalog::read_all(&app, None).await)
}

/// Which plugins are installed, so the gallery can offer Install, Update, Uninstall or nothing:
/// `builtin` ones come with Glyx and cannot be removed; `used` counts their widgets on the pages;
/// `kinds` what each brings (plugins.rs `compute_kinds`).
#[tauri::command]
pub fn gallery_installed(state: State<'_, AppState>) -> Value {
    let rt = state.runtime.read().unwrap();
    let placed = settings::widget_keys(&rt);
    let plugins: serde_json::Map<String, Value> = rt
        .plugins
        .iter()
        .map(|(id, p)| {
            let used = placed.iter().filter(|w| &w.plugin == id).count();
            // What it may do, in the install dialog's words, for its detail page (src/plugin-detail.js).
            let permissions = describe_permissions(&p.manifest);
            (id.clone(), json!({ "version": p.manifest.version, "builtin": !p.dir.starts_with(&state.paths.user_plugins), "used": used, "kinds": p.manifest.kinds, "permissions": permissions }))
        })
        .collect();
    json!({ "plugins": plugins, "canInstall": cfg!(feature = "edition-advanced") })
}

/// Removes an installed widget source (one in the user plugins folder; those that come with Glyx
/// stay). Its widgets stay on their pages, marked as not installed, and what it stored stays
/// until Settings › Widget data clears it (docs/widget-data.md §8.7), so installing it again
/// picks up where it was. Allowed in every edition: one installed under Advanced can still go.
#[tauri::command(async)]
pub fn plugin_uninstall(app: AppHandle, state: State<'_, AppState>, plugin: String) -> Result<(), String> {
    if !crate::plugins::valid_id(&plugin) {
        return Err("Not a plugin.".into());
    }
    let root = state.paths.user_plugins.clone();
    let dir = root.join(&plugin);
    {
        let rt = state.runtime.read().unwrap();
        let p = rt.plugins.get(&plugin).ok_or("This is not installed.")?;
        if p.dir != dir {
            return Err("This widget comes with Glyx and cannot be uninstalled.".into());
        }
    }
    {
        // Let go before the reload below, which asks for it again: a folder made read-only
        // between the two (it waits for the writes under way) would have both wait for good.
        let _writing = crate::locations::writing(&dir).map_err(|e| format!("Cannot uninstall {plugin}: {}", e.message))?;
        // Renamed aside first, so a file held open (an antivirus, say) leaves no half plugin behind.
        let aside = root.join(format!(".{plugin}.removing"));
        let _ = std::fs::remove_dir_all(&aside);
        std::fs::rename(&dir, &aside).map_err(|e| format!("Cannot uninstall {plugin}: {e}"))?;
        if let Err(e) = std::fs::remove_dir_all(&aside) {
            log::warn!("plugin {plugin}: uninstalled, but {} is left: {e}", aside.display());
        }
    }
    // What the user took back from it goes with it: installed again, it asks anew (docs/lan-drop.md §6.3).
    crate::access::shared(&state.paths.data_root).forget_plugin(&plugin);
    config::reload(&app);
    Ok(())
}

/// An item picked in the gallery: the same `glyx://` link the website opens, so it goes
/// through the same download, checks and confirmation.
#[tauri::command]
pub fn gallery_open(app: AppHandle, link: String) -> Result<(), String> {
    if !link.starts_with("glyx://") {
        return Err("Not a Glyx link.".into());
    }
    from_link(&app, &link);
    Ok(())
}

/// A widget setup from the gallery (a `glyx://add` link), read for Add widget, which adds it like
/// one of the plugin's own presets: through its size step, onto the page it was opened on.
/// Checked as an import is: one that reads an environment variable is refused, and URLs on the
/// local network come back as `warnings`, so Add widget can show the import's summary instead.
/// `plugin`: the plugin of the card it was picked on; a setup of another plugin is refused, since
/// Add widget would give its options to that card's plugin.
#[tauri::command]
pub async fn gallery_widget(link: String, plugin: Option<String>) -> Result<Value, String> {
    let u = Url::parse(&link).ok().filter(|u| u.scheme() == "glyx" && u.host_str() == Some("add")).ok_or("Not a Glyx widget link.")?;
    let param = |k: &str| u.query_pairs().find(|(n, _)| n == k).map(|(_, v)| v.into_owned());
    let text = match (param("w"), param("url")) {
        (Some(c), _) => decode_inline(&c)?,
        (None, Some(url)) => decode_text(&download(&url, MAX_TEXT).await?).ok_or("What was downloaded for the widget is not text.")?,
        _ => return Err("The link contains nothing to add.".into()),
    };
    read_gallery_widget(&text, plugin.as_deref())
}

/// The checks of `gallery_widget` on the text it read.
fn read_gallery_widget(text: &str, plugin: Option<&str>) -> Result<Value, String> {
    let mut value = parse_value(text)?;
    if let Some(e) = foreign_format(&value) {
        return Err(e);
    }
    let mut env = Vec::new();
    env_refs(&value, &mut env);
    if let Some(first) = env.first() {
        return Err(format!("This widget reads an environment variable of your PC ({first}). Glyx does not import those."));
    }
    let w: WidgetCfg = serde_json::from_value(value.clone()).map_err(|e| format!("This is not a widget: {e}"))?;
    if let Some(p) = plugin.filter(|p| *p != w.plugin) {
        return Err(format!("This setup is for the widget \"{}\", not \"{p}\".", w.plugin));
    }
    let mut local = Vec::new();
    collect_local_urls(&w.config, &mut local);
    // Its id and place are the page's to give.
    if let Some(o) = value.as_object_mut() {
        for k in ["id", "x", "y"] {
            o.remove(k);
        }
    }
    let warnings: Vec<String> = local.iter().take(5).map(|u| format!("Reaches your local network: {u}")).collect();
    Ok(json!({ "widget": value, "warnings": warnings }))
}

/// For tests and the website: `base64url(deflate-raw(text))`.
#[cfg(test)]
fn encode_inline(text: &str) -> String {
    use std::io::Write;
    let mut enc = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::best());
    enc.write_all(text.as_bytes()).unwrap();
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(enc.finish().unwrap())
}

#[cfg(test)]
mod tests;
