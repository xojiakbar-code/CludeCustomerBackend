// ============================================================
// DEBT SERVICE - AVTOMATIK TO'LOV VA QARZLARNI HISOBLASH (v2.0)
// ⭐ Promise-navbat (concurrent so'rovlarda qarz yaratish skip bo'lmaydi)
// ⭐ Server vaqti sinxronizatsiyasi (serverNow) + xatolik diagnostikasi
// ⭐ Kunlik / Oylik (oy oxirida) / Oylik (oldindan)
// ⭐ Toshkent vaqti (UTC+5) + oyning 31-kuni moslashuvi
// ⭐ Status inactive/frozen/blocked bo'lsa to'xtaydi, active bo'lsa davom etadi
// ⭐ Eng eski qarzdan boshlab yopish
// ============================================================

const crypto = require('crypto');
const { supabase } = require('../config/supabase');
const { getSubjectCategory } = require('../utils/subjectCategory');
const { safeWrite } = require('../utils/safeWrite');

const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const VALID_PAYMENT_TYPES = new Set(['daily', 'monthly_end', 'monthly_advance']);
const MAX_CATCHUP_CYCLES = 120;

const activeSyncs = new Map();
let lastDebtSyncError = null;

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
    if (!Number.isFinite(num) || num < 0) return 0;
    return Math.round(num * 100) / 100;
}

function toTiyin(val) {
    return Math.round(toSafeMoney(val) * 100);
}

function fromTiyin(tiyin) {
    return Math.round(Number(tiyin) || 0) / 100;
}

function normalizePaymentType(val) {
    if (val && VALID_PAYMENT_TYPES.has(String(val))) return String(val);
    return 'monthly_end';
}

function normalizeIsoDate(val) {
    if (!val) return null;
    const d = new Date(val);
    return isNaN(d.getTime()) ? null : d.toISOString();
}

function addMonthsPreserveAnchor(anchorDate, monthIndex) {
    const base = new Date(anchorDate);
    if (isNaN(base.getTime())) return null;
    if (monthIndex === 0) return base;

    const t = new Date(base.getTime() + TASHKENT_OFFSET_MS);
    const anchorYear = t.getUTCFullYear();
    const anchorMonth = t.getUTCMonth();
    const anchorDay = t.getUTCDate();
    const hh = t.getUTCHours();
    const mm = t.getUTCMinutes();
    const ss = t.getUTCSeconds();

    const totalMonths = anchorMonth + monthIndex;
    const targetYear = anchorYear + Math.floor(totalMonths / 12);
    const targetMonth = ((totalMonths % 12) + 12) % 12;

    const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
    const clampedDay = Math.min(anchorDay, daysInTargetMonth);

    const targetTashkentMs = Date.UTC(targetYear, targetMonth, clampedDay, hh, mm, ss);
    return new Date(targetTashkentMs - TASHKENT_OFFSET_MS);
}

function computeInitialNextPaymentDate(paymentType, startIso) {
    if (!startIso) return null;
    const start = new Date(startIso);
    if (isNaN(start.getTime())) return null;

    const pType = normalizePaymentType(paymentType);
    if (pType === 'daily') {
        return new Date(start.getTime() + DAY_MS).toISOString();
    }
    if (pType === 'monthly_advance') {
        return start.toISOString();
    }
    // monthly_end
    const next = addMonthsPreserveAnchor(start, 1);
    return next ? next.toISOString() : null;
}

function computeNextCycleDate(paymentType, anchorIso, currentDueIso) {
    const curr = new Date(currentDueIso);
    if (isNaN(curr.getTime())) return null;

    const pType = normalizePaymentType(paymentType);
    if (pType === 'daily') {
        return new Date(curr.getTime() + DAY_MS).toISOString();
    }

    const anchor = new Date(anchorIso || currentDueIso);
    if (isNaN(anchor.getTime())) return null;

    const tA = new Date(anchor.getTime() + TASHKENT_OFFSET_MS);
    const tC = new Date(curr.getTime() + TASHKENT_OFFSET_MS);
    const diffMonths =
        (tC.getUTCFullYear() - tA.getUTCFullYear()) * 12 +
        (tC.getUTCMonth() - tA.getUTCMonth());

    const next = addMonthsPreserveAnchor(anchor, diffMonths + 1);
    return next ? next.toISOString() : null;
}

