//! The screens of mini apps in a window of their own (docs/extension-kinds.md §3.2, surface
//! `window`). The window loads the shell's `screen.html`, which holds the app's page in a sandboxed
//! frame as the dashboard holds a card's. The frame's calls that need no shell UI it makes itself
//! (`plugin_call`, src/screen-calls.js), as the widget it is the screen of (or, with no card of the
//! app on the pages, the app's own instance `@app:<plugin>`, §3.6) and from that panel frame only: `screen_window` binds the window to them here, and bridge.rs checks every call
//! against it (`may_call`), so a screen has no permission its widget has not. Its dialogs it draws
//! itself. The rest (opening a link, the player, a glyx.yml save, the plugin's other frames to
//! tell) goes to the main window over events (`glyx:screen` up, `glyx:screen-host` down), which
//! also sends it its state and theme.
//!
//! Each app's window keeps its size and place, and the windows open when Glyx quits open again
//! when it starts (unless the user turned that off): this computer's prefs (`state/prefs.json`
//! `screens`), not glyx.yml. Closing a window (its ✕) forgets it was open; quitting Glyx does not.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter, Listener, LogicalPosition, LogicalSize, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

use crate::state::AppState;

/// Window labels are `screen-<plugin>`, which the `screen` capability names (`screen-*`).
const PREFIX: &str = "screen-";
const PREF: &str = "screens";
/// As many screen windows as the shell keeps open at once (src/screen.js MAX_WINDOWS).
pub const MAX_WINDOWS: usize = 3;
/// The pref that turns reopening off (Settings › General).
pub const REOPEN_PREF: &str = "reopenScreens";

/// Size and place of each open window by label, as last moved or resized (logical px).
static PLACES: Mutex<Option<HashMap<String, [f64; 4]>>> = Mutex::new(None);

/// The app each open screen window answers for, by label: its plugin and the widget whose screen it
/// is, and which opening of the window (`gen`), so that a late Destroyed of a window closed and
/// opened again under the same label does not unbind the new one. Only the main window can bind
/// (screen_window is not in capabilities/screen.json).
struct Bound {
    plugin: String,
    widget: String,
    gen: u64,
}
static BOUND: Mutex<Option<HashMap<String, Bound>>> = Mutex::new(None);
static GEN: AtomicU64 = AtomicU64::new(0);

type Labels = Mutex<Option<HashSet<String>>>;
/// Labels whose window `screen_window` is opening now. One opening of a label at a time: Tauri
/// knows a window only once it is built, which takes WebView2 a while, so a second opening then
/// (a double-click, a restore with a glyx://app link) would build again and bind over the first,
/// and its failure unbind the only binding there is.
static OPENING: Labels = Mutex::new(None);
/// Labels whose window is on its way out (`close_after_drain`), which an opening waits for.
static CLOSING: Labels = Mutex::new(None);
/// Labels whose opening under way is no longer wanted: the main window closed that screen while
/// it waited for a closing window or WebView2 built it (`screen_window_close`), and the window it
/// would build has nobody to load it, so it would stay on "Loading…". Taken and cleared under
/// OPENING's lock (`Opening`), so a mark never outlives the opening it was meant for.
static CANCELLED: Labels = Mutex::new(None);
/// How long a closing window waits for its page's queued state writes.
const DRAIN: Duration = Duration::from_secs(3);

/// Adds `label` to `set`; false when it is there already.
fn mark(set: &Labels, label: &str) -> bool {
    set.lock().unwrap().get_or_insert_with(HashSet::new).insert(label.into())
}

fn unmark(set: &Labels, label: &str) {
    if let Some(s) = set.lock().unwrap().as_mut() {
        s.remove(label);
    }
}

fn marked(set: &Labels, label: &str) -> bool {
    set.lock().unwrap().as_ref().is_some_and(|s| s.contains(label))
}

/// `label` in OPENING while this lives, so it is cleared on every way out of `screen_window`, a
/// failed build's included.
struct Opening(String);

impl Opening {
    /// None while another opening of `label` is under way. Either way the window is wanted again:
    /// an earlier cancel is void, also for the opening under way, whose window this one waits for.
    fn start(label: &str) -> Option<Opening> {
        let mut open = OPENING.lock().unwrap();
        let fresh = open.get_or_insert_with(HashSet::new).insert(label.into());
        unmark(&CANCELLED, label);
        fresh.then(|| Opening(label.into()))
    }

