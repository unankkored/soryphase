//! Library queries and metadata edits. Nothing in this module touches user files on disk.

use crate::error::invalid;
use crate::{is_protected_dir, is_within, new_id, now_ms, path_str, Error, Result};
use rusqlite::{params, params_from_iter, Connection, OptionalExtension};
use serde::Serialize;
use serde_json::Value;
use std::path::Path;

pub const STATUSES: [&str; 13] = [
    "idea", "sketch", "demo", "wip", "arrangement", "mix", "master", "final", "release_ready", "scheduled", "submitted", "live", "archived",
];

#[derive(Debug, Clone, Serialize)]
pub struct FileRow {
    pub id: String,
    pub track_id: Option<String>,
    pub root_id: Option<String>,
    pub path: String,
    pub dir: String,
    pub filename: String,
    pub original_filename: String,
    pub original_path: String,
    pub ext: String,
    pub kind: String,
    pub size: i64,
    pub mtime: i64,
    pub ctime: Option<i64>,
    pub hash: Option<String>,
    pub duration_ms: Option<i64>,
    pub sample_rate: Option<i64>,
    pub bit_depth: Option<i64>,
    pub channels: Option<i64>,
    pub codec: Option<String>,
    pub bitrate_kbps: Option<i64>,
    pub tag_title: Option<String>,
    pub tag_artist: Option<String>,
    pub tag_album: Option<String>,
    pub has_embedded_art: bool,
    pub peak_db: Option<f64>,
    pub probe_error: Option<String>,
    pub missing: bool,
    pub imported_at: i64,
    pub title: Option<String>,
    pub final_title: Option<String>,
    pub cover_file_id: Option<String>,
    pub cover_path: Option<String>,
    pub cover_is_selected: bool,
    pub release_count: i64,
    pub bpm_source: Option<String>,
    pub key_source: Option<String>,
    pub artist_id: Option<String>,
    pub artist: Option<String>,
    pub status: Option<String>,
    pub genre: Option<String>,
    pub bpm: Option<f64>,
    pub key: Option<String>,
    pub notes: Option<String>,
    pub made_on: Option<String>,
    pub lyrics: Option<String>,
    pub project_file_id: Option<String>,
    pub rating: Option<i64>,
    pub tags: Vec<String>,
    /// Number of indexed, present files with byte-identical contents (including this one).
    pub copies: i64,
    pub version_label: Option<String>,
    /// Number of files on this file's track (1 = no other versions).
    pub versions: i64,
    /// True when this file is its track's preferred version.
    pub preferred: bool,
    pub master_hash: Option<String>,
    pub reviewed: bool,
    pub favourite: bool,
    /// Integrated loudness and true peak, once measured.
    pub lufs: Option<f64>,
    pub true_peak_db: Option<f64>,
    /// The song's ISRC, kept from an earlier release.
    pub isrc: Option<String>,
}

