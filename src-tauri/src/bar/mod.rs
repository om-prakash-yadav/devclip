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
    pub pet: bool,
    pub companion: crate::settings::Companion,
}

/// Where the bar is docked right now (physical pixels).
#[derive(Debug, Clone, Copy)]
struct Docked {
    monitor: Rect,
    edge: BarEdge,
    scale: f64,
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
    if let Some(preview) = window(app, "clip-preview") {
        let _ = preview.hide();
    }
    for label in [palette::WINDOW_LABEL, BAR_LABEL, "clip-preview"] {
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
    *lock(&DOCKED) = Some(Docked { monitor: monitor_rect, rect, edge: settings.bar_edge, scale });

    *lock(&HIDDEN_FOR_FULLSCREEN) = false;
    // Keep the initial frame in the reserved slot even before Explorer settles.
    place(&bar, rect);
    if let Err(err) = bar.show() {
        log::warn!("could not show bar: {err}");
    }
    // Position after showing: showing can move the window, and the shell's
    // work-area change after reserving the slot can nudge it too.
    place(&bar, rect);
    let layout = BarLayout { edge: settings.bar_edge, size: settings.bar_size, pet: settings.bar_pet, companion: settings.companion };
    if let Err(err) = app.emit_to(BAR_LABEL, BAR_LAYOUT_EVENT, layout) {
        log::debug!("could not send bar layout: {err}");
    }
}

impl Docked {
    fn preview_rect(self, anchor: f64) -> Rect {
        let px = |value: f64| (value * self.scale).round() as i32;
        let m = self.monitor;
        let b = self.rect;
        let width = px(360.).min(m.right - m.left);
        let height = px(276.).min(m.bottom - m.top);
        let along_x = b.left + px(anchor) - width / 2;
        let along_y = b.top + px(anchor) - height / 2;
        let (x, y) = match self.edge {
            BarEdge::Bottom => (along_x, b.top - height),
            BarEdge::Top => (along_x, b.bottom),
            BarEdge::Left => (b.right, along_y),
            BarEdge::Right => (b.left - width, along_y),
        };
        let left = x.clamp(m.left, m.right - width);
        let top = y.clamp(m.top, m.bottom - height);
        Rect { left, top, right: left + width, bottom: top + height }
    }
}

#[tauri::command]
pub fn position_clip_preview(window: WebviewWindow, anchor: Option<f64>) -> crate::error::AppResult<()> {
    if window.label() != "clip-preview" {
        return Ok(());
    }
    let docked = *lock(&DOCKED);
    if let (Some(dock), Some(offset)) = (docked, anchor) {
        if !*lock(&HIDDEN_FOR_FULLSCREEN) && (0.0..100000.0).contains(&offset) {
            let rect = dock.preview_rect(offset);
            window.set_ignore_cursor_events(true)?;
            window.set_position(PhysicalPosition::new(rect.left, rect.top))?;
            window.set_size(PhysicalSize::new((rect.right - rect.left) as u32, (rect.bottom - rect.top) as u32))?;
            window.show()?;
            return Ok(());
        }
    }
    window.hide()?;
    Ok(())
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
        #[cfg(windows)]
        crate::flight::keep_focus(&bar);
        bar.on_window_event(move |event| match event {
            WindowEvent::CloseRequested { api, .. } => api.prevent_close(),
            WindowEvent::ScaleFactorChanged { .. } => reapply(&handle),
            _ => {}
        });
    }
}

#[tauri::command]
pub fn bar_ready(window: WebviewWindow) {
    if window.label() == BAR_LABEL {
        mark_ready(window.app_handle(), WEB_READY);
    }
}

// WebView2 can finish loading before Tauri has installed AppState.
const WEB_READY: u8 = 1;
const NATIVE_READY: u8 = 2;

pub fn native_ready(app: &AppHandle) {
    mark_ready(app, NATIVE_READY);
}

fn mark_ready(app: &AppHandle, flag: u8) {
    use std::sync::atomic::{AtomicU8, Ordering};
    static READY: AtomicU8 = AtomicU8::new(0);
    let previous = READY.fetch_or(flag, Ordering::AcqRel);
    if (previous | flag) == (WEB_READY | NATIVE_READY) && previous & flag == 0 {
        reapply(app);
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
                if fullscreen {
                    if let Some(preview) = window(&app, "clip-preview") {
                        let _ = preview.hide();
                    }
                }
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

#[cfg(test)]
mod preview_tests {
    use super::*;

    #[test]
    fn preview_tracks_scaled_bar_on_secondary_display() {
        let mut dock = Docked {
            monitor: Rect { left: -1920, top: 0, right: 0, bottom: 1080 },
            rect: Rect { left: -1920, top: 1020, right: 0, bottom: 1080 },
            edge: BarEdge::Bottom,
            scale: 1.5,
        };
        let rect = dock.preview_rect(400.);
        assert_eq!((rect.left, rect.top, rect.bottom), (-1590, 606, 1020));
        assert_eq!(dock.preview_rect(30.).left, -1920);
        assert_eq!(dock.preview_rect(1260.).right, 0);
        dock.edge = BarEdge::Top;
        dock.rect.top = 0;
        dock.rect.bottom = 60;
        assert_eq!(dock.preview_rect(30.).top, 60);
        dock.edge = BarEdge::Left;
        dock.rect.right = -1860;
        assert_eq!(dock.preview_rect(30.).left, -1860);
        assert_eq!(dock.preview_rect(30.).top, 0);
        dock.edge = BarEdge::Right;
        dock.rect.left = -60;
        assert_eq!(dock.preview_rect(700.).right, -60);
        assert_eq!(dock.preview_rect(700.).bottom, 1080);
    }
}
