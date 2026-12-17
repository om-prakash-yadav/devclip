//! Heuristic content-type detection for captured clipboard text.

use std::sync::LazyLock;

use regex::Regex;
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ContentType {
    Code,
    Json,
    Sql,
    Url,
    ErrorLog,
    Color,
    Email,
    Phone,
    Path,
    Markdown,
    Command,
    PlainText,
}

impl ContentType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Code => "code",
            Self::Json => "json",
            Self::Sql => "sql",
            Self::Url => "url",
            Self::ErrorLog => "error_log",
            Self::Color => "color",
            Self::Email => "email",
            Self::Phone => "phone",
            Self::Path => "path",
            Self::Markdown => "markdown",
            Self::Command => "command",
            Self::PlainText => "plain_text",
        }
    }
}

/// Compile a hard-coded pattern. These are constants covered by unit tests,
/// so a failure is a programming error; we still degrade to "never matches"
/// instead of panicking inside the watcher thread.
fn re(pattern: &str) -> Regex {
    Regex::new(pattern).unwrap_or_else(|err| {
        log::error!("invalid classifier regex {pattern:?}: {err}");
        Regex::new(r"[^\s\S]").expect("trivial regex compiles")
    })
}

static COLOR_RE: LazyLock<Regex> = LazyLock::new(|| {
    re(concat!(
        r"(?i)^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})",
        r"|rgba?\(\s*\d{1,3}%?\s*[, ]\s*\d{1,3}%?\s*[, ]\s*\d{1,3}%?\s*(?:[,/]\s*[\d.]+%?\s*)?\)",
        r"|hsla?\(\s*[\d.]+(?:deg)?\s*[, ]\s*[\d.]+%\s*[, ]\s*[\d.]+%\s*(?:[,/]\s*[\d.]+%?\s*)?\))$",
    ))
});

static URL_RE: LazyLock<Regex> = LazyLock::new(|| {
    re(r"(?i)^(?:(?:https?|wss?|ftp|file)://\S+|www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+\S*)$")
});

/// Unambiguous stack-trace / crash signatures from common runtimes.
static ERROR_STRONG_RE: LazyLock<Regex> = LazyLock::new(|| {
    re(concat!(
        r"(?m)Traceback \(most recent call last\)",
        r"|^\s+at\s+\S+.*[(\s]\S+:\d+(?::\d+)?\)?\s*$", // JS / Java / C# frames
        r"|^\s*File .+, line \d+",                       // Python frames
        r"|thread '.*' panicked at",                     // Rust
        r"|Exception in thread ",                        // JVM
        r"|^\s*Caused by: ",
        r"|^goroutine \d+ \[",                           // Go
        r"|^\s*#\d+\s+0x[0-9a-fA-F]+",                   // native backtraces
        r"|Unhandled (?:exception|rejection)",
    ))
});

static ERROR_SIGNATURE_RE: LazyLock<Regex> = LazyLock::new(|| {
    re(r"(?m)(?:^\s*(?i:(?:error|failed|fatal|critical|panic|exception)\s*[:\[]|\[error\])|\b[A-Za-z]+(?:Exception|Error)\b\s*[:(]|\b(?:ECONNREFUSED|ECONNRESET|EADDRINUSE|ENOENT|EACCES|EPERM|ETIMEDOUT|ENOTFOUND)\b|\b(?:ERROR|FATAL|CRITICAL)\b[:\s]|\bexit (?:code|status) -?\d+|\bstatus code [45]\d\d|\b\d{1,3}(?:\.\d{1,3}){3}:\d{2,5}\b.*\bfailed\b)")
});

