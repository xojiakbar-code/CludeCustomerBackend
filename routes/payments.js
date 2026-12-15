// ============================================================
// PAYMENTS ROUTES (/api/payments/*) - SUPABASE VERSIYA
// ⭐ CRUD + category + scheduled payments + qarzni avtomatik yopish
// ============================================================

const ex = require('ex' + 'press');
const router = ex.Router();
const crypto = require('crypto');
const { supabase } = require('../config/supabase');
const { authAdminCustomer } = require('../middleware/auth');
const { getSubjectCategory } = require('../utils/subjectCategory');
const {
    processDueScheduledPayments,
    evaluateAmountAgainstProfile,
    toSafeMoney,
    extractScheduledFromNote,
    stripScheduledMarker,
    safeSupabaseInsert,
    safeSupabaseUpdate
} = require('../services/paymentScheduler');
const { applyPaymentToOldestDebts } = require('../services/debtService');

// Barcha qatorlarni 1000 tadan bo'lib o'qiydi
async function fetchAllRows(buildQuery, pageSize = 1000) {
    const rows = [];
    for (let from = 0; ; from += pageSize) {
        const { data, error } = await buildQuery().range(from, from + pageSize - 1);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < pageSize) return rows;
    }
}

function pick(obj, ...names) {
    if (!obj) return undefined;
    for (const n of names) {
        if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    }
    return undefined;
}
function rowId(row) { return pick(row, 'id', '_id'); }

// Xato sababini foydalanuvchiga ham ko'rsatamiz (faqat xabar, stack yo'q),
// aks holda har qanday nosozlik "Server xatosi!" bo'lib qolaveradi.
function serverError(res, error) {
    const detail = String((error && error.message) || error || '').slice(0, 300);
    return res.status(500).json({
        success: false,
        message: detail ? `Server xatosi: ${detail}` : 'Server xatosi!',
        error: detail
    });
}

function outPayment(p) {
    if (!p) return null;
    const rawNote = p.note || '';
    const scheduledAt = pick(p, 'scheduledat', 'scheduledAt') || extractScheduledFromNote(rawNote) || null;
    const cleanNote = stripScheduledMarker(rawNote);

    return {
        ...p,
        id: String(rowId(p)),
        _id: String(rowId(p)),
        studentId: pick(p, 'studentid', 'studentId'),
        studentid: pick(p, 'studentid', 'studentId'),
        teacherId: pick(p, 'teacherid', 'teacherId'),
        teacherid: pick(p, 'teacherid', 'teacherId'),
        adminCustomerId: pick(p, 'admincustomerid', 'adminCustomerId', 'admin_id', 'admincustomer_id'),
        admincustomerid: pick(p, 'admincustomerid', 'adminCustomerId', 'admin_id', 'admincustomer_id'),
        paymentType: pick(p, 'paymenttype', 'paymentType'),
        paymenttype: pick(p, 'paymenttype', 'paymentType'),
        paymentMethod: pick(p, 'paymentmethod', 'paymentMethod'),
        paymentmethod: pick(p, 'paymentmethod', 'paymentMethod'),
        paidAt: pick(p, 'paidat', 'paidAt'),
        paidat: pick(p, 'paidat', 'paidAt'),
        scheduledAt,
        scheduledat: scheduledAt,
        executedAt: pick(p, 'executedat', 'executedAt') || null,
        executedat: pick(p, 'executedat', 'executedAt') || null,
        expectedAmount: toSafeMoney(pick(p, 'expectedamount', 'expectedAmount') || 0),
        amountCheck: pick(p, 'amountcheck', 'amountCheck') || null,
        amountDiff: toSafeMoney(pick(p, 'amountdiff', 'amountDiff') || 0),
        note: cleanNote,
        createdAt: pick(p, 'createdat', 'createdAt'),
        createdat: pick(p, 'createdat', 'createdAt'),
        updatedAt: pick(p, 'updatedat', 'updatedAt'),
        updatedat: pick(p, 'updatedat', 'updatedAt')
    };
}

async function getPayment(id, userId) {
    const { data } = await supabase.from('payments').select('*').eq('id', String(id)).maybeSingle();
    if (!data) return null;
    if (String(pick(data, 'admincustomerid', 'adminCustomerId', 'admin_id', 'admincustomer_id')) !== String(userId)) return null;
    return outPayment(data);
}

async function getTeacher(id, userId) {
    const { data } = await supabase.from('teachers').select('*').eq('id', String(id)).maybeSingle();
    if (!data) return null;
    if (String(pick(data, 'admincustomerid', 'adminCustomerId', 'admin_id', 'admincustomer_id')) !== String(userId)) return null;
    return data;
}

