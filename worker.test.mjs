import test from 'node:test';
import assert from 'node:assert/strict';
import {board as pokerBoard} from './ui.mjs';
import {marriageCommand} from './marriage.mjs';
import {generateGemini,replyToMention} from './ai-chat.mjs';
import {MODEL_SETTINGS_OBJECT} from './ai-model-settings.mjs';
import {prankPenaltyCommand,sendPrankPenalty} from './prank-penalty.mjs';
import {NovelAIService,NOVELAI_OBJECT} from './novelai.mjs';
import { readFile } from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {AsyncLocalStorage} from 'node:async_hooks';
import {createNovel,queueNovelChapter,readNovelDraft,approveNovelChapter,rejectNovelDraft,listNovelChapters} from './community-novel.mjs';
import {runWritingJob} from './gemini-writing-jobs.mjs';
import {runManualEditorTick,readManualEditorStatus} from './community-novel-manual-editor.mjs';
import {handleNovelCommand} from './community-novel-ui.mjs';
import {applyNpc,confirmNpc,withdrawNpc} from './community-novel-cast.mjs';
import {readEditorialStatus} from './community-novel-editorial.mjs';
import {TavernService} from './tavern-service.mjs';
import {TavernSlots} from './tavern-slots.mjs';
import {TavernAuction,AUCTION_TIERS} from './tavern-auction.mjs';
const source=(await readFile(new URL('./worker.mjs',import.meta.url),'utf8')).replace("import { DurableObject } from 'cloudflare:workers';","class DurableObject {constructor(ctx,env){this.ctx=ctx;this.env=env;}}").replace("'./engine.mjs'",JSON.stringify(new URL('./engine.mjs',import.meta.url).href)).replace("'./computer.mjs'",JSON.stringify(new URL('./computer.mjs',import.meta.url).href)).replace("'./ui.mjs'",JSON.stringify(new URL('./ui.mjs',import.meta.url).href)).replace("'./private-panels.mjs'",JSON.stringify(new URL('./private-panels.mjs',import.meta.url).href)).replace("'./lifecycle.mjs'",JSON.stringify(new URL('./lifecycle.mjs',import.meta.url).href));
const preparedSource=source.replaceAll("'./uno-engine.mjs'",JSON.stringify(new URL('./uno-engine.mjs',import.meta.url).href)).replaceAll("'./board-sync.mjs'",JSON.stringify(new URL('./board-sync.mjs',import.meta.url).href)).replaceAll("'./uno-controller.mjs'",JSON.stringify(new URL('./uno-controller.mjs',import.meta.url).href)).replaceAll("'./uno-ui.mjs'",JSON.stringify(new URL('./uno-ui.mjs',import.meta.url).href));
const {default:worker,PokerTable}=await import('data:text/javascript;base64,'+Buffer.from(preparedSource.replace(/from '(\.\/[^']+)'/g,(_,p)=>`from ${JSON.stringify(new URL(p,import.meta.url).href)}`)).toString('base64'));
const pokerState=t=>{const copy=structuredClone(t);delete copy.ownerSeenAt;delete copy.takeoverNoticeFor;return copy;};
test('developer privately configures an encrypted connection and activates models by use',async t=>{
 const keys=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']);
 const owner='123456789012345678',secret='fixture-private-gateway-key',doCtx=context(),patches=[],calls=[],jobs=[];
 const env={DISCORD_APPLICATION_ID:'123',DISCORD_PUBLIC_KEY:Buffer.from(await crypto.subtle.exportKey('raw',keys.publicKey)).toString('hex'),
  DEVELOPER_DISCORD_USER_ID:owner,AI_MODEL_SETTINGS_KEY:Buffer.alloc(32,41).toString('base64'),
  GEMINI_MODEL:'legacy-chat',GEMINI_APPEARANCE_MODEL:'legacy-appearance',GEMINI_API_KEY:'legacy-key',AI_REQUEST_LOG_ENABLED:'false'};
 const host=new PokerTable(doCtx,env);
 env.TABLES={idFromName:name=>name,get:name=>({async fetch(url,o){
  if(name===MODEL_SETTINGS_OBJECT)return host.fetch(new Request(url,o));
  const body=JSON.parse(o.body);
  if(name===NOVELAI_OBJECT&&body.action==='绘制'){jobs.push(body);return Response.json({notice:'已加入生图队列'});}
  return Response.json({});
 }})};
 const models=['a/chat','b/image','c/appearance',...Array.from({length:25},(_,i)=>'extra-'+i),secret];
 t.mock.method(globalThis,'fetch',async(url,o)=>{
  if(url==='https://models.example/v1/models'){
   calls.push('catalog');
   assert.equal(o.headers.Authorization,'Bearer '+secret);
   assert.equal(o.redirect,'manual');
   return Response.json({data:models.map(id=>({id}))});
  }
  if(url==='https://models.example/v1/chat/completions'){
   const {model,messages}=JSON.parse(o.body);
   assert.equal(o.headers.Authorization,'Bearer '+secret);
   assert.equal(o.redirect,'manual');
   calls.push(model);
   const text=messages.at(-1)?.content;
   const generation=typeof text==='string'&&/画一张猫图|想看看你的照片/.test(text);
   const reply=generation?JSON.stringify({reply:'好。',image:{prompt:'portrait',evidence:text}}):'好。';
   return Response.json({choices:[{message:{content:reply}}]});
  }
  if(String(url).startsWith('https://discord.com/api/v10/channels/'))return Response.json({id:'2',guild_id:'3',type:0});
  assert.match(url,/webhooks\/123\/model-token\/messages\/@original$/);
  patches.push(JSON.parse(o.body));return Response.json({});
 });
 let serial=15000;
 const send=async extra=>{
  const body=JSON.stringify({id:String(++serial),application_id:'123',guild_id:'3',channel_id:'2',member:{user:{id:owner}},token:'model-token',message:{flags:64},...extra});
  const ts=String(Math.floor(Date.now()/1000));
  const signature=Buffer.from(await crypto.subtle.sign('Ed25519',keys.privateKey,new TextEncoder().encode(ts+body))).toString('hex');
  const ctx=context();
  const response=await worker.fetch(new Request('https://test/interactions',{method:'POST',body,headers:{'X-Signature-Ed25519':signature,'X-Signature-Timestamp':ts}}),env,ctx);
  return {reply:await response.json(),done:Promise.all(ctx.tasks)};
 };
 const open={type:2,data:{name:'ai',options:[{name:'模型'}]}};
 const controls=data=>data.components.flatMap(r=>r.components);
 const click=(custom_id,extra={})=>send({type:3,data:{custom_id,component_type:2},...extra});
 const nonOwner=await send({...open,member:{user:{id:'123456789012345679'}}});
 assert.equal(nonOwner.reply.data.flags,64);
 assert.match(nonOwner.reply.data.content,/只有开发者/);
 const opened=(await send(open)).reply;
 assert.equal(opened.data.flags,64);
 const edit=controls(opened.data)[0].custom_id;
 assert.match((await click(edit,{message:{flags:0}})).reply.data.content,/私密面板/);
 const modal=(await click(edit)).reply;
 assert.equal(modal.type,9);
 const submit=async(url,key)=>{
  const result=await send({type:5,data:{custom_id:modal.data.custom_id,components:Object.entries({url,key}).map(([custom_id,value])=>({type:18,component:{type:4,custom_id,value}}))}});
  assert.equal(result.reply.type,6);
  await result.done;
 };
 await submit('https://127.0.0.1/v1',secret);
 assert.match(patches.at(-1).content,/公开的 HTTPS/);
 assert.deepEqual(calls,[]);
 await submit('https://models.example/v1/chat/completions',secret);
 assert.equal(patches.at(-1).components.length,5);
 assert.doesNotMatch(JSON.stringify(patches),new RegExp(secret));
 const draftState=doCtx.map.get('textModelSettings');
 assert(!draftState.active);
 assert.doesNotMatch(JSON.stringify(draftState),new RegExp(secret));
 assert.deepEqual(draftState.draft.catalog.slice(0,3),models.slice(0,3));
 let panel=patches.at(-1);
 const original=panel;
 const nav=controls(panel).find(c=>c.label==='下一页');
 const next=(await click(nav.custom_id)).reply.data;
 assert.match(next.embeds[0].description,/2\/2 页/);
 for(const [index,role] of ['chat','image','appearance'].entries()){
  const menu=controls(panel).find(c=>c.type===3&&c.custom_id.includes(':'+role+':'));
  panel=(await click(menu.custom_id,{data:{custom_id:menu.custom_id,component_type:3,values:[String(index)]}})).reply.data;
 }
 const oldMenu=controls(original).find(c=>c.type===3);
 assert.match((await click(oldMenu.custom_id,{data:{custom_id:oldMenu.custom_id,component_type:3,values:['0']}})).reply.data.content,/面板已更新/);
 const save=controls(panel).find(c=>c.label==='保存生效');
 assert.equal((await click(save.custom_id)).reply.type,7);
 assert.deepEqual(doCtx.map.get('textModelSettings').active.models,{chat:'a/chat',image:'b/image',appearance:'c/appearance'});
 assert.doesNotMatch(JSON.stringify(doCtx.map.get('textModelSettings')),new RegExp(secret));
 for(const [chatContext,runtime] of [['chat',{}],['chat',{imageCommand:true}],['appearance',{}]])await generateGemini(env,[],chatContext,fetch,[],'',undefined,'',runtime);
 assert.deepEqual(calls,['catalog','a/chat','b/image','c/appearance']);
 Object.assign(env,{BOT_TOKEN:'test-discord-bot',NOVELAI_API_KEY:'test-image-key'});
 for(const [id,content] of [['8201','画一张猫图'],['8202','想看看你的照片']]){
  await replyToMention(env,{id,channel_id:'2',guild_id:'3',author:{id:'7'},mentions:[{id:'99',bot:true}],content:'<@99> '+content},'99');
 }
 assert.deepEqual(calls.slice(4),['b/image','a/chat','b/image']);
 assert.equal(jobs.length,2);
});
test('signed image preferences command, private buttons and native modal submissions bypass game routing',async()=>{
 const keys=await crypto.subtle.generateKey({name:'Ed25519'},true,['sign','verify']);
 const publicKey=Buffer.from(await crypto.subtle.exportKey('raw',keys.publicKey)).toString('hex'),ctx=context(),rpc=[];
 const env={DISCORD_APPLICATION_ID:'123',DISCORD_PUBLIC_KEY:publicKey},service=new NovelAIService({ctx,env});
 env.TABLES={idFromName:n=>n,get:n=>{assert.equal(n,NOVELAI_OBJECT);return {async fetch(url,o){const p=JSON.parse(o.body);rpc.push(p);return Response.json(await service.dispatch(p));}};}};
 let serial=100;
 const send=async extra=>{const i={id:String(++serial),application_id:'123',guild_id:'3',channel_id:'2',member:{user:{id:'1'}},...extra},body=JSON.stringify(i),ts=String(Math.floor(Date.now()/1000)),signature=Buffer.from(await crypto.subtle.sign('Ed25519',keys.privateKey,new TextEncoder().encode(ts+body))).toString('hex');const response=await worker.fetch(new Request('https://test/interactions',{method:'POST',body,headers:{'X-Signature-Ed25519':signature,'X-Signature-Timestamp':ts}}),env,context());return response.json();};
 const opened=await send({type:2,data:{name:'ai',options:[{name:'生图',options:[{name:'偏好'}]}]}});assert.equal(opened.type,4);assert.equal(opened.data.flags,64);assert.equal(opened.data.components.length,4);
 const modal=await send({type:3,message:{flags:64},data:{custom_id:'nip:3:1:basic'}});assert.equal(modal.type,9);assert.equal(modal.data.components.length,5);
 const values={width:'640',height:'640',steps:'',scale:'',n_samples:''};
 const saved=await send({type:5,message:{flags:64},data:{custom_id:'nip:3:1:save_basic',components:Object.entries(values).map(([custom_id,value])=>({type:18,component:{type:4,custom_id,value}}))}});assert.equal(saved.type,7);assert.deepEqual(ctx.map.get('imagePreferences:1'),{width:640,height:640});
 const before=rpc.length;
 const foreign=await send({type:3,member:{user:{id:'2'}},message:{flags:64},data:{custom_id:'nip:3:1:reset_confirm'}});assert.equal(foreign.data.flags,64);assert.equal(rpc.length,before);
 const publicClick=await send({type:3,message:{flags:0},data:{custom_id:'nip:3:1:reset_confirm'}});assert.equal(publicClick.data.flags,64);assert.equal(rpc.length,before);
 assert(!ctx.map.has('table'));assert(rpc.every(p=>!['绘制','试画','默认'].includes(p.action)));
});
test('signed appearance editor refines a private draft across turns and saves only on confirmation',async t=>{
 const keys=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']);
 const doCtx=context(),env={DISCORD_APPLICATION_ID:'123',DISCORD_PUBLIC_KEY:Buffer.from(await crypto.subtle.exportKey('raw',keys.publicKey)).toString('hex'),GEMINI_API_KEY:'text-key',GEMINI_API_BASE_URL:'https://text.example/v1',GEMINI_MODEL:'pggo-gemini-3.8-flash',GEMINI_APPEARANCE_MODEL:'pggo-gemini-3.1-pro-preview'};
 const host=new PokerTable(doCtx,env),calls=[],patches=[];
 env.TABLES={idFromName:n=>n,get:n=>({fetch:(url,o)=>{assert.equal(n,NOVELAI_OBJECT);return host.fetch(new Request(url,o));}})};
 let release,started;
 const waiting=new Promise(resolve=>{release=resolve;});
 const firstStart=new Promise(resolve=>{started=resolve;});
 const candidates=[{reply:'瞳色是什么？',tags:'ash blonde hair, elf ears'},{reply:'改好了。',tags:'amber eyes'},{reply:'保留发色和耳朵。',tags:'ash blonde hair, elf ears, amber eyes'}];
 t.mock.method(globalThis,'fetch',async(url,o)=>{
  if(url==='https://text.example/v1/chat/completions'){
   const body=JSON.parse(o.body);
   assert.equal(body.model,'pggo-gemini-3.1-pro-preview');
   assert.equal(body.max_tokens,8192);
   assert.equal(body.reasoning_effort,'low');
   assert.equal(body.response_format.type,'json_object');
   const candidate=candidates[calls.length];calls.push(JSON.parse(body.messages.at(-1).content));
   if(calls.length===1){started();await waiting;}
   return Response.json({choices:[{message:{content:JSON.stringify(candidate)},finish_reason:calls.length===2?'length':'stop'}]});
  }
  assert.match(String(url),/webhooks\/123\/appearance-token\/messages\/@original$/);
  assert.equal(o.method,'PATCH');patches.push(JSON.parse(o.body));return Response.json({});
 });
 let serial=100;
 const send=async extra=>{
  const body=JSON.stringify({id:String(++serial),application_id:'123',guild_id:'3',channel_id:'2',member:{user:{id:'1'}},token:'appearance-token',message:{flags:64},...extra});
  const ts=String(Math.floor(Date.now()/1000));
  const signature=Buffer.from(await crypto.subtle.sign('Ed25519',keys.privateKey,new TextEncoder().encode(ts+body))).toString('hex');
  const ctx=context();
  const response=await worker.fetch(new Request('https://test/interactions',{method:'POST',body,headers:{'X-Signature-Ed25519':signature,'X-Signature-Timestamp':ts}}),env,ctx);
  return {reply:await response.json(),finished:Promise.all(ctx.tasks)};
 };
 const click=(custom_id,extra)=>send({type:3,data:{custom_id},...extra});
 const control=(data,label)=>data.components.flatMap(r=>r.components).find(c=>c.label===label);
 const opened=await send({type:2,data:{name:'ai',options:[{name:'生图',options:[{name:'外貌'}]}]}});
 assert.equal(opened.reply.data.flags,64);
 const entry=control(opened.reply.data,'AI 生成标签').custom_id;
 assert.equal((await click(entry,{member:{user:{id:'2'}}})).reply.data.flags,64);
 assert.equal((await click(entry,{message:{flags:0}})).reply.data.flags,64);
 assert(!doCtx.map.has('imageAppearanceDraft:3:1'));
 const panel=(await click(entry)).reply.data;
 assert.equal(control(panel,'确认保存').disabled,true);
 const submit=async(data,label,text,id)=>{
  const modal=(await click(control(data,label).custom_id)).reply;
  assert.equal(modal.type,9);
  return send({type:5,id,data:{custom_id:modal.data.custom_id,components:[{type:18,component:{type:4,custom_id:'description',value:text}}]}});
 };
 const first=await submit(panel,'描述我的外貌','灰金色头发，精灵耳','211');
 assert.deepEqual(first.reply,{type:6});
 await first.finished;
 await firstStart;
 const duplicate=await submit(panel,'描述我的外貌','灰金色头发，精灵耳','211');
 const finishTurn=async submission=>{await submission.finished;await doCtx.tasks.at(-1);};
 await finishTurn(duplicate);
 assert.equal(calls.length,1);assert.equal(patches.length,0);
 release();await doCtx.tasks[0];
 assert.match(patches[0].embeds[0].description,/ash blonde hair, elf ears/);
 assert.match(patches[0].embeds[0].description,/瞳色是什么/);
 assert(!doCtx.map.has('imageAppearance:3:1'));
 const second=await submit(patches[0],'继续修改','其他不动，瞳色改琥珀色','212');
 await finishTurn(second);
 assert.match(patches[1].content,/草稿已保留/);
 assert.match(patches[1].embeds[0].description,/ash blonde hair, elf ears/);
 const retry=await click(control(patches[1],'重试上一轮').custom_id);
 await finishTurn(retry);
 assert.deepEqual(calls[2],calls[1]);
 assert.deepEqual(calls[2].recent_turns,[{text:'灰金色头发，精灵耳',reply:'瞳色是什么？'}]);
 assert.equal(calls[2].draft_tags,'ash blonde hair, elf ears');
 assert(!doCtx.map.has('imageAppearance:3:1'));
 const saveId=control(patches[2],'确认保存').custom_id;
 const saved=(await click(saveId)).reply;
 assert.equal(saved.type,7);assert.match(saved.data.content,/已保存/);
 assert.equal(doCtx.map.get('imageAppearance:3:1'),'ash blonde hair, elf ears, amber eyes');
 assert(!doCtx.map.has('imageAppearanceDraft:3:1'));
 assert.equal((await click(saveId)).reply.data.flags,64);
 assert(!doCtx.map.has('novelaiState'));
 assert(!JSON.stringify([...doCtx.map]).includes('appearance-token'));
});
test('NovelAI dedicated object persists preferences and alarms without creating a game table',async t=>{
 const ctx=context(),env={BOT_TOKEN:'fake',NOVELAI_API_KEY:'never-leak'},host=new PokerTable(ctx,env);
 const call=async p=>(await host.fetch(new Request('https://internal',{method:'POST',body:JSON.stringify({op:'novelai',...p})}))).json();
 assert.equal((await call({action:'status'})).enabled,true);
 await call({action:'偏好',user:'1',params:{scale:6}});
 assert.equal((await call({action:'查看',user:'2'})).preferences.scale,undefined);
 await call({action:'默认',admin:true,params:{enabled:true}});
 const queued=await call({action:'绘制',id:'3',user:'1',channel:'2',prompt:'a cat'});assert.equal(queued.accepted,true);
 const posts=[];t.mock.method(globalThis,'fetch',async(url,o)=>{posts.push({url,o});return String(url).includes('novelai.net')?Response.json({images:[{image:'iVBORw0KGgo='}]}):Response.json({id:'4'});});
 await new PokerTable(ctx,env).alarm();assert.equal(posts.length,2);assert.equal(ctx.map.get('novelaiState').recent[0].status,'sent');assert(!ctx.map.has('table'));assert(!JSON.stringify([...ctx.map]).includes('never-leak'));
});
test('image diagnostics expose queue availability without user preferences or prompts',async()=>{
 const env={TABLES:{idFromName:n=>n,get:n=>({async fetch(url,o){const p=JSON.parse(o.body);return Response.json(p.op==='novelai'?{configured:true,enabled:false,queued:0,intervalSeconds:35}:p.op==='gatewayStatus'?{ready:false}:{ok:true});}})}};
 const body=await (await worker.fetch(new Request('https://test/health?images=1'),env,context())).json();assert.deepEqual(body.images,{configured:true,enabled:false,queued:0,intervalSeconds:35});assert(!JSON.stringify(body.images).includes('preferences'));
});
function duelRouletteContext(){const ctx=context();ctx.storage.put=async(k,v)=>{if(k&&typeof k==='object'){for(const [key,value] of Object.entries(k))ctx.map.set(key,structuredClone(value));}else ctx.map.set(k,structuredClone(v));};ctx.storage.delete=async k=>{for(const key of Array.isArray(k)?k:[k])ctx.map.delete(key);};return ctx;}
test('roulette PokerTable delivers initial panels, next-player actions, and final private adjudication through alarms',async tst=>{
 const ctx=duelRouletteContext(),env={BOT_TOKEN:'test',DISCORD_APPLICATION_ID:'123'},host=new PokerTable(ctx,env),requests=[];let seq=100;
 const old=globalThis.fetch;tst.after(()=>globalThis.fetch=old);globalThis.fetch=async(url,o={})=>{requests.push({url,method:o.method,body:o.body?JSON.parse(o.body):null});return Response.json({id:String(++seq),flags:64});};
 const call=async(type,data,user='1',flags=0)=>(await host.fetch(new Request('https://internal',{method:'POST',body:JSON.stringify({op:'interaction',interaction:{id:crypto.randomUUID(),token:`roulette-auto-${user}`,type,guild_id:'3',channel_id:'2',member:{user:{id:user,username:user},permissions:'0'},message:{id:'101',flags},data}})}))).json();
 await call(2,{name:'恶魔轮盘',options:[{name:'等待对手'}]});let t=ctx.map.get('table');await host.fetch(new Request('https://internal',{method:'POST',body:JSON.stringify({op:'bind',epoch:t.epoch,messageId:'101'})}));t=ctx.map.get('table');await call(3,{custom_id:`dr:${t.epoch}:${t.version}:join`},'4');
 t=ctx.map.get('table');t.turn=t.state.turnPlayerId='1';t.state.shells=[false,true,false,true];t.state.pointer=0;await ctx.storage.put('table',t);
 const flush=async()=>{await ctx.storage.put('privateSyncAt',Date.now()-1);await new PokerTable(ctx,env).alarm();};
 await flush();assert.equal(requests.filter(r=>r.method==='POST'&&r.url.includes('/webhooks/')).length,2);
 await call(3,{custom_id:`dr:${t.epoch}:${t.version}:p~1~shoot_opponent`},'1',64);await flush();let posts=requests.filter(r=>r.method==='POST'&&r.url.includes('/webhooks/'));assert.equal(posts.length,3);assert(posts.at(-1).url.includes('roulette-auto-4'));
 t=ctx.map.get('table');t.state.hp['1']=1;await ctx.storage.put('table',t);await call(3,{custom_id:`dr:${t.epoch}:${t.version}:p~4~shoot_opponent`},'4',64);t=ctx.map.get('table');t.penaltyDue=Date.now()+30000;await ctx.storage.put('table',t);await flush();
 posts=requests.filter(r=>r.method==='POST'&&r.url.includes('/webhooks/'));assert.equal(posts.length,5);assert(posts.slice(-2).find(r=>r.url.includes('roulette-auto-4')).body.components.flatMap(r=>r.components).some(c=>c.custom_id.endsWith('p~4~mute')));assert.equal(requests.filter(r=>r.method==='POST'&&r.url.includes('/channels/')&&r.body?.content?.includes('恶魔轮盘')).length,1);assert(!JSON.stringify([...ctx.map]).includes('roulette-auto-'));
});
test('duel PokerTable alarms automatically send both private round panels and publish round results',async tst=>{
 const ctx=duelRouletteContext(),env={BOT_TOKEN:'test',DISCORD_APPLICATION_ID:'123'},host=new PokerTable(ctx,env),requests=[];let seq=100;
 const old=globalThis.fetch;tst.after(()=>globalThis.fetch=old);globalThis.fetch=async(url,o={})=>{requests.push({url,method:o.method,body:o.body?JSON.parse(o.body):null});return Response.json({id:String(++seq),flags:64});};
 const call=async(type,data,user='1',flags=0)=>(await host.fetch(new Request('https://internal',{method:'POST',body:JSON.stringify({op:'interaction',interaction:{id:crypto.randomUUID(),token:`auto-secret-${user}`,type,guild_id:'3',channel_id:'2',member:{user:{id:user,username:user},permissions:'0'},message:{id:'101',flags},data}})}))).json();
 await call(2,{name:'死斗',options:[{name:'等待对手'}]});let t=ctx.map.get('table');
 await host.fetch(new Request('https://internal',{method:'POST',body:JSON.stringify({op:'bind',epoch:t.epoch,messageId:'101'})}));t=ctx.map.get('table');await call(3,{custom_id:`dr:${t.epoch}:${t.version}:join`},'4');
 await ctx.storage.put('privateSyncAt',Date.now()-1);await host.alarm();assert.equal(requests.filter(r=>r.method==='POST'&&r.url.includes('/webhooks/')).length,2);
 t=ctx.map.get('table');const a=`dr:${t.epoch}:${t.version}:p~1~choose~1~rock`,b=`dr:${t.epoch}:${t.version}:p~4~choose~1~scissors`;
 await call(3,{custom_id:a},'1',64);await call(3,{custom_id:b},'4',64);
 await ctx.storage.put('privateSyncAt',Date.now()-1);await new PokerTable(ctx,env).alarm();
 assert.equal(requests.filter(r=>r.method==='POST'&&r.url.includes('/webhooks/')).length,4);assert.equal(requests.filter(r=>r.method==='POST'&&r.url.includes('/channels/')).length,1);
 assert.equal(ctx.map.get('table').round,2);assert(!JSON.stringify([...ctx.map]).includes('auto-secret-'));
});
test('independent duel command routes, binds, accepts and restores inside PokerTable',async()=>{
 const ctx=duelRouletteContext(),env={BOT_TOKEN:'test'},host=new PokerTable(ctx,env);let counter=0;
 const call=async(type,data,user='1',flags=0)=>(await host.fetch(new Request('https://internal',{method:'POST',body:JSON.stringify({op:'interaction',interaction:{id:String(++counter),type,guild_id:'3',channel_id:'2',member:{user:{id:user,username:user},permissions:'0'},message:{id:'101',flags},data}})}))).json();
 const create=await call(2,{name:'死斗',options:[{name:'等待对手'}]});assert.equal(create.type,4);let t=ctx.map.get('table');assert.equal(t.game,'duel');
 await host.fetch(new Request('https://internal',{method:'POST',body:JSON.stringify({op:'bind',epoch:t.epoch,messageId:'101'})}));t=ctx.map.get('table');assert.equal(t.messageId,'101');
 await call(3,{custom_id:`dr:${t.epoch}:${t.version}:join`},'4');t=ctx.map.get('table');assert.equal(t.phase,'active');assert.equal(t.round,1);
 const fresh=new PokerTable(ctx,env);const reply=await fresh.fetch(new Request('https://internal',{method:'POST',body:JSON.stringify({op:'interaction',interaction:{id:'restore',type:3,guild_id:'3',channel_id:'2',member:{user:{id:'1'}},message:{id:'101'},data:{custom_id:`dr:${t.epoch}:${t.version}:panel`}}})}));const panel=await reply.json();assert.equal(panel.data.flags,64);assert(panel.data.components[0].components.every(b=>b.custom_id.includes('p~1~choose~1~')));assert(!ctx.map.get('privatePanels'));
});
test('roulette alarms operate the imported engine rather than poker lifecycle',async(tst)=>{
 const ctx=duelRouletteContext(),host=new PokerTable(ctx,{BOT_TOKEN:'test'}),oldFetch=globalThis.fetch;globalThis.fetch=async()=>Response.json({id:'101'});tst.after(()=>{globalThis.fetch=oldFetch;});
 const call=async(type,data,id='1')=>(await host.fetch(new Request('https://internal',{method:'POST',body:JSON.stringify({op:'interaction',interaction:{id:crypto.randomUUID(),type,guild_id:'3',channel_id:'2',member:{user:{id}},message:{id:'101'},data}})}))).json();
 await call(2,{name:'恶魔轮盘',options:[{name:'等待对手'}]});let t=ctx.map.get('table');await call(3,{custom_id:`dr:${t.epoch}:${t.version}:join`},'4');t=ctx.map.get('table');
 t.state.shells=[false,true];t.state.pointer=0;t.state.turnPlayerId='1';t.turn='1';t.deadline=Date.now()-60000;await ctx.storage.put('table',t);const token=t.state.turnToken;
 await host.alarm();const after=ctx.map.get('table');assert.equal(after.game,'devil_roulette');assert.equal(after.state.turnToken,token+1);assert.equal(after.state.pointer,1);assert.equal(after.turn,'4');assert(after.deadline>Date.now());assert(!after.computerDue);assert(!after.lastActive);
});
test('gateway cron detects stale API configuration and resets only its runtime instance',async()=>{
  const ctx=context();
  let aborted=null;
  ctx.abort=(message,options)=>{aborted={message,options};throw Error('expected gateway reset');};
  const table=new PokerTable(ctx,{GEMINI_API_BASE_URL:'https://previous.invalid/v1',GEMINI_MODEL:'pggo-gemini-3.8-flash'});
  const payload={op:'gatewayEnsure',expectedChatConfig:{baseUrl:'https://current.invalid/v1',model:'pggo-gemini-3.8-flash'}};
  await assert.rejects(table.fetch(new Request('https://internal',{method:'POST',body:JSON.stringify(payload)})),/expected gateway reset/);
  assert.deepEqual(aborted?.options,{retryAlarm:false});
  assert.equal(ctx.map.size,0,'reset must not delete persistent state');
});
test('health rejects a connected gateway running the previous chat pipeline',async()=>{
  let actual={connected:true,ready:true,chatRuntime:'chat50-channel-order-speaker-map',token:'must-not-leak'};
  const env={TABLES:{idFromName:n=>n,get:n=>({fetch:async()=>Response.json(n==='system-health'?{ok:true,version:'test'}:actual)})}};
  const probe=async()=> (await worker.fetch(new Request('https://test/health'),env,{})).json();
  assert.equal((await probe()).ready,false);
  actual.chatRuntime='chat-city2-flower-npc-red2-welcome1-marriage-slash2-channel-recent3-identity3-history-mentions-hongxiaodou-novelai5-character-prefix1-v5-models-image-handoff-appearance-repair2-sisters-cookie-status-model-panel-artist-note2-chat-retry1-voice1-novel-system1';
  const good=await probe();assert.equal(good.ready,true);assert.equal(JSON.stringify(good).includes('must-not-leak'),false);
  actual.ready=false;assert.equal((await probe()).ready,false);
});
test('health command diagnostics expose only the registered wedding option schema',async()=>{
 const actual={...structuredClone(marriageCommand),id:'command-id-must-not-leak'};
 const env={BOT_TOKEN:'token-must-not-leak',DISCORD_APPLICATION_ID:'123',TABLES:{idFromName:n=>n,get:n=>({fetch:async()=>Response.json(n==='system-health'?{ok:true,version:'test'}:n==='system-discord-gateway'?{connected:true,ready:true,chatRuntime:'chat-city2-flower-npc-red2-welcome1-marriage-slash2-channel-recent3-identity3-history-mentions-hongxiaodou-novelai5-character-prefix1-v5-models-image-handoff-appearance-repair2-sisters-cookie-status-model-panel-artist-note2-chat-retry1-voice1-novel-system1'}:{version:'test',registered:false})})}};
 const oldFetch=globalThis.fetch;globalThis.fetch=async()=>Response.json([actual]);
 try{
  const response=await worker.fetch(new Request('https://test/health?commands=1'),env,{});
  const body=await response.json();
  assert.equal(body.commands.marriage.exists,true);
  assert.equal(body.commands.marriage.schemaMatches,true);
  assert.deepEqual(body.commands.marriage.options[2].choices,[{name:'中式婚礼',value:'chinese'},{name:'西式婚礼',value:'western'}]);
  assert(!JSON.stringify(body).includes('must-not-leak'));
  assert(!JSON.stringify(body).includes('command-id'));
 }finally{globalThis.fetch=oldFetch;}
});
function context(){const map=new Map();const storage={sql:{exec:()=>({one:()=>({ok:1})})},get:async k=>structuredClone(map.get(k)),delete:async k=>map.delete(k),put:async(k,v)=>map.set(k,structuredClone(v)),setAlarm:async v=>map.set('alarm',v),deleteAlarm:async()=>map.delete('alarm')};storage.transaction=async fn=>fn(storage);const tasks=[];return {storage,map,tasks,blockConcurrencyWhile:fn=>fn(),waitUntil:p=>tasks.push(p)};}
test('signed prank penalties route by guild and privately link to the delivered card',async tst=>{
 const keys=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']);
 const env={BOT_TOKEN:'test-bot-secret',DISCORD_APPLICATION_ID:'123',DISCORD_PUBLIC_KEY:Buffer.from(await crypto.subtle.exportKey('raw',keys.publicKey)).toString('hex'),TABLES:{idFromName(){throw Error('prank must never touch storage');}}};
 const requests=[];let seq=10;
 const oldFetch=globalThis.fetch;tst.after(()=>globalThis.fetch=oldFetch);globalThis.fetch=async(url,o={})=>{
  requests.push({url,method:o.method,body:o.body?JSON.parse(o.body):null});
  if(o.method==='POST'){
   assert.equal(o.headers.Authorization,'Bot test-bot-secret');return Response.json({id:'999'});
  }
  assert.equal(o.method,'PATCH');assert.equal(url,'https://discord.com/api/v10/webhooks/123/private-token/messages/@original');
  const notice=JSON.parse(o.body);assert.match(notice.content,/已发送/);assert.deepEqual(notice.allowed_mentions,{parse:[]});assert.deepEqual(notice.embeds,[]);
  return Response.json({id:'ack',flags:64});
 };
 const call=async(kind,extra=[],channel='2',guild='3',expected=channel)=>{
  const id=String(seq++),start=requests.length;
  const body=JSON.stringify({id,token:'private-token',application_id:'123',type:2,guild_id:guild,channel_id:channel,member:{user:{id:'1'},permissions:'0'},data:{name:prankPenaltyCommand.name,options:[{name:'成员',value:'4'},{name:'类型',value:kind},{name:'时长',value:'2天'},{name:'原因',value:'偷喝店里的酒 @everyone'},...extra],resolved:{users:{'4':{id:'4',avatar:'a_0123456789abcdef0123456789abcdef'}}}}});
  const ts=String(Math.floor(Date.now()/1000)),sig=Buffer.from(await crypto.subtle.sign('Ed25519',keys.privateKey,new TextEncoder().encode(ts+body))).toString('hex'),ctx=context();
  const response=await worker.fetch(new Request('https://test/interactions',{method:'POST',body,headers:{'X-Signature-Ed25519':sig,'X-Signature-Timestamp':ts}}),env,ctx),reply=await response.json();
  if(reply.type===5){
   assert.deepEqual(reply,{type:5,data:{flags:64}});assert.equal(ctx.tasks.length,1);await Promise.all(ctx.tasks);
   const calls=requests.slice(start);assert.equal(calls.length,2);const card=calls[0].body;
   assert.equal(calls[0].url,`https://discord.com/api/v10/channels/${expected}/messages`);
   assert.deepEqual(calls[1].body.components,[{type:1,components:[{type:2,style:5,label:'跳转查看消息',url:`https://discord.com/channels/${guild}/${expected}/999`}]}]);
   assert.equal(card.nonce,id);assert.equal(card.enforce_nonce,true);assert.equal(card.message_reference,undefined);assert.equal(card.interaction_metadata,undefined);assert.equal(card.flags,undefined);assert(!JSON.stringify(card).includes('private-token'));assert(!JSON.stringify(card).includes('test-bot-secret'));assert.equal(ctx.map.size,0);
   return {type:4,data:card};
  }
  assert.equal(ctx.tasks.length,0);assert.equal(requests.length,start);return reply;
 };
 const mute=await call('mute',[{name:'警告期限',value:'30天'}]),ban=await call('ban',[],'800','900');
 await call('warn',[],'42','1554411807978819615','1570735023290581135');
 await call('pardon',[],'43','1551471536739717160','1584957188403888139');
 await call('warn',[],'1570735023290581135','1554411807978819615');
 assert.deepEqual(mute.data.allowed_mentions,{parse:[]});
 assert.equal(mute.data.embeds[0].color,0xe67e22);assert.equal(ban.data.embeds[0].color,0xe74c3c);
 assert.equal(mute.data.embeds[0].title,'🔇 禁言处罚');assert.equal(ban.data.embeds[0].title,'⛔ 封禁处罚');
 assert.equal(mute.data.embeds[0].fields.find(f=>f.name==='成员').value,'<@4>');assert.equal(mute.data.embeds[0].fields.find(f=>f.name==='执行人').value,'<@1>');
 assert.equal(mute.data.embeds[0].fields.at(-1).value,'30天');assert.match(mute.data.embeds[0].thumbnail.url,/cdn\.discordapp\.com\/avatars\/4\/a_/);
 assert.match(mute.data.embeds[0].footer.text,/^处罚ID: [a-f0-9]{8}$/);
 assert.equal((await call('unknown')).data.flags,64);assert.equal((await call('mute',[{name:'原因',value:'x'.repeat(1001)}])).data.flags,64);
});
test('fixed prank delivery errors stay private, never fall back to the source, and do not resend on notice failure',async()=>{
 const i={id:'123456789',guild_id:'1554411807978819615',channel_id:'2',token:'private-token'},env={BOT_TOKEN:'secret',DISCORD_APPLICATION_ID:'123'},card={embeds:[{title:'test'}],allowed_mentions:{parse:[]}};
 for(const status of [403,429,503,'unknown','missing-id','notice']){
  const calls=[];const delivery=sendPrankPenalty(env,i,card,async(url,o)=>{
   calls.push({url,method:o.method,body:o.body?JSON.parse(o.body):null});
   if(o.method==='POST'){assert.equal(url,'https://discord.com/api/v10/channels/1570735023290581135/messages');if(status==='unknown')throw new TypeError('network failure');return status==='missing-id'?Response.json({id:'invalid'}):status==='notice'?Response.json({id:'999'}):new Response(null,{status});}
   assert.equal(o.method,'PATCH');assert.match(url,/webhooks\/123\/private-token\/messages\/@original$/);assert.deepEqual(JSON.parse(o.body).allowed_mentions,{parse:[]});return status==='notice'?new Response(null,{status:500}):Response.json({id:'ack',flags:64});
  });
  if(status==='notice')await assert.rejects(delivery,/PrankNoticeFailed/);else assert.equal(await delivery,status==='missing-id');
  assert.equal(calls.filter(c=>c.method==='POST').length,1);assert.equal(calls.at(-1).method,'PATCH');
  const notice=calls.at(-1).body;
  assert.match(notice.content,status==='missing-id'||status==='notice'?/已发送/:status===429?/频繁/:status==='unknown'||status===503?/未确认/:/发送失败/);
  const jump=notice.components[0]?.components[0]?.url;
  assert.equal(jump,status==='notice'?'https://discord.com/channels/1554411807978819615/1570735023290581135/999':['unknown','missing-id',503].includes(status)?'https://discord.com/channels/1554411807978819615/1570735023290581135':undefined);
 }
});
test('signed Discord flow, private cards, stale click, duplicate, modal, timeout and safe routes',async()=>{
 const keys=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']);const env={BOT_TOKEN:'test-secret-not-real',DISCORD_APPLICATION_ID:'123',DISCORD_PUBLIC_KEY:Buffer.from(await crypto.subtle.exportKey('raw',keys.publicKey)).toString('hex')};
 const instances=new Map();env.TABLES={idFromName:n=>n,get:n=>{if(n==='system-discord-gateway')return {fetch:async()=>Response.json({connected:false})};if(!instances.has(n)){const ctx=context();instances.set(n,{ctx,do:new PokerTable(ctx,env)});}return {fetch:(url,init)=>instances.get(n).do.fetch(new Request(url,init))};}};
 const oldFetch=globalThis.fetch;globalThis.fetch=async(url,options)=>new Response(JSON.stringify({id:'999'}),{status:200,headers:{'Content-Type':'application/json'}});
 try{
 let counter=0;
 const call=async(data)=>{const i={application_id:'123',guild_id:'3',channel_id:'2',id:String(++counter),token:'transient-secret',member:{user:{id:'1'},permissions:'0'},...data};const body=JSON.stringify(i),ts=String(Math.floor(Date.now()/1000)),sig=Buffer.from(await crypto.subtle.sign('Ed25519',keys.privateKey,new TextEncoder().encode(ts+body))).toString('hex');const ctx=context();const r=await worker.fetch(new Request('https://test/interactions',{method:'POST',body,headers:{'X-Signature-Ed25519':sig,'X-Signature-Timestamp':ts}}),env,ctx);await Promise.all(ctx.tasks);return {reply:await r.json(),i};};
 const unsigned=await worker.fetch(new Request('https://test/interactions',{method:'POST',body:'{}'}),env,context());assert.equal(unsigned.status,401);
 const hidden=await worker.fetch(new Request('https://test/.env'),env,context());assert.equal(hidden.status,404);
 const health=await worker.fetch(new Request('https://test/health'),env,context());assert.deepEqual(await health.json(),{ok:true,version:'1.0.1-beta.92+city.2.panel.2.games.5.map.1.red.2.casino.30',ready:false,gateway:{connected:false,ready:false,chatRuntime:null,expectedRuntime:'chat-city2-flower-npc-red2-welcome1-marriage-slash2-channel-recent3-identity3-history-mentions-hongxiaodou-novelai5-character-prefix1-v5-models-image-handoff-appearance-repair2-sisters-cookie-status-model-panel-artist-note2-chat-retry1-voice1-novel-system1'},roguelike:{rulesVersion:'lantern-rules-v0.22',entry:'灯下迷城',professions:8,cards:124,relics:31,enemies:35,items:10,events:15,difficulties:11,stations:15,guidance:{cardTypes:true,contextHints:true,risks:true},lore:{world:true,professions:8},visuals:{map:true,battle:true,private:true}}});
 assert.deepEqual((await call({type:1})).reply,{type:1});
 const create={type:2,data:{name:'德州',options:[{name:'创建'}]}};
 let {reply:b}=await call(create);assert.equal(b.type,4);assert(!JSON.stringify(b).includes(env.BOT_TOKEN));
 const instance=instances.get('table:3:2');assert.equal(instance.ctx.map.get('table').messageId,'999');
 const pick=(b,a)=>b.data.components.flatMap(r=>r.components).find(c=>c.custom_id.endsWith(':'+a)).custom_id;
 const click=async(action,id='1',custom)=>call({type:3,member:{user:{id},permissions:'0'},message:{id:'999'},data:{custom_id:custom||`h:${instance.ctx.map.get('table').epoch}:${instance.ctx.map.get('table').version}:${action}`}});
 const oldJoin=pick(b,'join');({reply:b}=await click('join','4'));assert.equal(b.type,6);
 const stale=await click('join','5',oldJoin);assert.equal(stale.reply.type,4);assert.equal(instance.ctx.map.get('table').players.length,2);
 const forbidden=await click('start','4');assert.equal(forbidden.reply.data.flags,64);
 ({reply:b}=await click('start'));assert.equal(b.type,6);
 const hand=await click('hand');assert.equal(hand.reply.data.flags,64);assert(hand.reply.data.content.includes('你的底牌'));
 const outsider=await click('hand','8');assert.equal(outsider.reply.data.flags,64);assert(!outsider.reply.data.content.includes('底牌'));
 const {reply:modal}=await click('raise');assert.equal(modal.type,9);
 const submit=await call({type:5,member:{user:{id:'1'},permissions:'0'},message:{id:'999'},data:{custom_id:modal.data.custom_id,components:[{components:[{custom_id:'amount',value:'40'}]}]}});b=submit.reply;assert.equal(b.type,6);
 const state=instance.ctx.map.get('table');assert.equal(state.currentBet,40);state.deadline=Date.now()-1;await instance.ctx.storage.put('table',state);await instance.do.alarm();assert.equal(instance.ctx.map.get('table').phase,'settled');
 assert(!JSON.stringify([...instance.ctx.map]).includes('transient-secret'));assert(!JSON.stringify([...instance.ctx.map]).includes(env.BOT_TOKEN));
 const last=instance.ctx.map.get('table');assert.equal(last.players.reduce((s,p)=>s+p.stack,0),4000);
 const scheduled=context();await worker.scheduled({},env,scheduled);await Promise.all(scheduled.tasks);
 }finally{globalThis.fetch=oldFetch;}
});

test('solo practice flow schedules computer alarms, protects hands, refills and closes',async()=>{
 const ctx=context(),env={BOT_TOKEN:'test-secret-not-real',DISCORD_APPLICATION_ID:'123'},table=new PokerTable(ctx,env);
 const oldFetch=globalThis.fetch;const updates=[];
 globalThis.fetch=async(url,opts)=>{if(opts?.method==='PATCH')updates.push(JSON.parse(opts.body));return Response.json({id:'999'});};
 try {
  let serial=0;
  const interaction=async(data)=>{const i={id:String(++serial),guild_id:'3',channel_id:'2',member:{user:{id:'1'},permissions:'0'},message:{id:'999'},...data};const r=await table.fetch(new Request('https://internal',{method:'POST',body:JSON.stringify({op:'interaction',interaction:i})}));return r.json();};
  let reply=await interaction({type:2,data:{name:'德州',options:[{name:'测试'}]}});
  assert.equal(reply.type,4);assert.equal(ctx.map.get('table').players.length,3);
  await table.fetch(new Request('https://internal',{method:'POST',body:JSON.stringify({op:'bind',epoch:reply.bindEpoch,messageId:'999'})}));
  const click=action=>interaction({type:3,data:{custom_id:`h:${ctx.map.get('table').epoch}:${ctx.map.get('table').version}:${action}`}});
  const outsiders=await interaction({type:3,member:{user:{id:'4'},permissions:'0'},data:{custom_id:`h:${ctx.map.get('table').epoch}:0:removebots`}});
  assert.equal(outsiders.data.flags,64);assert.equal(ctx.map.get('table').players.length,3);
  reply=await click('start');assert.equal(reply.type,6);
  let state=ctx.map.get('table');assert.equal(state.turn,'1');reply=await click('call');state=ctx.map.get('table');assert(state.computerDue);assert(ctx.map.get('alarm')<=state.computerDue);
  const hidden=await click('hand');assert.equal(hidden.data.flags,64);
  assert(!JSON.stringify(reply).includes('<@cpu:'));
  assert(!JSON.stringify(reply).includes('cpu:1'));
  for(const p of state.players.filter(p=>p.bot))assert(!JSON.stringify(reply).includes((await import('./engine.mjs')).cardsText(p.cards)));
  let count=0;
  while(ctx.map.get('table').turn) {
   assert(++count<300);state=ctx.map.get('table');
   if(state.computerDue) {
    const version=state.version;state.computerDue=Date.now()-1;await ctx.storage.put('table',state);await table.alarm();
    assert.equal(ctx.map.get('table').version,version+1);
   } else {reply=await click('call');assert.equal(reply.type,6);}
  }
  state=ctx.map.get('table');assert.equal(state.phase,'settled');assert.equal(state.players.reduce((s,p)=>s+p.stack,0),6000);assert(ctx.map.get('alarm')>Date.now());await ctx.storage.put('boardSyncAt',Date.now()-1);const jobs=await ctx.storage.get('boardJobs');for(const j of Object.values(jobs||{}))j.due=Date.now()-1;if(jobs)await ctx.storage.put('boardJobs',jobs);await table.alarm();assert(updates.length>0);
  // Recreate a minimal one-computer lobby to test human timeout -> computer alarm.
  reply=await click('close');assert.equal(reply.type,4);const newer=ctx.map.get('table');newer.version++;await ctx.storage.put('table',newer);reply=await interaction({type:3,message:{id:'888',flags:64},data:{custom_id:reply.data.components[0].components[0].custom_id}});assert.equal(reply.type,7);
  reply=await interaction({type:2,data:{name:'德州',options:[{name:'测试',options:[{name:'电脑数量',value:1}]}]}});
  assert.equal(ctx.map.get('table').players.length,2);
  state=ctx.map.get('table');state.players[1].stack=0;await ctx.storage.put('table',state);
  reply=await click('start');assert.equal(reply.type,6);assert.equal(ctx.map.get('table').players[1].stack,1980);
  state=ctx.map.get('table');assert.equal(state.turn,'1');state.deadline=Date.now()-1;await ctx.storage.put('table',state);await table.alarm();assert.equal(ctx.map.get('table').phase,'settled');
  await click('start');reply=await click('close');await interaction({type:3,message:{id:'888',flags:64},data:{custom_id:reply.data.components[0].components[0].custom_id}});assert.equal(ctx.map.get('table').phase,'closed');assert(!ctx.map.get('table').deadline);assert(!ctx.map.get('table').readyDue);
  assert(!JSON.stringify([...ctx.map]).includes(env.BOT_TOKEN));
 } finally {globalThis.fetch=oldFetch;}
});

test('all-in confirmation is private, actor-bound, version-checked and single-use',async(t)=>{
 const originalFetch=globalThis.fetch;globalThis.fetch=async()=>Response.json({});t.after(()=>{globalThis.fetch=originalFetch;});
 const ctx=context(),table=new PokerTable(ctx,{BOT_TOKEN:'test'});
 let serial=0;
 const call=async(type,data,id='1',message='999')=>(await table.fetch(new Request('https://internal',{method:'POST',body:JSON.stringify({op:'interaction',interaction:{id:String(++serial),type,guild_id:'3',channel_id:'2',member:{user:{id},permissions:'0'},message:{id:message,flags:message==='888'?64:0},data}})}))).json();
 const action=(a,id='1')=>call(3,{custom_id:`h:${ctx.map.get('table').epoch}:${ctx.map.get('table').version}:${a}`},id);
 await call(2,{name:'德州',options:[{name:'创建'}]});await action('join','4');await action('start');
 const before=structuredClone(ctx.map.get('table'));
 const prompt=await action('allin');assert.equal(prompt.type,4);assert.equal(prompt.data.flags,64);assert.deepEqual(pokerState(ctx.map.get('table')),pokerState(before));
 const key=prompt.data.components[0].components[0].custom_id;
 const denied=await call(3,{custom_id:key},'4','888');assert.equal(denied.data.flags,64);assert.deepEqual(pokerState(ctx.map.get('table')),pokerState(before));
 await action('call');const stale=await call(3,{custom_id:key},'1','888');assert(stale.data.content.includes('未执行'));assert.equal(ctx.map.get('table').players[0].stack,1980);
 // Opening a confirmation does not commit chips; only the affirmative control exists.
 const state=structuredClone(ctx.map.get('table'));const next=await action('allin','4');
 assert.equal(next.data.components[0].components.length,1);assert.deepEqual(pokerState(ctx.map.get('table')),pokerState(state));
 const yes=next.data.components[0].components[0].custom_id;
 const savedFetch=globalThis.fetch;globalThis.fetch=async()=>Response.json({});
 try {
  const accepted=await call(3,{custom_id:yes},'4','888');assert(accepted.data.content.includes('已全下'));
  assert.equal(ctx.map.get('table').players[1].stack,0);
  const after=structuredClone(ctx.map.get('table'));await call(3,{custom_id:yes},'4','888');assert.deepEqual(pokerState(ctx.map.get('table')),pokerState(after));
  await Promise.all(ctx.tasks);
 } finally {globalThis.fetch=savedFetch;}
});

test('private hand panel supports betting and modal, refreshes in place, and cannot expose cards publicly',async(t)=>{
 const ctx=context(),table=new PokerTable(ctx,{BOT_TOKEN:'test'}),patches=[];
 const savedFetch=globalThis.fetch;globalThis.fetch=async(url,opts)=>{if(opts?.method==='PATCH')patches.push(JSON.parse(opts.body));return Response.json({});};t.after(()=>{globalThis.fetch=savedFetch;});
 let serial=0;
 const call=async(type,data,id='1',message={id:'999'})=>(await table.fetch(new Request('https://internal',{method:'POST',body:JSON.stringify({op:'interaction',interaction:{id:String(++serial),type,guild_id:'3',channel_id:'2',member:{user:{id},permissions:'0'},message,data}})}))).json();
 const key=a=>`h:${ctx.map.get('table').epoch}:${ctx.map.get('table').version}:${a}`;
 const click=a=>call(3,{custom_id:key(a)});
 const privateClick=a=>call(3,{custom_id:key(`p~1~${a}`)},'1',{id:'888',flags:64});
 await call(2,{name:'德州',options:[{name:'创建'}]});await call(3,{custom_id:key('join')},'4');await click('start');
 const opened=await click('hand');assert.equal(opened.type,4);assert.equal(opened.data.flags,64);const handTitle=opened.data.embeds[0].title;
 const forbidden=await call(3,{custom_id:key('p~1~hand')},'4',{id:'888',flags:64});assert.equal(forbidden.data.flags,64);assert(!JSON.stringify(forbidden).includes(handTitle));
 const publicSpoof=await click('p~1~hand');assert.equal(publicSpoof.type,4);assert.equal(publicSpoof.data.flags,64);assert(!JSON.stringify(publicSpoof).includes(handTitle));
 const hidden=await privateClick('hide');assert.equal(hidden.type,7);assert.deepEqual(hidden.data.embeds,[]);
 const refreshed=await privateClick('hand');assert.deepEqual(refreshed,{type:6});
 const staleKey=key('p~1~call');
 const modal=await privateClick('raise');assert.equal(modal.type,9);assert(modal.data.custom_id.endsWith('p~1~submit'));
 const raised=await call(5,{custom_id:modal.data.custom_id,components:[{components:[{custom_id:'amount',value:'40'}]}]},'1',{id:'888',flags:64});
 assert.deepEqual(raised,{type:6});assert.equal(ctx.map.get('table').currentBet,40);assert.equal(ctx.map.get('table').messageId,'999');
 const before=structuredClone(ctx.map.get('table'));
 const stale=await call(3,{custom_id:staleKey},'1',{id:'888',flags:64});assert.deepEqual(stale,{type:6});assert.deepEqual(pokerState(ctx.map.get('table')),pokerState(before));
 await call(3,{custom_id:key('call')},'4');await call(3,{custom_id:key('check')},'4');
 const state=structuredClone(ctx.map.get('table'));const prompt=await privateClick('allin');assert.equal(prompt.type,4);assert.equal(prompt.data.flags,64);assert(prompt.data.content.includes('确认投入'));assert.equal(prompt.data.components[0].components.length,1);assert.deepEqual(pokerState(ctx.map.get('table')),pokerState(state));
 // The original panel remains usable because the confirmation is a separate reply.
 const unchanged=await privateClick('hand');assert.deepEqual(unchanged,{type:6});assert.equal(ctx.map.get('table').players[0].stack,1960);
 const allin=await call(3,{custom_id:prompt.data.components[0].components[0].custom_id},'1',{id:'777',flags:64});assert.equal(allin.type,7);assert.equal(ctx.map.get('table').players[0].stack,0);
 const jobs=await ctx.storage.get('boardJobs');for(const j of Object.values(jobs||{}))j.due=Date.now()-1;if(jobs)await ctx.storage.put('boardJobs',jobs);await table.alarm();await Promise.all(ctx.tasks);assert(patches.length>0);assert(patches.every(p=>p.embeds[0].title==='♠ Aliceneko · 德州扑克'));
 // A modal without an attached private message must create an ephemeral reply.
 const missingMessage=await call(5,{custom_id:staleKey.replace('call','submit'),components:[]},'1',undefined);
 assert.equal(missingMessage.type,4);assert.equal(missingMessage.data.flags,64);
});

test('table alarms deliver consecutive hands and update private cards after computer actions',async(t)=>{
 const ctx=context(),table=new PokerTable(ctx,{BOT_TOKEN:'fake-key',DISCORD_APPLICATION_ID:'123'}),sent=[];
 const oldFetch=globalThis.fetch;let messageSerial=7000;
 globalThis.fetch=async(url,opts)=>{const multipart=opts.body instanceof FormData;const body=JSON.parse(multipart?opts.body.get('payload_json'):opts.body||'{}');sent.push({url,method:opts.method,body,file:multipart?opts.body.get('files[0]'):null});return Response.json({id:opts.method==='POST'?String(++messageSerial):url.split('/').at(-1),attachments:body.attachments?.map(a=>({...a,id:a.id===0?String(++messageSerial):a.id}))||[]});};t.after(()=>{globalThis.fetch=oldFetch;});
 let serial=0;
 const interaction=async(type,data)=>(await table.fetch(new Request('https://internal',{method:'POST',body:JSON.stringify({op:'interaction',interaction:{type,data,id:String(++serial),token:`continuation-${serial}`,guild_id:'3',channel_id:'2',member:{user:{id:'1'},permissions:'0'},message:{id:'999'}}})}))).json();
 const click=a=>interaction(3,{custom_id:`h:${ctx.map.get('table').epoch}:${ctx.map.get('table').version}:${a}`});
 const flush=async()=>{if(ctx.map.has('privateSyncAt')){await ctx.storage.put('privateSyncAt',Date.now()-1);await table.alarm();}};
 await interaction(2,{name:'德州',options:[{name:'测试'}]});await flush();assert.equal(sent.filter(r=>r.method==='POST').length,1);
 await click('start');await flush();let posts=sent.filter(r=>r.method==='POST');assert.equal(posts.length,2);assert.equal(posts[1].body.flags,64);assert(posts[1].body.content.includes('第 1 手'));
 assert(posts[1].file);assert.equal(posts[1].body.attachments.length,1);assert(sent.filter(r=>r.file).every(r=>r.url.includes('/webhooks/')));
 assert(sent.some(r=>r.method==='PATCH'&&r.body.content?.includes('这张手牌卡已结束')));
 let moves=0;
 while(ctx.map.get('table').turn){
  assert(++moves<100);const state=ctx.map.get('table');
  if(state.computerDue){state.computerDue=Date.now()-1;await ctx.storage.put('table',state);await table.alarm();}
  else {await click('call');}
  await flush();
 }
 assert.equal(sent.filter(r=>r.method==='POST').length,2);
 const cards=sent.filter(r=>r.method==='PATCH'&&r.body.embeds?.[0]?.title==='你的手牌');
 assert(cards.length>0);assert(cards.at(-1).body.embeds[0].fields.some(f=>f.name==='本手净变化'));
 let state=ctx.map.get('table');if(state.players[0].stack===0)await click('rebuy');
 await click('start');await flush();posts=sent.filter(r=>r.method==='POST');assert.equal(posts.length,3);assert(posts.at(-1).body.content.includes('第 2 手'));
 const atRest=JSON.stringify([...ctx.map]);assert(!atRest.includes('continuation-'));assert(!atRest.includes('fake-key'));
});

test('lobby warnings, read-only activity, expiry and channel recreation work without real waits',async(t)=>{
 const actualNow=Date.now;let now=1800000000000;Date.now=()=>now;t.after(()=>{Date.now=actualNow;});
 const oldFetch=globalThis.fetch,updates=[];globalThis.fetch=async(url,opts)=>{updates.push({url,body:JSON.parse(opts.body)});return Response.json({id:'999'});};t.after(()=>{globalThis.fetch=oldFetch;});
 const ctx=context(),table=new PokerTable(ctx,{BOT_TOKEN:'test',DISCORD_APPLICATION_ID:'123'});let serial=0;
 const call=async(type,data,id='1',message={id:'999'})=>(await table.fetch(new Request('https://internal',{method:'POST',body:JSON.stringify({op:'interaction',interaction:{id:String(++serial),type,data,guild_id:'3',channel_id:'2',member:{user:{id},permissions:'0'},message}})}))).json();
 const key=a=>`h:${ctx.map.get('table').epoch}:${ctx.map.get('table').version}:${a}`;
 await call(2,{name:'德州',options:[{name:'创建'}]});await call(3,{custom_id:key('join')},'4');
 now+=300;await table.alarm();assert.equal(ctx.map.get('alarm'),ctx.map.get('table').ownerSeenAt+120000);
 now=ctx.map.get('table').ownerSeenAt+120000;await table.alarm();now+=300;await table.alarm();const manage=await call(3,{custom_id:key('manage')},'4');assert(manage.data.components.flatMap(r=>r.components).some(b=>b.label==='接管桌主'));
 now=ctx.map.get('table').lastActive+240000;await table.alarm();now+=300;await table.alarm();assert(updates.at(-1).body.embeds[0].fields.some(f=>f.name==='即将自动关桌'));
 const lastActive=ctx.map.get('table').lastActive;await call(3,{custom_id:key('hand')});assert.equal(ctx.map.get('table').lastActive,lastActive);
 const expiredKey=key('join');now+=60000;const late=await call(3,{custom_id:expiredKey},'8');assert(late.data.content.includes('已关闭'));assert.equal(ctx.map.get('table').phase,'closed');assert.equal(ctx.map.get('table').players.length,2);assert(!ctx.map.get('table').deadline);assert(!ctx.map.get('table').readyDue);await Promise.all(ctx.tasks);
 now+=300;await table.alarm();assert.equal(updates.at(-1).body.components.length,0);assert(updates.at(-1).body.embeds[0].fields.some(f=>f.name==='关闭原因'));
 const oldEpoch=ctx.map.get('table').epoch;const recreated=await call(2,{name:'德州',options:[{name:'创建'}]});assert.equal(recreated.type,4);assert.notEqual(ctx.map.get('table').epoch,oldEpoch);
 const stale=await call(3,{custom_id:expiredKey},'4');assert(stale.data.content.includes('旧牌桌'));assert.equal(ctx.map.get('table').players.length,1);
});

test('takeover is revalidated, idle clocks reset on real operations and active expiry refunds chips',async(t)=>{
 const actualNow=Date.now;let now=1800000000000;Date.now=()=>now;t.after(()=>{Date.now=actualNow;});
 const oldFetch=globalThis.fetch;globalThis.fetch=async()=>Response.json({id:'999'});t.after(()=>{globalThis.fetch=oldFetch;});
 const ctx=context(),table=new PokerTable(ctx,{BOT_TOKEN:'test'});let serial=0;
 const call=async(type,data,id='1')=>(await table.fetch(new Request('https://internal',{method:'POST',body:JSON.stringify({op:'interaction',interaction:{id:String(++serial),type,data,guild_id:'3',channel_id:'2',member:{user:{id},permissions:'0'},message:{id:'999'}}})}))).json();
 const key=a=>`h:${ctx.map.get('table').epoch}:${ctx.map.get('table').version}:${a}`;
 const click=(a,id='1')=>call(3,{custom_id:key(a)},id);
 await call(2,{name:'德州',options:[{name:'创建'}]});await click('join','4');
 now+=120000;let reply=await click('takeover','8');assert(reply.data.content.includes('已入座'));assert.equal(ctx.map.get('table').owner,'1');
 await click('refresh','1');reply=await click('takeover','4');assert(reply.data.content.includes('2 分钟'));assert.equal(ctx.map.get('table').owner,'1');
 now+=120000;reply=await click('takeover','4');assert.equal(reply.type,6);assert.equal(ctx.map.get('table').owner,'4');assert.equal(ctx.map.get('table').lastActive,now);
 await click('start','4');assert.equal(ctx.map.get('table').phase,'preflop');reply=await click('takeover','1');assert(reply.data.content.includes('等待发牌'));
 await click('call',ctx.map.get('table').turn);await click('check',ctx.map.get('table').turn);let state=ctx.map.get('table');assert.equal(state.phase,'flop');
 const baseline=state.lastActive;now+=600000;state.players.forEach(p=>p.timedOutAt=baseline+60000);await ctx.storage.put('table',state);await table.alarm();await Promise.all(ctx.tasks);
 state=ctx.map.get('table');assert.equal(state.phase,'closed');assert.deepEqual(state.players.map(p=>p.stack),[2000,2000]);assert(state.closeReason.includes('退回'));assert(!ctx.map.get('table').deadline);assert(!ctx.map.get('table').readyDue);
 // Settlement gets a full ten-minute lease even after a long automatic runout.
 await call(2,{name:'德州',options:[{name:'创建'}]});await click('join','4');await click('start');await click('fold',ctx.map.get('table').turn);
 state=ctx.map.get('table');assert.equal(state.phase,'settled');const settledAt=state.settledAt;now=settledAt+599999;await table.alarm();assert.equal(ctx.map.get('table').phase,'settled');now++;await table.alarm();assert.equal(ctx.map.get('table').phase,'closed');
});


test('multiple humans ready from the same board; cancel stops the alarm; automatic deal requires renewed consent each hand',async(t)=>{
 const actualNow=Date.now;let now=1800000000000;Date.now=()=>now;t.after(()=>{Date.now=actualNow;});
 const original=fetch,updates=[];globalThis.fetch=async(url,opts)=>{updates.push(JSON.parse(opts.body));return Response.json({id:'999'});};t.after(()=>{globalThis.fetch=original;});
 const ctx=context(),table=new PokerTable(ctx,{BOT_TOKEN:'fake'});let serial=0;
 const call=async(type,data,id='1',message={id:'999'})=>(await table.fetch(new Request('https://internal',{method:'POST',body:JSON.stringify({op:'interaction',interaction:{id:String(++serial),type,data,guild_id:'3',channel_id:'2',member:{user:{id},permissions:'0'},message}})}))).json();
 const key=a=>`h:${ctx.map.get('table').epoch}:${ctx.map.get('table').version}:${a}`;
 await call(2,{name:'德州',options:[{name:'创建'}]});await call(3,{custom_id:key('join')},'4');
 const bothReady=key('ready');assert.deepEqual(await call(3,{custom_id:bothReady}),{type:6});assert.equal(ctx.map.get('table').readyDue,null);
 assert.deepEqual(await call(3,{custom_id:bothReady},'4'),{type:6});assert.equal(ctx.map.get('table').readyDue,now+5000);
 now+=4900;await call(3,{custom_id:key('ready')});now+=200;await table.alarm();assert.equal(ctx.map.get('table').phase,'lobby');
 await call(3,{custom_id:key('ready')});now=ctx.map.get('table').readyDue;await table.alarm();assert.equal(ctx.map.get('table').handNo,1);assert.equal(ctx.map.get('table').phase,'preflop');assert(ctx.map.get('table').players.every(p=>!p.ready));
 await call(3,{custom_id:key('fold')},ctx.map.get('table').turn);assert.equal(ctx.map.get('table').phase,'settled');assert.equal(ctx.map.get('table').readyDue,null);
 now+=10000;await table.alarm();assert.equal(ctx.map.get('table').handNo,1);
 const body=pokerBoard(ctx.map.get('table'));assert(!body.components.flatMap(r=>r.components).some(b=>b.label==='手动发牌'));
});
test('management controls validate private owner and actor; queued departure preserves current pot; confirmation cannot edit public table',async(t)=>{
 const original=fetch;globalThis.fetch=async()=>Response.json({id:'999'});t.after(()=>{globalThis.fetch=original;});
 const ctx=context(),table=new PokerTable(ctx,{BOT_TOKEN:'fake'});let serial=0;
 const call=async(type,data,id='1',message={id:'999'})=>(await table.fetch(new Request('https://internal',{method:'POST',body:JSON.stringify({op:'interaction',interaction:{id:String(++serial),type,data,guild_id:'3',channel_id:'2',member:{user:{id},permissions:'0'},message}})}))).json();
 const key=a=>`h:${ctx.map.get('table').epoch}:${ctx.map.get('table').version}:${a}`;
 await call(2,{name:'德州',options:[{name:'创建'}]});await call(3,{custom_id:key('join')},'4');
 const manage=await call(3,{custom_id:key('manage')});assert.equal(manage.data.flags,64);
 const start=manage.data.components.flatMap(r=>r.components).find(b=>b.label==='手动发牌').custom_id;
 const spoof=await call(3,{custom_id:start},'4',{id:'888',flags:64});assert.equal(spoof.data.flags,64);assert.equal(ctx.map.get('table').handNo,0);
 const publicSpoof=await call(3,{custom_id:start});assert.equal(publicSpoof.data.flags,64);assert.equal(ctx.map.get('table').handNo,0);
 const started=await call(3,{custom_id:start},'1',{id:'888',flags:64});assert.equal(started.type,7);assert.equal(ctx.map.get('table').handNo,1);
 const before=structuredClone(ctx.map.get('table'));await call(3,{custom_id:key('m~4~leave')},'4',{id:'889',flags:64});const after=ctx.map.get('table');
 assert.equal(after.pot,before.pot);assert.equal(after.players[1].total,before.players[1].total);assert.equal(after.players[1].leaveAfterHand,true);
 const prompt=await call(3,{custom_id:key('allin')});const yes=prompt.data.components[0].components[0].custom_id;
 const invalid=await call(3,{custom_id:yes});assert.equal(invalid.data.flags,64);assert.equal(ctx.map.get('table').players[0].stack,before.players[0].stack);
});
test('private interactions acknowledge only; latest hand refresh travels encrypted then updates through the serialized alarm',async(t)=>{
 const original=fetch,requests=[];globalThis.fetch=async(url,opts)=>{const multipart=opts.body instanceof FormData;const body=JSON.parse(multipart?opts.body.get('payload_json'):opts.body||'{}');requests.push({url,body});return Response.json({id:url.split('/').at(-1),attachments:body.attachments?.map(a=>({...a,id:a.id===0?'555':a.id}))||[]});};t.after(()=>{globalThis.fetch=original;});
 const ctx=context(),table=new PokerTable(ctx,{BOT_TOKEN:'fake',DISCORD_APPLICATION_ID:'123'});let serial=0;
 const call=async(type,data,id='1',message={id:'999'})=>(await table.fetch(new Request('https://internal',{method:'POST',body:JSON.stringify({op:'interaction',interaction:{id:String(++serial),token:'private-credential-'+serial,type,data,guild_id:'3',channel_id:'2',member:{user:{id},permissions:'0'},message}})}))).json();
 const key=a=>`h:${ctx.map.get('table').epoch}:${ctx.map.get('table').version}:${a}`;
 await call(2,{name:'德州',options:[{name:'创建'}]});await call(3,{custom_id:key('join')},'4');await call(3,{custom_id:key('start')});
 await call(3,{custom_id:key('hand')});await ctx.storage.put('privateSyncAt',Date.now()-1);await table.alarm();requests.length=0;
 const old=key('p~1~call');const act=await call(3,{custom_id:old},'1',{id:'888',flags:64});assert.deepEqual(act,{type:6});
 const stale=await call(3,{custom_id:old},'1',{id:'888',flags:64});assert.deepEqual(stale,{type:6});assert.equal(requests.length,0);
 assert(!JSON.stringify([...ctx.map]).includes('private-credential-'));await ctx.storage.put('privateSyncAt',Date.now()-1);await table.alarm();
 const panel=requests.find(r=>r.url.includes('/webhooks/')&&r.body.components?.flatMap(row=>row.components).some(b=>b.custom_id?.includes(':p~1~')));assert(panel);assert(panel.body.content.includes('未执行'));assert(panel.body.embeds[0].fields[0].value.startsWith('1980 / 20'));
 assert(panel.body.components.flatMap(r=>r.components).every(b=>!b.custom_id||b.custom_id.includes(`:${ctx.map.get('table').version}:`)));
 const refresh=await call(3,{custom_id:key('p~1~hand')},'1',{id:'888',flags:64});assert.deepEqual(refresh,{type:6});
});


test('signed single-player slots open privately and settle once through the guild wallet, without a game table',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());const map=new Map(),names=[],deliveries=[];
 const storage={sql:{exec(q,...a){const s=db.prepare(q);if(s.columns().length)return {toArray:()=>s.all(...a)};s.run(...a);return {toArray:()=>[]};}},transactionSync(fn){db.exec('BEGIN');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}},get:async k=>map.get(k),put:async(k,v)=>map.set(k,v)};
 const service=new TavernService(storage);service._slots=new TavernSlots(service,()=>9);
 const keys=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']);
 const env={DISCORD_APPLICATION_ID:'123',DISCORD_PUBLIC_KEY:Buffer.from(await crypto.subtle.exportKey('raw',keys.publicKey)).toString('hex'),TABLES:{idFromName:n=>n,get:n=>{names.push(n);return {fetch:async(url,o)=>{assert.equal(n,'tavern:3');const p=JSON.parse(o.body);assert.equal(p.op,'tavern');return Response.json(await service.dispatch(p));}};}}};
 t.mock.method(globalThis,'fetch',async(url,o)=>{assert(url.includes('/webhooks/123/'));const data=o.body instanceof FormData?JSON.parse(o.body.get('payload_json')):JSON.parse(o.body);deliveries.push(data);return Response.json({});});
 const call=async(data)=>{const i={type:2,application_id:'123',id:crypto.randomUUID(),token:'transient-slots',guild_id:'3',channel_id:'2',member:{user:{id:'1'}},data:{name:'酒馆',options:[{name:'老虎机'}]},...data};const body=JSON.stringify(i),ts=String(Math.floor(Date.now()/1000)),sig=Buffer.from(await crypto.subtle.sign('Ed25519',keys.privateKey,new TextEncoder().encode(ts+body))).toString('hex');const ctx=context(),r=await worker.fetch(new Request('https://test/interactions',{method:'POST',body,headers:{'X-Signature-Ed25519':sig,'X-Signature-Timestamp':ts}}),env,ctx);await Promise.all(ctx.tasks);return r.json();};
 assert.deepEqual(await call(),{type:5,data:{flags:64}});
 const spin=deliveries.at(-1).components[0].components[0].custom_id;
 const click={type:3,message:{flags:64},data:{custom_id:spin}};
 assert.deepEqual(await call(click),{type:6});assert(deliveries.at(-1).content.includes('返还 1000'));
 await call(click);assert.equal(service.member('1').balance,1490);assert.equal(service.slots.view({guild:'3',id:'1',channel:'2'}).stats.plays,1);
 const calls=names.length,bad=await call({...click,member:{user:{id:'4'}}});assert.equal(bad.type,4);assert.equal(names.length,calls);
 assert(names.every(n=>n==='tavern:3'));assert(deliveries.every(d=>d.allowed_mentions.parse.length===0));
});

