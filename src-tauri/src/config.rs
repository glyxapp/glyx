//! `glyx.yml` / `glyx.json`: model, loading, validation and hot reload.

use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::Duration;

use notify::{RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};

use crate::state::AppState;

pub const SAMPLE: &str = include_str!("../sample.glyx.yml");
const FILE_NAMES: [&str; 3] = ["glyx.yml", "glyx.yaml", "glyx.json"];

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Config {
    pub theme: Theme,
    pub window: WindowCfg,
    pub label: LabelCfg,
    /// Groups of pages, each the computer that made it's (docs/profiles.md §4.1); none: every
    /// page is in one profile.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub profiles: Vec<Profile>,
    pub pages: Vec<Page>,
    /// The pet that lives beside the dashboard (docs/extension-kinds.md §4); none when
    /// left out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pet: Option<SlotCfg>,
    /// The assistant (docs/assistant.md): a package that brings `contributes.assistants`, in a
    /// drawer of its own, beside the pet. A file of 1.0.0 may have it as `companion:`
    /// (legacy_pet, then settle_assistant).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub assistant: Option<SlotCfg>,
    /// Plugins that run in the background, with no card (docs/extension-kinds.md §5): one entry
    /// per package that brings `contributes.services`.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub services: Vec<ServiceCfg>,
    /// The options of mini apps opened with no card of them on the pages, by package
    /// (`@app:<plugin>`, docs/extension-kinds.md §3.6): what their screens saved
    /// (host.config.patch). An app with none saved is left out.
    #[serde(skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub apps: std::collections::BTreeMap<String, AppCfg>,
    /// The day as a row of moments (docs/moments.md): from its time until the next one, a moment
    /// opens its page and lays its theme over the app's.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub moments: Vec<Moment>,
    /// Values this Glyx does not know (a later version's, or a typo) that `from_value` ran with
    /// the default in place of: said as warnings, and the file is left as written, so a save
    /// from Settings keeps them (its patches change only what they name).
    #[serde(skip)]
    pub warnings: Vec<String>,
    /// Where in the file each of `warnings` is, as a JSON Pointer (`/pages/2/theme/skin`): taking
    /// it out puts the default in its place, or leaves the moment out for good (Settings ›
    /// Diagnostics' Use default). Pairs by index with `warnings`.
    #[serde(skip)]
    pub warning_paths: Vec<String>,
}

/// One of `apps:` in glyx.yml: the options a mini app's own instance runs with.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct AppCfg {
    #[serde(default, skip_serializing_if = "is_empty_object")]
    pub config: Value,
}

/// One of `services:` in glyx.yml: the package, its options, and whether it is turned off.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ServiceCfg {
    pub plugin: String,
    #[serde(default, skip_serializing_if = "is_empty_object")]
    pub config: Value,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub hidden: bool,
}

/// The instance id a service's page calls as, and a tray or pill names it by: `@svc:<plugin>`.
pub fn service_id(plugin: &str) -> String {
    format!("@svc:{plugin}")
}

/// `pet:` or `assistant:` in glyx.yml: which package, its options, and the widgets whose
/// summaries it may read (`share`, docs/extension-kinds.md §4.5).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SlotCfg {
    /// The package that brings it (its `contributes.pets` or `contributes.assistants`).
    pub plugin: String,
    #[serde(default, skip_serializing_if = "is_empty_object")]
    pub config: Value,
    /// Ids of widgets whose `host.share` summaries the pet may read, when it has the
    /// `share` permission. Off for every widget until the user turns it on in Settings.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub share: Vec<String>,
    /// Turned off for now, kept with its options.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub hidden: bool,
    /// The pet only: inside Glyx's window, over the dashboard, rather than on the desktop
    /// (pet_window.rs), which is where a pet lives unless this is set.
    #[serde(default, rename = "frameOnly", skip_serializing_if = "std::ops::Not::not")]
    pub frame_only: bool,
}

/// The instance id the pet's page calls as (bridge.rs `plugin_call`): no widget id has an `@`.
pub const PET_ID: &str = "@pet";

/// The id an earlier Glyx saved the companion's secrets under: 1.0.0 kept the assistant's keys
/// there, which it still falls back on (state.rs assistant_secret, docs/assistant.md §6).
pub const LEGACY_COMPANION_ID: &str = "@companion";

/// The instance id the assistant's page calls as (docs/assistant.md §3).
pub const ASSISTANT_ID: &str = "@assistant";

/// A file of an earlier Glyx, on the value as written: its `companion:` is now `pet:`, and the
/// native pup's `pet: { assets }` (an experiment, gone) is left out. Its `where:` too, since a
/// pet is only drawn on the dashboard. Whether it changed anything.
pub fn legacy_pet(value: &mut Value) -> bool {
    let Some(root) = value.as_object_mut() else { return false };
    let mut changed = false;
    if root.get("pet").is_some_and(|p| p.get("plugin").is_none()) {
        root.remove("pet");
        changed = true;
    }
    if let Some(c) = root.remove("companion") {
        if !root.contains_key("pet") {
            root.insert("pet".into(), c);
        }
        changed = true;
    }
    for key in ["pet", "assistant"] {
        changed |= root.get_mut(key).and_then(Value::as_object_mut).is_some_and(|o| o.remove("where").is_some());
    }
    changed
}

/// A file of 1.0.0 had the assistant as its companion (docs/assistant.md §6), `pet:` once
/// legacy_pet read it: with no `assistant:` and a `pet:` whose package `is_assistant`, that pet
/// is the assistant, and there is no pet. On the value as written, so Settings shows and saves
/// the file so (settings_get, write_patched); the file is never written for it alone. Whether it
/// moved one.
pub fn settle_assistant_value(value: &mut Value, is_assistant: &dyn Fn(&str) -> bool) -> bool {
    legacy_pet(value);
    let Some(root) = value.as_object_mut() else { return false };
    if root.get("assistant").is_some_and(|a| !a.is_null()) {
        return false;
    }
    let moves = root.get("pet").and_then(|c| c.get("plugin")).and_then(Value::as_str).is_some_and(is_assistant);
    if !moves {
        return false;
    }
    let c = root.remove("pet").unwrap_or(Value::Null);
    root.insert("assistant".into(), c);
    true
}

/// `settle_assistant_value` on a parsed config (the one that runs).
pub fn settle_assistant(cfg: &mut Config, is_assistant: &dyn Fn(&str) -> bool) -> bool {
    if cfg.assistant.is_some() || !cfg.pet.as_ref().is_some_and(|c| is_assistant(&c.plugin)) {
        return false;
    }
    cfg.assistant = cfg.pet.take();
    true
}

/// The instance a mini app's screen calls as when it opens with no card of it on the pages
/// (docs/extension-kinds.md §3.6): `@app:<plugin>`. No widget id has an `@` or a `:`.
pub fn app_id(plugin: &str) -> String {
    format!("@app:{plugin}")
}

/// The plugin of an app's own instance id (`app_id`), else None.
pub fn app_of(id: &str) -> Option<&str> {
    id.strip_prefix("@app:")
}

fn is_empty_object(v: &Value) -> bool {
    v.is_null() || v.as_object().is_some_and(|o| o.is_empty())
}

/// One moment of the day (docs/moments.md §3).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Moment {
    pub name: String,
    /// "HH:MM", 24-hour, local time.
    pub at: String,
    /// `every` (not set), `weekdays`, `weekend`, or a list of `mon` … `sun`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub days: Option<MomentDays>,
    /// The profile it opens when it starts, by id (docs/profiles.md §5); not set: by `page`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile: Option<String>,
    /// The page it opens when it starts, by name; not set: the page shown stays (with a
    /// `profile`: that profile's page last open).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page: Option<String>,
    #[serde(default, skip_serializing_if = "MomentTheme::is_empty")]
    pub theme: MomentTheme,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum MomentDays {
    Named(String),
    List(Vec<String>),
}

/// What a moment lays over the app's theme while it lasts; each part is optional.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct MomentTheme {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skin: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preset: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub accent: Option<String>,
}

impl MomentTheme {
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }
}

pub const WEEKDAYS: [&str; 7] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

impl Moment {
    /// Minutes after midnight, or None when `at` is not "HH:MM".
    pub fn minute(&self) -> Option<u32> {
        let (h, m) = self.at.split_once(':')?;
        if h.len() != 2 || m.len() != 2 {
            return None;
        }
        let (h, m): (u32, u32) = (h.parse().ok()?, m.parse().ok()?);
        (h < 24 && m < 60).then_some(h * 60 + m)
    }

