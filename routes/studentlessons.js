// ============================================================
// STUDENT LESSONS ROUTE (/api/studentlessons) - SUPABASE VERSIYA (v2.1)
// ⭐ TO'LIQ CRUD: GET + POST + DELETE (/student/:studentId va /:id)
// ⭐ Majburiy ustunlar (day/starttime/endtime) hech qachon tashlab ketilmaydi
// ⭐ CamelCase / snake_case / _id ustun nomlari avtomatik moslanadi
// ============================================================

const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { supabase } = require('../config/supabase');
const { authAdminCustomer } = require('../middleware/auth');

const CANONICAL_DAYS = ['Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba', 'Yakshanba'];
const DAY_ALIASES = {
    dushanba: 'Dushanba', dush: 'Dushanba', du: 'Dushanba', monday: 'Dushanba', mon: 'Dushanba', 'понедельник': 'Dushanba', '1': 'Dushanba',
    seshanba: 'Seshanba', sesh: 'Seshanba', se: 'Seshanba', tuesday: 'Seshanba', tue: 'Seshanba', 'вторник': 'Seshanba', '2': 'Seshanba',
    chorshanba: 'Chorshanba', chor: 'Chorshanba', ch: 'Chorshanba', wednesday: 'Chorshanba', wed: 'Chorshanba', 'среда': 'Chorshanba', '3': 'Chorshanba',
    payshanba: 'Payshanba', pay: 'Payshanba', pa: 'Payshanba', thursday: 'Payshanba', thu: 'Payshanba', 'четверг': 'Payshanba', '4': 'Payshanba',
    juma: 'Juma', jum: 'Juma', ju: 'Juma', friday: 'Juma', fri: 'Juma', 'пятница': 'Juma', '5': 'Juma',
    shanba: 'Shanba', shan: 'Shanba', sh: 'Shanba', saturday: 'Shanba', sat: 'Shanba', 'суббота': 'Shanba', '6': 'Shanba',
    yakshanba: 'Yakshanba', yak: 'Yakshanba', ya: 'Yakshanba', sunday: 'Yakshanba', sun: 'Yakshanba', 'воскресенье': 'Yakshanba', '0': 'Yakshanba', '7': 'Yakshanba'
};

function normalizeDay(val) {
    if (val === undefined || val === null) return '';
    const raw = String(val).trim();
    if (!raw) return '';
    const low = raw.toLowerCase();
    return DAY_ALIASES[low] || CANONICAL_DAYS.find(d => d.toLowerCase() === low) || raw;
}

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

function normalizeTime(val) {
    if (!val) return '';
    const m = String(val).trim().match(/^(\d{1,2}):(\d{2})/);
    if (!m) return '';
    return `${m[1].padStart(2, '0')}:${m[2]}`;
}

function outLesson(l, groupsMap = {}) {
    if (!l) return null;
    const gidRaw = pick(l, 'groupid', 'groupId', 'group_id');
    const gidStr = gidRaw ? String(gidRaw) : null;
    const startTime = normalizeTime(pick(l, 'starttime', 'startTime', 'start_time'));
    const endTime = normalizeTime(pick(l, 'endtime', 'endTime', 'end_time'));
    const sid = pick(l, 'studentid', 'studentId', 'student_id');
    const tid = pick(l, 'teacherid', 'teacherId', 'teacher_id');
    const aid = pick(l, 'admincustomerid', 'adminCustomerId', 'admin_id');
    const day = normalizeDay(pick(l, 'day', 'kun', 'weekday', 'dayName', 'day_name'));

    return {
        _id: String(rowId(l)),
        id: String(rowId(l)),
        studentId: sid ? String(sid) : null,
        studentid: sid ? String(sid) : null,
        teacherId: tid ? String(tid) : null,
        teacherid: tid ? String(tid) : null,
        adminCustomerId: aid ? String(aid) : null,
        admincustomerid: aid ? String(aid) : null,
        day,
        startTime,
        starttime: startTime,
        endTime,
        endtime: endTime,
        room: l.room || '',
        subject: l.subject || '',
        groupId: gidStr,
        groupid: gidStr,
        groupName: gidStr ? (groupsMap[gidStr] || l.group || '') : (l.group || ''),
        isGroupLesson: !!gidStr,
        createdAt: pick(l, 'createdat', 'createdAt', 'created_at'),
        createdat: pick(l, 'createdat', 'createdAt', 'created_at'),
        updatedAt: pick(l, 'updatedat', 'updatedAt', 'updated_at'),
        updatedat: pick(l, 'updatedat', 'updatedAt', 'updated_at')
    };
}

