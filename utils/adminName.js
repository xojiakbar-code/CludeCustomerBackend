// Admin ismi ustun nomlari variantlari: CludeCRM 'fullname' ga yozadi,
// Admin Main esa 'name' ni o'qiydi — shuning uchun hammasi sinxronlanadi.
const NAME_COLUMNS = ['fullname', 'name', 'full_name'];

function adminNameOf(row) {
    if (!row) return '';
    for (const col of [...NAME_COLUMNS, 'fullName']) {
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
    return { name, fullName: name, fullname: name, full_name: name };
}

// Qatorda aliaslar bir-biridan farq qilsa true (o'z-o'zini tuzatish kerak).
function adminNameNeedsSync(row) {
    const name = adminNameOf(row);
    if (!name || !row) return false;
    return NAME_COLUMNS.some(col => col in row && String(row[col] || '').trim() !== name);
}

module.exports = { NAME_COLUMNS, adminNameOf, adminNamePayload, adminNameAliases, adminNameNeedsSync };