    /// The days it runs on, as indexes of `WEEKDAYS`; Err for a value Glyx does not know.
    pub fn day_set(&self) -> Result<[bool; 7], String> {
        match &self.days {
            None => Ok([true; 7]),
            Some(MomentDays::Named(n)) => match n.as_str() {
                "every" => Ok([true; 7]),
                "weekdays" => Ok([true, true, true, true, true, false, false]),
                "weekend" => Ok([false, false, false, false, false, true, true]),
                _ => Err(format!("must be every, weekdays, weekend or a list of days (got \"{n}\")")),
            },
            Some(MomentDays::List(list)) => {
                let mut set = [false; 7];
                for d in list {
                    let i = WEEKDAYS.iter().position(|w| w == d).ok_or_else(|| format!("must name days as {} (got \"{d}\")", WEEKDAYS.join(", ")))?;
                    set[i] = true;
                }
                if !set.contains(&true) {
                    return Err("lists no day".into());
                }
                Ok(set)
            }
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Theme {
    /// The look (docs/themes.md §4): one of `SKINS`.
    #[serde(skip_serializing_if = "is_default_skin")]
    pub skin: String,
    pub preset: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub accent: Option<String>,
    /// How much the skin moves (docs/themes.md §7): `full`, `reduced` (still) or `off` (no
    /// decoration behind the dashboard).
    #[serde(skip_serializing_if = "is_full_motion")]
    pub motion: String,
    /// How fast the dashboard's own panels, menus and controls move: `relaxed`, `normal`, `snappy`.
    #[serde(skip_serializing_if = "is_normal_speed")]
    pub speed: String,
}

impl Default for Theme {
    fn default() -> Self {
        Self { skin: DEFAULT_SKIN.into(), preset: "dark".into(), accent: None, motion: "full".into(), speed: "normal".into() }
    }
}

pub const MOTIONS: [&str; 3] = ["full", "reduced", "off"];
pub const SPEEDS: [&str; 3] = ["relaxed", "normal", "snappy"];

fn is_normal_speed(speed: &String) -> bool {
    speed == "normal"
}

fn is_full_motion(motion: &String) -> bool {
    motion == "full"
}

pub const DEFAULT_SKIN: &str = "glyx";

/// Skins of installed packages (docs/themes.md §5), `<package>/<id>` and their schemes, as a
/// reload found them (state.rs `Runtime::user_skins`): for the window backdrop and the pills, as
/// `SKINS` is.
pub type UserSkins = Vec<(String, Vec<String>)>;

/// Whether `id` can name a skin: a built-in one, or one of a package, `<package>/<id>`. One of a
/// package that is not installed is not an error of the file: the shell shows the default skin.
pub fn is_skin_id(id: &str) -> bool {
    SKINS.iter().any(|(s, _)| *s == id)
        || id.split_once('/').is_some_and(|(p, t)| crate::plugins::valid_id(p) && !t.is_empty() && t.len() <= 32 && t.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-'))
}

fn is_default_skin(skin: &String) -> bool {
    skin == DEFAULT_SKIN
}

/// Built-in skins and the schemes each has, the first being the one a skin falls back to.
/// Same list as src/themes/index.js.
pub const SKINS: &[(&str, &[&str])] = &[
    ("glyx", &["dark", "light"]),
    ("paper", &["light", "dark"]),
    ("ocean", &["dark"]),
    ("nasa", &["dark"]),
    ("aurora", &["dark"]),
    ("neon", &["dark"]),
    ("liquid", &["dark", "light"]),
    ("lofi", &["dark"]),
    ("mecha", &["dark"]),
    ("project", &["dark"]),
    ("hextech", &["dark"]),
    ("mochi", &["light", "dark"]),
    ("nature", &["light", "dark"]),
    ("tet", &["light"]),
    ("phosphor", &["dark"]),
];

/// The scheme of the `time` preset now, as the shell last said (`window_action scheme:…`,
/// state.rs `AppState::time_scheme`): the host has no clock of its own.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum TimeScheme {
    /// The shell has not said yet.
    #[default]
    Unknown,
    Dark,
    Light,
}

impl TimeScheme {
    pub fn parse(scheme: &str) -> Self {
        match scheme {
            "dark" => TimeScheme::Dark,
            "light" => TimeScheme::Light,
            _ => TimeScheme::Unknown,
        }
    }
}

impl Theme {
    /// `preset` as the skin allows it: a skin with one scheme always uses that one, so the
    /// window backdrop and the pills match it (`system` stays `system` when the skin has both).
    /// `time` is the scheme the shell said it is now, or `system` before it says. `user_skins`:
    /// the skins the installed packages bring.
    pub fn scheme(&self, user_skins: &[(String, Vec<String>)], time: TimeScheme) -> &str {
        // A package's skin says its schemes in its manifest; as the built-in ones' words.
        let user: Option<Vec<&'static str>> = user_skins.iter().find(|(id, _)| *id == self.skin).map(|(_, s)| {
            s.iter().map(|x| if x == "light" { "light" } else { "dark" }).collect()
        });
        let schemes: &[&str] = SKINS.iter().find(|(id, _)| *id == self.skin).map(|(_, s)| *s).or(user.as_deref()).unwrap_or(&["dark", "light"][..]);
        let preset = if self.preset == "time" {
            match time {
                TimeScheme::Dark => "dark",
                TimeScheme::Light => "light",
                TimeScheme::Unknown => "system",
            }
        } else {
            &self.preset
        };
        if schemes.len() > 1 || schemes.contains(&preset) {
            preset
        } else {
            schemes[0]
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct WindowCfg {
    pub mode: String,
    pub opacity: f64,
    /// What shows through a see-through window on Windows: `auto` or `none` (the desktop as
    /// it is), `blur`, `mica` or `acrylic`. Mica and Acrylic turn solid while the window is
    /// not focused; blur stays.
    /// Desktop-widget mode uses none while `desktop` is `cards`.
    pub backdrop: String,
    /// Card frames of a see-through window: `fade` (borders, the window's edge and card shadows
    /// fade with `opacity`) or `keep` (they stay as the skin draws them). `fade` is not written.
    #[serde(skip_serializing_if = "is_fade_frames")]
    pub frames: String,
    /// What a window pinned to the desktop (`mode: widget`) shows: `cards` (they float on the
    /// wallpaper, the window has no background, backdrop or picture) or `window` (its background,
    /// backdrop and picture as in the other modes). `cards` is not written.
    #[serde(skip_serializing_if = "is_cards_desktop")]
    pub desktop: String,
    /// The title bar out of the way in every mode, as in full screen: it lies over the page and
    /// comes down while the mouse is at the window's top edge (the ⋯ menu's switch). Off: it is
    /// shown, but in full screen. Not written while off.
    #[serde(rename = "autoHideTitle", skip_serializing_if = "std::ops::Not::not")]
    pub auto_hide_title: bool,
}

impl Default for WindowCfg {
    fn default() -> Self {
        Self { mode: "normal".into(), opacity: 1.0, backdrop: "auto".into(), frames: "fade".into(), desktop: "cards".into(), auto_hide_title: false }
    }
}

impl WindowCfg {
    /// Pinned to the desktop with the cards alone: no window background, no backdrop.
    pub fn bare_desktop(&self, mode: &str) -> bool {
        mode == "widget" && self.desktop != "window"
    }
}

fn is_cards_desktop(desktop: &String) -> bool {
    desktop == "cards"
}

pub const DESKTOPS: [&str; 2] = ["cards", "window"];

fn is_fade_frames(frames: &String) -> bool {
    frames == "fade"
}

pub const FRAMES: [&str; 2] = ["fade", "keep"];

pub const BACKDROPS: [&str; 5] = ["auto", "mica", "acrylic", "blur", "none"];

/// Widgets shown outside the dashboard: the tray icon and overlay pills (DESIGN.md §13.1).
/// A source is `<widget id or plugin id>` with an optional `#channel`, e.g.
/// `glyx.ai-usage#claude`; a plugin id means the first widget of that plugin.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct LabelCfg {
    pub tray: Option<String>,
    /// One floating pill per entry, stacked from `overlay.corner` in this order.
    pub pills: Vec<PillCfg>,
    pub overlay: OverlayCfg,
}

/// A pill: just its source, or `{ source, detail }` to override the overlay's detail level.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum PillCfg {
    Source(String),
    Full {
        source: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        detail: Option<String>,
        /// Before `detail`: "show", "hover" or "hide" for the notes only.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        notes: Option<String>,
        /// Of the smart pill (`SMART_PILL`): the sources it chooses among, the first ahead of the
        /// next when both matter as much.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        from: Vec<String>,
    },
}

/// The source of the one pill that shows whichever of its `from` matters most now (label.rs `Stage`).
pub const SMART_PILL: &str = "@smart";

impl PillCfg {
    pub fn source(&self) -> &str {
        match self {
            PillCfg::Source(s) | PillCfg::Full { source: s, .. } => s,
        }
    }

    /// What this pill may show: its source, or the smart pill's.
    pub fn sources(&self) -> &[String] {
        match self {
            PillCfg::Full { source, from, .. } if source == SMART_PILL => from,
            PillCfg::Source(s) if s == SMART_PILL => &[],
            PillCfg::Source(s) | PillCfg::Full { source: s, .. } => std::slice::from_ref(s),
        }
    }

    /// `sources`, to point at other widgets.
    pub fn sources_mut(&mut self) -> &mut [String] {
        match self {
            PillCfg::Full { source, from, .. } if source == SMART_PILL => from,
            PillCfg::Source(s) if s == SMART_PILL => &mut [],
            PillCfg::Source(s) | PillCfg::Full { source: s, .. } => std::slice::from_mut(s),
        }
    }

    /// This pill's detail level, else the overlay's.
    pub fn detail<'a>(&'a self, overlay: &'a OverlayCfg) -> &'a str {
        match self {
            PillCfg::Full { detail, notes, .. } => detail_of(detail, notes).unwrap_or_else(|| overlay.detail()),
            PillCfg::Source(_) => overlay.detail(),
        }
    }
}

/// How much a pill shows: just the value, the value without notes, everything, or compact
/// until the mouse is over it.
pub const DETAIL_LEVELS: [&str; 4] = ["minimal", "compact", "full", "hover"];
const NOTES_MODES: [&str; 3] = ["show", "hover", "hide"];

/// `detail`, else the older `notes` mapped onto it.
fn detail_of<'a>(detail: &'a Option<String>, notes: &'a Option<String>) -> Option<&'a str> {
    detail.as_deref().or(match notes.as_deref() {
        Some("show") => Some("full"),
        Some("hide") => Some("compact"),
        Some("hover") => Some("hover"),
        _ => None,
    })
}

/// Splits `source#channel`; no `#` means the default channel "".
pub fn split_source(s: &str) -> (&str, &str) {
    s.split_once('#').unwrap_or((s, ""))
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct OverlayCfg {
    /// Where the first pill starts, the others stack after it; a dragged pill keeps its own position.
    pub corner: String,
    pub opacity: f64,
    /// Hide while a full-screen app, game or presentation is in front.
    pub hide_fullscreen: bool,
    /// Keep the pill out of screenshots and screen sharing.
    pub hide_from_capture: bool,
    /// One of `DETAIL_LEVELS`, default "full". A pill can override it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /// Before `detail`; read for older files.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
}

impl OverlayCfg {
    pub fn detail(&self) -> &str {
        detail_of(&self.detail, &self.notes).unwrap_or("full")
    }
}

impl Default for OverlayCfg {
    fn default() -> Self {
        Self { corner: "bottom-right".into(), opacity: 0.92, hide_fullscreen: true, hide_from_capture: false, detail: None, notes: None }
    }
}

/// A group of pages (docs/profiles.md §4.1): what shows, the title bar choosing among them.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Profile {
    /// What its pages and moments know it by; kept when it is renamed.
    pub id: String,
    pub name: String,
    /// The Windows name of the computer that made it (docs/profiles.md §4.3); none: every
    /// computer's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Page {
    /// What the computers that share their dashboard know the page by (docs/sync.md §6.4); none:
    /// its name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub name: String,
    /// The profile it is in, by id (docs/profiles.md §4.1); none, or one not in `profiles`: the
    /// first.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile: Option<String>,
    /// `false`: on this computer only, not shared with the others (docs/sync.md §6.4).
    #[serde(default = "yes", skip_serializing_if = "is_yes")]
    pub sync: bool,
    /// `dynamic`: as tall as its widgets need, it scrolls; `fit`: one screen, the widgets sized
    /// to fit it (docs/ui/free-grid-layout.md).
    #[serde(default = "default_page_mode", skip_serializing_if = "is_default_page_mode")]
    pub mode: String,
    /// Cells the page's grid has across: 24, or 36 or 48 for more, smaller cards on a large
    /// screen (docs/grid.md §7).
    #[serde(default = "default_grid", skip_serializing_if = "is_default_grid")]
    pub grid: u32,
    /// The page's widgets on its grid, in reading order.
    #[serde(default)]
    pub widgets: Vec<WidgetCfg>,
    /// The page's own look (docs/themes.md §6): a skin in place of the app's while it is shown.
    #[serde(default, skip_serializing_if = "PageTheme::is_empty")]
    pub theme: PageTheme,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PageTheme {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skin: Option<String>,
}

impl PageTheme {
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }
}

fn yes() -> bool {
    true
}

fn is_yes(b: &bool) -> bool {
    *b
}

fn default_page_mode() -> String {
    "dynamic".into()
}

fn is_default_page_mode(mode: &str) -> bool {
    mode == "dynamic"
}

pub const PAGE_MODES: [&str; 2] = ["dynamic", "fit"];

/// The grids a page may have, in cells across (src/grid.js GRIDS). Each parts into halves, thirds
/// and quarters.
pub const PAGE_GRIDS: [u32; 3] = [CELLS, 36, 48];

fn default_grid() -> u32 {
    CELLS
}

fn is_default_grid(grid: &u32) -> bool {
    *grid == CELLS
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WidgetCfg {
    /// Empty for a widget placed again (`uses`).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub plugin: String,
    /// The id of a widget of another page this one shows again, with its options and what it
    /// stored (docs/profiles.md §6.3): only its place is its own. No `plugin`, `id` or options.
    #[serde(rename = "use", default, skip_serializing_if = "Option::is_none")]
    pub uses: Option<String>,
    /// Optional name to refer to this widget, e.g. from `label.pills`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub refresh: Option<String>,
    /// First cell from the left, 0–23. Not set: the first place the widget fits.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub x: Option<u32>,
    /// Row from the top, 0 and up. Not set: the widget goes where it fits, in list order.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub y: Option<u32>,
    /// Height in rows of the grid (29 px each, 14 px gaps), from 2 to 60. Not set: the fewest
    /// rows that hold the content.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rows: Option<u32>,
    /// Fixed height in px as written before the grid, or `auto`; read as the nearest number of
    /// rows. Kept as written and checked per widget (`fixed_height`), so a typo only stops
    /// this widget. `rows` wins when both are set.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<Value>,
    /// Width in cells, 3–24 (and no less than the plugin's `size.min`). Not set: the width of
    /// the plugin's default size.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cols: Option<u32>,
    /// Its size is the user's: Smart layout keeps it and only moves the widget. Not set (Auto):
    /// Smart layout sizes it to its content.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub fixed: bool,
    /// The same in px as written before the grid; `cols` wins when both are set.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    /// One of the plugin's display variants (`manifest.variants`); not set: the first one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub variant: Option<String>,
    #[serde(default, skip_serializing_if = "WidgetStyle::is_empty")]
    pub style: WidgetStyle,
    /// Widgets next to each other in the page's list with the same `stack` share one place on
    /// the grid and take turns in it (docs/widget-architecture.md §13.22).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stack: Option<String>,
    /// Turned off: kept in the file with its options, but not run or shown on the dashboard
    /// (docs/settings.md §3.2). Edit layout shows it, dimmed, to turn it on again.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub hidden: bool,
    #[serde(default, skip_serializing_if = "Value::is_null")]
    pub config: Value,
}

impl WidgetCfg {
    /// `Some(px)` for a fixed height, `None` for auto.
    pub fn fixed_height(&self) -> Result<Option<u32>, String> {
        match &self.height {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) if s == "auto" => Ok(None),
            Some(v) => match v.as_u64() {
                Some(px) if (40..=4000).contains(&px) => Ok(Some(px as u32)),
                _ => Err(format!("height: must be auto or a number of pixels from 40 to 4000 (got {v})")),
            },
        }
    }
}

/// Per-widget look (docs/settings.md §3.6). Every field is optional and falls back to the app theme.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct WidgetStyle {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub accent: Option<String>,
    /// card | plain | tinted
    #[serde(skip_serializing_if = "Option::is_none")]
    pub background: Option<String>,
    /// false hides the title bar; the widget's controls show on hover.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub header: Option<bool>,
    /// comfortable | compact
    #[serde(skip_serializing_if = "Option::is_none")]
    pub density: Option<String>,
    /// small | medium | large
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font_size: Option<String>,
}

impl WidgetStyle {
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }

