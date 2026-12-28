const $ = id => document.getElementById(id);

const state = {
  view: window.location.pathname === '/admin' ? 'admin' : 'voting',
  categories: [],
  totalEligibleMembers: 39,
  votingDeadlineMs: Date.parse('2026-12-26T00:00:00+07:00'),
  serverOffsetMs: 0,
  isVotingOpen: true,
  countdownTimer: null,
  me: { authenticated: false },
  draft: {},
  animatedKeys: new Set(),
  admin: { authenticated: false, filter: 'all', search: '', data: null }
};

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));
}

function initialsFromName(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'SS';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  });
}

async function api(url, body) {
  const res = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Có lỗi xảy ra, vui lòng thử lại.');
  }
  return data;
}

function setAlert(id, msg, type = '') {
  const el = $(id);
  if (!el) return;
  el.textContent = msg || '';
  el.className = `alert ${type}`.trim();
  el.classList.toggle('hidden', !msg);
}

// ==================== COUNT-UP NUMBER ANIMATION ====================
const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function parseCountableText(rawText) {
  const text = String(rawText || '').trim();
  const match = text.match(/^([^\d]*)(\d+(?:\.\d{3})*(?:,\d+)?)(.*)$/);
  if (!match) return null;
  const [, prefix, numStr, suffix] = match;
  const hasDotThousands = /\d\.\d{3}/.test(numStr);
  const numeric = Number(numStr.replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(numeric)) return null;
  return { prefix, numeric, suffix, hasDotThousands, raw: text };
}

function formatAnimatedNumber(value, parsed) {
  const rounded = Math.round(value);
  if (parsed.hasDotThousands || parsed.numeric >= 1000) {
    return `${parsed.prefix}${rounded.toLocaleString('vi-VN')}${parsed.suffix}`;
  }
  return `${parsed.prefix}${rounded}${parsed.suffix}`;
}

function runCountUp(el, force = false) {
  const raw = el.dataset.countTarget || el.textContent;
  const key = el.dataset.countKey;
  if (!force && key && state.animatedKeys.has(key)) {
    el.textContent = raw;
    return;
  }
  if (key) state.animatedKeys.add(key);

  const parsed = parseCountableText(raw);
  if (!parsed || prefersReducedMotion || parsed.numeric === 0) {
    el.textContent = raw;
    return;
  }

  const duration = Math.min(1300, Math.max(650, Math.log10(parsed.numeric + 10) * 320));
  const start = performance.now();

  function tick(now) {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    if (t < 1) {
      el.textContent = formatAnimatedNumber(parsed.numeric * eased, parsed);
      requestAnimationFrame(tick);
    } else {
      el.textContent = parsed.raw;
    }
  }
  requestAnimationFrame(tick);
}

// ==================== MEDIA & LIGHTBOX ====================
function renderMediaFrame(item, ratioClass, { allowZoom = true } = {}) {
  if (item.image) {
    return `
      <div class="media-frame ${ratioClass}">
        <img src="${esc(item.image)}" alt="${esc(item.name)}" loading="lazy">
        ${allowZoom ? `<button type="button" class="zoom-btn" data-zoom-id="${esc(item.id)}">Phóng to ảnh</button>` : ''}
      </div>
    `;
  }
  const badgeInitials = item.initials || initialsFromName(item.name);
  return `
    <div class="media-frame ${ratioClass}">
      <div class="missing-photo">
        <div class="missing-initials">${esc(badgeInitials)}</div>
        <span class="missing-label">Chưa bổ sung ảnh</span>
      </div>
    </div>
  `;
}

function findItemById(itemId) {
  for (const cat of state.categories) {
    const found = cat.items.find(i => i.id === itemId);
    if (found) return { category: cat, item: found };
  }
  return null;
}

function openLightbox(itemId) {
  const found = findItemById(itemId);
  if (!found || !found.item.image) return;
  const { item } = found;
  $('lightboxImg').src = item.image;
  $('lightboxImg').alt = item.name;
  $('imageModal').showModal();
}

async function openProfileModal(itemId) {
  const found = findItemById(itemId);
  if (!found) return;
  const { item } = found;
  const isText = item.profileType === 'text';
  const content = item.profileContent || item.profileUrl || '';
  if (!content && !item.imageCount) return;

  $('profileModalTitle').textContent = item.name;
  $('profileModalText').textContent = isText ? content : '';
  $('profileModalText').classList.toggle('hidden', !isText || !content);
  $('profileModalLinkWrap').classList.toggle('hidden', isText || !content);
  if (!isText && content) $('profileModalLink').href = content;
  const gallery = $('profileModalGallery');
  gallery.innerHTML = '';
  gallery.classList.add('hidden');
  if (item.imageCount) {
    try {
      const data = await api(`/api/candidate-images?id=${encodeURIComponent(item.id)}`);
      gallery.innerHTML = (data.images || []).map((src, index) => `<img src="${esc(src)}" alt="Ảnh hồ sơ ${index + 1} của ${esc(item.name)}">`).join('');
      gallery.classList.toggle('hidden', !(data.images || []).length);
    } catch {}
  }
  $('profileModal').showModal();
}

