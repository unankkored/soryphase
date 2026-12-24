//! VESTIGE core. Everything that touches the database or the filesystem lives here,
//! with no dependency on the desktop shell, so it can be tested against temporary directories.

pub mod autopilot;
pub mod audio_analysis;
pub mod artwork;
pub mod collections;
pub mod db;
pub mod distributors;
pub mod error;
pub mod filename_metadata;
pub mod library;
pub mod ops;
pub mod probe;
pub mod quick_release;
pub mod release_checks;
pub mod media_tools;
pub mod releases;
#[cfg(windows)]
pub mod packs;
pub mod recipes;
pub mod rename;
pub mod scan;
pub mod versions;
pub mod master;
pub mod video;
pub mod video_timeline;
pub mod waveform;
#[cfg(windows)]
pub mod watch;

pub use error::{Error, Result};
pub use rusqlite;

use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

pub fn path_str(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

/// Splits a path into (parent directory, file name) strings.
pub fn split_path(p: &Path) -> (String, String) {
    let dir = p.parent().map(path_str).unwrap_or_default();
    let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    (dir, name)
}

/// True when `child` is `parent` or lies beneath it. Comparison is case-insensitive, as on Windows.
pub fn is_within(child: &Path, parent: &Path) -> bool {
    let c = norm(child);
    let p = norm(parent);
    c == p || c.starts_with(&format!("{p}\\"))
}

fn norm(p: &Path) -> String {
    p.to_string_lossy().replace('/', "\\").trim_end_matches('\\').to_lowercase()
}

/// Directories VESTIGE refuses to index or write into.
pub fn is_protected_dir(p: &Path) -> bool {
    let n = norm(p);
    let stripped = n.trim_start_matches("\\\\?\\");
    let rest = match stripped.split_once(':') {
        Some((_, rest)) => rest,
        None => return false,
    };
    const BLOCKED: [&str; 5] = ["\\windows", "\\program files", "\\program files (x86)", "\\programdata", "\\$recycle.bin"];
    BLOCKED.iter().any(|b| rest == *b || rest.starts_with(&format!("{b}\\")))
}

pub fn to_path(s: &str) -> PathBuf {
    PathBuf::from(s)
}

/// Streaming blake3 of a file's contents.
pub fn hash_file(path: &Path) -> std::io::Result<String> {
    use std::io::Read;
    let mut f = std::fs::File::open(path)?;
    let mut hasher = blake3::Hasher::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hasher.finalize().to_hex().to_string())
}
