use super::{claim_scan, run_scan, AppState};
use std::{collections::HashMap, path::Path, sync::atomic::Ordering, thread, time::{Duration, Instant}};
use tauri::{AppHandle, Emitter, Manager};
use vestige_core::{db, watch::FolderWatch};

struct Watched {
    path: String,
    recursive: bool,
    watch: Option<FolderWatch>,
    due: Option<Instant>,
    retry: Instant,
    failed_attempts: u32,
}

pub fn start(app: AppHandle) {
    thread::spawn(move || {
        let state = app.state::<AppState>();
        let Ok(conn) = db::open(&state.db_path) else { return };
        let mut watched = HashMap::<String, Watched>::new();
        loop {
            if state.monitor_paused.load(Ordering::Relaxed) {
                watched.clear();
                thread::sleep(Duration::from_millis(400));
                continue;
            }
            let result = (|| {
                let mut statement = conn.prepare("SELECT id, path, recursive FROM roots WHERE watch=1")?;
                let rows = statement.query_map([], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, bool>(2)?))
                })?;
                rows.collect::<vestige_core::rusqlite::Result<Vec<_>>>()
            })();
            if let Ok(roots) = result {
                watched.retain(|id, entry| roots.iter().any(|(key, path, recursive)| {
                    key == id && path == &entry.path && *recursive == entry.recursive
                }));
                for (id, path, recursive) in roots {
                    if state.monitor_paused.load(Ordering::Relaxed) {
                        break;
                    }
                    let entry = watched.entry(id.clone()).or_insert_with(|| Watched {
                        path, recursive, watch: None, due: None, retry: Instant::now(), failed_attempts: 0,
                    });
                    let now = Instant::now();
                    if entry.retry <= now {
                        entry.retry = now + Duration::from_secs(3);
                        if entry.watch.is_some() && !Path::new(&entry.path).is_dir() {
                            entry.watch = None;
                            entry.due = None;
                        }
                        if entry.watch.is_none() {
                            match FolderWatch::open(Path::new(&entry.path), recursive) {
                                Ok(watch) => {
                                    entry.watch = Some(watch);
                                    entry.due = Some(now + Duration::from_secs(1));
                                    entry.failed_attempts = 0;
                                }
                                Err(error) if entry.failed_attempts == 0 => {
                                    let _ = app.emit("watch-error", format!("Watching {} paused: {error}. Retrying when the folder is available.", entry.path));
                                    entry.failed_attempts += 1;
                                }
                                Err(_) => {}
                            }
                        }
                    }
                    let Some(watch) = &entry.watch else { continue };
                    match watch.changed() {
                        Ok(true) => {
                            entry.due = Some(now + Duration::from_secs(1));
                            entry.failed_attempts = 0;
                        }
                        Ok(false) => {}
                        Err(_) => {
                            entry.watch = None;
                            entry.due = None;
                            continue;
                        }
                    }
                    if entry.due.is_some_and(|due| now >= due) {
                        if let Ok(cancel) = claim_scan(&state, &id) {
                            let outcome = run_scan(&app, id, cancel, true);
                            entry.due = None;
                            if let Some(summary) = outcome.summary {
                                if summary.status == "done" && (summary.deferred > 0 || !summary.errors.is_empty()) {
                                    if entry.failed_attempts < 4 {
                                        entry.failed_attempts += 1;
                                        entry.due = Some(Instant::now() + Duration::from_secs(2_u64.pow(entry.failed_attempts)));
                                    } else if !summary.errors.is_empty() {
                                        let _ = app.emit("watch-error", format!("{} files in {} could not be read. See History for details.", summary.errors.len(), entry.path));
                                    }
                                }
                            }
                        }
                    }
                }
            }
            thread::sleep(Duration::from_millis(400));
        }
    });
}
