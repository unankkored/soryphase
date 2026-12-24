//! Extract explicit tempo and musical-key markers from export filenames.

use crate::{Error, Result};
use regex::Regex;
use rusqlite::{params, Connection, OptionalExtension};
use std::{collections::HashMap, path::Path, sync::LazyLock};

static TEMPO: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(?:^|[^\pL\d])(?:(\d{2,3}(?:\.\d+)?)\s*bpm|bpm[\s_-]*(\d{2,3}(?:\.\d+)?))(?:$|[^\pL\d])").unwrap()
});
static KEY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(?:^|[^\pL\d])([a-g](?:[#♯♭b])?)[\s_-]*(major|minor|maj|min)(?:$|[^\pL\d])").unwrap()
});
static LEADING_NUMBER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(\d{2,3}(?:\.\d+)?)(?:$|[\s_\-\[\]()])").unwrap());
static TRAILING_NUMBER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?:^|[\s_\-\[\]()])(\d{2,3}(?:\.\d+)?)$").unwrap());

pub fn parse(path: &Path) -> (Option<f64>, Option<String>) {
    let stem = path.file_stem().and_then(|stem| stem.to_str()).unwrap_or("");
    let bpm = TEMPO.captures(stem)
        .and_then(|captures| captures.get(1).or_else(|| captures.get(2)))
        .and_then(|matched| matched.as_str().parse::<f64>().ok())
        .filter(|bpm| (20.0..=400.0).contains(bpm));
    let key_marker = KEY.captures(stem);
    let key = key_marker.as_ref().map(|captures| {
        let root = &captures[1];
        let pitch = root[..1].to_ascii_uppercase() + &root[1..].replace('♯', "#").replace('♭', "b").to_ascii_lowercase();
        let mode = if captures[2].to_ascii_lowercase().starts_with("maj") { "major" } else { "minor" };
        format!("{pitch} {mode}")
    });
    // A bare number is useful when right next to an explicit key, but elsewhere it can be a version or catalogue number.
    let bpm = bpm.or_else(|| {
        let marker = key_marker?.get(0)?;
        let separator = |c: char| c.is_whitespace() || "_-[]()".contains(c);
        let before = TRAILING_NUMBER.captures(stem[..marker.start()].trim_end_matches(separator));
        let after = LEADING_NUMBER.captures(stem[marker.end()..].trim_start_matches(separator));
        let candidate = |captures: regex::Captures<'_>| captures[1].parse::<f64>().ok().filter(|value| (40.0..=240.0).contains(value));
        match (before.and_then(candidate), after.and_then(candidate)) {
            (Some(a), Some(b)) if a != b => None,
            (a, b) => a.or(b),
        }
    });
    (bpm, key)
}

pub fn fill(conn: &Connection, file_id: &str) -> Result<bool> {
    let (track_id, filename): (String, String) = conn.query_row(
        "SELECT track_id, filename FROM files WHERE id=?1 AND kind='audio' AND track_id IS NOT NULL",
        [file_id], |row| Ok((row.get(0)?, row.get(1)?)),
    ).optional()?.ok_or_else(|| Error::NotFound("audio file".into()))?;
    let (bpm, key) = parse(Path::new(&filename));
    Ok(conn.execute(
        "UPDATE tracks SET bpm=coalesce(bpm,?2), key=coalesce(key,?3), updated_at=?4,
         bpm_source=CASE WHEN bpm IS NULL AND ?2 IS NOT NULL THEN 'filename' ELSE bpm_source END,
         key_source=CASE WHEN key IS NULL AND ?3 IS NOT NULL THEN 'filename' ELSE key_source END
         WHERE id=?1 AND ((bpm IS NULL AND ?2 IS NOT NULL) OR (key IS NULL AND ?3 IS NOT NULL))",
        params![track_id, bpm, key, crate::now_ms()],
    )? > 0)
}

#[derive(serde::Serialize, Default)]
pub struct BulkFill {
    pub tracks: usize,
    pub bpm: usize,
    pub key: usize,
}

struct Evidence<T> {
    value: Option<T>,
    conflict: bool,
}

impl<T> Default for Evidence<T> {
    fn default() -> Self { Self { value: None, conflict: false } }
}

