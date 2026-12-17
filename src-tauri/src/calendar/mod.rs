//! Opt-in, read-only Google Calendar reminders. Only preferences and hashes
//! of already delivered occurrences are persisted in the settings database.
mod google;
mod oauth;
use crate::{db::Db, settings, state::AppState};
use chrono::Utc;
use google::Event;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    sync::{Mutex, MutexGuard},
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition};
use tokio::sync::Notify;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Preferences {
    enabled: bool,
    minutes: i64,
    include_shared: bool,
    all_day: bool,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            enabled: true,
            minutes: 10,
            include_shared: false,
            all_day: true,
        }
    }
}
#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    connected: bool,
    connecting: bool,
    configured: bool,
    syncing: bool,
    prefs: Preferences,
    events: Vec<Event>,
    synced_at: Option<i64>,
    error: Option<String>,
}
#[derive(Default)]
struct Inner {
    access: Option<oauth::Access>,
    status: Status,
    delivered: BTreeMap<String, i64>,
    generation: u64,
    next_sync: i64,
    active: Vec<Event>,
    hide_at: i64,
}
pub struct Calendar {
    inner: Mutex<Inner>,
    http: reqwest::Client,
    wake: Notify,
    db: Db,
}
impl Calendar {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }
}

pub fn start(app: &AppHandle) -> Result<(), reqwest::Error> {
    let db = app.state::<AppState>().db.clone();
    let prefs = settings::load_raw(&db.conn(), "calendar")
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    let delivered = settings::load_raw(&db.conn(), "reminded")
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    let credentials = oauth::load();
    let connected = matches!(credentials, Ok(Some(_)));
    let status = Status {
        connected,
        configured: connected || oauth::configured().is_some(),
        prefs,
        error: credentials.err(),
        ..Default::default()
    };
    app.manage(Calendar {
        inner: Mutex::new(Inner {
            status,
            delivered,
            ..Default::default()
        }),
        http: reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .redirect(reqwest::redirect::Policy::none())
            .build()?,
        db,
        wake: Notify::new(),
    });
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            let cal = app.state::<Calendar>();
            let now = Utc::now().timestamp();
            let sync = {
                let mut inner = cal.lock();
                if inner.status.connected
                    && !inner.status.connecting
                    && !inner.status.syncing
                    && now >= inner.next_sync
                {
                    inner.status.syncing = true;
                    Some((inner.generation, inner.status.prefs.include_shared))
                } else {
                    None
                }
            };
            if let Some((generation, shared)) = sync {
                let handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    sync_events(handle, generation, shared).await;
                });
            }
            // Window queries run on the UI thread. Never block that thread
            // waiting for a mutex held by a worker doing a window query.
            let ui = app.clone();
            let _ = app.run_on_main_thread(move || deliver(&ui, &ui.state::<Calendar>(), now));
            tokio::select! {_=cal.wake.notified()=>{},_=tokio::time::sleep(Duration::from_secs(10))=>{}}
        }
    });
    Ok(())
}

async fn sync_events(app: AppHandle, generation: u64, shared: bool) {
    let cal = app.state::<Calendar>();
    let result = tokio::time::timeout(Duration::from_secs(55), async {
        let cached = cal
            .lock()
            .access
            .take()
            .filter(|a| a.expires > Utc::now().timestamp());
        let access = match cached {
            Some(a) => a,
            None => oauth::refresh(&cal.http, &oauth::load()?.ok_or(oauth::EXPIRED)?).await?,
        };
        let events = google::upcoming(&cal.http, &access.token, shared).await?;
        Ok((events, access))
    })
    .await
    .unwrap_or_else(|_| Err("Sync timed out. Retrying shortly.".into()));
    let mut inner = cal.lock();
    if generation != inner.generation {
        return;
    }
    let now = Utc::now().timestamp();
    inner.next_sync = now + 120;
    inner.status.syncing = false;
    match result {
        Ok((events, access)) => {
            inner.access = Some(access);
            inner.status.events = events;
            inner.status.synced_at = Some(now);
            inner.status.error = None;
        }
        Err(error) => {
            if error == oauth::EXPIRED {
                inner.status.events.clear();
                inner.status.synced_at = None;
                inner.status.connected = false;
            }
            inner.status.error = Some(error);
        }
    }
    cal.wake.notify_one();
}

