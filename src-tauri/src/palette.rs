//! Show / hide behaviour of the frameless command-palette window.

use tauri::{AppHandle, Emitter, Manager, WebviewWindow, WindowEvent};

pub const WINDOW_LABEL: &str = "main";
pub const PALETTE_SHOWN_EVENT: &str = "palette-shown";

#[derive(Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum View { Clipboard, Settings, Events, Focus, Images(Vec<String>) }

enum Start { Idle, Loading(View), Ready }
static START: std::sync::Mutex<Start> = std::sync::Mutex::new(Start::Idle);

fn window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(WINDOW_LABEL)
}

pub fn show(app: &AppHandle) {
    show_view(app, View::Clipboard);
}

pub fn show_view(app: &AppHandle, view: View) {
    let mut state = START.lock().unwrap_or_else(|e| e.into_inner());
    match *state {
        Start::Idle => {
            *state = Start::Loading(view);
            let app = app.clone();
            // Creating WebView2 synchronously inside a window event can deadlock.
            tauri::async_runtime::spawn_blocking(move || {
                let config = app.config().app.windows.iter().find(|w| w.label == WINDOW_LABEL).unwrap();
                if let Err(err) = tauri::WebviewWindowBuilder::from_config(&app, config)
                    .and_then(|builder| builder.build())
                {
                    *START.lock().unwrap_or_else(|e| e.into_inner()) = Start::Idle;
                    log::error!("Could not create palette: {err}");
                }
            });
        }
        Start::Loading(_) => *state = Start::Loading(view),
        Start::Ready => {
            drop(state);
            reveal(app, view);
        }
    }
}

// Wait for the React listener before sending the first destination.
#[tauri::command]
pub fn palette_ready(app: AppHandle, window: WebviewWindow) {
    if window.label() != WINDOW_LABEL { return; }
    let previous = std::mem::replace(&mut *START.lock().unwrap_or_else(|e| e.into_inner()), Start::Ready);
    if let Start::Loading(view) = previous {
        install_window_behaviour(&app);
        crate::theme::apply_glass(&app, crate::theme::current());
        reveal(&app, view);
    }
}

fn reveal(app: &AppHandle, view: View) {
    let Some(window) = window(app) else { return };
    let protect = app.state::<crate::state::AppState>().general_settings().capture_protection;
    if let Err(err) = window.set_content_protected(protect) {
        log::debug!("could not set palette capture protection: {err}");
    }
    if let Err(err) = window.center() {
        log::debug!("could not center palette: {err}");
    }
    // Choose the destination before revealing the WebView. A second event
    // would briefly open the clipboard and start its entrance animation.
    if let Err(err) = app.emit_to(WINDOW_LABEL, PALETTE_SHOWN_EVENT, view) {
        log::warn!("could not notify palette it was shown: {err}");
    }
}

// Called after React commits the destination, including on a cold start.
#[tauri::command]
pub fn present_palette(window: WebviewWindow) {
    if window.label() != WINDOW_LABEL { return; }
    if let Err(err) = window.show() {
        log::error!("could not show palette: {err}");
        return;
    }
    if let Err(err) = window.set_focus() {
        log::warn!("could not focus palette: {err}");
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
    let Some(window) = window(app) else { return show(app) };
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
