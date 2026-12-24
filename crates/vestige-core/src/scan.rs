//! Folder scanning. Strictly read-only on the filesystem: a scan never moves, renames or writes a user file.
//!
//! Incremental by design: a file whose size and modification time match the index is not re-read.
//! A file that vanished from one path and reappeared at another with identical contents is treated as moved.

use crate::probe::{probe_audio, AudioInfo};
use crate::{hash_file, new_id, now_ms, path_str, split_path, Error, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::UNIX_EPOCH;
use walkdir::WalkDir;

/// A file modified more recently than this is assumed to still be exporting and is left for the next scan.
pub const SETTLE_MS: i64 = 3000;

pub fn kind_for_ext(ext: &str) -> Option<&'static str> {
    Some(match ext {
        "wav" | "mp3" | "flac" | "aiff" | "aif" | "ogg" | "opus" | "m4a" | "aac" => "audio",
        "mp4" | "mov" | "mkv" | "webm" | "avi" => "video",
        "flp" => "project",
        "zip" => "archive",
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "tif" | "tiff" => "artwork",
        "txt" | "md" | "rtf" | "lrc" => "text",
        "mid" | "midi" => "midi",
        _ => return None,
    })
}

#[derive(Debug, Clone, Serialize)]
pub struct ScanProgress {
    pub root_id: String,
    pub phase: &'static str, // "walking" | "indexing"
    pub done: usize,
    pub total: usize,
    pub current: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ScanIssue {
    pub path: String,
    pub error: String,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct ScanSummary {
    pub scan_id: String,
    pub root_id: String,
    pub status: String,
    pub seen: usize,
    pub added: usize,
    pub added_audio: usize,
    #[serde(skip)]
    pub added_audio_ids: Vec<String>,
    pub updated: usize,
    pub unchanged: usize,
    pub moved: usize,
    pub missing: usize,
    /// Files skipped because they were still being written.
    pub deferred: usize,
    pub errors: Vec<ScanIssue>,
}

struct Entry {
    path: PathBuf,
    ext: String,
    kind: &'static str,
    size: i64,
    mtime: i64,
    ctime: Option<i64>,
}

struct Known {
    id: String,
    size: i64,
    mtime: i64,
    missing: bool,
    hash: Option<String>,
}

struct Analysed {
    entry: Entry,
    hash: String,
    info: Option<AudioInfo>,
    probe_error: Option<String>,
}

fn skip_dir(name: &str) -> bool {
    name.starts_with('.') || name.eq_ignore_ascii_case("$RECYCLE.BIN") || name.eq_ignore_ascii_case("System Volume Information") || name == "node_modules"
}

fn ms(t: std::io::Result<std::time::SystemTime>) -> Option<i64> {
    t.ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64)
}

fn walk(root: &Path, recursive: bool, exclusions: &[String], cancel: &AtomicBool, errors: &mut Vec<ScanIssue>) -> Vec<Entry> {
    let mut out = Vec::new();
    let depth = if recursive { 64 } else { 1 };
    // follow_links(false): symlinks and junction loops are never traversed.
    let it = WalkDir::new(root).follow_links(false).max_depth(depth).into_iter().filter_entry(|e| {
        e.depth() == 0 || !(e.file_type().is_dir()
            && (skip_dir(&e.file_name().to_string_lossy()) || crate::library::excluded_path(e.path(), root, exclusions)))
    });
    for item in it {
        if cancel.load(Ordering::Relaxed) {
            break;
        }
        let e = match item {
            Ok(e) => e,
            Err(err) => {
                errors.push(ScanIssue { path: err.path().map(path_str).unwrap_or_default(), error: err.to_string() });
                continue;
            }
        };
        if !e.file_type().is_file() {
            continue;
        }
        let ext = e.path().extension().map(|x| x.to_string_lossy().to_lowercase()).unwrap_or_default();
        let Some(kind) = kind_for_ext(&ext) else { continue };
        match e.metadata() {
            Ok(md) => out.push(Entry {
                path: e.path().to_path_buf(),
                ext,
                kind,
                size: md.len() as i64,
                mtime: ms(md.modified()).unwrap_or(0),
                ctime: ms(md.created()),
            }),
            Err(err) => errors.push(ScanIssue { path: path_str(e.path()), error: err.to_string() }),
        }
    }
    out
}

fn analyse(entry: Entry) -> std::result::Result<Analysed, (Entry, String)> {
    let hash = match hash_file(&entry.path) {
        Ok(h) => h,
        Err(e) => return Err((entry, format!("could not read file (locked or no permission): {e}"))),
    };
    let (info, probe_error) = if entry.kind == "audio" {
        match probe_audio(&entry.path) {
            Ok(i) => (Some(i), None),
            Err(e) => (None, Some(e)),
        }
    } else {
        (None, None)
    };
    Ok(Analysed { entry, hash, info, probe_error })
}

fn stem_title(path: &Path) -> String {
    let stem = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let t = stem.replace('_', " ");
    let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
    if t.is_empty() { stem } else { t }
}

fn insert_file(conn: &Connection, root_id: &str, root_artist: Option<&str>, a: &Analysed, now: i64) -> Result<Option<String>> {
    let (dir, filename) = split_path(&a.entry.path);
    let path = path_str(&a.entry.path);
    let info = a.info.clone().unwrap_or_default();
    let tx = conn.unchecked_transaction()?;

    let exists: Option<String> = tx.query_row("SELECT id FROM files WHERE path=?1", [&path], |r| r.get(0)).optional()?;
    if exists.is_some() {
        return Ok(None); // already indexed through an overlapping library folder
    }

    let track_id = if a.entry.kind == "audio" {
        let artist_id: Option<String> = match &info.tag_artist {
            Some(name) => tx.query_row("SELECT id FROM artists WHERE name=?1", [name], |r| r.get(0)).optional()?,
            None => None,
        };
        let artist_id = artist_id.or_else(|| root_artist.map(str::to_string));
        let id = new_id();
        let title = info.tag_title.clone().unwrap_or_else(|| stem_title(&a.entry.path));
        let tagged_bpm = info.tag_bpm.as_deref().and_then(|b| b.parse::<f64>().ok()).filter(|b| (20.0..=400.0).contains(b));
        let (named_bpm, named_key) = crate::filename_metadata::parse(&a.entry.path);
        let tagged_key = info.tag_key.as_deref().filter(|key| !key.trim().is_empty());
        let source = |tag, name| if tag { Some("tag") } else if name { Some("filename") } else { None };
        tx.execute(
            "INSERT INTO tracks (id, title, artist_id, genre, bpm, key, created_at, updated_at, bpm_source, key_source) VALUES (?1,?2,?3,?4,?5,?6,?7,?7,?8,?9)",
            params![id, title, artist_id, info.tag_genre, tagged_bpm.or(named_bpm), tagged_key.or(named_key.as_deref()), now,
                source(tagged_bpm.is_some(), named_bpm.is_some()), source(tagged_key.is_some(), named_key.is_some())],
        )?;
        Some(id)
    } else {
        None
    };

    let file_id = new_id();
    tx.execute(
        "INSERT INTO files (id, track_id, root_id, path, dir, filename, original_path, original_filename, ext, kind, size, mtime, ctime, hash,
            duration_ms, sample_rate, bit_depth, channels, codec, bitrate_kbps, tag_title, tag_artist, tag_album, tag_genre, tag_bpm, tag_key,
            has_embedded_art, probe_error, imported_at, scanned_at, embedded_art_checked)
         VALUES (?1,?2,?3,?4,?5,?6,?4,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24,?25,?26,?27,?27,NOT ?25)",
        params![
            file_id, track_id, root_id, path, dir, filename, a.entry.ext, a.entry.kind, a.entry.size, a.entry.mtime, a.entry.ctime, a.hash,
            info.duration_ms, info.sample_rate, info.bit_depth, info.channels, info.codec, info.bitrate_kbps,
            info.tag_title, info.tag_artist, info.tag_album, info.tag_genre, info.tag_bpm, info.tag_key,
            info.has_embedded_art, a.probe_error, now
        ],
    )?;
    tx.commit()?;
    Ok(Some(file_id))
}

