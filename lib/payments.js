'use strict';

const crypto = require('crypto');
const axios = require('axios');

function providerName() {
    return process.env.PAYMENT_PROVIDER || 'powlpay';
}

function verifyHmac(payload, signature, secret) {
    if (!signature || !secret) return false;
    const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
    const provided = String(signature).replace(/^sha256=/i, '');
    return provided.length === expected.length && crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
}

async function createCheckout({ paymentId, amountCents, currency, planSlug, workspaceId, successUrl, cancelUrl }) {
    const provider = providerName();
    if (process.env.NODE_ENV !== 'production' && process.env.PAYMENT_MOCK === 'true') {
        return { provider, paymentId, checkoutUrl: `${successUrl}?mock_payment=${encodeURIComponent(paymentId)}`, mode: 'mock' };
    }

    if (provider !== 'powlpay') throw Object.assign(new Error(`Unsupported payment provider: ${provider}`), { code: 'PAYMENT_PROVIDER_UNSUPPORTED', statusCode: 400 });
    const baseURL = process.env.POWLPAY_BASE_URL || 'https://api.prowlpay.co.ke';
    const apiKey = process.env.POWLPAY_API_KEY;
    const paymentChannelId = process.env.POWLPAY_PAYMENT_CHANNEL_ID;
    if (!apiKey || !paymentChannelId) throw Object.assign(new Error('ProwlPay API key and payment channel ID are required'), { code: 'PAYMENT_NOT_CONFIGURED', statusCode: 503 });
    if (currency !== 'KES') throw Object.assign(new Error('ProwlPay checkout requires KES plan pricing'), { code: 'PAYMENT_CURRENCY_UNSUPPORTED', statusCode: 400 });

    const response = await axios.post(`${baseURL.replace(/\/$/, '')}/v1/payment-links`, {
        title: `JUNEX ${planSlug} plan`,
        amount: Math.max(1, Math.round(Number(amountCents) / 100)),
        paymentMethod: 'MPESA',
        paymentChannelId,
    }, { headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }, timeout: 15000 });
    const data = response.data?.data || response.data;
    return {
        provider,
        paymentId,
        providerPaymentId: data?.id || data?.reference || paymentId,
        checkoutUrl: data?.url || data?.paymentUrl || data?.checkoutUrl || data?.checkout_url,
        channelId: paymentChannelId,
    };
}

function verifyWebhook(provider, rawBody, signature) {
    const secret = provider === 'powlpay' ? process.env.POWLPAY_WEBHOOK_SECRET : process.env.CARD_WEBHOOK_SECRET;
    return verifyHmac(rawBody, signature, secret);
}

module.exports = { providerName, createCheckout, verifyWebhook, verifyHmac };
