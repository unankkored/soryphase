#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! Desktop shell. Commands here are thin: validation and all file/database work live in `vestige-core`.

use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};
use vestige_core::ops::{self, Action, BatchInfo, BatchReport, PlanItem};
use vestige_core::rename::{self, RenameSpec};
use vestige_core::rusqlite::Connection;
use vestige_core::{artwork, audio_analysis, autopilot, collections, db, distributors, library, releases, scan, versions, video, waveform, Error, Result};

mod quick_release_cmds;
mod snapshots;
#[cfg(windows)]
mod watching;
#[cfg(windows)]
mod tray;
#[cfg(windows)]
mod discord;
#[cfg(windows)]
mod discord_media;
#[cfg(windows)]
mod youtube;
#[cfg(windows)]
mod drive;
#[cfg(windows)]
mod file_drag;

struct AppState {
    db_path: PathBuf,
    conn: Mutex<Connection>,
    /// Cancel flags of running scans, keyed by library folder id.
    renders: Mutex<HashMap<String, Arc<AtomicBool>>>,
    scans: Mutex<HashMap<String, Arc<AtomicBool>>>,
    artwork_cache: Mutex<()>,
    audio_analysis: Mutex<()>,
    #[cfg(windows)]
    monitor_tray: AtomicBool,
    #[cfg(windows)]
    monitor_paused: AtomicBool,
}

