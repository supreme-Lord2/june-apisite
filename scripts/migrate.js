'use strict';

const fs = require('fs');
const path = require('path');
const { getPool } = require('../lib/db');

async function main() {
    const pool = getPool();
    if (!pool) throw new Error('DATABASE_URL is required to run migrations');
    await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    const directory = path.join(__dirname, '..', 'migrations');
    const files = fs.readdirSync(directory).filter(file => file.endsWith('.sql')).sort();
    for (const filename of files) {
        const already = await pool.query('SELECT 1 FROM schema_migrations WHERE filename = $1', [filename]);
        if (already.rowCount) continue;
        const sql = fs.readFileSync(path.join(directory, filename), 'utf8');
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            await client.query(sql);
            await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [filename]);
            await client.query('COMMIT');
            console.log(`[Migration] Applied ${filename}`);
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }
    await pool.end();
}

main().catch(error => {
    console.error(`[Migration] Failed: ${error.message}`);
    process.exitCode = 1;
});
