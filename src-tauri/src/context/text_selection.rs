//! The text selected in the focused app, read through UI Automation (the
//! accessibility API screen readers use), so the bar can offer to rewrite it.
//! Only editable, non-password fields count: a rewrite is pasted back over
//! the selection.

use serde::Serialize;

/// Longest selection offered for rewriting.
pub const MAX_CHARS: usize = 6000;

/// A rectangle in physical screen pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct ScreenRect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl ScreenRect {
    pub fn width(&self) -> i32 {
        self.right - self.left
    }
    pub fn height(&self) -> i32 {
        self.bottom - self.top
    }
    pub fn union(rects: &[ScreenRect]) -> Option<ScreenRect> {
        let first = *rects.first()?;
        Some(rects.iter().fold(first, |a, r| ScreenRect {
            left: a.left.min(r.left),
            top: a.top.min(r.top),
            right: a.right.max(r.right),
            bottom: a.bottom.max(r.bottom),
        }))
    }
}

/// A selection as read from the focused app.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Selection {
    /// At most `MAX_CHARS + 1` characters (one more marks it as too long).
    pub text: String,
    /// Where the selected lines are on screen.
    pub rects: Vec<ScreenRect>,
    /// The foreground window it was read from.
    pub window: isize,
}

/// What the bar shows about a selection.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectionInfo {
    pub words: usize,
    pub chars: usize,
    pub too_long: bool,
}

impl Selection {
    pub fn info(&self) -> SelectionInfo {
        let chars = self.text.chars().count();
        SelectionInfo { words: self.text.split_whitespace().count(), chars, too_long: chars > MAX_CHARS }
    }
}

#[cfg(windows)]
pub use imp::Reader;