impl AppState {
    fn db(&self) -> MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

fn allow_media(app: &AppHandle, dir: &str) {
    // Lets the built-in player stream files from this folder; nothing else on disk is exposed to the webview.
    let _ = app.asset_protocol_scope().allow_directory(dir, true);
}

#[derive(Serialize)]
struct Bootstrap {
    version: &'static str,
    data_dir: String,
    statuses: Vec<&'static str>,
    settings: HashMap<String, String>,
}

#[tauri::command(async)]
fn bootstrap(state: State<AppState>) -> Result<Bootstrap> {
    Ok(Bootstrap {
        version: env!("CARGO_PKG_VERSION"),
        data_dir: state.db_path.parent().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default(),
        statuses: library::STATUSES.to_vec(),
        settings: library::get_settings(&state.db())?,
    })
}

#[tauri::command(async)]
fn set_setting(app: AppHandle, state: State<AppState>, key: String, value: String) -> Result<()> {
    #[cfg(windows)]
    if key == tray::PAUSED {
        return set_monitor_paused(&app, &state, value == "on");
    }
    #[cfg(windows)]
    if key == tray::ENABLED {
        let icon = app.tray_by_id(tray::ID).ok_or_else(|| Error::Invalid("The Windows tray is unavailable".into()))?;
        icon.set_visible(value == "on").map_err(|_| Error::Invalid("The Windows tray icon could not be updated".into()))?;
        state.monitor_tray.store(value == "on", Ordering::Relaxed);
    }
    library::set_setting(&state.db(), &key, &value)
}

#[cfg(windows)]
fn set_monitor_paused(app: &AppHandle, state: &AppState, paused: bool) -> Result<()> {
    library::set_setting(&state.db(), tray::PAUSED, if paused { "on" } else { "off" })?;
    state.monitor_paused.store(paused, Ordering::Relaxed);
    tray::sync_pause(app, paused);
    Ok(())
}

// ---------------------------------------------------------------- library

#[tauri::command(async)]
fn list_files(state: State<AppState>) -> Result<Vec<library::FileRow>> {
    library::list_files(&state.db())
}

#[tauri::command(async)]
fn list_roots(state: State<AppState>) -> Result<Vec<library::Root>> {
    library::list_roots(&state.db())
}

#[tauri::command(async)]
fn add_root(app: AppHandle, state: State<AppState>, path: String, recursive: bool, allow_drive: bool) -> Result<String> {
    let id = library::add_root(&state.db(), &path, recursive, allow_drive)?;
    allow_media(&app, &path);
    Ok(id)
}

#[tauri::command(async)]
fn update_root(state: State<AppState>, id: String, recursive: bool, artist_id: Option<String>, pinned: bool) -> Result<()> {
    let conn = state.db();
    let watch = conn.query_row("SELECT watch FROM roots WHERE id=?1", [&id], |r| r.get(0))?;
    library::update_root(&conn, &id, recursive, artist_id.as_deref(), pinned, watch)
}

#[tauri::command(async)]
fn watch_root(state: State<AppState>, id: String, enabled: bool) -> Result<()> {
    if state.db().execute("UPDATE roots SET watch=?2 WHERE id=?1", vestige_core::rusqlite::params![id, enabled])? == 0 {
        return Err(Error::NotFound("library folder".into()));
    }
    Ok(())
}

#[tauri::command(async)]
fn remove_root(state: State<AppState>, id: String, remove_unused_artwork: Option<bool>) -> Result<usize> {
    if let Some(flag) = state.scans.lock().unwrap().get(&id) {
        flag.store(true, Ordering::Relaxed);
    }
    let _guard = state.artwork_cache.lock().unwrap();
    library::remove_root_with_artwork(&state.db(), &id, remove_unused_artwork.unwrap_or(false))
}

#[tauri::command(async)]
fn remove_from_library(state: State<AppState>, file_ids: Vec<String>) -> Result<usize> {
    library::remove_from_library(&state.db(), &file_ids)
}

#[tauri::command(async)]
fn list_subdirs(state: State<AppState>, path: String) -> Result<Vec<library::DirNode>> {
    library::list_subdirs(&state.db(), &path)
}

#[tauri::command(async)]
fn list_artists(state: State<AppState>) -> Result<Vec<library::Artist>> {
    library::list_artists(&state.db())
}

#[tauri::command(async)]
fn favourite_artist(state: State<AppState>, id: String, favourite: bool) -> Result<()> {
    library::favourite_artist(&state.db(), &id, favourite)
}

#[tauri::command(async)]
fn favourite_files(state: State<AppState>, ids: Vec<String>, favourite: bool) -> Result<()> {
    library::favourite_files(&state.db(), &ids, favourite)
}

#[tauri::command(async)]
fn rate_files(state: State<AppState>, ids: Vec<String>, rating: Option<i64>) -> Result<()> {
    library::rate_files(&state.db(), &ids, rating)
}

#[tauri::command(async)]
fn set_scan_exclusion(state: State<AppState>, root_id: String, relative: String, excluded: bool) -> Result<()> {
    library::set_scan_exclusion(&state.db(), &root_id, &relative, excluded)
}

#[tauri::command(async)]
fn create_artist(state: State<AppState>, name: String) -> Result<String> {
    library::create_artist(&state.db(), &name)
}

#[tauri::command(async)]
fn remove_artist(state: State<AppState>, id: String) -> Result<()> {
    library::remove_artist(&state.db(), &id)
}

#[tauri::command(async)]
fn update_tracks(state: State<AppState>, track_ids: Vec<String>, field: String, value: Value) -> Result<usize> {
    library::update_tracks(&state.db(), &track_ids, &field, &value)
}

#[tauri::command(async)]
fn add_tag(state: State<AppState>, track_ids: Vec<String>, name: String) -> Result<()> {
    library::add_tag(&state.db(), &track_ids, &name)
}

#[tauri::command(async)]
fn remove_tag(state: State<AppState>, track_ids: Vec<String>, name: String) -> Result<()> {
    library::remove_tag(&state.db(), &track_ids, &name)
}

#[tauri::command(async)]
fn list_scans(state: State<AppState>) -> Result<Vec<library::ScanRecord>> {
    library::list_scans(&state.db(), 50)
}

// ---------------------------------------------------------------- scanning (background, cancellable)

#[derive(Clone, Serialize)]
struct ScanFinished {
    root_id: String,
    background: bool,
    summary: Option<scan::ScanSummary>,
    error: Option<String>,
}

#[tauri::command(async)]
fn start_scan(app: AppHandle, root_id: String) -> Result<()> {
    let state = app.state::<AppState>();
    let cancel = claim_scan(&state, &root_id)?;
    std::thread::spawn(move || { run_scan(&app, root_id, cancel, false); });
    Ok(())
}

fn claim_scan(state: &AppState, root_id: &str) -> Result<Arc<AtomicBool>> {
    let cancel = Arc::new(AtomicBool::new(false));
    let mut scans = state.scans.lock().unwrap();
    if scans.contains_key(root_id) {
        return Err(Error::Conflict("this folder is already being scanned".into()));
    }
    scans.insert(root_id.into(), cancel.clone());
    Ok(cancel)
}

fn run_scan(app: &AppHandle, root_id: String, cancel: Arc<AtomicBool>, background: bool) -> ScanFinished {
    let state = app.state::<AppState>();
    let db_path = &state.db_path;
    // Own connection: the UI stays responsive while a long scan writes.
    let outcome = db::open(db_path).and_then(|conn| {
        let mut last = Instant::now() - Duration::from_secs(1);
        let mut summary = scan::scan_root(&conn, &root_id, &cancel, &mut |p| {
            if last.elapsed() >= Duration::from_millis(80) {
                last = Instant::now();
                let _ = app.emit("scan-progress", p.clone());
            }
        })?;
        if !cancel.load(Ordering::Relaxed) {
            #[cfg(windows)]
            if background && summary.status == "done" && summary.added_audio > 0 {
                for id in &summary.added_audio_ids {
                    if conn.execute("INSERT INTO studio_activity SELECT 'renders',id,date(imported_at/1000,'unixepoch','localtime') FROM files WHERE id=?1 ON CONFLICT DO NOTHING", [id]).is_err() {
                        let _ = app.emit("watch-error", "Could not record export activity.");
                        break;
                    }
                }
                if discord::enqueue_watch(&conn, &summary.scan_id, summary.added_audio).is_err() {
                    let _ = app.emit("watch-error", "Could not queue the Discord watch notification.");
                }
            }
            let _guard = state.artwork_cache.lock().unwrap();
            let directory = db_path.with_file_name("artwork");
            if let Err(error) = artwork::cache_embedded(&conn, &directory, Some(&root_id), &cancel) {
                summary.errors.push(scan::ScanIssue {
                    path: vestige_core::path_str(&directory),
                    error: format!("Embedded artwork could not be cached: {error}"),
                });
            }
            #[cfg(windows)]
            if background && summary.status == "done" && !cancel.load(Ordering::Relaxed)
                && discord::enqueue_watch_media(&conn, &summary.added_audio_ids).is_err() {
                let _ = app.emit("watch-error", "Could not queue Discord previews for newly indexed audio.");
            }
        }
        Ok(summary)
    });
    app.state::<AppState>().scans.lock().unwrap().remove(&root_id);
    let payload = match outcome {
        Ok(summary) => ScanFinished { root_id, background, summary: Some(summary), error: None },
        Err(e) => ScanFinished { root_id, background, summary: None, error: Some(e.to_string()) },
    };
    let _ = app.emit("scan-finished", payload.clone());
    payload
}

#[tauri::command(async)]
fn cancel_scan(state: State<AppState>, root_id: String) {
    if let Some(flag) = state.scans.lock().unwrap().get(&root_id) {
        flag.store(true, Ordering::Relaxed);
    }
}

#[tauri::command(async)]
fn active_scans(state: State<AppState>) -> Vec<String> {
    state.scans.lock().unwrap().keys().cloned().collect()
}

// ---------------------------------------------------------------- file operations (journaled)

#[tauri::command(async)]
fn rename_preview(state: State<AppState>, file_ids: Vec<String>, spec: RenameSpec) -> Result<Vec<PlanItem>> {
    rename::preview(&state.db(), &file_ids, &spec)
}

/// Re-derives the plan from the same inputs the preview used, so only what was shown can run.
#[tauri::command(async)]
fn rename_apply(state: State<AppState>, file_ids: Vec<String>, spec: RenameSpec) -> Result<BatchReport> {
    let conn = state.db();
    let plan = rename::preview(&conn, &file_ids, &spec)?;
    let n = plan.iter().filter(|p| p.problem.is_none() && p.changed).count();
    ops::apply_plan(&conn, Action::Move, "rename", &format!("Rename {n} file{}", if n == 1 { "" } else { "s" }), &plan)
}

#[tauri::command(async)]
fn transfer_preview(state: State<AppState>, file_ids: Vec<String>, dest_dir: String) -> Result<Vec<PlanItem>> {
    ops::plan_transfer(&state.db(), &file_ids, &dest_dir)
}

#[tauri::command(async)]
fn transfer_apply(app: AppHandle, state: State<AppState>, file_ids: Vec<String>, dest_dir: String, copy: bool) -> Result<BatchReport> {
    let conn = state.db();
    let plan = ops::plan_transfer(&conn, &file_ids, &dest_dir)?;
    let n = plan.iter().filter(|p| p.problem.is_none() && p.changed).count();
    let folder = std::path::Path::new(&dest_dir).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| dest_dir.clone());
    let (action, kind, verb) = if copy { (Action::Copy, "copy", "Copy") } else { (Action::Move, "move", "Move") };
    let report = ops::apply_plan(&conn, action, kind, &format!("{verb} {n} file{} to \"{folder}\"", if n == 1 { "" } else { "s" }), &plan)?;
    allow_media(&app, &dest_dir);
    Ok(report)
}