function setView(view) {
  state.view = view;
  $('viewVoting').classList.toggle('hidden', view !== 'voting');
  $('viewAdmin').classList.toggle('hidden', view !== 'admin');

  for (const [btnId, key] of [['navVoting', 'voting'], ['navAdmin', 'admin']]) {
    $(btnId).classList.toggle('active', view === key);
  }
  if (view === 'admin') {
    loadAdminOverview();
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function syncCountdownDom() {
  const now = Date.now() + state.serverOffsetMs;
  const remainingMs = Math.max(0, state.votingDeadlineMs - now);
  const isOpen = remainingMs > 0;
  const totalSec = Math.floor(remainingMs / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;

  $('cdDays').textContent = String(days).padStart(2, '0');
  $('cdHours').textContent = String(hours).padStart(2, '0');
  $('cdMinutes').textContent = String(minutes).padStart(2, '0');
  $('cdSeconds').textContent = String(seconds).padStart(2, '0');

  $('countdownBanner').classList.toggle('is-closed', !isOpen);
  $('cdStatusTitle').textContent = isOpen ? 'THỜI GIAN BÌNH CHỌN CÒN LẠI' : 'CỔNG BÌNH CHỌN ĐÃ ĐÓNG';
  const votingEnd = new Date(state.votingDeadlineMs - 1);
  const closeDate = new Date(state.votingDeadlineMs);
  const formatDate = value => new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  }).format(value);
  const votingEndLabel = formatDate(votingEnd);
  const closeDateLabel = formatDate(closeDate);

  $('cdStatusSub').textContent = isOpen
    ? `Bình chọn đến hết ngày ${votingEndLabel}`
    : `Đã kết thúc lúc 23:59 ngày ${votingEndLabel} (đóng từ ${closeDateLabel})`;

  const votingRoadmapDate = $('roadmapVotingDate');
  const nationalRoadmapDate = $('roadmapNationalDate');
  if (votingRoadmapDate) votingRoadmapDate.textContent = `17–${votingEndLabel}`;
  if (nationalRoadmapDate) nationalRoadmapDate.textContent = `${closeDateLabel.slice(0, 2)}–28.12.2026`;

  const step3 = $('roadmapStep3');
  const badge3 = $('roadmapActiveBadge');
  if (step3 && badge3) {
    step3.classList.toggle('is-active', isOpen);
    badge3.classList.toggle('hidden', !isOpen);
  }

  if (state.isVotingOpen !== isOpen) {
    state.isVotingOpen = isOpen;
    renderVotingView();
  }
}

function startCountdownTimer() {
  clearInterval(state.countdownTimer);
  syncCountdownDom();
  state.countdownTimer = setInterval(syncCountdownDom, 1000);
}

// ==================== RENDER VOTING & SHOWCASE ====================
function renderVotingView() {
  const me = state.me;
  const isAuthed = Boolean(me.authenticated);
  const isSubmitted = Boolean(me.authenticated && me.submitted);
  const canVote = isAuthed && state.isVotingOpen && !isSubmitted;

  $('rulesMemberCount').textContent = String(state.totalEligibleMembers);
  $('memberHeaderBar').classList.toggle('hidden', !isAuthed);
  $('receiptSection').classList.toggle('hidden', !isSubmitted);
  $('ballotWorkspace').classList.toggle('hidden', isSubmitted);
  $('votingStickyWrap').classList.toggle('hidden', !canVote);

  if (isAuthed) {
    $('loggedMemberName').textContent = me.member.name;
    $('memberAvatarInitials').textContent = initialsFromName(me.member.name);
    $('memberVoteBadge').textContent = isSubmitted
      ? 'Đã hoàn tất bình chọn'
      : state.isVotingOpen
        ? 'Đang bình chọn'
        : 'Cổng đã đóng';
    $('memberVoteBadge').className = `status-chip ${isSubmitted ? 'done' : ''}`;
  }

  if (isSubmitted) {
    renderReceipt(me);
    return;
  }

  renderBallotCategories(canVote);
  updateStickyProgress();
}

function renderReceipt(me) {
  $('receiptTimestamp').textContent = `Thời gian gửi phiếu: ${formatDateTime(me.submittedAt)}`;
  $('receiptGrid').innerHTML = state.categories.map(cat => {
    const selectedId = me.choices?.[cat.id];
    const item = cat.items.find(i => i.id === selectedId);
    if (!item) return '';
    const mediaHtml = cat.type === 'project'
      ? renderMediaFrame(item, 'project-ratio')
      : '';
    return `
      <article class="receipt-card">
        ${mediaHtml}
        <div class="receipt-card-body">
          <div class="receipt-cat">${esc(cat.name)}</div>
          <div class="receipt-choice-name">${esc(item.name)}</div>
        </div>
      </article>
    `;
  }).join('');

  $('receiptGrid').querySelectorAll('[data-zoom-id]').forEach(btn => {
    btn.onclick = () => openLightbox(btn.dataset.zoomId);
  });
}

function renderBallotCategories(canVote) {
  $('categoriesContainer').innerHTML = state.categories.map((cat, catIdx) => {
    const chosenId = state.draft[cat.id];
    const bandClass = catIdx % 2 === 1 ? 'band-alt' : '';

    if (cat.type === 'candidate') {
      const colsCls = cat.items.length === 4 ? 'cols-4' : '';
      const cardsHtml = cat.items.map((item, itemIdx) => {
        const isSelected = canVote && chosenId === item.id;
        const hasProfile = Boolean(item.profileContent || item.profileUrl || item.imageCount);
        const kickerText = `${cat.name.toUpperCase()} NOMINEE`;
        const nomineeNumber = String(itemIdx + 1).padStart(2, '0');
        const profileBtnHtml = hasProfile
          ? `<button type="button" class="profile-link-btn" data-profile-id="${esc(item.id)}" aria-label="Xem hồ sơ của ${esc(item.name)}">Xem hồ sơ <span aria-hidden="true">→</span></button>`
          : '';

        const actionBtnHtml = !state.isVotingOpen
          ? `<button type="button" class="vote-pick-btn" disabled>Cổng bình chọn đã đóng</button>`
          : canVote
            ? `<button type="button" class="vote-pick-btn" data-pick-cat="${esc(cat.id)}" data-pick-item="${esc(item.id)}">${isSelected ? '✓ Đã chọn đề cử này' : 'Chọn bình chọn'}</button>`
            : `<button type="button" class="vote-pick-btn" disabled>Đăng nhập phía trên để bình chọn</button>`;

        return `
          <article class="candidate-card ${hasProfile ? 'has-profile' : ''} ${isSelected ? 'selected' : ''}" style="--reveal-order:${itemIdx}" data-card-cat="${esc(cat.id)}" data-card-item="${esc(item.id)}">
            <span class="candidate-number" aria-hidden="true">${nomineeNumber}</span>
            <div class="candidate-card-body">
              <span class="candidate-kicker">${esc(kickerText)}</span>
              <h3 class="candidate-name">${esc(item.name)}</h3>
              ${profileBtnHtml || actionBtnHtml ? `
                <div class="candidate-card-actions">
                  ${profileBtnHtml}
                  ${actionBtnHtml}
                </div>
              ` : ''}
            </div>
          </article>
        `;
      }).join('');

      return `
        <div class="chapter-band chapter-candidate ${bandClass}" id="cat-${esc(cat.id)}">
          <div class="chapter-inner">
            <div class="chapter-header">
              <div>
                <h2>${esc(cat.name)}</h2>
                <p>${esc(cat.vi)}</p>
              </div>
              <span class="cat-badge ${chosenId ? 'done' : ''}" data-badge-cat="${esc(cat.id)}">${chosenId ? '✓ Đã chọn' : 'Chưa chọn'}</span>
            </div>
            <div class="candidate-grid ${colsCls}">${cardsHtml}</div>
          </div>
        </div>
      `;
    }

    const itemRows = cat.items.map((item, idx) => {
      const isSelected = canVote && chosenId === item.id;
      const ratioClass = 'project-ratio';
      const descText = item.desc ? `<p class="spotlight-desc">${esc(item.desc)}</p>` : '';
      const visibleMetrics = item.metrics?.slice(0, 3);
      const metricsHtml = visibleMetrics?.length ? `
        <div class="feature-metrics">
          ${visibleMetrics.map((m, mIdx) => {
            const countKey = `${cat.id}:${item.id}:${mIdx}`;
            const display = state.animatedKeys.has(countKey) ? m[0] : m[0];
            const metricValue = String(m[0]);
            const textMetricClass = /[A-Za-zÀ-ỹ]/.test(metricValue) && metricValue.length > 10
              ? 'metric-text-value'
              : '';
            return `
              <div class="metric-chip metric-pop ${textMetricClass}">
                <strong data-count-target="${esc(m[0])}" data-count-key="${esc(countKey)}">${esc(display)}</strong>
                <span>${esc(m[1])}</span>
              </div>
            `;
          }).join('')}
        </div>
      ` : '';

      const actionHtml = !state.isVotingOpen
        ? `<button type="button" class="vote-pick-btn" disabled>Cổng bình chọn đã đóng</button>`
        : canVote
          ? `<button type="button" class="vote-pick-btn" data-pick-cat="${esc(cat.id)}" data-pick-item="${esc(item.id)}">${isSelected ? '✓ Đã chọn đề cử này' : 'Chọn bình chọn'}</button>`
          : `<button type="button" class="vote-pick-btn" disabled>Đăng nhập phía trên để bình chọn</button>`;

      return `
        <article class="spotlight-row ${isSelected ? 'selected' : ''}" style="--stack-index:${idx}" data-card-cat="${esc(cat.id)}" data-card-item="${esc(item.id)}">
          <div class="spotlight-media">
            ${renderMediaFrame(item, ratioClass)}
          </div>
          <div class="spotlight-content">
            <div class="spotlight-text-block">
              <span class="card-sub">${esc(item.subtitle || cat.vi)}</span>
              <h3 class="spotlight-title">${esc(item.name)}</h3>
              ${descText}
            </div>
            ${metricsHtml}
            <div class="spotlight-actions">
              ${actionHtml}
            </div>
          </div>
        </article>
      `;
    });

    return `
      <div class="chapter-band chapter-project ${bandClass}" id="cat-${esc(cat.id)}">
        <div class="chapter-inner">
          <div class="chapter-header">
            <div>
              <h2>${esc(cat.name)}</h2>
              <p>${esc(cat.vi)}</p>
            </div>
            <span class="cat-badge ${chosenId ? 'done' : ''}" data-badge-cat="${esc(cat.id)}">${chosenId ? '✓ Đã chọn' : 'Chưa chọn'}</span>
          </div>
          <div class="spotlight-list">${itemRows.join('')}</div>
        </div>
      </div>
    `;
  }).join('');

  $('categoriesContainer').querySelectorAll('[data-zoom-id]').forEach(btn => {
    btn.onclick = e => {
      e.stopPropagation();
      openLightbox(btn.dataset.zoomId);
    };
  });

  $('categoriesContainer').querySelectorAll('[data-profile-id]').forEach(btn => {
    btn.onclick = () => openProfileModal(btn.dataset.profileId);
  });

  if (canVote) {
    $('categoriesContainer').querySelectorAll('[data-pick-cat]').forEach(btn => {
      btn.onclick = () => selectCandidate(btn.dataset.pickCat, btn.dataset.pickItem);
    });
  }

  observeMetricCountUps();
  observeCandidateCards();
}

let metricObserver = null;
let candidateObserver = null;

function observeCandidateCards() {
  if (candidateObserver) candidateObserver.disconnect();
  const cards = $('categoriesContainer').querySelectorAll('.candidate-card');
  if (prefersReducedMotion || !('IntersectionObserver' in window)) {
    cards.forEach(card => card.classList.add('is-visible'));
    return;
  }

  candidateObserver = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('is-visible');
      candidateObserver.unobserve(entry.target);
    }
  }, { threshold: 0.12, rootMargin: '0px 0px -40px' });

  cards.forEach(card => candidateObserver.observe(card));
}

