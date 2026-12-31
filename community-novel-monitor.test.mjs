import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {NOVEL_MONITOR_PATH,handleNovelMonitor,monitorSigningInput} from './community-novel-monitor.mjs';
const origin='https://fixture.test',url=origin+NOVEL_MONITOR_PATH,now=1798761600000;
const g='111111111111111111',f='222222222222222222',bot='333333333333333333',home='444444444444444444',cast='555555555555555555',chapter='666666666666666666',role='777777777777777777',other='888888888888888888';
const kp=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
const publicKey=Buffer.from(await crypto.subtle.exportKey('spki',kp.publicKey)).toString('base64url');
async function signed(target=url,ts=now,key=kp.privateKey,opts={}){
 const signature=Buffer.from(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,new TextEncoder().encode(monitorSigningInput(target,String(ts))))).toString('base64url');
 return new Request(target,{...opts,headers:{'X-Novel-Monitor-Time':String(ts),'X-Novel-Monitor-Signature':signature,...opts.headers}});
}
const auth={COMMUNITY_NOVEL_MONITOR_ENABLED:'1',COMMUNITY_NOVEL_MONITOR_PUBLIC_KEY:publicKey};
const forbidden=()=>{throw Error('unexpected operation');};
const never={now,fetcher:forbidden};
test('default closed; authentication fails before touching DB or Discord, even with query selectors',async()=>{
 const env={...auth,CHAT_DB:{prepare:forbidden},BOT_TOKEN:'fixture-secret'};
 assert.equal((await handleNovelMonitor(await signed(),{},never)).status,404);
 assert.equal((await handleNovelMonitor(await signed(),{...env,COMMUNITY_NOVEL_MONITOR_ENABLED:'0'},never)).status,404);
 assert.equal((await handleNovelMonitor(await signed(),{...env,COMMUNITY_NOVEL_MONITOR_PUBLIC_KEY:''},never)).status,404);
 assert.equal((await handleNovelMonitor(new Request(url),env,never)).status,401);
 assert.equal((await handleNovelMonitor(await signed(url,now-61000),env,never)).status,401);
 assert.equal((await handleNovelMonitor(await signed(url,now+61000),env,never)).status,401);
 assert.equal((await handleNovelMonitor(await signed(url+'?guild='+other),env,never)).status,401);
 assert.equal((await handleNovelMonitor(await signed(url,now,kp.privateKey,{method:'POST'}),env,never)).status,405);
 assert.equal(await handleNovelMonitor(new Request(origin+'/health'),env,never),null);
 const differentKey=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
 assert.equal((await handleNovelMonitor(await signed(url,now,differentKey.privateKey),env,never)).status,401);
 const r=await signed();
 assert.equal((await handleNovelMonitor(new Request('https://other.test'+NOVEL_MONITOR_PATH,{headers:r.headers}),env,never)).status,401);
 assert.equal((await handleNovelMonitor(await signed('http://fixture.test'+NOVEL_MONITOR_PATH),env,never)).status,401);
 assert.equal((await handleNovelMonitor(await signed(),env,never)).status,503);
});
function setup(){
 const sql=new DatabaseSync(':memory:');
 sql.exec(`
 CREATE TABLE community_novels(guild_id,id,chapter_no,pending_job,title,bible,canon);
 CREATE TABLE ai_writing_jobs(id,status,updated_at,error,brief,draft);
 CREATE TABLE community_novel_reviews(guild_id,novel_id,source_job_id,review_job_id);
 CREATE TABLE community_novel_forum_settings(guild_id,forum_id,enabled,pin_state,lease_until);
 CREATE TABLE community_novel_forum_posts(guild_id,forum_id,slot,status,thread_id,message_id,error,updated_at,rendered);
 CREATE TABLE community_novel_forum_runs(guild_id,forum_id,run_id,started_at,source,status,slot,error);
 CREATE TABLE community_novel_publications(guild_id,novel_id,forum_id,chapter_no,status,thread_id,message_id,error,updated_at);
 CREATE TABLE community_novel_daily_runs(guild_id,novel_id,day,start_chapter,target_chapter,publish_at,status);
 CREATE TABLE community_novel_branch_polls(guild_id,novel_id,chapter_no,status,winner);
 `);
 const add=(t,values)=>sql.prepare('INSERT INTO '+t+' VALUES('+values.map(()=>'?').join(',')+')').run(...values);
 add('community_novels',[g,'soyo',2,'private-job','private title','private bible','private canon']);
 add('community_novels',[other,'soyo',4242,null,'other secret','secret','secret']);
 add('community_novels',[g,'other',4242,null,'other secret','secret','secret']);
 add('ai_writing_jobs',['private-job','draft',now-10,'secret-error','private prompt','private prose']);
 add('ai_writing_jobs',['private-review','queued',now-10,'','private prompt','private prose']);
 add('community_novel_reviews',[g,'soyo','private-job','private-review']);
 add('community_novel_forum_settings',[g,f,1,'pinned',now-1]);
 add('community_novel_forum_posts',[g,f,'home','published',home,home,null,now-1,'private rendered']);
 add('community_novel_forum_posts',[g,f,'cast','published',cast,cast,null,now-1,'private rendered']);
 add('community_novel_forum_posts',[g,f,'proposals','rejected',null,null,'discord_http_403_50013',now-1,'private rendered']);
 add('community_novel_forum_posts',[other,f,'rewards','published',other,other,null,now-1,'secret']);
 add('community_novel_forum_posts',[g,other,'rewards','published',other,other,null,now-1,'secret']);
 add('community_novel_forum_runs',[g,f,1,now-10,'cron','forum_unavailable','','discord_http_403_50013']);
 add('community_novel_forum_runs',[g,f,2,now-1,'cron','published','home','']);
 add('community_novel_forum_runs',[other,f,3,now,'manual','private status','other data','private exception']);
 add('community_novel_publications',[g,'soyo',f,1,'published',chapter,chapter,null,now-100]);
 add('community_novel_publications',[g,'soyo',f,2,'rejected',null,null,'discord_http_403',now-10]);
 add('community_novel_publications',[other,'soyo',f,99,'published',other,other,'secret',now]);
 add('community_novel_publications',[g,'other',f,99,'published',other,other,'secret',now]);
 add('community_novel_publications',[g,'soyo',other,99,'published',other,other,'secret',now]);
 add('community_novel_daily_runs',[g,'soyo','2027-01-01',2,3,now+100,'active']);
 add('community_novel_branch_polls',[g,'soyo',2,'open',null]);
 const queries=[];
 const db={prepare(query){assert.match(query,/^SELECT /);queries.push(query);let args=[];return {bind(...a){args=a;return this;},async first(){return sql.prepare(query).get(...args)||null;},async all(){return {results:sql.prepare(query).all(...args)};},run:forbidden};},batch:forbidden};
 return {db,sql,queries};
}
const all=(1n<<3n).toString(),bits=(...xs)=>xs.reduce((a,b)=>a|(1n<<BigInt(b)),0n).toString();
function mock({forumFail=false,mismatch=false,botMismatch=false,permissions=all,overwrites=[],missingLink=false,missingButton=false}={}){
 const calls=[];
 const btn=id=>({type:2,style:2,label:'private label',custom_id:id});
 const row=components=>({type:1,components});
 const fetcher=async (raw,opts)=>{
  assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');assert.equal(opts.headers.Authorization,'Bot fixture-secret');
  const path=new URL(raw).pathname.replace('/api/v10','');calls.push(path);
  if(path==='/channels/'+f){if(forumFail)return Response.json({message:'raw secret body'},{status:403});return Response.json({id:f,guild_id:mismatch?other:g,type:15,flags:16,available_tags:[{id:role,moderated:false}],permission_overwrites:overwrites});}
  if(path==='/users/@me')return Response.json({id:bot,bot:true,username:'private bot name'});
  if(path==='/guilds/'+g+'/members/'+bot)return Response.json({user:{id:bot,username:'private name'},roles:[role]});
  if(path==='/guilds/'+g+'/roles')return Response.json([{id:g,permissions:bits(10),name:'private role'},{id:role,permissions,name:'private role'}]);
  for(const id of [home,cast,chapter]){
   if(path==='/channels/'+id)return Response.json({id,guild_id:g,parent_id:id===cast?other:f,type:11,flags:id===home?2:0,thread_metadata:{archived:false,locked:false}});
   if(path==='/channels/'+id+'/messages/'+id){
    assert.notEqual(id,cast,'never read wrong-parent thread');
    return Response.json({id,channel_id:id,author:{id:botMismatch?other:bot},content:'private text',embeds:[{description:'private prose'}],components:id===home?[row([btn('novel-public:catalog'),btn('novel-public:community'),...(missingButton?[]:[btn('novel-public:rewards')]),...(!missingLink?[{type:2,style:5,url:origin.replace('fixture.test','discord.com')+'/channels/'+g+'/'+chapter}]:[])])]:[row([1,2,3].map(i=>btn('novel-branch:2:'+i)))]});}
  }
  assert.fail('unexpected Discord path '+path);
 };
 return {calls,fetcher};
}
const env=db=>({...auth,CHAT_DB:db,BOT_TOKEN:'fixture-secret',COMMUNITY_NOVEL_TEST_GUILD_ID:g,COMMUNITY_NOVEL_FORUM_ID:f,COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_FORUM_MANAGEMENT_ENABLED:'1'});
test('authorized snapshot is actually GET + SELECT, scoped and redacted; checks exact post ownership and buttons',async()=>{
 const {db,sql,queries}=setup(),{calls,fetcher}=mock();
 const changes=sql.prepare('SELECT total_changes() AS n').get().n;
 const res=await handleNovelMonitor(await signed(),env(db),{now,fetcher});
 assert.equal(res.status,200);assert.equal(res.headers.get('cache-control'),'no-store');
 const d=await res.json(),raw=JSON.stringify(d);
 assert.equal(sql.prepare('SELECT total_changes() AS n').get().n,changes);
 assert.equal(queries.length,9);assert.equal(d.work.approvedChapter,2);assert.equal(d.work.pending,true);assert.equal(d.work.reviewStatus,'queued');assert.equal(d.work.writerError,'other_error');
 assert.equal(d.forum.access,'verified');assert.equal(d.forum.permissions.createPost,true);assert.equal(d.forum.permissions.manageThreads,true);assert.equal(d.forum.requiresTag,true);
 assert.equal(d.forum.publishedSlots,2);assert.equal(d.forum.slots[0].live,'verified');assert.equal(d.forum.slots[0].pinned,true);assert.equal(d.forum.slots[0].latestLink,true);assert.equal(d.forum.slots[0].missingExpectedButtons,0);assert.equal(d.forum.slots[1].live,'scope_mismatch');assert.equal(d.forum.slots[2].error,'discord_http_403_50013');assert.equal(d.forum.slots[3].status,'not_created');
 assert.equal(d.publication.latestPublished.chapter,1);assert.equal(d.publication.latestPublished.missingExpectedButtons,0);assert.equal(d.publication.lastAttempt.status,'rejected');
 assert.equal(d.daily.run.targetChapter,3);assert.equal(d.poll.round.status,'open');assert.equal(calls.length,9);
 for(const fragment of ['private','secret','4242','other data',g,f,bot,home,chapter,other,'novel-public:','novel-branch:','https://discord.com'])assert.ok(!raw.includes(fragment),fragment);
});
test('permission overwrite order and missing buttons/links are reported without mutation',async()=>{
 const {db}=setup();
 const m=mock({permissions:bits(11,14,15,16,34,38),overwrites:[{id:g,type:0,deny:bits(11),allow:'0'},{id:role,type:0,allow:bits(11),deny:bits(15)},{id:bot,type:1,deny:bits(11,34),allow:bits(15)}],missingLink:true,missingButton:true});
 const d=await (await handleNovelMonitor(await signed(),env(db),{now,fetcher:m.fetcher})).json();
 assert.equal(d.forum.permissions.view,true);assert.equal(d.forum.permissions.createPost,false);assert.equal(d.forum.permissions.attachFiles,true);assert.equal(d.forum.permissions.manageThreads,false);assert.equal(d.forum.slots[0].missingExpectedButtons,1);assert.equal(d.forum.slots[0].latestLink,false);
});
test('forum denied or wrong scope prevents all downstream Discord requests',async()=>{
 for(const flag of ['forumFail','mismatch']){
  const {db}=setup(),m=mock({[flag]:true});
  const d=await(await handleNovelMonitor(await signed(),env(db),{now,fetcher:m.fetcher})).json();
  assert.equal(m.calls.length,1);assert.equal(d.forum.access,flag==='forumFail'?'unavailable':'scope_mismatch');assert.equal(d.forum.slots[0].live,'unverified');
 }
});
test('non-bot message never reveals components; missing D1 tables are not created',async()=>{
 const {db,sql}=setup(),m=mock({botMismatch:true});
 const d=await(await handleNovelMonitor(await signed(),env(db),{now,fetcher:m.fetcher})).json();
 assert.equal(d.forum.slots[0].live,'owner_mismatch');assert.equal(d.forum.slots[0].buttonCount,undefined);
 sql.exec('DROP TABLE community_novel_forum_posts');sql.exec('DROP TABLE community_novels');
 const x=await(await handleNovelMonitor(await signed(),env(db),{now,fetcher:mock().fetcher})).json();
 assert.equal(x.work.available,false);assert.equal(x.work.initialized,null);assert.equal(x.forum.trackingAvailable,false);assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name='community_novel_forum_posts'").get().n,0);
});
