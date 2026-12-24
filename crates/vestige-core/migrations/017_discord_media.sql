ALTER TABLE discord_config ADD COLUMN share_watch_media INTEGER NOT NULL DEFAULT 0 CHECK (share_watch_media IN (0, 1));
ALTER TABLE discord_outbox ADD COLUMN media TEXT;
