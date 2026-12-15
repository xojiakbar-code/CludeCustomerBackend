// ============================================================
// TELEGRAM BOT - v6.1 (server.js v9.0 ga mos) - SUPABASE VERSIYA
// ⭐ OPTIMALLASHTIRILGAN: Batch processing (tez ishlaydi)
// ⭐ TUZATILDI: Shifrlangan tokenlarni avtomatik deshifrlash
// ============================================================

const TelegramBot = require('node-telegram-bot-api');
const crypto = require('crypto');
const { decrypt, isEncrypted } = require('./config/crypto');

// ═══════════════════════════════════════════════════════════
// GLOBAL CACHE
// ═══════════════════════════════════════════════════════════
const botCache = new Map(); // token -> TelegramBot instance
let mainBot = null;
let isMainBotConfigured = false;

// ═══════════════════════════════════════════════════════════
// YORDAMCHI: BATCH PROCESSING (Tezlik uchun)
// ═══════════════════════════════════════════════════════════
async function processBatched(items, batchSize, delayMs, asyncFn) {
    const results = [];
    for (let i = 0; i < items.length; i += batchSize) {
        const batch = items.slice(i, i + batchSize);
        const batchResults = await Promise.all(batch.map(item => asyncFn(item)));
        results.push(...batchResults);
        
        // Telegram limitiga tushib qolmaslik uchun kichik pauza
        if (i + batchSize < items.length) {
            await new Promise(resolve => setTimeout(resolve, delayMs));
        }
    }
    return results;
}

// ═══════════════════════════════════════════════════════════
// BOT YARATISH VA DESHIFRLASH
// ═══════════════════════════════════════════════════════════

function initBot() {
    const token = process.env.TELEGRAM_BOT_TOKEN;

    if (!token) {
        console.log('⚠ TELEGRAM_BOT_TOKEN env da yo\'q');
        isMainBotConfigured = false;
        return null;
    }

    try {
        mainBot = new TelegramBot(token, { polling: false, request: { timeout: 15000 } });
        isMainBotConfigured = true;
        console.log('✅ Asosiy Telegram bot tayyor');
        return mainBot;
    } catch (error) {
        console.error('❌ Asosiy bot xatosi:', error.message);
        isMainBotConfigured = false;
        return null;
    }
}

function getBot(token) {
    if (!token) return null;
    
    // Token shifrlangan bo'lsa deshifrlaymiz
    let realToken = token;
    if (isEncrypted(token)) {
        const decrypted = decrypt(token);
        if (decrypted) realToken = decrypted;
    }

    if (botCache.has(realToken)) return botCache.get(realToken);

    try {
        const b = new TelegramBot(realToken, { polling: false, request: { timeout: 15000 } });
        botCache.set(realToken, b);
        if (realToken !== token) botCache.set(token, b); // Ikkala kalit bilan ham keshlaymiz
        return b;
    } catch (error) {
        console.error('❌ Bot yaratish xatosi:', error.message);
        return null;
    }
}

function getMainBot() {
    return mainBot;
}

function getBotStatus() {
    return {
        configured: isMainBotConfigured,
        hasToken: !!process.env.TELEGRAM_BOT_TOKEN,
        hasChannel: !!process.env.TELEGRAM_CHANNEL_ID,
        channelId: process.env.TELEGRAM_CHANNEL_ID || null,
        webhookUrl: process.env.WEBHOOK_URL || null,
        cachedBots: botCache.size
    };
}

function clearBotCache() {
    botCache.clear();
    console.log('🗑 Bot cache tozalandi');
}

// ═══════════════════════════════════════════════════════════
// TELEFON NORMALIZATSIYA
// ═══════════════════════════════════════════════════════════
function normalizePhone(phone) {
    if (!phone) return '';
    const cleaned = String(phone).replace(/\D/g, '');
    if (cleaned.startsWith('998') && cleaned.length === 12) return '+' + cleaned;
    if (cleaned.length === 9) return '+998' + cleaned;
    if (cleaned.startsWith('8') && cleaned.length === 10) return '+998' + cleaned.slice(1);
    return '+' + cleaned;
}

// ═══════════════════════════════════════════════════════════
// MARKDOWNV2 ESCAPE
// ═══════════════════════════════════════════════════════════
function escapeMarkdown(text) {
    if (text === null || text === undefined) return '';
    return String(text).replace(/([_*\[\]()~`>#+\-=|{}.!\\])/g, '\\$1');
}

const esc = escapeMarkdown;

function stripMarkdownV2(text) {
    return String(text).replace(/\\([\s\S])|([*_~`])/g, (m, escaped) =>
        (escaped !== undefined ? escaped : '')
    );
}

// ═══════════════════════════════════════════════════════════
// XAVFSIZ YUBORISH
// ═══════════════════════════════════════════════════════════
async function safeSend(b, chatId, text, options = {}) {
    const opts = { parse_mode: 'MarkdownV2', disable_web_page_preview: true, ...options };

    try {
        return await b.sendMessage(chatId, text, opts);
    } catch (error) {
        const desc = error?.response?.body?.description || error?.message || '';

        if (/can't parse entities/i.test(desc) && opts.parse_mode) {
            console.warn(`⚠ MarkdownV2 xatosi — oddiy matn bilan qayta yuborilmoqda`);
            const plainOpts = { ...opts };
            delete plainOpts.parse_mode;
            return await b.sendMessage(chatId, stripMarkdownV2(text), plainOpts);
        }

        throw error;
    }
}

// ═══════════════════════════════════════════════════════════
// ATTENDANCE STATUS
// ═══════════════════════════════════════════════════════════
function getAttStatus(att) {
    if (!att) return null;
    // Holat ustuni 'status' (jadvalda 'attendance' ustuni yo'q);
    // eski yozuvlar/variantlar uchun qolgan nomlar ham tekshiriladi.
    const v = att.status || att.attendance || att.attendancestatus || att.attendance_status;
    if (typeof v === 'string' && v) return v;
    if (typeof att.ispresent === 'boolean') return att.ispresent ? 'present' : (att.reason ? 'absent_reason' : 'absent');
    if (typeof att.is_present === 'boolean') return att.is_present ? 'present' : (att.reason ? 'absent_reason' : 'absent');
    return null;
}

// ═══════════════════════════════════════════════════════════
// BOT TOKENINI TEKSHIRISH
// ═══════════════════════════════════════════════════════════
async function verifyBotToken(token) {
    if (!token) return { success: false, error: 'Token bo\'sh' };

    const b = getBot(token);
    if (!b) return { success: false, error: 'Bot yaratilmadi' };

    try {
        const botInfo = await b.getMe();
        return {
            success: true,
            botId: botInfo.id,
            botUsername: botInfo.username,
            botName: botInfo.first_name
        };
    } catch (error) {
        return { success: false, error: 'Token noto\'g\'ri' };
    }
}

