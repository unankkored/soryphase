//! Distributor profiles and release checks.
//!
//! A profile is data: what audio and artwork a distributor says it accepts, where that was read, and when.
//! Built-in profiles are dated readings of the distributor's own support pages. They are not an API and not a
//! guarantee: a release that passes can still be rejected. Users can edit any profile or add their own, because
//! requirements change. Nothing here uploads anything; packages are for the user to upload themselves.

use crate::{error::invalid, now_ms, probe::probe_audio, release_checks::{self, Action}, video, Error, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, fs, path::Path};

/// What a non-compliant lossless master is converted to when the user opts in.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Convert {
    /// "flac" or "wav".
    pub format: String,
    pub sample_rate: i64,
    pub bit_depth: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct AudioRules {
    /// Accepted file extensions, lowercase. Empty accepts anything.
    pub formats: Vec<String>,
    pub sample_rate_min: Option<i64>,
    pub sample_rate_max: Option<i64>,
    /// Accepted bit depths for lossless files. Empty accepts anything.
    pub bit_depths: Vec<i64>,
    pub stereo_required: bool,
    pub mp3_min_kbps: Option<i64>,
    pub convert: Option<Convert>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct CoverRules {
    /// "jpeg", "png". Empty accepts any readable image.
    pub formats: Vec<String>,
    pub min_side: Option<u32>,
    pub max_side: Option<u32>,
    pub square: bool,
    pub rgb: bool,
    pub max_mb: Option<f64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Profile {
    pub id: String,
    pub name: String,
    /// The date the rules were read from the sources, or last edited by the user.
    pub version: String,
    pub sources: Vec<String>,
    pub upload_url: Option<String>,
    /// Shipped with VESTIGE and unchanged by the user.
    pub builtin: bool,
    pub audio: AudioRules,
    pub cover: CoverRules,
    /// Metadata the distributor's form asks for: any of release_date, language, copyright, label, explicit.
    pub required: Vec<String>,
    /// Things VESTIGE cannot check, shown as reminders.
    pub notes: Vec<String>,
}

pub const NONE: &str = "none";
const REQUIRABLE: [&str; 5] = ["release_date", "language", "copyright", "label", "explicit"];

pub fn builtins() -> Vec<Profile> {
    vec![
        Profile {
            id: NONE.into(),
            name: "No distributor (basic checks)".into(),
            version: "built in".into(),
            builtin: true,
            notes: vec!["No distributor rules are applied. Only problems that matter anywhere are reported.".into()],
            ..Default::default()
        },
        Profile {
            id: "routenote".into(),
            name: "RouteNote".into(),
            version: "2026-11-11".into(),
            sources: vec![
                "https://support.routenote.com/kb-article/what-are-the-audio-file-requirements/".into(),
                "https://support.routenote.com/kb-article/what-are-the-album-artwork-requirements/".into(),
            ],
            upload_url: None,
            builtin: true,
            audio: AudioRules {
                formats: vec!["flac".into(), "mp3".into()],
                sample_rate_min: Some(44_100),
                sample_rate_max: Some(44_100),
                bit_depths: vec![16],
                stereo_required: true,
                mp3_min_kbps: Some(320),
                convert: Some(Convert { format: "flac".into(), sample_rate: 44_100, bit_depth: 16 }),
            },
            cover: CoverRules { formats: vec!["jpeg".into()], min_side: Some(3000), max_side: Some(3000), square: true, rgb: true, max_mb: Some(25.0) },
            required: vec!["release_date".into(), "language".into(), "copyright".into(), "explicit".into()],
            notes: vec![
                "RouteNote rejects covers with web addresses, social handles, prices, barcodes, or blurry or copyrighted images.".into(),
                "RouteNote publishes no upload API. Upload the package yourself in its dashboard.".into(),
            ],
        },
        shipped(
            "amuse", "Amuse", true,
            &["https://support.amuse.io/en/articles/107715-audio-requirements-and-improvements", "https://support.amuse.io/en/articles/107739-what-is-important-when-it-comes-to-artwork"],
            AudioRules { formats: ext(&["wav", "flac"]), sample_rate_min: Some(44_100), sample_rate_max: Some(192_000), bit_depths: vec![16, 24], stereo_required: true, mp3_min_kbps: None, convert: wav_16_44() },
            CoverRules { formats: ext(&["jpeg", "png"]), min_side: Some(1400), max_side: Some(6000), square: true, rgb: false, max_mb: None },
            &["Amuse recommends a 3000 x 3000 cover.", "Tracks can be at most 90 minutes long.", "Amuse assigns an ISRC to tracks that have none."],
        ),
        shipped(
            "ditto", "Ditto Music", true,
            &["https://support.dittomusic.com/en/articles/4283815-what-format-does-my-audio-need-to-be-in", "https://support.dittomusic.com/en/articles/4283816-what-format-does-my-artwork-need-to-be-in"],
            AudioRules { formats: ext(&["wav", "mp3"]), sample_rate_min: Some(44_100), sample_rate_max: None, bit_depths: vec![16, 24, 32], stereo_required: true, mp3_min_kbps: None, convert: wav_16_44() },
            CoverRules { formats: ext(&["jpeg"]), min_side: Some(1400), max_side: None, square: true, rgb: true, max_mb: Some(10.0) },
            &["Ditto recommends a 3000 x 3000 cover; one of its pages states that size as required.", "Ditto assigns ISRC and UPC codes if you do not supply your own."],
        ),
        shipped(
            "distrokid", "DistroKid", false,
            &["https://support.distrokid.com/hc/en-us/articles/360013647753-What-Audio-File-Formats-Can-I-Upload", "https://support.distrokid.com/hc/en-us/articles/360013534334-What-Are-the-Requirements-for-Album-Artwork"],
            AudioRules { formats: ext(&["wav", "flac", "mp3", "m4a", "aiff", "aif"]), ..Default::default() },
            CoverRules { formats: ext(&["jpeg"]), min_side: None, max_side: None, square: false, rgb: true, max_mb: None },
            &["DistroKid recommends WAV or FLAC, and a square 3000 x 3000 cover; smaller or non-square art is adjusted automatically.", "Audio files can be at most 1 GB.", "DistroKid generates ISRC and UPC codes automatically."],
        ),
        shipped(
            "tunecore", "TuneCore", false,
            &["https://support.tunecore.com/hc/en-us/articles/115006499327-Uploading-Audio-Files", "https://support.tunecore.com/hc/en-us/articles/115006685728-What-are-TuneCore-s-cover-art-formatting-requirements"],
            AudioRules { formats: ext(&["wav"]), sample_rate_min: Some(44_100), sample_rate_max: None, bit_depths: vec![16, 24], stereo_required: true, mp3_min_kbps: None, convert: wav_16_44() },
            CoverRules { formats: ext(&["jpeg", "png"]), min_side: Some(1600), max_side: Some(3000), square: true, rgb: true, max_mb: Some(10.0) },
            &["TuneCore's own articles disagree on the recommended WAV settings (16-bit 44.1 kHz in one, 24-bit 192 kHz in another); both are described as accepted.", "TuneCore generates ISRC and UPC codes if you do not enter your own."],
        ),
        shipped(
            "cdbaby", "CD Baby", false,
            &["https://support.cdbaby.com/hc/en-us/articles/204498645-How-do-I-upload-my-audio", "https://support.cdbaby.com/hc/en-us/articles/360037660592-Artwork-Requirements"],
            AudioRules { formats: ext(&["wav", "flac", "mp3"]), sample_rate_min: Some(44_100), sample_rate_max: Some(44_100), bit_depths: vec![16], stereo_required: true, mp3_min_kbps: None, convert: wav_16_44() },
            CoverRules { formats: ext(&["jpeg", "png"]), min_side: Some(1400), max_side: Some(3000), square: true, rgb: true, max_mb: Some(25.0) },
            &["CD Baby accepts MP3 but does not recommend it.", "CD Baby assigns ISRCs and a UPC unless you supply your own."],
        ),
        shipped(
            "unitedmasters", "UnitedMasters", false,
            &["https://support.unitedmasters.com/hc/en-us/articles/1500004541081-Audio-File-Formatting", "https://support.unitedmasters.com/hc/en-us/articles/29586138045459-How-do-I-size-my-cover-art-correctly"],
            AudioRules { formats: ext(&["wav", "flac"]), sample_rate_min: Some(44_100), sample_rate_max: Some(192_000), bit_depths: vec![16, 24], stereo_required: false, mp3_min_kbps: None, convert: wav_16_44() },
            CoverRules { formats: ext(&["jpeg", "png"]), min_side: Some(3000), max_side: Some(6000), square: true, rgb: false, max_mb: None },
            &["UnitedMasters recommends 16-bit 44.1 kHz stereo WAV. Audio files should be under 150 MB.", "UnitedMasters assigns an ISRC and UPC to approved releases."],
        ),
        shipped(
            "landr", "LANDR Distribution", false,
            &["https://support.landr.com/hc/en-us/articles/115009567567-What-do-I-need-before-submitting-a-release", "https://support.landr.com/hc/en-us/articles/8024468261271-How-do-I-migrate-my-catalog-to-LANDR-from-a-previous-distributor"],
            AudioRules { formats: ext(&["wav", "flac", "aiff", "aif"]), sample_rate_min: Some(44_100), sample_rate_max: Some(192_000), bit_depths: vec![16, 24], stereo_required: false, mp3_min_kbps: None, convert: wav_16_44() },
            CoverRules { formats: vec![], min_side: Some(1500), max_side: Some(6000), square: true, rgb: false, max_mb: None },
            &["The accepted cover file format could not be confirmed from LANDR's pages.", "LANDR generates ISRC and UPC codes automatically."],
        ),
    ]
}

fn ext(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}

fn wav_16_44() -> Option<Convert> {
    Some(Convert { format: "wav".into(), sample_rate: 44_100, bit_depth: 16 })
}

/// `read_directly` is false when the distributor's help centre refused automated reading and the rules come from
/// search-engine excerpts of its official pages. Those profiles say so, and point the user at the pages.
fn shipped(id: &str, name: &str, read_directly: bool, sources: &[&str], audio: AudioRules, cover: CoverRules, notes: &[&str]) -> Profile {
    let mut notes: Vec<String> = notes.iter().map(|n| n.to_string()).collect();
    if !read_directly {
        notes.insert(0, format!("These {name} rules come from search excerpts of its official help pages, which could not be opened directly. Confirm them on the linked pages, and edit this profile if they differ."));
    }
    Profile { id: id.into(), name: name.into(), version: "2026-11-11".into(), sources: ext(sources), upload_url: None, builtin: true, audio, cover, required: vec![], notes }
}

/// The format a non-compliant lossless file is converted to: the profile's target, but keeping the source's own
/// sample rate and bit depth wherever the rules already allow them, so nothing is reduced needlessly.
pub fn effective_target(rules: &AudioRules, a: &AudioFacts) -> Option<Convert> {
    let target = rules.convert.as_ref()?;
    let rate_ok = |r: i64| rules.sample_rate_min.is_none_or(|min| r >= min) && rules.sample_rate_max.is_none_or(|max| r <= max);
    let sample_rate = a.sample_rate.filter(|r| rate_ok(*r)).unwrap_or(target.sample_rate);
    let depth_ok = |b: i64| matches!(b, 16 | 24) && (rules.bit_depths.is_empty() || rules.bit_depths.contains(&b));
    let bit_depth = a.bit_depth.filter(|b| depth_ok(*b)).unwrap_or(target.bit_depth);
    Some(Convert { format: target.format.clone(), sample_rate, bit_depth })
}

fn validate(p: &Profile) -> Result<()> {
    let slug_ok = !p.id.is_empty() && p.id.len() <= 40 && p.id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    if !slug_ok {
        return invalid("a profile id uses lowercase letters, digits and dashes");
    }
    if p.name.trim().is_empty() {
        return invalid("give the profile a name");
    }
    if p.audio.formats.iter().any(|f| crate::scan::kind_for_ext(f) != Some("audio")) {
        return invalid("an accepted audio format is not a known audio file type");
    }
    if p.cover.formats.iter().any(|f| !matches!(f.as_str(), "jpeg" | "png")) {
        return invalid("cover formats can be jpeg or png");
    }
    if let (Some(min), Some(max)) = (p.audio.sample_rate_min, p.audio.sample_rate_max) {
        if min > max {
            return invalid("minimum sample rate is above the maximum");
        }
    }
    if let (Some(min), Some(max)) = (p.cover.min_side, p.cover.max_side) {
        if min > max {
            return invalid("minimum cover size is above the maximum");
        }
    }
    if p.required.iter().any(|r| !REQUIRABLE.contains(&r.as_str())) {
        return invalid("unknown required field");
    }
    if let Some(c) = &p.audio.convert {
        if !matches!(c.format.as_str(), "flac" | "wav") || !matches!(c.bit_depth, 16 | 24) || !(8_000..=192_000).contains(&c.sample_rate) {
            return invalid("conversion target must be FLAC or WAV at 16 or 24 bit");
        }
        // The target must itself satisfy the rules, or converting would not help.
        let facts = AudioFacts { ext: &c.format, sample_rate: Some(c.sample_rate), bit_depth: Some(c.bit_depth), channels: Some(2), bitrate_kbps: None };
        if let Some((why, _)) = audio_problem(&p.audio, &facts) {
            return invalid(format!("the conversion target would not pass this profile's own rules: {why}"));
        }
    }
    Ok(())
}

/// Built-in profiles, with any user edits applied on top, followed by the user's own profiles.
pub fn list(conn: &Connection) -> Result<Vec<Profile>> {
    let mut out = builtins();
    let mut st = conn.prepare("SELECT id, body FROM distributor_profiles ORDER BY id")?;
    let rows = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
    for row in rows {
        let (id, body) = row?;
        let Ok(mut p) = serde_json::from_str::<Profile>(&body) else { continue };
        p.id = id;
        p.builtin = false;
        match out.iter_mut().find(|b| b.id == p.id) {
            Some(slot) => *slot = p,
            None => out.push(p),
        }
    }
    Ok(out)
}

pub fn get(conn: &Connection, id: &str) -> Result<Profile> {
    let id = if id.is_empty() { NONE } else { id };
    list(conn)?.into_iter().find(|p| p.id == id).ok_or_else(|| Error::NotFound(format!("distributor profile \"{id}\"")))
}

/// Saves an edited or new profile. Editing a built-in stores an override; removing it restores the original.
pub fn save(conn: &Connection, mut profile: Profile) -> Result<Profile> {
    profile.id = profile.id.trim().to_lowercase();
    profile.name = profile.name.trim().to_string();
    if profile.id == NONE {
        return invalid("the basic profile cannot be edited");
    }
    profile.audio.formats = profile.audio.formats.iter().map(|f| f.trim().trim_start_matches('.').to_lowercase()).filter(|f| !f.is_empty()).collect();
    profile.sources.retain(|s| !s.trim().is_empty());
    profile.notes.retain(|s| !s.trim().is_empty());
    validate(&profile)?;
    profile.builtin = false;
    let body = serde_json::to_string(&profile).map_err(|e| Error::Invalid(e.to_string()))?;
    conn.execute(
        "INSERT INTO distributor_profiles (id, body, updated_at) VALUES (?1,?2,?3) ON CONFLICT(id) DO UPDATE SET body=excluded.body, updated_at=excluded.updated_at",
        params![profile.id, body, now_ms()],
    )?;
    Ok(profile)
}

/// Removes a user profile, or the user's edits to a built-in one. Releases using a removed profile fall back to basic checks.
pub fn remove(conn: &Connection, id: &str) -> Result<()> {
    conn.execute("DELETE FROM distributor_profiles WHERE id=?1", [id])?;
    if !builtins().iter().any(|b| b.id == id) {
        conn.execute("UPDATE releases SET distributor='' WHERE distributor=?1", [id])?;
    }
    Ok(())
}

// ---------------------------------------------------------------- checks

#[derive(Debug, Clone, Serialize)]
pub struct Check {
    /// "blocker": a stated requirement is not met. "warning": likely to cause a rejection or a question. "info": worth knowing.
    pub level: &'static str,
    pub code: &'static str,
    /// "Release", "Cover" or "Track 3".
    pub scope: String,
    pub message: String,
    pub fix: Option<String>,
    /// True when packaging with conversion enabled resolves this without touching the original file.
    pub convertible: bool,
    /// A fix the release editor can apply in one click.
    pub action: Option<Action>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Report {
    pub profile: Profile,
    /// Advisory 0..=100. Not a prediction of acceptance.
    pub score: u32,
    pub ready: bool,
    pub checks: Vec<Check>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ImageInfo {
    pub format: &'static str,
    pub width: u32,
    pub height: u32,
    /// Colour components for JPEG: 1 greyscale, 3 colour, 4 CMYK. `None` for other formats.
    pub components: Option<u8>,
}

/// Reads dimensions straight from the PNG or JPEG header.
pub fn image_info(bytes: &[u8]) -> Option<ImageInfo> {
    if bytes.len() >= 24 && bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        let be = |i: usize| u32::from_be_bytes([bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]]);
        return Some(ImageInfo { format: "png", width: be(16), height: be(20), components: None });
    }
    if bytes.starts_with(&[0xFF, 0xD8]) {
        let mut i = 2;
        while i + 4 <= bytes.len() {
            if bytes[i] != 0xFF {
                i += 1;
                continue;
            }
            let marker = bytes[i + 1];
            if marker == 0xFF {
                i += 1;
                continue;
            }
            if (0xD0..=0xD9).contains(&marker) || marker == 0x01 {
                i += 2;
                continue;
            }
            let len = u16::from_be_bytes([bytes[i + 2], bytes[i + 3]]) as usize;
            // Start-of-frame markers carry the size; C4, C8 and CC are tables, not frames.
            if (0xC0..=0xCF).contains(&marker) && !matches!(marker, 0xC4 | 0xC8 | 0xCC) {
                if i + 10 > bytes.len() {
                    return None;
                }
                let height = u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]) as u32;
                let width = u16::from_be_bytes([bytes[i + 7], bytes[i + 8]]) as u32;
                return Some(ImageInfo { format: "jpeg", width, height, components: Some(bytes[i + 9]) });
            }
            i += 2 + len;
        }
        return None;
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some(ImageInfo { format: "webp", width: 0, height: 0, components: None });
    }
    None
}