test('signed single-player auction opens privately and submits a modal bid once through the guild wallet, without a game table',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());const map=new Map(),names=[],deliveries=[];
 const storage={sql:{exec(q,...a){const s=db.prepare(q);if(s.columns().length)return {toArray:()=>s.all(...a)};s.run(...a);return {toArray:()=>[]};}},transactionSync(fn){db.exec('BEGIN');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}},get:async k=>map.get(k),put:async(k,v)=>map.set(k,v)};
 const service=new TavernService(storage);service._auction=new TavernAuction(service,n=>n===10000?0:n-1);
 const keys=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']);
 const env={DISCORD_APPLICATION_ID:'123',DISCORD_PUBLIC_KEY:Buffer.from(await crypto.subtle.exportKey('raw',keys.publicKey)).toString('hex'),TABLES:{idFromName:n=>n,get:n=>{names.push(n);return {fetch:async(url,o)=>{assert.equal(n,'tavern:3');const p=JSON.parse(o.body);assert.equal(p.op,'tavern');return Response.json(await service.dispatch(p));}};}}};
 t.mock.method(globalThis,'fetch',async(url,o)=>{assert(url.includes('/webhooks/123/'));const data=o.body instanceof FormData?JSON.parse(o.body.get('payload_json')):JSON.parse(o.body);deliveries.push(data);return Response.json({});});
 const call=async(data)=>{const i={type:2,application_id:'123',id:crypto.randomUUID(),token:'transient-auction',guild_id:'3',channel_id:'2',member:{user:{id:'1'}},data:{name:'酒馆',options:[{name:'仓库盲拍'}]},...data};const body=JSON.stringify(i),ts=String(Math.floor(Date.now()/1000)),sig=Buffer.from(await crypto.subtle.sign('Ed25519',keys.privateKey,new TextEncoder().encode(ts+body))).toString('hex');const ctx=context(),r=await worker.fetch(new Request('https://test/interactions',{method:'POST',body,headers:{'X-Signature-Ed25519':sig,'X-Signature-Timestamp':ts}}),env,ctx);await Promise.all(ctx.tasks);return r.json();};
 assert.deepEqual(await call(),{type:5,data:{flags:64}});
 const initial=deliveries.at(-1);assert(initial.components[0].components.every(c=>c.disabled));
 const exchangeEntry={type:3,message:{flags:64},data:{custom_id:'t:3:1:auctionExchange'}};
 assert.deepEqual(await call(exchangeEntry),{type:6});
 const buy=deliveries.at(-1).components[0].components[0].custom_id;
 const exchangeModal=await call({...exchangeEntry,data:{custom_id:buy}});assert.equal(exchangeModal.type,9);
 const convert={type:5,message:{flags:64},data:{custom_id:exchangeModal.data.custom_id,components:[{type:1,components:[{type:4,custom_id:'amount',value:'500'}]}]}};
 assert.deepEqual(await call(convert),{type:6});await call(convert);assert.equal(service.auctionCurrency.balance('1'),50000000);assert.equal(service.member('1').balance,0);
 assert(deliveries.at(-1).content.includes('没有重复扣款'));
 await call({...exchangeEntry,data:{custom_id:'t:3:1:auctionTier~small'}});
 const start=deliveries.at(-1).components[0].components[0].custom_id;
 const click={type:3,message:{flags:64},data:{custom_id:start}};
 assert.deepEqual(await call(click),{type:6});assert(deliveries.at(-1).content.includes('已暂存'+AUCTION_TIERS.small.budget.toLocaleString('en-US')+'竞拍币'));
 const session=service.auction.view({guild:'3',id:'1',channel:'2'}).session;
 const offer={...click,data:{custom_id:`t:3:1:auctionOffer~${session.token}~1`}};
 const modal=await call(offer);assert.equal(modal.type,9);
 const submit={...click,type:5,data:{custom_id:modal.data.custom_id,components:[{type:1,components:[{type:4,custom_id:'bid',value:'1000000'}]}]}};
 assert.deepEqual(await call(submit),{type:6});const after=service.auction.view({guild:'3',id:'1',channel:'2'});assert.equal(after.session.history.length,1);
 await call(submit);const walletAfter=service.auctionCurrency.balance('1');assert(walletAfter===after.balance||walletAfter===50_000_000-AUCTION_TIERS.small.fee);assert.equal(service.member('1').balance,0);assert.equal(service.auction.view({guild:'3',id:'1',channel:'2'}).session.history.length,1);
 await call({...click,data:{custom_id:`t:3:1:auctionLeave~${session.token}~${after.session.round}`}});
 await call({...click,data:{custom_id:`t:3:1:auctionReveal~${session.token}~0~all`}});
 service.sql.exec('UPDATE tavern_members SET balance=20000 WHERE id=?','1');
 await call(exchangeEntry);const topupModal=await call({...click,data:{custom_id:deliveries.at(-1).components[0].components[0].custom_id}});
 await call({...convert,data:{custom_id:topupModal.data.custom_id,components:[{type:1,components:[{type:4,custom_id:'amount',value:'20000'}]}]}});
 await call({...click,data:{custom_id:'t:3:1:auctionTier~collection'}});
 const highStart=deliveries.at(-1).components[0].components[0].custom_id;assert(highStart.endsWith('~collection~r'));
 await call({...click,data:{custom_id:highStart}});const high=service.auction.view({guild:'3',id:'1',channel:'2'}).session;
 assert.equal(high.budget,AUCTION_TIERS.collection.budget);assert.equal(high.fee,AUCTION_TIERS.collection.fee);
 const highModal=await call({...click,data:{custom_id:deliveries.at(-1).components[0].components.at(-1).custom_id}});
 assert.equal(highModal.data.components[0].components[0].max_length,String(AUCTION_TIERS.collection.budget).length);
 const highSubmit={...submit,data:{custom_id:highModal.data.custom_id,components:[{type:1,components:[{type:4,custom_id:'bid',value:String(AUCTION_TIERS.collection.budget)}]}]}};
 // Freeze a deterministic winning fixture so this path also covers retained assets and manual cashout.
 const inventoryState=JSON.parse(service.one('SELECT state FROM tavern_auctions WHERE token=?',high.token).state);inventoryState.committed=[0,0,0];service.sql.exec('UPDATE tavern_auctions SET state=? WHERE token=?',JSON.stringify(inventoryState),high.token);
 assert.deepEqual(await call(highSubmit),{type:6});const highBalance=service.auctionCurrency.balance('1');
 await call(highSubmit);assert.equal(service.auctionCurrency.balance('1'),highBalance);assert.equal(service.member('1').balance,0);
 const current=service.auction.view({guild:'3',id:'1',channel:'2'}).session;
 if(current.status==='active')await call({...click,data:{custom_id:`t:3:1:auctionLeave~${high.token}~${current.round}`}});
 assert(deliveries.at(-1).content.includes('开仓揭晓 0 / 8'));assert(!deliveries.at(-1).content.includes('本局净变化'));
 const settledBalance=service.auctionCurrency.balance('1'),revealClick={...click,data:{custom_id:deliveries.at(-1).components[0].components[0].custom_id}};
 assert.deepEqual(await call(revealClick),{type:6});await call(revealClick);
 assert.equal(service.auction.view({guild:'3',id:'1',channel:'2'}).session.reveal.count,1);
 await call({...click,data:{custom_id:`t:3:1:auctionReveal~${high.token}~1~all`}});
 assert(deliveries.at(-1).content.includes('本局盈亏（含藏品价值）'));assert.equal(service.auctionCurrency.balance('1'),settledBalance);
 const inventoryClick=custom_id=>call({...click,data:{custom_id}});
 await inventoryClick('t:3:1:auctionInventory~0');
 let collection=deliveries.at(-1);assert(collection.content.includes('个人藏品仓库'));assert(collection.components.length<=5);
 const selected=collection.components[0].components[0],selectId=selected.options[0].value;
 await call({...click,data:{custom_id:selected.custom_id,component_type:3,values:[selectId]}});
 await inventoryClick(deliveries.at(-1).components[1].components[1].custom_id);
 await inventoryClick(deliveries.at(-1).components[0].components[0].custom_id);
 assert(deliveries.at(-1).content.includes('已陈列 **1/6件**'));
 await inventoryClick('t:3:1:auctionInventory~0');
 await inventoryClick(deliveries.at(-1).components[1].components[2].custom_id);
 await call({...click,data:{custom_id:deliveries.at(-1).components[0].components[0].custom_id,component_type:3,values:['6']}});
 assert(deliveries.at(-1).content.includes('确认出售 7件'));const saleConfirm=deliveries.at(-1).components[0].components[0].custom_id;
 const beforeSale=service.auctionCurrency.balance('1');await inventoryClick(saleConfirm);
 const afterSale=service.auctionCurrency.balance('1');assert(afterSale>beforeSale);assert(deliveries.at(-1).content.includes('出售完成'));
 await inventoryClick(saleConfirm);assert.equal(service.auctionCurrency.balance('1'),afterSale);assert(deliveries.at(-1).content.includes('没有重复入账'));
 const retained=service.auction.inventory.view({guild:'3',id:'1',channel:'2'});assert.equal(retained.count,1);assert.equal(retained.displayed,1);

 // New regional large warehouses carry 18 items through the signed double-digit reveal path.
 service.auction.random=n=>n-1;
 await inventoryClick('t:3:1:auctionTier~collection');
 await inventoryClick(deliveries.at(-1).components[0].components[0].custom_id);
 const large=service.auction.view({guild:'3',id:'1',channel:'2'}).session;assert.equal(large.itemCount,18);assert.equal(large.board.rows,8);
 const largeState=JSON.parse(service.one('SELECT state FROM tavern_auctions WHERE token=?',large.token).state);largeState.committed=[0,0,0];service.sql.exec('UPDATE tavern_auctions SET state=? WHERE token=?',JSON.stringify(largeState),large.token);
 await inventoryClick(`t:3:1:auctionBid~${large.token}~1~1`);
 for(let step=0;step<17;step++)service.auction.reveal({guild:'3',id:'1',channel:'2',token:large.token,step,all:false});
 assert.deepEqual(await inventoryClick(`t:3:1:auctionReveal~${large.token}~17~next`),{type:6});assert(deliveries.at(-1).content.includes('18件藏品已存入'));
 const largeInventory=service.auction.inventory.view({guild:'3',id:'1',channel:'2'});assert.equal(largeInventory.count,19);assert.equal(largeInventory.displayed,1);
 const calls=names.length,bad=await call({...click,member:{user:{id:'4'}}});assert.equal(bad.type,4);assert.equal(names.length,calls);
 assert(names.every(n=>n==='tavern:3'));assert(deliveries.every(d=>d.allowed_mentions.parse.length===0));
});