    /// Whether the main window closed this screen since the opening started.
    fn cancelled(&self) -> bool {
        marked(&CANCELLED, &self.0)
    }
}

impl Drop for Opening {
    fn drop(&mut self) {
        let mut open = OPENING.lock().unwrap();
        if let Some(s) = open.as_mut() {
            s.remove(&self.0);
        }
        unmark(&CANCELLED, &self.0);
    }
}

/// The main window closed the screen `label`: an opening of it under way builds nothing, or
/// destroys what it built. Nothing when none is under way.
fn cancel_opening(label: &str) {
    let open = OPENING.lock().unwrap();
    if open.as_ref().is_some_and(|s| s.contains(label)) {
        mark(&CANCELLED, label);
    }
}

/// The window label of `plugin`'s screen: as src/screen.js labelOf, each character a label may not
/// have as `_`. Lossy (`a.b_c`, `a_b.c`), so a label is bound to one plugin at a time (`rebind`).
pub fn label_of(plugin: &str) -> String {
    let id: String = plugin.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect();
    format!("{PREFIX}{id}")
}

/// Binds the window `label` (being built) to `widget` of `plugin`: its generation, and the binding
/// it took the place of (`unbind_failed`).
fn bind(label: &str, plugin: &str, widget: &str) -> (u64, Option<Bound>) {
    let gen = GEN.fetch_add(1, Ordering::Relaxed) + 1;
    let was = BOUND.lock().unwrap().get_or_insert_with(HashMap::new).insert(label.into(), Bound { plugin: plugin.into(), widget: widget.into(), gen });
    (gen, was)
}

/// The window `label` of opening `gen` could not be built: the binding it replaced (`was`) is
/// back, so a window that has it keeps answering. Not when another opening bound it since.
fn unbind_failed(label: &str, gen: u64, was: Option<Bound>) {
    let mut map = BOUND.lock().unwrap();
    let map = map.get_or_insert_with(HashMap::new);
    if map.get(label).is_some_and(|b| b.gen == gen) {
        match was {
            Some(b) => map.insert(label.into(), b),
            None => map.remove(label),
        };
    }
}

/// The window `label` is open and opened again, maybe by another widget of the same app: it now
/// answers for that one. False when it is another plugin's (their labels collide), which it stays.
fn rebind(label: &str, plugin: &str, widget: &str) -> bool {
    let mut map = BOUND.lock().unwrap();
    match map.get_or_insert_with(HashMap::new).get_mut(label) {
        Some(b) if b.plugin != plugin => false,
        Some(b) => {
            b.widget = widget.into();
            true
        }
        // Open and not bound (should not be): bound now, as when it was built.
        None => {
            drop(map);
            bind(label, plugin, widget);
            true
        }
    }
}

/// The window `label` of opening `gen` is gone.
fn unbind(label: &str, gen: u64) {
    if let Some(map) = BOUND.lock().unwrap().as_mut() {
        if map.get(label).is_some_and(|b| b.gen == gen) {
            map.remove(label);
        }
    }
}

/// Whether the screen window `label` may make a call as widget `instance` of `plugin` from `frame`:
/// only as the widget it is bound to, of that plugin (an id moved to another plugin since is not
/// it), and from a panel's frame, so state.keys and source claims treat it as the panel it is.
pub fn may_call(label: &str, instance: &str, plugin: &str, frame: Option<&str>) -> bool {
    let bound = BOUND.lock().unwrap().as_ref().and_then(|m| m.get(label)).is_some_and(|b| b.widget == instance && b.plugin == plugin);
    bound && frame.is_some_and(|f| f.starts_with("panel:"))
}

/// The calls a screen window leaves to the main window (src/main.js answer() does more than
/// plugin_call for them): openUrl's gesture check, a glyx.yml save, another package's command
/// (commands.run, run in a frame of the main window), a card added (card.add, placed there), the
/// player, and the plugin's storage, which its other frames are told of. src/screen-calls.js never sends them; refused here too.
pub fn shell_only(method: &str, args: &Value) -> bool {
    match method {
        "openUrl" | "config.patch" | "commands.run" | "card.add" => true,
        "storage.set" | "storage.delete" => args.get("scope").and_then(Value::as_str) != Some("widget"),
        m => m.starts_with("video."),
    }
}

