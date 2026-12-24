//! Build a handoff in a private staging directory, publish once without replacing anything.
use crate::{
    error::invalid,
    library::FileRow,
    media_tools,
    ops::copy_verified,
    releases::{publish_package, zip_folder},
    rename::{clean_name, validate_name},
    Error, Result,
};
use std::{collections::HashMap, fs, path::Path};

#[derive(Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub destination: String,
    pub name: String,
    pub ids: Vec<String>,
    pub format: String,
    pub zip: bool,
    pub limit_mb: u32,
    pub contact: String,
    pub license: String,
    pub template: String,
    pub covers: bool,
    pub start: f64,
    pub length: f64,
    pub fade: f64,
    pub reverse: bool,
    pub mono: bool,
    pub rate: u32,
}

fn render(src: &Path, dest: &Path, format: &str, req: &Request, duration: f64) -> Result<()> {
    let mut cmd = media_tools::command("ffmpeg");
    cmd.args([
        "-nostdin",
        "-v",
        "error",
        "-n",
        "-ss",
        &req.start.to_string(),
        "-i",
    ])
    .arg(src)
    .args([
        "-map",
        "0:a:0",
        "-map_metadata",
        "-1",
        "-map_chapters",
        "-1",
        "-vn",
    ]);
    let mut filters = Vec::new();
    if req.length > 0.0 {
        filters.push(format!("atrim=duration={duration}"));
    }
    if req.reverse {
        filters.push("areverse".to_owned());
    }
    if req.fade > 0.0 {
        let fade = req.fade.min(duration / 2.0);
        filters.push(format!(
            "afade=t=in:d={fade},afade=t=out:st={}:d={fade}",
            duration - fade
        ));
    }
    if !filters.is_empty() {
        cmd.args(["-af", &filters.join(",")]);
    }
    if req.mono {
        cmd.args(["-ac", "1"]);
    }
    if req.rate != 0 {
        cmd.args(["-ar", &req.rate.to_string()]);
    }
    if format == "mp3" {
        cmd.args(["-c:a", "libmp3lame", "-b:a", "256k"]);
    } else {
        cmd.args(["-c:a", "pcm_s24le"]);
    }
    let out = cmd.arg(dest).output()?;
    if !out.status.success() {
        return invalid(
            "Audio conversion failed. Check the source, output format and FFmpeg installation.",
        );
    }
    let check = media_tools::command("ffprobe")
        .args([
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "csv=p=0",
        ])
        .arg(dest)
        .output()?;
    let actual = String::from_utf8_lossy(&check.stdout)
        .trim()
        .parse::<f64>()
        .unwrap_or(0.0);
    if !check.status.success()
        || !actual.is_finite()
        || actual <= 0.0
        || (actual - duration).abs() > 0.5
    {
        return invalid("The exported audio duration could not be verified.");
    }
    Ok(())
}

