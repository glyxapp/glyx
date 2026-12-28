//! What an import changes, in words for its dialog (`summarize`), and how its widgets, pet
//! and services are kept from taking over what is saved for yours (`rekey`, `fixed_secrets`,
//! `keep_share`).

use std::collections::HashSet;

use super::collect_local_urls;

use serde_json::{json, Value};

use crate::config::{self, Config, WidgetCfg};
use crate::plugins::Plugin;

/// "Page Work", but a page named "Page 4" is "Page 4", not "Page Page 4".
pub(super) fn page_label(name: &str) -> String {
    if name.get(..5).is_some_and(|s| s.eq_ignore_ascii_case("page ")) {
        name.to_string()
    } else {
        format!("Page {name}")
    }
}

/// Human-readable diff plus warnings. Never applied automatically.
pub(super) fn summarize<'a>(old: &Config, new: &Config, plugin: impl Fn(&str) -> Option<&'a Plugin>) -> Value {
    let mut changes = Vec::new();
    let mut change = |op: &str, text: String, detail: String| changes.push(json!({ "op": op, "text": text, "detail": detail }));

    if old.theme.skin != new.theme.skin {
        change("mod", "Skin".into(), format!("{} → {}", old.theme.skin, new.theme.skin));
    }
    if old.theme.motion != new.theme.motion {
        change("mod", "Motion".into(), format!("{} → {}", old.theme.motion, new.theme.motion));
    }
    if old.theme.preset != new.theme.preset {
        change("mod", "Theme".into(), format!("{} → {}", old.theme.preset, new.theme.preset));
    }
    if old.theme.accent != new.theme.accent {
        let show = |a: &Option<String>| a.clone().unwrap_or_else(|| "default".into());
        change("mod", "Accent color".into(), format!("{} → {}", show(&old.theme.accent), show(&new.theme.accent)));
    }
    if old.window.mode != new.window.mode {
        change("mod", "Window mode".into(), format!("{} → {}", old.window.mode, new.window.mode));
    }
    // The moments of the day (docs/moments.md), as the new file has them.
    if old.moments != new.moments {
        let list = |c: &Config| c.moments.iter().map(|m| format!("{} {}", m.name, m.at)).collect::<Vec<_>>().join(" · ");
        let (op, detail) = match (old.moments.is_empty(), new.moments.is_empty()) {
            (_, true) => ("del", list(old)),
            (true, false) => ("add", list(new)),
            _ => ("mod", list(new)),
        };
        change(op, "Moments".into(), detail);
    }

    let names = |c: &Config| c.pages.iter().map(|p| p.name.clone()).collect::<Vec<_>>();
    let (old_pages, new_pages) = (names(old), names(new));
    for p in new_pages.iter().filter(|p| !old_pages.contains(p)) {
        let n = new.pages.iter().find(|x| &x.name == p).map_or(0, |x| x.widgets.len());
        change("add", page_label(p), format!("{n} widget{}", if n == 1 { "" } else { "s" }));
    }
    for p in old_pages.iter().filter(|p| !new_pages.contains(p)) {
        change("del", page_label(p), "and its widgets".into());
    }
    // A page in both whose skin is not the same.
    for np in &new.pages {
        let Some(op) = old.pages.iter().find(|o| o.name == np.name) else { continue };
        if op.theme.skin != np.theme.skin {
            let show = |s: &Option<String>| s.clone().unwrap_or_else(|| "the app's".into());
            change("mod", page_label(&np.name), format!("skin {} → {}", show(&op.theme.skin), show(&np.theme.skin)));
        }
    }

    // Widgets are matched by page, plugin and title, in order.
    let label = |w: &WidgetCfg| w.title.clone().or_else(|| plugin(&w.plugin).map(|p| p.manifest.name.to_string())).unwrap_or_else(|| w.plugin.clone());
    let mut old_widgets: Vec<Option<(&str, &WidgetCfg)>> = widgets(old).into_iter().map(Some).collect();
    for (page, w) in widgets(new) {
        let found = old_widgets
            .iter_mut()
            .find(|o| o.as_ref().is_some_and(|(p, ow)| *p == page && ow.plugin == w.plugin && ow.title == w.title));
        match found.and_then(Option::take) {
            Some((_, ow)) if serde_json::to_value(ow).ok() != serde_json::to_value(w).ok() => {
                change("mod", format!("Widget {}", label(w)), format!("settings changed · page {page}"));
            }
            Some(_) => {}
            None if old_pages.iter().any(|p| p == page) => change("add", format!("Widget {}", label(w)), format!("page {page}")),
            None => {}
        }
    }
    for (page, ow) in old_widgets.into_iter().flatten() {
        if new_pages.iter().any(|p| p == page) {
            change("del", format!("Widget {}", label(ow)), format!("page {page}"));
        }
    }

    let mut warnings = Vec::new();
    let mut missing = HashSet::new();
    for (_, w) in widgets(new) {
        if plugin(&w.plugin).is_none() && missing.insert(w.plugin.clone()) {
            warnings.push(format!("The widget \"{}\" is not installed; it will show an error until it is.", w.plugin));
        }
    }
    let mut local = Vec::new();
    for (_, w) in widgets(new) {
        collect_local_urls(&w.config, &mut local);
    }
    warnings.extend(local.iter().take(5).map(|u| format!("Reaches your local network: {u}")));

    changes.extend(extras(old, new, &plugin));
    let unchanged = changes.is_empty();
    json!({ "kind": "template", "changes": changes, "warnings": warnings, "unchanged": unchanged })
}