/// Whether a screen window may go to `url`: the app's own screen.html, at `app`, the origin the
/// main window's page came from (a dev server's in `tauri dev`); without it, as Tauri serves the
/// app (`http://tauri.localhost` on Windows, `tauri://localhost` elsewhere). Nothing else of that
/// name, such as a plugin's file at `http://plugin.localhost/<id>/screen.html`.
fn own_page(url: &tauri::Url, app: Option<&url::Origin>) -> bool {
    shell_page(url, app, "/screen.html")
}

/// Whether `url` is the shell's page `path` (pet_window.rs has its own window's).
pub(crate) fn shell_page(url: &tauri::Url, app: Option<&url::Origin>, path: &str) -> bool {
    let ours = match app {
        Some(origin) => url.origin() == *origin,
        None => match url.scheme() {
            "http" | "https" => url.host_str() == Some("tauri.localhost") && url.port().is_none(),
            "tauri" => url.host_str() == Some("localhost"),
            _ => false,
        },
    };
    ours && url.path() == path
}

/// Whether `label` is one a screen window may have: the prefix, then a plugin id's characters.
fn valid_label(label: &str) -> bool {
    label.strip_prefix(PREFIX).is_some_and(|id| !id.is_empty() && id.len() <= 80 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'))
}

/// `screens` of the prefs: `{ places: { plugin: [x, y, w, h] }, open: [{ plugin, widget }] }`.
fn read_prefs(app: &AppHandle) -> Map<String, Value> {
    let root = &app.state::<AppState>().paths.data_root;
    crate::prefs::read(root).get(PREF).and_then(Value::as_object).cloned().unwrap_or_default()
}

fn write_prefs(app: &AppHandle, f: impl FnOnce(&mut Map<String, Value>)) {
    let root = app.state::<AppState>().paths.data_root.clone();
    crate::prefs::update(&root, |prefs| {
        let mut screens = prefs.get(PREF).and_then(Value::as_object).cloned().unwrap_or_default();
        f(&mut screens);
        prefs.insert(PREF.into(), Value::Object(screens));
    });
}

/// Notes `plugin`'s window as open (with `widget`, whose screen it is) or, with None, as closed.
fn note_open(app: &AppHandle, plugin: &str, widget: Option<&str>) {
    write_prefs(app, |s| {
        let mut list: Vec<Value> = s.get("open").and_then(Value::as_array).cloned().unwrap_or_default();
        list.retain(|x| x.get("plugin").and_then(Value::as_str) != Some(plugin));
        if let Some(w) = widget {
            list.push(json!({ "plugin": plugin, "widget": w }));
        }
        s.insert("open".into(), Value::Array(list));
    });
}

/// Keeps `plugin`'s window's size and place from PLACES (`label` its window).
fn note_place(app: &AppHandle, plugin: &str, label: &str) {
    let Some(r) = PLACES.lock().unwrap().as_ref().and_then(|m| m.get(label).copied()) else { return };
    write_prefs(app, |s| {
        let mut places = s.get("places").and_then(Value::as_object).cloned().unwrap_or_default();
        places.insert(plugin.into(), json!(r));
        s.insert("places".into(), Value::Object(places));
    });
}

/// The place kept for `plugin`, if it is still on one of the screens.
fn kept_place(app: &AppHandle, plugin: &str) -> Option<[f64; 4]> {
    let r: Vec<f64> = read_prefs(app).get("places")?.get(plugin)?.as_array()?.iter().filter_map(Value::as_f64).collect();
    let [x, y, w, h] = <[f64; 4]>::try_from(r).ok()?;
    let main = app.get_webview_window("main")?;
    let on_screen = main.available_monitors().ok()?.iter().any(|m| {
        let s = m.scale_factor();
        let (p, z) = (m.position().to_logical::<f64>(s), m.size().to_logical::<f64>(s));
        x + 80.0 > p.x && x < p.x + z.width - 80.0 && y >= p.y - 10.0 && y < p.y + z.height - 40.0
    });
    (on_screen && w >= 420.0 && h >= 320.0).then_some([x, y, w, h])
}

/// Opens the window `label` for the screen of `plugin`'s app titled `title` (of widget `widget`,
/// or the app's own instance `@app:<plugin>`), or brings it forward when it is open. What it shows comes from the main window once it says it
/// is there (`glyx:screen` "hello").
/// Async on purpose: a sync command runs on the main thread, and building a window there waits
/// for that same thread on Windows (WebView2), so the whole app hangs.
#[tauri::command]
pub async fn screen_window(app: AppHandle, label: String, title: String, plugin: String, widget: String) -> Result<(), String> {
    if !valid_label(&label) || !crate::plugins::valid_id(&plugin) || label != label_of(&plugin) {
        return Err("Not a screen.".into());
    }
    // The opening under way shows the window; this one would only bind over it.
    let Some(opening) = Opening::start(&label) else { return Ok(()) };
    // A window of this label on its way out (its page's writes): opened again once it is gone,
    // out of CLOSING (its Destroyed) and out of Tauri's windows, not brought forward to vanish.
    let mut waited = 0;
    while marked(&CLOSING, &label) || (waited > 0 && app.get_webview_window(&label).is_some()) {
        if waited == 100 {
            return Err("The window is still closing.".into());
        }
        waited += 1;
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    if opening.cancelled() {
        return Err("The screen was closed while its window opened.".into());
    }
    if let Some(w) = app.get_webview_window(&label) {
        if !rebind(&label, &plugin, &widget) {
            log::warn!("screen {label}: open for another app, not for {plugin}");
            return Err("Another app's window has this name.".into());
        }
        let _ = w.unminimize();
        if !crate::state::offscreen() {
            let _ = w.set_focus();
        }
        return Ok(());
    }
    let title: String = title.chars().take(80).collect();
    // Where the app's own pages come from, for the navigation filter below.
    let origin = app.get_webview_window("main").and_then(|w| w.url().ok()).map(|u| u.origin()).filter(|o| o.is_tuple());
    // No query in the address: an app URL is a path, and its `?` would be escaped, so the page
    // would not be found. The page reads its own window's label instead (screen-window.js).
    let mut b = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("screen.html".into()))
        .title(format!("{title} · Glyx"))
        .inner_size(960.0, 720.0)
        .min_inner_size(420.0, 320.0)
        .disable_drag_drop_handler()
        .initialization_script_for_all_frames(crate::window::NO_WEBRTC)
        // Only its own page: a file dropped on the app's frame would otherwise navigate the window to it.
        .on_navigation(move |url| own_page(url, origin.as_ref()));
    // The same browser arguments as the main window: WebView2 refuses a second webview on the
    // same data folder with other ones (HRESULT 0x8007139F, "not in the correct state").
    if let Some(args) = app.config().app.windows.iter().find(|w| w.label == "main").and_then(|w| w.additional_browser_args.clone()) {
        b = b.additional_browser_args(&args);
    }
    if crate::state::offscreen() {
        // Dev builds driven by a tool: the user's app keeps the focus, and the window is moved
        // beyond every screen once open (window.rs move_offscreen).
        b = b.focused(false);
    } else if let Some([x, y, w, h]) = kept_place(&app, &plugin) {
        b = b.position(x, y).inner_size(w, h);
    }
    log::info!("screen {label}: opening its window");
    // Bound before it is built: its page calls as soon as it loads.
    let (gen, was) = bind(&label, &plugin, &widget);
    let w = b.build().map_err(|e| {
        unbind_failed(&label, gen, was);
        log::warn!("screen {label}: cannot open its window: {e}");
        format!("Cannot open the window: {e}")
    })?;
    // Closed while WebView2 built it (its widget left glyx.yml, the app went to its page): Tauri
    // knew no window of this label then, so screen_window_close found none to close. Gone before
    // its events are heard, so its Destroyed tells the main window nothing.
    if opening.cancelled() {
        unbind(&label, gen);
        let _ = w.destroy();
        // A close that found it in the moment it was built waits for "drained" that this window
        // will not send; the next opening need not wait out its DRAIN.
        unmark(&CLOSING, &label);
        log::info!("screen {label}: closed while it opened");
        return Err("The screen was closed while its window opened.".into());
    }
    if crate::state::offscreen() {
        crate::window::move_offscreen(&w);
    }
    note_open(&app, &plugin, Some(&widget));
    let handle = app.clone();
    // Whether it was minimized at its last move or resize: the app pauses while it is (screen.js).
    let minimized = AtomicBool::new(false);
    w.on_window_event(move |e| match e {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            let Some(win) = handle.get_webview_window(&label) else { return };
            let min = win.is_minimized().unwrap_or(false);
            // WebView2 keeps drawing a minimized window unless told; told, the page goes hidden
            // and screen-window.js pauses the app. Back however it comes, maximized included.
            if let Some(restored) = crate::window::flipped(&minimized, min) {
                crate::window::set_webview_seen(&win, restored);
            }
            let (Ok(pos), Ok(size)) = (win.outer_position(), win.inner_size()) else { return };
            if min || win.is_maximized().unwrap_or(false) {
                return;
            }
            // The scale of the monitor it is on now: dragged to one of another scale, the one it
            // opened on would keep the wrong size and place.
            let scale = win.scale_factor().unwrap_or(1.0);
            let (pos, size): (LogicalPosition<f64>, LogicalSize<f64>) = (pos.to_logical(scale), size.to_logical(scale));
            PLACES.lock().unwrap().get_or_insert_with(HashMap::new).insert(label.clone(), [pos.x, pos.y, size.width, size.height]);
        }
        // Its ✕ (or Alt+F4): the user closed it, so it does not open again with Glyx. It goes
        // once its page's queued writes are out.
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            note_place(&handle, &plugin, &label);
            note_open(&handle, &plugin, None);
            tauri::async_runtime::spawn(close_after_drain(handle.clone(), label.clone()));
        }
        // However it closes, the main window lets go of the screen's frame, unless the app is
        // opening again under this label (it waited for this one to go): the main window's
        // screen is that one's now, and it would close.
        WindowEvent::Destroyed => {
            unbind(&label, gen);
            unmark(&CLOSING, &label);
            note_place(&handle, &plugin, &label);
            if !marked(&OPENING, &label) {
                let _ = handle.emit_to("main", "glyx:screen", json!({ "label": label, "type": "closed" }));
            }
        }
        _ => {}
    });
    Ok(())
}

