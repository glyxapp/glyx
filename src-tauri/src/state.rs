//! Shared app state: paths, loaded config, plugins and widget instances.
//!
//! # Locks held together
//!
//! Where one lock is taken while another is held, it is in this order, never the other way:
//!
//! 1. The sync service's `inner` (svc/sync/service.rs): a round holds it through its calls to
//!    the server and through `Dashboard::apply`, which writes glyx.yml and reloads it.
//! 2. `import` (the import waiting for the user), then `runtime`: `import_apply` looks at the
//!    file it would patch.
//! 3. `loading`, then `runtime`: one reload at a time.
//! 4. `runtime`, then `retired`, `drafts`, `trashing` and under it `pending_trash` (`trash_removed_later`),
//!    `time_scheme`, plugin_updates.rs `FOUND`, access.rs `shared`, the key counter's thread
//!    (`set_enabled`), the overlay's pills (label.rs `alert`), and the stores' own locks
//!    (`storage`, `sources`).
//! 5. In the store, its list of plugins (`slots`), then each plugin's files, by plugin id
//!    (`freeze`); a plugin's files, then the sync service's `marks` (`on_saved`).
//! 6. The sync service's `inner`, then its `status`, `pace`, `later`, `log` and `lan`.
//!
//! settings `WRITE`, alarm.rs, keys.rs and lan_drop's locks take none of the above while held.
//! `runtime` is never read again while it is held: std's RwLock lets a waiting writer (a reload)
//! go first, so a second read would wait for it, and it for the first. No lock here is held
//! while waiting for the main thread or on the async runtime, but the sync service's `inner`;
//! what the runtime's own threads ask of the sync service never waits for it (`lan_key`).

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::config::{self, Config, LabelCfg, WidgetCfg};
use crate::plugins::{self, Plugin};
use crate::svc::{ai_usage::AiUsage, alarm::Alarms, keys::KeyCounter, net::Net, provided::Provided, source::Sources, storage::Storage, system::LazyProbe};
use crate::label::{LabelHost, Route};
use crate::limit::Limiter;

pub struct Paths {
    /// glyx.yml and its backups (`locations.rs`).
    pub config_dir: PathBuf,
    /// This computer's files: `data\`, `state\`, `claude-status\` and `plugins\`.
    pub data_root: PathBuf,
    /// `%APPDATA%\Glyx`, where `location.json` lives.
    pub default_dir: PathBuf,
    /// Widget storage, `<data_root>\data` (with `cache\` and `trash\` in it, svc/storage/mod.rs).
    pub data_dir: PathBuf,
    pub builtin_plugins: PathBuf,
    #[cfg_attr(not(feature = "edition-advanced"), allow(dead_code))]
    pub user_plugins: PathBuf,
    pub sdk: PathBuf,
    /// A chosen config folder that was not available at startup.
    pub location_warnings: Vec<String>,
    /// The chosen data folder, when it was not available at startup: `data_root` is the default
    /// then, read-only until the user chooses (settings/data.rs data_folder, docs/widget-data.md §5.4).
    pub missing_data: Option<PathBuf>,
    /// `location.json` could not be read: the folders are the default ones, read-only, and no
    /// glyx.yml is made there (locations.rs `unreadable`).
    pub location_unreadable: bool,
}

#[derive(Debug, Clone)]
pub struct Instance {
    pub plugin_id: String,
    pub title: String,
    pub config: Value,
    pub refresh: Option<Duration>,
    /// `refresh` is the widget's own, from glyx.yml, not the manifest's default: it then wins
    /// over a source's `every` (docs/widget-data.md §4.3).
    pub own_refresh: bool,
    /// Height the iframe starts at.
    pub height: u32,
    /// The user fixed the height; plugin resize requests are ignored.
    pub fixed: bool,
    /// Fixed height in grid rows; with `fixed` and no rows, `height` is a px height from
    /// before the grid.
    pub rows: Option<u32>,
    /// Place on the page's grid: first cell from the left and row from the top, when set.
    pub x: Option<u32>,
    pub y: Option<u32>,
    /// Width in grid cells.
    pub cols: Option<u32>,
    /// The size is the user's (`fixed` in glyx.yml): Smart layout keeps it.
    pub pinned: bool,
    /// Width in px from before the grid, when `cols` is not set.
    pub width: Option<u32>,
    pub variant: Option<String>,
}

/// A widget that does not run: unknown plugin, invalid config or missing required options.
#[derive(Debug, Clone, Serialize)]
pub struct Blocked {
    pub title: String,
    /// "invalid" or "setup" (docs/settings.md §5.3).
    pub status: &'static str,
    pub message: String,
}

#[derive(Default)]
pub struct Runtime {
    pub config: Config,
    /// The skins the installed packages bring, for the backdrop and pills of a window that shows
    /// one (`Theme::scheme`).
    pub user_skins: config::UserSkins,
    pub config_path: PathBuf,
    /// Revision of the config file text last read (see `settings::rev`).
    pub rev: String,
    pub error: Option<String>,
    pub warnings: Vec<String>,
    pub plugins: HashMap<String, Plugin>,
    /// Instance id of every widget, by page, column and position.
    pub widget_ids: Vec<Vec<String>>,
    pub instances: HashMap<String, Instance>,
    pub blocked: HashMap<String, Blocked>,
    /// Where each `label.tray` / `label.pills` source goes; only these widgets may set a label.
    pub label_routes: Vec<Route>,
    /// Unsaved `label` from the Settings window, shown live until it saves or closes.
    pub label_preview: Option<LabelCfg>,
    /// The tray and pills of glyx.yml that show no widget, for the shell's banner to mend.
    pub label_missing: Vec<LabelMissing>,
    /// Widgets of the Widget lab (bridge.rs lab_open), by instance id: not in glyx.yml, kept
    /// across reloads until the app closes.
    pub lab: HashMap<String, Instance>,
}

impl Runtime {
    /// The `label` section in effect: the Settings draft while it is open, else glyx.yml's.
    pub fn label(&self) -> &LabelCfg {
        self.label_preview.as_ref().unwrap_or(&self.config.label)
    }

    /// Shows `label` (or the saved one, for `None`) without writing glyx.yml.
    pub fn preview_label(&mut self, label: Option<LabelCfg>) {
        self.label_preview = label;
        self.label_routes = label_routes(&self.config, self.label(), &self.widget_ids).0;
    }

    /// What does not run, for Diagnostics: an app's own instance that needs setup is left out,
    /// since nothing on the pages is wrong (its tile in Mini apps says so).
    pub fn issues_blocked(&self) -> HashMap<&String, &Blocked> {
        self.blocked.iter().filter(|(id, _)| config::app_of(id).is_none()).collect()
    }

    /// Settings › Diagnostics' list: the file's error, the warnings, what does not run, and where
    /// in the file each warning of a value this Glyx does not know is (`fixes`, its Use default).
    /// No fixes while the file has an error: the config running then is an earlier one.
    pub fn issues(&self) -> serde_json::Value {
        let fixes: Vec<serde_json::Value> = if self.error.is_some() {
            Vec::new()
        } else {
            self.config.warnings.iter().zip(&self.config.warning_paths).map(|(w, p)| serde_json::json!({ "warning": w, "path": p })).collect()
        };
        serde_json::json!({ "error": self.error, "warnings": self.warnings, "blocked": self.issues_blocked(), "fixes": fixes })
    }
}

pub struct AppState {
    pub paths: Paths,
    pub runtime: RwLock<Runtime>,
    pub net: Net,
    /// The WebView's proxy and the hosts its pages asked for (egress.rs).
    pub egress: Arc<crate::egress::Egress>,
    /// Shared with the thread that saves its batched writes (Storage::start).
    pub storage: Arc<Storage>,
    /// Sync between the user's computers (svc/sync, docs/sync.md): off until one is set up.
    pub sync: Arc<crate::svc::sync::service::Service>,
    /// What the widgets' sources loaded last, who loads them next and when (svc/source.rs).
    pub sources: Sources,
    /// The sources the host reads itself: system, keys, AI usage, clock (svc/provided.rs).
    pub provided: Provided,
    /// Alarms widgets set (host.alarm, svc/alarm.rs), kept in `statelarms.json`.
    pub alarms: Alarms,
    /// Built in the background once a widget reads the system (svc/system.rs LazyProbe): get()
    /// waits only if one asks before it is ready.
    pub system: LazyProbe,
    pub keys: Arc<KeyCounter>,
    /// Shared with blocking scan tasks.
    pub ai: Arc<AiUsage>,
    /// The rate limits on what pages ask for: links, requests to an AI provider, other packages'
    /// commands, notifications (limit.rs).
    pub limits: Limiter,
    /// The scheme of the `time` preset now, as the shell last said (`config::TimeScheme`).
    time_scheme: Mutex<config::TimeScheme>,
    /// Held by `load` from start to end, so one reload runs at a time.
    loading: Mutex<()>,
    /// Widgets a reload took out of glyx.yml, by instance id, as they ran, and when: for
    /// `RETIRED_GRACE` their pages' last calls still resolve (`resolve`), so what a page sends as
    /// its frame goes (its last writes, frame-session.js) is not refused for a widget just removed.
    retired: Mutex<HashMap<String, (Instance, Instant)>>,
    /// What removed widgets stored, on its way to the trash once their pages had `RETIRED_GRACE`
    /// to send their last writes (`trash_later`, `trash_due`).
    pending_trash: Mutex<Vec<TrashLater>>,
    /// Held while a batch of them goes to the trash (`trash_pending`): whoever asks for one of
    /// them now waits for the batch it is in.
    trashing: Mutex<()>,
    /// The catalogs as last read (catalog.rs).
    pub catalogs: crate::catalog::Cache,
    pub label: LabelHost,
    /// An import waiting for the user to confirm it.
    pub import: Mutex<crate::import::ImportSlot>,
    /// Widgets previewed with draft options (settings_preview): what their pages write to their
    /// states goes to an overlay in memory, `draft~<id>`, never to the store (§5.4).
    pub drafts: Mutex<std::collections::HashSet<String>>,
    /// The indexes of the tables queried lately (docs/data-tables.md §7.2), kept per revision.
    pub tables: crate::svc::table::Indexes,
}

/// Dev builds only: `GLYX_OFFSCREEN` set, Glyx's windows open beyond every screen and never take
/// the focus, so a tool that drives a copy (tools/smoke) does not cover or interrupt what the
/// user is doing on the same computer. Its pages run as on screen (the tool tells WebView2 not to
/// slow down a window it thinks unseen).
pub fn offscreen() -> bool {
    cfg!(debug_assertions) && std::env::var_os("GLYX_OFFSCREEN").is_some_and(|v| !v.is_empty())
}

/// Dev builds only: `GLYX_CONFIG_DIR` gives Glyx a separate config folder, so a second copy can
/// run beside the user's (tools that capture screenshots set it, with WEBVIEW2_USER_DATA_FOLDER).
pub fn isolated_config_dir() -> Option<PathBuf> {
    if !cfg!(debug_assertions) {
        return None;
    }
    std::env::var_os("GLYX_CONFIG_DIR").filter(|v| !v.is_empty()).map(PathBuf::from)
}

