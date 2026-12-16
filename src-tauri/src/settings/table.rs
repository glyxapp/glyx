//! Settings › Data & backups › a table opened (docs/data-tables.md §9): its rows to look at, to
//! change, add and delete (checked as `db.put` checks them), and as CSV to save or bring in. A
//! table of a plugin no longer installed opens too, from the declaration its data kept, to read.

use super::data::decls_of;
use super::*;
use crate::error::OrInternal;
use crate::svc::storage::{Decl, Scope, Write};
use crate::svc::table::{self, Mode};

/// The table stored at `key` of `plugin`, its declaration, and whether it may be changed here
/// (the plugin is installed).
fn find(state: &AppState, plugin: &str, key: &str) -> CallResult<(Decl, Vec<Decl>, bool)> {
    if !crate::plugins::valid_id(plugin) || key.is_empty() || key.starts_with('@') {
        return Err(CallError::bad_args("unknown table"));
    }
    let data = state.storage.snapshot(plugin).0;
    let rt = state.runtime.read().unwrap();
    let installed = rt.plugins.get(plugin);
    let decls = decls_of(plugin, installed, &data);
    let decl = decls.iter().find(|d| d.scope == Scope::Plugin && d.is_table() && d.matches(key)).cloned();
    let decl = decl.ok_or_else(|| CallError::bad_args("that is not a table"))?;
    Ok((decl, decls, installed.is_some()))
}

/// The table's declaration and rows: `{ name, key, label, count, fields, rows, rev, editable }`.
#[tauri::command(async)]
pub fn table_read(state: State<'_, AppState>, plugin: String, key: String) -> CallResult<Value> {
    let (decl, _, editable) = find(&state, &plugin, &key)?;
    let l = state.storage.state_load(&plugin, None, &key, &decl)?;
    let rows: Vec<Value> = table::rows(&l.value).into_iter().map(|(id, r)| table::with_id(id, r)).collect();
    Ok(json!({
        "name": decl.name, "key": key, "label": decl.label, "count": decl.count, "fields": decl.fields,
        "rows": rows, "rev": l.rev, "editable": editable && state.storage.read_only().is_none(),
    }))
}

/// Rows changed or added (`put`), and rows deleted (`remove`), in one write that every page of
/// the plugin hears. Each row of `put` is the whole row (`replace`: a form's, where a field left
/// out is one emptied), or with `merge` only the fields it names over the row there (`upsert`,
/// null taking one away: a CSV's, whose columns may be fewer than the table's fields). Every row
/// is checked first; one wrong and nothing is written. Returns the table's new revision.
#[tauri::command(async)]
pub fn table_write(app: AppHandle, state: State<'_, AppState>, plugin: String, key: String, put: Vec<Value>, remove: Vec<String>, merge: Option<bool>) -> CallResult<Value> {
    let (decl, decls, editable) = find(&state, &plugin, &key)?;
    if !editable {
        return Err(CallError::new(Code::ReadOnly, "This widget is not installed: its table can be read and saved as CSV, not changed."));
    }
    let fields = decl.fields.clone().unwrap_or_default();
    let mode = if merge == Some(true) { Mode::Upsert } else { Mode::Replace };
    if remove.len() > table::MAX_BATCH * 10 || remove.iter().any(|id| !table::valid_id(id)) {
        return Err(CallError::bad_args("unknown rows to delete"));
    }
    // Rows are about to go: the data as it is now is kept (backup.rs `safety`).
    if !remove.is_empty() {
        crate::backup::safety(&state.storage, &state.paths.config_dir.join("backup"), std::time::SystemTime::now());
    }
    // Worked out against the table as read, and written only over that: a page or sync writing
    // between has it read again (`PatchAt`), rather than a CSV's merged rows laid over theirs.
    let mut tries = 0;
    let written = loop {
        let current = state.storage.state_load(&plugin, None, &key, &decl)?;
        // A CSV may bring more rows than a page's batch: checked a thousand at a time, each
        // against the table as the ones before leave it, and written in one patch.
        let mut patch = Map::new();
        let mut value = current.value.as_object().cloned().unwrap_or_default();
        for (n, chunk) in put.chunks(table::MAX_BATCH).enumerate() {
            let (p, _) = table::put(&fields, &Value::Object(value.clone()), chunk, mode)
                .map_err(|e| if n == 0 { e } else { CallError::new(e.code, format!("{} (rows from {})", e.message, n * table::MAX_BATCH + 1)) })?;
            for (id, row) in &p {
                let kept: Map<String, Value> = row.as_object().into_iter().flatten().filter(|(_, v)| !v.is_null()).map(|(k, v)| (k.clone(), v.clone())).collect();
                value.insert(id.clone(), Value::Object(kept));
            }
            patch.extend(p);
        }
        for id in &remove {
            patch.insert(id.clone(), Value::Null);
        }
        if patch.is_empty() {
            return Ok(json!({ "rev": current.rev }));
        }
        // At the data version the table is stored at: the plugin's pages bring older rows up.
        let v = current.v.max(1);
        match state.storage.state_write(&plugin, None, &key, &decl, Write::PatchAt { rev: current.rev, patch: Value::Object(patch), default: Some(json!({})) }, v) {
            Err(e) if e.code == Code::Conflict && tries < table::RETRIES => tries += 1,
            r => break r?,
        }
    };
    crate::bridge::tell_host(&app, &plugin, &decls, &[(key.clone(), written.clone())]);
    Ok(json!({ "rev": written.rev }))
}

