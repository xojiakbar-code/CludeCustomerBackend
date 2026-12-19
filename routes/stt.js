// Luna ovozi -> matn (server STT): POST /api/stt {audio(base64), mime, lang} -> {text}
// O'rnatilgan PWA/TWA ichida brauzer SpeechRecognition ko'pincha yo'q yoki
// 'service-not-allowed' beradi (ruxsat berilgan bo'lsa ham). Shunda frontend
// MediaRecorder bilan yozib shu yerga yuboradi. Tartib: Groq Whisper (bepul)
// -> Gemini audio -> OpenAI transkripsiya. Kalitlar Luna sozlamalaridan olinadi.
const express = require('express');
const router = express.Router();
const { supabase } = require('../config/supabase');
const { authAdminCustomer } = require('../middleware/auth');
const { decryptToken } = require('../utils/tokenHelpers');

const VERSION = 'luna-stt2-20261219';
let lastStt = null;
const MAX_BYTES = 4 * 1024 * 1024;

async function providerKeys(userId) {
  const { data } = await supabase.from('admincustomers').select('telegramsettings').eq('id', String(userId)).maybeSingle();
  let s = (data && data.telegramsettings) || {};
  if (typeof s === 'string') { try { s = JSON.parse(s) || {}; } catch (e) { s = {}; } }
  const ai = (s && typeof s.ai === 'object' && s.ai) || {};
  const out = {};
  if (ai.keys && typeof ai.keys === 'object') {
    for (const p of ['groq', 'gemini', 'openai']) {
      if (ai.keys[p] && ai.keys[p].keyEnc) out[p] = { key: decryptToken(ai.keys[p].keyEnc) || '', model: ai.keys[p].model || '' };
    }
  }
  if (ai.keyEnc && ai.provider && !out[ai.provider]) {
    out[ai.provider] = { key: decryptToken(ai.keyEnc) || '', model: ai.model || '' };
  }
  for (const p of Object.keys(out)) if (!out[p].key) delete out[p];
  return out;
}

function extOf(mime) {
  if (/mp4|m4a/.test(mime)) return 'm4a';
  if (/ogg/.test(mime)) return 'ogg';
  if (/wav/.test(mime)) return 'wav';
  if (/mpeg|mp3/.test(mime)) return 'mp3';
  return 'webm';
}

async function whisperCompat(url, key, model, buf, mime, lang) {
  const fd = new FormData();
  fd.append('file', new Blob([buf], { type: mime || 'audio/webm' }), 'voice.' + extOf(mime || ''));
  fd.append('model', model);
  if (lang) fd.append('language', lang);
  fd.append('response_format', 'json');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 45000);
  try {
    const r = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + key }, body: fd, signal: ctrl.signal });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error('stt_' + r.status + ' ' + String((j && j.error && j.error.message) || '').slice(0, 160));
    return String((j && j.text) || '').trim();
  } finally { clearTimeout(timer); }
}

async function geminiStt(key, savedModel, buf, mime, lang) {
  const langName = lang === 'ru' ? 'Russian' : lang === 'en' ? 'English' : 'Uzbek';
  const models = [];
  if (savedModel && /flash/i.test(savedModel)) models.push(savedModel);
  for (const m of ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen']) if (!models.includes(m)) models.push(m);
  let lastErr = null;
  for (const model of models) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 45000);
    try {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [{ parts: [
            { inline_data: { mime_type: mime || 'audio/webm', data: buf.toString('base64') } },
            { text: 'Transcribe this speech exactly in ' + langName + '. Output only the transcript text, no quotes, no explanation. If there is no speech, output nothing.' }
          ] }],
          generationConfig: { temperature: 0 }
        }),
        signal: ctrl.signal
      });
      const j = await r.json().catch(() => null);
      if (!r.ok) { lastErr = new Error('gemini_stt_' + r.status); continue; }
      const parts = (((j || {}).candidates || [])[0] || {}).content?.parts || [];
      return parts.map(p => p.text || '').join(' ').replace(/\s+/g, ' ').trim();
    } catch (e) { lastErr = e; } finally { clearTimeout(timer); }
  }
  throw lastErr || new Error('gemini_stt_failed');
}

router.get('/diag', (req, res) => {
  res.set('X-STT-Version', VERSION);
  res.json({ success: true, version: VERSION, last: lastStt });
});

router.post('/', authAdminCustomer, async (req, res) => {
  res.set('X-STT-Version', VERSION);
  try {
    const b64 = String((req.body && req.body.audio) || '');
    const mime = String((req.body && req.body.mime) || 'audio/webm').split(';')[0].trim() || 'audio/webm';
    const lang = ['uz', 'ru', 'en'].includes(req.body && req.body.lang) ? req.body.lang : 'uz';
    if (!b64) return res.status(400).json({ success: false, message: 'Audio yo\'q' });
    const buf = Buffer.from(b64, 'base64');
    if (!buf.length || buf.length > MAX_BYTES) return res.status(400).json({ success: false, message: 'Audio hajmi noto\'g\'ri' });

    const keys = await providerKeys(req.userId);
    const attempts = [];
    if (keys.groq) attempts.push(['groq', () => whisperCompat('https://api.groq.com/openai/v1/audio/transcriptions', keys.groq.key, 'whisper-large-v3-turbo', buf, mime, lang)]);
    if (keys.gemini) attempts.push(['gemini', () => geminiStt(keys.gemini.key, keys.gemini.model, buf, mime, lang)]);
    if (keys.openai) attempts.push(['openai', () => whisperCompat('https://api.openai.com/v1/audio/transcriptions', keys.openai.key, 'gpt-4o-mini-transcribe', buf, mime, lang)]);
    console.log('STT request bytes='+buf.length+' mime='+mime+' lang='+lang+' providers='+attempts.map(a=>a[0]).join(','));
    if (!attempts.length) { lastStt={at:new Date().toISOString(),ok:false,code:'no_key',bytes:buf.length,mime,lang}; return res.status(400).json({ success: false, message: 'STT uchun AI kalit ulanmagan', code: 'no_key' }); }

    let lastErr = null;
    for (const [name, fn] of attempts) {
      try {
        const text = await fn();
        lastStt={at:new Date().toISOString(),ok:true,source:name,chars:text.length,bytes:buf.length,mime,lang}; console.log('STT ok source='+name+' chars='+text.length);
        return res.json({ success: true, text, source: name, version: VERSION });
      } catch (e) {
        lastErr = e;
        lastStt={at:new Date().toISOString(),ok:false,source:name,error:String(e.message||e).slice(0,220),bytes:buf.length,mime,lang}; console.error('STT ' + name + ' xato:', e.message);
      }
    }
    return res.status(502).json({ success: false, message: 'Ovoz matnga aylanmadi', error: lastErr && lastErr.message });
  } catch (e) {
    console.error('STT xato:', e.message);
    return res.status(502).json({ success: false, message: 'Ovoz matnga aylanmadi', error: e.message });
  }
});

module.exports = router;
