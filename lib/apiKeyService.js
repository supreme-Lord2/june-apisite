'use strict';

const crypto = require('crypto');
const { query } = require('./db');

function generateSecret(environment = 'live') {
    const prefix = environment === 'test' ? 'jx_test_' : 'jx_live_';
    const secret = `${prefix}${crypto.randomBytes(32).toString('base64url')}`;
    return { secret, prefix: secret.slice(0, 14), hash: crypto.createHash('sha256').update(secret).digest('hex') };
}

async function createApiKey({ workspaceId, userId, name, environment = 'live', scopes = ['api:read'], expiresAt }) {
    if (!workspaceId || !userId || !name) throw Object.assign(new Error('workspaceId, userId, and name are required'), { statusCode: 400, code: 'INVALID_API_KEY_REQUEST' });
    const generated = generateSecret(environment);
    const result = await query(
        `INSERT INTO api_keys (workspace_id, created_by, name, key_prefix, key_hash, environment, scopes, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, name, key_prefix, environment, scopes, expires_at, created_at`,
        [workspaceId, userId, name.trim().slice(0, 100), generated.prefix, generated.hash, environment, scopes, expiresAt || null]
    );
    return { ...result.rows[0], secret: generated.secret };
}

async function revokeApiKey({ workspaceId, keyId }) {
    const result = await query(
        `UPDATE api_keys SET status = 'revoked', revoked_at = NOW() WHERE id = $1 AND workspace_id = $2 AND status = 'active' RETURNING id, key_prefix, status, revoked_at`,
        [keyId, workspaceId]
    );
    return result.rows[0] || null;
}

async function listApiKeys(workspaceId) {
    const result = await query(
        `SELECT id, name, key_prefix, environment, scopes, status, expires_at, last_used_at, created_at, revoked_at
         FROM api_keys WHERE workspace_id = $1 ORDER BY created_at DESC`,
        [workspaceId]
    );
    return result.rows;
}

module.exports = { generateSecret, createApiKey, revokeApiKey, listApiKeys };