function formatPeriodLabel(paymentType, dueDateIso) {
    const d = new Date(new Date(dueDateIso).getTime() + TASHKENT_OFFSET_MS);
    if (isNaN(d.getTime())) return '';
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    if (paymentType === 'daily') {
        return `${y}-${m}-${day}`;
    }
    return `${y}-${m}`;
}

function getEntityTable(entityType) {
    if (entityType === 'staff') return 'staff';
    if (entityType === 'teacher') return 'teachers';
    return 'students';
}

function getEntityAmount(entityType, row) {
    if (!row) return 0;
    const explicit = toSafeMoney(pick(row, 'paymentamount', 'paymentAmount'));
    if (explicit > 0) return explicit;
    if (entityType === 'student') {
        return toSafeMoney(pick(row, 'monthlypayment', 'monthlyPayment', 'monthly_payment'));
    }
    return toSafeMoney(row.salary);
}

function getEntityAdminId(row) {
    return pick(row, 'admincustomerid', 'adminCustomerId', 'admin_id', 'admincustomer_id');
}

function getEntityName(row) {
    return pick(row, 'fullname', 'fullName') || 'Noma\'lum';
}

function isEntityActive(row) {
    return String(row?.status || 'active').toLowerCase() === 'active';
}

// Qarz/to'lov yozish: umumiy safeWrite — phantom ixtiyoriy ustun
// tashlanadi, majburiy identity/summa/status yo'q bo'lsa xato
// { ok:false, error } ko'rinishida qaytadi (eski shartnoma saqlanadi).
const DEBT_REQUIRED_COLS = ['id', 'admincustomerid', 'studentid', 'teacherid', 'staffid', 'entityid', 'amount', 'status', 'date'];
const DEBT_ALIASES = {
    admincustomerid: ['admin_id', 'admincustomer_id'],
    studentid: ['student_id'],
    teacherid: ['teacher_id'],
    staffid: ['staff_id'],
    createdat: ['created_at'],
    updatedat: ['updated_at'],
    paidat: ['paid_at'],
    scheduledat: ['scheduled_at']
};

async function safeUpdateRow(table, id, patch) {
    try {
        await safeWrite({
            table, op: 'update', id, payload: patch,
            required: DEBT_REQUIRED_COLS, aliases: DEBT_ALIASES
        });
        return { ok: true };
    } catch (error) {
        return { ok: false, error };
    }
}

async function safeInsertRow(table, row) {
    try {
        await safeWrite({
            table, op: 'insert', payload: row,
            required: DEBT_REQUIRED_COLS, aliases: DEBT_ALIASES
        });
        return { ok: true };
    } catch (error) {
        if (String(error.code) === '23505') return { ok: true, duplicate: true };
        return { ok: false, error };
    }
}

