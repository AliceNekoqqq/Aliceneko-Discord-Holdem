// One durable, Bot-authored navigation reply per published chapter.
// Creation is non-idempotent: unknown/sending POSTs never repeat. Edits are verified by
// reading the one recorded message and never produce a second reply.
import {initPublicationSchema} from './community-novel-forum.mjs';
import {readNovelChapter,readNovelBranchOptions} from './community-novel.mjs';
import {chapterStarterContent,chapterVoteControls,starterHasVote,footerContent,starterCanClean} from './community-novel-presentation.mjs';
const schema="CREATE TABLE IF NOT EXISTS community_novel_next_links(guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,chapter_no INTEGER NOT NULL,forum_id TEXT NOT NULL,thread_id TEXT NOT NULL,starter_id TEXT NOT NULL,status TEXT NOT NULL,message_id TEXT,linked_thread_id TEXT,intended_thread_id TEXT,attempts INTEGER NOT NULL DEFAULT 0,retry_at INTEGER NOT NULL DEFAULT 0,error TEXT,updated_at INTEGER NOT NULL,PRIMARY KEY(guild_id,novel_id,chapter_no))";
const layoutSchema="CREATE TABLE IF NOT EXISTS community_novel_layout_receipts(guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,chapter_no INTEGER NOT NULL,thread_id TEXT NOT NULL,starter_id TEXT NOT NULL,footer_id TEXT NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(guild_id,novel_id,chapter_no))";
const ballotSchema="CREATE TABLE IF NOT EXISTS community_novel_footer_ballot_receipts(guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,chapter_no INTEGER NOT NULL,footer_id TEXT NOT NULL,ballot_state TEXT NOT NULL,PRIMARY KEY(guild_id,novel_id,chapter_no))";
const snow=v=>typeof v==='string'&&/^\d{17,20}$/.test(v);
const known=new Set([400,401,403,404,405,413,429]);
const latest='📖 **当前已是最新章节**\n-# 下一章发布后，此处自动更新。';
export const nextChapterText=(guild,thread)=>{if(!thread)return latest;if(!snow(guild)||!snow(thread))throw Error('novel_link_scope');return '📖 [**阅读下一章 →**](https://discord.com/channels/'+guild+'/'+thread+')';};
const contentPayload=(content,components=[])=>({content,components,allowed_mentions:{parse:[]},flags:4});
const ids=rows=>(rows||[]).flatMap(r=>(r.components||[]).map(c=>c.custom_id||''));
const controlsMatch=(actual,expected)=>JSON.stringify(ids(actual))===JSON.stringify(ids(expected));
export async function initNextLinkSchema(db){await initPublicationSchema(db);await db.prepare(schema).run();await db.prepare(layoutSchema).run();await db.prepare(ballotSchema).run();}
export async function readNovelNextLink(db,guild,id,number){await initNextLinkSchema(db);return db.prepare('SELECT * FROM community_novel_next_links WHERE guild_id=? AND novel_id=? AND chapter_no=?').bind(guild,id,number).first();}
const cooldown=60000,stalled=120000,maxAttempts=3;
export async function runNovelNextLinkTick(env,{now=Date.now(),fetcher=fetch}={}){
 const db=env.CHAT_DB,guild=String(env.COMMUNITY_NOVEL_TEST_GUILD_ID||''),forum=String(env.COMMUNITY_NOVEL_FORUM_ID||''),novel='soyo';
 if(env.COMMUNITY_NOVEL_ENABLED!=='1'||env.COMMUNITY_NOVEL_PUBLISH_ENABLED!=='1'||!db||!env.BOT_TOKEN||!snow(guild)||!snow(forum))return {status:'disabled'};
 await initNextLinkSchema(db);
 const api=(path,options={})=>fetcher('https://discord.com/api/v10'+path,{...options,headers:{...options.headers,Authorization:'Bot '+env.BOT_TOKEN},redirect:'manual',signal:AbortSignal.timeout(10000)});
 // Ballot transitions are independent of chapter publishing. A durable receipt avoids
 // repeatedly reading a confirmed footer when neither its link nor ballot changes.
 const ballotState="CASE WHEN n.thread_id IS NOT NULL OR l.linked_thread_id IS NOT NULL THEN 'closed' WHEN v.status='open' THEN 'open' WHEN v.status IS NULL THEN 'unopened' ELSE 'closed' END";
 const candidates=(await db.prepare(`SELECT p.chapter_no,p.thread_id,p.message_id AS starter_id,n.thread_id AS next_thread,l.status AS nav_status,l.message_id AS nav_message,l.linked_thread_id,l.intended_thread_id,l.attempts,l.retry_at,l.updated_at AS nav_updated,l.forum_id AS nav_forum,l.thread_id AS nav_thread,l.starter_id AS nav_starter,f.next_index,f.total,h.chapter_no AS layout_done,${ballotState} AS ballot_state
 FROM community_novel_publications p
 JOIN community_novel_chapters c ON c.guild_id=p.guild_id AND c.novel_id=p.novel_id AND c.chapter_no=p.chapter_no
 LEFT JOIN community_novel_publications n ON n.guild_id=p.guild_id AND n.novel_id=p.novel_id AND n.chapter_no=p.chapter_no+1 AND n.forum_id=p.forum_id AND n.status='published'
 LEFT JOIN community_novel_next_links l ON l.guild_id=p.guild_id AND l.novel_id=p.novel_id AND l.chapter_no=p.chapter_no
 LEFT JOIN community_novel_layout_receipts h ON h.guild_id=p.guild_id AND h.novel_id=p.novel_id AND h.chapter_no=p.chapter_no AND h.thread_id=p.thread_id AND h.starter_id=p.message_id AND h.footer_id=l.message_id
 LEFT JOIN community_novel_branch_polls v ON v.guild_id=p.guild_id AND v.novel_id=p.novel_id AND v.chapter_no=p.chapter_no+1
 LEFT JOIN community_novel_footer_ballot_receipts b ON b.guild_id=p.guild_id AND b.novel_id=p.novel_id AND b.chapter_no=p.chapter_no AND b.footer_id=l.message_id
 LEFT JOIN community_novel_publication_floors f ON f.guild_id=p.guild_id AND f.novel_id=p.novel_id AND f.chapter_no=p.chapter_no
 WHERE p.guild_id=? AND p.novel_id=? AND p.forum_id=? AND p.status='published' AND p.thread_id IS NOT NULL AND p.message_id IS NOT NULL
 AND (f.chapter_no IS NULL OR (f.next_index=f.total AND f.thread_id=p.thread_id))
 AND (l.chapter_no IS NULL OR (l.status='created' AND (h.chapter_no IS NULL OR COALESCE(b.ballot_state,'')<>(${ballotState}) OR (n.thread_id IS NOT NULL AND COALESCE(l.linked_thread_id,'')<>n.thread_id)))
 OR (l.status IN ('create_retry','edit_retry') AND l.retry_at<=?)
 OR (l.status IN ('updating','edit_unknown') AND l.updated_at<=?))
 ORDER BY p.chapter_no DESC LIMIT 8`).bind(guild,novel,forum,now,now-stalled).all()).results;
 const result={status:'checked',created:0,updated:0,reconciled:0,blocked:0,skipped:0};
 let writes=0;
 const sourceCurrent="EXISTS(SELECT 1 FROM community_novel_publications p WHERE p.guild_id=community_novel_next_links.guild_id AND p.novel_id=community_novel_next_links.novel_id AND p.chapter_no=community_novel_next_links.chapter_no AND p.forum_id=community_novel_next_links.forum_id AND p.thread_id=community_novel_next_links.thread_id AND p.message_id=community_novel_next_links.starter_id AND p.status='published')";
 async function threadVerified(id){
  if(!snow(id))return false;
  const r=await api('/channels/'+id);if(!r.ok)return false;
  const t=await r.json();return t.id===id&&t.guild_id===guild&&t.parent_id===forum&&t.type===11;
 }
 for(const p of candidates){
  if(writes>=2)break;
  const scope=[guild,novel,p.chapter_no],target=p.next_thread||p.linked_thread_id||null;
  if(!snow(p.thread_id)||!snow(p.starter_id)||(target&&(!snow(target)||target===p.thread_id))||(p.nav_status&&(p.nav_forum!==forum||p.nav_thread!==p.thread_id||p.nav_starter!==p.starter_id))){result.blocked++;continue;}
  const path='/channels/'+p.thread_id+'/messages/';
  const finish=async(status,msg,linked,intended,error,retry=0)=>db.prepare("UPDATE community_novel_next_links SET status=?,message_id=?,linked_thread_id=?,intended_thread_id=?,error=?,retry_at=?,updated_at=? WHERE guild_id=? AND novel_id=? AND chapter_no=? AND thread_id=? AND status IN ('creating','updating','edit_unknown') AND "+sourceCurrent).bind(status,msg,linked,intended,error,retry,now,...scope,p.thread_id).run();
  try{
   if(!await threadVerified(p.thread_id)||(target&&!await threadVerified(target))){result.skipped++;continue;}
   // Source is the recorded Bot starter; never inspect ordinary replies.
   const sr=await api(path+p.starter_id);if(!sr.ok){result.skipped++;continue;}
   const starter=await sr.json();
   if(starter.id!==p.starter_id||starter.channel_id!==p.thread_id||starter.author?.bot!==true){result.blocked++;continue;}
   if(p.total==null&&starter.components?.some(row=>row.components?.some(c=>c.custom_id==='novel-public:read-'+p.chapter_no))){result.skipped++;continue;}
   const chapter=await readNovelChapter(db,guild,novel,p.chapter_no);if(!chapter){result.skipped++;continue;}
   const options=starterHasVote(starter,p.chapter_no)?await readNovelBranchOptions(db,guild,novel,p.chapter_no):[];
   const vote=options.length===3,ballot=p.ballot_state;
   const controls=chapterVoteControls(p.chapter_no,options,{closed:ballot!=='open'});
   const fullContent=(thread,state)=>footerContent(chapter,options,nextChapterText(guild,thread),{closed:state==='closed',unopened:state==='unopened'});
   const desired=fullContent(target,ballot);
   const rememberBallot=async footerId=>db.prepare("INSERT INTO community_novel_footer_ballot_receipts(guild_id,novel_id,chapter_no,footer_id,ballot_state) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM community_novel_next_links l WHERE l.guild_id=? AND l.novel_id=? AND l.chapter_no=? AND l.message_id=? AND l.status='created') ON CONFLICT(guild_id,novel_id,chapter_no) DO UPDATE SET footer_id=excluded.footer_id,ballot_state=excluded.ballot_state").bind(...scope,footerId,ballot,...scope,footerId).run();
   if(desired.length>2000){result.blocked++;continue;}
   // Clean only the exact known starter, only after the richer footer is confirmed.
   // Legacy inline chapters retain their full original embeds; split prose loses no text.
   const cleanStarter=async footerId=>{
    if(p.layout_done||!snow(footerId)||!starterCanClean(starter,chapter,p.total!=null))return;
    const compact=chapterStarterContent(chapter,vote,{floors:p.total!=null});
    if(starter.content!==compact||(starter.components||[]).length||(p.total!=null&&(starter.embeds||[]).length)){
     try{
      const payload={content:compact,components:[],allowed_mentions:{parse:[]},...(p.total!=null?{embeds:[]}: {})};
      const response=await api(path+p.starter_id,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      if(!response.ok)return;
      const m=await response.json();if(m.id!==p.starter_id||m.channel_id!==p.thread_id||m.content!==compact||(m.components||[]).length||(p.total!=null&&(m.embeds||[]).length))return;
     }catch{return;}
    }
    await db.prepare('INSERT INTO community_novel_layout_receipts(guild_id,novel_id,chapter_no,thread_id,starter_id,footer_id,updated_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM community_novel_next_links l JOIN community_novel_publications p ON p.guild_id=l.guild_id AND p.novel_id=l.novel_id AND p.chapter_no=l.chapter_no WHERE l.guild_id=? AND l.novel_id=? AND l.chapter_no=? AND l.thread_id=? AND l.starter_id=? AND l.message_id=? AND l.status=\'created\' AND p.status=\'published\' AND p.thread_id=l.thread_id AND p.message_id=l.starter_id) ON CONFLICT DO NOTHING').bind(...scope,p.thread_id,p.starter_id,footerId,now,...scope,p.thread_id,p.starter_id,footerId).run();
   };
   if(!p.nav_message){
    let claim;
    if(!p.nav_status)claim=await db.prepare("INSERT INTO community_novel_next_links(guild_id,novel_id,chapter_no,forum_id,thread_id,starter_id,status,intended_thread_id,attempts,updated_at) SELECT ?,?,?,?,?,?,'creating',?,1,? WHERE EXISTS(SELECT 1 FROM community_novel_publications WHERE guild_id=? AND novel_id=? AND chapter_no=? AND forum_id=? AND thread_id=? AND message_id=? AND status='published') ON CONFLICT DO NOTHING").bind(...scope,forum,p.thread_id,p.starter_id,target,now,...scope,forum,p.thread_id,p.starter_id).run();
    else if(p.nav_status==='create_retry')claim=await db.prepare("UPDATE community_novel_next_links SET status='creating',intended_thread_id=?,attempts=attempts+1,error=NULL,updated_at=? WHERE guild_id=? AND novel_id=? AND chapter_no=? AND thread_id=? AND status='create_retry' AND message_id IS NULL AND retry_at<=? AND "+sourceCurrent).bind(target,now,...scope,p.thread_id,now).run();
    if(claim?.meta?.changes!==1)continue;
    writes++;
    let status='create_unknown',msg=null,error='network_or_response_unknown',retry=0,footerConfirmed=false;
    try{
     const r=await api(path.slice(0,-1),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(contentPayload(desired,controls))});
     if(r.ok){const m=await r.json();if(snow(m.id)&&m.channel_id===p.thread_id){msg=m.id;status='created';error=null;footerConfirmed=m.content===desired&&controlsMatch(m.components,controls);}}
     else{error='discord_http_'+r.status;status=known.has(r.status)?'create_rejected':'create_unknown';if(r.status===429&&(Number(p.attempts)||0)+1<maxAttempts){status='create_retry';retry=now+cooldown;}}
    }catch{/* No blind POST retry. */}
    const saved=await finish(status,msg,status==='created'?target:null,target,error,retry);if(status==='created'){result.created++;if(saved.meta?.changes===1&&footerConfirmed){await rememberBallot(msg);await cleanStarter(msg);}}else if(status!=='create_retry')result.blocked++;
   }else{
    if(!snow(p.nav_message)||(p.linked_thread_id&&!snow(p.linked_thread_id))||(p.intended_thread_id&&!snow(p.intended_thread_id))){result.blocked++;continue;}
    const get=await api(path+p.nav_message);if(!get.ok){result.skipped++;continue;}
    const msg=await get.json();
    if(msg.id!==p.nav_message||msg.channel_id!==p.thread_id||msg.author?.bot!==true){result.blocked++;continue;}
    // All previous canonical ballot renderings are acceptable; any unrelated text is not.
    const previous=['open','closed','unopened'].map(state=>fullContent(p.linked_thread_id,state)),legacy=nextChapterText(guild,p.linked_thread_id);
    // Compare the actual Bot message before editing; don't overwrite unexpected contents.
    // If a prior PATCH succeeded but its response was lost, reconcile without writing.
    if(msg.content===desired&&controlsMatch(msg.components,controls)){
     const r=await db.prepare("UPDATE community_novel_next_links SET status='created',linked_thread_id=?,intended_thread_id=?,error=NULL,retry_at=0,updated_at=? WHERE guild_id=? AND novel_id=? AND chapter_no=? AND thread_id=? AND message_id=? AND status=? AND "+sourceCurrent).bind(target,target,now,...scope,p.thread_id,p.nav_message,p.nav_status).run();
     if(r.meta?.changes===1){result.reconciled++;await rememberBallot(p.nav_message);await cleanStarter(p.nav_message);}continue;
    }
    if(!previous.includes(msg.content)&&msg.content!==legacy&&msg.content!==desired){await db.prepare("UPDATE community_novel_next_links SET status='blocked',error='navigation_message_changed',updated_at=? WHERE guild_id=? AND novel_id=? AND chapter_no=? AND thread_id=? AND message_id=? AND status=?").bind(now,...scope,p.thread_id,p.nav_message,p.nav_status).run();result.blocked++;continue;}
    // Updating the exact existing message is idempotent and only follows a verified GET.
    // An ambiguous prior edit is recovered only after the cooldown; at most 3 attempts.
    const attempt=p.nav_status==='created'?1:(Number(p.attempts)||0)+1;
    if(attempt>maxAttempts){await finish('edit_rejected',p.nav_message,p.linked_thread_id,target,'navigation_edit_attempts_exhausted');result.blocked++;continue;}
    const claim=await db.prepare("UPDATE community_novel_next_links SET status='updating',intended_thread_id=?,attempts=?,error=NULL,updated_at=? WHERE guild_id=? AND novel_id=? AND chapter_no=? AND thread_id=? AND message_id=? AND status=? AND updated_at=? AND "+sourceCurrent).bind(target,attempt,now,...scope,p.thread_id,p.nav_message,p.nav_status,p.nav_updated).run();
    if(claim.meta?.changes!==1)continue;
    writes++;
    let status='edit_unknown',error='network_or_response_unknown',retry=0;
    try{
     const r=await api(path+p.nav_message,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(contentPayload(desired,controls))});
     if(r.ok){const m=await r.json();if(m.id===p.nav_message&&m.channel_id===p.thread_id&&m.content===desired&&controlsMatch(m.components,controls)){status='created';error=null;}}
     else{error='discord_http_'+r.status;status=known.has(r.status)?'edit_rejected':'edit_unknown';if(r.status===429&&attempt<maxAttempts){status='edit_retry';retry=now+cooldown;}}
    }catch{/* Exact-message GET reconciliation before a possible edit retry. */}
    const saved=await finish(status,p.nav_message,status==='created'?target:p.linked_thread_id,target,error,retry);if(status==='created'){result.updated++;if(saved.meta?.changes===1){await rememberBallot(p.nav_message);await cleanStarter(p.nav_message);}}else if(status!=='edit_retry')result.blocked++;
   }
  }catch{result.skipped++;}
 }
 return result;
}
