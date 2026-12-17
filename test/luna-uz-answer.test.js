const test=require('node:test'); const assert=require('node:assert/strict');
process.env.SUPABASE_URL=process.env.SUPABASE_URL||'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY=process.env.SUPABASE_SECRET_KEY||'test';
const {_test}=require('../routes/ai');
const EN="Early life Mark Elliot Zuckerberg was born on May 14, 1984, in White Plains, New York, to Jewish parents Dr. Edward Zuckerberg, a dentist, and Karen Kempner, a psychiatrist. Mark Elliot Zuckerberg (born May 14, 1984) is an American businessman who co-founded Facebook and Meta Platforms.";
const UZ="Mark Zuckerberg (Mark Elliot Zuckerberg) — amerikalik milliarder texnologiya tadbirkori va filantrop. U Meta Platforms kompaniyasining (avvalgi Facebook, Inc.) asoschisi, raisi va bosh ijrochi direktori (CEO) hisoblanadi.";
test('mark zuck uz UI: inglizcha gap kirmaydi, o\'zbekcha intro olinadi',()=>{
  const msgs=[{role:'user',content:'mark zuck kim'},{role:'tool',name:'web_search',content:{results:[
    {n:1,domain:'en.wikipedia.org',title:'Mark Zuckerberg — Wikipedia',snippet:EN},
    {n:2,domain:'uz.wikipedia.org',title:'Mark Zuckerberg — Wikipedia',snippet:UZ},
  ]}}];
  const d=_test.extractiveAnswerDetailed(msgs,'mark zuck kim','uz');
  assert.ok(d.strong,d.text);
  assert.match(d.text,/milliarder|tadbirkori/);
  assert.doesNotMatch(d.text,/Early life|was born|American businessman|to Jewish parents/);
  assert.match(d.text,/Tug'ilgan: 1984-yil 14-mayda/);
  assert.match(d.text,/Kompaniyalari \/ roli:/);
});
test('faqat inglizcha manba: o\'zbekcha profil yig\'iladi',()=>{
  const msgs=[{role:'user',content:'mark zuck kim'},{role:'tool',name:'web_search',content:{results:[
    {n:1,domain:'en.wikipedia.org',title:'Mark Zuckerberg — Wikipedia',snippet:EN},
  ]}}];
  const d=_test.extractiveAnswerDetailed(msgs,'mark zuck kim','uz');
  assert.ok(d.strong,d.text);
  assert.doesNotMatch(d.text,/Early life|was born|American businessman/);
  assert.match(d.text,/Mark Elliot Zuckerberg — Tug'ilgan: 1984-yil 14-mayda, White Plains/);
  assert.match(d.text,/Kompaniyalari \/ roli:.*Meta Platforms/);
});
