import test from 'node:test';
import assert from 'node:assert/strict';
import {writerEndpoint,writerModel} from './gemini-writing-jobs.mjs';
import {writerDiagnosticConfig,runWriterDiagnostic,formatWriterDiagnostic} from './community-novel-writer-diagnostics.mjs';
const guild='123456789012345678',key='test-private-key-never-show';
function env(){
 const limits=new Map();
 return {COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_TEST_GUILD_ID:guild,GEMINI_WRITER_API_KEY:key,GEMINI_WRITER_BASE_URL:'https://example.test/v1',GEMINI_WRITER_MODEL:'pg-test',CHAT_DB:{prepare(sql){assert.match(sql,/community_novel_writer_probe_limit/);return {bind(...args){this.args=args;return this},async run(){if(!this.args)return {meta:{changes:0}};const [g,k,now,cutoff]=this.args,idx=g+':'+k;if(limits.has(idx)&&limits.get(idx)>cutoff)return {meta:{changes:0}};limits.set(idx,now);return {meta:{changes:1}};}};}}};
}
test('diagnostics use the exact real writer model and endpoint, with protected authorization',async()=>{
 const e=env();assert.equal(writerEndpoint(e),'https://example.test/v1/chat/completions');assert.equal(writerModel(e),'pg-test');
 const r=await runWriterDiagnostic(e,guild,'models',{now:60000,fetcher:async(url,o)=>{assert.equal(url,'https://example.test/v1/models');assert.equal(o.method,'GET');assert.equal(o.redirect,'manual');assert.equal(o.headers.Authorization,'Bearer '+key);return Response.json({data:[{id:'pg-test'},{id:'pg-other'},{id:'other'}]});}});
 assert.equal(r.reason,'ok');assert.equal(r.listed,true);assert.equal(r.pgCount,2);assert(!JSON.stringify(r).includes(key));
 const q=await runWriterDiagnostic(e,guild,'generate',{now:60000,fetcher:async(url,o)=>{assert.equal(url,writerEndpoint(e));assert.equal(o.method,'POST');const b=JSON.parse(o.body);assert.equal(b.model,writerModel(e));assert.equal(b.max_tokens,32);assert.equal(b.stream,false);assert(!o.body.includes(key));return Response.json({choices:[{message:{content:'OK'}}]});}});
 assert.equal(q.reason,'ok');
 const blocked=await runWriterDiagnostic(e,guild,'generate',{now:60001,fetcher:()=>{throw Error('must not call')}});assert.equal(blocked.reason,'cooldown');
});
test('530 diagnosis exposes only allowlisted codes, not arbitrary body or secrets',async()=>{
 const e=env();const r=await runWriterDiagnostic(e,guild,'generate',{now:60000,fetcher:async()=>new Response('Error 1016 Origin DNS error '+key+' <@123456789012345678>',{status:530,headers:{'cf-ray':'abcd123456789012-KIX'}})});
 assert.equal(r.http,530);assert.equal(r.cfCode,1016);assert.equal(r.reason,'cloudflare_530');assert.equal(r.ray,'abcd123456789012-KIX');const text=formatWriterDiagnostic(writerDiagnosticConfig(e),r);assert.match(text,/HTTP 530/);assert.match(text,/1016/);assert(!text.includes(key));assert(!text.includes('<@'));
});
test('scope, malformed URL, redirect and failed requests never leak raw error text',async()=>{
 const e=env(),never=()=>{assert.fail('unexpected fetch')};
 assert.equal((await runWriterDiagnostic(e,'111111111111111111','models',{fetcher:never})).reason,'disabled');
 for(const url of ['http://example.test','https://user:pass@example.test','https://example.test?key='+key]){const cfg={...e,GEMINI_WRITER_BASE_URL:url};assert.throws(()=>writerEndpoint(cfg),/invalid_base_url/);assert.equal((await runWriterDiagnostic(cfg,guild,'models',{fetcher:never})).reason,'unconfigured');}
 const redirect=await runWriterDiagnostic(e,guild,'models',{now:60000,fetcher:async()=>new Response(null,{status:302,headers:{Location:'https://untrusted.test/'+key}})});assert.equal(redirect.reason,'redirect');assert(!JSON.stringify(redirect).includes(key));
 const fail=await runWriterDiagnostic(e,guild,'generate',{now:60000,fetcher:async()=>{throw Error(key)}});assert.equal(fail.reason,'network');assert(!JSON.stringify(fail).includes(key));
});
test('generation response must contain usable text and must not reveal key',async()=>{
 const e=env();const r=await runWriterDiagnostic(e,guild,'generate',{now:60000,fetcher:async()=>Response.json({choices:[{message:{content:key}}]})});assert.equal(r.reason,'invalid_response');assert(!JSON.stringify(r).includes(key));
});
