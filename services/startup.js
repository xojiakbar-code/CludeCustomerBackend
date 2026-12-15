// ============================================================
// STARTUP SERVICES (webhook restore, migrate old users) - SUPABASE VERSIYA
// ============================================================

const { supabase } = require('../config/supabase');
const telegramBot = require('../telegram-bot');
const { decrypt, isEncrypted } = require('../config/crypto');

async function restoreGroupWebhooks() {
    try {
        const { data: groups } = await supabase.from('groups').select('*');

        // Faqat tokeni bor va verified bo'lgan guruhlar
        const filtered = (groups || []).filter(g => g.telegram?.botToken && g.telegram?.verified);

        if (filtered.length === 0) {
            console.log('ℹ Webhook tiklash: guruhlar yo\'q');
            return;
        }

        console.log(`🔄 ${filtered.length} ta guruh webhook tiklanmoqda...`);

        // BASE_URL noto'g'ri bo'lsa Telegram "invalid webhook URL" beradi —
        // tekshirib, kerak bo'lsa standart load-balancer manziliga qaytamiz
        let baseUrl = String(process.env.BASE_URL || '').trim().replace(/\/+$/, '');
        try {
            const u = new URL(baseUrl);
            if (u.protocol !== 'https:' || !u.hostname.includes('.')) throw new Error('bad base url');
        } catch (e) {
            if (baseUrl) console.warn('⚠ BASE_URL noto\'g\'ri, webhook uchun standart manzil ishlatiladi');
            baseUrl = 'https://cloud-api-lb.xojiakbarxasanboyev28.workers.dev';
        }

        for (const group of filtered) {
            try {
                let botToken = group.telegram.botToken;
                if (isEncrypted(botToken)) {
                    botToken = decrypt(botToken);
                }
                if (!botToken) {
                    console.log(`   ⚠ ${group.name}: token deshifrlanmadi`);
                    continue;
                }

                const result = await telegramBot.setupWebhookForBot(botToken, baseUrl);
                if (result.success) {
                    console.log(`   ✅ @${group.telegram.botUsername || group.name}`);
                } else {
                    console.log(`   ❌ ${group.name}: ${result.error}`);
                }
                await new Promise(r => setTimeout(r, 500));
            } catch (e) {
                console.log(`   ❌ ${group.name}: ${e.message}`);
            }
        }

        console.log(`✅ Webhook tiklash tugadi\n`);
    } catch (error) {
        console.error('❌ Webhook tiklash xatosi:', error.message);
    }
}

async function migrateOldTelegramUsers() {
    try {
        const { data: users } = await supabase.from('telegramusers').select('*').eq('isactive', true);

        // currentGroupPassword yo'q bo'lganlar
        const needMigrate = (users || []).filter(u => u.currentGroupPassword === undefined || u.currentGroupPassword === null);

        if (needMigrate.length === 0) {
            console.log('ℹ Telegram users migratsiya: hech narsa kerak emas');
            return;
        }

        let migrated = 0;

        for (const user of needMigrate) {
            let currentPassword = null;

            if ((user.usertype || user.userType) === 'student' && user.passwordContext) {
                if (user.passwordContext) {
                    const { data: group } = await supabase.from('groups').select('*').eq('id', String(user.passwordContext)).single();
                    if (group) currentPassword = String(group.password || '').trim();
                }
            }
            else if ((user.usertype || user.userType) === 'teacher') {
                if (user.passwordContext === 'teacher_own') {
                    const { data: teacher } = await supabase.from('teachers').select('*').eq('_id', String(user.linkedentityid || user.linkedEntityId)).single();
                    if (teacher && teacher.botPassword) {
                        currentPassword = String(teacher.botPassword || '').trim();
                    }
                } else if (user.passwordContext) {
                    const { data: group } = await supabase.from('groups').select('*').eq('id', String(user.passwordContext)).single();
                    if (group) currentPassword = String(group.password || '').trim();
                }
            }
            else if ((user.usertype || user.userType) === 'staff') {
                if (user.passwordContext === 'staff_own') {
                    const { data: staff } = await supabase.from('staff').select('*').eq('_id', String(user.linkedentityid || user.linkedEntityId)).single();
                    if (staff && staff.botPassword) {
                        currentPassword = String(staff.botPassword || '').trim();
                    }
                }
            }

            if (currentPassword !== null) {
                await supabase.from('telegramusers').update({ updatedat: new Date().toISOString() }).eq('id', user.id || user._id);
                migrated++;
            } else {
                await supabase.from('telegramusers').update({ updatedat: new Date().toISOString() }).eq('id', user.id || user._id);
            }
        }

        console.log(`✅ ${migrated}/${needMigrate.length} eski telegram_user migratsiya qilindi\n`);
    } catch (error) {
        console.error('❌ Telegram users migratsiya xatosi:', error.message);
    }
}

module.exports = {
    restoreGroupWebhooks,
    migrateOldTelegramUsers
};
