//! Local Secret Guard: detects credentials in clipboard text and masks them.
//!
//! Detection combines provider-specific regexes with a Shannon-entropy scan
//! for unknown high-randomness tokens. Everything runs locally; masked text
//! is what must be used for any display-by-default or external API call.

use std::collections::HashMap;
use std::sync::LazyLock;

use regex::Regex;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Finding {
    pub kind: &'static str,
    /// Byte range of the secret value inside the scanned text.
    pub start: usize,
    pub end: usize,
}

struct Rule {
    kind: &'static str,
    re: Regex,
    /// Capture group holding the secret (0 = whole match). Lets us mask only
    /// the value in `PASSWORD=hunter2`, keeping the key name readable.
    group: usize,
}

const RULE_DEFS: &[(&str, &str, usize)] = &[
    (
        "private_key",
        r"(?s)-----BEGIN[A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----.*?(?:-----END[A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|\z)",
        0,
    ),
    ("aws_access_key", r"\b(?:AKIA|ASIA|ABIA|ACCA|AGPA|AIDA|AROA|ANPA|ANVA|AIPA)[0-9A-Z]{16}\b", 0),
    (
        "aws_secret_key",
        r#"(?i)aws[\w.\-]*(?:secret|sec)[\w.\-]*["']?\s*[:=]\s*["']?([A-Za-z0-9/+]{40})"#,
        1,
    ),
    ("jwt", r"\beyJ[A-Za-z0-9_-]{5,}\.eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{10,}", 0),
    ("github_token", r"\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})", 0),
    ("gitlab_token", r"\bglpat-[A-Za-z0-9_-]{20,}", 0),
    ("slack_token", r"\bxox[abposr]-[A-Za-z0-9-]{10,}", 0),
    ("stripe_key", r"\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}", 0),
    ("google_api_key", r"\bAIza[0-9A-Za-z_-]{35}", 0),
    ("ai_api_key", r"\b(?:sk-(?:proj-|ant-(?:api\d+-)?)?[A-Za-z0-9_-]{20,}|gsk_[A-Za-z0-9]{20,})", 0),
    ("npm_token", r"\bnpm_[A-Za-z0-9]{36}\b", 0),
    ("connection_string_password", r"(?i)\b[a-z][a-z0-9+.-]*://[^\s:/@]+:([^\s@/]+)@", 1),
    (
        "env_secret",
        r#"(?im)^[ \t]*(?:export[ \t]+)?[\w.-]*(?:secret|passw(?:or)?d|pwd|token|api[_-]?key|access[_-]?key|private[_-]?key|credentials?|auth)[\w.-]*["']?[ \t]*[=:][ \t]*["']?([^\s"'#,;]{6,})"#,
        1,
    ),
];

static RULES: LazyLock<Vec<Rule>> = LazyLock::new(|| {
    RULE_DEFS
        .iter()
        .filter_map(|&(kind, pattern, group)| match Regex::new(pattern) {
            Ok(re) => Some(Rule { kind, re, group }),
            Err(err) => {
                log::error!("secret rule {kind} failed to compile: {err}");
                None
            }
        })
        .collect()
});

static TOKEN_RE: LazyLock<Option<Regex>> =
    LazyLock::new(|| Regex::new(r"[A-Za-z0-9+/=_-]{24,}").ok());

static DOTTED_IDENT_RE: LazyLock<Option<Regex>> =
    LazyLock::new(|| Regex::new(r"^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+(?:\(\))?$").ok());

const ENTROPY_THRESHOLD: f64 = 4.0;

/// Scan `text` and return non-overlapping findings sorted by position.
pub fn scan(text: &str) -> Vec<Finding> {
    let mut findings = Vec::new();

    for rule in RULES.iter() {
        for caps in rule.re.captures_iter(text) {
            let Some(m) = caps.get(rule.group) else { continue };
            if rule.kind == "env_secret" && is_benign_env_value(m.as_str()) {
                continue;
            }
            findings.push(Finding { kind: rule.kind, start: m.start(), end: m.end() });
        }
    }

    if let Some(token_re) = TOKEN_RE.as_ref() {
        for m in token_re.find_iter(text) {
            let overlaps = findings.iter().any(|f| m.start() < f.end && f.start < m.end());
            if !overlaps && is_high_entropy_secret(m.as_str()) {
                findings.push(Finding { kind: "high_entropy_string", start: m.start(), end: m.end() });
            }
        }
    }

    merge(findings)
}

pub fn is_sensitive(text: &str) -> bool {
    !scan(text).is_empty()
}

/// Replace every finding with a `[REDACTED:<kind>]` marker.
pub fn mask_with(text: &str, findings: &[Finding]) -> String {
    let mut out = String::with_capacity(text.len());
    let mut cursor = 0;
    for f in findings {
        if f.start < cursor || f.end > text.len() {
            continue;
        }
        out.push_str(&text[cursor..f.start]);
        out.push_str("[REDACTED:");
        out.push_str(f.kind);
        out.push(']');
        cursor = f.end;
    }
    out.push_str(&text[cursor..]);
    out
}

pub fn mask(text: &str) -> String {
    mask_with(text, &scan(text))
}

/// Distinct finding kinds, in order of first appearance.
pub fn kinds(findings: &[Finding]) -> Vec<String> {
    let mut seen = Vec::new();
    for f in findings {
        if !seen.iter().any(|k: &String| k == f.kind) {
            seen.push(f.kind.to_string());
        }
    }
    seen
}

