// ============================================================
// SERVER - ADMIN CUSTOMER BACKEND (TO'LIQ TUZATILGAN)
// ⭐ STUDENT LESSONS (DARS JADVALI) QO'SHILGAN
// ============================================================

const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const dns = require('dns');
const helmet = require('helmet');
const compression = require('compression');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

// ============================================================
// DNS SOZLAMALARI
// ============================================================
dns.setServers(['8.8.8.8', '8.8.4.4']);
console.log('✅ DNS serverlar o\'rnatildi: 8.8.8.8, 8.8.4.4');

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5001;

// ============================================================
// CORS SOZLAMALARI
// ============================================================
app.use(cors({
    origin: [
        'https://cludemaincrm.vercel.app',
        'https://cludecrm.vercel.app',
        'https://cludecustomerbackend.onrender.com',
        'https://cludemainbackend.onrender.com',
        'http://localhost:3000',
        'http://localhost:5000',
        'http://localhost:5001'
    ],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
        'Content-Type', 'Authorization', 'Origin', 'Accept',
        'X-Requested-With', 'x-client-version', 'X-Client-Version', 'X-Client-Platform'
    ]
}));

app.options('*', cors());
console.log('✅ CORS sozlamalari o\'rnatildi');

// ============================================================
// RATE LIMIT
// ============================================================
const generalLimiter = rateLimit({
    windowMs: 1 * 60 * 1000,
    max: 1000,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Tezlik chegarasi oshib ketdi.' }
});

const authLimiter = rateLimit({
    windowMs: 1 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    message: { success: false, message: 'Login urinishlari chegaradan oshdi.' }
});

// ============================================================
// MIDDLEWARE
// ============================================================
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: "cross-origin" },
    crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" }
}));

app.use(compression({ level: 6, threshold: 1024 }));
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

app.use('/api', generalLimiter);
app.use('/api/auth/login', authLimiter);

// ============================================================
// MONGODB ATLAS
// ============================================================
const uri = process.env.MONGODB_URI;
const dbName = process.env.DB_NAME || 'Eduadmin';

let client = null;
let db = null;

async function connectDB() {
    if (db) return db;
    console.log('\n🔄 MongoDB Atlas ga ulanish...');

    try {
        client = new MongoClient(uri, {
            serverApi: { version: ServerApiVersion.v1, strict: true, deprecationErrors: true },
            maxPoolSize: 50,
            minPoolSize: 5,
            maxIdleTimeMS: 60000,
            connectTimeoutMS: 30000,
            socketTimeoutMS: 120000,
            heartbeatFrequencyMS: 10000,
            retryWrites: true,
            retryReads: true
        });

        await client.connect();
        console.log('✅ MongoDB Atlas ga ulandi!');

        db = client.db(dbName);
        console.log(`📊 Database: ${dbName}`);

        await createIndexes();
        await ensureAdminCustomerExists();
        await startSubscriptionChecker();

        return db;
    } catch (error) {
        console.error('❌ Ulanish xatosi:', error.message);
        throw error;
    }
}

function getDB() {
    if (!db) throw new Error('Database ulanmagan!');
    return db;
}

// ============================================================
// INDEXES - ASOSIY TUZATISH
// ============================================================
async function createIndexes() {
    try {
        const db = getDB();

        // ⭐ ADMIN CUSTOMERS
        await db.collection('admincustomers').createIndex({ email: 1 }, { unique: true, background: true });
        await db.collection('admincustomers').createIndex({ role: 1 }, { background: true });
        await db.collection('admincustomers').createIndex({ status: 1 }, { background: true });
        await db.collection('admincustomers').createIndex({ 'subscription.endDate': 1 }, { background: true });

        // ⭐ TEACHERS
        await db.collection('teachers').createIndex(
            { email: 1, adminCustomerId: 1 },
            { unique: true, background: true }
        );
        await db.collection('teachers').createIndex({ adminCustomerId: 1 }, { background: true });

        // ⭐ STUDENTS
        await db.collection('students').createIndex({ teacherId: 1 }, { background: true });
        await db.collection('students').createIndex({ adminCustomerId: 1 }, { background: true });
        await db.collection('students').createIndex(
            { email: 1, adminCustomerId: 1 },
            { unique: true, background: true, sparse: true }
        );

        // ⭐ STUDENT LESSONS (YANGI)
        await db.collection('studentlessons').createIndex({ studentId: 1 }, { background: true });
        await db.collection('studentlessons').createIndex({ teacherId: 1 }, { background: true });
        await db.collection('studentlessons').createIndex({ adminCustomerId: 1 }, { background: true });
        await db.collection('studentlessons').createIndex({ studentId: 1, day: 1 }, { background: true });

        // ⭐ ATTENDANCES
        await db.collection('attendances').createIndex(
            { date: 1, studentId: 1, type: 1 },
            { unique: true, background: true }
        );
        await db.collection('attendances').createIndex({ teacherId: 1 }, { background: true });

        // ⭐ PAYMENTS
        await db.collection('payments').createIndex({ studentId: 1, month: 1 }, { background: true });
        await db.collection('payments').createIndex({ teacherId: 1 }, { background: true });

        // ⭐ SUBJECTS
        await db.collection('subjects').createIndex({ adminCustomerId: 1 }, { background: true });
        await db.collection('subjects').createIndex({ teacherId: 1 }, { background: true });

        // ⭐ NOTIFICATIONS
        await db.collection('notifications').createIndex({ recipientId: 1, createdAt: -1 }, { background: true });
        await db.collection('notifications').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0, background: true });

        // ⭐ STAFF, SESSIONS, PUSH
        await db.collection('staff').createIndex({ adminCustomerId: 1 }, { background: true });
        await db.collection('sessions').createIndex({ userId: 1, lastActive: -1 }, { background: true });
        await db.collection('pushsubscriptions').createIndex({ userId: 1 }, { unique: true, background: true });

        console.log('✅ Indexes yaratildi (Student Lessons ham)');
    } catch (error) {
        console.log('⚠️ Indexes:', error.message);
    }
}

// ============================================================
// ADMIN CUSTOMER YARATISH
// ============================================================
async function ensureAdminCustomerExists() {
    try {
        const db = getDB();
        const collection = db.collection('admincustomers');

        const admin = await collection.findOne({ email: 'customer@example.com' });

        if (!admin) {
            const hashedPassword = await bcrypt.hash('123456', 10);
            const subscription = {
                type: 'yearly',
                status: 'active',
                startDate: new Date(),
                endDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
                amount: 3599999,
                purchasedBy: null,
                purchaseDate: new Date(),
                note: 'Default admin customer'
            };

            await collection.insertOne({
                fullName: 'Admin Customer',
                email: 'customer@example.com',
                password: hashedPassword,
                phone: '+998901234567',
                role: 'admin_customer',
                subscription: subscription,
                paymentHistory: [subscription],
                schoolName: 'Nurli Ta\'lim Markazi',
                status: 'active',
                language: 'uz',
                theme: 'auto',
                createdAt: new Date(),
                updatedAt: new Date(),
                banReason: null,
                bannedAt: null,
                sessions: []
            });
            console.log('✅ Admin Customer yaratildi: customer@example.com / 123456');
        } else {
            console.log('✅ Admin Customer mavjud:', admin.email);
        }
    } catch (error) {
        console.log('⚠️ Admin Customer:', error.message);
    }
}

// ============================================================
// VAQTNI FORMATLASH
// ============================================================
function formatDateTime(date) {
    if (!date) return 'Noma\'lum vaqt';
    try {
        const d = new Date(date);
        if (isNaN(d.getTime())) return 'Noma\'lum vaqt';
        return d.toLocaleString('uz-UZ', {
            timeZone: 'Asia/Tashkent',
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit',
            hour12: false
        });
    } catch (error) {
        return 'Noma\'lum vaqt';
    }
}

// ============================================================
// SUBSCRIPTION CHECKER
// ============================================================
let checkerInterval = null;

function startSubscriptionChecker() {
    if (checkerInterval) return;
    checkerInterval = setInterval(async () => {
        try {
            const db = getDB();
            const now = new Date();

            const expiredAdmins = await db.collection('admincustomers')
                .find({
                    role: 'admin_customer', status: 'active',
                    'subscription.status': 'active',
                    'subscription.endDate': { $lt: now },
                    'subscription.type': { $ne: 'none' }
                })
                .toArray();

            if (expiredAdmins.length > 0) {
                const adminIds = expiredAdmins.map(a => a._id);
                await db.collection('admincustomers').updateMany(
                    { _id: { $in: adminIds } },
                    { $set: { status: 'inactive', 'subscription.status': 'inactive', updatedAt: now } }
                );
                console.log(`⏱️ ${expiredAdmins.length} ta obuna muddati tugagan!`);
            }

            const noSubscriptionAdmins = await db.collection('admincustomers')
                .find({ role: 'admin_customer', status: 'active', 'subscription.type': 'none' })
                .toArray();

            if (noSubscriptionAdmins.length > 0) {
                const ids = noSubscriptionAdmins.map(a => a._id);
                await db.collection('admincustomers').updateMany(
                    { _id: { $in: ids } },
                    { $set: { status: 'inactive', 'subscription.status': 'inactive', updatedAt: now } }
                );
                console.log(`⏱️ ${noSubscriptionAdmins.length} ta obunasi yo'q admin bloklandi!`);
            }
        } catch (error) {
            console.error('Subscription checker error:', error);
        }
    }, 120000);
    console.log('✅ Subscription checker started (every 120 seconds)');
}

