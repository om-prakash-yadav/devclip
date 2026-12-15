//! Docking via the Windows AppBar API (`SHAppBarMessage`): the shell
//! reserves screen space for the bar, so maximized windows don't cover it —
//! the same mechanism the taskbar uses. Other platforms just position the
//! window at the requested edge.

use tauri::WebviewWindow;

use crate::settings::BarEdge;

/// A rectangle in physical screen pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl Rect {
    pub fn width(&self) -> i32 {
        self.right - self.left
    }
    pub fn height(&self) -> i32 {
        self.bottom - self.top
    }
}

/// Shrink `rc` to a `thickness`-wide strip along `edge`.
fn strip(mut rc: Rect, edge: BarEdge, thickness: i32) -> Rect {
    match edge {
        BarEdge::Top => rc.bottom = rc.top + thickness,
        BarEdge::Bottom => rc.top = rc.bottom - thickness,
        BarEdge::Left => rc.right = rc.left + thickness,
        BarEdge::Right => rc.left = rc.right - thickness,
    }
    rc
}

#[cfg(windows)]
mod imp {
    use std::sync::Mutex;

    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use tauri::WebviewWindow;
    use windows::core::w;
    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::UI::Shell::{
        SHAppBarMessage, ABE_BOTTOM, ABE_LEFT, ABE_RIGHT, ABE_TOP, ABM_NEW, ABM_QUERYPOS, ABM_REMOVE, ABM_SETPOS,
        APPBARDATA,
    };
    use windows::Win32::UI::WindowsAndMessaging::RegisterWindowMessageW;

    use super::{strip, Rect};
    use crate::settings::BarEdge;

    /// The app bar registration we hold: the window, what was requested,
    /// and the rect the shell granted.
    #[derive(Clone, Copy)]
    struct Registration {
        hwnd: isize,
        edge: BarEdge,
        monitor: Rect,
        thickness: i32,
        granted: Rect,
    }

    static REGISTERED: Mutex<Option<Registration>> = Mutex::new(None);

    fn hwnd(win: &WebviewWindow) -> Option<HWND> {
        match win.window_handle().ok()?.as_raw() {
            RawWindowHandle::Win32(handle) => Some(HWND(handle.hwnd.get() as *mut core::ffi::c_void)),
            _ => None,
        }
    }

    fn to_win(r: Rect) -> RECT {
        RECT { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
    }

    fn from_win(r: RECT) -> Rect {
        Rect { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
    }

    fn data(hwnd: HWND) -> APPBARDATA {
        APPBARDATA { cbSize: std::mem::size_of::<APPBARDATA>() as u32, hWnd: hwnd, ..Default::default() }
    }

    pub fn dock(win: &WebviewWindow, edge: BarEdge, monitor: Rect, thickness: i32) -> Rect {
        let Some(hwnd) = hwnd(win) else {
            log::warn!("bar window has no Win32 handle; positioning without reserving space");
            return strip(monitor, edge, thickness);
        };
        let mut registered = REGISTERED.lock().unwrap_or_else(|p| p.into_inner());
        let key = hwnd.0 as isize;
        if let Some(reg) = *registered {
            if reg.hwnd == key && reg.edge == edge && reg.monitor == monitor && reg.thickness == thickness {
                // Nothing changed: re-querying would make the shell place us
                // next to our own reservation, so keep the granted slot.
                return reg.granted;
            }
            // Something changed: drop the old reservation first so the shell
            // doesn't treat our own previous slot as an obstacle.
            let mut old = data(HWND(reg.hwnd as *mut core::ffi::c_void));
            // SAFETY: removes our own earlier registration.
            unsafe { SHAppBarMessage(ABM_REMOVE, &mut old) };
            *registered = None;
        }

        let mut abd = data(hwnd);
        // SAFETY: registering a message name has no preconditions.
        abd.uCallbackMessage = unsafe { RegisterWindowMessageW(w!("DevClipAppBarMessage")) };
        // SAFETY: abd is a fully initialised APPBARDATA for a live window.
        let ok = unsafe { SHAppBarMessage(ABM_NEW, &mut abd) } != 0;
        if !ok {
            log::warn!("shell refused to register the DevClip bar as an app bar");
        }

        abd.uEdge = match edge {
            BarEdge::Top => ABE_TOP,
            BarEdge::Bottom => ABE_BOTTOM,
            BarEdge::Left => ABE_LEFT,
            BarEdge::Right => ABE_RIGHT,
        };
        // Propose a strip on the full monitor; the shell moves it clear of
        // the taskbar and other app bars; then restore our thickness from the
        // adjusted anchor side and claim the space (Microsoft's documented flow).
        abd.rc = to_win(strip(monitor, edge, thickness));
        // SAFETY: as above.
        unsafe { SHAppBarMessage(ABM_QUERYPOS, &mut abd) };
        abd.rc = to_win(strip(from_win(abd.rc), edge, thickness));
        // SAFETY: as above.
        unsafe { SHAppBarMessage(ABM_SETPOS, &mut abd) };
        let granted = from_win(abd.rc);
        if ok {
            *registered = Some(Registration { hwnd: key, edge, monitor, thickness, granted });
        }
        log::info!(
            "bar docked {edge:?}: {},{} → {},{} ({}px)",
            granted.left, granted.top, granted.right, granted.bottom, thickness
        );
        granted
    }

    pub fn undock(win: &WebviewWindow) {
        let _ = win;
        let mut registered = REGISTERED.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(reg) = registered.take() {
            let mut abd = data(HWND(reg.hwnd as *mut core::ffi::c_void));
            // SAFETY: removes the registration made in `dock`.
            unsafe { SHAppBarMessage(ABM_REMOVE, &mut abd) };
        }
    }
}

pub fn dock(win: &WebviewWindow, edge: BarEdge, monitor: Rect, thickness: i32) -> Rect {
    #[cfg(windows)]
    return imp::dock(win, edge, monitor, thickness);
    #[cfg(not(windows))]
    {
        let _ = win;
        strip(monitor, edge, thickness)
    }
}

/// Release the reserved screen space (on disable and on exit).
pub fn undock(win: &WebviewWindow) {
    #[cfg(windows)]
    imp::undock(win);
    #[cfg(not(windows))]
    let _ = win;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_along_each_edge() {
        let m = Rect { left: 0, top: 0, right: 1920, bottom: 1040 };
        assert_eq!(strip(m, BarEdge::Bottom, 40), Rect { left: 0, top: 1000, right: 1920, bottom: 1040 });
        assert_eq!(strip(m, BarEdge::Top, 40), Rect { left: 0, top: 0, right: 1920, bottom: 40 });
        assert_eq!(strip(m, BarEdge::Left, 60), Rect { left: 0, top: 0, right: 60, bottom: 1040 });
        assert_eq!(strip(m, BarEdge::Right, 60), Rect { left: 1860, top: 0, right: 1920, bottom: 1040 });
    }
}
