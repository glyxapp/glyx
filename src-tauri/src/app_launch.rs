//! Opening a mini app from outside Glyx (docs/extension-kinds.md §3.3): a `glyx://app?plugin=<id>`
//! link, which a shortcut on the desktop and the taskbar button's jump list both launch Glyx with.
//! It opens as the app's card on the pages, or with none as the app's own instance (§3.6).
//! Glyx already running gets it through single-instance (main.rs), else from its own arguments,
//! before the dashboard is up: so the request is kept until the shell takes it (`app_pending`).
//!
//! The shortcut is a `.lnk` to Glyx itself with the link as its argument (Glyx's icon), and the
//! jump list a "Mini apps" category of the same links, each with the app's icon from the launcher
//! (src/jump-list.js draws it, `write_icon` keeps it as a .ico), both made with the Windows Shell.
//!
//! The jump list's Tasks are links to a view of the shell (`open_view`): `glyx://palette` (with
//! `?text=` typed in for the user, never run), `glyx://settings` and `glyx://add-widget`.

use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime};

/// What a link asked to open that the shell has not taken yet: (plugin, surface).
static PENDING: Mutex<Option<(String, Option<String>)>> = Mutex::new(None);
/// The shell has asked for the link left for it (`app_pending`, after it reopened last time's
/// windows): from then on the windows open are all there are.
static SHELL_UP: AtomicBool = AtomicBool::new(false);

/// A link to a view of the shell (a task of the jump list) that the shell has not taken yet, and
/// whether the shell is up to be told one at once (`view_pending` has been asked): both under the
/// one lock, so a link is either kept or told, never lost between the two.
static VIEW: Mutex<(bool, Option<Value>)> = Mutex::new((false, None));

/// The views a link may open (src/main.js openView).
const VIEWS: [&str; 3] = ["palette", "settings", "add-widget"];
/// The most a palette link types in for the user.
const MAX_TYPED: usize = 200;

/// The link that opens `plugin`'s mini app, in a window of its own unless it only has a page.
pub fn link(plugin: &str) -> String {
    format!("{SHORTCUT_ARGS}{plugin}&surface=window")
}

/// A `glyx://app` link: kept for the shell and told to it, which opens the app's screen.
pub fn open<R: Runtime>(app: &AppHandle<R>, plugin: &str, surface: Option<&str>) {
    if !crate::plugins::valid_id(plugin) {
        return;
    }
    let surface = surface.filter(|s| ["page", "window"].contains(s)).map(str::to_string);
    *PENDING.lock().unwrap() = Some((plugin.to_string(), surface.clone()));
    // single-instance (main.rs) leaves the dashboard hidden for these links, so that a window of
    // the app's own comes up alone; whatever else the shell does with the link (a page screen,
    // "needs setup", the too-many-windows question) is in the dashboard, so it shows.
    if !lands_in_window(app, plugin, surface.as_deref()) {
        crate::window::show(app);
    }
    let _ = app.emit_to("main", "glyx:open-app", json!({ "plugin": plugin, "surface": surface }));
}

/// A `glyx://palette`, `glyx://settings` or `glyx://add-widget` link: the dashboard shows and the
/// shell opens that view, the palette with `text` typed in (cut to MAX_TYPED, no control
/// characters: the user still picks what runs). A link before the shell is up waits for it.
pub fn open_view<R: Runtime>(app: &AppHandle<R>, what: &str, text: Option<&str>) {
    if !VIEWS.contains(&what) {
        return;
    }
    let text: String = text.unwrap_or("").chars().filter(|c| !c.is_control()).take(MAX_TYPED).collect();
    let req = json!({ "what": what, "text": text });
    crate::window::show(app);
    let mut view = VIEW.lock().unwrap();
    if view.0 {
        let _ = app.emit_to("main", "glyx:view", req);
    } else {
        view.1 = Some(req);
    }
}

/// The view a link asked for before the shell was ready, once: `{ what, text }` or null; from
/// then on links are told to the shell as they come (`glyx:view`).
#[tauri::command]
pub fn view_pending() -> Value {
    let mut view = VIEW.lock().unwrap();
    view.0 = true;
    view.1.take().unwrap_or(Value::Null)
}

/// The link of a task of the jump list: the view `what`, the palette with `text` typed in.
fn view_link(what: &str, text: &str) -> String {
    if what == "palette" && !text.is_empty() {
        format!("glyx://palette?text={}", url::form_urlencoded::byte_serialize(text.as_bytes()).collect::<String>())
    } else {
        format!("glyx://{what}")
    }
}

