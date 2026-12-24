//! Release pre-flight beyond file formats: title style that stores reject, release-date lead time, and loudness.
//!
//! Each finding can carry a fix the release editor applies in one click. Nothing here changes a file.

use crate::{error::invalid, rename::ymd, now_ms, video, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::path::Path;

/// A one-click fix for a check. The editor applies it to the draft; the user can still undo by editing.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Action {
    /// Replace the release title. Tracks titled `from` follow.
    SetTitle { from: String, value: String },
    SetTrackTitle { position: i64, value: String },
    SetDate { value: String },
    MeasureLoudness,
}

// ---------------------------------------------------------------- dates

/// Days since 1970-01-01 for a "YYYY-MM-DD" date.
pub fn day_number(date: &str) -> Option<i64> {
    let mut parts = date.get(..10)?.split('-');
    let (y, m, d): (i64, i64, i64) = (parts.next()?.parse().ok()?, parts.next()?.parse().ok()?, parts.next()?.parse().ok()?);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) { return None; }
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    Some(era * 146_097 + doe - 719_468)
}

pub fn date_of(day: i64) -> String {
    ymd(day * 86_400_000)
}

pub fn today() -> i64 {
    now_ms().div_euclid(86_400_000)
}

/// Lead time most distributors ask for so a release reaches every store on the day.
pub const LEAD_DAYS: i64 = 21;
/// Spotify editorial pitches must be in at least this many days before release.
pub const PITCH_DAYS: i64 = 7;

/// The first Friday at least `LEAD_DAYS` from `from`. New music comes out on Fridays worldwide.
pub fn suggested_date(from: i64) -> String {
    let earliest = from + LEAD_DAYS;
    // 1970-01-01 was a Thursday, so (day + 4) % 7 is 0 on Sundays and 5 on Fridays.
    let friday = earliest + (5 - (earliest + 4).rem_euclid(7)).rem_euclid(7);
    date_of(friday)
}

/// (level, code, message, action) for the release date. `status` is the distribution status.
pub fn date_findings(date: Option<&str>, status: &str, today: i64) -> Vec<(&'static str, &'static str, String, Option<Action>)> {
    let mut out = Vec::new();
    if !matches!(status, "draft" | "packaged") { return out; }
    let suggest = || Some(Action::SetDate { value: suggested_date(today) });
    let Some(day) = date.and_then(day_number) else { return out };
    let away = day - today;
    if away < 0 {
        out.push(("warning", "date_past", "The release date has already passed.".to_string(), suggest()));
    } else if away < PITCH_DAYS {
        out.push(("warning", "date_soon", format!(
            "The release is {} away. Stores may not have it on the day, and Spotify editorial pitches close {PITCH_DAYS} days before release.",
            plural_days(away)), suggest()));
    } else if away < LEAD_DAYS {
        out.push(("info", "date_tight", format!(
            "The release is {} away. Most distributors ask for 2 to 3 weeks; pitch to Spotify by {}.",
            plural_days(away), date_of(day - PITCH_DAYS)), suggest()));
    }
    out
}

fn plural_days(n: i64) -> String {
    match n { 0 => "today".into(), 1 => "1 day".into(), n => format!("{n} days") }
}

// ---------------------------------------------------------------- titles

/// Words stores reject in titles, and why.
const EXTRAS: [&str; 13] = [
    "official audio", "official music video", "official video", "official visualizer", "official lyric video", "lyric video",
    "visualizer", "free download", "out now", "prod. by", "prod by", "prod.", "produced by",
];

fn is_emoji(c: char) -> bool {
    matches!(c as u32, 0x1F000..=0x1FAFF | 0x2600..=0x27BF | 0xFE0F)
}

