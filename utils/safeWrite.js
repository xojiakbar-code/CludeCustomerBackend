// ============================================================
// SAFE WRITE - Supabase yozish yordamchisi
// ⭐ Jadvalda yo'q ustun (PGRST204 schema-cache / 42703) xatosida:
//    1) ustunning aliasi bo'lsa qiymatni aliasga ko'chirib qayta urinish
//       (masalan attendances'da 'attendance' ustuni yo'q, holat 'status'da)
//    2) majburiy bo'lmagan ustunni tashlab qayta urinish
//    3) majburiy (identity) ustun yo'q bo'lsa aniq xato bilan to'xtash
// ⭐ Topilgan haqiqiy ustun nomi keshlanadi — keyingi yozishlar
//    to'g'ridan-to'g'ri o'sha nom bilan ketadi.
// ============================================================

// 'attendance' qiymati (present/absent/absent_reason) qaysi ustunda
// saqlanishi mumkin bo'lgan nomlar, ehtimol tartibida. Jonli xato:
// "Could not find the 'attendance' column of 'attendances' in the
// schema cache" — demak 'attendance' ustuni yo'q. Kodning bir nechta
// joyi (telegram-bot getAttStatus, student/teacher profile) holatni
// avval 'status' dan o'qiydi — haqiqiy ustun katta ehtimol 'status'.
const ATT_STATUS_COLS = [
    'status',
    'attendance',
    'attendancestatus',
    'attendance_status',
    'holat',
    'state'
];
// Boolean variantlar: qiymat present -> true, boshqasi -> false
// (absent_reason sabab matni 'reason' ustunida qoladi).
const ATT_STATUS_BOOL_COLS = ['ispresent', 'is_present', 'present'];

// attendances yozishda alias xaritasi: payload kaliti -> sinab
// ko'riladigan boshqa nomlar (tartib bilan).
function attendanceAliases() {
    const aliases = {
        admincustomerid: ['admin_id', 'admincustomer_id'],
        studentid: ['student_id'],
        teacherid: ['teacher_id'],
        staffid: ['staff_id'],
        groupid: ['group_id'],
        createdat: ['created_at'],
        updatedat: ['updated_at']
    };
    // Holat ustuni: har bir nomdan keyingi nomlarga o'tish mumkin
    const chain = [
        ...ATT_STATUS_COLS,
        ...ATT_STATUS_BOOL_COLS.map(name => ({
            name,
            transform: v => v === 'present' || v === true
        }))
    ];
    ATT_STATUS_COLS.forEach((col, i) => { aliases[col] = chain.slice(i + 1); });
    return aliases;
}

// Davomat holati yoziladigan ustun nomi. Birinchi yozishda 'status'
// sinab ko'riladi, xato bo'lsa alias zanjiri bo'ylab yuriladi va
// ishlagan nom keshlanadi (primeAttendanceStatusColumn ham yangilaydi).
let resolvedAttStatusCol = 'status';
function attStatusKey() {
    return resolvedAttStatusCol;
}
// Payloadga spread qilinadigan holat maydoni: { status: 'present' }
// yoki boolean ustun bo'lsa { ispresent: true }.
function attStatusField(value) {
    if (ATT_STATUS_BOOL_COLS.includes(resolvedAttStatusCol)) {
        return { [resolvedAttStatusCol]: value === 'present' || value === true };
    }
    return { [resolvedAttStatusCol]: value };
}
// Mavjud qatorlar kalitlaridan haqiqiy ustunni aniqlash (o'qish
// yo'llarida qatorlar allaqachon yuklangan bo'lsa chaqiriladi).
function primeAttendanceStatusColumn(rows) {
    if (!Array.isArray(rows) || rows.length === 0) return resolvedAttStatusCol;
    const keys = new Set();
    rows.slice(0, 20).forEach(r => r && Object.keys(r).forEach(k => keys.add(k.toLowerCase())));
    const found = [...ATT_STATUS_COLS, ...ATT_STATUS_BOOL_COLS].find(c => keys.has(c));
    if (found) resolvedAttStatusCol = found;
    return resolvedAttStatusCol;
}

// Qatordan davomat holatini o'qish — ustun nomi qanday bo'lishidan
// qat'i nazar ('attendance' / 'status' / boolean variantlar).
function attStatusOf(row) {
    if (!row) return null;
    for (const col of ATT_STATUS_COLS) {
        const v = row[col];
        if (typeof v === 'string' && v) return v;
    }
    for (const col of ATT_STATUS_BOOL_COLS) {
        if (typeof row[col] === 'boolean') {
            if (row[col]) return 'present';
            return row.reason ? 'absent_reason' : 'absent';
        }
    }
    return null;
}