/// CC-XXX-YY-NNNNN, with or without the dashes.
pub fn valid_isrc(value: &str) -> bool {
    let v: Vec<char> = value.chars().filter(|c| *c != '-' && !c.is_whitespace()).collect();
    v.len() == 12 && v[0..2].iter().all(|c| c.is_ascii_alphabetic()) && v[2..5].iter().all(|c| c.is_ascii_alphanumeric()) && v[5..12].iter().all(|c| c.is_ascii_digit())
}

/// UPC-A (12 digits) or EAN-13 (13 digits) with a correct check digit.
pub fn valid_upc(value: &str) -> bool {
    let digits: Vec<u32> = value.chars().filter(|c| !c.is_whitespace() && *c != '-').map(|c| c.to_digit(10)).collect::<Option<_>>().unwrap_or_default();
    if digits.len() != 12 && digits.len() != 13 {
        return false;
    }
    let (body, check) = digits.split_at(digits.len() - 1);
    // Weights alternate 3,1 from the digit next to the check digit, for both lengths.
    let sum: u32 = body.iter().rev().enumerate().map(|(i, d)| d * if i % 2 == 0 { 3 } else { 1 }).sum();
    (10 - sum % 10) % 10 == check[0]
}

pub struct AudioFacts<'a> {
    pub ext: &'a str,
    pub sample_rate: Option<i64>,
    pub bit_depth: Option<i64>,
    pub channels: Option<i64>,
    pub bitrate_kbps: Option<i64>,
}

