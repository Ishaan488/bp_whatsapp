import path from 'node:path';
import { pathToFileURL } from 'node:url';
import express from 'express';
import { ZodError } from 'zod';
import { loadConfig } from './config.js';
import { createDatabase } from './db/index.js';
import { createRepositories } from './db/repositories.js';
import { createAuthMiddleware } from './utils/auth.js';
import { createGoogleContactsService } from './services/googleContacts.js';
import { createRecipientDiffService } from './services/recipientDiff.js';
import { createPosterRenderer } from './services/posterRenderer.js';
import { createAiGenerator } from './services/aiGenerator.js';
import { createIllustrationGenerator } from './services/illustrationGenerator.js';
import { createWhatsAppService } from './services/whatsapp.js';
import { createBroadcasterService } from './services/broadcaster.js';
import { createSchedulerService } from './services/scheduler.js';
import { createWebhookRouter } from './routes/webhook.js';
import { createAuthRouter } from './routes/auth.js';
import { createApiRouter } from './routes/api.js';

export function createApp(overrides = {}) {
  const config = overrides.config || loadConfig();
  const dbHandle = overrides.dbHandle || createDatabase(config.DB_PATH);
  const repos = createRepositories(dbHandle.db);

  const googleContacts =
    overrides.googleContacts ||
    createGoogleContactsService({ repos, config });
  const recipientDiff =
    overrides.recipientDiff ||
    createRecipientDiffService({ repos, googleContacts, config });
  const posterRenderer =
    overrides.posterRenderer ||
    createPosterRenderer({ fontsDir: config.FONTS_DIR });
  const aiGenerator =
    overrides.aiGenerator ||
    createAiGenerator({ config });
  const illustrationGenerator =
    overrides.illustrationGenerator ||
    createIllustrationGenerator({ config });
  const whatsapp =
    overrides.whatsapp ||
    createWhatsAppService({ config });
  const broadcaster =
    overrides.broadcaster ||
    createBroadcasterService({
      repos,
      posterRenderer,
      recipientDiff,
      whatsapp,
      config,
    });
  const scheduler =
    overrides.scheduler ||
    createSchedulerService({
      repos,
      googleContacts,
      aiGenerator,
      illustrationGenerator,
      posterRenderer,
      recipientDiff,
      whatsapp,
      config,
    });

  const adminAuth = createAuthMiddleware(config);

  const app = express();
  app.disable('x-powered-by');

  // Capture rawBody buffer for Meta X-Hub-Signature-256 HMAC verification
  app.use(
    express.json({
      limit: '8mb',
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    }),
  );

  // Health endpoint (verifies SQLite readiness + uptime)
  app.get('/healthz', (_req, res) => {
    try {
      dbHandle.db.prepare('SELECT 1').get();
      res.json({
        ok: true,
        db: 'ok',
        dryRun: config.DRY_RUN,
        uptimeSec: Math.round(process.uptime()),
      });
    } catch (err) {
      res.status(503).json({ ok: false, db: 'error', error: err?.message || 'DB unavailable' });
    }
  });

  app.use('/webhook', createWebhookRouter({ repos, config }));
  app.use('/auth', createAuthRouter({ googleContacts, adminAuth }));
  app.use(
    '/api',
    createApiRouter({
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
    }),
  );

  // Bundled static TTF fonts for visual unity with rendered posters
  app.use('/fonts', express.static(config.FONTS_DIR, { maxAge: '7d' }));

  // Static 1-page admin dashboard (no-store ensures edits always load fresh without stale browser cache)
  app.use(
    express.static(config.PUBLIC_DIR, {
      etag: false,
      lastModified: false,
      setHeaders: (res) => {
        res.setHeader('Cache-Control', 'no-store');
      },
    }),
  );

  // SPA fallback for root navigation
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/webhook') || req.path.startsWith('/auth/')) {
      return next();
    }
    return res.sendFile(path.join(config.PUBLIC_DIR, 'index.html'));
  });

  // 404 for unknown API routes
  app.use((req, res) => {
    res.status(404).json({ error: `Not found: ${req.method} ${req.path}` });
  });

  // Centralized error handler
  app.use((err, _req, res, _next) => {
    if (err instanceof ZodError) {
      return res.status(400).json({
        error: 'Validation failed',
        details: err.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }

    const status = Number(err?.statusCode || err?.status || 500);
    const safeStatus = status >= 400 && status < 600 ? status : 500;
    if (safeStatus >= 500) {
      console.error('[server] Error:', err);
    }

    return res.status(safeStatus).json({
      error: err?.message || 'Internal server error',
      ...(err?.code ? { code: String(err.code) } : {}),
      ...(err?.hint ? { hint: err.hint } : {}),
    });
  });

  return {
    app,
    config,
    dbHandle,
    repos,
    services: {
      googleContacts,
      recipientDiff,
      posterRenderer,
      aiGenerator,
      illustrationGenerator,
      whatsapp,
      broadcaster,
      scheduler,
    },
    close() {
      scheduler.destroy();
      dbHandle.close();
    },
  };
}

function startServer() {
  const ctx = createApp();
  ctx.services.scheduler.start();

  const server = ctx.app.listen(ctx.config.PORT, () => {
    const modeLabel = ctx.config.DRY_RUN ? 'DRY_RUN (safe local mode)' : 'LIVE (Meta Cloud API)';
    console.log('');
    console.log('WhatsApp AI Poster Broadcast Dashboard');
    console.log('--------------------------------------');
    console.log(`URL:      http://localhost:${ctx.config.PORT}`);
    console.log(`Mode:     ${modeLabel}`);
    console.log(`DB:       ${ctx.config.DB_PATH}`);
    console.log(`Gemini:   ${ctx.services.aiGenerator.isConfigured() ? ctx.config.GEMINI_PRIMARY_MODEL : 'Mock sample mode (no GEMINI_API_KEY)'}`);
    console.log(`Google:   ${ctx.services.googleContacts.isConfigured() ? 'OAuth configured' : 'Not configured (mock saved list available)'}`);
    console.log(`Cron:     ${ctx.services.scheduler.getStatus().enabled ? `${ctx.config.CRON_SCHEDULE} (${ctx.config.CRON_TIMEZONE})` : 'Disabled'}`);
    console.log('');
  });

  const shutdown = (signal) => {
    console.log(`\nReceived ${signal}, shutting down gracefully...`);
    server.close(() => {
      ctx.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    console.error('[server] Unhandled promise rejection (caught):', reason);
  });
  process.on('uncaughtExceptionMonitor', (err) => {
    console.error('[server] Uncaught exception:', err);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer();
}
