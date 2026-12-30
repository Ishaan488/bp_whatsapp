const pluralRules = new Intl.PluralRules('en-US');

function pluralize(count, singular, plural) {
  const n = Number(count || 0);
  return `${n} ${pluralRules.select(n) === 'one' ? singular : plural}`;
}

const state = {
  status: null,
  drafts: [],
  activeDraftId: null,
  activeDraftDryRunOnly: false,
  contacts: [],
  counts: { total: 0, ready: 0, saved: 0, opted_out: 0, manual_excluded: 0 },
  filter: 'ready',
  search: '',
  genMode: 'history',
  genLanguage: 'hi',
  selectedTheme: 'auto',
  selectedOrientation: 'portrait',
  activeTab: 'compose',
  isDirty: false,
  pollTimer: null,
  opacityTimer: null,
  pendingResume: false,
  toast: {
    timer: null,
    remainingMs: 0,
    startedAt: 0,
    paused: false,
  },
};

const el = (id) => document.getElementById(id);

function setButtonBusy(btn, busy, busyLabel = 'Working…') {
  if (!btn) return;
  if (busy) {
    if (!btn.dataset.origHtml) {
      btn.dataset.origHtml = btn.innerHTML;
    }
    btn.disabled = true;
    btn.classList.add('is-busy');
    btn.innerHTML = `<span class="btn-spinner" aria-hidden="true"></span><span>${escapeHtml(busyLabel)}</span>`;
  } else {
    btn.classList.remove('is-busy');
    if (btn.dataset.origHtml) {
      btn.innerHTML = btn.dataset.origHtml;
      delete btn.dataset.origHtml;
    }
    btn.disabled = false;
  }
}

function setProofShimmer(visible, message = 'Rendering proof…') {
  const shimmer = el('previewShimmer');
  const label = el('shimmerLabel');
  if (label && message) label.textContent = message;
  if (shimmer) shimmer.classList.toggle('hidden', !visible);
}

function hideBootSkeleton() {
  const skel = el('previewBootSkeleton');
  if (skel) skel.classList.add('hidden');
}

function haptic(ms = 10) {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(ms);
    }
  } catch {
    // Unsupported
  }
}

/* Theme Management (Light / Dark + circular View Transition reveal from toggle button) */
function applyTheme(theme) {
  const isDark = theme === 'dark';
  document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
  el('iconSun').classList.toggle('hidden', !isDark);
  el('iconMoon').classList.toggle('hidden', isDark);
  const meta = el('metaThemeColor');
  if (meta) {
    meta.setAttribute('content', isDark ? '#121110' : '#e9e3d8');
  }
  try {
    localStorage.setItem('pb_theme', isDark ? 'dark' : 'light');
  } catch {
    // Storage unavailable
  }
}

function toggleThemeAnimated(triggerEl) {
  const current = document.documentElement.getAttribute('data-theme') || 'light';
  const next = current === 'dark' ? 'light' : 'dark';
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (typeof document.startViewTransition !== 'function' || reducedMotion) {
    applyTheme(next);
    return;
  }

  const rect = triggerEl?.getBoundingClientRect();
  const x = rect ? rect.left + rect.width / 2 : window.innerWidth - 40;
  const y = rect ? rect.top + rect.height / 2 : 28;
  const endRadius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y),
  );

  const transition = document.startViewTransition(() => {
    applyTheme(next);
  });

  transition.ready.then(() => {
    document.documentElement.animate(
      {
        clipPath: [
          `circle(0px at ${x}px ${y}px)`,
          `circle(${endRadius}px at ${x}px ${y}px)`,
        ],
      },
      {
        duration: 460,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        pseudoElement: '::view-transition-new(root)',
      },
    );
  }).catch(() => {
    // Fallback already applied
  });
}

function updateDeskTabIndicator(animate = true) {
  const indicator = el('deskTabIndicator');
  const activeTab = document.querySelector('.desk-tab.active');
  if (!indicator || !activeTab) return;

  const tabsRect = activeTab.parentElement.getBoundingClientRect();
  const tabRect = activeTab.getBoundingClientRect();
  if (tabRect.width === 0) return;

  if (!animate) {
    indicator.style.transition = 'none';
  }
  indicator.style.width = `${Math.round(tabRect.width)}px`;
  indicator.style.transform = `translateX(${Math.round(tabRect.left - tabsRect.left)}px)`;
  indicator.style.opacity = '1';
  if (!animate) {
    indicator.getBoundingClientRect();
    indicator.style.transition = '';
  }
}

function initTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'light';
  el('iconSun').classList.toggle('hidden', current !== 'dark');
  el('iconMoon').classList.toggle('hidden', current === 'dark');
}

/* Sonner-inspired Toast (pauses on hover/focus and when tab is hidden) */
function clearToastTimer() {
  if (state.toast.timer) {
    clearTimeout(state.toast.timer);
    state.toast.timer = null;
  }
}

function hideToast() {
  clearToastTimer();
  const toast = el('toast');
  toast.dataset.open = 'false';
  toast.setAttribute('aria-hidden', 'true');
  state.toast.remainingMs = 0;
  state.toast.paused = false;
}

function scheduleToastDismiss(ms) {
  clearToastTimer();
  state.toast.remainingMs = ms;
  state.toast.startedAt = Date.now();
  state.toast.timer = setTimeout(hideToast, ms);
}

function pauseToast() {
  if (el('toast').dataset.open !== 'true' || state.toast.paused) return;
  const elapsed = Date.now() - state.toast.startedAt;
  state.toast.remainingMs = Math.max(800, state.toast.remainingMs - elapsed);
  state.toast.paused = true;
  clearToastTimer();
}

function resumeToast() {
  if (el('toast').dataset.open !== 'true' || !state.toast.paused) return;
  state.toast.paused = false;
  scheduleToastDismiss(state.toast.remainingMs || 1800);
}

function showToast(message, isError = false, durationMs = 3600) {
  const toast = el('toast');
  toast.textContent = message;
  toast.classList.toggle('toast-error', isError);
  toast.dataset.open = 'true';
  toast.setAttribute('aria-hidden', 'false');
  state.toast.paused = false;
  scheduleToastDismiss(durationMs);
}

function showBanner(text, { isError = false, showReconnect = false } = {}) {
  const banner = el('alertBanner');
  el('alertBannerText').textContent = text;
  banner.classList.toggle('banner-error', isError);
  el('alertBannerLink').classList.toggle('hidden', !showReconnect);
  banner.classList.remove('hidden');
}

function hideBanner() {
  el('alertBanner').classList.add('hidden');
}

function formatStatusLabel(raw) {
  const clean = String(raw || '').replace(/_/g, ' ').trim();
  if (!clean) return '';
  return clean[0].toUpperCase() + clean.slice(1);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 12 && digits.startsWith('91')) {
    return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  }
  return `+${digits}`;
}