impl AppState {
    pub fn init(app: &AppHandle) -> Result<Self, Box<dyn std::error::Error>> {
        let resolver = app.path();
        let locs = crate::locations::resolve().ok_or("cannot find the user's app data folder")?;
        // Before anything reads or writes there: nothing goes to the default folder that stands in
        // for a missing one.
        crate::locations::hold_missing(&locs);
        // In dev builds serve plugins and SDK straight from the repo so edits show up on reload.
        let (builtin_plugins, sdk) = if cfg!(debug_assertions) {
            let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
            (root.join("plugins"), root.join("sdk"))
        } else {
            let res = resolver.resource_dir()?;
            (res.join("plugins"), res.join("sdk"))
        };
        let paths = Paths {
            data_dir: locs.data.join("data"),
            user_plugins: locs.data.join("plugins"),
            config_dir: locs.config,
            data_root: locs.data,
            default_dir: locs.default,
            location_warnings: locs.warnings,
            missing_data: locs.missing_data,
            // Which glyx.yml is the user's is not known here either way: no sample is made, and
            // nothing of theirs is let go of for not being in the one read.
            location_unreadable: locs.unreadable.is_some() || locs.missing_config.is_some(),
            builtin_plugins,
            sdk,
        };
        let state = Self::with_paths(paths);
        // The WebView's proxy, before the first window, whose browser arguments name its port.
        // A copy on its own config folder (a tool's) takes any free port: it runs on a WebView2
        // profile of its own too (WEBVIEW2_USER_DATA_FOLDER), as two Glyx cannot share one, their
        // browser arguments being different.
        let kept = if isolated_config_dir().is_none() { resolver.app_local_data_dir().ok().map(|d| d.join("webview-proxy-port")) } else { None };
        state.egress.start(kept);
        // What a sync client changed in the data folder behind Glyx (another computer wrote it)
        // reaches the pages as a change by the host (svc/storage/outside.rs).
        let handle = app.clone();
        state.storage.on_outside(Box::new(move |plugin, decls, changed| crate::bridge::tell_host(&handle, plugin, decls, changed)));
        // Sync (svc/sync): the store tells it of each save, it tells the pages what other
        // computers changed, and its thread starts with what was kept of its membership.
        let sync = state.sync.clone();
        state.storage.on_saved(Box::new(move |plugin, keys| sync.note(plugin, keys)));
        let handle = app.clone();
        state.sync.on_change(Box::new(move |plugin, decls, changed, from| crate::bridge::tell_sync(&handle, plugin, decls, changed, from)));
        let handle = app.clone();
        state.sync.on_copy(Box::new(move |plugin, decl, key, from| crate::bridge::tell_copies(&handle, plugin, decl, key, from)));
        let handle = app.clone();
        state.sync.on_held(Box::new(move |plugin, decl, key, from| crate::bridge::tell_held(&handle, plugin, decl, key, from)));
        state.sync.on_dashboard(Arc::new(crate::sync_cmd::AppDashboard(app.clone())));
        // The strip under the title bar (sync-strip.js) hears when the sync needs the person.
        let handle = app.clone();
        state.sync.on_status(Box::new(move |status| {
            use tauri::Emitter;
            let _ = handle.emit_to("main", "glyx:sync-status", status);
        }));
        state.sync.load();
        state.sync.run();
        Ok(state)
    }

    /// The state on these folders, loaded: what `init` makes once it knows where they are, and
    /// what a test makes on folders of its own (no window, no app handle).
    pub fn with_paths(paths: Paths) -> Self {
        let storage = Arc::new(Storage::new(paths.data_root.clone()));
        storage.start();
        let claude_status_dir = paths.data_root.join("claude-status");
        let claude_kept = paths.data_root.join("state").join("claude-usage.json");
        let keys_file = paths.data_root.join("state").join("keys.json");
        let alarms_file = paths.data_root.join("state").join("alarms.json");
        let sync = crate::svc::sync::service::Service::new(storage.clone(), &paths.data_root, &paths.config_dir.join("backup"), Box::new(crate::svc::sync::service::CredVault));
        let state = Self {
            paths,
            runtime: RwLock::new(Runtime::default()),
            net: Net::new(),
            egress: Arc::default(),
            storage,
            sync,
            sources: Sources::new(),
            provided: Provided::new(),
            alarms: Alarms::new(Some(alarms_file), crate::svc::storage::now_ms()),
            system: LazyProbe::default(),
            keys: Arc::new(KeyCounter::new(keys_file)),
            ai: Arc::new(AiUsage::new(claude_status_dir, Some(claude_kept))),
            limits: Limiter::default(),
            time_scheme: Mutex::default(),
            loading: Mutex::default(),
            retired: Mutex::default(),
            pending_trash: Mutex::default(),
            trashing: Mutex::default(),
            catalogs: crate::catalog::Cache::default(),
            label: LabelHost::default(),
            import: Mutex::default(),
            drafts: Mutex::default(),
            tables: Default::default(),
        };
        state.load(true);
        state
    }

    /// Whether the keyboard is listened to: a widget on the pages (not a mini app's own instance,
    /// which runs whether or not its screen was ever opened) whose plugin counts keys and was not
    /// told to stop in Settings › Permissions.
    pub fn counts_keys(&self, rt: &Runtime) -> bool {
        let access = crate::access::shared(&self.paths.data_root);
        rt.instances.iter().any(|(id, i)| config::app_of(id).is_none() && rt.plugins.get(&i.plugin_id).is_some_and(|p| crate::perm::counts_keys(p, &access)))
    }

    /// Rescans plugins and reloads config. On a config error the previous config stays
    /// active and the error is shown in the shell. Returns the window mode to apply.
    pub fn reload(&self) -> String {
        self.load(false)
    }

    /// `reload`; `startup` when Glyx is starting: only then is a sample glyx.yml written (into a
    /// folder that never had one, `config::locate`) or an old one moved to the free grid.
    fn load(&self, startup: bool) -> String {
        // One load at a time, from start to end: part of it runs without the runtime's lock.
        let _loading = self.loading.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut warnings = Vec::new();
        let mut found = HashMap::new();
        plugins::discover(&self.paths.builtin_plugins, true, &mut found, &mut warnings);
        // A fresh install has no user plugins yet; create the folder instead of warning about it
        // (not while the data folder takes no writes).
        #[cfg(feature = "edition-advanced")]
        {
            if let Ok(_writing) = crate::locations::writing(&self.paths.user_plugins) {
                let _ = std::fs::create_dir_all(&self.paths.user_plugins);
            }
            plugins::discover(&self.paths.user_plugins, false, &mut found, &mut warnings);
        }

        // What each plugin keeps, for what reads every plugin's data (backups, bundles); and a
        // built-in plugin seen for the first time takes over the data of the ids it had before.
        self.storage.declare(found.iter().map(|(id, p)| (id.clone(), p.manifest.states().0)).collect());
        warnings.extend(crate::backup::adopt_formerly(&self.storage, &found));
        // The skins packages bring, for the backdrop and pills of a window that shows one.
        let user_skins: config::UserSkins = found
            .values()
            .flat_map(|p| p.manifest.skins())
            .filter_map(|s| Some((s.get("id")?.as_str()?.to_string(), s.get("schemes")?.as_array()?.iter().filter_map(|v| v.as_str().map(str::to_string)).collect())))
            .collect();
        // The ids the widgets had, to tell the ones a hand edit gave another (§5.4, §8.3), and
        // what stays when the file cannot be read: the config as it runs, where it is, its revision.
        let (before, config_path, rev) = {
            let now = self.runtime.read().unwrap();
            ((now.config.clone(), now.widget_ids.clone()), now.config_path.clone(), now.rev.clone())
        };
        // The next runtime is built aside and takes the place of the running one at the end, in
        // one step: reading glyx.yml (which may be in a synced or a network folder), the manifests
        // and the saved secrets (Credential Manager) never holds the lock that `layout_get`,
        // every `plugin://` request and every plugin call wait on.
        let mut rt = Runtime { plugins: found, user_skins, config: before.0.clone(), config_path, rev, ..Runtime::default() };
        warnings.extend(self.paths.location_warnings.iter().cloned());
        rt.warnings = warnings;
        match config::locate(&self.paths.config_dir, startup && !self.paths.location_unreadable) {
            Ok(Some(path)) => {
                // Pages written with columns move to the free grid once, with a backup, as Glyx
                // starts (a file with comments of the user's is only read so: they would be lost).
                if startup {
                    match crate::settings::upgrade_file(&path, &self.paths.config_dir.join("backup")) {
                        Ok(true) => rt.warnings.push("glyx.yml was moved from page columns to the free grid; the old file is in the backup folder".into()),
                        Ok(false) => {}
                        Err(e) => rt.warnings.push(e),
                    }
                }
                match config::load(&path) {
                    Ok((parsed, rev)) => {
                        rt.rev = rev;
                        match parsed {
                            Ok(mut cfg) => {
                                rt.warnings.extend(cfg.warnings.iter().cloned());
                                rt.warnings.extend(config::moment_warnings(&cfg));
                                // A 1.0.0 file's assistant, written as its companion (docs/assistant.md §6).
                                config::settle_assistant(&mut cfg, &|p| rt.plugins.get(p).is_some_and(|x| x.manifest.is_assistant()));
                                rt.config = cfg;
                                rt.error = None;
                            }
                            Err(e) => rt.error = Some(e),
                        }
                    }
                    Err(e) => rt.error = Some(e),
                }
                rt.config_path = path;
            }
            // Gone (deleted, or an editor or a sync replacing it): the dashboard as it was stays,
            // and nothing is written in its place.
            Ok(None) => {
                rt.error = Some(config::missing_message(&self.paths.config_dir));
                if rt.config_path.as_os_str().is_empty() {
                    rt.config_path = self.paths.config_dir.join("glyx.yml");
                }
            }
            Err(e) => rt.error = Some(format!("Cannot create config: {e}")),
        }
        rt.widget_ids = assign_ids(&rt.config);
        rt.warnings.extend(config::use_warnings(&rt.config, &rt.widget_ids));
        // Which of them stored anything is read once the lock is let go (below).
        let moved = renumbered(&before.0, &before.1, &rt.config, &rt.widget_ids);
        // This computer's own values of options, over the file's (docs/sync.md §6.4); those of
        // widgets gone from the file are let go of as Glyx starts.
        if startup && rt.error.is_none() && !self.paths.location_unreadable {
            crate::device_options::prune(&self.paths.data_root, &rt.widget_ids.iter().flatten().map(String::as_str).collect());
        }
        crate::device_options::overlay(&mut rt.config, &rt.widget_ids, &crate::device_options::load(&self.paths.data_root));
        let (mut instances, mut blocked, mut widget_warnings) = build_instances(&rt.config, &rt.widget_ids, &rt.plugins, &crate::svc::secret::get);
        // Services run as instances of their own, `@svc:<plugin>` (docs/extension-kinds.md §5).
        for s in rt.config.services.iter().filter(|s| !s.hidden) {
            let id = config::service_id(&s.plugin);
            match build_service(s, &rt.plugins, &crate::svc::secret::get) {
                Ok(i) => {
                    instances.insert(id, i);
                }
                Err(b) => {
                    widget_warnings.push(format!("service ({}): {}", s.plugin, b.message));
                    blocked.insert(id, b);
                }
            }
        }
        // The pet runs as one more instance, by its own id (docs/extension-kinds.md §4).
        match build_pet(&rt.config, &rt.plugins, &crate::svc::secret::get) {
            Some(Ok(i)) => {
                instances.insert(config::PET_ID.into(), i);
            }
            Some(Err(b)) => {
                widget_warnings.push(format!("pet ({}): {}", rt.config.pet.as_ref().map(|c| c.plugin.as_str()).unwrap_or(""), b.message));
                blocked.insert(config::PET_ID.into(), b);
            }
            None => {}
        }
        // The assistant too, by its own id (docs/assistant.md §3).
        match build_assistant(&rt.config, &rt.plugins, &crate::svc::secret::get) {
            Some(Ok(i)) => {
                instances.insert(config::ASSISTANT_ID.into(), i);
            }
            Some(Err(b)) => {
                widget_warnings.push(format!("assistant ({}): {}", rt.config.assistant.as_ref().map(|c| c.plugin.as_str()).unwrap_or(""), b.message));
                blocked.insert(config::ASSISTANT_ID.into(), b);
            }
            None => {}
        }
        // Each mini app with a card runs once more as its own instance, `@app:<plugin>`, which its
        // screen calls as when no card of it is on the pages (docs/extension-kinds.md §3.6), with
        // the options it saved (`apps:`). One that needs setup warns nothing: nothing on the pages
        // is wrong; one whose saved options are wrong does, as glyx.yml is.
        let (apps, apps_blocked) = build_apps(&rt.config.apps, &rt.plugins, &crate::svc::secret::get);
        for (id, b) in apps_blocked.iter().filter(|(_, b)| b.status == "invalid") {
            widget_warnings.push(format!("apps.{} in glyx.yml: {}", config::app_of(id).unwrap_or(id), b.message));
        }
        instances.extend(apps);
        blocked.extend(apps_blocked);
        rt.instances = instances;
        rt.blocked = blocked;
        // An app's own instance runs whether or not its screen was ever opened: it counts no keys.
        self.keys.set_enabled(self.counts_keys(&rt));
        // The system probe takes a second to build: only for a dashboard that reads the system.
        if rt.instances.values().any(|i| rt.plugins.get(&i.plugin_id).is_some_and(|p| p.manifest.permissions.system)) {
            self.system.warm();
        }
        rt.warnings.extend(widget_warnings);
        rt.label_preview = None;
        rt.label_routes = label_routes(&rt.config, &rt.config.label, &rt.widget_ids).0;
        rt.label_missing = label_missing(&rt.config, &rt.widget_ids, &rt.plugins, &rt.label_routes);
        let said: Vec<String> = rt.label_missing.iter().map(|m| m.warning.clone()).collect();
        rt.warnings.extend(said);
        let headless = headless_warning(&rt);
        rt.warnings.extend(headless);
        let mode = rt.config.window.mode.clone();
        // A removed widget's id that comes back (Undo, or a new widget given the id it left free)
        // first sends what the old one stored to the trash: the new page starts from nothing, and
        // Undo finds it there (`widget_restore`).
        let back: HashSet<String> = self.pending_trash.lock().unwrap().iter().filter(|t| rt.instances.contains_key(&t.id)).map(|t| t.id.clone()).collect();
        if !back.is_empty() {
            self.trash_pending(|t| back.contains(&t.id));
        }
        {
            let mut running = self.runtime.write().unwrap();
            // The widgets this reload takes out: their pages may still send a last write.
            let mut retired = self.retired.lock().unwrap();
            retired.retain(|id, (_, at)| at.elapsed() < RETIRED_GRACE && !rt.instances.contains_key(id));
            let at = Instant::now();
            for (id, inst) in running.instances.iter().filter(|(id, _)| !rt.instances.contains_key(*id)) {
                retired.insert(id.clone(), (inst.clone(), at));
            }
            drop(retired);
            // The Widget lab's cards are not in glyx.yml: they stay until the app closes.
            let lab = std::mem::take(&mut running.lab);
            *running = Runtime { lab, ..rt };
            // The widgets run their saved options again: no preview's draft overlay outlives a
            // reload (a drawer saved, or the file changed under it).
            for id in self.drafts.lock().unwrap().drain() {
                self.storage.lab_clear(&crate::bridge::draft_overlay(&id));
            }
        }
        // Whether a widget that got another id stored anything reads its plugin's data from disk:
        // not while holding the lock every window's calls wait on.
        let moved: Vec<Renumbered> = moved.into_iter().filter(|m| self.storage.has_widget_data(&m.plugin, &m.from)).collect();
        if let Some(w) = renumber_warning(&moved) {
            self.runtime.write().unwrap().warnings.push(w);
        }
        mode
    }

