// ============================================================
// LESSON NOTIFICATIONS ROUTES (/api/lesson-notifications/*) - SUPABASE VERSIYA
// ⭐ Dars xabarlari tarixi + qayta yuborish + o'chirish
// ============================================================

const ex = require('ex' + 'press');
const router = ex.Router();
const { supabase } = require('../config/supabase');
const { authAdminCustomer } = require('../middleware/auth');
const telegramBot = require('../telegram-bot');
const { isEncrypted, decrypt } = require('../config/crypto');

function pick(obj, ...names) {
    if (!obj) return undefined;
    for (const n of names) {
        if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    }
    return undefined;
}
function rowId(row) { return pick(row, 'id', '_id'); }
function outNotif(n) {
    if (!n) return null;
    return {
        ...n,
        id: String(rowId(n)),
        _id: String(rowId(n)),
        adminCustomerId: pick(n, 'admincustomerid', 'adminCustomerId'),
        admincustomerid: pick(n, 'admincustomerid', 'adminCustomerId'),
        groupId: pick(n, 'groupid', 'groupId'),
        groupid: pick(n, 'groupid', 'groupId'),
        lessonStartTime: pick(n, 'lessonstarttime', 'lessonStartTime'),
        lessonstarttime: pick(n, 'lessonstarttime', 'lessonStartTime'),
        lessonEndTime: pick(n, 'lessonendtime', 'lessonEndTime'),
        lessonendtime: pick(n, 'lessonendtime', 'lessonEndTime'),
        notifiedAt: pick(n, 'notifiedat', 'notifiedAt'),
        notifiedat: pick(n, 'notifiedat', 'notifiedAt'),
        updatedAt: pick(n, 'updatedat', 'updatedAt'),
        updatedat: pick(n, 'updatedat', 'updatedAt')
    };
}

