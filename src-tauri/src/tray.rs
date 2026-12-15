//! System tray icon and menu.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter};

use crate::{palette, shortcut};

pub const OPEN_SETTINGS_EVENT: &str = "open-settings";

pub fn create(app: &AppHandle, paused: Arc<AtomicBool>) -> tauri::Result<()> {
    let open = MenuItem::with_id(
        app,
        "open",
        format!("Open DevClip\t{}", shortcut::TOGGLE_LABEL),
        true,
        None::<&str>,
    )?;
    let settings = MenuItem::with_id(app, "settings", "Settings…", true, None::<&str>)?;
    let pause = CheckMenuItem::with_id(app, "pause", "Pause Capture", true, false, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Quit DevClip", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &settings, &pause, &separator, &quit])?;

    let pause_item = pause.clone();
    let mut builder = TrayIconBuilder::with_id("devclip-tray")
        .tooltip("DevClip — clipboard history")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "open" => palette::show(app),
            "settings" => {
                palette::show(app);
                if let Err(err) = app.emit_to(palette::WINDOW_LABEL, OPEN_SETTINGS_EVENT, ()) {
                    log::warn!("could not open settings: {err}");
                }
            }
            "pause" => {
                // The native check item has already toggled itself.
                let is_paused = pause_item.is_checked().unwrap_or(false);
                paused.store(is_paused, Ordering::Relaxed);
                log::info!("clipboard capture {}", if is_paused { "paused" } else { "resumed" });
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                // Clicking the tray blurs (and so hides) an open palette first,
                // so a toggle here would flicker; always show instead.
                palette::show(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}
