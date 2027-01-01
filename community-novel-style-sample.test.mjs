import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {handleStyleSample,STYLE_SAMPLE_PATH,styleSampleSigningInput,selectStyleSample} from './community-novel-style-sample.mjs';
const now=1800000000000,g='123456789012345678',c='234567890123456789',other='234567890123456780',origin='https://fixture.test';
const enc=x=>Buffer.from(x).toString('base64url');
async function fixture(){
 const keys=await webcrypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
 const scope={guild:g,channel:c,startedAt:now-1000,expiresAt:now+60000,publicKey:enc(await webcrypto.subtle.exportKey('spki',keys.publicKey))};
 const calls=[],writes=[];
 const env={COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_TEST_GUILD_ID:g,COMMUNITY_NOVEL_STYLE_SAMPLE_GRANT:JSON.stringify(scope),BOT_TOKEN:'fake-private-token',CHAT_DB:{prepare(sql){assert.match(sql,/^SELECT enabled FROM ai_channel_memory_config/);return {bind(...a){assert.deepEqual(a,[g,c]);return this;},async first(){return null;}}}}};
 async function req({time=now,path=STYLE_SAMPLE_PATH,method='GET',query='',sign=true,signatureScope=scope}={}){
 const ts=String(time),url=origin+path+query,sig=enc(await webcrypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},keys.privateKey,new TextEncoder().encode(styleSampleSigningInput(url,ts,signatureScope))));
 return new Request(url,{method,headers:sign?{'X-Style-Sample-Time':ts,'X-Style-Sample-Signature':sig}:{}});
 }
 const before=(((BigInt(now)-1420070400000n)<<22n)|4194303n);
 const row=(i,name,content,channel=c,bot=false)=>({id:String(before-BigInt(i+1)),channel_id:channel,guild_id:g,author:{id:'345678901234567890',global_name:name,bot},content,attachments:[]});
 const fetcher=async(url,o)=>{
 calls.push(String(url));assert.equal(o.method,'GET');assert.equal(o.redirect,'manual');assert.equal(o.headers.Authorization,'Bot fake-private-token');
 assert.equal(url,'https://discord.com/api/v10/channels/'+c+'/messages?limit=100&before='+before);
 return Response.json([row(0,'测试甲','SOYO 还在打三角洲'),row(1,'测试乙','哈哈'),row(2,'机器人','不可读取',c,true),row(4,'测试丙','密码: secret'),row(5,'测试丁','链接 https://fixture.test/abc'),row(6,'测试戊','fake-private-token')]);
 };
 return {env,scope,req,fetcher,calls,writes};
}
test('signed sample reads only grant channel, at most one page, strips secrets and bots; no writes',async()=>{
 const f=await fixture(),r=await handleStyleSample(await f.req(),f.env,{now,fetcher:f.fetcher});assert.equal(r.status,200);assert.match(r.headers.get('Cache-Control'),/no-store/);
 const j=await r.json();assert.equal(j.scope,'user_granted_single_channel_style');assert.equal(j.relevant,1);assert.deepEqual(j.records.map(r=>r.name),['测试丁','测试乙','测试甲']);assert.match(j.records[0].excerpt,/\[链接\]/);
 const raw=JSON.stringify(j);for(const s of ['fake-private-token','secret','越界','不可读取','https://fixture.test','345678901234567890'])assert(!raw.includes(s));
 assert.equal(f.calls.length,1);
});
test('disabled, expired, wrong guild, malformed method/query, unsigned/stale/foreign signatures cannot make Discord calls',async()=>{
 const f=await fixture(),never=()=>assert.fail('forbidden Discord request');
 for(const overrides of [{COMMUNITY_NOVEL_STYLE_SAMPLE_GRANT:''},{COMMUNITY_NOVEL_TEST_GUILD_ID:other},{COMMUNITY_NOVEL_STYLE_SAMPLE_GRANT:JSON.stringify({...f.scope,expiresAt:now})},{COMMUNITY_NOVEL_STYLE_SAMPLE_GRANT:JSON.stringify({...f.scope,expiresAt:now+1000000})}]){
 assert.equal((await handleStyleSample(await f.req(),{...f.env,...overrides},{now,fetcher:never})).status,404);
 }
 for(const opt of [{sign:false},{time:now-61000},{query:'?channel='+other},{signatureScope:{...f.scope,channel:other}}])assert.equal((await handleStyleSample(await f.req(opt),f.env,{now,fetcher:never})).status,401);
 assert.equal((await handleStyleSample(await f.req({method:'POST'}),f.env,{now,fetcher:never})).status,405);
});
test('channel context disabled blocks reading; inconsistent history is refused before any excerpt',async()=>{
 const f=await fixture();
 const off={...f.env,CHAT_DB:{prepare(){return {bind(){return this;},async first(){return {enabled:0};}}}}};
 assert.equal((await handleStyleSample(await f.req(),off,{now,fetcher:()=>assert.fail('forbidden')})).status,403);
 for(const row of [{channel_id:other,guild_id:g},{channel_id:c,guild_id:other},{guild_id:g}]){
 let calls=0;const r=await handleStyleSample(await f.req(),f.env,{now,fetcher:async()=>{assert.equal(++calls,1);return Response.json([row]);}});assert.equal(r.status,403);assert.deepEqual(await r.json(),{error:'scope_mismatch'});
 }
 for(const http of [301,403,429,503]){
 const r=await handleStyleSample(await f.req(),f.env,{now,fetcher:async()=>new Response(null,{status:http})});assert.equal(r.status,502);assert.deepEqual(await r.json(),{error:'history_unavailable',http});
 }
});
test('style selector caps output and retains latest relevant neighboring turns',()=>{
 const rows=Array.from({length:100},(_,i)=>({author:{kind:'member',nick:'测试'+i},content:i===20?'soyo 失踪':('普通聊天 '+i)}));
 const sample=selectStyleSample(rows,'fake',32);assert.equal(sample.records.length,32);assert.ok(sample.records.some(r=>r.name==='测试20'));assert.ok(sample.records.some(r=>r.name==='测试19'));assert.ok(sample.records.some(r=>r.name==='测试99'));
});
