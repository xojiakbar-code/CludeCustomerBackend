// ============================================================
// QURILMA SESSIYALARI — admincustomers.telegramsettings JSON ichida
// { deviceSessions: [...], revokedSessions: [{id, at}] }
// Yangi login JWT siga sid qo'yiladi; eski tokenlar token hash'i
// bilan aniqlanadi. Bekor qilingan id middleware'da bloklanadi.
// ============================================================
const crypto = require('crypto');

const MAX_SESSIONS = 20;
const MAX_REVOKED = 50;
const PRUNE_MS = 90 * 24 * 60 * 60 * 1000;

// ---------- UA parse ----------
function parseUserAgent(ua) {
    const s = String(ua || '');
    const l = s.toLowerCase();
    let browser = 'Brauzer';
    if (/edg\//.test(l)) browser = 'Edge';
    else if (/opr\/|opera/.test(l)) browser = 'Opera';
    else if (/samsungbrowser/.test(l)) browser = 'Samsung Internet';
    else if (/firefox|fxios/.test(l)) browser = 'Firefox';
    else if (/crios|chrome|chromium/.test(l)) browser = 'Chrome';
    else if (/safari/.test(l)) browser = 'Safari';

    let os = 'Noma\'lum tizim';
    if (/iphone/.test(l)) os = 'iPhone (iOS)';
    else if (/ipad/.test(l)) os = 'iPad (iOS)';
    else if (/android/.test(l)) {
        const m = s.match(/Android[ /]([\d.]+)/i);
        os = m ? `Android ${m[1].split('.')[0]}` : 'Android';
    } else if (/windows nt 10/.test(l)) os = 'Windows 10/11';
    else if (/windows/.test(l)) os = 'Windows';
    else if (/mac os x|macintosh/.test(l)) os = 'macOS';
    else if (/linux/.test(l)) os = 'Linux';

    let deviceType = 'desktop';
    if (/ipad|tablet/.test(l)) deviceType = 'tablet';
    else if (/mobile|iphone|android.*mobile/.test(l)) deviceType = 'phone';
    else if (/android/.test(l)) deviceType = 'tablet';

    const typeLabel = deviceType === 'phone' ? 'Telefon' : deviceType === 'tablet' ? 'Planshet' : 'Kompyuter';
    return { browser, os, deviceType, deviceName: `${browser} (${typeLabel})` };
}

// ---------- IP ----------
function clientIp(req) {
    const h = (req && req.headers) || {};
    // b82: haqiqiy mijoz IP — cf/true-client birinchi, keyin xff zanjiridan
    // birinchi OCHIQ IPv4 (IPv6 WARP/proksi manzili emas), bo'lmasa ochiq IPv6.
    const cands = [];
    [h['cf-connecting-ip'], h['true-client-ip'], h['x-real-ip']].forEach(v => { if (v) cands.push(String(v).split(',')[0].trim()); });
    if (h['x-forwarded-for']) String(h['x-forwarded-for']).split(',').forEach(v => cands.push(v.trim()));
    if (req.ip) cands.push(String(req.ip).trim());
    if (req.connection && req.connection.remoteAddress) cands.push(String(req.connection.remoteAddress).trim());
    const clean = cands.map(ip => ip.startsWith('::ffff:') ? ip.slice(7) : ip).filter(Boolean);
    const isV4 = ip => /^\d{1,3}(\.\d{1,3}){3}$/.test(ip);
    return clean.find(ip => isV4(ip) && !isPrivateIp(ip))
        || clean.find(ip => !isPrivateIp(ip))
        || clean[0] || '';
}

function isPrivateIp(ip) {
    if (!ip) return true;
    const s = ip.toLowerCase();
    if (s === '::1' || s === 'localhost') return true;
    if (/^(10\.|127\.|192\.168\.|169\.254\.)/.test(s)) return true;
    const m = s.match(/^172\.(\d+)\./);
    if (m && +m[1] >= 16 && +m[1] <= 31) return true;
    if (/^(fc|fd|fe80):/.test(s)) return true;
    return false;
}

// ---------- Geo (bepul, keshlangan) ----------
const geoCache = new Map(); // ip -> {location, at}
const COUNTRY_UZ = { Uzbekistan: "O'zbekiston", Kazakhstan: "Qozog'iston", Kyrgyzstan: "Qirg'iziston", Tajikistan: 'Tojikiston', Turkmenistan: 'Turkmaniston', Russia: 'Rossiya', Turkey: 'Turkiya' };

async function geoLookup(ip, fetchImpl) {
    if (isPrivateIp(ip)) return 'Mahalliy tarmoq';
    const cached = geoCache.get(ip);
    if (cached && Date.now() - cached.at < 24 * 60 * 60 * 1000) return cached.location;
    const doFetch = fetchImpl || global.fetch;
    let location = null;
    try {
        const r = await doFetch(`http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,country,city,regionName`, { signal: AbortSignal.timeout(1500) });
        const j = await r.json();
        if (j && j.status === 'success') {
            const country = COUNTRY_UZ[j.country] || j.country || '';
            location = [j.city || j.regionName, country].filter(Boolean).join(', ') || null;
        }
    } catch (e) { /* keyingi manba */ }
    if (!location) {
        try {
            const r = await doFetch(`https://ipwho.is/${encodeURIComponent(ip)}`, { signal: AbortSignal.timeout(1500) });
            const j = await r.json();
            if (j && j.success !== false && (j.city || j.country)) {
                const country = COUNTRY_UZ[j.country] || j.country || '';
                location = [j.city || j.region, country].filter(Boolean).join(', ') || null;
            }
        } catch (e) { /* joylashuv noma'lum qoladi */ }
    }
    if (location) geoCache.set(ip, { location, at: Date.now() });
    return location;
}

// ---------- Sessiya id ----------
function legacySessionId(token) {
    return 'legacy-' + crypto.createHash('sha256').update(String(token || '')).digest('hex').slice(0, 24);
}
function sessionIdOf(req, decoded) {
    if (decoded && decoded.sid) return String(decoded.sid);
    const token = (req.header && req.header('Authorization') || '').replace('Bearer ', '');
    return legacySessionId(token);
}

// ---------- JSON saqlash ----------
function parseSettings(user) {
    let s = (user && (user.telegramsettings ?? user.telegramSettings)) || {};
    if (typeof s === 'string') { try { s = JSON.parse(s) || {}; } catch (e) { s = {}; } }
    if (!s || typeof s !== 'object' || Array.isArray(s)) s = {};
    return s;
}
function sessionsOf(settings) {
    return Array.isArray(settings.deviceSessions) ? settings.deviceSessions : [];
}
function revokedOf(settings) {
    return Array.isArray(settings.revokedSessions) ? settings.revokedSessions : [];
}
function isRevoked(settings, sid) {
    return !!sid && revokedOf(settings).some(r => String(r && r.id) === String(sid));
}

function pruneSessions(sessions, keepId, now = Date.now()) {
    const fresh = sessions.filter(s => s && (String(s.id) === String(keepId) || now - new Date(s.lastSeen || s.firstSeen || 0).getTime() < PRUNE_MS));
    fresh.sort((a, b) => new Date(b.lastSeen || 0) - new Date(a.lastSeen || 0));
    if (fresh.length <= MAX_SESSIONS) return fresh;
    const kept = fresh.slice(0, MAX_SESSIONS);
    if (keepId && !kept.some(s => String(s.id) === String(keepId))) {
        const cur = fresh.find(s => String(s.id) === String(keepId));
        if (cur) kept[MAX_SESSIONS - 1] = cur;
    }
    return kept;
}

// Sof funksiya: sessiyani ro'yxatga qo'shish/yangilash (test uchun)
function upsertSession(sessions, entry, now = new Date()) {
    const iso = now.toISOString();
    const list = sessions.map(s => ({ ...s }));
    const idx = list.findIndex(s => String(s.id) === String(entry.id));
    if (idx >= 0) {
        const prev = list[idx];
        list[idx] = {
            ...prev, ...entry,
            name: prev.name || entry.name || null,
            firstSeen: prev.firstSeen || iso,
            location: entry.location || prev.location || null,
            lastSeen: iso
        };
    } else {
        list.push({ ...entry, firstSeen: iso, lastSeen: iso });
    }
    return pruneSessions(list, entry.id, now.getTime());
}

// Sof funksiya: bekor qilish (test uchun)
function revokeSessions(settings, ids, now = new Date()) {
    const idSet = new Set(ids.map(String));
    const deviceSessions = sessionsOf(settings).filter(s => !idSet.has(String(s.id)));
    const revoked = revokedOf(settings).filter(r => !idSet.has(String(r && r.id)));
    ids.forEach(id => revoked.push({ id: String(id), at: now.toISOString() }));
    return {
        ...settings,
        deviceSessions,
        revokedSessions: revoked.slice(-MAX_REVOKED)
    };
}

async function loadSettings(userId) {
    const { supabase } = require('../config/supabase');
    const { data } = await supabase.from('admincustomers').select('*').eq('id', String(userId)).maybeSingle();
    return { user: data || null, settings: parseSettings(data) };
}

async function saveSettings(userId, settings) {
    const { supabase } = require('../config/supabase');
    const { error } = await supabase.from('admincustomers')
        .update({ telegramsettings: settings, updatedat: new Date().toISOString() })
        .eq('id', String(userId));
    if (error) throw new Error(error.message);
}

// Login / qurilmalar sahifasida joriy sessiyani yozish
async function recordSession(userId, req, sid, knownSettings) {
    const ip = clientIp(req);
    const ua = parseUserAgent(req.headers && req.headers['user-agent']);
    const settings = knownSettings || (await loadSettings(userId)).settings;
    const existing = sessionsOf(settings).find(s => String(s.id) === String(sid));
    let location = existing && existing.ip === ip ? existing.location : null;
    if (!location) location = await geoLookup(ip);
    const entry = {
        id: String(sid),
        name: existing ? existing.name || null : null,
        deviceName: ua.deviceName,
        browser: ua.browser,
        os: ua.os,
        deviceType: ua.deviceType,
        ip: ip || null,
        location: location || null
    };
    // Har 30 soniyada yozib bazani bezovta qilmaymiz: o'zgarish bo'lmasa
    // va oxirgi yozuv 5 daqiqadan yangi bo'lsa — saqlamaymiz.
    if (existing && existing.ip === entry.ip && existing.location &&
        Date.now() - new Date(existing.lastSeen || 0).getTime() < 5 * 60 * 1000) {
        return settings;
    }
    const next = { ...settings, deviceSessions: upsertSession(sessionsOf(settings), entry) };
    await saveSettings(userId, next);
    return next;
}

module.exports = {
    MAX_SESSIONS, parseUserAgent, clientIp, isPrivateIp, geoLookup,
    legacySessionId, sessionIdOf, parseSettings, sessionsOf, revokedOf,
    isRevoked, pruneSessions, upsertSession, revokeSessions,
    loadSettings, saveSettings, recordSession
};
