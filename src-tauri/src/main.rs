#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod access;
mod access_cmd;
mod app_launch;
mod backup;
mod bridge;
mod catalog;
mod config;
mod developer;
mod device_options;
mod egress;
mod error;
mod feed_find;
mod feedback;
mod files;
mod health;
mod sealed;
mod server_find;
mod status_find;
mod import;
mod installer;
mod label;
mod lan_cmd;
mod lang;
mod limit;
mod locations;
mod menu_icons;
mod mirror;
mod overlay;
mod motion;
mod packs;
mod perm;
mod pet_window;
mod plugin_updates;
mod plugins;
mod prefs;
mod protocol;
mod rollback;
mod scheduler;
mod screen;
mod schema;
mod settings;
mod settle;
mod shutdown;
mod sync_cmd;
mod skin_css;
mod stamp;
mod state;
mod svc;
mod updater;
mod wallpaper;
mod webview_menu;
mod window;

use tauri::Manager;

/// The host's log (docs/code-structure.md §1.3): its own warnings and errors, and Glyx's
/// notes at info, to `<log dir>\glyx.log` (Windows: `%LOCALAPPDATA%\app.glyx.desktop\logs`),
/// one file of at most 1 MB. What plugins log (target "plugin") goes to the console of a dev
/// build only: it may hold what a widget shows. A dev build with its own config folder
/// (GLYX_CONFIG_DIR, a smoke test's) logs in `<that folder>\logs\glyx.log`, so its lines do not
/// mix with the installed Glyx's.
fn log_plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    use log::LevelFilter;
    use tauri_plugin_log::{Builder, RotationStrategy, Target, TargetKind};
    let file_name = Some("glyx".to_string());
    let file = match state::isolated_config_dir() {
        Some(dir) => TargetKind::Folder { path: dir.join("logs"), file_name },
        None => TargetKind::LogDir { file_name },
    };
    Builder::new()
        .clear_targets()
        .target(Target::new(file).filter(|m| m.target() != "plugin"))
        .target(Target::new(TargetKind::Stdout))
        .level(LevelFilter::Warn)
        .level_for("glyx", LevelFilter::Info)
        .level_for("plugin", if cfg!(debug_assertions) { LevelFilter::Debug } else { LevelFilter::Off })
        .max_file_size(1_000_000)
        .rotation_strategy(RotationStrategy::KeepOne)
        .build()
}

/// A panic in a release build aborts the process (`panic = "abort"`), so nothing unwinds to a
/// handler: the hook is the only place that can say where it happened. It writes the message
/// and location to glyx.log (once the log plugin is up), flushes it, then runs the default hook.
fn log_panics() {
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let thread = std::thread::current();
        log::error!("panic on {}: {}", thread.name().unwrap_or("a thread without a name"), panic_line(info.payload(), info.location()));
        log::logger().flush();
        default(info);
    }));
}

/// "<message> at <file>:<line>:<col>", for the panic hook.
fn panic_line(payload: &(dyn std::any::Any + Send), at: Option<&std::panic::Location<'_>>) -> String {
    let message = payload.downcast_ref::<&str>().map(|s| s.to_string()).or_else(|| payload.downcast_ref::<String>().cloned()).unwrap_or_else(|| "(no message)".into());
    match at {
        Some(l) => format!("{message} at {}:{}:{}", l.file(), l.line(), l.column()),
        None => message,
    }
}