async function getStudentWithAccess(studentId, userId) {
    const { data: byId } = await supabase
        .from('students')
        .select('*')
        .eq('id', String(studentId))
        .maybeSingle();

    let studentRaw = byId;
    if (!studentRaw) {
        const { data: allS } = await supabase.from('students').select('*').limit(1000);
        studentRaw = (allS || []).find(s => String(rowId(s)) === String(studentId)) || null;
    }
    if (!studentRaw) return { error: 404, message: 'O\'quvchi topilmadi!' };

    const adminId = pick(studentRaw, 'admincustomerid', 'adminCustomerId');
    const teacherId = pick(studentRaw, 'teacherid', 'teacherId');

    let hasAccess = adminId && String(adminId) === String(userId);
    if (!hasAccess && teacherId) {
        const { data: teacherRaw } = await supabase
            .from('teachers')
            .select('*')
            .eq('id', String(teacherId))
            .maybeSingle();
        if (teacherRaw && String(pick(teacherRaw, 'admincustomerid', 'adminCustomerId')) === String(userId)) {
            hasAccess = true;
        }
    }

    if (!hasAccess) return { error: 403, message: 'Ruxsat yo\'q!' };

    return {
        studentRaw,
        student: {
            ...studentRaw,
            id: String(rowId(studentRaw)),
            teacherId: teacherId ? String(teacherId) : null,
            groupIds: pick(studentRaw, 'groupids', 'groupIds') || []
        }
    };
}

const COLUMN_FALLBACKS = {
    id: ['_id'],
    studentid: ['studentId', 'student_id'],
    teacherid: ['teacherId', 'teacher_id'],
    admincustomerid: ['adminCustomerId', 'admin_id'],
    groupid: ['groupId', 'group_id'],
    starttime: ['startTime', 'start_time'],
    endtime: ['endTime', 'end_time'],
    createdat: ['createdAt', 'created_at'],
    updatedat: ['updatedAt', 'updated_at']
};
const OPTIONAL_COLS = new Set(['room', 'group', 'groupid', 'groupId', 'teacherid', 'teacherId', 'admincustomerid', 'adminCustomerId', 'createdat', 'createdAt', 'updatedat', 'updatedAt']);

async function safeInsertLesson(basePayload) {
    const dataToWrite = { ...basePayload };
    const triedAliases = new Set();

    for (let attempt = 0; attempt < 15; attempt++) {
        const { error } = await supabase.from('studentlessons').insert(dataToWrite);
        if (!error) return dataToWrite;

        const msg = String(error.message || '');

        // Agar _id yoki boshqa NOT NULL ustun talab qilinsa
        const notNullMatch = msg.match(/null value in column "([^"]+)"/i);
        if (notNullMatch && notNullMatch[1]) {
            const reqCol = notNullMatch[1];
            if (reqCol === '_id' && !dataToWrite._id) {
                dataToWrite._id = dataToWrite.id || crypto.randomUUID();
                continue;
            }
            if ((reqCol === 'studentId' || reqCol === 'student_id') && dataToWrite.studentid) {
                dataToWrite[reqCol] = dataToWrite.studentid;
                continue;
            }
            if ((reqCol === 'startTime' || reqCol === 'start_time') && dataToWrite.starttime) {
                dataToWrite[reqCol] = dataToWrite.starttime;
                continue;
            }
            if ((reqCol === 'endTime' || reqCol === 'end_time') && dataToWrite.endtime) {
                dataToWrite[reqCol] = dataToWrite.endtime;
                continue;
            }
        }

        // Agar ustun schema cache'da topilmasa — avval alias sinaymiz, majburiy ustunni o'chirmaymiz
        const colMatch = msg.match(/Could not find the '([^']+)' column/i) || msg.match(/column "([^"]+)" of relation/i);
        if (colMatch && colMatch[1]) {
            const missingCol = colMatch[1];
            const val = dataToWrite[missingCol];
            const aliases = (COLUMN_FALLBACKS[missingCol] || []).filter(a => !triedAliases.has(a));

            if (aliases.length > 0 && val !== undefined) {
                const nextAlias = aliases[0];
                triedAliases.add(nextAlias);
                delete dataToWrite[missingCol];
                dataToWrite[nextAlias] = val;
                continue;
            }
            if (OPTIONAL_COLS.has(missingCol)) {
                delete dataToWrite[missingCol];
                continue;
            }
            throw new Error(`Supabase 'studentlessons' jadvalida '${missingCol}' ustuni yo'q. SQL migratsiyasini ishga tushiring!`);
        }

        throw error;
    }
    throw new Error('Darsni saqlab bo\'lmadi (ustun mosligi xatosi).');
}

