// AI agent: sozlamalar (shifrlangan kalit) + chat (NDJSON stream) + tasdiqlash
const ex = require('ex' + 'press');
const router = ex.Router();
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const { supabase } = require('../config/supabase');
const { authAdminCustomer } = require('../middleware/auth');
const { encryptToken, decryptToken } = require('../utils/tokenHelpers');
const { maskToken } = require('../config/crypto');
const { TOOLS, toolByName, execute, describeAction } = require('../services/aiTools');
const { callProvider, testProvider, listModels, normalizeModel, DEFAULT_MODELS, CURATED_MODELS } = require('../services/aiProviders');

const chatLimiter = rateLimit({ windowMs: 60000, max: 30, standardHeaders: true, legacyHeaders: false, message: { success: false, message: "Juda ko'p so'rov. Biroz kuting." } });

async function getSettings(userId) {
  const { data } = await supabase.from('admincustomers').select('*').eq('id', String(userId)).maybeSingle();
  let s = (data && (data.telegramsettings || data.telegramSettings)) || {};
  if (typeof s === 'string') { try { s = JSON.parse(s) || {}; } catch (e) { s = {}; } }
  return { admin: data, s: (s && typeof s === 'object' && !Array.isArray(s)) ? s : {} };
}
async function saveAi(userId, ai) {
  const { s } = await getSettings(userId);
  const next = { ...s };
  if (ai === null) delete next.ai; else next.ai = ai;
  const { error } = await supabase.from('admincustomers').update({ telegramsettings: next }).eq('id', String(userId));
  if (error) throw new Error(error.message);
}
function aiOf(s) { return (s && s.ai && typeof s.ai === 'object') ? s.ai : null; }

