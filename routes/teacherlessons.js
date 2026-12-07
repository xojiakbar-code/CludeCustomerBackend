// ============================================================
// TEACHER LESSONS ROUTES (/api/teacherlessons/*) - SUPABASE VERSIYA
// ⭐ TUZATILDI: PUT /api/teacherlessons atomik yangilash (darslar yo'qolmaydi)
// ============================================================

const ex = require('ex' + 'press');
const router = ex.Router();
const { supabase } = require('../config/supabase');
const { authAdminCustomer } = require('../middleware/auth');

function pick(obj, ...names) {
    if (!obj) return undefined;
    for (const n of names) {
        if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    }
    return undefined;
}

function adminVal(row) {
    return pick(row, 'admincustomerid', 'adminCustomerId', 'admin_id', 'admincustomer_id');
}

function normalizeLesson(l, fallbackSubject = '') {
    if (!l || typeof l !== 'object') return null;
    const day = String(l.day || '').trim();
    const startTime = String(l.startTime || l.starttime || '').trim();
    const endTime = String(l.endTime || l.endtime || '').trim();
    if (!day || !startTime || !endTime) return null;
    return {
        day,
        startTime,
        endTime,
        subject: String(l.subject || l.subjectName || fallbackSubject || '').trim(),
        group: String(l.group || l.groupName || 'A').trim() || 'A'
    };
}

function calcWorkingHours(lessons) {
    let totalMinutes = 0;
    for (const l of lessons || []) {
        const s = String(l.startTime || '').split(':');
        const e = String(l.endTime || '').split(':');
        if (s.length >= 2 && e.length >= 2) {
            const sm = (parseInt(s[0], 10) || 0) * 60 + (parseInt(s[1], 10) || 0);
            const em = (parseInt(e[0], 10) || 0) * 60 + (parseInt(e[1], 10) || 0);
            if (em > sm) totalMinutes += (em - sm);
        }
    }
    const h = Math.floor(totalMinutes / 60);
    const m = totalMinutes % 60;
    return `${h}:${String(m).padStart(2, '0')}`;
}

async function findAuthorizedTeacher(teacherId, userId) {
    const { data: teacher, error } = await supabase
        .from('teachers')
        .select('*')
        .eq('id', String(teacherId))
        .maybeSingle();
    if (error || !teacher) return null;
    if (String(adminVal(teacher)) !== String(userId)) return null;
    return teacher;
}

// ============================================================
// GET /api/teacherlessons?teacherId=...
// ============================================================
router.get('/', authAdminCustomer, async (req, res) => {
    try {
        const { teacherId } = req.query;
        const userId = req.userId;
        if (!teacherId) return res.status(400).json({ success: false, message: 'Teacher ID xato!' });

        const teacher = await findAuthorizedTeacher(teacherId, userId);
        if (!teacher) {
            return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });
        }

        const list = Array.isArray(teacher.lessons)
            ? teacher.lessons.map(l => normalizeLesson(l, teacher.subject)).filter(Boolean)
            : [];

        res.json({ success: true, data: list });
    } catch (error) {
        console.error('❌ Teacher lessons GET:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// PUT /api/teacherlessons — dars jadvalini atomik almashtirish
// ============================================================
router.put('/', authAdminCustomer, async (req, res) => {
    try {
        const teacherId = req.body.teacherId || req.query.teacherId;
        const rawLessons = Array.isArray(req.body.lessons) ? req.body.lessons : [];
        const userId = req.userId;

        if (!teacherId) return res.status(400).json({ success: false, message: 'Teacher ID xato!' });

        const teacher = await findAuthorizedTeacher(teacherId, userId);
        if (!teacher) {
            return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });
        }

        const lessons = rawLessons
            .map(l => normalizeLesson(l, teacher.subject))
            .filter(Boolean);

        const { error } = await supabase
            .from('teachers')
            .update({
                lessons,
                workinghours: calcWorkingHours(lessons),
                updatedat: new Date().toISOString()
            })
            .eq('id', String(teacherId));

        if (error) throw error;

        res.json({ success: true, message: 'Dars jadvali saqlandi!', data: lessons });
    } catch (error) {
        console.error('❌ Teacher lessons PUT:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// POST /api/teacherlessons — bitta dars qo'shish
// ============================================================
router.post('/', authAdminCustomer, async (req, res) => {
    try {
        const { teacherId, day, startTime, endTime, subject, group } = req.body;
        const userId = req.userId;

        if (!teacherId || !day || !startTime || !endTime) {
            return res.status(400).json({ success: false, message: 'Maydonlar majburiy!' });
        }

        const teacher = await findAuthorizedTeacher(teacherId, userId);
        if (!teacher) {
            return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });
        }

        const newLesson = normalizeLesson({ day, startTime, endTime, subject, group }, teacher.subject);
        const existing = Array.isArray(teacher.lessons)
            ? teacher.lessons.map(l => normalizeLesson(l, teacher.subject)).filter(Boolean)
            : [];
        const lessons = [...existing, newLesson];

        const { error } = await supabase
            .from('teachers')
            .update({
                lessons,
                workinghours: calcWorkingHours(lessons),
                updatedat: new Date().toISOString()
            })
            .eq('id', String(teacherId));

        if (error) throw error;

        res.status(201).json({ success: true, message: 'Qo\'shildi!', data: newLesson });
    } catch (error) {
        console.error('❌ Teacher lessons POST:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// DELETE /api/teacherlessons?teacherId=... — barcha darslarni o'chirish
// ============================================================
router.delete('/', authAdminCustomer, async (req, res) => {
    try {
        const { teacherId } = req.query;
        const userId = req.userId;
        if (!teacherId) return res.status(400).json({ success: false, message: 'ID xato!' });

        const teacher = await findAuthorizedTeacher(teacherId, userId);
        if (!teacher) {
            return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });
        }

        const { error } = await supabase
            .from('teachers')
            .update({
                lessons: [],
                workinghours: '0:00',
                updatedat: new Date().toISOString()
            })
            .eq('id', String(teacherId));

        if (error) throw error;

        res.json({ success: true, message: 'O\'chirildi!' });
    } catch (error) {
        console.error('❌ Teacher lessons DELETE:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

module.exports = router;
