// ============================================================
// TEACHER STAFF ATTENDANCE ROUTES (/api/attendance/teacher-staff/*) - SUPABASE VERSIYA
// ⭐ O'qituvchi va xodimlar davomatini yuborish/ochish
// ============================================================

const ex = require('ex' + 'press');
const router = ex.Router();
const crypto = require('crypto');
const { supabase } = require('../config/supabase');
const { authAdminCustomer } = require('../middleware/auth');
const telegramBot = require('../telegram-bot');
const { resolveGroupBot, GROUP_BOT_ERROR } = require('../utils/groupBot');
const { decryptToken } = require('../utils/tokenHelpers');

// Xodimlar davomat boti (Davomat sahifasida sozlanadi,
// telegramsettings ichida staffBotToken/staffChannelId).
// Sozlangan bo'lsa xodimlar davomati shu bot orqali ketadi.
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
const { attStatusOf, attTypeOf, primeAttendanceStatusColumn } = require('../utils/safeWrite');
const { findLock, insertLock, deleteLock, lockView, lockCanEdit, resolveEditDeadline, formatDeadlineUz } = require('../utils/attendanceLocks');

function pick(obj, ...names) {
    if (!obj) return undefined;
    for (const n of names) {
        if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    }
    return undefined;
}
function rowId(row) { return pick(row, 'id', '_id'); }
async function findAdmin(id) {
    const { data } = await supabase.from('admincustomers').select('*').eq('id', String(id)).maybeSingle();
    if (!data) return null;
    return {
        ...data,
        telegramSettings: pick(data, 'telegramsettings', 'telegramSettings') || {},
        telegramsettings: pick(data, 'telegramsettings', 'telegramSettings') || {},
        schoolName: pick(data, 'schoolname', 'schoolName') || '',
        schoolname: pick(data, 'schoolname', 'schoolName') || ''
    };
}

