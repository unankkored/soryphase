CREATE TABLE metadata_history (
 id INTEGER PRIMARY KEY, field TEXT NOT NULL, changed INTEGER NOT NULL, undone INTEGER
);
CREATE TABLE metadata_values (
 operation INTEGER NOT NULL REFERENCES metadata_history(id) ON DELETE CASCADE,
 song TEXT NOT NULL, old_value, new_value, old_source TEXT, new_source TEXT,
 PRIMARY KEY(operation,song)
);
ALTER TABLE tracks ADD COLUMN master_hash TEXT;
ALTER TABLE releases ADD COLUMN packaged_signature TEXT;
CREATE TRIGGER protect_preferred BEFORE UPDATE OF preferred_file_id ON tracks
WHEN NEW.master_hash IS NOT NULL AND OLD.preferred_file_id IS NOT NEW.preferred_file_id
BEGIN SELECT RAISE(ABORT,'Unlock the official master before changing the preferred file.'); END;
CREATE TRIGGER protect_master_group BEFORE UPDATE OF track_id ON files
WHEN OLD.track_id IS NOT NEW.track_id AND EXISTS(SELECT 1 FROM tracks WHERE id=OLD.track_id AND preferred_file_id=OLD.id AND master_hash IS NOT NULL)
BEGIN SELECT RAISE(ABORT,'Unlock the official master before moving it to another song.'); END;
CREATE TRIGGER protect_master_removal BEFORE DELETE ON files
WHEN EXISTS(SELECT 1 FROM tracks WHERE id=OLD.track_id AND preferred_file_id=OLD.id AND master_hash IS NOT NULL)
BEGIN SELECT RAISE(ABORT,'Unlock the official master before removing it from the library.'); END;
