// ============================================================
// STUDENTS ROUTES (/api/students/*) - SUPABASE VERSIYA
// ⭐ CRUD + avatar + location + to'lov rejasi va qarzlar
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
const {
    processDueDebts,
    getDebtsSummaryMap,
    applyPaymentToOldestDebts,
    buildPaymentScheduleFields,
    normalizePaymentType
} = require('../services/debtService');

function pick(obj, ...names) {
    if (!obj) return undefined;
    for (const n of names) {
        if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    }
    return undefined;
}

function hasProp(obj, ...names) {
    if (!obj || typeof obj !== 'object') return false;
    return names.some(n => Object.prototype.hasOwnProperty.call(obj, n));
}

function rowId(row) {
    return pick(row, 'id', '_id');
}

function parseMoney(val) {
    if (typeof val === 'number') return isNaN(val) ? 0 : Math.max(0, Math.round(val));
    if (val === undefined || val === null || val === '') return 0;
    const cleaned = String(val).replace(/[^\d.-]/g, '');
    const num = parseFloat(cleaned);
    return isNaN(num) ? 0 : Math.max(0, Math.round(num));
}

function normalizeBirthDate(val) {
    if (val === undefined || val === null) return null;
    const str = String(val).trim();
    if (!str) return null;
    const isoMatch = str.match(/^(\d{4}-\d{2}-\d{2})/);
    if (isoMatch) return isoMatch[1];
    const dmyMatch = str.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
    if (dmyMatch) return `${dmyMatch[3]}-${dmyMatch[2]}-${dmyMatch[1]}`;
    const d = new Date(str);
    if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
    return null;
}

async function safeWriteStudent(mode, payload, id = null) {
    const data = { ...payload };
    for (let i = 0; i < 30; i++) {
        const res = mode === 'insert'
            ? await supabase.from('students').insert(data)
            : await supabase.from('students').update(data).eq('id', String(id));

        if (!res.error) return res;

        const msg = String(res.error.message || '');
        const match = msg.match(/Could not find the '([^']+)' column/);
        if (match && match[1] && hasProp(data, match[1])) {
            console.warn(`⚠️ students jadvalida '${match[1]}' ustuni topilmadi — o'tkazib yuborildi`);
            delete data[match[1]];
            continue;
        }
        throw new Error((mode === 'insert' ? 'Insert' : 'Update') + ' xatosi: ' + msg);
    }
    throw new Error("Students jadvaliga yozib bo'lmadi!");
}

// ============================================================
// ⭐ Taymer tugagan, lekin qarz yozuvi hali yaratilmagan holat
// ============================================================
function studentPrice(s) {
    return parseMoney(pick(s, 'paymentamount', 'paymentAmount'))
        || parseMoney(pick(s, 'monthlypayment', 'monthlyPayment', 'monthly_payment'));
}

function isOverdueWithoutDebt(s, debtInfo) {
    const due = Date.parse(pick(s, 'nextpaymentdate', 'nextPaymentDate') || '');
    return (s.status || 'active') === 'active'
        && studentPrice(s) > 0
        && due <= Date.now()
        && !(debtInfo && debtInfo.unpaidCount > 0);
}

function withOverdueDebt(s, debtInfo) {
    if (!isOverdueWithoutDebt(s, debtInfo)) return debtInfo;
    return { ...debtInfo, unpaidCount: 1, unpaidAmount: studentPrice(s), overdueWithoutDebt: true };
}

function addPeriod(iso, type) {
    const d = new Date(iso);
    if (type === 'daily') {
        d.setUTCDate(d.getUTCDate() + 1);
        return d;
    }
    // Toshkent vaqti bo'yicha +1 oy (31-sana qisqa oyga to'g'rilanadi)
    const offset = 5 * 60 * 60 * 1000;
    const t = new Date(d.getTime() + offset);
    const day = t.getUTCDate();
    t.setUTCDate(1);
    t.setUTCMonth(t.getUTCMonth() + 1);
    const lastDay = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
    t.setUTCDate(Math.min(day, lastDay));
    return new Date(t.getTime() - offset);
}

