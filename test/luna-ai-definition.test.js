process.env.SUPABASE_URL=process.env.SUPABASE_URL||'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY=process.env.SUPABASE_SECRET_KEY||'test';
const test=require('node:test'); const assert=require('node:assert/strict');
const ai=require('../routes/ai')._test;
test('AI nima — tayyor ta\'rif, web kerak emas',()=>{
  for(const q of ['AI nima','AI nima?','ai nimaligini ayt',"Sun'iy intellekt nima?",'What is AI?','Что такое ИИ?']){
    const a=ai.localDefinitionAnswer(q);
    assert.ok(a && a.length>60, q);
  }
  assert.match(ai.localDefinitionAnswer('AI nima'),/sun'iy intellekt/);
});
test('boshqa savol ta\'rifga tushmaydi',()=>{
  for(const q of ['Pavel Durov kim','AI kompaniyalari qaysilar','Hozir nechta o\'quvchi bor','salom'])
    assert.equal(ai.localDefinitionAnswer(q),null,q);
});
test('TTS ovozi salom videosiga yaqinlashtirilgan',()=>{
  const {VOICES,PROSODY}=require('../services/edgeTts');
  assert.equal(VOICES.uz,'uz-UZ-MadinaNeural');
  assert.equal(PROSODY.uz.pitch,'+35Hz');
  assert.equal(PROSODY.uz.rate,'+4%');
});
