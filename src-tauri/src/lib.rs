//! DevClip — local-first AI engineering clipboard.

mod ai;
mod bar;
mod calendar;
mod clipboard;
mod cleanup;
mod commands;
mod context;
mod db;
mod error;
mod palette;
mod flight;
mod screen;
mod settings;
mod shortcut;
mod state;
mod theme;
mod tray;
mod wallpaper;
mod live;

use std::sync::atomic::{AtomicBool, AtomicU32};
use std::sync::Arc;

use tauri::{Manager, RunEvent};

use crate::clipboard::watcher::{self, Sinks};
use crate::clipboard::writer::ClipboardWriter;
use crate::db::Db;
use crate::state::AppState;

pub fn run() {
    // Keep the first WebView2 frame transparent before page styles load.
    #[cfg(windows)]
    std::env::set_var("WEBVIEW2_DEFAULT_BACKGROUND_COLOR", "00000000");

    let app = tauri::Builder::default()
        // Starting another copy must never expose clipboard contents.
        .plugin(tauri_plugin_single_instance::init(|_, _, _| {}))
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(log::LevelFilter::Info)
                .level_for("devclip_lib", log::LevelFilter::Debug)
                .build(),
        )
        .setup(|app| {
            // Tray-only app: no Dock icon on macOS.
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let db_path = data_dir.join("devclip.db");
            let db = Db::open(&db_path)?;
            log::info!("database ready at {}", db_path.display());

            remove_legacy_model_cache(&data_dir);

            let general = settings::load_general(&db.conn());
            let history_limit = Arc::new(AtomicU32::new(general.history_limit));
            let paused = Arc::new(AtomicBool::new(false));
            app.manage(AppState {
                db: db.clone(),
                writer: ClipboardWriter::default(),
                http: ai::client::http_client(),
                ai_jobs: Default::default(),
                general: std::sync::Mutex::new(general.clone()),
                history_limit: history_limit.clone(),
            });

            let handle = app.handle();

            bar::install_window_behaviour(handle);
            context::spawn(handle.clone());
            theme::apply_glass(handle, theme::current());
            bar::native_ready(handle);
            bar::spawn_watcher(handle.clone());
            theme::spawn_watcher(handle.clone());
            tray::create(handle, paused.clone())?;
            shortcut::register(handle)?;
            calendar::start(handle)?;
            watcher::spawn(Sinks { app: handle.clone(), db, history_limit }, paused);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            palette::palette_ready,
            palette::present_palette,
            bar::bar_ready,
            cleanup::scan_temp,
            cleanup::disk_cleanup,
            cleanup::clean_temp,
            wallpaper::set_wallpaper,
            live::live_wallpaper,
            screen::open_screen,
            screen::screen_frame,
            screen::screen_visible,
            screen::ask_screen,
            commands::search_clips,
            commands::get_clip,
            commands::paste_clip,
            flight::bar_paste,
            bar::position_clip_preview,
            commands::copy_clip,
            commands::paste_text,
            commands::delete_clip,
            commands::hide_palette,
            commands::get_ai_settings,
            commands::save_ai_settings,
            commands::set_api_key,
            commands::delete_api_key,
            commands::test_ai_provider,
            commands::run_ai_action,
            commands::cancel_ai_action,
            commands::toggle_pin,
            commands::list_pinned,
            commands::get_general_settings,
            commands::save_general_settings,
            commands::list_monitors,
            commands::get_bar_context,
            commands::media_control,
            commands::rewrite_selection,
            commands::cancel_rewrite,
            context::file_actions::image_preview,
            commands::run_file_action,
            commands::copy_paths,
            commands::open_palette,
            commands::get_system_theme,
            calendar::calendar_status,
            calendar::calendar_alerts,
            calendar::dismiss_calendar_alert,
            calendar::calendar_connect,
            calendar::calendar_disconnect,
            calendar::calendar_update,
            calendar::calendar_test,
            calendar::calendar_sync,
            calendar::calendar_setup,

        ])
        .build(tauri::generate_context!());

    let app = match app {
        Ok(app) => app,
        Err(err) => {
            log::error!("DevClip failed to start: {err}");
            eprintln!("DevClip failed to start: {err}");
            std::process::exit(1);
        }
    };
    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            // Give the reserved screen edge back to other windows.
            bar::shutdown(handle);
        }
    });
}

/// Older versions downloaded a ~90 MB embedding model for semantic search.
/// Search is keyword-only now, so reclaim that disk space once.
fn remove_legacy_model_cache(data_dir: &std::path::Path) {
    let models = data_dir.join("models");
    if !models.exists() {
        return;
    }
    match std::fs::remove_dir_all(&models) {
        Ok(()) => log::info!("removed unused embedding model cache at {}", models.display()),
        Err(err) => log::warn!("could not remove {}: {err}", models.display()),
    }
}
