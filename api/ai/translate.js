'use strict';

const { execute } = require('../../lib/ai');

module.exports = {
    name: 'AI Translate',
    desc: 'Translate text to a requested language',
    category: 'AI',
    method: 'POST',
    params: ['apikey'],
    body: { text: 'string', targetLanguage: 'string', model: 'string', maxTokens: 'number' },
    async run(req, res) {
        if (req.method !== 'POST') return res.status(405).json({ status: false, code: 'METHOD_NOT_ALLOWED', error: 'Use POST for AI endpoints.' });
        try {
            const result = await execute(req, req.body || {}, 'translate');
            return res.json({ status: true, data: result });
        } catch (error) {
            return res.status(error.statusCode || 502).json({ status: false, code: error.code || 'AI_REQUEST_FAILED', error: error.message });
        }
    },
};
