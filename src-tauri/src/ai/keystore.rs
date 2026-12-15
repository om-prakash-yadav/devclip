//! API keys in the OS keychain (macOS Keychain, Windows Credential Manager,
//! Linux Secret Service), one entry per provider. Keys are never written to
//! SQLite, logs or disk.

use keyring::Entry;

use super::provider::Provider;

const SERVICE: &str = "dev.devclip.app";

fn entry(provider: Provider) -> Result<Entry, String> {
    Entry::new(SERVICE, provider.key_account()).map_err(|e| format!("keychain unavailable: {e}"))
}

pub fn get_key(provider: Provider) -> Result<Option<String>, String> {
    match entry(provider)?.get_password() {
        Ok(key) => Ok(Some(key)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(err) => Err(format!("could not read {} key from keychain: {err}", provider.label())),
    }
}

pub fn set_key(provider: Provider, key: &str) -> Result<(), String> {
    let key = validate_key(key)?;
    entry(provider)?
        .set_password(key)
        .map_err(|e| format!("could not save {} key to keychain: {e}", provider.label()))
}

pub fn delete_key(provider: Provider) -> Result<(), String> {
    match entry(provider)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(err) => Err(format!("could not remove {} key from keychain: {err}", provider.label())),
    }
}

fn validate_key(key: &str) -> Result<&str, String> {
    let key = key.trim();
    if key.is_empty() {
        return Err("API key can't be empty".into());
    }
    if key.len() > 512 || key.chars().any(char::is_whitespace) {
        return Err("That doesn't look like an API key".into());
    }
    Ok(key)
}

#[cfg(test)]
mod tests {
    use super::validate_key;

    #[test]
    fn validates_keys() {
        assert_eq!(validate_key("  gsk_abc123  "), Ok("gsk_abc123"));
        assert!(validate_key("").is_err());
        assert!(validate_key("two words").is_err());
    }

    /// Touches the real OS keychain (a throwaway entry, deleted afterwards):
    /// `cargo test os_keychain_roundtrip -- --ignored`
    #[test]
    #[ignore]
    fn os_keychain_roundtrip() {
        let entry = keyring::Entry::new(super::SERVICE, "devclip_selftest").expect("entry");
        entry.set_password("selftest-value").expect("set");
        // A fresh Entry proves the value persisted in the OS store, not in memory.
        let reread = keyring::Entry::new(super::SERVICE, "devclip_selftest").expect("entry");
        assert_eq!(reread.get_password().expect("get"), "selftest-value");
        reread.delete_credential().expect("delete");
        assert!(matches!(entry.get_password(), Err(keyring::Error::NoEntry)));
    }
}
