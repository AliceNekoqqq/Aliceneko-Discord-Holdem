// Forum publication is explicitly enabled and invoked by an authorized editor.
import {readNovelChapter,readNovelBranchOptions} from './community-novel.mjs';
import {isCastJobCurrent} from './community-novel-cast.mjs';
const snow=v=>typeof v==='string'&&/^\d{17,20}$/.test(v);
const schema="CREATE TABLE IF NOT EXISTS community_novel_publications(guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,chapter_no INTEGER NOT NULL,forum_id TEXT NOT NULL,status TEXT NOT NULL,thread_id TEXT,message_id TEXT,error TEXT,updated_at INTEGER NOT NULL,PRIMARY KEY(guild_id,novel_id,chapter_no))";
function splitText(text,limit){const parts=[];let rest=text;while(rest.length>limit){let n=rest.lastIndexOf('\n',limit);if(n<limit/2)n=limit;if(/[\uD800-\uDBFF]/.test(rest[n-1]))n--;parts.push(rest.slice(0,n));rest=rest.slice(n);}if(rest)parts.push(rest);return parts;}
export function forumPayload(chapter,tag,options=[]){
 const prefix='第'+String(chapter.chapter_no).padStart(3,'0')+'章 · ';
 const name=Array.from(prefix+chapter.title.replace(/[\r\n\t]/g,' ')).reduce((s,ch)=>s.length+ch.length<=100?s+ch:s,'');
 const marker='SOYO连载 · 第'+chapter.chapter_no+'章';
 const full=chapter.body.length<=5400;
 const message={content:'**'+prefix+chapter.title+'**\n【系统公告】本章档案已解锁。虚构娱乐连载 · 欢迎在本帖讨论。'+(full?'':'\n正文较长，完整版见附件。'),allowed_mentions:{parse:[]},embeds:splitText(full?chapter.body:chapter.body.slice(0,1500),3800).map((description,i)=>({description,...(i===0?{color:11352991,footer:{text:marker}}:{color:11352991})}))};
 if(options.length===3){message.content+='\n\n**明日剧情预告**\n'+chapter.preview+'\n'+options.map((x,i)=>['A','B','C'][i]+' · '+x).join('\n')+'\n通过 /ai 小说 主线查看 与 主线投票 参与（以投票开放状态为准）。';}
 if(options.length===3)message.components=[{type:1,components:options.map((_,i)=>({type:2,style:2,label:'投票 '+['A','B','C'][i],custom_id:'novel-branch:'+(chapter.chapter_no+1)+':'+(i+1)}))}];
 const payload={name,message,...(tag?{applied_tags:[tag]}:{})};
 if(full)return {body:JSON.stringify(payload),headers:{'Content-Type':'application/json'}};
 const filename='chapter-'+chapter.chapter_no+'.md';message.attachments=[{id:0,filename}];
 const form=new FormData();form.append('payload_json',JSON.stringify(payload));form.append('files[0]',new Blob(['# '+prefix+chapter.title+'\n\n'+chapter.body],{type:'text/markdown;charset=utf-8'}),filename);
 return {body:form,headers:{}};
}
export async function initPublicationSchema(db){await db.prepare(schema).run();}
export async function readNovelPublication(db,guild,id,number){await initPublicationSchema(db);return db.prepare('SELECT * FROM community_novel_publications WHERE guild_id=? AND novel_id=? AND chapter_no=?').bind(guild,id,number).first();}
export async function publishNovelChapter(env,guild,id,number,fetcher=fetch,{includeBranchOptions=false}={}){
 const forum=String(env.COMMUNITY_NOVEL_FORUM_ID||''),db=env.CHAT_DB;let tag=String(env.COMMUNITY_NOVEL_CHAPTER_TAG_ID||'');
 if(env.COMMUNITY_NOVEL_ENABLED!=='1'||env.COMMUNITY_NOVEL_PUBLISH_ENABLED!=='1'||!snow(guild)||guild!==env.COMMUNITY_NOVEL_TEST_GUILD_ID||!snow(forum)||!db||!env.BOT_TOKEN||(tag&&!snow(tag)))throw Error('novel_publish_disabled');
 const chapter=await readNovelChapter(db,guild,id,number);if(!chapter)throw Error('novel_chapter_not_found');
 await db.prepare(schema).run();
 const find=()=>db.prepare('SELECT * FROM community_novel_publications WHERE guild_id=? AND novel_id=? AND chapter_no=?').bind(guild,id,number).first();
 let old=await find();if(old)return old;
 if(!await isCastJobCurrent(db,guild,id,chapter.job_id))throw Error('novel_cast_changed');
 const api=(path,options={})=>fetcher('https://discord.com/api/v10'+path,{...options,headers:{...options.headers,Authorization:'Bot '+env.BOT_TOKEN},redirect:'manual',signal:AbortSignal.timeout(15000)});
 // Preflight is read-only; failure here never claims publication.
 const pre=await api('/channels/'+forum);if(!pre.ok)throw Error('novel_forum_unavailable');
 const channel=await pre.json();if(channel.id!==forum||channel.guild_id!==guild||channel.type!==15)throw Error('novel_forum_mismatch');
 if(!tag&&env.COMMUNITY_NOVEL_FORUM_MANAGEMENT_ENABLED==='1')tag=channel.available_tags?.find(t=>t.name==='小说正文'&&!t.moderated)?.id||'';
 if((channel.flags&16)&&!tag)throw Error('novel_forum_tag_required');
 if(tag&&!channel.available_tags?.some(t=>t.id===tag&&!t.moderated))throw Error('novel_forum_tag_invalid');
 const options=includeBranchOptions?await readNovelBranchOptions(db,guild,id,number):[];
 const request=forumPayload(chapter,tag,options);
 const claim=await db.prepare("INSERT INTO community_novel_publications(guild_id,novel_id,chapter_no,forum_id,status,updated_at) SELECT ?,?,?,?,'sending',? WHERE EXISTS(SELECT 1 FROM community_novel_cast_jobs WHERE job_id=? AND guild_id=? AND novel_id=? AND version=COALESCE((SELECT version FROM community_novel_cast_versions WHERE guild_id=? AND novel_id=?),0)) ON CONFLICT(guild_id,novel_id,chapter_no) DO NOTHING").bind(guild,id,number,forum,Date.now(),chapter.job_id,guild,id,guild,id).run();
 if(claim.meta?.changes!==1){const current=await find();if(current)return current;throw Error('novel_cast_changed');}
 let status='unknown',thread=null,message=null,error='network_or_response_unknown';
 try{
  const res=await api('/channels/'+forum+'/threads',{method:'POST',...request});
  if(res.ok){const t=await res.json();if(snow(t.id)&&t.parent_id===forum&&snow(t.message?.id)){thread=t.id;message=t.message.id;status='published';error=null;}}
  else if([400,401,403,404,405,413,429].includes(res.status)){status='rejected';error='discord_http_'+res.status;}
  else error='discord_http_'+res.status;
 }catch{/* The request might have created a thread. Never retry automatically. */}
 await db.prepare('UPDATE community_novel_publications SET status=?,thread_id=?,message_id=?,error=?,updated_at=? WHERE guild_id=? AND novel_id=? AND chapter_no=? AND status=\'sending\'').bind(status,thread,message,error,Date.now(),guild,id,number).run();
 return find();
}
// Only confirmed Discord rejection is eligible for manual retry. Unknown/sending stays locked.
export async function resetRejectedPublication(env,guild,id,number){
 if(env.COMMUNITY_NOVEL_ENABLED!=='1'||env.COMMUNITY_NOVEL_PUBLISH_ENABLED!=='1'||guild!==env.COMMUNITY_NOVEL_TEST_GUILD_ID||!snow(guild)||!Number.isSafeInteger(number)||number<1)throw Error('novel_publish_disabled');
 const db=env.CHAT_DB;await db.prepare(schema).run();
 const r=await db.prepare("DELETE FROM community_novel_publications WHERE guild_id=? AND novel_id=? AND chapter_no=? AND status='rejected'").bind(guild,id,number).run();return r.meta?.changes===1;
}
