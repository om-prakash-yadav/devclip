//! An on-demand, single-monitor still. The hidden window receives the pixels once.
//! Only an explicit analysis request can send a reviewed crop to Groq.
use crate::{
    ai::{assistant, client, keystore, provider::Provider},
    state::AppState,
};
use std::sync::Arc;
use tauri::{
    ipc::{Channel, Response},
    Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

const LABEL: &str = "screen";
const MODELS: [&str; 2] = ["qwen/qwen3.8-27b", "qwen/qwen3.6-27b"];

fn check(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == LABEL {
        Ok(())
    } else {
        Err("Invalid capture window".into())
    }
}

#[tauri::command]
pub async fn open_screen(window: WebviewWindow) -> Result<(), String> {
    if window.label() != crate::bar::BAR_LABEL {
        return Err("Use the DevClip bar.".into());
    }
    if !cfg!(windows) {
        return Err("Screen capture requires Windows.".into());
    }
    let app = window.app_handle();
    if let Some(existing) = app.get_webview_window(LABEL) {
        return existing.set_focus().map_err(|e| e.to_string());
    }
    let monitor = window
        .current_monitor()
        .map_err(|e| e.to_string())?
        .ok_or("Display unavailable.")?;
    let screen = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()))
        .title("DevClip · Ask screen")
        .visible(false)
        .decorations(false)
        .shadow(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .resizable(false)
        .build()
        .map_err(|e| e.to_string())?;
    if let Err(e) = screen
        .set_position(*monitor.position())
        .and_then(|_| screen.set_size(*monitor.size()))
    {
        let _ = screen.destroy();
        return Err(e.to_string());
    }
    let jobs = app.clone();
    screen.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            if let Some(cancel) = jobs
                .state::<AppState>()
                .ai_jobs
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .remove(LABEL)
            {
                cancel.notify_one();
            }
        }
    });
    Ok(())
}

#[tauri::command]
pub async fn screen_frame(window: WebviewWindow) -> Result<Response, String> {
    check(&window)?;
    if window.is_visible().unwrap_or(true) {
        return Err("Close and capture again.".into());
    }
    // Check this Windows profile before taking any pixels. Never cache the key.
    require_key(keystore::get_key(Provider::Groq)?)?;
    let monitor = window
        .app_handle()
        .get_webview_window(crate::bar::BAR_LABEL)
        .ok_or("Bar unavailable.")?
        .current_monitor()
        .map_err(|e| e.to_string())?
        .ok_or("Display unavailable.")?;
    let (pos, size) = (monitor.position(), monitor.size());
    let mut frame = capture(pos.x, pos.y, size.width, size.height)?;
    // A full-display question should not include the clipboard strip or reminders.
    // Some Windows compositors include layered windows even with affinity set.
    for label in [crate::bar::BAR_LABEL, "clip-preview", "reminder"] {
        let Some(own) = window.app_handle().get_webview_window(label) else {
            continue;
        };
        if !own.is_visible().unwrap_or(false) {
            continue;
        }
        let (Ok(p), Ok(s)) = (own.outer_position(), own.outer_size()) else {
            continue;
        };
        mask(
            &mut frame[8..],
            size.width,
            p.x - pos.x,
            p.y - pos.y,
            s.width,
            s.height,
        );
    }
    Ok(Response::new(frame))
}

fn mask(rgba: &mut [u8], stride: u32, x: i32, y: i32, w: u32, h: u32) {
    let rows = (rgba.len() / 4 / stride as usize) as i32;
    let left = x.clamp(0, stride as i32) as usize;
    let right = x.saturating_add_unsigned(w).clamp(0, stride as i32) as usize;
    for row in y.max(0)..y.saturating_add_unsigned(h).min(rows) {
        let offset = row as usize * stride as usize;
        for pixel in rgba[(offset + left) * 4..(offset + right) * 4].chunks_exact_mut(4) {
            pixel.copy_from_slice(&[20, 25, 35, 255]);
        }
    }
}

