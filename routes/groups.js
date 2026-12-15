// ============================================================
// GROUPS ROUTES (/api/groups/*) - SUPABASE VERSIYA
// ⭐ CRUD + avatar (R2) + telegram verify/save/delete + attendance
// ============================================================

const ex = require('ex' + 'press');
const router = ex.Router();
const crypto = require('crypto');
const { supabase } = require('../config/supabase');
const { authAdminCustomer } = require('../middleware/auth');
const { uploadLimiter } = require('../config/rateLimiters');
const upload = require('../middleware/upload');
const { isR2Configured, deleteFromR2, extractKeyFromUrl } = require('../config/r2');
const { processAndUploadAvatar } = require('../utils/avatarUpload');
const telegramBot = require('../telegram-bot');
const { encryptToken, decryptToken } = require('../utils/tokenHelpers');
const { syncGroupScheduleToStudents } = require('../services/groupScheduleSync');
const { getTashkentDateStr } = require('../utils/timeHelpers');
const { safeWrite, safeAttendanceInsert, safeAttendanceUpdate, safeAttendanceUpsert, attStatusField, attStatusOf, attTypeOf, primeAttendanceStatusColumn } = require('../utils/safeWrite');
const { findLock, insertLock, lockView, lockCanEdit, resolveEditDeadline, formatDeadlineUz } = require('../utils/attendanceLocks');
const { hasScheduleOn } = require('../utils/scheduleGate');
const { ensureAbsenceWarnings, monthKeyOfDate } = require('../utils/absenceWarnings');


