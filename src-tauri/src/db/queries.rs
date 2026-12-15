//! Typed queries over the `clips` table and its FTS5 index.

use rusqlite::{params, Connection, OptionalExtension, Row};

/// What a clip holds.
pub const KIND_TEXT: &str = "text";
pub const KIND_IMAGE: &str = "image";
pub const KIND_FILES: &str = "files";

/// A list row: only the head of the content is loaded to keep payloads small.
#[derive(Debug, Clone)]
pub struct ClipRow {
    pub id: i64,
    pub head: String,
    pub char_count: i64,
    pub content_type: String,
    pub is_sensitive: bool,
    pub created_at: i64,
    pub pinned: bool,
    pub kind: String,
    /// Small PNG preview, images only.
    pub thumb: Option<Vec<u8>>,
}

/// A fully loaded clip.
#[derive(Debug, Clone)]
pub struct Clip {
    pub id: i64,
    pub content: String,
    pub content_type: String,
    pub is_sensitive: bool,
    pub created_at: i64,
    pub pinned: bool,
    pub kind: String,
    /// Full PNG, images only.
    pub data: Option<Vec<u8>>,
}

pub struct NewClip<'a> {
    pub content: &'a str,
    pub hash: &'a str,
    pub content_type: &'a str,
    pub is_sensitive: bool,
    pub created_at: i64,
    pub kind: &'a str,
    pub data: Option<&'a [u8]>,
    pub thumb: Option<&'a [u8]>,
}

impl<'a> NewClip<'a> {
    pub fn text(content: &'a str, hash: &'a str, content_type: &'a str, is_sensitive: bool, created_at: i64) -> Self {
        Self { content, hash, content_type, is_sensitive, created_at, kind: KIND_TEXT, data: None, thumb: None }
    }
}

/// `?2` is the number of content characters to load for the preview.
const ROW_COLUMNS: &str = "c.id, substr(c.content, 1, ?2), length(c.content), c.content_type, c.is_sensitive, \
     c.created_at, c.pinned, c.kind, c.thumb";

fn map_row(row: &Row<'_>) -> rusqlite::Result<ClipRow> {
    Ok(ClipRow {
        id: row.get(0)?,
        head: row.get(1)?,
        char_count: row.get(2)?,
        content_type: row.get(3)?,
        is_sensitive: row.get(4)?,
        created_at: row.get(5)?,
        pinned: row.get(6)?,
        kind: row.get(7)?,
        thumb: row.get(8)?,
    })
}

/// Insert a clip, or — if identical content was copied before — move the
/// existing row to the top by refreshing its timestamp. Returns the row id.
pub fn upsert_clip(conn: &Connection, clip: &NewClip<'_>) -> rusqlite::Result<i64> {
    conn.query_row(
        "INSERT INTO clips (content, hash, content_type, is_sensitive, created_at, kind, data, thumb)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(hash) DO UPDATE SET created_at = excluded.created_at
         RETURNING id",
        params![
            clip.content,
            clip.hash,
            clip.content_type,
            clip.is_sensitive,
            clip.created_at,
            clip.kind,
            clip.data,
            clip.thumb
        ],
        |row| row.get(0),
    )
}

/// Keep only the newest `max` unpinned clips (pinned clips are never pruned).
/// Returns the ids that were deleted.
pub fn prune(conn: &Connection, max: u32) -> rusqlite::Result<Vec<i64>> {
    let mut stmt = conn.prepare_cached(
        "DELETE FROM clips WHERE id IN (
             SELECT id FROM clips WHERE pinned = 0 ORDER BY created_at DESC LIMIT -1 OFFSET ?1
         ) RETURNING id",
    )?;
    let ids = stmt.query_map(params![max], |row| row.get(0))?;
    ids.collect()
}

/// Number of clips semantic search can index (text only; images and file
/// lists have no text to embed).
pub fn count_indexable(conn: &Connection) -> rusqlite::Result<i64> {
    conn.query_row("SELECT COUNT(*) FROM clips WHERE kind = 'text'", [], |row| row.get(0))
}