/// An app's icon as a .ico of the PNG images `pngs` (one per size, square, at most 256 px), or
/// None when one is no such PNG. Windows reads PNG images in a .ico since Vista.
fn ico_of(pngs: &[Vec<u8>]) -> Option<Vec<u8>> {
    const SIG: &[u8] = b"\x89PNG\r\n\x1a\n";
    if pngs.is_empty() || pngs.len() > 12 {
        return None;
    }
    let mut dir = vec![0, 0, 1, 0];
    dir.extend((pngs.len() as u16).to_le_bytes());
    let mut offset = 6 + 16 * pngs.len();
    let mut body = Vec::new();
    for png in pngs {
        // The signature, then IHDR: its width and height, big-endian, at bytes 16 and 20.
        if png.len() < 24 || png.len() > 512 * 1024 || !png.starts_with(SIG) || &png[12..16] != b"IHDR" {
            return None;
        }
        let w = u32::from_be_bytes(png[16..20].try_into().ok()?);
        let h = u32::from_be_bytes(png[20..24].try_into().ok()?);
        if w != h || w == 0 || w > 256 {
            return None;
        }
        let side = if w == 256 { 0 } else { w as u8 };
        dir.extend([side, side, 0, 0]);
        dir.extend(1u16.to_le_bytes());
        dir.extend(32u16.to_le_bytes());
        dir.extend((png.len() as u32).to_le_bytes());
        dir.extend((offset as u32).to_le_bytes());
        offset += png.len();
        body.extend_from_slice(png);
    }
    dir.extend(body);
    Some(dir)
}

/// Keeps `ico` for `plugin` in `dir` as `<plugin>-<hash>.ico` (a changed icon is a new file, so
/// Windows' icon cache never shows the old one) and returns its path.
fn write_icon(dir: &std::path::Path, plugin: &str, ico: &[u8]) -> Result<std::path::PathBuf, String> {
    // FNV-1a: only to name the file.
    let hash = ico.iter().fold(0xcbf29ce484222325u64, |h, b| (h ^ *b as u64).wrapping_mul(0x100000001b3));
    let path = dir.join(format!("{plugin}-{hash:016x}.ico"));
    if !path.exists() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        std::fs::write(&path, ico).map_err(|e| e.to_string())?;
    }
    Ok(path)
}

/// Takes from `dir` the icons no longer in `keep`.
fn tidy_icons(dir: &std::path::Path, keep: &[std::path::PathBuf]) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let p = e.path();
        if p.extension().is_some_and(|x| x == "ico") && !keep.contains(&p) {
            let _ = std::fs::remove_file(p);
        }
    }
}

/// Whether the shell opens a link for `plugin` in a window of the app's own (src/extensions.js
/// openPlugin, src/screen.js openScreen): its card on the pages or its own instance running, the
/// window surface, and that window open already or a free one.
fn lands_in_window<R: Runtime>(app: &AppHandle<R>, plugin: &str, surface: Option<&str>) -> bool {
    let mut open: HashSet<String> = app.webview_windows().into_keys().filter(|l| l.starts_with("screen-")).collect();
    let surfaces = {
        let state = app.state::<crate::state::AppState>();
        let rt = state.runtime.read().unwrap();
        // A link that started Glyx comes before the shell is up, which first reopens the windows
        // open when Glyx quit (src/extensions.js restoreScreens): those are not open yet, but
        // are by the time openScreen counts them.
        if !SHELL_UP.load(Ordering::Relaxed) {
            open.extend(reopened(&rt, &crate::screen::to_reopen(&state.paths.data_root)).iter().map(|p| label_of(p)));
        }
        app_surfaces(&rt, plugin)
    };
    let Some(surfaces) = surfaces else { return false };
    in_window(&surfaces, surface, open.contains(&label_of(plugin)), open.len())
}

/// The label of `plugin`'s screen window, as src/screen.js names it.
fn label_of(plugin: &str) -> String {
    format!("screen-{}", plugin.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect::<String>())
}

