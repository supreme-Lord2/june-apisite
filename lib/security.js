'use strict';

const net = require('net');

const PRIVATE_IPV4_RANGES = [
    [/^10\./, 'private'],
    [/^127\./, 'loopback'],
    [/^169\.254\./, 'link-local'],
    [/^172\.(1[6-9]|2\d|3[0-1])\./, 'private'],
    [/^192\.168\./, 'private'],
    [/^0\./, 'unspecified'],
];

function isPrivateIpv4(hostname) {
    return PRIVATE_IPV4_RANGES.some(([pattern]) => pattern.test(hostname));
}

function isPrivateIpv6(hostname) {
    const host = hostname.toLowerCase();
    return host === '::1' || host === '::' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:');
}

function isBlockedHostname(hostname) {
    const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === 'metadata.google.internal') return true;
    if (net.isIP(host) === 4) return isPrivateIpv4(host);
    if (net.isIP(host) === 6) return isPrivateIpv6(host);
    return false;
}

function assertSafeHttpUrl(value, { allowedHosts } = {}) {
    let parsed;
    try {
        parsed = new URL(value);
    } catch {
        const error = new Error('A valid URL is required');
        error.statusCode = 400;
        error.code = 'INVALID_URL';
        throw error;
    }

    if (!['http:', 'https:'].includes(parsed.protocol)) {
        const error = new Error('Only HTTP and HTTPS URLs are supported');
        error.statusCode = 400;
        error.code = 'UNSUPPORTED_PROTOCOL';
        throw error;
    }

    if (isBlockedHostname(parsed.hostname)) {
        const error = new Error('Private or internal network addresses are not allowed');
        error.statusCode = 403;
        error.code = 'SSRF_BLOCKED';
        throw error;
    }

    if (Array.isArray(allowedHosts) && allowedHosts.length && !allowedHosts.includes(parsed.hostname.toLowerCase())) {
        const error = new Error('This URL host is not allowed for this endpoint');
        error.statusCode = 400;
        error.code = 'HOST_NOT_ALLOWED';
        throw error;
    }

    return parsed;
}

function redact(value) {
    if (!value || typeof value !== 'string') return value;
    if (value.length <= 8) return '[REDACTED]';
    return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

module.exports = { assertSafeHttpUrl, isBlockedHostname, redact };
