import crypto from 'node:crypto';

export const META_ERROR_HINTS = {
  '131030': 'Recipient phone number is not in Meta’s allowed test list (max 5 numbers in sandbox).',
  '131031': 'Meta locked this WhatsApp Business Account. Open Meta WhatsApp Manager → Alerts / Account Quality to resolve.',
  '131049': 'Meta per-user marketing frequency cap reached. Retry this contact later.',
  '131047': 'Outside the 24-hour customer service window. Switch send mode to Approved Template.',
  '190': 'WhatsApp access token expired or invalid. Refresh your token in Meta API Setup.',
  '131026': 'Message undeliverable (recipient may not be on WhatsApp or blocked business messages).',
  '132000': 'Template parameter count mismatch. Check the approved template header/body variables.',
  '132001': 'Template name or language does not exist or is not yet approved in Meta Business.',
};

export function getMetaErrorHint(code) {
  if (code === null || code === undefined || code === '') return null;
  return META_ERROR_HINTS[String(code)] || null;
}

export class WhatsAppApiError extends Error {
  constructor(message, { code = null, status = 500, raw = null } = {}) {
    super(message);
    this.name = 'WhatsAppApiError';
    this.code = code !== null && code !== undefined ? String(code) : null;
    this.status = status;
    this.hint = getMetaErrorHint(this.code);
    this.raw = raw;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createWhatsAppService({ config, fetchImpl = fetch }) {
  function isConfigured() {
    return Boolean(config.WHATSAPP_PHONE_NUMBER_ID && config.WHATSAPP_ACCESS_TOKEN);
  }

  function graphUrl(suffix) {
    return `https://graph.facebook.com/${config.WHATSAPP_API_VERSION}/${config.WHATSAPP_PHONE_NUMBER_ID}/${suffix}`;
  }

  function ensureLiveConfigured() {
    if (!isConfigured()) {
      throw new WhatsAppApiError(
        'WhatsApp Cloud API credentials (WHATSAPP_PHONE_NUMBER_ID / WHATSAPP_ACCESS_TOKEN) are missing. Enable DRY_RUN=true or configure them in .env.',
        { status: 400 },
      );
    }
  }

  async function parseGraphResponse(res) {
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const apiErr = data?.error || {};
      const code = apiErr.code ?? res.status;
      const details = apiErr.error_data?.details ? ` — ${apiErr.error_data.details}` : '';
      const message = `${apiErr.message || `WhatsApp Cloud API error (HTTP ${res.status})`}${details}`;
      throw new WhatsAppApiError(message, { code, status: res.status, raw: data });
    }
    return data;
  }

  async function uploadMedia(pngBuffer) {
    if (config.DRY_RUN) {
      return {
        id: `mock_media_${Date.now()}`,
        dryRun: true,
      };
    }

    ensureLiveConfigured();

    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', 'image/png');
    form.append('file', new Blob([pngBuffer], { type: 'image/png' }), 'poster.png');

    const res = await fetchImpl(graphUrl('media'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.WHATSAPP_ACCESS_TOKEN}`,
      },
      body: form,
    });

    const data = await parseGraphResponse(res);
    if (!data?.id) {
      throw new WhatsAppApiError('Meta media upload succeeded without returning a media ID.');
    }

    return { id: String(data.id), dryRun: false };
  }

  async function sendPosterMessage({
    recipientPhone = null,
    recipientBsuid = null,
    mediaId,
    caption = '',
    mode = config.WHATSAPP_SEND_MODE,
    templateName = config.WHATSAPP_TEMPLATE_NAME,
    templateLang = config.WHATSAPP_TEMPLATE_LANG,
  }) {
    if (!recipientPhone && !recipientBsuid) {
      throw new WhatsAppApiError('Recipient has neither a phone number nor a BSUID.', { status: 400 });
    }

    if (config.DRY_RUN) {
      await sleep(150);
      return {
        messageId: `wamid.dryrun_${crypto.randomUUID()}`,
        dryRun: true,
      };
    }

    ensureLiveConfigured();

    const payload = {
      messaging_product: 'whatsapp',
    };

    if (recipientPhone) {
      payload.to = recipientPhone;
    } else {
      // Meta BSUID-only sending uses `recipient` instead of `to`.
      // Verify the exact field requirement on your live Graph API v27.0 account before cold-sending to BSUID-only users.
      payload.recipient = recipientBsuid;
    }

    if (mode === 'template') {
      payload.type = 'template';
      payload.template = {
        name: templateName || config.WHATSAPP_TEMPLATE_NAME,
        language: { code: templateLang || config.WHATSAPP_TEMPLATE_LANG },
        components: [
          {
            type: 'header',
            parameters: [{ type: 'image', image: { id: mediaId } }],
          },
          {
            type: 'body',
            parameters: [{ type: 'text', text: caption || ' ' }],
          },
        ],
      };
    } else {
      payload.type = 'image';
      payload.image = {
        id: mediaId,
        caption: caption || '',
      };
    }

    const res = await fetchImpl(graphUrl('messages'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.WHATSAPP_ACCESS_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const data = await parseGraphResponse(res);
    const messageId = data?.messages?.[0]?.id || null;
    return { messageId, dryRun: false };
  }

  async function sendAdminPing({ phone = config.ADMIN_PHONE_NUMBER, title, readyCount, dashboardUrl }) {
    if (config.DRY_RUN || !phone || !isConfigured()) {
      return { skipped: true };
    }

    const text = [
      `Draft ready for review: "${title}"`,
      `Unsaved contacts ready to receive: ${readyCount}`,
      `Open dashboard to preview & approve: ${dashboardUrl}`,
    ].join('\n');

    const res = await fetchImpl(graphUrl('messages'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.WHATSAPP_ACCESS_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: phone,
        type: 'text',
        text: { body: text },
      }),
    });

    const data = await parseGraphResponse(res);
    return { skipped: false, messageId: data?.messages?.[0]?.id || null };
  }

  return {
    isConfigured,
    uploadMedia,
    sendPosterMessage,
    sendAdminPing,
    getMetaErrorHint,
  };
}
