// Telegram account linking: MTProto user auth (phone -> code -> 2FA) via GramJS.
// Legacy bot deep-link kept at /link-code. Sessions stored AES-256-GCM encrypted
// in telegramsettings.ownerTelegramMtproto.sessionEnc; never returned to frontend.
// STRUCTURE: requires + router FIRST, helpers next, routes after helpers,
// module.exports last. Never insert a route above this header (TDZ crash:
// "Cannot access 'router' before initialization" took both backends down twice).
const ex = require('express'); const router = ex.Router(); const crypto = require('crypto');
const { supabase } = require('../config/supabase'); const { authAdminCustomer } = require('../middleware/auth');
const { decryptToken } = require('../utils/tokenHelpers'); const telegramBot = require('../telegram-bot');
const { encrypt, decrypt } = require('../config/crypto');
const tg = require('../services/telegramUserAuth');
const tgPrimary = require('../utils/telegramPrimary');
const tgCache = new Map(); const tgInflight = new Map();
const pick = (o, ...n) => { for (const k of n) if (o && o[k] != null) return o[k]; };
async function getAdmin(id) { const { data } = await supabase.from('admincustomers').select('*').eq('id', String(id)).maybeSingle(); let s = pick(data, 'telegramsettings', 'telegramSettings') || {}; if (typeof s === 'string') { try { s = JSON.parse(s) || {}; } catch { s = {}; } } return { admin: data, s }; }
async function save(id, s) { const { error } = await supabase.from('admincustomers').update({ telegramsettings: s, updatedat: new Date().toISOString() }).eq('id', String(id)); if (error) throw error; }
// Fresh re-read + merge one key, so parallel settings writes are not clobbered.
async function saveKey(id, key, value) {
  for (let i = 0; i < 3; i++) {
    const { s } = await getAdmin(id);
    if (value == null) delete s[key]; else s[key] = value;
    await save(id, s);
    const { s: back } = await getAdmin(id);
    const ok = value == null ? back[key] == null : JSON.stringify(back[key]) === JSON.stringify(value);
    if (ok) return back;
  }
  const { s } = await getAdmin(id); return s;
}
function maskPhone(p) { const d = String(p || '').replace(/\D/g, ''); return d.length > 4 ? '+' + d.slice(0, 3) + '•••' + d.slice(-2) : null; }
function status(s) {
  const m = s.ownerTelegramMtproto || null; const o = s.ownerTelegram || null;
  const acc = m || o;
  const pend = s.ownerTelegramPending;
  return {
    configured: tg.apiConfig().configured, apiConfigured: tg.apiConfig().configured,
    // api_id is not a secret; exposing it lets us spot Render/Abasthan env mismatch via the LB.
    apiId: tg.apiConfig().configured ? tg.apiConfig().apiId : null,
    botConfigured: !!s.botToken, botUsername: s.botUsername || (s.botToken ? 'cludecrm_bot' : null),
    linked: !!(m && m.sessionEnc) || !!o, method: m && m.sessionEnc ? 'mtproto' : (o ? 'bot' : null),
    account: acc ? { telegramId: acc.telegramId, username: acc.username || null, firstName: acc.firstName || '', lastName: acc.lastName || '', phone: maskPhone(acc.phone), linkedAt: acc.linkedAt } : null,
    pendingStage: pend && new Date(pend.expiresAt) > new Date() ? pend.stage : null,
    pending: !!(s.ownerTelegramLink && new Date(s.ownerTelegramLink.expiresAt) > new Date()),
  };
}
function fail(res, e, stage) {
  const m = tg.mapError(e);
  // Exact reason for the UI (Telegram error names are not secrets) + server log.
  const detail = String((e && (e.errorMessage || e.message)) || '').slice(0, 120) || m.code;
  console.error('[telegram-account]', stage || '', m.code, detail);
  const http = m.code === 'flood_wait' ? 429 : 400;
  return res.status(http).json({ success: false, code: m.code, detail, seconds: m.seconds || undefined, message: m.code });
}
// Session decrypt: new tg2 format (api-derived key, same on both hosts),
// legacy TOKEN_ENCRYPTION_KEY format as fallback.
function decSession(enc) { return tg.decryptSession(enc) || decrypt(enc); }
function sessionLost(res) {
  return res.status(400).json({ success: false, code: 'session_expired', detail: 'pending session undecryptable on this instance', message: 'session_expired' });
}
function notConfigured(res) {
  return res.status(400).json({ success: false, code: 'api_not_configured', message: 'TELEGRAM_API_ID va TELEGRAM_API_HASH serverda sozlanmagan' });
}
// Single-host pin (AUTH_KEY_DUPLICATED fix): only the primary instance
// (Render) may open the MTProto session. Any other instance (Abasthan,
// reached via the LB) proxies the whole request to Render instead of
// connecting to Telegram with the same auth key from a second IP.
router.use(async (req, res, next) => {
  if (req.path === '/diag') return next();
  if (tgPrimary.isPrimaryRequest(req)) return next();
  if (req.headers['x-tg-proxied']) {
    return res.status(503).json({ success: false, code: 'server_unavailable', message: 'server_unavailable' });
  }
  try {
    const url = tgPrimary.primaryUrl() + '/api/telegram-account' + req.url;
    const headers = { 'x-tg-proxied': '1' };
    if (req.headers.authorization) headers.authorization = req.headers.authorization;
    if (req.headers['content-type']) headers['content-type'] = req.headers['content-type'];
    if (req.headers.range) headers.range = req.headers.range;
    const hasBody = !['GET', 'HEAD'].includes(req.method) && req.body && Object.keys(req.body).length;
    const r = await fetch(url, {
      method: req.method, headers,
      body: hasBody ? JSON.stringify(req.body) : undefined,
      signal: AbortSignal.timeout(55000),
    });
    const buf = Buffer.from(await r.arrayBuffer());
    res.status(r.status);
    const ct = r.headers.get('content-type'); if (ct) res.set('Content-Type', ct);
    const cr = r.headers.get('content-range'); if (cr) res.set('Content-Range', cr);
    res.set('X-Tg-Proxied', '1');
    return res.end(buf);
  } catch (e) {
    console.error('[telegram-account] proxy to primary failed', e && e.message);
    return res.status(503).json({ success: false, code: 'server_unavailable', message: 'server_unavailable' });
  }
});
// Public diagnostic (no secrets): lets us verify each backend instance
// (Render / Abasthan / LB) actually sees the Telegram API env vars.
router.get('/diag', (req, res) => {
  const c = tg.apiConfig();
  res.json({ success: true, version: 'tg-poof-audit3-20261218', configured: c.configured, apiId: c.configured ? c.apiId : null, encKeyFp: tg.keyFingerprint(), hashFp: tg.hashFingerprint(), primary: tgPrimary.isPrimaryRequest(req), hostKind: tgPrimary.hostKind(), ...c.diag });
});
router.get('/', authAdminCustomer, async (req, res) => { try { const { s } = await getAdmin(req.userId); res.json({ success: true, ...status(s) }); } catch (e) { res.status(500).json({ success: false, message: e.message }); } });