function observeMetricCountUps() {
  if (metricObserver) metricObserver.disconnect();
  const els = $('categoriesContainer').querySelectorAll('[data-count-target]');
  if (prefersReducedMotion || !('IntersectionObserver' in window)) return;
  metricObserver = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      runCountUp(entry.target);
      metricObserver.unobserve(entry.target);
    }
  }, { threshold: 0.2 });
  els.forEach(el => metricObserver.observe(el));
}

function syncSelectionInDom(categoryId) {
  const chosenId = state.draft[categoryId];
  const container = document.getElementById(`cat-${categoryId}`);
  if (!container) return;

  container.querySelectorAll('.spotlight-row, .candidate-card').forEach(row => {
    const isSelected = row.dataset.cardItem === chosenId;
    row.classList.toggle('selected', isSelected);
    const btn = row.querySelector('.vote-pick-btn');
    if (btn && state.isVotingOpen) {
      btn.textContent = isSelected ? '✓ Đã chọn đề cử này' : 'Chọn bình chọn';
    }
  });

  const badge = container.querySelector(`[data-badge-cat="${categoryId}"]`);
  if (badge) {
    badge.classList.toggle('done', Boolean(chosenId));
    badge.textContent = chosenId ? '✓ Đã chọn' : 'Chưa chọn';
  }
}