pub(super) fn widgets(cfg: &Config) -> Vec<(&str, &WidgetCfg)> {
    // One placed again (`use`) is the other widget's: nothing of its own to tell.
    cfg.pages.iter().flat_map(|p| p.widgets.iter().filter(|w| w.uses.is_none()).map(move |w| (p.name.as_str(), w))).collect()
}

/// Saved secrets belong to a widget `id` (svc::secret). An imported widget that reuses the id of
/// one of yours holding secrets, with other options (say, another `url`), would send your token
/// there, so it gets a new id; one with the same plugin and options keeps it, so importing your
/// own exported config keeps your sign-ins. A widget added on its own gets a new id whenever its
/// id is taken. `label` sources of a template follow the new ids. Returns a warning per rename.
/// A bundle's data of those widgets follows them by place, not by these renames (import_apply).
pub(super) fn rekey<'a>(value: &mut Value, current: &Config, plugin: &impl Fn(&str) -> Option<&'a Plugin>, template: bool) -> Vec<String> {
    let holds_secrets = |p: &str| plugin(p).is_some_and(|p| crate::svc::secret::any(&p.manifest.config));
    let mine = widgets(current);
    let mut objects: Vec<&mut serde_json::Map<String, Value>> = Vec::new();
    if template {
        for p in value.get_mut("pages").and_then(Value::as_array_mut).into_iter().flatten() {
            objects.extend(p.get_mut("widgets").and_then(Value::as_array_mut).into_iter().flatten().filter_map(Value::as_object_mut));
        }
    } else {
        objects.extend(value.as_object_mut());
    }
    let id_of = |o: &serde_json::Map<String, Value>| o.get("id").and_then(Value::as_str).map(str::to_string);
    let mut taken: HashSet<String> = mine.iter().filter_map(|(_, w)| w.id.clone()).chain(objects.iter().filter_map(|o| id_of(o))).collect();
    let options = |v: Option<Value>| v.filter(|v| !v.is_null()).unwrap_or_else(|| json!({}));
    let mut renamed = Vec::new();
    let mut warnings = Vec::new();
    for o in objects {
        let Some(id) = id_of(o) else { continue };
        let Some((_, old)) = mine.iter().find(|(_, w)| w.id.as_deref() == Some(id.as_str())) else { continue };
        let p = o.get("plugin").and_then(Value::as_str).unwrap_or_default().to_string();
        let same = old.plugin == p && options(serde_json::to_value(&old.config).ok()) == options(o.get("config").cloned());
        if template && (old.plugin != p || same || !holds_secrets(&p)) {
            continue;
        }
        let mut n = 2;
        while taken.contains(&format!("{id}-{n}")) {
            n += 1;
        }
        let new = format!("{id}-{n}");
        taken.insert(new.clone());
        o.insert("id".into(), json!(new));
        if holds_secrets(&p) {
            warnings.push(format!("Widget \"{id}\" is imported as \"{new}\", so it does not use the sign-in or keys saved for your widget \"{id}\"."));
        }
        renamed.push((id, new));
    }
    if template {
        follow_label(value, &renamed);
        follow_uses(value, &renamed);
    }
    warnings
}