test('auction item images and renderer atlas have bounded public asset routes with immutable caching',async()=>{
 const env={ASSETS:{async fetch(req){const path=new URL(req.url).pathname;return new Response(await readFile(new URL('./public'+path,import.meta.url)),{headers:{'Content-Type':path.endsWith('.bin')?'application/octet-stream':'image/png'}});}}};
 for(const path of ['/art/auction/tavern-5-3-v1.png','/art/auction/sprites-v1.bin','/art/auction/tavern-5-11-v2.png','/art/auction/tavern-5-11-v4.png','/art/auction/sprites-v2.bin','/art/auction/tavern-5-12-v3.png','/art/auction/sprites-v3.bin','/art/auction/tavern-5-53-v5.png','/art/auction/sprites-v4.bin']){
  const request=new Request('https://test'+path),r=await worker.fetch(request,env,context());assert.equal(r.status,200);
  const bytes=new Uint8Array(await r.arrayBuffer());assert.equal(bytes.length,Number(r.headers.get('Content-Length')));assert(bytes.length>1000);
  assert(r.headers.get('Cache-Control').includes('immutable'));const etag=r.headers.get('ETag');assert(etag);
  assert.equal((await worker.fetch(new Request(request,{headers:{'If-None-Match':etag}}),env,context())).status,304);
  assert.equal((await worker.fetch(new Request(request,{method:'HEAD'}),env,context())).status,200);
  assert.equal((await worker.fetch(new Request(request,{method:'POST'}),env,context())).status,405);
 }
 assert.equal((await worker.fetch(new Request('https://test/art/auction/fake.png'),env,context())).status,404);
});

