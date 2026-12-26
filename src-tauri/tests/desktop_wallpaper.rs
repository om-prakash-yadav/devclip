//! Read-only check against the running DevClip desktop, not a simulated shell.
#![cfg(windows)]

use windows::{
    core::w,
    Win32::{Foundation::*, UI::WindowsAndMessaging::*},
};

#[test]
#[ignore = "requires an active DevClip live wallpaper on a raised Windows desktop"]
fn raised_desktop_hosts_scene_below_icons() {
    unsafe {
        let desktop = GetShellWindow();
        let icons = FindWindowExW(Some(desktop), None, w!("SHELLDLL_DefView"), None).unwrap();
        let host = FindWindowExW(
            Some(desktop),
            Some(icons),
            w!("DevClipWallpaperHost"),
            w!("DevClip Wallpaper Host"),
        )
        .expect("expected DevClip host below desktop icons");
        FindWindowExW(Some(desktop), Some(host), w!("WorkerW"), None)
            .expect("expected host above Windows wallpaper");
        assert_ne!(
            GetWindowLongW(host, GWL_EXSTYLE) as u32 & WS_EX_LAYERED.0,
            0
        );
        assert_eq!(GetClassLongW(host, GCL_STYLE) & CS_OWNDC.0, 0);
        let scene = FindWindowExW(Some(host), None, None, w!("DevClip Live Wallpaper"))
            .expect("missing scene inside host");
        assert_eq!(
            GetWindowLongW(scene, GWL_EXSTYLE) as u32 & WS_EX_LAYERED.0,
            0
        );
        let mut bounds = RECT::default();
        GetClientRect(desktop, &mut bounds).unwrap();
        for window in [host, scene] {
            let mut rect = RECT::default();
            GetClientRect(window, &mut rect).unwrap();
            assert_eq!(rect, bounds);
            assert!(IsWindowVisible(window).as_bool());
        }
    }
}
