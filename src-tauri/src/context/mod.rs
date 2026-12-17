//! Context awareness for the bar: what's selected in File Explorer (to offer
//! file actions) and what's playing (media controls). Each source is polled
//! on its own thread and pushed to the bar as events when it changes.

pub mod explorer;
pub mod file_actions;
pub mod media;
mod pdf;
pub mod rewrite;
pub mod text_selection;

use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use self::explorer::{Explorer, SelectedItem};
use self::media::{MediaCommand, MediaState};
use self::text_selection::{Selection, SelectionInfo};
use crate::bar::BAR_LABEL;

pub const SELECTION_EVENT: &str = "selection-changed";
pub const MEDIA_EVENT: &str = "media-changed";
pub const TEXT_EVENT: &str = "text-selection-changed";

const SELECTION_POLL: Duration = Duration::from_millis(350);
const MEDIA_POLL: Duration = Duration::from_millis(1000);
const TEXT_POLL: Duration = Duration::from_millis(400);

/// `None` = File Explorer isn't the active window.
static SELECTION: Mutex<Option<Vec<SelectedItem>>> = Mutex::new(None);
static MEDIA: Mutex<Option<MediaState>> = Mutex::new(None);
/// The editable text selected in the foreground app.
static TEXT: Mutex<Option<Selection>> = Mutex::new(None);
type MediaRequest = (MediaCommand, tokio::sync::oneshot::Sender<Result<(), String>>);
static MEDIA_TX: OnceLock<Mutex<Sender<MediaRequest>>> = OnceLock::new();

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextSnapshot {
    pub selection: Option<Vec<SelectedItem>>,
    pub media: Option<MediaState>,
    pub text: Option<SelectionInfo>,
}

pub fn snapshot() -> ContextSnapshot {
    ContextSnapshot {
        selection: lock(&SELECTION).clone(),
        media: lock(&MEDIA).clone(),
        text: lock(&TEXT).as_ref().map(Selection::info),
    }
}

/// The current text selection, for a rewrite.
pub fn text_selection() -> Option<Selection> {
    lock(&TEXT).clone()
}

pub async fn media_command(command: MediaCommand) -> Result<(), String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let unavailable = "Media controls are unavailable.";
    lock(MEDIA_TX.get().ok_or(unavailable)?)
        .send((command, tx))
        .map_err(|_| unavailable)?;
    tokio::time::timeout(Duration::from_secs(4), rx)
        .await.map_err(|_| "The player did not respond.")?
        .map_err(|_| unavailable)?
}

pub fn spawn(app: AppHandle) {
    let handle = app.clone();
    let explorer = thread::Builder::new().name("devclip-explorer".into()).spawn(move || {
        let mut explorer = Explorer::new();
        loop {
            thread::sleep(SELECTION_POLL);
            let selection = explorer.foreground_selection();
            let mut current = lock(&SELECTION);
            if *current != selection {
                *current = selection.clone();
                drop(current);
                log::debug!("explorer selection: {:?} item(s)", selection.as_ref().map(Vec::len));
                if let Err(err) = handle.emit_to(BAR_LABEL, SELECTION_EVENT, selection) {
                    log::debug!("could not send selection: {err}");
                }
            }
        }
    });
    if let Err(err) = explorer {
        log::error!("failed to start Explorer selection watcher: {err}");
    }

    let text_app = app.clone();
    let text = thread::Builder::new().name("devclip-text".into()).spawn(move || {
        let Some(reader) = text_selection::Reader::new() else { return };
        let mut sent: Option<SelectionInfo> = None;
        loop {
            thread::sleep(TEXT_POLL);
            // Keep the selection a rewrite is working on.
            if rewrite::is_running() {
                continue;
            }
            let selection = reader.read();
            let info = selection.as_ref().map(Selection::info);
            *lock(&TEXT) = selection;
            if info != sent {
                if let Err(err) = text_app.emit_to(BAR_LABEL, TEXT_EVENT, &info) {
                    log::debug!("could not send text selection: {err}");
                }
                sent = info;
            }
        }
    });
    if let Err(err) = text {
        log::error!("failed to start text selection watcher: {err}");
    }

    let (tx, rx) = mpsc::channel();
    let _ = MEDIA_TX.set(Mutex::new(tx));
    let media = thread::Builder::new().name("devclip-media".into()).spawn(move || {
        let mut media = media::imp::Media::new();
        // What the bar last received, and when.
        let mut sent: Option<MediaState> = None;
        let mut sent_at = Instant::now();
        loop {
            match rx.recv_timeout(MEDIA_POLL) {
                Ok((command, reply)) => {
                    if reply.is_closed() { continue; }
                    let _ = reply.send(media.command(command));
                    thread::sleep(Duration::from_millis(90));
                }
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => break,
            }
            let state = media.state();
            *lock(&MEDIA) = state.clone();
            let elapsed = sent_at.elapsed().as_millis() as u64;
            if media::needs_update(sent.as_ref(), state.as_ref(), elapsed) {
                if let Err(err) = app.emit_to(BAR_LABEL, MEDIA_EVENT, &state) {
                    log::debug!("could not send media state: {err}");
                }
                sent = state;
                sent_at = Instant::now();
            }
        }
    });
    if let Err(err) = media {
        log::error!("failed to start media watcher: {err}");
    }
}