#[tauri::command(async)]
fn create_folder(state: State<AppState>, parent: String, name: String) -> Result<BatchReport> {
    ops::create_folder(&state.db(), &parent, &name)
}

#[tauri::command(async)]
fn rename_folder(state: State<AppState>, path: String, new_name: String) -> Result<BatchReport> {
    ops::rename_folder(&state.db(), &path, &new_name)
}

#[tauri::command(async)]
fn move_folder(state: State<AppState>, path: String, dest_parent: String) -> Result<BatchReport> {
    ops::move_folder(&state.db(), &path, &dest_parent)
}

#[tauri::command(async)]
fn list_batches(state: State<AppState>) -> Result<Vec<BatchInfo>> {
    ops::list_batches(&state.db(), 200)
}

#[tauri::command(async)]
fn batch_report(state: State<AppState>, batch_id: String) -> Result<BatchReport> {
    ops::report(&state.db(), &batch_id)
}

#[tauri::command(async)]
fn undo_batch(state: State<AppState>, batch_id: String) -> Result<BatchReport> {
    ops::undo_batch(&state.db(), &batch_id)
}

#[tauri::command(async)]
fn redo_batch(state: State<AppState>, batch_id: String) -> Result<BatchReport> {
    ops::redo_batch(&state.db(), &batch_id)
}

#[tauri::command(async)]
fn resume_batch(state: State<AppState>, batch_id: String) -> Result<BatchReport> {
    ops::resume_batch(&state.db(), &batch_id)
}

#[tauri::command(async)]
fn dismiss_batch(state: State<AppState>, batch_id: String) -> Result<()> {
    ops::dismiss_batch(&state.db(), &batch_id)
}

// ---------------------------------------------------------------- audio, shell

#[tauri::command(async)]
fn get_waveform(state: State<AppState>, file_id: String) -> Result<waveform::Waveform> {
    // Decoding a long file takes a moment; use a separate connection so other commands are not blocked.
    let conn = db::open(&state.db_path)?;
    waveform::get_or_compute(&conn, &file_id)
}

#[tauri::command(async)]
fn reveal(path: String) -> Result<()> {
    tauri_plugin_opener::reveal_item_in_dir(&path).map_err(|e| Error::Invalid(e.to_string()))
}

