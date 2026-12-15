// ============================================================
// DASHBOARD ROUTES (/api/dashboard/*) - SUPABASE VERSIYA (TEZLASHTIRILGAN)
// ⭐ Parallel so'rovlar (Promise.all)
// ⭐ Ustun nomi keshi (har safar 42703 sinamaslik uchun)
// ⭐ Bugungi davomat Toshkent vaqti (UTC+5) bilan + ortiqcha 500 qator yuklanmaydi
// ============================================================

const ex = require('ex' + 'press');
const router = ex.Router();
const { supabase } = require('../config/supabase');
const { authAdminCustomer } = require('../middleware/auth');
const { formatDateTime, getTashkentDateStr } = require('../utils/timeHelpers');
const { attStatusOf, primeAttendanceStatusColumn } = require('../utils/safeWrite');

// Ustun nomi variantlari — jadvalda qaysi bo'lsa o'sha ishlaydi
const ADMIN_COLS = ['admincustomerid', 'adminCustomerId', 'admin_id', 'admincustomer_id'];
const ID_COL = 'id';

// Xotirada ustun nomini keshlash (har so'rovda 4 marta xato yemaslik uchun)
const resolvedAdminColCache = {};

function getColsOrder(table) {
    const cached = resolvedAdminColCache[table];
    if (!cached) return ADMIN_COLS;
    return [cached, ...ADMIN_COLS.filter(c => c !== cached)];
}

// Bitta jadvaldan count olish — keshlangan ustunni birinchi sinaydi
async function countTable(table, userId, extraFilter) {
    const cols = getColsOrder(table);
    const uid = String(userId);

    for (const col of cols) {
        try {
            let q = supabase.from(table).select(ID_COL, { count: 'exact', head: true }).eq(col, uid);
            if (extraFilter) q = q.eq(extraFilter.key, extraFilter.value);
            const { count, error } = await q;

            if (!error) {
                resolvedAdminColCache[table] = col;
                return count || 0;
            }

            if (error.code === '42703') {
                // Agar extraFilter ustuni topilmagan bo'lsa, filtrsiz count olamiz
                if (extraFilter && String(error.message || '').toLowerCase().includes(String(extraFilter.key).toLowerCase())) {
                    const retry = await supabase.from(table).select(ID_COL, { count: 'exact', head: true }).eq(col, uid);
                    if (!retry.error) {
                        resolvedAdminColCache[table] = col;
                        return retry.count || 0;
                    }
                }
                if (resolvedAdminColCache[table] === col) {
                    delete resolvedAdminColCache[table];
                }
                continue;
            }

            console.log(`Count ${table} (${col}) error:`, error.message);
            return 0;
        } catch (e) {
            // Keyingi variant
        }
    }
    return 0;
}

// O'quvchilar soni va totalXP ni BITTA so'rovda olish
async function getStudentStats(userId) {
    const cols = getColsOrder('students');
    const uid = String(userId);

    for (const col of cols) {
        try {
            const { data, count, error } = await supabase
                .from('students')
                .select('*', { count: 'exact' })
                .eq(col, uid)
                .limit(5000);

            if (!error) {
                resolvedAdminColCache['students'] = col;
                const list = data || [];
                const totalXP = list.reduce((sum, s) => {
                    const v = s.totalxp ?? s.totalXP ?? s.total_xp ?? 0;
                    return sum + (Number(v) || 0);
                }, 0);
                return { studentCount: typeof count === 'number' ? count : list.length, totalXP };
            }

            if (error.code === '42703') {
                if (resolvedAdminColCache['students'] === col) {
                    delete resolvedAdminColCache['students'];
                }
                continue;
            }
            return { studentCount: 0, totalXP: 0 };
        } catch (e) {
            // Keyingi variant
        }
    }

    return { studentCount: 0, totalXP: 0 };
}