function outStudent(s, debtInfo = null) {
    if (!s) return null;
    if (debtInfo) debtInfo = withOverdueDebt(s, debtInfo);
    const c = { ...s };
    delete c.password;

    const fullName = pick(s, 'fullname', 'fullName') || '';
    const email = pick(s, 'email', 'mail') || '';
    const phone = pick(s, 'phone') || '';
    const teacherId = pick(s, 'teacherid', 'teacherId');
    const adminCustomerId = pick(s, 'admincustomerid', 'adminCustomerId');
    const birthDate = normalizeBirthDate(pick(s, 'birthdate', 'birthDate', 'birth_date'));
    const monthlyPayment = parseMoney(pick(s, 'monthlypayment', 'monthlyPayment', 'monthly_payment'));
    const pAmount = parseMoney(pick(s, 'paymentamount', 'paymentAmount')) || monthlyPayment;
    const groupIds = pick(s, 'groupids', 'groupIds') || [];
    const extraInfo = pick(s, 'extrainfo', 'extraInfo') || {};
    const totalXP = Number(pick(s, 'totalxp', 'totalXP')) || 0;
    const lessonCount = Number(pick(s, 'lessoncount', 'lessonCount')) || 0;
    const workingHours = pick(s, 'workinghours', 'workingHours') || '0:00';
    const createdAt = pick(s, 'createdat', 'createdAt');
    const updatedAt = pick(s, 'updatedat', 'updatedAt');

    return {
        ...c,
        id: String(rowId(s)),
        _id: String(rowId(s)),
        fullName,
        fullname: fullName,
        email,
        phone,
        teacherId,
        teacherid: teacherId,
        adminCustomerId,
        admincustomerid: adminCustomerId,
        birthDate,
        birthdate: birthDate,
        monthlyPayment,
        monthlypayment: monthlyPayment,
        paymentType: normalizePaymentType(pick(s, 'paymenttype', 'paymentType')),
        paymentAmount: pAmount,
        paymentStartDate: pick(s, 'paymentstartdate', 'paymentStartDate') || null,
        paymentAnchor: pick(s, 'paymentanchor', 'paymentAnchor') || null,
        nextPaymentDate: pick(s, 'nextpaymentdate', 'nextPaymentDate') || null,
        unpaidDebtCount: debtInfo ? (debtInfo.unpaidCount || 0) : (s.unpaidDebtCount || 0),
        unpaidDebtAmount: debtInfo ? (debtInfo.unpaidAmount || 0) : (s.unpaidDebtAmount || 0),
        groupIds,
        groupids: groupIds,
        extraInfo,
        extrainfo: extraInfo,
        totalXP,
        totalxp: totalXP,
        lessonCount,
        lessoncount: lessonCount,
        workingHours,
        workinghours: workingHours,
        createdAt,
        createdat: createdAt,
        updatedAt,
        updatedat: updatedAt
    };
}

async function getStudent(id) {
    const { data, error } = await supabase.from('students').select('*').eq('id', String(id)).maybeSingle();
    if (error) throw error;
    return data ? outStudent(data) : null;
}

async function getStudentRaw(id) {
    const { data, error } = await supabase.from('students').select('*').eq('id', String(id)).maybeSingle();
    if (error) throw error;
    return data || null;
}

async function getTeacherOfStudent(student, userId) {
    const tid = pick(student, 'teacherid', 'teacherId');
    if (!tid) return null;
    const { data } = await supabase.from('teachers').select('*').eq('id', String(tid)).maybeSingle();
    if (!data) return null;
    if (String(pick(data, 'admincustomerid', 'adminCustomerId')) !== String(userId)) return null;
    return data;
}

async function canAccessStudent(student, userId) {
    if (!student) return false;
    const adminId = pick(student, 'admincustomerid', 'adminCustomerId');
    if (adminId && String(adminId) === String(userId)) return true;
    const teacher = await getTeacherOfStudent(student, userId);
    return Boolean(teacher);
}

