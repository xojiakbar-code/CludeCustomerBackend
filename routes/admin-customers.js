// Admin Main uchun Admin Customerlar ro'yxati va profili.
// Ism barcha aliaslarda qaytadi (name/fullName/fullname/full_name/fish/fio)
// — frontend qaysi nomni o'qisa ham F.I.SH chiqadi.
// O'qishda sinxron: fullname bor-u boshqa ism ustunlari bo'sh bo'lsa
// bazaga ham backfill qilinadi (Admin Main alohida backenddan o'qisa ham).
const ex = require('ex' + 'press');
const router = ex.Router();
const { supabase } = require('../config/supabase');
const { authAdminCustomer } = require('../middleware/auth');
const { safeWrite } = require('../utils/safeWrite');
const { adminNameOf, adminNamePayload, adminNameAliases, adminNameNeedsSync } = require('../utils/adminName');

function pick(obj, ...names) {
    if (!obj) return undefined;
    for (const n of names) if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    return undefined;
}
function outAdmin(row) {
    if (!row) return null;
    const id = String(pick(row, 'id', '_id'));
    const sub = row.subscription || {};
    const subType = pick(sub, 'type') || pick(row, 'subscriptiontype', 'subscriptionType') || '';
    const subStatus = pick(sub, 'status') || '';
    const subEnd = pick(sub, 'enddate', 'endDate') || pick(row, 'subscriptionenddate', 'subscriptionEndDate', 'enddate', 'endDate') || null;
    const amount = pick(sub, 'amount', 'price', 'paymentamount', 'paymentAmount') ?? pick(row, 'paymentamount', 'paymentAmount', 'amount', 'price') ?? null;
    return {
        id, _id: id,
        ...adminNameAliases(row),
        email: row.email || '',
        phone: row.phone || '',
        role: row.role || '',
        status: row.status || '',
        subscription: { ...sub, type: subType, status: subStatus, endDate: subEnd, enddate: subEnd, amount },
        subscriptionType: subType,
        subscriptionStatus: subStatus,
        subscriptionEndDate: subEnd,
        endDate: subEnd,
        paymentAmount: amount,
        amount,
        price: amount,
        schoolName: pick(row, 'schoolname', 'schoolName') || '',
        schoolname: pick(row, 'schoolname', 'schoolName') || '',
        brandName: pick(row, 'brandname', 'brandName') || '',
        brandname: pick(row, 'brandname', 'brandName') || '',
        avatar: row.avatar || null,
        logo: row.logo || null,
        createdAt: pick(row, 'createdat', 'createdAt') || null,
        createdat: pick(row, 'createdat', 'createdAt') || null,
        updatedAt: pick(row, 'updatedat', 'updatedAt') || null,
        updatedat: pick(row, 'updatedat', 'updatedAt') || null
    };
}
// Sync-on-read: ism aliaslari farq qilsa bazaga bir xil qiymat yoziladi.
async function syncRow(row) {
    try {
        if (row && adminNameNeedsSync(row)) {
            await safeWrite({
                table: 'admincustomers', op: 'update',
                id: String(pick(row, 'id', '_id')),
                payload: adminNamePayload(adminNameOf(row))
            });
        }
    } catch (e) { console.warn('Admin ism backfill:', e.message); }
}
function onlyMain(req, res, next) {
    if (req.role !== 'admin_main') return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });
    next();
}

async function listAdmins(req, res) {
    try {
        const { data, error } = await supabase.from('admincustomers').select('*').limit(1000);
        if (error) throw error;
        await Promise.all((data || []).map(syncRow));
        const admins = (data || []).map(outAdmin);
        res.json({ success: true, admins, customers: admins, users: admins, data: admins, total: admins.length });
    } catch (e) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: e.message });
    }
}
async function oneAdmin(req, res) {
    try {
        const { data, error } = await supabase.from('admincustomers').select('*').eq('id', String(req.params.id)).maybeSingle();
        if (error) throw error;
        if (!data) return res.status(404).json({ success: false, message: 'Topilmadi!' });
        await syncRow(data);
        const admin = outAdmin(data);
        res.json({ success: true, admin, customer: admin, user: admin, profile: admin, data: admin });
    } catch (e) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: e.message });
    }
}

router.get('/', authAdminCustomer, onlyMain, listAdmins);
router.get('/profile/:id', authAdminCustomer, onlyMain, oneAdmin);
router.get('/:id/profile', authAdminCustomer, onlyMain, oneAdmin);
router.get('/:id', authAdminCustomer, onlyMain, oneAdmin);

module.exports = router;
module.exports.outAdmin = outAdmin;
