//! Version detection: recognising that `track.wav`, `track final.wav` and `track master v3.wav` are one composition.
//!
//! Deliberately conservative. A standalone number is treated as part of the title ("unnamed 04" and "unnamed 05"
//! are different songs); only explicit markers (final, master, demo, v2 ...) and numbers that follow them are
//! treated as version information. Every match carries a confidence and a reason, and nothing is merged
//! without the user's approval.

use crate::{new_id, now_ms, Error, Result};
use crate::error::invalid;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;

const MARKERS: [&str; 30] = [
    "final", "master", "mastered", "remaster", "remastered", "premaster", "demo", "mix", "mixdown", "instrumental", "inst", "acapella",
    "wip", "rough", "draft", "bounce", "export", "render", "copy", "alt", "alternate", "edit", "radio", "clean", "explicit", "new", "old",
    "fixed", "fix", "stems",
];

#[derive(Debug, Clone, PartialEq)]
pub struct Parsed {
    /// Normalised grouping key: lowercase title words without version markers.
    pub key: String,
    /// The title with markers removed, original casing kept.
    pub title: String,
    /// Human label built from the markers, e.g. "MASTER v3". Empty when the name has none.
    pub label: String,
    /// Track status implied by the markers, if any.
    pub status: Option<&'static str>,
    /// True when the only evidence is a digit glued to the name ("track2"); weaker than an explicit marker.
    pub weak: bool,
}

fn is_version_token(t: &str) -> bool {
    let l = t.to_lowercase();
    let rest = l.strip_prefix("ver").or_else(|| l.strip_prefix('v')).unwrap_or("");
    !rest.is_empty() && rest.len() <= 3 && rest.chars().all(|c| c.is_ascii_digit()) && l.starts_with('v')
}

fn is_number(t: &str) -> bool {
    !t.is_empty() && t.len() <= 3 && t.chars().all(|c| c.is_ascii_digit())
}

fn is_marker(t: &str) -> bool {
    MARKERS.contains(&t.to_lowercase().as_str())
}

fn status_for(markers: &[String]) -> Option<&'static str> {
    let has = |names: &[&str]| markers.iter().any(|m| names.contains(&m.to_lowercase().as_str()));
    if has(&["master", "mastered", "remaster", "remastered"]) {
        Some("master")
    } else if has(&["final"]) {
        Some("final")
    } else if has(&["mix", "mixdown", "premaster"]) {
        Some("mix")
    } else if has(&["demo"]) {
        Some("demo")
    } else if has(&["wip", "rough", "draft"]) {
        Some("wip")
    } else {
        None
    }
}

