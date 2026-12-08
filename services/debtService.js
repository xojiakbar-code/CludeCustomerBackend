// ============================================================
// DEBT SERVICE - AVTOMATIK TO'LOV VA QARZLARNI HISOBLASH
// ⭐ Kunlik / Oylik (oy oxirida) / Oylik (oldindan)
// ⭐ Toshkent vaqti (UTC+5) + oyning 31-kuni moslashuvi
// ⭐ Status inactive/frozen/blocked bo'lsa to'xtaydi, active bo'lsa davom etadi
// ⭐ Eng eski qarzdan boshlab yopish + 3 server uchun atomik himoya
// ============================================================

const crypto = require('crypto');
const { supabase } = require('../config/supabase');
const { getSubjectCategory } = require('../utils/subjectCategory');

const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const VALID_PAYMENT_TYPES = new Set(['daily', 'monthly_end', 'monthly_advance']);
const MAX_CATCHUP_CYCLES = 120;
const PAGE_SIZE = 1000;

let isProcessingDebts = false;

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

async function fetchAllRows(buildQuery) {
    const all = [];
    for (let from = 0; ; from += PAGE_SIZE) {
        const { data, error } = await buildQuery().range(from, from + PAGE_SIZE - 1);
        if (error) throw error;
        if (!data || data.length === 0) break;
        all.push(...data);
        if (data.length < PAGE_SIZE) break;
    }
    return all;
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
    return String(row?.status || 'active') === 'active';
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

const OPTIONAL_PAYMENT_SCHEDULE_COLS = new Set([
    'paymenttype', 'paymentamount', 'paymentstartdate', 'paymentanchor', 'nextpaymentdate',
    'scheduledat', 'expectedamount', 'amountcheck', 'amountdiff', 'executedat'
]);

async function safeUpdateRow(table, id, patch, orFilter = null) {
    const payload = { ...patch };
    for (let i = 0; i < 8; i++) {
        let query = supabase.from(table).update(payload).eq('id', String(id));
        if (orFilter) query = query.or(orFilter);
        const { error } = await query;
        if (!error) return { ok: true };
        const missingCol = extractMissingColumn(error);
        if (missingCol && OPTIONAL_PAYMENT_SCHEDULE_COLS.has(missingCol.toLowerCase())) {
            const key = Object.keys(payload).find(k => k.toLowerCase() === missingCol.toLowerCase());
            if (key) {
                delete payload[key];
                if (key.toLowerCase() === 'nextpaymentdate') orFilter = null;
                continue;
            }
        }
        return { ok: false, error };
    }
    return { ok: false };
}

async function safeInsertRow(table, row) {
    const payload = { ...row };
    for (let i = 0; i < 8; i++) {
        const { error } = await supabase.from(table).insert(payload);
        if (!error) return { ok: true };
        if (String(error.code) === '23505') return { ok: true, duplicate: true };
        const missingCol = extractMissingColumn(error);
        if (missingCol && OPTIONAL_PAYMENT_SCHEDULE_COLS.has(missingCol.toLowerCase())) {
            const key = Object.keys(payload).find(k => k.toLowerCase() === missingCol.toLowerCase());
            if (key) {
                delete payload[key];
                continue;
            }
        }
        return { ok: false, error };
    }
    return { ok: false };
}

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

    if (amount <= 0) return 0;
    if (!startIso && !nextIso) return 0;

    if (!nextIso && startIso) {
        nextIso = computeInitialNextPaymentDate(pType, startIso);
    }
    if (!nextIso) return 0;

    const nowMs = Date.now();
    let createdCount = 0;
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
        if (ins.ok && !ins.duplicate) {
            createdCount++;
        } else if (!ins.ok && ins.error) {
            console.warn(`⚠️ Debt insert (${entityType}:${entityId}):`, ins.error.message);
            break;
        }

        currentDueIso = computeNextCycleDate(pType, anchorIso || currentDueIso, currentDueIso);
    }

    if (guard > 0 || !pick(row, 'nextpaymentdate', 'nextPaymentDate')) {
        const forwardGuard = currentDueIso
            ? `nextpaymentdate.is.null,nextpaymentdate.lt.${currentDueIso}`
            : null;
        await safeUpdateRow(
            getEntityTable(entityType),
            entityId,
            {
                nextpaymentdate: currentDueIso,
                updatedat: new Date().toISOString()
            },
            forwardGuard
        );
        row.nextpaymentdate = currentDueIso;
    }

    return createdCount;
}