#[tauri::command]
fn open_fl_project(state: State<AppState>, file_id: String) -> Result<()> {
    use vestige_core::rusqlite::OptionalExtension;
    let path: Option<String> = state.db().query_row(
        "SELECT path FROM files WHERE id=?1 AND kind='project' AND lower(ext)='flp' AND missing=0",
        [&file_id],
        |row| row.get(0),
    ).optional()?;
    let path = path.map(PathBuf::from).filter(|path| path.is_file()
        && path.extension().and_then(|ext| ext.to_str()).is_some_and(|ext| ext.eq_ignore_ascii_case("flp")))
        .ok_or_else(|| Error::NotFound("FL Studio project. Rescan its folder if the file has moved".into()))?;
    tauri_plugin_opener::open_path(&path, None::<&str>).map_err(|err| Error::Invalid(err.to_string()))
}

#[tauri::command(async)]
fn latest_release() -> Result<String> {
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .user_agent("Soryphase-update-check")
        .build().map_err(|_|Error::Invalid("Could not initialise the update check.".into()))?;
    let response = client.get("https://api.github.com/repos/unankkored/soryphase/releases?per_page=30")
        .send().map_err(|_|Error::Invalid("Cannot reach GitHub. Check your connection.".into()))?;
    if !response.status().is_success() {
        return Err(Error::Invalid(format!("No public release available from GitHub ({}).",response.status())));
    }
    let releases: Vec<Value> = response.json().map_err(|_| Error::Invalid("Invalid GitHub release data.".into()))?;
    // Public betas are GitHub prereleases and do not appear at /releases/latest.
    releases.iter().filter(|r| r["draft"] != true)
        .filter_map(|r| r["tag_name"].as_str())
        .filter_map(|tag| {
            let parts = tag.trim_start_matches('v').split('.')
                .map(str::parse::<u32>).collect::<std::result::Result<Vec<_>, _>>().ok()?;
            (parts.len() == 3).then_some((parts, tag))
        })
        .max_by(|a,b| a.0.cmp(&b.0)).map(|(_,tag)| tag.to_owned())
        .ok_or_else(|| Error::Invalid("No public Soryphase version found.".into()))
}

#[tauri::command]
fn open_web_link(url: String) -> Result<()> {
    let url = tauri::Url::parse(&url).map_err(|_| Error::Invalid("Enter a valid link.".into()))?;
    if !matches!(url.scheme(), "http" | "https") || !url.has_host()
        || !url.username().is_empty() || url.password().is_some() {
        return Err(Error::Invalid("Only HTTP and HTTPS links can open in the browser.".into()));
    }
    tauri_plugin_opener::open_url(url.as_str(), None::<&str>).map_err(|err| Error::Invalid(err.to_string()))
}

#[tauri::command(async)]
fn apply_recipe(state:State<AppState>,steps:Vec<vestige_core::recipes::Step>,tracks:Vec<String>)->Result<usize>{
    vestige_core::recipes::apply(&state.db(),steps,tracks)
}

#[tauri::command(async)]
fn undo_recipe(state:State<AppState>)->Result<usize>{
    vestige_core::recipes::undo(&state.db())
}

#[tauri::command(async)]
fn analyse_library(state: State<AppState>) -> Result<autopilot::Plan> {
    autopilot::analyse(&state.db())
}

#[tauri::command(async)]
fn apply_suggestions(state: State<AppState>, approved: Vec<Value>) -> Result<autopilot::RunResult> {
    autopilot::apply_reviewed(&state.db(), &approved)
}

#[tauri::command(async)]
fn dismiss_suggestion(state: State<AppState>, id: String) -> Result<()> {
    autopilot::dismiss(&state.db(), &id)
}

#[tauri::command(async)]
fn last_autopilot_run(state: State<AppState>) -> Result<Option<Value>> {
    autopilot::last_run(&state.db())
}

#[tauri::command(async)]
fn undo_autopilot(state: State<AppState>, run_id: String) -> Result<()> {
    autopilot::undo_run(&state.db(), &run_id)
}

#[tauri::command(async)]
fn set_reviewed(state: State<AppState>, track_ids: Vec<String>, reviewed: bool) -> Result<()> {
    autopilot::set_reviewed(&state.db(), &track_ids, reviewed)
}

#[tauri::command(async)]
fn song_releases(state:State<AppState>,track:String)->Result<Vec<(String,String)>>{
    let conn=state.db();
    let mut q=conn.prepare("SELECT DISTINCT r.id,r.title FROM releases r JOIN release_tracks rt ON rt.release_id=r.id JOIN files f ON f.id=rt.file_id WHERE f.track_id=?1 ORDER BY r.title")?;
    let rows=q.query_map([track],|r|Ok((r.get(0)?,r.get(1)?)))?;
    Ok(rows.collect::<vestige_core::rusqlite::Result<_>>()?)
}
#[tauri::command(async)]
fn replay_metadata(state:State<AppState>, redo:bool, newer_than:i64)->Result<Option<String>>{
    library::replay_metadata(&state.db(),redo,newer_than)
}
#[tauri::command(async)]
fn lock_master(state: State<AppState>, file_id:String, locked:bool)->Result<()> {
    versions::lock_master(&state.db(),&file_id,locked)
}
#[tauri::command(async)]
fn snapshots(state:State<AppState>)->Result<Vec<String>>{ snapshots::list(&state.db_path) }
#[tauri::command(async)]
fn backup_now(state:State<AppState>)->Result<String>{ snapshots::create(&state.db(),&state.db_path) }
#[tauri::command(async)]
fn restore_backup(state:State<AppState>,name:String)->Result<()>{ snapshots::schedule(&state.db(),&state.db_path,&name) }
#[tauri::command]
async fn repair_files(state:State<'_,AppState>, directory:String, approved:Option<Vec<(String,String,String)>>)->Result<Vec<(String,String,String)>>{
    let db_path=state.db_path.clone();
    tauri::async_runtime::spawn_blocking(move||scan::repair_files(&db::open(&db_path)?,std::path::Path::new(&directory),approved.as_deref()))
        .await.map_err(|_|Error::Invalid("File search interrupted.".into()))?
}
#[tauri::command(async)]
fn group_versions(state: State<AppState>, file_ids: Vec<String>) -> Result<String> {
    versions::merge_files(&state.db(), &file_ids)
}

