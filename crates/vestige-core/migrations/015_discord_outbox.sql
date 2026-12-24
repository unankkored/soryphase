CREATE TABLE discord_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    secret BLOB NOT NULL,
    notify_watch INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE discord_outbox (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    content TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    next_at INTEGER NOT NULL,
    detail TEXT
);
CREATE INDEX discord_delivery_due ON discord_outbox(status, next_at);