// Bitta xodim/o'qituvchi/o'quvchi uchun vaqti kelgan qarzlarni yaratish
async function processDueDebtsForRow(entityType, row) {
    if (!row || !isEntityActive(row)) return 0;

    const entityId = String(rowId(row));
    const adminId = getEntityAdminId(row);
    if (!entityId || !adminId) return 0;

    const pType = normalizePaymentType(pick(row, 'paymenttype', 'paymentType'));
    const amount = getEntityAmount(entityType, row);
    const startIso = normalizeIsoDate(pick(row, 'paymentstartdate', 'paymentStartDate'));
    const anchorIso = normalizeIsoDate(pick(row, 'paymentanchor', 'paymentAnchor')) || startIso;
    let nextIso = normalizeIsoDate(pick(row, 'nextpaymentdate', 'nextPaymentDate'));

    if (amount <= 0) {
        // Summa belgilanmagan (0): qarz yaratib bo'lmaydi. Muddat o'tib ketgan
        // bo'lsa keyingi siklga suramiz — aks holda taymer abadiy
        // "Vaqti keldi"da qotib, qarz ham 0 bo'lib turaverardi.
        const dueIso = nextIso || (startIso ? computeInitialNextPaymentDate(pType, startIso) : null);
        if (dueIso && new Date(dueIso).getTime() <= Date.now()) {
            let nd = dueIso, guard2 = 0;
            while (nd && new Date(nd).getTime() <= Date.now() && guard2 < MAX_CATCHUP_CYCLES) {
                guard2++;
                nd = computeNextCycleDate(pType, anchorIso || nd, nd);
            }
            if (nd) {
                await safeUpdateRow(getEntityTable(entityType), entityId, {
                    nextpaymentdate: nd, updatedat: new Date().toISOString()
                });
                row.nextpaymentdate = nd;
            }
        }
        return 0;
    }
    if (!startIso && !nextIso) return 0;

    if (!nextIso && startIso) {
        nextIso = computeInitialNextPaymentDate(pType, startIso);
    }
    if (!nextIso) return 0;

    const nowMs = Date.now();
    let createdCount = 0;
    let advancedCount = 0;
    let guard = 0;
    let currentDueIso = nextIso;

    while (currentDueIso && new Date(currentDueIso).getTime() <= nowMs && guard < MAX_CATCHUP_CYCLES) {
        guard++;
        const nowIso = new Date().toISOString();
        const dueDateObj = new Date(currentDueIso);

        const debtRow = {
            id: crypto.randomUUID(),
            admincustomerid: String(adminId),
            entitytype: entityType,
            entityid: entityId,
            entityname: getEntityName(row),
            paymenttype: pType,
            amount,
            paidamount: 0,
            duedate: dueDateObj.toISOString(),
            periodlabel: formatPeriodLabel(pType, dueDateObj.toISOString()),
            status: 'unpaid',
            paidat: null,
            paymentid: null,
            createdat: nowIso,
            updatedat: nowIso
        };

        const ins = await safeInsertRow('debts', debtRow);
        if (ins.ok) {
            if (!ins.duplicate) createdCount++;
            advancedCount++;
            lastDebtSyncError = null;
        } else if (ins.error) {
            lastDebtSyncError = ins.error.message || 'Debts jadvaliga yozib bo\'lmadi';
            console.error(`❌ Debt insert (${entityType}:${entityId}):`, ins.error.message, ins.error.code || '');
            break;
        }

        currentDueIso = computeNextCycleDate(pType, anchorIso || currentDueIso, currentDueIso);
    }

    if (advancedCount > 0 || !pick(row, 'nextpaymentdate', 'nextPaymentDate')) {
        await safeUpdateRow(getEntityTable(entityType), entityId, {
            nextpaymentdate: currentDueIso,
            updatedat: new Date().toISOString()
        });
        row.nextpaymentdate = currentDueIso;
    }

    return createdCount;
}

// Barcha yoki bitta admin uchun qarzlarni hisoblash (Promise navbati bilan — hech qachon skip qilmaydi)
async function processDueDebts({ adminId = null, entityType = null, entityId = null } = {}) {
    const syncKey = entityId
        ? `entity:${entityType || 'all'}:${entityId}`
        : `scope:${adminId || 'all'}:${entityType || 'all'}`;

    if (activeSyncs.has(syncKey)) {
        return await activeSyncs.get(syncKey);
    }

    const runPromise = (async () => {
        if (!entityId && activeSyncs.has('scope:all:all')) {
            try { await activeSyncs.get('scope:all:all'); } catch (e) {}
        }

        let totalCreated = 0;
        try {
            const types = entityType ? [entityType] : ['staff', 'teacher', 'student'];

            for (const t of types) {
                const table = getEntityTable(t);
                let query = supabase.from(table).select('*');
                if (entityId) {
                    query = query.eq('id', String(entityId));
                } else {
                    query = query.limit(2000);
                }

                const { data, error } = await query;
                if (error || !data) continue;

                const filtered = adminId
                    ? data.filter(r => String(getEntityAdminId(r)) === String(adminId))
                    : data;

                for (const row of filtered) {
                    totalCreated += await processDueDebtsForRow(t, row);
                }
            }
        } catch (err) {
            lastDebtSyncError = err.message;
            console.error('❌ processDueDebts xato:', err.message);
        }

        return {
            created: totalCreated,
            syncError: lastDebtSyncError,
            serverNow: new Date().toISOString()
        };
    })();

    activeSyncs.set(syncKey, runPromise);
    try {
        return await runPromise;
    } finally {
        activeSyncs.delete(syncKey);
    }
}

