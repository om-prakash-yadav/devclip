//! The cloud AI providers DevClip can talk to. Each has its own API key in
//! the OS keychain; the user picks one as the active provider.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum Provider {
    #[default]
    Groq,
    Openai,
    Anthropic,
    Gemini,
    Openrouter,
}

/// The HTTP protocol a provider speaks.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Wire {
    /// `POST {base}/chat/completions` with a bearer token.
    OpenAiCompatible,
    /// Anthropic's native Messages API (`POST {base}/messages`, `x-api-key`).
    Anthropic,
}

impl Provider {
    pub const ALL: [Provider; 5] =
        [Provider::Groq, Provider::Openai, Provider::Anthropic, Provider::Gemini, Provider::Openrouter];

    pub fn label(self) -> &'static str {
        match self {
            Provider::Groq => "Groq",
            Provider::Openai => "OpenAI",
            Provider::Anthropic => "Anthropic",
            Provider::Gemini => "Google Gemini",
            Provider::Openrouter => "OpenRouter",
        }
    }

    pub fn base_url(self) -> &'static str {
        match self {
            Provider::Groq => "https://api.groq.com/openai/v1",
            Provider::Openai => "https://api.openai.com/v1",
            Provider::Anthropic => "https://api.anthropic.com/v1",
            // Google's own OpenAI-compatible endpoint for the Gemini API.
            Provider::Gemini => "https://generativelanguage.googleapis.com/v1beta/openai",
            Provider::Openrouter => "https://openrouter.ai/api/v1",
        }
    }

    pub fn wire(self) -> Wire {
        match self {
            Provider::Anthropic => Wire::Anthropic,
            _ => Wire::OpenAiCompatible,
        }
    }

    /// Model used until the user picks another (Settings → AI → Test lists
    /// what the key can access).
    pub fn default_model(self) -> &'static str {
        match self {
            // Free tier (Dec 2026): 10 RPM, 100 RPD, 8K TPM.
            Provider::Groq => "openai/gpt-oss-120b",
            Provider::Openai => "gpt-6.1-terra",
            Provider::Anthropic => "claude-opus-5-5",
            Provider::Gemini => "gemini-3.8-flash",
            // Routes each request to one of OpenRouter's free models.
            Provider::Openrouter => "openrouter/free",
        }
    }

    /// Keychain account name for this provider's key. Groq keeps the name
    /// earlier versions used, so an existing key keeps working.
    pub fn key_account(self) -> &'static str {
        match self {
            Provider::Groq => "groq_api_key",
            Provider::Openai => "openai_api_key",
            Provider::Anthropic => "anthropic_api_key",
            Provider::Gemini => "gemini_api_key",
            Provider::Openrouter => "openrouter_api_key",
        }
    }

    /// Upper bound on generated tokens per request.
    pub fn max_output_tokens(self) -> u32 {
        match self {
            // Free-tier token-per-minute budgets are small.
            Provider::Groq => 2_048,
            Provider::Openrouter => 4_096,
            // Reasoning models spend part of this budget thinking.
            Provider::Gemini => 16_000,
            Provider::Openai => 16_000,
            // Streaming, so a generous ceiling costs nothing unless used.
            Provider::Anthropic => 64_000,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_provider_is_configured() {
        for p in Provider::ALL {
            assert!(p.base_url().starts_with("https://"));
            assert!(!p.default_model().is_empty());
            assert!(p.key_account().ends_with("_api_key"));
        }
        assert_eq!(serde_json::to_string(&Provider::Openrouter).unwrap(), "\"openrouter\"");
    }
}
