// Explicitly enabled read-only bridge for the owner's personal Dot.
// No arbitrary SQL, user-selected guild/channel/novel, message content, IDs or write API.
export const NOVEL_MONITOR_PATH='/internal/novel-monitor/v1';
const snow=v=>typeof v==='string'&&/^\d{17,20}$/.test(v);
const fixedSlots=['home','cast','proposals','rewards'];
const allowedButtons={home:['catalog','community','rewards'],cast:['card','home'],proposals:['proposals','home'],rewards:['rewards','home']};
const safeStatus=(v,allowed)=>allowed.includes(v)?v:'unknown';
const pubStatus=v=>safeStatus(v,['published','sending','rejected','unknown']);
const jobStatus=v=>safeStatus(v,['queued','requesting','draft','needs_revision','blocked','unknown','approved','rejected']);
const number=v=>Number.isSafeInteger(v)&&v>=0?v:null;
const errorCode=v=>typeof v==='string'&&(/^(?:discord_http_[1-5]\d\d(?:_\d{1,8})?|network_or_response_unknown|network_result_unknown_may_be_billed|interrupted_result_unknown_may_be_billed|maintenance_failed|database_error|query_limit|novel_forum_(?:mismatch|tags_invalid|tag_moderated|tag_capacity|tag_invalid|threads_invalid)|http_[1-5]\d\d)$/.test(v))?v:v?'other_error':null;
const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow'}});
const b64decode=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const bytes=s=>new TextEncoder().encode(s);
export function monitorSigningInput(url,timestamp){
 const u=new URL(url);
 return 'novel-monitor-v1\nGET\n'+u.origin+NOVEL_MONITOR_PATH+'\n'+timestamp;
}
async function authenticated(request,env,now){
 const ts=request.headers.get('X-Novel-Monitor-Time')||'',sig=request.headers.get('X-Novel-Monitor-Signature')||'';
 if(!/^\d{13}$/.test(ts)||Math.abs(Number(ts)-now)>60000||!/^[A-Za-z0-9_-]{86}$/.test(sig))return false;
 try{
  const publicKey=String(env.COMMUNITY_NOVEL_MONITOR_PUBLIC_KEY||'');
  if(!/^[A-Za-z0-9_-]{80,180}$/.test(publicKey))return false;
  const key=await crypto.subtle.importKey('spki',b64decode(publicKey),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
  return await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,b64decode(sig),bytes(monitorSigningInput(request.url,ts)));
 }catch{return false;}
}
async function read(db,sql,args,all=false){
 try{
  const stmt=db.prepare(sql).bind(...args);
  return {available:true,value:all?(await stmt.all()).results:await stmt.first()};
 }catch(e){return {available:false,reason:/no such table/i.test(String(e?.message))?'schema_missing':'database_unavailable',value:null};}
}
const bit=n=>1n<<BigInt(n);
function calculatePermissions(g,bot,member,roles,channel,now){
 const val=v=>{if(typeof v!=='string'||!/^\d{1,30}$/.test(v))throw Error('invalid_permissions');return BigInt(v);};
 if(member.user?.id!==bot||!Array.isArray(member.roles)||!member.roles.every(snow)||!Array.isArray(roles)||!Array.isArray(channel.permission_overwrites))throw Error('invalid_permissions');
 const roleIds=new Set(member.roles);
 const byId=new Map(roles.map(r=>[r.id,r]));
 if(!byId.has(g)||[...roleIds].some(id=>!byId.has(id)))throw Error('invalid_permissions');
 let p=val(byId.get(g).permissions);
 for(const id of roleIds)p|=val(byId.get(id).permissions);
 if(!(p&bit(3))){
  const ow=channel.permission_overwrites;
  const everyone=ow.find(r=>r.id===g&&r.type===0);
  const apply=(deny,allow)=>{p=(p&~deny)|allow;};
  if(everyone)apply(val(everyone.deny),val(everyone.allow));
  let deny=0n,allow=0n;
  for(const r of ow)if(r.type===0&&r.id!==g&&roleIds.has(r.id)){deny|=val(r.deny);allow|=val(r.allow);}
  apply(deny,allow);
  const self=ow.find(r=>r.id===bot&&r.type===1);
  if(self)apply(val(self.deny),val(self.allow));
 }else p=(1n<<64n)-1n;
 const can=n=>Boolean(p&bit(n)),view=can(10);
 const timedOut=Date.parse(member.communication_disabled_until||'')>now;
 // Forum creation uses SEND_MESSAGES, not CREATE_PUBLIC_THREADS.
 return {view,createPost:view&&can(11)&&!timedOut,sendInThreads:view&&can(38)&&!timedOut,embedLinks:view&&can(14),attachFiles:view&&can(15),readHistory:view&&can(16),manageChannels:view&&can(4),manageThreads:view&&can(34)};
}
function discordApi(env,fetcher){
 return async path=>{
  try{
   const response=await fetcher('https://discord.com/api/v10'+path,{method:'GET',headers:{Authorization:'Bot '+env.BOT_TOKEN},redirect:'error',signal:AbortSignal.timeout(8000)});
   if(!response.ok)return {ok:false,status:number(response.status)};
   return {ok:true,data:await response.json()};
  }catch{return {ok:false,status:null};}
 };
}
async function checkForum(api,g,f,now){
 const forum=await api('/channels/'+f);
 if(!forum.ok)return {access:'unavailable',httpStatus:forum.status};
 const ch=forum.data;
 if(ch?.id!==f||ch.guild_id!==g||ch.type!==15)return {access:'scope_mismatch'};
 const bot=await api('/users/@me');
 if(!bot.ok||!snow(bot.data?.id)||bot.data.bot!==true)return {access:'verified',permissions:'unavailable'};
 const id=bot.data.id;
 const [member,roles]=await Promise.all([api('/guilds/'+g+'/members/'+id),api('/guilds/'+g+'/roles')]);
 let permissions='unavailable';
 if(member.ok&&roles.ok)try{permissions=calculatePermissions(g,id,member.data,roles.data,ch,now);}catch{}
 return {access:'verified',permissions,botId:id,requiresTag:Boolean(Number(ch.flags||0)&16),hasUsableTag:Array.isArray(ch.available_tags)&&ch.available_tags.some(t=>!t.moderated&&snow(t.id))};
}
async function verifyOwnedPost(api,g,f,botId,row,slot,latest,poll){
 if(!row||row.status!=='published')return {live:'not_recorded'};
 // Do not GET a message in an unverified or unrelated channel.
 if(!snow(row.thread_id)||!snow(row.message_id)||!botId)return {live:'unverified'};
 const t=await api('/channels/'+row.thread_id);
 if(!t.ok)return {live:'thread_unavailable',httpStatus:t.status};
 if(t.data?.id!==row.thread_id||t.data.guild_id!==g||t.data.parent_id!==f||t.data.type!==11)return {live:'scope_mismatch'};
 // A forum's starter message ID equals the thread ID.
 if(row.message_id!==row.thread_id)return {live:'starter_id_mismatch'};
 const m=await api('/channels/'+row.thread_id+'/messages/'+row.message_id);
 if(!m.ok)return {live:'message_unavailable',httpStatus:m.status};
 if(m.data?.id!==row.message_id||m.data.channel_id!==row.thread_id||m.data.author?.id!==botId)return {live:'owner_mismatch'};
 const rows=Array.isArray(m.data.components)?m.data.components:[];
 const buttons=rows.flatMap(r=>Array.isArray(r.components)?r.components:[]).filter(c=>c.type===2);
 const expected=slot==='chapter'?(poll?.chapter_no===row.chapter_no+1&&poll.status==='open'?[1,2,3].map(i=>'novel-branch:'+(row.chapter_no+1)+':'+i):[]):allowedButtons[slot].map(a=>'novel-public:'+a);
 // Return only fixed labels/counts, never message contents, custom IDs or arbitrary URLs.
 const missing=expected.filter(id=>!buttons.some(b=>b.custom_id===id&&b.disabled!==true)).length;
 const latestLink=slot==='home'&&latest?.thread_id?buttons.some(b=>b.style===5&&b.url==='https://discord.com/channels/'+g+'/'+latest.thread_id):null;
 return {live:'verified',archived:t.data.thread_metadata?.archived===true,locked:t.data.thread_metadata?.locked===true,pinned:Boolean(Number(t.data.flags||0)&2),buttonCount:buttons.length,expectedButtons:expected.length,missingExpectedButtons:missing,latestLink,rowsValid:rows.length<=5&&rows.every(r=>r.type===1&&Array.isArray(r.components)&&r.components.length>=1&&r.components.length<=5)};
}
export async function handleNovelMonitor(request,env,{now=Date.now(),fetcher=fetch}={}){
 const u=new URL(request.url);
 if(u.pathname!==NOVEL_MONITOR_PATH)return null;
 if(env.COMMUNITY_NOVEL_MONITOR_ENABLED!=='1'||!env.COMMUNITY_NOVEL_MONITOR_PUBLIC_KEY)return json({error:'not_found'},404);
 if(request.method!=='GET')return json({error:'method_not_allowed'},405);
 if(u.protocol!=='https:'||u.search||u.hash||!await authenticated(request,env,now))return json({error:'unauthorized'},401);
 const g=env.COMMUNITY_NOVEL_TEST_GUILD_ID,f=env.COMMUNITY_NOVEL_FORUM_ID,db=env.CHAT_DB;
 if(!snow(g)||!snow(f)||!db||!env.BOT_TOKEN)return json({error:'scope_unconfigured'},503);
 // Only SELECT; unlike existing UI readers, no CREATE TABLE, lease acquisition or maintenance.
 const a=[g,'soyo'],b=[g,f];
 const [work,settings,stored,runs,pubs,lastPub,latestPublished,daily,poll]=await Promise.all([
  read(db,"SELECT w.chapter_no, CASE WHEN w.pending_job IS NULL THEN 0 ELSE 1 END AS pending, j.status AS writer_status,j.updated_at AS writer_updated,j.error AS writer_error,rj.status AS review_status FROM community_novels w LEFT JOIN ai_writing_jobs j ON j.id=w.pending_job LEFT JOIN community_novel_reviews r ON r.guild_id=w.guild_id AND r.novel_id=w.id AND r.source_job_id=w.pending_job LEFT JOIN ai_writing_jobs rj ON rj.id=r.review_job_id WHERE w.guild_id=? AND w.id=?",a),
  read(db,"SELECT enabled,pin_state,lease_until FROM community_novel_forum_settings WHERE guild_id=? AND forum_id=?",b),
  read(db,"SELECT slot,status,thread_id,message_id,error,updated_at FROM community_novel_forum_posts WHERE guild_id=? AND forum_id=? AND slot IN ('home','cast','proposals','rewards')",b,true),
  read(db,"SELECT started_at,source,status,slot,error FROM community_novel_forum_runs WHERE guild_id=? AND forum_id=? ORDER BY run_id DESC LIMIT 5",b,true),
  read(db,"SELECT status,COUNT(*) AS total FROM community_novel_publications WHERE guild_id=? AND novel_id=? AND forum_id=? GROUP BY status",[...a,f],true),
  read(db,"SELECT chapter_no,status,error,updated_at FROM community_novel_publications WHERE guild_id=? AND novel_id=? AND forum_id=? ORDER BY chapter_no DESC LIMIT 1",[...a,f]),
  read(db,"SELECT chapter_no,status,thread_id,message_id FROM community_novel_publications WHERE guild_id=? AND novel_id=? AND forum_id=? AND status='published' ORDER BY chapter_no DESC LIMIT 1",[...a,f]),
  read(db,"SELECT day,start_chapter,target_chapter,publish_at,status FROM community_novel_daily_runs WHERE guild_id=? AND novel_id=? ORDER BY CASE WHEN status='active' THEN 0 ELSE 1 END,day DESC LIMIT 1",a),
  read(db,"SELECT chapter_no,status,winner FROM community_novel_branch_polls WHERE guild_id=? AND novel_id=? ORDER BY chapter_no DESC LIMIT 1",a)
 ]);
 const api=discordApi(env,fetcher),forum=await checkForum(api,g,f,now);
 const {botId,...publicForum}=forum;
 const slots=await Promise.all(fixedSlots.map(async slot=>{
  const row=stored.value?.find(x=>x.slot===slot);
  return {slot,status:stored.available?(row?pubStatus(row.status):'not_created'):'unavailable',error:errorCode(row?.error),updatedAt:number(row?.updated_at),...await verifyOwnedPost(api,g,f,botId,row,slot,latestPublished.value)};
 }));
 const latest=latestPublished.value;
 const lastRead=latest?await verifyOwnedPost(api,g,f,botId,latest,'chapter',latest,poll.value):null;
 const {value:w}=work;
 const cfg=x=>env[x]==='1';
 return json({version:1,checkedAt:now,scope:'configured_soyo_novel',
  configuration:{novelEnabled:cfg('COMMUNITY_NOVEL_ENABLED'),maintenanceEnabled:cfg('COMMUNITY_NOVEL_FORUM_MANAGEMENT_ENABLED'),publishEnabled:cfg('COMMUNITY_NOVEL_PUBLISH_ENABLED'),dailyEnabled:cfg('COMMUNITY_NOVEL_DAILY_ENABLED'),autoReview:cfg('COMMUNITY_NOVEL_AUTO_REVIEW_ENABLED'),autoApprove:cfg('COMMUNITY_NOVEL_AUTO_APPROVE_ENABLED'),writerConfigured:Boolean(env.GEMINI_WRITER_API_KEY&&env.GEMINI_WRITER_BASE_URL)},
  work:{available:work.available,initialized:work.available?Boolean(w):null,approvedChapter:number(w?.chapter_no),pending:w?Boolean(w.pending):null,writerStatus:w?.pending?jobStatus(w.writer_status):null,writerUpdatedAt:number(w?.writer_updated),writerError:errorCode(w?.writer_error),reviewStatus:w?.review_status?jobStatus(w.review_status):null},
  forum:{...publicForum,trackingAvailable:stored.available&&settings.available,running:settings.value?.enabled===1,busy:Number(settings.value?.lease_until||0)>now,pinRecorded:settings.value?.pin_state==='pinned',publishedSlots:slots.filter(s=>s.status==='published').length,slots,recentRuns:(runs.value||[]).map(r=>({startedAt:number(r.started_at),source:safeStatus(r.source,['cron','manual']),status:safeStatus(r.status,['failed','forum_unavailable','tags_updated','tags_blocked','refresh_blocked','refreshed','claimed_elsewhere','published','rejected','unknown','pin_blocked','pin_preserved','pinned','pending_attention','up_to_date','inactive_or_busy']),slot:fixedSlots.includes(r.slot)?r.slot:/^poll-\d{1,6}$/.test(r.slot||'')?'poll':null,error:errorCode(r.error)}))},
  publication:{available:pubs.available&&lastPub.available&&latestPublished.available,counts:(pubs.value||[]).map(p=>({status:pubStatus(p.status),count:number(p.total)})),lastAttempt:lastPub.value?{chapter:number(lastPub.value.chapter_no),status:pubStatus(lastPub.value.status),error:errorCode(lastPub.value.error),updatedAt:number(lastPub.value.updated_at)}:null,latestPublished:latest?{chapter:number(latest.chapter_no),...lastRead}:null},
  daily:{available:daily.available,run:daily.value?{day:/^\d{4}-\d{2}-\d{2}$/.test(daily.value.day)?daily.value.day:null,startChapter:number(daily.value.start_chapter),targetChapter:number(daily.value.target_chapter),publishAt:number(daily.value.publish_at),status:safeStatus(daily.value.status,['active','complete','paused'])}:null},
  poll:{available:poll.available,round:poll.value?{chapter:number(poll.value.chapter_no),status:safeStatus(poll.value.status,['open','tie','settled']),winner:[1,2,3].includes(poll.value.winner)?poll.value.winner:null}:null}});
}
