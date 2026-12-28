import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createWorkerHandler } from '../dist/worker.core.mjs';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sqlite = new DatabaseSync(':memory:');
sqlite.exec(fs.readFileSync(path.join(rootDir, 'migrations/0001_init.sql'), 'utf8'));
sqlite.exec(fs.readFileSync(path.join(rootDir, 'migrations/0002_profiles.sql'), 'utf8'));
sqlite.exec(fs.readFileSync(path.join(rootDir, 'migrations/0003_private_emails_and_reset_backups.sql'), 'utf8'));
sqlite.exec(fs.readFileSync(path.join(rootDir, 'migrations/0004_admin_content_management.sql'), 'utf8'));
sqlite.exec(fs.readFileSync(path.join(rootDir, 'migrations/0005_remove_emails_and_otp.sql'), 'utf8'));

const DB = {
  prepare(q) {
    let args = [];
    return {
      bind(...v) {
        args = v;
        return this;
      },
      async first() {
        return sqlite.prepare(q).get(...args) || null;
      },
      async all() {
        return { results: sqlite.prepare(q).all(...args) };
      },
      async run() {
        return { meta: { changes: Number(sqlite.prepare(q).run(...args).changes) } };
      }
    };
  },
  async batch(items) {
    sqlite.exec('BEGIN IMMEDIATE');
    try {
      const out = [];
      for (const item of items) out.push(await item.run());
      sqlite.exec('COMMIT');
      return out;
    } catch (err) {
      sqlite.exec('ROLLBACK');
      throw err;
    }
  }
};

const worker = createWorkerHandler();

const env = {
  DB,
  ADMIN_PASSWORD: 'worker-admin-secret',
  ASSETS: {
    async fetch(req) {
      const u = new URL(req.url);
      return new Response(`asset:${u.pathname}`, { status: 200 });
    }
  }
};

const base = 'https://jci-ssg-award2026.dytth.xyz';

