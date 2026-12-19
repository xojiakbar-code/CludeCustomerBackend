process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || 'dummy';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.TOKEN_ENCRYPTION_KEY = process.env.TOKEN_ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef';

const test = require('node:test');
const assert = require('node:assert');

test('tts router loads, diag version va ovozlar', async () => {
  const router = require('../routes/tts');
  assert.equal(typeof router, 'function');
  const { VOICES } = require('../services/edgeTts');
  assert.equal(VOICES.uz, 'uz-UZ-MadinaNeural');
  assert.equal(VOICES.ru, 'ru-RU-SvetlanaNeural');
  assert.equal(VOICES.en, 'en-US-AriaNeural');
});

test('routes/index tts bilan yuklanadi', () => {
  const index = require('../routes/index');
  assert.equal(typeof index, 'function');
});
