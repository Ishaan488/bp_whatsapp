const state = {
  status: null,
  drafts: [],
  activeDraftId: null,
  contacts: [],
  counts: { total: 0, ready: 0, saved: 0, opted_out: 0, manual_excluded: 0 },
  filter: 'ready',
  search: '',
  genMode: 'history',
  pollTimer: null,
  toastTimer: null,
  pendingResume: false,
};

const el = (id) => document.getElementById(id);

function showToast(message, isError = false) {
  const toast = el('toast');
  toast.textContent = message;
  toast.classList.toggle('toast-error', isError);
  toast.classList.remove('hidden');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    toast.classList.add('hidden');
  }, 4200);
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

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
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
    el('loginModal').classList.remove('hidden');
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

function getSelectedSendMode() {
  const checked = document.querySelector('input[name="sendMode"]:checked');
  return checked ? checked.value : 'image';
}

function updateLineCounter() {
  const raw = el('fieldBody').value;
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean).length;
  el('lineCounter').textContent = `${lines} ${lines === 1 ? 'line' : 'lines'}`;
}

function updateSendModeUi() {
  const mode = getSelectedSendMode();
  el('templateFields').classList.toggle('hidden', mode !== 'template');
  el('pillSendMode').textContent = mode === 'template' ? 'Template' : 'Image 24h';
}

function updateApproveButtons() {
  const draft = getActiveDraft();
  const ready = Number(state.counts.ready || 0);
  const running = Boolean(state.status?.broadcast?.running);

  const btnSend = el('btnApproveSend');
  btnSend.textContent = running
    ? 'Broadcast in Progress…'
    : `Approve & Send to ${ready} ${ready === 1 ? 'Contact' : 'Contacts'}`;
  btnSend.disabled = !draft || ready === 0 || running;

  el('btnTestAdmin').disabled = !draft || running;

  const btnResume = el('btnResumeSend');
  const canResume = Boolean(draft && draft.status === 'partial_failed' && !running);
  btnResume.classList.toggle('hidden', !canResume);
}

function getActiveDraft() {
  return state.drafts.find((d) => d.id === state.activeDraftId) || null;
}