function outDebt(row) {
    if (!row) return null;
    const amount = toSafeMoney(row.amount);
    const paidAmount = toSafeMoney(pick(row, 'paidamount', 'paidAmount'));
    const remainingAmount = fromTiyin(Math.max(0, toTiyin(amount) - toTiyin(paidAmount)));

    return {
        ...row,
        id: String(rowId(row)),
        _id: String(rowId(row)),
        adminCustomerId: pick(row, 'admincustomerid', 'adminCustomerId'),
        entityType: pick(row, 'entitytype', 'entityType'),
        entityId: pick(row, 'entityid', 'entityId'),
        entityName: pick(row, 'entityname', 'entityName') || '',
        paymentType: pick(row, 'paymenttype', 'paymentType') || 'monthly_end',
        amount,
        paidAmount,
        remainingAmount,
        dueDate: pick(row, 'duedate', 'dueDate'),
        periodLabel: pick(row, 'periodlabel', 'periodLabel') || '',
        status: row.status || 'unpaid',
        paidAt: pick(row, 'paidat', 'paidAt') || null,
        paymentId: pick(row, 'paymentid', 'paymentId') || null,
        createdAt: pick(row, 'createdat', 'createdAt'),
        updatedAt: pick(row, 'updatedat', 'updatedAt')
    };
}

// Admin uchun qarzlar xulosasi (barcha yoki ma'lum entityType bo'yicha)
async function getDebtsSummaryMap(adminId, entityType = null) {
    const result = {
        totalUnpaidCount: 0,
        totalUnpaidAmount: 0,
        byEntity: {},
        syncError: lastDebtSyncError || null,
        serverNow: new Date().toISOString()
    };

    try {
        let q = supabase
            .from('debts')
            .select('*')
            .eq('admincustomerid', String(adminId))
            .order('duedate', { ascending: true });

        if (entityType) q = q.eq('entitytype', entityType);

        const { data, error } = await q;
        if (error) {
            result.syncError = error.message;
            console.error('❌ getDebtsSummaryMap xato:', error.message);
            return result;
        }
        if (!data) return result;

        let totalTiyin = 0;

        for (const raw of data) {
            const d = outDebt(raw);
            const key = `${d.entityType}:${d.entityId}`;
            if (!result.byEntity[key]) {
                result.byEntity[key] = {
                    unpaidCount: 0,
                    unpaidAmount: 0,
                    debts: []
                };
            }
            result.byEntity[key].debts.push(d);

            if (d.status !== 'paid' && d.remainingAmount > 0) {
                result.totalUnpaidCount++;
                const remTiyin = toTiyin(d.remainingAmount);
                totalTiyin += remTiyin;
                result.byEntity[key].unpaidCount++;
                result.byEntity[key].unpaidAmount = fromTiyin(
                    toTiyin(result.byEntity[key].unpaidAmount) + remTiyin
                );
            }
        }

        result.totalUnpaidAmount = fromTiyin(totalTiyin);
    } catch (e) {
        result.syncError = e.message;
        console.warn('⚠️ getDebtsSummaryMap:', e.message);
    }

    return result;
}

