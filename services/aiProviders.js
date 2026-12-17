// AI provayder adapterlari: Gemini / OpenAI / Anthropic.
// Ichki xabar formati: {role:'user'|'assistant'|'tool', content, toolCalls?:[{id,name,args}], toolCallId, name}
const DEFAULT_MODELS = { gemini: 'gemini-4-hydrogen', groq: 'openai/gpt-oss-120b', openai: 'gpt-6-luna', anthropic: 'claude-haiku-5-5', minimax: 'MiniMax-M3.1-Flash' };
// Tanlanadigan modellar (2026-12 tekshirilgan; Groq'da Llama endi faqat enterprise)
const CURATED_MODELS = {
  groq: [
    { id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B (bepul, tavsiya)' },
    { id: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B (bepul, tez)' },
    { id: 'qwen/qwen3.8-27b', label: 'Qwen3.8 27B (bepul)' },
    { id: 'openai/gpt-oss-safeguard-20b', label: 'GPT-OSS Safeguard 20B (bepul)' }
  ],
  gemini: [
    { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (bepul, tavsiya)' },
    { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon (pullik, kuchli)' },
    { id: 'gemini-4-neon', label: 'Gemini 4 Neon (pullik)' },
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash (bepul)' },
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (bepul, tez)' }
  ],
  openai: [
    { id: 'gpt-6-luna', label: 'GPT-6 Luna (pullik, arzon, tavsiya)' },
    { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra (pullik)' },
    { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol (pullik, kuchli)' },
    { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra (pullik, eng kuchli)' }
  ],
  anthropic: [
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (pullik, arzon, tavsiya)' },
    { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (pullik)' },
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (pullik, kuchli)' },
    { id: 'claude-fable-5-2', label: 'Claude Fable 5.2 (pullik, eng kuchli)' }
  ],
  minimax: [
    { id: 'MiniMax-M3.1-Flash', label: 'MiniMax M3.1 Flash (pullik, arzon, tavsiya)' },
    { id: 'MiniMax-M3', label: 'MiniMax M3 (pullik, kuchli)' }
  ]
};
// Eski saqlangan ishlamaydigan modelni yangisiga almashtirish
function normalizeModel(provider, model) {
  let m = String(model || '').trim();
  if (provider === 'gemini') m = m.replace(/^models\//, '');
  if (!m) return DEFAULT_MODELS[provider] || m;
  if (provider === 'groq' && /llama/i.test(m)) return DEFAULT_MODELS.groq;
  if (provider === 'gemini' && /^gemini-(2\.|1\.)/.test(m)) return DEFAULT_MODELS.gemini;
  if (provider === 'openai' && /^gpt-(4|3)/.test(m)) return DEFAULT_MODELS.openai;
  if (provider === 'anthropic' && /claude-(haiku|sonnet|opus)-4/.test(m)) return 'claude-' + m.match(/claude-(haiku|sonnet|opus)-4/)[1] + '-5-5';
  return m;
}
// Joylashtirilgan kalitni tozalash: bo'shliq/qator/qo'shtirnoqlar olib tashlanadi
function cleanKey(key) {
  return String(key || '').replace(/[\s"'`]+/g, '');
}
// Boshqa provayder kaliti adashib kiritilganini aniqlash
function keyProviderMismatch(provider, key) {
  const k = cleanKey(key);
  const looks = /^gsk_/.test(k) ? 'groq' : /^sk-ant-/.test(k) ? 'anthropic' : /^(AIza|AQ\.)/.test(k) ? 'gemini' : /^sk-/.test(k) ? 'openai' : null;
  if (looks && looks !== provider && !(provider === 'minimax' && looks === 'openai')) {
    const names = { groq: 'Groq', gemini: 'Google Gemini', openai: 'OpenAI', anthropic: 'Claude', minimax: 'MiniMax' };
    return `Bu kalit ${names[looks]} kalitiga o'xshaydi, ${names[provider]} kaliti emas. Provayderni to'g'ri tanlang yoki ${names[provider]} kalitini kiriting.`;
  }
  return null;
}
const IMAGE_MODELS = { gemini: 'gemini-2.5-flash-image', openai: 'gpt-image-1' };

function isToolValidationText(text) {
  return /tool call validation|parameters for tool|did not match schema|missing properties|invalid tool call|tool.*schema.*(error|invalid)|function call.*(invalid|validation)/i.test(String(text || ''));
}
function friendlyError(provider, status, bodyText) {
  const raw = String(bodyText || '');
  // Provayderning asl xabarini ajratib olish (kalitga o'xshash qismlar yashiriladi)
  let detail = '';
  try {
    const j = JSON.parse(raw);
    detail = String(j?.error?.message || j?.message || '');
    const reason = j?.error?.details?.map(d => d.reason).filter(Boolean).join(' ') || j?.error?.status || '';
    if (reason && !detail.includes(reason)) detail = (detail + ' [' + reason + ']').trim();
  } catch (e) { detail = raw.slice(0, 200); }
  detail = detail.replace(/(AIza|AQ\.|gsk_|sk-ant-|sk-)[A-Za-z0-9._-]{6,}/g, '$1...').replace(/\s+/g, ' ').trim().slice(0, 240);
  const t = raw + ' ' + detail;
  const providerNames = { gemini: 'Google', groq: 'Groq', openai: 'OpenAI', anthropic: 'Claude', minimax: 'MiniMax' };
  const tail = detail ? ` ${providerNames[provider] || 'AI xizmati'} javobi: "${detail}"` : '';
  if (provider === 'gemini' && /FREE_TIER_VERIFICATION_REQUIRED/i.test(t))
    return "Gemini loyihangiz bepul tarif uchun tasdiqlanmagan (403). Kalitning o'zi yetarli emas: aistudio.google.com da loyihani ochib QR orqali tasdiqlang yoki AI Studio'da yangi loyiha yaratib o'sha yerdan yangi kalit oling." + tail;
  if (provider === 'gemini' && /ACCESS_TOKEN_TYPE_UNSUPPORTED/i.test(t))
    return "Google bu kalit turini qabul qilmadi (401). AI Studio'da yangi loyiha yaratib, o'sha loyihadan yangi API kalit oling va qayta kiriting." + tail;
  if (provider === 'gemini' && /(SERVICE_DISABLED|has not been used in project|is disabled)/i.test(t))
    return "Loyihada Generative Language API yoqilmagan (403). AI Studio'da yangi kalit yarating (API avtomatik yoqiladi) yoki Google Cloud Console'da Generative Language API'ni yoqing." + tail;
  if (provider === 'gemini' && /location is not supported|FAILED_PRECONDITION/i.test(t))
    return "Google server joylashuvini qo'llamaydi deb javob berdi. Birozdan keyin qayta urining; takrorlansa Groq provayderidan foydalaning." + tail;
  if (/API_KEY_INVALID|API key not valid|api key.*invalid|invalid api key/i.test(t))
    return provider === 'gemini'
      ? "Gemini kaliti qabul qilinmadi: kalit noto'g'ri, o'chirilgan yoki eski cheklanmagan standart kalit (bunday kalitlar endi rad etiladi). aistudio.google.com → Get API key → Create API key bilan yangi kalit olib, to'liq nusxalab qayta kiriting." + tail
      : "API kalit noto'g'ri. Kalitni to'liq nusxalab qayta kiriting." + tail;
  if (status === 401 || status === 403) return `API kalit qabul qilinmadi (${status}). Kalit to'liq nusxalanganini va provayder to'g'ri tanlanganini tekshiring.` + tail;
  if (status === 429) return provider === 'groq' ? "Groq limiti tugadi (429). Biroz kutib qayta urining yoki modelni almashtiring." : "Limit tugadi (429). Biroz kutib qayta urining yoki boshqa kalit/model tanlang.";
  if (status === 503 || /UNAVAILABLE|high demand|overloaded|currently experiencing/i.test(t))
    return "Model hozir band (503) — talab yuqori. Kalitda muammo yo'q, birozdan keyin qayta urining yoki boshqa model tanlang.";
  if (status === 404) return "Model topilmadi (404). Sozlamalarda Model ro'yxatidan boshqa model tanlang (masalan \"Modellarni yangilash\" tugmasini bosing).";
  if (/thought_signature|thoughtSignature/i.test(t)) return "Model vosita chaqiruvini davom ettira olmadi. Yangi chat ochib qayta urinib ko'ring.";
  if (isToolValidationText(t)) return "Model buyruqni noto'g'ri shaklda yubordi. Qayta urinib ko'ring — takrorlansa modelni almashtiring.";
  return `AI xizmati xato qaytardi (${status}).` + tail;
}
class ProviderError extends Error {
  constructor(message, status, retryAfterSec, opts = {}) { super(message); this.status = status; this.retryAfterSec = retryAfterSec || null; this.toolValidation = !!opts.toolValidation; this.unavailable = !!opts.unavailable; }
}
const isUnavailable = (status, text) => status === 503 || /UNAVAILABLE|high demand|overloaded/i.test(String(text || ''));
// 429 da qancha kutish kerakligini aniqlash: retry-after header yoki matndagi "try again in 12.3s"
function parseRetryAfter(text, headers) {
  const h = headers && (typeof headers.get === 'function' ? headers.get('retry-after') : headers['retry-after']);
  if (h && !isNaN(Number(h))) return Math.ceil(Number(h));
  const t = String(text || '');
  let m = t.match(/try again in\s+(?:(\d+)m)?\s*([\d.]+)s/i);
  if (m) return Math.ceil((Number(m[1] || 0) * 60) + Number(m[2]));
  m = t.match(/retry[-_ ]?after["']?\s*[:=]\s*"?([\d.]+)/i);
  if (m) return Math.ceil(Number(m[1]));
  return null;
}
function providerError(provider, status, text, headers) {
  return new ProviderError(friendlyError(provider, status, text), status, (status === 429 || status === 503) ? parseRetryAfter(text, headers) : null, { toolValidation: status === 400 && isToolValidationText(text), unavailable: isUnavailable(status, text) });
}
async function postJson(url, headers, body, fetchImpl, timeoutMs = 60000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await (fetchImpl || fetch)(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: ctrl.signal });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch (e) {}
    return { status: res.status, json, text, headers: res.headers };
  } catch (e) {
    if (e.name === 'AbortError') { const te = new Error("AI javobi " + Math.round(timeoutMs/1000) + " soniyada kelmadi. Qayta urining."); te.timeout = true; te.timeoutMs = timeoutMs; throw te; }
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

const cloneJson = v => { try { return JSON.parse(JSON.stringify(v)); } catch (e) { return v; } };
// Gemini 3+ functionCall partida thoughtSignature keladi va keyingi so'rovda
// AYNAN qaytarilishi shart, aks holda 400 "missing a thought_signature".
// Shuning uchun model partlarini xom holda saqlab, o'zgartirmasdan qaytaramiz.
function geminiAssistantParts(m) {
  const calls = m.toolCalls || [];
  const rawParts = calls[0]?.rawParts;
  if (Array.isArray(rawParts) && rawParts.filter(p => p?.functionCall).length === calls.length) return cloneJson(rawParts);
  const parts = m.content ? [{ text: m.content }] : [];
  for (const c of calls) {
    if (c.rawPart?.functionCall && c.rawPart.functionCall.name === c.name) { parts.push(cloneJson(c.rawPart)); continue; }
    const part = { functionCall: { name: c.name, args: c.args || {} } };
    const sig = c.thoughtSignature || c.thought_signature;
    if (sig) part.thoughtSignature = sig;
    parts.push(part);
  }
  return parts;
}
function geminiContents(messages, flattenTools = false) {
  return messages.map(m => {
    if (m.role === 'tool') {
      if (flattenTools) return { role: 'user', parts: [{ text: `[Vosita natijasi: ${m.name}] ${typeof m.content === 'string' ? m.content : JSON.stringify(m.content)}` }] };
      return { role: 'user', parts: [{ functionResponse: { name: m.name, response: { result: m.content } } }] };
    }
    if (m.role === 'assistant' && m.toolCalls?.length) {
      if (flattenTools) return { role: 'model', parts: [{ text: [m.content || '', ...m.toolCalls.map(c => `[Vosita chaqiruvi: ${c.name} ${JSON.stringify(c.args || {})}]`)].filter(Boolean).join('\n') }] };
      return { role: 'model', parts: geminiAssistantParts(m) };
    }
    const parts = [{ text: m.content || '' }];
    for (const im of (m.images || [])) if (im && im.data) parts.push({ inlineData: { mimeType: im.mime || 'image/jpeg', data: im.data } });
    return { role: m.role === 'assistant' ? 'model' : 'user', parts };
  });
}
// Grounding with Google Search: groundingMetadata -> Manbalar formati
// {n,title,url,domain,snippet,source}. Chunk title odatda domen (kun.uz),
// uri esa Google redirect havolasi — favicon uchun domen title'dan olinadi.
function parseGrounding(candidate) {
  const gm = candidate?.groundingMetadata || candidate?.grounding_metadata || {};
  const chunks = gm.groundingChunks || gm.grounding_chunks || [];
  const supports = gm.groundingSupports || gm.grounding_supports || [];
  const snippetOf = i => {
    const seg = supports.find(x => (x.groundingChunkIndices || x.grounding_chunk_indices || []).includes(i))?.segment;
    return String(seg?.text || '').slice(0, 220);
  };
  const seen = new Set(); const sources = [];
  chunks.forEach((c, i) => {
    const web = c?.web || {};
    const url = web.uri || web.url || '';
    if (!url || seen.has(url)) return;
    seen.add(url);
    let domain = String(web.title || '').trim().toLowerCase();
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) {
      try { domain = new URL(url).hostname.replace(/^www\./, ''); } catch (e) { domain = 'google.com'; }
      if (/vertexaisearch|googleusercontent/.test(domain)) domain = String(web.title || 'google.com').toLowerCase();
    }
    sources.push({ n: sources.length + 1, title: web.title || domain, url, domain, snippet: snippetOf(i), source: 'Google Search' });
  });
  return { sources, queries: gm.webSearchQueries || gm.web_search_queries || [] };
}
async function callGemini({ model, key, system, messages, tools, fetchImpl, maxTokens, timeoutMs, googleSearch }) {
  const contents = geminiContents(messages);
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents,
    generationConfig: { temperature: 0.3, maxOutputTokens: maxTokens || 1200 }
  };
  // google_search functionDeclarations bilan ARALASHMAYDI (Google cheklovi):
  // grounding yoqilsa faqat o'sha tool yuboriladi (REST formati: google_search).
  if (googleSearch) body.tools = [{ google_search: {} }];
  else if (tools?.length) body.tools = [{ functionDeclarations: tools.map(t => ({ name: t.name, description: t.description, parameters: cleanSchema(t.schema) })) }];
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  let { status, json, text, headers } = await postJson(url, { 'x-goog-api-key': key }, body, fetchImpl, timeoutMs);
  // Eski tarixda thoughtSignature saqlanmagan bo'lsa Google 400 beradi va
  // chat umuman qotib qoladi: vosita turlarini matnga aylantirib bir marta
  // qayta urinamiz (yangi chaqiruvlar imzosi bilan saqlanadi).
  if (status === 400 && /thought_signature|thoughtSignature/i.test(text || '') && messages.some(m => m.toolCalls?.length)) {
    ({ status, json, text, headers } = await postJson(url, { 'x-goog-api-key': key }, { ...body, contents: geminiContents(messages, true) }, fetchImpl, timeoutMs));
  }
  if (status !== 200 || !json) throw providerError('gemini', status, text, headers);
  const parts = json.candidates?.[0]?.content?.parts || [];
  const textOut = parts.filter(p => p.text && !p.thought).map(p => p.text).join('');
  const rawParts = JSON.stringify(parts).length <= 200000 ? cloneJson(parts) : null;
  const toolCalls = parts.filter(p => p.functionCall).map((p, i) => ({
    id: p.functionCall.id || ('g' + Date.now() + '_' + i),
    name: p.functionCall.name,
    args: p.functionCall.args || {},
    ...(p.thoughtSignature ? { thoughtSignature: p.thoughtSignature } : {}),
    rawPart: cloneJson(p),
    ...(i === 0 && rawParts ? { rawParts } : {})
  }));
  const finishReason = json.candidates?.[0]?.finishReason || '';
  const grounding = parseGrounding(json.candidates?.[0]);
  return { text: textOut, toolCalls, finishReason, truncated: finishReason === 'MAX_TOKENS', sources: grounding.sources, searchQueries: grounding.queries };
}

async function callOpenAICompat({ model, key, system, messages, tools, fetchImpl, provider, maxTokens , timeoutMs}) {
  const url = provider === 'groq' ? 'https://api.groq.com/openai/v1/chat/completions' : provider === 'minimax' ? 'https://api.minimax.io/v1/chat/completions' : 'https://api.openai.com/v1/chat/completions';
  const msgs = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (m.role === 'tool') msgs.push({ role: 'tool', tool_call_id: m.toolCallId, content: JSON.stringify(m.content) });
    else if (m.role === 'assistant' && m.toolCalls?.length) msgs.push({ role: 'assistant', content: m.content || null, tool_calls: m.toolCalls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args || {}) } })) });
    else if (m.images?.length) msgs.push({ role: m.role, content: [{ type: 'text', text: m.content || '' }, ...m.images.filter(i => i && i.data).map(i => ({ type: 'image_url', image_url: { url: `data:${i.mime || 'image/jpeg'};base64,${i.data}` } }))] });
    else msgs.push({ role: m.role, content: m.content || '' });
  }
  const body = { model, messages: msgs, temperature: 0.3, max_tokens: maxTokens || 1200 };
  if (provider === 'minimax') body.reasoning_effort = 'low';
  if (tools?.length) { body.tools = tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } })); body.tool_choice = 'auto'; }
  // parallel tool calls yoqilgan: reja + bir nechta amal bitta raundda keladi (token tejaladi)
  const { status, json, text, headers } = await postJson(url, { Authorization: 'Bearer ' + key }, body, fetchImpl, timeoutMs);
  if (status !== 200 || !json) throw providerError(provider, status, text, null);
  const msg = json.choices?.[0]?.message || {};
  const toolCalls = (msg.tool_calls || []).map((c, i) => { let args = {}; const raw = c.function?.arguments; if (raw && typeof raw === 'object') args = raw; else { try { args = JSON.parse(raw || '{}'); } catch (e) {} } return { id: c.id || ('tc' + Date.now() + '_' + i), name: c.function?.name, args }; }).filter(c => c.name);
  const finishReason = json.choices?.[0]?.finish_reason || '';
  return { text: msg.content || '', toolCalls, finishReason, truncated: finishReason === 'length' };
}

