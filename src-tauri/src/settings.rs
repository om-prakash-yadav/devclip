//! Non-secret user settings, persisted as JSON in the SQLite `settings` table.
//! API keys are deliberately absent: they live in the OS keychain.

use std::collections::BTreeMap;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::ai::provider::Provider;

const AI_SETTINGS_KEY: &str = "ai";

/// Groq model ids that have been shut down (console.groq.com/docs/deprecations).
/// A saved setting naming one of these is migrated to the default on load.
const RETIRED_GROQ_MODELS: &[&str] = &[
    "llama-3.3-70b-versatile",
    "llama-3.1-8b-instant",
    "qwen/qwen3.6-27b",
    "qwen/qwen3-32b",
    "qwen-2.5-coder-32b",
    "groq/compound",
    "groq/compound-mini",
    "meta-llama/llama-4-scout-17b-16e-instruct",
    "meta-llama/llama-4-maverick-17b-128e-instruct",
    "moonshotai/kimi-k2-instruct-0905",
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct AiSettings {
    /// The provider AI actions go to.
    pub provider: Provider,
    /// Chosen model per provider; a missing entry means the provider's default.
    pub models: BTreeMap<Provider, String>,
}

impl AiSettings {
    pub fn model(&self, provider: Provider) -> String {
        self.models
            .get(&provider)
            .map(|m| m.trim())
            .filter(|m| !m.is_empty())
            .unwrap_or_else(|| provider.default_model())
            .to_owned()
    }

    /// Trim input and fill every provider's model; returns a cleaned copy.
    pub fn validated(&self) -> Self {
        Self {
            provider: self.provider,
            models: Provider::ALL.iter().map(|&p| (p, self.model(p))).collect(),
        }
    }
}

/// Parse stored settings, upgrading the pre-multi-provider shape
/// (`{ mode, groqModel, localBaseUrl, localModel }`).
fn parse_ai(json: &str) -> AiSettings {
    let value: Value = match serde_json::from_str(json) {
        Ok(v) => v,
        Err(err) => {
            log::warn!("stored AI settings are invalid, using defaults: {err}");
            return AiSettings::default();
        }
    };
    let mut settings: AiSettings = serde_json::from_value(value.clone()).unwrap_or_else(|err| {
        log::warn!("stored AI settings are invalid, using defaults: {err}");
        AiSettings::default()
    });
    if let Some(groq_model) = value.get("groqModel").and_then(Value::as_str) {
        settings.models.entry(Provider::Groq).or_insert_with(|| groq_model.to_owned());
    }
    settings
}

pub fn load_ai(conn: &Connection) -> AiSettings {
    let mut settings = load_raw(conn, AI_SETTINGS_KEY).map(|json| parse_ai(&json)).unwrap_or_default();
    if let Some(model) = settings.models.get(&Provider::Groq) {
        if RETIRED_GROQ_MODELS.contains(&model.as_str()) {
            log::info!("Groq model {model} was retired; switching to {}", Provider::Groq.default_model());
            settings.models.remove(&Provider::Groq);
        }
    }
    settings.validated()
}

pub fn save_ai(conn: &Connection, settings: &AiSettings) -> Result<AiSettings, String> {
    let cleaned = settings.validated();
    save_json(conn, AI_SETTINGS_KEY, &cleaned)?;
    Ok(cleaned)
}

pub(crate) fn load_raw(conn: &Connection, key: &str) -> Option<String> {
    conn.query_row("SELECT value FROM settings WHERE key = ?1", params![key], |row| row.get(0))
        .optional()
        .unwrap_or_else(|err| {
            log::warn!("could not read {key} settings: {err}");
            None
        })
}

// ───────────────────────── General & bar settings ─────────────────────────

const GENERAL_SETTINGS_KEY: &str = "general";
pub const DEFAULT_HISTORY_LIMIT: u32 = 5_000;
const MIN_HISTORY_LIMIT: u32 = 50;
const MAX_HISTORY_LIMIT: u32 = 50_000;

/// Screen edge the DevClip bar docks to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum BarEdge {
    Top,
    /// Just above the taskbar (the default).
    #[default]
    Bottom,
    Left,
    Right,
}