/// Widgets placed again (`use`, docs/profiles.md §6.3) follow the widgets they show to their
/// new ids, (old, new).
pub(super) fn follow_uses(value: &mut Value, renamed: &[(String, String)]) {
    let pages = value.get_mut("pages").and_then(Value::as_array_mut).into_iter().flatten();
    for w in pages.filter_map(|p| p.get_mut("widgets").and_then(Value::as_array_mut)).flatten().filter_map(Value::as_object_mut) {
        let Some(u) = w.get("use").and_then(Value::as_str) else { continue };
        if let Some((_, new)) = renamed.iter().find(|(old, _)| old == u) {
            w.insert("use".into(), json!(new));
        }
    }
}

/// The tray and pill sources of a template follow its widgets' new ids, (old, new).
pub(super) fn follow_label(value: &mut Value, renamed: &[(String, String)]) {
    let follow = |s: &mut Value| {
        let Some(src) = s.as_str() else { return };
        let (name, channel) = config::split_source(src);
        if let Some((_, new)) = renamed.iter().find(|(old, _)| old == name) {
            *s = json!(if channel.is_empty() { new.clone() } else { format!("{new}#{channel}") });
        }
    };
    if let Some(label) = value.get_mut("label") {
        label.get_mut("tray").map(follow);
        for pill in label.get_mut("pills").and_then(Value::as_array_mut).into_iter().flatten() {
            if pill.is_string() {
                follow(pill);
            } else {
                pill.get_mut("source").map(follow);
                pill.get_mut("from").and_then(Value::as_array_mut).into_iter().flatten().for_each(follow);
            }
        }
    }
}

/// What a replaced config changes beside the pages and widgets: the pet (and what it may
/// read), the services, the mini apps' own options, the tray and pills, and the window's other
/// settings. `summarize` lists them so the user sees each before a bundle's glyx.yml replaces theirs.
fn extras<'a>(old: &Config, new: &Config, plugin: &impl Fn(&str) -> Option<&'a Plugin>) -> Vec<Value> {
    let mut out = Vec::new();
    let mut change = |op: &str, text: String, detail: String| out.push(json!({ "op": op, "text": text, "detail": detail }));
    let name = |id: &str| plugin(id).map_or_else(|| id.to_string(), |p| p.manifest.name.to_string());
    let reads = |n: usize| format!("may read what {n} widget{} share{}", if n == 1 { "" } else { "s" }, if n == 1 { "s" } else { "" });
    for (what, old, new) in [("Pet", &old.pet, &new.pet), ("Assistant", &old.assistant, &new.assistant)] {
        match (old, new) {
            (None, Some(c)) => {
                let mut detail = vec![if c.hidden { "turned off".to_string() } else { String::new() }];
                detail.extend((!c.share.is_empty()).then(|| reads(c.share.len())));
                detail.retain(|d| !d.is_empty());
                change("add", format!("{what} {}", name(&c.plugin)), detail.join(" · "));
            }
            (Some(c), None) => change("del", format!("{what} {}", name(&c.plugin)), String::new()),
            (Some(o), Some(n)) if o.plugin != n.plugin => change("mod", what.into(), format!("{} → {}", name(&o.plugin), name(&n.plugin))),
            (Some(o), Some(n)) => {
                let mut changed = Vec::new();
                if o.config != n.config {
                    changed.push("settings changed".to_string());
                }
                if o.hidden != n.hidden {
                    changed.push(if n.hidden { "turned off" } else { "turned on" }.to_string());
                }
                if o.share != n.share {
                    changed.push(reads(n.share.len()));
                }
                if !changed.is_empty() {
                    change("mod", format!("{what} {}", name(&n.plugin)), changed.join(" · "));
                }
            }
            (None, None) => {}
        }
    }
    for s in &new.services {
        match old.services.iter().find(|o| o.plugin == s.plugin) {
            None => change("add", format!("Service {}", name(&s.plugin)), if s.hidden { "turned off".into() } else { String::new() }),
            Some(o) if o != s => change("mod", format!("Service {}", name(&s.plugin)), if o.config != s.config { "settings changed".into() } else if s.hidden { "turned off".into() } else { "turned on".into() }),
            Some(_) => {}
        }
    }
    for o in old.services.iter().filter(|o| !new.services.iter().any(|s| s.plugin == o.plugin)) {
        change("del", format!("Service {}", name(&o.plugin)), String::new());
    }
    for (p, cfg) in &new.apps {
        match old.apps.get(p) {
            None => change("add", format!("Mini app {}", name(p)), "its own settings".into()),
            Some(o) if o != cfg => change("mod", format!("Mini app {}", name(p)), "settings changed".into()),
            Some(_) => {}
        }
    }
    for p in old.apps.keys().filter(|p| !new.apps.contains_key(*p)) {
        change("del", format!("Mini app {}", name(p)), "its own settings".into());
    }
    if old.label.tray != new.label.tray {
        let show = |t: &Option<String>| t.clone().unwrap_or_else(|| "none".into());
        change("mod", "Tray icon".into(), format!("{} → {}", show(&old.label.tray), show(&new.label.tray)));
    }
    if old.label.pills != new.label.pills {
        let list = |c: &Config| c.label.pills.iter().map(|p| match p {
            config::PillCfg::Source(s) => s.clone(),
            config::PillCfg::Full { source, .. } => source.clone(),
        }).collect::<Vec<_>>().join(", ");
        let (before, after) = (list(old), list(new));
        let op = if before.is_empty() { "add" } else if after.is_empty() { "del" } else { "mod" };
        change(op, "Pills".into(), if after.is_empty() { before } else { after });
    } else if old.label.overlay != new.label.overlay {
        change("mod", "Pills".into(), "how they show".into());
    }
    // The window's mode is said above (summarize); its opacity and backdrop here.
    let rest = |c: &Config| serde_json::to_value(&c.window).ok().map(|mut v| {
        v.as_object_mut().map(|m| m.remove("mode"));
        v
    });
    if rest(old) != rest(new) {
        change("mod", "Window".into(), format!("opacity {} → {} · backdrop {} → {}", old.window.opacity, new.window.opacity, old.window.backdrop, new.window.backdrop));
    }
    out
}