// Kanal ID: -100... raqam yoki @username (t.me/username ham) — Bot API chat_id ikkalasini ham qabul qiladi
function normalizeChannelId(v) {
    let s = String(v || '').trim().replace(/^https?:\/\/(t\.me|telegram\.me)\//i, '').replace(/\/$/, '');
    if (!s) return '';
    if (/^-?\d+$/.test(s)) return s;
    s = s.replace(/^@/, '');
    return /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(s) ? '@' + s : null;
}

const STRIPPABLE_OPTIONAL_COLS = new Set([
    'type', 'subject', 'description', 'avatar', 'password', 'teachername'
]);// Supabase da students.groupids va groups.students - jsonb array.
function addToIdArray(arr, id) {
    const list = Array.isArray(arr) ? [...arr] : [];
    if (!list.map(String).includes(String(id))) list.push(String(id));
    return list;
}

function removeFromIdArray(arr, id) {
    const list = Array.isArray(arr) ? [...arr] : [];
    return list.filter(x => String(x) !== String(id));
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

function extractMissingColumn(error) {
    const msg = `${error?.message || ''} ${error?.details || ''} ${error?.hint || ''}`;
    let m = msg.match(/Could not find the ['"]([^'"]+)['"] column/i);
    if (m && m[1]) return m[1];
    m = msg.match(/column ['"]?([a-zA-Z0-9_]+)['"]? of relation ['"]groups['"] does not exist/i);
    if (m && m[1]) return m[1];
    return null;
}

async function safeInsertGroup(row) {
    const payload = { ...row };
    for (let i = 0; i < 6; i++) {
        const { data, error } = await supabase
            .from('groups')
            .insert(payload)
            .select()
            .maybeSingle();

        if (!error) return { data: data || payload, error: null };

        const missingCol = extractMissingColumn(error);
        if (missingCol && STRIPPABLE_OPTIONAL_COLS.has(missingCol.toLowerCase()) && missingCol in payload) {
            console.warn(`⚠️ groups jadvalida '${missingCol}' ustuni yo'q — usiz saqlanmoqda`);
            delete payload[missingCol];
            continue;
        }
        return { data: null, error };
    }
    return { data: null, error: new Error('Insert urinishlari tugadi') };
}

async function safeUpdateGroup(id, patch) {
    const payload = { ...patch };
    for (let i = 0; i < 6; i++) {
        const { data, error } = await supabase
            .from('groups')
            .update(payload)
            .eq('id', String(id))
            .select()
            .maybeSingle();

        if (!error) return { data, error: null };

        const missingCol = extractMissingColumn(error);
        if (missingCol && STRIPPABLE_OPTIONAL_COLS.has(missingCol.toLowerCase()) && missingCol in payload) {
            console.warn(`⚠️ groups jadvalida '${missingCol}' ustuni yo'q — usiz yangilanmoqda`);
            delete payload[missingCol];
            continue;
        }
        return { data: null, error };
    }
    return { data: null, error: new Error('Update urinishlari tugadi') };
}

function outGroup(g) {
    if (!g) return null;
    return {
        ...g,
        id: String(rowId(g)),
        _id: String(rowId(g)),
        adminCustomerId: pick(g, 'admincustomerid', 'adminCustomerId'),
        admincustomerid: pick(g, 'admincustomerid', 'adminCustomerId'),
        teacherId: pick(g, 'teacherid', 'teacherId'),
        teacherid: pick(g, 'teacherid', 'teacherId'),
        teacherName: pick(g, 'teachername', 'teacherName') || '',
        teachername: pick(g, 'teachername', 'teacherName') || '',
        type: pick(g, 'type') || 'Til',
        subject: pick(g, 'subject') || '',
        description: pick(g, 'description') || '',
        avatar: pick(g, 'avatar') || null,
        createdAt: pick(g, 'createdat', 'createdAt'),
        createdat: pick(g, 'createdat', 'createdAt'),
        updatedAt: pick(g, 'updatedat', 'updatedAt'),
        updatedat: pick(g, 'updatedat', 'updatedAt'),
        // Bot token frontendga hech qachon to'liq qaytmaydi
        telegram: g.telegram ? { ...g.telegram, botToken: g.telegram.botToken ? '••••••••' : null, webhookUrl: undefined } : (g.telegram || null)
    };
}

// Bitta guruhni topish — admin tekshiruvi bilan
async function getGroup(id, userId, raw = false) {
    const { data, error } = await supabase
        .from('groups')
        .select('*')
        .eq('id', String(id))
        .maybeSingle();

    if (error) throw error;
    if (!data) return null;
    if (String(pick(data, 'admincustomerid', 'adminCustomerId')) !== String(userId)) return null;
    const out = outGroup(data);
    // Ichki ishlatish uchun (davomat yuborish, webhook, o'chirish) haqiqiy
    // shifrlangan token kerak — outGroup uni frontend uchun maskalaydi.
    if (raw && data.telegram) out.telegram = { ...data.telegram };
    return out;
}

// Frontend maskalangan token yuborsa ('••••••••' yoki '123456...abcd'),
// saqlangan token ishlatiladi
function isMaskedToken(t) {
    const v = String(t || '');
    return !v || v.includes('•') || v.includes('...');
}
function resolveBotToken(input, group) {
    if (!isMaskedToken(input)) return String(input).trim();
    const stored = group?.telegram?.botToken;
    return stored ? (decryptToken(stored) || '') : '';
}

// Bot token + chat tekshiruvi (guruh saqlanmagan bo'lsa ham ishlaydi)
async function verifyTelegramPayload(botToken, channelId) {
    const botVerify = await telegramBot.verifyBotToken(botToken);
    if (!botVerify.success) {
        return { ok: false, status: 400, body: { success: false, message: `❌ Bot Token noto'g'ri!\n\n${botVerify.error || ''}`, action: 'check_token' } };
    }
    const adminCheck = await telegramBot.checkBotIsAdmin(botToken, channelId);
    if (!adminCheck.success) {
        return { ok: false, status: 400, body: { success: false, message: adminCheck.error, action: adminCheck.action, botUsername: botVerify.botUsername } };
    }
    return {
        ok: true,
        botVerify, adminCheck,
        body: {
            success: true,
            message: `✅ Bot va chat tekshirildi!\n📱 Bot: @${botVerify.botUsername}\n💬 Chat: ${adminCheck.channelTitle || channelId} (bot admin)`,
            data: {
                bot: { id: botVerify.botId, username: botVerify.botUsername, name: botVerify.botName },
                channel: { id: adminCheck.channelId, title: adminCheck.channelTitle, type: adminCheck.chatType },
                permissions: {
                    canPostMessages: adminCheck.canPostMessages,
                    canEditMessages: adminCheck.canEditMessages,
                    canDeleteMessages: adminCheck.canDeleteMessages
                }
            }
        }
    };
}

// ============================================================
// POST /api/groups/telegram/verify — guruh hali saqlanmagan bo'lsa ham
// bot token + kanal/guruh ID ni tekshirish (saqlash shart emas)
// ============================================================
router.post('/telegram/verify', authAdminCustomer, async (req, res) => {
    try {
        const channelId = normalizeChannelId(req.body.channelId);
        const botToken = String(req.body.botToken || '').trim();
        if (!botToken || isMaskedToken(botToken)) {
            return res.status(400).json({ success: false, message: 'Bot token kiritilishi shart!', action: 'check_token' });
        }
        if (!channelId) {
            return res.status(400).json({ success: false, message: "Kanal yoki guruh ID noto'g'ri! Misol: -1001234567890 yoki @kanal_nomi", action: 'check_channel_id' });
        }
        const r = await verifyTelegramPayload(botToken, channelId);
        return res.status(r.ok ? 200 : r.status).json(r.body);
    } catch (error) {
        console.error('❌ Telegram verify (saqlanmagan guruh) xatosi:', error.message);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message });
    }
});

// ============================================================
// GET /api/groups — barcha guruhlar
// ============================================================
router.get('/', authAdminCustomer, async (req, res) => {
    try {
        const userId = req.userId;
        const { search, status, teacherId } = req.query;

        const { data: allGroups, error: gErr } = await supabase.from('groups').select('*').limit(1000);
        if (gErr) throw gErr;

        let list = (allGroups || [])
            .filter(g => String(pick(g, 'admincustomerid', 'adminCustomerId')) === String(userId))
            .map(outGroup);

        if (status && status !== 'all') list = list.filter(g => g.status === status);
        if (teacherId && teacherId !== 'all') {
            list = list.filter(g => String(pick(g, 'teacherid', 'teacherId')) === String(teacherId));
        }

        // createdat bo'yicha sort
        list.sort((a, b) => new Date(pick(b, 'createdat', 'createdAt') || 0) - new Date(pick(a, 'createdat', 'createdAt') || 0));

        if (search) {
            const q = search.toLowerCase();
            list = list.filter(g =>
                (g.name || '').toLowerCase().includes(q) ||
                (g.description || '').toLowerCase().includes(q) ||
                (g.subject || '').toLowerCase().includes(q) ||
                (g.type || '').toLowerCase().includes(q)
            );
        }

        const { data: allStudents } = await supabase.from('students').select('*').limit(1000);
        const { data: allTeachers } = await supabase.from('teachers').select('*').limit(1000);

        const studentMap = {};
        (allStudents || [])
            .filter(s => String(pick(s, 'admincustomerid', 'adminCustomerId')) === String(userId))
            .forEach(s => {
                studentMap[String(rowId(s))] = pick(s, 'fullname', 'fullName');
            });

        const teacherMap = {};
        (allTeachers || [])
            .filter(t => String(pick(t, 'admincustomerid', 'adminCustomerId')) === String(userId))
            .forEach(t => {
                teacherMap[String(rowId(t))] = pick(t, 'fullname', 'fullName');
            });

        const tenantStudents = (allStudents || []).filter(s => String(pick(s, 'admincustomerid', 'adminCustomerId')) === String(userId));
        list = list.map(g => {
            const idSet = new Set((Array.isArray(g.students) ? g.students : []).map(String));
            tenantStudents.forEach(st => {
                const gids = pick(st, 'groupids', 'groupIds');
                const gidList = Array.isArray(gids) ? gids.map(String) : (gids ? [String(gids)] : []);
                if (gidList.includes(String(g.id || g._id))) idSet.add(String(rowId(st)));
                else if (st.group && g.name && String(st.group).trim() === String(g.name).trim()) idSet.add(String(rowId(st)));
            });
            const ids = [...idSet];
            return {
                ...g,
                students: ids,
                studentCount: ids.length,
                teacherName: (g.teacherId && teacherMap[String(g.teacherId)]) || g.teacherName || "Noma'lum",
                studentNames: ids.map(sid => studentMap[String(sid)]).filter(Boolean)
            };
        });

        res.json({ success: true, count: list.length, data: list });
    } catch (error) {
        console.error('❌ Groups get:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// POST /api/groups — yangi guruh
// ============================================================
router.post('/', authAdminCustomer, async (req, res) => {
    try {
        const userId = req.userId;
        const { name, description, type, subject, teacherId, students, password, schedule } = req.body;

        if (!name || !name.trim()) {
            return res.status(400).json({ success: false, message: 'Guruh nomi majburiy!' });
        }

        const { data: allG, error: listErr } = await supabase.from('groups').select('*').limit(1000);
        if (listErr) throw listErr;

        const existing = (allG || []).find(g =>
            String(pick(g, 'admincustomerid', 'adminCustomerId')) === String(userId) &&
            g.name === name.trim()
        );
        if (existing) {
            return res.status(400).json({ success: false, message: 'Bu nom bilan guruh mavjud!' });
        }

        let teacherName = '';
        if (teacherId) {
            const { data: teacher } = await supabase
                .from('teachers')
                .select('*')
                .eq('id', String(teacherId))
                .maybeSingle();

            if (teacher && String(pick(teacher, 'admincustomerid', 'adminCustomerId')) === String(userId)) {
                teacherName = pick(teacher, 'fullname', 'fullName') || '';
            }
        }

        const studentIds = [];
        if (students && Array.isArray(students)) {
            for (const sid of students) {
                if (sid && !studentIds.includes(String(sid))) studentIds.push(String(sid));
            }
        }

        const newId = crypto.randomUUID();
        const nowIso = new Date().toISOString();

        const group = {
            id: newId,
            admincustomerid: String(userId),
            name: name.trim(),
            type: type ? String(type).trim() : 'Til',
            subject: subject ? String(subject).trim() : '',
            description: description ? String(description).trim() : '',
            teacherid: teacherId ? String(teacherId) : null,
            teachername: teacherName,
            students: studentIds,
            password: password ? String(password).trim() : '',
            schedule: Array.isArray(schedule) ? schedule : [],
            telegram: null,
            avatar: null,
            status: 'active',
            createdat: nowIso,
            updatedat: nowIso
        };

        const { data: created, error: insertErr } = await safeInsertGroup(group);
        if (insertErr) throw insertErr;

        if (studentIds.length > 0) {
            try {
                const { data: studs } = await supabase.from('students').select('*').in('id', studentIds);
                for (const s of (studs || [])) {
                    const gids = pick(s, 'groupids', 'groupIds');
                    await supabase.from('students').update({
                        groupids: addToIdArray(gids, newId),
                        updatedat: new Date().toISOString()
                    }).eq('id', String(rowId(s)));
                }
            } catch (syncErr) {
                console.warn('⚠️ Create student groupids sync xatosi:', syncErr.message);
            }
        }

        try {
            await syncGroupScheduleToStudents(supabase, {
                groupId: newId,
                groupName: group.name,
                schedule: group.schedule,
                studentIds,
                adminId: userId
            });
        } catch (schedErr) {
            console.warn('⚠️ Create schedule sync xatosi:', schedErr.message);
        }

        res.status(201).json({
            success: true,
            message: 'Guruh yaratildi!',
            data: outGroup(created || group)
        });
    } catch (error) {
        console.error('❌ Group create:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// POST /api/groups/:id/avatar — guruh profil rasmini yuklash
// ============================================================
router.post('/:id/avatar', authAdminCustomer, uploadLimiter, upload.single('avatar'), async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;

        if (!isR2Configured()) {
            return res.status(503).json({ success: false, message: 'R2 ulanmagan!' });
        }
        if (!id) {
            return res.status(400).json({ success: false, message: 'ID xato!' });
        }
        if (!req.file) {
            return res.status(400).json({ success: false, message: 'Rasm yuklanmadi!' });
        }

        const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/webm'];
        if (!allowedTypes.includes(req.file.mimetype)) {
            return res.status(400).json({ success: false, message: 'Faqat JPEG/PNG/WEBP/GIF/MP4/WEBM!' });
        }

        const group = await getGroup(id, userId);
        if (!group) {
            return res.status(404).json({ success: false, message: 'Guruh topilmadi!' });
        }

        if (group.avatar) {
            const oldKey = extractKeyFromUrl(group.avatar);
            if (oldKey) await deleteFromR2(oldKey);
        }

        const { publicUrl } = await processAndUploadAvatar(req.file.buffer, 'groups', id, req.file.mimetype);

        const { error: upErr } = await supabase
            .from('groups')
            .update({ avatar: publicUrl, updatedat: new Date().toISOString() })
            .eq('id', String(id));

        if (upErr) throw upErr;

        res.json({ success: true, message: 'Guruh rasmi yuklandi!', avatar: publicUrl });
    } catch (error) {
        console.error('❌ Group avatar upload:', error);
        res.status(500).json({ success: false, message: 'Rasm yuklanmadi: ' + error.message });
    }
});

// ============================================================
// DELETE /api/groups/:id/avatar — guruh profil rasmini o'chirish
// ============================================================
router.delete('/:id/avatar', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;

        if (!id) {
            return res.status(400).json({ success: false, message: 'ID xato!' });
        }

        const group = await getGroup(id, userId);
        if (!group) {
            return res.status(404).json({ success: false, message: 'Guruh topilmadi!' });
        }

        if (group.avatar) {
            const oldKey = extractKeyFromUrl(group.avatar);
            if (oldKey) await deleteFromR2(oldKey);
        }

        const { error: delErr } = await supabase
            .from('groups')
            .update({ avatar: null, updatedat: new Date().toISOString() })
            .eq('id', String(id));

        if (delErr) throw delErr;

        res.json({ success: true, message: "Guruh rasmi o'chirildi!" });
    } catch (error) {
        console.error('❌ Group avatar delete:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// GET /api/groups/:id — bitta guruh
// ============================================================
router.get('/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;

        if (!id) {
            return res.status(400).json({ success: false, message: 'ID xato!' });
        }

        const group = await getGroup(id, userId);
        if (!group) {
            return res.status(404).json({ success: false, message: 'Guruh topilmadi!' });
        }

        const studentIds = Array.isArray(group.students) ? group.students.map(String) : [];
        let students = [];
        if (studentIds.length > 0) {
            const { data } = await supabase.from('students').select('*').in('id', studentIds);
            students = (data || []).map(s => {
                const c = { ...s };
                delete c.password;
                return {
                    ...c,
                    id: String(rowId(s)),
                    _id: String(rowId(s)),
                    fullName: pick(s, 'fullname', 'fullName') || ''
                };
            });
        }

        group.studentDetails = students;
        group.studentCount = students.length;

        let stLessons = [];
        if (students.length > 0) {
            const { data } = await supabase
                .from('studentlessons')
                .select('*')
                .in('studentid', students.map(st => String(rowId(st))));
            stLessons = data || [];
        }

        const studentSchedules = {};
        students.forEach(st => {
            studentSchedules[String(rowId(st))] = [];
        });
        stLessons.forEach(l => {
            const sid = String(pick(l, 'studentid', 'studentId'));
            if (studentSchedules[sid]) {
                studentSchedules[sid].push({
                    day: l.day,
                    startTime: pick(l, 'starttime', 'startTime'),
                    endTime: pick(l, 'endtime', 'endTime')
                });
            }
        });
        group.studentSchedules = studentSchedules;

        if (group.teacherId) {
            const { data: teacher } = await supabase
                .from('teachers')
                .select('*')
                .eq('id', String(group.teacherId))
                .maybeSingle();

            if (teacher) {
                const tc = { ...teacher };
                delete tc.password;
                group.teacherDetails = tc;
                if (!group.teacherName) {
                    group.teacherName = pick(teacher, 'fullname', 'fullName') || '';
                }
            } else {
                group.teacherDetails = null;
            }
        }

        res.json({ success: true, data: group });
    } catch (error) {
        console.error('❌ Group get:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// PUT /api/groups/:id — guruhni yangilash
// ============================================================
router.put('/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const { name, description, type, subject, teacherId, students, password, schedule, status } = req.body;

        if (!id) {
            return res.status(400).json({ success: false, message: 'ID xato!' });
        }

        const existingGroup = await getGroup(id, userId);
        if (!existingGroup) {
            return res.status(404).json({ success: false, message: 'Guruh topilmadi!' });
        }

        if (name && name.trim() !== existingGroup.name) {
            const { data: allG, error: listErr } = await supabase.from('groups').select('*').limit(1000);
            if (listErr) throw listErr;

            const duplicate = (allG || []).find(g =>
                String(pick(g, 'admincustomerid', 'adminCustomerId')) === String(userId) &&
                g.name === name.trim() &&
                String(rowId(g)) !== String(id)
            );
            if (duplicate) {
                return res.status(400).json({ success: false, message: 'Bu nom bilan boshqa guruh mavjud!' });
            }
        }

        let teacherName = existingGroup.teacherName || '';
        let newTeacherId = existingGroup.teacherId;

        if (teacherId !== undefined) {
            if (teacherId) {
                const { data: teacher } = await supabase
                    .from('teachers')
                    .select('*')
                    .eq('id', String(teacherId))
                    .maybeSingle();

                if (teacher && String(pick(teacher, 'admincustomerid', 'adminCustomerId')) === String(userId)) {
                    teacherName = pick(teacher, 'fullname', 'fullName') || '';
                    newTeacherId = String(teacherId);
                } else {
                    newTeacherId = String(teacherId);
                }
            } else {
                newTeacherId = null;
                teacherName = '';
            }
        }

        const previousStudentIds = (Array.isArray(existingGroup.students) ? existingGroup.students : []).map(String);
        let studentIds = previousStudentIds;
        if (students !== undefined && Array.isArray(students)) {
            studentIds = [...new Set(students.filter(Boolean).map(sid => String(sid)))];
        }

        const updateData = {
            name: name?.trim() || existingGroup.name,
            type: type !== undefined ? String(type).trim() : (existingGroup.type || 'Til'),
            subject: subject !== undefined ? String(subject).trim() : (existingGroup.subject || ''),
            description: description !== undefined ? String(description).trim() : (existingGroup.description || ''),
            teacherid: newTeacherId ? String(newTeacherId) : null,
            teachername: teacherName,
            students: studentIds,
            password: password !== undefined ? String(password).trim() : (existingGroup.password || ''),
            schedule: Array.isArray(schedule) ? schedule : (Array.isArray(existingGroup.schedule) ? existingGroup.schedule : []),
            status: status || existingGroup.status || 'active',
            updatedat: new Date().toISOString()
        };

        const { error: upErr } = await safeUpdateGroup(id, updateData);
        if (upErr) throw upErr;

        const keep = new Set(studentIds.map(String));
        const removedStudentIds = previousStudentIds.filter(sid => !keep.has(String(sid)));

        try {
            if (removedStudentIds.length > 0) {
                const { data: removed } = await supabase.from('students').select('*').in('id', removedStudentIds);
                for (const s of (removed || [])) {
                    await supabase.from('students').update({
                        groupids: removeFromIdArray(pick(s, 'groupids', 'groupIds'), id),
                        updatedat: new Date().toISOString()
                    }).eq('id', String(rowId(s)));
                }
            }

            if (studentIds.length > 0) {
                const { data: added } = await supabase.from('students').select('*').in('id', studentIds);
                for (const s of (added || [])) {
                    await supabase.from('students').update({
                        groupids: addToIdArray(pick(s, 'groupids', 'groupIds'), id),
                        updatedat: new Date().toISOString()
                    }).eq('id', String(rowId(s)));
                }
            }
        } catch (stSyncErr) {
            console.warn('⚠️ Update student groupids sync xatosi:', stSyncErr.message);
        }

        try {
            await syncGroupScheduleToStudents(supabase, {
                groupId: id,
                groupName: updateData.name,
                schedule: updateData.schedule,
                studentIds,
                removedStudentIds,
                adminId: userId
            });
        } catch (schedErr) {
            console.warn('⚠️ Update schedule sync xatosi:', schedErr.message);
        }

        const updated = await getGroup(id, userId);
        res.json({ success: true, message: 'Yangilandi!', data: updated });
    } catch (error) {
        console.error('❌ Group update:', error);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message, error: error.message });
    }
});

// ============================================================
// DELETE /api/groups/:id — guruhni o'chirish
// ============================================================
router.delete('/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;

        if (!id) {
            return res.status(400).json({ success: false, message: 'ID xato!' });
        }

        const group = await getGroup(id, userId);
        if (!group) {
            return res.status(404).json({ success: false, message: 'Guruh topilmadi!' });
        }

        if (group.avatar) {
            try {
                const avatarKey = extractKeyFromUrl(group.avatar);
                if (avatarKey) await deleteFromR2(avatarKey);
            } catch (e) {
                console.warn('⚠️ Guruh avatar R2 o\'chirish xatosi:', e.message);
            }
        }

        if (group.telegram?.botToken) {
            try {
                await telegramBot.deleteWebhook(decryptToken(group.telegram.botToken) || group.telegram.botToken);
                console.log(`🗑 Webhook o'chirildi: @${group.telegram.botUsername}`);
            } catch (e) {
                console.warn('⚠️ Webhook o\'chirish xatosi:', e.message);
            }
        }

        try {
            const { data: studs } = await supabase.from('students').select('*').limit(1000);
            for (const s of (studs || []).filter(x => String(pick(x, 'admincustomerid', 'adminCustomerId')) === String(userId))) {
                const rawGids = pick(s, 'groupids', 'groupIds');
                const gids = Array.isArray(rawGids) ? rawGids.map(String) : [];
                if (gids.includes(String(id))) {
                    await supabase.from('students').update({
                        groupids: removeFromIdArray(rawGids, id),
                        updatedat: new Date().toISOString()
                    }).eq('id', String(rowId(s)));
                }
            }
        } catch (stErr) {
            console.warn('⚠️ Delete student groupids tozalash xatosi:', stErr.message);
        }

        try {
            await syncGroupScheduleToStudents(supabase, {
                groupId: id,
                groupName: group.name,
                schedule: [],
                studentIds: [],
                removedStudentIds: group.students || [],
                adminId: userId
            });
        } catch (schedErr) {
            console.warn('⚠️ Delete schedule sync tozalash xatosi:', schedErr.message);
        }

        const { error: delErr } = await supabase.from('groups').delete().eq('id', String(id));
        if (delErr) throw delErr;

        await supabase.from('lessonnotifications').delete().eq('groupid', String(id));
        await supabase.from('groupattendancelogs').delete().eq('groupid', String(id));

        res.json({ success: true, message: "Guruh o'chirildi!" });
    } catch (error) {
        console.error('❌ Group delete:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// GET /api/groups/:id/stats — guruh statistikasi
// ============================================================
router.get('/:id/stats', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;

        if (!id) {
            return res.status(400).json({ success: false, message: 'ID xato!' });
        }

        const group = await getGroup(id, userId);
        if (!group) {
            return res.status(404).json({ success: false, message: 'Guruh topilmadi!' });
        }

        const today = getTashkentDateStr();
        const studentIds = Array.isArray(group.students) ? group.students : [];
        let attendances = [];
        if (studentIds.length > 0) {
            const { data } = await supabase
                .from('attendances')
                .select('*')
                .in('studentid', studentIds)
                .eq('date', today);
            attendances = data || [];
            primeAttendanceStatusColumn(attendances);
        }

        const stats = {
            totalStudents: studentIds.length,
            present: attendances.filter(a => attStatusOf(a) === 'present').length,
            absent: attendances.filter(a => attStatusOf(a) === 'absent').length,
            absent_reason: attendances.filter(a => attStatusOf(a) === 'absent_reason').length,
            notMarked: Math.max(0, studentIds.length - attendances.length)
        };

        res.json({ success: true, data: stats });
    } catch (error) {
        console.error('❌ Group stats:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// POST /api/groups/:id/telegram/verify — bot + kanal/guruh tekshirish
// ============================================================
router.post('/:id/telegram/verify', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const channelId = normalizeChannelId(req.body.channelId);

        const group = await getGroup(id, userId, true);
        if (!group) {
            return res.status(404).json({ success: false, message: 'Guruh topilmadi!' });
        }

        const botToken = resolveBotToken(req.body.botToken, group);
        if (!botToken) {
            return res.status(400).json({ success: false, message: 'Bot token kiritilishi shart!', action: 'check_token' });
        }
        if (!channelId) {
            return res.status(400).json({ success: false, message: "Kanal yoki guruh ID noto'g'ri! Misol: -1001234567890 yoki @kanal_nomi", action: 'check_channel_id' });
        }

        const r = await verifyTelegramPayload(botToken, channelId);
        return res.status(r.ok ? 200 : r.status).json(r.body);
    } catch (error) {
        console.error('❌ Guruh telegram verify xatosi:', error.message);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message });
    }
});

// ============================================================
// POST /api/groups/:id/telegram/save — bot + kanal/guruh saqlash
// ============================================================
router.post('/:id/telegram/save', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const { groupId, chatType } = req.body;
        const channelId = normalizeChannelId(req.body.channelId);

        if (!id) {
            return res.status(400).json({ success: false, message: 'ID xato!' });
        }

        const targetChannelId = channelId || '';
        const targetGroupId = groupId ? String(groupId).trim() : '';

        if ((!targetChannelId && !targetGroupId)) {
            return res.status(400).json({
                success: false,
                message: 'Bot token va kamida bitta (Kanal yoki Guruh) ID majburiy!'
            });
        }

        const group = await getGroup(id, userId, true);
        if (!group) {
            return res.status(404).json({ success: false, message: 'Guruh topilmadi!' });
        }

        // Maskalangan token kelsa saqlangan token ishlatiladi
        const botToken = resolveBotToken(req.body.botToken, group);
        if (!botToken) {
            return res.status(400).json({ success: false, message: 'Bot token kiritilishi shart!', action: 'check_token' });
        }

        const botVerify = await telegramBot.verifyBotToken(botToken);
        if (!botVerify.success) {
            return res.status(400).json({
                success: false,
                message: "❌ Bot Token noto'g'ri!",
                action: 'check_token'
            });
        }

        let channelTitle = '';
        let groupTitle = '';
        let detectedChatType = chatType || 'channel';

        if (targetChannelId) {
            const adminCheck = await telegramBot.checkBotIsAdmin(botToken, targetChannelId);
            if (!adminCheck.success) {
                return res.status(400).json({
                    success: false,
                    message: `⚠️ Chat xatosi: ${adminCheck.error}`,
                    action: adminCheck.action,
                    botUsername: botVerify.botUsername
                });
            }
            channelTitle = adminCheck.channelTitle;
            if (!chatType && adminCheck.chatType) {
                detectedChatType = adminCheck.chatType === 'channel' ? 'channel' : 'group';
            }
        }

        if (targetGroupId) {
            const adminCheck = await telegramBot.checkBotIsAdmin(botToken, targetGroupId);
            if (!adminCheck.success) {
                return res.status(400).json({
                    success: false,
                    message: `⚠️ Guruh xatosi: ${adminCheck.error}`,
                    action: adminCheck.action,
                    botUsername: botVerify.botUsername
                });
            }
            groupTitle = adminCheck.channelTitle;
        }

        const webhookBaseUrl = process.env.BASE_URL || 'https://cloud-api-lb.xojiakbarxasanboyev28.workers.dev';
        const webhookResult = await telegramBot.setupWebhookForBot(botToken, webhookBaseUrl);

        if (!webhookResult.success) {
            return res.status(500).json({
                success: false,
                message: `❌ Webhook o'rnatilmadi!\n\n${webhookResult.error}`,
                action: 'check_webhook'
            });
        }

        const telegramData = {
            ...(group.telegram || {}),
            botToken: encryptToken(botToken),
            botUsername: botVerify.botUsername,
            botName: botVerify.botName,
            botId: botVerify.botId,
            chatType: detectedChatType,
            channelId: targetChannelId || targetGroupId || null,
            channelTitle: channelTitle || groupTitle || null,
            groupId: targetGroupId || null,
            groupTitle: groupTitle || null,
            verified: true,
            lastVerified: new Date().toISOString(),
            enabled: true,
            webhookSetAt: new Date().toISOString()
        };

        const { error: tgUpErr } = await supabase
            .from('groups')
            .update({ telegram: telegramData, updatedat: new Date().toISOString() })
            .eq('id', String(id));

        if (tgUpErr) throw tgUpErr;

        return res.json({
            success: true,
            message: `✅ Telegram sozlamalari saqlandi!\n\n📱 Bot: @${botVerify.botUsername}\n🔗 Webhook: O'rnatildi`,
            telegram: {
                botUsername: botVerify.botUsername,
                botName: botVerify.botName,
                chatType: detectedChatType,
                channelId: telegramData.channelId,
                channelTitle: telegramData.channelTitle,
                groupId: telegramData.groupId,
                groupTitle: telegramData.groupTitle,
                verified: true,
                webhookSet: true
            }
        });
    } catch (error) {
        console.error('❌ Guruh telegram save xatosi:', error);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message });
    }
});

// ============================================================
// DELETE /api/groups/:id/telegram — bot sozlamalarini o'chirish
// ============================================================
router.delete('/:id/telegram', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;

        if (!id) {
            return res.status(400).json({ success: false, message: 'ID xato!' });
        }

        const group = await getGroup(id, userId, true);
        if (!group) {
            return res.status(404).json({ success: false, message: 'Guruh topilmadi!' });
        }

        if (group.telegram?.botToken) {
            try {
                await telegramBot.deleteWebhook(decryptToken(group.telegram.botToken) || group.telegram.botToken);
                console.log(`🗑 Webhook o'chirildi: @${group.telegram.botUsername}`);
            } catch (e) {
                console.warn('⚠️ Webhook o\'chirish xatosi:', e.message);
            }
        }

        const { error: delTgErr } = await supabase
            .from('groups')
            .update({ telegram: null, updatedat: new Date().toISOString() })
            .eq('id', String(id));

        if (delTgErr) throw delTgErr;

        res.json({ success: true, message: "Telegram sozlamalari o'chirildi!" });
    } catch (error) {
        console.error('❌ Guruh telegram o\'chirish xatosi:', error);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message });
    }
});

