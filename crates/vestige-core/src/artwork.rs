//! Managed artwork copies used by both track and release covers.

use crate::{error::invalid, hash_file, new_id, now_ms, path_str, Error, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::{fs, io::{Read, Write}, path::Path, sync::atomic::{AtomicBool, Ordering}};

pub const MAX_BYTES: usize = 16 * 1024 * 1024;

pub fn read(conn: &Connection, id: &str) -> Result<Vec<u8>> {
    let path: String = conn.query_row(
        "SELECT path FROM files WHERE id=?1 AND kind='artwork' AND missing=0",
        [id], |r| r.get(0),
    ).optional()?.ok_or_else(|| Error::NotFound("available artwork file".into()))?;
    let mut bytes = Vec::new();
    fs::File::open(path)?.take((MAX_BYTES + 1) as u64).read_to_end(&mut bytes)?;
    if bytes.len() > MAX_BYTES {
        return invalid("choose cover artwork smaller than 16 MiB");
    }
    Ok(bytes)
}

fn extension(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("png")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Some("jpg")
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        Some("webp")
    } else {
        None
    }
}

pub(crate) fn supported(bytes: &[u8]) -> bool {
    bytes.len() <= MAX_BYTES && extension(bytes).is_some()
}

pub fn import(conn: &Connection, directory: &Path, bytes: &[u8]) -> Result<String> {
    store_image(conn, directory, bytes, true)
}

/// Exports a separate copy without replacing an existing file.
pub fn export(path: &Path, bytes: &[u8]) -> Result<()> {
    if !supported(bytes) {
        return invalid("choose a PNG, JPEG, or WebP image under 16 MiB");
    }
    let expected = extension(bytes).unwrap();
    let actual = path.extension().and_then(|ext| ext.to_str()).unwrap_or("").to_ascii_lowercase();
    if actual != expected && !(expected == "jpg" && actual == "jpeg") {
        return invalid(format!("choose a file name ending in .{expected}"));
    }
    let parent = path.parent().filter(|dir| path.is_absolute() && dir.is_dir())
        .ok_or_else(|| Error::Invalid("choose an existing destination folder".into()))?;
    let mut staged = tempfile::NamedTempFile::new_in(parent)?;
    staged.write_all(bytes)?;
    staged.as_file().sync_all()?;
    staged.persist_noclobber(path).map_err(|error| {
        if error.error.kind() == std::io::ErrorKind::AlreadyExists {
            Error::Conflict("A file already exists at that name. Choose a new name for this copy.".into())
        } else {
            error.error.into()
        }
    })?;
    Ok(())
}

fn store_image(conn: &Connection, directory: &Path, bytes: &[u8], manual: bool) -> Result<String> {
    if bytes.len() > MAX_BYTES {
        return invalid("choose cover artwork smaller than 16 MiB");
    }
    let Some(ext) = extension(bytes) else {
        return invalid("choose a PNG, JPEG, or WebP image");
    };
    fs::create_dir_all(directory)?;
    let hash = blake3::hash(bytes).to_hex().to_string();
    let path = directory.join(format!("{hash}.{ext}"));
    if !path.is_file() {
        let mut staged = tempfile::NamedTempFile::new_in(directory)?;
        staged.write_all(bytes)?;
        staged.as_file().sync_all()?;
        if let Err(error) = staged.persist_noclobber(&path) {
            if error.error.kind() != std::io::ErrorKind::AlreadyExists {
                return Err(error.error.into());
            }
        }
    }
    if hash_file(&path)? != hash {
        return Err(Error::Conflict("the managed cover file has changed on disk".into()));
    }
    let path = path_str(&path);
    let label = format!("Cover {}.{ext}", &hash[..8]);
    conn.execute(
        "INSERT INTO files (id, path, dir, filename, original_path, original_filename, ext, kind, size, mtime, hash, imported_at, scanned_at, artwork_manually_imported)
         VALUES (?1,?2,?3,?4,?2,?4,?5,'artwork',?6,?7,?8,?7,?7,?9)
         ON CONFLICT(path) DO UPDATE SET missing=0, artwork_manually_imported=max(files.artwork_manually_imported,excluded.artwork_manually_imported)",
        params![new_id(), path, path_str(directory), label, ext, bytes.len() as i64, now_ms(), hash, manual],
    )?;
    Ok(conn.query_row("SELECT id FROM files WHERE path=?1", [&path], |row| row.get(0))?)
}

