// ============================================================
// ATTENDANCE LOCKS — yuborilgan davomatni muzlatish
// ⭐ Tahrirlash oynasi: KEYINGI DARSGACHA.
//    Guruh/o'quvchi: guruhning keyingi dars boshlanishi;
//    O'qituvchilar: (faol) o'qituvchilarning eng yaqin keyingi darsi;
//    Xodimlar: eng yaqin keyingi ish kuni boshlanishi.
//    "Keyingi" = davomat sanasidan KEYINGI kunlardagi birinchi
//    boshlanish (shu kunning darsi hisobga olinmaydi).
//    Jadval topilmasa: ertasi kuni 09:00 (Asia/Tashkent).
//    Deadline yuborishda lockka editdeadline qilib yoziladi;
//    u vaqtdan keyin to'liq muzlaydi (unlock rad etiladi).
//    Eski (deadlinesiz) lock: keyingi dars hisoblab topilsa o'sha,
//    topilmasa eski qoida — yuborilgandan 20 soat (legacy).
// ⭐ Saqlash: avval attendancelocks jadvali; jadval/ustun bo'lmasa
//    admincustomers.telegramsettings JSON ichidagi
//    attendanceLocks massiviga yoziladi (muzlatish baribir ishlaydi).
// ============================================================

let _supabase = null;
function db() {
    if (!_supabase) _supabase = require('../config/supabase').supabase;
    return _supabase;
}
const { safeLockInsert } = require('./safeWrite');

const LEGACY_EDIT_WINDOW_MS = 20 * 60 * 60 * 1000; // faqat eski locklar uchun
const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000;

function pick(obj, ...names) {
    if (!obj) return undefined;
    for (const n of names) {
        if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    }
    return undefined;
}

// ---------- Kun / vaqt normalizatsiya ----------
const DAY_INDEX = {
    yakshanba: 0, sunday: 0, sun: 0, 'воскресенье': 0, '0': 0, '7': 0,
    dushanba: 1, monday: 1, mon: 1, 'понедельник': 1, '1': 1,
    seshanba: 2, tuesday: 2, tue: 2, 'вторник': 2, '2': 2,
    chorshanba: 3, wednesday: 3, wed: 3, 'среда': 3, '3': 3,
    payshanba: 4, thursday: 4, thu: 4, 'четверг': 4, '4': 4,
    juma: 5, friday: 5, fri: 5, 'пятница': 5, '5': 5,
    shanba: 6, saturday: 6, sat: 6, 'суббота': 6, '6': 6
};