fn is_lossless(ext: &str) -> bool {
    matches!(ext, "wav" | "aiff" | "aif" | "flac")
}

/// Why a file does not meet a profile's audio rules, and whether converting a lossless source would fix it.
/// `None` when the file already complies.
pub fn audio_problem(rules: &AudioRules, a: &AudioFacts) -> Option<(String, bool)> {
    let mut wrong: Vec<String> = Vec::new();
    if !rules.formats.is_empty() && !rules.formats.iter().any(|f| f == a.ext) {
        let accepted = rules.formats.iter().map(|f| f.to_uppercase()).collect::<Vec<_>>().join(" or ");
        wrong.push(format!("{} is not accepted ({accepted} only)", a.ext.to_uppercase()));
    }
    if let Some(rate) = a.sample_rate {
        match (rules.sample_rate_min, rules.sample_rate_max) {
            (Some(min), Some(max)) if min == max && rate != min => wrong.push(format!("sample rate is {rate} Hz, not {min} Hz")),
            (Some(min), _) if rate < min => wrong.push(format!("sample rate is {rate} Hz, below {min} Hz")),
            (_, Some(max)) if rate > max => wrong.push(format!("sample rate is {rate} Hz, above {max} Hz")),
            _ => {}
        }
    }
    if rules.stereo_required {
        if let Some(ch) = a.channels.filter(|c| *c != 2) {
            wrong.push(if ch == 1 { "it is mono, not stereo".into() } else { format!("it has {ch} channels, not stereo") });
        }
    }
    if !rules.bit_depths.is_empty() && is_lossless(a.ext) {
        if let Some(bits) = a.bit_depth.filter(|b| !rules.bit_depths.contains(b)) {
            let accepted = rules.bit_depths.iter().map(|b| format!("{b}-bit")).collect::<Vec<_>>().join(" or ");
            wrong.push(format!("bit depth is {bits}-bit, not {accepted}"));
        }
    }
    if a.ext == "mp3" {
        if let (Some(min), Some(kbps)) = (rules.mp3_min_kbps, a.bitrate_kbps) {
            if kbps < min {
                wrong.push(format!("MP3 bitrate is {kbps} kbps, below {min} kbps"));
            }
        }
    }
    if wrong.is_empty() {
        None
    } else {
        Some((wrong.join("; "), is_lossless(a.ext) && rules.convert.is_some()))
    }
}