// ============================================================
// GET /api/students — barcha o'quvchilar + qarzlar
// ============================================================
router.get('/', authAdminCustomer, async (req, res) => {
    try {
        const { search, teacherId, status, group } = req.query;
        const userId = req.userId;

        const syncRes = await processDueDebts({ adminId: userId, entityType: 'student' });

        const [{ data: all, error: sErr }, debtSummary, teachersRes, paysRes] = await Promise.all([
            supabase.from('students').select('*').limit(1000),
            getDebtsSummaryMap(userId, 'student'),
            supabase.from('teachers').select('*').limit(1000),
            supabase.from('payments').select('*').limit(1000)
        ]);
        if (sErr) throw new Error("Students o'qish xatosi: " + sErr.message);

        let overdueCount = 0;
        let overdueAmount = 0;
        let students = (all || [])
            .filter(s => String(pick(s, 'admincustomerid', 'adminCustomerId')) === String(userId))
            .map(s => {
                const sid = String(rowId(s));
                const info = debtSummary.byEntity[`student:${sid}`] || { unpaidCount: 0, unpaidAmount: 0 };
                if (isOverdueWithoutDebt(s, info)) {
                    overdueCount += 1;
                    overdueAmount += studentPrice(s);
                }
                return outStudent(s, info);
            });

        if (teacherId && teacherId !== 'all') {
            students = students.filter(s => String(pick(s, 'teacherid', 'teacherId')) === String(teacherId));
        }
        if (status && status !== 'all') {
            students = students.filter(s => s.status === status);
        }
        if (group && group !== 'all') {
            students = students.filter(s => s.group === group);
        }

        students.sort((a, b) => new Date(pick(b, 'createdat', 'createdAt') || 0) - new Date(pick(a, 'createdat', 'createdAt') || 0));

        if (search) {
            const q = String(search).toLowerCase();
            students = students.filter(s =>
                (pick(s, 'fullname', 'fullName') || '').toLowerCase().includes(q) ||
                (s.email || '').toLowerCase().includes(q)
            );
        }

        const teacherMap = {};
        (teachersRes.data || [])
            .filter(t => String(pick(t, 'admincustomerid', 'adminCustomerId')) === String(userId))
            .forEach(t => { teacherMap[String(rowId(t))] = t; });

        const paidMap = {};
        (paysRes.data || [])
            .filter(p => String(pick(p, 'admincustomerid', 'adminCustomerId')) === String(userId) && p.status === 'paid')
            .forEach(p => {
                const k = String(pick(p, 'studentid', 'studentId'));
                paidMap[k] = (paidMap[k] || 0) + (Number(p.amount) || 0);
            });

        students = students.map(s => {
            const t = teacherMap[String(pick(s, 'teacherid', 'teacherId'))] || {};
            const totalPaid = paidMap[String(rowId(s))] || 0;
            const monthly = parseMoney(pick(s, 'monthlypayment', 'monthlyPayment'));
            return {
                ...s,
                teacherName: pick(t, 'fullname', 'fullName') || "Noma'lum",
                teacherSubject: t.subject || '',
                totalPaid,
                remaining: Math.max(0, monthly - totalPaid),
                dailyPayment: Math.round(monthly / 30),
                yearlyPayment: monthly * 12
            };
        });

        res.json({
            success: true,
            count: students.length,
            totalUnpaidDebtCount: (Number(debtSummary.totalUnpaidCount) || 0) + overdueCount,
            totalUnpaidDebtAmount: (Number(debtSummary.totalUnpaidAmount) || 0) + overdueAmount,
            serverNow: syncRes?.serverNow || new Date().toISOString(),
            debtSyncError: syncRes?.syncError || null,
            data: students
        });
    } catch (error) {
        console.error('❌ Students GET:', error);
        res.status(500).json({
            success: false,
            message: 'Server xatosi: ' + error.message,
            error: error.message,
            serverNow: new Date().toISOString(),
            debtSyncError: error.message || null
        });
    }
});

// ============================================================
// POST /api/students/:id/avatar — avatar yuklash
// ============================================================
router.post('/:id/avatar', authAdminCustomer, uploadLimiter, upload.single('avatar'), async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;

        if (!isR2Configured()) return res.status(503).json({ success: false, message: 'R2 ulanmagan!' });
        if (!id) return res.status(400).json({ success: false, message: 'ID xato!' });
        if (!req.file) return res.status(400).json({ success: false, message: 'Rasm yuklanmadi!' });

        const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/webm'];
        if (!allowedTypes.includes(req.file.mimetype)) {
            return res.status(400).json({ success: false, message: 'Faqat JPEG/PNG/WEBP/GIF/MP4/WEBM!' });
        }

        const student = await getStudent(id);
        if (!student) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        if (!(await canAccessStudent(student, userId))) {
            return res.status(403).json({ success: false, message: "Ruxsat yo'q!" });
        }

        if (student.avatar) {
            const oldKey = extractKeyFromUrl(student.avatar);
            if (oldKey) await deleteFromR2(oldKey);
        }

        const { publicUrl } = await processAndUploadAvatar(req.file.buffer, 'students', id, req.file.mimetype);
        await safeWriteStudent('update', { avatar: publicUrl, updatedat: new Date().toISOString() }, id);
        res.json({ success: true, message: 'Rasm yuklandi!', avatar: publicUrl });
    } catch (error) {
        console.error('❌ Avatar upload:', error);
        res.status(500).json({ success: false, message: 'Rasm yuklanmadi: ' + error.message, error: error.message });
    }
});

