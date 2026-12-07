// ============================================================
// MISC HELPERS - SUPABASE VERSIYA
// ============================================================

function escapeMd(text) {
    if (text === null || text === undefined) return '';
    return String(text).replace(/([_*\[\]()~`>#+\-=|{}.!\\])/g, '\\$1');
}

module.exports = { escapeMd };