fn update_file(conn: &Connection, id: &str, a: &Analysed, now: i64) -> Result<()> {
    let info = a.info.clone().unwrap_or_default();
    conn.execute(
        "UPDATE files SET size=?2, mtime=?3, hash=?4, duration_ms=?5, sample_rate=?6, bit_depth=?7, channels=?8, codec=?9, bitrate_kbps=?10,
            tag_title=?11, tag_artist=?12, tag_album=?13, tag_genre=?14, tag_bpm=?15, tag_key=?16, has_embedded_art=?17, probe_error=?18,
            peak_db=NULL, lufs=CASE WHEN hash=?4 THEN lufs END, true_peak_db=CASE WHEN hash=?4 THEN true_peak_db END,
            missing=0, scanned_at=?19, embedded_cover_file_id=NULL, embedded_art_checked=NOT ?17 WHERE id=?1",
        params![
            id, a.entry.size, a.entry.mtime, a.hash, info.duration_ms, info.sample_rate, info.bit_depth, info.channels, info.codec,
            info.bitrate_kbps, info.tag_title, info.tag_artist, info.tag_album, info.tag_genre, info.tag_bpm, info.tag_key,
            info.has_embedded_art, a.probe_error, now
        ],
    )?;
    conn.execute("DELETE FROM waveforms WHERE file_id=?1", [id])?;
    Ok(())
}

