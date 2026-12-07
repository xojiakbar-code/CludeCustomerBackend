// ============================================================
// TEACHER ROUTES (/api/teachers/*) - SUPABASE VERSIYA
// ⭐ CRUD + avatar + location + telegram bot + lessons saqlash
// ============================================================

const ex = require('ex' + 'press');
const router = ex.Router();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { supabase } = require('../config/supabase');
const { authAdminCustomer } = require('../middleware/auth');
const { uploadLimiter } = require('../config/rateLimiters');
const upload = require('../middleware/upload');
const { isR2Configured, deleteFromR2, extractKeyFromUrl } = require('../config/r2');
const { processAndUploadAvatar } = require('../utils/avatarUpload');
const { encryptToken, decryptToken } = require('../utils/tokenHelpers');
const { maskToken } = require('../config/crypto');
const telegramBot = require('../telegram-bot');

// ❗ Admin ustuni variantlari — jadvalda qaysi bo'lsa o'sha ishlaydi
const ADMIN_COLS = ['admincustomerid', 'admin_id', 'admincustomer_id'];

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
function rowId(row) {
    return pick(row, 'id', '_id');
}
function teacherIdOf(row) {
    return pick(row, 'teacherid', 'teacherId', 'teacher_id');
}

function normalizeLessonsArray(rawLessons, fallbackSubject = '') {
    if (!Array.isArray(rawLessons)) return [];
    return rawLessons
        .filter(l => l && l.day && (l.startTime || l.starttime) && (l.endTime || l.endtime))
        .map(l => ({
            day: String(l.day).trim(),
            startTime: String(l.startTime || l.starttime).trim(),
            endTime: String(l.endTime || l.endtime).trim(),
            subject: String(l.subject || l.subjectName || fallbackSubject || '').trim(),
            group: String(l.group || l.groupName || 'A').trim() || 'A'
        }));
}

// Bitta o'qituvchini topish — id + admin bo'yicha, variantlarni sinaydi
async function getTeacher(id, userId) {
    for (const col of ADMIN_COLS) {
        const { data, error } = await supabase.from('teachers').select('*').eq('id', id).eq(col, userId).maybeSingle();
        if (!error && data) return data;
        if (error && error.code !== '42703') break;
    }
    const { data } = await supabase.from('teachers').select('*').eq('id', id).maybeSingle();
    if (data && String(adminVal(data)) === String(userId)) return data;
    return null;
}

// Bazadagi qatorni frontend kutgan ko'rinishga o'tkazadi.
function toClient(row) {
    if (!row) return row;
    const out = {
        ...row,
        _id: String(rowId(row)),
        id: String(rowId(row)),
        fullName: pick(row, 'fullname', 'fullName') || '',
        fullname: pick(row, 'fullname', 'fullName') || '',
        birthDate: pick(row, 'birthdate', 'birthDate') || '',
        workingHours: pick(row, 'workinghours', 'workingHours') || '0:00',
        salaryType: pick(row, 'salarytype', 'salaryType') || 'monthly',
        paymentTiming: pick(row, 'paymenttiming', 'paymentTiming') || 'end',
        workStartDate: pick(row, 'workstartdate', 'workStartDate') || pick(row, 'createdat', 'createdAt') || null,
        createdAt: pick(row, 'createdat', 'createdAt') || null,
        updatedAt: pick(row, 'updatedat', 'updatedAt') || null
    };
    delete out.password;
    if (row.telegram) {
        const { botToken, botPassword, ...safe } = row.telegram;
        if (botToken) {
            let decrypted = null;
            try { decrypted = decryptToken(botToken); } catch (e) {}
            safe.botTokenMasked = decrypted ? maskToken(decrypted) : '***';
        }
        safe.botPasswordSet = !!botPassword;
        out.telegram = safe;
    }
    return out;
}

async function saveTeacher(id, patch) {
    const { error } = await supabase.from('teachers').update({ ...patch, updatedat: new Date().toISOString() }).eq('id', id);
    if (error) throw error;
}