#[tauri::command(async)]
fn split_version(state: State<AppState>, file_id: String) -> Result<String> {
    versions::split_file(&state.db(), &file_id)
}

#[tauri::command(async)]
fn prefer_version(state: State<AppState>, file_id: String) -> Result<()> {
    versions::set_preferred(&state.db(), &file_id)
}

#[tauri::command(async)]
fn label_version(state: State<AppState>, file_id: String, label: String) -> Result<()> {
    versions::set_label(&state.db(), &file_id, &label)
}

#[tauri::command(async)]
fn import_cover(state: State<AppState>, request: tauri::ipc::Request<'_>) -> Result<String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(Error::Invalid("expected image bytes".into()));
    };
    let directory = state.db_path.with_file_name("artwork");
    artwork::import(&state.db(), &directory, bytes)
}

#[tauri::command(async)]
fn export_skin(destination:String, content:String) -> Result<()> {
    let doc:Value=serde_json::from_str(&content).map_err(|_|Error::Invalid("Invalid skin JSON.".into()))?;
    if doc["format"]!="soryskin" || doc["version"]!=1 || !doc["skin"].is_object() {
        return Err(Error::Invalid("Invalid skin format.".into()));
    }
    export_document(destination,content,true)
}

#[tauri::command(async)]
fn export_lyrics(destination: String, content: String) -> Result<()> {
    export_document(destination,content,false)
}

fn export_document(destination:String, content:String, skin:bool) -> Result<()> {
    use std::io::Write;
    let path = std::path::Path::new(&destination);
    let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase();
    let valid = if skin { ext=="soryskin" } else { matches!(ext.as_str(),"txt"|"lrc"|"srt") };
    if !valid || content.trim().is_empty()
        || content.len() > (if skin { 8_500_000 } else { 2_000_000 }) || content.contains('\0')
        || destination.chars().skip(2).any(|c| c == ':') {
        if skin { return Err(Error::Invalid("Choose a new .soryskin file under 8.5 MB.".into())); }
        return Err(Error::Invalid("Choose a new TXT, LRC or SRT file under 2 MB.".into()));
    }
    let parent = path.parent().filter(|p| path.is_absolute() && p.is_dir())
        .ok_or_else(|| Error::Invalid("Choose an existing folder.".into()))?;
    let mut tmp = tempfile::NamedTempFile::new_in(parent)?;
    tmp.write_all(content.as_bytes())?;
    tmp.as_file().sync_all()?;
    tmp.persist_noclobber(path).map_err(|_| Error::Conflict("Choose a writable folder and an unused filename.".into()))?;
    Ok(())
}

#[tauri::command(async)]
fn export_cover(request: tauri::ipc::Request<'_>) -> Result<()> {
    let tauri::ipc::InvokeBody::Raw(payload) = request.body() else {
        return Err(Error::Invalid("expected destination and image bytes".into()));
    };
    let delimiter = payload.iter().position(|byte| *byte == 0)
        .filter(|&offset| offset > 0 && offset <= 32_767)
        .ok_or_else(|| Error::Invalid("missing image export destination".into()))?;
    let path = std::str::from_utf8(&payload[..delimiter]).map_err(|_| Error::Invalid("invalid destination path".into()))?;
    artwork::export(std::path::Path::new(path), &payload[delimiter + 1..])
}

#[tauri::command(async)]
fn read_cover(state: State<AppState>, id: String) -> Result<tauri::ipc::Response> {
    Ok(tauri::ipc::Response::new(artwork::read(&state.db(), &id)?))
}

#[tauri::command(async)]
fn set_track_cover(state: State<AppState>, track_id: String, file_id: Option<String>) -> Result<()> {
    artwork::set_track_cover(&state.db(), &track_id, file_id.as_deref())
}

#[tauri::command(async)]
fn list_track_covers(state: State<AppState>, track_id: String) -> Result<Vec<artwork::CoverVariant>> {
    artwork::track_covers(&state.db(), &track_id)
}

#[tauri::command(async)]
fn remove_track_cover(state: State<AppState>, track_id: String, file_id: String) -> Result<()> {
    artwork::remove_track_cover(&state.db(), &track_id, &file_id)
}

#[tauri::command(async)]
fn cache_library_artwork(state: State<AppState>) -> Result<()> {
    let _guard = state.artwork_cache.lock().unwrap();
    let conn = db::open(&state.db_path)?;
    artwork::cache_embedded(&conn, &state.db_path.with_file_name("artwork"), None, &AtomicBool::new(false))
}

