ALTER TABLE files ADD COLUMN artwork_manually_imported INTEGER NOT NULL DEFAULT 0;

-- Preserve artwork with no surviving source information from earlier versions.
UPDATE files SET artwork_manually_imported=1
WHERE kind='artwork' AND root_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM files audio WHERE audio.embedded_cover_file_id=files.id);
