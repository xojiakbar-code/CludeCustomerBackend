// ============================================================
// TEACHER PANEL ROUTES (/api/teacher-panel/*) - SUPABASE VERSIYA
// ⭐ Alohida autentifikatsiya (telefon + parol)
// ============================================================

const ex = require('ex' + 'press');
const router = ex.Router();
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { supabase } = require('../config/supabase');
const telegramBot = require('../telegram-bot');
const { escapeMd } = require('../utils/misc');
const { getTashkentDateStr } = require('../utils/timeHelpers');
const { safeAttendanceInsert, safeAttendanceUpdate, attStatusField, attStatusOf, primeAttendanceStatusColumn } = require('../utils/safeWrite');

function pick(obj, ...names) {
    if (!obj) return undefined;
    for (const n of names) {
        if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    }
    return undefined;
}
function rowId(row) { return pick(row, 'id', '_id'); }
function outTeacher(t) {
    if (!t) return null;
    return {
        ...t,
        id: String(rowId(t)),
        _id: String(rowId(t)),
        fullName: pick(t, 'fullname', 'fullName') || '',
        fullname: pick(t, 'fullname', 'fullName') || '',
        adminCustomerId: pick(t, 'admincustomerid', 'adminCustomerId'),
        admincustomerid: pick(t, 'admincustomerid', 'adminCustomerId'),
        botPassword: pick(t, 'botpassword', 'botPassword'),
        botpassword: pick(t, 'botpassword', 'botPassword')
    };
}
async function findTeacherById(id) {
    const { data } = await supabase.from('teachers').select('*').eq('id', String(id)).maybeSingle();
    return outTeacher(data);
}
async function findTeacherByPhone(phone) {
    const { data } = await supabase.from('teachers').select('*').limit(1000);
    const found = (data || []).find(t => t.phone === phone);
    return outTeacher(found);
}
async function findStudentById(id) {
    const { data } = await supabase.from('students').select('*').eq('id', String(id)).maybeSingle();
    if (!data) return null;
    return {
        ...data,
        id: String(rowId(data)), _id: String(rowId(data)),
        fullName: pick(data, 'fullname', 'fullName') || '',
        fullname: pick(data, 'fullname', 'fullName') || '',
        teacherId: pick(data, 'teacherid', 'teacherId'),
        teacherid: pick(data, 'teacherid', 'teacherId'),
        adminCustomerId: pick(data, 'admincustomerid', 'adminCustomerId'),
        admincustomerid: pick(data, 'admincustomerid', 'adminCustomerId')
    };
}
async function findGroupById(id) {
    const { data } = await supabase.from('groups').select('*').eq('id', String(id)).maybeSingle();
    if (!data) return null;
    return { ...data, id: String(rowId(data)), _id: String(rowId(data)), teacherId: pick(data, 'teacherid', 'teacherId'), teacherid: pick(data, 'teacherid', 'teacherId') };
}
async function findAdminById(id) {
    if (!id) return null;
    const { data } = await supabase.from('admincustomers').select('*').eq('id', String(id)).maybeSingle();
    if (!data) return null;
    return { ...data, telegramSettings: pick(data, 'telegramsettings', 'telegramSettings') || {}, telegramsettings: pick(data, 'telegramsettings', 'telegramSettings') || {} };
}
async function findTelegramUser(linkedId, userType) {
    const { data } = await supabase.from('telegramusers').select('*').limit(1000);
    return (data || []).find(t => String(pick(t, 'linkedentityid', 'linkedEntityId')) === String(linkedId) && pick(t, 'usertype', 'userType') === userType && (pick(t, 'isactive', 'isActive') === true || pick(t, 'isactive', 'isActive') === 1)) || null;
}

// ============================================================
// TEACHER PANEL AUTH MIDDLEWARE (ichki)
// ============================================================
function teacherPanelAuth(req, res, next) {
    const authHeader = req.header('Authorization')?.replace('Bearer ', '');
    if (!authHeader) return res.status(401).json({ success: false, message: 'Token topilmadi!' });

    let decoded;
    try {
        decoded = jwt.verify(authHeader, process.env.JWT_SECRET);
    } catch (error) {
        return res.status(401).json({ success: false, message: 'Token yaroqsiz!' });
    }

    if (decoded.role !== 'teacher_panel') {
        return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });
    }

    req.teacherId = decoded.id;
    req.teacherDecoded = decoded;
    next();
}

