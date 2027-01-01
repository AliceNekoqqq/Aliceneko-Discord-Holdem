// Managed public forum, separate from private owner-bound panels.
import {readerChapters,readerRewards} from './community-novel-reader.mjs';
import {readNovelWork,readNovelChapter} from './community-novel.mjs';
import {readBranchPoll} from './community-novel-branches.mjs';
import {listNovelProposals} from './community-novel-proposals.mjs';
import {dailySchedule,initDailySchema} from './community-novel-daily.mjs';
import {styleNovelSurface} from './community-novel-appearance.mjs';
import {readNovelNextLink} from './community-novel-next-link.mjs';
const snow=v=>typeof v==='string'&&/^\d{17,20}$/.test(v);
export const retiredLegacyPoll=p=>/^poll-\d{1,6}$/.test(p.slot)&&p.status==='retired';
const fixed=[['home','小说大厅 · 连载总目录','小说大厅'],['cast','群友参演登记处','人物档案'],['proposals','群友提案委员会','群友提案'],['rewards','SOYO的系统奖励图鉴','系统图鉴']];
const tags=['小说大厅','小说正文','剧情投票','群友提案','人物档案','系统图鉴'];
const schema=[
 "CREATE TABLE IF NOT EXISTS community_novel_forum_runs(guild_id TEXT NOT NULL,forum_id TEXT NOT NULL,run_id INTEGER PRIMARY KEY,started_at INTEGER NOT NULL,source TEXT NOT NULL,status TEXT NOT NULL,slot TEXT NOT NULL,error TEXT NOT NULL)",
 "CREATE INDEX IF NOT EXISTS community_novel_forum_recent ON community_novel_forum_runs(guild_id,forum_id,run_id DESC)",
 "CREATE TABLE IF NOT EXISTS community_novel_forum_settings(guild_id TEXT NOT NULL,forum_id TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 0,lease_until INTEGER NOT NULL DEFAULT 0,lease_token TEXT NOT NULL DEFAULT '',pin_state TEXT NOT NULL DEFAULT '',PRIMARY KEY(guild_id,forum_id))",
 "CREATE TABLE IF NOT EXISTS community_novel_forum_posts(guild_id TEXT NOT NULL,forum_id TEXT NOT NULL,slot TEXT NOT NULL,status TEXT NOT NULL,thread_id TEXT,message_id TEXT,rendered TEXT NOT NULL DEFAULT '',error TEXT,updated_at INTEGER NOT NULL,PRIMARY KEY(guild_id,forum_id,slot))"
];
const clip=(s,n)=>{let x=String(s??'').slice(0,n);return /[\uD800-\uDBFF]$/.test(x)?x.slice(0,-1):x;};
const link=(g,t)=>'https://discord.com/channels/'+g+'/'+t;
const btn=(label,action,style=2)=>({type:2,style,label,custom_id:'novel-public:'+action});
const urlBtn=(label,url)=>({type:2,style:5,label,url});
const row=(...components)=>({type:1,components});
const msg=(content,components=[])=>styleNovelSurface({content:clip(content,1950),components,allowed_mentions:{parse:[]}},{publicPost:true});
function scope(env,g){
 const f=env.COMMUNITY_NOVEL_FORUM_ID;
 if(env.COMMUNITY_NOVEL_ENABLED!=='1'||env.COMMUNITY_NOVEL_FORUM_MANAGEMENT_ENABLED!=='1'||!snow(g)||g!==env.COMMUNITY_NOVEL_TEST_GUILD_ID||!snow(f)||!env.CHAT_DB||!env.BOT_TOKEN)throw Error('novel_forum_management_disabled');
 return {db:env.CHAT_DB,f};
}
export async function initManagedForumSchema(db){for(const sql of schema)await db.prepare(sql).run();}
export async function readManagedForum(env,g){
 const {db,f}=scope(env,g);await initManagedForumSchema(db);
 const settings=await db.prepare('SELECT enabled,pin_state,lease_until FROM community_novel_forum_settings WHERE guild_id=? AND forum_id=?').bind(g,f).first();
 const posts=(await db.prepare('SELECT * FROM community_novel_forum_posts WHERE guild_id=? AND forum_id=? ORDER BY slot').bind(g,f).all()).results;
 return {enabled:settings?.enabled===1,pinState:settings?.pin_state||'',leaseUntil:settings?.lease_until||0,posts};
}
export async function readForumProgress(env,g){
 const {db,f}=scope(env,g);
 const state=await readManagedForum(env,g);
 const runs=(await db.prepare("SELECT started_at,source,status,slot,error FROM community_novel_forum_runs WHERE guild_id=? AND forum_id=? ORDER BY run_id DESC LIMIT 20").bind(g,f).all()).results;
 return {...state,runs};
}
async function recordRun(db,g,f,now,source,result){
 // Only internal codes, never a response body, stack, chat text or interaction token.
 const {status,slot='',error}=result;
 await db.batch([
  db.prepare("INSERT INTO community_novel_forum_runs(guild_id,forum_id,started_at,source,status,slot,error) VALUES(?,?,?,?,?,?,?)")
   .bind(g,f,now,source,status,slot,error||''),
  db.prepare("DELETE FROM community_novel_forum_runs WHERE guild_id=? AND forum_id=? AND run_id IN (SELECT run_id FROM community_novel_forum_runs WHERE guild_id=? AND forum_id=? ORDER BY run_id DESC LIMIT -1 OFFSET 20)").bind(g,f,g,f)
 ]);
}
function maintenanceFailure(e){
 const message=String(e?.message||'');
 if(/^novel_forum_(mismatch|tags_invalid|tag_moderated|tag_capacity|tag_invalid|threads_invalid)$/.test(message))return message;
 if(/too many (subrequests|queries)|exceeded.*limit/i.test(message))return 'query_limit';
 if(/D1_ERROR|SQLITE/i.test(message))return 'database_error';
 if(['AbortError','TimeoutError','TypeError','SyntaxError'].includes(e?.name))return 'network_or_response_unknown';
 return 'maintenance_failed';
}
// Reader helpers initialize the same schemas repeatedly. Deduplicate only successful
// idempotent DDL in this tick. Never cache data, permissions or a cross-request promise.
function forumDatabase(db){
 const ready=new Set(),wrapped=new WeakMap();
 const cachedResult=()=>({success:true,results:[],meta:{changes:0}});
 return {
  // D1.batch accepts only native prepared statements, not application wrappers.
  // Unwrap DDL first and suppress only schemas successfully initialized in this tick.
  async batch(items){
   const native=[],keys=[],positions=[],scheduled=new Map();
   for(const item of items){
    const ddl=wrapped.get(item);
    if(!ddl){positions.push(native.length);native.push(item);keys.push(null);continue;}
    if(ready.has(ddl.sql)){positions.push(-1);continue;}
    if(scheduled.has(ddl.sql)){positions.push(scheduled.get(ddl.sql));continue;}
    scheduled.set(ddl.sql,native.length);positions.push(native.length);native.push(ddl.statement);keys.push(ddl.sql);
   }
   const result=native.length?await db.batch(native):[];
   for(let i=0;i<keys.length;i++)if(keys[i]&&result[i]?.success!==false)ready.add(keys[i]);
   return positions.map(i=>i<0?cachedResult():result[i]);
  },
  prepare(sql){
   if(!/^CREATE (?:UNIQUE )?(?:TABLE|INDEX) IF NOT EXISTS /.test(sql))return db.prepare(sql);
   const statement=db.prepare(sql);
   const wrapper={async run(){
    if(ready.has(sql))return cachedResult();
    const result=await statement.run();if(result?.success!==false)ready.add(sql);return result;
   }};
   wrapped.set(wrapper,{sql,statement});return wrapper;
  }
 };
}
export async function setManagedForum(env,g,enabled){
 const {db,f}=scope(env,g);await initManagedForumSchema(db);
 await db.prepare("INSERT INTO community_novel_forum_settings(guild_id,forum_id,enabled) VALUES(?,?,?) ON CONFLICT(guild_id,forum_id) DO UPDATE SET enabled=excluded.enabled").bind(g,f,enabled?1:0).run();
}
export function mergeForumTags(existing){
 if(!Array.isArray(existing)||existing.some(t=>!snow(t.id)||typeof t.name!=='string'))throw Error('novel_forum_tags_invalid');
 const missing=tags.filter(n=>!existing.some(t=>t.name===n&&!t.moderated));
 if(existing.some(t=>missing.includes(t.name)))throw Error('novel_forum_tag_moderated');
 if(existing.length+missing.length>20)throw Error('novel_forum_tag_capacity');
 return {missing,available:[...existing.map(t=>({id:t.id,name:t.name,moderated:!!t.moderated,emoji_id:t.emoji_id??null,emoji_name:t.emoji_name??null})),...missing.map(name=>({name,moderated:false}))]};
}
async function publishedPoll(env,g,chapter){
 if(chapter<2)return null;
 const db=env.CHAT_DB,source=await db.prepare("SELECT thread_id,message_id FROM community_novel_publications WHERE guild_id=? AND novel_id='soyo' AND chapter_no=? AND forum_id=? AND status='published'").bind(g,chapter-1,env.COMMUNITY_NOVEL_FORUM_ID).first();
 if(!source||!snow(source.thread_id))return null;
 const p=await readBranchPoll(db,g,'soyo',chapter);if(!p)return null;
 const c=await readNovelChapter(db,g,'soyo',chapter-1);
 const footer=await readNovelNextLink(db,g,'soyo',chapter-1);
 const receipt=footer&&await db.prepare('SELECT footer_id FROM community_novel_layout_receipts WHERE guild_id=? AND novel_id=? AND chapter_no=? AND thread_id=? AND starter_id=? AND footer_id=?').bind(g,'soyo',chapter-1,source.thread_id,source.message_id,footer.message_id||'').first();
 const footerUrl=receipt&&footer.forum_id===env.COMMUNITY_NOVEL_FORUM_ID&&footer.thread_id===source.thread_id&&footer.starter_id===source.message_id&&snow(footer.message_id)?link(g,source.thread_id)+'/'+footer.message_id:null;
 return {p,c,source,footerUrl,footerStatus:footer?.status};
}
// Discord timestamps render in each reader's local timezone and count down client-side.
const stamp=(ms,style='R')=>'<t:'+Math.floor(ms/1000)+':'+style+'>';
export async function publicSerialStatus(env,g,now=Date.now(),poll=null){
 const db=env.CHAT_DB;let today;
 try{today=dailySchedule(env,now);}catch{return {progress:'更新计划暂未配置',schedule:'等待系统公告',ballot:poll?.status==='open'?'等待管理员结算':''};}
 await initDailySchema(db);
 const midnight=dailySchedule({...env,COMMUNITY_NOVEL_DAILY_CUTOFF:'00:00',COMMUNITY_NOVEL_DAILY_PUBLISH_AT:'00:00'},now).publishAt;
 const published=await db.prepare("SELECT COUNT(*) AS total FROM community_novel_publications p JOIN community_novel_chapters c ON c.guild_id=p.guild_id AND c.novel_id=p.novel_id AND c.chapter_no=p.chapter_no WHERE p.guild_id=? AND p.novel_id='soyo' AND p.forum_id=? AND p.status='published' AND p.updated_at>=? AND p.updated_at<?").bind(g,env.COMMUNITY_NOVEL_FORUM_ID,midnight,midnight+86400000).first();
 const run=await db.prepare("SELECT day,start_chapter,target_chapter,publish_at,status FROM community_novel_daily_runs WHERE guild_id=? AND novel_id='soyo' AND (day=? OR status='active') ORDER BY CASE WHEN status='active' THEN 0 ELSE 1 END LIMIT 1").bind(g,today.day).first();
 const daily=env.COMMUNITY_NOVEL_DAILY_ENABLED==='1',auto=daily&&env.COMMUNITY_NOVEL_AUTO_PUBLISH_ENABLED==='1'&&env.COMMUNITY_NOVEL_PUBLISH_ENABLED==='1';
 const tomorrow=dailySchedule(env,now+86400000),completeToday=(run?.day===today.day&&run.status==='complete')||(!run&&Number(published?.total||0)>=today.count);
 const target=run?.day===today.day?run.target_chapter-run.start_chapter:today.count;
 const progress='今日已公开 '+Number(published?.total||0)+' 章'+(daily?' · 计划 '+target+' 章':' · 手动连载');
 let schedule='手动发布 · 以系统公告为准';
 if(auto){
  const at=run?.status==='active'?run.publish_at:completeToday?tomorrow.publishAt:today.publishAt;
  schedule=at>now?'计划更新 '+stamp(at,'F')+'（'+stamp(at)+'）':'已到计划发布时间 · 等待审核／发布';
 }else if(daily)schedule='每日连载已开启 · 章节由编辑确认发布';
 let ballot='';
 if(poll?.status==='open'){
  if(!daily)ballot='投票开放 · 由管理员结算（无固定截止）';
  else {
   const earliest=Math.max(poll.opened_at+6*3600000,completeToday?tomorrow.cutoffAt:today.cutoffAt);
   ballot=earliest>now?'最早自动结算 '+stamp(earliest,'F')+'（'+stamp(earliest)+'）；管理员可提前结算':'已进入自动结算时间窗 · 以实际结算为准';
  }
 }else if(poll?.status==='tie')ballot='平票 · 等待系统裁决';
 else if(poll?.status==='settled')ballot=poll.winner?'已结算 · '+['A','B','C'][poll.winner-1]+' 胜出':'已结算 · 无票，按原大纲推进';
 return {progress,schedule,ballot};
}
export async function managedForumPayload(env,g,slot,posts=[],now=Date.now()){
 return renderForumPayload(env,g,slot,posts,now,await readerChapters(env,g,{limit:8}));
}
async function renderForumPayload(env,g,slot,posts,now,chapters){
 const db=env.CHAT_DB;
 const known=new Map(posts.filter(p=>p.status==='published'&&snow(p.thread_id)).map(p=>[p.slot,p.thread_id]));
 if(slot==='home'){
  const latest=chapters.rows[0];
  const links=fixed.filter(([s])=>s!=='home'&&known.has(s)).map(([s,t])=>'['+t+']('+link(g,known.get(s))+')');
  const poll=latest?await publishedPoll(env,g,latest.chapter_no+1):null;
  const status=await publicSerialStatus(env,g,now,poll?.p);
  const recent=chapters.rows.map(c=>'[第 '+c.chapter_no+' 章 · '+clip(c.title,32).replace(/[\[\]]/g,'')+']('+link(g,c.thread_id)+')').join('\n');
  return msg('## 【系统终端 · 连载总目录】\n**身为服主的我，竟然觉醒了三角洲行动系统**\n*我们永远不知道 SOYO 的系统奖励有多丰厚。*\n\n**连载档案** · 已公开 '+chapters.total+' 章\n'+(latest?'最新：第 '+latest.chapter_no+' 章 · '+clip(latest.title,45):'当前篇章：等待首章解锁')+'\n\n**近期章节**\n'+(recent||'等待首章解锁。')+'\n-# 全部章节可通过下方目录查看。\n\n**追更安排**\n'+status.progress+'\n'+status.schedule+(status.ballot?'\n主线抉择 · '+status.ballot:'')+'\n\n**终端入口**\n'+(links.join('　·　')||'常驻终端初始化中。'),[...(latest?[row(urlBtn('最新章节',link(g,latest.thread_id)),...(poll?.p.status==='open'&&poll.footerUrl?[urlBtn('文末投票',poll.footerUrl)]:[]))]:[]),row(btn('章节目录','catalog',2),btn('共创中心','community',1),btn('奖励图鉴','rewards'))]);
 }
 if(slot==='cast')return msg('## 【系统 · 参演登记】\n群友参演登记处 · 自愿申请虚构人物卡，本人确认后才用于创作。性格、语气、身份和演绎许可仅在私密面板中填写；不要在公开评论中提供私人信息。可以随时撤回后续授权，已发布章节不自动删除。',[row(btn('申请／管理角色','card',1),btn('小说大厅','home'))]);
 if(slot==='rewards'){
  const rewards=await readerRewards(env,g,{limit:5});
  return msg('## 【系统 · 奖励图鉴】\nSOYO 的系统奖励记录 · 已公开 '+rewards.total+' 条奖励记录\n\n'+(rewards.rows.map(r=>'第 '+r.chapter_no+' 章 · '+clip(r.kind,20)+' · **'+clip(r.name,80)+'**\n'+clip(r.detail,180)).join('\n\n')||'系统奖励仍然是个谜。'),[row(btn('完整图鉴','rewards',1),btn('小说大厅','home'))]);
 }
 if(slot==='proposals'){
  // Proposals are public only for the next chapter after the latest published chapter.
  // Never disclose a future batch's private working state or unpublished decisions.
  const chapter=(chapters.rows[0]?.chapter_no||0)+1;
  const work=await readNovelWork(db,g,'soyo');
  const proposals=work&&work.chapter_no===chapter-1?await listNovelProposals(db,g,'soyo',chapter):[];
  return msg('## 【系统 · 剧情提案】\n群友提案委员会 · 至少 5 票赞成且赞成率达到 60% 方可通过。请勿提交现实隐私。\n\n'+(proposals.length?'当前公开轮次 · 第 '+chapter+' 章\n'+proposals.map(p=>clip(p.idea,100)+' · '+p.yes_count+' 赞成 / '+p.no_count+' 反对 · '+({open:'开放',approved:'通过',rejected:'未通过'}[p.status]||'已结算')).join('\n'):'暂无可展示的公开提案。'),[row(btn('查看／投票／提交提案','proposals',1),btn('小说大厅','home'))]);
 }
 const match=/^poll-(\d{1,6})$/.exec(slot);if(!match)return null;
 const data=await publishedPoll(env,g,Number(match[1]));if(!data)return null;
 const {p,c,source,footerUrl}=data;
 const serial=await publicSerialStatus(env,g,now,p);
 const status=p.status==='open'?'投票开放':p.status==='tie'?'平票，等待裁决':p.winner?'已结算 · '+['A','B','C'][p.winner-1]+' 胜出':'已结算 · 无票，按原大纲推进';
 // Previously created voting threads remain as safe redirects. No new standalone
 // poll threads are created; votes always share the same underlying ballot.
 if(footerUrl)return msg('## 剧情投票入口已迁移\n第 '+p.chapter+' 章的剧情投票现已统一放在上一章正文末尾，原有投票记录继续有效。\n\n'+status,[row(urlBtn(p.status==='open'?'前往文末投票':'查看文末记录',footerUrl),btn('小说大厅','home'))]);
 return msg('## 【系统 · 主线抉择】第 '+p.chapter+' 章\n'+clip(c?.preview||'',500)+'\n\n'+p.options.map((o,i)=>'**'+['A','B','C'][i]+'** · '+clip(o,150)+'（'+p.counts[i]+' 票）').join('\n')+'\n\n'+status+(p.status==='open'?'\n'+serial.ballot:'')+'\n来源章节：'+link(g,source.thread_id),[...(p.status==='open'?[row(...[1,2,3].map(k=>btn('投票 '+['A','B','C'][k-1],'vote-'+p.chapter+'-'+k,1)))]:[]),row(btn('共创中心','community'),btn('小说大厅','home'))]);
}
export async function runManagedForumTick(env,{now=Date.now(),fetcher=fetch,manual=false}={}){
 const g=env.COMMUNITY_NOVEL_TEST_GUILD_ID;let scoped;try{scoped=scope(env,g);}catch{return {status:'disabled'};}
 const {f}=scoped,db=forumDatabase(scoped.db);
 env={...env,CHAT_DB:db};
 await initManagedForumSchema(db);
 const token=crypto.randomUUID();
 const lease=await db.prepare("UPDATE community_novel_forum_settings SET lease_until=?,lease_token=? WHERE guild_id=? AND forum_id=? AND enabled=1 AND lease_until<=?").bind(now+120000,token,g,f,now).run();
 if(lease.meta?.changes!==1)return {status:'inactive_or_busy'};
 try{
  let result;
  try{result=await maintainForum(env,g,f,db,now,fetcher);}
  catch(e){result={status:'failed',error:maintenanceFailure(e)};}
  try{await recordRun(db,g,f,now,manual?'manual':'cron',result);}
  catch{console.warn('novel_forum_log_write_failed');return {...result,logFailed:true};}
  return result;
 }finally{await db.prepare("UPDATE community_novel_forum_settings SET lease_until=0,lease_token='' WHERE guild_id=? AND forum_id=? AND lease_token=?").bind(g,f,token).run();}
}
async function maintainForum(env,g,f,db,now,fetcher){
 const api=(path,method='GET',body)=>fetcher('https://discord.com/api/v10'+path,{method,headers:{Authorization:'Bot '+env.BOT_TOKEN,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:'manual',signal:AbortSignal.timeout(12000)});
 const state=()=>readManagedForum(env,g);
 const fail=async r=>{
  let code;
  try{code=(await r.json()).code;}catch{}
  return 'discord_http_'+r.status+(Number.isSafeInteger(code)?'_'+code:'');
 };
 const refreshBlocked=async(slot,error)=>{
  await db.prepare("UPDATE community_novel_forum_posts SET error=?,updated_at=? WHERE guild_id=? AND forum_id=? AND slot=? AND status='published'").bind(error,now,g,f,slot).run();
  return {status:'refresh_blocked',slot,error};
 };
  const response=await api('/channels/'+f);if(!response.ok)return {status:'forum_unavailable',error:await fail(response)};
  const forum=await response.json();if(forum.id!==f||forum.guild_id!==g||forum.type!==15)throw Error('novel_forum_mismatch');
  const merged=mergeForumTags(forum.available_tags||[]);
  if(merged.missing.length){
   const r=await api('/channels/'+f,'PATCH',{available_tags:merged.available});return {status:r.ok?'tags_updated':'tags_blocked',error:r.ok?undefined:await fail(r),missing:merged.missing};
  }
  const current=await state(),posts=current.posts,map=new Map(posts.map(p=>[p.slot,p]));
  const chapters=await readerChapters(env,g,{limit:8});
  // Story-thread footer is now the sole public poll surface. Maintain only
  // already-published legacy poll threads as redirects; never create a new one.
  const desired=[...fixed];
  for(const p of posts)if(/^poll-\d+$/.test(p.slot)&&p.status==='published')desired.push([p.slot,'旧剧情投票入口','剧情投票']);
  // A locked, removed or temporarily unavailable registered post must not block
  // initialization or refresh of every other slot. Persist the failure and retry
  // failed refreshes after independent work, oldest first.
  const failedSlot=slot=>{const p=map.get(slot);return p?.status==='published'&&!!p.error;};
  // Finish missing permanent posts before re-rendering the directory for each link.
  const priority=slot=>failedSlot(slot)?2:!map.has(slot)&&fixed.some(([key])=>key===slot)?0:1;
  desired.sort((a,b)=>priority(a[0])-priority(b[0])||(failedSlot(a[0])&&failedSlot(b[0])?map.get(a[0]).updated_at-map.get(b[0]).updated_at:0));
  for(const [slot,title,tag] of desired){
   const old=map.get(slot);if(old&&old.status!=='published')continue;
   if(failedSlot(slot)&&now-old.updated_at<300000)continue;
   const payload=await renderForumPayload(env,g,slot,posts,now,chapters);if(!payload)continue;
   const rendered=JSON.stringify(payload);if(old?.rendered===rendered)continue;
   if(old){
    // Only edit the registered starter message in the registered thread. Never create a replacement on 404.
    let thread,t;
    try{
      thread=await api('/channels/'+old.thread_id);
      if(!thread.ok){
       const error=await fail(thread);
       // Retire only a legacy poll with an explicit Unknown Channel response and
       // a verified replacement footer. Keep the registry and error for audit;
       // never recreate a missing legacy thread or touch its underlying ballot.
       const pollSlot=/^poll-(\d{1,6})$/.exec(slot);
       if(error==='discord_http_404_10003'&&pollSlot){
        const replacement=await publishedPoll(env,g,Number(pollSlot[1]));
        if(replacement?.footerUrl&&replacement.footerStatus==='created'){
         const retired=await db.prepare("UPDATE community_novel_forum_posts SET status='retired',error=?,updated_at=? WHERE guild_id=? AND forum_id=? AND slot=? AND status='published' AND thread_id=? AND message_id=?").bind(error,now,g,f,slot,old.thread_id,old.message_id).run();
         if(retired.meta?.changes===1)return {status:'retired_legacy_poll',slot};
         return {status:'claimed_elsewhere',slot};
        }
       }
       return await refreshBlocked(slot,error);
      }
      t=await thread.json();
     }
    catch{return await refreshBlocked(slot,'network_or_response_unknown');}
    if(t.id!==old.thread_id||t.parent_id!==f||t.guild_id!==g)return await refreshBlocked(slot,'novel_forum_thread_mismatch');
    if(t.thread_metadata?.locked)return await refreshBlocked(slot,'thread_locked');
    try{
     if(t.thread_metadata?.archived){const reopen=await api('/channels/'+old.thread_id,'PATCH',{archived:false});if(!reopen.ok)return await refreshBlocked(slot,await fail(reopen));}
     const r=await api('/channels/'+old.thread_id+'/messages/'+old.message_id,'PATCH',payload);
     if(!r.ok)return await refreshBlocked(slot,await fail(r));
    }catch{return await refreshBlocked(slot,'network_or_response_unknown');}
    await db.prepare("UPDATE community_novel_forum_posts SET rendered=?,error=NULL,updated_at=? WHERE guild_id=? AND forum_id=? AND slot=? AND status='published'").bind(rendered,now,g,f,slot).run();
    return {status:'refreshed',slot};
   }
   const tagId=forum.available_tags.find(t=>t.name===tag&&!t.moderated)?.id;if(!snow(tagId))throw Error('novel_forum_tag_invalid');
   const claim=await db.prepare("INSERT INTO community_novel_forum_posts(guild_id,forum_id,slot,status,updated_at) VALUES(?,?,?,'sending',?) ON CONFLICT DO NOTHING").bind(g,f,slot,now).run();
   if(claim.meta?.changes!==1)return {status:'claimed_elsewhere',slot};
   let status='unknown',threadId=null,messageId=null,error='network_or_response_unknown';
   try{
    const r=await api('/channels/'+f+'/threads','POST',{name:title,applied_tags:[tagId],auto_archive_duration:1440,message:payload});
    if(r.ok){const t=await r.json();if(snow(t.id)&&t.parent_id===f&&snow(t.message?.id)){status='published';threadId=t.id;messageId=t.message.id;error=null;}}
    else{error=await fail(r);if([400,401,403,404,405,413,429].includes(r.status))status='rejected';}
   }catch{}
   await db.prepare("UPDATE community_novel_forum_posts SET status=?,thread_id=?,message_id=?,rendered=?,error=?,updated_at=? WHERE guild_id=? AND forum_id=? AND slot=? AND status='sending'").bind(status,threadId,messageId,status==='published'?rendered:'',error,now,g,f,slot).run();
   return {status,slot,error};
  }
  const home=map.get('home');
  if(home?.status==='published'&&current.pinState!=='pinned'){
   const active=await api('/guilds/'+g+'/threads/active');if(!active.ok)return {status:'pin_blocked',error:await fail(active)};
   const threads=(await active.json()).threads;if(!Array.isArray(threads))throw Error('novel_forum_threads_invalid');
   const pinned=threads.find(t=>t.parent_id===f&&(Number(t.flags)&2));
   if(pinned&&pinned.id!==home.thread_id)return {status:'pin_preserved'};
   if(!pinned){const h=await api('/channels/'+home.thread_id);if(!h.ok)return {status:'pin_blocked',error:await fail(h)};const t=await h.json();if(t.id!==home.thread_id||t.parent_id!==f||t.guild_id!==g||t.thread_metadata?.locked)return {status:'pin_blocked'};
    const r=await api('/channels/'+home.thread_id,'PATCH',{flags:Number(t.flags||0)|2,...(t.thread_metadata?.archived?{archived:false}:{})});if(!r.ok)return {status:'pin_blocked',error:await fail(r)};}
   await db.prepare("UPDATE community_novel_forum_settings SET pin_state='pinned' WHERE guild_id=? AND forum_id=?").bind(g,f).run();return {status:'pinned'};
  }
  const blocked=posts.filter(p=>!retiredLegacyPoll(p)&&(p.status!=='published'||p.error)).map(p=>p.slot);
  return {status:blocked.length?'pending_attention':'up_to_date',blocked};
}
// Public entry points are verified against the exact registered message and guild.
export async function verifiedPublicSlot(env,i){
 let s;try{s=scope(env,i.guild_id);}catch{return null;}
 const {db,f}=s;await initManagedForumSchema(db);
 const r=await db.prepare("SELECT p.slot FROM community_novel_forum_posts p JOIN community_novel_forum_settings s ON s.guild_id=p.guild_id AND s.forum_id=p.forum_id WHERE p.guild_id=? AND p.forum_id=? AND p.thread_id=? AND p.message_id=? AND p.status='published' AND s.enabled=1").bind(i.guild_id,f,i.channel_id,i.message?.id||'').first();
 return r?.slot||null;
}
export async function resetManagedForumRejected(env,g){
 const {db,f}=scope(env,g);await initManagedForumSchema(db);
 const r=await db.prepare("DELETE FROM community_novel_forum_posts WHERE guild_id=? AND forum_id=? AND status='rejected'").bind(g,f).run();return r.meta?.changes||0;
}

