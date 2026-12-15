// ============================================================
// STAFF ROUTES (/api/staff/*) - SUPABASE VERSIYA
// ⭐ CRUD + avatar + location + attendance + telegram + payments + debts
// ============================================================

const ex = require('ex' + 'press');
const router = ex.Router();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { supabase } = require('../config/supabase');
const { attStatusOf } = require('../utils/safeWrite');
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

let paymentScheduler = {};
try {
    paymentScheduler = require('../services/paymentScheduler');
} catch (e) {
    console.warn('⚠️ paymentScheduler yuklanmadi:', e.message);
}

const ADMIN_COLS = ['admincustomerid', 'admin_id', 'admincustomer_id'];
const OPTIONAL_STAFF_PAYMENT_COLS = new Set([
    'scheduledat',
    'expectedamount',
    'amountcheck',
    'amountdiff',
    'executedat'
]);
const OPTIONAL_STAFF_COLS = new Set([
    'paymenttype', 'paymentamount', 'paymentstartdate', 'paymentanchor', 'nextpaymentdate'
]);
const ALLOWED_PAYMENT_STATUSES = new Set(['paid', 'pending', 'unpaid', 'cancelled']);
const SCHEDULE_TAG_REGEX = /\[__SCHEDULED__:([^\]]+)\]/;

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

function toTiyin(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return 0;
    return Math.round(num * 100);
}

function fromTiyin(tiyin) {
    return Math.round(Number(tiyin) || 0) / 100;
}

function sumMoney(values) {
    const totalTiyin = (values || []).reduce((acc, v) => acc + toTiyin(v), 0);
    return fromTiyin(totalTiyin);
}

function formatMoneyUz(amount) {
    return Math.round(Number(amount) || 0).toLocaleString('uz-UZ');
}

function extractScheduleTag(note) {
    if (!note) return null;
    const match = String(note).match(SCHEDULE_TAG_REGEX);
    if (!match || !match[1]) return null;
    const d = new Date(match[1]);
    return isNaN(d.getTime()) ? null : d.toISOString();
}

function stripScheduleTag(note) {
    if (!note) return '';
    return String(note).replace(/\s*\[__SCHEDULED__:[^\]]+\]\s*/g, ' ').trim();
}

function encodeScheduleTag(note, scheduledIso) {
    const clean = stripScheduleTag(note);
    if (!scheduledIso) return clean;
    return clean ? `${clean}\n[__SCHEDULED__:${scheduledIso}]` : `[__SCHEDULED__:${scheduledIso}]`;
}

function evaluateStaffAmount(actualAmount, staffSalary) {
    const actualTiyin = toTiyin(actualAmount);
    const expectedNum = Number(staffSalary || 0);
    const expectedTiyin = Number.isFinite(expectedNum) && expectedNum > 0 ? toTiyin(expectedNum) : 0;

    if (expectedTiyin <= 0) {
        return {
            expectedAmount: 0,
            amountCheck: 'unknown',
            amountDiff: 0,
            amountCheckMessage: 'Xodim profilida oylik maosh belgilanmagan'
        };
    }

    const diffTiyin = actualTiyin - expectedTiyin;
    const diff = fromTiyin(diffTiyin);

    if (diffTiyin === 0) {
        return {
            expectedAmount: fromTiyin(expectedTiyin),
            amountCheck: 'exact',
            amountDiff: 0,
            amountCheckMessage: "To'liq maosh summasi"
        };
    }

    if (diffTiyin < 0) {
        return {
            expectedAmount: fromTiyin(expectedTiyin),
            amountCheck: 'underpaid',
            amountDiff: diff,
            amountCheckMessage: `Maoshdan ${formatMoneyUz(Math.abs(diff))} so'm kam`
        };
    }

    return {
        expectedAmount: fromTiyin(expectedTiyin),
        amountCheck: 'overpaid',
        amountDiff: diff,
        amountCheckMessage: `Maoshdan ${formatMoneyUz(diff)} so'm ko'p`
    };
}

function extractMissingColumn(error) {
    if (!error) return null;
    const msg = `${error.message || ''} ${error.details || ''} ${error.hint || ''}`;
    const pgrstMatch = msg.match(/Could not find the '([^']+)' column/i);
    if (pgrstMatch && pgrstMatch[1]) return pgrstMatch[1];
    const pgMatch = msg.match(/column "([^"]+)" of relation "[^"]+" does not exist/i);
    if (pgMatch && pgMatch[1]) return pgMatch[1];
    return null;
}

async function safeWriteStaff(mode, payload, id = null) {
    const data = { ...payload };
    for (let i = 0; i <= OPTIONAL_STAFF_COLS.size + 1; i++) {
        const res = mode === 'insert'
            ? await supabase.from('staff').insert(data)
            : await supabase.from('staff').update(data).eq('id', String(id));
        if (!res.error) return res;

        const missingCol = extractMissingColumn(res.error);
        if (missingCol && OPTIONAL_STAFF_COLS.has(missingCol.toLowerCase())) {
            const key = Object.keys(data).find(k => k.toLowerCase() === missingCol.toLowerCase());
            if (key) {
                delete data[key];
                continue;
            }
        }
        throw res.error;
    }
}

