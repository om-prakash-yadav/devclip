//! Tauri IPC commands exposed to the frontend.
//!
//! Commands are `async` so Tauri runs them on its thread pool rather than
//! the main (UI) thread.

use std::collections::BTreeMap;
use std::collections::HashMap;
use std::thread;
use std::time::Duration;

use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::Notify;

use crate::ai::assistant::{self, AiRequest, StreamEvent};
use crate::ai::client::{self, Endpoint};
use crate::ai::keystore;
use crate::ai::provider::Provider;
use crate::bar::{self, MonitorInfo};
use crate::settings::{self, AiSettings, GeneralSettings};
use base64::Engine;

use crate::ai::embedder::ModelState;
use crate::ai::hybrid::{self, MatchKind};
use crate::clipboard::{secrets, writer};
use crate::db::queries::{self, ClipRow};
use crate::error::{AppError, AppResult};
use crate::palette;
use crate::state::AppState;

const DEFAULT_LIMIT: u32 = 100;
const MAX_LIMIT: u32 = 500;
/// Characters of content loaded per list row (enough for a preview line).
const HEAD_CHARS: u32 = 600;
const PREVIEW_CHARS: usize = 200;
/// Time for focus to return to the previous app before sending Ctrl/Cmd+V.
const PASTE_DELAY: Duration = Duration::from_millis(150);
/// Candidates pulled from each retriever before fusion.
const KEYWORD_CANDIDATES: u32 = 60;
const SEMANTIC_CANDIDATES: usize = 60;
/// Minimum cosine similarity for a semantic-only hit. Tuned on MiniLM-L6:
/// related engineering text scores ~0.3–0.6, unrelated text ~0.0–0.15.
const MIN_SIMILARITY: f32 = 0.25;
/// One- and two-letter queries carry too little meaning to embed usefully.
const MIN_SEMANTIC_QUERY_CHARS: usize = 3;

pub const INDEX_STATUS_EVENT: &str = "index-status";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipSummary {
    pub id: i64,
    /// Single-line preview; secrets are masked.
    pub preview: String,
    pub content_type: String,
    pub is_sensitive: bool,
    pub created_at: i64,
    pub char_count: i64,
    /// How the clip matched the query; `None` when listing recent history.
    pub match_kind: Option<MatchKind>,
    pub pinned: bool,
    /// `text`, `image` or `files`.
    pub kind: String,
    /// `data:image/png;base64,…` preview for image clips.
    pub thumb: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipDetail {
    pub id: i64,
    /// Full content; masked unless `reveal` was requested.
    pub content: String,
    pub content_type: String,
    pub is_sensitive: bool,
    pub created_at: i64,
    pub char_count: usize,
    pub line_count: usize,
    /// True when `content` has had secrets replaced by `[REDACTED:…]`.
    pub redacted: bool,
    /// Kinds of secrets detected, e.g. `["aws_access_key", "jwt"]`.
    pub findings: Vec<String>,
    pub pinned: bool,
    pub kind: String,
    /// Full image as a PNG data URL, for image clips.
    pub image: Option<String>,
}

fn png_data_url(png: &[u8]) -> String {
    format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png))
}

fn to_summary(row: ClipRow, match_kind: Option<MatchKind>) -> ClipSummary {
    let text = if row.is_sensitive { secrets::mask(&row.head) } else { row.head };
    ClipSummary {
        id: row.id,
        preview: one_line_preview(&text, PREVIEW_CHARS),
        content_type: row.content_type,
        is_sensitive: row.is_sensitive,
        created_at: row.created_at,
        char_count: row.char_count,
        match_kind,
        pinned: row.pinned,
        kind: row.kind,
        thumb: row.thumb.as_deref().map(png_data_url),
    }
}

fn one_line_preview(text: &str, max_chars: usize) -> String {
    let mut out = String::with_capacity(max_chars + 1);
    let mut count = 0;
    for word in text.split_whitespace() {
        if count > 0 {
            out.push(' ');
            count += 1;
        }
        for c in word.chars() {
            if count >= max_chars {
                out.push('…');
                return out;
            }
            out.push(c);
            count += 1;
        }
    }
    out
}