// Step 1: phone -> Telegram sends login code to the user's Telegram app/SMS.
router.post('/phone', authAdminCustomer, async (req, res) => {
  try {
    if (!tg.apiConfig().configured) return notConfigured(res);
    const phone = tg.normalizePhone(req.body && req.body.phone, req.body && req.body.countryCode);
    if (!phone) return res.status(400).json({ success: false, code: 'phone_invalid', message: 'phone_invalid' });
    const r = await tg.sendCode(phone);
    await saveKey(req.userId, 'ownerTelegramPending', {
      stage: 'code', phone, phoneCodeHash: r.phoneCodeHash,
      sessionEnc: tg.encryptSession(r.session), attempts: 0,
      expiresAt: new Date(Date.now() + 10 * 60e3).toISOString(),
    });
    res.json({ success: true, stage: 'code', isCodeViaApp: r.isCodeViaApp, phone: maskPhone(phone) });
  } catch (e) { if (e.code === 'api_not_configured') return notConfigured(res); fail(res, e, 'phone'); }
});

async function finishLink(req, res, session, account) {
  const linkedAt = new Date().toISOString();
  const { s } = await getAdmin(req.userId);
  s.ownerTelegramMtproto = { sessionEnc: tg.encryptSession(session), ...account, linkedAt };
  s.ownerTelegram = { telegramId: account.telegramId, username: account.username, firstName: account.firstName, lastName: account.lastName, linkedAt };
  delete s.ownerTelegramPending; delete s.ownerTelegramLink;
  try { require('../services/poofChats').clearCache(req.userId); } catch (_) {}
  await save(req.userId, s);
  res.json({ success: true, linked: true, method: 'mtproto', account: { ...account, phone: maskPhone(account.phone), linkedAt } });
}
function pendingOf(s, stage) {
  const p = s.ownerTelegramPending;
  if (!p || p.stage !== stage || new Date(p.expiresAt) <= new Date()) return null;
  return p;
}
// Step 2: login code (may require 2FA password next).
router.post('/code', authAdminCustomer, async (req, res) => {
  try {
    if (!tg.apiConfig().configured) return notConfigured(res);
    const code = String((req.body && req.body.code) || '').replace(/\D/g, '');
    if (!/^\d{5,6}$/.test(code)) return res.status(400).json({ success: false, code: 'code_invalid', message: 'code_invalid' });
    const { s } = await getAdmin(req.userId); const p = pendingOf(s, 'code');
    if (!p) {
      // Idempotent retry: a previous attempt may have succeeded while its
      // response was lost (LB instance down) — report the real state.
      if (s.ownerTelegramMtproto && s.ownerTelegramMtproto.sessionEnc) return res.json({ success: true, linked: true, method: 'mtproto' });
      const pp = pendingOf(s, 'password');
      if (pp) return res.json({ success: true, stage: 'password', passwordNeeded: true });
      return res.status(400).json({ success: false, code: 'code_expired', message: 'code_expired' });
    }
    const sess = decSession(p.sessionEnc);
    if (!sess) { await saveKey(req.userId, 'ownerTelegramPending', null); return sessionLost(res); }
    if ((p.attempts || 0) >= 5) { await saveKey(req.userId, 'ownerTelegramPending', null); return res.status(429).json({ success: false, code: 'too_many_attempts', message: 'too_many_attempts' }); }
    let r;
    try {
      r = await tg.signInWithCode({ session: sess, phone: p.phone, phoneCodeHash: p.phoneCodeHash, code });
    } catch (e) {
      p.attempts = (p.attempts || 0) + 1; await saveKey(req.userId, 'ownerTelegramPending', p);
      return fail(res, e, 'code');
    }
    if (r.passwordNeeded) {
      await saveKey(req.userId, 'ownerTelegramPending', { ...p, stage: 'password', sessionEnc: tg.encryptSession(r.session), attempts: 0, expiresAt: new Date(Date.now() + 10 * 60e3).toISOString() });
      return res.json({ success: true, stage: 'password', passwordNeeded: true });
    }
    await finishLink(req, res, r.session, r.account);
  } catch (e) { fail(res, e, 'code'); }
});
// Step 3 (only if 2FA enabled): cloud password.
router.post('/password', authAdminCustomer, async (req, res) => {
  try {
    if (!tg.apiConfig().configured) return notConfigured(res);
    const password = String((req.body && req.body.password) || '');
    if (!password) return res.status(400).json({ success: false, code: 'password_invalid', message: 'password_invalid' });
    const { s } = await getAdmin(req.userId); const p = pendingOf(s, 'password');
    if (!p) {
      if (s.ownerTelegramMtproto && s.ownerTelegramMtproto.sessionEnc) return res.json({ success: true, linked: true, method: 'mtproto' });
      return res.status(400).json({ success: false, code: 'code_expired', message: 'code_expired' });
    }
    const sess = decSession(p.sessionEnc);
    if (!sess) { await saveKey(req.userId, 'ownerTelegramPending', null); return sessionLost(res); }
    if ((p.attempts || 0) >= 5) { await saveKey(req.userId, 'ownerTelegramPending', null); return res.status(429).json({ success: false, code: 'too_many_attempts', message: 'too_many_attempts' }); }
    let r;
    try {
      r = await tg.signInWithPassword({ session: sess, phone: p.phone, password });
    } catch (e) {
      p.attempts = (p.attempts || 0) + 1; await saveKey(req.userId, 'ownerTelegramPending', p);
      return fail(res, e, 'password');
    }
    await finishLink(req, res, r.session, r.account);
  } catch (e) { fail(res, e, 'password'); }
});

