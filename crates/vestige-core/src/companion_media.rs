use super::*;
use std::{fs, path::PathBuf};

fn source(conn: &Connection, id: &str, project: bool) -> Result<(PathBuf, String)> {
    let (name, hash, kind): (String, Option<String>, String) = conn.query_row(
        "SELECT path,hash,kind FROM files WHERE id=?1 AND missing=0",
        [id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    let path = PathBuf::from(name);
    if !(kind == "audio"
        || (project
            && kind == "project"
            && path
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("flp"))))
        || !path.is_absolute()
        || !fs::symlink_metadata(&path)?.is_file()
        || is_protected_dir(&path.canonicalize()?)
    {
        return invalid("Choose an available audio file or FL Studio project.");
    }
    Ok((
        path,
        hash.ok_or_else(|| Error::Invalid("Rescan this file before exporting.".into()))?,
    ))
}
fn folder(destination: &Path) -> Result<PathBuf> {
    let dir = destination.canonicalize()?;
    if !dir.is_dir() || is_protected_dir(&dir) {
        return invalid("Choose a writable export folder.");
    }
    Ok(dir)
}

pub fn snapshot(conn: &Connection, id: &str, destination: &Path) -> Result<String> {
    let (path, hash) = source(conn, id, true)?;
    let dir = folder(destination)?;
    let output = dir.join(format!(
        "{} - {}.{}",
        path.file_stem().unwrap().to_string_lossy(),
        now_ms(),
        path.extension().unwrap_or_default().to_string_lossy()
    ));
    let mut staged = tempfile::NamedTempFile::new_in(dir)?;
    std::io::copy(&mut fs::File::open(&path)?, staged.as_file_mut())?;
    staged.as_file().sync_all()?;
    if crate::hash_file(staged.path())? != hash {
        return invalid("Source changed. Rescan before saving a snapshot.");
    }
    staged.persist_noclobber(&output).map_err(|e| e.error)?;
    Ok(path_str(&output))
}

pub fn recap(
    conn: &Connection,
    ids: Vec<String>,
    destination: &Path,
    movie: bool,
    cancel: &AtomicBool,
) -> Result<String> {
    if ids.is_empty() || ids.len() > 12 {
        return invalid("Choose between one and twelve excerpts.");
    }
    let dir = folder(destination)?;
    let ext = if movie { "mp4" } else { "wav" };
    let output = dir.join(format!("Soryphase - {}.{ext}", now_ms()));
    let staged = tempfile::Builder::new()
        .suffix(&format!(".{ext}"))
        .tempfile_in(dir)?
        .into_temp_path();
    let mut command = tool("ffmpeg");
    command.args(["-nostdin", "-v", "error", "-y"]);
    let mut graph = String::new();
    let mut remaining = 60.;
    for (i, id) in ids.iter().enumerate() {
        let (path, _) = source(conn, id, false)?;
        let info = probe(&path, cancel)?;
        let duration = info["format"]["duration"]
            .as_str()
            .and_then(|d| d.parse::<f64>().ok())
            .unwrap_or_default();
        if stream(&info, "audio").is_none() || !duration.is_finite() || duration < 0.5 {
            return invalid("Each clip needs at least half a second of readable audio.");
        }
        let length = duration.min(remaining / (ids.len() - i) as f64);
        remaining -= length;
        let start = (duration - length) * 0.35;
        command
            .args([
                "-protocol_whitelist",
                "file,pipe",
                "-ss",
                &start.to_string(),
                "-t",
                &length.to_string(),
                "-i",
            ])
            .arg(path);
        graph.push_str(&format!("[{i}:a:0]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS,afade=t=in:d=0.12,afade=t=out:st={}:d=0.2[c{i}];",length-0.2));
    }
    for i in 0..ids.len() {
        graph.push_str(&format!("[c{i}]"));
    }
    graph.push_str(&format!("concat=n={}:v=0:a=1", ids.len()));
    if movie {
        graph.push_str(",asplit=2[a][w];[w]showwaves=s=1280x720:mode=cline:rate=30:colors=0xbba5fa|0x81dacc,format=yuv420p[v]");
    } else {
        graph.push_str("[a]");
    }
    command.args(["-filter_complex", &graph, "-map", "[a]"]);
    if movie {
        command.args([
            "-map",
            "[v]",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-c:a",
            "aac",
            "-movflags",
            "+faststart",
        ]);
    }
    command.args(["-map_metadata", "-1"]).arg(&staged);
    run_child(&mut command, "FFmpeg", cancel)?;
    let info = probe(&staged, cancel)?;
    if stream(&info, "audio").is_none() || movie && stream(&info, "video").is_none() {
        return invalid("Recap could not be verified.");
    }
    check_cancel(cancel)?;
    staged.persist_noclobber(&output).map_err(|e| e.error)?;
    Ok(path_str(&output))
}
