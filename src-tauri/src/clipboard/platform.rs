//! Platform clipboard helpers. On Windows: the clipboard sequence number
//! (cheap change detection) and the standard formats that apps such as
//! password managers set to say "do not record this copy".

#[cfg(windows)]
mod imp {
    use windows::core::w;
    use windows::Win32::Foundation::HGLOBAL;
    use windows::Win32::System::DataExchange::{
        CloseClipboard, GetClipboardData, GetClipboardSequenceNumber, IsClipboardFormatAvailable, OpenClipboard,
        RegisterClipboardFormatW,
    };
    use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};

    /// Increments whenever any app changes the clipboard.
    pub fn sequence_number() -> Option<u32> {
        // SAFETY: no arguments; returns 0 if the caller lacks access.
        let n = unsafe { GetClipboardSequenceNumber() };
        (n != 0).then_some(n)
    }

    /// True when the current clipboard content asked not to be recorded.
    pub fn is_excluded_from_history() -> bool {
        // SAFETY: registering a format name is idempotent and has no preconditions.
        let (exclude, ignore, can_include) = unsafe {
            (
                RegisterClipboardFormatW(w!("ExcludeClipboardContentFromMonitorProcessing")),
                RegisterClipboardFormatW(w!("Clipboard Viewer Ignore")),
                RegisterClipboardFormatW(w!("CanIncludeInClipboardHistory")),
            )
        };
        // SAFETY: IsClipboardFormatAvailable does not require opening the clipboard.
        let available = |format: u32| format != 0 && unsafe { IsClipboardFormatAvailable(format) }.is_ok();
        if available(exclude) || available(ignore) {
            return true;
        }
        if available(can_include) {
            // The format holds a DWORD; 0 means "keep out of clipboard history".
            return read_dword(can_include) == Some(0);
        }
        false
    }

    fn read_dword(format: u32) -> Option<u32> {
        // SAFETY: the clipboard is opened and always closed below; the global
        // handle is only read while locked, and its size is checked first.
        unsafe {
            OpenClipboard(None).ok()?;
            let value = GetClipboardData(format).ok().and_then(|handle| {
                let global = HGLOBAL(handle.0);
                if GlobalSize(global) < 4 {
                    return None;
                }
                let ptr = GlobalLock(global) as *const u32;
                if ptr.is_null() {
                    return None;
                }
                let v = ptr.read_unaligned();
                let _ = GlobalUnlock(global);
                Some(v)
            });
            let _ = CloseClipboard();
            value
        }
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn sequence_number() -> Option<u32> {
        None
    }

    pub fn is_excluded_from_history() -> bool {
        false
    }
}

pub use imp::{is_excluded_from_history, sequence_number};
