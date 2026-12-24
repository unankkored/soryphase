//! Saved video compositions and verified local MP4 exports.

#[path="companion_media.rs"]
pub mod companion;
use crate::{error::invalid, is_protected_dir, new_id, now_ms, path_str, rename::{clean_name, validate_name}, scan::kind_for_ext, Error, Result};
use crate::video_timeline::{self, Timeline};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{path::Path, process::{Command, Output}, sync::atomic::{AtomicBool, Ordering}};


#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Source {
    #[default]
    None,
    Indexed { id: String },
    External { path: String },
}

#[derive(Clone, Default, Deserialize, Serialize)]
pub struct Links {
    pub track_id: Option<String>,
    pub file_id: Option<String>,
    pub release_id: Option<String>,
    pub collection_id: Option<String>,
}

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Aspect {
    #[default]
    Landscape,
    Portrait,
    Square,
}

impl Aspect {
    fn dimensions(self) -> (u32, u32) {
        match self {
            Self::Landscape => (1280, 720),
            Self::Portrait => (720, 1280),
            Self::Square => (720, 720),
        }
    }
}

#[derive(Default, Deserialize, Serialize)]
pub struct Draft {
    pub title: String,
    pub visual: Source,
    pub audio: Source,
    pub aspect: Aspect,
    pub fill: bool,
    pub audio_start: f64,
    pub duration: f64,
    pub mix_original: bool,
    pub links: Links,
    #[serde(default)]
    pub timeline: Timeline,
}

#[derive(Serialize)]
pub struct Template {
    pub id: String,
    pub name: String,
    pub draft: Draft,
}

#[derive(Serialize)]
pub struct Summary {
    pub id: String,
    pub title: String,
    pub links: Links,
}

#[derive(Serialize)]
pub struct Export {
    pub path: String,
    pub created_at: i64,
}

#[derive(Serialize)]
pub struct Project {
    pub id: String,
    pub draft: Draft,
    pub visual_path: Option<String>,
    pub audio_path: Option<String>,
    pub exports: Vec<Export>,
}

fn json_error(error: serde_json::Error) -> Error {
    Error::Invalid(error.to_string())
}

fn links_from(row: &rusqlite::Row<'_>, offset: usize) -> rusqlite::Result<Links> {
    Ok(Links { track_id: row.get(offset)?, file_id: row.get(offset + 1)?, release_id: row.get(offset + 2)?, collection_id: row.get(offset + 3)? })
}

