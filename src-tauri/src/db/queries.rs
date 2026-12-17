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

#[derive(Default, serde::Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct SearchFilters {
    pub types: Vec<String>,
    pub pinned: bool,
    pub sensitive: bool,
    pub since: Option<i64>,
}

pub enum Search<'a> {
    Recent,
    Ranked(&'a str),
    Substring(&'a str),
}

/// Apply filters before ranking and limiting, including for punctuation searches.
pub fn search(conn: &Connection, mode: Search<'_>, limit: u32, head_chars: u32, filters: &SearchFilters) -> rusqlite::Result<Vec<ClipRow>> {
    let (source, condition, order, term) = match mode {
        Search::Recent => ("clips c", "?3 IS NULL", "", None),
        Search::Ranked(query) => ("clips_fts JOIN clips c ON c.id = clips_fts.rowid",
            "clips_fts MATCH ?3", "clips_fts.rank,", Some(query.to_owned())),
        Search::Substring(needle) => ("clips c", "c.content LIKE '%' || ?3 || '%' ESCAPE '\\'", "",
            Some(needle.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"))),
    };
    let types = (!filters.types.is_empty()).then(|| serde_json::json!(filters.types).to_string());
    let sql = format!(
        "SELECT {ROW_COLUMNS} FROM {source}
         WHERE {condition}
           AND (?4 IS NULL OR c.content_type IN (SELECT value FROM json_each(?4)))
           AND (NOT ?5 OR c.pinned = 1)
           AND (NOT ?6 OR c.is_sensitive = 1)
           AND (?7 IS NULL OR c.created_at >= ?7)
         ORDER BY {order} c.created_at DESC, c.id DESC LIMIT ?1"
    );
    let mut stmt = conn.prepare_cached(&sql)?;
    let rows = stmt.query_map(params![limit, head_chars, term, types, filters.pinned, filters.sensitive, filters.since], map_row)?;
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
    fn filters_apply_before_limit_and_across_search_modes() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn();
        let id = insert(&conn, "needle abc:8080", 20);
        conn.execute("UPDATE clips SET content_type='url', pinned=1, is_sensitive=1 WHERE id=?1", [id]).unwrap();
        insert(&conn, "needle xyz:8080", 30);
        let mut filters = SearchFilters { types: vec!["url".into(), "email".into()], pinned: true, sensitive: true, since: Some(20) };
        for mode in [Search::Recent, Search::Ranked("needle"), Search::Substring(":8080")] {
            let rows = search(&conn, mode, 1, 100, &filters).unwrap();
            assert_eq!(rows[0].id, id);
        }
        filters.since = Some(21);
        assert!(search(&conn, Search::Recent, 1, 100, &filters).unwrap().is_empty());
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
        let rows = search(&conn, Search::Recent, 10, 100, &SearchFilters::default()).expect("recent");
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
        let hits = search(&conn, Search::Ranked(&q), 10, 100, &SearchFilters::default()).expect("fts");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].id, id);

        let hits = search(&conn, Search::Substring(":8080"), 10, 100, &SearchFilters::default()).expect("like");
        assert_eq!(hits.len(), 1);

        assert!(delete(&conn, id).expect("delete"));
        assert!(search(&conn, Search::Ranked(&q), 10, 100, &SearchFilters::default()).expect("fts").is_empty());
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
        let rows = search(&conn, Search::Recent, 10, 100, &SearchFilters::default()).expect("recent");
        assert_eq!(
            rows.iter().map(|r| r.head.as_str()).collect::<Vec<_>>(),
            ["clip 4", "clip 3", "clip 2", "old but pinned"]
        );
        assert_eq!(pinned(&conn, 100).expect("pinned").len(), 1);
        assert_eq!(toggle_pinned(&conn, 999).expect("missing"), None);
    }
}
