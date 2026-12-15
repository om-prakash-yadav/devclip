//! Picture-in-picture for videos playing in a browser. Windows' media session
//! has no PiP command, so DevClip switches the browser to the video's tab
//! (through UI Automation) and then, bringing the browser to the front only
//! when a step needs it and handing the foreground back to the app you were
//! in afterwards:
//! - Chromium browsers: presses the toolbar's media button and the "Enter
//!   picture-in-picture" button in its panel. If that fails, sends Alt+P, the
//!   shortcut of Google's "Picture-in-Picture Extension", or, when that
//!   extension isn't installed, opens its Web Store page so it can be added.
//! - Firefox: sends its built-in shortcut, Ctrl+Shift+].

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Shortcut {
    /// Alt+P (Chromium browsers, with the PiP extension).
    AltP,
    /// Ctrl+Shift+] (Firefox).
    CtrlShiftBracket,
}

/// The browser's process name and PiP shortcut, from a media session's
/// friendly app name (see `media::app_name`).
fn target(app: &str) -> Option<(&'static str, Shortcut)> {
    Some(match app {
        "Chrome" => ("chrome.exe", Shortcut::AltP),
        "Edge" => ("msedge.exe", Shortcut::AltP),
        "Brave" => ("brave.exe", Shortcut::AltP),
        "Opera" => ("opera.exe", Shortcut::AltP),
        "Firefox" => ("firefox.exe", Shortcut::CtrlShiftBracket),
        _ => return None,
    })
}

pub fn supported(app: &str) -> bool {
    cfg!(windows) && target(app).is_some()
}

/// Google's "Picture-in-Picture Extension", which adds Alt+P.
const EXTENSION_ID: &str = "hkgfoiooedgoejojocmhlaklaeopbecg";
const EXTENSION_URL: &str = "https://chromewebstore.google.com/detail/hkgfoiooedgoejojocmhlaklaeopbecg";

/// The window whose title (its active tab) contains the playing title.
fn showing<H: Copy>(windows: &[(H, String)], media_title: &str) -> Option<H> {
    let needle = media_title.trim().to_lowercase();
    if needle.is_empty() {
        return None;
    }
    windows.iter().find(|(_, t)| t.to_lowercase().contains(&needle)).map(|(h, _)| *h)
}

/// Where a browser keeps its profiles (each with an `Extensions` folder).
#[cfg(windows)]
fn profile_root(app: &str) -> Option<std::path::PathBuf> {
    let local = std::env::var_os("LOCALAPPDATA").map(std::path::PathBuf::from);
    let roaming = std::env::var_os("APPDATA").map(std::path::PathBuf::from);
    Some(match app {
        "Chrome" => local?.join("Google/Chrome/User Data"),
        "Edge" => local?.join("Microsoft/Edge/User Data"),
        "Brave" => local?.join("BraveSoftware/Brave-Browser/User Data"),
        "Opera" => roaming?.join("Opera Software/Opera Stable"),
        _ => return None,
    })
}

/// Whether any profile of the browser has the PiP extension.
#[cfg(windows)]
fn extension_installed(app: &str) -> bool {
    let Some(root) = profile_root(app) else { return false };
    let has = |dir: &std::path::Path| dir.join("Extensions").join(EXTENSION_ID).is_dir();
    has(&root)
        || std::fs::read_dir(&root)
            .map(|entries| entries.flatten().any(|e| has(&e.path())))
            .unwrap_or(false)
}

