'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const axios = require('axios');
const chalk = require('chalk');
const set = require('./settings');
const { assertSafeHttpUrl } = require('./lib/security');
const { redisConfigured, ensureRedis } = require('./rateLimit');
const { health: databaseHealth } = require('./lib/db');
const platformRoutes = require('./routes/platform');
const { startSelfPing } = require('./lib/selfPing');

const app = express();
const PORT = Number(process.env.PORT || 5000);
const startedAt = new Date().toISOString();

const logger = {
    info: msg => console.log(chalk.dim.blue('•') + chalk.dim(' info  - ') + msg),
    ready: msg => console.log(chalk.dim.green('•') + chalk.dim(' ready - ') + msg),
    warn: msg => console.log(chalk.dim.yellow('•') + chalk.dim(' warn  - ') + msg),
    error: msg => console.log(chalk.dim.red('•') + chalk.dim(' error - ') + msg),
};

app.disable('x-powered-by');
app.set('trust proxy', true);
app.set('json spaces', process.env.NODE_ENV === 'production' ? 0 : 2);
app.set('etag', 'strong');

// Security headers and configurable CORS.
app.use((req, res, next) => {
    const requestId = req.get('x-request-id') || `req_${crypto.randomUUID()}`;
    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    const allowedOrigins = (process.env.CORS_ORIGINS || '*').split(',').map(value => value.trim()).filter(Boolean);
    const origin = req.get('origin');
    if (allowedOrigins.includes('*')) res.setHeader('Access-Control-Allow-Origin', '*');
    else if (origin && allowedOrigins.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Request-Id');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
});

app.use(express.json({
    limit: process.env.JSON_BODY_LIMIT || '1mb',
    verify: (req, _res, buffer) => { req.rawBody = buffer.toString('utf8'); },
}));
app.use(express.urlencoded({ extended: false, limit: process.env.FORM_BODY_LIMIT || '100kb' }));
app.use('/', express.static(path.join(__dirname, 'docs'), { extensions: ['html'] }));

// Consistent JSON envelope for existing endpoint response shapes.
app.use((req, res, next) => {
    const originalJson = res.json.bind(res);
    res.json = data => {
        if (!data || typeof data !== 'object' || Array.isArray(data)) return originalJson(data);
        const envelope = {
            status: typeof data.status === 'boolean' ? data.status : res.statusCode < 400,
            statusCode: res.statusCode || 200,
            requestId: req.requestId,
            creator: set.author.toLowerCase(),
            ...data,
        };
        return originalJson(envelope);
    };
    next();
});

function loadEndpointsFromDirectory(directory, baseRoute = '') {
    let endpoints = [];
    const fullPath = path.join(__dirname, directory);
    if (!fs.existsSync(fullPath)) {
        logger.warn(`Directory not found: ${fullPath}`);
        return endpoints;
    }

    logger.info(`Scanning directory: ${directory}...`);
    const { wrap } = require('./rateLimit');
    for (const item of fs.readdirSync(fullPath).sort()) {
        const itemPath = path.join(fullPath, item);
        const stats = fs.statSync(itemPath);
        if (stats.isDirectory()) {
            endpoints = endpoints.concat(loadEndpointsFromDirectory(path.join(directory, item), `${baseRoute}/${item}`));
        } else if (stats.isFile() && item.endsWith('.js')) {
            try {
                delete require.cache[require.resolve(itemPath)];
                const mod = require(itemPath);
                if (!mod || typeof mod.run !== 'function') continue;
                const endpointName = item.replace(/\.js$/, '');
                const endpointPath = `${baseRoute}/${endpointName}`;
                app.all(endpointPath, wrap(mod.run, { bypass: !!mod.noLimit }));

                const params = Array.isArray(mod.params) ? mod.params : [];
                const fullPathWithParams = params.length
                    ? `${endpointPath}?${params.map(param => `${param}=`).join('&')}`
                    : endpointPath;
                const category = mod.category || 'Other';
                let cat = endpoints.find(entry => entry.name === category);
                if (!cat) {
                    cat = { name: category, items: [] };
                    endpoints.push(cat);
                }
                cat.items.push({ [mod.name || endpointName]: {
                    desc: mod.desc || '',
                    path: fullPathWithParams,
                    method: mod.method || 'GET',
                    params,
                } });
                logger.ready(`${chalk.green(endpointPath)} (${chalk.cyan(category)})`);
            } catch (error) {
                logger.error(`Failed to load ${itemPath}: ${error.message}`);
            }
        }
    }
    return endpoints;
}

logger.info('Starting server initialization...');
logger.info('Loading API endpoints...');
const allEndpoints = loadEndpointsFromDirectory('api');
const endpointCount = allEndpoints.reduce((count, category) => count + category.items.length, 0);
logger.ready(`Loaded ${endpointCount} endpoints`);

app.get('/health', (req, res) => res.json({
    status: true,
    service: 'junex-apis',
    version: set.version,
    uptimeSeconds: Math.floor(process.uptime()),
    startedAt,
}));

app.get('/ready', async (req, res) => {
    const redisReady = !redisConfigured() || await ensureRedis();
    const database = await databaseHealth();
    const ready = redisReady && (!database.configured || database.ready);
    res.status(ready ? 200 : 503).json({
        status: ready,
        service: 'junex-apis',
        dependencies: {
            redis: redisConfigured() ? (redisReady ? 'ready' : 'unavailable') : 'not-configured',
            database: database.configured ? (database.ready ? 'ready' : 'unavailable') : 'not-configured',
        },
    });
});

app.use('/api/platform', platformRoutes);

app.get('/endpoints', (req, res) => res.json({ status: true, count: endpointCount, endpoints: allEndpoints }));
app.get('/set', (req, res) => {
    const { apikeys, ...publicSettings } = set;
    res.json({ status: true, ...publicSettings, endpointCount });
});

app.get('/openapi.json', (req, res) => {
    const paths = {};
    for (const category of allEndpoints) {
        for (const item of category.items) {
            const [name, metadata] = Object.entries(item)[0];
            const route = metadata.path.split('?')[0];
            const method = String(metadata.method || 'GET').toLowerCase();
            const operation = {
                operationId: name,
                summary: metadata.desc,
                tags: [category.name],
                parameters: (metadata.params || []).map(param => ({
                    name: param,
                    in: 'query',
                    required: param !== 'apikey' && !param.startsWith('_'),
                    schema: { type: 'string' },
                })),
                responses: { 200: { description: 'Successful response' }, 400: { description: 'Invalid request' }, 401: { description: 'Authentication required' }, 429: { description: 'Rate limit exceeded' } },
            };
            if (metadata.body) {
                operation.requestBody = {
                    required: true,
                    content: { 'application/json': { schema: { type: 'object', properties: Object.fromEntries(Object.entries(metadata.body).map(([key, type]) => [key, { type }])) } } },
                };
            }
            paths[route] = {
                [method]: operation,
            };
        }
    }
    res.json({ openapi: '3.0.3', info: { title: set.name.main, version: set.version, description: set.description }, servers: [{ url: `${req.protocol}://${req.get('host')}` }], paths });
});

app.get('/stream', async (req, res) => {
    const { url } = req.query;
    if (!url) return res.status(400).json({ status: false, code: 'URL_REQUIRED', error: 'url is required' });
    let target;
    try {
        target = assertSafeHttpUrl(url);
    } catch (error) {
        return res.status(error.statusCode || 400).json({ status: false, code: error.code || 'INVALID_URL', error: error.message });
    }

    try {
        const upstream = await axios({
            method: 'get',
            url: target.toString(),
            responseType: 'stream',
            maxRedirects: 5,
            maxContentLength: 50 * 1024 * 1024,
            maxBodyLength: 50 * 1024 * 1024,
            headers: {
                'User-Agent': 'JUNEX-APIs/2.0',
                ...(req.headers.range ? { Range: req.headers.range } : {}),
            },
            timeout: 30000,
            validateStatus: status => status >= 200 && status < 400,
        });
        res.setHeader('Content-Type', upstream.headers['content-type'] || 'application/octet-stream');
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'no-store');
        if (upstream.headers['content-length']) res.setHeader('Content-Length', upstream.headers['content-length']);
        if (upstream.headers['content-range']) res.setHeader('Content-Range', upstream.headers['content-range']);
        res.status(upstream.status === 206 ? 206 : 200);
        upstream.data.on('error', error => {
            if (!res.headersSent) res.status(502).json({ status: false, code: 'UPSTREAM_STREAM_ERROR', error: error.message });
            else res.destroy(error);
        });
        upstream.data.pipe(res);
        req.on('close', () => upstream.data.destroy());
    } catch (error) {
        if (!res.headersSent) res.status(502).json({ status: false, code: 'STREAM_UPSTREAM_ERROR', error: 'Unable to retrieve the requested media.' });
    }
});

app.use((req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/media/') || req.accepts('json')) {
        return res.status(404).json({ status: false, code: 'NOT_FOUND', error: 'Route not found' });
    }
    return res.status(404).sendFile(path.join(__dirname, 'docs', 'err', '404.html'));
});

app.use((error, req, res, _next) => {
    logger.error(`${req.requestId || 'no-request-id'} ${error.message}`);
    if (res.headersSent) return res.end();
    return res.status(error.statusCode || 500).json({
        status: false,
        code: error.code || 'INTERNAL_ERROR',
        error: process.env.NODE_ENV === 'production' ? 'Internal server error' : error.message,
    });
});

if (require.main === module) {
    const server = app.listen(PORT, () => {
        console.log('');
        logger.ready('Server started successfully');
        logger.info(`Local: ${chalk.cyan(`http://localhost:${PORT}`)}`);
        startSelfPing({ logger });
    });

    const shutdown = signal => {
        logger.info(`${signal} received; shutting down gracefully.`);
        server.close(() => process.exit(0));
    };
    process.once('SIGTERM', () => shutdown('SIGTERM'));
    process.once('SIGINT', () => shutdown('SIGINT'));
}

module.exports = app;