test('signed red packet clicks route to guild wallet and acknowledge privately, bypassing active game tables',async t=>{
 const keys=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']);const ctx=context(),rpc=[],patches=[];
 const env={DISCORD_APPLICATION_ID:'99',DISCORD_PUBLIC_KEY:Buffer.from(await crypto.subtle.exportKey('raw',keys.publicKey)).toString('hex'),TABLES:{idFromName:n=>n,get:n=>({fetch:async(url,opts)=>{rpc.push({name:n,...JSON.parse(opts.body)});return Response.json({amount:123,repeated:false});}})}};
 t.mock.method(globalThis,'fetch',async(url,opts)=>{patches.push({url,body:JSON.parse(opts.body)});return Response.json({});});
 const i={type:3,application_id:'99',id:'100',token:'test',guild_id:'1',channel_id:'2',member:{user:{id:'10'}},message:{id:'456'},data:{custom_id:'rp:123'}};
 const body=JSON.stringify(i),ts=String(Math.floor(Date.now()/1000)),sig=Buffer.from(await crypto.subtle.sign('Ed25519',keys.privateKey,new TextEncoder().encode(ts+body))).toString('hex');
 const r=await worker.fetch(new Request('https://test/interactions',{method:'POST',body,headers:{'X-Signature-Ed25519':sig,'X-Signature-Timestamp':ts}}),env,ctx);
 assert.deepEqual(await r.json(),{type:5,data:{flags:64}});await Promise.all(ctx.tasks);assert.equal(rpc[0].name,'tavern:1');assert.equal(rpc[0].action,'claim');assert.match(patches[0].body.content,/123 酒馆币/);assert.deepEqual(patches[0].body.allowed_mentions,{parse:[]});
});