// ============================================================
// DELETE /api/students/:id/avatar — avatar o'chirish
// ============================================================
router.delete('/:id/avatar', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        if (!id) return res.status(400).json({ success: false, message: 'ID xato!' });

        const student = await getStudent(id);
        if (!student) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        if (!(await canAccessStudent(student, userId))) {
            return res.status(403).json({ success: false, message: "Ruxsat yo'q!" });
        }

        if (student.avatar) {
            const key = extractKeyFromUrl(student.avatar);
            if (key) await deleteFromR2(key);
        }

        await safeWriteStudent('update', { avatar: null, updatedat: new Date().toISOString() }, id);
        res.json({ success: true, message: "O'chirildi!" });
    } catch (error) {
        console.error('❌ Avatar delete:', error);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message, error: error.message });
    }
});

// ============================================================
// PUT /api/students/:id/location — manzil saqlash
// ============================================================
router.put('/:id/location', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const body = req.body || {};
        const { latitude, longitude, radius } = body;

        if (!id) return res.status(400).json({ success: false, message: 'ID xato!' });
        if (latitude === undefined || longitude === undefined) {
            return res.status(400).json({ success: false, message: 'Majburiy!' });
        }

        const lat = parseFloat(latitude), lng = parseFloat(longitude), rad = parseInt(radius, 10) || 100;
        if (isNaN(lat) || lat < -90 || lat > 90) return res.status(400).json({ success: false, message: 'Kenglik xato!' });
        if (isNaN(lng) || lng < -180 || lng > 180) return res.status(400).json({ success: false, message: 'Uzunlik xato!' });
        if (rad < 10 || rad > 5000) return res.status(400).json({ success: false, message: 'Radius 10-5000!' });

        const student = await getStudent(id);
        if (!student) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        if (!(await canAccessStudent(student, userId))) {
            return res.status(403).json({ success: false, message: "Ruxsat yo'q!" });
        }

        const loc = { latitude: lat, longitude: lng, radius: rad, updatedAt: new Date().toISOString() };
        await safeWriteStudent('update', { location: loc, updatedat: new Date().toISOString() }, id);
        res.json({ success: true, message: 'Saqlandi!', location: { latitude: lat, longitude: lng, radius: rad } });
    } catch (error) {
        console.error('❌ Location PUT:', error);
        res.status(500).json({ success: false, message: 'Xato: ' + error.message, error: error.message });
    }
});

// ============================================================
// GET /api/students/:id — bitta o'quvchi + to'lovlar + qarzlar
// ============================================================
router.get('/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        if (!id) return res.status(400).json({ success: false, message: 'ID xato!' });

        const syncRes = await processDueDebts({ adminId: userId, entityType: 'student', entityId: id });

        const student = await getStudent(id);
        if (!student) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        if (!(await canAccessStudent(student, userId))) {
            return res.status(403).json({ success: false, message: "Ruxsat yo'q!" });
        }

        const [teacher, paysRes, groupsRes, debtSummary] = await Promise.all([
            getTeacherOfStudent(student, userId),
            // Student profilida tarixni olish uchun faqat shu studentning payments yozuvlarini olamiz.
            // Global limit sabab yangi yoki ko'p paymentli studentlarda tarix bo'sh ko'rinishi mumkin edi.
            supabase.from('payments').select('*').eq('studentid', String(id)).limit(1000),
            supabase.from('groups').select('*').limit(1000),
            getDebtsSummaryMap(userId, 'student')
        ]);

        const studentPayments = (paysRes.data || []).filter(p => String(pick(p, 'studentid', 'studentId')) === String(id));
        const paidPayments = studentPayments.filter(p => p.status === 'paid');

        const debtInfo = debtSummary.byEntity[`student:${String(id)}`] || { unpaidCount: 0, unpaidAmount: 0, debts: [] };

        student.totalPaid = paidPayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
        const monthlyPayment = parseMoney(pick(student, 'monthlypayment', 'monthlyPayment'));
        student.remaining = Math.max(0, monthlyPayment - student.totalPaid);
        student.dailyPayment = Math.round(monthlyPayment / 30);
        student.yearlyPayment = monthlyPayment * 12;
        student.teacherName = teacher ? (pick(teacher, 'fullname', 'fullName') || "Noma'lum") : "Noma'lum";

        student.groups = (groupsRes.data || []).filter(g =>
            g.status === 'active' &&
            (Array.isArray(g.students) ? g.students.map(String) : []).includes(String(id))
        );

        const shownDebt = withOverdueDebt(student, debtInfo);
        student.unpaidDebtCount = shownDebt.unpaidCount || 0;
        student.unpaidDebtAmount = shownDebt.unpaidAmount || 0;
        student.overdueWithoutDebt = Boolean(shownDebt.overdueWithoutDebt);
        student.debts = debtInfo.debts || [];
        student.paymentHistory = studentPayments
            .sort((a, b) => new Date(pick(b, 'paidat', 'paidAt', 'createdat', 'createdAt') || 0) - new Date(pick(a, 'paidat', 'paidAt', 'createdat', 'createdAt') || 0))
            .map(p => ({
                ...p,
                id: String(rowId(p)),
                _id: String(rowId(p)),
                paymentMethod: pick(p, 'paymentmethod', 'paymentMethod') || 'cash',
                paidAt: pick(p, 'paidat', 'paidAt') || pick(p, 'createdat', 'createdAt'),
                paymentType: pick(p, 'paymenttype', 'paymentType') || 'student_fee'
            }));

        res.json({
            success: true,
            serverNow: syncRes?.serverNow || new Date().toISOString(),
            debtSyncError: syncRes?.syncError || null,
            data: student
        });
    } catch (error) {
        console.error('❌ Student GET/:id:', error);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message, error: error.message });
    }
});

