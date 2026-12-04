//! The dashboard in parts (docs/sync.md §6.4): what of glyx.yml the computers that share their
//! dashboard send, and how what comes is put in the file here. Each shared page is a part of
//! its own (`page:<key>`), so two computers editing two pages do not meet; the order of the
//! shared pages is one (`order`), and the settings every computer has alike another (`rest`:
//! the theme, the moments, the companion, the services, the mini apps' options). The window,
//! the tray and pills and the pet are each computer's own, and so is a page written with
//! `sync: false`, with what its widgets keep.
//!
//! Only data here: the file is read and written by the app (settings/backups.rs), and the
//! engine sends and takes the parts (engine/board.rs).

use std::collections::{BTreeMap, HashSet};

use serde_json::{Map, Value};

/// The top-level settings of glyx.yml each computer keeps its own of.
pub const OWN_KEYS: [&str; 4] = ["pages", "window", "label", "pet"];

/// What of a dashboard is shared, and what stays on this computer.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Parts {
    /// By part: `rest`, `order`, `page:<key>`.
    pub shared: BTreeMap<String, Value>,
    /// The keys of this computer's own pages (`sync: false`).
    pub own_pages: Vec<String>,
    /// The ids of the widgets on them: what they keep stays here too.
    pub own_widgets: HashSet<String>,
}

/// Why the parts that came were not put in the file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refused {
    /// glyx.yml has comments the write would drop, and the user has not said it may.
    Comments,
    Failed(String),
}

/// A page's key: its `id` when it has one, else its name (`n:<name>`), so the pages two
/// computers started with the same name meet as one.
pub fn page_key(page: &Value) -> Option<String> {
    if let Some(id) = page.get("id").and_then(Value::as_str).filter(|s| !s.trim().is_empty()) {
        return Some(id.to_string());
    }
    page.get("name").and_then(Value::as_str).map(|n| format!("n:{n}"))
}

/// A page kept on this computer only.
fn own(page: &Value) -> bool {
    page.get("sync") == Some(&Value::Bool(false))
}

/// The parts of the config `value` (as the file has it, on the free grid).
pub fn parts_of(value: &Value) -> Parts {
    let mut out = Parts::default();
    let rest: Map<String, Value> = value.as_object().into_iter().flatten().filter(|(k, _)| !OWN_KEYS.contains(&k.as_str())).map(|(k, v)| (k.clone(), v.clone())).collect();
    out.shared.insert("rest".into(), Value::Object(rest));
    let mut order = Vec::new();
    for page in value.get("pages").and_then(Value::as_array).into_iter().flatten() {
        let Some(key) = page_key(page) else { continue };
        if own(page) {
            out.own_widgets.extend(page.get("widgets").and_then(Value::as_array).into_iter().flatten().filter_map(|w| w.get("id").and_then(Value::as_str)).map(str::to_string));
            out.own_pages.push(key);
            continue;
        }
        // Twice the same key (two pages of one name and no id): the first is the one shared.
        if order.contains(&key) {
            continue;
        }
        out.shared.insert(format!("page:{key}"), page.clone());
        order.push(key);
    }
    out.shared.insert("order".into(), Value::from(order));
    out
}

