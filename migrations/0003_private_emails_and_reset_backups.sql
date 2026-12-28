CREATE TABLE IF NOT EXISTS member_emails (
  member_id INTEGER PRIMARY KEY,
  email TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reset_backups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  submissions_json TEXT NOT NULL,
  tally_json TEXT NOT NULL,
  drafts_json TEXT NOT NULL
);

UPDATE otp_codes SET target_email = '' WHERE target_email <> '';