/// Closes the screen window `label` once its page's state writes reached the host. They wait in
/// that page's own queue (src/screen-calls.js), each behind the one before, so destroying the
/// window at once would lose those still queued: the second of two states saved together (a note
/// and its index). Hidden at once, so it closes for the user; destroyed when the page says it is
/// "drained", or after `DRAIN` if it does not (a page that never loaded).
/// Some writes are not made yet: what the app holds back (a note's last keys, waiting for its
/// debounce) it saves when its page is no longer seen. Hiding the window does not tell WebView2,
/// so it is told here (visibilitychange), and the page tells its frame too (screen-window.js)
/// and waits for what that sends before it says "drained".
async fn close_after_drain(app: AppHandle, label: String) {
    let Some(w) = app.get_webview_window(&label) else { return };
    if !mark(&CLOSING, &label) {
        return;
    }
    let _ = w.hide();
    crate::window::set_webview_seen(&w, false);
    let (tx, rx) = tokio::sync::oneshot::channel::<()>();
    let tx = Mutex::new(Some(tx));
    // Events say nothing of who sent them, and any window may emit to the app: "drained" counts
    // only with the token sent to this window alone, so no other window can end it early (and
    // lose the writes it still holds).
    let token = drain_token(&label);
    let (want, expect) = (label.clone(), token.clone());
    let heard = app.listen("glyx:screen", move |e| {
        let d: Value = serde_json::from_str(e.payload()).unwrap_or_default();
        if is_drained(&d, &want, &expect) {
            if let Some(tx) = tx.lock().unwrap().take() {
                let _ = tx.send(());
            }
        }
    });
    let _ = app.emit_to(label.as_str(), "glyx:screen-host", json!({ "label": label, "type": "closing", "token": token }));
    if tokio::time::timeout(DRAIN, rx).await.is_err() {
        log::warn!("screen {label}: closed without hearing its writes were out");
    }
    app.unlisten(heard);
    let destroyed = w.destroy().is_ok();
    closed(&label, destroyed, app.get_webview_window(&label).is_some());
}