/// The surfaces of `plugin`'s mini app when the shell can open it, else None: as a card bridge.rs
/// layout_get gives "app" to (on the pages, not hidden, running), else as the app's own instance
/// `@app:<plugin>` (src/apps.js appTarget). A blocked own instance opens nothing, and the shell
/// says it needs setup, in the dashboard.
fn app_surfaces(rt: &crate::state::Runtime, plugin: &str) -> Option<Vec<String>> {
    let card = crate::state::widgets_with_ids(&rt.config, &rt.widget_ids).any(|(w, id)| w.plugin == plugin && !w.hidden && rt.instances.contains_key(id));
    let runs = card || rt.instances.contains_key(&crate::config::app_id(plugin));
    let app = rt.plugins.get(plugin).filter(|_| runs)?.manifest.app_card("")?;
    Some(app.get("surfaces").and_then(Value::as_array).map(|a| a.iter().filter_map(|s| Some(s.as_str()?.to_string())).collect()).unwrap_or_default())
}

/// The plugins whose windows the shell reopens from `list` (screen.rs to_reopen) as src/apps.js
/// reopenTarget does: an entry whose widget is still of its plugin or gone (the app's card or own
/// instance stands in), not one whose id is another plugin's now (a widget renumbered, another
/// app's own instance); of an app that opens in a window (restoreScreens asks for that surface).
fn reopened(rt: &crate::state::Runtime, list: &[Value]) -> Vec<String> {
    list.iter()
        .filter_map(|x| {
            let plugin = x.get("plugin")?.as_str()?;
            let widget = x.get("widget").and_then(Value::as_str).unwrap_or("");
            let owner = crate::state::widgets_with_ids(&rt.config, &rt.widget_ids)
                .find(|(_, id)| id.as_str() == widget)
                .map(|(w, _)| w.plugin.as_str())
                .or_else(|| crate::config::app_of(widget));
            owner.is_none_or(|o| o == plugin).then(|| plugin.to_string())
        })
        .filter(|p| app_surfaces(rt, p).is_some_and(|s| s.iter().any(|x| x == "window")))
        .collect()
}

/// Where openScreen puts it: the surface asked for if the app has it, else the window when its
/// window is open, else the app's first surface; a new window only when fewer than MAX_WINDOWS
/// are open (else it asks, in the dashboard). Not known here: a page screen of it already open,
/// which an unnamed surface would keep; links always name one.
fn in_window(surfaces: &[String], asked: Option<&str>, own_open: bool, open: usize) -> bool {
    let has = |s: &str| surfaces.iter().any(|x| x == s);
    let window = match asked {
        Some(s) if has(s) => s == "window",
        _ => own_open || surfaces.first().is_some_and(|s| s == "window"),
    };
    window && (own_open || open < crate::screen::MAX_WINDOWS)
}

/// The app a link asked for before the shell was ready, once: `{ plugin, surface }` or null.
#[tauri::command]
pub fn app_pending() -> Value {
    SHELL_UP.store(true, Ordering::Relaxed);
    PENDING.lock().unwrap().take().map_or(Value::Null, |(plugin, surface)| json!({ "plugin": plugin, "surface": surface }))
}

/// A name that can be a file name: what Windows refuses in one taken out.
fn file_name(name: &str) -> String {
    let n: String = name.chars().filter(|c| !"<>:\"/\\|?*".contains(*c) && !c.is_control()).collect();
    let n = n.trim().trim_end_matches('.').to_string();
    if n.is_empty() { "Mini app".into() } else { n.chars().take(60).collect() }
}

