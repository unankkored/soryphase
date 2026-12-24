//! One-step release preparation.
//!
//! Turns "release these tracks" into a filled-in draft: picks the right audio version, the cover, and every
//! field the artist has filled before. Per-artist defaults live in the settings table as JSON under
//! `artist_defaults:<artist id>`, so they need no schema change and survive across releases.
//!
//! Nothing here touches files on disk and nothing is invented: identifiers (ISRC, UPC) are never filled, and a
//! field with no saved default stays empty for the user to complete.

use crate::{
    error::invalid,
    library,
    now_ms,
    releases::{self, Draft, DraftTrack, Release},
    rename::ymd,
    Error, Result,
};
use rusqlite::{params_from_iter, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::Path;

/// Which outputs the release flow produces by default for an artist. Each one is still a visible toggle.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Outputs {
    pub zip: bool,
    pub convert: bool,
    pub video: bool,
    pub discord: bool,
}

impl Default for Outputs {
    fn default() -> Self {
        Outputs { zip: false, convert: true, video: false, discord: false }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct ArtistDefaults {
    pub genre: String,
    pub language: String,
    /// `{year}` and `{artist}` are replaced. Empty means no copyright line is suggested.
    pub copyright_template: String,
    pub label: String,
    pub credits: String,
    /// Applied to every track that has no explicit flag yet: "clean", "explicit" or empty for "ask".
    pub explicit: String,
    /// Distributor profile id. Empty means basic checks only.
    pub distributor: String,
    /// An artwork file used when a track has no cover of its own.
    pub cover_file_id: Option<String>,
    pub outputs: Outputs,
}

impl Default for ArtistDefaults {
    fn default() -> Self {
        ArtistDefaults {
            genre: String::new(),
            language: String::new(),
            copyright_template: "℗ {year} {artist}".into(),
            label: String::new(),
            credits: String::new(),
            explicit: String::new(),
            distributor: String::new(),
            cover_file_id: None,
            outputs: Outputs::default(),
        }
    }
}

fn key(artist_id: &str) -> String {
    format!("artist_defaults:{artist_id}")
}

/// The artist profile's own preset (edited under Artist profiles): genre, credits, copyright and a default cover.
fn profile_preset_key(artist_id: &str) -> String {
    format!("artist.preset.{artist_id}")
}

fn profile_preset(conn: &Connection, artist_id: &str) -> Result<serde_json::Map<String, serde_json::Value>> {
    let raw: Option<String> = conn.query_row("SELECT value FROM settings WHERE key=?1", [profile_preset_key(artist_id)], |r| r.get(0)).optional()?;
    Ok(raw.and_then(|r| serde_json::from_str::<serde_json::Value>(&r).ok()).and_then(|v| v.as_object().cloned()).unwrap_or_default())
}

pub fn defaults(conn: &Connection, artist_id: &str) -> Result<ArtistDefaults> {
    let raw: Option<String> = conn.query_row("SELECT value FROM settings WHERE key=?1", [key(artist_id)], |r| r.get(0)).optional()?;
    // A damaged entry falls back to the defaults rather than blocking a release.
    let mut d: ArtistDefaults = raw.and_then(|r| serde_json::from_str(&r).ok()).unwrap_or_default();
    // Anything still blank comes from the artist profile's preset.
    let preset = profile_preset(conn, artist_id)?;
    let text = |k: &str| preset.get(k).and_then(|v| v.as_str()).map(str::trim).filter(|v| !v.is_empty()).map(str::to_string);
    if d.genre.is_empty() {
        d.genre = text("genre").unwrap_or_default();
    }
    if d.credits.is_empty() {
        d.credits = text("credits").unwrap_or_default();
    }
    if let Some(copyright) = text("copyright") {
        if d.copyright_template == ArtistDefaults::default().copyright_template {
            d.copyright_template = copyright;
        }
    }
    if d.cover_file_id.is_none() {
        d.cover_file_id = text("artwork");
    }
    Ok(d)
}

/// Mirrors the shared fields into the artist profile's preset so both screens show the same values.
fn sync_profile_preset(conn: &Connection, artist_id: &str, d: &ArtistDefaults) -> Result<()> {
    let mut preset = profile_preset(conn, artist_id)?;
    preset.insert("genre".into(), d.genre.clone().into());
    preset.insert("credits".into(), d.credits.clone().into());
    preset.insert("artwork".into(), d.cover_file_id.clone().unwrap_or_default().into());
    if !d.copyright_template.contains('{') {
        preset.insert("copyright".into(), d.copyright_template.clone().into());
    }
    let json = serde_json::to_string(&serde_json::Value::Object(preset)).map_err(|e| Error::Invalid(e.to_string()))?;
    library::set_setting(conn, &profile_preset_key(artist_id), &json)
}

pub fn save_defaults(conn: &Connection, artist_id: &str, mut d: ArtistDefaults) -> Result<ArtistDefaults> {
    let exists: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM artists WHERE id=?1)", [artist_id], |r| r.get(0))?;
    if !exists {
        return Err(Error::NotFound("artist".into()));
    }
    for field in [&mut d.genre, &mut d.language, &mut d.copyright_template, &mut d.label, &mut d.credits, &mut d.distributor] {
        *field = field.trim().to_string();
    }
    if !matches!(d.explicit.as_str(), "" | "clean" | "explicit") {
        return invalid("explicit default must be clean, explicit or empty");
    }
    if let Some(cover) = &d.cover_file_id {
        let kind: Option<String> = conn.query_row("SELECT kind FROM files WHERE id=?1", [cover], |r| r.get(0)).optional()?;
        if kind.as_deref() != Some("artwork") {
            return invalid("the default cover must be an indexed image");
        }
    }
    let json = serde_json::to_string(&d).map_err(|e| Error::Invalid(e.to_string()))?;
    library::set_setting(conn, &key(artist_id), &json)?;
    sync_profile_preset(conn, artist_id, &d)?;
    Ok(d)
}

/// The audio file a release should use for a track: the chosen preferred version if it is still available,
/// otherwise the best available one (lossless before lossy, then most recently modified).
pub fn preferred_file(conn: &Connection, track_id: &str) -> Result<Option<String>> {
    if conn.query_row("SELECT EXISTS(SELECT 1 FROM tracks t LEFT JOIN files f ON f.id=t.preferred_file_id WHERE t.id=?1 AND t.master_hash IS NOT NULL AND (f.missing=1 OR f.hash IS NOT t.master_hash OR f.probe_error IS NOT NULL))",[track_id],|r|r.get::<_,bool>(0))? {
        return Ok(None);
    }
    let chosen: Option<String> = conn
        .query_row(
            "SELECT f.id FROM tracks t JOIN files f ON f.id=t.preferred_file_id
             WHERE t.id=?1 AND f.missing=0 AND f.kind='audio' AND f.probe_error IS NULL",
            [track_id],
            |r| r.get(0),
        )
        .optional()?;
    if chosen.is_some() {
        return Ok(chosen);
    }
    Ok(conn
        .query_row(
            "SELECT id FROM files WHERE track_id=?1 AND kind='audio' AND missing=0 AND probe_error IS NULL
             ORDER BY ext IN ('wav','flac','aiff','aif') DESC, mtime DESC, id LIMIT 1",
            [track_id],
            |r| r.get(0),
        )
        .optional()?)
}

/// The cover a release should start with for a track: its chosen cover, then any cover linked to it,
/// then artwork embedded in its audio. Only images that are still on disk count.
pub fn track_cover(conn: &Connection, track_id: &str) -> Result<Option<String>> {
    let present = |id: Option<String>| -> Result<Option<String>> {
        let Some(id) = id else { return Ok(None) };
        let path: Option<String> = conn
            .query_row("SELECT path FROM files WHERE id=?1 AND kind='artwork' AND missing=0", [&id], |r| r.get(0))
            .optional()?;
        Ok(path.filter(|p| Path::new(p).is_file()).map(|_| id))
    };
    let direct: Option<String> = conn.query_row("SELECT cover_file_id FROM tracks WHERE id=?1", [track_id], |r| r.get(0)).optional()?.flatten();
    if let Some(id) = present(direct)? {
        return Ok(Some(id));
    }
    let linked: Vec<String> = {
        let mut st = conn.prepare("SELECT file_id FROM track_covers WHERE track_id=?1 ORDER BY added_at DESC")?;
        let rows = st.query_map([track_id], |r| r.get(0))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    for id in linked {
        if let Some(id) = present(Some(id))? {
            return Ok(Some(id));
        }
    }
    let embedded: Option<String> = conn
        .query_row(
            "SELECT f.embedded_cover_file_id FROM files f WHERE f.track_id=?1 AND f.embedded_cover_file_id IS NOT NULL ORDER BY f.mtime DESC LIMIT 1",
            [track_id],
            |r| r.get(0),
        )
        .optional()?;
    present(embedded)
}

fn kind_for(count: usize) -> &'static str {
    match count {
        1 => "single",
        2..=6 => "ep",
        _ => "album",
    }
}

fn fill(template: &str, year: &str, artist: &str) -> String {
    template.replace("{year}", year).replace("{artist}", artist).trim().to_string()
}

/// Builds a draft for the given tracks, in the given order, without saving it.
pub fn prepare(conn: &Connection, track_ids: &[String]) -> Result<Draft> {
    if track_ids.is_empty() {
        return invalid("choose at least one track to release");
    }
    let mut seen = std::collections::HashSet::new();
    if !track_ids.iter().all(|t| seen.insert(t)) {
        return invalid("the same track is listed twice");
    }

    struct Row {
        title: String,
        artist_id: Option<String>,
        genre: Option<String>,
    }
    let placeholders = vec!["?"; track_ids.len()].join(",");
    let artist_names: Vec<String> = {
        let mut st = conn.prepare("SELECT name FROM artists")?;
        let names = st.query_map([], |r| r.get(0))?;
        names.collect::<rusqlite::Result<_>>()?
    };
    let sql = format!("SELECT id, nullif(trim(final_title),''), title, artist_id, genre FROM tracks WHERE id IN ({placeholders})");
    let mut rows: std::collections::HashMap<String, Row> = std::collections::HashMap::new();
    {
        let mut st = conn.prepare(&sql)?;
        let mut q = st.query(params_from_iter(track_ids.iter()))?;
        while let Some(r) = q.next()? {
            let final_title: Option<String> = r.get(1)?;
            let working: String = r.get(2)?;
            // A working title still carrying "master v3", "final", "demo"… is cleaned for the public title.
            let title = public_title(final_title, &working, &artist_names);
            rows.insert(r.get(0)?, Row { title, artist_id: r.get(3)?, genre: r.get(4)? });
        }
    }

    let mut tracks = Vec::with_capacity(track_ids.len());
    for id in track_ids {
        let row = rows.get(id).ok_or_else(|| Error::NotFound("track".into()))?;
        let file_id = preferred_file(conn, id)?;
        if file_id.is_none() {
            return invalid(format!("\"{}\" has no readable audio file to release", row.title));
        }
        // A song that was released before keeps its ISRC.
        let isrc: Option<String> = conn.query_row("SELECT nullif(trim(isrc),'') FROM tracks WHERE id=?1", [id], |r| r.get(0))?;
        tracks.push(DraftTrack { file_id, default_title: row.title.clone(), title_override: None, isrc, explicit: None });
    }

    // The release belongs to the artist of the first track that has one.
    let first = &rows[&track_ids[0]];
    let artist_id = track_ids.iter().find_map(|t| rows[t].artist_id.clone());
    let artist_name: Option<String> = match &artist_id {
        Some(a) => conn.query_row("SELECT name FROM artists WHERE id=?1", [a], |r| r.get(0)).optional()?,
        None => None,
    };
    let d = match &artist_id {
        Some(a) => defaults(conn, a)?,
        None => ArtistDefaults::default(),
    };

    let explicit = Some(d.explicit.clone()).filter(|e| !e.is_empty());
    for t in &mut tracks {
        t.explicit = explicit.clone();
    }

    let mut artwork_id = None;
    for id in track_ids {
        if let Some(cover) = track_cover(conn, id)? {
            artwork_id = Some(cover);
            break;
        }
    }
    if artwork_id.is_none() {
        artwork_id = match &d.cover_file_id {
            Some(id) => track_cover_present(conn, id)?,
            None => None,
        };
    }

    let year = &ymd(now_ms())[..4];
    let copyright = match &artist_name {
        Some(name) if !d.copyright_template.is_empty() => fill(&d.copyright_template, year, name),
        _ => String::new(),
    };
    let genre = if d.genre.is_empty() { first.genre.clone().unwrap_or_default() } else { d.genre.clone() };

    Ok(Draft {
        // A single takes its track's title; a multi-track release needs a name from the user.
        title: if track_ids.len() == 1 { first.title.clone() } else { String::new() },
        kind: kind_for(track_ids.len()).into(),
        artist_id,
        artwork_id,
        genre,
        release_date: None,
        notes: String::new(),
        credits: d.credits.clone(),
        copyright,
        language: d.language.clone(),
        label: d.label.clone(),
        upc: String::new(),
        distribution_status: "draft".into(),
        distributor: d.distributor.clone(),
        tracks,
        splits: Vec::new(),
    })
}

fn track_cover_present(conn: &Connection, file_id: &str) -> Result<Option<String>> {
    let path: Option<String> = conn
        .query_row("SELECT path FROM files WHERE id=?1 AND kind='artwork' AND missing=0", [file_id], |r| r.get(0))
        .optional()?;
    Ok(path.filter(|p| Path::new(p).is_file()).map(|_| file_id.to_string()))
}

/// Prepares and saves a release draft. Multi-track releases get a placeholder title the user can change,
/// because a draft cannot be saved without one.
pub fn start(conn: &Connection, track_ids: &[String]) -> Result<Release> {
    let mut draft = prepare(conn, track_ids)?;
    if draft.title.trim().is_empty() {
        draft.title = format!("Untitled {}", if draft.kind == "album" { "album" } else { "EP" });
    }
    releases::save(conn, None, draft)
}

/// Stores a release's reusable fields as its artist's defaults ("use these next time").
/// The copyright line is turned back into a template when it contains the artist name and a year.
pub fn remember(conn: &Connection, release_id: &str) -> Result<ArtistDefaults> {
    let release = releases::get(conn, release_id)?;
    let draft = release.draft;
    let artist_id = draft.artist_id.clone().ok_or_else(|| Error::Invalid("choose an artist first".into()))?;
    let artist = release.artist.unwrap_or_default();
    let mut d = defaults(conn, &artist_id)?;
    d.genre = draft.genre.clone();
    d.language = draft.language.clone();
    d.label = draft.label.clone();
    d.credits = draft.credits.clone();
    d.distributor = draft.distributor.clone();
    if !draft.copyright.trim().is_empty() {
        let year = &ymd(now_ms())[..4];
        let mut template = draft.copyright.trim().to_string();
        if !artist.is_empty() {
            template = template.replace(&artist, "{artist}");
        }
        template = template.replace(year, "{year}");
        d.copyright_template = template;
    }
    let explicit: Vec<Option<String>> = draft.tracks.iter().map(|t| t.explicit.clone()).collect();
    if let Some(Some(first)) = explicit.first() {
        if explicit.iter().all(|e| e.as_deref() == Some(first.as_str())) {
            d.explicit = first.clone();
        }
    }
    if draft.artwork_id.is_some() && d.cover_file_id.is_none() {
        d.cover_file_id = draft.artwork_id.clone();
    }
    save_defaults(conn, &artist_id, d)
}

/// A release-ready song as Home shows it: the public title and the version a release would use.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ReadyTrack {
    pub track_id: String,
    pub file_id: String,
    pub title: String,
}