/// Scans one library folder. `progress` is called once per file; `cancel` is polled between files.
pub fn repair_files(conn:&Connection, directory:&Path, approved:Option<&[(String,String,String)]>)->Result<Vec<(String,String,String)>> {
    if !directory.is_absolute() || !directory.is_dir() || directory.parent().is_none()
        || directory.symlink_metadata()?.file_type().is_symlink() || crate::is_protected_dir(&directory.canonicalize()?) {
        return Err(Error::Invalid("Choose a local music folder.".into()));
    }
    let roots=crate::library::list_roots(conn)?;
    let canonical=directory.canonicalize()?;
    let root=roots.iter().find(|r|crate::is_within(directory,Path::new(&r.path)) &&
        Path::new(&r.path).canonicalize().is_ok_and(|p|canonical.starts_with(p)))
        .ok_or_else(||Error::Invalid("Choose a folder inside an existing library root.".into()))?;
    let mut missing:HashMap<(i64,String),Vec<(String,String,String)>>=HashMap::new();
    let mut query=conn.prepare("SELECT id,path,ext,size,hash FROM files WHERE missing=1 AND hash IS NOT NULL AND root_id IS NOT NULL")?;
    for row in query.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,i64>(3)?,r.get::<_,String>(4)?)))? {
        let (id,path,ext,size,hash)=row?;
        if !Path::new(&path).try_exists()? {missing.entry((size,ext)).or_default().push((id,path,hash));}
    }
    let mut found=Vec::new();
    let mut matches=HashMap::new();
    let mut errors=vec![];
    for e in walk(directory,true,&[],&AtomicBool::new(false),&mut errors) {
        let Some(options)=missing.get(&(e.size,e.ext)) else {continue};
        if crate::library::excluded_path(&e.path,Path::new(&root.path),&root.exclusions)
            || (!root.recursive && e.path.parent()!=Some(Path::new(&root.path)))
            || !e.path.canonicalize()?.starts_with(&canonical)
            || conn.query_row("SELECT EXISTS(SELECT 1 FROM files WHERE path=?1)",[path_str(&e.path)],|r|r.get::<_,bool>(0))? {continue;}
        let hash=hash_file(&e.path)?;
        let mut candidates=options.iter().filter(|(_,_,h)|h==&hash);
        if let Some((id,path,_))=candidates.next() {
            if candidates.next().is_some(){continue;}
            *matches.entry(id.clone()).or_insert(0)+=1;
            found.push(((id.clone(),path.clone(),path_str(&e.path)),hash,e.mtime));
        }
    }
    if !errors.is_empty(){return Err(Error::Invalid(format!("Cannot inspect {}. Choose a readable subfolder.",errors[0].path)));}
    found.retain(|((id,_,_),_,_)|matches[id]==1);
    found.sort_by(|a,b|a.0.cmp(&b.0));
    let preview:Vec<_>=found.iter().map(|x|x.0.clone()).collect();
    if let Some(approved)=approved {
        if approved!=preview.as_slice(){return Err(Error::Conflict("Matches changed. Search again.".into()));}
        let tx=conn.unchecked_transaction()?;
        for ((id,before,after),hash,mtime) in found {
            let (dir,name)=split_path(Path::new(&after));
            if Path::new(&before).try_exists()? || tx.execute("UPDATE files SET path=?1,dir=?2,filename=?3,root_id=?4,mtime=?5,missing=0 WHERE id=?6 AND path=?7 AND hash=?8 AND missing=1",
                params![after,dir,name,root.id,mtime,id,before,hash])?!=1 {return Err(Error::Conflict("File changed. Search again.".into()));}
        }
        tx.commit()?;
    }
    Ok(preview)
}