static EMAIL_RE: LazyLock<Regex> = LazyLock::new(|| {
    re(r"(?i)^[a-z0-9_%+.'-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,63}$")
});
static DOMAIN_RE: LazyLock<Regex> = LazyLock::new(|| {
    re(r"(?i)^(?:localhost:\d{1,5}|(?:[a-z0-9-]+\.)+(?:com|org|net|io|co|edu|gov|dev|ai|app|in|uk|me|info|tech|xyz)(?::\d{1,5})?)(?:[/?#]\S*)?$")
});
static PATH_RE: LazyLock<Regex> = LazyLock::new(|| {
    re(r"^(?:[A-Za-z]:[\\/]|\\\\[^\\]+\\|%[\w()]+%\\|~[\\/]|\.{1,2}[\\/]|/(?:[^/\s]+/))[^\r\n]+$")
});
static PHONE_RE: LazyLock<Regex> = LazyLock::new(|| {
    re(r"^\+?(?:\([0-9]{1,5}\)|[0-9])[0-9 ().-]*[0-9]$")
});
static COMMAND_RE: LazyLock<Regex> = LazyLock::new(|| {
    re(r"^(?:\$\s+\S+|(?:npm|npx|pnpm|yarn|bun|git|docker|kubectl|cargo|rustup|pip3?|brew|apt(?:-get)?|curl|wget|sudo|chmod|mkdir|rm|winget|pwsh|ssh|python3?|node|dotnet)\s+\S+|go\s+(?:run|build|mod|get|test|install)\b|(?:Get|Set|New|Remove|Invoke|Start|Stop|Copy|Move|Select|Write)-[A-Z]\w+)")
});
static MARKDOWN_RE: LazyLock<Regex> = LazyLock::new(|| {
    re(r"(?m)^(?:#{1,6}\s+\S|[\x60]{3}|- \[[ xX]\] |\[[^\]\n]+\]\(https?://)")
});

static SQL_RE: LazyLock<Regex> = LazyLock::new(|| {
    re(concat!(
        r"(?is)^\s*(?:--[^\n]*\n\s*)*(?:",
        r"select\b.+\bfrom\b",
        r"|insert\s+into\b",
        r"|update\s+\S+\s+set\b",
        r"|delete\s+from\b",
        r"|create\s+(?:or\s+replace\s+)?(?:temp(?:orary)?\s+)?(?:unique\s+)?(?:table|index|view|function|trigger|schema|database|procedure)\b",
        r"|alter\s+table\b",
        r"|drop\s+(?:table|index|view|schema|database)\b",
        r"|truncate\s+(?:table\s+)?\S+",
        r"|with\s+(?:recursive\s+)?\w+\s+as\s*\(",
        r"|explain\s+(?:analyze\s+)?select\b",
        r")",
    ))
});

static CODE_LINE_RE: LazyLock<Regex> = LazyLock::new(|| {
    re(concat!(
        r"^\s*(?:",
        r"(?:pub(?:\(\w+\))?\s+)?(?:async\s+)?fn\s+\w+\s*[<(]",
        r"|(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*[\w$]*\s*\(",
        r"|(?:export\s+)?(?:const|let|var)\s+(?:mut\s+)?[\w$]+(?:\s*:\s*[\w<>\[\]|&, .]+)?\s*[=;]",
        r"|(?:export\s+)?(?:const|let|var)\s+[{\[]",
        r"|(?:export\s+)?(?:interface|enum|struct|trait)\s+\w+\s*(?:<[^>]*>)?\s*\{?\s*$",
        r"|(?:export\s+)?type\s+\w+(?:<[^>]*>)?\s*=",
        r"|(?:export\s+)?(?:abstract\s+)?class\s+\w+(?:\s+(?:extends|implements)\s+[\w.<>, ]+)?\s*[{(:]?\s*$",
        r"|impl(?:<[^>]*>)?\s+[\w:<>]+(?:\s+for\s+[\w:<>]+)?\s*\{?\s*$",
        r"|def\s+\w+\s*\(",
        r"|import\s+(?:[\w$]+\s*,?\s*)?(?:\{[^}]*\}|\*\s+as\s+\w+)?\s*(?:from\s+)?['\x22]|import\s+[\w.]+;?\s*$|from\s+[\w.]+\s+import\b",
        r"|use\s+\w+(?:::[\w{}*, ]+)+;?\s*$",
        r"|#include\s*[<\x22]|#define\s|package\s+[\w.]+;?\s*$|func\s+(?:\([^)]*\)\s*)?\w*\s*\(",
        r"|(?:public|private|protected|static|final)\s+(?:[\w<>\[\]]+\s+)*[\w<>\[\]]+\s*[(=;{]",
        r"|return\s*(?:[\w.$()\[\]'\x22]+\s*)?;?\s*$",
        r"|(?:if|for|while|switch|catch)\s*\(|else\s*(?:\{|:|if\b)|try\s*[{:]",
        r"|@\w+(?:\(.*\))?\s*$",
        r"|<\/?[a-zA-Z][\w-]*(?:\s[^>]*)?\/?>",
        r"|\$\s+\S+",
        r"|(?:npm|npx|pnpm|yarn|bun|git|docker|kubectl|cargo|rustup|pip3?|brew|apt(?:-get)?|curl|wget|sudo|chmod|mkdir|rm)\s+-{0,2}[\w.@/:=-]+",
        r"|export\s+[A-Z_][A-Z0-9_]*=",
        r")",
    ))
});

