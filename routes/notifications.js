// ============================================================
// NOTIFICATIONS ROUTES (/api/notifications/*) - SUPABASE VERSIYA
// ⭐ Foydalanuvchiga tegishli xabarlar + mark-read
// ============================================================

const ex = require('ex' + 'press');
const router = ex.Router();
const { supabase } = require('../config/supabase');
const { authAdminCustomer } = require('../middleware/auth');
const { ensureSubscriptionNotification } = require('../services/subscriptionNotification');
const { ensureAbsenceWarnings } = require('../utils/absenceWarnings');
const { ensureZararGoalNotification } = require('../utils/goalAlert');

// Kichik / katta harf farqini hisobga olib, qiymatni olish
function pick(obj, ...names) {
    for (const n of names) {
        if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    }
    return undefined;
}

// ============================================================
// GET /api/notifications — foydalanuvchi xabarlari
// ============================================================
router.get('/', authAdminCustomer, async (req, res) => {
    try {
        const user = req.user;
        const now = new Date();
        const userId = String(user.id || user._id);

        // Obunaga <3 kun qolsa bildirishnoma yaratiladi (kuniga 1 marta).
        // Sidebar badge har sahifada shu endpointni chaqiradi — lazy trigger.
        await ensureSubscriptionNotification(user);
        // Qoldirish ogohlantirishlari (2 sababsiz / 4 sababli, joriy oy)
        await ensureAbsenceWarnings(userId);

        // ❗ TUZATILDI: SQL da isActive / expiresAt / createdAt so'ralmaydi
        // Hamma qatorni olib, filtrni JS da qilamiz — ustun nomi xato bo'lsa ham 500 chiqmaydi
        let { data, error } = await supabase
            .from('notifications')
            .select('*')
            .order('createdat', { ascending: false })
            .limit(500);
        if (error) {
            // createdat ustuni boshqacha nomlangan bo'lsa tartibsiz olamiz
            console.warn('⚠️ Notifications order xatosi, tartibsiz olinadi:', error.message);
            ({ data, error } = await supabase.from('notifications').select('*').limit(500));
        }
        if (error) throw error;

        // Eski DB dagi $or ni JS da qilamiz:
        // 1) recipientId == men, 2) recipientId == null + role == 'all', 3) recipientId == null + role == mening rolim
        const notifications = (data || []).filter(n => {
            // Faol bo'lmaganlarini tashlaymiz
            const isActive = pick(n, 'isactive', 'isActive', 'is_active');
            if (isActive === false) return false;

            // Muddati o'tganlarini tashlaymiz
            const expiresAt = pick(n, 'expiresat', 'expiresAt', 'expires_at');
            if (expiresAt && new Date(expiresAt) < now) return false;

            const rRaw = pick(n, 'recipientid', 'recipientId', 'recipient_id');
            const r = rRaw == null ? null : String(rRaw);
            const role = pick(n, 'recipientrole', 'recipientRole', 'recipient_role');

            if (r === userId) return true;
            if (r === null && role === 'all') return true;
            if (r === null && role === user.role) return true;
            return false;
        });

        // createdAt bo'yicha saralaymiz — JS da
        notifications.sort((a, b) => {
            const da = new Date(pick(a, 'createdat', 'createdAt', 'created_at') || 0);
            const db = new Date(pick(b, 'createdat', 'createdAt', 'created_at') || 0);
            return db - da;
        });

        const formatted = notifications.slice(0, 100).map(n => ({
            ...n,
            id: String(pick(n, 'id', '_id')),
            _id: String(pick(n, 'id', '_id')),
            recipientId: pick(n, 'recipientid', 'recipientId', 'recipient_id') ? String(pick(n, 'recipientid', 'recipientId', 'recipient_id')) : null,
            sentBy: pick(n, 'sentby', 'sentBy', 'sent_by') ? String(pick(n, 'sentby', 'sentBy', 'sent_by')) : null,
            recipientRole: pick(n, 'recipientrole', 'recipientRole', 'recipient_role') || null,
            createdAt: pick(n, 'createdat', 'createdAt', 'created_at') || null,
            expiresAt: pick(n, 'expiresat', 'expiresAt', 'expires_at') || null,
            isActive: pick(n, 'isactive', 'isActive', 'is_active') ?? true,
            isRead: pick(n, 'isread', 'isRead', 'is_read') ?? false,
            is_read: pick(n, 'isread', 'isRead', 'is_read') ?? false
        }));

        res.json({ success: true, data: formatted, count: formatted.length });
    } catch (error) {
        console.error('❌ Notifications:', error);
        // ❗ 500 emas — bo'sh ro'yxat qaytaramiz, frontend yiqilmaydi
        res.json({ success: true, data: [], count: 0 });
    }
});

