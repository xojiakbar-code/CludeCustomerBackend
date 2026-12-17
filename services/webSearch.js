// Luna veb qidiruv: kalitsiz manbalar (DuckDuckGo, Bing, Wikipedia, Yandex)
// Maqsad: faktik/joriy savollarga real vaqt ma'lumoti + manba havolalari.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

async function fetchText(url, fetchImpl, headers = {}, ms = 6000, debug, label) {
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), ms);
  const t0 = Date.now();
  try {
    const r = await (fetchImpl || fetch)(url, { headers: {
      'User-Agent': UA,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'uz,ru;q=0.9,en;q=0.8',
      'sec-ch-ua': '"Chromium";v="131", "Google Chrome";v="131"',
      'sec-ch-ua-mobile': '?0', 'sec-ch-ua-platform': '"Windows"',
      'Upgrade-Insecure-Requests': '1',
      ...headers }, signal: ctrl.signal, redirect: 'follow' });
    const text = await r.text();
    if (debug) debug.push({ source: label || 'fetch', status: r.status, ms: Date.now()-t0, bytes: text.length, captcha: /showcaptcha|are you a robot|unusual traffic/i.test(text.slice(0,4000)) });
    if (!r.ok) return null;
    return text;
  } catch (e) {
    if (debug) debug.push({ source: label || 'fetch', status: 0, ms: Date.now()-t0, error: e.name === 'AbortError' ? 'timeout' : String(e.message||e).slice(0,80) });
    return null;
  } finally { clearTimeout(t); }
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

