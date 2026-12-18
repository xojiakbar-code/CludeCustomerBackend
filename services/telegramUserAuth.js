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
module.exports = { apiConfig, normalizePhone, mapError, sendCode, signInWithCode, signInWithPassword, logOut, accountOf, encryptSession, decryptSession, keyFingerprint, hashFingerprint };
