//! Local release drafts. A saved tracklist pins a physical version and snapshots its public title.

use crate::{error::invalid, new_id, now_ms, Error, Result};
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, path::Path};

#[derive(Debug, Default, Deserialize, Serialize)]
pub struct DraftTrack {
    pub file_id: Option<String>,
    #[serde(default)]
    pub default_title: String,
    pub title_override: Option<String>,
    /// Stored exactly as entered. Never generated.
    #[serde(default)]
    pub isrc: Option<String>,
    /// `None` until the user confirms it; then "explicit" or "clean".
    #[serde(default)]
    pub explicit: Option<String>,
}

#[derive(Debug, Default, Deserialize, Serialize)]
pub struct Draft {
    pub title: String,
    pub kind: String,
    pub artist_id: Option<String>,
    pub artwork_id: Option<String>,
    pub genre: String,
    pub release_date: Option<String>,
    pub notes: String,
    pub credits: String,
    pub copyright: String,
    #[serde(default)]
    pub language: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub upc: String,
    /// Where the release stands with the distributor, as reported by the user.
    #[serde(default)]
    pub distribution_status: String,
    /// Id of the distributor profile this release is checked and packaged against. Empty = basic checks only.
    #[serde(default)]
    pub distributor: String,
    pub tracks: Vec<DraftTrack>,
    /// Who did what, and their share. Advisory paperwork: nothing is sent anywhere.
    #[serde(default)]
    pub splits: Vec<Split>,
}

#[derive(Debug, Default, Clone, Deserialize, Serialize, PartialEq)]
#[serde(default)]
pub struct Split {
    pub name: String,
    /// "writer", "producer", "performer", "featured", "mixing", "mastering" or free text.
    pub role: String,
    /// Percentage of this track's (or every track's) share. `None` = credit only.
    pub share: Option<f64>,
    /// 1-based track position, or `None` for every track.
    pub track: Option<i64>,
}

pub const SPLIT_ROLES: [(&str, &str); 7] = [
    ("writer", "Songwriter"), ("composer", "Composer"), ("producer", "Producer"), ("performer", "Performer"),
    ("featured", "Featured artist"), ("mixing", "Mixing engineer"), ("mastering", "Mastering engineer"),
];

pub fn role_label(role: &str) -> &str {
    SPLIT_ROLES.iter().find(|(id, _)| *id == role).map(|(_, label)| *label).unwrap_or(role)
}

/// Share totals per track that are set but do not add up to 100%, as (track position, total).
pub fn uneven_shares(splits: &[Split], track_count: usize) -> Vec<(i64, f64)> {
    let mut out = Vec::new();
    for position in 1..=track_count as i64 {
        let shares: Vec<f64> = splits.iter().filter(|s| s.track.is_none_or(|t| t == position)).filter_map(|s| s.share).collect();
        let total: f64 = shares.iter().sum();
        if !shares.is_empty() && (total - 100.0).abs() > 0.01 {
            out.push((position, total));
        }
    }
    out
}

/// A plain-text sheet of credits and splits, for collaborators and the package.
pub fn splits_sheet(draft: &Draft, artist: Option<&str>) -> String {
    use std::fmt::Write;
    let mut out = format!("{}{}\n", draft.title, artist.map(|a| format!(" by {a}")).unwrap_or_default());
    if let Some(date) = &draft.release_date { let _ = writeln!(out, "Release date: {date}"); }
    out.push('\n');
    if draft.splits.is_empty() {
        out.push_str("No credits or splits recorded.\n");
        return out;
    }
    for (index, track) in draft.tracks.iter().enumerate() {
        let position = index as i64 + 1;
        let title = track.title_override.as_deref().unwrap_or(&track.default_title);
        let _ = writeln!(out, "{position}. {title}");
        for s in draft.splits.iter().filter(|s| s.track.is_none_or(|t| t == position)) {
            let share = s.share.map(|v| format!("  {v}%")).unwrap_or_default();
            let _ = writeln!(out, "   {}: {}{share}", role_label(&s.role), s.name.trim());
        }
    }
    let uneven = uneven_shares(&draft.splits, draft.tracks.len());
    if !uneven.is_empty() {
        out.push_str("\nShares that do not add up to 100%:\n");
        for (position, total) in uneven { let _ = writeln!(out, "   Track {position}: {total}%"); }
    }
    out.push_str("\nA record of what was agreed, not a contract. Confirm splits with everyone listed before release.\n");
    out
}

pub const DISTRIBUTION_STATUSES: [&str; 6] = ["draft", "packaged", "submitted", "in_review", "live", "rejected"];