// Qarzni profil ichidan to'g'ridan-to'g'ri to'lash
async function payDebtById(debtId, adminId, { paymentMethod = 'cash', note = '', amount = null } = {}) {
    const { data: rawDebt, error } = await supabase
        .from('debts')
        .select('*')
        .eq('id', String(debtId))
        .eq('admincustomerid', String(adminId))
        .maybeSingle();

    if (error || !rawDebt) {
        return { success: false, status: 404, message: 'Qarz topilmadi!' };
    }

    const debt = outDebt(rawDebt);
    if (debt.status === 'paid' || debt.remainingAmount <= 0) {
        return { success: false, status: 400, message: 'Bu qarz allaqachon to\'langan!' };
    }

    const payAmount = amount !== null && amount !== undefined && Number(amount) > 0
        ? Math.min(toSafeMoney(amount), debt.remainingAmount)
        : debt.remainingAmount;

    if (payAmount <= 0) {
        return { success: false, status: 400, message: 'Summa noto\'g\'ri!' };
    }

    const nowIso = new Date().toISOString();
    const monthStr = (debt.periodLabel && /^\d{4}-\d{2}/.test(debt.periodLabel))
        ? debt.periodLabel.slice(0, 7)
        : nowIso.slice(0, 7);

    let createdPayment = null;
    const paymentId = crypto.randomUUID();
    const cleanNote = note
        ? String(note).trim()
        : `Qarz to'lovi (${debt.periodLabel || monthStr})`;

    if (debt.entityType === 'staff') {
        const { data: staff } = await supabase
            .from('staff')
            .select('*')
            .eq('id', String(debt.entityId))
            .maybeSingle();

        const staffPayRow = {
            id: paymentId,
            staffid: String(debt.entityId),
            admincustomerid: String(adminId),
            staffname: (staff && getEntityName(staff)) || debt.entityName || 'Xodim',
            staffposition: staff?.position || '',
            amount: payAmount,
            month: monthStr,
            paymentmethod: paymentMethod || 'cash',
            note: cleanNote,
            status: 'paid',
            executedat: nowIso,
            expectedamount: debt.amount,
            amountcheck: payAmount < debt.amount ? 'underpaid' : 'exact',
            amountdiff: fromTiyin(toTiyin(payAmount) - toTiyin(debt.amount)),
            paidat: nowIso,
            createdat: nowIso,
            updatedat: nowIso
        };

        await safeInsertRow('staffpayments', staffPayRow);
        createdPayment = staffPayRow;

        if (staff) {
            const { data: allPaid } = await supabase
                .from('staffpayments')
                .select('amount')
                .eq('staffid', String(debt.entityId))
                .eq('status', 'paid');
            const totalPaid = (allPaid || []).reduce((acc, p) => acc + toSafeMoney(p.amount), 0);
            await supabase
                .from('staff')
                .update({ paidamount: totalPaid, lastpayment: nowIso, updatedat: nowIso })
                .eq('id', String(debt.entityId));
        }
    } else if (debt.entityType === 'teacher') {
        const { data: teacher } = await supabase
            .from('teachers')
            .select('*')
            .eq('id', String(debt.entityId))
            .maybeSingle();

        const payRow = {
            id: paymentId,
            studentid: null,
            teacherid: String(debt.entityId),
            admincustomerid: String(adminId),
            amount: payAmount,
            month: monthStr,
            status: 'paid',
            paymenttype: 'teacher_salary',
            paymentmethod: paymentMethod || 'cash',
            category: getSubjectCategory(teacher?.subject),
            note: cleanNote,
            paidat: nowIso,
            executedat: nowIso,
            expectedamount: debt.amount,
            amountcheck: payAmount < debt.amount ? 'underpaid' : 'exact',
            amountdiff: fromTiyin(toTiyin(payAmount) - toTiyin(debt.amount)),
            createdat: nowIso,
            updatedat: nowIso
        };

        await safeInsertRow('payments', payRow);
        createdPayment = payRow;
    } else {
        const { data: student } = await supabase
            .from('students')
            .select('*')
            .eq('id', String(debt.entityId))
            .maybeSingle();

        const tId = pick(student, 'teacherid', 'teacherId') || null;
        let teacherSubject = '';
        if (tId) {
            const { data: teacher } = await supabase
                .from('teachers')
                .select('subject')
                .eq('id', String(tId))
                .maybeSingle();
            teacherSubject = teacher?.subject || '';
        }

        const payRow = {
            id: paymentId,
            studentid: String(debt.entityId),
            teacherid: tId ? String(tId) : null,
            admincustomerid: String(adminId),
            amount: payAmount,
            month: monthStr,
            status: 'paid',
            paymenttype: 'student_fee',
            paymentmethod: paymentMethod || 'cash',
            category: getSubjectCategory(teacherSubject),
            note: cleanNote,
            paidat: nowIso,
            executedat: nowIso,
            expectedamount: debt.amount,
            amountcheck: payAmount < debt.amount ? 'underpaid' : 'exact',
            amountdiff: fromTiyin(toTiyin(payAmount) - toTiyin(debt.amount)),
            createdat: nowIso,
            updatedat: nowIso
        };

        await safeInsertRow('payments', payRow);
        createdPayment = payRow;
    }

    const newPaidTiyin = toTiyin(debt.paidAmount) + toTiyin(payAmount);
    const totalDebtTiyin = toTiyin(debt.amount);
    const isFullyPaid = newPaidTiyin >= totalDebtTiyin;

    const debtPatch = {
        paidamount: isFullyPaid ? debt.amount : fromTiyin(newPaidTiyin),
        status: isFullyPaid ? 'paid' : 'partial',
        paidat: isFullyPaid ? nowIso : null,
        paymentid: paymentId,
        updatedat: nowIso
    };

    await supabase.from('debts').update(debtPatch).eq('id', String(debtId));
    const { data: updatedDebt } = await supabase.from('debts').select('*').eq('id', String(debtId)).maybeSingle();

    return {
        success: true,
        debt: outDebt(updatedDebt || { ...rawDebt, ...debtPatch }),
        payment: createdPayment
    };
}