static CODE_TAIL_RE: LazyLock<Regex> =
    LazyLock::new(|| re(r"(?:[;{}]|\)\s*:|=>|\)\s*\{?|\],?|\},?)\s*$"));

static CODE_TOKEN_RE: LazyLock<Regex> =
    LazyLock::new(|| re(r"=>|->|::|===|!==|!=|==|&&|\|\||\+=|:=|\w+\(.*\)|\w+\.\w+\("));

pub fn classify(text: &str) -> ContentType {
    let t = text.trim();
    if t.is_empty() {
        ContentType::PlainText
    } else if COLOR_RE.is_match(t) {
        ContentType::Color
    } else if EMAIL_RE.is_match(t) {
        ContentType::Email
    } else if !t.contains(['\n', '\r']) && PATH_RE.is_match(t.trim_matches('"')) {
        ContentType::Path
    } else if t.len() <= 30 && PHONE_RE.is_match(t)
        && (10..=15).contains(&t.bytes().filter(u8::is_ascii_digit).count())
        && (t.starts_with('+') || !t.contains('.') && t.matches('-').count() <= 2) {
        ContentType::Phone
    } else if is_url(t) || DOMAIN_RE.is_match(t) {
        ContentType::Url
    } else if is_json(t) {
        ContentType::Json
    } else if SQL_RE.is_match(t) {
        ContentType::Sql
    } else if !t.contains('\n') && COMMAND_RE.is_match(t) {
        ContentType::Command
    } else if MARKDOWN_RE.is_match(t) {
        ContentType::Markdown
    } else if is_error_log(t) {
        ContentType::ErrorLog
    } else if is_code(t) {
        ContentType::Code
    } else {
        ContentType::PlainText
    }
}

fn is_url(t: &str) -> bool {
    !t.contains(char::is_whitespace) && URL_RE.is_match(t)
}

fn is_json(t: &str) -> bool {
    let framed = (t.starts_with('{') && t.ends_with('}')) || (t.starts_with('[') && t.ends_with(']'));
    framed && t.len() >= 2 && serde_json::from_str::<serde_json::Value>(t).is_ok()
}

fn is_error_log(t: &str) -> bool {
    if ERROR_STRONG_RE.is_match(t) {
        return true;
    }
    ERROR_SIGNATURE_RE.is_match(t)
}

