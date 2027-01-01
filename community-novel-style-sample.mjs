// Temporary, explicitly granted style sample. Separate from permanent status monitor.
// One fixed channel, one bounded Discord history read (up to fifteen pages only for an exact signed older-author window), no raw IDs/attachments, no DB writes.
import {recentChannelMessages} from './channel-recent-messages.mjs';
export const STYLE_SAMPLE_PATH='/internal/novel-style-sample/v1';
const snow=v=>typeof v==='string'&&/^\d{17,20}$/.test(v);
const MAX_MS=10*60*1000;
const validUsername=v=>typeof v==='string'&&/^[a-z0-9._]{2,32}$/.test(v);
const OLDER_WINDOW='older_500_to_1500';
const validOlderWindow=(v,now)=>v.targetUsername!==undefined&&v.targetWindow===OLDER_WINDOW&&Number.isSafeInteger(v.historyBeforeAt)&&v.historyBeforeAt<=now&&v.historyBeforeAt>=now-7*24*60*60*1000;
const json=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow'}});
export function styleSampleSigningInput(url,time,scope){return ['novel-style-sample-v1','GET',new URL(url).origin+STYLE_SAMPLE_PATH,time,scope.guild,scope.channel,String(scope.expiresAt),...(scope.targetUsername===undefined?[]:['target_username',scope.targetUsername]),...(scope.targetWindow===undefined?[]:['target_window',scope.targetWindow,String(scope.historyBeforeAt)])].join('\n');}
function decode(s){return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));}
function grant(env,now){
 try{
 const v=JSON.parse(env.COMMUNITY_NOVEL_STYLE_SAMPLE_GRANT||'null');
 if(!v||env.COMMUNITY_NOVEL_ENABLED!=='1'||!snow(v.guild)||v.guild!==env.COMMUNITY_NOVEL_TEST_GUILD_ID||!snow(v.channel)||
 !Number.isSafeInteger(v.startedAt)||!Number.isSafeInteger(v.expiresAt)||v.startedAt>now||v.expiresAt<=now||v.expiresAt-v.startedAt>MAX_MS||
 typeof v.publicKey!=='string'||!/^[A-Za-z0-9_-]{80,180}$/.test(v.publicKey)||
 (v.targetUsername!==undefined&&!validUsername(v.targetUsername))||
 ((v.targetWindow!==undefined||v.historyBeforeAt!==undefined)&&!validOlderWindow(v,now)))return null;
 return v;
 }catch{return null;}
}
async function auth(req,v,now){
 const ts=req.headers.get('X-Style-Sample-Time')||'',sig=req.headers.get('X-Style-Sample-Signature')||'';
 if(!/^\d{13}$/.test(ts)||Math.abs(Number(ts)-now)>60000||!/^[A-Za-z0-9_-]{86}$/.test(sig))return false;
 try{
 const key=await crypto.subtle.importKey('spki',decode(v.publicKey),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
 return await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,decode(sig),new TextEncoder().encode(styleSampleSigningInput(req.url,ts,v)));
 }catch{return false;}
}
const clip=(s,n)=>Array.from(s).slice(0,n).join('');
function sanitized(v,token){
 let s=String(v??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,'').trim();
 if(token&&s.includes(token))return '';
 if(/(?:api[ _-]?key|token|password|密码|密钥|验证码|私钥|authorization|bearer)\s*[:：=]/iu.test(s))return '';
 s=s.replace(/https?:\/\/[^\s<>]+/giu,'[链接]').replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/giu,'[邮箱]').replace(/<[@#][!&]?\d+>/g,'[提及]').replace(/\b\d{7,20}\b/g,'[号码]').replace(/\b[A-Za-z0-9_-]{36,}\b/g,'[长标识]');
 return s;
}
export function selectStyleSample(records,token,limit=32){
 const member=records.filter(r=>r?.author?.kind==='member').map((r,index)=>{
  const raw=String(r.content||'').replace(/\n\[附件：[^\n]*\]/g,'');
  if(!raw||raw.startsWith('[无可读取正文')||raw.startsWith('[附件：'))return null;
  let content=raw;
  for(const m of r.mentions||[]){const n=sanitized(m.nick||m.display||m.username,token);if(n)content=content.replace(new RegExp('<@!?'+m.id+'>','g'),'@'+clip(n,64));}
  const name=sanitized(r.author.nick||r.author.display||r.author.username,token),excerpt=sanitized(content,token);
  if(!name||!excerpt||name.includes('[邮箱]')||name.includes('[号码]')||name.includes('[长标识]')||name.includes('[链接]'))return null;
  return {index,name:clip(name,64),excerpt:clip(excerpt,220)};
 }).filter(Boolean);
 const hit=member.flatMap((r,i)=>/soyo|苏幽璃|三角洲|服主|系统奖励/iu.test(r.excerpt)?[i]:[]);
 const selected=new Set();
 // Prefer relevant turns and adjacent short replies rather than arbitrary old conversations.
 for(const i of hit.slice(-12).reverse())for(const j of [i,i-1,i+1])if(member[j]&&selected.size<limit)selected.add(j);
 for(let i=member.length-1;i>=0&&selected.size<limit;i--)selected.add(i);
 return {relevant:hit.length,records:[...selected].sort((a,b)=>a-b).map(i=>({name:member[i].name,excerpt:member[i].excerpt}))};
}
// Discord unique username, not nickname/mention/body. Do not return or retain other members' text.
export function selectTargetStyleSample(records,username,token,limit=32){
 if(!validUsername(username))return {matched:0,relevant:0,records:[]};
 const authored=records.filter(r=>r?.author?.kind==='member'&&r.author.username?.toLowerCase()===username);
 // Fail closed if inconsistent data reports a unique username on multiple different accounts.
 const authors=new Set(authored.map(r=>r.author.id));
 if(authors.size>1)return {matched:0,relevant:0,ambiguous:true,records:[]};
 const member=authored.map(r=>{
  const raw=String(r.content||'').replace(/\n\[附件：[^\n]*\]/g,'');
  if(!raw||raw.startsWith('[无可读取正文')||raw.startsWith('[附件：'))return null;
  const excerpt=sanitized(raw,token);
  return excerpt?{excerpt:clip(excerpt,220)}:null;
 }).filter(Boolean);
 const hits=member.flatMap((r,i)=>/soyo|苏幽璃|三角洲|服主|系统奖励/iu.test(r.excerpt)?[i]:[]);
 const selected=new Set();
 for(const i of hits.slice(-limit).reverse())if(selected.size<limit)selected.add(i);
 for(let i=member.length-1;i>=0&&selected.size<limit;i--)selected.add(i);
 return {matched:authored.length,relevant:hits.length,records:[...selected].sort((a,b)=>a-b).map(i=>member[i])};
}
export async function handleStyleSample(request,env,{now=Date.now(),fetcher=fetch}={}){
 const u=new URL(request.url);if(u.pathname!==STYLE_SAMPLE_PATH)return null;
 const v=grant(env,now);if(!v)return json({error:'not_found'},404);
 if(request.method!=='GET')return json({error:'method_not_allowed'},405);
 if(u.protocol!=='https:'||u.search||u.hash||!await auth(request,v,now))return json({error:'unauthorized'},401);
 if(!env.CHAT_DB||!env.BOT_TOKEN)return json({error:'context_unconfigured'},503);
 try{
 const setting=await env.CHAT_DB.prepare('SELECT enabled FROM ai_channel_memory_config WHERE guild_id=? AND channel_id=?').bind(v.guild,v.channel).first();
 if(setting?.enabled===0)return json({error:'channel_context_disabled'},403);
 }catch{return json({error:'context_setting_unavailable'},503);}
 const api='https://discord.com/api/v10/channels/'+v.channel;
 // The user explicitly granted the globally unique channel ID. Use the same message GET
 // as normal bot context (rather than a second metadata request that may fail independently).
 // Every returned message must explicitly identify that channel; reject an inconsistent batch.
 const older=v.targetWindow===OLDER_WINDOW;
 const before=(((BigInt(older?v.historyBeforeAt:now)-1420070400000n)<<22n)|4194303n).toString();
 const targeted=v.targetUsername!==undefined;
 let cursor=before,calls=0,expected=api+'/messages?limit=100&before='+cursor;
 let outcome={error:'history_unavailable'};
 const safeFetch=async(url,o)=>{
  if(String(url)!==expected||++calls>(older?15:targeted?5:1)){outcome={error:'scope_mismatch'};throw Error('scope_mismatch');}
  let response;try{response=await fetcher(expected,{...o,method:'GET',redirect:'manual'});}catch(e){outcome={error:'history_unavailable',kind:e?.name==='TimeoutError'||e?.name==='AbortError'?'timeout':'network'};throw e;}
  if(!response.ok){outcome={error:'history_unavailable',http:response.status};return response;}
  let rows;try{rows=await response.json();}catch{outcome={error:'invalid_history'};throw Error('invalid_history');}
  if(!Array.isArray(rows)||rows.length>100||rows.some(r=>r?.channel_id!==v.channel||(r.guild_id!=null&&r.guild_id!==v.guild))){outcome={error:'scope_mismatch'};throw Error('scope_mismatch');}
  if(targeted){
   if(rows.some(r=>!snow(r.id)||BigInt(r.id)>=BigInt(cursor))||new Set(rows.map(r=>r.id)).size!==rows.length){outcome={error:'scope_mismatch'};throw Error('scope_mismatch');}
   const next=rows.reduce((low,r)=>BigInt(r.id)<BigInt(low)?r.id:low,cursor);
   cursor=next;expected=api+'/messages?limit=100&before='+cursor;
  }
  return Response.json(rows);
 };
 // The older window is a separate, signed, bounded one-off request. Skip the first 500
 // without retaining their text. From subsequent pages keep only the exact author's lean records.
 if(older){
  let skipped=0,fetched=0,partial=false,exhausted=false;
  const records=[],start=Date.now();
  for(let page=0;page<15;page++){
   if(Date.now()-start>20000){partial=true;break;}
   let batch;
   try{
    const r=await safeFetch(expected,{headers:{Authorization:'Bot '+env.BOT_TOKEN},signal:AbortSignal.timeout(3000)});
    if(!r.ok)throw Error('history_unavailable');
    batch=await r.json();
   }catch{
    if(outcome.error==='scope_mismatch')return json(outcome,403);
    if(!fetched)return json(outcome,502);
    partial=true;break;
   }
   if(page<5)skipped+=batch.length;
   else{
    fetched+=batch.length;
    for(const row of batch){
     if(!snow(row.author?.id)||row.author.bot||typeof row.author.username!=='string'||row.author.username.toLowerCase()!==v.targetUsername)continue;
     records.push({author:{kind:'member',id:row.author.id,username:v.targetUsername},content:String(row.content||'').slice(0,1200)});
    }
   }
   if(batch.length<100){exhausted=true;break;}
  }
  const sample=selectTargetStyleSample(records.reverse(),v.targetUsername,env.BOT_TOKEN,40);
  if(sample.ambiguous)return json({error:'ambiguous_username'},409);
  return json({version:1,scope:'user_granted_single_channel_exact_author_older_window',skipped,fetched,sampled:sample.records.length,matched:sample.matched,relevant:sample.relevant,truncated:partial,exhausted,records:sample.records});
 }
 const result=await recentChannelMessages(env,{id:before,guild_id:v.guild,channel_id:v.channel,content:targeted?'总结500条':'总结100条'},String(env.DISCORD_APPLICATION_ID||''),safeFetch,true);
 if(outcome.error==='scope_mismatch'||!result.available)return json(outcome,outcome.error==='scope_mismatch'?403:502);
 if(targeted){
  const sample=selectTargetStyleSample(result.records,v.targetUsername,env.BOT_TOKEN);
  if(sample.ambiguous)return json({error:'ambiguous_username'},409);
  return json({version:1,scope:'user_granted_single_channel_exact_author',fetched:result.fetched,sampled:sample.records.length,matched:sample.matched,relevant:sample.relevant,truncated:result.truncated,exhausted:result.exhausted,records:sample.records});
 }
 const sample=selectStyleSample(result.records,env.BOT_TOKEN);
 return json({version:1,scope:'user_granted_single_channel_style',fetched:result.fetched,sampled:sample.records.length,relevant:sample.relevant,truncated:result.truncated,records:sample.records});
}


