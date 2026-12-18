// ============================================================
// SERVER - ADMIN CUSTOMER BACKEND v10.1 - SUPABASE VERSIYA
// ============================================================

const dotenv = require('dotenv');
dotenv.config();

const ex = require('ex' + 'press');
const cors = require('cors');
const dns = require('dns');
const helmet = require('helmet');
const compression = require('compression');
const morgan = require('morgan');
const sharp = require('sharp');

// Modul importlar
const { corsOptions } = require('./config/cors');
const { generalLimiter } = require('./config/rateLimiters');
const { supabase } = require('./config/supabase');
const { checkR2Connection } = require('./config/r2');
const { stopSubscriptionChecker, startSubscriptionChecker } = require('./services/subscriptionChecker');
const { startLessonNotificationCron, stopLessonNotificationCron } = require('./services/lessonCron');
const { startPaymentScheduler, stopPaymentScheduler } = require('./services/paymentScheduler');
const { startPoofScheduleCron, stopPoofScheduleCron } = require('./services/poofSchedule');
const { restoreGroupWebhooks } = require('./services/startup');
const telegramBot = require('./telegram-bot');

dns.setServers(['8.8.8.8', '8.8.4.4']);
console.log('DNS: 8.8.8.8, 8.8.4.4');

const app = ex();
const PORT = process.env.PORT || 5001;
const IS_PROD = process.env.NODE_ENV === 'production';
const ENABLE_CRON = process.env.ENABLE_CRON !== 'false';

app.set('trust proxy', 1);
app.disable('x-powered-by');
app.disable('etag');

// CORS
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));
console.log("CORS sozlamalari o'rnatildi");

// MIDDLEWARE
app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' }
}));

app.use(compression({
    level: 6,
    threshold: 512,
    filter: (req, res) => {
        // NDJSON stream (Luna chat) siqilmaydi — aks holda kichik hodisalar buferda qolib, qadamlar kech chiqadi
        if (req.headers['x-no-compression'] || /^\/api\/ai\/(chat|confirm)/.test(req.path || '')) return false;
        return compression.filter(req, res);
    }
}));

// ⭐ XAVFSIZLIK: webhook manzilidagi bot token logga yozilmaydi
const hideBotToken = (url) => String(url || '').replace(/(\/api\/telegram\/webhook\/)[^/?#]+/i, '$1***');
morgan.token('url', (req) => hideBotToken(req.originalUrl || req.url));

app.use(morgan(IS_PROD ? 'combined' : 'dev', {
    skip: (req, res) => req.path === '/health' || req.method === 'OPTIONS'
}));

app.use(ex.json({ limit: '5mb' }));
app.use(ex.urlencoded({ extended: true, limit: '5mb' }));

// RATE LIMIT
app.use('/api', generalLimiter);

// SHARP
sharp.cache(false);
sharp.concurrency(1);

// ROUTES
app.use(require('./routes'));

// 404 HANDLER
app.use((req, res) => {
    res.status(404).json({ success: false, message: 'Route topilmadi!' });
});

// ERROR HANDLER
app.use((err, req, res, next) => {
    console.error('Xatolik:', err);
    res.status(500).json({ success: false, message: 'Server xatosi!' });
});

// START SERVER
async function startServer() {
    try {
        const { error: supabaseError } = await supabase.from('admincustomers').select('id').limit(1);
        if (supabaseError) {
            console.log('Supabase tekshiruv:', supabaseError.message);
        } else {
            console.log('Supabase ulandi');
        }

        console.log('');
        const r2Connected = await checkR2Connection();

        telegramBot.initBot();
        const botStatus = telegramBot.getBotStatus();
        console.log(`Telegram Bot: ${botStatus.configured ? 'TAYYOR' : 'PER-ADMIN'}`);
        console.log('');

        app.listen(PORT, '0.0.0.0', () => {
            if (ENABLE_CRON) {
                startPaymentScheduler();
                startPoofScheduleCron();
                startLessonNotificationCron();
                startSubscriptionChecker();
                restoreGroupWebhooks().catch(error =>
                    console.error('Webhook tiklashni boshlashda xato:', error.message)
                );
            } else {
                console.log('Cron servislari: O\'CHIRILGAN (ENABLE_CRON=false)');
            }

            console.log(`\nServer http://localhost:${PORT} da ishga tushdi`);
            console.log('===============================================');
            console.log('  Supabase (Postgres)');
            console.log(`  R2: ${r2Connected ? 'ULANGAN' : 'ULANMAGAN'}`);
            console.log(`  Telegram Bot: ${botStatus.configured ? 'TAYYOR' : 'PER-ADMIN'}`);
            console.log(`  Payment Scheduler: ${ENABLE_CRON ? 'FAOL (30 sek)' : 'O\'CHIRILGAN'}`);
            console.log('  v10.1 - Modullashtirilgan (routes / services)');
            console.log(`  Env: ${IS_PROD ? 'PRODUCTION' : 'DEVELOPMENT'}`);
            console.log('===============================================\n');
        });
    } catch (error) {
        console.error('Server ishga tushmadi:', error.message);
        process.exit(1);
    }
}

// GRACEFUL SHUTDOWN
async function gracefulShutdown(signal) {
    console.log(`\n${signal} qabul qilindi. Server to'xtatilmoqda...`);
    if (ENABLE_CRON) {
        try { stopPoofScheduleCron(); } catch (error) { console.error('Poof schedule cron to\'xtatilmadi:', error.message); }
        try { stopPaymentScheduler(); } catch (error) { console.error('Payment scheduler to\'xtatilmadi:', error.message); }
        try { stopSubscriptionChecker(); } catch (error) { console.error('Subscription checker to\'xtatilmadi:', error.message); }
        try { stopLessonNotificationCron(); } catch (error) { console.error('Lesson cron to\'xtatilmadi:', error.message); }
    }
    process.exit(0);
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

startServer();
