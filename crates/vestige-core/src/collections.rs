//! Virtual groups of library tracks. Collection changes only write SQLite.

use crate::{error::invalid, new_id, Error, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

#[derive(Serialize)]
pub struct Collection {
    pub id: String,
    pub name: String,
    pub track_ids: Vec<String>,
}

pub fn list(conn: &Connection) -> Result<Vec<Collection>> {
    let mut st = conn.prepare(
        "SELECT c.id, c.name, group_concat(m.track_id, char(31))
         FROM collections c LEFT JOIN collection_tracks m ON m.collection_id=c.id
         GROUP BY c.id ORDER BY c.name COLLATE NOCASE",
    )?;
    let rows = st.query_map([], |row| Ok(Collection {
        id: row.get(0)?, name: row.get(1)?,
        track_ids: row.get::<_, Option<String>>(2)?.map(|ids| ids.split('\u{1f}').map(str::to_string).collect()).unwrap_or_default(),
    }))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn save(conn: &Connection, id: Option<&str>, name: &str) -> Result<String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 80 || name.chars().any(char::is_control) {
        return invalid("enter a collection name of 1–80 characters");
    }
    let existing: Option<String> = conn.query_row("SELECT id FROM collections WHERE name=?1", [name], |row| row.get(0)).optional()?;
    if existing.as_deref().is_some_and(|existing| Some(existing) != id) {
        return Err(Error::Conflict("a collection with this name already exists".into()));
    }
    if let Some(id) = id {
        if conn.execute("UPDATE collections SET name=?2 WHERE id=?1", params![id, name])? == 0 {
            return Err(Error::NotFound("collection".into()));
        }
        return Ok(id.to_string());
    }
    let id = new_id();
    conn.execute("INSERT INTO collections (id, name) VALUES (?1,?2)", params![id, name])?;
    Ok(id)
}

pub fn remove(conn: &Connection, id: &str) -> Result<()> {
    if conn.execute("DELETE FROM collections WHERE id=?1", [id])? == 0 {
        return Err(Error::NotFound("collection".into()));
    }
    Ok(())
}

pub fn set_members(conn: &Connection, id: &str, track_ids: &[String], added: bool) -> Result<()> {
    let tx = conn.unchecked_transaction()?;
    if !tx.query_row("SELECT EXISTS(SELECT 1 FROM collections WHERE id=?1)", [id], |r| r.get::<_, bool>(0))? {
        return Err(Error::NotFound("collection".into()));
    }
    let sql = if added {
        "INSERT OR IGNORE INTO collection_tracks (collection_id, track_id) VALUES (?1,?2)"
    } else {
        "DELETE FROM collection_tracks WHERE collection_id=?1 AND track_id=?2"
    };
    for track in track_ids {
        tx.execute(sql, params![id, track])?;
    }
    tx.commit()?;
    Ok(())
}
