//! The dockable DevClip bar.
//!
//! The bar window is non-focusable (`WS_EX_NOACTIVATE`): clicking it never
//! steals focus, so File Explorer keeps its selection and the app you were
//! using stays active while you use the bar's actions.

pub mod appbar;
mod fullscreen;

use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Monitor, PhysicalPosition, PhysicalSize, WebviewWindow, WindowEvent};

use self::appbar::Rect;
use crate::palette;
use crate::settings::{BarEdge, BarSize, GeneralSettings};
use crate::state::AppState;

pub const BAR_LABEL: &str = "bar";
pub const BAR_LAYOUT_EVENT: &str = "bar-layout";

const WATCH_INTERVAL: Duration = Duration::from_secs(1);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BarLayout {
    pub edge: BarEdge,
    pub size: BarSize,
}

/// Where the bar is docked right now (physical pixels).
#[derive(Debug, Clone, Copy)]
struct Docked {
    monitor: Rect,
    /// The slot the shell reserved for the bar.
    rect: Rect,
}

static DOCKED: Mutex<Option<Docked>> = Mutex::new(None);
static HIDDEN_FOR_FULLSCREEN: Mutex<bool> = Mutex::new(false);

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

fn window(app: &AppHandle, label: &str) -> Option<WebviewWindow> {
    app.get_webview_window(label)
}

fn monitor_rect(monitor: &Monitor) -> Rect {
    let pos = monitor.position();
    let size = monitor.size();
    Rect { left: pos.x, top: pos.y, right: pos.x + size.width as i32, bottom: pos.y + size.height as i32 }
}

fn pick_monitor(app: &AppHandle, name: Option<&str>) -> Option<Monitor> {
    if let Some(name) = name {
        if let Some(found) = app
            .available_monitors()
            .unwrap_or_default()
            .into_iter()
            .find(|m| m.name().map(String::as_str) == Some(name))
        {
            return Some(found);
        }
        log::info!("monitor {name:?} not found; docking on the primary monitor");
    }
    app.primary_monitor()
        .ok()
        .flatten()
        .or_else(|| app.available_monitors().ok()?.into_iter().next())
}

/// Apply general settings to all windows: capture protection, and the bar's
/// visibility, edge, monitor and size.
pub fn apply(app: &AppHandle, settings: &GeneralSettings) {
    for label in [palette::WINDOW_LABEL, BAR_LABEL] {
        if let Some(win) = window(app, label) {
            if let Err(err) = win.set_content_protected(settings.capture_protection) {
                log::warn!("could not set capture protection on {label}: {err}");
            }
        }
    }

    let Some(bar) = window(app, BAR_LABEL) else {
        log::error!("bar window is missing");
        return;
    };
    if !settings.bar_enabled {
        appbar::undock(&bar);
        *lock(&DOCKED) = None;
        let _ = bar.hide();
        return;
    }
    let Some(monitor) = pick_monitor(app, settings.bar_monitor.as_deref()) else {
        log::error!("no monitor available for the bar");
        return;
    };

    let scale = monitor.scale_factor();
    let thickness = (f64::from(settings.bar_size.thickness(settings.bar_edge)) * scale).round() as i32;
    let monitor_rect = monitor_rect(&monitor);
    let rect = appbar::dock(&bar, settings.bar_edge, monitor_rect, thickness);
    *lock(&DOCKED) = Some(Docked { monitor: monitor_rect, rect });

    *lock(&HIDDEN_FOR_FULLSCREEN) = false;
    if let Err(err) = bar.show() {
        log::warn!("could not show bar: {err}");
    }
    // Position after showing: showing can move the window, and the shell's
    // work-area change after reserving the slot can nudge it too.
    place(&bar, rect);
    let layout = BarLayout { edge: settings.bar_edge, size: settings.bar_size };
    if let Err(err) = app.emit_to(BAR_LABEL, BAR_LAYOUT_EVENT, layout) {
        log::debug!("could not send bar layout: {err}");
    }
}

