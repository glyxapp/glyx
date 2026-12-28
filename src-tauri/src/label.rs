//! Widgets shown outside the dashboard (DESIGN.md §13.1). Widgets named in `label.tray` and
//! `label.pills` may set a label per channel: the tray source draws a short text into the
//! tray icon, sets its tooltip and drives the progress bar on Glyx's taskbar button; each
//! pill source fills one overlay pill (`overlay.rs`).

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::image::Image;
use tauri::window::{ProgressBarState, ProgressBarStatus};
use tauri::{AppHandle, Manager, Runtime};

use crate::error::{CallError, Code, CallResult};
use crate::state::AppState;

const TRAY_ID: &str = "main";

/// The mark in the skin's material, as the shell last drew it (src/facet.js paintLogo): the tray's
/// icon while no widget is shown there, and the window's. None: the app's own icon.
static BRAND: Mutex<Option<Image<'static>>> = Mutex::new(None);

/// "<size>:<base64 of size × size RGBA>" as the shell sends it after "brand-icon:", or "" for the
/// app's own icon again: the pixels and their size.
fn parse_brand(spec: &str) -> Result<Option<(Vec<u8>, u32)>, String> {
    if spec.is_empty() {
        return Ok(None);
    }
    let (size, b64) = spec.split_once(':').ok_or("brand-icon:<size>:<rgba>")?;
    let size: u32 = size.parse().map_err(|_| format!("not a size: {size}"))?;
    if !(16..=64).contains(&size) {
        return Err(format!("size {size} is not 16 to 64"));
    }
    let rgba = base64::engine::general_purpose::STANDARD.decode(b64).map_err(|e| e.to_string())?;
    if rgba.len() != (size * size * 4) as usize {
        return Err(format!("{} bytes are not {size} x {size} RGBA", rgba.len()));
    }
    Ok(Some((rgba, size)))
}

/// Takes the shell's mark for the skin ("brand-icon:…", bridge.rs window_action): the window's
/// icon now, and the tray's when no widget shows there.
pub(crate) fn set_brand_icon<R: Runtime>(app: &AppHandle<R>, spec: &str) -> Result<(), String> {
    let image = parse_brand(spec)?.map(|(rgba, size)| Image::new_owned(rgba, size, size));
    *BRAND.lock().unwrap() = image;
    if let (Some(w), Some(icon)) = (app.get_webview_window("main"), brand_icon(app)) {
        let _ = w.set_icon(icon);
    }
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || handle.state::<AppState>().label.draw_tray(&handle));
    Ok(())
}

/// The mark the shell drew for the skin, or the app's own icon.
fn brand_icon<'a, R: Runtime>(app: &'a AppHandle<R>) -> Option<Image<'a>> {
    BRAND.lock().unwrap().clone().or_else(|| app.default_window_icon().cloned())
}
const MAX_TEXT: usize = 4;
const MAX_SUB_LINES: usize = 2;
const MAX_SUB_LINE: usize = 40;
const MAX_TOOLTIP: usize = 120;
const MAX_ICON_BYTES: usize = 16 * 1024;
const MIN_GAP: Duration = Duration::from_millis(500);

#[derive(Debug, Clone, Copy, PartialEq, Default, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    #[default]
    Ok,
    Warn,
    Error,
}

impl Level {
    pub fn rgb(self) -> [u8; 3] {
        match self {
            Level::Ok => [0x4c, 0xc2, 0xff],
            Level::Warn => [0xf2, 0xc9, 0x4c],
            Level::Error => [0xf8, 0x51, 0x49],
        }
    }
}

/// How much a label matters now, as its widget says it: what the smart pill (config.rs
/// `SMART_PILL`) chooses by. Not said, it follows from `level`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Stage {
    /// Nothing to show at all: not set up, no session, nothing playing.
    None,
    /// Nothing going on: a paused song, the next meeting tomorrow.
    Idle,
    /// Coming up: a meeting in the next hour, a quota at its warning.
    Soon,
    /// Under way: a timer running, a song playing.
    Now,
    /// Wants the user: a question, something that failed.
    Alert,
}

