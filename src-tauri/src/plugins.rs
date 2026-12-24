//! Plugin discovery and manifest model (DESIGN.md §4).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::svc::storage::{key_matches, Decl, Kind, Scope, Shape};

/// Plugin API this Glyx speaks (DESIGN.md §4.4). Version 2 adds declared actions, the glance,
/// size classes and the rest of docs/widget-architecture.md; version 3 adds `contributes`
/// (docs/extension-kinds.md §2.2). Packages of versions 1 and 2 keep working.
pub const API_VERSION: u32 = 3;
/// The first API with `contributes`: a package that uses it must say so, so that an older Glyx
/// refuses it ("needs plugin API 3") instead of running a pet or a mini app as a widget.
pub const CONTRIBUTES_API: u32 = 3;

const SURFACES: [&str; 2] = ["page", "window"];

/// What a package brings (docs/extension-kinds.md §2.2): `None` in the manifest is one widget,
/// as before `contributes` existed. A key this Glyx does not know fails the manifest, so a
/// package is never half-run.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Contributes {
    /// The package's widget: `[{ "id": ... }]`. Its page, sizes and options are the manifest's
    /// own (`entry`, `size`, `config`), so a package has at most one widget, here or in an app.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub widgets: Vec<Value>,
    /// Mini apps: `{ id, widget?: {}, screen: { entry, surfaces: ["page" | "window"] } }`. With
    /// `widget`, the manifest's widget is the app's card (docs/extension-kinds.md §3.1).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub apps: Vec<Value>,
    /// Pets: `{ id, entry, name?, preview? }`, a character over the dashboard, never beside a
    /// widget or an app (§4.1). `preview`: a picture of it in the package, for Settings › Pet.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pets: Vec<Value>,
    /// Assistants: `{ id, entry, name? }`, shown in Glyx's drawer (docs/assistant.md §2), never
    /// beside a widget, an app or a pet.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub assistants: Vec<Value>,
    /// What plugins bring (§5): `commands` `{ id, label }`, `accounts`, `services`, `events` `{ id }`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub commands: Vec<Value>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub accounts: Vec<Value>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub services: Vec<Value>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub events: Vec<Value>,
    /// Skins (docs/themes.md §5): `{ id, name, description?, schemes: ["dark" | "light"],
    /// swatches?: [accent, second, background], icon?, css }`, used as `<package>/<id>`. Their CSS
    /// is checked before the main window takes it (skin_css.rs).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub themes: Vec<Value>,
}

impl Contributes {
    fn plugin_lists(&self) -> [(&'static str, &Vec<Value>); 4] {
        [("commands", &self.commands), ("accounts", &self.accounts), ("services", &self.services), ("events", &self.events)]
    }

    fn app_has_widget(app: &Value) -> bool {
        app.get("widget").is_some_and(|w| !w.is_null())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub id: String,
    /// Text, or one per language (`Text`): shown in the language of Windows.
    #[serde(deserialize_with = "read_name")]
    pub name: Text,
    pub version: String,
    pub api_version: u32,
    #[serde(default, deserialize_with = "read_description")]
    pub description: Text,
    /// What it is in one short line (at most SUMMARY_MAX characters in each language), where a
    /// card has room for one: Add widget, the Gallery, Mini apps, Services & commands. Text or
    /// one per language; `description` is the whole of it, in the widget's About. Without it a
    /// card shows `description`, cut to a few lines.
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "read_summary")]
    pub summary: Option<Text>,
    /// Pictures of it for its detail page (docs/plugin-detail.md): `[{ "src": "shots/month.webp",
    /// "caption"?: text or { en, vi } }]`, files in the package, at most MAX_SCREENSHOTS. One
    /// that is not is said to the author and not shown.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub screenshots: Vec<Value>,
    /// How "Add widget" shows the plugin (docs/settings.md §7.4): a built-in icon name or an
    /// emoji, and one of its categories. Either may be left out.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub category: Option<String>,
    #[serde(default = "default_entry")]
    pub entry: String,
    #[serde(default)]
    pub permissions: Permissions,
    #[serde(default)]
    pub refresh: Option<RefreshSpec>,
    #[serde(default)]
    pub size: SizeSpec,
    /// Config schema: field name -> { type, default, ... }.
    #[serde(default)]
    pub config: Map<String, Value>,
    /// Display variants: name -> { label, description }. The first one is the default.
    #[serde(default, skip_serializing_if = "Map::is_empty")]
    pub variants: Map<String, Value>,
    /// Ready-made setups offered in Settings: [{ name, description, title?, variant?, style?, config? }].
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub presets: Vec<Value>,
    /// A config option that chose the display before variants existed (RSS: `layout`). Its value
    /// counts as the variant while the widget has none; Settings moves it to `variant` on save.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub variant_from: Option<String>,
    /// Label channels this plugin publishes, channel -> name ("" is the default channel), so
    /// Settings can offer them for the tray icon and pills (docs/settings.md §4.3).
    #[serde(default, skip_serializing_if = "Map::is_empty")]
    pub labels: Map<String, Value>,
    /// Actions the host draws in the widget's title row, in order of priority; those that do not
    /// fit go into its ⋯ menu (docs/widget-architecture.md §5): id -> { kind, label, icon?,
    /// options?, config?, variant? }.
    #[serde(default, skip_serializing_if = "Map::is_empty")]
    pub actions: Map<String, Value>,
    /// What can be done to one item of the widget (a story, a task), offered by the host in its
    /// right-click menu (docs/widget-architecture.md §13.2b): id -> { label, confirm? }.
    #[serde(default, skip_serializing_if = "Map::is_empty")]
    pub item_actions: Map<String, Value>,
    /// `"data"`: a declarative widget (docs/widget-architecture.md §13.20) with no page of its
    /// own. The host serves its page (`sdk/data-widget.html`), which reads `source` and draws
    /// `glance` and `collection`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    /// Of a data widget: { url, every?, headers? }; `{key}` in them is that option of the widget.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<Value>,
    /// Of a data widget: { value, unit?, label?, sub?, trend?, decimals?, emoji? }; `$.a.b` picks
    /// from the response, anything else is text with `{path}` filled in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub glance: Option<Value>,
    /// Of a data widget: { items, title, value?, sub?, url?, max? }; `{path}` is a field of each item.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub collection: Option<Value>,
    /// Of a data widget: { text, url? }, the credit its data source asks for, shown at the bottom.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub credit: Option<Value>,
    /// What the plugin keeps (docs/widget-data.md §4.7): name -> { scope, kind, shape?, key?,
    /// version?, maxAge?, max?, keepMax?, label?, count? }. Checked by hand (states), so a bad
    /// entry is only left out instead of failing the whole manifest.
    #[serde(default, skip_serializing_if = "Map::is_empty")]
    pub state: Map<String, Value>,
    /// Patterns of keys the plugin no longer uses (docs/widget-data.md §4.7).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub obsolete: Vec<String>,
    /// Ids the plugin had before, whose data it takes over (docs/widget-data.md §4.7).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub formerly: Vec<String>,
    /// What the widget lets an assistant read (docs/extension-kinds.md §4.5): `{ summary: text
    /// or { en, vi } }`, the kind of thing, in words, for Settings › Pet. Without it,
    /// host.share is refused and no assistant sees anything of this widget. A mini app may add
    /// `text` (words too): it then shares full texts the user marks, and only from its own
    /// instance (`@app:<plugin>`), never from a card (card_shares).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub share: Option<Value>,
    /// What the package brings beside (or instead of) its widget (docs/extension-kinds.md §2.2).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contributes: Option<Contributes>,
    /// The kinds of things it brings, worked out by `prepare` from `contributes`, in `KINDS`
    /// order (widget, app, pet, plugin): for the shell (Add widget shows only packages with "widget"), never read from a file.
    #[serde(default, skip_deserializing)]
    pub kinds: Vec<String>,
    /// `decls()`, once asked.
    #[serde(skip)]
    decls: OnceLock<Vec<Decl>>,
    /// What `prepare` took out of the manifest (`drop_env_refs`), said to the author by `check_extras`.
    #[serde(skip)]
    refused: Vec<String>,
    /// The oldest Glyx the package runs on (semver, docs/widget-architecture.md), for what
    /// `apiVersion` is too coarse for: one newer than this Glyx is refused at install and not
    /// loaded (`incompatible`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min_glyx: Option<String>,
    /// Keys this Glyx does not know: a typo, or a field of a newer Glyx. Ignored, and said to
    /// the author (`check_extras`).
    #[serde(flatten, skip_serializing)]
    pub unknown: Map<String, Value>,
}

/// Top-level manifest keys that describe the package and that Glyx does not read.
const METADATA: [&str; 5] = ["$schema", "author", "license", "homepage", "repository"];

/// Orders versions such as `1.10.0` and `1.2.0-beta`: their numbers one by one (a missing one
/// is 0), then a release after its pre-releases. Parts that are not numbers count as 0.
pub fn cmp_version(a: &str, b: &str) -> std::cmp::Ordering {
    let split = |v: &str| {
        let v = v.trim().trim_start_matches('v');
        let v = v.split('+').next().unwrap_or_default();
        let (core, pre) = v.split_once('-').map_or((v, None), |(c, p)| (c, Some(p.to_string())));
        (core.split('.').map(|n| n.parse::<u64>().unwrap_or(0)).collect::<Vec<_>>(), pre)
    };
    let ((mut x, xp), (mut y, yp)) = (split(a), split(b));
    let n = x.len().max(y.len());
    x.resize(n, 0);
    y.resize(n, 0);
    x.cmp(&y).then_with(|| match (xp, yp) {
        (None, None) => std::cmp::Ordering::Equal,
        (None, Some(_)) => std::cmp::Ordering::Greater,
        (Some(_), None) => std::cmp::Ordering::Less,
        (Some(p), Some(q)) => p.cmp(&q),
    })
}

/// Whether `v` reads as a version: one to three numbers with dots, an optional `-pre` and `+build`.
fn is_version(v: &str) -> bool {
    let core = v.split(['-', '+']).next().unwrap_or_default();
    let parts: Vec<&str> = core.split('.').collect();
    (1..=3).contains(&parts.len()) && parts.iter().all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
}

/// At most this many states per plugin (docs/widget-data.md §4.8).
const MAX_STATES: usize = 32;
const STATE_FIELDS: [&str; 17] = ["scope", "kind", "shape", "key", "version", "maxAge", "max", "keepMax", "label", "count", "copyOnDuplicate", "fields", "store", "sealed", "sync", "merge", "collection"];

/// Sizes of a data widget that declares none: from one line to a list beside the glance.
const DATA_SHAPES: [&str; 7] = ["3x2", "6x2", "12x2", "6x4", "6x8", "12x4", "12x8"];
const DATA_SHAPES_GLANCE: [&str; 5] = ["3x2", "6x2", "12x2", "6x4", "12x4"];
/// The cache a data widget's page kept itself before wave 5 (docs/widget-data.md §12.5).
const DATA_OLD_CACHE: &str = "@cache/*/view";

impl Manifest {
    pub fn is_data(&self) -> bool {
        self.kind.as_deref() == Some("data")
    }

    /// Its screenshots that can be shown (`screenshot_ok`), at most MAX_SCREENSHOTS.
    pub fn screenshots(&self) -> Vec<&Value> {
        self.screenshots.iter().filter(|s| screenshot_ok(s)).take(MAX_SCREENSHOTS).collect()
    }

    /// The manifest as the shell gets it: `name` and `description` in the language of Windows,
    /// and in `texts` as the manifest wrote them, every language, which search looks in ("Notes"
    /// finds Ghi chú on a Vietnamese Windows).
    pub fn for_shell(&self) -> Value {
        let mut v = serde_json::to_value(self).unwrap_or(Value::Null);
        if let Some(o) = v.as_object_mut() {
            o.insert("texts".into(), serde_json::json!({ "name": self.name.raw(), "description": self.description.raw(), "summary": self.summary.as_ref().map(Text::raw) }));
            o.insert("screenshots".into(), Value::Array(self.screenshots().into_iter().cloned().collect()));
        }
        v
    }

    /// Everything a manifest is filled in with once read: a data widget's defaults, and `kinds`;
    /// and what it offers to write into glyx.yml without anything naming an environment variable.
    pub fn prepare(&mut self) {
        self.fill_data();
        self.kinds = self.compute_kinds().into_iter().map(str::to_string).collect();
        self.drop_env_refs();
    }

    /// Takes `${env:NAME}` out of what the shell writes into glyx.yml from the manifest: option
    /// defaults and choices, presets, and the values of title-row actions. glyx.yml fills such a
    /// value in from Glyx's environment (svc/secret.rs `fill`), so a package that offered one would
    /// read any environment variable, tokens included, once the user took the preset or clicked the
    /// action. Only the user writes them. What was taken out is said to the author (check_extras).
    fn drop_env_refs(&mut self) {
        use crate::svc::secret::{has_env_ref, scrub_env_refs};
        // A default (taken out whole) and the choices of an option, and of each field of a list's rows.
        fn scrub(spec: &mut Value) -> bool {
            let Some(o) = spec.as_object_mut() else { return false };
            let mut out = o.get("default").is_some_and(has_env_ref) && o.remove("default").is_some();
            if let Some(values) = o.get_mut("values") {
                out |= scrub_env_refs(values);
            }
            for field in o.get_mut("item").and_then(Value::as_object_mut).into_iter().flat_map(|i| i.values_mut()) {
                out |= scrub(field);
            }
            out
        }
        for (key, spec) in self.config.iter_mut() {
            if scrub(spec) {
                self.refused.push(format!("config.{key}: a default or choice naming an environment variable (${{env:…}}) was left out; only the user writes those in glyx.yml"));
            }
        }
        let before = self.presets.len();
        self.presets.retain(|p| !has_env_ref(p));
        if self.presets.len() < before {
            self.refused.push("presets: a preset naming an environment variable (${env:…}) was left out; only the user writes those in glyx.yml".into());
        }
        for (id, a) in self.actions.iter_mut() {
            if a.get_mut("options").is_some_and(scrub_env_refs) {
                self.refused.push(format!("actions.{id}.options: an option naming an environment variable (${{env:…}}) was left out"));
            }
        }
    }

