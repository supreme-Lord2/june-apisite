'use strict';

let pool;

function getPool() {
    if (!process.env.DATABASE_URL) return null;
    if (!pool) {
        const { Pool } = require('pg');
        pool = new Pool({
            connectionString: process.env.DATABASE_URL,
            max: Number(process.env.DB_POOL_MAX || 10),
            ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false },
        });
        pool.on('error', error => console.error('[Database] Pool error:', error.message));
    }
    return pool;
}

async function query(text, values) {
    const connection = getPool();
    if (!connection) throw Object.assign(new Error('DATABASE_URL is not configured'), { code: 'DATABASE_NOT_CONFIGURED', statusCode: 503 });
    return connection.query(text, values);
}

async function health() {
    if (!getPool()) return { configured: false, ready: false };
    try {
        await query('SELECT 1');
        return { configured: true, ready: true };
    } catch (error) {
        return { configured: true, ready: false, error: error.message };
    }
}

async function close() {
    if (pool) await pool.end();
    pool = null;
}

module.exports = { getPool, query, health, close };
