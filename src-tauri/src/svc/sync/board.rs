//! The dashboard in parts (docs/sync.md §6.4): what of glyx.yml the computers that share their
//! dashboard send, and how what comes is put in the file here. Each shared page is a part of
//! its own (`page:<key>`), so two computers editing two pages do not meet; the order of the
//! shared pages is one (`order`), and the settings every computer has alike another (`rest`:
//! the theme, the profiles, the pet, the services, the mini apps' options). The window,
//! the tray and pills and the moments are each computer's own (docs/profiles.md §6.2), and so
//! is a page written with `sync: false`, with what its widgets keep.
//!
//! Only data here: the file is read and written by the app (settings/backups.rs), and the
//! engine sends and takes the parts (engine/board.rs).

use std::collections::{BTreeMap, HashSet};

use serde_json::{Map, Value};

/// The top-level settings of glyx.yml each computer keeps its own of. The moments: when what
/// shows depends on where the computer is (docs/profiles.md §6.2); an older Glyx still sends
/// its own, which are passed over.
pub const OWN_KEYS: [&str; 4] = ["pages", "window", "label", "moments"];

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
    one_widget_per_id(pages);
}

/// The keys a widget placed again (`use`, docs/profiles.md §6.3) keeps of its own: its place.
const PLACE_KEYS: [&str; 6] = ["x", "y", "cols", "rows", "fixed", "hidden"];

/// One widget id on two pages (two computers' dashboards met side by side, each with its To-do
/// as `todo-1`): one id is one widget, with one widget's data, so it stays on one of those pages
/// and the others show it again (`use`), each at its place. Which one is the same on every
/// computer, so they agree: a shared page before one of this computer's own, then by page key.
/// One of another plugin under that id gets an id of its own (`<id>-<n>`).
fn one_widget_per_id(pages: &mut [Value]) {
    // (id, page, widget, plugin) of each widget of its own with an id.
    let mut seen: Vec<(String, usize, usize, String)> = Vec::new();
    for (pi, page) in pages.iter().enumerate() {
        for (wi, w) in page.get("widgets").and_then(Value::as_array).into_iter().flatten().enumerate() {
            if let (Some(id), None) = (w.get("id").and_then(Value::as_str), w.get("use")) {
                seen.push((id.to_string(), pi, wi, w.get("plugin").and_then(Value::as_str).unwrap_or("").to_string()));
            }
        }
    }
    let mut taken: HashSet<String> = seen.iter().map(|s| s.0.clone()).collect();
    let rank = |pages: &[Value], pi: usize| (own(&pages[pi]), page_key(&pages[pi]).unwrap_or_default());
    let ids: Vec<String> = seen.iter().map(|s| s.0.clone()).collect();
    for id in ids.iter().filter(|id| ids.iter().filter(|x| x == id).count() > 1).collect::<HashSet<_>>() {
        let mut all: Vec<&(String, usize, usize, String)> = seen.iter().filter(|s| &s.0 == id).collect();
        all.sort_by_key(|s| rank(pages, s.1));
        let keeper = all[0].clone();
        for (_, pi, wi, plugin) in all.into_iter().skip(1) {
            let Some(w) = pages[*pi].get_mut("widgets").and_then(Value::as_array_mut).and_then(|l| l.get_mut(*wi)).and_then(Value::as_object_mut) else { continue };
            if *plugin == keeper.3 {
                let place: Map<String, Value> = PLACE_KEYS.iter().filter_map(|k| w.get(*k).map(|v| (k.to_string(), v.clone()))).collect();
                *w = place;
                w.insert("use".into(), Value::from(id.clone()));
            } else {
                let n = (2..).find(|n| !taken.contains(&format!("{id}-{n}"))).unwrap_or(2);
                let new = format!("{id}-{n}");
                taken.insert(new.clone());
                w.insert("id".into(), Value::from(new));
            }
        }
    }
}

/// Before this computer first meets the others' dashboard (docs/profiles.md §6.5): its pages
/// become a profile of its own, written as made by `device` (its Windows name) and named `name`
/// (its name in the group), when the file has no profile yet; a page in none, or in one not
/// there, goes in the first; and each page gets an id, so a page of the other computer with the
/// same name (both have *Home*) is another page, not this one. `new_id(prefix)` makes an id.
/// Returns whether it changed anything.
pub fn claim(value: &mut Value, device: &str, name: &str, new_id: &mut dyn FnMut(&str) -> String) -> bool {
    let Some(root) = value.as_object_mut() else { return false };
    let mut changed = false;
    let has = root.get("profiles").and_then(Value::as_array).is_some_and(|p| !p.is_empty());
    if !has {
        let id = new_id("p-");
        root.insert("profiles".into(), serde_json::json!([{ "id": id, "name": name, "device": device }]));
        changed = true;
    }
    let ids: Vec<String> = root["profiles"].as_array().into_iter().flatten().filter_map(|p| p.get("id").and_then(Value::as_str)).map(str::to_string).collect();
    let first = ids.first().cloned().unwrap_or_default();
    for page in root.get_mut("pages").and_then(Value::as_array_mut).into_iter().flatten().filter_map(Value::as_object_mut) {
        if !page.get("profile").and_then(Value::as_str).is_some_and(|p| ids.iter().any(|i| i == p)) {
            page.insert("profile".into(), Value::from(first.clone()));
            changed = true;
        }
        if !page.get("id").and_then(Value::as_str).is_some_and(|s| !s.trim().is_empty()) {
            page.insert("id".into(), Value::from(new_id("pg-")));
            changed = true;
        }
    }
    changed
}

