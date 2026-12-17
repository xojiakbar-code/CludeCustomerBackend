const test=require('node:test'); const assert=require('node:assert/strict');
process.env.SUPABASE_URL=process.env.SUPABASE_URL||'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY=process.env.SUPABASE_SECRET_KEY||'test';
const {_test}=require('../routes/ai');

test('Meta: disambiguation/English junk skipped, Uzbek Meta Platforms answer',()=>{
  const msgs=[{role:'user',content:'Meta kim'},{role:'tool',name:'web_search',content:{results:[
    {n:1,domain:'en.wikipedia.org',title:'Meta — Wikipedia',snippet:"Meta most commonly refers to: Meta (prefix), a common affix and word in English (lit. 'beyond' in Greek). Meta Platforms, an American multinational technology conglomerate (formerly Facebook, Inc.). Meta or META may also refer to many things."},
    {n:2,domain:'uz.wikipedia.org',title:'Meta Platforms — Wikipedia',snippet:"Meta Platforms, Inc. (Meta sifatida biznes yurituvchi va ilgari Facebook, Inc. nomi bilan tanilgan) — Kaliforniya shtati, Menlo Parkda joylashgan Amerika multinatsional texnologiya kompaniyasi hisoblanadi."},
  ]}}];
  const d=_test.extractiveAnswerDetailed(msgs,'Meta kim');
  assert.ok(d.strong);
  assert.match(d.text,/Meta Platforms/);
  assert.match(d.text,/kompaniya/);
  assert.doesNotMatch(d.text,/most commonly|may also refer|beyond/);
});

test('Meta image query/filter: Platforms logo/HQ, no Italy map',()=>{
  assert.equal(_test.factualImageQuery('Meta nima','Meta Platforms, Inc. — texnologiya kompaniyasi.'),'Meta Platforms logo headquarters');
  const imgs=_test.filterFactualImages([
    {url:'https://thumb.wikimedia.org/Italy_location_map.svg.png',title:'Meta — Wikipedia',page:'https://uz.wikipedia.org/wiki/Meta'},
    {url:'https://example.com/meta-platforms-logo.png',title:'Meta Platforms logo',page:'https://example.com/meta'},
    {url:'https://example.com/random.jpg',title:'Random photo',page:'https://example.com/x'},
  ],'Meta Platforms logo headquarters');
  assert.equal(imgs.length,1);
  assert.match(imgs[0].url,/meta-platforms-logo/);
});