#[derive(Debug, Clone, PartialEq, Default, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct Label {
    /// Up to 4 characters: drawn into the tray icon and as the pill's large text, e.g. "29°".
    pub text: Option<String>,
    /// Up to 2 lines of 40 characters next to the text in the pill.
    pub sub: Option<String>,
    pub tooltip: Option<String>,
    /// `data:image/png;base64,...`, at most 16 KB of PNG, drawn at the left of the pill.
    pub icon: Option<String>,
    /// 0-100; a bar in the tray icon and the pill, and the progress on the taskbar button.
    pub progress: Option<f64>,
    pub level: Level,
    /// Up to 3 lines, each with its own bar, e.g. "Session ▰▰▱ 8% resets 19:40". When set,
    /// the pill shows these instead of `text` and `sub`; the tray still uses `text`.
    pub rows: Vec<Row>,
    /// The emoji a glance's icon was drawn from (the SDK's glance), which the shell may draw again
    /// in the skin's material (src/facet.js). Accepted and not used here.
    pub emoji: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stage: Option<Stage>,
}

/// The label the pill of `labels`, its sources in their order, shows: the one that matters most,
/// the earlier of two that matter as much. A pill of one source shows that one.
fn foremost<'a>(labels: impl Iterator<Item = Option<&'a Label>>) -> Option<&'a Label> {
    let stage = |l: &Label| l.stage.unwrap_or(match l.level {
        Level::Error => Stage::Alert,
        Level::Warn => Stage::Soon,
        Level::Ok => Stage::Idle,
    });
    labels.flatten().reduce(|best, l| if stage(l) > stage(best) { l } else { best })
}

#[derive(Debug, Clone, PartialEq, Default, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct Row {
    /// Up to 10 characters, e.g. "Session".
    pub name: String,
    /// Up to 8 characters, e.g. "8%".
    pub value: String,
    /// 0-100 for the row's bar; no bar when absent.
    pub progress: Option<f64>,
    pub level: Level,
    /// Up to 20 characters after the value, dimmed, e.g. "resets 19:40".
    pub note: Option<String>,
    /// Up to 30 recent values (0-100), oldest first: drawn as a small chart instead of the bar.
    pub spark: Vec<f64>,
}

const MAX_SPARK: usize = 30;

const MAX_ROWS: usize = 3;

fn clamp_progress(p: Option<f64>) -> CallResult<Option<f64>> {
    match p {
        Some(p) if !p.is_finite() => Err(CallError::bad_args("progress must be a number from 0 to 100")),
        p => Ok(p.map(|p| p.clamp(0.0, 100.0))),
    }
}

/// Keeps line breaks, drops other control characters and empty results.
fn clean(s: Option<String>) -> Option<String> {
    s.map(|t| t.chars().filter(|c| *c == '\n' || !c.is_control()).collect::<String>())
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
}

/// PNG bytes of a `data:image/png;base64,` URL.
pub fn icon_png(icon: &str) -> Option<Vec<u8>> {
    let b64 = icon.strip_prefix("data:image/png;base64,")?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(b64).ok()?;
    (bytes.len() <= MAX_ICON_BYTES && bytes.starts_with(b"\x89PNG\r\n\x1a\n")).then_some(bytes)
}