function stopSubscriptionChecker() {
    if (checkerInterval) {
        clearInterval(checkerInterval);
        checkerInterval = null;
        console.log('❌ Subscription checker stopped');
    }
}

// ============================================================
// AUTH MIDDLEWARE
// ============================================================
async function auth(req, res, next) {
    try {
        const token = req.header('Authorization')?.replace('Bearer ', '');
        if (!token) {
            return res.status(401).json({ success: false, message: 'Token topilmadi!' });
        }

        let decoded;
        try {
            decoded = jwt.verify(token, process.env.JWT_SECRET);
        } catch (error) {
            if (error.name === 'JsonWebTokenError') {
                return res.status(401).json({ success: false, message: 'Noto\'g\'ri token!' });
            }
            if (error.name === 'TokenExpiredError') {
                return res.status(401).json({ success: false, message: 'Token muddati tugagan!' });
            }
            return res.status(401).json({ success: false, message: 'Autentifikatsiya xatosi!' });
        }

        const db = getDB();
        const user = await db.collection('admincustomers').findOne({ _id: new ObjectId(decoded.id) });

        if (!user) {
            return res.status(401).json({ success: false, message: 'Foydalanuvchi topilmadi!' });
        }

        if (user.status === 'blocked') {
            const banReason = user.banReason || 'Noma\'lum sabab';
            const bannedAt = user.bannedAt ? formatDateTime(user.bannedAt) : 'Noma\'lum vaqt';
            return res.status(403).json({
                success: false,
                message: `⛔ Bloklangansiz!\n📌 Sabab: ${banReason}\n📅 ${bannedAt}\n📞 +998 94 022 44 92`,
                blockReason: banReason, blockedAt: bannedAt,
                phone: '+998 94 022 44 92', action: 'contact_support'
            });
        }

        const now = new Date();
        const subscription = user.subscription || {};

        if (subscription.endDate && new Date(subscription.endDate) < now && user.role !== 'admin_main') {
            await db.collection('admincustomers').updateOne(
                { _id: user._id },
                { $set: { status: 'inactive', 'subscription.status': 'inactive', updatedAt: now } }
            );

            return res.status(403).json({
                success: false,
                message: `⚠️ Obuna tugagan!\n📅 ${formatDateTime(subscription.endDate)}\n📞 +998 94 022 44 92`,
                phone: '+998 94 022 44 92', action: 'contact_support',
                alertType: 'subscription_expired', endDate: subscription.endDate
            });
        }

        if ((subscription.type === 'none' || !subscription.type) && user.role !== 'admin_main') {
            return res.status(403).json({
                success: false,
                message: `⚠️ Obunangiz yo'q!\n📞 +998 94 022 44 92`,
                phone: '+998 94 022 44 92', action: 'contact_support',
                alertType: 'no_subscription'
            });
        }

        req.user = user;
        req.userId = decoded.id;
        req.role = user.role;
        next();
    } catch (error) {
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

// ============================================================
// ROOT ROUTE
// ============================================================
app.get('/', (req, res) => {
    res.json({
        success: true,
        message: '✅ Admin Customer v1.0 API ishlayapti!',
        version: '2.0.0',
        timestamp: new Date().toISOString()
    });
});

// ============================================================
// ⭐ LOGIN ROUTE
// ============================================================
app.post('/api/auth/login', async (req, res) => {
    const startTime = Date.now();
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({ success: false, message: 'Email va parol majburiy!' });
        }

        const db = getDB();
        const user = await db.collection('admincustomers').findOne(
            { email: email.toLowerCase().trim() },
            { projection: {
                password: 1, fullName: 1, email: 1, phone: 1,
                role: 1, status: 1, subscription: 1,
                schoolName: 1, language: 1, theme: 1,
                banReason: 1, bannedAt: 1
            } }
        );

        if (!user) {
            return res.status(401).json({ success: false, message: 'Email yoki parol noto\'g\'ri!' });
        }

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) {
            return res.status(401).json({ success: false, message: 'Email yoki parol noto\'g\'ri!' });
        }

        if (user.status === 'blocked') {
            const banReason = user.banReason || 'Noma\'lum sabab';
            const bannedAt = user.bannedAt ? formatDateTime(user.bannedAt) : 'Noma\'lum vaqt';
            return res.status(403).json({
                success: false,
                message: `⛔ Bloklangansiz!\n📌 ${banReason}\n📅 ${bannedAt}\n📞 +998 94 022 44 92`,
                blockReason: banReason, blockedAt: bannedAt,
                phone: '+998 94 022 44 92', action: 'contact_support'
            });
        }

        const now = new Date();
        const sub = user.subscription || {};

        if (user.role !== 'admin_main') {
            const isExpired = sub.endDate && new Date(sub.endDate) < now;
            const noSub = !sub.type || sub.type === 'none';

            if (isExpired || noSub) {
                await db.collection('admincustomers').updateOne(
                    { _id: user._id },
                    { $set: { status: 'inactive', 'subscription.status': 'inactive', updatedAt: now } }
                );

                const msg = isExpired
                    ? `⚠️ Obuna tugagan!\n📅 ${formatDateTime(sub.endDate)}\n📞 +998 94 022 44 92`
                    : `⚠️ Obunangiz yo'q!\n📞 +998 94 022 44 92`;

                return res.status(403).json({
                    success: false, message: msg,
                    phone: '+998 94 022 44 92', action: 'contact_support',
                    alertType: isExpired ? 'subscription_expired' : 'no_subscription',
                    endDate: isExpired ? sub.endDate : null
                });
            }
        }

        const token = jwt.sign(
            { id: user._id, email: user.email, fullName: user.fullName, role: user.role },
            process.env.JWT_SECRET,
            { expiresIn: '9999d' }
        );

        delete user.password;
        const endTime = Date.now();
        console.log(`✅ Login: ${email} (${endTime - startTime}ms)`);

        res.json({
            success: true,
            message: 'Muvaffaqiyatli kirdingiz!',
            token,
            user: {
                id: user._id, fullName: user.fullName, email: user.email,
                phone: user.phone || '', role: user.role, status: user.status,
                subscription: user.subscription || { type: 'none', status: 'inactive' },
                schoolName: user.schoolName || '', language: user.language || 'uz',
                theme: user.theme || 'auto'
            }
        });
    } catch (error) {
        console.error('❌ Login xatosi:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// ⭐ AUTH ROUTES
// ============================================================
app.get('/api/auth/me', authAdminCustomer, async (req, res) => {
    try {
        const user = req.user;
        delete user.password;
        res.json({ success: true, user: user });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!' });
    }
});

app.put('/api/auth/profile', authAdminCustomer, async (req, res) => {
    try {
        const { fullName, phone, schoolName, language, theme } = req.body;
        const userId = req.userId;
        const db = getDB();

        await db.collection('admincustomers').updateOne(
            { _id: new ObjectId(userId) },
            { $set: {
                fullName: fullName?.trim(), phone: phone || '',
                schoolName: schoolName?.trim() || '', language: language || 'uz',
                theme: theme || 'auto', updatedAt: new Date()
            } }
        );

        const updatedUser = await db.collection('admincustomers').findOne({ _id: new ObjectId(userId) });
        delete updatedUser.password;

        res.json({ success: true, message: 'Profil yangilandi!', user: updatedUser });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

app.post('/api/auth/change-password', authAdminCustomer, async (req, res) => {
    try {
        const { oldPassword, newPassword } = req.body;
        const userId = req.userId;

        if (!oldPassword || !newPassword) {
            return res.status(400).json({ success: false, message: 'Parollar majburiy!' });
        }

        if (newPassword.length < 6) {
            return res.status(400).json({ success: false, message: 'Parol 6 ta belgidan kam!' });
        }

        const db = getDB();
        const user = await db.collection('admincustomers').findOne({ _id: new ObjectId(userId) });

        if (!user) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        const isMatch = await bcrypt.compare(oldPassword, user.password);
        if (!isMatch) return res.status(401).json({ success: false, message: 'Eski parol xato!' });

        const hashedPassword = await bcrypt.hash(newPassword, 10);
        await db.collection('admincustomers').updateOne(
            { _id: new ObjectId(userId) },
            { $set: { password: hashedPassword, updatedAt: new Date() } }
        );

        res.json({ success: true, message: 'Parol yangilandi!' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

app.put('/api/auth/theme', authAdminCustomer, async (req, res) => {
    try {
        const { theme } = req.body;
        const userId = req.userId;
        const db = getDB();

        if (!['light', 'dark', 'auto'].includes(theme)) {
            return res.status(400).json({ success: false, message: 'Noto\'g\'ri theme!' });
        }

        await db.collection('admincustomers').updateOne(
            { _id: new ObjectId(userId) },
            { $set: { theme, updatedAt: new Date() } }
        );

        res.json({ success: true, message: 'Theme yangilandi!', theme });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

app.put('/api/auth/language', authAdminCustomer, async (req, res) => {
    try {
        const { language } = req.body;
        const userId = req.userId;
        const db = getDB();

        if (!['uz', 'ru', 'en'].includes(language)) {
            return res.status(400).json({ success: false, message: 'Noto\'g\'ri til!' });
        }

        await db.collection('admincustomers').updateOne(
            { _id: new ObjectId(userId) },
            { $set: { language, updatedAt: new Date() } }
        );

        res.json({ success: true, message: 'Til yangilandi!', language });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

app.get('/api/auth/subscription-status', authAdminCustomer, async (req, res) => {
    try {
        const db = getDB();
        const user = await db.collection('admincustomers').findOne({ _id: new ObjectId(req.userId) });

        if (!user) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        const now = new Date();
        const subscription = user.subscription || {};

        if (subscription.type === 'none' || !subscription.type) {
            return res.json({ success: true, data: {
                isActive: false, type: 'none', status: 'inactive',
                message: 'Obunangiz yo\'q. +998 94 022 44 92',
                phone: '+998 94 022 44 92', action: 'contact_support'
            } });
        }

        if (subscription.endDate && new Date(subscription.endDate) < now) {
            return res.json({ success: true, data: {
                isActive: false, type: subscription.type, status: 'expired',
                endDate: subscription.endDate, formattedEndDate: formatDateTime(subscription.endDate),
                message: `Obuna tugagan! ${formatDateTime(subscription.endDate)}`,
                phone: '+998 94 022 44 92', action: 'contact_support'
            } });
        }

        const endDate = new Date(subscription.endDate);
        const timeDiff = endDate - now;
        const totalSeconds = Math.max(0, Math.floor(timeDiff / 1000));
        const days = Math.floor(totalSeconds / 86400);
        const hours = Math.floor((totalSeconds % 86400) / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const seconds = totalSeconds % 60;

        const typeMap = { 'monthly': 'Oylik', '6months': '6 oylik', 'yearly': 'Yillik', 'custom': 'Custom' };

        res.json({ success: true, data: {
            isActive: true, type: typeMap[subscription.type] || subscription.type, status: 'active',
            endDate: subscription.endDate, formattedEndDate: formatDateTime(subscription.endDate),
            startDate: subscription.startDate ? new Date(subscription.startDate).toISOString() : null,
            amount: subscription.amount || 0,
            remainingTime: { days, hours, minutes, seconds, totalSeconds },
            formattedTime: `${days} kun ${hours}s ${minutes}m ${seconds}s`,
            message: `Obuna faol: ${days} kun qoldi`
        } });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// ⭐ SESSIONS ROUTES
// ============================================================
app.get('/api/auth/sessions', authAdminCustomer, async (req, res) => {
    try {
        const userId = req.userId;
        const db = getDB();

        const user = await db.collection('admincustomers').findOne({ _id: new ObjectId(userId) });
        if (!user) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        const currentSession = {
            id: 'current',
            deviceName: req.headers['user-agent']?.split('(')[0]?.trim() || 'Bu qurilma',
            deviceType: getDeviceType(req.headers['user-agent'] || ''),
            browser: getBrowser(req.headers['user-agent'] || ''),
            ip: req.ip || req.connection.remoteAddress || 'Noma\'lum',
            location: 'Toshkent, O\'zbekiston',
            lastActive: new Date().toISOString(),
            isCurrent: true, isOfficial: true,
            systemVersion: getSystemVersion(req.headers['user-agent'] || ''),
            appVersion: 'Admin Customer v1.0',
            mac: getMacAddress(req.ip || '')
        };

        const sessions = await db.collection('sessions').find({ userId: new ObjectId(userId) }).sort({ lastActive: -1 }).toArray();

        res.json({ success: true, data: [currentSession, ...sessions], currentSessionId: 'current' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

app.delete('/api/auth/sessions/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const db = getDB();

        if (id === 'current') {
            return res.status(400).json({ success: false, message: 'Joriy sessiyani o\'chirib bo\'lmaydi!' });
        }

        const result = await db.collection('sessions').deleteOne({ _id: new ObjectId(id), userId: new ObjectId(userId) });

        if (result.deletedCount === 0) {
            return res.status(404).json({ success: false, message: 'Sessiya topilmadi!' });
        }

        res.json({ success: true, message: 'Sessiya tugatildi!' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

app.delete('/api/auth/sessions/terminate-all', authAdminCustomer, async (req, res) => {
    try {
        const userId = req.userId;
        const db = getDB();
        await db.collection('sessions').deleteMany({ userId: new ObjectId(userId) });
        res.json({ success: true, message: 'Barcha sessiyalar tugatildi!' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

app.put('/api/auth/sessions/:id/rename', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const { deviceName } = req.body;
        const userId = req.userId;
        const db = getDB();

        if (!deviceName || deviceName.trim() === '') {
            return res.status(400).json({ success: false, message: 'Nom kiritilishi kerak!' });
        }

        if (id === 'current') {
            await db.collection('admincustomers').updateOne(
                { _id: new ObjectId(userId) },
                { $set: { currentDeviceName: deviceName.trim(), updatedAt: new Date() } }
            );
        } else {
            const result = await db.collection('sessions').updateOne(
                { _id: new ObjectId(id), userId: new ObjectId(userId) },
                { $set: { deviceName: deviceName.trim(), updatedAt: new Date() } }
            );

            if (result.matchedCount === 0) {
                return res.status(404).json({ success: false, message: 'Sessiya topilmadi!' });
            }
        }

        res.json({ success: true, message: 'Nom yangilandi!' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

app.post('/api/auth/check-password', authAdminCustomer, async (req, res) => {
    try {
        const { password } = req.body;
        const userId = req.userId;
        const db = getDB();

        if (!password) return res.status(400).json({ success: false, message: 'Parol majburiy!' });

        const user = await db.collection('admincustomers').findOne({ _id: new ObjectId(userId) });
        if (!user) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) return res.status(401).json({ success: false, message: 'Parol noto\'g\'ri!' });

        res.json({ success: true, message: 'Parol to\'g\'ri!' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

app.delete('/api/auth/delete-account', authAdminCustomer, async (req, res) => {
    try {
        const userId = req.userId;
        const user = req.user;
        const db = getDB();

        console.log(`🗑️ Hisob o'chirilmoqda: ${user.email}`);

        const deleteResult = await db.collection('admincustomers').deleteOne({ _id: new ObjectId(userId) });
        if (deleteResult.deletedCount === 0) {
            return res.status(404).json({ success: false, message: 'Topilmadi!' });
        }

        try {
            const adminMainToken = process.env.ADMIN_MAIN_TOKEN || 'your_token';
            await fetch('https://cludemainbackend.onrender.com/api/admins/delete-by-email', {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + adminMainToken },
                body: JSON.stringify({ email: user.email })
            });
        } catch (error) {
            console.error('Admin-Main xatosi:', error);
        }

        await db.collection('sessions').deleteMany({ userId: new ObjectId(userId) });
        res.json({ success: true, message: 'Hisob o\'chirildi!', action: 'logout' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// ⭐ DASHBOARD STATS
// ============================================================
app.get('/api/dashboard/stats', authAdminCustomer, async (req, res) => {
    try {
        const userId = req.userId;
        const db = getDB();
        const objectId = new ObjectId(userId);

        const [
            staffCount, activeStaff, inactiveStaff, frozenStaff,
            teacherCount, activeTeachers, studentCount, activeStudents, totalXP, user
        ] = await Promise.all([
            db.collection('staff').countDocuments({ adminCustomerId: objectId }),
            db.collection('staff').countDocuments({ adminCustomerId: objectId, status: 'active' }),
            db.collection('staff').countDocuments({ adminCustomerId: objectId, status: 'inactive' }),
            db.collection('staff').countDocuments({ adminCustomerId: objectId, status: 'frozen' }),
            db.collection('teachers').countDocuments({ adminCustomerId: objectId }),
            db.collection('teachers').countDocuments({ adminCustomerId: objectId, status: 'active' }),
            db.collection('students').aggregate([
                { $lookup: { from: 'teachers', localField: 'teacherId', foreignField: '_id', as: 'teacher' } },
                { $match: { 'teacher.adminCustomerId': objectId } },
                { $count: 'total' }
            ]).toArray(),
            db.collection('students').aggregate([
                { $lookup: { from: 'teachers', localField: 'teacherId', foreignField: '_id', as: 'teacher' } },
                { $match: { 'teacher.adminCustomerId': objectId, 'status': 'active' } },
                { $count: 'total' }
            ]).toArray(),
            db.collection('students').aggregate([
                { $lookup: { from: 'teachers', localField: 'teacherId', foreignField: '_id', as: 'teacher' } },
                { $match: { 'teacher.adminCustomerId': objectId } },
                { $group: { _id: null, total: { $sum: '$totalXP' } } }
            ]).toArray(),
            db.collection('admincustomers').findOne({ _id: objectId })
        ]);

        const today = new Date().toISOString().split('T')[0];
        const teachers = await db.collection('teachers').find({ adminCustomerId: objectId }).toArray();
        const teacherIds = teachers.map(t => t._id);

        const [present, absentReason, absent] = await Promise.all([
            db.collection('attendances').countDocuments({ teacherId: { $in: teacherIds }, date: today, attendance: 'present' }),
            db.collection('attendances').countDocuments({ teacherId: { $in: teacherIds }, date: today, attendance: 'absent_reason' }),
            db.collection('attendances').countDocuments({ teacherId: { $in: teacherIds }, date: today, attendance: 'absent' })
        ]);

        let subscriptionData = {
            type: 'none', status: 'inactive', endDate: null,
            formattedEndDate: null, startDate: null, amount: 0
        };

        if (user?.subscription) {
            const sub = user.subscription;
            subscriptionData = {
                type: sub.type || 'none', status: sub.status || 'inactive',
                endDate: sub.endDate || null,
                formattedEndDate: sub.endDate ? formatDateTime(sub.endDate) : null,
                startDate: sub.startDate || null, amount: sub.amount || 0
            };
        }

        res.json({
            success: true,
            data: {
                staffCount, activeStaff, inactiveStaff, frozenStaff, totalStaffSalary: 0,
                teacherCount, activeTeachers,
                studentCount: studentCount.length > 0 ? studentCount[0].total : 0,
                activeStudents: activeStudents.length > 0 ? activeStudents[0].total : 0,
                totalXP: totalXP.length > 0 ? totalXP[0].total : 0,
                todayAttendance: present + absentReason + absent,
                attendanceStats: { present, absent_reason: absentReason, absent },
                paymentCount: 0, subscription: subscriptionData, newThisMonth: 0
            }
        });
    } catch (error) {
        console.error('❌ Dashboard stats:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// ⭐ TEACHER ROUTES
// ============================================================

// ⭐ BARCHA O'QITUVCHILARNI OLISH
app.get('/api/teachers', authAdminCustomer, async (req, res) => {
    try {
        const { search, status } = req.query;
        const userId = req.userId;
        const db = getDB();

        const query = { adminCustomerId: new ObjectId(userId) };
        if (status && status !== 'all') query.status = status;
        if (search) {
            query.$or = [
                { fullName: { $regex: search, $options: 'i' } },
                { email: { $regex: search, $options: 'i' } }
            ];
        }

        const teachers = await db.collection('teachers').find(query).sort({ createdAt: -1 }).toArray();

        for (const teacher of teachers) {
            const studentCount = await db.collection('students').countDocuments({ teacherId: teacher._id });
            teacher.studentCount = studentCount;

            const payments = await db.collection('payments').find({ teacherId: teacher._id, status: 'paid' }).toArray();
            const totalPaid = payments.reduce((sum, p) => sum + (p.amount || 0), 0);
            teacher.totalPaid = totalPaid;
            teacher.remaining = Math.max(0, (teacher.salary || 0) - totalPaid);
        }

        teachers.forEach(t => delete t.password);

        res.json({ success: true, count: teachers.length, data: teachers });
    } catch (error) {
        console.error('❌ Teachers get:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ⭐ BIRTA O'QITUVCHINI OLISH
app.get('/api/teachers/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const db = getDB();

        if (!ObjectId.isValid(id)) {
            return res.status(400).json({ success: false, message: 'Noto\'g\'ri ID!' });
        }

        const teacher = await db.collection('teachers').findOne({
            _id: new ObjectId(id),
            adminCustomerId: new ObjectId(userId)
        });

        if (!teacher) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        const studentCount = await db.collection('students').countDocuments({ teacherId: teacher._id });
        teacher.studentCount = studentCount;

        const students = await db.collection('students').find({ teacherId: teacher._id }).toArray();
        teacher.students = students;

        const payments = await db.collection('payments').find({ teacherId: teacher._id, status: 'paid' }).toArray();
        const totalPaid = payments.reduce((sum, p) => sum + (p.amount || 0), 0);
        teacher.totalPaid = totalPaid;
        teacher.remaining = Math.max(0, (teacher.salary || 0) - totalPaid);

        delete teacher.password;

        res.json({ success: true, data: teacher });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ⭐ YANGI O'QITUVCHI YARATISH
app.post('/api/teachers', authAdminCustomer, async (req, res) => {
    try {
        const {
            fullName, email, password, phone, subject, gender,
            description, birthDate, salary, status, workingHours
        } = req.body;
        const userId = req.userId;
        const db = getDB();

        if (!fullName || !email || !password || !subject) {
            return res.status(400).json({ success: false, message: 'F.I.SH, Email, Fan va Parol majburiy!' });
        }

        const existingTeacher = await db.collection('teachers').findOne({
            email: email.toLowerCase().trim(),
            adminCustomerId: new ObjectId(userId)
        });

        if (existingTeacher) {
            return res.status(400).json({ success: false, message: 'Bu email sizda allaqachon mavjud!' });
        }

        const hashedPassword = await bcrypt.hash(password, 10);

        const teacher = {
            fullName: fullName.trim(),
            email: email.toLowerCase().trim(),
            password: hashedPassword,
            phone: phone || '',
            subject: subject || '',
            gender: gender || 'male',
            description: description || '',
            birthDate: birthDate || null,
            salary: (salary !== undefined && salary !== null) ? salary : 0,
            workingHours: workingHours || '0:00',
            adminCustomerId: new ObjectId(userId),
            students: [],
            status: status || 'active',
            createdAt: new Date(),
            updatedAt: new Date()
        };

        const result = await db.collection('teachers').insertOne(teacher);
        delete teacher.password;

        console.log(`✅ Yangi teacher: ${email} (To'lov qo'shilmadi)`);

        res.status(201).json({
            success: true,
            message: 'O\'qituvchi yaratildi!',
            data: { ...teacher, _id: result.insertedId }
        });
    } catch (error) {
        if (error.code === 11000) {
            return res.status(400).json({ success: false, message: 'Bu email sizda mavjud!' });
        }
        console.error('❌ Teacher create:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ⭐ O'QITUVCHINI YANGILASH
app.put('/api/teachers/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const {
            fullName, email, phone, subject, gender, description,
            birthDate, salary, status, password, workingHours
        } = req.body;
        const db = getDB();

        if (!ObjectId.isValid(id)) return res.status(400).json({ success: false, message: 'Noto\'g\'ri ID!' });

        const teacher = await db.collection('teachers').findOne({
            _id: new ObjectId(id),
            adminCustomerId: new ObjectId(userId)
        });

        if (!teacher) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        if (email && email.toLowerCase().trim() !== teacher.email) {
            const existing = await db.collection('teachers').findOne({
                email: email.toLowerCase().trim(),
                adminCustomerId: new ObjectId(userId),
                _id: { $ne: new ObjectId(id) }
            });
            if (existing) return res.status(400).json({ success: false, message: 'Bu email boshqa o\'qituvchida mavjud!' });
        }

        const updateData = {
            fullName: fullName?.trim() || teacher.fullName,
            email: email?.toLowerCase().trim() || teacher.email,
            phone: phone || teacher.phone || '',
            subject: subject || teacher.subject || '',
            gender: gender || teacher.gender || 'male',
            description: description !== undefined ? description : (teacher.description || ''),
            birthDate: birthDate || teacher.birthDate || null,
            salary: (salary !== undefined && salary !== null) ? salary : (teacher.salary || 0),
            status: status || teacher.status,
            workingHours: workingHours || teacher.workingHours || '0:00',
            updatedAt: new Date()
        };

        if (password && password.length >= 6) {
            updateData.password = await bcrypt.hash(password, 10);
        }

        await db.collection('teachers').updateOne({ _id: new ObjectId(id) }, { $set: updateData });
        const updatedTeacher = await db.collection('teachers').findOne({ _id: new ObjectId(id) });
        delete updatedTeacher.password;

        res.json({ success: true, message: 'Yangilandi!', data: updatedTeacher });
    } catch (error) {
        if (error.code === 11000) {
            return res.status(400).json({ success: false, message: 'Bu email band!' });
        }
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ⭐ O'QITUVCHINI O'CHIRISH
app.delete('/api/teachers/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const db = getDB();

        if (!ObjectId.isValid(id)) return res.status(400).json({ success: false, message: 'Noto\'g\'ri ID!' });

        const teacher = await db.collection('teachers').findOne({
            _id: new ObjectId(id),
            adminCustomerId: new ObjectId(userId)
        });
        if (!teacher) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        // ⭐ Teacherning studentlarini va darslarini o'chirish
        const students = await db.collection('students').find({ teacherId: new ObjectId(id) }).toArray();
        const studentIds = students.map(s => s._id);

        if (studentIds.length > 0) {
            await db.collection('studentlessons').deleteMany({ studentId: { $in: studentIds } });
        }

        await db.collection('students').deleteMany({ teacherId: new ObjectId(id) });
        await db.collection('teachers').deleteOne({ _id: new ObjectId(id) });

        res.json({ success: true, message: 'O\'chirildi!' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// ⭐ TEACHER LESSONS ROUTES
// ============================================================

app.delete('/api/teacherlessons', authAdminCustomer, async (req, res) => {
    try {
        const { teacherId } = req.query;
        const userId = req.userId;
        const db = getDB();

        if (!teacherId) return res.status(400).json({ success: false, message: 'Teacher ID majburiy!' });
        if (!ObjectId.isValid(teacherId)) return res.status(400).json({ success: false, message: 'ID xato!' });

        const teacher = await db.collection('teachers').findOne({
            _id: new ObjectId(teacherId),
            adminCustomerId: new ObjectId(userId)
        });
        if (!teacher) return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });

        await db.collection('teachers').updateOne({ _id: new ObjectId(teacherId) }, { $set: { lessons: [] } });
        res.json({ success: true, message: 'Darslar o\'chirildi!' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

app.get('/api/teacherlessons', authAdminCustomer, async (req, res) => {
    try {
        const { teacherId } = req.query;
        const userId = req.userId;
        const db = getDB();

        if (!teacherId) return res.status(400).json({ success: false, message: 'Teacher ID majburiy!' });
        if (!ObjectId.isValid(teacherId)) return res.status(400).json({ success: false, message: 'ID xato!' });

        const teacher = await db.collection('teachers').findOne({
            _id: new ObjectId(teacherId),
            adminCustomerId: new ObjectId(userId)
        });
        if (!teacher) return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });

        res.json({ success: true, data: teacher.lessons || [] });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

app.post('/api/teacherlessons', authAdminCustomer, async (req, res) => {
    try {
        const { teacherId, day, startTime, endTime, subject, group } = req.body;
        const userId = req.userId;
        const db = getDB();

        if (!teacherId || !day || !startTime || !endTime) {
            return res.status(400).json({ success: false, message: 'Barcha maydonlar majburiy!' });
        }

        if (!ObjectId.isValid(teacherId)) return res.status(400).json({ success: false, message: 'ID xato!' });

        const teacher = await db.collection('teachers').findOne({
            _id: new ObjectId(teacherId),
            adminCustomerId: new ObjectId(userId)
        });
        if (!teacher) return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });

        const newLesson = { day, startTime, endTime, subject: subject || '', group: group || '' };
        await db.collection('teachers').updateOne({ _id: new ObjectId(teacherId) }, { $push: { lessons: newLesson } });

        res.status(201).json({ success: true, message: 'Dars qo\'shildi!', data: newLesson });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

app.delete('/api/teacherlessons/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const { teacherId, index } = req.query;
        const userId = req.userId;
        const db = getDB();

        if (!teacherId || index === undefined) {
            return res.status(400).json({ success: false, message: 'Teacher ID va index majburiy!' });
        }

        if (!ObjectId.isValid(teacherId)) return res.status(400).json({ success: false, message: 'ID xato!' });

        const teacher = await db.collection('teachers').findOne({
            _id: new ObjectId(teacherId),
            adminCustomerId: new ObjectId(userId)
        });
        if (!teacher) return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });

        const lessons = teacher.lessons || [];
        const lessonIndex = parseInt(index);

        if (lessonIndex < 0 || lessonIndex >= lessons.length) {
            return res.status(404).json({ success: false, message: 'Dars topilmadi!' });
        }

        lessons.splice(lessonIndex, 1);
        await db.collection('teachers').updateOne({ _id: new ObjectId(teacherId) }, { $set: { lessons: lessons } });

        res.json({ success: true, message: 'Dars o\'chirildi!' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// ⭐⭐⭐ STUDENT ROUTES ⭐⭐⭐
// ============================================================

// ⭐ BARCHA O'QUVCHILARNI OLISH
app.get('/api/students', authAdminCustomer, async (req, res) => {
    try {
        const { search, teacherId, status, group } = req.query;
        const userId = req.userId;
        const db = getDB();

        const teachers = await db.collection('teachers').find({ adminCustomerId: new ObjectId(userId) }).toArray();
        const teacherIds = teachers.map(t => t._id);

        const query = { teacherId: { $in: teacherIds } };
        if (teacherId && teacherId !== 'all') query.teacherId = new ObjectId(teacherId);
        if (status && status !== 'all') query.status = status;
        if (group && group !== 'all') query.group = group;
        if (search) {
            query.$or = [
                { fullName: { $regex: search, $options: 'i' } },
                { email: { $regex: search, $options: 'i' } }
            ];
        }

        const students = await db.collection('students').find(query).sort({ createdAt: -1 }).toArray();

        for (const student of students) {
            const teacher = await db.collection('teachers').findOne({ _id: student.teacherId });
            student.teacherName = teacher?.fullName || 'Noma\'lum';

            const payments = await db.collection('payments').find({
                studentId: student._id,
                status: 'paid'
            }).toArray();
            student.totalPaid = payments.reduce((sum, p) => sum + (p.amount || 0), 0);

            const monthlyPayment = student.monthlyPayment || 0;
            student.remaining = Math.max(0, monthlyPayment - student.totalPaid);
            student.dailyPayment = Math.round(monthlyPayment / 30);
            student.yearlyPayment = monthlyPayment * 12;
        }

        res.json({ success: true, count: students.length, data: students });
    } catch (error) {
        console.error('❌ Students get:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ⭐ BITTA O'QUVCHINI OLISH
app.get('/api/students/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const db = getDB();

        if (!ObjectId.isValid(id)) {
            return res.status(400).json({ success: false, message: 'Noto\'g\'ri ID!' });
        }

        const student = await db.collection('students').findOne({ _id: new ObjectId(id) });
        if (!student) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        const teacher = await db.collection('teachers').findOne({
            _id: student.teacherId,
            adminCustomerId: new ObjectId(userId)
        });
        if (!teacher) return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });

        const payments = await db.collection('payments').find({
            studentId: student._id,
            status: 'paid'
        }).toArray();
        student.totalPaid = payments.reduce((sum, p) => sum + (p.amount || 0), 0);

        const monthlyPayment = student.monthlyPayment || 0;
        student.remaining = Math.max(0, monthlyPayment - student.totalPaid);
        student.dailyPayment = Math.round(monthlyPayment / 30);
        student.yearlyPayment = monthlyPayment * 12;

        delete student.password;

        res.json({ success: true, data: student });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ⭐ YANGI O'QUVCHI YARATISH
app.post('/api/students', authAdminCustomer, async (req, res) => {
    try {
        const { fullName, email, phone, password, birthDate, teacherId, group, monthlyPayment, workingHours } = req.body;
        const userId = req.userId;
        const db = getDB();

        if (!fullName || !teacherId || !password) {
            return res.status(400).json({ success: false, message: 'F.I.SH, Teacher va Parol majburiy!' });
        }

        const teacher = await db.collection('teachers').findOne({
            _id: new ObjectId(teacherId),
            adminCustomerId: new ObjectId(userId)
        });
        if (!teacher) return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });

        if (email && email.trim() !== '') {
            const existingStudent = await db.collection('students').findOne({
                email: email.toLowerCase().trim(),
                adminCustomerId: new ObjectId(userId)
            });
            if (existingStudent) {
                return res.status(400).json({ success: false, message: 'Bu email sizda allaqachon mavjud!' });
            }
        }

        const hashedPassword = await bcrypt.hash(password, 10);

        const student = {
            fullName: fullName.trim(),
            email: email?.toLowerCase().trim() || '',
            phone: phone || '',
            password: hashedPassword,
            birthDate: birthDate || null,
            teacherId: new ObjectId(teacherId),
            adminCustomerId: new ObjectId(userId),
            group: group || 'A',
            totalXP: 0,
            monthlyPayment: monthlyPayment || 0,
            workingHours: workingHours || '0:00',
            status: 'active',
            createdAt: new Date(),
            updatedAt: new Date()
        };

        const result = await db.collection('students').insertOne(student);
        delete student.password;

        await db.collection('teachers').updateOne(
            { _id: new ObjectId(teacherId) },
            { $push: { students: result.insertedId } }
        );

        res.status(201).json({
            success: true,
            message: 'O\'quvchi yaratildi!',
            data: { ...student, _id: result.insertedId }
        });
    } catch (error) {
        if (error.code === 11000) {
            return res.status(400).json({ success: false, message: 'Bu email sizda allaqachon mavjud!' });
        }
        console.error('❌ Student create:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ⭐ O'QUVCHINI YANGILASH
app.put('/api/students/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const { fullName, email, phone, birthDate, group, monthlyPayment, status, workingHours } = req.body;
        const db = getDB();

        if (!ObjectId.isValid(id)) return res.status(400).json({ success: false, message: 'Noto\'g\'ri ID!' });

        const student = await db.collection('students').findOne({ _id: new ObjectId(id) });
        if (!student) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        const teacher = await db.collection('teachers').findOne({
            _id: student.teacherId,
            adminCustomerId: new ObjectId(userId)
        });
        if (!teacher) return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });

        if (email && email.toLowerCase().trim() !== student.email) {
            const existing = await db.collection('students').findOne({
                email: email.toLowerCase().trim(),
                adminCustomerId: new ObjectId(userId),
                _id: { $ne: new ObjectId(id) }
            });
            if (existing) {
                return res.status(400).json({ success: false, message: 'Bu email sizda boshqa o\'quvchida mavjud!' });
            }
        }

        const updateData = {
            fullName: fullName?.trim() || student.fullName,
            email: email?.toLowerCase().trim() || student.email,
            phone: phone || student.phone || '',
            birthDate: birthDate || student.birthDate || null,
            group: group || student.group || 'A',
            monthlyPayment: monthlyPayment !== undefined ? monthlyPayment : (student.monthlyPayment || 0),
            status: status || student.status,
            workingHours: workingHours || student.workingHours || '0:00',
            updatedAt: new Date()
        };

        await db.collection('students').updateOne({ _id: new ObjectId(id) }, { $set: updateData });
        const updatedStudent = await db.collection('students').findOne({ _id: new ObjectId(id) });
        delete updatedStudent.password;

        res.json({ success: true, message: 'Yangilandi!', data: updatedStudent });
    } catch (error) {
        if (error.code === 11000) {
            return res.status(400).json({ success: false, message: 'Bu email sizda mavjud!' });
        }
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ⭐ O'QUVCHINI O'CHIRISH (darslarni ham o'chiradi)
app.delete('/api/students/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const db = getDB();

        if (!ObjectId.isValid(id)) return res.status(400).json({ success: false, message: 'Noto\'g\'ri ID!' });

        const student = await db.collection('students').findOne({ _id: new ObjectId(id) });
        if (!student) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        const teacher = await db.collection('teachers').findOne({
            _id: student.teacherId,
            adminCustomerId: new ObjectId(userId)
        });
        if (!teacher) return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });

        // ⭐ Student darslarini o'chirish
        await db.collection('studentlessons').deleteMany({ studentId: new ObjectId(id) });

        // ⭐ Studentni o'chirish
        await db.collection('students').deleteOne({ _id: new ObjectId(id) });

        // ⭐ Teacher'dan studentni olib tashlash
        await db.collection('teachers').updateOne(
            { _id: student.teacherId },
            { $pull: { students: new ObjectId(id) } }
        );

        res.json({ success: true, message: 'O\'quvchi va uning darslari o\'chirildi!' });
    } catch (error) {
        console.error('❌ Student delete:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// ⭐ STUDENT LESSONS ROUTES (DARS JADVALI) ⭐ YANGI
// ============================================================

// ⭐ STUDENT BO'YICHA BARCHA DARSLARNI OLISH
app.get('/api/studentlessons', authAdminCustomer, async (req, res) => {
    try {
        const { studentId } = req.query;
        const userId = req.userId;
        const db = getDB();

        if (!studentId) {
            return res.status(400).json({ success: false, message: 'Student ID majburiy!' });
        }
        if (!ObjectId.isValid(studentId)) {
            return res.status(400).json({ success: false, message: 'ID xato!' });
        }

        const student = await db.collection('students').findOne({ _id: new ObjectId(studentId) });
        if (!student) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        const teacher = await db.collection('teachers').findOne({
            _id: student.teacherId,
            adminCustomerId: new ObjectId(userId)
        });
        if (!teacher) return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });

        const lessons = await db.collection('studentlessons')
            .find({ studentId: new ObjectId(studentId) })
            .sort({ day: 1, startTime: 1 })
            .toArray();

        res.json({ success: true, count: lessons.length, data: lessons });
    } catch (error) {
        console.error('❌ StudentLessons get:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ⭐ YANGI DARS QO'SHISH
app.post('/api/studentlessons', authAdminCustomer, async (req, res) => {
    try {
        const { studentId, day, startTime, endTime, subject } = req.body;
        const userId = req.userId;
        const db = getDB();

        if (!studentId || !day || !startTime || !endTime || !subject) {
            return res.status(400).json({ success: false, message: 'Barcha maydonlar majburiy!' });
        }

        if (!ObjectId.isValid(studentId)) {
            return res.status(400).json({ success: false, message: 'ID xato!' });
        }

        const student = await db.collection('students').findOne({ _id: new ObjectId(studentId) });
        if (!student) return res.status(404).json({ success: false, message: 'Student topilmadi!' });

        const teacher = await db.collection('teachers').findOne({
            _id: student.teacherId,
            adminCustomerId: new ObjectId(userId)
        });
        if (!teacher) return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });

        const newLesson = {
            studentId: new ObjectId(studentId),
            teacherId: student.teacherId,
            adminCustomerId: new ObjectId(userId),
            day,
            startTime,
            endTime,
            subject: subject.trim(),
            createdAt: new Date(),
            updatedAt: new Date()
        };

        const result = await db.collection('studentlessons').insertOne(newLesson);
        newLesson._id = result.insertedId;

        res.status(201).json({ success: true, message: 'Dars qo\'shildi!', data: newLesson });
    } catch (error) {
        console.error('❌ StudentLesson create:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ⭐ DARSNI O'CHIRISH (bitta)
app.delete('/api/studentlessons/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const db = getDB();

        if (!ObjectId.isValid(id)) {
            return res.status(400).json({ success: false, message: 'ID xato!' });
        }

        const lesson = await db.collection('studentlessons').findOne({ _id: new ObjectId(id) });
        if (!lesson) return res.status(404).json({ success: false, message: 'Dars topilmadi!' });

        const teacher = await db.collection('teachers').findOne({
            _id: lesson.teacherId,
            adminCustomerId: new ObjectId(userId)
        });
        if (!teacher) return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });

        await db.collection('studentlessons').deleteOne({ _id: new ObjectId(id) });

        res.json({ success: true, message: 'Dars o\'chirildi!' });
    } catch (error) {
        console.error('❌ StudentLesson delete:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ⭐ STUDENT BO'YICHA BARCHA DARSLARNI O'CHIRISH
app.delete('/api/studentlessons/student/:studentId', authAdminCustomer, async (req, res) => {
    try {
        const { studentId } = req.params;
        const userId = req.userId;
        const db = getDB();

        if (!ObjectId.isValid(studentId)) {
            return res.status(400).json({ success: false, message: 'ID xato!' });
        }

        const student = await db.collection('students').findOne({ _id: new ObjectId(studentId) });
        if (!student) return res.status(404).json({ success: false, message: 'Student topilmadi!' });

        const teacher = await db.collection('teachers').findOne({
            _id: student.teacherId,
            adminCustomerId: new ObjectId(userId)
        });
        if (!teacher) return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });

        const result = await db.collection('studentlessons').deleteMany({
            studentId: new ObjectId(studentId)
        });

        res.json({ success: true, message: `${result.deletedCount} ta dars o'chirildi!` });
    } catch (error) {
        console.error('❌ StudentLessons delete all:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// ⭐ ATTENDANCE ROUTES
// ============================================================
app.get('/api/attendances', authAdminCustomer, async (req, res) => {
    try {
        const { date, studentId, type, dateFrom, dateTo } = req.query;
        const userId = req.userId;
        const db = getDB();

        let query = {};
        const teachers = await db.collection('teachers').find({ adminCustomerId: new ObjectId(userId) }).toArray();
        const teacherIds = teachers.map(t => t._id);

        if (type === 'teacher') {
            const teacher = await db.collection('teachers').findOne({
                _id: new ObjectId(studentId),
                adminCustomerId: new ObjectId(userId)
            });
            if (!teacher) return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });
            query = { teacherId: new ObjectId(studentId), type: 'teacher' };
        } else if (type === 'student') {
            const student = await db.collection('students').findOne({ _id: new ObjectId(studentId) });
            if (!student) return res.status(404).json({ success: false, message: 'Topilmadi!' });
            const teacher = await db.collection('teachers').findOne({
                _id: student.teacherId,
                adminCustomerId: new ObjectId(userId)
            });
            if (!teacher) return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });
            query = { studentId: new ObjectId(studentId), type: 'student' };
        } else {
            query = { teacherId: { $in: teacherIds } };
        }

        if (date) query.date = date;
        if (dateFrom) query.date = { $gte: dateFrom };
        if (dateTo) {
            if (query.date) query.date.$lte = dateTo;
            else query.date = { $lte: dateTo };
        }

        const attendances = await db.collection('attendances').find(query).sort({ date: -1 }).toArray();

        for (const att of attendances) {
            if (att.teacherId) {
                const teacher = await db.collection('teachers').findOne({ _id: att.teacherId });
                if (teacher) att.teacherName = teacher.fullName;
            }
            if (att.studentId) {
                const student = await db.collection('students').findOne({ _id: att.studentId });
                if (student) att.studentName = student.fullName;
            }
        }

        res.json({ success: true, count: attendances.length, data: attendances });
    } catch (error) {
        console.error('❌ Attendance get:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

app.post('/api/attendances', authAdminCustomer, async (req, res) => {
    try {
        const { studentId, date, attendance, type, reason } = req.body;
        const userId = req.userId;
        const db = getDB();

        if (!studentId || !date || !attendance) {
            return res.status(400).json({ success: false, message: 'Majburiy maydonlar!' });
        }

        if (!ObjectId.isValid(studentId)) {
            return res.status(400).json({ success: false, message: 'ID xato!' });
        }

        let teacherId, studentObjectId;

        if (type === 'teacher') {
            const teacher = await db.collection('teachers').findOne({
                _id: new ObjectId(studentId),
                adminCustomerId: new ObjectId(userId)
            });
            if (!teacher) return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });
            teacherId = new ObjectId(studentId);
            studentObjectId = new ObjectId(studentId);
        } else if (type === 'student') {
            return res.status(403).json({ success: false, message: 'Faqat teacher!' });
        } else {
            return res.status(400).json({ success: false, message: 'Noto\'g\'ri type!' });
        }

        if (attendance === 'absent_reason' && (!reason || reason.trim() === '')) {
            return res.status(400).json({ success: false, message: 'Sabab yozilishi kerak!' });
        }

        const attendanceData = {
            studentId: studentObjectId,
            teacherId: teacherId,
            date: date,
            attendance: attendance,
            type: type || 'teacher',
            reason: (attendance === 'absent_reason' && reason) ? reason.trim() : '',
            updatedAt: new Date()
        };

        await db.collection('attendances').updateOne(
            { studentId: studentObjectId, date: date, type: type },
            { $set: attendanceData },
            { upsert: true }
        );

        res.json({ success: true, message: 'Davomat saqlandi!', data: attendanceData });
    } catch (error) {
        console.error('❌ Attendance create:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// ⭐ PAYMENT ROUTES
// ============================================================
app.get('/api/payments', authAdminCustomer, async (req, res) => {
    try {
        const { search, status } = req.query;
        const userId = req.userId;
        const db = getDB();

        const teachers = await db.collection('teachers').find({ adminCustomerId: new ObjectId(userId) }).toArray();
        const teacherIds = teachers.map(t => t._id);

        const students = await db.collection('students').find({ teacherId: { $in: teacherIds } }).toArray();
        const studentIds = students.map(s => s._id);

        const query = {
            $or: [
                { studentId: { $in: studentIds } },
                { teacherId: { $in: teacherIds } }
            ]
        };
        if (status && status !== 'all') query.status = status;
        if (req.query.paymentType && req.query.paymentType !== 'all') {
            query.paymentType = req.query.paymentType;
        }

        let payments = await db.collection('payments').find(query).sort({ createdAt: -1 }).toArray();

        for (const payment of payments) {
            const student = await db.collection('students').findOne({ _id: payment.studentId });
            if (student) {
                payment.studentName = student.fullName;
                const teacher = await db.collection('teachers').findOne({ _id: student.teacherId });
                payment.teacherName = teacher?.fullName || 'Noma\'lum';
            } else if (payment.teacherId) {
                const teacher = await db.collection('teachers').findOne({ _id: payment.teacherId });
                payment.teacherName = teacher?.fullName || 'Noma\'lum';
            }
        }

        if (search) {
            payments = payments.filter(p =>
                p.studentName?.toLowerCase().includes(search.toLowerCase()) ||
                p.teacherName?.toLowerCase().includes(search.toLowerCase())
            );
        }

        res.json({ success: true, count: payments.length, data: payments });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

app.post('/api/payments', authAdminCustomer, async (req, res) => {
    try {
        const { studentId, teacherId, amount, month, status, paymentType, paymentMethod } = req.body;
        const userId = req.userId;
        const db = getDB();

        if (!teacherId || !amount || !month) {
            return res.status(400).json({ success: false, message: 'Barcha maydonlar majburiy!' });
        }

        if ((paymentType || 'student_fee') === 'student_fee' && !studentId) {
            return res.status(400).json({ success: false, message: 'O\'quvchi tanlanishi kerak!' });
        }

        const teacher = await db.collection('teachers').findOne({
            _id: new ObjectId(teacherId),
            adminCustomerId: new ObjectId(userId)
        });
        if (!teacher) return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });

        const payment = {
            studentId: paymentType === 'teacher_salary' ? null : new ObjectId(studentId),
            teacherId: new ObjectId(teacherId),
            amount: parseFloat(amount),
            month: month,
            status: status || 'unpaid',
            paymentType: paymentType || 'student_fee',
            paymentMethod: paymentMethod || 'cash',
            createdAt: new Date(),
            updatedAt: new Date()
        };

        const result = await db.collection('payments').insertOne(payment);
        res.status(201).json({ success: true, message: 'To\'lov yaratildi!', data: { ...payment, _id: result.insertedId } });
    } catch (error) {
        console.error('❌ Payment create:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

app.put('/api/payments/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const { status } = req.body;
        const userId = req.userId;
        const db = getDB();

        if (!ObjectId.isValid(id)) return res.status(400).json({ success: false, message: 'ID xato!' });

        const payment = await db.collection('payments').findOne({ _id: new ObjectId(id) });
        if (!payment) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        const teacher = await db.collection('teachers').findOne({
            _id: payment.teacherId,
            adminCustomerId: new ObjectId(userId)
        });
        if (!teacher) return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });

        await db.collection('payments').updateOne(
            { _id: new ObjectId(id) },
            { $set: { status: status, updatedAt: new Date() } }
        );

        const updatedPayment = await db.collection('payments').findOne({ _id: new ObjectId(id) });
        res.json({ success: true, message: 'Yangilandi!', data: updatedPayment });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

app.delete('/api/payments/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const db = getDB();

        if (!ObjectId.isValid(id)) return res.status(400).json({ success: false, message: 'ID xato!' });

        const payment = await db.collection('payments').findOne({ _id: new ObjectId(id) });
        if (!payment) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        const teacher = await db.collection('teachers').findOne({
            _id: payment.teacherId,
            adminCustomerId: new ObjectId(userId)
        });
        if (!teacher) return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });

        await db.collection('payments').deleteOne({ _id: new ObjectId(id) });
        res.json({ success: true, message: 'O\'chirildi!' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// ⭐ SUBJECT ROUTES (FANLAR)
// ============================================================
app.get('/api/subjects', authAdminCustomer, async (req, res) => {
    try {
        const userId = req.userId;
        const db = getDB();

        const subjects = await db.collection('subjects')
            .find({ adminCustomerId: new ObjectId(userId) })
            .sort({ createdAt: -1 })
            .toArray();

        for (const subject of subjects) {
            if (subject.teacherId) {
                const teacher = await db.collection('teachers').findOne({ _id: subject.teacherId });
                subject.teacherName = teacher?.fullName || 'Noma\'lum';
            }
        }

        res.json({ success: true, count: subjects.length, data: subjects });
    } catch (error) {
        console.error('❌ Subjects get:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

app.post('/api/subjects', authAdminCustomer, async (req, res) => {
    try {
        const { name, teacherId, price, group } = req.body;
        const userId = req.userId;
        const db = getDB();

        if (!name || !teacherId) {
            return res.status(400).json({ success: false, message: 'Fan nomi va o\'qituvchi majburiy!' });
        }

        const teacher = await db.collection('teachers').findOne({
            _id: new ObjectId(teacherId),
            adminCustomerId: new ObjectId(userId)
        });
        if (!teacher) return res.status(403).json({ success: false, message: 'Topilmadi!' });

        const subject = {
            name: name.trim(),
            teacherId: new ObjectId(teacherId),
            price: parseInt(price) || 0,
            group: group || 'A',
            adminCustomerId: new ObjectId(userId),
            status: 'active',
            createdAt: new Date(),
            updatedAt: new Date()
        };

        const result = await db.collection('subjects').insertOne(subject);
        res.status(201).json({ success: true, message: 'Fan yaratildi!', data: { ...subject, _id: result.insertedId } });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

app.put('/api/subjects/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const { name, teacherId, price, group, status } = req.body;
        const userId = req.userId;
        const db = getDB();

        if (!ObjectId.isValid(id)) return res.status(400).json({ success: false, message: 'ID xato!' });

        const subject = await db.collection('subjects').findOne({
            _id: new ObjectId(id),
            adminCustomerId: new ObjectId(userId)
        });
        if (!subject) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        const updateData = {
            name: name?.trim() || subject.name,
            teacherId: teacherId ? new ObjectId(teacherId) : subject.teacherId,
            price: price || subject.price || 0,
            group: group || subject.group || 'A',
            status: status || subject.status,
            updatedAt: new Date()
        };

        await db.collection('subjects').updateOne({ _id: new ObjectId(id) }, { $set: updateData });
        const updatedSubject = await db.collection('subjects').findOne({ _id: new ObjectId(id) });

        res.json({ success: true, message: 'Yangilandi!', data: updatedSubject });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

app.delete('/api/subjects/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const db = getDB();

        if (!ObjectId.isValid(id)) return res.status(400).json({ success: false, message: 'ID xato!' });

        const subject = await db.collection('subjects').findOne({
            _id: new ObjectId(id),
            adminCustomerId: new ObjectId(userId)
        });
        if (!subject) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        await db.collection('subjects').deleteOne({ _id: new ObjectId(id) });
        res.json({ success: true, message: 'O\'chirildi!' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// ⭐ NOTIFICATIONS ROUTES
// ============================================================
app.get('/api/notifications', authAdminCustomer, async (req, res) => {
    try {
        const db = getDB();
        const user = req.user;
        const now = new Date();

        await db.collection('notifications').deleteMany({
            $or: [{ expiresAt: { $lt: now } }, { isActive: false }]
        });

        const query = {
            $or: [
                { recipientId: user._id },
                { recipientId: null, recipientRole: 'all' },
                { recipientId: null, recipientRole: user.role }
            ],
            isActive: true,
            expiresAt: { $gt: now }
        };

        const notifications = await db.collection('notifications').find(query).sort({ createdAt: -1 }).limit(100).toArray();

        const formatted = notifications.map(n => ({
            ...n,
            recipientId: n.recipientId ? n.recipientId.toString() : null,
            _id: n._id.toString(),
            sentBy: n.sentBy ? n.sentBy.toString() : null
        }));

        res.json({ success: true, data: formatted, count: formatted.length });
    } catch (error) {
        console.error('❌ Notifications get:', error);
        res.status(500).json({ success: false, message: 'Xatolik!' });
    }
});

app.post('/api/notifications/:id/read', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const db = getDB();
        const user = req.user;

        if (!ObjectId.isValid(id)) return res.status(400).json({ success: false, message: 'ID xato!' });

        const notification = await db.collection('notifications').findOne({ _id: new ObjectId(id) });
        if (!notification) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        if (notification.recipientId && notification.recipientId.toString() !== user._id.toString()) {
            return res.status(403).json({ success: false, message: 'Ruxsat yo\'q!' });
        }

        await db.collection('notifications').updateOne(
            { _id: new ObjectId(id) },
            { $set: { isRead: true, updatedAt: new Date() } }
        );

        res.json({ success: true, message: 'Belgilandi' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Xatolik!' });
    }
});

app.post('/api/notifications/mark-all-read', authAdminCustomer, async (req, res) => {
    try {
        const db = getDB();
        const userId = req.userId;

        const result = await db.collection('notifications').updateMany(
            { recipientId: new ObjectId(userId), isRead: false, isActive: true },
            { $set: { isRead: true, updatedAt: new Date() } }
        );

        res.json({ success: true, message: `${result.modifiedCount} ta belgilandi` });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Xatolik!' });
    }
});

// ============================================================
// ⭐ STAFF ROUTES
// ============================================================
app.get('/api/staff', authAdminCustomer, async (req, res) => {
    try {
        const userId = req.userId;
        const { search, position, status } = req.query;
        const db = getDB();

        const query = { adminCustomerId: new ObjectId(userId) };
        if (position && position !== 'all') query.position = position;
        if (status && status !== 'all') query.status = status;
        if (search) {
            query.$or = [
                { fullName: { $regex: search, $options: 'i' } },
                { position: { $regex: search, $options: 'i' } },
                { phone: { $regex: search, $options: 'i' } }
            ];
        }

        const staff = await db.collection('staff').find(query).sort({ createdAt: -1 }).toArray();
        res.json({ success: true, count: staff.length, data: staff });
    } catch (error) {
        console.error('❌ Staff get:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

app.get('/api/staff/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const db = getDB();

        if (!ObjectId.isValid(id)) return res.status(400).json({ success: false, message: 'ID xato!' });

        const staff = await db.collection('staff').findOne({
            _id: new ObjectId(id),
            adminCustomerId: new ObjectId(userId)
        });
        if (!staff) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        res.json({ success: true, data: staff });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

app.post('/api/staff', authAdminCustomer, async (req, res) => {
    try {
        const userId = req.userId;
        const { fullName, position, phone, salary, status, gender, birthDate, description, workDays } = req.body;
        const db = getDB();

        if (!fullName || !position || !salary) {
            return res.status(400).json({ success: false, message: 'F.I.SH, Lavozim va Maosh majburiy!' });
        }

        if (salary <= 0) {
            return res.status(400).json({ success: false, message: 'Maosh 0 dan katta bo\'lishi kerak!' });
        }

        const staff = {
            fullName: fullName.trim(),
            position: position,
            phone: phone || '',
            salary: parseInt(salary),
            status: status || 'active',
            gender: gender || '',
            birthDate: birthDate || null,
            description: description || '',
            workDays: workDays || [],
            adminCustomerId: new ObjectId(userId),
            paidAmount: 0,
            lastPayment: null,
            createdAt: new Date(),
            updatedAt: new Date()
        };

        const result = await db.collection('staff').insertOne(staff);
        res.status(201).json({ success: true, message: 'Xodim qo\'shildi!', data: { ...staff, _id: result.insertedId } });
    } catch (error) {
        console.error('❌ Staff create:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

app.put('/api/staff/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const { fullName, position, phone, salary, status, gender, birthDate, description, workDays, paidAmount, lastPayment } = req.body;
        const db = getDB();

        if (!ObjectId.isValid(id)) return res.status(400).json({ success: false, message: 'ID xato!' });

        const existing = await db.collection('staff').findOne({
            _id: new ObjectId(id),
            adminCustomerId: new ObjectId(userId)
        });
        if (!existing) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        const updateData = {
            fullName: fullName?.trim() || existing.fullName,
            position: position || existing.position,
            phone: phone || existing.phone || '',
            salary: salary ? parseInt(salary) : existing.salary,
            status: status || existing.status,
            gender: gender !== undefined ? gender : existing.gender || '',
            birthDate: birthDate !== undefined ? birthDate : existing.birthDate || null,
            description: description !== undefined ? description : existing.description || '',
            workDays: workDays !== undefined ? workDays : existing.workDays || [],
            updatedAt: new Date()
        };

        if (paidAmount !== undefined) updateData.paidAmount = parseInt(paidAmount);
        if (lastPayment !== undefined) updateData.lastPayment = lastPayment ? new Date(lastPayment) : null;

        await db.collection('staff').updateOne({ _id: new ObjectId(id) }, { $set: updateData });
        const updated = await db.collection('staff').findOne({ _id: new ObjectId(id) });

        res.json({ success: true, message: 'Yangilandi!', data: updated });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

app.delete('/api/staff/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const db = getDB();

        if (!ObjectId.isValid(id)) return res.status(400).json({ success: false, message: 'ID xato!' });

        const existing = await db.collection('staff').findOne({
            _id: new ObjectId(id),
            adminCustomerId: new ObjectId(userId)
        });
        if (!existing) return res.status(404).json({ success: false, message: 'Topilmadi!' });

        await db.collection('staff').deleteOne({ _id: new ObjectId(id) });
        res.json({ success: true, message: 'O\'chirildi!' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// ⭐ MIGRATION ENDPOINTS
// ============================================================
app.post('/api/admin/migrate-students', authAdminCustomer, async (req, res) => {
    try {
        const db = getDB();
        const students = await db.collection('students').find({}).toArray();
        let updated = 0;
        let errors = [];

        for (const student of students) {
            if (!student.adminCustomerId && student.teacherId) {
                try {
                    const teacher = await db.collection('teachers').findOne({ _id: student.teacherId });
                    if (teacher && teacher.adminCustomerId) {
                        await db.collection('students').updateOne(
                            { _id: student._id },
                            { $set: { adminCustomerId: teacher.adminCustomerId } }
                        );
                        updated++;
                    }
                } catch (err) {
                    errors.push(student._id.toString());
                }
            }
        }

        res.json({ success: true, message: `${updated} ta student yangilandi!`, errors: errors });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

app.delete('/api/admin/clear-teacher-payments', authAdminCustomer, async (req, res) => {
    try {
        const db = getDB();
        const result = await db.collection('payments').deleteMany({ paymentType: 'teacher_salary' });
        res.json({ success: true, message: `${result.deletedCount} ta to'lov o'chirildi!` });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// ============================================================
// YORDAMCHI FUNKSIYALAR
// ============================================================
function getDeviceType(userAgent) {
    if (!userAgent) return 'Noma\'lum';
    const ua = userAgent.toLowerCase();
    if (ua.includes('mobile') || ua.includes('android') || ua.includes('iphone') || ua.includes('ipad')) return '📱 Mobil qurilma';
    if (ua.includes('windows') || ua.includes('mac') || ua.includes('linux')) return '💻 Kompyuter';
    return '🖥️ Noma\'lum';
}

function getBrowser(userAgent) {
    if (!userAgent) return 'Noma\'lum';
    const ua = userAgent.toLowerCase();
    if (ua.includes('chrome') && !ua.includes('edg')) return 'Chrome';
    if (ua.includes('edg')) return 'Edge';
    if (ua.includes('firefox')) return 'Firefox';
    if (ua.includes('safari') && !ua.includes('chrome')) return 'Safari';
    if (ua.includes('opera')) return 'Opera';
    return 'Noma\'lum';
}

function getSystemVersion(userAgent) {
    if (!userAgent) return 'Noma\'lum';
    const ua = userAgent.toLowerCase();
    if (ua.includes('windows')) {
        const match = ua.match(/windows nt (\d+\.\d+)/);
        if (match) {
            const versions = { '10.0': 'Windows 10/11', '6.3': 'Windows 8.1', '6.2': 'Windows 8', '6.1': 'Windows 7' };
            return versions[match[1]] || 'Windows';
        }
        return 'Windows';
    }
    if (ua.includes('mac')) return 'macOS';
    if (ua.includes('linux')) return 'Linux';
    if (ua.includes('android')) return 'Android';
    if (ua.includes('iphone') || ua.includes('ipad')) return 'iOS';
    return 'Noma\'lum';
}

function getMacAddress(ip) {
    const hash = ip.split('.').map(n => parseInt(n).toString(16).padStart(2, '0')).join('');
    return 'XX:' + hash.substring(0, 2) + ':' + hash.substring(2, 4) + ':' + hash.substring(4, 6) + ':XX:XX';
}

// ============================================================
// 404 & ERROR
// ============================================================
app.use((req, res) => {
    res.status(404).json({ success: false, message: 'Route topilmadi!' });
});

app.use((err, req, res, next) => {
    console.error('❌ Xatolik:', err);
    res.status(500).json({ success: false, message: 'Server xatosi!' });
});

// ============================================================
// START SERVER
// ============================================================
async function startServer() {
    try {
        await connectDB();

        app.listen(PORT, '0.0.0.0', () => {
            console.log(`\n🚀 Server http://localhost:${PORT} da ishga tushdi`);
            console.log(`\n═══════════════════════════════════════════════`);
            console.log('  🔑 LOGIN MA\'LUMOTLARI');
            console.log('  📧 Email: customer@example.com');
            console.log('  🔑 Parol: 123456');
            console.log('  👤 Rol: Admin Customer');
            console.log('  💾 Database: MongoDB Atlas (Eduadmin)');
            console.log('  ⏰ JWT: Cheksiz (9999 kun)');
            console.log('  ⏱️  Subscription checker: har 120 sekund');
            console.log('  📊 Dashboard stats: ✅');
            console.log('  👥 Staff: ✅');
            console.log('  👨‍🏫 Teachers: ✅');
            console.log('  👨‍🎓 Students: ✅');
            console.log('  📅 Student Lessons: ✅ YANGI');
            console.log('  💰 Payments: ✅');
            console.log('  📚 Subjects: ✅');
            console.log('  📅 Attendance: ✅');
            console.log('  🔔 Notifications: ✅');
            console.log('  📞 Yordam: +998 94 022 44 92');
            console.log('═══════════════════════════════════════════════\n');
        });
    } catch (error) {
        console.error('❌ Server ishga tushmadi:', error.message);
        process.exit(1);
    }
}

process.on('SIGINT', async () => {
    console.log('\n⏹️ Server to\'xtatilmoqda...');
    stopSubscriptionChecker();
    if (client) {
        await client.close();
        console.log('🔒 MongoDB ulanish yopildi');
    }
    process.exit(0);
});

startServer();
