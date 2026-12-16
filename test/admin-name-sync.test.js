const assert = require('assert');
const { adminNameOf, adminNamePayload, adminNameAliases, adminNameNeedsSync } = require('../utils/adminName');
// CludeCRM yozgan qator: faqat fullname bor
assert.strictEqual(adminNameOf({ fullname: 'miniMAX' }), 'miniMAX');
// Admin Main o'qiydigan aliaslar hammasi to'ladi
const a = adminNameAliases({ fullname: 'miniMAX', name: '' });
assert.deepStrictEqual(a, {
    name: 'miniMAX', fullName: 'miniMAX', fullname: 'miniMAX', full_name: 'miniMAX',
    fish: 'miniMAX', fio: 'miniMAX', ism: 'miniMAX',
    displayName: 'miniMAX', display_name: 'miniMAX'
});
// Teskari holat: faqat name / fish bor
assert.strictEqual(adminNameAliases({ name: 'Ali' }).fullname, 'Ali');
assert.strictEqual(adminNameAliases({ fish: 'Ali Vali' }).name, 'Ali Vali');
// Saqlashda barcha ustunlarga yoziladi (safeWrite yo'qini tashlaydi)
assert.deepStrictEqual(adminNamePayload(' miniMAX '), {
    fullname: 'miniMAX', name: 'miniMAX', full_name: 'miniMAX',
    fish: 'miniMAX', fio: 'miniMAX', display_name: 'miniMAX'
});
// Sinxron kerakligi aniqlanadi (sync-on-read backfill uchun)
assert.strictEqual(adminNameNeedsSync({ fullname: 'miniMAX', name: '' }), true);
assert.strictEqual(adminNameNeedsSync({ fullname: 'miniMAX', fish: '' }), true);
assert.strictEqual(adminNameNeedsSync({ fullname: 'miniMAX', name: 'miniMAX' }), false);
assert.strictEqual(adminNameNeedsSync({ fullname: 'miniMAX' }), false);
// Profil serializatsiyasi: barcha alias + obuna maydonlari
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test';
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || 'test-key';
const { outAdmin } = require('../routes/admin-customers');
const out = outAdmin({
    id: 'x1', fullname: 'miniMAX', email: 'xojiakbar@c.crm', phone: '+998',
    role: 'admin_customer', status: 'active',
    subscription: { type: 'monthly', status: 'active', enddate: '2026-12-17T20:09:00', amount: 299999 }
});
for (const k of ['name', 'fullName', 'fullname', 'full_name', 'fish', 'fio', 'displayName']) {
    assert.strictEqual(out[k], 'miniMAX', k);
}
assert.strictEqual(out.subscriptionType, 'monthly');
assert.strictEqual(out.endDate, '2026-12-17T20:09:00');
assert.strictEqual(out.paymentAmount, 299999);
console.log('admin-name-sync: 14/14 ok');