    pub fn plugin_dir(&self, id: &str) -> Option<PathBuf> {
        self.runtime.read().unwrap().plugins.get(id).map(|p| p.dir.clone())
    }

    /// The scheme of the `time` preset now.
    pub fn time_scheme(&self) -> config::TimeScheme {
        *self.time_scheme.lock().unwrap()
    }

    /// Keeps the scheme the shell worked out for the `time` preset; true when it changed.
    pub fn set_time_scheme(&self, scheme: &str) -> bool {
        let next = config::TimeScheme::parse(scheme);
        std::mem::replace(&mut *self.time_scheme.lock().unwrap(), next) != next
    }

    /// Looks up the plugin bound to an instance. The id comes from the shell, which
    /// maps it from the calling iframe; plugins never choose it.
    /// A widget removed from glyx.yml a moment ago resolves as it ran for `RETIRED_GRACE`.
    pub fn resolve(&self, instance_id: &str) -> Option<(Plugin, Instance)> {
        let rt = self.runtime.read().unwrap();
        let inst = match rt.instances.get(instance_id).or_else(|| rt.lab.get(instance_id)) {
            Some(i) => i.clone(),
            None => self.retired.lock().unwrap().get(instance_id).filter(|(_, at)| at.elapsed() < RETIRED_GRACE)?.0.clone(),
        };
        let plugin = rt.plugins.get(&inst.plugin_id)?.clone();
        Some((plugin, inst))
    }

    /// Keeps what `items` (widgets just removed) stored for the trash, to go there once their
    /// pages had `RETIRED_GRACE` to send their last writes (`trash_due`).
    pub fn trash_later(&self, items: Vec<TrashLater>) {
        self.pending_trash.lock().unwrap().extend(items);
    }

    /// Sends to the trash what removed widgets stored: those removed `RETIRED_GRACE` ago, or all
    /// (`all`: Glyx exits or updates).
    pub fn trash_due(&self, all: bool) {
        self.trash_pending(|t| all || t.at.elapsed() >= RETIRED_GRACE);
    }

    /// `trash_due` for widget `id` of `plugin` now, whatever its time: Undo looks for it there.
    pub fn trash_now(&self, plugin: &str, id: &str) {
        self.trash_pending(|t| t.plugin == plugin && t.id == id);
    }

    fn trash_pending(&self, which: impl Fn(&TrashLater) -> bool) {
        // One batch at a time, from taking its widgets off the list to the last of them in the
        // trash. The list was let go of in between: Undo, asking for a widget the trash thread
        // had just taken off it, found it neither waiting nor yet in the trash, put the widget
        // back with nothing, and the thread then moved the live widget's data to the trash.
        let _batch = self.trashing.lock().unwrap_or_else(|e| e.into_inner());
        let due: Vec<TrashLater> = {
            let mut pending = self.pending_trash.lock().unwrap();
            let (due, wait) = std::mem::take(&mut *pending).into_iter().partition(|t| which(t));
            *pending = wait;
            due
        };
        for t in due {
            if let Err(e) = self.storage.trash_widget(&t.plugin, &t.id, &t.widget, t.page) {
                log::warn!("cannot keep what widget {} stored: {}", t.id, e.message);
            }
        }
    }
}

/// How long a widget removed from glyx.yml still answers its page's calls, and keeps what it
/// stored out of the trash: a page sends its last writes as its frame goes (frame-session.js, 150 ms
/// after the shell hears of the reload), so a few seconds leave room for a slow disk or IPC.
pub const RETIRED_GRACE: Duration = Duration::from_secs(3);

/// A widget removed from glyx.yml whose stored keys go to the trash later (`AppState::trash_later`).
pub struct TrashLater {
    pub plugin: String,
    pub id: String,
    /// Its object as in glyx.yml (with the labels the save took out with it) and its page.
    pub widget: Value,
    pub page: u64,
    pub at: Instant,
}

/// Instance ids: a widget's `id`, else `<plugin short name>-<n>` in order of appearance
/// (`glyx.rss` -> `rss-1`, `rss-2`), skipping ids that are taken. Unlike a position, the id
/// stays the same when other widgets are added or moved (docs/settings.md §3.3).
pub fn assign_ids(cfg: &Config) -> Vec<Vec<String>> {
    let pages: Vec<Vec<(&str, Option<&str>)>> = cfg
        .pages
        .iter()
        .map(|p| p.widgets.iter().map(|w| if let Some(u) = w.uses.as_deref() { ("", Some(u)) } else { (w.plugin.as_str(), w.id.as_deref()) }).collect())
        .collect();
    number_widgets(&pages)
}

/// `assign_ids` over each page's widgets as (plugin, id in the file), for callers that have
/// the file as JSON rather than a `Config` (settings/patch.rs keeps ids across a save). A widget
/// placed again (`use`, docs/profiles.md §6.3) comes as ("", the id it uses): it has that id, but
/// does not take it from a widget of its own that has none written.
pub fn number_widgets(pages: &[Vec<(&str, Option<&str>)>]) -> Vec<Vec<String>> {
    let mut taken: HashSet<String> = pages.iter().flatten().filter(|(plugin, _)| !plugin.is_empty()).filter_map(|(_, id)| id.map(str::to_string)).collect();
    let mut next: HashMap<&str, usize> = HashMap::new();
    let mut out = Vec::new();
    for page in pages {
        let mut ids = Vec::new();
        for &(plugin, id) in page {
            let id = match id {
                Some(id) => id.to_string(),
                None => {
                    let short = plugin.rsplit('.').next().filter(|s| !s.is_empty()).unwrap_or(plugin);
                    let n = next.entry(short).or_insert(0);
                    loop {
                        *n += 1;
                        let id = format!("{short}-{n}");
                        if taken.insert(id.clone()) {
                            break id;
                        }
                    }
                }
            };
            ids.push(id);
        }
        out.push(ids);
    }
    out
}

/// A widget without an `id` in glyx.yml whose numbered id changed (`rss-1` → `rss-2`): a widget
/// before it of the same plugin was added, removed or moved in the file by hand. What it stored
/// stays under its old id.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Renumbered {
    pub plugin: String,
    pub title: String,
    pub from: String,
    pub to: String,
}