// ============================================================
// POST /api/attendance/teacher-staff/send
// ============================================================
router.post('/send', authAdminCustomer, async (req, res) => {
    try {
        const { date, type } = req.body;
        const userId = req.userId;

        if (!date) {
            return res.status(400).json({ success: false, message: 'Sana majburiy!' });
        }

        if (!['teachers', 'staff'].includes(type)) {
            return res.status(400).json({ success: false, message: 'Type noto\'g\'ri!' });
        }

        const lockType = type === 'teachers' ? 'teachers' : 'staff';
        // ❗ TUZATILDI: attendance_locks -> attendancelocks, JS da filter
        const existingLock = await findLock(userId, date, lockType);

        if (existingLock) {
            return res.status(400).json({
                success: false,
                message: 'Bu kun allaqachon yuborilgan va muzlatilgan.',
                locked: true,
                lock: lockView(existingLock)
            });
        }

        const admin = await findAdmin(userId);

        // Xodimlar: Davomat sahifasidagi xodimlar boti sozlangan bo'lsa
        // o'sha bot, bo'lmasa Guruhlar panelidagi bot.
        // O'qituvchilar: belgilangan o'qituvchining guruh boti; bo'lmasa birinchi guruh boti.
        const staffBot = type === 'staff' ? resolveStaffBot(admin) : null;
        let teacherIds = [];
        if (type === 'teachers') {
            const { data: atts } = await supabase.from('attendances').select('*').limit(1000);
            teacherIds = [...new Set((atts || []).filter(a => String(pick(a,'admincustomerid','adminCustomerId')) === String(userId) && String(a.date).split('T')[0] === String(date).split('T')[0] && pick(a,'teacherid','teacherId')).map(a => String(pick(a,'teacherid','teacherId'))))];
        }
        const groupBot = staffBot ? null : await resolveGroupBot(supabase, userId, { teacherIds });
        if (!staffBot && !groupBot) return res.status(400).json({ success: false, message: GROUP_BOT_ERROR, action: 'setup_group_telegram' });
        const botToken = staffBot ? staffBot.token : groupBot.token;
        const channelId = staffBot ? staffBot.channelId : groupBot.channelId;
        const usedMainBot = false;

        const peopleCollection = type === 'teachers' ? 'teachers' : 'staff';
        const { data: allPeople } = await supabase.from(peopleCollection).select('*').limit(1000);
        const people = (allPeople || []).filter(p => String(pick(p, 'admincustomerid', 'adminCustomerId')) === String(userId));

        const attendanceType = type === 'teachers' ? 'teacher' : 'staff';
        const idField = type === 'teachers' ? 'teacherid' : 'staffid';
        const peopleIds = people.map(p => String(rowId(p)));
        const { data: allAtt } = await supabase.from('attendances').select('*').limit(1000);
        primeAttendanceStatusColumn(allAtt);
        const attendances = peopleIds.length ? (allAtt || []).filter(a => String(a.date).split('T')[0] === date && attTypeOf(a) === attendanceType && peopleIds.includes(String(pick(a, idField, idField === 'teacherid' ? 'teacherId' : 'staffId')))) : [];

        const peopleList = [];
        const stats = { total: 0, present: 0, reason: 0, absent: 0, notMarked: 0 };

        for (const person of people) {
            if (person.status === 'frozen' || person.status === 'inactive') {
                continue;
            }

            stats.total++;

            const att = attendances.find(a => {
                const id = type === 'teachers' ? pick(a, 'teacherid', 'teacherId') : pick(a, 'staffid', 'staffId');
                return String(id) === String(rowId(person));
            });

            if (!att) {
                stats.notMarked++;
                continue;
            }

            const attStatus = attStatusOf(att) || 'not_marked';
            if (attStatus === 'present') stats.present++;
            else if (attStatus === 'absent_reason') stats.reason++;
            else if (attStatus === 'absent') stats.absent++;

            peopleList.push({
                fullName: pick(person, 'fullname', 'fullName') || '',
                fullname: pick(person, 'fullname', 'fullName') || '',
                phone: person.phone || '',
                attendance: attStatus,
                reason: att.reason || ''
            });
        }

        if (peopleList.length === 0) {
            return res.status(400).json({ success: false, message: 'Hech kim belgilanmagan!' });
        }

        const channelResult = channelId
            ? await telegramBot.sendTeacherStaffAttendanceToChannel({
                token: botToken,
                channelId: channelId,
                date: date,
                type: type,
                people: peopleList,
                stats: stats,
                schoolName: admin.schoolName || ''
            })
            : { success: false, error: 'Kanal ID sozlanmagan (ixtiyoriy)' };

        const { data: allTg } = await supabase.from('telegramusers').select('*').limit(1000);
        const telegramUsers = (allTg || []).filter(t => String(pick(t, 'admincustomerid', 'adminCustomerId')) === String(userId) && pick(t, 'usertype', 'userType') === (type === 'teachers' ? 'teacher' : 'staff') && (pick(t, 'isactive', 'isActive') === true || pick(t, 'isactive', 'isActive') === 1));

        const personalResult = await telegramBot.sendTeacherStaffPersonalMessages({
            token: botToken,
            date: date,
            type: type,
            people: peopleList,
            schoolName: admin.schoolName || '',
            telegramUsers: telegramUsers || []
        });

        if (!channelResult.success && personalResult.sent === 0) {
            return res.status(502).json({
                success: false,
                message: 'Telegramga xabar yetib bormadi. ' + (channelId
                    ? ('Kanal xatosi: ' + (channelResult.error || 'noma\'lum') + '. Bot kanalda admin ekanligini tekshiring.')
                    : 'Kanal ID kiritilmagan va botga ulangan foydalanuvchi topilmadi. Kanal ID qo\'shing yoki foydalanuvchilar botga /start bosib telefon raqamini yuborsin.'),
                channel: { success: false, error: channelResult.error },
                personal: { sent: 0, failed: personalResult.failed, skipped: personalResult.skipped }
            });
        }

        // Lock yozish: phantom ustunlar safeWrite bilan chetlab o'tiladi;
        // xato bo'lsa javobda lockSaved:false ko'rsatiladi (telegram ketgan)
        const dl = await resolveEditDeadline({ userId, lockType, date, people });
        let lockSaved = true;
        try {
        await insertLock({
            editdeadline: dl.deadline ? dl.deadline.toISOString() : null,
            editdeadlinesource: dl.source,
            id: crypto.randomUUID(),
            admincustomerid: String(userId),
            date: date,
            locktype: lockType,
            lockedat: new Date().toISOString(),
            lockedby: String(userId),
            telegrammessageid: channelResult.success ? channelResult.messageId : null,
            telegramchatid: channelResult.success ? channelResult.chatId : null,
            personalmessages: personalResult.messages || [],
            sentat: new Date().toISOString(),
            snapshot: {
                people: peopleList,
                stats: stats
            }
        });
        } catch (lockErr) {
            lockSaved = false;
            console.error('❌ Attendance lock saqlanmadi:', lockErr.message);
        }

        res.json({
            success: true,
            message: `✅ ${type === 'teachers' ? 'O\'qituvchilar' : 'Xodimlar'} davomati yuborildi!` + (staffBot ? ' (xodimlar boti orqali)' : ' (guruh boti orqali)') + ' Tahrirlash keyingi darsgacha' + (dl.deadline ? ' (' + formatDeadlineUz(dl.deadline) + ' gacha)' : '') + ' mumkin.',
            lockSaved,
            lock: lockView({
                date: date,
                locktype: lockType,
                lockedat: new Date().toISOString(),
                sentat: new Date().toISOString(),
                editdeadline: dl.deadline ? dl.deadline.toISOString() : null,
                editdeadlinesource: dl.source
            }),
            stats: stats,
            channel: {
                success: channelResult.success,
                error: channelResult.error
            },
            personal: {
                sent: personalResult.sent,
                failed: personalResult.failed,
                total: peopleList.length
            }
        });

    } catch (error) {
        console.error('❌ Teacher/Staff send xatosi:', error);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message, error: error.message });
    }
});

