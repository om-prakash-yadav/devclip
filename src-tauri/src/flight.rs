//! One-click paste from the non-activating bar. Only the bar can initiate it.
use crate::{
    commands::copy_to_clipboard,
    error::{AppError, AppResult},
    state::AppState,
};
use tauri::{Manager, WebviewWindow};

#[cfg(windows)]
static PREVIOUS: std::sync::Mutex<Option<(isize, std::time::Instant)>> =
    std::sync::Mutex::new(None);

#[cfg(windows)]
pub fn keep_focus(bar: &WebviewWindow) {
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
    use windows::Win32::UI::WindowsAndMessaging::{MA_NOACTIVATE, WM_ACTIVATE, WM_MOUSEACTIVATE};
    unsafe extern "system" fn hook(
        hwnd: HWND,
        msg: u32,
        wp: WPARAM,
        lp: LPARAM,
        _: usize,
        _: usize,
    ) -> LRESULT {
        if msg == WM_MOUSEACTIVATE {
            return LRESULT(MA_NOACTIVATE as isize);
        }
        // Some WebView2 hosts activate programmatically despite WS_EX_NOACTIVATE.
        // WM_ACTIVATE identifies the exact window displaced by the bar.
        if msg == WM_ACTIVATE {
            if let Ok(mut prev) = PREVIOUS.lock() {
                *prev =
                    (wp.0 & 0xffff != 0 && lp.0 != 0).then(|| (lp.0, std::time::Instant::now()));
            }
        }
        unsafe { DefSubclassProc(hwnd, msg, wp, lp) }
    }
    if let Ok(hwnd) = bar.hwnd() {
        // SAFETY: installed on the bar's UI thread with a static callback.
        unsafe {
            let _ = SetWindowSubclass(HWND(hwnd.0 as _), Some(hook), 0x4456, 0);
        }
    }
}

#[cfg(windows)]
fn target_window(bar: isize) -> isize {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, SetForegroundWindow};
    // SAFETY: restore only the window displaced by this specific bar click.
    let current = unsafe { GetForegroundWindow() }.0 as isize;
    if current != bar {
        return current;
    }
    let Some((previous, at)) = PREVIOUS.lock().ok().and_then(|mut p| p.take()) else {
        return 0;
    };
    if at.elapsed().as_millis() > 750 {
        return 0;
    }
    if unsafe { SetForegroundWindow(HWND(previous as _)) }.as_bool() {
        previous
    } else {
        0
    }
}

#[tauri::command]
pub async fn bar_paste(
    window: WebviewWindow,
    id: i64,
    origin: [i32; 2],
    label: String,
    motion: bool,
) -> AppResult<bool> {
    if window.label() != "bar" {
        return Err(AppError::Message("Only available from the bar".into()));
    }
    let app = window.app_handle().clone();
    #[cfg(windows)]
    {
        use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
        // SAFETY: only recording the foreground handle, never taking focus.
        let foreground = target_window(window.hwnd()?.0 as isize);
        let pos = window.outer_position()?;
        let start = [pos.x + origin[0], pos.y + origin[1]];
        tauri::async_runtime::spawn_blocking(move || {
            use crate::context::text_selection::Reader;
            thread_local! { static READER: Option<Reader> = Reader::new(); }
            let state = app.state::<AppState>();
            READER.with(|reader| {
                let target = reader.as_ref().and_then(|r| r.paste_target(foreground));
                log::debug!(
                    "bar paste: field={}, animation={}",
                    target.is_some(),
                    target.as_ref().is_some_and(|t| t.point.is_some())
                );
                let (Some(reader), Some(target)) = (reader, target) else {
                    copy_to_clipboard(&state, id)?;
                    return Ok(false);
                };
                if let (true, Some(end)) = (motion, target.point) {
                    play(&app, start, end, label);
                }
                let image_sequence = copy_to_clipboard(&state, id)?;
                if image_sequence.is_some() {
                    // Let Windows clipboard listeners finish their initial reads.
                    std::thread::sleep(std::time::Duration::from_millis(60));
                }
                let focused = reader.still_focused(foreground, &target);
                if image_sequence.is_some() && image_sequence != crate::clipboard::platform::sequence_number() {
                    return Err(AppError::Message("Clipboard changed before paste. Select the image again.".into()));
                }
                if !focused || unsafe { GetForegroundWindow() }.0 as isize != foreground {
                    return Ok(false);
                }
                crate::clipboard::writer::simulate_paste().map_err(AppError::Message)?;
                Ok(true)
            })
        })
        .await
        .map_err(|e| AppError::Message(e.to_string()))?
    }
    #[cfg(not(windows))]
    {
        let _ = (origin, label, motion);
        copy_to_clipboard(&app.state::<AppState>(), id)?;
        Ok(false)
    }
}

#[cfg(windows)]
fn play(app: &tauri::AppHandle, start: [i32; 2], end: [i32; 2], label: String) {
    use std::sync::{
        atomic::{AtomicU64, Ordering},
        mpsc,
    };
    use std::time::Duration;
    use tauri::{Emitter, Listener, PhysicalPosition, PhysicalSize};

    static NEXT: AtomicU64 = AtomicU64::new(0);
    let Some(win) = app.get_webview_window("flight") else {
        return;
    };
    let dx = start[0].abs_diff(end[0]);
    let dy = start[1].abs_diff(end[1]);
    if dx > 8000 || dy > 5000 || dx + dy < 40 {
        return;
    }
    let pad = 240;
    let x = start[0].min(end[0]) - pad;
    let y = start[1].min(end[1]) - pad;
    if win.set_ignore_cursor_events(true).is_err()
        || win.set_position(PhysicalPosition::new(x, y)).is_err()
        || win.set_size(PhysicalSize::new(dx + 480, dy + 480)).is_err()
    {
        return;
    }
    let _ = win.set_content_protected(
        app.state::<AppState>()
            .general_settings()
            .capture_protection,
    );
    let token = NEXT.fetch_add(1, Ordering::Relaxed);
    let done = format!("flight-landed-{token}");
    let (tx, rx) = mpsc::channel();
    let listener = app.once(done.clone(), move |_| {
        let _ = tx.send(());
    });
    let payload = serde_json::json!({
        "from": [start[0] - x, start[1] - y], "to": [end[0] - x, end[1] - y],
        "label": label.chars().take(26).collect::<String>(), "done": done,
    });
    if win.show().is_ok() && app.emit_to("flight", "clip-flight", payload).is_ok() {
        let _ = rx.recv_timeout(Duration::from_millis(850));
    }
    app.unlisten(listener);
    // The impact ring finishes after the paste. A later flight owns its own hide.
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(215)).await;
        if NEXT.load(Ordering::Relaxed) == token + 1 {
            let _ = win.hide();
        }
    });
}
