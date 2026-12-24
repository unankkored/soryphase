-- v10: what a distributor asks for beyond the basics, and where a release stands with it.
-- Identifiers are only ever stored as the user typed them; nothing here is generated.

ALTER TABLE releases ADD COLUMN language TEXT NOT NULL DEFAULT '';
ALTER TABLE releases ADD COLUMN label TEXT NOT NULL DEFAULT '';
ALTER TABLE releases ADD COLUMN upc TEXT NOT NULL DEFAULT '';
-- draft | packaged | submitted | in_review | live | rejected. Set by the user; VESTIGE cannot see the distributor.
ALTER TABLE releases ADD COLUMN distribution_status TEXT NOT NULL DEFAULT 'draft';

ALTER TABLE release_tracks ADD COLUMN isrc TEXT;
ALTER TABLE release_tracks ADD COLUMN explicit TEXT;   -- NULL = not confirmed yet, else 'explicit' | 'clean'
