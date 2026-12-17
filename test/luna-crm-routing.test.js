process.env.SUPABASE_URL=process.env.SUPABASE_URL||'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY=process.env.SUPABASE_SECRET_KEY||'test';
const test=require('node:test'); const assert=require('node:assert/strict');
const ai=require('../routes/ai')._test;
const names=c=>ai.selectTools([{role:'user',content:c}]).map(t=>t.name);
test('CRM oquvchi jadval webga ketmaydi',()=>{
 const q="Hozir nechta o'quvchi bor jadvalda ism va telefon raqamlarini ko'rsatib ber";
 assert.equal(ai.isCrmText(q),true); assert.equal(ai.isCrmListText(q),true);
 assert.deepEqual(names(q),['dashboard_summary','search_students']);
 assert.ok(!names(q).includes('web_search'));
});
test('Davom ettirish CRM ham webga ketmaydi',()=>{
 const q="Davom ettir. Asl vazifa: Hozir nechta o'quvchi bor jadvalda ism va telefon raqamlarini ko'rsatib ber\nAllaqachon bajarildi (QAYTA bajarmaslik): 2 ta topildi\nFaqat qolgan ishni tugat.";
 assert.deepEqual(names(q),['dashboard_summary','search_students']);
});
test('jadval serverda yigiladi',()=>{
 const e=ai.crmEntityOf("o'quvchilar"); const txt=ai.crmTableAnswer(e,[{ism:'Ali Valiyev',telefon:'+998901234567',holat:'active'}],1);
 assert.match(txt,/1 ta o'quvchi/); assert.match(txt,/Ali Valiyev/); assert.match(txt,/\+998901234567/);
});
test('faktik savol webda qoladi',()=>{assert.ok(names('Pavel Durov kim').includes('web_search'));});
