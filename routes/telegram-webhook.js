// ============================================================
// TELEGRAM WEBHOOK ROUTE (/api/telegram/webhook/:token) - SUPABASE VERSIYA
// ⭐ TUZATILDI: Guruh boti uchun maxsus xavfsizlik mantiqi
// ⭐ Telefon raqam guruh a'zolaridan bo'lsa -> Guruh paroli so'raladi
// ============================================================

const ex = require('ex' + 'press');
const router = ex.Router();
const { supabase } = require('../config/supabase');
const telegramBot = require('../telegram-bot');
const {
    phoneKey,
    verifyAnyPassword,
    decryptToken
} = require('../utils/tokenHelpers');

const MAX_PASSWORD_ATTEMPTS = 5;

function pick(obj, ...names) {
    if (!obj) return undefined;
    for (const n of names) {
        if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    }
    return undefined;
}
function rowId(row) { return pick(row, 'id', '_id'); }

// Supabase da bot egasini topish (admin + teacher/staff turi)
async function findOwnerByToken(token) {
    const { data: admins } = await supabase.from('admincustomers').select('*').limit(1000);
    for (const admin of (admins || [])) {
        const s = pick(admin, 'telegramsettings', 'telegramSettings') || {};
        const teacherToken = pick(s, 'teacherBotToken', 'teacherbottoken');
        const staffToken = pick(s, 'staffBotToken', 'staffbottoken');
        const botToken = pick(s, 'botToken', 'bottoken');
        if (teacherToken && decryptToken(teacherToken) === token) {
            return { admin, type: 'teacher' };
        }
        if (staffToken && decryptToken(staffToken) === token) {
            return { admin, type: 'staff' };
        }
        if (botToken && decryptToken(botToken) === token) {
            return { admin, type: 'main' };
        }
    }
    return null;
}
// ⭐ Xodim / o'qituvchining SHAXSIY boti: token shu odamning "telegram" ustunida saqlanadi
function safeDecrypt(value) {
    if (!value) return null;
    try { return decryptToken(value); } catch (e) { return null; }
}
async function findPersonalBotPeople(token) {
    const found = [];
    for (const [coll, type] of [['staff', 'staff'], ['teachers', 'teacher']]) {
        const { data, error } = await supabase.from(coll).select('*').limit(1000);
        if (error) { console.error(`${coll} o'qish xatosi:`, error.message); continue; }
        for (const person of (data || [])) {
            const saved = person.telegram?.botToken || person.telegram?.bottoken;
            if (saved && safeDecrypt(saved) === token) found.push({ person, type });
        }
    }
    return found;
}
// Bazaga yozish xatolari jim o'tib ketmaydi, logda ko'rinadi
async function must(query) {
    const result = await query;
    if (result.error) throw new Error('telegramusers: ' + result.error.message);
    return result;
}
async function findTgUser(chatIdStr) {
    const { data } = await must(supabase.from('telegramusers').select('*').limit(1000));
    return (data || []).find(u => String(pick(u, 'telegramid', 'telegramId')) === String(chatIdStr)) || null;
}
async function updateTgUser(chatIdStr, patch) {
    const user = await findTgUser(chatIdStr);
    if (!user) return null;
    const { data } = await must(supabase.from('telegramusers').update(patch).eq('id', String(rowId(user))).select('*').maybeSingle());
    return data || user;
}

