import crypto from 'node:crypto';
import express from 'express';
import { normalizePhone } from '../utils/phone.js';
import { safeEqualStrings } from '../utils/auth.js';

const OPT_OUT_KEYWORDS = new Set(['STOP', 'UNSUBSCRIBE', 'CANCEL', 'OPT OUT', 'OPTOUT']);
const OPT_IN_KEYWORDS = new Set(['START', 'SUBSCRIBE', 'RESUME']);

function verifySignature(rawBody, signatureHeader, appSecret) {
  if (!appSecret) return true;
  if (!signatureHeader || !rawBody) return false;

  const expected =
    'sha256=' +
    crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');

  return safeEqualStrings(String(signatureHeader).trim(), expected);
}

function extractMessageText(msg) {
  if (!msg || typeof msg !== 'object') return '';
  if (msg.text?.body) return String(msg.text.body);
  if (msg.button?.text) return String(msg.button.text);
  if (msg.interactive?.button_reply?.title) return String(msg.interactive.button_reply.title);
  if (msg.interactive?.list_reply?.title) return String(msg.interactive.list_reply.title);
  return '';
}

export function createWebhookRouter({ repos, config }) {
  const router = express.Router();

  // Meta Webhook Verification Handshake
  router.get('/', (req, res) => {
    const mode = String(req.query['hub.mode'] || '');
    const token = String(req.query['hub.verify_token'] || '');
    const challenge = String(req.query['hub.challenge'] || '');

    if (
      mode === 'subscribe' &&
      config.WHATSAPP_VERIFY_TOKEN &&
      safeEqualStrings(token, config.WHATSAPP_VERIFY_TOKEN)
    ) {
      return res.status(200).type('text/plain').send(challenge);
    }

    return res.status(403).type('text/plain').send('Forbidden');
  });

  // Meta Incoming Messages & Delivery Statuses
  router.post('/', (req, res) => {
    if (config.WHATSAPP_APP_SECRET) {
      const signature = req.get('x-hub-signature-256');
      if (!verifySignature(req.rawBody, signature, config.WHATSAPP_APP_SECRET)) {
        return res.status(401).json({ error: 'Invalid webhook signature' });
      }
    }

    const body = req.body;
    const entries = Array.isArray(body?.entry) ? body.entry : [];

    let messagesProcessed = 0;
    let duplicatesSkipped = 0;
    let statusesUpdated = 0;
    let optOuts = 0;

    for (const entry of entries) {
      const changes = Array.isArray(entry?.changes) ? entry.changes : [];
      for (const change of changes) {
        const value = change?.value;
        if (!value || typeof value !== 'object') continue;

        const contactsMeta = Array.isArray(value.contacts) ? value.contacts : [];
        const contactByWaId = new Map();
        for (const meta of contactsMeta) {
          if (meta?.wa_id) contactByWaId.set(String(meta.wa_id), meta);
          if (meta?.user_id) contactByWaId.set(String(meta.user_id), meta);
        }

        const messages = Array.isArray(value.messages) ? value.messages : [];
        for (const msg of messages) {
          if (!msg || typeof msg !== 'object') continue;

          const wamid = msg.id ? String(msg.id) : null;
          if (wamid && !repos.seenEvents.recordIfNew(wamid, msg.type || 'message')) {
            duplicatesSkipped += 1;
            continue;
          }

          const rawFrom = msg.from ? String(msg.from) : null;
          const meta =
            (rawFrom && contactByWaId.get(rawFrom)) ||
            (msg.from_user_id && contactByWaId.get(String(msg.from_user_id))) ||
            contactsMeta[0] ||
            null;

          const phone = rawFrom ? normalizePhone(rawFrom, config.DEFAULT_COUNTRY_CODE) : null;
          const bsuid = msg.from_user_id || meta?.user_id || null;
          const username = meta?.profile?.username || null;
          const displayName = meta?.profile?.name || null;

          if (!phone && !bsuid) {
            continue;
          }

          const now = new Date().toISOString();
          repos.contacts.upsertFromWebhook({
            phone,
            bsuid: bsuid ? String(bsuid) : null,
            username: username ? String(username) : null,
            displayName: displayName ? String(displayName) : null,
            source: 'webhook',
            now,
          });

          const textUpper = extractMessageText(msg).trim().toUpperCase().replace(/\s+/g, ' ');
          if (OPT_OUT_KEYWORDS.has(textUpper)) {
            repos.contacts.setOptedOutByIdentifier({ phone, bsuid }, true, now);
            optOuts += 1;
          } else if (OPT_IN_KEYWORDS.has(textUpper)) {
            repos.contacts.setOptedOutByIdentifier({ phone, bsuid }, false, now);
          }

          messagesProcessed += 1;
        }

        const statuses = Array.isArray(value.statuses) ? value.statuses : [];
        for (const st of statuses) {
          if (!st || !st.id || !st.status) continue;
          const firstErr = Array.isArray(st.errors) && st.errors.length > 0 ? st.errors[0] : null;
          const updated = repos.sendLogs.updateStatusByWaMessageId(String(st.id), {
            status: String(st.status).toLowerCase(),
            errorCode: firstErr?.code ?? null,
            errorMessage: firstErr?.error_data?.details || firstErr?.title || firstErr?.message || null,
          });
          if (updated) {
            statusesUpdated += 1;
          }
        }
      }
    }

    return res.status(200).json({
      ok: true,
      messagesProcessed,
      duplicatesSkipped,
      statusesUpdated,
      optOuts,
    });
  });

  return router;
}
