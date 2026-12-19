// Luna chatlari: Supabase jadvallari (aichats/aimessages) bo'lsa o'sha yerda,
// bo'lmasa admincustomers.telegramsettings.aiChats JSON ichida (baribir Supabase'da).
// Tenant-scoped: har bir chat admincustomerid bilan bog'langan.
const crypto = require('crypto');
const { supabase } = require('../config/supabase');

let tablesOk = null; // null=tekshirilmagan, true/false
const missingTable = e => !!e && (/42P01|PGRST205|PGRST202|does not exist|Could not find the table/i.test(String(e.code || '') + ' ' + String(e.message || '')));

async function probeTables() {
  if (tablesOk !== null) return tablesOk;
  const { error } = await supabase.from('aichats').select('id').limit(1);
  tablesOk = !error;
  if (error && !missingTable(error)) tablesOk = false;
  return tablesOk;
}

// ── JSON fallback (telegramsettings.aiChats) ──
async function readJsonStore(userId) {
  const { data } = await supabase.from('admincustomers').select('telegramsettings').eq('id', String(userId)).maybeSingle();
  let s = (data && data.telegramsettings) || {};
  if (typeof s === 'string') { try { s = JSON.parse(s) || {}; } catch (e) { s = {}; } }
  if (!s || typeof s !== 'object' || Array.isArray(s)) s = {};
  const store = (s.aiChats && Array.isArray(s.aiChats.chats)) ? s.aiChats : { chats: [] };
  if (!Array.isArray(store.deleted)) store.deleted = [];
  return { settings: s, store };
}
async function writeJsonStore(userId, store) {
  const { settings } = await readJsonStore(userId);
  // JSON o'sib ketmasligi uchun: 30 chat, har birida 80 xabar
  store.chats = store.chats.slice(0, 30).map(c => ({ ...c, display: (c.display || []).slice(-80), messages: (c.messages || []).slice(-40) }));
  store.deleted = (Array.isArray(store.deleted) ? store.deleted : []).slice(-200);
  const next = { ...settings, aiChats: store };
  const { error } = await supabase.from('admincustomers').update({ telegramsettings: next }).eq('id', String(userId));
  if (error) throw new Error(error.message);
}

const nowIso = () => new Date().toISOString();
// O'chirilgan chat boshqa qurilmaning eski nusxasi PUT qilganda qayta
// tirilmasin: tombstone (deleted idlar) saqlanadi va saveChat rad etadi.
const isDeleted = (store, id) => !!id && (store.deleted || []).some(d => (d && d.id ? d.id : d) === id);
function markDeleted(store, id) {
  if (!id) return;
  store.deleted = (store.deleted || []).filter(d => (d && d.id ? d.id : d) !== id);
  store.deleted.push({ id, at: nowIso() });
  store.deleted = store.deleted.slice(-200);
}
const titleOf = (display, fallback) => {
  const first = (display || []).find(m => m.role === 'user' && m.text);
  return String(fallback || (first && first.text) || 'Yangi chat').slice(0, 80);
};

async function listChats(userId) {
  if (await probeTables()) {
    const { data, error } = await supabase.from('aichats').select('id,title,createdat,updatedat')
      .eq('admincustomerid', String(userId)).order('updatedat', { ascending: false }).limit(50);
    if (!error) return { storage: 'supabase-tables', chats: (data || []).map(c => ({ id: c.id, title: c.title, createdAt: c.createdat, updatedAt: c.updatedat })) };
    tablesOk = false;
  }
  const { store } = await readJsonStore(userId);
  return { storage: 'supabase-json', chats: store.chats.filter(c => !isDeleted(store, c.id)).map(c => ({ id: c.id, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt })).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))) };
}

async function getChat(userId, chatId) {
  if (await probeTables()) {
    const { data: chat, error } = await supabase.from('aichats').select('*').eq('id', chatId).eq('admincustomerid', String(userId)).maybeSingle();
    if (!error && chat) {
      const { data: msgs } = await supabase.from('aimessages').select('*').eq('chatid', chatId).eq('admincustomerid', String(userId)).order('createdat', { ascending: true });
      const display = [], messages = [];
      for (const m of (msgs || []).slice().sort((a, b) => ((a.content?.ord ?? 0) - (b.content?.ord ?? 0)))) {
        const c = (m.content && typeof m.content === 'object') ? m.content : {};
        if (c.display) display.push(c.display);
        if (c.backend) messages.push(c.backend);
      }
      return { id: chat.id, title: chat.title, createdAt: chat.createdat, updatedAt: chat.updatedat, display, messages };
    }
    if (error) tablesOk = false;
    else return null;
  }
  const { store } = await readJsonStore(userId);
  if (isDeleted(store, chatId)) return null;
  return store.chats.find(c => c.id === chatId) || null;
}

