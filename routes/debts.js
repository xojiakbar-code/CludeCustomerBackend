// ============================================================
// DEBTS ROUTES (/api/debts/*) - SUPABASE VERSIYA
// ⭐ Qarzlar ro'yxati, umumiy soni va qarzni to'lash
// ============================================================

const ex = require('ex' + 'press');
const router = ex.Router();
const { supabase } = require('../config/supabase');
const { authAdminCustomer } = require('../middleware/auth');
const {
    processDueDebts,
    getDebtsSummaryMap,
    payDebtById,
    outDebt,
    fetchAllRows
} = require('../services/debtService');

// ============================================================
// GET /api/debts — qarzlar ro'yxati (filtr bilan)
// ============================================================
router.get('/', authAdminCustomer, async (req, res) => {
    try {
        const userId = req.userId;
        const { entityType, entityId, status } = req.query;

        await processDueDebts({
            adminId: userId,
            entityType: entityType || null,
            entityId: entityId || null
        });

        const data = await fetchAllRows(() => {
            let q = supabase
                .from('debts')
                .select('*')
                .eq('admincustomerid', String(userId))
                .order('duedate', { ascending: true });

            if (entityType) q = q.eq('entitytype', String(entityType));
            if (entityId) q = q.eq('entityid', String(entityId));
            if (status && status !== 'all') q = q.eq('status', String(status));
            return q;
        });

        const list = (data || []).map(outDebt);
        res.json({ success: true, count: list.length, data: list });
    } catch (error) {
        console.error('❌ GET /api/debts:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// GET /api/debts/summary — umumiy qarzlar soni va summasi
// ============================================================
router.get('/summary', authAdminCustomer, async (req, res) => {
    try {
        const userId = req.userId;
        const { entityType } = req.query;

        await processDueDebts({
            adminId: userId,
            entityType: entityType || null
        });

        const summary = await getDebtsSummaryMap(userId, entityType || null);
        res.json({ success: true, data: summary });
    } catch (error) {
        console.error('❌ GET /api/debts/summary:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// POST /api/debts/:id/pay — qarzni to'g'ridan-to'g'ri to'lash
// ============================================================
router.post('/:id/pay', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const { paymentMethod, note, amount } = req.body || {};

        if (!id) {
            return res.status(400).json({ success: false, message: 'ID xato!' });
        }

        const result = await payDebtById(id, userId, { paymentMethod, note, amount });
        if (!result.success) {
            return res.status(result.status || 400).json({
                success: false,
                message: result.message
            });
        }

        res.json({
            success: true,
            message: 'Qarz muvaffaqiyatli to\'landi!',
            data: result
        });
    } catch (error) {
        console.error('❌ POST /api/debts/:id/pay:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

module.exports = router;