#[cfg(windows)]
mod shell {
    use windows::core::{Interface, HSTRING, PCWSTR, PWSTR};
    use windows::Win32::System::Com::StructuredStorage::{PropVariantClear, PROPVARIANT};
    use windows::Win32::System::Com::CoTaskMemAlloc;
    use windows::Win32::System::Variant::VT_LPWSTR;
    use windows::Win32::Storage::EnhancedStorage::PKEY_Title;
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, IPersistFile, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, STGM_READ};
    use windows::Win32::UI::Shell::Common::{IObjectArray, IObjectCollection};
    use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;
    use windows::Win32::UI::Shell::{DestinationList, EnumerableObjectCollection, FOLDERID_Desktop, ICustomDestinationList, IShellLinkW, SHGetKnownFolderPath, ShellLink, KF_FLAG_DEFAULT};

    /// Runs `f` on a thread of its own with COM set up for it, as the Shell's objects want.
    pub fn with_com<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
        std::thread::Builder::new()
            .name("glyx-shell-com".into())
            .spawn(move || {
                // SAFETY: once per thread, before any COM call on it; S_FALSE (already) is fine.
                let _ = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
                f()
            })
            .map_err(|e| format!("The Windows shell call could not start: {e}"))?
            .join()
            .map_err(|_| "The Windows shell call failed.".to_string())?
    }

    /// A link to Glyx itself with `args`, named `title` (the jump list shows it), with the icon
    /// file `icon`, else Glyx's.
    pub fn link(args: &str, title: &str, tip: &str, icon: Option<&std::path::Path>) -> Result<IShellLinkW, String> {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let exe = HSTRING::from(exe.as_os_str());
        // SAFETY: COM is set up on this thread (with_com); every string outlives its call.
        unsafe {
            let l: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).map_err(|e| e.to_string())?;
            l.SetPath(&exe).map_err(|e| e.to_string())?;
            l.SetArguments(&HSTRING::from(args)).map_err(|e| e.to_string())?;
            match icon {
                Some(i) => l.SetIconLocation(&HSTRING::from(i.as_os_str()), 0),
                None => l.SetIconLocation(&exe, 0),
            }
            .map_err(|e| e.to_string())?;
            l.SetDescription(&HSTRING::from(tip)).map_err(|e| e.to_string())?;
            let store: IPropertyStore = l.cast().map_err(|e| e.to_string())?;
            let mut name = text_value(title)?;
            let set = store.SetValue(&PKEY_Title, &name).and_then(|_| store.Commit());
            let _ = PropVariantClear(&mut name);
            set.map_err(|e| e.to_string())?;
            Ok(l)
        }
    }

    /// A text value (VT_LPWSTR) for a property, its string in COM's memory: freed by PropVariantClear.
    fn text_value(text: &str) -> Result<PROPVARIANT, String> {
        let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
        // SAFETY: the buffer is as long as `wide`, written once, and owned by the PROPVARIANT.
        unsafe {
            let mem = CoTaskMemAlloc(wide.len() * 2) as *mut u16;
            if mem.is_null() {
                return Err("Out of memory.".into());
            }
            std::ptr::copy_nonoverlapping(wide.as_ptr(), mem, wide.len());
            let mut v = PROPVARIANT::default();
            (*v.Anonymous.Anonymous).vt = VT_LPWSTR;
            (*v.Anonymous.Anonymous).Anonymous.pwszVal = PWSTR(mem);
            Ok(v)
        }
    }

    /// The desktop folder (it may be in OneDrive).
    pub fn desktop() -> Result<std::path::PathBuf, String> {
        // SAFETY: the returned string is freed with CoTaskMemFree, as the API says.
        unsafe {
            let p = SHGetKnownFolderPath(&FOLDERID_Desktop, KF_FLAG_DEFAULT, None).map_err(|e| e.to_string())?;
            let s = p.to_string().map_err(|e| e.to_string());
            CoTaskMemFree(Some(p.0 as *const _));
            Ok(std::path::PathBuf::from(s?))
        }
    }

    /// Saves `l` as the shortcut `path`.
    pub fn save(l: &IShellLinkW, path: &std::path::Path) -> Result<(), String> {
        // SAFETY: COM is set up on this thread; the path string outlives the call.
        unsafe {
            let file: IPersistFile = l.cast().map_err(|e| e.to_string())?;
            file.Save(PCWSTR(HSTRING::from(path.as_os_str()).as_ptr()), true).map_err(|e| e.to_string())
        }
    }

    /// The links the user took off the jump list ("Remove from this list"), by their arguments:
    /// kept while Glyx runs, since Windows tells them once, and a list holding one again is refused
    /// (AppendCategory fails with E_ACCESSDENIED and nothing is committed from then on).
    static REMOVED: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

    /// The arguments of the link `l`.
    unsafe fn args(l: &IShellLinkW) -> Option<String> {
        // INFOTIPSIZE, the longest arguments a link holds.
        let mut buf = [0u16; 1024];
        // SAFETY: as the caller's; the buffer outlives the call.
        unsafe { l.GetArguments(&mut buf).ok()? };
        let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        Some(String::from_utf16_lossy(&buf[..end]))
    }

    /// The arguments of each link of `items`.
    unsafe fn args_of(items: &IObjectArray) -> Vec<String> {
        // SAFETY: as the caller's.
        unsafe { (0..items.GetCount().unwrap_or(0)).filter_map(|i| args(&items.GetAt::<IShellLinkW>(i).ok()?)).collect() }
    }

    /// The arguments and description of the shortcut file `path`, or None when it is none that loads.
    pub fn shortcut_marks(path: &std::path::Path) -> Option<(String, String)> {
        // SAFETY: COM is set up on this thread (with_com); the path string and buffer outlive the calls.
        unsafe {
            let l: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
            let file: IPersistFile = l.cast().ok()?;
            file.Load(&HSTRING::from(path.as_os_str()), STGM_READ).ok()?;
            let mut buf = [0u16; 1024];
            l.GetDescription(&mut buf).ok()?;
            let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
            Some((args(&l)?, String::from_utf16_lossy(&buf[..end])))
        }
    }

    /// The arguments of the shortcut file `path`, or None when it is none that loads.
    pub fn shortcut_args(path: &std::path::Path) -> Option<String> {
        // SAFETY: COM is set up on this thread (with_com); the path string outlives the call.
        unsafe {
            let l: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
            let file: IPersistFile = l.cast().ok()?;
            file.Load(&HSTRING::from(path.as_os_str()), STGM_READ).ok()?;
            args(&l)
        }
    }

    /// The taskbar button's jump list: a "Mini apps" category of `links` (their arguments and
    /// themselves) but the ones the user removed, or none when that leaves none, and the `tasks`
    /// (which the user cannot remove).
    pub fn jump_list(links: Vec<(String, IShellLinkW)>, tasks: Vec<IShellLinkW>) -> Result<(), String> {
        // SAFETY: COM is set up on this thread (with_com).
        unsafe {
            let list: ICustomDestinationList = CoCreateInstance(&DestinationList, None, CLSCTX_INPROC_SERVER).map_err(|e| e.to_string())?;
            let mut slots = 0u32;
            let removed: IObjectArray = list.BeginList(&mut slots).map_err(|e| e.to_string())?;
            let removed = {
                let mut all = REMOVED.lock().unwrap();
                for a in args_of(&removed) {
                    if !all.contains(&a) {
                        all.push(a);
                    }
                }
                all.clone()
            };
            let links: Vec<IShellLinkW> = links.into_iter().filter(|(args, _)| !removed.contains(args)).map(|(_, l)| l).collect();
            if !links.is_empty() {
                let items: IObjectCollection = CoCreateInstance(&EnumerableObjectCollection, None, CLSCTX_INPROC_SERVER).map_err(|e| e.to_string())?;
                for l in links.iter().take(slots.max(1) as usize) {
                    items.AddObject(l).map_err(|e| e.to_string())?;
                }
                let array: IObjectArray = items.cast().map_err(|e| e.to_string())?;
                list.AppendCategory(&HSTRING::from("Mini apps"), &array).map_err(|e| e.to_string())?;
            }
            if !tasks.is_empty() {
                let items: IObjectCollection = CoCreateInstance(&EnumerableObjectCollection, None, CLSCTX_INPROC_SERVER).map_err(|e| e.to_string())?;
                for t in &tasks {
                    items.AddObject(t).map_err(|e| e.to_string())?;
                }
                let array: IObjectArray = items.cast().map_err(|e| e.to_string())?;
                list.AddUserTasks(&array).map_err(|e| e.to_string())?;
            }
            list.CommitList().map_err(|e| e.to_string())
        }
    }
}