test('signed city commands acknowledge privately and use a separate city object without touching game tables',async()=>{
 const keys=await crypto.subtle.generateKey({name:'Ed25519'},true,['sign','verify']);
 const env={BOT_TOKEN:'test',DISCORD_APPLICATION_ID:'123',DISCORD_PUBLIC_KEY:Buffer.from(await crypto.subtle.exportKey('raw',keys.publicKey)).toString('hex')};
 const objects=new Map();env.TABLES={idFromName:n=>n,get:n=>{if(!objects.has(n)){const ctx=context();objects.set(n,{ctx,instance:new PokerTable(ctx,env)});}return {fetch:(url,init)=>objects.get(n).instance.fetch(new Request(url,init))};}};
 const i={application_id:'123',guild_id:'3',channel_id:'2',id:'100',token:'transient',type:2,member:{user:{id:'1'},permissions:'0',roles:[]},data:{name:'城市',options:[{name:'地图'}]}};
 const body=JSON.stringify(i),ts=String(Math.floor(Date.now()/1000)),sig=Buffer.from(await crypto.subtle.sign('Ed25519',keys.privateKey,new TextEncoder().encode(ts+body))).toString('hex');
 const old=globalThis.fetch,deliveries=[];globalThis.fetch=async(url,o)=>{deliveries.push(JSON.parse(o.body));return Response.json({});};
 try{const ctx=context();const r=await worker.fetch(new Request('https://test/interactions',{method:'POST',body,headers:{'X-Signature-Ed25519':sig,'X-Signature-Timestamp':ts}}),env,ctx);assert.deepEqual(await r.json(),{type:5,data:{flags:64}});await Promise.all(ctx.tasks);assert(objects.has('city:3'));assert(!objects.has('table:3:2'));assert.equal(deliveries[0].flags,64);assert.deepEqual(deliveries[0].allowed_mentions,{parse:[]});}
 finally{globalThis.fetch=old;}
});