/// Load list rows for specific ids (order is not preserved; callers re-sort).
pub fn rows_by_ids(conn: &Connection, ids: &[i64], head_chars: u32) -> rusqlite::Result<Vec<ClipRow>> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    // ?1 is unused (ROW_COLUMNS reads the head length from ?2); ids start at ?3.
    let placeholders = (0..ids.len()).map(|i| format!("?{}", i + 3)).collect::<Vec<_>>().join(",");
    let sql = format!("SELECT {ROW_COLUMNS} FROM clips c WHERE c.id IN ({placeholders})");
    let mut stmt = conn.prepare(&sql)?;
    let params = [rusqlite::types::Value::Null, rusqlite::types::Value::from(i64::from(head_chars))]
        .into_iter()
        .chain(ids.iter().map(|&id| rusqlite::types::Value::from(id)));
    let rows = stmt.query_map(rusqlite::params_from_iter(params), map_row)?;
    rows.collect()
}

/// A clip that still needs an embedding from `model`.
#[derive(Debug, Clone)]
pub struct PendingEmbedding {
    pub id: i64,
    pub content: String,
    pub is_sensitive: bool,
}

/// Clips with no embedding, or one from a different model; newest first.
pub fn pending_embeddings(conn: &Connection, model: &str, limit: u32) -> rusqlite::Result<Vec<PendingEmbedding>> {
    let mut stmt = conn.prepare_cached(
        "SELECT id, content, is_sensitive FROM clips
         WHERE kind = 'text' AND (embedding IS NULL OR embedding_model IS NOT ?1)
         ORDER BY created_at DESC LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![model, limit], |row| {
        Ok(PendingEmbedding { id: row.get(0)?, content: row.get(1)?, is_sensitive: row.get(2)? })
    })?;
    rows.collect()
}

/// Fetch one clip for embedding unless it already has a current embedding.
pub fn pending_embedding(conn: &Connection, id: i64, model: &str) -> rusqlite::Result<Option<PendingEmbedding>> {
    conn.query_row(
        "SELECT id, content, is_sensitive FROM clips
         WHERE id = ?1 AND kind = 'text' AND (embedding IS NULL OR embedding_model IS NOT ?2)",
        params![id, model],
        |row| Ok(PendingEmbedding { id: row.get(0)?, content: row.get(1)?, is_sensitive: row.get(2)? }),
    )
    .optional()
}

pub fn set_embedding(conn: &Connection, id: i64, blob: &[u8], model: &str) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE clips SET embedding = ?2, embedding_model = ?3 WHERE id = ?1",
        params![id, blob, model],
    )?;
    Ok(())
}

/// All stored embeddings produced by `model`.
pub fn embeddings(conn: &Connection, model: &str) -> rusqlite::Result<Vec<(i64, Vec<u8>)>> {
    let mut stmt = conn.prepare(
        "SELECT id, embedding FROM clips WHERE embedding IS NOT NULL AND embedding_model = ?1",
    )?;
    let rows = stmt.query_map(params![model], |row| Ok((row.get(0)?, row.get(1)?)))?;
    rows.collect()
}

pub fn recent(conn: &Connection, limit: u32, head_chars: u32) -> rusqlite::Result<Vec<ClipRow>> {
    let sql = format!("SELECT {ROW_COLUMNS} FROM clips c ORDER BY c.created_at DESC LIMIT ?1");
    let mut stmt = conn.prepare_cached(&sql)?;
    let rows = stmt.query_map(params![limit, head_chars], map_row)?;
    rows.collect()
}

/// Keyword search ranked by BM25. `fts_query` must come from [`build_fts_query`].
pub fn search_fts(
    conn: &Connection,
    fts_query: &str,
    limit: u32,
    head_chars: u32,
) -> rusqlite::Result<Vec<ClipRow>> {
    let sql = format!(
        "SELECT {ROW_COLUMNS}
         FROM clips_fts JOIN clips c ON c.id = clips_fts.rowid
         WHERE clips_fts MATCH ?3
         ORDER BY clips_fts.rank, c.created_at DESC
         LIMIT ?1"
    );
    let mut stmt = conn.prepare_cached(&sql)?;
    let rows = stmt.query_map(params![limit, head_chars, fts_query], map_row)?;
    rows.collect()
}