/// A replaced config's pet and services keep the fixed ids their secrets are saved under
/// (`@pet`, `@svc:<plugin>`), so `rekey` cannot give them new ones. One the import brings
/// for a plugin that holds secrets, set up so they could go elsewhere (another plugin, or another
/// value of an option that says where it connects: see `same_reach`), must not use what you
/// saved: these are (plugin, id, fields, who), the secrets to delete before the new config runs,
/// with who to name in the warning. Other options (a name, a colour) keep them: restoring your
/// own bundle a little changed does not cost you your keys.
pub(super) fn fixed_secrets<'a>(old: &Config, new: &Config, plugin: &impl Fn(&str) -> Option<&'a Plugin>) -> Vec<(String, String, Vec<String>, String)> {
    let mut out = Vec::new();
    let mut check = |p: &str, id: String, mine: Option<&Value>, theirs: &Value, who: String| {
        let Some(m) = plugin(p).map(|p| &p.manifest) else { return };
        if mine.is_some_and(|o| same_reach(m, o, theirs)) {
            return;
        }
        let (schema, saved) = (&m.config, mine);
        let mut fields: Vec<String> = crate::svc::secret::fields(schema).cloned().collect();
        fields.extend(saved.map(|c| crate::svc::secret::row_keys(schema, c)).unwrap_or_default());
        if !fields.is_empty() {
            out.push((p.to_string(), id, fields, who));
        }
    };
    if let Some(n) = &new.pet {
        let mine = old.pet.as_ref().filter(|o| o.plugin == n.plugin);
        let name = plugin(&n.plugin).map_or_else(|| n.plugin.clone(), |p| p.manifest.name.to_string());
        check(&n.plugin, config::PET_ID.into(), mine.map(|o| &o.config), &n.config, format!("The pet {name}"));
    }
    if let Some(n) = &new.assistant {
        let mine = old.assistant.as_ref().filter(|o| o.plugin == n.plugin);
        let name = plugin(&n.plugin).map_or_else(|| n.plugin.clone(), |p| p.manifest.name.to_string());
        check(&n.plugin, config::ASSISTANT_ID.into(), mine.map(|o| &o.config), &n.config, format!("The assistant {name}"));
        // And the keys 1.0.0 kept for it under the companion's id, which it would fall back on.
        check(&n.plugin, config::LEGACY_COMPANION_ID.into(), mine.map(|o| &o.config), &n.config, format!("The assistant {name}"));
    }
    for n in &new.services {
        let mine = old.services.iter().find(|o| o.plugin == n.plugin);
        let name = plugin(&n.plugin).map_or_else(|| n.plugin.clone(), |p| p.manifest.name.to_string());
        check(&n.plugin, config::service_id(&n.plugin), mine.map(|o| &o.config), &n.config, format!("The service {name}"));
    }
    out
}

