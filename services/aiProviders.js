// AI provayder adapterlari: Gemini / OpenAI / Anthropic.
// Ichki xabar formati: {role:'user'|'assistant'|'tool', content, toolCalls?:[{id,name,args}], toolCallId, name}
const DEFAULT_MODELS = { gemini: 'gemini-2.5-flash', groq: 'llama-3.3-70b-versatile', openai: 'gpt-4o-mini', anthropic: 'claude-sonnet-4-5' };
const IMAGE_MODELS = { gemini: 'gemini-2.5-flash-image', openai: 'gpt-image-1' };

function friendlyError(provider, status, bodyText) {
  const t = String(bodyText || '').slice(0, 400);
  if (status === 400 && /api key|API_KEY/i.test(t)) return "API kalit noto'g'ri. Sozlamalarda kalitni tekshiring.";
  if (status === 401 || status === 403) return "API kalit qabul qilinmadi (401/403). Kalitni tekshirib qayta kiriting.";
  if (status === 429) return provider === 'groq' ? "Groq limiti tugadi (429). Biroz kutib qayta urining yoki modelni almashtiring." : "Limit tugadi (429). Biroz kutib qayta urining yoki boshqa kalit/model tanlang.";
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
    const parts = [{ text: m.content || '' }];
    for (const im of (m.images || [])) if (im && im.data) parts.push({ inlineData: { mimeType: im.mime || 'image/jpeg', data: im.data } });
    return { role: m.role === 'assistant' ? 'model' : 'user', parts };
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

async function callOpenAICompat({ model, key, system, messages, tools, fetchImpl, provider }) {
  const url = provider === 'groq' ? 'https://api.groq.com/openai/v1/chat/completions' : 'https://api.openai.com/v1/chat/completions';
  const msgs = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (m.role === 'tool') msgs.push({ role: 'tool', tool_call_id: m.toolCallId, content: JSON.stringify(m.content) });
    else if (m.role === 'assistant' && m.toolCalls?.length) msgs.push({ role: 'assistant', content: m.content || null, tool_calls: m.toolCalls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args || {}) } })) });
    else if (m.images?.length) msgs.push({ role: m.role, content: [{ type: 'text', text: m.content || '' }, ...m.images.filter(i => i && i.data).map(i => ({ type: 'image_url', image_url: { url: `data:${i.mime || 'image/jpeg'};base64,${i.data}` } }))] });
    else msgs.push({ role: m.role, content: m.content || '' });
  }
  const body = { model, messages: msgs, temperature: 0.3, tools: tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } })), tool_choice: 'auto' };
  if (provider === 'groq') body.parallel_tool_calls = false;
  const { status, json, text } = await postJson(url, { Authorization: 'Bearer ' + key }, body, fetchImpl);
  if (status !== 200 || !json) throw new Error(friendlyError(provider, status, text));
  const msg = json.choices?.[0]?.message || {};
  const toolCalls = (msg.tool_calls || []).map((c, i) => { let args = {}; const raw = c.function?.arguments; if (raw && typeof raw === 'object') args = raw; else { try { args = JSON.parse(raw || '{}'); } catch (e) {} } return { id: c.id || ('tc' + Date.now() + '_' + i), name: c.function?.name, args }; }).filter(c => c.name);
  return { text: msg.content || '', toolCalls };
}

async function callAnthropic({ model, key, system, messages, tools, fetchImpl }) {
  const msgs = [];
  for (const m of messages) {
    if (m.role === 'tool') msgs.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: m.toolCallId, content: JSON.stringify(m.content) }] });
    else if (m.role === 'assistant' && m.toolCalls?.length) msgs.push({ role: 'assistant', content: [...(m.content ? [{ type: 'text', text: m.content }] : []), ...m.toolCalls.map(c => ({ type: 'tool_use', id: c.id, name: c.name, input: c.args || {} }))] });
    else if (m.images?.length) msgs.push({ role: m.role, content: [...m.images.filter(i => i && i.data).map(i => ({ type: 'image', source: { type: 'base64', media_type: i.mime || 'image/jpeg', data: i.data } })), { type: 'text', text: m.content || '' }] });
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

const CALLERS = { gemini: callGemini, openai: o => callOpenAICompat({ ...o, provider: 'openai' }), groq: o => callOpenAICompat({ ...o, provider: 'groq' }), anthropic: callAnthropic };

// Rasm generatsiya: Gemini (gemini-2.5-flash-image) / OpenAI (gpt-image-1).
// Groq va Claude rasm yasay olmaydi — chaqiruvchi qidiruvga tushadi.
async function generateImage({ provider, key, prompt, fetchImpl }) {
  if (provider === 'gemini') {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${IMAGE_MODELS.gemini}:generateContent`;
    const { status, json, text } = await postJson(url, { 'x-goog-api-key': key }, { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'] } }, fetchImpl);
    if (status !== 200 || !json) throw new Error(friendlyError('gemini', status, text));
    const parts = json.candidates?.[0]?.content?.parts || [];
    const img = parts.find(x => x.inlineData?.data);
    if (!img) throw new Error("Gemini rasm qaytarmadi. Boshqacha yozib ko'ring.");
    return { url: `data:${img.inlineData.mimeType || 'image/png'};base64,${img.inlineData.data}`, title: prompt.slice(0, 80), source: 'Gemini (generatsiya)' };
  }
  if (provider === 'openai') {
    const { status, json, text } = await postJson('https://api.openai.com/v1/images/generations', { Authorization: 'Bearer ' + key }, { model: IMAGE_MODELS.openai, prompt, size: '1024x1024', n: 1 }, fetchImpl);
    if (status !== 200 || !json) throw new Error(friendlyError('openai', status, text));
    const d = json.data?.[0] || {};
    const url = d.url || (d.b64_json ? 'data:image/png;base64,' + d.b64_json : null);
    if (!url) throw new Error("OpenAI rasm qaytarmadi.");
    return { url, title: prompt.slice(0, 80), source: 'OpenAI (generatsiya)' };
  }
  return null; // qo'llab-quvvatlanmaydi
}
const canGenerateImage = provider => provider === 'gemini' || provider === 'openai';
async function callProvider(opts) {
  const fn = CALLERS[opts.provider];
  if (!fn) throw new Error('Noma\'lum provayder: ' + opts.provider);
  return fn({ ...opts, model: opts.model || DEFAULT_MODELS[opts.provider] });
}
async function testProvider({ provider, model, key, fetchImpl }) {
  const r = await callProvider({ provider, model, key, system: 'Faqat OK deb javob ber.', messages: [{ role: 'user', content: 'Salom' }], tools: [{ name: 'noop', description: 'hech narsa', schema: { type: 'object', properties: {} } }], fetchImpl });
  return { ok: true, sample: (r.text || '').slice(0, 60) };
}
module.exports = { callProvider, testProvider, generateImage, canGenerateImage, DEFAULT_MODELS, IMAGE_MODELS, friendlyError, cleanSchema };
