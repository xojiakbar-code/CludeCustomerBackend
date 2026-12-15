// Xodimlar davomat boti — FAQAT xodimlar uchun.
// O'qituvchi/o'quvchi davomatida bu bot HECH QACHON ishlatilmaydi,
// xodimlar davomatida esa guruh/o'qituvchi botiga fallback YO'Q.
const { decryptToken } = require('./tokenHelpers');

const STAFF_BOT_ERROR = 'Xodimlar davomat boti ulanmagan! Davomat sahifasida "Xodimlar davomat boti" kartasida bot token va kanal/guruh ID ni ulang.';

function pick(obj, ...names) {
    if (!obj) return undefined;
    for (const n of names) if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    return undefined;
}

function resolveStaffBot(admin) {
    let s = admin ? (pick(admin, 'telegramsettings', 'telegramSettings') || {}) : {};
    if (typeof s === 'string') { try { s = JSON.parse(s) || {}; } catch (e) { s = {}; } }
    const enc = pick(s, 'staffBotToken', 'staffbottoken');
    if (!enc) return null;
    let token = null;
    try { token = decryptToken(enc); } catch (e) { token = null; }
    if (!token) return null;
    return { token, channelId: pick(s, 'staffChannelId', 'staffchannelid') || '' };
}

module.exports = { resolveStaffBot, STAFF_BOT_ERROR };
