-- v3: several files per track (versions), an inbox of unreviewed tracks, watched folders, autopilot runs.

ALTER TABLE files ADD COLUMN version_label TEXT;            -- e.g. "MASTER v3", "DEMO"; user-editable
ALTER TABLE tracks ADD COLUMN preferred_file_id TEXT;       -- the version to play/release by default
ALTER TABLE tracks ADD COLUMN reviewed_at INTEGER;          -- NULL = still in the inbox
ALTER TABLE roots ADD COLUMN watch INTEGER NOT NULL DEFAULT 0;

-- Suggestions the user rejected, so they are not offered again.
CREATE TABLE dismissed_suggestions (
  key          TEXT PRIMARY KEY,
  dismissed_at INTEGER NOT NULL
);

-- Each autopilot / grouping run stores what it changed, so it can be reverted.
CREATE TABLE autopilot_runs (
  id         TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  summary    TEXT NOT NULL,
  snapshot   TEXT NOT NULL,   -- JSON: prior state of every track and file the run touched
  undone_at  INTEGER
);