// ═══════════════════════════════════════════════════════════
// BOT KANALDA ADMIN EKANLIGINI TEKSHIRISH
// ═══════════════════════════════════════════════════════════
async function checkBotIsAdmin(token, channelId) {
    if (!token || !channelId) {
        return { success: false, error: 'Bot token yoki kanal ID kiritilmagan', action: 'fill_settings' };
    }

    const b = getBot(token);
    if (!b) {
        return { success: false, error: 'Bot yaratilmadi (token noto\'g\'ri)', action: 'check_token' };
    }

    let botInfo;
    try {
        botInfo = await b.getMe();
    } catch (error) {
        return { success: false, error: 'Bot token noto\'g\'ri', action: 'check_token' };
    }

    let chatInfo;
    try {
        chatInfo = await b.getChat(channelId);
    } catch (error) {
        console.error('❌ Kanal olish xatosi:', error.message);
        let errorMsg = 'Kanal topilmadi';
        if (error.response?.body?.error_code === 400 && error.response.body.description?.includes('chat not found')) {
            errorMsg = '❌ Kanal topilmadi!';
        }
        return { success: false, error: errorMsg, action: 'check_channel_id' };
    }

    let member;
    try {
        member = await b.getChatMember(channelId, botInfo.id);
    } catch (error) {
        return { success: false, error: 'A\'zolikni tekshirib bo\'lmadi', action: 'check_config' };
    }

    const status = member.status;
    const isAdmin = status === 'administrator' || status === 'creator';

    if (status === 'restricted') {
        return { success: false, error: '⚠ Bot faqat A\'ZO, admin emas!', action: 'make_admin', botUsername: botInfo.username, status };
    }

    if (status === 'left' || status === 'kicked') {
        return { success: false, error: '⚠ Bot guruhda yo\'q!', action: 'add_bot', botUsername: botInfo.username };
    }

    if (!isAdmin) {
        return { success: false, error: '⚠ Bot admin emas!', action: 'make_admin', botUsername: botInfo.username };
    }

    return {
        success: true,
        status: status,
        botUsername: botInfo.username,
        botName: botInfo.first_name,
        botId: botInfo.id,
        channelTitle: chatInfo.title || '',
        channelId: chatInfo.id,
        chatType: chatInfo.type,
        canPostMessages: true,
        canEditMessages: true,
        canDeleteMessages: member.can_delete_messages === true
    };
}

// ═══════════════════════════════════════════════════════════
// SANA FORMATLARI
// ═══════════════════════════════════════════════════════════
function formatDateUz(dateStr) {
    if (!dateStr) return '';
    const [y, m, d] = String(dateStr).split('-');
    const months = [
        'yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun',
        'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'
    ];
    return `${parseInt(d)} ${months[parseInt(m) - 1]} ${y}`;
}

function getDayNameUz(dateStr) {
    const days = ['Yakshanba', 'Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba'];
    return days[new Date(dateStr).getDay()];
}

function getStatusEmoji(status) {
    switch (status) {
        case 'present': return '✅';
        case 'absent_reason': return '⚠';
        case 'absent': return '❌';
        default: return '⏳';
    }
}

// ═══════════════════════════════════════════════════════════
// DAVOMAT HISOBOTI FORMATI (ADMIN DARAJASIDA)
// ═══════════════════════════════════════════════════════════
function formatGroupReport({ date, teachers, students, staff, stats, schoolName }) {
    let msg = '';

    if (schoolName) {
        msg += `🏫 *${esc(schoolName)}*\n`;
    }

    msg += `📅 *${esc(formatDateUz(date))}* _\\(${esc(getDayNameUz(date))}\\)_\n`;
    msg += `━━━━━━━━━━━━━━━━━━\n\n`;

    const section = (title, icon, list) => {
        if (!list || list.length === 0) return '';
        let s = `${icon} *${title}* \\(${list.length}\\)\n`;
        list.forEach(p => {
            const reasonText = p.reason ? ` _\\(${esc(p.reason)}\\)_\n` : '\n';
            s += `${getStatusEmoji(p.attendance)} ${esc(p.fullName)}${reasonText}`;
        });
        return s + '\n';
    };

    msg += section('O\'QITUVCHILAR', '👨🏫', teachers);
    msg += section('O\'QUVCHILAR', '🎓', students);
    msg += section('XODIMLAR', '👥', staff);

    msg += `━━━━━━━━━━━━━━━━━━\n`;
    msg += `📊 *JAMI:* ${stats.total} ta\n`;
    msg += `✅ Keldi: ${stats.present}\n`;
    msg += `⚠ Sababli: ${stats.reason}\n`;
    msg += `❌ Kelmadi: ${stats.absent}\n`;

    return msg;
}

// ═══════════════════════════════════════════════════════════
// SHAXSIY XABAR FORMATI
// ═══════════════════════════════════════════════════════════
function formatPersonalMessage({ date, fullName, attendance, reason, roleLabel }) {
    const dateFormatted = formatDateUz(date);
    const dayName = getDayNameUz(date);
    const isStudent = roleLabel === 'O\'quvchi';

    let msg = '';

    if (attendance === 'present') {
        msg += `✅ *Hurmatli ${esc(fullName)}\\!*\n\n`;
        msg += `📅 *Sana:* ${esc(dateFormatted)} _\\(${esc(dayName)}\\)_\n\n`;
        msg += isStudent
            ? `Siz bugun *darsga keldingiz* ✅\n\n`
            : `Siz bugun *ishga keldingiz* ✅\n\n`;
        msg += `Kuningiz yaxshi o'tsin\\! 🌟`;
    } else if (attendance === 'absent_reason') {
        msg += `⚠ *Hurmatli ${esc(fullName)}\\!*\n\n`;
        msg += `📅 *Sana:* ${esc(dateFormatted)} _\\(${esc(dayName)}\\)_\n\n`;
        msg += isStudent
            ? `Siz bugun *sababli kelmadingiz* deb belgilandingiz\\.\n\n`
            : `Siz bugun *sababli yo'q* deb belgilandingiz\\.\n\n`;
        if (reason) {
            msg += `📝 *Sabab:* _${esc(reason)}_\n\n`;
        }
    } else {
        msg += `❌ *Hurmatli ${esc(fullName)}\\!*\n\n`;
        msg += `📅 *Sana:* ${esc(dateFormatted)} _\\(${esc(dayName)}\\)_\n\n`;
        msg += isStudent
            ? `Siz bugun *darsga kelmadingiz* ❌\n\n`
            : `Siz bugun *ishga kelmadingiz* ❌\n\n`;
        msg += `Iltimos, o'qituvchingizga yoki administratorga xabar bering\\.`;
    }

    return msg;
}

// ═══════════════════════════════════════════════════════════
// DAVOMATNI KANALGA YUBORISH (ADMIN DARAJASIDA)
// ═══════════════════════════════════════════════════════════

