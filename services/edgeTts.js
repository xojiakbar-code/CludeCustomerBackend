// Luna ovozi: Microsoft Edge TTS (bepul, kalitsiz) — o'zbek ayol ovozi bor.
// Telefon brauzerlarida speechSynthesis ko'pincha jim qoladi (o'zbek ovozi yo'q),
// shuning uchun audio serverda yasalib MP3 qilib yuboriladi.
const crypto = require('crypto');
const WebSocket = require('ws');

const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const GEC_VERSION = '1-159.0.4402.55';
const WSS_URL = 'wss://api.msedgeservices.com/tts/cognitiveservices/websocket/v1';

const VOICES = {
  uz: 'uz-UZ-MadinaNeural',
  ru: 'ru-RU-SvetlanaNeural',
  en: 'en-US-AriaNeural'
};
// Birinchi (salom) videodagi ovozga yaqin, lekin tabiiy qoladigan sozlama:
// pitch haddan tashqari ko'tarilsa ovoz sun'iy/robot bo'lib eshitiladi,
// shuning uchun yengil ko'tarish + deyarli tabiiy sur'at (b187).
const PROSODY = {
  uz: { pitch: '+18Hz', rate: '+1%', volume: '+6%' },
  ru: { pitch: '+14Hz', rate: '+0%', volume: '+5%' },
  en: { pitch: '+14Hz', rate: '+0%', volume: '+5%' }
};
// 48k -> 96k: ovoz aniqroq, fayl baribir kichik (jonli sinovda tekshirildi;
// 160k va express-as/break Madina'da osilib qoladi — ishlatilmaydi).
const OUTPUT_FORMAT = 'audio-24khz-96kbitrate-mono-mp3';

// Raqamlarni o'zbekcha so'z bilan o'qish: Madina "2 500 000" ni noto'g'ri
// o'qishi mumkin, "ikki million besh yuz ming" esa aniq chiqadi.
const UZ_ONES = ['', 'bir', 'ikki', 'uch', "to'rt", 'besh', 'olti', 'yetti', 'sakkiz', "to'qqiz"];
const UZ_TENS = ['', "o'n", 'yigirma', "o'ttiz", 'qirq', 'ellik', 'oltmish', 'yetmish', 'sakson', "to'qson"];
function uzUnder1000(n) {
  const parts = [];
  const h = Math.floor(n / 100), rest = n % 100;
  if (h) parts.push((h > 1 ? UZ_ONES[h] + ' ' : '') + 'yuz');
  if (rest >= 10) parts.push(UZ_TENS[Math.floor(rest / 10)]);
  if (rest % 10) parts.push(UZ_ONES[rest % 10]);
  return parts.join(' ');
}
function uzNumber(n) {
  n = Math.floor(Math.abs(n));
  if (n === 0) return 'nol';
  const scales = [[1e9, 'milliard'], [1e6, 'million'], [1e3, 'ming']];
  const parts = [];
  for (const [v, name] of scales) {
    const q = Math.floor(n / v);
    if (q) { parts.push((q > 1 || v === 1e9 ? uzUnder1000(q) + ' ' : '') + name); n %= v; }
  }
  if (n) parts.push(uzUnder1000(n));
  return parts.join(' ');
}
function normalizeForSpeech(text, langCode) {
  let t = String(text || '');
  if (langCode === 'uz') {
    // 2 500 000 / 2.500.000 / 2,500,000 -> 2500000
    t = t.replace(/\d{1,3}(?:[ .\u00A0,]\d{3})+(?!\d)/g, (m) => m.replace(/[ .\u00A0,]/g, ''));
    // foiz: 25% / %25
    t = t.replace(/(\d+(?:[.,]\d+)?)\s*%/g, '$1 foiz').replace(/%\s*(\d+(?:[.,]\d+)?)/g, '$1 foiz');
    // o'nlik: 3,5 / 3.5 -> uch vergul besh
    t = t.replace(/\d+[.,]\d+/g, (m) => {
      const [a, b] = m.split(/[.,]/);
      return uzNumber(+a) + ' vergul ' + b.split('').map((d) => UZ_ONES[+d] || 'nol').join(' ');
    });
    // butun sonlar (12 xonagacha)
    t = t.replace(/\d{1,12}/g, (m) => uzNumber(+m));
    t = t.replace(/\bmln\b/gi, 'million').replace(/\bmlrd\b/gi, 'milliard');
  }
  return t.replace(/\s+/g, ' ').trim();
}