pub fn build(files: Vec<FileRow>, req: Request) -> Result<String> {
    let root = Path::new(&req.destination).canonicalize()?;
    if !root.is_dir()
        || crate::is_protected_dir(&root)
        || req.name.trim().is_empty()
        || validate_name(&req.name).is_some()
        || req.ids.is_empty()
        || req.ids.len() > 500
        || !matches!(req.rate, 0 | 44100 | 48000)
        || [req.start, req.length, req.fade]
            .iter()
            .any(|v| !v.is_finite() || !(0.0..=86400.0).contains(v))
    {
        return invalid(
            "Check the destination, pack name, audio options and selection (1–500 files).",
        );
    }
    let formats: &[&str] = match req.format.as_str() {
        "source"
            if req.start == 0.0
                && req.length == 0.0
                && !req.reverse
                && req.fade == 0.0
                && !req.mono
                && req.rate == 0 =>
        {
            &["source"]
        }
        "mp3" => &["mp3"],
        "wav" => &["wav"],
        "both" => &["mp3", "wav"],
        _ => return invalid("Choose MP3 or WAV to apply audio edits."),
    };
    let output = root.join(if req.zip {
        format!("{}.zip", req.name)
    } else {
        req.name.clone()
    });
    if output.try_exists()? {
        return invalid("That pack already exists. Choose another name.");
    }
    let temp = tempfile::Builder::new()
        .prefix(".soryphase-")
        .tempdir_in(&root)?;
    let folder = temp.path().join(&req.name);
    fs::create_dir(&folder)?;
    let lookup: HashMap<_, _> = files.iter().map(|f| (f.id.as_str(), f)).collect();
    let mut manifest = String::new();
    let mut bytes = 0u64;
    let limit = u64::from(req.limit_mb) * 1024 * 1024;
    for (i, id) in req.ids.iter().enumerate() {
        let f = lookup
            .get(id.as_str())
            .ok_or_else(|| Error::Invalid("A selected file was removed.".into()))?;
        let src = Path::new(&f.path);
        if f.missing
            || !(f.kind == "audio" || (f.kind == "video" && req.format != "source"))
            || !src.symlink_metadata()?.is_file()
            || f.hash.as_deref() != Some(crate::hash_file(src)?.as_str())
        {
            return invalid("A source is missing or changed. Rescan before exporting.");
        }
        let seconds = if req.format != "source" && (f.duration_ms.is_none() || f.kind == "video") {
            let probe = media_tools::command("ffprobe")
                .args([
                    "-v",
                    "error",
                    "-select_streams",
                    "a:0",
                    "-show_entries",
                    "stream=duration",
                    "-of",
                    "csv=p=0",
                ])
                .arg(src)
                .output()?;
            String::from_utf8_lossy(&probe.stdout)
                .trim()
                .parse::<f64>()
                .unwrap_or(0.0)
        } else {
            f.duration_ms.unwrap_or_default() as f64 / 1000.0
        };
        let available = seconds - req.start;
        let duration = if req.length > 0.0 {
            req.length.min(available)
        } else {
            available
        };
        if req.format != "source"
            && (!duration.is_finite() || duration <= 0.0 || (req.reverse && duration > 600.0))
        {
            return invalid("Check the start time. Reversing is limited to ten minutes per clip.");
        }
        let number = format!("{:02}", i + 1);
        let base = req
            .template
            .replace("{n}", &number)
            .replace(
                "{bpm}",
                &f.bpm.map(|v| format!("{v} BPM")).unwrap_or_default(),
            )
            .replace("{key}", f.key.as_deref().unwrap_or(""))
            .replace(
                "{artist}",
                f.artist
                    .as_deref()
                    .or(f.tag_artist.as_deref())
                    .unwrap_or(""),
            )
            .replace(
                "{title}",
                f.final_title
                    .as_deref()
                    .or(f.title.as_deref())
                    .unwrap_or(&f.filename),
            );
        let base = clean_name(base.trim_matches([' ', '-']));
        for format in formats {
            let ext = if *format == "source" {
                f.ext.as_str()
            } else {
                format
            };
            let name = format!("{base}.{ext}");
            if validate_name(&name).is_some() || base.is_empty() {
                return invalid("Invalid output filename. Check the template.");
            }
            let dest = folder.join(&name);
            if dest.try_exists()? {
                return invalid("Duplicate output. Add {n} to the filename template.");
            }
            if *format == "source" {
                copy_verified(src, &dest)?;
            } else {
                render(src, &dest, format, &req, duration)?;
            }
            bytes += dest.metadata()?.len();
            manifest.push_str(&format!("{name}\r\n"));
        }
        if req.covers {
            if let Some(path) = &f.cover_path {
                let cover = Path::new(path);
                let ext = cover
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or_default()
                    .to_lowercase();
                if !matches!(ext.as_str(), "jpg" | "jpeg" | "webp" | "png")
                    || !cover.symlink_metadata()?.is_file()
                {
                    return invalid("Check the attached cover.");
                }
                let dest = folder.join(format!("{number} - Cover.{ext}"));
                copy_verified(cover, &dest)?;
                bytes += dest.metadata()?.len();
            }
        }
        if crate::hash_file(src)? != f.hash.as_deref().unwrap_or_default() {
            return invalid("The source changed during export.");
        }
    }
    for (name, text) in [
        ("Tracklist.txt", &manifest),
        ("Contact.txt", &req.contact),
        ("License.txt", &req.license),
    ] {
        if !text.trim().is_empty() {
            fs::write(folder.join(name), text)?;
            bytes += text.len() as u64;
        }
    }
    let staged = if req.zip {
        let archive = temp.path().join(format!("{}.zip", crate::new_id()));
        zip_folder(&folder, &archive)?;
        bytes = archive.metadata()?.len();
        archive
    } else {
        folder
    };
    if limit > 0 && bytes > limit {
        return invalid(
            "Pack exceeds the size limit. Choose MP3, shorten the clips or raise the limit.",
        );
    }
    publish_package(&staged, &output)?;
    Ok(crate::path_str(&output))
}
