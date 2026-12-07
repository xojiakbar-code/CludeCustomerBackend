// ============================================================
// CORS CONFIGURATION - SUPABASE VERSIYA (Cloudflare Pages + Vercel + Render)
// ============================================================

const ENV_ORIGINS = (process.env.CORS_ORIGINS || process.env.FRONTEND_URL || '')
    .split(',')
    .map(s => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);

const ALLOWED_ORIGINS = [
    // Asosiy frontend domenlar (Cloudflare Pages + Vercel)
    'https://cludecrm.pages.dev',
    'https://cloud-api-lb.xojiakbarxasanboyev28.workers.dev',
    'https://ravioli-unruly-butterfly.abasthan.app',
    'https://cludecustomerbackend.ethiodeploy.app',
    'https://cludemaincrm.vercel.app',

    // Backend va admin domenlar
    'https://cludemainbackend.onrender.com',

    // Local development
    'http://localhost:3000',
    'http://localhost:5000',
    'http://localhost:5001',
    'http://localhost:5173',
    'http://localhost:8788', // Cloudflare Pages local dev (wrangler)
    'http://127.0.0.1:3000',
    'http://127.0.0.1:5000',
    'http://127.0.0.1:5001',
    'http://127.0.0.1:5173',
    'http://127.0.0.1:8788',

    ...ENV_ORIGINS
];

const corsOptions = {
    origin: function (origin, callback) {
        // Server-to-server, curl, Postman, mobile webview (Origin bo'lmagan so'rovlar)
        if (!origin) return callback(null, true);

        const cleanOrigin = origin.replace(/\/+$/, '');

        if (ALLOWED_ORIGINS.includes(cleanOrigin)) return callback(null, true);

        // Cloudflare Pages (cludecrm.pages.dev va *.cludecrm.pages.dev preview deploylar)
        if (/^https:\/\/([a-z0-9-]+\.)*pages\.dev$/i.test(cleanOrigin)) return callback(null, true);

        // Vercel va Render subdomenlar
        if (/^https:\/\/([a-z0-9-]+\.)*vercel\.app$/i.test(cleanOrigin)) return callback(null, true);
        if (/^https:\/\/([a-z0-9-]+\.)*onrender\.com$/i.test(cleanOrigin)) return callback(null, true);

        // Ngrok va local tarmoqlar
        if (/^https:\/\/([a-z0-9-]+\.)*(ngrok\.io|ngrok-free\.app)$/i.test(cleanOrigin)) return callback(null, true);
        if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(cleanOrigin)) return callback(null, true);

        // Cloudflare Pages, Workers, Abasthan va Ethiodeploy domenlari
        if (/\.pages\.dev$/i.test(cleanOrigin)) return callback(null, true);
        if (/\.workers\.dev$/i.test(cleanOrigin)) return callback(null, true);
        if (/\.abasthan\.app$/i.test(cleanOrigin)) return callback(null, true);
        if (/\.ethiodeploy\.app$/i.test(cleanOrigin)) return callback(null, true);

        console.warn('⚠ CORS bloklandi:', origin);
        return callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
        'Content-Type',
        'Authorization',
        'Origin',
        'Accept',
        'X-Requested-With',
        'x-client-version',
        'X-Client-Version',
        'x-client-platform',
        'X-Client-Platform',
        'Cache-Control',
        'Pragma'
    ],
    exposedHeaders: ['Content-Length', 'X-Request-Id'],
    maxAge: 86400,
    preflightContinue: false,
    optionsSuccessStatus: 204
};

module.exports = { ALLOWED_ORIGINS, corsOptions };
