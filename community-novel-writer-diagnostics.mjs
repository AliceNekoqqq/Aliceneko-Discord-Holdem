// Editor-only API probe. No drafts, secrets, provider response text or automatic retries.
import {extractNovelResponse,writerResponseErrors} from './community-novel-writer-response.mjs';
import {writerEndpoint,writerModel} from './gemini-writing-jobs.mjs';
export const probeRoleLabels=Object.freeze({chapter:'正文',plan:'策划',review:'审稿'});
export const parseProbeRole=value=>value==='0'||value===0?'chapter':typeof value==='string'&&Object.hasOwn(probeRoleLabels,value)?value:null;
const safeModel=(s,key)=>typeof s==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,119}$/.test(s)&&!(key&&s.includes(key))?s:'（配置值隐藏或无效）';
export function writerDiagnosticConfig(env){
 const key=env.GEMINI_WRITER_API_KEY;let endpoint=null;
 try{endpoint=writerEndpoint(env);}catch{}
 let host='未配置或无效';
 if(endpoint){const u=new URL(endpoint);host=key&&u.host.includes(key)?'已隐藏':u.host;}
 return {host,keyConfigured:!!key,endpointConfigured:!!endpoint,model:safeModel(writerModel(env),key),planModel:safeModel(writerModel(env,'plan'),key),reviewModel:safeModel(writerModel(env,'review'),key)};
}
const cfCodes=new Set([1000,1001,1002,1003,1004,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1018,1019,1020,1023,1025,1033,1034,1035,1036,1101,1102]);
const knownCodes=new Set(['model_not_found','invalid_api_key','insufficient_quota','rate_limit_exceeded','invalid_request_error','authentication_error','permission_denied','server_error','invalid_model','service_unavailable','context_length_exceeded']);
async function readLimited(response,limit){
 if(!response.body)return {text:'',truncated:false};
 const reader=response.body.getReader(),decoder=new TextDecoder();let text='',bytes=0,truncated=false;
 try{while(true){const {done,value}=await reader.read();if(done)break;const remaining=limit-bytes;if(value.length>remaining){text+=decoder.decode(value.subarray(0,remaining),{stream:true});truncated=true;break;}bytes+=value.length;text+=decoder.decode(value,{stream:true});}text+=decoder.decode();}finally{if(truncated)void reader.cancel().catch(()=>{});reader.releaseLock();}
 return {text,truncated};
}
function classify(status,text,data){
 const error=data?.error;const providerCode=[error?.code,error?.type].find(c=>knownCodes.has(c));
 const match=/\b(?:error\s*(?:code)?\s*[:#-]?\s*|cloudflare\s+)(1\d{3})\b/i.exec(text);
 const nested=Number(error?.code??data?.code),cfCode=cfCodes.has(nested)?nested:match&&cfCodes.has(Number(match[1]))?Number(match[1]):null;
 if(status===530)return {reason:'cloudflare_530',cfCode,providerCode};
 if(status>=300&&status<400)return {reason:'redirect',cfCode,providerCode};
 if(status===401||status===403)return {reason:'auth',cfCode,providerCode};
 if(status===429)return {reason:'rate_limit',cfCode,providerCode};
 if(status===404)return {reason:providerCode==='model_not_found'?'model_not_found':'route_or_model',cfCode,providerCode};
 if(status>=500)return {reason:'upstream',cfCode,providerCode};
 return {reason:'http_error',cfCode,providerCode};
}
const schema="CREATE TABLE IF NOT EXISTS community_novel_writer_probe_limit(guild_id TEXT NOT NULL,kind TEXT NOT NULL,last_at INTEGER NOT NULL,PRIMARY KEY(guild_id,kind))";
export async function runWriterDiagnostic(env,g,kind,{fetcher=fetch,now=Date.now(),role='chapter'}={}){
 const config=writerDiagnosticConfig(env),selected=kind==='generate'?parseProbeRole(role):null;
 const meta={...config,kind,...(selected?{role:selected}:{})};
 if(!['models','generate'].includes(kind)||(kind==='generate'&&!selected)||env.COMMUNITY_NOVEL_ENABLED!=='1'||g!==env.COMMUNITY_NOVEL_TEST_GUILD_ID||!/^\d{17,20}$/.test(g||'')||!env.CHAT_DB)return {...meta,reason:'disabled'};
 const key=env.GEMINI_WRITER_API_KEY;if(!config.keyConfigured||!config.endpointConfigured)return {...meta,reason:'unconfigured'};
 const db=env.CHAT_DB;await db.prepare(schema).run();
 const claim=await db.prepare("INSERT INTO community_novel_writer_probe_limit(guild_id,kind,last_at) VALUES(?,?,?) ON CONFLICT(guild_id,kind) DO UPDATE SET last_at=excluded.last_at WHERE community_novel_writer_probe_limit.last_at<=?").bind(g,kind,now,now-30000).run();
 if(claim.meta?.changes!==1)return {...meta,reason:'cooldown'};
 const endpoint=writerEndpoint(env),model=writerModel(env,selected||'chapter'),url=kind==='models'?endpoint.replace(/\/chat\/completions$/,'/models'):endpoint;
 const started=Date.now();let http=null,ray=null;
 try{
  const response=await fetcher(url,{method:kind==='models'?'GET':'POST',redirect:'manual',headers:{Authorization:'Bearer '+key,...(kind==='generate'?{'Content-Type':'application/json'}:{})},...(kind==='generate'?{body:JSON.stringify({model,messages:[{role:'user',content:'Reply with OK only.'}],max_tokens:32,temperature:0,stream:false})}:{}),signal:AbortSignal.timeout(15000)});
  http=response.status;const rawRay=response.headers.get('cf-ray');ray=rawRay&&/^[a-f0-9]{8,32}-[A-Z]{3,5}$/i.test(rawRay)&&!rawRay.includes(key)?rawRay:null;
  const {text,truncated}=await readLimited(response,response.ok&&kind==='models'?262144:8192);
  let data=null;try{data=JSON.parse(text);}catch{}
  const result={...meta,http,ray,ms:Date.now()-started};
  if(!response.ok)return {...result,...classify(http,text,data)};
  if(kind==='models'){
   if(!Array.isArray(data?.data))return {...result,reason:truncated?'response_too_large':'invalid_response'};
   return {...result,reason:'ok',listed:data.data.some(x=>x?.id===writerModel(env,'chapter')),listedPlan:data.data.some(x=>x?.id===writerModel(env,'plan')),listedReview:data.data.some(x=>x?.id===writerModel(env,'review')),pgCount:data.data.filter(x=>typeof x?.id==='string'&&x.id.startsWith('pg')).length,total:data.data.length};
  }
  if(truncated)return {...result,reason:'response_too_large'};
  if(data===null)return {...result,reason:'invalid_response_json'};
  try{const {finishReason}=extractNovelResponse(data,key,24000);return {...result,reason:finishReason==='stop'?'ok':finishReason==='length'?'output_length_limit':'probe_finish_unknown'};}catch(e){return {...result,reason:Object.hasOwn(writerResponseErrors,e.message)?e.message:'invalid_response'};}
 }catch(e){return {...meta,http,ray,ms:Date.now()-started,reason:e?.name==='TimeoutError'||e?.name==='AbortError'?'timeout':'network'};}
}
const reasonText={
 ...writerResponseErrors,
 ok:'连通且收到正常结束的文本',probe_finish_unknown:'收到文本，但未确认正常结束；不能证明完整生成成功',disabled:'诊断未开放',unconfigured:'写作 URL 或 Key 未配置',cooldown:'同类检测间隔至少 30 秒，请稍后重试',
 cloudflare_530:'Cloudflare 无法连接或解析上游，需结合详细错误码检查中转服务',redirect:'接口返回重定向（为保护 Key 不跟随）',
 auth:'鉴权或访问权限未通过',rate_limit:'服务限流或额度不足',model_not_found:'模型不存在或未授权',route_or_model:'接口路由或模型不存在',
 upstream:'上游服务异常',http_error:'接口返回错误',invalid_response:'响应不符合预期 OpenAI JSON 格式，或没有有效正文',
 response_too_large:'响应超出诊断安全读取上限',timeout:'请求超时，可能已计费',network:'网络或 DNS/TLS 连接异常'
};
export function formatWriterDiagnostic(config,result=null){
 const lines=['## 写作 API 诊断','实际请求域名：'+config.host,'API Key：'+(config.keyConfigured?'已配置（隐藏）':'未配置'),'正文模型：'+config.model,'策划模型：'+config.planModel,'审稿模型：'+config.reviewModel,'接口路径：配置地址 + OpenAI chat/completions'];
 if(result){lines.push('','**'+(result.kind==='models'?'模型列表':(probeRoleLabels[result.role]||'正文')+'连通测试')+' · '+(reasonText[result.reason]||'检测失败')+'**');if(result.http!=null)lines.push('HTTP '+result.http);if(result.ms!=null)lines.push('耗时：'+result.ms+' ms');if(result.cfCode)lines.push('Cloudflare 错误码：'+result.cfCode);if(result.ray)lines.push('Ray ID：'+result.ray);if(result.providerCode)lines.push('服务错误类型：'+result.providerCode);if(result.kind==='models'&&result.reason==='ok')lines.push('正文模型：'+(result.listed?'已列出':'未列出（不一定不可用）'),'策划模型：'+(result.listedPlan?'已列出':'未列出（不一定不可用）'),'审稿模型：'+(result.listedReview?'已列出':'未列出（不一定不可用）'),'模型数量：'+result.total+' · pg 前缀 '+result.pgCount);}
 else lines.push('','模型列表为 GET；可分别测试正文、策划、审稿模型，每次只发一个请求，最多 32 输出 token，可能产生少量费用。');
 lines.push('','连通测试只验证所选模型的短文本接口；32 token 可能不足以完成思考，不等于真实写稿或审稿通过。不修改小说任务或配置。','只展示脱敏诊断信息，不显示 API Key、原始响应或稿件。');
 return lines.join('\n');
}