fn push(checks: &mut Vec<Check>, level: &'static str, code: &'static str, scope: impl Into<String>, message: impl Into<String>, fix: Option<&str>) {
    checks.push(Check { level, code, scope: scope.into(), message: message.into(), fix: fix.map(str::to_string), convertible: false, action: None });
}

fn push_action(checks: &mut Vec<Check>, level: &'static str, code: &'static str, scope: impl Into<String>, message: impl Into<String>, action: Option<Action>) {
    checks.push(Check { level, code, scope: scope.into(), message: message.into(), fix: None, convertible: false, action });
}

/// Title, date and loudness findings from `release_checks`, worded for this release.
fn style_checks(c: &mut Vec<Check>, title: &str, artist: Option<&str>, date: Option<&str>, status: &str, needs_date: bool) {
    let artists: Vec<String> = artist.into_iter().map(str::to_string).collect();
    for (level, code, message, fixed) in release_checks::title_findings(title, &artists) {
        push_action(c, level, code, "Release", message, fixed.map(|value| Action::SetTitle { from: title.to_string(), value }));
    }
    let today = release_checks::today();
    if date.is_none() && needs_date {
        let value = release_checks::suggested_date(today);
        push_action(c, "warning", "date", "Release", format!("No release date is set. The first Friday three weeks out is {value}."), Some(Action::SetDate { value }));
    }
    for (level, code, message, action) in release_checks::date_findings(date, status, today) {
        push_action(c, level, code, "Release", message, action);
    }
}

