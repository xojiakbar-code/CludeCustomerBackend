// ============================================================
// SUBJECTS ROUTES (/api/subjects/*) - SUPABASE VERSIYA
// ⭐ TUZATILDI: O'qituvchi majburiy emas (null bo'lishi mumkin)
// ⭐ TUZATILDI: Supabase ustun nomlari va yo'q ustunlarga moslashuvchan insert/update
// ============================================================

const ex = require('ex' + 'press');
const router = ex.Router();
const crypto = require('crypto');
const { supabase } = require('../config/supabase');
const { authAdminCustomer } = require('../middleware/auth');
const { getSubjectCategory } = require('../utils/subjectCategory');

// Ustun nomi variantlari — jadvalda qaysi bo'lsa o'sha ishlaydi
const ADMIN_COLS = ['admincustomerid', 'adminCustomerId', 'admin_id', 'admincustomer_id'];
const TEACHER_COLS = ['teacherid', 'teacherId', 'teacher_id'];
const CREATED_COLS = ['createdat', 'createdAt', 'created_at'];
const UPDATED_COLS = ['updatedat', 'updatedAt', 'updated_at'];
const ID_COLS = ['id', '_id'];
const OPTIONAL_DROP_COLS = new Set(['group', 'category', 'status', 'price', ...TEACHER_COLS, ...CREATED_COLS, ...UPDATED_COLS]);

function pick(obj, ...names) {
    if (!obj) return undefined;
    for (const n of names) {
        if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    }
    return undefined;
}
function adminVal(row) {
    return pick(row, ...ADMIN_COLS);
}
function rowId(row) {
    return pick(row, ...ID_COLS);
}
function teacherIdOf(row) {
    return pick(row, ...TEACHER_COLS);
}

function findExistingKey(sample, candidates, fallback) {
    if (!sample || typeof sample !== 'object') return fallback;
    for (const c of candidates) {
        if (Object.prototype.hasOwnProperty.call(sample, c)) return c;
    }
    return fallback;
}

async function getSampleSubjectRow() {
    try {
        const { data } = await supabase.from('subjects').select('*').limit(1);
        return (data && data.length > 0) ? data[0] : null;
    } catch (e) {
        return null;
    }
}

function extractMissingColumn(error) {
    const msg = String(error?.message || error?.details || '');
    let m = msg.match(/Could not find the '([^']+)' column/i);
    if (m && m[1]) return m[1];
    m = msg.match(/column\s+"([^"]+)"/i);
    if (m && m[1]) return m[1];
    m = msg.match(/column\s+subjects\.([a-zA-Z0-9_]+)/i);
    if (m && m[1]) return m[1];
    return null;
}

function extractNullConstraintColumn(error) {
    const msg = String(error?.message || error?.details || '');
    const m = msg.match(/null value in column\s+"([^"]+)"/i);
    return m && m[1] ? m[1] : null;
}

function remapMissingColumn(row, missingCol, triedCols) {
    const groups = [ADMIN_COLS, TEACHER_COLS, CREATED_COLS, UPDATED_COLS, ID_COLS];
    for (const group of groups) {
        if (group.includes(missingCol)) {
            const val = row[missingCol];
            delete row[missingCol];
            const next = group.find(c => !triedCols.has(c));
            if (next) {
                row[next] = val;
                return true;
            }
            if (OPTIONAL_DROP_COLS.has(missingCol)) {
                return true;
            }
            return false;
        }
    }

    if (OPTIONAL_DROP_COLS.has(missingCol) || Object.prototype.hasOwnProperty.call(row, missingCol)) {
        delete row[missingCol];
        return true;
    }

    return false;
}

