use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use tokio::sync::Notify;

use crate::ai::embedder::Embedder;
use crate::ai::vector_index::VectorIndex;
use crate::clipboard::writer::ClipboardWriter;
use crate::db::Db;
use crate::settings::GeneralSettings;

/// Shared application state managed by Tauri.
pub struct AppState {
    pub db: Db,
    pub writer: ClipboardWriter,
    pub embedder: Arc<Embedder>,
    pub index: Arc<VectorIndex>,
    /// Shared HTTP client (connection pooling for Groq / local LLM).
    pub http: reqwest::Client,
    /// Running AI requests by id; notifying one cancels it.
    pub ai_jobs: Mutex<HashMap<String, Arc<Notify>>>,
    /// Current general settings (also persisted in SQLite).
    pub general: Mutex<GeneralSettings>,
    /// Mirror of `general.history_limit` read by the clipboard watcher thread.
    pub history_limit: Arc<AtomicU32>,
}

impl AppState {
    pub fn general_settings(&self) -> GeneralSettings {
        self.general.lock().unwrap_or_else(|p| p.into_inner()).clone()
    }

    pub fn set_general_settings(&self, settings: GeneralSettings) {
        self.history_limit.store(settings.history_limit, Ordering::Relaxed);
        *self.general.lock().unwrap_or_else(|p| p.into_inner()) = settings;
    }
}
