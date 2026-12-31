import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {styleNovelSurface} from './community-novel-appearance.mjs';
import {listReaderArchive,listReaderArchivePreviews,readReaderArchive} from './community-novel-reader-archive.mjs';
import {isReaderArchiveAction,isReaderArchiveInteraction,renderReaderArchivePanel,
 readerArchiveModalResponse,handleReaderArchiveInteraction} from './community-novel-reader-archive-panel.mjs';

const G='987654321098765432',F='234567890123456789',E='123456789012345678',R='123456789012345679';
const thread='345678901234567890',message='456789012345678901';
const quote=n=>'苏幽璃迈出第 '+n+' 步，系统任务还在继续。🪄';
function setup(){
 const sqlite=new DatabaseSync(':memory:'),log=[];
 sqlite.exec('PRAGMA temp_store=MEMORY');
 sqlite.exec("CREATE TABLE community_novel_chapters(guild_id TEXT,novel_id TEXT,chapter_no INTEGER,job_id TEXT,title TEXT,body TEXT,PRIMARY KEY(guild_id,novel_id,chapter_no)); CREATE TABLE community_novel_publications(guild_id TEXT,novel_id TEXT,chapter_no INTEGER,forum_id TEXT,status TEXT,thread_id TEXT,message_id TEXT,updated_at INTEGER,PRIMARY KEY(guild_id,novel_id,chapter_no));");
 const db={prepare(sql){log.push(sql);let args=[];return {bind(...a){args=a;return this;},async first(){return sqlite.prepare(sql).get(...args)||null;},async all(){return {results:sqlite.prepare(sql).all(...args)};},async run(){return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}};}};},async batch(statements){sqlite.exec('BEGIN');try{const result=[];for(const stmt of statements)result.push(await stmt.run());sqlite.exec('COMMIT');return result;}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
 const env={CHAT_DB:db,COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_PARTICIPATION_ENABLED:'1',
  COMMUNITY_NOVEL_TEST_GUILD_ID:G,COMMUNITY_NOVEL_FORUM_ID:F,DEVELOPER_DISCORD_USER_ID:E};
 const i=(user=R,type=3,other={})=>({type,guild_id:G,channel_id:F,member:{user:{id:user}},...other});
 function add(n,{status='published',body='第一句。'+quote(n)+'。末句。',title='第'+n+'章'}={}){
  sqlite.prepare('INSERT INTO community_novel_chapters VALUES(?,?,?,?,?,?)').run(G,'soyo',n,'job-'+n,title,body);
  sqlite.prepare('INSERT INTO community_novel_publications VALUES(?,?,?,?,?,?,?,?)').run(G,'soyo',n,F,status,thread,message,n+100);
 }
 const custom=(user,action,arg='0')=>'novel-panel:'+user+':'+action+':'+arg;
 const raw=(p,user=R,type=3,extra={})=>handleReaderArchiveInteraction(env,i(user,type,{data:{custom_id:p,...extra}}));
 const go=(user,action,arg='0')=>raw(custom(user,action,arg),user);
 const click=(panel,text,user=R)=>raw(find(panel,text).custom_id,user);
 const submit=(modal,fields,user=E)=>raw(modal.data.custom_id,user,5,{components:Object.entries(fields).map(([k,v])=>({type:1,components:[{type:4,custom_id:k,value:v}]}))});
 return {sqlite,db,log,env,i,add,custom,raw,go,click,submit};
}
const controls=p=>p.components.flatMap(r=>r.components);
function find(p,label){const b=controls(p).find(x=>x.label===label);assert.ok(b,label);return b;}
function menu(p){const s=controls(p).find(x=>x.type===3);assert.ok(s);return s;}
function validate(p){
 const styled=styleNovelSurface(p,{action:'arc_home'});assert.equal(p.flags,64);assert.deepEqual(p.allowed_mentions,{parse:[]});
 assert.ok(p.content.length<=1950&&styled.embeds[0].description.length<=4096);
 assert.ok(p.components.length<=5);const cs=controls(styled);
 assert.ok(styled.components.every(r=>r.components.length>=1&&r.components.length<=5));
 const ids=cs.map(c=>c.custom_id).filter(Boolean);
 assert.ok(ids.every(id=>id.length<=100));assert.equal(ids.length,new Set(ids).size);
 for(const c of cs){
  if(c.label)assert.ok(c.label.length<=80);
  if(c.type===3){assert.ok(c.options.length<=25&&c.options.length>0);assert.ok(c.options.every(o=>o.value.length<=100&&o.label.length<=100&&o.description.length<=100));}
  if(c.style===5)assert.equal(c.url,'https://discord.com/channels/'+G+'/'+thread);
 }
 return p;
}
function validateModal(m){
 assert.equal(m.type,9);assert.ok(m.data.custom_id.length<=100&&m.data.title.length<=45&&m.data.components.length<=5);
 const cs=controls(m.data);assert.ok(cs.every(c=>c.type===4&&c.custom_id.length<=100&&c.label.length<=45&&c.max_length<=4000));
}
test('reader home, editor management and modal are correctly gated; readers cannot invoke edits',async()=>{
 const {env,i,custom,go,raw,log}=setup();
 assert.equal(isReaderArchiveAction('arc_home'),true);
 assert.equal(isReaderArchiveInteraction(i(R,3,{data:{custom_id:custom(R,'arc_home')}})),true);
 assert.equal(isReaderArchiveInteraction(i(R,3,{data:{custom_id:custom(R,'editor')}})),false);
 const h=validate(await renderReaderArchivePanel(env,i(),'arc_home'));assert.match(h.content,/编辑精选/);
 assert.equal(controls(h).some(c=>c.label==='精选档案管理'),false);
 const readerManage=await go(R,'arc_manage');assert.match(readerManage.content,/没有相应权限/);
 assert.match((await raw(custom(E,'arc_home'),R)).content,/没有相应权限/);
 assert.match((await handleReaderArchiveInteraction(env,i(R,3,{guild_id:'987654321098765431',data:{custom_id:custom(R,'arc_home')}}))).content,/没有相应权限/);
 assert.match((await handleReaderArchiveInteraction(env,i(R,3,{channel_id:'234567890123456780',data:{custom_id:custom(R,'arc_home')}}))).content,/没有相应权限/);
 assert.equal(readerArchiveModalResponse(env,i(R,3,{data:{custom_id:custom(R,'arc_form_h')}})),null);
 const ed=validate(await go(E,'arc_manage'));assert.ok(find(ed,'选择名场面'));
 const m=readerArchiveModalResponse(env,i(E,3,{data:{custom_id:custom(E,'arc_form_h')}}));validateModal(m);
 assert.equal(log.length,0);
 const forged=await raw(m.data.custom_id,E,3,{components:[{components:[{type:4,custom_id:'chapter',value:'1'},{type:4,custom_id:'quote',value:quote(1)}]}]});
 assert.match(forged.content,/没有相应权限/);assert.equal(log.length,0);
});
test('private highlight modal, explicit preview then approval, public list/select/original link and hide confirmation',async()=>{
 const {env,i,add,go,click,raw,custom,submit,log,sqlite}=setup();add(1);
 const mod=readerArchiveModalResponse(env,i(E,3,{data:{custom_id:custom(E,'arc_form_h')}}));validateModal(mod);
 const p=validate(await submit(mod,{chapter:'1',quote:quote(1)}));assert.match(p.content,/私密预览/);
 const id=find(p,'批准精选').custom_id.split(':').at(-1);assert.match(id,/^a-[a-f0-9]{32}$/);
 assert.equal(find(p,'批准精选').disabled,false);
 assert.equal((await listReaderArchive(env,i())).total,0);
 assert.equal((await listReaderArchivePreviews(env,i(E))).total,1);
 assert.match((await raw(custom(R,'arc_preview',id+'_1'),R)).content,/没有相应权限/);
 const pending=validate(await go(E,'arc_pending',1));assert.equal(menu(pending).options[0].value,id);
 const resumed=validate(await raw(menu(pending).custom_id,E,3,{values:[id]}));assert.match(resumed.content,/私密预览/);
 const conf=validate(await click(p,'批准精选',E));assert.match(conf.content,/逐页审阅全部原文/);
 const retained=validate(await click(conf,'暂不批准',E));assert.match(retained.content,/私密预览/);
 assert.equal(sqlite.prepare('SELECT state FROM community_novel_reader_archive WHERE archive_id=?').get(id).state,'preview');
 assert.equal((await listReaderArchivePreviews(env,i(E))).total,1);
 const reconfirm=validate(await click(retained,'批准精选',E));assert.equal(find(reconfirm,'确认批准').custom_id,find(conf,'确认批准').custom_id);
 assert.equal((await listReaderArchive(env,i())).total,0);
 assert.match((await raw(find(conf,'确认批准').custom_id,E,5)).content,/没有相应权限/);
 const approved=validate(await click(conf,'确认批准',E));assert.match(approved.content,/已批准/);
 assert.equal((await listReaderArchivePreviews(env,i(E))).total,0);
 assert.equal((await listReaderArchive(env,i())).total,1);
 log.length=0;
 const list=validate(await go(R,'arc_list_h',1));assert.equal(menu(list).options[0].value,id);
 const d=validate(await raw(menu(list).custom_id,R,3,{values:[id]}));assert.match(d.content,/苏幽璃迈出第 1 步/);
 assert.ok(controls(d).some(c=>c.style===5));
 assert.equal(controls(d).some(c=>c.label==='隐藏精选'),false);
 assert.ok(log.every(q=>q.startsWith('SELECT')));
 assert.match((await raw(custom(R,'arc_hide',id),R)).content,/没有相应权限/);
 const de=validate(await go(E,'arc_detail',id+'_1'));const hide=validate(await click(de,'隐藏精选',E));
 assert.match(hide.content,/不会修改小说正文/);assert.equal((await listReaderArchive(env,i())).total,1);
 const hidden=validate(await click(hide,'确认隐藏',E));assert.match(hidden.content,/已隐藏/);
 assert.equal((await listReaderArchive(env,i())).total,0);
 assert.equal((await readReaderArchive(env,i(),id)),null);
 assert.match((await click(conf,'确认批准',E)).content,/审批失败/);
 assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM community_novel_chapters').get().n,1);
});
test('recap form, paging encourages review of every excerpt; revoked source suppresses entire preview and stale confirmation',async()=>{
 const {env,i,add,custom,submit,click,go,sqlite}=setup();for(let n=1;n<=4;n++)add(n);
 const modal=readerArchiveModalResponse(env,i(E,3,{data:{custom_id:custom(E,'arc_form_r')}}));validateModal(modal);
 let p=validate(await submit(modal,{selections:[1,2,3,4].map(n=>n+'|'+quote(n)).join('\n')}));
 assert.match(p.content,/第 1 \/ 4 段/);assert.equal(find(p,'批准精选').disabled,true);
 for(let n=2;n<=4;n++){p=validate(await click(p,'下一页',E));assert.match(p.content,new RegExp('第 '+n+' / 4 段'));assert.equal(find(p,'批准精选').disabled,n!==4);}
 const id=find(p,'批准精选').custom_id.split(':').at(-1),conf=validate(await click(p,'批准精选',E));
 sqlite.prepare("UPDATE community_novel_publications SET status='withdrawn' WHERE chapter_no=1").run();
 assert.match((await click(conf,'确认批准',E)).content,/审批失败/);
 assert.match((await go(E,'arc_preview',id+'_4')).content,/失效/);
 assert.equal((await listReaderArchive(env,i())).total,0);
});
test('unpublished/noncontiguous/inexact selection and forged actor/duplicate field fail without staging',async()=>{
 const {env,i,add,custom,submit,raw,go,sqlite}=setup();add(1);add(2,{status:'sending'});add(3);
 const h=readerArchiveModalResponse(env,i(E,3,{data:{custom_id:custom(E,'arc_form_h')}}));
 const r=readerArchiveModalResponse(env,i(E,3,{data:{custom_id:custom(E,'arc_form_r')}}));
 assert.match((await submit(h,{chapter:'2',quote:quote(2)})).content,/已公开/);
 assert.match((await submit(h,{chapter:'1',quote:'并非真实正文内的这句原文'})).content,/逐字复制/);
 assert.match((await submit(r,{selections:'1|'+quote(1)+'\n3|'+quote(3)})).content,/连续章号/);
 assert.match((await submit(r,{selections:'1|'+quote(1)+'\n2|'+quote(2)})).content,/已公开/);
 assert.match((await submit(h,{chapter:'1',quote:quote(1)},R)).content,/没有相应权限/);
 assert.match((await raw(h.data.custom_id,E,5,{components:[{components:[{type:4,custom_id:'chapter',value:'1'},{type:4,custom_id:'chapter',value:'2'}]}]})).content,/输入格式/);
 assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name='community_novel_reader_archive'").get().n,0);
 assert.match((await go(R,'arc_detail','bad_1')).content,/失效/);
});
test('native limits, safe links/mentions, distinct pagination, and two-page archive list',async()=>{
 const {env,i,add,custom,submit,click,go,raw}=setup();
 const modal=readerArchiveModalResponse(env,i(E,3,{data:{custom_id:custom(E,'arc_form_h')}}));
 for(let n=1;n<=6;n++){
  const q=n===6?'**原文** <@123456789012345678> https://example.test '+''.padEnd(260,'*'):quote(n);
  add(n,{title:n===6?'*'.repeat(160):'第'+n+'章',body:q});
  const p=validate(await submit(modal,{chapter:String(n),quote:q}));
  const c=validate(await click(p,'批准精选',E));await click(c,'确认批准',E);
 }
 const list=validate(await go(R,'arc_list_h',1));assert.equal(menu(list).options.length,5);
 assert.equal(find(list,'上一页').disabled,true);assert.equal(find(list,'下一页').disabled,false);
 const id=menu(list).options[0].value,d=validate(await raw(menu(list).custom_id,R,3,{values:[id]}));
 assert.doesNotMatch(d.content,/<@123456789012345678>/);
 assert.doesNotMatch(d.content,/https:\/\/example.test/);
 assert.match(d.content,/@\u200b123456789012345678/);
 const next=validate(await click(list,'下一页'));assert.equal(menu(next).options.length,1);assert.equal(find(next,'下一页').disabled,true);
});