/// The widgets without an `id` that are the same in `old` and `new` (plugin, title and options),
/// each once, whose numbered id is another now. Saves from Settings and imports write the ids
/// of such widgets into the file first (settings/patch.rs `keep_auto_ids`), so only an edit by hand
/// leaves any. Nothing is moved: Diagnostics names them (`renumber_warning`).
pub fn renumbered(old: &Config, old_ids: &[Vec<String>], new: &Config, new_ids: &[Vec<String>]) -> Vec<Renumbered> {
    // What tells one widget from another without its id: plugin, title, options.
    type Looks = (String, Option<String>, String);
    let looks = |w: &WidgetCfg| -> Looks { (w.plugin.clone(), w.title.clone(), w.config.to_string()) };
    let unnamed = |cfg: &'_ Config, ids: &'_ [Vec<String>]| -> Vec<(Looks, String)> {
        let pages = cfg.pages.iter().zip(ids).flat_map(|(p, ids)| p.widgets.iter().zip(ids));
        pages.filter(|(w, _)| w.id.is_none() && w.uses.is_none()).map(|(w, id)| (looks(w), id.clone())).collect()
    };
    let (was, now) = (unnamed(old, old_ids), unnamed(new, new_ids));
    let once = |list: &[(Looks, String)], k: &Looks| list.iter().filter(|(l, _)| l == k).count() == 1;
    let mut out = Vec::new();
    for (k, id) in &now {
        // Two alike cannot be told apart: which one moved is anyone's guess.
        if !once(&now, k) || !once(&was, k) {
            continue;
        }
        let Some((_, from)) = was.iter().find(|(l, _)| l == k) else { continue };
        if from != id {
            out.push(Renumbered { plugin: k.0.clone(), title: k.1.clone().unwrap_or_default(), from: from.clone(), to: id.clone() });
        }
    }
    out
}

/// What Diagnostics says of widgets a hand edit gave other ids, while their data is under the old.
pub fn renumber_warning(moved: &[Renumbered]) -> Option<String> {
    if moved.is_empty() {
        return None;
    }
    let names: Vec<String> = moved
        .iter()
        .map(|m| {
            let name = if m.title.is_empty() { m.plugin.rsplit('.').next().unwrap_or(&m.plugin).to_string() } else { format!("\"{}\"", m.title) };
            format!("{name} ({} → {})", m.from, m.to)
        })
        .collect();
    Some(format!(
        "glyx.yml was edited by hand and these widgets got other ids: {}. What they stored stays with the old id; to keep it, give each widget its old id (id: …) in glyx.yml.",
        names.join(", ")
    ))
}

/// Every widget with its instance id, in page / position order.
pub fn widgets_with_ids<'a>(cfg: &'a Config, ids: &'a [Vec<String>]) -> impl Iterator<Item = (&'a WidgetCfg, &'a String)> {
    cfg.pages.iter().zip(ids).flat_map(|(page, ids)| page.widgets.iter().zip(ids))
}

/// The widget a label source names: the one with that id, else the first of that plugin.
fn find_widget(cfg: &Config, ids: &[Vec<String>], name: &str) -> Option<String> {
    let all = || widgets_with_ids(cfg, ids);
    all().find(|(_, id)| *id == name).or_else(|| all().find(|(w, _)| w.plugin == name)).map(|(_, id)| id.clone())
        // A service, by its id or, with no widget of that name, its plugin (docs/extension-kinds.md §5).
        .or_else(|| cfg.services.iter().find(|s| !s.hidden && (config::service_id(&s.plugin) == name || s.plugin == name)).map(|s| config::service_id(&s.plugin)))
}

/// A widget in the tray or a pill that is on another page than the one shown runs in a frame of
/// its own, so its label stays right (src/main.js, docs/widget-data.md §5.1.4); the shell runs at
/// most this many of them.
pub const HEADLESS_MAX: usize = 8;

/// Diagnostics says when more widgets are in the tray and the pills than can run off their page.
/// Only page widgets count: a routed service (`@svc:`) runs in a hidden frame outside the cap
/// (src/main.js syncHeadless), as headlessWanted (src/headless.js) skips what has no card.
fn headless_warning(rt: &Runtime) -> Option<String> {
    let on_pages: std::collections::HashSet<&String> = widgets_with_ids(&rt.config, &rt.widget_ids).map(|(_, id)| id).collect();
    let n = crate::bridge::routed_ids(&rt.label_routes).iter().filter(|id| rt.instances.contains_key(*id) && on_pages.contains(id)).count();
    (n > HEADLESS_MAX).then(|| {
        format!("label: {n} widgets are in the tray or pills; while their page is not shown, only the first {HEADLESS_MAX} keep their labels up to date")
    })
}

/// A tray or pill source of glyx.yml that names no widget: where it is (`slot`: None for the
/// tray, else the pill's index), and the source the shell offers in its place, if it can tell.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LabelMissing {
    pub slot: Option<usize>,
    pub source: String,
    /// The source to show instead, and the name of its widget.
    pub suggest: Option<String>,
    pub suggest_name: Option<String>,
    /// As Diagnostics lists it.
    pub warning: String,
}

/// The words of an id or a plugin that tell widgets apart: "ai-usage-1-chatgpt" is ai, usage
/// and chatgpt; numbers and "glyx" say nothing.
fn id_words(s: &str) -> HashSet<String> {
    s.split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| !w.is_empty() && *w != "glyx" && !w.chars().all(|c| c.is_ascii_digit()))
        .map(str::to_ascii_lowercase)
        .collect()
}

/// The tray and pills that name no widget, each with the widget it most likely meant: of the
/// widgets that can show a label and show none yet, the one whose id, plugin or former plugin
/// shares the most words with it ("ai-usage-1-chatgpt": ChatGPT usage, once Glyx's AI usage),
/// when it is ahead of every other. It is named by its plugin when it is the only one of it.
fn label_missing(cfg: &Config, ids: &[Vec<String>], plugins: &HashMap<String, Plugin>, routes: &[Route]) -> Vec<LabelMissing> {
    let label = &cfg.label;
    let entries = label.tray.as_deref().map(|s| (None, s)).into_iter().chain(label.pills.iter().enumerate().map(|(i, p)| (Some(i), p.source())).filter(|(_, s)| *s != config::SMART_PILL));
    let shown: HashSet<&str> = routes.iter().map(|r| r.instance.as_str()).collect();
    let mut out = Vec::new();
    for (slot, source) in entries {
        let (name, channel) = config::split_source(source);
        if find_widget(cfg, ids, name).is_some() {
            continue;
        }
        let want = id_words(name);
        let mut scored: Vec<(usize, &WidgetCfg, &String)> = widgets_with_ids(cfg, ids)
            .filter_map(|(w, id)| {
                let p = plugins.get(&w.plugin).filter(|p| p.manifest.permissions.label)?;
                if shown.contains(id.as_str()) {
                    return None;
                }
                let mut have = id_words(id);
                have.extend(id_words(&w.plugin));
                for old in p.manifest.formerly_ids() {
                    have.extend(id_words(&old));
                }
                Some((want.intersection(&have).count(), w, id))
            })
            .filter(|(n, _, _)| *n > 0)
            .collect();
        scored.sort_by_key(|a| std::cmp::Reverse(a.0));
        let best = match scored.as_slice() {
            [one] => Some(one),
            [a, b, ..] if a.0 > b.0 => Some(a),
            _ => None,
        };
        let suggest = best.map(|(_, w, id)| {
            let alone = widgets_with_ids(cfg, ids).filter(|(x, _)| x.plugin == w.plugin).count() == 1;
            let base = if alone { w.plugin.as_str() } else { id.as_str() };
            let source = if channel.is_empty() { base.to_string() } else { format!("{base}#{channel}") };
            let name = w.title.clone().or_else(|| plugins.get(&w.plugin).map(|p| p.manifest.name.to_string())).unwrap_or_else(|| w.plugin.clone());
            (source, name)
        });
        out.push(LabelMissing {
            slot,
            source: source.to_string(),
            suggest_name: suggest.as_ref().map(|s| s.1.clone()),
            suggest: suggest.map(|s| s.0),
            warning: format!("label: no widget has id or plugin \"{name}\""),
        });
    }
    out
}

/// Routes for the tray and every pill (the smart pill has one per source), plus the sources that match no widget.
fn label_routes(cfg: &Config, label: &LabelCfg, ids: &[Vec<String>]) -> (Vec<Route>, Vec<String>) {
    let mut routes = Vec::new();
    let mut missing = Vec::new();
    let pills = label.pills.iter().flat_map(|p| p.sources().iter().map(|s| (s.as_str(), Some(p.source().to_string()))));
    let targets = label.tray.as_deref().map(|s| (s, None)).into_iter().chain(pills);
    for (source, pill) in targets {
        let (name, channel) = config::split_source(source);
        match find_widget(cfg, ids, name) {
            Some(instance) => routes.push(Route { instance, channel: channel.to_string(), pill }),
            None => missing.push(name.to_string()),
        }
    }
    (routes, missing)
}

/// A widget's options as written, with its secrets and `${env:NAME}` values filled in, plus the
/// errors that brings (svc::secret::fill). Secrets are only saved for widgets with an `id` in
/// the file, so a new widget that happens to get a deleted widget's id never inherits its token.
pub fn widget_options(plugin: &Plugin, w: &WidgetCfg, secrets: &dyn Fn(&str, &str, &str) -> Option<String>) -> (Value, Vec<String>) {
    crate::svc::secret::fill(&plugin.manifest.config, &w.config, |field| w.id.as_deref().and_then(|id| secrets(&w.plugin, id, field)))
}

/// The pet of `cfg.pet` (docs/extension-kinds.md §4) as an instance its page calls
/// as, or why it does not run; None when there is none or it is turned off. Its options are
/// checked as a widget's, its secrets are under `PET_ID`.
pub fn build_pet(cfg: &Config, plugins: &HashMap<String, Plugin>, secrets: &dyn Fn(&str, &str, &str) -> Option<String>) -> Option<Result<Instance, Blocked>> {
    let c = cfg.pet.as_ref().filter(|c| !c.hidden)?;
    Some(package_instance(&c.plugin, &c.config, config::PET_ID, plugins, secrets, |m| m.pet().is_some(), "a pet (an assistant is chosen in Settings › Assistant)"))
}

/// The assistant's saved secret `field`: under `@assistant`, else where 1.0.0 kept it, under
/// `@companion` (docs/assistant.md §6).
pub fn assistant_secret(secrets: &dyn Fn(&str, &str, &str) -> Option<String>, plugin: &str, field: &str) -> Option<String> {
    secrets(plugin, config::ASSISTANT_ID, field).or_else(|| secrets(plugin, config::LEGACY_COMPANION_ID, field))
}

/// The assistant of `cfg.assistant` (docs/assistant.md §3) as an instance its page calls as, or
/// why it does not run; None when there is none or it is turned off. As the pet's, with its
/// secrets under `ASSISTANT_ID` (or where 1.0.0 kept them).
pub fn build_assistant(cfg: &Config, plugins: &HashMap<String, Plugin>, secrets: &dyn Fn(&str, &str, &str) -> Option<String>) -> Option<Result<Instance, Blocked>> {
    let c = cfg.assistant.as_ref().filter(|c| !c.hidden)?;
    let found = |p: &str, id: &str, field: &str| if id == config::ASSISTANT_ID { assistant_secret(secrets, p, field) } else { secrets(p, id, field) };
    Some(package_instance(&c.plugin, &c.config, config::ASSISTANT_ID, plugins, &found, |m| m.is_assistant(), "an assistant"))
}

/// The service of `s` (docs/extension-kinds.md §5) as an instance, `@svc:<plugin>`, or why not.
pub fn build_service(s: &config::ServiceCfg, plugins: &HashMap<String, Plugin>, secrets: &dyn Fn(&str, &str, &str) -> Option<String>) -> Result<Instance, Blocked> {
    package_instance(&s.plugin, &s.config, &config::service_id(&s.plugin), plugins, secrets, |m| m.service().is_some(), "a service")
}

