'use strict';

const crypto = require('crypto');
const settings = require('../settings');
const { query } = require('./db');

function parseConfiguredKeys() {
    const raw = process.env.API_KEYS_JSON;
    if (!raw) return settings.apikeys || {};

    try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
            return Object.fromEntries(parsed.map(item => [item.key, {
                enabled: item.enabled !== false,
                rateLimit: item.rateLimit || '100/day',
                plan: item.plan || 'legacy',
            }]));
        }
        return parsed;
    } catch (error) {
        console.error(`[Config] Invalid API_KEYS_JSON: ${error.message}`);
        return {};
    }
}

function extractApiKey(req) {
    const authorization = req.get('authorization') || '';
    if (/^bearer\s+/i.test(authorization)) return authorization.replace(/^bearer\s+/i, '').trim();
    return typeof req.query.apikey === 'string' ? req.query.apikey.trim() : '';
}

function hashApiKey(key) {
    return crypto.createHash('sha256').update(key).digest('hex');
}

function findApiKey(key) {
    if (!key) return null;
    const configured = parseConfiguredKeys();
    const entry = configured[key];
    if (!entry || entry.enabled === false) return null;
    return { ...entry, keyId: hashApiKey(key).slice(0, 16) };
}

async function findStoredApiKey(key) {
    if (!key || !process.env.DATABASE_URL) return null;
    const result = await query(`SELECT id, workspace_id, scopes, environment
        FROM api_keys WHERE key_hash = $1 AND status = 'active' AND (expires_at IS NULL OR expires_at > NOW())`, [hashApiKey(key)]);
    const row = result.rows[0];
    if (!row) return null;
    await query('UPDATE api_keys SET last_used_at = NOW() WHERE id = $1', [row.id]);
    return {
        enabled: true,
        plan: row.environment,
        rateLimit: process.env.DEFAULT_DATABASE_KEY_RATE || '1000/day',
        keyId: row.id,
        workspaceId: row.workspace_id,
        scopes: row.scopes,
    };
}

function publicKeyMetadata() {
    return {
        mode: process.env.API_KEYS_JSON ? 'environment' : 'legacy-settings',
        bearerSupported: true,
        queryParameter: 'apikey',
    };
}

module.exports = { extractApiKey, findApiKey, findStoredApiKey, hashApiKey, publicKeyMetadata };