test('adversarial forged owner/action/form/id/guild payloads remain inert and do not initialize archive',async()=>{
 const {env,i,custom,raw,log,sqlite}=setup();
 let seed=812113;const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed;};
 const actions=['arc_home','arc_manage','arc_preview','arc_approve_yes','arc_hide_yes','arc_submit_h','arc_submit_r','arc_pick_preview','arc_page_indicator'];
 for(let j=0;j<180;j++){
  const action=actions[random()%actions.length],arg=j%2===0?'a-'+'a'.repeat(32)+'_1':'z'.repeat(49+(random()%20));
  const owner=j%3===0?E:'123456789012345680',user=j%3===0?R:E; // never the bound owner
  const p=await raw(custom(owner,action,arg),user,j%5===0?5:3,{values:['a-'+'a'.repeat(32)],components:[]});
  assert.match(p.content,/没有相应权限/);assert.equal(p.components.length,0);
 }
 const malformed=[
  {custom_id:custom(E,'arc_submit_h')}, {custom_id:custom(E,'arc_submit_h'),components:{}},
  {custom_id:custom(E,'arc_submit_h'),components:[{components:[{type:4,custom_id:'__proto__',value:'x'}]}]},
  {custom_id:custom(E,'arc_submit_h'),components:[{components:[{type:4,custom_id:'chapter',value:'1'},{type:4,custom_id:'quote',value:'*'.repeat(321)}]}]},
  {custom_id:custom(E,'arc_submit_r'),components:[{components:[{type:4,custom_id:'selections',value:'x'.repeat(4001)}]}]}
 ];
 for(const data of malformed){const result=await handleReaderArchiveInteraction(env,i(E,5,{data}));assert.match(result.content,/输入格式|原句|操作未完成/);}
 const foreign=await handleReaderArchiveInteraction({...env,COMMUNITY_NOVEL_TEST_GUILD_ID:'987654321098765431'},i(E,3,{guild_id:G,data:{custom_id:custom(E,'arc_manage')}}));
 assert.match(foreign.content,/没有相应权限/);
 assert.equal(log.length,0);assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'community_novel_%archive%'").get().n,0);
});
test('maximum 4000-character recap modal and 20-digit owner, 30 consecutive chapters and every pagination ID',async()=>{
 const {env,i,add,custom,submit,click,go}=setup(),owner='12345678901234567890';
 env.DEVELOPER_DISCORD_USER_ID=owner;
 const quotes=Array.from({length:30},(_,k)=>'第'+(k+1)+'章真实摘录');
 let total=quotes.map((q,k)=>(k+1)+'|'+q).join('\n').length;
 for(let k=0;k<quotes.length&&total<4000;k++){const n=Math.min(320-quotes[k].length,4000-total);quotes[k]+='甲'.repeat(n);total+=n;}
 const input=quotes.map((q,k)=>(k+1)+'|'+q).join('\n');assert.equal(input.length,4000);
 for(let k=0;k<quotes.length;k++)add(k+1,{body:'正文。'+quotes[k]+'。结束。'});
 const modal=readerArchiveModalResponse(env,i(owner,3,{data:{custom_id:custom(owner,'arc_form_r')}}));validateModal(modal);
 assert.match((await submit(modal,{selections:input+'甲'},owner)).content,/输入格式/);
 let p=validate(await submit(modal,{selections:input},owner));assert.match(p.content,/第 1 \/ 30 段/);
 for(let page=2;page<=30;page++){p=validate(await click(p,'下一页',owner));assert.match(p.content,new RegExp('第 '+page+' / 30 段'));assert.equal(find(p,'批准精选').disabled,page!==30);}
 const confirmation=validate(await click(p,'批准精选',owner));await click(confirmation,'确认批准',owner);
 assert.equal((await listReaderArchive(env,i(),{kind:'recap'})).total,1);
});
test('stale preview/confirmation from an equal-length source mutation cannot publish; visible text stays complete at max Unicode/Markdown limit',async()=>{
 const {env,i,custom,add,submit,click,go,sqlite}=setup();
 const q='*'.repeat(297)+'🪄'.repeat(11)+'尾';assert.equal(q.length,320);
 const title='['.repeat(158)+'🪄';assert.equal(title.length,160);
 add(1,{body:'原始'+q+'正文结束',title});
 const modal=readerArchiveModalResponse(env,i(E,3,{data:{custom_id:custom(E,'arc_form_h')}}));validateModal(modal);
 let p=validate(await submit(modal,{chapter:'1',quote:q}));assert.ok(p.content.includes('🪄'.repeat(11)+'尾'));const c=validate(await click(p,'批准精选',E));
 const id=find(c,'确认批准').custom_id.split(':').at(-1);
 sqlite.prepare("UPDATE community_novel_chapters SET body=replace(body,'原始','改写') WHERE chapter_no=1").run();
 assert.match((await click(c,'确认批准',E)).content,/审批失败/);
 assert.match((await go(E,'arc_preview',id+'_1')).content,/失效/);
 assert.match((await go(R,'arc_detail',id+'_1')).content,/失效/);
 p=validate(await submit(modal,{chapter:'1',quote:q}));assert.notEqual(find(p,'批准精选').custom_id.split(':').at(-1),id);
 assert.ok(p.content.includes('🪄'.repeat(11)+'尾'));
});
