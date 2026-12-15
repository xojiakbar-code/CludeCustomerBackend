// ============================================================
// ATTENDANCES ROUTES (/api/attendances/*) - SUPABASE VERSIYA
// ⭐ CRUD + lock-status + send-to-telegram + unlock
// ============================================================

const ex = require('ex' + 'press');
const router = ex.Router();
const crypto = require('crypto');
const { supabase } = require('../config/supabase');
const { authAdminCustomer } = require('../middleware/auth');
const telegramBot = require('../telegram-bot');
const { resolveGroupBot, GROUP_BOT_ERROR } = require('../utils/groupBot');
const { resolveStaffBot, STAFF_BOT_ERROR } = require('../utils/staffBot');
const { resolveTeacherBot, TEACHER_BOT_ERROR } = require('../utils/teacherBot');
const { personHasScheduleOn, hasScheduleOn } = require('../utils/scheduleGate');
const { ensureAbsenceWarnings, monthKeyOfDate } = require('../utils/absenceWarnings');
const { safeAttendanceInsert, safeAttendanceUpdate, attStatusField, attStatusOf, attTypeOf, normalizeAttendanceRow, primeAttendanceStatusColumn } = require('../utils/safeWrite');
const { findLock, insertLock, deleteLock, lockView, lockCanEdit } = require('../utils/attendanceLocks');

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
function teacherIdOf(row) { return pick(row, 'teacherid', 'teacherId', 'teacher_id'); }
function studentIdOf(row) { return pick(row, 'studentid', 'studentId', 'student_id'); }
function staffIdOf(row) { return pick(row, 'staffid', 'staffId', 'staff_id'); }
function groupIdOf(row) { return pick(row, 'groupid', 'groupId', 'group_id'); }
function lockTypeOf(row) { return pick(row, 'locktype', 'lockType'); }
function tgSettingsOf(user) { return pick(user, 'telegramsettings', 'telegramSettings') || {}; }


// Barcha qatorlarni sahifalab olish (PostgREST 1000 qator cap'ini chetlab o'tish)
async function fetchAllRows(table) {
    const rows = [];
    const pageSize = 1000;
    for (let from = 0; ; from += pageSize) {
        const { data, error } = await supabase.from(table).select('*').range(from, from + pageSize - 1);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < pageSize) break;
    }
    return rows;
}
// Davomat yozish: utils/safeWrite — 'attendance' ustuni jadvalda yo'q
// (jonli PGRST204 xatosi), holat 'status' ustuniga yoziladi; boshqa
// phantom ustunlar alias/tashlash bilan chetlab o'tiladi.
const safeAttInsert = safeAttendanceInsert;
const safeAttUpdate = safeAttendanceUpdate;