async function safeInsertStaffPayment(payload) {
    const cleanPayload = { ...payload };
    let lastError = null;

    for (let i = 0; i <= OPTIONAL_STAFF_PAYMENT_COLS.size + 1; i++) {
        const { error } = await supabase.from('staffpayments').insert(cleanPayload);
        if (!error) return { data: cleanPayload, error: null };

        lastError = error;
        const missingCol = extractMissingColumn(error);
        if (missingCol && OPTIONAL_STAFF_PAYMENT_COLS.has(missingCol.toLowerCase())) {
            const key = Object.keys(cleanPayload).find(k => k.toLowerCase() === missingCol.toLowerCase());
            if (key) {
                if (key.toLowerCase() === 'scheduledat' && cleanPayload[key]) {
                    cleanPayload.note = encodeScheduleTag(cleanPayload.note, cleanPayload[key]);
                }
                delete cleanPayload[key];
                continue;
            }
        }
        break;
    }

    return { data: cleanPayload, error: lastError };
}

async function safeUpdateStaffPayment(paymentId, staffId, payload) {
    const cleanPayload = { ...payload };
    let lastError = null;

    for (let i = 0; i <= OPTIONAL_STAFF_PAYMENT_COLS.size + 1; i++) {
        const { error } = await supabase
            .from('staffpayments')
            .update(cleanPayload)
            .eq('id', String(paymentId))
            .eq('staffid', String(staffId));

        if (!error) return { data: cleanPayload, error: null };

        lastError = error;
        const missingCol = extractMissingColumn(error);
        if (missingCol && OPTIONAL_STAFF_PAYMENT_COLS.has(missingCol.toLowerCase())) {
            const key = Object.keys(cleanPayload).find(k => k.toLowerCase() === missingCol.toLowerCase());
            if (key) {
                if (key.toLowerCase() === 'scheduledat' && cleanPayload[key]) {
                    cleanPayload.note = encodeScheduleTag(cleanPayload.note, cleanPayload[key]);
                }
                delete cleanPayload[key];
                continue;
            }
        }
        break;
    }

    return { data: cleanPayload, error: lastError };
}

async function recalculateStaffTotals(staffId) {
    const { data: allPaid } = await supabase
        .from('staffpayments')
        .select('amount, paidat, createdat, status')
        .eq('staffid', String(staffId))
        .eq('status', 'paid');

    const paidRows = allPaid || [];
    const totalPaid = sumMoney(paidRows.map(p => p.amount));

    let latestPaidAt = null;
    if (paidRows.length > 0) {
        const sorted = [...paidRows].sort(
            (a, b) => new Date(pick(b, 'paidat', 'paidAt', 'createdat', 'createdAt') || 0) -
                      new Date(pick(a, 'paidat', 'paidAt', 'createdat', 'createdAt') || 0)
        );
        latestPaidAt = pick(sorted[0], 'paidat', 'paidAt', 'createdat', 'createdAt') || null;
    }

    await supabase
        .from('staff')
        .update({
            paidamount: totalPaid,
            lastpayment: latestPaidAt,
            updatedat: new Date().toISOString()
        })
        .eq('id', String(staffId));

    return { totalPaid, latestPaidAt };
}

function toClientStaffPayment(row, staff) {
    if (!row) return null;
    const rawNote = row.note || '';
    const scheduledFromCol = pick(row, 'scheduledat', 'scheduledAt');
    const scheduledFromNote = extractScheduleTag(rawNote);
    const scheduledAt = scheduledFromCol || scheduledFromNote || null;

    const storedExpected = pick(row, 'expectedamount', 'expectedAmount');
    const profileSalary = Number(staff?.salary || 0);
    const baseExpected = (storedExpected !== undefined && storedExpected !== null && Number(storedExpected) > 0)
        ? Number(storedExpected)
        : profileSalary;

    const evalRes = evaluateStaffAmount(row.amount, baseExpected);

    return {
        ...row,
        id: String(rowId(row)),
        _id: String(rowId(row)),
        staffId: pick(row, 'staffid', 'staffId'),
        staffid: pick(row, 'staffid', 'staffId'),
        adminCustomerId: pick(row, 'admincustomerid', 'adminCustomerId'),
        admincustomerid: pick(row, 'admincustomerid', 'adminCustomerId'),
        staffName: pick(row, 'staffname', 'staffName') || pick(staff, 'fullname', 'fullName') || '',
        staffname: pick(row, 'staffname', 'staffName') || pick(staff, 'fullname', 'fullName') || '',
        staffPosition: pick(row, 'staffposition', 'staffPosition') || staff?.position || '',
        staffposition: pick(row, 'staffposition', 'staffPosition') || staff?.position || '',
        paymentMethod: pick(row, 'paymentmethod', 'paymentMethod'),
        paymentmethod: pick(row, 'paymentmethod', 'paymentMethod'),
        note: stripScheduleTag(rawNote),
        scheduledAt,
        scheduledat: scheduledAt,
        executedAt: pick(row, 'executedat', 'executedAt') || null,
        executedat: pick(row, 'executedat', 'executedAt') || null,
        expectedAmount: evalRes.expectedAmount,
        expectedamount: evalRes.expectedAmount,
        amountCheck: evalRes.amountCheck,
        amountcheck: evalRes.amountCheck,
        amountDiff: evalRes.amountDiff,
        amountdiff: evalRes.amountDiff,
        amountCheckMessage: evalRes.amountCheckMessage,
        paidAt: pick(row, 'paidat', 'paidAt'),
        paidat: pick(row, 'paidat', 'paidAt'),
        createdAt: pick(row, 'createdat', 'createdAt'),
        createdat: pick(row, 'createdat', 'createdAt'),
        updatedAt: pick(row, 'updatedat', 'updatedAt'),
        updatedat: pick(row, 'updatedat', 'updatedAt')
    };
}