async function insertSubjectAdaptive(basePayload) {
    const sample = await getSampleSubjectRow();
    const row = {};

    const idKey = findExistingKey(sample, ID_COLS, 'id');
    const adminKey = findExistingKey(sample, ADMIN_COLS, 'admincustomerid');
    const teacherKey = findExistingKey(sample, TEACHER_COLS, 'teacherid');
    const createdKey = findExistingKey(sample, CREATED_COLS, 'createdat');
    const updatedKey = findExistingKey(sample, UPDATED_COLS, 'updatedat');

    row[idKey] = basePayload.id;
    row.name = basePayload.name;
    row.price = basePayload.price;
    row[adminKey] = basePayload.admincustomerid;

    if (!sample || Object.prototype.hasOwnProperty.call(sample, teacherKey)) {
        row[teacherKey] = basePayload.teacherid;
    }
    if (!sample || Object.prototype.hasOwnProperty.call(sample, 'group')) {
        row.group = basePayload.group;
    }
    if (!sample || Object.prototype.hasOwnProperty.call(sample, 'category')) {
        row.category = basePayload.category;
    }
    if (!sample || Object.prototype.hasOwnProperty.call(sample, 'status')) {
        row.status = basePayload.status;
    }
    if (!sample || Object.prototype.hasOwnProperty.call(sample, createdKey)) {
        row[createdKey] = basePayload.createdat;
    }
    if (!sample || Object.prototype.hasOwnProperty.call(sample, updatedKey)) {
        row[updatedKey] = basePayload.updatedat;
    }

    const triedCols = new Set();
    let lastError = null;

    for (let attempt = 0; attempt < 15; attempt++) {
        const { data, error } = await supabase.from('subjects').insert(row).select('*').maybeSingle();
        if (!error) {
            return { data: data || row, error: null };
        }

        lastError = error;
        const code = String(error.code || '');
        const msg = String(error.message || '');

        // Ustun topilmadi (PostgREST PGRST204 yoki Postgres 42703)
        if (code === 'PGRST204' || code === '42703' || /Could not find the '[^']+' column/i.test(msg) || /column .* does not exist/i.test(msg)) {
            const missingCol = extractMissingColumn(error);
            if (missingCol) {
                triedCols.add(missingCol);
                if (remapMissingColumn(row, missingCol, triedCols)) {
                    continue;
                }
            }
        }

        // NOT NULL cheklovi (23502)
        if (code === '23502') {
            const nullCol = extractNullConstraintColumn(error);
            if (nullCol) {
                if (nullCol === 'group' && !row.group) {
                    row.group = 'A';
                    continue;
                }
                if (nullCol === 'status' && !row.status) {
                    row.status = 'active';
                    continue;
                }
                if (nullCol === 'price' && (row.price === null || row.price === undefined)) {
                    row.price = 0;
                    continue;
                }
                if (TEACHER_COLS.includes(nullCol) && row[nullCol] === null) {
                    row[nullCol] = '';
                    continue;
                }
            }
        }

        // Agar teacherid UUID bo'lib '' qo'yilganida 22P02 chiqsa — tushunarli xabar qaytaramiz
        if (code === '22P02' && /uuid/i.test(msg)) {
            return {
                data: null,
                error: new Error('Bazadagi subjects jadvalida teacherid ustuni NOT NULL bo\'lib qolgan. Supabase da teacherid ni nullable (NULL ruxsatli) qiling!')
            };
        }

        break;
    }

    return { data: null, error: lastError };
}

async function updateSubjectAdaptive(existingRow, id, patch) {
    const idKey = Object.prototype.hasOwnProperty.call(existingRow || {}, '_id') && !Object.prototype.hasOwnProperty.call(existingRow || {}, 'id') ? '_id' : 'id';
    const teacherKey = findExistingKey(existingRow, TEACHER_COLS, 'teacherid');
    const updatedKey = findExistingKey(existingRow, UPDATED_COLS, 'updatedat');

    const updateData = {
        name: patch.name,
        price: patch.price
    };

    if (!existingRow || Object.prototype.hasOwnProperty.call(existingRow, teacherKey)) {
        updateData[teacherKey] = patch.teacherid;
    }
    if (!existingRow || Object.prototype.hasOwnProperty.call(existingRow, 'group')) {
        updateData.group = patch.group;
    }
    if (!existingRow || Object.prototype.hasOwnProperty.call(existingRow, 'category')) {
        updateData.category = patch.category;
    }
    if (!existingRow || Object.prototype.hasOwnProperty.call(existingRow, 'status')) {
        updateData.status = patch.status;
    }
    if (!existingRow || Object.prototype.hasOwnProperty.call(existingRow, updatedKey)) {
        updateData[updatedKey] = patch.updatedat;
    }

    const triedCols = new Set();
    let lastError = null;

    for (let attempt = 0; attempt < 15; attempt++) {
        const { data, error } = await supabase.from('subjects').update(updateData).eq(idKey, id).select('*').maybeSingle();
        if (!error) {
            return { data: data || { ...existingRow, ...updateData }, error: null };
        }

        lastError = error;
        const code = String(error.code || '');
        const msg = String(error.message || '');

        if (code === 'PGRST204' || code === '42703' || /Could not find the '[^']+' column/i.test(msg) || /column .* does not exist/i.test(msg)) {
            const missingCol = extractMissingColumn(error);
            if (missingCol) {
                triedCols.add(missingCol);
                if (remapMissingColumn(updateData, missingCol, triedCols)) {
                    continue;
                }
            }
        }

        if (code === '23502') {
            const nullCol = extractNullConstraintColumn(error);
            if (nullCol && TEACHER_COLS.includes(nullCol) && updateData[nullCol] === null) {
                updateData[nullCol] = '';
                continue;
            }
        }

        break;
    }

    return { data: null, error: lastError };
}

