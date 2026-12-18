// Single-host pinning for the MTProto user session.
// AUTH_KEY_DUPLICATED: Telegram rejects the same auth key used from two
// IPs at once. The LB spreads requests over Render + Abasthan, and each
// instance keeps a warm pooled GramJS client, so both held the session
// simultaneously. Fix: only ONE instance (Render) may open the MTProto
// session; every other instance proxies telegram-account requests to it.
const DEFAULT_PRIMARY = 'https://cludecustomerbackend.onrender.com';

function primaryUrl(env = process.env) {
  return String(env.TELEGRAM_PRIMARY_URL || DEFAULT_PRIMARY).replace(/\/$/, '');
}
// Primary = explicit flag, or Render (RENDER / RENDER_SERVICE_ID /
// RENDER_EXTERNAL_HOSTNAME are set by Render itself), or local dev
// (no hosting markers at all). Abasthan has none of the Render markers,
// so it proxies. TELEGRAM_PRIMARY=0 forces proxying (tests / drain).
function isPrimaryHost(env = process.env) {
  const flag = String(env.TELEGRAM_PRIMARY || '').trim();
  if (flag === '1' || /^true$/i.test(flag)) return true;
  if (flag === '0' || /^false$/i.test(flag)) return false;
  if (env.RENDER || env.RENDER_SERVICE_ID || env.RENDER_EXTERNAL_HOSTNAME) return true;
  if (env.ABASTHAN || env.ABASTHAN_APP_ID) return false;
  // Hosted somewhere unknown (PORT set by platform, not local): proxy to
  // be safe — a second MTProto holder is exactly the bug. Local dev has
  // no platform PORT convention here, but server.js defaults PORT, so
  // use NODE_ENV: production + unknown host => proxy.
  if (env.NODE_ENV === 'production') return false;
  return true;
}
function hostKind(env = process.env) {
  if (env.RENDER || env.RENDER_SERVICE_ID || env.RENDER_EXTERNAL_HOSTNAME) return 'render';
  if (env.ABASTHAN || env.ABASTHAN_APP_ID) return 'abasthan';
  return env.NODE_ENV === 'production' ? 'unknown-prod' : 'local';
}
// Request Host is the most reliable signal (platform env markers vary):
// *.onrender.com = primary, *.abasthan.app = proxy, localhost = primary.
function isPrimaryRequest(req, env = process.env) {
  const flag = String(env.TELEGRAM_PRIMARY || '').trim();
  if (flag === '1' || /^true$/i.test(flag)) return true;
  if (flag === '0' || /^false$/i.test(flag)) return false;
  const host = String((req && (req.hostname || (req.headers && req.headers.host))) || '').toLowerCase();
  if (host.includes('onrender.com')) return true;
  if (host.includes('abasthan.app')) return false;
  if (/^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(host)) return true;
  return isPrimaryHost(env);
}
module.exports = { primaryUrl, isPrimaryHost, isPrimaryRequest, hostKind, DEFAULT_PRIMARY };
