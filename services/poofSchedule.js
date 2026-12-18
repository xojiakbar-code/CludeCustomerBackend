// Scheduled Poof messages: stored in telegramsettings.poofScheduled (DB),
// sent by a cron tick on the primary host only (MTProto single-host rule).
const crypto = require('crypto');
const supabase = new Proxy({}, { get: (_, k) => require('../config/supabase').supabase[k] });
const tgPrimary = require('../utils/telegramPrimary');

const TZ_OFFSET_MS = 5 * 3600 * 1000; // Asia/Tashkent UTC+5, no DST
const fmtTashkent = d => new Date(d.getTime() + TZ_OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ');

// Parse "22:47" / "22 47" / "22.47" (+ optional YYYY-MM-DD date, or
// "ertaga" tomorrow) in Asia/Tashkent. Past time today -> tomorrow.
function parseSendAt(args = {}, now = new Date()) {
  const rel = String(args.afterMinutes || '').match(/\d+/);
  if (rel && Number(rel[0]) > 0 && Number(rel[0]) <= 10080) return new Date(now.getTime() + Number(rel[0]) * 60000);
  const t = String(args.time || args.vaqt || '').trim();
  const m = t.match(/(\d{1,2})[:.\s](\d{2})/) || String(args.at || '').match(/(\d{1,2})[:.](\d{2})/);
  if (!m) throw new Error('Vaqt aniq aytilmadi (masalan: soat 22:47 da)');
  const hh = Number(m[1]), mm = Number(m[2]);
  if (hh > 23 || mm > 59) throw new Error('Vaqt noto\'g\'ri: ' + t);
  const localNow = new Date(now.getTime() + TZ_OFFSET_MS);
  let y = localNow.getUTCFullYear(), mo = localNow.getUTCMonth(), d = localNow.getUTCDate();
  const dateStr = String(args.date || args.sana || '');
  const dm = dateStr.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (dm) { y = Number(dm[1]); mo = Number(dm[2]) - 1; d = Number(dm[3]); }
  let sendAt = new Date(Date.UTC(y, mo, d, hh, mm) - TZ_OFFSET_MS);
  const tomorrow = /ertaga|tomorrow|завтра/i.test(String(args.day || args.kun || '') + ' ' + dateStr);
  if (tomorrow && !dm) sendAt = new Date(sendAt.getTime() + 86400000);
  else if (sendAt.getTime() <= now.getTime() + 5000) {
    // Vaqt endigina o'tgan bo'lsa (tasdiqlash kechikishi) — darhol yuboriladi;
    // ancha o'tgan bo'lsa ertaga.
    if (!dm && now.getTime() - sendAt.getTime() <= 120000) sendAt = new Date(now.getTime() + 1000);
    else sendAt = new Date(sendAt.getTime() + 86400000);
  }
  if (sendAt.getTime() <= now.getTime()) throw new Error('Vaqt o\'tib ketgan: ' + fmtTashkent(sendAt));
  if (sendAt.getTime() - now.getTime() > 31 * 86400000) throw new Error('Vaqt juda uzoq (maks 31 kun)');
  return sendAt;
}

async function loadRow(userId) {
  const { data } = await supabase.from('admincustomers').select('id,telegramsettings').eq('id', String(userId)).maybeSingle();
  if (!data) throw new Error('Foydalanuvchi topilmadi');
  let s = data.telegramsettings || {};
  if (typeof s === 'string') { try { s = JSON.parse(s) || {}; } catch { s = {}; } }
  return s;
}
async function saveSettings(userId, s) {
  const { error } = await supabase.from('admincustomers')
    .update({ telegramsettings: s, updatedat: new Date().toISOString() }).eq('id', String(userId));
  if (error) throw new Error('Reja saqlanmadi: ' + error.message);
}

async function create(userId, args = {}, resolveChat) {
  const text = String(args.text || '').trim();
  if (!text) throw new Error('Xabar matni bo\'sh');
  if (text.length > 4096) throw new Error('Xabar juda uzun (maks 4096 belgi)');
  const sendAt = parseSendAt(args);
  const chat = resolveChat ? await resolveChat(userId, args.chat) : { title: String(args.chat || '') };
  const item = {
    id: crypto.randomUUID(), chat: chat.title, chatQuery: String(args.chat || chat.title),
    text, sendAt: sendAt.toISOString(), status: 'pending', attempts: 0, lunaChatId: args.lunaChatId || null,
    createdAt: new Date().toISOString(),
  };
  const s = await loadRow(userId);
  const list = Array.isArray(s.poofScheduled) ? s.poofScheduled : [];
  s.poofScheduled = [...list.filter(x => x.status === 'pending' || x.status === 'sending'), item].slice(-50);
  await saveSettings(userId, s);
  armTimer(sendAt);
  const when = fmtTashkent(sendAt);
  return {
    data: { rejalashtirildi: true, chat: chat.title, matn: text.slice(0, 300), vaqt: when + ' (Toshkent)', id: item.id },
    summary: `Poof: "${chat.title}" ga ${when} da xabar rejalashtirildi`,
  };
}

async function notifyLuna(userId, item) {
  if (!item.lunaChatId || item.lunaNotifiedAt) return;
  const text = `Xabar yuborildi: "${item.chat}" chatiga "${item.text}"`;
  const ok = await require('./aiChats').appendAssistant(userId, item.lunaChatId, text, { poofScheduleId: item.id });
  if (!ok) throw new Error('Luna chatiga yozilmadi');
  item.lunaNotifiedAt = new Date().toISOString();
}
let ticking = false;
async function tick(now = new Date()) {
  if (ticking || !tgPrimary.isPrimaryHost()) return { sent: 0 };
  ticking = true;
  let sent = 0;
  try {
    const { data: rows } = await supabase.from('admincustomers').select('id,telegramsettings');
    for (const row of rows || []) {
      let s = row.telegramsettings || {};
      if (typeof s === 'string') { try { s = JSON.parse(s) || {}; } catch { s = {}; } }
      const list = Array.isArray(s.poofScheduled) ? s.poofScheduled : [];
      const due = list.filter(x => ((x.status === 'pending' || (x.status === 'sending'
          && now - new Date(x.claimedAt || x.sendAt) > 90000)) && new Date(x.sendAt) <= now
        && (!x.nextRetryAt || new Date(x.nextRetryAt) <= now))
        || (x.status === 'sent' && x.lunaChatId && !x.lunaNotifiedAt));
      if (!due.length) continue;
      for (const item of due) {
        if (item.status === 'sent') {
          try { await notifyLuna(row.id, item); } catch (e) { console.error('[poof-schedule] Luna notify:', e.message); }
          const fresh0 = await loadRow(row.id).catch(() => s);
          const fl0 = Array.isArray(fresh0.poofScheduled) ? fresh0.poofScheduled : list;
          const i0 = fl0.findIndex(x => x.id === item.id); if (i0 >= 0) fl0[i0] = item;
          fresh0.poofScheduled = fl0; await saveSettings(row.id, fresh0).catch(() => {});
          continue;
        }
        // Claim first so a second tick/instance cannot double-send.
        item.status = 'sending'; item.claimedAt = new Date().toISOString(); item.attempts = (item.attempts || 0) + 1;
        s.poofScheduled = list; await saveSettings(row.id, s);
        try {
          await Promise.race([
            require('./poofChats').runLocal(row.id, 'send', { chat: item.chatQuery || item.chat, text: item.text }),
            new Promise((_, rej) => setTimeout(() => rej(new Error('Yuborish vaqti tugadi (40s)')), 40000)),
          ]);
          item.status = 'sent'; item.sentAt = new Date().toISOString(); delete item.error; sent++;
          try { await notifyLuna(row.id, item); } catch (e) { console.error('[poof-schedule] Luna notify:', e.message); }
          console.log(`[poof-schedule] sent ${item.id} -> ${item.chat}`);
        } catch (e) {
          item.error = String(e.message || e).slice(0, 200);
          if (item.attempts >= 5) { item.status = 'failed'; }
          else { item.status = 'pending'; item.nextRetryAt = new Date(Date.now() + 15000).toISOString(); }
          console.error(`[poof-schedule] ${item.id} attempt ${item.attempts}: ${item.error}`);
        }
        // Re-read to avoid clobbering concurrent settings writes.
        const fresh = await loadRow(row.id).catch(() => s);
        const fl = Array.isArray(fresh.poofScheduled) ? fresh.poofScheduled : list;
        const idx = fl.findIndex(x => x.id === item.id);
        if (idx >= 0) fl[idx] = item; else fl.push(item);
        fresh.poofScheduled = fl.filter(x => x.status === 'pending' || x.status === 'sending'
          || Date.now() - new Date(x.sentAt || x.createdAt || 0) < 7 * 86400000);
        await saveSettings(row.id, fresh).catch(() => {});
      }
    }
  } catch (e) { console.error('[poof-schedule] tick:', e.message); }
  finally { ticking = false; }
  return { sent };
}

let timer = null;
const armed = new Set();
function armTimer(sendAt) {
  const delay = new Date(sendAt).getTime() - Date.now();
  if (delay > 86400000) return;
  const key = String(new Date(sendAt).getTime());
  if (armed.has(key)) return; armed.add(key);
  setTimeout(() => { armed.delete(key); tick().catch(() => {}); }, Math.max(0, delay) + 300).unref?.();
}
async function pingPrimaryTick() {
  // Render free uxlab qolsa cron ishlamaydi — ikkinchi server uni uyg'otadi.
  try {
    const { internalSecret } = require('./poofChats');
    await fetch(tgPrimary.primaryUrl() + '/api/telegram-account/internal/poof-tick', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-poof-internal': internalSecret() },
      body: '{}', signal: AbortSignal.timeout(55000),
    });
  } catch (_) {}
}
function startPoofScheduleCron() {
  if (timer) return;
  if (tgPrimary.isPrimaryHost()) {
    timer = setInterval(() => tick().catch(() => {}), 10000);
    console.log('✅ Poof schedule cron (10 sek, primary host)');
    setTimeout(() => tick().catch(() => {}), 3000).unref?.();
  } else {
    timer = setInterval(() => pingPrimaryTick(), 30000);
    console.log('✅ Poof schedule: primary uyg\'otish (30 sek)');
  }
  if (timer.unref) timer.unref();
}
function stopPoofScheduleCron() { if (timer) { clearInterval(timer); timer = null; } }

module.exports = { parseSendAt, fmtTashkent, create, tick, notifyLuna, armTimer, startPoofScheduleCron, stopPoofScheduleCron };