function secMsGec() {
  let ticks = Math.floor(Date.now() / 1000) + 11644473600;
  ticks -= ticks % 300;
  ticks *= 10000000;
  return crypto.createHash('sha256').update(String(ticks) + TRUSTED_CLIENT_TOKEN).digest('hex').toUpperCase();
}

function escapeXml(text) {
  return String(text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function synthesizeOnce(text, voice, lang, timeoutMs, prosody) {
  return new Promise((resolve, reject) => {
    const connId = crypto.randomUUID().replace(/-/g, '');
    const url = WSS_URL +
      '?Ocp-Apim-Subscription-Key=' + TRUSTED_CLIENT_TOKEN +
      '&Sec-MS-GEC=' + secMsGec() +
      '&Sec-MS-GEC-Version=' + GEC_VERSION +
      '&ConnectionId=' + connId;
    const ws = new WebSocket(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0',
        'Origin': 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
        'Accept-Language': 'en-US,en;q=0.9',
        'Cookie': 'MUID=' + crypto.randomBytes(16).toString('hex').toUpperCase(),
        'Pragma': 'no-cache',
        'Cache-Control': 'no-cache'
      }
    });
    const parts = [];
    let done = false;
    const timer = setTimeout(() => finish(new Error('tts_timeout')), timeoutMs);
    function finish(err, buf) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { ws.close(); } catch (e) {}
      if (err) reject(err); else resolve(buf);
    }
    ws.on('open', () => {
      const ts = new Date().toISOString();
      ws.send('X-Timestamp:' + ts + '\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n' +
        '{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"' + OUTPUT_FORMAT + '"}}}}');
      const ssml = '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="' + lang + '">' +
        '<voice name="' + voice + '"><prosody pitch="' + prosody.pitch + '" rate="' + prosody.rate + '" volume="' + prosody.volume + '">' +
        escapeXml(text) + '</prosody></voice></speak>';
      ws.send('X-RequestId:' + connId + '\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:' + ts + 'Z\r\nPath:ssml\r\n\r\n' + ssml);
    });
    ws.on('message', (data, isBinary) => {
      if (!isBinary) {
        if (data.toString().includes('Path:turn.end')) {
          const buf = Buffer.concat(parts);
          if (buf.length > 500) finish(null, buf);
          else finish(new Error('tts_no_audio'));
        }
      } else if (data.length > 2) {
        const headerLen = data.readUInt16BE(0);
        if (data.slice(2, 2 + headerLen).toString().includes('Path:audio')) {
          parts.push(data.slice(2 + headerLen));
        }
      }
    });
    ws.on('error', (e) => finish(e));
    ws.on('unexpected-response', (req, res) => finish(new Error('tts_http_' + res.statusCode)));
    ws.on('close', () => { if (!done) finish(new Error('tts_closed')); });
  });
}

async function synthesize(text, langCode) {
  const code = VOICES[langCode] ? langCode : 'uz';
  const voice = VOICES[code];
  const xmlLang = code === 'uz' ? 'uz-UZ' : code === 'ru' ? 'ru-RU' : 'en-US';
  const spoken = normalizeForSpeech(text, code);
  try {
    return await synthesizeOnce(spoken, voice, xmlLang, 20000, PROSODY[code]);
  } catch (e) {
    // Bir marta qayta urinish — vaqtinchalik uzilishlar ko'p bo'ladi
    return synthesizeOnce(spoken, voice, xmlLang, 20000, PROSODY[code]);
  }
}

// Zaxira: Google Translate TTS (o'zbek ovozi yo'q — uz uchun turkcha o'qiydi,
// ru/en o'z tilida). Faqat Edge ishlamay qolganda.
async function googleFallback(text, langCode) {
  const tl = langCode === 'ru' ? 'ru' : langCode === 'en' ? 'en' : 'tr';
  const chunks = [];
  let rest = String(text).trim();
  while (rest.length > 180) {
    let cut = rest.lastIndexOf(' ', 180);
    if (cut < 60) cut = 180;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  const parts = [];
  for (const chunk of chunks) {
    const url = 'https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=' + tl +
      '&q=' + encodeURIComponent(chunk);
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/143 Mobile Safari/537.36' },
      signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) throw new Error('gtts_http_' + res.status);
    parts.push(Buffer.from(await res.arrayBuffer()));
  }
  const buf = Buffer.concat(parts);
  if (buf.length < 500) throw new Error('gtts_no_audio');
  return buf;
}

module.exports = { synthesize, googleFallback, VOICES, PROSODY, OUTPUT_FORMAT, normalizeForSpeech, uzNumber };
