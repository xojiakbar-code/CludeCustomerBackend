// ============================================================
// GROUP SCHEDULE SYNC (guruh jadvali -> studentlessons) - SUPABASE VERSIYA
// ============================================================

const crypto = require('crypto');
const { supabase } = require('../config/supabase');

function pick(obj, ...names) {
    if (!obj) return undefined;
    for (const n of names) {
        if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    }
    return undefined;
}

function rowId(row) {
    return pick(row, 'id', '_id');
}

async function syncGroupScheduleToStudents(_, { groupId, groupName, schedule, studentIds, removedStudentIds = [], adminId }) {
    const gid = String(groupId);
    const sched = (Array.isArray(schedule) ? schedule : [])
        .filter(l => l && l.day && l.startTime && l.endTime);

    const recount = async (sid) => {
        const sidStr = String(sid);
        const { count, error: cntErr } = await supabase
            .from('studentlessons')
            .select('*', { count: 'exact', head: true })
            .eq('studentid', sidStr);
        if (cntErr) {
            console.warn('⚠️ studentlessons recount xatosi:', cntErr.message);
            return;
        }
        const { error: updErr } = await supabase
            .from('students')
            .update({ lessoncount: count || 0, updatedat: new Date().toISOString() })
            .eq('id', sidStr);
        if (updErr) console.warn('⚠️ students lessoncount update xatosi:', updErr.message);
    };

    // Guruhdan chiqarilgan o'quvchilardan shu guruh darslarini olib tashlaymiz
    for (const sid of (removedStudentIds || [])) {
        const sidStr = String(sid);
        await supabase.from('studentlessons').delete().eq('studentid', sidStr).eq('groupid', gid);
        await recount(sidStr);
    }

    if (!studentIds || studentIds.length === 0) return;

    const ids = studentIds.map(s => String(s));
    const { data: students, error: stErr } = await supabase
        .from('students')
        .select('*')
        .in('id', ids);

    if (stErr) {
        console.warn('⚠️ Students fetch xatosi (sync):', stErr.message);
        return;
    }

    for (const st of (students || [])) {
        const sidStr = String(rowId(st));
        const tId = pick(st, 'teacherid', 'teacherId') || null;

        // Eski guruh darslarini o'chirib, yangisini yozamiz
        await supabase.from('studentlessons').delete().eq('studentid', sidStr).eq('groupid', gid);

        // O'quvchining o'zi qo'shgan darslari (aynan shu kun+vaqt bo'lsa — takror yozmaymiz)
        const { data: own } = await supabase
            .from('studentlessons')
            .select('*')
            .eq('studentid', sidStr)
            .is('groupid', null);

        const ownKeys = new Set(
            (own || []).map(l => `${l.day}|${pick(l, 'starttime', 'startTime')}|${pick(l, 'endtime', 'endTime')}`)
        );

        const now = new Date().toISOString();
        const docs = sched
            .filter(l => !ownKeys.has(`${l.day}|${l.startTime}|${l.endTime}`))
            .map(l => ({
                id: crypto.randomUUID(),
                studentid: sidStr,
                groupid: gid,
                teacherid: tId ? String(tId) : null,
                admincustomerid: String(adminId),
                day: l.day,
                starttime: l.startTime,
                endtime: l.endTime,
                room: l.room || '',
                subject: (l.subject && String(l.subject).trim()) || groupName || '',
                createdat: now,
                updatedat: now
            }));

        if (docs.length > 0) {
            const { error: insErr } = await supabase.from('studentlessons').insert(docs);
            if (insErr) console.warn('⚠️ studentlessons insert xatosi:', insErr.message);
        }
        await recount(sidStr);
    }
}

// Eski guruhlar uchun bir martalik sinxronlash (jadvali bor, lekin o'quvchilarga yozilmagan)
async function syncExistingGroupSchedules() {
    try {
        const { data: groups, error } = await supabase.from('groups').select('*');
        if (error) {
            console.warn('⚠️ syncExistingGroupSchedules fetch xatosi:', error.message);
            return;
        }
        let done = 0;
        for (const g of (groups || [])) {
            const gid = rowId(g);
            if (!gid || !Array.isArray(g.schedule) || !g.schedule.length) continue;
            if (!Array.isArray(g.students) || !g.students.length) continue;

            const { count: has } = await supabase
                .from('studentlessons')
                .select('*', { count: 'exact', head: true })
                .eq('groupid', String(gid));
            if (has > 0) continue;

            await syncGroupScheduleToStudents(null, {
                groupId: String(gid),
                groupName: g.name,
                schedule: g.schedule,
                studentIds: g.students,
                adminId: pick(g, 'admincustomerid', 'adminCustomerId')
            });
            done++;
        }
        if (done > 0) console.log(`✅ ${done} ta guruh jadvali o'quvchilarga sinxronlandi`);
    } catch (e) {
        console.error('❌ Guruh jadvali sinxronlash xatosi:', e.message);
    }
}

module.exports = { syncGroupScheduleToStudents, syncExistingGroupSchedules };
