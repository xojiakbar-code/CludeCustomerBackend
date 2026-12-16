// Login lockout: 3 xato urinish -> IP + qurilma 15 daqiqa blok.
// Saqlash: admin_main qatorining telegramsettings.loginLockouts JSON
// (ikkala backend/instansiya uchun umumiy, hisob global bloklanmaydi).
const crypto = require('crypto');
const MAX_ATTEMPTS = 3;
const BLOCK_MS = 15 * 60 * 1000;

function normIp(ip) {
    ip = String(ip || '').trim().toLowerCase().replace(/^::ffff:/, '').replace(/%.*$/, '');
    if (ip.includes(':')) { // IPv6 -> /64 prefix (bir tarmoq = bitta kalit)
        let [head, tail] = ip.split('::');
        let parts = head ? head.split(':') : [];
        if (tail !== undefined) { const t = tail ? tail.split(':') : []; while (parts.length + t.length < 8) parts.push('0'); parts = parts.concat(t); }
        return parts.slice(0, 4).map(x => parseInt(x || '0', 16).toString(16)).join(':') + '::/64';
    }
    return ip;
}
function ipCandidates(req) {
    const h = (req && req.headers) || {};
    const out = [];
    const push = v => { if (v) String(v).split(',').forEach(x => { x = x.trim(); if (x && !out.includes(x)) out.push(x); }); };
    // Ishonchli tartib: cf/true-client = haqiqiy mijoz, xff[0] = birinchi mijoz
    push(h['cf-connecting-ip']); push(h['true-client-ip']);
    if (h['x-forwarded-for']) push(String(h['x-forwarded-for']).split(',')[0]);
    push(h['x-real-ip']); if (req && req.ip) push(req.ip);
    const priv = ip => /^(10\.|127\.|192\.168\.|169\.254\.|::1$|fe80:)/.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip);
    const pub = out.filter(ip => !priv(ip.replace(/^::ffff:/, '')));
    return (pub.length ? pub : out).slice(0, 3);
}
function clientIp(req) { return ipCandidates(req)[0] || 'unknown'; }
function hash(s) { return crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 32); }
function keysFor(req) {
    // Har bir IP alohida kalit: brauzer almashsa ham IP kaliti bir xil -> blok ishlaydi.
    // Qurilma kaliti UA ga bog'lanmaydi (UA har brauzerda har xil).
    const keys = ipCandidates(req).map(ip => 'ip:' + hash(normIp(ip)));
    const dev = String((req.body && req.body.deviceId) || req.headers['x-device-id'] || '').slice(0, 128);
    if (dev) keys.push('dev:' + hash(dev));
    return [...new Set(keys)];
}
function langOf(req) {
    const l = String((req.body && req.body.lang) || req.headers['accept-language'] || 'uz').toLowerCase();
    return l.startsWith('ru') ? 'ru' : l.startsWith('en') ? 'en' : 'uz';
}
// Nomli placeholderlar: {attempts} = urinishlar soni (3), {minutes} = qolgan daqiqa.
// Frontend countdown faqat {minutes} ni yangilaydi, sonlarni regex bilan almashtirmaydi.
const MSG = {
    uz: { left: "Email yoki parol noto'g'ri! Yana {attempts} ta urinish qoldi.", blocked: "{attempts} ta xato urinish! IP va qurilma {minutes} daqiqaga bloklandi. {minutes} daqiqadan keyin qayta urining." },
    ru: { left: "Неверный email или пароль! Осталось попыток: {attempts}.", blocked: "{attempts} неверные попытки! IP и устройство заблокированы на {minutes} мин. Попробуйте через {minutes} мин." },
    en: { left: "Incorrect email or password! {attempts} attempt(s) left.", blocked: "{attempts} failed attempts! IP and device blocked for {minutes} minutes. Try again in {minutes} minutes." }
};
function renderMsg(tpl, vars) {
    return String(tpl).replace(/\{attempts\}/g, vars.attempts).replace(/\{minutes\}/g, vars.minutes);
}
// Sof mantiq (test uchun)
function applyFailure(store, keys, now = Date.now()) {
    const s = { ...(store || {}) };
    let count = 0;
    keys.forEach(k => {
        if (s[k] && s[k].blockedUntil > now) { count = Math.max(count, MAX_ATTEMPTS); return; }
        const cur = { count: (s[k] && now - (s[k].lastAt || 0) < BLOCK_MS ? Math.min(s[k].count || 0, MAX_ATTEMPTS) : 0) };
        cur.count = Math.min(MAX_ATTEMPTS, cur.count + 1); cur.lastAt = now;
        if (cur.count >= MAX_ATTEMPTS) cur.blockedUntil = now + BLOCK_MS;
        s[k] = cur; count = Math.max(count, cur.count);
    });
    const blockedUntil = Math.max(0, ...keys.map(k => (s[k] && s[k].blockedUntil) || 0));
    return { store: prune(s, now), count, remaining: Math.max(0, MAX_ATTEMPTS - count), blocked: blockedUntil > now, retryAfterSeconds: blockedUntil > now ? Math.ceil((blockedUntil - now) / 1000) : 0 };
}
function blockedInfo(store, keys, now = Date.now()) {
    const until = Math.max(0, ...keys.map(k => (store && store[k] && store[k].blockedUntil) || 0));
    return { blocked: until > now, retryAfterSeconds: until > now ? Math.ceil((until - now) / 1000) : 0 };
}
function prune(store, now = Date.now()) {
    const out = {};
    Object.entries(store || {}).filter(([, v]) => v && (v.blockedUntil > now || now - (v.lastAt || 0) < BLOCK_MS))
        .sort((a, b) => (b[1].lastAt || 0) - (a[1].lastAt || 0)).slice(0, 200)
        .forEach(([k, v]) => { out[k] = v; });
    return out;
}
async function loadStore(supabase) {
    const { data } = await supabase.from('admincustomers').select('id, telegramsettings').eq('role', 'admin_main').limit(1).maybeSingle();
    if (!data) return { row: null, settings: {}, store: {} };
    let s = data.telegramsettings || {};
    if (typeof s === 'string') { try { s = JSON.parse(s) || {}; } catch (e) { s = {}; } }
    return { row: data, settings: s, store: s.loginLockouts || {} };
}
async function saveStore(supabase, loaded, store) {
    if (!loaded.row) return;
    await supabase.from('admincustomers')
        .update({ telegramsettings: { ...loaded.settings, loginLockouts: store }, updatedat: new Date().toISOString() })
        .eq('id', loaded.row.id);
}
async function checkBlocked(supabase, req) {
    try { const l = await loadStore(supabase); return blockedInfo(l.store, keysFor(req)); }
    catch (e) { return { blocked: false, retryAfterSeconds: 0 }; }
}
async function recordFailure(supabase, req) {
    const l = await loadStore(supabase);
    const r = applyFailure(l.store, keysFor(req));
    await saveStore(supabase, l, r.store);
    return r;
}
async function clearFailures(supabase, req) {
    try {
        const l = await loadStore(supabase); const keys = keysFor(req);
        if (!keys.some(k => l.store[k])) return;
        keys.forEach(k => delete l.store[k]);
        await saveStore(supabase, l, prune(l.store));
    } catch (e) { /* loginni to'xtatmaydi */ }
}
function failResponse(req, r) {
    const m = MSG[langOf(req)];
    if (r.blocked) { const min = Math.max(1, Math.ceil(r.retryAfterSeconds / 60)); return { status: 429, body: { success: false, code: 'login_blocked', blocked: true, attemptsLeft: 0, retryAfterSeconds: r.retryAfterSeconds, attempts: MAX_ATTEMPTS, minutes: min, messageTemplate: m.blocked, message: renderMsg(m.blocked, { attempts: MAX_ATTEMPTS, minutes: min }) } }; }
    return { status: 401, body: { success: false, code: 'bad_credentials', attemptsLeft: r.remaining, attempts: r.remaining, messageTemplate: m.left, message: renderMsg(m.left, { attempts: r.remaining, minutes: 0 }) } };
}
function blockedResponse(req, info) {
    const min = Math.max(1, Math.ceil(info.retryAfterSeconds / 60));
    return { status: 429, body: { success: false, code: 'login_blocked', blocked: true, attemptsLeft: 0, retryAfterSeconds: info.retryAfterSeconds, attempts: MAX_ATTEMPTS, minutes: min, messageTemplate: MSG[langOf(req)].blocked, message: renderMsg(MSG[langOf(req)].blocked, { attempts: MAX_ATTEMPTS, minutes: min }) } };
}
module.exports = { MAX_ATTEMPTS, BLOCK_MS, MSG, renderMsg, clientIp, ipCandidates, normIp, keysFor, applyFailure, blockedInfo, prune, checkBlocked, recordFailure, clearFailures, failResponse, blockedResponse };