// Yordamchi: guruh o'quvchilarini olish
async function getGroupStudents(group) {
    const ids = (group.students || []).map(String);
    if (!ids.length) return [];
    const { data } = await supabase.from('students').select('*').limit(1000);
    return (data || []).filter(s => ids.includes(String(rowId(s))) && s.status === 'active').map(s => ({
        _id: String(rowId(s)), id: String(rowId(s)),
        fullName: pick(s, 'fullname', 'fullName') || '', fullname: pick(s, 'fullname', 'fullName') || '',
        phone: s.phone, avatar: s.avatar, status: s.status
    }));
}

// ============================================================
// POST /api/teacher-panel/login
// ============================================================
router.post('/login', async (req, res) => {
    try {
        const { phone, password } = req.body;

        if (!phone || !password) return res.status(400).json({ success: false, message: 'Telefon va parol majburiy!' });

        const normalizedPhone = telegramBot.normalizePhone(phone);

        const teacher = await findTeacherByPhone(normalizedPhone);
        if (!teacher) return res.status(401).json({ success: false, message: 'Telefon topilmadi!' });

        const botPass = pick(teacher, 'botpassword', 'botPassword');
        if (!botPass || String(botPass).trim() !== String(password).trim()) {
            return res.status(401).json({ success: false, message: 'Parol noto\'g\'ri!' });
        }

        const { data: allGroups } = await supabase.from('groups').select('*').limit(1000);
        const groups = (allGroups || []).filter(g => String(pick(g, 'teacherid', 'teacherId')) === String(rowId(teacher)) && g.status === 'active');

        const groupsWithStudents = await Promise.all(groups.map(async (g) => {
            const students = await getGroupStudents(g);
            return {
                _id: String(rowId(g)), id: String(rowId(g)),
                name: g.name,
                description: g.description,
                schedule: g.schedule,
                studentCount: students.length,
                students: students
            };
        }));

        const token = jwt.sign(
            {
                id: String(rowId(teacher)),
                phone: teacher.phone,
                fullName: pick(teacher, 'fullname', 'fullName'),
                role: 'teacher_panel',
                adminCustomerId: pick(teacher, 'admincustomerid', 'adminCustomerId')
            },
            process.env.JWT_SECRET,
            { expiresIn: '7d' }
        );

        const safeTeacher = { ...teacher };
        delete safeTeacher.password;
        delete safeTeacher.botPassword;
        delete safeTeacher.botpassword;

        res.json({
            success: true,
            message: 'Muvaffaqiyatli kirdingiz!',
            token,
            teacher: {
                _id: String(rowId(teacher)), id: String(rowId(teacher)),
                fullName: pick(teacher, 'fullname', 'fullName'),
                phone: teacher.phone,
                subject: teacher.subject,
                avatar: teacher.avatar,
                adminCustomerId: pick(teacher, 'admincustomerid', 'adminCustomerId')
            },
            groups: groupsWithStudents
        });
    } catch (error) {
        console.error('❌ Teacher panel login:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// GET /api/teacher-panel/my-groups
// ============================================================
router.get('/my-groups', teacherPanelAuth, async (req, res) => {
    try {
        const { data: allGroups } = await supabase.from('groups').select('*').limit(1000);
        const groups = (allGroups || []).filter(g => String(pick(g, 'teacherid', 'teacherId')) === String(req.teacherId) && g.status === 'active');

        const groupsWithStudents = await Promise.all(groups.map(async (g) => {
            const students = await getGroupStudents(g);
            return {
                _id: String(rowId(g)), id: String(rowId(g)),
                name: g.name,
                description: g.description,
                schedule: g.schedule,
                studentCount: students.length,
                students: students
            };
        }));

        res.json({ success: true, count: groupsWithStudents.length, data: groupsWithStudents });
    } catch (error) {
        console.error('❌ My groups:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// GET /api/teacher-panel/groups/:groupId/stats
// ============================================================
router.get('/groups/:groupId/stats', teacherPanelAuth, async (req, res) => {
    try {
        const { groupId } = req.params;
        if (!groupId) return res.status(400).json({ success: false, message: 'ID xato!' });

        const group = await findGroupById(groupId);
        if (!group || String(pick(group, 'teacherid', 'teacherId')) !== String(req.teacherId)) {
            return res.status(404).json({ success: false, message: 'Guruh topilmadi!' });
        }

        const today = getTashkentDateStr();
        const ids = (group.students || []).map(String);
        const { data: allAtt } = await supabase.from('attendances').select('*').limit(1000);
        primeAttendanceStatusColumn(allAtt);
        const attendances = ids.length ? (allAtt || []).filter(a => ids.includes(String(pick(a, 'studentid', 'studentId'))) && a.date === today) : [];

        const stats = {
            total: (group.students || []).length,
            present: attendances.filter(a => attStatusOf(a) === 'present').length,
            absent: attendances.filter(a => attStatusOf(a) === 'absent').length,
            absent_reason: attendances.filter(a => attStatusOf(a) === 'absent_reason').length,
            notMarked: (group.students || []).length - attendances.length
        };

        res.json({ success: true, data: stats });
    } catch (error) {
        console.error('❌ Teacher stats:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// POST /api/teacher-panel/attendance — o'quvchi davomati
// ============================================================
router.post('/attendance', teacherPanelAuth, async (req, res) => {
    try {
        const { studentId, groupId, attendance, reason, date } = req.body;

        if (!studentId || !attendance || !date) {
            return res.status(400).json({ success: false, message: 'Majburiy maydonlar!' });
        }

        const student = await findStudentById(studentId);
        if (!student) return res.status(404).json({ success: false, message: 'O\'quvchi topilmadi!' });

        if (String(pick(student, 'teacherid', 'teacherId')) !== String(req.teacherId)) {
            return res.status(403).json({ success: false, message: 'Bu o\'quvchi sizniki emas!' });
        }

        if (student.status === 'frozen' || student.status === 'inactive') {
            return res.status(403).json({ success: false, message: 'Muzlatilgan uchun davomat belgilash mumkin emas!' });
        }

        const updateData = {
            studentid: String(studentId),
            teacherid: pick(student, 'teacherid', 'teacherId'),
            staffid: null,
            date, ...attStatusField(attendance), type: 'student',
            reason: (attendance === 'absent_reason' && reason) ? reason.trim() : '',
            admincustomerid: pick(student, 'admincustomerid', 'adminCustomerId'),
            updatedat: new Date().toISOString()
        };

        if (groupId) updateData.groupid = String(groupId);

        // Upsert: avval bor-yo'qligini tekshiramiz
        const { data: allAtt } = await supabase.from('attendances').select('*').limit(1000);
        const existing = (allAtt || []).find(a => String(pick(a, 'studentid', 'studentId')) === String(studentId) && a.date === date && a.type === 'student' && (!groupId || String(pick(a, 'groupid', 'groupId')) === String(groupId)));

        if (existing) {
            await safeAttendanceUpdate(rowId(existing), updateData);
        } else {
            await safeAttendanceInsert({ id: crypto.randomUUID(), ...updateData, createdat: new Date().toISOString() });
        }

        const telegramUser = await findTelegramUser(String(studentId), 'student');

        if (telegramUser) {
            const admin = await findAdminById(pick(student, 'admincustomerid', 'adminCustomerId'));

            let botToken = null;
            if (groupId) {
                const group = await findGroupById(groupId);
                if (group?.telegram?.botToken && group?.telegram?.verified) {
                    botToken = group.telegram.botToken;
                }
            }
            if (!botToken) {
                botToken = admin?.telegramSettings?.botToken || admin?.telegramsettings?.botToken;
            }

            if (botToken) {
                const bot = telegramBot.getBot(botToken);
                if (bot) {
                    try {
                        const statusEmojis = { present: '✅', absent: '❌', absent_reason: '⚠' };
                        const statusLabels = { present: 'Keldi', absent: 'Kelmadi', absent_reason: 'Sababli' };

                        const msg =
                            `${statusEmojis[attendance] || '⏳'} *Davomat xabari*\n\n` +
                            `📚 *Fan:* ${escapeMd(groupId ? 'Sizning guruhingiz' : 'Dars')}\n` +
                            `👤 *O'quvchi:* ${escapeMd(pick(student, 'fullname', 'fullName'))}\n` +
                            `📅 *Sana:* ${escapeMd(date)}\n` +
                            `🎯 *Holat:* ${statusLabels[attendance] || attendance}\n` +
                            (reason ? `📝 *Sabab:* _${escapeMd(reason)}_\n` : '') +
                            `\n_${new Date().toLocaleString('uz-UZ', { timeZone: 'Asia/Tashkent' })}_`;

                        const tgId = pick(telegramUser, 'telegramid', 'telegramId');
                        await telegramBot.safeSend(bot, tgId, msg);
                    } catch (err) {
                        console.error('❌ Bot xabar:', err.message);
                    }
                }
            }
        }

        res.json({
            success: true,
            message: 'Davomat saqlandi va o\'quvchiga xabar yuborildi!',
            data: { studentId, attendance, reason, date, telegramSent: !!telegramUser }
        });
    } catch (error) {
        console.error('❌ Teacher panel attendance:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// POST /api/teacher-panel/groups/:groupId/send-all
// ============================================================
router.post('/groups/:groupId/send-all', teacherPanelAuth, async (req, res) => {
    try {
        const { groupId } = req.params;
        const { date } = req.body;

        if (!groupId) return res.status(400).json({ success: false, message: 'ID xato!' });

        const group = await findGroupById(groupId);
        if (!group || String(pick(group, 'teacherid', 'teacherId')) !== String(req.teacherId)) {
            return res.status(404).json({ success: false, message: 'Guruh topilmadi!' });
        }

        const targetDate = date || getTashkentDateStr();
        const ids = (group.students || []).map(String);
        const { data: allAtt } = await supabase.from('attendances').select('*').limit(1000);
        const attendances = ids.length ? (allAtt || []).filter(a => ids.includes(String(pick(a, 'studentid', 'studentId'))) && a.date === targetDate && a.type === 'student') : [];

        const { data: allTg } = await supabase.from('telegramusers').select('*').limit(1000);
        const telegramUsers = ids.length ? (allTg || []).filter(t => ids.includes(String(pick(t, 'linkedentityid', 'linkedEntityId'))) && pick(t, 'usertype', 'userType') === 'student' && (pick(t, 'isactive', 'isActive') === true || pick(t, 'isactive', 'isActive') === 1)) : [];

        const admin = await findAdminById(req.teacherDecoded.adminCustomerId || req.teacherDecoded.admincustomerid);

        let botToken = null;
        if (group?.telegram?.botToken && group?.telegram?.verified) {
            botToken = group.telegram.botToken;
        } else {
            botToken = admin?.telegramSettings?.botToken || admin?.telegramsettings?.botToken;
        }

        let sent = 0, failed = 0, skipped = 0;

        if (botToken) {
            const bot = telegramBot.getBot(botToken);
            if (bot) {
                for (const studentId of (group.students || [])) {
                    const student = await findStudentById(String(studentId));

                    if (!student || student.status === 'frozen' || student.status === 'inactive') {
                        skipped++;
                        continue;
                    }

                    const att = attendances.find(a => String(pick(a, 'studentid', 'studentId')) === String(studentId));
                    if (!att) {
                        skipped++;
                        continue;
                    }

                    const telegramUser = telegramUsers.find(t => String(pick(t, 'linkedentityid', 'linkedEntityId')) === String(studentId));
                    if (!telegramUser) {
                        skipped++;
                        continue;
                    }

                    try {
                        const statusEmojis = { present: '✅', absent: '❌', absent_reason: '⚠' };
                        const statusLabels = { present: 'Keldi', absent: 'Kelmadi', absent_reason: 'Sababli' };

                        const msg =
                            `${statusEmojis[attStatusOf(att)] || '⏳'} *Davomat xabari*\n\n` +
                            `📚 *Guruh:* ${escapeMd(group.name)}\n` +
                            `📅 *Sana:* ${escapeMd(targetDate)}\n` +
                            `🎯 *Holat:* ${statusLabels[attStatusOf(att)] || attStatusOf(att)}\n` +
                            (att.reason ? `📝 *Sabab:* _${escapeMd(att.reason)}_\n` : '');

                        await bot.sendMessage(pick(telegramUser, 'telegramid', 'telegramId'), msg, { parse_mode: 'MarkdownV2' });
                        sent++;
                        await new Promise(r => setTimeout(r, 100));
                    } catch (err) {
                        failed++;
                        console.error(`❌ ${pick(student, 'fullname', 'fullName')}:`, err.message);
                    }
                }
            }
        }

        const stats = {
            total: (group.students || []).length,
            present: attendances.filter(a => attStatusOf(a) === 'present').length,
            absent: attendances.filter(a => attStatusOf(a) === 'absent').length,
            absent_reason: attendances.filter(a => attStatusOf(a) === 'absent_reason').length
        };

        res.json({
            success: true,
            message: `Xabar yuborildi: ✅ ${sent}, ❌ ${failed}, ⏭ ${skipped}`,
            stats,
            sent, failed, skipped
        });
    } catch (error) {
        console.error('❌ Send all:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// POST /api/teacher-panel/self-attendance — o'z davomati
// ============================================================
router.post('/self-attendance', teacherPanelAuth, async (req, res) => {
    try {
        const { attendance, reason, date } = req.body;

        if (!attendance || !date) return res.status(400).json({ success: false, message: 'Majburiy maydonlar!' });

        const teacher = await findTeacherById(req.teacherId);
        if (!teacher) return res.status(404).json({ success: false, message: 'O\'qituvchi topilmadi!' });

        if (teacher.status === 'frozen' || teacher.status === 'inactive') {
            return res.status(403).json({ success: false, message: 'Muzlatilgan uchun davomat belgilash mumkin emas!' });
        }

        const updateData = {
            teacherid: String(rowId(teacher)),
            studentid: null,
            staffid: null,
            date, ...attStatusField(attendance), type: 'teacher',
            reason: (attendance === 'absent_reason' && reason) ? reason.trim() : '',
            admincustomerid: pick(teacher, 'admincustomerid', 'adminCustomerId'),
            updatedat: new Date().toISOString()
        };

        const { data: allAtt } = await supabase.from('attendances').select('*').limit(1000);
        const existing = (allAtt || []).find(a => String(pick(a, 'teacherid', 'teacherId')) === String(rowId(teacher)) && a.date === date && a.type === 'teacher');
        if (existing) {
            await safeAttendanceUpdate(rowId(existing), updateData);
        } else {
            await safeAttendanceInsert({ id: crypto.randomUUID(), ...updateData, createdat: new Date().toISOString() });
        }

        const telegramUser = await findTelegramUser(String(rowId(teacher)), 'teacher');

        if (telegramUser) {
            const admin = await findAdminById(pick(teacher, 'admincustomerid', 'adminCustomerId'));
            const botToken = admin?.telegramSettings?.botToken || admin?.telegramsettings?.botToken;

            if (botToken) {
                const bot = telegramBot.getBot(botToken);
                if (bot) {
                    try {
                        const statusEmojis = { present: '✅', absent: '❌', absent_reason: '⚠' };
                        const statusLabels = { present: 'Keldim', absent: 'Kelmadim', absent_reason: 'Sababli' };

                        const msg =
                            `${statusEmojis[attendance] || '⏳'} *Sizning davomatingiz*\n\n` +
                            `👤 *O'qituvchi:* ${escapeMd(pick(teacher, 'fullname', 'fullName'))}\n` +
                            `📅 *Sana:* ${escapeMd(date)}\n` +
                            `🎯 *Holat:* ${statusLabels[attendance] || attendance}\n` +
                            (reason ? `📝 *Sabab:* _${escapeMd(reason)}_\n` : '');

                        await bot.sendMessage(pick(telegramUser, 'telegramid', 'telegramId'), msg, { parse_mode: 'MarkdownV2' });
                    } catch (err) {
                        console.error('❌ Self attendance bot:', err.message);
                    }
                }
            }
        }

        res.json({ success: true, message: 'Davomat saqlandi!', telegramSent: !!telegramUser });
    } catch (error) {
        console.error('❌ Self attendance:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

module.exports = router;