function updateStickyProgress() {
  const total = state.categories.length;
  const doneCount = state.categories.filter(c => Boolean(state.draft[c.id])).length;
  $('progressCounter').textContent = `${doneCount} / ${total} hạng mục`;
  $('progressFill').style.width = `${total ? (doneCount / total) * 100 : 0}%`;
  $('openConfirmBtn').disabled = doneCount !== total;

  $('categoryQuickNav').innerHTML = state.categories.map(c => {
    const isChosen = Boolean(state.draft[c.id]);
    return `<button type="button" class="quick-tab ${isChosen ? 'chosen' : ''}" data-jump="cat-${esc(c.id)}">${isChosen ? '✓ ' : ''}${esc(c.name)}</button>`;
  }).join('');

  $('categoryQuickNav').querySelectorAll('[data-jump]').forEach(btn => {
    btn.onclick = () => {
      const target = document.getElementById(btn.dataset.jump);
      if (!target) return;
      const headerHeight = document.querySelector('.topbar')?.getBoundingClientRect().height || 0;
      const targetTop = window.scrollY + target.getBoundingClientRect().top - headerHeight - 10;
      window.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
    };
  });
}

async function selectCandidate(categoryId, candidateId) {
  state.draft[categoryId] = candidateId;
  syncSelectionInDom(categoryId);
  updateStickyProgress();
  $('draftSaveIndicator').textContent = 'Đang lưu...';
  try {
    const res = await api('/api/ballot/draft', { categoryId, candidateId });
    state.draft = res.draft;
    $('draftSaveIndicator').textContent = '✓ Đã lưu tự động';
  } catch (err) {
    $('draftSaveIndicator').textContent = 'Lỗi lưu nháp';
    console.error(err);
  }
}