async function getStudent(id, userId) {
    const { data } = await supabase.from('students').select('*').eq('id', String(id)).maybeSingle();
    if (!data) return null;
    if (String(pick(data, 'admincustomerid', 'adminCustomerId', 'admin_id', 'admincustomer_id')) !== String(userId)) return null;
    return data;
}

// ============================================================
// GET /api/payments — barcha to'lovlar
// ============================================================
router.get('/', authAdminCustomer, async (req, res) => {
    try {
        const { search, status, paymentType, teacherId, studentId } = req.query;
        const userId = req.userId;

        // Scheduler xato bersa ham ro'yxat qaytaveradi
        try {
            await processDueScheduledPayments(userId);
        } catch (e) {
            console.error('⚠️ Scheduler:', e);
        }

        const [teacherRows, studentRows, paymentRows] = await Promise.all([
            fetchAllRows(() => supabase.from('teachers').select('*').order('id', { ascending: true })),
            fetchAllRows(() => supabase.from('students').select('*').order('id', { ascending: true })),
            fetchAllRows(() => supabase.from('payments').select('*').order('id', { ascending: true }))
        ]);

        const teachers = teacherRows.filter(t => String(pick(t, 'admincustomerid', 'adminCustomerId', 'admin_id', 'admincustomer_id')) === String(userId));
        const students = studentRows.filter(s => String(pick(s, 'admincustomerid', 'adminCustomerId', 'admin_id', 'admincustomer_id')) === String(userId));

        const teacherNameMap = {};
        const teacherSubjectMap = {};
        const teacherSalaryMap = {};
        teachers.forEach(t => {
            const tid = String(rowId(t));
            teacherNameMap[tid] = pick(t, 'fullname', 'fullName');
            teacherSubjectMap[tid] = t.subject;
            teacherSalaryMap[tid] = toSafeMoney(pick(t, 'paymentamount', 'paymentAmount') || t.salary || 0);
        });

        const studentNameMap = {};
        const studentMonthlyMap = {};
        students.forEach(s => {
            const sid = String(rowId(s));
            studentNameMap[sid] = pick(s, 'fullname', 'fullName');
            studentMonthlyMap[sid] = toSafeMoney(pick(s, 'paymentamount', 'paymentAmount', 'monthlypayment', 'monthlyPayment') || 0);
        });

        let list = paymentRows
            .filter(p => String(pick(p, 'admincustomerid', 'adminCustomerId', 'admin_id', 'admincustomer_id')) === String(userId))
            .map(outPayment);

        if (status && status !== 'all') list = list.filter(p => p.status === status);
        if (paymentType && paymentType !== 'all') list = list.filter(p => pick(p, 'paymenttype', 'paymentType') === paymentType);
        if (teacherId) list = list.filter(p => String(pick(p, 'teacherid', 'teacherId')) === String(teacherId));
        if (studentId) list = list.filter(p => String(pick(p, 'studentid', 'studentId')) === String(studentId));

        list.sort((a, b) => new Date(pick(b, 'createdat', 'createdAt') || 0) - new Date(pick(a, 'createdat', 'createdAt') || 0));

        list.forEach(p => {
            const sid = pick(p, 'studentid', 'studentId');
            const tid = pick(p, 'teacherid', 'teacherId');
            const pType = pick(p, 'paymenttype', 'paymentType') || 'student_fee';

            if (sid) p.studentName = studentNameMap[String(sid)] || 'Noma\'lum';
            if (tid) {
                p.teacherName = teacherNameMap[String(tid)] || 'Noma\'lum';
                p.category = getSubjectCategory(teacherSubjectMap[String(tid)]);
            }

            const liveExpected = pType === 'teacher_salary'
                ? (teacherSalaryMap[String(tid)] || 0)
                : (studentMonthlyMap[String(sid)] || 0);

            const expected = liveExpected > 0 ? liveExpected : (p.expectedAmount || 0);
            const check = evaluateAmountAgainstProfile(p.amount, expected);
            p.expectedAmount = check.expectedAmount;
            p.amountCheck = check.amountCheck;
            p.amountDiff = check.amountDiff;
            p.amountCheckMessage = check.message;
        });

        if (search) {
            const s = search.toLowerCase();
            list = list.filter(p =>
                p.studentName?.toLowerCase().includes(s) ||
                p.teacherName?.toLowerCase().includes(s) ||
                (p.note || '').toLowerCase().includes(s)
            );
        }

        res.json({ success: true, count: list.length, data: list });
    } catch (error) {
        console.error('❌ Payments:', error);
        serverError(res, error);
    }
});