async function callAnthropic({ model, key, system, messages, tools, fetchImpl, maxTokens , timeoutMs}) {
  const msgs = [];
  for (const m of messages) {
    if (m.role === 'tool') msgs.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: m.toolCallId, content: JSON.stringify(m.content) }] });
    else if (m.role === 'assistant' && m.toolCalls?.length) msgs.push({ role: 'assistant', content: [...(m.content ? [{ type: 'text', text: m.content }] : []), ...m.toolCalls.map(c => ({ type: 'tool_use', id: c.id, name: c.name, input: c.args || {} }))] });
    else if (m.images?.length) msgs.push({ role: m.role, content: [...m.images.filter(i => i && i.data).map(i => ({ type: 'image', source: { type: 'base64', media_type: i.mime || 'image/jpeg', data: i.data } })), { type: 'text', text: m.content || '' }] });
    else msgs.push({ role: m.role, content: m.content || '' });
  }
  const body = { model, max_tokens: maxTokens || 1500, system, messages: msgs };
  if (tools?.length) body.tools = tools.map(t => ({ name: t.name, description: t.description, input_schema: t.schema }));
  const { status, json, text, headers } = await postJson('https://api.anthropic.com/v1/messages', { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, body, fetchImpl, timeoutMs);
  if (status !== 200 || !json) throw providerError('anthropic', status, text, headers);
  const blocks = json.content || [];
  return {
    text: blocks.filter(b => b.type === 'text').map(b => b.text).join(''),
    toolCalls: blocks.filter(b => b.type === 'tool_use').map(b => ({ id: b.id, name: b.name, args: b.input || {} })),
    finishReason: json.stop_reason || '', truncated: json.stop_reason === 'max_tokens'
  };
}

