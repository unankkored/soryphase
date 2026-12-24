use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
    process::Stdio,
    thread,
    time::{Duration, Instant},
};
use vestige_core::{hash_file, rusqlite::{params, Connection, OptionalExtension}, Error, Result};

const MAX_COVER_BYTES: usize = 8 * 1024 * 1024;
const MAX_PREVIEW_BYTES: usize = 1024 * 1024;
const MAX_TOTAL_BYTES: usize = 9 * 1024 * 1024;

#[derive(Deserialize, Serialize)]
struct Source {
    id: String,
    hash: String,
}

#[derive(Deserialize, Serialize)]
pub struct Media {
    audio: Option<Source>,
    cover: Option<Source>,
    #[serde(default)]
    full_audio: bool,
    #[serde(default = "default_preview_seconds")]
    preview_seconds: u8,
    #[serde(default)]
    audio_stem: Option<String>,
    #[serde(default)]
    cover_stem: Option<String>,
}

fn default_preview_seconds() -> u8 { 30 }

#[derive(Clone, Copy, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum UploadKind { #[default] Preview, Full, Cover, Message }

#[derive(Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Naming { #[default] Source, Original, Title, Template }

#[derive(Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ShareOptions {
    pub upload: UploadKind,
    pub preview_seconds: u8,
    pub cover: bool,
    pub naming: Naming,
    pub name_template: String,
    pub filename_contains: String,
}

impl Default for ShareOptions {
    fn default() -> Self {
        Self { upload: UploadKind::Preview, preview_seconds: default_preview_seconds(), cover: true,
            naming: Naming::Source, name_template: String::new(), filename_contains: String::new() }
    }
}

pub fn auto_share(conn: &Connection) -> Result<ShareOptions> {
    let raw: Option<String> = conn.query_row(
        "SELECT value FROM settings WHERE key='discord.autoShare'", [], |row| row.get(0),
    ).optional()?;
    let mut config: ShareOptions = raw.as_deref().and_then(|value| serde_json::from_str(value).ok()).unwrap_or_default();
    if !matches!(config.preview_seconds, 15 | 30 | 60) {
        config.preview_seconds = default_preview_seconds();
    }
    Ok(config)
}

pub struct Attachment {
    pub name: String,
    pub mime: &'static str,
    pub bytes: Vec<u8>,
}

pub fn message(conn: &Connection, kind: &str, default: &str, fields: &[(&str, &str)]) -> Result<String> {
    let setting = format!("discord.template.{kind}");
    let saved: Option<String> = conn.query_row("SELECT value FROM settings WHERE key=?1", [setting], |row| row.get(0)).optional()?;
    let template = saved.as_deref().filter(|value| !value.trim().is_empty()).unwrap_or(default);
    let output = render(template, fields);
    let mut remaining = 2000;
    Ok(output.trim().chars().filter(|c| !c.is_control() || *c == '\n').take_while(|c| {
        if c.len_utf16() > remaining { return false; }
        remaining -= c.len_utf16();
        true
    }).collect())
}

fn render(template: &str, fields: &[(&str, &str)]) -> String {
    let mut output = String::new();
    let mut rest = template;
    while let Some((prefix, suffix)) = rest.split_once('{') {
        output.push_str(prefix);
        let Some((token, after)) = suffix.split_once('}') else {
            output.push('{');
            rest = suffix;
            break;
        };
        if let Some((_, value)) = fields.iter().find(|(name, _)| *name == token) { output.push_str(value); }
        else { output.push('{'); output.push_str(token); output.push('}'); }
        rest = after;
    }
    output.push_str(rest);
    output
}

