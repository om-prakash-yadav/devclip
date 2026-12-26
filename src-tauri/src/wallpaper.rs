//! Only the settings window can apply a bundled photograph or illustration.
use tauri::Manager;

fn asset_path(id: &str) -> Result<String, String> {
    match id {
        "Road" | "SeaSunset" | "ColdWarm" | "Acrylic" | "LightWaves" | "Endless-shapes"
        | "Dark_Ivy" | "adwaita-night" | "Symbolics-2" => Ok(format!("wallpapers/{id}.jpg")),
        _ => Err("Unknown wallpaper".into()),
    }
}

#[tauri::command]
pub async fn set_wallpaper(window: tauri::WebviewWindow, id: String) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Open Wallpaper in Settings to change your desktop.".into());
    }
    let key = asset_path(&id)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let asset = app
            .asset_resolver()
            .get(key.clone())
            .filter(|a| a.bytes.starts_with(&[0xff, 0xd8, 0xff]))
            .ok_or("Wallpaper unavailable. Rebuild the frontend assets.")?;
        let path = app
            .path()
            .app_local_data_dir()
            .map_err(|e| e.to_string())?
            .join(key);
        std::fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
        std::fs::write(&path, asset.bytes).map_err(|e| e.to_string())?;
        apply(&path)?;
        crate::live::stop(&app, None)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(windows)]
fn apply(path: &std::path::Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows::Win32::UI::WindowsAndMessaging::{
        SystemParametersInfoW, SPIF_SENDCHANGE, SPIF_UPDATEINIFILE, SPI_SETDESKWALLPAPER,
    };
    let mut wide: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    // SPI_SETDESKWALLPAPER reads this NUL-terminated file path synchronously.
    unsafe {
        SystemParametersInfoW(
            SPI_SETDESKWALLPAPER,
            0,
            Some(wide.as_mut_ptr().cast()),
            SPIF_UPDATEINIFILE | SPIF_SENDCHANGE,
        )
    }
    .map_err(|e| format!("Windows could not set the wallpaper. {e}"))
}

#[cfg(not(windows))]
fn apply(_: &std::path::Path) -> Result<(), String> {
    Err("Wallpaper changes require Windows.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restrict_assets_to_gallery() {
        assert_eq!(asset_path("SeaSunset").unwrap(), "wallpapers/SeaSunset.jpg");
        for input in [
            "",
            "../Road",
            "Road.jpg",
            "C:\\photo",
            "https://example.org/x",
        ] {
            assert!(asset_path(input).is_err());
        }
    }
}
