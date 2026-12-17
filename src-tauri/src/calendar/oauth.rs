//! Desktop OAuth. Only the system browser sees the Google login.
//! Neither client credentials nor tokens are sent to the WebView.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use rand::{rngs::OsRng, RngCore};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::time::Duration;
use tauri::Url;
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
    time::timeout,
};

const TOKEN: &str = "https://oauth2.googleapis.com/token";
const SCOPES: &str = "https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly";
const INVALID: &str = "Choose the JSON downloaded for a Google Desktop app OAuth client.";
const VAULT: &str = "Cannot access the system credential store.";
pub const EXPIRED: &str = "Google access expired. Reconnect your calendar.";

#[derive(Serialize, Deserialize, Clone)]
pub struct Client {
    client_id: String,
    #[serde(default)]
    client_secret: String,
}

#[derive(Deserialize)]
struct Download {
    installed: Client,
}

#[derive(Deserialize, Serialize)]
pub struct Session {
    client: Client,
    refresh_token: String,
}

#[derive(Deserialize)]
struct Tokens {
    access_token: String,
    expires_in: Option<i64>,
    refresh_token: Option<String>,
    scope: Option<String>,
}

impl Tokens {
    fn into_access(self, now: i64) -> Access {
        // Refresh early, even when the PC has been asleep between syncs.
        let lifetime = self.expires_in.unwrap_or(3600).clamp(0, 3600);
        Access {
            token: self.access_token,
            expires: now + (lifetime - 60).max(0),
        }
    }
}

pub struct Access {
    pub token: String,
    pub expires: i64,
}

fn vault() -> Result<keyring::Entry, String> {
    keyring::Entry::new("dev.devclip.app", "google-calendar-v1").map_err(|_| VAULT.into())
}

pub fn load() -> Result<Option<Session>, String> {
    match vault()?.get_password() {
        Ok(raw) => serde_json::from_str(&raw)
            .map(Some)
            .map_err(|_| EXPIRED.into()),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err(VAULT.into()),
    }
}

pub fn forget() -> Result<(), String> {
    match vault()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err(VAULT.into()),
    }
}

fn parse_client(raw: &str) -> Result<Client, String> {
    let client = serde_json::from_str::<Download>(raw)
        .map_err(|_| INVALID)?
        .installed;
    if !client.client_id.ends_with(".apps.googleusercontent.com")
        || client.client_id.len() > 300
        || client.client_secret.len() > 300
    {
        return Err(INVALID.into());
    }
    Ok(client)
}

pub fn configured() -> Option<Client> {
    let Some(id) = option_env!("DEVCLIP_GOOGLE_CLIENT_ID") else {
        // A per-user Desktop client remains available across local builds.
        let entry = keyring::Entry::new("dev.devclip.app", "google-desktop-client-v1").ok()?;
        return parse_client(&entry.get_password().ok()?).ok();
    };
    Some(Client {
        client_id: id.to_owned(),
        client_secret: option_env!("DEVCLIP_GOOGLE_CLIENT_SECRET")
            .unwrap_or_default()
            .to_owned(),
    })
}

pub async fn get_client() -> Result<Client, String> {
    if let Some(client) = configured() {
        return Ok(client);
    }
    if let Ok(Some(session)) = load() {
        return Ok(session.client);
    }
    let file = rfd::AsyncFileDialog::new()
        .set_title("Select Google Desktop OAuth client JSON")
        .add_filter("Google client", &["json"])
        .pick_file()
        .await
        .ok_or("No file selected.")?;
    if file.path().metadata().map_err(|_| INVALID)?.len() > 32768 {
        return Err(INVALID.into());
    }
    parse_client(&std::fs::read_to_string(file.path()).map_err(|_| INVALID)?)
}

fn random() -> String {
    let mut bytes = [0; 32];
    OsRng.fill_bytes(&mut bytes);
    B64.encode(bytes)
}

fn callback(line: &str, state: &str) -> Option<Result<String, String>> {
    let target = line.strip_prefix("GET /?")?.split_whitespace().next()?;
    let url = Url::parse(&format!("http://127.0.0.1/?{target}")).ok()?;
    let param = |key: &str| {
        url.query_pairs()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.into_owned())
    };
    if param("state")?.as_str() != state {
        return None;
    }
    Some(
        param("code")
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "Sign-in cancelled or permission denied.".into()),
    )
}

async fn wait_for_code(listener: TcpListener, state: &str) -> Result<String, String> {
    loop {
        let (mut socket, _) = listener
            .accept()
            .await
            .map_err(|_| "Could not receive Google sign-in.")?;
        let mut line = String::new();
        use tokio::io::AsyncReadExt;
        let mut input = BufReader::new((&mut socket).take(8192));
        if !matches!(
            timeout(Duration::from_secs(3), input.read_line(&mut line)).await,
            Ok(Ok(_))
        ) {
            continue;
        }
        let result = callback(&line, state);
        let body = match &result {
            Some(Ok(_))=>"Authorization received. Return to DevClip Settings > Calendar to check the connection. You can close this tab.",
            Some(Err(_))=>"Google Calendar access was not granted. You can close this tab.",
            None=>"Invalid callback.",
        };
        let _ = socket.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: text/plain; charset=utf-8\r\nReferrer-Policy: no-referrer\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}").as_bytes()).await;
        if let Some(result) = result {
            return result;
        }
    }
}

