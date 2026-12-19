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
// Birinchi (salom) videodagi ovozga yaqinlashtirish: yosh ayol ovozi,
// o'rtacha balandlik ~250 Hz, jonliroq sur'at. Madina ovozi pastroq
// bo'lgani uchun pitch ko'tariladi, sur'at biroz tezlashtiriladi.
const PROSODY = {
  uz: { pitch: '+35Hz', rate: '+4%', volume: '+12%' },
  ru: { pitch: '+25Hz', rate: '+2%', volume: '+10%' },
  en: { pitch: '+25Hz', rate: '+2%', volume: '+10%' }
};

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
        '{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}');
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
  try {
    return await synthesizeOnce(text, voice, xmlLang, 20000, PROSODY[code]);
  } catch (e) {
    // Bir marta qayta urinish — vaqtinchalik uzilishlar ko'p bo'ladi
    return synthesizeOnce(text, voice, xmlLang, 20000, PROSODY[code]);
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

module.exports = { synthesize, googleFallback, VOICES, PROSODY };
