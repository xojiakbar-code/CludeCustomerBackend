// ============================================================
// LESSON NOTIFICATION CRON (har 30 sek dars xabarlarini tekshiradi) - SUPABASE VERSIYA
// ============================================================

const crypto = require('crypto');
const telegramBot = require('../telegram-bot');
const { supabase } = require('../config/supabase');
const {
    getTashkentDateStr,
    getTashkentTimeStr,
    getTashkentDayName,
    addMinutes,
    isWithinRange
} = require('../utils/timeHelpers');

let lessonCronInterval = null;

function startLessonNotificationCron() {
    if (lessonCronInterval) return;

    lessonCronInterval = setInterval(async () => {
        try {
            await checkLessonNotifications();
        } catch (error) {
            console.error('❌ Lesson cron:', error.message);
        }
    }, 30000);

    console.log('✅ Lesson cron (30 sek)');

    setTimeout(() => {
        checkLessonNotifications().catch(e => console.error('Cron birinchi xatosi:', e.message));
    }, 5000);
}

function stopLessonNotificationCron() {
    if (lessonCronInterval) {
        clearInterval(lessonCronInterval);
        lessonCronInterval = null;
    }
}

async function checkLessonNotifications() {
    try {
        const today = getTashkentDateStr();
        const now = getTashkentTimeStr();
        const todayDay = getTashkentDayName();

        console.log(`\n🔍 [LESSON CRON] ${new Date().toISOString()}`);
        console.log(`   📅 today: ${today}`);
        console.log(`   🕐 now: ${now} (Toshkent)`);
        console.log(`   📆 todayDay: ${todayDay}`);

        const { data: allGroups } = await supabase.from('groups').select('*').eq('status', 'active');
        console.log(`   📊 Faol guruhlar: ${(allGroups || []).length}`);

        if (!allGroups || allGroups.length === 0) {
            console.log(`   ℹ Faol guruh yo'q\n`);
            return;
        }

        let processedCount = 0;
        let notificationCount = 0;

        for (const group of allGroups) {
            if (!group.schedule || !Array.isArray(group.schedule)) {
                continue;
            }

            const todayLessons = group.schedule.filter(l => l.day === todayDay);

            if (todayLessons.length === 0) {
                continue;
            }

            processedCount++;

            for (const lesson of todayLessons) {
                if (!lesson.startTime || !lesson.endTime) {
                    continue;
                }

                const startWindowEnd = addMinutes(lesson.startTime, 2);
                const endWindowEnd = addMinutes(lesson.endTime, 2);

                const inStartRange = isWithinRange(now, lesson.startTime, startWindowEnd);
                const inEndRange = isWithinRange(now, lesson.endTime, endWindowEnd);

                if (inStartRange) {
                    await processLessonNotification(group, today, lesson, 'start');
                    notificationCount++;
                }

                if (inEndRange) {
                    await processLessonNotification(group, today, lesson, 'end');
                    notificationCount++;
                }
            }
        }

        console.log(`   📊 Natija: ${processedCount} guruh, ${notificationCount} xabar\n`);

    } catch (error) {
        console.error('❌ checkLessonNotifications xatosi:', error);
    }
}

async function processLessonNotification(group, date, lesson, type) {
    try {
        const { data: existing } = await supabase.from('lesson_notifications').select('*').eq('groupId', String(group._id)).eq('date', date).eq('lessonStartTime', lesson.startTime).eq('lessonEndTime', lesson.endTime).eq('type', type).single();

        if (existing && existing.notified) {
            return;
        }

        const ids = (group.students || []).map(String);
        const { data: students } = ids.length
            ? await supabase.from('students').select('*').in('id', ids).eq('status', 'active')
            : { data: [] };

        const { data: teacher } = group.teacherId
            ? await supabase.from('teachers').select('*').eq('id', String(group.teacherid || group.teacherId)).single()
            : { data: null };

        const studentIds = (students || []).map(s => String(s.id || s._id));
        const { data: studentTelegramUsers } = studentIds.length
            ? await supabase.from('telegramusers').select('*').eq('admincustomerid', group.admincustomerid || group.adminCustomerId).eq('usertype', 'student').in('linkedentityid', studentIds).eq('isactive', true)
            : { data: [] };

        const { data: teacherTelegramUser } = teacher
            ? await supabase.from('telegramusers').select('*').eq('admincustomerid', group.admincustomerid || group.adminCustomerId).eq('usertype', 'teacher').eq('linkedentityid', String(teacher.id || teacher._id)).eq('isactive', true).maybeSingle()
            : { data: null };

        const { data: admin } = await supabase.from('admincustomers').select('*').eq('id', group.admincustomerid || group.adminCustomerId).maybeSingle();

        let result;
        if (type === 'start') {
            result = await telegramBot.sendLessonStartMessages({
                group, lesson, students: students || [], teacher,
                studentTelegramUsers: studentTelegramUsers || [], teacherTelegramUser,
                admin, date
            });
        } else {
            result = await telegramBot.sendLessonEndMessages({
                group, lesson, students: students || [], teacher,
                studentTelegramUsers: studentTelegramUsers || [], teacherTelegramUser,
                admin, date
            });
        }

        const payload = {
            groupId: String(group._id),
            adminCustomerId: group.adminCustomerId,
            groupName: group.name,
            subject: lesson.subject || '',
            date,
            lessonStartTime: lesson.startTime,
            lessonEndTime: lesson.endTime,
            room: lesson.room || '',
            type,
            notified: true,
            notifiedAt: new Date().toISOString(),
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
            }
        };

        if (existing) {
            await supabase.from('lesson_notifications').update(payload).eq('_id', existing._id);
        } else {
            await supabase.from('lesson_notifications').insert({ _id: crypto.randomUUID(), ...payload, createdAt: new Date().toISOString() });
        }

        console.log(`         📨 Xabar yuborildi!`);
    } catch (error) {
        console.error('❌ processLessonNotification xatosi:', error.message);
    }
}

module.exports = {
    startLessonNotificationCron,
    stopLessonNotificationCron,
    checkLessonNotifications,
    processLessonNotification
};