// ============================================================
// GET /api/groups/:id/telegram/webhook-status — webhook holati
// ============================================================
router.get('/:id/telegram/webhook-status', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;

        if (!id) {
            return res.status(400).json({ success: false, message: 'ID xato!' });
        }

        const group = await getGroup(id, userId, true);
        if (!group) {
            return res.status(404).json({ success: false, message: 'Guruh topilmadi!' });
        }

        if (!group.telegram?.botToken) {
            return res.json({
                success: true,
                webhook: { set: false, reason: 'Bot sozlanmagan' }
            });
        }

        const info = await telegramBot.getWebhookInfo(group.telegram.botToken);
        if (!info.success) {
            return res.json({
                success: true,
                webhook: { set: false, error: info.error }
            });
        }

        const isCorrectUrl = info.info.url && info.info.url.includes('/api/telegram/webhook/');

        return res.json({
            success: true,
            webhook: {
                set: !!info.info.url,
                url: info.info.url ? info.info.url.replace(group.telegram.botToken, '***') : '',
                correctFormat: isCorrectUrl,
                pendingUpdates: info.info.pendingUpdateCount || 0,
                lastErrorMessage: info.info.lastErrorMessage || null,
                lastErrorDate: info.info.lastErrorDate || null
            }
        });
    } catch (error) {
        console.error('❌ Webhook status xatosi:', error);
        res.status(500).json({ success: false, message: 'Server xatosi: ' + error.message });
    }
});

