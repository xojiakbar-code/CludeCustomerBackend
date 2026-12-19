process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || 'test';
const assert = require('assert');
const { normalizePhone, parsePhoneFromText, buildEditPatch, normalizeToolArgs, describeAction } = require('../services/aiTools');
const { selectTools } = require('../routes/ai')._test;

// Foydalanuvchi aniq aytgan raqam matndan olinadi
assert.strictEqual(parsePhoneFromText("Madina Karimova ga shu telefon raqamni qo'shib qo'y +998940334492"), '+998940334492');
assert.strictEqual(parsePhoneFromText('telefon: 90 123 45 67'), '+998901234567');
assert.strictEqual(parsePhoneFromText('300000 som tolov'), null);
assert.strictEqual(normalizePhone('998940334492'), '+998940334492');
assert.strictEqual(normalizePhone(998940334492), '+998940334492');

// Model har xil kalit bilan bersa ham phone ga keladi
assert.strictEqual(normalizeToolArgs('edit_record', { kind: 'student', idOrName: 'x', telefon: '+998940334492' }).phone, '+998940334492');
assert.strictEqual(normalizeToolArgs('edit_record', { kind: 'student', idOrName: 'x', changes: { phone: '940334492' } }).phone, '+998940334492');
assert.strictEqual(normalizeToolArgs('edit_record', { kind: 'student', idOrName: 'x', amount: 998940334492 }).phone, '+998940334492');

// Bo'sh tahrir (faqat identifikator ism) o'zgarish hisoblanmaydi
const row = { id: '1', fullname: 'Madina Karimova', phone: '', email: '', status: 'active', monthlypayment: 300000 };
let r = buildEditPatch(row, { kind: 'student', idOrName: '1', fullName: 'Madina Karimova' });
assert.deepStrictEqual(r.changes, []);
assert.deepStrictEqual(r.intended, ['fullname']);
// Telefonsiz umuman maydon yo'q
r = buildEditPatch(row, { kind: 'student', idOrName: '1' });
assert.deepStrictEqual(r.intended, []);
// Telefon tahriri haqiqiy o'zgarish
r = buildEditPatch(row, { kind: 'student', idOrName: '1', phone: '+998940334492' });
assert.deepStrictEqual(r.changes, ['phone']);
assert.strictEqual(r.patch.phone, '+998940334492');
// Allaqachon shu raqam bo'lsa o'zgarish yo'q, lekin intended bor
r = buildEditPatch({ ...row, phone: '+998940334492' }, { kind: 'student', idOrName: '1', phone: '940334492' });
assert.deepStrictEqual(r.changes, []);
assert.deepStrictEqual(r.intended, ['phone']);

// Tasdiq kartasida telefon ko'rinadi
const d = describeAction('edit_record', { kind: 'student', idOrName: 'Madina Karimova', phone: '+998940334492' });
assert.ok(d.includes('+998940334492'), d);

// Routing: telefon qo'shish = edit_record, yangi o'quvchi emas
const names = selectTools([{ role: 'user', content: "Madina Karimova ga shu telefon raqamni qo'shib qo'y +998940334492" }]).map(x => x.name);
assert.ok(names.includes('edit_record'), names.join(','));
assert.ok(!names.includes('add_student'), names.join(','));
console.log('luna-edit-record-phone: OK');