// ============================================================
// GET /api/attendances — barcha davomatlar
// ============================================================
router.get('/', authAdminCustomer, async (req, res) => {
    try {
        const { date, studentId, staffId, type, dateFrom, dateTo, teacherId, groupId } = req.query;
        const userId = req.userId;

        // ❗ TUZATILDI: hammasini olib JS da filtrlaymiz
        const [allTeachers, allStudents, allStaff, allAttRows] = await Promise.all([
            fetchAllRows('teachers'), fetchAllRows('students'),
            fetchAllRows('staff'), fetchAllRows('attendances')
        ]);

        const teachers = allTeachers.filter(t => String(adminVal(t)) === String(userId));
        const students = allStudents.filter(s => String(adminVal(s)) === String(userId));
        const staff = allStaff.filter(s => String(adminVal(s)) === String(userId));

        const teacherIds = teachers.map(t => String(rowId(t)));
        const studentIds = students.map(s => String(rowId(s)));
        const staffIds = staff.map(s => String(rowId(s)));

        const teacherMap = {};
        teachers.forEach(t => { teacherMap[String(rowId(t))] = pick(t, 'fullname', 'fullName') || ''; });
        const studentMap = {};
        students.forEach(s => { studentMap[String(rowId(s))] = pick(s, 'fullname', 'fullName') || ''; });
        const staffMap = {};
        staff.forEach(s => { staffMap[String(rowId(s))] = pick(s, 'fullname', 'fullName') || ''; });

        // admin ustuni jadvalda bo'lmasa qator admin'siz yoziladi —
        // unda entity (o'qituvchi/o'quvchi/xodim) shu adminga tegishli
        // bo'lsa qator ham shu adminniki hisoblanadi
        let attendances = allAttRows.filter(a => {
            const av = adminVal(a);
            if (av != null && String(av) !== '') return String(av) === String(userId);
            return teacherIds.includes(String(teacherIdOf(a)))
                || studentIds.includes(String(studentIdOf(a)))
                || staffIds.includes(String(staffIdOf(a)));
        });
        if (date) attendances = attendances.filter(a => String(a.date).split('T')[0] === String(date).split('T')[0]);
        else {
            if (dateFrom) attendances = attendances.filter(a => String(a.date).split('T')[0] >= String(dateFrom).split('T')[0]);
            if (dateTo) attendances = attendances.filter(a => String(a.date).split('T')[0] <= String(dateTo).split('T')[0]);
        }
        if (groupId) attendances = attendances.filter(a => String(groupIdOf(a)) === String(groupId));
        else if (type) attendances = attendances.filter(a => attTypeOf(a) === type);

        attendances.sort((a, b) => {
            const d = new Date(b.date) - new Date(a.date);
            if (d !== 0) return d;
            return new Date(pick(b, 'createdat', 'createdAt') || 0) - new Date(pick(a, 'createdat', 'createdAt') || 0);
        });

        // type / id bo'yicha JS filtri (eski query bilan bir xil)
        if (groupId) {
            // groupId allaqachon filtrlandi
        } else if (type === 'teacher') {
            if (teacherId) attendances = attendances.filter(a => String(teacherIdOf(a)) === String(teacherId));
            else if (studentId) attendances = attendances.filter(a => String(teacherIdOf(a)) === String(studentId));
            else attendances = attendances.filter(a => teacherIds.includes(String(teacherIdOf(a))));
        } else if (type === 'student') {
            if (studentId) attendances = attendances.filter(a => String(studentIdOf(a)) === String(studentId));
            else attendances = attendances.filter(a => studentIds.includes(String(studentIdOf(a))));
        } else if (type === 'staff') {
            const sId = staffId || studentId;
            if (sId) attendances = attendances.filter(a => String(staffIdOf(a)) === String(sId));
            else attendances = attendances.filter(a => staffIds.includes(String(staffIdOf(a))));
        } else if (teacherId) {
            attendances = attendances.filter(a => String(teacherIdOf(a)) === String(teacherId) && attTypeOf(a) === 'teacher');
        } else if (studentId) {
            attendances = attendances.filter(a => String(studentIdOf(a)) === String(studentId));
        } else {
            attendances = attendances.filter(a =>
                teacherIds.includes(String(teacherIdOf(a))) ||
                studentIds.includes(String(studentIdOf(a))) ||
                staffIds.includes(String(staffIdOf(a)))
            );
        }

        // Kamida bitta ID bo'lishi kerak
        attendances = attendances.filter(a => teacherIdOf(a) || studentIdOf(a) || staffIdOf(a));

        primeAttendanceStatusColumn(allAttRows);
        attendances.forEach(att => {
            normalizeAttendanceRow(att);
            const tid = teacherIdOf(att), sid = studentIdOf(att), stid = staffIdOf(att);
            if (tid) att.teacherName = teacherMap[String(tid)] || 'Noma\'lum';
            if (sid) att.studentName = studentMap[String(sid)] || 'Noma\'lum';
            if (stid) att.staffName = staffMap[String(stid)] || 'Noma\'lum';
            att._id = String(rowId(att));
            att.teacherId = tid ? String(tid) : null;
            att.studentId = sid ? String(sid) : null;
            att.staffId = stid ? String(stid) : null;
            att.groupId = groupIdOf(att) ? String(groupIdOf(att)) : null;
        });

        res.json({ success: true, count: attendances.length, data: attendances });
    } catch (error) {
        console.error('❌ Attendance get:', error);
        res.status(500).json({ success: false, count: 0, data: [], message: 'Davomat yuklanmadi: ' + error.message });
    }
});