// ============================================================
// POST /api/groups/:id/attendance/send — Telegramga yuborish
// ============================================================
router.post('/:id/attendance/send', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const { date } = req.body;
        let { attendance } = req.body;

        if (!id) {
            return res.status(400).json({ success: false, message: 'ID xato!' });
        }

        if (!date) {
            return res.status(400).json({ success: false, message: 'Sana majburiy!' });
        }

        // attendance body'da kelmasa bazadagi saqlangan davomat olinadi
        // (guruh kartasi/modal faqat {date} yuboradi)
        if (!attendance || !Array.isArray(attendance) || attendance.length === 0) {
            const { data: attRows } = await supabase.from('attendances').select('*').limit(1000);
            attendance = (attRows || [])
                .filter(a => String(a.date).split('T')[0] === String(date).split('T')[0]
                    && attTypeOf(a) === 'student'
                    && String(pick(a, 'groupid', 'groupId') || '') === String(id)
                    && pick(a, 'studentid', 'studentId'))
                .map(a => ({
                    studentId: String(pick(a, 'studentid', 'studentId')),
                    attendance: attStatusOf(a),
                    reason: a.reason || ''
                }))
                .filter(a => a.attendance);
            if (attendance.length === 0) {
                return res.status(400).json({
                    success: false,
                    message: "Bu guruh uchun shu kunda davomat belgilanmagan! Avval davomatni belgilang va Saqlang."
                });
            }
        }

        const group = await getGroup(id, userId, true);
        if (!group) {
            return res.status(404).json({ success: false, message: 'Guruh topilmadi!' });
        }

        const existingLock = await findLock(userId, date, 'students', String(id));
        if (existingLock) {
            return res.status(400).json({
                success: false,
                message: 'Bu guruh davomati allaqachon yuborilgan va muzlatilgan.',
                locked: true,
                lock: lockView(existingLock)
            });
        }

        const { data: admin } = await supabase
            .from('admincustomers')
            .select('*')
            .eq('id', String(userId))
            .maybeSingle();

        // FAQAT shu guruhning boti (Guruhlar paneli); asosiy botga fallback yo'q
        if (!group.telegram?.botToken) {
            return res.status(400).json({ success: false, message: 'Guruhlar panelida bot ulanmagan! Guruh kartasida bot token va kanal/guruh ID ni ulang.', action: 'setup_telegram' });
        }

        const studentIds = attendance.map(a => a.studentId).filter(Boolean);
        let students = [];
        if (studentIds.length > 0) {
            const { data } = await supabase.from('students').select('*').in('id', studentIds);
            students = data || [];
        }

        let teacher = null;
        if (group.teacherId) {
            const { data } = await supabase
                .from('teachers')
                .select('*')
                .eq('id', String(group.teacherId))
                .maybeSingle();
            teacher = data || null;
        }

        let telegramUsers = [];
        if (studentIds.length > 0) {
            const { data } = await supabase
                .from('telegramusers')
                .select('*')
                .in('linkedentityid', studentIds)
                .eq('usertype', 'student')
                .eq('isactive', true);

            telegramUsers = (data || []).filter(u =>
                String(pick(u, 'admincustomerid', 'adminCustomerId')) === String(userId)
            );
        }

        let teacherTelegramUser = null;
        if (teacher) {
            const { data } = await supabase
                .from('telegramusers')
                .select('*')
                .eq('linkedentityid', String(rowId(teacher)))
                .eq('usertype', 'teacher')
                .eq('isactive', true)
                .maybeSingle();

            if (data && String(pick(data, 'admincustomerid', 'adminCustomerId')) === String(userId)) {
                teacherTelegramUser = data;
            }
        }

        const result = await telegramBot.sendGroupAttendance({
            group, date, attendance, students, teacher, admin, telegramUsers, teacherTelegramUser
        });

        if (result.success) {
            try {
                await safeWrite({
                    table: 'groupattendancelogs', op: 'insert',
                    payload: {
                        id: crypto.randomUUID(),
                        groupid: String(id),
                        admincustomerid: String(userId),
                        date,
                        attendance,
                        telegramsentat: new Date().toISOString(),
                        telegramresult: {
                            channel: result.channel,
                            group: result.group,
                            students: result.students,
                            teacher: result.teacher
                        },
                        createdat: new Date().toISOString()
                    },
                    required: ['id', 'groupid', 'admincustomerid', 'date'],
                    aliases: {
                        admincustomerid: ['admin_id', 'admincustomer_id'],
                        groupid: ['group_id'],
                        attendance: ['attendances', 'data', 'details', 'snapshot'],
                        telegramsentat: ['telegram_sent_at'],
                        telegramresult: ['telegram_result'],
                        createdat: ['created_at']
                    }
                });
            } catch (logErr) {
                console.error('❌ groupattendancelogs yozilmadi:', logErr.message);
            }

            let lockSaved = true;
            const sentAtIso = new Date().toISOString();
            const personalMessages = [
                ...((result.students && result.students.messages) || []),
                ...(result.teacher && result.teacher.sent && result.teacher.messageId
                    ? [{ telegramId: result.teacher.chatId, messageId: result.teacher.messageId, studentName: 'O\'qituvchi' }]
                    : [])
            ];
            const dl = await resolveEditDeadline({ userId, lockType: 'students', groupId: String(id), date, group });
            try {
                await insertLock({
                    id: crypto.randomUUID(),
                    admincustomerid: String(userId),
                    groupid: String(id),
                    date,
                    locktype: 'students',
                    editdeadline: dl.deadline ? dl.deadline.toISOString() : null,
                    editdeadlinesource: dl.source,
                    lockedat: sentAtIso,
                    lockedby: String(userId),
                    sentat: sentAtIso,
                    telegrammessageid: result.channel ? result.channel.messageId : null,
                    telegramchatid: result.channel ? result.channel.chatId : null,
                    personalmessages: personalMessages,
                    snapshot: { groupId: String(id), attendance, sentAt: sentAtIso }
                });
            } catch (lockErr) {
                lockSaved = false;
                console.error('❌ Guruh davomat lock saqlanmadi:', lockErr.message);
            }

            ensureAbsenceWarnings(userId, { personType: 'student', monthKey: monthKeyOfDate(date) || undefined }).catch(() => {});
            return res.json({
                success: true,
                lockSaved,
                locked: true,
                lock: lockView({
                    date, locktype: 'students', groupid: String(id),
                    lockedat: sentAtIso, sentat: sentAtIso,
                    editdeadline: dl.deadline ? dl.deadline.toISOString() : null,
                    editdeadlinesource: dl.source,
                    telegrammessageid: result.channel ? result.channel.messageId : null,
                    telegramchatid: result.channel ? result.channel.chatId : null,
                    personalmessages: personalMessages
                }),
                message: 'Davomat yuborildi va muzlatildi! Tahrirlash keyingi darsgacha' + (dl.deadline ? ' (' + formatDeadlineUz(dl.deadline) + ' gacha)' : '') + ' mumkin.',
                result: {
                    channel: result.channel,
                    group: result.group,
                    students: result.students,
                    teacher: result.teacher
                }
            });
        } else {
            return res.status(500).json({
                success: false,
                message: result.error || 'Yuborishda xatolik!',
                result
            });
        }
    } catch (error) {
        console.error('❌ Guruh davomat yuborish xatosi:', error);
        res.status(500).json({
            success: false,
            message: 'Server xatosi: ' + error.message,
            error: error.message
        });
    }
});

