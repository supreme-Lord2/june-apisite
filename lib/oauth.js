'use strict';

const crypto = require('crypto');
const axios = require('axios');
const { query } = require('./db');

const providers = {
    github: {
        authorize: 'https://github.com/login/oauth/authorize',
        token: 'https://github.com/login/oauth/access_token',
        scope: 'read:user user:email',
        clientId: () => process.env.GITHUB_CLIENT_ID,
        clientSecret: () => process.env.GITHUB_CLIENT_SECRET,
        callback: () => process.env.GITHUB_CALLBACK_URL,
    },
    google: {
        authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
        token: 'https://oauth2.googleapis.com/token',
        scope: 'openid email profile',
        clientId: () => process.env.GOOGLE_CLIENT_ID,
        clientSecret: () => process.env.GOOGLE_CLIENT_SECRET,
        callback: () => process.env.GOOGLE_CALLBACK_URL,
    },
};

function providerConfig(provider) {
    const config = providers[provider];
    if (!config || !config.clientId() || !config.clientSecret() || !config.callback()) throw Object.assign(new Error(`OAuth provider ${provider} is not configured`), { statusCode: 503, code: 'OAUTH_NOT_CONFIGURED' });
    return config;
}

function hash(value) {
    return crypto.createHash('sha256').update(value).digest('hex');
}

async function createState(provider, redirectTo = '/') {
    providerConfig(provider);
    const state = crypto.randomBytes(32).toString('base64url');
    await query('INSERT INTO oauth_states (state_hash, provider, redirect_to, expires_at) VALUES ($1, $2, $3, NOW() + INTERVAL \'10 minutes\')', [hash(state), provider, redirectTo]);
    return state;
}

async function consumeState(provider, state) {
    if (!state) return null;
    const result = await query('DELETE FROM oauth_states WHERE state_hash = $1 AND provider = $2 AND expires_at > NOW() RETURNING redirect_to', [hash(state), provider]);
    return result.rows[0] || null;
}

function authorizationUrl(provider, state) {
    const config = providerConfig(provider);
    const params = new URLSearchParams({ client_id: config.clientId(), redirect_uri: config.callback(), response_type: 'code', scope: config.scope, state });
    if (provider === 'google') params.set('access_type', 'offline');
    return `${config.authorize}?${params}`;
}

async function exchangeCode(provider, code) {
    const config = providerConfig(provider);
    const response = await axios.post(config.token, new URLSearchParams({ client_id: config.clientId(), client_secret: config.clientSecret(), code, redirect_uri: config.callback(), grant_type: 'authorization_code' }).toString(), { headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 15000 });
    if (!response.data.access_token) throw Object.assign(new Error('OAuth token exchange failed'), { code: 'OAUTH_TOKEN_EXCHANGE_FAILED', statusCode: 502 });
    return response.data.access_token;
}

async function profile(provider, token) {
    if (provider === 'github') {
        const [user, emails] = await Promise.all([
            axios.get('https://api.github.com/user', { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' }, timeout: 15000 }),
            axios.get('https://api.github.com/user/emails', { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' }, timeout: 15000 }),
        ]);
        const email = emails.data.find(item => item.primary && item.verified)?.email || emails.data.find(item => item.verified)?.email || user.data.email;
        return { id: String(user.data.id), email, displayName: user.data.name || user.data.login, avatarUrl: user.data.avatar_url };
    }
    const response = await axios.get('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${token}` }, timeout: 15000 });
    return { id: String(response.data.sub), email: response.data.email, displayName: response.data.name, avatarUrl: response.data.picture };
}

module.exports = { providers, createState, consumeState, authorizationUrl, exchangeCode, profile };
