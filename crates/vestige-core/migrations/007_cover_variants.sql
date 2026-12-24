ALTER TABLE files ADD COLUMN embedded_cover_file_id TEXT REFERENCES files(id) ON DELETE SET NULL;
ALTER TABLE files ADD COLUMN embedded_art_checked INTEGER NOT NULL DEFAULT 0;

CREATE TABLE track_covers (
  track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (track_id, file_id)
);

CREATE INDEX idx_track_covers_file ON track_covers(file_id);
CREATE INDEX idx_embedded_art_pending ON files(root_id, id)
  WHERE kind='audio' AND missing=0 AND embedded_art_checked=0;

INSERT INTO track_covers (track_id, file_id, added_at)
SELECT id, cover_file_id, updated_at FROM tracks WHERE cover_file_id IS NOT NULL;