/// Hybrid search: FTS5 keyword hits and local-embedding semantic hits,
/// merged with Reciprocal Rank Fusion. Falls back to substring matching when
/// neither retriever finds anything, and to keyword-only search while the
/// embedding model is unavailable (e.g. downloading on first run).
#[tauri::command]
pub async fn search_clips(
    state: State<'_, AppState>,
    query: String,
    limit: Option<u32>,
) -> AppResult<Vec<ClipSummary>> {
    let limit = limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT);
    let needle = query.trim().to_owned();

    if needle.is_empty() {
        let rows = queries::recent(&state.db.conn(), limit, HEAD_CHARS)?;
        return Ok(rows.into_iter().map(|row| to_summary(row, None)).collect());
    }

    // Embedding the query is CPU work: keep it off the async runtime.
    let semantic = if needle.chars().count() >= MIN_SEMANTIC_QUERY_CHARS {
        let embedder = state.embedder.clone();
        let index = state.index.clone();
        let query_text = needle.clone();
        tauri::async_runtime::spawn_blocking(move || {
            embedder
                .embed_query(&query_text)
                .map(|vector| index.search(&vector, SEMANTIC_CANDIDATES, MIN_SIMILARITY))
                .unwrap_or_default()
        })
        .await
        .unwrap_or_else(|err| {
            log::warn!("semantic search task failed: {err}");
            Vec::new()
        })
    } else {
        Vec::new()
    };

    let conn = state.db.conn();
    let keyword_rows = match queries::build_fts_query(&needle) {
        Some(fts) => queries::search_fts(&conn, &fts, KEYWORD_CANDIDATES, HEAD_CHARS).unwrap_or_else(|err| {
            log::warn!("FTS search failed: {err}");
            Vec::new()
        }),
        None => Vec::new(),
    };

    let keyword_ids: Vec<i64> = keyword_rows.iter().map(|row| row.id).collect();
    let fused = hybrid::fuse(&keyword_ids, &semantic, limit as usize);
    if fused.is_empty() {
        let rows = queries::search_like(&conn, &needle, limit, HEAD_CHARS)?;
        return Ok(rows.into_iter().map(|row| to_summary(row, Some(MatchKind::Keyword))).collect());
    }

    // Semantic-only hits were not loaded by the FTS query; fetch them now.
    let mut rows: HashMap<i64, ClipRow> = keyword_rows.into_iter().map(|row| (row.id, row)).collect();
    let missing: Vec<i64> = fused.iter().map(|f| f.id).filter(|id| !rows.contains_key(id)).collect();
    for row in queries::rows_by_ids(&conn, &missing, HEAD_CHARS)? {
        rows.insert(row.id, row);
    }

    // Clips deleted since they were indexed simply drop out here.
    Ok(fused
        .into_iter()
        .filter_map(|f| rows.remove(&f.id).map(|row| to_summary(row, Some(f.kind))))
        .collect())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexStatus {
    pub model_state: ModelState,
    /// Whether the model files are on disk (search works fully offline).
    pub model_cached: bool,
    pub indexed: usize,
    /// Text clips; images and file lists are not indexed.
    pub total: i64,
    pub error: Option<String>,
}

#[tauri::command]
pub async fn get_index_status(state: State<'_, AppState>) -> AppResult<IndexStatus> {
    let total = queries::count_indexable(&state.db.conn())?;
    Ok(IndexStatus {
        model_state: state.embedder.state(),
        model_cached: state.embedder.is_cached(),
        indexed: state.index.len(),
        total,
        error: state.embedder.last_error(),
    })
}