#[derive(Debug, Serialize)]
pub struct Release {
    pub id: String,
    pub draft: Draft,
    pub artist: Option<String>,
    pub artwork_path: Option<String>,
    pub issues: Vec<String>,
    pub packaged_at:Option<i64>,
    pub changed_fields:Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct ReleaseSummary {
    pub id: String,
    pub title: String,
    pub kind: String,
    pub artist: Option<String>,
    pub track_count: i64,
    pub release_date: Option<String>,
    pub distribution_status: String,
    pub artist_id: Option<String>,
}

pub fn list(conn: &Connection) -> Result<Vec<ReleaseSummary>> {
    let mut st = conn.prepare(
        "SELECT r.id, r.title, r.kind, a.name, (SELECT count(*) FROM release_tracks t WHERE t.release_id=r.id),
                r.release_date, r.distribution_status, r.artist_id
         FROM releases r LEFT JOIN artists a ON a.id=r.artist_id ORDER BY r.updated_at DESC, r.id",
    )?;
    let rows = st.query_map([], |r| Ok(ReleaseSummary {
        id: r.get(0)?, title: r.get(1)?, kind: r.get(2)?, artist: r.get(3)?, track_count: r.get(4)?,
        release_date: r.get(5)?, distribution_status: r.get(6)?, artist_id: r.get(7)?,
    }))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn package_data(conn:&Connection,draft:&Draft,artist:Option<&str>)->Result<serde_json::Value> {
    let mut data=serde_json::to_value(draft).map_err(|e|Error::Invalid(e.to_string()))?;
    data["distribution_status"]=serde_json::Value::Null;
    data["artist"]=serde_json::json!(artist);
    let mut assets=Vec::new();
    for id in draft.artwork_id.iter().chain(draft.tracks.iter().filter_map(|t|t.file_id.as_ref())){
        let asset=conn.query_row("SELECT f.hash,f.missing,t.preferred_file_id,t.cover_file_id FROM files f LEFT JOIN tracks t ON t.id=f.track_id WHERE f.id=?1",[id],|r|
            Ok((r.get::<_,Option<String>>(0)?,r.get::<_,bool>(1)?,r.get::<_,Option<String>>(2)?,r.get::<_,Option<String>>(3)?))).optional()?;
        assets.push(asset);
    }
    data["assets"]=serde_json::json!(assets);
    Ok(data)
}
fn package_signature(conn:&Connection,draft:&Draft,artist:Option<&str>)->Result<String>{
    Ok(blake3::hash(package_data(conn,draft,artist)?.to_string().as_bytes()).to_hex().to_string())
}

pub fn get(conn: &Connection, id: &str) -> Result<Release> {
    let (mut draft, artist, artwork_path): (Draft, Option<String>, Option<String>) = conn.query_row(
        "SELECT r.title, r.kind, r.artist_id, r.artwork_id, r.genre, r.release_date, r.notes, a.name, f.path, r.credits, r.copyright,
                r.language, r.label, r.upc, r.distribution_status, r.distributor, r.splits
         FROM releases r LEFT JOIN artists a ON a.id=r.artist_id LEFT JOIN files f ON f.id=r.artwork_id AND f.missing=0
         WHERE r.id=?1",
        [id], |r| Ok((Draft {
            title: r.get(0)?, kind: r.get(1)?, artist_id: r.get(2)?, artwork_id: r.get(3)?, genre: r.get(4)?,
            release_date: r.get(5)?, notes: r.get(6)?, credits: r.get(9)?, copyright: r.get(10)?,
            language: r.get(11)?, label: r.get(12)?, upc: r.get(13)?, distribution_status: r.get(14)?, distributor: r.get(15)?, tracks: Vec::new(),
            splits: serde_json::from_str(&r.get::<_, String>(16)?).unwrap_or_default(),
        }, r.get(7)?, r.get(8)?)),
    ).optional()?.ok_or_else(|| Error::NotFound("release draft".into()))?;

    let artwork_path = artwork_path.filter(|path| Path::new(path).is_file());
    let mut issues = Vec::new();
    if artist.is_none() { issues.push("Choose an artist.".into()); }
    if draft.genre.is_empty() { issues.push("Add a genre.".into()); }
    if artwork_path.is_none() { issues.push("Choose available cover artwork.".into()); }
    let mut titles = HashSet::new();
    let mut st = conn.prepare(
        "SELECT t.file_id, t.default_title, t.title_override, f.path, f.probe_error, f.peak_db, t.isrc, t.explicit
         FROM release_tracks t LEFT JOIN files f ON f.id=t.file_id AND f.missing=0
         WHERE t.release_id=?1 ORDER BY t.position",
    )?;
    let mut rows = st.query([id])?;
    while let Some(row) = rows.next()? {
        let track = DraftTrack { file_id: row.get(0)?, default_title: row.get(1)?, title_override: row.get(2)?, isrc: row.get(6)?, explicit: row.get(7)? };
        let title = track.title_override.as_deref().unwrap_or(&track.default_title);
        let position = draft.tracks.len() + 1;
        if !titles.insert(title.to_lowercase()) { issues.push(format!("Track {position} repeats the title {title:?}.")); }
        let path: Option<String> = row.get(3)?;
        if !path.is_some_and(|path| Path::new(&path).is_file()) {
            issues.push(format!("Track {position} is missing its selected audio."));
        } else if let Some(error) = row.get::<_, Option<String>>(4)? {
            issues.push(format!("Track {position} could not be read: {error}"));
        } else if row.get::<_, Option<f64>>(5)?.is_some_and(|peak| peak >= -0.01) {
            issues.push(format!("Track {position} reaches full scale. Check for clipping."));
        }
        draft.tracks.push(track);
    }
    if draft.tracks.is_empty() { issues.push("Add at least one track.".into()); }
    let previous:Option<String>=conn.query_row("SELECT packaged_signature FROM releases WHERE id=?1",[id],|r|r.get(0))?;
    if let Some(last)=previous {
        if last!=package_signature(conn,&draft,artist.as_deref())? {
            issues.push("Changed since packaging. Review audio, artwork and release details before using the previous package.".into());
        }
    }
    for (i,track) in draft.tracks.iter().enumerate(){
        if let Some(file)=&track.file_id {
            if conn.query_row("SELECT EXISTS(SELECT 1 FROM files f JOIN tracks t ON f.track_id=t.id WHERE f.id=?1 AND t.master_hash IS NOT NULL AND (t.preferred_file_id IS NOT f.id OR f.hash IS NOT t.master_hash))",[file],|r|r.get::<_,bool>(0))? {
                issues.push(format!("Track {} differs from the locked master.",i+1));
            }
        }
    }
    let (packaged_at,raw):(Option<i64>,Option<String>)=conn.query_row("SELECT packaged_at,package_data FROM releases WHERE id=?1",[id],|r|Ok((r.get(0)?,r.get(1)?)))?;
    let mut changed_fields=Vec::new();
    if let Some(previous)=raw.and_then(|s|serde_json::from_str::<serde_json::Value>(&s).ok()){
        let current=package_data(conn,&draft,artist.as_deref())?;
        if let Some(fields)=current.as_object(){
            for (k,v) in fields{
                if previous[k]!=*v {
                    let name=match k.as_str(){
                        "assets"=>"source files or master selection","artwork_id"=>"artwork","tracks"=>"track list or track metadata","artist_id"=>"artist",other=>other
                    }.replace('_'," ");
                    if !changed_fields.contains(&name){changed_fields.push(name);}
                }
            }
        }
    }
    Ok(Release { id: id.into(), draft, artist, artwork_path, issues, packaged_at, changed_fields })
}

pub fn save(conn: &Connection, id: Option<&str>, mut draft: Draft) -> Result<Release> {
    draft.title = draft.title.trim().to_string();
    draft.genre = draft.genre.trim().to_string();
    if draft.title.is_empty() { return invalid("give this release a title"); }
    if !matches!(draft.kind.as_str(), "single" | "ep" | "album" | "mixtape" | "compilation") {
        return invalid("unknown release type");
    }
    if draft.distribution_status.is_empty() { draft.distribution_status = "draft".into(); }
    // Empty rows from the editor are dropped rather than rejected.
    draft.splits.retain(|s| !s.name.trim().is_empty());
    for s in &mut draft.splits {
        s.name = s.name.trim().to_string();
        s.role = s.role.trim().to_string();
        if s.share.is_some_and(|v| !(0.0..=100.0).contains(&v) || v.is_nan()) { return invalid("a share must be between 0 and 100%"); }
        if s.track.is_some_and(|t| t < 1 || t as usize > draft.tracks.len()) { s.track = None; }
    }
    let splits = serde_json::to_string(&draft.splits).map_err(|e| Error::Invalid(e.to_string()))?;
    if !DISTRIBUTION_STATUSES.contains(&draft.distribution_status.as_str()) {
        return invalid("unknown distribution status");
    }
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    if let Some(artwork) = &draft.artwork_id {
        let kind: Option<String> = tx.query_row("SELECT kind FROM files WHERE id=?1", [artwork], |r| r.get(0)).optional()?;
        if kind.as_deref() != Some("artwork") { return invalid("choose an indexed artwork file"); }
    }
    if let Some(id) = id {
        if !tx.query_row("SELECT EXISTS(SELECT 1 FROM releases WHERE id=?1)", [id], |row| row.get::<_, bool>(0))? {
            return Err(Error::NotFound("release draft".into()));
        }
    }
    let key = id.map(str::to_string).unwrap_or_else(new_id);
    tx.execute(
        "INSERT INTO releases (id, title, kind, artist_id, artwork_id, genre, release_date, notes, credits, copyright, updated_at,
           language, label, upc, distribution_status, distributor, splits)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17)
         ON CONFLICT(id) DO UPDATE SET title=excluded.title, kind=excluded.kind, artist_id=excluded.artist_id,
         artwork_id=excluded.artwork_id, genre=excluded.genre, release_date=excluded.release_date,
         notes=excluded.notes, credits=excluded.credits, copyright=excluded.copyright, updated_at=excluded.updated_at,
         language=excluded.language, label=excluded.label, upc=excluded.upc, distribution_status=excluded.distribution_status,
         distributor=excluded.distributor, splits=excluded.splits",
        params![key, draft.title, draft.kind, draft.artist_id, draft.artwork_id, draft.genre, draft.release_date, draft.notes,
            draft.credits.trim(), draft.copyright.trim(), now_ms(), draft.language.trim(), draft.label.trim(), draft.upc.trim(),
            draft.distribution_status, draft.distributor.trim(), splits],
    )?;
    tx.execute("DELETE FROM release_tracks WHERE release_id=?1", [&key])?;
    let mut audio = HashSet::new();
    for (index, track) in draft.tracks.iter_mut().enumerate() {
        if let Some(file_id) = &track.file_id {
            if !audio.insert(file_id) { return invalid("the same audio version appears twice"); }
            let names: Option<(Option<String>, Option<String>, String)> = tx.query_row(
                "SELECT nullif(trim(t.final_title),''), t.title, f.filename FROM files f LEFT JOIN tracks t ON t.id=f.track_id
                 WHERE f.id=?1 AND f.kind='audio'",
                [file_id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            ).optional()?;
            let Some((final_title, working, filename)) = names else { return invalid("choose an indexed audio version"); };
            // The public title: never "night drive master v3".
            let working = working.unwrap_or_else(|| Path::new(&filename).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or(filename));
            let default_title = crate::quick_release::public_title(final_title, &working, &artist_names(&tx)?);
            if track.default_title.trim().is_empty() { track.default_title = default_title; }
        }
        if track.default_title.trim().is_empty() { return invalid("each track needs a title or an audio source"); }
        let title_override = track.title_override.as_deref().map(str::trim).filter(|title| !title.is_empty());
        let isrc = track.isrc.as_deref().map(str::trim).filter(|v| !v.is_empty());
        let explicit = track.explicit.as_deref().filter(|v| matches!(*v, "explicit" | "clean"));
        tx.execute(
            "INSERT INTO release_tracks (release_id, position, file_id, default_title, title_override, isrc, explicit) VALUES (?1,?2,?3,?4,?5,?6,?7)",
            params![key, (index + 1) as i64, track.file_id, track.default_title.trim(), title_override, isrc, explicit],
        )?;
        // A valid ISRC belongs to the recording, so the song remembers it for its next release.
        if let (Some(isrc), Some(file_id)) = (isrc.filter(|v| crate::distributors::valid_isrc(v)), &track.file_id) {
            tx.execute("UPDATE tracks SET isrc=?1 WHERE id=(SELECT track_id FROM files WHERE id=?2)", params![isrc, file_id])?;
        }
    }
    let saved = get(&tx, &key)?;
    tx.commit()?;
    Ok(saved)
}

fn artist_names(conn: &Connection) -> Result<Vec<String>> {
    let mut st = conn.prepare_cached("SELECT name FROM artists")?;
    let names = st.query_map([], |r| r.get(0))?;
    Ok(names.collect::<rusqlite::Result<_>>()?)
}

pub fn remove(conn: &Connection, id: &str) -> Result<()> {
    if conn.execute("DELETE FROM releases WHERE id=?1", [id])? == 0 {
        return Err(Error::NotFound("release draft".into()));
    }
    Ok(())
}

#[derive(Debug, Default, Clone, Copy, Deserialize)]
#[serde(default)]
pub struct PackageOptions {
    /// Write converted copies of lossless masters that do not meet the chosen distributor's audio format, using the
    /// profile's conversion target. Explicit opt-in: it can change bit depth and sample rate in the copies.
    /// Originals are only read.
    #[serde(alias = "convert_for_routenote")]
    pub convert: bool,
    /// Also write `<release>.zip` next to the package folder.
    pub zip: bool,
}

#[derive(Debug, Serialize)]
pub struct Packaged {
    pub folder: String,
    pub zip: Option<String>,
    pub converted: usize,
}

#[cfg(windows)]
pub fn package(conn: &Connection, id: &str, destination: &Path) -> Result<std::path::PathBuf> {
    package_with(conn, id, destination, PackageOptions::default()).map(|p| std::path::PathBuf::from(p.folder))
}

#[cfg(windows)]
pub(crate) fn zip_folder(folder: &Path, zip_path: &Path) -> Result<()> {
    use std::io::Write;
    use zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};
    let part = zip_path.with_extension(format!("{}.vestige-part", crate::new_id()));
    let owned = std::fs::File::create_new(&part)?;
    let outcome = (|| -> Result<()> {
        let mut writer = ZipWriter::new(owned);
        let root = folder.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        for entry in walkdir::WalkDir::new(folder).sort_by_file_name() {
            let entry = entry.map_err(|e| Error::Invalid(e.to_string()))?;
            if !entry.file_type().is_file() { continue; }
            let relative = entry.path().strip_prefix(folder).map_err(|e| Error::Invalid(e.to_string()))?;
            let name = format!("{root}/{}", relative.to_string_lossy().replace('\\', "/"));
            // Audio and JPEG are already compressed; storing them is faster and no larger.
            let text = entry.path().extension().is_some_and(|e| matches!(e.to_string_lossy().to_lowercase().as_str(), "txt" | "json" | "csv" | "wav" | "aiff" | "aif" | "png"));
            let options = SimpleFileOptions::default()
                .compression_method(if text { CompressionMethod::Deflated } else { CompressionMethod::Stored })
                .large_file(entry.metadata().map(|m| m.len() >= u32::MAX as u64).unwrap_or(false));
            writer.start_file(name, options).map_err(|e| Error::Invalid(e.to_string()))?;
            std::io::copy(&mut std::fs::File::open(entry.path())?, &mut writer)?;
        }
        writer.finish().map_err(|e| Error::Invalid(e.to_string()))?.flush()?;
        publish_package(&part, zip_path)
    })();
    if outcome.is_err() { let _ = std::fs::remove_file(&part); }
    outcome
}

