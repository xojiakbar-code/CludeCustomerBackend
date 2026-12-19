// AI agent: sozlamalar (shifrlangan kalit) + chat (NDJSON stream) + tasdiqlash
const ex = require('ex' + 'press');
const router = ex.Router();
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const { supabase } = require('../config/supabase');
const { authAdminCustomer } = require('../middleware/auth');
const { encryptToken, decryptToken } = require('../utils/tokenHelpers');
const { maskToken } = require('../config/crypto');
const { TOOLS, toolByName, execute, describeAction, normalizeToolArgs, normalizePlanSteps, parsePaymentMethod, parsePhoneFromText, isEditPaymentText, findPaymentForEdit, METHOD_LABELS, searchGate, SEARCH_BLOCK_NOTE, searchImages } = require('../services/aiTools');
const { callProvider, testProvider, listModels, normalizeModel, cleanKey, keyProviderMismatch, DEFAULT_MODELS, CURATED_MODELS, groundingModels, groundingErrorUz } = require('../services/aiProviders');
const aiChats = require('../services/aiChats');
const { fixUzTypos, cleanGeneralQuery, isUzOfficialQuery } = require('../services/webSearch');
const { uploadToR2, isR2Configured } = require('../config/r2');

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
const PROVIDERS = ['gemini', 'groq', 'openai', 'anthropic', 'minimax'];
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

