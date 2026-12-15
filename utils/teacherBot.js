// O'qituvchilar davomat boti — FAQAT o'qituvchilar uchun.
// Xodim/o'quvchi davomatida bu bot HECH QACHON ishlatilmaydi,
// o'qituvchilar davomatida esa guruh/xodimlar botiga fallback YO'Q.
const { decryptToken } = require('./tokenHelpers');

const TEACHER_BOT_ERROR = 'O\'qituvchilar davomat boti ulanmagan! Davomat sahifasida "O\'qituvchilar davomat boti" kartasida (yoki o\'qituvchi qo\'shish formasida) bot token va kanal/guruh ID ni ulang.';

function pick(obj, ...names) {
    if (!obj) return undefined;
    for (const n of names) if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    return undefined;
}

function resolveTeacherBot(admin) {
    let s = admin ? (pick(admin, 'telegramsettings', 'telegramSettings') || {}) : {};
    if (typeof s === 'string') { try { s = JSON.parse(s) || {}; } catch (e) { s = {}; } }
    const enc = pick(s, 'teacherBotToken', 'teacherbottoken');
    if (!enc) return null;
    let token = null;
    try { token = decryptToken(enc); } catch (e) { token = null; }
    if (!token) return null;
    return { token, channelId: pick(s, 'teacherChannelId', 'teacherchannelid') || '' };
}

module.exports = { resolveTeacherBot, TEACHER_BOT_ERROR };
