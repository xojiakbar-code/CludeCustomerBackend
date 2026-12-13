// ============================================================
// TEACHER ROUTES (/api/teachers/*) - SUPABASE VERSIYA
// ⭐ CRUD + avatar + location + telegram bot + lessons + to'lov rejasi va qarzlar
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
const {
    processDueDebts,
    getDebtsSummaryMap,
    applyPaymentToOldestDebts,
    buildPaymentScheduleFields,
    normalizePaymentType
} = require('../services/debtService');

const ADMIN_COLS = ['admincustomerid', 'admin_id', 'admincustomer_id'];
const OPTIONAL_TEACHER_COLS = new Set([
    'paymenttype', 'paymentamount', 'paymentstartdate', 'paymentanchor', 'nextpaymentdate'
]);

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

function extractMissingColumn(error) {
    if (!error) return null;
    const msg = `${error.message || ''} ${error.details || ''} ${error.hint || ''}`;
    const m1 = msg.match(/Could not find the '([^']+)' column/i);
    if (m1 && m1[1]) return m1[1];
    const m2 = msg.match(/column "([^"]+)" of relation/i);
    if (m2 && m2[1]) return m2[1];
    return null;
}

async function safeWriteTeacher(mode, payload, id = null) {
    const data = { ...payload };
    for (let i = 0; i <= OPTIONAL_TEACHER_COLS.size + 1; i++) {
        const res = mode === 'insert'
            ? await supabase.from('teachers').insert(data)
            : await supabase.from('teachers').update(data).eq('id', String(id));
        if (!res.error) return res;

        const missingCol = extractMissingColumn(res.error);
        if (missingCol && OPTIONAL_TEACHER_COLS.has(missingCol.toLowerCase())) {
            const key = Object.keys(data).find(k => k.toLowerCase() === missingCol.toLowerCase());
            if (key) {
                delete data[key];
                continue;
            }
        }
        throw res.error;
    }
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

// ⭐ Taymer tugagan, lekin qarz yozuvi hali yaratilmagan holat
function teacherPrice(row) {
    return Number(pick(row, 'paymentamount', 'paymentAmount')) || Number(row.salary || 0);
}

function isOverdueWithoutDebt(row, debtInfo) {
    const due = Date.parse(pick(row, 'nextpaymentdate', 'nextPaymentDate') || '');
    return (row.status || 'active') === 'active'
        && teacherPrice(row) > 0
        && due <= Date.now()
        && !(debtInfo && debtInfo.unpaidCount > 0);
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

function toClient(row, debtInfo = null) {
    if (!row) return row;
    const pAmount = teacherPrice(row);
    if (debtInfo && isOverdueWithoutDebt(row, debtInfo)) {
        debtInfo = { ...debtInfo, unpaidCount: 1, unpaidAmount: pAmount };
    }
    const out = {
        ...row,
        _id: String(rowId(row)),
        id: String(rowId(row)),
        fullName: pick(row, 'fullname', 'fullName') || '',
        fullname: pick(row, 'fullname', 'fullName') || '',
        birthDate: pick(row, 'birthdate', 'birthDate') || '',
        workingHours: pick(row, 'workinghours', 'workingHours') || '0:00',
        paymentType: normalizePaymentType(pick(row, 'paymenttype', 'paymentType')),
        paymentAmount: pAmount,
        paymentStartDate: pick(row, 'paymentstartdate', 'paymentStartDate') || null,
        paymentAnchor: pick(row, 'paymentanchor', 'paymentAnchor') || null,
        nextPaymentDate: pick(row, 'nextpaymentdate', 'nextPaymentDate') || null,
        unpaidDebtCount: debtInfo ? (debtInfo.unpaidCount || 0) : (row.unpaidDebtCount || 0),
        unpaidDebtAmount: debtInfo ? (debtInfo.unpaidAmount || 0) : (row.unpaidDebtAmount || 0),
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
    await safeWriteTeacher('update', { ...patch, updatedat: new Date().toISOString() }, id);
}

// ============================================================
// GET /api/teachers — barcha o'qituvchilar + qarzlar
// ============================================================
router.get('/', authAdminCustomer, async (req, res) => {
    try {
        const { search, status, includeLessons } = req.query;
        const userId = req.userId;

        const syncRes = await processDueDebts({ adminId: userId, entityType: 'teacher' });

        const [{ data: list, error }, debtSummary, studentsRes, groupsRes, paysRes] = await Promise.all([
            supabase.from('teachers').select('*').limit(500),
            getDebtsSummaryMap(userId, 'teacher'),
            supabase.from('students').select('*').limit(1000),
            supabase.from('groups').select('*').limit(1000),
            supabase.from('payments').select('*').limit(1000)
        ]);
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

        const allStudents = studentsRes.data || [];
        const allGroups = groupsRes.data || [];
        const allPays = paysRes.data || [];
        let overdueCount = 0;
        let overdueAmount = 0;

        const mapped = teachers.map(t => {
            const tid = String(rowId(t));
            const students = allStudents.filter(s => String(teacherIdOf(s)) === tid);
            const groups = allGroups.filter(g => String(teacherIdOf(g)) === tid);
            const pays = allPays.filter(p =>
                String(teacherIdOf(p)) === tid &&
                (p.status || '') === 'paid' &&
                pick(p, 'paymenttype', 'paymentType') === 'teacher_salary'
            );

            const totalPaid = pays.reduce((s, p) => s + (Number(p.amount) || 0), 0);
            const debtInfo = debtSummary.byEntity[`teacher:${tid}`] || { unpaidCount: 0, unpaidAmount: 0 };

            const enriched = {
                ...t,
                _id: tid,
                id: tid,
                studentCount: students.length,
                groupCount: groups.length,
                totalPaid,
                remaining: Math.max(0, (Number(t.salary) || 0) - totalPaid)
            };

            if (includeLessons === 'false') {
                delete enriched.lessons;
            } else {
                enriched.lessons = Array.isArray(t.lessons) ? t.lessons : [];
            }

            if (isOverdueWithoutDebt(enriched, debtInfo)) {
                overdueCount += 1;
                overdueAmount += teacherPrice(enriched);
            }

            return toClient(enriched, debtInfo);
        });

        res.json({
            success: true,
            count: mapped.length,
            totalUnpaidDebtCount: (Number(debtSummary.totalUnpaidCount) || 0) + overdueCount,
            totalUnpaidDebtAmount: (Number(debtSummary.totalUnpaidAmount) || 0) + overdueAmount,
            serverNow: syncRes?.serverNow || new Date().toISOString(),
            debtSyncError: syncRes?.syncError || null,
            data: mapped
        });
    } catch (error) {
        console.error('❌ Teachers:', error);
        res.status(500).json({
            success: false,
            message: 'Server xatosi!',
            error: error.message,
            serverNow: new Date().toISOString(),
            debtSyncError: error.message || null,
            data: []
        });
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
        res.json({ success: true, message: "Rasm o'chirildi!" });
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
// GET /api/teachers/:id — bitta o'qituvchi + to'lovlar + qarzlar
// ============================================================
router.get('/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        if (!id) return res.status(400).json({ success: false, message: 'ID xato!' });

        const syncRes = await processDueDebts({ adminId: userId, entityType: 'teacher', entityId: id });

        const teacher = await getTeacher(id, userId);
        if (!teacher) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        const [studentsRes, paymentsRes, groupsRes, debtSummary] = await Promise.all([
            supabase.from('students').select('*').limit(1000),
            supabase.from('payments').select('*').eq('teacherid', String(id)).limit(1000),
            supabase.from('groups').select('*').limit(1000),
            getDebtsSummaryMap(userId, 'teacher')
        ]);

        const students = (studentsRes.data || []).filter(s => String(teacherIdOf(s)) === String(id));
        const allTeacherPayments = (paymentsRes.data || []).filter(p => String(teacherIdOf(p)) === String(id));
        const salaryPayments = allTeacherPayments.filter(p => pick(p, 'paymenttype', 'paymentType') === 'teacher_salary');
        const paidSalaryPayments = salaryPayments.filter(p => (p.status || '') === 'paid');
        const groups = (groupsRes.data || []).filter(g => String(teacherIdOf(g)) === String(id) && (g.status || '') === 'active');

        students.forEach(s => delete s.password);

        const debtInfo = debtSummary.byEntity[`teacher:${String(id)}`] || { unpaidCount: 0, unpaidAmount: 0, debts: [] };
        const totalPaid = paidSalaryPayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

        const enriched = {
            ...teacher,
            _id: String(rowId(teacher)),
            students: students || [],
            studentCount: students.length,
            totalPaid,
            remaining: Math.max(0, (Number(teacher.salary) || 0) - totalPaid),
            groups: groups || [],
            groupCount: groups.length,
            lessons: Array.isArray(teacher.lessons) ? teacher.lessons : [],
            salaryPayments: salaryPayments.map(p => ({
                ...p,
                id: String(rowId(p)),
                _id: String(rowId(p)),
                paymentMethod: pick(p, 'paymentmethod', 'paymentMethod') || 'cash',
                paidAt: pick(p, 'paidat', 'paidAt') || pick(p, 'createdat', 'createdAt'),
                paymentType: pick(p, 'paymenttype', 'paymentType')
            })),
            debts: debtInfo.debts
        };

        res.json({
            success: true,
            serverNow: syncRes?.serverNow || new Date().toISOString(),
            debtSyncError: syncRes?.syncError || null,
            data: toClient(enriched, debtInfo)
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// POST /api/teachers/:id/payments — maosh to'lash (staff bilan bir xil)
// To'lov tarixga yoziladi, so'ng eng eski qarz yopiladi
// ============================================================
async function insertSalaryPayment(payload) {
    const optional = ['month', 'paymentmethod', 'note', 'paidat', 'createdat', 'updatedat'];
    const data = { ...payload };
    for (let i = 0; i <= optional.length; i++) {
        const res = await supabase.from('payments').insert(data);
        if (!res.error) return;
        const missing = extractMissingColumn(res.error);
        if (missing && optional.includes(missing) && data[missing] !== undefined) {
            console.warn(`⚠️ payments jadvalida '${missing}' ustuni topilmadi — o'tkazib yuborildi`);
            delete data[missing];
            continue;
        }
        throw new Error("To'lovni yozish xatosi: " + res.error.message);
    }
}

router.post('/:id/payments', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const body = req.body || {};
        const amount = Math.round(Number(body.amount) || 0);
        if (amount <= 0) return res.status(400).json({ success: false, message: "Summani to'g'ri kiriting!" });

        if (!(await getTeacher(id, userId))) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        await processDueDebts({ adminId: userId, entityType: 'teacher', entityId: id });
        const summary = await getDebtsSummaryMap(userId, 'teacher');
        const hadDebt = (summary.byEntity[`teacher:${String(id)}`]?.unpaidCount || 0) > 0;
        const fresh = await getTeacher(id, userId);

        const overdue = !hadDebt && isOverdueWithoutDebt(fresh, null);
        // Qarz yozuvisiz qisman to'lovni hisobda saqlab bo'lmaydi
        if (overdue && amount < teacherPrice(fresh)) {
            return res.status(400).json({ success: false, message: `Kamida ${teacherPrice(fresh)} so'm to'lang!` });
        }

        const paymentId = crypto.randomUUID();
        const nowIso = new Date().toISOString();
        const month = /^\d{4}-\d{2}$/.test(String(body.month || ''))
            ? String(body.month)
            : new Date(Date.now() + 5 * 60 * 60 * 1000).toISOString().slice(0, 7);
        const payment = {
            id: paymentId,
            admincustomerid: String(userId),
            teacherid: String(id),
            amount,
            status: 'paid',
            paymenttype: 'teacher_salary',
            month,
            paymentmethod: body.paymentMethod || 'cash',
            note: body.note ? String(body.note) : '',
            paidat: nowIso,
            createdat: nowIso,
            updatedat: nowIso
        };
        await insertSalaryPayment(payment);

        // To'lov yozildi: keyingi qadam xato bersa ham 500 qaytarmaymiz
        let warning = null;
        try {
            if (hadDebt) {
                await applyPaymentToOldestDebts({
                    adminId: userId,
                    entityType: 'teacher',
                    entityId: id,
                    amount,
                    paymentId,
                    paidAt: nowIso
                });
            } else if (overdue) {
                const next = addPeriod(
                    pick(fresh, 'nextpaymentdate', 'nextPaymentDate'),
                    normalizePaymentType(pick(fresh, 'paymenttype', 'paymentType'))
                );
                await saveTeacher(id, { nextpaymentdate: next.toISOString() });
            }
        } catch (e) {
            console.error('❌ Teacher pay-overdue (hisoblash):', e);
            warning = "To'lov saqlandi, lekin qarz hisobi yangilanmadi: " + (e.message || e);
        }

        res.status(201).json({
            success: true,
            message: "To'lov saqlandi!",
            warning,
            data: { ...payment, paymentMethod: payment.paymentmethod, paidAt: nowIso, paymentType: 'teacher_salary' }
        });
    } catch (error) {
        console.error('❌ Teacher payment:', error);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message, error: error.message });
    }
});

// ============================================================
// POST /api/teachers — yangi o'qituvchi
// ============================================================
router.post('/', authAdminCustomer, async (req, res) => {
    try {
        const {
            fullName, email, password, phone, subject, gender,
            description, birthDate, salary, status, workingHours, lessons,
            paymentType, paymentAmount, paymentStartDate
        } = req.body;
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

        const finalAmount = Number(paymentAmount !== undefined ? paymentAmount : salary) || 0;
        const nextStatus = status || 'active';
        const scheduleFields = buildPaymentScheduleFields({
            paymentType,
            paymentAmount: finalAmount,
            paymentStartDate,
            existingRow: null,
            nextStatus
        });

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
            salary: finalAmount,
            workinghours: workingHours || '0:00',
            admincustomerid: userId,
            students: [],
            status: nextStatus,
            avatar: null,
            location: null,
            lessons: normalizedLessons,
            telegram: null,
            ...scheduleFields,
            createdat: new Date().toISOString(),
            updatedat: new Date().toISOString()
        };

        await safeWriteTeacher('insert', teacher);

        let syncRes = null;
        if (nextStatus === 'active' && teacher.nextpaymentdate) {
            syncRes = await processDueDebts({ adminId: userId, entityType: 'teacher', entityId: newId });
        }

        const [fresh, debtSummary] = await Promise.all([
            getTeacher(newId, userId),
            getDebtsSummaryMap(userId, 'teacher')
        ]);
        const debtInfo = debtSummary.byEntity[`teacher:${String(newId)}`] || { unpaidCount: 0, unpaidAmount: 0 };

        res.status(201).json({
            success: true,
            message: 'Yaratildi!',
            serverNow: syncRes?.serverNow || new Date().toISOString(),
            debtSyncError: syncRes?.syncError || null,
            data: toClient(fresh || teacher, debtInfo)
        });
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
        const {
            fullName, email, phone, subject, gender, description,
            birthDate, salary, status, password, workingHours, lessons,
            paymentType, paymentAmount, paymentStartDate
        } = req.body;

        if (!id) return res.status(400).json({ success: false, message: 'ID xato!' });
        const teacher = await getTeacher(id, userId);
        if (!teacher) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        if (email && email.toLowerCase().trim() !== teacher.email) {
            const { data: allTeachers } = await supabase.from('teachers').select('*').limit(500);
            const existing = (allTeachers || []).find(t => String(adminVal(t)) === String(userId) && String(rowId(t)) !== String(id) && (t.email || '').toLowerCase() === email.toLowerCase().trim());
            if (existing) return res.status(400).json({ success: false, message: 'Email band!' });
        }

        const rawAmount = paymentAmount !== undefined && paymentAmount !== null && paymentAmount !== ''
            ? paymentAmount
            : salary;
        const finalAmount = (rawAmount !== undefined && rawAmount !== null && rawAmount !== '')
            ? (Number(rawAmount) || 0)
            : (Number(teacher.salary) || 0);
        const nextStatus = status || teacher.status || 'active';

        const scheduleFields = buildPaymentScheduleFields({
            paymentType,
            paymentAmount: finalAmount,
            paymentStartDate,
            existingRow: teacher,
            nextStatus
        });

        const updateData = {
            fullname: fullName !== undefined ? (fullName.trim() || pick(teacher, 'fullname', 'fullName')) : pick(teacher, 'fullname', 'fullName'),
            email: email !== undefined ? (email.toLowerCase().trim() || teacher.email) : teacher.email,
            phone: phone !== undefined ? phone : (teacher.phone || ''),
            subject: subject !== undefined ? subject : (teacher.subject || ''),
            gender: gender || teacher.gender || 'male',
            description: description !== undefined ? description : (teacher.description || ''),
            birthdate: birthDate !== undefined ? (birthDate || null) : (pick(teacher, 'birthdate', 'birthDate') || null),
            salary: finalAmount,
            status: nextStatus,
            workinghours: workingHours || pick(teacher, 'workinghours', 'workingHours') || '0:00',
            ...scheduleFields,
            updatedat: new Date().toISOString()
        };

        if (Array.isArray(lessons)) {
            updateData.lessons = normalizeLessonsArray(lessons, updateData.subject);
        }

        if (password && password.trim().length >= 6) {
            updateData.password = await bcrypt.hash(password.trim(), 10);
        }

        await saveTeacher(id, updateData);

        let syncRes = null;
        if (nextStatus === 'active' && (updateData.nextpaymentdate || teacher.nextpaymentdate)) {
            syncRes = await processDueDebts({ adminId: userId, entityType: 'teacher', entityId: id });
        }

        const [{ data: updated }, debtSummary] = await Promise.all([
            supabase.from('teachers').select('*').eq('id', id).maybeSingle(),
            getDebtsSummaryMap(userId, 'teacher')
        ]);
        const debtInfo = debtSummary.byEntity[`teacher:${String(id)}`] || { unpaidCount: 0, unpaidAmount: 0 };

        res.json({
            success: true,
            message: 'Yangilandi!',
            serverNow: syncRes?.serverNow || new Date().toISOString(),
            debtSyncError: syncRes?.syncError || null,
            data: toClient(updated || teacher, debtInfo)
        });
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
            await supabase.from('debts').delete().eq('entitytype', 'student').in('entityid', studentIds);
            await supabase.from('studentlessons').delete().in('studentid', studentIds);
            await supabase.from('attendances').delete().in('studentid', studentIds);
            await supabase.from('payments').delete().in('studentid', studentIds);
        }

        await supabase.from('debts').delete().eq('entitytype', 'teacher').eq('entityid', String(id));
        await supabase.from('students').delete().eq('teacherid', id);
        await supabase.from('attendances').delete().eq('teacherid', id);
        await supabase.from('payments').delete().eq('teacherid', id);

        const { data: allGroups } = await supabase.from('groups').select('*').limit(1000);
        const groups = (allGroups || []).filter(g => String(teacherIdOf(g)) === String(id));
        for (let g of groups) {
            await supabase.from('groups').update({ teacherid: null, teachername: '', updatedat: new Date().toISOString() }).eq('id', String(rowId(g)));
        }

        await supabase.from('teachers').delete().eq('id', id);

        res.json({ success: true, message: "O'chirildi!" });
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
        if (!teacher) return res.status(404).json({ success: false, message: "O'qituvchi topilmadi!" });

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
            message: "✅ O'qituvchi bot sozlamalari saqlandi!",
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