impl Label {
    /// `args` may carry a `channel`, which the caller reads; it is not part of the label.
    pub fn parse(args: &Value) -> CallResult<Self> {
        let mut args = args.clone();
        if let Some(obj) = args.as_object_mut() {
            obj.remove("channel");
        }
        let mut label: Label = serde_json::from_value(args).map_err(|e| CallError::bad_args(e.to_string()))?;
        label.text = clean(label.text).map(|t| t.replace('\n', " "));
        if label.text.as_ref().is_some_and(|t| t.chars().count() > MAX_TEXT) {
            return Err(CallError::bad_args(format!("text is limited to {MAX_TEXT} characters")));
        }
        label.sub = clean(label.sub).map(|t| {
            t.lines()
                .filter(|l| !l.trim().is_empty())
                .take(MAX_SUB_LINES)
                .map(|l| l.trim().chars().take(MAX_SUB_LINE).collect::<String>())
                .collect::<Vec<_>>()
                .join("\n")
        });
        // Tray tooltips hold 127 UTF-16 units.
        label.tooltip = clean(label.tooltip).map(|t| t.chars().take(MAX_TOOLTIP).collect());
        if label.icon.as_deref().is_some_and(|i| icon_png(i).is_none()) {
            return Err(CallError::bad_args("icon must be a data:image/png;base64 URL of at most 16 KB"));
        }
        label.progress = clamp_progress(label.progress)?;
        if label.rows.len() > MAX_ROWS {
            return Err(CallError::bad_args(format!("rows is limited to {MAX_ROWS}")));
        }
        let one_line = |s: String, max: usize| s.replace(['\n', '\r'], " ").trim().chars().take(max).collect::<String>();
        for row in &mut label.rows {
            row.name = one_line(std::mem::take(&mut row.name), 10);
            row.value = one_line(std::mem::take(&mut row.value), 8);
            row.note = clean(row.note.take()).map(|n| one_line(n, 20));
            row.progress = clamp_progress(row.progress)?;
            if row.spark.len() > MAX_SPARK || row.spark.iter().any(|v| !v.is_finite()) {
                return Err(CallError::bad_args(format!("spark takes at most {MAX_SPARK} numbers")));
            }
            row.spark.iter_mut().for_each(|v| *v = v.clamp(0.0, 100.0));
        }
        Ok(label)
    }
}

/// Where one `label` source goes: the tray when `pill` is `None`, else the pill of that name.
#[derive(Debug, Clone, PartialEq)]
pub struct Route {
    pub instance: String,
    pub channel: String,
    pub pill: Option<String>,
}

type Key = (String, String);

#[derive(Default)]
pub struct LabelHost {
    inner: Mutex<Inner>,
}

#[derive(Default)]
struct Inner {
    shown: HashMap<Key, Label>,
    at: HashMap<Key, Instant>,
}

/// The longest name of a channel nothing shows, and how many of those one widget's labels are
/// kept for (a pill added for one later shows it at once). A page names its channels itself:
/// without an end to them, a widget in a pill could fill the host's memory with labels, an
/// icon of 16 KB each, that nothing draws.
const MAX_CHANNEL: usize = 64;
const MAX_UNSHOWN: usize = 16;

impl Inner {
    /// What `pill` shows now, of the sources `routes` give it.
    fn on_pill(&self, routes: &[Route], pill: &str) -> Option<Label> {
        let its = routes.iter().filter(|r| r.pill.as_deref() == Some(pill));
        foremost(its.map(|r| self.shown.get(&(r.instance.clone(), r.channel.clone())))).cloned()
    }

    /// Whether the label of a channel nothing shows can be kept: its name is short, and its
    /// widget has few others.
    fn has_room(&self, key: &Key) -> bool {
        self.shown.contains_key(key) || (key.1.len() <= MAX_CHANNEL && self.shown.keys().filter(|k| k.0 == key.0).count() < MAX_UNSHOWN)
    }
}