fn is_code(t: &str) -> bool {
    let lines: Vec<&str> = t.lines().filter(|l| !l.trim().is_empty()).collect();
    if lines.is_empty() {
        return false;
    }
    let hits = lines
        .iter()
        .filter(|line| {
            CODE_LINE_RE.is_match(line)
                || (CODE_TAIL_RE.is_match(line) && CODE_TOKEN_RE.is_match(line))
                || line.trim_end().ends_with('{')
        })
        .count();

    if lines.len() == 1 {
        return hits == 1;
    }
    let symbols = t.chars().filter(|c| "{}[]();=<>".contains(*c)).count();
    let density = symbols as f64 / t.chars().count().max(1) as f64;
    hits * 10 >= lines.len() * 3 || (hits >= 1 && density > 0.06)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ContentType::*;

    #[test]
    fn detects_urls() {
        assert_eq!(classify("https://github.com/tauri-apps/tauri/issues?q=is%3Aopen"), Url);
        assert_eq!(classify("www.example.com/docs"), Url);
        assert_eq!(classify("see https://example.com for details"), PlainText);
    }

    #[test]
    fn detects_json() {
        assert_eq!(classify(r#"{"name": "devclip", "tags": [1, 2]}"#), Json);
        assert_eq!(classify("[1, 2, 3]"), Json);
        assert_ne!(classify("{ not: json }"), Json);
    }

    #[test]
    fn detects_error_logs() {
        assert_eq!(classify("Bind for 0.0.0.0:8080 failed: port is already allocated"), ErrorLog);
        assert_eq!(
            classify("Traceback (most recent call last):\n  File \"app.py\", line 3, in <module>\nKeyError: 'x'"),
            ErrorLog
        );
        assert_eq!(
            classify("TypeError: Cannot read properties of undefined (reading 'map')\n    at App (App.tsx:12:5)"),
            ErrorLog
        );
        assert_eq!(classify("thread 'main' panicked at src/main.rs:4:5:\nboom"), ErrorLog);
        assert_eq!(classify("Error: connect ECONNREFUSED 127.0.0.1:5432"), ErrorLog);
    }

    #[test]
    fn detects_sql() {
        assert_eq!(classify("SELECT id, name FROM users WHERE id = 1"), Sql);
        assert_eq!(classify("-- migrate\ncreate table t (id int);"), Sql);
        assert_eq!(classify("WITH recent AS (SELECT 1) SELECT * FROM recent"), Sql);
        assert_eq!(classify("update users set name = 'x' where id = 2"), Sql);
    }

    #[test]
    fn detects_code() {
        assert_eq!(classify("const x = useMemo(() => compute(a), [a]);"), Code);
        assert_eq!(classify("fn main() {\n    println!(\"hi\");\n}"), Code);
        assert_eq!(classify("def handler(event):\n    return event['body']"), Code);
        assert_eq!(classify("docker compose up -d --build"), Command);
        assert_eq!(classify("<div className=\"p-4\">hello</div>"), Code);
    }

    #[test]
    fn detects_colors() {
        for c in ["#fff", "#1E293B", "#11223344", "rgb(30, 41, 59)", "rgba(0 0 0 / 50%)", "hsl(222deg 47% 11%)"] {
            assert_eq!(classify(c), Color, "{c}");
        }
        assert_ne!(classify("#hashtag"), Color);
        assert_ne!(classify("#123 is the issue"), Color);
    }

    #[test]
    fn everyday_categories() {
        for (input, expected) in [
            ("alex+work@example.org", Email),
            ("+91 98765 43210", Phone),
            ("2026-12-17", PlainText),
            (r"C:\My Tools\app.exe", Path),
            ("~/Documents/notes.md", Path),
            ("example.org/docs", Url),
            ("localhost:8080/test", Url),
            ("# Plan\n- [ ] Review", Markdown),
            ("git status", Command),
            ("Get-Process", Command),
            ("go to the store", PlainText),
            ("I cannot fix the timeout error and the request failed.", PlainText),
            ("SELECT error FROM errors WHERE failed = 1", Sql),
        ] {
            assert_eq!(classify(input), expected, "{input}");
        }
    }

    #[test]
    fn detects_plain_text() {
        assert_eq!(classify("Remember to buy milk and eggs"), PlainText);
        assert_eq!(classify("The meeting moved to Thursday.\nBring the slides."), PlainText);
        assert_eq!(classify("let me know when you are free"), PlainText);
        assert_eq!(classify("use this approach instead"), PlainText);
        assert_eq!(classify("return the books by Friday"), PlainText);
        assert_eq!(classify("private equity is a big topic"), PlainText);
        assert_eq!(classify("class starts at 9am tomorrow"), PlainText);
    }
}