#[tauri::command]
pub async fn get_clip(state: State<'_, AppState>, id: i64, reveal: Option<bool>) -> AppResult<ClipDetail> {
    let clip = queries::get(&state.db.conn(), id)?.ok_or(AppError::NotFound(id))?;
    let findings = if clip.is_sensitive { secrets::scan(&clip.content) } else { Vec::new() };
    let redact = !findings.is_empty() && !reveal.unwrap_or(false);
    let content = if redact { secrets::mask_with(&clip.content, &findings) } else { clip.content };

    Ok(ClipDetail {
        id: clip.id,
        char_count: content.chars().count(),
        line_count: content.lines().count().max(1),
        content,
        content_type: clip.content_type,
        is_sensitive: clip.is_sensitive,
        created_at: clip.created_at,
        redacted: redact,
        findings: secrets::kinds(&findings),
        pinned: clip.pinned,
        image: clip.data.as_deref().filter(|_| clip.kind == queries::KIND_IMAGE).map(png_data_url),
        kind: clip.kind,
    })
}

/// Copy the clip to the system clipboard, hide the palette and paste it into
/// whichever app had focus before the palette opened.
#[tauri::command]
pub async fn paste_clip(app: AppHandle, state: State<'_, AppState>, id: i64) -> AppResult<()> {
    copy_to_clipboard(&state, id)?;
    hide_popups(&app);
    paste_after_hide();
    Ok(())
}

/// Put arbitrary text (e.g. an AI result) on the clipboard and hide the
/// palette; when `paste` is set, also paste it into the previous app.
#[tauri::command]
pub async fn paste_text(app: AppHandle, state: State<'_, AppState>, text: String, paste: bool) -> AppResult<()> {
    state.writer.write_text(&text)?;
    hide_popups(&app);
    if paste {
        paste_after_hide();
    }
    Ok(())
}

fn paste_after_hide() {
    thread::spawn(|| {
        thread::sleep(PASTE_DELAY);
        if let Err(err) = writer::simulate_paste() {
            log::warn!("could not simulate paste keystroke: {err}");
        }
    });
}

/// Copy the clip to the system clipboard and hide the palette, without pasting.
#[tauri::command]
pub async fn copy_clip(app: AppHandle, state: State<'_, AppState>, id: i64) -> AppResult<()> {
    copy_to_clipboard(&state, id)?;
    hide_popups(&app);
    Ok(())
}

#[tauri::command]
pub async fn delete_clip(state: State<'_, AppState>, id: i64) -> AppResult<bool> {
    let deleted = queries::delete(&state.db.conn(), id)?;
    state.index.remove(&[id]);
    Ok(deleted)
}

#[tauri::command]
pub async fn hide_palette(app: AppHandle) -> AppResult<()> {
    palette::hide(&app);
    Ok(())
}

fn copy_to_clipboard(state: &AppState, id: i64) -> AppResult<()> {
    let clip = queries::get(&state.db.conn(), id)?.ok_or(AppError::NotFound(id))?;
    state.writer.write_clip(&clip)
}

/// Hide the palette; focus returns to the previous app.
fn hide_popups(app: &AppHandle) {
    palette::hide(app);
}

// ───────────────────────── Pins, bar & general settings ─────────────────────────

/// Pin or unpin a clip (pinned clips are never pruned); returns the new state.
#[tauri::command]
pub async fn toggle_pin(app: AppHandle, state: State<'_, AppState>, id: i64) -> AppResult<bool> {
    let pinned = queries::toggle_pinned(&state.db.conn(), id)?.ok_or(AppError::NotFound(id))?;
    let _ = app.emit(crate::clipboard::watcher::CLIPS_CHANGED_EVENT, id);
    Ok(pinned)
}

#[tauri::command]
pub async fn list_pinned(state: State<'_, AppState>) -> AppResult<Vec<ClipSummary>> {
    let rows = queries::pinned(&state.db.conn(), HEAD_CHARS)?;
    Ok(rows.into_iter().map(|row| to_summary(row, None)).collect())
}

#[tauri::command]
pub async fn get_general_settings(state: State<'_, AppState>) -> AppResult<GeneralSettings> {
    Ok(state.general_settings())
}

