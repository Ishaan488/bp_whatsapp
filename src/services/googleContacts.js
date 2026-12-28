import crypto from 'node:crypto';
import { normalizePhone } from '../utils/phone.js';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_PEOPLE_URL = 'https://people.googleapis.com/v1/people/me/connections';
const CONTACTS_SCOPE = 'https://www.googleapis.com/auth/contacts.readonly';

const STATE_KEYS = {
  tokens: 'google_tokens',
  snapshot: 'google_contacts_snapshot',
  lastSyncedAt: 'google_last_synced_at',
  oauthState: 'google_oauth_state',
  mockSavedPhones: 'mock_saved_phones',
};

export function createGoogleContactsService({ repos, config, fetchImpl = fetch }) {
  function isConfigured() {
    return Boolean(config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET);
  }

  function getAuthUrl() {
    if (!isConfigured()) {
      const err = new Error('Google OAuth credentials (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) are not configured.');
      err.statusCode = 400;
      throw err;
    }

    const state = crypto.randomBytes(24).toString('hex');
    repos.syncState.setJson(STATE_KEYS.oauthState, {
      state,
      createdAt: Date.now(),
    });

    const params = new URLSearchParams({
      client_id: config.GOOGLE_CLIENT_ID,
      redirect_uri: config.GOOGLE_REDIRECT_URI,
      response_type: 'code',
      scope: CONTACTS_SCOPE,
      access_type: 'offline',
      prompt: 'consent',
      state,
    });

    return `${GOOGLE_AUTH_URL}?${params.toString()}`;
  }

  async function handleCallback(code, state) {
    if (!isConfigured()) {
      throw new Error('Google OAuth credentials are not configured.');
    }
    if (!code) {
      throw new Error('Missing authorization code from Google.');
    }

    const storedState = repos.syncState.getJson(STATE_KEYS.oauthState);
    if (!storedState || !state || storedState.state !== state) {
      throw new Error('Invalid or expired OAuth state parameter.');
    }
    // Reject state older than 15 minutes
    if (Date.now() - Number(storedState.createdAt || 0) > 15 * 60 * 1000) {
      repos.syncState.deleteKey(STATE_KEYS.oauthState);
      throw new Error('OAuth session expired. Please try connecting again.');
    }
    repos.syncState.deleteKey(STATE_KEYS.oauthState);

    const body = new URLSearchParams({
      code,
      client_id: config.GOOGLE_CLIENT_ID,
      client_secret: config.GOOGLE_CLIENT_SECRET,
      redirect_uri: config.GOOGLE_REDIRECT_URI,
      grant_type: 'authorization_code',
    });

    const res = await fetchImpl(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      throw new Error(data.error_description || data.error || `Google token exchange failed (HTTP ${res.status})`);
    }

    const existing = repos.syncState.getJson(STATE_KEYS.tokens, {});
    const tokens = {
      access_token: data.access_token,
      refresh_token: data.refresh_token || existing?.refresh_token || null,
      expiry_date: Date.now() + Number(data.expires_in || 3600) * 1000,
      status: 'connected',
      last_error: null,
    };

    repos.syncState.setJson(STATE_KEYS.tokens, tokens);
    return tokens;
  }

  function disconnect() {
    repos.syncState.deleteKey(STATE_KEYS.tokens);
    repos.syncState.deleteKey(STATE_KEYS.snapshot);
    repos.syncState.deleteKey(STATE_KEYS.lastSyncedAt);
    repos.syncState.deleteKey(STATE_KEYS.oauthState);
  }

  async function ensureFreshAccessToken() {
    const tokens = repos.syncState.getJson(STATE_KEYS.tokens);
    if (!tokens || (!tokens.access_token && !tokens.refresh_token)) {
      return { ok: false, notConnected: true, error: 'Google Contacts is not connected yet.' };
    }

    const expiresSoon = !tokens.expiry_date || Date.now() >= Number(tokens.expiry_date) - 60_000;
    if (tokens.access_token && !expiresSoon && tokens.status !== 'reconnect_required') {
      return { ok: true, accessToken: tokens.access_token };
    }

    if (!tokens.refresh_token) {
      repos.syncState.setJson(STATE_KEYS.tokens, {
        ...tokens,
        status: 'reconnect_required',
        last_error: 'Missing refresh token. Please reconnect Google Contacts.',
      });
      return {
        ok: false,
        reconnectRequired: true,
        error: 'Missing refresh token. Please reconnect Google Contacts.',
      };
    }

    const body = new URLSearchParams({
      client_id: config.GOOGLE_CLIENT_ID,
      client_secret: config.GOOGLE_CLIENT_SECRET,
      refresh_token: tokens.refresh_token,
      grant_type: 'refresh_token',
    });

    const res = await fetchImpl(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      const errorCode = String(data.error || '');
      const errorMsg =
        errorCode === 'invalid_grant'
          ? 'Google OAuth refresh token expired or was revoked (common after 7 days in Testing mode). Please reconnect Google Contacts.'
          : data.error_description || data.error || `Token refresh failed (HTTP ${res.status}).`;

      repos.syncState.setJson(STATE_KEYS.tokens, {
        ...tokens,
        status: 'reconnect_required',
        last_error: errorMsg,
      });

      return {
        ok: false,
        reconnectRequired: true,
        error: errorMsg,
      };
    }

    const updated = {
      ...tokens,
      access_token: data.access_token,
      expiry_date: Date.now() + Number(data.expires_in || 3600) * 1000,
      status: 'connected',
      last_error: null,
    };
    repos.syncState.setJson(STATE_KEYS.tokens, updated);
    return { ok: true, accessToken: updated.access_token };
  }

  async function syncContacts() {
    if (!isConfigured()) {
      return {
        ok: false,
        notConfigured: true,
        error: 'Google OAuth is not configured. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env.',
      };
    }

    const tokenResult = await ensureFreshAccessToken();
    if (!tokenResult.ok) {
      return tokenResult;
    }

    const phoneSet = new Set();
    let totalContacts = 0;
    let pageToken = '';

    do {
      const params = new URLSearchParams({
        personFields: 'names,phoneNumbers',
        pageSize: '1000',
      });
      if (pageToken) {
        params.set('pageToken', pageToken);
      }

      const res = await fetchImpl(`${GOOGLE_PEOPLE_URL}?${params.toString()}`, {
        headers: {
          Authorization: `Bearer ${tokenResult.accessToken}`,
        },
      });

      if (res.status === 401) {
        const tokens = repos.syncState.getJson(STATE_KEYS.tokens, {});
        const msg = 'Google access token rejected. Please reconnect Google Contacts.';
        repos.syncState.setJson(STATE_KEYS.tokens, {
          ...tokens,
          status: 'reconnect_required',
          last_error: msg,
        });
        return { ok: false, reconnectRequired: true, error: msg };
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const errMsg = data?.error?.message || `Google People API failed (HTTP ${res.status})`;
        const tokens = repos.syncState.getJson(STATE_KEYS.tokens, {});
        repos.syncState.setJson(STATE_KEYS.tokens, {
          ...tokens,
          last_error: errMsg,
        });
        return { ok: false, error: errMsg };
      }

      const connections = Array.isArray(data.connections) ? data.connections : [];
      totalContacts += connections.length;

      for (const person of connections) {
        const phoneNumbers = Array.isArray(person.phoneNumbers) ? person.phoneNumbers : [];
        for (const entry of phoneNumbers) {
          const normalized = normalizePhone(entry?.value, config.DEFAULT_COUNTRY_CODE);
          if (normalized) {
            phoneSet.add(normalized);
          }
        }
      }

      pageToken = data.nextPageToken || '';
    } while (pageToken);

    const syncedAt = new Date().toISOString();
    const phones = Array.from(phoneSet).sort();
    repos.syncState.setJson(STATE_KEYS.snapshot, {
      phones,
      totalContacts,
      syncedAt,
    });
    repos.syncState.setJson(STATE_KEYS.lastSyncedAt, syncedAt);

    return {
      ok: true,
      totalContacts,
      uniquePhones: phones.length,
      syncedAt,
    };
  }

  function getMockSavedPhones() {
    const data = repos.syncState.getJson(STATE_KEYS.mockSavedPhones, { phones: [] });
    return Array.isArray(data?.phones) ? data.phones : [];
  }

  function setMockSavedPhones(rawList) {
    const items = Array.isArray(rawList)
      ? rawList
      : String(rawList || '')
          .split(/[\r\n,;]+/)
          .map((s) => s.trim())
          .filter(Boolean);

    const normalizedSet = new Set();
    const invalid = [];

    for (const raw of items) {
      const norm = normalizePhone(raw, config.DEFAULT_COUNTRY_CODE);
      if (norm) {
        normalizedSet.add(norm);
      } else {
        invalid.push(raw);
      }
    }

    const phones = Array.from(normalizedSet).sort();
    repos.syncState.setJson(STATE_KEYS.mockSavedPhones, {
      phones,
      updatedAt: new Date().toISOString(),
    });

    return { phones, invalid };
  }

  function getSavedPhoneSet() {
    const snapshot = repos.syncState.getJson(STATE_KEYS.snapshot, null);
    const googlePhones = Array.isArray(snapshot?.phones) ? snapshot.phones : [];
    const mockPhones = getMockSavedPhones();

    const savedSet = new Set();
    for (const p of googlePhones) savedSet.add(p);
    for (const p of mockPhones) savedSet.add(p);

    return {
      savedSet,
      googleCount: googlePhones.length,
      mockCount: mockPhones.length,
      googleSyncedAt: snapshot?.syncedAt || repos.syncState.getJson(STATE_KEYS.lastSyncedAt, null),
    };
  }

  function getStatus() {
    const tokens = repos.syncState.getJson(STATE_KEYS.tokens, null);
    const snapshot = repos.syncState.getJson(STATE_KEYS.snapshot, null);
    const mockPhones = getMockSavedPhones();
    const connected = Boolean(tokens && (tokens.access_token || tokens.refresh_token));
    const reconnectRequired = Boolean(tokens?.status === 'reconnect_required');

    return {
      configured: isConfigured(),
      connected,
      reconnectRequired,
      lastError: tokens?.last_error || null,
      lastSyncedAt: snapshot?.syncedAt || repos.syncState.getJson(STATE_KEYS.lastSyncedAt, null),
      totalContacts: Number(snapshot?.totalContacts || 0),
      googlePhoneCount: Array.isArray(snapshot?.phones) ? snapshot.phones.length : 0,
      mockPhoneCount: mockPhones.length,
    };
  }

  return {
    isConfigured,
    getAuthUrl,
    handleCallback,
    disconnect,
    syncContacts,
    getMockSavedPhones,
    setMockSavedPhones,
    getSavedPhoneSet,
    getStatus,
  };
}