/// A token no other window can know, for one closing of the window `label` (or one asking of it
/// before Glyx goes, settle.rs).
pub(crate) fn drain_token(label: &str) -> String {
    static COUNT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let n = COUNT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos();
    let seed = format!("{label}/{n}/{now}/{}/{:p}", std::process::id(), &COUNT);
    crate::import::sha256_hex(seed.as_bytes())[..32].to_string()
}

/// Whether `d` is the "drained" of window `label` closing with `token`.
pub(crate) fn is_drained(d: &Value, label: &str, token: &str) -> bool {
    d["label"] == label && d["type"] == "drained" && d["token"] == token
}

/// The labels of the screen windows open now (settle.rs asks each before Glyx goes).
pub(crate) fn open_labels<R: tauri::Runtime>(app: &AppHandle<R>) -> Vec<String> {
    app.webview_windows().into_keys().filter(|label| valid_label(label)).collect()
}

/// Out of CLOSING at its Destroyed, once Tauri let go of it too; here when no Destroyed will
/// come: its destroy failed, or the window was already gone. An opening cancelled right after
/// its build destroys its window before its handlers are set, and destroy() says Ok for a window
/// that is no more, so the label would stay closing and the app never open in a window again.
/// Let go too early is harmless: an opening also waits for Tauri to forget the window.
fn closed(label: &str, destroyed: bool, still_known: bool) {
    if !destroyed || !still_known {
        unmark(&CLOSING, label);
    }
}

