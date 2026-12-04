'use strict';

const axios = require('axios');

const API_BASE = 'https://api.mp3cow.com';
const SITE_HOST = 'mp3cow.com';
const USER_AGENT = 'JUNEX-APIs/2.1 (+https://junex-apis.onrender.com)';

function scraperError(message, code = 'MP3COW_RESOLVER_FAILED', statusCode = 502) {
    return Object.assign(new Error(message), { code, statusCode });
}

function extractId(value) {
    try {
        const parsed = new URL(value);
        return parsed.searchParams.get('v') || parsed.searchParams.get('id') || '';
    } catch (_) {
        return String(value || '').trim();
    }
}

function findAudioUrl(value) {
    if (!value) return null;
    if (typeof value === 'string') return /^https?:\/\//i.test(value) ? value : null;
    if (Array.isArray(value)) {
        for (const item of value) {
            const found = findAudioUrl(item);
            if (found) return found;
        }
        return null;
    }
    if (typeof value === 'object') {
        for (const key of ['downloadUrl', 'download_url', 'audioUrl', 'audio_url', 'url', 'link', 'file']) {
            const found = findAudioUrl(value[key]);
            if (found) return found;
        }
        for (const item of Object.values(value)) {
            const found = findAudioUrl(item);
            if (found) return found;
        }
    }
    return null;
}

async function resolve({ id: rawId, captcha }) {
    const id = extractId(rawId);
    if (!id || !/^[A-Za-z0-9_-]{4,128}$/.test(id)) throw scraperError('A valid MP3Cow id or URL is required.', 'INVALID_MP3COW_ID', 400);
    if (!captcha || !/^\d{3,8}$/.test(String(captcha))) throw scraperError('MP3Cow requires a user-solved CAPTCHA. Pass captcha=... from the current MP3Cow challenge.', 'CAPTCHA_REQUIRED', 400);

    const client = axios.create({
        timeout: 15000,
        validateStatus: status => status >= 200 && status < 500,
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json,text/html;q=0.9,*/*;q=0.8' },
    });
    const captchaResponse = await client.post(`${API_BASE}/captcha_check.php`, new URLSearchParams({ userCaptcha: String(captcha), id, page: SITE_HOST }).toString(), {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: `${API_BASE}/captcha.php?id=${encodeURIComponent(id)}&page=${SITE_HOST}` },
    });
    if (captchaResponse.status >= 400 || /captcha incorrect|missing id/i.test(String(captchaResponse.data))) throw scraperError('MP3Cow rejected the CAPTCHA or id.', 'MP3COW_CAPTCHA_REJECTED', 400);

    const cookies = (captchaResponse.headers['set-cookie'] || []).map(value => value.split(';')[0]).join('; ');
    const resolved = await client.get(`${API_BASE}/z.php`, {
        params: { id, t: Date.now() },
        headers: { Referer: `https://${SITE_HOST}/?v=${encodeURIComponent(id)}`, ...(cookies ? { Cookie: cookies } : {}) },
    });
    const audioUrl = findAudioUrl(resolved.data);
    if (!audioUrl) throw scraperError('MP3Cow did not return an audio URL. The link may be expired or require a fresh CAPTCHA.', 'AUDIO_URL_NOT_FOUND', 502);
    return { status: true, source: `https://${SITE_HOST}/?v=${encodeURIComponent(id)}`, downloadUrl: audioUrl, format: 'mp3', provider: 'mp3cow' };
}

module.exports = { resolve, extractId };