// ==================== MEMBER AUTH FLOW (REMOVED POST-EVENT) ====================
$('logoutBtn')?.addEventListener('click', async () => {
  await api('/api/auth/logout', {});
  state.me = { authenticated: false };
  state.draft = {};
  renderVotingView();
});

// ==================== FINAL SUBMIT ====================
$('openConfirmBtn').onclick = () => {
  setAlert('confirmError', '');
  $('confirmSummaryList').innerHTML = state.categories.map(cat => {
    const item = cat.items.find(i => i.id === state.draft[cat.id]);
    if (!item) return '';
    const thumb = item.image
      ? `<img src="${esc(item.image)}" alt="${esc(item.name)}">`
      : `<span>${esc(item.initials || initialsFromName(item.name))}</span>`;
    return `
      <div class="confirm-row">
        <div class="confirm-row-thumb">${thumb}</div>
        <div>
          <small>${esc(cat.name)}</small>
          <strong>${esc(item.name)}</strong>
        </div>
      </div>
    `;
  }).join('');
  $('confirmModal').showModal();
};

$('confirmCancelBtn').onclick = () => $('confirmModal').close();

$('confirmSubmitBtn').onclick = async () => {
  $('confirmSubmitBtn').disabled = true;
  setAlert('confirmError', '');
  try {
    const res = await api('/api/ballot/submit', { choices: state.draft });
    state.me = {
      ...state.me,
      submitted: true,
      submittedAt: res.submittedAt,
      choices: res.choices
    };
    state.draft = {};
    $('confirmModal').close();
    renderVotingView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (err) {
    setAlert('confirmError', err.message, 'err');
  } finally {
    $('confirmSubmitBtn').disabled = false;
  }
};

// ==================== ADMIN DASHBOARD ====================
async function loadAdminOverview() {
  try {
    const data = await api('/api/admin/overview');
    state.admin.authenticated = Boolean(data.authenticated);
    $('adminLoginCard').classList.toggle('hidden', state.admin.authenticated);
    $('adminDashboard').classList.toggle('hidden', !state.admin.authenticated);
    if (!data.authenticated) return;

    state.admin.data = data;
    state.categories = data.categories;
    renderAdminDashboard();
  } catch (err) {
    setAlert('adminLoginError', err.message, 'err');
  }
}

function renderAdminDashboard() {
  const data = state.admin.data;
  if (!data) return;

  const rate = data.totalMembers ? Math.round((data.votedCount / data.totalMembers) * 100) : 0;
  const kpis = [
    ['kpiTotal', String(data.totalMembers)],
    ['kpiVoted', String(data.votedCount)],
    ['kpiPending', String(data.pendingCount)],
    ['kpiRate', `${rate}%`]
  ];
  for (const [id, val] of kpis) {
    const el = $(id);
    el.dataset.countTarget = val;
    runCountUp(el, true);
  }

  $('countAll').textContent = data.totalMembers;
  $('countVoted').textContent = data.votedCount;
  $('countPending').textContent = data.pendingCount;

  $('adminResultsGrid').innerHTML = data.categories.map(cat => {
    const totalCatVotes = cat.items.reduce((sum, item) => sum + (data.tally[item.id] || 0), 0);
    const sorted = [...cat.items].sort((a, b) => (data.tally[b.id] || 0) - (data.tally[a.id] || 0));
    return `
      <div class="result-category-card">
        <h4>${esc(cat.name)} (${totalCatVotes} phiếu)</h4>
        ${sorted.map(item => {
          const votes = data.tally[item.id] || 0;
          const pct = totalCatVotes ? Math.round((votes / totalCatVotes) * 100) : 0;
          const thumb = item.image
            ? `<img src="${esc(item.image)}" alt="${esc(item.name)}">`
            : esc(item.initials || initialsFromName(item.name));
          return `
            <div class="result-row">
              <div class="result-thumb">${thumb}</div>
              <div class="result-info">
                <strong>${esc(item.name)}</strong>
                <div class="result-bar"><div style="width:${pct}%"></div></div>
              </div>
              <div class="result-count">${votes} phiếu (${pct}%)</div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }).join('');

  renderAdminProfiles();
  renderAdminMembersTable();
}

function renderAdminProfiles() {
  const data = state.admin.data;
  if (!data) return;
  const rows = [];
  for (const cat of data.categories) {
    if (cat.type !== 'candidate') continue;
    for (const item of cat.items) {
      rows.push({ categoryName: cat.name, ...item });
    }
  }
  $('adminCandidateCategory').innerHTML = data.categories.filter(cat => cat.type === 'candidate')
    .map(cat => `<option value="${esc(cat.id)}">${esc(cat.name)}</option>`).join('');
  $('adminProfilesGrid').innerHTML = `
    <div class="profile-cat-card">
      <div class="profile-edit-list">
        ${rows.map(item => `
          <div class="profile-edit-row">
            <div>
              <input class="profile-name-input" id="candidateName-${esc(item.id)}" value="${esc(item.name)}" maxlength="120" aria-label="Tên ứng viên">
              <small style="display:block;color:var(--ink-500);font-size:12px;">${esc(item.categoryName)}</small>
            </div>
            <div class="profile-edit-fields">
              <select class="profile-type-select" id="profileType-${esc(item.id)}" aria-label="Loại hồ sơ của ${esc(item.name)}">
                <option value="link" ${item.profileType !== 'text' ? 'selected' : ''}>Đường link</option>
                <option value="text" ${item.profileType === 'text' ? 'selected' : ''}>Đoạn giới thiệu</option>
              </select>
              <textarea
                class="profile-url-input profile-content-input"
                id="profileInput-${esc(item.id)}"
                rows="3"
                placeholder="Nhập URL hoặc đoạn giới thiệu..."
              >${esc(item.profileContent || item.profileUrl || '')}</textarea>
              <label class="profile-image-label">Ảnh hồ sơ (1–3 ảnh, chọn lại để thay toàn bộ)
                <input type="file" id="candidateImages-${esc(item.id)}" accept="image/*" multiple>
              </label>
              <small>${item.imageCount ? `Đang có ${item.imageCount} ảnh hồ sơ.` : 'Chưa có ảnh hồ sơ.'}</small>
            </div>
            <div class="profile-edit-actions">
              <button type="button" class="btn btn-primary btn-sm" data-save-profile="${esc(item.id)}" data-category-id="${esc(item.categoryName)}">Lưu thay đổi</button>
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  `;

  $('adminProfilesGrid').querySelectorAll('[data-save-profile]').forEach(btn => {
    btn.onclick = async () => {
      const cid = btn.dataset.saveProfile;
      const input = $(`profileInput-${cid}`);
      const profileType = $(`profileType-${cid}`).value;
      const profileContent = input.value.trim();
      const name = $(`candidateName-${cid}`).value.trim();
      const imageFiles = [...$(`candidateImages-${cid}`).files];
      btn.disabled = true;
      setAlert('adminProfileMsg', '');
      try {
        const category = state.admin.data.categories.find(cat => cat.items.some(item => item.id === cid));
        let res = await api('/api/admin/candidates', { action: 'update', candidateId: cid, categoryId: category.id, name });
        if (profileContent) {
          const profileRes = await api('/api/admin/profiles', { candidateId: cid, profileType, profileContent });
          res.categories = profileRes.categories;
          state.admin.data.profiles = profileRes.profiles;
        }
        if (imageFiles.length) {
          if (imageFiles.length > 3) throw new Error('Chỉ được chọn tối đa 3 ảnh.');
          const images = await Promise.all(imageFiles.map(file => compressCandidateImage(file)));
          await api('/api/admin/candidate-images', { candidateId: cid, images });
        }
        state.categories = res.categories;
        await loadAdminOverview();
        renderVotingView();
        setAlert('adminProfileMsg', 'Đã cập nhật tên, hồ sơ và ảnh ứng viên.', 'ok');
      } catch (err) {
        setAlert('adminProfileMsg', err.message, 'err');
      } finally {
        btn.disabled = false;
      }
    };
  });
}

function compressCandidateImage(file) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) return reject(new Error('Tệp đã chọn không phải ảnh.'));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Không thể đọc ảnh.'));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error('Ảnh không hợp lệ.'));
      image.onload = () => {
        const maxSide = 1400;
        const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        const encoded = canvas.toDataURL('image/webp', 0.78);
        if (encoded.length > 900000) return reject(new Error('Ảnh vẫn quá lớn sau khi nén. Vui lòng chọn ảnh khác.'));
        resolve(encoded);
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function renderAdminMembersTable() {
  const data = state.admin.data;
  if (!data) return;
  const query = state.admin.search.trim().toLowerCase();
  const filtered = data.members.filter(m => {
    if (state.admin.filter === 'voted' && !m.voted) return false;
    if (state.admin.filter === 'pending' && m.voted) return false;
    if (query && !m.name.toLowerCase().includes(query)) return false;
    return true;
  });

  $('adminMemberRows').innerHTML = filtered.length
    ? filtered.map(m => `
        <tr>
          <td>${m.displayIndex}</td>
          <td><input class="member-admin-input" id="memberName-${m.id}" value="${esc(m.name)}" maxlength="120"></td>
          <td><span class="badge-state ${m.voted ? 'voted' : 'pending'}">${m.voted ? 'Đã vote thành công' : 'Chưa vote'}</span></td>
          <td>${m.voted ? esc(formatDateTime(m.votedAt)) : '—'}</td>
          <td><div class="table-actions"><button class="btn btn-outline btn-sm" data-save-member="${m.id}">Lưu</button><button class="btn btn-danger-outline btn-sm" data-delete-member="${m.id}">Xóa</button></div></td>
        </tr>
      `).join('')
    : '<tr><td colspan="5">Không tìm thấy hội viên phù hợp.</td></tr>';

  $('adminMemberRows').querySelectorAll('[data-save-member]').forEach(button => {
    button.onclick = async () => {
      button.disabled = true;
      try {
        await api('/api/admin/members', { action:'update', memberId:Number(button.dataset.saveMember), name:$(`memberName-${button.dataset.saveMember}`).value.trim() });
        setAlert('adminMemberMsg','Đã cập nhật hội viên.','ok');
        await loadAdminOverview();
      } catch (err) { setAlert('adminMemberMsg',err.message,'err'); button.disabled=false; }
    };
  });
  $('adminMemberRows').querySelectorAll('[data-delete-member]').forEach(button => {
    button.onclick = async () => {
      const member = data.members.find(item => item.id === Number(button.dataset.deleteMember));
      if (!confirm(`Xóa ${member.name} khỏi danh sách đang hoạt động? Phiếu cũ (nếu có) vẫn được lưu.`)) return;
      button.disabled = true;
      try {
        await api('/api/admin/members',{action:'delete',memberId:member.id});
        setAlert('adminMemberMsg','Đã xóa hội viên khỏi danh sách. Số thứ tự đã được cập nhật.','ok');
        await loadAdminOverview();
      } catch(err){setAlert('adminMemberMsg',err.message,'err');button.disabled=false;}
    };
  });
}

$('adminAddCandidateForm').onsubmit = async event => {
  event.preventDefault();
  try {
    await api('/api/admin/candidates',{action:'add',categoryId:$('adminCandidateCategory').value,name:$('adminCandidateName').value.trim(),initials:$('adminCandidateInitials').value.trim()});
    $('adminCandidateName').value=''; $('adminCandidateInitials').value='';
    setAlert('adminProfileMsg','Đã thêm ứng viên mới.','ok');
    await loadAdminOverview();
  } catch(err){setAlert('adminProfileMsg',err.message,'err');}
};

$('adminAddMemberForm').onsubmit = async event => {
  event.preventDefault();
  try {
    await api('/api/admin/members',{action:'add',name:$('adminNewMemberName').value.trim()});
    $('adminNewMemberName').value='';
    setAlert('adminMemberMsg','Đã thêm hội viên mới.','ok');
    await loadAdminOverview();
  } catch(err){setAlert('adminMemberMsg',err.message,'err');}
};

$('adminLoginForm').onsubmit = async e => {
  e.preventDefault();
  setAlert('adminLoginError', '');
  try {
    await api('/api/admin/login', { password: $('adminPasswordInput').value });
    $('adminPasswordInput').value = '';
    await loadAdminOverview();
  } catch (err) {
    setAlert('adminLoginError', err.message, 'err');
  }
};

$('adminLogoutBtn').onclick = async () => {
  await api('/api/admin/logout', {});
  state.admin.authenticated = false;
  state.admin.data = null;
  await loadAdminOverview();
};

$('adminRefreshBtn').onclick = () => loadAdminOverview();

let resetDatabaseStep = 0;

function openResetDatabaseDialog() {
  resetDatabaseStep = 1;
  $('resetDialogTitle').textContent = 'Xóa sạch toàn bộ dữ liệu bình chọn?';
  $('resetDialogText').textContent = 'Phiếu, kết quả, bản nháp và các phiên đăng nhập sẽ bị xóa. Một bản sao lưu trước khi reset sẽ được tạo tự động.';
  $('resetDatabaseConfirmBtn').textContent = 'Tiếp tục xác nhận';
  $('resetDatabaseConfirmBtn').disabled = false;
  setAlert('resetDatabaseError', '');
  $('resetDatabaseModal').showModal();
}

$('adminResetBtn').onclick = openResetDatabaseDialog;
$('resetDatabaseCancelBtn').onclick = () => $('resetDatabaseModal').close();

$('resetDatabaseConfirmBtn').onclick = async () => {
  if (resetDatabaseStep === 1) {
    resetDatabaseStep = 2;
    $('resetDialogTitle').textContent = 'Bạn có chắc chắn muốn reset data?';
    $('resetDialogText').textContent = 'Đây là xác nhận lần hai. Sau khi tiếp tục, trang admin sẽ đăng xuất và dữ liệu đang hoạt động trở về 0.';
    $('resetDatabaseConfirmBtn').textContent = 'Xóa sạch dữ liệu ngay';
    return;
  }

  $('resetDatabaseConfirmBtn').disabled = true;
  setAlert('resetDatabaseError', '');
  try {
    await api('/api/admin/reset-database', { confirmation: 'RESET_ALL_DATA' });
    $('resetDatabaseModal').close();
    state.admin.authenticated = false;
    state.admin.data = null;
    state.me = { authenticated: false };
    state.draft = {};
    renderVotingView();
    await loadAdminOverview();
  } catch (err) {
    setAlert('resetDatabaseError', err.message, 'err');
    $('resetDatabaseConfirmBtn').disabled = false;
  }
};

document.querySelectorAll('.filter-tab').forEach(tab => {
  tab.onclick = () => {
    state.admin.filter = tab.dataset.filter;
    document.querySelectorAll('.filter-tab').forEach(t => t.classList.toggle('active', t === tab));
    renderAdminMembersTable();
  };
});

$('adminMemberSearch').oninput = e => {
  state.admin.search = e.target.value;
  renderAdminMembersTable();
};

function downloadCsv(filename, rows) {
  const csvCell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = '\ufeff' + rows.map(r => r.map(csvCell).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

$('exportResultsCsv').onclick = () => {
  const data = state.admin.data;
  if (!data) return;
  const rows = [['Hạng mục', 'Ứng viên / Dự án', 'Số phiếu']];
  for (const cat of data.categories) {
    for (const item of cat.items) {
      rows.push([cat.name, item.name, data.tally[item.id] || 0]);
    }
  }
  downloadCsv('JCI-SSG-2026-ket-qua-binh-chon.csv', rows);
};

$('exportMembersCsv').onclick = () => {
  const data = state.admin.data;
  if (!data) return;
  const rows = [['STT', 'Họ tên hội viên', 'Trạng thái', 'Thời gian hoàn tất']];
  for (const m of data.members) {
    rows.push([m.id, m.name, m.voted ? 'Đã vote thành công' : 'Chưa vote', m.voted ? formatDateTime(m.votedAt) : '']);
  }
  downloadCsv('JCI-SSG-2026-trang-thai-hoi-vien.csv', rows);
};

// ==================== NAVIGATION & MODALS ====================
$('navVoting').onclick = () => setView('voting');
$('navAdmin').onclick = () => setView('admin');
$('brandHome').onclick = e => {
  e.preventDefault();
  setView('voting');
};

$('imageModal').onclick = () => $('imageModal').close();
$('profileModalClose').onclick = () => $('profileModal').close();
$('profileModal').onclick = e => {
  if (e.target === $('profileModal')) $('profileModal').close();
};
$('confirmModal').onclick = e => {
  if (e.target === $('confirmModal')) $('confirmModal').close();
};

$('resetDatabaseModal').onclick = e => {
  if (e.target === $('resetDatabaseModal')) $('resetDatabaseModal').close();
};

// ==================== BOOTSTRAP ====================
async function init() {
  const [catalog, me] = await Promise.all([
    api('/api/catalog'),
    api('/api/me')
  ]);
  state.categories = catalog.categories;
  state.totalEligibleMembers = catalog.totalEligibleMembers ?? 39;
  if (catalog.votingDeadlineMs) {
    state.votingDeadlineMs = catalog.votingDeadlineMs;
  }
  if (catalog.serverNow) {
    state.serverOffsetMs = catalog.serverNow - Date.now();
  }
  state.isVotingOpen = typeof catalog.isVotingOpen === 'boolean'
    ? catalog.isVotingOpen
    : (Date.now() + state.serverOffsetMs) < state.votingDeadlineMs;
  state.me = me;
  state.draft = me.draft || {};

  startCountdownTimer();
  renderVotingView();
  if (state.view === 'admin') {
    setView('admin');
  }
}

init().catch(err => {
  console.error(err);
});
// v2