// payments.html dan to'lov qilinganda eng eski qarzdan boshlab avtomatik yopish
async function applyPaymentToOldestDebts({ adminId, entityType, entityId, amount, paymentId, paidAt }) {
    const payTiyin = toTiyin(amount);
    if (!adminId || !entityType || !entityId || payTiyin <= 0) {
        return { closed: 0, partial: 0, allocated: 0 };
    }

    await processDueDebts({ adminId, entityType, entityId });

    const { data: openDebts, error } = await supabase
        .from('debts')
        .select('*')
        .eq('admincustomerid', String(adminId))
        .eq('entitytype', entityType)
        .eq('entityid', String(entityId))
        .in('status', ['unpaid', 'partial'])
        .order('duedate', { ascending: true });

    if (error || !openDebts || openDebts.length === 0) {
        return { closed: 0, partial: 0, allocated: 0 };
    }

    let remainingTiyin = payTiyin;
    let closedCount = 0;
    let partialCount = 0;
    let allocatedTiyin = 0;
    const paidAtIso = normalizeIsoDate(paidAt) || new Date().toISOString();
    const nowIso = new Date().toISOString();

    for (const raw of openDebts) {
        if (remainingTiyin <= 0) break;

        const debtAmtTiyin = toTiyin(raw.amount);
        const alreadyPaidTiyin = toTiyin(pick(raw, 'paidamount', 'paidAmount'));
        const needTiyin = Math.max(0, debtAmtTiyin - alreadyPaidTiyin);
        if (needTiyin <= 0) continue;

        const allocTiyin = Math.min(remainingTiyin, needTiyin);
        const newPaidTiyin = alreadyPaidTiyin + allocTiyin;
        const isClosed = newPaidTiyin >= debtAmtTiyin;

        await supabase
            .from('debts')
            .update({
                paidamount: fromTiyin(newPaidTiyin),
                status: isClosed ? 'paid' : 'partial',
                paidat: isClosed ? paidAtIso : null,
                paymentid: paymentId ? String(paymentId) : (raw.paymentid || null),
                updatedat: nowIso
            })
            .eq('id', String(rowId(raw)));

        remainingTiyin -= allocTiyin;
        allocatedTiyin += allocTiyin;
        if (isClosed) closedCount++;
        else partialCount++;
    }

    return {
        closed: closedCount,
        partial: partialCount,
        allocated: fromTiyin(allocatedTiyin)
    };
}

