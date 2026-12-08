// ============================================================
// STAFF PAYMENTS ROUTES (/api/staff-payments) - SUPABASE VERSIYA
// ⭐ Barcha xodim to'lovlari + scheduled payments + profil maoshi tekshiruvi
// ============================================================

const ex = require('ex' + 'press');
const router = ex.Router();
const { supabase } = require('../config/supabase');
const { authAdminCustomer } = require('../middleware/auth');
const {
    processDueScheduledPayments,
    evaluateAmountAgainstProfile,
    toSafeMoney,
    extractScheduledFromNote,
    stripScheduledMarker
} = require('../services/paymentScheduler');
const { fetchAllRows } = require('../services/debtService');

function pick(obj, ...names) {
    if (!obj) return undefined;
    for (const n of names) {
        if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    }
    return undefined;
}
function rowId(row) { return pick(row, 'id', '_id'); }

// ============================================================
// GET /api/staff-payments — barcha xodim to'lovlari
// ============================================================
router.get('/', authAdminCustomer, async (req, res) => {
    try {
        const userId = req.userId;
        const { status, search, paymentMethod, month } = req.query;

        await processDueScheduledPayments(userId);

        const [payRows, staffRows] = await Promise.all([
            fetchAllRows(() => supabase.from('staffpayments').select('*').order('id', { ascending: true })),
            fetchAllRows(() => supabase.from('staff').select('*').order('id', { ascending: true }))
        ]);

        const staffSalaryMap = {};
        const staffNameMap = {};
        staffRows
            .filter(s => String(pick(s, 'admincustomerid', 'adminCustomerId', 'admin_id', 'admincustomer_id')) === String(userId))
            .forEach(s => {
                const sid = String(rowId(s));
                staffSalaryMap[sid] = toSafeMoney(pick(s, 'paymentamount', 'paymentAmount') || s.salary || 0);
                staffNameMap[sid] = pick(s, 'fullname', 'fullName') || '';
            });

        let payments = payRows
            .filter(p => String(pick(p, 'admincustomerid', 'adminCustomerId')) === String(userId))
            .map(p => {
                const sid = String(pick(p, 'staffid', 'staffId') || '');
                const rawNote = p.note || '';
                const scheduledAt = pick(p, 'scheduledat', 'scheduledAt') || extractScheduledFromNote(rawNote) || null;
                const cleanNote = stripScheduledMarker(rawNote);
                const liveSalary = staffSalaryMap[sid] || 0;
                const expected = liveSalary > 0 ? liveSalary : toSafeMoney(pick(p, 'expectedamount', 'expectedAmount') || 0);
                const check = evaluateAmountAgainstProfile(p.amount, expected);

                return {
                    ...p,
                    id: String(rowId(p)),
                    _id: String(rowId(p)),
                    adminCustomerId: pick(p, 'admincustomerid', 'adminCustomerId'),
                    admincustomerid: pick(p, 'admincustomerid', 'adminCustomerId'),
                    staffId: sid,
                    staffid: sid,
                    staffName: pick(p, 'staffname', 'staffName') || staffNameMap[sid] || '',
                    staffname: pick(p, 'staffname', 'staffName') || staffNameMap[sid] || '',
                    paymentMethod: pick(p, 'paymentmethod', 'paymentMethod'),
                    paymentmethod: pick(p, 'paymentmethod', 'paymentMethod'),
                    paidAt: pick(p, 'paidat', 'paidAt'),
                    paidat: pick(p, 'paidat', 'paidAt'),
                    scheduledAt,
                    scheduledat: scheduledAt,
                    executedAt: pick(p, 'executedat', 'executedAt') || null,
                    expectedAmount: check.expectedAmount,
                    amountCheck: check.amountCheck,
                    amountDiff: check.amountDiff,
                    amountCheckMessage: check.message,
                    note: cleanNote,
                    createdAt: pick(p, 'createdat', 'createdAt'),
                    createdat: pick(p, 'createdat', 'createdAt'),
                    updatedAt: pick(p, 'updatedat', 'updatedAt'),
                    updatedat: pick(p, 'updatedat', 'updatedAt')
                };
            });

        if (status && status !== 'all') payments = payments.filter(p => p.status === status);
        if (paymentMethod && paymentMethod !== 'all') payments = payments.filter(p => pick(p, 'paymentmethod', 'paymentMethod') === paymentMethod);
        if (month) payments = payments.filter(p => p.month === month);

        payments.sort((a, b) =>
            new Date(pick(b, 'paidat', 'paidAt') || 0) - new Date(pick(a, 'paidat', 'paidAt') || 0) ||
            new Date(pick(b, 'createdat', 'createdAt') || 0) - new Date(pick(a, 'createdat', 'createdAt') || 0)
        );

        if (search) {
            const s = search.toLowerCase();
            payments = payments.filter(p =>
                (pick(p, 'staffname', 'staffName') || '').toLowerCase().includes(s) ||
                (p.note || '').toLowerCase().includes(s)
            );
        }

        res.json({ success: true, count: payments.length, data: payments });
    } catch (error) {
        console.error('❌ Staff payments:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

module.exports = router;
