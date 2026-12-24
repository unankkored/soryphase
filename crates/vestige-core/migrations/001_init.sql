-- VESTIGE schema v1: library foundation.
-- Logical tracks are separate from physical files; nothing keys on a file path except files.path itself.
-- All timestamps are unix milliseconds (UTC).

CREATE TABLE artists (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at INTEGER NOT NULL
);

-- A folder the user added to the library.
CREATE TABLE roots (
  id           TEXT PRIMARY KEY,
  path         TEXT NOT NULL UNIQUE,
  recursive    INTEGER NOT NULL DEFAULT 1,
  artist_id    TEXT REFERENCES artists(id) ON DELETE SET NULL,
  pinned       INTEGER NOT NULL DEFAULT 0,
  added_at     INTEGER NOT NULL,
  last_scan_at INTEGER
);

CREATE TABLE tracks (
  id         TEXT PRIMARY KEY,
  title      TEXT NOT NULL,
  artist_id  TEXT REFERENCES artists(id) ON DELETE SET NULL,
  status     TEXT,
  genre      TEXT,
  bpm        REAL,
  key        TEXT,
  notes      TEXT,
  rating     INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE files (
  id                TEXT PRIMARY KEY,
  track_id          TEXT REFERENCES tracks(id) ON DELETE SET NULL,
  root_id           TEXT REFERENCES roots(id) ON DELETE SET NULL,
  path              TEXT NOT NULL UNIQUE,
  dir               TEXT NOT NULL,
  filename          TEXT NOT NULL,
  original_path     TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  ext               TEXT NOT NULL,
  kind              TEXT NOT NULL,          -- audio | video | project | archive | artwork | text | midi
  size              INTEGER NOT NULL,
  mtime             INTEGER NOT NULL,
  ctime             INTEGER,
  hash              TEXT,                   -- blake3 of file contents
  duration_ms       INTEGER,
  sample_rate       INTEGER,
  bit_depth         INTEGER,
  channels          INTEGER,
  codec             TEXT,
  bitrate_kbps      INTEGER,
  tag_title         TEXT,
  tag_artist        TEXT,
  tag_album         TEXT,
  tag_genre         TEXT,
  tag_bpm           TEXT,
  tag_key           TEXT,
  has_embedded_art  INTEGER NOT NULL DEFAULT 0,
  peak_db           REAL,                   -- measured sample peak in dBFS, filled by waveform analysis
  probe_error       TEXT,
  missing           INTEGER NOT NULL DEFAULT 0,
  imported_at       INTEGER NOT NULL,
  scanned_at        INTEGER NOT NULL
);
CREATE INDEX idx_files_track ON files(track_id);
CREATE INDEX idx_files_root ON files(root_id);
CREATE INDEX idx_files_hash ON files(hash);
CREATE INDEX idx_files_dir ON files(dir);

CREATE TABLE tags (
  id   INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE
);
CREATE TABLE track_tags (
  track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  tag_id   INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (track_id, tag_id)
);

CREATE TABLE waveforms (
  file_id     TEXT PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
  file_hash   TEXT,
  peaks       BLOB NOT NULL,                -- u8 per bucket, 0..255
  computed_at INTEGER NOT NULL
);

CREATE TABLE scans (
  id            TEXT PRIMARY KEY,
  root_id       TEXT REFERENCES roots(id) ON DELETE CASCADE,
  started_at    INTEGER NOT NULL,
  finished_at   INTEGER,
  status        TEXT NOT NULL,              -- running | done | cancelled | failed
  files_seen    INTEGER NOT NULL DEFAULT 0,
  files_added   INTEGER NOT NULL DEFAULT 0,
  files_updated INTEGER NOT NULL DEFAULT 0,
  files_moved   INTEGER NOT NULL DEFAULT 0,
  files_missing INTEGER NOT NULL DEFAULT 0,
  files_deferred INTEGER NOT NULL DEFAULT 0,
  errors        TEXT NOT NULL DEFAULT '[]'  -- JSON array of {path, error}
);

-- File operation journal. Every filesystem change VESTIGE makes is written here BEFORE it happens.
CREATE TABLE op_batches (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL,                 -- rename | move | copy | mkdir | rename_dir
  label      TEXT NOT NULL,
  status     TEXT NOT NULL,                 -- pending | running | done | partial | interrupted | undone
  created_at INTEGER NOT NULL,
  finished_at INTEGER,
  undone_at  INTEGER
);
CREATE TABLE op_items (
  id       INTEGER PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES op_batches(id) ON DELETE CASCADE,
  seq      INTEGER NOT NULL,
  action   TEXT NOT NULL,                   -- move | move_dir | copy | mkdir
  src      TEXT NOT NULL,
  dst      TEXT NOT NULL,
  status   TEXT NOT NULL,                   -- pending | done | failed | undone
  error    TEXT
);
CREATE INDEX idx_op_items_batch ON op_items(batch_id, seq);

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
