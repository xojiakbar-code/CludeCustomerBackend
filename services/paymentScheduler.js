// ============================================================
// PAYMENT SCHEDULER SERVICE - SUPABASE VERSIYA
// ⭐ "Kutilmoqda" to'lovlarni belgilangan sana/vaqtda avtomatik to'laydi
// ⭐ Qarzlar jadvalini ham har 30 sek tekshirib boradi
// ⭐ To'lov amalga oshganda eng eski qarzni avtomatik yopadi
// ============================================================

const crypto = require('crypto');
const { supabase } = require('../config/supabase');
const { processDueDebts, applyPaymentToOldestDebts } = require('./debtService');

const SCHEDULE_TAG_REGEX = /\s*\[__SCHEDULED__:([^\]]+)\]/g;

let schedulerInterval = null;
let isProcessing = false;

function pick(obj, ...names) {
    if (!obj) return undefined;
    for (const n of names) {
        if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    }
    return undefined;
}

function rowId(row) {
    return pick(row, 'id', '_id');
}

function toSafeMoney(val) {
    if (val === undefined || val === null || val === '') return 0;
    const cleaned = typeof val === 'string' ? val.replace(/\s+/g, '').replace(/,/g, '.') : val;
    const num = Number(cleaned);
    if (!Number.isFinite(num)) return 0;
    return Math.round(num * 100) / 100;
}

function formatMoneyUz(amount) {
    return toSafeMoney(amount).toLocaleString('uz-UZ') + ' so\'m';
}

function extractScheduledFromNote(note) {
    if (!note || typeof note !== 'string') return null;
    const m = note.match(/\[__SCHEDULED__:([^\]]+)\]/);
    if (!m || !m[1]) return null;
    const d = new Date(m[1]);
    return isNaN(d.getTime()) ? null : d.toISOString();
}

function stripScheduledMarker(note) {
    if (!note || typeof note !== 'string') return note || '';
    return note.replace(SCHEDULE_TAG_REGEX, '').trim();
}

function appendScheduledMarker(note, scheduledIso) {
    const clean = stripScheduledMarker(note);
    if (!scheduledIso) return clean;
    return clean ? `${clean} [__SCHEDULED__:${scheduledIso}]` : `[__SCHEDULED__:${scheduledIso}]`;
}

function evaluateAmountAgainstProfile(paidAmount, expectedAmount) {
    const paid = toSafeMoney(paidAmount);
    const expected = toSafeMoney(expectedAmount);

    if (expected <= 0) {
        return {
            expectedAmount: 0,
            paidAmount: paid,
            amountCheck: 'unknown',
            amountDiff: 0,
            diffAbs: 0,
            message: 'Profilda oylik narx/maosh belgilanmagan'
        };
    }

    const paidTiyin = Math.round(paid * 100);
    const expectedTiyin = Math.round(expected * 100);
    const diffTiyin = paidTiyin - expectedTiyin;
    const amountDiff = diffTiyin / 100;
    const diffAbs = Math.abs(diffTiyin) / 100;

    if (diffTiyin < 0) {
        return {
            expectedAmount: expected,
            paidAmount: paid,
            amountCheck: 'underpaid',
            amountDiff,
            diffAbs,
            message: `Profil narxidan (${formatMoneyUz(expected)}) ${formatMoneyUz(diffAbs)} kam`
        };
    }

    if (diffTiyin > 0) {
        return {
            expectedAmount: expected,
            paidAmount: paid,
            amountCheck: 'overpaid',
            amountDiff,
            diffAbs,
            message: `Profil narxidan (${formatMoneyUz(expected)}) ${formatMoneyUz(diffAbs)} ko'p`
        };
    }

    return {
        expectedAmount: expected,
        paidAmount: paid,
        amountCheck: 'exact',
        amountDiff: 0,
        diffAbs: 0,
        message: `Profil narxiga to'liq mos (${formatMoneyUz(expected)})`
    };
}

function extractMissingColumn(error) {
    if (!error || !error.message) return null;
    const msg = String(error.message);
    const m1 = msg.match(/Could not find the '([^']+)' column/i);
    if (m1 && m1[1]) return m1[1];
    const m2 = msg.match(/column "([^"]+)" of relation/i);
    if (m2 && m2[1]) return m2[1];
    return null;
}

const OPTIONAL_PAYMENT_COLS = new Set([
    'scheduledat',
    'expectedamount',
    'amountcheck',
    'amountdiff',
    'executedat'
]);

async function safeSupabaseInsert(table, row) {
    const payload = { ...row };
    let usedNoteFallback = false;

    for (let i = 0; i < 6; i++) {
        const { error } = await supabase.from(table).insert(payload);
        if (!error) return { ok: true, usedNoteFallback };

        const missingCol = extractMissingColumn(error);
        if (missingCol && OPTIONAL_PAYMENT_COLS.has(missingCol.toLowerCase())) {
            const key = Object.keys(payload).find(k => k.toLowerCase() === missingCol.toLowerCase());
            if (key === 'scheduledat' && payload[key]) {
                payload.note = appendScheduledMarker(payload.note, payload[key]);
                usedNoteFallback = true;
            }
            if (key) delete payload[key];
            continue;
        }
        throw error;
    }

    return { ok: true, usedNoteFallback };
}