pub fn list(conn: &Connection) -> Result<Vec<Summary>> {
    let mut st = conn.prepare("SELECT id,title,track_id,file_id,release_id,collection_id FROM video_projects ORDER BY updated_at DESC,id")?;
    let rows = st.query_map([], |r| Ok(Summary { id: r.get(0)?, title: r.get(1)?, links: links_from(r, 2)? }))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn resolved_path(conn: &Connection, source: &Source, kinds: &[&str]) -> Result<Option<String>> {
    let path = match source {
        Source::None => None,
        Source::External { path } => Some(path.clone()),
        Source::Indexed { id } => conn.query_row(
            "SELECT path FROM files WHERE id=?1 AND missing=0", [id], |r| r.get(0),
        ).optional()?,
    };
    Ok(path.filter(|path| {
        let path = Path::new(path);
        path.is_absolute() && !is_protected_dir(path) && path.is_file()
            && path.extension().and_then(|ext| ext.to_str()).and_then(|ext| kind_for_ext(&ext.to_ascii_lowercase())).is_some_and(|kind| kinds.contains(&kind))
    }))
}

pub fn get(conn: &Connection, id: &str) -> Result<Project> {
    let (serialized, links): (String, Links) = conn.query_row(
        "SELECT draft,track_id,file_id,release_id,collection_id FROM video_projects WHERE id=?1",
        [id], |r| Ok((r.get(0)?, links_from(r, 1)?)),
    ).optional()?.ok_or_else(|| Error::NotFound("video project".into()))?;
    let mut draft: Draft = serde_json::from_str(&serialized).map_err(json_error)?;
    draft.links = links;
    let visual_path = resolved_path(conn, &draft.visual, &["artwork", "video"])?;
    let audio_path = resolved_path(conn, &draft.audio, &["audio"])?;
    let mut st = conn.prepare("SELECT path, created_at FROM video_exports WHERE project_id=?1 ORDER BY created_at DESC")?;
    let rows = st.query_map([id], |r| Ok(Export { path: r.get(0)?, created_at: r.get(1)? }))?;
    Ok(Project { id: id.into(), draft, visual_path, audio_path, exports: rows.collect::<rusqlite::Result<_>>()? })
}

pub fn save(conn: &Connection, id: Option<&str>, mut draft: Draft) -> Result<Project> {
    draft.title = draft.title.trim().into();
    if draft.title.is_empty() || draft.title.chars().count() > 120 {
        return invalid("enter a video title of 1–120 characters");
    }
    validate_edit(&draft)?;
    let serialized = serde_json::to_string(&draft).map_err(json_error)?;
    let links = &draft.links;
    let key = id.map(str::to_string).unwrap_or_else(new_id);
    if id.is_some() && !conn.query_row("SELECT EXISTS(SELECT 1 FROM video_projects WHERE id=?1)", [&key], |r| r.get::<_, bool>(0))? {
        return Err(Error::NotFound("video project".into()));
    }
    conn.execute(
        "INSERT INTO video_projects (id,title,draft,track_id,file_id,release_id,collection_id,updated_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8)
         ON CONFLICT(id) DO UPDATE SET title=excluded.title,draft=excluded.draft,track_id=excluded.track_id,
         file_id=excluded.file_id,release_id=excluded.release_id,collection_id=excluded.collection_id,updated_at=excluded.updated_at",
        params![key, draft.title, serialized, links.track_id, links.file_id, links.release_id, links.collection_id, now_ms()],
    )?;
    get(conn, &key)
}

fn validate_edit(draft: &Draft) -> Result<()> {
    if !(0.1..=3600.0).contains(&draft.duration) || !(0.0..=86_400.0).contains(&draft.audio_start) {
        return invalid("set a valid audio start and a duration from 0.1 to 3600 seconds");
    }
    draft.timeline.validate(draft.duration)
}

pub fn save_template(conn: &Connection, name: &str, mut draft: Draft) -> Result<Template> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 80 || name.chars().any(char::is_control) {
        return invalid("enter a template name of 1–80 characters");
    }
    validate_edit(&draft)?;
    draft.title.clear();
    draft.timeline.layers.clear();
    if let Some(s) = &mut draft.timeline.studio { s.captions.clear(); }
    draft.visual = Source::None;
    draft.audio = Source::None;
    draft.links = Links::default();
    let id = new_id();
    let json = serde_json::to_string(&draft).map_err(json_error)?;
    if conn.execute("INSERT OR IGNORE INTO video_templates (id,name,draft) VALUES (?1,?2,?3)", params![id, name, json])? == 0 {
        return Err(Error::Conflict("a video template with this name already exists".into()));
    }
    Ok(Template { id, name: name.into(), draft })
}

pub fn templates(conn: &Connection) -> Result<Vec<Template>> {
    let mut st = conn.prepare("SELECT id,name,draft FROM video_templates ORDER BY name COLLATE NOCASE")?;
    let mut rows = st.query([])?;
    let mut templates = Vec::new();
    while let Some(row) = rows.next()? {
        let json: String = row.get(2)?;
        templates.push(Template { id: row.get(0)?, name: row.get(1)?, draft: serde_json::from_str(&json).map_err(json_error)? });
    }
    Ok(templates)
}

pub fn remove_template(conn: &Connection, id: &str) -> Result<()> {
    if conn.execute("DELETE FROM video_templates WHERE id=?1", [id])? == 0 {
        return Err(Error::NotFound("video template".into()));
    }
    Ok(())
}

pub fn remove(conn: &Connection, id: &str) -> Result<()> {
    if conn.execute("DELETE FROM video_projects WHERE id=?1", [id])? == 0 {
        return Err(Error::NotFound("video project".into()));
    }
    Ok(())
}

pub fn tool(name: &str) -> Command {
    crate::media_tools::command(name)
}

pub(crate) fn checked(command: &mut Command, tool: &str) -> Result<Output> {
    let output = command.output().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound { Error::Invalid(crate::media_tools::missing_message()) }
        else { e.into() }
    })?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let last = stderr.lines().rev().find(|line| !line.trim().is_empty()).unwrap_or("processing failed");
        return invalid(format!("{tool}: {last}"));
    }
    Ok(output)
}