pub fn snapshot(conn: &Connection, id: &str, options: &ShareOptions, automatic: bool) -> Result<Option<(String, Media)>> {
    let (kind, title, hash, cover_id, filename, artist, bpm, key, genre, status, version, duration, original, size) = conn.query_row(
        "SELECT f.kind, coalesce(t.final_title,t.title,f.filename), f.hash,
                coalesce(
                    (SELECT c.id FROM files c WHERE c.id=t.cover_file_id AND c.missing=0),
                    (SELECT c.id FROM files c WHERE c.id=f.embedded_cover_file_id AND c.missing=0),
                    (SELECT c.id FROM files a JOIN files c ON c.id=a.embedded_cover_file_id
                     JOIN tracks owner ON owner.id=a.track_id
                     WHERE a.track_id=t.id AND a.missing=0 AND c.missing=0
                     ORDER BY a.id IS owner.preferred_file_id DESC, a.mtime DESC, a.id LIMIT 1)
                ), f.filename, coalesce(a.name,f.tag_artist,''), coalesce(cast(t.bpm as text),''),
                coalesce(t.key,''), coalesce(t.genre,f.tag_genre,''), coalesce(t.status,''),
                coalesce(f.version_label,''), f.duration_ms, f.original_filename, f.size
         FROM files f LEFT JOIN tracks t ON t.id=f.track_id
         LEFT JOIN artists a ON a.id=t.artist_id
         WHERE f.id=?1 AND f.missing=0 AND f.kind IN ('audio','artwork') AND f.probe_error IS NULL",
        [id],
        |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?, row.get::<_, Option<String>>(3)?,
            row.get::<_, String>(4)?, row.get::<_, String>(5)?, row.get::<_, String>(6)?, row.get::<_, String>(7)?,
            row.get::<_, String>(8)?, row.get::<_, String>(9)?, row.get::<_, String>(10)?, row.get::<_, Option<i64>>(11)?,
            row.get::<_, String>(12)?, row.get::<_, i64>(13)?)),
    ).optional()?.ok_or_else(|| Error::Invalid("Select an available audio file or cover image".into()))?;
    if automatic && !filename.to_lowercase().contains(&options.filename_contains.trim().to_lowercase()) {
        return Ok(None);
    }
    let source = Source { id: id.into(), hash };
    let full_audio = options.upload == UploadKind::Full;
    let audio_selected = matches!(options.upload, UploadKind::Preview | UploadKind::Full);
    if audio_selected && kind != "audio" { return Err(Error::Invalid("Select an audio file for this upload.".into())); }
    if !automatic && full_audio && size > MAX_TOTAL_BYTES as i64 {
        return Err(Error::Invalid("The original audio exceeds Soryphase’s 9 MiB limit. Choose an MP3 preview or message only.".into()));
    }
    let cover = match options.upload {
        UploadKind::Message => None,
        _ if kind == "artwork" => Some(Source { id: source.id.clone(), hash: source.hash.clone() }),
        UploadKind::Cover | UploadKind::Preview | UploadKind::Full if options.cover || options.upload == UploadKind::Cover => {
            if let Some(id) = cover_id {
                conn.query_row("SELECT hash FROM files WHERE id=?1 AND kind='artwork' AND missing=0", [&id], |row| {
                    Ok(Source { id: id.clone(), hash: row.get(0)? })
                }).optional()?
            } else { None }
        }
        _ => None,
    };
    if options.upload == UploadKind::Cover && cover.is_none() {
        return if automatic { Ok(None) } else { Err(Error::Invalid("There is no cover to attach.".into())) };
    }
    let stem = |name: &str| Path::new(name).file_stem().unwrap_or_default().to_string_lossy().into_owned();
    let generated = match options.naming {
        Naming::Source => None,
        Naming::Original => Some(stem(&original)),
        Naming::Title => Some(title.clone()),
        Naming::Template => Some(render(options.name_template.trim(), &[
            ("filename", &stem(&filename)), ("original", &stem(&original)), ("title", &title), ("artist", &artist), ("version", &version)
        ])),
    }.map(|name| safe_stem(&name)).filter(|name| !name.is_empty());
    let cover_stem = if kind == "artwork" { generated.clone() } else if matches!(options.naming, Naming::Title | Naming::Template) {
        generated.as_ref().map(|name| format!("{name} - cover"))
    } else { None };
    let media = Media {
        audio: audio_selected.then_some(source), cover, full_audio,
        preview_seconds: options.preview_seconds, audio_stem: generated, cover_stem,
    };
    let duration = duration.map(|ms| {
        let seconds = ms / 1000;
        format!("{}:{:02}", seconds / 60, seconds % 60)
    }).unwrap_or_default();
    let metadata = [("Artist", artist.as_str()), ("BPM", &bpm), ("Key", &key), ("Genre", &genre),
        ("Status", &status), ("Version", &version), ("Duration", &duration)]
        .into_iter().filter(|(_, value)| !value.is_empty()).map(|(label, value)| format!("{label}: {value}")).collect::<Vec<_>>().join("\n");
    let content = message(conn, "media", "{title}", &[("title", &title), ("filename", &filename),
        ("artist", &artist), ("bpm", &bpm), ("key", &key), ("genre", &genre), ("status", &status),
        ("version", &version), ("duration", &duration), ("metadata", &metadata)])?;
    Ok(Some((if content.is_empty() && !audio_selected && media.cover.is_none() { title } else { content }, media)))
}

