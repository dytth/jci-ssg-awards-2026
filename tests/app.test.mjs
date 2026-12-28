import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/server.mjs';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const app = createApp({
  rootDir,
  dbPath: ':memory:',
  config: {
    port: 0,
    adminPassword: 'secret-admin-pass',
    secureCookies: true
  }
});

await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
const { port } = app.server.address();
const base = `http://127.0.0.1:${port}`;

async function call(p, body, cookie = '') {
  const res = await fetch(`${base}${p}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json', Origin: base }),
      ...(cookie ? { Cookie: cookie } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const setCookie = res.headers.get('set-cookie');
  const data = await res.json();
  return { status: res.status, data, headers: res.headers, setCookie, cookie: setCookie ? setCookie.split(';')[0] : cookie };
}

try {
  // 1. Catalog & visual image presence
  const catRes = await call('/api/catalog');
  assert.equal(catRes.status, 200);
  assert.equal(catRes.data.categories.length, 5);
  assert.equal(catRes.data.categories[0].id, 'project');
  assert.equal(catRes.data.categories[0].items.length, 9);
  assert.equal(catRes.data.totalEligibleMembers, 5);
  assert(catRes.data.categories[0].items.every(p => p.image && p.image.startsWith('/assets/projects/')));
  assert(catRes.data.categories[1].items.every(c => c.image === null));
  assert.equal('testModeEmail' in catRes.data, false);
  assert.equal(catRes.headers.get('x-frame-options'), 'DENY');
  assert.equal(catRes.headers.get('content-security-policy'), "frame-ancestors 'none'");

  // 2. OTP & lookup endpoints are removed
  assert.equal((await call('/api/members/lookup?q=mau')).status, 404);
  assert.equal((await call('/api/auth/request-otp', { name: 'Hội viên mẫu 01' })).status, 404);
  assert.equal((await call('/api/auth/verify-otp', { name: 'Hội viên mẫu 01', pin: '123456' })).status, 404);
  assert.equal((await call('/api/me')).data.authenticated, false);

  // 3. Existing ballot submission stays reflected in anonymous Admin overview without exposing emails
  app.db.submitVote(2, {
    project: 'project:super-summer',
    member: 'an',
    new: 'linh',
    volunteer: 'trung',
    junior: 'ngoc'
  }, true);

  assert.equal((await call('/api/admin/overview')).data.authenticated, false);
  assert.equal((await call('/api/admin/login', { password: 'wrong' })).status, 401);
  const adminSession = await call('/api/admin/login', { password: 'secret-admin-pass' });
  assert.equal(adminSession.status, 200);

  const overview = await call('/api/admin/overview', undefined, adminSession.cookie);
  assert.equal(overview.data.authenticated, true);
  assert.equal(overview.data.totalMembers, 5);
  assert.equal(overview.data.votedCount, 1);
  assert.equal(overview.data.pendingCount, 4);
  assert.equal(overview.data.tally['project:super-summer'], 1);
  assert.equal(overview.data.members.some(m => m.name === 'Tài khoản kiểm thử'), false);
  const votedRow = overview.data.members.find(m => m.id === 2);
  assert.equal(votedRow.voted, true);
  assert.equal('email' in votedRow, false);
  assert.equal('choices' in votedRow, false);
  assert.equal('choices_json' in votedRow, false);

  // 4. Member management without email
  assert.equal((await call('/api/admin/members', { action: 'add', name: 'Hội viên mới' }, adminSession.cookie)).status, 200);
  const afterAddOverview = await call('/api/admin/overview', undefined, adminSession.cookie);
  assert.equal(afterAddOverview.data.totalMembers, 6);
  const addedMember = afterAddOverview.data.members.find(m => m.name === 'Hội viên mới');
  assert.ok(addedMember);
  assert.equal('email' in addedMember, false);

  assert.equal((await call('/api/admin/members', { action: 'delete', memberId: addedMember.id }, adminSession.cookie)).status, 200);

  // 5. Reset database
  const rejectedReset = await call('/api/admin/reset-database', { confirmation: 'NO' }, adminSession.cookie);
  assert.equal(rejectedReset.status, 400);
  const reset = await call('/api/admin/reset-database', { confirmation: 'RESET_ALL_DATA' }, adminSession.cookie);
  assert.equal(reset.status, 200);
  assert.equal(reset.data.reset, true);
  const afterResetLogin = await call('/api/admin/login', { password: 'secret-admin-pass' });
  const afterReset = await call('/api/admin/overview', undefined, afterResetLogin.cookie);
  assert.equal(afterReset.data.votedCount, 0);
  assert.equal(afterReset.data.pendingCount, 5);
  assert.deepEqual(afterReset.data.tally, {});

  // 6. Verify candidate order & profile editor
  const bestMember = catRes.data.categories.find(c => c.id === 'member');
  assert.deepEqual(bestMember.items.map(i => i.name), [
    'Trần Chiêu An',
    'Vương Khánh Linh',
    'Đặng Hồng Thương',
    'Trần Hoàng Nghi',
    'Đinh Công Hân'
  ]);
  assert.ok(bestMember.items[0].profileUrl);
  assert.equal(bestMember.items[1].profileUrl, null);
  const newProfile = await call('/api/admin/profiles', { candidateId: 'vkl', profileUrl: 'https://example.com/vkl' }, afterResetLogin.cookie);
  assert.equal(newProfile.status, 200);
  assert.equal(newProfile.data.categories.find(c => c.id === 'member').items.find(i => i.id === 'vkl').profileUrl, 'https://example.com/vkl');
  const textProfile = await call('/api/admin/profiles', {
    candidateId: 'vkl',
    profileType: 'text',
    profileContent: 'Hội viên tích cực với nhiều đóng góp nổi bật.'
  }, afterResetLogin.cookie);
  assert.equal(textProfile.status, 200);
  const textProfileItem = textProfile.data.categories.find(c => c.id === 'member').items.find(i => i.id === 'vkl');
  assert.equal(textProfileItem.profileType, 'text');
  assert.equal(textProfileItem.profileContent, 'Hội viên tích cực với nhiều đóng góp nổi bật.');
  assert.equal(textProfileItem.profileUrl, null);
  assert.equal((await call('/api/admin/profiles', { candidateId: 'an', profileUrl: 'javascript:alert(1)' }, afterResetLogin.cookie)).status, 400);
  assert.equal((await call('/api/admin/profiles', { candidateId: 'an', profileUrl: '' }, afterResetLogin.cookie)).status, 400);
  const profUpdate = await call('/api/admin/profiles', { candidateId: 'an', profileUrl: 'https://example.com/an-updated' }, afterResetLogin.cookie);
  assert.equal(profUpdate.status, 200);
  assert.equal(profUpdate.data.profiles.an, 'https://example.com/an-updated');
  assert.equal(catRes.data.categories.find(c => c.id === 'new').items[4].name, 'Nguyễn Quỳnh Trang');
  assert.equal(catRes.data.categories.find(c => c.id === 'volunteer').items[3].name, 'Hà Khánh Dương');

  // 7. Voting stays closed after 26.12.2026 00:00:00+07:00
  const closedApp = createApp({
    rootDir,
    dbPath: ':memory:',
    nowFn: () => Date.parse('2026-12-26T00:00:00+07:00'),
    config: { port: 0, adminPassword: 'p', secureCookies: true }
  });
  await new Promise(resolve => closedApp.server.listen(0, '127.0.0.1', resolve));
  const closedBase = `http://127.0.0.1:${closedApp.server.address().port}`;
  try {
    const closedCatalog = await (await fetch(`${closedBase}/api/catalog`)).json();
    assert.equal(closedCatalog.isVotingOpen, false);
    const closedDraft = await fetch(`${closedBase}/api/ballot/draft`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: closedBase },
      body: JSON.stringify({ categoryId: 'project', candidateId: 'project:super-summer' })
    });
    assert.equal(closedDraft.status, 403);
  } finally {
    closedApp.close();
  }

  console.log('PASS: OTP/email removal, closed voting lock, profile editor, member management, and anonymous admin overview verified.');
} finally {
  app.close();
}