impl LabelHost {
    /// `None` clears this channel: the plain Glyx tray icon, or the pill hidden.
    pub fn update<R: Runtime>(&self, app: &AppHandle<R>, instance: &str, channel: &str, label: Option<Label>) -> CallResult<()> {
        let all = app.state::<AppState>().runtime.read().unwrap().label_routes.clone();
        let routes: Vec<&Route> = all.iter().filter(|r| r.instance == instance && r.channel == channel).collect();
        let key = (instance.to_string(), channel.to_string());
        let mut inner = self.inner.lock().unwrap();
        if inner.shown.get(&key) == label.as_ref() {
            return Ok(());
        }
        if label.is_some() && routes.is_empty() && !inner.has_room(&key) {
            return Err(CallError::bad_args("too many label channels: a widget names a few, as its manifest's labels do"));
        }
        let now = Instant::now();
        if inner.at.get(&key).is_some_and(|t| now.duration_since(*t) < MIN_GAP) {
            return Err(CallError::new(Code::RateLimited, "too many label updates"));
        }
        match &label {
            Some(l) => inner.shown.insert(key.clone(), l.clone()),
            None => inner.shown.remove(&key),
        };
        // When a channel nothing shows was cleared, there is nothing left to pace.
        if label.is_none() && routes.is_empty() {
            inner.at.remove(&key);
        } else {
            inner.at.insert(key, now);
        }
        let pills: Vec<(&str, Option<Label>)> = routes.iter().filter_map(|r| r.pill.as_deref()).map(|p| (p, inner.on_pill(&all, p))).collect();
        // Drawn with the lock let go: the tray's calls wait for the UI thread, which may itself
        // be waiting for this lock in `reconfigure` (the tray's Reload config, a label's
        // preview), and then neither would move again.
        drop(inner);
        if !pills.is_empty() {
            sync_overlay(app);
        }
        for (pill, label) in pills {
            crate::overlay::set_pill(pill, label);
        }
        if routes.iter().any(|r| r.pill.is_none()) {
            Self::tray_later(app);
        }
        Ok(())
    }

    /// Draws the tray on the UI thread, without waiting for it: from what its source has sent
    /// by then, so two updates close together end on the later one whichever is drawn first.
    fn tray_later<R: Runtime>(app: &AppHandle<R>) {
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || handle.state::<AppState>().label.draw_tray(&handle));
    }

    fn draw_tray<R: Runtime>(&self, app: &AppHandle<R>) {
        let route = app.state::<AppState>().runtime.read().unwrap().label_routes.iter().find(|r| r.pill.is_none()).cloned();
        let label = route.and_then(|r| self.inner.lock().unwrap().shown.get(&(r.instance, r.channel)).cloned());
        apply_tray(app, label.as_ref());
    }

    /// What the tray and each pill show now, from what their sources last sent: the tray's
    /// label, and each pill's by its source as written in `label.pills` (Settings draws them).
    pub fn shown(&self, routes: &[Route]) -> (Option<Label>, Vec<(String, Option<Label>)>) {
        let inner = self.inner.lock().unwrap();
        let of = |r: &Route| inner.shown.get(&(r.instance.clone(), r.channel.clone())).cloned();
        let tray = routes.iter().find(|r| r.pill.is_none()).and_then(of);
        let pills = routes.iter().filter_map(|r| r.pill.as_deref()).map(|p| (p.to_string(), inner.on_pill(routes, p))).collect();
        (tray, pills)
    }

    /// Blinks the pills that show this widget: it raised an alert (host.setPresence).
    pub fn alert<R: Runtime>(&self, app: &AppHandle<R>, instance: &str, level: Level) {
        let state = app.state::<AppState>();
        let rt = state.runtime.read().unwrap();
        for pill in rt.label_routes.iter().filter(|r| r.instance == instance).filter_map(|r| r.pill.as_deref()) {
            crate::overlay::flash(pill, level);
        }
    }

    /// Called after a config reload: labels of widgets no longer routed are dropped, the
    /// tray and pills are redrawn from what their sources last sent.
    pub fn reconfigure<R: Runtime>(&self, app: &AppHandle<R>) {
        let routes = app.state::<AppState>().runtime.read().unwrap().label_routes.clone();
        let mut inner = self.inner.lock().unwrap();
        let routed = |k: &Key| routes.iter().any(|r| r.instance == k.0 && r.channel == k.1);
        inner.shown.retain(|k, _| routed(k));
        inner.at.retain(|k, _| routed(k));
        let shown = |r: &Route| inner.shown.get(&(r.instance.clone(), r.channel.clone())).cloned();
        let tray = routes.iter().find(|r| r.pill.is_none()).and_then(shown);
        let mut pills: Vec<(&str, Option<Label>)> = routes.iter().filter_map(|r| r.pill.as_deref()).map(|p| (p, inner.on_pill(&routes, p))).collect();
        // The smart pill with no source left has nothing to say.
        if !pills.iter().any(|(p, _)| *p == crate::config::SMART_PILL) {
            pills.push((crate::config::SMART_PILL, None));
        }
        // As in `update`: nothing is drawn while the lock is held.
        drop(inner);
        apply_tray(app, tray.as_ref());
        sync_overlay(app);
        for (pill, label) in pills {
            crate::overlay::set_pill(pill, label);
        }
    }
}

