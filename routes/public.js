// ============================================================
// PUBLIC ROUTES (/, /health, /api/test-*, /api/r2/status) - SUPABASE VERSIYA
// ============================================================

const ex = require('ex' + 'press');
const router = ex.Router();
const { isR2Configured, checkR2Connection } = require('../config/r2');
const { authAdminCustomer } = require('../middleware/auth');
const {
    getTashkentTime,
    getTashkentDateStr,
    getTashkentTimeStr,
    getTashkentDayName,
    addMinutes,
    isWithinRange
} = require('../utils/timeHelpers');
const { supabase } = require('../config/supabase');

const IS_PROD = process.env.NODE_ENV === 'production';

// ─────────────────────────────────────────────────────────────
// GET /
// ─────────────────────────────────────────────────────────────
router.get('/', (req, res) => {
    res.json({
        success: true,
        message: '✅ Admin Customer v9.0 API',
        version: '9.0.0',
        features: [
            'groups',
            'bot-registration',
            'teacher-panel',
            'lesson-notifications',
            'per-group-telegram',
            'auto-webhook',
            'password-memory',
            'multi-bot',
            'message-delete',
            'teacher-staff-attendance',
            'token-encryption',
            'staff-bot-settings'
        ],
        r2: isR2Configured() ? 'connected' : 'not_configured',
        env: IS_PROD ? 'production' : 'development',
        timestamp: new Date().toISOString()
    });
});

// ─────────────────────────────────────────────────────────────
// GET /health
// ─────────────────────────────────────────────────────────────
router.get('/health', (req, res) => {
    res.json({
        status: 'ok',
        uptime: process.uptime(),
        memory: process.memoryUsage().rss,
        r2: isR2Configured() ? 'connected' : 'not_configured',
        timestamp: Date.now()
    });
});

// ─────────────────────────────────────────────────────────────
// GET /api/test-time
// ─────────────────────────────────────────────────────────────
router.get('/api/test-time', (req, res) => {
    const now = new Date();
    const tashkent = getTashkentTime();

    res.json({
        success: true,
        server: {
            utc_iso: now.toISOString(),
            utc_string: now.toString(),
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            offset_minutes: now.getTimezoneOffset()
        },
        tashkent: {
            time_iso: tashkent.toISOString(),
            time_string: tashkent.toString(),
            date: getTashkentDateStr(),
            time: getTashkentTimeStr(),
            day: getTashkentDayName()
        }
    });
});

// ─────────────────────────────────────────────────────────────
// GET /api/test-lesson-cron
// ─────────────────────────────────────────────────────────────
router.get('/api/test-lesson-cron', async (req, res) => {
    try {
        const today = getTashkentDateStr();
        const now = getTashkentTimeStr();
        const todayDay = getTashkentDayName();

        const { data: allGroups, error } = await supabase.from('groups').select('*');
        if (error) throw error;

        const details = (allGroups || []).map(g => ({
            name: g.name,
            status: g.status,
            schedule: (g.schedule || []).map(l => ({
                day: l.day,
                startTime: l.startTime,
                endTime: l.endTime,
                dayMatches: l.day === todayDay,
                inStartRange: isWithinRange(now, l.startTime, addMinutes(l.startTime, 2)),
                inEndRange: isWithinRange(now, l.endTime, addMinutes(l.endTime, 2))
            }))
        }));

        res.json({
            success: true,
            current: { today, now, todayDay },
            totalGroups: (allGroups || []).length,
            details
        });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// ─────────────────────────────────────────────────────────────
// GET /api/run-lesson-cron
// ─────────────────────────────────────────────────────────────
router.get('/api/run-lesson-cron', async (req, res) => {
    try {
        const { checkLessonNotifications } = require('../services/lessonCron');
        await checkLessonNotifications();
        res.json({ success: true, message: 'Cron ishga tushirildi, logga qarang' });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// ─────────────────────────────────────────────────────────────
// GET /api/r2/status
// ─────────────────────────────────────────────────────────────
router.get('/api/r2/status', authAdminCustomer, async (req, res) => {
    try {
        const connected = await checkR2Connection();
        res.json({
            success: true,
            r2: {
                configured: isR2Configured(),
                connected: connected,
                bucket: process.env.R2_BUCKET_NAME || null,
                publicUrl: process.env.R2_PUBLIC_URL || null
            }
        });
    } catch (error) {
        res.status(500).json({ success: false, r2: { configured: isR2Configured(), connected: false }, error: error.message });
    }
});

module.exports = router;