test('signed /结婚 slash interaction completes publicly with its live PNG hall',async()=>{
 const keys=await crypto.subtle.generateKey({name:'Ed25519'},true,['sign','verify']);
 const env={BOT_TOKEN:'test-bot',DISCORD_APPLICATION_ID:'123456789012345678',DISCORD_PUBLIC_KEY:Buffer.from(await crypto.subtle.exportKey('raw',keys.publicKey)).toString('hex')};
 const groom='999000000000000002',bride='999000000000000003';
 const interaction={application_id:env.DISCORD_APPLICATION_ID,guild_id:'3',channel_id:'2',id:'marriage-interaction',token:'temporary-secret',type:2,member:{user:{id:'5'}},data:{name:'结婚',options:[{name:'新郎',type:6,value:groom},{name:'新娘',type:6,value:bride},{name:'婚礼类型',type:3,value:'western'}],resolved:{users:{[groom]:{username:'groom'},[bride]:{username:'bride'}},members:{[groom]:{nick:'新郎'},[bride]:{nick:'新娘'}}}}};
 const body=JSON.stringify(interaction),timestamp=String(Math.floor(Date.now()/1000));
 const signature=Buffer.from(await crypto.subtle.sign('Ed25519',keys.privateKey,new TextEncoder().encode(timestamp+body))).toString('hex');
 const deliveries=[],oldFetch=globalThis.fetch;globalThis.fetch=async(url,options)=>{deliveries.push({url:String(url),options});return new Response('{}',{status:200});};
 try{
  const ctx=context();
  const response=await worker.fetch(new Request('https://test/interactions',{method:'POST',body,headers:{'X-Signature-Ed25519':signature,'X-Signature-Timestamp':timestamp}}),env,ctx);
  assert.deepEqual(await response.json(),{type:5,data:{content:'礼堂正在布置，请稍候片刻。',allowed_mentions:{parse:[]}}});
  await Promise.all(ctx.tasks);
  assert.equal(deliveries.length,1);
  assert.equal(deliveries[0].url,'https://discord.com/api/v10/webhooks/123456789012345678/temporary-secret/messages/@original');
  assert.equal(deliveries[0].options.method,'PATCH');
  const form=deliveries[0].options.body,payload=JSON.parse(form.get('payload_json'));
  assert.equal(payload.embeds[0].image.url,'https://discord-holdem.aliceneko.workers.dev/art/wedding-western/v1.jpg');
  assert.equal(payload.embeds[0].title,'小酒馆 · 西式婚礼');
  assert.equal(payload.embeds[1].image.url,'attachment://wedding-hall.png');
  assert.match(payload.content,/<@999000000000000002>/);assert.match(payload.content,/<@999000000000000003>/);
  assert.ok(form.get('files[0]').size>1000);
 }finally{globalThis.fetch=oldFetch;}
});



test('persona-only deployment restarts stale gateway without deleting persistent state',async()=>{
 const ctx=context();let aborted=false;
 ctx.abort=()=>{aborted=true;throw Error('restart');};
 const host=new PokerTable(ctx,{GEMINI_API_BASE_URL:'https://current.invalid/v1',GEMINI_MODEL:'model',GEMINI_PERSONA:'旧称',GEMINI_PERSONA_CONT:'续段'});
 await ctx.storage.put('saved-history','preserve');
 const request=new Request('https://internal',{method:'POST',body:JSON.stringify({op:'gatewayEnsure',expectedChatConfig:{baseUrl:'https://current.invalid/v1',model:'model',persona:'红小豆续段'}})});
 await assert.rejects(host.dispatch(await request.json()),/restart/);assert.equal(aborted,true);
 assert.equal(await ctx.storage.get('saved-history'),'preserve');
});

test('signed slash drawing defers immediately and prepares in the durable object, deduplicating slow model work',async t=>{
 const keys=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']);
 const doCtx=context(),env={DISCORD_APPLICATION_ID:'123',DISCORD_PUBLIC_KEY:Buffer.from(await crypto.subtle.exportKey('raw',keys.publicKey)).toString('hex'),BOT_TOKEN:'bot-secret',NOVELAI_API_KEY:'image-secret',GEMINI_API_KEY:'text-secret',AI_REQUEST_LOG_ENABLED:'false'};
 const host=new PokerTable(doCtx,env),calls=[],patches=[];let modelCalls=0,release;
 const pending=new Promise(resolve=>{release=resolve;});
 env.TABLES={idFromName:n=>n,get:n=>({async fetch(url,o){assert.equal(n,NOVELAI_OBJECT);calls.push(JSON.parse(o.body));return host.fetch(new Request(url,o));}})};
 t.mock.method(globalThis,'fetch',async(url,o)=>{
  if(String(url).includes('generativelanguage')){modelCalls++;await pending;return Response.json({candidates:[{content:{parts:[{text:JSON.stringify({reply:'整理中。',image:{prompt:'a cat sitting beside a window, full body',evidence:'请画图'}})}]}}]});}
  assert.match(String(url),/webhooks\/123\/private-image-token\/messages\/@original$/);assert.equal(o.method,'PATCH');patches.push(JSON.parse(o.body));return Response.json({});
 });
 const i={type:2,application_id:'123',id:'989',token:'private-image-token',guild_id:'3',channel_id:'2',member:{user:{id:'1'}},data:{name:'ai',options:[{name:'生图',options:[{name:'绘制',options:[{name:'描述',value:'窗边坐着一只猫，全身'}]}]}]}};
 const body=JSON.stringify(i),ts=String(Math.floor(Date.now()/1000)),sig=Buffer.from(await crypto.subtle.sign('Ed25519',keys.privateKey,new TextEncoder().encode(ts+body))).toString('hex');
 const send=async()=>{const ctx=context();const response=await worker.fetch(new Request('https://test/interactions',{method:'POST',body,headers:{'X-Signature-Ed25519':sig,'X-Signature-Timestamp':ts}}),env,ctx);assert.deepEqual(await response.json(),{type:5,data:{flags:64}});await Promise.all(ctx.tasks);};
 await send();await new Promise(resolve=>setImmediate(resolve));assert.equal(modelCalls,1);assert.equal(patches.length,0);assert.equal(doCtx.tasks.length,1);
 await send();assert.equal(doCtx.tasks.length,1);assert.equal(modelCalls,1);
 release();await Promise.all(doCtx.tasks);
 const state=doCtx.map.get('novelaiState');assert.equal(state.queue.length,1);assert.match(state.queue[0].request.input,/, a cat sitting beside a window, full body, /);assert.equal(state.queue[0].user,'1');assert.equal(state.queue[0].channel,'2');assert.equal(state.queue[0].id,'989');
 assert.equal(patches.length,1);assert.equal(patches[0].flags,64);assert.deepEqual(patches[0].allowed_mentions,{parse:[]});assert.match(patches[0].content,/已加入生图队列/);assert(!doCtx.map.has('table'));assert(!JSON.stringify([...doCtx.map]).includes('private-image-token'));
 assert.deepEqual(calls.map(c=>c.op),['imageCommand','novelai','imageCommand','novelai']);
});
test('failed slash model preparation delivers a private error and never starts an image job',async t=>{
 const ctx=context(),env={DISCORD_APPLICATION_ID:'123',NOVELAI_API_KEY:'image-secret',GEMINI_API_KEY:'text-secret',AI_REQUEST_LOG_ENABLED:'false'},host=new PokerTable(ctx,env),patches=[];
 env.TABLES={idFromName:n=>n,get:()=>({fetch:(url,o)=>host.fetch(new Request(url,o))})};
 t.mock.method(globalThis,'fetch',async(url,o)=>{if(String(url).includes('generativelanguage'))return Response.json({error:'unavailable'}, {status:400});patches.push(JSON.parse(o.body));return Response.json({});});
 const i={type:2,id:'990',token:'transient',guild_id:'3',channel_id:'2',member:{user:{id:'1'}},data:{name:'ai',options:[{name:'生图',options:[{name:'绘制',options:[{name:'描述',value:'一只猫'}]}]}]}};
 const response=await host.fetch(new Request('https://internal',{method:'POST',body:JSON.stringify({op:'imageCommand',interaction:i})}));assert.deepEqual(await response.json(),{accepted:true});await Promise.all(ctx.tasks);
 assert.match(patches[0].content,/整理失败/);assert.equal(patches[0].flags,64);assert(!ctx.map.get('novelaiState'));assert(!JSON.stringify(patches).includes('text-secret'));
});

test('ordinary members can request a private V5 quota lookup without a model or generation call',async t=>{
 const keys=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']);
 const env={DISCORD_APPLICATION_ID:'123',DISCORD_PUBLIC_KEY:Buffer.from(await crypto.subtle.exportKey('raw',keys.publicKey)).toString('hex'),NOVELAI_API_KEY:'quota-key',DEVELOPER_DISCORD_USER_ID:'99'};
 const ctx=context(),calls=[];
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  calls.push({url,options});
  if(url.endsWith('/user/subscription'))return Response.json({tier:3,active:true,usage:{percent:120,purchasedPercent:10,timeUntilNextPercent:600},privateAccountField:'never display'});
  return Response.json({});
 });
 const i={application_id:'123',guild_id:'3',channel_id:'2',id:'100',token:'transient',type:2,member:{user:{id:'1'},permissions:'0'},data:{name:'ai',options:[{name:'生图',options:[{name:'额度'}]}]}};
 const body=JSON.stringify(i),ts=String(Math.floor(Date.now()/1000)),sig=Buffer.from(await crypto.subtle.sign('Ed25519',keys.privateKey,new TextEncoder().encode(ts+body))).toString('hex');
 const response=await worker.fetch(new Request('https://test/interactions',{method:'POST',body,headers:{'X-Signature-Ed25519':sig,'X-Signature-Timestamp':ts}}),env,ctx);
 assert.deepEqual(await response.json(),{type:5,data:{flags:64}});await Promise.all(ctx.tasks);
 assert.deepEqual(calls.map(c=>[c.url,c.options.method]),[['https://image.novelai.net/user/subscription','GET'],['https://discord.com/api/v10/webhooks/123/transient/messages/@original','PATCH']]);
 assert.equal(calls[0].options.redirect,'manual');
 const data=JSON.parse(calls[1].options.body);
 assert.equal(data.flags,64);assert.match(data.content,/剩余 120%/);assert.match(data.content,/额外额度 10%/);assert.match(data.content,/恢复 1% <t:\d+:R>/);assert.doesNotMatch(data.content,/never display|quota-key/);
});