fn safe_stem(value: &str) -> String {
    value.chars().take(160).map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { '_' } else { c })
        .collect::<String>().trim_matches([' ', '.']).to_string()
}

fn attachment_name(path: &Path, fallback: &str) -> String {
    path.file_name().and_then(|name| name.to_str()).unwrap_or(fallback)
        .chars().map(|c| if c.is_control() || matches!(c, '"' | '/' | '\\') { '_' } else { c }).collect()
}

fn source_path(conn: &Connection, source: &Source, kind: &str) -> Result<PathBuf> {
    conn.query_row(
        "SELECT path FROM files WHERE id=?1 AND kind=?2 AND hash=?3 AND missing=0",
        params![source.id, kind, source.hash],
        |row| row.get::<_, String>(0).map(PathBuf::from),
    ).optional()?.ok_or_else(|| Error::Invalid("The shared file changed or was removed. Share it again from the library.".into()))
}

fn read_limited(path: &Path, limit: usize) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    File::open(path)?.take(limit as u64 + 1).read_to_end(&mut bytes)?;
    if bytes.is_empty() || bytes.len() > limit {
        return Err(Error::Invalid(format!("Discord attachment must be under {} MiB", limit / (1024 * 1024))));
    }
    Ok(bytes)
}

fn confirm_source(path: &Path, expected: &str) -> Result<()> {
    if hash_file(path)? != expected {
        return Err(Error::Invalid("The shared file changed on disk. Rescan it and share it again.".into()));
    }
    Ok(())
}

fn mp3_preview(path: &Path, seconds: u8) -> Result<Vec<u8>> {
    let temp = tempfile::tempdir()?;
    let output = temp.path().join("preview.mp3");
    let mut ffmpeg = vestige_core::media_tools::command("ffmpeg")
        .args(["-nostdin", "-v", "error", "-protocol_whitelist", "file",
            "-format_whitelist", "wav,mp3,flac,aiff,ogg,mov,aac", "-i"]).arg(path)
        .args(["-map", "0:a:0", "-vn", "-map_metadata", "-1", "-map_chapters", "-1",
            "-t", &seconds.clamp(15, 60).to_string(), "-ac", "2", "-ar", "44100", "-codec:a", "libmp3lame", "-b:a", "128k"])
        .arg(&output)
        .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null())
        .spawn().map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                Error::Invalid(vestige_core::media_tools::missing_message())
            } else {
                error.into()
            }
        })?;
    let deadline = Instant::now() + Duration::from_secs(30);
    loop {
        if let Some(status) = ffmpeg.try_wait()? {
            if status.success() {
                return read_limited(&output, MAX_PREVIEW_BYTES);
            }
            return Err(Error::Invalid("FFmpeg could not create an MP3 preview from this audio file.".into()));
        }
        if Instant::now() >= deadline {
            let _ = ffmpeg.kill();
            let _ = ffmpeg.wait();
            return Err(Error::Invalid("Creating the MP3 preview timed out.".into()));
        }
        thread::sleep(Duration::from_millis(50));
    }
}