/* Smart Timestamp (ui-cheatsheet.md: relative within 7 days, absolute date after a week) */
function formatSmartTimestamp(iso) {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';

  const diffMs = Date.now() - d.getTime();
  if (diffMs < 0) {
    return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;

  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs < 24) return `${diffHrs}h ago`;

  const diffDays = Math.floor(diffHrs / 24);
  if (diffDays <= 7) return `${diffDays}d ago`;

  return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

function setOverlayOpen(id, open) {
  const node = el(id);
  node.dataset.open = open ? 'true' : 'false';
  node.setAttribute('aria-hidden', open ? 'false' : 'true');
  syncBodyScrollLock();
}

function syncBodyScrollLock() {
  const anyOpen =
    el('settingsBackdrop').dataset.open === 'true' ||
    el('confirmModal').dataset.open === 'true' ||
    el('loginModal').dataset.open === 'true';
  document.documentElement.classList.toggle('no-scroll', anyOpen);
  document.body.classList.toggle('no-scroll', anyOpen);
}

async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });

  if (res.status === 401) {
    setOverlayOpen('loginModal', true);
    throw new Error('Admin login required.');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (HTTP ${res.status})`);
    err.data = data;
    throw err;
  }
  return data;
}

function setActiveTab(tab) {
  if (!['compose', 'audience', 'send'].includes(tab)) return;
  state.activeTab = tab;

  const workspace = document.querySelector('.workspace');
  if (workspace) workspace.dataset.activeTab = tab;

  document.querySelectorAll('.desk-tab').forEach((btn) => {
    const isActive = btn.dataset.tab === tab;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', String(isActive));
  });

  document.querySelectorAll('.mobile-nav-item').forEach((btn) => {
    const isActive = btn.dataset.tab === tab;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', String(isActive));
  });

  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `panel${tab[0].toUpperCase()}${tab.slice(1)}`);
  });

  requestAnimationFrame(() => updateDeskTabIndicator(true));

  if (window.innerWidth < 1024) {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
}

function setDirty(flag) {
  state.isDirty = Boolean(flag);
  el('dirtyBadge').classList.toggle('hidden', !state.isDirty);
  el('tabDirtyDot').classList.toggle('hidden', !state.isDirty);
  el('mobDirtyDot').classList.toggle('hidden', !state.isDirty);
}

function getSelectedSendMode() {
  const checked = document.querySelector('input[name="sendMode"]:checked');
  return checked ? checked.value : 'image';
}

function getActiveDraft() {
  return state.drafts.find((d) => d.id === state.activeDraftId) || null;
}

function updateLineCounter() {
  const lines = el('fieldBody')
    .value.split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean).length;
  const counter = el('lineCounter');
  counter.textContent = `${pluralize(lines, 'line', 'lines')} · 5 ideal`;
  counter.classList.toggle('hint-ok', lines >= 4 && lines <= 5);
  counter.classList.toggle('hint-warn', lines > 6);
}

function updateSendModeUi() {
  const mode = getSelectedSendMode();
  el('templateFields').classList.toggle('hidden', mode !== 'template');
}

function updateSendIndicators() {
  const draft = getActiveDraft();
  const running = Boolean(state.status?.broadcast?.running);
  const partialFailed = Boolean(draft && draft.status === 'partial_failed');

  const deskDot = el('tabSendDot');
  const mobDot = el('mobSendDot');
  if (running) {
    deskDot.className = 'tab-dot dot-live';
    mobDot.className = 'mob-dot dot-live';
  } else if (partialFailed) {
    deskDot.className = 'tab-dot dot-warn';
    mobDot.className = 'mob-dot dot-warn';
  } else {
    deskDot.className = 'tab-dot hidden';
    mobDot.className = 'mob-dot hidden';
  }
}

function updateApproveButtons() {
  const draft = getActiveDraft();
  const ready = Number(state.counts.ready || 0);
  const running = Boolean(state.status?.broadcast?.running);

  el('tabAudienceBadge').textContent = String(ready);
  el('mobAudienceBadge').textContent = String(ready);
  el('mobileSummaryMeta').textContent = `${pluralize(ready, 'unsaved recipient', 'unsaved recipients')} ready`;

  const btnSend = el('btnApproveSend');
  btnSend.textContent = running
    ? 'Broadcast in progress…'
    : `Approve & send to ${pluralize(ready, 'contact', 'contacts')}`;
  btnSend.disabled = !draft || ready === 0 || running;

  el('btnTestAdmin').disabled = !draft || running;

  const canResume = Boolean(draft && draft.status === 'partial_failed' && !running);
  el('btnResumeSend').classList.toggle('hidden', !canResume);

  updateSendIndicators();
  updateDeskTabIndicator(false);
}

function renderStatus() {
  const s = state.status;
  if (!s) return;

  const isDry = Boolean(s.dryRun);
  const envClass = isDry ? 'env-badge env-dry' : 'env-badge env-live';
  const envText = isDry ? 'DRY RUN' : 'LIVE';

  el('pillMode').textContent = envText;
  el('pillMode').className = envClass;
  el('broadcastModeTag').textContent = envText;
  el('broadcastModeTag').className = envClass;
  el('sysModeValue').textContent = envText;
  el('sysModeValue').className = envClass;

  el('sysWaValue').textContent = s.whatsapp.configured
    ? `Connected (${s.whatsapp.apiVersion})`
    : 'Not configured';
  el('sysGeminiValue').textContent = s.gemini.configured
    ? s.gemini.primaryModel
    : 'Sample mode (no key)';

  el('geminiHint').textContent = s.gemini.configured
    ? `Powered by ${s.gemini.primaryModel}`
    : 'Local sample mode — add GEMINI_API_KEY in .env for live AI copy.';

  const g = s.google;
  const gTag = el('pillGoogle');
  const gMeta = el('googleSyncMeta');
  const connectLink = el('linkGoogleAuth');
  const disconnectBtn = el('btnGoogleDisconnect');
  const syncBtn = el('btnSyncContacts');
  const settingsDot = el('settingsDot');

  if (!g.configured) {
    gTag.textContent = g.mockPhoneCount > 0 ? `Mock: ${g.mockPhoneCount}` : 'Not set';
    gTag.className = 'status-tag';
    gMeta.textContent =
      g.mockPhoneCount > 0
        ? `Using ${pluralize(g.mockPhoneCount, 'mock saved number', 'mock saved numbers')} for local testing.`
        : 'Add Google OAuth credentials in .env or use the mock saved list below.';
    connectLink.classList.add('hidden');
    disconnectBtn.classList.add('hidden');
    syncBtn.disabled = true;
    settingsDot.className = g.mockPhoneCount > 0 ? 'status-dot dot-ok' : 'status-dot hidden';
  } else if (g.reconnectRequired) {
    gTag.textContent = 'Reconnect';
    gTag.className = 'status-tag status-reconnect';
    gMeta.textContent = g.lastError || 'Refresh token expired. Please reconnect Google Contacts.';
    connectLink.textContent = 'Reconnect Google';
    connectLink.classList.remove('hidden');
    disconnectBtn.classList.remove('hidden');
    syncBtn.disabled = false;
    settingsDot.className = 'status-dot dot-warn';
    showBanner(g.lastError || 'Google OAuth token expired. Please reconnect Google Contacts.', {
      isError: true,
      showReconnect: true,
    });
  } else if (g.connected) {
    gTag.textContent = 'Connected';
    gTag.className = 'status-tag status-connected';
    gMeta.textContent = `${pluralize(g.googlePhoneCount, 'saved number', 'saved numbers')} · Synced ${formatSmartTimestamp(g.lastSyncedAt)}`;
    connectLink.classList.add('hidden');
    disconnectBtn.classList.remove('hidden');
    syncBtn.disabled = false;
    settingsDot.className = 'status-dot dot-ok';
  } else {
    gTag.textContent = 'Disconnected';
    gTag.className = 'status-tag';
    gMeta.textContent = 'Connect your Google account to auto-sync saved contacts.';
    connectLink.textContent = 'Connect Google';
    connectLink.classList.remove('hidden');
    disconnectBtn.classList.add('hidden');
    syncBtn.disabled = true;
    settingsDot.className = 'status-dot hidden';
  }

  const cronEnabled = Boolean(s.scheduler.enabled);
  el('btnToggleCron').setAttribute('aria-checked', String(cronEnabled));
  const nextLabel = s.scheduler.nextRun ? ` · Next ${formatSmartTimestamp(s.scheduler.nextRun)}` : '';
  el('cronMetaText').textContent = `${s.scheduler.schedule} (${s.scheduler.timezone})${nextLabel}. Creates pending draft only.`;

  if (!el('templateNameInput').value && s.whatsapp.templateName) {
    el('templateNameInput').value = s.whatsapp.templateName;
  }
  if (!el('templateLangInput').value && s.whatsapp.templateLang) {
    el('templateLangInput').value = s.whatsapp.templateLang;
  }

  updateApproveButtons();
}

function renderDraftSelector() {
  const select = el('draftSelect');
  const active = getActiveDraft();

  if (state.drafts.length === 0) {
    select.innerHTML = '<option value="">No drafts yet</option>';
    el('draftStatusBadge').classList.add('hidden');
    el('mobileSummaryTitle').textContent = 'No draft selected';
    return;
  }

  select.innerHTML = state.drafts
    .map((d) => {
      const dateStr = d.mode === 'article' && d.created_at ? `${d.created_at.slice(5, 10)} · ` : '';
      return `<option value="${d.id}" ${d.id === state.activeDraftId ? 'selected' : ''}>#${d.id} · ${dateStr}${escapeHtml(d.title)}</option>`;
    })
    .join('');

  const badge = el('draftStatusBadge');
  if (active) {
    const isDryOnlySent = active.status === 'sent' && state.activeDraftDryRunOnly;
    badge.textContent = isDryOnlySent ? 'Dry run' : formatStatusLabel(active.status);
    badge.className = `status-tag ${isDryOnlySent ? 'status-dryrun' : `status-${active.status}`}`;
    badge.classList.remove('hidden');
    el('mobileSummaryTitle').textContent = `#${active.id} · ${active.title}`;
  } else {
    badge.classList.add('hidden');
    el('mobileSummaryTitle').textContent = 'No draft selected';
  }
}

