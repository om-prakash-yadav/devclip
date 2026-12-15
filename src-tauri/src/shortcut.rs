//! Global hotkey: Cmd+Shift+V (macOS) / Ctrl+Shift+V (Windows, Linux).

use tauri::AppHandle;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

use crate::palette;

#[cfg(target_os = "macos")]
pub const TOGGLE_LABEL: &str = "Cmd+Shift+V";
#[cfg(not(target_os = "macos"))]
pub const TOGGLE_LABEL: &str = "Ctrl+Shift+V";

fn toggle_shortcut() -> Shortcut {
    #[cfg(target_os = "macos")]
    let modifiers = Modifiers::SUPER | Modifiers::SHIFT;
    #[cfg(not(target_os = "macos"))]
    let modifiers = Modifiers::CONTROL | Modifiers::SHIFT;
    Shortcut::new(Some(modifiers), Code::KeyV)
}

/// Installs the global-shortcut plugin and registers the palette hotkey.
/// A hotkey already taken by another app is logged, not fatal: the palette
/// stays reachable from the tray icon.
pub fn register(app: &AppHandle) -> tauri::Result<()> {
    let toggle = toggle_shortcut();
    app.plugin(
        tauri_plugin_global_shortcut::Builder::new()
            .with_handler(move |app, shortcut, event| {
                if shortcut == &toggle && event.state() == ShortcutState::Pressed {
                    palette::toggle(app);
                }
            })
            .build(),
    )?;

    match app.global_shortcut().register(toggle_shortcut()) {
        Ok(()) => log::info!("registered global shortcut {TOGGLE_LABEL}"),
        Err(err) => log::error!("could not register {TOGGLE_LABEL} (in use by another app?): {err}"),
    }
    Ok(())
}