/// Parses a file stem. `artists` lets "Example Artist - night drive [MASTER]" group with "night drive".
pub fn parse_name(stem: &str, artists: &[String]) -> Parsed {
    let mut s = stem.replace('_', " ");
    for a in artists {
        let prefix = format!("{} - ", a.to_lowercase());
        if s.to_lowercase().starts_with(&prefix) {
            if let Some(rest) = s.get(prefix.len()..) {
                s = rest.to_string();
            }
            break;
        }
    }
    let spaced: String = s.chars().map(|c| if "[](){}".contains(c) { ' ' } else { c }).collect();
    let tokens: Vec<&str> = spaced.split_whitespace().collect();

    // Smallest i >= 1 where tokens[i] is an explicit marker and everything after it is version information.
    let tail_ok = |t: &&str| is_marker(t) || is_version_token(t) || is_number(t) || *t == "-" || *t == "–";
    let cut = (1..tokens.len()).find(|&i| (is_marker(tokens[i]) || is_version_token(tokens[i])) && tokens[i..].iter().all(tail_ok));

    let (mut title_tokens, marker_tokens): (Vec<String>, Vec<String>) = match cut {
        Some(i) => (tokens[..i].iter().map(|t| t.to_string()).collect(), tokens[i..].iter().filter(|t| **t != "-" && **t != "–").map(|t| t.to_string()).collect()),
        None => (tokens.iter().map(|t| t.to_string()).collect(), vec![]),
    };
    while matches!(title_tokens.last().map(String::as_str), Some("-") | Some("–")) {
        title_tokens.pop();
    }

    let mut weak = false;
    let mut label_parts: Vec<String> = Vec::new();
    // "track2": one or two digits glued to a word, with no explicit marker.
    if marker_tokens.is_empty() {
        if let Some(last) = title_tokens.last().cloned() {
            let digits: String = last.chars().rev().take_while(|c| c.is_ascii_digit()).collect::<String>().chars().rev().collect();
            let word = &last[..last.len() - digits.len()];
            if !digits.is_empty() && digits.len() <= 2 && word.chars().count() >= 3 && word.chars().all(|c| c.is_alphabetic()) {
                let n = title_tokens.len();
                title_tokens[n - 1] = word.to_string();
                label_parts.push(format!("v{}", digits.trim_start_matches('0')));
                weak = true;
            }
        }
    }
    for m in &marker_tokens {
        if is_version_token(m) {
            let digits: String = m.chars().filter(|c| c.is_ascii_digit()).collect();
            label_parts.push(format!("v{}", digits.trim_start_matches('0')));
        } else if is_number(m) {
            label_parts.push(m.trim_start_matches('0').to_string());
        } else {
            label_parts.push(m.to_uppercase());
        }
    }

    let title = title_tokens.join(" ");
    let key = title
        .to_lowercase()
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    Parsed { key, title, label: label_parts.join(" "), status: status_for(&marker_tokens), weak }
}

