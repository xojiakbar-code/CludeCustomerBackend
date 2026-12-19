// Luna ovozi (server TTS): POST /api/tts {text, lang} -> audio/mpeg
// Telefonlarda brauzer ovozi chiqmagani uchun audio serverda yasaladi.
// Tartib: Edge TTS (o'zbek ayol ovozi) -> Google TTS zaxira -> frontend speechSynthesis.
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { authAdminCustomer } = require('../middleware/auth');
const { synthesize, googleFallback, VOICES, PROSODY } = require('../services/edgeTts');

const VERSION = 'luna-tts2-20261219';
const cache = new Map(); // hash -> Buffer (eng ko'pi 100 ta)
const CACHE_MAX = 100;

router.get('/diag', (req, res) => {
  res.set('X-TTS-Version', VERSION);
  res.json({ success: true, version: VERSION, voices: VOICES, prosody: PROSODY });
});

router.post('/', authAdminCustomer, async (req, res) => {
  res.set('X-TTS-Version', VERSION);
  try {
    const text = String((req.body && req.body.text) || '').replace(/\s+/g, ' ').trim().slice(0, 1200);
    const lang = ['uz', 'ru', 'en'].includes(req.body && req.body.lang) ? req.body.lang : 'uz';
    if (!text) return res.status(400).json({ success: false, message: 'Matn yo\'q' });

    const key = crypto.createHash('sha256').update(VERSION + '|' + lang + '|' + text).digest('hex');
    let buf = cache.get(key);
    let source = 'cache';
    if (!buf) {
      try {
        buf = await synthesize(text, lang);
        source = 'edge';
      } catch (e) {
        console.error('TTS edge xato:', e.message);
        buf = await googleFallback(text, lang);
        source = 'google';
      }
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
      cache.set(key, buf);
    }
    res.set('Content-Type', 'audio/mpeg');
    res.set('Content-Length', String(buf.length));
    res.set('X-TTS-Source', source);
    res.set('Cache-Control', 'private, max-age=3600');
    return res.send(buf);
  } catch (e) {
    console.error('TTS xato:', e.message);
    return res.status(502).json({ success: false, message: 'Ovoz yasalmedi', error: e.message });
  }
});

module.exports = router;
