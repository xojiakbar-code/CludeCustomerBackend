process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || 'test';
process.env.TELEGRAM_API_ID = process.env.TELEGRAM_API_ID || '12345';
process.env.TELEGRAM_API_HASH = process.env.TELEGRAM_API_HASH || '0123456789abcdef0123456789abcdef';
const test = require('node:test');
const assert = require('node:assert');
const poof = require('../services/poofChats');
const { TOOLS, toolByName, describeAction, normalizeToolArgs } = require('../services/aiTools');
const ai = require('../routes/ai')._test;

const chats = [
  { title: 'Onam', username: null, type: 'user', peer: 'p1', unread: 2, last: { text: 'Salom', out: false } },
  { title: 'CEFR gr', username: null, type: 'group', peer: 'p2', unread: 0, last: { text: '', media: 'photo', out: true } },
  { title: 'Andijon yoshlari', username: 'andijon', type: 'channel', peer: 'p3', unread: 1, last: { text: 'Yangilik' } },
  { title: 'Andijon yoshlar ittifoqi', username: null, type: 'channel', peer: 'p4', unread: 0, last: { text: 'Xabar' } },
];

test('poof tools registered, send is write+confirmAlways', () => {
  for (const n of ['poof_list_chats', 'poof_read_messages', 'poof_send_message']) assert.ok(toolByName[n], n);
  assert.equal(toolByName.poof_send_message.write, true);
  assert.equal(toolByName.poof_send_message.confirmAlways, true);
  assert.ok(!toolByName.poof_list_chats.write && !toolByName.poof_read_messages.write);
});

test('matchChat exact/username/ambiguous', () => {
  assert.equal(poof.matchChat(chats, 'onam').peer, 'p1');
  assert.equal(poof.matchChat(chats, '@andijon').peer, 'p3');
  assert.ok(poof.matchChat(chats, 'andijon yosh').ambiguous.length >= 2);
  assert.equal(poof.matchChat(chats, 'yoqchat'), null);
});

test('briefChat hides peer token', () => {
  const b = poof.briefChat(chats[1]);
  assert.equal(b.peer, undefined);
  assert.equal(b.oxirgiXabar, 'Siz: [Rasm]');
});

test('describe + normalize send', () => {
  const a = normalizeToolArgs('poof_send_message', { name: 'Onam', message: 'Salom' });
  assert.equal(a.chat, 'Onam'); assert.equal(a.text, 'Salom');
  assert.match(describeAction('poof_send_message', a), /Onam.*Salom/);
});

test('selectTools routes poof read/send, not factual', () => {
  const read = ai.selectTools([{ role: 'user', content: 'Poof chatlarimni ko\'rsat' }]).map(x => x.name);
  assert.deepEqual(read.sort(), ['poof_list_chats', 'poof_read_messages']);
  const send = ai.selectTools([{ role: 'user', content: 'Poofda Onamga salom deb xabar yubor' }]).map(x => x.name);
  assert.ok(send.includes('poof_send_message'));
  const crm = ai.selectTools([{ role: 'user', content: 'Qarzdorlarni ko\'rsat' }]).map(x => x.name);
  assert.ok(!crm.includes('poof_send_message'));
});

test('internal secret check', () => {
  assert.ok(poof.checkInternalSecret(poof.internalSecret()));
  assert.ok(!poof.checkInternalSecret('wrong'));
});

test('check-unread request is read-only, never sends (regression)', () => {
  const names = ai.selectTools([{ role: 'user', content: "Menga kimdur xabar yozmabdimi poff dand ekshir" }]).map(x => x.name);
  assert.deepEqual(names.sort(), ['poof_list_chats', 'poof_read_messages']);
  assert.ok(ai.isPoofCheckText("Menga kimdur xabar yozmabdimi poff dand ekshir"));
  assert.ok(!ai.hasExplicitPoofSendText("Menga kimdur xabar yozmabdimi poff dand ekshir"));
  assert.ok(!ai.explicitPoofSendCall("Menga kimdur xabar yozmabdimi poff dand ekshir", { chat: 'CludeCRM', text: 'Nima gap Test Xabar' }));
});

test('send only with explicit recipient + exact text', () => {
  assert.ok(ai.hasExplicitPoofSendText("Poofda Onamga salom deb xabar yubor"));
  assert.ok(ai.explicitPoofSendCall("Poofda Onamga salom deb xabar yubor", { chat: 'Onam', text: 'salom' }));
  // invented text / recipient not in user message -> blocked
  assert.ok(!ai.explicitPoofSendCall("Poofda Onamga salom deb xabar yubor", { chat: 'Onam', text: 'Nima gap Test Xabar' }));
  assert.ok(!ai.explicitPoofSendCall("Poofda Onamga salom deb xabar yubor", { chat: 'CludeCRM', text: 'salom' }));
  // no text given -> no send tool
  const names = ai.selectTools([{ role: 'user', content: 'Poofda Onamga xabar yubor' }]).map(x => x.name);
  assert.ok(!names.includes('poof_send_message'));
});

