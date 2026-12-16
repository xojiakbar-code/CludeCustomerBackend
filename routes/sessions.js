// ============================================================
// SESSIONS ROUTES (/api/auth/sessions, /check-password, /delete-account) - SUPABASE VERSIYA
// ============================================================

const ex = require('ex' + 'press');
const router = ex.Router();
const bcrypt = require('bcryptjs');
const { supabase } = require('../config/supabase');
const { authAdminCustomer } = require('../middleware/auth');
const { deleteFromR2, extractKeyFromUrl } = require('../config/r2');
const { parseSettings, sessionsOf, revokeSessions, loadSettings, saveSettings, recordSession } = require('../utils/deviceSessions');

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
// GET /api/auth/sessions — barcha ulangan qurilmalar
// Sessiyalar admincustomers.telegramsettings JSON ichida saqlanadi.
// Joriy sessiya shu so'rovda yoziladi/yangilanadi (eski token ham).
// ─────────────────────────────────────────────────────────────
router.get('/sessions', authAdminCustomer, async (req, res) => {
    try {
        const userId = req.userId;
        const currentId = req.sessionId;
        let settings;
        try {
            settings = await recordSession(userId, req, currentId, parseSettings(req.user));
        } catch (e) {
            console.warn('Sessiya yozish:', e.message);
            settings = parseSettings(req.user);
        }

        let list = sessionsOf(settings).map(s => ({
            id: String(s.id),
            deviceName: s.name || s.deviceName || 'Qurilma',
            customName: s.name || null,
            browser: s.browser || null,
            os: s.os || null,
            deviceType: s.deviceType || 'desktop',
            ip: s.ip || null,
            location: s.location || null,
            locationCity: s.locationCity || null,
            locationCountry: s.locationCountry || null,
            firstSeen: s.firstSeen || null,
            lastSeen: s.lastSeen || s.firstSeen || null,
            lastActive: s.lastSeen || s.firstSeen || null,
            isCurrent: String(s.id) === String(currentId),
            appVersion: 'CludeCRM'
        }));

        // Eski sessions jadvalida yozuv qolgan bo'lsa — ularni ham ko'rsatamiz
        try {
            const { data: legacyRows } = await supabase.from('sessions').select('*').eq('userid', String(userId)).limit(100);
            (legacyRows || []).forEach(r => {
                const id = 'table-' + String(rowId(r));
                if (list.some(x => x.id === id)) return;
                list.push({
                    id,
                    deviceName: pick(r, 'devicename', 'deviceName') || 'Qurilma',
                    customName: null,
                    browser: pick(r, 'browser') || null,
                    os: pick(r, 'os', 'systemversion', 'systemVersion') || null,
                    deviceType: 'desktop',
                    ip: pick(r, 'ip') || null,
                    location: pick(r, 'location') || null,
                    firstSeen: pick(r, 'createdat', 'createdAt') || null,
                    lastActive: pick(r, 'lastactive', 'lastActive') || null,
                    isCurrent: false,
                    appVersion: 'CludeCRM'
                });
            });
        } catch (e) { /* jadval bo'lmasligi mumkin */ }

        list.sort((a, b) => (b.isCurrent - a.isCurrent) || (new Date(b.lastActive || 0) - new Date(a.lastActive || 0)));
        res.json({ success: true, data: list, currentSessionId: currentId });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ─────────────────────────────────────────────────────────────
// PUT /api/auth/sessions/:id/rename
// ─────────────────────────────────────────────────────────────
router.put('/sessions/:id/rename', authAdminCustomer, async (req, res) => {
    try {
        const id = req.params.id === 'current' ? req.sessionId : req.params.id;
        const name = String((req.body || {}).deviceName || '').trim().slice(0, 60);
        if (!name) return res.status(400).json({ success: false, message: 'Qurilma nomi majburiy!' });
        const { settings } = await loadSettings(req.userId);
        let found = false;
        const deviceSessions = sessionsOf(settings).map(s => {
            if (String(s.id) === String(id)) { found = true; return { ...s, name }; }
            return s;
        });
        if (!found) return res.status(404).json({ success: false, message: 'Qurilma topilmadi!' });
        await saveSettings(req.userId, { ...settings, deviceSessions });
        res.json({ success: true, message: 'Qurilma nomi yangilandi!' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ─────────────────────────────────────────────────────────────
// DELETE /api/auth/sessions/terminate-all — joriyidan boshqalar
// ⚠ /sessions/:id dan OLDIN turishi shart!
// ─────────────────────────────────────────────────────────────
router.delete('/sessions/terminate-all', authAdminCustomer, async (req, res) => {
    try {
        const { settings } = await loadSettings(req.userId);
        const others = sessionsOf(settings).filter(s => String(s.id) !== String(req.sessionId)).map(s => s.id);
        await saveSettings(req.userId, revokeSessions(settings, others));
        try { await supabase.from('sessions').delete().eq('userid', String(req.userId)); } catch (e) {}
        res.json({ success: true, message: 'Barcha boshqa sessiyalar tugatildi!', terminated: others.length });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ─────────────────────────────────────────────────────────────
// DELETE /api/auth/sessions/:id — bitta sessiyani tugatish
// Token bekor qilinganlar ro'yxatiga tushadi, middleware kiritmaydi.
// ─────────────────────────────────────────────────────────────
router.delete('/sessions/:id', authAdminCustomer, async (req, res) => {
    try {
        const id = req.params.id === 'current' ? req.sessionId : req.params.id;
        if (String(id).startsWith('table-')) {
            await supabase.from('sessions').delete().eq('id', String(id).slice(6)).eq('userid', String(req.userId));
            return res.json({ success: true, message: 'Sessiya tugatildi!' });
        }
        const { settings } = await loadSettings(req.userId);
        if (!sessionsOf(settings).some(s => String(s.id) === String(id))) {
            return res.status(404).json({ success: false, message: 'Qurilma topilmadi!' });
        }
        await saveSettings(req.userId, revokeSessions(settings, [id]));
        res.json({ success: true, message: 'Sessiya tugatildi!', isCurrent: String(id) === String(req.sessionId) });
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
// PUT /api/auth/change-password — o'z parolini almashtirish
// Joriy parol tekshiriladi, yangi parol kamida 8 belgi.
// Muvaffaqiyatda joriyidan boshqa barcha sessiyalar tugatiladi.
// ─────────────────────────────────────────────────────────────
router.put('/change-password', authAdminCustomer, async (req, res) => {
    try {
        const { currentPassword, newPassword } = req.body || {};
        if (!currentPassword || !newPassword) {
            return res.status(400).json({ success: false, message: 'Joriy va yangi parol majburiy!' });
        }
        if (String(newPassword).length < 8) {
            return res.status(400).json({ success: false, message: 'Yangi parol kamida 8 ta belgidan iborat bo\'lishi kerak!' });
        }
        if (String(newPassword) === String(currentPassword)) {
            return res.status(400).json({ success: false, message: 'Yangi parol joriy paroldan farq qilishi kerak!' });
        }

        const { data: user } = await supabase.from('admincustomers').select('*').eq('id', String(req.userId)).maybeSingle();
        if (!user) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        const isMatch = await bcrypt.compare(String(currentPassword), user.password);
        if (!isMatch) return res.status(401).json({ success: false, message: 'Joriy parol noto\'g\'ri!' });

        const hashed = await bcrypt.hash(String(newPassword), 10);
        const { data: updated, error } = await supabase
            .from('admincustomers')
            .update({ password: hashed, updatedat: new Date().toISOString() })
            .eq('id', String(req.userId))
            .select('id');
        if (error || !updated || !updated.length) {
            return res.status(500).json({ success: false, message: 'Parol saqlanmadi, qayta urinib ko\'ring!' });
        }

        // Boshqa qurilmalardagi sessiyalar tugatiladi, joriysi qoladi
        let terminated = 0;
        try {
            const { settings } = await loadSettings(req.userId);
            const others = sessionsOf(settings).filter(s => String(s.id) !== String(req.sessionId)).map(s => s.id);
            if (others.length) await saveSettings(req.userId, revokeSessions(settings, others));
            terminated = others.length;
        } catch (e) { console.warn('Sessiyalarni tugatish:', e.message); }

        res.json({ success: true, message: 'Parol almashtirildi!', terminatedSessions: terminated });
    } catch (error) {
        console.error('❌ Change password:', error);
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
