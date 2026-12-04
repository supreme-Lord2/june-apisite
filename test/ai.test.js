'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execute, validateInput } = require('../lib/ai');

test('AI input validation applies the key plan limit', () => {
    const req = { apiKey: { plan: 'free' } };
    assert.equal(validateInput(req, { text: 'hello' }).text, 'hello');
    assert.throws(() => validateInput(req, { text: 'x'.repeat(4001) }), /plan limit/);
});

test('AI mock mode returns a normalized response without provider credentials', async () => {
    const previousMock = process.env.AI_MOCK;
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.AI_MOCK = 'true';
    process.env.NODE_ENV = 'test';
    try {
        const result = await execute({ apiKey: { plan: 'free' } }, { input: 'Say hello', maxTokens: 50 }, 'chat');
        assert.equal(result.provider, 'mock');
        assert.match(result.output, /Mock AI response/);
        assert.equal(result.usage.inputTokens, 0);
    } finally {
        if (previousMock === undefined) delete process.env.AI_MOCK; else process.env.AI_MOCK = previousMock;
        if (previousNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previousNodeEnv;
    }
});