/// A debug build run by a test (tools/smoke) answers the file dialogs with this file instead of
/// asking, as GLYX_CONFIG_DIR stands in for the config folder (state.rs isolated_config_dir).
fn test_file() -> Option<std::path::PathBuf> {
    if !cfg!(debug_assertions) {
        return None;
    }
    std::env::var_os("GLYX_TEST_DIALOG_FILE").filter(|v| !v.is_empty()).map(std::path::PathBuf::from)
}

/// Save As… a CSV the page made (`csv`, UTF-8), named after the table. Where it went, or null
/// when the user cancelled.
#[tauri::command]
pub async fn table_csv_save(app: AppHandle, name: String, csv: String) -> CallResult<Option<String>> {
    use tauri_plugin_dialog::DialogExt as _;
    if csv.len() > 64 * 1024 * 1024 {
        return Err(CallError::bad_args("too large"));
    }
    let safe: String = name.chars().map(|c| if c.is_alphanumeric() || c == '-' || c == ' ' { c } else { '-' }).take(60).collect();
    let file = format!("{}.csv", safe.trim().trim_matches('-'));
    let path = match test_file() {
        Some(p) => Some(p),
        None => {
            let dialog = app.clone();
            let picked = tauri::async_runtime::spawn_blocking(move || dialog.dialog().file().set_title("Save as CSV").add_filter("CSV", &["csv"]).set_file_name(&file).blocking_save_file())
                .await
                .or_internal()?;
            picked.and_then(|p| p.into_path().ok())
        }
    };
    let Some(path) = path else { return Ok(None) };
    std::fs::write(&path, csv).map_err(|e| CallError::internal(format!("Cannot write {}: {e}", path.display())))?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// A CSV file the user picks, as text (at most 8 MB); null when cancelled.
#[tauri::command]
pub async fn table_csv_pick(app: AppHandle) -> CallResult<Option<String>> {
    use tauri_plugin_dialog::DialogExt as _;
    let path = match test_file() {
        Some(p) => Some(p),
        None => {
            let dialog = app.clone();
            let picked = tauri::async_runtime::spawn_blocking(move || dialog.dialog().file().set_title("Import rows from CSV").add_filter("CSV", &["csv", "txt"]).blocking_pick_file())
                .await
                .or_internal()?;
            picked.and_then(|p| p.into_path().ok())
        }
    };
    let Some(path) = path else { return Ok(None) };
    let len = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
    if len > 8 * 1024 * 1024 {
        return Err(CallError::new(Code::TooLarge, "That file is larger than 8 MB."));
    }
    let bytes = std::fs::read(&path).map_err(|e| CallError::internal(format!("Cannot read {}: {e}", path.display())))?;
    Ok(Some(String::from_utf8_lossy(&bytes).into_owned()))
}