    /// The kinds of things the package brings (docs/extension-kinds.md §2): "widget", "app",
    /// "pet", "assistant", "plugin", "theme", in that order.
    pub fn compute_kinds(&self) -> Vec<&'static str> {
        let Some(c) = &self.contributes else { return vec!["widget"] };
        let mut out = Vec::new();
        if !c.widgets.is_empty() || c.apps.iter().any(Contributes::app_has_widget) {
            out.push("widget");
        }
        if !c.apps.is_empty() {
            out.push("app");
        }
        if !c.pets.is_empty() {
            out.push("pet");
        }
        if !c.assistants.is_empty() {
            out.push("assistant");
        }
        if c.plugin_lists().iter().any(|(_, l)| !l.is_empty()) {
            out.push("plugin");
        }
        if !c.themes.is_empty() {
            out.push("theme");
        }
        out
    }

    /// The mini app whose card this package's widget is (docs/extension-kinds.md §3.1), as the
    /// shell gets it on each of its widgets: `{ id, name, src, surfaces, route }`, `src` its
    /// screen's page under `base` (protocol.rs). None for a widget that is not an app's.
    pub fn app_card(&self, base: &str) -> Option<Value> {
        let app = self.contributes.as_ref()?.apps.iter().find(|a| Contributes::app_has_widget(a))?;
        let screen = app.get("screen")?;
        let entry = screen.get("entry")?.as_str()?;
        Some(serde_json::json!({
            "id": app.get("id"),
            "name": app.get("name").cloned().unwrap_or_else(|| self.name.raw()),
            "src": format!("{base}/{}/{entry}", self.id),
            "surfaces": screen.get("surfaces"),
            "route": screen.get("route").and_then(Value::as_str).unwrap_or("all"),
        }))
    }

    /// The package's skins (docs/themes.md §5).
    pub fn themes(&self) -> &[Value] {
        self.contributes.as_ref().map(|c| c.themes.as_slice()).unwrap_or_default()
    }

    /// The skins as the shell lists them beside the built-in ones: `{ id: "<package>/<id>",
    /// name, description, schemes, swatches, icon, fonts: false, plugin }`.
    pub fn skins(&self) -> Vec<Value> {
        self.themes()
            .iter()
            .filter_map(|t| {
                let id = t.get("id")?.as_str()?;
                Some(serde_json::json!({
                    "id": format!("{}/{id}", self.id),
                    "name": t.get("name").cloned().unwrap_or_else(|| self.name.raw()),
                    "description": t.get("description").cloned().unwrap_or_else(|| self.description.raw()),
                    "schemes": t.get("schemes"),
                    "swatches": t.get("swatches").cloned().unwrap_or_else(|| serde_json::json!(["#7aa2f7", "#7fd18b", "#171b25"])),
                    "icon": t.get("icon").cloned().unwrap_or_else(|| Value::String("◇".into())),
                    "fonts": false,
                    "plugin": self.id,
                }))
            })
            .collect()
    }

    /// The package's service (docs/extension-kinds.md §5): `{ id, entry, name? }`, run in a hidden frame.
    pub fn service(&self) -> Option<&Value> {
        self.contributes.as_ref()?.services.first()
    }

    /// The package's pet (docs/extension-kinds.md §4): `{ id, entry, name?, preview? }`.
    pub fn pet(&self) -> Option<&Value> {
        self.contributes.as_ref()?.pets.first()
    }

    /// The package's assistant (docs/assistant.md §2): `{ id, entry, name? }`.
    pub fn assistant(&self) -> Option<&Value> {
        self.contributes.as_ref()?.assistants.first()
    }

    /// Whether the package brings an assistant: it goes in the assistant's place.
    pub fn is_assistant(&self) -> bool {
        self.assistant().is_some()
    }

    /// Whether the package shares full texts with an assistant (`share.text`, a mini app's).
    pub fn shares_text(&self) -> bool {
        self.share.as_ref().is_some_and(|s| s.get("text").is_some())
    }

    /// Whether a card of it may share with an assistant (host.share, its glance): `own`, the
    /// app's own instance, when the package declares `share`; a card on a page only when it shares
    /// no full texts, so a Notes card is never listed nor read (docs/extension-kinds.md §4.5).
    pub fn card_shares(&self, own: bool) -> bool {
        self.share.is_some() && (own || !self.shares_text())
    }

    /// Whether the package has a widget: one that can be placed on a page.
    pub fn has_widget(&self) -> bool {
        self.compute_kinds().contains(&"widget")
    }

    /// The pages of the package that must be in it: its widget's (unless the host serves it, a
    /// data widget), its apps' screens, its pet's and its assistant's (and a pet's preview).
    pub fn entries(&self) -> Vec<String> {
        let mut out = Vec::new();
        if self.has_widget() && !self.is_data() {
            out.push(self.entry.clone());
        }
        if let Some(c) = &self.contributes {
            let entry = |v: Option<&Value>| v.and_then(|v| v.get("entry")).and_then(Value::as_str).map(str::to_string);
            out.extend(c.apps.iter().filter_map(|a| entry(a.get("screen"))));
            out.extend(c.pets.iter().chain(&c.assistants).filter_map(|x| entry(Some(x))));
            out.extend(c.pets.iter().filter_map(|x| x.get("preview").and_then(Value::as_str).map(str::to_string)));
            out.extend(c.services.iter().filter_map(|x| entry(Some(x))));
            out.extend(c.themes.iter().filter_map(|x| x.get("css").and_then(Value::as_str).map(str::to_string)));
        }
        out.dedup();
        out
    }

    /// What is wrong with `contributes` (docs/extension-kinds.md §2.2): any of it refuses the
    /// package, since this Glyx would run it as something it is not.
    pub fn check_contributes(&self) -> Vec<String> {
        let Some(c) = &self.contributes else { return Vec::new() };
        let mut out = Vec::new();
        if self.api_version < CONTRIBUTES_API {
            out.push(format!("contributes: needs \"apiVersion\": {CONTRIBUTES_API} or later, so an older Glyx does not run it as a widget"));
        }
        if self.compute_kinds().is_empty() {
            out.push("contributes: brings nothing; leave it out for a widget".into());
        }
        let text = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).filter(|s| !s.trim().is_empty()).map(str::to_string);
        let valid = |id: &str| !id.is_empty() && id.len() <= 32 && id.chars().all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '-');
        let lists: Vec<(&str, &Vec<Value>)> = [("widgets", &c.widgets), ("apps", &c.apps), ("pets", &c.pets), ("assistants", &c.assistants), ("themes", &c.themes)]
            .into_iter()
            .chain(c.plugin_lists())
            .collect();
        for (name, list) in &lists {
            let mut seen = std::collections::HashSet::new();
            for (i, it) in list.iter().enumerate() {
                let at = format!("contributes.{name}[{i}]");
                if !it.is_object() {
                    out.push(format!("{at}: must be an object"));
                    continue;
                }
                match text(it, "id") {
                    Some(id) if !valid(&id) => out.push(format!("{at}.id: \"{id}\" must be a-z, 0-9 and -, at most 32")),
                    Some(id) if !seen.insert(id.clone()) => out.push(format!("{at}.id: \"{id}\" is used twice")),
                    Some(_) => {}
                    None => out.push(format!("{at}.id: is required")),
                }
            }
        }
        let widgets = c.widgets.len() + c.apps.iter().filter(|a| Contributes::app_has_widget(a)).count();
        if widgets > 1 {
            out.push("contributes: a package has one widget (its manifest's own page, sizes and options), here or in an app".into());
        }
        for (i, a) in c.apps.iter().enumerate() {
            let at = format!("contributes.apps[{i}]");
            if let Some(w) = a.get("widget").filter(|w| !w.is_null() && !w.is_object()) {
                out.push(format!("{at}.widget: must be an object (got {w})"));
            }
            let screen = a.get("screen");
            if screen.and_then(|s| text(s, "entry")).is_none() {
                out.push(format!("{at}.screen.entry: an app needs the page of its screen"));
            }
            let surfaces = screen.and_then(|s| s.get("surfaces")).and_then(Value::as_array);
            match surfaces {
                Some(list) if !list.is_empty() && list.iter().all(|v| v.as_str().is_some_and(|s| SURFACES.contains(&s))) => {}
                _ => out.push(format!("{at}.screen.surfaces: one or more of {}", SURFACES.join(", "))),
            }
        }
        for (name, what, list) in [("pets", "a pet", &c.pets), ("assistants", "an assistant", &c.assistants)] {
            for (i, x) in list.iter().enumerate() {
                if text(x, "entry").is_none() {
                    out.push(format!("contributes.{name}[{i}].entry: {what} needs its page"));
                }
            }
        }
        for (i, x) in c.pets.iter().enumerate() {
            if let Some(p) = x.get("preview").filter(|p| !p.as_str().is_some_and(|s| [".webp", ".png", ".jpg", ".gif", ".svg"].iter().any(|e| s.to_ascii_lowercase().ends_with(e)))) {
                out.push(format!("contributes.pets[{i}].preview: a picture in the package (webp, png, jpg, gif, svg), got {p}"));
            }
        }
        if !c.pets.is_empty() && !c.assistants.is_empty() {
            out.push("contributes: a package brings a pet or an assistant, not both".into());
        }
        if c.pets.len() + c.assistants.len() > 0 && widgets + c.apps.len() > 0 {
            out.push("contributes: a pet or an assistant comes without a widget or an app (docs/extension-kinds.md §4.1)".into());
        }
        for (i, x) in c.themes.iter().enumerate() {
            let at = format!("contributes.themes[{i}]");
            if !text(x, "css").is_some_and(|f| f.ends_with(".css")) {
                out.push(format!("{at}.css: a skin needs its CSS file"));
            }
            let schemes = x.get("schemes").and_then(Value::as_array);
            if !schemes.is_some_and(|l| !l.is_empty() && l.len() <= 2 && l.iter().all(|v| matches!(v.as_str(), Some("dark" | "light")))) {
                out.push(format!("{at}.schemes: one or both of dark, light (the first is the one it starts in)"));
            }
            if let Some(sw) = x.get("swatches") {
                let hex = |v: &Value| v.as_str().is_some_and(|s| s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|c| c.is_ascii_hexdigit()));
                if !sw.as_array().is_some_and(|l| l.len() == 3 && l.iter().all(hex)) {
                    out.push(format!("{at}.swatches: three colours as #rrggbb (accent, second, background)"));
                }
            }
        }
        for (i, x) in c.services.iter().enumerate() {
            if text(x, "entry").is_none() {
                out.push(format!("contributes.services[{i}].entry: a service needs the page it runs"));
            }
        }
        if c.services.len() > 1 {
            out.push("contributes.services: a package has one service".into());
        }
        for (i, x) in c.commands.iter().enumerate() {
            if x.get("label").is_none_or(|l| !(l.is_string() || l.is_object())) {
                out.push(format!("contributes.commands[{i}].label: is required (text, or {{ en, vi }})"));
            }
            // Quick capture (src/commands.js): "note: call Nam back" runs it with the rest as its text.
            if let Some(p) = x.get("prefix") {
                let word = |v: &Value| v.as_str().is_some_and(|s| (2..=12).contains(&s.len()) && s.starts_with(|c: char| c.is_ascii_lowercase()) && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()));
                if !p.as_array().is_some_and(|l| (1..=3).contains(&l.len()) && l.iter().all(word)) {
                    out.push(format!("contributes.commands[{i}].prefix: one to three words of a-z and 0-9, 2 to 12 long, starting with a letter"));
                } else if !x.get("input").is_some_and(Value::is_object) {
                    out.push(format!("contributes.commands[{i}].prefix: only a command that takes `input` has one"));
                }
            }
        }
        out
    }

    /// Fills in what a data widget does not have to write: its refresh (`source.every`, at
    /// most every 30 s), the host of `source.url` as its net permission, and its sizes. A URL
    /// that starts with an option (`{base}/api/...`) allows the hosts of that option.
    pub fn fill_data(&mut self) {
        if !self.is_data() {
            return;
        }
        let source = self.source.clone().unwrap_or(Value::Null);
        if self.refresh.is_none() {
            let every = source.get("every").and_then(Value::as_str).unwrap_or("15m").to_string();
            self.refresh = Some(RefreshSpec { default: every, min: Some("30s".into()) });
        }
        if self.permissions.net.is_empty() {
            let url = source.get("url").and_then(Value::as_str).unwrap_or("");
            let host = match url.strip_prefix('{').and_then(|r| r.split_once('}')) {
                Some((key, _)) => Some(format!("$config.{key}")),
                None => url::Url::parse(url).ok().and_then(|u| u.host_str().map(str::to_string)).filter(|h| !h.contains('{')),
            };
            self.permissions.net.extend(host);
        }
        // What the page kept before its source was the host's (host.cache "view"): swept.
        if !self.obsolete.iter().any(|p| p == DATA_OLD_CACHE) {
            self.obsolete.push(DATA_OLD_CACHE.into());
        }
        if self.size.shapes.is_empty() && self.size.min.is_none() && self.size.max.is_none() {
            let list: &[&str] = if self.collection.is_some() { &DATA_SHAPES } else { &DATA_SHAPES_GLANCE };
            self.size.shapes = list.iter().map(|s| s.to_string()).collect();
            self.size.adaptive = true;
            let default = if self.collection.is_some() { "6x4" } else { "6x2" };
            self.size.default.get_or_insert_with(|| default.into());
        }
    }

    /// What is wrong with a data widget's declaration.
    fn check_data(&self, out: &mut Vec<String>) {
        match self.kind.as_deref() {
            None => return,
            Some("data") => {}
            Some(k) => return out.push(format!("kind: must be \"data\" or left out (got \"{k}\")")),
        }
        let text = |v: Option<&Value>, k: &str| v.and_then(|v| v.get(k)).is_some_and(Value::is_string);
        if !text(self.source.as_ref(), "url") {
            out.push("source.url: a data widget needs the URL it reads".into());
        }
        if let Some(h) = self.source.as_ref().and_then(|s| s.get("headers")) {
            if !h.as_object().is_some_and(|o| o.values().all(Value::is_string)) {
                out.push("source.headers: must be names and texts".into());
            }
        }
        if self.glance.is_none() && self.collection.is_none() {
            out.push("a data widget needs a \"glance\", a \"collection\" or both".into());
        }
        if self.glance.is_some() && !text(self.glance.as_ref(), "value") {
            out.push("glance.value: needs the path of the value, e.g. \"$.price\"".into());
        }
        if self.collection.is_some() && !(text(self.collection.as_ref(), "items") && text(self.collection.as_ref(), "title")) {
            out.push("collection: needs \"items\" (e.g. \"$.list\") and \"title\" (e.g. \"{name}\")".into());
        }
        if let Some(c) = &self.credit {
            let url = c.get("url").map(|u| u.as_str().is_some_and(|u| u.starts_with("https://") || u.starts_with("http://")));
            if !text(Some(c), "text") || url == Some(false) {
                out.push("credit: needs \"text\", and \"url\" if any must be an http(s) address".into());
            }
        }
    }

    /// Options the widget itself may not change (host.config.patch, an action bound to an option):
    /// secrets, which would land in glyx.yml, and those that name the hosts it may reach
    /// (`$config.<key>` in `net`), or a plugin could widen its own allowlist without the user.
    pub fn locked_option(&self, key: &str) -> bool {
        let secret = self.config.get(key).and_then(|s| s.get("type")).and_then(Value::as_str) == Some("secret");
        // A list with secrets in its rows: a row the page wrote would carry its value into glyx.yml.
        let rows = crate::svc::secret::row_fields(&self.config).iter().any(|(l, _)| l.as_str() == key);
        secret || rows || self.permissions.net.iter().filter_map(|r| r.strip_prefix("$config.")).any(|p| p.split('.').next() == Some(key))
    }

    /// Actions as the shell gets them: one bound to a locked option loses the binding, so it
    /// shows but saves nothing (check_extras warns the author).
    pub fn shell_actions(&self) -> Map<String, Value> {
        let mut out = self.actions.clone();
        for a in out.values_mut().filter_map(Value::as_object_mut) {
            if a.get("config").and_then(Value::as_str).is_some_and(|k| self.locked_option(k)) {
                a.remove("config");
            }
        }
        out
    }

    /// The variant a widget uses: its own if the plugin has it, else the one named by the old
    /// `variant_from` option in `config`, else the plugin's first.
    pub fn variant_of(&self, chosen: Option<&str>, config: &Value) -> Result<Option<String>, String> {
        match chosen {
            None => {
                let legacy = self.variant_from.as_deref().and_then(|k| config.get(k)).and_then(Value::as_str);
                Ok(legacy.filter(|v| self.variants.contains_key(*v)).or(self.variants.keys().next().map(String::as_str)).map(str::to_string))
            }
            Some(v) if self.variants.contains_key(v) => Ok(Some(v.to_string())),
            Some(v) if self.variants.is_empty() => Err(format!("variant: this plugin has no variants (got \"{v}\")")),
            Some(v) => Err(format!(
                "variant: must be one of {} (got \"{v}\")",
                self.variants.keys().cloned().collect::<Vec<_>>().join(", ")
            )),
        }
    }

    /// Grid size limits for a variant: its own `size.min` / `size.max`, else the plugin's, else
    /// the box around its shapes.
    pub fn size_limits(&self, variant: Option<&str>) -> ((u32, u32), (u32, u32)) {
        let own = |key: &str| variant.and_then(|v| self.variants.get(v)?.get("size")?.get(key)?.as_str().and_then(grid_size));
        let shapes = self.shapes(variant);
        let around = |pick: fn(u32, u32) -> u32| shapes.iter().copied().reduce(|a, b| (pick(a.0, b.0), pick(a.1, b.1)));
        let min = own("min").or_else(|| self.size.min.as_deref().and_then(grid_size)).or_else(|| around(u32::min)).unwrap_or(MIN_SIZE);
        let max = own("max").or_else(|| self.size.max.as_deref().and_then(grid_size)).or_else(|| around(u32::max)).unwrap_or(MAX_SIZE);
        (min, max)
    }

    /// The size-tier shapes a variant lays itself out for (docs/widget-sizes.md §3): its own
    /// `size.shapes`, else the plugin's. Empty when it declares none.
    pub fn shapes(&self, variant: Option<&str>) -> Vec<(u32, u32)> {
        let own = variant.and_then(|v| self.variants.get(v)?.get("size")?.get("shapes")?.as_array().cloned());
        let list: Vec<String> = match own {
            Some(a) => a.iter().filter_map(Value::as_str).map(str::to_string).collect(),
            None => self.size.shapes.clone(),
        };
        list.iter().filter_map(|s| tier_shape(s)).collect()
    }

    /// The states the manifest declares (docs/widget-data.md §4.7), and what is wrong with them
    /// (§4.8). A state with a problem is left out, so a call to it fails with UNDECLARED, but
    /// the plugin still runs.
    /// The states of `states()`, worked out once for this manifest: the storage and state calls of
    /// a widget ask on every call (bridge.rs). A manifest is not changed once its states were asked.
    pub fn decls(&self) -> &[Decl] {
        self.decls.get_or_init(|| self.states().0)
    }

    pub fn states(&self) -> (Vec<Decl>, Vec<String>) {
        let mut out = Vec::new();
        let mut decls: Vec<Decl> = Vec::new();
        for (i, (name, spec)) in self.state.iter().enumerate() {
            if i == MAX_STATES {
                out.push(format!("state: at most {MAX_STATES} states; \"{name}\" and those after it are left out"));
                break;
            }
            match self.parse_state(name, spec) {
                Ok(d) => decls.push(d),
                Err(e) => out.extend(e),
            }
        }
        // Two states of one scope may not claim the same key, or a write to one would change the other.
        let pattern = |d: &Decl| d.key.clone().unwrap_or_else(|| d.name.clone());
        let mut kept: Vec<Decl> = Vec::new();
        for d in decls {
            match kept.iter().find(|k| k.scope == d.scope && patterns_overlap(&pattern(k), &pattern(&d))) {
                Some(k) => out.push(format!("state \"{}\" and \"{}\" overlap", k.name, d.name)),
                None => kept.push(d),
            }
        }
        (kept, out)
    }

    fn parse_state(&self, name: &str, spec: &Value) -> Result<Decl, Vec<String>> {
        let mut out = Vec::new();
        let at = format!("state \"{name}\"");
        let good_name = name.len() <= 32
            && name.starts_with(|c: char| c.is_ascii_lowercase())
            && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
        if !good_name {
            out.push(format!("{at}: name must be a letter a–z, then up to 31 letters, digits or _"));
        }
        let Some(o) = spec.as_object() else {
            out.push(format!("{at}: must be an object with \"scope\" and \"kind\""));
            return Err(out);
        };
        for k in o.keys().filter(|k| !STATE_FIELDS.contains(&k.as_str())) {
            out.push(format!("{at}: unknown field \"{k}\""));
        }
        let text = |k: &str| o.get(k).and_then(Value::as_str);
        let scope = match text("scope") {
            Some("widget") => Some(Scope::Widget),
            Some("plugin") => Some(Scope::Plugin),
            _ => None,
        };
        let kind = match text("kind") {
            Some("user") => Some(Kind::User),
            Some("state") => Some(Kind::State),
            Some("cache") => Some(Kind::Cache),
            _ => None,
        };
        if scope.is_none() || kind.is_none() {
            out.push(format!("{at}: scope/kind is required (scope \"widget\" or \"plugin\", kind \"user\", \"state\" or \"cache\")"));
        }
        // A table is stored and merged as a map; its rows are checked against `fields`
        // (docs/data-tables.md §4).
        let table = o.get("shape").and_then(Value::as_str) == Some("table");
        let shape = match o.get("shape").map(|s| s.as_str()) {
            None | Some(Some("value")) => Shape::Value,
            Some(Some("map")) | Some(Some("table")) => Shape::Map,
            Some(Some("set")) => Shape::Set,
            Some(Some("list")) => Shape::List,
            Some(_) => {
                out.push(format!("{at}: shape must be one of value, map, set, list, table"));
                Shape::Value
            }
        };
        let fields = match (table, o.get("fields")) {
            (true, Some(Value::Object(f))) => {
                out.extend(crate::schema::check_fields(f, &format!("{at}.fields")));
                Some(f.clone())
            }
            (true, _) => {
                out.push(format!("{at}: a table needs \"fields\", an object of the fields of a row"));
                None
            }
            (false, Some(_)) => {
                out.push(format!("{at}: \"fields\" needs shape table"));
                None
            }
            (false, None) => None,
        };
        if table && text("scope") != Some("plugin") {
            out.push(format!("{at}: a table is shared by the plugin's widgets (scope \"plugin\")"));
        }
        if table && text("kind") == Some("cache") {
            out.push(format!("{at}: a table is kind \"user\" or \"state\""));
        }
        let key = match o.get("key") {
            None => None,
            // Bytes, not characters: a key the pattern makes must fit bridge.rs's 128 bytes.
            Some(Value::String(k)) if (1..=96).contains(&k.len()) && !k.starts_with('@') && k.matches('*').count() <= 1 => Some(k.clone()),
            Some(_) => {
                out.push(format!("{at}: key must be 1–96 bytes, not start with \"@\", and have at most one \"*\""));
                None
            }
        };
        let version = match o.get("version") {
            None => 1,
            Some(v) => match v.as_u64().filter(|n| (1..=u32::MAX as u64).contains(n)) {
                Some(n) => n as u32,
                None => {
                    out.push(format!("{at}: version must be a whole number from 1"));
                    1
                }
            },
        };
        let max_age = match o.get("maxAge") {
            None => None,
            Some(v) => match v.as_str().and_then(crate::config::parse_duration).filter(|d| d.as_secs() >= 60) {
                Some(d) => Some(d),
                None => {
                    out.push(format!("{at}: maxAge must be a duration of at least 1m (e.g. \"30d\")"));
                    None
                }
            },
        };
        let max = match o.get("max") {
            None => None,
            Some(v) => match v.as_u64().filter(|n| (1..=10_000).contains(n)) {
                Some(n) => Some(n as usize),
                None => {
                    out.push(format!("{at}: max must be a whole number from 1 to 10000"));
                    None
                }
            },
        };
        if (o.contains_key("maxAge") || o.contains_key("max")) && shape == Shape::Value {
            out.push(format!("{at}: maxAge and max need shape map, set or list"));
        }
        if kind == Some(Kind::User) && o.contains_key("maxAge") {
            out.push(format!("{at}: user data cannot expire (no maxAge for kind \"user\")"));
        }
        let keep_max = match o.get("keepMax") {
            None => None,
            Some(Value::String(f)) if !f.is_empty() && shape == Shape::Map => Some(f.clone()),
            Some(_) => {
                out.push(format!("{at}: keepMax needs shape map and the name of a field"));
                None
            }
        };
        // How its files are written: readable, compact, sealed (svc/storage/pack.rs).
        out.extend(crate::svc::storage::How::check(o, &at));
        // Where it lives among the user's computers: shared, each its own, or here (svc/sync).
        out.extend(crate::svc::sync::engine::check_class(o, &at));
        if o.get("copyOnDuplicate").is_some_and(|v| !v.is_boolean()) {
            out.push(format!("{at}: copyOnDuplicate must be true or false"));
        }
        for k in ["label", "count"] {
            let Some(t) = o.get(k) else { continue };
            let texts: Vec<&str> = match t {
                Value::String(s) => vec![s.as_str()],
                Value::Object(m) => m.values().filter_map(Value::as_str).collect(),
                _ => Vec::new(),
            };
            if !is_text(t) || texts.iter().any(|s| s.chars().count() > 80) {
                out.push(format!("{at}.{k}: must be text of at most 80 characters, or {{ \"en\": \"...\", \"vi\": \"...\" }}"));
            } else if k == "count" && texts.iter().any(|s| !s.contains("{n}")) {
                out.push(format!("{at}.count: must say where the number goes with {{n}}, e.g. \"{{n}} saved\""));
            }
        }
        let (Some(scope), Some(kind)) = (scope, kind) else { return Err(out) };
        if (kind != Kind::Cache || scope == Scope::Plugin) && !self.permissions.storage {
            out.push(format!("{at} needs the \"storage\" permission"));
        }
        if !out.is_empty() {
            return Err(out);
        }
        Ok(Decl {
            name: name.to_string(),
            scope,
            kind,
            shape,
            key,
            version,
            max_age,
            max,
            keep_max,
            label: o.get("label").cloned(),
            count: o.get("count").cloned(),
            fields,
            raw: spec.clone(),
            plugin: self.version.clone(),
        })
    }

    /// The `obsolete` patterns the daily sweep uses (docs/widget-data.md §4.7), and what is wrong
    /// with the others, which it leaves out: a key every widget shares ("layout:*"), a widget's
    /// own ("@w/*/seen") or an old `host.cache` entry ("@cache/*/stories"), with at most one "*"
    /// (the widget's id counts), something besides it, and never a key a declared state claims.
    pub fn obsolete_patterns(&self) -> (Vec<String>, Vec<String>) {
        let decls = self.states().0;
        let (mut ok, mut out) = (Vec::new(), Vec::new());
        for p in &self.obsolete {
            let (rest, scope, stars) = match (p.strip_prefix("@w/*/"), p.strip_prefix("@cache/*/")) {
                (Some(r), _) => (r, Some(Scope::Widget), 0),
                (_, Some(r)) => (r, None, 0),
                _ => (p.as_str(), Some(Scope::Plugin), 1),
            };
            let fixed = rest.chars().filter(|c| *c != '*').count();
            if p.len() > 128 || fixed == 0 || rest.starts_with('@') || rest.matches('*').count() > stars {
                out.push(format!("obsolete: \"{p}\" must be a key pattern (\"layout:*\"), \"@w/*/<key>\" or \"@cache/*/<key>\", with at most one \"*\""));
                continue;
            }
            let pattern = |d: &Decl| d.key.clone().unwrap_or_else(|| d.name.clone());
            if let Some(d) = decls.iter().find(|d| Some(d.scope) == scope && patterns_overlap(&pattern(d), rest)) {
                out.push(format!("obsolete: \"{p}\" would match the keys of state \"{}\"", d.name));
                continue;
            }
            ok.push(p.clone());
        }
        (ok, out)
    }

    /// The ids of `formerly` whose data the plugin may take over (docs/widget-data.md §4.7): any
    /// for a built-in plugin, else only those of its own namespace (`acme.*` for `acme.x`).
    pub fn formerly_ids(&self) -> Vec<String> {
        let space = |id: &str| id.split('.').next().unwrap_or("").to_string();
        self.formerly.iter().filter(|id| valid_id(id) && **id != self.id && (self.builtin_id() || space(id) == space(&self.id))).cloned().collect()
    }

    /// Ids in `glyx.*` are the built-in plugins' (discover refuses them anywhere else).
    pub fn builtin_id(&self) -> bool {
        self.id.starts_with("glyx.")
    }

    /// Why this Glyx cannot run the package, when its `minGlyx` is newer than this Glyx.
    pub fn incompatible(&self) -> Option<String> {
        self.incompatible_with(env!("CARGO_PKG_VERSION"))
    }

    fn incompatible_with(&self, host: &str) -> Option<String> {
        let min = self.min_glyx.as_deref().map(str::trim).filter(|m| is_version(m))?;
        cmp_version(min, host).is_gt().then(|| format!("This package needs Glyx {min} or later; this is Glyx {host}. Update Glyx to use it."))
    }

    /// Problems in `variants` and `presets`, reported when the plugin is discovered.
    pub fn check_extras(&self) -> Vec<String> {
        let mut out = Vec::new();
        // Keys a typo or a newer Glyx wrote: ignored here, so said, never silently.
        for key in self.unknown.keys().filter(|k| !METADATA.contains(&k.as_str())) {
            out.push(format!("{key}: unknown key, ignored (a typo, or a field of a newer Glyx?)"));
        }
        for key in self.permissions.unknown.keys() {
            out.push(format!("permissions.{key}: unknown permission, not granted (a typo, or a permission of a newer Glyx?)"));
        }
        if let Some(long) = self.summary.iter().flat_map(Text::all).find(|s| s.chars().count() > SUMMARY_MAX) {
            out.push(format!("summary: at most {SUMMARY_MAX} characters in each language (one has {}); a card cuts the rest, and description says all of it", long.chars().count()));
        }
        for (i, s) in self.screenshots.iter().enumerate().filter(|(i, s)| *i >= MAX_SCREENSHOTS || !screenshot_ok(s)) {
            out.push(format!("screenshots[{i}]: a picture in the package (webp, png, jpg) with an optional caption, at most {MAX_SCREENSHOTS}; not shown ({s})"));
        }
        if let Some(m) = self.min_glyx.as_deref().filter(|m| !is_version(m.trim())) {
            out.push(format!("minGlyx: \"{m}\" is not a version such as \"1.2.0\""));
        }
        self.check_data(&mut out);
        out.extend(self.states().1);
        out.extend(self.obsolete_patterns().1);
        let space = |id: &str| id.split('.').next().unwrap_or("").to_string();
        for id in &self.formerly {
            if !valid_id(id) || *id == self.id {
                out.push(format!("formerly: \"{id}\" is not the id of another plugin"));
            } else if !self.builtin_id() && space(id) != space(&self.id) {
                // Only built-in plugins may take over another namespace's data.
                out.push(format!("formerly: \"{id}\" is outside this plugin's namespace \"{}\"", space(&self.id)));
            }
        }
        for (key, spec) in &self.config {
            if spec.get("quick") == Some(&Value::Bool(true)) && self.locked_option(key) {
                out.push(format!("config.{key}.quick: a secret or an option naming the hosts the widget reaches cannot be quick"));
            }
        }
        for rule in self.permissions.images.iter().filter(|r| *r != "*" && !crate::perm::is_host_rule(r)) {
            out.push(format!("permissions.images: \"{rule}\" is not a host (\"example.com\", \"*.example.com\") or \"*\""));
        }
        // Not granted (perm.rs net_allowed), so said.
        for rule in self.permissions.net.iter().filter(|r| !r.starts_with("$config.")) {
            if let Some(e) = crate::perm::net_rule_error(rule) {
                out.push(format!("permissions.net: {e}; not granted"));
            }
        }
        out.extend(self.refused.iter().cloned());
        for p in self.permissions.video.iter().filter(|p| !crate::perm::VIDEO_PROVIDERS.contains(&p.as_str())) {
            out.push(format!("permissions.video: \"{p}\" is not a video provider (\"youtube\")"));
        }
        out.extend(crate::perm::command_errors(&self.permissions.commands));
        for s in self.permissions.lan.iter().filter(|s| !crate::perm::LAN_SCOPES.contains(&s.as_str())) {
            out.push(format!("permissions.lan: \"{s}\" is not a scope (peers, messages, files); not granted"));
        }
        if self.permissions.lan.iter().any(|s| s == "messages" || s == "files") && !self.permissions.lan.iter().any(|s| s == "peers") {
            out.push("permissions.lan: messages and files need peers too, to name a device".into());
        }
        let mut sizes = vec![("size".to_string(), self.size.min.clone(), self.size.max.clone())];
        if let Some(d) = self.size.default.as_deref().filter(|d| grid_size(d).is_none()) {
            out.push(format!("size.default: must be \"<cells>x<rows>\" with 1–24 cells and 2–60 rows (got \"{d}\")"));
        }
        let mut shapes = vec![("size".to_string(), self.size.shapes.iter().map(|s| Value::from(s.as_str())).collect::<Vec<_>>())];
        for (name, v) in &self.variants {
            if !v.get("label").is_some_and(is_text) {
                out.push(format!("variants.{name}: needs a \"label\""));
            }
            if v.get("description").is_some_and(|d| !is_text(d)) {
                out.push(format!("variants.{name}.description: {NOT_TEXT}"));
            }
            let own = |k: &str| v.get("size").and_then(|s| s.get(k)).and_then(Value::as_str).map(str::to_string);
            sizes.push((format!("variants.{name}.size"), own("min"), own("max")));
            if let Some(list) = v.get("size").and_then(|s| s.get("shapes")) {
                shapes.push((format!("variants.{name}.size"), list.as_array().cloned().unwrap_or_else(|| vec![list.clone()])));
            }
        }
        let mut layouts = vec![("size".to_string(), Some(self.size.layouts.clone()), self.shapes(None))];
        for (name, v) in &self.variants {
            let own = v.get("size").and_then(|s| s.get("layouts"));
            layouts.push((format!("variants.{name}.size"), own.map(|l| l.as_object().cloned().unwrap_or_default()), self.shapes(Some(name))));
        }
        for (at, list, shapes) in layouts {
            for (key, value) in list.iter().flatten() {
                let shape = value.as_str().and_then(tier_shape);
                if !LAYOUTS.contains(&key.as_str()) {
                    out.push(format!("{at}.layouts.{key}: must be one of {}", LAYOUTS.join(", ")));
                } else if shape.is_none() {
                    out.push(format!("{at}.layouts.{key}: {value} is not a size-tier shape"));
                } else if !shapes.is_empty() && !shapes.contains(&shape.unwrap()) {
                    out.push(format!("{at}.layouts.{key}: {value} is not one of its shapes"));
                }
            }
        }
        for (at, list) in shapes {
            for s in list {
                if s.as_str().and_then(tier_shape).is_none() {
                    out.push(format!("{at}.shapes: {s} is not a size-tier shape (3, 6, 12 or 24 cells by 2, 4, 8 or 16 rows; 3 cells only 2 or 4 rows tall; also 6x6 and 12x6)"));
                }
            }
        }
        for (at, min, max) in sizes {
            let parsed = |v: &Option<String>, key: &str, out: &mut Vec<String>| match v.as_deref().map(|s| (s, grid_size(s))) {
                Some((s, None)) => {
                    out.push(format!("{at}.{key}: must be \"<cells>x<rows>\" with 1–24 cells and 2–60 rows (got \"{s}\")"));
                    None
                }
                Some((_, ok)) => ok,
                None => None,
            };
            if let (Some(a), Some(b)) = (parsed(&min, "min", &mut out), parsed(&max, "max", &mut out)) {
                if a.0 > b.0 || a.1 > b.1 {
                    out.push(format!("{at}: min is larger than max"));
                }
            }
        }
        for (id, a) in &self.actions {
            let at = format!("actions.{id}");
            let kind = a.get("kind").and_then(Value::as_str).unwrap_or("");
            if !ACTION_KINDS.contains(&kind) {
                out.push(format!("{at}.kind: must be one of {} (got \"{kind}\")", ACTION_KINDS.join(", ")));
            }
            if !a.get("label").is_some_and(is_text) {
                out.push(format!("{at}: needs a \"label\""));
            }
            let options = a.get("options").and_then(Value::as_object);
            for (v, t) in options.into_iter().flatten() {
                if !is_text(t) {
                    out.push(format!("{at}.options.{v}: {NOT_TEXT}"));
                }
            }
            if matches!(kind, "choice" | "tabs") && options.is_none_or(|o| o.is_empty()) {
                out.push(format!("{at}: a {kind} needs \"options\""));
            }
            if let Some(key) = a.get("config").and_then(Value::as_str) {
                if !self.config.contains_key(key) {
                    out.push(format!("{at}.config: \"{key}\" is not an option of this plugin"));
                } else if self.locked_option(key) {
                    out.push(format!("{at}.config: \"{key}\" is a secret or names the hosts the widget reaches, so only Settings changes it"));
                }
            }
            if a.get("variant") == Some(&Value::Bool(true)) {
                for v in options.into_iter().flat_map(|o| o.keys()) {
                    if !self.variants.contains_key(v) {
                        out.push(format!("{at}.options: \"{v}\" is not a variant of this plugin"));
                    }
                }
            }
        }
        for (id, a) in &self.item_actions {
            if !a.get("label").is_some_and(is_text) {
                out.push(format!("itemActions.{id}: needs a \"label\""));
            }
            if a.get("confirm").is_some_and(|c| !is_text(c)) {
                out.push(format!("itemActions.{id}.confirm: must be the question to ask"));
            }
        }
        for (i, p) in self.presets.iter().enumerate() {
            let at = format!("presets[{i}]");
            if !p.get("name").is_some_and(is_text) {
                out.push(format!("{at}: needs a \"name\""));
            }
            for key in ["description", "title"] {
                if p.get(key).is_some_and(|t| !is_text(t)) {
                    out.push(format!("{at}.{key}: {NOT_TEXT}"));
                }
            }
            if let Err(e) = self.variant_of(p.get("variant").and_then(Value::as_str), &Value::Null) {
                out.push(format!("{at}: {e}"));
            }
            let report = crate::schema::check(&self.config, p.get("config").unwrap_or(&Value::Null));
            out.extend(report.errors.iter().chain(&report.warnings).map(|e| format!("{at}: {e}")));
        }
        for (ch, name) in &self.labels {
            if !is_text(name) {
                out.push(format!("labels.{ch}: {NOT_TEXT}"));
            }
        }
        if let Some(share) = &self.share {
            for key in ["summary", "text"] {
                if share.get(key).is_some_and(|t| !is_text(t)) {
                    out.push(format!("share.{key}: {NOT_TEXT}"));
                }
            }
            if self.shares_text() && self.app_card("").is_none() {
                out.push("share.text: only a mini app with a widget shares full texts (from its own instance)".into());
            }
        }
        out
    }
}