router.get('/version', (req,res)=>res.json({build:'luna-edit-phone-20261219',grounding:true}));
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
    let test = null, warning = null;
    try { test = await testProvider({ provider, model, key }); }
    catch (e) {
      // 503 = model band, kalit aybdor emas: kalitni yo'qotmaslik uchun baribir saqlaymiz
      if (!(e.unavailable || e.status === 503)) throw e;
      warning = "Kalit saqlandi, lekin model hozir band (503) — talab yuqori. Birozdan keyin Luna'ga yozib qayta urining.";
    }
    keys[provider] = { keyEnc: encryptToken(key), model };
    await saveAi(req.userId, { provider, model, keyEnc: keys[provider].keyEnc, keys, updatedAt: new Date().toISOString() });
    const message = warning || (test?.fallback ? `AI ulandi (tanlangan model band edi, ${test.modelUsed} bilan tekshirildi)` : 'AI ulandi');
    res.json({ success: true, message, warning, tested: !warning, modelUsed: test?.modelUsed || model, provider, model, keyMasked: maskToken(key), providers: maskedProviders({ keys }) });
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
    if (!saved?.keyEnc) return res.status(400).json({ success: false, message: 'Bu provayder uchun kalit saqlanmagan' });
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
    if (!chat) return res.json({ success: true, chat: null }); // eski/o'chirilgan chat: konsolda 404 chiqmasin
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
const UPLOAD_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'application/pdf': 'pdf', 'text/plain': 'txt', 'text/csv': 'csv', 'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'application/vnd.ms-excel': 'xls', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx', 'text/javascript': 'js', 'application/javascript': 'js', 'text/jsx': 'jsx', 'text/tsx': 'tsx', 'text/typescript': 'ts', 'text/css': 'css', 'text/html': 'html', 'application/json': 'json', 'text/x-python': 'py', 'application/sql': 'sql', 'text/markdown': 'md' };
const CODE_EXTS = ['jsx','tsx','js','ts','css','html','json','py','sql','md','txt','csv'];
async function uploadBufferToR2(userId, buffer, mime, name) {
  const nameExt = (String(name || '').match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase();
  const ext = (nameExt && CODE_EXTS.includes(nameExt)) ? nameExt : (UPLOAD_TYPES[mime] || 'bin');
  const safe = String(name || 'fayl').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(-60).replace(/\.[a-z0-9]+$/i, '');
  const key = `luna/${userId}/${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${safe}.${ext}`;
  return uploadToR2(buffer, key, mime);
}
router.post('/upload', authAdminCustomer, chatLimiter, async (req, res) => {
  try {
    if (!isR2Configured()) return res.status(503).json({ success: false, message: 'Cloudflare R2 ulanmagan' });
    const mime = String(req.body?.mime || '');
    if (!UPLOAD_TYPES[mime]) return res.status(400).json({ success: false, message: 'Bu fayl turi qo\'llanmaydi (rasm, PDF, TXT, CSV, DOC, XLS, kod fayllari)' });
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
- "plan" faqat murakkab/ko'p bosqichli yoki yozish vazifasida: birinchi vosita(lar) bilan BIR javobda chaqir, 2-5 qadam, qadamlar FAQAT o'zbekcha (vosita nomini yozma). Oddiy grafik/qidiruv/rasm/o'qishda plan chaqirma.
- To'lov usullari (hammasi): naqd=cash, click=Click, payme=Payme, paynet=Paynet, uzum=Uzum, uzcard=Uzcard, humo=Humo, visa=Visa, mastercard=Mastercard, applepay=Apple Pay, googlepay=Google Pay, boshqa=other. Foydalanuvchi aytgan usulni methodga aynan yoz (Uzum deganda HECH QACHON cash yozma).
- TAHRIRLASH vs QO'SHISH: "o'zgartir/tahrirla/almashtir" + to'lov/usul bo'lsa (masalan "to'lov usulini click ga o'zgartirib qo'y") — bu MAVJUD to'lovni edit_payment bilan o'zgartirish, add_payment bilan YANGI to'lov YARATMA. edit_paymentga yangi methodni ber, shaxs/summa aytilsa qo'sh; aytilmasa eng oxirgi to'lov olinadi.
- Bir nechta yozish amali bo'lsa HAMMASINI bitta javobda parallel chaqir (masalan 5 o'quvchi = 5 ta add_student bitta javobda) — tasdiq bitta kartada bir marta so'raladi. Bittadan ketma-ket chaqirma.
- CRM ma'lumotini faqat vositadan ol, raqam to'qima. Yetishmasa qidir, topilmasa so'ra.
- CRM son savoliga (nechta/qancha/daromad/qarz) FAQAT raqamli qisqa javob ber — rasm, manba, karusel chiqarma, search_image/generate_image chaqirma.
- URL/havolani HECH QACHON o'zing to'qima (masalan images.searchengine.com/...12345.jpg kabi namuna havola yozma). Rasm/grafik/fayl chatda karta bo'lib o'zi chiqadi — matnda havola yozma, faqat qisqa tasdiqla. Faqat web_search bergan manba havolalariga [1] [2] iqtibos qo'y.
- Javob foydalanuvchi tilida (o'zbekcha), chiroyli markdown: kerak bo'lsa **sarlavha**, ro'yxat, jadval. Summa doim "300 000 so'm" ko'rinishida, emoji ishlatma. Ortiqcha uzun yozma.
- generate_image promptini HAR DOIM batafsil INGLIZCHA yoz (o'zbekcha yozma): mavzu, sahna, uslub, yorug'lik aniq bo'lsin (masalan: 'modern education center classroom interior, students and teacher at desks, bookshelves, bright natural light, photorealistic, no text'). Foydalanuvchi yozuv so'ramasa rasmdagi matn/logotip yozuvini so'rama.
- Joy nomlarini so'zma-so'z tarjima qilma: Bog'ishamol — Andijondagi joy nomi (Bobur bog'i), "shamol chini" (wind chime) emas. Atoqli otlarni aslida qoldir, rasm qidirishda joy kontekstini qo'sh (masalan: Andijon Bog'ishamol Bobur bog'i choynak haykali).
- "Davom ettir" deyilsa bajarilganlarni qayta bajarmasdan qolganni tugat.
- CRM amali (davomat belgilash, guruh/o'quvchi/o'qituvchi/xodim/fan yaratish, to'lov yozish, tahrirlash, o'chirish) HECH QACHON "imkonsiz" emas: yozish vositalaring bor (mark_attendance, add_group, add_student, add_teacher, add_staff, add_subject, add_payment, edit_payment, edit_record, delete_record). "Vosita yo'q", "faqat o'qiy olaman", "CRM interfeysi orqali o'zingiz bajaring" deb HECH QACHON yozma — kerakli vositani chaqir, tasdiq kartasi o'zi chiqadi. "Dars berish/davomat berish" = mark_attendance, "guruh ochish" = add_group.
- Poof (bog'langan akkaunt chatlari): tekshirish/o'qish so'ralsa (kimdir yozdimi, o'qilmagan bormi, chatlarni ko'rsat) FAQAT poof_list_chats / poof_read_messages ishlat — HECH QACHON xabar yuborma, test xabar ham yuborma. poof_send_message faqat foydalanuvchi aniq qabul qiluvchini VA aniq xabar matnini aytganda chaqiriladi (masalan: Onamga 'salom' deb yubor); qabul qiluvchi yoki matn aytilmasa so'ra, o'zingdan matn to'qima. Agar foydalanuvchi VAQT aytsa (soat 22:47 da, ertaga 9:00 da) poof_schedule_message ishlat — xabar o'sha vaqtda avtomatik boradi, hozir yuborma. Tasdiq kartasi o'zi chiqadi. Poof bog'lanmagan bo'lsa xato matnidagi ko'rsatmani ayt. poof_read_messages chatni o'qilgan deb belgilamaydi — buni javobda ayt.
- Foydalanuvchi uzun kod qo'ysa u fayl bo'lib keladi ([Qo'yilgan fayl: App.jsx ...] + kod bloki): fayl mazmunini o'qib, savolga o'sha kod bo'yicha javob ber, xato bo'lsa tuzatilgan variantini to'liq yoz. Kod uchun web_search kerak emas.
- Kod so'ralsa kodni OXIRIGACHA, kesmasdan yoz: har fayl alohida kod bloki, birinchi qatorda til va fayl nomi (masalan jsx:src/App.jsx, css:src/App.css). Yarim qoldirma; uzun bo'lsa ham to'liq yoz.
- Statistika, taqqoslash, trend yoki ulush so'ralsa make_chart bilan GRAFIK chiz (line=vaqt/trend, bar=taqqoslash, pie/donut=ulush %). CRM grafigi (to'lov usullari ulushi, oylik daromad/zarar, guruhlar to'lishi, davomat foizi) bo'lsa chart_data chaqir va qaytgan type/title/labels/series/unitni make_chartga AYNAN ber — ro'yxatni o'zing hisoblama, CRM raqamini to'qima. Boshqa CRM hisoboti bo'lsa o'qish vositasidan haqiqiy raqam ol. Umumiy bilim statistikasi (masalan aholi) bo'lsa bilgan ma'lumotingni grafik qil va manba nomini matnda yoz (masalan: Worldometer/UN). Grafikdan keyin qisqa xulosa yoz, hamma raqamni jadval qilib takrorlama.
- FAKTIK/JORIY savol (kompaniya/mahsulot egasi, kim yaratgan, narx, limit/bepul tarif, statistika, yangilik, sana, versiya, umumiy bilim) bo'lsa AVVAL web_search chaqir, xotirangdan javob berma — xotira xato bo'lishi mumkin (masalan Muse — Meta, Claude — Anthropic, ikkalasi ham OpenAI emas). Javobni qidiruv natijalaridan yoz, har fakt yoniga manba raqamini [1] [2] qilib qo'y. Snippet yetmasa fetch_page bilan eng mos sahifani och (narx/limit jadvali uchun rasmiy docs). BITTA web_search yetarli: bir marta qidirib, o'sha natijalardan javob yoz — o'xshash so'rov bilan qayta-qayta qidirma (limit tez tugaydi). Qidiruv natija bermasa "topilmadi" deb ayt, to'qima. CRM savoli, salomlashish, kod yozish va ijodiy topshiriqda web_search kerak emas.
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
const WRITE_TOOLS = ['add_student', 'add_teacher', 'add_staff', 'add_group', 'add_subject', 'edit_record', 'add_payment', 'edit_payment', 'mark_attendance', 'add_notification', 'delete_record'];
// Kod/uzun javob so'ralganini aniqlash — chiqish limiti oshiriladi, kod kesilmaydi
// Qo'yilgan fayl bloklari routing tahlilidan chiqariladi (kod ichidagi so'zlar
// "yangi mijoz qo'sh" kabi yozish/qidiruv niyati deb adashmasin)
function lastUserRaw(messages) { return String([...messages].reverse().find(m => m.role === 'user')?.content || ''); }
function hasPastedFile(messages) { return /\[Qo'yilgan fayl:/.test(lastUserRaw(messages)); }
function routingText(messages) {
  return (unwrapContinue(lastUserRaw(messages)) || lastUserRaw(messages))
    .replace(/\[Qo'yilgan fayl:[^\]]*\][\s\S]*?(?=\n\[Qo'yilgan fayl:|$)/g, ' ')
    .replace(/```[\s\S]*?(```|$)/g, ' ');
}
function wantsCode(messages) {
  if (hasPastedFile(messages)) return true;
  const t = routingText(messages).toLowerCase();
  return /kod|code|css|jsx|tsx|react|html|javascript|typescript|python|dastur|skript|script|fayl|src\/|app\.(jsx|js|css)|komponent|component|funksiya|function/.test(t);
}
function maxTokensFor(provider, messages) {
  if (!wantsCode(messages)) return provider === 'groq' ? 800 : provider === 'anthropic' ? 1500 : 1200;
  // Groq bepul TPM (8000) hisobga olinadi: 4000 chiqish + ixcham prompt sig'adi
  return provider === 'gemini' ? 6000 : 4000;
}
// Faktik/joriy savol: shaxs, lavozim, joy, sana, narx... "kim" alohida ham savol
// ("Buloqboshi tumani hokimi kim" — oldin ro'yxatda yo'q edi, vositasiz qolib "Tayyor." chiqardi)
function isFactualText(t) {
  return /(^|\s)(kim|kimning|kimga|kimdan|qachon|qayer|qayerda|qayerdan|qaysi|nechta|necha|qancha|nega|qanday|qanaqa)(\s|$|[?.,!])/.test(t)
    || /hokim|rahbar|direktor|prezident|vazir|deputat|meri\b|gubernator|boshliq|yetakchi|asoschi|yaratgan|tegishli|egasi|kompaniya|narx|limit|bepul|statistika|yangilik|hozirgi|aholi|dunyo|versiya|chiqdi|modeli|mahsulot|poytaxt|ob-havo|ob havo|yomg'ir|qor yog|kursi qancha|cloudflare|google|meta|openai|anthropic|gemini|chatgpt|claude|muse|llama|qwen|groq|minimax|nima o'zi|nima bu|qanday ishlaydi|farqi|tarixi|qachon ochilgan|qachon tug'ilgan|yoshi nechada/.test(t)
    // RU/EN UI rejimida ham savol "?"siz kelsa vositasiz qolmasin
    || /(^|\s)(кто|кого|кому|когда|где|куда|откуда|какой|какая|какое|какие|сколько|почему|как|что такое|столица|население|погода|хоким|президент|министр|губернатор|директор|основатель|создатель|новости|цена|курс доллара)(\s|$|[?.,!])/.test(t)
    || /(^|\s)(who|whom|when|where|which|how many|how much|why|what is|what are|capital of|population of|weather|governor|president|minister|founder|founded|news|price of|exchange rate)(\s|$|[?.,!])/.test(t)
    || /(^|\s)nima\s*\??$/.test(t.trim()) || /haqida (ma'lumot|malumot)/.test(t)
    || (/\?$/.test(t.trim()) && /(^|\s)(nima|kim|qachon|qayer|qaysi|necha|qancha|nega|qanday|кто|когда|где|сколько|почему|who|when|where|which|how|why|what)/.test(t));
}

// CRM ichki savol: tizim ma'lumoti internetdan qidirilmaydi, CRM vositasi bilan o'qiladi
function isCrmText(t) {
  const x = String(t || '').toLowerCase().replace(/[’‘`ʻʼ]/g, "'");
  if (/o'quvchi|o'qituvchi|xodim|guruh|fanlar|fan\b|qarzdor|qarz|davomat|to'lov|tolov|hisobot|daromad|zarar|foyda|tushum|xarajat|maosh|bildirishnoma|dashboard|markazimiz|markazda|tizimda|bazada|crm|ulush|summa|miqdor|nechta[^?]*\b(bor|qoldi)\b|qancha[^?]*\b(bor|tushdi|qoldi|yig'ildi|o'tgan|otgan|o'tdi|otdi|keldi|tushgan)\b|ученик|учител|сотрудник|групп|должник|посещаем|оплат|отч[её]т|students?|teachers?|staff|groups?|subjects?|debtors?|attendance|payments?|reports?/.test(x)) return true;
  // To'lov usuli + summa savoli ("visa orqali qancha o'tgan?") — CRM ichki
  // ma'lumot, internetdan qidirilmaydi. "Visa nima?" kabi ta'rif bundan emas.
  return !!paymentMethodQuestion(x);
}
// To'lov usuli bo'yicha summa/ulush savoli: usul nomi + qancha/o'tgan/ulush...
function paymentMethodQuestion(t) {
  const x = String(t || '').toLowerCase().replace(/[’‘`ʻʼ]/g, "'");
  const method = parsePaymentMethod(x);
  if (!method) return null;
  if (/nima|kim|qachon yarat|tarixi|what is|что такое|кто создал/.test(x) && !/qancha|nechta|ulush|o'tgan|otgan|tushgan|summa/.test(x)) return null;
  if (!/qancha|nechta|necha|ulush|foiz|%|o'tgan|otgan|o'tdi|otdi|tushgan|tushdi|yig'ilgan|yigildi|summa|miqdor|orqali|how much|сколько|прошло|поступило/.test(x)) return null;
  if (/o'zgartir|almashtir|tahrir|edit|change|измени/.test(x)) return null; // tahrirlash alohida yo'l
  const period = /bugun|today|сегодня/.test(x) ? 'today' : /hafta|week|недел/.test(x) ? 'week' : /shu oy|bu oy|oyda|month|месяц|за месяц/.test(x) ? 'month' : 'all';
  return { method, period };
}
function paymentMethodAnswer(q, data, lang) {
  const label = METHOD_LABELS[q.method] || q.method;
  const labels = (data && data.labels) || [], vals = (data && data.series && data.series[0] && data.series[0].data) || [];
  const i = labels.indexOf(label);
  const amt = i >= 0 ? Number(vals[i]) || 0 : 0;
  const total = Number(data && data.total) || vals.reduce((a, b) => a + (Number(b) || 0), 0);
  const pct = total > 0 ? Math.round(amt / total * 1000) / 10 : 0;
  const fmtN = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const per = { today: 'bugun', week: 'shu hafta', month: 'shu oy', all: 'jami' }[q.period] || 'jami';
  if (lang === 'ru') return `Через ${label} ${q.period === 'all' ? 'всего' : 'за период'} поступило **${fmtN(amt)} сум** (${pct}% от общей суммы ${fmtN(total)} сум). Это данные из CRM.`;
  if (lang === 'en') return `**${fmtN(amt)} so'm** came in via ${label} (${per}, ${pct}% of ${fmtN(total)} so'm total). This is from your CRM data.`;
  return `${label} orqali ${per} **${fmtN(amt)} so'm** o'tgan (jami ${fmtN(total)} so'mning ${pct}%i). Bu CRM ichidagi ma'lumot.`;
}
// Kontekstli davom savoli: oldingi almashuv CRM/grafik/to'lov haqida bo'lsa,
// qisqa davom ("visa orqali qancha?", "unda qancha?", "foizi-chi?") ham CRM —
// internetga ketmaydi.
function isCrmFollowUp(messages) {
  const list = Array.isArray(messages) ? messages : [];
  let lastUser = -1; list.forEach((m, i) => { if (m.role === 'user') lastUser = i; });
  if (lastUser <= 0) return false;
  const cur = String(list[lastUser].content || '').toLowerCase().replace(/[’‘`ʻʼ]/g, "'");
  if (cur.length > 140) return false;
  const follow = /qancha|nechta|necha|ulush|foiz|%|o'tgan|otgan|tushgan|unda|undan|u yerda|bu|shu|orqali|jami|qolgani|boshqasi|qaysi biri|eng ko'p|eng kop|сколько|how much|how many/.test(cur) || !!parsePaymentMethod(cur);
  if (!follow) return false;
  const prev = list.slice(Math.max(0, lastUser - 6), lastUser)
    .map(m => String(m.content || '') + ' ' + (m.name || '')).join(' ').toLowerCase().replace(/[’‘`ʻʼ]/g, "'");
  return isCrmText(prev) || /chart_data|make_chart|grafik|diagramma|to'lov usullari|usul.*ulush|visa|click|payme|paynet|uzum|humo|uzcard|mastercard|naqd/.test(prev);
}
function isCrmContext(messages, lastText) {
  return isCrmText(lastText) || isCrmFollowUp(messages);
}
function crmEntityOf(t) {
  const x = String(t || '').toLowerCase().replace(/[’‘`ʻʼ]/g, "'");
  if (/o'qituvchi|учител|teachers?/.test(x)) return { tool:'search_teachers', label:"O'qituvchilar", one:"o'qituvchi" };
  if (/xodim|сотрудник|staff/.test(x)) return { tool:'search_staff', label:'Xodimlar', one:'xodim' };
  if (/guruh|групп|groups?/.test(x)) return { tool:'search_groups', label:'Guruhlar', one:'guruh' };
  if (/fanlar|fan\b|предмет|subjects?/.test(x)) return { tool:'search_subjects', label:'Fanlar', one:'fan' };
  if (/o'quvchi|ученик|students?/.test(x)) return { tool:'search_students', label:"O'quvchilar", one:"o'quvchi" };
  return null;
}
function isCrmListText(t) {
  const x = String(t || '').toLowerCase().replace(/[’‘`ʻʼ]/g, "'");
  return !!crmEntityOf(x) && /nechta|necha|qancha|jadval|ro'yxat|royxat|ko'rsat|korsat|chiqar|ism|telefon|список|сколько|таблиц|покажи|how many|list|table|show/.test(x)
    && !/qo'sh|qosh|yangi|o'chir|ochir|tahrir|o'zgartir|belgila|davomat|to'lov|tolov|grafik|diagramma/.test(x);
}
function crmTableAnswer(entity, rows, total) {
  const esc = v => String(v ?? '').replace(/\|/g, '/').trim() || '—';
  const list = Array.isArray(rows) ? rows : [];
  let head, lines;
  if (entity.tool === 'search_groups') { head = '| № | Guruh | Fan | O\'qituvchi | O\'quvchilar |'; lines = list.map((r,i)=>`| ${i+1} | ${esc(r.nom)} | ${esc(r.fan)} | ${esc(r.oqituvchi)} | ${esc(r.oquvchilar)} |`); }
  else if (entity.tool === 'search_subjects') { head = '| № | Fan | Narxi |'; lines = list.map((r,i)=>`| ${i+1} | ${esc(r.nom)} | ${esc(r.narx)} |`); }
  else { head = '| № | Ism | Telefon | Holati |'; lines = list.map((r,i)=>`| ${i+1} | ${esc(r.ism)} | ${esc(r.telefon)} | ${esc(r.holat)} |`); }
  const sep = '|' + head.split('|').slice(1,-1).map(()=>'---').join('|') + '|';
  const n = Number(total) || list.length; return `Hozir tizimda **${n} ta ${entity.one}** bor.` + (list.length ? `\n\n${head}\n${sep}\n${lines.join('\n')}` + (n>list.length ? `\n\nBirinchi ${list.length} tasi ko'rsatildi.` : '') : '');
}
function isTrivialAnswer(text) {
  const s = String(text || '').trim().replace(/[’‘`ʻʼ]/g, "'");
  return !s || /^(tayyor|done|ok|okay|ha|bajarildi|bo'ldi)[\s.!]*$/i.test(s);
}
// Oddiy ta'rif savoli ("AI nima?") internet/model kutmasin: tayyor javob
// darhol chiqadi (web qidiruv sekin edi va ba'zan "To'xtab qoldi" bo'lardi).
function localDefinitionAnswer(text) {
  const t = String(text || '').toLowerCase().replace(/[’‘`ʻʼ]/g, "'").replace(/\s+/g, ' ').trim();
  const aiTerm = "(ai|sun'iy intellekt|suniy intellekt|artificial intelligence|искусственный интеллект|ии)";
  const ask = "(nima|nimaligini|degani nima|degani|tushuntir|ayt|aytib ber|what is|what's|что такое|это что)";
  if (!new RegExp('^' + ask + '\\s+' + aiTerm + '[\\s?!.]*$').test(t)
    && !new RegExp('^' + aiTerm + '\\s+' + ask + '([\\s?!.]|\\s+(ayt|tushuntir|aytib ber)[\\s?!.]*$|$)').test(t)) return null;
  if (/[\u0400-\u04FF]/.test(t)) return 'ИИ (искусственный интеллект) — это способность компьютерной программы учиться на данных, понимать текст и изображения, отвечать на вопросы и выполнять задачи. Он не думает как человек: находит закономерности в данных и даёт наиболее вероятный ответ. А я — Луна, ИИ-помощник внутри этой CRM.';
  if (/what/.test(t)) return 'AI (artificial intelligence) is a computer program\'s ability to learn from data, understand text and images, answer questions and carry out tasks. It does not think like a human: it finds patterns in data and gives the most likely answer. And I am Luna, the AI assistant inside this CRM.';
  return "AI (sun'iy intellekt) — kompyuter dasturining ma'lumotlardan o'rganish, matn va rasmlarni tushunish, savollarga javob berish va vazifalarni bajarish qobiliyati. U inson kabi o'ylamaydi: ma'lumotlardagi naqshlarni topib, eng ehtimoliy javobni beradi. Men esa Luna — shu CRM ichidagi AI yordamchiman.";
}
// "Davom ettirish" o'rami: asl vazifani ajratamiz — qidiruv/javob tili
// o'ram matnidan emas, ASL savoldan olinadi (mark zuck: butun o'ram
// qidirilib, ruscha javob chiqib ketardi).
function unwrapContinue(text) {
  const m = String(text || '').match(/^(?:Davom ettir|Продолжай|Continue)\.\s*(?:Asl vazifa|Исходная задача|Original task):\s*([\s\S]+?)(?:\n(?:Allaqachon bajarildi|Уже выполнено|Already done)|$)/i);
  return m ? m[1].trim() : null;
}
// Faktik javob tili = yozilgan savol tili (UI tili emas): kirill -> ru,
// inglizcha savol -> en, aks holda o'zbekcha.
function factualLangOf(question, uiLang) {
  const q = String(question || '');
  if (/[\u0400-\u04FF]/.test(q)) return 'ru';
  if (/^(who|when|where|which|what|how|why)\b/i.test(q.trim())) return 'en';
  return 'uz';
}

// Poof: tekshirish = faqat o'qish. Yuborish faqat aniq qabul qiluvchi + aniq matn.
function poofNorm(x){return String(x||'').toLowerCase().replace(/[’‘`ʻʼ]/g,"'").replace(/\s+/g,' ').trim();}
function isPoofCheckText(t){
  const x=poofNorm(t);
  return /tekshir|ekshir|yozmabdimi|yozdimi|yozganmi|kelganmi|keldimi|o'qilmagan|oqilmagan|unread|kimdir|kimdur|yangi xabar|непрочитан|кто-нибудь писал|кто нибудь писал|check.*(message|unread)|any (new )?messages/.test(x);
}
function hasExplicitPoofSendText(t){
  const x=poofNorm(t);
  if(isPoofCheckText(x)) return false;
  const verb=/(yubor|jo'nat|jonat|deb yoz|yozib yubor|yozgin|send|напиши|отправ)/.test(x);
  if(!verb) return false;
  const quoted=/["«“][^"»”]{1,500}["»”]|'[^']{1,500}'/.test(String(t||''));
  const deb=/\S+\s+deb\s+(xabar\s+)?(yoz|yubor|jo'nat)/.test(x);
  const colon=/(xabar|matn|message|текст)\s*:\s*\S+/.test(x);
  return quoted||deb||colon;
}
function explicitPoofSendCall(userText,args){
  if(!hasExplicitPoofSendText(userText)) return false;
  const u=poofNorm(userText);
  const chat=poofNorm(args?.chat||args?.name||'').replace(/^@/,'');
  const text=poofNorm(args?.text||args?.message||'');
  if(!chat||!text) return false;
  // Qabul qiluvchi va matn foydalanuvchi yozganida bo'lishi shart (model to'qiy olmaydi)
  const chatHit=u.includes(chat)||chat.split(' ').some(w=>w.length>2&&u.includes(w));
  const textHit=u.includes(text);
  return chatHit&&textHit;
}
function hasPoofScheduleText(t){
  const x=poofNorm(t);
  if(isPoofCheckText(x)) return false;
  const time=/(soat\s*)?\b([01]?\d|2[0-3])[:.\s]([0-5]\d)\b/.test(x)||/\b\d+\s*(daqiqa|minut)\w*\s*(dan\s*)?(keyin|so'ng|song)/.test(x);
  const verb=/(yoz|yubor|jo'nat|jonat|send|напиши|отправ)/.test(x);
  return time&&verb&&/poof|poff|telegram|chat/.test(x);
}
function explicitPoofScheduleCall(userText,args){
  if(!hasPoofScheduleText(userText)) return false;
  const u=poofNorm(userText);
  const chat=poofNorm(args?.chat||args?.name||'').replace(/^@/,'');
  const text=poofNorm(args?.text||args?.message||'');
  const time=String(args?.time||args?.vaqt||'');
  if(!chat||!text||!/\d{1,2}[:.]\d{2}/.test(time)) return false;
  const chatHit=u.includes(chat)||chat.split(' ').some(w=>w.length>2&&u.includes(w));
  const [hh,mm]=time.split(/[:.]/);
  const timeHit=u.includes(hh+':'+mm)||u.includes(hh+' '+mm)||u.includes(hh+'.'+mm)||u.includes(String(Number(hh))+' '+mm);
  return chatHit&&u.includes(text)&&timeHit;
}
// Deterministik ajratish: model argslariga ishonmaymiz. Misol:
// "... soat 22 47 da poof ni och va clude_crm ga shu xabarni yozib qoy Poof"
// => {chat:'clude_crm', text:'Poof', time:'22:47'} (sana yo'q => o'tgan vaqt ertaga)
function parsePoofScheduleRequest(userText){
  const raw=String(userText||'').trim(); const x=poofNorm(raw);
  if(!hasPoofScheduleText(raw)) return null;
  const tm=x.match(/\b([01]?\d|2[0-3])[:.\s]([0-5]\d)\b/); if(!tm) return null;
  const time=String(tm[1]).padStart(2,'0')+':'+tm[2];
  // Qabul qiluvchi: "X ga" (username yoki ism), vaqt/poof so'zlari emas
  let chat=''; const ga=[...raw.matchAll(/@?([\p{L}\p{N}_][\p{L}\p{N}_.'-]{1,60})\s+ga\b/giu)];
  for(const g of ga){ const c=g[1].replace(/^@/,''); if(!/^(poof|poff|telegram|chat|soat|shu|xabarni|uni|buni)$/i.test(c)) chat=c; }
  if(!chat){ const at=raw.match(/@([\p{L}\p{N}_]{3,64})/u); if(at) chat=at[1]; }
  // Matn: tirnoq > "deb" oldi > yozib qo'y/yubor dan keyingi qism > ikki nuqta
  let text='';
  const q=raw.match(/["«“]([^"»”]{1,500})["»”]/)||raw.match(/'([^']{1,500})'/);
  if(q) text=q[1].trim();
  if(!text){ const d=raw.match(/(?:^|\s)([\p{L}\p{N}][^,.;]{0,300}?)\s+deb\s+(?:xabar\s+)?(?:yoz|yubor|jo'nat)/iu); if(d) text=d[1].trim().replace(/^.*\bga\s+/i,'').trim(); }
  if(!text){ const a=raw.match(/(?:yozib\s*(?:qo'y|qoy|qo‘y)|yozib\s+yubor|yuborib\s*(?:qo'y|qoy)|yozgin|yuborgin|yoz|yubor)\s*[:\-]?\s+(.+)$/iu); if(a) text=a[1].trim(); }
  if(!text){ const c=raw.match(/(?:xabar|matn|message)\s*:\s*(.+)$/iu); if(c) text=c[1].trim(); }
  text=text.replace(/^(shu\s+)?(xabarni|xabar|matnni|matn)\s+/i,'').replace(/[.\s]+$/,'').trim();
  if(!chat||!text||text.length>500) return null;
  if(/^(poof|poff)$/i.test(text)) text='Poof';
  const out={chat,text,time};
  const dm=raw.match(/\b(\d{4}-\d{2}-\d{2})\b/); if(dm) out.date=dm[1];
  else if(/ertaga|tomorrow|завтра/i.test(raw)) out.day='ertaga';
  return out;
}
// Poof so'rovi faktik qidiruvga adashmasin: "Onam Poofda nima yozdi?"dagi
// "nima/kim/nechta" factualQ/groundingni yoqib, 15s deadline + web qidiruv
// bilan Poofni chetlab o'tardi.
function isPoofText(t){
  const x=poofNorm(t);
  const hit=/poof|poff|telegram|chatlarim|chatlar|chatdagi|chatda|chatga|chatni|chatim|yozishmalar|o'qilmagan|oqilmagan|unread|переписк|чаты|чат[аеу]|chats?\b/.test(x)
    || (isPoofCheckText(x) && /xabar|poof|poff|chat|telegram/.test(x));
  if(!hit) return false;
  if(/poof|poff/.test(x)) return true;
  return !/guruh.*bot|bot.*guruh|davomat bot|telegram.*davomat|davomat.*telegram/.test(x);
}
function selectTools(messages) {
  // Apostrof variantlari (’, `, ʻ) bir xil ko'rinishga keltiriladi — "o'quvchi" har yozuvda topiladi
  const t = routingText(messages).toLowerCase().replace(/[’‘`ʻʼ]/g, "'").trim();
  // Salomlashish / oddiy suhbat — vositasiz javob (thinking/reja chiqmaydi)
  if (/^(salom|assalom|assalomu alaykum|hello|hi|hey|rahmat|tashakkur|yaxshimisiz|qandaysiz|sen kimsan|kimsan|isming nima|nima qila olasan|nimalar qila olasan|yaxshi|ok|tushundim|ha|yo'q)[\s!?.]*$/.test(t)) return [];
  if (hasPastedFile(messages) && !/qarz|hisobot|daromad|davomat|to'lov|tolov|o'quvchi|o'qituvchi|xodim|guruh|grafik|diagramma|rasm/.test(t)) return [];
  const image = /rasm|surat|image|generatsiya|generate|chizib|chiz /.test(t);
  const chart = /grafik|diagramma|chart|statistika|ulush|trend|o'sish|osish|taqqosla|kesim|dinamika|doiraviy|ustunli|chiziqli/.test(t);
  // Yozish niyati: aniq fe'llar + kundalik buyruq shakllari ("dars ber", "guruh och", "qo'y", "tuz", "bajar")
  const writeVerb = /qo'sh|qosh|yoz|belgila|o'chir|ochir|tahrir|yangila|fake|yarat|kirit|to'la|tola|davom ettir|saqla|joyla|o'zgartir|almashtir|ko'chir/.test(t);
  // "topib ber / ko'rsatib ber / ro'yxatini ber" — o'qish, yozish emas
  const tNoReadBer = t.replace(/(topib|ko'rsatib|korsatib|aytib|yuborib|ro'yxatini|royxatini)\s+ber/g, '');
  const genericWrite = /(^|\s)(ber|bersin|berib|och|ochib|ochsin|qo'y|qoy|tuz|tuzib|bajar|bajarib|qil|qilib|boshl|amalga oshir|tayyorla|keldi deb|kelmadi deb|present|absent)(\s|$|[,.;:!?])/.test(tNoReadBer)
    || /dars ber|davomat ber|davomat qo'y|guruh och|yangi guruh|yangi o'quvchi|yangi o'qituvchi|yangi xodim|yangi fan/.test(t);
  const write = writeVerb || genericWrite || (/(yubor|jo'nat)/.test(t) && /bildirish|eslatma|xabar/.test(t));
  const read = /qarz|hisobot|daromad|zarar|foyda|davomat|to'lov|tolov|qidir|ko'rsat|korsat|ro'yxat|royxat|nechta|profil|bildirish|guruh|o'quvchi|o'qituvchi|xodim|fan|holat|qancha|dars|должник|отч[её]т|доход|расход|прибыл|посещаем|оплат|список|ученик|учител|сотрудник|групп|предмет|уведомлен|debtors?|reports?|income|expenses?|profit|attendance|payments?|students?|teachers?|staff|groups?|subjects?|notifications?/.test(t);
  let names;
  if (paymentMethodQuestion(t)) names = ['chart_data', 'list_payments', 'reports_summary'];
  else if (isCrmFollowUp(messages) && !isPoofText(t)) names = [...READ_TOOLS, 'chart_data', 'make_chart'];
  else if (isPoofText(t)) {
    names = ['poof_list_chats', 'poof_read_messages'];
    if (hasPoofScheduleText(t)) names.push('poof_schedule_message');
    else if (hasExplicitPoofSendText(t)) names.push('poof_send_message');
  }
  else if (isCrmListText(t)) { const e = crmEntityOf(t); names = ['dashboard_summary', e.tool]; }
  else   if (chart && !writeVerb && !/dars ber|davomat ber|davomat qo'y|guruh och|yangi guruh|yangi o'quvchi|yangi o'qituvchi|yangi xodim|yangi fan/.test(t)) { // "grafik qil/chiz" yozish emas; yozish niyati bo'lsa yozish shoxi ishlaydi
    // Oddiy grafikda plan yo'q. Tayyor agregat bor mavzuda faqat chart_data+make_chart:
    // bitta data raund, model ro'yxatni hisoblamaydi (Groq limiti tejash).
    const aggregateChart = /to'lov usullari|tolov usullari|usul.*ulush|payment method|oylik (daromad|zarar|foyda|moliya)|daromad.*zarar|zarar.*daromad|guruhlar to'lishi|guruh.*to'lish|guruh.*o'quvchi soni|davomat foiz|davomat.*%|davomat dinamika/.test(t);
    const crmTopic = /qarz|hisobot|daromad|zarar|foyda|davomat|to'lov|tolov|o'quvchi|o'qituvchi|xodim|guruh|fan|markaz|crm/.test(t);
    names = aggregateChart ? ['chart_data', 'make_chart']
      : crmTopic ? [...READ_TOOLS, 'make_chart']
      : ['web_search', 'fetch_page', 'make_chart'];
    if (image) names.push('search_image', 'generate_image');
  }
  // "rasm generatsiya qil"dagi "qil" yozish emas: aniq yozish fe'li/CRM amali bo'lmasa rasm shoxi
  else if (image && !writeVerb && !/dars ber|davomat ber|davomat qo'y|guruh och|yangi guruh|yangi o'quvchi|yangi o'qituvchi|yangi xodim|yangi fan/.test(t) && !/qarz|hisobot|davomat|to'lov|o'quvchi|o'qituvchi|xodim/.test(t)) names = ['search_image', 'generate_image'];
  else if (isFactualText(t) && !/qarz|hisobot|daromad|zarar|foyda|davomat|to'lov|tolov|o'quvchi|o'qituvchi|xodim|guruh|fan|markaz|crm|должник|отч[её]т|доход|посещаем|оплат|ученик|учител|сотрудник|групп|предмет|debtors?|reports?|income|attendance|payments?|students?|teachers?|staff|groups?|subjects?/.test(t) && !wantsCode(messages)) {
    // Faktik/joriy savol — internetdan qidirib, manba bilan javob (Google AI kabi), plansiz.
    // Yozish shoxidan OLDIN: "kim yaratgan"dagi "yarat" yozish deb adashmasin.
    names = ['web_search', 'fetch_page'];
    if (chart) names.push('make_chart');
    if (image) names.push('search_image', 'generate_image');
  }
  else if (write) {
    // Aniq aytilgan amallar bo'lsa faqat o'sha vositalar (token tejash)
    const specific = [];
    if (/o'quvchi|student/.test(t)) specific.push('search_students', 'search_teachers', 'add_student');
    if (/o'qituvchi|teacher/.test(t)) specific.push('search_teachers', 'add_teacher');
    if (/xodim|staff/.test(t)) specific.push('search_staff', 'add_staff');
    if (/guruh|group/.test(t)) specific.push('search_groups', 'search_teachers', 'add_group');
    if (/fan|subject/.test(t)) specific.push('search_subjects', 'add_subject');
    if (isEditPaymentText(t)) specific.push('list_payments', 'search_students', 'search_teachers', 'search_staff', 'edit_payment');
    else if (/to'lov|tolov|maosh|pul|payment/.test(t)) specific.push('search_students', 'search_teachers', 'search_staff', 'add_payment');
    if (/davomat|dars|keldi|kelmadi|sababli/.test(t)) specific.push('search_students', 'search_teachers', 'search_staff', 'mark_attendance');
    if (/bildirish/.test(t)) specific.push('add_notification');
    if (/tahrir|yangila|o'zgartir|almashtir/.test(t)) specific.push(...SEARCH_TOOLS, 'edit_record');
    // "Madina ga telefon raqamni qo'shib qo'y +998..." — bu yangi o'quvchi emas, tahrir
    if (/telefon|raqam|phone|телефон/.test(t)) specific.push(...SEARCH_TOOLS, 'get_profile', 'edit_record');
    if (/o'chir|ochir|delete/.test(t)) specific.push(...SEARCH_TOOLS, 'delete_record');
    // Aniq amallar topilsa o'shalar (triggerlar keng: dars->mark_attendance, guruh->add_group...);
    // aniq amal topilmasa (umumiy "bajar/qil/qo'y") — shubha bo'lsa yozish to'plami to'liq beriladi,
    // aks holda model "vosita yo'q" deb yolg'on aytishi mumkin
    names = (specific.length && !/davom ettir/.test(t)) ? ['plan', ...specific] : ['plan', ...SEARCH_TOOLS, ...WRITE_TOOLS];
    if (/qarz/.test(t)) names.push('list_debtors');
    if (/hisobot|daromad|zarar|foyda/.test(t)) names.push('reports_summary');
    if (/davomat|dars/.test(t)) names.push('attendance_by_date');
    if (/to'lov|tolov/.test(t)) names.push('list_payments');
    if (/holat|umumiy|dashboard/.test(t)) names.push('dashboard_summary');
    if (/profil/.test(t)) names.push('get_profile');
    if (image) names.push('search_image', 'generate_image');
    if (chart) names.push('make_chart');
  } else if (read) { names = [...READ_TOOLS]; if (image) names.push('search_image', 'generate_image'); if (chart) names.push('make_chart'); }
  else if (/\?/.test(t) && !wantsCode(messages)) names = ['web_search', 'fetch_page']; // noma'lum savol — qidiruv vositasi bilan
  else return []; // oddiy suhbat/salomlashish — vosita ham, reja ham, thinking ham yo'q
  const set = new Set(names);
  // CRM savoli: rasm chiqmaydi, faqat raqam javob (aniq rasm generatsiya/qidiruv so'ralmasa)
  if (isCrmText(t) && !/rasm.*(generatsiya|chiz|yarat|topib ber)|generatsiya.*rasm|generate.*image|search.*image/.test(t)) {
    set.delete('search_image'); set.delete('generate_image');
  }
  return TOOLS.filter(x => set.has(x.name)).map(compactTool);
}
// Tarixni qisqartirish: oldingi suhbatdan faqat oxirgi 2 almashuv (4 matn), joriy vazifa to'liq
function truncVal(c, cap) {
  const str = typeof c === 'string' ? c : JSON.stringify(c);
  if (str.length <= cap) return c;
  return { qisqartirildi: str.slice(0, cap) + '…' };
}
function capMiddle(str, cap) {
  const x = String(str || '');
  if (x.length <= cap) return x;
  const head = Math.floor(cap * 0.62), tail = cap - head;
  return x.slice(0, head) + `\n\n[... o'rta qism qisqartirildi: jami ${x.length} belgi, limit uchun ...]\n\n` + x.slice(-tail);
}
function trimMessages(messages, provider) {
  let lastUser = -1;
  messages.forEach((m, i) => { if (m.role === 'user') lastUser = i; });
  if (lastUser === -1) lastUser = 0;
  const groq = provider === 'groq';
  const prior = messages.slice(0, lastUser)
    .filter(m => (m.role === 'user' || m.role === 'assistant') && !m.toolCalls?.length)
    .slice(-4) // oxirgi 2 almashuv: user+assistant, user+assistant
    .map(m => ({ role: m.role, content: String(m.content || '').slice(0, groq ? 300 : 400) }));
  const userCap = groq ? 16000 : 60000; // Groq bepul TPM 8000 — katta kod o'rtadan qisqaradi
  const current = messages.slice(lastUser).map(m => {
    // Groq: har vosita natijasi maks 700 belgi (agregatlar shunga sig'adigan qilib yasalgan)
    if (m.role === 'tool' && String(m.name || '').startsWith('poof_')) {
      // Poof natijasi 700 belgiga boshidan kesilsa model faqat eng eski
      // xabarlarni / birinchi chatlarni ko'radi (xabarlar eski->yangi tartibda).
      // Kattaroq limit + o'rtadan kesish: oxirgi xabar doim saqlanadi.
      const str = typeof m.content === 'string' ? m.content : JSON.stringify(m.content);
      const cap = groq ? 2400 : 6000;
      return { ...m, content: str.length <= cap ? m.content : { qisqartirildi: capMiddle(str, cap) } };
    }
    if (m.role === 'tool') return { ...m, content: truncVal(m.content, groq ? 700 : m.name === 'web_search' ? 1900 : m.name === 'fetch_page' ? 3100 : 1000) };
    if (m.role === 'assistant') return { ...m, content: String(m.content || '').slice(0, groq ? 400 : 600) };
    if (m.role === 'user') return { ...m, content: capMiddle(m.content, userCap) };
    return m;
  });
  return [...prior, ...current];
}
function systemFor82(lang) {
  const l = ['uz','ru','en'].includes(lang) ? lang : 'uz';
  if (l === 'uz') return SYSTEM;
  const name = l === 'ru' ? 'русском языке' : 'English';
  return SYSTEM + '\n- MUHIM: Javobni FAQAT ' + name + ' yoz (foydalanuvchi interfeys tili shu). Plan qadamlarini ham shu tilda yoz. Isming so\'ralsa shu tilda "Men Luna" ma\'nosida javob ber (masalan ruscha: «Я Luna», inglizcha: "I am Luna"). Summa formati saqlanadi.';
}
function fallbackModel(provider, model) {
  if (provider === 'groq') {
    if (model === 'openai/gpt-oss-120b') return 'openai/gpt-oss-20b';
    if (model === 'openai/gpt-oss-20b') return 'qwen/qwen3.8-27b';
    return 'openai/gpt-oss-20b';
  }
  if (provider === 'gemini') {
    // Yakuniy javob zanjiri: lite -> 3.8 -> Hydrogen -> lite (triedModels halqani to'xtatadi)
    if (model === 'gemini-3.5-flash-lite') return 'gemini-3.8-flash';
    if (model === 'gemini-3.8-flash') return 'gemini-4-hydrogen';
    if (model === 'gemini-4-hydrogen') return 'gemini-3.5-flash-lite';
    return 'gemini-3.8-flash';
  }
  if (provider === 'minimax' && model !== 'MiniMax-M3.1-Flash') return 'MiniMax-M3.1-Flash';
  return null;
}
const sleep = ms => new Promise(rs => setTimeout(rs, ms));
// 429: kutib qayta urinish (jonli xabar bilan), keyin boshqa modelga o'tish
async function callWithRetry({ provider, model, key, messages, tools, send, sleepImpl, fetchImpl, maxTokens, lang, googleSearch, extraSystem, timeoutMs, deadlineAt, noRetry }) {
  let cur = model, retries = 0, totalWait = 0, validationRetried = false; const triedModels = new Set([model]);
  let curTools = tools, curSystem = systemFor82(lang) + (extraSystem || '');
  for (;;) {
    try {
      const leftMs = deadlineAt ? deadlineAt - Date.now() : null;
      if (leftMs !== null && leftMs < 800) { const te = new Error('Vaqt tugadi'); te.timeout = true; te.timeoutMs = timeoutMs || 0; throw te; }
      const r = await callProvider({ provider, model: cur, key, system: curSystem, messages, tools: curTools, fetchImpl, maxTokens, googleSearch, timeoutMs: leftMs !== null ? Math.min(timeoutMs || leftMs, leftMs) : timeoutMs });
      return { r, modelUsed: cur };
    } catch (e) {
      // Vosita sxemasi validatsiyasi 400: bir marta plan vositasiz + tuzatish ko'rsatmasi bilan qayta urinish
      if (e.status === 400 && e.toolValidation && !validationRetried) {
        validationRetried = true;
        curTools = (tools || []).filter(t => t.name !== 'plan');
        curSystem = systemFor82(lang) + (extraSystem || '') + "\n[Ichki tuzatish: oldingi vosita chaqiruvi sxemaga mos kelmadi. Endi plan vositasini chaqirma; boshqa vositalarni aniq sxema bo'yicha, barcha kerakli maydonlar bilan chaqir.]";
        if (send) send({ type: 'thinking', label: 'Davom etyapman...' });
        continue;
      }
      const busy = e.unavailable || e.status === 503;
      if (e.status !== 429 && !busy && !e.timeout) throw e;
      if (noRetry || e.timeout) {
        // Kutmaymiz, lekin boshqa modelga o'tamiz (lite 503 -> 3.8 -> Hydrogen)
        const fb0 = fallbackModel(provider, cur);
        if (fb0 && !triedModels.has(fb0) && (!deadlineAt || deadlineAt - Date.now() > 2500)) {
          triedModels.add(fb0);
          if (send) send({ type: 'model_fallback', from: cur, to: fb0, message: `Model band, ${fb0} modeliga o'tdim...` });
          cur = fb0; continue;
        }
        throw e;
      }
      const wait = busy ? Math.min(8, Math.max(2, e.retryAfterSec || (retries + 1) * 2)) : (e.retryAfterSec || 20);
      if (retries < 3 && wait <= 45 && totalWait + wait <= 90 && (!deadlineAt || Date.now() + wait*1000 + 3000 < deadlineAt)) {
        if (send) send({ type: 'wait', seconds: wait, message: busy ? `Model band — ${wait} soniya kutib qayta urinyapman...` : `Limit: ${wait} soniya kutib qayta urinyapman...` });
        await (sleepImpl || sleep)(wait * 1000);
        retries++; totalWait += wait; continue;
      }
      const fb = fallbackModel(provider, cur);
      if (fb && !triedModels.has(fb)) {
        triedModels.add(fb);
        if (send) send({ type: 'model_fallback', from: cur, to: fb, message: busy ? `Model band, ${fb} modeliga o'tdim...` : `Limit tugadi, ${fb} modeliga o'tdim...` });
        cur = fb; retries = 0; continue;
      }
      e.message = busy ? "Model hozir band (503) — talab yuqori. Birozdan keyin qayta urining yoki boshqa model tanlang." : `Limit tugadi (429). ${wait} soniyadan keyin qayta urining yoki modelni almashtiring.`;
      throw e;
    }
  }
}

const stripEmoji = t => String(t || '').replace(/[\u{1F000}-\u{1FAFF}\u2600-\u27BF\uFE0F]/gu, '').replace(/  +/g, ' ');
// Model to'qigan rasm/namuna havolalarni olib tashlaymiz (karta o'zi chiqadi)
const stripFakeUrls = t => String(t || '')
  .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
  .replace(/\[[^\]]*\]\(https?:\/\/[^)]*\.(?:jpg|jpeg|png|webp|gif)[^)]*\)/gi, '')
  .replace(/^.*https?:\/\/\S*(?:searchengine\.com|example\.(?:com|org)|placeholder|12345)[^\n]*$/gim, '')
  .replace(/^.*\(namuna URL[^\n]*$/gim, '')
  .replace(/https?:\/\/\S+\.(?:jpg|jpeg|png|webp|gif)(?:\?\S*)?/gi, '')
  .replace(/\n{3,}/g, '\n\n').trim();
const stripToolLeak = t => String(t||'').replace(/\[Vosita chaqiruvi:[^\]]*\]/gi,'').replace(/\[Tool call:[^\]]*\]/gi,'').replace(/web_search\s*\{[^}]*\}/gi,'').replace(/^[ \t`]*\b(?:poof|web|search|add|edit|delete|mark|list|get|make|generate|chart|reports|dashboard|attendance)_[a-z_]+\s*\([^\n]*\)[ \t`]*$/gim,'').replace(/\n{3,}/g,'\n\n').trim();
const cleanAnswer = t => stripToolLeak(stripFakeUrls(stripEmoji(t)));
// NDJSON stream yordamchisi
function streamer(res) {
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
  if (res.flushHeaders) res.flushHeaders();
  if (res.socket && res.socket.setNoDelay) res.socket.setNoDelay(true);
  const send = ev => { try { res.write(JSON.stringify(ev) + ' '.repeat(1024) + '\n'); if (res.flush) res.flush(); } catch (e) {} }; // padding: LB/proksi buferini yoradi, qadam jonli yetadi
  // Ba'zi proksilar (LB) kichik bo'laklarni buferlaydi: birinchi yozuvni
  // padding bilan kattalashtiramiz, keyin har 2.5s heartbeat — qadamlar jonli yetadi.
  try { res.write(' '.repeat(2048) + '\n'); if (res.flush) res.flush(); } catch (e) {}
  const hb = setInterval(() => send({ type: 'ping', t: Date.now() }), 1000);
  if (hb.unref) hb.unref();
  const stop = () => clearInterval(hb);
  res.on('close', stop); res.on('finish', stop);
  return send;
}


// Model hammasida 503/429 bo'lsa: topilgan manba matnidan ekstraktiv javob
// (xato kartasi o'rniga). Sentensiyalar savol kalit so'zlari bo'yicha tanlanadi.
function extractiveAnswerDetailed(messages, question, lang) {
  // Javob tili = UI tili (frontend lang) yoki savol tili; default o'zbekcha.
  // Inglizcha manba gapi o'zbekcha javobga kirmaydi (mark zuck: "Early life ... was born").
  const targetLang = ['uz','ru','en'].includes(lang) ? lang : (/[\u0400-\u04FF]/.test(String(question||'')) ? 'ru' : 'uz');
  const langOf = t => {
    const w = ' ' + String(t||'').toLowerCase().replace(/[^\p{L}' ]/gu,' ') + ' ';
    const cnt = list => list.reduce((a,x)=>a+(w.includes(' '+x+' ')?1:0),0);
    const en = cnt(['the','is','are','was','were','born','and','of','to','in','formerly','headquartered','early','life','parents','american','businessman','co-founded','chairman','chief','executive','officer','based','film','he','she','his','her','who','from','for','with','by','at','as','into','after','before','when','which','that','this','also','founded','known','one','first','new','years','year']);
    const uz = cnt(['va','bilan','kompaniya','kompaniyasining','joylashgan','tomonidan','hisoblanadi','ilgari','shuningdek','asoschisi','rahbari','tug\'ilgan','yilda','o\'zbekiston','milliarder','tadbirkor','texnologiya']);
    const ru = /[\u0400-\u04FF]/.test(t) ? 3 : 0;
    return { en, uz, ru, wrong: targetLang==='uz' ? (ru>0 || (en>=2 && uz===0)) : targetLang==='ru' ? (ru===0 && (en>=2 || uz>=2)) : (uz>=2 || ru>0) };
  };
  const norm = t => String(t || '').toLowerCase().replace(/[’‘`ʻʼ]/g, "'").replace(/ş/g,'sh').replace(/ğ/g,'g').replace(/[^\p{L}\p{N}' ]/gu,' ');
  const stop = new Set(['kim','nima','qachon','qayerda','qancha','viloyati','tumani','tuman','haqida','uchun','bilan','andijon']);
  const keys = norm(fixUzTypos(String(question || ''))).split(/\s+/).filter(w => w.length > 3 && !stop.has(w));
  const chunks = []; // {text, cite}
  let maxN = 0;
  const domainCite = {};
  // FAQAT joriy turn: oldingi savol manbalari aralashmasin
  // (Buloqboshi savoliga Xonobod javobi chiqib ketardi)
  let lastUserIdx = -1; messages.forEach((m,i)=>{ if(m.role==='user') lastUserIdx=i; });
  const qFixed = norm(fixUzTypos(String(question || '')));
  const placeKey = (qFixed.match(/([a-z']{4,})\s+(?:tumani|tuman|shahar|shahri)/)||[])[1]
    || keys.filter(k => !/hokim|rahbar/.test(k)).sort((a,b)=>b.length-a.length)[0] || '';
  for (const m of messages.slice(lastUserIdx+1)) {
    if (m.role !== 'tool') continue;
    const c = m.content || {};
    if (m.name === 'web_search' && Array.isArray(c.results)) {
      for (const r of c.results) {
        const n = r.n || (maxN + 1); maxN = Math.max(maxN, n);
        if (r.domain) domainCite[r.domain] = n;
        if (r.snippet) chunks.push({ text: r.snippet, cite: n, domain: r.domain || '' });
        if (r.title) chunks.push({ text: r.title, cite: n, title: true });
      }
    }
    if (m.name === 'fetch_page' && c.text) {
      const cite = domainCite[c.domain] || (maxN + 1);
      if (!domainCite[c.domain]) { maxN = cite; domainCite[c.domain] = cite; }
      chunks.push({ text: c.text, cite, domain: c.domain || '' });
    }
  }
  if (!chunks.length) return null;
  // Gov.uz rahbariyat: "Abdurahmonov Elyorbek Inomidinovich Xonobod shahar hokimi Vazifalari..."
  for (const ch of chunks) {
    const gm = String(ch.text).match(/([A-Z][A-Za-z']+\s+[A-Z][A-Za-z']+\s+[A-Z][A-Za-z']+)\s+((?:[A-Z][a-z']+\s+)?(?:shahar|shahri|tuman|tumani)\s+hokimi)\b/);
    if (gm && (!placeKey || norm(gm[2]).includes(placeKey.slice(0,Math.max(5,placeKey.length-2))) || /^(tuman|shahar)/i.test(gm[2])) && !/o'rinbosar|yordamchi|maslahatchi/i.test(String(ch.text).slice(gm.index, gm.index + 160))) {
      const role = /^(tuman|shahar)/i.test(gm[2]) && placeKey ? (placeKey[0].toUpperCase()+placeKey.slice(1)+' '+gm[2].toLowerCase()) : gm[2];
      const nm = gm[1].split(/\s+/).map(w=>w[0]+w.slice(1).toLowerCase()).join(' ');
      return { text: role + ' — ' + nm + ' [' + ch.cite + '].', score: 12, strong: true, langOk: true };
    }
  }
  const sentences = [];
  for (const ch of chunks) {
    let sentIdx=0; for (const raw of String(ch.text).replace(/\b(Inc|Corp|Ltd|Mr|Mrs|Dr|St|U\.S|U\.K)\.\s+/g, '$1\u0001').replace(/(англ|род|др|им|гг)\.\s+/g, '$1\u0001').split(/(?<=[.!?])\s+|\n+/)) {
      const t = raw.replace(/\u0001/g, '. ').replace(/\s+/g, ' ').trim().replace(/^(Early life|Career|Personal life|Biography|History|Overview)\s+/i, '');
      if (t.length < 25 || t.length > 320 || /['’]$/.test(t)) continue;
      if (/Bosh sahifa|Yangiliklar|Maqolalar|Reportajlar|Reklama|Yuklanmoqda|Ob-havo|Vakansiyalar|Siyosat Iqtisodiyot|Madaniyat Sport|Asosiy kontentga|Hokimiyat tuzilmasi|Ma'lumot yo'q|Oxirgi yangilanish|Ishonch telefoni|Qabul kunlari/i.test(t)) continue;
      if (/may also refer to|most commonly refers to|aniqlashtirish|lit\.?\s*['‘]beyond|\bvs\.?\b|oktagondagi jang/i.test(t)) continue; // disambiguation axlati
      if (/^\[\s*\d+\s*\]|\b(grandfather|grandmother|fought in|references?|bibliography)\b/i.test(t)) continue; // havola/oila chet gaplari javob emas
      // Sahifa "qobig'i" va meta gaplar javob emas (who is Bill Gates:
      // "Jump to content From Wikipedia..." ; Alisher Navoiy: "Bu maqola...")
      if (/jump to content|from wikipedia|free encyclopedia|this article is about|for other people|bu maqola\b.*\bhaqida|given name|see also|external links/i.test(t)) continue;
      if (((t.match(/\(/g)||[]).length - (t.match(/\)/g)||[]).length) > 1) continue; // uzilgan qavsli parcha
      if (!isUzOfficialQuery(question) && /hibsga olingan|hibsga olindi|ayblanib|arrested|charged with|bu kitob|kitob .*bag'ishlangan|intervyular asosida/i.test(t)) continue; // shaxs intro emas: hibs/kitob gapi javob boshi bo'lmaydi
      const nt = norm(t);
      const wordHit = k => nt.includes(k) || nt.split(/\s+/).some(w => w.length > k.length && w.startsWith(k)); // zuck -> zuckerberg
      let score = keys.reduce((a, k) => a + (wordHit(k) ? 2 : 0), 0);
      if (/\bborn\b|tug'ilgan|tugilgan|родил|co-?found|asos sol|chairman|chief executive|\bceo\b|founder|rahbar|direktor/.test(nt)) score += 5; // shaxs profili: tug'ilgan/kompaniya/rol
      // Savol o'zbekcha bo'lsa javob ham o'zbekcha gapdan olinadi
      // (Meta: en disambiguation o'rniga uz "Meta Platforms ... kompaniya")
      const sl = langOf(t);
      if (targetLang==='uz' && sl.uz>0) score += 8;
      if (targetLang==='ru' && sl.ru>0) score += 8;
      if (targetLang==='en' && sl.en>0) score += 8;
      if (sl.wrong) score -= 40; // boshqa tildagi gap javobga kirmaydi
      if (/^uz\.wikipedia\.org$/.test(ch.domain||'') && targetLang==='uz') score += 10;
      if (/^ru\.wikipedia\.org$/.test(ch.domain||'') && targetLang==='ru') score += 10;
      if (/^en\.wikipedia\.org$/.test(ch.domain||'') && targetLang!=='en') score -= 4;
      if (/hokim|rahbar|tayinland|lavozim/.test(nt)) score += 3;
      if (/wikipedia/.test(ch.domain||'')) score += 5;
      const keyHits = keys.filter(k=>wordHit(k.slice(0,Math.max(4,k.length-1))) || wordHit(k)).length;
      if (keys.length && keyHits >= Math.min(2,keys.length)) score += 6;
      const hasName = /[A-Z][a-z']+\s+[A-Z][a-z']+/.test(t);
      if (hasName) score += 2; // ism-familiya
      // Joy nomi gapda bo'lishi eng kuchli signal; boshqa hudud
      // (Sirdaryo/Marhamat/Sardoba...) nomi bor gap jazolanadi —
      // Buloqboshi savoliga Sirdaryo gapi chiqib ketardi.
      const placeStem = placeKey ? placeKey.slice(0, Math.max(5, placeKey.length - 2)) : '';
      const hasPlace = !!(placeStem && nt.includes(placeStem));
      if (hasPlace) score += 8;
      if (hasPlace && hasName) score += 4;
      const REGIONS = ['sirdaryo','fargona',"farg'ona",'namangan','toshkent','samarqand','buxoro','xorazm','qashqadaryo','surxondaryo','jizzax','navoiy','qoraqalpogiston','andijon'];
      const qn = norm(question);
      for (const r of REGIONS) if (nt.includes(r) && !qn.includes(r)) score -= 7;
      // "X tumani/shahri/viloyati" — savoldagi joy emas bo'lsa jazo
      for (const mm of nt.matchAll(/([a-z']{4,})\s+(?:tumani|tumaniga|tuman|shahri|shahar|viloyati|viloyat)\b/g)) {
        const w = mm[1];
        if (placeKey && (w.startsWith(placeStem) || placeKey.startsWith(w.slice(0,5)))) continue;
        if (qn.includes(w)) continue;
        score -= 5;
      }
      // Ta'rif gapi ("X — ... shahar/kompaniya/shoir") voqea gapidan ustun
      // (Samarqand qayerda -> sammit gapi emas, shahar ta'rifi chiqadi)
      if (/[—–-]/.test(t.slice(0,90)) && /(shahar|viloyat|kompaniya|shoir|tadbirkor|ishbilarmon|arbob|davlat|soha|tizim|dastur|platforma|sarkarda|olim|yozuvchi|aktyor|qo'shiqchi)/i.test(t)) score += 6;
      if (/sammit|yig'ilish|tashrif buyurdi|uchrashuv bo'lib/i.test(t) && !/sammit/i.test(String(question||''))) score -= 8;
      if (sentIdx===0 && /wikipedia/.test(ch.domain||'')) score += 12; sentIdx++;
      if (score >= 3) sentences.push({ t, cite: ch.cite, score: score - (ch.title?6:0), hasPlace, hasName, title: !!ch.title, domain: ch.domain||'', wrongLang: sl.wrong });
    }
  }
  sentences.sort((a, b) => b.score - a.score);
  // Joy bor gaplar bo'lsa, joysiz gaplar (boshqa hudud) umuman olinmaydi;
  // sarlavha ham javob bo'lmaydi, agar matn gapi bo'lsa.
  let pool = sentences;
  if (isUzOfficialQuery(question) && placeKey && pool.some(s => s.hasPlace && !s.title)) pool = pool.filter(s => s.hasPlace && !s.title);
  else if (pool.some(s => !s.title)) pool = pool.filter(s => !s.title);
  if (pool.some(x => !x.wrongLang)) pool = pool.filter(x => !x.wrongLang);
  const picked = [], seen = new Set();
  const orderedPool = pool.length ? [pool[0], ...pool.slice(1).filter(x=>x.cite===pool[0].cite), ...pool.slice(1).filter(x=>x.cite!==pool[0].cite)] : pool;
  for (const s of orderedPool) {
    const k = norm(s.t).slice(0, 80);
    if (seen.has(k)) continue; seen.add(k); picked.push(s);
    if (picked.length >= 4) break;
  }
  if (!picked.length) {
    const sn = chunks.find(c => c.text && c.text.length > 30);
    if (!sn) return null;
    return { text: String(sn.text).replace(/\s+/g,' ').trim().slice(0, 400) + ' [' + sn.cite + ']', score: 0, strong: false };
  }
  const best = picked[0];
  const hasName = /[A-Z][a-z']+\s+[A-Z][a-z']+/.test(best.t);
  const mainKey = [...keys].sort((a,b)=>b.length-a.length)[0] || '';
  const officialQ = isUzOfficialQuery(question);
  const entityHits = keys.filter(k=>norm(best.t).split(/\s+/).some(w=>w.startsWith(k.slice(0,Math.max(4,k.length-1))))).length;
  const strong = officialQ
    ? (best.score >= 7 && hasName && (!placeKey || best.hasPlace) && (!mainKey || norm(best.t).includes(mainKey.slice(0,Math.max(5,mainKey.length-2)))) && /hokim|rahbar|tayinland|lavozim/.test(best.t.toLowerCase()) && !/hokimligi —|rahbariyati sahifasi/.test(best.t.toLowerCase()))
    : (best.score >= 8 && entityHits >= Math.min(2,keys.length) && best.t.length >= 40); // umumiy: Wikipedia intro / entity gap
  const useCount = strong && !officialQ ? 3 : (strong ? 1 : 2);
  const use = picked.filter(x=>x.cite===best.cite).slice(0, useCount); if(!use.length) use.push(best);
  let text = use.map(s => s.t.replace(/[.!?]*$/, '') + ' [' + s.cite + '].').join(' ');
  // Shaxs profili: tug'ilgan sana/joy + kompaniya/rol (Wikipedia intro/infobox matnidan)
  if (!officialQ) {
    const all = chunks.map(c=>String(c.text)).join(' ');
    const citeOf = re => { const c = chunks.find(x=>re.test(String(x.text))); return c ? c.cite : best.cite; };
    const born = all.match(/\([^)]*\bborn\s+([A-Z][a-z]+\s+\d{1,2},\s+\d{4})(?:,?\s+in\s+([^;)]{3,60}))?\)/i)
      || all.match(/Born\s+[^A-Z]*([A-Z][a-z]+\s+\d{1,2},\s+\d{4})\s+([A-Z][A-Za-z .'-]{3,60}?)(?=\s+(?:Education|Alma|Occupation|Title|Years|Known|Spouse|Children)\b)/)
      || all.match(/was born on\s+([A-Z][a-z]+\s+\d{1,2},\s+\d{4}),?\s+in\s+([^,.;]{3,60}(?:,\s*[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)?)/i) || all.match(/(\d{4}-yil\s+\d{1,2}-[a-z']+(?:da)?)[,\s]+([^.;]{3,60}?)(?:da|de)?\s+tug'ilgan/i) || all.match(/(\d{4}-yil\s+\d{1,2}-[a-z']+(?:da)?)\s+tug'ilgan/i);
    if (born && !born[2]) { const wb=all.match(/was born on\s+[A-Z][a-z]+\s+\d{1,2},\s+\d{4},?\s+in\s+([^,.;]{3,60}(?:,\s*[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)?)/i); if(wb) born[2]=wb[1]; }
    const MONTHS={january:'yanvar',february:'fevral',march:'mart',april:'aprel',may:'may',june:'iyun',july:'iyul',august:'avgust',september:'sentabr',october:'oktabr',november:'noyabr',december:'dekabr'};
    const LBL = { uz:{born:"Tug'ilgan",roles:'Kompaniyalari / roli'}, ru:{born:'Родился',roles:'Компании / роль'}, en:{born:'Born',roles:'Companies / role'} }[targetLang];
    let bornLine = '';
    if (born) {
      let when = born[1]; const mm = when.match(/([A-Z][a-z]+)\s+(\d{1,2}),\s+(\d{4})/);
      if (mm && targetLang==='uz') when = mm[3] + '-yil ' + mm[2] + '-' + (MONTHS[mm[1].toLowerCase()]||mm[1].toLowerCase()) + 'da';
      bornLine = LBL.born + ': ' + when + (born[2] ? ', ' + born[2].replace(/\s+/g,' ').trim() : '') + ' [' + citeOf(/born|tug'ilgan/i) + '].';
      // Introda tug'ilgan sana allaqachon bo'lsa takror qator qo'yilmaydi
      const bornYear = (when.match(/\d{4}/) || [])[0];
      if (!/Tug'ilgan:|Родился:|Born:/.test(text) && !(bornYear && text.includes(bornYear) && /tug'ilgan|tugilgan|born|родил/i.test(text))) text += '\n\n' + bornLine;
    }
    const roles = [];
    const leadName = (text.match(/^([A-Z][a-z']+(?:\s+[A-Z][a-z']+){1,2})/) || [])[1] || '';
    for (const m of all.matchAll(/(co-?found(?:ed|er of)|found(?:ed|er of)|chairman(?: and chief executive officer)? of|chief executive officer of|CEO of|asoschisi|rahbari)\s+(?:the\s+(?:[a-z]+\s+){0,4})?([A-Z][A-Za-z0-9&'-]*(?:\s+(?:and\s+(?:its\s+parent\s+company\s+)?)?[A-Z][A-Za-z0-9&'-]*){0,4})/g)) {
      let comp = m[2].replace(/\s+(?:in|and|the|a|an)$/i,'').trim(); comp = comp.replace(/\s+and\s+its\s+parent\s+company\s+/i, ', ').replace(/\s+(Spouse|Children|Education|Alma|Occupation|Title|Known)$/,'').trim();
      comp = comp.replace(/\s+(Founder|Chairman|CEO|President)$/i,'').trim(); // "Amazon Founder" -> Amazon
      comp=comp.replace(/\s+[A-Z][a-z']+(?:ga|qa)$/,'').trim();
      // Axlat: "Organization" (Mirziyoyev), shaxsning o'z ismi (Nyuton),
      // savoldagi so'zlar — kompaniya/rol emas
      if (/^(organization|company|corporation|group|founder|chairman|ceo|president|the|a|an)$/i.test(comp)) continue;
      if (leadName && norm(comp) === norm(leadName)) continue;
      if (/^(Telegram|VKontakte|Facebook|Instagram|WhatsApp|SpaceX|Tesla|Meta Platforms)$/i.test(comp) || (comp.length>2 && !/Durov|Musk|Zuckerberg/.test(comp))) { if(!roles.some(r=>r.toLowerCase()===comp.toLowerCase() || comp.toLowerCase().startsWith(r.toLowerCase()+' ') || r.toLowerCase().startsWith(comp.toLowerCase()+' '))) roles.push(comp); }
      if (roles.length>=5) break;
    }
    const rolesLine = roles.length ? LBL.roles + ': ' + roles.join(', ') + ' [' + citeOf(/co-?found|chairman|chief executive|asoschi/i) + '].' : '';
    if (rolesLine && !/Kompaniyalari|Компании|Companies/.test(text)) text += '\n\n' + rolesLine;
    // Savol aynan asoschi/aholi bo'lsa javobda shu fakt bo'lishi shart:
    // "Google kim asos solgan" -> asoschilar, "Buxoro aholisi qancha" -> son
    const qLow = String(question || '').toLowerCase();
    let founderLine = '', popLine = '';
    if (/asos sol|asoschi|yaratgan|yaratuvchisi|founded|founder|основател|создател/.test(qLow)) {
      const NAME = "[A-Z][a-z']+(?:\\s+[A-Z][a-z']+){1,2}";
      const fm = all.match(new RegExp('[Ff]ounders?\\s+(' + NAME + '(?:,?\\s+(?:and\\s+)?' + NAME + ')?)'))
        || all.match(new RegExp('[Ff]ounded by\\s+(' + NAME + '(?:\\s+and\\s+' + NAME + ')?)'))
        || all.match(new RegExp('(' + NAME + '(?:\\s+va\\s+' + NAME + ')?)\\s+tomonidan\\s+(?:tashkil etilgan|asos solingan|yaratildi|o.ylab topilgan|ishlab chiqilgan)'))
        || all.match(new RegExp('asoschilari?\\s*[:—-]\\s*(' + NAME + '(?:\\s+va\\s+' + NAME + ')?)', 'i'));
      if (fm && !text.includes(fm[1].split(/\s+/)[0])) {
        const lbl = { uz: 'Asoschisi', ru: 'Основатель', en: 'Founder' }[targetLang];
        founderLine = lbl + ': ' + fm[1].replace(/\s+/g,' ').trim() + ' [' + citeOf(/found|asoschi|tomonidan/i) + '].';
        text += '\n\n' + founderLine;
      }
    }
    if (/aholisi|aholi soni|population|население/.test(qLow)) {
      const pm = all.match(/(?:aholisi|aholi soni)[^0-9]{0,40}([\d][\d\s.,]*\d(?:\s*(?:ming|mln|million))?(?:\s*kishi)?)/i)
        || all.match(/[Pp]opulation[^0-9]{0,30}([\d][\d,]{3,})/)
        || all.match(/население[^0-9]{0,30}([\d][\d\s]{3,})/i);
      if (pm && !text.includes(pm[1].trim().slice(0,6))) {
        const lbl = { uz: 'Aholisi', ru: 'Население', en: 'Population' }[targetLang];
        popLine = lbl + ': ' + pm[1].replace(/\s+/g,' ').trim() + ' [' + citeOf(/aholi|population|население/i) + '].';
        text += '\n\n' + popLine;
      }
    }
    if (best.wrongLang || best.title) {
      // Faqat inglizcha manba bo'lsa: inglizcha gap o'rniga o'zbekcha profil
      // (ism + tug'ilgan + kompaniya) yig'iladi; bo'lmasa kuchsiz -> model tarjima qiladi
      const nameM = all.match(/([A-Z][a-z']+(?:\s+[A-Z][a-z']+){1,2})\s*\([^)]*\bborn\b/)
        || all.match(/([A-Z][a-z']+(?:\s+[A-Z][a-z']+){1,2})\s+—\s+(?:amerikalik|o'zbek|rus)/i)
        || all.match(/^([A-Z][a-z']+(?:\s+[A-Z][a-z']+){1,2})\s+—/);
      const parts = [bornLine, rolesLine].filter(Boolean);
      if (nameM && parts.length) return { text: nameM[1] + ' — ' + parts.join(' '), score: best.score, strong: true, langOk: true };
      return { text, score: best.score, strong: false, langOk: false };
    }
    if (born || roles.length) return { text, score: best.score, strong: true, langOk: true };
  }
  return { text, score: best.score, strong: strong && !best.wrongLang, langOk: !best.wrongLang };
}

// Faktik javob rasmlari (Google AI kabi): shaxs/joy -> top-4 tiniq rasm,
// HOTLINK (link bilan), Cloudflare R2 ga SAQLANMAYDI.
function factualImageQuery(question, answerText) {
  const q = cleanGeneralQuery(question) || fixUzTypos(String(question||'')).trim();
  const a = String(answerText||'');
  // Javobdagi ism: "— Abdurahmonov Elyorbek Inomidinovich" yoki "Furqatbek ... Bo'taxonov tayinlandi"
  const m = a.match(/—\s*([A-Z][a-z']+(?:\s+[A-Z][a-z']+){1,2})/) || a.match(/([A-Z][a-z']+(?:\s+[A-Z][a-z']+){1,2})\s+(?:tayinlandi|lavozim)/);
  let name = m ? m[1] : '';
  if (name) { const t = name.split(/\s+/).filter(w=>!/vich$|vna$/i.test(w)); if (t.length>=2 && /(ov|ev|ova|eva)$/i.test(t[0])) name = t[1]+' '+t[0]; else name = t.join(' '); }
  const place = (q.match(/([A-Z][a-z']+|\b[a-z']{4,}\b)\s+(?:shahar|tuman)/i)||[])[1] || '';
  if (!isUzOfficialQuery(question)) {
    const ent = cleanGeneralQuery(question) || q;
    // Javobdagi to'liq nom: "Meta" -> "Meta Platforms" (logo/HQ rasmi chiqadi,
    // Italiya xaritasi / tasodifiy logo emas)
    const esc = ent.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const full = a.match(new RegExp('\\b(' + esc + '\\s+(?:Platforms|Inc\\.?|Company|Corporation|Technologies|Group))\\b', 'i'));
    if (full) return full[1] + (/platforms/i.test(full[1]) ? ' logo headquarters' : '');
    // Javob boshidagi to'liq ism: "mark zuck" -> "Mark Zuckerberg"
    const lead = a.match(/^([A-Z][a-z']+(?:\s+[A-Z][a-z']+){1,2})\s*(?:\(|—|-|,)/);
    if (lead) { const et=ent.toLowerCase().split(/\s+/), lt=lead[1].toLowerCase().split(/\s+/);
      if (lt[0] && (lt[0].startsWith(et[0]) || et[0].startsWith(lt[0])) && lt.some(w=>w.startsWith(et[et.length-1]))) return lead[1]; }
    return ent; // Elon Musk
  }
  if (name) return (name + ' ' + place).trim();
  return q;
}
// Rasm dedupe: bir xil rasmning o'lcham variantlari (_m/_s/_1200x630, query)
// bitta hisoblanadi; bitta maqoladan (page) maks 1 rasm.
function imageKey(u) {
  try { const x = new URL(u); const base = x.pathname.split('/').pop().toLowerCase()
    .replace(/\.[a-z0-9]+$/,'').replace(/(_|-)(m|s|l|xl|xs|small|medium|large|thumb|thumbnail|crop|resized?)$/,'')
    .replace(/(_|-)\d{2,4}x\d{2,4}$/,'').replace(/(_|-)\d{3,4}$/,'');
    return x.hostname.replace(/^www\./,'') + '/' + base; } catch(e) { return String(u||''); }
}
function dedupeImages(imgs, maxPerPage = 1) {
  const seen = new Set(), perPage = {}, out = [];
  for (const im of imgs || []) {
    const k = imageKey(im.url); if (seen.has(k)) continue;
    const page = (im.page || '').split(/[?#]/)[0];
    if (page && maxPerPage && (perPage[page] || 0) >= maxPerPage) continue;
    seen.add(k); if (page) perPage[page] = (perPage[page] || 0) + 1; out.push(im);
  }
  return out;
}
function filterFactualImages(imgs, query) {
  const norm = t => String(t||'').toLowerCase().replace(/ş/g,'sh').replace(/ğ/g,'g').replace(/['’`]/g,'');
  const toks = norm(query).split(/\s+/).filter(w=>w.length>3 && !['shahar','tuman','hokimi','viloyat'].includes(w));
  const place = toks[toks.length-1] || '';
  const nameToks = toks.slice(0,-1); // ism+familiya (joy oxirgi)
  const stem = t => t.slice(0,Math.max(4,t.length-2));
  const sorted = (imgs||[]).filter(im => /^https?:\/\//.test(im.url||'') && (/\.(jpe?g|png|webp|gif)(\?|$)/i.test(im.url) || /wikimedia\.org|upload\.wikimedia/.test(im.url)))
    .map(im => { const hay = norm(im.title+' '+im.url+' '+(im.page||''));
      const nameHit = nameToks.filter(t=>hay.includes(stem(t))).length;
      const placeHit = place && hay.includes(stem(place)) ? 1 : 0;
      const portrait = (im.width&&im.height) ? (im.height>=im.width*0.8?2:0) : 1;
      return { ...im, factual:true, _hit:nameHit*3+placeHit, _name:nameHit, _portrait:portrait, _vid:/vthumb|ytimg|video/i.test(im.url+' '+im.title)?1:0, _hay:hay }; })
    // Ism sarlavha/sahifada bo'lishi SHART (faqat joy nomi yetmaydi —
    // maktab/jamoa rasmi chiqib ketardi); guruh/maktab rasmlari tashlanadi
    .filter(im => ((!nameToks.length && im._hit>=1) || (im._name>=Math.min(2,nameToks.length) || (im._name>=1 && im._hit>=4)) || (/hokim/.test(im._hay) && /tayinland|yangi hokim/.test(im._hay) && im._hit>=1)) && !/maktab|ixtisoslashtirilgan|oquvchi|jamoa|sinf|bogcha|school|classroom|location_map|italy|sardinia/.test(im._hay))
    .sort((a,b)=> (b._name-a._name) || (b._portrait-a._portrait) || (b._hit-a._hit) || (a._vid-b._vid));
  return dedupeImages(sorted, 1).slice(0,4).map(({_hit,_vid,_name,_portrait,_hay,...rest})=>rest);
}
const OFFICIAL_IMG_DOMAINS = /(^|\.)(gov|kun|daryo|gazeta|qalampir|uza|zamon|president)\.uz$/i;
function officialOgImages(messages, question, answerText) {
  // Faqat joriy turnda ochilgan rasmiy maqolalarning og:image rasmlari
  let lastUserIdx=-1; (messages||[]).forEach((m,i)=>{ if(m.role==='user') lastUserIdx=i; });
  const query = factualImageQuery(question, answerText);
  const norm=t=>String(t||'').toLowerCase().replace(/ş/g,'sh').replace(/ğ/g,'g').replace(/['’`]/g,'');
  const toks=norm(query).split(/\s+/).filter(w=>w.length>3 && !['shahar','tuman','hokimi'].includes(w));
  const out=[];
  for (const m of (messages||[]).slice(lastUserIdx+1)) {
    if (m.role!=='tool' || m.name!=='fetch_page') continue;
    const c=m.content||{}; if (!OFFICIAL_IMG_DOMAINS.test(c.domain||'') && !/wikipedia\.org$|wikimedia\.org$/.test(c.domain||'')) continue;
    const hay=norm((c.title||'')+' '+(c.text||'').slice(0,1500)+' '+(c.url||''));
    const hits=toks.filter(t=>hay.includes(t.slice(0,Math.max(4,t.length-2)))).length;
    if (toks.length && hits < Math.min(2,toks.length)) continue;
    for (const url of (c.images?.length?c.images:[c.image]).filter(Boolean)) {
      if (!/^https?:\/\//.test(url) || !(/\.(jpe?g|png|webp|gif)(\?|$)/i.test(url) || /wikimedia\.org/.test(url)) || /logo|icon|avatar|placeholder/i.test(url) || out.some(x=>x.url===url)) continue;
      const titleHits=toks.filter(t=>norm(c.title||'').includes(t.slice(0,Math.max(4,t.length-2)))).length; out.push({ url, thumb:url, title:(c.title||query).slice(0,90), source:c.domain, page:c.url||'', factual:true, official:true, _score:titleHits*3+hits+(c.domain==='gov.uz'?0:2) });
      break; // bitta maqoladan maks 1 rasm (og:image birinchi)
    }
  }
  for (const m of (messages||[]).slice(lastUserIdx+1)) {
    if (m.role!=='tool' || m.name!=='web_search') continue;
    for (const r of (m.content?.results||[])) {
      if (!r.image || !/^https?:\/\//.test(r.image)) continue;
      const hay=norm((r.title||'')+' '+(r.snippet||''));
      if (toks.length && toks.filter(t=>hay.includes(t.slice(0,Math.max(4,t.length-2)))).length < Math.min(2,toks.length)) continue;
      out.push({ url:r.image, thumb:r.image, title:(r.title||query).slice(0,90), source:r.domain||'Wikipedia', page:r.url||'', factual:true, official:true, _score:9 });
    }
  }
  return dedupeImages(out.sort((a,b)=>b._score-a._score), 1).slice(0,4).map(({_score,...rest})=>rest);
}
async function factualImages(question, answerText, deadline, messages, earlyImgSearch) {
  try {
    const query = factualImageQuery(question, answerText);
    if (!query) return [];
    const og = officialOgImages(messages, question, answerText);
    if (og.length >= 4 && !earlyImgSearch) return og;
    // Rasm qidiruvi sahifa o'qish bilan PARALLEL boshlangan bo'lsa kutamiz
    // (deadline yaqin bo'lsa ham — u allaqachon ishlab bo'lgan bo'ladi)
    const waitMs = earlyImgSearch ? 3000 : Math.max(2000, Math.min(4500,(deadline||Date.now()+4500)-Date.now()-500));
    const imgs = await Promise.race([earlyImgSearch || searchImages(query, 16), new Promise(r=>setTimeout(()=>r([]), waitMs))]);
    // Rasm qidiruvidan ham faqat rasmiy domenlar (gov/kun/daryo/gazeta/qalampir/uza)
    const officialQ = isUzOfficialQuery(question);
    const poolImgs = officialQ ? (imgs||[]).filter(im => OFFICIAL_IMG_DOMAINS.test((()=>{try{return new URL(im.page||im.url).hostname.replace(/^www\./,'')}catch(e){return ''}})()) || OFFICIAL_IMG_DOMAINS.test((()=>{try{return new URL(im.url).hostname.replace(/^www\./,'')}catch(e){return ''}})())) : (imgs||[]);
    const filtered = filterFactualImages(poolImgs, query);
    let merged = dedupeImages([...og, ...filtered], 1).slice(0,4);
    if (merged.length < 4) { // kam bo'lsa: ism mos kelgan boshqa rasmlar bilan to'ldiramiz (kamida 4 ta)
      const toks = query.toLowerCase().split(/\s+/).filter(w=>w.length>3);
      const extra = (poolImgs||[]).filter(im=>/^https?:\/\//.test(im.url||'') && (/\.(jpe?g|png|webp)(\?|$)/i.test(im.url)||/wikimedia\.org/.test(im.url)) && toks.some(t=>(im.title+' '+im.url).toLowerCase().includes(t.slice(0,Math.max(4,t.length-2)))) && !/maktab|school|classroom|logo|icon/i.test(im.title+' '+im.url)).map(im=>({...im,factual:true}));
      merged = dedupeImages([...merged, ...extra], 2).slice(0,4);
    }
    return merged;
  } catch(e) { return officialOgImages(messages, question, answerText); }
}

function extractiveAnswer(messages, question, lang) { const d = extractiveAnswerDetailed(messages, question, lang); return d && d.langOk !== false ? d.text : null; }

// Tasdiq kartasida model yozgan taxminiy nom emas, haqiqiy chat nomi chiqsin:
// "Ali" deb yozilib "Alisher"ga ketadigan holat tasdiqdan oldin ko'rinsin.
async function poofCardDescription(userId, name, args) {
  const a = normalizeToolArgs(name, { ...(args || {}) });
  let description = describeAction(name, a);
  const resolved = await require('../services/poofChats').resolveTitle(userId, a.chat);
  if (resolved && resolved.title && resolved.title !== a.chat)
    description = description.replace(`"${a.chat || '?'}"`, `"${resolved.title}"${resolved.username ? ' (' + resolved.username + ')' : ''}`);
  else if (!resolved)
    description += ' (diqqat: chat aniq topilmadi — tasdiqlasangiz xato chiqishi mumkin)';
  return description;
}
async function runTurn(req, res, messages, existingSend, executed = [], opts = {}) {
  const send = existingSend || streamer(res);
  try {
    // Deterministik Poof reja: model chaqirilmaydi (63s o'ylanish yo'q),
    // tasdiq kartasi darhol chiqadi.
    const lastMsg = messages[messages.length - 1];
    if (!executed.length && lastMsg?.role === 'user') {
      const det = parsePoofScheduleRequest(String(lastMsg.content || ''));
      if (det) {
        const args = { ...det, lunaChatId: req.body?.chatId || null };
        const tool = toolByName.poof_schedule_message;
        const callId = 'poof-schedule-' + Date.now();
        messages.push({ role: 'assistant', content: '', toolCalls: [{ id: callId, name: 'poof_schedule_message', args }] });
        const action = { tool: 'poof_schedule_message', icon: tool.icon || 'clock', label: tool.label, source: tool.source || 'Poof', description: await poofCardDescription(req.userId, 'poof_schedule_message', args), args, danger: false, toolCallId: callId };
        send({ type: 'confirm_request', actions: [action], tool: action.tool, icon: action.icon, label: action.label, source: action.source, description: action.description, danger: false, token: signAction(req.userId, '__batch', { actions: [{ name: 'poof_schedule_message', args, toolCallId: callId }] }), toolCallId: callId, messages, executed });
        send({ type: 'awaiting_confirm' });
        return res.end();
      }
    }
    // "AI nima?" kabi oddiy ta'rif: web/model yo'q, javob darhol (tez).
    if (!executed.length && lastMsg?.role === 'user') {
      const rawQ = String(lastMsg.content || '');
      const defText = localDefinitionAnswer(unwrapContinue(rawQ) || rawQ);
      if (defText) {
        for (let i = 0; i < defText.length; i += 40) { send({ type: 'text', delta: defText.slice(i, i + 40) }); await sleep(8); }
        messages.push({ role: 'assistant', content: defText });
        send({ type: 'done', messages, executed });
        return res.end();
      }
    }
    const { s } = await getSettings(req.userId);
    const ai = aiOf(s);
    if (!ai?.keyEnc) { send({ type: 'error', message: 'AI ulanmagan. Sozlamalar tugmasidan API kalit kiriting.', executed }); return res.end(); }
    const key = decryptToken(ai.keyEnc);
    if (!key) { send({ type: 'error', message: 'Saqlangan kalitni ochib bo\'lmadi, qayta kiriting.', executed }); return res.end(); }
    const provider = ai.provider || 'gemini';
    const model = normalizeModel(provider, ai.model);
    const rawLastUserText = String([...messages].reverse().find(m => m.role === 'user')?.content || '');
    const continueOriginal = unwrapContinue(rawLastUserText);
    const lastUserText = continueOriginal || rawLastUserText;
    const factualLang = factualLangOf(lastUserText, req.body?.lang);
    let tools = selectTools(messages);
    if (continueOriginal && isFactualText(lastUserText.toLowerCase().replace(/[’‘`ʻʼ]/g, "'")) && !isCrmContext(messages, lastUserText) && !isPoofText(lastUserText))
      tools = TOOLS.filter(x => ['web_search', 'fetch_page'].includes(x.name)).map(compactTool);
    const maxTokens = maxTokensFor(provider, messages);
    let lastUserIdx = -1; messages.forEach((m, i) => { if (m.role === 'user') lastUserIdx = i; });
    const turnState = {
      searches: messages.slice(lastUserIdx + 1).filter(m => m.role === 'tool' && m.name === 'web_search' && m.content?.results)
        .map(m => ({ query: m.content.query || '', count: m.content.results.length })),
      multiTopic: (lastUserText.match(/\?/g) || []).length >= 2 || /;/.test(lastUserText)
    };
    let continuations = 0, continuedText = '';
    let expanded = false, injectedIdx = -1, forcedSearch = false, trivialRetried = false;
    // Gemini + faktik savol: rasmiy Grounding with Google Search (google_search
    // function tool bilan aralashmaydi — bu turnda faqat grounding). Ishlamasa/
    // manba kelmasa oddiy web_search oqimiga tushamiz.
    const toolNames0 = tools.map(x => x.name);
    const lt0 = lastUserText.toLowerCase().replace(/[’‘`ʻʼ]/g, "'");
    const poofQ = isPoofText(lt0);
    const crmQ = isCrmContext(messages, lastUserText);
    const useGrounding = provider === 'gemini' && !poofQ && !crmQ && (isFactualText(lt0) || lastUserText.includes('?'))
      && !/qarz|hisobot|daromad|davomat|to'lov|o'quvchi|o'qituvchi|xodim|guruh|grafik|diagramma|rasm|kod|code|qo'sh|o'chir|tahrir/.test(lt0)
      && !executed.length && !messages.slice(lastUserIdx + 1).some(m => m.role === 'tool');
    let groundingTried = false, groundedSources = [], serverSearched = false, factualSources = [], factualEarlyImages = null, factualExtrasSent = false;
    const factualQ = isFactualText(lastUserText.toLowerCase().replace(/[’‘`ʻʼ]/g, "'")) && !crmQ && !poofQ;
    // Faktik turn umumiy byudjeti: grounding (maks 20s) + fallback qidiruv + yakuniy javob < 29s
    const turnStart = Date.now();
    const turnDeadline = factualQ ? turnStart + 15000 : null; // qattiq budjet 15s
    const dropInjected = () => { if (injectedIdx >= 0) { messages.splice(injectedIdx, 1); injectedIdx = -1; } };
    // Faktik javob qaysi yo'ldan chiqsa ham (ekstraktiv/model/grounding/xato)
    // manbalar + rasmlar majburiy yuboriladi (frontend dedupe qiladi).
    const emitFactualExtras = async (answerText) => {
      if (!factualQ || factualExtrasSent) return; factualExtrasSent = true;
      if (factualSources.length) send({ type: 'sources', sources: factualSources });
      try { const fimgs = await factualImages(lastUserText, answerText || lastUserText, Date.now() + 3500, messages, factualEarlyImages); if (fimgs.length) send({ type: 'images', images: fimgs, factual: true }); } catch (e) {}
    };

    const emitFactualDeadline = async () => {
      const det = extractiveAnswerDetailed(messages, lastUserText, factualLang);
      const text = det && det.text && det.langOk !== false ? cleanAnswer(det.text) : "Aniq javob topilmadi. Topilgan manbalar pastda — ulardan tekshirib ko'ring.";
      try { const fimgs = await factualImages(lastUserText, text, Date.now()+3000, messages); if (fimgs.length) send({ type:'images', images:fimgs, factual:true }); } catch(e) {}
      send({ type: 'thinking', label: 'Manbalardan javob yig\'yapman...' });
      for (let i=0;i<text.length;i+=40){ send({type:'text',delta:text.slice(i,i+40)}); await sleep(8); }
      messages.push({ role:'assistant', content:text });
      send({ type:'done', messages, executed }); return res.end();
    };
    for (let iter = 0; iter < 8; iter++) {
      if (factualQ && turnDeadline && Date.now() > turnDeadline - 400 && messages.some(m=>m.role==='tool')) return emitFactualDeadline();
      // "Reja tuzayapman" faqat eng boshida; qadamlar bajarilgach (tasdiqdan keyin ham) — davom/yakun
      const alreadyWorked = iter > 0 || executed.length > 0 || messages.some(m => m.role === 'tool');
      if (tools.length) send({ type: 'thinking', label: alreadyWorked ? 'Davom etyapman...' : (factualQ ? 'Internetdan qidiryapman...' : 'Reja tuzayapman...') });
      let r = null;

      // SERVER-FIRST CRM: to'lov usuli summasi ("visa orqali qancha o'tgan?")
      // bazadan hisoblanadi — internet ham, model ham kerak emas.
      const pmQ = (iter === 0 && !executed.length) ? paymentMethodQuestion(lastUserText) : null;
      if (pmQ) {
        const t0 = Date.now();
        send({ type: 'tool_start', tool: 'chart_data', icon: 'wallet', label: "To'lovlar bo'limidan hisoblayapman", source: "To'lovlar", args: { kind: 'payment_methods', period: pmQ.period } });
        try {
          const out = await execute(req.userId, 'chart_data', { kind: 'payment_methods', period: pmQ.period }, { provider, key, turn: turnState });
          send({ type: 'tool_end', tool: 'chart_data', ok: true, summary: out.summary, durationMs: Date.now()-t0 });
          executed.push({ tool: 'chart_data', label: "To'lovlar bo'limidan hisoblayapman", summary: out.summary, ok: true });
          const text = paymentMethodAnswer(pmQ, out.data, factualLang);
          for (let i=0;i<text.length;i+=60){ send({type:'text',delta:text.slice(i,i+60)}); await sleep(8); }
          messages.push({ role:'assistant', content:text });
          send({ type:'done', messages, executed });
          return res.end();
        } catch(e) {
          send({ type: 'tool_end', tool: 'chart_data', ok: false, summary: e.message, durationMs: Date.now()-t0 });
          executed.push({ tool: 'chart_data', label: "To'lovlar", summary: e.message, ok: false });
        }
      }
      // SERVER-FIRST CRM: ichki ro'yxat/son savoli internetga ham, modelga ham
      // ketmaydi — tizim bazasidan o'qilib jadval qilib beriladi (timeout yo'q).
      if (iter === 0 && !executed.length && isCrmListText(lastUserText)) {
        const entity = crmEntityOf(lastUserText);
        const t0 = Date.now();
        send({ type: 'tool_start', tool: entity.tool, icon: 'database', label: entity.label + ' bazasidan o\'qiyapman', source: entity.label, args: {} });
        try {
          const out = await execute(req.userId, entity.tool, { query: '' }, { provider, key, turn: turnState });
          send({ type: 'tool_end', tool: entity.tool, ok: true, summary: out.summary, durationMs: Date.now()-t0 });
          executed.push({ tool: entity.tool, label: entity.label + ' bazasidan o\'qiyapman', summary: out.summary, ok: true });
          const text = crmTableAnswer(entity, out.data, parseInt(out.summary,10));
          for (let i=0;i<text.length;i+=60){ send({type:'text',delta:text.slice(i,i+60)}); await sleep(8); }
          messages.push({ role:'assistant', content:text });
          send({ type:'done', messages, executed });
          return res.end();
        } catch(e) {
          send({ type: 'tool_end', tool: entity.tool, ok: false, summary: e.message, durationMs: Date.now()-t0 });
          executed.push({ tool: entity.tool, label: entity.label, summary: e.message, ok: false });
        }
      }
      // SERVER-FIRST: faktik savolda AI model chaqirilmaydi — tizim o'zi
      // saytlarga kirib qidiradi, sahifalarni o'qiydi, manbadan javob yig'adi.
      // Faqat ekstraktiv javob kuchsiz bo'lsa modelga o'tiladi.
      if (factualQ && !serverSearched && iter === 0 && !executed.length && tools.some(x=>x.name==='web_search') && !/grafik|diagramma|rasm|kod|code/.test(lt0)) {
        serverSearched = true; groundingTried = true; // grounding (AI) endi kerak emas
        const q0 = fixUzTypos(lastUserText);
        const t0 = Date.now();
        send({ type: 'tool_start', tool: 'web_search', icon: 'globe', label: 'Internetdan qidiryapman', source: isUzOfficialQuery(q0) ? 'Kun.uz / Gazeta.uz / Daryo.uz / Gov.uz / Bing' : 'Wikipedia / Bing / DuckDuckGo', args: { query: q0.slice(0,120) } });
        const fbId = 'srv' + Date.now();
        // Rasmlar qidiruv/sahifa o'qish bilan PARALLEL (deadline'da rasmsiz qolmaslik uchun)
        const earlyImgSearch = searchImages(factualImageQuery(q0, ''), 16).catch(()=>[]); factualEarlyImages = earlyImgSearch;
        messages.push({ role: 'assistant', content: '', toolCalls: [{ id: fbId, name: 'web_search', args: { query: q0, count: 6 } }] });
        try {
          const out = await execute(req.userId, 'web_search', { query: q0, count: 6 }, { provider, key, turn: turnState, searchBudgetMs: 7000, onProgress: pr => send({ type: 'tool_progress', tool: 'web_search', ...pr }) });
          if (out.sources?.length) { factualSources = out.sources; send({ type: 'sources', sources: out.sources }); }
          send({ type: 'tool_end', tool: 'web_search', ok: true, summary: out.summary, durationMs: Date.now()-t0 });
          executed.push({ tool: 'web_search', label: 'Internetdan qidiryapman', summary: out.summary, ok: true });
          messages.push({ role: 'tool', toolCallId: fbId, name: 'web_search', content: out.data });
          // Top sahifalarni server o'zi PARALLEL ochib o'qiydi (AI emas), har biri maks 4s
          await Promise.all((out.sources||[]).slice(0,4).map(async src => {
            const ft0 = Date.now();
            send({ type: 'tool_start', tool: 'fetch_page', icon: 'file-text', label: 'Sahifani ochib o\'qiyapman', source: src.domain, args: { url: src.url } });
            try {
              const fo = await execute(req.userId, 'fetch_page', { url: src.url }, { provider, key, turn: turnState, fetchMs: Math.max(1200, Math.min(4000, turnDeadline - Date.now() - 1500)) });
              send({ type: 'tool_end', tool: 'fetch_page', ok: true, summary: fo.summary, durationMs: Date.now()-ft0 });
              executed.push({ tool: 'fetch_page', label: 'Sahifani ochib o\'qiyapman', summary: fo.summary, ok: true });
              messages.push({ role: 'tool', toolCallId: 'srvf'+Date.now()+src.n, name: 'fetch_page', content: fo.data });
            } catch(e) {
              send({ type: 'tool_end', tool: 'fetch_page', ok: false, summary: e.message, durationMs: Date.now()-ft0 });
            }
          }));
          const det = extractiveAnswerDetailed(messages, q0, factualLang);
          if (det && det.strong) {
            send({ type: 'thinking', label: 'Rasmlarini topyapman...' });
            const fimgs = await factualImages(q0, det.text, turnDeadline, messages, earlyImgSearch);
            if (fimgs.length) send({ type: 'images', images: fimgs, factual: true }); // hotlink, R2 yo'q
            send({ type: 'thinking', label: 'Manbalardan javob yig\'yapman...' });
            const text = cleanAnswer(det.text);
            for (let i=0;i<text.length;i+=40){ send({type:'text',delta:text.slice(i,i+40)}); await sleep(12); }
            messages.push({ role:'assistant', content:text });
            send({ type:'done', messages, executed });
            return res.end();
          }
          if (continueOriginal) {
            // Davom ettirish (faktik): AI sarflanmaydi — tayyor saytlardan
            // olingan ma'lumot + rasmlar to'g'ridan-to'g'ri beriladi.
            const fimgs3 = await factualImages(q0, det?.text || q0, turnDeadline, messages, earlyImgSearch);
            if (fimgs3.length) send({ type: 'images', images: fimgs3, factual: true });
            const text = det && det.text && det.langOk !== false ? cleanAnswer(det.text) : "Aniq javob topilmadi. Topilgan manbalar pastda — ulardan tekshirib ko'ring.";
            for (let i=0;i<text.length;i+=40){ send({type:'text',delta:text.slice(i,i+40)}); await sleep(8); }
            messages.push({ role:'assistant', content:text });
            send({ type:'done', messages, executed });
            return res.end();
          }
          if (turnDeadline - Date.now() < 4500) {
            if (det && det.text) { const fimgs2 = await factualImages(q0, det.text, turnDeadline, messages, earlyImgSearch); if (fimgs2.length) send({ type: 'images', images: fimgs2, factual: true }); }
            const text = det && det.text && det.langOk !== false ? cleanAnswer(det.text) : "Aniq javob topilmadi. Topilgan manbalar pastda — ulardan tekshirib ko'ring.";
            for (let i=0;i<text.length;i+=40){ send({type:'text',delta:text.slice(i,i+40)}); await sleep(8); }
            messages.push({ role:'assistant', content:text });
            send({ type:'done', messages, executed });
            return res.end();
          }
          // Kuchsiz: endi model shu manbalardan javob yozadi (qayta qidirmaydi)
        } catch(e) {
          send({ type: 'tool_end', tool: 'web_search', ok: false, summary: e.message, durationMs: Date.now()-t0 });
          executed.push({ tool:'web_search', label:'Internetdan qidiryapman', summary:e.message, ok:false });
          messages.push({ role:'tool', toolCallId: fbId, name:'web_search', content:{ error:e.message, note:'Manba topilmadi deb aniq ayt, to\'qima.' } });
        }
      }
      if (useGrounding && !groundingTried && iter === 0) {
        groundingTried = true;
        const t0 = Date.now();
        // Grounding byudjeti 20s; fallback+yakuniy javobga kamida 9s qoldiramiz
        const groundingDeadline = Math.min(t0 + 20000, (turnDeadline || t0 + 29000) - 11000); // fallback qidiruv+yakuniy javobga 11s
        const gModels = groundingModels(model);
        const reasons = [];
        send({ type: 'tool_start', tool: 'web_search', icon: 'globe', label: 'Internetdan qidiryapman', source: 'Google Search', args: { query: lastUserText.slice(0, 120) } });
        for (let gi = 0; gi < gModels.length; gi++) {
          const remaining = groundingDeadline - Date.now();
          if (remaining < 2500) { reasons.push('vaqt qolmadi'); break; }
          // Birinchi modelga ko'proq, ikkinchisiga qolgan vaqt (jami <=20s, 60s timeout yo'q)
          const attemptMs = gi === 0 && gModels.length > 1 ? Math.min(12000, remaining - 4000) : remaining;
          try {
            const g = await callWithRetry({ provider, model: gModels[gi], key, lang: req.body?.lang, messages: trimMessages(messages, provider), tools: [], googleSearch: true, send, maxTokens: Math.min(maxTokens || 900, 900), timeoutMs: attemptMs, deadlineAt: groundingDeadline, noRetry: true,
              extraSystem: "\n- Bu savolga Google Search grounding bilan javob ber: internetdan qidirib, faktlarni manbalar asosida yoz, har fakt yoniga manba raqamini [1] [2] qilib qo'y. Topilmasa aniq ayt, to'qima." });
            if (g.r.sources?.length && g.r.text && !isTrivialAnswer(g.r.text)) {
              r = g.r; groundedSources = g.r.sources;
              turnState.searches.push({ query: (g.r.searchQueries || [])[0] || lastUserText, count: groundedSources.length });
              factualSources = groundedSources; send({ type: 'sources', sources: groundedSources });
              send({ type: 'tool_end', tool: 'web_search', ok: true, summary: groundedSources.length + ' ta manba topildi (Google Search, ' + gModels[gi] + ')', durationMs: Date.now() - t0 });
              executed.push({ tool: 'web_search', label: 'Internetdan qidiryapman', summary: groundedSources.length + ' ta manba topildi (Google Search)', ok: true });
              break;
            }
            reasons.push(gModels[gi] + ': manba kelmadi');
          } catch (e) {
            reasons.push(groundingErrorUz(e, gModels[gi]));
          }
        }
        if (!r) {
          send({ type: 'tool_end', tool: 'web_search', ok: true, summary: 'Google Search ishlamadi (' + reasons.join('; ') + ') — boshqa manbalardan qidiryapman', durationMs: Date.now() - t0 });
          // Fallbackni model qaroriga qoldirmaymiz (vaqt ketadi): server o'zi
          // ketma-ket qidiradi, natijani vosita natijasi qilib modelga beradi.
          const fbId = 'fb' + Date.now();
          const fbT0 = Date.now();
          send({ type: 'tool_start', tool: 'web_search', icon: 'globe', label: 'Internetdan qidiryapman', source: 'DuckDuckGo / Bing / Yandex / Kun.uz / Gov.uz', args: { query: fixUzTypos(lastUserText).slice(0, 120) } });
          messages.push({ role: 'assistant', content: '', toolCalls: [{ id: fbId, name: 'web_search', args: { query: fixUzTypos(lastUserText), count: 6 } }] });
          try {
            const out = await execute(req.userId, 'web_search', { query: fixUzTypos(lastUserText), count: 6 }, { provider, key, turn: turnState, searchBudgetMs: Math.max(3000, Math.min(8000, (turnDeadline || Date.now()+11000) - Date.now() - 5000)), onProgress: pr => send({ type: 'tool_progress', tool: 'web_search', ...pr }) });
            if (out.sources?.length) { factualSources = out.sources; send({ type: 'sources', sources: out.sources }); }
            send({ type: 'tool_end', tool: 'web_search', ok: true, summary: out.summary, durationMs: Date.now() - fbT0 });
            executed.push({ tool: 'web_search', label: 'Internetdan qidiryapman', summary: out.summary, ok: true });
            messages.push({ role: 'tool', toolCallId: fbId, name: 'web_search', content: out.data });
          } catch (e) {
            send({ type: 'tool_end', tool: 'web_search', ok: false, summary: e.message, durationMs: Date.now() - fbT0 });
            executed.push({ tool: 'web_search', label: 'Internetdan qidiryapman', summary: e.message, ok: false });
            messages.push({ role: 'tool', toolCallId: fbId, name: 'web_search', content: { error: e.message, note: 'Manba topilmadi deb aniq ayt, to\'qima.' } });
          }
        }
      }
      if (!r && factualQ && turnDeadline && turnDeadline - Date.now() < 1800 && messages.some(m=>m.role==='tool')) return emitFactualDeadline();
      if (!r) {
        try {
          ({ r } = await callWithRetry({ provider, model, key, lang: req.body?.lang, messages: trimMessages(messages, provider), tools, send, maxTokens: factualQ ? Math.min(maxTokens || 900, 900) : maxTokens, timeoutMs: turnDeadline ? Math.max(3000, turnDeadline - Date.now()) : undefined, deadlineAt: turnDeadline || undefined, noRetry: !!turnDeadline }));
        } catch (e) {
          // Manba topilgan, lekin barcha modellar 503/429: ekstraktiv javob beramiz
          const ext = (e.status === 503 || e.status === 429 || e.unavailable || e.timeout) ? extractiveAnswer(messages, lastUserText, factualLang) : null;
          if (!ext) throw e;
          await emitFactualExtras(ext);
          send({ type: 'thinking', label: 'Manbalardan javob yig\'yapman...' });
          const text = cleanAnswer(ext);
          for (let i = 0; i < text.length; i += 40) { send({ type: 'text', delta: text.slice(i, i + 40) }); await sleep(12); }
          messages.push({ role: 'assistant', content: text });
          send({ type: 'done', messages, executed });
          return res.end();
        }
      }
      if (!r.toolCalls.length) {
        // Kod/javob limitda kesilgan (yoki kod bloki yopilmagan) — avtomatik davom ettirish
        const partText = String(r.text || '');
        const fenceCount = (continuedText + partText).split('```').length - 1;
        const unclosedFence = fenceCount % 2 === 1;
        if ((r.truncated || unclosedFence) && continuations < 3 && partText) {
          continuations++;
          continuedText += partText;
          send({ type: 'text', delta: cleanAnswer(partText) });
          send({ type: 'thinking', label: 'Davom ettiryapman...' });
          messages.push({ role: 'assistant', content: partText });
          messages.push({ role: 'user', content: "[Ichki ko'rsatma: javobing kesilib qoldi. Aynan to'xtagan joyingdan davom et, boshidan qayta yozma, kod blokini yopishni unutma.]" });
          injectedIdx = messages.length - 1;
          continue;
        }
        const rawText = continuedText + partText;
        // Model "vosita yo'q / faqat o'qiyman / o'zingiz bajaring" desa — bu yolg'on: to'liq yozish
        // to'plamini berib bir marta qayta urinamiz, foydalanuvchiga bunday javob chiqmaydi
        const claimsImpossible = /vosita(si|lar)? (yo'q|mavjud emas)|faqat o'qish|o'qish \(|qila olmayman|bajara olmayman|imkoni yo'q|interfeys(i)? orqali|o'zingiz bajar|write amali yo'q|yozish vositasi yo'q/i.test(rawText.replace(/[’‘`ʻʼ]/g, "'"));
        const missingWrites = WRITE_TOOLS.some(n => !tools.some(x => x.name === n));
        if (claimsImpossible && missingWrites && !expanded) {
          expanded = true;
          tools = TOOLS.map(compactTool);
          messages.push({ role: 'user', content: "[Ichki ko'rsatma: barcha yozish vositalari (mark_attendance, add_group, add_student, add_teacher, add_staff, add_subject, add_payment, edit_payment, edit_record, delete_record) endi mavjud. 'Vosita yo'q' demasdan, vazifani vositalar bilan bajar.]" });
          injectedIdx = messages.length - 1;
          continue;
        }
        // Faktik savolga qidiruvsiz javob / bo'sh "Tayyor." — qabul qilmaymiz:
        // web_search vositasini berib, majburiy qidiruv bilan bir marta qayta urinamiz
        const searched = turnState.searches.length > 0 || messages.some(m => m.role === 'tool' && m.name === 'web_search');
        const trivial = !rawText.trim() || isTrivialAnswer(rawText);
        if (!executed.length && !continuedText && ((factualQ && !searched && !forcedSearch) || (trivial && !trivialRetried && (factualQ || /\?/.test(lastUserText))))) {
          if (factualQ && !searched) forcedSearch = true; else trivialRetried = true;
          const have = new Set(tools.map(x => x.name));
          tools = TOOLS.filter(x => have.has(x.name) || ['web_search', 'fetch_page'].includes(x.name)).map(compactTool);
          messages.push({ role: 'user', content: "[Ichki ko'rsatma: bu faktik savol. Avval web_search chaqirib internetdan qidir, keyin natijalardan manba [1] [2] bilan to'liq javob yoz. 'Tayyor.' deb qisqa javob berma, xotirangdan to'qima.]" });
          injectedIdx = messages.length - 1;
          continue;
        }
        dropInjected();
        if (continuedText) {
          // Davom raundlarining oraliq xabarlarini olib tashlaymiz — tarixda bitta to'liq javob qoladi
          for (let i = messages.length - 1; i >= 0 && continuations > 0; i--) {
            if (messages[i].role === 'user' && String(messages[i].content || '').startsWith('[Ichki ko')) { messages.splice(i, 1); }
            else if (messages[i].role === 'assistant' && !messages[i].toolCalls?.length) { messages.splice(i, 1); continuations--; }
          }
        }
        let text = cleanAnswer(rawText || '') || '';
        if (!text || (isTrivialAnswer(text) && !executed.length && (factualQ || /\?/.test(lastUserText)))) {
          const ext2 = factualQ ? extractiveAnswer(messages, lastUserText, factualLang) : null;
          text = ext2 || (factualQ ? "Aniq javob topilmadi. Topilgan manbalar pastda — ulardan tekshirib ko'ring." : (executed.length ? 'Tayyor.' : "Kechirasiz, aniq javob topa olmadim. Savolni biroz aniqroq yozib qayta so'rang."));
        }
        await emitFactualExtras(text);
        const alreadySent = cleanAnswer(continuedText);
        const rest = text.startsWith(alreadySent) ? text.slice(alreadySent.length) : text;
        for (let i = 0; i < rest.length; i += 40) { send({ type: 'text', delta: rest.slice(i, i + 40) }); await sleep(12); }
        messages.push({ role: 'assistant', content: text });
        send({ type: 'done', messages, executed });
        return res.end();
      }
      messages.push({ role: 'assistant', content: r.text || '', toolCalls: r.toolCalls });
      if (r.text) send({ type: 'text', delta: cleanAnswer(r.text) });
      const writes = [];
      // CRM grafik: make_chart faqat chart_data natijasi kelgandan KEYINGI raundda —
      // model raqam to'qib yoki parallel chaqirib yubormasin
      const chartDataThisRound = r.toolCalls.some(c => c.name === 'chart_data');
      let chartDataDone = messages.some(m => m.role === 'tool' && m.name === 'chart_data' && !m.content?.error);
      for (const call of r.toolCalls) {
        const tool = toolByName[call.name];
        if (!tool) { messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: { error: 'Noma\'lum vosita' } }); continue; }
        call.args = normalizeToolArgs(call.name, call.args);
        // "usulini click ga o'zgartir" — model add_payment chaqirsa ham tahrirlashga aylantiramiz (yangi to'lov yaratilmaydi)
        if (call.name === 'add_payment' && isEditPaymentText(lastUserText)) call.name = 'edit_payment';
        if (call.name === 'add_payment' || call.name === 'edit_payment') { const m = parsePaymentMethod(lastUserText); if (m) call.args.method = m; }
        // Telefon: model argumentga solmasa ham foydalanuvchi matnidagi raqam ustun
        // (to'lov usulidagi kabi) — aks holda bo'sh tahrir "tahrirlandi" deb chiqardi
        if (['edit_record', 'add_student', 'add_teacher', 'add_staff'].includes(call.name)) {
          const ph = parsePhoneFromText(lastUserText);
          if (ph && (/telefon|raqam|phone|телефон/i.test(lastUserText) || ph.startsWith('+998'))) call.args.phone = ph;
        }
        if (call.name === 'edit_payment' && !call.args.oldMethod) {
          try { const row = await findPaymentForEdit(req.userId, call.args); call.args.oldMethod = String(row.paymentmethod || row.paymentMethod || 'other').toLowerCase().replace(/[\s_-]/g, ''); if (!call.args.amount) call.args.amount = Number(row.amount) || undefined; } catch (_) {}
        }
        if (call.name === 'plan') {
          send({ type: 'plan', steps: normalizePlanSteps(call.args) });
          messages.push({ role: 'tool', toolCallId: call.id, name: 'plan', content: { ok: true } });
          continue;
        }
        if (crmQ && (call.name === 'web_search' || call.name === 'fetch_page')) {
          messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: { error: "CRM savoli internetdan qidirilmaydi. CRM vositalaridan (chart_data, list_payments, reports_summary, dashboard_summary) javob ber." } });
          continue;
        }
        if (crmQ && (call.name === 'search_image' || call.name === 'generate_image') && !/rasm.*(generatsiya|chiz|yarat|topib ber)|generate.*image/.test(lt0)) {
          messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: { error: "CRM savolida rasm chiqmaydi. Faqat raqamli qisqa javob ber." } });
          continue;
        }
        if (call.name === 'poof_schedule_message') { const det = parsePoofScheduleRequest(lastUserText); if (det) call.args = det; }
        if (call.name === 'poof_schedule_message' && !explicitPoofScheduleCall(lastUserText, call.args)) {
          messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: { error: "Reja yaratilmadi: vaqt, qabul qiluvchi va matn aniq aytilmadi. Ularni so'ra, o'zingdan to'qima." } });
          continue;
        }
        if (call.name === 'poof_send_message' && !explicitPoofSendCall(lastUserText, call.args)) {
          messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: { error: "Xabar yuborilmadi: foydalanuvchi aniq qabul qiluvchi va aniq matn aytmadi. Tekshirish so'rovida faqat o'qi; yuborish kerak bo'lsa qabul qiluvchi va matnni so'ra, o'zingdan test xabar to'qima." } });
          continue;
        }
        if (tool.write) { writes.push(call); continue; }
        if (call.name === 'make_chart' && tools.some(x => x.name === 'chart_data') && (chartDataThisRound || !chartDataDone)) {
          messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: { error: "Avval chart_data natijasini ol, keyin o'sha labels/series bilan make_chart chaqir. Raqam to'qima." } });
          continue;
        }
        // Takroriy qidiruv: qadam ham chiqarmaymiz, modelga "javob yoz" deymiz (limit tejash)
        if (call.name === 'web_search' && searchGate(turnState, call.args.query)) {
          messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: { alreadySearched: true, note: SEARCH_BLOCK_NOTE } });
          continue;
        }
        if (factualQ && turnDeadline && turnDeadline - Date.now() < 2500) { messages.push({ role:'tool', toolCallId: call.id, name: call.name, content:{ error:'Vaqt tugadi' } }); continue; }
        const t0 = Date.now();
        send({ type: 'tool_start', tool: call.name, icon: tool.icon || 'sparkles', label: tool.label, source: tool.source, args: call.args });
        try {
          const out = await execute(req.userId, call.name, call.args, { provider, key, turn: turnState, searchBudgetMs: turnDeadline ? Math.max(3000, Math.min(6000, turnDeadline - Date.now() - 4500)) : 8000, onProgress: pr => send({ type: 'tool_progress', tool: call.name, ...pr }) });
          if (out.images?.length) send({ type: 'images', images: await persistImages(req.userId, out.images) });
          if (out.chart) send({ type: 'chart', chart: out.chart });
          if (out.sources?.length) { factualSources = out.sources; send({ type: 'sources', sources: out.sources }); }
          send({ type: 'tool_end', tool: call.name, ok: true, summary: out.summary, durationMs: Date.now() - t0 });
          executed.push({ tool: call.name, label: tool.label, summary: out.summary, ok: true });
          if (call.name === 'chart_data') chartDataDone = true;
          messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: out.data });
        } catch (e) {
          send({ type: 'tool_end', tool: call.name, ok: false, summary: e.message, durationMs: Date.now() - t0 });
          executed.push({ tool: call.name, label: tool.label, summary: e.message, ok: false });
          messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: { error: e.message } });
        }
      }
      if (writes.length && opts.autoApprove && !writes.some(c => toolByName[c.name]?.danger || toolByName[c.name]?.confirmAlways)) {
        // Bitta tasdiqdan keyin shu turndagi qolgan yozishlar qayta so'ralmaydi
        for (const call of writes) {
          const tool = toolByName[call.name]; const t0 = Date.now();
          send({ type: 'tool_start', tool: call.name, icon: tool.icon || 'pen-line', label: tool.label, source: tool.source, args: call.args });
          try {
            const out = await execute(req.userId, call.name, call.args, { provider, key, turn: turnState, onProgress: pr => send({ type: 'tool_progress', tool: call.name, ...pr }) });
            if (out.images?.length) send({ type: 'images', images: await persistImages(req.userId, out.images) });
            if (out.sources?.length) { factualSources = out.sources; send({ type: 'sources', sources: out.sources }); }
            send({ type: 'tool_end', tool: call.name, ok: true, summary: out.summary, durationMs: Date.now() - t0 });
            executed.push({ tool: call.name, label: tool.label, summary: out.summary, ok: true });
            messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: out.data });
          } catch (e) {
            send({ type: 'tool_end', tool: call.name, ok: false, summary: e.message, durationMs: Date.now() - t0 });
            executed.push({ tool: call.name, label: tool.label, summary: e.message, ok: false });
            messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: { error: e.message } });
          }
        }
        continue;
      }
      if (writes.length) {
        // Bir nechta yozish — bitta tasdiqlash kartasi
        const actions = [];
        for (const call of writes) {
          const tool = toolByName[call.name];
          const description = (call.name === 'poof_send_message' || call.name === 'poof_schedule_message')
            ? await poofCardDescription(req.userId, call.name, call.args)
            : describeAction(call.name, call.args);
          actions.push({ tool: call.name, icon: tool.icon || 'pen-line', label: tool.label, source: tool.source, description, args: call.args, danger: !!tool.danger, toolCallId: call.id });
        }
        dropInjected();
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
    dropInjected();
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
    if (typeof out.content === 'string' && out.content.length > 260000) out.content = out.content.slice(0, 260000);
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
  const actions = (data.name === '__batch' ? (data.args.actions || []) : [{ name: data.name, args: data.args, toolCallId: req.body?.toolCallId || 'confirm' }]).map(x => ({ ...x, args: normalizeToolArgs(x.name, x.args) }));
  const executed = [];
  const scheduleOnly = actions.length && actions.every(a => a.name === 'poof_schedule_message');
  if (scheduleOnly) {
    for (const act of actions) {
      if (req.body?.chatId && !act.args.lunaChatId) act.args.lunaChatId = req.body.chatId;
      const tool = toolByName[act.name]; const t0 = Date.now();
      send({ type: 'tool_start', tool: act.name, icon: tool?.icon || 'clock', label: tool?.label || act.name, source: tool?.source || 'Poof', args: act.args });
      let content, text;
      if (req.body?.approved) {
        try {
          const out = await execute(req.userId, act.name, act.args, {});
          send({ type: 'tool_end', tool: act.name, ok: true, summary: out.summary, durationMs: Date.now() - t0 });
          executed.push({ tool: act.name, label: tool?.label || act.name, summary: out.summary, ok: true });
          content = out.data;
          text = `Xabar soat ${act.args.time} ga ${out.data?.chat || act.args.chat} chatiga yuborish uchun rejalashtirildi.`;
        } catch (e) {
          send({ type: 'tool_end', tool: act.name, ok: false, summary: e.message, durationMs: Date.now() - t0 });
          executed.push({ tool: act.name, label: tool?.label || act.name, summary: e.message, ok: false });
          content = { error: e.message }; text = e.message;
        }
      } else {
        send({ type: 'tool_end', tool: act.name, ok: false, summary: 'Foydalanuvchi bekor qildi', durationMs: 0 });
        executed.push({ tool: act.name, label: tool?.label || act.name, summary: 'Foydalanuvchi bekor qildi', ok: false });
        content = { cancelled: true }; text = 'Bekor qilindi.';
      }
      messages.push({ role: 'tool', toolCallId: act.toolCallId || 'confirm', name: act.name, content });
      messages.push({ role: 'assistant', content: text });
      send({ type: 'text', delta: text });
    }
    send({ type: 'done', messages, executed });
    return res.end();
  }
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
        if (out.sources?.length) { factualSources = out.sources; send({ type: 'sources', sources: out.sources }); }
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
  await runTurn(req, res, messages, send, executed, { autoApprove: !!req.body?.approved });
});

module.exports = router;
const estimateTokens = v => Math.ceil(JSON.stringify(v).length / 4); // taxminiy: ~4 belgi/token
module.exports._test = { isPoofText, poofCardDescription, isPoofCheckText, hasExplicitPoofSendText, explicitPoofSendCall, hasPoofScheduleText, explicitPoofScheduleCall, parsePoofScheduleRequest, streamer, signAction, verifyAction, selectTools, trimMessages, compactTool, fallbackModel, callWithRetry, SYSTEM, wantsCode, maxTokensFor, hasPastedFile, routingText, capMiddle, estimateTokens, UPLOAD_TYPES, isFactualText, isCrmText, isCrmListText, paymentMethodQuestion, paymentMethodAnswer, isCrmFollowUp, isCrmContext, crmEntityOf, crmTableAnswer, isTrivialAnswer, localDefinitionAnswer, isEditPaymentText, extractiveAnswer, extractiveAnswerDetailed, cleanAnswer, factualImageQuery, unwrapContinue, factualLangOf, filterFactualImages, officialOgImages, factualImages, dedupeImages, imageKey };
