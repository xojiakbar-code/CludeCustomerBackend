process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || 'test';
const assert = require('assert');
const { parsePaymentMethod, normalizeMethodValue, normalizeToolArgs, describeAction } = require('../services/aiTools');
const cases = [
  ["Jasurbek 20000 uzum orqali to'lov qo'sh", 'uzum'],
  ['clickdan qil', 'click'], ['payme orqali', 'payme'], ['paynetda', 'paynet'],
  ['humo karta', 'humo'], ['uzcard bilan', 'uzcard'], ['visa orqali', 'visa'],
  ['mastercard', 'mastercard'], ['apple pay', 'applepay'], ['google pay', 'googlepay'],
  ['naqd pul', 'cash'], ['nqd berdi', 'cash'],
  ['naqd emas, uzumda qil', 'uzum'],
  ['oddiy tolov qosh', null],
];
for (const [t, want] of cases) assert.strictEqual(parsePaymentMethod(t), want, t);
assert.strictEqual(normalizeMethodValue('Uzum'), 'uzum');
assert.strictEqual(normalizeMethodValue('Naqd pul'), 'cash');
assert.strictEqual(normalizeToolArgs('add_payment', { amount: 20000, usul: 'Uzum' }).method, 'uzum');
assert.ok(describeAction('add_payment', { personIdOrName: 'Jasurbek', amount: 20000, method: 'uzum' }).includes('Uzum'));
console.log('luna-payment-method: OK');