// ============================================================
// POST /api/payments — yangi to'lov
// ============================================================
router.post('/', authAdminCustomer, async (req, res) => {
    try {
        const {
            studentId, teacherId, amount, month, status,
            paymentType, paymentMethod, paidAt, scheduledAt, note
        } = req.body;
        const userId = req.userId;

        const safeAmount = toSafeMoney(amount);
        const type = paymentType || 'student_fee';
        const isOtherIncome = type === 'other_income';
        const effMonth = month || new Date().toISOString().slice(0, 7);

        if (safeAmount <= 0 || (!isOtherIncome && (!teacherId || !month))) {
            return res.status(400).json({ success: false, message: 'Maydonlar majburiy!' });
        }
        if (type === 'student_fee' && !studentId) {
            return res.status(400).json({ success: false, message: 'O\'quvchi tanlanishi kerak!' });
        }

        const teacher = isOtherIncome ? null : await getTeacher(teacherId, userId);
        if (!isOtherIncome && !teacher) return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });

        let expectedAmount = isOtherIncome ? 0 : toSafeMoney(pick(teacher, 'paymentamount', 'paymentAmount') || teacher.salary || 0);
        if (type === 'student_fee') {
            const student = await getStudent(studentId, userId);
            if (!student) return res.status(403).json({ success: false, message: 'O\'quvchi topilmadi!' });
            expectedAmount = toSafeMoney(pick(student, 'paymentamount', 'paymentAmount', 'monthlypayment', 'monthlyPayment') || 0);
        }

        let finalStatus = status || (isOtherIncome ? 'paid' : 'unpaid');
        let scheduledIso = null;
        if (finalStatus === 'pending' && scheduledAt) {
            const sd = new Date(scheduledAt);
            if (isNaN(sd.getTime())) {
                return res.status(400).json({ success: false, message: 'Rejalashtirilgan sana xato!' });
            }
            scheduledIso = sd.toISOString();
        }

        let paymentDate = paidAt ? new Date(paidAt) : new Date();
        if (isNaN(paymentDate.getTime())) paymentDate = new Date();

        const check = evaluateAmountAgainstProfile(safeAmount, expectedAmount);

        const payment = {
            id: crypto.randomUUID(),
            studentid: (type === 'teacher_salary' || isOtherIncome) ? null : String(studentId),
            teacherid: isOtherIncome ? null : String(teacherId),
            admincustomerid: String(userId),
            amount: safeAmount,
            month: effMonth,
            status: finalStatus,
            paymenttype: type,
            paymentmethod: paymentMethod || 'cash',
            category: teacher ? getSubjectCategory(teacher.subject) : 'Boshqa',
            note: stripScheduledMarker(note || ''),
            paidat: paymentDate.toISOString(),
            scheduledat: scheduledIso,
            expectedamount: check.expectedAmount,
            amountcheck: check.amountCheck,
            amountdiff: check.amountDiff,
            createdat: new Date().toISOString(),
            updatedat: new Date().toISOString()
        };

        await safeSupabaseInsert('payments', payment);

        // To'lov yozildi: qarz hisobi xato bersa ham 500 qaytarmaymiz
        let warning = null;
        try {
            if (finalStatus === 'paid' && !isOtherIncome) {
                await applyPaymentToOldestDebts({
                    adminId: userId,
                    entityType: type === 'teacher_salary' ? 'teacher' : 'student',
                    entityId: type === 'teacher_salary' ? teacherId : studentId,
                    amount: safeAmount,
                    paymentId: payment.id,
                    paidAt: payment.paidat
                });
            } else if (finalStatus === 'pending' && scheduledIso && new Date(scheduledIso).getTime() <= Date.now()) {
                await processDueScheduledPayments(userId);
            }
        } catch (e) {
            console.error('❌ POST /api/payments (qarz hisobi):', e);
            warning = "To'lov saqlandi, lekin qarz hisobi yangilanmadi: " + (e.message || e);
        }

        const fresh = await getPayment(payment.id, userId);

        res.status(201).json({
            success: true,
            message: 'Yaratildi!',
            warning,
            data: fresh || outPayment(payment),
            amountInfo: check
        });
    } catch (error) {
        console.error('❌ POST /api/payments:', error);
        serverError(res, error);
    }
});

