'use strict';

const crypto = require('crypto');

const KEY_LENGTH = 64;
const SALT_LENGTH = 16;
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1, maxmem: 32 * 1024 * 1024 };

function hashPassword(password) {
    const salt = crypto.randomBytes(SALT_LENGTH).toString('hex');
    const derived = crypto.scryptSync(password, salt, KEY_LENGTH, SCRYPT_OPTIONS).toString('hex');
    return `scrypt$${salt}$${derived}`;
}

function verifyPassword(password, stored) {
    if (typeof stored !== 'string' || !stored.startsWith('scrypt$')) return false;
    const [, salt, expectedHex] = stored.split('$');
    if (!salt || !expectedHex || expectedHex.length !== KEY_LENGTH * 2) return false;
    try {
        const actual = crypto.scryptSync(password, salt, KEY_LENGTH, SCRYPT_OPTIONS);
        const expected = Buffer.from(expectedHex, 'hex');
        return expected.length === actual.length && crypto.timingSafeEqual(actual, expected);
    } catch (_error) {
        return false;
    }
}

function validatePassword(password) {
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
        const error = new Error('Password must be between 8 and 128 characters.');
        error.statusCode = 400;
        error.code = 'INVALID_PASSWORD';
        throw error;
    }
}

function normalizeEmail(email) {
    return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

module.exports = { hashPassword, verifyPassword, validatePassword, normalizeEmail };