/// Hands the pill list, overlay options and theme to the overlay.
pub(crate) fn sync_overlay<R: Runtime>(app: &AppHandle<R>) {
    let (pills, cfg, theme) = {
        let state = app.state::<AppState>();
        let rt = state.runtime.read().unwrap();
        let label = rt.label();
        let overlay = &label.overlay;
        let pills = label.pills.iter().map(|p| (p.source().to_string(), p.detail(overlay).to_string())).collect();
        let theme = &rt.config.theme;
        (pills, overlay.clone(), (theme.scheme(&rt.user_skins, state.time_scheme()).to_string(), theme.skin.clone(), theme.accent.clone()))
    };
    let (theme, skin, accent) = theme;
    let dark = match theme.as_str() {
        "light" => false,
        "dark" => true,
        _ => !uses_light_theme(true),
    };
    crate::overlay::configure(pills, cfg, crate::overlay::look(&skin, dark, accent.as_deref()));
}

fn apply_tray<R: Runtime>(app: &AppHandle<R>, label: Option<&Label>) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let drawn = label.and_then(|l| draw_icon(l.text.as_deref().unwrap_or(""), l.progress, l.level));
        let _ = tray.set_icon(drawn.or_else(|| brand_icon(app)));
        let tooltip = label.and_then(|l| l.tooltip.clone().or_else(|| l.sub.clone()).or_else(|| l.text.clone()));
        let _ = tray.set_tooltip(Some(tooltip.as_deref().unwrap_or("Glyx")));
    }
    if let Some(w) = app.get_webview_window("main") {
        // Only visible while Glyx has a taskbar button, i.e. in normal mode.
        let state = match label.and_then(|l| l.progress.map(|p| (p, l.level))) {
            Some((p, level)) => ProgressBarState {
                status: Some(match level {
                    Level::Ok => ProgressBarStatus::Normal,
                    Level::Warn => ProgressBarStatus::Paused,
                    Level::Error => ProgressBarStatus::Error,
                }),
                progress: Some(p.round() as u64),
            },
            None => ProgressBarState { status: Some(ProgressBarStatus::None), progress: None },
        };
        let _ = w.set_progress_bar(state);
    }
}

const ICON: i32 = 32;
/// Rows at the bottom of the icon used by the progress bar.
const BAR: i32 = 5;