/// Release numbers for Home. "Out" means submitted, in review or live.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Overview {
    /// Release-ready songs not yet in a packaged or later release, newest export first.
    pub ready: Vec<ReadyTrack>,
    pub out_this_year: i64,
    /// Most recent release date on or before today among releases that are out.
    pub last_release_date: Option<String>,
}

pub fn overview(conn: &Connection) -> Result<Overview> {
    let artists: Vec<String> = {
        let mut st = conn.prepare("SELECT name FROM artists")?;
        let names = st.query_map([], |r| r.get(0))?;
        names.collect::<rusqlite::Result<_>>()?
    };
    let mut st = conn.prepare(
        "SELECT t.id, nullif(trim(t.final_title),''), t.title,
                (SELECT max(f.mtime) FROM files f WHERE f.track_id=t.id AND f.kind='audio' AND f.missing=0) AS newest
         FROM tracks t
         WHERE t.status='release_ready' AND newest IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM files f JOIN release_tracks rt ON rt.file_id=f.id JOIN releases r ON r.id=rt.release_id
                           WHERE f.track_id=t.id AND r.distribution_status<>'draft')
         ORDER BY newest DESC, t.id",
    )?;
    let rows: Vec<(String, Option<String>, String)> =
        st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<rusqlite::Result<_>>()?;
    let mut ready = Vec::new();
    for (track_id, final_title, working) in rows {
        if let Some(file_id) = preferred_file(conn, &track_id)? {
            ready.push(ReadyTrack { title: public_title(final_title, &working, &artists), track_id, file_id });
        }
    }
    let today = ymd(now_ms());
    let out = "distribution_status IN ('submitted','in_review','live')";
    let out_this_year = conn.query_row(
        &format!("SELECT count(*) FROM releases WHERE {out} AND substr(coalesce(release_date, ''),1,4)=?1"),
        [&today[..4]],
        |r| r.get(0),
    )?;
    let last_release_date = conn.query_row(
        &format!("SELECT max(release_date) FROM releases WHERE {out} AND release_date IS NOT NULL AND release_date<=?1"),
        [&today],
        |r| r.get(0),
    )?;
    Ok(Overview { ready, out_this_year, last_release_date })
}