pub fn scan_root(conn: &Connection, root_id: &str, cancel: &AtomicBool, progress: &mut dyn FnMut(&ScanProgress)) -> Result<ScanSummary> {
    let (root_path, recursive, root_artist): (String, bool, Option<String>) = conn
        .query_row("SELECT path, recursive, artist_id FROM roots WHERE id=?1", [root_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .optional()?
        .ok_or_else(|| Error::NotFound(format!("library folder {root_id}")))?;
    let root = PathBuf::from(&root_path);

    let mut sum = ScanSummary { scan_id: new_id(), root_id: root_id.to_string(), status: "running".into(), ..Default::default() };
    let started = now_ms();
    conn.execute("INSERT INTO scans (id, root_id, started_at, status) VALUES (?1,?2,?3,'running')", params![sum.scan_id, root_id, started])?;

    let result = scan_inner(conn, root_id, &root, recursive, root_artist.as_deref(), cancel, progress, &mut sum);
    sum.status = match &result {
        Err(_) => "failed".into(),
        Ok(()) if cancel.load(Ordering::Relaxed) => "cancelled".into(),
        Ok(()) => "done".into(),
    };
    if let Err(e) = &result {
        sum.errors.push(ScanIssue { path: root_path.clone(), error: e.to_string() });
    }
    let finished = now_ms();
    conn.execute(
        "UPDATE scans SET finished_at=?2, status=?3, files_seen=?4, files_added=?5, files_updated=?6, files_moved=?7, files_missing=?8, files_deferred=?9, errors=?10 WHERE id=?1",
        params![
            sum.scan_id, finished, sum.status, sum.seen as i64, sum.added as i64, sum.updated as i64, sum.moved as i64, sum.missing as i64,
            sum.deferred as i64, serde_json::to_string(&sum.errors).unwrap_or_else(|_| "[]".into())
        ],
    )?;
    if sum.status == "done" {
        conn.execute("UPDATE roots SET last_scan_at=?2 WHERE id=?1", params![root_id, finished])?;
    }
    result.map(|_| sum)
}

#[allow(clippy::too_many_arguments)]
fn scan_inner(
    conn: &Connection,
    root_id: &str,
    root: &Path,
    recursive: bool,
    root_artist: Option<&str>,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(&ScanProgress),
    sum: &mut ScanSummary,
) -> Result<()> {
    if !root.is_dir() {
        // Disconnected drive or deleted folder: report it, but do not flag every file as missing.
        return Err(Error::NotFound(format!("folder is not reachable: {}", root.display())));
    }

    progress(&ScanProgress { root_id: root_id.into(), phase: "walking", done: 0, total: 0, current: path_str(root) });
    let exclusions = crate::library::scan_exclusions(conn)?.remove(root_id).unwrap_or_default();
    let entries = walk(root, recursive, &exclusions, cancel, &mut sum.errors);
    sum.seen = entries.len();

    let mut known: HashMap<String, Known> = HashMap::new();
    {
        let mut st = conn.prepare("SELECT id, path, size, mtime, missing, hash FROM files WHERE root_id=?1")?;
        let rows = st.query_map([root_id], |r| {
            Ok((r.get::<_, String>(1)?, Known { id: r.get(0)?, size: r.get(2)?, mtime: r.get(3)?, missing: r.get(4)?, hash: r.get(5)? }))
        })?;
        for row in rows {
            let (p, k) = row?;
            known.insert(p, k);
        }
    }

    let total = entries.len();
    let mut seen_paths: HashSet<String> = HashSet::with_capacity(total);
    let mut fresh: Vec<Analysed> = Vec::new();

    for (i, entry) in entries.into_iter().enumerate() {
        if cancel.load(Ordering::Relaxed) {
            break;
        }
        let path = path_str(&entry.path);
        progress(&ScanProgress { root_id: root_id.into(), phase: "indexing", done: i, total, current: path.clone() });
        seen_paths.insert(path.clone());

        let prior = known.get(&path);
        if let Some(k) = prior {
            if k.size == entry.size && k.mtime == entry.mtime {
                if k.missing {
                    conn.execute("UPDATE files SET missing=0 WHERE id=?1", [&k.id])?;
                }
                sum.unchanged += 1;
                continue;
            }
        }
        if now_ms() - entry.mtime < SETTLE_MS {
            sum.deferred += 1;
            continue;
        }
        let size_before = entry.size;
        match analyse(entry) {
            Err((entry, error)) => sum.errors.push(ScanIssue { path: path_str(&entry.path), error }),
            Ok(a) => {
                // If the file grew while we were reading it, it is still being exported.
                let size_after = std::fs::metadata(&a.entry.path).map(|m| m.len() as i64).unwrap_or(-1);
                if size_after != size_before {
                    sum.deferred += 1;
                    continue;
                }
                match prior {
                    Some(k) => {
                        update_file(conn, &k.id, &a, now_ms())?;
                        sum.updated += 1;
                    }
                    None => fresh.push(a),
                }
            }
        }
    }

    let cancelled = cancel.load(Ordering::Relaxed);

    // Indexed files that were not seen on disk. Only trustworthy after a complete walk.
    let mut gone: HashMap<String, Vec<String>> = HashMap::new(); // hash -> file ids
    let mut gone_ids: Vec<String> = Vec::new();
    if !cancelled {
        for (path, k) in &known {
            if !seen_paths.contains(path) {
                // A file under a subfolder is out of scope when the root is scanned non-recursively.
                if (!recursive && Path::new(path).parent() != Some(root))
                    || crate::library::excluded_path(Path::new(path), root, &exclusions) {
                    continue;
                }
                gone_ids.push(k.id.clone());
                if let Some(h) = &k.hash {
                    gone.entry(h.clone()).or_default().push(k.id.clone());
                }
            }
        }
    }

    let mut relinked: HashSet<String> = HashSet::new();
    for a in &fresh {
        let now = now_ms();
        let moved_from = gone.get_mut(&a.hash).and_then(|ids| ids.pop());
        if let Some(id) = moved_from {
            let (dir, filename) = split_path(&a.entry.path);
            conn.execute(
                "UPDATE files SET path=?2, dir=?3, filename=?4, mtime=?5, missing=0, scanned_at=?6 WHERE id=?1",
                params![id, path_str(&a.entry.path), dir, filename, a.entry.mtime, now],
            )?;
            relinked.insert(id);
            sum.moved += 1;
        } else if let Some(id) = insert_file(conn, root_id, root_artist, a, now)? {
            sum.added += 1;
            if a.entry.kind == "audio" {
                sum.added_audio += 1;
                sum.added_audio_ids.push(id);
            }
        } else {
            sum.unchanged += 1;
        }
    }

    for id in gone_ids {
        if !relinked.contains(&id) {
            conn.execute("UPDATE files SET missing=1 WHERE id=?1", [&id])?;
            sum.missing += 1;
        }
    }
    Ok(())
}
