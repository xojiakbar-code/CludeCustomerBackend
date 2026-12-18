process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || 'test';
const test = require('node:test');
const assert = require('node:assert');
const { parseSendAt, fmtTashkent } = require('../services/poofSchedule');
const ai = require('../routes/ai')._test;

test('parse 22:47 Tashkent same day', () => {
  const now = new Date('2026-12-18T17:45:00Z'); // 22:45 Tashkent
  const at = parseSendAt({ time: '22:47' }, now);
  assert.equal(fmtTashkent(at), '2026-12-18 22:47');
});
test('past time rolls to tomorrow, ertaga adds a day', () => {
  const now = new Date('2026-12-18T17:50:00Z'); // 22:50 Tashkent
  assert.equal(fmtTashkent(parseSendAt({ time: '22:47' }, now)), '2026-12-19 22:47');
  assert.equal(fmtTashkent(parseSendAt({ time: '09:00', day: 'ertaga' }, now)), '2026-12-19 09:00');
  assert.equal(fmtTashkent(parseSendAt({ time: '9 05', date: '2026-12-20' }, now)), '2026-12-20 09:05');
});
test('example sentence routes to schedule tool only', () => {
  const msg = [{ role: 'user', content: "Men uxlashga yotmoqdaman soat 22 47 da poof ni och va clude_crm ga shu xabarni yozib qoy Poof" }];
  const names = ai.selectTools(msg).map(t => t.name || t.function?.name);
  assert.ok(names.includes('poof_schedule_message'), names.join(','));
  assert.ok(!names.includes('poof_send_message'));
  assert.equal(ai.explicitPoofScheduleCall(msg[0].content, { chat: 'clude_crm', text: 'Poof', time: '22:47' }), true);
  assert.equal(ai.explicitPoofScheduleCall(msg[0].content, { chat: 'clude_crm', text: 'Salom', time: '22:47' }), false);
  assert.equal(ai.explicitPoofScheduleCall(msg[0].content, { chat: 'Onam', text: 'Poof', time: '22:47' }), false);
});
test('check-unread never schedules', () => {
  assert.equal(ai.hasPoofScheduleText('poofda kimdir xabar yozdimi tekshir soat 22:47'), false);
});
test('deterministic parse: text Poof, no date, past rolls tomorrow', () => {
  const s="Men uxlashga yotmoqdaman soat 22 47 da poof ni och va clude_crm ga shu xabarni yozib qoy Poof";
  assert.deepEqual(ai.parsePoofScheduleRequest(s), {chat:'clude_crm',text:'Poof',time:'22:47'});
  const now=new Date('2026-12-18T17:53:00Z');
  assert.equal(fmtTashkent(parseSendAt({time:'22:47',date:'2026-12-18'},now)),'2026-12-19 22:47');
  assert.equal(ai.cleanAnswer('poof_schedule_message(chat_id="clude_crm", message="Poof")'),'');
});
test('just-passed time sends immediately, old past rolls tomorrow', () => {
  const now = new Date('2026-12-18T18:18:40Z'); // 23:18:40 Tashkent
  const at = parseSendAt({ time: '23:18' }, now);
  assert.ok(at.getTime() - now.getTime() <= 2000, fmtTashkent(at));
  assert.equal(fmtTashkent(parseSendAt({ time: '23:10' }, now)), '2026-12-19 23:10');
});
