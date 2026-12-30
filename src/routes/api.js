import express from 'express';
import { z } from 'zod';
import { normalizePhone } from '../utils/phone.js';
import {
  SESSION_COOKIE_NAME,
  createSessionToken,
  verifyPassword,
} from '../utils/auth.js';
import { getMetaErrorHint } from '../services/whatsapp.js';
import {
  POSTER_THEMES,
  VALID_THEME_IDS,
  VALID_ORIENTATIONS,
  resolveDraftTheme,
} from '../services/posterRenderer.js';

const VISUAL_FIELDS = [
  'language',
  'theme',
  'orientation',
  'custom_palette',
  'badge_text',
  'title',
  'body_text',
  'company_name',
  'company_tagline',
  'company_contact',
  'bg_image_path',
  'bg_opacity',
];

const manualContactSchema = z.object({
  phone: z.string().min(4).max(32),
  display_name: z.string().max(100).optional(),
});

const patchContactSchema = z.object({
  manually_excluded: z.boolean().optional(),
  opted_out: z.boolean().optional(),
});

const mockSavedSchema = z.object({
  phones: z.union([z.array(z.string()), z.string()]),
});

const generateDraftSchema = z.object({
  mode: z.enum(['history', 'article']).default('history'),
  topic: z.string().max(160).optional().default(''),
  language: z.enum(['en', 'hi', 'hinglish']).optional().default('hi'),
  theme: z.enum(VALID_THEME_IDS).optional().default('auto'),
  orientation: z.enum(VALID_ORIENTATIONS).optional().default('portrait'),
  useMock: z.boolean().optional().default(false),
});

const patchDraftSchema = z.object({
  language: z.enum(['en', 'hi', 'hinglish']).optional(),
  theme: z.enum(VALID_THEME_IDS).optional(),
  orientation: z.enum(VALID_ORIENTATIONS).optional(),
  badge_text: z.string().min(1).max(60).optional(),
  title: z.string().min(1).max(160).optional(),
  body_text: z.string().min(1).max(3000).optional(),
  caption: z.string().max(1500).optional(),
  company_name: z.string().min(1).max(120).optional(),
  company_tagline: z.string().max(160).optional(),
  company_contact: z.string().max(160).optional(),
  illustration_prompt: z.string().max(400).optional(),
  bg_opacity: z.number().min(0).max(1).optional(),
});

const generateIllustrationSchema = z.object({
  prompt: z.string().max(400).optional(),
});

const selectIllustrationSchema = z.object({
  url: z.string().url().max(1000),
  title: z.string().max(240).optional(),
});

const uploadIllustrationSchema = z.object({
  image: z.string().min(16),
});

const testAdminSchema = z.object({
  phone: z.string().max(32).optional(),
  sendMode: z.enum(['image', 'template']).optional(),
  templateName: z.string().max(120).optional(),
  templateLang: z.string().max(32).optional(),
});

const sendBroadcastSchema = z.object({
  sendMode: z.enum(['image', 'template']).optional(),
  templateName: z.string().max(120).optional(),
  templateLang: z.string().max(32).optional(),
  resume: z.boolean().optional().default(false),
});

const schedulerToggleSchema = z.object({
  enabled: z.boolean(),
});

const loginSchema = z.object({
  password: z.string().min(1),
});

function parseId(raw) {
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) {
    const err = new Error('Invalid numeric ID.');
    err.statusCode = 400;
    throw err;
  }
  return num;
}

