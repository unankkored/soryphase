-- v11: releases choose a distributor profile; profiles can be edited or added by the user.

-- '' means no distributor: only the basic checks apply.
ALTER TABLE releases ADD COLUMN distributor TEXT NOT NULL DEFAULT '';

-- User-edited or user-created profiles. A row whose id matches a built-in profile overrides it.
CREATE TABLE distributor_profiles (
  id         TEXT PRIMARY KEY,
  body       TEXT NOT NULL,     -- JSON, see distributors::Profile
  updated_at INTEGER NOT NULL
);
