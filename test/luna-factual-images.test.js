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
 assert.equal(out.length,2); assert.equal(out[0].factual,true); assert.ok(!out.some(i=>i.stored));
});