fn due(event: &Event, prefs: &Preferences, now: i64) -> bool {
    if !prefs.enabled || (event.all_day && !prefs.all_day) {
        return false;
    }
    let advance = if event.all_day { 0 } else { prefs.minutes * 60 };
    now >= event.start - advance && now < event.start + 60
}
fn deliver(app: &AppHandle, cal: &Calendar, now: i64) {
    let mut inner = cal.lock();
    if inner.hide_at > 0 && now >= inner.hide_at {
        dismiss(app, &mut inner);
    }
    if !inner.status.connected || inner.status.connecting || inner.status.synced_at.is_none() {
        return;
    }
    let events: Vec<_> = inner
        .status
        .events
        .iter()
        .filter(|e| due(e, &inner.status.prefs, now) && !inner.delivered.contains_key(&e.id))
        .cloned()
        .collect();
    if events.is_empty() {
        return;
    }
    if show(app, &mut inner, events.clone(), now).is_err() {
        inner.status.error = Some("Could not display calendar reminder.".into());
        return;
    }
    inner.delivered.retain(|_, start| *start + 3600 > now);
    for event in events {
        inner.delivered.insert(event.id, event.start);
    }
    if settings::save_json(&cal.db.conn(), "reminded", &inner.delivered).is_err() {
        log::warn!("Could not save calendar reminder history");
    }
}
fn show(app: &AppHandle, inner: &mut Inner, events: Vec<Event>, now: i64) -> Result<(), String> {
    let win = app
        .get_webview_window("reminder")
        .ok_or("Reminder unavailable")?;
    let protected = app
        .state::<AppState>()
        .general_settings()
        .capture_protection;
    let _ = win.set_content_protected(protected);
    if let Ok(Some(monitor)) = win.primary_monitor() {
        let area = monitor.work_area();
        let pad = (16.0 * monitor.scale_factor()) as i32;
        let size = win.outer_size().map_err(|e| e.to_string())?;
        let _ = win.set_position(PhysicalPosition::new(
            area.position.x + area.size.width as i32 - size.width as i32 - pad,
            area.position.y + area.size.height as i32 - size.height as i32 - pad,
        ));
    }
    for event in events {
        inner.active.retain(|old| old.id != event.id);
        inner.active.push(event);
    }
    inner.hide_at = now + 30;
    win.emit_to("reminder", "calendar-alert", &inner.active)
        .map_err(|e| e.to_string())?;
    win.set_ignore_cursor_events(false).map_err(|e| e.to_string())?;
    win.show().map_err(|e| e.to_string())?;
    Ok(())
}
fn dismiss(app: &AppHandle, inner: &mut Inner) {
    inner.active.clear();
    inner.hide_at = 0;
    if let Some(w) = app.get_webview_window("reminder") {
        let _ = w.emit_to("reminder", "calendar-alert", Vec::<Event>::new());
        if let Err(err) = w.hide() { log::warn!("Cannot hide reminder: {err}"); }
    }
}

#[tauri::command]
pub fn calendar_status(cal: tauri::State<'_, Calendar>, agenda: Option<bool>) -> Status {
    let mut status = cal.lock().status.clone();
    let now = Utc::now().timestamp();
    status
        .events
        .retain(|e| e.start >= now && (!e.all_day || status.prefs.all_day));
    if agenda != Some(true) { status.events.truncate(8); }
    status
}

#[tauri::command]
pub fn calendar_alerts(cal: tauri::State<'_, Calendar>) -> Vec<Event> {
    cal.lock().active.clone()
}

#[tauri::command]
pub fn dismiss_calendar_alert(app: AppHandle, cal: tauri::State<'_, Calendar>) {
    dismiss(&app, &mut cal.lock());
}

