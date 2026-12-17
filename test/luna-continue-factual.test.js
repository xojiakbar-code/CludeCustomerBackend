const test=require('node:test'); const assert=require('node:assert/strict');
process.env.SUPABASE_URL=process.env.SUPABASE_URL||'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY=process.env.SUPABASE_SECRET_KEY||'test';
const {_test}=require('../routes/ai');
const WRAP="Davom ettir. Asl vazifa: mark zuck kim\nAllaqachon bajarildi (QAYTA bajarmaslik): hech narsa\nFaqat qolgan ishni tugat.";
test('davom ettirish o\'ramidan asl savol ajraladi',()=>{
  assert.equal(_test.unwrapContinue(WRAP),'mark zuck kim');
  assert.equal(_test.unwrapContinue('mark zuck kim'),null);
  assert.equal(_test.unwrapContinue("Продолжай. Исходная задача: Кто такой Илон Маск\nУже выполнено (НЕ выполнять повторно): ничего"),'Кто такой Илон Маск');
});
test('javob tili yozilgan savoldan: uz/ru/en',()=>{
  assert.equal(_test.factualLangOf('mark zuck kim','ru'),'uz'); // UI ru bo'lsa ham savol o'zbekcha
  assert.equal(_test.factualLangOf('Кто такой Илон Маск','uz'),'ru');
  assert.equal(_test.factualLangOf('Who is Elon Musk','uz'),'en');
});
test('continue mark zuck: ruscha/inglizcha gap kirmaydi, o\'zbekcha profil',()=>{
  const EN="Mark Elliot Zuckerberg (born May 14, 1984) is an American businessman who co-founded Facebook and Meta Platforms.";
  const RU="Марк Эллиот Цукерберг (родился 14 мая 1984 года) — американский предприниматель, соучредитель социальной сети Facebook и её материнской компании Meta Platforms.";
  const q=_test.unwrapContinue(WRAP);
  const msgs=[{role:'user',content:WRAP},{role:'tool',name:'web_search',content:{results:[
    {n:1,domain:'ru.wikipedia.org',title:'Марк Цукерберг — Википедия',snippet:RU},
    {n:2,domain:'en.wikipedia.org',title:'Mark Zuckerberg — Wikipedia',snippet:EN},
  ]}}];
  const d=_test.extractiveAnswerDetailed(msgs,q,_test.factualLangOf(q,'ru'));
  assert.ok(d && d.text, 'javob bor');
  assert.doesNotMatch(d.text,/Цукерберг|родился|American businessman/);
  assert.match(d.text,/Tug'ilgan: 1984-yil 14-mayda/);
  assert.match(d.text,/Kompaniyalari \/ roli:.*Meta Platforms/);
});
test('rasm so\'rovi asl ism bilan',()=>{
  assert.equal(_test.factualImageQuery('mark zuck kim','Mark Elliot Zuckerberg — Tug\'ilgan: 1984-yil 14-mayda.'),'Mark Elliot Zuckerberg');
});
