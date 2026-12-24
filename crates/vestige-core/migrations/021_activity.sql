-- One observation per entity and local day. A first import is never treated as a new render.
CREATE TABLE studio_activity (
  metric TEXT NOT NULL, subject TEXT NOT NULL, day TEXT NOT NULL,
  PRIMARY KEY(metric,subject,day)
);
CREATE TRIGGER studio_finish AFTER UPDATE OF status ON tracks
WHEN NEW.status='final' AND OLD.status IS NOT 'final'
BEGIN
  INSERT INTO studio_activity VALUES ('finished',NEW.id,date('now','localtime')) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER studio_edit AFTER UPDATE OF hash ON files
WHEN OLD.hash IS NOT NULL AND NEW.hash IS NOT NULL AND OLD.hash<>NEW.hash
 AND (NEW.kind='audio' OR lower(NEW.ext)='flp')
BEGIN
  INSERT INTO studio_activity VALUES (CASE WHEN NEW.kind='audio' THEN 'renders' ELSE 'worked' END,
    NEW.id,date(NEW.mtime/1000,'unixepoch','localtime')) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER studio_remove_file AFTER DELETE ON files
BEGIN
  DELETE FROM studio_activity WHERE subject=OLD.id AND metric IN ('worked','renders')
    AND coalesce((SELECT value FROM settings WHERE key='home.retain'),'off') <> 'on';
  DELETE FROM settings WHERE key LIKE 'listen.%.' || OLD.id AND coalesce((SELECT value FROM settings WHERE key='home.retain'),'off') <> 'on';
END;
CREATE TRIGGER studio_remove_song AFTER DELETE ON tracks
BEGIN
  DELETE FROM studio_activity WHERE subject=OLD.id AND metric='finished'
    AND coalesce((SELECT value FROM settings WHERE key='home.retain'),'off') <> 'on';
END;
CREATE TRIGGER studio_clear_history AFTER UPDATE OF value ON settings
WHEN NEW.key='home.retain' AND NEW.value='off'
BEGIN
  DELETE FROM studio_activity WHERE (metric='finished' AND subject NOT IN (SELECT id FROM tracks))
    OR (metric<>'finished' AND subject NOT IN (SELECT id FROM files));
  DELETE FROM settings WHERE key LIKE 'listen.%' AND substr(key,19) NOT IN (SELECT id FROM files);
END;