async function processDueDebts({ adminId = null, entityType = null, entityId = null } = {}) {
    if (isProcessingDebts && !entityId) return { created: 0, skipped: true };
    if (!entityId) isProcessingDebts = true;

    let totalCreated = 0;
    try {
        const types = entityType ? [entityType] : ['staff', 'teacher', 'student'];

        for (const t of types) {
            const table = getEntityTable(t);
            let rows = [];
            if (entityId) {
                const { data, error } = await supabase.from(table).select('*').eq('id', String(entityId));
                if (error || !data) continue;
                rows = data;
            } else {
                rows = await fetchAllRows(() => supabase.from(table).select('*').order('id', { ascending: true }));
            }

            const filtered = adminId
                ? rows.filter(r => String(getEntityAdminId(r)) === String(adminId))
                : rows;

            for (const row of filtered) {
                totalCreated += await processDueDebtsForRow(t, row);
            }
        }
    } catch (err) {
        console.error('❌ processDueDebts xato:', err.message);
    } finally {
        if (!entityId) isProcessingDebts = false;
    }

    return { created: totalCreated };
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

async function getDebtsSummaryMap(adminId, entityType = null) {
    const result = {
        totalUnpaidCount: 0,
        totalUnpaidAmount: 0,
        byEntity: {}
    };

    try {
        const data = await fetchAllRows(() => {
            let q = supabase
                .from('debts')
                .select('*')
                .eq('admincustomerid', String(adminId))
                .order('duedate', { ascending: true });
            if (entityType) q = q.eq('entitytype', entityType);
            return q;
        });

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
        console.warn('⚠️ getDebtsSummaryMap:', e.message);
    }

    return result;
}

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

    const paymentId = crypto.randomUUID();
    const cleanNote = note
        ? String(note).trim()
        : `Qarz to'lovi (${debt.periodLabel || monthStr})`;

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

    const { data: claimedRows, error: claimErr } = await supabase
        .from('debts')
        .update(debtPatch)
        .eq('id', String(debtId))
        .eq('admincustomerid', String(adminId))
        .eq('status', rawDebt.status)
        .eq('paidamount', rawDebt.paidamount ?? 0)
        .select('*');

    if (claimErr || !claimedRows || claimedRows.length === 0) {
        return { success: false, status: 409, message: 'Bu qarz bo\'yicha to\'lov allaqachon bajarilmoqda!' };
    }

    const rollbackDebt = async () => {
        await supabase
            .from('debts')
            .update({
                paidamount: rawDebt.paidamount ?? 0,
                status: rawDebt.status,
                paidat: rawDebt.paidat ?? null,
                paymentid: rawDebt.paymentid ?? null,
                updatedat: new Date().toISOString()
            })
            .eq('id', String(debtId));
    };

    let createdPayment = null;

    try {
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

            const insRes = await safeInsertRow('staffpayments', staffPayRow);
            if (!insRes.ok) {
                await rollbackDebt();
                return { success: false, status: 500, message: 'To\'lovni saqlashda xatolik!' };
            }
            createdPayment = staffPayRow;

            const allStaffPaid = await fetchAllRows(() =>
                supabase
                    .from('staffpayments')
                    .select('amount, status')
                    .eq('staffid', String(debt.entityId))
                    .eq('status', 'paid')
            );

            const totalPaid = fromTiyin(
                allStaffPaid.reduce((sum, p) => sum + toTiyin(p.amount), 0)
            );
            await supabase
                .from('staff')
                .update({ paidamount: totalPaid, lastpayment: nowIso, updatedat: nowIso })
                .eq('id', String(debt.entityId));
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

            const insRes = await safeInsertRow('payments', payRow);
            if (!insRes.ok) {
                await rollbackDebt();
                return { success: false, status: 500, message: 'To\'lovni saqlashda xatolik!' };
            }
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

            const insRes = await safeInsertRow('payments', payRow);
            if (!insRes.ok) {
                await rollbackDebt();
                return { success: false, status: 500, message: 'To\'lovni saqlashda xatolik!' };
            }
            createdPayment = payRow;
        }
    } catch (err) {
        await rollbackDebt();
        throw err;
    }

    const updatedDebt = claimedRows[0];

    return {
        success: true,
        debt: outDebt(updatedDebt || { ...rawDebt, ...debtPatch }),
        payment: createdPayment
    };
}

async function applyPaymentToOldestDebts({ adminId, entityType, entityId, amount, paymentId, paidAt }) {
    const payTiyin = toTiyin(amount);
    if (!adminId || !entityType || !entityId || payTiyin <= 0) {
        return { closed: 0, partial: 0, allocated: 0 };
    }

    await processDueDebts({ adminId, entityType, entityId });

    const openDebts = await fetchAllRows(() =>
        supabase
            .from('debts')
            .select('*')
            .eq('admincustomerid', String(adminId))
            .eq('entitytype', entityType)
            .eq('entityid', String(entityId))
            .in('status', ['unpaid', 'partial'])
            .order('duedate', { ascending: true })
    );

    if (!openDebts || openDebts.length === 0) {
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

        const { data: updatedRows } = await supabase
            .from('debts')
            .update({
                paidamount: fromTiyin(newPaidTiyin),
                status: isClosed ? 'paid' : 'partial',
                paidat: isClosed ? paidAtIso : null,
                paymentid: paymentId ? String(paymentId) : (raw.paymentid || null),
                updatedat: nowIso
            })
            .eq('id', String(rowId(raw)))
            .eq('status', raw.status)
            .eq('paidamount', raw.paidamount ?? 0)
            .select('id');

        if (!updatedRows || updatedRows.length === 0) continue;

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
    const startExplicitlyChanged = Boolean(existingRow && hasExplicitStart && explicitStartIso && explicitStartIso !== prevStart);

    let finalStart = prevStart;
    let finalAnchor = prevAnchor;
    let finalNext = prevNext;

    if (!existingRow) {
        finalStart = explicitStartIso;
        finalAnchor = explicitStartIso;
        finalNext = (nextStatus === 'active' && finalStart)
            ? computeInitialNextPaymentDate(pType, finalStart)
            : null;
    } else if (nextStatus !== 'active') {
        if (startExplicitlyChanged || (hasExplicitStart && !prevStart && explicitStartIso)) {
            finalStart = explicitStartIso;
            finalAnchor = explicitStartIso;
        }
        finalNext = null;
    } else if (resumedFromPaused) {
        const restartIso = startExplicitlyChanged ? explicitStartIso : new Date().toISOString();
        finalStart = restartIso;
        finalAnchor = restartIso;
        finalNext = computeInitialNextPaymentDate(pType, restartIso);
    } else if (typeChanged || startExplicitlyChanged || (hasExplicitStart && !prevStart && explicitStartIso)) {
        finalStart = explicitStartIso || prevStart || new Date().toISOString();
        finalAnchor = finalStart;
        finalNext = computeInitialNextPaymentDate(pType, finalStart);
    } else if (!finalNext && finalStart) {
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
    toSafeMoney,
    fetchAllRows
};
