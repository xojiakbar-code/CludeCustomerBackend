// ============================================================
// ABSENCE WARNINGS — qoldirilgan darslar bo'yicha ogohlantirish
// Qoida (joriy kalendar oy ichida, Asia/Tashkent):
//   sababsiz (kelmadi)  >= 2  -> ogohlantirish
//   sababli             >= 4  -> ogohlantirish
// Har shaxs + chegara + oy uchun Bildirishnomalarga 1 marta
// (dedup), xabarda ism, sonlar va qo'ng'iroq uchun telefon.
// Profil sahifasi ham shu hisobdan banner ko'rsatadi.
// Triggerlar: davomat saqlash/yuborish, bildirishnomalar va
// profil yuklanishi (ensureAbsenceWarnings chaqiriladi).
// ============================================================

const crypto = require('crypto');

let _supabase = null;
function db() {
    if (!_supabase) _supabase = require('../config/supabase').supabase;
    return _supabase;
}
const { safeWrite, attStatusOf, attTypeOf } = require('./safeWrite');

const UNEXCUSED_THRESHOLD = 2;
const EXCUSED_THRESHOLD = 4;

const TYPE_META = {
    student: { table: 'students', idField: 'studentid', label: 'O\'quvchi', profile: 'student-profile.html' },
    teacher: { table: 'teachers', idField: 'teacherid', label: 'O\'qituvchi', profile: 'teacher-profile.html' },
    staff: { table: 'staff', idField: 'staffid', label: 'Xodim', profile: 'staff-profile.html' }
};

function pick(obj, ...names) {
    if (!obj) return undefined;
    for (const n of names) if (obj && obj[n] !== undefined && obj[n] !== null) return obj[n];
    return undefined;
}
function adminVal(row) { return pick(row, 'admincustomerid', 'adminCustomerId', 'admin_id', 'admincustomer_id'); }
function rowId(row) { return pick(row, 'id', '_id'); }