// ============================================================
// PUT /api/payments/:id — to'lovni yangilash
// ============================================================
router.put('/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const { status, amount, note, paymentMethod, paidAt, scheduledAt } = req.body;
        const userId = req.userId;

        if (!id) return res.status(400).json({ success: false, message: 'ID xato!' });

        const payment = await getPayment(id, userId);
        if (!payment) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        const pType = pick(payment, 'paymenttype', 'paymentType') || 'student_fee';
        const isOtherIncome = pType === 'other_income';
        const teacher = isOtherIncome ? null : await getTeacher(pick(payment, 'teacherid', 'teacherId'), userId);
        if (!isOtherIncome && !teacher) return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });

        let expectedAmount = isOtherIncome ? 0 : toSafeMoney(pick(teacher, 'paymentamount', 'paymentAmount') || teacher.salary || 0);
        if (pType === 'student_fee') {
            const sid = pick(payment, 'studentid', 'studentId');
            const student = sid ? await getStudent(sid, userId) : null;
            expectedAmount = toSafeMoney(pick(student, 'paymentamount', 'paymentAmount', 'monthlypayment', 'monthlyPayment') || 0);
        }

        const newAmount = amount !== undefined ? toSafeMoney(amount) : toSafeMoney(payment.amount);
        const check = evaluateAmountAgainstProfile(newAmount, expectedAmount);

        const updateData = {
            updatedat: new Date().toISOString(),
            expectedamount: check.expectedAmount,
            amountcheck: check.amountCheck,
            amountdiff: check.amountDiff
        };

        const nextStatus = status || payment.status;
        if (status) updateData.status = status;
        if (amount !== undefined) updateData.amount = newAmount;
        if (note !== undefined) updateData.note = stripScheduledMarker(note);
        if (paymentMethod) updateData.paymentmethod = paymentMethod;

        if (nextStatus === 'pending') {
            if (scheduledAt !== undefined) {
                if (scheduledAt) {
                    const sd = new Date(scheduledAt);
                    if (isNaN(sd.getTime())) {
                        return res.status(400).json({ success: false, message: 'Rejalashtirilgan sana xato!' });
                    }
                    updateData.scheduledat = sd.toISOString();
                } else {
                    updateData.scheduledat = null;
                }
            }
        } else {
            updateData.scheduledat = null;
            if (note === undefined && payment.note) {
                updateData.note = stripScheduledMarker(payment.note);
            }
        }

        if (paidAt) {
            const pd = new Date(paidAt);
            if (!isNaN(pd.getTime())) updateData.paidat = pd.toISOString();
        } else if (nextStatus === 'paid' && payment.status !== 'paid') {
            updateData.paidat = new Date().toISOString();
        }

        if (nextStatus === 'paid' && payment.status !== 'paid') {
            updateData.executedat = new Date().toISOString();
        } else if (nextStatus !== 'paid') {
            updateData.executedat = null;
        }

        await safeSupabaseUpdate('payments', id, updateData);

        let warning = null;
        try {
            if (!isOtherIncome && payment.status !== 'paid' && nextStatus === 'paid') {
                const targetId = pType === 'teacher_salary'
                    ? pick(payment, 'teacherid', 'teacherId')
                    : pick(payment, 'studentid', 'studentId');

                await applyPaymentToOldestDebts({
                    adminId: userId,
                    entityType: pType === 'teacher_salary' ? 'teacher' : 'student',
                    entityId: targetId,
                    amount: newAmount,
                    paymentId: String(id),
                    paidAt: updateData.paidat || new Date().toISOString()
                });
            } else if (nextStatus === 'pending' && updateData.scheduledat && new Date(updateData.scheduledat).getTime() <= Date.now()) {
                await processDueScheduledPayments(userId);
            }
        } catch (e) {
            console.error('❌ PUT /api/payments/:id (qarz hisobi):', e);
            warning = "To'lov yangilandi, lekin qarz hisobi yangilanmadi: " + (e.message || e);
        }

        const updated = await getPayment(id, userId);
        res.json({
            success: true,
            message: 'Yangilandi!',
            warning,
            data: updated,
            amountInfo: check
        });
    } catch (error) {
        console.error('❌ PUT /api/payments/:id:', error);
        serverError(res, error);
    }
});

// ============================================================
// DELETE /api/payments/:id — to'lovni o'chirish
// ============================================================
router.delete('/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;

        if (!id) return res.status(400).json({ success: false, message: 'ID xato!' });

        const payment = await getPayment(id, userId);
        if (!payment) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        if ((pick(payment, 'paymenttype', 'paymentType') || '') !== 'other_income') {
            const teacher = await getTeacher(pick(payment, 'teacherid', 'teacherId'), userId);
            if (!teacher) return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });
        }

        await supabase.from('payments').delete().eq('id', String(id));
        res.json({ success: true, message: 'O\'chirildi!' });
    } catch (error) {
        serverError(res, error);
    }
});

module.exports = router;