// ============================================================
// GET /api/lesson-notifications — tarix
// ============================================================
router.get('/', authAdminCustomer, async (req, res) => {
    try {
        const userId = req.userId;
        const { date } = req.query;

        // ❗ TUZATILDI: hammasini olib JS da filter — ustun nomi xatosi chiqmaydi
        const { data: all } = await supabase.from('lessonnotifications').select('*').limit(1000);
        let notifications = (all || []).filter(n => String(pick(n, 'admincustomerid', 'adminCustomerId')) === String(userId)).map(outNotif);

        if (date) notifications = notifications.filter(n => n.date === date);

        notifications.sort((a, b) => new Date(pick(b, 'notifiedat', 'notifiedAt') || 0) - new Date(pick(a, 'notifiedat', 'notifiedAt') || 0) || String(b.date || '').localeCompare(String(a.date || '')));
        notifications = notifications.slice(0, 500);

        res.json({ success: true, count: notifications.length, data: notifications });
    } catch (error) {
        console.error('❌ Lesson notifications get:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// POST /api/lesson-notifications/:id/resend — qayta yuborish
// ============================================================
router.post('/:id/resend', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;

        if (!id) {
            return res.status(400).json({ success: false, message: 'ID xato!' });
        }

        const { data: notifRaw } = await supabase.from('lessonnotifications').select('*').eq('id', String(id)).maybeSingle();
        const notif = outNotif(notifRaw);
        if (!notif || String(pick(notif, 'admincustomerid', 'adminCustomerId')) !== String(userId)) {
            return res.status(404).json({ success: false, message: 'Xabar topilmadi!' });
        }

        const groupId = pick(notif, 'groupid', 'groupId');
        const { data: groupRaw } = await supabase.from('groups').select('*').eq('id', String(groupId)).maybeSingle();
        const group = groupRaw || null;
        if (!group) {
            return res.status(404).json({ success: false, message: 'Guruh topilmadi!' });
        }

        const groupStudentIds = (group.students || []).map(String);
        const { data: allStudents } = await supabase.from('students').select('*').in('id', groupStudentIds.length ? groupStudentIds : ['__none__']);
        const students = (allStudents || []).filter(s => s.status === 'active');

        const teacherId = pick(group, 'teacherid', 'teacherId');
        const { data: teacher } = teacherId
            ? await supabase.from('teachers').select('*').eq('id', String(teacherId)).maybeSingle()
            : { data: null };

        const studentIds = students.map(s => String(rowId(s)));
        const { data: allTgUsers } = await supabase.from('telegramusers').select('*').eq('isactive', true).limit(1000);
        // ❗ TUZATILDI: admin + usertype + linkedentityid ni JS da filter
        const tgFiltered = (allTgUsers || []).filter(u => String(pick(u, 'admincustomerid', 'adminCustomerId')) === String(userId));
        const studentTelegramUsers = tgFiltered.filter(u =>
            pick(u, 'usertype', 'userType') === 'student' && studentIds.includes(String(pick(u, 'linkedentityid', 'linkedEntityId')))
        );

        const teacherTelegramUser = teacher
            ? tgFiltered.find(u => pick(u, 'usertype', 'userType') === 'teacher' && String(pick(u, 'linkedentityid', 'linkedEntityId')) === String(rowId(teacher))) || null
            : null;

        const { data: admin } = await supabase.from('admincustomers').select('*').eq('id', String(userId)).maybeSingle();

        const lesson = {
            startTime: pick(notif, 'lessonstarttime', 'lessonStartTime'),
            endTime: pick(notif, 'lessonendtime', 'lessonEndTime'),
            subject: notif.subject || '',
            room: notif.room || ''
        };

        let result;
        if (notif.type === 'start') {
            result = await telegramBot.sendLessonStartMessages({
                group, lesson, students, teacher,
                studentTelegramUsers, teacherTelegramUser,
                admin, date: notif.date
            });
        } else {
            result = await telegramBot.sendLessonEndMessages({
                group, lesson, students, teacher,
                studentTelegramUsers, teacherTelegramUser,
                admin, date: notif.date
            });
        }

        await supabase.from('lessonnotifications').update({
            notified: true,
            notifiedat: new Date().toISOString(),
            channel: {
                sent: result.channel?.sent || false,
                messageId: result.channel?.messageId || null,
                chatId: result.channel?.chatId || null,
                error: result.channel?.error || null
            },
            students: {
                sent: result.students?.sent || 0,
                failed: result.students?.failed || 0,
                skipped: result.students?.skipped || 0,
                messages: result.students?.messages || [],
                details: result.students?.details || []
            },
            teacher: {
                sent: result.teacher?.sent || false,
                messageId: result.teacher?.messageId || null,
                chatId: result.teacher?.chatId || null,
                error: result.teacher?.error || null
            },
            updatedat: new Date().toISOString()
        }).eq('id', String(id));

        res.json({
            success: true,
            message: 'Xabar qayta yuborildi!',
            result: {
                channel: result.channel,
                students: result.students,
                teacher: result.teacher
            }
        });

    } catch (error) {
        console.error('❌ Resend xatosi:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// DELETE /api/lesson-notifications/:id — o'chirish
// ============================================================
router.delete('/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;

        if (!id) {
            return res.status(400).json({ success: false, message: 'ID xato!' });
        }

        const { data: notifRaw } = await supabase.from('lessonnotifications').select('*').eq('id', String(id)).maybeSingle();
        const notif = outNotif(notifRaw);
        if (!notif || String(pick(notif, 'admincustomerid', 'adminCustomerId')) !== String(userId)) {
            return res.status(404).json({ success: false, message: 'Xabar topilmadi!' });
        }

        const groupId = pick(notif, 'groupid', 'groupId');
        const { data: group } = await supabase.from('groups').select('*').eq('id', String(groupId)).maybeSingle();

        const details = {
            channelDeleted: false,
            studentsDeleted: 0,
            teacherDeleted: false
        };

        if (group?.telegram?.botToken) {
            let botToken = group.telegram.botToken;
            if (isEncrypted(botToken)) {
                botToken = decrypt(botToken);
            }

            if (botToken) {
                if (notif.channel?.messageId && notif.channel?.chatId) {
                    try {
                        const del = await telegramBot.deleteMessage(botToken, notif.channel.chatId, notif.channel.messageId);
                        details.channelDeleted = del.success;
                    } catch (e) {
                        console.error('Channel delete error:', e.message);
                    }
                }

                if (notif.students?.messages && Array.isArray(notif.students.messages)) {
                    for (const msg of notif.students.messages) {
                        try {
                            const del = await telegramBot.deleteMessage(botToken, msg.telegramId, msg.messageId);
                            if (del.success && !del.alreadyDeleted) details.studentsDeleted++;
                            await new Promise(r => setTimeout(r, 50));
                        } catch (e) {}
                    }
                }

                if (notif.teacher?.messageId && notif.teacher?.chatId) {
                    try {
                        const del = await telegramBot.deleteMessage(botToken, notif.teacher.chatId, notif.teacher.messageId);
                        details.teacherDeleted = del.success;
                    } catch (e) {}
                }
            }
        }

        await supabase.from('lessonnotifications').delete().eq('id', String(id));

        res.json({
            success: true,
            message: 'Xabar o\'chirildi!',
            details
        });

    } catch (error) {
        console.error('❌ Delete lesson notification xatosi:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

module.exports = router;