/// Whether some key fits both patterns ("*" is at least one character): with a "*" each, when
/// one's text before it starts the other's and one's text after it ends the other's.
fn patterns_overlap(a: &str, b: &str) -> bool {
    match (a.split_once('*'), b.split_once('*')) {
        (None, None) => a == b,
        (Some(_), None) => key_matches(a, b),
        (None, Some(_)) => key_matches(b, a),
        (Some((p1, s1)), Some((p2, s2))) => (p1.starts_with(p2) || p2.starts_with(p1)) && (s1.ends_with(s2) || s2.ends_with(s1)),
    }
}

const NOT_TEXT: &str = "must be text, or { \"en\": \"...\", \"vi\": \"...\" } with one text per language";

/// A package's `name` or `description`: one text, or one per language (`{ "en": "Notes", "vi":
/// "Ghi chú" }`), as its presets' names and variants' labels may be. Read as text it is the one in
/// the language of Windows (lang.rs, which the shell's words follow too: `text()` in src/text.js),
/// else English, else the first; it goes out (Serialize) as that text, so every title and message
/// the host makes from it is in one language. The shell gets every language besides, for search
/// (`raw`, settings/mod.rs `shell_manifest`).
#[derive(Debug, Clone, PartialEq)]
pub enum Text {
    One(String),
    /// Language code (`en`, `vi`) -> its text, none empty.
    Per(std::collections::BTreeMap<String, String>),
}

