# JUNEX APIs Platform Setup

Phase two adds the platform foundation for PostgreSQL-backed users, workspaces, plans, sessions, API keys, OAuth, and payment checkout.

## Database

Set `DATABASE_URL` and run:

```bash
npm install
npm run migrate
npm start
```

The migration creates users, OAuth accounts, workspaces, workspace members, plans, subscriptions, API keys, sessions, OAuth states, payments, webhook events, and audit logs. API keys are stored as SHA-256 hashes and are shown in full only once when created.

## OAuth

Create GitHub and Google OAuth applications with these callback URLs:

```text
https://YOUR_DOMAIN/api/platform/auth/github/callback
https://YOUR_DOMAIN/api/platform/auth/google/callback
```

Configure `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_CALLBACK_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_CALLBACK_URL`.

Login routes are:

```text
/api/platform/auth/github
/api/platform/auth/google
```

Sessions use an HTTP-only `junex_session` cookie. Production cookies are marked Secure.

## Email and password

The hosted portal also supports first-party email/password accounts at `/auth.html`.

```text
POST /api/platform/auth/register
POST /api/platform/auth/login
POST /api/platform/auth/logout
```

Registration creates a free workspace and subscription automatically. Passwords are salted and hashed with Node.js `scrypt`; plaintext passwords are never stored. Passwords must be 8–128 characters. The same HTTP-only `junex_session` cookie is used for dashboard, API-key, and checkout access.

## Platform routes

The initial platform API includes:

```text
GET    /api/platform/plans
GET    /api/platform/me
GET    /api/platform/api-keys
POST   /api/platform/api-keys
DELETE /api/platform/api-keys/:id
POST   /api/platform/checkout
POST   /api/platform/webhooks/:provider
```

Use the `workspaceId` body or query field when a user belongs to multiple workspaces.

## Payments

The checkout layer supports ProwlPay's documented payment-link API at `https://api.prowlpay.co.ke/v1/payment-links`. Configure `POWLPAY_API_KEY`, `POWLPAY_PAYMENT_CHANNEL_ID`, and `POWLPAY_WEBHOOK_SECRET`. The payment channel ID is the UUID returned by ProwlPay's **Payment channels** dashboard/API for your Till channel; it is not the Till number itself.

The production environment block is:

```env
PAYMENT_PROVIDER=powlpay
PROWLPAY_BASE_URL=https://api.prowlpay.co.ke
PROWLPAY_API_KEY=pwp_live_...
PROWLPAY_PAYMENT_CHANNEL_ID=channel_uuid
PROWLPAY_WEBHOOK_SECRET=your_webhook_secret
PAYMENT_MOCK=false
NODE_ENV=production
```

Replace the placeholder values with secrets from ProwlPay. Never commit live values.

ProwlPay payment links use M-PESA and KES amounts. Configure paid plans with `currency = KES`; the current database stores plan prices in minor units, so `1900` becomes `KES 19.00` when a link is created. The adapter sends the documented `title`, `amount`, `paymentMethod`, and `paymentChannelId` fields.

Payment webhooks must send an HMAC SHA-256 signature in ProwlPay's `X-ProwlPay-Signature` header. Duplicate provider event IDs are ignored by the database.

Reference: [ProwlPay API documentation](https://docs.prowlpay.co.ke) and [ProwlPay payment platform](https://prowlpay.co.ke).

For local-only development, set `PAYMENT_MOCK=true` while `NODE_ENV` is not `production`. Never enable mock payments in production.

## API key authentication

Database-generated keys support both forms:

```http
Authorization: Bearer jx_live_...
```

or:

```text
?apikey=jx_live_...
```

The complete key is returned only by the successful `POST /api/platform/api-keys` response and is not recoverable later. Existing legacy environment keys remain supported during migration.

## AI endpoints

Phase three adds authenticated AI endpoints under `/ai/`:

```text
POST /ai/chat
POST /ai/summarize
POST /ai/translate
POST /ai/moderate
```

Send the API key in `Authorization: Bearer ...` or the legacy `apikey` query parameter. Use JSON request bodies. For example:

```bash
curl -X POST 'https://YOUR_DOMAIN/ai/summarize' \
  -H 'Authorization: Bearer jx_live_...' \
  -H 'Content-Type: application/json' \
  -d '{"text":"Text to summarize","maxTokens":500}'
```

Configure an OpenAI-compatible provider with `AI_BASE_URL`, `AI_API_KEY`, and `AI_DEFAULT_MODEL`. `AI_PLAN_LIMITS_JSON` can override input and output limits by plan. Set `AI_MOCK=true` only in local development or tests; mock mode is disabled when `NODE_ENV=production`.

## Audio endpoint

The authenticated `GET /media/audio` endpoint resolves YouTube audio through the existing media scraper and accepts an MP3Cow URL when the caller supplies the CAPTCHA value they solved on the current MP3Cow challenge:

```text
GET /media/audio?url=https://www.youtube.com/watch?v=...&bitrate=128
GET /media/audio?url=https://mp3cow.com/?v=...&captcha=2357
```

JUNEX does not bypass or solve MP3Cow CAPTCHAs. A fresh user-supplied CAPTCHA value is required for MP3Cow requests.
