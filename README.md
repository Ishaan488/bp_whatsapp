# WhatsApp AI Poster Broadcast & Unsaved-Contacts Approval Dashboard

A \$0-to-test-locally Node.js web app using the **official WhatsApp Cloud API (`v27.0`)**, built-in **`node:sqlite`** (WAL mode), **Gemini (`@google/genai`)**, and native **`satori` + `@resvg/resvg-js`** PNG rendering.

- Auto-captures incoming WhatsApp webhook senders into SQLite (`./data/app.db`).
- Syncs saved numbers from **Google Contacts (People API v1)** and diffs them to isolate **unsaved contacts**, honoring `STOP` opt-outs and manual exclusions.
- Generates **On This Day in History** notes or **custom short articles** using `gemini-3.8-flash` (fallback: `gemini-3.5-flash-lite`) or local sample mode when no key is set.
- Renders crisp 1080×1080 editorial PNG posters natively with local static `.ttf` fonts (no headless Chrome, no Cloudinary/S3).
- Holds every generated draft as `pending` in a 1-page admin dashboard — **never auto-sends to clients**.

---

## Quickstart (Local `DRY_RUN=true` Mode)

Requires Node.js **22.13+** (tested on v22.21.1).

```bash
npm install
npm run fetch-fonts
npm start
```

Open **http://localhost:3000** in your browser.

> Optional: copy `.env.example` to `.env` if you want to customize branding, port, or connect live APIs. Without a `.env`, the app safely defaults to `DRY_RUN=true`, SQLite `./data/app.db`, and local sample AI drafts.

Useful scripts:
- `npm start` — Start server on `PORT` (default `3000`).
- `npm run dev` — Restart automatically on file changes (`node --watch`).
- `npm run fetch-fonts` — Download static TTF fonts into `assets/fonts/` (skip if valid; pass `-- --force` to re-download).
- `npm test` — Run built-in `node:test` unit & webhook integration tests.

---

## Connecting Live Sandbox Services (\$0 Tier)

### 1. Meta WhatsApp Cloud API (`+1 555` Test Number)
1. Create a Meta Developer app at [developers.facebook.com](https://developers.facebook.com) and add the **WhatsApp** product.
2. In **WhatsApp → API Setup**, copy:
   - `WHATSAPP_PHONE_NUMBER_ID`
   - `WHATSAPP_ACCESS_TOKEN` (temporary 24h token for testing, or a permanent System User token later)
3. Add up to **5 recipient phone numbers** to Meta's allowed test list (sends outside this list fail with error `131030`).
4. In **App Settings → Basic**, copy `App Secret` into `WHATSAPP_APP_SECRET` (enables HMAC `X-Hub-Signature-256` webhook verification).

### 2. Expose Local Webhook via `ngrok` (Free Static Domain)
1. Start the app locally (`npm start`).
2. Start `ngrok http --domain=<your-static-domain>.ngrok-free.app 3000`.
3. In **WhatsApp → Configuration → Webhook**:
   - Callback URL: `https://<your-static-domain>.ngrok-free.app/webhook`
   - Verify token: exact match to `WHATSAPP_VERIFY_TOKEN` in `.env`
4. Subscribe to the **`messages`** webhook field.
5. Set `APP_BASE_URL` to your `ngrok` URL if sending dashboard links to `ADMIN_PHONE_NUMBER`, and set `ADMIN_PASSWORD` before exposing publicly.

### 3. Google AI Studio (Free Tier Gemini Key)
1. Generate an API key at [aistudio.google.com](https://aistudio.google.com).
2. Add `GEMINI_API_KEY=...` to `.env`.
3. Defaults use `gemini-3.8-flash` (`thinking_level: 'low'`, `max_output_tokens: 1024`) with automatic retry on `429`/`503` to `gemini-3.5-flash-lite`.

### 4. Google Contacts OAuth2 (People API v1)
1. In Google Cloud Console, enable the **Google People API**.
2. Configure an **OAuth consent screen** (External, add your Google account as a Test User) and request scope:
   `https://www.googleapis.com/auth/contacts.readonly`
3. Create an **OAuth 2.0 Client ID** (Web application) with redirect URI:
   `http://localhost:3000/auth/google/callback` (match `GOOGLE_REDIRECT_URI`).
4. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env`, restart, and click **Connect Google** in the dashboard header.

> **7-Day Refresh Token Caveat:** While your Google OAuth app is in **Testing** mode, refresh tokens expire after **7 days** (`invalid_grant`). When that happens, the dashboard shows a non-fatal **Reconnect Google** banner without crashing or losing captured contacts. Use the **Mock Saved List** drawer in the UI whenever you want to test diffing offline.

### 5. Switching from `image` (24h Window) to `template` (Production)
- **Sandbox testing (`WHATSAPP_SEND_MODE=image`):** Works immediately when the recipient has messaged your test number within the last 24 hours. Outside 24h, Meta returns error `131047`.
- **Production cold-send (`WHATSAPP_SEND_MODE=template`):**
  1. In Meta Business Manager, create and get approval for a template (e.g., `weekly_poster_note`, language `en_US`) with:
     - **Header:** Image
     - **Body:** `{{1}}` (caption text)
  2. Switch the toggle in the dashboard Broadcast Control panel (or set `WHATSAPP_SEND_MODE=template` in `.env`).
  3. Set `DRY_RUN=false` only after confirming your preview, recipients, and template name.

---

## Project Layout

```text
├── assets/fonts/            # Static TTF fonts loaded by Satori
├── data/                    # Gitignored SQLite database (app.db + WAL files)
├── public/                  # Zero-build vanilla HTML/CSS/ESM admin dashboard
├── scripts/fetch-fonts.js   # One-time Google Fonts static TTF downloader
├── src/
│   ├── config.js            # Zod-validated env loader (safe DRY_RUN default)
│   ├── server.js            # Express 5 bootstrap, graceful shutdown, SPA serving
│   ├── db/                  # node:sqlite connection + repository layer
│   ├── utils/               # Phone normalization & optional ADMIN_PASSWORD auth
│   ├── services/            # AI, Satori poster, Google, WhatsApp, diff, broadcast, cron
│   └── routes/              # /webhook, /auth/google, /api/*
└── tests/                   # node:test suites (phone, recipientDiff, webhook)
```

---

## Deployment Note (SQLite vs. PostgreSQL)

Local SQLite (`./data/app.db` in WAL mode) requires a **persistent disk** — do not run it on ephemeral filesystems that reset on redeploy (like free serverless containers). All SQL access is isolated inside `src/db/repositories.js`, so if you later deploy to an ephemeral free host, swap only `src/db/` to PostgreSQL (e.g., Neon) without changing services or routes.