router.post('/:token', async (req, res) => {
    res.sendStatus(200);
    try {
        const { token } = req.params;
        const msg = req.body?.message;
        if (!msg || !msg.chat) return;

        const bot = telegramBot.getBot(token);
        if (!bot) return;

        const chatId = msg.chat.id;
        const chatIdStr = String(chatId);
        const text = typeof msg.text === 'string' ? msg.text : null;
        const contact = msg.contact;

        const owner = await findOwnerByToken(token);
        const { data: allGroups } = await supabase.from('groups').select('*').limit(1000);
        const group = (allGroups || []).find(g => { const gt = g.telegram?.botToken || g.telegram?.bottoken; return gt && decryptToken(gt) === token; }) || null;

        const removeKb = { reply_markup: { remove_keyboard: true } };
        const contactKb = {
            reply_markup: {
                keyboard: [[{ text: '📱 Telefon raqamni yuborish', request_contact: true }]],
                resize_keyboard: true,
                one_time_keyboard: true
            }
        };

        const user = await findTgUser(chatIdStr);
        const state = user ? user.state : 'new';


        // Owner account deep-link: /start link_CODE
        if (text && /^\/start link_[A-Za-z0-9_-]+$/.test(text.trim())) {
            const code=text.trim().slice('/start link_'.length);
            const hash=require('crypto').createHash('sha256').update(code).digest('hex');
            const {data:admins}=await supabase.from('admincustomers').select('*').limit(1000);
            let done=false;
            for(const admin of (admins||[])){
              let s=pick(admin,'telegramsettings','telegramSettings')||{}; if(typeof s==='string'){try{s=JSON.parse(s)||{}}catch{s={}}}
              const p=s.ownerTelegramLink;
              if(p&&p.hash===hash&&new Date(p.expiresAt)>new Date()){
                s.ownerTelegram={telegramId:chatIdStr,username:msg.from?.username||null,firstName:msg.from?.first_name||'',lastName:msg.from?.last_name||'',linkedAt:new Date().toISOString()};
                delete s.ownerTelegramLink;
                await supabase.from('admincustomers').update({telegramsettings:s,updatedat:new Date().toISOString()}).eq('id',String(rowId(admin)));
                done=true;break;
              }
            }
            await bot.sendMessage(chatId,done?'✅ Telegram akkauntingiz CludeCRM ga muvaffaqiyatli bog\'landi.':'❌ Havola eskirgan yoki noto\'g\'ri. CludeCRM Telegram panelidan yangi havola oling.',removeKb);
            return;
        }

        // ───────── /start ─────────
        if (text === '/start') {
            const { data: allTg } = await supabase.from('telegramusers').select('*').limit(1000);
            const active = (allTg || []).find(u => String(pick(u, 'telegramid', 'telegramId')) === chatIdStr && (pick(u, 'isactive', 'isActive') === true || pick(u, 'isactive', 'isActive') === 1));
            if (active) {
                await bot.sendMessage(chatId, '✅ Siz tizimga allaqachon ulangansiz.', removeKb);
                return;
            }
            // ❗ TUZATILDI: telegram_users -> telegramusers, _id -> id, isActive -> isactive
            const inactives = (allTg || []).filter(u => String(pick(u, 'telegramid', 'telegramId')) === chatIdStr && !(pick(u, 'isactive', 'isActive') === true || pick(u, 'isactive', 'isActive') === 1));
            for (const u of inactives) {
                await supabase.from('telegramusers').delete().eq('id', String(rowId(u)));
            }
            const { randomUUID } = require('crypto');
            await must(supabase.from('telegramusers').insert({ id: randomUUID(), telegramid: chatIdStr, state: 'awaiting_phone', createdat: new Date().toISOString() }));
            await bot.sendMessage(chatId, 'Assalomu alaykum! Tizimga ulanish uchun telefon raqamingizni yuboring:', contactKb);
            return;
        }

        // ───────── 1-BOSQICH: Telefon raqamni qabul qilish ─────────
        if (contact) {
            if (!msg.from || contact.user_id !== msg.from.id) {
                await bot.sendMessage(chatId, '❌ Iltimos, faqat o\'zingizning raqamingizni yuboring.', removeKb);
                return;
            }

            const key = phoneKey(contact.phone_number);
            let person = null;
            let pType = null;
            let adminId = null;

            if (group) {
                // ⭐ GURUH BOTI: Faqat shu guruhning o'quvchilaridan qidiramiz
                adminId = pick(group, 'admincustomerid', 'adminCustomerId');
                const ids = (group.students || []).map(String);
                const { data: allStudents } = await supabase.from('students').select('*').limit(1000);
                const groupStudents = ids.length ? (allStudents || []).filter(s => ids.includes(String(rowId(s)))) : [];
                person = groupStudents.find(s => phoneKey(s.phone) === key);
                if (person) pType = 'student';
            } else {
                // 1) Shaxsiy bot: faqat shu bot biriktirilgan odam(lar)
                const personal = await findPersonalBotPeople(token);
                const match = personal.find(p => phoneKey(p.person.phone) === key);
                if (match) {
                    person = match.person;
                    pType = match.type;
                    adminId = pick(person, 'admincustomerid', 'adminCustomerId');
                }
            }
            if (!person && !group && owner) {
                // 2) Global/asosiy bot: asosiy botda o'quvchi, o'qituvchi
                // va xodim — uchalasi ham telefon orqali ulanadi
                adminId = rowId(owner.admin);
                const colls = owner.type === 'main'
                    ? [['teachers', 'teacher'], ['staff', 'staff'], ['students', 'student']]
                    : [[owner.type === 'teacher' ? 'teachers' : 'staff', owner.type]];
                for (const [coll, cType] of colls) {
                    const { data: list } = await supabase.from(coll).select('*').limit(1000);
                    const filtered = (list || []).filter(p => String(pick(p, 'admincustomerid', 'adminCustomerId')) === String(adminId));
                    person = filtered.find(p => phoneKey(p.phone) === key);
                    if (person) { pType = cType; break; }
                }
            }

            if (!person) {
                const { data: allTg2 } = await supabase.from('telegramusers').select('*').limit(1000);
                const inactives = (allTg2 || []).filter(u => String(pick(u, 'telegramid', 'telegramId')) === chatIdStr && !(pick(u, 'isactive', 'isActive') === true || pick(u, 'isactive', 'isActive') === 1));
                for (const u of inactives) await supabase.from('telegramusers').delete().eq('id', String(rowId(u)));
                const errorMsg = group
                    ? '❌ Bu telefon raqam ushbu guruhda topilmadi. Administrator bilan bog\'laning.'
                    : '❌ Bu telefon raqam tizimda topilmadi. Administrator bilan bog\'laning.';
                await bot.sendMessage(chatId, errorMsg, removeKb);
                return;
            }

            if (person.status === 'frozen' || person.status === 'inactive') {
                const { data: allTg3 } = await supabase.from('telegramusers').select('*').limit(1000);
                const inactives = (allTg3 || []).filter(u => String(pick(u, 'telegramid', 'telegramId')) === chatIdStr && !(pick(u, 'isactive', 'isActive') === true || pick(u, 'isactive', 'isActive') === 1));
                for (const u of inactives) await supabase.from('telegramusers').delete().eq('id', String(rowId(u)));
                await bot.sendMessage(chatId, '⛔ Hisobingiz faol emas. Administrator bilan bog\'laning.', removeKb);
                return;
            }

            const personName = pick(person, 'fullname', 'fullName') || '';
            if (user) {
                await updateTgUser(chatIdStr, {
                    phone: telegramBot.normalizePhone(contact.phone_number),
                    usertype: pType,
                    linkedentityid: String(rowId(person)),
                    admincustomerid: String(adminId),
                    fullname: personName,
                    attempts: 0,
                    updatedat: new Date().toISOString()
                });
            } else {
                const { randomUUID } = require('crypto');
                await must(supabase.from('telegramusers').insert({
                    id: randomUUID(),
                    telegramid: chatIdStr,
                    phone: telegramBot.normalizePhone(contact.phone_number),
                    usertype: pType,
                    linkedentityid: String(rowId(person)),
                    admincustomerid: String(adminId),
                    fullname: personName,
                    attempts: 0,
                    createdat: new Date().toISOString()
                }));
            }

            if (group) {
                // ⭐ GURUH BOTI: Parol so'raymiz (agar mavjud bo'lsa)
                if (group.password) {
                    await updateTgUser(chatIdStr, { state: 'awaiting_group_password', isactive: false });
                    await bot.sendMessage(chatId, `Rahmat, ${personName}! Endi guruhga kirish parolini kiriting:`, removeKb);
                } else {
                    await updateTgUser(chatIdStr, { state: 'active', isactive: true });
                    await bot.sendMessage(chatId, `✅ Xush kelibsiz, ${personName}! Tizimga muvaffaqiyatli ulandingiz.`, removeKb);
                }
            } else {
                // ⭐ TEACHER/STAFF BOTI (shaxsiy yoki global): Bot parolini so'raydi
                const ownerSettings = owner ? (pick(owner.admin, 'telegramsettings', 'telegramSettings') || {}) : {};
                const botPasswordHash = pick(ownerSettings, `${pType}BotPassword`, `${pType}botpassword`) || '';
                const ownPass = pick(person, 'botpassword', 'botPassword') || person.telegram?.botPassword || person.telegram?.botpassword || '';
                const needsPassword = !!(botPasswordHash || ownPass);

                if (needsPassword) {
                    await updateTgUser(chatIdStr, { state: 'awaiting_bot_password', isactive: false });
                    await bot.sendMessage(chatId, `Rahmat, ${personName}! Endi botga kirish parolini kiriting:`, removeKb);
                } else {
                    await updateTgUser(chatIdStr, { state: 'active', isactive: true });
                    await bot.sendMessage(chatId, `✅ Xush kelibsiz, ${personName}!`, removeKb);
                }
            }
            return;
        }

        // ───────── 2-BOSQICH: Guruh parolini tekshirish ─────────
        if (text && group && state === 'awaiting_group_password') {
            bot.deleteMessage(chatId, msg.message_id).catch(() => {}); // Xavfsizlik uchun o'chiramiz

            if (text.trim() === group.password) {
                await updateTgUser(chatIdStr, { state: 'active', isactive: true, awaitingpassword: false, updatedat: new Date().toISOString() });
                await bot.sendMessage(chatId, '✅ Parol to\'g\'ri! Tizimga muvaffaqiyatli kirdingiz.', removeKb);
            } else {
                const attempts = (user.attempts || 0) + 1;
                if (attempts >= MAX_PASSWORD_ATTEMPTS) {
                    const u2 = await findTgUser(chatIdStr);
                    if (u2) await supabase.from('telegramusers').delete().eq('id', String(rowId(u2)));
                    await bot.sendMessage(chatId, '⛔ Juda ko\'p xato. Qaytadan boshlash uchun /start ni bosing.', removeKb);
                } else {
                    await updateTgUser(chatIdStr, { attempts, updatedat: new Date().toISOString() });
                    await bot.sendMessage(chatId, `❌ Parol noto'g'ri! Qaytadan urinib ko'ring. (${attempts}/${MAX_PASSWORD_ATTEMPTS})`);
                }
            }
            return;
        }

        // ───────── 2-BOSQICH: Bot parolini tekshirish (Teacher/Staff) ─────────
        if (text && state === 'awaiting_bot_password') {
            bot.deleteMessage(chatId, msg.message_id).catch(() => {});
            let isCorrect = false;

            const userTypeVal = pick(user, 'usertype', 'userType');
            const coll = userTypeVal === 'teacher' ? 'teachers' : 'staff';
            const { data: allPersons } = await supabase.from(coll).select('*').limit(1000);
            const person = (allPersons || []).find(p => String(rowId(p)) === String(pick(user, 'linkedentityid', 'linkedEntityId')));

            if (person) {
                const ownerSettings = owner ? (pick(owner.admin, 'telegramsettings', 'telegramSettings') || {}) : {};
                const botPasswordHash = pick(ownerSettings, `${owner?.type}BotPassword`, `${owner?.type}botpassword`) || '';
                const ownPass = pick(person, 'botpassword', 'botPassword') || person.telegram?.botPassword || person.telegram?.botpassword || '';

                if (botPasswordHash && await verifyAnyPassword(text.trim(), botPasswordHash)) isCorrect = true;
                else if (ownPass && await verifyAnyPassword(text.trim(), ownPass)) isCorrect = true;
            }

            if (isCorrect) {
                await updateTgUser(chatIdStr, { state: 'active', isactive: true, awaitingpassword: false, updatedat: new Date().toISOString() });
                await bot.sendMessage(chatId, '✅ Parol to\'g\'ri! Tizimga muvaffaqiyatli kirdingiz.', removeKb);
            } else {
                const attempts = (user.attempts || 0) + 1;
                if (attempts >= MAX_PASSWORD_ATTEMPTS) {
                    const u2 = await findTgUser(chatIdStr);
                    if (u2) await supabase.from('telegramusers').delete().eq('id', String(rowId(u2)));
                    await bot.sendMessage(chatId, '⛔ Juda ko\'p xato. Qaytadan boshlash uchun /start ni bosing.', removeKb);
                } else {
                    await updateTgUser(chatIdStr, { attempts, updatedat: new Date().toISOString() });
                    await bot.sendMessage(chatId, `❌ Parol noto'g'ri! Qaytadan urinib ko'ring. (${attempts}/${MAX_PASSWORD_ATTEMPTS})`);
                }
            }
            return;
        }
    } catch (error) {
        console.error('Webhook xatosi:', error.message);
    }
});

module.exports = router;