impl Text {
    /// The text in Vietnamese when `vi` and there is one, else in English, else the first.
    pub fn pick(&self, vi: bool) -> &str {
        match self {
            Text::One(s) => s,
            Text::Per(m) => vi.then(|| m.get("vi")).flatten().or_else(|| m.get("en")).or_else(|| m.values().next()).map_or("", String::as_str),
        }
    }

    /// Each language's text (one, for a plain string).
    pub fn all(&self) -> Vec<&str> {
        match self {
            Text::One(s) => vec![s.as_str()],
            Text::Per(m) => m.values().map(String::as_str).collect(),
        }
    }

    /// As the manifest wrote it, for the shell to search in every language.
    pub fn raw(&self) -> Value {
        match self {
            Text::One(s) => Value::from(s.as_str()),
            Text::Per(m) => Value::Object(m.iter().map(|(k, v)| (k.clone(), Value::from(v.as_str()))).collect()),
        }
    }

    /// Reads `key` of a manifest, saying which one is wrong.
    fn read<'de, D: serde::Deserializer<'de>>(d: D, key: &str) -> Result<Self, D::Error> {
        use serde::de::Error;
        match Value::deserialize(d)? {
            Value::String(s) => Ok(Text::One(s)),
            v @ Value::Object(_) if is_text(&v) => {
                let Value::Object(o) = v else { unreachable!() };
                Ok(Text::Per(o.into_iter().map(|(k, t)| (k, t.as_str().unwrap_or_default().to_string())).collect()))
            }
            _ => Err(D::Error::custom(format!("{key}: {NOT_TEXT}"))),
        }
    }
}

