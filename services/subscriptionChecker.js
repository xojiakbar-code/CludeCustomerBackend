// ============================================================
// SUBSCRIPTION CHECKER (har 5 daqiqada obuna tugashini tekshiradi) - SUPABASE VERSIYA
// ============================================================

const { supabase } = require('../config/supabase');
const { ensureSubscriptionNotification } = require('./subscriptionNotification');

let checkerInterval = null;

function startSubscriptionChecker() {
    if (checkerInterval) return;
    checkerInterval = setInterval(async () => {
        try {
            const now = new Date();
            const { data: admins } = await supabase.from('admincustomers').select('*').in('role', ['admin_customer', 'admin_main']).eq('status', 'active');

            // Obunaga <3 kun qolganlarga bildirishnoma (kuniga 1 marta, dedup ichida)
            for (const a of admins || []) {
                await ensureSubscriptionNotification(a);
            }

            const expiredAdmins = (admins || []).filter(a => {
                const sub = a.subscription || {};
                if (sub.status !== 'active') return false;
                if (!sub.endDate) return false;
                if (sub.type === 'none') return false;
                return new Date(sub.endDate) < now;
            });

            if (expiredAdmins.length > 0) {
                for (const a of expiredAdmins) {
                    const newSub = { ...(a.subscription || {}), status: 'inactive' };
                    await supabase.from('admincustomers').update({
                        status: 'inactive',
                        subscription: newSub,
                        updatedat: now.toISOString()
                    }).eq('id', a.id || a._id);
                }
                console.log(`⏱ ${expiredAdmins.length} ta obuna tugagan`);
            }
        } catch (error) {
            console.error('Subscription checker:', error.message);
        }
    }, 300000);
    console.log('✅ Subscription checker (5 min)');
}

function stopSubscriptionChecker() {
    if (checkerInterval) {
        clearInterval(checkerInterval);
        checkerInterval = null;
    }
}

module.exports = { startSubscriptionChecker, stopSubscriptionChecker };
