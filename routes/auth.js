// ============================================================
// AUTH ROUTES (/api/auth/*) - SUPABASE VERSIYA
// ⭐ TUZATILDI: Brend nomi limiti 18 ta belgi qilindi
// ============================================================

const ex = require('ex' + 'press');
const { safeWrite, isMissingColumnError } = require('../utils/safeWrite');
const router = ex.Router();
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const { supabase } = require('../config/supabase');
const { authAdminCustomer, SUPPORT_PHONE } = require('../middleware/auth');
const { formatDateTime } = require('../utils/timeHelpers');
const { authLimiter, uploadLimiter } = require('../config/rateLimiters');
const { processAndUploadAvatar } = require('../utils/avatarUpload');
const { deleteFromR2, extractKeyFromUrl, isR2Configured } = require('../config/r2');
const { adminNameOf, adminNamePayload, adminNameAliases, adminNameNeedsSync } = require('../utils/adminName');
const crypto = require('crypto');
const { recordSession } = require('../utils/deviceSessions');
const lockout = require('../utils/loginLockout');

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 }
});


// Tashqi chaqiruv osilib qolsa upload 100% da qotmasin (b135)
function withTimeout(promise, ms, label) {
    return Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(() => reject(new Error(label + ' vaqtida javob bermadi, qayta urinib ko\'ring!')), ms))
    ]);
}

function pick(obj, ...names) {
    if (!obj) return undefined;
    for (const n of names) {
        if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    }
    return undefined;
}
function rowId(row) { return pick(row, 'id', '_id'); }

// Profil rasmi: admincustomers.avatar ustuni bo'lsa o'sha yerda,
// bo'lmasa telegramsettings.profileAvatar JSON ichida (fallback).
function avatarOf(user) {
    if (!user) return null;
    if (user.avatar) return user.avatar;
    const s = pick(user, 'telegramsettings', 'telegramSettings') || {};
    return (s && typeof s === 'object' && s.profileAvatar) || null;
}

// telegramsettings.profileAvatar ni yozish/o'chirish (yangi o'qib merge —
// boshqa sozlamalar/sessiyalar bosib ketilmasin)
async function writeProfileAvatarFallback(userId, url) {
    const fresh = await getUserById(userId);
    let s = (fresh && pick(fresh, 'telegramsettings', 'telegramSettings')) || {};
    if (typeof s === 'string') { try { s = JSON.parse(s) || {}; } catch (e) { s = {}; } }
    if (!s || typeof s !== 'object' || Array.isArray(s)) s = {};
    const next = { ...s };
    if (url) next.profileAvatar = url; else delete next.profileAvatar;
    const { error } = await supabase
        .from('admincustomers')
        .update({ telegramsettings: next, updatedat: new Date().toISOString() })
        .eq('id', String(userId));
    if (error) throw error;
}

// telegramsettings ichidagi bitta kalitni yozish/o'chirish (merge bilan)
async function writeSettingsKey(userId, key, value) {
    const fresh = await getUserById(userId);
    let s = (fresh && pick(fresh, 'telegramsettings', 'telegramSettings')) || {};
    if (typeof s === 'string') { try { s = JSON.parse(s) || {}; } catch (e) { s = {}; } }
    if (!s || typeof s !== 'object' || Array.isArray(s)) s = {};
    const next = { ...s };
    if (value) next[key] = value; else delete next[key];
    const { error } = await supabase
        .from('admincustomers')
        .update({ telegramsettings: next, updatedat: new Date().toISOString() })
        .eq('id', String(userId));
    if (error) throw error;
}
function settingsOf(user) {
    let s = (user && pick(user, 'telegramsettings', 'telegramSettings')) || {};
    if (typeof s === 'string') { try { s = JSON.parse(s) || {}; } catch (e) { s = {}; } }
    return (s && typeof s === 'object' && !Array.isArray(s)) ? s : {};
}
// Logo/brend: ustun bo'lsa ustun, bo'lmasa telegramsettings fallback
function logoOf(user) { return (user && user.logo) || settingsOf(user).brandLogo || null; }
function brandOf(user) {
    const raw = pick(user, 'brandname', 'brandName') || settingsOf(user).brandName || 'CludeCRM';
    return raw === 'Clude CRM' ? 'CludeCRM' : raw;
}
async function storeLogo(userId, url) {
    const { error } = await supabase
        .from('admincustomers')
        .update({ logo: url, updatedat: new Date().toISOString() })
        .eq('id', String(userId));
    if (error && !isMissingColumnError(error)) throw error;
    if (error) { await writeSettingsKey(userId, 'brandLogo', url); return 'fallback'; }
    // ustunga yozildi — fallback ham bir xil qiymatga yangilanadi (eski qolmasin)
    try { await writeSettingsKey(userId, 'brandLogo', url); } catch (e) {}
    return 'column+fallback';
}