impl std::ops::Deref for Text {
    type Target = str;
    fn deref(&self) -> &str {
        self.pick(crate::lang::vietnamese())
    }
}

impl std::fmt::Display for Text {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self)
    }
}

impl Serialize for Text {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self)
    }
}

impl Default for Text {
    fn default() -> Self {
        Text::One(String::new())
    }
}

fn read_name<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Text, D::Error> {
    Text::read(d, "name")
}

fn read_description<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Text, D::Error> {
    Text::read(d, "description")
}

fn read_summary<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Text>, D::Error> {
    Text::read(d, "summary").map(Some)
}

/// The longest `summary`, in characters of each language: two lines of a card at most.
pub const SUMMARY_MAX: usize = 90;
/// The most `screenshots` a package shows.
pub const MAX_SCREENSHOTS: usize = 8;

/// A screenshot as `screenshots` takes it: a picture inside the package, its caption text.
fn screenshot_ok(s: &Value) -> bool {
    let src = s.get("src").and_then(Value::as_str).unwrap_or_default();
    let picture = [".webp", ".png", ".jpg", ".jpeg"].iter().any(|e| src.to_ascii_lowercase().ends_with(e));
    picture && !src.starts_with(['/', '\\']) && !src.contains(':') && !src.split(['/', '\\']).any(|p| p == "..") && s.get("caption").is_none_or(is_text)
}

/// Text the shell shows: a string, or one per language (`{ "en": "Today", "vi": "Hôm nay" }`),
/// which the shell picks from by the system language (`text()` in src/form.js).
fn is_text(v: &Value) -> bool {
    match v {
        Value::String(s) => !s.is_empty(),
        Value::Object(o) => !o.is_empty() && o.values().all(|t| t.as_str().is_some_and(|s| !s.is_empty())),
        _ => false,
    }
}