#[tauri::command(async)]
fn list_collections(state: State<AppState>) -> Result<Vec<collections::Collection>> {
    collections::list(&state.db())
}

#[tauri::command(async)]
fn save_collection(state: State<AppState>, id: Option<String>, name: String) -> Result<String> {
    collections::save(&state.db(), id.as_deref(), &name)
}

#[tauri::command(async)]
fn remove_collection(state: State<AppState>, id: String) -> Result<()> {
    collections::remove(&state.db(), &id)
}

#[tauri::command(async)]
fn set_collection_members(state: State<AppState>, id: String, track_ids: Vec<String>, added: bool) -> Result<()> {
    collections::set_members(&state.db(), &id, &track_ids, added)
}

fn allow_video_media(app: &AppHandle, project: &video::Project) {
    for path in project.visual_path.iter().chain(project.audio_path.iter()).chain(project.exports.iter().map(|export| &export.path)) {
        let _ = app.asset_protocol_scope().allow_file(path);
    }
}

#[tauri::command(async)]
fn list_videos(state: State<AppState>) -> Result<Vec<video::Summary>> {
    video::list(&state.db())
}

#[tauri::command(async)]
fn get_video(app: AppHandle, state: State<AppState>, id: String) -> Result<video::Project> {
    let project = video::get(&state.db(), &id)?;
    allow_video_media(&app, &project);
    Ok(project)
}

#[tauri::command(async)]
fn save_video(app: AppHandle, state: State<AppState>, id: Option<String>, draft: video::Draft) -> Result<video::Project> {
    let project = video::save(&state.db(), id.as_deref(), draft)?;
    allow_video_media(&app, &project);
    Ok(project)
}

#[tauri::command(async)]
fn remove_video(state: State<AppState>, id: String) -> Result<()> {
    video::remove(&state.db(), &id)
}

#[tauri::command(async)]
fn list_video_templates(state: State<AppState>) -> Result<Vec<video::Template>> {
    video::templates(&state.db())
}

#[tauri::command(async)]
fn save_video_template(state: State<AppState>, name: String, draft: video::Draft) -> Result<video::Template> {
    video::save_template(&state.db(), &name, draft)
}

#[tauri::command(async)]
fn remove_video_template(state: State<AppState>, id: String) -> Result<()> {
    video::remove_template(&state.db(), &id)
}

#[tauri::command]
fn cancel_render(state: State<AppState>, job_id:String)->bool {
    if let Some(flag)=state.renders.lock().unwrap().get(&job_id) {
        flag.store(true,Ordering::Release);
        return true;
    }
    false
}

#[tauri::command(async)]
fn studio_snapshot(state: State<AppState>,id:String,destination:String)->Result<String>{
    video::companion::snapshot(&db::open(&state.db_path)?,&id,&PathBuf::from(destination))
}

#[tauri::command]
async fn studio_recap(state: State<'_, AppState>,ids:Vec<String>,destination:String,movie:bool,job_id:String)->Result<String>{
    let flag=Arc::new(AtomicBool::new(false));
    {
        let mut jobs=state.renders.lock().unwrap();
        if !jobs.is_empty(){return Err(Error::Invalid("Another export is running. Try again when it finishes.".into()));}
        jobs.insert(job_id.clone(),flag.clone());
    }
    let db_path=state.db_path.clone();
    let out=tauri::async_runtime::spawn_blocking(move||video::companion::recap(&db::open(&db_path)?,ids,&PathBuf::from(destination),movie,&flag)).await;
    state.renders.lock().unwrap().remove(&job_id);
    out.map_err(|e|Error::Invalid(e.to_string()))?
}

#[tauri::command]
async fn render_video(app: AppHandle, state: State<'_, AppState>, id: String, destination: String, aspect: Option<video::Aspect>, job_id:Option<String>, snapshot:Option<video::Draft>) -> Result<video::Export> {
    let key=job_id.unwrap_or_else(vestige_core::new_id);
    let flag=Arc::new(AtomicBool::new(false));
    {
        let mut active=state.renders.lock().unwrap();
        if !active.is_empty(){return Err(Error::Invalid("Another video is rendering".into()));}
        active.insert(key.clone(),flag.clone());
    }
    let db_path = state.db_path.clone();
    let export = tauri::async_runtime::spawn_blocking(move || {
        let conn = db::open(&db_path)?;
        video::render_job(&conn, &id, std::path::Path::new(&destination), aspect, snapshot, &flag)
    }).await;
    state.renders.lock().unwrap().remove(&key);
    let export=export.map_err(|error| Error::Invalid(error.to_string()))??;
    let _ = app.asset_protocol_scope().allow_file(&export.path);
    Ok(export)
}

#[tauri::command(async)]
fn fill_filename_metadata(state: State<AppState>, file_id: String) -> Result<bool> {
    vestige_core::filename_metadata::fill(&state.db(), &file_id)
}

#[tauri::command(async)]
fn fill_bulk_metadata(state: State<AppState>, file_ids: Vec<String>) -> Result<vestige_core::filename_metadata::BulkFill> {
    vestige_core::filename_metadata::fill_bulk(&state.db(), &file_ids)
}