impl BarEdge {
    pub fn is_horizontal(self) -> bool {
        matches!(self, Self::Top | Self::Bottom)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum BarSize {
    Small,
    #[default]
    Medium,
    Large,
}

impl BarSize {
    /// Bar thickness in logical pixels (height when horizontal, width when vertical).
    pub fn thickness(self, edge: BarEdge) -> u32 {
        match (self, edge.is_horizontal()) {
            (Self::Small, true) => 32,
            (Self::Medium, true) => 40,
            (Self::Large, true) => 48,
            (Self::Small, false) => 48,
            (Self::Medium, false) => 60,
            (Self::Large, false) => 76,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Companion {
    Murphy,
    Rover,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct GeneralSettings {
    /// Unpinned clips kept in history; older ones are pruned.
    pub history_limit: u32,
    /// Hide DevClip windows from screenshots, screen sharing and recordings.
    pub capture_protection: bool,
    pub bar_enabled: bool,
    pub bar_pet: bool,
    pub companion: Companion,
    pub bar_edge: BarEdge,
    /// Monitor name to dock on; `None` = primary monitor.
    pub bar_monitor: Option<String>,
    pub bar_size: BarSize,
}

impl Default for GeneralSettings {
    fn default() -> Self {
        Self {
            history_limit: DEFAULT_HISTORY_LIMIT,
            capture_protection: true,
            bar_enabled: true,
            bar_pet: false,
            companion: Companion::Murphy,
            bar_edge: BarEdge::Bottom,
            bar_monitor: None,
            bar_size: BarSize::Medium,
        }
    }
}

impl GeneralSettings {
    pub fn validated(&self) -> Self {
        Self {
            history_limit: self.history_limit.clamp(MIN_HISTORY_LIMIT, MAX_HISTORY_LIMIT),
            bar_monitor: self.bar_monitor.clone().filter(|m| !m.trim().is_empty()),
            ..self.clone()
        }
    }
}

fn load_json<T: for<'de> Deserialize<'de> + Default>(conn: &Connection, key: &str) -> T {
    let stored: Option<String> = conn
        .query_row("SELECT value FROM settings WHERE key = ?1", params![key], |row| row.get(0))
        .optional()
        .unwrap_or_else(|err| {
            log::warn!("could not read {key} settings: {err}");
            None
        });
    stored
        .and_then(|json| {
            serde_json::from_str(&json)
                .map_err(|err| log::warn!("stored {key} settings are invalid, using defaults: {err}"))
                .ok()
        })
        .unwrap_or_default()
}

pub(crate) fn save_json<T: Serialize>(conn: &Connection, key: &str, value: &T) -> Result<(), String> {
    let json = serde_json::to_string(value).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, json],
    )
    .map_err(|e| format!("could not save settings: {e}"))?;
    Ok(())
}

pub fn load_general(conn: &Connection) -> GeneralSettings {
    load_json::<GeneralSettings>(conn, GENERAL_SETTINGS_KEY).validated()
}

pub fn save_general(conn: &Connection, settings: &GeneralSettings) -> Result<GeneralSettings, String> {
    let cleaned = settings.validated();
    save_json(conn, GENERAL_SETTINGS_KEY, &cleaned)?;
    Ok(cleaned)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    #[test]
    fn defaults_then_roundtrip() {
        let db = Db::open_in_memory().expect("db");
        let conn = db.conn();
        let defaults = load_ai(&conn);
        assert_eq!(defaults.provider, Provider::Groq);
        assert_eq!(defaults.model(Provider::Anthropic), Provider::Anthropic.default_model());

        let mut custom = AiSettings { provider: Provider::Openrouter, ..AiSettings::default() };
        custom.models.insert(Provider::Openai, "  gpt-x ".into());
        custom.models.insert(Provider::Gemini, "   ".into());
        let saved = save_ai(&conn, &custom).expect("save");
        assert_eq!(saved.model(Provider::Openai), "gpt-x");
        assert_eq!(saved.model(Provider::Gemini), Provider::Gemini.default_model());
        assert_eq!(load_ai(&conn), saved);
    }

    #[test]
    fn upgrades_old_settings_and_retired_models() {
        let db = Db::open_in_memory().expect("db");
        let conn = db.conn();
        let old = r#"{"mode":"auto","groqModel":"openai/gpt-oss-20b","localBaseUrl":"http://localhost:11434/v1","localModel":"q"}"#;
        conn.execute("INSERT INTO settings (key, value) VALUES ('ai', ?1)", params![old]).expect("insert");
        let loaded = load_ai(&conn);
        assert_eq!(loaded.provider, Provider::Groq);
        assert_eq!(loaded.model(Provider::Groq), "openai/gpt-oss-20b");

        let mut retired = AiSettings::default();
        retired.models.insert(Provider::Groq, "llama-3.3-70b-versatile".into());
        save_ai(&conn, &retired).expect("save");
        assert_eq!(load_ai(&conn).model(Provider::Groq), Provider::Groq.default_model());
    }

    #[test]
    fn general_settings_roundtrip_and_clamp() {
        let db = Db::open_in_memory().expect("db");
        let conn = db.conn();
        assert_eq!(load_general(&conn), GeneralSettings::default());
        let legacy: GeneralSettings = serde_json::from_str(r#"{"barEnabled":false}"#).unwrap();
        assert!(!legacy.bar_pet && !legacy.bar_enabled);
        assert_eq!(legacy.companion, Companion::Murphy);
        let custom = GeneralSettings {
            bar_pet: true,
            companion: Companion::Rover,
            history_limit: 5,
            bar_edge: BarEdge::Left,
            bar_monitor: Some("  ".into()),
            ..GeneralSettings::default()
        };
        let saved = save_general(&conn, &custom).expect("save");
        assert_eq!(saved.history_limit, MIN_HISTORY_LIMIT);
        assert_eq!(saved.bar_monitor, None);
        assert_eq!(load_general(&conn), saved);
        assert_eq!(BarSize::Medium.thickness(BarEdge::Left), 60);
    }
}
