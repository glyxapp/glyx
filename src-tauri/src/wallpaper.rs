//! A picture behind the dashboard (docs/themes.md §6): one image the user picks, copied to
//! `<data>/state/wallpaper.<ext>`. It belongs to this computer (docs/settings.md S2), so it is
//! not in glyx.yml; the accent taken from it is, as any other. The shell gets an address on the
//! plugin protocol (`<base>/_wallpaper/wallpaper.<ext>`, protocol.rs), served to the main window
//! only, which the window's CSP already allows for images: as a `data:` URL the picture went
//! through the bridge as base64 at every start and stayed in the page twice over, as a string
//! and in the `--wall` CSS variable (a 3 MB JPEG held about 8 MB).

use std::io::Read as _;
use std::path::{Path, PathBuf};

use serde_json::{json, Value};
use tauri::{AppHandle, Manager, State};

use crate::error::{CallError, Code, CallResult, OrInternal};
use crate::state::AppState;

/// Larger pictures are refused: the webview decodes it whole behind the dashboard, and the
/// protocol reads it whole for each load.
const MAX_BYTES: u64 = 8 * 1024 * 1024;

fn dir(data_root: &Path) -> PathBuf {
    data_root.join("state")
}

/// The image's type from its first bytes, not from its name: PNG, JPEG or WebP.
fn kind(head: &[u8]) -> Option<(&'static str, &'static str)> {
    if head.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some(("png", "image/png"))
    } else if head.starts_with(b"\xff\xd8\xff") {
        Some(("jpg", "image/jpeg"))
    } else if head.len() >= 12 && &head[..4] == b"RIFF" && &head[8..12] == b"WEBP" {
        Some(("webp", "image/webp"))
    } else {
        None
    }
}

/// The path the protocol serves the picture at, under the plugin base (protocol.rs).
pub(crate) const PATH: &str = "_wallpaper";

/// The shell's address of `file`. `v` is the file's time, so a new picture of the same type is a
/// new address: the webview does not show the old one from its cache, and Settings works out the
/// new picture's colours (app-settings.js compares addresses).
fn address(file: &str, stamp: u128) -> String {
    let base = if cfg!(windows) { "http://plugin.localhost" } else { "plugin://localhost" };
    format!("{base}/{PATH}/{file}?v={stamp}")
}

/// The kept file's name from prefs, if it is one of ours (never a path).
fn kept(prefs: &serde_json::Map<String, Value>) -> Option<&str> {
    prefs.get("wallpaper")?.get("file").and_then(Value::as_str).filter(|f| f.starts_with("wallpaper.") && !f.contains(['/', '\\']))
}

/// The wallpaper kept now: `{ url, name }`, or null. A prefs entry whose file is gone is dropped.
/// Only the first bytes are read, to know it is still a picture; the page loads the rest.
fn current(data_root: &Path) -> Option<Value> {
    let mut prefs = crate::prefs::read(data_root);
    let file = kept(&prefs)?.to_owned();
    let opened = std::fs::File::open(dir(data_root).join(&file)).and_then(|mut f| {
        let mut head = Vec::with_capacity(12);
        f.by_ref().take(12).read_to_end(&mut head)?;
        Ok((head, f.metadata()?.modified()?))
    });
    match opened {
        Ok((head, modified)) => {
            kind(&head)?;
            let stamp = modified.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
            let name = prefs.get("wallpaper").and_then(|e| e.get("name")).cloned().unwrap_or(Value::Null);
            Some(json!({ "url": address(&file, stamp), "name": name }))
        }
        // Gone: forgotten. Held by another program for a moment (an antivirus, a sync client): kept.
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            prefs.remove("wallpaper");
            crate::prefs::write(data_root, &prefs);
            None
        }
        Err(_) => None,
    }
}

/// The body and type of `<PATH>/<file>` for protocol.rs: only the picture prefs name now, and
/// only if it is still a PNG, JPEG or WebP (the type is from its bytes, not its name).
pub(crate) fn served(data_root: &Path, file: &str) -> Option<(Vec<u8>, &'static str)> {
    let prefs = crate::prefs::read(data_root);
    if kept(&prefs)? != file {
        return None;
    }
    let body = std::fs::read(dir(data_root).join(file)).ok()?;
    let (_, mime) = kind(&body)?;
    Some((body, mime))
}

/// Removes every `wallpaper.*` in the state folder but `keep`.
fn remove_others(data_root: &Path, keep: Option<&str>) {
    let Ok(entries) = std::fs::read_dir(dir(data_root)) else { return };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if name.starts_with("wallpaper.") && Some(name.as_str()) != keep {
            let _ = std::fs::remove_file(e.path());
        }
    }
}

/// The wallpaper of this computer: `{ url, name }` or null. Off the main thread: it touches the
/// disk (prefs, the picture's first bytes).
#[tauri::command]
pub async fn wallpaper_get(state: State<'_, AppState>) -> Result<Option<Value>, String> {
    let root = state.paths.data_root.clone();
    tauri::async_runtime::spawn_blocking(move || current(&root)).await.map_err(|e| e.to_string())
}