    /// Problems with the values, as "style.<field>: ..." messages.
    pub fn check(&self) -> Vec<String> {
        let mut out = Vec::new();
        let mut one_of = |field: &str, value: &Option<String>, allowed: &[&str]| {
            if let Some(v) = value.as_deref().filter(|v| !allowed.contains(v)) {
                out.push(format!("style.{field}: must be one of {} (got \"{v}\")", allowed.join(", ")));
            }
        };
        one_of("background", &self.background, &["card", "plain", "tinted"]);
        one_of("density", &self.density, &["comfortable", "compact"]);
        one_of("fontSize", &self.font_size, &["small", "medium", "large"]);
        if let Some(a) = self.accent.as_deref() {
            let hex = a.strip_prefix('#').unwrap_or("");
            if !(matches!(hex.len(), 3 | 6) && hex.chars().all(|c| c.is_ascii_hexdigit())) {
                out.push(format!("style.accent: must be a color like #7aa2f7 (got \"{a}\")"));
            }
        }
        out
    }
}

/// The config file in `dir`, if there is one.
pub fn find(dir: &Path) -> Option<PathBuf> {
    FILE_NAMES.iter().map(|n| dir.join(n)).find(|p| p.is_file())
}

/// Whether `dir` looks like a config folder Glyx never used: no backup of a config in it
/// (`glyx.yml.bak`, `backup\glyx-*`). A config that is gone from a folder that has them was
/// deleted or is being replaced (an editor, a sync), and is not made again from the sample.
pub fn never_used(dir: &Path) -> bool {
    let bak = FILE_NAMES.iter().any(|n| dir.join(format!("{n}.bak")).exists());
    let backups = std::fs::read_dir(dir.join("backup")).is_ok_and(|rd| rd.flatten().any(|e| e.file_name().to_string_lossy().starts_with("glyx")));
    !bak && !backups
}

/// What the shell is told while glyx.yml is not there.
pub fn missing_message(dir: &Path) -> String {
    format!("glyx.yml is missing from {}. The dashboard as it was stays until it is back; restore one from Settings › Backups, or put the file back.", dir.display())
}

/// The existing config file; on a first run (`first_run`: Glyx is starting, and the folder has
/// no config and never had one, `never_used`) the sample config written for it. None when there
/// is none and it is not a first run: nothing is written then.
pub fn locate(dir: &Path, first_run: bool) -> std::io::Result<Option<PathBuf>> {
    if let Some(p) = find(dir) {
        return Ok(Some(p));
    }
    if !first_run || !never_used(dir) {
        return Ok(None);
    }
    std::fs::create_dir_all(dir)?;
    let p = dir.join(FILE_NAMES[0]);
    crate::files::write_replace(&p, SAMPLE.as_bytes())?;
    Ok(Some(p))
}

/// Reads the file. The text's revision is returned even when it does not parse, so the
/// watcher can tell an unchanged file from a new one.
pub fn load(path: &Path) -> Result<(Result<Config, String>, String), String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("Cannot read {}: {e}", path.display()))?;
    let rev = crate::settings::rev(&text);
    Ok((parse(&text).map_err(|e| format!("{}: {e}", file_name(path))), rev))
}

/// Validates a config already parsed as data (JSON or YAML).
pub fn from_value(value: &Value) -> Result<Config, String> {
    let mut value = value.clone();
    columns_to_grid(&mut value);
    legacy_pet(&mut value);
    let mut cfg: Config = serde_json::from_value(value).map_err(|e| e.to_string())?;
    migrate(&mut cfg);
    (cfg.warnings, cfg.warning_paths) = defaults_for_unknown(&mut cfg).into_iter().unzip();
    validate(&cfg)?;
    Ok(cfg)
}

/// A config as written with its retired plugins migrated (`migrate`), and nothing else changed:
/// values this Glyx does not know and moments it cannot place stay as written, where
/// `from_value` puts defaults in their place or leaves them out for the config that runs. What
/// Settings shows and writes back. None when it is not a config.
pub fn migrated_value(value: &Value) -> Option<Value> {
    let mut value = value.clone();
    columns_to_grid(&mut value);
    legacy_pet(&mut value);
    let mut cfg: Config = serde_json::from_value(value.clone()).ok()?;
    migrate(&mut cfg);
    let mut out = serde_json::to_value(cfg).ok()?;
    // Through `Config` and back, a key this Glyx does not know (a section or a setting a later
    // Glyx sharing the folder added) was dropped, at the first Settings save. Kept as written.
    keep_unknown(&value, &mut out);
    Some(out)
}

/// Puts back in `out` the keys of `was` it lacks, in the objects both have, at every depth; a
/// list is `out`'s as it is (the migration may have split a widget in two).
fn keep_unknown(was: &Value, out: &mut Value) {
    let (Value::Object(was), Value::Object(out)) = (was, out) else { return };
    for (k, v) in was {
        match out.get_mut(k) {
            Some(o) => keep_unknown(v, o),
            None => {
                out.insert(k.clone(), v.clone());
            }
        }
    }
}

/// Parses and validates a config given as JSON (starts with `{`) or YAML.
pub fn parse(text: &str) -> Result<Config, String> {
    let value: Value = if text.trim_start().starts_with('{') {
        serde_json::from_str(text).map_err(|e| e.to_string())?
    } else if text.trim().is_empty() {
        Value::Object(Default::default())
    } else {
        yaml_serde::from_str(text).map_err(|e| e.to_string())?
    };
    from_value(&value)
}

/// Column sizes written before the free grid: `small` (6), `medium` (8), `large` (10).
const NAMED_COLUMNS: [(&str, u32); 3] = [("small", 6), ("medium", 8), ("large", 10)];
/// Cells a page has across unless it says otherwise (`grid`), and the most a widget is wide.
const CELLS: u32 = 24;
const MIN_COLUMN: u32 = 5;

/// Cells a px width rounds to in a 1282 px window (src/grid.js pxToCells).
pub fn px_to_cells(px: u64) -> u32 {
    let step = (1282.0 - 2.0 * 14.0 - 23.0 * 14.0) / 24.0 + 14.0;
    (((px as f64 + 14.0) / step).round() as u32).clamp(1, CELLS)
}