/// Moves "ft." / "feat" / "featuring" into the "(feat. Name)" form stores expect. `None` when nothing changes.
pub fn normalise_feat(title: &str) -> Option<String> {
    let lower = title.to_lowercase();
    const MARKERS: [&str; 5] = ["featuring ", "feat. ", "feat ", "ft. ", "ft "];
    let (at, marker) = MARKERS.iter().filter_map(|m| {
        // Only at a word boundary: start of a bracket or after a space.
        lower.match_indices(m).find(|(i, _)| *i > 0 && matches!(lower.as_bytes()[i - 1], b' ' | b'(' | b'['))
    }).min_by_key(|(i, _)| *i)?;
    let opened = at > 0 && matches!(lower.as_bytes()[at - 1], b'(' | b'[');
    let before_end = if opened { at - 1 } else { at };
    let rest = &title[at + marker.len()..];
    let (guest, after) = if opened {
        let close = rest.find([')', ']']).unwrap_or(rest.len());
        (&rest[..close], rest.get(close + 1..).unwrap_or(""))
    } else {
        // Without a bracket the guest runs to the next bracket or the end.
        let close = rest.find(['(', '[']).unwrap_or(rest.len());
        (&rest[..close], &rest[close..])
    };
    let guest = guest.trim().trim_start_matches('.').trim();
    if guest.is_empty() { return None; }
    let fixed = format!("{} (feat. {guest}) {}", title[..before_end].trim_end(), after.trim());
    let fixed = fixed.trim().to_string();
    (fixed != title).then_some(fixed)
}

