'use strict';

const ytv = require('../../lib/ytv');
const { resolve: resolveMp3Cow } = require('../../lib/mp3cow');

module.exports = {
    name: 'Audio',
    desc: 'Resolve audio from supported video URLs or an MP3Cow link (MP3Cow requires a user-solved captcha value)',
    category: 'Downloader',
    params: ['apikey', 'url', 'bitrate', 'captcha'],
    async run(req, res) {
        const { url, bitrate = '128', captcha } = req.query;
        if (!url) return res.status(400).json({ status: false, code: 'URL_REQUIRED', error: 'url is required' });
        try {
            const parsed = new URL(url);
            if (parsed.hostname === 'mp3cow.com' || parsed.hostname.endsWith('.mp3cow.com')) {
                return res.json(await resolveMp3Cow({ id: url, captcha }));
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
