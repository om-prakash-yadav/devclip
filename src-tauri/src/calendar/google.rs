//! Only request the fields displayed or needed to schedule reminders.
use chrono::{DateTime, NaiveDate, TimeZone, Utc};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::Url;

#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub id: String,
    pub title: String,
    pub start: i64,
    pub all_day: bool,
    pub calendar: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Page<T> {
    items: Option<Vec<T>>,
    next_page_token: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Calendar {
    id: String,
    summary: Option<String>,
    primary: Option<bool>,
    selected: Option<bool>,
    access_role: Option<String>,
    time_zone: Option<String>,
}
#[derive(Deserialize)]
struct Start {
    #[serde(rename = "dateTime")]
    time: Option<DateTime<chrono::FixedOffset>>,
    date: Option<NaiveDate>,
}
#[derive(Deserialize)]
struct Attendee {
    #[serde(rename = "self")]
    me: Option<bool>,
    #[serde(rename = "responseStatus")]
    response: Option<String>,
}
#[derive(Deserialize)]
struct Item {
    id: String,
    #[serde(rename = "iCalUID")]
    uid: Option<String>,
    summary: Option<String>,
    status: Option<String>,
    start: Option<Start>,
    attendees: Option<Vec<Attendee>>,
}

impl Item {
    fn event(self, cal: &Calendar) -> Option<Event> {
        if self.status.as_deref() == Some("cancelled")
            || self
                .attendees
                .iter()
                .flatten()
                .any(|a| a.me == Some(true) && a.response.as_deref() == Some("declined"))
        {
            return None;
        }
        let start = self.start?;
        let (start, all_day) = if let Some(dt) = start.time {
            (dt.timestamp(), false)
        } else {
            let zone = cal
                .time_zone
                .as_deref()
                .and_then(|name| name.parse::<Tz>().ok())
                .unwrap_or(chrono_tz::UTC);
            let morning = start.date?.and_hms_opt(9, 0, 0)?;
            (
                zone.from_local_datetime(&morning).earliest()?.timestamp(),
                true,
            )
        };
        let source = self.uid.as_deref().unwrap_or(&self.id);
        let id = hex::encode(Sha256::digest(format!("{source}:{start}")));
        Some(Event {
            id,
            start,
            all_day,
            title: self
                .summary
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "Calendar event".into()),
            calendar: cal
                .summary
                .clone()
                .unwrap_or_else(|| "Google Calendar".into()),
        })
    }
}

async fn pages<T: serde::de::DeserializeOwned>(
    http: &reqwest::Client,
    token: &str,
    mut url: Url,
) -> Result<Vec<T>, String> {
    let base = url.clone();
    let mut items = Vec::new();
    loop {
        let response = http
            .get(url)
            .bearer_auth(token)
            .send()
            .await
            .map_err(|_| "Calendar offline. Retrying automatically.")?;
        if !response.status().is_success() {
            return Err(match response.status().as_u16() {
                401 => super::oauth::EXPIRED,
                403 => "Calendar access denied. Check Calendar API access and permissions.",
                429 => "Calendar rate limit reached. Retrying automatically.",
                _ => "Calendar sync failed. Retrying automatically.",
            }
            .into());
        }
        let page: Page<T> = response
            .json()
            .await
            .map_err(|_| "Could not read Google Calendar data.")?;
        items.extend(page.items.unwrap_or_default());
        let Some(next) = page.next_page_token else {
            return Ok(items);
        };
        url = base.clone();
        url.query_pairs_mut().append_pair("pageToken", &next);
    }
}

pub async fn upcoming(
    http: &reqwest::Client,
    token: &str,
    include_shared: bool,
) -> Result<Vec<Event>, String> {
    let mut list =
        Url::parse("https://www.googleapis.com/calendar/v3/users/me/calendarList").unwrap();
    list.query_pairs_mut().append_pair(
        "fields",
        "nextPageToken,items(id,summary,primary,selected,accessRole,timeZone)",
    );
    let mut calendars: Vec<Calendar> = pages(http, token, list).await?;
    calendars.retain(|c| {
        c.primary == Some(true)
            || (include_shared
                && c.selected == Some(true)
                && c.access_role.as_deref() != Some("freeBusyReader"))
    });
    calendars.sort_by_key(|c| c.primary != Some(true));
    let now = Utc::now();
    let mut events = Vec::new();
    for calendar in calendars {
        let mut url = Url::parse("https://www.googleapis.com/calendar/v3/calendars/").unwrap();
        url.path_segments_mut()
            .unwrap()
            .pop_if_empty()
            .push(&calendar.id)
            .push("events");
        url.query_pairs_mut()
            .append_pair("timeMin",&now.to_rfc3339())
            .append_pair("timeMax",&(now+chrono::Duration::days(7)).to_rfc3339())
            .append_pair("singleEvents","true")
            .append_pair("orderBy","startTime")
            .append_pair("eventTypes","default")
            .append_pair("eventTypes","fromGmail")
            .append_pair("eventTypes","birthday")
            .append_pair("fields","nextPageToken,items(id,iCalUID,summary,status,start(dateTime,date),attendees(self,responseStatus))");
        let items: Vec<Item> = pages(http, token, url).await?;
        events.extend(
            items
                .into_iter()
                .filter_map(|i| i.event(&calendar))
                .filter(|e| e.start >= now.timestamp() - 60),
        );
    }
    events.sort_by_key(|e| e.start);
    let mut seen = std::collections::HashSet::new();
    events.retain(|e| seen.insert(e.id.clone()));
    Ok(events)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn parse(json: &str) -> Option<Event> {
        let cal: Calendar =
            serde_json::from_str(r#"{"id":"primary","timeZone":"Asia/Kolkata"}"#).unwrap();
        serde_json::from_str::<Item>(json).unwrap().event(&cal)
    }
    #[test]
    fn dates_and_identities() {
        let all = parse(r#"{"id":"a","start":{"date":"2026-12-17"}}"#).unwrap();
        let timed =
            parse(r#"{"id":"b","start":{"dateTime":"2026-12-17T09:00:00+05:30"}}"#).unwrap();
        assert_eq!(all.start, timed.start);
        assert!(all.all_day && !timed.all_day);
        assert_ne!(all.id, timed.id);
    }
    #[test]
    fn skips_declined_and_cancelled() {
        assert!(
            parse(r#"{"id":"a","status":"cancelled","start":{"date":"2026-12-17"}}"#).is_none()
        );
        assert!(parse(r#"{"id":"b","start":{"date":"2026-12-17"},"attendees":[{"self":true,"responseStatus":"declined"}]}"#).is_none());
    }
}
