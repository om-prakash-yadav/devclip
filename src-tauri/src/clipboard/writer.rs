//! Writing clips back to the system clipboard and simulating a paste.

use std::borrow::Cow;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use arboard::{Clipboard, ImageData};

use super::image;
use crate::db::queries::{Clip, KIND_FILES, KIND_IMAGE};
use enigo::{Direction, Enigo, Key, Keyboard, Settings};

use crate::error::{AppError, AppResult};

// Reading an image through arboard keeps the Windows clipboard open while
// decoding it. Give the paste target first access, including the palette's
// 150 ms focus restoration delay. A new external copy bypasses the delay.
pub(super) struct ImageWrite {
    recent: Option<(u32, Instant)>,
}

impl ImageWrite {
    pub(super) fn defer_read(&self, sequence: u32, now: Instant) -> bool {
        self.recent.is_some_and(|(written, at)| {
            sequence == written && now.duration_since(at) < Duration::from_millis(450)
        })
    }
}

pub(super) static IMAGE_WRITE: Mutex<ImageWrite> = Mutex::new(ImageWrite { recent: None });

fn retry_busy_image(
    mut write: impl FnMut() -> Result<(), arboard::Error>,
    mut wait: impl FnMut(Duration),
) -> Result<(), arboard::Error> {
    for delay in [20, 45, 90, 150] {
        match write() {
            Err(arboard::Error::ClipboardOccupied) => wait(Duration::from_millis(delay)),
            result => return result,
        }
    }
    write()
}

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
    /// Returns the Windows sequence for image writes so delayed pastes can
    /// detect when another application has replaced the image.
    pub fn write_clip(&self, clip: &Clip) -> AppResult<Option<u32>> {
        match clip.kind.as_str() {
            KIND_IMAGE => {
                let png = clip.data.as_deref().ok_or_else(|| AppError::Clipboard("image data missing".into()))?;
                let mut sequence = None;
                self.with_clipboard(|cb| {
                    let mut guard = IMAGE_WRITE.lock().unwrap_or_else(|e| e.into_inner());
                    retry_busy_image(
                        || {
                            let (width, height, rgba) = image::decode_png(png)
                                .map_err(|_| arboard::Error::ConversionFailure)?;
                            cb.set_image(ImageData {
                                width: width as usize,
                                height: height as usize,
                                bytes: Cow::Owned(rgba),
                            })
                        },
                        std::thread::sleep,
                    )?;
                    sequence = super::platform::sequence_number();
                    guard.recent = sequence.map(|seq| (seq, Instant::now()));
                    Ok(())
                })?;
                Ok(sequence)
            }
            KIND_FILES => {
                let paths: Vec<PathBuf> = clip.content.lines().filter(|l| !l.is_empty()).map(PathBuf::from).collect();
                self.with_clipboard(move |cb| cb.set().file_list(&paths)).map(|_| None)
            }
            _ => self.write_text(&clip.content).map(|_| None),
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn image_read_deferral_only_applies_to_the_just_written_image() {
        let now = Instant::now();
        let write = ImageWrite { recent: Some((91, now)) };
        assert!(write.defer_read(91, now + Duration::from_millis(150)));
        assert!(!write.defer_read(92, now));
        assert!(!write.defer_read(91, now + Duration::from_millis(450)));
    }

    #[test]
    fn image_retry_stops_at_first_success() {
        let mut attempts = 0;
        let mut waits = Vec::new();
        let result = retry_busy_image(|| {
            attempts += 1;
            if attempts < 3 { Err(arboard::Error::ClipboardOccupied) } else { Ok(()) }
        }, |delay| waits.push(delay.as_millis()));
        assert!(result.is_ok());
        assert_eq!(attempts, 3);
        assert_eq!(waits, [20, 45]);
    }

    #[test]
    fn image_retry_is_bounded_and_skips_permanent_errors() {
        let mut waits = 0;
        let result = retry_busy_image(|| Err(arboard::Error::ClipboardOccupied), |_| waits += 1);
        assert!(matches!(result, Err(arboard::Error::ClipboardOccupied)));
        assert_eq!(waits, 4);
        let result = retry_busy_image(|| Err(arboard::Error::ConversionFailure), |_| panic!("unexpected retry"));
        assert!(matches!(result, Err(arboard::Error::ConversionFailure)));
    }
}
