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


// Kanal ID: -100... raqam yoki @username (t.me/username ham) — Bot API chat_id ikkalasini ham qabul qiladi
function normalizeChannelId(v) {
    let s = String(v || '').trim().replace(/^https?:\/\/(t\.me|telegram\.me)\//i, '').replace(/\/$/, '');
    if (!s) return '';
    if (/^-?\d+$/.test(s)) return s;
    s = s.replace(/^@/, '');
    return /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(s) ? '@' + s : null;
}

function pick(obj, ...names) {
    if (!obj) return undefined;
    for (const n of names) {
        if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    }
    return undefined;
}

// Webhook base URL: BASE_URL env noto'g'ri/bo'sh bo'lsa Telegramga
// axlat URL yubormaymiz ("invalid webhook URL" xatosi shundan edi),
// load-balancer manziliga qaytamiz (boshqa route'lardagi pattern).
const DEFAULT_WEBHOOK_BASE = 'https://cloud-api-lb.xojiakbarxasanboyev28.workers.dev';
function webhookBaseUrl() {
    const raw = String(process.env.BASE_URL || '').trim().replace(/\/+$/, '');
    if (!raw) return DEFAULT_WEBHOOK_BASE;
    try {
        const u = new URL(raw);
        if (u.protocol !== 'https:' || !u.hostname.includes('.')) throw new Error('bad base url');
        return raw;
    } catch (e) {
        console.warn('⚠ BASE_URL noto\'g\'ri, webhook uchun standart manzil ishlatiladi');
        return DEFAULT_WEBHOOK_BASE;
    }
}

// Bitta adminni topish + telegramSettings ni olish (har ikkala yozilishida ham)
async function getAdminSettings(userId) {
    const { data } = await supabase.from('admincustomers').select('*').eq('id', String(userId)).maybeSingle();
    if (!data) return { admin: null, s: {} };
    let s = pick(data, 'telegramsettings', 'telegramSettings') || {};
    // jsonb ba'zan string bo'lib qaytishi mumkin — parse qilamiz,
    // aks holda spread asosiy bot kalitlarini yo'qotadi va badge
    // "Sozlanmagan" bo'lib qoladi.
    if (typeof s === 'string') { try { s = JSON.parse(s) || {}; } catch (e) { s = {}; } }
    if (!s || typeof s !== 'object' || Array.isArray(s)) s = {};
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
                    botPasswordRevealable: !!s[K('BotPasswordEnc')],
                    channelId: s[K('ChannelId')] || '',
                    channelType: s[K('ChannelType')] === 'group' ? 'group' : 'channel',
                    channelTitle: s[K('ChannelTitle')] || '',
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

            // Token bo'sh/maskalangan kelsa — saqlangan eskisi ishlatiladi
            let token = String(body.botToken || '').trim();
            if ((!token || token.includes('...') || token.includes('•') || /^\*+$/.test(token)) && s[K('BotToken')]) token = decryptToken(s[K('BotToken')]) || '';

            const channel = normalizeChannelId(body.channelId);
            const channelType = body.channelType === 'group' ? 'group' : 'channel';
            let pass = String(body.botPassword || '').trim();
            if (/^\*+$/.test(pass)) pass = ''; // ******** = o'zgarmagan

            if (!token) {
                return res.status(400).json({ success: false, message: 'Bot Token majburiy!' });
            }
            if (body.channelId && !channel) {
                return res.status(400).json({ success: false, message: 'Kanal ID noto\'g\'ri format! Misol: -1001234567890 yoki @kanal_nomi' });
            }
            if (pass && pass.length < 4) {
                return res.status(400).json({ success: false, message: 'Parol kamida 4 ta belgidan iborat bo\'lsin!' });
            }

            // Kanal ixtiyoriy: kanalsiz token getMe bilan tekshiriladi,
            // davomat shaxsiy xabarlar orqali ketadi
            let adminCheck;
            if (channel) {
                adminCheck = await telegramBot.checkBotIsAdmin(token, channel);
                if (!adminCheck.success) {
                    return res.status(400).json({
                        success: false,
                        message: adminCheck.error,
                        action: adminCheck.action,
                        botUsername: adminCheck.botUsername
                    });
                }
            } else {
                const verify = await telegramBot.verifyBotToken(token);
                if (!verify.success) {
                    return res.status(400).json({ success: false, message: verify.error || 'Bot token noto\'g\'ri!' });
                }
                adminCheck = { botUsername: verify.botUsername, botName: verify.botName, botId: verify.botId, channelTitle: '' };
            }

            const baseUrl = webhookBaseUrl();
            const webhookResult = await telegramBot.setupWebhookForBot(token, baseUrl);

            // ❗ TUZATILDI: telegramSettings — bitta object, eskisini olib yangilaymiz
            // Jadval ustuni esa kichik harfda: telegramsettings
            const newSettings = {
                ...s,
                [K('BotToken')]: encryptToken(token),
                [K('BotTokenHash')]: hashToken(token),
                [K('ChannelId')]: channel,
                [K('ChannelType')]: channelType,
                [K('BotUsername')]: adminCheck.botUsername,
                [K('BotName')]: adminCheck.botName,
                [K('BotId')]: adminCheck.botId,
                [K('ChannelTitle')]: adminCheck.channelTitle,
                [K('Verified')]: true,
                [K('WebhookSetAt')]: new Date().toISOString()
            };

            // Parol faqat kiritilsa yangilanadi (bo'sh bo'lsa eskisi o'zgarmaydi)
            if (pass) {
                newSettings[K('BotPassword')] = await bcrypt.hash(pass, 10);
                // Ko'z (reveal) uchun shifrlangan nusxa — faqat
                // autentifikatsiyalangan reveal endpointi qaytaradi
                newSettings[K('BotPasswordEnc')] = encryptToken(pass);
            }

            const { data: updRows, error: updErr } = await supabase
                .from('admincustomers')
                .update({ telegramsettings: newSettings, updatedat: new Date().toISOString() })
                .eq('id', String(req.userId))
                .select('id');
            if (updErr) throw new Error(updErr.message);
            if (!updRows || updRows.length === 0) throw new Error('Admin topilmadi, sozlama saqlanmadi!');

            res.json({
                success: true,
                message: '✅ Sozlamalar saqlandi!',
                settings: {
                    botUsername: adminCheck.botUsername,
                    botName: adminCheck.botName,
                    channelId: channel,
                    channelType,
                    channelTitle: adminCheck.channelTitle,
                    verified: true,
                    botPasswordSet: pass ? true : !!s[K('BotPassword')],
                    botPasswordRevealable: pass ? true : !!s[K('BotPasswordEnc')],
                    webhookSet: webhookResult.success
                }
            });
        } catch (error) {
            console.error(`❌ PUT ${type}-bot xatosi:`, error);
            res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
        }
    });

    // ─────────────────────────────────────────────────────────
    // POST /api/settings/{teacher,staff}-bot/verify
    // Saqlashdan OLDIN tekshirish: token getMe, kanal/guruh
    // getChat + bot adminligi. Hech narsa saqlanmaydi.
    // ─────────────────────────────────────────────────────────
    router.post(`${route}/verify`, authAdminCustomer, async (req, res) => {
        try {
            const body = req.body || {};
            const { s } = await getAdminSettings(req.userId);

            let token = String(body.botToken || '').trim();
            if ((!token || token.includes('...') || token.includes('•') || /^\*+$/.test(token)) && s[K('BotToken')]) {
                token = decryptToken(s[K('BotToken')]) || '';
            }
            if (!token) {
                return res.status(400).json({ success: false, message: 'Bot token kiritilishi shart!' });
            }

            const channel = normalizeChannelId(body.channelId);
            if (body.channelId && !channel) {
                return res.status(400).json({ success: false, message: 'Kanal/Guruh ID noto\'g\'ri format! Misol: -1001234567890 yoki @kanal_nomi' });
            }
            const channelType = body.channelType === 'group' ? 'group' : 'channel';

            if (!channel) {
                const verify = await telegramBot.verifyBotToken(token);
                if (!verify.success) {
                    return res.status(400).json({ success: false, message: '❌ Bot token noto\'g\'ri! @BotFather dan olingan tokenni tekshiring.' });
                }
                return res.json({
                    success: true,
                    message: `✅ Tekshirildi! Bot: @${verify.botUsername}. Kanal/Guruh ID kiritilmadi (ixtiyoriy) — saqlasangiz bot ulanadi, xabarlar shaxsiy boradi.`,
                    botUsername: verify.botUsername,
                    botName: verify.botName,
                    channelId: '',
                    channelType
                });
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

            // Tanlangan tur haqiqiy chat turiga mos kelmasa ogohlantiramiz
            const actualIsGroup = adminCheck.chatType === 'group' || adminCheck.chatType === 'supergroup';
            const typeNote = (channelType === 'group') !== actualIsGroup
                ? ` Eslatma: bu chat aslida ${actualIsGroup ? 'guruh' : 'kanal'} ekan.`
                : '';

            res.json({
                success: true,
                message: `✅ Tekshirildi! Bot: @${adminCheck.botUsername}, ${actualIsGroup ? 'Guruh' : 'Kanal'}: ${adminCheck.channelTitle || channel} (bot admin).${typeNote} Saqlasangiz bot avtomatik ulanadi.`,
                botUsername: adminCheck.botUsername,
                botName: adminCheck.botName,
                channelId: channel,
                channelType: actualIsGroup ? 'group' : 'channel',
                channelTitle: adminCheck.channelTitle || ''
            });
        } catch (error) {
            console.error(`❌ POST ${type}-bot/verify xatosi:`, error);
            res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
        }
    });

    // ─────────────────────────────────────────────────────────
    // POST /api/settings/{teacher,staff}-bot/reveal
    // Render uslubidagi ko'z tugmasi: saqlangan token/parolni
    // faqat autentifikatsiyalangan adminning o'ziga qaytaradi.
    // Body: { field: 'botToken' | 'botPassword' }
    // ─────────────────────────────────────────────────────────
    router.post(`${route}/reveal`, authAdminCustomer, async (req, res) => {
        try {
            const field = (req.body || {}).field;
            const { s } = await getAdminSettings(req.userId);
            res.set('Cache-Control', 'no-store');
            if (field === 'botToken') {
                const enc = s[K('BotToken')] || '';
                const value = enc ? decryptToken(enc) : '';
                if (!value) return res.status(404).json({ success: false, message: 'Saqlangan token topilmadi!' });
                return res.json({ success: true, field, value });
            }
            if (field === 'botPassword') {
                const enc = s[K('BotPasswordEnc')] || '';
                const value = enc ? decryptToken(enc) : '';
                if (!value) {
                    return res.status(404).json({
                        success: false,
                        message: s[K('BotPassword')]
                            ? 'Bu parol eski usulda (hash) saqlangan, ko\'rsatib bo\'lmaydi. Tahrirlash tugmasini bosib parolni qayta kiritib saqlang — keyin ko\'z bilan ko\'rish mumkin bo\'ladi.'
                            : 'Saqlangan parol topilmadi!'
                    });
                }
                return res.json({ success: true, field, value });
            }
            return res.status(400).json({ success: false, message: 'Noto\'g\'ri maydon!' });
        } catch (error) {
            console.error(`❌ POST ${type}-bot/reveal xatosi:`, error);
            res.status(500).json({ success: false, message: 'Server xatosi!' });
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

            const names = ['BotToken', 'BotTokenHash', 'BotPassword', 'BotPasswordEnc', 'ChannelId', 'ChannelType', 'BotUsername',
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

// ============================================================
// ASOSIY TELEGRAM BOT (/api/settings/telegram*)
// Sozlamalar sahifasidagi "Telegram Bot" bo'limi.
// Saqlash joyi — o'sha telegramsettings JSON ichidagi asosiy
// kalitlar (botToken/channelId/...): davomat (attendances.js),
// teacher-panel va webhook ham aynan shularni o'qiydi,
// shuning uchun bitta haqiqat manbai saqlanadi.
// Token hech qachon frontendga to'liq qaytarilmaydi (maskalangan).
// ============================================================

const MAIN_TG_KEYS = ['botToken', 'botTokenHash', 'channelId', 'botUsername', 'botName',
    'botId', 'channelTitle', 'verified', 'enabled', 'webhookUrl', 'webhookSetAt'];
const BOT_TOKEN_RE = /^\d{5,}:[A-Za-z0-9_-]{20,}$/;

function mainSettingsView(s) {
    const encToken = pick(s, 'botToken', 'bottoken') || '';
    let maskedToken = '';
    if (encToken) {
        const decrypted = decryptToken(encToken);
        maskedToken = decrypted ? maskToken(decrypted) : '••••••••••';
    }
    return {
        botToken: maskedToken,
        // Token kaliti yo'qolsa ham hash/username+verified saqlangan
        // bo'lsa bot ulangan hisoblanadi (badge Sozlanmagan demaydi)
        botTokenSet: !!encToken || !!s.botTokenHash || !!(s.botUsername && (s.verified === true || s.verified === 'true')),
        channelId: pick(s, 'channelId', 'channelid') || '',
        botUsername: s.botUsername || '',
        botName: s.botName || '',
        channelTitle: s.channelTitle || '',
        verified: s.verified === true || s.verified === 'true',
        enabled: s.enabled !== false
    };
}

async function saveMainSettings(userId, s, patch) {
    const fresh = await getAdminSettings(userId);
    const base = fresh && fresh.admin ? fresh.s : s;
    const newSettings = { ...base, ...patch };
    const { data: rows, error } = await supabase
        .from('admincustomers')
        .update({ telegramsettings: newSettings, updatedat: new Date().toISOString() })
        .eq('id', String(userId))
        .select('id');
    if (error) throw new Error(error.message);
    if (!rows || rows.length === 0) throw new Error('Admin topilmadi, Telegram sozlamasi saqlanmadi!');
    return newSettings;
}

// getMe: token aniq rad etilganini (401) tarmoq xatosidan ajratamiz
async function verifyTokenDetailed(token) {
    const b = telegramBot.getBot(token);
    if (!b) return { ok: false, definitive: true, error: 'Bot yaratilmadi (token formati noto\'g\'ri)' };
    try {
        const me = await b.getMe();
        return { ok: true, botId: me.id, botUsername: me.username, botName: me.first_name };
    } catch (error) {
        const code = error?.response?.body?.error_code;
        if (code === 401 || code === 404) {
            return { ok: false, definitive: true, error: 'Bot token noto\'g\'ri (Telegram rad etdi). @BotFather dan olingan tokenni tekshiring.' };
        }
        return { ok: false, definitive: false, error: 'Telegram serveriga ulanib bo\'lmadi, token tekshirilmadi. Internet/server holatini tekshirib, qayta urinib ko\'ring.' };
    }
}

// GET /api/settings/telegram
router.get('/telegram', authAdminCustomer, async (req, res) => {
    try {
        const { admin, s } = await getAdminSettings(req.userId);
        if (!admin) return res.status(404).json({ success: false, message: 'Foydalanuvchi topilmadi!' });
        res.json({ success: true, settings: mainSettingsView(s) });
    } catch (error) {
        console.error('❌ GET telegram xatosi:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// PUT /api/settings/telegram  { botToken?, channelId? (ixtiyoriy), enabled? }
router.put('/telegram', authAdminCustomer, async (req, res) => {
    try {
        const body = req.body || {};
        const { admin, s } = await getAdminSettings(req.userId);
        if (!admin) return res.status(404).json({ success: false, message: 'Foydalanuvchi topilmadi!' });

        // Kanal ID ixtiyoriy: bo'sh/missing bo'lsa token-only saqlanadi
        const channel = normalizeChannelId(body.channelId);
        if (body.channelId && !channel) {
            return res.status(400).json({ success: false, message: 'Kanal ID noto\'g\'ri format! Misol: -1001234567890 yoki @kanal_nomi' });
        }

        // Yangi token kelmasa (yoki maskalangan bo'lsa) — saqlangani ishlatiladi
        let token = String(body.botToken || '').trim();
        const isNewToken = !!token && !token.includes('...');
        if (isNewToken && !BOT_TOKEN_RE.test(token)) {
            return res.status(400).json({ success: false, message: 'Bot token formati noto\'g\'ri! Misol: 123456789:ABCdefGHIjklMNOpqrsTUVwxyz' });
        }
        if (!isNewToken) {
            const saved = pick(s, 'botToken', 'bottoken');
            token = saved ? (decryptToken(saved) || '') : '';
        }
        if (!token) return res.status(400).json({ success: false, message: 'Bot Token majburiy!' });

        const verify = await verifyTokenDetailed(token);
        if (!verify.ok && verify.definitive) {
            // Aniqlangan noto'g'ri token saqlanmaydi
            return res.status(400).json({ success: false, message: verify.error });
        }

        let verified = false;
        let channelTitle = channel ? (s.channelTitle || '') : '';
        let warning = '';
        if (verify.ok && !channel) {
            // Token tekshirildi, kanal yo'q — bot ulangan, kanal keyin qo'shilishi mumkin
            verified = true;
            warning = 'Bot ulandi, kanal ID kiritilmadi (ixtiyoriy). Kanalga xabar uchun keyinroq Kanal ID qo\'shing.';
        } else if (verify.ok) {
            const adminCheck = await telegramBot.checkBotIsAdmin(token, channel);
            if (adminCheck.success) {
                verified = true;
                channelTitle = adminCheck.channelTitle || channelTitle;
            } else {
                warning = adminCheck.error || 'Bot kanalda admin ekanligini tekshirib bo\'lmadi.';
            }
        } else {
            warning = verify.error;
        }

        const patch = {
            botToken: encryptToken(token),
            botTokenHash: hashToken(token),
            channelId: channel,
            verified,
            enabled: body.enabled !== false,
            channelTitle
        };
        if (verify.ok) {
            patch.botUsername = verify.botUsername;
            patch.botName = verify.botName;
            patch.botId = verify.botId;
        }
        const newSettings = await saveMainSettings(req.userId, s, patch);

        res.json({
            success: true,
            verified,
            message: verified
                ? (channel ? '✅ Sozlamalar saqlandi va kanal tekshirildi!' : warning)
                : warning,
            verification: {
                botUsername: newSettings.botUsername || '',
                channelTitle: newSettings.channelTitle || ''
            },
            settings: mainSettingsView(newSettings)
        });
    } catch (error) {
        console.error('❌ PUT telegram xatosi:', error);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message });
    }
});

// DELETE /api/settings/telegram — faqat asosiy bot kalitlari o'chadi,
// teacher/staff bot sozlamalariga tegilmaydi
router.delete('/telegram', authAdminCustomer, async (req, res) => {
    try {
        const { admin, s: oldS } = await getAdminSettings(req.userId);
        if (!admin) return res.status(404).json({ success: false, message: 'Foydalanuvchi topilmadi!' });
        const s = { ...oldS };

        const encToken = pick(s, 'botToken', 'bottoken');
        if (encToken) {
            try {
                const decrypted = decryptToken(encToken);
                if (decrypted) await telegramBot.deleteWebhook(decrypted);
            } catch (e) {}
        }
        MAIN_TG_KEYS.forEach((k) => { delete s[k]; });
        delete s.bottoken; delete s.channelid;

        const { error } = await supabase
            .from('admincustomers')
            .update({ telegramsettings: s, updatedat: new Date().toISOString() })
            .eq('id', String(req.userId));
        if (error) throw new Error(error.message);

        res.json({ success: true, message: '✅ Sozlamalar o\'chirildi!' });
    } catch (error) {
        console.error('❌ DELETE telegram xatosi:', error);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message });
    }
});

// POST /api/settings/telegram/test — test xabar FAQAT adminning o'zi
// sozlagan kanalga ketadi; body dagi chatId e'tiborga olinmaydi
router.post('/telegram/test', authAdminCustomer, async (req, res) => {
    try {
        const { admin, s } = await getAdminSettings(req.userId);
        if (!admin) return res.status(404).json({ success: false, message: 'Foydalanuvchi topilmadi!' });

        const encToken = pick(s, 'botToken', 'bottoken');
        const token = encToken ? decryptToken(encToken) : '';
        const lockType = String(req.body?.lockType || 'students');
        const channelByType = {
            students: pick(s, 'studentsChannelId', 'studentschannelid'),
            teachers: pick(s, 'teacherChannelId', 'teacherchannelid'),
            staff: pick(s, 'staffChannelId', 'staffchannelid')
        };
        const channelId = channelByType[lockType] || pick(s, 'channelId', 'channelid') || '';

        if (!token || !channelId) {
            return res.status(400).json({
                success: false,
                message: 'Telegram bot sozlanmagan. Avval Bot Token va Kanal ID ni kiritib saqlang.'
            });
        }

        const schoolName = pick(admin, 'schoolname', 'schoolName') || '';
        const result = await telegramBot.sendTestMessage(token, channelId, schoolName);
        if (!result.success) {
            return res.status(400).json({
                success: false,
                message: 'Test xabar yuborilmadi: ' + (result.error || 'noma\'lum xato') +
                    '. Bot kanalda admin ekanligini tekshiring.'
            });
        }

        if (s.verified !== true) {
            try { await saveMainSettings(req.userId, s, { verified: true }); } catch (e) {}
        }
        res.json({ success: true, message: '✅ Test xabar yuborildi!' });
    } catch (error) {
        console.error('❌ POST telegram/test xatosi:', error);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message });
    }
});

// POST /api/settings/telegram/setup-webhook
router.post('/telegram/setup-webhook', authAdminCustomer, async (req, res) => {
    try {
        const { admin, s } = await getAdminSettings(req.userId);
        if (!admin) return res.status(404).json({ success: false, message: 'Foydalanuvchi topilmadi!' });

        const encToken = pick(s, 'botToken', 'bottoken');
        const token = encToken ? decryptToken(encToken) : '';
        if (!token) {
            return res.status(400).json({
                success: false,
                message: 'Avval Bot Token va Kanal ID ni kiritib saqlang, keyin webhook o\'rnating.'
            });
        }

        const baseUrl = webhookBaseUrl();
        const result = await telegramBot.setupWebhookForBot(token, baseUrl);
        if (!result.success) {
            return res.status(400).json({
                success: false,
                message: 'Webhook o\'rnatilmadi: ' + (result.error || 'noma\'lum xato')
            });
        }

        // Webhook URL ichida token bor — uni saqlamaymiz ham, qaytarmaymiz ham
        try {
            await saveMainSettings(req.userId, s, {
                webhookSetAt: new Date().toISOString(),
                webhookBaseUrl: baseUrl
            });
        } catch (e) {}

        res.json({ success: true, message: '✅ Webhook muvaffaqiyatli o\'rnatildi!' });
    } catch (error) {
        console.error('❌ POST telegram/setup-webhook xatosi:', error);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message });
    }
});

// GET /api/settings/telegram/users — shu adminning ulangan telegram foydalanuvchilari
router.get('/telegram/users', authAdminCustomer, async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('telegramusers')
            .select('*')
            .eq('admincustomerid', String(req.userId))
            .limit(1000);
        if (error) throw new Error(error.message);

        const users = (data || [])
            .filter(u => pick(u, 'isactive', 'isActive') === true || pick(u, 'isactive', 'isActive') === 1)
            .map(u => {
                const fullName = pick(u, 'fullname', 'fullName') || '';
                return {
                    _id: String(pick(u, 'id', '_id')),
                    linkedEntityType: pick(u, 'usertype', 'userType') || '',
                    entityName: fullName,
                    firstName: fullName.split(' ')[0] || '',
                    phone: u.phone || '',
                    telegramUsername: pick(u, 'telegramusername', 'telegramUsername', 'username') || '',
                    createdAt: pick(u, 'createdat', 'createdAt') || null
                };
            });
        res.json({ success: true, data: users });
    } catch (error) {
        console.error('❌ GET telegram/users xatosi:', error);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message });
    }
});