test('signed chat retries acknowledge privately and only forward the original author to the gateway',async()=>{
 const keys=await crypto.subtle.generateKey({name:'Ed25519'},true,['sign','verify']),rpc=[];
 const env={DISCORD_APPLICATION_ID:'123',DISCORD_PUBLIC_KEY:Buffer.from(await crypto.subtle.exportKey('raw',keys.publicKey)).toString('hex'),
  TABLES:{idFromName:n=>n,get:n=>({fetch:async(url,o)=>{rpc.push([n,JSON.parse(o.body)]);return Response.json({queued:true});}})}};
 const send=async id=>{
  const i={type:3,application_id:'123',channel_id:'2',guild_id:'3',member:{user:{id}},
   message:{id:'456',author:{id:'123'},channel_id:'2',message_reference:{message_id:'455'}},
   data:{component_type:2,custom_id:'chat-retry:1:455:'+crypto.randomUUID()}};
  const body=JSON.stringify(i),ts=String(Math.floor(Date.now()/1000));
  const sig=Buffer.from(await crypto.subtle.sign('Ed25519',keys.privateKey,new TextEncoder().encode(ts+body))).toString('hex');
  const response=await worker.fetch(new Request('https://test/interactions',{method:'POST',body,headers:{'X-Signature-Ed25519':sig,'X-Signature-Timestamp':ts}}),env,context());
  const reply=await response.json();assert.equal(reply.type,4);assert.equal(reply.data.flags,64);return reply.data.content;
 };
 assert.match(await send('4'),/只有原消息/);assert.equal(rpc.length,0);
 assert.match(await send('1'),/已提交/);assert.equal(rpc.length,1);
 assert.equal(rpc[0][0],'system-discord-gateway');assert.equal(rpc[0][1].op,'chatRetry');assert.equal(rpc[0][1].request.source,'455');
});

test('novel Dot monitor route is disabled by default and authenticates before any other routes',async()=>{
 const url='https://test/internal/novel-monitor/v1';
 const keys=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
 const publicKey=Buffer.from(await crypto.subtle.exportKey('spki',keys.publicKey)).toString('base64url');
 const env={COMMUNITY_NOVEL_MONITOR_ENABLED:'1',COMMUNITY_NOVEL_MONITOR_PUBLIC_KEY:publicKey};
 const time=String(Date.now()),signature=Buffer.from(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},keys.privateKey,new TextEncoder().encode('novel-monitor-v1\nGET\n'+url+'\n'+time))).toString('base64url');
 const req=()=>new Request(url,{headers:{'X-Novel-Monitor-Time':time,'X-Novel-Monitor-Signature':signature}});
 const disabled=await worker.fetch(req(),{},context());assert.equal(disabled.status,404);
 const rejected=await worker.fetch(new Request(url),env,context());assert.equal(rejected.status,401);assert.equal(rejected.headers.get('Cache-Control'),'no-store');
 const authenticated=await worker.fetch(req(),env,context());assert.equal(authenticated.status,503);assert.deepEqual(await authenticated.json(),{error:'scope_unconfigured'});
});

test('signed Discord review callback promptly acknowledges slow D1 without exposing a draft before authorization',async t=>{
 const U='123456789012345678',G='987654321098765432',C='234567890123456789',APP='345678901234567890';
 const sqlite=new DatabaseSync(':memory:');let gate=null,queries=0;
 const db={prepare(sql){let args=[];return {bind(...a){args=a;return this},async first(){queries++;if(gate)await gate;return sqlite.prepare(sql).get(...args)||null},async all(){return {results:sqlite.prepare(sql).all(...args)}},async run(){return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}}}}},async batch(statements){sqlite.exec('BEGIN');try{const result=[];for(const stmt of statements)result.push(await stmt.run());sqlite.exec('COMMIT');return result}catch(e){sqlite.exec('ROLLBACK');throw e}}};
 await createNovel(db,G,'soyo');const job=await queueNovelChapter(db,G,'soyo');
 const raw=JSON.stringify({chapter:1,title:'私密长稿测试',body:'原稿测试。'.repeat(3000),canon:{summary:'测试',world:[],cast:[],threads:[]},preview:'下一章',reward_events:[],branch_options:['选项一测试','选项二测试','选项三测试']});
 sqlite.prepare("UPDATE ai_writing_jobs SET status='draft',draft=? WHERE id=?").run(raw,job.jobId);
 const keys=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']);
 const env={CHAT_DB:db,DISCORD_APPLICATION_ID:APP,DISCORD_PUBLIC_KEY:Buffer.from(await crypto.subtle.exportKey('raw',keys.publicKey)).toString('hex'),COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_TEST_GUILD_ID:G,DEVELOPER_DISCORD_USER_ID:U};
 const patched=[];t.mock.method(globalThis,'fetch',async(url,o)=>{assert.match(String(url),/^https:\/\/discord.com\/api\/v10\/webhooks\//);assert.equal(o.method,'PATCH');const payload=JSON.parse(o.body);patched.push(payload);const ids=(payload.components||[]).flatMap(r=>r.components.map(c=>c.custom_id).filter(Boolean));return new Set(ids).size===ids.length?Response.json({}):Response.json({code:50035,message:'Invalid Form Body: duplicate custom_id'},{status:400});});
 const pending=[];
 async function click(user=U,flags=64,slash=false){
  const i={id:'1',application_id:APP,channel_id:C,guild_id:G,token:'fixture-only',member:{user:{id:user}},type:slash?2:3,...(slash?{data:{name:'ai',options:[{name:'小说',options:[{name:'审稿'}]}]}}:{data:{custom_id:'novel-panel:'+U+':draft:1'},message:{flags}})};
  const ts=String(Math.floor(Date.now()/1000)),body=JSON.stringify(i),sig=Buffer.from(await crypto.subtle.sign('Ed25519',keys.privateKey,new TextEncoder().encode(ts+body))).toString('hex');
  const res=await worker.fetch(new Request('https://fixture.test/interactions',{method:'POST',body,headers:{'X-Signature-Ed25519':sig,'X-Signature-Timestamp':ts}}),env,{waitUntil(p){pending.push(p)}});
  assert.equal(res.status,200);return res.json();
 }
 queries=0;const fast=await click();assert.equal(fast.type,4);assert.match(fast.data.content,/正在读取原稿/);await Promise.all(pending);assert.equal(queries,1);assert.equal(patched.length,1,'Discord must accept controls without fallback');assert.match(patched[0].content,/原稿测试/);assert.ok(patched[0].components.length);pending.length=0;patched.length=0;
 let release;gate=new Promise(r=>{release=r});queries=0;let timer;
 try{
  const fallback=await Promise.race([click(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('review acknowledgement exceeded deadline reserve')),600);})]);
  assert.equal(fallback.type,4);assert.match(fallback.data.content,/正在读取原稿/);
  assert.equal(queries,1);assert.equal(patched.length,0);
 }finally{clearTimeout(timer);release();gate=null;}
 await Promise.all(pending);assert.equal(patched.length,1);assert.match(patched[0].content,/原稿测试/);assert.ok(patched[0].components.length);pending.length=0;patched.length=0;
 const slash=await click(U,0,true);assert.equal(slash.type,5);await Promise.all(pending);assert.equal(patched.length,1,'slash controls must not be rejected by Discord');assert.match(patched[0].content,/原稿测试/);assert.ok(patched[0].components.length);pending.length=0;patched.length=0;
 queries=0;const denied=await click(C,0);assert.equal(denied.type===4||denied.type===5,true);await Promise.all(pending);assert.equal(queries,0);
 assert.doesNotMatch(JSON.stringify(denied),/原稿测试/);
 sqlite.close();
});

test('signed Discord full manual-editor flow proceeds via actual Worker cron and never auto-publishes',async t=>{
 const U='123456789012345678',G='987654321098765432',C='234567890123456789',APP='345678901234567890';
 const sqlite=new DatabaseSync(':memory:');
 const db={prepare(sql){let args=[];return {bind(...a){args=a;return this},async first(){return sqlite.prepare(sql).get(...args)||null},async all(){return {results:sqlite.prepare(sql).all(...args)}},async run(){return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}}}}},async batch(statements){sqlite.exec('BEGIN');try{const result=[];for(const stmt of statements)result.push(await stmt.run());sqlite.exec('COMMIT');return result}catch(e){sqlite.exec('ROLLBACK');throw e}}};
 await createNovel(db,G,'soyo');
 const keys=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']);
 const env={CHAT_DB:db,DISCORD_APPLICATION_ID:APP,DISCORD_PUBLIC_KEY:Buffer.from(await crypto.subtle.exportKey('raw',keys.publicKey)).toString('hex'),COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_TEST_GUILD_ID:G,DEVELOPER_DISCORD_USER_ID:U,COMMUNITY_NOVEL_DAILY_ENABLED:'0',COMMUNITY_NOVEL_DAILY_PLAN_ENABLED:'0',COMMUNITY_NOVEL_AUTO_REVIEW_ENABLED:'0',GEMINI_WRITER_API_KEY:'fixture-key',GEMINI_WRITER_BASE_URL:'https://fixture-model.test',GEMINI_WRITER_MODEL:'writer',GEMINI_NOVEL_PLAN_MODEL:'planner',GEMINI_NOVEL_REVIEW_MODEL:'reviewer',TABLES:{idFromName:s=>s,get:()=>({fetch:async()=>Response.json({})})}};
 const plan=JSON.stringify({arc:'服主失踪',chapters:[{chapter:1,goal:'建立服主身份',beats:['群友困惑','进入虚构系统任务'],hook:'奖励悬念'}]});
 const raw=JSON.stringify({chapter:1,title:'失踪的服主',body:'苏幽璃的虚构任务开始。'.repeat(220),canon:{summary:'测试',world:[],cast:[],threads:[]},preview:'下一章',reward_events:[],branch_options:['选项一测试','选项二测试','选项三测试']});
 const review=JSON.stringify({verdict:'pass',checks:{continuity:true,characters:true,consent:true,decisions:true,prose:true,canon:true,preview:true},issues:[],risk_flags:[]});
 const calls=[],patched=[];
 t.mock.method(globalThis,'fetch',async(url,o)=>{
  if(String(url).startsWith('https://discord.com/api/v10/webhooks/')){assert.equal(o.method,'PATCH');const payload=JSON.parse(o.body);patched.push(payload);const ids=(payload.components||[]).flatMap(r=>r.components.map(c=>c.custom_id).filter(Boolean));return new Set(ids).size===ids.length?Response.json({}):Response.json({code:50035},{status:400});}
  assert.equal(String(url),'https://fixture-model.test/v1/chat/completions');const b=JSON.parse(o.body);calls.push(b);
  return Response.json({choices:[{message:{content:b.model==='planner'?plan:b.model==='writer'?raw:review},finish_reason:'stop'}]});
 });
 let pending=[];
 async function click(id,user=U){
  pending=[];patched.length=0;
  const i={id:'1',application_id:APP,channel_id:C,guild_id:G,token:'fixture-only',member:{user:{id:user}},type:3,data:{custom_id:id},message:{flags:64}};
  const ts=String(Math.floor(Date.now()/1000)),body=JSON.stringify(i),sig=Buffer.from(await crypto.subtle.sign('Ed25519',keys.privateKey,new TextEncoder().encode(ts+body))).toString('hex');
  const res=await worker.fetch(new Request('https://fixture.test/interactions',{method:'POST',body,headers:{'X-Signature-Ed25519':sig,'X-Signature-Timestamp':ts}}),env,{waitUntil(p){pending.push(p)}});
  assert.equal(res.status,200);assert.ok([4,5,6].includes((await res.json()).type));await Promise.all(pending);assert.equal(patched.length,1);return patched[0];
 }
 const first=await click('novel-panel:'+U+':manual_editor:0');
 const yes=first.components.flatMap(r=>r.components).find(b=>b.label==='确认');assert.ok(yes);
 assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM ai_writing_jobs').get().n,0);
 await click(yes.custom_id);assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM ai_writing_jobs').get().n,2);assert.equal(calls.length,0);
 for(let k=0;k<8;k++){pending=[];await worker.scheduled({},env,{waitUntil(p){pending.push(p)}});await Promise.all(pending);}
 assert.deepEqual(calls.map(c=>c.model),['planner','writer','reviewer']);
 assert.equal(sqlite.prepare("SELECT phase FROM community_novel_manual_edits").get().phase,'human');
 assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM community_novel_chapters').get().n,0);
 assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM community_novel_daily_runs').get().n,0);
 const draft=await click('novel-panel:'+U+':draft:1');
 const approve=draft.components.flatMap(r=>r.components).find(b=>b.label==='批准当前稿件');assert.ok(approve&&!approve.disabled);
 const confirmation=await click(approve.custom_id);const confirm=confirmation.components.flatMap(r=>r.components).find(b=>b.label==='确认');assert.ok(confirm);
 await click(confirm.custom_id);
 assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM community_novel_chapters').get().n,1);
 assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM community_novel_daily_runs').get().n,0);
 assert.equal(calls.length,3);sqlite.close();
});

// Manual editor adversarial tests use the same signed Worker loader as the tests above.
// No real network, environment credential, workspace path or generated fixture asset is used by these scenarios.
// Reproduce alternate scheduling interleavings with JITTER_SEED=1..5 and
// node --import=./test-static-assets.mjs --test --test-name-pattern='manual editor adversarial' worker.test.mjs
{
const U='123456789012345678',G='987654321098765432',C='234567890123456789',APP='345678901234567890',V='987654321123456789';
const pick=(p,label)=>{const b=(p.components||[]).flatMap(r=>r.components).find(b=>b.label===label);assert.ok(b,label+' missing');return b;};
const display=p=>[p?.content,...(p?.embeds||[]).flatMap(e=>[e.title,e.description,...(e.fields||[]).flatMap(f=>[f.name,f.value])])].filter(Boolean).join('\n');
const plan=(chapter=1)=>JSON.stringify({arc:'服主失踪',chapters:[{chapter,goal:'建立服主身份',beats:['群友困惑','进入虚构系统任务'],hook:'奖励悬念'}]});
const body='苏幽璃的虚构任务开始。'.repeat(220);
const manuscript=(chapter=1,text=body)=>JSON.stringify({chapter,title:'失踪的服主',body:text,canon:{summary:'测试',world:[],cast:[],threads:[]},preview:'下一章',reward_events:[],branch_options:['选项一测试','选项二测试','选项三测试']});
const checks={continuity:true,characters:true,consent:true,decisions:true,prose:true,canon:true,preview:true};
const review=(kind='pass')=>JSON.stringify(kind==='risk'?{verdict:'human',checks:{...checks,consent:false},issues:[],risk_flags:['需要人工检查演绎权限']}:{verdict:'pass',checks,issues:[],risk_flags:[]});
const response=(raw,finish_reason='stop')=>Response.json({choices:[{message:{content:raw},finish_reason}]});
const gate=t=>{
 let entered,release,timer;const at=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
 const bounded=Promise.race([at,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('model gate did not enter')),5000);timer.unref();})]);
 t.after(()=>{release();clearTimeout(timer);});
 return {entered,release,at:bounded,wait};
};

