// Single-host pin: only Render may open the MTProto session
// (AUTH_KEY_DUPLICATED when Render + Abasthan both held it).
const test = require('node:test');
const assert = require('node:assert');
const { isPrimaryRequest, isPrimaryHost, primaryUrl } = require('../utils/telegramPrimary');
const { mapError } = require('../services/telegramUserAuth');

test('render host is primary, abasthan proxies', () => {
  assert.equal(isPrimaryRequest({ hostname: 'cludecustomerbackend.onrender.com' }, {}), true);
  assert.equal(isPrimaryRequest({ hostname: 'ravioli-unruly-butterfly.abasthan.app' }, {}), false);
  assert.equal(isPrimaryRequest({ hostname: 'localhost' }, {}), true);
});
test('env markers and explicit flag', () => {
  assert.equal(isPrimaryHost({ RENDER_SERVICE_ID: 'srv-x' }), true);
  assert.equal(isPrimaryHost({ NODE_ENV: 'production' }), false);
  assert.equal(isPrimaryRequest({ hostname: 'x.abasthan.app' }, { TELEGRAM_PRIMARY: '1' }), true);
  assert.equal(isPrimaryRequest({ hostname: 'x.onrender.com' }, { TELEGRAM_PRIMARY: '0' }), false);
});
test('primary url default + override', () => {
  assert.equal(primaryUrl({}), 'https://cludecustomerbackend.onrender.com');
  assert.equal(primaryUrl({ TELEGRAM_PRIMARY_URL: 'https://example.com/' }), 'https://example.com');
});
test('AUTH_KEY_DUPLICATED maps to its own code', () => {
  assert.equal(mapError(new Error('AUTH_KEY_DUPLICATED')).code, 'auth_key_duplicated');
});