/// Renders `text` (and an optional bar) into a 32×32 icon in the taskbar's text colour.
#[cfg(windows)]
fn draw_icon(text: &str, progress: Option<f64>, level: Level) -> Option<Image<'static>> {
    use windows::core::w;
    use windows::Win32::Foundation::{COLORREF, RECT, SIZE};
    use windows::Win32::Graphics::Gdi::*;

    if text.is_empty() && progress.is_none() {
        return None;
    }
    let fg = if uses_light_theme(false) { [0x1c, 0x1c, 0x1c] } else { [0xff, 0xff, 0xff] };
    let text_h = if progress.is_some() { ICON - BAR } else { ICON };
    // Windows draws tray icons at 16-24 px, so every pixel of height counts: "67%" fits
    // only a 16 px font in 32 px, "67" a 28 px one. The tooltip still has the unit.
    let text = if text.chars().count() > 2 { text.strip_suffix('%').unwrap_or(text) } else { text };
    let mut wide: Vec<u16> = text.encode_utf16().collect();
    let mut mask = vec![0u8; (ICON * ICON) as usize];

    // SAFETY: plain GDI on objects made here and let go here: a memory DC, a 32-bit DIB section of
    // ICON x ICON selected into it, and fonts selected in and out again before they are deleted.
    // `bits` is the section's pixels, ICON * ICON * 4 bytes, read after GdiFlush and before the
    // bitmap is deleted; the text buffers outlive the calls that take them.
    unsafe {
        let dc = CreateCompatibleDC(None);
        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: ICON,
                biHeight: -ICON, // top-down rows
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits = std::ptr::null_mut();
        let Ok(bmp) = CreateDIBSection(Some(dc), &bmi, DIB_RGB_COLORS, &mut bits, None, 0) else {
            let _ = DeleteDC(dc);
            return None;
        };
        let old_bmp = SelectObject(dc, bmp.into());
        if !wide.is_empty() {
            SetBkMode(dc, TRANSPARENT);
            SetTextColor(dc, COLORREF(0x00ff_ffff));
            // Largest font whose text still fits the icon width. Bahnschrift's condensed cut
            // (Windows 10 and later) fits about 1.5x the height of Segoe UI.
            let mut height = text_h + 6;
            let font = loop {
                let font = CreateFontW(
                    -height, 0, 0, 0, FW_SEMIBOLD.0 as i32, 0, 0, 0, DEFAULT_CHARSET, OUT_TT_PRECIS, CLIP_DEFAULT_PRECIS,
                    ANTIALIASED_QUALITY, (VARIABLE_PITCH.0 | FF_SWISS.0) as u32, w!("Bahnschrift SemiBold Condensed"),
                );
                let old = SelectObject(dc, font.into());
                let mut size = SIZE::default();
                let _ = GetTextExtentPoint32W(dc, &wide, &mut size);
                if size.cx <= ICON || height <= 8 {
                    break (font, old);
                }
                SelectObject(dc, old);
                let _ = DeleteObject(font.into());
                height -= 1;
            };
            let mut rect = RECT { left: -2, top: 0, right: ICON + 2, bottom: text_h };
            DrawTextW(dc, &mut wide, &mut rect, DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX | DT_NOCLIP);
            SelectObject(dc, font.1);
            let _ = DeleteObject(font.0.into());
        }
        let _ = GdiFlush();
        // GDI leaves alpha at 0; the grey level of the white-on-black text is the coverage.
        let px = std::slice::from_raw_parts(bits as *const u8, (ICON * ICON * 4) as usize);
        for (i, m) in mask.iter_mut().enumerate() {
            *m = px[i * 4].max(px[i * 4 + 1]).max(px[i * 4 + 2]);
        }
        SelectObject(dc, old_bmp);
        let _ = DeleteObject(bmp.into());
        let _ = DeleteDC(dc);
    }

    let mut rgba = Vec::with_capacity((ICON * ICON * 4) as usize);
    for a in mask {
        rgba.extend_from_slice(&[fg[0], fg[1], fg[2], a]);
    }
    if let Some(p) = progress {
        draw_bar(&mut rgba, p, level, fg);
    }
    Some(Image::new_owned(rgba, ICON as u32, ICON as u32))
}

#[cfg(not(windows))]
fn draw_icon(_text: &str, _progress: Option<f64>, _level: Level) -> Option<Image<'static>> {
    None
}