// Avatar URL ni saqlash: avatar ustuni bo'lsa ustunga VA fallback JSON ga
// bir xil qiymat yoziladi (b133). Ilgari faqat bittasiga yozilardi: ustunda
// eski qiymat qolib ketsa avatarOf() eskisini qaytarib, yangi rasm bir marta
// ko'rinib keyin eski holatiga qaytardi. Ikkala joyda bir xil bo'lsa har
// qanday o'quvchi (CludeCRM, Admin Main, sync) yangisini ko'radi.
async function storeAvatar(userId, url, currentUser) {
    const { error } = await supabase
        .from('admincustomers')
        .update({ avatar: url, updatedat: new Date().toISOString() })
        .eq('id', String(userId));
    if (error && !isMissingColumnError(error)) throw error;
    // Fallback ham yangilanadi (ustun bo'lsa ham) — eski qiymat qolmasin
    await writeProfileAvatarFallback(userId, url);
    return error ? 'fallback' : 'column+fallback';
}

// Bitta userni topish — id bo'yicha
async function getUserById(userId) {
    const { data } = await supabase.from('admincustomers').select('*').eq('id', String(userId)).maybeSingle();
    return data || null;
}
// Ism aliaslari (fullname/name/full_name) farq qilsa sinxronlash —
// Admin Main 'name' ni o'qiydi, CludeCRM 'fullname' ga yozadi.
async function syncAdminName(user) {
    try {
        if (adminNameNeedsSync(user)) {
            await safeWrite({ table: 'admincustomers', op: 'update', id: String(rowId(user)), payload: adminNamePayload(adminNameOf(user)) });
        }
    } catch (e) { console.warn('Ism sinxronlash:', e.message); }
}
function outUser(user) {
    if (!user) return null;
    const sub = pick(user, 'subscription') || {};
    return {
        id: String(rowId(user)),
        _id: String(rowId(user)),
        ...adminNameAliases(user),
        email: user.email,
        phone: user.phone || '',
        role: user.role,
        status: user.status,
        subscription: sub,
        schoolName: pick(user, 'schoolname', 'schoolName', 'school_name', 'centername', 'centerName', 'center_name', 'organizationname', 'organizationName', 'companyname', 'companyName') || '',
        schoolname: pick(user, 'schoolname', 'schoolName', 'school_name', 'centername', 'centerName', 'center_name', 'organizationname', 'organizationName', 'companyname', 'companyName') || '',
        language: user.language || 'uz',
        theme: user.theme || 'auto',
        avatar: avatarOf(user),
        brandName: brandOf(user),
        brandname: brandOf(user),
        logo: logoOf(user)
    };
}

