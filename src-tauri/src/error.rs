use serde::{Serialize, Serializer};

/// Unified error type for IPC commands and background work.
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("database error: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("clipboard error: {0}")]
    Clipboard(String),
    #[error("clip {0} not found")]
    NotFound(i64),
    #[error(transparent)]
    Tauri(#[from] tauri::Error),
    /// A user-facing message, shown as-is.
    #[error("{0}")]
    Message(String),
}

/// Commands surface errors to the frontend as plain strings.
impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;