#[cfg_attr(not(windows), allow(dead_code))]
fn draw_bar(rgba: &mut [u8], progress: f64, level: Level, fg: [u8; 3]) {
    let color = level.rgb();
    let filled = ((progress / 100.0) * f64::from(ICON - 2)).round() as i32;
    for y in ICON - BAR + 1..ICON - 1 {
        for x in 1..ICON - 1 {
            let i = ((y * ICON + x) * 4) as usize;
            let (rgb, a) = if x - 1 < filled { (color, 0xff) } else { (fg, 0x55) };
            rgba[i..i + 4].copy_from_slice(&[rgb[0], rgb[1], rgb[2], a]);
        }
    }
}

/// `apps`: the theme Windows uses for app windows; otherwise the one for the taskbar
/// and tray, which Windows 11 keeps dark unless "system" mode is set to light.
#[cfg(windows)]
pub fn uses_light_theme(apps: bool) -> bool {
    use windows::core::w;
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
    let name = if apps { w!("AppsUseLightTheme") } else { w!("SystemUsesLightTheme") };
    let mut value = 0u32;
    let mut size = size_of::<u32>() as u32;
    // SAFETY: the value is read into a u32 whose size is given with it, and RRF_RT_REG_DWORD
    // refuses a value of any other type; the key and name are constant strings.
    let err = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            w!(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"),
            name,
            RRF_RT_REG_DWORD,
            None,
            Some(&mut value as *mut u32 as *mut _),
            Some(&mut size),
        )
    };
    err.is_ok() && value == 1
}

