'use strict';

const ytv = require('../../lib/ytv');

module.exports = {
    name: 'YouTubeInfo',
    desc: 'Get normalized metadata for a YouTube video URL or video ID',
    category: 'Discovery',
    params: ['apikey', 'url'],
    async run(req, res) {
        const { url } = req.query;
        if (!url) return res.status(400).json({ status: false, code: 'URL_REQUIRED', error: 'url is required' });

        try {
            const videoId = ytv.extractVideoId(url);
            const results = await ytv.searchVideos(videoId);
            const metadata = results.find(item => item?.id === videoId) || results[0] || null;
            if (!metadata) return res.status(404).json({ status: false, code: 'VIDEO_NOT_FOUND', error: 'No metadata found for this YouTube video' });
            return res.json({ status: true, videoId, source: `https://www.youtube.com/watch?v=${videoId}`, ...metadata });
        } catch (error) {
            return res.status(error.statusCode || 502).json({
                status: false,
                code: error.code || 'YOUTUBE_INFO_FAILED',
                error: error.message,
            });
        }
    },
};
