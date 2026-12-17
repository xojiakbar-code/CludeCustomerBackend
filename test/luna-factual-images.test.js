const test=require('node:test'); const assert=require('node:assert/strict');
process.env.SUPABASE_URL=process.env.SUPABASE_URL||'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY=process.env.SUPABASE_SECRET_KEY||'test';
const {_test}=require('../routes/ai');
test('factual image query from answer name',()=>{
 assert.equal(_test.factualImageQuery('Andijon viloyati xonaobod hokimi','Xonobod shahar hokimi — Abdurahmonov Elyorbek Inomidinovich [1].'),'Elyorbek Abdurahmonov Xonobod');
 assert.match(_test.factualImageQuery('Buloqboshi tumani hokimi kim','Buloqboshi tumani hokimi lavozimiga esa Furqatbek Tojimuhammadovich Bo\'taxonov tayinlandi [2].'),/Furqatbek/);
});
test('filter factual images relevant hotlink',()=>{
 const out=_test.filterFactualImages([
  {url:'https://zamin.uz/a.webp',title:'Xonobod hokimi Elyorbek Abdurahmonov'},
  {url:'https://x.com/cat.jpg',title:'cat'},
  {url:'https://gov.uz/b.jpg',title:'Xonobod shahar hokimligi'}],'Abdurahmonov Elyorbek Xonobod');
 assert.equal(out.length,1); // ism yo'q bino rasmi tashlanadi assert.equal(out[0].factual,true); assert.ok(!out.some(i=>i.stored));
});

test('no cross contamination + school image dropped',()=>{
 const msgs=[{role:'user',content:'xonaobod hokimi'},{role:'tool',name:'fetch_page',content:{domain:'gov.uz',text:'Abdurahmonov Elyorbek Inomidinovich Xonobod shahar hokimi Vazifalari'}},{role:'assistant',content:'x'},{role:'user',content:'buloqboshi hokimi kim'},{role:'tool',name:'web_search',content:{results:[{n:1,domain:'gazeta.uz',title:'tayinlandi',snippet:"Buloqboshi tumani hokimi lavozimiga Furqatbek Tojimuhammadovich Bo'taxonov tayinlandi."}]}}];
 const d=_test.extractiveAnswerDetailed(msgs,'Andijon viloyati buloqboshi tumani hokimi kim');
 assert.match(d.text,/Furqatbek/); assert.ok(!/Xonobod/.test(d.text));
 const imgs=_test.filterFactualImages([{url:'https://a.uz/s.jpg',title:'Buloqboshi ixtisoslashtirilgan maktabi jamoasi'},{url:'https://b.uz/p.jpg',title:"Furqatbek Bo'taxonov Buloqboshi hokimi",width:600,height:800}],"Furqatbek Bo'taxonov buloqboshi");
 assert.equal(imgs.length,1); assert.match(imgs[0].title,/Furqatbek/);
});
test('official og images current turn only',()=>{
 const msgs=[{role:'user',content:'xonaobod'},{role:'tool',name:'fetch_page',content:{domain:'kun.uz',title:'Elyorbek Abdurahmonov',url:'https://kun.uz/a',image:'https://storage.kun.uz/x.jpg',text:'Elyorbek Abdurahmonov Xonobod'}},
 {role:'user',content:'buloqboshi hokimi kim'},{role:'tool',name:'fetch_page',content:{domain:'kun.uz',title:"Furqatbek Bo'taxonov Buloqboshi",url:'https://kun.uz/b',image:'https://storage.kun.uz/f.jpg',text:"Furqatbek Bo'taxonov Buloqboshi hokimi"}},
 {role:'tool',name:'fetch_page',content:{domain:'example.com',title:"Furqatbek Bo'taxonov",url:'https://example.com',image:'https://example.com/x.jpg',text:"Furqatbek Bo'taxonov Buloqboshi"}}];
 const out=_test.officialOgImages(msgs,'buloqboshi tumani hokimi kim',"Furqatbek Bo'taxonov tayinlandi");
 assert.equal(out.length,1); assert.match(out[0].url,/storage\.kun/);
});
test('mark zuck full name + wikipedia thumb images',()=>{
 assert.equal(_test.factualImageQuery('mark zuck kim','Mark Zuckerberg (Mark Elliot Zuckerberg) — amerikalik milliarder [1].'),'Mark Zuckerberg');
 const msgs=[{role:'user',content:'mark zuck kim'},{role:'tool',name:'web_search',content:{results:[{n:1,domain:'en.wikipedia.org',title:'Mark Zuckerberg',snippet:'Mark Zuckerberg born',image:'https://upload.wikimedia.org/zuck.jpg',url:'https://en.wikipedia.org/wiki/Mark_Zuckerberg'}]}}];
 const out=_test.officialOgImages(msgs,'mark zuck kim','Mark Zuckerberg (Mark Elliot Zuckerberg) — amerikalik [1].');
 assert.equal(out.length,1); assert.match(out[0].url,/wikimedia/);
 const f=_test.filterFactualImages([{url:'https://a.com/z.jpg',title:'Mark Zuckerberg Meta CEO',width:600,height:800}],'Mark Zuckerberg');
 assert.equal(f.length,1);
});
