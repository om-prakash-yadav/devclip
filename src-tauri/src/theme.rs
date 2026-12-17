//! The bar follows Windows shell colours. Other windows use the app mode.
//! On other platforms the frontend falls back to prefers-color-scheme.

use serde::Serialize;
use tauri::window::{Effect, EffectsBuilder};
use tauri::{AppHandle, Manager};

pub const THEME_CHANGED_EVENT: &str = "theme-changed";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    Light,
    Dark,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Modes {
    apps: Option<Theme>,
    shell: Option<Theme>,
}

impl Modes {
    pub fn for_window(self, label: &str) -> Option<Theme> {
        if label == crate::bar::BAR_LABEL {
            self.shell.or(self.apps)
        } else {
            self.apps
        }
    }
}

pub fn current() -> Modes {
    imp::current()
}

/// Start watching for both colour preferences.
pub fn spawn_watcher(app: AppHandle) {
    imp::spawn_watcher(app);
}

/// Windows drawn as frosted glass over the desktop. The rewrite overlay is
/// left fully transparent: it highlights text in another app.
const GLASS_WINDOWS: [&str; 2] = ["main", crate::bar::BAR_LABEL];

/// Give the palette and the bar a native blurred backdrop (Acrylic on
/// Windows, vibrancy on macOS) tinted per window. The page draws its glass
/// layers on top, so the desktop behind shows through softly.
pub fn apply_glass(app: &AppHandle, modes: Modes) {
    update_glass(app, modes, None);
}

