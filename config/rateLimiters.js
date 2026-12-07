// ============================================================
// RATE LIMITERS - SUPABASE VERSIYA
// ============================================================

const rateLimit = require('express-rate-limit');

const generalLimiter = rateLimit({
    windowMs: 1 * 60 * 1000,
    max: 3000,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => req.method === 'OPTIONS',
    message: { success: false, message: 'Tezlik chegarasi oshib ketdi.' }
});

const authLimiter = rateLimit({
    windowMs: 1 * 60 * 1000,
    max: 50,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    message: { success: false, message: 'Login urinishlari chegaradan oshdi.' }
});

const uploadLimiter = rateLimit({
    windowMs: 1 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Rasm yuklash chegarasi oshib ketdi.' }
});

module.exports = { generalLimiter, authLimiter, uploadLimiter };