fn describe(c: &Convert) -> String {
    format!("{}-bit {} kHz stereo {}", c.bit_depth, c.sample_rate as f64 / 1000.0, c.format.to_uppercase())
}

/// Read-only. `assume_conversion` treats convertible audio as resolved, previewing "package with conversion".
pub fn check(conn: &Connection, release_id: &str, assume_conversion: bool) -> Result<Report> {
    type Row = (String, Option<String>, String, Option<String>, String, String, String, Option<String>, String, String, String, String);
    let (title, artist, genre, date, copyright, language, upc, cover, label, distributor, status, splits): Row = conn
        .query_row(
            "SELECT r.title, a.name, r.genre, r.release_date, r.copyright, r.language, r.upc, f.path, r.label, r.distributor,
                    r.distribution_status, r.splits
             FROM releases r LEFT JOIN artists a ON a.id=r.artist_id LEFT JOIN files f ON f.id=r.artwork_id AND f.missing=0 WHERE r.id=?1",
            [release_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?, r.get(9)?, r.get(10)?, r.get(11)?)),
        )
        .optional()?
        .ok_or_else(|| Error::NotFound("release draft".into()))?;
    // A release pointing at a profile that no longer exists is checked with the basic rules.
    let profile = get(conn, &distributor).or_else(|_| get(conn, NONE))?;
    let name = profile.name.clone();
    let needs = |field: &str| profile.required.iter().any(|r| r == field);

    let mut checks = Vec::new();
    let c = &mut checks;
    if title.trim().is_empty() {
        push(c, "blocker", "title", "Release", "The release has no title.", None);
    }
    if artist.is_none() {
        push(c, "blocker", "artist", "Release", "No artist is chosen.", Some("Choose the artist in the release editor."));
    }
    if genre.trim().is_empty() {
        push(c, "blocker", "genre", "Release", "No genre is set.", None);
    }
    style_checks(c, &title, artist.as_deref(), date.as_deref(), &status, needs("release_date"));
    if needs("language") && language.trim().is_empty() {
        push(c, "warning", "language", "Release", "No language is set.", Some("Set the language of the titles and lyrics (or Instrumental)."));
    }
    if needs("copyright") && copyright.trim().is_empty() {
        push(c, "warning", "copyright", "Release", "The copyright line is empty.", None);
    }
    if needs("label") && label.trim().is_empty() {
        push(c, "warning", "label", "Release", "No label name is set.", None);
    }
    if upc.trim().is_empty() {
        push(c, "info", "upc_blank", "Release", "No UPC/EAN is stored. Leave it blank unless you already own one; VESTIGE never makes identifiers up.", None);
    } else if !valid_upc(&upc) {
        push(c, "blocker", "upc", "Release", format!("\"{}\" is not a valid UPC/EAN (12 or 13 digits with a correct check digit).", upc.trim()), Some("Re-enter it exactly as issued, or clear the field."));
    }

    // ---- cover
    let rules = &profile.cover;
    match cover.as_deref().map(Path::new).filter(|p| p.is_file()) {
        None => push(c, "blocker", "cover_missing", "Cover", "No cover artwork is attached, or its file is missing.", None),
        Some(path) => {
            let size = fs::metadata(path)?.len();
            let fix = Some("Open the cover and choose Resize or convert. The original image is kept.");
            match fs::read(path).ok().as_deref().and_then(image_info) {
                None => push(c, "blocker", "cover_unreadable", "Cover", "The cover is not a readable image.", fix),
                Some(info) => {
                    let format_ok = rules.formats.is_empty() || rules.formats.iter().any(|f| f == info.format);
                    if !format_ok {
                        let accepted = rules.formats.iter().map(|f| if f == "jpeg" { "JPG".to_string() } else { f.to_uppercase() }).collect::<Vec<_>>().join(" or ");
                        push(c, "blocker", "cover_format", "Cover", format!("The cover is {}; {name} asks for {accepted}.", info.format.to_uppercase()), fix);
                    } else if info.format != "webp" {
                        let (w, h) = (info.width, info.height);
                        match (rules.min_side, rules.max_side) {
                            (Some(min), Some(max)) if min == max && (w, h) != (min, min) => {
                                push(c, "blocker", "cover_size", "Cover", format!("The cover is {w} x {h} pixels; {name} asks for exactly {min} x {min}."), fix)
                            }
                            (Some(min), _) if w.min(h) < min => push(c, "blocker", "cover_size", "Cover", format!("The cover is {w} x {h} pixels; {name} asks for at least {min} x {min}."), fix),
                            (_, Some(max)) if w.max(h) > max => push(c, "blocker", "cover_size", "Cover", format!("The cover is {w} x {h} pixels; {name} accepts at most {max} x {max}."), fix),
                            _ => {}
                        }
                        if w != h {
                            let level = if rules.square { "blocker" } else { "warning" };
                            push(c, level, "cover_square", "Cover", format!("The cover is {w} x {h}, not square. Stores display square covers."), fix);
                        }
                        match info.components {
                            Some(4) => push(c, if rules.rgb { "blocker" } else { "warning" }, "cover_cmyk", "Cover", "The cover is CMYK; stores expect RGB.", Some("Re-export it as RGB from your image editor.")),
                            Some(1) if rules.rgb => push(c, "warning", "cover_grey", "Cover", format!("The cover is saved as greyscale; {name} asks for RGB."), fix),
                            _ => {}
                        }
                    }
                    if let Some(max) = rules.max_mb.filter(|max| size as f64 / 1_048_576.0 >= *max) {
                        push(c, "blocker", "cover_bytes", "Cover", format!("The cover is {:.1} MB; it must be under {max} MB.", size as f64 / 1_048_576.0), fix);
                    }
                }
            }
        }
    }

    // ---- tracks
    let mut st = conn.prepare(
        "SELECT t.position, coalesce(t.title_override, t.default_title), t.isrc, t.explicit, f.path, f.ext, f.sample_rate, f.bit_depth, f.channels,
                f.bitrate_kbps, f.probe_error, f.peak_db, f.lufs, f.true_peak_db
         FROM release_tracks t LEFT JOIN files f ON f.id=t.file_id AND f.missing=0 WHERE t.release_id=?1 ORDER BY t.position",
    )?;
    let mut rows = st.query([release_id])?;
    let mut titles = HashSet::new();
    let (mut count, mut convertible_tracks, mut unmeasured, mut unmeasured_loudness) = (0, 0, 0, 0);
    let artists: Vec<String> = artist.iter().cloned().collect();
    while let Some(r) = rows.next()? {
        count += 1;
        let position: i64 = r.get(0)?;
        let scope = format!("Track {position}");
        let track_title: String = r.get(1)?;
        if !titles.insert(track_title.to_lowercase()) {
            push(c, "warning", "title_repeat", &scope, format!("The title \"{track_title}\" is used more than once on this release."), None);
        }
        // A single's track usually carries the release title; its findings are already listed once for the release.
        if track_title.trim() != title.trim() {
            for (level, code, message, fixed) in release_checks::title_findings(&track_title, &artists) {
                push_action(c, level, code, &scope, message, fixed.map(|value| Action::SetTrackTitle { position, value }));
            }
        }
        match (r.get::<_, Option<f64>>(12)?, r.get::<_, Option<f64>>(13)?) {
            (Some(lufs), Some(true_peak_db)) => for (level, code, message) in release_checks::loudness_findings(release_checks::Loudness { lufs, true_peak_db }) {
                push(c, level, code, &scope, message, None);
            },
            _ => unmeasured_loudness += 1,
        }
        match r.get::<_, Option<String>>(2)? {
            Some(isrc) if !valid_isrc(&isrc) => push(c, "blocker", "isrc", &scope, format!("\"{isrc}\" is not a valid ISRC (expected CC-XXX-YY-NNNNN)."), Some("Re-enter it exactly as issued, or clear the field.")),
            _ => {}
        }
        if needs("explicit") && r.get::<_, Option<String>>(3)?.is_none() {
            push(c, "warning", "explicit", &scope, "Explicit-content status is not confirmed.", Some("Mark the track Explicit or Clean."));
        }
        let path: Option<String> = r.get(4)?;
        if !path.is_some_and(|p| Path::new(&p).is_file()) {
            push(c, "blocker", "audio_missing", &scope, "The selected audio file is missing.", Some("Choose an available version for this track."));
            continue;
        }
        if let Some(error) = r.get::<_, Option<String>>(10)? {
            push(c, "blocker", "audio_unreadable", &scope, format!("The audio could not be read: {error}"), None);
            continue;
        }
        let ext: String = r.get(5)?;
        let facts = AudioFacts { ext: &ext, sample_rate: r.get(6)?, bit_depth: r.get(7)?, channels: r.get(8)?, bitrate_kbps: r.get(9)? };
        if let Some((problem, convertible)) = audio_problem(&profile.audio, &facts) {
            if convertible {
                convertible_tracks += 1;
                if !assume_conversion {
                    let target = effective_target(&profile.audio, &facts).as_ref().map(describe).unwrap_or_default();
                    c.push(Check {
                        level: "blocker",
                        code: "audio_format",
                        scope: scope.clone(),
                        message: format!("The audio does not meet {name}'s format: {problem}."),
                        fix: Some(format!("Package with \"Convert audio\" to write a {target} copy. The original file is not changed.")),
                        convertible: true,
                        action: None,
                    });
                }
            } else if is_lossless(&ext) {
                push(c, "blocker", "audio_format", &scope, format!("The audio does not meet {name}'s format: {problem}."), Some("Export a version in an accepted format, or set a conversion target in this distributor's profile."));
            } else {
                push(c, "blocker", "audio_lossy", &scope, format!("The audio does not meet {name}'s format: {problem}."), Some("This is a lossy file, so converting it cannot restore quality. Export a new version from the project and select that."));
            }
        }
        match r.get::<_, Option<f64>>(11)? {
            Some(peak) if peak >= -0.01 => push(c, "warning", "clipping", &scope, format!("Sample peak is {peak:.2} dBFS (full scale). Check for clipping."), None),
            None => unmeasured += 1,
            _ => {}
        }
    }
    if count == 0 {
        push(c, "blocker", "no_tracks", "Release", "The release has no tracks.", None);
    }
    if unmeasured_loudness > 0 && count > 0 {
        push_action(c, "info", "loudness_unknown", "Release", format!("Loudness has not been measured for {unmeasured_loudness} track(s)."), Some(Action::MeasureLoudness));
    }
    let splits: Vec<crate::releases::Split> = serde_json::from_str(&splits).unwrap_or_default();
    for (position, total) in crate::releases::uneven_shares(&splits, count) {
        push(c, "warning", "splits", format!("Track {position}"), format!("Shares add up to {total}%, not 100%."), Some("Adjust the shares under Credits and splits."));
    }
    if unmeasured > 0 {
        push(c, "info", "peak_unknown", "Release", format!("Peak level has not been measured for {unmeasured} track(s), so clipping could not be checked. Playing a track measures it."), None);
    }
    if assume_conversion && convertible_tracks > 0 {
        let format = profile.audio.convert.as_ref().map(|t| t.format.to_uppercase()).unwrap_or_default();
        push(c, "info", "will_convert", "Release", format!("{convertible_tracks} track(s) will be written as stereo {format} copies in the package, keeping each file's sample rate and bit depth where {name} allows them. Where they have to be reduced the audio changes slightly, so listen to the copies before uploading."), None);
    }
    for note in &profile.notes {
        push(c, "info", "note", "Reminder", note.clone(), None);
    }

    let blockers = checks.iter().filter(|k| k.level == "blocker").count() as u32;
    let warnings = checks.iter().filter(|k| k.level == "warning").count() as u32;
    Ok(Report { profile, score: 100u32.saturating_sub(blockers * 15 + warnings * 4), ready: blockers == 0, checks })
}