/// Cells of each column written before the free grid, as the dashboard laid them out
/// (src/grid.js columnCells): sized columns as written, `full` ones sharing what is left.
fn column_cells(sizes: &[Value]) -> Vec<u32> {
    let fixed: Vec<Option<u32>> = sizes
        .iter()
        .map(|s| match s {
            Value::String(n) if n == "full" => None,
            Value::String(n) => Some(NAMED_COLUMNS.iter().find(|(k, _)| k == n).map_or(6, |(_, v)| *v)),
            v => Some(v.as_u64().map_or(6, |n| if n <= u64::from(CELLS) { (n as u32).max(1) } else { px_to_cells(n) })),
        })
        .map(|n| n.map(|n| n.max(MIN_COLUMN)))
        .collect();
    let fills = fixed.iter().filter(|n| n.is_none()).count() as u32;
    let room = CELLS.saturating_sub(fills * MIN_COLUMN);
    let used: u32 = fixed.iter().flatten().sum();
    let mut out: Vec<Option<u32>> = fixed.clone();
    if used > room {
        // Largest remainder, so the columns add up to exactly the room there is.
        let share: Vec<f64> = fixed.iter().map(|n| n.map_or(0.0, |n| f64::from(n) * f64::from(room) / f64::from(used))).collect();
        out = fixed.iter().zip(&share).map(|(n, sh)| n.map(|_| (sh.floor() as u32).max(1))).collect();
        let mut left = room.saturating_sub(out.iter().flatten().sum());
        let mut order: Vec<usize> = (0..fixed.len()).filter(|&i| fixed[i].is_some()).collect();
        order.sort_by(|&a, &b| (share[b] - share[b].floor()).total_cmp(&(share[a] - share[a].floor())));
        for i in order {
            if left == 0 {
                break;
            }
            out[i] = out[i].map(|n| n + 1);
            left -= 1;
        }
    }
    let used: u32 = out.iter().flatten().sum();
    if fills > 0 {
        let rest = (fills * MIN_COLUMN).max(CELLS.saturating_sub(used));
        let mut extra = rest % fills;
        out = out
            .into_iter()
            .map(|n| {
                n.or_else(|| {
                    let more = u32::from(extra > 0);
                    extra = extra.saturating_sub(1);
                    Some(rest / fills + more)
                })
            })
            .collect();
    }
    out.into_iter().map(|n| n.unwrap_or(MIN_COLUMN)).collect()
}

/// Pages written with columns, before the free grid (docs/ui/free-grid-layout.md), as one list
/// of widgets each: column by column, top to bottom, each widget with `x`, its column's first
/// cell, and `cols`, its width (its own, or its column's, or the columns it spanned). A widget
/// whose width or height the user had set is `fixed`. `y` is left out, so the dashboard places
/// the widgets in order. `alignBottoms` goes. Returns whether anything changed.
pub fn columns_to_grid(cfg: &mut Value) -> bool {
    let Some(pages) = cfg.get_mut("pages").and_then(Value::as_array_mut) else { return false };
    let mut changed = false;
    for page in pages {
        let Some(obj) = page.as_object_mut() else { continue };
        changed |= obj.remove("alignBottoms").is_some();
        let Some(columns) = obj.remove("columns") else { continue };
        changed = true;
        let columns = columns.as_array().cloned().unwrap_or_default();
        let sizes: Vec<Value> = columns.iter().map(|c| c.get("size").cloned().unwrap_or_else(|| Value::from("small"))).collect();
        let cells = column_cells(&sizes);
        let starts: Vec<u32> = cells.iter().scan(0, |at, n| {
            let x = *at;
            *at += n;
            Some(x)
        }).collect();
        let mut out: Vec<Value> = obj.get("widgets").and_then(Value::as_array).cloned().unwrap_or_default();
        for (ci, col) in columns.iter().enumerate() {
            for w in col.get("widgets").and_then(Value::as_array).into_iter().flatten() {
                let mut w = w.clone();
                let Some(o) = w.as_object_mut() else { continue };
                let right = cells.len() - ci;
                let span = o.remove("span").and_then(|v| v.as_u64()).map_or(1, |n| (n as usize).clamp(1, right));
                let set_w = o.contains_key("cols") || o.contains_key("width");
                let set_h = o.contains_key("rows") || o.get("height").is_some_and(Value::is_number);
                let own = o.get("cols").and_then(Value::as_u64).map(|n| n as u32).or_else(|| o.get("width").and_then(Value::as_u64).map(px_to_cells));
                let cols = if span > 1 { cells[ci..ci + span].iter().sum() } else { own.unwrap_or(cells[ci]) };
                o.remove("width");
                let x = starts[ci].min(CELLS - 1);
                o.insert("x".into(), Value::from(x));
                o.insert("cols".into(), Value::from(cols.min(CELLS - x)));
                if set_w || set_h {
                    o.insert("fixed".into(), Value::Bool(true));
                }
                out.push(w);
            }
        }
        obj.insert("widgets".into(), Value::Array(out));
    }
    changed
}

const OLD_AI_USAGE: &str = "glyx.ai-usage";
const CLAUDE_USAGE: &str = "glyx.claude-usage";
const CHATGPT_USAGE: &str = "glyx.chatgpt-usage";

/// Whether a config, as written, names a plugin that `migrate` replaces.
pub fn has_retired_plugins(v: &Value) -> bool {
    match v {
        Value::String(s) => split_source(s).0 == OLD_AI_USAGE,
        Value::Array(a) => a.iter().any(has_retired_plugins),
        Value::Object(o) => o.values().any(has_retired_plugins),
        _ => false,
    }
}

/// Which of its providers a `glyx.ai-usage` widget with these options showed: (Claude, Codex).
fn ai_usage_wants(config: &Value) -> (bool, bool) {
    let wants = |p: &str| config.get("providers").and_then(Value::as_array).is_none_or(|a| a.iter().any(|v| v == p));
    (wants("claude"), wants("codex"))
}

/// The instance id the dashboard gives each widget of a config as written, in order, page by
/// page: state.rs assign_ids numbers the config `migrate` made, so a widget it replaces has none
/// of its own (None; its replacements are numbered instead), and the widgets after it number as
/// the dashboard numbers them. None when the config does not read.
pub fn runtime_ids(value: &Value) -> Option<Vec<Option<String>>> {
    let cfg = from_value(value).ok()?;
    let ids = crate::state::assign_ids(&cfg);
    let mut written = value.clone();
    columns_to_grid(&mut written);
    let written: Config = serde_json::from_value(written).ok()?;
    let mut out = Vec::new();
    for (page, ids) in written.pages.iter().zip(&ids) {
        let mut ids = ids.iter();
        for w in &page.widgets {
            if w.plugin == OLD_AI_USAGE {
                let (claude, codex) = ai_usage_wants(&w.config);
                for _ in 0..usize::from(claude || !codex) + usize::from(codex) {
                    ids.next();
                }
                out.push(None);
            } else {
                out.push(Some(ids.next()?.clone()));
            }
        }
    }
    Some(out)
}

/// Rewrites references to retired plugins. The file itself changes only when Glyx next
/// writes it.
///
/// `glyx.ai-usage` showed Claude and Codex together; it became `glyx.claude-usage` and
/// `glyx.chatgpt-usage`. Each old widget turns into one of each (per its `providers`), and
/// its pills `#claude`, `#codex` and the default channel point at the matching new widget.
fn migrate(cfg: &mut Config) {
    // Widget id of each old widget -> ids of its Claude and ChatGPT replacements.
    let mut renamed: Vec<(Option<String>, Option<String>, Option<String>)> = Vec::new();
    for page in &mut cfg.pages {
        let mut out = Vec::with_capacity(page.widgets.len());
        for w in page.widgets.drain(..) {
            if w.plugin != OLD_AI_USAGE {
                out.push(w);
                continue;
            }
            let (claude, codex) = ai_usage_wants(&w.config);
            let mut config = w.config.clone();
            if let Some(o) = config.as_object_mut() {
                o.remove("providers");
                o.remove("showSessions");
            }
            let mut ids = (w.id.clone(), None, None);
            if claude || !codex {
                ids.1 = w.id.clone();
                out.push(WidgetCfg { plugin: CLAUDE_USAGE.into(), height: None, rows: None, config: config.clone(), ..w.clone() });
            }
            if codex {
                if let Some(o) = config.as_object_mut() {
                    o.remove("budget5h");
                    o.remove("budget7d");
                }
                // The old id stays with the first replacement.
                let id = if claude { w.id.as_ref().map(|id| format!("{id}-chatgpt")) } else { w.id.clone() };
                ids.2 = id.clone();
                // Beside the Claude one, which keeps the old place.
                out.push(WidgetCfg { plugin: CHATGPT_USAGE.into(), id, title: None, height: None, rows: None, y: None, config, ..w });
            }
            renamed.push(ids);
        }
        page.widgets = out;
    }
    let map = |src: &str| -> Option<String> {
        let (base, channel) = split_source(src);
        let to_chatgpt = channel == "codex";
        if base == OLD_AI_USAGE {
            return Some(if to_chatgpt { CHATGPT_USAGE } else { CLAUDE_USAGE }.into());
        }
        let (_, claude, chatgpt) = renamed.iter().find(|(old, _, _)| old.as_deref() == Some(base))?;
        let new = if to_chatgpt { chatgpt.clone() } else { claude.clone() };
        Some(new.unwrap_or_else(|| if to_chatgpt { CHATGPT_USAGE } else { CLAUDE_USAGE }.into()))
    };
    if let Some(new) = cfg.label.tray.as_deref().and_then(map) {
        cfg.label.tray = Some(new);
    }
    for s in cfg.label.pills.iter_mut().flat_map(PillCfg::sources_mut) {
        if let Some(new) = map(s) {
            *s = new;
        }
    }
}

/// First line of the header Glyx puts on files it writes; comments below it are its own.
pub const WRITTEN_HEADER: &str = "# Glyx configuration, written by Glyx";

/// YAML for writing back, with a header since comments are not preserved.
pub fn to_yaml<T: Serialize>(cfg: &T) -> Result<String, String> {
    let body = yaml_serde::to_string(cfg).map_err(|e| e.to_string())?;
    Ok(format!(
        "{WRITTEN_HEADER} from Settings or an import. Comments are not kept;\n\
         # earlier versions are in glyx.yml.bak and the backup folder. Reference: docs/settings.md\n\n{body}"
    ))
}