pub fn list_files(conn: &Connection) -> Result<Vec<FileRow>> {
    let mut st = conn.prepare(
        "SELECT f.id, f.track_id, f.root_id, f.path, f.dir, f.filename, f.original_filename, f.original_path, f.ext, f.kind, f.size, f.mtime, f.ctime,
                f.hash, f.duration_ms, f.sample_rate, f.bit_depth, f.channels, f.codec, f.bitrate_kbps, f.tag_title, f.tag_artist, f.tag_album,
                f.has_embedded_art, f.peak_db, f.probe_error, f.missing, f.imported_at,
                t.title, t.artist_id, a.name, t.status, t.genre, t.bpm, t.key, t.notes, coalesce(t.rating, f.rating),
                (SELECT group_concat(g.name, char(31)) FROM track_tags tt JOIN tags g ON g.id=tt.tag_id WHERE tt.track_id=f.track_id),
                (SELECT count(*) FROM files f2 WHERE f2.hash=f.hash AND f2.missing=0),
                f.version_label, (SELECT count(*) FROM files f3 WHERE f3.track_id=f.track_id), t.preferred_file_id = f.id, t.reviewed_at IS NOT NULL,
                t.final_title, coalesce(cover.id, embedded_cover.id), coalesce(cover.path, embedded_cover.path),
                (SELECT count(DISTINCT rt.release_id) FROM files sibling JOIN release_tracks rt ON rt.file_id=sibling.id WHERE sibling.track_id=t.id),
                t.bpm_source, t.key_source, cover.id IS NOT NULL, f.favourite, t.lyrics, t.project_file_id, f.lufs, f.true_peak_db, t.isrc, t.made_on, t.master_hash
         FROM files f LEFT JOIN tracks t ON t.id=f.track_id LEFT JOIN artists a ON a.id=t.artist_id
         LEFT JOIN files cover ON cover.id=t.cover_file_id AND cover.missing=0
         LEFT JOIN files embedded_cover ON embedded_cover.id=(
            SELECT image.id FROM files audio JOIN tracks owner ON owner.id=audio.track_id
            JOIN files image ON image.id=audio.embedded_cover_file_id AND image.missing=0
            WHERE cover.id IS NULL AND audio.track_id=t.id AND audio.missing=0
            ORDER BY audio.id IS owner.preferred_file_id DESC, audio.mtime DESC, audio.id LIMIT 1
         )
         ORDER BY f.imported_at DESC, f.path",
    )?;
    let rows = st.query_map([], |r| {
        let tags: Option<String> = r.get(37)?;
        Ok(FileRow {
            id: r.get(0)?,
            track_id: r.get(1)?,
            root_id: r.get(2)?,
            path: r.get(3)?,
            dir: r.get(4)?,
            filename: r.get(5)?,
            original_filename: r.get(6)?,
            original_path: r.get(7)?,
            ext: r.get(8)?,
            kind: r.get(9)?,
            size: r.get(10)?,
            mtime: r.get(11)?,
            ctime: r.get(12)?,
            hash: r.get(13)?,
            duration_ms: r.get(14)?,
            sample_rate: r.get(15)?,
            bit_depth: r.get(16)?,
            channels: r.get(17)?,
            codec: r.get(18)?,
            bitrate_kbps: r.get(19)?,
            tag_title: r.get(20)?,
            tag_artist: r.get(21)?,
            tag_album: r.get(22)?,
            has_embedded_art: r.get(23)?,
            peak_db: r.get(24)?,
            probe_error: r.get(25)?,
            missing: r.get(26)?,
            imported_at: r.get(27)?,
            title: r.get(28)?,
            final_title: r.get(43)?,
            cover_file_id: r.get(44)?,
            cover_path: r.get(45)?,
            cover_is_selected: r.get(49)?,
            release_count: r.get(46)?,
            bpm_source: r.get(47)?,
            key_source: r.get(48)?,
            artist_id: r.get(29)?,
            artist: r.get(30)?,
            status: r.get(31)?,
            genre: r.get(32)?,
            bpm: r.get(33)?,
            key: r.get(34)?,
            notes: r.get(35)?,
            rating: r.get(36)?,
            tags: tags.map(|t| t.split('\u{1f}').map(str::to_string).collect()).unwrap_or_default(),
            copies: r.get(38)?,
            version_label: r.get(39)?,
            versions: r.get(40)?,
            preferred: r.get::<_, Option<bool>>(41)?.unwrap_or(false),
            reviewed: r.get::<_, Option<bool>>(42)?.unwrap_or(false),
            favourite: r.get(50)?,
            lyrics: r.get(51)?,
            project_file_id: r.get(52)?,
            lufs: r.get(53)?,
            true_peak_db: r.get(54)?,
            isrc: r.get(55)?,
            made_on: r.get(56)?, master_hash: r.get(57)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

// ---------------------------------------------------------------- library folders

#[derive(Debug, Clone, Serialize)]
pub struct Root {
    pub id: String,
    pub path: String,
    pub recursive: bool,
    pub artist_id: Option<String>,
    pub pinned: bool,
    /// Rescan automatically when files appear or change in this folder.
    pub watch: bool,
    pub added_at: i64,
    pub last_scan_at: Option<i64>,
    pub reachable: bool,
    pub file_count: i64,
    pub total_size: i64,
    pub exclusions: Vec<String>,
}

pub fn list_roots(conn: &Connection) -> Result<Vec<Root>> {
    let mut exclusions = scan_exclusions(conn)?;
    let mut st = conn.prepare(
        "SELECT r.id, r.path, r.recursive, r.artist_id, r.pinned, r.added_at, r.last_scan_at, r.watch,
                (SELECT count(*) FROM files f WHERE f.root_id=r.id AND f.missing=0),
                (SELECT coalesce(sum(size),0) FROM files f WHERE f.root_id=r.id AND f.missing=0)
         FROM roots r ORDER BY r.pinned DESC, r.path",
    )?;
    let rows = st.query_map([], |r| {
        let path: String = r.get(1)?;
        let id: String = r.get(0)?;
        Ok(Root {
            exclusions: exclusions.remove(&id).unwrap_or_default(),
            id,
            reachable: Path::new(&path).is_dir(),
            path,
            recursive: r.get(2)?,
            artist_id: r.get(3)?,
            pinned: r.get(4)?,
            added_at: r.get(5)?,
            last_scan_at: r.get(6)?,
            watch: r.get(7)?,
            file_count: r.get(8)?,
            total_size: r.get(9)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Registers a folder. A whole drive is only accepted when `allow_drive` is set, i.e. the user asked for it explicitly.
pub fn add_root(conn: &Connection, path: &str, recursive: bool, allow_drive: bool) -> Result<String> {
    let trimmed = path.trim().replace('/', "\\");
    let is_drive = trimmed.trim_end_matches('\\').len() <= 2;
    let clean = if is_drive { format!("{}\\", trimmed.trim_end_matches('\\')) } else { trimmed.trim_end_matches('\\').to_string() };
    let p = Path::new(&clean);
    if !p.is_absolute() || !p.is_dir() {
        return invalid(format!("not a folder: {clean}"));
    }
    if is_protected_dir(p) {
        return invalid("VESTIGE does not index Windows system folders");
    }
    if is_drive && !allow_drive {
        return invalid("that is an entire drive; confirm explicitly to scan a whole drive");
    }
    let existing: Option<String> = conn.query_row("SELECT id FROM roots WHERE lower(path)=lower(?1)", [&clean], |r| r.get(0)).optional()?;
    if existing.is_some() {
        return Err(Error::Conflict("this folder is already in the library".into()));
    }
    let id = new_id();
    conn.execute("INSERT INTO roots (id, path, recursive, added_at) VALUES (?1,?2,?3,?4)", params![id, clean, recursive, now_ms()])?;
    Ok(id)
}

pub fn update_root(conn: &Connection, id: &str, recursive: bool, artist_id: Option<&str>, pinned: bool, watch: bool) -> Result<()> {
    let n = conn.execute("UPDATE roots SET recursive=?2, artist_id=?3, pinned=?4, watch=?5 WHERE id=?1", params![id, recursive, artist_id, pinned, watch])?;
    if n == 0 {
        return Err(Error::NotFound(format!("library folder {id}")));
    }
    Ok(())
}

pub fn scan_exclusions(conn: &Connection) -> Result<std::collections::HashMap<String, Vec<String>>> {
    let mut stmt = conn.prepare("SELECT root_id, relative_path FROM scan_exclusions ORDER BY relative_path")?;
    let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
    let mut exclusions = std::collections::HashMap::<String, Vec<String>>::new();
    for row in rows {
        let (root, path) = row?;
        exclusions.entry(root).or_default().push(path);
    }
    Ok(exclusions)
}

pub fn set_scan_exclusion(conn: &Connection, root_id: &str, relative: &str, excluded: bool) -> Result<()> {
    let relative = relative.replace('/', "\\").to_lowercase();
    if relative.len() > 4096 || relative.split('\\').any(|part| {
        part.is_empty() || part == "." || part == ".." || part.chars().any(|c| c.is_control() || ":<>|\"?*".contains(c))
    }) {
        return invalid("choose a subfolder inside this library folder");
    }
    if excluded {
        conn.execute("INSERT OR IGNORE INTO scan_exclusions(root_id, relative_path) VALUES (?1, ?2)", params![root_id, relative])?;
    } else {
        conn.execute("DELETE FROM scan_exclusions WHERE root_id=?1 AND relative_path=?2", params![root_id, relative])?;
    }
    Ok(())
}

pub(crate) fn excluded_path(path: &Path, root: &Path, exclusions: &[String]) -> bool {
    exclusions.iter().any(|relative| is_within(path, &root.join(relative)))
}

fn drop_orphan_tracks(conn: &Connection) -> Result<()> {
    conn.execute("DELETE FROM tracks WHERE id NOT IN (SELECT track_id FROM files WHERE track_id IS NOT NULL)", [])?;
    Ok(())
}

/// Removes a folder from the library. Index entries go; the files on disk are not touched.
pub fn remove_root(conn: &Connection, id: &str) -> Result<()> {
    remove_root_with_artwork(conn, id, false).map(|_| ())
}

pub fn remove_root_with_artwork(conn: &Connection, id: &str, remove_unused_artwork: bool) -> Result<usize> {
    let tx = rusqlite::Transaction::new_unchecked(conn, rusqlite::TransactionBehavior::Immediate)?;
    let artwork = if remove_unused_artwork {
        let mut statement = tx.prepare("SELECT DISTINCT embedded_cover_file_id FROM files WHERE root_id=?1 AND embedded_cover_file_id IS NOT NULL")?;
        let rows = statement.query_map([id], |row| row.get::<_, String>(0))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    } else {
        Vec::new()
    };
    tx.execute("DELETE FROM files WHERE root_id=?1", [id])?;
    tx.execute("DELETE FROM roots WHERE id=?1", [id])?;
    drop_orphan_tracks(&tx)?;
    let mut removed = 0;
    for cover in artwork {
        removed += tx.execute(
            "DELETE FROM files AS art WHERE id=?1 AND kind='artwork' AND root_id IS NULL AND artwork_manually_imported=0
             AND NOT EXISTS (SELECT 1 FROM files audio WHERE audio.embedded_cover_file_id=art.id)
             AND NOT EXISTS (SELECT 1 FROM tracks WHERE cover_file_id=art.id)
             AND NOT EXISTS (SELECT 1 FROM track_covers WHERE file_id=art.id)
             AND NOT EXISTS (SELECT 1 FROM releases WHERE artwork_id=art.id)
             AND NOT EXISTS (SELECT 1 FROM video_projects WHERE file_id=art.id
                OR json_extract(draft,'$.visual.id')=art.id OR json_extract(draft,'$.visual.path')=art.path)",
            [cover],
        )?;
    }
    tx.commit()?;
    Ok(removed)
}

/// Removes index entries only. The files stay on disk.
pub fn remove_from_library(conn: &Connection, file_ids: &[String]) -> Result<usize> {
    let tx = conn.unchecked_transaction()?;
    let mut n = 0;
    for id in file_ids {
        n += tx.execute("DELETE FROM files WHERE id=?1", [id])?;
    }
    drop_orphan_tracks(&tx)?;
    tx.commit()?;
    Ok(n)
}

#[derive(Debug, Clone, Serialize)]
pub struct DirNode {
    pub name: String,
    pub path: String,
    pub has_children: bool,
}

/// Immediate subfolders of a path inside the library. Read-only.
pub fn list_subdirs(conn: &Connection, path: &str) -> Result<Vec<DirNode>> {
    let p = Path::new(path);
    let mut st = conn.prepare("SELECT path FROM roots")?;
    let roots: Vec<String> = st.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
    if !roots.iter().any(|r| is_within(p, Path::new(r))) {
        return invalid("that folder is not inside the library");
    }
    let mut out = Vec::new();
    for entry in std::fs::read_dir(p)?.flatten() {
        let Ok(ft) = entry.file_type() else { continue };
        if !ft.is_dir() || ft.is_symlink() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || name.starts_with('$') || name == "System Volume Information" {
            continue;
        }
        let has_children = std::fs::read_dir(entry.path())
            .map(|rd| rd.flatten().any(|e| e.file_type().map(|t| t.is_dir() && !t.is_symlink()).unwrap_or(false)))
            .unwrap_or(false);
        out.push(DirNode { name, path: path_str(&entry.path()), has_children });
    }
    out.sort_by_key(|d| d.name.to_lowercase());
    Ok(out)
}

// ---------------------------------------------------------------- artists, tracks, tags

#[derive(Debug, Clone, Serialize)]
pub struct Artist {
    pub id: String,
    pub name: String,
    pub track_count: i64,
    pub favourite: bool,
}

pub fn list_artists(conn: &Connection) -> Result<Vec<Artist>> {
    let mut st = conn.prepare("SELECT a.id, a.name, (SELECT count(*) FROM tracks t WHERE t.artist_id=a.id), a.favourite FROM artists a ORDER BY a.favourite DESC, a.name COLLATE NOCASE")?;
    let rows = st.query_map([], |r| Ok(Artist { id: r.get(0)?, name: r.get(1)?, track_count: r.get(2)?, favourite: r.get(3)? }))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn favourite_artist(conn: &Connection, id: &str, favourite: bool) -> Result<()> {
    if conn.execute("UPDATE artists SET favourite=?2 WHERE id=?1", params![id, favourite])? == 0 {
        return Err(Error::NotFound("artist profile".into()));
    }
    Ok(())
}

pub fn favourite_files(conn: &Connection, ids: &[String], favourite: bool) -> Result<()> {
    let tx = conn.unchecked_transaction()?;
    {
        let mut update = tx.prepare("UPDATE files SET favourite=?2 WHERE id=?1")?;
        for id in ids {
            update.execute(params![id, favourite])?;
        }
    }
    tx.commit()?;
    Ok(())
}

pub fn rate_files(conn: &Connection, ids: &[String], rating: Option<i64>) -> Result<()> {
    if rating.is_some_and(|rating| !(1..=5).contains(&rating)) {
        return invalid("rating must be between 1 and 5");
    }
    let tx = conn.unchecked_transaction()?;
    {
        let mut tracks = tx.prepare("UPDATE tracks SET rating=?2, updated_at=?3 WHERE id=(SELECT track_id FROM files WHERE id=?1)")?;
        let mut files = tx.prepare("UPDATE files SET rating=?2 WHERE id=?1 AND track_id IS NULL")?;
        let updated_at = now_ms();
        for id in ids {
            tracks.execute(params![id, rating, updated_at])?;
            files.execute(params![id, rating])?;
        }
    }
    tx.commit()?;
    Ok(())
}

pub fn remove_artist(conn: &Connection, id: &str) -> Result<()> {
    if conn.execute("DELETE FROM artists WHERE id=?1", [id])? == 0 {
        return Err(Error::NotFound("artist profile".into()));
    }
    Ok(())
}

pub fn create_artist(conn: &Connection, name: &str) -> Result<String> {
    let name = name.trim();
    if name.is_empty() {
        return invalid("artist name is empty");
    }
    let existing: Option<String> = conn.query_row("SELECT id FROM artists WHERE name=?1", [name], |r| r.get(0)).optional()?;
    if existing.is_some() {
        return Err(Error::Conflict(format!("an artist named \"{name}\" already exists")));
    }
    let id = new_id();
    conn.execute("INSERT INTO artists (id, name, created_at) VALUES (?1,?2,?3)", params![id, name, now_ms()])?;
    Ok(id)
}

fn text(value: &Value) -> Result<Option<String>> {
    match value {
        Value::Null => Ok(None),
        Value::String(s) => Ok(Some(s.trim().to_string()).filter(|s| !s.is_empty())),
        _ => invalid("expected text"),
    }
}

/// Sets one metadata field on one or many tracks. Only whitelisted fields are accepted.
pub fn update_tracks(conn: &Connection, track_ids: &[String], field: &str, value: &Value) -> Result<usize> {
    let bound: Box<dyn rusqlite::ToSql> = match field {
        "title" => match text(value)? {
            Some(t) => Box::new(t),
            None => return invalid("a title cannot be empty"),
        },
        "genre" | "key" | "notes" | "final_title" | "lyrics" => Box::new(text(value)?),
        "made_on" => {
            let date = text(value)?;
            if let Some(date) = &date {
                use crate::release_checks::{day_number, date_of};
                if date.len() != 10 || !date.is_ascii() || day_number(date).map(date_of).as_ref() != Some(date) {
                    return invalid("Enter a valid date in YYYY-MM-DD format.");
                }
            }
            Box::new(date)
        }
        "project_file_id" => {
            let id = text(value)?;
            if let Some(id) = &id {
                let valid: bool = conn.query_row(
                    "SELECT EXISTS(SELECT 1 FROM files WHERE id=?1 AND kind='project' AND lower(ext)='flp' AND missing=0)",
                    [id], |r| r.get(0),
                )?;
                if !valid { return invalid("Choose an indexed FL Studio project."); }
            }
            Box::new(id)
        }
        "status" => {
            let s = text(value)?;
            if let Some(s) = &s {
                if !STATUSES.contains(&s.as_str()) {
                    return invalid(format!("unknown status {s}"));
                }
            }
            Box::new(s)
        }
        "artist_id" => {
            let a = text(value)?;
            if let Some(a) = &a {
                let ok: Option<i64> = conn.query_row("SELECT 1 FROM artists WHERE id=?1", [a], |r| r.get(0)).optional()?;
                if ok.is_none() {
                    return Err(Error::NotFound("artist".into()));
                }
            }
            Box::new(a)
        }
        "bpm" => match value {
            Value::Null => Box::new(None::<f64>),
            Value::Number(n) => match n.as_f64() {
                Some(b) if (20.0..=400.0).contains(&b) => Box::new(Some(b)),
                _ => return invalid("BPM must be between 20 and 400"),
            },
            _ => return invalid("BPM must be a number"),
        },
        "rating" => match value {
            Value::Null => Box::new(None::<i64>),
            Value::Number(n) => match n.as_i64() {
                Some(r) if (0..=5).contains(&r) => Box::new(Some(r)),
                _ => return invalid("rating must be 0 to 5"),
            },
            _ => return invalid("rating must be a number"),
        },
        other => return invalid(format!("field {other} cannot be edited")),
    };
    let provenance = match field {
        "bpm" => ", bpm_source=CASE WHEN ?1 IS NULL THEN NULL ELSE 'manual' END",
        "key" => ", key_source=CASE WHEN ?1 IS NULL THEN NULL ELSE 'manual' END",
        _ => "",
    };
    let sql = format!("UPDATE tracks SET {field}=?1, updated_at=?2{provenance} WHERE id=?3");
    let now = now_ms();
    let tx = conn.unchecked_transaction()?;
    let mut n = 0;
    tx.execute("INSERT INTO metadata_history(field,changed) VALUES(?1,?2)",params![field,now])?;
    let op=tx.last_insert_rowid();
    let source=match field {"key"=>"key_source","bpm"=>"bpm_source",_=>"NULL"};
    for id in track_ids {
        tx.execute(&format!("INSERT OR IGNORE INTO metadata_values(operation,song,old_value,old_source) SELECT ?1,id,{field},{source} FROM tracks WHERE id=?2"),params![op,id])?;
        n += tx.execute(&sql, params![bound, now, id])?;
        tx.execute(&format!("UPDATE metadata_values SET (new_value,new_source)=(SELECT {field},{source} FROM tracks WHERE id=?2) WHERE operation=?1 AND song=?2"),params![op,id])?;
    }
    tx.execute("DELETE FROM metadata_values WHERE operation=?1 AND old_value IS new_value AND old_source IS new_source",[op])?;
    if tx.query_row("SELECT count(*) FROM metadata_values WHERE operation=?1",[op],|r|r.get::<_,i64>(0))?==0 {
        tx.execute("DELETE FROM metadata_history WHERE id=?1",[op])?;
    } else {
        tx.execute("DELETE FROM metadata_history WHERE undone IS NOT NULL OR id<=?1-100",[op])?;
    }
    tx.commit()?;
    Ok(n)
}

pub fn replay_metadata(conn:&Connection,redo:bool,newer_than:i64)->Result<Option<String>>{
    let tx=conn.unchecked_transaction()?;
    let query=if redo {"SELECT id,field,undone FROM metadata_history WHERE undone IS NOT NULL ORDER BY id LIMIT 1"}
        else {"SELECT id,field,changed FROM metadata_history WHERE undone IS NULL ORDER BY id DESC LIMIT 1"};
    let Some((op,field,at))=tx.query_row(query,[],|r|Ok((r.get::<_,i64>(0)?,r.get::<_,String>(1)?,r.get::<_,i64>(2)?))).optional()? else {return Ok(None)};
    if at<newer_than{return Ok(None);}
    if !matches!(field.as_str(),"title"|"genre"|"key"|"notes"|"final_title"|"lyrics"|"made_on"|"project_file_id"|"status"|"artist_id"|"bpm"|"rating"){return invalid("Unsupported metadata change");}
    let (old,new)=if redo {("new","old")}else{("old","new")};
    let (source,guard)=if matches!(field.as_str(),"key"|"bpm"){
        (format!(",{field}_source=v.{old}_source"),format!(" AND {field}_source IS v.{new}_source"))
    }else{(String::new(),String::new())};
    let expected=tx.query_row("SELECT count(*) FROM metadata_values WHERE operation=?1",[op],|r|r.get::<_,usize>(0))?;
    let now=now_ms();
    let changed=tx.execute(&format!("UPDATE tracks SET {field}=v.{old}_value, updated_at=?2{source}
        FROM metadata_values v WHERE v.operation=?1 AND tracks.id=v.song AND tracks.{field} IS v.{new}_value{guard}"),params![op,now])?;
    if changed!=expected{return invalid("This song or field changed elsewhere. Nothing was overwritten.");}
    if redo {tx.execute("UPDATE metadata_history SET undone=NULL,changed=?2 WHERE id=?1",params![op,now])?;}
    else {tx.execute("UPDATE metadata_history SET undone=?2 WHERE id=?1",params![op,now])?;}
    tx.commit()?;
    Ok(Some(field))
}

pub fn add_tag(conn: &Connection, track_ids: &[String], name: &str) -> Result<()> {
    let name = name.trim();
    if name.is_empty() || name.contains('\u{1f}') {
        return invalid("tag is empty");
    }
    let tx = conn.unchecked_transaction()?;
    tx.execute("INSERT OR IGNORE INTO tags (name) VALUES (?1)", [name])?;
    let tag_id: i64 = tx.query_row("SELECT id FROM tags WHERE name=?1", [name], |r| r.get(0))?;
    for id in track_ids {
        tx.execute("INSERT OR IGNORE INTO track_tags (track_id, tag_id) VALUES (?1,?2)", params![id, tag_id])?;
    }
    tx.commit()?;
    Ok(())
}

pub fn remove_tag(conn: &Connection, track_ids: &[String], name: &str) -> Result<()> {
    let tx = conn.unchecked_transaction()?;
    for id in track_ids {
        tx.execute("DELETE FROM track_tags WHERE track_id=?1 AND tag_id IN (SELECT id FROM tags WHERE name=?2)", params![id, name.trim()])?;
    }
    tx.execute("DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM track_tags)", [])?;
    tx.commit()?;
    Ok(())
}

pub fn list_tags(conn: &Connection) -> Result<Vec<String>> {
    let mut st = conn.prepare("SELECT name FROM tags ORDER BY name COLLATE NOCASE")?;
    let rows = st.query_map([], |r| r.get(0))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

// ---------------------------------------------------------------- settings, scan history

pub fn get_settings(conn: &Connection) -> Result<std::collections::HashMap<String, String>> {
    let mut st = conn.prepare("SELECT key, value FROM settings")?;
    let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn set_setting(conn: &Connection, key: &str, value: &str) -> Result<()> {
    conn.execute("INSERT INTO settings (key, value) VALUES (?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value", params![key, value])?;
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
pub struct ScanRecord {
    pub id: String,
    pub root_path: Option<String>,
    pub started_at: i64,
    pub finished_at: Option<i64>,
    pub status: String,
    pub seen: i64,
    pub added: i64,
    pub updated: i64,
    pub moved: i64,
    pub missing: i64,
    pub deferred: i64,
    pub errors: Value,
}

pub fn list_scans(conn: &Connection, limit: i64) -> Result<Vec<ScanRecord>> {
    let mut st = conn.prepare(
        "SELECT s.id, r.path, s.started_at, s.finished_at, s.status, s.files_seen, s.files_added, s.files_updated, s.files_moved, s.files_missing,
                s.files_deferred, s.errors
         FROM scans s LEFT JOIN roots r ON r.id=s.root_id ORDER BY s.started_at DESC LIMIT ?1",
    )?;
    let rows = st.query_map([limit], |r| {
        let errors: String = r.get(11)?;
        Ok(ScanRecord {
            id: r.get(0)?,
            root_path: r.get(1)?,
            started_at: r.get(2)?,
            finished_at: r.get(3)?,
            status: r.get(4)?,
            seen: r.get(5)?,
            added: r.get(6)?,
            updated: r.get(7)?,
            moved: r.get(8)?,
            missing: r.get(9)?,
            deferred: r.get(10)?,
            errors: serde_json::from_str(&errors).unwrap_or(Value::Array(vec![])),
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn file_paths(conn: &Connection, file_ids: &[String]) -> Result<Vec<String>> {
    if file_ids.is_empty() {
        return Ok(vec![]);
    }
    let sql = format!("SELECT path FROM files WHERE id IN ({})", vec!["?"; file_ids.len()].join(","));
    let mut st = conn.prepare(&sql)?;
    let rows = st.query_map(params_from_iter(file_ids.iter()), |r| r.get(0))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}