function syncThemeSwatches(themeId, draft = null) {
  state.selectedTheme = themeId || 'auto';
  document.querySelectorAll('.theme-swatch[data-theme-id]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.themeId === state.selectedTheme);
  });

  const preview = draft?.topic_theme_preview;
  const labelEl = el('swatchAutoLabel');
  const chipEl = el('swatchAutoChip');
  if (preview && labelEl && chipEl) {
    labelEl.textContent = `Topic auto · ${preview.label}`;
    const spans = chipEl.querySelectorAll('span');
    if (Array.isArray(preview.swatch) && spans.length === 3) {
      spans[0].style.background = preview.swatch[0];
      spans[1].style.background = preview.swatch[1];
      spans[2].style.background = preview.swatch[2];
    }
  } else if (labelEl) {
    labelEl.textContent = 'Topic auto';
  }
}

function syncOrientationUi(orientation) {
  state.selectedOrientation = orientation === 'landscape' ? 'landscape' : 'portrait';
  const isLand = state.selectedOrientation === 'landscape';
  document.querySelectorAll('[data-orientation]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.orientation === state.selectedOrientation);
  });
  el('previewFrame').classList.toggle('is-landscape', isLand);
  el('proofSpec').textContent = isLand ? '1440 × 1080 · 4:3 PNG' : '1080 × 1350 · 4:5 PNG';
}

function showPhotoCandidatesSkeleton() {
  const wrap = el('photoCandidatesWrap');
  const grid = el('photoCandidatesGrid');
  wrap.classList.remove('hidden');
  grid.innerHTML = Array.from({ length: 6 }, () => '<div class="skel-card" aria-hidden="true"></div>').join('');
}

function renderPhotoCandidates(candidates = [], selectedUrl = null) {
  const wrap = el('photoCandidatesWrap');
  const grid = el('photoCandidatesGrid');
  if (!Array.isArray(candidates) || candidates.length <= 1) {
    wrap.classList.add('hidden');
    grid.innerHTML = '';
    return;
  }

  wrap.classList.remove('hidden');
  grid.innerHTML = candidates
    .map((c) => {
      const isSelected = selectedUrl && c.url === selectedUrl;
      return `
        <button
          type="button"
          class="photo-cand-btn ${isSelected ? 'active' : ''}"
          data-cand-url="${escapeHtml(c.url)}"
          data-cand-title="${escapeHtml(c.title || '')}"
          title="${escapeHtml(c.title || 'Select photograph')}"
        >
          <img src="${escapeHtml(c.thumbUrl || c.url)}" alt="${escapeHtml(c.title || '')}" loading="lazy" referrerpolicy="no-referrer" />
          <span class="photo-cand-caption">${escapeHtml(c.title || 'Photo')}</span>
        </button>
      `;
    })
    .join('');

  // Gracefully hide any broken remote thumbnail instead of showing a broken-image icon
  grid.querySelectorAll('img').forEach((img) => {
    img.addEventListener('error', () => {
      const card = img.closest('.photo-cand-btn');
      if (card) card.remove();
      if (!grid.querySelector('.photo-cand-btn')) {
        wrap.classList.add('hidden');
      }
    });
  });
}

function syncBackgroundControls(draft) {
  const hasDraft = Boolean(draft);
  const hasBg = Boolean(draft?.bg_image_path);
  const rawPct = Math.round(
    (Number.isFinite(Number(draft?.bg_opacity)) ? Number(draft.bg_opacity) : 0.96) * 100,
  );
  const clampedPct = Math.max(20, Math.min(100, rawPct));

  el('fieldIllustrationPrompt').value = draft?.illustration_prompt || '';
  el('fieldBgOpacity').value = String(clampedPct);
  el('bgOpacityValue').textContent = `${clampedPct}%`;
  el('bgStatusHint').textContent = hasBg ? 'Real photo active' : 'No photo';

  el('btnGenIllustration').disabled = !hasDraft;
  el('btnUploadIllustration').disabled = !hasDraft;
  el('fieldBgOpacity').disabled = !hasDraft || !hasBg;
  el('btnRemoveIllustration').classList.toggle('hidden', !hasBg);
}

function populateDraftForm() {
  const draft = getActiveDraft();
  const img = el('posterPreview');
  const empty = el('previewEmpty');
  const saveBtn = el('btnSaveDraft');
  const dlBtn = el('btnDownloadPng');

  hideBootSkeleton();

  if (!draft) {
    img.classList.add('hidden');
    empty.classList.remove('hidden');
    setProofShimmer(false);
    el('mobileSummaryThumb').classList.add('hidden');
    el('mobileSummaryEmpty').classList.remove('hidden');
    saveBtn.disabled = true;
    dlBtn.classList.add('disabled');
    dlBtn.href = '#';
    el('fieldBadge').value = '';
    el('fieldTitle').value = '';
    el('fieldBody').value = '';
    el('fieldCaption').value = '';
    syncThemeSwatches(state.selectedTheme, null);
    syncOrientationUi(state.selectedOrientation);
    syncBackgroundControls(null);
    renderPhotoCandidates([]);
    setDirty(false);
    updateLineCounter();
    updateApproveButtons();
    return;
  }

  el('fieldBadge').value = draft.badge_text || '';
  el('fieldTitle').value = draft.title || '';
  el('fieldBody').value = draft.body_text || '';
  el('fieldCaption').value = draft.caption || '';
  syncThemeSwatches(draft.theme || 'auto', draft);
  syncOrientationUi(draft.orientation || 'portrait');
  syncBackgroundControls(draft);
  renderPhotoCandidates([]);
  setDirty(false);
  updateLineCounter();

  saveBtn.disabled = false;
  dlBtn.classList.remove('disabled');
  dlBtn.href = `/api/drafts/${draft.id}/poster.png`;
  dlBtn.download = `poster-draft-${draft.id}.png`;

  loadPosterPreview(draft.id);
  updateApproveButtons();
}