// DB qatorlari kichik harfli ustunlar bilan keladi (telegramid,
// linkedentityid, fullname, id) — yuborish funksiyalari camelCase
// kutadi; kirishda normallashtiramiz (aks holda chatId undefined).
function normTgUser(u) {
    if (!u) return u;
    return { ...u, telegramId: u.telegramId ?? u.telegramid, linkedEntityId: u.linkedEntityId ?? u.linkedentityid, userType: u.userType ?? u.usertype, fullName: u.fullName ?? u.fullname };
}
function normPerson(p) {
    if (!p) return p;
    return { ...p, _id: p._id ?? p.id, fullName: p.fullName ?? p.fullname ?? '' };
}

async function sendAttendanceToChannel({ token, channelId, date, teachers, students, staff, stats, schoolName }) {
    const b = getBot(token);
    if (!b) return { success: false, error: 'Bot yaratilmadi' };

    const adminCheck = await checkBotIsAdmin(token, channelId);
    if (!adminCheck.success) {
        return { success: false, error: adminCheck.error, action: adminCheck.action };
    }

    try {
        const message = formatGroupReport({ date, teachers, students, staff, stats, schoolName });
        const result = await safeSend(b, channelId, message);

        console.log(`✅ Guruhga xabar yuborildi. Message ID: ${result.message_id}`);
        return { success: true, messageId: result.message_id, chatId: result.chat.id };
    } catch (error) {
        console.error('❌ Guruhga yuborish xatosi:', error.message);
        return { success: false, error: error.message };
    }
}

// ═══════════════════════════════════════════════════════════
// SHAXSIY XABARLARNI YUBORISH (BATCH PARALLEL)
// ═══════════════════════════════════════════════════════════
async function sendPersonalAttendances({ token, date, teachers, students, staff, schoolName, telegramUsers }) {
    telegramUsers = (telegramUsers || []).map(normTgUser);
    const b = getBot(token);
    if (!b) {
        return { success: false, error: 'Bot yaratilmadi', sent: 0, failed: 0, skipped: 0, errors: [], details: [], messages: [] };
    }

    const result = { success: true, sent: 0, failed: 0, skipped: 0, errors: [], details: [], messages: [] };

    const toDigits = (phone) => {
        if (!phone) return '';
        const digits = String(phone).replace(/\D/g, '');
        if (digits.length === 12 && digits.startsWith('998')) return digits;
        if (digits.length === 9) return '998' + digits;
        if (digits.length === 10 && digits.startsWith('8')) return '998' + digits.slice(1);
        return digits;
    };

    const phoneMap = new Map();
    if (Array.isArray(telegramUsers)) {
        telegramUsers.forEach(u => {
            const digits = toDigits(u.phone);
            if (digits) phoneMap.set(digits, u);
        });
    }

    const allPeople = [
        ...(teachers || []).map(t => ({ ...t, roleLabel: 'O\'qituvchi', type: 'teacher' })),
        ...(students || []).map(s => ({ ...s, roleLabel: 'O\'quvchi', type: 'student' })),
        ...(staff || []).map(s => ({ ...s, roleLabel: 'Xodim', type: 'staff' }))
    ];

    await processBatched(allPeople, 10, 400, async (person) => {
        const digits = toDigits(person.phone);
        if (!digits) { result.skipped++; return; }

        const telegramUser = phoneMap.get(digits);
        if (!telegramUser) { result.skipped++; return; }

        try {
            const message = formatPersonalMessage({
                date,
                fullName: person.fullName,
                attendance: person.attendance,
                reason: person.reason,
                roleLabel: person.roleLabel
            });

            const sentMessage = await safeSend(b, telegramUser.telegramId, message);
            
            result.sent++;
            result.messages.push({
                telegramId: telegramUser.telegramId,
                messageId: sentMessage.message_id,
                fullName: person.fullName,
                role: person.roleLabel,
                type: person.type
            });
        } catch (error) {
            result.failed++;
            console.error(`   ❌ ${person.fullName}: ${error.message}`);
        }
    });

    result.success = result.failed === 0;
    return result;
}

// ═══════════════════════════════════════════════════════════
// XABARNI O'CHIRISH
// ═══════════════════════════════════════════════════════════
async function deleteMessage(token, chatId, messageId) {
    if (!token || !chatId || !messageId) {
        return { success: false, error: 'Parametrlar yetarli emas' };
    }

    const b = getBot(token);
    if (!b) return { success: false, error: 'Bot yaratilmadi' };

    try {
        await b.deleteMessage(chatId, messageId);
        return { success: true };
    } catch (error) {
        const errorMsg = error.message || '';

        if (errorMsg.includes('message to delete not found') || errorMsg.includes('message can\'t be deleted')) {
            return { success: true, alreadyDeleted: true };
        }
        if (errorMsg.includes('bot was blocked by the user')) {
            return { success: false, error: 'Bot bloklangan', blocked: true };
        }
        if (errorMsg.includes('chat not found')) {
            return { success: false, error: 'Chat topilmadi' };
        }
        return { success: false, error: errorMsg };
    }
}

// ═══════════════════════════════════════════════════════════
// KO'P XABARLARNI O'CHIRISH (BATCH PARALLEL)
// ═══════════════════════════════════════════════════════════
async function deleteMultipleMessages(token, messages) {
    if (!token || !messages || !Array.isArray(messages)) {
        return { success: false, error: 'Parametrlar yetarli emas', deleted: 0, failed: 0 };
    }

    const result = { success: true, deleted: 0, failed: 0, alreadyDeleted: 0, blocked: 0, details: [] };

    await processBatched(messages, 10, 400, async (msg) => {
        if (!msg.telegramId || !msg.messageId) {
            result.failed++;
            return;
        }

        const deleteResult = await deleteMessage(token, msg.telegramId, msg.messageId);

        if (deleteResult.success) {
            if (deleteResult.alreadyDeleted) result.alreadyDeleted++;
            else result.deleted++;
        } else {
            if (deleteResult.blocked) result.blocked++;
            result.failed++;
        }
    });

    result.success = result.failed === 0;
    return result;
}