/// Writes a converted copy of `source` at `output` (stereo, at the target's rate and depth) and verifies it.
/// `source` is only read.
pub fn convert_audio(source: &Path, output: &Path, target: &Convert) -> Result<()> {
    if output.symlink_metadata().is_ok() {
        return Err(Error::Conflict("conversion target already exists".into()));
    }
    let original = probe_audio(source).map_err(Error::Audio)?;
    // Dither only when bit depth is actually being reduced.
    let reducing = original.bit_depth.is_none_or(|b| b > target.bit_depth);
    let filter = if reducing && target.bit_depth == 16 { format!("aresample={}:dither_method=triangular", target.sample_rate) } else { format!("aresample={}", target.sample_rate) };
    let codec: &[&str] = match (target.format.as_str(), target.bit_depth) {
        ("flac", 16) => &["-sample_fmt", "s16", "-c:a", "flac"],
        ("flac", _) => &["-sample_fmt", "s32", "-bits_per_raw_sample", "24", "-c:a", "flac"],
        ("wav", 16) => &["-c:a", "pcm_s16le"],
        ("wav", _) => &["-c:a", "pcm_s24le"],
        _ => return invalid("unsupported conversion target"),
    };
    video::checked(
        video::tool("ffmpeg")
            .args(["-hide_banner", "-loglevel", "error", "-nostdin", "-n", "-i"])
            .arg(source)
            .args(["-map", "0:a:0", "-af", &filter, "-ac", "2"])
            .args(codec)
            .arg(output),
        "FFmpeg",
    )?;
    let made = probe_audio(output).map_err(Error::Audio)?;
    let same_length = match (made.duration_ms, original.duration_ms) {
        (Some(a), Some(b)) => (a - b).abs() <= 60,
        _ => false,
    };
    if made.sample_rate != Some(target.sample_rate) || made.bit_depth != Some(target.bit_depth) || made.channels != Some(2) || !same_length {
        let _ = fs::remove_file(output);
        return invalid("the converted file did not verify (format or length differs), so it was discarded");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn routenote() -> Profile {
        builtins().into_iter().find(|p| p.id == "routenote").unwrap()
    }

    #[test]
    fn identifiers() {
        assert!(valid_isrc("GB-XYZ-26-00001") && valid_isrc("usrc17607839") && valid_isrc("QZ ES8 24 12345"));
        assert!(!valid_isrc("GB-XYZ-26-0001") && !valid_isrc("12-XYZ-26-00001") && !valid_isrc(""));
        assert!(valid_upc("036000291452") && valid_upc("4006381333931") && valid_upc("0 36000 29145 2"));
        assert!(!valid_upc("036000291453") && !valid_upc("12345") && !valid_upc("03600029145X"));
    }

    #[test]
    fn audio_rules_follow_the_profile() {
        let rn = routenote().audio;
        let f = |rules: &AudioRules, ext, sr, bits, ch, kbps| audio_problem(rules, &AudioFacts { ext, sample_rate: sr, bit_depth: bits, channels: ch, bitrate_kbps: kbps });
        assert!(f(&rn, "flac", Some(44_100), Some(16), Some(2), None).is_none());
        assert!(f(&rn, "mp3", Some(44_100), None, Some(2), Some(320)).is_none());
        assert!(f(&rn, "wav", Some(44_100), Some(16), Some(2), None).unwrap().1, "a compliant WAV only needs re-wrapping");
        let (why, convertible) = f(&rn, "wav", Some(48_000), Some(24), Some(1), None).unwrap();
        assert!(convertible && why.contains("48000") && why.contains("24-bit") && why.contains("mono"));
        assert!(!f(&rn, "mp3", Some(44_100), None, Some(2), Some(192)).unwrap().1, "a low-bitrate MP3 cannot be rescued");
        assert!(!f(&rn, "ogg", Some(44_100), None, Some(2), Some(160)).unwrap().1);

        // A WAV-based distributor with a range instead of one fixed rate.
        let wav = AudioRules { formats: vec!["wav".into(), "flac".into()], sample_rate_min: Some(44_100), sample_rate_max: Some(96_000), bit_depths: vec![16, 24], ..Default::default() };
        assert!(f(&wav, "wav", Some(48_000), Some(24), Some(1), None).is_none(), "mono is fine when stereo is not required");
        assert!(f(&wav, "wav", Some(192_000), Some(24), Some(2), None).unwrap().0.contains("above 96000"));
        assert!(!f(&wav, "wav", Some(22_050), Some(16), Some(2), None).unwrap().1, "not convertible without a conversion target");
        // The basic profile has no opinion about formats at all.
        assert!(f(&AudioRules::default(), "ogg", Some(22_050), None, Some(1), Some(96)).is_none());
    }

    #[test]
    fn every_shipped_profile_is_valid_and_cites_its_sources() {
        let all = builtins();
        assert!(all.len() >= 9);
        for p in &all {
            assert!(validate(p).is_ok(), "{} failed validation", p.id);
            assert!(p.builtin);
            if p.id != NONE {
                assert!(!p.sources.is_empty() && p.sources.iter().all(|s| s.starts_with("https://")), "{} has no sources", p.id);
            }
        }
        let ids: HashSet<&str> = all.iter().map(|p| p.id.as_str()).collect();
        assert_eq!(ids.len(), all.len(), "profile ids are unique");
    }

    #[test]
    fn conversion_keeps_what_the_rules_already_allow() {
        let amuse = builtins().into_iter().find(|p| p.id == "amuse").unwrap().audio;
        // A mono 24-bit 96 kHz WAV only needs to become stereo: rate and depth are kept.
        let facts = AudioFacts { ext: "wav", sample_rate: Some(96_000), bit_depth: Some(24), channels: Some(1), bitrate_kbps: None };
        assert_eq!(effective_target(&amuse, &facts), Some(Convert { format: "wav".into(), sample_rate: 96_000, bit_depth: 24 }));
        // 32-bit float at 384 kHz is outside the rules, so it falls back to the profile's target.
        let facts = AudioFacts { ext: "wav", sample_rate: Some(384_000), bit_depth: Some(32), channels: Some(2), bitrate_kbps: None };
        assert_eq!(effective_target(&amuse, &facts), Some(Convert { format: "wav".into(), sample_rate: 44_100, bit_depth: 16 }));
        assert_eq!(effective_target(&AudioRules::default(), &facts), None);
    }

    #[test]
    fn profiles_validate() {
        let mut p = routenote();
        assert!(validate(&p).is_ok());
        p.audio.convert = Some(Convert { format: "wav".into(), sample_rate: 44_100, bit_depth: 16 });
        assert!(validate(&p).is_err(), "a conversion target the profile itself rejects is refused");
        p = routenote();
        p.id = "Has Spaces".into();
        assert!(validate(&p).is_err());
        p = routenote();
        p.cover.min_side = Some(4000);
        assert!(validate(&p).is_err());
    }

    #[test]
    fn reads_image_headers() {
        let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        png.extend_from_slice(&3000u32.to_be_bytes());
        png.extend_from_slice(&1500u32.to_be_bytes());
        assert_eq!(image_info(&png), Some(ImageInfo { format: "png", width: 3000, height: 1500, components: None }));
        let jpeg = [0xFF, 0xD8, 0xFF, 0xE0, 0, 4, 1, 2, 0xFF, 0xC0, 0, 17, 8, 0x0B, 0xB8, 0x0B, 0xB8, 3, 0, 0];
        assert_eq!(image_info(&jpeg), Some(ImageInfo { format: "jpeg", width: 3000, height: 3000, components: Some(3) }));
        assert_eq!(image_info(b"not an image at all"), None);
    }
}
