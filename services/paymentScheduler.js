// ============================================================
// PAYMENT SCHEDULER SERVICE - SUPABASE VERSIYA
// ⭐ "Kutilmoqda" to'lovlarni belgilangan sana/vaqtda avtomatik to'laydi
// ⭐ Qarzlar jadvalini ham har 30 sek tekshirib boradi
// ⭐ To'lov amalga oshganda eng eski qarzni avtomatik yopadi
// ⭐ 3 ta server (Render, Abasthan, EthioDeploy) uchun atomik lock bilan
// ============================================================

const crypto = require('crypto');
const { supabase } = require('../config/supabase');
const { processDueDebts, applyPaymentToOldestDebts } = require('./debtService');
const { safeWrite } = require('../utils/safeWrite');

const SCHEDULE_TAG_REGEX = /\s*\[__SCHEDULED__:([^\]]+)\]/g;

let schedulerInterval = null;
let isProcessing = false;
// So'rov orqali chaqirilganda (filterUserId bilan) bir foydalanuvchi uchun
// 60 soniyada bir martadan ko'p ishlamaydi — interval baribir tekshirib turadi,
// aks holda har ro'yxat ochilishi butun jadvallarni yuklab sahifani sekinlashtiradi.
const lastRunByUser = new Map();
const USER_RUN_THROTTLE_MS = 60 * 1000;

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

// Barcha qatorlarni 1000 tadan bo'lib o'qiydi
async function fetchAllRows(buildQuery, pageSize = 1000) {
    const all = [];
    for (let from = 0; ; from += pageSize) {
        const { data, error } = await buildQuery().range(from, from + pageSize - 1);
        if (error) throw error;
        all.push(...(data || []));
        if (!data || data.length < pageSize) return all;
    }
}

// To'lov "paid" bo'lgach qarzni yopish. Xato qolgan to'lovlarni to'xtatmaydi.
async function closeDebtSafely(args) {
    try {
        await applyPaymentToOldestDebts(args);
    } catch (err) {
        console.error(`❌ [PAYMENT SCHEDULER] Qarz yopilmadi (to'lov ${args.paymentId}):`, err.message);
    }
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

// To'lov yozish: umumiy safeWrite (utils/safeWrite) — jadvalda yo'q
// har qanday ixtiyoriy ustun (category, scheduledat, ...) tashlab
// qayta uriniladi; majburiy identity/summa/status ustuni yo'q bo'lsa
// aniq xato. Ilgari faqat OPTIONAL ro'yxatdagilar tashlanardi va
// ro'yxatda yo'q phantom ustun butun insertni yiqitardi.
const PAYMENT_REQUIRED_COLS = ['id', 'admincustomerid', 'studentid', 'teacherid', 'staffid', 'amount', 'status', 'date'];
const PAYMENT_ALIASES = {
    admincustomerid: ['admin_id', 'admincustomer_id'],
    studentid: ['student_id'],
    teacherid: ['teacher_id'],
    staffid: ['staff_id'],
    createdat: ['created_at'],
    updatedat: ['updated_at'],
    paidat: ['paid_at'],
    scheduledat: ['scheduled_at']
};

async function safeSupabaseInsert(table, row) {
    let usedNoteFallback = false;
    const result = await safeWrite({
        table, op: 'insert', payload: row,
        required: PAYMENT_REQUIRED_COLS, aliases: PAYMENT_ALIASES,
        onDrop: (key, value, payload) => {
            if (key === 'scheduledat' && value) {
                payload.note = appendScheduledMarker(payload.note, value);
                usedNoteFallback = true;
            }
        }
    });
    // note ustuni ham yo'q bo'lib tashlangan bo'lsa fallback ishlamagan
    if (!('note' in result.payload)) usedNoteFallback = false;
    return { ok: true, usedNoteFallback };
}

async function safeSupabaseUpdate(table, id, patch) {
    await safeWrite({
        table, op: 'update', id, payload: patch,
        required: PAYMENT_REQUIRED_COLS, aliases: PAYMENT_ALIASES,
        onDrop: (key, value, payload) => {
            if (key === 'scheduledat' && value) {
                payload.note = appendScheduledMarker(payload.note, value);
            }
        }
    });
    return { ok: true };
}

async function safeClaimPendingPayment(table, id, patch) {
    const result = await safeWrite({
        table, op: 'update', id, payload: patch,
        required: PAYMENT_REQUIRED_COLS, aliases: PAYMENT_ALIASES,
        extraFilter: q => q.eq('status', 'pending'),
        select: 'id'
    });
    return Boolean(result.data && result.data.length > 0);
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
    if (filterUserId) {
        const last = lastRunByUser.get(String(filterUserId)) || 0;
        if (Date.now() - last < USER_RUN_THROTTLE_MS) return { executed: 0, skipped: true };
        lastRunByUser.set(String(filterUserId), Date.now());
    }
    isProcessing = true;

    let executedCount = 0;

    try {
        // Qarz hisoblashdagi xato rejalashtirilgan to'lovlarni to'xtatmasin
        try {
            await processDueDebts(filterUserId ? { adminId: filterUserId } : {});
        } catch (err) {
            console.error('❌ [PAYMENT SCHEDULER] Qarz hisoblash:', err.message);
        }

        const now = new Date();
        const nowMs = now.getTime();
        const nowIso = now.toISOString();

        const [payRows, staffPayRows, studentRows, teacherRows, staffRows] = await Promise.all([
            fetchAllRows(() => supabase.from('payments').select('*').eq('status', 'pending').order('id', { ascending: true })),
            fetchAllRows(() => supabase.from('staffpayments').select('*').eq('status', 'pending').order('id', { ascending: true })),
            fetchAllRows(() => supabase.from('students').select('*').order('id', { ascending: true })),
            fetchAllRows(() => supabase.from('teachers').select('*').order('id', { ascending: true })),
            fetchAllRows(() => supabase.from('staff').select('*').order('id', { ascending: true }))
        ]);

        const studentMap = {};
        studentRows.forEach(s => { studentMap[String(rowId(s))] = s; });

        const teacherMap = {};
        teacherRows.forEach(t => { teacherMap[String(rowId(t))] = t; });

        const staffMap = {};
        staffRows.forEach(s => { staffMap[String(rowId(s))] = s; });

        const duePayments = payRows.filter(p => {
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

            const claimed = await safeClaimPendingPayment('payments', id, {
                status: 'paid',
                paidat: nowIso,
                executedat: nowIso,
                expectedamount: check.expectedAmount,
                amountcheck: check.amountCheck,
                amountdiff: check.amountDiff,
                note: cleanNote,
                updatedat: nowIso
            });

            if (!claimed) continue;

            await closeDebtSafely({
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

        const dueStaffPayments = staffPayRows.filter(p => {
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

            const claimed = await safeClaimPendingPayment('staffpayments', id, {
                status: 'paid',
                paidat: nowIso,
                executedat: nowIso,
                expectedamount: check.expectedAmount,
                amountcheck: check.amountCheck,
                amountdiff: check.amountDiff,
                note: cleanNote,
                updatedat: nowIso
            });

            if (!claimed) continue;

            await closeDebtSafely({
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

        for (const stId of affectedStaffIds) {
            const allPaid = await fetchAllRows(() =>
                supabase
                    .from('staffpayments')
                    .select('amount, status')
                    .eq('staffid', stId)
                    .eq('status', 'paid')
            );
            const totalPaid = allPaid.reduce((sum, item) => sum + toSafeMoney(item.amount), 0);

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
    safeSupabaseUpdate,
    fetchAllRows
};
