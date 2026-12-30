import cron from 'node-cron';

const CRON_ENABLED_KEY = 'cron_enabled';

export function createSchedulerService({
  repos,
  googleContacts,
  aiGenerator,
  posterRenderer,
  recipientDiff,
  whatsapp,
  config,
}) {
  let task = null;
  let lastRunAt = null;
  let lastError = null;
  let runningJob = false;

  function isEnabled() {
    const stored = repos.syncState.getJson(CRON_ENABLED_KEY, null);
    if (typeof stored === 'boolean') return stored;
    return Boolean(config.CRON_ENABLED);
  }

  async function runJob() {
    if (runningJob) return { skipped: true, reason: 'already_running' };
    runningJob = true;
    lastRunAt = new Date().toISOString();
    lastError = null;

    try {
      // 1. Refresh Google Contacts snapshot if connected
      if (googleContacts.getStatus().connected) {
        const syncResult = await googleContacts.syncContacts();
        if (!syncResult.ok) {
          console.warn('[scheduler] Google Contacts sync warning:', syncResult.error);
        }
      }

      // 2. Generate a fresh "On This Day" draft — never auto-send to clients
      const note = await aiGenerator.generateNote({ mode: 'history', language: 'hi' });
      const draft = repos.drafts.create({
        mode: note.mode,
        topic: note.topic,
        language: note.language || 'hi',
        theme: 'auto',
        orientation: 'portrait',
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

      // 3. Render poster PNG once to verify typography/fonts
      await posterRenderer.renderPoster(draft);

      // 4. Optional single admin ping (never broadcasts to client list)
      const { counts } = recipientDiff.getDiff();
      if (config.ADMIN_PHONE_NUMBER && !config.DRY_RUN) {
        await whatsapp.sendAdminPing({
          phone: config.ADMIN_PHONE_NUMBER,
          title: draft.title,
          readyCount: counts.ready,
          dashboardUrl: config.APP_BASE_URL,
        });
      }

      return { ok: true, draftId: draft.id, readyCount: counts.ready };
    } catch (err) {
      lastError = err?.message || 'Scheduled draft job failed';
      console.error('[scheduler] Draft generation failed:', lastError);
      return { ok: false, error: lastError };
    } finally {
      runningJob = false;
    }
  }

  function ensureTask() {
    if (task) return task;
    if (!cron.validate(config.CRON_SCHEDULE)) {
      console.warn(`[scheduler] Invalid CRON_SCHEDULE "${config.CRON_SCHEDULE}". Scheduler remains disabled.`);
      return null;
    }
    task = cron.createTask(
      config.CRON_SCHEDULE,
      () => {
        runJob();
      },
      {
        timezone: config.CRON_TIMEZONE,
        name: 'weekly-ai-poster-draft',
        noOverlap: true,
      },
    );
    return task;
  }

  function start() {
    if (repos.syncState.getJson(CRON_ENABLED_KEY, null) === null) {
      repos.syncState.setJson(CRON_ENABLED_KEY, Boolean(config.CRON_ENABLED));
    }

    const t = ensureTask();
    if (!t) return;

    if (isEnabled()) {
      t.start();
    } else {
      t.stop();
    }
  }

  function stop() {
    if (task) {
      task.stop();
    }
  }

  function destroy() {
    if (task) {
      task.destroy();
      task = null;
    }
  }

  function setEnabled(enabled) {
    const flag = Boolean(enabled);
    repos.syncState.setJson(CRON_ENABLED_KEY, flag);
    const t = ensureTask();
    if (t) {
      if (flag) t.start();
      else t.stop();
    }
    return getStatus();
  }

  function getStatus() {
    const enabled = isEnabled();
    const nextDate = task && enabled ? task.getNextRun() : null;
    return {
      enabled,
      schedule: config.CRON_SCHEDULE,
      timezone: config.CRON_TIMEZONE,
      validSchedule: cron.validate(config.CRON_SCHEDULE),
      nextRun: nextDate ? nextDate.toISOString() : null,
      lastRunAt,
      lastError,
      running: runningJob,
    };
  }

  return {
    start,
    stop,
    destroy,
    setEnabled,
    getStatus,
    runJob,
  };
}
