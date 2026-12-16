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

const SYSTEM = `Sen CludeCRM AI agentsan (o'quv markazi: o'quvchi, o'qituvchi, xodim, guruh, fan, to'lov, davomat, hisobot).
- Yangi vazifada "plan"ni birinchi vosita(lar) bilan BIR javobda chaqir (alohida raund qilma), reja 2-5 qadam.
- Bir nechta yozish amali bo'lsa hammasini bitta javobda chaqir — tasdiq bitta kartada so'raladi.
- CRM ma'lumotini faqat vositadan ol, raqam to'qima. Yetishmasa qidir, topilmasa so'ra.
- Javob foydalanuvchi tilida (o'zbekcha), qisqa, markdown ro'yxat/jadval mumkin, summa "300 000 so'm", emoji ishlatma.
- "Davom ettir" deyilsa bajarilganlarni qayta bajarmasdan qolganni tugat.
Bugun (Toshkent): ${new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10)}.`;

// ── Token dietasi: ixcham sxema + vazifaga mos vosita to'plami ──
function compactSchema(sch) {
  if (!sch || typeof sch !== 'object') return sch;
  const out = {};
  for (const [k, v] of Object.entries(sch)) {
    if (k === 'description') continue; // maydon izohlari token yeydi, nomlari o'zi tushunarli
    out[k] = Array.isArray(v) ? v.map(compactSchema) : (v && typeof v === 'object' ? compactSchema(v) : v);
  }
  return out;
}
const compactTool = t => ({ ...t, description: String(t.description || '').slice(0, 90), schema: compactSchema(t.schema) });
const SEARCH_TOOLS = ['search_students', 'search_teachers', 'search_staff', 'search_groups', 'search_subjects'];
const READ_TOOLS = ['dashboard_summary', ...SEARCH_TOOLS, 'get_profile', 'list_payments', 'reports_summary', 'list_debtors', 'attendance_by_date', 'list_notifications', 'group_fill'];
const WRITE_TOOLS = ['add_student', 'add_teacher', 'add_staff', 'add_group', 'add_subject', 'edit_record', 'add_payment', 'mark_attendance', 'add_notification', 'delete_record'];
function selectTools(messages) {
  const lastUser = [...messages].reverse().find(m => m.role === 'user');
  const t = String(lastUser?.content || '').toLowerCase();
  const image = /rasm|surat|image|generatsiya|generate|chizib|chiz /.test(t);
  const write = /qo'sh|qosh|yoz|belgila|o'chir|ochir|tahrir|yangila|fake|yarat|ochib|kirit|to'la|tola|davom ettir/.test(t);
  const read = /qarz|hisobot|daromad|zarar|foyda|davomat|to'lov|tolov|qidir|ko'rsat|korsat|ro'yxat|royxat|nechta|profil|bildirish|guruh|o'quvchi|o'qituvchi|xodim|fan|holat|qancha|kim/.test(t);
  let names;
  if (image && !write && !/qarz|hisobot|davomat|to'lov|o'quvchi|o'qituvchi|xodim/.test(t)) names = ['plan', 'search_image', 'generate_image'];
  else if (write) {
    // Aniq aytilgan amallar bo'lsa faqat o'sha vositalar (token tejash)
    const specific = [];
    if (/o'quvchi|student/.test(t)) specific.push('search_students', 'search_teachers', 'add_student');
    if (/o'qituvchi|teacher/.test(t)) specific.push('search_teachers', 'add_teacher');
    if (/xodim|staff/.test(t)) specific.push('search_staff', 'add_staff');
    if (/guruh|group/.test(t)) specific.push('search_groups', 'search_teachers', 'add_group');
    if (/fan|subject/.test(t)) specific.push('search_subjects', 'add_subject');
    if (/to'lov|tolov|maosh|pul|payment/.test(t)) specific.push('search_students', 'search_teachers', 'search_staff', 'add_payment');
    if (/davomat/.test(t)) specific.push('search_students', 'search_teachers', 'search_staff', 'mark_attendance');
    if (/bildirish/.test(t)) specific.push('add_notification');
    if (/tahrir|yangila|o'zgartir/.test(t)) specific.push(...SEARCH_TOOLS, 'edit_record');
    if (/o'chir|ochir|delete/.test(t)) specific.push(...SEARCH_TOOLS, 'delete_record');
    names = (specific.length && !/davom ettir/.test(t)) ? ['plan', ...specific] : ['plan', ...SEARCH_TOOLS, ...WRITE_TOOLS];
    if (/qarz/.test(t)) names.push('list_debtors');
    if (/hisobot|daromad/.test(t)) names.push('reports_summary');
    if (image) names.push('search_image', 'generate_image');
  } else if (read) { names = ['plan', ...READ_TOOLS]; if (image) names.push('search_image', 'generate_image'); }
  else names = TOOLS.map(x => x.name);
  const set = new Set(names);
  return TOOLS.filter(x => set.has(x.name)).map(compactTool);
}
// Tarixni qisqartirish: oldingi suhbatdan faqat oxirgi 4 matn, joriy vazifa to'liq (vosita natijalari kesilgan)
function truncVal(c, cap) {
  const str = typeof c === 'string' ? c : JSON.stringify(c);
  if (str.length <= cap) return c;
  return { qisqartirildi: str.slice(0, cap) + '…' };
}
function trimMessages(messages) {
  let lastUser = -1;
  messages.forEach((m, i) => { if (m.role === 'user') lastUser = i; });
  if (lastUser === -1) lastUser = 0;
  const prior = messages.slice(0, lastUser)
    .filter(m => (m.role === 'user' || m.role === 'assistant') && !m.toolCalls?.length)
    .slice(-4)
    .map(m => ({ role: m.role, content: String(m.content || '').slice(0, 400) }));
  const current = messages.slice(lastUser).map(m => {
    if (m.role === 'tool') return { ...m, content: truncVal(m.content, 1000) };
    if (m.role === 'assistant') return { ...m, content: String(m.content || '').slice(0, 600) };
    return m;
  });
  return [...prior, ...current];
}
function fallbackModel(provider, model) {
  if (provider === 'groq') {
    if (model === 'openai/gpt-oss-120b') return 'openai/gpt-oss-20b';
    if (model === 'openai/gpt-oss-20b') return 'qwen/qwen3.8-27b';
    return 'openai/gpt-oss-20b';
  }
  if (provider === 'gemini' && model !== 'gemini-2.0-flash') return 'gemini-2.0-flash';
  return null;
}
const sleep = ms => new Promise(rs => setTimeout(rs, ms));
// 429: kutib qayta urinish (jonli xabar bilan), keyin boshqa modelga o'tish
async function callWithRetry({ provider, model, key, messages, tools, send, sleepImpl, fetchImpl }) {
  let cur = model, retries = 0, totalWait = 0, fellBack = false;
  for (;;) {
    try {
      const r = await callProvider({ provider, model: cur, key, system: SYSTEM, messages, tools, fetchImpl });
      return { r, modelUsed: cur };
    } catch (e) {
      if (e.status !== 429) throw e;
      const wait = e.retryAfterSec || 20;
      if (retries < 3 && wait <= 45 && totalWait + wait <= 90) {
        send({ type: 'wait', seconds: wait, message: `Limit: ${wait} soniya kutib qayta urinyapman...` });
        await (sleepImpl || sleep)(wait * 1000);
        retries++; totalWait += wait; continue;
      }
      const fb = !fellBack && fallbackModel(provider, cur);
      if (fb) {
        fellBack = true;
        send({ type: 'model_fallback', from: cur, to: fb, message: `Limit tugadi, ${fb} modeliga o'tdim...` });
        cur = fb; continue;
      }
      e.message = `Limit tugadi (429). ${wait} soniyadan keyin qayta urining yoki modelni almashtiring.`;
      throw e;
    }
  }
}

const stripEmoji = t => String(t || '').replace(/[\u{1F000}-\u{1FAFF}\u2600-\u27BF\uFE0F]/gu, '').replace(/  +/g, ' ');
// NDJSON stream yordamchisi
function streamer(res) {
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
  return ev => { try { res.write(JSON.stringify(ev) + '\n'); } catch (e) {} };
}

async function runTurn(req, res, messages, existingSend, executed = []) {
  const send = existingSend || streamer(res);
  try {
    const { s } = await getSettings(req.userId);
    const ai = aiOf(s);
    if (!ai?.keyEnc) { send({ type: 'error', message: 'AI ulanmagan. Sozlamalar tugmasidan API kalit kiriting.', executed }); return res.end(); }
    const key = decryptToken(ai.keyEnc);
    if (!key) { send({ type: 'error', message: 'Saqlangan kalitni ochib bo\'lmadi, qayta kiriting.', executed }); return res.end(); }
    const provider = ai.provider || 'gemini';
    const model = normalizeModel(provider, ai.model);
    const tools = selectTools(messages);

    for (let iter = 0; iter < 8; iter++) {
      send({ type: 'thinking', label: iter === 0 ? 'Reja tuzayapman...' : 'Davom etyapman...' });
      const { r } = await callWithRetry({ provider, model, key, messages: trimMessages(messages), tools, send });
      if (!r.toolCalls.length) {
        const text = stripEmoji(r.text || 'Tayyor.');
        for (let i = 0; i < text.length; i += 40) { send({ type: 'text', delta: text.slice(i, i + 40) }); await sleep(12); }
        messages.push({ role: 'assistant', content: text });
        send({ type: 'done', messages, executed });
        return res.end();
      }
      messages.push({ role: 'assistant', content: r.text || '', toolCalls: r.toolCalls });
      if (r.text) send({ type: 'text', delta: stripEmoji(r.text) });
      const writes = [];
      for (const call of r.toolCalls) {
        const tool = toolByName[call.name];
        if (!tool) { messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: { error: 'Noma\'lum vosita' } }); continue; }
        if (call.name === 'plan') {
          send({ type: 'plan', steps: (call.args.steps || []).map(String) });
          messages.push({ role: 'tool', toolCallId: call.id, name: 'plan', content: { ok: true } });
          continue;
        }
        if (tool.write) { writes.push(call); continue; }
        const t0 = Date.now();
        send({ type: 'tool_start', tool: call.name, icon: tool.icon || 'sparkles', label: tool.label, source: tool.source, args: call.args });
        try {
          const out = await execute(req.userId, call.name, call.args, { provider, key });
          if (out.images?.length) send({ type: 'images', images: out.images });
          send({ type: 'tool_end', tool: call.name, ok: true, summary: out.summary, durationMs: Date.now() - t0 });
          executed.push({ tool: call.name, label: tool.label, summary: out.summary, ok: true });
          messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: out.data });
        } catch (e) {
          send({ type: 'tool_end', tool: call.name, ok: false, summary: e.message, durationMs: Date.now() - t0 });
          executed.push({ tool: call.name, label: tool.label, summary: e.message, ok: false });
          messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: { error: e.message } });
        }
      }
      if (writes.length) {
        // Bir nechta yozish — bitta tasdiqlash kartasi
        const actions = writes.map(call => {
          const tool = toolByName[call.name];
          return { tool: call.name, icon: tool.icon || 'pen-line', label: tool.label, source: tool.source, description: describeAction(call.name, call.args), args: call.args, danger: !!tool.danger, toolCallId: call.id };
        });
        send({
          type: 'confirm_request', actions,
          tool: actions[0].tool, icon: actions[0].icon, label: actions[0].label, source: actions[0].source,
          description: actions.map(a => a.description).join('\n'), danger: actions.some(a => a.danger),
          token: signAction(req.userId, '__batch', { actions: writes.map(c => ({ name: c.name, args: c.args, toolCallId: c.id })) }),
          toolCallId: actions[0].toolCallId, messages, executed
        });
        send({ type: 'awaiting_confirm' });
        return res.end();
      }
    }
    send({ type: 'error', message: 'Qadamlar juda ko\'payib ketdi, vazifani bo\'lib so\'rang.', executed, canContinue: true });
    res.end();
  } catch (e) {
    send({ type: 'error', message: e.message, executed, canContinue: executed.length > 0 });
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
  const actions = data.name === '__batch' ? (data.args.actions || []) : [{ name: data.name, args: data.args, toolCallId: req.body?.toolCallId || 'confirm' }];
  const executed = [];
  const { s: st } = await getSettings(req.userId); const aiS = aiOf(st);
  const ctx = { provider: aiS?.provider, key: aiS?.keyEnc ? decryptToken(aiS.keyEnc) : null };
  for (const act of actions) {
    const tool = toolByName[act.name];
    const t0 = Date.now();
    send({ type: 'tool_start', tool: act.name, icon: tool?.icon || 'pen-line', label: tool?.label || act.name, source: tool?.source || 'CRM', args: act.args });
    let content;
    if (req.body?.approved) {
      try {
        const out = await execute(req.userId, act.name, act.args, ctx);
        if (out.images?.length) send({ type: 'images', images: out.images });
        send({ type: 'tool_end', tool: act.name, ok: true, summary: out.summary, durationMs: Date.now() - t0 });
        executed.push({ tool: act.name, label: tool?.label || act.name, summary: out.summary, ok: true });
        content = out.data;
      } catch (e) {
        send({ type: 'tool_end', tool: act.name, ok: false, summary: e.message, durationMs: Date.now() - t0 });
        executed.push({ tool: act.name, label: tool?.label || act.name, summary: e.message, ok: false });
        content = { error: e.message };
      }
    } else {
      send({ type: 'tool_end', tool: act.name, ok: false, summary: 'Foydalanuvchi bekor qildi', durationMs: 0 });
      executed.push({ tool: act.name, label: tool?.label || act.name, summary: 'Foydalanuvchi bekor qildi', ok: false });
      content = { cancelled: true, message: 'Foydalanuvchi amalni bekor qildi. Bajarma, qisqa tasdiqla.' };
    }
    messages.push({ role: 'tool', toolCallId: act.toolCallId || 'confirm', name: act.name, content });
  }
  await runTurn(req, res, messages, send, executed);
});

module.exports = router;
module.exports._test = { signAction, verifyAction, selectTools, trimMessages, compactTool, fallbackModel, callWithRetry, SYSTEM };