/// The own instance of every installed mini app that has a card (`Manifest::app_card`), by its id
/// `@app:<plugin>`: the app's widget with the options its screen saved (glyx.yml `apps:`, `saved`)
/// over the manifest's defaults, which its screen calls as when no card of it is on the pages
/// (docs/extension-kinds.md §3.6); or why it does not run (an option it needs has no default, a
/// saved one the schema refuses). Its secrets are looked up under that id, so none is found.
pub fn build_apps(
    saved: &std::collections::BTreeMap<String, config::AppCfg>,
    plugins: &HashMap<String, Plugin>,
    secrets: &dyn Fn(&str, &str, &str) -> Option<String>,
) -> (HashMap<String, Instance>, HashMap<String, Blocked>) {
    let (mut ok, mut blocked) = (HashMap::new(), HashMap::new());
    for pid in plugins.iter().filter(|(_, p)| p.manifest.app_card("").is_some()).map(|(id, _)| id) {
        let id = config::app_id(pid);
        let options = saved.get(pid).map(|a| a.config.clone()).unwrap_or(Value::Null);
        match package_instance(pid, &options, &id, plugins, secrets, |m| m.app_card("").is_some(), "a mini app with a widget") {
            Ok(i) => {
                ok.insert(id, i);
            }
            Err(b) => {
                blocked.insert(id, b);
            }
        }
    }
    (ok, blocked)
}

/// A package's instance that is not a widget on a page (a pet, a service): its options
/// checked and filled as a widget's, its secrets under `id`; or why it does not run. `is_it`
/// says the package brings that kind (`what`, in words).
fn package_instance(
    plugin_id: &str,
    options: &Value,
    id: &str,
    plugins: &HashMap<String, Plugin>,
    secrets: &dyn Fn(&str, &str, &str) -> Option<String>,
    is_it: impl Fn(&plugins::Manifest) -> bool,
    what: &str,
) -> Result<Instance, Blocked> {
    let blocked = |title: String, status: &'static str, message: String| Err(Blocked { title, status, message });
    let Some(plugin) = plugins.get(plugin_id) else {
        return blocked(plugin_id.to_string(), "invalid", format!("\"{plugin_id}\" is not installed"));
    };
    let m = &plugin.manifest;
    if !is_it(m) {
        return blocked(m.name.to_string(), "invalid", format!("{} is not {what}", m.name));
    }
    let w: WidgetCfg = match serde_json::from_value(serde_json::json!({ "plugin": plugin_id, "id": id, "config": if options.is_null() { serde_json::json!({}) } else { options.clone() } })) {
        Ok(w) => w,
        Err(e) => return blocked(m.name.to_string(), "invalid", format!("config: {e}")),
    };
    let (user, secret_errors) = widget_options(plugin, &w, secrets);
    let mut report = crate::schema::check(&m.config, &user);
    report.errors.extend(secret_errors);
    if !report.errors.is_empty() {
        return blocked(m.name.to_string(), "invalid", report.errors.join("\n"));
    }
    if !report.missing.is_empty() {
        return blocked(m.name.to_string(), "setup", format!("Needs setup, fill in: {}", report.missing.join(", ")));
    }
    let refresh = m.refresh.as_ref().and_then(|r| config::parse_duration(&r.default)).filter(|d| !d.is_zero());
    Ok(Instance {
        plugin_id: plugin_id.to_string(),
        title: m.name.to_string(),
        config: plugin.resolve_config(&user),
        refresh,
        own_refresh: false,
        height: 0,
        fixed: true,
        rows: None,
        x: None,
        y: None,
        cols: None,
        pinned: false,
        width: None,
        variant: None,
    })
}

/// A widget narrower than this would not fit its own title bar.
const MIN_WIDTH: u32 = 120;
/// Grid limits (docs/grid.md, src/grid.js): a widget is 2 to 60 rows tall and 3 (a mini,
/// docs/widget-sizes.md) to 24 cells wide, on a page of 36 or 48 too; the plugin's own `size.min`
/// narrows it.
const MIN_ROWS: u32 = 2;
const MAX_ROWS: u32 = 60;
const MIN_COLS: u32 = 3;
/// The furthest row a place written in glyx.yml is taken at. The dashboard closes gaps a row at
/// a time, and a `y` of billions (typed by hand, synced or in a layout imported) froze the window
/// at every layout of that page; a page never has this many rows.
const MAX_Y: u32 = 10_000;

/// The place of a widget placed again (`use`, docs/profiles.md §6.3) as `build_instances` reads a
/// widget's: values out of range are left out (the dashboard places it), x kept on the page,
/// `grid` cells across.
pub fn own_place(w: &WidgetCfg, grid: u32) -> serde_json::Value {
    let rows = w.rows.filter(|r| (MIN_ROWS..=MAX_ROWS).contains(r));
    let cols = w.cols.filter(|c| (MIN_COLS..=24).contains(c));
    let x = w.x.map(|x| x.min(grid - cols.unwrap_or(MIN_COLS)));
    serde_json::json!({ "x": x, "y": w.y.map(|y| y.min(MAX_Y)), "cols": cols, "rows": rows, "fixed": rows.is_some(), "pinned": w.fixed, "width": null, "stack": null })
}

