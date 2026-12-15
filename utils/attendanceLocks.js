// ============================================================
// ATTENDANCE LOCKS — yuborilgan davomatni muzlatish
// ⭐ Tahrirlash oynasi: yuborilgan vaqtdan (sentat) 20 soat.
//    20 soatdan keyin davomat to'liq muzlaydi (unlock rad etiladi).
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

const EDIT_WINDOW_HOURS = 20;
const EDIT_WINDOW_MS = EDIT_WINDOW_HOURS * 60 * 60 * 1000;

function pick(obj, ...names) {
    if (!obj) return undefined;
    for (const n of names) {
        if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    }
    return undefined;
}

function lockSentAt(lock) {
    if (!lock) return null;
    const v = pick(lock, 'sentat', 'sentAt', 'lockedat', 'lockedAt', 'createdat', 'createdAt');
    if (!v) return null;
    const d = new Date(v);
    return isNaN(d.getTime()) ? null : d;
}

function lockEditDeadline(lock) {
    const sent = lockSentAt(lock);
    return sent ? new Date(sent.getTime() + EDIT_WINDOW_MS) : null;
}

// Vaqt belgisi yo'q eski lock: muddatni isbotlab bo'lmaydi —
// tahrirlashga ruxsat (yangi locklar doim sentat bilan yoziladi).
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
        editWindowHours: EDIT_WINDOW_HOURS,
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
        // groupid yozilmagan eski lock ham shu kunga tegishli deb olinadi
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
    // Faqat oxirgi 200 ta lock saqlanadi (JSON shishib ketmasin)
    const trimmed = locks.slice(-200);
    const { error } = await supabase
        .from('admincustomers')
        .update({ telegramsettings: { ...settings, attendanceLocks: trimmed }, updatedat: new Date().toISOString() })
        .eq('id', String(userId));
    if (error) throw new Error(error.message);
}

async function findLock(userId, date, lockType, groupId) {
    try {
        const { data, error } = await db().from('attendancelocks').select('*').limit(1000);
        if (!error && Array.isArray(data)) {
            const found = data.find(l => lockMatches(l, { userId, date, lockType, groupId }));
            if (found) return { ...found, _storage: 'table' };
        }
    } catch (e) { /* jadval bo'lmasa JSON ga o'tamiz */ }
    const { locks } = await readJsonLocks(userId);
    const found = locks.find(l => lockMatches(l, { userId, date, lockType, groupId }));
    return found ? { ...found, _storage: 'json' } : null;
}

async function insertLock(payload) {
    const now = new Date().toISOString();
    const lock = {
        ...payload,
        lockedat: payload.lockedat || now,
        sentat: payload.sentat || payload.lockedat || now
    };
    try {
        await safeLockInsert(lock);
        return { saved: true, storage: 'table', lock };
    } catch (tableErr) {
        // Jadval yo'q/ustun yetishmaydi — JSON zaxiraga yozamiz,
        // aks holda yuborilgan davomat muzlamay qolardi.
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
    // JSON zaxirada ham bo'lishi mumkin — ikkalasidan ham tozalaymiz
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
    EDIT_WINDOW_HOURS,
    EDIT_WINDOW_MS,
    lockSentAt,
    lockEditDeadline,
    lockCanEdit,
    lockRemainingMs,
    lockView,
    findLock,
    insertLock,
    deleteLock
};
