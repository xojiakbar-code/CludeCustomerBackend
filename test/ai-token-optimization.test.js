// Luna Groq token optimizatsiyasi testlari: node --test test/ai-token-optimization.test.js
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || 'test';
const test = require('node:test');
const assert = require('node:assert/strict');
const ai = require('../routes/ai')._test;
const toolsSvc = require('../services/aiTools');

const user = content => [{ role: 'user', content }];
const names = msgs => ai.selectTools(msgs).map(t => t.name);

test('CRM grafik: faqat chart_data + make_chart, plansiz', () => {
  assert.deepEqual(names(user("To'lov usullari ulushini grafik qil")), ['chart_data', 'make_chart']);
  assert.deepEqual(names(user('Oylik daromad va zararni grafik qil')), ['chart_data', 'make_chart']);
  assert.deepEqual(names(user("Guruhlar to'lishini ustunli grafikda ko'rsat")), ['chart_data', 'make_chart']);
  assert.deepEqual(names(user('Davomat foizini grafik qil')), ['chart_data', 'make_chart']);
});

test('oddiy qidiruv/rasm/o\'qishda plan yo\'q, yozishda bor', () => {
  assert.ok(!names(user('Muse AI qaysi kompaniyaga tegishli?')).includes('plan'));
  assert.deepEqual(names(user('Sinfxona rasmini generatsiya qil')), ['search_image', 'generate_image']);
  assert.ok(!names(user('Qarzdorlarni ko\'rsat')).includes('plan'));
  assert.ok(names(user("Yangi o'quvchi qo'sh: Ali, oylik 300000")).includes('plan'));
});

test('reja qadamlari o\'zbekcha chiqadi', () => {
  const steps = toolsSvc.normalizePlanSteps({ steps: [
    'list_payments for current month',
    'calculate share of each payment method',
    'make_chart pie of payment method shares'
  ] });
  assert.deepEqual(steps, [
    "Joriy oy to'lovlarini olish",
    "Har bir to'lov usuli ulushini hisoblash",
    "Ulushlarni doiraviy grafikda ko'rsatish"
  ]);
});

test('agregatlar tayyor labels/series beradi', () => {
  const pays = [
    { status: 'paid', paymenttype: 'student_fee', paymentmethod: 'cash', amount: 150000, paidat: '2026-12-01' },
    { status: 'paid', paymenttype: 'student_fee', paymentmethod: 'click', amount: 300000, paidat: '2026-12-02' },
    { status: 'paid', paymenttype: 'teacher_salary', paymentmethod: 'cash', amount: 800000, paidat: '2026-12-03' },
    { status: 'unpaid', paymenttype: 'student_fee', paymentmethod: 'payme', amount: 999000, paidat: '2026-12-04' }
  ];
  const pm = toolsSvc.aggregatePaymentMethods(pays, { period: 'all' });
  assert.equal(pm.type, 'donut');
  assert.deepEqual(pm.labels, ['Click', 'Naqd pul']); // maosh va to'lanmagan kirmaydi
  assert.deepEqual(pm.series, [{ name: 'Daromad', data: [300000, 150000] }]);
  assert.equal(pm.total, 450000);
  assert.ok(JSON.stringify(pm).length <= 700);

  const fin = toolsSvc.aggregateMonthlyFinance(pays, { months: 2, today: '2026-12-16' });
  assert.deepEqual(fin.labels, ['Noy 26', 'Dek 26']);
  assert.deepEqual(fin.series[0].data, [0, 450000]);
  assert.deepEqual(fin.series[1].data, [0, 800000]);

  const gf = toolsSvc.aggregateGroupFill([
    { name: 'Cefr', students: [1, 2, 3] }, { name: 'Matematika', students: [1] }
  ]);
  assert.deepEqual(gf.labels, ['Cefr', 'Matematika']);
  assert.deepEqual(gf.series[0].data, [3, 1]);

  const att = toolsSvc.aggregateAttendanceRate([
    { date: '2026-12-01', status: 'present' }, { date: '2026-12-02', status: 'present' },
    { date: '2026-12-03', status: 'absent' }, { date: '2026-12-04', status: 'absent_reason' }
  ], { months: 2, today: '2026-12-16' });
  assert.deepEqual(att.series[0].data, [0, 50]);
  assert.equal(att.unit, '%');
});

test('Groq trim: tarix 2 almashuv, vosita natijasi <=700, max_tokens 800', () => {
  const msgs = [];
  for (let i = 0; i < 5; i++) {
    msgs.push({ role: 'user', content: 'savol ' + i + ' ' + 'x'.repeat(500) });
    msgs.push({ role: 'assistant', content: 'javob ' + i + ' ' + 'y'.repeat(500) });
  }
  msgs.push({ role: 'user', content: 'grafik qil' });
  msgs.push({ role: 'assistant', content: '', toolCalls: [{ id: '1', name: 'chart_data', args: { kind: 'payment_methods' } }] });
  msgs.push({ role: 'tool', toolCallId: '1', name: 'chart_data', content: { data: 'z'.repeat(5000) } });
  const trimmed = ai.trimMessages(msgs, 'groq');
  const prior = trimmed.slice(0, -3);
  assert.equal(prior.length, 4); // oxirgi 2 almashuv
  assert.ok(prior.every(m => m.content.length <= 300));
  const toolMsg = trimmed[trimmed.length - 1];
  assert.ok(JSON.stringify(toolMsg.content).length <= 730);
  assert.equal(ai.maxTokensFor('groq', user('grafik qil')), 800);
  assert.equal(ai.maxTokensFor('groq', user('App.jsx kod yoz')), 4000); // kod kesilmaydi
});

test('grafik raundi tokeni: oldin vs keyin', () => {
  const msgs = user("To'lov usullari ulushini grafik qil");
  // OLDIN: plan + barcha o'qish vositalari + make_chart, max_tokens 1200
  const oldNames = ['plan', 'dashboard_summary', 'search_students', 'search_teachers', 'search_staff',
    'search_groups', 'search_subjects', 'get_profile', 'list_payments', 'reports_summary',
    'list_debtors', 'attendance_by_date', 'list_notifications', 'group_fill', 'make_chart'];
  const oldTools = toolsSvc.TOOLS.filter(t => oldNames.includes(t.name)).map(ai.compactTool);
  const before = ai.estimateTokens({ system: ai.SYSTEM, messages: ai.trimMessages(msgs, 'groq'), tools: oldTools, max_tokens: 1200 });
  const after = ai.estimateTokens({ system: ai.SYSTEM, messages: ai.trimMessages(msgs, 'groq'), tools: ai.selectTools(msgs), max_tokens: ai.maxTokensFor('groq', msgs) });
  console.log(`grafik 1-raund taxminiy token: oldin ~${before}, keyin ~${after} (${Math.round((1 - after / before) * 100)}% kam)`);
  assert.ok(after < before * 0.65, `after=${after} before=${before}`);
});
