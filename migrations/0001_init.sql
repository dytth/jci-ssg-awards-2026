CREATE TABLE IF NOT EXISTS otp_codes (
  member_id INTEGER PRIMARY KEY,
  code_hash TEXT NOT NULL,
  target_email TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  member_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ballot_drafts (
  member_id INTEGER NOT NULL,
  category_id TEXT NOT NULL,
  candidate_id TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (member_id, category_id)
);

CREATE TABLE IF NOT EXISTS member_submissions (
  member_id INTEGER PRIMARY KEY,
  choices_json TEXT NOT NULL,
  submitted_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tally (
  candidate_key TEXT PRIMARY KEY,
  votes INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS candidate_profiles (
  candidate_id TEXT PRIMARY KEY,
  profile_url TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