// ── Sozlamalar ──
router.get('/settings', authAdminCustomer, async (req, res) => {
  try {
    const { s } = await getSettings(req.userId);
    const ai = aiOf(s);
    if (!ai || !ai.keyEnc) return res.json({ success: true, configured: false, defaults: DEFAULT_MODELS, curated: CURATED_MODELS });
    const key = decryptToken(ai.keyEnc) || '';
    res.json({ success: true, configured: true, provider: ai.provider, model: normalizeModel(ai.provider, ai.model), keyMasked: key ? maskToken(key) : '••••••••', defaults: DEFAULT_MODELS, curated: CURATED_MODELS });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

router.post('/settings', authAdminCustomer, async (req, res) => {
  try {
    const provider = ['gemini', 'groq', 'openai', 'anthropic'].includes(req.body?.provider) ? req.body.provider : 'gemini';
    const model = normalizeModel(provider, req.body?.model);
    let key = String(req.body?.apiKey || '').trim();
    const { s } = await getSettings(req.userId);
    const old = aiOf(s);
    if ((!key || key.includes('...') || key.includes('•')) && old?.keyEnc) key = decryptToken(old.keyEnc) || '';
    if (!key) return res.status(400).json({ success: false, message: 'API kalit kiriting!' });
    await testProvider({ provider, model, key }); // xato bo'lsa saqlanmaydi
    await saveAi(req.userId, { provider, model, keyEnc: encryptToken(key), updatedAt: new Date().toISOString() });
    res.json({ success: true, message: 'AI ulandi', provider, model, keyMasked: maskToken(key) });
  } catch (e) { res.status(400).json({ success: false, message: e.message }); }
});

// Jonli modellar ro'yxati (kalit bilan provayderdan)
router.post('/models', authAdminCustomer, chatLimiter, async (req, res) => {
  try {
    const provider = ['gemini', 'groq', 'openai', 'anthropic'].includes(req.body?.provider) ? req.body.provider : null;
    if (!provider) return res.status(400).json({ success: false, message: 'Provayder tanlang' });
    let key = String(req.body?.apiKey || '').trim();
    if (!key || key.includes('...') || key.includes('•')) {
      const { s } = await getSettings(req.userId);
      const old = aiOf(s);
      key = (old?.keyEnc && old.provider === provider) ? (decryptToken(old.keyEnc) || '') : '';
    }
    if (!key) return res.status(400).json({ success: false, message: 'Avval API kalitni kiriting, keyin modellarni yangilang.' });
    const models = await listModels({ provider, key });
    res.json({ success: true, provider, models, curated: CURATED_MODELS[provider] || [] });
  } catch (e) { res.status(400).json({ success: false, message: e.message }); }
});

router.delete('/settings', authAdminCustomer, async (req, res) => {
  try { await saveAi(req.userId, null); res.json({ success: true, message: 'AI uzildi' }); }
  catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// ── Tasdiqlash imzosi (stateless HMAC) ──
function hmacSecret() { return process.env.JWT_SECRET || process.env.TOKEN_ENCRYPTION_KEY || 'clude-ai'; }
function signAction(userId, name, args) {
  const payload = Buffer.from(JSON.stringify({ u: String(userId), name, args, exp: Date.now() + 15 * 60000 })).toString('base64url');
  const sig = crypto.createHmac('sha256', hmacSecret()).update(payload).digest('base64url');
  return payload + '.' + sig;
}
function verifyAction(userId, token) {
  const [payload, sig] = String(token || '').split('.');
  if (!payload || !sig) throw new Error('Tasdiqlash tokeni xato');
  const expect = crypto.createHmac('sha256', hmacSecret()).update(payload).digest('base64url');
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) throw new Error('Tasdiqlash imzosi xato');
  const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
  if (String(data.u) !== String(userId)) throw new Error('Bu amal sizga tegishli emas');
  if (data.exp < Date.now()) throw new Error('Tasdiqlash muddati tugadi, qayta so\'rang');
  return data;
}

const SYSTEM = `Sen CludeCRM ichidagi AI agentsan. O'quv markazi CRM: o'quvchilar, o'qituvchilar, xodimlar, guruhlar, fanlar, to'lovlar, davomat, hisobotlar.
Qoidalar:
1. Har bir yangi vazifada BIRINCHI bo'lib "plan" vositasini chaqirib qisqa reja ber (2-5 qadam, o'zbekcha).
2. CRM ma'lumoti kerak bo'lsa albatta vosita ishlat, raqamlarni o'zingdan to'qima.
3. Yozish/o'chirish/to'lov amallarini vosita orqali bajar — tizim foydalanuvchidan tasdiq so'raydi, sen shunchaki chaqir.
4. Yetishmayotgan ma'lumot bo'lsa (masalan o'quvchining o'qituvchisi yoki summasi) avval qidiruv vositasi bilan top, topilmasa foydalanuvchidan so'ra.
5. Javobni foydalanuvchi tilida yoz (odatda o'zbekcha), qisqa va aniq, kerak bo'lsa ro'yxat/jadval (markdown) ishlat. Summalarni "300 000 so'm" ko'rinishida yoz.
6. Bugungi sana (Toshkent): ${new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10)}.`;

const stripEmoji = t => String(t || '').replace(/[\u{1F000}-\u{1FAFF}\u2600-\u27BF\uFE0F]/gu, '').replace(/  +/g, ' ');
// NDJSON stream yordamchisi
function streamer(res) {
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
  return ev => { try { res.write(JSON.stringify(ev) + '\n'); } catch (e) {} };
}

async function runTurn(req, res, messages, existingSend) {
  const send = existingSend || streamer(res);
  try {
    const { s } = await getSettings(req.userId);
    const ai = aiOf(s);
    if (!ai?.keyEnc) { send({ type: 'error', message: 'AI ulanmagan. Sozlamalar tugmasidan API kalit kiriting.' }); return res.end(); }
    const key = decryptToken(ai.keyEnc);
    if (!key) { send({ type: 'error', message: 'Saqlangan kalitni ochib bo\'lmadi, qayta kiriting.' }); return res.end(); }
    const provider = ai.provider || 'gemini';
    const model = normalizeModel(provider, ai.model);

    for (let iter = 0; iter < 8; iter++) {
      send({ type: 'thinking', label: iter === 0 ? 'Reja tuzayapman...' : 'Davom etyapman...' });
      const r = await callProvider({ provider, model, key, system: SYSTEM, messages, tools: TOOLS });
      if (!r.toolCalls.length) {
        const text = stripEmoji(r.text || 'Tayyor.');
        // chunked reveal
        for (let i = 0; i < text.length; i += 40) { send({ type: 'text', delta: text.slice(i, i + 40) }); await new Promise(rs => setTimeout(rs, 12)); }
        messages.push({ role: 'assistant', content: text });
        send({ type: 'done', messages });
        return res.end();
      }
      messages.push({ role: 'assistant', content: r.text || '', toolCalls: r.toolCalls });
      if (r.text) send({ type: 'text', delta: stripEmoji(r.text) });
      for (let ci = 0; ci < r.toolCalls.length; ci++) {
        const call = r.toolCalls[ci];
        const tool = toolByName[call.name];
        if (!tool) { messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: { error: 'Noma\'lum vosita' } }); continue; }
        if (call.name === 'plan') {
          send({ type: 'plan', steps: (call.args.steps || []).map(String) });
          messages.push({ role: 'tool', toolCallId: call.id, name: 'plan', content: { ok: true } });
          continue;
        }
        if (tool.write) {
          for (const rest of r.toolCalls.slice(ci + 1)) messages.push({ role: 'tool', toolCallId: rest.id, name: rest.name, content: { skipped: true, message: 'Tasdiqlash kutilayotgani uchun o\'tkazib yuborildi, keyin qayta chaqir.' } });
          send({
            type: 'confirm_request', tool: call.name, icon: tool.icon || 'pen-line', label: tool.label, source: tool.source,
            description: describeAction(call.name, call.args), args: call.args, danger: !!tool.danger,
            token: signAction(req.userId, call.name, call.args),
            toolCallId: call.id, messages
          });
          send({ type: 'awaiting_confirm' });
          return res.end();
        }
        const t0 = Date.now();
        send({ type: 'tool_start', tool: call.name, icon: tool.icon || 'sparkles', label: tool.label, source: tool.source, args: call.args });
        try {
          const out = await execute(req.userId, call.name, call.args, { provider, key });
          if (out.images?.length) send({ type: 'images', images: out.images });
          send({ type: 'tool_end', tool: call.name, ok: true, summary: out.summary, durationMs: Date.now() - t0 });
          messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: out.data });
        } catch (e) {
          send({ type: 'tool_end', tool: call.name, ok: false, summary: e.message, durationMs: Date.now() - t0 });
          messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: { error: e.message } });
        }
      }
    }
    send({ type: 'error', message: 'Qadamlar juda ko\'payib ketdi, vazifani bo\'lib so\'rang.' });
    res.end();
  } catch (e) {
    send({ type: 'error', message: e.message });
    res.end();
  }
}