#[tauri::command]
pub async fn screen_visible(window: WebviewWindow, show: bool) -> Result<(), String> {
    check(&window)?;
    if show {
        let protect = window
            .state::<AppState>()
            .general_settings()
            .capture_protection;
        window
            .set_content_protected(protect)
            .and_then(|_| window.show())
            .and_then(|_| window.set_focus())
            .map_err(|e| e.to_string())
    } else {
        window.destroy().map_err(|e| e.to_string())
    }
}

#[cfg(not(windows))]
fn capture(_: i32, _: i32, _: u32, _: u32) -> Result<Vec<u8>, String> {
    Err("Requires Windows.".into())
}

#[cfg(windows)]
fn capture(x: i32, y: i32, width: u32, height: u32) -> Result<Vec<u8>, String> {
    use windows::Win32::Graphics::Gdi::*;
    let pixels = width
        .checked_mul(height)
        .filter(|n| *n > 0 && *n <= 40_000_000)
        .ok_or("Unsupported display size.")?;
    let mut info = BITMAPINFO::default();
    info.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
    info.bmiHeader.biWidth = width as i32;
    info.bmiHeader.biHeight = -(height as i32);
    info.bmiHeader.biPlanes = 1;
    info.bmiHeader.biBitCount = 32;
    info.bmiHeader.biCompression = BI_RGB.0;
    let mut bytes = Vec::with_capacity(8 + pixels as usize * 4);
    bytes.extend_from_slice(&width.to_le_bytes());
    bytes.extend_from_slice(&height.to_le_bytes());
    // SAFETY: the top-down 32-bit DIB has exactly width*4 bytes per row.
    // Flush the GDI copy before reading and restore the old bitmap before deletion.
    unsafe {
        let desktop = GetDC(None);
        if desktop.is_invalid() {
            return Err("Display unavailable.".into());
        }
        let memory = CreateCompatibleDC(Some(desktop));
        let mut bits = std::ptr::null_mut();
        if !memory.is_invalid() {
            if let Ok(bitmap) =
                CreateDIBSection(Some(desktop), &info, DIB_RGB_COLORS, &mut bits, None, 0)
            {
                let old = SelectObject(memory, bitmap.into());
                if !old.is_invalid() {
                    if !bits.is_null()
                        && BitBlt(
                            memory,
                            0,
                            0,
                            width as i32,
                            height as i32,
                            Some(desktop),
                            x,
                            y,
                            SRCCOPY | CAPTUREBLT,
                        )
                        .is_ok()
                        && GdiFlush().as_bool()
                    {
                        bytes.extend_from_slice(std::slice::from_raw_parts(
                            bits.cast::<u8>(),
                            pixels as usize * 4,
                        ));
                    }
                    SelectObject(memory, old);
                }
                let _ = DeleteObject(bitmap.into());
            }
            let _ = DeleteDC(memory);
        }
        ReleaseDC(None, desktop);
    }
    if bytes.len() == 8 {
        return Err("Windows could not capture this display.".into());
    }
    for pixel in bytes[8..].chunks_exact_mut(4) {
        pixel.swap(0, 2);
        pixel[3] = 255;
    }
    Ok(bytes)
}

fn model(ids: &[String]) -> Result<String, String> {
    MODELS
        .into_iter()
        .find(|id| ids.iter().any(|s| s == id))
        .map(String::from)
        .ok_or_else(|| {
            "Your Groq account has no supported Qwen vision model. Check model access in Groq."
                .into()
        })
}

fn require_key(key: Option<String>) -> Result<String, String> {
    key.filter(|k| !k.trim().is_empty())
        .ok_or_else(|| "SCREEN_GROQ_SETUP".into())
}

async fn endpoint(http: &reqwest::Client) -> Result<client::Endpoint, String> {
    let key = require_key(keystore::get_key(Provider::Groq)?)?;
    let mut ep = client::Endpoint::new(Provider::Groq, key, MODELS[0].into());
    let ids = client::list_models(http, &ep)
        .await
        .map_err(|e| assistant::friendly_error(e, &ep))?;
    ep.model = model(&ids)?;
    Ok(ep)
}

