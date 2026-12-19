process.env.SUPABASE_URL=process.env.SUPABASE_URL||'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY=process.env.SUPABASE_SECRET_KEY||'test';
const test=require('node:test'); const assert=require('node:assert/strict');
const ai=require('../routes/ai')._test;
const chats=require('../services/aiChats')._test;
const names=msgs=>ai.selectTools(msgs).map(t=>t.name);
test('visa summa CRM, web yoq',()=>{
 const q="visa orqali qancha o'tgan?";
 assert.equal(ai.isCrmText(q),true);
 assert.deepEqual(ai.paymentMethodQuestion(q),{method:'visa',period:'all'});
 assert.ok(!names([{role:'user',content:q}]).includes('web_search'));
 assert.ok(names([{role:'user',content:q}]).includes('chart_data'));
});
test('grafikdan keyingi davom CRM kontekst',()=>{
 const msgs=[{role:'user',content:"To'lov grafigini ko'rsat"},{role:'assistant',content:"Visa orqali ko'proq o'tgan."},{role:'user',content:"visa orqali qancha o'tganini ayt"}];
 assert.equal(ai.isCrmContext(msgs,msgs[2].content),true);
 assert.ok(!names(msgs).includes('web_search'));
 const msgs2=[{role:'user',content:"To'lov grafigini ko'rsat"},{role:'assistant',content:'Grafik tayyor'},{role:'user',content:'unda qancha?'}];
 assert.equal(ai.isCrmFollowUp(msgs2),true);
 assert.ok(!names(msgs2).includes('web_search'));
});
test('visa tarif webda qoladi',()=>{
 assert.equal(ai.paymentMethodQuestion('Visa nima?'),null);
 assert.ok(names([{role:'user',content:'Visa nima?'}]).includes('web_search'));
});
test('javob summasi bazadan',()=>{
 const txt=ai.paymentMethodAnswer({method:'visa',period:'all'},{labels:['Visa','Click'],series:[{data:[1500000,500000]}],total:2000000},'uz');
 assert.match(txt,/1 500 000/); assert.match(txt,/75%/); assert.match(txt,/CRM/);
});
test('tombstone',()=>{
 const store={chats:[],deleted:[]}; chats.markDeleted(store,'abc');
 assert.equal(chats.isDeleted(store,'abc'),true); assert.equal(chats.isDeleted(store,'x'),false);
});
