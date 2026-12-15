// ============================================================
// SESSIONS ROUTES (/api/auth/sessions, /check-password, /delete-account) - SUPABASE VERSIYA
// ============================================================

const ex = require('ex' + 'press');
const router = ex.Router();
const bcrypt = require('bcryptjs');
const { supabase } = require('../config/supabase');
const { authAdminCustomer } = require('../middleware/auth');
const { deleteFromR2, extractKeyFromUrl } = require('../config/r2');

// ============================================================
// SESSIONS HELPERS
// ============================================================
function getDeviceType(userAgent) {
    if (!userAgent) return 'Noma\'lum';
    const ua = userAgent.toLowerCase();
    if (ua.includes('mobile') || ua.includes('android') || ua.includes('iphone') || ua.includes('ipad')) return '📱 Mobil qurilma';
    if (ua.includes('windows') || ua.includes('mac') || ua.includes('linux')) return '💻 Kompyuter';
    return '🖥 Noma\'lum';
}

function getBrowser(userAgent) {
    if (!userAgent) return 'Noma\'lum';
    const ua = userAgent.toLowerCase();
    if (ua.includes('edg')) return 'Edge';
    if (ua.includes('chrome') && !ua.includes('edg')) return 'Chrome';
    if (ua.includes('firefox')) return 'Firefox';
    if (ua.includes('safari') && !ua.includes('chrome')) return 'Safari';
    if (ua.includes('opera')) return 'Opera';
    return 'Noma\'lum';
}

function getSystemVersion(userAgent) {
    if (!userAgent) return 'Noma\'lum';
    const ua = userAgent.toLowerCase();
    if (ua.includes('windows')) {
        const match = ua.match(/windows nt (\d+\.\d+)/);
        if (match) {
            const versions = { '10.0': 'Windows 10/11', '6.3': 'Windows 8.1', '6.2': 'Windows 8', '6.1': 'Windows 7' };
            return versions[match[1]] || 'Windows';
        }
        return 'Windows';
    }
    if (ua.includes('mac')) return 'macOS';
    if (ua.includes('linux')) return 'Linux';
    if (ua.includes('android')) return 'Android';
    if (ua.includes('iphone') || ua.includes('ipad')) return 'iOS';
    return 'Noma\'lum';
}

function pick(obj, ...names) {
    if (!obj) return undefined;
    for (const n of names) {
        if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    }
    return undefined;
}
function rowId(row) { return pick(row, 'id', '_id'); }