function normalizeSubjectOutput(s, teacherMap = {}, countMap = {}) {
    const id = String(rowId(s) || '');
    const tid = teacherIdOf(s) ? String(teacherIdOf(s)) : null;
    return {
        ...s,
        _id: id,
        id,
        name: s.name || '',
        price: Number(s.price) || 0,
        status: s.status || 'active',
        teacherid: tid,
        teacherId: tid,
        teacherName: tid ? (teacherMap[tid] || null) : null,
        studentCount: countMap[String(s.name || '').trim().toLowerCase()] || 0,
        category: s.category || getSubjectCategory(s.name),
        createdAt: pick(s, ...CREATED_COLS) || null,
        updatedAt: pick(s, ...UPDATED_COLS) || null
    };
}

// Bitta fanni topish — id/_id + admin bo'yicha, variantlarni sinaydi
async function getSubject(id, userId) {
    for (const idCol of ID_COLS) {
        for (const col of ADMIN_COLS) {
            const { data, error } = await supabase.from('subjects').select('*').eq(idCol, id).eq(col, userId).maybeSingle();
            if (!error && data) return data;
            if (error && error.code !== '42703' && error.code !== 'PGRST204') break;
        }
        const { data, error } = await supabase.from('subjects').select('*').eq(idCol, id).maybeSingle();
        if (!error && data) {
            const owner = adminVal(data);
            if (!owner || String(owner) === String(userId)) return data;
            return null;
        }
    }
    return null;
}

// ============================================================
// GET /api/subjects — barcha fanlar (o'quvchilar soni bilan)
// ============================================================
router.get('/', authAdminCustomer, async (req, res) => {
    try {
        const userId = req.userId;

        const { data: allSubjects, error } = await supabase.from('subjects').select('*').limit(500);
        if (error) throw error;

        const subjects = (allSubjects || []).filter(s => {
            const owner = adminVal(s);
            return owner !== undefined && String(owner) === String(userId);
        });
        subjects.sort((a, b) => new Date(pick(b, ...CREATED_COLS) || 0) - new Date(pick(a, ...CREATED_COLS) || 0));

        const { data: allTeachers } = await supabase.from('teachers').select('*').limit(500);
        const teacherMap = {};
        (allTeachers || []).filter(t => String(adminVal(t)) === String(userId)).forEach(t => {
            teacherMap[String(rowId(t))] = pick(t, 'fullname', 'fullName') || '';
        });

        // O'quvchilar soni fan nomi bo'yicha: studentlessons.subject + students.subject
        const countSets = {};
        const addCount = (subjectName, studentId) => {
            const k = String(subjectName || '').trim().toLowerCase();
            if (!k || !studentId) return;
            (countSets[k] = countSets[k] || new Set()).add(String(studentId));
        };
        const { data: allLessons } = await supabase.from('studentlessons').select('*').limit(5000);
        (allLessons || []).filter(l => {
            const owner = adminVal(l);
            return owner === undefined || String(owner) === String(userId);
        }).forEach(l => addCount(l.subject, pick(l, 'studentid', 'studentId')));
        const { data: allStudents } = await supabase.from('students').select('*').limit(1000);
        (allStudents || []).filter(s => String(adminVal(s)) === String(userId)).forEach(s => {
            addCount(s.subject, rowId(s));
            const subs = pick(s, 'subjects');
            if (Array.isArray(subs)) subs.forEach(n => addCount(typeof n === 'string' ? n : n?.name, rowId(s)));
        });
        const countMap = {};
        Object.entries(countSets).forEach(([k, set]) => { countMap[k] = set.size; });

        const list = subjects.map(s => normalizeSubjectOutput(s, teacherMap, countMap));

        res.json({ success: true, count: list.length, data: list });
    } catch (error) {
        console.error('❌ Subjects GET xatosi:', error);
        res.json({ success: true, count: 0, data: [] });
    }
});

