'use strict';

const express = require('express');
const router = express.Router();
const { query } = require('../lib/db');
const { createState, consumeState, authorizationUrl, exchangeCode, profile } = require('../lib/oauth');
const { createSession, getUserFromRequest, setSessionCookie } = require('../lib/session');
const { createApiKey, listApiKeys, revokeApiKey } = require('../lib/apiKeyService');
const { createCheckout, providerName, verifyWebhook } = require('../lib/payments');
const { hashPassword, verifyPassword, validatePassword, normalizeEmail } = require('../lib/password');

function unavailable(res) {
    return res.status(503).json({ status: false, code: 'PLATFORM_NOT_CONFIGURED', error: 'The platform database is not configured yet.' });
}

function safeRedirect(value) {
    return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') ? value : '/dashboard.html';
}

function requireDatabase(req, res, next) {
    if (!process.env.DATABASE_URL) return unavailable(res);
    next();
}

function validateEmail(email) {
    const normalized = normalizeEmail(email);
    if (!normalized || normalized.length > 254 || !/^\S+@\S+\.\S+$/.test(normalized)) {
        const error = new Error('Enter a valid email address.');
        error.statusCode = 400;
        error.code = 'INVALID_EMAIL';
        throw error;
    }
    return normalized;
}

async function currentUser(req, res, next) {
    try {
        req.user = await getUserFromRequest(req);
        if (!req.user) return res.status(401).json({ status: false, code: 'AUTHENTICATION_REQUIRED', error: 'Sign in to use this resource.' });
        if (req.user.status !== 'active') return res.status(403).json({ status: false, code: 'ACCOUNT_NOT_ACTIVE', error: 'This account is not active.' });
        next();
    } catch (error) { next(error); }
}

async function startUserSession(res, userId) {
    const session = await createSession(userId);
    setSessionCookie(res, session);
}

router.post('/auth/register', requireDatabase, async (req, res, next) => {
    try {
        const email = validateEmail(req.body && req.body.email);
        validatePassword(req.body && req.body.password);
        const displayName = typeof req.body.displayName === 'string' && req.body.displayName.trim()
            ? req.body.displayName.trim().slice(0, 100)
            : email.split('@')[0];
        const existing = await query('SELECT id FROM users WHERE email = $1 LIMIT 1', [email]);
        if (existing.rows[0]) return res.status(409).json({ status: false, code: 'EMAIL_ALREADY_REGISTERED', error: 'An account already exists for this email. Sign in instead.' });
        const created = await query(`INSERT INTO users (email, password_hash, display_name) VALUES ($1, $2, $3) RETURNING id, email, display_name, avatar_url, status`, [email, hashPassword(req.body.password), displayName]);
        const user = created.rows[0];
        const workspace = await query(`INSERT INTO workspaces (name, slug, owner_id) VALUES ($1, $2, $3) RETURNING id`, [`${displayName}'s Workspace`, `${user.id}-workspace`, user.id]);
        await query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'owner')`, [workspace.rows[0].id, user.id]);
        const freePlan = await query(`SELECT id FROM plans WHERE slug = 'free' LIMIT 1`);
        if (freePlan.rows[0]) await query(`INSERT INTO subscriptions (workspace_id, plan_id, status) VALUES ($1, $2, 'active')`, [workspace.rows[0].id, freePlan.rows[0].id]);
        await startUserSession(res, user.id);
        return res.status(201).json({ status: true, user, redirect: '/dashboard.html' });
    } catch (error) { next(error); }
});

router.post('/auth/login', requireDatabase, async (req, res, next) => {
    try {
        const email = validateEmail(req.body && req.body.email);
        validatePassword(req.body && req.body.password);
        const result = await query('SELECT id, email, display_name, avatar_url, status, password_hash FROM users WHERE email = $1 LIMIT 1', [email]);
        const user = result.rows[0];
        if (!user || !verifyPassword(req.body.password, user.password_hash)) return res.status(401).json({ status: false, code: 'INVALID_CREDENTIALS', error: 'Email or password is incorrect.' });
        if (user.status !== 'active') return res.status(403).json({ status: false, code: 'ACCOUNT_NOT_ACTIVE', error: 'This account is not active.' });
        delete user.password_hash;
        await startUserSession(res, user.id);
        return res.json({ status: true, user, redirect: '/dashboard.html' });
    } catch (error) { next(error); }
});

router.post('/auth/logout', async (req, res, next) => {
    try {
        res.clearCookie('junex_session', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' });
        return res.json({ status: true });
    } catch (error) { next(error); }
});

router.get('/auth/:provider', requireDatabase, async (req, res, next) => {
    try {
        const provider = req.params.provider;
        const state = await createState(provider, safeRedirect(req.query.redirect));
        res.redirect(authorizationUrl(provider, state));
    } catch (error) { next(error); }
});

router.get('/auth/:provider/callback', requireDatabase, async (req, res, next) => {
    try {
        const provider = req.params.provider;
        const state = await consumeState(provider, req.query.state);
        if (!state || !req.query.code) return res.status(400).json({ status: false, code: 'INVALID_OAUTH_STATE', error: 'The OAuth login state is invalid or expired.' });
        const token = await exchangeCode(provider, req.query.code);
        const identity = await profile(provider, token);
        if (!identity.email) return res.status(400).json({ status: false, code: 'EMAIL_REQUIRED', error: 'The provider did not return a verified email address.' });

        const userResult = await query(`INSERT INTO users (email, display_name, avatar_url)
            VALUES ($1, $2, $3)
            ON CONFLICT (email) DO UPDATE SET display_name = COALESCE(EXCLUDED.display_name, users.display_name), avatar_url = COALESCE(EXCLUDED.avatar_url, users.avatar_url), updated_at = NOW()
            RETURNING id, email, display_name, avatar_url, status`, [identity.email.toLowerCase(), identity.displayName, identity.avatarUrl]);
        const user = userResult.rows[0];
        await query(`INSERT INTO oauth_accounts (user_id, provider, provider_account_id, provider_email)
            VALUES ($1, $2, $3, $4) ON CONFLICT (provider, provider_account_id) DO UPDATE SET provider_email = EXCLUDED.provider_email`, [user.id, provider, identity.id, identity.email]);
        const workspaceResult = await query(`INSERT INTO workspaces (name, slug, owner_id)
            VALUES ($1, $2, $3) ON CONFLICT (slug) DO UPDATE SET updated_at = NOW() RETURNING id`, [`${user.display_name || 'My'} Workspace`, `${user.id}-workspace`, user.id]);
        const workspaceId = workspaceResult.rows[0].id;
        await query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'owner') ON CONFLICT DO NOTHING`, [workspaceId, user.id]);
        const freePlan = await query(`SELECT id FROM plans WHERE slug = 'free' LIMIT 1`);
        if (freePlan.rows[0]) await query(`INSERT INTO subscriptions (workspace_id, plan_id, status) VALUES ($1, $2, 'active') ON CONFLICT DO NOTHING`, [workspaceId, freePlan.rows[0].id]);
        const session = await createSession(user.id);
        setSessionCookie(res, session);
        res.redirect(safeRedirect(state.redirect_to));
    } catch (error) { next(error); }
});

