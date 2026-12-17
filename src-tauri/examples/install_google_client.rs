//! Install a downloaded Desktop client in the current user's credential store.
fn main() -> Result<(), &'static str> {
    let path = std::env::args_os().nth(1).ok_or("Expected a Google client JSON path")?;
    let raw = std::fs::read_to_string(path).map_err(|_| "Cannot read client JSON")?;
    let data: serde_json::Value = serde_json::from_str(&raw).map_err(|_| "Invalid JSON")?;
    let client = &data["installed"];
    let id = client["client_id"].as_str().ok_or("Expected Desktop client")?;
    let secret = client["client_secret"].as_str().ok_or("Missing secret")?;
    if !id.ends_with(".apps.googleusercontent.com") || id.len() > 300 || secret.is_empty() || secret.len() > 300 {
        return Err("Invalid Desktop credentials");
    }
    let entry = keyring::Entry::new("dev.devclip.app", "google-desktop-client-v1")
        .map_err(|_| "Credential store unavailable")?;
    let value = serde_json::json!({"installed": {"client_id": id, "client_secret": secret}}).to_string();
    match entry.get_password() {
        Ok(old) if old == value => return Ok(()),
        Err(keyring::Error::NoEntry) => (),
        _ => return Err("Cannot safely replace existing credentials"),
    }
    entry.set_password(&value).map_err(|_| "Failed to store credentials")?;
    if entry.get_password().ok().as_ref() != Some(&value) {
        return Err("Credential verification failed");
    }
    Ok(())
}