// ============================================================
// GET /api/attendances/absence-warnings — qoldirish ogohlantirishi
// ?personType=student|teacher|staff&personId=... (profil banneri)
// ============================================================
router.get('/absence-warnings', authAdminCustomer, async (req, res) => {
    try {
        const { personType, personId } = req.query;
        if (!['student', 'teacher', 'staff'].includes(personType) || !personId) {
            return res.status(400).json({ success: false, message: 'personType va personId majburiy!' });
        }
        const warnings = await ensureAbsenceWarnings(req.userId, { personType, personId: String(personId) });
        res.json({ success: true, warning: warnings[0] || null, data: warnings });
    } catch (error) {
        console.error('❌ Absence warnings:', error);
        res.json({ success: true, warning: null, data: [] });
    }
});

// ============================================================
// POST /api/attendances — davomat saqlash (upsert)
// ============================================================
router.post('/', authAdminCustomer, async (req, res) => {
    try {
        const { studentId, staffId, teacherId, date, attendance, type, reason, groupId, scheduleOverride, scheduleGate } = req.body;
        const userId = req.userId;

        const lockType = type === 'student' ? 'students' : (type === 'teacher' ? 'teachers' : 'staff');

        const lock = await findLock(userId, date, lockType, groupId || undefined);

        if (lock) {
            return res.status(403).json({
                success: false,
                message: lockCanEdit(lock)
                    ? 'Bu kun uchun davomat yuborilgan va muzlatilgan. Tahrirlash uchun avval Tahrirlash tugmasini bosing.'
                    : 'Keyingi dars vaqti o\'tgan. Davomat to\'liq muzlagan, tahrirlash mumkin emas!',
                locked: true,
                editExpired: !lockCanEdit(lock),
                action: 'unlock_first',
                lock: lockView(lock)
            });
        }

        let entityId = null;
        if (type === 'teacher') entityId = teacherId || studentId;
        else if (type === 'staff') entityId = staffId || studentId;
        else if (type === 'student') entityId = studentId;

        if (!entityId || !date || !attendance) {
            return res.status(400).json({ success: false, message: 'Majburiy maydonlar!' });
        }

        if (!['present', 'absent', 'absent_reason'].includes(attendance)) {
            return res.status(400).json({ success: false, message: 'Noto\'g\'ri attendance!' });
        }

        if (attendance === 'absent_reason' && (!reason || reason.trim() === '')) {
            return res.status(400).json({ success: false, message: 'Sabab yozilishi kerak!' });
        }

        const reasonText = (attendance === 'absent_reason' && reason) ? reason.trim() : '';
        let saved = null;
        let wasUpserted = false;

        if (type === 'teacher') {
            const { data: allTeachers } = await supabase.from('teachers').select('*').limit(1000);
            const teacher = (allTeachers || []).find(t => String(rowId(t)) === String(entityId) && String(adminVal(t)) === String(userId));
            if (!teacher) return res.status(403).json({ success: false, message: 'O\'qituvchi topilmadi!' });
            if (teacher.status === 'frozen' || teacher.status === 'inactive') {
                return res.status(403).json({ success: false, message: 'Muzlatilgan uchun davomat belgilash mumkin emas!' });
            }
            if (scheduleGate && !scheduleOverride && !personHasScheduleOn(teacher, 'teacher', date)) {
                return res.status(403).json({ success: false, scheduleLocked: true, message: 'Bugun dars kuni emas. Davomat qilish uchun avval qulfni oching.' });
            }

            const allAtt = await fetchAllRows('attendances');
            const ex = allAtt.find(a => String(teacherIdOf(a)) === String(entityId) && String(a.date).split('T')[0] === String(date).split('T')[0] && attTypeOf(a) === 'teacher');
            if (ex) {
                await safeAttUpdate(rowId(ex), { ...attStatusField(attendance), reason: reasonText, updatedat: new Date().toISOString() });
                saved = { ...ex, attendance, status: attendance, reason: reasonText };
            } else {
                const payload = {
                    id: crypto.randomUUID(),
                    teacherid: String(entityId), studentid: null, staffid: null,
                    date, ...attStatusField(attendance), type: 'teacher', reason: reasonText,
                    admincustomerid: userId, groupid: null,
                    createdat: new Date().toISOString(), updatedat: new Date().toISOString()
                };
                await safeAttInsert(payload);
                saved = { ...payload, attendance, status: attendance };
                wasUpserted = true;
            }
        } else if (type === 'staff') {
            const { data: allStaff } = await supabase.from('staff').select('*').limit(1000);
            const staff = (allStaff || []).find(s => String(rowId(s)) === String(entityId) && String(adminVal(s)) === String(userId));
            if (!staff) return res.status(403).json({ success: false, message: 'Xodim topilmadi!' });
            if (staff.status === 'frozen' || staff.status === 'inactive') {
                return res.status(403).json({ success: false, message: 'Muzlatilgan uchun davomat belgilash mumkin emas!' });
            }
            if (scheduleGate && !scheduleOverride && !personHasScheduleOn(staff, 'staff', date)) {
                return res.status(403).json({ success: false, scheduleLocked: true, message: 'Bugun ish kuni emas. Davomat qilish uchun avval qulfni oching.' });
            }

            const allAtt = await fetchAllRows('attendances');
            const ex = allAtt.find(a => String(staffIdOf(a)) === String(entityId) && String(a.date).split('T')[0] === String(date).split('T')[0] && attTypeOf(a) === 'staff');
            if (ex) {
                await safeAttUpdate(rowId(ex), { ...attStatusField(attendance), reason: reasonText, updatedat: new Date().toISOString() });
                saved = { ...ex, attendance, status: attendance, reason: reasonText };
            } else {
                const payload = {
                    id: crypto.randomUUID(),
                    staffid: String(entityId), teacherid: null, studentid: null,
                    date, ...attStatusField(attendance), type: 'staff', reason: reasonText,
                    admincustomerid: userId, groupid: null,
                    createdat: new Date().toISOString(), updatedat: new Date().toISOString()
                };
                await safeAttInsert(payload);
                saved = { ...payload, attendance, status: attendance };
                wasUpserted = true;
            }
        } else if (type === 'student') {
            const { data: allStudents } = await supabase.from('students').select('*').limit(1000);
            const student = (allStudents || []).find(s => String(rowId(s)) === String(entityId));
            if (!student) return res.status(404).json({ success: false, message: 'O\'quvchi topilmadi!' });

            const { data: allTeachers } = await supabase.from('teachers').select('*').limit(1000);
            const teacher = (allTeachers || []).find(t => String(rowId(t)) === String(teacherIdOf(student)) && String(adminVal(t)) === String(userId));
            if (!teacher) return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });
            if (student.status === 'frozen' || student.status === 'inactive') {
                return res.status(403).json({ success: false, message: 'Muzlatilgan uchun davomat belgilash mumkin emas!' });
            }

            const groupObjId = groupId || null;
            if (scheduleGate && !scheduleOverride && groupObjId) {
                const { data: allGroups } = await supabase.from('groups').select('*').limit(1000);
                const grp = (allGroups || []).find(g => String(rowId(g)) === String(groupObjId));
                if (grp && !hasScheduleOn(grp.schedule, date)) {
                    return res.status(403).json({ success: false, scheduleLocked: true, message: 'Bugun dars kuni emas. Davomat qilish uchun avval qulfni oching.' });
                }
            }

            const allAtt = await fetchAllRows('attendances');
            const exList = allAtt.filter(a => String(studentIdOf(a)) === String(entityId) && String(a.date).split('T')[0] === String(date).split('T')[0] && attTypeOf(a) === 'student' && String(groupIdOf(a) || '') === String(groupObjId || ''));
            const ex = exList[0];

            // Duplikatlarni tozalash (eski logika)
            if (exList.length > 1) {
                const idsToDelete = exList.slice(1).map(d => String(rowId(d)));
                await supabase.from('attendances').delete().in('id', idsToDelete);
            }

            if (ex) {
                await safeAttUpdate(rowId(ex), {
                    teacherid: teacherIdOf(student), ...attStatusField(attendance), reason: reasonText, groupid: groupObjId,
                    updatedat: new Date().toISOString()
                });
                saved = { ...ex, teacherid: teacherIdOf(student), attendance, status: attendance, reason: reasonText, groupid: groupObjId };
            } else {
                const payload = {
                    id: crypto.randomUUID(),
                    studentid: String(entityId),
                    teacherid: teacherIdOf(student) || null,
                    staffid: null,
                    groupid: groupObjId,
                    date, ...attStatusField(attendance), type: 'student', reason: reasonText,
                    admincustomerid: userId,
                    createdat: new Date().toISOString(), updatedat: new Date().toISOString()
                };
                await safeAttInsert(payload);
                saved = { ...payload, attendance, status: attendance };
                wasUpserted = true;
            }
        } else {
            return res.status(400).json({ success: false, message: 'Noto\'g\'ri type!' });
        }

        ensureAbsenceWarnings(userId, { personType: type, personId: String(entityId), monthKey: monthKeyOfDate(date) || undefined }).catch(() => {});

        res.json({
            success: true,
            message: 'Davomat saqlandi!',
            data: saved,
            upserted: wasUpserted,
            scheduleOverride: !!scheduleOverride
        });
    } catch (error) {
        console.error('❌ Attendance create:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// GET /api/attendances/lock-status — lock holati
// ============================================================
router.get('/lock-status', authAdminCustomer, async (req, res) => {
    try {
        const { date, lockType = 'students' } = req.query;
        const userId = req.userId;

        if (!date) return res.status(400).json({ success: false, message: 'Sana majburiy!' });
        if (!['students', 'staff', 'teachers'].includes(lockType)) return res.status(400).json({ success: false, message: 'Noto\'g\'ri lockType!' });

        const lock = await findLock(userId, date, lockType, req.query.groupId || undefined);

        res.json({
            success: true,
            locked: !!lock,
            lock: lockView(lock)
        });
    } catch (error) {
        console.error('❌ Lock status:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!' });
    }
});

// ============================================================
// POST /api/attendances/send-to-telegram — Telegramga yuborish
// ============================================================
router.post('/send-to-telegram', authAdminCustomer, async (req, res) => {
    try {
        const { date, lockType = 'students' } = req.body;
        const userId = req.userId;

        console.log(`📤 send-to-telegram: user=${userId}, date=${date}, lockType=${lockType}`);

        if (!date) return res.status(400).json({ success: false, message: 'Sana majburiy!' });
        if (!['students', 'staff', 'teachers'].includes(lockType)) return res.status(400).json({ success: false, message: 'Noto\'g\'ri lockType!' });

        const existingLock = await findLock(userId, date, lockType, req.body.groupId || undefined);

        if (existingLock) {
            return res.status(400).json({ success: false, message: 'Bu kun allaqachon yuborilgan va muzlatilgan.', locked: true, lock: lockView(existingLock) });
        }

        const { data: allUsers } = await supabase.from('admincustomers').select('*').limit(500);
        const user = (allUsers || []).find(u => String(rowId(u)) === String(userId));
        const tgSettings = tgSettingsOf(user);
        const schoolName = pick(user, 'schoolname', 'schoolName') || '';

        // QAT'IY AJRATISH: xodimlar FAQAT xodimlar boti, o'qituvchilar
        // FAQAT o'qituvchilar boti, o'quvchilar FAQAT guruh boti.
        let botToken, channelId;
        if (lockType === 'staff') {
            const staffBot = resolveStaffBot(user);
            if (!staffBot) return res.status(400).json({ success: false, message: STAFF_BOT_ERROR, action: 'setup_staff_telegram' });
            botToken = staffBot.token; channelId = staffBot.channelId;
        } else if (lockType === 'teachers') {
            const teacherBot = resolveTeacherBot(user);
            if (!teacherBot) return res.status(400).json({ success: false, message: TEACHER_BOT_ERROR, action: 'setup_teacher_telegram' });
            botToken = teacherBot.token; channelId = teacherBot.channelId;
        } else {
            const groupBot = await resolveGroupBot(supabase, userId);
            if (!groupBot) return res.status(400).json({ success: false, message: GROUP_BOT_ERROR, action: 'setup_group_telegram' });
            botToken = groupBot.token; channelId = groupBot.channelId;
        }

        const [teachersRes, studentsRes, staffRes] = await Promise.all([
            supabase.from('teachers').select('*').limit(1000),
            supabase.from('students').select('*').limit(1000),
            supabase.from('staff').select('*').limit(1000)
        ]);

        const teachers = (teachersRes.data || []).filter(t => String(adminVal(t)) === String(userId));
        const students = (studentsRes.data || []).filter(s => String(adminVal(s)) === String(userId));
        const staff = (staffRes.data || []).filter(s => String(adminVal(s)) === String(userId));

        const teacherMap = {};
        teachers.forEach(t => { teacherMap[String(rowId(t))] = { fullName: pick(t, 'fullname', 'fullName'), phone: t.phone, status: t.status }; });
        const studentMap = {};
        students.forEach(s => { studentMap[String(rowId(s))] = { fullName: pick(s, 'fullname', 'fullName'), phone: s.phone, status: s.status }; });
        const staffMap = {};
        staff.forEach(s => { staffMap[String(rowId(s))] = { fullName: pick(s, 'fullname', 'fullName'), phone: s.phone, status: s.status }; });

        // Davomatlarni olish
        const allAtt = await fetchAllRows('attendances');
        let attendances = [];
        if (lockType === 'students') {
            attendances = allAtt.filter(a => String(a.date).split('T')[0] === String(date).split('T')[0] && attTypeOf(a) === 'student' && students.map(s => String(rowId(s))).includes(String(studentIdOf(a))));
        } else {
            const wantType = lockType === 'teachers' ? 'teacher' : 'staff';
            attendances = allAtt.filter(a => String(a.date).split('T')[0] === String(date).split('T')[0] && attTypeOf(a) === wantType && (
                wantType === 'teacher'
                    ? teachers.map(t => String(rowId(t))).includes(String(teacherIdOf(a)))
                    : staff.map(s => String(rowId(s))).includes(String(staffIdOf(a)))
            ));
        }

        const uniqueAttendances = [];
        const seen = new Set();
        attendances.forEach(att => {
            let key = '';
            const attT = attTypeOf(att);
            if (attT === 'student' && studentIdOf(att)) key = `student_${studentIdOf(att)}`;
            else if (attT === 'staff' && staffIdOf(att)) key = `staff_${staffIdOf(att)}`;
            else if (teacherIdOf(att)) key = `teacher_${teacherIdOf(att)}`;
            if (key && !seen.has(key)) {
                seen.add(key);
                uniqueAttendances.push(att);
            }
        });

        const teacherAtt = [];
        const studentAtt = [];
        const staffAtt = [];

        uniqueAttendances.forEach(att => {
            const attT = attTypeOf(att);
            if (attT === 'teacher' && teacherIdOf(att) && teacherMap[String(teacherIdOf(att))]) {
                const info = teacherMap[String(teacherIdOf(att))];
                if (info.status !== 'frozen' && info.status !== 'inactive') {
                    teacherAtt.push({ fullName: info.fullName, phone: info.phone, attendance: attStatusOf(att), reason: att.reason || '' });
                }
            }
            if (attT === 'student' && studentIdOf(att) && studentMap[String(studentIdOf(att))]) {
                const info = studentMap[String(studentIdOf(att))];
                if (info.status !== 'frozen' && info.status !== 'inactive') {
                    studentAtt.push({ fullName: info.fullName, phone: info.phone, attendance: attStatusOf(att), reason: att.reason || '' });
                }
            }
            if (attT === 'staff' && staffIdOf(att) && staffMap[String(staffIdOf(att))]) {
                const info = staffMap[String(staffIdOf(att))];
                if (info.status !== 'frozen' && info.status !== 'inactive') {
                    staffAtt.push({ fullName: info.fullName, phone: info.phone, attendance: attStatusOf(att), reason: att.reason || '' });
                }
            }
        });

        const finalTeachers = lockType === 'teachers' ? teacherAtt : [];
        const finalStudents = lockType === 'students' ? studentAtt : [];
        const finalStaff = lockType === 'staff' ? staffAtt : [];

        const allAtt2 = [...finalTeachers, ...finalStudents, ...finalStaff];
        const stats = {
            total: allAtt2.length,
            present: allAtt2.filter(a => a.attendance === 'present').length,
            reason: allAtt2.filter(a => a.attendance === 'absent_reason').length,
            absent: allAtt2.filter(a => a.attendance === 'absent').length
        };

        if (stats.total === 0) {
            return res.status(400).json({ success: false, message: 'Bu kunda hech kim belgilanmagan!' });
        }

        const groupResult = channelId
            ? await telegramBot.sendAttendanceToChannel({
                token: botToken,
                channelId: channelId,
                date, teachers: finalTeachers, students: finalStudents, staff: finalStaff, stats,
                schoolName: schoolName
            })
            : { success: false, error: 'Kanal ID sozlanmagan (ixtiyoriy)' };

        const { data: allTgUsers, error: tgUsersErr } = await supabase.from('telegramusers').select('*').limit(1000);
        if (tgUsersErr) console.error('❌ telegramusers o\'qish xatosi:', tgUsersErr.message);
        const telegramUsers = (allTgUsers || []).filter(u => String(adminVal(u)) === String(userId) && pick(u, 'isactive', 'isActive') === true);

        const personalResult = await telegramBot.sendPersonalAttendances({
            token: botToken, date,
            teachers: finalTeachers, students: finalStudents, staff: finalStaff,
            schoolName: schoolName, telegramUsers: telegramUsers || []
        });

        if (!groupResult.success && personalResult.sent === 0) {
            // Hech narsa yetib bormadi — muzlatmaymiz, aniq xato qaytaramiz
            return res.status(502).json({
                success: false,
                message: 'Telegramga xabar yetib bormadi. ' + (channelId
                    ? ('Kanal xatosi: ' + (groupResult.error || 'noma\'lum') + '. Bot kanalda admin ekanligini tekshiring.')
                    : 'Kanal ID kiritilmagan va botga ulangan foydalanuvchi topilmadi. Sozlamalarda Kanal ID qo\'shing yoki foydalanuvchilar botga /start bosib telefon raqamini yuborsin.'),
                group: { success: false, error: groupResult.error },
                personal: { sent: 0, failed: personalResult.failed, skipped: personalResult.skipped }
            });
        }

        const lockData = {
            id: crypto.randomUUID(),
            admincustomerid: userId,
            date: date,
            locktype: lockType,
            lockedat: new Date().toISOString(),
            lockedby: userId,
            telegrammessageid: groupResult.success ? groupResult.messageId : null,
            telegramchatid: groupResult.success ? groupResult.chatId : null,
            personalmessages: personalResult.messages || [],
            sentat: new Date().toISOString(),
            snapshot: {
                teachers: finalTeachers, students: finalStudents, staff: finalStaff, stats,
                personalStats: { sent: personalResult.sent, failed: personalResult.failed, skipped: personalResult.skipped }
            },
            createdat: new Date().toISOString()
        };

        let lockSaved = true;
        let savedLock = lockData;
        try {
            const inserted = await insertLock(lockData);
            if (inserted && inserted.lock) savedLock = inserted.lock;
        } catch (lockErr) {
            // Telegram allaqachon yuborilgan — 500 qaytarish qayta yuborishga
            // olib keladi; xatoni javobda ochiq ko'rsatamiz.
            lockSaved = false;
            console.error('❌ Attendance lock saqlanmadi:', lockErr.message);
        }

        if (!groupResult.success || personalResult.failed > 0) {
            const { error: notifErr } = await supabase.from('notifications').insert({
                id: crypto.randomUUID(),
                admincustomerid: userId,
                title: '⚠ Telegram xabarlar',
                message: `Kanal: ${groupResult.success ? '✅' : '❌ (' + (groupResult.error || '') + ')'}, Shaxsiy: ✅ ${personalResult.sent} / ❌ ${personalResult.failed}`,
                type: 'warning', isread: false,
                createdat: new Date().toISOString()
            });
            if (notifErr) console.error('❌ Bildirishnoma yozilmadi:', notifErr.message);
        }

        ensureAbsenceWarnings(userId, { monthKey: monthKeyOfDate(date) || undefined, force: true }).catch(() => {});

        res.json({
            success: true,
            message: 'Davomat yuborildi va muzlatildi! Tahrirlash keyingi darsgacha mumkin.',
            lock: lockView({ ...savedLock, telegrammessageid: groupResult.messageId }),
            lockSaved,
            stats,
            group: { success: groupResult.success, error: groupResult.error },
            personal: { sent: personalResult.sent, failed: personalResult.failed, total: allAtt2.length }
        });

    } catch (error) {
        console.error('❌ Send to telegram:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// POST /api/attendances/unlock — muzlatishdan ochish
// ============================================================
router.post('/unlock', authAdminCustomer, async (req, res) => {
    try {
        const { date, lockType = 'students', groupId } = req.body;
        const userId = req.userId;

        if (!date) return res.status(400).json({ success: false, message: 'Sana majburiy!' });
        if (!['students', 'staff', 'teachers'].includes(lockType)) return res.status(400).json({ success: false, message: 'Noto\'g\'ri lockType!' });

        const lock = await findLock(userId, date, lockType, groupId || undefined);

        if (!lock) return res.status(404).json({ success: false, message: 'Bu kun uchun lock topilmadi!' });

        if (!lockCanEdit(lock)) {
            return res.status(403).json({
                success: false,
                message: 'Keyingi dars vaqti o\'tgan. Davomat to\'liq muzlagan, endi tahrirlash mumkin emas!',
                locked: true,
                editExpired: true,
                lock: lockView(lock)
            });
        }

        const { data: allUsers } = await supabase.from('admincustomers').select('*').limit(500);
        const user = (allUsers || []).find(u => String(rowId(u)) === String(userId));
        // QAT'IY AJRATISH: xodim xabarini xodimlar boti, o'qituvchi
        // xabarini o'qituvchilar boti, o'quvchi xabarini guruh boti o'chiradi.
        let botToken = null;
        if (lockType === 'staff') {
            const staffBot = resolveStaffBot(user);
            botToken = staffBot ? staffBot.token : null;
        } else if (lockType === 'teachers') {
            const teacherBot = resolveTeacherBot(user);
            botToken = teacherBot ? teacherBot.token : null;
        } else {
            const groupBot = (groupId ? await resolveGroupBot(supabase, userId, { groupId }) : null) || await resolveGroupBot(supabase, userId);
            botToken = groupBot ? groupBot.token : null;
        }

        let groupDeleted = false;
        let personalDeleted = 0;
        let personalFailed = 0;
        let alreadyDeleted = 0;
        let blockedCount = 0;

        const msgId = pick(lock, 'telegrammessageid', 'telegramMessageId');
        const chatId = pick(lock, 'telegramchatid', 'telegramChatId');
        const personalMsgs = pick(lock, 'personalmessages', 'personalMessages') || [];

        if (msgId && chatId && botToken) {
            try {
                const deleteResult = await telegramBot.deleteMessage(botToken, chatId, msgId);
                groupDeleted = deleteResult.success;
            } catch (err) {
                console.error('Guruh xabar o\'chirish:', err.message);
            }
        }

        if (personalMsgs && Array.isArray(personalMsgs) && personalMsgs.length > 0 && botToken) {
            const personalResult = await telegramBot.deleteMultipleMessages(botToken, personalMsgs);
            personalDeleted = personalResult.deleted;
            personalFailed = personalResult.failed;
            alreadyDeleted = personalResult.alreadyDeleted;
            blockedCount = personalResult.blocked;
        }

        await deleteLock(lock);

        let message = '✅ Tahrirlash uchun ochildi.';
        const details = [];
        if (groupDeleted) details.push('Guruh xabar o\'chirildi');
        if (personalDeleted > 0) details.push(`${personalDeleted} ta shaxsiy xabar o'chirildi`);
        if (alreadyDeleted > 0) details.push(`${alreadyDeleted} ta allaqachon o'chirilgan`);
        if (personalFailed > 0) details.push(`${personalFailed} ta o'chirilmadi`);
        if (blockedCount > 0) details.push(`${blockedCount} ta bot bloklangan`);
        if (details.length > 0) message = '✅ Tahrirlash uchun ochildi. ' + details.join(', ') + '.';

        res.json({
            success: true,
            message,
            groupMessageDeleted: groupDeleted,
            personalMessagesDeleted: personalDeleted,
            personalMessagesFailed: personalFailed,
            personalMessagesAlreadyDeleted: alreadyDeleted,
            personalMessagesBlocked: blockedCount,
            teacherMessageDeleted: groupDeleted,
            telegramMessageDeleted: groupDeleted
        });
    } catch (error) {
        console.error('❌ Unlock:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!' });
    }
});

module.exports = router;