function loadPosterPreview(draftId, shimmerText = 'Generating poster…') {
  const img = el('posterPreview');
  const empty = el('previewEmpty');
  const mobThumb = el('mobileSummaryThumb');
  const mobEmpty = el('mobileSummaryEmpty');
  const url = `/api/drafts/${draftId}/poster.png?t=${Date.now()}`;

  hideBootSkeleton();
  empty.classList.add('hidden');
  img.classList.add('is-loading');
  setProofShimmer(true, shimmerText);

  img.onload = () => {
    setProofShimmer(false);
    img.classList.remove('hidden', 'is-loading');
    mobThumb.src = url;
    mobThumb.classList.remove('hidden');
    mobEmpty.classList.add('hidden');
  };
  img.onerror = () => {
    setProofShimmer(false);
    img.classList.remove('is-loading');
    showToast('Failed to render poster PNG. Check server logs.', true);
  };
  img.src = url;
}

function updateFilterPillCounts() {
  const c = state.counts;
  const map = {
    ready: c.ready,
    saved: c.saved,
    opted_out: c.opted_out,
    manual_excluded: c.manual_excluded,
    total: c.total,
  };
  document.querySelectorAll('.pill-n[data-count]').forEach((node) => {
    const key = node.dataset.count;
    node.textContent = String(map[key] ?? 0);
  });
}

function renderContacts() {
  const c = state.counts;
  el('kpiTotal').textContent = String(c.total);
  el('kpiSaved').textContent = String(c.saved);
  el('kpiExcluded').textContent = String(c.opted_out + c.manual_excluded);
  el('kpiReady').textContent = String(c.ready);
  updateFilterPillCounts();

  const list = el('contactsList');
  if (state.contacts.length === 0) {
    if (state.search) {
      list.innerHTML = `
        <div class="list-empty">
          <span>No contacts match "${escapeHtml(state.search)}".</span>
          <button type="button" class="btn btn-secondary btn-xs" data-empty-action="clear-search">Clear search</button>
        </div>
      `;
    } else if (state.filter === 'ready') {
      list.innerHTML = `
        <div class="list-empty">
          <span>No unsaved recipients ready yet.</span>
          <button type="button" class="btn btn-primary btn-xs" data-empty-action="add-test">+ Add test contact</button>
        </div>
      `;
    } else {
      list.innerHTML = '<div class="list-empty"><span>No contacts in this category.</span></div>';
    }
    updateApproveButtons();
    return;
  }

  list.innerHTML = state.contacts
    .map((contact) => {
      const checked = contact.status === 'ready' ? 'checked' : '';
      const disabled = contact.status === 'saved' || contact.status === 'opted_out' ? 'disabled' : '';
      const displayId = contact.phone ? formatPhone(contact.phone) : contact.bsuid || '—';

      const subTags = [];
      if (contact.is_bsuid_only) subTags.push('<span class="bsuid-tag">BSUID</span>');
      if (contact.username) subTags.push(`<span class="meta-hint">@${escapeHtml(contact.username)}</span>`);

      const actions = [];
      if (contact.status === 'opted_out') {
        actions.push(
          `<button type="button" class="btn btn-ghost btn-xs" data-action="opt-in" data-id="${contact.id}">Opt in</button>`,
        );
      }
      if (contact.source === 'manual_test') {
        actions.push(
          `<button type="button" class="btn-danger-ghost" data-action="delete" data-id="${contact.id}">Remove</button>`,
        );
      }

      return `
        <div class="list-row contacts-grid">
          <div class="cell-center cell-check-area">
            <label class="check-hit" title="${disabled ? 'Saved and opted-out contacts cannot be included' : 'Include in broadcast'}">
              <input
                type="checkbox"
                data-action="toggle-exclude"
                data-id="${contact.id}"
                ${checked}
                ${disabled}
                aria-label="Include ${escapeHtml(displayId)}"
              />
            </label>
          </div>
          <div class="id-stack cell-id-area">
            <span class="mono">${escapeHtml(displayId)}</span>
            ${subTags.length ? `<div class="sub-tags">${subTags.join('')}</div>` : ''}
          </div>
          <div class="cell-name-area">${escapeHtml(contact.display_name || '—')}</div>
          <div class="cell-status-area">
            <span class="status-tag status-${contact.status}">${formatStatusLabel(contact.status)}</span>
          </div>
          <div class="cell-right cell-action-area">${actions.join('')}</div>
        </div>
      `;
    })
    .join('');

  updateApproveButtons();
}

function renderLogsPayload(payload) {
  const { summary, logs, broadcast, draftStatus } = payload;

  const isDryRunRow = (row) => String(row?.wa_message_id || '').startsWith('wamid.dryrun_');
  const dryRunCount = Array.isArray(logs) ? logs.filter(isDryRunRow).length : 0;
  const totalLogs = Array.isArray(logs) ? logs.length : 0;
  const prevDryOnly = state.activeDraftDryRunOnly;
  state.activeDraftDryRunOnly = totalLogs > 0 && dryRunCount === totalLogs;

  const activeDraft = getActiveDraft();
  if (activeDraft && ((draftStatus && activeDraft.status !== draftStatus) || prevDryOnly !== state.activeDraftDryRunOnly)) {
    if (draftStatus) activeDraft.status = draftStatus;
    renderDraftSelector();
  }

  const progressWrap = el('progressWrap');
  if (broadcast && (broadcast.running || (broadcast.draftId === state.activeDraftId && broadcast.total > 0))) {
    progressWrap.classList.remove('hidden');
    const pct = broadcast.total > 0 ? Math.round((broadcast.processed / broadcast.total) * 100) : 0;
    el('progressFill').style.width = `${pct}%`;
    el('progressLabel').textContent = broadcast.running
      ? `Sending to ${formatPhone(broadcast.currentRecipient) || broadcast.currentRecipient || '…'}`
      : `Finished · ${broadcast.sent} sent, ${broadcast.failed} failed`;
    el('progressStats').textContent = `${broadcast.processed} / ${broadcast.total}`;
  } else {
    progressWrap.classList.add('hidden');
  }

  if (summary && summary.total > 0) {
    if (state.activeDraftDryRunOnly) {
      el('logSummaryText').textContent = `${pluralize(dryRunCount, 'dry-run test', 'dry-run tests')} · No live sends yet`;
    } else if (dryRunCount > 0) {
      const liveSent = Math.max(0, summary.sent - dryRunCount);
      el('logSummaryText').textContent =
        `Live: Sent ${liveSent} · Delivered ${summary.delivered} · Read ${summary.read} · Failed ${summary.failed} (${dryRunCount} dry-run)`;
    } else {
      el('logSummaryText').textContent =
        `Sent ${summary.sent} · Delivered ${summary.delivered} · Read ${summary.read} · Failed ${summary.failed}`;
    }
  } else {
    el('logSummaryText').textContent = 'No sends recorded for this draft.';
  }

  const list = el('logsList');
  if (!logs || logs.length === 0) {
    list.innerHTML =
      '<div class="list-empty"><span>No deliveries recorded yet. Use "Send test to me" or "Approve &amp; send" above.</span></div>';
  } else {
    list.innerHTML = logs
      .map((row) => {
        const displayRec = /^\d{7,15}$/.test(row.recipient_identifier)
          ? formatPhone(row.recipient_identifier)
          : row.recipient_identifier;

        const isDry = isDryRunRow(row);
        const statusClass = isDry ? 'status-dryrun' : `status-${row.status}`;
        const statusLabel = isDry ? 'Dry run' : formatStatusLabel(row.status);

        const details =
          row.status === 'failed'
            ? `${row.error_code ? `[${escapeHtml(row.error_code)}] ` : ''}${escapeHtml(row.error_message || 'Failed')}${row.error_hint ? `<span class="error-hint">${escapeHtml(row.error_hint)}</span>` : ''}`
            : `<span class="mono">${escapeHtml(row.wa_message_id || '—')}</span>`;

        return `
          <div class="list-row logs-grid">
            <div class="mono log-rec">${escapeHtml(displayRec)}</div>
            <div class="log-status"><span class="status-tag ${statusClass}">${statusLabel}</span></div>
            <div class="log-msg">${details}</div>
            <div class="cell-right meta-hint tabular log-time">${formatSmartTimestamp(row.attempted_at)}</div>
          </div>
        `;
      })
      .join('');
  }

  if (state.status) {
    const wasRunning = Boolean(state.status.broadcast?.running);
    state.status.broadcast = broadcast;
    if (wasRunning && broadcast && !broadcast.running && broadcast.draftId === state.activeDraftId) {
      haptic(14);
      showToast(
        `Broadcast finished: ${broadcast.sent} sent${broadcast.failed ? `, ${broadcast.failed} failed` : ''}.`,
        broadcast.failed > 0,
      );
    }
  }
  updateApproveButtons();
}