async function fixture(t){
 const sql=new DatabaseSync(':memory:'),scope=new AsyncLocalStorage();let chain=Promise.resolve(),serial=0;
 t.after(()=>{try{sql.close();}catch{}});
 // Serialize independent D1 operations and preserve transactions, while permitting JS await interleavings
 // across concurrent signed interactions and cron invocations.
 const op=fn=>{if(scope.getStore())return Promise.resolve(fn());const p=chain.then(async()=>{if(((++serial*17+Number(process.env.JITTER_SEED||0)*13)%7)<3)await new Promise(r=>setImmediate(r));return fn()});chain=p.catch(()=>{});return p;};
 const db={prepare(q){let a=[];return {bind(...x){a=x;return this;},first(){return op(()=>sql.prepare(q).get(...a)||null)},all(){return op(()=>({results:sql.prepare(q).all(...a)}))},run(){return op(()=>({meta:{changes:Number(sql.prepare(q).run(...a).changes)}}))}}},batch(stmts){return op(()=>scope.run(true,async()=>{sql.exec('BEGIN');try{const result=[];for(const stmt of stmts)result.push(await stmt.run());sql.exec('COMMIT');return result;}catch(e){sql.exec('ROLLBACK');throw e}}))}};
 await createNovel(db,G,'soyo');const keys=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']);
 const env={CHAT_DB:db,DISCORD_APPLICATION_ID:APP,DISCORD_PUBLIC_KEY:Buffer.from(await crypto.subtle.exportKey('raw',keys.publicKey)).toString('hex'),COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_TEST_GUILD_ID:G,DEVELOPER_DISCORD_USER_ID:U,COMMUNITY_NOVEL_DAILY_ENABLED:'0',COMMUNITY_NOVEL_DAILY_PLAN_ENABLED:'0',COMMUNITY_NOVEL_AUTO_REVIEW_ENABLED:'1',COMMUNITY_NOVEL_AUTO_APPROVE_ENABLED:'1',COMMUNITY_NOVEL_AUTO_REVISE_ENABLED:'1',COMMUNITY_NOVEL_AUTO_PUBLISH_ENABLED:'1',COMMUNITY_NOVEL_PUBLISH_ENABLED:'1',GEMINI_WRITER_API_KEY:'fixture-key',GEMINI_WRITER_BASE_URL:'https://fixture-model.test',GEMINI_WRITER_MODEL:'writer',GEMINI_NOVEL_PLAN_MODEL:'planner',GEMINI_NOVEL_REVIEW_MODEL:'reviewer',TABLES:{idFromName:s=>s,get:()=>({fetch:async()=>Response.json({})})}};
 let seq=0,handler=async(req)=>response(req.model==='planner'?plan():req.model==='writer'?manuscript():review());
 const patches=new Map(),calls=[],forbidden=[];
 t.mock.method(globalThis,'fetch',async(url,o)=>{
  const u=String(url);
  if(u.startsWith('https://discord.com/api/v10/webhooks/')){assert.equal(o.method,'PATCH');const payload=JSON.parse(o.body),token=u.match(/webhooks\/[^/]+\/([^/]+)/)?.[1];const ids=(payload.components||[]).flatMap(r=>r.components.map(c=>c.custom_id).filter(Boolean));assert.equal(ids.length,new Set(ids).size,'Discord duplicate control ID');assert.ok((payload.content||'').length<=2000);patches.set(token,payload);return Response.json({});}
  if(u==='https://fixture-model.test/v1/chat/completions'){const request=JSON.parse(o.body),brief=JSON.parse(request.messages.at(-1).content);calls.push({request,brief});return handler(request,brief,calls.length);}
  forbidden.push([u,o.method]);throw Error('forbidden endpoint '+u);
 });
 const cid=(action,arg='0')=>'novel-panel:'+U+':'+action+':'+arg;
 async function click(id,user=U){
  const token='fixture-'+(++seq),i={id:String(seq),application_id:APP,channel_id:C,guild_id:G,token,member:{user:{id:user}},type:3,data:{custom_id:id},message:{flags:64}};
  const ts=String(Math.floor(Date.now()/1000)),raw=JSON.stringify(i),sig=Buffer.from(await crypto.subtle.sign('Ed25519',keys.privateKey,new TextEncoder().encode(ts+raw))).toString('hex'),pending=[];
  const res=await worker.fetch(new Request('https://fixture.test/interactions',{method:'POST',body:raw,headers:{'X-Signature-Ed25519':sig,'X-Signature-Timestamp':ts}}),env,{waitUntil(p){pending.push(p)}});
  assert.equal(res.status,200);const ack=await res.json();assert.ok([4,5,6].includes(ack.type));await Promise.all(pending);return patches.get(token)||ack.data;
 }
 async function cron(){const pending=[];await worker.scheduled({},env,{waitUntil(p){pending.push(p)}});await Promise.all(pending);}
 async function active(){return readNovelDraft(db,G,'soyo')}
 async function state(){return readManualEditorStatus(env,G)}
 async function until(fn,max=25){for(let k=0;k<max;k++){if(await fn())return k;await cron()}throw Error('state never reached')}
 async function open(){return pick(await click(cid('manual_editor')),'确认').custom_id}
 async function start(){return click(await open())}
 const count=()=>sql.prepare('SELECT COUNT(*) AS n FROM ai_writing_jobs').get().n;
 const chapters=()=>listNovelChapters(db,G,'soyo');
 async function slashApprove(job){return handleNovelCommand(env,{type:2,guild_id:G,channel_id:C,member:{user:{id:U}},data:{options:[{name:'小说',options:[{name:'通过',options:[{name:'任务',value:job}]}]}]}})}
 return {sql,db,env,click,cron,active,state,until,cid,open,start,count,chapters,slashApprove,calls,forbidden,setHandler:h=>handler=h};
}

test('manual editor adversarial round A: simultaneous old confirmations and cron; gated plan, long writer, gated reviewer, exact manual approval',{timeout:20000},async t=>{
 const f=await fixture(t);const confirm=await f.open();assert.equal(f.count(),0);
 await Promise.all([f.click(confirm),f.click(confirm),f.click(confirm)]);assert.equal(f.count(),2);assert.equal(f.calls.length,0);
 const j=await f.active();assert.equal(j.status,'planning');
 const pGate=gate(t),rGate=gate(t);const long='相。'.repeat(9950)+'苏幽璃的选择。';assert.ok(long.length>19800&&long.length<=20000);
 f.setHandler(async(req)=>{if(req.model==='planner'){pGate.entered();await pGate.wait;return response(plan());}if(req.model==='writer')return response(manuscript(1,long));rGate.entered();await rGate.wait;return response(review());});
 const request=f.cron();await pGate.at;
 await Promise.all([f.cron(),f.cron(),f.click(confirm),f.click(f.cid('draft',1))]);
 assert.equal(f.calls.length,1);assert.equal((await f.active()).status,'planning');assert.equal(f.count(),2);assert.equal(await rejectNovelDraft(f.db,G,'soyo',j.jobId),false);
 pGate.release();await request;
 await f.until(async()=>((await f.state()).writerStatus==='draft'));assert.equal(f.calls.filter(x=>x.request.model==='writer').length,1);
 const writing=await f.active();assert.equal(writing.raw,manuscript(1,long));assert.match((await f.slashApprove(j.jobId)).data.content,/尚未结束/);
 // The reviewer sends full text, never just first page. Start several cron invocations while the request is held.
 await f.until(async()=>(await f.state()).reviewStatus==='queued');const reviewReq=f.cron();await rGate.at;await Promise.all([f.cron(),f.cron(),f.click(f.cid('manual_status')),f.click(f.cid('draft',2))]);
 assert.equal(f.calls.filter(x=>x.request.model==='reviewer').length,1);assert.equal(f.calls.find(x=>x.request.model==='reviewer').brief.candidate.body,long);
 const page=await f.click(f.cid('draft',1));assert.ok(pick(page,'批准当前稿件').disabled);
 rGate.release();await reviewReq;await f.until(async()=>(await f.state()).phase==='human');
 assert.equal((await f.chapters()).length,0);assert.equal(f.calls.length,3);assert.equal(f.forbidden.length,0);
 const a=pick(await f.click(f.cid('draft',1)),'批准当前稿件');const yes=pick(await f.click(a.custom_id),'确认');
 await Promise.all([f.click(yes.custom_id),f.click(yes.custom_id),f.cron()]);
 assert.equal((await f.chapters()).length,1);assert.equal(f.sql.prepare('SELECT body FROM community_novel_chapters').get().body,long);assert.equal(await f.active(),null);assert.equal(f.calls.length,3);assert.equal(f.forbidden.length,0);
 f.sql.close();
});

test('manual editor adversarial round B: upstream 503 vs unknown plan, no retries, exact signed rejection and stale confirmation cannot create next task',{timeout:20000},async t=>{
 const f=await fixture(t);let requestMode='503';f.setHandler(async()=>{if(requestMode==='unknown')throw Error('simulated network uncertainty');return new Response('unavailable',{status:503});});
 for(const mode of ['503','unknown']){
  requestMode=mode;const prior=f.count(),calls=f.calls.length,confirm=await f.open();
  await f.click(confirm);await Promise.all([f.cron(),f.cron(),f.cron()]);
  await f.until(async()=>(await f.state()).phase==='failed');
  const job=await f.active(),expected=mode==='503'?'blocked':'unknown';assert.equal(job.status,expected);assert.match(job.error,mode==='503'?/http_503/:/unknown/);
  await Promise.all([f.cron(),f.cron(),f.click(confirm)]);assert.equal(f.calls.length,calls+1);assert.equal(f.count(),prior+2);
  const old=pick(await f.click(f.cid('draft',1)),'退回失败任务'),yes=pick(await f.click(old.custom_id),'确认');await f.click(yes.custom_id);
  assert.equal(await f.active(),null);await f.click(confirm);await f.click(yes.custom_id);assert.equal(f.count(),prior+2);assert.equal(f.calls.length,calls+1);
 }
 assert.equal(f.forbidden.length,0);f.sql.close();
});

test('manual editor adversarial round C: review request in flight, reject exact old source and start new workflow, stale response cannot affect new manuscript',{timeout:20000},async t=>{
 const f=await fixture(t);let oldReviewGate=gate(t),oldReviewStarted=false;
 f.setHandler(async req=>{if(req.model==='planner')return response(plan());if(req.model==='writer')return response(manuscript());if(!oldReviewStarted){oldReviewStarted=true;oldReviewGate.entered();await oldReviewGate.wait;return response(review('risk'));}return new Response('',{status:503});});
 await f.start();await f.until(async()=>!!(await f.state()).reviewStatus);
 const source=(await f.active()).jobId;const inflight=f.cron();await oldReviewGate.at;
 const reviewState=await readEditorialStatus(f.db,G,'soyo',source);assert.equal(reviewState.status,'requesting');
 const pending=await f.click(f.cid('draft',1));assert.ok(pick(pending,'批准当前稿件').disabled);
 const oldReject=pick(await f.click(pick(pending,'退回').custom_id),'确认');await f.click(oldReject.custom_id);assert.equal(await f.active(),null);
 await f.start();const next=(await f.active()).jobId;assert.notEqual(next,source);assert.equal((await f.active()).status,'planning');
 oldReviewGate.release();await inflight;
 assert.equal((await readEditorialStatus(f.db,G,'soyo',source)).report.verdict,'human');assert.equal((await f.active()).jobId,next);
 await f.until(async()=>(await f.state()).phase==='human');
 assert.match((await f.state()).reason,/http_503/);assert.equal((await f.active()).raw,manuscript());assert.equal((await f.chapters()).length,0);
 const blocked=await f.slashApprove(next);assert.match(blocked.data.content,/必须从「审稿」按钮/);
 const draft=await f.click(f.cid('draft',1)),approve=pick(draft,'批准当前稿件');
 const warning=await f.click(approve.custom_id),override=pick(warning,'确认');assert.match(display(warning),/人工决定/);
 assert.equal(override.custom_id.includes(':approve_override_yes:'),true);
 await f.click(approve.custom_id.replace(':approve:',':approve_yes:'));assert.equal((await f.chapters()).length,0);
 // Reject this draft, proving the warned confirmation cannot transfer to another task.
 const nextReject=pick(await f.click(pick(draft,'退回').custom_id),'确认');await f.click(nextReject.custom_id);assert.equal(await f.active(),null);
 await f.start();const third=(await f.active()).jobId;assert.notEqual(third,next);
 await f.click(override.custom_id);await f.click(oldReject.custom_id);assert.equal((await f.active()).jobId,third);assert.equal((await f.chapters()).length,0);
 assert.equal(f.forbidden.length,0);f.sql.close();
});

test('manual editor adversarial round D: legacy completed manuscript and active daily batch do not get adopted; ordinary approval still works',{timeout:20000},async t=>{
 const f=await fixture(t);const old=await f.open();
 const j=await queueNovelChapter(f.db,G,'soyo');f.sql.prepare("UPDATE ai_writing_jobs SET status='draft',draft=? WHERE id=?").run(manuscript(),j.jobId);
 await f.click(old);await f.click(f.cid('manual_editor'));await f.cron();assert.equal((await f.active()).jobId,j.jobId);assert.equal((await f.active()).raw,manuscript());assert.equal(f.calls.length,0);
 const main=await f.click(f.cid('draft',1)),ok=pick(await f.click(pick(main,'批准当前稿件').custom_id),'确认');await f.click(ok.custom_id);
 assert.equal((await f.chapters()).length,1);const newer=await f.open();
 f.sql.prepare("INSERT INTO community_novel_daily_runs(guild_id,novel_id,day,start_chapter,target_chapter,publish_at,created_at,status) VALUES(?,?,?,?,?,?,?,'active')").run(G,'soyo','2027-01-01',1,3,Date.now(),Date.now());
 const rejected=await f.click(newer);assert.match(display(rejected),/状态|已有任务|批次/);assert.equal(await f.active(),null);assert.equal(f.count(),1);
 assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM community_novel_manual_edits').get().n,0);assert.equal(f.calls.length,0);assert.equal(f.forbidden.length,0);f.sql.close();
});

test('manual editor adversarial round E: confirmed NPC revoked during plan request and during writer request, never approve old authorization',{timeout:20000},async t=>{
 const f=await fixture(t);
 let card=await applyNpc(f.db,G,'soyo',V,{alias:'授权群友',personality:'谨慎',voice:'直率',role:'协作者'});await confirmNpc(f.db,G,'soyo',V,card.revision);
 const p=gate(t);f.setHandler(async req=>{assert.equal(req.model,'planner');p.entered();await p.wait;return response(plan());});
 await f.start();const pending=f.cron();await p.at;await withdrawNpc(f.db,G,'soyo',V);
 await Promise.all([f.cron(),f.cron()]);p.release();await pending;await f.until(async()=>(await f.state()).phase==='failed');
 assert.match((await f.active()).error,/novel_cast_changed/);assert.equal(f.calls.length,1);
 const old=(await f.active()).jobId;await rejectNovelDraft(f.db,G,'soyo',old);
 card=await applyNpc(f.db,G,'soyo',V,{alias:'授权群友',personality:'谨慎',voice:'直率',role:'协作者'});await confirmNpc(f.db,G,'soyo',V,card.revision);
 const w=gate(t);f.setHandler(async req=>{if(req.model==='planner')return response(plan());assert.equal(req.model,'writer');w.entered();await w.wait;return response(manuscript());});
 await f.start();await runWritingJob(f.env);await runManualEditorTick(f.env);assert.equal((await f.active()).status,'queued');const request=f.cron();await w.at;await withdrawNpc(f.db,G,'soyo',V);w.release();await request;await f.until(async()=>(await f.state()).phase==='human');
 const j=await f.active();assert.equal((await f.state()).reason,'novel_cast_changed');assert.equal(j.status,'draft');assert.ok(pick(await f.click(f.cid('draft',1)),'批准当前稿件').disabled);
 await assert.rejects(approveNovelChapter(f.db,G,'soyo',j.jobId,j.raw,{manualOverrideReason:'novel_cast_changed'}),/novel_cast_changed/);assert.equal((await f.chapters()).length,0);assert.equal(f.calls.length,3);assert.equal(f.forbidden.length,0);f.sql.close();
});

for(const role of ['writer','reviewer'])for(const mode of ['503','unknown']){
 test('manual editor adversarial round F: '+role+' '+mode+' terminal outcome, concurrent cron no repeated requests and explicit human decision',{timeout:20000},async t=>{
  const f=await fixture(t);f.setHandler(async req=>{
   if(req.model===role){if(mode==='unknown')throw Error('simulated unknown network result');return new Response('unavailable',{status:503});}
   return response(req.model==='planner'?plan():req.model==='writer'?manuscript():review());
  });
  const confirm=await f.open();await f.click(confirm);
  await f.until(async()=>role==='writer'?['blocked','unknown'].includes((await f.active()).status):(await f.state()).phase==='human');
  await Promise.all([f.cron(),f.cron(),f.cron(),f.click(confirm)]);
  assert.equal(f.calls.filter(c=>c.request.model===role).length,1);const j=await f.active();
  if(role==='writer'){
   assert.equal(j.status,mode==='503'?'blocked':'unknown');assert.match(j.error,mode==='503'?/http_503/:/unknown/);assert.equal(j.raw,'');
   const reject=pick(await f.click(f.cid('draft',1)),'退回失败任务');await f.click(pick(await f.click(reject.custom_id),'确认').custom_id);assert.equal(await f.active(),null);assert.equal((await f.chapters()).length,0);
  }else{
   assert.equal(j.status,'draft');assert.equal(j.raw,manuscript());assert.match((await f.state()).reason,mode==='503'?/http_503/:/unknown/);
   assert.equal((await f.chapters()).length,0);
   assert.match((await f.slashApprove(j.jobId)).data.content,/必须从「审稿」按钮/);
   const p=await f.click(f.cid('draft',1)),approve=pick(p,'批准当前稿件');await f.click(approve.custom_id.replace(':approve:',':approve_yes:'));assert.equal((await f.chapters()).length,0);
   const warning=await f.click(approve.custom_id);assert.match(display(warning),/人工决定/);
   await f.click(pick(warning,'确认').custom_id);assert.equal((await f.chapters()).length,1);assert.equal(await f.active(),null);
  }
  await f.click(confirm);await f.cron();assert.equal(f.calls.filter(c=>c.request.model===role).length,1);assert.equal(f.forbidden.length,0);f.sql.close();
 });
}

}