// DELETE /api/settings/telegram/users/:id — faqat o'z adminiga tegishli yozuv
router.delete('/telegram/users/:id', authAdminCustomer, async (req, res) => {
    try {
        const id = String(req.params.id || '');
        const { data: row, error: findError } = await supabase
            .from('telegramusers')
            .select('*')
            .eq('id', id)
            .maybeSingle();
        if (findError) throw new Error(findError.message);
        if (!row || String(pick(row, 'admincustomerid', 'adminCustomerId')) !== String(req.userId)) {
            return res.status(404).json({ success: false, message: 'Foydalanuvchi topilmadi!' });
        }
        const { error } = await supabase.from('telegramusers').delete().eq('id', id);
        if (error) throw new Error(error.message);
        res.json({ success: true, message: '✅ Ulanish uzildi!' });
    } catch (error) {
        console.error('❌ DELETE telegram/users xatosi:', error);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message });
    }
});

// ============================================================
// XARITA: o'quv markaz joylashuvi + radius + o'qituvchi yo'llari keshi
// telegramsettings.mapCenter = { lat, lng, radius, address, routes }
// routes: { [teacherId]: { fromLat, fromLng, toLat, toLng, distance,
//           duration, geometry: [[lat,lng],...], fallback } }
// ============================================================
router.get('/map-center', authAdminCustomer, async (req, res) => {
    try {
        const { admin, s } = await getAdminSettings(req.userId);
        if (!admin) return res.status(404).json({ success: false, message: 'Foydalanuvchi topilmadi!' });
        res.json({ success: true, mapCenter: s.mapCenter || null });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message });
    }
});

