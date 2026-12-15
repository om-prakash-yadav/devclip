//! SQLite storage: connection handling, migrations and queries.

pub mod queries;
pub mod schema;

use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use rusqlite::Connection;

/// Cheaply clonable handle to the single SQLite connection.
///
/// Access is serialized through a mutex; every query DevClip runs is short,
/// so contention between the watcher thread and IPC commands is negligible.
#[derive(Clone)]
pub struct Db(Arc<Mutex<Connection>>);

impl Db {
    pub fn open(path: &Path) -> rusqlite::Result<Self> {
        let conn = Connection::open(path)?;
        Self::configure(conn)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> rusqlite::Result<Self> {
        Self::configure(Connection::open_in_memory()?)
    }

    fn configure(conn: Connection) -> rusqlite::Result<Self> {
        conn.busy_timeout(Duration::from_secs(3))?;
        // journal_mode returns a row, so it needs the "and_check" variant.
        conn.pragma_update_and_check(None, "journal_mode", "WAL", |row| row.get::<_, String>(0))?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        schema::migrate(&conn)?;
        Ok(Self(Arc::new(Mutex::new(conn))))
    }

    /// Lock the connection. A poisoned lock is recovered rather than
    /// propagated: SQLite keeps its own consistency guarantees.
    pub fn conn(&self) -> MutexGuard<'_, Connection> {
        self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}
