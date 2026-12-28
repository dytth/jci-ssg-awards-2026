const MEMBERS = /*__MEMBERS__*/;
const ELIGIBLE_MEMBERS = MEMBERS.filter(m => !m.isTest);
const RAW_CATEGORIES = /*__CATEGORIES__*/;
const RAW_PROJECTS = /*__PROJECTS__*/;
const CANDIDATE_DETAILS = /*__CANDIDATE_DETAILS__*/;
const INITIAL_PROFILES = /*__PROFILES__*/;
const PROJECT_IMAGES_MAP = /*__PROJECT_IMAGES_MAP__*/;
const CANDIDATE_IMAGES_MAP = /*__CANDIDATE_IMAGES_MAP__*/;
const CANDIDATE_IDS = new Set(RAW_CATEGORIES.flatMap(category => category.candidates.map(([id]) => id)));
const DEFAULT_VOTING_DEADLINE_ISO = '2026-12-26T00:00:00+07:00';
const DEFAULT_VOTING_DEADLINE_MS = Date.parse(DEFAULT_VOTING_DEADLINE_ISO);

function normalizeExact(value) {
  return String(value || '').normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
}

function stripAccents(value) {
  return normalizeExact(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
}

function parseCookies(cookieHeader = '') {
  const out = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function constantTimeEqual(a, b) {
  const strA = String(a || '');
  const strB = String(b || '');
  if (strA.length !== strB.length) return false;
  let diff = 0;
  for (let i = 0; i < strA.length; i++) {
    diff |= strA.charCodeAt(i) ^ strB.charCodeAt(i);
  }
  return diff === 0;
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(value)));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function randomHex(byteLength = 32) {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
}

function jsonResponse(status, data, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "frame-ancestors 'none'",
      'Referrer-Policy': 'no-referrer',
      ...extraHeaders
    }
  });
}