/// Puts a shortcut on the desktop that opens `plugin`'s mini app (`name`); returns its path.
#[tauri::command]
pub async fn app_shortcut(plugin: String, name: String) -> Result<String, String> {
    if !crate::plugins::valid_id(&plugin) {
        return Err("Not a mini app.".into());
    }
    #[cfg(windows)]
    {
        let base = file_name(&name);
        shell::with_com(move || {
            let args = link(&plugin);
            let l = shell::link(&args, &name, &format!("Open {name} {SHORTCUT_TIP}"), None)?;
            let path = free_path(&shell::desktop()?, &base, |p| shell::shortcut_args(p).as_deref() == Some(args.as_str()))?;
            shell::save(&l, &path)?;
            Ok(path.to_string_lossy().into_owned())
        })
    }
    #[cfg(not(windows))]
    {
        let _ = (name, file_name("x"));
        Err("Shortcuts are made on Windows only for now.".into())
    }
}

/// What `app_shortcut` writes in every shortcut it makes, so an uninstall can find them again
/// whatever they were named (`free_path`): arguments starting with this, and a description
/// ending with `SHORTCUT_TIP`.
const SHORTCUT_ARGS: &str = "glyx://app?plugin=";
const SHORTCUT_TIP: &str = "(Glyx mini app)";

/// Whether a shortcut with these arguments and description is one `app_shortcut` made.
fn is_our_shortcut(args: &str, description: &str) -> bool {
    args.starts_with(SHORTCUT_ARGS) && description.ends_with(SHORTCUT_TIP)
}

