//! Newer versions of the installed widgets and mini apps (docs/catalogs.md §8). The catalogs
//! the gallery reads are read again with each automatic check of Glyx itself (updater.rs `start`,
//! when Glyx starts and every few hours, under the same Check automatically switch), and their
//! packages compared with the plugins installed in the user plugins folder; those that come with
//! Glyx update with it. Nothing is downloaded but the catalogs: an update installs from its
//! catalog entry's link, through the install dialog, as the gallery's Update button does.
//!
//! What the catalogs listed is kept (`FOUND`); which of it is newer than what is installed is
//! worked out on each ask, so an update installed meanwhile is no longer offered. Every check
//! is told as `glyx:plugin-updates`.

use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::catalog;
use crate::plugins::cmp_version;
use crate::state::AppState;

/// One package a catalog lists.
#[derive(Clone, Debug, PartialEq)]
struct Offer {
    id: String,
    name: String,
    version: String,
    link: String,
    catalog: String,
}

#[derive(Default)]
struct Found {
    offers: Vec<Offer>,
    /// Unix seconds of the last check that read at least one catalog.
    last_check: Option<u64>,
    checking: bool,
}

static FOUND: Mutex<Found> = Mutex::new(Found { offers: Vec::new(), last_check: None, checking: false });

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

/// The link an entry installs from, with its SHA-256 when the catalog gives one, as gallery.js
/// `sourceLink` makes it, so the install checks the package is the one listed.
fn link_of(e: &Value) -> Option<String> {
    let link = e.get("link").and_then(Value::as_str).filter(|l| l.starts_with("glyx://"))?;
    let sha = e.get("sha256").and_then(Value::as_str).filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()));
    Some(match sha {
        Some(sha) if !link.contains("sha256=") => format!("{link}{}sha256={sha}", if link.contains('?') { '&' } else { '?' }),
        _ => link.to_string(),
    })
}

/// The packages of the catalogs (`sources`, as catalog::merge gives them), the official ones first.
fn offers(merged: &Value) -> Vec<Offer> {
    let list = merged.get("sources").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
    list.iter()
        .filter_map(|e| {
            let s = |k: &str| e.get(k).and_then(Value::as_str).map(str::to_string);
            Some(Offer {
                id: s("id")?,
                version: s("version")?,
                link: link_of(e)?,
                name: s("name").unwrap_or_default(),
                catalog: e.pointer("/catalog/name").and_then(Value::as_str).unwrap_or_default().to_string(),
            })
        })
        .collect()
}

/// An installed plugin: its id, version and name; `builtin` when it comes with Glyx.
pub struct Have<'a> {
    pub id: &'a str,
    pub version: &'a str,
    pub name: &'a str,
    pub builtin: bool,
}

/// The updates among `offers` for `have`: per plugin installed by the user, the newest version
/// a catalog lists when it is newer than the one installed (on a tie, the first catalog's).
fn updates(offers: &[Offer], have: &[Have]) -> Vec<Value> {
    let mut out: Vec<Value> = have
        .iter()
        .filter(|h| !h.builtin)
        .filter_map(|h| {
            let best = offers.iter().filter(|o| o.id == h.id).reduce(|a, b| if cmp_version(&b.version, &a.version).is_gt() { b } else { a })?;
            cmp_version(&best.version, h.version).is_gt().then(|| {
                let name = if h.name.is_empty() { &best.name } else { h.name };
                json!({ "id": h.id, "name": name, "have": h.version, "version": best.version, "link": best.link, "catalog": best.catalog })
            })
        })
        .collect();
    out.sort_by(|a, b| a["name"].as_str().unwrap_or_default().to_lowercase().cmp(&b["name"].as_str().unwrap_or_default().to_lowercase()));
    out
}

/// What there is to update now: `updates`, `lastCheck`, `checking`, and `canInstall` (false where
/// this edition installs no packages, which then checks nothing).
fn snapshot<R: Runtime>(app: &AppHandle<R>) -> Value {
    let state = app.state::<AppState>();
    let rt = state.runtime.read().unwrap();
    let have: Vec<Have> = rt
        .plugins
        .iter()
        .map(|(id, p)| Have { id, version: &p.manifest.version, name: &p.manifest.name, builtin: !p.dir.starts_with(&state.paths.user_plugins) })
        .collect();
    let found = FOUND.lock().unwrap();
    json!({
        "updates": updates(&found.offers, &have),
        "lastCheck": found.last_check,
        "checking": found.checking,
        "canInstall": can_install(),
    })
}