#[cfg(windows)]
pub fn open(app: &str, media_title: &str) -> Result<(), String> {
    use std::thread;
    use std::time::Duration;

    let (exe, shortcut) =
        target(app).ok_or("Picture-in-picture works for videos in Chrome, Edge, Brave, Opera or Firefox")?;
    let windows = imp::windows_of(exe);
    if windows.is_empty() {
        return Err(format!("No {app} window found"));
    }
    // The video's tab: already showing in some window, else found in a tab
    // strip and switched to.
    let tab_found = showing(&windows, media_title)
        .or_else(|| imp::switch_to_tab(&windows, media_title));
    let hwnd = match tab_found {
        Some(h) => h,
        // Chrome's media panel lists every tab's media, so any window will do.
        None if shortcut == Shortcut::AltP => windows[0].0,
        None if windows.len() == 1 => windows[0].0,
        None => return Err(format!("Couldn't find the video's tab in {app}")),
    };
    // Where to return once PiP is open.
    let restore = imp::Restore::capture(hwnd);
    let bring_forward = || -> Result<(), String> {
        imp::focus(hwnd)?;
        // Let the browser settle as the active window.
        thread::sleep(Duration::from_millis(120));
        Ok(())
    };
    // A PiP window is a new top-level window of the browser.
    let send_and_wait = |shortcut: Shortcut| -> Result<bool, String> {
        let before = imp::visible_windows_of(exe).len();
        imp::send(shortcut)?;
        for _ in 0..20 {
            thread::sleep(Duration::from_millis(50));
            if imp::visible_windows_of(exe).len() > before {
                return Ok(true);
            }
        }
        Ok(false)
    };

    if shortcut != Shortcut::AltP {
        // Keystrokes only reach the window in front.
        bring_forward()?;
        let opened = send_and_wait(shortcut);
        restore.apply();
        return match opened? {
            true => Ok(()),
            false => Err(format!("{app} didn't open picture-in-picture for this video")),
        };
    }

    // The media panel, first without bringing the browser forward.
    match imp::pip_via_media_panel(hwnd, exe) {
        Ok(()) => {
            restore.apply();
            return Ok(());
        }
        Err(imp::PanelError::NoMediaButton) => log::info!("{app} has no media button in its toolbar"),
        Err(imp::PanelError::Failed(err)) => {
            // Its panel may close at once while the window is in the background.
            log::info!("{app} media panel PiP failed in the background ({err}); retrying in front");
            bring_forward()?;
            match imp::pip_via_media_panel(hwnd, exe) {
                Ok(()) => {
                    restore.apply();
                    return Ok(());
                }
                Err(err) => log::info!("{app} media panel PiP failed ({err:?})"),
            }
        }
    }

    if !extension_installed(app) {
        // Left in front: the Web Store tab is for you to act on.
        bring_forward()?;
        imp::open_url(hwnd, EXTENSION_URL)?;
        return Err(format!(
            "Add Google's Picture-in-Picture extension in the {app} tab that just opened, then press PiP again"
        ));
    }
    if tab_found.is_none() {
        restore.apply();
        return Err(format!("Couldn't find the video's tab in {app}"));
    }
    bring_forward()?;
    let opened = send_and_wait(shortcut);
    restore.apply();
    match opened? {
        true => Ok(()),
        false => Err(format!("{app} didn't open picture-in-picture for this video")),
    }
}

/// Accessible-name fragments (lowercase) of the toolbar's media button:
/// Chrome/Brave/Opera "Control your music, videos, and more", Edge "Media control".
const MEDIA_BUTTON: [&str; 2] = ["music, videos", "media control"];
/// "Enter picture-in-picture" in the media panel.
const PIP_BUTTON: [&str; 2] = ["picture-in-picture", "picture in picture"];

fn name_matches(name: &str, fragments: &[&str]) -> bool {
    let name = name.to_lowercase();
    fragments.iter().any(|f| name.contains(f))
}

#[cfg(not(windows))]
pub fn open(_app: &str, _media_title: &str) -> Result<(), String> {
    Err("Picture-in-picture is only available on Windows".into())
}

#[cfg(windows)]
mod imp {
    use std::thread;
    use std::time::Duration;

