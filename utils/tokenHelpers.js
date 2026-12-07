// ============================================================
// TOKEN HELPERS (bot token shifrlash, telefon, bot egasi) - SUPABASE VERSIYA
// ============================================================

const nodeCrypto = require('crypto');
const bcrypt = require('bcryptjs');
const { encrypt, decrypt, isEncrypted } = require('../config/crypto');
const { supabase } = require('../config/supabase');

function encryptToken(token) {
    if (!token) return '';
    if (isEncrypted(token)) return token;
    try {
        return encrypt(token);
    } catch (error) {
        console.error('❌ Token shifrlash xatosi:', error.message);
        return token;
    }
}

function decryptToken(token) {
    if (!token) return '';
    if (!isEncrypted(token)) return token;
    try {
        return decrypt(token);
    } catch (error) {
        console.error('❌ Token deshifrlash xatosi:', error.message);
        return null;
    }
}

function hashToken(token) {
    return nodeCrypto.createHash('sha256').update(String(token)).digest('hex');
}

// Telefonni oxirgi 9 raqami bo'yicha solishtiramiz:
// "+998 90 123-45-67" == "998901234567" == "901234567"
function phoneKey(phone) {
    return String(phone || '').replace(/\D/g, '').slice(-9);
}

// Webhook token -> { admin, type: 'teacher' | 'staff' }  (topilmasa null)
async function findBotOwner(_database, token) {
    const h = hashToken(token);

    // 1) Hash bo'yicha qidiramiz
    const { data: admins } = await supabase.from('admincustomers').select('*');
    for (const type of ['teacher', 'staff']) {
        const found = (admins || []).find(a => a.telegramSettings?.[`${type}BotTokenHash`] === h);
        if (found) return { admin: found, type };
    }

    // 2) Eski yozuvlar (hash yo'q): deshifrlab solishtiramiz va hashni yozib qo'yamiz
    for (const a of (admins || [])) {
        for (const type of ['teacher', 'staff']) {
            const enc = a.telegramSettings?.[`${type}BotToken`];
            if (enc && decryptToken(enc) === token) {
                const newSettings = { ...(a.telegramSettings || {}), [`${type}BotTokenHash`]: h };
                await supabase.from('admincustomers').update({ telegramSettings: newSettings }).eq('_id', a._id);
                const { data: fresh } = await supabase.from('admincustomers').select('*').eq('_id', a._id).single();
                return { admin: fresh, type };
            }
        }
    }
    return null;
}

// Parol bcrypt hash bo'lishi ham, oddiy matn bo'lishi ham mumkin
async function verifyAnyPassword(input, stored) {
    const given = String(input || '').trim();
    const saved = String(stored || '');
    if (!saved) return false;
    if (/^\$2[aby]\$/.test(saved)) {
        try { return await bcrypt.compare(given, saved); } catch (e) { return false; }
    }
    return given === saved.trim();
}

module.exports = {
    encryptToken,
    decryptToken,
    hashToken,
    phoneKey,
    findBotOwner,
    verifyAnyPassword
};
