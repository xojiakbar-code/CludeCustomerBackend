// Telegram user (MTProto) auth via GramJS — phone -> code -> optional 2FA.
// Requires TELEGRAM_API_ID / TELEGRAM_API_HASH env (from my.telegram.org).
// Sessions are returned to caller for encrypted storage; never logged.
function cleanEnv(v) {
  // Env values pasted into Render/Abasthan often carry quotes, backticks,
  // spaces or zero-width chars — strip them before parsing.
  return String(v == null ? '' : v).replace(/[​-‍﻿]/g, '').trim().replace(/^["'`]+|["'`]+$/g, '').trim();
}
function envByNormalizedName(env, names) {
  // Dashboard env names sometimes gain spaces/case differences; match by
  // normalized key (TELEGRAM_API_ID == "telegram api id" == TelegramApiId).
  for (const k of Object.keys(env || {})) {
    const norm = k.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (names.includes(norm) && cleanEnv(env[k])) return { key: k, value: cleanEnv(env[k]) };
  }
  return { key: null, value: '' };
}
function apiConfig(env = process.env) {
  const idEnv = envByNormalizedName(env, ['TELEGRAMAPIID', 'TGAPIID', 'APIID']);
  const hashEnv = envByNormalizedName(env, ['TELEGRAMAPIHASH', 'TGAPIHASH', 'APIHASH']);
  let idRaw = idEnv.value;
  let hashRaw = hashEnv.value;
  // Values swapped in the dashboard: id holds the 32-hex hash and vice versa.
  if (/^[a-f0-9]{32}$/i.test(idRaw.replace(/\s/g, '')) && /^\d+$/.test(hashRaw.replace(/\s/g, ''))) {
    const t = idRaw; idRaw = hashRaw; hashRaw = t;
  }
  const idDigits = idRaw.replace(/\D/g, '');
  const apiId = idDigits ? Number(idDigits) : 0;
  const hashMatch = hashRaw.replace(/\s/g, '').match(/[a-f0-9]{32}/i);
  const apiHash = hashMatch ? hashMatch[0].toLowerCase() : '';
  return {
    apiId, apiHash,
    configured: Number.isInteger(apiId) && apiId > 0 && apiHash.length === 32,
    diag: {
      idKey: idEnv.key, hashKey: hashEnv.key,
      idPresent: !!idRaw, hashPresent: !!hashRaw,
      idDigits: idDigits.length, hashHexLen: apiHash.length,
      hashRawLen: hashRaw.length,
    },
  };
}
function normalizePhone(raw, countryCode) {
  let p = String(raw || '').trim().replace(/[\s()-]/g, '');
  const cc = String(countryCode || '').replace(/\D/g, '');
  if (cc && !p.startsWith('+') && !p.startsWith('00')) {
    let local = p.replace(/\D/g, '').replace(/^0+/, '');
    if (local.startsWith(cc) && local.length > cc.length + 6) local = local.slice(cc.length);
    p = '+' + cc + local;
  } else {
    if (p.startsWith('00')) p = '+' + p.slice(2);
    if (!p.startsWith('+')) p = '+' + p.replace(/\D/g, '');
  }
  return /^\+\d{7,15}$/.test(p) ? p : null;
}
function mapError(e) {
  const m = String((e && (e.errorMessage || e.message)) || e || '');
  if (/FLOOD_WAIT_(\d+)/.test(m)) return { code: 'flood_wait', seconds: Number(m.match(/FLOOD_WAIT_(\d+)/)[1]), message: m };
  if (/PHONE_NUMBER_INVALID|PHONE_NUMBER_BANNED/.test(m)) return { code: 'phone_invalid', message: m };
  if (/PHONE_CODE_INVALID/.test(m)) return { code: 'code_invalid', message: m };
  if (/PHONE_CODE_EXPIRED/.test(m)) return { code: 'code_expired', message: m };
  if (/SESSION_PASSWORD_NEEDED/.test(m)) return { code: 'password_needed', message: m };
  if (/PASSWORD_HASH_INVALID/.test(m)) return { code: 'password_invalid', message: m };
  if (/API_ID_INVALID|API_HASH_INVALID|API_ID_PUBLISHED_FLOOD/.test(m)) return { code: 'api_invalid', message: m };
  if (/PHONE_NUMBER_FLOOD|PHONE_PASSWORD_FLOOD|SEND_CODE_UNAVAILABLE/.test(m)) return { code: 'flood_wait', message: m };
  if (/PHONE_CODE_EMPTY/.test(m)) return { code: 'code_invalid', message: m };
  if (/PEER_INVALID|PEER_ID_INVALID|CHAT_ID_INVALID|CHANNEL_INVALID|USER_ID_INVALID/.test(m)) return { code: 'peer_invalid', message: m };
  if (/CHAT_WRITE_FORBIDDEN|USER_BANNED_IN_CHANNEL|CHAT_ADMIN_REQUIRED/.test(m)) return { code: 'chat_write_forbidden', message: m };
  if (/MESSAGE_TOO_LONG/.test(m)) return { code: 'message_too_long', message: m };
  if (/AUTH_KEY_DUPLICATED/.test(m)) return { code: 'auth_key_duplicated', message: m };
  if (/SESSION_EXPIRED|AUTH_KEY_UNREGISTERED|AUTH_KEY_INVALID|USER_DEACTIVATED/.test(m)) return { code: 'session_expired', message: m };
  if (/SIGN_IN_FAILED|AUTH_RESTART/.test(m)) return { code: 'session_expired', message: m };
  if (/TIMEOUT|NETWORK|CONNECTION|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND/i.test(m)) return { code: 'telegram_unavailable', message: m };
  return { code: 'telegram_error', message: m || 'Telegram error' };
}
function makeClient(sessionString) {
  const { apiId, apiHash, configured } = apiConfig();
  if (!configured) { const e = new Error('TELEGRAM_API_ID/HASH not configured'); e.code = 'api_not_configured'; throw e; }
  const { TelegramClient } = require('telegram');
  const { StringSession } = require('telegram/sessions');
  const client = new TelegramClient(new StringSession(sessionString || ''), apiId, apiHash, {
    connectionRetries: 3, retryDelay: 1000, requestRetries: 2,
    deviceModel: 'CludeCRM', systemVersion: 'CludeCRM Web', appVersion: '1.0',
    langCode: 'en', systemLangCode: 'en', useWSS: false, testServers: false,
  });
  client.setLogLevel('none');
  return { client, apiId, apiHash };
}
async function withClient(sessionString, fn) {
  const { client, apiId, apiHash } = makeClient(sessionString);
  try { await client.connect(); return await fn(client, apiId, apiHash); }
  finally { try { await client.disconnect(); } catch (_) {} }
}
// Pooled client for linked-session reads/media: connecting MTProto per
// avatar/photo (50+ parallel) flooded Telegram and timed out. One warm
// client per session, idle-disconnected after 2 min.
const clientPool = new Map();
async function withPooledClient(sessionString, fn, retried, poolId) {
  // Key by account id, NOT session string: GramJS rotates the saved session
  // string, and keying by it spawned a 2nd pooled client with the same auth
  // key while the 1st was still warm -> AUTH_KEY_DUPLICATED on one host.
  const key = poolId ? 'uid:' + poolId : require('crypto').createHash('sha256').update(String(sessionString)).digest('hex');
  let entry = clientPool.get(key);
  if (!entry) {
    const { client, apiId, apiHash } = makeClient(sessionString);
    entry = { client, apiId, apiHash, ready: null, timer: null, refs: 0, queue: Promise.resolve() };
    entry.ready = client.connect().catch((e) => { clientPool.delete(key); throw e; });
    clientPool.set(key, entry);
  }
  entry.refs++;
  if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
  try {
    await entry.ready;
    // Serialize: parallel getDialogs/getMessages on one client stall each other.
    entry.queue = (entry.queue || Promise.resolve()).catch(() => {});
    let release; const gate = new Promise((r) => { release = r; });
    const prev = entry.queue; entry.queue = prev.then(() => gate);
    await prev;
    try { return await fn(entry.client, entry.apiId, entry.apiHash); } finally { release(); }
  } catch (e) {
    const msg = String((e && (e.errorMessage || e.message)) || e || '');
    if (/CONNECTION|NETWORK|TIMEOUT|AUTH_KEY/i.test(msg)) {
      clientPool.delete(key);
      try { await entry.client.disconnect(); } catch (_) {}
    }
    // AUTH_KEY_DUPLICATED: a stale client on the other host may still be
    // holding the key (pre single-host-pin). Drop ours, wait for theirs
    // to idle out, retry once with a fresh connection.
    if (!retried && /AUTH_KEY_DUPLICATED/.test(msg)) {
      await new Promise((r) => setTimeout(r, 3000));
      return withPooledClient(sessionString, fn, true, poolId);
    }
    throw e;
  } finally {
    entry.refs--;
    if (entry.refs <= 0) {
      entry.timer = setTimeout(async () => { clientPool.delete(key); try { await entry.client.disconnect(); } catch (_) {} }, 120000);
      if (entry.timer.unref) entry.timer.unref();
    }
  }
}
function withTimeout(promise, ms, label) {
  return Promise.race([promise, new Promise((_, rej) => setTimeout(() => { const e = new Error('TIMEOUT ' + label); e.code = 'telegram_unavailable'; rej(e); }, ms))]);
}
async function sendCode(phone) {
  return withClient('', async (client, apiId, apiHash) => {
    const r = await client.sendCode({ apiId, apiHash }, phone);
    return { phoneCodeHash: r.phoneCodeHash, isCodeViaApp: !!r.isCodeViaApp, session: client.session.save() };
  });
}
function accountOf(me, phone) {
  return {
    telegramId: me && me.id != null ? String(me.id) : null,
    username: (me && me.username) || null,
    firstName: (me && me.firstName) || '', lastName: (me && me.lastName) || '',
    phone: phone || (me && me.phone ? '+' + String(me.phone).replace(/\D/g, '') : null),
  };
}
async function signInWithCode({ session, phone, phoneCodeHash, code }) {
  return withClient(session, async (client) => {
    const { Api } = require('telegram');
    try {
      await client.invoke(new Api.auth.SignIn({ phoneNumber: phone, phoneCodeHash, phoneCode: String(code).trim() }));
    } catch (e) {
      if (mapError(e).code === 'password_needed') return { passwordNeeded: true, session: client.session.save() };
      throw e;
    }
    const me = await client.getMe();
    return { passwordNeeded: false, session: client.session.save(), account: accountOf(me, phone) };
  });
}
async function signInWithPassword({ session, phone, password }) {
  return withClient(session, async (client) => {
    const { Api } = require('telegram');
    const { computeCheck } = require('telegram/Password');
    const pwd = await client.invoke(new Api.account.GetPassword());
    const check = await computeCheck(pwd, String(password));
    await client.invoke(new Api.auth.CheckPassword({ password: check }));
    const me = await client.getMe();
    return { session: client.session.save(), account: accountOf(me, phone) };
  });
}
async function logOut(session) {
  if (!session) return;
  try {
    await withClient(session, async (client) => {
      const { Api } = require('telegram');
      await client.invoke(new Api.auth.LogOut());
    });
  } catch (_) { /* local unlink proceeds regardless */ }
}
// Pending/linked MTProto session encryption. Key derived from the Telegram
// API credentials, which are identical on Render and Abasthan — unlike
// TOKEN_ENCRYPTION_KEY, which may differ per host and made a pending session
// created on one LB instance undecryptable on the other.
const crypto = require('crypto');
function sessionKey() { const { apiId, apiHash } = apiConfig(); return crypto.createHash('sha256').update('clude-tg-session:' + apiId + ':' + apiHash).digest(); }
function encryptSession(text) {
  if (!text) return text;
  const iv = crypto.randomBytes(16);
  const c = crypto.createCipheriv('aes-256-gcm', sessionKey(), iv);
  const enc = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return 'tg2:' + iv.toString('hex') + ':' + c.getAuthTag().toString('hex') + ':' + enc.toString('hex');
}
function decryptSession(text) {
  if (!text || typeof text !== 'string' || !text.startsWith('tg2:')) return null;
  try {
    const [, ivHex, tagHex, encHex] = text.split(':');
    const d = crypto.createDecipheriv('aes-256-gcm', sessionKey(), Buffer.from(ivHex, 'hex'));
    d.setAuthTag(Buffer.from(tagHex, 'hex'));
    return Buffer.concat([d.update(Buffer.from(encHex, 'hex')), d.final()]).toString('utf8');
  } catch (_) { return null; }
}
function hashFingerprint() { const { apiHash } = apiConfig(); return apiHash ? crypto.createHash('sha256').update(apiHash).digest('hex').slice(0, 12) : null; }
function keyFingerprint() {
  const k = process.env.TOKEN_ENCRYPTION_KEY || '';
  return k ? crypto.createHash('sha256').update(k).digest('hex').slice(0, 8) : null;
}

// ---- Chats (dialogs / messages / send) via the linked MTProto session ----
// Peer references are returned to the frontend as opaque encrypted tokens
// (they carry accessHash, which must not be exposed or tampered with).
function peerToken(inputEntity) {
  if (!inputEntity) return null;
  const data = { c: inputEntity.className };
  for (const k of ['userId', 'chatId', 'channelId', 'accessHash']) {
    if (inputEntity[k] != null) data[k] = String(inputEntity[k]);
  }
  if (!data.userId && !data.chatId && !data.channelId) return null;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', sessionKey(), iv);
  const enc = Buffer.concat([c.update(JSON.stringify(data), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64url');
}
function peerFromToken(token) {
  try {
    const buf = Buffer.from(String(token || ''), 'base64url');
    if (buf.length < 29) return null;
    const d = crypto.createDecipheriv('aes-256-gcm', sessionKey(), buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    const data = JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8'));
    const { Api, helpers } = require('telegram');
    const big = (v) => helpers.returnBigInt(v);
    if (data.c === 'InputPeerUser' && data.userId) return new Api.InputPeerUser({ userId: big(data.userId), accessHash: big(data.accessHash || '0') });
    if (data.c === 'InputPeerChat' && data.chatId) return new Api.InputPeerChat({ chatId: big(data.chatId) });
    if (data.c === 'InputPeerChannel' && data.channelId) return new Api.InputPeerChannel({ channelId: big(data.channelId), accessHash: big(data.accessHash || '0') });
    if (data.c === 'InputPeerSelf') return new Api.InputPeerSelf();
    return null;
  } catch (_) { return null; }
}
// Signed media tokens for <img>/<video> (no auth header possible there):
// encrypted {uid, peer, msgId, variant, exp}; unguessable, expiring.
function mediaToken(uid, peer, msgId, variant) {
  const data = { uid: String(uid), peer, msgId: msgId || null, variant, exp: Date.now() + 7 * 864e5 };
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', sessionKey(), iv);
  const enc = Buffer.concat([c.update(JSON.stringify(data), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64url');
}
function mediaFromToken(token) {
  try {
    const buf = Buffer.from(String(token || ''), 'base64url');
    if (buf.length < 29) return null;
    const d = crypto.createDecipheriv('aes-256-gcm', sessionKey(), buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    const data = JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8'));
    if (!data.uid || !data.peer || !data.exp || data.exp < Date.now()) return null;
    return data;
  } catch (_) { return null; }
}
function entityTitle(e, dialog) {
  if (dialog && dialog.title) return dialog.title;
  if (dialog && dialog.name) return dialog.name;
  if (!e) return 'Telegram';
  if (e.title) return e.title;
  const n = [e.firstName, e.lastName].filter(Boolean).join(' ');
  return n || (e.username ? '@' + e.username : 'Telegram');
}
function mediaKind(m) {
  if (!m || !m.media) return null;
  const c = m.media.className || '';
  if (c === 'MessageMediaPhoto') return 'photo';
  if (c === 'MessageMediaGeo' || c === 'MessageMediaGeoLive' || c === 'MessageMediaVenue') return 'location';
  if (c === 'MessageMediaContact') return 'contact';
  if (c === 'MessageMediaPoll') return 'poll';
  if (c === 'MessageMediaDice') return 'dice';
  if (c === 'MessageMediaWebPage') return null; // link preview, text carries it
  if (c === 'MessageMediaDocument') {
    const doc = m.media.document;
    const mime = (doc && doc.mimeType) || '';
    const attrs = (doc && doc.attributes) || [];
    if (attrs.some(a => a.className === 'DocumentAttributeSticker')) return 'sticker';
    if (attrs.some(a => a.className === 'DocumentAttributeAudio' && a.voice)) return 'voice';
    if (attrs.some(a => a.className === 'DocumentAttributeAudio')) return 'audio';
    if (mime.startsWith('video/')) return 'video';
    if (mime.startsWith('image/')) return 'photo';
    return 'file';
  }
  return 'media';
}
function messageOf(m, uid, peer) {
  if (!m) return null;
  const text = typeof m.message === 'string' ? m.message : '';
  const kind = mediaKind(m);
  const out = {
    id: m.id, date: m.date ? new Date(m.date * 1000).toISOString() : null,
    text, out: !!m.out, media: kind,
    service: !!m.action,
    senderId: m.senderId != null ? String(m.senderId) : null,
    views: m.views || null,
  };
  if (kind && uid && peer && m.id) {
    const info = { kind };
    const doc = m.media && m.media.document;
    if (doc) {
      info.mime = doc.mimeType || null;
      info.size = doc.size != null ? Number(doc.size) : null;
      for (const a of doc.attributes || []) {
        if (a.className === 'DocumentAttributeFilename') info.fileName = a.fileName;
        if (a.className === 'DocumentAttributeVideo' || a.className === 'DocumentAttributeImageSize') { info.width = a.w || null; info.height = a.h || null; if (a.duration) info.duration = a.duration; }
        if (a.className === 'DocumentAttributeAudio' && a.duration) info.duration = a.duration;
        if (a.className === 'DocumentAttributeSticker') info.alt = a.alt || null;
      }
    }
    const photo = m.media && m.media.photo;
    if (photo && photo.sizes && photo.sizes.length) {
      const sz = photo.sizes[photo.sizes.length - 1];
      info.width = sz.w || null; info.height = sz.h || null; info.mime = 'image/jpeg';
    }
    info.thumbUrl = '/api/telegram-account/media/' + mediaToken(uid, peer, m.id, 'thumb');
    info.url = '/api/telegram-account/media/' + mediaToken(uid, peer, m.id, 'full');
    out.mediaInfo = info;
  }
  return out;
}
async function listDialogs(session, limit, uid) {
  return withPooledClient(session, async (client) => {
    const dialogs = await withTimeout(client.getDialogs({ limit: Math.min(Math.max(limit || 50, 1), 100) }), 25000, 'dialogs');
    const chats = [];
    for (const dlg of dialogs) {
      const e = dlg.entity;
      const token = peerToken(dlg.inputEntity);
      if (!token) continue;
      const isSelf = !!(e && e.self && dlg.isUser);
      chats.push({
        peer: token,
        title: isSelf ? 'Saqlangan xabarlar' : entityTitle(e, dlg),
        username: (e && e.username) || null,
        type: dlg.isChannel ? (e && e.megagroup ? 'group' : 'channel') : (dlg.isGroup ? 'group' : 'user'),
        isSelf, pinned: !!dlg.pinned, archived: !!dlg.archived,
        unread: dlg.unreadCount || 0,
        online: !!(e && e.status && e.status.className === 'UserStatusOnline'),
        verified: !!(e && e.verified), bot: !!(e && e.bot),
        avatarUrl: (uid && e && e.photo) ? '/api/telegram-account/media/' + mediaToken(uid, token, null, 'avatar') : null,
        last: messageOf(dlg.message),
        date: dlg.date ? new Date(dlg.date * 1000).toISOString() : null,
      });
    }
    return { chats, session: client.session.save() };
  }, false, uid);
}
async function getChatMessages(session, token, limit, uid, opts = {}) {
  const peer = peerFromToken(token);
  if (!peer) { const e = new Error('PEER_INVALID'); e.code = 'peer_invalid'; throw e; }
  return withPooledClient(session, async (client) => {
    const msgs = await withTimeout(client.getMessages(peer, { limit: Math.min(Math.max(limit || 50, 1), 100) }), 25000, 'messages');
    const list = [...msgs].map(m => messageOf(m, uid, token)).filter(Boolean).reverse();
    // Resolve sender names for group chats (unique ids, best effort).
    const ids = [...new Set(list.filter(m => !m.out && m.senderId).map(m => m.senderId))].slice(0, 30);
    if (ids.length > 1) {
      const names = {};
      await Promise.all(ids.map(async (id) => {
        try { const e = await client.getEntity(require('telegram').helpers.returnBigInt(id)); names[id] = entityTitle(e); } catch (_) {}
      }));
      for (const m of list) if (m.senderId && names[m.senderId]) m.senderName = names[m.senderId];
    }
    if (opts.markRead !== false) client.markAsRead(peer).catch(() => {});
    return { messages: list, session: client.session.save() };
  }, false, uid);
}
async function sendChatMessage(session, token, text, uid) {
  const peer = peerFromToken(token);
  if (!peer) { const e = new Error('PEER_INVALID'); e.code = 'peer_invalid'; throw e; }
  return withPooledClient(session, async (client) => {
    const sent = await client.sendMessage(peer, { message: String(text) });
    return { message: messageOf(sent, uid, token), session: client.session.save() };
  }, false, uid);
}

const mediaCache = new Map(); // key -> {buf, mime, at}; bounded below
let mediaCacheBytes = 0;
const mediaInflight = new Map(); // dedupe identical parallel requests
let dlActive = 0; const dlQueue = [];
function dlSlot() {
  return new Promise((resolve) => {
    const run = () => { dlActive++; resolve(() => { dlActive--; const n = dlQueue.shift(); if (n) n(); }); };
    if (dlActive < 8) run(); else dlQueue.push(run);
  });
}
function pickThumb(sizes, targetW) {
  const list = (sizes || []).filter((x) => x && (x.w || x.type));
  if (!list.length) return null;
  const withW = list.filter((x) => x.w).sort((a, b) => a.w - b.w);
  if (withW.length) return withW.find((x) => x.w >= targetW) || withW[withW.length - 1];
  return list.find((x) => x.type === 'm') || list[0];
}
async function downloadMedia(session, data) {
  const peer = peerFromToken(data.peer);
  if (!peer) { const e = new Error('PEER_INVALID'); e.code = 'peer_invalid'; throw e; }
  const key = data.variant + ':' + JSON.stringify(peer.toJSON ? peer.toJSON() : peer) + ':' + (data.msgId || '');
  const hit = mediaCache.get(key);
  if (hit) { hit.at = Date.now(); return { ...hit, session: null, cached: true }; }
  if (mediaInflight.has(key)) return mediaInflight.get(key);
  const job = (async () => {
    const release = await dlSlot();
    try {
      return await withPooledClient(session, async (client) => {
        let buf = null, mime = 'application/octet-stream', fileName = null;
        if (data.variant === 'avatar') {
          buf = await withTimeout(client.downloadProfilePhoto(peer, { isBig: false }), 20000, 'avatar');
          mime = 'image/jpeg';
        } else {
          const msgs = await withTimeout(client.getMessages(peer, { ids: [Number(data.msgId)] }), 20000, 'media-msg');
          const m = msgs && msgs[0];
          if (!m || !m.media) { const e = new Error('PEER_INVALID'); e.code = 'peer_invalid'; throw e; }
          const kind = mediaKind(m);
          const doc = m.media.document;
          if (doc) { mime = doc.mimeType || mime; for (const a of doc.attributes || []) if (a.className === 'DocumentAttributeFilename') fileName = a.fileName; }
          if (kind === 'photo' && !doc) mime = 'image/jpeg';
          if (kind === 'voice') mime = 'audio/ogg';
          if (data.variant === 'thumb') {
            // Proper ~320px thumb (thumb:99 was out of range -> full download).
            const sizes = (m.media.photo && m.media.photo.sizes) || (doc && doc.thumbs) || [];
            const th = pickThumb(sizes, 320);
            buf = th ? await withTimeout(client.downloadMedia(m, { thumb: th }), 20000, 'thumb').catch(() => null) : null;
            if (!buf && kind === 'photo') { const th2 = pickThumb(sizes, 800); buf = th2 ? await client.downloadMedia(m, { thumb: th2 }).catch(() => null) : null; }
            if (buf) mime = 'image/jpeg';
          } else if (kind === 'photo' && !doc) {
            const th = pickThumb(m.media.photo && m.media.photo.sizes, 1280);
            buf = th ? await withTimeout(client.downloadMedia(m, { thumb: th }), 30000, 'photo') : await client.downloadMedia(m, {});
            mime = 'image/jpeg';
          } else {
            buf = await withTimeout(client.downloadMedia(m, {}), 60000, 'media');
          }
        }
        if (!buf || !buf.length) { const e = new Error('MEDIA_EMPTY'); e.code = 'peer_invalid'; throw e; }
        buf = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
        if (buf.length <= 25 * 1024 * 1024) {
          const prev = mediaCache.get(key); if (prev) mediaCacheBytes -= prev.buf.length;
          mediaCache.set(key, { buf, mime, fileName, at: Date.now() });
          mediaCacheBytes += buf.length;
          while ((mediaCacheBytes > 160 * 1024 * 1024 || mediaCache.size > 500) && mediaCache.size) {
            let oldestK = null, oldestAt = Infinity;
            for (const [k, v] of mediaCache) if (v.at < oldestAt) { oldestAt = v.at; oldestK = k; }
            mediaCacheBytes -= mediaCache.get(oldestK).buf.length; mediaCache.delete(oldestK);
          }
        }
        return { buf, mime, fileName, session: null, cached: false };
      }, false, data.uid);
    } finally { release(); mediaInflight.delete(key); }
  })();
  mediaInflight.set(key, job);
  return job;
}
module.exports = { downloadMedia, mediaToken, mediaFromToken, listDialogs, getChatMessages, sendChatMessage, peerToken, peerFromToken,  apiConfig, normalizePhone, mapError, sendCode, signInWithCode, signInWithPassword, logOut, accountOf, encryptSession, decryptSession, keyFingerprint, hashFingerprint };
