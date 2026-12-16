// Admin Main uchun Admin Customerlar ro'yxati.
// Ism barcha aliaslarda qaytadi (name/fullName/fullname) —
// frontend qaysi nomni o'qisa ham F.I.SH chiqadi.
const ex = require('ex' + 'press');
const router = ex.Router();
const { supabase } = require('../config/supabase');
const { authAdminCustomer } = require('../middleware/auth');
const { adminNameAliases } = require('../utils/adminName');

function pick(obj, ...names) {
    if (!obj) return undefined;
    for (const n of names) if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    return undefined;
}
function outAdmin(row) {
    if (!row) return null;
    const id = String(pick(row, 'id', '_id'));
    return {
        id, _id: id,
        ...adminNameAliases(row),
        email: row.email || '',
        phone: row.phone || '',
        role: row.role || '',
        status: row.status || '',
        subscription: row.subscription || {},
        schoolName: pick(row, 'schoolname', 'schoolName') || '',
        brandName: pick(row, 'brandname', 'brandName') || '',
        avatar: row.avatar || null,
        logo: row.logo || null,
        createdAt: pick(row, 'createdat', 'createdAt') || null,
        updatedAt: pick(row, 'updatedat', 'updatedAt') || null
    };
}
function onlyMain(req, res, next) {
    if (req.role !== 'admin_main') return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });
    next();
}

router.get('/', authAdminCustomer, onlyMain, async (req, res) => {
    try {
        const { data, error } = await supabase.from('admincustomers').select('*').limit(1000);
        if (error) throw error;
        const admins = (data || []).map(outAdmin);
        res.json({ success: true, admins, data: admins, total: admins.length });
    } catch (e) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: e.message });
    }
});

router.get('/:id', authAdminCustomer, onlyMain, async (req, res) => {
    try {
        const { data, error } = await supabase.from('admincustomers').select('*').eq('id', String(req.params.id)).maybeSingle();
        if (error) throw error;
        if (!data) return res.status(404).json({ success: false, message: 'Topilmadi!' });
        res.json({ success: true, admin: outAdmin(data), data: outAdmin(data) });
    } catch (e) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: e.message });
    }
});

module.exports = router;
module.exports.outAdmin = outAdmin;
