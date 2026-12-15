// ============================================================
// OBUNA TUGASHI BILDIRISHNOMASI (batch 8)
// Obunaga 3 kundan kam qolsa (yoki tugagan bo'lsa) adminning
// Bildirishnomalar bo'limiga kuniga 1 marta xabar yoziladi.
// Trigger: GET /api/notifications (sidebar badge har sahifada
// shu endpointni chaqiradi) + subscriptionChecker (5 daqiqa).
// ============================================================

const crypto = require('crypto');
const { supabase } = require('../config/supabase');
const { safeWrite } = require('../utils/safeWrite');

const DAY_MS = 24 * 60 * 60 * 1000;
const WARN_DAYS = 3;

// Bir jarayon ichida bir foydalanuvchini tez-tez tekshirmaslik
const lastCheckByUser = new Map();
const CHECK_THROTTLE_MS = 10 * 60 * 1000;

function pick(obj, ...names) {
    if (!obj) return undefined;
    for (const n of names) {
        if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    }
    return undefined;
}

// Toshkent kuni boshi (UTC+5, DST yo'q)
function tashkentDayStart(now) {
    const t = new Date(now.getTime() + 5 * 60 * 60 * 1000);
    t.setUTCHours(0, 0, 0, 0);
    return new Date(t.getTime() - 5 * 60 * 60 * 1000);
}

async function ensureSubscriptionNotification(user) {
    try {
        if (!user) return { created: false, reason: 'no-user' };
        const userId = String(pick(user, 'id', '_id') || '');
        if (!userId) return { created: false, reason: 'no-id' };
        // admin_main ham obunasi tugayotgan bo'lsa xabar oladi (rol bo'yicha o'tkazib yubormaymiz)

        const sub = user.subscription || {};
        const endRaw = pick(sub, 'endDate', 'enddate', 'end_date');
        const type = pick(sub, 'type');
        if (!endRaw || !type || type === 'none') return { created: false, reason: 'no-subscription' };

        const now = new Date();
        const end = new Date(endRaw);
        if (isNaN(end.getTime())) return { created: false, reason: 'bad-date' };

        const msLeft = end.getTime() - now.getTime();
        if (msLeft > WARN_DAYS * DAY_MS) return { created: false, reason: 'not-soon' };

        const last = lastCheckByUser.get(userId) || 0;
        if (now.getTime() - last < CHECK_THROTTLE_MS) return { created: false, reason: 'throttled' };
        // Throttle faqat muvaffaqiyatda (yaratildi / allaqachon bor) yoziladi —
        // xato bo'lsa keyingi chaqiruv darhol qayta urinadi.

        // Dedup: bugun (Toshkent) shu turdagi xabar allaqachon bormi?
        const dayStart = tashkentDayStart(now).toISOString();
        let { data: existing, error: dedupError } = await supabase
            .from('notifications')
            .select('*')
            .order('createdat', { ascending: false })
            .limit(500);
        if (dedupError) {
            console.warn('⚠️ Obuna dedup order xatosi:', dedupError.message);
            ({ data: existing, error: dedupError } = await supabase.from('notifications').select('*').limit(500));
        }
        if (dedupError) console.warn('⚠️ Obuna dedup so\'rovi xatosi:', dedupError.message);
        const already = (existing || []).some(n => {
            const r = pick(n, 'recipientid', 'recipientId', 'recipient_id');
            if (r == null || String(r) !== userId) return false;
            const t = pick(n, 'type');
            const title0 = String(pick(n, 'title') || '');
            if (t !== 'subscription_expiry' && !title0.includes('Obuna')) return false;
            const created = pick(n, 'createdat', 'createdAt', 'created_at');
            return created && new Date(created) >= new Date(dayStart);
        });
        if (already) { lastCheckByUser.set(userId, now.getTime()); return { created: false, reason: 'already-today' }; }

        const expired = msLeft <= 0;
        const daysLeft = Math.floor(msLeft / DAY_MS);
        const hoursLeft = Math.floor((msLeft % DAY_MS) / (60 * 60 * 1000));
        const leftText = daysLeft > 0
            ? `${daysLeft} kun ${hoursLeft} soat`
            : `${Math.max(hoursLeft, 0)} soat`;

        const title = expired ? '⚠ Obuna muddati tugagan!' : '⚠ Obuna tugashiga oz qoldi!';
        const message = expired
            ? 'Obuna muddati tugagan. Uzaytirish uchun Sozlamalarga kiring yoki qo\'llab-quvvatlash bilan bog\'laning.'
            : `Obuna tugashiga ${leftText} qoldi. Uzaytirish uchun Sozlamalarga kiring.`;

        const payload = {
            id: crypto.randomUUID(),
            recipientid: userId,
            recipientrole: user.role || 'admin_customer',
            title,
            message,
            type: 'subscription_expiry',
            isread: false,
            isactive: true,
            createdat: now.toISOString(),
            expiresat: new Date(now.getTime() + 30 * DAY_MS).toISOString()
        };
        const writeOpts = {
            table: 'notifications',
            op: 'insert',
            required: ['recipientid', 'title', 'message'],
            aliases: {
                recipientid: ['recipientId', 'recipient_id'],
                recipientrole: ['recipientRole', 'recipient_role'],
                isread: ['isRead', 'is_read'],
                isactive: ['isActive', 'is_active'],
                createdat: ['createdAt', 'created_at'],
                expiresat: ['expiresAt', 'expires_at']
            }
        };
        try {
            await safeWrite({ ...writeOpts, payload });
        } catch (insertError) {
            // type ustunida check constraint bo'lishi mumkin
            // ('subscription_expiry' ruxsat etilgan qiymatlar ichida bo'lmasa) —
            // mavjud kod ishlatadigan 'warning' bilan qayta urinamiz.
            console.warn('⚠️ Obuna bildirishnomasi insert xatosi (' + (insertError.code || '') + '): ' + insertError.message + ' — type=warning bilan qayta urinish');
            await safeWrite({ ...writeOpts, payload: { ...payload, id: crypto.randomUUID(), type: 'warning' } });
        }
        lastCheckByUser.set(userId, now.getTime());
        console.log('🔔 Obuna bildirishnomasi yaratildi:', userId, expired ? '(tugagan)' : `(${daysLeft} kun qoldi)`);

        return { created: true, expired, daysLeft };
    } catch (error) {
        console.warn('⚠️ Obuna bildirishnomasi yozishda xato (' + (error.code || '') + '):', error.message, error.details || '');
        return { created: false, reason: 'error', error: error.message };
    }
}

module.exports = { ensureSubscriptionNotification };