#[cfg(windows)]
pub fn package_with(conn: &Connection, id: &str, destination: &Path, options: PackageOptions) -> Result<Packaged> {
    use crate::{is_protected_dir, ops::copy_verified, rename::{clean_name, validate_name}, distributors};
    use serde_json::json;
    use std::{fmt::Write, fs};

    let destination = destination.canonicalize()?;
    if !destination.is_dir() || is_protected_dir(&destination) {
        return invalid("choose a writable package destination");
    }
    let tx = conn.unchecked_transaction()?;
    let release = get(&tx, id)?;
    let snapshot=package_data(&tx,&release.draft,release.artist.as_deref())?.to_string();
    let signature=blake3::hash(snapshot.as_bytes()).to_hex().to_string();
    let draft = release.draft;
    let profile = distributors::get(&tx, &draft.distributor).or_else(|_| distributors::get(&tx, distributors::NONE))?;
    let artist = release.artist.ok_or_else(|| Error::Invalid("choose an artist before packaging".into()))?;
    let artwork = release.artwork_path.ok_or_else(|| Error::Invalid("choose available cover artwork before packaging".into()))?;
    if draft.tracks.is_empty() || draft.genre.is_empty() {
        return invalid("add a genre and at least one track before packaging");
    }

    let folder = clean_name(&draft.title);
    if let Some(problem) = validate_name(&folder) {
        return invalid(format!("release folder name {problem}"));
    }
    let output = destination.join(folder);
    if output.symlink_metadata().is_ok() {
        return Err(Error::Conflict("a package with this name already exists in the destination".into()));
    }
    let zip_path = destination.join(format!("{}.zip", output.file_name().map(|n| n.to_string_lossy()).unwrap_or_default()));
    if options.zip && zip_path.symlink_metadata().is_ok() {
        return Err(Error::Conflict("a ZIP with this name already exists in the destination".into()));
    }
    let staged = tempfile::Builder::new().prefix(".vestige-release-").tempdir_in(destination)?;
    fs::create_dir(staged.path().join("Audio"))?;
    let artwork = Path::new(&artwork);
    let ext = artwork.extension().and_then(|ext| ext.to_str()).ok_or_else(|| Error::Invalid("cover artwork has no file extension".into()))?;
    // RouteNote asks for the .jpg spelling; the bytes are copied unchanged either way.
    let cover_name = if ext.eq_ignore_ascii_case("jpeg") { "cover.jpg".to_string() } else { format!("cover.{ext}") };
    copy_verified(artwork, &staged.path().join(&cover_name))?;

    let mut tracks = Vec::new();
    let mut tracklist = String::new();
    let mut converted_count = 0;
    let mut csv = "track_number,track_title,artist,release_title,genre,release_date,audio_file,isrc,explicit\r\n".to_string();
    let width = draft.tracks.len().to_string().len().max(2);
    for (index, track) in draft.tracks.iter().enumerate() {
        let number = index + 1;
        let source: Option<(String, String, Option<String>)> = tx.query_row(
            "SELECT path, ext, probe_error FROM files WHERE id=?1 AND kind='audio' AND missing=0",
            [&track.file_id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        ).optional()?;
        let Some((source, ext, None)) = source else {
            return invalid(format!("track {number} needs a readable audio source"));
        };
        if !Path::new(&source).is_file() {
            return invalid(format!("track {number} is missing its selected audio"));
        }
        let title = track.title_override.as_deref().unwrap_or(&track.default_title);
        let mut convert = false;
        let mut effective = None;
        if options.convert {
            let (sample_rate, bit_depth, channels, bitrate_kbps) = tx.query_row(
                "SELECT sample_rate, bit_depth, channels, bitrate_kbps FROM files WHERE id=?1",
                [&track.file_id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )?;
            let facts = distributors::AudioFacts { ext: &ext, sample_rate, bit_depth, channels, bitrate_kbps };
            effective = distributors::effective_target(&profile.audio, &facts);
            match distributors::audio_problem(&profile.audio, &facts) {
                Some((_, true)) => convert = true,
                Some((why, false)) => return invalid(format!("track {number} does not meet {}'s format and cannot be converted: {why}", profile.name)),
                None => {}
            }
        }
        let target = effective.as_ref().filter(|_| convert);
        let out_ext = target.map(|t| t.format.as_str()).unwrap_or(ext.as_str());
        let name = format!("{number:0width$} - {}.{out_ext}", clean_name(title));
        if let Some(problem) = validate_name(&name) {
            return invalid(format!("track {number} filename {problem}"));
        }
        let relative = format!("Audio/{name}");
        if let Some(target) = target {
            distributors::convert_audio(Path::new(&source), &staged.path().join(&relative), target)?;
            converted_count += 1;
        } else {
            copy_verified(Path::new(&source), &staged.path().join(&relative))?;
        }
        let source_name = Path::new(&source).file_name().map(|n| n.to_string_lossy().into_owned());
        tracks.push(json!({
            "number": number, "title": title, "audio_file": relative, "isrc": track.isrc, "explicit": track.explicit,
            "source_file": source_name, "converted": target.map(|t| format!("{} {} Hz {}-bit", t.format, t.sample_rate, t.bit_depth)),
        }));
        writeln!(&mut tracklist, "{number:0width$}. {title}").expect("writing a String");
        let values = [title, &artist, &draft.title, &draft.genre, draft.release_date.as_deref().unwrap_or(""), &relative,
            track.isrc.as_deref().unwrap_or(""), track.explicit.as_deref().unwrap_or("")];
        let fields = values.map(|value| format!("\"{}\"", value.replace('"', "\"\"")));
        csv.push_str(&format!("{number},{}\r\n", fields.join(",")));
    }
    let metadata = json!({
        "title": draft.title, "type": draft.kind, "artist": artist, "genre": draft.genre,
        "release_date": draft.release_date, "credits": draft.credits, "copyright": draft.copyright,
        "artwork": cover_name, "tracks": tracks, "draft_checks": release.issues,
        "language": draft.language, "label": draft.label, "upc": draft.upc, "distributor": profile.name, "splits": draft.splits,
    });
    // The source-format check: with conversion on, convertible audio counts as resolved because the package holds the copies.
    let report = distributors::check(&tx, id, options.convert)?;
    let mut summary = format!(
        "{} (rules as of {})\nAdvisory only: passing these checks does not guarantee acceptance.\nReadiness {} / 100, {}\n\n",
        report.profile.name, report.profile.version, report.score, if report.ready { "no blockers found" } else { "BLOCKERS REMAIN" },
    );
    for check in &report.checks {
        writeln!(&mut summary, "[{}] {}: {}", check.level.to_uppercase(), check.scope, check.message).expect("writing a String");
        if let Some(fix) = &check.fix { writeln!(&mut summary, "        {fix}").expect("writing a String"); }
    }
    if !report.profile.sources.is_empty() {
        writeln!(&mut summary, "\nSources:\n{}", report.profile.sources.join("\n")).expect("writing a String");
    }
    fs::write(staged.path().join("distributor-check.txt"), summary)?;
    let manifest = serde_json::to_vec_pretty(&metadata).map_err(|e| Error::Invalid(e.to_string()))?;
    fs::write(staged.path().join("metadata.json"), manifest)?;
    fs::write(staged.path().join("metadata.csv"), csv)?;
    fs::write(staged.path().join("tracklist.txt"), tracklist)?;
    fs::write(staged.path().join("credits.txt"), format!("{}\n{}\n\n{}", draft.credits, draft.copyright, splits_sheet(&draft, Some(&artist))))?;
    let mut checklist = String::from("Confirm credits, copyright, sample clearance and explicit-content flags.\nVerify audio and artwork against the distributor's current requirements.\nConfirm identifiers and release date before submission.\n");
    for issue in &release.issues {
        writeln!(&mut checklist, "{issue}").expect("writing a String");
    }
    fs::write(staged.path().join("checklist.txt"), checklist)?;
    publish_package(staged.path(), &output)?;
    let zip = if options.zip {
        zip_folder(&output, &zip_path).map_err(|err| Error::Invalid(format!("Folder saved at {}. ZIP failed: {err}",display_path(&output))))?;
        Some(display_path(&zip_path))
    } else {
        None
    };
    tx.execute("UPDATE releases SET packaged_signature=?2,packaged_at=?3,package_data=?4 WHERE id=?1",params![id,signature,crate::now_ms(),snapshot])?;
    tx.execute("UPDATE releases SET distribution_status='packaged' WHERE id=?1 AND distribution_status='draft'", [id])?;
    tx.commit()?;
    Ok(Packaged { folder: display_path(&output), zip, converted: converted_count })
}

#[cfg(windows)]
pub(crate) fn publish_package(staged: &Path, output: &Path) -> Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::MoveFileExW;
    let staged: Vec<u16> = staged.as_os_str().encode_wide().chain(Some(0)).collect();
    let output: Vec<u16> = output.as_os_str().encode_wide().chain(Some(0)).collect();
    // Zero flags keep an existing destination intact, even if it appeared during packaging.
    // A newly written folder can still be open in the Windows search indexer.
    // Retry only access/sharing/lock failures. Never request replacement.
    for delay in [0, 40, 100, 200, 400, 800] {
        std::thread::sleep(std::time::Duration::from_millis(delay));
        if unsafe { MoveFileExW(staged.as_ptr(), output.as_ptr(), 0) } != 0 {
            return Ok(());
        }
        let error = std::io::Error::last_os_error();
        if !matches!(error.raw_os_error(), Some(5 | 32 | 33)) || delay == 800 {
            return Err(Error::Invalid(format!("Could not publish the new package. Check the destination and permissions. {error}")));
        }
    }
    unreachable!()
}

#[cfg(all(test, windows))]
#[test]
fn publish_retries_a_temporary_windows_lock_and_never_clobbers() {
    use std::os::windows::fs::OpenOptionsExt;
    let temp = tempfile::tempdir().unwrap();
    let staged = temp.path().join("staged");
    let dest = temp.path().join("published");
    std::fs::write(&staged, b"master").unwrap();
    let locked = std::fs::OpenOptions::new().read(true).share_mode(1).open(&staged).unwrap();
    let release = std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(70));
        drop(locked);
    });
    publish_package(&staged,&dest).unwrap();
    release.join().unwrap();
    std::fs::write(&staged,b"other").unwrap();
    assert!(publish_package(&staged,&dest).is_err());
    assert_eq!(std::fs::read(&dest).unwrap(),b"master");
    assert_eq!(std::fs::read(&staged).unwrap(),b"other");
}

