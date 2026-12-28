import express from 'express';

export function createAuthRouter({ googleContacts, adminAuth }) {
  const router = express.Router();

  router.get('/google', (req, res) => {
    try {
      const authUrl = googleContacts.getAuthUrl();
      return res.redirect(authUrl);
    } catch (err) {
      return res.redirect(`/?google=error&message=${encodeURIComponent(err.message)}`);
    }
  });

  router.get('/google/callback', async (req, res) => {
    const { code, state, error } = req.query;
    if (error) {
      return res.redirect(`/?google=error&message=${encodeURIComponent(String(error))}`);
    }

    try {
      await googleContacts.handleCallback(String(code || ''), String(state || ''));
      const syncResult = await googleContacts.syncContacts();
      if (!syncResult.ok) {
        return res.redirect(`/?google=warning&message=${encodeURIComponent(syncResult.error || 'Connected, but initial sync failed.')}`);
      }
      return res.redirect(`/?google=connected&count=${encodeURIComponent(String(syncResult.uniquePhones))}`);
    } catch (err) {
      return res.redirect(`/?google=error&message=${encodeURIComponent(err.message)}`);
    }
  });

  router.post('/google/disconnect', adminAuth, (req, res) => {
    googleContacts.disconnect();
    return res.json({ ok: true, status: googleContacts.getStatus() });
  });

  return router;
}