/// Lets the user pick a picture and keeps a copy of it; null when cancelled. READ_ONLY while the
/// data folder takes no writes, INVALID for a file too large or not a PNG, JPEG or WebP.
#[tauri::command]
pub async fn wallpaper_pick(app: AppHandle) -> CallResult<Option<Value>> {
    use tauri_plugin_dialog::DialogExt as _;
    let state = app.state::<AppState>();
    if let Some(why) = state.storage.read_only() {
        return Err(CallError::new(Code::ReadOnly, why));
    }
    let picker = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        picker.dialog().file().set_title("Choose a picture for behind the dashboard").add_filter("Pictures", &["png", "jpg", "jpeg", "webp"]).blocking_pick_file()
    })
    .await
    .ok()
    .flatten()
    .and_then(|p| p.into_path().ok());
    let Some(path) = picked else { return Ok(None) };
    let size = std::fs::metadata(&path).or_internal()?.len();
    if size > MAX_BYTES {
        return Err(CallError::new(Code::Invalid, format!("The picture is {:.1} MB; pick one of 8 MB or less (a JPEG the size of the screen is best).", size as f64 / 1048576.0)));
    }
    let bytes = std::fs::read(&path).or_internal()?;
    let Some((ext, _)) = kind(&bytes) else {
        return Err(CallError::new(Code::Invalid, "This is not a PNG, JPEG or WebP picture."));
    };
    let root = &state.paths.data_root;
    let file = format!("wallpaper.{ext}");
    let target = dir(root).join(&file);
    {
        // Let go of before the prefs are written, which take the same guard.
        let _writing = crate::locations::writing(&target)?;
        std::fs::create_dir_all(dir(root)).or_internal()?;
        crate::files::write_replace(&target, &bytes).or_internal()?;
    }
    remove_others(root, Some(&file));
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned());
    let mut prefs = crate::prefs::read(root);
    prefs.insert("wallpaper".into(), json!({ "file": file, "name": name }));
    crate::prefs::write(root, &prefs);
    Ok(current(root))
}

/// Forgets the wallpaper and deletes its copy.
#[tauri::command(async)]
pub fn wallpaper_clear(state: State<'_, AppState>) -> CallResult<()> {
    if let Some(why) = state.storage.read_only() {
        return Err(CallError::new(Code::ReadOnly, why));
    }
    let root = &state.paths.data_root;
    remove_others(root, None);
    let mut prefs = crate::prefs::read(root);
    if prefs.remove("wallpaper").is_some() {
        crate::prefs::write(root, &prefs);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kinds() {
        assert_eq!(kind(b"\x89PNG\r\n\x1a\n....").map(|k| k.0), Some("png"));
        assert_eq!(kind(b"\xff\xd8\xff\xe0").map(|k| k.0), Some("jpg"));
        assert_eq!(kind(b"RIFF\0\0\0\0WEBPVP8 ").map(|k| k.0), Some("webp"));
        assert!(kind(b"<svg xmlns").is_none());
        assert!(kind(b"GIF89a").is_none());
    }

    #[test]
    fn the_shell_gets_an_address_not_the_picture() {
        let root = std::env::temp_dir().join(format!("glyx-wallpaper-{}", std::process::id()));
        std::fs::create_dir_all(dir(&root)).unwrap();
        std::fs::write(dir(&root).join("prefs.json"), r#"{"wallpaper":{"file":"wallpaper.jpg","name":"beach.jpg"}}"#).unwrap();
        std::fs::write(dir(&root).join("wallpaper.jpg"), [b"\xff\xd8\xff\xe0".as_slice(), &[7; 4096]].concat()).unwrap();
        let w = current(&root).unwrap();
        let url = w["url"].as_str().unwrap();
        let base = if cfg!(windows) { "http://plugin.localhost" } else { "plugin://localhost" };
        assert!(url.starts_with(&format!("{base}/_wallpaper/wallpaper.jpg?v=")), "{url}");
        assert!(url.len() < 100, "{url}");
        assert_eq!(w["name"], "beach.jpg");
        assert_eq!(served(&root, "wallpaper.jpg").map(|(b, m)| (b.len(), m)), Some((4100, "image/jpeg")));
        // No longer a picture: nothing to show, but the entry is kept. Gone: forgotten.
        std::fs::write(dir(&root).join("wallpaper.jpg"), b"<svg").unwrap();
        assert!(current(&root).is_none() && served(&root, "wallpaper.jpg").is_none());
        assert!(crate::prefs::read(&root).contains_key("wallpaper"));
        std::fs::remove_file(dir(&root).join("wallpaper.jpg")).unwrap();
        assert!(current(&root).is_none());
        assert!(!crate::prefs::read(&root).contains_key("wallpaper"));
        let _ = std::fs::remove_dir_all(&root);
    }
}
