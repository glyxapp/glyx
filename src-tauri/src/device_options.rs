//! Options of each computer (docs/sync.md §6.4): a widget option whose value is right on one
//! computer only, as the drive of System or the city of Weather. The manifest marks it
//! `"device": true`, or the user turns on "Only on this computer" for it in the widget's drawer.
//! Its value is kept in `state\device-config.json`, by widget id, and laid over the file's
//! when the config loads; glyx.yml, which sync may share with the other computers, keeps its own.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde_json::{Map, Value};
use tauri::{AppHandle, State};

use crate::config::Config;
use crate::error::{CallError, CallResult};
use crate::plugins::Plugin;
use crate::state::AppState;

fn file(data_root: &Path) -> PathBuf {
    data_root.join("state").join("device-config.json")
}

/// Held from reading the file to writing it again: the drawer (device_options_set), a widget's
/// own `config.patch` and a duplicate (`copy`) may each change it at once, and one read before
/// the other wrote would put back what was there and lose the other's value.
static WRITE: Mutex<()> = Mutex::new(());

/// What this computer keeps of its own: `{ <widget id>: { <option>: value } }`. Empty when
/// there is none, or the file does not read.
pub fn load(data_root: &Path) -> Map<String, Value> {
    read(data_root).unwrap_or_default()
}

/// The file's widgets: empty when there is no file; Err when it is there and does not read now
/// (held by a scanner, damaged), so a write does not put the one widget it changes in place of
/// every other's values.
fn read(data_root: &Path) -> Result<Map<String, Value>, String> {
    let path = file(data_root);
    let Some(bytes) = crate::files::read_opt(&path).map_err(|e| format!("{} cannot be read now ({e})", path.display()))? else { return Ok(Map::new()) };
    match serde_json::from_slice::<Value>(&bytes) {
        Ok(Value::Object(doc)) => match doc.get("widgets") {
            None => Ok(Map::new()),
            Some(Value::Object(m)) => Ok(m.clone()),
            Some(_) => Err(format!("{} is damaged", path.display())),
        },
        _ => Err(format!("{} is damaged", path.display())),
    }
}

/// Lays this computer's own values over the options of the widgets they are kept for.
pub fn overlay(cfg: &mut Config, ids: &[Vec<String>], own: &Map<String, Value>) {
    if own.is_empty() {
        return;
    }
    for (page, ids) in cfg.pages.iter_mut().zip(ids) {
        for (w, id) in page.widgets.iter_mut().zip(ids) {
            let Some(values) = own.get(id).and_then(Value::as_object) else { continue };
            if !w.config.is_object() {
                w.config = Value::Object(Map::new());
            }
            if let Some(c) = w.config.as_object_mut() {
                c.extend(values.iter().map(|(k, v)| (k.clone(), v.clone())));
            }
        }
    }
}

/// Sets this computer's own values of widget `id`'s options: a `null` value lets go of one
/// (the file's stands again). Written whole, with a replace.
pub fn set(data_root: &Path, id: &str, values: &Map<String, Value>) -> Result<(), String> {
    let _held = WRITE.lock().unwrap_or_else(|e| e.into_inner());
    set_held(data_root, id, values)
}

/// `set`, `WRITE` held.
fn set_held(data_root: &Path, id: &str, values: &Map<String, Value>) -> Result<(), String> {
    let mut all = read(data_root)?;
    let mut mine = all.get(id).and_then(Value::as_object).cloned().unwrap_or_default();
    for (k, v) in values {
        if v.is_null() {
            mine.remove(k);
        } else {
            mine.insert(k.clone(), v.clone());
        }
    }
    if mine.is_empty() {
        all.remove(id);
    } else {
        all.insert(id.to_string(), Value::Object(mine));
    }
    let path = file(data_root);
    std::fs::create_dir_all(data_root.join("state")).map_err(|e| e.to_string())?;
    let doc = serde_json::json!({ "widgets": all });
    crate::files::write_replace(&path, serde_json::to_string_pretty(&doc).unwrap_or_default().as_bytes()).map_err(|e| e.to_string())
}

/// Widget `to`, a copy of `from`, gets the values `from` keeps on this computer.
pub fn copy(data_root: &Path, from: &str, to: &str) {
    let _held = WRITE.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(values) = load(data_root).get(from).and_then(Value::as_object).filter(|v| !v.is_empty()) {
        if let Err(e) = set_held(data_root, to, values) {
            log::warn!("device-config.json: the options {from} keeps on this computer were not copied to {to}: {e}");
        }
    }
}