// ============================================================
// POST /api/notifications/mark-all-read — hammasini o'qilgan qilish
// ⭐ DIQQAT: Bu route /:id/read dan OLDIN turishi shart!
// ============================================================
router.post('/mark-all-read', authAdminCustomer, async (req, res) => {
    try {
        const userId = String(req.user.id || req.user._id);

        // Avval menga tegishli o'qilmaganlarni topamiz — JS da filtrlaymiz
        const { data } = await supabase.from('notifications').select('*').limit(200);

        const mine = (data || []).filter(n => {
            const r = pick(n, 'recipientid', 'recipientId', 'recipient_id');
            const isRead = pick(n, 'isread', 'isRead', 'is_read');
            if (r == null) return false;
            if (String(r) !== userId) return false;
            if (isRead === true) return false;
            return true;
        });

        // Har birini alohida yangilaymiz — bitta ustun xato bo'lsa ham hammasi buzilmaydi
        let count = 0;
        for (const n of mine) {
            const nid = pick(n, 'id', '_id');
            if (!nid) continue;
            const { error } = await supabase.from('notifications').update({ isread: true }).eq('id', nid);
            if (!error) count++;
        }

        res.json({ success: true, message: `${count} ta belgilandi` });
    } catch (error) {
        console.error('Mark-all-read error:', error.message);
        res.status(500).json({ success: false, message: 'Xatolik!' });
    }
});

// ============================================================
// POST /api/notifications/goal-alert — Hisobotlar "Maqsad":
// zarar belgilangan summaga yetsa Bildirishnomalarga 1 marta
// xabar (dedup backendda). DIQQAT: /:id/read dan OLDIN turishi shart!
// ============================================================
router.post('/goal-alert', authAdminCustomer, async (req, res) => {
    try {
        const result = await ensureZararGoalNotification(req.user, req.body || {});
        res.json({ success: true, ...result });
    } catch (error) {
        console.error('Goal alert error:', error.message);
        res.status(500).json({ success: false, message: 'Xatolik!' });
    }
});

// ============================================================
// POST /api/notifications/:id/read — bittasini o'qilgan qilish
// ============================================================
router.post('/:id/read', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const user = req.user;

        if (!id) return res.status(400).json({ success: false, message: 'ID xato!' });

        // ❗ TUZATILDI: _id emas, id
        const { data: notification } = await supabase.from('notifications').select('*').eq('id', id).maybeSingle();
        if (!notification) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        const notifRecipient = pick(notification, 'recipientid', 'recipientId', 'recipient_id');
        const myId = String(user.id || user._id);
        if (notifRecipient && String(notifRecipient) !== myId) {
            return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });
        }

        // ❗ TUZATILDI: isRead / updatedAt o'rniga jadvaldagi kichik harfli nomlar
        // Avval isread bilan, bo'lmasa is_read bilan urinamiz
        const nowIso = new Date().toISOString();
        let { error } = await supabase.from('notifications').update({ isread: true, updatedat: nowIso }).eq('id', id);
        if (error && error.code === '42703') {
            const r2 = await supabase.from('notifications').update({ is_read: true }).eq('id', id);
            error = r2.error;
        }
        if (error) throw error;

        res.json({ success: true, message: 'Belgilandi' });
    } catch (error) {
        console.error('Notification read error:', error.message);
        res.status(500).json({ success: false, message: 'Xatolik!' });
    }
});

module.exports = router;
