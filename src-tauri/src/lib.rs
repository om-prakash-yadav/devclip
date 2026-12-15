//! DevClip — local-first AI engineering clipboard.

mod ai;
mod bar;
mod clipboard;
mod commands;
mod context;
mod db;
mod error;
mod palette;
mod settings;
mod shortcut;
mod state;
mod tray;

use std::sync::atomic::{AtomicBool, AtomicU32};
use std::sync::Arc;

use tauri::{Emitter, Manager, RunEvent};

use crate::ai::embedder::Embedder;
use crate::ai::indexer::{self, ProgressListener};
use crate::ai::vector_index::VectorIndex;
use crate::clipboard::watcher::{self, Sinks};
use crate::clipboard::writer::ClipboardWriter;
use crate::db::Db;
use crate::state::AppState;

pub fn run() {
    let app = tauri::Builder::default()
        // Must be first: a second launch just re-opens the existing palette.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| palette::show(app)))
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

            // Semantic search: the model is loaded lazily by the indexer/search.
            let status_app = app.handle().clone();
            let notify_status: ProgressListener = Arc::new(move || {
                if let Err(err) = status_app.emit(commands::INDEX_STATUS_EVENT, ()) {
                    log::debug!("could not emit index status: {err}");
                }
            });
            let on_model_state = notify_status.clone();
            let embedder = Arc::new(Embedder::new(
                data_dir.join("models"),
                Some(Box::new(move |_state| on_model_state())),
            ));
            let index = Arc::new(VectorIndex::default());
            let indexer = indexer::spawn(db.clone(), embedder.clone(), index.clone(), notify_status);

            let general = settings::load_general(&db.conn());
            let history_limit = Arc::new(AtomicU32::new(general.history_limit));
            let paused = Arc::new(AtomicBool::new(false));
            app.manage(AppState {
                db: db.clone(),
                writer: ClipboardWriter::default(),
                embedder,
                index: index.clone(),
                http: ai::client::http_client(),
                ai_jobs: Default::default(),
                general: std::sync::Mutex::new(general.clone()),
                history_limit: history_limit.clone(),
            });

            let handle = app.handle();
            palette::install_window_behaviour(handle);
            bar::install_window_behaviour(handle);
            bar::apply(handle, &general);
            bar::spawn_watcher(handle.clone());
            context::spawn(handle.clone());
            tray::create(handle, paused.clone())?;
            shortcut::register(handle)?;
            watcher::spawn(Sinks { app: handle.clone(), db, indexer, index, history_limit }, paused);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::search_clips,
            commands::get_clip,
            commands::paste_clip,
            commands::copy_clip,
            commands::paste_text,
            commands::delete_clip,
            commands::hide_palette,
            commands::get_index_status,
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
            commands::media_pip,
            commands::rewrite_selection,
            commands::cancel_rewrite,
            commands::run_file_action,
            commands::copy_paths,
            commands::open_palette,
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