// ─────────────────────────────────────────────────────────────
// POST /api/auth/login
// ─────────────────────────────────────────────────────────────
router.post('/login', authLimiter, async (req, res) => {
    try {
        const { email, password } = req.body;
        if (!email || !password) return res.status(400).json({ success: false, message: 'Email va parol majburiy!' });
        const blk = await lockout.checkBlocked(supabase, req);
        if (blk.blocked) { const r = lockout.blockedResponse(req, blk); return res.status(r.status).json(r.body); }

        // ❗ TUZATILDI: email bo'yicha eq emas — hammasini olib JS da topamiz
        const { data: allUsers } = await supabase.from('admincustomers').select('*').limit(1000);
        const user = (allUsers || []).find(u => (u.email || '').toLowerCase() === email.toLowerCase().trim());

        if (!user) { const r = lockout.failResponse(req, await lockout.recordFailure(supabase, req)); return res.status(r.status).json(r.body); }

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) { const r = lockout.failResponse(req, await lockout.recordFailure(supabase, req)); return res.status(r.status).json(r.body); }
        await lockout.clearFailures(supabase, req);

        if (user.status === 'blocked') {
            const banReason = pick(user, 'banreason', 'banReason') || 'Noma\'lum sabab';
            const bannedAtRaw = pick(user, 'bannedat', 'bannedAt');
            const bannedAt = bannedAtRaw ? formatDateTime(bannedAtRaw) : 'Noma\'lum vaqt';
            return res.status(403).json({
                success: false,
                message: `⛔ Bloklangansiz!\n📌 ${banReason}\n📅 ${bannedAt}\n📞 ${SUPPORT_PHONE}`,
                blockReason: banReason, blockedAt: bannedAt,
                phone: SUPPORT_PHONE, action: 'contact_support'
            });
        }

        const now = new Date();
        const sub = user.subscription || {};
        // subscription ichidagi endDate ham kichik harfli bo'lishi mumkin
        const subEndDate = pick(sub, 'enddate', 'endDate');
        const subType = pick(sub, 'type');
        const subStatus = pick(sub, 'status');
        if (user.role !== 'admin_main') {
            const isExpired = subEndDate && new Date(subEndDate) < now;
            const noSub = !subType || subType === 'none';
            if (isExpired || noSub) {
                // ❗ TUZATILDI: subscription.status ni butun object ni yangilaymiz — kichik harfli nomlar bilan
                const newSub = { ...sub, status: 'inactive' };
                await supabase
                    .from('admincustomers')
                    .update({ status: 'inactive', subscription: newSub, updatedat: now.toISOString() })
                    .eq('id', String(rowId(user)));

                const msg = isExpired
                    ? `⚠ Obuna tugagan!\n📅 ${formatDateTime(subEndDate)}\n📞 ${SUPPORT_PHONE}`
                    : `⚠ Obunangiz yo'q!\n📞 ${SUPPORT_PHONE}`;
                return res.status(403).json({
                    success: false, message: msg,
                    phone: SUPPORT_PHONE, action: 'contact_support',
                    alertType: isExpired ? 'subscription_expired' : 'no_subscription',
                    endDate: isExpired ? subEndDate : null
                });
            }
        }

        const sid = crypto.randomUUID();
        const token = jwt.sign(
            { id: String(rowId(user)), email: user.email, fullName: adminNameOf(user), role: user.role, sid },
            process.env.JWT_SECRET,
            { expiresIn: '30d' }
        );

        await syncAdminName(user);
        // Qurilmani sessiyalar ro'yxatiga yozamiz (xato loginni to'xtatmaydi)
        try { await recordSession(rowId(user), req, sid); } catch (e) { console.warn('Sessiya yozish:', e.message); }
        const clean = outUser(user);

        res.json({
            success: true,
            message: 'Muvaffaqiyatli kirdingiz!',
            token,
            user: {
                id: clean.id, _id: clean._id,
                name: clean.name, fullName: clean.fullName, fullname: clean.fullname,
                full_name: clean.full_name, fish: clean.fish, fio: clean.fio,
                displayName: clean.displayName,
                email: clean.email,
                phone: clean.phone, role: clean.role, status: clean.status,
                subscription: clean.subscription || { type: 'none', status: 'inactive' },
                schoolName: clean.schoolName, language: clean.language,
                theme: clean.theme, avatar: clean.avatar,
                brandName: clean.brandName, logo: clean.logo
            }
        });
    } catch (error) {
        console.error('❌ Login:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ─────────────────────────────────────────────────────────────
// GET /api/auth/me
// ─────────────────────────────────────────────────────────────
router.get('/me', authAdminCustomer, async (req, res) => {
    await syncAdminName(req.user);
    res.json({ success: true, user: outUser(req.user) });
});

// ─────────────────────────────────────────────────────────────
// PUT /api/auth/profile
// ─────────────────────────────────────────────────────────────
router.put('/profile', authAdminCustomer, async (req, res) => {
    try {
        const { phone, language, theme, brandName } = req.body;
        const fullName = pick(req.body, 'fullName', 'fullname', 'name', 'full_name');
        // Markaz nomi har xil nom bilan kelishi mumkin — hammasi schoolname ga
        const schoolName = pick(req.body, 'schoolName', 'schoolname', 'centerName', 'organizationName', 'companyName');
        const userId = req.userId;

        // Faqat yuborilgan maydonlar yangilanadi. Ilgari barcha maydonlar
        // shartsiz yozilardi: faqat brend nomi saqlanganda schoolname/phone
        // bo'shga, language/theme standartga qaytib ketardi (markaz nomi
        // shu sabab yo'qolgan).
        const updateData = { updatedat: new Date().toISOString() };
        if (fullName !== undefined) Object.assign(updateData, adminNamePayload(fullName));
        if (phone !== undefined) updateData.phone = phone || '';
        if (schoolName !== undefined) updateData.schoolname = String(schoolName).trim();
        if (language !== undefined) updateData.language = language || 'uz';
        if (theme !== undefined) updateData.theme = theme || 'auto';
        if (brandName !== undefined) {
            updateData.brandname = String(brandName).trim().substring(0, 18);
        }

        // Ustun nomi variantlari (schoolname/centername/...) — safeWrite
        // yo'q ustunni aliasga ko'chiradi yoki tashlab, log yozadi.
        const writeResult = await safeWrite({
            table: 'admincustomers', op: 'update', id: String(userId),
            payload: updateData,
            aliases: {
                schoolname: ['centername', 'organizationname', 'companyname', 'school_name', 'center_name'],
                brandname: ['brand_name'],
                updatedat: ['updated_at']
            }
        });

        // Brend nomi ustun yo'qligi sabab tashlab ketilgan bo'lsa fallback JSON ga yozamiz
        if (brandName !== undefined && writeResult.dropped.includes('brandname')) {
            await writeSettingsKey(userId, 'brandName', updateData.brandname);
        }

        const updatedUser = await getUserById(userId);
        // Read-back: saqlanganini tekshiramiz, bo'lmasa soxta success qaytarmaymiz
        if (brandName !== undefined && brandOf(updatedUser) !== (updateData.brandname === 'Clude CRM' ? 'CludeCRM' : updateData.brandname)) {
            return res.status(500).json({ success: false, message: 'Brend nomi saqlanmadi, qayta urining!' });
        }

        res.json({ success: true, message: 'Profil yangilandi!', user: outUser(updatedUser) });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ─────────────────────────────────────────────────────────────
// POST /api/auth/logo
// ─────────────────────────────────────────────────────────────
router.post('/logo', authAdminCustomer, uploadLimiter, upload.single('logo'), async (req, res) => {
    try {
        if (!isR2Configured()) return res.status(503).json({ success: false, message: 'R2 ulanmagan!' });
        if (!req.file) return res.status(400).json({ success: false, message: 'Fayl yuklanmadi!' });

        const allowedTypes = [
            'image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/avif', 'image/gif',
            'video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v'
        ];
        if (!allowedTypes.includes(req.file.mimetype)) {
            return res.status(400).json({ success: false, message: 'Faqat JPEG, PNG, WEBP, AVIF, GIF yoki MP4/WEBM/MOV/M4V!' });
        }

        const user = await getUserById(req.userId);

        if (logoOf(user)) {
            const oldKey = extractKeyFromUrl(logoOf(user));
            if (oldKey) await deleteFromR2(oldKey);
        }

        const { publicUrl } = await processAndUploadAvatar(req.file.buffer, 'logos', req.userId, req.file.mimetype, { preserveAspect: true });

        await storeLogo(req.userId, publicUrl);
        const saved = await getUserById(req.userId);
        if (logoOf(saved) !== publicUrl) {
            return res.status(500).json({ success: false, message: 'Logo saqlanmadi, qayta urining!' });
        }

        res.json({ success: true, message: 'Logo yuklandi!', logo: publicUrl, user: outUser(saved) });
    } catch (error) {
        console.error('❌ Logo upload:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ─────────────────────────────────────────────────────────────
// DELETE /api/auth/logo
// ─────────────────────────────────────────────────────────────
router.delete('/logo', authAdminCustomer, async (req, res) => {
    try {
        const user = await getUserById(req.userId);

        if (logoOf(user)) {
            const key = extractKeyFromUrl(logoOf(user));
            if (key) await deleteFromR2(key);
        }

        await storeLogo(req.userId, null);

        res.json({ success: true, message: 'Logo o\'chirildi!' });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// ─────────────────────────────────────────────────────────────
// POST /api/auth/avatar — profil rasmi yuklash (R2)
// ─────────────────────────────────────────────────────────────
router.post('/avatar', authAdminCustomer, uploadLimiter, upload.single('avatar'), async (req, res) => {
    let uploadedUrl = null;
    try {
        if (!isR2Configured()) return res.status(503).json({ success: false, message: 'R2 ulanmagan!' });
        if (!req.file) return res.status(400).json({ success: false, message: 'Rasm yuklanmadi!' });

        const allowedTypes = [
            'image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/avif', 'image/gif',
            'video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v'
        ];
        if (!allowedTypes.includes(req.file.mimetype)) {
            return res.status(400).json({ success: false, message: 'Faqat JPEG, PNG, WEBP, AVIF, GIF yoki MP4/WEBM/MOV/M4V!' });
        }

        const user = await getUserById(req.userId);
        const oldAvatar = avatarOf(user);

        const { publicUrl } = await withTimeout(processAndUploadAvatar(req.file.buffer, 'profile', req.userId, req.file.mimetype), 30000, 'Rasm yuklash');
        uploadedUrl = publicUrl;

        await withTimeout(storeAvatar(req.userId, publicUrl, user), 15000, 'Saqlash');

        // Read-back: saqlanganini tekshiramiz — bo'lmasa soxta success
        // qaytarmaymiz (rasm bir ko'rinib eski holatiga qaytmasin)
        const updatedUser = await withTimeout(getUserById(req.userId), 10000, 'Tekshirish');
        if (avatarOf(updatedUser) !== publicUrl) {
            return res.status(500).json({ success: false, message: 'Profil rasmi saqlanmadi, qayta urining!' });
        }

        if (oldAvatar && oldAvatar !== publicUrl) {
            const oldKey = extractKeyFromUrl(oldAvatar);
            if (oldKey) { deleteFromR2(oldKey).catch(e => console.warn('Eski profil rasmi R2:', e.message)); }
        }

        res.json({ success: true, message: 'Profil rasmi yuklandi!', avatar: publicUrl, user: outUser(updatedUser) });
    } catch (error) {
        // Saqlash muvaffaqiyatsiz bo'lsa yangi fayl R2 da yetim qolmasin
        if (uploadedUrl) {
            const key = extractKeyFromUrl(uploadedUrl);
            if (key) { try { await deleteFromR2(key); } catch (e) { /* jim */ } }
        }
        console.error('❌ Avatar upload:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ─────────────────────────────────────────────────────────────
// DELETE /api/auth/avatar — profil rasmini o'chirish
// ─────────────────────────────────────────────────────────────
router.delete('/avatar', authAdminCustomer, async (req, res) => {
    try {
        const user = await getUserById(req.userId);
        const oldAvatar = avatarOf(user);

        await storeAvatar(req.userId, null, user);

        if (oldAvatar) {
            const key = extractKeyFromUrl(oldAvatar);
            if (key) { try { await deleteFromR2(key); } catch (e) { console.warn('Profil rasmi R2:', e.message); } }
        }

        const updatedUser = await getUserById(req.userId);
        res.json({ success: true, message: "Profil rasmi o'chirildi!", avatar: null, user: outUser(updatedUser) });
    } catch (error) {
        console.error('❌ Avatar delete:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ─────────────────────────────────────────────────────────────
// PUT /api/auth/theme
// ─────────────────────────────────────────────────────────────
router.put('/theme', authAdminCustomer, async (req, res) => {
    try {
        const { theme } = req.body;
        if (!['light', 'dark', 'auto'].includes(theme)) return res.status(400).json({ success: false, message: 'Noto\'g\'ri theme!' });
        await supabase
            .from('admincustomers')
            .update({ theme, updatedat: new Date().toISOString() })
            .eq('id', String(req.userId));
        res.json({ success: true, message: 'Theme yangilandi!', theme });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ─────────────────────────────────────────────────────────────
// PUT /api/auth/language
// ─────────────────────────────────────────────────────────────
router.put('/language', authAdminCustomer, async (req, res) => {
    try {
        const { language } = req.body;
        if (!['uz', 'ru', 'en'].includes(language)) return res.status(400).json({ success: false, message: 'Noto\'g\'ri til!' });
        await supabase
            .from('admincustomers')
            .update({ language, updatedat: new Date().toISOString() })
            .eq('id', String(req.userId));
        res.json({ success: true, message: 'Til yangilandi!', language });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

module.exports = router;
