// ============================================================
// MAQSAD OGOHLANTIRISHI — Hisobotlardagi "Maqsad" kartasi.
// Zarar (oxirgi 30 kun) belgilangan summaga yetsa, adminning
// Bildirishnomalar bo'limiga 1 marta xabar yoziladi.
// Dedup kaliti: goal:zarar:<summa>:<saqlangan vaqt> — maqsad
// o'zgarsa (summa/tur/yangi saqlash) yangi xabar boradi,
// o'zgarmasa spam bo'lmaydi.
// ============================================================

const crypto = require('crypto');

let _supabase = null;
function db() {
    if (!_supabase) _supabase = require('../config/supabase').supabase;
    return _supabase;
}
const { safeWrite } = require('./safeWrite');

function pick(obj, ...names) {
    if (!obj) return undefined;
    for (const n of names) if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    return undefined;
}

// Sof mantiq (test uchun): kirishni tekshiradi va dedup kalitini beradi.
function goalAlertPlan(body) {
    const type = String(body?.type || '').trim().toLowerCase();
    const amount = Number(body?.amount) || 0;
    const current = Number(body?.current) || 0;
    if (type !== 'zarar') return { ok: false, reason: 'only-zarar' };
    if (!(amount > 0)) return { ok: false, reason: 'bad-amount' };
    if (current < amount) return { ok: false, reason: 'not-reached', amount, current };
    const rawKey = String(body?.goalKey || '').trim().slice(0, 200);
    const dedupKey = 'goal:' + (rawKey || `zarar:${amount}`);
    return { ok: true, type, amount, current, dedupKey };
}

function alreadyNotified(existing, userId, dedupKey) {
    return (existing || []).some(n => {
        const r = pick(n, 'recipientid', 'recipientId', 'recipient_id');
        if (r == null || String(r) !== String(userId)) return false;
        const meta = pick(n, 'metadata');
        const metaStr = typeof meta === 'string' ? meta : JSON.stringify(meta || {});
        const link = String(pick(n, 'link') || '');
        return metaStr.includes(dedupKey) || link.includes(encodeURIComponent(dedupKey)) || link.includes(dedupKey);
    });
}

const fmt = v => (Number(v) || 0).toLocaleString('uz-UZ');

async function ensureZararGoalNotification(user, body) {
    const plan = goalAlertPlan(body);
    if (!plan.ok) return { created: false, reason: plan.reason };
    const userId = String(pick(user, 'id', '_id') || '');
    if (!userId) return { created: false, reason: 'no-id' };

    const { data: existing } = await db().from('notifications').select('*').limit(1000);
    if (alreadyNotified(existing, userId, plan.dedupKey)) {
        return { created: false, reason: 'already' };
    }

    const payload = {
        id: crypto.randomUUID(),
        recipientid: userId,
        recipientrole: user.role || 'admin_customer',
        admincustomerid: userId,
        title: '⚠ Zarar maqsad summasiga yetdi!',
        message: `Oxirgi 30 kunda zarar ${fmt(plan.current)} so'm bo'ldi — Hisobotlarda belgilangan chegara ${fmt(plan.amount)} so'm edi.`,
        type: 'goal_zarar_alert',
        priority: 'high',
        isread: false,
        isactive: true,
        link: `reports.html#${encodeURIComponent(plan.dedupKey)}`,
        metadata: { dedupKey: plan.dedupKey, goalType: 'zarar', amount: plan.amount, current: plan.current },
        createdat: new Date().toISOString(),
        expiresat: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString()
    };
    const writeOpts = {
        table: 'notifications', op: 'insert',
        required: ['recipientid', 'title', 'message'],
        aliases: {
            recipientid: ['recipientId', 'recipient_id'],
            recipientrole: ['recipientRole', 'recipient_role'],
            admincustomerid: ['adminCustomerId', 'admincustomer_id'],
            isread: ['isRead', 'is_read'],
            isactive: ['isActive', 'is_active'],
            createdat: ['createdAt', 'created_at'],
            expiresat: ['expiresAt', 'expires_at']
        }
    };
    try {
        await safeWrite({ ...writeOpts, payload });
    } catch (insertError) {
        // type ustunida check constraint bo'lishi mumkin — 'warning' bilan qayta urinish
        console.warn('⚠️ Maqsad bildirishnomasi insert xatosi (' + (insertError.code || '') + '): ' + insertError.message + ' — type=warning bilan qayta urinish');
        await safeWrite({ ...writeOpts, payload: { ...payload, id: crypto.randomUUID(), type: 'warning' } });
    }
    return { created: true };
}

module.exports = { goalAlertPlan, alreadyNotified, ensureZararGoalNotification };