/// The shared settings another computer sent, met the first time (docs/profiles.md §6.5): theirs,
/// with this computer's profiles after theirs, so neither computer's pages lose their profile.
/// After that, a part that comes replaces this computer's as any does.
pub fn first_rest(here: &Value, theirs: &Value) -> Value {
    let mut out = theirs.clone();
    let mine = here.get("profiles").and_then(Value::as_array).cloned().unwrap_or_default();
    let Some(root) = out.as_object_mut() else { return out };
    let mut list = root.get("profiles").and_then(Value::as_array).cloned().unwrap_or_default();
    for p in mine {
        if !list.iter().any(|q| q.get("id") == p.get("id")) {
            list.push(p);
        }
    }
    if !list.is_empty() {
        root.insert("profiles".into(), Value::Array(list));
    }
    out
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

    #[test]
    fn profiles_go_with_the_shared_settings_and_moments_stay_on_each_computer() {
        let a = json!({ "profiles": [{ "id": "p-o", "name": "Office", "device": "OFFICE" }], "moments": [{ "name": "Work", "at": "09:00", "profile": "p-o" }],
            "pages": [{ "name": "Work", "profile": "p-o", "widgets": [] }] });
        let p = parts_of(&a);
        assert_eq!(p.shared["rest"], json!({ "profiles": [{ "id": "p-o", "name": "Office", "device": "OFFICE" }] }));
        assert_eq!(p.shared["page:n:Work"]["profile"], json!("p-o"));
        // Home keeps its own moments, and those of an older Glyx that still sends them are passed over.
        let mut b = json!({ "moments": [{ "name": "Night", "at": "21:00" }], "pages": [] });
        let mut puts = p.shared.clone();
        puts.insert("rest".into(), json!({ "profiles": a["profiles"].clone(), "moments": [{ "name": "Old", "at": "07:00" }] }));
        apply_to(&mut b, &puts, &[]);
        assert_eq!((b["moments"].clone(), b["profiles"][0]["id"].clone()), (json!([{ "name": "Night", "at": "21:00" }]), json!("p-o")));
    }

    #[test]
    fn two_dashboards_met_the_first_time_sit_side_by_side() {
        let mut n = 0;
        let mut new_id = |prefix: &str| {
            n += 1;
            format!("{prefix}{n}")
        };
        // Home's pages become a profile of its own, each page with an id.
        let mut home = json!({ "pages": [{ "name": "Home", "widgets": [] }, { "name": "Media", "id": "m", "profile": "gone" }] });
        assert!(claim(&mut home, "HOME-PC", "Home", &mut new_id));
        assert_eq!(home["profiles"], json!([{ "id": "p-1", "name": "Home", "device": "HOME-PC" }]));
        assert_eq!((home["pages"][0].clone(), home["pages"][1]["profile"].clone()), (json!({ "name": "Home", "widgets": [], "profile": "p-1", "id": "pg-2" }), json!("p-1")));
        // Done once: nothing more to change.
        assert!(!claim(&mut home, "HOME-PC", "Home", &mut new_id));
        // With profiles already, a page in none goes in the first, and no profile is added.
        let mut office = json!({ "profiles": [{ "id": "p-o", "name": "Office" }], "pages": [{ "name": "Home", "widgets": [] }] });
        assert!(claim(&mut office, "OFFICE-PC", "Office", &mut new_id));
        assert_eq!((office["profiles"].as_array().unwrap().len(), office["pages"][0]["profile"].clone()), (1, json!("p-o")));
        // Office's Home and Home's Home are two pages now, and both profiles stay.
        let (h, o) = (parts_of(&home), parts_of(&office));
        assert!(h.shared.keys().all(|k| !o.shared.contains_key(k) || !k.starts_with("page:")));
        let rest = first_rest(&h.shared["rest"], &o.shared["rest"]);
        assert_eq!(rest["profiles"].as_array().unwrap().iter().map(|p| p["id"].as_str().unwrap()).collect::<Vec<_>>(), ["p-o", "p-1"]);
    }

    #[test]
    fn one_widget_id_on_two_computers_pages_is_one_widget_shown_again() {
        // Both have their To-do as todo-1, and a widget c of two plugins.
        let mut home = json!({ "pages": [{ "id": "pg-h", "name": "Home", "widgets": [{ "plugin": "glyx.todo", "id": "todo-1", "x": 0, "cols": 6, "config": { "a": 1 } }, { "plugin": "glyx.clock", "id": "c" }] }] });
        let office = json!({ "id": "pg-o", "name": "Home", "widgets": [{ "plugin": "glyx.todo", "id": "todo-1", "x": 12, "rows": 8, "config": { "b": 2 } }, { "plugin": "glyx.notes", "id": "c" }] });
        apply_to(&mut home, &BTreeMap::from([("page:pg-o".to_string(), office.clone())]), &[]);
        // pg-h comes first by key: it keeps the widget; Office's page shows it again at its place.
        assert_eq!(home["pages"][1]["widgets"], json!([{ "use": "todo-1", "x": 12, "rows": 8 }, { "plugin": "glyx.notes", "id": "c-2" }]));
        assert_eq!(home["pages"][0]["widgets"][0]["config"], json!({ "a": 1 }));
        // The office, getting Home's page, comes to the same.
        let mut there = json!({ "pages": [office] });
        apply_to(&mut there, &BTreeMap::from([("page:pg-h".to_string(), parts_of(&home).shared["page:pg-h"].clone())]), &[]);
        let page = |v: &Value, key: &str| v["pages"].as_array().unwrap().iter().find(|p| p["id"] == key).unwrap()["widgets"].clone();
        assert_eq!((page(&there, "pg-h"), page(&there, "pg-o")), (page(&home, "pg-h"), page(&home, "pg-o")));
    }
}