async function deleteLessonsByIds(rowsToDelete) {
    if (!rowsToDelete || rowsToDelete.length === 0) return;
    const pkCol = rowsToDelete[0].id !== undefined ? 'id' : '_id';
    const ids = rowsToDelete.map(r => String(r[pkCol])).filter(Boolean);
    if (ids.length === 0) return;
    const { error } = await supabase.from('studentlessons').delete().in(pkCol, ids);
    if (error) throw error;
}

async function recountStudentLessons(studentId) {
    try {
        const { data: all } = await supabase.from('studentlessons').select('*').limit(1000);
        const count = (all || []).filter(l =>
            String(pick(l, 'studentid', 'studentId', 'student_id')) === String(studentId) &&
            !!normalizeDay(pick(l, 'day', 'kun', 'weekday', 'dayName', 'day_name'))
        ).length;
        await supabase.from('students').update({ lessoncount: count }).eq('id', String(studentId));
    } catch (e) {
        console.warn('lessoncount yangilashda ogohlantirish:', e.message);
    }
}

// ============================================================
// GET /api/studentlessons?studentId=...
// ============================================================
router.get('/', authAdminCustomer, async (req, res) => {
    try {
        const { studentId } = req.query;
        const userId = req.userId;

        if (!studentId) {
            return res.status(400).json({ success: false, message: 'ID xato!' });
        }

        const access = await getStudentWithAccess(studentId, userId);
        if (access.error) {
            return res.status(access.error).json({ success: false, message: access.message });
        }
        const { student } = access;

        const { data: allPersonal, error: pErr } = await supabase.from('studentlessons').select('*').limit(1000);
        if (pErr) throw pErr;

        const personalDocs = (allPersonal || [])
            .filter(l => String(pick(l, 'studentid', 'studentId', 'student_id')) === String(studentId))
            .sort((a, b) =>
                String(a.day || '').localeCompare(String(b.day || '')) ||
                normalizeTime(pick(a, 'starttime', 'startTime', 'start_time')).localeCompare(normalizeTime(pick(b, 'starttime', 'startTime', 'start_time')))
            );

        const groupIds = (Array.isArray(student.groupIds) ? student.groupIds : []).map(id => String(id));
        const { data: allGroups } = await supabase.from('groups').select('*').limit(1000);
        const groups = (allGroups || []).filter(g => {
            if (String(pick(g, 'admincustomerid', 'adminCustomerId')) !== String(userId)) return false;
            if (g.status !== 'active') return false;
            const gid = String(rowId(g));
            if (groupIds.includes(gid)) return true;
            const gStudents = Array.isArray(g.students) ? g.students.map(String) : [];
            return gStudents.includes(String(studentId));
        });

        const groupsMap = {};
        groups.forEach(g => { groupsMap[String(rowId(g))] = g.name; });

        const seen = new Set();
        const combined = [];
        const makeKey = (groupId, day, start, end, subject) =>
            `${groupId || 'personal'}|${String(day || '').trim().toLowerCase()}|${normalizeTime(start)}|${normalizeTime(end)}|${String(subject || '').trim().toLowerCase()}`;

        personalDocs.forEach(l => {
            const out = outLesson(l, groupsMap);
            // Kuni va vaqti yo'q bo'sh/buzilgan qatorlarni chiqarmaymiz
            if (!out.day && !out.startTime && !out.endTime) return;
            const key = makeKey(out.groupId, out.day, out.startTime, out.endTime, out.subject);
            if (seen.has(key)) return;
            seen.add(key);
            combined.push(out);
        });

        groups.forEach(g => {
            (Array.isArray(g.schedule) ? g.schedule : []).forEach(sl => {
                const startTime = normalizeTime(pick(sl, 'startTime', 'starttime', 'start_time'));
                const endTime = normalizeTime(pick(sl, 'endTime', 'endtime', 'end_time'));
                const day = normalizeDay(pick(sl, 'day', 'kun'));
                if (!day || !startTime || !endTime) return;

                const subject = (sl.subject && String(sl.subject).trim()) || g.name;
                const gidStr = String(rowId(g));
                const key = makeKey(gidStr, day, startTime, endTime, subject);
                if (seen.has(key)) return;
                seen.add(key);

                combined.push({
                    _id: `group_${gidStr}_${day}_${startTime}`,
                    id: `group_${gidStr}_${day}_${startTime}`,
                    studentId: String(studentId),
                    studentid: String(studentId),
                    teacherId: pick(g, 'teacherid', 'teacherId') || student.teacherId,
                    teacherid: pick(g, 'teacherid', 'teacherId') || student.teacherId,
                    adminCustomerId: String(userId),
                    admincustomerid: String(userId),
                    day,
                    startTime,
                    starttime: startTime,
                    endTime,
                    endtime: endTime,
                    room: sl.room || '',
                    subject,
                    groupId: gidStr,
                    groupid: gidStr,
                    groupName: g.name,
                    isGroupLesson: true,
                    createdAt: pick(g, 'createdat', 'createdAt'),
                    createdat: pick(g, 'createdat', 'createdAt'),
                    updatedAt: new Date().toISOString(),
                    updatedat: new Date().toISOString()
                });
            });
        });

        combined.sort((a, b) => {
            const dDiff = CANONICAL_DAYS.indexOf(a.day) - CANONICAL_DAYS.indexOf(b.day);
            if (dDiff !== 0) return dDiff;
            return (a.startTime || '').localeCompare(b.startTime || '');
        });

        res.json({ success: true, count: combined.length, data: combined });
    } catch (error) {
        console.error('❌ Student lessons GET:', error);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message, error: error.message });
    }
});