fn main() {
    log_panics();
    // The installer's steps before an uninstall and after an install (windows/hooks.nsh).
    if installer::run(&std::env::args().skip(1).collect::<Vec<_>>()) {
        return;
    }
    // Claude Code runs `glyx --claude-statusline` for its status line; no window needed.
    if std::env::args().any(|a| a == svc::ai_usage::statusline::FLAG) {
        svc::ai_usage::statusline::run_statusline();
        return;
    }
    // And `glyx --claude-hook` when one of its sessions starts, asks or ends (claude_hooks.rs).
    if std::env::args().nth(1).is_some_and(|a| a == svc::ai_usage::claude_hooks::FLAG) {
        svc::ai_usage::claude_hooks::run();
        return;
    }
    // A new version that did not start twice offers the one before it (rollback.rs).
    if !cfg!(debug_assertions) && rollback::starting(env!("CARGO_PKG_VERSION")) {
        return;
    }
    // Windows' Animation effects as WebView2 reads them on its start (motion.rs).
    motion::start();
    let mut builder = tauri::Builder::default();
    // A dev build with its own config folder (GLYX_CONFIG_DIR) runs beside the normal one,
    // e.g. to capture the gallery previews; see state::AppState::init.
    if state::isolated_config_dir().is_none() {
        // Must be registered first so a second launch focuses the running instance.
        // A second launch carries any glyx:// link or file to import to the running instance.
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            // A mini app's shortcut opens its window, not the dashboard: app_launch::open shows
            // the dashboard itself only when the link ends there.
            if !args.iter().any(|a| a.starts_with("glyx://app")) {
                window::show(app);
            }
            import::handle_args(app, &import::args_from(std::path::Path::new(&cwd), &args));
        }));
    }
    builder
        .plugin(log_plugin())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(window::shortcut_plugin())
        .plugin(webview_menu::plugin())
        .register_asynchronous_uri_scheme_protocol("plugin", protocol::handle)
        .setup(|app| {
            let state = state::AppState::init(app.handle())?;
            // Before the first webview, which asks whether it may open DevTools (webview_menu.rs).
            developer::load(&state.paths.data_root);
            let prefs = state.paths.data_dir.join("overlay.json");
            // The network watch, when it ran before and was not turned off (docs/network-app.md §3).
            svc::netwatch::resume(state.paths.data_root.clone());
            svc::lan_drop::resume(app.handle().clone(), state.paths.data_root.clone());
            app.manage(state);
            let handle = app.handle().clone();
            overlay::init(prefs, move || window::toggle(&handle));
            window::setup(app)?;
            config::watch(app.handle().clone());
            scheduler::start(app.handle().clone());
            backup::start(app.handle().clone());
            shutdown::start(app.handle().clone());
            updater::start(app.handle().clone());
            // The packs the widgets' options need and this computer lacks (docs/packs.md).
            packs::ensure(app.handle(), false);
            // Windows registers the glyx:// scheme per user at runtime; the installer does too.
            #[cfg(any(windows, target_os = "linux"))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                if let Err(e) = app.deep_link().register("glyx") {
                    log::warn!("cannot register glyx:// links: {e}");
                }
            }
            let args: Vec<String> = std::env::args().skip(1).collect();
            import::handle_args(app.handle(), &args);
            Ok(())
        })
        .on_window_event(window::on_event)
        .invoke_handler(tauri::generate_handler![
            bridge::layout_get,
            bridge::plugin_call,
            bridge::window_action,
            bridge::config_open,
            bridge::lab_plugins,
            bridge::clipboard_write,
            bridge::lab_open,
            bridge::lab_sources,
            bridge::pill_alert,
            bridge::frame_closed,
            bridge::net_state,
            settings::settings_get,
            settings::settings_head,
            settings::plugin_manifests,
            settings::settings_apply,
            settings::settings_preview,
            settings::settings_preview_label,
            settings::label_shown,
            settings::secret_set,
            settings::backups::settings_backups,
            settings::backups::settings_restore,
            settings::backups::settings_restore_preview,
            settings::repair::config_repair_plan,
            settings::app_autostart,
            settings::config_folder_open,
            feedback::feedback_open,
            settings::data::storage_info,
            settings::data::storage_clean,
            settings::data::storage_merge_key,
            settings::table::table_read,
            settings::table::table_write,
            settings::table::table_csv_save,
            settings::table::table_csv_pick,
            settings::data::storage_pick_folder,
            settings::data::storage_move,
            settings::data::data_folder,
            settings::data::data_restore_old,
            settings::widget_restore,
            backup::data_export,
            backup::data_import_pick,
            backup::data_backup,
            backup::data_backups,
            backup::data_backup_now,
            health::data_health,
            lan_cmd::lan_settings,
            lan_cmd::lan_settings_set,
            lan_cmd::lan_pick_folder,
            lan_cmd::lan_unpair,
            lan_cmd::lan_block,
            lan_cmd::lan_ask_again,
            access_cmd::access_plugins,
            access_cmd::access_set_scope,
            access_cmd::access_set_devices,
            access_cmd::access_log,
            access_cmd::access_clear,
            sync_cmd::sync_status,
            sync_cmd::sync_start,
            sync_cmd::sync_join,
            sync_cmd::sync_leave,
            sync_cmd::sync_pause,
            sync_cmd::sync_devices,
            sync_cmd::sync_device_rename,
            sync_cmd::sync_device_remove,
            sync_cmd::sync_new_code,
            sync_cmd::sync_replace,
            sync_cmd::sync_invite,
            sync_cmd::sync_invite_cancel,
            sync_cmd::sync_attach,
            sync_cmd::sync_plugins,
            sync_cmd::sync_plugin,
            sync_cmd::sync_held,
            sync_cmd::sync_held_decide,
            sync_cmd::sync_log,
            sync_cmd::sync_password,
            sync_cmd::sync_lost,
            sync_cmd::sync_lost_decide,
            sync_cmd::sync_now,
            sync_cmd::sync_account,
            sync_cmd::sync_account_open,
            sync_cmd::sync_totp_begin,
            sync_cmd::sync_totp_on,
            sync_cmd::sync_totp_off,
            sync_cmd::sync_email_set,
            sync_cmd::sync_email_verify,
            sync_cmd::sync_email_remove,
            sync_cmd::sync_joined_seen,
            sync_cmd::sync_copies,
            sync_cmd::sync_forget,
            sync_cmd::sync_keys,
            sync_cmd::sync_versions,
            sync_cmd::sync_version,
            sync_cmd::sync_restore,
            sync_cmd::sync_check,
            sync_cmd::sync_snapshots,
            sync_cmd::sync_spaces,
            sync_cmd::sync_space_new,
            sync_cmd::sync_space_members,
            sync_cmd::sync_space_rename,
            sync_cmd::sync_assign,
            sync_cmd::sync_spread,
            sync_cmd::sync_collections,
            sync_cmd::sync_collection,
            sync_cmd::sync_outside,
            device_options::device_options_set,
            developer::developer_mode,
            sync_cmd::sync_board,
            sync_cmd::sync_board_back,
            sync_cmd::sync_outside_set,
            sync_cmd::sync_snapshot_restore,
            sync_cmd::sync_guide_open,
            mirror::data_backup_mirror,
            sealed::seal_status,
            sealed::seal_recovery_save,
            sealed::seal_recovery_use,
            sealed::otp_export,
            sealed::otp_import,
            backup::data_restore_preview,
            backup::data_restore,
            wallpaper::wallpaper_get,
            wallpaper::wallpaper_pick,
            wallpaper::wallpaper_clear,
            backup::data_adopt,
            updater::update_status,
            updater::update_check,
            plugin_updates::plugin_updates,
            plugin_updates::plugin_updates_check,
            updater::update_install,
            updater::update_auto_check,
            import::import_pending,
            import::import_file,
            import::import_apply,
            import::import_cancel,
            import::gallery_catalog,
            catalog::catalog_list,
            catalog::catalog_add,
            catalog::catalog_remove,
            catalog::gallery_preview,
            screen::screen_window,
            screen::screen_window_close,
            screen::screen_restore,
            screen::screen_log,
            app_launch::app_pending,
            app_launch::view_pending,
            app_launch::app_shortcut,
            app_launch::app_jump_list,
            screen::screen_reopen,
            pet_window::pet_window,
            pet_window::pet_through,
            skin_css::theme_css,
            import::gallery_installed,
            import::plugin_uninstall,
            import::gallery_open,
            import::gallery_widget,
            feed_find::feed_find,
            status_find::status_find,
            server_find::server_find,
            packs::packs_list,
            packs::packs_get,
            packs::packs_remove,
        ])
        .build(tauri::generate_context!())
        .expect("error while running Glyx")
        .run(|app, event| {
            // The key counter saves once a minute and widget storage a moment after a write;
            // keep the last of both. Secrets of widgets removed just now go too.
            // An exit Glyx starts itself (Quit, a restart) comes here once the pages handed over
            // what they held (settle.rs). When Windows shuts down or the user logs off, the
            // pages are asked and the host's part saved by shutdown.rs, before this.
            if let tauri::RunEvent::Exit = event {
                let state = app.state::<state::AppState>();
                state.keys.save();
                state.alarms.flush();
                state.ai.save();
                // What widgets removed a moment ago stored goes to the trash before the last save.
                state.trash_due(true);
                // What is still only in memory is written now or never: a file another program
                // holds for a moment (a sync client, a scanner) is tried a few times, and what
                // cannot be written is at least said in the log.
                for left in (0..3).rev() {
                    match state.storage.flush() {
                        Ok(()) => break,
                        Err(e) if left == 0 => log::error!("widget data not saved at exit: {}", e.message),
                        Err(_) => std::thread::sleep(std::time::Duration::from_millis(300)),
                    }
                }
                // What was just saved goes to the other computers, when it can within a moment.
                state.sync.flush(std::time::Duration::from_millis(1500));
                settings::delete_doomed_secrets(true);
            }
        });
}

#[cfg(test)]
mod tests {
    #[test]
    fn panic_lines_say_what_and_where() {
        let at = std::panic::Location::caller();
        let line = super::panic_line(&"boom", Some(at));
        assert!(line.starts_with("boom at ") && line.contains("main.rs:"), "{line}");
        assert_eq!(super::panic_line(&String::from("owned"), None), "owned");
        assert_eq!(super::panic_line(&42u8, None), "(no message)");
    }
}