    use enigo::{Direction, Enigo, Key, Keyboard, Settings};
    use windows::core::{BOOL, PWSTR};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED};
    use windows::Win32::System::Variant::VARIANT;
    use windows::Win32::UI::Accessibility::{
        CUIAutomation, IUIAutomation, IUIAutomationCondition, IUIAutomationElement, IUIAutomationInvokePattern,
        IUIAutomationLegacyIAccessiblePattern, IUIAutomationSelectionItemPattern, PropertyConditionFlags,
        PropertyConditionFlags_IgnoreCase, PropertyConditionFlags_MatchSubstring, TreeScope_Descendants,
        UIA_ButtonControlTypeId, UIA_CONTROLTYPE_ID, UIA_ControlTypePropertyId, UIA_InvokePatternId,
        UIA_LegacyIAccessiblePatternId, UIA_NamePropertyId, UIA_SelectionItemPatternId, UIA_TabItemControlTypeId,
    };
    use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM};
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindow,
        IsWindowVisible, SetForegroundWindow, ShowWindow, SW_RESTORE, SW_SHOWMINNOACTIVE,
    };

    use super::{name_matches, Shortcut, MEDIA_BUTTON, PIP_BUTTON};

    unsafe extern "system" fn collect(hwnd: HWND, lparam: LPARAM) -> BOOL {
        // SAFETY: `lparam` is the `&mut Vec<HWND>` passed by `windows_of`,
        // alive for the whole (synchronous) enumeration.
        let out = unsafe { &mut *(lparam.0 as *mut Vec<HWND>) };
        if unsafe { IsWindowVisible(hwnd) }.as_bool() {
            out.push(hwnd);
        }
        BOOL(1)
    }

    fn exe_name(hwnd: HWND) -> Option<String> {
        exe_path(hwnd)?.rsplit('\\').next().map(str::to_lowercase)
    }

    fn exe_path(hwnd: HWND) -> Option<String> {
        // SAFETY: plain Win32 queries; the process handle is closed below.
        unsafe {
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len);
            let _ = CloseHandle(process);
            ok.ok()?;
            Some(String::from_utf16_lossy(&buf[..len as usize]))
        }
    }

    fn title(hwnd: HWND) -> String {
        let mut buf = [0u16; 512];
        // SAFETY: reads at most `buf.len()` UTF-16 units into `buf`.
        let len = unsafe { GetWindowTextW(hwnd, &mut buf) }.max(0) as usize;
        String::from_utf16_lossy(&buf[..len])
    }

    /// Visible top-level windows of the process named `exe`, front to back.
    pub fn visible_windows_of(exe: &str) -> Vec<HWND> {
        let mut all: Vec<HWND> = Vec::new();
        // SAFETY: `collect` only writes to `all`, which outlives the call.
        let _ = unsafe { EnumWindows(Some(collect), LPARAM(&mut all as *mut Vec<HWND> as isize)) };
        all.into_iter().filter(|&h| exe_name(h).as_deref() == Some(exe)).collect()
    }

    /// Visible, titled top-level windows of the process named `exe`, front to back.
    pub fn windows_of(exe: &str) -> Vec<(HWND, String)> {
        visible_windows_of(exe)
            .into_iter()
            .filter_map(|h| {
                let t = title(h);
                (!t.is_empty()).then_some((h, t))
            })
            .collect()
    }

    struct Uia {
        automation: IUIAutomation,
        #[cfg(test)]
        buttons: IUIAutomationCondition,
    }

    impl Uia {
        fn new() -> windows::core::Result<Self> {
            // SAFETY: COM init for this (blocking-pool) thread, then plain
            // UI Automation calls. Re-initialising is harmless.
            unsafe {
                let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
                let automation: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)?;
                #[cfg(test)]
                let buttons = automation
                    .CreatePropertyCondition(UIA_ControlTypePropertyId, &VARIANT::from(UIA_ButtonControlTypeId.0))?;
                Ok(Self {
                    automation,
                    #[cfg(test)]
                    buttons,
                })
            }
        }

        fn find_button(&self, hwnd: HWND, fragments: &[&str]) -> windows::core::Result<Option<IUIAutomationElement>> {
            self.find(hwnd, UIA_ButtonControlTypeId, fragments)
        }

        /// First element of `kind` under `hwnd` whose name contains one of
        /// `fragments` (lowercase).
        fn find(
            &self,
            hwnd: HWND,
            kind: UIA_CONTROLTYPE_ID,
            fragments: &[&str],
        ) -> windows::core::Result<Option<IUIAutomationElement>> {
            // SAFETY: UI Automation calls on a window that may close meanwhile
            // (they then fail).
            unsafe {
                let root = self.automation.ElementFromHandle(hwnd)?;
                let flags = PropertyConditionFlags(PropertyConditionFlags_IgnoreCase.0 | PropertyConditionFlags_MatchSubstring.0);
                let mut names: Option<IUIAutomationCondition> = None;
                for f in fragments {
                    let c = self.automation.CreatePropertyConditionEx(UIA_NamePropertyId, &VARIANT::from(*f), flags)?;
                    names = Some(match names {
                        Some(prev) => self.automation.CreateOrCondition(&prev, &c)?,
                        None => c,
                    });
                }
                let Some(names) = names else { return Ok(None) };
                let of_kind = self.automation.CreatePropertyCondition(UIA_ControlTypePropertyId, &VARIANT::from(kind.0))?;
                let cond = self.automation.CreateAndCondition(&of_kind, &names)?;
                match root.FindFirst(TreeScope_Descendants, &cond) {
                    Ok(el) => {
                        // Double-check: substring matching needs Windows 10 1809+.
                        let name = el.CurrentName().map(|b| b.to_string()).unwrap_or_default();
                        Ok(name_matches(&name, fragments).then_some(el))
                    }
                    // Nothing found comes back as an error with a success code.
                    Err(e) if e.code().is_ok() => Ok(None),
                    Err(e) => Err(e),
                }
            }
        }
    }

    fn invoke(el: &IUIAutomationElement) -> windows::core::Result<()> {
        // SAFETY: plain UI Automation call.
        unsafe { el.GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId)?.Invoke() }
    }

    /// Retries `f` while the browser builds its accessibility tree, which it
    /// only does once a client like this one asks.
    fn poll<T>(tries: u32, mut f: impl FnMut() -> Option<T>) -> Option<T> {
        for i in 0..tries {
            if let Some(v) = f() {
                return Some(v);
            }
            if i + 1 < tries {
                thread::sleep(Duration::from_millis(100));
            }
        }
        None
    }

    /// Selects a browser tab: tabs offer different automation patterns
    /// depending on the browser and its version.
    fn select_tab(el: &IUIAutomationElement) -> bool {
        // SAFETY: plain UI Automation calls.
        unsafe {
            el.GetCurrentPatternAs::<IUIAutomationSelectionItemPattern>(UIA_SelectionItemPatternId)
                .and_then(|p| p.Select())
                .is_ok()
                || el
                    .GetCurrentPatternAs::<IUIAutomationLegacyIAccessiblePattern>(UIA_LegacyIAccessiblePatternId)
                    .and_then(|p| p.DoDefaultAction())
                    .is_ok()
                || invoke(el).is_ok()
        }
    }

    /// Finds the tab named after `media_title` in the windows' tab strips and
    /// switches to it. Returns its window once the window shows that tab.
    pub fn switch_to_tab(windows: &[(HWND, String)], media_title: &str) -> Option<HWND> {
        let needle = media_title.trim().to_lowercase();
        if needle.is_empty() {
            return None;
        }
        let uia = Uia::new().ok()?;
        let fragments = [needle.as_str()];
        let (hwnd, tab) = poll(8, || {
            windows.iter().find_map(|&(h, _)| {
                uia.find(h, UIA_TabItemControlTypeId, &fragments).ok().flatten().map(|tab| (h, tab))
            })
        })?;
        if !select_tab(&tab) {
            log::info!("couldn't select the video's tab");
            return None;
        }
        poll(10, || title(hwnd).to_lowercase().contains(&needle).then_some(hwnd))
    }

    /// Opens `url` in a new tab of the browser that owns `hwnd`.
    pub fn open_url(hwnd: HWND, url: &str) -> Result<(), String> {
        let exe = exe_path(hwnd).ok_or("Couldn't find the browser's program file")?;
        std::process::Command::new(exe).arg(url).spawn().map(drop).map_err(|e| format!("Couldn't open the browser: {e}"))
    }

    /// How things were before PiP, to put back afterwards: the window you
    /// were in and whether the browser window was minimized.
    pub struct Restore {
        browser: HWND,
        browser_minimized: bool,
        previous: Option<HWND>,
    }

    impl Restore {
        pub fn capture(browser: HWND) -> Self {
            // SAFETY: plain queries.
            let (foreground, browser_minimized) = unsafe { (GetForegroundWindow(), IsIconic(browser).as_bool()) };
            let previous = (!foreground.is_invalid() && foreground != browser).then_some(foreground);
            Self { browser, browser_minimized, previous }
        }

        /// Minimizes the browser again if it was, and hands the foreground
        /// back if the browser took it. Best effort.
        pub fn apply(&self) {
            // SAFETY: plain Win32 calls on handles that may have closed since
            // (they then fail, harmlessly).
            unsafe {
                if self.browser_minimized && !IsIconic(self.browser).as_bool() {
                    let _ = ShowWindow(self.browser, SW_SHOWMINNOACTIVE);
                }
                let Some(previous) = self.previous else { return };
                if GetForegroundWindow() == previous || !IsWindow(Some(previous)).as_bool() {
                    return;
                }
            }
            if let Some(previous) = self.previous {
                if let Err(err) = focus(previous) {
                    log::debug!("couldn't return to the previous window: {err}");
                }
            }
        }
    }

    #[derive(Debug)]
    pub enum PanelError {
        /// The toolbar has no media button: nothing to retry.
        NoMediaButton,
        Failed(String),
    }

    /// Opens the toolbar's media panel and presses its picture-in-picture
    /// button. Works on a background window, unless the browser closes the
    /// panel at once because its window isn't active.
    pub fn pip_via_media_panel(hwnd: HWND, exe: &str) -> Result<(), PanelError> {
        let uia = Uia::new().map_err(|e| PanelError::Failed(format!("UI Automation unavailable: {e}")))?;
        let media_button =
            poll(12, || uia.find_button(hwnd, &MEDIA_BUTTON).ok().flatten()).ok_or(PanelError::NoMediaButton)?;
        invoke(&media_button).map_err(|e| PanelError::Failed(format!("couldn't press the media button: {e}")))?;

        // The panel is its own top-level window; search it before the main one.
        let found = poll(15, || {
            let mut windows = visible_windows_of(exe);
            windows.sort_by_key(|&h| h == hwnd);
            windows
                .into_iter()
                .find_map(|h| uia.find_button(h, &PIP_BUTTON).ok().flatten().map(|el| (h, el)))
        });
        let Some((panel, pip)) = found else {
            // Leave things as they were.
            let _ = invoke(&media_button);
            return Err(PanelError::Failed("no picture-in-picture button in the media panel".into()));
        };
        invoke(&pip).map_err(|e| PanelError::Failed(format!("couldn't press picture-in-picture: {e}")))?;
        // Close the panel if it stayed open.
        thread::sleep(Duration::from_millis(300));
        // SAFETY: plain query on a possibly closed window.
        if panel != hwnd && unsafe { IsWindowVisible(panel) }.as_bool() {
            let _ = invoke(&media_button);
        }
        Ok(())
    }

    /// Prints the browser's button names: `cargo test pip_probe -- --ignored --nocapture`
    #[cfg(test)]
    pub fn probe(exe: &str) {
        let uia = Uia::new().expect("UI Automation");
        for h in visible_windows_of(exe) {
            println!("window {:?} {:?}", h.0, title(h));
            // SAFETY: plain UI Automation calls.
            unsafe {
                let Ok(root) = uia.automation.ElementFromHandle(h) else { continue };
                let tabs = uia
                    .automation
                    .CreatePropertyCondition(UIA_ControlTypePropertyId, &VARIANT::from(UIA_TabItemControlTypeId.0));
                if let Ok(all) = tabs.and_then(|c| root.FindAll(TreeScope_Descendants, &c)) {
                    println!("  {} tab(s)", all.Length().unwrap_or(0));
                }
                let Ok(all) = root.FindAll(TreeScope_Descendants, &uia.buttons) else { continue };
                for i in 0..all.Length().unwrap_or(0) {
                    if let Ok(el) = all.GetElement(i) {
                        println!("  button {:?}", el.CurrentName().map(|b| b.to_string()).unwrap_or_default());
                    }
                }
            }
        }
    }

    fn wait_foreground(hwnd: HWND) -> bool {
        for _ in 0..15 {
            // SAFETY: plain query.
            if unsafe { GetForegroundWindow() } == hwnd {
                return true;
            }
            thread::sleep(Duration::from_millis(20));
        }
        false
    }

    pub fn focus(hwnd: HWND) -> Result<(), String> {
        // SAFETY: plain Win32 calls on a window handle that may have closed
        // since enumeration; they then fail and we report it.
        unsafe {
            if IsIconic(hwnd).as_bool() {
                let _ = ShowWindow(hwnd, SW_RESTORE);
            }
            let _ = SetForegroundWindow(hwnd);
        }
        if wait_foreground(hwnd) {
            return Ok(());
        }
        // Windows may refuse to hand over the foreground; a key event from
        // this process lifts that restriction.
        if let Ok(mut enigo) = Enigo::new(&Settings::default()) {
            let _ = enigo.key(Key::Alt, Direction::Click);
        }
        // SAFETY: as above.
        let _ = unsafe { SetForegroundWindow(hwnd) };
        if wait_foreground(hwnd) {
            Ok(())
        } else {
            Err("Couldn't bring the browser to the front".into())
        }
    }

    pub fn send(shortcut: Shortcut) -> Result<(), String> {
        let mut enigo = Enigo::new(&Settings::default()).map_err(|e| e.to_string())?;
        let (modifiers, key): (&[Key], Key) = match shortcut {
            Shortcut::AltP => (&[Key::Alt], Key::Unicode('p')),
            Shortcut::CtrlShiftBracket => (&[Key::Control, Key::Shift], Key::Unicode(']')),
        };
        for m in modifiers {
            enigo.key(*m, Direction::Press).map_err(|e| e.to_string())?;
        }
        let result = enigo.key(key, Direction::Click);
        // Always release the modifiers, even if the click failed.
        for m in modifiers.iter().rev() {
            let _ = enigo.key(*m, Direction::Release);
        }
        result.map_err(|e| e.to_string())
    }
}