#[tauri::command]
async fn analyse_audio_metadata(app: AppHandle, file_ids: Vec<String>, field: Option<audio_analysis::Field>) -> Result<audio_analysis::Report> {
    #[derive(Clone, Serialize)]
    struct Progress { done: usize, total: usize }

    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let _job = state.audio_analysis.try_lock()
            .map_err(|_| Error::Conflict("Audio analysis is already running".into()))?;
        let conn = db::open(&state.db_path)?;
        audio_analysis::analyse(&conn, &file_ids, field, |done, total| {
            let _ = app.emit("audio-analysis-progress", Progress { done, total });
        })
    }).await.map_err(|error| Error::Invalid(error.to_string()))?
}

#[tauri::command(async)]
fn list_releases(state: State<AppState>) -> Result<Vec<releases::ReleaseSummary>> {
    releases::list(&state.db())
}

#[tauri::command(async)]
fn get_release(state: State<AppState>, id: String) -> Result<releases::Release> {
    releases::get(&state.db(), &id)
}

#[tauri::command(async)]
fn save_release(state: State<AppState>, id: Option<String>, draft: releases::Draft) -> Result<releases::Release> {
    releases::save(&state.db(), id.as_deref(), draft)
}

#[tauri::command(async)]
fn remove_release(state: State<AppState>, id: String) -> Result<()> {
    releases::remove(&state.db(), &id)
}

#[tauri::command(async)]
fn studio_activity(state: State<AppState>) -> Result<Vec<(String,String,String,String)>> {
    let db = state.db();
    let mut query = db.prepare("SELECT metric,subject,day,'' FROM studio_activity
      UNION ALL SELECT 'videos',p.id,date(v.created_at/1000,'unixepoch','localtime'),p.title
      FROM video_exports v JOIN video_projects p ON p.id=v.project_id")?;
    let rows = query.query_map([], |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?,row.get(3)?)))?;
    Ok(rows.collect::<vestige_core::rusqlite::Result<_>>()?)
}

#[tauri::command(async)]
fn build_pack(state: State<AppState>, request: vestige_core::packs::Request) -> Result<String> {
    let files = library::list_files(&state.db())?;
    vestige_core::packs::build(files, request)
}

#[tauri::command(async)]
fn package_release(state: State<AppState>, id: String, destination: String) -> Result<String> {
    #[cfg(windows)]
    {
        let conn = db::open(&state.db_path)?;
        let output = releases::package(&conn, &id, std::path::Path::new(&destination))?;
        Ok(vestige_core::path_str(&output))
    }
    #[cfg(not(windows))]
    {
        let _ = (state, id, destination);
        Err(Error::Invalid("release packaging is available on Windows".into()))
    }
}

/// Packaging with options (conversion for the chosen distributor, ZIP). Conversion runs FFmpeg, so this uses its own connection.
#[tauri::command(async)]
fn package_release_with(state: State<AppState>, id: String, destination: String, options: releases::PackageOptions) -> Result<releases::Packaged> {
    #[cfg(windows)]
    {
        let conn = db::open(&state.db_path)?;
        releases::package_with(&conn, &id, std::path::Path::new(&destination), options)
    }
    #[cfg(not(windows))]
    {
        let _ = (state, id, destination, options);
        Err(Error::Invalid("release packaging is available on Windows".into()))
    }
}

/// Read-only readiness report for a saved release, against its chosen distributor profile.
#[tauri::command(async)]
fn check_release(state: State<AppState>, id: String, assume_conversion: bool) -> Result<distributors::Report> {
    distributors::check(&state.db(), &id, assume_conversion)
}

#[tauri::command(async)]
fn list_distributors(state: State<AppState>) -> Result<Vec<distributors::Profile>> {
    distributors::list(&state.db())
}

#[tauri::command(async)]
fn save_distributor(state: State<AppState>, profile: distributors::Profile) -> Result<distributors::Profile> {
    distributors::save(&state.db(), profile)
}

/// Removes a user profile, or the user's edits to a built-in one.
#[tauri::command(async)]
fn remove_distributor(state: State<AppState>, id: String) -> Result<()> {
    distributors::remove(&state.db(), &id)
}