async function getStaff(id, userId) {
    for (const col of ADMIN_COLS) {
        const { data, error } = await supabase.from('staff').select('*').eq('id', id).eq(col, userId).maybeSingle();
        if (!error && data) return data;
        if (error && error.code !== '42703') break;
    }
    const { data } = await supabase.from('staff').select('*').eq('id', id).maybeSingle();
    if (data && String(adminVal(data)) === String(userId)) return data;
    if (data && !adminVal(data)) return data;
    return null;
}

// Faol xodimning muddati o'tgan, lekin qarz yozuvi yo'q holat
function isOverdueWithoutDebt(row, debtInfo) {
    const due = Date.parse(pick(row, 'nextpaymentdate', 'nextPaymentDate') || '');
    return (row.status || 'active') === 'active' && due <= Date.now() && !(debtInfo && debtInfo.unpaidCount > 0);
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

// To'lov: avval qarz yozuvlari yaratiladi, keyin yopiladi.
// Sana hali ham o'tmishda qolsa, bitta davrga suriladi.
async function settleStaffPayment({ userId, staffId, amount, paymentId, paidAt }) {
    await processDueDebts({ adminId: userId, entityType: 'staff', entityId: staffId });
    const before = await getDebtsSummaryMap(userId, 'staff');
    const hadDebt = (before.byEntity[`staff:${String(staffId)}`]?.unpaidCount || 0) > 0;

    await applyPaymentToOldestDebts({
        adminId: userId,
        entityType: 'staff',
        entityId: staffId,
        amount,
        paymentId,
        paidAt
    });

    if (hadDebt) return;

    const row = await getStaff(staffId, userId);
    if (!row || !isOverdueWithoutDebt(row, null)) return;

    const price = Number(pick(row, 'paymentamount', 'paymentAmount')) || Number(row.salary || 0);
    if (toTiyin(amount) < toTiyin(price)) return;

    const next = addPeriod(
        pick(row, 'nextpaymentdate', 'nextPaymentDate'),
        normalizePaymentType(pick(row, 'paymenttype', 'paymentType'))
    );
    await safeWriteStaff('update', { nextpaymentdate: next.toISOString(), updatedat: new Date().toISOString() }, staffId);
}

function toClient(row, debtInfo = null) {
    if (!row) return row;
    const pAmount = Number(pick(row, 'paymentamount', 'paymentAmount')) || Number(row.salary || 0);
    const out = {
        ...row,
        _id: String(rowId(row)),
        id: String(rowId(row)),
        fullName: pick(row, 'fullname', 'fullName') || '',
        fullname: pick(row, 'fullname', 'fullName') || '',
        birthDate: pick(row, 'birthdate', 'birthDate') || '',
        workDays: pick(row, 'workdays', 'workDays') || [],
        paidAmount: pick(row, 'paidamount', 'paidAmount') || 0,
        lastPayment: pick(row, 'lastpayment', 'lastPayment') || null,
        paymentType: normalizePaymentType(pick(row, 'paymenttype', 'paymentType')),
        paymentAmount: pAmount,
        paymentStartDate: pick(row, 'paymentstartdate', 'paymentStartDate') || null,
        paymentAnchor: pick(row, 'paymentanchor', 'paymentAnchor') || null,
        nextPaymentDate: pick(row, 'nextpaymentdate', 'nextPaymentDate') || null,
        unpaidDebtCount: isOverdueWithoutDebt(row, debtInfo) ? 1 : (debtInfo?.unpaidCount || 0),
        unpaidDebtAmount: isOverdueWithoutDebt(row, debtInfo) ? pAmount : (debtInfo?.unpaidAmount || 0),
        createdAt: pick(row, 'createdat', 'createdAt') || null,
        updatedAt: pick(row, 'updatedat', 'updatedAt') || null
    };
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

// ============================================================
// GET /api/staff — barcha xodimlar + qarzlar
// ============================================================
router.get('/', authAdminCustomer, async (req, res) => {
    try {
        const userId = req.userId;
        const { search, position, status } = req.query;

        const syncRes = await processDueDebts({ adminId: userId, entityType: 'staff' });

        const [{ data, error }, debtSummary] = await Promise.all([
            supabase.from('staff').select('*').limit(500),
            getDebtsSummaryMap(userId, 'staff')
        ]);
        if (error) throw error;

        let staff = (data || []).filter(s => String(adminVal(s)) === String(userId));
        if (position && position !== 'all') staff = staff.filter(s => (s.position || '') === position);
        if (status && status !== 'all') staff = staff.filter(s => (s.status || '') === status);

        staff.sort((a, b) => new Date(pick(b, 'createdat', 'createdAt', 'created_at') || 0) - new Date(pick(a, 'createdat', 'createdAt', 'created_at') || 0));

        if (search) {
            const q = search.toLowerCase();
            staff = staff.filter(s =>
                (pick(s, 'fullname', 'fullName') || '').toLowerCase().includes(q) ||
                (s.position || '').toLowerCase().includes(q) ||
                (s.phone || '').toLowerCase().includes(q)
            );
        }

        let extraCount = 0;
        let extraAmount = 0;
        staff = staff.map(s => {
            const sid = String(rowId(s));
            const info = debtSummary.byEntity[`staff:${sid}`] || { unpaidCount: 0, unpaidAmount: 0 };
            const out = toClient(s, info);
            if (isOverdueWithoutDebt(s, info)) {
                extraCount += 1;
                extraAmount += out.unpaidDebtAmount;
            }
            return out;
        });

        res.json({
            success: true,
            count: staff.length,
            totalUnpaidDebtCount: debtSummary.totalUnpaidCount + extraCount,
            totalUnpaidDebtAmount: sumMoney([debtSummary.totalUnpaidAmount, extraAmount]),
            serverNow: syncRes?.serverNow || new Date().toISOString(),
            debtSyncError: syncRes?.syncError || null,
            data: staff
        });
    } catch (error) {
        console.error('❌ Staff:', error);
        res.json({
            success: true,
            count: 0,
            totalUnpaidDebtCount: 0,
            totalUnpaidDebtAmount: 0,
            serverNow: new Date().toISOString(),
            debtSyncError: error.message || null,
            data: []
        });
    }
});

// ============================================================
// PUT /api/staff/:id/location — manzil saqlash
// ============================================================
router.put('/:id/location', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const { latitude, longitude, radius } = req.body;

        if (!id) return res.status(400).json({ success: false, message: 'ID xato!' });
        if (latitude === undefined || longitude === undefined) return res.status(400).json({ success: false, message: 'Majburiy!' });

        const lat = parseFloat(latitude), lng = parseFloat(longitude), rad = parseInt(radius) || 100;
        if (isNaN(lat) || lat < -90 || lat > 90) return res.status(400).json({ success: false, message: 'Kenglik xato!' });
        if (isNaN(lng) || lng < -180 || lng > 180) return res.status(400).json({ success: false, message: 'Uzunlik xato!' });
        if (rad < 10 || rad > 5000) return res.status(400).json({ success: false, message: 'Radius 10-5000!' });

        const staff = await getStaff(id, userId);
        if (!staff) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        const loc = { latitude: lat, longitude: lng, radius: rad, updatedat: new Date().toISOString() };
        const { error } = await supabase.from('staff').update({ location: loc, updatedat: new Date().toISOString() }).eq('id', id);
        if (error) throw error;
        res.json({ success: true, message: 'Saqlandi!', location: { latitude: lat, longitude: lng, radius: rad } });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Xato: ' + error.message });
    }
});