// Joriy oy (Toshkent): 'YYYY-MM'
function currentMonthKey(now = new Date()) {
    const t = new Date(now.getTime() + 5 * 60 * 60 * 1000);
    return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`;
}
function monthKeyOfDate(dateStr) {
    const s = String(dateStr || '').split('T')[0];
    return /^\d{4}-\d{2}/.test(s) ? s.slice(0, 7) : null;
}

// Bitta shaxsning oy ichidagi qoldirishlari: kun bo'yicha dedup
// (bir kunda bir nechta guruh bo'lsa 1 kun hisoblanadi;
//  bir kunda ikkala holat bo'lsa sababsiz ustun).
function countAbsences(rows, monthKey) {
    const byDate = new Map();
    for (const r of rows || []) {
        const date = String(r.date || '').split('T')[0];
        if (monthKeyOfDate(date) !== monthKey) continue;
        const st = attStatusOf(r);
        if (st !== 'absent' && st !== 'absent_reason') continue;
        const prev = byDate.get(date);
        if (!prev || st === 'absent') byDate.set(date, st);
    }
    let unexcused = 0, excused = 0;
    for (const st of byDate.values()) {
        if (st === 'absent') unexcused++; else excused++;
    }
    return { unexcused, excused };
}

function thresholdsCrossed(counts) {
    const out = [];
    if (counts.unexcused >= UNEXCUSED_THRESHOLD) out.push('unexcused');
    if (counts.excused >= EXCUSED_THRESHOLD) out.push('excused');
    return out;
}

function dedupKey(type, personId, monthKey, kind) {
    return `absence:${type}:${personId}:${monthKey}:${kind}`;
}

function warningView(type, person, counts, monthKey) {
    const meta = TYPE_META[type];
    const crossed = thresholdsCrossed(counts);
    return {
        personType: type,
        personId: String(rowId(person)),
        fullName: pick(person, 'fullname', 'fullName') || '',
        phone: person.phone || '',
        month: monthKey,
        unexcused: counts.unexcused,
        excused: counts.excused,
        thresholds: { unexcused: UNEXCUSED_THRESHOLD, excused: EXCUSED_THRESHOLD },
        crossed,
        warn: crossed.length > 0,
        profileUrl: `${meta.profile}?id=${encodeURIComponent(String(rowId(person)))}`
    };
}

async function fetchAll(table) {
    const rows = [];
    for (let from = 0; ; from += 1000) {
        const { data, error } = await db().from(table).select('*').range(from, from + 999);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < 1000) break;
    }
    return rows;
}

// Ogohlantirishlarni hisoblaydi va kerak bo'lsa bildirishnoma yaratadi.
// opts: { personType, personId } — bitta shaxs; bo'lmasa hammasi.
// monthKey berilmasa joriy oy. Qaytaradi: warningView[] (faqat warn).
const lastEnsureByUser = new Map();
async function ensureAbsenceWarnings(userId, opts = {}) {
    try {
        const monthKey = opts.monthKey || currentMonthKey();
        // Bildirishnomalar sahifasi tez-tez so'raydi — to'liq tekshiruvni
        // 5 daqiqada bir marta qilamiz (shaxsiy tekshiruv throttle'siz).
        if (!opts.personId) {
            const last = lastEnsureByUser.get(String(userId)) || 0;
            if (Date.now() - last < 5 * 60 * 1000 && !opts.force) return [];
            lastEnsureByUser.set(String(userId), Date.now());
        }

        const types = opts.personType ? [opts.personType] : Object.keys(TYPE_META);
        const allAtt = await fetchAll('attendances');
        const warnings = [];

        for (const type of types) {
            const meta = TYPE_META[type];
            if (!meta) continue;
            const people = (await fetchAll(meta.table))
                .filter(p => String(adminVal(p)) === String(userId)
                    && p.status !== 'frozen' && p.status !== 'inactive'
                    && (!opts.personId || String(rowId(p)) === String(opts.personId)));
            for (const person of people) {
                const pid = String(rowId(person));
                const rows = allAtt.filter(a => attTypeOf(a) === type
                    && String(pick(a, meta.idField, meta.idField.replace('id', 'Id')) || '') === pid);
                const counts = countAbsences(rows, monthKey);
                const view = warningView(type, person, counts, monthKey);
                if (view.warn) warnings.push(view);
            }
        }

        if (warnings.length) await createNotifications(userId, warnings);
        return warnings;
    } catch (e) {
        console.warn('⚠️ Absence warnings xatosi:', e.message);
        return [];
    }
}

async function createNotifications(userId, warnings) {
    const { data: existing } = await db().from('notifications').select('*').limit(1000);
    const existingKeys = new Set();
    for (const n of existing || []) {
        const meta = pick(n, 'metadata');
        const metaStr = typeof meta === 'string' ? meta : JSON.stringify(meta || {});
        const link = String(pick(n, 'link') || '');
        for (const w of warnings) {
            for (const kind of w.crossed) {
                const key = dedupKey(w.personType, w.personId, w.month, kind);
                if (metaStr.includes(key) || link.includes(encodeURIComponent(key)) || link.includes(key)) {
                    existingKeys.add(key);
                }
            }
        }
    }

    for (const w of warnings) {
        for (const kind of w.crossed) {
            const key = dedupKey(w.personType, w.personId, w.month, kind);
            if (existingKeys.has(key)) continue;
            const meta = TYPE_META[w.personType];
            const title = kind === 'unexcused'
                ? `⚠ ${meta.label} sababsiz qoldiryapti: ${w.fullName}`
                : `⚠ ${meta.label} ko'p sababli qoldiryapti: ${w.fullName}`;
            const message = `${w.fullName} (${meta.label.toLowerCase()}) shu oyda ${w.unexcused} marta sababsiz, ${w.excused} marta sababli qoldirdi.`
                + (w.phone ? ` Qo'ng'iroq qilish uchun: ${w.phone}` : ' Telefon raqami kiritilmagan.');
            const payload = {
                id: crypto.randomUUID(),
                recipientid: String(userId),
                recipientrole: 'admin_customer',
                admincustomerid: String(userId),
                title,
                message,
                type: 'absence_warning',
                priority: 'high',
                isread: false,
                isactive: true,
                link: `${w.profileUrl}#${encodeURIComponent(key)}`,
                metadata: { dedupKey: key, personType: w.personType, personId: w.personId, phone: w.phone, unexcused: w.unexcused, excused: w.excused, month: w.month },
                createdat: new Date().toISOString(),
                expiresat: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString()
            };
            const writeOpts = {
                table: 'notifications', op: 'insert',
                required: ['recipientid', 'title', 'message'],
                aliases: {
                    recipientid: ['recipientId', 'recipient_id'],
                    recipientrole: ['recipientRole', 'recipient_role'],
                    admincustomerid: ['adminCustomerId'],
                    isread: ['isRead', 'is_read'],
                    isactive: ['isActive', 'is_active'],
                    createdat: ['createdAt', 'created_at'],
                    expiresat: ['expiresAt', 'expires_at']
                }
            };
            try {
                await safeWrite({ ...writeOpts, payload });
            } catch (e) {
                // type check-constraint bo'lishi mumkin — 'warning' bilan qayta
                try {
                    await safeWrite({ ...writeOpts, payload: { ...payload, id: crypto.randomUUID(), type: 'warning' } });
                } catch (e2) {
                    console.warn('⚠️ Absence bildirishnoma yozilmadi:', e2.message);
                }
            }
        }
    }
}

module.exports = {
    UNEXCUSED_THRESHOLD, EXCUSED_THRESHOLD, TYPE_META,
    currentMonthKey, monthKeyOfDate, countAbsences, thresholdsCrossed,
    dedupKey, warningView, ensureAbsenceWarnings
};