async fn tokens(
    http: &reqwest::Client,
    client: &Client,
    grant: &[(&str, &str)],
) -> Result<Tokens, String> {
    let mut form = grant.to_vec();
    form.push(("client_id", &client.client_id));
    if !client.client_secret.is_empty() {
        form.push(("client_secret", &client.client_secret));
    }
    let response = http
        .post(TOKEN)
        .form(&form)
        .send()
        .await
        .map_err(|_| "Cannot reach Google. Check your internet connection.")?;
    if !response.status().is_success() {
        return Err(if response.status().is_client_error() && response.status().as_u16() != 429 {
            if grant.contains(&("grant_type", "refresh_token")) { EXPIRED } else {
                "Google rejected sign-in. Check your account’s app permissions and retry."
            }
        } else {
            "Google sign-in unavailable. Try again shortly."
        }
        .into());
    }
    let tokens: Tokens = response
        .json()
        .await
        .map_err(|_| "Invalid Google sign-in response.")?;
    if let Some(scope) = &tokens.scope {
        if !SCOPES
            .split_whitespace()
            .all(|s| scope.split_whitespace().any(|v| v == s))
        {
            return Err("Grant both read-only calendar permissions to connect.".into());
        }
    }
    Ok(tokens)
}

pub async fn connect(http: &reqwest::Client) -> Result<Access, String> {
    let client = get_client().await?;
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|_| "Cannot start local sign-in listener.")?;
    let redirect = format!(
        "http://{}/",
        listener
            .local_addr()
            .map_err(|_| "Local sign-in unavailable.")?
    );
    let state = random();
    let verifier = random();
    let challenge = B64.encode(Sha256::digest(verifier.as_bytes()));
    let mut url = Url::parse("https://accounts.google.com/o/oauth2/v2/auth").unwrap();
    url.query_pairs_mut().extend_pairs([
        ("client_id", client.client_id.as_str()),
        ("response_type", "code"),
        ("redirect_uri", &redirect),
        ("scope", SCOPES),
        ("access_type", "offline"),
        ("prompt", "consent select_account"),
        ("state", &state),
        ("code_challenge", &challenge),
        ("code_challenge_method", "S256"),
    ]);
    open::that(url.as_str()).map_err(|_| "Could not open your browser.")?;
    let code = timeout(Duration::from_secs(240), wait_for_code(listener, &state))
        .await
        .map_err(|_| "Sign-in timed out. Try again.")??;
    let mut t = tokens(
        http,
        &client,
        &[
            ("grant_type", "authorization_code"),
            ("code", &code),
            ("code_verifier", &verifier),
            ("redirect_uri", &redirect),
        ],
    )
    .await?;
    let session = Session {
        client,
        refresh_token: t.refresh_token.take().ok_or("No offline access. Retry sign-in.")?,
    };
    vault()?
        .set_password(&serde_json::to_string(&session).map_err(|_| VAULT)?)
        .map_err(|_| VAULT)?;
    Ok(t.into_access(chrono::Utc::now().timestamp()))
}

pub async fn refresh(http: &reqwest::Client, session: &Session) -> Result<Access, String> {
    let t = tokens(
        http,
        &session.client,
        &[
            ("grant_type", "refresh_token"),
            ("refresh_token", &session.refresh_token),
        ],
    )
    .await?;
    Ok(t.into_access(chrono::Utc::now().timestamp()))
}

pub async fn revoke(http: &reqwest::Client, session: Session) -> bool {
    http.post("https://oauth2.googleapis.com/revoke")
        .form(&[("token", session.refresh_token)])
        .send()
        .await
        .is_ok_and(|r| r.status().is_success())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn honours_expiry_with_a_refresh_margin() {
        for (seconds, expected) in [(120, 60), (10, 0), (3600, 3540)] {
            let t: Tokens = serde_json::from_value(serde_json::json!({
                "access_token": "sample", "expires_in": seconds
            })).unwrap();
            assert_eq!(t.into_access(100).expires, 100 + expected);
        }
    }

    #[test]
    fn bundled_desktop_client_needs_no_file_picker() {
        if option_env!("DEVCLIP_GOOGLE_CLIENT_ID").is_some() {
            let client = configured().expect("missing bundled client");
            assert!(client.client_id.ends_with(".apps.googleusercontent.com"));
            assert!(!client.client_secret.is_empty());
        }
    }
    #[test]
    fn verifies_redirect_state_and_path() {
        assert!(callback("GET /?state=bad&code=abc HTTP/1.1", "good").is_none());
        assert!(callback("GET /other?state=good&code=abc HTTP/1.1", "good").is_none());
        assert!(callback("GET /?state=good&error=denied HTTP/1.1", "good")
            .unwrap()
            .is_err());
        assert_eq!(
            callback("GET /?state=good&code=a%2Fb HTTP/1.1", "good")
                .unwrap()
                .unwrap(),
            "a/b"
        );
    }
    #[test]
    fn rejects_web_and_service_clients() {
        assert!(parse_client(r#"{"web":{"client_id":"id.apps.googleusercontent.com"}}"#).is_err());
        assert!(
            parse_client(r#"{"installed":{"client_id":"id.apps.googleusercontent.com"}}"#).is_ok()
        );
    }
}