function renderStatus() {
  const s = state.status;
  if (!s) return;

  const modePill = el('pillMode');
  const broadcastTag = el('broadcastModeTag');
  if (s.dryRun) {
    modePill.textContent = 'DRY RUN';
    modePill.className = 'pill pill-dry';
    broadcastTag.textContent = 'DRY RUN';
    broadcastTag.className = 'pill pill-dry';
  } else {
    modePill.textContent = 'LIVE';
    modePill.className = 'pill pill-live';
    broadcastTag.textContent = 'LIVE';
    broadcastTag.className = 'pill pill-live';
  }

  // Google status pill & auth button
  const g = s.google;
  const gPill = el('pillGoogle');
  const connectLink = el('linkGoogleAuth');
  const disconnectBtn = el('btnGoogleDisconnect');
  const syncBtn = el('btnSyncContacts');

  if (!g.configured) {
    gPill.textContent = g.mockPhoneCount > 0 ? `Mock Saved: ${g.mockPhoneCount}` : 'Google: Not Set';
    gPill.className = 'pill pill-neutral';
    connectLink.classList.add('hidden');
    disconnectBtn.classList.add('hidden');
    syncBtn.disabled = true;
  } else if (g.reconnectRequired) {
    gPill.textContent = 'Google: Reconnect';
    gPill.className = 'pill pill-warn';
    connectLink.textContent = 'Reconnect Google';
    connectLink.classList.remove('hidden');
    disconnectBtn.classList.remove('hidden');
    syncBtn.disabled = false;
    showBanner(g.lastError || 'Google OAuth token expired. Please reconnect Google Contacts.', {
      isError: true,
      showReconnect: true,
    });
  } else if (g.connected) {
    gPill.textContent = `Google: ${g.googlePhoneCount} saved`;
    gPill.className = 'pill pill-ok';
    connectLink.classList.add('hidden');
    disconnectBtn.classList.remove('hidden');
    syncBtn.disabled = false;
  } else {
    gPill.textContent = 'Google: Disconnected';
    gPill.className = 'pill pill-neutral';
    connectLink.textContent = 'Connect Google';
    connectLink.classList.remove('hidden');
    disconnectBtn.classList.add('hidden');
    syncBtn.disabled = true;
  }

  // Cron toggle
  const cronBtn = el('btnToggleCron');
  cronBtn.textContent = s.scheduler.enabled ? 'Cron: On' : 'Cron: Off';
  cronBtn.className = `pill pill-button ${s.scheduler.enabled ? 'pill-ok' : ''}`;
  cronBtn.title = `${s.scheduler.schedule} (${s.scheduler.timezone})`;

  // AI hint
  el('geminiHint').textContent = s.gemini.configured
    ? `AI Engine: ${s.gemini.primaryModel}`
    : 'AI Engine: Local Sample Mode (no GEMINI_API_KEY)';

  // Template defaults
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
  if (state.drafts.length === 0) {
    select.innerHTML = '<option value="">No drafts yet — generate your first AI draft</option>';
    el('draftStatusBadge').classList.add('hidden');
    return;
  }

  select.innerHTML = state.drafts
    .map((d) => {
      const dateStr = d.created_at ? d.created_at.slice(0, 10) : '';
      return `<option value="${d.id}" ${d.id === state.activeDraftId ? 'selected' : ''}>#${d.id} · ${dateStr} · ${escapeHtml(d.title)} [${d.status}]</option>`;
    })
    .join('');

  const active = getActiveDraft();
  const badge = el('draftStatusBadge');
  if (active) {
    badge.textContent = active.status.replace('_', ' ');
    badge.className = `status-tag status-${active.status}`;
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

function populateDraftForm() {
  const draft = getActiveDraft();
  const img = el('posterPreview');
  const empty = el('previewEmpty');
  const saveBtn = el('btnSaveDraft');
  const dlBtn = el('btnDownloadPng');

  if (!draft) {
    img.classList.add('hidden');
    empty.classList.remove('hidden');
    saveBtn.disabled = true;
    dlBtn.classList.add('disabled');
    dlBtn.href = '#';
    el('fieldBadge').value = '';
    el('fieldTitle').value = '';
    el('fieldBody').value = '';
    el('fieldCaption').value = '';
    el('fieldCompanyName').value = state.status?.companyDefaults?.company_name || '';
    el('fieldCompanyTagline').value = state.status?.companyDefaults?.company_tagline || '';
    el('fieldCompanyContact').value = state.status?.companyDefaults?.company_contact || '';
    updateLineCounter();
    updateApproveButtons();
    return;
  }

  el('fieldBadge').value = draft.badge_text || '';
  el('fieldTitle').value = draft.title || '';
  el('fieldBody').value = draft.body_text || '';
  el('fieldCaption').value = draft.caption || '';
  el('fieldCompanyName').value = draft.company_name || '';
  el('fieldCompanyTagline').value = draft.company_tagline || '';
  el('fieldCompanyContact').value = draft.company_contact || '';
  updateLineCounter();

  saveBtn.disabled = false;
  dlBtn.classList.remove('disabled');
  dlBtn.href = `/api/drafts/${draft.id}/poster.png`;
  dlBtn.download = `poster-draft-${draft.id}.png`;

  loadPosterPreview(draft.id);
  updateApproveButtons();
}

function loadPosterPreview(draftId) {
  const img = el('posterPreview');
  const empty = el('previewEmpty');
  const shimmer = el('previewShimmer');

  empty.classList.add('hidden');
  shimmer.classList.remove('hidden');
  img.onload = () => {
    shimmer.classList.add('hidden');
    img.classList.remove('hidden');
  };
  img.onerror = () => {
    shimmer.classList.add('hidden');
    showToast('Failed to render poster PNG. Check server logs.', true);
  };
  img.src = `/api/drafts/${draftId}/poster.png?t=${Date.now()}`;
}

function renderContacts() {
  const c = state.counts;
  el('kpiTotal').textContent = String(c.total);
  el('kpiSaved').textContent = String(c.saved);
  el('kpiExcluded').textContent = String(c.opted_out + c.manual_excluded);
  el('kpiReady').textContent = String(c.ready);

  const tbody = el('contactsTbody');
  if (state.contacts.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">No contacts match the current filter.</td></tr>';
    updateApproveButtons();
    return;
  }

  tbody.innerHTML = state.contacts
    .map((contact) => {
      const checked = contact.status === 'ready' ? 'checked' : '';
      const disabled = contact.status === 'saved' || contact.status === 'opted_out' ? 'disabled' : '';
      const displayId = contact.phone ? `+${contact.phone}` : contact.bsuid || '—';
      const subBadges = [];
      if (contact.is_bsuid_only) subBadges.push('<span class="bsuid-tag">BSUID</span>');
      if (contact.username) subBadges.push(`<span class="meta-hint">@${escapeHtml(contact.username)}</span>`);

      const actions = [];
      if (contact.status === 'opted_out') {
        actions.push(
          `<button type="button" class="btn btn-ghost btn-sm" data-action="opt-in" data-id="${contact.id}">Opt In</button>`,
        );
      }
      if (contact.source === 'manual_test') {
        actions.push(
          `<button type="button" class="btn btn-danger-ghost" data-action="delete" data-id="${contact.id}">Remove</button>`,
        );
      }

      return `
        <tr>
          <td class="col-check">
            <input
              type="checkbox"
              data-action="toggle-exclude"
              data-id="${contact.id}"
              ${checked}
              ${disabled}
              aria-label="Include ${escapeHtml(displayId)}"
            />
          </td>
          <td>
            <div class="id-cell">
              <span class="mono">${escapeHtml(displayId)}</span>
              ${subBadges.length ? `<div style="display:flex;gap:5px;align-items:center;">${subBadges.join('')}</div>` : ''}
            </div>
          </td>
          <td>${escapeHtml(contact.display_name || '—')}</td>
          <td><span class="status-tag status-${contact.status}">${contact.status.replace('_', ' ')}</span></td>
          <td class="col-actions">${actions.join(' ')}</td>
        </tr>
      `;
    })
    .join('');

  updateApproveButtons();
}

function renderLogsPayload(payload) {
  const { summary, logs, broadcast, draftStatus } = payload;

  const activeDraft = getActiveDraft();
  if (activeDraft && draftStatus && activeDraft.status !== draftStatus) {
    activeDraft.status = draftStatus;
    renderDraftSelector();
  }

  const progressWrap = el('progressWrap');
  if (broadcast && (broadcast.running || (broadcast.draftId === state.activeDraftId && broadcast.total > 0))) {
    progressWrap.classList.remove('hidden');
    const pct = broadcast.total > 0 ? Math.round((broadcast.processed / broadcast.total) * 100) : 0;
    el('progressFill').style.width = `${pct}%`;
    el('progressLabel').textContent = broadcast.running
      ? `Sending to ${broadcast.currentRecipient || '…'}`
      : `Completed (${broadcast.sent} sent, ${broadcast.failed} failed)`;
    el('progressStats').textContent = `${broadcast.processed} / ${broadcast.total}`;
  } else {
    progressWrap.classList.add('hidden');
  }

  if (summary && summary.total > 0) {
    el('logSummaryText').textContent =
      `Total ${summary.total} · Sent ${summary.sent} · Delivered ${summary.delivered} · Read ${summary.read} · Failed ${summary.failed}`;
  } else {
    el('logSummaryText').textContent = 'No sends yet for this draft.';
  }

  const tbody = el('logsTbody');
  if (!logs || logs.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4" class="empty-cell">No delivery attempts recorded for this draft.</td></tr>';
  } else {
    tbody.innerHTML = logs
      .map((row) => {
        const errDetails =
          row.status === 'failed'
            ? `${row.error_code ? `[${escapeHtml(row.error_code)}] ` : ''}${escapeHtml(row.error_message || 'Failed')}${row.error_hint ? `<span class="error-hint">${escapeHtml(row.error_hint)}</span>` : ''}`
            : escapeHtml(row.wa_message_id || '—');

        return `
          <tr>
            <td class="mono">${escapeHtml(row.recipient_identifier)}</td>
            <td><span class="status-tag status-${row.status}">${row.status}</span></td>
            <td>${errDetails}</td>
            <td class="meta-hint">${formatTime(row.attempted_at)}</td>
          </tr>
        `;
      })
      .join('');
  }

  if (state.status) {
    state.status.broadcast = broadcast;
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
    el('logsTbody').innerHTML = '<tr><td colspan="4" class="empty-cell">Select or generate a draft.</td></tr>';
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

async function handleGenerateDraft() {
  const topic = el('topicInput').value.trim();
  if (state.genMode === 'article' && !topic) {
    showToast('Enter a topic for your custom article draft.', true);
    el('topicInput').focus();
    return;
  }

  const btn = el('btnGenerateDraft');
  const quickBtn = el('btnQuickDraft');
  btn.disabled = true;
  quickBtn.disabled = true;
  btn.textContent = 'Generating…';

  try {
    const res = await apiFetch('/api/drafts/generate', {
      method: 'POST',
      body: JSON.stringify({ mode: state.genMode, topic }),
    });
    const sourceLabel = res.generationMeta?.source === 'mock' ? ' (sample mode)' : ` (${res.generationMeta?.model})`;
    showToast(`Draft #${res.draft.id} created${sourceLabel}.`);
    await loadDrafts(res.draft.id);
  } catch (err) {
    showToast(err.message, true);
  } finally {
    btn.disabled = false;
    quickBtn.disabled = false;
    btn.textContent = 'Regenerate with AI';
  }
}

async function handleSaveDraft(e) {
  e.preventDefault();
  const draft = getActiveDraft();
  if (!draft) return;

  const btn = el('btnSaveDraft');
  btn.disabled = true;
  try {
    const res = await apiFetch(`/api/drafts/${draft.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        badge_text: el('fieldBadge').value.trim(),
        title: el('fieldTitle').value.trim(),
        body_text: el('fieldBody').value.trim(),
        caption: el('fieldCaption').value.trim(),
        company_name: el('fieldCompanyName').value.trim(),
        company_tagline: el('fieldCompanyTagline').value.trim(),
        company_contact: el('fieldCompanyContact').value.trim(),
      }),
    });

    const idx = state.drafts.findIndex((d) => d.id === draft.id);
    if (idx !== -1) state.drafts[idx] = res.draft;
    renderDraftSelector();
    loadPosterPreview(draft.id);
    showToast(res.mediaInvalidated ? 'Draft saved & poster re-rendered.' : 'Draft caption updated.');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    btn.disabled = false;
  }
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
    ? `Remaining / failed only (from ${state.counts.ready} ready)`
    : `${state.counts.ready}`;
  el('modalSendMode').textContent =
    sendMode === 'template'
      ? `Template: ${el('templateNameInput').value.trim() || state.status.whatsapp.templateName}`
      : 'Image (24h Test Window)';

  const envBadge = el('modalEnvBadge');
  envBadge.textContent = isDry ? 'DRY RUN' : 'LIVE SEND';
  envBadge.className = isDry ? 'pill pill-dry' : 'pill pill-live';

  el('confirmTitle').textContent = resume ? 'Resume Failed / Remaining Sends' : 'Confirm Poster Broadcast';
  el('confirmModal').classList.remove('hidden');
}

function closeConfirmModal() {
  el('confirmModal').classList.add('hidden');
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

    showToast(`Broadcast started for ${res.job.total} contact(s).`);
    await loadStatus();
    await loadLogs();
    startPolling();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function bootstrap() {
  // Handle Google OAuth callback query flags
  const params = new URLSearchParams(window.location.search);
  const googleResult = params.get('google');
  if (googleResult === 'connected') {
    showToast(`Google Contacts connected (${params.get('count') || 0} saved numbers synced).`);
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
  el('alertBannerClose').addEventListener('click', hideBanner);

  el('draftSelect').addEventListener('change', async (e) => {
    state.activeDraftId = e.target.value ? Number(e.target.value) : null;
    renderDraftSelector();
    populateDraftForm();
    await loadLogs();
  });

  document.querySelectorAll('[data-gen-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.genMode = btn.dataset.genMode;
      document.querySelectorAll('[data-gen-mode]').forEach((b) => b.classList.toggle('active', b === btn));
      el('topicRow').classList.toggle('hidden', state.genMode !== 'article');
    });
  });

  el('btnGenerateDraft').addEventListener('click', handleGenerateDraft);
  el('btnQuickDraft').addEventListener('click', handleGenerateDraft);
  el('btnEmptyGenerate').addEventListener('click', handleGenerateDraft);

  el('fieldBody').addEventListener('input', updateLineCounter);
  el('draftForm').addEventListener('submit', handleSaveDraft);

  el('btnSyncContacts').addEventListener('click', async () => {
    const btn = el('btnSyncContacts');
    btn.disabled = true;
    btn.textContent = 'Syncing…';
    try {
      const res = await apiFetch('/api/google/sync', { method: 'POST' });
      showToast(`Synced ${res.uniquePhones} unique phone numbers from Google Contacts.`);
      await loadStatus();
      await loadContacts();
    } catch (err) {
      showToast(err.message, true);
      await loadStatus();
    } finally {
      btn.textContent = 'Sync Contacts';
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

  el('btnToggleCron').addEventListener('click', async () => {
    if (!state.status) return;
    try {
      const next = !state.status.scheduler.enabled;
      const res = await apiFetch('/api/scheduler/toggle', {
        method: 'POST',
        body: JSON.stringify({ enabled: next }),
      });
      state.status.scheduler = res.scheduler;
      renderStatus();
      showToast(`Weekly draft scheduler ${next ? 'enabled' : 'disabled'}.`);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Drawers
  el('btnToggleAddManual').addEventListener('click', () => {
    el('manualContactForm').classList.toggle('hidden');
  });

  el('btnToggleMockSaved').addEventListener('click', async () => {
    const form = el('mockSavedForm');
    form.classList.toggle('hidden');
    if (!form.classList.contains('hidden')) {
      try {
        const res = await apiFetch('/api/google/mock-saved');
        el('mockSavedTextarea').value = (res.phones || []).join('\n');
      } catch (err) {
        showToast(err.message, true);
      }
    }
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
      showToast(res.created ? `Added +${res.contact.phone}.` : `Updated +${res.contact.phone}.`);
      await loadContacts();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  el('mockSavedForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const res = await apiFetch('/api/google/mock-saved', {
        method: 'POST',
        body: JSON.stringify({ phones: el('mockSavedTextarea').value }),
      });
      el('mockSavedTextarea').value = (res.phones || []).join('\n');
      showToast(`Saved ${res.phones.length} mock saved number(s).`);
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
      showToast('Mock saved list cleared.');
      await loadStatus();
      await loadContacts();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Filters & Search
  el('filterPills').addEventListener('click', async (e) => {
    const pill = e.target.closest('[data-filter]');
    if (!pill) return;
    state.filter = pill.dataset.filter;
    document.querySelectorAll('.filter-pill').forEach((p) => p.classList.toggle('active', p === pill));
    await loadContacts();
  });

  let searchTimer = null;
  el('searchInput').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => {
      state.search = e.target.value;
      await loadContacts();
    }, 180);
  });

  // Contact table delegation
  el('contactsTbody').addEventListener('change', async (e) => {
    const checkbox = e.target.closest('input[data-action="toggle-exclude"]');
    if (!checkbox) return;
    const id = Number(checkbox.dataset.id);
    const manuallyExcluded = !checkbox.checked;
    try {
      await apiFetch(`/api/contacts/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ manually_excluded: manuallyExcluded }),
      });
      await loadContacts();
    } catch (err) {
      showToast(err.message, true);
      await loadContacts();
    }
  });

  el('contactsTbody').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const id = Number(btn.dataset.id);
    try {
      if (btn.dataset.action === 'opt-in') {
        await apiFetch(`/api/contacts/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({ opted_out: false }),
        });
        showToast('Contact opted back in.');
      } else if (btn.dataset.action === 'delete') {
        await apiFetch(`/api/contacts/${id}`, { method: 'DELETE' });
        showToast('Test contact removed.');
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
    btn.disabled = true;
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
      showToast(`${res.dryRun ? '[DRY RUN] ' : ''}Test poster sent to +${res.to}.`);
    } catch (err) {
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  // Broadcast modal
  el('btnApproveSend').addEventListener('click', () => openConfirmModal(false));
  el('btnResumeSend').addEventListener('click', () => openConfirmModal(true));
  el('btnCancelModal').addEventListener('click', closeConfirmModal);
  el('btnModalCancel').addEventListener('click', closeConfirmModal);
  el('btnModalConfirm').addEventListener('click', executeBroadcast);

  // Login modal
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
      el('loginModal').classList.add('hidden');
      await bootstrap();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  });
}

bindEvents();
updateSendModeUi();
bootstrap();
