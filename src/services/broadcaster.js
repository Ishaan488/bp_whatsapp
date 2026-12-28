const MEDIA_CACHE_TTL_MS = 29 * 24 * 60 * 60 * 1000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createBroadcasterService({
  repos,
  posterRenderer,
  recipientDiff,
  whatsapp,
  config,
}) {
  let activeJob = null;
  let activePromise = null;

  function canReuseMediaId(draft, mediaHash) {
    if (!draft.media_id || draft.media_hash !== mediaHash || !draft.media_uploaded_at) {
      return false;
    }
    const isMockMedia = draft.media_id.startsWith('mock_media_');
    if (isMockMedia !== Boolean(config.DRY_RUN)) {
      return false;
    }
    const uploadedAtMs = Date.parse(draft.media_uploaded_at);
    if (!Number.isFinite(uploadedAtMs)) return false;
    return Date.now() - uploadedAtMs < MEDIA_CACHE_TTL_MS;
  }

  async function ensureMediaId(draft) {
    const { pngBuffer, mediaHash } = await posterRenderer.renderPoster(draft);
    if (canReuseMediaId(draft, mediaHash)) {
      return { mediaId: draft.media_id, mediaHash, reused: true };
    }

    const uploaded = await whatsapp.uploadMedia(pngBuffer);
    const uploadedAt = new Date().toISOString();
    repos.drafts.updateMediaCache(draft.id, {
      mediaId: uploaded.id,
      mediaUploadedAt: uploadedAt,
      mediaHash,
    });
    return { mediaId: uploaded.id, mediaHash, reused: false };
  }

  function getJobState() {
    if (!activeJob) {
      return {
        running: false,
        draftId: null,
        total: 0,
        processed: 0,
        sent: 0,
        failed: 0,
        dryRun: config.DRY_RUN,
      };
    }
    return { ...activeJob };
  }

  async function runBroadcastLoop({ job, draft, targets, mediaId, sendMode, templateName, templateLang }) {
    try {
      for (let i = 0; i < targets.length; i += 1) {
        const contact = targets[i];
        const identifier = contact.phone || contact.bsuid;
        job.currentRecipient = identifier;

        try {
          const result = await whatsapp.sendPosterMessage({
            recipientPhone: contact.phone,
            recipientBsuid: contact.bsuid,
            mediaId,
            caption: draft.caption,
            mode: sendMode,
            templateName,
            templateLang,
          });

          repos.sendLogs.upsertAttempt({
            draftId: draft.id,
            contactId: contact.id,
            recipientIdentifier: identifier,
            waMessageId: result.messageId,
            status: 'sent',
            attemptedAt: new Date().toISOString(),
          });
          job.sent += 1;
        } catch (err) {
          repos.sendLogs.upsertAttempt({
            draftId: draft.id,
            contactId: contact.id,
            recipientIdentifier: identifier,
            waMessageId: null,
            status: 'failed',
            errorCode: err?.code || 'SEND_ERROR',
            errorMessage: err?.message || 'Unknown send error',
            attemptedAt: new Date().toISOString(),
          });
          job.failed += 1;
        }

        job.processed += 1;

        if (!config.DRY_RUN && i < targets.length - 1 && config.BROADCAST_DELAY_MS > 0) {
          await sleep(config.BROADCAST_DELAY_MS);
        }
      }

      const summary = repos.sendLogs.getSummaryByDraft(draft.id);
      const finalStatus = summary.failed > 0 ? 'partial_failed' : 'sent';
      repos.drafts.updateStatus(draft.id, {
        status: finalStatus,
        sendMode,
        sentAt: new Date().toISOString(),
      });

      job.finalStatus = finalStatus;
    } catch (err) {
      job.error = err?.message || 'Unexpected broadcast failure';
      repos.drafts.updateStatus(draft.id, {
        status: 'partial_failed',
        sendMode,
      });
    } finally {
      job.running = false;
      job.currentRecipient = null;
      job.finishedAt = new Date().toISOString();
    }
  }

  async function startBroadcast({
    draftId,
    sendMode = config.WHATSAPP_SEND_MODE,
    templateName = config.WHATSAPP_TEMPLATE_NAME,
    templateLang = config.WHATSAPP_TEMPLATE_LANG,
    resume = false,
  }) {
    if (activeJob?.running) {
      const err = new Error(`A broadcast is already running for draft #${activeJob.draftId}.`);
      err.statusCode = 409;
      throw err;
    }

    const draft = repos.drafts.getById(draftId);
    if (!draft) {
      const err = new Error(`Draft #${draftId} not found.`);
      err.statusCode = 404;
      throw err;
    }

    const readyContacts = recipientDiff.getReadyContacts();
    const completedIds = repos.sendLogs.getCompletedContactIds(draft.id);
    const targets = readyContacts.filter((contact) => !completedIds.has(Number(contact.id)));

    if (targets.length === 0) {
      return {
        started: false,
        draftId: draft.id,
        alreadyCompleted: completedIds.size,
        remaining: 0,
        message: 'All currently ready contacts have already received this draft.',
      };
    }

    const { mediaId } = await ensureMediaId(draft);
    const now = new Date().toISOString();
    repos.drafts.updateStatus(draft.id, {
      status: 'sending',
      sendMode,
      approvedAt: draft.approved_at || now,
    });

    const job = {
      running: true,
      draftId: draft.id,
      sendMode,
      resume: Boolean(resume),
      dryRun: Boolean(config.DRY_RUN),
      total: targets.length,
      processed: 0,
      sent: 0,
      failed: 0,
      skippedAlreadySent: completedIds.size,
      currentRecipient: null,
      startedAt: now,
      finishedAt: null,
      finalStatus: null,
      error: null,
    };

    activeJob = job;
    activePromise = runBroadcastLoop({
      job,
      draft,
      targets,
      mediaId,
      sendMode,
      templateName,
      templateLang,
    });

    return {
      started: true,
      job: { ...job },
    };
  }

  async function waitForIdle() {
    if (activePromise) {
      await activePromise;
    }
  }

  return {
    startBroadcast,
    ensureMediaId,
    getJobState,
    waitForIdle,
  };
}