fn check_cancel(cancel: &AtomicBool) -> Result<()> {
    if cancel.load(Ordering::Acquire) { return invalid("Render cancelled"); }
    Ok(())
}

// Capture to temporary files so neither pipe can block the cancellation loop.
fn run_child(command: &mut Command, name: &str, cancel: &AtomicBool) -> Result<Vec<u8>> {
    use std::io::{Read, Seek};
    check_cancel(cancel)?;
    let mut stdout = tempfile::tempfile()?;
    let mut stderr = tempfile::tempfile()?;
    let mut child = command.stdin(std::process::Stdio::null())
        .stdout(stdout.try_clone()?).stderr(stderr.try_clone()?).spawn()
        .map_err(|e| if e.kind()==std::io::ErrorKind::NotFound { Error::Invalid(crate::media_tools::missing_message()) } else { e.into() })?;
    let status = loop {
        if cancel.load(Ordering::Acquire) {
            let _ = child.kill();
            child.wait()?;
            return invalid("Render cancelled");
        }
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => std::thread::sleep(std::time::Duration::from_millis(35)),
            Err(error) => { let _ = child.kill(); let _ = child.wait(); return Err(error.into()); }
        }
    };
    if !status.success() {
        stderr.rewind()?;
        let mut buf=Vec::new();
        stderr.take(65536).read_to_end(&mut buf)?;
        let detail=String::from_utf8_lossy(&buf);
        return invalid(format!("{name}: {}",detail.lines().last().unwrap_or("processing failed")));
    }
    stdout.rewind()?;
    let mut bytes=Vec::new();
    stdout.read_to_end(&mut bytes)?;
    Ok(bytes)
}

fn probe(path: &Path, cancel: &AtomicBool) -> Result<Value> {
    let output = run_child(tool("ffprobe").args(["-v", "error", "-protocol_whitelist", "file,pipe", "-show_streams", "-show_format", "-of", "json"]).arg(path), "FFprobe", cancel)?;
    serde_json::from_slice(&output).map_err(json_error)
}

fn stream<'a>(info: &'a Value, kind: &str) -> Option<&'a Value> {
    info["streams"].as_array()?.iter().find(|stream| stream["codec_type"] == kind)
}

pub fn render(conn: &Connection, id: &str, destination: &Path) -> Result<Export> {
    render_as(conn, id, destination, None)
}

/// Render a different canvas without changing the saved composition or its links.
pub fn render_as(conn: &Connection, id: &str, destination: &Path, aspect: Option<Aspect>) -> Result<Export> {
    render_job(conn,id,destination,aspect,None,&AtomicBool::new(false))
}