pub fn set_track_cover(conn: &Connection, track_id: &str, file_id: Option<&str>) -> Result<()> {
    let tx = conn.unchecked_transaction()?;
    if let Some(id) = file_id {
        let available = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM files WHERE id=?1 AND kind='artwork' AND missing=0)",
            [id], |r| r.get::<_, bool>(0),
        )?;
        if !available {
            return invalid("choose an available artwork file");
        }
    }
    if tx.execute("UPDATE tracks SET cover_file_id=?2, updated_at=?3 WHERE id=?1", params![track_id, file_id, now_ms()])? == 0 {
        return Err(Error::NotFound("track".into()));
    }
    if let Some(file_id) = file_id {
        tx.execute("INSERT OR IGNORE INTO track_covers (track_id, file_id, added_at) VALUES (?1,?2,?3)", params![track_id, file_id, now_ms()])?;
    }
    tx.commit()?;
    Ok(())
}

pub fn remove_track_cover(conn: &Connection, track_id: &str, file_id: &str) -> Result<()> {
    let tx = conn.unchecked_transaction()?;
    tx.execute("DELETE FROM track_covers WHERE track_id=?1 AND file_id=?2", params![track_id, file_id])?;
    tx.execute("UPDATE tracks SET cover_file_id=NULL, updated_at=?3 WHERE id=?1 AND cover_file_id=?2", params![track_id, file_id, now_ms()])?;
    tx.commit()?;
    Ok(())
}

#[derive(Serialize)]
pub struct CoverVariant {
    pub id: String,
    pub path: String,
    pub filename: String,
    pub attached: bool,
    pub embedded: bool,
}

pub fn track_covers(conn: &Connection, track_id: &str) -> Result<Vec<CoverVariant>> {
    let mut st = conn.prepare(
        "SELECT image.id, image.path, image.filename, max(candidate.attached), max(candidate.embedded)
         FROM (
           SELECT file_id AS id, 1 AS attached, 0 AS embedded, added_at AS recent FROM track_covers WHERE track_id=?1
           UNION ALL
           SELECT embedded_cover_file_id, 0, 1, imported_at FROM files WHERE track_id=?1 AND missing=0 AND embedded_cover_file_id IS NOT NULL
         ) candidate JOIN files image ON image.id=candidate.id AND image.missing=0
         GROUP BY image.id ORDER BY max(candidate.recent) DESC, image.id",
    )?;
    let rows = st.query_map([track_id], |r| Ok(CoverVariant {
        id: r.get(0)?, path: r.get(1)?, filename: r.get(2)?, attached: r.get(3)?, embedded: r.get(4)?,
    }))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Check old rows once and recheck changed exports. Audio files are opened read-only.
pub fn cache_embedded(conn: &Connection, directory: &Path, root_id: Option<&str>, cancel: &AtomicBool) -> Result<()> {
    let exclusions = crate::library::scan_exclusions(conn)?;
    let pending = {
        let mut st = conn.prepare(
            "SELECT f.id, f.path, f.mtime, f.hash, f.root_id, r.path FROM files f LEFT JOIN roots r ON r.id=f.root_id
             WHERE f.kind='audio' AND f.missing=0 AND f.embedded_art_checked=0 AND (?1 IS NULL OR f.root_id=?1)",
        )?;
        let rows = st.query_map([root_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?, r.get::<_, Option<String>>(3)?,
            r.get::<_, Option<String>>(4)?, r.get::<_, Option<String>>(5)?)))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    for (id, path, mtime, hash, root_id, root_path) in pending {
        if cancel.load(Ordering::Relaxed) {
            break;
        }
        if root_id.as_ref().and_then(|id| exclusions.get(id)).zip(root_path.as_ref())
            .is_some_and(|(paths, root)| crate::library::excluded_path(Path::new(&path), Path::new(root), paths)) {
            continue;
        }
        let image = match crate::probe::embedded_cover(Path::new(&path)) {
            Ok(image) => image,
            Err(_) => continue,
        };
        let cover_id = image.as_deref().map(|bytes| store_image(conn, directory, bytes, false)).transpose()?;
        conn.execute(
            "UPDATE files SET embedded_cover_file_id=?2, embedded_art_checked=1,
             has_embedded_art=CASE WHEN ?2 IS NOT NULL THEN 1 ELSE has_embedded_art END
             WHERE id=?1 AND path=?3 AND mtime=?4 AND hash IS ?5 AND missing=0",
            params![id, cover_id, path, mtime, hash],
        )?;
    }
    Ok(())
}
