process.env.SUPABASE_URL=process.env.SUPABASE_URL||'https://example.supabase.co';process.env.SUPABASE_SECRET_KEY=process.env.SUPABASE_SECRET_KEY||'test';
const assert=require('assert');const fs=require('fs');
const {_test}=require('../routes/ai');
// streamer: har hodisa padding bilan darhol yoziladi (proksi buferi yoriladi)
const chunks=[];let flushed=0;
const res={writeHead(){},flushHeaders(){},socket:{setNoDelay(){}},write(c){chunks.push({c,t:Date.now()})},flush(){flushed++},on(){}};
const send=_test.streamer(res);
send({type:'plan',steps:['a']});send({type:'tool_start',tool:'mark_attendance'});
assert(chunks.length>=3);assert(chunks[1].c.length>1024);assert(flushed>=3);
assert.strictEqual(JSON.parse(chunks[1].c.trim()).type,'plan');
assert.strictEqual(JSON.parse(chunks[2].c.trim()).type,'tool_start');
// frontend: jonli karta majburiy ochiq, qadamlar append + avto-scroll
const fe=fs.readFileSync(__dirname+'/../../frontend/js/ai-agent.js','utf8');
assert(/jonli: doim ochiq/.test(fe));assert(/stepEnd\(ev, el, doneCount, replay\) \{ if \(!replay\) showAct\(\)/.test(fe));
assert(/tl\.appendChild\(el\); scrollDown\(\)/.test(fe));
console.log('live-steps ok');
