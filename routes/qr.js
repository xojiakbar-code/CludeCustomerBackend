// QR panel: o'quvchi QR kartasi, ommaviy skan sahifasi, davomat check-in
const ex = require('ex' + 'press');
const router = ex.Router();
const crypto = require('crypto');
const { supabase } = require('../config/supabase');
const { authAdminCustomer } = require('../middleware/auth');
const { getTashkentDateStr, getTashkentTimeStr } = require('../utils/timeHelpers');
const { dayIndexOf, parseEntries, weekdayOf } = require('../utils/scheduleGate');
const { safeAttendanceInsert, attStatusField, attStatusOf } = require('../utils/safeWrite');
const { findLock } = require('../utils/attendanceLocks');

function pick(o, ...n) { if (!o) return undefined; for (const k of n) if (o[k] !== undefined && o[k] !== null) return o[k]; return undefined; }
const rowId = r => pick(r, 'id', '_id');
const adminOf = r => pick(r, 'admincustomerid', 'adminCustomerId', 'admin_id');

function sign(adminId, studentId, ver) {
    return crypto.createHmac('sha256', String(process.env.JWT_SECRET || 'qr'))
        .update(`qr:${adminId}:${studentId}:${ver}`).digest('base64url').slice(0, 32);
}
function makeToken(adminId, studentId, ver) {
    return `${adminId}.${studentId}.${ver}.${sign(adminId, studentId, ver)}`;
}
function parseToken(t) {
    const p = String(t || '').split('.');
    if (p.length !== 4) return null;
    const [adminId, studentId, ver, sig] = p;
    const expect = sign(adminId, studentId, ver);
    if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
    return { adminId, studentId, ver };
}
async function qrVer(adminId) {
    const { data } = await supabase.from('admincustomers').select('telegramsettings').eq('id', String(adminId)).maybeSingle();
    const s = (data && data.telegramsettings) || {};
    return Number(s.qrVer || 1);
}

async function studentInfo(adminId, studentId) {
    const { data: st } = await supabase.from('students').select('*').eq('id', String(studentId)).maybeSingle();
    if (!st || String(adminOf(st)) !== String(adminId)) return null;
    const today = getTashkentDateStr();
    const wd = weekdayOf(today);
    const [{ data: groups }, { data: lessons }, { data: atts }, { data: teachers }] = await Promise.all([
        supabase.from('groups').select('*').eq('admincustomerid', String(adminId)).limit(1000),
        supabase.from('studentlessons').select('*').eq('studentid', String(studentId)).limit(500),
        supabase.from('attendances').select('*').eq('studentid', String(studentId)).eq('date', today).limit(20),
        supabase.from('teachers').select('id,fullname').eq('admincustomerid', String(adminId)).limit(1000)
    ]);
    const gids = (pick(st, 'groupids', 'groupIds') || []).map(String);
    const myGroups = (groups || []).filter(g =>
        gids.includes(String(rowId(g))) ||
        (Array.isArray(g.students) && g.students.map(String).includes(String(studentId))) ||
        (st.group && g.name === st.group));
    const todayLessons = [];
    for (const g of myGroups) {
        for (const e of parseEntries(g.schedule)) {
            if (dayIndexOf(e) === wd) todayLessons.push({
                group: g.name || '', subject: pick(e, 'subject', 'fan') || g.subject || '',
                startTime: pick(e, 'startTime', 'starttime') || '', endTime: pick(e, 'endTime', 'endtime') || ''
            });
        }
    }
    for (const l of (lessons || [])) {
        if (dayIndexOf(l) === wd) todayLessons.push({
            group: '', subject: pick(l, 'subject', 'fan') || '',
            startTime: pick(l, 'starttime', 'startTime') || '', endTime: pick(l, 'endtime', 'endTime') || ''
        });
    }
    // takrorlarni olib tashlash
    const seen = new Set();
    const uniq = todayLessons.filter(l => { const k = `${l.group}|${l.subject}|${l.startTime}|${l.endTime}`; if (seen.has(k)) return false; seen.add(k); return true; })
        .sort((a, b) => String(a.startTime).localeCompare(String(b.startTime)));
    const teacher = (teachers || []).find(t => String(rowId(t)) === String(pick(st, 'teacherid', 'teacherId')));
    const att = (atts || [])[0] || null;
    return {
        student: {
            id: String(studentId),
            fullName: pick(st, 'fullname', 'fullName') || '',
            group: myGroups.map(g => g.name).filter(Boolean).join(', ') || st.group || '',
            teacher: teacher ? (pick(teacher, 'fullname', 'fullName') || '') : '',
            status: st.status || 'active',
            avatar: pick(st, 'avatar', 'photo', 'image') || ''
        },
        date: today, time: getTashkentTimeStr(),
        hasLessonToday: uniq.length > 0,
        todayLessons: uniq,
        attendance: att ? attStatusOf(att) : null
    };
}