async function loadStatus() {
  state.status = await apiFetch('/api/status');
  renderStatus();
}

async function loadContacts() {
  const params = new URLSearchParams({
    filter: state.filter,
    q: state.search,
  });
  const data = await apiFetch(`/api/contacts?${params.toString()}`);
  state.contacts = data.contacts || [];
  state.counts = data.counts || state.counts;
  renderContacts();
}

async function loadMockSavedIntoDrawer() {
  try {
    const res = await apiFetch('/api/google/mock-saved');
    el('mockSavedTextarea').value = (res.phones || []).join('\n');
  } catch {
    // Non-blocking
  }
}

async function loadDrafts(selectId = null) {
  const data = await apiFetch('/api/drafts');
  state.drafts = data.drafts || [];
  if (selectId && state.drafts.some((d) => d.id === selectId)) {
    state.activeDraftId = selectId;
  } else if (!state.drafts.some((d) => d.id === state.activeDraftId)) {
    state.activeDraftId = state.drafts[0]?.id ?? null;
  }
  renderDraftSelector();
  populateDraftForm();
  await loadLogs();
}

async function loadLogs() {
  if (!state.activeDraftId) {
    el('logsList').innerHTML = '<div class="list-empty">Select or generate a draft first.</div>';
    el('logSummaryText').textContent = 'No draft selected.';
    el('progressWrap').classList.add('hidden');
    return;
  }
  const payload = await apiFetch(`/api/drafts/${state.activeDraftId}/logs`);
  renderLogsPayload(payload);
  if (payload.broadcast?.running) {
    startPolling();
  } else {
    stopPolling();
  }
}

function startPolling() {
  if (state.pollTimer) return;
  state.pollTimer = setInterval(async () => {
    try {
      await loadLogs();
      await loadStatus();
    } catch {
      stopPolling();
    }
  }, 1200);
}