fn file_name(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

pub fn validate(cfg: &Config) -> Result<(), String> {
    if !["dark", "light", "system", "time"].contains(&cfg.theme.preset.as_str()) {
        return Err(format!("theme.preset must be dark, light, system or time (got \"{}\")", cfg.theme.preset));
    }
    if !is_skin_id(&cfg.theme.skin) {
        let ids: Vec<&str> = SKINS.iter().map(|(id, _)| *id).collect();
        return Err(format!("theme.skin must be one of {}, or a skin of a package as <package>/<id> (got \"{}\")", ids.join(", "), cfg.theme.skin));
    }
    if !MOTIONS.contains(&cfg.theme.motion.as_str()) {
        return Err(format!("theme.motion must be full, reduced or off (got \"{}\")", cfg.theme.motion));
    }
    if !SPEEDS.contains(&cfg.theme.speed.as_str()) {
        return Err(format!("theme.speed must be relaxed, normal or snappy (got \"{}\")", cfg.theme.speed));
    }
    if !["normal", "top", "widget", "tray"].contains(&cfg.window.mode.as_str()) {
        return Err(format!("window.mode must be normal, top, widget or tray (got \"{}\")", cfg.window.mode));
    }
    if !(0.2..=1.0).contains(&cfg.window.opacity) {
        return Err("window.opacity must be between 0.2 and 1.0".into());
    }
    if !BACKDROPS.contains(&cfg.window.backdrop.as_str()) {
        return Err(format!("window.backdrop must be one of {} (got \"{}\")", BACKDROPS.join(", "), cfg.window.backdrop));
    }
    if !FRAMES.contains(&cfg.window.frames.as_str()) {
        return Err(format!("window.frames must be fade or keep (got \"{}\")", cfg.window.frames));
    }
    if !DESKTOPS.contains(&cfg.window.desktop.as_str()) {
        return Err(format!("window.desktop must be cards or window (got \"{}\")", cfg.window.desktop));
    }
    let mut pills = std::collections::HashSet::new();
    if let Some(dup) = cfg.label.pills.iter().map(PillCfg::source).find(|p| !pills.insert(*p)) {
        return Err(format!("label.pills lists \"{dup}\" twice"));
    }
    let o = &cfg.label.overlay;
    let pills = cfg.label.pills.iter().filter_map(|p| match p {
        PillCfg::Full { detail, notes, .. } => Some((detail, notes)),
        PillCfg::Source(_) => None,
    });
    for (detail, notes) in std::iter::once((&o.detail, &o.notes)).chain(pills) {
        if let Some(d) = detail.as_deref().filter(|d| !DETAIL_LEVELS.contains(d)) {
            return Err(format!("label detail must be minimal, compact, full or hover (got \"{d}\")"));
        }
        if let Some(n) = notes.as_deref().filter(|n| !NOTES_MODES.contains(n)) {
            return Err(format!("label notes must be show, hover or hide (got \"{n}\")"));
        }
    }
    validate_uses(cfg)?;
    let mut ids = std::collections::HashSet::new();
    let widgets = cfg.pages.iter().flat_map(|p| &p.widgets);
    for id in widgets.filter_map(|w| w.id.as_deref()) {
        if !valid_widget_id(id) {
            return Err(format!("widget id \"{id}\" may only use letters, digits, - and _ (at most 40)"));
        }
        if !ids.insert(id) {
            return Err(format!("widget id \"{id}\" is used twice"));
        }
    }
    if !["top-left", "top-right", "bottom-left", "bottom-right"].contains(&cfg.label.overlay.corner.as_str()) {
        return Err(format!("label.overlay.corner must be top-left, top-right, bottom-left or bottom-right (got \"{}\")", cfg.label.overlay.corner));
    }
    if !(0.3..=1.0).contains(&cfg.label.overlay.opacity) {
        return Err("label.overlay.opacity must be between 0.3 and 1.0".into());
    }
    // A widget's own fields (refresh, config, x, cols…) are checked per widget in state.rs, so
    // one bad widget does not stop the whole dashboard.
    for (pi, page) in cfg.pages.iter().enumerate() {
        if !PAGE_MODES.contains(&page.mode.as_str()) {
            return Err(format!("pages[{pi}].mode must be dynamic or fit (got \"{}\")", page.mode));
        }
        if !PAGE_GRIDS.contains(&page.grid) {
            return Err(format!("pages[{pi}].grid must be 24, 36 or 48 (got {})", page.grid));
        }
        if let Some(s) = page.theme.skin.as_deref().filter(|s| !is_skin_id(s)) {
            let ids: Vec<&str> = SKINS.iter().map(|(id, _)| *id).collect();
            return Err(format!("pages[{pi}].theme.skin must be one of {} (got \"{s}\")", ids.join(", ")));
        }
    }
    validate_profiles(&cfg.profiles)?;
    validate_moments(&cfg.moments)
}

/// docs/profiles.md §6.3: a widget is either one of its own (`plugin`) or another placed again
/// (`use`), never both; one placed again has no id or options of its own. One that names no
/// widget is only a warning (`use_warnings`).
fn validate_uses(cfg: &Config) -> Result<(), String> {
    for (pi, page) in cfg.pages.iter().enumerate() {
        for (wi, w) in page.widgets.iter().enumerate() {
            let at = format!("pages[{pi}].widgets[{wi}]");
            match &w.uses {
                None if w.plugin.is_empty() => return Err(format!("{at} needs a plugin, or use: the id of a widget to show again")),
                None => {}
                Some(_) if !w.plugin.is_empty() => return Err(format!("{at} has both plugin and use: a widget shown again has the other's plugin")),
                Some(_) if w.id.is_some() => return Err(format!("{at} has both id and use: a widget shown again goes by the other's id")),
                Some(u) if !valid_widget_id(u) => return Err(format!("{at}.use may only use letters, digits, - and _ (at most 40, got \"{u}\")")),
                Some(_) => {}
            }
        }
    }
    Ok(())
}

/// The widget `id` names among those of their own (not placed again), with its page: what a
/// widget placed again (`use`) shows. Ids as `state::assign_ids` gives them, `ids`.
pub fn owner_of<'a>(cfg: &'a Config, ids: &[Vec<String>], id: &str) -> Option<(usize, usize, &'a WidgetCfg)> {
    cfg.pages.iter().zip(ids).enumerate().find_map(|(pi, (p, ids))| {
        p.widgets.iter().zip(ids).enumerate().find(|(_, (w, wid))| w.uses.is_none() && *wid == id).map(|(wi, (w, _))| (pi, wi, w))
    })
}

/// Widgets placed again whose widget is not there, or is on the same page already (one card
/// cannot be in two places at once): they show as a card that says so.
pub fn use_warnings(cfg: &Config, ids: &[Vec<String>]) -> Vec<String> {
    let mut out = Vec::new();
    for (pi, page) in cfg.pages.iter().enumerate() {
        for w in &page.widgets {
            let Some(u) = w.uses.as_deref() else { continue };
            match owner_of(cfg, ids, u) {
                None => out.push(format!("A widget on page \"{}\" shows widget \"{u}\" again, which is not there", page.name)),
                Some((op, ..)) if op == pi => out.push(format!("Widget \"{u}\" is on page \"{}\" twice; it shows once", page.name)),
                Some(_) if page.widgets.iter().filter(|x| x.uses.as_deref() == Some(u)).count() > 1 => {
                    out.push(format!("Widget \"{u}\" is on page \"{}\" twice; it shows once", page.name))
                }
                Some(_) => {}
            }
        }
    }
    out.dedup();
    out
}

/// docs/profiles.md §4.1: each profile has a plain id of its own and a name. A page or a moment
/// naming one that is not there is only a warning (`moment_warnings`).
fn validate_profiles(profiles: &[Profile]) -> Result<(), String> {
    let mut ids = std::collections::HashSet::new();
    for (i, p) in profiles.iter().enumerate() {
        if !valid_widget_id(&p.id) {
            return Err(format!("profiles[{i}].id may only use letters, digits, - and _ (at most 40, got \"{}\")", p.id));
        }
        if !ids.insert(p.id.as_str()) {
            return Err(format!("profile id \"{}\" is used twice", p.id));
        }
        if p.name.trim().is_empty() {
            return Err(format!("profiles[{i}].name must not be empty"));
        }
    }
    Ok(())
}

/// Puts the default in place of each value this Glyx does not know: a newer Glyx may write
/// skins, modes and options this one has never heard of, and the file must still load (it is
/// the same file when the user goes back to this version, or syncs it to a computer that has
/// it). Returns a warning for each. Values that cannot be right in any version (an opacity out
/// of range, a widget id used twice) are still errors (`validate`).
fn defaults_for_unknown(cfg: &mut Config) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut warn = |field: &str, got: &str, used: &str| out.push((format!("glyx.yml: {field} \"{got}\" is not one this version of Glyx knows; it uses {used}"), field_pointer(field)));
    let presets = ["dark", "light", "system", "time"];
    let fix = |field: &str, value: &mut String, known: &dyn Fn(&str) -> bool, default: &str, warn: &mut dyn FnMut(&str, &str, &str)| {
        if !known(value) {
            warn(field, value, default);
            *value = default.to_string();
        }
    };
    let defaults = Config::default();
    fix("theme.preset", &mut cfg.theme.preset, &|v| presets.contains(&v), &defaults.theme.preset, &mut warn);
    fix("theme.skin", &mut cfg.theme.skin, &is_skin_id, DEFAULT_SKIN, &mut warn);
    fix("theme.motion", &mut cfg.theme.motion, &|v| MOTIONS.contains(&v), "full", &mut warn);
    fix("theme.speed", &mut cfg.theme.speed, &|v| SPEEDS.contains(&v), "normal", &mut warn);
    // A color as Settings writes one, or a name: the shell puts it into its own styles, and a
    // template's accent is taken with its look (import).
    let color = |a: &String| a.strip_prefix('#').map_or(a.len() <= 32 && !a.is_empty() && a.chars().all(|c| c.is_ascii_alphabetic()), |hex| matches!(hex.len(), 3 | 4 | 6 | 8) && hex.chars().all(|c| c.is_ascii_hexdigit()));
    if let Some(a) = cfg.theme.accent.take_if(|a| !color(a)) {
        warn("theme.accent", &a, "the skin's own accent");
    }
    fix("window.mode", &mut cfg.window.mode, &|v| ["normal", "top", "widget", "tray"].contains(&v), &defaults.window.mode, &mut warn);
    fix("window.backdrop", &mut cfg.window.backdrop, &|v| BACKDROPS.contains(&v), &defaults.window.backdrop, &mut warn);
    fix("window.frames", &mut cfg.window.frames, &|v| FRAMES.contains(&v), &defaults.window.frames, &mut warn);
    fix("window.desktop", &mut cfg.window.desktop, &|v| DESKTOPS.contains(&v), &defaults.window.desktop, &mut warn);
    fix("label.overlay.corner", &mut cfg.label.overlay.corner, &|v| ["top-left", "top-right", "bottom-left", "bottom-right"].contains(&v), &defaults.label.overlay.corner, &mut warn);
    let level = |field: &str, detail: &mut Option<String>, notes: &mut Option<String>, warn: &mut dyn FnMut(&str, &str, &str)| {
        if let Some(d) = detail.take_if(|d| !DETAIL_LEVELS.contains(&d.as_str())) {
            warn(&format!("{field}.detail"), &d, "the overlay's detail");
        }
        if let Some(n) = notes.take_if(|n| !NOTES_MODES.contains(&n.as_str())) {
            warn(&format!("{field}.notes"), &n, "the overlay's detail");
        }
    };
    let o = &mut cfg.label.overlay;
    level("label.overlay", &mut o.detail, &mut o.notes, &mut warn);
    for (i, p) in cfg.label.pills.iter_mut().enumerate() {
        if let PillCfg::Full { detail, notes, .. } = p {
            level(&format!("label.pills[{i}]"), detail, notes, &mut warn);
        }
    }
    for (i, page) in cfg.pages.iter_mut().enumerate() {
        fix(&format!("pages[{i}].mode"), &mut page.mode, &|v| PAGE_MODES.contains(&v), "dynamic", &mut warn);
        // The next wider one, which has room for the places written; else the widest.
        if !PAGE_GRIDS.contains(&page.grid) {
            let used = PAGE_GRIDS.into_iter().find(|g| *g >= page.grid).unwrap_or(48);
            warn(&format!("pages[{i}].grid"), &page.grid.to_string(), &format!("{used} cells"));
            page.grid = used;
        }
        if let Some(s) = page.theme.skin.take_if(|s| !is_skin_id(s)) {
            warn(&format!("pages[{i}].theme.skin"), &s, "the app's skin");
        }
    }
    // A moment this version cannot place in the day is left out; a look it does not know is not laid.
    let mut kept = Vec::new();
    for (i, mut m) in std::mem::take(&mut cfg.moments).into_iter().enumerate() {
        let field = format!("moments[{i}]");
        if m.name.trim().is_empty() {
            out.push((format!("glyx.yml: {field} has no name; it is left out"), field_pointer(&field)));
            continue;
        }
        if m.minute().is_none() {
            out.push((format!("glyx.yml: {field}.at must be a time as HH:MM, from 00:00 to 23:59 (got \"{}\"); the moment is left out", m.at), field_pointer(&field)));
            continue;
        }
        if let Err(e) = m.day_set() {
            out.push((format!("glyx.yml: {field}.days {e}; the moment is left out"), field_pointer(&field)));
            continue;
        }
        if let Some(s) = m.theme.skin.take_if(|s| !SKINS.iter().any(|(id, _)| id == s)) {
            out.push((format!("glyx.yml: {field}.theme.skin \"{s}\" is not one this version of Glyx knows; the moment keeps the skin"), field_pointer(&format!("{field}.theme.skin"))));
        }
        if let Some(p) = m.theme.preset.take_if(|p| !presets.contains(&p.as_str())) {
            out.push((format!("glyx.yml: {field}.theme.preset \"{p}\" is not one this version of Glyx knows; the moment keeps the scheme"), field_pointer(&format!("{field}.theme.preset"))));
        }
        kept.push(m);
    }
    cfg.moments = kept;
    out
}

