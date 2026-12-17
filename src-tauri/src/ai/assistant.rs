//! Runs AI actions: resolves the active provider and its key, enforces the
//! Secret Guard, and streams the answer to the frontend as `ai-stream` events.

use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use super::client::{self, ChatError, Endpoint};
use super::keystore;
use super::provider::Provider;
use super::prompts::{self, AiAction, ClipInput};
use crate::clipboard::secrets;
use crate::db::queries::{self, Clip};
use crate::settings::{self, AiSettings};
use crate::state::AppState;

pub const AI_STREAM_EVENT: &str = "ai-stream";
/// Coalesce tokens into ~25 UI updates per second instead of one per token.
const FLUSH_INTERVAL: Duration = Duration::from_millis(40);

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiRequest {
    pub request_id: String,
    pub action: AiAction,
    pub clip_ids: Vec<i64>,
    pub custom_prompt: Option<String>,
    /// Explicit user override: send detected secrets to the provider unmasked.
    #[serde(default)]
    pub send_secrets_unmasked: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum StreamEvent {
    Started {
        request_id: String,
        provider: Provider,
        model: String,
        notice: Option<String>,
        /// Number of secrets masked before sending.
        masked_secrets: usize,
    },
    Delta { request_id: String, text: String },
    Done { request_id: String },
    Error { request_id: String, message: String },
    Cancelled { request_id: String },
}

pub fn emit(app: &AppHandle, event: StreamEvent) {
    if let Err(err) = app.emit(AI_STREAM_EVENT, event) {
        log::warn!("could not emit AI stream event: {err}");
    }
}

/// Run a request to completion, reporting the outcome as events.
pub async fn run(app: AppHandle, request: AiRequest) {
    let request_id = request.request_id.clone();
    match run_inner(&app, request).await {
        Ok(()) => emit(&app, StreamEvent::Done { request_id }),
        Err(message) => emit(&app, StreamEvent::Error { request_id, message }),
    }
}

/// The endpoint for the active provider, or a message telling the user what to set up.
pub(crate) fn plan(settings: &AiSettings, key: Option<String>) -> Result<Endpoint, String> {
    let provider = settings.provider;
    let key = key.ok_or_else(|| {
        format!("Add your {} API key in Settings → AI (Ctrl+,), or switch to a provider you have a key for.", provider.label())
    })?;
    Ok(Endpoint::new(provider, key, settings.model(provider)))
}

/// Clip contents for the prompt; secrets are masked when `mask` is set.
/// Every clip is re-scanned, so detection rules added after capture still apply.
fn prepare_inputs(clips: &[Clip], mask: bool) -> (Vec<ClipInput>, usize) {
    let mut masked = 0;
    let inputs = clips
        .iter()
        .map(|clip| {
            let content = if mask {
                let findings = secrets::scan(&clip.content);
                masked += findings.len();
                secrets::mask_with(&clip.content, &findings)
            } else {
                clip.content.clone()
            };
            ClipInput { content_type: clip.content_type.clone(), content }
        })
        .collect();
    (inputs, masked)
}

async fn run_inner(app: &AppHandle, request: AiRequest) -> Result<(), String> {
    let state = app.state::<AppState>();

    let (clips, settings) = {
        let conn = state.db.conn();
        let mut clips = Vec::with_capacity(request.clip_ids.len());
        for &id in &request.clip_ids {
            match queries::get(&conn, id) {
                Ok(Some(clip)) => clips.push(clip),
                Ok(None) => return Err("That clip no longer exists".into()),
                Err(err) => return Err(format!("Could not load clip: {err}")),
            }
        }
        (clips, settings::load_ai(&conn))
    };

    let key = keystore::get_key(settings.provider).unwrap_or_else(|err| {
        log::error!("{err}");
        None
    });
    let endpoint = plan(&settings, key)?;

    // Secret Guard: everything leaves the machine, so detected secrets are
    // masked unless the user explicitly overrode it for this request.
    let mask = !request.send_secrets_unmasked;
    let (inputs, masked_secrets) = prepare_inputs(&clips, mask);
    let custom = request.custom_prompt.as_deref().map(|p| if mask { secrets::mask(p) } else { p.to_owned() });
    let messages = prompts::build_messages(request.action, &inputs, custom.as_deref())?;

    emit(
        app,
        StreamEvent::Started {
            request_id: request.request_id.clone(),
            provider: endpoint.provider,
            model: endpoint.model.clone(),
            notice: None,
            masked_secrets,
        },
    );

    let mut pending = String::new();
    let mut last_flush = Instant::now();
    let result = client::stream_chat(&state.http, &endpoint, &messages, |text| {
        pending.push_str(text);
        if request.action != AiAction::Excel && last_flush.elapsed() >= FLUSH_INTERVAL {
            emit(app, StreamEvent::Delta { request_id: request.request_id.clone(), text: std::mem::take(&mut pending) });
            last_flush = Instant::now();
        }
    })
    .await;
    if request.action == AiAction::Excel {
        result.map_err(|err| friendly_error(err, &endpoint))?;
        let text = spreadsheet_text(&pending)?;
        emit(app, StreamEvent::Delta { request_id: request.request_id.clone(), text });
        return Ok(());
    }
    if !pending.is_empty() {
        emit(app, StreamEvent::Delta { request_id: request.request_id.clone(), text: pending });
    }
    result.map_err(|err| friendly_error(err, &endpoint))
}

/// Only expose complete rectangular tables to the clipboard. Cells must not
/// introduce extra rows, delimiters or executable spreadsheet formulas.
fn spreadsheet_text(answer: &str) -> Result<String, String> {
    let raw = answer.trim();
    let json = raw.strip_prefix("```").and_then(|s| s.strip_suffix("```"))
        .and_then(|s| s.split_once('\n')).map_or(raw, |(_, body)| body.trim());
    let invalid = "Couldn't build a complete table. Try fewer clips or a shorter selection.";
    let rows: Vec<Vec<serde_json::Value>> = serde_json::from_str(json).map_err(|_| invalid)?;
    if rows.len() < 2 {
        return Err("No data rows found. Select text containing records or a list.".into());
    }
    let width = rows[0].len();
    if width == 0 || rows.iter().any(|r| r.len() != width) {
        return Err(invalid.into());
    }
    let mut lines = Vec::new();
    for row in rows {
        let mut cells = Vec::new();
        for cell in row {
            let value = match cell {
                serde_json::Value::Null => String::new(),
                serde_json::Value::String(s) => s,
                serde_json::Value::Number(_) | serde_json::Value::Bool(_) => cell.to_string(),
                _ => return Err(invalid.into()),
            };
            let mut text = value.replace(char::is_control, " ").trim().to_owned();
            if text.starts_with(['=', '+', '-', '@', '"']) && text.parse::<f64>().is_err() {
                text.insert(0, '\'');
            }
            cells.push(text);
        }
        lines.push(cells.join("\t"));
    }
    Ok(lines.join("\r\n"))
}

pub fn friendly_error(err: ChatError, endpoint: &Endpoint) -> String {
    let name = endpoint.provider.label();
    let model = &endpoint.model;
    match err {
        ChatError::Unreachable(detail) => {
            log::warn!("{name} unreachable: {detail}");
            format!("Can't reach {name} — check your internet connection.")
        }
        ChatError::Api { status: 401 | 403, .. } => {
            format!("{name} rejected the API key. Update it in Settings → AI (Ctrl+,).")
        }
        ChatError::Api { status: 402, .. } => format!("{name} says the account has no credit left. Check billing on their site."),
        ChatError::Api { status: 429, retry_after, .. } => format!(
            "{name} rate limit reached{}. Try again shortly.",
            retry_after.map(|s| format!(" (retry in {s}s)")).unwrap_or_default()
        ),
        ChatError::Api { status: 413, .. } if endpoint.provider == Provider::Groq => {
            "Too much text for Groq's free tier (8K tokens/min). Try a smaller clip or another provider.".into()
        }
        ChatError::Api { status: 529 | 503, .. } => format!("{name} is overloaded right now. Try again in a moment."),
        ChatError::Api { status: 400 | 404, message, .. }
            if message.contains("decommissioned")
                || message.contains("does not exist")
                || message.contains("not found")
                || message.contains("model") && message.contains("not") =>
        {
            format!("{name} model `{model}` is unavailable ({message}). Pick another in Settings → AI; Test lists your models.")
        }
        ChatError::Api { status: 0, message, .. } => format!("{name}: {message}"),
        ChatError::Api { status, message, .. } => format!("{name} error ({status}): {message}"),
        ChatError::Stream(message) => format!("{name}: {message}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spreadsheet_sanitizes_cells_and_rejects_partial_data() {
        let raw = r#"[["Item","Cost"],["  =1+2",-5],["a\tb\nc",null]]"#;
        assert_eq!(spreadsheet_text(raw).unwrap(), "Item\tCost\r\n'=1+2\t-5\r\na b c\t");
        assert!(spreadsheet_text(r#"[["A","B"],["x"]]"#).is_err());
        assert!(spreadsheet_text("[]").is_err());
        assert!(spreadsheet_text("[[").is_err());
    }

    #[test]
    fn plans_the_active_provider() {
        let mut settings = AiSettings { provider: Provider::Anthropic, ..AiSettings::default() };
        settings.models.insert(Provider::Anthropic, "claude-sonnet-5-5".into());
        let endpoint = plan(&settings, Some("sk-ant-x".into())).expect("plan");
        assert_eq!(endpoint.provider, Provider::Anthropic);
        assert_eq!(endpoint.model, "claude-sonnet-5-5");
        assert_eq!(endpoint.base_url, Provider::Anthropic.base_url());

        let err = plan(&settings, None).expect_err("no key");
        assert!(err.contains("Anthropic"));
    }

    #[test]
    fn masks_secrets_only_when_asked() {
        let clip = Clip {
            id: 1,
            content: "AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY".into(),
            content_type: "plain_text".into(),
            is_sensitive: true,
            created_at: 0,
            pinned: false,
            kind: "text".into(),
            data: None,
        };
        let (masked, count) = prepare_inputs(std::slice::from_ref(&clip), true);
        assert_eq!(count, 1);
        assert!(!masked[0].content.contains("wJalr"));
        let (raw, count) = prepare_inputs(&[clip], false);
        assert_eq!(count, 0);
        assert!(raw[0].content.contains("wJalr"));
    }
}