#[cfg(not(windows))]
pub fn uses_light_theme(_apps: bool) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_widgets_labels_nothing_shows_are_kept_for_a_few_channels_only() {
        let mut inner = Inner::default();
        let label = Label::parse(&json!({ "text": "1" })).unwrap();
        let key = |channel: &str| ("w1".to_string(), channel.to_string());
        for n in 0..MAX_UNSHOWN {
            assert!(inner.has_room(&key(&format!("c{n}"))));
            inner.shown.insert(key(&format!("c{n}")), label.clone());
        }
        assert!(!inner.has_room(&key("one-more")));
        // One it has already is changed, and another widget has room of its own.
        assert!(inner.has_room(&key("c0")));
        assert!(inner.has_room(&("w2".to_string(), String::new())));
        assert!(!inner.has_room(&("w2".to_string(), "x".repeat(MAX_CHANNEL + 1))));
    }

    #[test]
    fn the_smart_pill_shows_what_matters_most() {
        let label = |v: Value| Label::parse(&v).unwrap();
        let timer = label(json!({ "text": "24m", "stage": "now" }));
        let song = label(json!({ "text": "▶", "stage": "now" }));
        let paused = label(json!({ "text": "❚❚", "stage": "idle" }));
        let quota = label(json!({ "text": "82%", "level": "warn" }));
        let failed = label(json!({ "text": "!", "level": "error" }));
        let top = |ls: &[Option<&Label>]| foremost(ls.iter().copied()).and_then(|l| l.text.clone());
        assert_eq!(top(&[Some(&timer), Some(&song)]).as_deref(), Some("24m"), "the earlier of two alike");
        assert_eq!(top(&[Some(&paused), None, Some(&quota), Some(&song)]).as_deref(), Some("▶"));
        assert_eq!(top(&[Some(&paused), Some(&quota)]).as_deref(), Some("82%"), "a level says it when the widget does not");
        assert_eq!(top(&[Some(&timer), Some(&failed)]).as_deref(), Some("!"));
        assert_eq!(top(&[None, None]), None);
        // One with nothing to show gives way to any other, wherever it is in the list.
        let off = label(json!({ "text": "–", "stage": "none" }));
        assert_eq!(top(&[Some(&off), Some(&paused)]).as_deref(), Some("❚❚"));
        assert_eq!(top(&[Some(&off), None]).as_deref(), Some("–"));
        assert!(Label::parse(&json!({ "text": "1", "stage": "later" })).is_err());
        // Its sources are the pill's, each source of another pill on its own.
        let mut inner = Inner::default();
        let route = |i: &str, pill: &str| Route { instance: i.into(), channel: String::new(), pill: Some(pill.into()) };
        let routes = [route("song", "@smart"), route("quota", "@smart"), route("quota", "quota")];
        inner.shown.insert(("song".into(), String::new()), paused);
        inner.shown.insert(("quota".into(), String::new()), quota.clone());
        assert_eq!(inner.on_pill(&routes, "@smart"), Some(quota.clone()));
        assert_eq!(inner.on_pill(&routes, "quota"), Some(quota));
    }

    #[test]
    fn parse_validates() {
        let l = Label::parse(&json!({ "text": " 29° ", "tooltip": "Hanoi\n29°C\u{7}", "progress": 140 })).unwrap();
        assert_eq!(l.text.as_deref(), Some("29°"));
        assert_eq!(l.tooltip.as_deref(), Some("Hanoi\n29°C"));
        assert_eq!(l.progress, Some(100.0));
        let l = Label::parse(&json!({ "sub": " a \nb\nc", "text": "x" })).unwrap();
        assert_eq!(l.sub.as_deref(), Some("a\nb"));
        assert!(Label::parse(&json!({ "text": "12345" })).is_err());
        assert!(Label::parse(&json!({ "level": "panic" })).is_err());
        assert!(Label::parse(&json!({ "icon": "x" })).is_err());
        assert_eq!(Label::parse(&json!({ "tooltip": "x".repeat(500) })).unwrap().tooltip.unwrap().len(), MAX_TOOLTIP);
        // The channel belongs to the call, not the label.
        assert!(Label::parse(&json!({ "channel": "cpu", "text": "8%" })).is_ok());
    }

    #[test]
    fn brand_icon_is_square_rgba_of_16_to_64() {
        let b64 = |n: usize| base64::engine::general_purpose::STANDARD.encode(vec![7u8; n]);
        assert_eq!(parse_brand(""), Ok(None));
        let (rgba, size) = parse_brand(&format!("32:{}", b64(32 * 32 * 4))).unwrap().unwrap();
        assert_eq!((rgba.len(), size), (4096, 32));
        assert!(parse_brand(&format!("32:{}", b64(100))).is_err());
        assert!(parse_brand(&format!("8:{}", b64(8 * 8 * 4))).is_err());
        assert!(parse_brand(&format!("128:{}", b64(128 * 128 * 4))).is_err());
        assert!(parse_brand("32:not base64!").is_err());
        assert!(parse_brand("x:AAAA").is_err());
        assert!(parse_brand("AAAA").is_err());
    }

    #[test]
    fn icons_must_be_small_pngs() {
        let b64 = |b: &[u8]| base64::engine::general_purpose::STANDARD.encode(b);
        let png = [b"\x89PNG\r\n\x1a\n".as_slice(), &[0u8; 32]].concat();
        assert!(icon_png(&format!("data:image/png;base64,{}", b64(&png))).is_some());
        assert!(icon_png(&format!("data:image/jpeg;base64,{}", b64(&png))).is_none());
        assert!(icon_png(&format!("data:image/png;base64,{}", b64(b"GIF89a"))).is_none());
        let big = [png.as_slice(), &vec![0u8; MAX_ICON_BYTES]].concat();
        assert!(icon_png(&format!("data:image/png;base64,{}", b64(&big))).is_none());
        assert!(Label::parse(&json!({ "icon": "data:image/png;base64,!!" })).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn draws_text_inside_the_icon() {
        let img = draw_icon("29°", Some(50.0), Level::Warn).unwrap();
        let rgba = img.rgba();
        let opaque = rgba.chunks(4).filter(|p| p[3] > 128).count();
        assert!(opaque > 60, "text should cover part of the icon, got {opaque} pixels");
        // Dump for a visual check: GLYX_ICON_DUMP=path cargo test draws_text
        if let Ok(path) = std::env::var("GLYX_ICON_DUMP") {
            std::fs::write(path, rgba).unwrap();
        }
    }
}