/// A field as a warning names it (`pages[2].theme.skin`) as a JSON Pointer (`/pages/2/theme/skin`).
pub fn field_pointer(field: &str) -> String {
    let mut out = String::new();
    for part in field.split('.') {
        let (name, rest) = part.split_once('[').unwrap_or((part, ""));
        out.push('/');
        out.push_str(&name.replace('~', "~0").replace('/', "~1"));
        for i in rest.split('[').map(|i| i.trim_end_matches(']')).filter(|i| !i.is_empty()) {
            out.push('/');
            out.push_str(i);
        }
    }
    out
}

/// docs/moments.md §3. A moment naming a page that is not there is only a warning
/// (`moment_warnings`): it still sets its theme.
fn validate_moments(moments: &[Moment]) -> Result<(), String> {
    let mut taken: Vec<(u32, [bool; 7], usize)> = Vec::new();
    for (i, m) in moments.iter().enumerate() {
        if m.name.trim().is_empty() {
            return Err(format!("moments[{i}].name must not be empty"));
        }
        let Some(minute) = m.minute() else {
            return Err(format!("moments[{i}].at must be a time as HH:MM, from 00:00 to 23:59 (got \"{}\")", m.at));
        };
        let days = m.day_set().map_err(|e| format!("moments[{i}].days {e}"))?;
        if let Some(s) = m.theme.skin.as_deref().filter(|s| !SKINS.iter().any(|(id, _)| id == s)) {
            let ids: Vec<&str> = SKINS.iter().map(|(id, _)| *id).collect();
            return Err(format!("moments[{i}].theme.skin must be one of {} (got \"{s}\")", ids.join(", ")));
        }
        if let Some(p) = m.theme.preset.as_deref().filter(|p| !["dark", "light", "system", "time"].contains(p)) {
            return Err(format!("moments[{i}].theme.preset must be dark, light, system or time (got \"{p}\")"));
        }
        // Two moments starting at the same time on the same day: which one runs is anyone's guess.
        if let Some((_, _, j)) = taken.iter().find(|(t, d, _)| *t == minute && d.iter().zip(&days).any(|(a, b)| *a && *b)) {
            return Err(format!("moments[{i}] starts at {} like moments[{j}] on the same day", m.at));
        }
        taken.push((minute, days, i));
    }
    Ok(())
}

/// Moments that name a page or a profile the config does not have: they change the theme but
/// no page. Pages in a profile that is not there: they show in the first (docs/profiles.md §4.1).
pub fn moment_warnings(cfg: &Config) -> Vec<String> {
    let known = |id: &str| cfg.profiles.iter().any(|p| p.id == id);
    let pages = cfg.pages.iter().filter_map(|p| p.profile.as_deref().filter(|id| !known(id)).map(|id| format!("Page \"{}\" is in profile \"{id}\", which is not there; it shows in the first profile", p.name)));
    let profiles = cfg.moments.iter().filter_map(|m| m.profile.as_deref().filter(|id| !known(id)).map(|id| format!("Moment \"{}\" opens profile \"{id}\", which is not there; it only changes the theme", m.name)));
    let moments = cfg.moments.iter().filter_map(|m| m.page.as_deref().filter(|p| !cfg.pages.iter().any(|x| x.name == *p)).map(|p| format!("Moment \"{}\" opens page \"{p}\", which is not there; it only changes the theme", m.name)));
    pages.chain(profiles).chain(moments).collect()
}

