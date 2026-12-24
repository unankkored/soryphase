-- A song keeps its ISRC once the distributor has issued it, so later releases reuse it.
ALTER TABLE tracks ADD COLUMN isrc TEXT;
-- Integrated loudness and true peak, measured with FFmpeg's EBU R128 filter.
ALTER TABLE files ADD COLUMN lufs REAL;
ALTER TABLE files ADD COLUMN true_peak_db REAL;
-- Who did what on a release and their share, as a JSON list.
ALTER TABLE releases ADD COLUMN splits TEXT NOT NULL DEFAULT '[]';

UPDATE tracks SET isrc = (
  SELECT rt.isrc FROM release_tracks rt JOIN files f ON f.id = rt.file_id
  WHERE f.track_id = tracks.id AND rt.isrc IS NOT NULL AND trim(rt.isrc) <> ''
  ORDER BY rt.rowid DESC LIMIT 1
);