/// Removes the mini app shortcuts Glyx put on the desktop (`app_shortcut`), for the uninstaller
/// (installer.rs): they would point at an exe that is gone. Returns how many went.
pub fn remove_shortcuts() -> usize {
    #[cfg(windows)]
    {
        let removed = shell::with_com(|| {
            let dir = shell::desktop()?;
            let entries = std::fs::read_dir(&dir).map_err(|e| e.to_string())?;
            let mut n = 0;
            for p in entries.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("lnk"))) {
                if shell::shortcut_marks(&p).is_some_and(|(a, d)| is_our_shortcut(&a, &d)) && std::fs::remove_file(&p).is_ok() {
                    n += 1;
                }
            }
            Ok(n)
        });
        removed.unwrap_or_else(|e| {
            log::warn!("cannot remove the mini app shortcuts: {e}");
            0
        })
    }
    #[cfg(not(windows))]
    {
        0
    }
}

/// Where in `dir` the shortcut `base` goes: `base.lnk`, else `base (Glyx).lnk`, `base (Glyx 2).lnk`
/// and on, the first that is free or is this app's own (`mine`, which saving again refreshes), so
/// another program's shortcut of that name (a package names itself) is never written over.
#[cfg_attr(not(windows), allow(dead_code))]
fn free_path(dir: &std::path::Path, base: &str, mine: impl Fn(&std::path::Path) -> bool) -> Result<std::path::PathBuf, String> {
    (0..100)
        .map(|n| match n {
            0 => format!("{base}.lnk"),
            1 => format!("{base} (Glyx).lnk"),
            n => format!("{base} (Glyx {n}).lnk"),
        })
        .map(|f| dir.join(f))
        .find(|p| !p.exists() || mine(p))
        .ok_or_else(|| "The desktop has too many shortcuts of that name.".into())
}

