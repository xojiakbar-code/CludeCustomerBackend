// ============================================================
// AUTH MIDDLEWARE (JWT + subscription + block tekshiruvi) - SUPABASE VERSIYA
// ⭐ Yangilangan: qo'llab-quvvatlash raqami +998 93 621 76 21
// ============================================================

const jwt = require('jsonwebtoken');
const { supabase } = require('../config/supabase');
const { formatDateTime } = require('../utils/timeHelpers');
const { parseSettings, isRevoked, sessionIdOf } = require('../utils/deviceSessions');

const SUPPORT_PHONE = '+998 93 621 76 21';
const SUPPORT_PHONE_TEL = '+998936217621'; // tel: link uchun

async function auth(req, res, next) {
    try {
        const token = req.header('Authorization')?.replace('Bearer ', '');
        if (!token) return res.status(401).json({ success: false, message: 'Token topilmadi!' });

        let decoded;
        try {
            decoded = jwt.verify(token, process.env.JWT_SECRET);
        } catch (error) {
            if (error.name === 'JsonWebTokenError') return res.status(401).json({ success: false, message: 'Noto\'g\'ri token!' });
            if (error.name === 'TokenExpiredError') return res.status(401).json({ success: false, message: 'Token muddati tugagan!' });
            return res.status(401).json({ success: false, message: 'Autentifikatsiya xatosi!' });
        }

        // ❗ TUZATILDI: id ning hamma variantini olamiz
        const possibleId = decoded.id || decoded._id || decoded.userId || decoded.user_id || decoded.sub || null;

        let user = null;

        // 1) avval id orqali qidiramiz — Supabase da 'id', '_id' emas
        if (possibleId) {
            const { data } = await supabase
                .from('admincustomers')
                .select('*')
                .eq('id', possibleId)
                .maybeSingle();
            user = data || null;
        }

        // 2) ❗ ASOSIY TUZATISH: id bo'lmasa / topilmasa — email orqali qidiramiz
        // Eski tokenlarda id yo'q edi, ular aynan shu orqali ishlaydi
        if (!user && decoded.email) {
            const { data } = await supabase
                .from('admincustomers')
                .select('*')
                .eq('email', String(decoded.email).toLowerCase().trim())
                .maybeSingle();
            user = data || null;
        }

        if (!user) return res.status(401).json({ success: false, message: 'Foydalanuvchi topilmadi!' });

        // Qurilmalar panelidan tugatilgan sessiya — token hali amal qilsa ham kiritmaymiz
        req.sessionId = sessionIdOf(req, decoded);
        if (isRevoked(parseSettings(user), req.sessionId)) {
            return res.status(401).json({ success: false, message: 'Sessiya tugatilgan! Qaytadan kiring.', action: 'logout' });
        }

        delete user.password;

        if (user.status === 'blocked') {
            const banReason = user.banReason || 'Noma\'lum sabab';
            const bannedAt = user.bannedAt ? formatDateTime(user.bannedAt) : 'Noma\'lum vaqt';
            return res.status(403).json({
                success: false,
                message: `⛔ Bloklangansiz!\n📌 ${banReason}\n📅 ${bannedAt}\n📞 ${SUPPORT_PHONE}`,
                blockReason: banReason, blockedAt: bannedAt,
                phone: SUPPORT_PHONE, action: 'contact_support'
            });
        }

        const now = new Date();
        const subscription = user.subscription || {};

        if (subscription.endDate && new Date(subscription.endDate) < now && user.role !== 'admin_main') {
            // Eski DB dagi 'subscription.status' ni Supabase da butun object ni yangilaymiz
            const newSub = { ...subscription, status: 'inactive' };
            await supabase
                .from('admincustomers')
                .update({ status: 'inactive', subscription: newSub, updatedAt: now.toISOString() })
                .eq('id', user.id);

            return res.status(403).json({
                success: false,
                message: `⚠ Obuna tugagan!\n📅 ${formatDateTime(subscription.endDate)}\n📞 ${SUPPORT_PHONE}`,
                phone: SUPPORT_PHONE, action: 'contact_support',
                alertType: 'subscription_expired', endDate: subscription.endDate
            });
        }

        if ((subscription.type === 'none' || !subscription.type) && user.role !== 'admin_main') {
            return res.status(403).json({
                success: false,
                message: `⚠ Obunangiz yo'q!\n📞 ${SUPPORT_PHONE}`,
                phone: SUPPORT_PHONE, action: 'contact_support',
                alertType: 'no_subscription'
            });
        }

        req.user = user;
        // ❗ TUZATILDI: token dagi emas, topilgan user ning haqiqiy id si
        req.userId = user.id;
        req.role = user.role;
        req.db = supabase;
        next();
    } catch (error) {
        console.error('Auth xatosi:', error.message);
        res.status(401).json({ success: false, message: 'Autentifikatsiya xatosi!', error: error.message });
    }
}

async function authAdminCustomer(req, res, next) {
    await auth(req, res, () => {
        if (req.role !== 'admin_customer' && req.role !== 'admin_main') {
            return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });
        }
        next();
    });
}

module.exports = { auth, authAdminCustomer, SUPPORT_PHONE, SUPPORT_PHONE_TEL };
