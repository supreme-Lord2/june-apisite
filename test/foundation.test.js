'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { assertSafeHttpUrl, isBlockedHostname } = require('../lib/security');
const { extractApiKey, hashApiKey } = require('../lib/apiKeys');
const { generateSecret } = require('../lib/apiKeyService');
const { verifyHmac } = require('../lib/payments');

function request({ query = {}, authorization } = {}) {
    return {
        query,
        get(name) {
            return name.toLowerCase() === 'authorization' ? authorization : undefined;
        },
    };
}

test('blocks private and metadata hosts', () => {
    assert.equal(isBlockedHostname('localhost'), true);
    assert.equal(isBlockedHostname('127.0.0.1'), true);
    assert.equal(isBlockedHostname('169.254.169.254'), true);
    assert.throws(() => assertSafeHttpUrl('http://127.0.0.1:8080/admin'), /Private or internal/);
});

test('accepts public HTTPS URLs', () => {
    const parsed = assertSafeHttpUrl('https://example.com/video.mp4');
    assert.equal(parsed.hostname, 'example.com');
});

test('extracts query and bearer API keys', () => {
    assert.equal(extractApiKey(request({ query: { apikey: 'query-key' } })), 'query-key');
    assert.equal(extractApiKey(request({ authorization: 'Bearer bearer-key' })), 'bearer-key');
});

test('hashes API keys deterministically without returning the secret', () => {
    const first = hashApiKey('jx_test_secret');
    assert.equal(first, hashApiKey('jx_test_secret'));
    assert.notEqual(first, 'jx_test_secret');
    assert.equal(first.length, 64);
});

test('generates scoped live and test key prefixes with non-repeating secrets', () => {
    const live = generateSecret('live');
    const testKey = generateSecret('test');
    assert.match(live.secret, /^jx_live_/);
    assert.match(testKey.secret, /^jx_test_/);
    assert.notEqual(live.secret, testKey.secret);
    assert.equal(live.hash, hashApiKey(live.secret));
});

test('verifies signed webhook payloads with timing-safe comparison', () => {
    const payload = JSON.stringify({ id: 'evt_123', type: 'payment.succeeded' });
    const crypto = require('node:crypto');
    const signature = crypto.createHmac('sha256', 'test-secret').update(payload).digest('hex');
    assert.equal(verifyHmac(payload, signature, 'test-secret'), true);
    assert.equal(verifyHmac(payload, 'bad-signature', 'test-secret'), false);
});
