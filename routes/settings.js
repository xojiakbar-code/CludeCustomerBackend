// ============================================================
// BOT SETTINGS ROUTES (/api/settings/*) - SUPABASE VERSIYA
// ⭐ Teacher bot + Staff bot (factory pattern - 2 ta route)
// ============================================================

const ex = require('ex' + 'press');
const router = ex.Router();
const bcrypt = require('bcryptjs');
const { supabase } = require('../config/supabase');
const { authAdminCustomer } = require('../middleware/auth');
const telegramBot = require('../telegram-bot');
const { maskToken } = require('../config/crypto');
const { encryptToken, decryptToken, hashToken } = require('../utils/tokenHelpers');

function pick(obj, ...names) {
    if (!obj) return undefined;
    for (const n of names) {
        if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    }
    return undefined;
}

// Bitta adminni topish + telegramSettings ni olish (har ikkala yozilishida ham)
async function getAdminSettings(userId) {
    const { data } = await supabase.from('admincustomers').select('*').eq('id', String(userId)).maybeSingle();
    if (!data) return { admin: null, s: {} };
    const s = pick(data, 'telegramsettings', 'telegramSettings') || {};
    return { admin: data, s };
}

// ⭐ Bitta umumiy kod — 2 ta bot turi uchun
['teacher', 'staff'].forEach((type) => {
    const route = `/${type}-bot`;
    const K = (name) => `${type}${name}`; // teacherBotToken / staffBotToken ...

    // ─────────────────────────────────────────────────────────
    // GET /api/settings/{teacher,staff}-bot
    // ─────────────────────────────────────────────────────────
    router.get(route, authAdminCustomer, async (req, res) => {
        try {
            const { s } = await getAdminSettings(req.userId);
            const encToken = s[K('BotToken')] || '';

            let maskedToken = '';
            if (encToken) {
                const decrypted = decryptToken(encToken);
                maskedToken = decrypted ? maskToken(decrypted) : '••••••••••';
            }

            res.json({
                success: true,
                settings: {
                    botToken: maskedToken,
                    botTokenSet: !!encToken,
                    botPasswordSet: !!s[K('BotPassword')],
                    channelId: s[K('ChannelId')] || '',
                    botUsername: s[K('BotUsername')] || '',
                    botName: s[K('BotName')] || '',
                    verified: s[K('Verified')] === true
                }
            });
        } catch (error) {
            console.error(`❌ GET ${type}-bot xatosi:`, error);
            res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
        }
    });

    // ─────────────────────────────────────────────────────────
    // PUT /api/settings/{teacher,staff}-bot
    // ─────────────────────────────────────────────────────────
    router.put(route, authAdminCustomer, async (req, res) => {
        try {
            const body = req.body || {};

            const { s } = await getAdminSettings(req.userId);

            // Token bo'sh kelsa — saqlangan eskisi ishlatiladi (tahrirlashda token o'zgartirilmasa)
            let token = String(body.botToken || '').trim();
            if (!token && s[K('BotToken')]) token = decryptToken(s[K('BotToken')]) || '';

            const channel = String(body.channelId || '').trim();
            const pass = String(body.botPassword || '').trim();

            if (!token) {
                return res.status(400).json({ success: false, message: 'Bot Token majburiy!' });
            }
            if (!channel) {
                return res.status(400).json({ success: false, message: 'Kanal ID majburiy!' });
            }
            if (!/^-?\d+$/.test(channel)) {
                return res.status(400).json({ success: false, message: 'Kanal ID faqat raqamlardan iborat!' });
            }
            if (pass && pass.length < 4) {
                return res.status(400).json({ success: false, message: 'Parol kamida 4 ta belgidan iborat bo\'lsin!' });
            }

            const adminCheck = await telegramBot.checkBotIsAdmin(token, channel);
            if (!adminCheck.success) {
                return res.status(400).json({
                    success: false,
                    message: adminCheck.error,
                    action: adminCheck.action,
                    botUsername: adminCheck.botUsername
                });
            }

            const baseUrl = process.env.BASE_URL || 'https://cloud-api-lb.xojiakbarxasanboyev28.workers.dev';
            const webhookResult = await telegramBot.setupWebhookForBot(token, baseUrl);

            // ❗ TUZATILDI: telegramSettings — bitta object, eskisini olib yangilaymiz
            // Jadval ustuni esa kichik harfda: telegramsettings
            const newSettings = {
                ...s,
                [K('BotToken')]: encryptToken(token),
                [K('BotTokenHash')]: hashToken(token),
                [K('ChannelId')]: channel,
                [K('BotUsername')]: adminCheck.botUsername,
                [K('BotName')]: adminCheck.botName,
                [K('BotId')]: adminCheck.botId,
                [K('ChannelTitle')]: adminCheck.channelTitle,
                [K('Verified')]: true,
                [K('WebhookUrl')]: webhookResult.webhookUrl || null,
                [K('WebhookSetAt')]: new Date().toISOString()
            };

            // Parol faqat kiritilsa yangilanadi (bo'sh bo'lsa eskisi o'zgarmaydi)
            if (pass) newSettings[K('BotPassword')] = await bcrypt.hash(pass, 10);

            await supabase
                .from('admincustomers')
                .update({ telegramsettings: newSettings, updatedat: new Date().toISOString() })
                .eq('id', String(req.userId));

            res.json({
                success: true,
                message: '✅ Sozlamalar saqlandi!',
                settings: {
                    botUsername: adminCheck.botUsername,
                    botName: adminCheck.botName,
                    channelId: channel,
                    channelTitle: adminCheck.channelTitle,
                    verified: true,
                    botPasswordSet: pass ? true : !!s[K('BotPassword')],
                    webhookSet: webhookResult.success
                }
            });
        } catch (error) {
            console.error(`❌ PUT ${type}-bot xatosi:`, error);
            res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
        }
    });

    // ─────────────────────────────────────────────────────────
    // DELETE /api/settings/{teacher,staff}-bot
    // ─────────────────────────────────────────────────────────
    router.delete(route, authAdminCustomer, async (req, res) => {
        try {
            const { s: oldS } = await getAdminSettings(req.userId);
            const s = { ...oldS };

            const encToken = s[K('BotToken')];
            if (encToken) {
                try {
                    const decrypted = decryptToken(encToken);
                    if (decrypted) await telegramBot.deleteWebhook(decrypted);
                } catch (e) {}
            }

            const names = ['BotToken', 'BotTokenHash', 'BotPassword', 'ChannelId', 'BotUsername',
                'BotName', 'BotId', 'ChannelTitle', 'Verified', 'WebhookUrl', 'WebhookSetAt'];
            names.forEach((n) => { delete s[K(n)]; });

            await supabase
                .from('admincustomers')
                .update({ telegramsettings: s, updatedat: new Date().toISOString() })
                .eq('id', String(req.userId));

            res.json({ success: true, message: '✅ Sozlamalar o\'chirildi!' });
        } catch (error) {
            console.error(`❌ DELETE ${type}-bot xatosi:`, error);
            res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
        }
    });
});

module.exports = router;
