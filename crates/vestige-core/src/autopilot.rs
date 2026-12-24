//! Autopilot: read-only analysis that produces a reviewable plan, and a revertible way to apply the approved parts.
//!
//! Autopilot only proposes library (metadata) changes. It never moves, renames or deletes a file.
//! Everything it changes is snapshotted first, so a whole run can be undone.

use crate::versions::{self, parse_name};
use crate::{new_id, now_ms, Error, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::Path;

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Suggestion {
    /// Stack several files as versions of one track.
    GroupVersions { id: String, title: String, confidence: f64, reason: String, file_ids: Vec<String>, members: Vec<versions::VersionMember>, preferred_filename: Option<String>, preferred_file_id: Option<String> },
    /// A status implied by a marker in the file name.
    SetStatus { id: String, track_id: String, title: String, filename: String, status: String, reason: String },
    /// An artist profile that matches the file's embedded tag or its folder's default.
    SetArtist { id: String, track_id: String, title: String, artist_id: String, artist: String, reason: String },
    /// A title that still carries file-name clutter.
    CleanTitle { id: String, track_id: String, from: String, to: String },
}

impl Suggestion {
    pub fn id(&self) -> &str {
        match self {
            Suggestion::GroupVersions { id, .. } | Suggestion::SetStatus { id, .. } | Suggestion::SetArtist { id, .. } | Suggestion::CleanTitle { id, .. } => id,
        }
    }
}

/// Things worth knowing that autopilot will not act on by itself.
#[derive(Debug, Clone, Serialize)]
pub struct Note {
    pub code: &'static str,
    pub count: i64,
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Plan {
    pub suggestions: Vec<Suggestion>,
    pub notes: Vec<Note>,
    pub inbox: i64,
}

fn count(conn: &Connection, sql: &str) -> Result<i64> {
    Ok(conn.query_row(sql, [], |r| r.get(0))?)
}

pub fn analyse(conn: &Connection) -> Result<Plan> {
    let artists: Vec<(String, String)> = {
        let mut st = conn.prepare("SELECT id, name FROM artists")?;
        let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let names: Vec<String> = artists.iter().map(|a| a.1.clone()).collect();
    let dismissed: HashSet<String> = {
        let mut st = conn.prepare("SELECT key FROM dismissed_suggestions")?;
        let rows = st.query_map([], |r| r.get::<_, String>(0))?;
        rows.collect::<rusqlite::Result<_>>()?
    };

    let mut suggestions = Vec::new();
    let mut grouped_tracks: HashSet<String> = HashSet::new();
    for g in versions::suggest(conn)? {
        let preferred = versions::preferred_member(&g.members);
        grouped_tracks.extend(g.members.iter().map(|m| m.track_id.clone()));
        suggestions.push(Suggestion::GroupVersions {
            id: format!("versions:{}", g.key),
            title: g.title,
            confidence: g.confidence,
            reason: g.reason,
            preferred_filename: preferred.map(|member| member.filename.clone()),
            preferred_file_id: preferred.map(|member| member.file_id.clone()),
            file_ids: g.members.iter().map(|m| m.file_id.clone()).collect(),
            members: g.members,
        });
    }

    // Per-track suggestions, for tracks that are not waiting on a grouping decision (grouping settles these itself).
    let mut st = conn.prepare(
        "SELECT t.id, t.title, t.status, t.artist_id, f.filename, f.tag_artist, r.artist_id
         FROM tracks t JOIN files f ON f.track_id=t.id LEFT JOIN roots r ON r.id=f.root_id
         WHERE f.missing=0 AND f.kind='audio' GROUP BY t.id HAVING count(f.id)=1 ORDER BY t.title",
    )?;
    let mut rows = st.query([])?;
    while let Some(r) = rows.next()? {
        let track_id: String = r.get(0)?;
        if grouped_tracks.contains(&track_id) {
            continue;
        }
        let title: String = r.get(1)?;
        let status: Option<String> = r.get(2)?;
        let artist_id: Option<String> = r.get(3)?;
        let filename: String = r.get(4)?;
        let tag_artist: Option<String> = r.get(5)?;
        let root_artist: Option<String> = r.get(6)?;
        let stem = Path::new(&filename).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
        let parsed = parse_name(&stem, &names);

        if let (None, Some(s)) = (&status, parsed.status) {
            let id = format!("status:{track_id}:{s}");
            if !dismissed.contains(&id) {
                suggestions.push(Suggestion::SetStatus {
                    id,
                    track_id: track_id.clone(),
                    title: title.clone(),
                    filename: filename.clone(),
                    status: s.to_string(),
                    reason: format!("The file name contains \"{}\".", parsed.label),
                });
            }
        }
        if artist_id.is_none() {
            let by_tag = tag_artist.as_ref().and_then(|t| artists.iter().find(|a| a.1.eq_ignore_ascii_case(t.trim())));
            let by_name = artists.iter().find(|a| stem.to_lowercase().starts_with(&format!("{} - ", a.1.to_lowercase())));
            let by_root = root_artist.as_ref().and_then(|id| artists.iter().find(|a| &a.0 == id));
            let found = by_tag
                .map(|a| (a, "The file's embedded artist tag matches this profile."))
                .or(by_name.map(|a| (a, "The file name starts with this artist's name.")))
                .or(by_root.map(|a| (a, "The file is in a folder assigned to this artist.")));
            if let Some((a, reason)) = found {
                let id = format!("artist:{track_id}:{}", a.0);
                if !dismissed.contains(&id) {
                    suggestions.push(Suggestion::SetArtist { id, track_id: track_id.clone(), title: title.clone(), artist_id: a.0.clone(), artist: a.1.clone(), reason: reason.to_string() });
                }
            }
        }
        // Only titles that were derived from the file name: never rewrite something the user typed.
        let from_name = title == stem || title == stem.replace('_', " ").split_whitespace().collect::<Vec<_>>().join(" ");
        if from_name && !parsed.title.is_empty() && parsed.title != title && !parsed.weak {
            let id = format!("title:{track_id}:{}", parsed.title);
            if !dismissed.contains(&id) {
                suggestions.push(Suggestion::CleanTitle { id, track_id: track_id.clone(), from: title.clone(), to: parsed.title.clone() });
            }
        }
    }

    let mut notes = Vec::new();
    let mut note = |code: &'static str, n: i64, text: String| {
        if n > 0 {
            notes.push(Note { code, count: n, text });
        }
    };
    let dupes = count(conn, "SELECT count(*) FROM files f WHERE f.missing=0 AND (SELECT count(*) FROM files g WHERE g.hash=f.hash AND g.missing=0) > 1")?;
    note("duplicates", dupes, format!("{dupes} files are byte-identical copies of another file. Review them under Exact duplicates; nothing is removed automatically."));
    let missing = count(conn, "SELECT count(*) FROM files WHERE missing=1")?;
    note("missing_files", missing, format!("{missing} indexed files are no longer where they were. If they were moved, a rescan relinks them."));
    let unreadable = count(conn, "SELECT count(*) FROM files WHERE probe_error IS NOT NULL AND missing=0")?;
    note("unreadable", unreadable, format!("{unreadable} audio files could not be read and may be corrupt or incomplete exports."));
    let no_artist = count(conn, "SELECT count(*) FROM tracks WHERE artist_id IS NULL")?;
    note("unorganised", no_artist, format!("{no_artist} tracks have no artist assigned."));

    let inbox = count(conn, "SELECT count(*) FROM tracks WHERE reviewed_at IS NULL")?;
    Ok(Plan { suggestions, notes, inbox })
}

// ---------------------------------------------------------------- applying, with a revertible snapshot

#[derive(Serialize, Deserialize)]
struct TrackSnap {
    id: String,
    title: String,
    #[serde(default)]
    final_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    cover_file_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    bpm_source: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    key_source: Option<String>,
    artist_id: Option<String>,
    status: Option<String>,
    genre: Option<String>,
    bpm: Option<f64>,
    key: Option<String>,
    notes: Option<String>,
    rating: Option<i64>,
    created_at: i64,
    updated_at: i64,
    preferred_file_id: Option<String>,
    reviewed_at: Option<i64>,
    tags: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    covers: Option<Vec<(String, i64)>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    collections: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    production: Option<(Option<String>, Option<String>)>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    made_on: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    isrc: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct FileSnap {
    id: String,
    track_id: Option<String>,
    version_label: Option<String>,
}

#[derive(Serialize, Deserialize, Default)]
struct Snapshot {
    tracks: Vec<TrackSnap>,
    files: Vec<FileSnap>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    after: Option<Box<Snapshot>>,
}

fn snap_track(conn: &Connection, id: &str, snap: &mut Snapshot, seen: &mut HashSet<String>) -> Result<()> {
    if !seen.insert(format!("t{id}")) {
        return Ok(());
    }
    let row = conn
        .query_row(
            "SELECT id, title, artist_id, status, genre, bpm, key, notes, rating, created_at, updated_at, preferred_file_id, reviewed_at, final_title, cover_file_id, bpm_source, key_source FROM tracks WHERE id=?1",
            [id],
            |r| {
                Ok(TrackSnap {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    final_title: r.get(13)?,
                    cover_file_id: r.get(14)?,
                    bpm_source: r.get(15)?,
                    key_source: r.get(16)?,
                    artist_id: r.get(2)?,
                    status: r.get(3)?,
                    genre: r.get(4)?,
                    bpm: r.get(5)?,
                    key: r.get(6)?,
                    notes: r.get(7)?,
                    rating: r.get(8)?,
                    created_at: r.get(9)?,
                    updated_at: r.get(10)?,
                    preferred_file_id: r.get(11)?,
                    reviewed_at: r.get(12)?,
                    tags: vec![],
                    covers: None,
                    collections: None,
                    production: None, made_on: None, isrc: None,
                })
            },
        )
        .optional()?;
    if let Some(mut t) = row {
        (t.made_on, t.isrc) = conn.query_row("SELECT made_on, isrc FROM tracks WHERE id=?1", [id],
            |r| Ok((r.get(0)?, r.get(1)?)))?;
        t.production = Some(conn.query_row("SELECT lyrics, project_file_id FROM tracks WHERE id=?1", [id],
            |r| Ok((r.get(0)?, r.get(1)?)))?);
        let mut st = conn.prepare("SELECT g.name FROM track_tags tt JOIN tags g ON g.id=tt.tag_id WHERE tt.track_id=?1 ORDER BY g.name")?;
        t.tags = st.query_map([id], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        let mut st = conn.prepare("SELECT file_id, added_at FROM track_covers WHERE track_id=?1 ORDER BY file_id")?;
        t.covers = Some(st.query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?);
        let mut st = conn.prepare("SELECT collection_id FROM collection_tracks WHERE track_id=?1 ORDER BY collection_id")?;
        t.collections = Some(st.query_map([id], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?);
        snap.tracks.push(t);
    }
    Ok(())
}

fn snap_file(conn: &Connection, id: &str, snap: &mut Snapshot, seen: &mut HashSet<String>) -> Result<()> {
    if !seen.insert(format!("f{id}")) {
        return Ok(());
    }
    let row = conn
        .query_row("SELECT id, track_id, version_label FROM files WHERE id=?1", [id], |r| Ok(FileSnap { id: r.get(0)?, track_id: r.get(1)?, version_label: r.get(2)? }))
        .optional()?;
    if let Some(f) = row {
        if let Some(t) = f.track_id.clone() {
            snap_track(conn, &t, snap, seen)?;
        }
        snap.files.push(f);
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
pub struct RunResult {
    pub run_id: String,
    pub applied: usize,
    pub skipped: Vec<String>,
    pub summary: String,
}

/// Applies the approved suggestions. The plan is re-derived first, so only suggestions that are still valid run.
pub fn apply(conn: &Connection, approved_ids: &[String]) -> Result<RunResult> {
    apply_checked(conn, approved_ids, None)
}

pub fn apply_reviewed(conn: &Connection, approved: &[Value]) -> Result<RunResult> {
    let ids = approved.iter().map(|s| s.get("id").and_then(Value::as_str).map(str::to_string))
        .collect::<Option<Vec<_>>>().ok_or_else(|| Error::Invalid("each approved suggestion needs an ID".into()))?;
    apply_checked(conn, &ids, Some(approved))
}

fn apply_checked(conn: &Connection, approved_ids: &[String], reviewed: Option<&[Value]>) -> Result<RunResult> {
    let tx = rusqlite::Transaction::new_unchecked(conn, rusqlite::TransactionBehavior::Immediate)?;
    let conn = &tx;
    let plan = analyse(conn)?;
    let by_id: HashMap<&str, &Suggestion> = plan.suggestions.iter().map(|s| (s.id(), s)).collect();
    let mut chosen: Vec<(&Suggestion, Option<String>)> = Vec::new();
    let mut skipped = Vec::new();
    let mut unique = HashSet::new();
    for (index, id) in approved_ids.iter().enumerate() {
        if !unique.insert(id) {
            continue;
        }
        let Some(&suggestion) = by_id.get(id.as_str()) else {
            skipped.push(id.clone());
            continue;
        };
        let mut override_id = None;
        if let Some(reviewed) = reviewed {
            let mut candidate = reviewed[index].clone();
            let requested = candidate.as_object_mut().and_then(|object| object.remove("preferred_override"));
            if serde_json::to_value(suggestion).ok().as_ref() != Some(&candidate) {
                skipped.push(id.clone());
                continue;
            }
            if let Some(value) = requested {
                let id = value.as_str().ok_or_else(|| Error::Invalid("choose a preferred version from the group".into()))?;
                if !matches!(suggestion, Suggestion::GroupVersions { file_ids, .. } if file_ids.iter().any(|file| file == id)) {
                    return Err(Error::Invalid("the preferred version must belong to the group".into()));
                }
                override_id = Some(id.to_owned());
            }
        }
        chosen.push((suggestion, override_id));
    }
    if chosen.is_empty() {
        return Err(Error::Invalid("none of the approved suggestions still apply; analyse again".into()));
    }

    let mut snap = Snapshot::default();
    let mut seen = HashSet::new();
    for (s, _) in &chosen {
        match s {
            Suggestion::GroupVersions { file_ids, .. } => {
                for f in file_ids {
                    snap_file(conn, f, &mut snap, &mut seen)?;
                }
            }
            Suggestion::SetStatus { track_id, .. } | Suggestion::SetArtist { track_id, .. } | Suggestion::CleanTitle { track_id, .. } => snap_track(conn, track_id, &mut snap, &mut seen)?,
        }
    }

    let now = now_ms();
    let (mut groups, mut statuses, mut artists, mut titles) = (0, 0, 0, 0);
    for (s, preferred_override) in &chosen {
        match s {
            Suggestion::GroupVersions { file_ids, .. } => {
                versions::merge_files_in_transaction(conn, file_ids)?;
                if let Some(file_id) = preferred_override {
                    versions::set_preferred(conn, file_id)?;
                }
                groups += 1;
            }
            Suggestion::SetStatus { track_id, status, .. } => {
                conn.execute("UPDATE tracks SET status=?2, updated_at=?3 WHERE id=?1", params![track_id, status, now])?;
                statuses += 1;
            }
            Suggestion::SetArtist { track_id, artist_id, .. } => {
                conn.execute("UPDATE tracks SET artist_id=?2, updated_at=?3 WHERE id=?1", params![track_id, artist_id, now])?;
                artists += 1;
            }
            Suggestion::CleanTitle { track_id, to, .. } => {
                conn.execute("UPDATE tracks SET title=?2, updated_at=?3 WHERE id=?1", params![track_id, to, now])?;
                titles += 1;
            }
        }
    }
    let parts: Vec<String> = [(groups, "version stack"), (statuses, "status"), (artists, "artist"), (titles, "title")]
        .iter()
        .filter(|(n, _)| *n > 0)
        .map(|(n, what)| format!("{n} {what}{}", if *n == 1 { "" } else if *what == "status" { "es" } else { "s" }))
        .collect();
    let summary = parts.join(", ");
    let run_id = new_id();
    snap.after = Some(Box::new(snapshot_current(conn, &snap)?));
    conn.execute(
        "INSERT INTO autopilot_runs (id, created_at, summary, snapshot) VALUES (?1,?2,?3,?4)",
        params![run_id, now, summary, serde_json::to_string(&snap).map_err(|e| Error::Invalid(e.to_string()))?],
    )?;
    tx.commit()?;
    Ok(RunResult { run_id, applied: chosen.len(), skipped, summary })
}

fn snapshot_current(conn: &Connection, prior: &Snapshot) -> Result<Snapshot> {
    let mut current = Snapshot::default();
    let mut seen = HashSet::new();
    for track in &prior.tracks {
        snap_track(conn, &track.id, &mut current, &mut seen)?;
    }
    for file in &prior.files {
        snap_file(conn, &file.id, &mut current, &mut seen)?;
    }
    Ok(current)
}

/// Reverts a run while its affected records still match the result of the run.
/// this is "put it back how it was".
pub fn undo_run(conn: &Connection, run_id: &str) -> Result<()> {
    let (raw, undone): (String, Option<i64>) = conn
        .query_row("SELECT snapshot, undone_at FROM autopilot_runs WHERE id=?1", [run_id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?
        .ok_or_else(|| Error::NotFound(format!("autopilot run {run_id}")))?;
    if undone.is_some() {
        return Err(Error::Invalid("this run was already undone".into()));
    }
    let snap: Snapshot = serde_json::from_str(&raw).map_err(|e| Error::Invalid(e.to_string()))?;
    let tx = conn.unchecked_transaction()?;
    if let Some(after) = &snap.after {
        let mut current = snapshot_current(&tx, &snap)?;
        for track in &mut current.tracks {
            if after.tracks.iter().any(|old| old.id == track.id && old.covers.is_none()) {
                track.covers = None;
            }
            if after.tracks.iter().any(|old| old.id == track.id && old.collections.is_none()) {
                track.collections = None;
            }
        }
        if json!(current) != json!(after) {
            return Err(Error::Conflict("affected tracks or versions were edited after this run; those edits were kept".into()));
        }
    }
    for t in &snap.tracks {
        // Upsert, never REPLACE: replacing would cascade-delete the track's tags and detach its files.
        tx.execute(
            "INSERT INTO tracks (id, title, artist_id, status, genre, bpm, key, notes, rating, created_at, updated_at, preferred_file_id, reviewed_at, final_title, cover_file_id, bpm_source, key_source)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,(SELECT id FROM files WHERE id=?15),?16,?17)
             ON CONFLICT(id) DO UPDATE SET title=excluded.title, artist_id=excluded.artist_id, status=excluded.status, genre=excluded.genre, bpm=excluded.bpm,
               key=excluded.key, notes=excluded.notes, rating=excluded.rating, updated_at=excluded.updated_at, preferred_file_id=excluded.preferred_file_id,
               reviewed_at=excluded.reviewed_at,
               cover_file_id=CASE WHEN ?18 THEN excluded.cover_file_id ELSE tracks.cover_file_id END,
               bpm_source=excluded.bpm_source, key_source=excluded.key_source",
            params![t.id, t.title, t.artist_id, t.status, t.genre, t.bpm, t.key, t.notes, t.rating, t.created_at, t.updated_at, t.preferred_file_id, t.reviewed_at, t.final_title, t.cover_file_id,
                t.bpm_source, t.key_source, snap.after.is_some()],
        )?;
        if snap.after.is_some() {
            tx.execute("UPDATE tracks SET made_on=?2, isrc=?3 WHERE id=?1", params![t.id, t.made_on, t.isrc])?;
        }
        if let Some((lyrics, project)) = &t.production {
            tx.execute("UPDATE tracks SET lyrics=?2, project_file_id=(SELECT id FROM files WHERE id=?3) WHERE id=?1",
                params![t.id, lyrics, project])?;
        }
        for tag in &t.tags {
            tx.execute("INSERT OR IGNORE INTO tags (name) VALUES (?1)", [tag])?;
            tx.execute("INSERT OR IGNORE INTO track_tags (track_id, tag_id) SELECT ?1, id FROM tags WHERE name=?2", params![t.id, tag])?;
        }
        if let Some(covers) = &t.covers {
            tx.execute("DELETE FROM track_covers WHERE track_id=?1", [&t.id])?;
            for (cover, added_at) in covers {
                tx.execute(
                    "INSERT OR IGNORE INTO track_covers (track_id, file_id, added_at) SELECT ?1, id, ?3 FROM files WHERE id=?2",
                    params![t.id, cover, added_at],
                )?;
            }
        }
        if let Some(collections) = &t.collections {
            tx.execute("DELETE FROM collection_tracks WHERE track_id=?1", [&t.id])?;
            for collection in collections {
                tx.execute(
                    "INSERT OR IGNORE INTO collection_tracks (collection_id, track_id) SELECT id, ?2 FROM collections WHERE id=?1",
                    params![collection, t.id],
                )?;
            }
        }
        tx.execute(
            "INSERT OR IGNORE INTO track_covers (track_id, file_id, added_at)
             SELECT id, cover_file_id, updated_at FROM tracks WHERE id=?1 AND cover_file_id IS NOT NULL",
            [&t.id],
        )?;
    }
    for f in &snap.files {
        tx.execute("UPDATE files SET track_id=?2, version_label=?3 WHERE id=?1", params![f.id, f.track_id, f.version_label])?;
    }
    tx.execute("DELETE FROM tracks WHERE id NOT IN (SELECT track_id FROM files WHERE track_id IS NOT NULL)", [])?;
    tx.execute("UPDATE autopilot_runs SET undone_at=?2 WHERE id=?1", params![run_id, now_ms()])?;
    tx.commit()?;
    Ok(())
}

pub fn dismiss(conn: &Connection, suggestion_id: &str) -> Result<()> {
    conn.execute("INSERT OR IGNORE INTO dismissed_suggestions (key, dismissed_at) VALUES (?1, ?2)", params![suggestion_id, now_ms()])?;
    Ok(())
}

pub fn last_run(conn: &Connection) -> Result<Option<Value>> {
    Ok(conn
        .query_row("SELECT id, created_at, summary, undone_at FROM autopilot_runs ORDER BY created_at DESC LIMIT 1", [], |r| {
            Ok(json!({ "id": r.get::<_, String>(0)?, "created_at": r.get::<_, i64>(1)?, "summary": r.get::<_, String>(2)?, "undone_at": r.get::<_, Option<i64>>(3)? }))
        })
        .optional()?)
}

/// Marks tracks as reviewed (out of the inbox), or back to unreviewed.
pub fn set_reviewed(conn: &Connection, track_ids: &[String], reviewed: bool) -> Result<()> {
    let value = if reviewed { Some(now_ms()) } else { None };
    let tx = conn.unchecked_transaction()?;
    for id in track_ids {
        tx.execute("UPDATE tracks SET reviewed_at=?2 WHERE id=?1", params![id, value])?;
    }
    tx.commit()?;
    Ok(())
}