function stopPolling() {
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

function openSettingsDrawer() {
  setOverlayOpen('settingsBackdrop', true);
  loadMockSavedIntoDrawer();
}

function closeSettingsDrawer() {
  setOverlayOpen('settingsBackdrop', false);
}

function openConfirmModal(resume = false) {
  const draft = getActiveDraft();
  if (!draft) return;

  state.pendingResume = resume;
  const sendMode = getSelectedSendMode();
  const isDry = Boolean(state.status?.dryRun);

  el('modalThumb').src = `/api/drafts/${draft.id}/poster.png?t=${Date.now()}`;
  el('modalDraftTitle').textContent = `#${draft.id} — ${draft.title}`;
  el('modalRecipientCount').textContent = resume
    ? 'Remaining / failed only'
    : pluralize(state.counts.ready, 'unsaved contact', 'unsaved contacts');
  el('modalSendMode').textContent =
    sendMode === 'template'
      ? `Template (${el('templateNameInput').value.trim() || state.status.whatsapp.templateName})`
      : 'Image (24h Window)';

  el('modalEnvBadge').textContent = isDry ? 'DRY RUN' : 'LIVE SEND';
  el('modalEnvBadge').className = isDry ? 'env-badge env-dry' : 'env-badge env-live';
  el('confirmTitle').textContent = resume ? 'Resume failed / remaining' : 'Confirm poster broadcast';

  setOverlayOpen('confirmModal', true);
}

function closeConfirmModal() {
  setOverlayOpen('confirmModal', false);
}

async function handleGenerateDraft() {
  const topic = el('topicInput').value.trim();
  if (state.genMode === 'article' && !topic) {
    setActiveTab('compose');
    showToast('Enter a topic for your custom article draft.', true);
    el('topicInput').focus();
    return;
  }

  const genBtn = el('btnGenerateDraft');
  const emptyBtn = el('btnEmptyGenerate');
  setButtonBusy(genBtn, true, 'Generating…');
  setButtonBusy(emptyBtn, true, 'Generating…');
  setProofShimmer(true, 'Writing editorial copy & palette…');

  const stageTimer = setTimeout(() => {
    setProofShimmer(true, 'Finding archival photo & rendering proof…');
  }, 1900);

  try {
    const res = await apiFetch('/api/drafts/generate', {
      method: 'POST',
      body: JSON.stringify({
        mode: state.genMode,
        topic,
        language: state.genLanguage,
        theme: 'auto',
        orientation: state.selectedOrientation,
      }),
    });
    const sourceLabel =
      res.generationMeta?.source === 'mock' ? ' (sample mode)' : ` (${res.generationMeta?.model})`;
    haptic(12);
    showToast(`Draft #${res.draft.id} ready${sourceLabel}.`);
    setActiveTab('compose');
    await loadDrafts(res.draft.id);
  } catch (err) {
    setProofShimmer(false);
    showToast(err.message, true, 5000);
  } finally {
    clearTimeout(stageTimer);
    setButtonBusy(genBtn, false);
    setButtonBusy(emptyBtn, false);
  }
}

async function handleSaveDraft(e) {
  if (e) e.preventDefault();
  const draft = getActiveDraft();
  if (!draft) return;

  const btn = el('btnSaveDraft');
  setButtonBusy(btn, true, 'Saving…');

  try {
    const res = await apiFetch(`/api/drafts/${draft.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        theme: state.selectedTheme,
        orientation: state.selectedOrientation,
        badge_text: el('fieldBadge').value.trim(),
        title: el('fieldTitle').value.trim(),
        body_text: el('fieldBody').value.trim(),
        caption: el('fieldCaption').value.trim(),
        illustration_prompt: el('fieldIllustrationPrompt').value.trim(),
        bg_opacity: Number(el('fieldBgOpacity').value) / 100,
      }),
    });

    const idx = state.drafts.findIndex((d) => d.id === draft.id);
    if (idx !== -1) state.drafts[idx] = res.draft;
    syncThemeSwatches(res.draft.theme || 'auto', res.draft);
    setDirty(false);
    renderDraftSelector();
    if (res.mediaInvalidated) {
      loadPosterPreview(draft.id, 'Re-rendering proof…');
    }
    haptic(10);
    showToast(res.mediaInvalidated ? 'Saved & poster re-rendered.' : 'Caption saved.', false, 2400);
  } catch (err) {
    showToast(err.message, true);
  } finally {
    setButtonBusy(btn, false);
  }
}

async function executeBroadcast() {
  const draft = getActiveDraft();
  if (!draft) return;
  closeConfirmModal();

  const sendMode = getSelectedSendMode();
  try {
    const res = await apiFetch(`/api/drafts/${draft.id}/send`, {
      method: 'POST',
      body: JSON.stringify({
        sendMode,
        templateName: el('templateNameInput').value.trim() || undefined,
        templateLang: el('templateLangInput').value.trim() || undefined,
        resume: state.pendingResume,
      }),
    });

    if (!res.started) {
      showToast(res.message || 'No remaining contacts to send.');
      return;
    }

    showToast(`Broadcast started for ${pluralize(res.job.total, 'contact', 'contacts')}.`);
    setActiveTab('send');
    await loadStatus();
    await loadLogs();
    startPolling();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function bootstrap() {
  const params = new URLSearchParams(window.location.search);
  const googleResult = params.get('google');
  if (googleResult === 'connected') {
    const count = Number(params.get('count') || 0);
    showToast(`Google Contacts connected (${pluralize(count, 'saved number', 'saved numbers')} synced).`);
    window.history.replaceState({}, '', window.location.pathname);
  } else if (googleResult === 'error' || googleResult === 'warning') {
    showBanner(params.get('message') || 'Google Contacts sync notice.', {
      isError: googleResult === 'error',
      showReconnect: true,
    });
    window.history.replaceState({}, '', window.location.pathname);
  }

  try {
    await loadStatus();
    await Promise.all([loadContacts(), loadDrafts()]);
  } catch {
    // Login modal shown automatically on 401
  }
}

function bindEvents() {
  // Theme toggle (smooth circular reveal from button)
  el('btnThemeToggle').addEventListener('click', (e) => {
    toggleThemeAnimated(e.currentTarget);
  });

  window.addEventListener('resize', () => updateDeskTabIndicator(false));

  // Sonner toast pause on hover/focus/tab-hidden
  const toastEl = el('toast');
  toastEl.addEventListener('pointerenter', pauseToast);
  toastEl.addEventListener('pointerleave', resumeToast);
  toastEl.addEventListener('focusin', pauseToast);
  toastEl.addEventListener('focusout', resumeToast);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pauseToast();
    else resumeToast();
  });

  el('alertBannerClose').addEventListener('click', hideBanner);

  // Tabs
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => setActiveTab(btn.dataset.tab));
  });

  document.querySelectorAll('[data-goto-tab]').forEach((btn) => {
    btn.addEventListener('click', () => setActiveTab(btn.dataset.gotoTab));
  });

  // Settings drawer
  el('btnOpenSettings').addEventListener('click', openSettingsDrawer);
  el('btnAudienceSettings').addEventListener('click', openSettingsDrawer);
  el('btnCloseSettings').addEventListener('click', closeSettingsDrawer);
  el('settingsBackdrop').addEventListener('click', (e) => {
    if (e.target === el('settingsBackdrop')) closeSettingsDrawer();
  });

  // Draft selector (guards unsaved copy edits cleanly)
  el('draftSelect').addEventListener('change', async (e) => {
    const nextId = e.target.value ? Number(e.target.value) : null;
    if (state.isDirty && nextId !== state.activeDraftId) {
      const ok = window.confirm('You have unsaved poster copy changes. Switch drafts and discard them?');
      if (!ok) {
        e.target.value = state.activeDraftId ? String(state.activeDraftId) : '';
        return;
      }
    }
    state.activeDraftId = nextId;
    state.activeDraftDryRunOnly = false;
    renderDraftSelector();
    populateDraftForm();
    await loadLogs();
  });

  // Warn before closing/reloading tab with unsaved poster copy
  window.addEventListener('beforeunload', (e) => {
    if (!state.isDirty) return;
    e.preventDefault();
    e.returnValue = '';
  });

  // Offline / online resilience banner
  window.addEventListener('offline', () => {
    showBanner('You appear to be offline. Changes cannot be saved until your connection returns.', {
      isError: true,
    });
  });
  window.addEventListener('online', () => {
    hideBanner();
    showToast('Connection restored.', false, 2200);
    loadStatus().catch(() => {});
  });

  // Generator mode & language switches
  document.querySelectorAll('[data-gen-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.genMode = btn.dataset.genMode;
      document.querySelectorAll('[data-gen-mode]').forEach((b) => b.classList.toggle('active', b === btn));
      el('topicRow').classList.toggle('hidden', state.genMode !== 'article');
    });
  });

  document.querySelectorAll('[data-gen-lang]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.genLanguage = btn.dataset.genLang;
      document.querySelectorAll('[data-gen-lang]').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  // Instant orientation switch (Portrait 4:5 / Landscape 4:3)
  document.querySelectorAll('[data-orientation]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const nextOrient = btn.dataset.orientation;
      if (nextOrient === state.selectedOrientation) return;
      syncOrientationUi(nextOrient);
      haptic(8);

      const draft = getActiveDraft();
      if (!draft) return;
      try {
        const res = await apiFetch(`/api/drafts/${draft.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ orientation: nextOrient }),
        });
        const idx = state.drafts.findIndex((d) => d.id === draft.id);
        if (idx !== -1) state.drafts[idx] = res.draft;
        loadPosterPreview(draft.id);
      } catch (err) {
        showToast(err.message, true);
      }
    });
  });

  // Instant theme swatch switch
  el('themeSwatches').addEventListener('click', async (e) => {
    const swatch = e.target.closest('.theme-swatch[data-theme-id]');
    if (!swatch) return;
    const themeId = swatch.dataset.themeId;
    const draft = getActiveDraft();
    syncThemeSwatches(themeId, draft);
    haptic(8);

    if (!draft) return;
    try {
      const res = await apiFetch(`/api/drafts/${draft.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ theme: themeId }),
      });
      const idx = state.drafts.findIndex((d) => d.id === draft.id);
      if (idx !== -1) state.drafts[idx] = res.draft;
      syncThemeSwatches(res.draft.theme || 'auto', res.draft);
      loadPosterPreview(draft.id);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Debounced background opacity slider
  el('fieldBgOpacity').addEventListener('input', (e) => {
    const pct = Number(e.target.value);
    el('bgOpacityValue').textContent = `${pct}%`;
    const draft = getActiveDraft();
    if (!draft) return;

    clearTimeout(state.opacityTimer);
    state.opacityTimer = setTimeout(async () => {
      try {
        const res = await apiFetch(`/api/drafts/${draft.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ bg_opacity: pct / 100 }),
        });
        const idx = state.drafts.findIndex((d) => d.id === draft.id);
        if (idx !== -1) state.drafts[idx] = res.draft;
        loadPosterPreview(draft.id);
      } catch (err) {
        showToast(err.message, true);
      }
    }, 240);
  });

  // Real archival/documentary photo search (with skeleton + 1-click visual candidate picker)
  el('btnGenIllustration').addEventListener('click', async () => {
    const draft = getActiveDraft();
    if (!draft) return;
    const btn = el('btnGenIllustration');
    setButtonBusy(btn, true, 'Searching…');
    showPhotoCandidatesSkeleton();
    setProofShimmer(true, 'Finding matching photographs…');
    try {
      const res = await apiFetch(`/api/drafts/${draft.id}/illustration/generate`, {
        method: 'POST',
        body: JSON.stringify({ prompt: el('fieldIllustrationPrompt').value.trim() }),
      });
      const idx = state.drafts.findIndex((d) => d.id === draft.id);
      if (idx !== -1) state.drafts[idx] = res.draft;
      syncBackgroundControls(res.draft);
      renderPhotoCandidates(res.candidates || [], res.illustration?.selectedUrl || null);
      loadPosterPreview(draft.id, 'Applying photograph…');
      haptic(12);
      const count = Array.isArray(res.candidates) ? res.candidates.length : 0;
      showToast(
        count > 1
          ? `Applied "${res.illustration?.model || 'photo'}" · ${count} options shown below.`
          : 'Real photograph applied.',
      );
    } catch (err) {
      renderPhotoCandidates([]);
      setProofShimmer(false);
      showToast(err.message, true, 5000);
    } finally {
      setButtonBusy(btn, false);
    }
  });

  // Press Enter in photo search input to search directly (don't submit whole draft form)
  el('fieldIllustrationPrompt').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!el('btnGenIllustration').disabled) {
        el('btnGenIllustration').click();
      }
    }
  });

  // Press Enter in custom topic input to generate directly
  el('topicInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!el('btnGenerateDraft').disabled) {
        handleGenerateDraft();
      }
    }
  });

  // 1-click swap from visual photo candidate strip
  el('photoCandidatesGrid').addEventListener('click', async (e) => {
    const btn = e.target.closest('.photo-cand-btn[data-cand-url]');
    const draft = getActiveDraft();
    if (!btn || !draft) return;

    const url = btn.dataset.candUrl;
    const title = btn.dataset.candTitle || 'Selected photograph';
    document.querySelectorAll('.photo-cand-btn').forEach((b) => b.classList.toggle('active', b === btn));
    btn.classList.add('is-selecting');
    setProofShimmer(true, 'Updating photograph…');
    haptic(8);

    try {
      const res = await apiFetch(`/api/drafts/${draft.id}/illustration/select`, {
        method: 'POST',
        body: JSON.stringify({ url, title }),
      });
      const idx = state.drafts.findIndex((d) => d.id === draft.id);
      if (idx !== -1) state.drafts[idx] = res.draft;
      syncBackgroundControls(res.draft);
      loadPosterPreview(draft.id, 'Rendering proof…');
      showToast(`Switched photo to "${title}".`, false, 2400);
    } catch (err) {
      setProofShimmer(false);
      showToast(err.message, true);
    } finally {
      btn.classList.remove('is-selecting');
    }
  });

  // Custom illustration upload
  el('btnUploadIllustration').addEventListener('click', () => {
    el('fileIllustrationInput').click();
  });

  el('fileIllustrationInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const draft = getActiveDraft();
    if (!file || !draft) return;
    if (file.size > 5 * 1024 * 1024) {
      showToast('Photo must be 5 MB or smaller.', true);
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await apiFetch(`/api/drafts/${draft.id}/illustration/upload`, {
          method: 'POST',
          body: JSON.stringify({ image: String(reader.result || '') }),
        });
        const idx = state.drafts.findIndex((d) => d.id === draft.id);
        if (idx !== -1) state.drafts[idx] = res.draft;
        syncBackgroundControls(res.draft);
        loadPosterPreview(draft.id);
        haptic(10);
        showToast('Background image uploaded.');
      } catch (err) {
        showToast(err.message, true);
      }
    };
    reader.readAsDataURL(file);
  });

  // Remove background illustration
  el('btnRemoveIllustration').addEventListener('click', async () => {
    const draft = getActiveDraft();
    if (!draft) return;
    try {
      const res = await apiFetch(`/api/drafts/${draft.id}/illustration`, {
        method: 'DELETE',
      });
      const idx = state.drafts.findIndex((d) => d.id === draft.id);
      if (idx !== -1) state.drafts[idx] = res.draft;
      syncBackgroundControls(res.draft);
      loadPosterPreview(draft.id);
      haptic(8);
      showToast('Background image removed.', false, 2400);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  el('btnGenerateDraft').addEventListener('click', handleGenerateDraft);
  el('btnEmptyGenerate').addEventListener('click', handleGenerateDraft);

  // Draft editor dirty tracking
  [
    'fieldBadge',
    'fieldTitle',
    'fieldBody',
    'fieldCaption',
  ].forEach((id) => {
    el(id).addEventListener('input', () => {
      if (getActiveDraft()) setDirty(true);
      if (id === 'fieldBody') updateLineCounter();
    });
  });

  el('draftForm').addEventListener('submit', handleSaveDraft);

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeSettingsDrawer();
      closeConfirmModal();
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      if (state.activeTab === 'compose' && getActiveDraft()) {
        e.preventDefault();
        handleSaveDraft();
      }
    }
  });

  // Google Sync & Disconnect
  el('btnSyncContacts').addEventListener('click', async () => {
    const btn = el('btnSyncContacts');
    setButtonBusy(btn, true, 'Syncing…');
    try {
      const res = await apiFetch('/api/google/sync', { method: 'POST' });
      showToast(`Synced ${pluralize(res.uniquePhones, 'unique phone number', 'unique phone numbers')}.`);
      await loadStatus();
      await loadContacts();
    } catch (err) {
      showToast(err.message, true);
      await loadStatus();
    } finally {
      setButtonBusy(btn, false);
      btn.disabled = !state.status?.google?.connected;
    }
  });

  el('btnGoogleDisconnect').addEventListener('click', async () => {
    try {
      await apiFetch('/auth/google/disconnect', { method: 'POST' });
      showToast('Google Contacts disconnected.');
      await loadStatus();
      await loadContacts();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Cron toggle switch (Optimistic UI with rollback on error)
  el('btnToggleCron').addEventListener('click', async () => {
    if (!state.status) return;
    const prev = Boolean(state.status.scheduler.enabled);
    const next = !prev;
    state.status.scheduler.enabled = next;
    renderStatus();
    haptic(8);
    try {
      const res = await apiFetch('/api/scheduler/toggle', {
        method: 'POST',
        body: JSON.stringify({ enabled: next }),
      });
      state.status.scheduler = res.scheduler;
      renderStatus();
      showToast(`Weekly draft scheduler ${next ? 'enabled' : 'disabled'}.`, false, 2400);
    } catch (err) {
      state.status.scheduler.enabled = prev;
      renderStatus();
      showToast(err.message, true);
    }
  });

  // Mock Saved List
  el('mockSavedForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const res = await apiFetch('/api/google/mock-saved', {
        method: 'POST',
        body: JSON.stringify({ phones: el('mockSavedTextarea').value }),
      });
      el('mockSavedTextarea').value = (res.phones || []).join('\n');
      showToast(`Saved ${pluralize(res.phones.length, 'mock saved number', 'mock saved numbers')}.`);
      await loadStatus();
      await loadContacts();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  el('btnClearMockSaved').addEventListener('click', async () => {
    try {
      await apiFetch('/api/google/mock-saved', {
        method: 'POST',
        body: JSON.stringify({ phones: [] }),
      });
      el('mockSavedTextarea').value = '';
      showToast('Mock saved list cleared.', false, 2400);
      await loadStatus();
      await loadContacts();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Manual test contact form
  el('btnToggleAddManual').addEventListener('click', () => {
    const form = el('manualContactForm');
    form.classList.toggle('hidden');
    if (!form.classList.contains('hidden')) {
      el('manualPhoneInput').focus();
    }
  });

  el('btnCloseManual').addEventListener('click', () => {
    el('manualContactForm').classList.add('hidden');
  });

  el('manualContactForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const phone = el('manualPhoneInput').value.trim();
      const display_name = el('manualNameInput').value.trim();
      const res = await apiFetch('/api/contacts/manual', {
        method: 'POST',
        body: JSON.stringify({ phone, display_name: display_name || undefined }),
      });
      el('manualPhoneInput').value = '';
      el('manualNameInput').value = '';
      el('manualContactForm').classList.add('hidden');
      showToast(`${res.created ? 'Added' : 'Updated'} ${formatPhone(res.contact.phone)}.`, false, 2400);
      await loadContacts();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Filters & search
  el('filterPills').addEventListener('click', async (e) => {
    const pill = e.target.closest('[data-filter]');
    if (!pill) return;
    state.filter = pill.dataset.filter;
    document.querySelectorAll('.filter-pill').forEach((p) => p.classList.toggle('active', p === pill));
    await loadContacts();
  });

  let searchTimer = null;
  el('searchInput').addEventListener('input', (e) => {
    const val = e.target.value;
    el('btnClearSearch').classList.toggle('hidden', !val);
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => {
      state.search = val;
      await loadContacts();
    }, 180);
  });

  el('btnClearSearch').addEventListener('click', async () => {
    el('searchInput').value = '';
    el('btnClearSearch').classList.add('hidden');
    state.search = '';
    await loadContacts();
    el('searchInput').focus();
  });

  // Contact row actions (Optimistic checkbox toggle + empty state CTAs)
  el('contactsList').addEventListener('change', async (e) => {
    const checkbox = e.target.closest('input[data-action="toggle-exclude"]');
    if (!checkbox) return;
    const id = Number(checkbox.dataset.id);
    const manuallyExcluded = !checkbox.checked;
    const prevCounts = { ...state.counts };
    const target = state.contacts.find((c) => c.id === id);

    // Optimistic update for < 400ms Doherty threshold feel
    if (target) {
      if (manuallyExcluded && target.status === 'ready') {
        target.status = 'manual_excluded';
        state.counts.ready = Math.max(0, state.counts.ready - 1);
        state.counts.manual_excluded += 1;
      } else if (!manuallyExcluded && target.status === 'manual_excluded') {
        target.status = 'ready';
        state.counts.manual_excluded = Math.max(0, state.counts.manual_excluded - 1);
        state.counts.ready += 1;
      }
      el('kpiReady').textContent = String(state.counts.ready);
      el('kpiExcluded').textContent = String(state.counts.opted_out + state.counts.manual_excluded);
      updateFilterPillCounts();
      updateApproveButtons();
      haptic(8);
    }

    try {
      await apiFetch(`/api/contacts/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ manually_excluded: manuallyExcluded }),
      });
      await loadContacts();
    } catch (err) {
      state.counts = prevCounts;
      showToast(err.message, true);
      await loadContacts();
    }
  });

  el('contactsList').addEventListener('click', async (e) => {
    const emptyBtn = e.target.closest('button[data-empty-action]');
    if (emptyBtn) {
      if (emptyBtn.dataset.emptyAction === 'clear-search') {
        el('searchInput').value = '';
        el('btnClearSearch').classList.add('hidden');
        state.search = '';
        await loadContacts();
      } else if (emptyBtn.dataset.emptyAction === 'add-test') {
        el('manualContactForm').classList.remove('hidden');
        el('manualPhoneInput').focus();
      }
      return;
    }

    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const id = Number(btn.dataset.id);
    try {
      if (btn.dataset.action === 'opt-in') {
        await apiFetch(`/api/contacts/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({ opted_out: false }),
        });
        haptic(8);
        showToast('Contact opted back in.', false, 2400);
      } else if (btn.dataset.action === 'delete') {
        await apiFetch(`/api/contacts/${id}`, { method: 'DELETE' });
        haptic(8);
        showToast('Test contact removed.', false, 2400);
      }
      await loadContacts();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Send mode toggle
  document.querySelectorAll('input[name="sendMode"]').forEach((radio) => {
    radio.addEventListener('change', updateSendModeUi);
  });

  // Admin test send
  el('btnTestAdmin').addEventListener('click', async () => {
    const draft = getActiveDraft();
    if (!draft) return;
    const btn = el('btnTestAdmin');
    setButtonBusy(btn, true, 'Sending test…');
    try {
      const res = await apiFetch(`/api/drafts/${draft.id}/test-admin`, {
        method: 'POST',
        body: JSON.stringify({
          phone: el('adminTestPhoneInput').value.trim() || undefined,
          sendMode: getSelectedSendMode(),
          templateName: el('templateNameInput').value.trim() || undefined,
          templateLang: el('templateLangInput').value.trim() || undefined,
        }),
      });
      haptic(12);
      showToast(`${res.dryRun ? '[DRY RUN] ' : ''}Test sent to ${formatPhone(res.to)}.`);
    } catch (err) {
      showToast(err.message, true);
    } finally {
      setButtonBusy(btn, false);
    }
  });

  // Confirm broadcast modal
  el('btnApproveSend').addEventListener('click', () => openConfirmModal(false));
  el('btnResumeSend').addEventListener('click', () => openConfirmModal(true));
  el('btnCancelModal').addEventListener('click', closeConfirmModal);
  el('btnModalCancel').addEventListener('click', closeConfirmModal);
  el('confirmModal').addEventListener('click', (e) => {
    if (e.target === el('confirmModal')) closeConfirmModal();
  });
  el('btnModalConfirm').addEventListener('click', executeBroadcast);

  // Admin password login
  el('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = el('loginError');
    errEl.classList.add('hidden');
    try {
      await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ password: el('loginPasswordInput').value }),
      });
      el('loginPasswordInput').value = '';
      setOverlayOpen('loginModal', false);
      await bootstrap();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  });
}

function initInteractiveLoader() {
  const frame = el('previewFrame');
  if (!frame || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  // 3x3 logical coordinates (-1..1) for each square in the Uiverse grid loader
  const COORDS = [
    [-1, -1], [0, -1], [1, -1],
    [-1,  0], [0,  0], [1,  0],
    [-1,  1], [0,  1], [1,  1],
  ];

  let hover = false;
  let tx = 0;
  let ty = 0;
  let cx = 0;
  let cy = 0;
  let rafId = null;

  function applyTransforms() {
    const grids = frame.querySelectorAll('[data-interactive-grid]');
    grids.forEach((grid) => {
      const squares = grid.querySelectorAll('.uiverse-sq');
      squares.forEach((sq, idx) => {
        const [gx, gy] = COORDS[idx] || [0, 0];
        const dist = Math.hypot(gx - cx * 1.4, gy - cy * 1.4);
        const prox = Math.max(0, 1 - dist / 2.2);
        const dx = cx * (4.5 + prox * 3.5);
        const dy = cy * (4.5 + prox * 3.5);
        const scale = 1 + prox * 0.34;
        sq.style.transform = `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0) scale(${scale.toFixed(3)})`;
      });
    });
  }

  function step() {
    const targetX = hover ? tx : 0;
    const targetY = hover ? ty : 0;
    cx += (targetX - cx) * 0.16;
    cy += (targetY - cy) * 0.16;
    applyTransforms();

    if (hover || Math.abs(cx) > 0.005 || Math.abs(cy) > 0.005) {
      rafId = requestAnimationFrame(step);
    } else {
      cx = 0;
      cy = 0;
      frame.querySelectorAll('.uiverse-sq').forEach((sq) => {
        sq.style.transform = '';
      });
      rafId = null;
    }
  }

  frame.addEventListener('pointermove', (e) => {
    const rect = frame.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    hover = true;
    tx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    ty = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    if (!rafId) rafId = requestAnimationFrame(step);
  });

  frame.addEventListener('pointerleave', () => {
    hover = false;
    if (!rafId) rafId = requestAnimationFrame(step);
  });
}

initTheme();
bindEvents();
initInteractiveLoader();
updateSendModeUi();
requestAnimationFrame(() => updateDeskTabIndicator(false));
if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(() => updateDeskTabIndicator(false));
}
bootstrap();