/// What a screen says on its way (screen-window.js, screen.js): into glyx.log, to find out why
/// one does not show.
#[tauri::command]
pub fn screen_log(label: String, message: String) {
    let message: String = message.chars().take(500).collect();
    log::info!("screen {}: {message}", label.chars().take(90).collect::<String>());
}

/// Closes the screen window `label`, if it is open. `forget`: the user closed it (a screen's ✕ in
/// the dashboard), so it does not open again with Glyx; else (its widget went) it is only closed.
/// Async for the same reason as `screen_window`.
#[tauri::command]
pub async fn screen_window_close(app: AppHandle, label: String, plugin: String, forget: Option<bool>) {
    if !valid_label(&label) {
        return;
    }
    // An opening still under way (waiting for the last window to go, or being built) would
    // build a window nobody loads.
    cancel_opening(&label);
    if app.get_webview_window(&label).is_some() {
        // Destroyed, not closed: close() would come back as CloseRequested, which forgets it.
        if forget.unwrap_or(true) && crate::plugins::valid_id(&plugin) {
            note_open(&app, &plugin, None);
        }
        close_after_drain(app, label).await;
    }
}

/// The screens to open again now Glyx started: `[{ plugin, widget }]` of the windows open when it
/// quit, or none when the user turned that off (`reopenScreens: false`).
#[tauri::command(async)]
pub fn screen_restore(app: AppHandle) -> Vec<Value> {
    to_reopen(&app.state::<AppState>().paths.data_root)
}

/// What `screen_restore` gives the shell, from the prefs under `root`: also what a link that
/// started Glyx counts as open, since the shell reopens those first (app_launch.rs).
pub fn to_reopen(root: &std::path::Path) -> Vec<Value> {
    let prefs = crate::prefs::read(root);
    if prefs.get(REOPEN_PREF).and_then(Value::as_bool) == Some(false) {
        return Vec::new();
    }
    prefs.get(PREF).and_then(|s| s.get("open")).and_then(Value::as_array).cloned().unwrap_or_default()
}

