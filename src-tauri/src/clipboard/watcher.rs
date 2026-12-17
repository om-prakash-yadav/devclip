//! Background clipboard poller.
//!
//! Runs on its own OS thread so it never blocks the UI or the async runtime.
//! Every failure is logged and the loop continues; the thread never exits.
//!
//! On Windows the clipboard sequence number is checked first, so content is
//! only read (and images decoded) when the clipboard actually changed.

use std::panic::{self, AssertUnwindSafe};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use arboard::Clipboard;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};

use super::{classifier, image, platform, secrets};
use crate::db::queries::{self, NewClip, KIND_FILES, KIND_IMAGE};
use crate::db::Db;

const POLL_INTERVAL: Duration = Duration::from_millis(500);
/// Larger text copies (whole files, minified bundles) are skipped.
const MAX_CLIP_BYTES: usize = 1024 * 1024;

pub const CLIPS_CHANGED_EVENT: &str = "clips-changed";

/// Everything the watcher needs to persist a clip.
pub struct Sinks {
    pub app: AppHandle,
    pub db: Db,
    /// Unpinned clips to keep (from settings; updated live).
    pub history_limit: Arc<AtomicU32>,
}

pub fn spawn(sinks: Sinks, paused: Arc<AtomicBool>) {
    let spawned = thread::Builder::new()
        .name("devclip-clipboard-watcher".into())
        .spawn(move || run(sinks, paused));
    if let Err(err) = spawned {
        log::error!("failed to start clipboard watcher thread: {err}");
    }
}

#[derive(Default)]
struct WatchState {
    clipboard: Option<Clipboard>,
    last_hash: Option<String>,
    last_sequence: Option<u32>,
}

fn run(sinks: Sinks, paused: Arc<AtomicBool>) {
    let mut state = WatchState::default();
    log::info!("clipboard watcher started");

    loop {
        thread::sleep(POLL_INTERVAL);
        if paused.load(Ordering::Relaxed) {
            // Don't capture what was copied while paused once capture resumes.
            state.last_sequence = platform::sequence_number();
            continue;
        }

        let outcome = panic::catch_unwind(AssertUnwindSafe(|| tick(&sinks, &mut state)));
        match outcome {
            Ok(Ok(())) => {}
            Ok(Err(err)) => log::debug!("clipboard poll skipped: {err}"),
            Err(_) => {
                log::error!("clipboard watcher recovered from a panic; resetting clipboard handle");
                state.clipboard = None;
            }
        }
    }
}

/// What was read from the clipboard this tick.
enum Captured {
    Text(String),
    Files(Vec<PathBuf>),
    Image { width: u32, height: u32, rgba: Vec<u8> },
}

