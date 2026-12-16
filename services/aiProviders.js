// AI provayder adapterlari: Gemini / OpenAI / Anthropic.
// Ichki xabar formati: {role:'user'|'assistant'|'tool', content, toolCalls?:[{id,name,args}], toolCallId, name}
const DEFAULT_MODELS = { gemini: 'gemini-2.5-flash', openai: 'gpt-4o-mini', anthropic: 'claude-sonnet-4-5' };

function friendlyError(provider, status, bodyText) {
  const t = String(bodyText || '').slice(0, 400);
  if (status === 400 && /api key|API_KEY/i.test(t)) return "API kalit noto'g'ri. Sozlamalarda kalitni tekshiring.";
  if (status === 401 || status === 403) return "API kalit qabul qilinmadi (401/403). Kalitni tekshirib qayta kiriting.";
  if (status === 429) return "Limit tugadi (429). Biroz kutib qayta urining yoki boshqa kalit/model tanlang.";
  if (status === 404) return "Model topilmadi (404). Model nomini tekshiring.";
  return `AI xizmati xato qaytardi (${status}). ${t.slice(0, 160)}`;
}
async function postJson(url, headers, body, fetchImpl) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60000);
  try {
    const res = await (fetchImpl || fetch)(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: ctrl.signal });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch (e) {}
    return { status: res.status, json, text };
  } catch (e) {
    if (e.name === 'AbortError') throw new Error("AI javobi 60 soniyada kelmadi. Qayta urining.");
    throw new Error('AI xizmatiga ulanib bo\'lmadi: ' + e.message);
  } finally { clearTimeout(timer); }
}

// JSON schema tozalash (Gemini ba'zi kalitlarni qabul qilmaydi)
function cleanSchema(s) {
  if (!s || typeof s !== 'object') return s;
  const out = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === 'additionalProperties') continue;
    out[k] = Array.isArray(v) ? v.map(cleanSchema) : (v && typeof v === 'object' ? cleanSchema(v) : v);
  }
  return out;
}

async function callGemini({ model, key, system, messages, tools, fetchImpl }) {
  const contents = messages.map(m => {
    if (m.role === 'tool') return { role: 'user', parts: [{ functionResponse: { name: m.name, response: { result: m.content } } }] };
    if (m.role === 'assistant' && m.toolCalls?.length) return { role: 'model', parts: [...(m.content ? [{ text: m.content }] : []), ...m.toolCalls.map(c => ({ functionCall: { name: c.name, args: c.args || {} } }))] };
    return { role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content || '' }] };
  });
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents,
    tools: [{ functionDeclarations: tools.map(t => ({ name: t.name, description: t.description, parameters: cleanSchema(t.schema) })) }],
    generationConfig: { temperature: 0.3 }
  };
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const { status, json, text } = await postJson(url, { 'x-goog-api-key': key }, body, fetchImpl);
  if (status !== 200 || !json) throw new Error(friendlyError('gemini', status, text));
  const parts = json.candidates?.[0]?.content?.parts || [];
  const textOut = parts.filter(p => p.text).map(p => p.text).join('');
  const toolCalls = parts.filter(p => p.functionCall).map((p, i) => ({ id: 'g' + Date.now() + '_' + i, name: p.functionCall.name, args: p.functionCall.args || {} }));
  return { text: textOut, toolCalls };
}

async function callOpenAI({ model, key, system, messages, tools, fetchImpl }) {
  const msgs = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (m.role === 'tool') msgs.push({ role: 'tool', tool_call_id: m.toolCallId, content: JSON.stringify(m.content) });
    else if (m.role === 'assistant' && m.toolCalls?.length) msgs.push({ role: 'assistant', content: m.content || null, tool_calls: m.toolCalls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args || {}) } })) });
    else msgs.push({ role: m.role, content: m.content || '' });
  }
  const body = { model, messages: msgs, temperature: 0.3, tools: tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } })) };
  const { status, json, text } = await postJson('https://api.openai.com/v1/chat/completions', { Authorization: 'Bearer ' + key }, body, fetchImpl);
  if (status !== 200 || !json) throw new Error(friendlyError('openai', status, text));
  const msg = json.choices?.[0]?.message || {};
  const toolCalls = (msg.tool_calls || []).map(c => { let args = {}; try { args = JSON.parse(c.function.arguments || '{}'); } catch (e) {} return { id: c.id, name: c.function.name, args }; });
  return { text: msg.content || '', toolCalls };
}

async function callAnthropic({ model, key, system, messages, tools, fetchImpl }) {
  const msgs = [];
  for (const m of messages) {
    if (m.role === 'tool') msgs.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: m.toolCallId, content: JSON.stringify(m.content) }] });
    else if (m.role === 'assistant' && m.toolCalls?.length) msgs.push({ role: 'assistant', content: [...(m.content ? [{ type: 'text', text: m.content }] : []), ...m.toolCalls.map(c => ({ type: 'tool_use', id: c.id, name: c.name, input: c.args || {} }))] });
    else msgs.push({ role: m.role, content: m.content || '' });
  }
  const body = { model, max_tokens: 4096, system, messages: msgs, tools: tools.map(t => ({ name: t.name, description: t.description, input_schema: t.schema })) };
  const { status, json, text } = await postJson('https://api.anthropic.com/v1/messages', { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, body, fetchImpl);
  if (status !== 200 || !json) throw new Error(friendlyError('anthropic', status, text));
  const blocks = json.content || [];
  return {
    text: blocks.filter(b => b.type === 'text').map(b => b.text).join(''),
    toolCalls: blocks.filter(b => b.type === 'tool_use').map(b => ({ id: b.id, name: b.name, args: b.input || {} }))
  };
}

const CALLERS = { gemini: callGemini, openai: callOpenAI, anthropic: callAnthropic };
async function callProvider(opts) {
  const fn = CALLERS[opts.provider];
  if (!fn) throw new Error('Noma\'lum provayder: ' + opts.provider);
  return fn({ ...opts, model: opts.model || DEFAULT_MODELS[opts.provider] });
}
async function testProvider({ provider, model, key, fetchImpl }) {
  const r = await callProvider({ provider, model, key, system: 'Faqat OK deb javob ber.', messages: [{ role: 'user', content: 'Salom' }], tools: [{ name: 'noop', description: 'hech narsa', schema: { type: 'object', properties: {} } }], fetchImpl });
  return { ok: true, sample: (r.text || '').slice(0, 60) };
}
module.exports = { callProvider, testProvider, DEFAULT_MODELS, friendlyError, cleanSchema };