// Butun chatni saqlash (frontend har turn oxirida sinxronlaydi). id bo'lmasa yangi yaratiladi.
async function saveChat(userId, { id, title, display, messages }) {
  if (id) {
    const { store: chk } = await readJsonStore(userId);
    if (isDeleted(chk, id)) return { id, deleted: true, storage: 'supabase-json' };
  }
  display = Array.isArray(display) ? display.slice(-80) : [];
  messages = Array.isArray(messages) ? messages.slice(-40).map(m => {
    const out = { ...m };
    delete out.images; // rasm data'lari R2 URL sifatida display'da saqlanadi
    return out;
  }) : [];
  const chatTitle = titleOf(display, title);
  if (await probeTables()) {
    try {
      let chatId = id;
      if (chatId) {
        const { data: existing } = await supabase.from('aichats').select('id').eq('id', chatId).eq('admincustomerid', String(userId)).maybeSingle();
        if (!existing) chatId = null;
      }
      if (!chatId) {
        const { data, error } = await supabase.from('aichats')
          .insert({ admincustomerid: String(userId), title: chatTitle }).select('id,createdat').single();
        if (error) throw error;
        chatId = data.id;
      } else {
        await supabase.from('aichats').update({ title: chatTitle, updatedat: nowIso() }).eq('id', chatId).eq('admincustomerid', String(userId));
      }
      await supabase.from('aimessages').delete().eq('chatid', chatId).eq('admincustomerid', String(userId));
      const rows = [];
      const max = Math.max(display.length, messages.length);
      // display va backend xabarlar alohida saqlanadi (tartib saqlanishi uchun ketma-ket)
      display.forEach((d, i) => rows.push({ chatid: chatId, admincustomerid: String(userId), role: d.role || 'assistant', content: { display: d, ord: i * 2 }, steps: d.steps || null, attachments: d.attachments || d.images || null }));
      messages.forEach((m, i) => rows.push({ chatid: chatId, admincustomerid: String(userId), role: m.role || 'user', content: { backend: m, ord: i * 2 + 1 } }));
      if (rows.length) {
        const { error } = await supabase.from('aimessages').insert(rows);
        if (error) throw error;
      }
      return { id: chatId, title: chatTitle, storage: 'supabase-tables' };
    } catch (e) {
      if (!missingTable(e)) throw e;
      tablesOk = false; // jadval yo'q — JSON ga o'tamiz
    }
  }
  const { store } = await readJsonStore(userId);
  let chat = id ? store.chats.find(c => c.id === id) : null;
  if (!chat) {
    chat = { id: crypto.randomUUID(), createdAt: nowIso() };
    store.chats.unshift(chat);
  }
  // Server qo'shgan yozuvlar (masalan Poof "Xabar yuborildi") frontendning
  // eski nusxasi PUT qilganda o'chib ketmasin — yetishmayotganini qayta qo'shamiz.
  const keep = (chat.display || []).filter(d => d.poofScheduleId && !display.some(x => x.poofScheduleId === d.poofScheduleId));
  if (keep.length) {
    display = [...display, ...keep].slice(-80);
    for (const d of keep) if (d.answer && !messages.some(m => m.role === 'assistant' && m.content === d.answer)) messages.push({ role: 'assistant', content: d.answer });
    messages = messages.slice(-40);
  }
  chat.title = chatTitle; chat.display = display; chat.messages = messages; chat.updatedAt = nowIso();
  store.chats.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  await writeJsonStore(userId, store);
  return { id: chat.id, title: chatTitle, storage: 'supabase-json' };
}

async function appendAssistant(userId, chatId, text, meta = {}) {
  if (!chatId || !text) return false;
  const chat = await getChat(userId, chatId);
  if (!chat) return false;
  const display = Array.isArray(chat.display) ? chat.display : [];
  if (meta.poofScheduleId && display.some(d => d.poofScheduleId === meta.poofScheduleId)) return true;
  display.push({ role: 'assistant', plan: [], steps: [], answer: text, error: '', images: [], charts: [], confirmations: [], interrupted: false, poofScheduleId: meta.poofScheduleId || undefined });
  const messages = Array.isArray(chat.messages) ? chat.messages : [];
  messages.push({ role: 'assistant', content: text });
  await saveChat(userId, { id: chat.id, title: chat.title, display, messages });
  const back = await getChat(userId, chat.id);
  return !!(back && (back.display || []).some(d => meta.poofScheduleId ? d.poofScheduleId === meta.poofScheduleId : d.answer === text));
}

async function renameChat(userId, chatId, title) {
  title = String(title || '').slice(0, 80) || 'Chat';
  if (await probeTables()) {
    const { error } = await supabase.from('aichats').update({ title, updatedat: nowIso() }).eq('id', chatId).eq('admincustomerid', String(userId));
    if (!error) return true;
    tablesOk = false;
  }
  const { store } = await readJsonStore(userId);
  const chat = store.chats.find(c => c.id === chatId);
  if (!chat) return false;
  chat.title = title; chat.updatedAt = nowIso();
  await writeJsonStore(userId, store);
  return true;
}

async function deleteChat(userId, chatId) {
  if (await probeTables()) {
    await supabase.from('aimessages').delete().eq('chatid', chatId).eq('admincustomerid', String(userId));
    const { error } = await supabase.from('aichats').delete().eq('id', chatId).eq('admincustomerid', String(userId));
    if (error) tablesOk = false;
  }
  // Har holda tombstone: boshqa qurilma eski nusxani PUT qilsa ham qaytmaydi
  const { store } = await readJsonStore(userId);
  store.chats = store.chats.filter(c => c.id !== chatId);
  markDeleted(store, chatId);
  await writeJsonStore(userId, store);
  return true;
}

module.exports = { listChats, getChat, saveChat, appendAssistant, renameChat, deleteChat, _test: { missingTable, titleOf, isDeleted, markDeleted } };
