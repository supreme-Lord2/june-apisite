'use strict';

const axios = require('axios');

const DEFAULT_LIMITS = {
    free: { maxInputChars: 4000, maxOutputTokens: 500 },
    pro: { maxInputChars: 20000, maxOutputTokens: 2000 },
    business: { maxInputChars: 50000, maxOutputTokens: 4000 },
    legacy: { maxInputChars: 10000, maxOutputTokens: 1000 },
    live: { maxInputChars: 10000, maxOutputTokens: 1000 },
    test: { maxInputChars: 10000, maxOutputTokens: 1000 },
};

function limitsFor(req) {
    let configured = DEFAULT_LIMITS;
    if (process.env.AI_PLAN_LIMITS_JSON) {
        try { configured = { ...DEFAULT_LIMITS, ...JSON.parse(process.env.AI_PLAN_LIMITS_JSON) }; } catch { /* keep safe defaults */ }
    }
    return configured[req.apiKey?.plan] || configured.legacy;
}

function inputText(body) {
    if (typeof body?.input === 'string') return body.input;
    if (typeof body?.text === 'string') return body.text;
    if (Array.isArray(body?.messages)) return body.messages.map(message => String(message.content || '')).join('\n');
    return '';
}

function validateInput(req, body) {
    const text = inputText(body).trim();
    if (!text) throw Object.assign(new Error('input or text is required'), { statusCode: 400, code: 'AI_INPUT_REQUIRED' });
    const limits = limitsFor(req);
    if (text.length > limits.maxInputChars) throw Object.assign(new Error(`Input exceeds the ${limits.maxInputChars}-character plan limit`), { statusCode: 413, code: 'AI_INPUT_TOO_LARGE' });
    return { text, limits };
}

function providerConfig() {
    const provider = process.env.AI_PROVIDER || 'openai-compatible';
    const apiKey = process.env.AI_API_KEY || process.env.OPENAI_API_KEY;
    const baseUrl = (process.env.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
    return { provider, apiKey, baseUrl, model: process.env.AI_DEFAULT_MODEL || 'gpt-4o-mini' };
}

function mockEnabled() {
    return process.env.AI_MOCK === 'true' && process.env.NODE_ENV !== 'production';
}

async function chat({ messages, model, temperature, maxTokens }) {
    const config = providerConfig();
    if (mockEnabled()) {
        const last = messages.at(-1)?.content || '';
        return { provider: 'mock', model: 'mock-text', output: `Mock AI response: ${last.slice(0, 240)}`, usage: { inputTokens: 0, outputTokens: 0 } };
    }
    if (!config.apiKey) throw Object.assign(new Error('AI provider is not configured'), { statusCode: 503, code: 'AI_NOT_CONFIGURED' });
    const response = await axios.post(`${config.baseUrl}/chat/completions`, {
        model: model || config.model,
        messages,
        temperature: Number.isFinite(temperature) ? temperature : 0.2,
        max_tokens: maxTokens,
    }, { headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' }, timeout: Number(process.env.AI_TIMEOUT_MS || 45000) });
    const choice = response.data?.choices?.[0];
    return { provider: config.provider, model: response.data?.model || model || config.model, output: choice?.message?.content || '', usage: response.data?.usage || null };
}

async function execute(req, body, mode) {
    const { text, limits } = validateInput(req, body);
    const maxTokens = Math.min(Number(body.maxTokens || body.max_tokens || limits.maxOutputTokens), limits.maxOutputTokens);
    if (!Number.isInteger(maxTokens) || maxTokens < 1) throw Object.assign(new Error('maxTokens must be a positive integer'), { statusCode: 400, code: 'INVALID_MAX_TOKENS' });

    if (mode === 'chat') {
        const messages = Array.isArray(body.messages) && body.messages.length ? body.messages : [{ role: 'user', content: text }];
        if (messages.length > 50) throw Object.assign(new Error('A maximum of 50 messages is allowed'), { statusCode: 400, code: 'TOO_MANY_MESSAGES' });
        return chat({ messages, model: body.model, temperature: Number(body.temperature), maxTokens });
    }

    const instructions = {
        summarize: 'Summarize the following text clearly and concisely. Preserve important facts and do not invent details.',
        translate: `Translate the following text to ${String(body.targetLanguage || body.target_language || 'English').slice(0, 40)}. Return only the translation.`,
        moderate: 'Classify the following text for safety. Return a concise JSON object with safe, categories, and reason fields.',
    }[mode];
    return chat({ messages: [{ role: 'system', content: instructions }, { role: 'user', content: text }], model: body.model, temperature: 0, maxTokens });
}

module.exports = { execute, validateInput, limitsFor, providerConfig };