// ============================================================
// POST /api/staff/:id/avatar — avatar yuklash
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

        const staff = await getStaff(id, userId);
        if (!staff) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        if (staff.avatar) {
            const oldKey = extractKeyFromUrl(staff.avatar);
            if (oldKey) await deleteFromR2(oldKey);
        }

        const { publicUrl } = await processAndUploadAvatar(req.file.buffer, 'staff', id, req.file.mimetype);
        const { error } = await supabase.from('staff').update({ avatar: publicUrl, updatedat: new Date().toISOString() }).eq('id', id);
        if (error) throw error;
        res.json({ success: true, message: 'Yuklandi!', avatar: publicUrl });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Xato: ' + error.message });
    }
});

// ============================================================
// DELETE /api/staff/:id/avatar — avatar o'chirish
// ============================================================
router.delete('/:id/avatar', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        if (!id) return res.status(400).json({ success: false, message: 'ID xato!' });

        const staff = await getStaff(id, userId);
        if (!staff) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        if (staff.avatar) {
            const key = extractKeyFromUrl(staff.avatar);
            if (key) await deleteFromR2(key);
        }
        await supabase.from('staff').update({ avatar: null, updatedat: new Date().toISOString() }).eq('id', id);
        res.json({ success: true, message: "O'chirildi!" });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// GET /api/staff/:id/attendance — davomat tarixi
// ============================================================
router.get('/:id/attendance', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const { dateFrom, dateTo, date, limit } = req.query;
        const userId = req.userId;

        if (!id) return res.status(400).json({ success: false, message: 'ID xato!' });

        const staff = await getStaff(id, userId);
        if (!staff) return res.status(403).json({ success: false, message: "Ruxsat yo'q!" });

        const { data: all } = await supabase.from('attendances').select('*').limit(500);
        let list = (all || []).filter(a => {
            const sid = pick(a, 'staffid', 'staffId', 'staff_id');
            if (String(sid) !== String(id)) return false;
            if ((a.type || '') !== 'staff') return false;
            if (date && String(a.date).split('T')[0] !== String(date).split('T')[0]) return false;
            if (dateFrom && String(a.date).split('T')[0] < String(dateFrom).split('T')[0]) return false;
            if (dateTo && String(a.date).split('T')[0] > String(dateTo).split('T')[0]) return false;
            if (!date && !dateFrom && !dateTo) {
                const thirtyDaysAgo = new Date();
                thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
                if (new Date(a.date) < thirtyDaysAgo) return false;
            }
            return true;
        });

        list.sort((a, b) => new Date(b.date) - new Date(a.date));
        const maxLimit = parseInt(limit) || 100;
        list = list.slice(0, maxLimit);

        const stats = {
            total: list.length,
            present: list.filter(a => attStatusOf(a) === 'present').length,
            absent_reason: list.filter(a => attStatusOf(a) === 'absent_reason').length,
            absent: list.filter(a => attStatusOf(a) === 'absent').length
        };
        const attendancePercent = stats.total > 0 ? Math.round((stats.present / stats.total) * 100) : 0;

        res.json({ success: true, count: list.length, stats: { ...stats, percent: attendancePercent }, data: list });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// GET /api/staff/:id/payments — bitta xodim to'lovlari
// ============================================================
router.get('/:id/payments', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        if (!id) return res.status(400).json({ success: false, message: 'ID xato!' });

        if (typeof paymentScheduler.processDueScheduledPayments === 'function') {
            await paymentScheduler.processDueScheduledPayments(userId);
        }

        const staff = await getStaff(id, userId);
        if (!staff) return res.status(403).json({ success: false, message: "Ruxsat yo'q!" });

        const { data: all } = await supabase.from('staffpayments').select('*').limit(500);
        const payments = (all || [])
            .filter(p => String(pick(p, 'staffid', 'staffId', 'staff_id')) === String(id))
            .map(p => toClientStaffPayment(p, staff));

        payments.sort((a, b) => new Date(pick(b, 'paidat', 'paidAt') || 0) - new Date(pick(a, 'paidat', 'paidAt') || 0));
        res.json({ success: true, count: payments.length, data: payments });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// POST /api/staff/:id/payments — yangi xodim to'lovi
// ============================================================
router.post('/:id/payments', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const { amount, month, paymentMethod, note, status, paidAt, scheduledAt } = req.body;

        if (!id) return res.status(400).json({ success: false, message: 'ID xato!' });

        const parsedAmount = Number(amount);
        if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
            return res.status(400).json({ success: false, message: 'Summa 0 dan katta bolishi kerak!' });
        }
        if (!month) return res.status(400).json({ success: false, message: 'Oy majburiy!' });
        if (!paymentMethod) return res.status(400).json({ success: false, message: "To'lov usuli majburiy!" });

        const staff = await getStaff(id, userId);
        if (!staff) return res.status(403).json({ success: false, message: "Ruxsat yo'q!" });

        const effectiveStatus = ALLOWED_PAYMENT_STATUSES.has(status) ? status : 'paid';
        const nowIso = new Date().toISOString();

        let scheduledIso = null;
        if (effectiveStatus === 'pending' && scheduledAt) {
            const sd = new Date(scheduledAt);
            if (isNaN(sd.getTime())) {
                return res.status(400).json({ success: false, message: "Rejalashtirilgan sana va vaqt noto'g'ri!" });
            }
            scheduledIso = sd.toISOString();
        }

        let paymentDate = paidAt ? new Date(paidAt) : (scheduledIso ? new Date(scheduledIso) : new Date());
        if (isNaN(paymentDate.getTime())) paymentDate = new Date();

        const evalRes = evaluateStaffAmount(parsedAmount, staff.salary);
        const cleanNote = stripScheduleTag(note || '');

        const payment = {
            id: crypto.randomUUID(),
            staffid: String(id),
            admincustomerid: String(userId),
            staffname: pick(staff, 'fullname', 'fullName') || '',
            staffposition: staff.position || '',
            amount: fromTiyin(toTiyin(parsedAmount)),
            month: String(month).trim(),
            paymentmethod: String(paymentMethod).trim(),
            note: cleanNote,
            status: effectiveStatus,
            scheduledat: scheduledIso,
            executedat: effectiveStatus === 'paid' ? nowIso : null,
            expectedamount: evalRes.expectedAmount,
            amountcheck: evalRes.amountCheck,
            amountdiff: evalRes.amountDiff,
            paidat: paymentDate.toISOString(),
            createdat: nowIso,
            updatedat: nowIso
        };

        const { error } = await safeInsertStaffPayment(payment);
        if (error) throw error;

        // To'lov saqlandi. Keyingi qadamdagi xato uni "saqlanmadi" qilib ko'rsatmasin,
        // aks holda qayta bosilib, to'lov ikki marta yoziladi.
        let warning = null;
        try {
            if (effectiveStatus === 'paid') {
                await settleStaffPayment({
                    userId,
                    staffId: id,
                    amount: payment.amount,
                    paymentId: payment.id,
                    paidAt: payment.paidat
                });
            } else if (effectiveStatus === 'pending' && scheduledIso && new Date(scheduledIso).getTime() <= Date.now()) {
                if (typeof paymentScheduler.processDueScheduledPayments === 'function') {
                    await paymentScheduler.processDueScheduledPayments(userId);
                }
            }

            await recalculateStaffTotals(id);
        } catch (postError) {
            warning = postError.message || String(postError);
            console.error("❌ To'lov saqlandi, lekin qarz/jami yangilanmadi:", postError);
        }

        const { data: freshRow } = await supabase.from('staffpayments').select('*').eq('id', payment.id).maybeSingle();
        const finalData = toClientStaffPayment(freshRow || payment, staff);

        res.status(201).json({
            success: true,
            message: effectiveStatus === 'pending' && scheduledIso ? "Rejalashtirilgan to'lov yaratildi!" : "Qo'shildi!",
            data: finalData,
            warning
        });
    } catch (error) {
        console.error('❌ Staff payment POST xatosi:', error);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + (error.message || error), error: error.message });
    }
});

