use crate::Result;
use rusqlite::Connection;
use std::path::Path;
use std::time::Duration;

/// Ordered migrations. Never edit a shipped entry; append a new one.
const MIGRATIONS: &[&str] = &[
    include_str!("../migrations/001_init.sql"),
    include_str!("../migrations/002_seed_artists.sql"),
    include_str!("../migrations/003_versions_inbox_autopilot.sql"),
    include_str!("../migrations/004_final_title.sql"),
    include_str!("../migrations/005_releases.sql"),
    include_str!("../migrations/006_track_artwork.sql"),
    include_str!("../migrations/007_cover_variants.sql"),
    include_str!("../migrations/008_collections.sql"),
    include_str!("../migrations/009_video_projects.sql"),
    include_str!("../migrations/010_release_distribution.sql"),
    include_str!("../migrations/011_distributor_profiles.sql"),
    include_str!("../migrations/012_video_templates.sql"),
    include_str!("../migrations/013_artwork_origin.sql"),
    include_str!("../migrations/014_favourites_and_exclusions.sql"),
    include_str!("../migrations/015_discord_outbox.sql"),
    include_str!("../migrations/016_file_rating.sql"),
    include_str!("../migrations/017_discord_media.sql"),
    include_str!("../migrations/018_track_production.sql"),
    include_str!("../migrations/019_codes_loudness_splits.sql"),
    include_str!("../migrations/020_date_made.sql"),
    include_str!("../migrations/021_activity.sql"),
    include_str!("../migrations/022_studio_safety.sql"),
    include_str!("../migrations/023_package_review.sql"),
];

pub fn open(path: &Path) -> Result<Connection> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let conn = Connection::open(path)?;
    configure(&conn)?;
    migrate(&conn)?;
    Ok(conn)
}

pub fn open_in_memory() -> Result<Connection> {
    let conn = Connection::open_in_memory()?;
    configure(&conn)?;
    migrate(&conn)?;
    Ok(conn)
}

fn configure(conn: &Connection) -> Result<()> {
    conn.busy_timeout(Duration::from_secs(15))?;
    conn.query_row("PRAGMA journal_mode=WAL", [], |_| Ok(()))?;
    conn.execute_batch("PRAGMA foreign_keys=ON; PRAGMA synchronous=NORMAL;")?;
    Ok(())
}

pub fn schema_version(conn: &Connection) -> Result<i64> {
    Ok(conn.query_row("PRAGMA user_version", [], |r| r.get(0))?)
}

fn migrate(conn: &Connection) -> Result<()> {
    let current = schema_version(conn)? as usize;
    for (i, sql) in MIGRATIONS.iter().enumerate().skip(current) {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(sql)?;
        tx.execute_batch(&format!("PRAGMA user_version={}", i + 1))?;
        tx.commit()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fresh_library_has_no_artists() {
        let c = open_in_memory().unwrap();
        assert_eq!(schema_version(&c).unwrap() as usize, MIGRATIONS.len());
        let n: i64 = c.query_row("SELECT count(*) FROM artists", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 0);
    }

    #[test]
    fn reopening_does_not_rerun_migrations() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("v.db");
        let original = open(&p).unwrap();
        crate::library::create_artist(&original, "Example Artist").unwrap();
        drop(original);
        let c = open(&p).unwrap();
        let n: i64 = c.query_row("SELECT count(*) FROM artists", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
    }

    #[test]
    fn upgrades_existing_tracks_without_resetting_metadata() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("existing.db");
        let old = Connection::open(&path).unwrap();
        for migration in &MIGRATIONS[..5] {
            old.execute_batch(migration).unwrap();
        }
        old.execute_batch(
            "INSERT INTO tracks (id, title, final_title, bpm, key, created_at, updated_at)
             VALUES ('track', 'Work in progress', 'Public title', 142, 'F# minor', 1, 1);
             PRAGMA user_version=5;",
        ).unwrap();
        drop(old);
        let upgraded = open(&path).unwrap();
        let track = upgraded.query_row(
            "SELECT title, final_title, bpm, key, cover_file_id, bpm_source FROM tracks WHERE id='track'",
            [], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, f64>(2)?,
                row.get::<_, String>(3)?, row.get::<_, Option<String>>(4)?, row.get::<_, Option<String>>(5)?)),
        ).unwrap();
        assert_eq!(track, ("Work in progress".into(), "Public title".into(), 142.0, "F# minor".into(), None, None));
    }
}