router.delete('/', authAdminCustomer, async (req, res) => {
  try {
    const { s } = await getAdmin(req.userId);
    const enc = s.ownerTelegramMtproto && s.ownerTelegramMtproto.sessionEnc;
    if (enc && tg.apiConfig().configured) { try { await tg.logOut(decSession(enc)); } catch (_) {} }
    delete s.ownerTelegram; delete s.ownerTelegramLink; delete s.ownerTelegramMtproto; delete s.ownerTelegramPending;
    try { require('../services/poofChats').clearCache(req.userId); } catch (_) {}
    for (const k of [...tgCache.keys()]) if (k.includes(':' + req.userId)) tgCache.delete(k);
    await save(req.userId, s); res.json({ success: true, linked: false });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});


// Internal: Luna Poof tools proxy here from non-primary instances.
router.post('/internal/poof', async (req, res) => {
  try {
    const poof = require('../services/poofChats');
    if (!poof.checkInternalSecret(req.headers['x-poof-internal'])) return res.status(403).json({ success: false, message: 'forbidden' });
    const { uid, action, args } = req.body || {};
    if (!uid || !action) return res.status(400).json({ success: false, message: 'uid/action kerak' });
    const result = await poof.runLocal(uid, action, args || {});
    res.json({ success: true, result });
  } catch (e) { res.status(400).json({ success: false, message: e.message }); }
});

// Internal: wake primary + run due scheduled Poof messages now.
router.post('/internal/poof-tick', async (req, res) => {
  try {
    const poof = require('../services/poofChats');
    if (!poof.checkInternalSecret(req.headers['x-poof-internal'])) return res.status(403).json({ success: false, message: 'forbidden' });
    const r = await require('../services/poofSchedule').tick();
    res.json({ success: true, ...r });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// ---- Chats via linked MTProto session ----
async function linkedSession(req, res) {
  if (!tg.apiConfig().configured) { notConfigured(res); return null; }
  const { s } = await getAdmin(req.userId);
  const enc = s.ownerTelegramMtproto && s.ownerTelegramMtproto.sessionEnc;
  if (!enc) { res.status(400).json({ success: false, code: 'not_linked', message: 'not_linked' }); return null; }
  const sess = decSession(enc);
  if (!sess) { res.status(400).json({ success: false, code: 'session_expired', message: 'session_expired' }); return null; }
  return { s, sess };
}
async function persistSession(req, s, oldSess, newSess) {
  // GramJS may rotate DC/auth data; keep the stored session current.
  if (!newSess || newSess === oldSess) return;
  try {
    const cur = { ...(s.ownerTelegramMtproto || {}), sessionEnc: tg.encryptSession(newSess) };
    await saveKey(req.userId, 'ownerTelegramMtproto', cur);
  } catch (_) {}
}

// Server cache (stale-while-revalidate): chats/messages return instantly
// from memory, refresh in background. First-ever load still waits for MTProto.
function cached(key, ttl, loader) {
  const hit = tgCache.get(key);
  const refresh = () => {
    if (tgInflight.has(key)) return tgInflight.get(key);
    const job = loader().then((v) => { tgCache.set(key, { v, at: Date.now() }); return v; })
      .finally(() => tgInflight.delete(key));
    tgInflight.set(key, job); return job;
  };
  if (hit) { if (Date.now() - hit.at > ttl) refresh().catch(() => {}); return Promise.resolve({ ...hit.v, cached: true, cachedAt: hit.at }); }
  return refresh();
}
router.get('/chats', authAdminCustomer, async (req, res) => {
  try {
    const ctx = await linkedSession(req, res); if (!ctx) return;
    const r = await cached('chats:' + req.userId, 20000, async () => {
      const x = await tg.listDialogs(ctx.sess, Number(req.query.limit) || 50, req.userId);
      await persistSession(req, ctx.s, ctx.sess, x.session); return { chats: x.chats };
    });
    res.json({ success: true, chats: r.chats, cached: !!r.cached, cachedAt: r.cachedAt || Date.now() });
  } catch (e) { fail(res, e, 'chats'); }
});
router.get('/chats/:peer/messages', authAdminCustomer, async (req, res) => {
  try {
    const ctx = await linkedSession(req, res); if (!ctx) return;
    const r = await cached('msgs:' + req.userId + ':' + req.params.peer, 10000, async () => {
      const x = await tg.getChatMessages(ctx.sess, req.params.peer, Number(req.query.limit) || 50, req.userId);
      await persistSession(req, ctx.s, ctx.sess, x.session); return { messages: x.messages };
    });
    res.json({ success: true, messages: r.messages, cached: !!r.cached, cachedAt: r.cachedAt || Date.now() });
  } catch (e) { fail(res, e, 'messages'); }
});
router.post('/chats/:peer/messages', authAdminCustomer, async (req, res) => {
  try {
    const text = String((req.body && req.body.text) || '').trim();
    if (!text) return res.status(400).json({ success: false, code: 'message_empty', message: 'message_empty' });
    if (text.length > 4096) return res.status(400).json({ success: false, code: 'message_too_long', message: 'message_too_long' });
    const ctx = await linkedSession(req, res); if (!ctx) return;
    const r = await tg.sendChatMessage(ctx.sess, req.params.peer, text, req.userId);
    tgCache.delete('chats:' + req.userId); tgCache.delete('msgs:' + req.userId + ':' + req.params.peer);
    await persistSession(req, ctx.s, ctx.sess, r.session);
    res.json({ success: true, message: r.message });
  } catch (e) { fail(res, e, 'send'); }
});

const mediaSessCache = new Map();
// Media/avatar proxy: signed expiring token (img/video tags send no auth header).
router.get('/media/:token', async (req, res) => {
  try {
    const data = tg.mediaFromToken(req.params.token);
    if (!data) return res.status(404).json({ success: false, code: 'peer_invalid', message: 'peer_invalid' });
    // Session lookup cached 60s: DB hit + write per avatar/photo was the bottleneck.
    let sess = mediaSessCache.get(data.uid);
    if (!sess || sess.exp < Date.now()) {
      const { s } = await getAdmin(data.uid);
      const enc = s.ownerTelegramMtproto && s.ownerTelegramMtproto.sessionEnc;
      if (!enc) return res.status(404).json({ success: false, code: 'not_linked', message: 'not_linked' });
      const dec = decSession(enc);
      if (!dec) return res.status(404).json({ success: false, code: 'session_expired', message: 'session_expired' });
      sess = { sess: dec, exp: Date.now() + 60000 };
      mediaSessCache.set(data.uid, sess);
    }
    const r = await tg.downloadMedia(sess.sess, data);
    const total = r.buf.length;
    res.set('Content-Type', r.mime || 'application/octet-stream');
    res.set('Cache-Control', 'private, max-age=604800, immutable');
    const etag = '"' + total + '-' + (r.buf[0]||0) + (r.buf[total-1]||0) + '"'; res.set('ETag', etag); if (req.headers['if-none-match'] === etag) return res.status(304).end();
    res.set('Accept-Ranges', 'bytes');
    if (r.fileName) res.set('Content-Disposition', 'inline; filename="' + String(r.fileName).replace(/["\\]/g, '') + '"');
    const range = req.headers.range && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (range) {
      let start = range[1] === '' ? Math.max(0, total - Number(range[2] || 0)) : Number(range[1]);
      let end = range[1] === '' ? total - 1 : (range[2] === '' ? total - 1 : Math.min(Number(range[2]), total - 1));
      if (start > end || start >= total) { res.set('Content-Range', 'bytes */' + total); return res.status(416).end(); }
      res.status(206); res.set('Content-Range', 'bytes ' + start + '-' + end + '/' + total);
      res.set('Content-Length', String(end - start + 1));
      return res.end(r.buf.subarray(start, end + 1));
    }
    res.set('Content-Length', String(total));
    return res.end(r.buf);
  } catch (e) { console.error('[telegram-account] media', e && e.message); if (!res.headersSent) res.status(404).json({ success: false, code: 'peer_invalid', message: 'peer_invalid' }); }
});

// Legacy bot deep-link (kept; panel now uses phone/code above).
router.post('/link-code', authAdminCustomer, async (req, res) => { try { const { admin, s } = await getAdmin(req.userId); if (!admin) return res.status(404).json({ success: false, message: 'Foydalanuvchi topilmadi' }); const token = s.botToken ? decryptToken(s.botToken) : null; if (!token) return res.status(400).json({ success: false, code: 'bot_not_configured', message: 'Asosiy Telegram bot hali ulanmagan' }); const code = crypto.randomBytes(18).toString('base64url'); s.ownerTelegramLink = { hash: crypto.createHash('sha256').update(code).digest('hex'), expiresAt: new Date(Date.now() + 10 * 60e3).toISOString() }; await save(req.userId, s); try { await telegramBot.setupWebhookForBot(token, 'https://cloud-api-lb.xojiakbarxasanboyev28.workers.dev'); } catch (e) {} const bot = s.botUsername || 'cludecrm_bot'; res.json({ success: true, deepLink: `https://t.me/${bot}?start=link_${code}`, expiresInSeconds: 600, botUsername: bot }); } catch (e) { res.status(500).json({ success: false, message: e.message }); } });

module.exports = router;