export function createApiRouter({
  repos,
  config,
  adminAuth,
  googleContacts,
  recipientDiff,
  aiGenerator,
  illustrationGenerator,
  posterRenderer,
  whatsapp,
  broadcaster,
  scheduler,
}) {
  const router = express.Router();

  // Public auth endpoints (used only when ADMIN_PASSWORD is configured)
  router.post('/auth/login', (req, res) => {
    if (!config.ADMIN_PASSWORD) {
      return res.json({ ok: true, authRequired: false });
    }
    const { password } = loginSchema.parse(req.body);
    if (!verifyPassword(password, config.ADMIN_PASSWORD)) {
      return res.status(401).json({ error: 'Incorrect password' });
    }
    const token = createSessionToken(config.ADMIN_PASSWORD);
    res.cookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.NODE_ENV === 'production' && config.APP_BASE_URL.startsWith('https://'),
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    return res.json({ ok: true, authRequired: true });
  });

  router.post('/auth/logout', (req, res) => {
    res.clearCookie(SESSION_COOKIE_NAME);
    return res.json({ ok: true });
  });

  // Protect all operational API endpoints
  router.use(adminAuth);

  router.get('/status', (req, res) => {
    const { counts } = recipientDiff.getDiff();
    return res.json({
      dryRun: config.DRY_RUN,
      authEnabled: Boolean(config.ADMIN_PASSWORD),
      defaultCountryCode: config.DEFAULT_COUNTRY_CODE,
      appBaseUrl: config.APP_BASE_URL,
      whatsapp: {
        configured: whatsapp.isConfigured(),
        apiVersion: config.WHATSAPP_API_VERSION,
        defaultSendMode: config.WHATSAPP_SEND_MODE,
        templateName: config.WHATSAPP_TEMPLATE_NAME,
        templateLang: config.WHATSAPP_TEMPLATE_LANG,
        adminPhoneConfigured: Boolean(config.ADMIN_PHONE_NUMBER),
        broadcastDelayMs: config.BROADCAST_DELAY_MS,
      },
      gemini: {
        configured: aiGenerator.isConfigured(),
        primaryModel: config.GEMINI_PRIMARY_MODEL,
        fallbackModel: config.GEMINI_FALLBACK_MODEL,
        imageModel: config.GEMINI_IMAGE_MODEL,
      },
      posterThemes: Object.values(POSTER_THEMES).map((t) => ({
        id: t.id,
        label: t.label,
        swatch: t.swatch,
      })),
      google: googleContacts.getStatus(),
      scheduler: scheduler.getStatus(),
      broadcast: broadcaster.getJobState(),
      contacts: counts,
      companyDefaults: {
        company_name: config.COMPANY_NAME,
        company_tagline: config.COMPANY_TAGLINE,
        company_contact: config.COMPANY_CONTACT,
      },
    });
  });

  // Google Contacts Sync & Mock Saved List
  router.post('/google/sync', async (req, res) => {
    const result = await googleContacts.syncContacts();
    const diff = recipientDiff.getDiff();
    return res.status(result.ok ? 200 : 400).json({
      ...result,
      google: googleContacts.getStatus(),
      counts: diff.counts,
    });
  });

  router.get('/google/mock-saved', (req, res) => {
    return res.json({ phones: googleContacts.getMockSavedPhones() });
  });

  router.post('/google/mock-saved', (req, res) => {
    const parsed = mockSavedSchema.parse(req.body);
    const result = googleContacts.setMockSavedPhones(parsed.phones);
    const diff = recipientDiff.getDiff();
    return res.json({
      ok: true,
      ...result,
      google: googleContacts.getStatus(),
      counts: diff.counts,
    });
  });

  // Contacts
  router.get('/contacts', (req, res) => {
    const filter = typeof req.query.filter === 'string' ? req.query.filter : 'all';
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const diff = recipientDiff.getDiff({ filter, q });
    return res.json(diff);
  });

  router.post('/contacts/manual', (req, res) => {
    const parsed = manualContactSchema.parse(req.body);
    const normalized = normalizePhone(parsed.phone, config.DEFAULT_COUNTRY_CODE);
    if (!normalized) {
      return res.status(400).json({
        error: `Could not normalize phone number "${parsed.phone}". Enter a valid mobile/international number.`,
      });
    }
    const { contact, created } = repos.contacts.createManual({
      phone: normalized,
      displayName: parsed.display_name?.trim() || null,
    });
    const diff = recipientDiff.getDiff();
    return res.status(created ? 201 : 200).json({
      ok: true,
      created,
      contact,
      counts: diff.counts,
    });
  });

  router.patch('/contacts/:id', (req, res) => {
    const id = parseId(req.params.id);
    const parsed = patchContactSchema.parse(req.body);
    const updated = repos.contacts.updateFlags(id, parsed);
    if (!updated) {
      return res.status(404).json({ error: `Contact #${id} not found.` });
    }
    const diff = recipientDiff.getDiff();
    return res.json({
      ok: true,
      contact: updated,
      counts: diff.counts,
    });
  });

  router.delete('/contacts/:id', (req, res) => {
    const id = parseId(req.params.id);
    const deleted = repos.contacts.deleteById(id);
    if (!deleted) {
      return res.status(404).json({ error: `Contact #${id} not found.` });
    }
    const diff = recipientDiff.getDiff();
    return res.json({
      ok: true,
      counts: diff.counts,
    });
  });

  // Drafts
  function enrichDraft(draft) {
    if (!draft) return draft;
    const topicTheme = resolveDraftTheme({ ...draft, theme: 'auto' });
    return {
      ...draft,
      topic_theme_preview: {
        label: topicTheme.label,
        swatch: topicTheme.swatch,
      },
    };
  }

  router.get('/drafts', (req, res) => {
    const list = repos.drafts.listAll().map((draft) => ({
      ...enrichDraft(draft),
      logSummary: repos.sendLogs.getSummaryByDraft(draft.id),
    }));
    return res.json({ drafts: list });
  });

  router.get('/drafts/:id', (req, res) => {
    const id = parseId(req.params.id);
    const draft = repos.drafts.getById(id);
    if (!draft) {
      return res.status(404).json({ error: `Draft #${id} not found.` });
    }
    return res.json({
      draft: enrichDraft(draft),
      logSummary: repos.sendLogs.getSummaryByDraft(id),
    });
  });

  router.post('/drafts/generate', async (req, res) => {
    const parsed = generateDraftSchema.parse(req.body || {});
    const note = await aiGenerator.generateNote({
      mode: parsed.mode,
      topic: parsed.topic,
      language: parsed.language,
      useMock: parsed.useMock,
    });

    let draft = repos.drafts.create({
      mode: note.mode,
      topic: note.topic,
      language: note.language || parsed.language,
      theme: parsed.theme,
      orientation: parsed.orientation,
      custom_palette: note.color_theme || null,
      badge_text: note.badge_text,
      title: note.title,
      body_text: note.body_text,
      caption: note.caption,
      company_name: config.COMPANY_NAME,
      company_tagline: config.COMPANY_TAGLINE,
      company_contact: config.COMPANY_CONTACT,
      illustration_prompt: note.illustration_prompt || null,
      status: 'pending',
    });

    // Automatically attach a real historical/documentary photograph (skip during offline mock tests)
    let illustrationMeta = null;
    if (draft.illustration_prompt && !parsed.useMock) {
      try {
        const bg = await illustrationGenerator.generateForDraft(draft.id, draft.illustration_prompt);
        draft = repos.drafts.updateEditable(
          draft.id,
          { bg_image_path: bg.filePath, bg_opacity: 0.96 },
          { invalidateMedia: true },
        );
        illustrationMeta = { engine: bg.engine, model: bg.model };
      } catch {
        // Non-fatal: draft is still saved cleanly without photo
      }
    }

    return res.status(201).json({
      ok: true,
      draft: enrichDraft(draft),
      generationMeta: {
        source: note.source,
        model: note.model,
        illustration: illustrationMeta,
      },
    });
  });

  router.patch('/drafts/:id', (req, res) => {
    const id = parseId(req.params.id);
    const existing = repos.drafts.getById(id);
    if (!existing) {
      return res.status(404).json({ error: `Draft #${id} not found.` });
    }

    const parsed = patchDraftSchema.parse(req.body || {});
    const visualChanged = VISUAL_FIELDS.some(
      (field) => parsed[field] !== undefined && String(parsed[field]) !== String(existing[field] ?? ''),
    );

    const updated = repos.drafts.updateEditable(id, parsed, { invalidateMedia: visualChanged });
    return res.json({
      ok: true,
      draft: enrichDraft(updated),
      mediaInvalidated: visualChanged,
    });
  });

  router.post('/drafts/:id/illustration/generate', async (req, res) => {
    const id = parseId(req.params.id);
    const existing = repos.drafts.getById(id);
    if (!existing) {
      return res.status(404).json({ error: `Draft #${id} not found.` });
    }

    const parsed = generateIllustrationSchema.parse(req.body || {});
    const prompt = (parsed.prompt ?? existing.illustration_prompt ?? existing.topic ?? existing.title ?? '').trim();

    const generated = await illustrationGenerator.generateForDraft(id, prompt);
    const nextOpacity = Number(existing.bg_opacity) <= 0.35 ? 0.96 : existing.bg_opacity;
    const updated = repos.drafts.updateEditable(
      id,
      {
        illustration_prompt: prompt,
        bg_image_path: generated.filePath,
        bg_opacity: nextOpacity,
      },
      { invalidateMedia: true },
    );

    return res.json({
      ok: true,
      draft: enrichDraft(updated),
      illustration: {
        mime: generated.mime,
        bytes: generated.bytes,
        model: generated.model,
        selectedUrl: generated.selectedUrl || null,
      },
      candidates: generated.candidates || [],
    });
  });

  router.post('/drafts/:id/illustration/select', async (req, res) => {
    const id = parseId(req.params.id);
    const existing = repos.drafts.getById(id);
    if (!existing) {
      return res.status(404).json({ error: `Draft #${id} not found.` });
    }

    const parsed = selectIllustrationSchema.parse(req.body || {});
    const applied = await illustrationGenerator.applyCandidateUrl(
      id,
      parsed.url,
      parsed.title || 'Selected photograph',
      'selected-candidate',
    );
    const nextOpacity = Number(existing.bg_opacity) <= 0.35 ? 0.96 : existing.bg_opacity;
    const updated = repos.drafts.updateEditable(
      id,
      {
        bg_image_path: applied.filePath,
        bg_opacity: nextOpacity,
      },
      { invalidateMedia: true },
    );

    return res.json({
      ok: true,
      draft: enrichDraft(updated),
      illustration: {
        mime: applied.mime,
        bytes: applied.bytes,
        model: applied.model,
        selectedUrl: applied.selectedUrl,
      },
    });
  });

  router.post('/drafts/:id/illustration/upload', (req, res) => {
    const id = parseId(req.params.id);
    const existing = repos.drafts.getById(id);
    if (!existing) {
      return res.status(404).json({ error: `Draft #${id} not found.` });
    }

    const parsed = uploadIllustrationSchema.parse(req.body || {});
    const saved = illustrationGenerator.saveUploadedBase64(id, parsed.image);
    const nextOpacity = Number(existing.bg_opacity) <= 0.35 ? 0.96 : existing.bg_opacity;
    const updated = repos.drafts.updateEditable(
      id,
      { bg_image_path: saved.filePath, bg_opacity: nextOpacity },
      { invalidateMedia: true },
    );

    return res.json({
      ok: true,
      draft: updated,
      illustration: {
        mime: saved.mime,
        bytes: saved.bytes,
      },
    });
  });

  router.delete('/drafts/:id/illustration', (req, res) => {
    const id = parseId(req.params.id);
    const existing = repos.drafts.getById(id);
    if (!existing) {
      return res.status(404).json({ error: `Draft #${id} not found.` });
    }

    illustrationGenerator.removeForDraft(id, existing.bg_image_path);
    const updated = repos.drafts.updateEditable(
      id,
      { bg_image_path: null },
      { invalidateMedia: true },
    );

    return res.json({
      ok: true,
      draft: updated,
    });
  });

  router.get('/drafts/:id/poster.png', async (req, res) => {
    const id = parseId(req.params.id);
    const draft = repos.drafts.getById(id);
    if (!draft) {
      return res.status(404).json({ error: `Draft #${id} not found.` });
    }

    const { pngBuffer, mediaHash } = await posterRenderer.renderPoster(draft);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Poster-Hash', mediaHash);
    return res.status(200).send(pngBuffer);
  });

  router.post('/drafts/:id/test-admin', async (req, res) => {
    const id = parseId(req.params.id);
    const draft = repos.drafts.getById(id);
    if (!draft) {
      return res.status(404).json({ error: `Draft #${id} not found.` });
    }

    const parsed = testAdminSchema.parse(req.body || {});
    const rawTarget = parsed.phone || config.ADMIN_PHONE_NUMBER;
    if (!rawTarget && !config.DRY_RUN) {
      return res.status(400).json({
        error: 'Provide a test phone number or set ADMIN_PHONE_NUMBER in .env.',
      });
    }

    const targetPhone = rawTarget
      ? normalizePhone(rawTarget, config.DEFAULT_COUNTRY_CODE)
      : '910000000000';

    if (!targetPhone) {
      return res.status(400).json({
        error: `Invalid test phone number "${rawTarget}".`,
      });
    }

    const { mediaId } = await broadcaster.ensureMediaId(draft);
    const sendMode = parsed.sendMode || config.WHATSAPP_SEND_MODE;
    const result = await whatsapp.sendPosterMessage({
      recipientPhone: targetPhone,
      mediaId,
      caption: draft.caption,
      mode: sendMode,
      templateName: parsed.templateName || config.WHATSAPP_TEMPLATE_NAME,
      templateLang: parsed.templateLang || config.WHATSAPP_TEMPLATE_LANG,
    });

    // If recipient exists in contacts, record in send_logs so async Meta webhook failures surface in Delivery Log
    const existingContact = repos.contacts.getByPhone(targetPhone);
    if (existingContact && result.messageId) {
      repos.sendLogs.upsertAttempt({
        draftId: draft.id,
        contactId: existingContact.id,
        recipientIdentifier: targetPhone,
        waMessageId: result.messageId,
        status: 'sent',
      });
    }

    return res.json({
      ok: true,
      dryRun: result.dryRun,
      to: targetPhone,
      sendMode,
      messageId: result.messageId,
    });
  });

  router.post('/drafts/:id/send', async (req, res) => {
    const id = parseId(req.params.id);
    const parsed = sendBroadcastSchema.parse(req.body || {});

    const result = await broadcaster.startBroadcast({
      draftId: id,
      sendMode: parsed.sendMode || config.WHATSAPP_SEND_MODE,
      templateName: parsed.templateName || config.WHATSAPP_TEMPLATE_NAME,
      templateLang: parsed.templateLang || config.WHATSAPP_TEMPLATE_LANG,
      resume: parsed.resume,
    });

    if (!result.started) {
      return res.status(200).json(result);
    }

    return res.status(202).json(result);
  });

  router.get('/drafts/:id/logs', (req, res) => {
    const id = parseId(req.params.id);
    const draft = repos.drafts.getById(id);
    if (!draft) {
      return res.status(404).json({ error: `Draft #${id} not found.` });
    }

    const logs = repos.sendLogs.listByDraft(id).map((row) => ({
      ...row,
      error_hint: getMetaErrorHint(row.error_code),
    }));

    return res.json({
      draftId: id,
      draftStatus: draft.status,
      summary: repos.sendLogs.getSummaryByDraft(id),
      broadcast: broadcaster.getJobState(),
      logs,
    });
  });

  // Scheduler
  router.post('/scheduler/toggle', (req, res) => {
    const { enabled } = schedulerToggleSchema.parse(req.body || {});
    const status = scheduler.setEnabled(enabled);
    return res.json({ ok: true, scheduler: status });
  });

  return router;
}