/// Widget ids appear in label sources (`id#channel`) and secret names, so keep them plain.
pub(crate) fn valid_widget_id(id: &str) -> bool {
    (1..=40).contains(&id.len()) && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// The longest time `parse_duration` reads: a hundred years (a state's `maxAge` may be years).
/// What it returns is added to `Instant`s (the scheduler's next refresh, a cached response's
/// end), and that addition panics when it overflows; a refresh of "18446744073709551615s" in a
/// template would end Glyx at every start.
pub const MAX_DURATION: Duration = Duration::from_secs(36_500 * 86_400);

/// Parses "500ms", "30s", "5m", "1h", "1d". "0" means zero. None for anything else, a time
/// over `MAX_DURATION` included.
pub fn parse_duration(s: &str) -> Option<Duration> {
    let s = s.trim();
    if s == "0" {
        return Some(Duration::ZERO);
    }
    let split = s.find(|c: char| !c.is_ascii_digit())?;
    let (num, unit) = s.split_at(split);
    let n: u64 = num.parse().ok()?;
    let d = match unit {
        "ms" => Duration::from_millis(n),
        "s" => Duration::from_secs(n),
        "m" => Duration::from_secs(n.checked_mul(60)?),
        "h" => Duration::from_secs(n.checked_mul(3600)?),
        "d" => Duration::from_secs(n.checked_mul(86_400)?),
        _ => return None,
    };
    (d <= MAX_DURATION).then_some(d)
}

fn is_config_file(p: &Path) -> bool {
    p.file_name().and_then(|n| n.to_str()).is_some_and(|n| FILE_NAMES.contains(&n))
}

/// Reloads config and tells the shell to re-render.
pub fn reload<R: tauri::Runtime>(app: &AppHandle<R>) {
    let state = app.state::<AppState>();
    let mode = state.reload();
    crate::window::apply_mode(app, &mode);
    state.label.reconfigure(app);
    crate::packs::ensure(app, false);
    let _ = app.emit_to("main", "glyx:config", ());
}

/// Watches the config folder and reloads (debounced) when the config file changes.
pub fn watch(app: AppHandle) {
    let dir = app.state::<AppState>().paths.config_dir.clone();
    let (tx, rx) = mpsc::channel::<()>();
    let watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if let Ok(ev) = res {
            if ev.paths.iter().any(|p| is_config_file(p)) {
                let _ = tx.send(());
            }
        }
    });
    let mut watcher = match watcher {
        Ok(w) => w,
        Err(e) => {
            log::warn!("config watcher unavailable: {e}");
            return;
        }
    };
    if let Err(e) = watcher.watch(&dir, RecursiveMode::NonRecursive) {
        log::warn!("cannot watch {}: {e}", dir.display());
        return;
    }
    let watching = std::thread::Builder::new().name("glyx-config-watch".into()).spawn(move || {
        let _keep_alive = watcher;
        while rx.recv().is_ok() {
            std::thread::sleep(Duration::from_millis(300));
            while rx.try_recv().is_ok() {}
            // Skip files that did not change, such as a save from Settings that already reloaded.
            let (path, loaded) = {
                let state = app.state::<AppState>();
                let rt = state.runtime.read().unwrap();
                (rt.config_path.clone(), rt.rev.clone())
            };
            let unchanged = std::fs::read_to_string(&path).is_ok_and(|t| crate::settings::rev(&t) == loaded);
            if !unchanged {
                reload(&app);
            }
        }
    });
    if let Err(e) = watching {
        log::warn!("cannot watch glyx.yml: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An app's own instance id round-trips and is never a widget id glyx.yml could hold.
    #[test]
    fn app_ids() {
        assert_eq!(app_id("glyx.notes"), "@app:glyx.notes");
        assert_eq!(app_of(&app_id("glyx.notes")), Some("glyx.notes"));
        assert_eq!(app_of("notes-1"), None);
        assert_eq!(app_of(&service_id("glyx.notes")), None);
        assert!(!valid_widget_id(&app_id("glyx.notes")));
    }

    #[test]
    fn durations() {
        assert_eq!(parse_duration("30s"), Some(Duration::from_secs(30)));
        assert_eq!(parse_duration("5m"), Some(Duration::from_secs(300)));
        assert_eq!(parse_duration("0"), Some(Duration::ZERO));
        assert_eq!(parse_duration("5x"), None);
        assert_eq!(parse_duration("m"), None);
        // Nothing that could overflow an Instant when added to it.
        assert_eq!(parse_duration("36500d"), Some(MAX_DURATION));
        assert_eq!(parse_duration("36501d"), None);
        assert_eq!(parse_duration("18446744073709551615s"), None);
        assert_eq!(parse_duration("18446744073709551615d"), None);
        assert_eq!(parse_duration("18446744073709551615ms"), None);
        assert!(std::time::Instant::now().checked_add(MAX_DURATION.mul_f64(1.2)).is_some());
    }

    #[test]
    fn json_and_yaml_round_trip() {
        let yaml = parse(SAMPLE).unwrap();
        let json = parse(&serde_json::to_string(&yaml).unwrap()).unwrap();
        let again = parse(&to_yaml(&json).unwrap()).unwrap();
        assert_eq!(serde_json::to_value(&yaml).unwrap(), serde_json::to_value(&again).unwrap());
        // A mode this version does not know: the default, with a warning.
        let later = parse("{ \"window\": { \"mode\": \"fullscreen\" } }").unwrap();
        assert_eq!((later.window.mode.as_str(), later.warnings.len()), ("normal", 1));
    }

    #[test]
    fn skins() {
        let theme = |skin: &str, preset: &str| Theme { skin: skin.into(), preset: preset.into(), ..Theme::default() };
        assert_eq!(theme("glyx", "system").scheme(&[], TimeScheme::Unknown), "system");
        assert_eq!(theme("paper", "dark").scheme(&[], TimeScheme::Unknown), "dark");
        assert_eq!(theme("nasa", "light").scheme(&[], TimeScheme::Unknown), "dark");
        assert_eq!(theme("ocean", "system").scheme(&[], TimeScheme::Unknown), "dark");
        assert!(parse("theme: { skin: paper }").is_ok());
        let warned = |yaml: &str, field: &str| parse(yaml).unwrap().warnings.iter().any(|w| w.contains(field));
        assert!(warned("theme: { skin: blue }", "theme.skin"));
        assert!(parse("theme: { motion: off }").is_ok());
        assert!(warned("theme: { motion: slow }", "theme.motion"));
        assert!(parse("theme: { speed: snappy }").is_ok());
        assert!(warned("theme: { speed: warp }", "theme.speed"));
        assert!(parse("window: { frames: keep }").is_ok());
        assert!(warned("window: { frames: bold }", "window.frames"));
        assert!(parse("window: { desktop: window }").is_ok());
        assert!(warned("window: { desktop: glass }", "window.desktop"));
        assert_eq!(theme("tet", "dark").scheme(&[], TimeScheme::Unknown), "light");
        assert!(parse("theme: { preset: time }").is_ok());
        assert_eq!(theme("ocean", "time").scheme(&[], TimeScheme::Unknown), "dark");
        // The `time` preset: what the shell said it is now, `system` until it says.
        assert_eq!(theme("glyx", "time").scheme(&[], TimeScheme::Unknown), "system");
        assert_eq!(theme("glyx", "time").scheme(&[], TimeScheme::parse("light")), "light");
        assert_eq!(theme("glyx", "time").scheme(&[], TimeScheme::parse("dark")), "dark");
        assert!(parse("pages: [{ name: A, theme: { skin: neon } }]").is_ok());
        assert!(warned("pages: [{ name: A, theme: { skin: blue } }]", "pages[0].theme.skin"));
        // A package's skin, `<package>/<id>`: written so, whether or not it is installed; its schemes come from it.
        assert!(parse("theme: { skin: cleon.dusk/dusk }").is_ok());
        assert_eq!(parse("theme: { skin: dusk/Dusk! }").unwrap().theme.skin, DEFAULT_SKIN);
        let user: UserSkins = vec![("cleon.test/night".into(), vec!["dark".into()])];
        assert_eq!(theme("cleon.test/night", "light").scheme(&user, TimeScheme::Unknown), "dark");
        assert_eq!(theme("cleon.missing/x", "light").scheme(&user, TimeScheme::Unknown), "light");
        assert!(!to_yaml(&serde_json::to_value(parse("pages: [{ name: A }]").unwrap()).unwrap()).unwrap().contains("theme:
  skin"));
        // The default skin is not written, so files from before skins stay as they were.
        let written = to_yaml(&serde_json::to_value(Config::default()).unwrap()).unwrap();
        assert!(!written.contains("skin") && !written.contains("motion"));
    }

    #[test]
    fn profiles() {
        let cfg = parse(
            "profiles: [{ id: p-o, name: Office, device: OFFICE }, { id: p-h, name: Home }]\n\
             pages: [{ name: Work, profile: p-o }, { name: Media, profile: p-h }, { name: Lost, profile: p-x }]\n\
             moments: [{ name: Night, at: '21:00', profile: p-h }, { name: Gone, at: '07:00', profile: p-y }]",
        )
        .unwrap();
        assert_eq!((cfg.profiles[0].device.as_deref(), cfg.profiles[1].device.as_deref(), cfg.pages[1].profile.as_deref()), (Some("OFFICE"), None, Some("p-h")));
        // A page or a moment in a profile that is not there only warns.
        let w = moment_warnings(&cfg);
        assert_eq!(w.len(), 2, "{w:?}");
        assert!(w[0].contains("\"Lost\"") && w[1].contains("\"Gone\""));
        // Written back as read, and not at all when there are none.
        let written = to_yaml(&serde_json::to_value(&cfg).unwrap()).unwrap();
        assert_eq!(parse(&written).unwrap().profiles, cfg.profiles);
        assert!(!to_yaml(&serde_json::to_value(parse("pages: [{ name: A }]").unwrap()).unwrap()).unwrap().contains("profile"));
        let err = |yaml: &str| parse(yaml).unwrap_err();
        assert!(err("profiles: [{ id: a, name: A }, { id: a, name: B }]").contains("used twice"));
        assert!(err("profiles: [{ id: 'a b', name: A }]").contains("profiles[0].id"));
        assert!(err("profiles: [{ id: a, name: ' ' }]").contains("profiles[0].name"));
    }

    #[test]
    fn the_title_bar_hidden_in_every_mode_is_kept_and_not_written_while_off() {
        assert!(parse("window: { autoHideTitle: true }\npages: []").unwrap().window.auto_hide_title);
        let off = parse("pages: []").unwrap();
        assert!(!off.window.auto_hide_title);
        assert!(!to_yaml(&serde_json::to_value(&off).unwrap()).unwrap().contains("autoHideTitle"));
    }

    #[test]
    fn a_widget_placed_again_on_another_page() {
        let cfg = parse(
            "pages:\n\
             - { name: Work, widgets: [{ plugin: glyx.notes }, { plugin: glyx.clock, id: c }] }\n\
             - { name: Home, widgets: [{ use: notes-1, x: 6, cols: 8 }, { use: c }, { use: gone }] }\n\
             - { name: Twice, widgets: [{ use: c }, { use: c }] }",
        )
        .unwrap();
        let ids = crate::state::assign_ids(&cfg);
        // It has the id of the widget it shows, and does not take it from one with none written.
        assert_eq!(ids, [vec!["notes-1", "c"], vec!["notes-1", "c", "gone"], vec!["c", "c"]]);
        assert_eq!(owner_of(&cfg, &ids, "notes-1").map(|(pi, wi, w)| (pi, wi, w.plugin.as_str())), Some((0, 0, "glyx.notes")));
        assert_eq!(cfg.pages[1].widgets[0].uses.as_deref(), Some("notes-1"));
        let w = use_warnings(&cfg, &ids);
        assert_eq!(w.len(), 2, "{w:?}");
        assert!(w[0].contains("\"gone\"") && w[1].contains("\"Twice\" twice"));
        // Written back as read: `use`, and no empty plugin.
        let written = to_yaml(&serde_json::to_value(&cfg.pages[1].widgets[0]).unwrap()).unwrap();
        assert!(written.contains("use: notes-1") && !written.contains("plugin"), "{written}");
        let err = |yaml: &str| parse(yaml).unwrap_err();
        assert!(err("pages: [{ name: A, widgets: [{ x: 1 }] }]").contains("needs a plugin, or use"));
        assert!(err("pages: [{ name: A, widgets: [{ plugin: glyx.clock, use: c }] }]").contains("both plugin and use"));
        assert!(err("pages: [{ name: A, widgets: [{ use: c, id: d }] }]").contains("both id and use"));
        assert!(err("pages: [{ name: A, widgets: [{ use: 'a b' }] }]").contains("widgets[0].use"));
    }

    #[test]
    fn moments() {
        let cfg = parse(
            "pages: [{ name: Morning }, { name: Night }]\n\
             moments:\n\
             - { name: Morning, at: '06:00', days: weekdays, page: Morning, theme: { skin: nature, preset: light } }\n\
             - { name: Weekend, at: '08:30', days: [sat, sun] }\n\
             - { name: Night, at: '21:00', page: Night, theme: { skin: lofi, accent: '#e8a15c' } }",
        )
        .unwrap();
        assert_eq!(cfg.moments.len(), 3);
        assert_eq!(cfg.moments[0].minute(), Some(360));
        assert_eq!(cfg.moments[1].day_set().unwrap(), [false, false, false, false, false, true, true]);
        assert!(moment_warnings(&cfg).is_empty());
        // Written back as read, and not at all when there are none.
        let written = to_yaml(&serde_json::to_value(&cfg).unwrap()).unwrap();
        assert_eq!(parse(&written).unwrap().moments, cfg.moments);
        assert!(!to_yaml(&serde_json::to_value(Config::default()).unwrap()).unwrap().contains("moments"));

        let err = |yaml: &str| parse(&format!("moments:\n{yaml}")).unwrap_err();
        // What this version cannot place in the day leaves the moment out, with a warning; a look
        // it does not know is not laid. The file still loads.
        let warned = |yaml: &str| {
            let cfg = parse(&format!("moments:\n{yaml}")).unwrap();
            (cfg.moments.len(), cfg.warnings.join(" "))
        };
        let out = |yaml: &str, says: &str| {
            let (n, w) = warned(yaml);
            assert!(n == 0 && w.contains(says), "{yaml}: {w}");
        };
        out("- { name: A, at: '6:00' }", "moments[0].at");
        out("- { name: A, at: '24:00' }", "moments[0].at");
        out("- { name: ' ', at: '06:00' }", "moments[0] has no name");
        out("- { name: A, at: '06:00', days: sometimes }", "moments[0].days");
        out("- { name: A, at: '06:00', days: [mon, funday] }", "funday");
        out("- { name: A, at: '06:00', days: [] }", "no day");
        let (n, w) = warned("- { name: A, at: '06:00', theme: { skin: blue, preset: dim } }");
        assert!(n == 1 && w.contains("moments[0].theme.skin") && w.contains("moments[0].theme.preset"), "{w}");
        // The same time is fine on days that do not meet, not on a day both run.
        assert!(parse("moments:\n- { name: A, at: '07:00', days: weekdays }\n- { name: B, at: '07:00', days: weekend }").is_ok());
        assert!(err("- { name: A, at: '07:00', days: weekdays }\n- { name: B, at: '07:00', days: [fri] }").contains("moments[1] starts at 07:00 like moments[0]"));
        // A page that is not there only warns.
        let cfg = parse("pages: [{ name: A }]\nmoments: [{ name: Night, at: '21:00', page: Gone }]").unwrap();
        assert_eq!(moment_warnings(&cfg).len(), 1);
    }

    #[test]
    fn a_page_has_24_cells_across_unless_it_says_so() {
        let cfg = parse("pages: [{ name: A }, { name: B, grid: 48 }]").unwrap();
        assert_eq!((cfg.pages[0].grid, cfg.pages[1].grid, cfg.warnings.len()), (24, 48, 0));
        // Only another grid is written.
        let out = serde_json::to_value(&cfg).unwrap();
        assert_eq!((out["pages"][0].get("grid"), &out["pages"][1]["grid"]), (None, &serde_json::json!(48)));
    }

    #[test]
    fn unknown_values_are_warnings_not_errors() {
        let cfg = parse(
            "theme: { preset: dusk, skin: blue, motion: slow }\n\
             window: { mode: island, backdrop: glass }\n\
             label: { overlay: { corner: middle, detail: tiny }, pills: [{ source: clock, detail: huge }] }\n\
             pages: [{ name: A, mode: wall, grid: 30 }]",
        )
        .unwrap();
        assert_eq!((cfg.theme.preset.as_str(), cfg.theme.skin.as_str(), cfg.theme.motion.as_str()), ("dark", DEFAULT_SKIN, "full"));
        assert_eq!((cfg.window.mode.as_str(), cfg.window.backdrop.as_str()), ("normal", "auto"));
        assert_eq!((cfg.label.overlay.corner.as_str(), cfg.label.overlay.detail()), ("bottom-right", "full"));
        assert_eq!(cfg.label.pills[0].detail(&cfg.label.overlay), "full");
        assert_eq!((cfg.pages[0].mode.as_str(), cfg.pages[0].grid), ("dynamic", 36));
        assert_eq!(cfg.warnings.len(), 10, "{:?}", cfg.warnings);
        // What no version accepts is still an error.
        assert!(parse("window: { opacity: 3 }").is_err());
        assert!(parse("pages: [{ name: A, widgets: [{ plugin: a, id: x }, { plugin: b, id: x }] }]").is_err());
        // A first run writes the sample; a folder that had a config (a backup) gets none again.
        let dir = std::env::temp_dir().join(format!("glyx-locate-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(locate(&dir, false).unwrap(), None);
        assert!(!dir.exists());
        let p = locate(&dir, true).unwrap().unwrap();
        assert_eq!(std::fs::read_to_string(&p).unwrap(), SAMPLE);
        std::fs::write(dir.join("glyx.yml.bak"), SAMPLE).unwrap();
        std::fs::remove_file(&p).unwrap();
        assert_eq!(locate(&dir, true).unwrap(), None);
        assert!(!p.exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn sample_is_valid() {
        let cfg: Config = yaml_serde::from_str(SAMPLE).unwrap();
        validate(&cfg).unwrap();
        assert!(!cfg.pages.is_empty());
    }

    #[test]
    fn label_sources() {
        assert_eq!(split_source("glyx.ai-usage#claude"), ("glyx.ai-usage", "claude"));
        assert_eq!(split_source("cpu-box"), ("cpu-box", ""));
        let dup_pill: Config = yaml_serde::from_str("label: { pills: [a, a] }").unwrap();
        assert!(validate(&dup_pill).is_err());
        let dup_id: Config = yaml_serde::from_str(
            "pages: [{ name: x, widgets: [{ plugin: p, id: a }, { plugin: q, id: a }] }]",
        )
        .unwrap();
        assert!(validate(&dup_id).is_err());
        let bad_id: Config =
            yaml_serde::from_str("pages: [{ name: x, widgets: [{ plugin: p, id: \"a#b\" }] }]").unwrap();
        assert!(validate(&bad_id).is_err());
    }

    #[test]
    fn ai_usage_split() {
        let cfg = parse(
            r#"
label:
  tray: glyx.ai-usage
  pills:
    - glyx.ai-usage#claude
    - { source: glyx.ai-usage#codex, detail: compact }
pages:
  - name: Home
    columns:
      - widgets:
          - plugin: glyx.clock
          - { plugin: glyx.ai-usage, id: ai, height: 359, config: { providers: [claude, codex], budget5h: 10, showSessions: true } }
          - { plugin: glyx.ai-usage, id: only, config: { providers: [codex] } }
"#,
        )
        .unwrap();
        let w = &cfg.pages[0].widgets;
        let got: Vec<_> = w.iter().map(|w| (w.plugin.as_str(), w.id.as_deref())).collect();
        assert_eq!(got, vec![
            ("glyx.clock", None),
            ("glyx.claude-usage", Some("ai")),
            ("glyx.chatgpt-usage", Some("ai-chatgpt")),
            ("glyx.chatgpt-usage", Some("only")),
        ]);
        assert_eq!(w[1].config, serde_json::json!({ "budget5h": 10 }));
        assert_eq!(w[2].config, serde_json::json!({}));
        assert!(w[1].height.is_none());
        assert_eq!(cfg.label.tray.as_deref(), Some("glyx.claude-usage"));
        let pills: Vec<_> = cfg.label.pills.iter().map(PillCfg::source).collect();
        assert_eq!(pills, vec!["glyx.claude-usage", "glyx.chatgpt-usage"]);
        assert!(has_retired_plugins(&serde_json::json!({ "label": { "pills": ["glyx.ai-usage#codex"] } })));
        assert!(!has_retired_plugins(&serde_json::to_value(&cfg).unwrap()));
        let ids = parse("label: { pills: [ai#codex, ai#claude] }
pages: [{ name: H, columns: [{ widgets: [{ plugin: glyx.ai-usage, id: ai }] }] }]").unwrap();
        assert_eq!(ids.label.pills.iter().map(PillCfg::source).collect::<Vec<_>>(), vec!["ai-chatgpt", "ai"]);
    }

    /// Settings writes back a file with retired plugins migrated: keys a later Glyx added (a
    /// section, a setting of the theme) stay as written, not dropped through `Config`.
    #[test]
    fn a_migration_for_a_save_keeps_what_a_later_glyx_wrote() {
        let file = serde_json::json!({
            "later": { "x": 1 },
            "theme": { "preset": "light", "glow": 3 },
            "pages": [{ "name": "H", "widgets": [{ "plugin": "glyx.ai-usage", "id": "ai" }] }],
        });
        let out = migrated_value(&file).unwrap();
        assert_eq!(out["later"], serde_json::json!({ "x": 1 }));
        assert_eq!(out["theme"]["glow"], serde_json::json!(3));
        assert_eq!(out["theme"]["preset"], serde_json::json!("light"));
        assert!(!has_retired_plugins(&out));
    }

    #[test]
    fn columns_become_the_free_grid() {
        let mut v: Value = yaml_serde::from_str(
            r#"
pages:
  - name: Home
    alignBottoms: true
    columns:
      - size: small
        widgets:
          - { plugin: glyx.clock, id: c }
          - { plugin: glyx.timer, rows: 5, stack: s }
          - { plugin: glyx.todo, stack: s }
      - size: full
        widgets:
          - { plugin: glyx.rss, span: 2 }
          - { plugin: glyx.system, cols: 6 }
          - { plugin: glyx.keys, width: 300 }
      - size: medium
        widgets: [{ plugin: glyx.markets }]
  - name: Empty
    columns: []
"#,
        )
        .unwrap();
        assert!(columns_to_grid(&mut v));
        let home = &v["pages"][0];
        assert!(home.get("columns").is_none() && home.get("alignBottoms").is_none());
        let got: Vec<_> = home["widgets"].as_array().unwrap().iter().map(|w| {
            (w["plugin"].as_str().unwrap(), w["x"].as_u64().unwrap(), w["cols"].as_u64().unwrap(), w.get("fixed").is_some(), w["stack"].as_str())
        }).collect();
        // small 6, full 10 (24 - 6 - 8), medium 8.
        assert_eq!(got, vec![
            ("glyx.clock", 0, 6, false, None),
            ("glyx.timer", 0, 6, true, Some("s")),
            ("glyx.todo", 0, 6, false, Some("s")),
            ("glyx.rss", 6, 18, false, None),
            ("glyx.system", 6, 6, true, None),
            ("glyx.keys", 6, 6, true, None),
            ("glyx.markets", 16, 8, false, None),
        ]);
        assert!(home["widgets"].as_array().unwrap().iter().all(|w| w.get("y").is_none() && w.get("span").is_none() && w.get("width").is_none()));
        assert_eq!(v["pages"][1]["widgets"], serde_json::json!([]));
        // Already on the grid: nothing to do.
        assert!(!columns_to_grid(&mut v));
        let cfg = from_value(&v).unwrap();
        assert_eq!(cfg.pages[0].widgets[0].id.as_deref(), Some("c"));
        // Old px column sizes and too many cells are narrowed to fit.
        assert_eq!(column_cells(&[Value::from(300), Value::from("full")]), vec![6, 18]);
        assert_eq!(column_cells(&[Value::from(20), Value::from(10)]), vec![16, 8]);
    }

    #[test]
    fn pill_detail() {
        let cfg: Config = yaml_serde::from_str(
            "label: { pills: [a, { source: b, detail: minimal }, { source: c, notes: hover }], overlay: { detail: compact } }",
        )
        .unwrap();
        validate(&cfg).unwrap();
        let o = &cfg.label.overlay;
        let details: Vec<_> = cfg.label.pills.iter().map(|p| (p.source(), p.detail(o))).collect();
        assert_eq!(details, [("a", "compact"), ("b", "minimal"), ("c", "hover")]);
        // Older files: notes stands in for detail.
        let old: Config = yaml_serde::from_str("label: { overlay: { notes: hide } }").unwrap();
        assert_eq!(old.label.overlay.detail(), "compact");
        assert_eq!(OverlayCfg::default().detail(), "full");
        let bad: Config = yaml_serde::from_str("label: { pills: [{ source: a, notes: sometimes }] }").unwrap();
        assert!(validate(&bad).is_err());
        let bad: Config = yaml_serde::from_str("label: { pills: [{ source: a, detail: huge }] }").unwrap();
        assert!(validate(&bad).is_err());
        let dup: Config = yaml_serde::from_str("label: { pills: [a, { source: a }] }").unwrap();
        assert!(validate(&dup).is_err());
    }
}