test('CRM question: no image tools, number only', () => {
  for (const q of ["Hozir nechta o'quvchi bor?", "Shu oy daromad qancha?", "Qarzdorlar nechta?", "Nechta guruh bor rasmi bilan ko'rsat"]) {
    const names = ai.selectTools([{ role: 'user', content: q }]).map(x => x.name);
    assert.ok(!names.includes('search_image') && !names.includes('generate_image') && !names.includes('web_search'), q + ' -> ' + names);
    assert.ok(ai.isCrmText(q), q);
  }
});

test('audit3: substring ambiguity (ona -> Onam + Mening onam)', () => {
  const cs = [...chats, { title: 'Mening onam', username: null, peer: 'p9' }];
  assert.ok(poof.matchChat(cs, 'ona').ambiguous.length >= 2);
  assert.equal(poof.matchChat(cs, 'Onam').peer, 'p1');
});

test('audit3: isPoofText factual adashuvini to\'xtatadi, schedule buzilmaydi', () => {
  assert.ok(ai.isPoofText("Onam Poofda nima yozdi?"));
  assert.ok(ai.isPoofText("Poofda nechta o'qilmagan xabar bor?"));
  assert.ok(ai.isPoofText("Soat 22:47 da Poofda clude_crm ga 'Poof' deb yozib qo'y"));
  assert.ok(!ai.isPoofText('Telegram orqali davomat yubor'));
  assert.ok(!ai.isPoofText('Buloqboshi tumani hokimi kim?'));
  const sched = ai.selectTools([{ role: 'user', content: "Soat 22:47 da Poofda clude_crm ga 'Poof' deb yozib qo'y" }]).map(x => x.name);
  assert.ok(sched.includes('poof_schedule_message') && !sched.includes('poof_send_message') && !sched.includes('web_search'));
  const read = ai.selectTools([{ role: 'user', content: 'Onam Poofda nima yozdi?' }]).map(x => x.name);
  assert.deepEqual(read.sort(), ['poof_list_chats', 'poof_read_messages']);
});

test('audit3: trimMessages poof natijasida oxirgi xabar saqlanadi', () => {
  const msgs = [{ role: 'user', content: 'Poofda Onam nima yozdi?' },
    { role: 'tool', name: 'poof_read_messages', toolCallId: 'x',
      content: { chat: 'Onam', xabarlar: Array.from({ length: 20 }, (_, i) => ({ kimdan: 'Onam', matn: 'xabar-' + i + ' ' + 'a'.repeat(80) })) } }];
  const out = ai.trimMessages(msgs, 'groq');
  const str = JSON.stringify(out[1].content);
  assert.ok(str.includes('xabar-19'), 'oxirgi xabar kesilib ketdi');
  assert.ok(str.length < 3000);
});

test('audit3: friendlyError xom kod chiqarmaydi, schedule xatosi o\'zgarmaydi', () => {
  assert.match(poof.friendlyError(new Error('AUTH_KEY_DUPLICATED')).message, /boshqa serverda/);
  assert.match(poof.friendlyError(new Error('FLOOD_WAIT_42')).message, /42 soniya/);
  assert.equal(poof.friendlyError(new Error('Vaqt aniq aytilmadi (masalan: soat 22:47 da)')).message, 'Vaqt aniq aytilmadi (masalan: soat 22:47 da)');
});

test('audit3: tasdiq kartasida haqiqiy chat nomi (Ali -> Alisher), send+schedule', async () => {
  const orig = poof.resolveTitle;
  poof.resolveTitle = async () => ({ title: 'Alisher', username: '@alisher' });
  try {
    const d1 = await ai.poofCardDescription('u1', 'poof_send_message', { chat: 'Ali', text: 'salom' });
    assert.ok(d1.includes('"Alisher" (@alisher)') && !d1.includes('"Ali"'), d1);
    const d2 = await ai.poofCardDescription('u1', 'poof_schedule_message', { chat: 'Ali', text: 'salom', time: '22:47' });
    assert.ok(d2.includes('"Alisher" (@alisher)') && d2.includes('22:47'), d2);
    poof.resolveTitle = async () => null;
    const d3 = await ai.poofCardDescription('u1', 'poof_send_message', { chat: 'Ali', text: 'salom' });
    assert.match(d3, /chat aniq topilmadi/);
  } finally { poof.resolveTitle = orig; }
});

test('audit3: Luna o\'qishi chatni ko\'rildi qilmaydi (markRead guard)', () => {
  const fs = require('fs'), path = require('path');
  const tgSrc = fs.readFileSync(path.join(__dirname, '..', 'services', 'telegramUserAuth.js'), 'utf8');
  assert.ok(tgSrc.includes('if (opts.markRead !== false) client.markAsRead'));
  const pcSrc = fs.readFileSync(path.join(__dirname, '..', 'services', 'poofChats.js'), 'utf8');
  assert.ok(pcSrc.includes("{ markRead: false }"));
});
