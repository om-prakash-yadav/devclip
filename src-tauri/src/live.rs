use tauri::{Manager, WebviewWindow};

const LABELS: [&str; 2] = ["live-neon-rain", "live-sunfall"];

fn label(id: &str) -> Result<&'static str, String> {
    LABELS
        .into_iter()
        .find(|name| name.strip_prefix("live-") == Some(id))
        .ok_or_else(|| "Unknown live scene".into())
}

pub fn stop(app: &tauri::AppHandle, keep: Option<&str>) -> Result<(), String> {
    for name in LABELS {
        if Some(name) != keep {
            if let Some(w) = app.get_webview_window(name) {
                w.destroy().map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn live_wallpaper(window: WebviewWindow, id: Option<String>) -> Result<(), String> {
    if window.label() != "main" || !cfg!(windows) {
        return Err("Open Wallpaper in DevClip settings on Windows.".into());
    }
    let app = window.app_handle();
    let Some(id) = id else { return stop(app, None) };
    let name = label(&id)?;
    if app.get_webview_window(name).is_some() {
        return Ok(());
    }
    let scene =
        tauri::WebviewWindowBuilder::new(app, name, tauri::WebviewUrl::App("index.html".into()))
            .title("DevClip Live Wallpaper")
            .visible(false)
            .focused(false)
            .focusable(false)
            .skip_taskbar(true)
            .decorations(false)
            .shadow(false)
            .resizable(false)
            .build()
            .map_err(|e| e.to_string())?;
    if let Err(error) = attach(&scene).await.and_then(|_| stop(app, Some(name))) {
        log::warn!("Live wallpaper failed: {error}");
        let _ = scene.destroy();
        return Err(error);
    }
    Ok(())
}

#[cfg(not(windows))]
async fn attach(_: &WebviewWindow) -> Result<(), String> {
    Err("Windows required".into())
}

#[cfg(windows)]
async fn attach(scene: &WebviewWindow) -> Result<(), String> {
    use windows::Win32::{Foundation::*, UI::WindowsAndMessaging::*};
    // A native host needs a thread that pumps Windows messages, not an async worker.
    let (tx, rx) = tokio::sync::oneshot::channel();
    let hwnd = scene.hwnd().map_err(|e| e.to_string())?.0 as usize;
    scene
        .run_on_main_thread(move || {
            let _ = tx.send(attach_native(HWND(hwnd as _)));
        })
        .map_err(|e| e.to_string())?;
    let host = rx.await.map_err(|_| "Desktop setup interrupted")??;
    if let Some(host) = host {
        scene.on_window_event(move |event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                // Close the wrapper after Windows finishes destroying its child.
                unsafe {
                    let handle = HWND(host as _);
                    let mut pid = 0;
                    GetWindowThreadProcessId(handle, Some(&mut pid));
                    if pid == std::process::id() {
                        let _ = PostMessageW(Some(handle), WM_CLOSE, WPARAM(0), LPARAM(0));
                    }
                }
            }
        });
    }
    Ok(())
}

#[cfg(windows)]
fn host_instance() -> Result<windows::Win32::Foundation::HINSTANCE, String> {
    use windows::{
        core::w,
        Win32::{
            Foundation::*, System::LibraryLoader::GetModuleHandleW, UI::WindowsAndMessaging::*,
        },
    };
    unsafe extern "system" fn host_proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
        DefWindowProcW(hwnd, msg, wp, lp)
    }
    // Register a plain class in this process so the host has neither Tao's
    // CS_OWNDC flag nor a dependency on a system control class.
    unsafe {
        let instance = HINSTANCE(GetModuleHandleW(None).map_err(|e| e.to_string())?.0);
        let class = WNDCLASSW {
            hInstance: instance,
            lpszClassName: w!("DevClipWallpaperHost"),
            lpfnWndProc: Some(host_proc),
            ..Default::default()
        };
        if RegisterClassW(&class) == 0 && GetLastError() != ERROR_CLASS_ALREADY_EXISTS {
            return Err(format!(
                "Wallpaper class registration failed: {:?}",
                GetLastError()
            ));
        }
        Ok(instance)
    }
}

#[cfg(windows)]
fn create_host(
    parent: windows::Win32::Foundation::HWND,
    width: i32,
    height: i32,
) -> Result<windows::Win32::Foundation::HWND, String> {
    use windows::{
        core::w,
        Win32::{Foundation::*, UI::WindowsAndMessaging::*},
    };
    let instance = host_instance()?;
    unsafe {
        let wrapper = CreateWindowExW(
            WS_EX_LAYERED | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
            w!("DevClipWallpaperHost"),
            w!("DevClip Wallpaper Host"),
            WS_POPUP | WS_CLIPCHILDREN | WS_CLIPSIBLINGS,
            0,
            0,
            width,
            height,
            None,
            None,
            Some(instance),
            None,
        )
        .map_err(|e| format!("Could not create wallpaper host: {e}"))?;
        if let Err(e) = SetLayeredWindowAttributes(wrapper, COLORREF(0), 255, LWA_ALPHA) {
            let _ = DestroyWindow(wrapper);
            return Err(format!("Could not enable wallpaper compositing: {e}"));
        }
        SetWindowLongW(
            wrapper,
            GWL_STYLE,
            (WS_CHILD | WS_CLIPCHILDREN | WS_CLIPSIBLINGS).0 as i32,
        );
        let _ = SetParent(wrapper, Some(parent));
        if GetParent(wrapper).ok() != Some(parent)
            || GetWindowLongW(wrapper, GWL_EXSTYLE) as u32 & WS_EX_LAYERED.0 == 0
        {
            let _ = DestroyWindow(wrapper);
            return Err("Windows rejected the layered wallpaper host".into());
        }
        Ok(wrapper)
    }
}

#[cfg(all(test, windows))]
#[test]
fn creates_layered_host_twice() {
    use windows::{core::w, Win32::UI::WindowsAndMessaging::*};
    unsafe {
        let parent = CreateWindowExW(
            WINDOW_EX_STYLE::default(),
            w!("DevClipWallpaperHost"),
            None,
            WS_POPUP,
            0,
            0,
            100,
            100,
            None,
            None,
            Some(host_instance().unwrap()),
            None,
        )
        .unwrap();
        for _ in 0..2 {
            let host = create_host(parent, 100, 100).unwrap();
            assert_eq!(GetParent(host).unwrap(), parent);
            DestroyWindow(host).unwrap();
        }
        DestroyWindow(parent).unwrap();
    }
}

#[cfg(windows)]
fn attach_native(hwnd: windows::Win32::Foundation::HWND) -> Result<Option<usize>, String> {
    use windows::{
        core::w,
        Win32::{Foundation::*, UI::WindowsAndMessaging::*},
    };
    let unavailable = "Windows Explorer's wallpaper layer is unavailable. Try a still wallpaper.";
    // Only reveal the window after confirming that Explorer owns its parent.
    // In particular, never fall back to a fullscreen top-level window.
    unsafe {
        let prog = FindWindowW(w!("Progman"), None).map_err(|_| unavailable)?;
        let mut shell_pid = 0;
        GetWindowThreadProcessId(prog, Some(&mut shell_pid));
        let shell_window = |handle| {
            let mut pid = 0;
            GetWindowThreadProcessId(handle, Some(&mut pid));
            pid == shell_pid && pid != 0
        };
        if !shell_window(GetShellWindow()) {
            return Err(unavailable.into());
        }
        let _ = SendMessageTimeoutW(
            prog,
            0x052c,
            WPARAM(0xd),
            LPARAM(1),
            SMTO_ABORTIFHUNG,
            1500,
            None,
        );
        let icons = |parent| FindWindowExW(Some(parent), None, w!("SHELLDLL_DefView"), None);
        let (parent, after) = if let Ok(view) = icons(prog) {
            // Raised desktop on newer Windows 11: icons and wallpaper are siblings.
            FindWindowExW(Some(prog), Some(view), w!("WorkerW"), None)
                .map_err(|_| "Explorer has no wallpaper window behind its icons.")?;
            (prog, view)
        } else {
            // Classic desktop: the WorkerW immediately beneath the icons.
            let mut cursor = None;
            let mut found_icons = false;
            let worker = loop {
                let next =
                    FindWindowExW(None, cursor, w!("WorkerW"), None).map_err(|_| unavailable)?;
                cursor = Some(next);
                if !shell_window(next) {
                    continue;
                }
                if found_icons && icons(next).is_err() {
                    break next;
                }
                found_icons = icons(next).is_ok();
            };
            (worker, HWND_TOP)
        };
        let mut rect = RECT::default();
        GetClientRect(parent, &mut rect).map_err(|_| unavailable)?;
        if rect.right <= 0 || rect.bottom <= 0 {
            return Err(unavailable.into());
        }
        // Tao registers its window class with CS_OWNDC, which Windows explicitly
        // disallows on WS_EX_LAYERED windows. Layer only the native wrapper.
        let host = if parent == prog {
            Some(create_host(parent, rect.right, rect.bottom)?)
        } else {
            None
        };
        let target = host.unwrap_or(parent);
        SetWindowLongW(
            hwnd,
            GWL_STYLE,
            (GetWindowLongW(hwnd, GWL_STYLE) & !(WS_POPUP.0 as i32)) | WS_CHILD.0 as i32,
        );
        // A previously unparented window may return NULL even on success.
        let result = SetParent(hwnd, Some(target));
        if GetParent(hwnd).ok() != Some(target) {
            if let Some(wrapper) = host {
                let _ = DestroyWindow(wrapper);
            }
            return Err(format!(
                "Could not attach wallpaper to Explorer: {result:?}"
            ));
        }
        let flags = SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_SHOWWINDOW;
        let positioned = SetWindowPos(hwnd, Some(HWND_TOP), 0, 0, rect.right, rect.bottom, flags)
            .and_then(|_| {
                if let Some(wrapper) = host {
                    SetWindowPos(wrapper, Some(after), 0, 0, rect.right, rect.bottom, flags)
                } else {
                    Ok(())
                }
            });
        if let Err(e) = positioned {
            if let Some(wrapper) = host {
                let _ = DestroyWindow(wrapper);
            }
            return Err(format!("Could not position wallpaper: {e}"));
        }
        Ok(host.map(|h| h.0 as usize))
    }
}

#[test]
fn scenes_are_local_only() {
    assert_eq!(label("neon-rain").unwrap(), "live-neon-rain");
    assert_eq!(label("sunfall").unwrap(), "live-sunfall");
    for invalid in ["main", "Road", "../index.html", "https://example.com"] {
        assert!(label(invalid).is_err());
    }
}
