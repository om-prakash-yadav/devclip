//! Reads the files selected in the active File Explorer window via the
//! Shell COM interfaces (IShellWindows → IShellBrowser → IFolderView2).

use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectedItem {
    pub path: String,
    pub name: String,
    /// Lower-case extension without the dot; empty for folders.
    pub ext: String,
    pub is_dir: bool,
}

impl SelectedItem {
    pub fn from_path(path: String) -> Self {
        let p = std::path::Path::new(&path);
        let is_dir = p.is_dir();
        let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| path.clone());
        let ext = if is_dir {
            String::new()
        } else {
            p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
        };
        Self { path, name, ext, is_dir }
    }
}

/// Selection is capped so a "select all" in a huge folder stays cheap.
pub const MAX_SELECTION: u32 = 500;

#[cfg(windows)]
mod imp {
    use windows::core::{w, Interface};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, IServiceProvider, CLSCTX_LOCAL_SERVER, COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::System::Variant::VARIANT;
    use windows::Win32::UI::Shell::{
        IFolderView2, IShellBrowser, IShellWindows, ShellWindows, SIGDN_FILESYSPATH, SID_STopLevelBrowser,
    };
    use windows::Win32::UI::WindowsAndMessaging::{FindWindowExW, GetAncestor, GetClassNameW, GetForegroundWindow, IsWindowVisible, GA_ROOT};

    use super::{SelectedItem, MAX_SELECTION};

    /// Per-thread COM state; create on the thread that polls.
    pub struct Explorer {
        windows: Option<IShellWindows>,
    }

    impl Explorer {
        pub fn new() -> Self {
            // SAFETY: initialising COM for this (dedicated) thread.
            let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
            if hr.is_err() {
                log::warn!("COM init for Explorer selection failed: {hr:?}");
            }
            Self { windows: None }
        }

        fn shell_windows(&mut self) -> Option<IShellWindows> {
            if self.windows.is_none() {
                // SAFETY: plain COM activation of the shell's window list.
                self.windows = unsafe { CoCreateInstance(&ShellWindows, None, CLSCTX_LOCAL_SERVER) }
                    .map_err(|e| log::debug!("ShellWindows unavailable: {e}"))
                    .ok();
            }
            self.windows.clone()
        }

        /// The selection in the foreground Explorer window, or `None` when
        /// the foreground window isn't File Explorer.
        pub fn foreground_selection(&mut self) -> Option<Vec<SelectedItem>> {
            // SAFETY: read-only window queries.
            let fg = unsafe { GetForegroundWindow() };
            if fg.0.is_null() || !is_explorer(fg) {
                return None;
            }
            let windows = self.shell_windows()?;
            match unsafe { selection_in(&windows, fg) } {
                Ok(items) => Some(items),
                Err(err) => {
                    // Explorer restarted or the window is closing: rebuild next time.
                    log::debug!("could not read Explorer selection: {err}");
                    self.windows = None;
                    Some(Vec::new())
                }
            }
        }
    }

    /// Debug aid: report each step of the COM chain for every Explorer window.
    #[cfg(test)]
    pub fn diagnose() {
        let _ = Explorer::new();
        unsafe {
            let fg = GetForegroundWindow();
            println!("active tab {:?}", active_tab(fg));
            println!("foreground {:?} explorer={}", fg.0, is_explorer(fg));
            let windows: IShellWindows = match CoCreateInstance(&ShellWindows, None, CLSCTX_LOCAL_SERVER) {
                Ok(w) => w,
                Err(e) => return println!("ShellWindows failed: {e}"),
            };
            let count = windows.Count().unwrap_or(-1);
            println!("shell windows: {count}");
            for i in 0..count {
                let disp = match windows.Item(&VARIANT::from(i)) { Ok(d) => d, Err(e) => { println!("[{i}] Item: {e}"); continue } };
                let sp = match disp.cast::<IServiceProvider>() { Ok(s) => s, Err(e) => { println!("[{i}] IServiceProvider: {e}"); continue } };
                let browser = match sp.QueryService::<IShellBrowser>(&SID_STopLevelBrowser) { Ok(b) => b, Err(e) => { println!("[{i}] QueryService: {e}"); continue } };
                let top = browser.GetWindow();
                let view = browser.QueryActiveShellView();
                let view_vis = view.as_ref().ok().and_then(|v| v.GetWindow().ok()).map(|h| IsWindowVisible(h).as_bool());
                let sel = view.as_ref().ok().and_then(|v| v.cast::<IFolderView2>().ok()).map(|fv| fv.GetSelection(false).and_then(|a| a.GetCount()));
                let root = top.as_ref().ok().map(|h| GetAncestor(*h, GA_ROOT).0);
                println!("[{i}] root={root:?}");
                let is_fg = root == Some(fg.0);
                println!("[{i}] top={:?} is_fg={is_fg} view_visible={view_vis:?} selection={sel:?}", top.as_ref().map(|h| h.0));
            }
        }
    }