#[derive(Debug, Serialize)]
pub struct Archived {
    pub zip: String,
    pub files: usize,
    pub bytes: u64,
    /// Tracks with no linked FL Studio project, by position.
    pub without_project: Vec<i64>,
}

/// Stems for a track: audio inside a folder next to the master or project whose name mentions "stem" and the song,
/// or inside a plain "stems" folder when the file name mentions the song.
fn find_stems(near: &[&Path], song_key: &str) -> Vec<std::path::PathBuf> {
    let norm = |s: &str| s.to_lowercase().chars().filter(|c| c.is_alphanumeric()).collect::<String>();
    let key = norm(song_key);
    let mut out = Vec::new();
    if key.len() < 2 { return out; }
    let mut seen = HashSet::new();
    for dir in near {
        let Ok(entries) = std::fs::read_dir(dir) else { continue };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            let folder = norm(&name);
            if !entry.path().is_dir() || !folder.contains("stem") || !seen.insert(entry.path()) { continue; }
            let whole_folder = folder.contains(&key);
            for file in walkdir::WalkDir::new(entry.path()).max_depth(2).into_iter().flatten() {
                let ext = file.path().extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
                if !file.file_type().is_file() || !matches!(ext.as_str(), "wav" | "flac" | "aif" | "aiff" | "mp3" | "ogg") { continue; }
                if whole_folder || norm(&file.file_name().to_string_lossy()).contains(&key) {
                    out.push(file.into_path());
                }
            }
        }
    }
    out.sort();
    out
}