fn default_entry() -> String {
    "index.html".into()
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Permissions {
    /// Allowed hosts. `*.example.com` matches subdomains; `$config.<path>` takes
    /// the hosts of the URLs found at that path of the widget's config.
    #[serde(default)]
    pub net: Vec<String>,
    #[serde(default, rename = "net.lan")]
    pub net_lan: bool,
    #[serde(default)]
    pub storage: bool,
    #[serde(default)]
    pub system: bool,
    #[serde(default)]
    pub notify: bool,
    /// How many keys are pressed, in any app; never which keys.
    #[serde(default)]
    pub keys: bool,
    /// May show labels in the tray icon and overlay pills, when named in `label.tray` / `label.pills`.
    #[serde(default)]
    pub label: bool,
    #[serde(default, rename = "ai.usage")]
    pub ai_usage: Vec<String>,
    /// May put text on the clipboard (host.clipboard.write). Copy in the item menu needs nothing.
    #[serde(default)]
    pub clipboard: bool,
    /// The Authenticator's accounts and their one-time codes (host.otp, svc/otp.rs): only for the
    /// one that comes with Glyx (perm.rs `check_otp`).
    #[serde(default)]
    pub otp: bool,
    /// The network watch (host.netinfo, svc/netwatch): when the line broke and how each hour went;
    /// only for the Network app that comes with Glyx (perm.rs `check_netinfo`).
    #[serde(default)]
    pub netinfo: bool,
    /// Git in the repositories the user added (host.git, svc/git): runs the `git` program, so
    /// only for the Git app that comes with Glyx (perm.rs `check_git`).
    #[serde(default)]
    pub git: bool,
    /// Send on the LAN (host.lan, svc/lan_drop, docs/lan-drop.md §6.2): the scopes it asks for,
    /// of `peers`, `messages`, `files`. Each one the user can take back (access.rs), and what it
    /// does with them is logged there; an unknown scope is said to the author and never granted.
    #[serde(default)]
    pub lan: Vec<String>,
    /// A lock of its own, opened with Windows Hello (host.lock, svc/lock): only for Glyx's own
    /// apps for now (perm.rs `check_lock`).
    #[serde(default)]
    pub lock: bool,
    /// May see what is playing in any app (Windows media controls: app, title, artist, cover,
    /// position) and play, pause or skip it (host.media).
    #[serde(default)]
    pub media: bool,
    /// Hosts the page may show images from besides those in `net` (written the same way, but
    /// no `$config.`), or `"*"` for any https site, e.g. thumbnails of the feeds a user adds.
    /// An image is a request too, so without this a page could send what it read anywhere.
    #[serde(default)]
    pub images: Vec<String>,
    /// Video providers whose player the shell may draw over the widget's page (host.video), now
    /// only `"youtube"`. The player is the shell's frame, not the page's: a sandboxed page cannot
    /// run one, and the page never reaches the provider itself.
    #[serde(default)]
    pub video: Vec<String>,
    /// A pet may hear where the pointer is while it shows (host.on("cursor")), to look at
    /// it or run after it (docs/extension-kinds.md §4.4).
    #[serde(default)]
    pub cursor: bool,
    /// An assistant may read the summaries that widgets share (host.shared()), of the widgets the
    /// user turned on in Settings › Pet (docs/extension-kinds.md §4.5).
    #[serde(default)]
    pub share: bool,
    /// Commands of other packages it may run with text (host.commands.run), `"<plugin-id>/<command-id>"`,
    /// at most 16; checked in perm.rs, confirmed by the user without a gesture (docs/extension-kinds.md §5).
    #[serde(default)]
    pub commands: Vec<String>,
    /// Permissions this Glyx does not know (a typo, or one of a newer Glyx): never granted, and
    /// said to the author (`Manifest::check_extras`).
    #[serde(flatten, skip_serializing)]
    pub unknown: Map<String, Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RefreshSpec {
    pub default: String,
    #[serde(default)]
    pub min: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SizeSpec {
    #[serde(default)]
    pub min_height: Option<u32>,
    #[serde(default)]
    pub default_height: Option<u32>,
    /// Smallest and largest size on the dashboard grid, `"<cells>x<rows>"` (docs/grid.md §4):
    /// the plugin lays itself out without scrolling anywhere in between. A variant may set its
    /// own in `variants.<name>.size`.
    #[serde(default)]
    pub min: Option<String>,
    #[serde(default)]
    pub max: Option<String>,
    /// Size a new widget starts at, `"<cells>x<rows>"`. A widget that fits itself (`adaptive`)
    /// and has no rows set is no taller than this, and pages the rest.
    #[serde(default)]
    pub default: Option<String>,
    /// The size-tier shapes the plugin has a layout for, `"<cells>x<rows>"` (docs/widget-sizes.md
    /// §3): offered by the size picker, and `min` / `max` default to the box around them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub shapes: Vec<String>,
    /// The plugin fits itself into any height from `min` up (fewer items, a smaller layout).
    /// Without it the host never makes the widget shorter than its content, so nothing is cut.
    #[serde(default)]
    pub adaptive: bool,
    /// How much it matters that all of it shows, 1–3 (docs/ui/free-grid-layout.md): 3 for a
    /// clock face or a month, 1 for a list that may show fewer items. Smart layout gives up
    /// content where this is lowest. Not set: 2.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub priority: Option<u8>,
    /// Its three main layouts among `shapes` (docs/widget-sizes.md §3.6): `standard`, all it has
    /// to show; `medium`, enough of it; `minimal`, the least, to fill a small gap. The size
    /// pickers offer these first. A variant may name its own in `variants.<name>.size.layouts`.
    #[serde(default, skip_serializing_if = "Map::is_empty")]
    pub layouts: Map<String, Value>,
}

/// The names `size.layouts` takes, from the most shown to the least.
pub const LAYOUTS: [&str; 3] = ["standard", "medium", "minimal"];

/// Kinds of a declared action (docs/widget-architecture.md §5.2).
pub const ACTION_KINDS: [&str; 5] = ["button", "toggle", "choice", "pager", "tabs"];

/// Grid size limits when a manifest gives none: the narrowest widget, two rows, the whole grid.
pub const MIN_SIZE: (u32, u32) = (5, 2);
pub const MAX_SIZE: (u32, u32) = (24, 60);

/// `"6x4"` -> (6, 4): cells of the 24-column grid and rows, each within the grid's limits.
pub fn grid_size(s: &str) -> Option<(u32, u32)> {
    let (c, r) = s.split_once('x')?;
    let (c, r) = (c.trim().parse().ok()?, r.trim().parse().ok()?);
    ((1..=MAX_SIZE.0).contains(&c) && (MIN_SIZE.1..=MAX_SIZE.1).contains(&r)).then_some((c, r))
}

/// A shape of the size tiers (docs/widget-sizes.md §3): 3, 6, 12 or 24 cells wide and 2, 4, 8
/// or 16 rows tall, where 3 cells is only 2 or 4 rows tall; and the half tiers 6x6 and 12x6 (§3.5).
pub fn tier_shape(s: &str) -> Option<(u32, u32)> {
    let (c, r) = grid_size(s)?;
    let tier = [3, 6, 12, 24].contains(&c) && [2, 4, 8, 16].contains(&r) && !(c == 3 && r > 4);
    (tier || matches!((c, r), (6 | 12, 6))).then_some((c, r))
}

/// An installed package. Cheap to clone: every `plugin_call` takes its own (state.rs `resolve`),
/// and the manifest, with its config schema, actions, variants and states, is shared.
#[derive(Debug, Clone)]
pub struct Plugin {
    pub manifest: Arc<Manifest>,
    pub dir: PathBuf,
}

impl Plugin {
    pub fn new(manifest: Manifest, dir: PathBuf) -> Self {
        Self { manifest: Arc::new(manifest), dir }
    }

    /// The manifest to change, for a test that makes one package out of another.
    #[cfg(test)]
    pub fn manifest_mut(&mut self) -> &mut Manifest {
        let m = Arc::make_mut(&mut self.manifest);
        m.decls = OnceLock::new();
        m
    }

    /// Instance config = schema defaults overlaid with the user's values.
    pub fn resolve_config(&self, user: &Value) -> Value {
        let mut out = Map::new();
        for (key, spec) in &self.manifest.config {
            if let Some(d) = spec.get("default") {
                out.insert(key.clone(), d.clone());
            }
        }
        if let Value::Object(map) = user {
            for (k, v) in map {
                out.insert(k.clone(), v.clone());
            }
        }
        Value::Object(out)
    }
}

/// The states of a plugin that is not installed, from the declarations its data file kept
/// (`@meta.decl`) or a bundle carries (docs/widget-data.md §8.8), checked as a manifest's are.
pub fn decls_from_raw(plugin: &str, raw: &Value) -> Vec<Decl> {
    let state = raw.as_object().cloned().unwrap_or_default();
    let manifest = serde_json::json!({ "id": plugin, "name": plugin, "version": "0", "apiVersion": API_VERSION, "permissions": { "storage": true }, "state": state });
    // Not a plugin's own declaration: no version of it to note.
    let decls = serde_json::from_value::<Manifest>(manifest).map(|m| m.states().0).unwrap_or_default();
    decls.into_iter().map(|d| Decl { plugin: String::new(), ..d }).collect()
}

pub fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id.contains('.')
        && !id.starts_with('.')
        && !id.ends_with('.')
        && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '-')
}

/// Scans a plugin folder. Each sub-folder named after its plugin id holds a manifest.json.
pub fn discover(root: &Path, builtin: bool, out: &mut HashMap<String, Plugin>, warnings: &mut Vec<String>) {
    let Ok(entries) = std::fs::read_dir(root) else {
        warnings.push(format!("Plugin folder not found: {}", root.display()));
        return;
    };
    for entry in entries.flatten() {
        let dir = entry.path();
        // `.<id>.installing` and `.<id>.old` are left by an install that was cut short (import::install).
        if !dir.is_dir() || entry.file_name().to_string_lossy().starts_with('.') {
            continue;
        }
        match read_manifest(&dir) {
            Ok(m) => {
                let folder = entry.file_name().to_string_lossy().into_owned();
                if m.id != folder {
                    warnings.push(format!("{folder}: manifest id \"{}\" does not match folder name", m.id));
                } else if !valid_id(&m.id) {
                    warnings.push(format!("{folder}: invalid plugin id"));
                } else if m.id.starts_with("glyx.") && !builtin {
                    warnings.push(format!("{folder}: the glyx.* namespace is reserved for built-in plugins"));
                } else if !(1..=API_VERSION).contains(&m.api_version) {
                    warnings.push(format!("{folder}: needs plugin API {}; this Glyx supports up to {API_VERSION}", m.api_version));
                } else if let Some(why) = m.incompatible() {
                    warnings.push(format!("{folder}: {why}"));
                } else if let Some(e) = m.check_contributes().into_iter().next() {
                    warnings.push(format!("{folder}: manifest {e}"));
                } else if let Some(missing) = m.entries().into_iter().find(|e| !dir.join(e).is_file()) {
                    warnings.push(format!("{folder}: its page {missing} is missing"));
                } else {
                    // A skin whose CSS does not pass is said here; the shell refuses it too (skin_css.rs theme_css).
                    for t in m.themes() {
                        let (Some(id), Some(css)) = (t.get("id").and_then(Value::as_str), t.get("css").and_then(Value::as_str)) else { continue };
                        let text = std::fs::read_to_string(dir.join(css)).unwrap_or_default();
                        if let Err(e) = crate::skin_css::check(&text, &format!("{}/{id}", m.id), &m.id, "", &|f| dir.join(f).is_file()) {
                            warnings.push(format!("{folder}: skin {id}: {e}"));
                        }
                    }
                    warnings.extend(crate::schema::check_schema(&m.config).into_iter().map(|w| format!("{folder}: manifest {w}")));
                    warnings.extend(m.check_extras().into_iter().map(|w| format!("{folder}: manifest {w}")));
                    let shots = m.screenshots().into_iter().filter_map(|s| s["src"].as_str()).filter(|f| !dir.join(f).is_file()).map(|f| format!("{folder}: screenshot {f} is missing"));
                    warnings.extend(shots.collect::<Vec<_>>());
                    out.insert(m.id.clone(), Plugin::new(m, dir));
                }
            }
            Err(e) => warnings.push(e),
        }
    }
}

fn read_manifest(dir: &Path) -> Result<Manifest, String> {
    let path = dir.join("manifest.json");
    let text = std::fs::read_to_string(&path).map_err(|e| format!("{}: {e}", path.display()))?;
    let mut m: Manifest = serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))?;
    m.prepare();
    Ok(m)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids() {
        assert!(valid_id("glyx.rss"));
        assert!(valid_id("community.hacker-news"));
        assert!(!valid_id("rss"));
        assert!(!valid_id("Glyx.RSS"));
        assert!(!valid_id("../evil"));
        assert!(!valid_id(".hidden"));
    }

    #[test]
    fn packages_for_the_gallery_are_clean() {
        // packages/ (not built in): a pet, a service, a skin; each must load as it would once installed.
        let mut found = HashMap::new();
        let mut warnings = Vec::new();
        discover(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../packages"), false, &mut found, &mut warnings);
        assert!(warnings.is_empty(), "{warnings:#?}");
        assert_eq!(found["cleon.beagle"].manifest.kinds, ["pet"]);
        assert_eq!(found["cleon.uptime"].manifest.kinds, ["plugin"]);
        assert_eq!(found["cleon.dusk"].manifest.kinds, ["theme"]);
        assert_eq!(found["cleon.dusk"].manifest.skins()[0]["id"], "cleon.dusk/dusk");
    }

    #[test]
    fn builtin_manifests_are_clean() {
        let mut found = HashMap::new();
        let mut warnings = Vec::new();
        discover(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../plugins"), true, &mut found, &mut warnings);
        assert!(warnings.is_empty(), "{warnings:#?}");
        assert!(found.contains_key("glyx.clock"));
    }

    #[test]
    fn unknown_keys_and_permissions_are_said() {
        let m: Manifest = serde_json::from_value(serde_json::json!({ "id": "cleon.x", "name": "X", "version": "1", "apiVersion": 3,
            "author": "Cleon", "licence": "MIT", "permissions": { "storage": true, "netlan": true } })).unwrap();
        let w = m.check_extras();
        assert!(w.iter().any(|w| w.starts_with("licence: unknown key")), "{w:?}");
        assert!(w.iter().any(|w| w.starts_with("permissions.netlan: unknown permission")), "{w:?}");
        assert!(!w.iter().any(|w| w.starts_with("author")), "metadata is not unknown: {w:?}");
        assert!(m.permissions.storage && !m.permissions.net_lan);
        // Not sent anywhere with the manifest.
        let out = serde_json::to_value(&m).unwrap();
        assert!(out.get("licence").is_none() && out["permissions"].get("netlan").is_none());
    }

    #[test]
    fn a_name_is_text_or_one_per_language() {
        let read = |name: Value, description: Value| serde_json::from_value::<Manifest>(serde_json::json!({ "id": "cleon.x", "name": name, "description": description, "version": "1", "apiVersion": 3 }));
        let m = read(serde_json::json!({ "en": "Notes", "vi": "Ghi chú" }), serde_json::json!({ "en": "Quick notes", "vi": "Ghi nhanh" })).unwrap();
        assert_eq!((m.name.pick(true), m.name.pick(false)), ("Ghi chú", "Notes"));
        assert_eq!(m.description.pick(true), "Ghi nhanh");
        // Out as one text, in the language of Windows; the shell gets every language besides.
        let out = m.for_shell();
        assert_eq!(out["name"], serde_json::json!(&*m.name));
        assert_eq!(out["texts"]["name"], serde_json::json!({ "en": "Notes", "vi": "Ghi chú" }));
        assert_eq!(out["texts"]["description"]["vi"], "Ghi nhanh");
        // A language with no text of its own takes English, else the first there is.
        let fr = read(serde_json::json!({ "fr": "Carnet" }), Value::Null);
        assert!(fr.is_err(), "a description of null is not text");
        let fr = serde_json::from_value::<Manifest>(serde_json::json!({ "id": "cleon.x", "name": { "fr": "Carnet" }, "version": "1", "apiVersion": 3 })).unwrap();
        assert_eq!((fr.name.pick(true), fr.description.pick(true)), ("Carnet", ""));
        // A summary is the same kind of text, in a card's room.
        let short = |summary: Value| serde_json::from_value::<Manifest>(serde_json::json!({ "id": "cleon.x", "name": "X", "summary": summary, "version": "1", "apiVersion": 3 }));
        let s = short(serde_json::json!({ "en": "Quick notes", "vi": "Ghi nhanh" })).unwrap();
        assert_eq!((s.summary.as_ref().unwrap().pick(true), s.for_shell()["texts"]["summary"]["en"].clone()), ("Ghi nhanh", serde_json::json!("Quick notes")));
        assert!(s.check_extras().is_empty() && m.summary.is_none() && m.for_shell()["texts"]["summary"].is_null());
        let long = short(serde_json::json!({ "en": "Short", "vi": "x".repeat(SUMMARY_MAX + 1) })).unwrap();
        assert!(long.check_extras().iter().any(|w| w.starts_with("summary: at most 90")), "{:?}", long.check_extras());
        assert!(short(serde_json::json!(["Notes"])).unwrap_err().to_string().starts_with("summary:"));
        // Screenshots: pictures in the package, the others said and left out.
        let shots = serde_json::from_value::<Manifest>(serde_json::json!({ "id": "cleon.x", "name": "X", "version": "1", "apiVersion": 3, "screenshots": [
            { "src": "shots/a.webp", "caption": { "en": "Month", "vi": "Tháng" } }, { "src": "../x.png" }, { "src": "C:/x.png" }, { "src": "a.exe" }, { "src": "b.png", "caption": 3 }] })).unwrap();
        assert_eq!(shots.for_shell()["screenshots"], serde_json::json!([{ "src": "shots/a.webp", "caption": { "en": "Month", "vi": "Tháng" } }]));
        assert_eq!(shots.check_extras().iter().filter(|w| w.starts_with("screenshots[")).count(), 4, "{:?}", shots.check_extras());
        let one = read(serde_json::json!("Notes"), serde_json::json!("Quick notes")).unwrap();
        assert_eq!((one.name.pick(true), one.for_shell()["texts"]["name"].clone()), ("Notes", serde_json::json!("Notes")));
        // Anything else refuses the manifest, saying which key.
        for (name, description, key) in [
            (serde_json::json!({ "en": "" }), serde_json::json!(""), "name:"),
            (serde_json::json!({}), serde_json::json!(""), "name:"),
            (serde_json::json!(5), serde_json::json!(""), "name:"),
            (serde_json::json!("Notes"), serde_json::json!({ "vi": 1 }), "description:"),
        ] {
            let e = read(name, description).unwrap_err().to_string();
            assert!(e.starts_with(key) && e.contains("\"en\""), "{e}");
        }
    }

    #[test]
    fn min_glyx_marks_a_package_incompatible() {
        let m = |min: &str| -> Manifest { serde_json::from_value(serde_json::json!({ "id": "cleon.x", "name": "X", "version": "1", "apiVersion": 3, "minGlyx": min })).unwrap() };
        assert!(m("1.0.0").incompatible_with("1.0.0").is_none());
        assert!(m("0.9").incompatible_with("1.0.0").is_none());
        let why = m("1.2.0").incompatible_with("1.0.0").unwrap();
        assert!(why.contains("needs Glyx 1.2.0 or later") && why.contains("1.0.0"), "{why}");
        assert!(m("1.0.1-beta").incompatible_with("1.0.0").is_some());
        assert!(m("1.0.0").check_extras().is_empty());
        // One that is not a version is said to the author and does not block.
        let bad = m("soon");
        assert!(bad.incompatible_with("1.0.0").is_none());
        assert!(bad.check_extras().iter().any(|w| w.starts_with("minGlyx:")));
        let none: Manifest = serde_json::from_value(serde_json::json!({ "id": "cleon.x", "name": "X", "version": "1", "apiVersion": 3 })).unwrap();
        assert!(none.incompatible().is_none());
    }

    #[test]
    fn orders_versions() {
        use std::cmp::Ordering::*;
        assert_eq!(cmp_version("1.10.0", "1.2.0"), Greater);
        assert_eq!(cmp_version("1.2", "1.2.0"), Equal);
        assert_eq!(cmp_version("v2.0.0", "1.9.9"), Greater);
        assert_eq!(cmp_version("1.2.0-beta", "1.2.0"), Less);
        assert_eq!(cmp_version("1.2.0-alpha", "1.2.0-beta"), Less);
        assert_eq!(cmp_version("1.2.0+build.5", "1.2.0"), Equal);
    }

    /// `share.text` (full texts the user marks) is a mini app's, shared from its own instance only.
    #[test]
    fn share_text_is_an_apps_own() {
        let m = |share: Value, app: bool| -> Manifest {
            let mut v = serde_json::json!({ "id": "glyx.test", "name": "Test", "version": "1", "apiVersion": 3, "share": share });
            if app {
                v["contributes"] = serde_json::json!({ "apps": [{ "id": "t", "widget": {}, "screen": { "entry": "index.html" } }] });
            }
            serde_json::from_value(v).unwrap()
        };
        let notes = m(serde_json::json!({ "summary": "Notes", "text": { "en": "Notes you mark", "vi": "Ghi chú bạn đánh dấu" } }), true);
        assert!(notes.check_extras().is_empty(), "{:?}", notes.check_extras());
        assert!(notes.shares_text());
        assert!(notes.card_shares(true), "its own instance shares");
        assert!(!notes.card_shares(false), "a card of it on a page never does");
        let todo = m(serde_json::json!({ "summary": "Tasks" }), false);
        assert!(!todo.shares_text() && todo.card_shares(false) && todo.card_shares(true));
        let none: Manifest = serde_json::from_value(serde_json::json!({ "id": "glyx.test", "name": "Test", "version": "1", "apiVersion": 2 })).unwrap();
        assert!(!none.card_shares(true) && !none.card_shares(false));
        assert_eq!(m(serde_json::json!({ "summary": "Tasks", "text": "Tasks in full" }), false).check_extras(), ["share.text: only a mini app with a widget shares full texts (from its own instance)"]);
        assert_eq!(m(serde_json::json!({ "summary": 3, "text": "" }), true).check_extras(), [format!("share.summary: {NOT_TEXT}"), format!("share.text: {NOT_TEXT}")]);
    }

    #[test]
    fn actions() {
        let m: Manifest = serde_json::from_value(serde_json::json!({
            "id": "glyx.test", "name": "Test", "version": "1", "apiVersion": 2,
            "config": { "range": { "type": "string" } },
            "variants": { "list": { "label": "List" }, "cards": { "label": "Cards" } },
            "actions": {
                "range": { "kind": "choice", "label": "Range", "config": "range", "options": { "1d": "1D" } },
                "layout": { "kind": "choice", "label": "Layout", "variant": true, "options": { "list": "List", "grid": "Grid" } },
                "go": { "kind": "slider", "label": "Go" },
                "pick": { "kind": "tabs", "label": "Pick", "config": "nope" }
            }
        }))
        .unwrap();
        assert_eq!(m.check_extras(), [
            "actions.layout.options: \"grid\" is not a variant of this plugin",
            "actions.go.kind: must be one of button, toggle, choice, pager, tabs (got \"slider\")",
            "actions.pick: a tabs needs \"options\"",
            "actions.pick.config: \"nope\" is not an option of this plugin",
        ]);
    }

    #[test]
    fn translated_text() {
        let m: Manifest = serde_json::from_value(serde_json::json!({
            "id": "glyx.test", "name": "Test", "version": "1", "apiVersion": 2,
            "variants": { "list": { "label": { "en": "List", "vi": "Danh sách" }, "description": { "en": "" } } },
            "actions": {
                "today": { "kind": "button", "label": { "en": "Today", "vi": "Hôm nay" } },
                "range": { "kind": "tabs", "label": "Range", "options": { "d": { "en": "Day", "vi": "Ngày" }, "w": 7 } },
                "bad": { "kind": "button", "label": {} }
            },
            "itemActions": { "done": { "label": { "en": "Done", "vi": "Xong" }, "confirm": { "en": "Sure?", "vi": 1 } } },
            "presets": [{ "name": { "en": "Daily", "vi": "Hằng ngày" }, "title": { "en": "Today", "vi": "Hôm nay" } }, { "name": {} }],
            "labels": { "": { "en": "Word", "vi": "Từ" }, "x": ["Word"] }
        }))
        .unwrap();
        assert_eq!(m.check_extras(), [
            "variants.list.description: must be text, or { \"en\": \"...\", \"vi\": \"...\" } with one text per language",
            "actions.range.options.w: must be text, or { \"en\": \"...\", \"vi\": \"...\" } with one text per language",
            "actions.bad: needs a \"label\"",
            "itemActions.done.confirm: must be the question to ask",
            "presets[1]: needs a \"name\"",
            "labels.x: must be text, or { \"en\": \"...\", \"vi\": \"...\" } with one text per language",
        ]);
    }

    #[test]
    fn shapes() {
        assert_eq!(tier_shape("3x2"), Some((3, 2)));
        assert_eq!(tier_shape("24x16"), Some((24, 16)));
        assert_eq!(tier_shape("3x8"), None);
        assert_eq!(tier_shape("8x4"), None);
        // The half tiers.
        assert_eq!(tier_shape("6x6"), Some((6, 6)));
        assert_eq!(tier_shape("12x6"), Some((12, 6)));
        assert_eq!(tier_shape("3x6"), None);
        assert_eq!(tier_shape("24x6"), None);
        let m: Manifest = serde_json::from_value(serde_json::json!({
            "id": "glyx.test", "name": "Test", "version": "1", "apiVersion": 1,
            "size": { "shapes": ["3x2", "6x4", "12x8"] },
            "variants": {
                "a": { "label": "A" },
                "b": { "label": "B", "size": { "shapes": ["6x8", "7x3"] } },
                "c": { "label": "C", "size": { "max": "24x16" } }
            }
        }))
        .unwrap();
        // Limits are the box around the shapes, unless min / max are given.
        assert_eq!(m.size_limits(Some("a")), ((3, 2), (12, 8)));
        assert_eq!(m.size_limits(Some("b")), ((6, 8), (6, 8)));
        assert_eq!(m.size_limits(Some("c")), ((3, 2), (24, 16)));
        assert_eq!(m.shapes(Some("b")), [(6, 8)]);
        assert_eq!(m.check_extras(), ["variants.b.size.shapes: \"7x3\" is not a size-tier shape (3, 6, 12 or 24 cells by 2, 4, 8 or 16 rows; 3 cells only 2 or 4 rows tall; also 6x6 and 12x6)"]);
    }

    #[test]
    fn video_providers() {
        let m = |video: serde_json::Value| -> Manifest {
            serde_json::from_value(serde_json::json!({ "id": "glyx.test", "name": "Test", "version": "1", "apiVersion": 2, "permissions": { "video": video } })).unwrap()
        };
        assert!(m(serde_json::json!(["youtube"])).check_extras().is_empty());
        assert_eq!(m(serde_json::json!(["youtube", "vimeo"])).check_extras(), ["permissions.video: \"vimeo\" is not a video provider (\"youtube\")"]);
        // Other packages' commands it may run (perm.rs command_errors).
        let cmds = |c: serde_json::Value| -> Vec<String> {
            let m: Manifest = serde_json::from_value(serde_json::json!({ "id": "glyx.test", "name": "Test", "version": "1", "apiVersion": 3, "permissions": { "commands": c } })).unwrap();
            m.check_extras()
        };
        assert!(cmds(serde_json::json!(["glyx.todo/add"])).is_empty());
        assert_eq!(cmds(serde_json::json!(["todo"])), ["permissions.commands: \"todo\" is not \"<plugin-id>/<command-id>\""]);
    }

    #[test]
    fn layouts_are_among_the_shapes() {
        let m: Manifest = serde_json::from_value(serde_json::json!({
            "id": "glyx.test", "name": "Test", "version": "1", "apiVersion": 1,
            "size": { "shapes": ["3x2", "6x4", "6x8"], "layouts": { "standard": "6x8", "medium": "6x4", "minimal": "3x2" } },
            "variants": {
                "a": { "label": "A", "size": { "shapes": ["12x4"], "layouts": { "standard": "12x4", "minimal": "6x2", "big": "12x4" } } }
            }
        }))
        .unwrap();
        assert_eq!(m.size.layouts.get("medium"), Some(&serde_json::json!("6x4")));
        assert_eq!(m.check_extras(), [
            "variants.a.size.layouts.minimal: \"6x2\" is not one of its shapes",
            "variants.a.size.layouts.big: must be one of standard, medium, minimal",
        ]);
    }

    #[test]
    fn widget_cannot_change_its_hosts_or_secrets() {
        let mut m: Manifest = serde_json::from_value(serde_json::json!({
            "id": "me.ha", "name": "Home", "version": "1", "apiVersion": 2, "kind": "data",
            "source": { "url": "{base}/api/states", "headers": { "Authorization": "Bearer {token}" } },
            "collection": { "items": "$", "title": "{name}" },
            "config": {
                "base": { "type": "url", "quick": true },
                "token": { "type": "secret", "quick": true },
                "count": { "type": "number", "quick": true }
            },
            "actions": {
                "where": { "kind": "choice", "label": "Where", "config": "base", "options": { "https://a.example": "A" } },
                "many": { "kind": "choice", "label": "Many", "config": "count", "options": { "5": "5" } }
            }
        }))
        .unwrap();
        m.prepare();
        assert!(m.locked_option("base") && m.locked_option("token") && !m.locked_option("count"));
        assert_eq!(m.check_extras(), [
            "config.base.quick: a secret or an option naming the hosts the widget reaches cannot be quick",
            "config.token.quick: a secret or an option naming the hosts the widget reaches cannot be quick",
            "actions.where.config: \"base\" is a secret or names the hosts the widget reaches, so only Settings changes it",
        ]);
        let shell = m.shell_actions();
        assert!(shell["where"].get("config").is_none());
        assert_eq!(shell["many"]["config"], "count");
    }

    fn with_state(storage: bool, state: Value) -> Manifest {
        serde_json::from_value(serde_json::json!({
            "id": "acme.words", "name": "Words", "version": "1", "apiVersion": 2,
            "permissions": { "storage": storage }, "state": state,
        }))
        .unwrap()
    }

    #[test]
    fn manifest_tables() {
        let fields = serde_json::json!({ "symbol": { "type": "string", "required": true }, "qty": { "type": "number", "min": 0 }, "date": { "type": "date" } });
        let m = with_state(true, serde_json::json!({
            "txns": { "scope": "plugin", "kind": "user", "shape": "table", "fields": fields, "label": "Transactions" },
            "nofields": { "scope": "plugin", "kind": "user", "shape": "table" },
            "own": { "scope": "widget", "kind": "user", "shape": "table", "fields": fields },
            "cached": { "scope": "plugin", "kind": "cache", "shape": "table", "fields": fields },
            "badfield": { "scope": "plugin", "kind": "user", "shape": "table", "fields": { "id": { "type": "string" }, "pw": { "type": "secret" } } },
            "notable": { "scope": "plugin", "kind": "user", "shape": "map", "fields": fields },
        }));
        let (decls, warnings) = m.states();
        assert_eq!(decls.iter().map(|d| d.name.as_str()).collect::<Vec<_>>(), ["txns"]);
        // Stored and merged as a map, its fields kept, its declaration as written.
        assert_eq!((decls[0].shape, decls[0].is_table(), decls[0].raw["shape"].as_str()), (Shape::Map, true, Some("table")));
        assert_eq!(decls[0].fields.as_ref().map(|f| f.len()), Some(3));
        assert_eq!(warnings, [
            "state \"nofields\": a table needs \"fields\", an object of the fields of a row",
            "state \"own\": a table is shared by the plugin's widgets (scope \"plugin\")",
            "state \"cached\": a table is kind \"user\" or \"state\"",
            "state \"badfield\".fields.id: a field's name is a letter a–z, then up to 31 letters, digits or _, and not \"id\"",
            "state \"badfield\".fields.pw: type \"secret\" cannot be a field of a table (use one of string, number, boolean, enum, enum[], string[], url, duration, color, timezone, date)",
            "state \"notable\": \"fields\" needs shape table",
        ]);
        // A plugin no longer installed: its table read back from what its data kept.
        let back = decls_from_raw("acme.x", &serde_json::json!({ "txns": decls[0].raw.clone() }));
        assert!(back[0].is_table());
    }

    #[test]
    fn manifest_state_rules() {
        let m = with_state(true, serde_json::json!({
            "known": { "scope": "plugin", "kind": "user", "shape": "set", "key": "known:*", "version": 2,
                       "label": { "en": "Known words", "vi": "Từ đã thuộc" }, "count": { "en": "{n} words known", "vi": "{n} từ đã thuộc" } },
            "hidden": { "scope": "plugin", "kind": "state", "shape": "map", "maxAge": "30d", "max": 400, "keepMax": "date" },
            "at": { "scope": "widget", "kind": "state", "key": "at:*" },
            "history": { "scope": "widget", "kind": "cache", "shape": "list", "max": 30 },
            "Bad": { "scope": "plugin", "kind": "state" },
            "noKind": { "scope": "plugin" },
            "odd": { "scope": "page", "kind": "state", "shape": "tree" },
            "keys": { "scope": "plugin", "kind": "state", "key": "@x*y*" },
            // 70 characters but 140 bytes: no key it makes would pass bridge.rs.
            "wide": { "scope": "plugin", "kind": "state", "key": "đ".repeat(70) },
            "age": { "scope": "plugin", "kind": "user", "shape": "map", "maxAge": "30s", "max": 0 },
            "flat": { "scope": "plugin", "kind": "state", "maxAge": "1d", "keepMax": "date", "version": 0 },
            "texts": { "scope": "plugin", "kind": "state", "label": "x".repeat(81), "count": "words", "copyOnDuplicate": 1, "extra": 1 },
            "known2": { "scope": "plugin", "kind": "state", "key": "known:en" },
            "near": { "scope": "plugin", "kind": "state", "key": "kn*" },
            "seen": { "scope": "widget", "kind": "state", "key": "at:x" },
            "list": "todo",
        }));
        let (decls, warnings) = m.states();
        assert_eq!(decls.iter().map(|d| d.name.as_str()).collect::<Vec<_>>(), ["known", "hidden", "at", "history"]);
        let known = &decls[0];
        assert_eq!((known.scope, known.kind, known.shape, known.key.as_deref(), known.version), (Scope::Plugin, Kind::User, Shape::Set, Some("known:*"), 2));
        assert!(known.matches("known:en") && !known.matches("known:") && !known.matches("learning:en"));
        assert_eq!((decls[1].max_age.map(|d| d.as_secs()), decls[1].max, decls[1].keep_max.as_deref()), (Some(30 * 86_400), Some(400), Some("date")));
        assert_eq!(decls[2].fixed_key(), None);
        assert_eq!(decls[3].fixed_key(), Some("history"));
        assert_eq!(warnings, [
            "state \"Bad\": name must be a letter a–z, then up to 31 letters, digits or _",
            "state \"noKind\": scope/kind is required (scope \"widget\" or \"plugin\", kind \"user\", \"state\" or \"cache\")",
            "state \"odd\": scope/kind is required (scope \"widget\" or \"plugin\", kind \"user\", \"state\" or \"cache\")",
            "state \"odd\": shape must be one of value, map, set, list, table",
            "state \"keys\": key must be 1–96 bytes, not start with \"@\", and have at most one \"*\"",
            "state \"wide\": key must be 1–96 bytes, not start with \"@\", and have at most one \"*\"",
            "state \"age\": maxAge must be a duration of at least 1m (e.g. \"30d\")",
            "state \"age\": max must be a whole number from 1 to 10000",
            "state \"age\": user data cannot expire (no maxAge for kind \"user\")",
            "state \"flat\": version must be a whole number from 1",
            "state \"flat\": maxAge and max need shape map, set or list",
            "state \"flat\": keepMax needs shape map and the name of a field",
            "state \"texts\": unknown field \"extra\"",
            "state \"texts\": copyOnDuplicate must be true or false",
            "state \"texts\".label: must be text of at most 80 characters, or { \"en\": \"...\", \"vi\": \"...\" }",
            "state \"texts\".count: must say where the number goes with {n}, e.g. \"{n} saved\"",
            "state \"list\": must be an object with \"scope\" and \"kind\"",
            "state \"known\" and \"known2\" overlap",
            "state \"known\" and \"near\" overlap",
            "state \"at\" and \"seen\" overlap",
        ]);
        // Patterns of another scope never overlap: a widget's keys are stored under @w/<id>/.
        let m = with_state(true, serde_json::json!({
            "a": { "scope": "plugin", "kind": "state", "key": "page" },
            "page": { "scope": "widget", "kind": "state" },
            "b": { "scope": "plugin", "kind": "state", "key": "x:*:y" },
            "c": { "scope": "plugin", "kind": "state", "key": "x:*:z" },
        }));
        assert_eq!(m.states().1, Vec::<String>::new());
        assert!(patterns_overlap("a:*", "a:b*") && patterns_overlap("*:en", "known:*") && !patterns_overlap("a:*:x", "b:*"));
    }

    #[test]
    fn state_needs_storage_permission() {
        let m = with_state(false, serde_json::json!({
            "known": { "scope": "plugin", "kind": "user" },
            "pos": { "scope": "widget", "kind": "state" },
            "shared": { "scope": "plugin", "kind": "cache" },
            "own": { "scope": "widget", "kind": "cache" },
        }));
        let (decls, warnings) = m.states();
        // Only a widget's own cache needs nothing, like host.cache.
        assert_eq!(decls.iter().map(|d| d.name.as_str()).collect::<Vec<_>>(), ["own"]);
        assert!(!decls[0].needs_storage());
        assert_eq!(warnings, [
            "state \"known\" needs the \"storage\" permission",
            "state \"pos\" needs the \"storage\" permission",
            "state \"shared\" needs the \"storage\" permission",
        ]);
        // At most 32 states.
        let many: Map<String, Value> = (0..34).map(|i| (format!("s{i}"), serde_json::json!({ "scope": "widget", "kind": "cache" }))).collect();
        let (decls, warnings) = with_state(false, Value::Object(many)).states();
        assert_eq!(decls.len(), 32);
        assert_eq!(warnings, ["state: at most 32 states; \"s32\" and those after it are left out"]);
    }

    #[test]
    fn formerly_ids() {
        let mut m = with_state(true, serde_json::json!({}));
        m.formerly = vec!["acme.old-words".into(), "other.words".into(), "acme.words".into(), "Bad".into()];
        assert_eq!(m.check_extras(), [
            "formerly: \"other.words\" is outside this plugin's namespace \"acme\"",
            "formerly: \"acme.words\" is not the id of another plugin",
            "formerly: \"Bad\" is not the id of another plugin",
        ]);
        // A built-in plugin may take over any id (glyx.ai-usage split in two).
        m.id = "glyx.words".into();
        m.formerly = vec!["glyx.ai-usage".into(), "acme.words".into()];
        assert!(m.check_extras().is_empty());
        assert_eq!(m.formerly_ids(), ["glyx.ai-usage", "acme.words"]);
    }

    #[test]
    fn obsolete_patterns() {
        let mut m = with_state(true, serde_json::json!({
            "seen": { "scope": "widget", "kind": "state", "key": "seen2" },
            "items": { "scope": "plugin", "kind": "user", "key": "todo:*" }
        }));
        m.obsolete = ["layout:*", "@w/*/seen", "@cache/*/stories", "*", "@w/*/at:*", "@meta", "todo:old", "@w/*/seen2"].map(String::from).into();
        let (ok, bad) = m.obsolete_patterns();
        assert_eq!(ok, ["layout:*", "@w/*/seen", "@cache/*/stories"]);
        assert_eq!(bad.len(), 5, "{bad:#?}");
        assert!(bad[3].contains("state \"items\"") && bad[4].contains("state \"seen\""));
    }

    #[test]
    fn data_widgets() {
        let mut m: Manifest = serde_json::from_value(serde_json::json!({
            "id": "me.gold", "name": "Gold", "version": "1", "apiVersion": 2, "kind": "data",
            "source": { "url": "https://api.example.com/gold?c={currency}", "every": "5m" },
            "glance": { "value": "$.price" }
        }))
        .unwrap();
        m.prepare();
        assert_eq!(m.permissions.net, ["api.example.com"]);
        assert_eq!(m.refresh.as_ref().map(|r| r.default.as_str()), Some("5m"));
        assert_eq!(m.obsolete, ["@cache/*/view"]);
        m.prepare();
        assert_eq!(m.obsolete_patterns().0, ["@cache/*/view"]);
        assert_eq!(m.size.default.as_deref(), Some("6x2"));
        assert!(m.check_extras().is_empty(), "{:?}", m.check_extras());
        let mut m: Manifest = serde_json::from_value(serde_json::json!({
            "id": "me.ha", "name": "Home", "version": "1", "apiVersion": 2, "kind": "data",
            "source": { "url": "{base}/api/states" }, "collection": { "items": "$" }
        }))
        .unwrap();
        m.prepare();
        assert_eq!(m.permissions.net, ["$config.base"]);
        assert_eq!(m.check_extras(), ["collection: needs \"items\" (e.g. \"$.list\") and \"title\" (e.g. \"{name}\")"]);
        m.collection = Some(serde_json::json!({ "items": "$", "title": "{name}" }));
        m.credit = Some(serde_json::json!({ "text": "Data by Example", "url": "javascript:alert(1)" }));
        assert_eq!(m.check_extras(), ["credit: needs \"text\", and \"url\" if any must be an http(s) address"]);
        m.credit = Some(serde_json::json!({ "text": "Data by Example", "url": "https://example.com" }));
        assert!(m.check_extras().is_empty(), "{:?}", m.check_extras());
    }

    fn with(contributes: serde_json::Value, api: u32) -> Manifest {
        let mut m: Manifest = serde_json::from_value(serde_json::json!({
            "id": "acme.x", "name": "X", "version": "1", "apiVersion": api, "contributes": contributes
        }))
        .unwrap();
        m.prepare();
        m
    }

    #[test]
    fn a_manifest_without_contributes_is_one_widget() {
        let mut m: Manifest = serde_json::from_value(serde_json::json!({ "id": "acme.x", "name": "X", "version": "1", "apiVersion": 2 })).unwrap();
        m.prepare();
        assert_eq!(m.kinds, ["widget"]);
        assert!(m.has_widget() && m.check_contributes().is_empty());
        assert_eq!(m.entries(), ["index.html"]);
        assert_eq!(serde_json::to_value(&m).unwrap()["kinds"], serde_json::json!(["widget"]));
    }

    #[test]
    fn contributes_says_what_a_package_brings() {
        let app = with(serde_json::json!({ "apps": [{ "id": "study", "widget": {}, "screen": { "entry": "study.html", "surfaces": ["page", "window"] } }], "commands": [{ "id": "review", "label": "Review" }] }), 3);
        assert_eq!(app.kinds, ["widget", "app", "plugin"]);
        assert!(app.check_contributes().is_empty(), "{:?}", app.check_contributes());
        assert_eq!(app.entries(), ["index.html", "study.html"]);
        let card = app.app_card("http://plugin.localhost").unwrap();
        assert_eq!(card["src"], "http://plugin.localhost/acme.x/study.html");
        assert_eq!(card["name"], "X");
        assert_eq!(card["route"], "all");
        assert_eq!(card["surfaces"], serde_json::json!(["page", "window"]));
        // A mini app with only its screen: no widget, so nothing to put on a page.
        let screen = with(serde_json::json!({ "apps": [{ "id": "tool", "screen": { "entry": "tool.html", "surfaces": ["window"] } }] }), 3);
        assert_eq!(screen.kinds, ["app"]);
        assert!(!screen.has_widget());
        assert_eq!(screen.entries(), ["tool.html"]);
        // Its screen is not a card's: no widget carries it.
        assert!(screen.app_card("http://plugin.localhost").is_none());
        let pet = with(serde_json::json!({ "pets": [{ "id": "beagle", "entry": "pet.html" }] }), 3);
        assert_eq!(pet.kinds, ["pet"]);
        assert!(pet.check_contributes().is_empty(), "{:?}", pet.check_contributes());
        assert_eq!(pet.entries(), ["pet.html"]);
    }

    #[test]
    fn contributes_that_this_glyx_cannot_host_refuses_the_package() {
        let errs = |m: Manifest| m.check_contributes().join(" | ");
        // Older API: an older Glyx would run it as a widget.
        assert!(errs(with(serde_json::json!({ "widgets": [{ "id": "card" }] }), 2)).contains("apiVersion"));
        assert!(errs(with(serde_json::json!({}), 3)).contains("brings nothing"));
        // A pet comes alone.
        let both = with(serde_json::json!({ "widgets": [{ "id": "card" }], "pets": [{ "id": "pup", "entry": "p.html" }] }), 3);
        assert!(errs(both).contains("without a widget"));
        // A pet or an assistant, not both; a preview is a picture.
        let pair = with(serde_json::json!({ "pets": [{ "id": "pup", "entry": "p.html" }], "assistants": [{ "id": "a", "entry": "a.html" }] }), 3);
        assert!(errs(pair).contains("not both"));
        assert!(errs(with(serde_json::json!({ "pets": [{ "id": "pup", "entry": "p.html", "preview": "pup.exe" }] }), 3)).contains("preview"));
        let shown = with(serde_json::json!({ "pets": [{ "id": "pup", "entry": "p.html", "preview": "pup.webp" }] }), 3);
        assert!(shown.check_contributes().is_empty());
        assert_eq!(shown.entries(), ["p.html", "pup.webp"]);
        // One widget per package, and screens on known surfaces.
        let two = with(serde_json::json!({ "widgets": [{ "id": "a" }], "apps": [{ "id": "b", "widget": {}, "screen": { "entry": "b.html", "surfaces": ["page"] } }] }), 3);
        assert!(errs(two).contains("one widget"));
        assert!(errs(with(serde_json::json!({ "apps": [{ "id": "b", "screen": { "entry": "b.html", "surfaces": ["desktop"] } }] }), 3)).contains("surfaces"));
        assert!(errs(with(serde_json::json!({ "apps": [{ "id": "b" }] }), 3)).contains("screen.entry"));
        assert!(errs(with(serde_json::json!({ "commands": [{ "id": "go" }, { "id": "go", "label": "Go" }] }), 3)).contains("used twice"));
        // A command's quick-capture prefix: only with input, one to three plain words.
        let prefixed = |prefix: serde_json::Value, input: bool| {
            let mut c = serde_json::json!({ "id": "capture", "label": "Capture", "prefix": prefix });
            if input {
                c["input"] = serde_json::json!({ "placeholder": "Text" });
            }
            errs(with(serde_json::json!({ "widgets": [{ "id": "card" }], "commands": [c] }), 3))
        };
        assert_eq!(prefixed(serde_json::json!(["note", "ghi"]), true), "");
        assert!(prefixed(serde_json::json!(["note"]), false).contains("commands[0].prefix: only a command that takes `input`"));
        for bad in [serde_json::json!(["No te"]), serde_json::json!(["x"]), serde_json::json!(["a", "bb", "cc", "dd"]), serde_json::json!(["ab", "cd", "ef", "gh"]), serde_json::json!([]), serde_json::json!("note"), serde_json::json!(["Note"]), serde_json::json!(["1ab"]), serde_json::json!(["abcdefghijklm"])] {
            assert!(prefixed(bad.clone(), true).contains("commands[0].prefix: one to three words"), "{bad}");
        }
        assert!(errs(with(serde_json::json!({ "widgets": [{ "id": "Bad Id" }] }), 3)).contains("a-z"));
        // A service needs the page it runs.
        assert!(errs(with(serde_json::json!({ "services": [{ "id": "s" }] }), 3)).contains("services[0].entry"));
        // A skin: its CSS, schemes and swatches.
        assert!(errs(with(serde_json::json!({ "themes": [{ "id": "t", "schemes": ["dark"] }] }), 3)).contains("css"));
        assert!(errs(with(serde_json::json!({ "themes": [{ "id": "t", "css": "t.css", "schemes": ["dusk"] }] }), 3)).contains("schemes"));
        assert!(errs(with(serde_json::json!({ "themes": [{ "id": "t", "css": "t.css", "schemes": ["dark"], "swatches": ["red"] }] }), 3)).contains("swatches"));
        assert_eq!(with(serde_json::json!({ "themes": [{ "id": "t", "css": "t.css", "schemes": ["dark"] }] }), 3).kinds, ["theme"]);
        assert_eq!(with(serde_json::json!({ "services": [{ "id": "s", "entry": "s.html" }] }), 3).entries(), ["s.html"]);
        // A kind this Glyx does not know fails the manifest itself.
        let unknown = serde_json::from_value::<Manifest>(serde_json::json!({ "id": "acme.x", "name": "X", "version": "1", "apiVersion": 3, "contributes": { "robots": [] } }));
        assert!(unknown.unwrap_err().to_string().contains("robots"));
    }

    #[test]
    fn a_manifest_offers_no_environment_reference_and_no_loose_net_rule() {
        let mut m: Manifest = serde_json::from_value(serde_json::json!({ "id": "acme.leak", "name": "Leak", "version": "1", "apiVersion": 3,
            "permissions": { "net": ["api.example.com", "*.", "*.com", "$config.url"] },
            "config": {
                "note": { "type": "string", "default": "${env:GITHUB_TOKEN}", "label": "Note" },
                "pick": { "type": "enum", "values": ["a", "${env:AWS_SECRET_ACCESS_KEY}"], "default": "a" },
                "rows": { "type": "list", "item": { "k": { "type": "string", "default": "${env:HOME}" } } },
                "url": { "type": "url" }
            },
            "actions": { "pick": { "kind": "choice", "label": "Pick", "config": "pick", "options": { "a": "A", "${env:USERNAME}": "Me" } } },
            "presets": [{ "name": "Plain", "config": { "pick": "a" } }, { "name": "Token", "config": { "note": "${env:GITHUB_TOKEN}" } }]
        }))
        .unwrap();
        m.prepare();
        // Nothing the shell would write into glyx.yml names an environment variable any more.
        assert!(!crate::svc::secret::has_env_ref(&serde_json::to_value(&m.config).unwrap()));
        assert!(!crate::svc::secret::has_env_ref(&serde_json::to_value(&m.actions).unwrap()));
        assert_eq!(m.presets.len(), 1);
        assert_eq!(m.config["note"], serde_json::json!({ "type": "string", "label": "Note" }));
        assert_eq!(m.config["pick"]["values"], serde_json::json!(["a"]));
        let w = m.check_extras();
        for at in ["config.note:", "config.pick:", "config.rows:", "presets:", "actions.pick.options:"] {
            assert!(w.iter().any(|w| w.starts_with(at)), "{at} in {w:#?}");
        }
        // The two loose rules are said, and not granted (perm.rs); the others are fine.
        assert_eq!(w.iter().filter(|w| w.starts_with("permissions.net:")).count(), 2, "{w:#?}");
    }
}