#[tauri::command]
pub async fn save_general_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: GeneralSettings,
) -> AppResult<GeneralSettings> {
    let saved = settings::save_general(&state.db.conn(), &settings).map_err(AppError::Message)?;
    state.set_general_settings(saved.clone());
    // Trim history right away if the limit was lowered.
    let pruned = queries::prune(&state.db.conn(), saved.history_limit)?;
    state.index.remove(&pruned);
    if !pruned.is_empty() {
        let _ = app.emit(crate::clipboard::watcher::CLIPS_CHANGED_EVENT, ());
    }
    // Window changes must run on the main thread.
    let handle = app.clone();
    let to_apply = saved.clone();
    app.run_on_main_thread(move || bar::apply(&handle, &to_apply))?;
    Ok(saved)
}

#[tauri::command]
pub async fn list_monitors(app: AppHandle) -> AppResult<Vec<MonitorInfo>> {
    Ok(bar::list_monitors(&app))
}

/// Open the palette, optionally straight into Settings (used by the bar).
#[tauri::command]
pub async fn open_palette(app: AppHandle, settings: Option<bool>) -> AppResult<()> {
    palette::show(&app);
    if settings.unwrap_or(false) {
        let _ = app.emit_to(palette::WINDOW_LABEL, crate::tray::OPEN_SETTINGS_EVENT, ());
    }
    Ok(())
}

// ───────────────────────── Bar context: Explorer selection & media ─────────────────────────

/// Current Explorer selection and now-playing state, for the bar's first render.
#[tauri::command]
pub async fn get_bar_context() -> AppResult<crate::context::ContextSnapshot> {
    Ok(crate::context::snapshot())
}

#[tauri::command]
pub async fn media_control(command: crate::context::media::MediaCommand) -> AppResult<()> {
    crate::context::media_command(command);
    Ok(())
}

/// Rewrite the text selected in the foreground app with AI and paste the
/// result over it.
#[tauri::command]
pub async fn rewrite_selection(app: AppHandle) -> AppResult<crate::context::rewrite::Outcome> {
    let selection = crate::context::text_selection();
    crate::context::rewrite::run(app, selection).await.map_err(AppError::Message)
}

#[tauri::command]
pub async fn cancel_rewrite() -> AppResult<()> {
    crate::context::rewrite::cancel();
    Ok(())
}

/// Pop the video playing in a browser out into picture-in-picture.
#[tauri::command]
pub async fn media_pip() -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(crate::context::open_pip)
        .await
        .map_err(|e| AppError::Message(format!("picture-in-picture failed: {e}")))?
        .map_err(AppError::Message)
}

/// Run a quick action on files selected in Explorer. Runs off the async
/// runtime: image decoding and zipping are CPU/IO heavy.
#[tauri::command]
pub async fn run_file_action(
    action: crate::context::file_actions::FileAction,
    paths: Vec<String>,
) -> AppResult<crate::context::file_actions::ActionOutcome> {
    let paths: Vec<std::path::PathBuf> = paths.into_iter().map(Into::into).collect();
    tauri::async_runtime::spawn_blocking(move || crate::context::file_actions::run(action, &paths))
        .await
        .map_err(|e| AppError::Message(format!("action failed: {e}")))?
        .map_err(AppError::Message)
}

/// Copy the selected files' full paths, one per line.
#[tauri::command]
pub async fn copy_paths(state: State<'_, AppState>, paths: Vec<String>) -> AppResult<()> {
    if paths.is_empty() {
        return Err(AppError::Message("Nothing selected".into()));
    }
    state.writer.write_text(&paths.join("\r\n"))
}

// ───────────────────────── AI settings & actions ─────────────────────────

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiSettingsView {
    pub settings: AiSettings,
    /// Which providers have a key stored. Keys themselves never reach the UI.
    pub keys: BTreeMap<Provider, bool>,
    pub keychain_error: Option<String>,
}