/// The final title, or the working title without version markers such as "master v3".
pub(crate) fn public_title(final_title: Option<String>, working: &str, artists: &[String]) -> String {
    final_title.unwrap_or_else(|| {
        let cleaned = crate::versions::parse_name(working, artists).title;
        if cleaned.trim().is_empty() { working.to_string() } else { cleaned }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use rusqlite::params;

    fn file(conn: &Connection, dir: &Path, id: &str, track: Option<&str>, name: &str, kind: &str, mtime: i64) {
        let path = dir.join(name);
        std::fs::write(&path, b"x").unwrap();
        let ext = name.rsplit('.').next().unwrap();
        conn.execute(
            "INSERT INTO files (id, track_id, path, dir, filename, original_path, original_filename, ext, kind, size, mtime, imported_at, scanned_at)
             VALUES (?1,?2,?3,?4,?5,?3,?5,?6,?7,1,?8,0,0)",
            params![id, track, path.to_string_lossy(), dir.to_string_lossy(), name, ext, kind, mtime],
        )
        .unwrap();
    }

    fn track(conn: &Connection, id: &str, title: &str, artist: Option<&str>) {
        conn.execute("INSERT INTO tracks (id, title, artist_id, created_at, updated_at) VALUES (?1,?2,?3,0,0)", params![id, title, artist]).unwrap();
    }

    fn setup() -> (tempfile::TempDir, Connection) {
        let tmp = tempfile::tempdir().unwrap();
        let conn = db::open_in_memory().unwrap();
        conn.execute("INSERT INTO artists (id, name, created_at) VALUES ('a', 'Example Artist', 0)", []).unwrap();
        (tmp, conn)
    }

    #[test]
    fn overview_lists_ready_songs_by_public_title_until_they_are_packaged() {
        let (tmp, conn) = setup();
        track(&conn, "t", "night drive master v3", Some("a"));
        track(&conn, "u", "low tide", Some("a"));
        conn.execute("UPDATE tracks SET status='release_ready'", []).unwrap();
        file(&conn, tmp.path(), "f", Some("t"), "night drive master v3.wav", "audio", 2);
        file(&conn, tmp.path(), "g", Some("u"), "low tide.wav", "audio", 1);
        let o = overview(&conn).unwrap();
        assert_eq!(o.ready.iter().map(|r| r.title.as_str()).collect::<Vec<_>>(), ["night drive", "low tide"]);
        assert_eq!((o.out_this_year, o.last_release_date), (0, None));

        let release = start(&conn, &["t".into()]).unwrap();
        assert_eq!(overview(&conn).unwrap().ready.len(), 2, "a draft does not count as packaged");
        let year = &ymd(now_ms())[..4];
        conn.execute("UPDATE releases SET distribution_status='live', release_date=?2 WHERE id=?1", params![release.id, format!("{year}-01-01")]).unwrap();
        let o = overview(&conn).unwrap();
        assert_eq!(o.ready.iter().map(|r| r.track_id.as_str()).collect::<Vec<_>>(), ["u"]);
        assert_eq!((o.out_this_year, o.last_release_date.as_deref()), (1, Some(format!("{year}-01-01").as_str())));
    }

    #[test]
    fn a_songs_isrc_and_the_release_splits_are_kept() {
        let (tmp, conn) = setup();
        track(&conn, "t", "night drive", Some("a"));
        file(&conn, tmp.path(), "f", Some("t"), "night drive.wav", "audio", 1);
        let first = start(&conn, &["t".into()]).unwrap();
        let mut draft = first.draft;
        draft.tracks[0].isrc = Some("QZ-ES5-26-00001".into());
        draft.splits = vec![
            releases::Split { name: " Example Artist ".into(), role: "writer".into(), share: Some(60.0), track: None },
            releases::Split { name: "Co Writer".into(), role: "writer".into(), share: Some(30.0), track: Some(1) },
            releases::Split { name: "".into(), ..Default::default() },
        ];
        let saved = releases::save(&conn, Some(&first.id), draft).unwrap();
        assert_eq!(saved.draft.splits.len(), 2, "blank rows are dropped");
        assert_eq!(saved.draft.splits[0].name, "Example Artist");
        assert_eq!(releases::uneven_shares(&saved.draft.splits, 1), [(1, 90.0)]);
        assert!(releases::splits_sheet(&saved.draft, Some("Example Artist")).contains("Songwriter: Co Writer  30%"));
        let report = crate::distributors::check(&conn, &first.id, false).unwrap();
        assert!(report.checks.iter().any(|c| c.code == "splits"));
        // The next release of the same song starts with its ISRC.
        let again = prepare(&conn, &["t".into()]).unwrap();
        assert_eq!(again.tracks[0].isrc.as_deref(), Some("QZ-ES5-26-00001"));
    }

    #[test]
    fn picks_the_preferred_version_then_the_best_available() {
        let (tmp, conn) = setup();
        track(&conn, "t", "night drive", Some("a"));
        file(&conn, tmp.path(), "mp3", Some("t"), "room.mp3", "audio", 300);
        file(&conn, tmp.path(), "old", Some("t"), "room demo.wav", "audio", 100);
        file(&conn, tmp.path(), "new", Some("t"), "room master.wav", "audio", 200);
        assert_eq!(preferred_file(&conn, "t").unwrap().as_deref(), Some("new"), "newest lossless beats a newer MP3");
        conn.execute("UPDATE tracks SET preferred_file_id='old' WHERE id='t'", []).unwrap();
        assert_eq!(preferred_file(&conn, "t").unwrap().as_deref(), Some("old"), "an explicit choice wins");
        conn.execute("UPDATE files SET missing=1 WHERE id='old'", []).unwrap();
        assert_eq!(preferred_file(&conn, "t").unwrap().as_deref(), Some("new"), "a missing preferred file is skipped");
    }

    #[test]
    fn prepares_a_single_from_saved_defaults_without_inventing_identifiers() {
        let (tmp, conn) = setup();
        track(&conn, "t", "night drive final", Some("a"));
        conn.execute("UPDATE tracks SET final_title='Night Drive' WHERE id='t'", []).unwrap();
        file(&conn, tmp.path(), "f", Some("t"), "room.wav", "audio", 1);
        file(&conn, tmp.path(), "cover", None, "cover.jpg", "artwork", 1);

        // Before any defaults: title, artist and audio are filled; the rest is left for the user.
        let d = prepare(&conn, &["t".into()]).unwrap();
        assert_eq!((d.title.as_str(), d.kind.as_str(), d.artist_id.as_deref()), ("Night Drive", "single", Some("a")));
        // Without a final title, version markers are dropped from the working title.
        conn.execute("UPDATE tracks SET final_title=NULL, title='night drive master v3' WHERE id='t'", []).unwrap();
        assert_eq!(prepare(&conn, &["t".into()]).unwrap().title, "night drive");
        conn.execute("UPDATE tracks SET final_title='Night Drive' WHERE id='t'", []).unwrap();
        assert_eq!(d.tracks[0].file_id.as_deref(), Some("f"));
        assert!(d.genre.is_empty() && d.language.is_empty() && d.artwork_id.is_none());
        assert!(d.copyright.starts_with("℗ ") && d.copyright.ends_with(" Example Artist"));

        save_defaults(&conn, "a", ArtistDefaults {
            genre: "Industrial".into(), language: "Instrumental".into(), explicit: "clean".into(), distributor: "routenote".into(),
            cover_file_id: Some("cover".into()), copyright_template: "{year} {artist} Records".into(), ..Default::default()
        })
        .unwrap();
        let d = prepare(&conn, &["t".into()]).unwrap();
        assert_eq!((d.genre.as_str(), d.language.as_str(), d.distributor.as_str()), ("Industrial", "Instrumental", "routenote"));
        assert_eq!(d.artwork_id.as_deref(), Some("cover"), "artist default cover used when the track has none");
        assert_eq!(d.tracks[0].explicit.as_deref(), Some("clean"));
        assert!(d.copyright.ends_with("Example Artist Records") && d.copyright[..4].chars().all(|c| c.is_ascii_digit()));
        assert!(d.upc.is_empty() && d.tracks[0].isrc.is_none(), "identifiers are never generated");

        // A track's own cover beats the artist default.
        file(&conn, tmp.path(), "own", None, "own.png", "artwork", 2);
        conn.execute("UPDATE tracks SET cover_file_id='own' WHERE id='t'", []).unwrap();
        assert_eq!(prepare(&conn, &["t".into()]).unwrap().artwork_id.as_deref(), Some("own"));
    }

    #[test]
    fn artist_profile_preset_fills_what_was_never_saved_here() {
        let (tmp, conn) = setup();
        track(&conn, "t", "room", Some("a"));
        file(&conn, tmp.path(), "f", Some("t"), "room.wav", "audio", 1);
        file(&conn, tmp.path(), "art", None, "art.jpg", "artwork", 1);
        library::set_setting(&conn, "artist.preset.a", r#"{"genre":"Noise","credits":"Prod. Example Artist","copyright":"2026 Example Artist","artwork":"art","videoTitle":"x"}"#).unwrap();
        let d = prepare(&conn, &["t".into()]).unwrap();
        assert_eq!((d.genre.as_str(), d.credits.as_str(), d.copyright.as_str(), d.artwork_id.as_deref()), ("Noise", "Prod. Example Artist", "2026 Example Artist", Some("art")));
        // Its other fields (YouTube settings) survive a save from the release flow.
        save_defaults(&conn, "a", ArtistDefaults { genre: "Drone".into(), ..defaults(&conn, "a").unwrap() }).unwrap();
        let preset: serde_json::Value = serde_json::from_str(&library::get_settings(&conn).unwrap()["artist.preset.a"]).unwrap();
        assert_eq!((preset["genre"].as_str(), preset["videoTitle"].as_str()), (Some("Drone"), Some("x")));
    }

    #[test]
    fn multi_track_releases_keep_order_and_start_as_saved_drafts() {
        let (tmp, conn) = setup();
        for (i, name) in ["one", "two", "three"].iter().enumerate() {
            track(&conn, name, name, Some("a"));
            file(&conn, tmp.path(), &format!("f{i}"), Some(name), &format!("{name}.wav"), "audio", 1);
        }
        let ids: Vec<String> = ["three", "one", "two"].iter().map(|s| s.to_string()).collect();
        let release = start(&conn, &ids).unwrap();
        assert_eq!((release.draft.kind.as_str(), release.draft.title.as_str()), ("ep", "Untitled EP"));
        let titles: Vec<&str> = release.draft.tracks.iter().map(|t| t.default_title.as_str()).collect();
        assert_eq!(titles, vec!["three", "one", "two"]);

        assert!(prepare(&conn, &[]).is_err());
        assert!(prepare(&conn, &["one".into(), "one".into()]).is_err());
        track(&conn, "silent", "no audio", Some("a"));
        assert!(prepare(&conn, &["silent".into()]).unwrap_err().to_string().contains("no readable audio"));
    }

    #[test]
    fn remembering_a_release_turns_it_into_next_times_defaults() {
        let (tmp, conn) = setup();
        track(&conn, "t", "room", Some("a"));
        file(&conn, tmp.path(), "f", Some("t"), "room.wav", "audio", 1);
        let mut draft = prepare(&conn, &["t".into()]).unwrap();
        let year = ymd(now_ms())[..4].to_string();
        draft.genre = "Ambient".into();
        draft.language = "Instrumental".into();
        draft.copyright = format!("{year} Example Artist");
        draft.distributor = "amuse".into();
        draft.tracks[0].explicit = Some("explicit".into());
        let saved = releases::save(&conn, None, draft).unwrap();

        let d = remember(&conn, &saved.id).unwrap();
        assert_eq!((d.genre.as_str(), d.language.as_str(), d.distributor.as_str(), d.explicit.as_str()), ("Ambient", "Instrumental", "amuse", "explicit"));
        assert_eq!(d.copyright_template, "{year} {artist}");
        assert_eq!(defaults(&conn, "a").unwrap(), d, "stored and read back");

        // The artist profile's preset shows the same genre afterwards.
        let preset: serde_json::Value = serde_json::from_str(&library::get_settings(&conn).unwrap()["artist.preset.a"]).unwrap();
        assert_eq!(preset["genre"], "Ambient");

        assert!(save_defaults(&conn, "missing", ArtistDefaults::default()).is_err());
        assert!(save_defaults(&conn, "a", ArtistDefaults { explicit: "maybe".into(), ..Default::default() }).is_err());
        assert!(save_defaults(&conn, "a", ArtistDefaults { cover_file_id: Some("f".into()), ..Default::default() }).is_err(), "audio is not a cover");
    }
}
