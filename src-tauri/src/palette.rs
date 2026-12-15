//! Show / hide behaviour of the frameless command-palette window.

use tauri::{AppHandle, Emitter, Manager, WebviewWindow, WindowEvent};

pub const WINDOW_LABEL: &str = "main";
pub const PALETTE_SHOWN_EVENT: &str = "palette-shown";

fn window(app: &AppHandle) -> Option<WebviewWindow> {
    let window = app.get_webview_window(WINDOW_LABEL);
    if window.is_none() {
        log::error!("palette window '{WINDOW_LABEL}' is missing");
    }
    window
}

pub fn show(app: &AppHandle) {
    let Some(window) = window(app) else { return };
    let protect = app.state::<crate::state::AppState>().general_settings().capture_protection;
    if let Err(err) = window.set_content_protected(protect) {
        log::debug!("could not set palette capture protection: {err}");
    }
    if let Err(err) = window.center() {
        log::debug!("could not center palette: {err}");
    }
    if let Err(err) = window.show() {
        log::error!("could not show palette: {err}");
        return;
    }
    if let Err(err) = window.set_focus() {
        log::warn!("could not focus palette: {err}");
    }
    if let Err(err) = app.emit_to(WINDOW_LABEL, PALETTE_SHOWN_EVENT, ()) {
        log::warn!("could not notify palette it was shown: {err}");
    }
}

pub fn hide(app: &AppHandle) {
    if let Some(window) = window(app) {
        if let Err(err) = window.hide() {
            log::warn!("could not hide palette: {err}");
        }
    }
}

pub fn toggle(app: &AppHandle) {
    let Some(window) = window(app) else { return };
    let visible = window.is_visible().unwrap_or(false);
    let focused = window.is_focused().unwrap_or(false);
    if visible && focused {
        hide(app);
    } else {
        show(app);
    }
}

/// Hide when the palette loses focus, and turn the close button / Alt+F4
/// into "hide" so the app keeps running in the tray.
pub fn install_window_behaviour(app: &AppHandle) {
    let Some(window) = window(app) else { return };
    let handle = app.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::Focused(false) => hide(&handle),
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            hide(&handle);
        }
        _ => {}
    });
}