#[test]
fn lyrics_exports_are_new_text_files_only() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("夢.lrc").to_string_lossy().into_owned();
    let text = "[00:01.000]歌";
    export_lyrics(path.clone(), text.into()).unwrap();
    assert!(export_lyrics(path.clone(), "changed".into()).is_err());
    assert!(export_lyrics(format!("{path}.exe"), "test".into()).is_err());
    assert_eq!(std::fs::read_to_string(path).unwrap(), text);
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // VESTIGE_DATA_DIR overrides the data location (portable use, and testing against a scratch database).
            let data_dir = match std::env::var_os("VESTIGE_DATA_DIR") {
                Some(dir) => PathBuf::from(dir),
                None => app.path().app_data_dir()?,
            };
            let db_path = data_dir.join("vestige.db");
            let mut conn = db::open(&db_path)?;
            if let Err(e)=snapshots::startup(&mut conn,&db_path){
                library::set_setting(&conn,"backup.notice",&format!("Restore failed: {e}"))?;
            }
            let backup_path=db_path.clone();
            std::thread::spawn(move||loop {
                if let Err(e)=snapshots::automatic(&backup_path) {
                    if let Ok(c)=db::open(&backup_path) {let _=library::set_setting(&c,"backup.notice",&format!("Backup failed: {e}"));}
                }
                std::thread::sleep(Duration::from_secs(3600));
            });
            // Anything still marked as in flight was cut off by a crash; the UI offers recovery.
            ops::mark_interrupted(&conn)?;
            for root in library::list_roots(&conn)? {
                allow_media(app.handle(), &root.path);
            }
            allow_media(app.handle(), &vestige_core::path_str(&data_dir.join("artwork")));
            if let (Some(window), Some(icon)) = (app.get_webview_window("main"), app.default_window_icon()) {
                window.set_icon(icon.clone())?;
            }
            #[cfg(windows)]
            let (in_tray, paused) = {
                let settings = library::get_settings(&conn)?;
                (settings.get(tray::ENABLED).is_some_and(|value| value == "on"),
                 settings.get(tray::PAUSED).is_some_and(|value| value == "on"))
            };
            app.manage(AppState {
                db_path, conn: Mutex::new(conn), scans: Mutex::new(HashMap::new()), renders: Mutex::new(HashMap::new()), artwork_cache: Mutex::new(()),
                audio_analysis: Mutex::new(()),
                #[cfg(windows)]
                monitor_tray: AtomicBool::new(in_tray),
                #[cfg(windows)]
                monitor_paused: AtomicBool::new(paused),
            });
            #[cfg(windows)]
            {
                if let Some(window) = app.get_webview_window("main") {
                    file_drag::install(&window)?;
                }
                tray::install(app.handle(), in_tray, paused)?;
                app.manage(discord::DeliveryLock::default());
                discord::start(app.handle().clone());
                watching::start(app.handle().clone());
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            #[cfg(windows)]
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" && window.state::<AppState>().monitor_tray.load(Ordering::Relaxed)
                    && window.hide().is_ok() {
                    api.prevent_close();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            bootstrap,
            set_setting,
            discord::discord_status,
            discord::configure_discord,
            discord::remove_discord,
            discord::queue_discord,
            discord::queue_discord_media,
            discord::retry_discord,
            list_files,
            list_roots,
            add_root,
            update_root,
            watch_root,
            remove_root,
            remove_from_library,
            list_subdirs,
            list_artists,
            favourite_artist,
            favourite_files,
            rate_files,
            set_scan_exclusion,
            create_artist,
            remove_artist,
            update_tracks,
            add_tag,
            remove_tag,
            list_scans,
            start_scan,
            cancel_scan,
            active_scans,
            rename_preview,
            rename_apply,
            transfer_preview,
            transfer_apply,
            create_folder,
            rename_folder,
            move_folder,
            list_batches,
            batch_report,
            undo_batch,
            redo_batch,
            resume_batch,
            dismiss_batch,
            get_waveform,
            apply_recipe,
            undo_recipe,
            analyse_library,
            apply_suggestions,
            dismiss_suggestion,
            last_autopilot_run,
            undo_autopilot,
            set_reviewed,
            song_releases, replay_metadata, lock_master, snapshots, backup_now, restore_backup, repair_files,
            group_versions,
            split_version,
            prefer_version,
            label_version,
            import_cover,
            export_skin,
            export_lyrics,
            export_cover,
            read_cover,
            set_track_cover,
            list_track_covers,
            remove_track_cover,
            cache_library_artwork,
            list_collections,
            save_collection,
            remove_collection,
            set_collection_members,
            list_videos,
            get_video,
            save_video,
            remove_video,
            list_video_templates,
            save_video_template,
            remove_video_template,
            cancel_render,
            render_video, studio_snapshot, studio_recap,
            #[cfg(windows)]
            drive::upload_drive,
            #[cfg(windows)]
            drive::disconnect_drive,
            #[cfg(windows)]
            file_drag::drag_file_out,
            #[cfg(windows)]
            youtube::upload_youtube,
            #[cfg(windows)]
            youtube::connect_youtube,
            #[cfg(windows)]
            youtube::youtube_connection,
            #[cfg(windows)]
            youtube::youtube_oauth_bundled,
            #[cfg(windows)]
            youtube::disconnect_youtube,
            #[cfg(windows)]
            youtube::open_youtube_video,
            #[cfg(windows)]
            youtube::open_youtube_studio,
            fill_filename_metadata,
            fill_bulk_metadata,
            analyse_audio_metadata,
            list_releases,
            get_release,
            save_release,
            remove_release,
            studio_activity,
            build_pack,
            package_release,
            package_release_with,
            check_release,
            list_distributors,
            save_distributor,
            remove_distributor,
            quick_release_cmds::quick_release_start,
            quick_release_cmds::release_overview,
            quick_release_cmds::measure_loudness,
            quick_release_cmds::master_report,
            quick_release_cmds::ffmpeg_status,
            quick_release_cmds::install_ffmpeg,
            quick_release_cmds::archive_release,
            quick_release_cmds::release_splits_sheet,
            quick_release_cmds::artist_release_defaults,
            quick_release_cmds::save_artist_release_defaults,
            quick_release_cmds::remember_release_defaults,
            quick_release_cmds::open_distributor_page,
            reveal,
            open_fl_project,
            latest_release,
            open_web_link
        ])
        .run(tauri::generate_context!())
        .expect("failed to start VESTIGE");
}
