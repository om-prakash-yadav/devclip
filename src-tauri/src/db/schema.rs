//! Versioned schema migrations tracked with `PRAGMA user_version`.

use rusqlite::Connection;

/// Each entry is applied once, in order. Never edit a shipped migration;
/// append a new one instead.
const MIGRATIONS: &[&str] = &[
    // v1 — clips table + external-content FTS5 index kept in sync by triggers.
    r#"
    CREATE TABLE clips (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        content       TEXT    NOT NULL,
        hash          TEXT    NOT NULL UNIQUE,
        content_type  TEXT    NOT NULL DEFAULT 'plain_text',
        is_sensitive  INTEGER NOT NULL DEFAULT 0,
        embedding     BLOB,
        created_at    INTEGER NOT NULL
    );
    CREATE INDEX idx_clips_created_at ON clips(created_at DESC);

    CREATE VIRTUAL TABLE clips_fts USING fts5(
        content,
        content = 'clips',
        content_rowid = 'id',
        tokenize = 'unicode61 remove_diacritics 2'
    );

    CREATE TRIGGER clips_ai AFTER INSERT ON clips BEGIN
        INSERT INTO clips_fts(rowid, content) VALUES (new.id, new.content);
    END;
    CREATE TRIGGER clips_ad AFTER DELETE ON clips BEGIN
        INSERT INTO clips_fts(clips_fts, rowid, content) VALUES ('delete', old.id, old.content);
    END;
    CREATE TRIGGER clips_au AFTER UPDATE OF content ON clips BEGIN
        INSERT INTO clips_fts(clips_fts, rowid, content) VALUES ('delete', old.id, old.content);
        INSERT INTO clips_fts(rowid, content) VALUES (new.id, new.content);
    END;
    "#,
    // v2 — record which model produced each embedding, so changing models
    // re-indexes old clips instead of mixing incompatible vector spaces.
    r#"
    ALTER TABLE clips ADD COLUMN embedding_model TEXT;
    "#,
    // v3 — non-secret app settings as JSON values. API keys never go here;
    // they live in the OS keychain (see ai::keystore).
    r#"
    CREATE TABLE settings (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );
    "#,
    // v4 — pinned clips, and non-text clips: `kind` is text | image | files.
    // Images keep a full PNG in `data` and a small PNG preview in `thumb`;
    // `content` holds a searchable description ("Image 1920 × 1080", file paths).
    r#"
    ALTER TABLE clips ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE clips ADD COLUMN kind TEXT NOT NULL DEFAULT 'text';
    ALTER TABLE clips ADD COLUMN data BLOB;
    ALTER TABLE clips ADD COLUMN thumb BLOB;
    CREATE INDEX idx_clips_pinned ON clips(created_at DESC) WHERE pinned = 1;
    "#,
    // v5 — semantic search was removed; drop the stored embeddings.
    r#"
    ALTER TABLE clips DROP COLUMN embedding;
    ALTER TABLE clips DROP COLUMN embedding_model;
    "#,
    // v6 — refresh saved text categories once, without changing clip IDs or recency.
    "CREATE INDEX idx_clips_type_date ON clips(content_type, created_at DESC);",
];

fn reclassify(conn: &Connection) -> rusqlite::Result<()> {
    let mut read = conn.prepare("SELECT id, content, content_type FROM clips WHERE kind = 'text' ORDER BY id")?;
    let mut rows = read.query([])?;
    let mut changes = Vec::new();
    while let Some(row) = rows.next()? {
        let text = row.get::<_, String>(1)?;
        let category = crate::clipboard::classifier::classify(&text).as_str();
        if category != row.get::<_, String>(2)? {
            changes.push((row.get::<_, i64>(0)?, category));
        }
    }
    let mut update = conn.prepare("UPDATE clips SET content_type = ?1 WHERE id = ?2")?;
    for (id, category) in changes {
        update.execute(rusqlite::params![category, id])?;
    }
    Ok(())
}

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    let current: i64 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
    for (index, sql) in MIGRATIONS.iter().enumerate() {
        let version = index as i64 + 1;
        if version <= current {
            continue;
        }
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(sql)?;
        if version == 6 {
            reclassify(&tx)?;
        }
        tx.pragma_update(None, "user_version", version)?;
        tx.commit()?;
        log::info!("database migrated to schema v{version}");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upgrade_only_changes_text_labels() {
        let conn = Connection::open_in_memory().unwrap();
        for sql in &MIGRATIONS[..5] { conn.execute_batch(sql).unwrap(); }
        conn.pragma_update(None, "user_version", 5).unwrap();
        conn.execute_batch("INSERT INTO clips (id, content, hash, content_type, kind, created_at, pinned, is_sensitive)
            VALUES (1, 'user@example.org', 'h1', 'plain_text', 'text', 123, 1, 1),
                   (2, '/home/user/doc', 'h2', 'files', 'files', 456, 0, 0);").unwrap();
        migrate(&conn).unwrap();
        migrate(&conn).unwrap();
        let count: i64 = conn.query_row("SELECT count(*) FROM clips WHERE
          (id=1 AND content='user@example.org' AND content_type='email' AND pinned=1 AND is_sensitive=1 AND created_at=123)
          OR (id=2 AND content_type='files')", [], |r| r.get(0)).unwrap();
        assert_eq!(count, 2);
    }
}
