# JUNEX APIs

Production-ready media and developer APIs built with Node.js and Express.

## Quick start

```bash
npm install
cp .env.example .env
npm test
npm start
```

The public API documentation is available at `/`. Runtime metadata is available at `/endpoints`, the OpenAPI document at `/openapi.json`, and service checks at `/health` and `/ready`.

## Endpoint groups

- `api/media/` — Facebook, TikTok, YouTube, Spotify, search, metadata, and media utilities.
- `api/ai/` — authenticated chat, summarization, translation, and moderation endpoints.
- `routes/` — platform routes for OAuth, workspaces, API keys, plans, checkout, and webhooks.

## Project layout

```text
api/          Public API endpoint modules
docs/         Static documentation site
lib/          Shared security, database, billing, session, and AI services
migrations/   PostgreSQL migrations
routes/       Authenticated platform routes
scripts/      Operational commands such as database migration
test/         Node.js regression tests
```

## Configuration

Copy `.env.example` and configure only the services you use. AI endpoints support OpenAI-compatible providers through `AI_BASE_URL`, `AI_API_KEY`, and `AI_DEFAULT_MODEL`. Set `AI_MOCK=true` only for local development and tests.

Database-backed platform features require `DATABASE_URL` and the migration command:

```bash
npm run migrate
```

Never commit `.env`, provider credentials, payment secrets, or API keys.

## Deploy on Render

The repository includes `render.yaml` for Render Blueprint deployment. In Render, choose **New → Blueprint**, connect this repository, select the `main` branch, and apply the Blueprint. It provisions a Node web service named `junex-apis` and a PostgreSQL database named `junex-apis-db`.

The web service runs `npm ci --omit=dev`, applies safe database migrations with `npm run migrate`, and starts with `npm start`. Render checks `/health` before marking the service ready.

After the first deploy, open the web service environment settings and provide the values marked `sync: false` in `render.yaml`. At minimum, set `API_KEYS_JSON`, `CORS_ORIGINS` to your frontend origin, and `OPENAI_API_KEY` or another compatible `AI_API_KEY` if AI endpoints are required. Do not enable `AI_MOCK` in production.

For OAuth, replace the callback placeholders with your Render URL:

```text
https://YOUR-SERVICE.onrender.com/api/platform/auth/github/callback
https://YOUR-SERVICE.onrender.com/api/platform/auth/google/callback
```

After deployment, verify `/health`, `/ready`, `/endpoints`, and `/openapi.json`. The free Render web service may sleep when idle; use a paid plan when you need continuous low-latency availability or production workloads.

For ProwlPay, set `POWLPAY_API_KEY`, `POWLPAY_PAYMENT_CHANNEL_ID`, and `POWLPAY_WEBHOOK_SECRET` in Render. `POWLPAY_PAYMENT_CHANNEL_ID` must be the channel UUID for your saved Till channel from the ProwlPay dashboard, not the Till number. Use KES pricing for plans processed through ProwlPay.

### Optional self-ping

The Render Blueprint enables an in-process health self-ping every five minutes. It uses `SELF_PING_URL` when provided, or Render's `RENDER_EXTERNAL_URL` automatically, and requests `SELF_PING_PATH` (default `/health`). The scheduler has a timeout, prevents overlapping requests, and stops cleanly on shutdown.

This is only a best-effort keep-alive while the process is running. A sleeping Render Free instance cannot execute its own timer, so self-ping cannot guarantee that a free service stays awake. For reliable always-on availability, use an external uptime monitor or an always-on Render plan, subject to Render's current policies.