// ============================================================
// GET /api/teachers — barcha o'qituvchilar
// ============================================================
router.get('/', authAdminCustomer, async (req, res) => {
    try {
        const { search, status, includeLessons } = req.query;
        const userId = req.userId;

        const { data: list, error } = await supabase.from('teachers').select('*').limit(500);
        if (error) throw error;

        let teachers = (list || []).filter(t => String(adminVal(t)) === String(userId));
        if (status && status !== 'all') teachers = teachers.filter(t => (t.status || '') === status);

        teachers.sort((a, b) => new Date(pick(b, 'createdat', 'createdAt', 'created_at') || 0) - new Date(pick(a, 'createdat', 'createdAt', 'created_at') || 0));

        if (search) {
            const q = search.toLowerCase();
            teachers = teachers.filter(t =>
                (pick(t, 'fullname', 'fullName') || '').toLowerCase().includes(q) ||
                (t.email || '').toLowerCase().includes(q)
            );
        }

        const { data: allStudents } = await supabase.from('students').select('*').limit(1000);
        const { data: allGroups } = await supabase.from('groups').select('*').limit(1000);
        const { data: allPays } = await supabase.from('payments').select('*').limit(1000);

        for (let t of teachers) {
            const tid = String(rowId(t));
            const students = (allStudents || []).filter(s => String(teacherIdOf(s)) === tid);
            const groups = (allGroups || []).filter(g => String(teacherIdOf(g)) === tid);
            const pays = (allPays || []).filter(p => String(teacherIdOf(p)) === tid && (p.status || '') === 'paid' && (p.paymenttype || p.paymentType) === 'teacher_salary');

            const totalPaid = (pays || []).reduce((s, p) => s + (p.amount || 0), 0);

            t._id = tid;
            t.id = tid;
            t.fullName = pick(t, 'fullname', 'fullName') || '';
            t.fullname = pick(t, 'fullname', 'fullName') || '';
            t.studentCount = students.length;
            t.groupCount = groups.length;
            t.totalPaid = totalPaid;
            t.remaining = Math.max(0, (t.salary || 0) - totalPaid);
            delete t.password;

            if (includeLessons === 'false') {
                delete t.lessons;
            } else {
                t.lessons = Array.isArray(t.lessons) ? t.lessons : [];
            }
        }

        res.json({ success: true, count: teachers.length, data: teachers.map(toClient) });
    } catch (error) {
        console.error('❌ Teachers:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message, data: [] });
    }
});

// ============================================================
// POST /api/teachers/:id/avatar — avatar yuklash
// ============================================================
router.post('/:id/avatar', authAdminCustomer, uploadLimiter, upload.single('avatar'), async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;

        if (!isR2Configured()) return res.status(503).json({ success: false, message: 'R2 ulanmagan!' });
        if (!id) return res.status(400).json({ success: false, message: 'ID xato!' });
        if (!req.file) return res.status(400).json({ success: false, message: 'Rasm yuklanmadi!' });

        const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/webm'];
        if (!allowedTypes.includes(req.file.mimetype)) return res.status(400).json({ success: false, message: 'Faqat JPEG/PNG/WEBP/GIF/MP4/WEBM!' });

        const teacher = await getTeacher(id, userId);
        if (!teacher) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        if (teacher.avatar) {
            const oldKey = extractKeyFromUrl(teacher.avatar);
            if (oldKey) await deleteFromR2(oldKey);
        }

        const { publicUrl } = await processAndUploadAvatar(req.file.buffer, 'teachers', id, req.file.mimetype);
        await saveTeacher(id, { avatar: publicUrl });
        res.json({ success: true, message: 'Rasm yuklandi!', avatar: publicUrl });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Rasm yuklanmadi: ' + error.message });
    }
});