#[tauri::command]
pub fn calendar_test(app: AppHandle, cal: tauri::State<'_, Calendar>) -> Result<(), String> {
    let now = Utc::now().timestamp();
    show(
        &app,
        &mut cal.lock(),
        vec![Event {
            id: "test".into(),
            title: "Example meeting".into(),
            start: now + 600,
            all_day: false,
            calendar: "Test reminder".into(),
        }],
        now,
    )
}

#[tauri::command]
pub fn calendar_update(
    app: AppHandle,
    cal: tauri::State<'_, Calendar>,
    prefs: Preferences,
) -> Result<(), String> {
    if ![0, 5, 10, 15, 30, 60].contains(&prefs.minutes) {
        return Err("Invalid reminder time.".into());
    }
    let mut inner = cal.lock();
    settings::save_json(&cal.db.conn(), "calendar", &prefs)?;
    if inner.status.prefs.include_shared != prefs.include_shared {
        inner.generation += 1;
        inner.status.syncing = false;
        inner.status.events.clear();
        inner.status.synced_at = None;
        inner.next_sync = 0;
    }
    if !prefs.enabled {
        dismiss(&app, &mut inner);
    }
    inner.status.prefs = prefs;
    cal.wake.notify_one();
    Ok(())
}
#[tauri::command]
pub fn calendar_setup() -> Result<(), String> {
    open::that("https://console.cloud.google.com/apis/library/calendar-json.googleapis.com")
        .map_err(|_| "Could not open Google Cloud Console.".into())
}

#[tauri::command]
pub fn calendar_sync(cal: tauri::State<'_, Calendar>) {
    cal.lock().next_sync = 0;
    cal.wake.notify_one();
}

#[tauri::command]
pub async fn calendar_connect(app: AppHandle) -> Result<(), String> {
    let cal = app.state::<Calendar>();
    {
        let mut inner = cal.lock();
        if inner.status.connecting || inner.status.connected {
            return Err("Already connected or signing in.".into());
        }
        inner.status.connecting = true;
        inner.status.error = None;
    }
    let result = oauth::connect(&cal.http).await;
    let outcome = result.as_ref().map(|_| ()).map_err(Clone::clone);
    {
        let mut inner = cal.lock();
        inner.status.connecting = false;
        inner.status.connected = result.is_ok();
        inner.status.synced_at = None;
        inner.status.configured =
            oauth::configured().is_some() || matches!(oauth::load(), Ok(Some(_)));
        inner.status.error = result.as_ref().err().cloned();
        inner.access = result.ok();
        inner.next_sync = 0;
    }
    cal.wake.notify_one();
    outcome
}

#[tauri::command]
pub async fn calendar_disconnect(app: AppHandle) -> Result<(), String> {
    let cal = app.state::<Calendar>();
    let session = {
        let mut inner = cal.lock();
        if inner.status.connecting {
            return Err("Wait for sign-in to finish.".into());
        }
        let session = oauth::load().ok().flatten();
        oauth::forget()?;
        dismiss(&app, &mut inner);
        inner.generation += 1;
        inner.status = Status {
            prefs: inner.status.prefs.clone(),
            configured: oauth::configured().is_some(),
            ..Default::default()
        };
        inner.access = None;
        inner.delivered.clear();
        settings::save_json(&cal.db.conn(), "reminded", &inner.delivered)?;
        session
    };
    if let Some(session) = session {
        if !oauth::revoke(&cal.http, session).await {
            return Err(
                "Disconnected locally. Remove DevClip in your Google account to revoke access."
                    .into(),
            );
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reminder_window() {
        let mut prefs = Preferences::default();
        let mut e = Event {
            id: "id".into(),
            start: 1000,
            title: "Example".into(),
            all_day: false,
            calendar: "Primary".into(),
        };
        assert!(!due(&e, &prefs, 399));
        assert!(due(&e, &prefs, 400));
        assert!(!due(&e, &prefs, 1060));
        prefs.enabled = false;
        assert!(!due(&e, &prefs, 405));
        prefs.enabled = true;
        e.all_day = true;
        assert!(!due(&e, &prefs, 999));
        assert!(due(&e, &prefs, 1000));
        prefs.all_day = false;
        assert!(!due(&e, &prefs, 1000));
    }
}
