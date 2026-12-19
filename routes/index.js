// ============================================================
// ROUTES INDEX - barcha routerlarni mount qiladi - SUPABASE VERSIYA
// ============================================================

const ex = require('ex' + 'press');
const router = ex.Router();

// Public routes
router.use('/', require('./public'));
router.use('/api/auth', require('./auth'));
router.use('/api/auth', require('./sessions'));      // ⚠ sessions ham /api/auth ostida
router.use('/api/dashboard', require('./dashboard'));
router.use('/api/admin/customers', require('./admin-customers'));
router.use('/api/admin-customers', require('./admin-customers'));
// Admin Main frontend boshqa yo'l bilan so'rashi mumkin — hammasi bitta router
router.use('/api/admins', require('./admin-customers'));
router.use('/api/admin', require('./admin-customers'));
router.use('/api/customers', require('./admin-customers'));

// Entity routes
router.use('/api/teachers', require('./teachers'));
router.use('/api/teacherlessons', require('./teacherlessons'));
router.use('/api/teacher-panel', require('./teacher-panel'));

router.use('/api/staff', require('./staff'));
router.use('/api/staff-payments', require('./staff-payments'));

router.use('/api/students', require('./students'));
router.use('/api/studentlessons', require('./studentlessons'));

router.use('/api/groups', require('./groups'));
router.use('/api/attendances', require('./attendances'));
router.use('/api/attendance/teacher-staff', require('./teacher-staff-attendance'));

router.use('/api/payments', require('./payments'));
router.use('/api/debts', require('./debts'));
router.use('/api/subjects', require('./subjects'));
router.use('/api/lesson-notifications', require('./lesson-notifications'));
router.use('/api/notifications', require('./notifications'));
router.use('/api/qr', require('./qr'));

// Bot sozlamalari (/api/settings/teacher-bot, /api/settings/staff-bot)
router.use('/api/settings', require('./settings'));
router.use('/api/ai', require('./ai'));
router.use('/api/tts', require('./tts'));
router.use('/api/stt', require('./stt'));

// Telegram webhook (POST only)
router.use('/api/telegram-account', require('./telegram-account'));
router.use('/api/telegram/webhook', require('./telegram-webhook'));

module.exports = router;