// Davomat turi: 'type' ustuni jadvalda bo'lmasa yozishda tashlab
// ketiladi — tur entity ID ustunlaridan xulosa qilinadi.
// (student qatorida teacherid ham bo'ladi, shuning uchun tartib muhim)
function attTypeOf(row) {
    if (!row) return null;
    if (row.type) return row.type;
    if (row.studentid || row.studentId || row.student_id) return 'student';
    if (row.staffid || row.staffId || row.staff_id) return 'staff';
    if (row.teacherid || row.teacherId || row.teacher_id) return 'teacher';
    return null;
}

// Frontend/API javobi uchun qatorga 'attendance' va 'status'
// maydonlarini bir xilda qo'yish (frontend ikkalasini ham o'qiydi).
function normalizeAttendanceRow(row) {
    if (!row) return row;
    const status = attStatusOf(row);
    if (status) {
        row.attendance = status;
        row.status = status;
    }
    const type = attTypeOf(row);
    if (type) row.type = type;
    return row;
}

// Supabase/PostgREST xatosidan yo'q ustun nomini ajratish.
// Qamrab olinadi:
//  - PGRST204: Could not find the 'X' column of 'Y' in the schema cache
//  - 42703:    column "X" of relation "Y" does not exist
//  - 42703:    column Y.X does not exist / column X does not exist
function extractMissingColumn(error) {
    if (!error) return null;
    const msg = `${error.message || ''} ${error.details || ''} ${error.hint || ''}`;
    let m = msg.match(/Could not find the ['"]([^'"]+)['"] column/i);
    if (m && m[1]) return m[1];
    m = msg.match(/column ["']?([a-zA-Z_][a-zA-Z0-9_]*)["']? of relation/i);
    if (m && m[1]) return m[1];
    m = msg.match(/column (?:[a-zA-Z_][a-zA-Z0-9_]*\.)?["']?([a-zA-Z_][a-zA-Z0-9_]*)["']? does not exist/i);
    if (m && m[1]) return m[1];
    return null;
}

function isMissingColumnError(error) {
    if (!error) return false;
    if (error.code === 'PGRST204' || error.code === '42703') return true;
    return extractMissingColumn(error) !== null;
}

// Umumiy safe yozish.
// opts: {
//   table, op: 'insert'|'update'|'upsert', payload, id (update uchun),
//   onConflict (upsert uchun), required: [majburiy kalitlar],
//   aliases: { kalit: [nom | {name, transform}] },
//   maxDrops: tashlash+remap chegarasi (default 10),
//   onDrop(key, value, payload): tashlashdan oldin chaqiriladi,
//   extraFilter(query): update'ga qo'shimcha .eq() lar (claim uchun),
//   select: yozilgandan keyin .select(cols) qilib data qaytarish
// }
// Qaytaradi: { ok:true, payload, dropped:[], remapped:{}, data }
// Xato: majburiy ustun yo'q bo'lsa aniq Error, boshqa xatoda asl xato.
async function safeWrite(opts) {
    const {
        table,
        op = 'insert',
        id,
        onConflict,
        required = [],
        aliases = {},
        maxDrops = 10,
        onDrop,
        extraFilter,
        select
    } = opts;
    // Lazy require: parser/alias testlari env siz ham ishlashi uchun
    const supabase = opts.supabase || require('../config/supabase').supabase;

    const payload = { ...opts.payload };
    const requiredSet = new Set(required.map(k => String(k).toLowerCase()));
    const triedAliases = new Set();
    const dropped = [];
    const remapped = {};
    let changes = 0;

    for (;;) {
        let query = supabase.from(table);
        if (op === 'update') {
            query = query.update(payload).eq('id', String(id));
            if (extraFilter) query = extraFilter(query);
        } else if (op === 'upsert') {
            query = query.upsert(payload, onConflict ? { onConflict } : undefined);
        } else {
            query = query.insert(payload);
        }
        if (select) query = query.select(select);

        const { data, error } = await query;
        if (!error) {
            // Holat ustuni attendances'da ishlagan bo'lsa keshlaymiz
            if (table === 'attendances') {
                const statusKey = Object.keys(payload).find(k =>
                    [...ATT_STATUS_COLS, ...ATT_STATUS_BOOL_COLS].includes(k.toLowerCase()));
                if (statusKey) resolvedAttStatusCol = statusKey.toLowerCase();
            }
            return { ok: true, payload, dropped, remapped, data };
        }

        const missingCol = isMissingColumnError(error) ? extractMissingColumn(error) : null;
        if (!missingCol) throw error;

        const key = Object.keys(payload).find(k => k.toLowerCase() === missingCol.toLowerCase());
        if (!key) throw error; // payloadda yo'q ustun (masalan onConflict) — tuzatib bo'lmaydi
        if (changes >= maxDrops) {
            throw new Error(`'${table}' jadvaliga yozishda ${maxDrops} tadan ortiq ustun muammosi: oxirgisi '${missingCol}'. Asl xato: ${error.message}`);
        }

        // 1) Alias sinash
        const aliasList = aliases[key.toLowerCase()] || [];
        const nextAlias = aliasList
            .map(a => (typeof a === 'string' ? { name: a } : a))
            .find(a => !triedAliases.has(a.name.toLowerCase()) &&
                !Object.keys(payload).some(k => k.toLowerCase() === a.name.toLowerCase()));
        if (nextAlias) {
            triedAliases.add(nextAlias.name.toLowerCase());
            const value = payload[key];
            delete payload[key];
            payload[nextAlias.name] = nextAlias.transform ? nextAlias.transform(value) : value;
            if (requiredSet.has(key.toLowerCase())) requiredSet.add(nextAlias.name.toLowerCase());
            remapped[key] = nextAlias.name;
            changes++;
            console.warn(`⚠️ '${table}' jadvalida '${key}' ustuni yo'q — '${nextAlias.name}' nomi bilan qayta urinilmoqda`);
            continue;
        }

        // 2) Majburiy ustun (qiymati bor) — tashlab bo'lmaydi
        const value = payload[key];
        if (requiredSet.has(key.toLowerCase()) && value !== null && value !== undefined && value !== '') {
            throw new Error(`'${table}' jadvalida majburiy '${key}' ustuni yo'q, davomat/to'lov saqlanmadi. Supabase'da ustunni qo'shing yoki nomini tekshiring. Asl xato: ${error.message}`);
        }

        // 3) Ixtiyoriy (yoki bo'sh) ustunni tashlash
        if (onDrop) onDrop(key, value, payload);
        delete payload[key];
        dropped.push(key);
        changes++;
        console.warn(`⚠️ '${table}' jadvalida '${key}' ustuni yo'q — usiz yozilmoqda`);
    }
}

// attendances uchun tayyor variantlar
const ATT_REQUIRED = ['id', 'admincustomerid', 'studentid', 'teacherid', 'staffid', 'date', ...ATT_STATUS_COLS, ...ATT_STATUS_BOOL_COLS];

function safeAttendanceInsert(payload) {
    return safeWrite({
        table: 'attendances', op: 'insert', payload,
        required: ATT_REQUIRED, aliases: attendanceAliases()
    });
}
function safeAttendanceUpdate(id, payload) {
    return safeWrite({
        table: 'attendances', op: 'update', id, payload,
        required: ATT_REQUIRED, aliases: attendanceAliases()
    });
}
function safeAttendanceUpsert(payload, onConflict) {
    return safeWrite({
        table: 'attendances', op: 'upsert', payload, onConflict,
        required: ATT_REQUIRED, aliases: attendanceAliases()
    });
}

// attendancelocks yozish (phantom ustunlar bo'lsa ham lock saqlansin)
function safeLockInsert(payload) {
    return safeWrite({
        table: 'attendancelocks', op: 'insert', payload,
        required: ['id', 'admincustomerid', 'date', 'locktype'],
        aliases: {
            admincustomerid: ['admin_id', 'admincustomer_id'],
            locktype: ['lock_type'],
            lockedat: ['locked_at'],
            lockedby: ['locked_by'],
            telegrammessageid: ['telegram_message_id'],
            telegramchatid: ['telegram_chat_id'],
            personalmessages: ['personal_messages'],
            sentat: ['sent_at'],
            editdeadline: ['edit_deadline', 'editDeadline'],
            editdeadlinesource: ['edit_deadline_source', 'editDeadlineSource'],
            createdat: ['created_at']
        }
    });
}

module.exports = {
    extractMissingColumn,
    isMissingColumnError,
    safeWrite,
    safeAttendanceInsert,
    safeAttendanceUpdate,
    safeAttendanceUpsert,
    safeLockInsert,
    attStatusKey,
    attStatusField,
    attStatusOf,
    attTypeOf,
    normalizeAttendanceRow,
    primeAttendanceStatusColumn,
    attendanceAliases,
    ATT_STATUS_COLS
};