#[cfg(windows)]
mod imp {
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, SAFEARRAY};
    use windows::Win32::System::Ole::{
        SafeArrayAccessData, SafeArrayDestroy, SafeArrayGetLBound, SafeArrayGetUBound, SafeArrayUnaccessData,
    };
    use windows::Win32::UI::Accessibility::{
        CUIAutomation, IUIAutomation, IUIAutomationElement, IUIAutomationLegacyIAccessiblePattern,
        IUIAutomationTextPattern, IUIAutomationValuePattern, UIA_EditControlTypeId, UIA_LegacyIAccessiblePatternId,
        UIA_TextPatternId, UIA_ValuePatternId,
    };
    use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::*;

    use std::cell::RefCell;
    use std::time::{Duration, Instant};

    use windows::Win32::System::Variant::VARIANT;
    use windows::Win32::UI::Accessibility::{IUIAutomationCondition, TreeScope_Descendants, UIA_HasKeyboardFocusPropertyId};

    use super::{ScreenRect, Selection, MAX_CHARS};

    /// MSAA's "read only" state bit.
    const STATE_SYSTEM_READONLY: u32 = 0x40;
    /// How often the inside of a host window may be searched for focus.
    const SEARCH_INTERVAL: Duration = Duration::from_millis(1000);

    /// The focused element found inside a host window (see `focused_inside`).
    struct Found {
        window: isize,
        element: IUIAutomationElement,
    }

    pub struct Reader {
        automation: IUIAutomation,
        has_focus: IUIAutomationCondition,
        found: RefCell<Option<Found>>,
        last_search: RefCell<Option<(isize, Instant)>>,
    }

    pub struct PasteTarget {
        element: IUIAutomationElement,
        pub point: Option<[i32; 2]>,
    }

    impl Reader {
        /// Locate the insertion point without reading any text from the field.
        pub fn paste_target(&self, window: isize) -> Option<PasteTarget> {
            use windows::Win32::UI::Accessibility::{
                IUIAutomationTextPattern2, UIA_TextPattern2Id, UIA_DocumentControlTypeId,
            };
            // SAFETY: read-only calls on this thread's automation client.
            unsafe {
                let fg = GetForegroundWindow();
                if fg.is_invalid() || fg.0 as isize != window { return None; }
                let mut pid = 0;
                GetWindowThreadProcessId(fg, Some(&mut pid));
                if pid == std::process::id() { return None; }
                let mut el = self.automation.GetFocusedElement().ok()?;
                let initial = el.CurrentControlType().ok()?;
                if initial != UIA_EditControlTypeId && initial != UIA_DocumentControlTypeId {
                    el = self.focused_inside(&el, window)?;
                }
                let kind = el.CurrentControlType().ok()?;
                if (kind != UIA_EditControlTypeId && kind != UIA_DocumentControlTypeId)
                    || el.CurrentIsPassword().ok()?.as_bool() || !el.CurrentIsEnabled().ok()?.as_bool()
                    || !el.CurrentHasKeyboardFocus().ok()?.as_bool() || !editable(&el) {
                    return None;
                }
                let mut active = windows::core::BOOL::default();
                let caret = el.GetCurrentPatternAs::<IUIAutomationTextPattern2>(UIA_TextPattern2Id)
                    .and_then(|p| p.GetCaretRange(&mut active)).ok().filter(|_| active.as_bool());
                let selection = || el.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId)
                    .ok()?.GetSelection().ok()?.GetElement(0).ok();
                let range = caret.or_else(selection);
                let bounds = el.CurrentBoundingRectangle().ok();
                let point = range.and_then(|r| r.GetBoundingRectangles().ok())
                    .and_then(|a| rects_from(a).into_iter().find(|r| r.height() > 0))
                    .map(|r| [r.left, r.top + r.height() / 2])
                    .or_else(|| {
                        let b = bounds?;
                        if b.right <= b.left || b.bottom <= b.top || kind != UIA_EditControlTypeId { return None; }
                        Some([b.left + (b.right - b.left) / 2, b.top + (b.bottom - b.top) / 2])
                    });
                Some(PasteTarget { element: el, point })
            }
        }

        pub fn still_focused(&self, window: isize, target: &PasteTarget) -> bool {
            let Some(now) = self.paste_target(window) else { return false };
            // SAFETY: both UIA elements belong to this automation client.
            unsafe { self.automation.CompareElements(&target.element, &now.element).is_ok_and(|same| same.as_bool()) }
        }

        /// One per thread: initialises COM (MTA) on the calling thread.
        pub fn new() -> Option<Self> {
            // SAFETY: COM init for this thread (harmless if already done),
            // then creating the UI Automation client.
            unsafe {
                let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
                let automation: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
                    .map_err(|e| log::warn!("UI Automation unavailable: {e}"))
                    .ok()?;
                let has_focus = automation
                    .CreatePropertyCondition(UIA_HasKeyboardFocusPropertyId, &VARIANT::from(true))
                    .ok()?;
                Some(Self { automation, has_focus, found: RefCell::new(None), last_search: RefCell::new(None) })
            }
        }

        /// The editable selection in the foreground app, if any. DevClip's
        /// own windows are ignored.
        pub fn read(&self) -> Option<Selection> {
            let foreground = unsafe { GetForegroundWindow() };
            let selection = self.read_automation().or_else(|| classic_selection(&self.automation, foreground))?;
            (selection.window == foreground.0 as isize && unsafe { GetForegroundWindow() } == foreground)
                .then_some(selection)
        }

        fn read_automation(&self) -> Option<Selection> {
            // SAFETY: plain Win32 / UI Automation queries; any of them may
            // fail when the app changes underneath, which yields `None`.
            unsafe {
                let foreground = GetForegroundWindow();
                if foreground.is_invalid() {
                    return None;
                }
                let mut pid = 0u32;
                GetWindowThreadProcessId(foreground, Some(&mut pid));
                if pid == std::process::id() {
                    return None;
                }
                let mut element = self.automation.GetFocusedElement().ok()?;
                if element.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId).is_err() {
                    element = self.focused_inside(&element, foreground.0 as isize)?;
                }
                if element.CurrentIsPassword().map(|b| b.as_bool()).unwrap_or(true) || !editable(&element) {
                    return None;
                }
                let pattern: IUIAutomationTextPattern = element.GetCurrentPatternAs(UIA_TextPatternId).ok()?;
                let ranges = pattern.GetSelection().ok()?;
                if ranges.Length().ok()? < 1 {
                    return None;
                }
                let range = ranges.GetElement(0).ok()?;
                let text = range.GetText((MAX_CHARS + 1) as i32).ok()?.to_string();
                if text.trim().is_empty() {
                    return None;
                }
                let mut rects = range.GetBoundingRectangles().ok().map(|a| rects_from(a)).unwrap_or_default();
                if rects.is_empty() {
                    // Fall back to the whole field.
                    if let Ok(r) = element.CurrentBoundingRectangle() {
                        rects.push(ScreenRect { left: r.left, top: r.top, right: r.right, bottom: r.bottom });
                    }
                }
                rects.retain(|r| r.width() > 0 && r.height() > 0);
                Some(Selection { text, rects, window: foreground.0 as isize })
            }
        }
    }

    impl Reader {
        /// What UI Automation reports about the focused element, without its
        /// text: for diagnosing apps where selections aren't picked up.
        #[cfg(test)]
        pub fn describe_focus(&self) -> String {
            use windows::Win32::UI::WindowsAndMessaging::GetWindowTextW;
            // SAFETY: plain queries, as in `read`.
            unsafe {
                let foreground = GetForegroundWindow();
                let mut buf = [0u16; 128];
                let len = GetWindowTextW(foreground, &mut buf).max(0) as usize;
                let window = String::from_utf16_lossy(&buf[..len]);
                let Ok(el) = self.automation.GetFocusedElement() else { return format!("[{window}] no focused element") };
                let mut out = format!(
                    "[{window}] type={} class={:?} framework={:?} name_len={} password={:?}",
                    el.CurrentControlType().map(|t| t.0).unwrap_or(0),
                    el.CurrentClassName().map(|b| b.to_string()).unwrap_or_default(),
                    el.CurrentFrameworkId().map(|b| b.to_string()).unwrap_or_default(),
                    el.CurrentName().map(|b| b.len()).unwrap_or(0),
                    el.CurrentIsPassword().map(|b| b.as_bool()).ok(),
                );
                let value = el
                    .GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
                    .ok()
                    .map(|v| v.CurrentIsReadOnly().map(|b| b.as_bool()).ok());
                let legacy = el
                    .GetCurrentPatternAs::<IUIAutomationLegacyIAccessiblePattern>(UIA_LegacyIAccessiblePatternId)
                    .ok()
                    .and_then(|l| l.CurrentState().ok());
                out += &format!(" value_readonly={value:?} legacy_state={legacy:?} editable={}", editable(&el));
                match el.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId) {
                    Err(_) => out += " text_pattern=NO",
                    Ok(tp) => {
                        let sel = tp.GetSelection().ok();
                        let n = sel.as_ref().and_then(|s| s.Length().ok()).unwrap_or(-1);
                        let chars = sel
                            .and_then(|s| s.GetElement(0).ok())
                            .and_then(|r| r.GetText(10_000).ok())
                            .map(|t| t.to_string().chars().count());
                        out += &format!(" text_pattern=yes ranges={n} selected_chars={chars:?}");
                    }
                }
                out += &format!(" -> read()={}", self.read().map(|s| s.info().chars.to_string()).unwrap_or("None".into()));
                out
            }
        }
    }

    #[cfg(test)]
    impl Reader {
        /// Structure of a top-level window's web content (types and focus
        /// flags only, no text).
        pub fn describe_window(&self, title: &str) -> String {
            use windows::core::HSTRING;
            use windows::Win32::System::Variant::VARIANT;
            use windows::Win32::UI::Accessibility::{
                TreeScope_Descendants, UIA_DocumentControlTypeId, UIA_HasKeyboardFocusPropertyId,
                UIA_ControlTypePropertyId,
            };
            use windows::Win32::UI::WindowsAndMessaging::FindWindowW;
            // SAFETY: read-only UI Automation queries.
            unsafe {
                let Ok(hwnd) = FindWindowW(None, &HSTRING::from(title)) else { return "window not found".into() };
                let Ok(root) = self.automation.ElementFromHandle(hwnd) else { return "no element".into() };
                let mut out = String::new();
                let t = Instant::now();
                let found = root.FindFirst(TreeScope_Descendants, &self.has_focus).is_ok();
                out += &format!("focus search alone: {} ms (found={found})\n", t.elapsed().as_millis());
                let doc_cond = self
                    .automation
                    .CreatePropertyCondition(UIA_ControlTypePropertyId, &VARIANT::from(UIA_DocumentControlTypeId.0))
                    .unwrap();
                if let Ok(docs) = root.FindAll(TreeScope_Descendants, &doc_cond) {
                    out += &format!("documents={}\n", docs.Length().unwrap_or(0));
                    for i in 0..docs.Length().unwrap_or(0) {
                        let d = docs.GetElement(i).unwrap();
                        let tp = d.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId).ok();
                        let ranges = tp.as_ref().and_then(|t| t.GetSelection().ok()).and_then(|s| s.Length().ok());
                        out += &format!(
                            "  doc framework={:?} text_pattern={} ranges={ranges:?}\n",
                            d.CurrentFrameworkId().map(|b| b.to_string()).unwrap_or_default(),
                            tp.is_some()
                        );
                    }
                }
                let focus_cond = self
                    .automation
                    .CreatePropertyCondition(UIA_HasKeyboardFocusPropertyId, &VARIANT::from(true))
                    .unwrap();
                match root.FindFirst(TreeScope_Descendants, &focus_cond) {
                    Ok(f) => {
                        out += &format!(
                            "focused descendant: type={} class={:?} framework={:?} editable={} text_pattern={}\n",
                            f.CurrentControlType().map(|t| t.0).unwrap_or(0),
                            f.CurrentClassName().map(|b| b.to_string()).unwrap_or_default(),
                            f.CurrentFrameworkId().map(|b| b.to_string()).unwrap_or_default(),
                            editable(&f),
                            f.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId).is_ok()
                        );
                    }
                    Err(_) => out += "no focused descendant\n",
                }
                out
            }
        }
    }

    impl Reader {
        /// Some apps host web content (WebView2, e.g. WhatsApp) in a window
        /// that UI Automation reports as focused while the real focus is in
        /// the page inside it: find that element. The search is remembered
        /// while the element keeps focus, and otherwise repeated at most once
        /// per `SEARCH_INTERVAL`, as big pages make it costly.
        fn focused_inside(&self, host: &IUIAutomationElement, window: isize) -> Option<IUIAutomationElement> {
            // SAFETY: plain UI Automation queries.
            unsafe {
                if let Some(found) = self.found.borrow().as_ref() {
                    let still = found.window == window
                        && found.element.CurrentHasKeyboardFocus().map(|b| b.as_bool()).unwrap_or(false);
                    if still {
                        return Some(found.element.clone());
                    }
                }
                let recent = self
                    .last_search
                    .borrow()
                    .is_some_and(|(w, at)| w == window && at.elapsed() < SEARCH_INTERVAL);
                if recent {
                    return None;
                }
                *self.last_search.borrow_mut() = Some((window, Instant::now()));
                let element = host.FindFirst(TreeScope_Descendants, &self.has_focus).ok()?;
                element.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId).ok()?;
                *self.found.borrow_mut() = Some(Found { window, element: element.clone() });
                Some(element)
            }
        }
    }

    /// Whether the focused element accepts typing (so a paste replaces the
    /// selection): text boxes, rich editors, editable web fields. Web page
    /// text and other read-only documents don't count.
    unsafe fn editable(element: &IUIAutomationElement) -> bool {
        // SAFETY: plain UI Automation queries on a live element.
        unsafe {
            if let Ok(value) = element.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId) {
                if let Ok(read_only) = value.CurrentIsReadOnly() {
                    return !read_only.as_bool();
                }
            }
            if let Ok(legacy) =
                element.GetCurrentPatternAs::<IUIAutomationLegacyIAccessiblePattern>(UIA_LegacyIAccessiblePatternId)
            {
                if let Ok(state) = legacy.CurrentState() {
                    return state & STATE_SYSTEM_READONLY == 0;
                }
            }
            element.CurrentControlType().map(|t| t == UIA_EditControlTypeId).unwrap_or(false)
        }
    }

    // Classic Notepad and other Win32 EDIT controls may lack UIA TextPattern.
    // Never simulate Copy or change focus while polling.
    fn classic_selection(automation: &IUIAutomation, fg: HWND) -> Option<Selection> {
        unsafe {
            if fg.is_invalid() { return None; }
            let mut pid = 0;
            let tid = GetWindowThreadProcessId(fg, Some(&mut pid));
            if tid == 0 || pid == std::process::id() { return None; }
            let focus = || {
                let mut info = GUITHREADINFO {
                    cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
                    ..Default::default()
                };
                GetGUIThreadInfo(tid, &mut info).ok()?;
                let field = info.hwndFocus;
                (info.hwndActive == fg && !field.is_invalid() && GetAncestor(field, GA_ROOT) == fg
                    && GetWindowThreadProcessId(field, None) == tid).then_some(field)
            };
            let field = focus()?;
            if !is_classic_edit(field) { return None; }
            let el = automation.ElementFromHandle(field).ok()?;
            if el.CurrentIsPassword().ok()?.as_bool() || !el.CurrentIsEnabled().ok()?.as_bool()
                || !editable(&el) {
                return None;
            }
            let text = edit_text(field)?;
            if focus()? != field { return None; }
            let mut r = Default::default();
            GetWindowRect(field, &mut r).ok()?;
            Some(Selection {
                text, window: fg.0 as isize,
                rects: vec![ScreenRect { left: r.left, top: r.top, right: r.right, bottom: r.bottom }],
            })
        }
    }

    fn is_classic_edit(field: HWND) -> bool {
        let mut class = [0u16; 16];
        let len = unsafe { GetClassNameW(field, &mut class) };
        String::from_utf16_lossy(&class[..len as usize]).eq_ignore_ascii_case("edit")
    }

    fn edit_text(field: HWND) -> Option<String> {
        const EM_GETSEL: u32 = 0x00b0;
        const EM_GETPASSWORDCHAR: u32 = 0x00d2;
        // Only system messages below WM_USER, marshalled by Windows. Bound
        // waits for unresponsive apps and allocation for large documents.
        unsafe {
            if !is_classic_edit(field) { return None; }
            let style = GetWindowLongW(field, GWL_STYLE);
            if style == 0 || style & (ES_PASSWORD | ES_READONLY | WS_DISABLED.0 as i32) != 0 {
                return None;
            }
            let send = |msg, w, l| {
                let mut result = 0;
                (SendMessageTimeoutW(field, msg, WPARAM(w), LPARAM(l), SMTO_ABORTIFHUNG | SMTO_ERRORONEXIT,
                    75, Some(&mut result)).0 != 0).then_some(result)
            };
            let range = || {
                let (mut start, mut end) = (0u32, 0u32);
                send(EM_GETSEL, &mut start as *mut _ as usize, &mut end as *mut _ as isize)?;
                (start < end && end <= 1_048_576).then_some((start as usize, end as usize))
            };
            let (start, end) = range()?;
            if send(EM_GETPASSWORDCHAR, 0, 0)? != 0 { return None; }
            let mut buf = vec![0u16; end + 1];
            if send(WM_GETTEXT, buf.len(), buf.as_mut_ptr() as isize)? != end || range()? != (start, end) {
                return None;
            }
            let text: String = String::from_utf16(&buf[start..end]).ok()?.chars().take(MAX_CHARS + 1).collect();
            (!text.trim().is_empty()).then_some(text)
        }
    }

    #[test]
    fn classic_edit_selection_uses_utf16_and_skips_protected_fields() {
        use windows::core::w;
        const EM_SETSEL: u32 = 0x00b1;
        unsafe {
            for style in [0, ES_PASSWORD, ES_READONLY, WS_DISABLED.0 as i32] {
                let field = CreateWindowExW(Default::default(), w!("EDIT"), w!("a🙂hello!"),
                    WS_POPUP | WINDOW_STYLE(style as u32), 0, 0, 180, 30, None, None, None, None).unwrap();
                let empty = edit_text(field);
                SendMessageW(field, EM_SETSEL, Some(WPARAM(3)), Some(LPARAM(8)));
                let selected = edit_text(field);
                DestroyWindow(field).unwrap();
                assert_eq!(empty, None);
                assert_eq!(selected.as_deref(), (style == 0).then_some("hello"));
            }
        }
    }

    /// Reads (and frees) a SAFEARRAY of doubles: left, top, width, height per line.
    unsafe fn rects_from(array: *mut SAFEARRAY) -> Vec<ScreenRect> {
        let mut out = Vec::new();
        if array.is_null() {
            return out;
        }
        // SAFETY: `array` is a valid one-dimensional SAFEARRAY of VT_R8 owned
        // by us (UI Automation hands it over); it is unlocked and destroyed below.
        unsafe {
            if let (Ok(lower), Ok(upper)) = (SafeArrayGetLBound(array, 1), SafeArrayGetUBound(array, 1)) {
                let count = (upper - lower + 1).max(0) as usize;
                let mut data: *mut core::ffi::c_void = std::ptr::null_mut();
                if count >= 4 && SafeArrayAccessData(array, &mut data).is_ok() && !data.is_null() {
                    let values = std::slice::from_raw_parts(data as *const f64, count);
                    for quad in values.chunks_exact(4) {
                        let (l, t, w, h) = (quad[0], quad[1], quad[2], quad[3]);
                        out.push(ScreenRect {
                            left: l.floor() as i32,
                            top: t.floor() as i32,
                            right: (l + w).ceil() as i32,
                            bottom: (t + h).ceil() as i32,
                        });
                    }
                    let _ = SafeArrayUnaccessData(array);
                }
            }
            let _ = SafeArrayDestroy(array);
        }
        out
    }
}