/// Reads or sets whether the windows open when Glyx quits open again when it starts.
#[tauri::command(async)]
pub fn screen_reopen(app: AppHandle, enable: Option<bool>) -> bool {
    let root = app.state::<AppState>().paths.data_root.clone();
    let mut prefs = crate::prefs::read(&root);
    if let Some(on) = enable {
        prefs.insert(REOPEN_PREF.into(), Value::Bool(on));
        crate::prefs::write(&root, &prefs);
    }
    prefs.get(REOPEN_PREF).and_then(Value::as_bool) != Some(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drained_needs_the_token_of_that_closing() {
        let (a, b) = (drain_token("screen-x"), drain_token("screen-x"));
        assert_ne!(a, b);
        assert_eq!(a.len(), 32);
        let d = |label: &str, token: &str| json!({ "label": label, "type": "drained", "token": token });
        assert!(is_drained(&d("screen-x", &a), "screen-x", &a));
        assert!(!is_drained(&d("screen-x", &b), "screen-x", &a), "another closing's token");
        assert!(!is_drained(&json!({ "label": "screen-x", "type": "drained" }), "screen-x", &a), "no token");
        assert!(!is_drained(&d("screen-y", &a), "screen-x", &a));
    }

    #[test]
    fn a_screen_window_goes_only_to_the_apps_own_page() {
        let url = |u: &str| tauri::Url::parse(u).unwrap();
        let ok = |u: &str| own_page(&url(u), None);
        assert!(ok("http://tauri.localhost/screen.html"));
        assert!(ok("https://tauri.localhost/screen.html"));
        assert!(ok("tauri://localhost/screen.html"));
        // A plugin's file of that name, another site, a file dropped on the window, another page.
        for bad in [
            "http://plugin.localhost/acme.x/screen.html", "https://evil.example/screen.html", "file:///C:/Users/me/screen.html",
            "http://tauri.localhost/index.html", "http://tauri.localhost/x/screen.html", "http://tauri.localhost:8080/screen.html",
        ] {
            assert!(!ok(bad), "{bad}");
        }
        // The origin the main window's page came from, a dev server's too.
        let dev = url("http://127.0.0.1:1430/").origin();
        assert!(own_page(&url("http://127.0.0.1:1430/screen.html"), Some(&dev)));
        assert!(!own_page(&url("http://127.0.0.1:1431/screen.html"), Some(&dev)));
        assert!(!own_page(&url("http://plugin.localhost/acme.x/screen.html"), Some(&dev)));
    }

    #[test]
    fn only_screen_labels() {
        assert!(valid_label("screen-cleon_vocab"));
        assert!(!valid_label("main"));
        assert!(!valid_label("screen-"));
        assert!(!valid_label("screen-../x"));
    }

    #[test]
    fn labels_as_the_shell_names_them() {
        assert_eq!(label_of("cleon.vocab"), "screen-cleon_vocab");
        assert_eq!(label_of("cleon.uptime-2"), "screen-cleon_uptime-2");
        assert!(valid_label(&label_of("glyx.calendar")));
    }

    /// A screen window calls only as the widget it is bound to, of its plugin, from a panel frame.
    #[test]
    fn calls_only_as_its_own_widget() {
        let label = "screen-test_may_call";
        assert!(!may_call(label, "vocab-1", "test.may_call", Some("panel:3")), "not bound yet");
        let (gen, _) = bind(label, "test.may_call", "vocab-1");
        assert!(may_call(label, "vocab-1", "test.may_call", Some("panel:3")));
        assert!(!may_call(label, "vocab-2", "test.may_call", Some("panel:3")), "another widget");
        assert!(!may_call(label, "vocab-1", "test.other", Some("panel:3")), "the id is another plugin's now");
        assert!(!may_call(label, "vocab-1", "test.may_call", Some("card:3")), "not a panel frame");
        assert!(!may_call(label, "vocab-1", "test.may_call", None));
        assert!(!may_call("screen-test_unbound", "vocab-1", "test.may_call", Some("panel:3")));
        unbind(label, gen);
        assert!(!may_call(label, "vocab-1", "test.may_call", Some("panel:3")), "closed");
        // Opened with no card: as the app's own instance, and only as that.
        let (gen, _) = bind(label, "test.may_call", "@app:test.may_call");
        assert!(may_call(label, "@app:test.may_call", "test.may_call", Some("panel:1")));
        assert!(!may_call(label, "vocab-1", "test.may_call", Some("panel:1")));
        assert!(!may_call(label, "@app:test.other", "test.may_call", Some("panel:1")));
        unbind(label, gen);
    }

    #[test]
    fn rebinding_keeps_the_app_and_the_newest_window() {
        let label = "screen-test_rebind";
        let (old, _) = bind(label, "test.rebind", "w-1");
        assert!(rebind(label, "test.rebind", "w-2"), "another widget of the same app");
        assert!(may_call(label, "w-2", "test.rebind", Some("panel:1")));
        assert!(!may_call(label, "w-1", "test.rebind", Some("panel:1")));
        assert!(!rebind(label, "test_rebind", "x-1"), "another plugin whose label is the same");
        assert!(may_call(label, "w-2", "test.rebind", Some("panel:1")));
        // Closed and opened again: the old window's late Destroyed leaves the new one bound.
        let (new, _) = bind(label, "test.rebind", "w-3");
        unbind(label, old);
        assert!(may_call(label, "w-3", "test.rebind", Some("panel:1")));
        unbind(label, new);
        assert!(!may_call(label, "w-3", "test.rebind", Some("panel:1")));
    }

    /// Two openings of one label at once: the second binds nothing, and had it bound and failed to
    /// build, the window of the first would still answer.
    #[test]
    fn an_overlapping_opening_leaves_the_first_bound() {
        let label = "screen-test_overlap";
        let first = Opening::start(label).expect("the first opening");
        let (gen1, _) = bind(label, "test.overlap", "w-1");
        assert!(Opening::start(label).is_none(), "a second opening waits on the first");
        let (gen2, was) = bind(label, "test.overlap", "w-2");
        unbind_failed(label, gen2, was);
        assert!(may_call(label, "w-1", "test.overlap", Some("panel:1")), "the first window still answers");
        // A failure after another opening bound the label leaves that one.
        let (gen3, _) = bind(label, "test.overlap", "w-3");
        unbind_failed(label, gen2, None);
        assert!(may_call(label, "w-3", "test.overlap", Some("panel:1")));
        drop(first);
        assert!(Opening::start(label).is_some(), "free again once the first is done");
        unbind(label, gen3);
        unbind(label, gen1);
        assert!(!may_call(label, "w-3", "test.overlap", Some("panel:1")));
    }

    /// A screen closed while its window opens: that opening builds nothing (or destroys what it
    /// built), and a mark is never left for a later opening.
    #[test]
    fn a_closed_screen_cancels_its_opening() {
        let label = "screen-test_cancel";
        cancel_opening(label);
        let first = Opening::start(label).expect("not marked by a cancel with no opening");
        assert!(!first.cancelled());
        cancel_opening(label);
        assert!(first.cancelled(), "closed while it opened");
        // Opened again meanwhile: the window is wanted after all, and the second waits on the first.
        assert!(Opening::start(label).is_none());
        assert!(!first.cancelled());
        cancel_opening(label);
        drop(first);
        let next = Opening::start(label).expect("free again");
        assert!(!next.cancelled(), "a cancel ends with the opening it was for");
        drop(next);
        assert!(!marked(&CANCELLED, label));
    }

    /// A closing window lets go of its label at its Destroyed, or at once when none will come.
    #[test]
    fn a_closed_window_is_not_left_closing() {
        let label = "screen-test_closed";
        mark(&CLOSING, label);
        closed(label, true, true);
        assert!(marked(&CLOSING, label), "its Destroyed unmarks it");
        closed(label, true, false);
        assert!(!marked(&CLOSING, label), "destroyed before its handlers were set");
        mark(&CLOSING, label);
        closed(label, false, true);
        assert!(!marked(&CLOSING, label), "a destroy that failed");
    }

    #[test]
    fn what_stays_with_the_main_window() {
        for (m, a) in [("openUrl", json!({})), ("config.patch", json!({})), ("commands.run", json!({})), ("card.add", json!({})), ("video.load", json!({})), ("storage.set", json!({ "scope": "plugin" })), ("storage.delete", json!({}))] {
            assert!(shell_only(m, &a), "{m} {a}");
        }
        for (m, a) in [("state.set", json!({})), ("storage.set", json!({ "scope": "widget" })), ("storage.delete", json!({ "scope": "widget" })), ("fetch", json!({})), ("storage.get", json!({}))] {
            assert!(!shell_only(m, &a), "{m} {a}");
        }
    }

    /// The windows to reopen are the prefs' `screens.open`, or none when reopening is off.
    #[test]
    fn what_reopens() {
        let root = std::env::temp_dir().join(format!("glyx-reopen-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        assert!(to_reopen(&root).is_empty());
        std::fs::create_dir_all(root.join("state")).unwrap();
        let open = r#""screens": { "open": [{ "plugin": "cleon.vocab", "widget": "vocab-1" }] }"#;
        std::fs::write(root.join("state/prefs.json"), format!("{{ {open} }}")).unwrap();
        assert_eq!(to_reopen(&root), vec![json!({ "plugin": "cleon.vocab", "widget": "vocab-1" })]);
        std::fs::write(root.join("state/prefs.json"), format!("{{ {open}, \"{REOPEN_PREF}\": false }}")).unwrap();
        assert!(to_reopen(&root).is_empty());
        let _ = std::fs::remove_dir_all(&root);
    }
}
