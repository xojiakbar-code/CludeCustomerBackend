// ============================================================
// TIME HELPERS (Toshkent vaqti) - SUPABASE VERSIYA
// ============================================================

function formatDateTime(date) {
    if (!date) return 'Noma\'lum vaqt';
    try {
        const d = new Date(date);
        if (isNaN(d.getTime())) return 'Noma\'lum vaqt';
        return d.toLocaleString('en-GB', {
            timeZone: 'Asia/Tashkent',
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit',
            hour12: false
        }).replace(',', '');
    } catch (error) {
        return 'Noma\'lum vaqt';
    }
}

function getTashkentTime() {
    const now = new Date();
    return new Date(now.getTime() + (5 * 60 * 60 * 1000));
}

function getTashkentDateStr() {
    const d = getTashkentTime();
    return d.toISOString().split('T')[0];
}

function getTashkentTimeStr() {
    const d = getTashkentTime();
    return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

function getTashkentDayName() {
    const days = ['Yakshanba', 'Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba'];
    return days[getTashkentTime().getUTCDay()];
}

function addMinutes(timeStr, mins) {
    const [h, m] = timeStr.split(':').map(Number);
    const total = h * 60 + m + mins;
    const newH = Math.floor(total / 60) % 24;
    const newM = total % 60;
    return `${String(newH).padStart(2, '0')}:${String(newM).padStart(2, '0')}`;
}

function isWithinRange(time, start, end) {
    return time >= start && time < end;
}

module.exports = {
    formatDateTime,
    getTashkentTime,
    getTashkentDateStr,
    getTashkentTimeStr,
    getTashkentDayName,
    addMinutes,
    isWithinRange
};
