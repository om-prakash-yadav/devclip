//! One-shot cleanup plans. No paths are accepted from the webview.
use serde::Serialize;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant, SystemTime},
};

const WEEK: Duration = Duration::from_secs(7 * 86400);
static PLAN: Mutex<Option<Plan>> = Mutex::new(None);
struct Plan {
    id: u64,
    when: Instant,
    root: PathBuf,
    entries: Vec<(PathBuf, Stamp)>,
}
#[derive(PartialEq, Debug)]
struct Stamp {
    modified: SystemTime,
    bytes: u64,
    folder: bool,
}
#[derive(Default, Serialize)]
pub struct Summary {
    id: u64,
    files: usize,
    folders: usize,
    bytes: u64,
    skipped: usize,
}
impl Summary {
    fn count(&mut self, stamp: &Stamp) {
        if stamp.folder {
            self.folders += 1
        } else {
            self.files += 1;
            self.bytes += stamp.bytes
        }
    }
}

fn ordinary(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // Hidden, system, reparse points (including junctions), offline.
        if meta.file_attributes() & (2 | 4 | 0x400 | 0x1000) != 0 {
            return false;
        }
    }
    !meta.is_symlink() && !meta.permissions().readonly()
}

fn root() -> Result<PathBuf, String> {
    if !cfg!(windows) {
        return Err("Windows only".into());
    }
    let base = std::env::var_os("LOCALAPPDATA").ok_or("User profile unavailable")?;
    let dir = PathBuf::from(base).join("Temp");
    if !dir.is_absolute() || !fs::symlink_metadata(&dir).is_ok_and(|m| m.is_dir() && ordinary(&m)) {
        return Err("User Temp is unavailable or redirected.".into());
    }
    Ok(dir)
}

fn candidate(path: &Path, now: SystemTime) -> Option<Stamp> {
    let m = fs::symlink_metadata(path).ok()?;
    if !ordinary(&m) {
        return None;
    }
    let modified = m.modified().ok()?;
    if now.duration_since(modified).ok()? < WEEK {
        return None;
    }
    if m.is_dir() {
        if fs::read_dir(path).ok()?.next().is_some() {
            return None;
        }
    } else {
        let ext = path.extension()?.to_str()?.to_ascii_lowercase();
        if !m.is_file() || !matches!(ext.as_str(), "tmp" | "temp" | "cache") {
            return None;
        }
    }
    Some(Stamp {
        modified,
        bytes: m.len(),
        folder: m.is_dir(),
    })
}

fn scan(dir: PathBuf) -> Result<(Plan, Summary), String> {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let mut summary = Summary {
        id,
        ..Default::default()
    };
    let mut entries = Vec::new();
    let now = SystemTime::now();
    for item in fs::read_dir(&dir)
        .map_err(|_| "Cannot read user Temp")?
        .flatten()
    {
        if let Some(stamp) = candidate(&item.path(), now) {
            summary.count(&stamp);
            entries.push((item.path(), stamp));
        }
    }
    Ok((
        Plan {
            id,
            when: Instant::now(),
            root: dir,
            entries,
        },
        summary,
    ))
}

fn remove(plan: Plan) -> Summary {
    let mut result = Summary::default();
    for (path, stamp) in plan.entries {
        if !fs::symlink_metadata(&plan.root).is_ok_and(|m| ordinary(&m) && m.is_dir())
            || candidate(&path, SystemTime::now()).as_ref() != Some(&stamp)
        {
            result.skipped += 1;
            continue;
        }
        let removed = if stamp.folder {
            fs::remove_dir(path)
        } else {
            fs::remove_file(path)
        };
        if removed.is_ok() {
            result.count(&stamp)
        } else {
            result.skipped += 1
        }
    }
    result
}

/// Open the interactive Windows dialog without any unattended cleanup switches.
#[tauri::command]
pub fn disk_cleanup(window: tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != "main" || !cfg!(windows) {
        return Err("Open Settings on Windows first".into());
    }
    let sys = std::env::var_os("SystemRoot").ok_or("Windows directory unavailable")?;
    std::process::Command::new(PathBuf::from(sys).join("System32").join("cleanmgr.exe"))
        .spawn()
        .map(|_| ())
        .map_err(|_| "Windows Disk Cleanup is unavailable.".into())
}

#[tauri::command(async)]
pub fn scan_temp(window: tauri::WebviewWindow) -> Result<Summary, String> {
    if window.label() != "main" {
        return Err("Open Settings first".into());
    }
    let (plan, summary) = scan(root()?)?;
    *PLAN.lock().unwrap_or_else(|e| e.into_inner()) = Some(plan);
    Ok(summary)
}

#[tauri::command(async)]
pub fn clean_temp(window: tauri::WebviewWindow, id: u64) -> Result<Summary, String> {
    if window.label() != "main" {
        return Err("Open Settings first".into());
    }
    let plan = PLAN
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take()
        .ok_or("Scan again")?;
    if plan.id != id || plan.when.elapsed() > Duration::from_secs(120) || plan.root != root()? {
        return Err("Preview expired. Scan again.".into());
    }
    Ok(remove(plan))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_reviewed_unchanged_old_temp_entries_are_removed() {
        let dir = std::env::temp_dir().join(format!("devclip-clean-test-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let old = |name: &str| {
            let file = fs::File::create_new(dir.join(name)).unwrap();
            file.set_modified(SystemTime::now() - WEEK - Duration::from_secs(60))
                .unwrap();
        };
        old("keep.txt");
        old("remove.CACHE");
        old("changed.tmp");
        fs::create_dir(dir.join("folder")).unwrap();
        fs::write(dir.join("folder/keep.tmp"), "test").unwrap();
        fs::write(dir.join("recent.tmp"), "test").unwrap();
        let (plan, preview) = scan(dir.clone()).unwrap();
        assert_eq!(preview.files, 2);
        old("later.tmp");
        fs::write(dir.join("changed.tmp"), "new").unwrap();
        let result = remove(plan);
        assert_eq!((result.files, result.skipped), (1, 1));
        assert!(!dir.join("remove.CACHE").exists());
        for name in [
            "keep.txt",
            "changed.tmp",
            "folder/keep.tmp",
            "recent.tmp",
            "later.tmp",
        ] {
            fs::remove_file(dir.join(name)).unwrap();
        }
        fs::remove_dir(dir.join("folder")).unwrap();
        fs::remove_dir(dir).unwrap();
    }
}
