'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveUrl, startSelfPing } = require('../lib/selfPing');

test('resolves the configured self-ping URL and health path', () => {
    const previousUrl = process.env.SELF_PING_URL;
    const previousPath = process.env.SELF_PING_PATH;
    process.env.SELF_PING_URL = 'https://junex.example.com';
    process.env.SELF_PING_PATH = '/health';
    try {
        assert.equal(resolveUrl(), 'https://junex.example.com/health');
    } finally {
        if (previousUrl === undefined) delete process.env.SELF_PING_URL; else process.env.SELF_PING_URL = previousUrl;
        if (previousPath === undefined) delete process.env.SELF_PING_PATH; else process.env.SELF_PING_PATH = previousPath;
    }
});

test('does not start when self-ping is disabled', () => {
    const previous = process.env.SELF_PING_ENABLED;
    delete process.env.SELF_PING_ENABLED;
    try {
        const result = startSelfPing({ logger: { info() {}, warn() {} } });
        assert.equal(result.enabled, false);
        assert.equal(result.reason, 'disabled');
    } finally {
        if (previous === undefined) delete process.env.SELF_PING_ENABLED; else process.env.SELF_PING_ENABLED = previous;
    }
});
