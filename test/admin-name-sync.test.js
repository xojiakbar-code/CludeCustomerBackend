const assert = require('assert');
const { adminNameOf, adminNamePayload, adminNameAliases, adminNameNeedsSync } = require('../utils/adminName');
// CludeCRM yozgan qator: faqat fullname bor
assert.strictEqual(adminNameOf({ fullname: 'miniMAX' }), 'miniMAX');
// Admin Main o'qiydigan aliaslar hammasi to'ladi
const a = adminNameAliases({ fullname: 'miniMAX', name: '' });
assert.deepStrictEqual(a, { name: 'miniMAX', fullName: 'miniMAX', fullname: 'miniMAX', full_name: 'miniMAX' });
// Teskari holat: faqat name bor
assert.strictEqual(adminNameAliases({ name: 'Ali' }).fullname, 'Ali');
// Saqlashda barcha ustunlarga yoziladi (safeWrite yo'qini tashlaydi)
assert.deepStrictEqual(adminNamePayload(' miniMAX '), { fullname: 'miniMAX', name: 'miniMAX', full_name: 'miniMAX' });
// Sinxron kerakligi aniqlanadi
assert.strictEqual(adminNameNeedsSync({ fullname: 'miniMAX', name: '' }), true);
assert.strictEqual(adminNameNeedsSync({ fullname: 'miniMAX', name: 'miniMAX' }), false);
assert.strictEqual(adminNameNeedsSync({ fullname: 'miniMAX' }), false);
console.log('admin-name-sync: 7/7 ok');
