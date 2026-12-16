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
const { callProvider, testProvider, listModels, normalizeModel, cleanKey, keyProviderMismatch, DEFAULT_MODELS, CURATED_MODELS } = require('../services/aiProviders');
const aiChats = require('../services/aiChats');
const { uploadToR2, isR2Configured, R2, BUCKET_NAME, PUBLIC_URL, extractKeyFromUrl } = require('../config/r2');
const { ListObjectsV2Command, DeleteObjectsCommand } = require('@aws-sdk/client-s3');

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

// ── Sozlamalar (har provayder kaliti alohida saqlanadi) ──
const PROVIDERS = ['gemini', 'groq', 'openai', 'anthropic'];
// Eski format {provider,model,keyEnc} -> {provider,model,keyEnc,keys:{prov:{keyEnc,model}}}
function providersOf(ai) {
  const out = {};
  if (ai?.keys && typeof ai.keys === 'object') {
    for (const p of PROVIDERS) if (ai.keys[p]?.keyEnc) out[p] = { keyEnc: ai.keys[p].keyEnc, model: normalizeModel(p, ai.keys[p].model) };
  }
  if (ai?.keyEnc && PROVIDERS.includes(ai.provider) && !out[ai.provider]) {
    out[ai.provider] = { keyEnc: ai.keyEnc, model: normalizeModel(ai.provider, ai.model) };
  }
  return out;
}
function maskedProviders(ai) {
  const out = {};
  for (const [p, v] of Object.entries(providersOf(ai))) {
    const k = decryptToken(v.keyEnc) || '';
    out[p] = { configured: true, model: v.model, keyMasked: k ? maskToken(k) : '••••••••' };
  }
  return out;
}
const isMasked = k => !k || k.includes('...') || k.includes('•');