// ============================================================
// POST /api/students/:id/pay-overdue — muddati o'tgan davrni to'lash
// (qarz yozuvi hali yaratilmagan bo'lsa ham ishlaydi)
// ============================================================
async function insertStudentPayment(payload) {
    const optional = ['teacherid', 'paymentmethod', 'paymenttype', 'note', 'paidat', 'createdat', 'updatedat'];
    const data = { ...payload };
    for (let i = 0; i <= optional.length; i++) {
        const res = await supabase.from('payments').insert(data);
        if (!res.error) return;
        const match = String(res.error.message || '').match(/Could not find the '([^']+)' column/);
        if (match && optional.includes(match[1]) && hasProp(data, match[1])) {
            console.warn(`⚠️ payments jadvalida '${match[1]}' ustuni topilmadi — o'tkazib yuborildi`);
            delete data[match[1]];
            continue;
        }
        throw new Error("To'lovni yozish xatosi: " + res.error.message);
    }
}

router.post('/:id/pay-overdue', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const body = req.body || {};
        const amount = parseMoney(body.amount);
        if (!amount) return res.status(400).json({ success: false, message: "Summani to'g'ri kiriting!" });

        const raw = await getStudentRaw(id);
        if (!raw) return res.status(404).json({ success: false, message: 'Topilmadi!' });
        if (!(await canAccessStudent(raw, userId))) {
            return res.status(403).json({ success: false, message: "Ruxsat yo'q!" });
        }

        await processDueDebts({ adminId: userId, entityType: 'student', entityId: id });
        const summary = await getDebtsSummaryMap(userId, 'student');
        const hadDebt = (summary.byEntity[`student:${String(id)}`]?.unpaidCount || 0) > 0;
        const fresh = await getStudentRaw(id);

        if (!hadDebt) {
            if (!isOverdueWithoutDebt(fresh, null)) {
                return res.status(409).json({ success: false, message: 'Qarz topilmadi, sahifani yangilang!' });
            }
            // Qarz yozuvisiz qisman to'lovni hisobda saqlab bo'lmaydi
            if (amount < studentPrice(fresh)) {
                return res.status(400).json({ success: false, message: `Kamida ${studentPrice(fresh)} so'm to'lang!` });
            }
        }

        const paymentId = crypto.randomUUID();
        const nowIso = new Date().toISOString();
        await insertStudentPayment({
            id: paymentId,
            admincustomerid: String(userId),
            studentid: String(id),
            teacherid: pick(fresh, 'teacherid', 'teacherId') || null,
            amount,
            status: 'paid',
            paymentmethod: body.paymentMethod || 'cash',
            paymenttype: 'student_fee',
            note: body.note ? String(body.note) : '',
            paidat: nowIso,
            createdat: nowIso,
            updatedat: nowIso
        });

        // To'lov yozildi: keyingi qadam xato bersa ham 500 qaytarmaymiz
        let warning = null;
        try {
            if (hadDebt) {
                await applyPaymentToOldestDebts({
                    adminId: userId,
                    entityType: 'student',
                    entityId: id,
                    amount,
                    paymentId,
                    paidAt: nowIso
                });
            } else {
                const next = addPeriod(
                    pick(fresh, 'nextpaymentdate', 'nextPaymentDate'),
                    normalizePaymentType(pick(fresh, 'paymenttype', 'paymentType'))
                );
                await safeWriteStudent('update', { nextpaymentdate: next.toISOString(), updatedat: nowIso }, id);
            }
        } catch (e) {
            console.error('❌ Student pay-overdue (hisoblash):', e);
            warning = "To'lov saqlandi, lekin qarz hisobi yangilanmadi: " + (e.message || e);
        }

        res.status(201).json({ success: true, message: "To'lov saqlandi!", warning });
    } catch (error) {
        console.error('❌ Student pay-overdue:', error);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message, error: error.message });
    }
});

