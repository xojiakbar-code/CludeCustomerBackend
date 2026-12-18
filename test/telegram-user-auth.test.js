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
test('peer token roundtrip + tamper', () => {
  process.env.TELEGRAM_API_ID = '123'; process.env.TELEGRAM_API_HASH = 'a'.repeat(32);
  const { Api, helpers } = require('telegram');
  const p = new Api.InputPeerChannel({ channelId: helpers.returnBigInt('444'), accessHash: helpers.returnBigInt('555') });
  const back = tg.peerFromToken(tg.peerToken(p));
  assert.equal(back.className, 'InputPeerChannel');
  assert.equal(String(back.channelId), '444'); assert.equal(String(back.accessHash), '555');
  assert.equal(tg.peerFromToken('tampered'), null);
  assert.equal(tg.mapError(new Error('CHAT_WRITE_FORBIDDEN')).code, 'chat_write_forbidden');
});
