'use strict';

const ytv = require('../../lib/ytv');

module.exports = {
    name: 'YouTubeSearch',
    desc: 'Search YouTube videos and return normalized results',
    category: 'Discovery',
    params: ['apikey', 'q'],
    async run(req, res) {
        const query = String(req.query.q || '').trim();
        if (!query) return res.status(400).json({ status: false, code: 'QUERY_REQUIRED', error: 'q is required' });
        if (query.length > 200) return res.status(400).json({ status: false, code: 'QUERY_TOO_LONG', error: 'q must be 200 characters or fewer' });

        try {
            const results = await ytv.searchVideos(query);
            return res.json({ status: true, query, count: results.length, results });
        } catch (error) {
            return res.status(error.statusCode || 502).json({
                status: false,
                code: error.code || 'YOUTUBE_SEARCH_FAILED',
                error: error.message,
            });
        }
    },
};