// ============================================================
// POST /api/students — yangi o'quvchi
// ============================================================
router.post('/', authAdminCustomer, async (req, res) => {
    try {
        const userId = req.userId;
        const body = req.body || {};

        const fullName = pick(body, 'fullName', 'fullname');
        const emailRaw = pick(body, 'email', 'mail');
        const phone = pick(body, 'phone');
        const password = body.password;
        const teacherId = pick(body, 'teacherId', 'teacherid');
        const birthDateRaw = pick(body, 'birthDate', 'birthdate', 'birth_date');
        const monthlyRaw = pick(body, 'monthlyPayment', 'monthlypayment', 'monthly_payment', 'monthlyFee');
        const paymentAmountRaw = pick(body, 'paymentAmount', 'paymentamount');
        const paymentType = pick(body, 'paymentType', 'paymenttype');
        const paymentStartDate = pick(body, 'paymentStartDate', 'paymentstartdate');
        const group = body.group;
        const workingHours = pick(body, 'workingHours', 'workinghours');
        const comment = body.comment;
        const extraInfo = pick(body, 'extraInfo', 'extrainfo');

        if (!fullName || !String(fullName).trim() || !teacherId || !password) {
            return res.status(400).json({ success: false, message: 'F.I.SH, Teacher, Parol majburiy!' });
        }

        const { data: teacherRaw, error: tErr } = await supabase.from('teachers').select('*').eq('id', String(teacherId)).maybeSingle();
        if (tErr) throw new Error('Teacher tekshirish xatosi: ' + tErr.message);
        if (!teacherRaw || String(pick(teacherRaw, 'admincustomerid', 'adminCustomerId')) !== String(userId)) {
            return res.status(403).json({ success: false, message: "Ruxsat yo'q!" });
        }
        const teacher = teacherRaw;

        const cleanEmail = emailRaw ? String(emailRaw).toLowerCase().trim() : '';
        if (cleanEmail !== '') {
            const { data: allS } = await supabase.from('students').select('*').limit(1000);
            const existing = (allS || []).find(s =>
                (s.email || '').toLowerCase().trim() === cleanEmail &&
                String(pick(s, 'admincustomerid', 'adminCustomerId')) === String(userId)
            );
            if (existing) return res.status(400).json({ success: false, message: 'Bu email sizda mavjud!' });
        }

        const hashedPassword = await bcrypt.hash(String(password), 10);
        const newId = crypto.randomUUID();
        const nowIso = new Date().toISOString();
        const finalMonthly = parseMoney(paymentAmountRaw !== undefined ? paymentAmountRaw : monthlyRaw);
        const nextStatus = 'active';

        const scheduleFields = buildPaymentScheduleFields({
            paymentType,
            paymentAmount: finalMonthly,
            paymentStartDate,
            existingRow: null,
            nextStatus
        });

        const student = {
            id: newId,
            fullname: String(fullName).trim(),
            email: cleanEmail,
            phone: phone ? String(phone).trim() : '',
            password: hashedPassword,
            birthdate: normalizeBirthDate(birthDateRaw),
            teacherid: String(teacherId),
            admincustomerid: String(userId),
            group: group ? String(group).trim() : 'A',
            totalxp: 0,
            monthlypayment: finalMonthly,
            workinghours: workingHours || '0:00',
            comment: comment ? String(comment) : '',
            extrainfo: {
                address: extraInfo?.address || '',
                fatherName: extraInfo?.fatherName || '',
                fatherPhone: extraInfo?.fatherPhone || '',
                motherName: extraInfo?.motherName || '',
                motherPhone: extraInfo?.motherPhone || '',
                nationality: extraInfo?.nationality || '',
                language: extraInfo?.language || ''
            },
            groupids: [],
            status: nextStatus,
            avatar: null,
            location: null,
            lessoncount: 0,
            ...scheduleFields,
            createdat: nowIso,
            updatedat: nowIso
        };

        await safeWriteStudent('insert', student);

        const tStudents = Array.isArray(teacher.students) ? [...teacher.students] : [];
        if (!tStudents.map(String).includes(newId)) tStudents.push(newId);
        await supabase.from('teachers').update({ students: tStudents }).eq('id', String(teacherId));

        let syncRes = null;
        if (student.nextpaymentdate) {
            syncRes = await processDueDebts({ adminId: userId, entityType: 'student', entityId: newId });
        }

        const [freshRaw, debtSummary] = await Promise.all([
            getStudentRaw(newId),
            getDebtsSummaryMap(userId, 'student')
        ]);
        const debtInfo = debtSummary.byEntity[`student:${String(newId)}`] || { unpaidCount: 0, unpaidAmount: 0 };

        res.status(201).json({
            success: true,
            message: 'Yaratildi!',
            serverNow: syncRes?.serverNow || new Date().toISOString(),
            debtSyncError: syncRes?.syncError || null,
            data: outStudent(freshRaw || student, debtInfo)
        });
    } catch (error) {
        console.error('❌ Student create:', error);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message, error: error.message });
    }
});

