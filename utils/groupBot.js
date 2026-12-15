// Davomat boti: FAQAT Guruhlar panelida ulangan bot (groups.telegram).
// Asosiy Settings boti (@cludecrm_bot) davomat uchun ishlatilmaydi.
const { decryptToken } = require('./tokenHelpers');
const GROUP_BOT_ERROR = 'Guruhlar panelida bot ulanmagan! Guruh kartasida bot token va kanal/guruh ID ni ulang.';
function tgOf(g){ let t=g&&g.telegram; if(typeof t==='string'){try{t=JSON.parse(t)}catch(e){t=null}} return t||null; }
function botOf(g){ const t=tgOf(g); if(!t||!t.botToken) return null; const token=decryptToken(t.botToken); if(!token) return null;
  return { token, channelId: t.channelId||t.groupId||null, botUsername: t.botUsername||'', groupId: g.id||g._id, groupName: g.name||'' }; }
async function resolveGroupBot(supabase, adminId, opts={}) {
  const { data } = await supabase.from('groups').select('*').eq('admincustomerid', String(adminId)).limit(1000);
  let groups=(data||[]).filter(g=>botOf(g));
  if(!groups.length){ // admin ustun nomi variant bo'lsa
    const { data: all } = await supabase.from('groups').select('*').limit(1000);
    groups=(all||[]).filter(g=>String(g.admincustomerid||g.adminCustomerId||g.admin_id||'')===String(adminId)&&botOf(g));
  }
  if(!groups.length) return null;
  groups.sort((a,b)=>String(a.createdat||'').localeCompare(String(b.createdat||'')));
  if(opts.groupId){ const g=groups.find(x=>String(x.id||x._id)===String(opts.groupId)); if(g) return botOf(g); return null; }
  const tids=(opts.teacherIds||[]).map(String);
  if(tids.length){ const g=groups.find(x=>tids.includes(String(x.teacherid||x.teacherId||''))); if(g) return botOf(g); }
  return botOf(groups[0]);
}
module.exports={ resolveGroupBot, GROUP_BOT_ERROR };
