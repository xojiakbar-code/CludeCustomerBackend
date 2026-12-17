const test=require('node:test'); const assert=require('node:assert/strict');
process.env.SUPABASE_URL=process.env.SUPABASE_URL||'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY=process.env.SUPABASE_SECRET_KEY||'test';
const {cleanGeneralQuery}=require('../services/webSearch');
const {_test}=require('../routes/ai');
test('audit clean queries',()=>{
 assert.equal(cleanGeneralQuery('Kim Kardashian kim'),'Kim Kardashian');
 assert.equal(cleanGeneralQuery('Kim Jong Un kim'),'Kim Jong Un');
 assert.equal(cleanGeneralQuery('Elon Musk kim'),'Elon Musk');
 assert.equal(cleanGeneralQuery('Toshkent aholisi qancha'),'Toshkent');
 assert.equal(cleanGeneralQuery('SpaceX kim asos solgan'),'SpaceX');
 assert.equal(cleanGeneralQuery('Samarqand qachon tashkil topgan'),'Samarqand');
 assert.equal(cleanGeneralQuery('Кто такой Илон Маск'),'Илон Маск');
 assert.equal(cleanGeneralQuery('Fotosintez nima'),'Fotosintez');
 assert.equal(cleanGeneralQuery("Elon Musk haqida ma'lumot ber"),'Elon Musk');
});
test('audit factual routing',()=>{
 assert.equal(_test.isFactualText('fotosintez nima'),true);
 assert.equal(_test.isFactualText("elon musk haqida ma'lumot ber"),true);
 const names=_test.selectTools([{role:'user',content:"Elon Musk haqida ma'lumot ber"}]).map(x=>x.name);
 assert.ok(names.includes('web_search')); assert.ok(!names.some(n=>/^add_|^edit_|^delete_/.test(n)));
});
test('gov tumani pattern',()=>{
 const msgs=[{role:'user',content:'Marhamat tumani hokimi kim'},{role:'tool',name:'fetch_page',content:{domain:'gov.uz',text:'Rahbariyat Umrzaqov Ilyosbek Urinboyevich Marhamat tumani hokimi Vazifalari Biografiya'}}];
 const d=_test.extractiveAnswerDetailed(msgs,'Marhamat tumani hokimi kim');
 assert.equal(d.strong,true); assert.match(d.text,/Umrzaqov Ilyosbek/);
 const msgs2=[{role:'user',content:'Buloqboshi tumani hokimi kim'},{role:'tool',name:'fetch_page',content:{domain:'gov.uz',text:"Rahbariyat BO'TAXONOV FURQATBEK TOJIMAXAMMATOVICH Buloqboshi tumani hokimi Vazifalari"}}];
 assert.match(_test.extractiveAnswerDetailed(msgs2,'Buloqboshi tumani hokimi kim').text,/Furqatbek/);
});