pub fn prepare(conn: &Connection, media: &Media) -> Result<Vec<Attachment>> {
    let mut attachments = Vec::new();
    if let Some(audio) = &media.audio {
        let path = source_path(conn, audio, "audio")?;
        if media.full_audio {
            let (name, mime) = match path.extension().and_then(|ext| ext.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
                "wav" => ("audio.wav", "audio/wav"),
                "mp3" => ("audio.mp3", "audio/mpeg"),
                "flac" => ("audio.flac", "audio/flac"),
                "aiff" | "aif" => ("audio.aiff", "audio/aiff"),
                "ogg" => ("audio.ogg", "audio/ogg"),
                "opus" => ("audio.opus", "audio/ogg"),
                "m4a" => ("audio.m4a", "audio/mp4"),
                "aac" => ("audio.aac", "audio/aac"),
                _ => return Err(Error::Invalid("Unsupported Discord audio attachment format.".into())),
            };
            let bytes = read_limited(&path, MAX_TOTAL_BYTES)?;
            if blake3::hash(&bytes).to_hex().as_str() != audio.hash {
                return Err(Error::Invalid("The shared audio changed on disk. Rescan it and share it again.".into()));
            }
            let name = media.audio_stem.as_ref().and_then(|stem| path.extension().and_then(|ext| ext.to_str()).map(|ext| format!("{stem}.{ext}")))
                .unwrap_or_else(|| attachment_name(&path, name));
            attachments.push(Attachment { name, mime, bytes });
        } else {
            let before = fs::metadata(&path)?;
            let bytes = mp3_preview(&path, media.preview_seconds)?;
            confirm_source(&path, &audio.hash)?;
            let after = fs::metadata(&path)?;
            if before.len() != after.len() || before.modified()? != after.modified()? {
                return Err(Error::Invalid("The shared audio changed while creating its preview.".into()));
            }
            let stem = media.audio_stem.clone().unwrap_or_else(|| path.file_stem().unwrap_or_default().to_string_lossy().into_owned());
            let name = attachment_name(Path::new(&format!("{stem} - preview.mp3")), "preview.mp3");
            attachments.push(Attachment { name, mime: "audio/mpeg", bytes });
        }
    }
    if let Some(cover) = &media.cover {
        let path = source_path(conn, cover, "artwork")?;
        let bytes = read_limited(&path, MAX_COVER_BYTES)?;
        if blake3::hash(&bytes).to_hex().as_str() != cover.hash {
            return Err(Error::Invalid("The cover changed on disk. Rescan it and share it again.".into()));
        }
        let (name, mime) = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            ("cover.png", "image/png")
        } else if bytes.starts_with(b"\xff\xd8\xff") {
            ("cover.jpg", "image/jpeg")
        } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
            ("cover.webp", "image/webp")
        } else {
            return Err(Error::Invalid("Share cover artwork in PNG, JPEG or WebP format.".into()));
        };
        let name = media.cover_stem.as_ref().map(|stem| format!("{stem}.{}", name.split('.').next_back().unwrap_or("png")))
            .unwrap_or_else(|| attachment_name(&path, name));
        attachments.push(Attachment { name, mime, bytes });
    }
    if attachments.iter().map(|file| file.bytes.len()).sum::<usize>() > MAX_TOTAL_BYTES {
        return Err(Error::Invalid("The full audio and cover exceed 9 MiB together. Share an MP3 preview instead.".into()));
    }
    Ok(attachments)
}