function buildCookie(name, value, maxAge, isHttps) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAge}`
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

function buildCatalog(profileMap = INITIAL_PROFILES, overrideRows = []) {
  const overrides = new Map(overrideRows.map(row => [row.candidate_id, row]));
  const projectCategory = {
    id: 'project',
    name: 'Best Project',
    vi: 'Dự án xuất sắc nhất',
    type: 'project',
    items: RAW_PROJECTS.map(p => ({
      id: `project:${p.id}`,
      rawId: p.id,
      name: p.name,
      subtitle: p.category,
      desc: p.desc,
      metrics: p.metrics || [],
      image: PROJECT_IMAGES_MAP[p.id] || null
    }))
  };

  const personalCategories = RAW_CATEGORIES.map(c => ({
    id: c.id,
    name: c.name,
    vi: c.vi,
    type: 'candidate',
    items: c.candidates.map(([id, originalName, originalInitials], index) => {
      const override = overrides.get(id);
      const name = override?.name || originalName;
      const initials = override?.initials || originalInitials;
      const info = CANDIDATE_DETAILS[id] || {};
      const storedProfile = profileMap[id] || '';
      const isTextProfile = storedProfile.startsWith('text:');
      return {
        id,
        rawId: id,
        name,
        initials,
        subtitle: info.role || c.vi,
        desc: info.bio || '',
        metrics: info.metrics || [],
        image: CANDIDATE_IMAGES_MAP[id] || null,
        profileType: storedProfile ? (isTextProfile ? 'text' : 'link') : null,
        profileContent: storedProfile ? (isTextProfile ? storedProfile.slice(5) : storedProfile) : null,
        profileUrl: storedProfile && !isTextProfile ? storedProfile : null,
        imageCount: Number(override?.image_count || 0),
        sortOrder: Number(override?.sort_order ?? index)
      };
    }).filter(item => overrides.get(item.id)?.is_active !== 0)
      .concat(overrideRows
        .filter(row => row.is_custom === 1 && row.is_active !== 0 && row.category_id === c.id)
        .map(row => {
          const storedProfile = profileMap[row.candidate_id] || '';
          const isTextProfile = storedProfile.startsWith('text:');
          return {
            id: row.candidate_id, rawId: row.candidate_id, name: row.name, initials: row.initials,
            subtitle: c.vi, desc: '', metrics: [], image: null,
            profileType: storedProfile ? (isTextProfile ? 'text' : 'link') : null,
            profileContent: storedProfile ? (isTextProfile ? storedProfile.slice(5) : storedProfile) : null,
            profileUrl: storedProfile && !isTextProfile ? storedProfile : null,
            imageCount: Number(row.image_count || 0), sortOrder: Number(row.sort_order || 0)
          };
        }))
      .sort((a, b) => a.sortOrder - b.sortOrder)
  }));

  return [projectCategory, ...personalCategories];
}

function findMemberByInput({ memberId, name }, memberList = MEMBERS) {
  if (Number.isInteger(memberId)) {
    const byId = memberList.find(m => m.id === memberId);
    if (byId && (!name || stripAccents(byId.name) === stripAccents(name))) {
      return { member: byId };
    }
  }
  const exactTarget = normalizeExact(name);
  if (!exactTarget) return { error: 'Vui lòng nhập họ tên của bạn.' };

  const exact = memberList.find(m => normalizeExact(m.name) === exactTarget);
  if (exact) return { member: exact };

  const foldedTarget = stripAccents(name);
  const foldedMatches = memberList.filter(m => stripAccents(m.name) === foldedTarget);
  if (foldedMatches.length === 1) return { member: foldedMatches[0] };
  if (foldedMatches.length > 1) {
    return { error: 'Có nhiều hội viên trùng tên không dấu. Vui lòng chọn đúng họ tên có dấu.' };
  }
  return { error: 'Không tìm thấy họ tên hội viên trong danh sách bình chọn JCI South Saigon.' };
}

function validateSingleChoice(catalog, categoryId, candidateId) {
  const category = catalog.find(c => c.id === categoryId);
  if (!category) return false;
  return category.items.some(item => item.id === candidateId);
}

function validateFullBallot(catalog, choices) {
  if (!choices || typeof choices !== 'object' || Array.isArray(choices)) return false;
  if (Object.keys(choices).length !== catalog.length) return false;
  return catalog.every(c => validateSingleChoice(catalog, c.id, choices[c.id]));
}

const STATIC_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function ensureAssetContentType(pathname, assetRes) {
  if (assetRes.headers.get('content-type')) return assetRes;
  const target = pathname === '/' || pathname === '/admin' ? '.html' : pathname;
  const extMatch = target.match(/\.[a-z0-9]+$/i);
  const mime = extMatch ? STATIC_MIME[extMatch[0].toLowerCase()] : null;
  if (!mime) return assetRes;
  const headers = new Headers(assetRes.headers);
  headers.set('Content-Type', mime);
  return new Response(assetRes.body, {
    status: assetRes.status,
    statusText: assetRes.statusText,
    headers
  });
}

export function createWorkerHandler({
  votingDeadlineMs = DEFAULT_VOTING_DEADLINE_MS,
  nowFn = () => Date.now()
} = {}) {
  return {
    async fetch(request, env) {
      const url = new URL(request.url);
      const pathname = url.pathname;
      const isHttps = url.protocol === 'https:';

      if (!pathname.startsWith('/api/')) {
        const assetReq = pathname === '/admin'
          ? new Request(new URL('/', url.origin).href, { method: request.method, headers: request.headers })
          : request;
        const assetRes = await env.ASSETS.fetch(assetReq);
        return ensureAssetContentType(pathname, assetRes);
      }

      try {
        const db = env.DB;
        if (!db) {
          return jsonResponse(503, { error: 'Cơ sở dữ liệu D1 chưa được cấu hình.' });
        }

        if (request.method === 'POST') {
          const origin = request.headers.get('origin');
          if (origin) {
            let originHost = '';
            try {
              originHost = new URL(origin).host;
            } catch {
              return jsonResponse(403, { error: 'Yêu cầu không hợp lệ.' });
            }
            if (originHost !== url.host) {
              return jsonResponse(403, { error: 'Nguồn yêu cầu không hợp lệ.' });
            }
          }
        }

        async function getProfilesMap() {
          const seeded = await db.prepare("SELECT value FROM app_settings WHERE key = 'profiles_seeded'").first();
          if (!seeded) {
            const now = Date.now();
            const stmts = Object.entries(INITIAL_PROFILES)
              .filter(([, u]) => u && String(u).trim())
              .map(([cid, u]) =>
                db.prepare('INSERT INTO candidate_profiles (candidate_id, profile_url, updated_at) VALUES (?, ?, ?) ON CONFLICT(candidate_id) DO UPDATE SET profile_url = excluded.profile_url, updated_at = excluded.updated_at').bind(cid, String(u).trim(), now)
              );
            stmts.push(db.prepare("INSERT INTO app_settings (key, value) VALUES ('profiles_seeded', '1') ON CONFLICT(key) DO UPDATE SET value = '1'"));
            await db.batch(stmts);
          }
          const rows = (await db.prepare('SELECT candidate_id, profile_url FROM candidate_profiles').all()).results;
          return Object.fromEntries(rows.filter(r => r.profile_url).map(r => [r.candidate_id, r.profile_url]));
        }

        async function getCandidateOverrides() {
          const result = await db.prepare(`
            SELECT o.*, COUNT(i.image_index) AS image_count
            FROM candidate_overrides o
            LEFT JOIN candidate_images i ON i.candidate_id = o.candidate_id
            GROUP BY o.candidate_id
          `).all();
          return result.results || [];
        }

        async function getManagedMembers() {
          const overrideRows = (await db.prepare('SELECT * FROM member_overrides').all()).results || [];
          const overrideMap = new Map(overrideRows.map(row => [Number(row.member_id), row]));
          const base = MEMBERS.map((member, index) => {
            const override = overrideMap.get(member.id);
            return {
              ...member,
              name: override?.name || member.name,
              sortOrder: Number(override?.sort_order ?? index),
              isActive: override?.is_active !== 0
            };
          });
          const custom = overrideRows
            .filter(row => row.is_custom === 1 && !MEMBERS.some(member => member.id === Number(row.member_id)))
            .map(row => ({ id: Number(row.member_id), name: row.name, isTest: false, sortOrder: Number(row.sort_order), isActive: row.is_active !== 0 }));
          return [...base, ...custom].filter(member => member.isActive).sort((a, b) => a.sortOrder - b.sortOrder);
        }

        const profileMap = await getProfilesMap();
        const candidateOverrides = await getCandidateOverrides();
        const catalog = buildCatalog(profileMap, candidateOverrides);
        const managedMembers = await getManagedMembers();
        const eligibleMembers = managedMembers.filter(member => !member.isTest);

        if (request.method === 'GET' && pathname === '/api/catalog') {
          const now = nowFn();
          return jsonResponse(200, {
            categories: catalog,
            totalEligibleMembers: eligibleMembers.length,
            votingDeadline: DEFAULT_VOTING_DEADLINE_ISO,
            votingDeadlineMs,
            isVotingOpen: now < votingDeadlineMs,
            serverNow: now
          });
        }

        if (request.method === 'GET' && pathname === '/api/candidate-images') {
          const candidateId = String(url.searchParams.get('id') || '').trim();
          const exists = catalog.some(category => category.type === 'candidate' && category.items.some(item => item.id === candidateId));
          if (!exists) return jsonResponse(404, { error: 'Không tìm thấy ứng viên.' });
          const rows = (await db.prepare('SELECT image_data FROM candidate_images WHERE candidate_id = ? ORDER BY image_index').bind(candidateId).all()).results || [];
          return jsonResponse(200, { images: rows.map(row => row.image_data) });
        }

        async function getVoterFromRequest() {
          const cookies = parseCookies(request.headers.get('cookie') || '');
          const token = cookies.jci_voter_session;
          if (!token) return null;
          const tokenHash = await sha256Hex(token);
          const row = await db.prepare('SELECT member_id, expires_at FROM sessions WHERE token_hash = ?').bind(tokenHash).first();
          if (!row) return null;
          if (row.expires_at < Date.now()) {
            await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
            return null;
          }
          return managedMembers.find(m => m.id === row.member_id) || null;
        }

        async function isAdminRequest() {
          const cookies = parseCookies(request.headers.get('cookie') || '');
          const token = cookies.jci_admin_session;
          if (!token) return false;
          const tokenHash = await sha256Hex(token);
          const row = await db.prepare('SELECT expires_at FROM admin_sessions WHERE token_hash = ?').bind(tokenHash).first();
          if (!row) return false;
          if (row.expires_at < Date.now()) {
            await db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').bind(tokenHash).run();
            return false;
          }
          return true;
        }

        async function getMemberBallotState(memberId) {
          const submitted = await db.prepare('SELECT choices_json, submitted_at FROM member_submissions WHERE member_id = ?').bind(memberId).first();
          if (submitted) {
            return {
              submitted: true,
              submittedAt: submitted.submitted_at,
              choices: JSON.parse(submitted.choices_json),
              draft: {}
            };
          }
          const rows = (await db.prepare('SELECT category_id, candidate_id FROM ballot_drafts WHERE member_id = ?').bind(memberId).all()).results;
          const draft = Object.fromEntries(rows.map(r => [r.category_id, r.candidate_id]));
          return {
            submitted: false,
            submittedAt: null,
            choices: null,
            draft
          };
        }

        if (request.method === 'GET' && pathname === '/api/me') {
          const member = await getVoterFromRequest();
          if (!member) return jsonResponse(200, { authenticated: false });
          const state = await getMemberBallotState(member.id);
          return jsonResponse(200, {
            authenticated: true,
            member: { id: member.id, name: member.name },
            ...state
          });
        }

        if (request.method === 'GET' && pathname === '/api/admin/overview') {
          if (!(await isAdminRequest())) {
            return jsonResponse(200, { authenticated: false });
          }
          const tallyRows = (await db.prepare('SELECT candidate_key, votes FROM tally').all()).results;
          const tally = Object.fromEntries(tallyRows.map(r => [r.candidate_key, r.votes]));
          // Never select choices_json to preserve voter ballot secrecy in admin view.
          const subRows = (await db.prepare('SELECT member_id, submitted_at FROM member_submissions').all()).results;
          const subMap = new Map(subRows.map(r => [r.member_id, r.submitted_at]));

          const memberStatuses = eligibleMembers.map((m, index) => ({
            id: m.id,
            displayIndex: index + 1,
            name: m.name,
            voted: subMap.has(m.id),
            votedAt: subMap.get(m.id) || null
          }));
          const votedCount = memberStatuses.filter(m => m.voted).length;
          return jsonResponse(200, {
            authenticated: true,
            categories: catalog,
            profiles: profileMap,
            totalMembers: eligibleMembers.length,
            votedCount,
            pendingCount: eligibleMembers.length - votedCount,
            tally,
            members: memberStatuses
          });
        }

        if (request.method !== 'POST') {
          return jsonResponse(404, { error: 'Không tìm thấy endpoint.' });
        }

        let body = {};
        try {
          const raw = await request.text();
          body = raw ? JSON.parse(raw) : {};
        } catch {
          return jsonResponse(400, { error: 'Dữ liệu JSON không hợp lệ.' });
        }

        if (pathname === '/api/auth/logout') {
          const cookies = parseCookies(request.headers.get('cookie') || '');
          if (cookies.jci_voter_session) {
            await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(cookies.jci_voter_session)).run();
          }
          return jsonResponse(200, { ok: true }, { 'Set-Cookie': buildCookie('jci_voter_session', '', 0, isHttps) });
        }

        if (pathname === '/api/ballot/draft') {
          if (nowFn() >= votingDeadlineMs) return jsonResponse(403, { error: 'Cổng bình chọn đã đóng sau 23:59 ngày 25.12.2026.' });
          const member = await getVoterFromRequest();
          if (!member) return jsonResponse(401, { error: 'Phiên đăng nhập đã hết hạn. Vui lòng xác thực lại.' });

          if (!validateSingleChoice(catalog, body.categoryId, body.candidateId)) {
            return jsonResponse(400, { error: 'Lựa chọn hạng mục không hợp lệ.' });
          }

          const existing = await db.prepare('SELECT member_id FROM member_submissions WHERE member_id = ?').bind(member.id).first();
          if (existing) {
            return jsonResponse(409, { error: 'Phiếu bình chọn của bạn đã được gửi và không thể chỉnh sửa.' });
          }

          await db.prepare(`
            INSERT INTO ballot_drafts (member_id, category_id, candidate_id, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(member_id, category_id) DO UPDATE SET
              candidate_id = excluded.candidate_id,
              updated_at = excluded.updated_at
          `).bind(member.id, body.categoryId, body.candidateId, Date.now()).run();

          const state = await getMemberBallotState(member.id);
          return jsonResponse(200, { ok: true, draft: state.draft });
        }

        if (pathname === '/api/ballot/submit') {
          if (nowFn() >= votingDeadlineMs) return jsonResponse(403, { error: 'Cổng bình chọn đã đóng sau 23:59 ngày 25.12.2026.' });
          const member = await getVoterFromRequest();
          if (!member) return jsonResponse(401, { error: 'Phiên đăng nhập đã hết hạn. Vui lòng xác thực lại.' });

          if (!validateFullBallot(catalog, body.choices)) {
            return jsonResponse(400, { error: 'Bạn bắt buộc phải chọn đủ tất cả 5 hạng mục trước khi gửi phiếu.' });
          }

          const normalizedChoices = Object.fromEntries(catalog.map(c => [c.id, body.choices[c.id]]));
          const submittedAt = new Date().toISOString();

          // Atomic D1 batch: tally statements check NOT EXISTS first, then insertSubmission locks member_id.
          const tallyUpdates = member.isTest
            ? []
            : Object.values(normalizedChoices).map(candidateKey =>
                db.prepare(`
                  INSERT INTO tally (candidate_key, votes)
                  SELECT ?, 1
                  WHERE NOT EXISTS (SELECT 1 FROM member_submissions WHERE member_id = ?)
                  ON CONFLICT(candidate_key) DO UPDATE SET votes = votes + 1
                `).bind(candidateKey, member.id)
              );
          const insertSubmission = db.prepare(`
            INSERT INTO member_submissions (member_id, choices_json, submitted_at)
            SELECT ?, ?, ?
            WHERE NOT EXISTS (SELECT 1 FROM member_submissions WHERE member_id = ?)
          `).bind(member.id, JSON.stringify(normalizedChoices), submittedAt, member.id);
          const clearDrafts = db.prepare('DELETE FROM ballot_drafts WHERE member_id = ?').bind(member.id);

          const results = await db.batch([...tallyUpdates, insertSubmission, clearDrafts]);
          if (results[tallyUpdates.length].meta.changes !== 1) {
            return jsonResponse(409, { error: 'Bạn đã bình chọn trước đó. Mỗi hội viên chỉ được gửi phiếu 1 lần duy nhất.' });
          }

          console.log(JSON.stringify({ event: 'ballot_submitted', memberId: member.id }));
          return jsonResponse(200, {
            ok: true,
            submitted: true,
            submittedAt,
            choices: normalizedChoices
          });
        }

        if (pathname === '/api/admin/login') {
          const pass = String(body.password || '');
          const expected = String(env.ADMIN_PASSWORD || '');
          if (!expected || !constantTimeEqual(await sha256Hex(pass), await sha256Hex(expected))) {
            return jsonResponse(401, { error: 'Mật khẩu quản trị không đúng.' });
          }
          const token = randomHex(32);
          const now = Date.now();
          await db.prepare('INSERT INTO admin_sessions (token_hash, created_at, expires_at) VALUES (?, ?, ?)').bind(
            await sha256Hex(token),
            now,
            now + 12 * 3600 * 1000
          ).run();

          return jsonResponse(200, { ok: true }, { 'Set-Cookie': buildCookie('jci_admin_session', token, 12 * 3600, isHttps) });
        }

        if (pathname === '/api/admin/logout') {
          const cookies = parseCookies(request.headers.get('cookie') || '');
          if (cookies.jci_admin_session) {
            await db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').bind(await sha256Hex(cookies.jci_admin_session)).run();
          }
          return jsonResponse(200, { ok: true }, { 'Set-Cookie': buildCookie('jci_admin_session', '', 0, isHttps) });
        }

        if (pathname === '/api/admin/profiles') {
          if (!(await isAdminRequest())) return jsonResponse(401, { error: 'Phiên quản trị không hợp lệ hoặc đã hết hạn.' });
          const candidateId = String(body.candidateId || '').trim();
          if (!catalog.some(category => category.type === 'candidate' && category.items.some(item => item.id === candidateId))) {
            return jsonResponse(400, { error: 'Không tìm thấy ứng viên cần cập nhật.' });
          }
          const profileType = body.profileType === 'text' ? 'text' : 'link';
          const profileContent = String(body.profileContent ?? body.profileUrl ?? '').trim();
          if (!profileContent) return jsonResponse(400, { error: profileType === 'text' ? 'Vui lòng nhập nội dung giới thiệu.' : 'Vui lòng nhập đường dẫn hồ sơ hợp lệ.' });
          if (profileContent.length > 6000) return jsonResponse(400, { error: 'Nội dung hồ sơ không được vượt quá 6.000 ký tự.' });
          if (profileType === 'link') {
            let parsed;
            try { parsed = new URL(profileContent); } catch { return jsonResponse(400, { error: 'Đường dẫn hồ sơ không hợp lệ.' }); }
            if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return jsonResponse(400, { error: 'Đường dẫn hồ sơ chỉ hỗ trợ http:// hoặc https://' });
          }
          const storedProfile = profileType === 'text' ? `text:${profileContent}` : profileContent;
          await db.prepare('INSERT INTO candidate_profiles (candidate_id, profile_url, updated_at) VALUES (?, ?, ?) ON CONFLICT(candidate_id) DO UPDATE SET profile_url = excluded.profile_url, updated_at = excluded.updated_at').bind(candidateId, storedProfile, Date.now()).run();
          const updatedProfiles = await getProfilesMap();
          return jsonResponse(200, { ok: true, profiles: updatedProfiles, categories: buildCatalog(updatedProfiles, await getCandidateOverrides()) });
        }

        if (pathname === '/api/admin/candidates') {
          if (!(await isAdminRequest())) return jsonResponse(401, { error: 'Phiên quản trị không hợp lệ hoặc đã hết hạn.' });
          const action = String(body.action || 'update');
          const categoryId = String(body.categoryId || '').trim();
          if (!RAW_CATEGORIES.some(category => category.id === categoryId)) return jsonResponse(400, { error: 'Hạng mục không hợp lệ.' });
          const name = String(body.name || '').trim();
          if (!name || name.length > 120) return jsonResponse(400, { error: 'Tên ứng viên phải từ 1 đến 120 ký tự.' });
          let candidateId = String(body.candidateId || '').trim();
          const now = Date.now();
          if (action === 'add') {
            candidateId = `custom-${categoryId}-${now}-${randomHex(3)}`;
            const maxRow = await db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM candidate_overrides WHERE category_id = ?').bind(categoryId).first();
            const baseCount = RAW_CATEGORIES.find(category => category.id === categoryId).candidates.length;
            const sortOrder = Math.max(baseCount, Number(maxRow?.max_order || -1) + 1);
            await db.prepare('INSERT INTO candidate_overrides (candidate_id, category_id, name, initials, sort_order, is_active, is_custom, updated_at) VALUES (?, ?, ?, ?, ?, 1, 1, ?)')
              .bind(candidateId, categoryId, name, String(body.initials || '').trim().slice(0, 8), sortOrder, now).run();
          } else {
            const existing = catalog.flatMap(category => category.items).find(item => item.id === candidateId);
            if (!existing) return jsonResponse(404, { error: 'Không tìm thấy ứng viên.' });
            const baseIndex = RAW_CATEGORIES.find(category => category.id === categoryId).candidates.findIndex(([id]) => id === candidateId);
            const current = candidateOverrides.find(row => row.candidate_id === candidateId);
            await db.prepare(`INSERT INTO candidate_overrides (candidate_id, category_id, name, initials, sort_order, is_active, is_custom, updated_at)
              VALUES (?, ?, ?, ?, ?, 1, ?, ?)
              ON CONFLICT(candidate_id) DO UPDATE SET name=excluded.name, initials=excluded.initials, updated_at=excluded.updated_at`)
              .bind(candidateId, categoryId, name, String(body.initials || existing.initials || '').trim().slice(0, 8), Number(current?.sort_order ?? Math.max(baseIndex, 0)), Number(current?.is_custom || 0), now).run();
          }
          const nextOverrides = await getCandidateOverrides();
          return jsonResponse(200, { ok: true, candidateId, categories: buildCatalog(await getProfilesMap(), nextOverrides) });
        }

        if (pathname === '/api/admin/candidate-images') {
          if (!(await isAdminRequest())) return jsonResponse(401, { error: 'Phiên quản trị không hợp lệ hoặc đã hết hạn.' });
          const candidateId = String(body.candidateId || '').trim();
          const category = catalog.find(item => item.type === 'candidate' && item.items.some(candidate => candidate.id === candidateId));
          const found = category?.items.find(item => item.id === candidateId);
          if (!found) return jsonResponse(404, { error: 'Không tìm thấy ứng viên.' });
          const images = Array.isArray(body.images) ? body.images : [];
          if (images.length > 3) return jsonResponse(400, { error: 'Mỗi ứng viên chỉ được lưu tối đa 3 ảnh.' });
          if (images.some(image => typeof image !== 'string' || !image.startsWith('data:image/') || image.length > 900000)) return jsonResponse(400, { error: 'Ảnh không hợp lệ hoặc vượt quá dung lượng cho phép.' });
          const rawCategory = RAW_CATEGORIES.find(item => item.id === category.id);
          const baseIndex = rawCategory?.candidates.findIndex(([id]) => id === candidateId) ?? 0;
          const current = candidateOverrides.find(row => row.candidate_id === candidateId);
          const statements = [];
          if (!current) statements.push(db.prepare(`INSERT INTO candidate_overrides (candidate_id,category_id,name,initials,sort_order,is_active,is_custom,updated_at) VALUES (?,?,?,?,?,1,0,?)`).bind(candidateId,category.id,found.name,found.initials || '',Math.max(baseIndex,0),Date.now()));
          statements.push(db.prepare('DELETE FROM candidate_images WHERE candidate_id = ?').bind(candidateId));
          images.forEach((image, index) => statements.push(db.prepare('INSERT INTO candidate_images (candidate_id, image_index, image_data, updated_at) VALUES (?, ?, ?, ?)').bind(candidateId, index + 1, image, Date.now())));
          await db.batch(statements);
          return jsonResponse(200, { ok: true, imageCount: images.length });
        }

        if (pathname === '/api/admin/members') {
          if (!(await isAdminRequest())) return jsonResponse(401, { error: 'Phiên quản trị không hợp lệ hoặc đã hết hạn.' });
          const action = String(body.action || 'update');
          const now = Date.now();
          if (action === 'delete') {
            const memberId = Number(body.memberId);
            const member = eligibleMembers.find(item => item.id === memberId);
            if (!member) return jsonResponse(404, { error: 'Không tìm thấy hội viên.' });
            const current = (await db.prepare('SELECT * FROM member_overrides WHERE member_id = ?').bind(memberId).first());
            await db.prepare(`INSERT INTO member_overrides (member_id, name, sort_order, is_active, is_custom, updated_at) VALUES (?, ?, ?, 0, ?, ?)
              ON CONFLICT(member_id) DO UPDATE SET is_active=0, updated_at=excluded.updated_at`)
              .bind(memberId, member.name, Number(current?.sort_order ?? eligibleMembers.indexOf(member)), Number(current?.is_custom || 0), now).run();
          } else {
            const name = String(body.name || '').trim();
            if (!name || name.length > 120) return jsonResponse(400, { error: 'Tên hội viên không hợp lệ.' });
            let memberId = Number(body.memberId);
            let isCustom = 0;
            let sortOrder = eligibleMembers.length;
            if (action === 'add') {
              const maxBaseId = Math.max(...MEMBERS.map(member => member.id), 0);
              const maxOverride = await db.prepare('SELECT COALESCE(MAX(member_id), 0) AS max_id FROM member_overrides').first();
              memberId = Math.max(maxBaseId, Number(maxOverride?.max_id || 0)) + 1;
              isCustom = 1;
            } else {
              const member = eligibleMembers.find(item => item.id === memberId);
              if (!member) return jsonResponse(404, { error: 'Không tìm thấy hội viên.' });
              const current = await db.prepare('SELECT * FROM member_overrides WHERE member_id = ?').bind(memberId).first();
              isCustom = Number(current?.is_custom || 0);
              sortOrder = Number(current?.sort_order ?? eligibleMembers.indexOf(member));
            }
            await db.prepare(`INSERT INTO member_overrides (member_id, name, sort_order, is_active, is_custom, updated_at) VALUES (?, ?, ?, 1, ?, ?)
              ON CONFLICT(member_id) DO UPDATE SET name=excluded.name, is_active=1, updated_at=excluded.updated_at`).bind(memberId, name, sortOrder, isCustom, now).run();
          }
          return jsonResponse(200, { ok: true });
        }

        if (pathname === '/api/admin/reset-database') {
          if (!(await isAdminRequest())) {
            return jsonResponse(401, { error: 'Phiên quản trị không hợp lệ hoặc đã hết hạn.' });
          }
          if (body.confirmation !== 'RESET_ALL_DATA') {
            return jsonResponse(400, { error: 'Thiếu xác nhận reset dữ liệu lần hai.' });
          }
          const [submissions, tally, drafts] = await Promise.all([
            db.prepare('SELECT member_id, choices_json, submitted_at FROM member_submissions').all(),
            db.prepare('SELECT candidate_key, votes FROM tally').all(),
            db.prepare('SELECT member_id, category_id, candidate_id, updated_at FROM ballot_drafts').all()
          ]);
          await db.prepare(`
            INSERT INTO reset_backups (created_at, submissions_json, tally_json, drafts_json)
            VALUES (?, ?, ?, ?)
          `).bind(
            Date.now(),
            JSON.stringify(submissions.results || []),
            JSON.stringify(tally.results || []),
            JSON.stringify(drafts.results || [])
          ).run();
          await db.batch([
            db.prepare('DELETE FROM member_submissions'),
            db.prepare('DELETE FROM tally'),
            db.prepare('DELETE FROM ballot_drafts'),
            db.prepare('DELETE FROM sessions'),
            db.prepare('DELETE FROM admin_sessions')
          ]);
          console.log(JSON.stringify({ event: 'admin_database_reset' }));
          const headers = new Headers({
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'X-Frame-Options': 'DENY',
            'Content-Security-Policy': "frame-ancestors 'none'",
            'Referrer-Policy': 'no-referrer'
          });
          headers.append('Set-Cookie', buildCookie('jci_admin_session', '', 0, isHttps));
          headers.append('Set-Cookie', buildCookie('jci_voter_session', '', 0, isHttps));
          return new Response(JSON.stringify({ ok: true, reset: true }), { status: 200, headers });
        }

        return jsonResponse(404, { error: 'Không tìm thấy endpoint.' });
      } catch (err) {
        console.log(JSON.stringify({ event: 'unhandled_error', path: pathname, error: err?.message }));
        return jsonResponse(500, { error: 'Lỗi máy chủ nội bộ.' });
      }
    }
  };
}

export default createWorkerHandler();