// ============================================================
// POST /api/subjects — yangi fan (O'qituvchisiz ham bo'ladi)
// ============================================================
router.post('/', authAdminCustomer, async (req, res) => {
    try {
        const { name, teacherId, price, group } = req.body;
        const userId = req.userId;

        // ⭐ Faqat Fan nomi majburiy
        if (!name || !String(name).trim()) {
            return res.status(400).json({ success: false, message: 'Fan nomi majburiy!' });
        }

        let finalTeacherId = null;

        // Agar o'qituvchi ID si yuborilgan bo'lsa va u to'g'ri formatda bo'lsa
        if (teacherId) {
            const { data: allTeachers } = await supabase.from('teachers').select('*').limit(500);
            const teacher = (allTeachers || []).find(t => String(rowId(t)) === String(teacherId) && String(adminVal(t)) === String(userId));
            if (teacher) {
                finalTeacherId = String(teacherId);
            }
        }

        const now = new Date().toISOString();
        const subjectPayload = {
            id: crypto.randomUUID(),
            name: String(name).trim(),
            teacherid: finalTeacherId,
            price: Math.max(0, parseInt(price, 10) || 0),
            group: group || 'A',
            category: getSubjectCategory(name),
            admincustomerid: String(userId),
            status: 'active',
            createdat: now,
            updatedat: now
        };

        const { data: inserted, error } = await insertSubjectAdaptive(subjectPayload);
        if (error) {
            if (String(error.code) === '23505') {
                return res.status(400).json({ success: false, message: 'Bu nomli fan allaqachon mavjud!' });
            }
            throw error;
        }

        const out = normalizeSubjectOutput(inserted || subjectPayload);
        res.status(201).json({
            success: true,
            message: 'Fan muvaffaqiyatli yaratildi!',
            data: out
        });
    } catch (error) {
        console.error('❌ Subjects POST xatosi:', error);
        res.status(500).json({
            success: false,
            message: error?.message ? `Server xatosi: ${error.message}` : 'Server xatosi!',
            error: error?.message || 'Unknown error'
        });
    }
});

// ============================================================
// PUT /api/subjects/:id — fanni yangilash
// ============================================================
router.put('/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const { name, teacherId, price, group, status } = req.body;
        const userId = req.userId;

        if (!id) {
            return res.status(400).json({ success: false, message: 'ID formati xato!' });
        }

        const subject = await getSubject(id, userId);

        if (!subject) {
            return res.status(404).json({ success: false, message: 'Fan topilmadi!' });
        }

        let finalTeacherId = teacherIdOf(subject) || null;
        if (teacherId !== undefined) {
            finalTeacherId = teacherId ? String(teacherId) : null;
        }

        const nextName = (name && String(name).trim()) ? String(name).trim() : subject.name;
        const nextPrice = (price !== undefined && price !== null && price !== '')
            ? Math.max(0, parseInt(price, 10) || 0)
            : (Number(subject.price) || 0);

        const patch = {
            name: nextName,
            teacherid: finalTeacherId,
            price: nextPrice,
            group: group || subject.group || 'A',
            category: getSubjectCategory(nextName),
            status: status || subject.status || 'active',
            updatedat: new Date().toISOString()
        };

        const { data: updated, error } = await updateSubjectAdaptive(subject, id, patch);
        if (error) throw error;

        res.json({
            success: true,
            message: 'Fan muvaffaqiyatli yangilandi!',
            data: normalizeSubjectOutput(updated || { ...subject, ...patch })
        });
    } catch (error) {
        console.error('❌ Subjects PUT xatosi:', error);
        res.status(500).json({
            success: false,
            message: error?.message ? `Server xatosi: ${error.message}` : 'Server xatosi!',
            error: error?.message || 'Unknown error'
        });
    }
});

// ============================================================
// DELETE /api/subjects/:id — fanni o'chirish
// ============================================================
router.delete('/:id', authAdminCustomer, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.userId;

        if (!id) {
            return res.status(400).json({ success: false, message: 'ID formati xato!' });
        }

        const subject = await getSubject(id, userId);

        if (!subject) {
            return res.status(404).json({ success: false, message: 'Fan topilmadi!' });
        }

        const idKey = Object.prototype.hasOwnProperty.call(subject, '_id') && !Object.prototype.hasOwnProperty.call(subject, 'id') ? '_id' : 'id';
        const { error } = await supabase.from('subjects').delete().eq(idKey, id);
        if (error) throw error;

        res.json({ success: true, message: 'Fan muvaffaqiyatli o\'chirildi!' });
    } catch (error) {
        console.error('❌ Subjects DELETE xatosi:', error);
        res.status(500).json({
            success: false,
            message: error?.message ? `Server xatosi: ${error.message}` : 'Server xatosi!',
            error: error?.message || 'Unknown error'
        });
    }
});

module.exports = router;
