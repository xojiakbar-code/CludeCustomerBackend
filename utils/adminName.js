// Admin ismi ustun nomlari variantlari: CludeCRM 'fullname' ga yozadi,
// Admin Main esa boshqa nomni (name/fish/...) o'qishi mumkin —
// shuning uchun hammasi sinxronlanadi va API'da barcha alias qaytadi.
const NAME_COLUMNS = ['fullname', 'name', 'full_name', 'fish', 'fio', 'display_name'];
const NAME_READ_KEYS = [...NAME_COLUMNS, 'fullName', 'displayName', 'ism', 'username'];

function adminNameOf(row) {
    if (!row) return '';
    for (const col of NAME_READ_KEYS) {
        const v = row[col];
        if (typeof v === 'string' && v.trim()) return v.trim();
    }
    return '';
}

// Yozish payloadi: mavjud bo'lgan barcha ism ustunlariga bir xil qiymat.
// safeWrite jadvalda yo'q ustunni tashlab ketadi.
function adminNamePayload(name) {
    const value = String(name || '').trim();
    const payload = {};
    for (const col of NAME_COLUMNS) payload[col] = value;
    return payload;
}

// API javobi uchun barcha aliaslar bir xil qiymatda.
function adminNameAliases(row) {
    const name = adminNameOf(row);
    return {
        name, fullName: name, fullname: name, full_name: name,
        fish: name, fio: name, ism: name,
        displayName: name, display_name: name
    };
}

// Qatorda aliaslar bir-biridan farq qilsa true (o'z-o'zini tuzatish kerak).
function adminNameNeedsSync(row) {
    const name = adminNameOf(row);
    if (!name || !row) return false;
    return NAME_COLUMNS.some(col => col in row && String(row[col] || '').trim() !== name);
}

module.exports = { NAME_COLUMNS, NAME_READ_KEYS, adminNameOf, adminNamePayload, adminNameAliases, adminNameNeedsSync };