/// Removes a rejected extra ("Official Audio", "prod. by X") with its bracket, or to the end when unbracketed.
fn strip_extra(title: &str, extra: &str) -> String {
    let lower = title.to_lowercase();
    let Some(at) = lower.find(extra) else { return title.to_string() };
    let open = lower[..at].rfind(['(', '[']);
    let close_before = lower[..at].rfind([')', ']']);
    let cut = if let Some(open) = open.filter(|o| close_before.is_none_or(|c| c < *o)) {
        let end = lower[at..].find([')', ']']).map(|e| at + e + 1).unwrap_or(title.len());
        format!("{} {}", &title[..open], &title[end..])
    } else {
        // "Song - Official Audio" loses the dash too.
        title[..at].trim_end().trim_end_matches(['-', '|', '–']).to_string()
    };
    cut.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// (level, code, message, fixed title) for one title.
pub fn title_findings(title: &str, artists: &[String]) -> Vec<(&'static str, &'static str, String, Option<String>)> {
    let mut out = Vec::new();
    let title = title.trim();
    if title.is_empty() { return out; }
    let lower = title.to_lowercase();

    for artist in artists.iter().filter(|a| !a.trim().is_empty()) {
        let prefix = format!("{} - ", artist.to_lowercase());
        if lower.starts_with(&prefix) {
            out.push(("warning", "title_artist", format!("\"{title}\" starts with the artist name. Stores show the artist separately."),
                Some(title[prefix.len()..].trim().to_string())));
            return out;
        }
    }
    let parsed = crate::versions::parse_name(title, artists);
    if !parsed.label.is_empty() && !parsed.weak && !parsed.title.trim().is_empty() {
        out.push(("warning", "title_marker", format!("\"{title}\" still has the version marker \"{}\".", parsed.label), Some(parsed.title.trim().to_string())));
    }
    if let Some(extra) = EXTRAS.iter().find(|e| lower.contains(*e)) {
        let why = if extra.contains("prod") { "Producer credits go in the credits, not the title" } else { "Stores reject titles that describe the upload" };
        out.push(("warning", "title_extra", format!("\"{title}\" contains \"{extra}\". {why}."), Some(strip_extra(title, extra)).filter(|t| !t.is_empty())));
    }
    if let Some(fixed) = normalise_feat(title) {
        out.push(("warning", "title_feat", format!("Write featured artists as \"(feat. Name)\". Stores usually correct or reject other forms."), Some(fixed)));
    }
    if title.chars().any(is_emoji) {
        let fixed: String = title.chars().filter(|c| !is_emoji(*c)).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ");
        out.push(("warning", "title_emoji", "Most stores reject emoji in titles.".to_string(), Some(fixed).filter(|t| !t.is_empty())));
    }
    let letters: Vec<char> = title.chars().filter(|c| c.is_alphabetic()).collect();
    if letters.len() >= 4 && letters.iter().all(|c| c.is_uppercase()) {
        out.push(("info", "title_caps", "The title is all capitals. Some stores change it to title case unless the artist is always styled that way.".to_string(), None));
    }
    out
}

// ---------------------------------------------------------------- loudness

#[derive(Debug, Clone, Copy, Serialize, PartialEq)]
pub struct Loudness {
    /// Integrated loudness in LUFS.
    pub lufs: f64,
    /// True peak in dBTP.
    pub true_peak_db: f64,
}

/// Streaming services play music back at about this level.
pub const STREAMING_LUFS: f64 = -14.0;

/// Reads the summary FFmpeg's ebur128 filter prints at the end.
pub fn parse_ebur128(stderr: &str) -> Option<Loudness> {
    let summary = &stderr[stderr.rfind("Summary:")?..];
    let value = |label: &str| -> Option<f64> {
        let line = summary.lines().rev().map(str::trim).find(|l| l.starts_with(label))?;
        let number = line[label.len()..].split_whitespace().next()?;
        if number == "-inf" { Some(-200.0) } else { number.parse().ok() }
    };
    Some(Loudness { lufs: value("I:")?, true_peak_db: value("Peak:")? })
}

pub fn measure(path: &Path) -> Result<Loudness> {
    let output = video::checked(
        video::tool("ffmpeg").args(["-hide_banner", "-nostats", "-i"]).arg(path).args(["-af", "ebur128=peak=true", "-f", "null", "-"]),
        "FFmpeg",
    )?;
    match parse_ebur128(&String::from_utf8_lossy(&output.stderr)) {
        Some(l) => Ok(l),
        None => invalid("FFmpeg did not report a loudness for this file"),
    }
}

/// Measures and stores loudness for the given audio files. Missing files are skipped.
pub fn measure_files(conn: &Connection, file_ids: &[String]) -> Result<Vec<(String, Loudness)>> {
    let mut out = Vec::new();
    for id in file_ids {
        let source: Option<(String, Option<String>)> = conn.query_row(
            "SELECT path, hash FROM files WHERE id=?1 AND kind='audio' AND missing=0",
            [id], |r| Ok((r.get(0)?, r.get(1)?)),
        ).optional()?;
        let Some((path, hash)) = source.filter(|(p, _)| Path::new(p).is_file()) else { continue };
        let l = measure(Path::new(&path))?;
        // A watcher can index a replacement while FFmpeg is still measuring the old mix.
        if conn.execute(
            "UPDATE files SET lufs=?2, true_peak_db=?3 WHERE id=?1 AND hash IS ?4 AND missing=0",
            params![id, l.lufs, l.true_peak_db, hash],
        )? == 0 {
            return invalid("The audio changed during measurement. Rescan and measure again.");
        }
        out.push((id.clone(), l));
    }
    Ok(out)
}

/// (level, code, message) for a measured track.
pub fn loudness_findings(l: Loudness) -> Vec<(&'static str, &'static str, String)> {
    let mut out = Vec::new();
    if l.true_peak_db > -1.0 {
        out.push(("warning", "true_peak", format!(
            "True peak is {:.1} dBTP. Above -1 dBTP can distort when stores convert it to AAC or MP3. Leave about 1 dB of headroom on the limiter.",
            l.true_peak_db)));
    }
    if l.lufs > -7.0 {
        out.push(("info", "loud", format!(
            "Loudness is {:.1} LUFS. Streaming services turn it down to about {STREAMING_LUFS} LUFS, so it won't play louder than other songs, only more compressed.",
            l.lufs)));
    } else if l.lufs < -20.0 && l.lufs > -70.0 {
        out.push(("info", "quiet", format!(
            "Loudness is {:.1} LUFS, quieter than most releases (around {STREAMING_LUFS} LUFS). Some services turn quiet songs up only partly.",
            l.lufs)));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_round_trip_and_suggest_a_friday_three_weeks_out() {
        let day = day_number("2026-11-22").unwrap();
        assert_eq!(date_of(day), "2026-11-22");
        // 22 Nov 2026 is a Sunday; 21 days later is Sunday 13 Dec, so the next Friday is 18 Dec.
        assert_eq!(suggested_date(day), "2026-12-18");
        assert_eq!(suggested_date(day_number("2026-11-20").unwrap()), "2026-12-11", "a Friday plus 21 days is a Friday");
        assert!(date_findings(Some("2026-11-25"), "draft", day).iter().any(|f| f.1 == "date_soon"));
        assert!(date_findings(Some("2026-12-04"), "draft", day).iter().any(|f| f.1 == "date_tight"));
        assert!(date_findings(Some("2026-12-18"), "draft", day).is_empty());
        assert!(date_findings(Some("2026-11-01"), "live", day).is_empty(), "a live release is not nagged");
    }

    #[test]
    fn title_fixes() {
        let fix = |t: &str, code: &str| title_findings(t, &["Example Artist".into()]).into_iter().find(|f| f.1 == code).and_then(|f| f.3);
        assert_eq!(fix("night drive master v3", "title_marker").as_deref(), Some("night drive"));
        assert_eq!(fix("Night Drive (Official Audio)", "title_extra").as_deref(), Some("Night Drive"));
        assert_eq!(fix("Night Drive - Official Audio", "title_extra").as_deref(), Some("Night Drive"));
        assert_eq!(fix("Night Drive (prod. by Someone)", "title_extra").as_deref(), Some("Night Drive"));
        assert_eq!(fix("Night Drive ft. Someone", "title_feat").as_deref(), Some("Night Drive (feat. Someone)"));
        assert_eq!(fix("Night Drive (ft Someone) [Remix]", "title_feat").as_deref(), Some("Night Drive (feat. Someone) [Remix]"));
        assert_eq!(fix("Example Artist - Night Drive", "title_artist").as_deref(), Some("Night Drive"));
        assert_eq!(fix("Night Drive 🌙", "title_emoji").as_deref(), Some("Night Drive"));
        assert!(title_findings("Night Drive (feat. Someone)", &[]).is_empty());
        assert!(title_findings("Left", &[]).is_empty(), "'ft' inside a word is not a feature");
        assert!(title_findings("Night Drive", &[]).is_empty());
    }

    #[test]
    fn measures_a_real_file_when_ffmpeg_is_installed() {
        let dir = tempfile::tempdir().unwrap();
        let wav = dir.path().join("tone.wav");
        let made = video::tool("ffmpeg").args(["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-ac", "2"]).arg(&wav).status();
        if !made.is_ok_and(|s| s.success()) {
            eprintln!("ffmpeg not on PATH: loudness measurement skipped");
            return;
        }
        let l = measure(&wav).unwrap();
        // FFmpeg's sine source is a quiet tone, around -22 LUFS with peaks near -21 dBTP.
        assert!((-26.0..-18.0).contains(&l.lufs), "{l:?}");
        assert!((-25.0..-15.0).contains(&l.true_peak_db), "{l:?}");
        assert!(loudness_findings(l).iter().any(|f| f.1 == "quiet"));
    }

    #[test]
    fn reads_the_ebur128_summary() {
        let log = "[Parsed_ebur128_0 @ 0] t: 1 M: -20 S: -20 I: -30 LUFS\n[Parsed_ebur128_0 @ 0] Summary:\n\n  Integrated loudness:\n    I:         -9.4 LUFS\n    Threshold: -19.6 LUFS\n\n  Sample peak:\n    Peak:       -0.6 dBFS\n  True peak:\n    Peak:        0.3 dBFS\n";
        assert_eq!(parse_ebur128(log), Some(Loudness { lufs: -9.4, true_peak_db: 0.3 }));
        assert!(loudness_findings(Loudness { lufs: -9.4, true_peak_db: 0.3 }).iter().any(|f| f.1 == "true_peak"));
        assert!(loudness_findings(Loudness { lufs: -14.0, true_peak_db: -1.2 }).is_empty());
    }
}
