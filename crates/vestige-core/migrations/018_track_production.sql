ALTER TABLE tracks ADD COLUMN lyrics TEXT;
ALTER TABLE tracks ADD COLUMN project_file_id TEXT REFERENCES files(id) ON DELETE SET NULL;
CREATE INDEX tracks_project_file ON tracks(project_file_id);