/// Sets the taskbar button's jump list (src/jump-list.js): the mini apps `apps` (`[{ plugin,
/// name, icon }]`, in order; `icon` the app's icon as base64 PNG images, one per size) and the
/// `tasks` (`[{ title, what, text }]`, a view of the shell each, `open_view`).
#[tauri::command]
pub async fn app_jump_list(state: tauri::State<'_, crate::state::AppState>, apps: Vec<Value>, tasks: Option<Vec<Value>>) -> Result<(), String> {
    use base64::Engine as _;
    let dir = state.paths.default_dir.join("jump-icons");
    let apps: Vec<(String, String, Option<Vec<u8>>)> = apps
        .iter()
        .filter_map(|a| {
            let plugin = a.get("plugin")?.as_str()?.to_string();
            let name = a.get("name")?.as_str()?.chars().take(60).collect();
            let pngs: Option<Vec<Vec<u8>>> = a.get("icon").and_then(Value::as_array).map(|l| {
                l.iter().filter_map(|x| base64::engine::general_purpose::STANDARD.decode(x.as_str()?).ok()).collect()
            });
            Some((plugin, name, pngs.as_deref().and_then(ico_of)))
        })
        .filter(|(p, _, _)| crate::plugins::valid_id(p))
        .take(10)
        .collect();
    let tasks: Vec<(String, String)> = tasks
        .unwrap_or_default()
        .iter()
        .filter_map(|t| {
            let title: String = t.get("title")?.as_str()?.trim().chars().take(60).collect();
            let what = t.get("what")?.as_str()?;
            let text: String = t.get("text").and_then(Value::as_str).unwrap_or("").chars().filter(|c| !c.is_control()).take(MAX_TYPED).collect();
            (VIEWS.contains(&what) && !title.is_empty()).then(|| (title, view_link(what, &text)))
        })
        .take(8)
        .collect();
    // The icons: a file that cannot be written leaves Glyx's icon on that app.
    let icons: Vec<Option<std::path::PathBuf>> = apps
        .iter()
        .map(|(p, _, ico)| ico.as_ref().and_then(|i| write_icon(&dir, p, i).inspect_err(|e| log::warn!("jump list: icon of {p}: {e}")).ok()))
        .collect();
    tidy_icons(&dir, &icons.iter().flatten().cloned().collect::<Vec<_>>());
    #[cfg(windows)]
    {
        // The shell does not wait on this, so a list Windows refused shows only in glyx.log.
        shell::with_com(move || {
            let links = apps
                .iter()
                .zip(&icons)
                .map(|((p, n, _), icon)| Ok((link(p), shell::link(&link(p), n, &format!("Open {n}"), icon.as_deref())?)))
                .collect::<Result<Vec<_>, String>>()?;
            let tasks = tasks.iter().map(|(title, args)| shell::link(args, title, title, None)).collect::<Result<Vec<_>, String>>()?;
            shell::jump_list(links, tasks)
        })
        .inspect_err(|e| log::warn!("jump list: cannot set it: {e}"))
    }
    #[cfg(not(windows))]
    {
        let _ = (apps, tasks, icons);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_links() {
        assert_eq!(file_name("Vocab: words?"), "Vocab words");
        assert_eq!(file_name("  ..."), "Mini app");
        assert_eq!(link("cleon.vocab"), "glyx://app?plugin=cleon.vocab&surface=window");
        *PENDING.lock().unwrap() = None;
        assert_eq!(app_pending(), Value::Null);
        assert_eq!(view_link("palette", ""), "glyx://palette");
        assert_eq!(view_link("palette", "note: "), "glyx://palette?text=note%3A+");
        assert_eq!(view_link("settings", "x"), "glyx://settings");
    }

    /// A .ico holds the PNG images as they are, each named by its size (256 as 0); anything that
    /// is not a square PNG of at most 256 px makes none.
    #[test]
    fn icons_of_png_images() {
        let png = |side: u32, extra: usize| {
            let mut v = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
            v.extend(side.to_be_bytes());
            v.extend(side.to_be_bytes());
            v.extend(std::iter::repeat_n(7u8, extra));
            v
        };
        let (a, b) = (png(16, 5), png(256, 9));
        let ico = ico_of(&[a.clone(), b.clone()]).unwrap();
        assert_eq!(&ico[..6], &[0, 0, 1, 0, 2, 0]);
        assert_eq!((ico[6], ico[22]), (16, 0));
        let at = |i: usize| u32::from_le_bytes(ico[i..i + 4].try_into().unwrap()) as usize;
        assert_eq!((at(6 + 8), at(6 + 12)), (a.len(), 38));
        assert_eq!(&ico[38..38 + a.len()], &a[..]);
        assert_eq!(&ico[at(22 + 12)..], &b[..]);
        assert!(ico_of(&[]).is_none());
        assert!(ico_of(&[png(300, 0)]).is_none());
        assert!(ico_of(&[b"GIF89a not a png at all".to_vec()]).is_none());
        let mut wide = png(16, 0);
        wide[23] = 32;
        assert!(ico_of(&[wide]).is_none());
    }

    /// A changed icon is a new file; the ones no app has any more go.
    #[test]
    fn icon_files() {
        let dir = std::env::temp_dir().join(format!("glyx-ico-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let one = write_icon(&dir, "glyx.notes", b"one").unwrap();
        assert_eq!(write_icon(&dir, "glyx.notes", b"one").unwrap(), one);
        let two = write_icon(&dir, "glyx.notes", b"two").unwrap();
        assert_ne!(one, two);
        tidy_icons(&dir, std::slice::from_ref(&two));
        assert!(!one.exists() && two.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A view link before the shell is up waits; the shell takes it once.
    #[test]
    fn views_wait_for_the_shell() {
        VIEW.lock().unwrap().1 = Some(json!({ "what": "settings", "text": "" }));
        assert_eq!(view_pending()["what"], "settings");
        assert_eq!(view_pending(), Value::Null);
    }

    /// A link ends in a window of the app's own only as openScreen would put it there; else the
    /// dashboard shows (a page screen, the too-many-windows question).
    #[test]
    fn where_a_link_lands() {
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        let both = s(&["page", "window"]);
        assert!(in_window(&both, Some("window"), false, 0));
        assert!(!in_window(&both, Some("page"), true, 1));
        assert!(!in_window(&s(&["page"]), Some("window"), false, 0));
        assert!(in_window(&s(&["window"]), None, false, 2));
        // Three open: a new one asks first, its own comes forward.
        assert!(!in_window(&both, Some("window"), false, crate::screen::MAX_WINDOWS));
        assert!(in_window(&both, Some("window"), true, crate::screen::MAX_WINDOWS));
    }

    /// Only a running widget is the app's card (layout_get gives a blocked one no "app"), and a
    /// window kept from last time counts once its widget is such a card.
    #[test]
    fn cards_and_reopened_windows() {
        use crate::state::{assign_ids, Instance, Runtime};
        let mut plugins = std::collections::HashMap::new();
        let root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../plugins");
        crate::plugins::discover(&root, true, &mut plugins, &mut Vec::new());
        // Vocabulary is a package from the gallery (packages/), as the user would install it.
        crate::plugins::discover(&root.join("../packages"), false, &mut plugins, &mut Vec::new());
        let config = crate::config::parse("pages: [{ name: a, columns: [{ widgets: [{ plugin: cleon.vocab }, { plugin: glyx.clock }] }] }]").unwrap();
        let mut rt = Runtime { widget_ids: assign_ids(&config), config, plugins, ..Runtime::default() };
        let id = rt.widget_ids[0][0].clone();
        // Blocked (no instance): no card, so a link ends in the dashboard.
        assert_eq!(app_surfaces(&rt, "cleon.vocab"), None);
        let list = [json!({ "plugin": "cleon.vocab", "widget": id })];
        assert!(reopened(&rt, &list).is_empty());
        let inst = Instance {
            plugin_id: "cleon.vocab".into(), title: "Vocabulary".into(), config: json!({}), refresh: None, own_refresh: false, height: 200,
            fixed: false, rows: None, x: None, y: None, cols: None, pinned: false, width: None, variant: None,
        };
        rt.instances.insert(id.clone(), inst);
        assert!(app_surfaces(&rt, "cleon.vocab").is_some_and(|s| s.iter().any(|x| x == "window")));
        assert_eq!(reopened(&rt, &list), ["cleon.vocab"]);
        // A widget that is no app reopens nothing; one gone since, as the app's card.
        assert_eq!(app_surfaces(&rt, "glyx.clock"), None);
        assert_eq!(reopened(&rt, &[json!({ "plugin": "cleon.vocab", "widget": "vocab-9" })]), ["cleon.vocab"]);
        // An id another plugin's widget has now: not this app's window.
        let clock = rt.widget_ids[0][1].clone();
        let clock_inst = Instance { plugin_id: "glyx.clock".into(), ..rt.instances[&id].clone() };
        rt.instances.insert(clock.clone(), clock_inst);
        assert!(reopened(&rt, &[json!({ "plugin": "cleon.vocab", "widget": clock })]).is_empty());
        assert_eq!(label_of("cleon.vocab"), "screen-cleon_vocab");
        // No card running: the app's own instance opens it, and a blocked one nothing.
        rt.instances.remove(&id);
        assert_eq!(app_surfaces(&rt, "cleon.vocab"), None);
        assert!(reopened(&rt, &[json!({ "plugin": "cleon.vocab", "widget": "vocab-9" })]).is_empty());
        let own = crate::config::app_id("cleon.vocab");
        rt.instances.insert(own.clone(), Instance { plugin_id: "cleon.vocab".into(), ..rt.instances[&clock].clone() });
        assert!(app_surfaces(&rt, "cleon.vocab").is_some_and(|s| s.iter().any(|x| x == "window")));
        assert_eq!(reopened(&rt, &[json!({ "plugin": "cleon.vocab", "widget": "vocab-9" })]), ["cleon.vocab"]);
        assert_eq!(reopened(&rt, &[json!({ "plugin": "cleon.vocab", "widget": own })]), ["cleon.vocab"]);
        assert!(reopened(&rt, &[json!({ "plugin": "cleon.vocab", "widget": clock })]).is_empty());
        assert!(reopened(&rt, &[json!({ "plugin": "acme.gone", "widget": "x-1" })]).is_empty());
    }

    /// Another program's shortcut of the same name is kept; Glyx's own is saved over.
    #[test]
    fn the_uninstaller_finds_our_shortcuts() {
        assert!(is_our_shortcut(&link("glyx.notes"), &format!("Open Notes {SHORTCUT_TIP}")));
        assert!(!is_our_shortcut(&link("glyx.notes"), "Open Notes"), "another program's link to Glyx");
        assert!(!is_our_shortcut("--other", &format!("Open Notes {SHORTCUT_TIP}")));
    }

    #[test]
    fn a_shortcut_takes_a_free_name() {
        let dir = std::env::temp_dir().join(format!("glyx-lnk-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(free_path(&dir, "Notes", |_| false).unwrap(), dir.join("Notes.lnk"));
        std::fs::write(dir.join("Notes.lnk"), "theirs").unwrap();
        assert_eq!(free_path(&dir, "Notes", |_| false).unwrap(), dir.join("Notes (Glyx).lnk"));
        std::fs::write(dir.join("Notes (Glyx).lnk"), "theirs too").unwrap();
        assert_eq!(free_path(&dir, "Notes", |_| false).unwrap(), dir.join("Notes (Glyx 2).lnk"));
        assert_eq!(free_path(&dir, "Notes", |p| p.ends_with("Notes.lnk")).unwrap(), dir.join("Notes.lnk"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