    fn is_explorer(hwnd: HWND) -> bool {
        let mut buf = [0u16; 64];
        // SAFETY: buffer is valid for its length.
        let len = unsafe { GetClassNameW(hwnd, &mut buf) } as usize;
        String::from_utf16_lossy(&buf[..len.min(buf.len())]) == "CabinetWClass"
    }

    // Explorer keeps inactive views visible behind the active tab. The
    // frontmost ShellTabWindowClass is the browser for the selected tab.
    unsafe fn active_tab(fg: HWND) -> Option<HWND> {
        FindWindowExW(Some(fg), None, w!("ShellTabWindowClass"), None).ok()
    }

    /// SAFETY: COM must be initialised on this thread.
    unsafe fn selection_in(windows: &IShellWindows, fg: HWND) -> windows::core::Result<Vec<SelectedItem>> {
        let active = active_tab(fg);
        let count = windows.Count()?;
        for i in 0..count {
            let Ok(disp) = windows.Item(&VARIANT::from(i)) else { continue };
            let Ok(sp) = disp.cast::<IServiceProvider>() else { continue };
            let Ok(browser) = sp.QueryService::<IShellBrowser>(&SID_STopLevelBrowser) else { continue };
            // Windows 11 reports the tab's own window here; compare its top-level owner.
            match browser.GetWindow() {
                Ok(hwnd) if GetAncestor(hwnd, GA_ROOT) == fg && active.map_or(true, |tab| tab == hwnd) => {}
                _ => continue,
            }
            let Ok(view) = browser.QueryActiveShellView() else { continue };
            // Ignore hidden or closing views.
            match view.GetWindow() {
                Ok(view_hwnd) if IsWindowVisible(view_hwnd).as_bool() => {}
                _ => continue,
            }
            let folder_view: IFolderView2 = view.cast()?;
            let Ok(items) = folder_view.GetSelection(false) else {
                return Ok(Vec::new()); // nothing selected
            };
            let n = items.GetCount()?.min(MAX_SELECTION);
            let mut out = Vec::with_capacity(n as usize);
            for j in 0..n {
                let Ok(item) = items.GetItemAt(j) else { continue };
                // Virtual items (This PC, Recycle Bin…) have no file-system path.
                let Ok(name) = item.GetDisplayName(SIGDN_FILESYSPATH) else { continue };
                let path = name.to_string().unwrap_or_default();
                CoTaskMemFree(Some(name.0 as *const _));
                if !path.is_empty() {
                    out.push(SelectedItem::from_path(path));
                }
            }
            return Ok(out);
        }
        Ok(Vec::new())
    }
}

#[cfg(not(windows))]
mod imp {
    use super::SelectedItem;

    pub struct Explorer;

    impl Explorer {
        pub fn new() -> Self {
            Self
        }
        pub fn foreground_selection(&mut self) -> Option<Vec<SelectedItem>> {
            None
        }
    }
}

pub use imp::Explorer;

#[cfg(all(test, windows))]
mod live {
    /// `cargo test explorer_live -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn explorer_live() {
        super::imp::diagnose();
    }
}