#[cfg(all(test, windows))]
mod live {
    #[test]
    #[ignore]
    fn pip_probe() {
        super::imp::probe("chrome.exe");
        println!("PiP extension installed in Chrome: {}", super::extension_installed("Chrome"));
    }
}

#[cfg(test)]
mod tests {
    use super::{name_matches, showing, supported, MEDIA_BUTTON, PIP_BUTTON};

    #[test]
    fn button_names() {
        assert!(name_matches("Control your music, videos, and more", &MEDIA_BUTTON));
        assert!(name_matches("Media control", &MEDIA_BUTTON));
        assert!(name_matches("Enter picture-in-picture", &PIP_BUTTON));
        assert!(!name_matches("Bookmark this tab", &MEDIA_BUTTON));
    }

    #[test]
    fn browsers_only() {
        assert_eq!(supported("Chrome"), cfg!(windows));
        assert_eq!(supported("Firefox"), cfg!(windows));
        assert!(!supported("Spotify"));
    }

    #[test]
    fn picks_the_window_showing_the_video() {
        let windows = [(1, "Inbox - Gmail - Google Chrome".to_owned()), (2, "Lofi Beats - YouTube - Google Chrome".to_owned())];
        assert_eq!(showing(&windows, "lofi beats"), Some(2));
        // The video's tab isn't active in any window.
        assert_eq!(showing(&windows, "Something else"), None);
        assert_eq!(showing(&windows, "  "), None);
    }
}
