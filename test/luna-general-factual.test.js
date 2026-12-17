const test=require('node:test'); const assert=require('node:assert/strict');
process.env.SUPABASE_URL=process.env.SUPABASE_URL||'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY=process.env.SUPABASE_SECRET_KEY||'test';
const {cleanGeneralQuery,isUzOfficialQuery,webVariants}=require('../services/webSearch');
const {_test}=require('../routes/ai');
test('Elon Musk kim -> entity, not Kim Kardashian',()=>{
 assert.equal(cleanGeneralQuery('Elon Musk kim'),'Elon Musk');
 assert.equal(isUzOfficialQuery('Elon Musk kim'),false);
 assert.equal(webVariants('Elon Musk kim')[0],'Elon Musk');
 assert.equal(_test.factualImageQuery('Elon Musk kim',''),'Elon Musk');
});
test('general extractive strong from Wikipedia intro, same cite',()=>{
 const msgs=[{role:'user',content:'Elon Musk kim'},{role:'tool',name:'web_search',content:{results:[
  {n:1,domain:'uz.wikipedia.org',title:'Elon Musk — Wikipedia',image:'https://thumb.wikimedia.org/elon.jpg',url:'https://uz.wikipedia.org/wiki/Elon_Musk',snippet:'Elon Reeve Musk amerikalik investor, muhandis va ixtirochidir. U Tesla va SpaceX kompaniyalariga rahbarlik qiladi.'},
  {n:2,domain:'en.wikipedia.org',title:'Elon Musk — Wikipedia',snippet:'Elon Musk is an industrialist.'}]}}];
 const d=_test.extractiveAnswerDetailed(msgs,'Elon Musk kim');
 assert.equal(d.strong,true); assert.match(d.text,/Tesla/); assert.ok(!/industrialist/.test(d.text));
 assert.equal(_test.officialOgImages(msgs,'Elon Musk kim',d.text).length,1);
});
test('Uzbek official still official',()=>{ assert.equal(isUzOfficialQuery('Buloqboshi tumani hokimi kim'),true); });