// Yangi yaratilganda yoki tahrirlanganda to'lov jadvali maydonlarini hisoblash
function buildPaymentScheduleFields({
    paymentType,
    paymentAmount,
    paymentStartDate,
    existingRow = null,
    nextStatus = 'active'
}) {
    const prevStatus = existingRow ? String(existingRow.status || 'active') : null;
    const prevType = existingRow ? normalizePaymentType(pick(existingRow, 'paymenttype', 'paymentType')) : null;
    const prevStart = existingRow ? normalizeIsoDate(pick(existingRow, 'paymentstartdate', 'paymentStartDate')) : null;
    const prevAnchor = existingRow ? normalizeIsoDate(pick(existingRow, 'paymentanchor', 'paymentAnchor')) : null;
    const prevNext = existingRow ? normalizeIsoDate(pick(existingRow, 'nextpaymentdate', 'nextPaymentDate')) : null;

    const pType = paymentType !== undefined ? normalizePaymentType(paymentType) : (prevType || 'monthly_end');
    const pAmount = paymentAmount !== undefined ? toSafeMoney(paymentAmount) : toSafeMoney(pick(existingRow, 'paymentamount', 'paymentAmount') || 0);

    const hasExplicitStart = paymentStartDate !== undefined && paymentStartDate !== null && String(paymentStartDate).trim() !== '';
    const explicitStartIso = hasExplicitStart ? normalizeIsoDate(paymentStartDate) : null;

    const resumedFromPaused = existingRow && prevStatus !== 'active' && nextStatus === 'active';
    const typeChanged = existingRow && paymentType !== undefined && pType !== prevType;
    const startChanged = existingRow && hasExplicitStart && explicitStartIso && explicitStartIso !== prevStart;

    let finalStart = prevStart;
    let finalAnchor = prevAnchor;
    let finalNext = prevNext;

    if (!existingRow) {
        finalStart = explicitStartIso;
        finalAnchor = explicitStartIso;
        finalNext = (nextStatus === 'active' && finalStart)
            ? computeInitialNextPaymentDate(pType, finalStart)
            : null;
    } else if (resumedFromPaused) {
        const restartIso = explicitStartIso || new Date().toISOString();
        finalStart = restartIso;
        finalAnchor = restartIso;
        finalNext = computeInitialNextPaymentDate(pType, restartIso);
    } else if (typeChanged || startChanged || (hasExplicitStart && !prevStart)) {
        finalStart = explicitStartIso || prevStart || new Date().toISOString();
        finalAnchor = finalStart;
        finalNext = nextStatus === 'active'
            ? computeInitialNextPaymentDate(pType, finalStart)
            : null;
    } else if (nextStatus === 'active' && !finalNext && finalStart) {
        finalAnchor = finalAnchor || finalStart;
        finalNext = computeInitialNextPaymentDate(pType, finalStart);
    }

    return {
        paymenttype: pType,
        paymentamount: pAmount,
        paymentstartdate: finalStart,
        paymentanchor: finalAnchor,
        nextpaymentdate: finalNext
    };
}

module.exports = {
    VALID_PAYMENT_TYPES,
    normalizePaymentType,
    normalizeIsoDate,
    computeInitialNextPaymentDate,
    computeNextCycleDate,
    processDueDebtsForRow,
    processDueDebts,
    getDebtsSummaryMap,
    payDebtById,
    applyPaymentToOldestDebts,
    buildPaymentScheduleFields,
    outDebt,
    toSafeMoney
};