// ═══════════════════════════════════════════════════════════
// DARS BOSHLANISH XABARLARI
// ═══════════════════════════════════════════════════════════
async function sendLessonStartMessages({ group, lesson, students, teacher, studentTelegramUsers, teacherTelegramUser, admin, date }) {
    students = (students || []).map(normPerson); teacher = normPerson(teacher); studentTelegramUsers = (studentTelegramUsers || []).map(normTgUser); teacherTelegramUser = normTgUser(teacherTelegramUser); if (admin && !admin.schoolName) admin = { ...admin, schoolName: admin.schoolname || '' };
    const result = {
        success: false,
        channel: { sent: false, messageId: null, chatId: null, error: null },
        students: { sent: 0, failed: 0, skipped: 0, messages: [], details: [] },
        teacher: { sent: false, messageId: null, chatId: null, error: null },
        error: null
    };

    const groupBotToken = group?.telegram?.botToken;
    const groupChannelId = group?.telegram?.channelId;
    const isGroupVerified = group?.telegram?.verified === true;

    if (!groupBotToken || !isGroupVerified) {
        result.error = 'Guruh uchun bot sozlanmagan yoki tasdiqlanmagan';
        return result;
    }

    const b = getBot(groupBotToken);
    if (!b) {
        result.error = 'Bot yaratilmadi';
        return result;
    }

    const schoolName = admin?.schoolName || group?.name || 'O\'quv markazi';

    // 1. KANALGA
    if (groupChannelId) {
        try {
            const channelMsg = buildLessonStartChannelMessage({
                groupName: group.name, lesson, teacher, schoolName, date
            });
            const sent = await safeSend(b, groupChannelId, channelMsg);
            result.channel.sent = true;
            result.channel.messageId = sent.message_id;
            result.channel.chatId = sent.chat.id;
        } catch (error) {
            result.channel.error = error.message;
        }
    }

    // 2. O'QUVCHILARGA (BATCH)
    await processBatched(students, 10, 400, async (student) => {
        const telegramUser = studentTelegramUsers.find(tu => String(tu.linkedEntityId) === String(student._id));

        if (!telegramUser) {
            result.students.skipped++;
            result.students.details.push({ studentName: student.fullName, status: 'skipped', reason: 'Telegram bog\'lanmagan' });
            return;
        }

        try {
            const studentMsg = buildLessonStartStudentMessage({
                fullName: student.fullName, groupName: group.name, lesson, teacherName: teacher?.fullName || null, schoolName
            });
            const sent = await safeSend(b, telegramUser.telegramId, studentMsg);
            result.students.sent++;
            result.students.messages.push({ telegramId: telegramUser.telegramId, messageId: sent.message_id, studentName: student.fullName });
        } catch (error) {
            result.students.failed++;
            result.students.details.push({ studentName: student.fullName, status: 'failed', error: error.message });
        }
    });

    // 3. O'QITUVCHIGA
    if (teacher && teacherTelegramUser) {
        try {
            const teacherMsg = buildLessonStartTeacherMessage({
                teacherName: teacher.fullName, groupName: group.name, lesson, studentCount: students.length, schoolName
            });
            const sent = await safeSend(b, teacherTelegramUser.telegramId, teacherMsg);
            result.teacher.sent = true;
            result.teacher.messageId = sent.message_id;
            result.teacher.chatId = teacherTelegramUser.telegramId;
        } catch (error) {
            result.teacher.error = error.message;
        }
    } else {
        result.teacher.error = 'O\'qituvchi botga ulanmagan';
    }

    result.success = result.channel.sent || result.students.sent > 0 || result.teacher.sent;
    return result;
}

async function sendLessonEndMessages({ group, lesson, students, teacher, studentTelegramUsers, teacherTelegramUser, admin, date }) {
    students = (students || []).map(normPerson); teacher = normPerson(teacher); studentTelegramUsers = (studentTelegramUsers || []).map(normTgUser); teacherTelegramUser = normTgUser(teacherTelegramUser); if (admin && !admin.schoolName) admin = { ...admin, schoolName: admin.schoolname || '' };
    const result = {
        success: false,
        channel: { sent: false, messageId: null, chatId: null, error: null },
        students: { sent: 0, failed: 0, skipped: 0, messages: [], details: [] },
        teacher: { sent: false, messageId: null, chatId: null, error: null },
        error: null
    };

    const groupBotToken = group?.telegram?.botToken;
    const groupChannelId = group?.telegram?.channelId;
    const isGroupVerified = group?.telegram?.verified === true;

    if (!groupBotToken || !isGroupVerified) {
        result.error = 'Guruh uchun bot sozlanmagan yoki tasdiqlanmagan';
        return result;
    }

    const b = getBot(groupBotToken);
    if (!b) {
        result.error = 'Bot yaratilmadi';
        return result;
    }

    const schoolName = admin?.schoolName || group?.name || 'O\'quv markazi';

    // 1. KANALGA
    if (groupChannelId) {
        try {
            const channelMsg = buildLessonEndChannelMessage({
                groupName: group.name, lesson, teacher, schoolName, date
            });
            const sent = await safeSend(b, groupChannelId, channelMsg);
            result.channel.sent = true;
            result.channel.messageId = sent.message_id;
            result.channel.chatId = sent.chat.id;
        } catch (error) {
            result.channel.error = error.message;
        }
    }

    // 2. O'QUVCHILARGA (BATCH)
    await processBatched(students, 10, 400, async (student) => {
        const telegramUser = studentTelegramUsers.find(tu => String(tu.linkedEntityId) === String(student._id));

        if (!telegramUser) {
            result.students.skipped++;
            return;
        }

        try {
            const studentMsg = buildLessonEndStudentMessage({
                fullName: student.fullName, groupName: group.name, lesson, teacherName: teacher?.fullName || null
            });
            const sent = await safeSend(b, telegramUser.telegramId, studentMsg);
            result.students.sent++;
            result.students.messages.push({ telegramId: telegramUser.telegramId, messageId: sent.message_id, studentName: student.fullName });
        } catch (error) {
            result.students.failed++;
        }
    });

    // 3. O'QITUVCHIGA
    if (teacher && teacherTelegramUser) {
        try {
            const teacherMsg = buildLessonEndTeacherMessage({
                teacherName: teacher.fullName, groupName: group.name, lesson, studentCount: students.length
            });
            const sent = await safeSend(b, teacherTelegramUser.telegramId, teacherMsg);
            result.teacher.sent = true;
            result.teacher.messageId = sent.message_id;
            result.teacher.chatId = teacherTelegramUser.telegramId;
        } catch (error) {
            result.teacher.error = error.message;
        }
    }

    result.success = result.channel.sent || result.students.sent > 0 || result.teacher.sent;
    return result;
}

// ============================================================
// DARS XABARLARI FORMATLARI
// ============================================================
function buildLessonStartChannelMessage({ groupName, lesson, teacher, schoolName, date }) {
    let msg = `🔔 *DARS BOSHLANDI\\!*\n\n`;
    msg += `🏫 *Markaz:* ${esc(schoolName)}\n`;
    msg += `📚 *Guruh:* ${esc(groupName)}\n`;
    if (lesson.subject) msg += `📖 *Fan:* ${esc(lesson.subject)}\n`;
    msg += `⏰ *Vaqt:* ${esc(lesson.startTime)} — ${esc(lesson.endTime)}\n`;
    if (lesson.room) msg += `🚪 *Xona:* ${esc(lesson.room)}\n`;
    if (teacher?.fullName) msg += `👨🏫 *O'qituvchi:* ${esc(teacher.fullName)}\n`;
    msg += `📅 *Sana:* ${esc(formatDateUz(date))}\n`;
    msg += `\n_Dars tugaganda yana xabar beriladi\\._`;
    return msg;
}

function buildLessonEndChannelMessage({ groupName, lesson, teacher, schoolName, date }) {
    let msg = `✅ *DARS TUGADI\\!*\n\n`;
    msg += `🏫 *Markaz:* ${esc(schoolName)}\n`;
    msg += `📚 *Guruh:* ${esc(groupName)}\n`;
    if (lesson.subject) msg += `📖 *Fan:* ${esc(lesson.subject)}\n`;
    msg += `⏰ *Vaqt:* ${esc(lesson.startTime)} — ${esc(lesson.endTime)}\n`;
    if (teacher?.fullName) msg += `👨🏫 *O'qituvchi:* ${esc(teacher.fullName)}\n`;
    msg += `📅 *Sana:* ${esc(formatDateUz(date))}\n`;
    msg += `\n_Yaxshi dam oling\\!_ 🌟`;
    return msg;
}

