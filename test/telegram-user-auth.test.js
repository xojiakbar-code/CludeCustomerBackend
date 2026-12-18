const test = require('node:test'); const assert = require('node:assert');
const tg = require('../services/telegramUserAuth');
test('apiConfig requires id + 32hex hash', () => {
  assert.equal(tg.apiConfig({}).configured, false);
  assert.equal(tg.apiConfig({ TELEGRAM_API_ID: '123', TELEGRAM_API_HASH: 'a'.repeat(32) }).configured, true);
  assert.equal(tg.apiConfig({ TELEGRAM_API_ID: 'x', TELEGRAM_API_HASH: 'a'.repeat(32) }).configured, false);
});
test('normalizePhone', () => {
  assert.equal(tg.normalizePhone('+998 90 123-45-67'), '+998901234567');
  assert.equal(tg.normalizePhone('00998901234567'), '+998901234567');
  assert.equal(tg.normalizePhone('123'), null);
});
test('mapError', () => {
  assert.equal(tg.mapError(new Error('PHONE_CODE_INVALID')).code, 'code_invalid');
  assert.equal(tg.mapError(new Error('SESSION_PASSWORD_NEEDED')).code, 'password_needed');
  assert.equal(tg.mapError(new Error('FLOOD_WAIT_42')).seconds, 42);
});
