'use strict';

const settings = require('./settings');
const { extractApiKey, findApiKey, findStoredApiKey } = require('./lib/apiKeys');

let client = null;
let redisReady = false;
let redisEnabled = false;
const memoryCounters = new Map();

function buildRedisConfig() {
    if (process.env.REDIS_URL) return { url: process.env.REDIS_URL };
    if (process.env.REDIS_HOST) {
        return {
            username: process.env.REDIS_USERNAME || 'default',
            password: process.env.REDIS_PASSWORD || undefined,
            socket: {
                host: process.env.REDIS_HOST,
                port: Number.parseInt(process.env.REDIS_PORT || '6379', 10),
                tls: process.env.REDIS_TLS === 'true',
            },
        };
    }
    return null;
}

const redisCfg = buildRedisConfig();
if (redisCfg) {
    try {
        const { createClient } = require('redis');
        client = createClient(redisCfg);
        client.on('error', error => {
            redisReady = false;
            console.error('[Redis] Client error:', error.message);
        });
        redisEnabled = true;
    } catch (error) {
        console.warn('[Redis] Failed to initialise client:', error.message);
    }
}

async function ensureRedis() {
    if (!redisEnabled || !client) return false;
    if (redisReady) return true;
    try {
        await client.connect();
        redisReady = true;
        console.log('[Redis] Connected');
        return true;
    } catch (error) {
        console.error('[Redis] Connection failed:', error.message);
        return false;
    }
}

function periodToSeconds(period) {
    return { minute: 60, hour: 3600, day: 86400, month: 2592000 }[period] || 86400;
}

function parseLimit(value) {
    const [rawMax, rawPeriod] = String(value || '100/day').split('/');
    const max = Math.max(1, Number.parseInt(rawMax, 10) || 100);
    const period = ['minute', 'hour', 'day', 'month'].includes(rawPeriod) ? rawPeriod : 'day';
    return { max, period, ttl: periodToSeconds(period) };
}

function setHeaders(res, limit, remaining, reset) {
    res.setHeader('X-RateLimit-Limit', String(limit));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, remaining)));
    res.setHeader('X-RateLimit-Reset', String(reset));
}

function memoryCheck(key, max, ttl) {
    const now = Date.now();
    const current = memoryCounters.get(key);
    if (!current || current.expiresAt <= now) {
        const next = { count: 1, expiresAt: now + ttl * 1000 };
        memoryCounters.set(key, next);
        return { allowed: true, count: 1, reset: Math.ceil(ttl) };
    }
    current.count += 1;
    return {
        allowed: current.count <= max,
        count: current.count,
        reset: Math.max(1, Math.ceil((current.expiresAt - now) / 1000)),
    };
}

function wrap(runFn, options = {}) {
    const messages = {
        missingKey: 'Missing API key. Use the apikey query parameter or Authorization: Bearer header.',
        invalidKey: 'Invalid or disabled API key.',
        limitReached: 'Rate limit reached. Please upgrade your plan or try again later.',
        ...options.messages,
    };

    return async function rateLimitedEndpoint(req, res, next) {
        if (options.bypass || !settings.requireApikey) return runFn(req, res, next);

        const key = extractApiKey(req);
        if (!key) return res.status(401).json({ status: false, error: messages.missingKey, code: 'API_KEY_REQUIRED' });

        let keyData = null;
        try {
            keyData = await findStoredApiKey(key);
        } catch (error) {
            console.error('[Database] API-key lookup failed; using configured keys:', error.message);
        }
        if (!keyData) keyData = findApiKey(key);
        if (!keyData) return res.status(401).json({ status: false, error: messages.invalidKey, code: 'INVALID_API_KEY' });

        req.apiKey = { id: keyData.keyId, plan: keyData.plan || 'legacy' };
        const { max, period, ttl } = parseLimit(keyData.rateLimit);
        const redisKey = `junex:rate:${keyData.keyId}:${period}`;
        let result;

        if (await ensureRedis()) {
            try {
                const count = await client.incr(redisKey);
                if (count === 1) await client.expire(redisKey, ttl);
                const remainingTtl = await client.ttl(redisKey);
                result = { allowed: count <= max, count, reset: Math.max(1, remainingTtl) };
            } catch (error) {
                console.error('[Redis] Rate-limit check failed:', error.message);
                result = memoryCheck(redisKey, max, ttl);
            }
        } else {
            result = memoryCheck(redisKey, max, ttl);
        }

        setHeaders(res, max, max - result.count, result.reset);
        if (!result.allowed) {
            res.setHeader('Retry-After', String(result.reset));
            return res.status(429).json({
                status: false,
                error: messages.limitReached,
                code: 'RATE_LIMIT_EXCEEDED',
                resetInSeconds: result.reset,
                rateLimit: `${max}/${period}`,
                requestsRemaining: 0,
            });
        }

        return runFn(req, res, next);
    };
}

module.exports = { wrap, ensureRedis, redisConfigured: () => redisEnabled };