#[cfg(not(windows))]
pub struct Reader;

#[cfg(not(windows))]
impl Reader {
    pub fn new() -> Option<Self> {
        None
    }
    pub fn read(&self) -> Option<Selection> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_and_limits() {
        let sel = Selection { text: "hello  wrld\nagain".into(), rects: vec![], window: 0 };
        assert_eq!(sel.info(), SelectionInfo { words: 3, chars: 17, too_long: false });
        let long = Selection { text: "a".repeat(MAX_CHARS + 1), rects: vec![], window: 0 };
        assert!(long.info().too_long);
    }

    #[test]
    fn unions_rects() {
        let a = ScreenRect { left: 10, top: 10, right: 50, bottom: 30 };
        let b = ScreenRect { left: 5, top: 30, right: 40, bottom: 50 };
        assert_eq!(ScreenRect::union(&[a, b]), Some(ScreenRect { left: 5, top: 10, right: 50, bottom: 50 }));
        assert_eq!(ScreenRect::union(&[]), None);
    }
}

#[cfg(all(test, windows))]
mod live {
    /// Logs the focused element whenever it changes, for 90 s:
    /// `cargo test focus_probe -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn whatsapp_probe() {
        let reader = super::Reader::new().expect("UI Automation");
        // The tree may be built on first request: ask twice.
        let _ = reader.describe_window("WhatsApp");
        std::thread::sleep(std::time::Duration::from_secs(2));
        for _ in 0..3 {
            let t = std::time::Instant::now();
            let out = reader.describe_window("WhatsApp");
            let _ = t; for l in out.lines().filter(|l| l.contains("search alone")) { println!("{l}"); }
        }
    }

    #[test]
    #[ignore]
    fn paste_target_live() {
        let reader = super::Reader::new().expect("UI Automation");
        let window = unsafe { windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow() };
        println!("{}", reader.describe_focus());
        let target = reader.paste_target(window.0 as isize).expect("Focus an editable field");
        println!("Insertion point {:?}", target.point);
        assert!(reader.still_focused(window.0 as isize, &target));
    }

    #[test]
    #[ignore]
    fn focus_probe() {
        let reader = super::Reader::new().expect("UI Automation");
        let mut last = String::new();
        let start = std::time::Instant::now();
        while start.elapsed() < std::time::Duration::from_secs(90) {
            let now = reader.describe_focus();
            if now != last {
                println!("{:>5.1}s {now}", start.elapsed().as_secs_f32());
                last = now;
            }
            std::thread::sleep(std::time::Duration::from_millis(400));
        }
    }

    /// Select text in an editor, then within 3 s:
    /// `cargo test text_selection_live -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn text_selection_live() {
        std::thread::sleep(std::time::Duration::from_secs(3));
        let reader = super::Reader::new().expect("UI Automation");
        let sel = reader.read();
        println!("{:?}", sel.map(|s| (s.info(), s.rects)));
    }
}
