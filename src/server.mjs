import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createDatabase, sha256 } from './db.mjs';
import { getConfig } from './env.mjs';

const IMAGE_EXTS = ['.webp', '.png', '.jpg', '.jpeg'];
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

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
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function safeEqualHex(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer'
};

function sessionCookie(name, value, maxAge, secure) {
  const secureFlag = secure ? '; Secure' : '';
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secureFlag}`;
}

function jsonResponse(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
    ...extraHeaders
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 64 * 1024) throw Object.assign(new Error('Dữ liệu gửi lên quá lớn.'), { status: 413 });
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw Object.assign(new Error('Dữ liệu JSON không hợp lệ.'), { status: 400 });
  }
}

const DEFAULT_VOTING_DEADLINE_ISO = '2026-12-26T00:00:00+07:00';
const DEFAULT_VOTING_DEADLINE_MS = Date.parse(DEFAULT_VOTING_DEADLINE_ISO);

export function createApp({
  rootDir,
  config,
  dbPath,
  votingDeadlineMs = DEFAULT_VOTING_DEADLINE_MS,
  nowFn = () => Date.now()
}) {
  const dataDir = path.join(rootDir, 'data');
  const publicDir = path.join(rootDir, 'public');

  const members = JSON.parse(fs.readFileSync(path.join(dataDir, 'members.private.json'), 'utf8'));
  const eligibleMembers = members.filter(member => !member.isTest);
  const rawCategories = JSON.parse(fs.readFileSync(path.join(dataDir, 'categories.json'), 'utf8'));
  const rawProjects = JSON.parse(fs.readFileSync(path.join(dataDir, 'projects.json'), 'utf8'));
  const profiles = JSON.parse(fs.readFileSync(path.join(dataDir, 'profiles.json'), 'utf8'));

  const db = createDatabase(dbPath ?? path.join(dataDir, 'awards.sqlite'));
  db.seedProfilesIfNeeded(profiles);

  function getManagedMembers() {
    const overrides = db.getMemberOverrides();
    const overrideMap = new Map(overrides.map(row => [Number(row.member_id), row]));
    const base = members.map((member, index) => {
      const override = overrideMap.get(member.id);
      return { ...member, name: override?.name || member.name,
        sortOrder: Number(override?.sort_order ?? index), isActive: override?.is_active !== 0 };
    });
    const custom = overrides.filter(row => row.is_custom === 1 && !members.some(member => member.id === Number(row.member_id)))
      .map(row => ({ id:Number(row.member_id), name:row.name, isTest:false,
        sortOrder:Number(row.sort_order), isActive:row.is_active !== 0 }));
    return [...base,...custom].filter(member => member.isActive).sort((a,b) => a.sortOrder-b.sortOrder);
  }

  function resolveAssetImage(folder, id, explicitPath) {
    if (explicitPath && typeof explicitPath === 'string' && explicitPath.startsWith('/assets/')) {
      const candidateFile = path.join(publicDir, explicitPath.slice(1));
      if (fs.existsSync(candidateFile)) return explicitPath;
    }
    for (const ext of IMAGE_EXTS) {
      const filePath = path.join(publicDir, 'assets', folder, `${id}${ext}`);
      if (fs.existsSync(filePath)) {
        return `/assets/${folder}/${id}${ext}`;
      }
    }
    return null;
  }

  function buildCatalog() {
    const detailsPath = path.join(dataDir, 'candidate_details.json');
    const candidateDetails = fs.existsSync(detailsPath)
      ? JSON.parse(fs.readFileSync(detailsPath, 'utf8'))
      : {};
    const profileMap = db.getProfilesMap();
    const overrideRows = db.getCandidateOverrides();
    const overrideMap = new Map(overrideRows.map(row => [row.candidate_id, row]));

    const projectCategory = {
      id: 'project',
      name: 'Best Project',
      vi: 'Dự án xuất sắc nhất',
      type: 'project',
      items: rawProjects.map(p => ({
        id: `project:${p.id}`,
        rawId: p.id,
        name: p.name,
        subtitle: p.category,
        desc: p.desc,
        metrics: p.metrics || [],
        image: resolveAssetImage('projects', p.id, p.image)
      }))
    };

    const personalCategories = rawCategories.map(c => ({
      id: c.id,
      name: c.name,
      vi: c.vi,
      type: 'candidate',
      items: c.candidates.map(([id, originalName, originalInitials, imagePath], index) => {
        const override = overrideMap.get(id);
        const name = override?.name || originalName;
        const initials = override?.initials || originalInitials;
        const info = candidateDetails[id] || {};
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
          image: resolveAssetImage('candidates', id, imagePath),
          profileType: storedProfile ? (isTextProfile ? 'text' : 'link') : null,
          profileContent: storedProfile ? (isTextProfile ? storedProfile.slice(5) : storedProfile) : null,
          profileUrl: storedProfile && !isTextProfile ? storedProfile : null,
          imageCount: Number(override?.image_count || 0), sortOrder: Number(override?.sort_order ?? index)
        };
      }).filter(item => overrideMap.get(item.id)?.is_active !== 0)
        .concat(overrideRows.filter(row => row.is_custom === 1 && row.is_active !== 0 && row.category_id === c.id).map(row => {
          const storedProfile = profileMap[row.candidate_id] || '';
          const isTextProfile = storedProfile.startsWith('text:');
          return { id:row.candidate_id,rawId:row.candidate_id,name:row.name,initials:row.initials,subtitle:c.vi,desc:'',metrics:[],image:null,
            profileType:storedProfile ? (isTextProfile?'text':'link'):null,profileContent:storedProfile?(isTextProfile?storedProfile.slice(5):storedProfile):null,
            profileUrl:storedProfile&&!isTextProfile?storedProfile:null,imageCount:Number(row.image_count||0),sortOrder:Number(row.sort_order||0) };
        })).sort((a,b) => a.sortOrder-b.sortOrder)
    }));

    return [projectCategory, ...personalCategories];
  }

  function findMemberByInput({ memberId, name }) {
    const managedMembers = getManagedMembers();
    if (Number.isInteger(memberId)) {
      const byId = managedMembers.find(m => m.id === memberId);
      if (byId && (!name || stripAccents(byId.name) === stripAccents(name))) {
        return { member: byId };
      }
    }
    const exactTarget = normalizeExact(name);
    if (!exactTarget) return { error: 'Vui lòng nhập họ tên của bạn.' };

    const exact = managedMembers.find(m => normalizeExact(m.name) === exactTarget);
    if (exact) return { member: exact };

    const foldedTarget = stripAccents(name);
    const foldedMatches = managedMembers.filter(m => stripAccents(m.name) === foldedTarget);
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

  function getVoterFromRequest(req) {
    const cookies = parseCookies(req.headers.cookie);
    const memberId = db.getSession(cookies.jci_voter_session);
    if (!memberId) return null;
    return getManagedMembers().find(m => m.id === memberId) || null;
  }

  function isAdminRequest(req) {
    const cookies = parseCookies(req.headers.cookie);
    return db.hasValidAdminSession(cookies.jci_admin_session);
  }

  async function handleRequest(req, res) {
    const host = req.headers.host || `localhost:${config.port}`;
    const url = new URL(req.url || '/', `http://${host}`);
    const pathname = url.pathname;

    if (req.method === 'POST' && req.headers.origin) {
      let originHost = '';
      try {
        originHost = new URL(req.headers.origin).host;
      } catch {
        return jsonResponse(res, 403, { error: 'Yêu cầu không hợp lệ.' });
      }
      if (originHost !== host) {
        return jsonResponse(res, 403, { error: 'Nguồn yêu cầu không hợp lệ.' });
      }
    }

    // --- Public Catalog & Media ---
    if (req.method === 'GET' && pathname === '/api/catalog') {
      const catalog = buildCatalog();
      const now = nowFn();
      return jsonResponse(res, 200, {
        categories: catalog,
        totalEligibleMembers: getManagedMembers().filter(member => !member.isTest).length,
        votingDeadline: DEFAULT_VOTING_DEADLINE_ISO,
        votingDeadlineMs,
        isVotingOpen: now < votingDeadlineMs,
        serverNow: now
      });
    }

    if (req.method === 'GET' && pathname === '/api/candidate-images') {
      const candidateId = String(url.searchParams.get('id') || '').trim();
      const exists = buildCatalog().some(category => category.type === 'candidate' && category.items.some(item => item.id === candidateId));
      if (!exists) return jsonResponse(res, 404, { error: 'Không tìm thấy ứng viên.' });
      return jsonResponse(res, 200, { images: db.getCandidateImages(candidateId) });
    }

    if (req.method === 'POST' && pathname === '/api/auth/logout') {
      const cookies = parseCookies(req.headers.cookie);
      db.deleteSession(cookies.jci_voter_session);
      return jsonResponse(
        res,
        200,
        { ok: true },
        { 'Set-Cookie': sessionCookie('jci_voter_session', '', 0, config.secureCookies) }
      );
    }

    // --- Voter Ballot Session, Drafts & Final Submit ---
    if (req.method === 'GET' && pathname === '/api/me') {
      const member = getVoterFromRequest(req);
      if (!member) return jsonResponse(res, 200, { authenticated: false });
      const state = db.getMemberBallotState(member.id);
      return jsonResponse(res, 200, {
        authenticated: true,
        member: { id: member.id, name: member.name },
        ...state
      });
    }

    if (req.method === 'POST' && pathname === '/api/ballot/draft') {
      if (nowFn() >= votingDeadlineMs) {
        return jsonResponse(res, 403, { error: 'Cổng bình chọn đã đóng sau 23:59 ngày 25.12.2026.' });
      }
      const member = getVoterFromRequest(req);
      if (!member) return jsonResponse(res, 401, { error: 'Phiên đăng nhập đã hết hạn. Vui lòng xác thực lại.' });

      const body = await readJsonBody(req);
      const catalog = buildCatalog();
      if (!validateSingleChoice(catalog, body.categoryId, body.candidateId)) {
        return jsonResponse(res, 400, { error: 'Lựa chọn hạng mục không hợp lệ.' });
      }

      const saved = db.saveDraftChoice(member.id, body.categoryId, body.candidateId);
      if (!saved.ok) {
        return jsonResponse(res, 409, { error: 'Phiếu bình chọn của bạn đã được gửi và không thể chỉnh sửa.' });
      }
      return jsonResponse(res, 200, { ok: true, draft: saved.draft });
    }

    if (req.method === 'POST' && pathname === '/api/ballot/submit') {
      if (nowFn() >= votingDeadlineMs) {
        return jsonResponse(res, 403, { error: 'Cổng bình chọn đã đóng sau 23:59 ngày 25.12.2026.' });
      }
      const member = getVoterFromRequest(req);
      if (!member) return jsonResponse(res, 401, { error: 'Phiên đăng nhập đã hết hạn. Vui lòng xác thực lại.' });

      const body = await readJsonBody(req);
      const catalog = buildCatalog();
      const choices = body.choices;
      if (!validateFullBallot(catalog, choices)) {
        return jsonResponse(res, 400, { error: 'Bạn bắt buộc phải chọn đủ tất cả 5 hạng mục trước khi gửi phiếu.' });
      }

      const normalizedChoices = Object.fromEntries(catalog.map(c => [c.id, choices[c.id]]));
      const result = db.submitVote(member.id, normalizedChoices, !member.isTest);
      if (!result.ok) {
        return jsonResponse(res, 409, { error: 'Bạn đã bình chọn trước đó. Mỗi hội viên chỉ được gửi phiếu 1 lần duy nhất.' });
      }

      try {
        db.backup(path.join(dataDir, 'backups', 'awards-latest.sqlite'));
      } catch (err) {
        console.error('Không thể sao lưu SQLite sau khi nhận phiếu:', err?.message || 'backup error');
      }

      return jsonResponse(res, 200, {
        ok: true,
        submitted: true,
        submittedAt: result.submittedAt,
        choices: normalizedChoices
      });
    }

    // --- Admin APIs (No open/close toggle, no individual ballot choices exposed) ---
    if (req.method === 'POST' && pathname === '/api/admin/login') {
      const body = await readJsonBody(req);
      const pass = String(body.password || '');
      if (!config.adminPassword || !safeEqualHex(sha256(pass), sha256(config.adminPassword))) {
        return jsonResponse(res, 401, { error: 'Mật khẩu quản trị không đúng.' });
      }
      const token = db.createAdminSession();
      return jsonResponse(
        res,
        200,
        { ok: true },
        {
          'Set-Cookie': sessionCookie('jci_admin_session', token, 12 * 3600, config.secureCookies)
        }
      );
    }

    if (req.method === 'POST' && pathname === '/api/admin/logout') {
      const cookies = parseCookies(req.headers.cookie);
      db.deleteAdminSession(cookies.jci_admin_session);
      return jsonResponse(
        res,
        200,
        { ok: true },
        { 'Set-Cookie': sessionCookie('jci_admin_session', '', 0, config.secureCookies) }
      );
    }

    if (req.method === 'GET' && pathname === '/api/admin/overview') {
      if (!isAdminRequest(req)) {
        return jsonResponse(res, 200, { authenticated: false });
      }
      const managedEligible = getManagedMembers().filter(member => !member.isTest);
      const overview = db.getAdminOverview(managedEligible);
      overview.members.forEach((member, index) => {
        member.displayIndex = index + 1;
      });
      const catalog = buildCatalog();
      return jsonResponse(res, 200, {
        authenticated: true,
        categories: catalog,
        profiles: db.getProfilesMap(),
        ...overview
      });
    }

    if (req.method === 'POST' && pathname === '/api/admin/profiles') {
      if (!isAdminRequest(req)) {
        return jsonResponse(res, 401, { error: 'Phiên quản trị không hợp lệ hoặc đã hết hạn.' });
      }
      const body = await readJsonBody(req);
      const candidateId = String(body.candidateId || '').trim();
      const candidateExists = buildCatalog().some(category => category.type === 'candidate' && category.items.some(item => item.id === candidateId));
      if (!candidateExists) {
        return jsonResponse(res, 400, { error: 'Không tìm thấy ứng viên cần cập nhật.' });
      }
      const profileType = body.profileType === 'text' ? 'text' : 'link';
      const profileContent = String(body.profileContent ?? body.profileUrl ?? '').trim();
      if (!profileContent) {
        return jsonResponse(res, 400, { error: profileType === 'text' ? 'Vui lòng nhập nội dung giới thiệu.' : 'Vui lòng nhập đường dẫn hồ sơ hợp lệ.' });
      }
      if (profileContent.length > 6000) {
        return jsonResponse(res, 400, { error: 'Nội dung hồ sơ không được vượt quá 6.000 ký tự.' });
      }
      if (profileType === 'link') {
        let parsed;
        try {
          parsed = new URL(profileContent);
        } catch {
          return jsonResponse(res, 400, { error: 'Đường dẫn hồ sơ không hợp lệ. Vui lòng nhập URL bắt đầu bằng https:// hoặc http://' });
        }
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          return jsonResponse(res, 400, { error: 'Đường dẫn hồ sơ chỉ hỗ trợ http:// hoặc https://' });
        }
      }
      const storedProfile = profileType === 'text' ? `text:${profileContent}` : profileContent;
      const updated = db.setCandidateProfile(candidateId, storedProfile);
      return jsonResponse(res, 200, { ok: true, profiles: updated, categories: buildCatalog() });
    }

    if (req.method === 'POST' && pathname === '/api/admin/candidates') {
      if (!isAdminRequest(req)) return jsonResponse(res, 401, { error: 'Phiên quản trị không hợp lệ hoặc đã hết hạn.' });
      const body = await readJsonBody(req);
      const categoryId = String(body.categoryId || '').trim();
      const category = rawCategories.find(item => item.id === categoryId);
      const name = String(body.name || '').trim();
      if (!category || !name || name.length > 120) return jsonResponse(res, 400, { error: 'Hạng mục hoặc tên ứng viên không hợp lệ.' });
      let candidateId = String(body.candidateId || '').trim();
      if (body.action === 'add') candidateId = `custom-${categoryId}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
      const existing = buildCatalog().flatMap(item => item.items).find(item => item.id === candidateId);
      if (body.action !== 'add' && !existing) return jsonResponse(res, 404, { error: 'Không tìm thấy ứng viên.' });
      const overrides = db.getCandidateOverrides();
      const current = overrides.find(row => row.candidate_id === candidateId);
      const baseIndex = category.candidates.findIndex(([id]) => id === candidateId);
      db.upsertCandidate({ candidateId, categoryId, name, initials:String(body.initials || existing?.initials || '').slice(0,8),
        sortOrder:Number(current?.sort_order ?? (body.action === 'add' ? category.candidates.length + overrides.filter(row => row.category_id===categoryId && row.is_custom===1).length : Math.max(baseIndex,0))),
        isCustom:body.action === 'add' || current?.is_custom === 1 });
      return jsonResponse(res, 200, { ok:true, candidateId, categories:buildCatalog() });
    }

    if (req.method === 'POST' && pathname === '/api/admin/candidate-images') {
      if (!isAdminRequest(req)) return jsonResponse(res, 401, { error: 'Phiên quản trị không hợp lệ hoặc đã hết hạn.' });
      const body = await readJsonBody(req);
      const candidateId = String(body.candidateId || '').trim();
      const found = buildCatalog().flatMap(item => item.items).find(item => item.id === candidateId);
      const images = Array.isArray(body.images) ? body.images : [];
      if (!found) return jsonResponse(res, 404, { error: 'Không tìm thấy ứng viên.' });
      if (images.length > 3 || images.some(image => typeof image !== 'string' || !image.startsWith('data:image/') || image.length > 900000)) return jsonResponse(res, 400, { error: 'Chỉ hỗ trợ tối đa 3 ảnh hợp lệ.' });
      const category = rawCategories.find(item => item.candidates.some(([id]) => id === candidateId));
      if (!db.getCandidateOverrides().some(row => row.candidate_id === candidateId)) db.upsertCandidate({ candidateId,categoryId:category.id,name:found.name,initials:found.initials,sortOrder:category.candidates.findIndex(([id])=>id===candidateId),isCustom:false });
      db.setCandidateImages(candidateId, images);
      return jsonResponse(res, 200, { ok:true, imageCount:images.length });
    }

    if (req.method === 'POST' && pathname === '/api/admin/members') {
      if (!isAdminRequest(req)) return jsonResponse(res, 401, { error: 'Phiên quản trị không hợp lệ hoặc đã hết hạn.' });
      const body = await readJsonBody(req);
      const active = getManagedMembers().filter(member => !member.isTest);
      if (body.action === 'delete') {
        const member = active.find(item => item.id === Number(body.memberId));
        if (!member) return jsonResponse(res,404,{error:'Không tìm thấy hội viên.'});
        const current = db.getMemberOverrides().find(row => Number(row.member_id)===member.id);
        db.deactivateMember(member.id,member.name,Number(current?.sort_order ?? active.indexOf(member)),current?.is_custom===1);
      } else {
        const name=String(body.name||'').trim();
        if(!name||name.length>120) return jsonResponse(res,400,{error:'Tên hội viên không hợp lệ.'});
        let memberId=Number(body.memberId); let isCustom=false; let sortOrder=active.length;
        if(body.action==='add'){ memberId=Math.max(...members.map(member=>member.id),...db.getMemberOverrides().map(row=>Number(row.member_id)),0)+1; isCustom=true; }
        else { const member=active.find(item=>item.id===memberId); if(!member)return jsonResponse(res,404,{error:'Không tìm thấy hội viên.'}); const current=db.getMemberOverrides().find(row=>Number(row.member_id)===memberId); isCustom=current?.is_custom===1; sortOrder=Number(current?.sort_order ?? active.indexOf(member)); }
        db.upsertMember({memberId,name,sortOrder,isCustom});
      }
      return jsonResponse(res,200,{ok:true});
    }

    if (req.method === 'POST' && pathname === '/api/admin/reset-database') {
      if (!isAdminRequest(req)) {
        return jsonResponse(res, 401, { error: 'Phiên quản trị không hợp lệ hoặc đã hết hạn.' });
      }
      const body = await readJsonBody(req);
      if (body.confirmation !== 'RESET_ALL_DATA') {
        return jsonResponse(res, 400, { error: 'Thiếu xác nhận reset dữ liệu lần hai.' });
      }

      const backupDir = path.join(dataDir, 'backups');
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      db.backup(path.join(backupDir, `awards-before-reset-${timestamp}.sqlite`));
      db.resetAllData();
      db.backup(path.join(backupDir, 'awards-latest.sqlite'));

      return jsonResponse(
        res,
        200,
        { ok: true, reset: true },
        { 'Set-Cookie': sessionCookie('jci_admin_session', '', 0, config.secureCookies) }
      );
    }

    // --- Static Files ---
    if (req.method === 'GET' && !pathname.startsWith('/api/')) {
      const relPath = pathname === '/' || pathname === '/admin' ? 'index.html' : pathname.slice(1);
      const resolved = path.resolve(publicDir, relPath);
      if (resolved !== publicDir && !resolved.startsWith(publicDir + path.sep)) {
        return jsonResponse(res, 403, { error: 'Truy cập bị từ chối.' });
      }
      if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
        return jsonResponse(res, 404, { error: 'Không tìm thấy tài nguyên.' });
      }
      const ext = path.extname(resolved).toLowerCase();
      const mime = MIME_TYPES[ext] || 'application/octet-stream';
      const content = fs.readFileSync(resolved);
      res.writeHead(200, {
        'Content-Type': mime,
        'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=300',
        ...SECURITY_HEADERS
      });
      res.end(content);
      return;
    }

    return jsonResponse(res, 404, { error: 'Không tìm thấy endpoint.' });
  }

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch(err => {
      const status = err?.status || 500;
      jsonResponse(res, status, { error: err?.message || 'Lỗi máy chủ nội bộ.' });
    });
  });

  return {
    server,
    db,
    close() {
      server.close();
      db.close();
    }
  };
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const config = getConfig(rootDir);
  const app = createApp({ rootDir, config });
  app.server.listen(config.port, () => {
    console.log(`JCI SSG 2026 Award server running at http://localhost:${config.port}`);
  });
}
