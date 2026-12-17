const test=require('node:test');const assert=require('node:assert');
process.env.SUPABASE_URL=process.env.SUPABASE_URL||'https://example.supabase.co';process.env.SUPABASE_SECRET_KEY=process.env.SUPABASE_SECRET_KEY||'test';
const {_test}=require('../routes/ai');
const msgs=(snippet)=>[{role:'user',content:'Pavel Durov kim'},{role:'tool',name:'web_search',content:{results:[{n:1,domain:'uz.wikipedia.org',title:'Pavel Durov',snippet}]}}];
test('Pavel rich uz, no grandfather',()=>{
 const d=_test.extractiveAnswerDetailed(msgs("Pavel Valeryevich Durov — rossiyalik tadbirkor, VKontakte va Telegram asoschisi. U 1984-yil 10-oktabrda Sankt-Peterburgda tug'ilgan. [ 20 ] Pavel Durov's grandfather Semyon Petrovich Tulyakov fought in World War II. U maxfiylik loyihalari bilan tanilgan tadbirkor hisoblanadi."),'Pavel Durov kim','uz');
 assert.match(d.text,/Telegram asoschisi/); assert.match(d.text,/1984/); assert.doesNotMatch(d.text,/grandfather|fought/);
});
test('Elon/Mark rich',()=>{
 for(const [q,sn] of [['Elon Musk kim',"Elon Musk — amerikalik tadbirkor, SpaceX va Tesla asoschisi hisoblanadi. U 1971-yil 28-iyunda Pretoriyada tug'ilgan. U texnologiya kompaniyalari rahbari hisoblanadi."],['Mark Zuckerberg kim',"Mark Zuckerberg — amerikalik tadbirkor, Facebook va Meta Platforms asoschisi hisoblanadi. U 1984-yil 14-mayda White Plainsda tug'ilgan. U ijtimoiy tarmoqlar rahbari hisoblanadi."]]){
  const d=_test.extractiveAnswerDetailed([{role:'user',content:q},{role:'tool',name:'web_search',content:{results:[{n:1,domain:'uz.wikipedia.org',title:q,snippet:sn}]}}],q,'uz');
  assert.match(d.text,/asoschisi/); assert.match(d.text,/tug'ilgan|Tug'ilgan/);
 }
});
test('images fill to 4',async()=>{
 const early=Promise.resolve([1,2,3,4,5].map(i=>({url:`https://cdn${i}.example.com/pavel-durov-${i}.jpg`,title:'Pavel Durov',page:`https://example.com/${i}`,width:800,height:1000})));
 const out=await _test.factualImages('Pavel Durov kim','Pavel Durov — Telegram asoschisi',Date.now()+4000,[],early);
 assert.equal(out.length,4);
});