// ============================================================
// PUT /api/staff/:id/payments/:paymentId — to'lovni yangilash
// ============================================================
router.put('/:id/payments/:paymentId', authAdminCustomer, async (req, res) => {
    try {
        const { id, paymentId } = req.params;
        const userId = req.userId;
        const { status, amount, month, note, paymentMethod, paidAt, scheduledAt } = req.body;

        if (!id || !paymentId) return res.status(400).json({ success: false, message: 'ID xato!' });

        const staff = await getStaff(id, userId);
        if (!staff) return res.status(403).json({ success: false, message: "Ruxsat yo'q!" });

        const { data: existing } = await supabase
            .from('staffpayments')
            .select('*')
            .eq('id', String(paymentId))
            .eq('staffid', String(id))
            .maybeSingle();

        if (!existing) return res.status(404).json({ success: false, message: "To'lov topilmadi!" });

        const nowIso = new Date().toISOString();
        const nextStatus = status && ALLOWED_PAYMENT_STATUSES.has(status) ? status : (existing.status || 'paid');
        const nextAmount = (amount !== undefined && amount !== null && amount !== '')
            ? Number(amount)
            : Number(existing.amount || 0);

        if (!Number.isFinite(nextAmount) || nextAmount <= 0) {
            return res.status(400).json({ success: false, message: 'Summa 0 dan katta bolishi kerak!' });
        }

        const evalRes = evaluateStaffAmount(nextAmount, staff.salary);
        const existingScheduled = pick(existing, 'scheduledat', 'scheduledAt') || extractScheduleTag(existing.note);

        let nextScheduledIso = null;
        if (nextStatus === 'pending') {
            if (scheduledAt) {
                const sd = new Date(scheduledAt);
                if (isNaN(sd.getTime())) {
                    return res.status(400).json({ success: false, message: "Rejalashtirilgan sana va vaqt noto'g'ri!" });
                }
                nextScheduledIso = sd.toISOString();
            } else if (scheduledAt === null || scheduledAt === '') {
                nextScheduledIso = null;
            } else {
                nextScheduledIso = existingScheduled || null;
            }
        }

        const baseNote = note !== undefined ? stripScheduleTag(note) : stripScheduleTag(existing.note || '');
        const updateData = {
            status: nextStatus,
            amount: fromTiyin(toTiyin(nextAmount)),
            note: baseNote,
            scheduledat: nextStatus === 'pending' ? nextScheduledIso : null,
            expectedamount: evalRes.expectedAmount,
            amountcheck: evalRes.amountCheck,
            amountdiff: evalRes.amountDiff,
            updatedat: nowIso
        };

        if (month) updateData.month = String(month).trim();
        if (paymentMethod) updateData.paymentmethod = String(paymentMethod).trim();

        if (paidAt) {
            const pd = new Date(paidAt);
            if (!isNaN(pd.getTime())) updateData.paidat = pd.toISOString();
        } else if (nextStatus === 'pending' && nextScheduledIso) {
            updateData.paidat = nextScheduledIso;
        } else if (nextStatus === 'paid' && existing.status !== 'paid') {
            updateData.paidat = nowIso;
        }

        if (nextStatus === 'paid' && existing.status !== 'paid') {
            updateData.executedat = nowIso;
        } else if (nextStatus !== 'paid') {
            updateData.executedat = null;
        }

        const { error } = await safeUpdateStaffPayment(paymentId, id, updateData);
        if (error) throw error;

        if (existing.status !== 'paid' && nextStatus === 'paid') {
            await settleStaffPayment({
                userId,
                staffId: id,
                amount: updateData.amount,
                paymentId: String(paymentId),
                paidAt: updateData.paidat || nowIso
            });
        } else if (nextStatus === 'pending' && nextScheduledIso && new Date(nextScheduledIso).getTime() <= Date.now()) {
            if (typeof paymentScheduler.processDueScheduledPayments === 'function') {
                await paymentScheduler.processDueScheduledPayments(userId);
            }
        }

        await recalculateStaffTotals(id);

        const { data: updated } = await supabase.from('staffpayments').select('*').eq('id', String(paymentId)).maybeSingle();
        res.json({ success: true, message: 'Yangilandi!', data: toClientStaffPayment(updated, staff) });
    } catch (error) {
        console.error('❌ Staff payment PUT xatosi:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// DELETE /api/staff/:id/payments/:paymentId — to'lovni o'chirish
// ============================================================
router.delete('/:id/payments/:paymentId', authAdminCustomer, async (req, res) => {
    try {
        const { id, paymentId } = req.params;
        const userId = req.userId;

        if (!id || !paymentId) return res.status(400).json({ success: false, message: 'ID xato!' });

        const staff = await getStaff(id, userId);
        if (!staff) return res.status(403).json({ success: false, message: "Ruxsat yo'q!" });

        const { data: deleted } = await supabase
            .from('staffpayments')
            .delete()
            .eq('id', String(paymentId))
            .eq('staffid', String(id))
            .select('id');

        if (!deleted || deleted.length === 0) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        await recalculateStaffTotals(id);

        res.json({ success: true, message: "O'chirildi!" });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// GET /api/staff/:id — bitta xodim + to'lovlar + qarzlar
// ============================================================
router.get('/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        if (!id) return res.status(400).json({ success: false, message: 'ID xato!' });

        if (typeof paymentScheduler.processDueScheduledPayments === 'function') {
            await paymentScheduler.processDueScheduledPayments(userId);
        }
        const syncRes = await processDueDebts({ adminId: userId, entityType: 'staff', entityId: id });

        const staff = await getStaff(id, userId);
        if (!staff) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        const [{ data: allPay }, debtSummary] = await Promise.all([
            supabase.from('staffpayments').select('*').limit(500),
            getDebtsSummaryMap(userId, 'staff')
        ]);

        const payments = (allPay || [])
            .filter(p => String(pick(p, 'staffid', 'staffId', 'staff_id')) === String(id))
            .map(p => toClientStaffPayment(p, staff));

        payments.sort((a, b) => new Date(pick(b, 'paidat', 'paidAt') || 0) - new Date(pick(a, 'paidat', 'paidAt') || 0));

        const info = debtSummary.byEntity[`staff:${String(id)}`] || { unpaidCount: 0, unpaidAmount: 0, debts: [] };

        res.json({
            success: true,
            serverNow: syncRes?.serverNow || new Date().toISOString(),
            debtSyncError: syncRes?.syncError || null,
            data: {
                ...toClient(staff, info),
                paymentHistory: payments,
                debts: info.debts
            }
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// POST /api/staff — yangi xodim
// ============================================================
router.post('/', authAdminCustomer, async (req, res) => {
    try {
        const userId = req.userId;
        const {
            fullName, position, phone, salary, status, gender,
            birthDate, description, workDays,
            botToken, channelId, botPassword,
            paymentType, paymentAmount, paymentStartDate
        } = req.body;

        const parsedAmount = Number(paymentAmount !== undefined ? paymentAmount : salary);
        if (!fullName || !position || !parsedAmount) return res.status(400).json({ success: false, message: 'Majburiy maydonlar!' });
        if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) return res.status(400).json({ success: false, message: 'Summa 0 dan katta!' });

        let telegramData = null;

        if (botToken && channelId && botPassword) {
            if (!/^-?\d+$/.test(channelId)) {
                return res.status(400).json({ success: false, message: 'Kanal ID faqat raqamlardan!' });
            }
            if (botPassword.length < 6) {
                return res.status(400).json({ success: false, message: 'Parol kamida 6 ta belgi!' });
            }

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

            telegramData = {
                botToken: encryptToken(botToken),
                channelId: channelId,
                botPassword: hashedPassword,
                botUsername: adminCheck.botUsername,
                botName: adminCheck.botName,
                botId: adminCheck.botId,
                channelTitle: adminCheck.channelTitle,
                verified: true,
                webhookSet: true,
                createdat: new Date().toISOString(),
                updatedat: new Date().toISOString()
            };
        }

        const nextStatus = status || 'active';
        const roundedAmount = Math.round(parsedAmount);
        const scheduleFields = buildPaymentScheduleFields({
            paymentType,
            paymentAmount: roundedAmount,
            paymentStartDate,
            existingRow: null,
            nextStatus
        });

        const staff = {
            id: crypto.randomUUID(),
            fullname: fullName.trim(),
            position,
            phone: phone || '',
            salary: roundedAmount,
            status: nextStatus,
            gender: gender || '',
            birthdate: birthDate || null,
            description: description || '',
            workdays: workDays || [],
            admincustomerid: userId,
            paidamount: 0,
            lastpayment: null,
            avatar: null,
            location: null,
            telegram: telegramData || null,
            ...scheduleFields,
            createdat: new Date().toISOString(),
            updatedat: new Date().toISOString()
        };

        await safeWriteStaff('insert', staff);

        let syncRes = null;
        if (nextStatus === 'active' && staff.nextpaymentdate) {
            syncRes = await processDueDebts({ adminId: userId, entityType: 'staff', entityId: staff.id });
        }

        const [fresh, debtSummary] = await Promise.all([
            getStaff(staff.id, userId),
            getDebtsSummaryMap(userId, 'staff')
        ]);
        const info = debtSummary.byEntity[`staff:${String(staff.id)}`] || { unpaidCount: 0, unpaidAmount: 0 };

        res.status(201).json({
            success: true,
            message: telegramData
                ? '✅ Xodim va bot sozlamalari yaratildi!'
                : '✅ Xodim yaratildi!',
            serverNow: syncRes?.serverNow || new Date().toISOString(),
            debtSyncError: syncRes?.syncError || null,
            data: toClient(fresh || staff, info)
        });
    } catch (error) {
        console.error('❌ Staff create xatosi:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// PUT /api/staff/:id — xodimni yangilash
// ============================================================
router.put('/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const {
            fullName, position, phone, salary, status, gender,
            birthDate, description, workDays, paidAmount, lastPayment,
            botToken, channelId, botPassword,
            paymentType, paymentAmount, paymentStartDate
        } = req.body;

        if (!id) return res.status(400).json({ success: false, message: 'ID xato!' });

        const existing = await getStaff(id, userId);
        if (!existing) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        const rawAmt = paymentAmount !== undefined && paymentAmount !== null && paymentAmount !== ''
            ? paymentAmount
            : salary;
        const parsedSalary = rawAmt !== undefined && rawAmt !== null && rawAmt !== ''
            ? Number(rawAmt)
            : Number(existing.salary || 0);

        const nextStatus = status || existing.status || 'active';
        const finalAmount = Number.isFinite(parsedSalary) && parsedSalary > 0 ? Math.round(parsedSalary) : existing.salary;

        const scheduleFields = buildPaymentScheduleFields({
            paymentType,
            paymentAmount: finalAmount,
            paymentStartDate,
            existingRow: existing,
            nextStatus
        });

        const updateData = {
            fullname: fullName?.trim() || pick(existing, 'fullname', 'fullName'),
            position: position || existing.position,
            phone: phone !== undefined ? phone : (existing.phone || ''),
            salary: finalAmount,
            status: nextStatus,
            gender: gender !== undefined ? gender : existing.gender || '',
            birthdate: birthDate !== undefined ? birthDate : pick(existing, 'birthdate', 'birthDate') || null,
            description: description !== undefined ? description : existing.description || '',
            workdays: workDays !== undefined ? workDays : pick(existing, 'workdays', 'workDays') || [],
            ...scheduleFields,
            updatedat: new Date().toISOString()
        };

        if (paidAmount !== undefined) updateData.paidamount = Number(paidAmount) || 0;
        if (lastPayment !== undefined) updateData.lastpayment = lastPayment ? new Date(lastPayment).toISOString() : null;

        if (botToken && channelId && botPassword && botPassword.length >= 6) {
            if (!/^-?\d+$/.test(channelId)) {
                return res.status(400).json({ success: false, message: 'Kanal ID faqat raqamlardan!' });
            }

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

            updateData.telegram = {
                ...(existing.telegram || {}),
                botToken: encryptToken(botToken),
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
        }

        await safeWriteStaff('update', updateData, id);

        let syncRes = null;
        if (nextStatus === 'active' && (updateData.nextpaymentdate || existing.nextpaymentdate)) {
            syncRes = await processDueDebts({ adminId: userId, entityType: 'staff', entityId: id });
        }

        const [updated, debtSummary] = await Promise.all([
            getStaff(id, userId),
            getDebtsSummaryMap(userId, 'staff')
        ]);
        const info = debtSummary.byEntity[`staff:${String(id)}`] || { unpaidCount: 0, unpaidAmount: 0 };

        res.json({
            success: true,
            message: 'Yangilandi!',
            serverNow: syncRes?.serverNow || new Date().toISOString(),
            debtSyncError: syncRes?.syncError || null,
            data: toClient(updated || existing, info)
        });
    } catch (error) {
        console.error('❌ Staff update xatosi:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// DELETE /api/staff/:id — xodimni o'chirish
// ============================================================
router.delete('/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        if (!id) return res.status(400).json({ success: false, message: 'ID xato!' });

        const existing = await getStaff(id, userId);
        if (!existing) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        if (existing.avatar) {
            const key = extractKeyFromUrl(existing.avatar);
            if (key) await deleteFromR2(key);
        }

        if (existing.telegram?.botToken) {
            try {
                const decrypted = decryptToken(existing.telegram.botToken);
                if (decrypted) await telegramBot.deleteWebhook(decrypted);
            } catch (e) {}
        }

        await supabase.from('debts').delete().eq('entitytype', 'staff').eq('entityid', String(id));
        await supabase.from('staff').delete().eq('id', id);
        await supabase.from('staffpayments').delete().eq('staffid', id);
        await supabase.from('attendances').delete().eq('staffid', id);
        await supabase.from('telegramusers').delete().eq('usertype', 'staff').eq('linkedentityid', id);

        res.json({ success: true, message: "O'chirildi!" });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// POST /api/staff/:id/telegram — xodim bot sozlamalari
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

        const staff = await getStaff(id, userId);
        if (!staff) return res.status(404).json({ success: false, message: 'Xodim topilmadi!' });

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
            ...(staff.telegram || {}),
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

        const { error } = await supabase.from('staff').update({ telegram: telegramData, updatedat: new Date().toISOString() }).eq('id', id);
        if (error) throw error;

        res.json({
            success: true,
            message: '✅ Xodim bot sozlamalari saqlandi!',
            telegram: {
                botUsername: adminCheck.botUsername,
                botName: adminCheck.botName,
                channelId: channelId,
                channelTitle: adminCheck.channelTitle,
                verified: true
            }
        });
    } catch (error) {
        console.error('❌ Staff telegram xatosi:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

module.exports = router;
