'use strict';

const crypto = require('crypto');
const { query } = require('./db');

function tokenHash(token) {
    return crypto.createHash('sha256').update(token).digest('hex');
}

function readCookie(header, name) {
    const value = String(header || '').split(';').map(part => part.trim()).find(part => part.startsWith(`${name}=`));
    return value ? decodeURIComponent(value.slice(name.length + 1)) : null;
}

async function createSession(userId) {
    const token = crypto.randomBytes(32).toString('base64url');
    await query('INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, $2, NOW() + INTERVAL \'30 days\')', [userId, tokenHash(token)]);
    return token;
}

async function getUserFromRequest(req) {
    const token = readCookie(req.get('cookie'), 'junex_session');
    if (!token) return null;
    const result = await query(`SELECT u.id, u.email, u.display_name, u.avatar_url, u.status
        FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1 AND s.expires_at > NOW()`, [tokenHash(token)]);
    return result.rows[0] || null;
}

function setSessionCookie(res, token) {
    const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    res.setHeader('Set-Cookie', `junex_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000${secure}`);
}

module.exports = { createSession, getUserFromRequest, setSessionCookie, readCookie, tokenHash };