function sanitizeMessages(list) {
  return (Array.isArray(list) ? list.slice(-40) : []).map(m => {
    const out = { ...m };
    if (Array.isArray(out.images)) out.images = out.images.slice(0, 2).filter(i => i && typeof i.data === 'string' && i.data.length < 2500000 && /^image\/(jpeg|png|webp|gif)$/.test(i.mime || ''));
    if (!out.images?.length) delete out.images;
    return out;
  });
}
router.post('/chat', authAdminCustomer, chatLimiter, async (req, res) => {
  const messages = sanitizeMessages(req.body?.messages);
  if (!messages.length) return res.status(400).json({ success: false, message: 'Xabar yo\'q' });
  await runTurn(req, res, messages);
});

router.post('/confirm', authAdminCustomer, chatLimiter, async (req, res) => {
  const messages = sanitizeMessages(req.body?.messages);
  let data;
  try { data = verifyAction(req.userId, req.body?.token); }
  catch (e) { return res.status(400).json({ success: false, message: e.message }); }
  const send = streamer(res);
  const tool = toolByName[data.name];
  const t0 = Date.now();
  send({ type: 'tool_start', tool: data.name, icon: tool?.icon || 'pen-line', label: tool?.label || data.name, source: tool?.source || 'CRM', args: data.args });
  let content;
  if (req.body?.approved) {
    try {
      const { s: st } = await getSettings(req.userId); const aiS = aiOf(st);
      const out = await execute(req.userId, data.name, data.args, { provider: aiS?.provider, key: aiS?.keyEnc ? decryptToken(aiS.keyEnc) : null });
      if (out.images?.length) send({ type: 'images', images: out.images });
      send({ type: 'tool_end', tool: data.name, ok: true, summary: out.summary, durationMs: Date.now() - t0 });
      content = out.data;
    } catch (e) {
      send({ type: 'tool_end', tool: data.name, ok: false, summary: e.message, durationMs: Date.now() - t0 });
      content = { error: e.message };
    }
  } else {
    send({ type: 'tool_end', tool: data.name, ok: false, summary: 'Foydalanuvchi bekor qildi', durationMs: 0 });
    content = { cancelled: true, message: 'Foydalanuvchi amalni bekor qildi. Bajarma, qisqa tasdiqla.' };
  }
  messages.push({ role: 'tool', toolCallId: req.body?.toolCallId || 'confirm', name: data.name, content });
  await runTurn(req, res, messages, send);
});

module.exports = router;
module.exports._test = { signAction, verifyAction };