function buildLessonStartStudentMessage({ fullName, groupName, lesson, teacherName, schoolName }) {
    let msg = `🔔 *Hurmatli ${esc(fullName)}\\!*\n\n`;
    msg += `📚 *Guruh:* ${esc(groupName)}\n`;
    if (lesson.subject) msg += `📖 *Fan:* ${esc(lesson.subject)}\n`;
    msg += `⏰ *Vaqt:* ${esc(lesson.startTime)} — ${esc(lesson.endTime)}\n`;
    if (lesson.room) msg += `🚪 *Xona:* ${esc(lesson.room)}\n`;
    if (teacherName) msg += `👨🏫 *O'qituvchi:* ${esc(teacherName)}\n`;
    msg += `\n_Darsga tayyorlaning\\!_ 📚`;
    return msg;
}

function buildLessonEndStudentMessage({ fullName, groupName, lesson, teacherName }) {
    let msg = `✅ *Hurmatli ${esc(fullName)}\\!*\n\n`;
    msg += `📚 *Guruh:* ${esc(groupName)}\n`;
    if (lesson.subject) msg += `📖 *Fan:* ${esc(lesson.subject)}\n`;
    msg += `⏰ *Vaqt:* ${esc(lesson.startTime)} — ${esc(lesson.endTime)}\n`;
    msg += `\n_Dars tugadi\\. Uyga vazifani bajarishni unutmang\\!_ 📝`;
    return msg;
}

function buildLessonStartTeacherMessage({ teacherName, groupName, lesson, studentCount, schoolName }) {
    let msg = `🔔 *Hurmatli ${esc(teacherName)}\\!*\n\n`;
    msg += `📚 *Guruh:* ${esc(groupName)}\n`;
    if (lesson.subject) msg += `📖 *Fan:* ${esc(lesson.subject)}\n`;
    msg += `⏰ *Vaqt:* ${esc(lesson.startTime)} — ${esc(lesson.endTime)}\n`;
    if (lesson.room) msg += `🚪 *Xona:* ${esc(lesson.room)}\n`;
    msg += `👥 *O'quvchilar:* ${studentCount} ta\n`;
    msg += `\n_Darsni boshlashingiz mumkin\\._ 🎓`;
    return msg;
}

function buildLessonEndTeacherMessage({ teacherName, groupName, lesson, studentCount }) {
    let msg = `✅ *Hurmatli ${esc(teacherName)}\\!*\n\n`;
    msg += `📚 *Guruh:* ${esc(groupName)}\n`;
    if (lesson.subject) msg += `📖 *Fan:* ${esc(lesson.subject)}\n`;
    msg += `⏰ *Vaqt:* ${esc(lesson.startTime)} — ${esc(lesson.endTime)}\n`;
    msg += `👥 *O'quvchilar:* ${studentCount} ta\n`;
    msg += `\n_Dars muvaffaqiyatli o'tdi\\._ 🌟`;
    return msg;
}

// ═══════════════════════════════════════════════════════════
// O'QITUVCHI VA XODIMLAR DAVOMATI
// ═══════════════════════════════════════════════════════════
async function sendTeacherStaffAttendanceToChannel({ token, channelId, date, type, people, stats, schoolName }) {
    const b = getBot(token);
    if (!b) return { success: false, error: 'Bot yaratilmadi' };

    const adminCheck = await checkBotIsAdmin(token, channelId);
    if (!adminCheck.success) {
        return { success: false, error: adminCheck.error, action: adminCheck.action };
    }

    try {
        const typeLabel = type === 'teachers' ? 'O\'QITUVCHILAR' : 'XODIMLAR';
        const typeIcon = type === 'teachers' ? '👨🏫' : '👥';

        let msg = `${typeIcon} *${typeLabel} DAVOMATI*\n\n`;
        msg += `🏫 *Markaz:* ${esc(schoolName || 'Noma\'lum')}\n`;
        msg += `📅 *Sana:* ${esc(formatDateUz(date))} _\\(${esc(getDayNameUz(date))}\\)_\n`;
        msg += `━━━━━━━━━━━━━━━━━━\n\n`;

        if (people.length === 0) {
            msg += `_Ma'lumot yo'q_\n`;
        } else {
            people.forEach((p, idx) => {
                const emoji = getStatusEmoji(p.attendance);
                const reasonText = p.reason ? ` _\\(${esc(p.reason)}\\)_\n` : '\n';
                msg += `${idx + 1}\\. ${emoji} ${esc(p.fullName)}${reasonText}`;
            });
        }

        msg += `\n━━━━━━━━━━━━━━━━━━\n`;
        msg += `📊 *JAMI:* ${stats.total} ta\n`;
        msg += `✅ Keldi: ${stats.present}\n`;
        msg += `⚠ Sababli: ${stats.reason}\n`;
        msg += `❌ Kelmadi: ${stats.absent}\n`;

        const result = await safeSend(b, channelId, msg);
        return { success: true, messageId: result.message_id, chatId: result.chat.id };
    } catch (error) {
        console.error('❌ Teacher/Staff kanalga yuborish xatosi:', error.message);
        return { success: false, error: error.message };
    }
}

async function sendTeacherStaffPersonalMessages({ token, date, type, people, schoolName, telegramUsers }) {
    telegramUsers = (telegramUsers || []).map(normTgUser);
    const b = getBot(token);
    if (!b) {
        return { success: false, error: 'Bot yaratilmadi', sent: 0, failed: 0, skipped: 0, messages: [] };
    }

    const result = { success: true, sent: 0, failed: 0, skipped: 0, messages: [] };

    const toDigits = (phone) => {
        if (!phone) return '';
        const digits = String(phone).replace(/\D/g, '');
        if (digits.length === 12 && digits.startsWith('998')) return digits;
        if (digits.length === 9) return '998' + digits;
        if (digits.length === 10 && digits.startsWith('8')) return '998' + digits.slice(1);
        return digits;
    };

    const phoneMap = new Map();
    if (Array.isArray(telegramUsers)) {
        telegramUsers.forEach(u => {
            const digits = toDigits(u.phone);
            if (digits) phoneMap.set(digits, u);
        });
    }

    const roleLabel = type === 'teachers' ? 'O\'qituvchi' : 'Xodim';

    await processBatched(people, 10, 400, async (person) => {
        const digits = toDigits(person.phone);
        if (!digits) { result.skipped++; return; }

        const telegramUser = phoneMap.get(digits);
        if (!telegramUser) { result.skipped++; return; }

        try {
            const message = formatPersonalMessage({
                date, fullName: person.fullName, attendance: person.attendance, reason: person.reason, roleLabel
            });
            const sentMessage = await safeSend(b, telegramUser.telegramId, message);
            
            result.sent++;
            result.messages.push({
                telegramId: telegramUser.telegramId,
                messageId: sentMessage.message_id,
                fullName: person.fullName,
                role: roleLabel,
                type: type === 'teachers' ? 'teacher' : 'staff'
            });
        } catch (error) {
            result.failed++;
            console.error(`   ❌ ${person.fullName}: ${error.message}`);
        }
    });

    result.success = result.failed === 0;
    return result;
}