async function safeSupabaseUpdate(table, id, patch) {
    const payload = { ...patch };

    for (let i = 0; i < 6; i++) {
        const { error } = await supabase.from(table).update(payload).eq('id', String(id));
        if (!error) return { ok: true };

        const missingCol = extractMissingColumn(error);
        if (missingCol && OPTIONAL_PAYMENT_COLS.has(missingCol.toLowerCase())) {
            const key = Object.keys(payload).find(k => k.toLowerCase() === missingCol.toLowerCase());
            if (key === 'scheduledat' && payload[key]) {
                payload.note = appendScheduledMarker(payload.note, payload[key]);
            }
            if (key) delete payload[key];
            continue;
        }
        throw error;
    }

    return { ok: true };
}

async function createSchedulerNotification({ userId, title, message, type }) {
    try {
        if (!userId) return;
        await supabase.from('notifications').insert({
            id: crypto.randomUUID(),
            recipientid: String(userId),
            recipientrole: 'admin_customer',
            title,
            message,
            type: type || 'info',
            isread: false,
            isactive: true,
            createdat: new Date().toISOString(),
            expiresat: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
        });
    } catch (err) {
        console.warn('⚠️ Payment notification yozishda xato:', err.message);
    }
}

async function processDueScheduledPayments(filterUserId = null) {
    if (isProcessing) return { executed: 0, skipped: true };
    isProcessing = true;

    let executedCount = 0;

    try {
        // Avval vaqti kelgan qarzlarni hisoblaymiz
        await processDueDebts(filterUserId ? { adminId: filterUserId } : {});

        const now = new Date();
        const nowMs = now.getTime();
        const nowIso = now.toISOString();

        const [payRes, staffPayRes, studentsRes, teachersRes, staffRes] = await Promise.all([
            supabase.from('payments').select('*').limit(1000),
            supabase.from('staffpayments').select('*').limit(1000),
            supabase.from('students').select('*').limit(1000),
            supabase.from('teachers').select('*').limit(1000),
            supabase.from('staff').select('*').limit(1000)
        ]);

        const studentMap = {};
        (studentsRes.data || []).forEach(s => { studentMap[String(rowId(s))] = s; });

        const teacherMap = {};
        (teachersRes.data || []).forEach(t => { teacherMap[String(rowId(t))] = t; });

        const staffMap = {};
        (staffRes.data || []).forEach(s => { staffMap[String(rowId(s))] = s; });

        // 1) Student va Teacher to'lovlari
        const duePayments = (payRes.data || []).filter(p => {
            if (filterUserId && String(pick(p, 'admincustomerid', 'adminCustomerId')) !== String(filterUserId)) return false;
            if (p.status !== 'pending') return false;
            const sched = pick(p, 'scheduledat', 'scheduledAt') || extractScheduledFromNote(p.note);
            if (!sched) return false;
            const schedMs = new Date(sched).getTime();
            return !isNaN(schedMs) && schedMs <= nowMs;
        });

        for (const p of duePayments) {
            const id = String(rowId(p));
            const adminId = pick(p, 'admincustomerid', 'adminCustomerId');
            const pType = pick(p, 'paymenttype', 'paymentType') || 'student_fee';
            const sid = pick(p, 'studentid', 'studentId');
            const tid = pick(p, 'teacherid', 'teacherId');

            let personName = 'Noma\'lum';
            let expectedAmount = 0;

            if (pType === 'teacher_salary') {
                const t = teacherMap[String(tid)];
                personName = pick(t, 'fullname', 'fullName') || 'O\'qituvchi';
                expectedAmount = toSafeMoney(pick(t, 'paymentamount', 'paymentAmount') || t?.salary || 0);
            } else {
                const s = studentMap[String(sid)];
                personName = pick(s, 'fullname', 'fullName') || 'O\'quvchi';
                expectedAmount = toSafeMoney(pick(s, 'paymentamount', 'paymentAmount', 'monthlypayment', 'monthlyPayment') || 0);
            }

            const check = evaluateAmountAgainstProfile(p.amount, expectedAmount);
            const cleanNote = stripScheduledMarker(p.note);

            await safeSupabaseUpdate('payments', id, {
                status: 'paid',
                paidat: nowIso,
                executedat: nowIso,
                expectedamount: check.expectedAmount,
                amountcheck: check.amountCheck,
                amountdiff: check.amountDiff,
                note: cleanNote,
                updatedat: nowIso
            });

            // Eng eski qarzni avtomatik yopish
            await applyPaymentToOldestDebts({
                adminId,
                entityType: pType === 'teacher_salary' ? 'teacher' : 'student',
                entityId: pType === 'teacher_salary' ? tid : sid,
                amount: p.amount,
                paymentId: id,
                paidAt: nowIso
            });

            executedCount++;

            const statusEmoji = check.amountCheck === 'underpaid' ? '⚠️' : check.amountCheck === 'overpaid' ? 'ℹ️' : '✅';
            await createSchedulerNotification({
                userId: adminId,
                title: `${statusEmoji} Rejalashtirilgan to'lov amalga oshirildi`,
                message: `${personName} (${p.month || '-'}) — ${formatMoneyUz(p.amount)} to'landi. ${check.message}.`,
                type: check.amountCheck === 'underpaid' ? 'warning' : 'success'
            });
        }

        // 2) Xodim maoshlari (staffpayments)
        const dueStaffPayments = (staffPayRes.data || []).filter(p => {
            if (filterUserId && String(pick(p, 'admincustomerid', 'adminCustomerId')) !== String(filterUserId)) return false;
            if (p.status !== 'pending') return false;
            const sched = pick(p, 'scheduledat', 'scheduledAt') || extractScheduledFromNote(p.note);
            if (!sched) return false;
            const schedMs = new Date(sched).getTime();
            return !isNaN(schedMs) && schedMs <= nowMs;
        });

        const affectedStaffIds = new Set();

        for (const p of dueStaffPayments) {
            const id = String(rowId(p));
            const adminId = pick(p, 'admincustomerid', 'adminCustomerId');
            const stId = pick(p, 'staffid', 'staffId');
            const st = staffMap[String(stId)];
            const staffName = pick(p, 'staffname', 'staffName') || pick(st, 'fullname', 'fullName') || 'Xodim';
            const expectedAmount = toSafeMoney(pick(st, 'paymentamount', 'paymentAmount') || st?.salary || 0);

            const check = evaluateAmountAgainstProfile(p.amount, expectedAmount);
            const cleanNote = stripScheduledMarker(p.note);

            await safeSupabaseUpdate('staffpayments', id, {
                status: 'paid',
                paidat: nowIso,
                executedat: nowIso,
                expectedamount: check.expectedAmount,
                amountcheck: check.amountCheck,
                amountdiff: check.amountDiff,
                note: cleanNote,
                updatedat: nowIso
            });

            // Eng eski qarzni avtomatik yopish
            await applyPaymentToOldestDebts({
                adminId,
                entityType: 'staff',
                entityId: stId,
                amount: p.amount,
                paymentId: id,
                paidAt: nowIso
            });

            if (stId) affectedStaffIds.add(String(stId));
            executedCount++;

            const statusEmoji = check.amountCheck === 'underpaid' ? '⚠️' : check.amountCheck === 'overpaid' ? 'ℹ️' : '✅';
            await createSchedulerNotification({
                userId: adminId,
                title: `${statusEmoji} Rejalashtirilgan maosh to'landi`,
                message: `${staffName} (${p.month || '-'}) — ${formatMoneyUz(p.amount)} to'landi. ${check.message}.`,
                type: check.amountCheck === 'underpaid' ? 'warning' : 'success'
            });
        }

        // Xodimlarning umumiy paidamount qiymatini yangilash
        for (const stId of affectedStaffIds) {
            const { data: allPaid } = await supabase
                .from('staffpayments')
                .select('amount, status')
                .eq('staffid', stId);
            const totalPaid = (allPaid || [])
                .filter(item => item.status === 'paid')
                .reduce((sum, item) => sum + toSafeMoney(item.amount), 0);

            await supabase
                .from('staff')
                .update({
                    paidamount: Math.round(totalPaid * 100) / 100,
                    lastpayment: nowIso,
                    updatedat: nowIso
                })
                .eq('id', stId);
        }

        if (executedCount > 0) {
            console.log(`✅ [PAYMENT SCHEDULER] ${executedCount} ta rejalashtirilgan to'lov amalga oshirildi.`);
        }

        return { executed: executedCount };
    } catch (error) {
        console.error('❌ [PAYMENT SCHEDULER] Xato:', error.message);
        return { executed: executedCount, error: error.message };
    } finally {
        isProcessing = false;
    }
}

function startPaymentScheduler() {
    if (schedulerInterval) return;

    schedulerInterval = setInterval(() => {
        processDueScheduledPayments().catch(err =>
            console.error('❌ Payment scheduler interval:', err.message)
        );
    }, 30000);

    console.log('✅ Payment scheduler (30 sek)');

    setTimeout(() => {
        processDueScheduledPayments().catch(err =>
            console.error('❌ Payment scheduler birinchi tekshiruv:', err.message)
        );
    }, 5000);
}

function stopPaymentScheduler() {
    if (schedulerInterval) {
        clearInterval(schedulerInterval);
        schedulerInterval = null;
    }
}

module.exports = {
    startPaymentScheduler,
    stopPaymentScheduler,
    processDueScheduledPayments,
    evaluateAmountAgainstProfile,
    toSafeMoney,
    extractScheduledFromNote,
    stripScheduledMarker,
    safeSupabaseInsert,
    safeSupabaseUpdate
};