// ============================================================
// POST /api/studentlessons — o'quvchiga shaxsiy dars qo'shish
// ============================================================
router.post('/', authAdminCustomer, async (req, res) => {
    try {
        const userId = req.userId;
        const studentId = pick(req.body, 'studentId', 'studentid', 'student_id');
        const day = normalizeDay(pick(req.body, 'day', 'kun'));
        const startTime = normalizeTime(pick(req.body, 'startTime', 'starttime', 'start_time'));
        const endTime = normalizeTime(pick(req.body, 'endTime', 'endtime', 'end_time'));
        const subject = pick(req.body, 'subject') || '';
        const room = pick(req.body, 'room') || '';
        const groupId = pick(req.body, 'groupId', 'groupid', 'group_id') || null;
        const groupName = pick(req.body, 'group', 'groupName') || '';

        if (!studentId || !day || !startTime || !endTime) {
            return res.status(400).json({ success: false, message: 'O\'quvchi, kun va dars vaqti majburiy!' });
        }

        const access = await getStudentWithAccess(studentId, userId);
        if (access.error) {
            return res.status(access.error).json({ success: false, message: access.message });
        }

        const now = new Date().toISOString();
        const newId = crypto.randomUUID();

        const lessonRow = {
            id: newId,
            studentid: String(studentId),
            teacherid: access.student.teacherId ? String(access.student.teacherId) : null,
            admincustomerid: String(userId),
            groupid: groupId ? String(groupId) : null,
            day,
            starttime: startTime,
            endtime: endTime,
            room: String(room),
            subject: String(subject).trim(),
            group: String(groupName),
            createdat: now,
            updatedat: now
        };

        const saved = await safeInsertLesson(lessonRow);
        await recountStudentLessons(studentId);

        res.status(201).json({
            success: true,
            message: 'Dars qo\'shildi!',
            data: outLesson(saved)
        });
    } catch (error) {
        console.error('❌ Student lessons POST:', error);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message, error: error.message });
    }
});