// ============================================================
// GET /api/groups/:id/attendance/history — davomat tarixi
// ============================================================
router.get('/:id/attendance/history', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;
        const { limit = 30 } = req.query;

        if (!id) {
            return res.status(400).json({ success: false, message: 'ID xato!' });
        }

        const group = await getGroup(id, userId);
        if (!group) {
            return res.status(404).json({ success: false, message: 'Guruh topilmadi!' });
        }

        const { data: logs } = await supabase
            .from('groupattendancelogs')
            .select('*')
            .eq('groupid', String(id))
            .order('date', { ascending: false })
            .order('telegramsentat', { ascending: false })
            .limit(parseInt(limit, 10) || 30);

        res.json({
            success: true,
            count: (logs || []).length,
            data: logs || []
        });
    } catch (error) {
        console.error('❌ Guruh davomat tarixi xatosi:', error);
        res.status(500).json({
            success: false,
            message: 'Server xatosi: ' + error.message
        });
    }
});


// Davomat yozish: utils/safeWrite ('attendance' ustuni yo'q — holat
// 'status'ga yoziladi, phantom ustunlar alias/tashlash bilan o'tiladi)
const safeAttInsert = safeAttendanceInsert;
const safeAttUpdate = safeAttendanceUpdate;

// ============================================================
// POST /api/groups/:id/attendance/save — guruh davomatini saqlash
// ============================================================
router.post('/:id/attendance/save', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const { date } = req.body;
        let { attendance } = req.body;
        const userId = req.userId;

        if (!id) {
            return res.status(400).json({ success: false, message: 'ID xato!' });
        }

        if (!date || !attendance || !Array.isArray(attendance)) {
            return res.status(400).json({ success: false, message: 'Sana va davomat majburiy!' });
        }

        const group = await getGroup(id, userId);
        if (!group) {
            return res.status(404).json({ success: false, message: 'Guruh topilmadi!' });
        }

        if (req.body.scheduleGate && !req.body.scheduleOverride && !hasScheduleOn(group.schedule, date)) {
            return res.status(403).json({ success: false, scheduleLocked: true, message: 'Bugun dars kuni emas. Davomat qilish uchun avval qulfni oching.' });
        }

        const lock = await findLock(userId, date, 'students', String(id));

        if (lock) {
            return res.status(403).json({
                success: false,
                message: lockCanEdit(lock)
                    ? 'Davomat yuborilgan va muzlatilgan. Tahrirlash uchun avval Tahrirlash tugmasini bosing.'
                    : 'Keyingi dars vaqti o\'tgan. Davomat to\'liq muzlagan, tahrirlash mumkin emas!',
                locked: true,
                editExpired: !lockCanEdit(lock),
                lock: lockView(lock)
            });
        }

        let savedCount = 0;
        const errors = [];

        for (const att of attendance) {
            try {
                const { studentId, attendance: status, reason } = att;
                if (!studentId || !status) continue;

                const { data: student } = await supabase
                    .from('students')
                    .select('*')
                    .eq('id', String(studentId))
                    .eq('admincustomerid', String(userId))
                    .maybeSingle();

                if (!student) continue;

                await supabase
                    .from('attendances')
                    .delete()
                    .eq('studentid', String(studentId))
                    .eq('date', date)
                    .eq('type', 'student')
                    .is('groupid', null);

                let upErr = null;
                try {
                    await safeAttendanceUpsert({
                        id: crypto.randomUUID(),
                        studentid: String(studentId),
                        teacherid: pick(student, 'teacherid', 'teacherId') || null,
                        staffid: null,
                        groupid: String(id),
                        date,
                        ...attStatusField(status),
                        type: 'student',
                        reason: (status === 'absent_reason' && reason) ? String(reason).trim() : '',
                        admincustomerid: String(userId),
                        updatedat: new Date().toISOString(),
                        createdat: new Date().toISOString()
                    }, 'studentid,date,type,groupid');
                } catch (e) {
                    upErr = e;
                }

                if (upErr) {
                    const { data: ex } = await supabase
                        .from('attendances')
                        .select('*')
                        .eq('studentid', String(studentId))
                        .eq('date', date)
                        .eq('type', 'student')
                        .eq('groupid', String(id))
                        .maybeSingle();

                    if (ex) {
                        await safeAttUpdate(rowId(ex), {
                            teacherid: pick(student, 'teacherid', 'teacherId') || null,
                            ...attStatusField(status),
                            reason: (status === 'absent_reason' && reason) ? String(reason).trim() : '',
                            updatedat: new Date().toISOString()
                        });
                    } else {
                        await safeAttInsert({
                            id: crypto.randomUUID(),
                            studentid: String(studentId),
                            teacherid: pick(student, 'teacherid', 'teacherId') || null,
                            staffid: null,
                            groupid: String(id),
                            date,
                            ...attStatusField(status),
                            type: 'student',
                            reason: (status === 'absent_reason' && reason) ? String(reason).trim() : '',
                            admincustomerid: String(userId),
                            createdat: new Date().toISOString(),
                            updatedat: new Date().toISOString()
                        });
                    }
                }

                savedCount++;
            } catch (err) {
                errors.push({ studentId: att.studentId, error: err.message });
            }
        }

        if (savedCount === 0 && errors.length > 0) {
            return res.status(500).json({
                success: false,
                message: 'Davomat saqlanmadi: ' + errors[0].error,
                savedCount, errors
            });
        }
        ensureAbsenceWarnings(userId, { personType: 'student', monthKey: monthKeyOfDate(date) || undefined }).catch(() => {});
        res.json({
            success: true,
            message: `✅ ${savedCount} ta o'quvchi davomati saqlandi!`,
            savedCount,
            errors: errors.length > 0 ? errors : undefined
        });
    } catch (error) {
        console.error('❌ Group attendance save xatosi:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!', error: error.message });
    }
});

// ============================================================
// GET /api/groups/:id/attendance/lock-status — davomat lock holati
// ============================================================
router.get('/:id/attendance/lock-status', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const { date } = req.query;
        const userId = req.userId;

        if (!id) {
            return res.status(400).json({ success: false, message: 'ID xato!' });
        }

        if (!date) {
            return res.status(400).json({ success: false, message: 'Sana majburiy!' });
        }

        const group = await getGroup(id, userId);
        if (!group) {
            return res.status(404).json({ success: false, message: 'Guruh topilmadi!' });
        }

        const lock = await findLock(userId, date, 'students', String(id));

        res.json({
            success: true,
            locked: !!lock,
            lock: lockView(lock)
        });
    } catch (error) {
        console.error('❌ Lock status xatosi:', error);
        res.status(500).json({ success: false, message: 'Server xatosi!' });
    }
});

module.exports = router;
