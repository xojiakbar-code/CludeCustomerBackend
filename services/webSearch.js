// Luna veb qidiruv: kalitsiz manbalar (DuckDuckGo, Bing, Wikipedia, Yandex)
// Maqsad: faktik/joriy savollarga real vaqt ma'lumoti + manba havolalari.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

async function fetchText(url, fetchImpl, headers = {}, ms = 6000) {
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await (fetchImpl || fetch)(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'uz,ru;q=0.9,en;q=0.8', ...headers }, signal: ctrl.signal, redirect: 'follow' });
    if (!r.ok) return null;
    return await r.text();
  } catch (e) { return null; } finally { clearTimeout(t); }
}
const decodeEntities = s => String(s || '')
  .replace(/&quot;/g, '"').replace(/&#x27;|&#39;|&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
  .replace(/&#(\d+);/g, (m, n) => { try { return String.fromCodePoint(+n); } catch (e) { return ''; } })
  .replace(/&amp;/g, '&');
const stripTags = s => decodeEntities(String(s || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const domainOf = url => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };
function cleanUrl(u) {
  let url = decodeEntities(u || '');
  // DuckDuckGo redirect: //duckduckgo.com/l/?uddg=<encoded>
  const m = url.match(/[?&]uddg=([^&]+)/);
  if (m) { try { url = decodeURIComponent(m[1]); } catch (e) {} }
  const bm = url.match(/[?&]u=a1([^&]+)/);
  if (bm) { try { url = Buffer.from(bm[1], 'base64url').toString(); } catch (e) {} }
  if (url.startsWith('//')) url = 'https:' + url;
  return url;
}
const mk = (title, url, snippet, source) => {
  url = cleanUrl(url);
  if (!/^https?:\/\//.test(url)) return null;
  return { title: stripTags(title).slice(0, 160), url, domain: domainOf(url), snippet: stripTags(snippet).slice(0, 320), source };
};

async function ddgSearch(q, fetchImpl) {
  const html = await fetchText('https://lite.duckduckgo.com/lite/?q=' + encodeURIComponent(q), fetchImpl, { 'Accept-Language': 'en-US,en;q=0.9,uz;q=0.8' });
  if (!html) return [];
  const out = [];
  const re = /<a[^>]+href="([^"]+)"[^>]*class='result-link'[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:class='result-snippet'[^>]*>([\s\S]*?)<\/td>)?/g;
  for (const m of html.matchAll(re)) {
    const item = mk(m[2], m[1], m[3] || '', 'DuckDuckGo');
    if (item && !/duckduckgo\.com/.test(item.domain)) out.push(item);
  }
  return out;
}
async function bingSearch(q, fetchImpl) {
  const html = await fetchText('https://www.bing.com/search?q=' + encodeURIComponent(q) + '&count=10&setlang=en', fetchImpl, { 'Accept-Language': 'en-US,en;q=0.9' });
  if (!html) return [];
  const out = [];
  for (const block of html.split(/<li class="b_algo"/).slice(1)) {
    const a = block.match(/<h2[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!a) continue;
    const p = block.match(/<p[^>]*>([\s\S]*?)<\/p>/);
    const item = mk(a[2], a[1], p ? p[1] : '', 'Bing');
    if (item && !/bing\.com|microsoft\.com/.test(item.domain) && item.snippet) out.push(item);
  }
  return out;
}
async function wikiSearch(q, fetchImpl) {
  const out = [];
  for (const lang of ['uz','en']) {
    const txt = await fetchText(`https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=3&format=json`, fetchImpl, { 'User-Agent': 'CludeCRM-Luna/1.0' }, 3000);
    let j = null; try { j = txt && JSON.parse(txt); } catch (e) {}
    for (const r of (j?.query?.search || [])) {
      const item = mk(r.title + ' — Wikipedia', `https://${lang}.wikipedia.org/wiki/` + encodeURIComponent(r.title.replace(/ /g, '_')), r.snippet, 'Wikipedia');
      if (item) out.push(item);
    }
  }
  return out;
}
async function yandexSearch(q, fetchImpl) {
  const html = await fetchText('https://yandex.com/search/?text=' + encodeURIComponent(q), fetchImpl, { 'Accept-Language': 'ru,en;q=0.8' }, 3500);
  if (!html || /showcaptcha/i.test(html)) return [];
  const out = [];
  for (const m of html.matchAll(/<a[^>]+class="[^"]*Link[^"]*"[^>]+href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const item = mk(m[2], m[1], '', 'Yandex');
    if (item && item.title.length > 12 && !/yandex\.|enable-javascript/.test(item.domain)) out.push(item);
    if (out.length >= 8) break;
  }
  return out;
}

async function braveSearch(q, fetchImpl) {
  const html = await fetchText('https://search.brave.com/search?q=' + encodeURIComponent(q) + '&source=web', fetchImpl, { 'Accept-Language': 'uz,ru;q=0.9,en;q=0.8' }, 4500);
  if (!html || !html.includes('search-snippet-title')) return [];
  const out = [];
  for (const block of html.split(/class="snippet[ "]/).slice(1)) {
    const t = block.match(/search-snippet-title[^>]*title="([^"]+)"/);
    const cite = block.match(/<cite[^>]*>([\s\S]*?)<\/cite>/);
    if (!t || !cite) continue;
    const citeText = stripTags(cite[1]).replace(/^https?:\/\//,'');
    const parts = citeText.split('›').map(x=>x.trim()).filter(Boolean);
    const domain = (parts[0]||'').replace(/\s+/g,'');
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) continue;
    const path = parts.slice(1).join('/').replace(/\s+/g,'-').replace(/[^a-z0-9\/_-]/gi,'');
    const url = 'https://' + domain + (path ? '/' + path : '');
    const sn = block.match(/generic-snippet[\s\S]*?<div class="content[^"]*"[^>]*>([\s\S]*?)<\/div>/);
    const item = mk(t[1], url, sn ? sn[1] : '', 'Brave');
    if (item && item.title.length > 3) out.push(item);
    if (out.length >= 10) break;
  }
  return out;
}

// So'rov variantlari: typo tuzatish + o'zbekcha rasmiy variantlar + inglizcha
function fixUzTypos(s){
  return String(s||'')
    .replace(/\btuani\b/gi,'tumani').replace(/\btuan\b/gi,'tuman')
    .replace(/\bviloyat\b/gi,'viloyati').replace(/\bhokmi\b/gi,'hokimi')
    .replace(/\bhokim kim\b/gi,'hokimi kim').replace(/\brahbari kim\b/gi,'rahbari kim')
    .replace(/[’‘`ʻʼ]/g,"'");
}
function webVariants(q) {
  const raw = String(q || '').trim();
  const s = fixUzTypos(raw);
  const variants = [s];
  const isUzOfficial = /hokim|rahbar|tuman|viloyat|shahar|vazir|prezident|deputat|mahalla/i.test(s);
  if (isUzOfficial) {
    const base = s.replace(/\s+kim\s*\??$/i,'').trim();
    variants.push(base + ' hokimligi rahbariyat');
    variants.push(base + ' site:gov.uz');
    variants.push(base + ' site:kun.uz OR site:zamon.uz OR site:daryo.uz');
    variants.push(base + ' site:gazeta.uz OR site:bbc.com');
  }
  const en = s
    .replace(/qaysi kompaniyaga tegishli|qaysi kompaniya|kimga tegishli|kim yaratgan|kim asos solgan/gi, 'company owner founded by')
    .replace(/qancha bepul beradi|qancha bepul|bepul tarif|bepul limiti/gi, 'free tier limits')
    .replace(/narxi qancha|narxi|qancha turadi/gi, 'price pricing')
    .replace(/qachon chiqdi|qachon chiqarilgan/gi, 'release date launched')
    .replace(/aholi soni|aholisi/gi, 'population')
    .replace(/statistika/gi, 'statistics');
  if (en.toLowerCase() !== s.toLowerCase()) variants.push(en);
  else if (!isUzOfficial && /[a-z]/i.test(s) && !/\b(company|price|free|statistics|population)\b/i.test(s)) variants.push(s + ' official');
  return [...new Set(variants)].slice(0, isUzOfficial ? 5 : 2);
}

const CACHE = new Map();
async function webSearch(query, count, fetchImpl, onProgress) {
  const q = String(query || '').trim();
  if (!q) return [];
  const n = Math.max(1, Math.min(10, Number(count) || 8));
  const cacheKey = q.toLowerCase();
  const cached = CACHE.get(cacheKey);
  if (cached && Date.now() - cached.at < 1800e3) {
    if (onProgress) onProgress({ label: 'Internetdan qidiryapman (keshdan)', source: 'Kesh' });
    return cached.results.slice(0, n);
  }
  const variants = webVariants(q);
  if (onProgress) onProgress({ label: `Internetdan qidiryapman: "${q.slice(0, 60)}"`, source: 'Brave / Google-uslub / Kun.uz / Gov.uz' });
  const jobs = [];
  const addJob = (name, promise) => jobs.push(promise.then(r => {
    if (onProgress) onProgress({ label: `${name} tayyor: ${r.length} ta natija`, source: name });
    return r.map((x, i) => ({ ...x, _rank: i }));
  }).catch(() => []));
  variants.forEach((v, vi) => {
    if (vi < 2) addJob('Brave', braveSearch(v, fetchImpl));
    if (vi < 3) addJob('DuckDuckGo', ddgSearch(v, fetchImpl));
    if (vi < 1) addJob('Bing', bingSearch(v, fetchImpl));
    if (vi === 0) { addJob('Wikipedia', wikiSearch(v, fetchImpl)); addJob('Yandex', yandexSearch(v, fetchImpl)); }
    if (vi === 1) addJob('Yandex', yandexSearch(v, fetchImpl));
  });
  const collected = [];
  await Promise.race([
    Promise.all(jobs.map(j => j.then(r => collected.push(...r)))),
    new Promise(rs => setTimeout(rs, 12000))
  ]);
  // Qattiq relevance: asosiy kalit so'z (eng uzun/aniq) yo'q natija — axlat, tashlanadi
  const normAll = x => String(x||'').toLowerCase().replace(/ş/g,'sh').replace(/ğ/g,'g').replace(/ö/g,'o').replace(/ü/g,'u').replace(/ç/g,'ch').replace(/[’‘`ʻʼ']/g,'').replace(/[^a-z0-9 ]/g,' ');
  const stop = new Set(['tumani','tuman','viloyati','viloyat','hokimi','hokim','rahbari','rahbar','kim','qaysi','qancha','2025','2026','2024','official','site','gov','kun','gazeta','zamon','daryo','bbc','rahbariyat','hokimligi']);
  const keyTerms = [...new Set(normAll(fixUzTypos(q)).split(/\s+/).filter(w => w.length >= 4 && !stop.has(w) && !/^\d+$/.test(w)))];
  const stem = w => w.slice(0, Math.max(5, w.length - 2));
  const isRelevant = r => {
    if (!keyTerms.length) return true;
    const hay = normAll(r.title + ' ' + r.url + ' ' + r.snippet);
    // Eng aniq (eng uzun) atama majburiy; qolganlaridan kamida bittasi yoki rasmiy .uz manba
    const main = [...keyTerms].sort((a,b)=>b.length-a.length)[0];
    if (!hay.includes(stem(main))) return false;
    const hits = keyTerms.filter(w => hay.includes(stem(w))).length;
    return hits >= Math.min(2, keyTerms.length) || /\.uz$/.test(r.domain) || /bbc\.com$/.test(r.domain);
  };
  let relevant = collected.filter(isRelevant);
  if (relevant.length < 3) {
    // Sodda so'rov bilan qayta: yillar/ortiqcha so'zlarsiz, Brave+DDG
    const simple = fixUzTypos(q).replace(/\b20\d\d\b/g,'').replace(/\s+/g,' ').trim();
    if (onProgress) onProgress({ label: `Kam natija — sodda so'rov bilan qayta qidiryapman: "${simple.slice(0,50)}"`, source: 'Brave / Kun.uz / Gov.uz' });
    const retryJobs = [braveSearch(simple, fetchImpl), braveSearch(simple + ' site:kun.uz OR site:zamon.uz OR site:gov.uz', fetchImpl), ddgSearch(simple, fetchImpl)];
    const retry = (await Promise.allSettled(retryJobs)).flatMap(r => r.status==='fulfilled' ? r.value.map((x,i)=>({...x,_rank:i})) : []);
    collected.push(...retry);
    relevant = collected.filter(isRelevant);
  }
  collected.length = 0; collected.push(...relevant);
  // Dedupe (URL bo'yicha) + manba xilma-xilligi: bir domendan maks 2 ta
  const seenUrl = new Set(), perDomain = {}, uniq = [];
  const kw = [...new Set((fixUzTypos(q) + ' ' + variants.join(' ')).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !['qaysi','kompaniya','kompaniyaga','tegishli','qancha','beradi','official'].includes(w)))];
  const normUz = x => x.toLowerCase().replace(/ş/g,'sh').replace(/ğ/g,'g').replace(/ö/g,'o').replace(/ü/g,'u').replace(/ç/g,'ch'); const rel = r => { const hay = normUz(r.title + ' ' + r.url + ' ' + r.snippet); const titleHay = normUz(r.title); let sc = -r._rank * 2; let scTitle = 0; for (const w of kw) if (w.length>4 && titleHay.includes(w.slice(0,Math.max(5,w.length-2)))) scTitle += 8; for (const w of kw) { if (hay.includes(w)) sc += 6; } if (/pricing|free|docs|official/.test(hay)) sc += 4; if (/(^|\.)gov\.uz$/.test(r.domain)) sc += 10; if (/^(kun|gazeta|daryo|uza|president|zamon)\.uz$/.test(r.domain)) sc += 18; if (/(^|\.)bbc\.(com|co\.uk)$/.test(r.domain)) sc += 14; if (r.source==='Brave') sc += 6; if (/\.uz$/.test(r.domain)) sc += 5; if (/hokim|rahbariyat/.test(hay)) sc += 6; if (kw.some(w => r.domain.startsWith(w + '.') || r.domain.includes('.' + w + '.'))) sc += 10; if (/wikipedia/.test(r.domain)) sc -= 2; if (!r.snippet && !/\.uz$/.test(r.domain)) sc -= 5; return sc + scTitle; };
  collected.sort((a, b) => rel(b) - rel(a));
  for (const r of collected) {
    const key = r.url.split('#')[0].replace(/\/$/, '').toLowerCase();
    if (seenUrl.has(key)) continue;
    if ((perDomain[r.domain] || 0) >= 2) continue;
    seenUrl.add(key); perDomain[r.domain] = (perDomain[r.domain] || 0) + 1;
    const { _rank, ...rest } = r;
    uniq.push(rest);
  }
  // Rasmiy/yangilik manbasi snippet'siz kelsa (Yandex/gov.uz), sahifani ochib tegishli joyni olamiz
  const enrichTargets = uniq.slice(0, 8).filter(r => /\.uz$/.test(r.domain) && (!r.snippet || r.snippet.length < 60)).sort((a,b)=> (/^(kun|gazeta|daryo)\.uz$/.test(b.domain)?1:0)-(/^(kun|gazeta|daryo)\.uz$/.test(a.domain)?1:0)).slice(0, 3);
  await Promise.all(enrichTargets.map(async r => {
    try {
      const page = await fetchPage(r.url, fetchImpl);
      const text = page.text || '';
      const low = text.toLowerCase();
      let idx = -1;
      for (const w of kw.filter(w => w.length > 4)) { const i = low.indexOf(w.slice(0, Math.max(5, w.length - 2))); if (i >= 0) { idx = i; break; } }
      const start = Math.max(0, (idx < 0 ? 0 : idx) - 40);
      const snip = text.slice(start, start + 520).trim();
      if (snip.length > (r.snippet || '').length) r.snippet = snip;
    } catch (e) {}
  }));
  const results = uniq.slice(0, Math.max(n, 8)).map((r, i) => ({ n: i + 1, ...r }));
  if (results.length) { CACHE.set(cacheKey, { at: Date.now(), results }); if (CACHE.size > 100) CACHE.delete(CACHE.keys().next().value); }
  return results.slice(0, n);
}

function isPrivateHost(host) {
  const h = String(host || '').toLowerCase();
  return h === 'localhost' || /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || h.endsWith('.local') || h.endsWith('.internal');
}
async function fetchPage(url, fetchImpl) {
  let u;
  try { u = new URL(String(url || '')); } catch (e) { throw new Error('Manzil xato'); }
  if (!/^https?:$/.test(u.protocol) || isPrivateHost(u.hostname)) throw new Error('Bu manzilga ruxsat yo\'q');
  const html = await fetchText(u.href, fetchImpl, {}, 8000);
  if (!html) throw new Error('Sahifani ochib bo\'lmadi: ' + u.hostname);
  const title = stripTags((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
  const main = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ').replace(/<header[\s\S]*?<\/header>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  const text = stripTags(main).slice(0, 6000);
  return { title: title.slice(0, 160), url: u.href, domain: domainOf(u.href), text };
}

module.exports = { webSearch, fetchPage, webVariants, fixUzTypos, ddgSearch, bingSearch, braveSearch, wikiSearch, stripTags };