/// Lets go of the values of widgets no longer in the config (`live`: the ids of those that are).
/// As Glyx starts: a widget removed a moment ago may still come back with Undo until then.
pub fn prune(data_root: &Path, live: &std::collections::HashSet<&str>) {
    let _held = WRITE.lock().unwrap_or_else(|e| e.into_inner());
    let Ok(all) = read(data_root) else { return };
    let gone: Vec<&String> = all.keys().filter(|id| !live.contains(id.as_str())).collect();
    if gone.is_empty() {
        return;
    }
    let none = Map::new();
    for id in gone {
        let values: Map<String, Value> = all[id].as_object().unwrap_or(&none).keys().map(|k| (k.clone(), Value::Null)).collect();
        let _ = set_held(data_root, id, &values);
    }
}

/// The options of `plugin` always kept per computer: those its manifest marks `"device": true`.
pub fn marked(plugin: &Plugin) -> Vec<String> {
    plugin.manifest.config.iter().filter(|(_, f)| f.get("device") == Some(&Value::Bool(true))).map(|(k, _)| k.clone()).collect()
}

/// Settings › the widget's drawer: sets this computer's own values of widget `widget_id`'s
/// options (`null` lets one go), and the dashboard runs with them.
#[tauri::command(async)]
pub fn device_options_set(app: AppHandle, state: State<'_, AppState>, widget_id: String, values: Map<String, Value>) -> CallResult<()> {
    set(&state.paths.data_root, &widget_id, &values).map_err(|e| CallError::internal(format!("device-config.json was not written: {e}")))?;
    crate::config::reload(&app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_computers_own_values_lie_over_the_files_and_a_null_lets_one_go() {
        let dir = std::env::temp_dir().join(format!("glyx-device-options-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let mut cfg = crate::config::parse("pages: [{ name: A, widgets: [{ plugin: glyx.weather, id: w1, config: { city: Hanoi, units: metric } }, { plugin: glyx.clock }] }]").unwrap();
        let ids = crate::state::assign_ids(&cfg);
        assert!(load(&dir).is_empty());
        set(&dir, "w1", json!({ "city": "Da Nang" }).as_object().unwrap()).unwrap();
        set(&dir, &ids[0][1], json!({ "seconds": true }).as_object().unwrap()).unwrap();
        overlay(&mut cfg, &ids, &load(&dir));
        assert_eq!(cfg.pages[0].widgets[0].config, json!({ "city": "Da Nang", "units": "metric" }));
        assert_eq!(cfg.pages[0].widgets[1].config, json!({ "seconds": true }));
        set(&dir, "w1", json!({ "city": null }).as_object().unwrap()).unwrap();
        assert_eq!(load(&dir).keys().collect::<Vec<_>>(), vec![&ids[0][1]]);
        // A copy of a widget gets them; one no longer in the config lets them go.
        copy(&dir, &ids[0][1], "w9");
        assert_eq!(load(&dir)["w9"], json!({ "seconds": true }));
        prune(&dir, &std::collections::HashSet::from(["w9"]));
        assert_eq!(load(&dir).keys().collect::<Vec<_>>(), vec!["w9"]);
        // The file damaged (cut short by a crash): no write takes it for none and puts one
        // widget's values in place of all of them, nor does a prune.
        std::fs::write(file(&dir), r#"{ "widgets": { "w9": { "seconds": tr"#).unwrap();
        assert!(set(&dir, "w2", json!({ "city": "Hue" }).as_object().unwrap()).is_err());
        prune(&dir, &std::collections::HashSet::new());
        assert_eq!(std::fs::read_to_string(file(&dir)).unwrap(), r#"{ "widgets": { "w9": { "seconds": tr"#);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn values_set_at_once_from_many_places_are_all_kept() {
        let dir = std::env::temp_dir().join(format!("glyx-device-options-race-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::thread::scope(|s| {
            for i in 0..16 {
                let dir = &dir;
                s.spawn(move || set(dir, &format!("w{i}"), json!({ "city": format!("c{i}") }).as_object().unwrap()).unwrap());
            }
        });
        assert_eq!(load(&dir).len(), 16);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