/// Substring fallback for queries FTS cannot express (symbols, mid-word fragments).
pub fn search_like(
    conn: &Connection,
    needle: &str,
    limit: u32,
    head_chars: u32,
) -> rusqlite::Result<Vec<ClipRow>> {
    let escaped = needle.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_");
    let sql = format!(
        "SELECT {ROW_COLUMNS} FROM clips c
         WHERE c.content LIKE '%' || ?3 || '%' ESCAPE '\\'
         ORDER BY c.created_at DESC
         LIMIT ?1"
    );
    let mut stmt = conn.prepare_cached(&sql)?;
    let rows = stmt.query_map(params![limit, head_chars, escaped], map_row)?;
    rows.collect()
}

pub fn get(conn: &Connection, id: i64) -> rusqlite::Result<Option<Clip>> {
    conn.query_row(
        "SELECT id, content, content_type, is_sensitive, created_at, pinned, kind, data
         FROM clips WHERE id = ?1",
        params![id],
        |row| {
            Ok(Clip {
                id: row.get(0)?,
                content: row.get(1)?,
                content_type: row.get(2)?,
                is_sensitive: row.get(3)?,
                created_at: row.get(4)?,
                pinned: row.get(5)?,
                kind: row.get(6)?,
                data: row.get(7)?,
            })
        },
    )
    .optional()
}

/// Pinned clips, most recently copied first.
pub fn pinned(conn: &Connection, head_chars: u32) -> rusqlite::Result<Vec<ClipRow>> {
    let sql = format!("SELECT {ROW_COLUMNS} FROM clips c WHERE c.pinned = 1 ORDER BY c.created_at DESC LIMIT ?1");
    let mut stmt = conn.prepare_cached(&sql)?;
    let rows = stmt.query_map(params![200, head_chars], map_row)?;
    rows.collect()
}

/// Flip a clip's pinned flag; returns the new state, or `None` if it doesn't exist.
pub fn toggle_pinned(conn: &Connection, id: i64) -> rusqlite::Result<Option<bool>> {
    conn.query_row("UPDATE clips SET pinned = 1 - pinned WHERE id = ?1 RETURNING pinned", params![id], |row| {
        row.get(0)
    })
    .optional()
}

/// Delete every clip containing `needle` (used to purge a pasted API key).
pub fn delete_containing(conn: &Connection, needle: &str) -> rusqlite::Result<Vec<i64>> {
    let escaped = needle.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_");
    let mut stmt = conn.prepare(
        "DELETE FROM clips WHERE content LIKE '%' || ?1 || '%' ESCAPE '\\' RETURNING id",
    )?;
    let ids = stmt.query_map(params![escaped], |row| row.get(0))?;
    ids.collect()
}

pub fn delete(conn: &Connection, id: i64) -> rusqlite::Result<bool> {
    Ok(conn.execute("DELETE FROM clips WHERE id = ?1", params![id])? > 0)
}

