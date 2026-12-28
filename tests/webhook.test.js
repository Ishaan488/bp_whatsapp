import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createApp } from '../src/server.js';
import { loadConfig } from '../src/config.js';

function startTestServer(extraEnv = {}) {
  const config = loadConfig({
    PORT: '0',
    DRY_RUN: 'true',
    DB_PATH: ':memory:',
    WHATSAPP_VERIFY_TOKEN: 'test-verify-secret',
    WHATSAPP_APP_SECRET: extraEnv.WHATSAPP_APP_SECRET ?? '',
    CRON_ENABLED: 'false',
    BROADCAST_DELAY_MS: '0',
    ...extraEnv,
  });

  const ctx = createApp({ config });
  return new Promise((resolve) => {
    const server = ctx.app.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        ctx,
        close: () =>
          new Promise((done) => {
            server.close(() => {
              ctx.close();
              done();
            });
          }),
      });
    });
  });
}

function buildMessageWebhook({ wamid, from, fromUserId, name, username, text }) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'WABA_1',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              contacts: [
                {
                  wa_id: from || undefined,
                  user_id: fromUserId || undefined,
                  profile: {
                    name: name || 'Test Sender',
                    ...(username ? { username } : {}),
                  },
                },
              ],
              messages: [
                {
                  id: wamid,
                  ...(from ? { from } : {}),
                  ...(fromUserId ? { from_user_id: fromUserId } : {}),
                  type: 'text',
                  text: { body: text },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

test('GET /webhook verifies valid token and rejects invalid token', async () => {
  const srv = await startTestServer();
  try {
    const okRes = await fetch(
      `${srv.baseUrl}/webhook?hub.mode=subscribe&hub.verify_token=test-verify-secret&hub.challenge=hello-123`,
    );
    assert.equal(okRes.status, 200);
    assert.equal(await okRes.text(), 'hello-123');

    const badRes = await fetch(
      `${srv.baseUrl}/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=hello-123`,
    );
    assert.equal(badRes.status, 403);
  } finally {
    await srv.close();
  }
});

test('POST /webhook deduplicates wamid, captures contact, and honors STOP/START', async () => {
  const srv = await startTestServer();
  try {
    const msg1 = buildMessageWebhook({
      wamid: 'wamid.TEST_1',
      from: '919876543210',
      name: 'Riya',
      text: 'Hi there!',
    });

    const r1 = await fetch(`${srv.baseUrl}/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(msg1),
    });
    assert.equal(r1.status, 200);
    const body1 = await r1.json();
    assert.equal(body1.messagesProcessed, 1);
    assert.equal(body1.duplicatesSkipped, 0);

    // Replay same wamid -> ignored
    const rDup = await fetch(`${srv.baseUrl}/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(msg1),
    });
    assert.equal(rDup.status, 200);
    const bodyDup = await rDup.json();
    assert.equal(bodyDup.messagesProcessed, 0);
    assert.equal(bodyDup.duplicatesSkipped, 1);

    // STOP opts out permanently
    const stopMsg = buildMessageWebhook({
      wamid: 'wamid.TEST_STOP',
      from: '919876543210',
      name: 'Riya',
      text: '  stop  ',
    });
    const rStop = await fetch(`${srv.baseUrl}/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(stopMsg),
    });
    assert.equal(rStop.status, 200);
    assert.equal((await rStop.json()).optOuts, 1);

    const contactAfterStop = srv.ctx.repos.contacts.getByPhone('919876543210');
    assert.equal(contactAfterStop.opted_out, 1);
    assert.ok(contactAfterStop.opted_out_at);

    // START opts back in
    const startMsg = buildMessageWebhook({
      wamid: 'wamid.TEST_START',
      from: '919876543210',
      name: 'Riya',
      text: 'START',
    });
    const rStart = await fetch(`${srv.baseUrl}/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(startMsg),
    });
    assert.equal(rStart.status, 200);
    assert.equal(srv.ctx.repos.contacts.getByPhone('919876543210').opted_out, 0);
  } finally {
    await srv.close();
  }
});

test('POST /webhook enforces HMAC signature when WHATSAPP_APP_SECRET is set and updates status logs', async () => {
  const secret = 'super-app-secret';
  const srv = await startTestServer({ WHATSAPP_APP_SECRET: secret });
  try {
    // Seed draft, contact, and send_log
    const contact = srv.ctx.repos.contacts.upsertFromWebhook({
      phone: '919876501111',
      displayName: 'Aman',
    });
    const draft = srv.ctx.repos.drafts.create({
      mode: 'history',
      badge_text: 'ON THIS DAY',
      title: 'Test Draft',
      body_text: 'Line 1\nLine 2\nLine 3\nLine 4',
      caption: 'Caption',
      company_name: 'Acme',
    });
    srv.ctx.repos.sendLogs.upsertAttempt({
      draftId: draft.id,
      contactId: contact.id,
      recipientIdentifier: '919876501111',
      waMessageId: 'wamid.OUT_1',
      status: 'sent',
    });

    const statusPayload = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'WABA_1',
          changes: [
            {
              field: 'messages',
              value: {
                statuses: [
                  {
                    id: 'wamid.OUT_1',
                    status: 'failed',
                    errors: [{ code: 131049, title: 'Frequency cap reached' }],
                  },
                ],
              },
            },
          ],
        },
      ],
    });

    // Unsigned request rejected
    const badRes = await fetch(`${srv.baseUrl}/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: statusPayload,
    });
    assert.equal(badRes.status, 401);

    // Signed request accepted and updates send_logs
    const sig = 'sha256=' + crypto.createHmac('sha256', secret).update(statusPayload).digest('hex');
    const okRes = await fetch(`${srv.baseUrl}/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Hub-Signature-256': sig,
      },
      body: statusPayload,
    });
    assert.equal(okRes.status, 200);
    assert.equal((await okRes.json()).statusesUpdated, 1);

    const logs = srv.ctx.repos.sendLogs.listByDraft(draft.id);
    assert.equal(logs[0].status, 'failed');
    assert.equal(logs[0].error_code, '131049');
  } finally {
    await srv.close();
  }
});