fn place(bar: &WebviewWindow, rect: Rect) {
    if let Err(err) = bar.set_size(PhysicalSize::new(rect.width().max(1) as u32, rect.height().max(1) as u32)) {
        log::warn!("could not size bar: {err}");
    }
    if let Err(err) = bar.set_position(PhysicalPosition::new(rect.left, rect.top)) {
        log::warn!("could not position bar: {err}");
    }
}

/// True when the bar window sits exactly in its reserved slot.
fn in_slot(bar: &WebviewWindow, rect: Rect) -> bool {
    match (bar.outer_position(), bar.outer_size()) {
        (Ok(pos), Ok(size)) => {
            pos.x == rect.left
                && pos.y == rect.top
                && size.width as i32 == rect.width()
                && size.height as i32 == rect.height()
        }
        _ => true,
    }
}

/// Release the reserved screen space; call on exit.
pub fn shutdown(app: &AppHandle) {
    if let Some(bar) = window(app, BAR_LABEL) {
        appbar::undock(&bar);
    }
}

/// Window behaviour: the bar never closes, and re-docks on DPI changes.
pub fn install_window_behaviour(app: &AppHandle) {
    if let Some(bar) = window(app, BAR_LABEL) {
        let handle = app.clone();
        bar.on_window_event(move |event| match event {
            WindowEvent::CloseRequested { api, .. } => api.prevent_close(),
            WindowEvent::ScaleFactorChanged { .. } => reapply(&handle),
            _ => {}
        });
    }
}

fn reapply(app: &AppHandle) {
    let settings = app.state::<AppState>().general_settings();
    apply(app, &settings);
}

/// Background watcher: re-docks when monitors change, and hides the bar
/// while another app is fullscreen on its monitor.
pub fn spawn_watcher(app: AppHandle) {
    let spawned = thread::Builder::new().name("devclip-bar-watcher".into()).spawn(move || {
        let mut last_fingerprint = monitors_fingerprint(&app);
        loop {
            thread::sleep(WATCH_INTERVAL);
            let fingerprint = monitors_fingerprint(&app);
            if fingerprint != last_fingerprint {
                log::info!("display configuration changed; re-docking the bar");
                last_fingerprint = fingerprint;
                let handle = app.clone();
                let _ = app.run_on_main_thread(move || reapply(&handle));
                continue;
            }
            let Some(docked) = *lock(&DOCKED) else { continue };
            let fullscreen = fullscreen::foreground_fullscreen_on(docked.monitor);
            let mut hidden = lock(&HIDDEN_FOR_FULLSCREEN);
            let Some(bar) = window(&app, BAR_LABEL) else { continue };
            if fullscreen != *hidden {
                *hidden = fullscreen;
                let _ = if fullscreen { bar.hide() } else { bar.show() };
            }
            // Something (the shell, a DPI change, another app) moved the bar
            // out of its reserved slot: put it back.
            if !*hidden && !in_slot(&bar, docked.rect) {
                log::debug!("bar drifted out of its slot; moving it back");
                let _ = app.run_on_main_thread(move || place(&bar, docked.rect));
            }
        }
    });
    if let Err(err) = spawned {
        log::error!("failed to start bar watcher: {err}");
    }
}

fn monitors_fingerprint(app: &AppHandle) -> String {
    app.available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| {
            let r = monitor_rect(m);
            format!("{:?}:{},{},{},{}@{}", m.name(), r.left, r.top, r.right, r.bottom, m.scale_factor())
        })
        .collect::<Vec<_>>()
        .join("|")
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    pub name: Option<String>,
    pub width: u32,
    pub height: u32,
    pub primary: bool,
}

pub fn list_monitors(app: &AppHandle) -> Vec<MonitorInfo> {
    let primary = app.primary_monitor().ok().flatten().and_then(|m| m.name().cloned());
    app.available_monitors()
        .unwrap_or_default()
        .into_iter()
        .map(|m| MonitorInfo {
            primary: m.name().is_some() && m.name() == primary.as_ref(),
            name: m.name().cloned(),
            width: m.size().width,
            height: m.size().height,
        })
        .collect()
}
