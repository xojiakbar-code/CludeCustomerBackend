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
const { decryptToken } = require('../utils/tokenHelpers');
const { safeLockInsert, attStatusOf, attTypeOf, primeAttendanceStatusColumn } = require('../utils/safeWrite');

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
async function findLock(userId, date, lockType) {
    const { data } = await supabase.from('attendancelocks').select('*').limit(1000);
    return (data || []).find(l => String(pick(l, 'admincustomerid', 'adminCustomerId')) === String(userId) && l.date === date && pick(l, 'locktype', 'lockType') === lockType) || null;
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
                message: 'Bu kun allaqachon yuborilgan.',
                locked: true
            });
        }

        const admin = await findAdmin(userId);

        const settings = admin?.telegramSettings || {};
        const botTokenKey = type === 'teachers' ? 'teacherBotToken' : 'staffBotToken';
        const channelIdKey = type === 'teachers' ? 'teacherChannelId' : 'staffChannelId';
        const verifiedKey = type === 'teachers' ? 'teacherVerified' : 'staffVerified';

        // ❗ settings ichida ham camelCase / lowercase bo'lishi mumkin
        let encryptedBotToken = pick(settings, botTokenKey, botTokenKey.toLowerCase());
        let channelId = pick(settings, channelIdKey, channelIdKey.toLowerCase());
        const isVerified = pick(settings, verifiedKey, verifiedKey.toLowerCase()) === true;

        // Alohida teacher/staff bot sozlanmagan bo'lsa — asosiy bot
        // (Sozlamalar > Telegram) ishlatiladi; kanal ham asosiy kanaldan
        // olinadi, kanal bo'lmasa shaxsiy xabarlar yuboriladi.
        let usedMainBot = false;
        if (!encryptedBotToken || !isVerified) {
            const mainToken = pick(settings, 'botToken', 'bottoken');
            if (mainToken) {
                encryptedBotToken = mainToken;
                usedMainBot = true;
                if (!channelId) channelId = pick(settings, 'channelId', 'channelid');
            }
        }
        if (!encryptedBotToken) {
            return res.status(400).json({
                success: false,
                message: `${type === 'teachers' ? 'O\'qituvchilar' : 'Xodimlar'} uchun bot sozlanmagan! Davomat sahifasida bot token kiriting yoki Sozlamalarda asosiy botni ulang.`,
                action: 'go_to_settings'
            });
        }

        const botToken = decryptToken(encryptedBotToken);
        if (!botToken) {
            return res.status(500).json({
                success: false,
                message: 'Bot token deshifrlanmadi!',
                action: 'check_token'
            });
        }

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
        let lockSaved = true;
        try {
        await safeLockInsert({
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
            message: `✅ ${type === 'teachers' ? 'O\'qituvchilar' : 'Xodimlar'} davomati yuborildi!` + (usedMainBot ? ' (asosiy bot orqali)' : ''),
            lockSaved,
            lock: {
                date: date,
                lockType: lockType,
                lockedAt: new Date()
            },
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

        const lockedAtVal = pick(lock, 'lockedat', 'lockedAt');
        const lockedAt = new Date(lockedAtVal);
        const diffHours = (new Date() - lockedAt) / (1000 * 60 * 60);

        if (diffHours >= 24) {
            return res.status(400).json({
                success: false,
                message: '24 soat o\'tgan. Endi tahrirlash mumkin emas!'
            });
        }

        const admin = await findAdmin(userId);

        const settings = admin?.telegramSettings || {};
        const botTokenKey = type === 'teachers' ? 'teacherBotToken' : 'staffBotToken';
        const encryptedBotToken = pick(settings, botTokenKey, botTokenKey.toLowerCase()) || pick(settings, 'botToken', 'bottoken');

        let groupDeleted = false;
        let personalDeleted = 0;
        let personalFailed = 0;
        let personalAlreadyDeleted = 0;
        let personalBlocked = 0;

        if (encryptedBotToken) {
            const botToken = decryptToken(encryptedBotToken);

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
                        groupDeleted = deleteResult.success;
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
            }
        }

        await supabase.from('attendancelocks').delete().eq('id', String(rowId(lock)));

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