// ============================================================
// PUT /api/students/:id — o'quvchini yangilash
// ============================================================
router.put('/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const body = req.body || {};

        if (!id) return res.status(400).json({ success: false, message: 'ID xato!' });
        const rawStudent = await getStudentRaw(id);
        if (!rawStudent) return res.status(404).json({ success: false, message: 'Topilmadi!' });
        const student = outStudent(rawStudent);

        if (!(await canAccessStudent(student, userId))) {
            return res.status(403).json({ success: false, message: "Ruxsat yo'q!" });
        }

        const fullName = pick(body, 'fullName', 'fullname');
        const emailRaw = body.email !== undefined ? body.email : body.mail;
        const phone = body.phone;
        const hasBirthDate = hasProp(body, 'birthDate', 'birthdate', 'birth_date');
        const birthDateRaw = pick(body, 'birthDate', 'birthdate', 'birth_date');
        const hasMonthly = hasProp(body, 'monthlyPayment', 'monthlypayment', 'monthly_payment', 'monthlyFee', 'paymentAmount', 'paymentamount');
        const monthlyRaw = pick(body, 'paymentAmount', 'paymentamount', 'monthlyPayment', 'monthlypayment', 'monthly_payment', 'monthlyFee');
        const paymentType = pick(body, 'paymentType', 'paymenttype');
        const paymentStartDate = pick(body, 'paymentStartDate', 'paymentstartdate');
        const newTeacherId = pick(body, 'teacherId', 'teacherid');
        const group = body.group;
        const status = body.status;
        const workingHours = pick(body, 'workingHours', 'workinghours');
        const comment = body.comment;
        const extraInfo = pick(body, 'extraInfo', 'extrainfo');
        const password = body.password;

        let nextEmail = student.email || '';
        if (emailRaw !== undefined && emailRaw !== null) {
            const cleanedEmail = String(emailRaw).toLowerCase().trim();
            if (cleanedEmail !== '' && cleanedEmail !== (student.email || '').toLowerCase().trim()) {
                const { data: allS } = await supabase.from('students').select('*').limit(1000);
                const existing = (allS || []).find(s =>
                    (s.email || '').toLowerCase().trim() === cleanedEmail &&
                    String(pick(s, 'admincustomerid', 'adminCustomerId')) === String(userId) &&
                    String(rowId(s)) !== String(id)
                );
                if (existing) return res.status(400).json({ success: false, message: 'Email band!' });
            }
            nextEmail = cleanedEmail;
        }

        const oldTeacherId = pick(student, 'teacherid', 'teacherId');
        let resolvedTeacherId = oldTeacherId ? String(oldTeacherId) : '';
        let newTeacherRow = null;

        if (newTeacherId && String(newTeacherId) !== resolvedTeacherId) {
            const { data: tRow } = await supabase.from('teachers').select('*').eq('id', String(newTeacherId)).maybeSingle();
            if (!tRow || String(pick(tRow, 'admincustomerid', 'adminCustomerId')) !== String(userId)) {
                return res.status(403).json({ success: false, message: "Tanlangan o'qituvchiga ruxsat yo'q!" });
            }
            newTeacherRow = tRow;
            resolvedTeacherId = String(newTeacherId);
        }

        const finalMonthly = hasMonthly
            ? parseMoney(monthlyRaw)
            : parseMoney(pick(student, 'monthlypayment', 'monthlyPayment'));
        const nextStatus = status || student.status || 'active';

        const scheduleFields = buildPaymentScheduleFields({
            paymentType,
            paymentAmount: finalMonthly,
            paymentStartDate,
            existingRow: rawStudent,
            nextStatus
        });

        const oldExtra = pick(student, 'extrainfo', 'extraInfo') || {};
        const updateData = {
            fullname: (fullName && String(fullName).trim()) || pick(student, 'fullname', 'fullName'),
            email: nextEmail,
            phone: phone !== undefined && phone !== null ? String(phone).trim() : (student.phone || ''),
            birthdate: hasBirthDate ? normalizeBirthDate(birthDateRaw) : (normalizeBirthDate(pick(student, 'birthdate', 'birthDate')) || null),
            group: group !== undefined && group !== null ? String(group).trim() : (student.group || ''),
            monthlypayment: finalMonthly,
            status: nextStatus,
            workinghours: workingHours || student.workinghours || student.workingHours || '0:00',
            comment: comment !== undefined && comment !== null ? String(comment) : (student.comment || ''),
            extrainfo: {
                address: extraInfo?.address ?? oldExtra.address ?? '',
                fatherName: extraInfo?.fatherName ?? oldExtra.fatherName ?? '',
                fatherPhone: extraInfo?.fatherPhone ?? oldExtra.fatherPhone ?? '',
                motherName: extraInfo?.motherName ?? oldExtra.motherName ?? '',
                motherPhone: extraInfo?.motherPhone ?? oldExtra.motherPhone ?? '',
                nationality: extraInfo?.nationality ?? oldExtra.nationality ?? '',
                language: extraInfo?.language ?? oldExtra.language ?? ''
            },
            ...scheduleFields,
            updatedat: new Date().toISOString()
        };

        if (resolvedTeacherId) {
            updateData.teacherid = resolvedTeacherId;
        }

        if (password && String(password).trim().length >= 6) {
            updateData.password = await bcrypt.hash(String(password).trim(), 10);
        }

        await safeWriteStudent('update', updateData, id);

        if (newTeacherRow) {
            if (oldTeacherId) {
                const { data: oldT } = await supabase.from('teachers').select('*').eq('id', String(oldTeacherId)).maybeSingle();
                if (oldT) {
                    const filtered = (Array.isArray(oldT.students) ? oldT.students : []).filter(sid => String(sid) !== String(id));
                    await supabase.from('teachers').update({ students: filtered }).eq('id', String(oldTeacherId));
                }
            }
            const nextStudents = Array.isArray(newTeacherRow.students) ? [...newTeacherRow.students] : [];
            if (!nextStudents.map(String).includes(String(id))) nextStudents.push(String(id));
            await supabase.from('teachers').update({ students: nextStudents }).eq('id', String(resolvedTeacherId));
        }

        let syncRes = null;
        if (nextStatus === 'active' && (updateData.nextpaymentdate || rawStudent.nextpaymentdate)) {
            syncRes = await processDueDebts({ adminId: userId, entityType: 'student', entityId: id });
        }

        const [freshRaw, debtSummary] = await Promise.all([
            getStudentRaw(id),
            getDebtsSummaryMap(userId, 'student')
        ]);
        const debtInfo = debtSummary.byEntity[`student:${String(id)}`] || { unpaidCount: 0, unpaidAmount: 0 };

        res.json({
            success: true,
            message: 'Yangilandi!',
            serverNow: syncRes?.serverNow || new Date().toISOString(),
            debtSyncError: syncRes?.syncError || null,
            data: outStudent(freshRaw || rawStudent, debtInfo)
        });
    } catch (error) {
        console.error('❌ Student update:', error);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message, error: error.message });
    }
});