router.put('/map-center', authAdminCustomer, async (req, res) => {
    try {
        const body = req.body || {};
        const lat = parseFloat(body.lat), lng = parseFloat(body.lng);
        const radius = Math.round(parseFloat(body.radius));
        if (isNaN(lat) || lat < -90 || lat > 90 || isNaN(lng) || lng < -180 || lng > 180) {
            return res.status(400).json({ success: false, message: 'Koordinata xato!' });
        }
        if (isNaN(radius) || radius < 10 || radius > 50000) {
            return res.status(400).json({ success: false, message: 'Radius 10-50000 metr!' });
        }
        const { admin, s } = await getAdminSettings(req.userId);
        if (!admin) return res.status(404).json({ success: false, message: 'Foydalanuvchi topilmadi!' });
        // Yo'llar keshini cheklaymiz: geometry nuqtalari va umumiy hajm
        let routes = {};
        if (body.routes && typeof body.routes === 'object' && !Array.isArray(body.routes)) {
            for (const [tid, r] of Object.entries(body.routes).slice(0, 600)) {
                if (!r || !Array.isArray(r.geometry)) continue;
                routes[String(tid).slice(0, 64)] = {
                    fromLat: parseFloat(r.fromLat), fromLng: parseFloat(r.fromLng),
                    toLat: parseFloat(r.toLat), toLng: parseFloat(r.toLng),
                    distance: parseFloat(r.distance) || 0,
                    duration: (parseFloat(r.distance) || 0) > 0 ? Math.round((parseFloat(r.distance) || 0) / (5000 / 3600)) : 0, // piyoda 5 km/soat
                    fallback: !!r.fallback,
                    geometry: r.geometry.slice(0, 2000).map(p => [parseFloat(p[0]), parseFloat(p[1])])
                        .filter(p => isFinite(p[0]) && isFinite(p[1]))
                };
            }
        }
        const mapCenter = {
            lat, lng, radius,
            address: String(body.address || '').slice(0, 300),
            routes,
            updatedat: new Date().toISOString()
        };
        await saveMainSettings(req.userId, s, { mapCenter });
        const verify = await getAdminSettings(req.userId);
        const saved = verify.s && verify.s.mapCenter;
        if (!saved || Math.abs(parseFloat(saved.lat) - lat) > 1e-9 || Math.abs(parseFloat(saved.lng) - lng) > 1e-9 || parseInt(saved.radius, 10) !== radius) {
            return res.status(500).json({ success: false, message: 'Xarita saqlanmadi, qayta urining!' });
        }
        res.json({ success: true, message: 'Xarita saqlandi!', mapCenter: saved });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message });
    }
});

module.exports = router;
