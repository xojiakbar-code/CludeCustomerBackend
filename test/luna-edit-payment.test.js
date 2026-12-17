process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || 'test';
const assert = require('assert');
const { isEditPaymentText, normalizeToolArgs, describeAction, toolByName } = require('../services/aiTools');
const { selectTools } = require('../routes/ai')._test;

// Tahrirlash buyruqlari
for (const t of [
  "to'lov usulini click ga o'zgartirib qo'y",
  "usulini uzumga almashtir",
  "to'lovni tahrirla, payme qil",
  "oxirgi to'lov usulini humo ga o'zgartir",
]) assert.strictEqual(isEditPaymentText(t), true, t);
// Qo'shish buyruqlari tahrirlash emas
for (const t of [
  "Jasurbek 20000 uzum orqali to'lov qo'sh",
  "yangi to'lov yoz clickdan",
  "salom",
]) assert.strictEqual(isEditPaymentText(t), false, t);

// Routing: tahrirlashda edit_payment bor, add_payment YO'Q (yangi yaratilmaydi)
const names = selectTools([{ role: 'user', content: "to'lov usulini click ga o'zgartirib qo'y" }]).map(x => x.name);
assert.ok(names.includes('edit_payment'), names.join(','));
assert.ok(!names.includes('add_payment'), names.join(','));
// Qo'shishda aksincha
const addNames = selectTools([{ role: 'user', content: "Jasurbekka 20000 uzum to'lov qo'sh" }]).map(x => x.name);
assert.ok(addNames.includes('add_payment'), addNames.join(','));

// Barcha usullar normallashtiriladi
for (const [inp, want] of [['Click','click'],['Uzum','uzum'],['Payme','payme'],['Paynet','paynet'],
  ['Humo','humo'],['Uzcard','uzcard'],['Visa','visa'],['Mastercard','mastercard'],
  ['Apple Pay','applepay'],['Google Pay','googlepay'],['Naqd pul','cash'],['Boshqa','other']]) {
  assert.strictEqual(normalizeToolArgs('edit_payment', { method: inp }).method, want, inp);
}
assert.ok(toolByName.edit_payment.write);
// Tasdiq kartasi: eski → yangi
const d = describeAction('edit_payment', { amount: 20000, oldMethod: 'cash', method: 'click' });
assert.ok(d.includes('Naqd pul → Click'), d);
console.log('luna-edit-payment: OK');