#[derive(Debug, Clone, Serialize)]
pub struct VersionMember {
    pub file_id: String,
    pub track_id: String,
    pub filename: String,
    pub label: String,
    pub status: Option<&'static str>,
    pub duration_ms: Option<i64>,
    pub ext: String,
    pub mtime: i64,
    pub ctime: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct VersionSuggestion {
    pub key: String,
    pub title: String,
    /// 0..1. How sure VESTIGE is that these are the same composition.
    pub confidence: f64,
    pub reason: String,
    pub members: Vec<VersionMember>,
}

struct Candidate {
    member: VersionMember,
    artist_id: Option<String>,
    parsed: Parsed,
}

fn artist_names(conn: &Connection) -> Result<Vec<String>> {
    let mut st = conn.prepare("SELECT name FROM artists")?;
    let rows = st.query_map([], |r| r.get(0))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn stem(filename: &str) -> String {
    Path::new(filename).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default()
}

/// Read-only analysis: groups of files, currently on different tracks, that look like versions of one song.
pub fn suggest(conn: &Connection) -> Result<Vec<VersionSuggestion>> {
    let artists = artist_names(conn)?;
    let dismissed: HashSet<String> = {
        let mut st = conn.prepare("SELECT key FROM dismissed_suggestions")?;
        let rows = st.query_map([], |r| r.get::<_, String>(0))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let mut groups: BTreeMap<String, Vec<Candidate>> = BTreeMap::new();
    let mut final_titles = HashMap::<String, String>::new();
    let mut st = conn.prepare(
        "SELECT f.id, f.track_id, f.filename, f.duration_ms, f.ext, f.mtime, t.artist_id, t.final_title, f.ctime
         FROM files f JOIN tracks t ON t.id=f.track_id WHERE f.kind='audio' AND f.missing=0 ORDER BY f.mtime, f.id",
    )?;
    let mut rows = st.query([])?;
    while let Some(r) = rows.next()? {
        let filename: String = r.get(2)?;
        let parsed = parse_name(&stem(&filename), &artists);
        if parsed.key.chars().count() < 2 {
            continue;
        }
        let member = VersionMember {
            file_id: r.get(0)?,
            track_id: r.get(1)?,
            filename,
            label: parsed.label.clone(),
            status: parsed.status,
            duration_ms: r.get(3)?,
            ext: r.get(4)?,
            mtime: r.get(5)?,
            ctime: r.get(8)?,
        };
        if let Some(title) = r.get::<_, Option<String>>(7)? {
            final_titles.insert(member.track_id.clone(), title);
        }
        groups.entry(parsed.key.clone()).or_default().push(Candidate { member, artist_id: r.get(6)?, parsed });
    }

    let mut out = Vec::new();
    for (key, cands) in groups {
        let tracks: HashSet<&str> = cands.iter().map(|c| c.member.track_id.as_str()).collect();
        if tracks.len() < 2 || dismissed.contains(&format!("versions:{key}")) {
            continue;
        }
        // Same name under two different artists is more likely two songs than two versions.
        let assigned: HashSet<&str> = cands.iter().filter_map(|c| c.artist_id.as_deref()).collect();
        let published_names: HashSet<_> = tracks.iter().filter_map(|t| final_titles.get(*t)).collect();
        if assigned.len() > 1 || published_names.len() > 1 {
            continue;
        }
        let durations: Vec<i64> = cands.iter().filter_map(|c| c.member.duration_ms).filter(|d| *d > 0).collect();
        let ratio = match (durations.iter().max(), durations.iter().min()) {
            (Some(max), Some(min)) if durations.len() == cands.len() => Some(*max as f64 / *min as f64),
            _ => None,
        };
        let weak = cands.iter().any(|c| c.parsed.weak);
        let (confidence, reason) = if weak {
            (0.55, "Names differ only by a trailing digit, which may be a version number or part of the title.".to_string())
        } else if ratio.is_none() {
            (0.7, "Same name apart from version markers. Some lengths could not be measured.".to_string())
        } else if ratio.is_some_and(|r| r <= 1.05) {
            (0.95, "Same name apart from version markers, and nearly identical length.".to_string())
        } else if ratio.is_some_and(|r| r <= 1.5) {
            (0.8, "Same name apart from version markers. Lengths differ, as arrangements often do between versions.".to_string())
        } else {
            (0.55, "Same name apart from version markers, but the lengths are very different. These may be different songs.".to_string())
        };
        let title = cands.iter().map(|c| c.parsed.title.clone()).min_by_key(|t| t.len()).unwrap_or_default();
        out.push(VersionSuggestion { key, title, confidence, reason, members: cands.into_iter().map(|c| c.member).collect() });
    }
    out.sort_by(|a, b| b.confidence.partial_cmp(&a.confidence).unwrap_or(std::cmp::Ordering::Equal).then(a.title.cmp(&b.title)));
    Ok(out)
}

pub fn dismiss(conn: &Connection, key: &str) -> Result<()> {
    conn.execute("INSERT OR IGNORE INTO dismissed_suggestions (key, dismissed_at) VALUES (?1, ?2)", params![format!("versions:{key}"), now_ms()])?;
    Ok(())
}

fn status_rank(s: Option<&str>) -> i32 {
    match s {
        Some("master") => 5,
        Some("final") => 4,
        Some("mix") => 3,
        Some("demo") => 2,
        Some("wip") => 1,
        _ => 0,
    }
}

fn lossless(ext: &str) -> i32 {
    matches!(ext, "wav" | "flac" | "aiff" | "aif") as i32
}

fn preferred_rank(status: Option<&str>, ext: &str, mtime: i64) -> (i32, i32, i64) {
    (status_rank(status), lossless(ext), mtime)
}

pub(crate) fn preferred_member(members: &[VersionMember]) -> Option<&VersionMember> {
    members.iter().rev().max_by_key(|member| preferred_rank(member.status, &member.ext, member.mtime))
}

/// Puts the given files on one track (a version stack). Metadata-only: no file on disk is touched.
/// Returns the surviving track id. The caller is responsible for snapshotting if the change must be revertible.
pub fn merge_files(conn: &Connection, file_ids: &[String]) -> Result<String> {
    let tx = conn.unchecked_transaction()?;
    let track = merge_files_in_transaction(&tx, file_ids)?;
    tx.commit()?;
    Ok(track)
}

pub(crate) fn merge_files_in_transaction(tx: &Connection, file_ids: &[String]) -> Result<String> {
    if file_ids.iter().collect::<HashSet<_>>().len() < 2 {
        return Err(Error::Invalid("select at least two files to group as versions".into()));
    }
    let artists = artist_names(tx)?;
    struct F {
        id: String,
        track_id: Option<String>,
        filename: String,
        ext: String,
        mtime: i64,
        label: Option<String>,
    }
    let mut files = Vec::new();
    for id in file_ids {
        let f = tx
            .query_row("SELECT id, track_id, filename, ext, mtime, version_label, kind FROM files WHERE id=?1", [id], |r| {
                Ok((F { id: r.get(0)?, track_id: r.get(1)?, filename: r.get(2)?, ext: r.get(3)?, mtime: r.get(4)?, label: r.get(5)? }, r.get::<_, String>(6)?))
            })
            .optional()?
            .ok_or_else(|| Error::NotFound(format!("file {id}")))?;
        if f.1 != "audio" {
            return Err(Error::Invalid("only audio files can be grouped as versions".into()));
        }
        files.push(f.0);
    }

    // Keep the track the user has invested in most: assigned artist/status/notes first, then the oldest.
    let mut counts: HashMap<String, (bool, i64)> = HashMap::new();
    let mut final_titles = HashSet::new();
    let mut lyrics = HashSet::new();
    let mut projects = HashSet::new();
    let mut dates = HashSet::new();
    let mut codes = HashSet::new();
    let mut first_cover = None;
    for f in &files {
        if let Some(t) = &f.track_id {
            let (final_title, score, cover): (Option<String>, i64, Option<String>) = tx.query_row(
                "SELECT final_title, (artist_id IS NOT NULL) + (status IS NOT NULL) + (notes IS NOT NULL) + (genre IS NOT NULL) + (SELECT count(*) FROM track_tags WHERE track_id=tracks.id), cover_file_id FROM tracks WHERE id=?1",
                [t],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )?;
            counts.insert(t.clone(), (final_title.is_some(), score));
            let (lyric, project): (Option<String>, Option<String>) = tx.query_row(
                "SELECT lyrics, project_file_id FROM tracks WHERE id=?1", [t], |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            let (made, code): (Option<String>, Option<String>) = tx.query_row(
                "SELECT made_on, isrc FROM tracks WHERE id=?1", [t], |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            dates.extend(made);
            codes.extend(code);
            lyrics.extend(lyric);
            projects.extend(project);
            final_titles.extend(final_title);
            first_cover = first_cover.or(cover);
        }
    }
    if dates.len() > 1 || codes.len() > 1 {
        return invalid("these songs have different recording dates or ISRCs. Check the track details before grouping.");
    }
    if final_titles.len() > 1 {
        return invalid("these tracks have different final titles; resolve the titles before grouping");
    }
    if lyrics.len() > 1 || projects.len() > 1 {
        return invalid("these tracks have different lyrics or FL Studio links; resolve them before grouping");
    }
    let mut locked = None;
    for id in counts.keys() {
        if tx.query_row("SELECT master_hash IS NOT NULL FROM tracks WHERE id=?1", [id], |r| r.get::<_,bool>(0))? {
            if locked.is_some() { return invalid("unlock one master before grouping two locked songs"); }
            locked = Some(id.clone());
        }
    }
    let target = locked.clone().or_else(|| files
        .iter()
        .filter_map(|f| f.track_id.clone())
        .max_by_key(|t| counts.get(t).copied().unwrap_or_default()))
        .ok_or_else(|| Error::Invalid("these files have no track".into()))?;
    tx.execute("UPDATE tracks SET lyrics=coalesce(lyrics,?2), project_file_id=coalesce(project_file_id,?3) WHERE id=?1",
        params![target, lyrics.into_iter().next(), projects.into_iter().next()])?;
    tx.execute("UPDATE tracks SET made_on=coalesce(made_on,?2), isrc=coalesce(isrc,?3) WHERE id=?1",
        params![target, dates.into_iter().next(), codes.into_iter().next()])?;
    if let Some(cover) = first_cover {
        tx.execute("UPDATE tracks SET cover_file_id=coalesce(cover_file_id,?2) WHERE id=?1", params![target, cover])?;
    }
    for source in counts.keys().filter(|id| *id != &target) {
        tx.execute(
            "INSERT OR IGNORE INTO collection_tracks (collection_id, track_id)
             SELECT collection_id, ?1 FROM collection_tracks WHERE track_id=?2",
            params![target, source],
        )?;
        tx.execute(
            "INSERT OR IGNORE INTO track_covers (track_id, file_id, added_at)
             SELECT ?1, file_id, added_at FROM track_covers WHERE track_id=?2",
            params![target, source],
        )?;
    }

    let mut best: Option<((i32, i32, i64), String)> = None;
    let mut best_status: Option<&'static str> = None;
    let mut clean_title: Option<String> = None;
    for f in &files {
        let p = parse_name(&stem(&f.filename), &artists);
        let label = f.label.clone().or_else(|| Some(p.label.clone()).filter(|l| !l.is_empty()));
        tx.execute("UPDATE files SET track_id=?2, version_label=?3 WHERE id=?1", params![f.id, target, label])?;
        let rank = preferred_rank(p.status, &f.ext, f.mtime);
        if best.as_ref().is_none_or(|(old_rank, _)| rank > *old_rank) {
            best = Some((rank, f.id.clone()));
            best_status = p.status;
        }
        if clean_title.as_ref().map(|t| p.title.len() < t.len()).unwrap_or(true) && !p.title.is_empty() {
            clean_title = Some(p.title);
        }
    }
    let (title, status): (String, Option<String>) = tx.query_row("SELECT title, status FROM tracks WHERE id=?1", [&target], |r| Ok((r.get(0)?, r.get(1)?)))?;
    // Only tidy a title that still looks like a file name carrying version markers.
    if let Some(clean) = clean_title {
        let p = parse_name(&title, &artists);
        if !p.label.is_empty() && p.title.eq_ignore_ascii_case(&clean) {
            tx.execute("UPDATE tracks SET title=?2 WHERE id=?1", params![target, clean])?;
        }
    }
    if status.is_none() {
        if let Some(s) = best_status {
            tx.execute("UPDATE tracks SET status=?2 WHERE id=?1", params![target, s])?;
        }
    }
    if let Some((_, file_id)) = best.filter(|_| locked.is_none()) {
        tx.execute("UPDATE tracks SET preferred_file_id=?2, updated_at=?3 WHERE id=?1", params![target, file_id, now_ms()])?;
    }
    tx.execute("DELETE FROM tracks WHERE id NOT IN (SELECT track_id FROM files WHERE track_id IS NOT NULL)", [])?;
    Ok(target)
}

/// Takes one file out of its version stack and gives it a track of its own.
pub fn split_file(conn: &Connection, file_id: &str) -> Result<String> {
    let (filename, old_track): (String, Option<String>) = conn
        .query_row("SELECT filename, track_id FROM files WHERE id=?1", [file_id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?
        .ok_or_else(|| Error::NotFound(format!("file {file_id}")))?;
    let Some(old_track) = old_track else { return Err(Error::Invalid("this file has no track".into())) };
    let siblings: i64 = conn.query_row("SELECT count(*) FROM files WHERE track_id=?1", [&old_track], |r| r.get(0))?;
    if siblings < 2 {
        return Err(Error::Invalid("this file is not part of a version stack".into()));
    }
    let id = new_id();
    let now = now_ms();
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "INSERT INTO tracks (id, title, artist_id, genre, created_at, updated_at, preferred_file_id, reviewed_at)
         SELECT ?1, ?2, artist_id, genre, ?3, ?3, ?4, reviewed_at FROM tracks WHERE id=?5",
        params![id, stem(&filename).replace('_', " "), now, file_id, old_track],
    )?;
    tx.execute("UPDATE files SET track_id=?2, version_label=NULL WHERE id=?1", params![file_id, id])?;
    tx.execute(
        "UPDATE tracks SET preferred_file_id=(SELECT id FROM files WHERE track_id=?1 ORDER BY mtime DESC LIMIT 1) WHERE id=?1 AND preferred_file_id=?2",
        params![old_track, file_id],
    )?;
    tx.commit()?;
    Ok(id)
}

pub fn lock_master(conn: &Connection, file_id: &str, locked: bool) -> Result<()> {
    let sql = if locked {
        "UPDATE tracks SET master_hash=(SELECT hash FROM files WHERE id=?1)
         WHERE preferred_file_id=?1 AND EXISTS(SELECT 1 FROM files WHERE id=?1 AND track_id=tracks.id AND missing=0 AND hash IS NOT NULL)"
    } else { "UPDATE tracks SET master_hash=NULL WHERE preferred_file_id=?1" };
    if conn.execute(sql,[file_id])? != 1 { return invalid("choose an available preferred file first"); }
    Ok(())
}

pub fn set_preferred(conn: &Connection, file_id: &str) -> Result<()> {
    let n = conn.execute("UPDATE tracks SET preferred_file_id=?1, updated_at=?2 WHERE id=(SELECT track_id FROM files WHERE id=?1)", params![file_id, now_ms()])?;
    if n == 0 {
        return Err(Error::NotFound("track for this file".into()));
    }
    Ok(())
}

pub fn set_label(conn: &Connection, file_id: &str, label: &str) -> Result<()> {
    let label = Some(label.trim().to_string()).filter(|l| !l.is_empty());
    conn.execute("UPDATE files SET version_label=?2 WHERE id=?1", params![file_id, label])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(s: &str) -> Parsed {
        parse_name(s, &["Example Artist".to_string(), "Sample Artist".to_string()])
    }

    #[test]
    fn strips_trailing_version_markers() {
        for (name, label, status) in [
            ("night drive", "", None),
            ("night drive final", "FINAL", Some("final")),
            ("night drive final final", "FINAL FINAL", Some("final")),
            ("night drive master v3", "MASTER v3", Some("master")),
            ("night_drive_DEMO", "DEMO", Some("demo")),
            ("night drive (final) [MASTER]", "FINAL MASTER", Some("master")),
            ("Example Artist - night drive [MASTER]", "MASTER", Some("master")),
            ("Night Drive - mix 2", "MIX 2", Some("mix")),
            ("night drive v02", "v2", None),
        ] {
            let r = p(name);
            assert_eq!(r.key, "night drive", "{name}");
            assert_eq!(r.label, label, "{name}");
            assert_eq!(r.status, status, "{name}");
            assert!(!r.weak);
        }
    }

    #[test]
    fn keeps_numbers_and_marker_words_that_belong_to_the_title() {
        assert_eq!(p("unnamed 04").key, "unnamed 04");
        assert_eq!(p("unnamed 05").key, "unnamed 05");
        assert_eq!(p("unnamed 04 master").key, "unnamed 04");
        assert_eq!(p("final hour").key, "final hour", "a marker word at the start is a title word");
        assert_eq!(p("my final hour demo").key, "my final hour");
        assert_eq!(p("demo").key, "demo");
        assert_eq!(p("夜の部屋 final").key, "夜の部屋");
        assert_eq!(p("Größe (mix 2)").key, "größe");
    }

    #[test]
    fn glued_digit_is_weak_evidence() {
        let r = p("track2");
        assert_eq!((r.key.as_str(), r.label.as_str(), r.weak), ("track", "v2", true));
        assert_eq!(p("area51x").key, "area51x");
        assert_eq!(p("mk2").key, "mk2", "too short to split safely");
    }
}
