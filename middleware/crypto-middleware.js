// ============================================================
// CRYPTO MIDDLEWARE - BOT TOKEN AVTOMATIK SHIFRLASH - SUPABASE VERSIYA
// ⭐ 【entity-Express¦canonical_name=Express】 middleware
// ⭐ CRUD operatsiyalarida tokenni shifrlaydi/deshifrlaydi
// ============================================================

const { encrypt, decrypt, isEncrypted } = require('../config/crypto');

// ═══════════════════════════════════════════════════════════
// SOZLAMALAR
// ═══════════════════════════════════════════════════════════
const ENCRYPTED_FIELDS = [
    'botToken',
    'telegram.botToken',
    'telegram.teacherBotToken',
    'telegram.staffBotToken'
];

// ═══════════════════════════════════════════════════════════
// YORDAMCHI: NESTED FIELD SET/GET
// ═══════════════════════════════════════════════════════════

/**
 * Nested obyektdan qiymat olish
 * @param {Object} obj
 * @param {string} path - "telegram.botToken"
 * @returns {*}
 */
function getNestedValue(obj, path) {
    if (!obj || !path) return undefined;

    const parts = path.split('.');
    let current = obj;

    for (const part of parts) {
        if (current === null || current === undefined) return undefined;
        current = current[part];
    }

    return current;
}

/**
 * Nested obyektga qiymat yozish
 * @param {Object} obj
 * @param {string} path - "telegram.botToken"
 * @param {*} value
 */
function setNestedValue(obj, path, value) {
    if (!obj || !path) return;

    const parts = path.split('.');
    let current = obj;

    for (let i = 0; i < parts.length - 1; i++) {
        const part = parts[i];
        if (!current[part] || typeof current[part] !== 'object') {
            current[part] = {};
        }
        current = current[part];
    }

    current[parts[parts.length - 1]] = value;
}

/**
 * Nested obyektdan fieldni o'chirish
 * @param {Object} obj
 * @param {string} path
 */
function deleteNestedField(obj, path) {
    if (!obj || !path) return;

    const parts = path.split('.');
    let current = obj;

    for (let i = 0; i < parts.length - 1; i++) {
        const part = parts[i];
        if (!current[part] || typeof current[part] !== 'object') {
            return;
        }
        current = current[part];
    }

    delete current[parts[parts.length - 1]];
}

// ═══════════════════════════════════════════════════════════
// SHIFRLASH: REQUEST BODY
// ═══════════════════════════════════════════════════════════

/**
 * Obyektdagi barcha ENCRYPTED_FIELDS ni shifrlash
 * @param {Object} obj
 */
function encryptFields(obj) {
    if (!obj || typeof obj !== 'object') return obj;

    ENCRYPTED_FIELDS.forEach(field => {
        const value = getNestedValue(obj, field);

        if (value && typeof value === 'string' && !isEncrypted(value)) {
            try {
                const encrypted = encrypt(value);
                setNestedValue(obj, field, encrypted);
                console.log(`🔐 Shifrlandi: ${field}`);
            } catch (error) {
                console.error(`❌ Shifrlash xatosi (${field}):`, error.message);
            }
        }
    });

    return obj;
}

// ═══════════════════════════════════════════════════════════
// DESHIFRLASH: RESPONSE DATA
// ═══════════════════════════════════════════════════════════

/**
 * Obyektdagi barcha ENCRYPTED_FIELDS ni deshifrlash
 * @param {Object} obj
 */
function decryptFields(obj) {
    if (!obj || typeof obj !== 'object') return obj;

    // ⭐ Array bo'lsa, har bir elementni deshifrlash
    if (Array.isArray(obj)) {
        return obj.map(item => decryptFields(item));
    }

    ENCRYPTED_FIELDS.forEach(field => {
        const value = getNestedValue(obj, field);

        if (value && typeof value === 'string' && isEncrypted(value)) {
            try {
                const decrypted = decrypt(value);
                if (decrypted) {
                    setNestedValue(obj, field, decrypted);
                }
            } catch (error) {
                console.error(`❌ Deshifrlash xatosi (${field}):`, error.message);
            }
        }
    });

    return obj;
}

// ═══════════════════════════════════════════════════════════
// MIDDLEWARE 1: REQUEST BODY NI SHIFRLASH
// ═══════════════════════════════════════════════════════════

/**
 * POST/PUT/PATCH bodydagi botToken ni avtomatik shifrlash
 * Foydalanish: router.post('/', encryptBody, handler)
 */
function encryptBody(req, res, next) {
    try {
        if (req.body && typeof req.body === 'object') {
            encryptFields(req.body);
        }
        next();
    } catch (error) {
        console.error('❌ encryptBody xatosi:', error.message);
        next();
    }
}

// ═══════════════════════════════════════════════════════════
// MIDDLEWARE 2: RESPONSE DATA NI DESHIFRLASH
// ═══════════════════════════════════════════════════════════

/**
 * res.json() ni override qilib, javobdagi botToken ni deshifrlash
 * Foydalanish: router.use(decryptResponse)
 */
function decryptResponse(req, res, next) {
    const originalJson = res.json.bind(res);

    res.json = function(data) {
        try {
            if (data && typeof data === 'object') {
                // ⭐ Faqat data field ni deshifrlash (xavfsizlik uchun)
                if (data.data) {
                    data.data = decryptFields(data.data);
                }
                // ⭐ Ba'zan to'g'ridan-to'g'ri obyekt bo'lishi mumkin
                if (data.telegram) {
                    data = decryptFields(data);
                }
            }
        } catch (error) {
            console.error('❌ decryptResponse xatosi:', error.message);
        }

        return originalJson(data);
    };

    next();
}

// ═══════════════════════════════════════════════════════════
// YORDAMCHI: QO'LDA SHIFRLASH/DESHIFFRLASH
// ═══════════════════════════════════════════════════════════

/**
 * Bitta fieldni shifrlash (qo'lda)
 */
function encryptToken(token) {
    if (!token) return token;
    if (isEncrypted(token)) return token;

    try {
        return encrypt(token);
    } catch (error) {
        console.error('❌ encryptToken xatosi:', error.message);
        return token;
    }
}

/**
 * Bitta fieldni deshifrlash (qo'lda)
 */
function decryptToken(token) {
    if (!token) return token;
    if (!isEncrypted(token)) return token;

    try {
        return decrypt(token);
    } catch (error) {
        console.error('❌ decryptToken xatosi:', error.message);
        return null;
    }
}

// ═══════════════════════════════════════════════════════════
// EXPORTS
// ═══════════════════════════════════════════════════════════
module.exports = {
    // Middleware
    encryptBody,
    decryptResponse,

    // Yordamchi
    encryptFields,
    decryptFields,
    encryptToken,
    decryptToken,

    // Nested helpers (kerak bo'lishi mumkin)
    getNestedValue,
    setNestedValue,
    deleteNestedField,

    // Konstantalar
    ENCRYPTED_FIELDS
};

console.log('✅ middleware/crypto-middleware.js yuklandi');
