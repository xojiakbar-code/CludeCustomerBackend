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
test('Buloqboshi: Sirdaryo sentence penalized, place+name wins',()=>{
 const msgs=[{role:'user',content:'buloqboshi hokimi kim'},
  {role:'tool',name:'web_search',content:{results:[{n:4,domain:'gazeta.uz',title:"Sirdaryo viloyati hokimiga o'rinbosar, Marhamat va Buloqboshi tumanlariga esa hokim tayinlandi",snippet:"Sardoba tumaniga hokimlik qilib kelgan Akmal Mirzayev Sirdaryo viloyati hokimiga o'rinbosar bo'ldi."}]}},
  {role:'tool',name:'fetch_page',content:{domain:'gazeta.uz',url:'https://www.gazeta.uz/oz/2024/05/01/dayjest/',text:"Sirdaryo viloyati hokimiga o'rinbosar, Marhamat va Buloqboshi tumanlariga esa hokim tayinlandi. Sardoba tumaniga hokimlik qilib kelgan Akmal Mirzayev Sirdaryo viloyati hokimiga o'rinbosar bo'ldi. O'tkirbek Ma'murov Andijonning Marhamat tumaniga, Furqatbek Bo'taxonov esa Buloqboshi tumaniga hokim etib tayinlandi."}}];
 const d=_test.extractiveAnswerDetailed(msgs,'Andijon viloyati buloqboshi tuani hokimi kim');
 assert.match(d.text,/Furqatbek/); assert.match(d.text,/Buloqboshi/);
 assert.ok(!/Sirdaryo|Sardoba|Akmal/.test(d.text), d.text);
 assert.equal(d.strong,true);
});
test('image dedupe: size variants + max1 per article',()=>{
 const out=_test.dedupeImages([
  {url:'https://www.gazeta.uz/media/img/2024/06/CdwUsa17175690060189_m.jpg',page:'https://www.gazeta.uz/oz/a/'},
  {url:'https://www.gazeta.uz/media/img/2024/06/CdwUsa17175690060189.jpg',page:'https://www.gazeta.uz/oz/a/'},
  {url:'https://www.gazeta.uz/media/img/2024/06/other123_s.jpg',page:'https://www.gazeta.uz/oz/a/'},
  {url:'https://storage.kun.uz/source/1/abc_1200x630.jpg',page:'https://kun.uz/b'},
  {url:'https://storage.kun.uz/source/1/abc.jpg?v=2',page:'https://kun.uz/c'}],1);
 assert.equal(out.length,2);
 const msgs=[{role:'user',content:'buloqboshi hokimi kim'},{role:'tool',name:'fetch_page',content:{domain:'gazeta.uz',title:"Furqatbek Bo'taxonov Buloqboshi",url:'https://www.gazeta.uz/oz/a/',text:"Furqatbek Bo'taxonov Buloqboshi hokimi",images:['https://www.gazeta.uz/media/x_m.jpg','https://www.gazeta.uz/media/x.jpg','https://www.gazeta.uz/media/y.jpg']}}];
 assert.equal(_test.officialOgImages(msgs,'buloqboshi tumani hokimi kim',"Furqatbek Bo'taxonov tayinlandi").length,1);
});