/// Turn free text into a safe FTS5 query: the input is split the same way the
/// `unicode61` tokenizer splits it, and every token becomes a quoted prefix
/// term (`"dock"* "port"*`), implicitly AND-ed. User input can therefore never
/// inject FTS operators. Returns `None` when nothing searchable remains.
pub fn build_fts_query(input: &str) -> Option<String> {
    let terms: Vec<String> = input
        .split(|c: char| !c.is_alphanumeric())
        .filter(|token| !token.is_empty())
        .take(16)
        .map(|token| format!("\"{token}\"*"))
        .collect();
    (!terms.is_empty()).then(|| terms.join(" "))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    fn insert(conn: &Connection, content: &str, ts: i64) -> i64 {
        upsert_clip(conn, &NewClip::text(content, &format!("hash-{content}"), "plain_text", false, ts)).expect("insert")
    }

    #[test]
    fn fts_query_is_sanitized() {
        assert_eq!(build_fts_query("docker port"), Some("\"docker\"* \"port\"*".into()));
        assert_eq!(build_fts_query("0.0.0.0:8080"), Some("\"0\"* \"0\"* \"0\"* \"0\"* \"8080\"*".into()));
        assert_eq!(build_fts_query("\" OR NEAR("), Some("\"OR\"* \"NEAR\"*".into()));
        assert_eq!(build_fts_query("  ::  "), None);
    }

    #[test]
    fn upsert_dedupes_and_bumps_recency() {
        let db = Db::open_in_memory().expect("db");
        let conn = db.conn();
        let a = insert(&conn, "first", 1);
        insert(&conn, "second", 2);
        let again = insert(&conn, "first", 3);
        assert_eq!(a, again);
        let rows = recent(&conn, 10, 100).expect("recent");
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].head, "first");
    }

    #[test]
    fn search_fts_like_and_delete() {
        let db = Db::open_in_memory().expect("db");
        let conn = db.conn();
        let id = insert(&conn, "Bind for 0.0.0.0:8080 failed: port is already allocated", 1);
        insert(&conn, "SELECT * FROM users", 2);

        let q = build_fts_query("port alloc").expect("query");
        let hits = search_fts(&conn, &q, 10, 100).expect("fts");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].id, id);

        let hits = search_like(&conn, ":8080", 10, 100).expect("like");
        assert_eq!(hits.len(), 1);

        assert!(delete(&conn, id).expect("delete"));
        assert!(search_fts(&conn, &q, 10, 100).expect("fts").is_empty());
    }

    #[test]
    fn embedding_bookkeeping() {
        let db = Db::open_in_memory().expect("db");
        let conn = db.conn();
        let a = insert(&conn, "alpha", 1);
        let b = insert(&conn, "beta", 2);
        assert_eq!(pending_embeddings(&conn, "m1", 10).expect("pending").len(), 2);

        set_embedding(&conn, a, &[1, 2, 3, 4], "m1").expect("set");
        let pending = pending_embeddings(&conn, "m1", 10).expect("pending");
        assert_eq!(pending.iter().map(|p| p.id).collect::<Vec<_>>(), [b]);
        assert!(pending_embedding(&conn, a, "m1").expect("one").is_none());
        // A different model makes the old vector stale.
        assert!(pending_embedding(&conn, a, "m2").expect("one").is_some());
        assert_eq!(embeddings(&conn, "m1").expect("all"), vec![(a, vec![1, 2, 3, 4])]);

        let rows = rows_by_ids(&conn, &[a, b, 999], 3).expect("rows");
        assert_eq!(rows.len(), 2);
        assert!(rows.iter().any(|r| r.head == "alp"));
        assert_eq!(count_indexable(&conn).expect("count"), 2);

        // Images have nothing to embed: never pending, never counted.
        let image = NewClip { kind: KIND_IMAGE, data: Some(&[1, 2, 3]), ..NewClip::text("Image 1×1", "img-hash", "image", false, 3) };
        upsert_clip(&conn, &image).expect("image");
        assert_eq!(count_indexable(&conn).expect("count"), 2);
        assert_eq!(pending_embeddings(&conn, "m1", 10).expect("pending").len(), 1);
    }

    #[test]
    fn prune_keeps_newest() {
        let db = Db::open_in_memory().expect("db");
        let conn = db.conn();
        for i in 0..5 {
            insert(&conn, &format!("clip {i}"), i);
        }
        let pinned_id = insert(&conn, "old but pinned", -10);
        assert_eq!(toggle_pinned(&conn, pinned_id).expect("pin"), Some(true));
        let mut pruned = prune(&conn, 3).expect("prune");
        pruned.sort();
        assert_eq!(pruned.len(), 2);
        let rows = recent(&conn, 10, 100).expect("recent");
        assert_eq!(
            rows.iter().map(|r| r.head.as_str()).collect::<Vec<_>>(),
            ["clip 4", "clip 3", "clip 2", "old but pinned"]
        );
        assert_eq!(pinned(&conn, 100).expect("pinned").len(), 1);
        assert_eq!(toggle_pinned(&conn, 999).expect("missing"), None);
    }
}