// ============================================================
// DELETE /api/students/:id — o'quvchini o'chirish
// ============================================================
router.delete('/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        if (!id) return res.status(400).json({ success: false, message: 'ID xato!' });

        const student = await getStudent(id);
        if (!student) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        if (!(await canAccessStudent(student, userId))) {
            return res.status(403).json({ success: false, message: "Ruxsat yo'q!" });
        }

        const teacher = await getTeacherOfStudent(student, userId);

        if (student.avatar) {
            const key = extractKeyFromUrl(student.avatar);
            if (key) await deleteFromR2(key);
        }

        await supabase.from('debts').delete().eq('entitytype', 'student').eq('entityid', String(id));
        await supabase.from('studentlessons').delete().eq('studentid', String(id));
        await supabase.from('attendances').delete().eq('studentid', String(id));
        await supabase.from('payments').delete().eq('studentid', String(id));
        await supabase.from('students').delete().eq('id', String(id));

        if (teacher) {
            const tStudents = (Array.isArray(teacher.students) ? teacher.students : []).filter(s => String(s) !== String(id));
            await supabase.from('teachers').update({ students: tStudents }).eq('id', String(pick(student, 'teacherid', 'teacherId')));
        }

        const { data: allGroups } = await supabase.from('groups').select('*').limit(1000);
        for (const g of (allGroups || [])) {
            const arr = Array.isArray(g.students) ? g.students : [];
            if (arr.map(String).includes(String(id))) {
                await supabase.from('groups').update({ students: arr.filter(s => String(s) !== String(id)) }).eq('id', String(rowId(g)));
            }
        }

        res.json({ success: true, message: "O'chirildi!" });
    } catch (error) {
        console.error('❌ Student delete:', error);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message, error: error.message });
    }
});

module.exports = router;
