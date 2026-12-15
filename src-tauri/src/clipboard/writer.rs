//! Writing clips back to the system clipboard and simulating a paste.

use std::borrow::Cow;
use std::path::PathBuf;
use std::sync::Mutex;

use arboard::{Clipboard, ImageData};

use super::image;
use crate::db::queries::{Clip, KIND_FILES, KIND_IMAGE};
use enigo::{Direction, Enigo, Key, Keyboard, Settings};

use crate::error::{AppError, AppResult};

/// Keeps one clipboard handle alive. On Linux/X11 the process must stay the
/// selection owner for pasted content to remain available, so the handle is
/// stored instead of being dropped after each write.
#[derive(Default)]
pub struct ClipboardWriter(Mutex<Option<Clipboard>>);

impl ClipboardWriter {
    pub fn write_text(&self, text: &str) -> AppResult<()> {
        let text = text.to_owned();
        self.with_clipboard(move |cb| cb.set_text(text))
    }

    /// Write text that DevClip's and Windows' clipboard history skip (used
    /// for temporary clipboard use, such as pasting a rewrite).
    pub fn write_text_unrecorded(&self, text: &str) -> AppResult<()> {
        let text = text.to_owned();
        self.with_clipboard(move |cb| {
            #[cfg(windows)]
            {
                use arboard::SetExtWindows;
                cb.set().exclude_from_monitoring().exclude_from_history().exclude_from_cloud().text(text)
            }
            #[cfg(not(windows))]
            cb.set_text(text)
        })
    }

    /// The clipboard's text, if it holds text.
    pub fn read_text(&self) -> Option<String> {
        let mut guard = self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if guard.is_none() {
            *guard = Clipboard::new().ok();
        }
        guard.as_mut()?.get_text().ok()
    }

    /// Restore a stored clip in its original form (text, image or file list).
    pub fn write_clip(&self, clip: &Clip) -> AppResult<()> {
        match clip.kind.as_str() {
            KIND_IMAGE => {
                let png = clip.data.as_deref().ok_or_else(|| AppError::Clipboard("image data missing".into()))?;
                let (width, height, rgba) = image::decode_png(png).map_err(AppError::Clipboard)?;
                self.with_clipboard(move |cb| {
                    cb.set_image(ImageData { width: width as usize, height: height as usize, bytes: Cow::Owned(rgba) })
                })
            }
            KIND_FILES => {
                let paths: Vec<PathBuf> = clip.content.lines().filter(|l| !l.is_empty()).map(PathBuf::from).collect();
                self.with_clipboard(move |cb| cb.set().file_list(&paths))
            }
            _ => self.write_text(&clip.content),
        }
    }

    fn with_clipboard(&self, write: impl FnOnce(&mut Clipboard) -> Result<(), arboard::Error>) -> AppResult<()> {
        let mut guard = self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if guard.is_none() {
            *guard = Some(Clipboard::new().map_err(|e| AppError::Clipboard(e.to_string()))?);
        }
        let Some(clipboard) = guard.as_mut() else {
            return Err(AppError::Clipboard("clipboard unavailable".into()));
        };
        if let Err(err) = write(clipboard) {
            *guard = None;
            return Err(AppError::Clipboard(err.to_string()));
        }
        Ok(())
    }
}

/// Send the platform paste chord (Cmd+V / Ctrl+V) to the focused app.
/// On macOS this requires Accessibility permission for DevClip.
pub fn simulate_paste() -> Result<(), String> {
    let mut enigo = Enigo::new(&Settings::default()).map_err(|e| e.to_string())?;
    #[cfg(target_os = "macos")]
    let modifier = Key::Meta;
    #[cfg(not(target_os = "macos"))]
    let modifier = Key::Control;

    enigo.key(modifier, Direction::Press).map_err(|e| e.to_string())?;
    let result = enigo.key(Key::Unicode('v'), Direction::Click);
    // Always release the modifier, even if the click failed.
    let released = enigo.key(modifier, Direction::Release);
    result.map_err(|e| e.to_string())?;
    released.map_err(|e| e.to_string())
}
