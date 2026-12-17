const test=require('node:test'); const assert=require('node:assert/strict');
process.env.SUPABASE_URL=process.env.SUPABASE_URL||'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY=process.env.SUPABASE_SECRET_KEY||'test';
const {_test}=require('../routes/ai');
test('mark zuck: profile born + companies, strong',()=>{
  const msgs=[{role:'user',content:'mark zuck kim'},{role:'tool',name:'web_search',content:{results:[
    {n:1,domain:'en.wikipedia.org',title:'Mark Zuckerberg — Wikipedia',snippet:"Mark Elliot Zuckerberg (born May 14, 1984, in White Plains, New York) is an American businessman who co-founded Facebook and Meta Platforms. He is chairman and chief executive officer of Meta Platforms."},
  ]}}];
  const d=_test.extractiveAnswerDetailed(msgs,'mark zuck kim');
  assert.ok(d.strong,d.text);
  assert.match(d.text,/1984-yil 14-mayda/);
  assert.match(d.text,/White Plains/);
  assert.match(d.text,/Kompaniyalari/);
  assert.match(d.text,/Meta Platforms/);
});