async function call(p, body, cookie = '') {
  const res = await worker.fetch(
    new Request(`${base}${p}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json', Origin: base }),
        ...(cookie ? { Cookie: cookie } : {})
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    }),
    env
  );
  const setCookie = res.headers.get('set-cookie');
  const text = await res.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: res.status, data, headers: res.headers, setCookie, cookie: setCookie ? setCookie.split(';')[0] : cookie };
}

// Assets routing including /admin
assert.equal((await call('/')).data, 'asset:/');
assert.equal((await call('/admin')).data, 'asset:/');

// Catalog & dropped email/OTP tables
const cat = await call('/api/catalog');
assert.equal(cat.status, 200);
assert.equal(cat.data.categories.length, 5);
assert.equal(cat.data.categories[0].items.length, 9);
assert.equal(cat.data.totalEligibleMembers, 5);
assert.equal('testModeEmail' in cat.data, false);
assert.equal(cat.headers.get('x-frame-options'), 'DENY');
assert.equal(sqlite.prepare("SELECT name FROM sqlite_master WHERE name IN ('otp_codes', 'member_emails')").all().length, 0);

// OTP & lookup endpoints disabled
assert.equal((await call('/api/members/lookup?q=mau')).status, 404);
assert.equal((await call('/api/auth/request-otp', { name: 'Hội viên mẫu 01' })).status, 404);
assert.equal((await call('/api/auth/verify-otp', { name: 'Hội viên mẫu 01', pin: '123456' })).status, 404);

// Seed an existing recorded vote (e.g. saved before voting ended) and verify admin overview
const fullChoices = {
  project: 'project:apcc',
  member: 'an',
  new: 'linh',
  volunteer: 'trung',
  junior: 'san'
};
sqlite.prepare('INSERT INTO member_submissions (member_id, choices_json, submitted_at) VALUES (?, ?, ?)').run(
  5,
  JSON.stringify(fullChoices),
  '2026-12-20T10:00:00.000Z'
);
for (const key of Object.values(fullChoices)) {
  sqlite.prepare('INSERT INTO tally (candidate_key, votes) VALUES (?, 1) ON CONFLICT(candidate_key) DO UPDATE SET votes = votes + 1').run(key);
}

const adminLogin = await call('/api/admin/login', { password: 'worker-admin-secret' });
assert.equal(adminLogin.status, 200);
const overview = await call('/api/admin/overview', undefined, adminLogin.cookie);
assert.equal(overview.data.votedCount, 1);
assert.equal(overview.data.tally['project:apcc'], 1);
const memberRow = overview.data.members.find(m => m.id === 5);
assert.equal(memberRow.voted, true);
assert.equal('email' in memberRow, false);
assert.equal('choices' in memberRow, false);

const profileUpdate = await call('/api/admin/profiles', { candidateId: 'vkl', profileUrl: 'https://example.com/vkl' }, adminLogin.cookie);
assert.equal(profileUpdate.status, 200);
assert.equal(profileUpdate.data.categories.find(c => c.id === 'member').items.find(i => i.id === 'vkl').profileUrl, 'https://example.com/vkl');
const textProfileUpdate = await call('/api/admin/profiles', {
  candidateId: 'vkl',
  profileType: 'text',
  profileContent: 'Nội dung giới thiệu kiểm thử.'
}, adminLogin.cookie);
assert.equal(textProfileUpdate.status, 200);
const workerTextItem = textProfileUpdate.data.categories.find(c => c.id === 'member').items.find(i => i.id === 'vkl');
assert.equal(workerTextItem.profileType, 'text');
assert.equal(workerTextItem.profileContent, 'Nội dung giới thiệu kiểm thử.');
assert.equal(workerTextItem.profileUrl, null);

// Additive admin content preserves immutable vote keys and existing tally, without requiring email
const renamedCandidate = await call('/api/admin/candidates', { action: 'update', categoryId: 'member', candidateId: 'an', name: 'Trần Chiêu An (đã sửa)' }, adminLogin.cookie);
assert.equal(renamedCandidate.status, 200);
assert.equal(renamedCandidate.data.categories.find(c => c.id === 'member').items.find(i => i.id === 'an').name, 'Trần Chiêu An (đã sửa)');
assert.equal(sqlite.prepare("SELECT votes FROM tally WHERE candidate_key='an'").get().votes, 1);
const addedCandidate = await call('/api/admin/candidates', { action: 'add', categoryId: 'member', name: 'Ứng viên thử nghiệm', initials: 'TN' }, adminLogin.cookie);
assert.equal(addedCandidate.status, 200);
const customCandidateId = addedCandidate.data.candidateId;
const imageData = `data:image/webp;base64,${Buffer.from('test-image').toString('base64')}`;
assert.equal((await call('/api/admin/candidate-images', { candidateId: customCandidateId, images: [imageData] }, adminLogin.cookie)).status, 200);
const imageFetch = await call(`/api/candidate-images?id=${encodeURIComponent(customCandidateId)}`);
assert.deepEqual(imageFetch.data.images, [imageData]);
assert.equal((await call('/api/admin/members', { action: 'update', memberId: 1, name: 'Hội viên mẫu 01 (đã sửa)' }, adminLogin.cookie)).status, 200);
assert.equal((await call('/api/admin/members', { action: 'add', name: 'Hội viên mới' }, adminLogin.cookie)).status, 200);
assert.equal((await call('/api/admin/members', { action: 'delete', memberId: 1 }, adminLogin.cookie)).status, 200);
const managedOverview = await call('/api/admin/overview', undefined, adminLogin.cookie);
assert.equal(managedOverview.data.members.some(m => m.id === 1), false);
assert.equal(managedOverview.data.members.every((m, index) => m.displayIndex === index + 1), true);
assert.equal(managedOverview.data.tally.an, 1);

// Reset database endpoint tests
assert.equal((await call('/api/admin/reset-database', { confirmation: 'RESET_ALL_DATA' })).status, 401);
assert.equal((await call('/api/admin/reset-database', { confirmation: 'WRONG' }, adminLogin.cookie)).status, 400);
const resetRes = await call('/api/admin/reset-database', { confirmation: 'RESET_ALL_DATA' }, adminLogin.cookie);
assert.equal(resetRes.status, 200);
assert.equal(resetRes.data.reset, true);
const resetBackup = sqlite.prepare('SELECT submissions_json, tally_json, drafts_json FROM reset_backups ORDER BY id DESC LIMIT 1').get();
assert.equal(JSON.parse(resetBackup.submissions_json).length, 1);
assert.equal(JSON.parse(resetBackup.tally_json).length, 5);
assert.equal((await call('/api/admin/overview', undefined, adminLogin.cookie)).data.authenticated, false);

const adminLogin2 = await call('/api/admin/login', { password: 'worker-admin-secret' });
const afterReset = await call('/api/admin/overview', undefined, adminLogin2.cookie);
assert.equal(afterReset.data.votedCount, 0);
assert.deepEqual(afterReset.data.tally, {});

console.log('PASS: Worker core handler, D1 migration, OTP/email removal, admin overview, and reset verified.');