fn merge(mut findings: Vec<Finding>) -> Vec<Finding> {
    // Earliest start first; for equal starts prefer the longer (more specific) match.
    findings.sort_by(|a, b| a.start.cmp(&b.start).then(b.end.cmp(&a.end)));
    let mut merged: Vec<Finding> = Vec::with_capacity(findings.len());
    for f in findings {
        match merged.last_mut() {
            Some(last) if f.start < last.end => last.end = last.end.max(f.end),
            _ => merged.push(f),
        }
    }
    merged
}

fn is_benign_env_value(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    matches!(lower.as_str(), "true" | "false" | "null" | "none" | "undefined" | "changeme" | "required" | "bearer" | "basic" | "digest")
        || value.starts_with('$')
        || value.starts_with("process.env")
        || value.starts_with("os.environ")
        || value.starts_with("env(")
        || lower.starts_with("http://")
        || lower.starts_with("https://")
        || value.chars().all(|c| c == '*' || c == 'x' || c == 'X' || c == '.')
        || DOTTED_IDENT_RE.as_ref().is_some_and(|re| re.is_match(value))
}

fn is_high_entropy_secret(token: &str) -> bool {
    let token = token.trim_end_matches('=');
    if token.len() < 24 {
        return false;
    }
    // Hex digests, git SHAs and UUIDs are everyday developer data, not secrets.
    if token.chars().all(|c| c.is_ascii_hexdigit() || c == '-') {
        return false;
    }
    // Path-like strings (a/b/c/d) are usually file paths.
    if token.matches('/').count() >= 3 {
        return false;
    }
    let has_upper = token.chars().any(|c| c.is_ascii_uppercase());
    let has_lower = token.chars().any(|c| c.is_ascii_lowercase());
    let digits = token.chars().filter(|c| c.is_ascii_digit()).count();
    has_upper && has_lower && digits >= 2 && shannon_entropy(token) >= ENTROPY_THRESHOLD
}

fn shannon_entropy(s: &str) -> f64 {
    let mut counts: HashMap<char, usize> = HashMap::new();
    for c in s.chars() {
        *counts.entry(c).or_default() += 1;
    }
    let len = s.chars().count() as f64;
    counts
        .values()
        .map(|&n| {
            let p = n as f64 / len;
            -p * p.log2()
        })
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kinds_of(text: &str) -> Vec<String> {
        kinds(&scan(text))
    }

    #[test]
    fn detects_aws_keys() {
        assert_eq!(kinds_of("key = AKIAIOSFODNN7EXAMPLE"), ["aws_access_key"]);
        let masked = mask("aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY");
        assert_eq!(masked, "aws_secret_access_key = [REDACTED:aws_secret_key]");
    }

    #[test]
    fn detects_jwt() {
        let jwt = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
        let masked = mask(&format!("Authorization: Bearer {jwt}"));
        assert_eq!(masked, "Authorization: Bearer [REDACTED:jwt]");
    }

    #[test]
    fn detects_private_keys_even_when_truncated() {
        let pem = "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----\ntrailing";
        assert_eq!(mask(pem), "[REDACTED:private_key]\ntrailing");
        assert_eq!(mask("-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNz"), "[REDACTED:private_key]");
    }

    #[test]
    fn masks_only_env_values() {
        let env = "DATABASE_PASSWORD=hunter2hunter2\nPORT=8080\nexport API_KEY=\"abc123xyz789\"";
        assert_eq!(
            mask(env),
            "DATABASE_PASSWORD=[REDACTED:env_secret]\nPORT=8080\nexport API_KEY=\"[REDACTED:env_secret]\""
        );
    }

    #[test]
    fn masks_connection_string_password() {
        assert_eq!(
            mask("postgres://admin:s3cr3tP4ss@db.internal:5432/app"),
            "postgres://admin:[REDACTED:connection_string_password]@db.internal:5432/app"
        );
    }

    #[test]
    fn detects_provider_tokens() {
        assert_eq!(kinds_of("ghp_aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789"), ["github_token"]);
        assert_eq!(kinds_of("GROQ=gsk_abcdefghijklmnopqrstuvwxyz012345"), ["ai_api_key"]);
        assert_eq!(kinds_of("sk_live_abcdefghijklmnop1234"), ["stripe_key"]);
    }

    #[test]
    fn detects_unknown_high_entropy_tokens() {
        assert_eq!(kinds_of("value: Zx9qL2mVr7TfK4pWn8YbC3hJ"), ["high_entropy_string"]);
    }

    #[test]
    fn ignores_everyday_developer_text() {
        assert!(!is_sensitive("commit 3f786850e387550fdab836ed7e6dc881de23001b"));
        assert!(!is_sensitive("id: 123e4567-e89b-12d3-a456-426614174000"));
        assert!(!is_sensitive("const password = req.body.password;"));
        assert!(!is_sensitive("password: process.env.DB_PASSWORD"));
        assert!(!is_sensitive("src/components/HistoryList/HistoryListItem.tsx"));
        assert!(!is_sensitive("useCallbackWithDependencies and somethingElseEntirely"));
        assert!(!is_sensitive("SELECT * FROM users WHERE id = 1"));
    }
}