fn tick(sinks: &Sinks, state: &mut WatchState) -> Result<(), String> {
    let image_write = match super::writer::IMAGE_WRITE.try_lock() {
        Ok(guard) => guard,
        Err(std::sync::TryLockError::WouldBlock) => return Ok(()),
        Err(std::sync::TryLockError::Poisoned(err)) => err.into_inner(),
    };
    // Cheap change detection where the platform supports it.
    if let Some(sequence) = platform::sequence_number() {
        if state.last_sequence == Some(sequence) || image_write.defer_read(sequence, std::time::Instant::now()) {
            return Ok(());
        }
        state.last_sequence = Some(sequence);
    }
    if platform::is_excluded_from_history() {
        log::debug!("clipboard content asked not to be recorded (e.g. a password manager); skipped");
        return Ok(());
    }

    if state.clipboard.is_none() {
        state.clipboard = Some(Clipboard::new().map_err(|e| format!("open clipboard: {e}"))?);
    }
    let Some(cb) = state.clipboard.as_mut() else {
        return Ok(());
    };

    let captured = match read_clipboard(cb) {
        Ok(Some(captured)) => captured,
        Ok(None) => return Ok(()),
        Err(err) => {
            // Another app may hold the clipboard lock; reopen and retry next tick.
            state.clipboard = None;
            state.last_sequence = None;
            return Err(err);
        }
    };

    drop(image_write);
    let hash = match &captured {
        Captured::Text(text) => sha256_hex(text.as_bytes()),
        Captured::Files(paths) => sha256_hex(files_text(paths).as_bytes()),
        Captured::Image { width, height, rgba } => {
            let mut hasher = Sha256::new();
            hasher.update(width.to_le_bytes());
            hasher.update(height.to_le_bytes());
            hasher.update(rgba);
            hex::encode(hasher.finalize())
        }
    };
    if state.last_hash.as_deref() == Some(hash.as_str()) {
        return Ok(());
    }
    state.last_hash = Some(hash.clone());

    let id = match captured {
        Captured::Text(text) => {
            if text.trim().is_empty() {
                return Ok(());
            }
            if text.len() > MAX_CLIP_BYTES {
                log::info!("skipping oversized clip ({} bytes)", text.len());
                return Ok(());
            }
            let content_type = classifier::classify(&text);
            let is_sensitive = secrets::is_sensitive(&text);
            save(sinks, &NewClip::text(&text, &hash, content_type.as_str(), is_sensitive, now_millis()))?
        }
        Captured::Files(paths) => {
            let content = files_text(&paths);
            save(
                sinks,
                &NewClip {
                    kind: KIND_FILES,
                    ..NewClip::text(&content, &hash, "files", false, now_millis())
                },
            )?
        }
        Captured::Image { width, height, rgba } => {
            let png = image::encode_png(width, height, &rgba)?;
            let (tw, th, thumb_rgba) = image::thumbnail(width, height, &rgba, image::THUMB_MAX_W, image::THUMB_MAX_H);
            let thumb = image::encode_png(tw, th, &thumb_rgba)?;
            let description = format!("Image {width} × {height}");
            save(
                sinks,
                &NewClip {
                    kind: KIND_IMAGE,
                    data: Some(&png),
                    thumb: Some(&thumb),
                    ..NewClip::text(&description, &hash, "image", false, now_millis())
                },
            )?
        }
    };

    if let Err(err) = sinks.app.emit(CLIPS_CHANGED_EVENT, id) {
        log::warn!("failed to notify frontend of new clip: {err}");
    }
    Ok(())
}

/// Text first (most copies carry text, and rich apps add an image rendering
/// of the same selection), then file lists, then images.
fn read_clipboard(cb: &mut Clipboard) -> Result<Option<Captured>, String> {
    match cb.get_text() {
        Ok(text) => return Ok(Some(Captured::Text(text))),
        Err(arboard::Error::ContentNotAvailable) => {}
        Err(err) => return Err(format!("read clipboard text: {err}")),
    }
    match cb.get().file_list() {
        Ok(paths) if !paths.is_empty() => return Ok(Some(Captured::Files(paths))),
        Ok(_) | Err(arboard::Error::ContentNotAvailable) => {}
        Err(err) => log::debug!("could not read file list: {err}"),
    }
    match cb.get_image() {
        Ok(img) => {
            let (width, height) = (img.width as u32, img.height as u32);
            if u64::from(width) * u64::from(height) > image::MAX_IMAGE_PIXELS {
                log::info!("skipping oversized image ({width}×{height})");
                return Ok(None);
            }
            Ok(Some(Captured::Image { width, height, rgba: img.bytes.into_owned() }))
        }
        Err(arboard::Error::ContentNotAvailable) => Ok(None),
        Err(arboard::Error::ClipboardOccupied) => Err("clipboard busy while reading image".into()),
        Err(err) => {
            log::debug!("could not read clipboard image: {err}");
            Ok(None)
        }
    }
}

fn save(sinks: &Sinks, clip: &NewClip<'_>) -> Result<i64, String> {
    let conn = sinks.db.conn();
    let id = queries::upsert_clip(&conn, clip).map_err(|e| format!("save clip: {e}"))?;
    if let Err(err) = queries::prune(&conn, sinks.history_limit.load(Ordering::Relaxed)) {
        log::warn!("failed to prune clip history: {err}");
    }
    log::debug!("captured clip {id} ({}, {})", clip.kind, clip.content_type);
    Ok(id)
}

fn files_text(paths: &[PathBuf]) -> String {
    paths.iter().map(|p| p.display().to_string()).collect::<Vec<_>>().join("\n")
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or_default()
}