/// Whether two options of one plugin send what it holds to the same places: the same value for
/// every option that says where it connects, an address (`url` or `host`), one its `net`
/// permission takes hosts from (`$config.<key>`), a secret or a list with secrets in its rows.
fn same_reach(m: &crate::plugins::Manifest, old: &Value, new: &Value) -> bool {
    let keys = |c: &Value| c.as_object().map(|o| o.keys().cloned().collect::<Vec<_>>()).unwrap_or_default();
    let reach = |k: &str| m.locked_option(k) || m.config.get(k).and_then(|s| s.get("type")).and_then(Value::as_str).is_some_and(|t| matches!(t, "url" | "host"));
    let get = |c: &Value, k: &str| c.get(k).filter(|v| !v.is_null()).cloned();
    keys(old).into_iter().chain(keys(new)).filter(|k| reach(k)).all(|k| get(old, &k) == get(new, &k))
}

/// What the assistant (or a pet) may read (`assistant.share`, `pet.share`) is the
/// user's to turn on, in Settings › Assistant: a replaced config never turns it on. It keeps your
/// choices for widgets it has exactly as yours (same id, plugin and options) and the mini apps you
/// allowed, and only for the same package; anything the import itself shares is left out.
/// Returns a warning for each it was.
pub(super) fn keep_share(value: &mut Value, current: &Config) -> Vec<String> {
    // Each said as written, so the shell finds its words (locales/vi/host.js).
    [
        ("pet", &current.pet, "What its pet may read is left out: choose that yourself in Settings › Pet."),
        ("assistant", &current.assistant, "What its assistant may read is left out: choose that yourself in Settings › Assistant."),
    ]
    .into_iter()
    .filter(|(key, mine, _)| keep_share_of(value, key, mine.as_ref(), current))
    .map(|(_, _, said)| said.to_string())
    .collect()
}

/// `keep_share` for `value[key]`, with yours `current`: whether anything the import shared was left out.
fn keep_share_of(value: &mut Value, key: &str, current_slot: Option<&config::SlotCfg>, current: &Config) -> bool {
    let Some(pet) = value.get_mut(key).and_then(Value::as_object_mut) else { return false };
    let theirs: Vec<String> = pet.get("share").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).map(str::to_string).collect();
    let plugin = pet.get("plugin").and_then(Value::as_str).unwrap_or_default().to_string();
    let mine = current_slot.filter(|c| c.plugin == plugin).map(|c| c.share.clone()).unwrap_or_default();
    // The widgets of the import, by id, as written (plugin, options).
    let options = |v: Option<&Value>| v.filter(|v| !v.is_null()).cloned().unwrap_or_else(|| json!({}));
    let imported: Vec<(String, String, Value)> = value
        .get("pages")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .flat_map(|p| p.get("widgets").and_then(Value::as_array).into_iter().flatten())
        .filter_map(|w| Some((w.get("id")?.as_str()?.to_string(), w.get("plugin")?.as_str()?.to_string(), options(w.get("config")))))
        .collect();
    let same = |id: &str| {
        widgets(current).into_iter().any(|(_, w)| {
            w.id.as_deref() == Some(id) && imported.iter().any(|(i, p, c)| i == id && *p == w.plugin && *c == options(serde_json::to_value(&w.config).ok().as_ref()))
        })
    };
    let kept: Vec<String> = mine.into_iter().filter(|id| config::app_of(id).is_some() || same(id)).collect();
    let dropped = theirs.iter().any(|id| !kept.contains(id));
    let Some(pet) = value.get_mut(key).and_then(Value::as_object_mut) else { return false };
    if kept.is_empty() {
        pet.remove("share");
    } else {
        pet.insert("share".into(), json!(kept));
    }
    dropped
}
