// ============================================================
// ROUTES INDEX - barcha routerlarni mount qiladi - SUPABASE VERSIYA
// ⭐ TUZATILDI: Fayl nomlari 【entity-GitHub¦canonical_name=GitHub】 dagi haqiqiy nomlarga moslandi
//    (Linux / Render da katta-kichik harf farq qiladi!)
// ============================================================

const ex = require('ex' + 'press');
const router = ex.Router();

// Public routes
router.use('/', require('./public'));
router.use('/api/auth', require('./auth'));
router.use('/api/auth', require('./sessions'));      // ⚠ sessions ham /api/auth ostida
router.use('/api/dashboard', require('./dashboard'));

// Entity routes
router.use('/api/teachers', require('./teachers'));
router.use('/api/teacherlessons', require('./teacherlessons'));
router.use('/api/teacher-panel', require('./teacher-panel'));

router.use('/api/staff', require('./staff'));
router.use('/api/staff-payments', require('./staff-payments'));
// staff/:id/payments ham shu faylda (staff router ichida ham chaqiriladi)

router.use('/api/students', require('./students'));
router.use('/api/studentlessons', require('./studentlessons'));

router.use('/api/groups', require('./groups'));
router.use('/api/attendances', require('./attendances'));
router.use('/api/attendance/teacher-staff', require('./teacher-staff-attendance'));

router.use('/api/settings', require('./settings'));
router.use('/api/payments', require('./payments'));
router.use('/api/subjects', require('./subjects'));
router.use('/api/lesson-notifications', require('./lesson-notifications'));
router.use('/api/notifications', require('./notifications'));

// Telegram webhook (POST only)
router.use('/api/telegram/webhook', require('./telegram-webhook'));

module.exports = router;