#[tauri::command]
pub async fn get_ai_settings(state: State<'_, AppState>) -> AppResult<AiSettingsView> {
    let settings = settings::load_ai(&state.db.conn());
    let mut keys = BTreeMap::new();
    let mut keychain_error = None;
    for provider in Provider::ALL {
        match keystore::get_key(provider) {
            Ok(key) => {
                keys.insert(provider, key.is_some());
            }
            Err(err) => {
                keys.insert(provider, false);
                keychain_error.get_or_insert(err);
            }
        }
    }
    Ok(AiSettingsView { settings, keys, keychain_error })
}

#[tauri::command]
pub async fn save_ai_settings(state: State<'_, AppState>, settings: AiSettings) -> AppResult<AiSettings> {
    settings::save_ai(&state.db.conn(), &settings).map_err(AppError::Message)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeySaved {
    /// Clips containing the key that were purged from history.
    pub removed_clips: usize,
}

/// Store a provider's key in the OS keychain. Copying the key to paste it
/// here also put it in clipboard history, so any clip containing it is deleted.
#[tauri::command]
pub async fn set_api_key(
    app: AppHandle,
    state: State<'_, AppState>,
    provider: Provider,
    key: String,
) -> AppResult<KeySaved> {
    keystore::set_key(provider, &key).map_err(AppError::Message)?;
    let removed = queries::delete_containing(&state.db.conn(), key.trim())?;
    state.index.remove(&removed);
    if !removed.is_empty() {
        log::info!("purged {} clip(s) containing the saved API key", removed.len());
        let _ = app.emit(crate::clipboard::watcher::CLIPS_CHANGED_EVENT, ());
    }
    Ok(KeySaved { removed_clips: removed.len() })
}

#[tauri::command]
pub async fn delete_api_key(provider: Provider) -> AppResult<()> {
    keystore::delete_key(provider).map_err(AppError::Message)
}

/// Check a provider's key and list the models it can use.
#[tauri::command]
pub async fn test_ai_provider(state: State<'_, AppState>, provider: Provider) -> AppResult<Vec<String>> {
    let saved = settings::load_ai(&state.db.conn());
    let key = keystore::get_key(provider)
        .map_err(AppError::Message)?
        .ok_or_else(|| AppError::Message(format!("Save your {} API key first", provider.label())))?;
    let endpoint = Endpoint::new(provider, key, saved.model(provider));
    client::list_models(&state.http, &endpoint)
        .await
        .map_err(|err| AppError::Message(assistant::friendly_error(err, &endpoint)))
}

/// Start an AI action; results arrive as `ai-stream` events tagged with the request id.
#[tauri::command]
pub async fn run_ai_action(app: AppHandle, state: State<'_, AppState>, request: AiRequest) -> AppResult<()> {
    let request_id = request.request_id.clone();
    let cancel = Arc::new(Notify::new());
    lock_jobs(&state).insert(request_id.clone(), cancel.clone());

    tauri::async_runtime::spawn(async move {
        tokio::select! {
            _ = cancel.notified() => {
                assistant::emit(&app, StreamEvent::Cancelled { request_id: request_id.clone() });
            }
            _ = assistant::run(app.clone(), request) => {}
        }
        lock_jobs(&app.state::<AppState>()).remove(&request_id);
    });
    Ok(())
}

#[tauri::command]
pub async fn cancel_ai_action(state: State<'_, AppState>, request_id: String) -> AppResult<()> {
    if let Some(cancel) = lock_jobs(&state).remove(&request_id) {
        // notify_one stores a permit, so this works even before the task starts waiting.
        cancel.notify_one();
    }
    Ok(())
}

fn lock_jobs(state: &AppState) -> std::sync::MutexGuard<'_, HashMap<String, Arc<Notify>>> {
    state.ai_jobs.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

#[cfg(test)]
mod tests {
    use super::one_line_preview;

    #[test]
    fn preview_collapses_whitespace_and_truncates() {
        assert_eq!(one_line_preview("fn main() {\n    run();\n}", 100), "fn main() { run(); }");
        assert_eq!(one_line_preview("abcdef", 3), "abc…");
        assert_eq!(one_line_preview("   ", 10), "");
    }
}