const CALLERS = { gemini: callGemini, openai: o => callOpenAICompat({ ...o, provider: 'openai' }), groq: o => callOpenAICompat({ ...o, provider: 'groq' }), anthropic: callAnthropic, minimax: o => callOpenAICompat({ ...o, provider: 'minimax' }) };

// Rasm generatsiya: Gemini/OpenAI kaliti bo'lsa o'sha, aks holda (Groq/Claude,
// kalit yo'q yoki xato) bepul Pollinations — kalitsiz, cheksiz.
// Qaytgan data: URL routes/ai.js persistImages orqali R2 ga yuklanadi.
function pollinationsUrl(prompt, model, seed) {
  const q = new URLSearchParams({ width: '1024', height: '1024', seed: String(seed), nologo: 'true', enhance: 'true', referrer: 'cludecrm' });
  if (model) q.set('model', model);
  return `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?${q}`;
}

// Rasm prompti himoyasi: model ba'zan o'zbekcha qisqa prompt yuboradi va
// generatsiya mavzuni adashtiradi (masalan o'quv markazi o'rniga naqshli
// lagan). O'zbekcha atamalarni inglizcha sahna tavsifiga o'giramiz.
const UZ_IMAGE_TERMS = [
  [/o'quv markazi|ta'lim markazi|o'quv markaz/g, 'modern education center classroom interior with students and a teacher at desks, bookshelves, computers, colorful posters'],
  [/maktab/g, 'modern school classroom interior with students and a teacher'],
  [/sinfxona|sinf xonasi/g, 'bright classroom interior with desks and a whiteboard'],
  [/o'quvchilar/g, 'students'], [/o'quvchi/g, 'student'],
  [/o'qituvchilar/g, 'teachers'], [/o'qituvchi/g, 'teacher'],
  [/zamonaviy/g, 'modern'], [/ilhomlantiruvchi/g, 'inspiring, welcoming'],
  [/yorug'/g, 'bright'], [/katta/g, 'large'], [/kichik/g, 'small'],
  [/bino/g, 'building exterior'], [/ichki/g, 'interior'], [/tashqi/g, 'exterior'],
  [/shahar/g, 'city'], [/qishloq/g, 'village'], [/tog'/g, 'mountains'],
  [/daraxt/g, 'trees'], [/bog'/g, 'garden park'], [/ko'cha/g, 'street'],
  [/mashina/g, 'car'], [/uy/g, 'house'], [/odamlar/g, 'people'], [/odam/g, 'person'],
  [/bola/g, 'child'], [/ayol/g, 'woman'], [/erkak/g, 'man'],
  [/kitob/g, 'books'], [/kompyuter/g, 'computers'], [/dars/g, 'lesson'],
  [/logotip|logo/g, 'minimal logo design'], [/rasm/g, 'image'],
  [/markaz nomi ko'rsatilmasin|markaz nomi ko'rsatilgan|nomi ko'rsatilmasin/g, ''],
  [/yozuvsiz|matnsiz/g, 'no text'],
];
const UZ_WORDS = /o'quv|o'qituvchi|zamonaviy|ilhomlantiruvchi|markazi|sinf|maktab|rasm|chiz|yarat|ko'rsatil|bino|shahar|odam|bola|ayol|erkak|kitob|dars|yorug'|katta|kichik/;
function enhanceImagePrompt(raw) {
  let prompt = String(raw || '').replace(/[’‘`ʻʼ]/g, "'").trim();
  const isUz = UZ_WORDS.test(prompt.toLowerCase());
  if (isUz) {
    let t = prompt.toLowerCase();
    for (const [re, en] of UZ_IMAGE_TERMS) t = t.replace(re, en);
    // Qolgan o'zbekcha so'zlar mavzuni buzmasligi uchun faqat inglizcha qism qoladi
    t = t.replace(/[^a-z0-9 ,.\-]/gi, ' ').replace(/\s+/g, ' ').replace(/,\s*,/g, ',').trim();
    if (t.length >= 12) prompt = t;
  }
  const lower = prompt.toLowerCase();
  const flatStyle = /logo|icon|illustration|cartoon|anime|vector/.test(lower);
  if (!flatStyle && !/photorealistic|photo|realistic/.test(lower)) prompt += ', photorealistic, highly detailed';
  if (!/lighting|natural light|sunlight/.test(lower)) prompt += ', bright natural lighting';
  if (!/no text|without text/.test(lower) && !/with text|text saying|word "/.test(lower)) prompt += ', no text, no watermark';
  return prompt.replace(/,\s*,/g, ',').trim();
}
// Pollinations bepul limiti: 1 rasm / 45 soniya (tarmoq bo'yicha), 402 da
// "Retry after Xs" keladi — o'sha vaqtni kutib, model almashtirib qayta urinamiz.
async function generateImagePollinations(prompt, fetchImpl, onProgress) {
  const models = ['flux', 'turbo', 'flux'];
  let lastErr = null;
  for (let attempt = 0; attempt < models.length; attempt++) {
    const url = pollinationsUrl(prompt, models[attempt], Math.floor(Math.random() * 1000000));
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 60000);
    try {
      const res = await (fetchImpl || fetch)(url, { signal: ctrl.signal, redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 CludeCRM-Luna', Referer: 'https://cludecrm.pages.dev/' } });
      const mime = (res.headers.get('content-type') || '').split(';')[0].trim();
      const buffer = Buffer.from(await res.arrayBuffer());
      if (res.ok && /^image\/(jpeg|png|webp)$/.test(mime) && buffer.length > 3000 && buffer.length <= 8 * 1024 * 1024) {
        return { url: `data:${mime};base64,${buffer.toString('base64')}`, title: prompt.slice(0, 80), source: 'Pollinations' };
      }
      const bodyText = buffer.toString('utf8').slice(0, 500);
      lastErr = new Error(`Pollinations rasm bermadi (${res.status}${/FREE_LIMIT|Free limit/i.test(bodyText) ? ', bepul limit' : ''})`);
      if (![402, 429, 502, 503].includes(res.status)) break;
      if (attempt < models.length - 1) {
        const m = bodyText.match(/retry after\s*(\d+)\s*s/i) || bodyText.match(/retryAfter"?\s*:\s*(\d+)/i);
        const waitSec = Math.min(50, Math.max(5, (m ? parseInt(m[1], 10) : 15) + 2));
        if (onProgress) onProgress({ label: `Pollinations limiti — ${waitSec} soniya kutib qayta urinyapman`, source: 'Pollinations' });
        await new Promise(r => setTimeout(r, waitSec * 1000));
      }
    } catch (e) {
      lastErr = e.name === 'AbortError' ? new Error('Pollinations 60 soniyada javob bermadi') : e;
      if (attempt < models.length - 1) await new Promise(r => setTimeout(r, 5000));
    } finally { clearTimeout(timer); }
  }
  // Server ololmasa ham generatsiya kartasi chiqadi: brauzer to'g'ridan-to'g'ri
  // yuklaydi (foydalanuvchi tarmog'i alohida limitda). Qidiruvga tushmaymiz.
  return { url: pollinationsUrl(prompt, 'flux', Math.floor(Math.random() * 1000000)), title: prompt.slice(0, 80), source: 'Pollinations', direct: true, note: lastErr ? lastErr.message : '' };
}
async function generateImage({ provider, key: rawKey, prompt: rawPrompt, fetchImpl, onProgress }) {
  const prompt = enhanceImagePrompt(rawPrompt);
  const key = cleanKey(rawKey);
  try {
  if (provider === 'gemini' && key) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${IMAGE_MODELS.gemini}:generateContent`;
    const { status, json, text, headers } = await postJson(url, { 'x-goog-api-key': key }, { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'] } }, fetchImpl);
    if (status !== 200 || !json) throw providerError('gemini', status, text, headers);
    const parts = json.candidates?.[0]?.content?.parts || [];
    const img = parts.find(x => x.inlineData?.data);
    if (!img) throw new Error("Gemini rasm qaytarmadi. Boshqacha yozib ko'ring.");
    return { url: `data:${img.inlineData.mimeType || 'image/png'};base64,${img.inlineData.data}`, title: prompt.slice(0, 80), source: 'Gemini (generatsiya)' };
  }
  if (provider === 'openai' && key) {
    const { status, json, text, headers } = await postJson('https://api.openai.com/v1/images/generations', { Authorization: 'Bearer ' + key }, { model: IMAGE_MODELS.openai, prompt, size: '1024x1024', n: 1 }, fetchImpl);
    if (status !== 200 || !json) throw providerError('openai', status, text, headers);
    const d = json.data?.[0] || {};
    const url = d.url || (d.b64_json ? 'data:image/png;base64,' + d.b64_json : null);
    if (!url) throw new Error("OpenAI rasm qaytarmadi.");
    return { url, title: prompt.slice(0, 80), source: 'OpenAI (generatsiya)' };
  }
  } catch (e) { /* kalitli provayder xato berdi — Pollinations ga tushamiz */ }
  return generateImagePollinations(prompt, fetchImpl, onProgress);
}
const canGenerateImage = () => true; // Pollinations har doim zaxira
async function callProvider(opts) {
  const fn = CALLERS[opts.provider];
  if (!fn) throw new Error('Noma\'lum provayder: ' + opts.provider);
  return fn({ ...opts, key: cleanKey(opts.key), model: normalizeModel(opts.provider, opts.model) });
}
const GEMINI_FALLBACKS = ['gemini-3.8-flash', 'gemini-3.5-flash-lite'];
async function testProvider({ provider, model, key, fetchImpl, sleepImpl, budgetMs = 15000 }) {
  // LB timeoutidan oldin tugashi shart: umumiy byudjet 15s, har urinish <=6s
  const sleep = sleepImpl || (ms => new Promise(r => setTimeout(r, ms)));
  const models = provider === 'gemini' ? [...new Set([normalizeModel(provider, model), ...GEMINI_FALLBACKS])] : [normalizeModel(provider, model)];
  const deadline = Date.now() + budgetMs;
  let lastErr = null;
  for (let mi = 0; mi < models.length; mi++) {
    const attempts = mi === 0 ? 2 : 1;
    for (let attempt = 0; attempt < attempts; attempt++) {
      const remaining = deadline - Date.now();
      if (remaining < 1500) throw lastErr || new ProviderError("Model hozir band (503) \u2014 talab yuqori. Kalitda muammo yo'q, birozdan keyin qayta urining.", 503, null, { unavailable: true });
      try {
        const r = await callProvider({ provider, model: models[mi], key, system: 'Faqat OK deb javob ber.', messages: [{ role: 'user', content: 'Salom' }], tools: [], fetchImpl, timeoutMs: Math.min(6000, remaining), maxTokens: 16 });
        return { ok: true, sample: (r.text || '').slice(0, 60), modelUsed: models[mi], fallback: mi > 0 };
      } catch (e) {
        if (e.timeout) e = new ProviderError("Model hozir band (503) \u2014 javob sekin kelyapti. Kalitda muammo yo'q, birozdan keyin qayta urining.", 503, null, { unavailable: true });
        lastErr = e;
        if (!(e.unavailable || e.status === 503)) throw e;
        if (attempt === 0 && attempts > 1) await sleep(Math.min(1500, Math.max(500, (e.retryAfterSec || 1) * 1000)));
      }
    }
  }
  throw lastErr;
}
const NON_CHAT = /whisper|tts|guard|embed|image|dall-e|audio|moderation|transcri|orpheus|playai|prompt-guard|compound|aqa|veo|imagen|lyria|robotics|computer-use/i;
async function getJson(url, headers, fetchImpl) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await (fetchImpl || fetch)(url, { headers, signal: ctrl.signal });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch (e) {}
    return { status: res.status, json, text };
  } catch (e) {
    if (e.name === 'AbortError') throw new Error("Modellar ro'yxati 12 soniyada kelmadi. Qayta urining.");
    throw new Error('AI xizmatiga ulanib bo\'lmadi: ' + e.message);
  } finally { clearTimeout(timer); }
}
async function listModels({ provider, key: rawKey, fetchImpl }) {
  const key = cleanKey(rawKey);
  let ids = [];
  if (provider === 'groq' || provider === 'openai' || provider === 'minimax') {
    const url = provider === 'groq' ? 'https://api.groq.com/openai/v1/models' : provider === 'minimax' ? 'https://api.minimax.io/v1/models' : 'https://api.openai.com/v1/models';
    const { status, json, text } = await getJson(url, { Authorization: 'Bearer ' + key }, fetchImpl);
    if (status !== 200 || !json) throw providerError(provider, status, text, null);
    ids = (json.data || []).map(m => m.id).filter(Boolean);
    if (provider === 'openai') ids = ids.filter(id => /^(gpt-|o[134]-|chatgpt-)/.test(id));
  } else if (provider === 'gemini') {
    const { status, json, text } = await getJson('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { 'x-goog-api-key': key }, fetchImpl);
    if (status !== 200 || !json) throw providerError(provider, status, text, null);
    ids = (json.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent')).map(m => String(m.name || '').replace(/^models\//, '')).filter(Boolean);
  } else if (provider === 'anthropic') {
    const { status, json, text } = await getJson('https://api.anthropic.com/v1/models?limit=100', { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, fetchImpl);
    if (status !== 200 || !json) throw providerError(provider, status, text, null);
    ids = (json.data || []).map(m => m.id).filter(Boolean);
  } else throw new Error('Noma\'lum provayder: ' + provider);
  ids = [...new Set(ids.filter(id => !NON_CHAT.test(id)))];
  const curated = CURATED_MODELS[provider] || [];
  const labelOf = id => (curated.find(c => c.id === id) || {}).label || (/qwen/i.test(id) ? id + ' (Qwen)' : id);
  // Tavsiya etilganlar tepada, keyin qolganlar alifbo tartibida
  const rank = id => { const i = curated.findIndex(c => c.id === id); return i === -1 ? 99 : i; };
  ids.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  return ids.map(id => ({ id, label: labelOf(id) }));
}

// Grounding uchun model tanlovi: Flash-Lite groundingda sekin/qo'llamasligi
// mumkin — tanlangan model lite/carbon/neon bo'lsa ham Hydrogen, keyin 3.8 Flash.
function groundingModels(selected) {
  const m = normalizeModel('gemini', selected);
  if (m === 'gemini-3.8-flash') return ['gemini-3.8-flash', 'gemini-4-hydrogen'];
  return ['gemini-4-hydrogen', 'gemini-3.8-flash'];
}
function groundingErrorUz(e, model) {
  const name = model === 'gemini-4-hydrogen' ? 'Gemini 4 Hydrogen' : model === 'gemini-3.8-flash' ? 'Gemini 3.8 Flash' : model;
  if (e?.timeout) return `${name}: Google Search ${Math.round((e.timeoutMs||20000)/1000)} soniyada javob bermadi (vaqt tugadi)`;
  if (e?.status === 503 || e?.unavailable) return `${name}: model band (503)`;
  if (e?.status === 429) return `${name}: limit tugadi (429)`;
  if (e?.status === 400) return `${name}: Google so'rovni rad etdi (400, grounding qo'llanmasligi mumkin)`;
  if (e?.status === 403) return `${name}: ruxsat yo'q (403, kalit/loyiha cheklovi)`;
  if (e?.status === 404) return `${name}: model topilmadi (404)`;
  return `${name}: Google Search xato berdi${e?.status ? ' ('+e.status+')' : ''}`;
}
module.exports = { groundingModels, groundingErrorUz, parseGrounding, GEMINI_FALLBACKS, isUnavailable, enhanceImagePrompt, pollinationsUrl, ProviderError, parseRetryAfter, callProvider, testProvider, generateImage, canGenerateImage, listModels, normalizeModel, cleanKey, keyProviderMismatch, DEFAULT_MODELS, CURATED_MODELS, IMAGE_MODELS, friendlyError, cleanSchema, isToolValidationText };