/// Runnable instances, blocked widgets and warnings. A widget with a bad config is blocked on
/// its own; the rest of the dashboard keeps running (docs/settings.md §5).
/// `secrets(plugin, widget id, field)` reads a saved secret (`svc::secret::get`).
fn build_instances(
    cfg: &Config,
    ids: &[Vec<String>],
    plugins: &HashMap<String, Plugin>,
    secrets: &dyn Fn(&str, &str, &str) -> Option<String>,
) -> (HashMap<String, Instance>, HashMap<String, Blocked>, Vec<String>) {
    let mut instances = HashMap::new();
    let mut blocked = HashMap::new();
    let mut warnings = Vec::new();
    let placed = cfg.pages.iter().zip(ids).flat_map(|(page, ids)| page.widgets.iter().zip(ids).map(|(w, id)| (w, id, page.grid)));
    for (w, id, grid) in placed {
        // A widget turned off runs nothing: no iframe, no refresh, no permissions in use. One
        // placed again runs as the widget it shows (docs/profiles.md §6.3).
        if w.hidden || w.uses.is_some() {
            continue;
        }
        let Some(plugin) = plugins.get(&w.plugin) else {
            let title = w.title.clone().unwrap_or_else(|| w.plugin.clone());
            let message = format!("\"{}\" is not installed", w.plugin);
            blocked.insert(id.clone(), Blocked { title, status: "invalid", message });
            continue;
        };
        let m = &plugin.manifest;
        // A pet or a plugin is not placed on a page (docs/extension-kinds.md §2).
        if !m.has_widget() {
            let title = w.title.clone().unwrap_or_else(|| m.name.to_string());
            let message = format!("{} has no widget to put on a page; it is a {}", m.name, m.kinds.join(" and "));
            blocked.insert(id.clone(), Blocked { title, status: "invalid", message });
            continue;
        }
        let title = w.title.clone().unwrap_or_else(|| m.name.to_string());
        let (user, secret_errors) = widget_options(plugin, w, secrets);
        let mut report = crate::schema::check(&m.config, &user);
        report.errors.extend(secret_errors);
        let min = m.refresh.as_ref().and_then(|r| r.min.as_deref()).and_then(config::parse_duration);
        let refresh = match w.refresh.as_deref() {
            Some(r) => match config::parse_duration(r) {
                Some(d) => {
                    if min.is_some_and(|min| !d.is_zero() && d < min) {
                        let min = m.refresh.as_ref().and_then(|r| r.min.as_deref()).unwrap_or_default();
                        report.warnings.push(format!("refresh {r} is below this plugin's minimum, {min} is used"));
                    }
                    Some(d)
                }
                None => {
                    report.errors.push(format!("refresh: invalid duration \"{r}\" (use e.g. 30s, 5m, 1h)"));
                    None
                }
            },
            None => m.refresh.as_ref().and_then(|r| config::parse_duration(&r.default)),
        }
        .filter(|d| !d.is_zero())
        .map(|d| min.map_or(d, |m| d.max(m)));
        let variant = m.variant_of(w.variant.as_deref(), &w.config).unwrap_or_else(|e| {
            report.errors.push(e);
            None
        });
        let fixed = w.fixed_height().unwrap_or_else(|e| {
            report.errors.push(e);
            None
        });
        report.errors.extend(w.style.check());
        if let Some(r) = w.rows.filter(|r| !(MIN_ROWS..=MAX_ROWS).contains(r)) {
            report.errors.push(format!("rows: must be from {MIN_ROWS} to {MAX_ROWS} (got {r})"));
        }
        let rows = w.rows.filter(|r| (MIN_ROWS..=MAX_ROWS).contains(r));
        let cols = match w.cols {
            None => None,
            Some(n @ MIN_COLS..=24) => Some(n),
            Some(n) => {
                report.errors.push(format!("cols: must be from {MIN_COLS} to 24 (got {n})"));
                None
            }
        };
        // A widget past the right edge is moved left onto the page.
        let x = w.x.map(|x| {
            let room = grid - cols.unwrap_or(MIN_COLS);
            if x > room {
                report.warnings.push(format!("x {x} puts it past the page's right edge, {room} is used"));
            }
            x.min(room)
        });
        let width = match w.width {
            None => None,
            Some(_) if cols.is_some() => None,
            Some(px @ MIN_WIDTH..=4000) => Some(px),
            Some(px) => {
                report.errors.push(format!("width: must be from {MIN_WIDTH} to 4000 px (got {px})"));
                None
            }
        };
        warnings.extend(report.warnings.iter().map(|x| format!("{id} ({}): {x}", w.plugin)));
        if !report.errors.is_empty() {
            blocked.insert(id.clone(), Blocked { title, status: "invalid", message: report.errors.join("
") });
            continue;
        }
        if !report.missing.is_empty() {
            let message = format!("Needs setup, fill in: {}", report.missing.join(", "));
            blocked.insert(id.clone(), Blocked { title, status: "setup", message });
            continue;
        }
        let height = fixed.or(m.size.default_height).unwrap_or(200).max(m.size.min_height.unwrap_or(40));
        let config = plugin.resolve_config(&user);
        let fixed = fixed.is_some() || rows.is_some();
        instances.insert(id.clone(), Instance { plugin_id: w.plugin.clone(), title, config, refresh, own_refresh: w.refresh.is_some(), height, fixed, rows, x, y: w.y.map(|y| y.min(MAX_Y)), cols, pinned: w.fixed, width, variant });
    }
    (instances, blocked, warnings)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Parsed as Glyx reads a file: pages written with columns come out on the free grid.
    fn cfg(yaml: &str) -> Config {
        config::parse(yaml).unwrap()
    }

    #[test]
    fn the_assistant_runs_as_its_own_instance() {
        let (plugins, _) = builtin();
        let none = |_: &str, _: &str, _: &str| None;
        let c = cfg("assistant:
  plugin: glyx.assistant
  config: { provider: openai }
  share: [todo-1]
pages: []
");
        let i = build_assistant(&c, &plugins, &none).unwrap().unwrap();
        assert_eq!((i.plugin_id.as_str(), i.config["provider"].as_str()), ("glyx.assistant", Some("openai")));
        assert_eq!(c.assistant.as_ref().unwrap().share, ["todo-1"]);
        // Not installed, not an assistant, or a bad option: it does not run, and says why.
        let missing = cfg("assistant: { plugin: acme.cat }
pages: []
");
        assert!(build_assistant(&missing, &plugins, &none).unwrap().unwrap_err().message.contains("not installed"));
        let widget = cfg("assistant: { plugin: glyx.clock }
pages: []
");
        assert!(build_assistant(&widget, &plugins, &none).unwrap().unwrap_err().message.contains("not an assistant"));
        let bad = cfg("assistant: { plugin: glyx.assistant, config: { provider: robot } }
pages: []
");
        assert!(build_assistant(&bad, &plugins, &none).unwrap().is_err());
        // Turned off, or none: nothing runs.
        assert!(build_assistant(&cfg("assistant: { plugin: glyx.assistant, hidden: true }
pages: []
"), &plugins, &none).is_none());
        assert!(build_assistant(&cfg("pages: []
"), &plugins, &none).is_none());
        // Written back as it was: no defaults added, no `where`.
        let back = serde_json::to_value(&c.assistant).unwrap();
        assert_eq!(back, serde_json::json!({ "plugin": "glyx.assistant", "config": { "provider": "openai" }, "share": ["todo-1"] }));
        // As the pet it does not run: it is chosen in Settings › Assistant.
        let as_pet = cfg("pet: { plugin: glyx.assistant }
pages: []
");
        assert!(build_pet(&as_pet, &plugins, &none).unwrap().unwrap_err().message.contains("Settings › Assistant"));
    }

    #[test]
    fn a_1_0_file_s_assistant_written_as_its_companion_runs_as_the_assistant_with_its_keys() {
        let (plugins, _) = builtin();
        let is = |p: &str| plugins.get(p).is_some_and(|x| x.manifest.is_assistant());
        let mut c = cfg("companion:
  plugin: glyx.assistant
  config: { provider: anthropic, breakEvery: 30 }
  share: [todo-1]
pages: []
");
        assert!(config::settle_assistant(&mut c, &is));
        assert!(c.pet.is_none());
        assert_eq!(c.assistant.as_ref().map(|a| (a.plugin.as_str(), a.share.clone())), Some(("glyx.assistant", vec!["todo-1".to_string()])));
        // Its key, saved by 1.0.0 under the companion's id, still reaches it.
        let old = |p: &str, id: &str, f: &str| (p == "glyx.assistant" && id == config::LEGACY_COMPANION_ID && f == "anthropicKey").then(|| "sk-old".to_string());
        assert_eq!(assistant_secret(&old, "glyx.assistant", "anthropicKey").as_deref(), Some("sk-old"));
        let i = build_assistant(&c, &plugins, &old).unwrap().unwrap();
        assert!(i.config.to_string().contains("sk-old"), "the key is filled in: {}", i.config);
        // A file that has both, or a pet as its pet, stays as it is.
        let mut both = cfg("pet: { plugin: glyx.assistant }
assistant: { plugin: glyx.assistant }
pages: []
");
        assert!(!config::settle_assistant(&mut both, &is));
        let mut value = serde_json::json!({ "pet": { "plugin": "glyx.assistant", "where": "dashboard", "share": ["a"] }, "pages": [] });
        assert!(config::settle_assistant_value(&mut value, &is));
        assert_eq!(value, serde_json::json!({ "assistant": { "plugin": "glyx.assistant", "share": ["a"] }, "pages": [] }));
        let mut pet = serde_json::json!({ "pet": { "plugin": "cleon.beagle" }, "pages": [] });
        assert!(!config::settle_assistant_value(&mut pet, &is));
    }

    #[test]
    fn an_earlier_file_s_companion_is_its_pet_and_the_native_pup_is_left_out() {
        let c = cfg("companion: { plugin: cleon.beagle, where: dashboard, config: { sound: true } }\npages: []\n");
        assert_eq!(c.pet.as_ref().map(|p| (p.plugin.as_str(), p.config.clone())), Some(("cleon.beagle", serde_json::json!({ "sound": true }))));
        // The native pup's `pet: { assets }` (gone) is not a pet, and never fails the file.
        assert!(cfg("pet: { assets: beagle }\npages: []\n").pet.is_none());
        let both = cfg("pet: { assets: beagle }\ncompanion: { plugin: cleon.beagle }\npages: []\n");
        assert_eq!(both.pet.map(|p| p.plugin), Some("cleon.beagle".into()));
        // A file already written as now: as it is.
        let mut now = serde_json::json!({ "pet": { "plugin": "cleon.beagle" }, "pages": [] });
        assert!(!config::legacy_pet(&mut now));
    }

    #[test]
    fn a_pet_lives_on_the_desktop_unless_kept_in_the_frame() {
        assert!(!cfg("pet: { plugin: cleon.beagle }\npages: []\n").pet.unwrap().frame_only);
        let kept = cfg("pet: { plugin: cleon.beagle, frameOnly: true }\npages: []\n").pet.unwrap();
        assert!(kept.frame_only);
        // Written back only when set.
        assert_eq!(serde_json::to_value(&kept).unwrap()["frameOnly"], true);
        let desk = cfg("pet: { plugin: cleon.beagle }\npages: []\n").pet.unwrap();
        assert!(serde_json::to_value(&desk).unwrap().get("frameOnly").is_none());
    }

    #[test]
    fn services_run_as_instances_a_pill_can_name() {
        let (mut plugins, _) = builtin();
        let mut m: plugins::Manifest = serde_json::from_value(serde_json::json!({
            "id": "acme.up", "name": "Up", "version": "1", "apiVersion": 3,
            "contributes": { "services": [{ "id": "check", "entry": "index.html" }] },
            "permissions": { "label": true },
            "config": { "url": { "type": "url", "required": true } }
        }))
        .unwrap();
        m.prepare();
        assert_eq!(m.kinds, ["plugin"]);
        plugins.insert("acme.up".into(), Plugin::new(m, PathBuf::from("acme.up")));
        let none = |_: &str, _: &str, _: &str| None;
        let c = cfg("services:
  - plugin: acme.up
    config: { url: https://example.com }
label:
  pills: [acme.up]
pages: []
");
        let i = build_service(&c.services[0], &plugins, &none).unwrap();
        assert_eq!(i.config["url"], "https://example.com");
        // A pill names it by its plugin, or by its id.
        let ids = assign_ids(&c);
        assert_eq!(find_widget(&c, &ids, "acme.up").as_deref(), Some("@svc:acme.up"));
        assert_eq!(find_widget(&c, &ids, "@svc:acme.up").as_deref(), Some("@svc:acme.up"));
        // Its required option missing: set up first. A widget package is no service.
        let setup = cfg("services: [{ plugin: acme.up }]
pages: []
");
        assert_eq!(build_service(&setup.services[0], &plugins, &none).unwrap_err().status, "setup");
        let clock = cfg("services: [{ plugin: glyx.clock }]
pages: []
");
        assert!(build_service(&clock.services[0], &plugins, &none).unwrap_err().message.contains("not a service"));
        // Turned off: no pill finds it.
        let off = cfg("services: [{ plugin: acme.up, hidden: true }]
pages: []
");
        assert_eq!(find_widget(&off, &assign_ids(&off), "acme.up"), None);
    }

    /// Every mini app with a card has an instance of its own, with its manifest's defaults; one
    /// whose options need filling in is blocked for setup; a widget or a screen alone has none.
    #[test]
    fn mini_apps_run_without_a_card() {
        let (mut plugins, _) = builtin();
        let none = |_: &str, _: &str, _: &str| None;
        let (ok, blocked) = build_apps(&Default::default(), &plugins, &none);
        for p in ["glyx.notes", "glyx.network", "glyx.calendar"] {
            assert!(ok.contains_key(&config::app_id(p)), "{p}");
        }
        assert!(!ok.contains_key(&config::app_id("glyx.clock")));
        assert!(blocked.is_empty());
        let notes = &ok["@app:glyx.notes"];
        assert_eq!(notes.plugin_id, "glyx.notes");
        assert_eq!((&notes.config["name"], &notes.config["mono"]), (&serde_json::json!(""), &serde_json::json!(false)));
        // An option it needs with no default: blocked, for setup.
        let mut setup = plugins["glyx.notes"].clone();
        setup.manifest_mut().id = "test.setup".into();
        setup.manifest_mut().config.insert("token".into(), serde_json::json!({ "type": "string", "required": true }));
        plugins.insert("test.setup".into(), setup);
        // A screen with no widget: no card, so no instance of its own either.
        let mut screen_only = plugins["glyx.notes"].clone();
        screen_only.manifest_mut().id = "test.screen".into();
        if let Some(app) = screen_only.manifest_mut().contributes.as_mut().and_then(|c| c.apps.first_mut()).and_then(Value::as_object_mut) {
            app.remove("widget");
        }
        plugins.insert("test.screen".into(), screen_only);
        // The options its screen saved (glyx.yml `apps:`) over the defaults; ones the schema
        // refuses block it, as a card's would.
        let saved = config::parse("apps:
  glyx.calendar:
    config: { events: [{ date: '01-15', label: Tết }] }
  glyx.notes:
    config: { mono: nope }
").unwrap();
        assert_eq!(serde_json::to_value(&saved.apps["glyx.calendar"].config).unwrap()["events"][0]["label"], "Tết");
        let (ok, blocked) = build_apps(&saved.apps, &plugins, &none);
        assert_eq!(ok["@app:glyx.calendar"].config["events"][0]["date"], "01-15");
        assert_eq!(ok["@app:glyx.calendar"].config["firstDay"], "monday");
        assert_eq!(blocked["@app:glyx.notes"].status, "invalid");
        assert!(config::to_yaml(&saved).unwrap().contains("apps:"));
        assert!(!config::to_yaml(&config::parse("pages: []
").unwrap()).unwrap().contains("apps"), "none saved: left out");
        let (ok, blocked) = build_apps(&Default::default(), &plugins, &none);
        assert_eq!(blocked["@app:test.setup"].status, "setup");
        assert!(!ok.contains_key("@app:test.setup"));
        assert!(!ok.contains_key("@app:test.screen") && !blocked.contains_key("@app:test.screen"));
    }

    fn builtin() -> (HashMap<String, Plugin>, Vec<String>) {
        let mut found = HashMap::new();
        let mut warnings = Vec::new();
        plugins::discover(&PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../plugins"), true, &mut found, &mut warnings);
        (found, warnings)
    }

    /// A pill naming no widget is offered the one it most likely meant: the ChatGPT usage widget
    /// for the id the split of AI usage gave it, not the Claude one already in a pill.
    #[test]
    fn a_lost_pill_is_offered_its_widget() {
        let (plugins, _) = builtin();
        let c = cfg("label: { tray: system-1#ram, pills: [glyx.claude-usage, ai-usage-1-chatgpt, weather-9] }
pages: [{ name: x, widgets: [{ plugin: glyx.system }, { plugin: glyx.claude-usage, id: ai-usage-1 }, { plugin: glyx.chatgpt-usage, id: chatgpt-usage-1 }, { plugin: glyx.clock }] }]");
        let ids = assign_ids(&c);
        let (routes, _) = label_routes(&c, &c.label, &ids);
        let missing = label_missing(&c, &ids, &plugins, &routes);
        let got: Vec<_> = missing.iter().map(|m| (m.slot, m.source.as_str(), m.suggest.as_deref(), m.suggest_name.as_deref())).collect();
        // Nothing like "weather" on the page: no offer.
        assert_eq!(got, [(Some(1), "ai-usage-1-chatgpt", Some("glyx.chatgpt-usage"), Some("ChatGPT usage")), (Some(2), "weather-9", None, None)]);
        assert_eq!(missing[0].warning, "label: no widget has id or plugin \"ai-usage-1-chatgpt\"");
    }

    /// The smart pill has a route for each source it may show; one that is gone is no lost pill.
    #[test]
    fn the_smart_pill_is_routed_by_its_sources() {
        let (plugins, _) = builtin();
        let c = cfg("label: { pills: [{ source: '@smart', from: [glyx.timer, gone-1, system-1#cpu] }, system-1#cpu] }
pages: [{ name: x, widgets: [{ plugin: glyx.system }, { plugin: glyx.timer }] }]");
        let ids = assign_ids(&c);
        let (routes, _) = label_routes(&c, &c.label, &ids);
        let got: Vec<_> = routes.iter().map(|r| (r.instance.as_str(), r.channel.as_str(), r.pill.as_deref().unwrap())).collect();
        assert_eq!(got, [("timer-1", "", "@smart"), ("system-1", "cpu", "@smart"), ("system-1", "cpu", "system-1#cpu")]);
        assert!(label_missing(&c, &ids, &plugins, &routes).is_empty());
        // Written back as it was read.
        assert!(config::to_yaml(&c).unwrap().contains("from:"));
    }

    /// A widget of the same plugin added before another by hand gives that one another id: when
    /// it stored something under the old one, Diagnostics names it (§5.4, §11.1).
    #[test]
    fn reorder_by_hand_warns() {
        let old = cfg("pages: [{ name: x, widgets: [{ plugin: glyx.rss, title: News }, { plugin: glyx.clock }] }]");
        let new = cfg("pages: [{ name: x, widgets: [{ plugin: glyx.rss, title: Blogs }, { plugin: glyx.rss, title: News }, { plugin: glyx.clock }] }]");
        let moved = renumbered(&old, &assign_ids(&old), &new, &assign_ids(&new));
        assert_eq!(moved, [Renumbered { plugin: "glyx.rss".into(), title: "News".into(), from: "rss-1".into(), to: "rss-2".into() }]);
        let text = renumber_warning(&moved).unwrap();
        assert!(text.contains("\"News\" (rss-1 → rss-2)"), "{text}");
        // One with an id keeps it, and so does one after it that moved nowhere.
        let pinned = cfg("pages: [{ name: x, widgets: [{ plugin: glyx.rss, title: Blogs }, { plugin: glyx.rss, title: News, id: rss-1 }, { plugin: glyx.clock }] }]");
        assert!(renumbered(&old, &assign_ids(&old), &pinned, &assign_ids(&pinned)).is_empty());
        // Two alike: which one moved cannot be told, so nothing is named.
        let twins = cfg("pages: [{ name: x, widgets: [{ plugin: glyx.rss }, { plugin: glyx.rss }] }]");
        let three = cfg("pages: [{ name: x, widgets: [{ plugin: glyx.clock }, { plugin: glyx.rss }, { plugin: glyx.rss }, { plugin: glyx.rss }] }]");
        assert!(renumbered(&twins, &assign_ids(&twins), &three, &assign_ids(&three)).is_empty());
        assert_eq!(renumber_warning(&[]), None);
        // Only widgets that stored something are named (AppState::reload asks the store).
        let dir = std::env::temp_dir().join(format!("glyx-renumber-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let storage = crate::svc::storage::Storage::new(dir.clone());
        storage.set("glyx.rss", "@w/rss-1/seen2", serde_json::json!({ "keys": [] })).unwrap();
        assert!(storage.has_widget_data("glyx.rss", "rss-1"));
        assert!(!storage.has_widget_data("glyx.rss", "rss-2"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn ids_are_stable_and_unique() {
        let c = cfg(
            "pages: [{ name: x, columns: [
               { widgets: [{ plugin: glyx.rss }, { plugin: glyx.rss, id: rss-1 }, { plugin: glyx.clock }] },
               { widgets: [{ plugin: glyx.rss }] } ] }]",
        );
        assert_eq!(assign_ids(&c), [vec!["rss-2", "rss-1", "clock-1", "rss-3"]]);
        // Moving a widget with an id keeps its id; label sources can use either kind.
        let ids = assign_ids(&c);
        assert_eq!(find_widget(&c, &ids, "rss-3").as_deref(), Some("rss-3"));
        assert_eq!(find_widget(&c, &ids, "glyx.clock").as_deref(), Some("clock-1"));
    }

    /// The widgets in the tray or pills, each once in the order of the routes (layout_get `routed`,
    /// which the shell runs off their page), and the warning when more than HEADLESS_MAX run.
    #[test]
    fn routed_widgets_and_the_headless_cap() {
        let (plugins, _) = builtin();
        let ten: Vec<String> = (1..=10).map(|n| format!("{{ plugin: glyx.clock, id: c{n} }}")).collect();
        let pills: Vec<String> = (1..=10).map(|n| format!("{{ source: c{n} }}")).collect();
        let c = cfg(&format!(
            "pages: [{{ name: a, columns: [{{ widgets: [{}, {{ plugin: glyx.system }}] }}] }}]\nlabel: {{ tray: glyx.system#cpu, pills: [{{ source: glyx.system }}, {}] }}",
            ten.join(", "),
            pills.join(", ")
        ));
        let mut rt = Runtime { widget_ids: assign_ids(&c), ..Runtime::default() };
        rt.instances = build_instances(&c, &rt.widget_ids, &plugins, &|_, _, _| None).0;
        rt.label_routes = label_routes(&c, &c.label, &rt.widget_ids).0;
        rt.config = c;
        let routed = crate::bridge::routed_ids(&rt.label_routes);
        assert_eq!(routed.len(), 11);
        assert_eq!(&routed[..3], ["system-1", "c1", "c2"]);
        assert!(headless_warning(&rt).is_some_and(|w| w.contains("11 widgets") && w.contains("first 8")));
        rt.label_routes.truncate(HEADLESS_MAX + 1);
        // The tray and the first pill name one widget: eight run off their page, no warning.
        assert_eq!(headless_warning(&rt), None);
        // A routed service runs outside the cap, so it does not make it nine.
        let mut svc = rt.label_routes[0].clone();
        svc.instance = "@svc:acme.up".into();
        rt.label_routes.push(svc);
        let one = rt.instances.values().next().unwrap().clone();
        rt.instances.insert("@svc:acme.up".into(), one);
        assert_eq!(headless_warning(&rt), None);
    }

    #[test]
    fn sample_config_runs_every_widget() {
        let (plugins, warnings) = builtin();
        assert!(warnings.is_empty(), "{warnings:?}");
        let c: Config = config::parse(config::SAMPLE).unwrap();
        let ids = assign_ids(&c);
        let (instances, blocked, warnings) = build_instances(&c, &ids, &plugins, &|_, _, _| None);
        assert!(blocked.is_empty(), "{blocked:?}");
        assert!(warnings.is_empty(), "{warnings:?}");
        assert_eq!(instances.len(), widgets_with_ids(&c, &ids).count());
    }

    #[test]
    fn bad_widget_is_blocked_alone() {
        let (plugins, _) = builtin();
        let c = cfg(
            "pages: [{ name: x, columns: [{ widgets: [
               { plugin: glyx.rss, config: { limit: 500, colour: red } },
               { plugin: glyx.monitor },
               { plugin: glyx.hackernews, refresh: 10x },
               { plugin: glyx.clock, refresh: 1s },
               { plugin: glyx.system, refresh: 1s },
               { plugin: nope.missing } ] }] }]",
        );
        let ids = assign_ids(&c);
        let (instances, blocked, warnings) = build_instances(&c, &ids, &plugins, &|_, _, _| None);
        assert_eq!(instances.len(), 2);
        assert_eq!(instances["system-1"].refresh, Some(Duration::from_secs(2)));
        assert_eq!(blocked["rss-1"].status, "invalid");
        assert!(blocked["rss-1"].message.contains("config.limit: must be at most 50"));
        assert_eq!(blocked["monitor-1"].status, "setup");
        assert_eq!(blocked["hackernews-1"].status, "invalid");
        assert_eq!(blocked["missing-1"].status, "invalid");
        assert_eq!(
            warnings,
            [
                "rss-1 (glyx.rss): config.colour: unknown option, ignored by this plugin",
                "system-1 (glyx.system): refresh 1s is below this plugin's minimum, 2s is used",
            ]
        );
    }

    /// A state on folders of its own under the temp folder, with the repo's plugins: `glyx.yml`
    /// is `config`.
    fn state_on(name: &str, config: &str) -> (AppState, PathBuf) {
        let dir = std::env::temp_dir().join(format!("glyx-state-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("config")).unwrap();
        std::fs::write(dir.join("config").join("glyx.yml"), config).unwrap();
        let repo = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let paths = Paths {
            config_dir: dir.join("config"),
            data_root: dir.join("local"),
            default_dir: dir.join("config"),
            data_dir: dir.join("local").join("data"),
            builtin_plugins: repo.join("plugins"),
            user_plugins: dir.join("local").join("plugins"),
            sdk: repo.join("sdk"),
            location_warnings: Vec::new(),
            missing_data: None,
            location_unreadable: false,
        };
        (AppState::with_paths(paths), dir)
    }

    #[test]
    fn a_widget_just_removed_still_takes_its_pages_last_writes_which_go_to_the_trash_with_it() {
        use serde_json::json;
        let with = |ids: &[&str]| format!("pages:
  - name: Home
    widgets:
{}", ids.iter().map(|id| format!("      - {{ plugin: glyx.todo, id: {id} }}
")).collect::<String>());
        let (state, dir) = state_on("retired", &with(&["todo-1", "todo-2"]));
        let file = dir.join("config").join("glyx.yml");
        let s = &state.storage;
        s.set("glyx.todo", "@w/todo-1/note", json!("typed")).unwrap();
        s.set("glyx.todo", "@w/todo-2/note", json!("other")).unwrap();
        let placed = |id: &str| TrashLater { plugin: "glyx.todo".into(), id: id.into(), widget: json!({ "plugin": "glyx.todo", "id": id }), page: 0, at: Instant::now() };

        // Both removed by a save; the host still answers their pages for a moment.
        std::fs::write(&file, with(&[])).unwrap();
        state.reload();
        assert!(state.resolve("todo-1").is_some(), "a page's last write right after the reload is not refused");
        state.trash_later(vec![placed("todo-1"), placed("todo-2")]);
        // The page's last write lands with the rest of what the widget stored.
        s.set("glyx.todo", "@w/todo-1/note", json!("typed more")).unwrap();
        state.trash_due(false);
        assert!(s.trash().is_empty(), "nothing goes to the trash before its pages had their time");
        assert_eq!(s.get("glyx.todo", "@w/todo-1/note"), json!("typed more"));

        // A new widget given todo-2 starts from nothing: the old one's keys go to the trash first.
        std::fs::write(&file, with(&["todo-2"])).unwrap();
        state.reload();
        assert_eq!(s.get("glyx.todo", "@w/todo-2/note"), Value::Null);
        assert_eq!(s.trash().iter().map(|t| t.id.as_str()).collect::<Vec<_>>(), ["todo-2"]);

        // At exit (or once the time is up) the rest goes, last write and all; Undo brings it back.
        state.trash_due(true);
        assert_eq!(s.get("glyx.todo", "@w/todo-1/note"), Value::Null);
        assert!(s.restore_widget("glyx.todo", "todo-1", "todo-1").unwrap());
        assert_eq!(s.get("glyx.todo", "@w/todo-1/note"), json!("typed more"));

        // Undo of a widget that a batch on its way to the trash holds waits for that batch: asked
        // in between, it found the widget neither waiting nor in the trash yet.
        state.trash_later(vec![placed("todo-9")]);
        let batch = state.trashing.lock().unwrap();
        let done = std::sync::atomic::AtomicBool::new(false);
        std::thread::scope(|scope| {
            scope.spawn(|| {
                state.trash_now("glyx.todo", "todo-9");
                done.store(true, std::sync::atomic::Ordering::SeqCst);
            });
            std::thread::sleep(Duration::from_millis(150));
            assert!(!done.load(std::sync::atomic::Ordering::SeqCst), "it went on while a batch was under way");
            drop(batch);
        });
        assert!(done.load(std::sync::atomic::Ordering::SeqCst));
        assert!(state.pending_trash.lock().unwrap().is_empty());

        // After the grace, a removed widget is gone for good.
        std::thread::sleep(RETIRED_GRACE + Duration::from_millis(50));
        assert!(state.resolve("todo-1").is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_widget_placed_again_runs_once_as_the_widget_it_shows() {
        let (plugins, _) = builtin();
        let c = cfg("pages:\n- { name: Work, widgets: [{ plugin: glyx.clock, id: c, x: 0, cols: 6 }] }\n- { name: Home, widgets: [{ use: c, x: 30, cols: 8, rows: 99 }] }\n");
        let ids = assign_ids(&c);
        let (instances, blocked, _) = build_instances(&c, &ids, &plugins, &|_, _, _| None);
        assert_eq!((instances.len(), blocked.len()), (1, 0));
        assert_eq!(instances["c"].cols, Some(6));
        // Its own place, read as a widget's is: rows out of range left out, x kept on the page.
        let place = own_place(&c.pages[1].widgets[0], c.pages[1].grid);
        assert_eq!((place["x"].clone(), place["cols"].clone(), place["rows"].clone()), (serde_json::json!(16), serde_json::json!(8), Value::Null));
    }

    #[test]
    fn a_row_far_past_any_page_is_taken_at_the_last_one_kept() {
        let (plugins, _) = builtin();
        let c = cfg("pages:\n- { name: Work, widgets: [{ plugin: glyx.clock, id: c, y: 4000000000 }, { plugin: glyx.clock, id: d, y: 7 }] }\n- { name: Home, widgets: [{ use: c, y: 4000000000 }] }\n");
        let ids = assign_ids(&c);
        let (instances, _, _) = build_instances(&c, &ids, &plugins, &|_, _, _| None);
        // The dashboard closes gaps a row at a time: billions of rows froze the window.
        assert_eq!((instances["c"].y, instances["d"].y), (Some(MAX_Y), Some(7)));
        assert_eq!(own_place(&c.pages[1].widgets[0], 24)["y"], serde_json::json!(MAX_Y));
    }

    #[test]
    fn a_reload_takes_the_file_as_it_is_now_and_keeps_what_is_not_in_it() {
        let one = "pages:\n  - name: Home\n    widgets:\n      - plugin: glyx.clock\n";
        let (state, dir) = state_on("reload", one);
        {
            let rt = state.runtime.read().unwrap();
            assert_eq!(rt.error, None);
            assert_eq!(rt.widget_ids, [["clock-1"]]);
            assert!(rt.instances.contains_key("clock-1") && rt.plugins.contains_key("glyx.clock"));
        }
        // What is not in glyx.yml stays over a reload: a Widget lab card, until the app closes.
        let card = state.runtime.read().unwrap().instances["clock-1"].clone();
        state.runtime.write().unwrap().lab.insert("@lab:1".into(), card);
        let file = dir.join("config").join("glyx.yml");
        std::fs::write(&file, format!("{one}      - plugin: glyx.clock\n        title: Second\n")).unwrap();
        state.reload();
        {
            let rt = state.runtime.read().unwrap();
            assert_eq!(rt.widget_ids, [["clock-1", "clock-2"]]);
            assert_eq!(rt.instances["clock-2"].title, "Second");
            assert!(rt.lab.contains_key("@lab:1"));
            assert_eq!(rt.rev, crate::settings::rev(&std::fs::read_to_string(&file).unwrap()));
        }
        // A file that does not parse: the error is said, and the dashboard as it ran stays whole.
        std::fs::write(&file, "pages: [").unwrap();
        state.reload();
        {
            let rt = state.runtime.read().unwrap();
            assert!(rt.error.is_some());
            assert_eq!(rt.widget_ids, [["clock-1", "clock-2"]]);
            assert_eq!(rt.instances["clock-2"].title, "Second");
            assert_eq!(rt.config_path, file);
        }
        // Gone: said too, nothing written in its place, and the path stays the one to open.
        std::fs::remove_file(&file).unwrap();
        state.reload();
        {
            let rt = state.runtime.read().unwrap();
            assert!(rt.error.is_some());
            assert_eq!((rt.instances.contains_key("clock-2"), rt.config_path.clone()), (true, file.clone()));
        }
        assert!(!file.exists());
        drop(state);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn look_and_layout_fields() {
        let (plugins, warnings) = builtin();
        assert!(warnings.is_empty(), "{warnings:?}");
        let c = cfg(
            "pages: [{ name: x, columns: [
               { widgets: [
                 { plugin: glyx.clock, variant: analog, height: 300, span: 2, style: { accent: \"#e0af68\", density: compact } },
                 { plugin: glyx.rss, span: 3, height: auto },
                 { plugin: glyx.weather, variant: radar },
                 { plugin: glyx.hackernews, height: tall },
                 { plugin: glyx.monitor, style: { background: neon }, config: { targets: [{ url: \"https://a.dev\" }] } },
                 { plugin: glyx.timer, width: 240 },
                 { plugin: glyx.todo, width: 60 },
                 { plugin: glyx.bookmarks, span: 2, width: 300 } ] },
               { widgets: [] } ] }]",
        );
        let ids = assign_ids(&c);
        let (instances, blocked, warnings) = build_instances(&c, &ids, &plugins, &|_, _, _| None);
        let clock = &instances["clock-1"];
        // Written with columns: a span became the width of the columns it covered.
        assert_eq!((clock.variant.as_deref(), clock.height, clock.fixed, clock.cols, clock.x), (Some("analog"), 300, true, Some(12), Some(0)));
        let rss = &instances["rss-1"];
        assert_eq!((rss.variant.as_deref(), rss.fixed, rss.cols), (Some("list"), false, Some(12)));
        // An old px width became cells; so did one too narrow, which then fails as cols.
        assert_eq!((instances["timer-1"].cols, instances["timer-1"].width, instances["timer-1"].pinned), (Some(5), None, true));
        assert!(blocked["todo-1"].message.starts_with("cols: must be from 3"));
        assert_eq!((instances["bookmarks-1"].cols, instances["bookmarks-1"].width), (Some(12), None));
        assert!(warnings.is_empty(), "{warnings:?}");
        assert!(blocked["weather-1"].message.starts_with("variant: must be one of full, "));
        assert!(blocked["hackernews-1"].message.starts_with("height:"));
        assert!(blocked["monitor-1"].message.starts_with("style.background:"));
    }

    #[test]
    fn grid_rows_and_cols() {
        let (plugins, _) = builtin();
        let c = cfg(
            "pages: [{ name: x, columns: [
               { size: 6, widgets: [
                 { plugin: glyx.clock, rows: 6, cols: 5 },
                 { plugin: glyx.timer, rows: 1 },
                 { plugin: glyx.todo, cols: 2 },
                 { plugin: glyx.bookmarks, cols: 8, width: 300 },
                 { plugin: glyx.keys, span: 2, cols: 6 } ] },
               { size: full, widgets: [] } ] }]",
        );
        let ids = assign_ids(&c);
        let (instances, blocked, warnings) = build_instances(&c, &ids, &plugins, &|_, _, _| None);
        let clock = &instances["clock-1"];
        assert_eq!((clock.rows, clock.fixed, clock.cols), (Some(6), true, Some(5)));
        assert!(blocked["timer-1"].message.starts_with("rows: must be from 2 to 60"));
        assert!(blocked["todo-1"].message.starts_with("cols: must be from 3 to 24"));
        assert_eq!((instances["bookmarks-1"].cols, instances["bookmarks-1"].width), (Some(8), None));
        assert_eq!(instances["keys-1"].cols, Some(24));
        assert!(warnings.is_empty(), "{warnings:?}");
        // On the free grid: a widget past the right edge is moved left.
        let c = cfg("pages: [{ name: x, widgets: [{ plugin: glyx.clock, x: 20, cols: 6, y: 3, fixed: true }] }]");
        let (instances, _, warnings) = build_instances(&c, &assign_ids(&c), &plugins, &|_, _, _| None);
        let clock = &instances["clock-1"];
        assert_eq!((clock.x, clock.y, clock.cols, clock.pinned), (Some(18), Some(3), Some(6), true));
        assert_eq!(warnings, ["clock-1 (glyx.clock): x 20 puts it past the page's right edge, 18 is used"]);
        // A page of 48 cells has room for it, and for one further right.
        let c = cfg("pages: [{ name: x, grid: 48, widgets: [{ plugin: glyx.clock, id: near, x: 40, cols: 6 }, { plugin: glyx.clock, id: far, x: 47, cols: 6 }] }]");
        let (instances, _, warnings) = build_instances(&c, &assign_ids(&c), &plugins, &|_, _, _| None);
        assert_eq!((instances["near"].x, instances["far"].x, warnings.len()), (Some(40), Some(42), 1));
        assert_eq!(own_place(&c.pages[0].widgets[1], 48)["x"], serde_json::json!(42));
    }

    #[test]
    fn old_option_counts_as_variant() {
        let (plugins, _) = builtin();
        let c = cfg(
            "pages: [{ name: x, columns: [{ widgets: [
               { plugin: glyx.rss, config: { layout: grid } },
               { plugin: glyx.rss, variant: headlines, config: { layout: grid } },
               { plugin: glyx.rss, config: { limit: 5 } } ] }] }]",
        );
        let ids = assign_ids(&c);
        let (instances, blocked, _) = build_instances(&c, &ids, &plugins, &|_, _, _| None);
        assert!(blocked.is_empty(), "{blocked:?}");
        let v = |id: &str| instances[id].variant.clone().unwrap();
        assert_eq!((v("rss-1"), v("rss-2"), v("rss-3")), ("grid".into(), "headlines".into(), "list".into()));
    }
}