async function ddgSearch(q, fetchImpl, opts={}) {
  const html = await fetchText('https://lite.duckduckgo.com/lite/?q=' + encodeURIComponent(q), fetchImpl, { 'Accept-Language': 'en-US,en;q=0.9,uz;q=0.8', Referer: 'https://duckduckgo.com/' }, opts.ms||3500, opts.debug, 'DuckDuckGo');
  if (!html) return [];
  const out = [];
  const re = /<a[^>]+href="([^"]+)"[^>]*class='result-link'[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:class='result-snippet'[^>]*>([\s\S]*?)<\/td>)?/g;
  for (const m of html.matchAll(re)) {
    const item = mk(m[2], m[1], m[3] || '', 'DuckDuckGo');
    if (item && !/duckduckgo\.com/.test(item.domain)) out.push(item);
  }
  return out;
}
async function bingSearch(q, fetchImpl, opts={}) {
  const html = await fetchText('https://www.bing.com/search?q=' + encodeURIComponent(q) + '&count=10&setlang=en', fetchImpl, { 'Accept-Language': 'en-US,en;q=0.9', Referer: 'https://www.bing.com/' }, opts.ms||3500, opts.debug, 'Bing');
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
async function wikiSearch(q, fetchImpl, opts={}) {
  const out = [];
  for (const lang of ['uz','en']) {
    const txt = await fetchText(`https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=3&format=json`, fetchImpl, { 'User-Agent': 'CludeCRM-Luna/1.0' }, Math.min(2500, opts.ms||2500), opts.debug, 'Wikipedia');
    let j = null; try { j = txt && JSON.parse(txt); } catch (e) {}
    for (const r of (j?.query?.search || [])) {
      if (/\((aniqlashtirish|disambiguation|значения)\)/i.test(r.title) || /may also refer to|most commonly refers to/i.test(stripTags(r.snippet))) continue;
      const item = mk(r.title + ' — Wikipedia', `https://${lang}.wikipedia.org/wiki/` + encodeURIComponent(r.title.replace(/ /g, '_')), r.snippet, 'Wikipedia');
      if (item) out.push(item);
    }
  }
  return out;
}
// Umumiy faktik savol: "Elon Musk kim" -> "Elon Musk" ("kim" Kim Kardashian bo'lib ketardi)
function isUzOfficialQuery(q){ return /hokim|rahbar|tuman|viloyat|shahar hokimi|vazir|prezident|deputat|mahalla/i.test(fixUzTypos(String(q||''))); }
function cleanGeneralQuery(q){
  let s = fixUzTypos(String(q||'')).replace(/[?.,!]+/g,' ').replace(/\s+/g,' ').trim();
  // Ruscha: "Кто такой Илон Маск" -> "Илон Маск", "Что такое фотосинтез" -> "фотосинтез"
  s = s.replace(/^(кто|что)\s+(такой|такая|такое|такие)\s+/i,'').replace(/^(кто|что|когда|где|сколько|почему|какой|какая)\s+/i,'');
  // "X haqida ma'lumot ber" -> X ; "X aholisi qancha" -> X
  s = s.replace(/\s+haqida\s+(ma'lumot|malumot|info).*$/i,'').replace(/\s+(aholisi|aholi soni|population).*$/i,'');
  // "SpaceX kim asos solgan" -> SpaceX ; "Samarqand qachon tashkil topgan" -> Samarqand
  s = s.replace(/\s+(kim\s+)?(asos solgan|asoschisi|yaratgan|tashkil topgan|tashkil etilgan|qachon.*)$/i,'');
  // Savol so'zi FAQAT oxirida olib tashlanadi: "Kim Kardashian kim" -> "Kim Kardashian"
  for (let i=0;i<3;i++) s = s.replace(/\s+(kim|nima|qachon|qayerda|qayer|qaysi|qancha|nechta|necha|nega|qanday|who|what|when|where|which|why|how)$/i,'').trim();
  return s;
}
// Disambiguation (aniqlashtirish) sahifasi javob bo'lmaydi:
// "Meta" en = disambiguation, uz = Italiya kommunasi — ikkalasi ham xato,
// to'g'risi "Meta Platforms". Bunday sahifa o'tkazib yuboriladi.
const DISAMBIG_RE = /may also refer to|most commonly refers to|aniqlashtirish|bir nechta ma'no|значения|неоднозначность/i;
const isDisambigPage = page => !!page && ((page.pageprops && 'disambiguation' in page.pageprops) || DISAMBIG_RE.test(page.extract || '') || /\((aniqlashtirish|disambiguation|значения)\)/i.test(page.title || ''));
async function wikiPage(lang, title, fetchImpl, opts={}) {
  const api = `https://${lang}.wikipedia.org/w/api.php?action=query&prop=extracts|pageimages|info|pageprops&ppprop=disambiguation&exintro=1&explaintext=1&inprop=url&pithumbsize=900&redirects=1&format=json&titles=` + encodeURIComponent(title);
  const txt = await fetchText(api, fetchImpl, { 'User-Agent': 'CludeCRM-Luna/1.0' }, Math.min(3000, opts.ms||3000), opts.debug, 'Wikipedia');
  let j=null; try{ j=txt&&JSON.parse(txt); }catch(e){}
  return Object.values(j?.query?.pages||{}).find(x=>x && !x.missing && x.extract) || null;
}
async function wikiSearchTitles(lang, entity, fetchImpl, opts={}) {
  const st = await fetchText(`https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(entity)}&srlimit=6&format=json`, fetchImpl, { 'User-Agent': 'CludeCRM-Luna/1.0' }, Math.min(2500, opts.ms||2500), opts.debug, 'Wikipedia');
  let sj=null; try{ sj=st&&JSON.parse(st); }catch(e){}
  return (sj?.query?.search||[]).map(r=>r.title).filter(Boolean);
}
// Wikipedia uz/en summary API: intro + rasm (umumiy shaxs/joy/tushuncha)
async function wikiSummary(q, fetchImpl, opts={}) {
  const entity = cleanGeneralQuery(q);
  if (!entity || entity.split(/\s+/).length > 6) return [];
  const langs = /[\u0400-\u04FF]/.test(entity) ? ['ru','uz','en'] : ['uz','en'];
  const exact = {};
  await Promise.all(langs.map(async lang => { exact[lang] = await wikiPage(lang, entity, fetchImpl, opts); }));
  const pages = {};
  // Biror tilda disambiguation bo'lsa nom ko'p ma'noli: hamma tilda eng
  // mashhur ma'noni olamiz (Meta -> Meta Platforms), boshqa tildagi
  // tasodifiy ma'no (Italiya kommunasi) ham javob bo'lmaydi.
  const ambiguous = langs.some(l => isDisambigPage(exact[l]));
  if (ambiguous) {
    let bestTitle = entity.toLowerCase() === 'meta' ? 'Meta Platforms' : '';
    if (!bestTitle) {
      const cand = [];
      await Promise.all(langs.map(async lang => {
        (await wikiSearchTitles(lang, entity, fetchImpl, opts)).forEach((t, i) => {
          const lt = t.toLowerCase(), le = entity.toLowerCase();
          if (lt === le || !lt.startsWith(le + ' ') || /\((aniqlashtirish|disambiguation|значения)\)/i.test(t)) return;
          let sc = 10 - i;
          if (/\b(platforms|inc\.?|company|corporation|technologies|group)\b/i.test(t)) sc += 12;
          if (/\(/.test(t)) sc -= 5;
          if (t.split(/\s+/).length === 2) sc += 3;
          cand.push({ t, sc });
        });
      }));
      cand.sort((a,b)=>b.sc-a.sc);
      bestTitle = cand[0]?.t || '';
    }
    if (bestTitle) await Promise.all(langs.map(async lang => { pages[lang] = await wikiPage(lang, bestTitle, fetchImpl, opts); }));
  } else {
    await Promise.all(langs.map(async lang => {
      let page = exact[lang];
      if (!page) { // aniq sarlavha topilmasa qidirib mosini olamiz (disambiguation emas)
        const _titles=(await wikiSearchTitles(lang, entity, fetchImpl, opts)).sort((a,b)=>{const sc=t=>{const tw=t.toLowerCase().split(/\s+/);const et=entity.toLowerCase().split(/\s+/);let v=et.filter(e=>tw.some(w=>w.startsWith(e))).length*10-tw.length; if(/\bvs\.?\b|versus|jang/i.test(t))v-=20; return v;};return sc(b)-sc(a);});
        for (const title of _titles) {
          const _et=entity.toLowerCase().split(/\s+/); if (title.toLowerCase().split(/\s+/).filter(w=>_et.some(e=>w.startsWith(e)||e.startsWith(w))).length < Math.min(2,_et.length)) continue; // mark zuck -> Mark Zuckerberg
          page = await wikiPage(lang, title, fetchImpl, opts);
          if (page && !isDisambigPage(page) && !/\bvs\.?\b|versus/i.test(page.title||'')) break;
          page = null;
        }
      }
      pages[lang] = page;
    }));
  }
  const out = [];
  for (const lang of langs) {
    const page = pages[lang];
    if (!page || isDisambigPage(page)) continue;
    const item = mk(page.title + ' — Wikipedia', page.fullurl || `https://${lang}.wikipedia.org/wiki/`+encodeURIComponent(page.title.replace(/ /g,'_')), page.extract, 'Wikipedia');
    if (item) { item.snippet = stripTags(page.extract).slice(0, 900); item.image = page.thumbnail?.source || page.original?.source || ''; item.lang = lang; out.push(item); }
  }
  const _ord=/[\u0400-\u04FF]/.test(entity)?{ru:0,uz:1,en:2}:{uz:0,en:1,ru:2}; return out.sort((a,b)=>(_ord[a.lang]??3)-(_ord[b.lang]??3));
}
async function yandexSearch(q, fetchImpl, opts={}) {
  const html = await fetchText('https://yandex.com/search/?text=' + encodeURIComponent(q), fetchImpl, { 'Accept-Language': 'ru,en;q=0.8', Referer: 'https://yandex.com/' }, opts.ms||3500, opts.debug, 'Yandex');
  if (!html || /showcaptcha/i.test(html)) return [];
  const out = [];
  for (const m of html.matchAll(/<a[^>]+class="[^"]*Link[^"]*"[^>]+href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const item = mk(m[2], m[1], '', 'Yandex');
    if (item && item.title.length > 12 && !/yandex\.|enable-javascript/.test(item.domain)) out.push(item);
    if (out.length >= 8) break;
  }
  return out;
}

async function braveSearch(q, fetchImpl, opts={}) {
  const html = await fetchText('https://search.brave.com/search?q=' + encodeURIComponent(q) + '&source=web', fetchImpl, { 'Accept-Language': 'uz,ru;q=0.9,en;q=0.8', Referer: 'https://search.brave.com/' }, opts.ms||3500, opts.debug, 'Brave');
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

async function bingRssSearch(q, fetchImpl, opts={}) {
  const xml = await fetchText('https://www.bing.com/search?format=rss&cc=uz&setlang=uz&q=' + encodeURIComponent(q), fetchImpl, { 'Accept-Language': 'uz,ru;q=0.9,en;q=0.8', Referer: 'https://www.bing.com/' }, opts.ms||3000, opts.debug, 'BingRSS');
  if (!xml) return [];
  const out=[]; const unCdata=x=>String(x||'').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1');
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const b=m[1];
    const t=(b.match(/<title>([\s\S]*?)<\/title>/)||[])[1];
    const l=(b.match(/<link>([\s\S]*?)<\/link>/)||[])[1];
    const d=(b.match(/<description>([\s\S]*?)<\/description>/)||[])[1];
    const item=mk(unCdata(t), unCdata(l), unCdata(d), 'Bing');
    if(item && !/bing\.com/.test(item.domain)) out.push(item);
  }
  return out;
}
async function ddgHtmlSearch(q, fetchImpl, opts={}) {
  const html = await fetchText('https://html.duckduckgo.com/html/?q=' + encodeURIComponent(q), fetchImpl, { Referer:'https://duckduckgo.com/' }, opts.ms||3000, opts.debug, 'DuckDuckGoHTML');
  if(!html || /anomaly|captcha/i.test(html.slice(0,3000))) return [];
  const out=[];
  for(const m of html.matchAll(/<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:class="result__snippet"[^>]*>([\s\S]*?)<\/a>)?/g)){
    const item=mk(m[2],m[1],m[3]||'','DuckDuckGo'); if(item&&!/duckduckgo\.com/.test(item.domain)) out.push(item);
  }
  return out;
}
// Qidiruv tizimlari server IP ni bloklasa: saytlarning o'z qidiruvi
async function directSiteSearch(q, fetchImpl, opts={}) {
  let simpleQ = fixUzTypos(q).replace(/\bsite:\S+/g,'').replace(/\bkim\s*\??$/i,'').trim();
  // Rasmiy savolda aniq so'rov: "Andijon viloyati Xonobod shahar hokimi" emas,
  // "Xonobod hokimi tayinlandi" — kun.uz/gazeta shunda aniq topadi
  const placeM = simpleQ.match(/([A-Za-z']+)\s+(tumani|shahar|shahri)\s+hokimi/i);
  if (placeM) simpleQ = placeM[1] + ' hokimi tayinlandi';
  const sites=[
    {name:'Kun.uz', url:'https://kun.uz/search?q='+encodeURIComponent(simpleQ), base:'https://kun.uz'},
    {name:'Gazeta.uz', url:'https://www.gazeta.uz/oz/search/?q='+encodeURIComponent(simpleQ), base:'https://www.gazeta.uz'},
    {name:'Daryo.uz', url:'https://daryo.uz/search/?q='+encodeURIComponent(simpleQ), base:'https://daryo.uz'},
  ];
  const out=[];
  const slugM = fixUzTypos(q).toLowerCase().match(/([a-z']+)\s+(?:tumani|shahar|shahri)/);
  if (slugM) sites.push({name:'Gov.uz', url:'https://gov.uz/oz/'+slugM[1].replace(/'/g,'')+'/guides', base:'https://gov.uz', govSlug:slugM[1]});
  await Promise.all(sites.map(async site=>{
    if(opts.deadline && Date.now()>opts.deadline-800) return;
    const html=await fetchText(site.url, fetchImpl, {Referer:site.base+'/'}, Math.min(opts.ms||3000, opts.deadline?Math.max(800,opts.deadline-Date.now()):3000), opts.debug, site.name);
    if(!html) return;
    if(site.name==='Gov.uz'){
      if(/hokimligi|Hokimiyat|Rahbariyat/i.test(html)){ const item=mk(fixUzTypos(q).replace(/\s+kim$/i,'')+' — Rahbariyat (Gov.uz)', site.url, 'Rasmiy hokimlik rahbariyati sahifasi', 'Gov.uz'); if(item) out.push(item); }
    } else if(site.name==='Kun.uz'){
      const un=html.replace(/\\"/g,'"');
      for(const m of un.matchAll(/"title":"([^"]{8,180})","href":"(\/news\/[^"]+)"/g)){
        const item=mk(m[1], site.base+m[2], '', 'Kun.uz'); if(item) out.push(item); if(out.length>=8) break;
      }
    } else {
      for(const m of html.matchAll(/<a[^>]+href="(\/[^"#]{8,})"[^>]*>([\s\S]*?)<\/a>/g)){
        const title=stripTags(m[2]); if(title.length<18) continue;
        const item=mk(title, site.base+m[1], '', site.name); if(item) out.push(item); if(out.length>=14) break;
      }
    }
  }));
  return out;
}

// So'rov variantlari: typo tuzatish + o'zbekcha rasmiy variantlar + inglizcha
function fixUzTypos(s){
  return String(s||'')
    .replace(/\btuani\b/gi,'tumani').replace(/\btuan\b/gi,'tuman')
    .replace(/\bviloyat\b/gi,'viloyati').replace(/\bhokmi\b/gi,'hokimi')
    .replace(/\bhokim kim\b/gi,'hokimi kim').replace(/\bxonaobod\b/gi,'xonobod').replace(/\bxonobod hokimi\b/gi,'Xonobod shahar hokimi').replace(/\brahbari kim\b/gi,'rahbari kim')
    .replace(/[’‘`ʻʼ]/g,"'");
}
function webVariants(q) {
  const raw = String(q || '').trim();
  const s = fixUzTypos(raw);
  const variants = [isUzOfficialQuery(s) ? s : (cleanGeneralQuery(s) || s)];
  const isUzOfficial = /hokim|rahbar|tuman|viloyat|shahar|vazir|prezident|deputat|mahalla/i.test(s);
  if (isUzOfficial) {
    const base = s.replace(/\s+kim\s*\??$/i,'').trim();
    variants.push(base + ' hokimligi rahbariyat');
    variants.push(base + ' site:gov.uz');
    variants.push(base + ' site:kun.uz');
    variants.push(base + ' site:gazeta.uz');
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
async function webSearch(query, count, fetchImpl, onProgress, opts = {}) {
  const q = String(query || '').trim();
  if (!q) return [];
  const n = Math.max(1, Math.min(10, Number(count) || 8));
  const budgetMs = Math.max(2500, Math.min(7000, Number(opts.budgetMs) || 7000));
  const deadline = Date.now() + budgetMs;
  const debug = opts.debug || null;
  const _normQ = fixUzTypos(q).toLowerCase().replace(/[^\p{L}\p{N}' ]/gu,' ').replace(/\s+/g,' ').trim(); const _place = (_normQ.match(/([a-z']{4,})\s+(?:tumani|tuman|shahar|shahri)/)||[])[1]||''; const cacheKey = 'web|'+_place+'|'+_normQ; // to'liq so'rov+joy: boshqa joy keshi aralashmaydi
  const cached = CACHE.get(cacheKey);
  if (cached && Date.now() - cached.at < 3600e3) {
    if (onProgress) onProgress({ label: 'Internetdan qidiryapman (keshdan)', source: 'Kesh' });
    return cached.results.slice(0, n);
  }
  const variants = webVariants(q);
  if (onProgress) onProgress({ label: `Internetdan qidiryapman: "${fixUzTypos(q).slice(0, 60)}"`, source: 'DuckDuckGo / Bing / Yandex / Kun.uz / Gov.uz' });

  // Relevance oldindan: har urinishdan keyin yetarliligini tekshiramiz
  const normAll = x => String(x||'').toLowerCase().replace(/ş/g,'sh').replace(/ğ/g,'g').replace(/ö/g,'o').replace(/ü/g,'u').replace(/ç/g,'ch').replace(/[’‘`ʻʼ']/g,'').replace(/[^\p{L}\p{N} ]/gu,' ');
  const stop = new Set(['tumani','tuman','viloyati','viloyat','hokimi','hokim','rahbari','rahbar','kim','qaysi','qancha','2025','2026','2024','official','site','gov','kun','gazeta','zamon','daryo','bbc','rahbariyat','hokimligi','asos','solgan','tashkil','topgan','aholisi','haqida','malumot','такой','такая','такое']);
  const keyTerms = [...new Set(normAll(isUzOfficialQuery(q) ? fixUzTypos(q) : cleanGeneralQuery(q)).split(/\s+/).filter(w => w.length >= 4 && !stop.has(w) && !/^\d+$/.test(w)))];
  const stem = w => w.slice(0, Math.max(5, w.length - 2));
  const isRelevant = r => {
    if (!keyTerms.length) return true;
    const hay = normAll(r.title + ' ' + r.url + ' ' + r.snippet);
    const main = [...keyTerms].sort((a,b)=>b.length-a.length)[0];
    if (!hay.includes(stem(main))) return false;
    const hits = keyTerms.filter(w => hay.includes(stem(w))).length;
    return hits >= Math.min(2, keyTerms.length) || /\.uz$/.test(r.domain) || /bbc\.com$/.test(r.domain);
  };
  const trusted = r => /(^|\.)gov\.uz$/.test(r.domain) || /^(kun|gazeta|daryo|uza|president|zamon|m\.kun)\.uz$/.test(r.domain) || /(^|\.)bbc\.(com|co\.uk)$/.test(r.domain);

  // KETMA-KET qidiruv: parallel 9 so'rov server IP sini bloklatardi (0 natija).
  // Eng ishonchli yo'ldan boshlab, yetarli relevant topilsa to'xtaymiz.
  const siteKun = variants.find(v => /site:kun\.uz/.test(v));
  const siteGov = variants.find(v => /site:gov\.uz/.test(v));
  const siteGaz = variants.find(v => /site:gazeta\.uz/.test(v));
  const simple = fixUzTypos(q).replace(/\b20\d\d\b/g,'').replace(/\s+/g,' ').trim();
  const attempts = [];
  const pushAtt = (name, fn, query) => { if (query && !attempts.some(a => a.name===name && a.query===query)) attempts.push({ name, fn, query }); };
  const isOfficial = isUzOfficialQuery(simple);
  const generalQ = cleanGeneralQuery(simple) || simple;
  if (!isOfficial) pushAtt('Wikipedia', wikiSummary, generalQ);
  if (isOfficial) pushAtt('Kun.uz/Gazeta/Daryo', directSiteSearch, simple);
  if (siteKun) pushAtt('Bing', bingRssSearch, siteKun);
  if (siteGov) pushAtt('Bing', bingRssSearch, siteGov);
  pushAtt('Bing', bingRssSearch, isOfficial ? simple : generalQ);
  if (siteKun) pushAtt('DuckDuckGo', ddgSearch, siteKun);
  if (siteGov) pushAtt('DuckDuckGo', ddgHtmlSearch, siteGov);
  pushAtt('Bing', bingSearch, variants[0]);
  pushAtt('DuckDuckGo', ddgHtmlSearch, variants[0]);
  pushAtt('Yandex', yandexSearch, variants[0]);
  pushAtt('Brave', braveSearch, variants[0]);
  if (siteGaz) pushAtt('Bing', bingRssSearch, siteGaz);
  if (variants[1]) pushAtt('Bing', bingRssSearch, variants[1]);
  pushAtt('Wikipedia', wikiSearch, variants[0]);

  const collected = [];
  for (const att of attempts) {
    const remaining = deadline - Date.now();
    if (remaining < 1200) break;
    const relBefore = collected.filter(isRelevant);
    const uniqDom = new Set(relBefore.map(x=>x.domain)).size; if (uniqDom >= 2 && relBefore.filter(trusted).length >= 2) break;
    if (!isOfficial && relBefore.some(x=>/wikipedia/.test(x.domain) && (x.snippet||'').length > 120) && relBefore.length >= 4) break;
    const ms = Math.min(3000, remaining - 400);
    let r = [];
    try { r = await att.fn(att.query, fetchImpl, { ms, debug, deadline }); } catch (e) { r = []; }
    if (onProgress) onProgress({ label: `${att.name} tayyor: ${r.length} ta natija`, source: att.name });
    if (debug) debug.push({ source: att.name, query: att.query.slice(0,80), results: r.length });
    collected.push(...r.map((x,i)=>({ ...x, _rank: i })));
  }
  let relevant = collected.filter(isRelevant).filter(r => !(/wikipedia/.test(r.domain) && /may also refer to|most commonly refers to|aniqlashtirish/i.test(r.title + ' ' + r.snippet)));
  collected.length = 0; collected.push(...relevant);

  const seenUrl = new Set(), perDomain = {}, uniq = [];
  const kw = [...new Set((fixUzTypos(q) + ' ' + variants.join(' ')).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !['qaysi','kompaniya','kompaniyaga','tegishli','qancha','beradi','official'].includes(w)))];
  const normUz = x => x.toLowerCase().replace(/ş/g,'sh').replace(/ğ/g,'g').replace(/ö/g,'o').replace(/ü/g,'u').replace(/ç/g,'ch');
  const rel = r => { const hay = normUz(r.title + ' ' + r.url + ' ' + r.snippet); const titleHay = normUz(r.title); let sc = -r._rank * 2; let scTitle = 0; for (const w of kw) if (w.length>4 && titleHay.includes(w.slice(0,Math.max(5,w.length-2)))) scTitle += 8; for (const w of kw) { if (hay.includes(w)) sc += 6; } if (/pricing|free|docs|official/.test(hay)) sc += 4; if (/(^|\.)gov\.uz$/.test(r.domain)) sc += 10; if (/^(kun|gazeta|daryo|uza|president|zamon)\.uz$/.test(r.domain)) sc += 18; if (/(^|\.)bbc\.(com|co\.uk)$/.test(r.domain)) sc += 14; if (r.source==='Brave') sc += 6; if (/\.uz$/.test(r.domain)) sc += 5; if (/hokim|rahbariyat/.test(hay)) sc += 6; if (kw.some(w => r.domain.startsWith(w + '.') || r.domain.includes('.' + w + '.'))) sc += 10; if (/wikipedia/.test(r.domain)) sc += isUzOfficialQuery(q) ? -2 : 16; if ((r.snippet||'').length > 200) sc += 5; if (!r.snippet && !/\.uz$/.test(r.domain)) sc -= 5; return sc + scTitle; };
  collected.sort((a, b) => rel(b) - rel(a));
  for (const r of collected) {
    const key = r.url.split('#')[0].replace(/\/$/, '').toLowerCase();
    if (seenUrl.has(key)) continue;
    if ((perDomain[r.domain] || 0) >= 2) continue;
    seenUrl.add(key); perDomain[r.domain] = (perDomain[r.domain] || 0) + 1;
    const { _rank, ...rest } = r;
    uniq.push(rest);
  }
  // Snippet boyitish faqat vaqt qolsa (byudjetdan oshmaymiz)
  const enrichRemaining = deadline - Date.now();
  if (enrichRemaining > 1800) {
    const enrichTargets = uniq.slice(0, 8).filter(r => /\.uz$/.test(r.domain) && (!r.snippet || r.snippet.length < 60)).sort((a,b)=> (/^(kun|gazeta|daryo)\.uz$/.test(b.domain)?1:0)-(/^(kun|gazeta|daryo)\.uz$/.test(a.domain)?1:0)).slice(0, 2);
    for (const r of enrichTargets) {
      const rem = deadline - Date.now();
      if (rem < 1200) break;
      try {
        const page = await fetchPage(r.url, fetchImpl, { ms: Math.min(2500, rem - 300), debug });
        const text = page.text || ''; const low = text.toLowerCase(); let idx = -1;
        for (const w of ['hokimi lavozimida','hokim etib tayinlandi','tayinlandi',...kw.filter(w => w.length > 4)]) { const i = low.indexOf(w.length>12?w:w.slice(0, Math.max(5, w.length - 2))); if (i >= 0) { idx = i; break; } }
        const start = Math.max(0, (idx < 0 ? 0 : idx) - 40);
        const snip = text.slice(start, start + 520).trim();
        if (snip.length > (r.snippet || '').length) r.snippet = snip;
      } catch (e) {}
    }
  }
  const results = uniq.slice(0, Math.max(n, 8)).map((r, i) => ({ n: i + 1, ...r }));
  if (results.length) { CACHE.set(cacheKey, { at: Date.now(), results }); if (CACHE.size > 100) CACHE.delete(CACHE.keys().next().value); }
  return results.slice(0, n);
}

function isPrivateHost(host) {
  const h = String(host || '').toLowerCase();
  return h === 'localhost' || /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || h.endsWith('.local') || h.endsWith('.internal');
}
async function fetchPage(url, fetchImpl, opts={}) {
  let u;
  try { u = new URL(String(url || '')); } catch (e) { throw new Error('Manzil xato'); }
  if (!/^https?:$/.test(u.protocol) || isPrivateHost(u.hostname)) throw new Error('Bu manzilga ruxsat yo\'q');
  const html = await fetchText(u.href, fetchImpl, {}, opts.ms||5000, opts.debug, 'fetchPage');
  if (!html) throw new Error('Sahifani ochib bo\'lmadi: ' + u.hostname);
  const title = stripTags((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
  // Rasmiy maqola rasmi: og:image / twitter:image / article img (hotlink, saqlanmaydi)
  const abs = x => { try { return new URL(decodeEntities(x), u.href).href; } catch(e){ return ''; } };
  const metaImg = key => { const m = html.match(new RegExp('<meta[^>]+(?:property|name)=["\']' + key + '["\'][^>]*>', 'i')); const c = m && m[0].match(/content=["']([^"']+)["']/i); return c ? abs(c[1]) : ''; };
  const imgs = [];
  for (const key of ['og:image','og:image:url','twitter:image','twitter:image:src']) { const v = metaImg(key); if (v && /^https?:/.test(v) && !imgs.includes(v)) imgs.push(v); }
  for (const m of html.matchAll(/<img[^>]+src=["']([^"']+)["'][^>]*>/gi)) {
    const v = abs(m[1]); if (!/^https?:/.test(v) || /logo|icon|avatar|sprite|placeholder|1x1|pixel/i.test(v)) continue;
    const w = +(m[0].match(/width=["']?(\d+)/i)||[])[1] || 0; if (w && w < 300) continue;
    if (!imgs.includes(v)) imgs.push(v); if (imgs.length >= 4) break;
  }
  const main = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ').replace(/<header[\s\S]*?<\/header>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  const text = stripTags(main).slice(0, 6000);
  return { title: title.slice(0, 160), url: u.href, domain: domainOf(u.href), text, image: imgs[0] || '', images: imgs.slice(0,4) };
}

module.exports = { webSearch, fetchPage, webVariants, fixUzTypos, cleanGeneralQuery, isUzOfficialQuery, wikiSummary, ddgSearch, ddgHtmlSearch, bingSearch, bingRssSearch, directSiteSearch, braveSearch, yandexSearch, wikiSearch, stripTags };