router.get('/me', requireDatabase, currentUser, async (req, res) => {
    const workspace = await query(`SELECT w.id, w.name, w.slug, wm.role, p.slug AS plan, p.name AS plan_name
        FROM workspace_members wm JOIN workspaces w ON w.id = wm.workspace_id
        LEFT JOIN subscriptions s ON s.workspace_id = w.id AND s.status IN ('active', 'trialing')
        LEFT JOIN plans p ON p.id = s.plan_id WHERE wm.user_id = $1 ORDER BY w.created_at LIMIT 1`, [req.user.id]);
    res.json({ status: true, user: req.user, workspace: workspace.rows[0] || null });
});

router.get('/plans', async (req, res, next) => {
    if (!process.env.DATABASE_URL) return unavailable(res);
    try {
        const plans = await query(`SELECT slug, name, description, price_cents, currency, request_limit, rate_limit, max_api_keys, ai_token_limit FROM plans WHERE active = TRUE ORDER BY price_cents`);
        res.json({ status: true, plans: plans.rows });
    } catch (error) { next(error); }
});

async function userWorkspace(userId, workspaceId) {
    const result = await query(`SELECT wm.workspace_id, wm.role FROM workspace_members wm WHERE wm.user_id = $1 AND ($2::uuid IS NULL OR wm.workspace_id = $2) ORDER BY wm.created_at LIMIT 1`, [userId, workspaceId || null]);
    return result.rows[0] || null;
}

router.get('/api-keys', requireDatabase, currentUser, async (req, res, next) => {
    try {
        const workspace = await userWorkspace(req.user.id, req.query.workspaceId);
        if (!workspace) return res.status(403).json({ status: false, code: 'WORKSPACE_ACCESS_DENIED', error: 'You do not have access to this workspace.' });
        res.json({ status: true, apiKeys: await listApiKeys(workspace.workspace_id) });
    } catch (error) { next(error); }
});

