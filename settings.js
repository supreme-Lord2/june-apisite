'use strict';

const configuredKeys = (() => {
    if (process.env.API_KEYS_JSON) {
        try {
            const parsed = JSON.parse(process.env.API_KEYS_JSON);
            if (Array.isArray(parsed)) {
                return Object.fromEntries(parsed.map(item => [item.key, {
                    enabled: item.enabled !== false,
                    rateLimit: item.rateLimit || '100/day',
                    plan: item.plan || 'legacy',
                }]));
            }
            return parsed;
        } catch (error) {
            console.error(`[Config] Invalid API_KEYS_JSON: ${error.message}`);
            return {};
        }
    }

    // Kept only for backward compatibility with the current public deployment.
    // Production deployments should set API_KEYS_JSON instead.
    return { supreme: { enabled: true, rateLimit: '1000/day', plan: 'legacy' } };
})();

module.exports = {
    name: {
        main: process.env.API_NAME || 'JUNEX APIs',
        copyright: process.env.API_COPYRIGHT || 'JUNEX',
    },
    description: process.env.API_DESCRIPTION || 'Reliable media and developer APIs for modern applications.',
    icon: process.env.API_ICON || '/image/icon.png',
    author: process.env.API_AUTHOR || 'JUNEX',
    info_url: process.env.API_INFO_URL || 'https://github.com/dot-666/apis',
    links: [
        { name: 'Documentation', url: '/' },
        { name: 'GitHub', url: 'https://github.com/dot-666/apis' },
        { name: 'Change Log', url: '/changelog/' },
    ],
    requireApikey: process.env.REQUIRE_API_KEY !== 'false',
    apikeys: configuredKeys,
    environment: process.env.NODE_ENV || 'development',
    version: process.env.API_VERSION || '2.1.0-ai',
};