// ============================================================
// DELETE /api/teachers/:id/avatar — avatar o'chirish
// ============================================================
router.delete('/:id/avatar', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const teacher = await getTeacher(id, userId);
        if (!teacher) return res.status(404).json({ success: false, message: 'Topilmadi!' });
        if (teacher.avatar) {
            const key = extractKeyFromUrl(teacher.avatar);
            if (key) await deleteFromR2(key);
        }
        await saveTeacher(id, { avatar: null });
        res.json({ success: true, message: 'Rasm o\'chirildi!' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// PUT /api/teachers/:id/location — manzil saqlash
// ============================================================
router.put('/:id/location', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const { latitude, longitude, radius } = req.body;

        if (!id) return res.status(400).json({ success: false, message: 'ID xato!' });
        if (latitude === undefined || longitude === undefined) return res.status(400).json({ success: false, message: 'Kenglik va uzunlik majburiy!' });

        const lat = parseFloat(latitude), lng = parseFloat(longitude), rad = parseInt(radius, 10) || 100;
        if (isNaN(lat) || lat < -90 || lat > 90) return res.status(400).json({ success: false, message: 'Kenglik xato!' });
        if (isNaN(lng) || lng < -180 || lng > 180) return res.status(400).json({ success: false, message: 'Uzunlik xato!' });
        if (rad < 10 || rad > 5000) return res.status(400).json({ success: false, message: 'Radius 10-5000!' });

        const teacher = await getTeacher(id, userId);
        if (!teacher) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        const loc = { latitude: lat, longitude: lng, radius: rad, updatedat: new Date().toISOString() };
        await saveTeacher(id, { location: loc });
        res.json({ success: true, message: 'Manzil saqlandi!', location: { latitude: lat, longitude: lng, radius: rad } });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Xato: ' + error.message });
    }
});

// ============================================================
// GET /api/teachers/:id — bitta o'qituvchi
// ============================================================
router.get('/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        if (!id) return res.status(400).json({ success: false, message: 'ID xato!' });

        const teacher = await getTeacher(id, userId);
        if (!teacher) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        const { data: allStudents } = await supabase.from('students').select('*').limit(1000);
        const { data: allPayments } = await supabase.from('payments').select('*').limit(1000);
        const { data: allGroups } = await supabase.from('groups').select('*').limit(1000);

        const students = (allStudents || []).filter(s => String(teacherIdOf(s)) === String(id));
        const payments = (allPayments || []).filter(p => String(teacherIdOf(p)) === String(id) && (p.status || '') === 'paid' && (p.paymenttype || p.paymentType) === 'teacher_salary');
        const groups = (allGroups || []).filter(g => String(teacherIdOf(g)) === String(id) && (g.status || '') === 'active');

        students.forEach(s => delete s.password);

        teacher._id = String(rowId(teacher));
        teacher.fullName = pick(teacher, 'fullname', 'fullName') || '';
        teacher.students = students || [];
        teacher.studentCount = students.length;
        teacher.totalPaid = payments.reduce((sum, p) => sum + (p.amount || 0), 0);
        teacher.remaining = Math.max(0, (teacher.salary || 0) - teacher.totalPaid);
        teacher.groups = groups || [];
        teacher.groupCount = groups.length;
        teacher.lessons = Array.isArray(teacher.lessons) ? teacher.lessons : [];
        delete teacher.password;

        res.json({ success: true, data: toClient(teacher) });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// POST /api/teachers — yangi o'qituvchi
// ============================================================
router.post('/', authAdminCustomer, async (req, res) => {
    try {
        const { fullName, email, password, phone, subject, gender, description, birthDate, salary, status, workingHours, lessons, salaryType, paymentTiming, workStartDate } = req.body;
        const userId = req.userId;

        if (!fullName || !email || !password) {
            return res.status(400).json({ success: false, message: 'F.I.SH, Email, Parol majburiy!' });
        }

        const { data: allTeachers } = await supabase.from('teachers').select('*').limit(500);
        const existing = (allTeachers || []).find(t => String(adminVal(t)) === String(userId) && (t.email || '').toLowerCase() === email.toLowerCase().trim());
        if (existing) return res.status(400).json({ success: false, message: 'Bu email sizda mavjud!' });

        const hashedPassword = await bcrypt.hash(password, 10);
        const newId = crypto.randomUUID();
        const normalizedLessons = normalizeLessonsArray(lessons, subject || '');

        const teacher = {
            id: newId,
            fullname: fullName.trim(),
            email: email.toLowerCase().trim(),
            password: hashedPassword,
            phone: phone || '',
            subject: subject || '',
            gender: gender || 'male',
            description: description || '',
            birthdate: birthDate || null,
            salary: Number(salary) || 0,
            salarytype: salaryType === 'daily' ? 'daily' : 'monthly',
            paymenttiming: paymentTiming === 'advance' ? 'advance' : 'end',
            workstartdate: (workStartDate && !isNaN(new Date(workStartDate).getTime())) ? new Date(workStartDate).toISOString() : new Date().toISOString(),
            workinghours: workingHours || '0:00',
            admincustomerid: userId,
            students: [],
            status: status || 'active',
            avatar: null,
            location: null,
            lessons: normalizedLessons,
            telegram: null,
            createdat: new Date().toISOString(),
            updatedat: new Date().toISOString()
        };

        const { error } = await supabase.from('teachers').insert(teacher);
        if (error) throw error;

        res.status(201).json({ success: true, message: 'Yaratildi!', data: toClient(teacher) });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// PUT /api/teachers/:id — o'qituvchini yangilash
// ============================================================
router.put('/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const { fullName, email, phone, subject, gender, description, birthDate, salary, status, password, workingHours, lessons, salaryType, paymentTiming, workStartDate } = req.body;

        if (!id) return res.status(400).json({ success: false, message: 'ID xato!' });
        const teacher = await getTeacher(id, userId);
        if (!teacher) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        if (email && email.toLowerCase().trim() !== teacher.email) {
            const { data: allTeachers } = await supabase.from('teachers').select('*').limit(500);
            const existing = (allTeachers || []).find(t => String(adminVal(t)) === String(userId) && String(rowId(t)) !== String(id) && (t.email || '').toLowerCase() === email.toLowerCase().trim());
            if (existing) return res.status(400).json({ success: false, message: 'Email band!' });
        }

        const updateData = {
            fullname: fullName !== undefined ? (fullName.trim() || pick(teacher, 'fullname', 'fullName')) : pick(teacher, 'fullname', 'fullName'),
            email: email !== undefined ? (email.toLowerCase().trim() || teacher.email) : teacher.email,
            phone: phone !== undefined ? phone : (teacher.phone || ''),
            subject: subject !== undefined ? subject : (teacher.subject || ''),
            gender: gender || teacher.gender || 'male',
            description: description !== undefined ? description : (teacher.description || ''),
            birthdate: birthDate !== undefined ? (birthDate || null) : (pick(teacher, 'birthdate', 'birthDate') || null),
            salary: (salary !== undefined && salary !== null) ? (Number(salary) || 0) : (teacher.salary || 0),
            salarytype: salaryType !== undefined ? (salaryType === 'daily' ? 'daily' : 'monthly') : (pick(teacher, 'salarytype', 'salaryType') || 'monthly'),
            paymenttiming: paymentTiming !== undefined ? (paymentTiming === 'advance' ? 'advance' : 'end') : (pick(teacher, 'paymenttiming', 'paymentTiming') || 'end'),
            workstartdate: workStartDate !== undefined
                ? ((workStartDate && !isNaN(new Date(workStartDate).getTime())) ? new Date(workStartDate).toISOString() : (pick(teacher, 'workstartdate', 'workStartDate') || pick(teacher, 'createdat', 'createdAt') || new Date().toISOString()))
                : (pick(teacher, 'workstartdate', 'workStartDate') || pick(teacher, 'createdat', 'createdAt') || null),
            workinghours: workingHours || pick(teacher, 'workinghours', 'workingHours') || '0:00',
            updatedat: new Date().toISOString()
        };

        if (Array.isArray(lessons)) {
            updateData.lessons = normalizeLessonsArray(lessons, updateData.subject);
        }

        if (password && password.trim().length >= 6) {
            updateData.password = await bcrypt.hash(password.trim(), 10);
        }

        await saveTeacher(id, updateData);
        const { data: updated } = await supabase.from('teachers').select('*').eq('id', id).maybeSingle();
        res.json({ success: true, message: 'Yangilandi!', data: toClient(updated) });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// DELETE /api/teachers/:id — o'qituvchini o'chirish
// ============================================================
router.delete('/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;

        if (!id) return res.status(400).json({ success: false, message: 'ID xato!' });
        const teacher = await getTeacher(id, userId);
        if (!teacher) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        if (teacher.avatar) {
            const key = extractKeyFromUrl(teacher.avatar);
            if (key) await deleteFromR2(key);
        }

        const { data: allStudents } = await supabase.from('students').select('*').limit(1000);
        const students = (allStudents || []).filter(s => String(teacherIdOf(s)) === String(id));
        const studentIds = students.map(s => String(rowId(s)));

        for (let s of students) {
            if (s.avatar) {
                const key = extractKeyFromUrl(s.avatar);
                if (key) await deleteFromR2(key);
            }
        }

        if (studentIds.length > 0) {
            await supabase.from('studentlessons').delete().in('studentid', studentIds);
            await supabase.from('attendances').delete().in('studentid', studentIds);
            await supabase.from('payments').delete().in('studentid', studentIds);
        }

        await supabase.from('students').delete().eq('teacherid', id);
        await supabase.from('attendances').delete().eq('teacherid', id);
        await supabase.from('payments').delete().eq('teacherid', id);

        const { data: allGroups } = await supabase.from('groups').select('*').limit(1000);
        const groups = (allGroups || []).filter(g => String(teacherIdOf(g)) === String(id));
        for (let g of groups) {
            await supabase.from('groups').update({ teacherid: null, teachername: '', updatedat: new Date().toISOString() }).eq('id', String(rowId(g)));
        }

        await supabase.from('teachers').delete().eq('id', id);

        res.json({ success: true, message: 'O\'chirildi!' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// POST /api/teachers/:id/telegram — o'qituvchi bot sozlamalari
// ============================================================
router.post('/:id/telegram', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const { botToken, channelId, botPassword } = req.body;
        const userId = req.userId;

        if (!id) return res.status(400).json({ success: false, message: 'ID xato!' });
        if (!botToken || !channelId || !botPassword) return res.status(400).json({ success: false, message: 'Token, Kanal ID va Parol majburiy!' });
        if (!/^-?\d+$/.test(channelId)) return res.status(400).json({ success: false, message: 'Kanal ID faqat raqamlardan!' });
        if (botPassword.length < 6) return res.status(400).json({ success: false, message: 'Parol kamida 6 ta belgi!' });

        const teacher = await getTeacher(id, userId);
        if (!teacher) return res.status(404).json({ success: false, message: 'O\'qituvchi topilmadi!' });

        const adminCheck = await telegramBot.checkBotIsAdmin(botToken, channelId);
        if (!adminCheck.success) {
            return res.status(400).json({
                success: false,
                message: adminCheck.error,
                action: adminCheck.action,
                botUsername: adminCheck.botUsername
            });
        }

        const baseUrl = process.env.BASE_URL || 'https://cloud-api-lb.xojiakbarxasanboyev28.workers.dev';
        await telegramBot.setupWebhookForBot(botToken, baseUrl);

        const hashedPassword = await bcrypt.hash(botPassword, 10);
        const encryptedToken = encryptToken(botToken);

        const telegramData = {
            ...(teacher.telegram || {}),
            botToken: encryptedToken,
            channelId: channelId,
            botPassword: hashedPassword,
            botUsername: adminCheck.botUsername,
            botName: adminCheck.botName,
            botId: adminCheck.botId,
            channelTitle: adminCheck.channelTitle,
            verified: true,
            webhookSet: true,
            updatedat: new Date().toISOString()
        };

        await saveTeacher(id, { telegram: telegramData });

        res.json({
            success: true,
            message: '✅ O\'qituvchi bot sozlamalari saqlandi!',
            telegram: {
                botUsername: adminCheck.botUsername,
                botName: adminCheck.botName,
                channelId: channelId,
                channelTitle: adminCheck.channelTitle,
                verified: true
            }
        });
    } catch (error) {
        console.error('❌ Teacher telegram xatosi:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

module.exports = router;