// ═══════════════════════════════════════════════════════════
// TEST XABAR
// ═══════════════════════════════════════════════════════════
async function sendTestMessage(token, channelId, schoolName) {
    const b = getBot(token);
    if (!b) return { success: false, error: 'Bot yaratilmadi' };

    try {
        const testMessage =
            `🧪 *TEST XABAR*\n\n` +
            `🏫 ${esc(schoolName || 'CludeCRM')}\n` +
            `✅ Bot kanalda admin\n` +
            `📅 ${esc(new Date().toLocaleString('uz-UZ', { timeZone: 'Asia/Tashkent' }))}`;

        const result = await safeSend(b, channelId, testMessage);
        return { success: true, messageId: result.message_id };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

// ═══════════════════════════════════════════════════════════
// GURUH UCHUN ALOHIDA BOT (DESHIFRLASH BILAN)
// ═══════════════════════════════════════════════════════════
async function getGroupBot(group) {
    if (!group?.telegram?.botToken) {
        throw new Error('Guruh uchun bot token sozlanmagan');
    }

    let token = group.telegram.botToken;
    
    if (isEncrypted(token)) {
        const decrypted = decrypt(token);
        if (decrypted) token = decrypted;
        else throw new Error('Bot tokenini deshifrlab bo\'lmadi');
    }

    if (botCache.has(token)) return botCache.get(token);

    try {
        const b = new TelegramBot(token, { polling: false, request: { timeout: 15000 } });
        botCache.set(token, b);
        console.log(`🤖 Guruh bot yaratildi: @${group.telegram.botUsername || 'unknown'}`);
        return b;
    } catch (error) {
        console.error('❌ Guruh bot yaratish xatosi:', error.message);
        throw error;
    }
}

// ═══════════════════════════════════════════════════════════
// GURUH DAVOMATINI YUBORISH (BATCH PARALLEL)
// ═══════════════════════════════════════════════════════════
async function sendGroupAttendance({ group, date, attendance, students, teacher, admin, telegramUsers, teacherTelegramUser }) {
    students = (students || []).map(normPerson); teacher = normPerson(teacher);
    telegramUsers = (telegramUsers || []).map(normTgUser); teacherTelegramUser = normTgUser(teacherTelegramUser);
    if (admin && !admin.schoolName) admin = { ...admin, schoolName: admin.schoolname || '' };
    const result = {
        success: false,
        channel: { sent: false, messageId: null, chatId: null, error: null },
        students: { sent: 0, failed: 0, skipped: 0, messages: [], details: [] },
        teacher: { sent: false, messageId: null, chatId: null, error: null },
        error: null
    };

    try {
        let gBot;
        try {
            gBot = await getGroupBot(group);
        } catch (error) {
            result.error = 'Bot yaratilmadi: ' + error.message;
            return result;
        }

        if (!gBot) {
            result.error = 'Bot yaratilmadi';
            return result;
        }

        const channelId = group.telegram.channelId || group.telegram.groupId || null;
        const schoolName = admin?.schoolName || group.name;

        // 1⃣ KANALGA UMUMIY HISOBOT (kanal bo'lmasa shaxsiy xabarlar yetarli)
        if (!channelId) {
            result.channel.error = 'Kanal ID sozlanmagan (ixtiyoriy) — faqat shaxsiy xabarlar yuborildi';
        } else try {
            const channelMessage = buildGroupChannelReport({
                groupName: group.name, date, attendance, students, teacher, schoolName
            });
            const channelSent = await safeSend(gBot, channelId, channelMessage);

            result.channel.sent = true;
            result.channel.messageId = channelSent.message_id;
            result.channel.chatId = channelSent.chat.id;
        } catch (error) {
            console.error('❌ Kanalga yuborish xatosi:', error.message);
            result.channel.error = error.message;
        }

        // 2⃣ HAR BIR O'QUVCHIGA SHAXSIY XABAR (BATCH)
        await processBatched(attendance, 10, 400, async (att) => {
            const studentId = att.studentId;
            const student = students.find(s => String(s._id) === String(studentId));

            if (!student) {
                result.students.skipped++;
                return;
            }

            const telegramUser = telegramUsers.find(tu => String(tu.linkedEntityId) === String(studentId));

            if (!telegramUser) {
                result.students.skipped++;
                result.students.details.push({ studentName: student.fullName, status: 'skipped', reason: 'Botga ulanmagan' });
                return;
            }

            try {
                const personalMessage = buildStudentPersonalMessage({
                    student, groupName: group.name, date, attendance: att, teacherName: teacher?.fullName || null
                });
                const sent = await safeSend(gBot, telegramUser.telegramId, personalMessage);
                
                result.students.sent++;
                result.students.messages.push({
                    telegramId: telegramUser.telegramId,
                    messageId: sent.message_id,
                    studentName: student.fullName
                });
            } catch (error) {
                result.students.failed++;
                result.students.details.push({ studentName: student.fullName, status: 'failed', error: error.message });
            }
        });

        // 3⃣ O'QITUVCHIGA SHAXSIY XABAR
        if (teacher && teacherTelegramUser) {
            try {
                const statuses = attendance.map(getAttStatus);
                const teacherMessage = buildTeacherPersonalMessage({
                    groupName: group.name, date,
                    stats: {
                        total: attendance.length,
                        present: statuses.filter(s => s === 'present').length,
                        absent: statuses.filter(s => s === 'absent').length,
                        reason: statuses.filter(s => s === 'absent_reason').length
                    },
                    schoolName
                });

                const sent = await safeSend(gBot, teacherTelegramUser.telegramId, teacherMessage);
                result.teacher.sent = true;
                result.teacher.messageId = sent.message_id;
                result.teacher.chatId = teacherTelegramUser.telegramId;
            } catch (error) {
                result.teacher.error = error.message;
            }
        } else {
            result.teacher.error = 'O\'qituvchi botga ulanmagan';
        }

        result.success = result.channel.sent || result.students.sent > 0 || result.teacher.sent;
        return result;
    } catch (error) {
        console.error('❌ sendGroupAttendance xatosi:', error);
        result.error = error.message;
        return result;
    }
}

// ═══════════════════════════════════════════════════════════
// KANALGA UMUMIY HISOBOT FORMATI
// ═══════════════════════════════════════════════════════════
function buildGroupChannelReport({ groupName, date, attendance, students, teacher, schoolName }) {
    const statusEmojis = { present: '✅', absent: '❌', absent_reason: '⚠' };
    const statusLabels = { present: 'Keldi', absent: 'Kelmadi', absent_reason: 'Sababli' };

    let msg = `📊 *DAVOMAT HISOBOTI*\n\n`;
    msg += `🏫 *Markaz:* ${esc(schoolName || 'Noma\'lum')}\n`;
    msg += `📚 *Guruh:* ${esc(groupName)}\n`;
    msg += `📅 *Sana:* ${esc(formatDateUz(date))}\n`;

    if (teacher) {
        msg += `👨🏫 *O'qituvchi:* ${esc(teacher.fullName)}\n`;
    }

    msg += `\n━━━━━━━━━━━━━━━━━━\n\n`;
    msg += `👥 *O'quvchilar \\(${attendance.length}\\)*\n\n`;

    attendance.forEach((att, idx) => {
        const student = students.find(s => String(s._id) === String(att.studentId));
        if (!student) return;

        const st = getAttStatus(att);
        const emoji = statusEmojis[st] || '⏳';
        const label = statusLabels[st] || 'Belgilanmagan';

        msg += `${idx + 1}\\. ${emoji} ${esc(student.fullName)} — ${esc(label)}`;

        if (st === 'absent_reason' && att.reason) {
            msg += `\n   📝 _${esc(att.reason)}_`;
        }
        msg += `\n`;
    });

    const statuses = attendance.map(getAttStatus);
    const present = statuses.filter(s => s === 'present').length;
    const absent = statuses.filter(s => s === 'absent').length;
    const reason = statuses.filter(s => s === 'absent_reason').length;
    const total = attendance.length;
    const percent = total > 0 ? Math.round((present / total) * 100) : 0;

    msg += `\n━━━━━━━━━━━━━━━━━━\n`;
    msg += `📊 *JAMI:* ${total} ta\n`;
    msg += `✅ Keldi: ${present} \\(${percent}%\\)\n`;
    msg += `⚠ Sababli: ${reason}\n`;
    msg += `❌ Kelmadi: ${absent}\n`;
    msg += `━━━━━━━━━━━━━━━━━━\n`;

    return msg;
}

function buildStudentPersonalMessage({ student, groupName, date, attendance, teacherName }) {
    const statusEmojis = { present: '✅', absent: '❌', absent_reason: '⚠' };
    const statusLabels = { present: 'Keldi', absent: 'Kelmadi', absent_reason: 'Sababli' };

    const st = getAttStatus(attendance);
    const emoji = statusEmojis[st] || '⏳';
    const label = statusLabels[st] || 'Belgilanmagan';

    let msg = `${emoji} *Hurmatli ${esc(student.fullName)}\\!*\n\n`;
    msg += `📚 *Guruh:* ${esc(groupName)}\n`;
    msg += `📅 *Sana:* ${esc(formatDateUz(date))}\n`;
    msg += `🎯 *Holat:* ${esc(label)}\n`;

    if (teacherName) {
        msg += `👨🏫 *O\'qituvchi:* ${esc(teacherName)}\n`;
    }

    if (st === 'absent_reason' && attendance.reason) {
        msg += `📝 *Sabab:* _${esc(attendance.reason)}_\n`;
    }

    msg += `\n`;

    if (st === 'present') {
        msg += `_Bugun darsga keldingiz\\. Yaxshi o'qishda davom eting\\!_ 🌟`;
    } else if (st === 'absent') {
        msg += `_Bugun darsga kelmadingiz\\. Iltimos, sababini o'qituvchingizga xabar qiling\\._`;
    } else if (st === 'absent_reason') {
        msg += `_Sababingiz qabul qilindi\\. Ertaga kutamiz\\!_ 🤝`;
    }

    return msg;
}

function buildTeacherPersonalMessage({ groupName, date, stats, schoolName }) {
    const percent = stats.total > 0 ? Math.round((stats.present / stats.total) * 100) : 0;

    let msg = `📊 *Guruh davomati yuborildi*\n\n`;
    msg += `🏫 *Markaz:* ${esc(schoolName || 'Noma\'lum')}\n`;
    msg += `📚 *Guruh:* ${esc(groupName)}\n`;
    msg += `📅 *Sana:* ${esc(formatDateUz(date))}\n\n`;
    msg += `━━━━━━━━━━━━━━━━━━\n\n`;
    msg += `👥 *Jami:* ${stats.total} o'quvchi\n`;
    msg += `✅ *Keldi:* ${stats.present} \\(${percent}%\\)\n`;
    msg += `⚠ *Sababli:* ${stats.reason}\n`;
    msg += `❌ *Kelmadi:* ${stats.absent}\n`;

    return msg;
}

// ═══════════════════════════════════════════════════════════
// WEBHOOK BOSHQARUVI
// ═══════════════════════════════════════════════════════════
async function setupWebhookForBot(botToken, webhookBaseUrl) {
    if (!botToken) return { success: false, error: 'Bot token yo\'q' };

    const b = getBot(botToken);
    if (!b) return { success: false, error: 'Bot yaratilmadi' };

    try {
        const webhookUrl = `${webhookBaseUrl}/api/telegram/webhook/${botToken}`;
        console.log(`🔗 Webhook o'rnatilmoqda: ${webhookBaseUrl}/api/telegram/webhook/***`);

        await b.setWebHook(webhookUrl, {
            drop_pending_updates: true,
            allowed_updates: ['message', 'callback_query']
        });

        let info = null;
        try {
            info = await b.getWebHookInfo();
        } catch (e) {
            console.warn('⚠ Webhook info olish xatosi:', e.message);
        }

        console.log('✅ Webhook o\'rnatildi:', {
            pending: info?.pending_update_count || 0,
            lastError: info?.last_error_message || null
        });

        return { success: true, webhookUrl, info };
    } catch (error) {
        console.error('❌ Webhook o\'rnatish xatosi:', error.message);
        return { success: false, error: error.message };
    }
}

async function getWebhookInfo(botToken) {
    if (!botToken) return { success: false, error: 'Token yo\'q' };

    const b = getBot(botToken);
    if (!b) return { success: false, error: 'Bot yaratilmadi' };

    try {
        const info = await b.getWebHookInfo();
        return {
            success: true,
            info: {
                url: info.url || '',
                hasCustomCertificate: info.has_custom_certificate || false,
                pendingUpdateCount: info.pending_update_count || 0,
                lastErrorDate: info.last_error_date || null,
                lastErrorMessage: info.last_error_message || null,
                maxConnections: info.max_connections || 40,
                ipAddress: info.ip_address || null
            }
        };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

async function deleteWebhook(botToken) {
    if (!botToken) return { success: false, error: 'Token yo\'q' };

    const b = getBot(botToken);
    if (!b) return { success: false, error: 'Bot yaratilmadi' };

    try {
        await b.deleteWebHook({ drop_pending_updates: true });
        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

// ═══════════════════════════════════════════════════════════
// ESKI FUNKSIYALAR (SAQLANADI)
// ═══════════════════════════════════════════════════════════
async function sendLessonStartMessage({ token, chatId, groupName, lessonStart, lessonEnd, room, teacherName }) {
    const b = getBot(token);
    if (!b) return { success: false, error: 'Bot yaratilmadi' };

    try {
        let msg = `🔔 *Dars boshlandi\\!*\n\n`;
        msg += `📚 *Fan:* ${esc(groupName)}\n`;
        msg += `⏰ *Vaqt:* ${esc(lessonStart)} — ${esc(lessonEnd)}\n`;
        if (room) msg += `🏫 *Xona:* ${esc(room)}\n`;
        if (teacherName) msg += `👨🏫 *O'qituvchi:* ${esc(teacherName)}\n`;
        msg += `\n_Dars tugaganda yana xabar olasiz\\._`;

        const result = await safeSend(b, chatId, msg);
        return { success: true, messageId: result.message_id };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

async function sendLessonEndMessage({ token, chatId, groupName, lessonStart, lessonEnd, teacherName }) {
    const b = getBot(token);
    if (!b) return { success: false, error: 'Bot yaratilmadi' };

    try {
        let msg = `✅ *Dars tugadi\\!*\n\n`;
        msg += `📚 *Fan:* ${esc(groupName)}\n`;
        msg += `⏰ *Vaqt:* ${esc(lessonStart)} — ${esc(lessonEnd)}\n`;
        if (teacherName) msg += `👨🏫 *O'qituvchi:* ${esc(teacherName)}\n`;
        msg += `\n_Yaxshi dam oling\\._`;

        const result = await safeSend(b, chatId, msg);
        return { success: true, messageId: result.message_id };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

async function sendTeacherGroupStats({ token, chatId, teacherName, groupName, date, stats }) {
    const b = getBot(token);
    if (!b) return { success: false, error: 'Bot yaratilmadi' };

    try {
        let msg = `📊 *Guruh statistikasi*\n\n`;
        msg += `👨🏫 *O'qituvchi:* ${esc(teacherName)}\n`;
        msg += `📚 *Guruh:* ${esc(groupName)}\n`;
        msg += `📅 *Sana:* ${esc(formatDateUz(date))}\n\n`;
        msg += `━━━━━━━━━━━━━━━━━━\n\n`;
        msg += `👥 *Jami:* ${stats.total} o'quvchi\n`;
        msg += `✅ *Keldi:* ${stats.present}\n`;
        msg += `⚠ *Sababli:* ${stats.absent_reason}\n`;
        msg += `❌ *Kelmadi:* ${stats.absent}\n`;
        if (stats.notMarked > 0) {
            msg += `⏳ *Belgilanmagan:* ${stats.notMarked}\n`;
        }

        const percentage = stats.total > 0 ? Math.round((stats.present / stats.total) * 100) : 0;
        msg += `\n📊 *Davomat:* ${percentage}%`;

        const result = await safeSend(b, chatId, msg);
        return { success: true, messageId: result.message_id };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

async function sendStudentAttendanceMessage({ token, chatId, studentName, groupName, date, attendance, reason, teacherName }) {
    const b = getBot(token);
    if (!b) return { success: false, error: 'Bot yaratilmadi' };

    try {
        const statusEmojis = { present: '✅', absent: '❌', absent_reason: '⚠' };
        const statusLabels = { present: 'Keldi', absent: 'Kelmadi', absent_reason: 'Sababli' };

        let msg = `${statusEmojis[attendance] || '⏳'} *Davomat xabari*\n\n`;
        msg += `👤 *O'quvchi:* ${esc(studentName)}\n`;
        msg += `📚 *Guruh:* ${esc(groupName)}\n`;
        msg += `📅 *Sana:* ${esc(formatDateUz(date))}\n`;
        msg += `🎯 *Holat:* ${esc(statusLabels[attendance] || attendance)}\n`;
        if (teacherName) msg += `👨🏫 *O'qituvchi:* ${esc(teacherName)}\n`;
        if (reason) msg += `📝 *Sabab:* _${esc(reason)}_\n`;

        const result = await safeSend(b, chatId, msg);
        return { success: true, messageId: result.message_id };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

async function sendTeacherSelfAttendanceMessage({ token, chatId, teacherName, date, attendance, reason }) {
    const b = getBot(token);
    if (!b) return { success: false, error: 'Bot yaratilmadi' };

    try {
        const statusEmojis = { present: '✅', absent: '❌', absent_reason: '⚠' };
        const statusLabels = { present: 'Keldim', absent: 'Kelmadim', absent_reason: 'Sababli' };

        let msg = `${statusEmojis[attendance] || '⏳'} *Sizning davomatingiz*\n\n`;
        msg += `👤 *O'qituvchi:* ${esc(teacherName)}\n`;
        msg += `📅 *Sana:* ${esc(formatDateUz(date))}\n`;
        msg += `🎯 *Holat:* ${esc(statusLabels[attendance] || attendance)}\n`;
        if (reason) msg += `📝 *Sabab:* _${esc(reason)}_\n`;

        const result = await safeSend(b, chatId, msg);
        return { success: true, messageId: result.message_id };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

// ═══════════════════════════════════════════════════════════
// MODULE EXPORTS
// ═══════════════════════════════════════════════════════════
module.exports = {
    // ASOSIY
    initBot,
    getBot,
    getMainBot,
    getBotStatus,
    clearBotCache,
    checkBotIsAdmin,
    verifyBotToken,
    sendTestMessage,
    normalizePhone,

    // DAVOMAT (ADMIN DARAJASIDA)
    sendAttendanceToChannel,
    sendPersonalAttendances,
    deleteMessage,
    deleteMultipleMessages,

    // DARS XABARLARI
    sendLessonStartMessages,
    sendLessonEndMessages,
    buildLessonStartChannelMessage,
    buildLessonEndChannelMessage,
    buildLessonStartStudentMessage,
    buildLessonEndStudentMessage,
    buildLessonStartTeacherMessage,
    buildLessonEndTeacherMessage,

    // ESKI DARS XABARLARI
    sendLessonStartMessage,
    sendLessonEndMessage,
    sendTeacherGroupStats,
    sendStudentAttendanceMessage,
    sendTeacherSelfAttendanceMessage,

    // O'QITUVCHI VA XODIMLAR
    sendTeacherStaffAttendanceToChannel,
    sendTeacherStaffPersonalMessages,

    // FORMAT
    formatGroupReport,
    formatPersonalMessage,
    formatDateUz,
    getDayNameUz,
    getStatusEmoji,

    // GURUH UCHUN
    getGroupBot,
    sendGroupAttendance,
    buildGroupChannelReport,
    buildStudentPersonalMessage,
    buildTeacherPersonalMessage,

    // WEBHOOK
    setupWebhookForBot,
    getWebhookInfo,
    deleteWebhook,

    // HELPER
    escapeMarkdown,
    safeSend,
    stripMarkdownV2,
    getAttStatus,

    // CACHE
    botCache
};

console.log('✅ telegram-bot.js yuklandi (v6.1 — Optimallashtirilgan Batch va Deshifrlash)');
console.log(`   📦 Eksport: ${Object.keys(module.exports).length} ta funksiya`);
