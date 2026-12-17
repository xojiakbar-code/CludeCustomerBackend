const test=require('node:test');const assert=require('node:assert');
process.env.SUPABASE_URL=process.env.SUPABASE_URL||'https://example.supabase.co';process.env.SUPABASE_SECRET_KEY=process.env.SUPABASE_SECRET_KEY||'test';
const {_test}=require('../routes/ai');
test('Pavel intro first, no arrest/book',()=>{
 const msgs=[{role:'user',content:'Pavel Durov kim'},{role:'tool',name:'web_search',content:{results:[{n:1,domain:'uz.wikipedia.org',title:'Pavel Durov - Vikipediya',snippet:"Pavel Valeryevich Durov — rossiyalik tadbirkor, VKontakte va Telegram asoschisi. 2024-yil 24-avgustda Pavel Durov narkotiklar aylanmasi ayblanib, Parijda hibsga olingan. Bu kitob VKontakti asoschisi Pavel Durovga bag'ishlangan bo'lib, xujjatlar va intervyular asosida yozilgan."}]}}];
 const d=_test.extractiveAnswerDetailed(msgs,'Pavel Durov kim','uz');
 assert.match(d.text,/Telegram asoschisi/); assert.doesNotMatch(d.text,/hibsga|kitob/); assert.doesNotMatch(d.text,/Pavel Durovga/);
});
test('image validation drops non-image wiki page',()=>{
 const out=_test.filterFactualImages([{url:'https://en.wikipedia.org/wiki/Pavel_Durov',title:'Pavel Durov'},{url:'https://upload.wikimedia.org/x/Pavel_Durov.jpg',title:'Pavel Durov'}],'Pavel Durov');
 assert.equal(out.length,1); assert.match(out[0].url,/wikimedia/);
});