/// Puts parts another computer sent in `value`: `puts` by part, `gone` the keys of pages it
/// deleted. This computer's own pages and settings are left as they are; a page of theirs
/// with the key of one of its own pages too.
pub fn apply_to(value: &mut Value, puts: &BTreeMap<String, Value>, gone: &[String]) {
    if !value.is_object() {
        *value = Value::Object(Map::new());
    }
    let root = value.as_object_mut().unwrap();
    if let Some(rest) = puts.get("rest").and_then(Value::as_object) {
        root.retain(|k, _| OWN_KEYS.contains(&k.as_str()) || rest.contains_key(k));
        for (k, v) in rest.iter().filter(|(k, _)| !OWN_KEYS.contains(&k.as_str())) {
            root.insert(k.clone(), v.clone());
        }
    }
    if !root.get("pages").is_some_and(Value::is_array) {
        root.insert("pages".into(), Value::Array(Vec::new()));
    }
    let pages = root.get_mut("pages").and_then(Value::as_array_mut).unwrap();
    for (part, page) in puts {
        let Some(key) = part.strip_prefix("page:") else { continue };
        match pages.iter().position(|p| page_key(p).as_deref() == Some(key)) {
            Some(i) if own(&pages[i]) => {}
            Some(i) => pages[i] = page.clone(),
            None => pages.push(page.clone()),
        }
    }
    pages.retain(|p| own(p) || page_key(p).is_none_or(|k| !gone.contains(&k)));
    // The shared pages in the order that came, in the places shared pages have here: this
    // computer's own pages stay where they are.
    if let Some(order) = puts.get("order").and_then(Value::as_array) {
        let rank = |p: &Value| page_key(p).and_then(|k| order.iter().position(|o| o.as_str() == Some(k.as_str()))).unwrap_or(usize::MAX);
        let slots: Vec<usize> = (0..pages.len()).filter(|i| !own(&pages[*i])).collect();
        let mut shared: Vec<Value> = slots.iter().map(|i| pages[*i].clone()).collect();
        shared.sort_by_key(rank);
        for (i, p) in slots.into_iter().zip(shared) {
            pages[i] = p;
        }
    }
}

/// A part's fingerprint: what two computers agree on is a part with the same.
pub fn hash(value: &Value) -> u64 {
    let digest = super::crypto::sha256(value.to_string().as_bytes());
    u64::from_be_bytes(digest[..8].try_into().unwrap())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_dashboard_comes_apart_by_page_and_goes_together_again_leaving_each_computers_own() {
        let a = json!({ "theme": { "preset": "dark" }, "window": { "mode": "top" }, "pages": [
            { "name": "Home", "widgets": [{ "plugin": "glyx.clock" }] },
            { "id": "p-work", "name": "Work", "widgets": [] },
            { "name": "Mine", "sync": false, "widgets": [{ "plugin": "glyx.notes", "id": "n1" }] },
        ] });
        let p = parts_of(&a);
        assert_eq!(p.shared.keys().collect::<Vec<_>>(), ["order", "page:n:Home", "page:p-work", "rest"]);
        assert_eq!((p.shared["order"].clone(), p.shared["rest"].clone()), (json!(["n:Home", "p-work"]), json!({ "theme": { "preset": "dark" } })));
        assert_eq!((p.own_pages, p.own_widgets), (vec!["n:Mine".to_string()], HashSet::from(["n1".to_string()])));
        // Another computer's: its own page first, Home and Work the other way round, a new page,
        // a light theme. Its window stays its own.
        let mut b = json!({ "window": { "mode": "normal" }, "pages": [
            { "name": "Laptop", "sync": false },
            { "name": "Home", "widgets": [] },
            { "id": "p-work", "name": "Work", "widgets": [] },
        ] });
        let mut puts = p.shared.clone();
        puts.insert("rest".into(), json!({ "theme": { "preset": "light" } }));
        puts.insert("page:p-new".into(), json!({ "id": "p-new", "name": "New" }));
        puts.insert("order".into(), json!(["p-work", "p-new", "n:Home"]));
        apply_to(&mut b, &puts, &[]);
        let names: Vec<&str> = b["pages"].as_array().unwrap().iter().map(|p| p["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["Laptop", "Work", "New", "Home"]);
        assert_eq!((b["window"].clone(), b["theme"].clone(), b["pages"][3]["widgets"][0]["plugin"].clone()), (json!({ "mode": "normal" }), json!({ "preset": "light" }), json!("glyx.clock")));
        // A page deleted there goes here; this computer's own of that name stays.
        apply_to(&mut b, &BTreeMap::new(), &["p-new".to_string(), "n:Laptop".to_string()]);
        assert_eq!(b["pages"].as_array().unwrap().len(), 3);
        assert_eq!(hash(&json!({ "a": 1 })), hash(&json!({ "a": 1 })));
    }
}
