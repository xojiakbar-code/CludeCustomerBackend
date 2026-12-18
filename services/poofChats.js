// Poof chats for Luna: list / read / send via the owner's linked MTProto
// session. Only the primary host (Render) may open the session
// (AUTH_KEY_DUPLICATED); other instances proxy to it over an internal
// endpoint authenticated by a secret derived from the Telegram API keys.
const crypto = require('crypto');
const { supabase } = require('../config/supabase');
const { decrypt } = require('../config/crypto');
const tg = require('./telegramUserAuth');
const tgPrimary = require('../utils/telegramPrimary');

const pick = (o, ...n) => { for (const k of n) if (o && o[k] != null) return o[k]; };
const norm = s => String(s || '').toLowerCase().replace(/[’‘`ʻʼ]/g, "'").replace(/^@/, '').trim();
const MEDIA_UZ = { photo: '[Rasm]', video: '[Video]', voice: '[Ovozli xabar]', audio: '[Audio]', sticker: '[Stiker]', file: '[Fayl]', location: '[Joylashuv]', contact: '[Kontakt]', poll: "[So'rovnoma]", dice: '[Zar]', media: '[Media]' };
const lastText = m => {
  if (!m) return '';
  const t = String(m.text || '').replace(/\s+/g, ' ').trim();
  return (t || MEDIA_UZ[m.media] || (m.service ? '[Xizmat xabari]' : '')).slice(0, 140);
};

function internalSecret() {
  const { apiId, apiHash } = tg.apiConfig();
  return crypto.createHash('sha256').update('clude-poof-internal:' + apiId + ':' + apiHash).digest('hex');
}
function checkInternalSecret(given) {
  const exp = internalSecret();
  return !!given && given.length === exp.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(exp));
}

async function loadSettings(userId) {
  const { data } = await supabase.from('admincustomers').select('*').eq('id', String(userId)).maybeSingle();
  let s = pick(data, 'telegramsettings', 'telegramSettings') || {};
  if (typeof s === 'string') { try { s = JSON.parse(s) || {}; } catch { s = {}; } }
  return s;
}
async function linkedSession(userId) {
  if (!tg.apiConfig().configured) throw new Error("Poof serverda sozlanmagan (API kalitlari yo'q)");
  const s = await loadSettings(userId);
  const enc = s.ownerTelegramMtproto && s.ownerTelegramMtproto.sessionEnc;
  if (!enc) throw new Error("Poof akkaunt bog'lanmagan. Avval Poof panelida telefon raqam bilan akkauntingizni bog'lang.");
  const sess = tg.decryptSession(enc) || decrypt(enc);
  if (!sess) throw new Error("Poof sessiyasi tugagan. Poof panelida qaytadan bog'lang.");
  return { s, sess };
}
async function persistSession(userId, s, oldSess, newSess) {
  if (!newSess || newSess === oldSess) return;
  try {
    const fresh = await loadSettings(userId);
    fresh.ownerTelegramMtproto = { ...(fresh.ownerTelegramMtproto || s.ownerTelegramMtproto || {}), sessionEnc: tg.encryptSession(newSess) };
    await supabase.from('admincustomers').update({ telegramsettings: fresh, updatedat: new Date().toISOString() }).eq('id', String(userId));
  } catch (_) {}
}

// Chat list cache (peer tokens stay server-side, never given to the model)
const chatsCache = new Map(); // uid -> {at, chats}
async function fetchChats(userId) {
  const hit = chatsCache.get(String(userId));
  if (hit && Date.now() - hit.at < 20000) return hit.chats;
  const { s, sess } = await linkedSession(userId);
  const x = await tg.listDialogs(sess, 100, userId);
  await persistSession(userId, s, sess, x.session);
  chatsCache.set(String(userId), { at: Date.now(), chats: x.chats });
  return x.chats;
}
function matchChat(chats, query) {
  const q = norm(query);
  if (!q) return null;
  const exact = chats.filter(c => norm(c.title) === q || norm(c.username) === q);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return { ambiguous: exact };
  const starts = chats.filter(c => norm(c.title).startsWith(q) || norm(c.username).startsWith(q));
  if (starts.length === 1) return starts[0];
  const sub = chats.filter(c => norm(c.title).includes(q) || norm(c.username).includes(q));
  if (sub.length === 1) return sub[0];
  if (sub.length > 1) return { ambiguous: sub };
  return null;
}
async function resolveChat(userId, query) {
  const chats = await fetchChats(userId);
  const m = matchChat(chats, query);
  if (!m) throw new Error(`Poofda "${query}" chat topilmadi. Chatlar ro'yxatini so'rab aniq nomini ayting.`);
  if (m.ambiguous) throw new Error(`"${query}" ga bir nechta chat mos keldi: ${m.ambiguous.slice(0, 6).map(c => c.title).join(', ')}. Qaysi biri ekanini aniq ayting.`);
  return m;
}
const briefChat = c => ({
  nom: c.title, username: c.username ? '@' + c.username : undefined, tur: c.type,
  oqilmagan: c.unread || 0, pinned: !!c.pinned, online: !!c.online, bot: !!c.bot,
  oxirgiXabar: (c.last && c.last.out ? 'Siz: ' : '') + lastText(c.last), sana: c.date,
});

async function listChatsLocal(userId, a = {}) {
  const chats = await fetchChats(userId);
  const q = norm(a.query);
  const rows = (q ? chats.filter(c => norm(c.title).includes(q) || norm(c.username).includes(q)) : chats)
    .slice(0, Math.max(1, Math.min(50, Number(a.limit) || 30)));
  return { data: { jami: chats.length, chatlar: rows.map(briefChat) }, summary: `Poof: ${rows.length} ta chat` };
}
async function readMessagesLocal(userId, a = {}) {
  const chat = await resolveChat(userId, a.chat);
  const { s, sess } = await linkedSession(userId);
  const limit = Math.max(1, Math.min(50, Number(a.limit) || 20));
  const x = await tg.getChatMessages(sess, chat.peer, limit, userId);
  await persistSession(userId, s, sess, x.session);
  const messages = x.messages.map(m => ({
    kimdan: m.out ? 'Siz' : (m.senderName || chat.title),
    matn: String(m.text || '').slice(0, 600) || MEDIA_UZ[m.media] || (m.service ? '[Xizmat xabari]' : ''),
    media: m.media || undefined, sana: m.date,
  }));
  return { data: { chat: chat.title, xabarlar: messages }, summary: `Poof "${chat.title}": ${messages.length} ta xabar o'qildi` };
}
async function sendMessageLocal(userId, a = {}) {
  const text = String(a.text || '').trim();
  if (!text) throw new Error('Xabar matni bo\'sh');
  if (text.length > 4096) throw new Error('Xabar juda uzun (maks 4096 belgi)');
  const chat = await resolveChat(userId, a.chat);
  const { s, sess } = await linkedSession(userId);
  const r = await tg.sendChatMessage(sess, chat.peer, text, userId);
  await persistSession(userId, s, sess, r.session);
  chatsCache.delete(String(userId));
  return { data: { chat: chat.title, yuborildi: true, matn: text.slice(0, 300) }, summary: `Poof "${chat.title}" ga xabar yuborildi` };
}

const scheduleLocal = (userId, a) => require('./poofSchedule').create(userId, a, resolveChat);
const LOCAL = { list: listChatsLocal, read: readMessagesLocal, send: sendMessageLocal, schedule: scheduleLocal };
async function runLocal(userId, action, args) {
  if (!LOCAL[action]) throw new Error('Noma\'lum Poof amali');
  return LOCAL[action](userId, args || {});
}
// Entry point for Luna tools: proxy to primary host when needed.
async function run(userId, action, args) {
  if (tgPrimary.isPrimaryHost()) return runLocal(userId, action, args);
  let r;
  try {
    r = await fetch(tgPrimary.primaryUrl() + '/api/telegram-account/internal/poof', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-poof-internal': internalSecret() },
      body: JSON.stringify({ uid: String(userId), action, args: args || {} }),
      signal: AbortSignal.timeout(50000),
    });
  } catch (e) { throw new Error('Poof serveriga ulanib bo\'lmadi, birozdan keyin qayta urining'); }
  const j = await r.json().catch(() => null);
  if (!j || !j.success) throw new Error((j && j.message) || 'Poof xatosi, qayta urining');
  return j.result;
}

module.exports = { run, runLocal, matchChat, briefChat, checkInternalSecret, internalSecret };
