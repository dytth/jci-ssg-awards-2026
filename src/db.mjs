import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export function createDatabase(dbPath) {
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec(`
    PRAGMA foreign_keys = ON;

    DROP TABLE IF EXISTS otp_codes;
    DROP TABLE IF EXISTS member_emails;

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

    CREATE TABLE IF NOT EXISTS candidate_overrides (
      candidate_id TEXT PRIMARY KEY, category_id TEXT NOT NULL, name TEXT NOT NULL,
      initials TEXT NOT NULL DEFAULT '', sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1, is_custom INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS candidate_images (
      candidate_id TEXT NOT NULL, image_index INTEGER NOT NULL CHECK (image_index BETWEEN 1 AND 3),
      image_data TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (candidate_id, image_index)
    );
    CREATE TABLE IF NOT EXISTS member_overrides (
      member_id INTEGER PRIMARY KEY, name TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1, is_custom INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL
    );
  `);

  const stmtInsertSession = db.prepare('INSERT INTO sessions (token_hash, member_id, created_at, expires_at) VALUES (?, ?, ?, ?)');
  const stmtGetSession = db.prepare('SELECT member_id, expires_at FROM sessions WHERE token_hash = ?');
  const stmtDelSession = db.prepare('DELETE FROM sessions WHERE token_hash = ?');

  const stmtInsertAdminSession = db.prepare('INSERT INTO admin_sessions (token_hash, created_at, expires_at) VALUES (?, ?, ?)');
  const stmtGetAdminSession = db.prepare('SELECT expires_at FROM admin_sessions WHERE token_hash = ?');
  const stmtDelAdminSession = db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?');

  const stmtGetSubmission = db.prepare('SELECT choices_json, submitted_at FROM member_submissions WHERE member_id = ?');
  const stmtGetDrafts = db.prepare('SELECT category_id, candidate_id FROM ballot_drafts WHERE member_id = ?');
  const stmtUpsertDraft = db.prepare(`
    INSERT INTO ballot_drafts (member_id, category_id, candidate_id, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(member_id, category_id) DO UPDATE SET
      candidate_id = excluded.candidate_id,
      updated_at = excluded.updated_at
  `);

  const stmtInsertSubmission = db.prepare('INSERT INTO member_submissions (member_id, choices_json, submitted_at) VALUES (?, ?, ?)');
  const stmtAddTally = db.prepare(`
    INSERT INTO tally (candidate_key, votes) VALUES (?, 1)
    ON CONFLICT(candidate_key) DO UPDATE SET votes = votes + 1
  `);
  const stmtClearDrafts = db.prepare('DELETE FROM ballot_drafts WHERE member_id = ?');

  const stmtAllTally = db.prepare('SELECT candidate_key, votes FROM tally');
  // Intentionally never selects choices_json to preserve voter ballot secrecy in admin view.
  const stmtAllSubmissionFlags = db.prepare('SELECT member_id, submitted_at FROM member_submissions');
  const stmtGetSetting = db.prepare('SELECT value FROM app_settings WHERE key = ?');
  const stmtSetSetting = db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  const stmtAllProfiles = db.prepare('SELECT candidate_id, profile_url FROM candidate_profiles');
  const stmtUpsertProfile = db.prepare('INSERT INTO candidate_profiles (candidate_id, profile_url, updated_at) VALUES (?, ?, ?) ON CONFLICT(candidate_id) DO UPDATE SET profile_url = excluded.profile_url, updated_at = excluded.updated_at');
  const stmtDeleteProfile = db.prepare('DELETE FROM candidate_profiles WHERE candidate_id = ?');

  return {
    backup(destinationPath) {
      if (dbPath === ':memory:') return null;
      fs.mkdirSync(path.dirname(destinationPath), { recursive: true });
      const temporaryPath = `${destinationPath}.${process.pid}.tmp`;
      if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
      const escapedPath = temporaryPath.replaceAll("'", "''");
      db.exec(`VACUUM INTO '${escapedPath}'`);
      if (fs.existsSync(destinationPath)) fs.unlinkSync(destinationPath);
      fs.renameSync(temporaryPath, destinationPath);
      return destinationPath;
    },
    createSession(memberId, ttlMs = 7 * 24 * 60 * 60 * 1000) {
      const token = crypto.randomBytes(32).toString('hex');
      const now = Date.now();
      stmtInsertSession.run(sha256(token), memberId, now, now + ttlMs);
      return token;
    },
    getSession(token) {
      if (!token) return null;
      const row = stmtGetSession.get(sha256(token));
      if (!row) return null;
      if (row.expires_at < Date.now()) {
        stmtDelSession.run(sha256(token));
        return null;
      }
      return row.member_id;
    },
    deleteSession(token) {
      if (token) stmtDelSession.run(sha256(token));
    },
    createAdminSession(ttlMs = 12 * 60 * 60 * 1000) {
      const token = crypto.randomBytes(32).toString('hex');
      const now = Date.now();
      stmtInsertAdminSession.run(sha256(token), now, now + ttlMs);
      return token;
    },
    hasValidAdminSession(token) {
      if (!token) return false;
      const row = stmtGetAdminSession.get(sha256(token));
      if (!row) return false;
      if (row.expires_at < Date.now()) {
        stmtDelAdminSession.run(sha256(token));
        return false;
      }
      return true;
    },
    deleteAdminSession(token) {
      if (token) stmtDelAdminSession.run(sha256(token));
    },
    getMemberBallotState(memberId) {
      const submitted = stmtGetSubmission.get(memberId);
      if (submitted) {
        return {
          submitted: true,
          submittedAt: submitted.submitted_at,
          choices: JSON.parse(submitted.choices_json),
          draft: {}
        };
      }
      const rows = stmtGetDrafts.all(memberId);
      const draft = Object.fromEntries(rows.map(r => [r.category_id, r.candidate_id]));
      return {
        submitted: false,
        submittedAt: null,
        choices: null,
        draft
      };
    },
    saveDraftChoice(memberId, categoryId, candidateId) {
      if (stmtGetSubmission.get(memberId)) {
        return { ok: false, reason: 'already_submitted' };
      }
      stmtUpsertDraft.run(memberId, categoryId, candidateId, Date.now());
      return { ok: true, draft: this.getMemberBallotState(memberId).draft };
    },
    submitVote(memberId, choices, countVote = true) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (stmtGetSubmission.get(memberId)) {
          db.exec('ROLLBACK');
          return { ok: false, reason: 'already_submitted' };
        }
        const submittedAt = new Date().toISOString();
        stmtInsertSubmission.run(memberId, JSON.stringify(choices), submittedAt);
        if (countVote) {
          for (const candidateKey of Object.values(choices)) {
            stmtAddTally.run(candidateKey);
          }
        }
        stmtClearDrafts.run(memberId);
        db.exec('COMMIT');
        return { ok: true, submittedAt };
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    getAdminOverview(members) {
      const tallyRows = stmtAllTally.all();
      const tally = Object.fromEntries(tallyRows.map(r => [r.candidate_key, r.votes]));
      const subRows = stmtAllSubmissionFlags.all();
      const subMap = new Map(subRows.map(r => [r.member_id, r.submitted_at]));

      const memberStatuses = members.map(m => ({
        id: m.id,
        name: m.name,
        voted: subMap.has(m.id),
        votedAt: subMap.get(m.id) || null
      }));
      const votedCount = memberStatuses.filter(m => m.voted).length;
      return {
        totalMembers: members.length,
        votedCount,
        pendingCount: members.length - votedCount,
        tally,
        members: memberStatuses
      };
    },
    seedProfilesIfNeeded(initialProfiles = {}) {
      if (stmtGetSetting.get('profiles_seeded')) return;
      const now = Date.now();
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const [cid, url] of Object.entries(initialProfiles)) {
          if (url && String(url).trim()) {
            stmtUpsertProfile.run(cid, String(url).trim(), now);
          }
        }
        stmtSetSetting.run('profiles_seeded', '1');
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    getProfilesMap() {
      const rows = stmtAllProfiles.all();
      return Object.fromEntries(rows.filter(r => r.profile_url).map(r => [r.candidate_id, r.profile_url]));
    },
    setCandidateProfile(candidateId, profileUrl) {
      const clean = String(profileUrl || '').trim();
      if (!clean) {
        stmtDeleteProfile.run(candidateId);
      } else {
        stmtUpsertProfile.run(candidateId, clean, Date.now());
      }
      return this.getProfilesMap();
    },
    getCandidateOverrides() {
      return db.prepare(`SELECT o.*, COUNT(i.image_index) AS image_count FROM candidate_overrides o LEFT JOIN candidate_images i ON i.candidate_id=o.candidate_id GROUP BY o.candidate_id`).all();
    },
    upsertCandidate({ candidateId, categoryId, name, initials, sortOrder, isCustom }) {
      db.prepare(`INSERT INTO candidate_overrides (candidate_id,category_id,name,initials,sort_order,is_active,is_custom,updated_at)
        VALUES (?,?,?,?,?,1,?,?) ON CONFLICT(candidate_id) DO UPDATE SET name=excluded.name,initials=excluded.initials,is_active=1,updated_at=excluded.updated_at`)
        .run(candidateId, categoryId, name, initials, sortOrder, isCustom ? 1 : 0, Date.now());
    },
    getCandidateImages(candidateId) {
      return db.prepare('SELECT image_data FROM candidate_images WHERE candidate_id=? ORDER BY image_index').all(candidateId).map(row => row.image_data);
    },
    setCandidateImages(candidateId, images) {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('DELETE FROM candidate_images WHERE candidate_id=?').run(candidateId);
        const stmt = db.prepare('INSERT INTO candidate_images (candidate_id,image_index,image_data,updated_at) VALUES (?,?,?,?)');
        images.forEach((image, index) => stmt.run(candidateId, index + 1, image, Date.now()));
        db.exec('COMMIT');
      } catch (err) { db.exec('ROLLBACK'); throw err; }
    },
    getMemberOverrides() { return db.prepare('SELECT * FROM member_overrides').all(); },
    upsertMember({ memberId, name, sortOrder, isCustom }) {
      db.prepare(`INSERT INTO member_overrides (member_id,name,sort_order,is_active,is_custom,updated_at) VALUES (?,?,?,1,?,?)
        ON CONFLICT(member_id) DO UPDATE SET name=excluded.name,is_active=1,updated_at=excluded.updated_at`).run(memberId, name, sortOrder, isCustom ? 1 : 0, Date.now());
    },
    deactivateMember(memberId, name, sortOrder, isCustom) {
      db.prepare(`INSERT INTO member_overrides (member_id,name,sort_order,is_active,is_custom,updated_at) VALUES (?,?,?,0,?,?)
        ON CONFLICT(member_id) DO UPDATE SET is_active=0,updated_at=excluded.updated_at`).run(memberId,name,sortOrder,isCustom ? 1 : 0,Date.now());
    },
    resetAllData() {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.exec(`
          DELETE FROM member_submissions;
          DELETE FROM tally;
          DELETE FROM ballot_drafts;
          DELETE FROM sessions;
          DELETE FROM admin_sessions;
        `);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    close() {
      db.close();
    }
  };
}
