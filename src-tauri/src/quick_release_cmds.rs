//! Commands behind the one-step Release flow. All logic lives in `vestige_core::quick_release`.

use super::AppState;
use tauri::State;
use vestige_core::{distributors, quick_release::{self, ArtistDefaults}, releases::Release, Error, Result};

#[tauri::command(async)]
pub fn master_report(state: State<AppState>, file_id:String)->Result<vestige_core::master::Report>{
    let _guard=state.audio_analysis.lock().unwrap_or_else(|e|e.into_inner());
    vestige_core::master::analyse(&vestige_core::db::open(&state.db_path)?,file_id)
}

/// Builds and saves a draft for the given tracks, prefilled from the artist's saved defaults.
#[tauri::command(async)]
pub fn quick_release_start(state: State<AppState>, track_ids: Vec<String>) -> Result<Release> {
    quick_release::start(&state.db(), &track_ids)
}

/// Measures loudness with FFmpeg on its own connection, so the library stays responsive.
#[tauri::command(async)]
pub fn measure_loudness(state: State<AppState>, file_ids: Vec<String>) -> Result<usize> {
    let conn = vestige_core::db::open(&state.db_path)?;
    Ok(vestige_core::release_checks::measure_files(&conn, &file_ids)?.len())
}

/// Whether FFmpeg and FFprobe can be found, and whether the one-click install can work.
#[tauri::command(async)]
pub fn ffmpeg_status() -> vestige_core::media_tools::Status {
    vestige_core::media_tools::status()
}

/// Installs FFmpeg for this user with winget. Takes a minute or two on a normal connection.
#[tauri::command(async)]
pub fn install_ffmpeg() -> Result<vestige_core::media_tools::Status> {
    vestige_core::media_tools::install()
}

/// Writes one ZIP with everything needed to redo the release. Sources are only read.
#[tauri::command(async)]
pub fn archive_release(state: State<AppState>, id: String, destination: String) -> Result<vestige_core::releases::Archived> {
    #[cfg(windows)]
    {
        let conn = vestige_core::db::open(&state.db_path)?;
        vestige_core::releases::archive(&conn, &id, std::path::Path::new(&destination))
    }
    #[cfg(not(windows))]
    {
        let _ = (state, id, destination);
        Err(Error::Invalid("archiving is available on Windows".into()))
    }
}

/// The credits and splits as plain text, for copying to collaborators.
#[tauri::command(async)]
pub fn release_splits_sheet(state: State<AppState>, id: String) -> Result<String> {
    let release = vestige_core::releases::get(&state.db(), &id)?;
    Ok(vestige_core::releases::splits_sheet(&release.draft, release.artist.as_deref()))
}

/// Release-ready songs and release counts for Home.
#[tauri::command(async)]
pub fn release_overview(state: State<AppState>) -> Result<quick_release::Overview> {
    quick_release::overview(&state.db())
}

#[tauri::command(async)]
pub fn artist_release_defaults(state: State<AppState>, artist_id: String) -> Result<ArtistDefaults> {
    quick_release::defaults(&state.db(), &artist_id)
}

#[tauri::command(async)]
pub fn save_artist_release_defaults(state: State<AppState>, artist_id: String, defaults: ArtistDefaults) -> Result<ArtistDefaults> {
    quick_release::save_defaults(&state.db(), &artist_id, defaults)
}

/// Saves the release's reusable fields as its artist's defaults for next time.
#[tauri::command(async)]
pub fn remember_release_defaults(state: State<AppState>, release_id: String) -> Result<ArtistDefaults> {
    quick_release::remember(&state.db(), &release_id)
}

/// Opens a distributor's upload page (or its first source page) in the default browser.
/// Only https addresses stored in a distributor profile are opened, never one passed in from the webview.
#[tauri::command(async)]
pub fn open_distributor_page(state: State<AppState>, distributor: String) -> Result<String> {
    let profile = distributors::get(&state.db(), &distributor)?;
    let url = profile
        .upload_url
        .clone()
        .filter(|u| !u.trim().is_empty())
        .or_else(|| profile.sources.first().cloned())
        .ok_or_else(|| Error::Invalid(format!("No web address is saved for {}. Add one under Settings → Distributors.", profile.name)))?;
    if !url.starts_with("https://") {
        return Err(Error::Invalid("Only https links are opened".into()));
    }
    tauri_plugin_opener::open_url(&url, None::<&str>).map_err(|e| Error::Invalid(e.to_string()))?;
    Ok(url)
}
