//! Files sealed with a passphrase, written and read by the shell alone (docs/data-safety.md §4):
//! this computer's recovery key, and a backup of the Authenticator's accounts. The passphrase is
//! asked by the shell's own dialog and comes here; no plugin page sees it or the file.

use serde_json::{json, Value};
use tauri::AppHandle;

use crate::error::{CallError, CallResult, OrInternal};
use crate::svc::seal;

const AUTHENTICATOR: &str = "glyx.authenticator";

/// The file the user picks to save (`save`: `name` is offered) or to open; None when cancelled.
async fn pick(app: &AppHandle, title: &'static str, save: Option<String>) -> CallResult<Option<std::path::PathBuf>> {
    use tauri_plugin_dialog::DialogExt as _;
    let dialog = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let d = dialog.dialog().file().set_title(title).add_filter("Glyx sealed file", &["json"]);
        match save {
            Some(name) => d.set_file_name(&name).blocking_save_file(),
            None => d.blocking_pick_file(),
        }
    })
    .await
    .or_internal()?;
    Ok(picked.and_then(|p| p.into_path().ok()))
}

fn today() -> String {
    crate::stamp::iso_utc(std::time::SystemTime::now()).get(..10).unwrap_or("").to_string()
}

fn write(path: &std::path::Path, sealed: &Value) -> CallResult<()> {
    let text = serde_json::to_string_pretty(sealed).or_internal()? + "\n";
    crate::files::write_replace(path, text.as_bytes()).map_err(|e| CallError::internal(format!("Cannot write {}: {e}", path.display())))
}

fn read(path: &std::path::Path) -> CallResult<Value> {
    // A sealed file is a few KB: one far larger is not one.
    let bytes = std::fs::read(path).ok().filter(|b| b.len() <= 4 * 1024 * 1024).ok_or_else(|| CallError::bad_args(format!("Cannot read {}.", path.display())))?;
    serde_json::from_slice(&bytes).map_err(|_| CallError::bad_args("This is not a file sealed by Glyx."))
}

/// Whether this computer has a data key, and so something a recovery key would carry.
#[tauri::command(async)]
pub fn seal_status() -> Value {
    json!({ "key": seal::has_data_key(), "minPass": seal::MIN_PASS })
}

/// Saves this computer's recovery key where the user picks: its data key sealed with `pass`.
/// Returns where it went, or null when cancelled.
#[tauri::command]
pub async fn seal_recovery_save(app: AppHandle, pass: String) -> CallResult<Option<String>> {
    let sealed = tauri::async_runtime::spawn_blocking(move || seal::recovery(&pass)).await.or_internal()?.map_err(CallError::bad_args)?;
    let Some(path) = pick(&app, "Save your Glyx recovery key", Some(format!("glyx-recovery-key-{}.json", today()))).await? else { return Ok(None) };
    write(&path, &sealed)?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Takes the data key of a recovery key the user picks as this computer's, so what the other
/// computer sealed opens here (its files are tried again within seconds, storage/disk.rs).
/// False when cancelled.
#[tauri::command]
pub async fn seal_recovery_use(app: AppHandle, pass: String) -> CallResult<bool> {
    let Some(path) = pick(&app, "Open a Glyx recovery key", None).await? else { return Ok(false) };
    let sealed = read(&path)?;
    tauri::async_runtime::spawn_blocking(move || seal::recover(&pass, &sealed)).await.or_internal()?.map_err(CallError::bad_args)?;
    Ok(true)
}

/// Saves the Authenticator's accounts, keys and all, sealed with `pass`, where the user picks.
/// Refused while any is locked. Returns { path, count }, or null when cancelled or there are none.
#[tauri::command]
pub async fn otp_export(app: AppHandle, pass: String) -> CallResult<Option<Value>> {
    use crate::svc::otp;
    let (sealed, count) = tauri::async_runtime::spawn_blocking(move || -> Result<(Value, usize), String> {
        let accounts = otp::book().export(AUTHENTICATOR, crate::svc::storage::now_ms(), crate::svc::lock::locks())?;
        let count = accounts.len();
        if count == 0 {
            return Err("There are no accounts to back up.".into());
        }
        Ok((seal::seal_pass(&pass, otp::CARRIED, &otp::carry(accounts))?, count))
    })
    .await
    .or_internal()?
    .map_err(CallError::bad_args)?;
    let Some(path) = pick(&app, "Back up your Authenticator accounts", Some(format!("glyx-authenticator-{}.json", today()))).await? else { return Ok(None) };
    write(&path, &sealed)?;
    Ok(Some(json!({ "path": path.to_string_lossy(), "count": count })))
}

/// Adds the accounts of a backup `otp_export` wrote, which the user picks. Ones already here are
/// left as they are. Returns { added, duplicates }, or null when cancelled.
#[tauri::command]
pub async fn otp_import(app: AppHandle, pass: String) -> CallResult<Option<Value>> {
    use crate::svc::otp;
    let Some(path) = pick(&app, "Open a backup of Authenticator accounts", None).await? else { return Ok(None) };
    let sealed = read(&path)?;
    let added = tauri::async_runtime::spawn_blocking(move || -> Result<otp::Added, String> {
        let plain = seal::open_pass(&pass, otp::CARRIED, &sealed).map_err(|e| e.text())?;
        let now = crate::svc::storage::now_ms();
        otp::book().add(AUTHENTICATOR, otp::carried(&plain)?, now, crate::svc::lock::locks())
    })
    .await
    .or_internal()?
    .map_err(CallError::bad_args)?;
    Ok(Some(json!({ "added": added.added.len(), "duplicates": added.duplicates.len() })))
}