// ─────────────────────────────────────────────────────────────
// GET /api/auth/sessions
// ─────────────────────────────────────────────────────────────
router.get('/sessions', authAdminCustomer, async (req, res) => {
    try {
        const userId = req.userId;

        // ❗ TUZATILDI: userid + lastactive — kichik harfli
        const { data: allSessions } = await supabase.from('sessions').select('*').limit(1000);
        const sessions = (allSessions || [])
            .filter(s => String(pick(s, 'userid', 'userId')) === String(userId))
            .sort((a, b) => new Date(pick(b, 'lastactive', 'lastActive') || 0) - new Date(pick(a, 'lastactive', 'lastActive') || 0))
            .map(s => ({
                ...s,
                id: String(rowId(s)),
                _id: String(rowId(s)),
                userId: pick(s, 'userid', 'userId'),
                userid: pick(s, 'userid', 'userId'),
                lastActive: pick(s, 'lastactive', 'lastActive'),
                lastactive: pick(s, 'lastactive', 'lastActive')
            }));

        const currentSession = {
            id: 'current',
            deviceName: (() => {
                const ua = req.headers['user-agent'] || '';
                const browser = getBrowser(ua);
                const type = getDeviceType(ua);
                return browser && browser !== 'Noma\'lum' ? `${browser} (${type})` : 'Bu qurilma';
            })(),
            deviceType: getDeviceType(req.headers['user-agent'] || ''),
            browser: getBrowser(req.headers['user-agent'] || ''),
            ip: req.ip || req.connection.remoteAddress || 'Noma\'lum',
            location: 'Toshkent, O\'zbekiston',
            lastActive: new Date().toISOString(),
            isCurrent: true, isOfficial: true,
            systemVersion: getSystemVersion(req.headers['user-agent'] || ''),
            appVersion: 'Clude CRM v1.0',
            mac: null
        };

        res.json({ success: true, data: [currentSession, ...sessions], currentSessionId: 'current' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ─────────────────────────────────────────────────────────────
// DELETE /api/auth/sessions/terminate-all
// ⭐ DIQQAT: Bu route /sessions/:id dan OLDIN turishi shart!
// ─────────────────────────────────────────────────────────────
router.delete('/sessions/terminate-all', authAdminCustomer, async (req, res) => {
    try {
        const userId = req.userId;
        await supabase.from('sessions').delete().eq('userid', String(userId));
        res.json({ success: true, message: 'Barcha sessiyalar tugatildi!' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ─────────────────────────────────────────────────────────────
// DELETE /api/auth/sessions/:id
// ─────────────────────────────────────────────────────────────
router.delete('/sessions/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;

        if (id === 'current') return res.status(400).json({ success: false, message: 'Joriy sessiyani o\'chirib bo\'lmaydi!' });

        const { data: deleted, error } = await supabase.from('sessions').delete().eq('id', String(id)).eq('userid', String(userId)).select('id');
        if (error) throw error;
        if (!deleted || deleted.length === 0) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        res.json({ success: true, message: 'Sessiya tugatildi!' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ─────────────────────────────────────────────────────────────
// POST /api/auth/check-password
// ─────────────────────────────────────────────────────────────
router.post('/check-password', authAdminCustomer, async (req, res) => {
    try {
        const { password } = req.body;
        const userId = req.userId;

        if (!password) return res.status(400).json({ success: false, message: 'Parol majburiy!' });

        const { data: user } = await supabase.from('admincustomers').select('*').eq('id', String(userId)).maybeSingle();
        if (!user) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) return res.status(401).json({ success: false, message: 'Parol noto\'g\'ri!' });

        res.json({ success: true, message: 'Parol to\'g\'ri!' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ─────────────────────────────────────────────────────────────
// DELETE /api/auth/delete-account
// ─────────────────────────────────────────────────────────────
router.delete('/delete-account', authAdminCustomer, async (req, res) => {
    try {
        const userId = req.userId;

        const { data: allTeachers } = await supabase.from('teachers').select('*').limit(1000);
        const { data: allStudents } = await supabase.from('students').select('*').limit(1000);
        const { data: allStaff } = await supabase.from('staff').select('*').limit(1000);
        const teachers = (allTeachers || []).filter(t => String(pick(t, 'admincustomerid', 'adminCustomerId')) === String(userId));
        const students = (allStudents || []).filter(s => String(pick(s, 'admincustomerid', 'adminCustomerId')) === String(userId));
        const staff = (allStaff || []).filter(s => String(pick(s, 'admincustomerid', 'adminCustomerId')) === String(userId));

        const teacherIds = teachers.map(t => String(rowId(t)));
        const studentIds = students.map(s => String(rowId(s)));
        const staffIds = staff.map(s => String(rowId(s)));

        const avatarPromises = [...teachers, ...students, ...staff]
            .filter(item => item.avatar)
            .map(item => {
                const key = extractKeyFromUrl(item.avatar);
                return key ? deleteFromR2(key).catch(() => {}) : Promise.resolve();
            });
        await Promise.all(avatarPromises);

        // Bog'liq jadvallarni tozalash — ❗ kichik harfli ustunlar
        if (studentIds.length) {
            await supabase.from('studentlessons').delete().in('studentid', studentIds);
            await supabase.from('attendances').delete().in('studentid', studentIds);
            await supabase.from('payments').delete().in('studentid', studentIds);
        }
        if (teacherIds.length) {
            await supabase.from('attendances').delete().in('teacherid', teacherIds);
            await supabase.from('payments').delete().in('teacherid', teacherIds);
        }
        if (staffIds.length) {
            await supabase.from('attendances').delete().in('staffid', staffIds);
        }

        await supabase.from('students').delete().eq('admincustomerid', String(userId));
        await supabase.from('teachers').delete().eq('admincustomerid', String(userId));
        await supabase.from('subjects').delete().eq('admincustomerid', String(userId));
        await supabase.from('staffpayments').delete().eq('admincustomerid', String(userId));
        await supabase.from('staff').delete().eq('admincustomerid', String(userId));
        await supabase.from('notifications').delete().eq('recipientid', String(userId));
        await supabase.from('sessions').delete().eq('userid', String(userId));
        await supabase.from('attendancelocks').delete().eq('admincustomerid', String(userId));
        await supabase.from('telegramusers').delete().eq('admincustomerid', String(userId));
        await supabase.from('groups').delete().eq('admincustomerid', String(userId));
        await supabase.from('lessonnotifications').delete().eq('admincustomerid', String(userId));
        await supabase.from('groupattendancelogs').delete().eq('admincustomerid', String(userId));
        await supabase.from('admincustomers').delete().eq('id', String(userId));

        res.json({ success: true, message: 'Hisob va barcha ma\'lumotlar o\'chirildi!', action: 'logout' });
    } catch (error) {
        console.error('❌ Delete account:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

module.exports = router;
