function toPlain(row) {
  return row ? { ...row } : null;
}

function toPlainList(rows) {
  return rows.map((row) => ({ ...row }));
}

const STATUS_RANK = {
  queued: 1,
  sent: 2,
  delivered: 3,
  read: 4,
  failed: 99,
};

export function createRepositories(db) {
  const contacts = {
    listAll() {
      const stmt = db.prepare(`
        SELECT * FROM contacts
        ORDER BY last_seen_at DESC, id DESC
      `);
      return toPlainList(stmt.all());
    },

    getById(id) {
      const stmt = db.prepare('SELECT * FROM contacts WHERE id = ?');
      return toPlain(stmt.get(Number(id)));
    },

    getByPhone(phone) {
      if (!phone) return null;
      const stmt = db.prepare('SELECT * FROM contacts WHERE phone = ?');
      return toPlain(stmt.get(phone));
    },

    getByBsuid(bsuid) {
      if (!bsuid) return null;
      const stmt = db.prepare('SELECT * FROM contacts WHERE bsuid = ?');
      return toPlain(stmt.get(bsuid));
    },

    upsertFromWebhook({ phone = null, bsuid = null, username = null, displayName = null, source = 'webhook', now = new Date().toISOString() }) {
      if (!phone && !bsuid) {
        return null;
      }

      const byPhone = phone ? this.getByPhone(phone) : null;
      const byBsuid = bsuid ? this.getByBsuid(bsuid) : null;

      if (byPhone && byBsuid && byPhone.id !== byBsuid.id) {
        const mergedOptedOut = byPhone.opted_out === 1 || byBsuid.opted_out === 1 ? 1 : 0;
        const mergedOptedOutAt = byPhone.opted_out_at || byBsuid.opted_out_at || null;
        const mergedExcluded = byPhone.manually_excluded === 1 || byBsuid.manually_excluded === 1 ? 1 : 0;
        const mergedFirstSeen = byPhone.first_seen_at <= byBsuid.first_seen_at ? byPhone.first_seen_at : byBsuid.first_seen_at;

        db.prepare('DELETE FROM contacts WHERE id = ?').run(byBsuid.id);
        db.prepare(`
          UPDATE contacts
          SET bsuid = ?,
              username = COALESCE(?, username, ?),
              display_name = COALESCE(?, display_name, ?),
              first_seen_at = ?,
              last_seen_at = ?,
              opted_out = ?,
              opted_out_at = ?,
              manually_excluded = ?
          WHERE id = ?
        `).run(
          bsuid,
          username,
          byBsuid.username,
          displayName,
          byBsuid.display_name,
          mergedFirstSeen,
          now,
          mergedOptedOut,
          mergedOptedOutAt,
          mergedExcluded,
          byPhone.id,
        );
        return this.getById(byPhone.id);
      }

      const existing = byPhone || byBsuid;
      if (existing) {
        db.prepare(`
          UPDATE contacts
          SET phone = COALESCE(?, phone),
              bsuid = COALESCE(?, bsuid),
              username = COALESCE(?, username),
              display_name = COALESCE(?, display_name),
              last_seen_at = ?
          WHERE id = ?
        `).run(phone, bsuid, username, displayName, now, existing.id);
        return this.getById(existing.id);
      }

      const result = db.prepare(`
        INSERT INTO contacts (
          phone, bsuid, username, display_name, source,
          first_seen_at, last_seen_at, opted_out, manually_excluded
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0)
      `).run(phone, bsuid, username, displayName, source, now, now);

      return this.getById(result.lastInsertRowid);
    },

    createManual({ phone, displayName = null, now = new Date().toISOString() }) {
      const existing = this.getByPhone(phone);
      if (existing) {
        db.prepare(`
          UPDATE contacts
          SET display_name = COALESCE(?, display_name),
              last_seen_at = ?
          WHERE id = ?
        `).run(displayName, now, existing.id);
        return { contact: this.getById(existing.id), created: false };
      }

      const result = db.prepare(`
        INSERT INTO contacts (
          phone, display_name, source, first_seen_at, last_seen_at,
          opted_out, manually_excluded
        ) VALUES (?, ?, 'manual_test', ?, ?, 0, 0)
      `).run(phone, displayName, now, now);

      return { contact: this.getById(result.lastInsertRowid), created: true };
    },

    updateFlags(id, { manually_excluded, opted_out }) {
      const existing = this.getById(id);
      if (!existing) return null;

      const nextExcluded =
        manually_excluded === undefined ? existing.manually_excluded : manually_excluded ? 1 : 0;
      const nextOptedOut =
        opted_out === undefined ? existing.opted_out : opted_out ? 1 : 0;

      let nextOptedOutAt = existing.opted_out_at;
      if (opted_out !== undefined) {
        nextOptedOutAt = nextOptedOut === 1 ? (existing.opted_out_at || new Date().toISOString()) : null;
      }

      db.prepare(`
        UPDATE contacts
        SET manually_excluded = ?,
            opted_out = ?,
            opted_out_at = ?
        WHERE id = ?
      `).run(nextExcluded, nextOptedOut, nextOptedOutAt, existing.id);

      return this.getById(existing.id);
    },

    setOptedOutByIdentifier({ phone = null, bsuid = null }, optedOut, now = new Date().toISOString()) {
      const contact = (phone && this.getByPhone(phone)) || (bsuid && this.getByBsuid(bsuid));
      if (!contact) return null;

      const flag = optedOut ? 1 : 0;
      const optedOutAt = optedOut ? now : null;
      db.prepare(`
        UPDATE contacts
        SET opted_out = ?,
            opted_out_at = ?,
            last_seen_at = ?
        WHERE id = ?
      `).run(flag, optedOutAt, now, contact.id);

      return this.getById(contact.id);
    },

    deleteById(id) {
      const result = db.prepare('DELETE FROM contacts WHERE id = ?').run(Number(id));
      return result.changes > 0;
    },
  };

  const drafts = {
    listAll() {
      const stmt = db.prepare('SELECT * FROM drafts ORDER BY id DESC');
      return toPlainList(stmt.all());
    },

    getById(id) {
      const stmt = db.prepare('SELECT * FROM drafts WHERE id = ?');
      return toPlain(stmt.get(Number(id)));
    },

    create({
      mode,
      topic = null,
      language = 'hi',
      theme = 'auto',
      orientation = 'portrait',
      custom_palette = null,
      badge_text,
      title,
      body_text,
      caption,
      company_name,
      company_tagline = '',
      company_contact = '',
      illustration_prompt = null,
      bg_image_path = null,
      bg_opacity = 0.96,
      status = 'pending',
      now = new Date().toISOString(),
    }) {
      const serializedPalette =
        custom_palette && typeof custom_palette === 'object'
          ? JSON.stringify(custom_palette)
          : typeof custom_palette === 'string'
            ? custom_palette
            : null;

      const result = db.prepare(`
        INSERT INTO drafts (
          mode, topic, language, theme, orientation, custom_palette,
          badge_text, title, body_text, caption,
          company_name, company_tagline, company_contact,
          illustration_prompt, bg_image_path, bg_opacity,
          status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        mode,
        topic,
        language,
        theme,
        orientation === 'landscape' ? 'landscape' : 'portrait',
        serializedPalette,
        badge_text,
        title,
        body_text,
        caption,
        company_name,
        company_tagline,
        company_contact,
        illustration_prompt,
        bg_image_path,
        Number(bg_opacity),
        status,
        now,
        now,
      );

      return this.getById(result.lastInsertRowid);
    },

    updateEditable(id, fields, { invalidateMedia = false } = {}) {
      const existing = this.getById(id);
      if (!existing) return null;

      const allowed = [
        'language',
        'theme',
        'orientation',
        'custom_palette',
        'badge_text',
        'title',
        'body_text',
        'caption',
        'company_name',
        'company_tagline',
        'company_contact',
        'topic',
        'illustration_prompt',
        'bg_image_path',
        'bg_opacity',
      ];
      const sets = [];
      const values = [];

      for (const key of allowed) {
        if (fields[key] !== undefined) {
          sets.push(`${key} = ?`);
          if (key === 'custom_palette' && fields[key] && typeof fields[key] === 'object') {
            values.push(JSON.stringify(fields[key]));
          } else {
            values.push(fields[key]);
          }
        }
      }

      if (invalidateMedia) {
        sets.push('media_id = NULL', 'media_uploaded_at = NULL', 'media_hash = NULL');
      }

      sets.push('updated_at = ?');
      values.push(new Date().toISOString());
      values.push(existing.id);

      db.prepare(`UPDATE drafts SET ${sets.join(', ')} WHERE id = ?`).run(...values);
      return this.getById(existing.id);
    },

    updateMediaCache(id, { mediaId, mediaUploadedAt, mediaHash }) {
      db.prepare(`
        UPDATE drafts
        SET media_id = ?,
            media_uploaded_at = ?,
            media_hash = ?,
            updated_at = ?
        WHERE id = ?
      `).run(mediaId, mediaUploadedAt, mediaHash, new Date().toISOString(), Number(id));
      return this.getById(id);
    },

    updateStatus(id, { status, sendMode, approvedAt, sentAt }) {
      const existing = this.getById(id);
      if (!existing) return null;

      const sets = ['status = ?', 'updated_at = ?'];
      const values = [status, new Date().toISOString()];

      if (sendMode !== undefined) {
        sets.push('send_mode = ?');
        values.push(sendMode);
      }
      if (approvedAt !== undefined) {
        sets.push('approved_at = ?');
        values.push(approvedAt);
      }
      if (sentAt !== undefined) {
        sets.push('sent_at = ?');
        values.push(sentAt);
      }

      values.push(existing.id);
      db.prepare(`UPDATE drafts SET ${sets.join(', ')} WHERE id = ?`).run(...values);
      return this.getById(existing.id);
    },
  };

  const sendLogs = {
    upsertAttempt({
      draftId,
      contactId,
      recipientIdentifier,
      waMessageId = null,
      status,
      errorCode = null,
      errorMessage = null,
      attemptedAt = new Date().toISOString(),
    }) {
      db.prepare(`
        INSERT INTO send_logs (
          draft_id, contact_id, recipient_identifier, wa_message_id,
          status, error_code, error_message, attempted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(draft_id, contact_id) DO UPDATE SET
          recipient_identifier = excluded.recipient_identifier,
          wa_message_id = excluded.wa_message_id,
          status = excluded.status,
          error_code = excluded.error_code,
          error_message = excluded.error_message,
          attempted_at = excluded.attempted_at
      `).run(
        Number(draftId),
        Number(contactId),
        recipientIdentifier,
        waMessageId,
        status,
        errorCode ? String(errorCode) : null,
        errorMessage ? String(errorMessage) : null,
        attemptedAt,
      );
    },

    listByDraft(draftId) {
      const stmt = db.prepare(`
        SELECT
          sl.*,
          c.display_name,
          c.phone,
          c.bsuid,
          c.username
        FROM send_logs sl
        LEFT JOIN contacts c ON c.id = sl.contact_id
        WHERE sl.draft_id = ?
        ORDER BY sl.attempted_at DESC, sl.id DESC
      `);
      return toPlainList(stmt.all(Number(draftId)));
    },

    getSummaryByDraft(draftId) {
      const rows = toPlainList(
        db.prepare(`
          SELECT status, COUNT(*) as count
          FROM send_logs
          WHERE draft_id = ?
          GROUP BY status
        `).all(Number(draftId)),
      );

      const summary = {
        total: 0,
        queued: 0,
        sent: 0,
        delivered: 0,
        read: 0,
        failed: 0,
      };

      for (const row of rows) {
        const count = Number(row.count);
        summary.total += count;
        if (row.status in summary) {
          summary[row.status] = count;
        }
      }

      return summary;
    },

    getCompletedContactIds(draftId) {
      const rows = db.prepare(`
        SELECT contact_id
        FROM send_logs
        WHERE draft_id = ?
          AND status IN ('sent', 'delivered', 'read')
      `).all(Number(draftId));

      return new Set(rows.map((r) => Number(r.contact_id)));
    },

    updateStatusByWaMessageId(waMessageId, { status, errorCode = null, errorMessage = null }) {
      if (!waMessageId || !status) return null;

      const existing = toPlain(
        db.prepare('SELECT * FROM send_logs WHERE wa_message_id = ?').get(waMessageId),
      );
      if (!existing) return null;

      const currentRank = STATUS_RANK[existing.status] ?? 0;
      const incomingRank = STATUS_RANK[status] ?? 0;

      // Apply monotonic progression (queued -> sent -> delivered -> read), or any -> failed.
      if (incomingRank < currentRank && status !== 'failed') {
        return existing;
      }

      db.prepare(`
        UPDATE send_logs
        SET status = ?,
            error_code = COALESCE(?, error_code),
            error_message = COALESCE(?, error_message)
        WHERE id = ?
      `).run(
        status,
        errorCode !== null && errorCode !== undefined ? String(errorCode) : null,
        errorMessage !== null && errorMessage !== undefined ? String(errorMessage) : null,
        existing.id,
      );

      return toPlain(db.prepare('SELECT * FROM send_logs WHERE id = ?').get(existing.id));
    },
  };

  const seenEvents = {
    recordIfNew(wamid, eventType = 'message', receivedAt = new Date().toISOString()) {
      if (!wamid) return false;
      const result = db.prepare(`
        INSERT OR IGNORE INTO seen_events (wamid, event_type, received_at)
        VALUES (?, ?, ?)
      `).run(String(wamid), String(eventType), receivedAt);
      return result.changes > 0;
    },
  };

  const syncState = {
    getJson(key, fallback = null) {
      const row = db.prepare('SELECT value FROM sync_state WHERE key = ?').get(key);
      if (!row) return fallback;
      try {
        return JSON.parse(row.value);
      } catch {
        return fallback;
      }
    },

    setJson(key, value, updatedAt = new Date().toISOString()) {
      db.prepare(`
        INSERT INTO sync_state (key, value, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET
          value = excluded.value,
          updated_at = excluded.updated_at
      `).run(key, JSON.stringify(value), updatedAt);
    },

    deleteKey(key) {
      const result = db.prepare('DELETE FROM sync_state WHERE key = ?').run(key);
      return result.changes > 0;
    },
  };

  return {
    contacts,
    drafts,
    sendLogs,
    seenEvents,
    syncState,
  };
}