router.get('/settings', authAdminCustomer, async (req, res) => {
  try {
    const { s } = await getSettings(req.userId);
    const ai = aiOf(s);
    const providers = maskedProviders(ai);
    if (!ai || !Object.keys(providers).length) return res.json({ success: true, configured: false, providers, defaults: DEFAULT_MODELS, curated: CURATED_MODELS });
    const active = providers[ai.provider] ? ai.provider : Object.keys(providers)[0];
    res.json({ success: true, configured: true, provider: active, model: providers[active].model, keyMasked: providers[active].keyMasked, providers, defaults: DEFAULT_MODELS, curated: CURATED_MODELS });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

router.post('/settings', authAdminCustomer, async (req, res) => {
  try {
    const provider = PROVIDERS.includes(req.body?.provider) ? req.body.provider : 'gemini';
    const model = normalizeModel(provider, req.body?.model);
    let key = cleanKey(req.body?.apiKey);
    const { s } = await getSettings(req.userId);
    const old = aiOf(s);
    const keys = providersOf(old);
    // Maskalangan/bo'sh kalit: faqat SHU provayderning eski kaliti olinadi (Groq kaliti Gemini'ga ketmaydi)
    if (isMasked(key)) key = keys[provider]?.keyEnc ? (decryptToken(keys[provider].keyEnc) || '') : '';
    if (!key) return res.status(400).json({ success: false, message: 'API kalit kiriting! Bu provayder uchun saqlangan kalit yo\'q.' });
    const mismatch = keyProviderMismatch(provider, key);
    if (mismatch) return res.status(400).json({ success: false, message: mismatch });
    await testProvider({ provider, model, key }); // xato bo'lsa saqlanmaydi
    keys[provider] = { keyEnc: encryptToken(key), model };
    await saveAi(req.userId, { provider, model, keyEnc: keys[provider].keyEnc, keys, updatedAt: new Date().toISOString() });
    res.json({ success: true, message: 'AI ulandi', provider, model, keyMasked: maskToken(key), providers: maskedProviders({ keys }) });
  } catch (e) { res.status(400).json({ success: false, message: e.message }); }
});

// Jonli modellar ro'yxati (kalit bilan provayderdan)
router.post('/models', authAdminCustomer, chatLimiter, async (req, res) => {
  try {
    const provider = PROVIDERS.includes(req.body?.provider) ? req.body.provider : null;
    if (!provider) return res.status(400).json({ success: false, message: 'Provayder tanlang' });
    let key = cleanKey(req.body?.apiKey);
    if (isMasked(key)) {
      const { s } = await getSettings(req.userId);
      const saved = providersOf(aiOf(s))[provider];
      key = saved?.keyEnc ? (decryptToken(saved.keyEnc) || '') : '';
    }
    if (!key) return res.status(400).json({ success: false, message: 'Avval API kalitni kiriting, keyin modellarni yangilang.' });
    const mismatch = keyProviderMismatch(provider, key);
    if (mismatch) return res.status(400).json({ success: false, message: mismatch });
    const models = await listModels({ provider, key });
    res.json({ success: true, provider, models, curated: CURATED_MODELS[provider] || [] });
  } catch (e) { res.status(400).json({ success: false, message: e.message }); }
});

router.delete('/settings', authAdminCustomer, async (req, res) => {
  try {
    const provider = PROVIDERS.includes(req.body?.provider) ? req.body.provider : null;
    if (!provider) { await saveAi(req.userId, null); return res.json({ success: true, message: 'AI uzildi' }); }
    const { s } = await getSettings(req.userId);
    const ai = aiOf(s);
    const keys = providersOf(ai);
    delete keys[provider];
    const rest = Object.keys(keys);
    if (!rest.length) { await saveAi(req.userId, null); return res.json({ success: true, message: 'AI uzildi' }); }
    const active = rest.includes(ai?.provider) ? ai.provider : rest[0];
    await saveAi(req.userId, { provider: active, model: keys[active].model, keyEnc: keys[active].keyEnc, keys, updatedAt: new Date().toISOString() });
    res.json({ success: true, message: 'Bu provayder uzildi', provider: active });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// Saqlangan kalitni ko'rsatish (ko'z tugmasi) — faqat egasiga, autentifikatsiya bilan, provayder bo'yicha
router.post('/settings/reveal', authAdminCustomer, chatLimiter, async (req, res) => {
  try {
    const { s } = await getSettings(req.userId);
    const ai = aiOf(s);
    const provider = PROVIDERS.includes(req.body?.provider) ? req.body.provider : ai?.provider;
    const saved = providersOf(ai)[provider];
    if (!saved?.keyEnc) return res.status(404).json({ success: false, message: 'Bu provayder uchun kalit saqlanmagan' });
    const key = decryptToken(saved.keyEnc);
    if (!key) return res.status(500).json({ success: false, message: 'Kalitni ochib bo\'lmadi' });
    res.json({ success: true, provider, model: saved.model, apiKey: key, keyMasked: maskToken(key) });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// ── Luna chatlari (Supabase) ──
router.get('/chats', authAdminCustomer, async (req, res) => {
  try { const r = await aiChats.listChats(req.userId); res.json({ success: true, ...r }); }
  catch (e) { res.status(500).json({ success: false, message: e.message }); }
});
router.get('/chats/:id', authAdminCustomer, async (req, res) => {
  try {
    const chat = await aiChats.getChat(req.userId, req.params.id);
    if (!chat) return res.status(404).json({ success: false, message: 'Chat topilmadi' });
    res.json({ success: true, chat });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});
router.put('/chats', authAdminCustomer, async (req, res) => {
  try {
    const r = await aiChats.saveChat(req.userId, { id: req.body?.id || null, title: req.body?.title, display: req.body?.display, messages: req.body?.messages });
    res.json({ success: true, ...r });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});
router.patch('/chats/:id', authAdminCustomer, async (req, res) => {
  try { res.json({ success: await aiChats.renameChat(req.userId, req.params.id, req.body?.title) }); }
  catch (e) { res.status(500).json({ success: false, message: e.message }); }
});
router.delete('/chats/:id', authAdminCustomer, async (req, res) => {
  try { res.json({ success: await aiChats.deleteChat(req.userId, req.params.id) }); }
  catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// ── Fayl/rasm yuklash -> Cloudflare R2 ──
const UPLOAD_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'application/pdf': 'pdf', 'text/plain': 'txt', 'text/csv': 'csv', 'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'application/vnd.ms-excel': 'xls', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx' };
async function uploadBufferToR2(userId, buffer, mime, name) {
  const ext = UPLOAD_TYPES[mime] || 'bin';
  const safe = String(name || 'fayl').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(-60).replace(/\.[a-z0-9]+$/i, '');
  const key = `luna/${userId}/${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${safe}.${ext}`;
  return uploadToR2(buffer, key, mime);
}
router.post('/upload', authAdminCustomer, chatLimiter, async (req, res) => {
  try {
    if (!isR2Configured()) return res.status(503).json({ success: false, message: 'Cloudflare R2 ulanmagan' });
    const mime = String(req.body?.mime || '');
    if (!UPLOAD_TYPES[mime]) return res.status(400).json({ success: false, message: 'Bu fayl turi qo\'llanmaydi (rasm, PDF, TXT, CSV, DOC, XLS)' });
    const data = String(req.body?.data || '');
    if (!data || data.length > 11000000) return res.status(400).json({ success: false, message: 'Fayl juda katta (maks 8 MB)' });
    const buffer = Buffer.from(data, 'base64');
    if (buffer.length > 8 * 1024 * 1024) return res.status(400).json({ success: false, message: 'Fayl juda katta (maks 8 MB)' });
    const url = await uploadBufferToR2(req.userId, buffer, mime, req.body?.name);
    res.json({ success: true, url, name: String(req.body?.name || 'fayl').slice(0, 120), mime, size: buffer.length });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});
// R2 ga FAQAT AI generatsiya qilgan rasm (data:) ko'chiriladi.
// Qidirib topilgan rasmlar hotlink qoladi (manba havolasi bilan) — keraksiz rasmlar
// Cloudflare xotirasini to'ldirmasin. Foydalanuvchi xohlasa "Saqlash" tugmasi bilan saqlaydi.
async function persistImages(userId, images) {
  if (!images?.length || !isR2Configured()) return images;
  const out = [];
  for (const im of images) {
    const url = String(im.url || '');
    if (!url.startsWith('data:image/')) { out.push({ ...im, stored: im.stored || 'hotlink' }); continue; }
    try {
      const m = url.match(/^data:(image\/[a-z]+);base64,(.*)$/s);
      if (m) {
        const buffer = Buffer.from(m[2], 'base64');
        if (buffer.length <= 8 * 1024 * 1024) {
          const r2url = await uploadBufferToR2(userId, buffer, m[1], im.title || 'rasm');
          out.push({ ...im, url: r2url, thumb: r2url, stored: 'cloudflare-r2' });
          continue;
        }
      }
    } catch (e) { /* asl data qoladi */ }
    out.push(im);
  }
  return out;
}
// Topilgan rasmni foydalanuvchi aniq so'raganda R2 ga saqlash
router.post('/save-image', authAdminCustomer, chatLimiter, async (req, res) => {
  try {
    if (!isR2Configured()) return res.status(503).json({ success: false, message: 'Cloudflare R2 ulanmagan' });
    let u;
    try { u = new URL(String(req.body?.url || '')); } catch (e) { return res.status(400).json({ success: false, message: 'Rasm manzili xato' }); }
    const host = u.hostname.toLowerCase();
    if (u.protocol !== 'https:' || host === 'localhost' || /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || host.endsWith('.local') || host.endsWith('.internal')) {
      return res.status(400).json({ success: false, message: 'Bu manzilga ruxsat yo\'q' });
    }
    const r = await fetch(u.href, { signal: AbortSignal.timeout(10000), redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 CludeCRM-Luna' } });
    if (!r.ok) return res.status(400).json({ success: false, message: 'Rasmni olib bo\'lmadi (' + r.status + ')' });
    const mime = (r.headers.get('content-type') || '').split(';')[0].trim();
    if (!UPLOAD_TYPES[mime] || !mime.startsWith('image/')) return res.status(400).json({ success: false, message: 'Bu fayl rasm emas' });
    const buffer = Buffer.from(await r.arrayBuffer());
    if (!buffer.length || buffer.length > 8 * 1024 * 1024) return res.status(400).json({ success: false, message: 'Rasm juda katta (maks 8 MB)' });
    const url = await uploadBufferToR2(req.userId, buffer, mime, req.body?.title || 'rasm');
    res.json({ success: true, url, stored: 'cloudflare-r2' });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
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

const SYSTEM = `Sen Luna — CludeCRM ichidagi AI yordamchisan (o'quv markazi: o'quvchi, o'qituvchi, xodim, guruh, fan, to'lov, davomat, hisobot). Isming so'ralsa "Men Luna" deb javob ber.
- Salomlashish va oddiy savollarga vositasiz, rejasiz, to'g'ridan-to'g'ri qisqa javob ber.
- Vazifa (qidirish, hisoblash, yozish) bo'lsa "plan"ni birinchi vosita(lar) bilan BIR javobda chaqir (alohida raund qilma), reja 2-5 qadam.
- Bir nechta yozish amali bo'lsa hammasini bitta javobda chaqir — tasdiq bitta kartada so'raladi.
- CRM ma'lumotini faqat vositadan ol, raqam to'qima. Yetishmasa qidir, topilmasa so'ra.
- Javob foydalanuvchi tilida (o'zbekcha), chiroyli markdown: kerak bo'lsa **sarlavha**, ro'yxat, jadval. Summa doim "300 000 so'm" ko'rinishida, emoji ishlatma. Ortiqcha uzun yozma.
- Joy nomlarini so'zma-so'z tarjima qilma: Bog'ishamol — Andijondagi joy nomi (Bobur bog'i), "shamol chini" (wind chime) emas. Atoqli otlarni aslida qoldir, rasm qidirishda joy kontekstini qo'sh (masalan: Andijon Bog'ishamol Bobur bog'i choynak haykali).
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
  const t = String(lastUser?.content || '').toLowerCase().trim();
  // Salomlashish / oddiy suhbat — vositasiz javob (thinking/reja chiqmaydi)
  if (/^(salom|assalom|assalomu alaykum|hello|hi|hey|rahmat|tashakkur|yaxshimisiz|qandaysiz|sen kimsan|kimsan|isming nima|nima qila olasan|nimalar qila olasan|yaxshi|ok|tushundim|ha|yo'q)[\s!?.]*$/.test(t)) return [];
  const image = /rasm|surat|image|generatsiya|generate|chizib|chiz /.test(t);
  const write = /qo'sh|qosh|yoz|belgila|o'chir|ochir|tahrir|yangila|fake|yarat|ochib|kirit|to'la|tola|davom ettir/.test(t);
  const read = /qarz|hisobot|daromad|zarar|foyda|davomat|to'lov|tolov|qidir|ko'rsat|korsat|ro'yxat|royxat|nechta|profil|bildirish|guruh|o'quvchi|o'qituvchi|xodim|fan|holat|qancha/.test(t);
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
  else return []; // oddiy suhbat/salomlashish — vosita ham, reja ham, thinking ham yo'q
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
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
  if (res.flushHeaders) res.flushHeaders();
  return ev => { try { res.write(JSON.stringify(ev) + '\n'); if (res.flush) res.flush(); } catch (e) {} };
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
      if (tools.length) send({ type: 'thinking', label: iter === 0 ? 'Reja tuzayapman...' : 'Davom etyapman...' });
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
          const out = await execute(req.userId, call.name, call.args, { provider, key, onProgress: pr => send({ type: 'tool_progress', tool: call.name, ...pr }) });
          if (out.images?.length) send({ type: 'images', images: await persistImages(req.userId, out.images) });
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
  const send = streamer(res);
  send({ type: 'thinking', label: 'Thinking...' }); // darhol — model/DB kutilmaydi
  await runTurn(req, res, messages, send);
});

router.post('/confirm', authAdminCustomer, chatLimiter, async (req, res) => {
  const messages = sanitizeMessages(req.body?.messages);
  let data;
  try { data = verifyAction(req.userId, req.body?.token); }
  catch (e) { return res.status(400).json({ success: false, message: e.message }); }
  const send = streamer(res);
  send({ type: 'thinking', label: 'Thinking...' });
  const actions = data.name === '__batch' ? (data.args.actions || []) : [{ name: data.name, args: data.args, toolCallId: req.body?.toolCallId || 'confirm' }];
  const executed = [];
  const { s: st } = await getSettings(req.userId); const aiS = aiOf(st);
  const ctx = { provider: aiS?.provider, key: aiS?.keyEnc ? decryptToken(aiS.keyEnc) : null, onProgress: pr => send({ type: 'tool_progress', ...pr }) };
  for (const act of actions) {
    const tool = toolByName[act.name];
    const t0 = Date.now();
    send({ type: 'tool_start', tool: act.name, icon: tool?.icon || 'pen-line', label: tool?.label || act.name, source: tool?.source || 'CRM', args: act.args });
    let content;
    if (req.body?.approved) {
      try {
        const out = await execute(req.userId, act.name, act.args, ctx);
        if (out.images?.length) send({ type: 'images', images: await persistImages(req.userId, out.images) });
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

// ── VAQTINCHALIK: eski qidiruv rasmlarini R2 dan tozalash (bir martalik, keyin olib tashlanadi) ──
const CLEANUP_HASH = 'd5dcf5edf88651d416a93235a3ed7730faae949a2562b8578d375bbd63764781';
const B57_CUTOFF = Date.parse('2026-12-16T10:20:00Z'); // b57 dan keyin topilgan rasm R2 ga yuklanmaydi
const SEARCH_SRC = /bing|duckduckgo|yandex|openverse|wikimedia/i;
const GEN_SRC = /gemini|openai|generat|dall|gpt-image/i;
async function cleanupInventory() {
  if (!isR2Configured()) throw new Error('R2 ulanmagan');
  const objects = [];
  let token;
  do {
    const r = await R2.send(new ListObjectsV2Command({ Bucket: BUCKET_NAME, Prefix: 'luna/', ContinuationToken: token }));
    for (const o of r.Contents || []) objects.push({ key: o.Key, size: o.Size, lastModified: o.LastModified });
    token = r.IsTruncated ? r.NextContinuationToken : null;
  } while (token);
  // Chat havolalarini yig'ish: telegramsettings.aiChats JSON + aimessages jadvali (bo'lsa)
  const refs = new Map(); // key -> [{kind, source, title}]
  const addRef = (url, kind, source, title) => {
    const key = extractKeyFromUrl(String(url || ''));
    if (!key) return;
    if (!refs.has(key)) refs.set(key, []);
    refs.get(key).push({ kind, source: source || '', title: title || '' });
  };
  const scanDisplay = display => {
    for (const d of display || []) {
      for (const a of d.attachments || []) addRef(a.url, d.role === 'user' ? 'user-attachment' : 'attachment', '', a.name);
      for (const im of d.images || []) {
        const src = String(im.source || '');
        const kind = SEARCH_SRC.test(src) ? 'search' : (GEN_SRC.test(src) ? 'generated' : 'image-unknown');
        addRef(im.url, kind, src, im.title); addRef(im.thumb, kind, src, im.title);
      }
    }
  };
  const { data: admins } = await supabase.from('admincustomers').select('id,telegramsettings');
  for (const a of admins || []) {
    let s = a.telegramsettings || {};
    if (typeof s === 'string') { try { s = JSON.parse(s) || {}; } catch (e) { s = {}; } }
    for (const c of s?.aiChats?.chats || []) scanDisplay(c.display);
  }
  try {
    const { data: msgs, error } = await supabase.from('aimessages').select('content,attachments').limit(2000);
    if (!error) for (const m of msgs || []) {
      if (m.content?.display) scanDisplay([m.content.display]);
      for (const a of m.attachments || []) addRef(a.url, 'attachment', '', a.name);
    }
  } catch (e) { /* jadval yo'q */ }
  const items = objects.map(o => {
    const r = refs.get(o.key) || [];
    const kinds = [...new Set(r.map(x => x.kind))];
    const before = new Date(o.lastModified).getTime() < B57_CUTOFF;
    const isImage = /\.(jpe?g|png|webp|gif)$/i.test(o.key);
    let cls, reason;
    if (kinds.includes('user-attachment') || kinds.includes('attachment')) { cls = 'keep'; reason = 'foydalanuvchi biriktirgan'; }
    else if (kinds.includes('generated')) { cls = 'keep'; reason = 'AI generatsiya qilgan'; }
    else if (kinds.includes('search') && before) { cls = 'delete'; reason = 'b57 dan oldingi qidiruv nusxasi (chatda havolasi bor, o\'chirilgach havola ham tozalanadi)'; }
    else if (kinds.includes('search')) { cls = 'keep'; reason = 'b57 dan keyin aniq Saqlash bilan saqlangan'; }
    else if (kinds.length) { cls = 'uncertain'; reason = 'manbasi aniq emas: ' + kinds.join(','); }
    else if (!isImage) { cls = 'uncertain'; reason = 'havolasiz fayl (rasm emas) — tegilmaydi'; }
    else if (before) { cls = 'delete'; reason = 'b57 dan oldingi, hech qayerda havolasi yo\'q qidiruv nusxasi'; }
    else { cls = 'uncertain'; reason = 'b57 dan keyingi havolasiz rasm — yangi yuklama bo\'lishi mumkin'; }
    return { ...o, refs: r, cls, reason };
  });
  return items;
}
async function remainingRefs(){
 const out=[]; const {data:admins}=await supabase.from('admincustomers').select('id,telegramsettings');
 for(const a of admins||[]){let s=a.telegramsettings||{}; if(typeof s==='string'){try{s=JSON.parse(s)||{}}catch(e){s={}}}
  for(const c of s?.aiChats?.chats||[]) for(const d of c.display||[]) for(const im of d.images||[]) if(String(im.url||'').includes('/luna/')) out.push({where:'json',url:im.url,thumb:im.thumb,source:im.source});}
 try{const {data:msgs,error}=await supabase.from('aimessages').select('id,content,attachments').limit(2000);
  if(!error) for(const m of msgs||[]){for(const im of m.content?.display?.images||[]) if(String(im.url||'').includes('/luna/')) out.push({where:'aimessages',id:m.id,url:im.url,thumb:im.thumb,source:im.source});
   for(const a of m.attachments||[]) if(String(a.url||'').includes('/luna/')) out.push({where:'aimessages-attachments',id:m.id,url:a.url});}}catch(e){}
 return out;
}
async function scrubChatRefs(deletedKeys) {
  const goneKeys = deletedKeys; const isGone = u => !!u && goneKeys.some(k => String(u).includes(k));
  let scrubbed = 0;
  const cleanDisplay = display => (display || []).map(d => {
    if (!d.images?.length) return d;
    const kept = d.images.filter(im => !isGone(im.url) && !isGone(im.thumb));
    scrubbed += d.images.length - kept.length;
    return { ...d, images: kept };
  });
  const { data: admins } = await supabase.from('admincustomers').select('id,telegramsettings');
  for (const a of admins || []) {
    let s = a.telegramsettings || {};
    if (typeof s === 'string') { try { s = JSON.parse(s) || {}; } catch (e) { continue; } }
    if (!s?.aiChats?.chats?.length) continue;
    const before = JSON.stringify(s.aiChats);
    s.aiChats.chats = s.aiChats.chats.map(c => ({ ...c, display: cleanDisplay(c.display) }));
    if (JSON.stringify(s.aiChats) !== before) {
      await supabase.from('admincustomers').update({ telegramsettings: s }).eq('id', a.id);
    }
  }
  try {
    const { data: msgs, error } = await supabase.from('aimessages').select('id,content,attachments').limit(2000);
    if (!error) for (const m of msgs || []) {
      let changed = false;
      const content = m.content;
      if (content?.display?.images?.length) {
        const kept = content.display.images.filter(im => !isGone(im.url) && !isGone(im.thumb));
        if (kept.length !== content.display.images.length) { scrubbed += content.display.images.length - kept.length; content.display.images = kept; changed = true; }
      }
      if (changed) await supabase.from('aimessages').update({ content }).eq('id', m.id);
    }
  } catch (e) { /* jadval yo'q */ }
  return scrubbed;
}
router.post('/r2-cleanup', async (req, res) => {
  try {
    const given = crypto.createHash('sha256').update(String(req.headers['x-cleanup-secret'] || '')).digest('hex');
    if (!crypto.timingSafeEqual(Buffer.from(given), Buffer.from(CLEANUP_HASH))) return res.status(403).json({ success: false });
    const items = await cleanupInventory();
    const summary = items.reduce((acc, i) => { acc[i.cls] = acc[i.cls] || { count: 0, bytes: 0 }; acc[i.cls].count++; acc[i.cls].bytes += i.size; return acc; }, {});
    if (req.body?.action !== 'delete' && req.body?.action !== 'scrub') return res.json({ success: true, dryRun: true, total: items.length, summary, items, remainingRefs: await remainingRefs(), publicUrl: PUBLIC_URL });
    if (req.body?.action === 'scrub') { const keys = (req.body.keys||[]).filter(k=>/^luna\//.test(k)); const n = await scrubChatRefs(keys); return res.json({success:true, scrubbedRefs:n, remainingRefs: await remainingRefs()}); }
    const targets = items.filter(i => i.cls === 'delete');
    let deleted = [];
    for (let i = 0; i < targets.length; i += 100) {
      const batch = targets.slice(i, i + 100);
      const r = await R2.send(new DeleteObjectsCommand({ Bucket: BUCKET_NAME, Delete: { Objects: batch.map(t => ({ Key: t.key })), Quiet: false } }));
      deleted.push(...(r.Deleted || []).map(d => d.Key));
      if (r.Errors?.length) return res.status(500).json({ success: false, deleted, errors: r.Errors, summary, items });
    }
    const scrubbed = await scrubChatRefs(deleted);
    const after = await cleanupInventory();
    res.json({ success: true, deleted, freedBytes: targets.filter(t => deleted.includes(t.key)).reduce((n, t) => n + t.size, 0), scrubbedRefs: scrubbed, before: { total: items.length, summary }, after: { total: after.length, items: after }, targets });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

module.exports = router;
module.exports._test = { signAction, verifyAction, selectTools, trimMessages, compactTool, fallbackModel, callWithRetry, SYSTEM };