#[tauri::command]
pub async fn ask_screen(
    window: WebviewWindow,
    image: String,
    question: String,
    output: Channel<String>,
) -> Result<(), String> {
    check(&window)?;
    if !window.is_visible().unwrap_or(false)
        || !image.starts_with("data:image/jpeg;base64,")
        || image.len() > 5_000_000
        || question.trim().is_empty()
        || question.len() > 4096
    {
        return Err("Select a smaller area or shorten your question.".into());
    }
    let state = window.state::<AppState>();
    let cancel = Arc::new(tokio::sync::Notify::new());
    if let Some(old) = state
        .ai_jobs
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .insert(LABEL.into(), cancel.clone())
    {
        old.notify_one();
    }
    let request = async {
        let ep = endpoint(&state.http).await?;
        client::stream_vision(&state.http, &ep, &image, &question, |text| {
            let _ = output.send(text.to_owned());
        })
        .await
        .map_err(|err| match err {
            client::ChatError::Api { status: 413, .. } => {
                "Image too large. Select a smaller area.".into()
            }
            client::ChatError::Api { status: 400, .. } => {
                "Groq rejected this image. Try a smaller selection.".into()
            }
            other => assistant::friendly_error(other, &ep),
        })
    };
    let result = tokio::select! {
        biased;
        _ = cancel.notified() => Err("Stopped".into()),
        res = request => res,
    };
    let mut jobs = state.ai_jobs.lock().unwrap_or_else(|p| p.into_inner());
    if jobs.get(LABEL).is_some_and(|n| Arc::ptr_eq(n, &cancel)) {
        jobs.remove(LABEL);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fresh_profile_requires_setup_before_capture() {
        for key in [None, Some("  ".into())] {
            assert_eq!(require_key(key).unwrap_err(), "SCREEN_GROQ_SETUP");
        }
        assert_eq!(require_key(Some("configured".into())).unwrap(), "configured");
        assert_eq!(model(&[MODELS[1].into()]).unwrap(), MODELS[1]);
    }
    #[test]
    fn masks_only_the_intersection_with_this_display() {
        let mut frame = [0u8; 24];
        mask(&mut frame, 3, -1, 1, 3, 4);
        assert_eq!(&frame[..12], &[0; 12]);
        assert_eq!(&frame[12..20], &[20, 25, 35, 255, 20, 25, 35, 255]);
        assert_eq!(&frame[20..], &[0; 4]);
        let before = frame;
        mask(&mut frame, 3, 5, 0, 10, 2);
        assert_eq!(frame, before);
    }
    #[test]
    fn prefers_current_vision_and_rejects_text_only() {
        assert!(model(&["openai/gpt-oss-120b".into()]).is_err());
        assert_eq!(
            model(&[MODELS[1].into(), MODELS[0].into()]).unwrap(),
            MODELS[0]
        );
    }
    #[tokio::test]
    #[ignore = "Uses the saved Groq key and sends only a generated blue square"]
    async fn groq_image_smoke() {
        use base64::Engine;
        let http = client::http_client();
        let ep = endpoint(&http).await.unwrap();
        let mut jpg = Vec::new();
        let square = image::RgbImage::from_pixel(128, 128, image::Rgb([0, 0, 255]));
        image::codecs::jpeg::JpegEncoder::new(&mut jpg)
            .encode_image(&square)
            .unwrap();
        let data = format!(
            "data:image/jpeg;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(jpg)
        );
        let mut answer = String::new();
        client::stream_vision(
            &http,
            &ep,
            &data,
            "Name the dominant color in one English word.",
            |s| answer.push_str(s),
        )
        .await
        .map_err(|err| assistant::friendly_error(err, &ep))
        .unwrap();
        assert!(answer.to_lowercase().contains("blue"));
    }
}
