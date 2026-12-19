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

test('raqamlar o\'zbekcha so\'z bilan o\'qiladi', () => {
  const { normalizeForSpeech, OUTPUT_FORMAT } = require('../services/edgeTts');
  assert.equal(OUTPUT_FORMAT, 'audio-24khz-96kbitrate-mono-mp3');
  assert.equal(normalizeForSpeech('Daromad 2 500 000 so\'m', 'uz'), 'Daromad ikki million besh yuz ming so\'m');
  assert.equal(normalizeForSpeech('3 ta qarzdor, 25%', 'uz'), 'uch ta qarzdor, yigirma besh foiz');
  assert.equal(normalizeForSpeech('100 ming', 'uz'), 'yuz ming');
  assert.equal(normalizeForSpeech('2026-yil', 'uz'), 'ikki ming yigirma olti-yil');
  assert.equal(normalizeForSpeech('3,5', 'uz'), 'uch vergul besh');
  assert.equal(normalizeForSpeech('Salom! Men Luna.', 'uz'), 'Salom! Men Luna.');
});

test('routes/index tts bilan yuklanadi', () => {
  const index = require('../routes/index');
  assert.equal(typeof index, 'function');
});
