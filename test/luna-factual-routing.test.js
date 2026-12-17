// Luna faktik savol routing: node --test test/luna-factual-routing.test.js
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || 'test';
const test = require('node:test');
const assert = require('node:assert/strict');
const ai = require('../routes/ai')._test;
const user = content => [{ role: 'user', content }];
const names = c => ai.selectTools(user(c)).map(t => t.name);

test('hokim kim — web_search oladi, vositasiz qolmaydi', () => {
  assert.deepEqual(names('Andijon viloyati buloqboshi tumani hokimi kim'), ['web_search', 'fetch_page']);
  assert.deepEqual(names('Buloqboshi tumani hokimi kim?'), ['web_search', 'fetch_page']);
  assert.ok(names("O'zbekiston prezidenti kim").includes('web_search'));
  assert.ok(names('Muse ni kim yaratgan').includes('web_search'));
  assert.ok(names('Andijon aholisi qancha').includes('web_search'));
  assert.ok(names('Bu qachon ochilgan?').includes('web_search'));
});

test('RU/EN faktik savol ham "?"siz web_search oladi', () => {
  assert.ok(names('Кто хоким Булакбашинского района').includes('web_search'));
  assert.ok(names('Кто президент Узбекистана').includes('web_search'));
  assert.ok(names('Сколько население Андижана').includes('web_search'));
  assert.ok(names('Who is the governor of Andijan').includes('web_search'));
  assert.ok(names('When was Tashkent founded').includes('web_search'));
  assert.ok(names('What is the population of Andijan').includes('web_search'));
  assert.ok(names("O'zbekiston poytaxti").includes('web_search'));
  assert.ok(names("Ertaga yomg'ir yog'adimi").includes('web_search'));
});

test('CRM savoli webga ketmaydi, salom vositasiz', () => {
  assert.ok(!names("Qarzdor o'quvchilar kimlar").includes('web_search'));
  assert.ok(!names('Кто должники').includes('web_search'));
  assert.ok(!names('How many students came today').includes('web_search'));
  assert.deepEqual(names('Salom'), []);
  assert.deepEqual(names('Sen kimsan'), []);
});

test('trivial javob aniqlanadi', () => {
  assert.ok(ai.isTrivialAnswer('Tayyor.'));
  assert.ok(ai.isTrivialAnswer(''));
  assert.ok(!ai.isTrivialAnswer('Buloqboshi hokimi — ...'));
});