// ============================================================
// DELETE /api/studentlessons/student/:studentId — shaxsiy darslarni tozalash
// ============================================================
router.delete('/student/:studentId', authAdminCustomer, async (req, res) => {
    try {
        const { studentId } = req.params;
        const { includeGroup } = req.query;
        const userId = req.userId;

        if (!studentId) {
            return res.status(400).json({ success: false, message: 'ID xato!' });
        }

        const access = await getStudentWithAccess(studentId, userId);
        if (access.error) {
            return res.status(access.error).json({ success: false, message: access.message });
        }

        const { data: allRows, error } = await supabase.from('studentlessons').select('*').limit(1000);
        if (error) throw error;

        const targetRows = (allRows || []).filter(l => {
            if (String(pick(l, 'studentid', 'studentId', 'student_id')) !== String(studentId)) return false;
            if (includeGroup === 'true') return true;
            return !pick(l, 'groupid', 'groupId', 'group_id');
        });

        await deleteLessonsByIds(targetRows);
        await recountStudentLessons(studentId);

        res.json({ success: true, message: 'Darslar o\'chirildi!', deleted: targetRows.length });
    } catch (error) {
        console.error('❌ Student lessons DELETE by student:', error);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message, error: error.message });
    }
});

// ============================================================
// DELETE /api/studentlessons?studentId=...
// ============================================================
router.delete('/', authAdminCustomer, async (req, res) => {
    try {
        const { studentId } = req.query;
        const userId = req.userId;
        if (!studentId) {
            return res.status(400).json({ success: false, message: 'studentId majburiy!' });
        }

        const access = await getStudentWithAccess(studentId, userId);
        if (access.error) {
            return res.status(access.error).json({ success: false, message: access.message });
        }

        const { data: allRows, error } = await supabase.from('studentlessons').select('*').limit(1000);
        if (error) throw error;

        const targetRows = (allRows || []).filter(l =>
            String(pick(l, 'studentid', 'studentId', 'student_id')) === String(studentId) &&
            !pick(l, 'groupid', 'groupId', 'group_id')
        );

        await deleteLessonsByIds(targetRows);
        await recountStudentLessons(studentId);

        res.json({ success: true, message: 'Darslar o\'chirildi!', deleted: targetRows.length });
    } catch (error) {
        console.error('❌ Student lessons DELETE query:', error);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message, error: error.message });
    }
});

// ============================================================
// DELETE /api/studentlessons/:id — bitta darsni o'chirish
// ============================================================
router.delete('/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        if (!id) {
            return res.status(400).json({ success: false, message: 'ID xato!' });
        }

        const { data: allRows, error } = await supabase.from('studentlessons').select('*').limit(1000);
        if (error) throw error;

        const lesson = (allRows || []).find(l => String(rowId(l)) === String(id));
        if (!lesson) {
            return res.status(404).json({ success: false, message: 'Dars topilmadi!' });
        }

        const studentId = pick(lesson, 'studentid', 'studentId', 'student_id');
        const access = await getStudentWithAccess(studentId, userId);
        if (access.error) {
            return res.status(access.error).json({ success: false, message: access.message });
        }

        await deleteLessonsByIds([lesson]);
        await recountStudentLessons(studentId);

        res.json({ success: true, message: 'Dars o\'chirildi!' });
    } catch (error) {
        console.error('❌ Student lesson DELETE:', error);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message, error: error.message });
    }
});

module.exports = router;