function dayIndexOf(entry) {
    if (!entry || typeof entry !== 'object') return null;
    const raw = pick(entry, 'day', 'kun', 'weekday', 'dayName', 'day_name', 'dayIndex');
    if (raw === undefined) return null;
    const key = String(raw).trim().toLowerCase().replace(/['’`]/g, '');
    return DAY_INDEX[key] ?? null;
}

function startMinutesOf(entry) {
    const raw = pick(entry, 'startTime', 'starttime', 'start_time', 'start', 'from', 'time');
    if (!raw) return null;
    const m = String(raw).trim().match(/^(\d{1,2})[:.](\d{2})/);
    if (!m) return null;
    const h = parseInt(m[1], 10), min = parseInt(m[2], 10);
    if (h > 23 || min > 59) return null;
    return h * 60 + min;
}

function parseDateStr(date) {
    const s = String(date || '').split('T')[0];
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    return { y: +m[1], mo: +m[2] - 1, d: +m[3] };
}

// Davomat sanasidan keyingi kunlardagi eng yaqin boshlanish (Toshkent vaqti).
function nextScheduleStart(entries, attendanceDate) {
    const base = parseDateStr(attendanceDate);
    if (!base || !Array.isArray(entries) || !entries.length) return null;
    const norm = entries
        .map(e => ({ day: dayIndexOf(e), mins: startMinutesOf(e) }))
        .filter(e => e.day !== null && e.mins !== null);
    if (!norm.length) return null;
    for (let offset = 1; offset <= 14; offset++) {
        const dayDate = new Date(Date.UTC(base.y, base.mo, base.d + offset));
        const wd = dayDate.getUTCDay();
        const mins = norm.filter(e => e.day === wd).map(e => e.mins);
        if (mins.length) {
            const startMins = Math.min(...mins);
            return new Date(Date.UTC(base.y, base.mo, base.d + offset,
                Math.floor(startMins / 60), startMins % 60) - TASHKENT_OFFSET_MS);
        }
    }
    return null;
}

// Jadval yo'q: ertasi kuni 09:00 Toshkent.
function fallbackDeadline(attendanceDate) {
    const base = parseDateStr(attendanceDate);
    if (!base) return null;
    return new Date(Date.UTC(base.y, base.mo, base.d + 1, 9, 0) - TASHKENT_OFFSET_MS);
}

function computeEditDeadline(entries, attendanceDate) {
    const next = nextScheduleStart(entries, attendanceDate);
    if (next) return { deadline: next, source: 'next_lesson' };
    const fb = fallbackDeadline(attendanceDate);
    return fb ? { deadline: fb, source: 'fallback_next_day_0900' } : { deadline: null, source: null };
}

function entriesOfPeople(people, lockType) {
    const out = [];
    for (const p of people || []) {
        if (!p || p.status === 'frozen' || p.status === 'inactive') continue;
        const raw = lockType === 'staff'
            ? pick(p, 'workdays', 'workDays')
            : pick(p, 'lessons', 'schedule');
        let arr = raw;
        if (typeof arr === 'string') { try { arr = JSON.parse(arr); } catch (e) { arr = []; } }
        if (Array.isArray(arr)) out.push(...arr);
    }
    return out;
}

function adminVal(row) {
    return pick(row, 'admincustomerid', 'adminCustomerId', 'admin_id', 'admincustomer_id');
}

// Jadvalni bazadan olib deadline hisoblaydi.
// people/group berilsa (yuborish paytida qo'lda bor) baza so'ralmaydi.
async function resolveEditDeadline({ userId, lockType, groupId, date, people, group }) {
    try {
        if (lockType === 'students') {
            let groups = [];
            if (group) groups = [group];
            else {
                const { data } = await db().from('groups').select('*').limit(1000);
                groups = (data || []).filter(g => String(adminVal(g)) === String(userId)
                    && (!groupId || String(pick(g, 'id', '_id')) === String(groupId)));
            }
            const entries = [];
            for (const g of groups) {
                let sched = g.schedule;
                if (typeof sched === 'string') { try { sched = JSON.parse(sched); } catch (e) { sched = []; } }
                if (Array.isArray(sched)) entries.push(...sched);
            }
            return computeEditDeadline(entries, date);
        }
        let rows = people;
        if (!rows) {
            const table = lockType === 'staff' ? 'staff' : 'teachers';
            const { data } = await db().from(table).select('*').limit(1000);
            rows = (data || []).filter(p => String(adminVal(p)) === String(userId));
        }
        return computeEditDeadline(entriesOfPeople(rows, lockType), date);
    } catch (e) {
        return computeEditDeadline([], date);
    }
}

function formatDeadlineUz(deadline) {
    if (!deadline) return '';
    const d = deadline instanceof Date ? deadline : new Date(deadline);
    if (isNaN(d.getTime())) return '';
    const t = new Date(d.getTime() + TASHKENT_OFFSET_MS);
    const p = n => String(n).padStart(2, '0');
    return `${p(t.getUTCDate())}.${p(t.getUTCMonth() + 1)} ${p(t.getUTCHours())}:${p(t.getUTCMinutes())}`;
}

// ---------- Lock o'qish / holat ----------
function lockSentAt(lock) {
    if (!lock) return null;
    const v = pick(lock, 'sentat', 'sentAt', 'lockedat', 'lockedAt', 'createdat', 'createdAt');
    if (!v) return null;
    const d = new Date(v);
    return isNaN(d.getTime()) ? null : d;
}

function lockEditDeadline(lock) {
    if (!lock) return null;
    const stored = pick(lock, 'editdeadline', 'editDeadline', 'edit_deadline');
    if (stored) {
        const d = new Date(stored);
        if (!isNaN(d.getTime())) return d;
    }
    // Eski lock (deadline yozilmagan): legacy 20 soat.
    // findLock bunday lockka avval keyingi darsni hisoblab qo'yadi.
    const sent = lockSentAt(lock);
    return sent ? new Date(sent.getTime() + LEGACY_EDIT_WINDOW_MS) : null;
}

function lockCanEdit(lock, now = new Date()) {
    const deadline = lockEditDeadline(lock);
    if (!deadline) return true;
    return now.getTime() < deadline.getTime();
}

function lockRemainingMs(lock, now = new Date()) {
    const deadline = lockEditDeadline(lock);
    if (!deadline) return null;
    return Math.max(0, deadline.getTime() - now.getTime());
}

function lockView(lock) {
    if (!lock) return null;
    const sent = lockSentAt(lock);
    const deadline = lockEditDeadline(lock);
    return {
        date: lock.date,
        lockType: pick(lock, 'locktype', 'lockType'),
        locktype: pick(lock, 'locktype', 'lockType'),
        groupId: pick(lock, 'groupid', 'groupId') || null,
        lockedAt: pick(lock, 'lockedat', 'lockedAt') || (sent ? sent.toISOString() : null),
        lockedat: pick(lock, 'lockedat', 'lockedAt') || (sent ? sent.toISOString() : null),
        sentAt: sent ? sent.toISOString() : null,
        sentat: sent ? sent.toISOString() : null,
        editDeadline: deadline ? deadline.toISOString() : null,
        editdeadline: deadline ? deadline.toISOString() : null,
        editDeadlineSource: pick(lock, 'editdeadlinesource', 'editDeadlineSource') || null,
        editDeadlineText: deadline ? formatDeadlineUz(deadline) : null,
        canEdit: lockCanEdit(lock),
        remainingMs: lockRemainingMs(lock),
        telegramMessageId: pick(lock, 'telegrammessageid', 'telegramMessageId') || null,
        telegrammessageid: pick(lock, 'telegrammessageid', 'telegramMessageId') || null,
        telegramChatId: pick(lock, 'telegramchatid', 'telegramChatId') || null,
        telegramchatid: pick(lock, 'telegramchatid', 'telegramChatId') || null,
        personalMessages: pick(lock, 'personalmessages', 'personalMessages') || []
    };
}

function lockMatches(lock, { userId, date, lockType, groupId }) {
    if (String(pick(lock, 'admincustomerid', 'adminCustomerId', 'admin_id')) !== String(userId)) return false;
    if (String(lock.date).split('T')[0] !== String(date).split('T')[0]) return false;
    if (String(pick(lock, 'locktype', 'lockType')) !== String(lockType)) return false;
    if (groupId) {
        const lg = pick(lock, 'groupid', 'groupId');
        if (lg && String(lg) !== String(groupId)) return false;
    }
    return true;
}

async function readJsonLocks(userId) {
    const { data } = await db().from('admincustomers').select('*').eq('id', String(userId)).maybeSingle();
    if (!data) return { admin: null, settings: {}, locks: [] };
    let s = pick(data, 'telegramsettings', 'telegramSettings') || {};
    if (typeof s === 'string') { try { s = JSON.parse(s) || {}; } catch (e) { s = {}; } }
    if (!s || typeof s !== 'object' || Array.isArray(s)) s = {};
    const locks = Array.isArray(s.attendanceLocks) ? s.attendanceLocks : [];
    return { admin: data, settings: s, locks };
}

async function writeJsonLocks(userId, settings, locks) {
    const trimmed = locks.slice(-200);
    const { error } = await db()
        .from('admincustomers')
        .update({ telegramsettings: { ...settings, attendanceLocks: trimmed }, updatedat: new Date().toISOString() })
        .eq('id', String(userId));
    if (error) throw new Error(error.message);
}

// Eski deadlinesiz lockka keyingi dars deadline'ini hisoblab qo'yadi;
// jadval topilmasa legacy (sentat+20soat) lockEditDeadline da qoladi.
async function enrichLegacyLock(lock, userId) {
    if (!lock || pick(lock, 'editdeadline', 'editDeadline', 'edit_deadline')) return lock;
    try {
        const { deadline, source } = await resolveEditDeadline({
            userId,
            lockType: pick(lock, 'locktype', 'lockType'),
            groupId: pick(lock, 'groupid', 'groupId'),
            date: lock.date
        });
        if (deadline && source === 'next_lesson') {
            lock.editdeadline = deadline.toISOString();
            lock.editdeadlinesource = source;
        }
    } catch (e) { /* legacy qoida qoladi */ }
    return lock;
}

async function findLock(userId, date, lockType, groupId) {
    let found = null;
    try {
        const { data, error } = await db().from('attendancelocks').select('*').limit(1000);
        if (!error && Array.isArray(data)) {
            const f = data.find(l => lockMatches(l, { userId, date, lockType, groupId }));
            if (f) found = { ...f, _storage: 'table' };
        }
    } catch (e) { /* jadval bo'lmasa JSON ga o'tamiz */ }
    if (!found) {
        const { locks } = await readJsonLocks(userId);
        const f = locks.find(l => lockMatches(l, { userId, date, lockType, groupId }));
        if (f) found = { ...f, _storage: 'json' };
    }
    return found ? enrichLegacyLock(found, userId) : null;
}

async function insertLock(payload) {
    const now = new Date().toISOString();
    const lock = {
        ...payload,
        lockedat: payload.lockedat || now,
        sentat: payload.sentat || payload.lockedat || now
    };
    if (!pick(lock, 'editdeadline', 'editDeadline')) {
        const { deadline, source } = await resolveEditDeadline({
            userId: lock.admincustomerid,
            lockType: lock.locktype,
            groupId: lock.groupid,
            date: lock.date
        });
        if (deadline) {
            lock.editdeadline = deadline.toISOString();
            lock.editdeadlinesource = source;
        }
    }
    try {
        await safeLockInsert(lock);
        return { saved: true, storage: 'table', lock };
    } catch (tableErr) {
        const { settings, locks } = await readJsonLocks(lock.admincustomerid);
        const rest = locks.filter(l => !lockMatches(l, {
            userId: lock.admincustomerid, date: lock.date,
            lockType: lock.locktype, groupId: lock.groupid
        }));
        rest.push(lock);
        await writeJsonLocks(lock.admincustomerid, settings, rest);
        return { saved: true, storage: 'json', lock };
    }
}

async function deleteLock(lock) {
    const userId = pick(lock, 'admincustomerid', 'adminCustomerId', 'admin_id');
    let removed = false;
    if (lock._storage !== 'json') {
        try {
            const { error } = await db().from('attendancelocks').delete().eq('id', String(pick(lock, 'id', '_id')));
            if (!error) removed = true;
        } catch (e) { /* JSON dan ham o'chiramiz */ }
    }
    try {
        const { settings, locks } = await readJsonLocks(userId);
        const rest = locks.filter(l => String(pick(l, 'id', '_id')) !== String(pick(lock, 'id', '_id')));
        if (rest.length !== locks.length) {
            await writeJsonLocks(userId, settings, rest);
            removed = true;
        }
    } catch (e) { /* jadvaldan o'chgan bo'lsa yetarli */ }
    return removed;
}

module.exports = {
    LEGACY_EDIT_WINDOW_MS,
    nextScheduleStart,
    fallbackDeadline,
    computeEditDeadline,
    resolveEditDeadline,
    formatDeadlineUz,
    lockSentAt,
    lockEditDeadline,
    lockCanEdit,
    lockRemainingMs,
    lockView,
    findLock,
    insertLock,
    deleteLock
};
