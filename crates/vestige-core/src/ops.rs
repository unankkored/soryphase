//! Journaled file operations.
//!
//! Rules enforced here, for every operation VESTIGE performs on user files:
//!   * the operation is written to the journal before the filesystem is touched;
//!   * a destination that already exists is never overwritten;
//!   * copies go to a temporary name, are verified by hash, then renamed into place;
//!   * every completed step can be undone, and an interrupted batch can be resumed or rolled back.

use crate::error::invalid;
use crate::rename::validate_name;
use crate::{hash_file, is_protected_dir, is_within, new_id, now_ms, path_str, split_path, Error, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Action {
    Move,
    MoveDir,
    Copy,
    Mkdir,
}

impl Action {
    fn as_str(self) -> &'static str {
        match self {
            Action::Move => "move",
            Action::MoveDir => "move_dir",
            Action::Copy => "copy",
            Action::Mkdir => "mkdir",
        }
    }
    fn parse(s: &str) -> Result<Self> {
        Ok(match s {
            "move" => Action::Move,
            "move_dir" => Action::MoveDir,
            "copy" => Action::Copy,
            "mkdir" => Action::Mkdir,
            other => return invalid(format!("unknown journal action {other}")),
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpSpec {
    pub action: Action,
    pub src: String,
    pub dst: String,
}

/// One line of a dry-run preview. Nothing with a `problem` is ever executed.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlanItem {
    pub file_id: Option<String>,
    pub src: String,
    pub dst: String,
    pub old_name: String,
    pub new_name: String,
    pub changed: bool,
    pub problem: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ItemReport {
    pub seq: i64,
    pub action: String,
    pub src: String,
    pub dst: String,
    pub status: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct BatchReport {
    pub batch_id: String,
    pub status: String,
    pub done: usize,
    pub failed: usize,
    pub items: Vec<ItemReport>,
}

#[derive(Debug, Clone, Serialize)]
pub struct BatchInfo {
    pub id: String,
    pub kind: String,
    pub label: String,
    pub status: String,
    pub created_at: i64,
    pub undone_at: Option<i64>,
    pub items: i64,
    pub done: i64,
    pub failed: i64,
    pub pending: i64,
}

// ---------------------------------------------------------------- journal

pub fn create_batch(conn: &Connection, kind: &str, label: &str, specs: &[OpSpec]) -> Result<String> {
    if specs.is_empty() {
        return invalid("nothing to do");
    }
    let id = new_id();
    let tx = conn.unchecked_transaction()?;
    tx.execute("INSERT INTO op_batches (id, kind, label, status, created_at) VALUES (?1,?2,?3,'pending',?4)", params![id, kind, label, now_ms()])?;
    for (i, s) in specs.iter().enumerate() {
        tx.execute(
            "INSERT INTO op_items (batch_id, seq, action, src, dst, status) VALUES (?1,?2,?3,?4,?5,'pending')",
            params![id, i as i64, s.action.as_str(), s.src, s.dst],
        )?;
    }
    tx.commit()?;
    Ok(id)
}

pub fn run_batch(conn: &Connection, batch_id: &str) -> Result<BatchReport> {
    run_batch_until(conn, batch_id, None)
}

/// Runs pending items. `stop_after` abandons the batch mid-way exactly as a crash would
/// (journal left in the `running` state); it exists so recovery can be tested.
#[doc(hidden)]
pub fn run_batch_until(conn: &Connection, batch_id: &str, stop_after: Option<usize>) -> Result<BatchReport> {
    conn.execute("UPDATE op_batches SET status='running' WHERE id=?1", [batch_id])?;
    let pending: Vec<(i64, String, String, String)> = {
        let mut st = conn.prepare("SELECT id, action, src, dst FROM op_items WHERE batch_id=?1 AND status='pending' ORDER BY seq")?;
        let rows = st.query_map([batch_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    for (n, (item_id, action, src, dst)) in pending.into_iter().enumerate() {
        if stop_after == Some(n) {
            return report(conn, batch_id);
        }
        match Action::parse(&action).and_then(|a| perform(conn, a, &src, &dst)) {
            Ok(()) => conn.execute("UPDATE op_items SET status='done', error=NULL WHERE id=?1", [item_id])?,
            Err(e) => conn.execute("UPDATE op_items SET status='failed', error=?2 WHERE id=?1", params![item_id, e.to_string()])?,
        };
    }
    let failed: i64 = conn.query_row("SELECT count(*) FROM op_items WHERE batch_id=?1 AND status='failed'", [batch_id], |r| r.get(0))?;
    let status = if failed == 0 { "done" } else { "partial" };
    conn.execute("UPDATE op_batches SET status=?2, finished_at=?3 WHERE id=?1", params![batch_id, status, now_ms()])?;
    report(conn, batch_id)
}

/// Convenience: journal and run in one call.
pub fn execute(conn: &Connection, kind: &str, label: &str, specs: &[OpSpec]) -> Result<BatchReport> {
    let id = create_batch(conn, kind, label, specs)?;
    run_batch(conn, &id)
}

pub fn report(conn: &Connection, batch_id: &str) -> Result<BatchReport> {
    let status: String = conn
        .query_row("SELECT status FROM op_batches WHERE id=?1", [batch_id], |r| r.get(0))
        .optional()?
        .ok_or_else(|| Error::NotFound(format!("operation {batch_id}")))?;
    let mut st = conn.prepare("SELECT seq, action, src, dst, status, error FROM op_items WHERE batch_id=?1 ORDER BY seq")?;
    let items: Vec<ItemReport> = st
        .query_map([batch_id], |r| {
            Ok(ItemReport { seq: r.get(0)?, action: r.get(1)?, src: r.get(2)?, dst: r.get(3)?, status: r.get(4)?, error: r.get(5)? })
        })?
        .collect::<rusqlite::Result<_>>()?;
    Ok(BatchReport {
        batch_id: batch_id.to_string(),
        status,
        done: items.iter().filter(|i| i.status == "done").count(),
        failed: items.iter().filter(|i| i.status == "failed").count(),
        items,
    })
}

pub fn list_batches(conn: &Connection, limit: i64) -> Result<Vec<BatchInfo>> {
    let mut st = conn.prepare(
        "SELECT b.id, b.kind, b.label, b.status, b.created_at, b.undone_at,
                count(i.id), sum(i.status='done'), sum(i.status='failed'), sum(i.status='pending')
         FROM op_batches b LEFT JOIN op_items i ON i.batch_id=b.id
         GROUP BY b.id ORDER BY b.created_at DESC, b.rowid DESC LIMIT ?1",
    )?;
    let rows = st.query_map([limit], |r| {
        Ok(BatchInfo {
            id: r.get(0)?,
            kind: r.get(1)?,
            label: r.get(2)?,
            status: r.get(3)?,
            created_at: r.get(4)?,
            undone_at: r.get(5)?,
            items: r.get(6)?,
            done: r.get::<_, Option<i64>>(7)?.unwrap_or(0),
            failed: r.get::<_, Option<i64>>(8)?.unwrap_or(0),
            pending: r.get::<_, Option<i64>>(9)?.unwrap_or(0),
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Call once at startup, before anything else runs: any batch still marked as in flight was cut off
/// by a crash or power loss. Returns how many need the user's attention.
pub fn mark_interrupted(conn: &Connection) -> Result<usize> {
    Ok(conn.execute("UPDATE op_batches SET status='interrupted' WHERE status IN ('running','pending')", [])?)
}

/// Finish the remaining steps of an interrupted batch.
pub fn resume_batch(conn: &Connection, batch_id: &str) -> Result<BatchReport> {
    expect_status(conn, batch_id, &["interrupted"])?;
    run_batch(conn, batch_id)
}

/// Leave an interrupted batch exactly as it is on disk and stop asking about it.
pub fn dismiss_batch(conn: &Connection, batch_id: &str) -> Result<()> {
    expect_status(conn, batch_id, &["interrupted"])?;
    conn.execute("UPDATE op_batches SET status='partial', finished_at=?2 WHERE id=?1", params![batch_id, now_ms()])?;
    Ok(())
}

fn expect_status(conn: &Connection, batch_id: &str, allowed: &[&str]) -> Result<String> {
    let status: String = conn
        .query_row("SELECT status FROM op_batches WHERE id=?1", [batch_id], |r| r.get(0))
        .optional()?
        .ok_or_else(|| Error::NotFound(format!("operation {batch_id}")))?;
    if !allowed.contains(&status.as_str()) {
        return invalid(format!("this operation is '{status}' and cannot be changed that way"));
    }
    Ok(status)
}

/// Reverses every completed step, newest first. Steps that cannot be safely reversed are left alone and reported.
pub fn undo_batch(conn: &Connection, batch_id: &str) -> Result<BatchReport> {
    expect_status(conn, batch_id, &["done", "partial", "interrupted"])?;
    let done: Vec<(i64, String, String, String)> = {
        let mut st = conn.prepare("SELECT id, action, src, dst FROM op_items WHERE batch_id=?1 AND status='done' ORDER BY seq DESC")?;
        let rows = st.query_map([batch_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let mut stuck = 0;
    for (item_id, action, src, dst) in done {
        match Action::parse(&action).and_then(|a| revert(conn, a, &src, &dst)) {
            Ok(()) => conn.execute("UPDATE op_items SET status='undone', error=NULL WHERE id=?1", [item_id])?,
            Err(e) => {
                stuck += 1;
                conn.execute("UPDATE op_items SET error=?2 WHERE id=?1", params![item_id, format!("could not undo: {e}")])?
            }
        };
    }
    let status = if stuck == 0 { "undone" } else { "partial" };
    conn.execute("UPDATE op_batches SET status=?2, undone_at=?3 WHERE id=?1", params![batch_id, status, now_ms()])?;
    report(conn, batch_id)
}

pub fn redo_batch(conn: &Connection, batch_id: &str) -> Result<BatchReport> {
    expect_status(conn, batch_id, &["undone"])?;
    conn.execute("UPDATE op_items SET status='pending', error=NULL WHERE batch_id=?1 AND status='undone'", [batch_id])?;
    conn.execute("UPDATE op_batches SET undone_at=NULL WHERE id=?1", [batch_id])?;
    run_batch(conn, batch_id)
}

// ---------------------------------------------------------------- filesystem steps

fn exists(p: &Path) -> bool {
    p.symlink_metadata().is_ok()
}

/// On a case-insensitive filesystem `Track.wav` -> `track.wav` targets "itself"; that is a rename, not a collision.
fn case_only_change(src: &Path, dst: &Path) -> bool {
    src != dst && path_str(src).to_lowercase() == path_str(dst).to_lowercase()
}

fn check_destination(src: &Path, dst: &Path) -> Result<()> {
    if is_protected_dir(dst) {
        return invalid(format!("{} is a protected system location", dst.display()));
    }
    if exists(dst) && !case_only_change(src, dst) {
        let name = dst.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        return Err(Error::Conflict(format!("\"{name}\" already exists in the destination; nothing was overwritten")));
    }
    match dst.parent() {
        Some(parent) if parent.is_dir() => Ok(()),
        _ => invalid(format!("destination folder does not exist: {}", dst.parent().map(path_str).unwrap_or_default())),
    }
}

/// Copy to a temporary name, verify the bytes, then rename into place.
pub(crate) fn copy_verified(src: &Path, dst: &Path) -> Result<()> {
    let parent = dst.parent().ok_or_else(|| Error::Invalid("copy requires a destination folder".into()))?;
    let mut staged = tempfile::Builder::new().prefix(".vestige-copy-").suffix(".part").tempfile_in(parent)?;
    let mut source = fs::File::open(src)?;
    std::io::copy(&mut source, staged.as_file_mut())?;
    staged.as_file().sync_all()?;
    if hash_file(src)? != hash_file(staged.path())? {
        return Err(Error::Conflict("copy did not verify (contents differ from the source)".into()));
    }
    let copied = staged.persist_noclobber(dst).map_err(|e| e.error)?;
    copied.set_permissions(source.metadata()?.permissions())?;
    Ok(())
}

const ERROR_NOT_SAME_DEVICE: i32 = 17;

fn move_file(src: &Path, dst: &Path) -> Result<()> {
    match fs::rename(src, dst) {
        Ok(()) => Ok(()),
        Err(e) if e.raw_os_error() == Some(ERROR_NOT_SAME_DEVICE) => {
            // Different drive: verified copy first, and only then remove the source.
            copy_verified(src, dst)?;
            fs::remove_file(src)?;
            Ok(())
        }
        Err(e) => Err(e.into()),
    }
}

fn perform(conn: &Connection, action: Action, src: &str, dst: &str) -> Result<()> {
    let (s, d) = (Path::new(src), Path::new(dst));
    match action {
        Action::Move => {
            if !s.is_file() {
                return Err(Error::NotFound(format!("source file no longer exists: {src}")));
            }
            check_destination(s, d)?;
            move_file(s, d)?;
            db_move_file(conn, src, dst)
        }
        Action::MoveDir => {
            if !s.is_dir() {
                return Err(Error::NotFound(format!("folder no longer exists: {src}")));
            }
            if is_within(d, s) && !case_only_change(s, d) {
                return invalid("a folder cannot be moved into itself");
            }
            check_destination(s, d)?;
            fs::rename(s, d).map_err(|e| {
                if e.raw_os_error() == Some(ERROR_NOT_SAME_DEVICE) {
                    Error::Invalid("moving a folder to a different drive is not supported yet; move its files instead".into())
                } else {
                    e.into()
                }
            })?;
            db_move_dir(conn, src, dst)
        }
        Action::Copy => {
            if !s.is_file() {
                return Err(Error::NotFound(format!("source file no longer exists: {src}")));
            }
            check_destination(s, d)?;
            copy_verified(s, d)
        }
        Action::Mkdir => {
            check_destination(d, d)?;
            if exists(d) {
                return Err(Error::Conflict(format!("\"{}\" already exists", d.display())));
            }
            fs::create_dir(d)?;
            Ok(())
        }
    }
}

fn revert(conn: &Connection, action: Action, src: &str, dst: &str) -> Result<()> {
    let (s, d) = (Path::new(src), Path::new(dst));
    match action {
        Action::Move | Action::MoveDir => {
            if !exists(d) {
                return Err(Error::NotFound(format!("{dst} is no longer there")));
            }
            if exists(s) && !case_only_change(s, d) {
                return Err(Error::Conflict(format!("something else now exists at {src}")));
            }
            if let Some(parent) = s.parent() {
                fs::create_dir_all(parent)?;
            }
            if action == Action::Move {
                move_file(d, s)?;
                db_move_file(conn, dst, src)
            } else {
                fs::rename(d, s)?;
                db_move_dir(conn, dst, src)
            }
        }
        Action::Copy => {
            if !exists(d) {
                return Ok(()); // already gone
            }
            // Only remove the copy if it is still byte-identical to the original it was made from.
            if !s.is_file() || hash_file(s)? != hash_file(d)? {
                return Err(Error::Conflict("the copy has changed, or its original is gone, so it was kept".into()));
            }
            fs::remove_file(d)?;
            conn.execute("DELETE FROM files WHERE path=?1", [dst])?;
            conn.execute("DELETE FROM tracks WHERE id NOT IN (SELECT track_id FROM files WHERE track_id IS NOT NULL)", [])?;
            Ok(())
        }
        Action::Mkdir => {
            if !exists(d) {
                return Ok(());
            }
            fs::remove_dir(d).map_err(|_| Error::Conflict("the folder is no longer empty, so it was kept".into()))
        }
    }
}

// ---------------------------------------------------------------- index bookkeeping

fn root_for_path(conn: &Connection, path: &Path) -> Result<Option<String>> {
    let mut st = conn.prepare("SELECT id, path FROM roots")?;
    let roots: Vec<(String, String)> = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
    Ok(roots.into_iter().filter(|(_, p)| is_within(path, Path::new(p))).max_by_key(|(_, p)| p.len()).map(|(id, _)| id))
}

fn db_move_file(conn: &Connection, src: &str, dst: &str) -> Result<()> {
    let (dir, filename) = split_path(Path::new(dst));
    let root = root_for_path(conn, Path::new(dst))?;
    if src.to_lowercase() != dst.to_lowercase() {
        // Nothing exists on disk at dst (checked before the move), so any index row there is stale.
        conn.execute("DELETE FROM files WHERE path=?1", [dst])?;
    }
    conn.execute("UPDATE files SET path=?2, dir=?3, filename=?4, root_id=?5, missing=0 WHERE path=?1", params![src, dst, dir, filename, root])?;
    Ok(())
}

fn db_move_dir(conn: &Connection, src: &str, dst: &str) -> Result<()> {
    let prefix = format!("{}\\", src.trim_end_matches('\\'));
    let rows: Vec<(String, String)> = {
        let mut st = conn.prepare("SELECT id, path FROM files")?;
        let all = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        all.filter_map(|r| r.ok()).filter(|(_, p)| p.to_lowercase().starts_with(&prefix.to_lowercase())).collect()
    };
    let tx = conn.unchecked_transaction()?;
    for (id, path) in rows {
        let new_path = format!("{}\\{}", dst.trim_end_matches('\\'), &path[prefix.len()..]);
        let (dir, filename) = split_path(Path::new(&new_path));
        tx.execute("UPDATE files SET path=?2, dir=?3, filename=?4 WHERE id=?1", params![id, new_path, dir, filename])?;
    }
    let roots: Vec<(String, String)> = {
        let mut st = tx.prepare("SELECT id, path FROM roots")?;
        let all = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        all.filter_map(|r| r.ok()).collect()
    };
    for (id, path) in roots {
        if path.eq_ignore_ascii_case(src) {
            tx.execute("UPDATE roots SET path=?2 WHERE id=?1", params![id, dst])?;
        } else if path.to_lowercase().starts_with(&prefix.to_lowercase()) {
            let new_path = format!("{}\\{}", dst.trim_end_matches('\\'), &path[prefix.len()..]);
            tx.execute("UPDATE roots SET path=?2 WHERE id=?1", params![id, new_path])?;
        }
    }
    tx.commit()?;
    Ok(())
}

// ---------------------------------------------------------------- planning (dry runs)

fn file_path(conn: &Connection, file_id: &str) -> Result<(String, String)> {
    conn.query_row("SELECT path, filename FROM files WHERE id=?1", [file_id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?
        .ok_or_else(|| Error::NotFound(format!("file {file_id}")))
}

/// Dry run for moving or copying indexed files into `dest_dir`.
pub fn plan_transfer(conn: &Connection, file_ids: &[String], dest_dir: &str) -> Result<Vec<PlanItem>> {
    let dest = Path::new(dest_dir);
    let dest_problem = if !dest.is_dir() {
        Some("destination folder does not exist".to_string())
    } else if is_protected_dir(dest) {
        Some("destination is a protected system location".to_string())
    } else {
        None
    };
    let mut taken: HashSet<String> = HashSet::new();
    let mut out = Vec::with_capacity(file_ids.len());
    for id in file_ids {
        let (src, name) = file_path(conn, id)?;
        let dst = dest.join(&name);
        let dst_s = path_str(&dst);
        let same = src.to_lowercase() == dst_s.to_lowercase();
        let problem = if let Some(p) = &dest_problem {
            Some(p.clone())
        } else if !Path::new(&src).is_file() {
            Some("source file is missing".into())
        } else if same {
            Some("already in this folder".into())
        } else if exists(&dst) {
            Some("a file with this name already exists there".into())
        } else if !taken.insert(dst_s.to_lowercase()) {
            Some("another selected file has the same name".into())
        } else {
            None
        };
        out.push(PlanItem { file_id: Some(id.clone()), src, dst: dst_s, old_name: name.clone(), new_name: name, changed: !same, problem });
    }
    Ok(out)
}

/// Executes the clean lines of a previewed plan. Lines with a problem, or unchanged lines, are skipped.
pub fn apply_plan(conn: &Connection, action: Action, kind: &str, label: &str, plan: &[PlanItem]) -> Result<BatchReport> {
    let specs: Vec<OpSpec> = plan
        .iter()
        .filter(|p| p.problem.is_none() && p.changed)
        .map(|p| OpSpec { action, src: p.src.clone(), dst: p.dst.clone() })
        .collect();
    execute(conn, kind, label, &specs)
}

fn require_in_library(conn: &Connection, path: &Path) -> Result<()> {
    if root_for_path(conn, path)?.is_none() {
        return invalid(format!("{} is not inside a library folder", path.display()));
    }
    Ok(())
}

fn checked_name(name: &str) -> Result<String> {
    let name = name.trim().to_string();
    match validate_name(&name) {
        Some(problem) => invalid(problem),
        None => Ok(name),
    }
}

pub fn create_folder(conn: &Connection, parent: &str, name: &str) -> Result<BatchReport> {
    let name = checked_name(name)?;
    let parent_p = Path::new(parent);
    require_in_library(conn, parent_p)?;
    let dst = path_str(&parent_p.join(&name));
    execute(conn, "mkdir", &format!("Create folder \"{name}\""), &[OpSpec { action: Action::Mkdir, src: dst.clone(), dst }])
}

pub fn rename_folder(conn: &Connection, path: &str, new_name: &str) -> Result<BatchReport> {
    let new_name = checked_name(new_name)?;
    let p = Path::new(path);
    require_in_library(conn, p)?;
    let parent = p.parent().ok_or_else(|| Error::Invalid("a drive cannot be renamed".into()))?;
    let dst = path_str(&parent.join(&new_name));
    execute(conn, "rename_dir", &format!("Rename folder to \"{new_name}\""), &[OpSpec { action: Action::MoveDir, src: path.to_string(), dst }])
}

pub fn move_folder(conn: &Connection, path: &str, dest_parent: &str) -> Result<BatchReport> {
    let p = Path::new(path);
    require_in_library(conn, p)?;
    let name = p.file_name().ok_or_else(|| Error::Invalid("a drive cannot be moved".into()))?;
    let dst = path_str(&Path::new(dest_parent).join(name));
    execute(conn, "move_dir", &format!("Move folder \"{}\"", name.to_string_lossy()), &[OpSpec { action: Action::MoveDir, src: path.to_string(), dst }])
}
