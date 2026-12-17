// Gemini thoughtSignature: model partlari keyingi so'rovda aynan qaytishi shart
const test = require('node:test');
const assert = require('node:assert/strict');
const { callProvider } = require('../services/aiProviders');

const tools = [
  { name: 'generate_image', description: 'rasm', schema: { type: 'object', properties: { prompt: { type: 'string' } } } },
  { name: 'search_image', description: 'qidiruv', schema: { type: 'object', properties: { query: { type: 'string' } } } }
];
const reply = parts => ({ status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }] }) });

test('parallel functionCall: thoughtSignature va xom partlar saqlanadi', async () => {
  const bodies = [];
  const fetchImpl = async (url, opts) => {
    bodies.push(JSON.parse(opts.body));
    if (bodies.length === 1) return reply([
      { text: 'Yarataman', thoughtSignature: 'sig-text' },
      { functionCall: { name: 'generate_image', args: { prompt: 'logo' } }, thoughtSignature: 'sig-first' },
      { functionCall: { name: 'search_image', args: { query: 'logo' } } }
    ]);
    return reply([{ text: 'Tayyor' }]);
  };
  const base = { provider: 'gemini', model: 'gemini-3.5-flash-lite', key: 'test', system: 's', tools, fetchImpl };
  const r1 = await callProvider({ ...base, messages: [{ role: 'user', content: 'logo yarat' }] });
  assert.equal(r1.toolCalls.length, 2);
  assert.equal(r1.toolCalls[0].thoughtSignature, 'sig-first');
  const messages = [
    { role: 'user', content: 'logo yarat' },
    { role: 'assistant', content: r1.text, toolCalls: r1.toolCalls },
    ...r1.toolCalls.map(c => ({ role: 'tool', toolCallId: c.id, name: c.name, content: { ok: true } }))
  ];
  const r2 = await callProvider({ ...base, messages });
  assert.equal(r2.text, 'Tayyor');
  const modelTurn = bodies[1].contents.find(c => c.role === 'model');
  assert.deepEqual(modelTurn.parts, [
    { text: 'Yarataman', thoughtSignature: 'sig-text' },
    { functionCall: { name: 'generate_image', args: { prompt: 'logo' } }, thoughtSignature: 'sig-first' },
    { functionCall: { name: 'search_image', args: { query: 'logo' } } }
  ]);
});

test('eski tarix imzosiz 400 bersa matnga aylantirib qayta urinadi', async () => {
  const bodies = [];
  const fetchImpl = async (url, opts) => {
    bodies.push(JSON.parse(opts.body));
    if (bodies.length === 1) return { status: 400, headers: { get: () => null }, text: async () => JSON.stringify({ error: { message: 'Function call is missing a thought_signature in functionCall parts.' } }) };
    return reply([{ text: 'Davom etdim' }]);
  };
  const r = await callProvider({ provider: 'gemini', model: 'gemini-3.5-flash-lite', key: 'test', system: 's', tools, fetchImpl, messages: [
    { role: 'user', content: 'logo' },
    { role: 'assistant', content: '', toolCalls: [{ id: 'g1', name: 'generate_image', args: { prompt: 'logo' } }] },
    { role: 'tool', toolCallId: 'g1', name: 'generate_image', content: { ok: true } }
  ] });
  assert.equal(r.text, 'Davom etdim');
  assert.equal(bodies.length, 2);
  assert.ok(!JSON.stringify(bodies[1].contents).includes('functionCall'));
});