/// Writes one ZIP holding everything needed to redo a release: each track's released master, its FL Studio project,
/// stems found next to them, lyrics, the cover, and the metadata with credits and splits. Sources are only read.
#[cfg(windows)]
pub fn archive(conn: &Connection, id: &str, destination: &Path) -> Result<Archived> {
    use crate::{is_protected_dir, rename::clean_name};
    use std::io::Write;
    use zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};

    let destination = destination.canonicalize()?;
    if !destination.is_dir() || is_protected_dir(&destination) {
        return invalid("choose a writable archive destination");
    }
    let release = get(conn, id)?;
    let draft = &release.draft;
    let root = clean_name(&draft.title);
    let mut entries: Vec<(std::path::PathBuf, String)> = Vec::new();
    let mut text: Vec<(String, String)> = Vec::new();
    if let Some(cover) = &release.artwork_path {
        let ext = Path::new(cover).extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_else(|| "jpg".into());
        entries.push((cover.into(), format!("cover.{ext}")));
    }
    let width = draft.tracks.len().to_string().len().max(2);
    let mut without_project = Vec::new();
    for (index, track) in draft.tracks.iter().enumerate() {
        let number = index + 1;
        let title = track.title_override.as_deref().unwrap_or(&track.default_title);
        let folder = format!("{number:0width$} - {}", clean_name(title));
        let row: Option<(String, Option<String>, Option<String>, Option<String>)> = conn.query_row(
            "SELECT f.path, p.path, t.lyrics, t.title FROM files f LEFT JOIN tracks t ON t.id=f.track_id
             LEFT JOIN files p ON p.id=t.project_file_id AND p.missing=0 WHERE f.id=?1 AND f.missing=0",
            [&track.file_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        ).optional()?;
        let Some((master, project, lyrics, working)) = row else {
            return invalid(format!("track {number} is missing its selected audio"));
        };
        let master = std::path::PathBuf::from(master);
        let name = |p: &Path| p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        entries.push((master.clone(), format!("{folder}/{}", name(&master))));
        let mut near = vec![master.parent().unwrap_or(Path::new("."))];
        let project = project.map(std::path::PathBuf::from).filter(|p| p.is_file());
        match &project {
            Some(p) => {
                entries.push((p.clone(), format!("{folder}/Project/{}", name(p))));
                if let Some(dir) = p.parent() { near.push(dir); }
            }
            None => without_project.push(number as i64),
        }
        let key = crate::versions::parse_name(working.as_deref().unwrap_or(title), &[]).title;
        for stem in find_stems(&near, &key) {
            entries.push((stem.clone(), format!("{folder}/Stems/{}", name(&stem))));
        }
        if let Some(lyrics) = lyrics.filter(|l| !l.trim().is_empty()) {
            text.push((format!("{folder}/lyrics.txt"), lyrics));
        }
    }
    let manifest = serde_json::json!({ "release": draft, "artist": release.artist, "archived_at": crate::rename::ymd(now_ms()) });
    text.push(("metadata.json".into(), serde_json::to_string_pretty(&manifest).map_err(|e| Error::Invalid(e.to_string()))?));
    text.push(("credits.txt".into(), format!("{}\n{}\n\n{}", draft.credits, draft.copyright, splits_sheet(draft, release.artist.as_deref()))));
    text.push(("README.txt".into(), "Everything Soryphase knew about this release when it was archived: the released masters, \
        FL Studio projects, stems found next to them, lyrics, cover and metadata. Project files may still need the samples and plugins they use.\n".into()));

    let mut zip_path = destination.join(format!("{root} archive.zip"));
    let mut n = 2;
    while zip_path.symlink_metadata().is_ok() {
        zip_path = destination.join(format!("{root} archive {n}.zip"));
        n += 1;
    }
    let part = zip_path.with_extension(format!("{}.vestige-part",crate::new_id()));
    let owned = std::fs::File::create_new(&part)?;
    let mut bytes = 0;
    let mut names = HashSet::new();
    let outcome = (|| -> Result<()> {
        let mut writer = ZipWriter::new(owned);
        let deflate = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        for (source, name) in &entries {
            if !names.insert(name.to_lowercase()) { continue; }
            let size = std::fs::metadata(source)?.len();
            bytes += size;
            let compressible = source.extension().is_some_and(|e| matches!(e.to_string_lossy().to_lowercase().as_str(), "wav" | "aif" | "aiff" | "flp" | "png"));
            let options = SimpleFileOptions::default()
                .compression_method(if compressible { CompressionMethod::Deflated } else { CompressionMethod::Stored })
                .large_file(size >= u32::MAX as u64);
            writer.start_file(format!("{root}/{name}"), options).map_err(|e| Error::Invalid(e.to_string()))?;
            std::io::copy(&mut std::fs::File::open(source)?, &mut writer)?;
        }
        for (name, body) in &text {
            writer.start_file(format!("{root}/{name}"), deflate).map_err(|e| Error::Invalid(e.to_string()))?;
            writer.write_all(body.as_bytes())?;
        }
        writer.finish().map_err(|e| Error::Invalid(e.to_string()))?.flush()?;
        publish_package(&part, &zip_path)
    })();
    if outcome.is_err() { let _ = std::fs::remove_file(&part); }
    outcome?;
    Ok(Archived { zip: display_path(&zip_path), files: names.len() + text.len(), bytes, without_project })
}

/// A path as people expect to read and paste it: without Windows' `\\?\` long-path prefix.
fn display_path(path: &Path) -> String {
    let text = crate::path_str(path);
    match text.strip_prefix(r"\\?\UNC\") {
        Some(rest) => format!(r"\\{rest}"),
        None => text.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(text),
    }
}
