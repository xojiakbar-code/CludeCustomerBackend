// ============================================================
// SCHEDULE GATE — tanlangan kunda dars/ish kuni bormi?
// Xodim: workdays, o'qituvchi: lessons, guruh: schedule.
// Kun nomlari o'zbek/ingliz/rus/raqamli variantlarda taniladi.
// Jadval umuman kiritilmagan bo'lsa ham "yo'q" hisoblanadi
// (qulf chiqadi, foydalanuvchi qulfni ochib belgilashi mumkin).
// ============================================================

const DAY_INDEX = {
    yakshanba: 0, sunday: 0, sun: 0, 'воскресенье': 0, '0': 0, '7': 0,
    dushanba: 1, monday: 1, mon: 1, 'понедельник': 1, '1': 1,
    seshanba: 2, tuesday: 2, tue: 2, 'вторник': 2, '2': 2,
    chorshanba: 3, wednesday: 3, wed: 3, 'среда': 3, '3': 3,
    payshanba: 4, thursday: 4, thu: 4, 'четверг': 4, '4': 4,
    juma: 5, friday: 5, fri: 5, 'пятница': 5, '5': 5,
    shanba: 6, saturday: 6, sat: 6, 'суббота': 6, '6': 6
};

function pick(obj, ...names) {
    if (!obj) return undefined;
    for (const n of names) if (obj[n] !== undefined && obj[n] !== null) return obj[n];
    return undefined;
}

function dayIndexOf(entry) {
    if (entry === null || entry === undefined) return null;
    const raw = typeof entry === 'object'
        ? pick(entry, 'day', 'kun', 'weekday', 'dayName', 'day_name', 'dayIndex')
        : entry;
    if (raw === undefined || raw === null) return null;
    const key = String(raw).trim().toLowerCase().replace(/['’`]/g, '');
    return DAY_INDEX[key] ?? null;
}

function parseEntries(raw) {
    let arr = raw;
    if (typeof arr === 'string') { try { arr = JSON.parse(arr); } catch (e) { arr = []; } }
    return Array.isArray(arr) ? arr : [];
}

// Sana (YYYY-MM-DD) hafta kuni: 0=Yakshanba ... 6=Shanba
function weekdayOf(dateStr) {
    const m = String(dateStr || '').split('T')[0].match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay();
}

function hasScheduleOn(entries, dateStr) {
    const wd = weekdayOf(dateStr);
    if (wd === null) return false;
    return parseEntries(entries).some(e => dayIndexOf(e) === wd);
}

function entriesOfPerson(person, type) {
    if (!person) return [];
    if (type === 'staff') return parseEntries(pick(person, 'workdays', 'workDays'));
    if (type === 'teacher') return parseEntries(pick(person, 'lessons', 'schedule'));
    return parseEntries(pick(person, 'schedule', 'lessons'));
}

function personHasScheduleOn(person, type, dateStr) {
    return hasScheduleOn(entriesOfPerson(person, type), dateStr);
}

module.exports = { DAY_INDEX, dayIndexOf, parseEntries, weekdayOf, hasScheduleOn, entriesOfPerson, personHasScheduleOn };
