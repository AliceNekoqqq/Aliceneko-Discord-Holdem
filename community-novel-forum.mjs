// Forum publication is explicitly enabled and invoked by an authorized editor.
import {readNovelChapter,readNovelBranchOptions} from './community-novel.mjs';
import {isCastJobCurrent} from './community-novel-cast.mjs';
const snow=v=>typeof v==='string'&&/^\d{17,20}$/.test(v);
const schema="CREATE TABLE IF NOT EXISTS community_novel_publications(guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,chapter_no INTEGER NOT NULL,forum_id TEXT NOT NULL,status TEXT NOT NULL,thread_id TEXT,message_id TEXT,error TEXT,updated_at INTEGER NOT NULL,PRIMARY KEY(guild_id,novel_id,chapter_no))";
// Keep each forum request well below upstream size limits. A long chapter is read
// in bounded Markdown replies in the same thread, with the original reader as a fallback.
// The approved original stays in D1; no truncation of the stored or readable manuscript.
export function splitPublishedText(text,limit=1800){const parts=[];let rest=text;while(rest.length>limit){let n=rest.lastIndexOf('\n',limit);if(n<limit/2)n=limit;if(/[\uD800-\uDBFF]/.test(rest[n-1]))n--;parts.push(rest.slice(0,n));rest=rest.slice(n);}if(rest)parts.push(rest);return parts;}
export const FORUM_JSON_MAX_BYTES=10000;
const wireBytes=s=>new TextEncoder().encode(s).length;
const floorSchema='CREATE TABLE IF NOT EXISTS community_novel_publication_floors(guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,chapter_no INTEGER NOT NULL,thread_id TEXT NOT NULL,digest TEXT NOT NULL,total INTEGER NOT NULL,next_index INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(guild_id,novel_id,chapter_no))';
export const splitForumFloors=body=>splitPublishedText(body,1750);
const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,'0')).join('');
const rejected=new Set([400,401,403,404,405,413,429]);
export function forumPayload(chapter,tag,options=[]){
 const prefix='第'+String(chapter.chapter_no).padStart(3,'0')+'章 · ';
 const name=Array.from(prefix+chapter.title.replace(/[\r\n\t]/g,' ')).reduce((s,ch)=>s.length+ch.length<=100?s+ch:s,'');
 const marker='SOYO连载 · 第'+chapter.chapter_no+'章';
 const make=(body,full)=>{
  const message={content:'**'+prefix+chapter.title+'**\n【系统公告】本章档案已解锁。虚构娱乐连载 · 欢迎在本帖讨论。'+(full?'':'\n正文按顺序发布在本帖下方楼层；「阅读完整正文」为备用阅读入口。'),allowed_mentions:{parse:[]},embeds:splitPublishedText(body,3800).map((description,i)=>({description,...(i===0?{color:11352991,footer:{text:marker}}:{color:11352991})}))};
  if(options.length===3){message.content+='\n\n**明日剧情预告**\n'+chapter.preview+'\n'+options.map((x,i)=>['A','B','C'][i]+' · '+x).join('\n')+'\n通过 /ai 小说 主线查看 与 主线投票 参与（以投票开放状态为准）。';}
  const controls=[];
  if(!full)controls.push({type:1,components:[{type:2,style:1,label:'阅读完整正文',custom_id:'novel-public:read-'+chapter.chapter_no}]});
  if(options.length===3)controls.push({type:1,components:options.map((_,i)=>({type:2,style:2,label:'投票 '+['A','B','C'][i],custom_id:'novel-branch:'+(chapter.chapter_no+1)+':'+(i+1)}))});
  if(controls.length)message.components=controls;
  return JSON.stringify({name,message,...(tag?{applied_tags:[tag]}:{})});
 };
 let payload=chapter.body.length<=5400?make(chapter.body,true):null;
 let floors=[];
 if(!payload||wireBytes(payload)>FORUM_JSON_MAX_BYTES){
  floors=splitForumFloors(chapter.body);
  payload=make('',false);
  if(wireBytes(payload)>FORUM_JSON_MAX_BYTES)throw Error('novel_forum_payload_budget');
 }
 return {body:payload,headers:{'Content-Type':'application/json'},floors};
}
export async function initPublicationSchema(db){await db.prepare(schema).run();await db.prepare(floorSchema).run();}
export async function readPublicationFloors(db,guild,id,number){await initPublicationSchema(db);return db.prepare('SELECT * FROM community_novel_publication_floors WHERE guild_id=? AND novel_id=? AND chapter_no=?').bind(guild,id,number).first();}
export async function readNovelPublication(db,guild,id,number){await initPublicationSchema(db);return db.prepare('SELECT * FROM community_novel_publications WHERE guild_id=? AND novel_id=? AND chapter_no=?').bind(guild,id,number).first();}
export async function publishNovelChapter(env,guild,id,number,fetcher=fetch,{includeBranchOptions=false,appendFloors=false}={}){
 const forum=String(env.COMMUNITY_NOVEL_FORUM_ID||''),db=env.CHAT_DB;let tag=String(env.COMMUNITY_NOVEL_CHAPTER_TAG_ID||'');
 if(env.COMMUNITY_NOVEL_ENABLED!=='1'||env.COMMUNITY_NOVEL_PUBLISH_ENABLED!=='1'||!snow(guild)||guild!==env.COMMUNITY_NOVEL_TEST_GUILD_ID||!snow(forum)||!db||!env.BOT_TOKEN||(tag&&!snow(tag)))throw Error('novel_publish_disabled');
 const chapter=await readNovelChapter(db,guild,id,number);if(!chapter)throw Error('novel_chapter_not_found');
 await initPublicationSchema(db);
 const find=()=>db.prepare('SELECT * FROM community_novel_publications WHERE guild_id=? AND novel_id=? AND chapter_no=?').bind(guild,id,number).first();
 let old=await find();if(appendFloors&&!old)throw Error('novel_floor_migration_not_needed');if(appendFloors&&old.status!=='published')return old;if(old&&old.status!=='ready'&&!(appendFloors&&old.status==='published'))return old;
 if(!await isCastJobCurrent(db,guild,id,chapter.job_id))throw Error('novel_cast_changed');
 const api=(path,options={})=>fetcher('https://discord.com/api/v10'+path,{...options,headers:{...options.headers,Authorization:'Bot '+env.BOT_TOKEN},redirect:'manual',signal:AbortSignal.timeout(15000)});
 const scope=[guild,id,number];
 const progress=()=>db.prepare('SELECT * FROM community_novel_publication_floors WHERE guild_id=? AND novel_id=? AND chapter_no=?').bind(...scope).first();
 const update=async(status,thread,message,error)=>db.prepare("UPDATE community_novel_publications SET status=?,thread_id=?,message_id=?,error=?,updated_at=? WHERE guild_id=? AND novel_id=? AND chapter_no=? AND status='sending'").bind(status,thread,message,error,Date.now(),...scope).run();
 const floors=splitForumFloors(chapter.body),digest=await hash(chapter.body);
 const insertProgress=async thread=>db.prepare('INSERT INTO community_novel_publication_floors(guild_id,novel_id,chapter_no,thread_id,digest,total,next_index) VALUES(?,?,?,?,?,?,0) ON CONFLICT DO NOTHING').bind(...scope,thread,digest,floors.length).run();
 // Known previous post: verify the exact registered thread; never create a second post.
 if(old){
  if(old.forum_id!==forum||!snow(old.thread_id)||!snow(old.message_id))throw Error('novel_forum_mismatch');
  const existing=await progress();
  if(old.status==='published'&&existing)return old;
  const pre=await api('/channels/'+old.thread_id);
  if(!pre.ok)throw Error('novel_forum_unavailable');
  const channel=await pre.json();
  if(channel.id!==old.thread_id||channel.parent_id!==forum||channel.guild_id!==guild||channel.type!==11)throw Error('novel_forum_mismatch');
  if(old.status==='published'){
   // Migrate only the old compact reader-only starter, not an inline or already migrated chapter.
   const check=await api('/channels/'+old.thread_id+'/messages/'+old.message_id);
   if(!check.ok)throw Error('novel_forum_unavailable');
   const starter=await check.json();
   if(starter.id!==old.message_id||starter.channel_id!==old.thread_id||!starter.components?.some(row=>row.components?.some(c=>c.custom_id==='novel-public:read-'+number)))throw Error('novel_floor_migration_not_needed');
  }else if(!existing||existing.thread_id!==old.thread_id||existing.digest!==digest||existing.total!==floors.length)throw Error('novel_floor_progress_mismatch');
  const claim=await db.prepare("UPDATE community_novel_publications SET status='sending',error=NULL,updated_at=? WHERE guild_id=? AND novel_id=? AND chapter_no=? AND status=? AND thread_id=? AND EXISTS(SELECT 1 FROM community_novel_cast_jobs WHERE job_id=? AND guild_id=? AND novel_id=? AND version=COALESCE((SELECT version FROM community_novel_cast_versions WHERE guild_id=? AND novel_id=?),0))").bind(Date.now(),...scope,old.status,old.thread_id,chapter.job_id,guild,id,guild,id).run();
  if(claim.meta?.changes!==1)return find();
  if(!existing)await insertProgress(old.thread_id);
 }else{
  // Preflight is read-only; failure here never claims publication.
  const pre=await api('/channels/'+forum);if(!pre.ok)throw Error('novel_forum_unavailable');
  const channel=await pre.json();if(channel.id!==forum||channel.guild_id!==guild||channel.type!==15)throw Error('novel_forum_mismatch');
  if(!tag&&env.COMMUNITY_NOVEL_FORUM_MANAGEMENT_ENABLED==='1')tag=channel.available_tags?.find(t=>t.name==='小说正文'&&!t.moderated)?.id||'';
  if((channel.flags&16)&&!tag)throw Error('novel_forum_tag_required');
  if(tag&&!channel.available_tags?.some(t=>t.id===tag&&!t.moderated))throw Error('novel_forum_tag_invalid');
  const options=includeBranchOptions?await readNovelBranchOptions(db,guild,id,number):[];
  const {floors:bodyFloors,...request}=forumPayload(chapter,tag,options);
  const claim=await db.prepare("INSERT INTO community_novel_publications(guild_id,novel_id,chapter_no,forum_id,status,updated_at) SELECT ?,?,?,?,'sending',? WHERE EXISTS(SELECT 1 FROM community_novel_cast_jobs WHERE job_id=? AND guild_id=? AND novel_id=? AND version=COALESCE((SELECT version FROM community_novel_cast_versions WHERE guild_id=? AND novel_id=?),0)) ON CONFLICT(guild_id,novel_id,chapter_no) DO NOTHING").bind(guild,id,number,forum,Date.now(),chapter.job_id,guild,id,guild,id).run();
  if(claim.meta?.changes!==1){const current=await find();if(current)return current;throw Error('novel_cast_changed');}
  let status='unknown',thread=null,message=null,error='network_or_response_unknown';
  try{
   const res=await api('/channels/'+forum+'/threads',{method:'POST',...request});
   if(res.ok){const t=await res.json();if(snow(t.id)&&t.parent_id===forum&&snow(t.message?.id)){thread=t.id;message=t.message.id;status=bodyFloors.length?'sending':'published';error=null;}}
   else if(rejected.has(res.status)){status='rejected';error='discord_http_'+res.status;}
   else error='discord_http_'+res.status;
  }catch{/* Unknown thread creation stays locked. */}
  await update(status,thread,message,error);
  if(status!=='sending')return find();
  await insertProgress(thread);
  old=await find();
 }
 // Each sequential, bounded request is acknowledged and durably advanced before the next.
 // A crash between Discord acceptance and D1 checkpoint leaves status=sending (never resend).
 const thread=old.thread_id,message=old.message_id;
 const journal=await progress();
 if(!journal||journal.digest!==digest||journal.total!==floors.length||journal.thread_id!==thread||journal.next_index<0||journal.next_index>floors.length)throw Error('novel_floor_progress_mismatch');
 for(let i=journal.next_index;i<floors.length;i++){
  if(!await isCastJobCurrent(db,guild,id,chapter.job_id)){await update('unknown',thread,message,'novel_cast_changed_during_floors');return find();}
  // Public replies contain prose only; progress counters remain private in D1.
  const content=floors[i];
  const body=JSON.stringify({content,allowed_mentions:{parse:[]}});
  if(content.length>2000||wireBytes(body)>FORUM_JSON_MAX_BYTES)throw Error('novel_floor_payload_budget');
  let error='network_or_response_unknown',status=content.trim()?'unknown':'accepted';
  // Discord cannot display whitespace-only messages; the original, including whitespace, is retained in D1.
  if(content.trim())try{
   const res=await api('/channels/'+thread+'/messages',{method:'POST',body,headers:{'Content-Type':'application/json'}});
   if(res.ok){const sent=await res.json();if(snow(sent.id)&&sent.channel_id===thread){status='accepted';error=null;}}
   else {status=rejected.has(res.status)?'rejected':'unknown';error='discord_http_'+res.status;}
  }catch{/* Never retry an ambiguous floor. */}
  if(status!=='accepted'){await update(status,thread,message,error);return find();}
  const step=await db.prepare('UPDATE community_novel_publication_floors SET next_index=? WHERE guild_id=? AND novel_id=? AND chapter_no=? AND thread_id=? AND next_index=?').bind(i+1,...scope,thread,i).run();
  if(step.meta?.changes!==1)throw Error('novel_floor_checkpoint_failed');
 }
 await update('published',thread,message,null);
 return find();
}
// Only confirmed Discord rejection is eligible for manual retry. Unknown/sending stays locked.
export async function resetRejectedPublication(env,guild,id,number){
 if(env.COMMUNITY_NOVEL_ENABLED!=='1'||env.COMMUNITY_NOVEL_PUBLISH_ENABLED!=='1'||guild!==env.COMMUNITY_NOVEL_TEST_GUILD_ID||!snow(guild)||!Number.isSafeInteger(number)||number<1)throw Error('novel_publish_disabled');
 const db=env.CHAT_DB;await initPublicationSchema(db);
 const resumed=await db.prepare("UPDATE community_novel_publications SET status='ready',error=NULL,updated_at=? WHERE guild_id=? AND novel_id=? AND chapter_no=? AND status='rejected' AND thread_id IS NOT NULL AND EXISTS(SELECT 1 FROM community_novel_publication_floors f WHERE f.guild_id=community_novel_publications.guild_id AND f.novel_id=community_novel_publications.novel_id AND f.chapter_no=community_novel_publications.chapter_no AND f.thread_id=community_novel_publications.thread_id AND f.next_index<f.total)").bind(Date.now(),guild,id,number).run();
 if(resumed.meta?.changes===1)return true;
 const r=await db.prepare("DELETE FROM community_novel_publications WHERE guild_id=? AND novel_id=? AND chapter_no=? AND status='rejected' AND thread_id IS NULL").bind(guild,id,number).run();return r.meta?.changes===1;
}