// Bugungi davomat statistikasi (Toshkent vaqti bo'yicha)
async function getTodayAttendanceStats(userId, today) {
    const attendanceMap = {};
    const cols = getColsOrder('attendances');
    const uid = String(userId);
    let attList = [];
    let querySucceeded = false;

    for (const col of cols) {
        try {
            // 'attendance' ustuni jadvalda yo'q (holat 'status'da) —
            // aniq ustun so'rash 42703 beradi, shuning uchun '*'
            const { data, error } = await supabase
                .from('attendances')
                .select('*')
                .gte('date', today)
                .lt('date', new Date(new Date(today + 'T00:00:00Z').getTime() + 86400000).toISOString().split('T')[0])
                .eq(col, uid)
                .in('type', ['teacher', 'student', 'staff']);

            if (!error) {
                resolvedAdminColCache['attendances'] = col;
                attList = data || [];
                querySucceeded = true;
                break;
            }

            if (error.code === '42703') {
                if (resolvedAdminColCache['attendances'] === col) {
                    delete resolvedAdminColCache['attendances'];
                }
                continue;
            }

            console.log(`Attendance (${col}) error:`, error.message);
            break;
        } catch (e) {
            // Keyingi variant
        }
    }

    // Faqat hech qaysi ustun ishlamagan bo'lsagina fallback qilamiz
    if (!querySucceeded) {
        try {
            const { data } = await supabase
                .from('attendances')
                .select('*')
                .eq('date', today)
                .limit(500);

            attList = (data || []).filter(a => {
                const d = a.date || a.createdat || '';
                const dStr = String(d).split('T')[0];
                const adminVal = a.admincustomerid ?? a.adminCustomerId ?? a.admin_id ?? a.admincustomer_id ?? '';
                const t = a.type || '';
                return dStr === today && String(adminVal) === uid && ['teacher', 'student', 'staff'].includes(t);
            });
        } catch (e) {
            console.log('Attendance fallback error:', e.message);
        }
    }

    primeAttendanceStatusColumn(attList);
    (attList || []).forEach(s => {
        const key = attStatusOf(s) || 'present';
        attendanceMap[key] = (attendanceMap[key] || 0) + 1;
    });

    return {
        present: attendanceMap['present'] || 0,
        absent_reason: attendanceMap['absent_reason'] || 0,
        absent: attendanceMap['absent'] || 0
    };
}

// User subscription olish (req.user dan foydalanish yoki bazadan olish)
async function getUserSubscription(reqUser, userId) {
    let user = reqUser || null;
    if (!user && userId) {
        try {
            const { data } = await supabase
                .from('admincustomers')
                .select('id, subscription')
                .eq('id', String(userId))
                .maybeSingle();
            user = data || null;
        } catch (e) {
            console.log('User fetch error:', e.message);
        }
    }

    let subscriptionData = {
        type: 'none',
        status: 'inactive',
        endDate: null,
        formattedEndDate: null,
        startDate: null,
        amount: 0
    };

    if (user?.subscription) {
        const sub = user.subscription;
        const endDate = sub.endDate || sub.enddate || null;
        const startDate = sub.startDate || sub.startdate || null;
        subscriptionData = {
            type: sub.type || 'none',
            status: sub.status || 'inactive',
            endDate,
            formattedEndDate: endDate ? formatDateTime(endDate) : null,
            startDate,
            amount: sub.amount || 0
        };
    }

    return subscriptionData;
}

// ─────────────────────────────────────────────────────────────
// GET /api/dashboard/stats
// ─────────────────────────────────────────────────────────────
router.get('/stats', authAdminCustomer, async (req, res) => {
    try {
        const userId = req.userId || req.user?.id;
        const today = typeof getTashkentDateStr === 'function'
            ? getTashkentDateStr()
            : new Date().toISOString().split('T')[0];

        // Barcha mustaqil so'rovlarni PARALLEL bajaramiz (har biri xatoga chidamli)
        const [
            staffCount,
            teacherCount,
            studentStats,
            groupCount,
            paymentCount,
            attendanceStats,
            subscription
        ] = await Promise.all([
            countTable('staff', userId).catch(() => 0),
            countTable('teachers', userId).catch(() => 0),
            getStudentStats(userId).catch(() => ({ studentCount: 0, totalXP: 0 })),
            countTable('groups', userId).catch(() => 0),
            Promise.all([countTable('payments', userId).catch(() => 0), countTable('staffpayments', userId).catch(() => 0)]).then(([a, b]) => a + b),
            getTodayAttendanceStats(userId, today).catch(() => ({ present: 0, absent_reason: 0, absent: 0 })),
            getUserSubscription(req.user, userId).catch(() => ({
                type: 'none', status: 'inactive', endDate: null,
                formattedEndDate: null, startDate: null, amount: 0
            }))
        ]);

        res.json({
            success: true,
            data: {
                staffCount,
                teacherCount,
                studentCount: studentStats.studentCount,
                groupCount,
                paymentCount,
                totalXP: studentStats.totalXP,
                attendanceStats,
                subscription
            }
        });
    } catch (error) {
        console.error('❌ Dashboard:', error);
        res.json({
            success: true,
            data: {
                staffCount: 0,
                teacherCount: 0,
                studentCount: 0,
                groupCount: 0,
                paymentCount: 0,
                totalXP: 0,
                attendanceStats: { present: 0, absent_reason: 0, absent: 0 },
                subscription: {
                    type: 'none',
                    status: 'inactive',
                    endDate: null,
                    formattedEndDate: null,
                    startDate: null,
                    amount: 0
                }
            }
        });
    }
});

module.exports = router;
