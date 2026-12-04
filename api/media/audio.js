'use strict';

const ytv = require('../../lib/ytv');

module.exports = {
    name: 'Audio',
    desc: 'Resolve YouTube audio as an MP3 download URL',
    category: 'Downloader',
    params: ['apikey', 'url', 'bitrate'],
    async run(req, res) {
        const { url, bitrate = '128' } = req.query;
        if (!url) return res.status(400).json({ status: false, code: 'URL_REQUIRED', error: 'url is required' });
        try {
            const parsed = new URL(url);
            if (parsed.hostname === 'mp3cow.com' || parsed.hostname.endsWith('.mp3cow.com')) {
                return res.status(400).json({
                    status: false,
                    code: 'UNSUPPORTED_AUDIO_SOURCE',
                    error: 'Only YouTube URLs are supported by this CAPTCHA-free audio endpoint.',
                });
            }
            const videoId = ytv.extractVideoId(url);
            const audio = await ytv.getAudioUrl(videoId, bitrate);
            return res.json({
                status: true,
                title: audio.title || 'Unknown Title',
                downloadUrl: audio.downloadUrl,
                thumbnail: audio.thumbnail,
                duration: audio.duration,
                format: 'mp3',
                bitrate: audio.bitrate,
                source: url,
                provider: 'junex-audio',
            });
        } catch (error) {
            return res.status(error.statusCode || 502).json({ status: false, code: error.code || 'AUDIO_RESOLUTION_FAILED', error: error.message });
        }
    },
};
