-- Additive admin-managed content. Existing vote tables and immutable IDs are untouched.
CREATE TABLE IF NOT EXISTS candidate_overrides (
  candidate_id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL,
  name TEXT NOT NULL,
  initials TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  is_custom INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS candidate_images (
  candidate_id TEXT NOT NULL,
  image_index INTEGER NOT NULL CHECK (image_index BETWEEN 1 AND 3),
  image_data TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (candidate_id, image_index)
);

CREATE TABLE IF NOT EXISTS member_overrides (
  member_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  is_custom INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