impl<T: PartialEq> Evidence<T> {
    fn add(&mut self, value: Option<T>) {
        if let Some(value) = value {
            match &self.value {
                Some(existing) if existing != &value => self.conflict = true,
                None => self.value = Some(value),
                _ => {}
            }
        }
    }

    fn choose(self, filename: Self) -> (Option<T>, Option<&'static str>) {
        if self.conflict { return (None, None); }
        if let Some(tag) = self.value { return (Some(tag), Some("tag")); }
        if !filename.conflict {
            if let Some(value) = filename.value { return (Some(value), Some("filename")); }
        }
        (None, None)
    }
}

#[derive(Default)]
struct TrackEvidence {
    tag_bpm: Evidence<f64>,
    named_bpm: Evidence<f64>,
    tag_key: Evidence<String>,
    named_key: Evidence<String>,
}

pub fn fill_bulk(conn: &Connection, file_ids: &[String]) -> Result<BulkFill> {
    let tx = rusqlite::Transaction::new_unchecked(conn, rusqlite::TransactionBehavior::Immediate)?;
    let mut candidates = HashMap::<String, TrackEvidence>::new();
    {
        let mut query = tx.prepare(
            "SELECT track_id, filename, tag_bpm, tag_key FROM files WHERE id=?1 AND kind='audio' AND missing=0 AND track_id IS NOT NULL",
        )?;
        for id in file_ids {
            let file = query.query_row([id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?, r.get::<_, Option<String>>(3)?))).optional()?;
            let Some((track, filename, tag_bpm, tag_key)) = file else { continue };
            let evidence = candidates.entry(track).or_default();
            let (named_bpm, named_key) = parse(Path::new(&filename));
            evidence.named_bpm.add(named_bpm);
            evidence.named_key.add(named_key);
            evidence.tag_bpm.add(tag_bpm.as_deref().and_then(|value| value.trim().parse::<f64>().ok())
                .filter(|bpm| (20.0..=400.0).contains(bpm)));
            evidence.tag_key.add(tag_key.map(|value| value.trim().to_string()).filter(|value| !value.is_empty()));
        }
    }
    let mut report = BulkFill::default();
    for (track, evidence) in candidates {
        let (bpm, bpm_source) = evidence.tag_bpm.choose(evidence.named_bpm);
        let (key, key_source) = evidence.tag_key.choose(evidence.named_key);
        let (bpm_empty, key_empty): (bool, bool) = tx.query_row("SELECT bpm IS NULL, key IS NULL FROM tracks WHERE id=?1", [&track], |r| Ok((r.get(0)?, r.get(1)?)))?;
        let fill_bpm = bpm_empty && bpm.is_some();
        let fill_key = key_empty && key.is_some();
        if !fill_bpm && !fill_key { continue; }
        tx.execute(
            "UPDATE tracks SET bpm_source=CASE WHEN bpm IS NULL AND ?2 IS NOT NULL THEN ?4 ELSE bpm_source END,
             key_source=CASE WHEN key IS NULL AND ?3 IS NOT NULL THEN ?5 ELSE key_source END,
             bpm=coalesce(bpm,?2), key=coalesce(key,?3), updated_at=?6 WHERE id=?1",
            params![track, bpm, key, bpm_source, key_source, crate::now_ms()],
        )?;
        report.tracks += 1;
        report.bpm += usize::from(fill_bpm);
        report.key += usize::from(fill_key);
    }
    tx.commit()?;
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_explicit_markers_and_ignores_title_or_version_numbers() {
        assert_eq!(parse(Path::new("room demo 142bpm F#min.wav")), (Some(142.0), Some("F# minor".into())));
        assert_eq!(parse(Path::new("room [BPM-96.5] [B♭ Major].flac")), (Some(96.5), Some("Bb major".into())));
        assert_eq!(parse(Path::new("room 142 v3 C.wav")), (None, None));
        assert_eq!(parse(Path::new("room 999bpm am.wav")), (None, None));
        assert_eq!(parse(Path::new("test705 Dmin 153 noir - Copy.mp3")), (Some(153.0), Some("D minor".into())));
        assert_eq!(parse(Path::new("room (128) [Cminor].wav")), (Some(128.0), Some("C minor".into())));
        assert_eq!(parse(Path::new("room 128 Cminor 142.wav")), (None, Some("C minor".into())));
    }
}