pub fn render_job(conn:&Connection,id:&str,destination:&Path,aspect:Option<Aspect>,snapshot:Option<Draft>,cancel:&AtomicBool)->Result<Export>{
    check_cancel(cancel)?;
    let mut project = get(conn, id)?;
    if let Some(snapshot)=snapshot {
        if snapshot.title.trim().is_empty() || snapshot.title.chars().count()>120 {return invalid("invalid render title");}
        validate_edit(&snapshot)?;
        project.visual_path=resolved_path(conn,&snapshot.visual,&["artwork","video"])?;
        project.audio_path=resolved_path(conn,&snapshot.audio,&["audio"])?;
        project.draft=snapshot;
    }
    let suffix = match aspect {
        Some(canvas) => {
            project.draft.aspect = canvas;
            let (width, height) = canvas.dimensions();
            format!(" - {width}x{height}")
        }
        None => String::new(),
    };
    let visual = project.visual_path.ok_or_else(|| Error::Invalid("choose an available image or video".into()))?;
    let audio = project.audio_path.ok_or_else(|| Error::Invalid("choose available music".into()))?;
    let destination = destination.canonicalize()?;
    if !destination.is_dir() || is_protected_dir(&destination) {
        return invalid("choose a writable export folder");
    }
    let filename = format!("{}{suffix}.mp4", clean_name(&project.draft.title));
    if let Some(problem) = validate_name(&filename) { return invalid(problem); }
    let output = destination.join(filename);
    if output.symlink_metadata().is_ok() { return Err(Error::Conflict("a video with this name already exists in the folder".into())); }
    let draft = project.draft;
    validate_edit(&draft)?;
    let visual = Path::new(&visual);
    let audio = Path::new(&audio);
    let still = visual.extension().and_then(|ext| ext.to_str()).and_then(|ext| kind_for_ext(&ext.to_ascii_lowercase())) == Some("artwork");
    let visual_info = probe(visual,cancel)?;
    if stream(&visual_info, "video").is_none() { return invalid("the visual has no readable image or video stream"); }
    if !still && visual_info["format"]["duration"].as_str().and_then(|v| v.parse::<f64>().ok()).is_some_and(|length| draft.timeline.visual_start >= length) {
        return invalid("visual source start is after the end of the video");
    }
    let audio_info = probe(audio,cancel)?;
    if stream(&audio_info, "audio").is_none() { return invalid("the selected music has no readable audio stream"); }
    if audio_info["format"]["duration"].as_str().and_then(|v| v.parse::<f64>().ok()).is_some_and(|length| draft.audio_start >= length) {
        return invalid("audio start is after the end of the track");
    }
    if draft.mix_original && !still && stream(&visual_info, "audio").is_none() {
        return invalid("the source video has no audio to mix");
    }
    let staged = tempfile::Builder::new().prefix(".vestige-video-").suffix(".mp4").tempfile_in(&destination)?.into_temp_path();
    let (w, h) = draft.aspect.dimensions();
    let mut scale = if draft.fill {
        format!("scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},setsar=1")
    } else {
        format!("scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1")
    };
    let overlays = tempfile::Builder::new().prefix("vestige-timeline-").tempdir_in(&destination)?;
    let fallback = audio.file_stem().and_then(|name| name.to_str()).unwrap_or("");
    let (song, artist) = match &draft.audio {
        Source::Indexed { id } => conn.query_row(
            "SELECT coalesce(t.final_title,t.title,f.filename),coalesce(a.name,f.tag_artist,'')
             FROM files f LEFT JOIN tracks t ON t.id=f.track_id LEFT JOIN artists a ON a.id=t.artist_id WHERE f.id=?1",
            [id], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
        ).optional()?.unwrap_or_else(|| (fallback.into(), String::new())),
        _ => (fallback.into(), String::new()),
    };
    let studio = draft.timeline.studio.as_ref();
    let speed = studio.map_or(1.0, |s| s.speed);
    let fade = studio.map_or(0.0, |s| s.fade).min(draft.duration / 2.0);
    if !still && speed != 1.0 { scale = format!("setpts=(PTS-STARTPTS)/{speed},{scale}"); }
    scale.push_str(match studio.map(|s| s.look.as_str()) {
        Some("mono") => ",hue=s=0",
        Some("negative") => ",negate",
        Some("mirror") => ",hflip",
        Some("blur") => ",gblur=sigma=6",
        _ => "",
    });
    let mut layer_inputs=Vec::new();
    if !draft.timeline.layers.is_empty(){
        scale=format!("[0:v:0]{scale},fps=30[base0]");
        for (i,l) in draft.timeline.layers.iter().enumerate(){
            let path=resolved_path(conn,&Source::Indexed{id:l.id.clone()},&["artwork","video"])?
                .ok_or_else(||Error::Invalid(format!("Picture layer {} is missing.",i+1)))?;
            let is_image=Path::new(&path).extension().and_then(|x|x.to_str()).and_then(|x|kind_for_ext(&x.to_ascii_lowercase()))==Some("artwork");
            layer_inputs.push((path,is_image));
            let (input,next,width,height)=(i+2,i+1,(w as f64*l.size).round() as u32,(h as f64*l.size).round() as u32);
            let (start,end,alpha)=(l.start,l.end,l.opacity);
            let progress=format!("clip((t-{start})/({end}-{start}),0,1)");
            let x=format!("(W-w)*({}+({}-{})*{progress})",l.x,l.to_x,l.x);
            let y=format!("(H-h)*({}+({}-{})*{progress})",l.y,l.to_y,l.y);
            scale.push_str(&format!(";[{input}:v:0]scale={width}:{height}:force_original_aspect_ratio=decrease,setsar=1,format=rgba,colorchannelmixer=aa={alpha},setpts=PTS-STARTPTS+{start}/TB[layer{i}];[base{i}][layer{i}]overlay=x='{x}':y='{y}':enable='gte(t,{start})*lt(t,{end})'[base{next}]"));
        }
        scale.push_str(&format!(";[base{}]null",layer_inputs.len()));
    }
    let filters = video_timeline::text_filters(&draft.timeline, overlays.path(), [&song, &artist, &draft.title], draft.audio_start, draft.duration, (w,h))?;
    if !filters.is_empty() {
        scale.push_str(",fps=30,");
        scale.push_str(&filters.join(","));
    }
    let mut command = tool("ffmpeg");
    command.current_dir(overlays.path());
    command.args(["-nostdin", "-hide_banner", "-v", "error", "-y", "-protocol_whitelist", "file,pipe"]);
    if still { command.args(["-loop", "1", "-framerate", "30"]); }
    else { command.args(["-stream_loop", "-1", "-ss"]).arg(draft.timeline.visual_start.to_string()); }
    command.arg("-i").arg(visual).args(["-protocol_whitelist", "file,pipe", "-ss"]).arg(draft.audio_start.to_string()).arg("-i").arg(audio);
    if fade > 0.0 {
        scale.push_str(&format!(",fade=in:d={fade},fade=out:st={}:d={fade}", draft.duration - fade));
    }
    // Keep long lyric tracks out of the Windows command line.
    if !layer_inputs.is_empty(){
        for (path,image) in layer_inputs {
            command.args(["-protocol_whitelist","file,pipe"]);
            if image {command.args(["-loop","1","-framerate","30"]);}else{command.args(["-stream_loop","-1"]);}
            command.arg("-i").arg(path);
        }
        scale.push_str("[result]");
        if scale.len()>18000 {
            std::fs::write(overlays.path().join("video.filters"),scale)?;
            command.args(["-/filter_complex","video.filters"]);
        } else { command.args(["-filter_complex",&scale]); }
        command.args(["-map","[result]"]);
    } else {
    command.args(["-map", "0:v:0"]);
    if scale.len() > 18000 {
        std::fs::write(overlays.path().join("video.filters"), scale)?;
        command.args(["-/filter:v", "video.filters"]);
    } else {
        command.args(["-vf", &scale]);
    }
    }
    let music_length = draft.timeline.music_out.unwrap_or(draft.duration) - draft.timeline.music_at;
    let delay_ms = (draft.timeline.music_at * 1000.0).round() as u64;
    let gain = studio.map_or(1.0, |s| s.music);
    let background = studio.map_or(0.25, |s| s.background);
    let af = fade.min(music_length / 2.0);
    let fades = if af > 0.0 { format!(",afade=in:d={af},afade=out:st={}:d={af}", music_length - af) } else { String::new() };
    let music = format!("atrim=duration={music_length},asetpts=PTS-STARTPTS,volume={gain}{fades},adelay={delay_ms}:all=1,apad");
    if draft.mix_original && !still {
        let mix = format!("[0:a:0]atempo={speed},volume={background}[background];[1:a:0]{music}[music];[music][background]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=0.95:level=0:latency=1[a]");
        command.args(["-filter_complex", &mix, "-map", "[a]"]);
    } else {
        command.args(["-map", "1:a:0", "-af", &music]);
    }
    command.args(["-t", &draft.duration.to_string(), "-r", "30", "-c:v", "libx264", "-preset", "fast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart"]).arg(staged.as_ref() as &Path);
    run_child(&mut command, "FFmpeg", cancel)?;
    let info = probe(staged.as_ref(),cancel)?;
    let video = stream(&info, "video").filter(|video| video["codec_name"] == "h264" && video["width"] == w && video["height"] == h);
    let verified_duration = info["format"]["duration"].as_str().and_then(|v| v.parse::<f64>().ok());
    if video.is_none() || !stream(&info, "audio").is_some_and(|audio| audio["codec_name"] == "aac")
        || !verified_duration.is_some_and(|length| (length - draft.duration).abs() < 0.15)
    {
        return invalid("the rendered video did not pass stream and duration verification");
    }
    let tx = conn.unchecked_transaction()?;
    let created_at = now_ms();
    let path = path_str(&output);
    tx.execute(
        "INSERT INTO video_exports (id, project_id, path, created_at) VALUES (?1,?2,?3,?4)
         ON CONFLICT(project_id,path) DO UPDATE SET created_at=excluded.created_at",
        params![new_id(), id, path, created_at],
    )?;
    check_cancel(cancel)?;
    staged.persist_noclobber(&output).map_err(|e| e.error)?;
    tx.commit()?;
    Ok(Export { path, created_at })
}