fn update_glass(app: &AppHandle, modes: Modes, previous: Option<Modes>) {
    for label in GLASS_WINDOWS {
        if previous.is_some_and(|old| old.for_window(label) == modes.for_window(label)) {
            continue;
        }
        let Some(window) = app.get_webview_window(label) else { continue };
        if let Some(theme) = modes.for_window(label) {
            let native = match theme {
                Theme::Light => tauri::Theme::Light,
                Theme::Dark => tauri::Theme::Dark,
            };
            if let Err(err) = window.set_theme(Some(native)) {
                log::debug!("could not set the {label} window theme: {err}");
            }
        }
        #[cfg(windows)]
        {
            if label == "main" {
                imp::round_corners(&window);
                if imp::system_acrylic(&window) {
                    continue;
                }
            }
            if imp::apply_acrylic(&window) {
                continue;
            }
            log::warn!("Native acrylic unavailable on {label}, falling back to blur");
        }
        // System Acrylic adds its own tint and can turn solid when inactive.
        // The AppBar never takes focus. Use blur-behind and tint once in CSS.
        let mut effects = EffectsBuilder::new().effect(if cfg!(target_os = "macos") {
            Effect::HudWindow
        } else {
            Effect::Blur
        });
        if label == "main" {
            effects = effects.radius(14.0);
        }
        if let Err(err) = window.set_effects(effects.build()) {
            log::warn!("could not apply the glass backdrop to the {label} window: {err}");
        }
    }
}

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;
    use std::thread;
    use std::time::Duration;

    use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::{ERROR_SUCCESS, HWND};
    use windows::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND,
    };
    use windows::Win32::System::Registry::{
        RegCloseKey, RegGetValueW, RegNotifyChangeKeyValue, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, KEY_NOTIFY,
        KEY_READ, REG_NOTIFY_CHANGE_LAST_SET, RRF_RT_REG_DWORD,
    };

    use super::{Modes, Theme, THEME_CHANGED_EVENT};

    const SUBKEY: PCWSTR = w!(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize");
    /// Back-off when the key cannot be opened or watched.
    const RETRY_DELAY: Duration = Duration::from_secs(30);

    /// Closes the registry key when dropped.
    struct Key(HKEY);

    impl Drop for Key {
        fn drop(&mut self) {
            // SAFETY: the handle came from RegOpenKeyExW and is closed once.
            unsafe {
                let _ = RegCloseKey(self.0);
            }
        }
    }

    fn open() -> Option<Key> {
        let mut key = HKEY::default();
        // SAFETY: valid constant strings and an out-pointer to a local.
        let status = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, SUBKEY, None, KEY_READ | KEY_NOTIFY, &mut key) };
        (status == ERROR_SUCCESS).then_some(Key(key))
    }

    fn read(key: &Key, name: PCWSTR) -> Option<Theme> {
        let mut data: u32 = 0;
        let mut size = std::mem::size_of::<u32>() as u32;
        // SAFETY: `data` is a DWORD-sized buffer and `size` says so.
        let status = unsafe {
            RegGetValueW(
                key.0,
                PCWSTR::null(),
                name,
                RRF_RT_REG_DWORD,
                None,
                Some(&mut data as *mut u32 as *mut c_void),
                Some(&mut size),
            )
        };
        (status == ERROR_SUCCESS).then_some(if data != 0 { Theme::Light } else { Theme::Dark })
    }

    // Use the same system material as transient Windows 11 flyouts. Older
    // builds reject the attribute and use the per-window fallback below.
    pub fn system_acrylic(window: &WebviewWindow) -> bool {
        use windows::Win32::Graphics::Dwm::{DWMWA_SYSTEMBACKDROP_TYPE, DWMSBT_TRANSIENTWINDOW};
        let Ok(handle) = window.hwnd() else { return false };
        let kind = DWMSBT_TRANSIENTWINDOW;
        // SAFETY: kind is a live DWM_SYSTEMBACKDROP_TYPE of the required size.
        unsafe {
            DwmSetWindowAttribute(
                HWND(handle.0 as _),
                DWMWA_SYSTEMBACKDROP_TYPE,
                std::ptr::from_ref(&kind).cast(),
                std::mem::size_of_val(&kind) as u32,
            ).is_ok()
        }
    }

    // The system backdrop chooses its own opacity on Windows 11. Request
    // per-window Acrylic directly so the unfocused AppBar stays translucent.
    // This API is optional. Resolve it at runtime and check the return value.
    pub fn apply_acrylic(window: &WebviewWindow) -> bool {
        use windows::core::s;
        use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress};

        #[repr(C)]
        struct AccentPolicy {
            state: i32,
            flags: u32,
            tint_abgr: u32,
            animation: u32,
        }
        #[repr(C)]
        struct CompositionData {
            attribute: i32,
            policy: *mut AccentPolicy,
            size: usize,
        }
        type SetAttribute = unsafe extern "system" fn(HWND, *mut CompositionData) -> i32;
        let Ok(handle) = window.hwnd() else { return false };
        let mut policy = AccentPolicy {
            state: 4, // ACCENT_ENABLE_ACRYLICBLURBEHIND
            flags: 0,
            tint_abgr: 0x01000000, // Minimum nonzero alpha. CSS supplies the theme tint.
            animation: 0,
        };
        let mut data = CompositionData {
            attribute: 19, // WCA_ACCENT_POLICY
            policy: &mut policy,
            size: std::mem::size_of::<AccentPolicy>(),
        };
        // SAFETY: user32 is loaded for the lifetime of the window. The
        // function uses the system ABI and both C buffers outlive the call.
        unsafe {
            let Ok(module) = GetModuleHandleW(w!("user32.dll")) else { return false };
            let Some(proc) = GetProcAddress(module, s!("SetWindowCompositionAttribute")) else { return false };
            let set: SetAttribute = std::mem::transmute(proc);
            set(HWND(handle.0 as _), &mut data) != 0
        }
    }

    pub fn round_corners(window: &WebviewWindow) {
        let Ok(hwnd) = window.hwnd() else { return };
        let hwnd = HWND(hwnd.0 as _);
        let pref = DWMWCP_ROUND;
        // SAFETY: the attribute takes a DWM_WINDOW_CORNER_PREFERENCE value
        // of exactly this size. Fails harmlessly before Windows 11.
        let _ = unsafe {
            DwmSetWindowAttribute(
                hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                &pref as *const _ as *const c_void,
                std::mem::size_of_val(&pref) as u32,
            )
        };
    }

    fn modes(key: &Key) -> Modes {
        Modes {
            apps: read(key, w!("AppsUseLightTheme")).or(Some(Theme::Light)),
            shell: read(key, w!("SystemUsesLightTheme")),
        }
    }

    pub fn current() -> Modes {
        open().as_ref().map(modes).unwrap_or(Modes { apps: Some(Theme::Light), shell: None })
    }

    pub fn spawn_watcher(app: AppHandle) {
        let spawned = thread::Builder::new().name("devclip-theme-watcher".into()).spawn(move || {
            let mut last = current();
            loop {
                let Some(key) = open() else {
                    thread::sleep(RETRY_DELAY);
                    continue;
                };
                // Read both values together, including after reconnecting to the key.
                let now = modes(&key);
                if now != last {
                    log::info!("Windows colour modes changed to {now:?}");
                    super::update_glass(&app, now, Some(last));
                    for label in app.webview_windows().keys() {
                        let theme = now.for_window(label);
                        if theme != last.for_window(label) {
                            if let Err(err) = app.emit_to(label.as_str(), THEME_CHANGED_EVENT, theme) {
                                log::debug!("could not notify {label} of theme change: {err}");
                            }
                        }
                    }
                    last = now;
                    // Changes can arrive while applying the native backdrop.
                    continue;
                }
                // SAFETY: `key` stays open for the duration of the call.
                let status = unsafe { RegNotifyChangeKeyValue(key.0, false, REG_NOTIFY_CHANGE_LAST_SET, None, false) };
                if status != ERROR_SUCCESS {
                    log::warn!("could not watch the Windows theme setting: {status:?}");
                    thread::sleep(RETRY_DELAY);
                    continue;
                }
            }
        });
        if let Err(err) = spawned {
            log::error!("could not start the theme watcher: {err}");
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use tauri::AppHandle;

    use super::Modes;

    pub fn current() -> Modes {
        Modes::default()
    }

    pub fn spawn_watcher(_app: AppHandle) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_bar_uses_the_shell_mode() {
        for apps in [Theme::Light, Theme::Dark] {
            for shell in [Theme::Light, Theme::Dark] {
                let modes = Modes { apps: Some(apps), shell: Some(shell) };
                assert_eq!(modes.for_window("bar"), Some(shell));
                for label in ["main", "clip-preview", "rewrite", "reminder", "flight"] {
                    assert_eq!(modes.for_window(label), Some(apps));
                }
            }
        }
    }

    #[test]
    fn missing_shell_preference_uses_app_mode() {
        let modes = Modes { apps: Some(Theme::Dark), shell: None };
        assert_eq!(modes.for_window("bar"), Some(Theme::Dark));
        assert_eq!(Modes::default().for_window("bar"), None);
        assert_eq!(Modes::default().for_window("main"), None);
    }
}
