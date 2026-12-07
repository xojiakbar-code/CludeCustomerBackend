// ============================================================
// CRYPTO - BOT TOKEN SHIFRLASH (AES-256-GCM) - SUPABASE VERSIYA
// ⭐ Bot tokenlarni xavfsiz saqlash uchun
// ⭐ AES-256-GCM algoritmi
// ⭐ Format: iv:authTag:encrypted
// ============================================================

const crypto = require('crypto');

// ═══════════════════════════════════════════════════════════
// SOZLAMALAR
// ═══════════════════════════════════════════════════════════
const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 16;       // 16 bayt
const AUTH_TAG_LENGTH = 16; // 16 bayt

// ⭐ ENV dan kalitni olish
function getSecretKey() {
    const key = process.env.TOKEN_ENCRYPTION_KEY;

    if (!key) {
        console.error('═══════════════════════════════════════════════════');
        console.error('❌ TOKEN_ENCRYPTION_KEY env da yo\'q!');
        console.error('═══════════════════════════════════════════════════');
        console.error('📌 .env faylga qo\'shing:');
        console.error('   TOKEN_ENCRYPTION_KEY=your-super-secret-key-here');
        console.error('═══════════════════════════════════════════════════');
        throw new Error('TOKEN_ENCRYPTION_KEY topilmadi!');
    }

    if (key.length < 32) {
        console.warn('⚠ TOKEN_ENCRYPTION_KEY juda qisqa (32+ belgi tavsiya etiladi)');
    }

    return key;
}

// ⭐ 32 baytli kalit yaratish (SHA-256 orqali)
function getKey() {
    const secret = getSecretKey();
    return crypto.createHash('sha256').update(secret).digest();
}

// ═══════════════════════════════════════════════════════════
// SHIFRLASH
// ═══════════════════════════════════════════════════════════
/**
 * Matnni shifrlash
 * @param {string} text - Shifrlanishi kerak bo'lgan matn (masalan, bot token)
 * @returns {string} - "iv:authTag:encrypted" formatida
 */
function encrypt(text) {
    if (!text) return text;
    if (typeof text !== 'string') text = String(text);

    try {
        const iv = crypto.randomBytes(IV_LENGTH);
        const key = getKey();
        const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

        let encrypted = cipher.update(text, 'utf8', 'hex');
        encrypted += cipher.final('hex');

        const authTag = cipher.getAuthTag();

        // ⭐ Format: iv:authTag:encrypted
        return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted}`;
    } catch (error) {
        console.error('❌ Shifrlash xatosi:', error.message);
        throw error;
    }
}

// ═══════════════════════════════════════════════════════════
// DESHIFRLASH
// ═══════════════════════════════════════════════════════════
/**
 * Shifrlangan matnni deshifrlash
 * @param {string} encryptedText - "iv:authTag:encrypted" formatida
 * @returns {string|null} - Asl matn yoki null (xato bo'lsa)
 */
function decrypt(encryptedText) {
    if (!encryptedText) return encryptedText;
    if (typeof encryptedText !== 'string') return encryptedText;

    // ⭐ Agar shifrlanmagan bo'lsa (eski ma'lumotlar), o'zini qaytarish
    if (!encryptedText.includes(':')) {
        console.warn('⚠ Shifrlanmagan ma\'lumot (eski format):', encryptedText.substring(0, 20) + '...');
        return encryptedText;
    }

    try {
        const parts = encryptedText.split(':');

        // ⭐ 3 qism bo'lishi kerak: iv:authTag:encrypted
        if (parts.length !== 3) {
            console.warn('⚠ Noto\'g\'ri format:', encryptedText.substring(0, 20) + '...');
            return encryptedText;
        }

        const iv = Buffer.from(parts[0], 'hex');
        const authTag = Buffer.from(parts[1], 'hex');
        const encrypted = parts[2];

        // ⭐ IV uzunligini tekshirish
        if (iv.length !== IV_LENGTH) {
            console.warn('⚠ IV uzunligi noto\'g\'ri');
            return encryptedText;
        }

        // ⭐ Auth Tag uzunligini tekshirish
        if (authTag.length !== AUTH_TAG_LENGTH) {
            console.warn('⚠ Auth Tag uzunligi noto\'g\'ri');
            return encryptedText;
        }

        const key = getKey();
        const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
        decipher.setAuthTag(authTag);

        let decrypted = decipher.update(encrypted, 'hex', 'utf8');
        decrypted += decipher.final('utf8');

        return decrypted;
    } catch (error) {
        console.error('❌ Deshifrlash xatosi:', error.message);
        console.error('   Shifrlangan matn (birinchi 30 belgi):', encryptedText.substring(0, 30) + '...');
        return null;
    }
}

// ═══════════════════════════════════════════════════════════
// SHIFRLANGANLIGINI TEKSHIRISH
// ═══════════════════════════════════════════════════════════
/**
 * Matn shifrlangan yoki yo'qligini tekshirish
 * @param {string} text
 * @returns {boolean}
 */
function isEncrypted(text) {
    if (!text) return false;
    if (typeof text !== 'string') return false;

    const parts = text.split(':');
    if (parts.length !== 3) return false;

    // ⭐ iv va authTag hex bo'lishi kerak
    const isHex = (str) => /^[0-9a-f]+$/i.test(str);
    return isHex(parts[0]) && isHex(parts[1]);
}

// ═══════════════════════════════════════════════════════════
// MASKALASH (LOG UCHUN)
// ═══════════════════════════════════════════════════════════
/**
 * Tokenni maskalash (log uchun)
 * @param {string} token
 * @returns {string} - "123456:ABC..." → "123456:ABC***xyz"
 */
function maskToken(token) {
    if (!token) return '';
    if (typeof token !== 'string') return '';

    if (token.length < 15) return '***';

    const parts = token.split(':');
    if (parts.length === 2) {
        return `${parts[0].slice(0, 6)}...${parts[1].slice(-4)}`;
    }

    return token.slice(0, 8) + '...' + token.slice(-4);
}

// ═══════════════════════════════════════════════════════════
// TEST
// ═══════════════════════════════════════════════════════════
function testCrypto() {
    console.log('\n🧪 Crypto test boshlandi...');

    try {
        const original = '123456789:ABCdefGHIjklMNOpqrsTUVwxyz';

        const encrypted = encrypt(original);
        console.log('✅ Shifrlandi:', encrypted.substring(0, 40) + '...');

        const decrypted = decrypt(encrypted);
        console.log('✅ Deshifrlandi:', decrypted);

        if (decrypted === original) {
            console.log('✅ Test muvaffaqiyatli o\'tdi!');
            return true;
        } else {
            console.error('❌ Test muvaffaqiyatsiz!');
            return false;
        }
    } catch (error) {
        console.error('❌ Test xatosi:', error.message);
        return false;
    }
}

// ═══════════════════════════════════════════════════════════
// EXPORTS
// ═══════════════════════════════════════════════════════════
module.exports = {
    encrypt,
    decrypt,
    isEncrypted,
    maskToken,
    testCrypto
};

console.log('✅ config/crypto.js yuklandi');