router.post('/api-keys', requireDatabase, currentUser, async (req, res, next) => {
    try {
        const workspace = await userWorkspace(req.user.id, req.body.workspaceId);
        if (!workspace || !['owner', 'admin', 'developer'].includes(workspace.role)) return res.status(403).json({ status: false, code: 'WORKSPACE_ACCESS_DENIED', error: 'You cannot create keys in this workspace.' });
        const key = await createApiKey({ workspaceId: workspace.workspace_id, userId: req.user.id, name: req.body.name, environment: req.body.environment, scopes: req.body.scopes });
        res.status(201).json({ status: true, warning: 'Copy this secret now. It will not be shown again.', apiKey: key });
    } catch (error) { next(error); }
});

router.delete('/api-keys/:id', requireDatabase, currentUser, async (req, res, next) => {
    try {
        const workspace = await userWorkspace(req.user.id, req.query.workspaceId);
        if (!workspace || !['owner', 'admin', 'developer'].includes(workspace.role)) return res.status(403).json({ status: false, code: 'WORKSPACE_ACCESS_DENIED', error: 'You cannot revoke keys in this workspace.' });
        const revoked = await revokeApiKey({ workspaceId: workspace.workspace_id, keyId: req.params.id });
        if (!revoked) return res.status(404).json({ status: false, code: 'API_KEY_NOT_FOUND', error: 'API key not found.' });
        res.json({ status: true, apiKey: revoked });
    } catch (error) { next(error); }
});

router.post('/checkout', requireDatabase, currentUser, async (req, res, next) => {
    try {
        const workspace = await userWorkspace(req.user.id, req.body.workspaceId);
        if (!workspace) return res.status(403).json({ status: false, code: 'WORKSPACE_ACCESS_DENIED', error: 'You do not have access to this workspace.' });
        const plan = await query(`SELECT id, slug, price_cents, currency FROM plans WHERE slug = $1 AND active = TRUE`, [req.body.planSlug]);
        if (!plan.rows[0]) return res.status(400).json({ status: false, code: 'PLAN_NOT_FOUND', error: 'The selected plan is not available.' });
        const selected = plan.rows[0];
        const payment = await query(`INSERT INTO payments (workspace_id, plan_id, provider, amount_cents, currency, metadata) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`, [workspace.workspace_id, selected.id, providerName(), selected.price_cents, selected.currency, JSON.stringify({ plan: selected.slug })]);
        const checkout = await createCheckout({ paymentId: payment.rows[0].id, amountCents: selected.price_cents, currency: selected.currency, planSlug: selected.slug, workspaceId: workspace.workspace_id, successUrl: req.body.successUrl || `${req.protocol}://${req.get('host')}/dashboard.html?payment=success`, cancelUrl: req.body.cancelUrl || `${req.protocol}://${req.get('host')}/dashboard.html?payment=canceled` });
        await query(`UPDATE payments SET provider_payment_id = $1, metadata = metadata || $2::jsonb, updated_at = NOW() WHERE id = $3`, [checkout.providerPaymentId || null, JSON.stringify({ checkoutUrl: checkout.checkoutUrl || null, paymentChannelId: checkout.channelId || null }), payment.rows[0].id]);
        res.status(201).json({ status: true, checkout });
    } catch (error) { next(error); }
});

router.post('/webhooks/:provider', async (req, res, next) => {
    try {
        if (!['powlpay', 'card'].includes(req.params.provider)) return res.status(404).json({ status: false, code: 'PAYMENT_PROVIDER_NOT_FOUND', error: 'Unsupported payment provider.' });
        const raw = req.rawBody || JSON.stringify(req.body || {});
        if (!verifyWebhook(req.params.provider, raw, req.get('x-prowlpay-signature') || req.get('x-webhook-signature') || req.get('stripe-signature'))) return res.status(401).json({ status: false, code: 'INVALID_WEBHOOK_SIGNATURE', error: 'Webhook signature verification failed.' });
        const event = req.body || {};
        const eventId = event.id || event.event_id || req.get('x-event-id');
        if (!eventId) return res.status(400).json({ status: false, code: 'WEBHOOK_EVENT_ID_REQUIRED', error: 'Webhook event ID is required.' });
        const inserted = await query(`INSERT INTO webhook_events (provider, provider_event_id, event_type, payload) VALUES ($1, $2, $3, $4) ON CONFLICT (provider, provider_event_id) DO NOTHING RETURNING id`, [req.params.provider, eventId, event.type || event.event_type || null, event]);
        if (!inserted.rows.length) return res.json({ status: true, duplicate: true });
        res.status(202).json({ status: true, accepted: true, eventId });
    } catch (error) { next(error); }
});

module.exports = router;
