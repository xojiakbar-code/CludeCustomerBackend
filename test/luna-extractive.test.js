const test=require('node:test'); const assert=require('node:assert/strict');
process.env.SUPABASE_URL=process.env.SUPABASE_URL||'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY=process.env.SUPABASE_SECRET_KEY||'test';
const {_test}=require('../routes/ai');
test('fallback chain lite->3.8->Hydrogen',()=>{
 assert.equal(_test.fallbackModel('gemini','gemini-3.5-flash-lite'),'gemini-3.8-flash');
 assert.equal(_test.fallbackModel('gemini','gemini-3.8-flash'),'gemini-4-hydrogen');
});
test('extractive gov page name with citation',()=>{
 const msgs=[
  {role:'tool',name:'web_search',content:{results:[{n:1,title:'Rahbariyat',domain:'gov.uz',snippet:'Buloqboshi tumani hokimligi rahbariyati sahifasi.'}]}},
  {role:'tool',name:'fetch_page',content:{domain:'gov.uz',text:'Bosh sahifa. Buloqboshi tumani hokimi Furqatbek Tojimuhammadovich Bo\'taxonov 2024-yil may oyida lavozimga tayinlandi. Qabul kunlari dushanba.'}}
 ];
 const a=_test.extractiveAnswer(msgs,'Andijon viloyati buloqboshi tumani hokimi kim');
 assert.match(a,/Furqatbek/); assert.match(a,/\[1\]/);
});
test('strong extractive + tool leak stripped',()=>{
 const msgs=[{role:'tool',name:'web_search',content:{results:[{n:1,domain:'kun.uz',title:'X',snippet:'Xonobod shahar hokimi Hikmatillo Dadaxonov lavozimiga tayinlandi.'}]}}];
 const d=_test.extractiveAnswerDetailed(msgs,'Andijon viloyati Xonobod shahar hokimi');
 assert.equal(d.strong,true); assert.match(d.text,/Hikmatillo/);
 assert.equal(_test.cleanAnswer('[Vosita chaqiruvi: web_search {"query":"x"}] Salom'),'Salom');
});