// ============================================================
// POST /api/attendance/teacher-staff/unlock
// ============================================================
router.post('/unlock', authAdminCustomer, async (req, res) => {
    try {
        const { date, type } = req.body;
        const userId = req.userId;

        if (!date || !type) {
            return res.status(400).json({ success: false, message: 'Sana va type majburiy!' });
        }

        const lockType = type === 'teachers' ? 'teachers' : 'staff';

        // ❗ TUZATILDI: attendancelocks, JS da filter
        const lock = await findLock(userId, date, lockType);

        if (!lock) {
            return res.status(404).json({ success: false, message: 'Lock topilmadi!' });
        }

        if (!lockCanEdit(lock)) {
            return res.status(403).json({
                success: false,
                message: 'Keyingi dars vaqti o\'tgan. Davomat to\'liq muzlagan, endi tahrirlash mumkin emas!',
                locked: true,
                editExpired: true,
                lock: lockView(lock)
            });
        }

        const admin = await findAdmin(userId);

        // Xabar qaysi bot orqali ketgan bo'lsa o'sha bot o'chira oladi:
        // xodimlarda avval xodimlar boti, keyin guruh boti sinab ko'riladi.
        const staffBot = type === 'staff' ? resolveStaffBot(admin) : null;
        const groupBot = await resolveGroupBot(supabase, userId);
        const candidateTokens = [...new Set([
            staffBot ? staffBot.token : null,
            groupBot ? groupBot.token : null
        ].filter(Boolean))];

        let groupDeleted = false;
        let personalDeleted = 0;
        let personalFailed = 0;
        let personalAlreadyDeleted = 0;
        let personalBlocked = 0;

        for (const botToken of candidateTokens) {
            if (botToken) {
                const tgMsgId = pick(lock, 'telegrammessageid', 'telegramMessageId');
                const tgChatId = pick(lock, 'telegramchatid', 'telegramChatId');
                if (tgMsgId && tgChatId) {
                    try {
                        const deleteResult = await telegramBot.deleteMessage(
                            botToken,
                            tgChatId,
                            tgMsgId
                        );
                        if (deleteResult.success) groupDeleted = true;
                    } catch (err) {
                        console.error('Kanal xabar o\'chirish:', err.message);
                    }
                }

                const personalMsgs = pick(lock, 'personalmessages', 'personalMessages');
                if (personalMsgs && Array.isArray(personalMsgs) && personalMsgs.length > 0) {
                    const personalResult = await telegramBot.deleteMultipleMessages(
                        botToken,
                        personalMsgs
                    );
                    personalDeleted = personalResult.deleted;
                    personalFailed = personalResult.failed;
                    personalAlreadyDeleted = personalResult.alreadyDeleted;
                    personalBlocked = personalResult.blocked;
                }
                // Shu bot xabarlarni o'chira oldi — keyingi bot kerak emas
                if (groupDeleted || personalDeleted > 0) break;
            }
        }

        await deleteLock(lock);

        res.json({
            success: true,
            message: '✅ Tahrirlash uchun ochildi!',
            groupMessageDeleted: groupDeleted,
            personalMessagesDeleted: personalDeleted,
            personalMessagesFailed: personalFailed,
            personalMessagesAlreadyDeleted: personalAlreadyDeleted,
            personalMessagesBlocked: personalBlocked
        });

    } catch (error) {
        console.error('❌ Teacher/Staff unlock xatosi:', error);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message, error: error.message });
    }
});

module.exports = router;
