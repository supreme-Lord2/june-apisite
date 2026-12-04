'use strict';

const axios = require('axios');

function resolveUrl() {
    const configured = process.env.SELF_PING_URL || process.env.RENDER_EXTERNAL_URL;
    if (!configured) return null;
    try {
        const url = new URL(configured);
        if (!['http:', 'https:'].includes(url.protocol)) return null;
        if (!url.pathname || url.pathname === '/') url.pathname = process.env.SELF_PING_PATH || '/health';
        return url.toString();
    } catch {
        return null;
    }
}

function startSelfPing({ logger = console } = {}) {
    if (process.env.SELF_PING_ENABLED !== 'true') return { stop: () => {}, enabled: false, reason: 'disabled' };

    const url = resolveUrl();
    if (!url) {
        logger.warn('[Self-ping] Enabled but SELF_PING_URL or RENDER_EXTERNAL_URL is not configured.');
        return { stop: () => {}, enabled: false, reason: 'missing-url' };
    }

    const intervalMs = Math.max(60_000, Number.parseInt(process.env.SELF_PING_INTERVAL_MS || '300000', 10));
    const timeoutMs = Math.max(1_000, Number.parseInt(process.env.SELF_PING_TIMEOUT_MS || '15000', 10));
    let running = false;

    const ping = async () => {
        if (running) return;
        running = true;
        try {
            const response = await axios.get(url, {
                timeout: timeoutMs,
                headers: { 'User-Agent': 'JUNEX-APIs-self-ping/1.0' },
                validateStatus: status => status >= 200 && status < 500,
            });
            if (response.status >= 400) logger.warn(`[Self-ping] Health endpoint returned HTTP ${response.status}.`);
            else logger.info(`[Self-ping] Health check succeeded with HTTP ${response.status}.`);
        } catch (error) {
            logger.warn(`[Self-ping] Health check failed: ${error.code || error.message}.`);
        } finally {
            running = false;
        }
    };

    const timer = setInterval(ping, intervalMs);
    timer.unref?.();
    logger.info(`[Self-ping] Enabled; checking ${new URL(url).pathname} every ${Math.round(intervalMs / 60000)} minutes.`);

    return {
        enabled: true,
        stop: () => clearInterval(timer),
        ping,
        intervalMs,
        url,
    };
}

module.exports = { startSelfPing, resolveUrl };