// Admin: o'quvchilar + QR tokenlar
router.get('/students', authAdminCustomer, async (req, res) => {
    try {
        const ver = await qrVer(req.userId);
        const { data, error } = await supabase.from('students')
            .select('id,fullname,group,status,avatar').eq('admincustomerid', String(req.userId)).limit(1000);
        if (error) throw error;
        const list = (data || []).map(s => ({
            id: String(rowId(s)), fullName: pick(s, 'fullname', 'fullName') || '',
            group: s.group || '', status: s.status || 'active', avatar: s.avatar || '',
            token: makeToken(req.userId, rowId(s), ver)
        })).sort((a, b) => a.fullName.localeCompare(b.fullName));
        res.json({ success: true, data: list });
    } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// Admin: barcha QRlarni yangilash (eskilari ishlamaydi)
router.post('/regenerate', authAdminCustomer, async (req, res) => {
    try {
        const { data } = await supabase.from('admincustomers').select('telegramsettings').eq('id', String(req.userId)).maybeSingle();
        const s = (data && data.telegramsettings) || {};
        s.qrVer = Number(s.qrVer || 1) + 1;
        const { error } = await supabase.from('admincustomers')
            .update({ telegramsettings: s, updatedat: new Date().toISOString() }).eq('id', String(req.userId));
        if (error) throw error;
        res.json({ success: true, qrVer: s.qrVer });
    } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// Ommaviy: QR skanerlanganda o'quvchi + bugungi dars (maxfiy ma'lumotsiz)
router.get('/public/:token', async (req, res) => {
    try {
        const p = parseToken(req.params.token);
        if (!p) return res.status(404).json({ success: false, message: 'QR topilmadi yoki eskirgan' });
        if (Number(p.ver) !== await qrVer(p.adminId)) return res.status(404).json({ success: false, message: 'QR yangilangan, yangisini oling' });
        const info = await studentInfo(p.adminId, p.studentId);
        if (!info) return res.status(404).json({ success: false, message: "O'quvchi topilmadi" });
        res.json({ success: true, ...info });
    } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// Admin qurilmasida skaner: davomatni "keldi" deb belgilash
router.post('/checkin/:token', authAdminCustomer, async (req, res) => {
    try {
        const p = parseToken(req.params.token);
        if (!p || String(p.adminId) !== String(req.userId)) return res.status(404).json({ success: false, message: 'QR topilmadi' });
        if (Number(p.ver) !== await qrVer(p.adminId)) return res.status(404).json({ success: false, message: 'QR yangilangan' });
        const info = await studentInfo(p.adminId, p.studentId);
        if (!info) return res.status(404).json({ success: false, message: "O'quvchi topilmadi" });
        if (info.student.status && info.student.status !== 'active') return res.json({ success: true, marked: false, reason: 'inactive', ...info });
        if (!info.hasLessonToday) return res.json({ success: true, marked: false, reason: 'no_lesson', ...info });
        if (info.attendance) return res.json({ success: true, marked: false, reason: 'already', ...info });
        const lock = await findLock(req.userId, info.date, 'students');
        if (lock) return res.json({ success: true, marked: false, reason: 'locked', ...info });
        const payload = {
            id: crypto.randomUUID(), studentid: String(p.studentId), teacherid: null, staffid: null,
            date: info.date, ...attStatusField('present'), type: 'student', reason: 'QR',
            admincustomerid: req.userId, groupid: null,
            createdat: new Date().toISOString(), updatedat: new Date().toISOString()
        };
        await safeAttendanceInsert(payload);
        info.attendance = 'present';
        res.json({ success: true, marked: true, ...info });
    } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

module.exports = router;
