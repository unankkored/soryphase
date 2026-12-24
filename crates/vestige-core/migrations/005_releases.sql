CREATE TABLE releases (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('single', 'ep', 'album', 'mixtape', 'compilation')),
  artist_id TEXT REFERENCES artists(id) ON DELETE SET NULL,
  artwork_id TEXT REFERENCES files(id) ON DELETE SET NULL,
  genre TEXT NOT NULL DEFAULT '',
  release_date TEXT,
  notes TEXT NOT NULL DEFAULT '',
  credits TEXT NOT NULL DEFAULT '',
  copyright TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);

CREATE TABLE release_tracks (
  release_id TEXT NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position > 0),
  file_id TEXT REFERENCES files(id) ON DELETE SET NULL,
  default_title TEXT NOT NULL,
  title_override TEXT,
  PRIMARY KEY (release_id, position)
);

CREATE INDEX idx_release_tracks_file ON release_tracks(file_id);
