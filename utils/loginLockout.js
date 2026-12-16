// Login lockout: 3 xato urinish -> IP + qurilma 15 daqiqa blok.
// Saqlash: admin_main qatorining telegramsettings.loginLockouts JSON
// (ikkala backend/instansiya uchun umumiy, hisob global bloklanmaydi).
const crypto = require('crypto');
const MAX_ATTEMPTS = 3;
const BLOCK_MS = 15 * 60 * 1000;

function clientIp(req) {
    const h = (req && req.headers) || {};
    const cands = [];
    [h['cf-connecting-ip'], h['true-client-ip'], h['x-real-ip']].forEach(v => { if (v) cands.push(String(v).split(',')[0].trim()); });
    if (h['x-forwarded-for']) String(h['x-forwarded-for']).split(',').forEach(v => cands.push(v.trim()));
    if (req && req.ip) cands.push(String(req.ip).trim());
    const clean = cands.map(ip => ip.startsWith('::ffff:') ? ip.slice(7) : ip).filter(Boolean);
    const priv = ip => /^(10\.|127\.|192\.168\.|169\.254\.|::1$)/.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip);
    return clean.find(ip => /^\d+\.\d+\.\d+\.\d+$/.test(ip) && !priv(ip)) || clean.find(ip => !priv(ip)) || clean[0] || 'unknown';
}
function hash(s) { return crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 32); }
function keysFor(req) {
    const ip = clientIp(req);
    const dev = String((req.body && req.body.deviceId) || req.headers['x-device-id'] || '').slice(0, 128);
    const ua = String(req.headers['user-agent'] || '');
    const keys = ['ip:' + hash(ip)];
    keys.push('dev:' + hash(dev ? dev + '|' + ua : ua + '|' + ip));
    return keys;
}
function langOf(req) {
    const l = String((req.body && req.body.lang) || req.headers['accept-language'] || 'uz').toLowerCase();
    return l.startsWith('ru') ? 'ru' : l.startsWith('en') ? 'en' : 'uz';
}
const MSG = {
    uz: { left: n => `Email yoki parol noto'g'ri! Yana ${n} ta urinish qoldi.`, blocked: m => `3 ta xato urinish! IP va qurilma ${m} daqiqaga bloklandi. ${m} daqiqadan keyin qayta urining.` },
    ru: { left: n => `Неверный email или пароль! Осталось попыток: ${n}.`, blocked: m => `3 неверные попытки! IP и устройство заблокированы на ${m} мин. Попробуйте через ${m} мин.` },
    en: { left: n => `Incorrect email or password! ${n} attempt(s) left.`, blocked: m => `3 failed attempts! IP and device blocked for ${m} minutes. Try again in ${m} minutes.` }
};
// Sof mantiq (test uchun)
function applyFailure(store, keys, now = Date.now()) {
    const s = { ...(store || {}) };
    let count = 0;
    keys.forEach(k => {
        const cur = s[k] && s[k].blockedUntil > now ? s[k] : { count: (s[k] && now - (s[k].lastAt || 0) < BLOCK_MS ? s[k].count || 0 : 0) };
        cur.count = (cur.count || 0) + 1; cur.lastAt = now;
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
    if (r.blocked) { const min = Math.max(1, Math.ceil(r.retryAfterSeconds / 60)); return { status: 429, body: { success: false, code: 'login_blocked', blocked: true, attemptsLeft: 0, retryAfterSeconds: r.retryAfterSeconds, message: m.blocked(min) } }; }
    return { status: 401, body: { success: false, code: 'bad_credentials', attemptsLeft: r.remaining, message: m.left(r.remaining) } };
}
function blockedResponse(req, info) {
    const min = Math.max(1, Math.ceil(info.retryAfterSeconds / 60));
    return { status: 429, body: { success: false, code: 'login_blocked', blocked: true, attemptsLeft: 0, retryAfterSeconds: info.retryAfterSeconds, message: MSG[langOf(req)].blocked(min) } };
}
module.exports = { MAX_ATTEMPTS, BLOCK_MS, clientIp, keysFor, applyFailure, blockedInfo, prune, checkBlocked, recordFailure, clearFailures, failResponse, blockedResponse };