/// Unix seconds of the last check that read a catalog (updater.rs `start` times the next one by it).
pub fn last_check() -> Option<u64> {
    FOUND.lock().unwrap().last_check
}

fn can_install() -> bool {
    cfg!(feature = "edition-advanced")
}

/// Reads the catalogs again and tells the shell what is newer. One check at a time: a second
/// ask while one runs gets what is known.
pub async fn check<R: Runtime>(app: &AppHandle<R>) -> Value {
    if !can_install() {
        return snapshot(app);
    }
    {
        let mut f = FOUND.lock().unwrap();
        if f.checking {
            drop(f);
            return snapshot(app);
        }
        f.checking = true;
    }
    let _ = app.emit("glyx:plugin-updates", snapshot(app));
    let merged = catalog::merge(catalog::read_all(app, None).await);
    {
        let mut f = FOUND.lock().unwrap();
        f.checking = false;
        match &merged {
            Ok(m) => {
                f.offers = offers(m);
                f.last_check = Some(now());
            }
            // Offline or the catalogs down: what was found before stays.
            Err(e) => log::info!("plugin updates: {e}"),
        }
    }
    let s = snapshot(app);
    let _ = app.emit("glyx:plugin-updates", &s);
    s
}

#[tauri::command(async)]
pub fn plugin_updates(app: AppHandle) -> Value {
    snapshot(&app)
}

#[tauri::command]
pub async fn plugin_updates_check(app: AppHandle) -> Value {
    check(&app).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(id: &str, version: &str, catalog: &str) -> Value {
        json!({ "id": id, "version": version, "name": id, "link": format!("glyx://install?url=https://x/{id}-{version}.zip"),
            "sha256": "a".repeat(64), "catalog": { "name": catalog } })
    }

    fn have<'a>(id: &'a str, version: &'a str, builtin: bool) -> Have<'a> {
        Have { id, version, name: "", builtin }
    }

    #[test]
    fn only_newer_versions_of_plugins_the_user_installed() {
        let merged = json!({ "sources": [entry("a.one", "1.2.0", "glyx.org"), entry("b.two", "1.0.0", "glyx.org"), entry("glyx.clock", "9.0.0", "glyx.org"), entry("c.three", "2.0.0", "glyx.org")] });
        let got = updates(&offers(&merged), &[have("a.one", "1.1.9", false), have("b.two", "1.0.0", false), have("glyx.clock", "1.0.0", true), have("c.three", "2.0.0-beta", false)]);
        let ids: Vec<&str> = got.iter().map(|u| u["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["a.one", "c.three"]);
        assert_eq!(got[0]["have"], "1.1.9");
        assert!(got[0]["link"].as_str().unwrap().ends_with(&format!("&sha256={}", "a".repeat(64))));
    }

    #[test]
    fn the_newest_of_several_catalogs_and_the_first_on_a_tie() {
        let merged = json!({ "sources": [entry("a.one", "1.1.0", "glyx.org"), entry("a.one", "1.3.0", "Mine"), entry("b.two", "2.0.0", "glyx.org"), entry("b.two", "2.0.0", "Mine")] });
        let got = updates(&offers(&merged), &[have("a.one", "1.0.0", false), have("b.two", "1.0.0", false)]);
        assert_eq!((got[0]["version"].as_str(), got[0]["catalog"].as_str()), (Some("1.3.0"), Some("Mine")));
        assert_eq!(got[1]["catalog"], "glyx.org");
    }

    #[test]
    fn entries_without_an_id_version_or_glyx_link_offer_nothing() {
        let merged = json!({ "sources": [{ "id": "a.one", "link": "glyx://x" }, { "id": "a.one", "version": "2.0.0", "link": "https://x" }, { "version": "2.0.0", "link": "glyx://x" }] });
        assert!(offers(&merged).is_empty());
    }
}
