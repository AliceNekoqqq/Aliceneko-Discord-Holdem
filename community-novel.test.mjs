import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createNovel,queueNovelChapter,readNovelDraft,approveNovelChapter,rejectNovelDraft,listNovelChapters,readNovelChapter,parseChapter,SOYO_STARTER} from './community-novel.mjs';
import {canUseNovel,canParticipateNovel,handleNovelCommand} from './community-novel-ui.mjs';
import {submitNovelProposal,voteNovelProposal,closeNovelProposals,listNovelProposals} from './community-novel-proposals.mjs';
import {publishNovelChapter,resetRejectedPublication,forumPayload} from './community-novel-forum.mjs';
import {runWritingJob} from './gemini-writing-jobs.mjs';
function setup(){
 const sqlite=new DatabaseSync(':memory:');
 const db={prepare(sql){let args=[];return {bind(...a){args=a;return this;},async first(){return sqlite.prepare(sql).get(...args)||null;},async all(){return {results:sqlite.prepare(sql).all(...args)};},async run(){return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}};}};},async batch(statements){sqlite.exec('BEGIN');try{const result=[];for(const s of statements)result.push(await s.run());sqlite.exec('COMMIT');return result;}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
 return {db,sqlite};
}
const make=(chapter=1)=>JSON.stringify({chapter,title:'觉醒',body:'SOYO睁开了眼睛。系统提示响起。'.repeat(180),canon:{summary:'SOYO获得系统，但还没有完成首个任务。',world:['首个任务尚未完成'],cast:['SOYO：系统宿主'],threads:['系统来历未知']},preview:'明日，首个任务。'});
function complete(sqlite,id,raw=make(),status='draft'){sqlite.prepare('UPDATE ai_writing_jobs SET status=?,draft=? WHERE id=?').run(status,raw,id);}
test('approved canon and previous prose are carried into the next Gemini request',async()=>{
 const {db,sqlite}=setup();await createNovel(db,'guild-a','soyo');
 const {jobId}=await queueNovelChapter(db,'guild-a','soyo');
 assert.equal((await queueNovelChapter(db,'guild-a','soyo')).jobId,jobId);
 const raw=make();
 let request;
 const res=await runWritingJob({CHAT_DB:db,GEMINI_WRITER_API_KEY:'not-a-real-key',GEMINI_WRITER_BASE_URL:'https://example.test'},async(url,o)=>{request=JSON.parse(o.body);return Response.json({choices:[{message:{content:raw},finish_reason:'stop'}]});});
 assert.equal(res.status,'draft');assert.equal(request.model,'pggo-gemini-3.8-flash');
 assert.equal(JSON.parse(request.messages[1].content).target,1);
 assert.equal(request.max_tokens,8192);
 assert.match(request.messages[1].content,/我们永远不知道soyo的系统奖励有多丰厚/);
 assert.match(request.messages[1].content,/整周不见/);
 assert.equal((await readNovelDraft(db,'guild-a','soyo')).raw,raw);
 assert.equal((await listNovelChapters(db,'guild-a','soyo')).length,0);
 await approveNovelChapter(db,'guild-a','soyo',jobId,raw);
 assert.equal((await readNovelChapter(db,'guild-a','soyo',1)).body,JSON.parse(raw).body);
 assert.equal((await readNovelChapter(db,'guild-a','soyo',1)).preview,JSON.parse(raw).preview);
 const second=await queueNovelChapter(db,'guild-a','soyo','继续第一个任务');
 const brief=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(second.jobId).brief);
 assert.equal(brief.target,2);assert.match(brief.canon.summary,/获得系统/);assert.match(brief.previous.tail,/SOYO/);assert.equal(brief.editor_directive,'继续第一个任务');assert.equal(brief.locked_facts.includes('主角：SOYO'),true);
});
test('guild isolation and approval cannot use another guild job or stale review',async()=>{
 const {db,sqlite}=setup();await createNovel(db,'guild-a','soyo');await createNovel(db,'guild-b','soyo');
 const a=await queueNovelChapter(db,'guild-a','soyo'),b=await queueNovelChapter(db,'guild-b','soyo');assert.notEqual(a.jobId,b.jobId);
 complete(sqlite,a.jobId);
 await assert.rejects(approveNovelChapter(db,'guild-b','soyo',a.jobId,make()),/mismatch/);
 await assert.rejects(approveNovelChapter(db,'guild-a','soyo',a.jobId,make(2)),/changed/);
 await approveNovelChapter(db,'guild-a','soyo',a.jobId,make());
 await assert.rejects(approveNovelChapter(db,'guild-a','soyo',a.jobId,make()),/mismatch/);
 assert.equal((await listNovelChapters(db,'guild-b','soyo')).length,0);
 assert.equal(await readNovelChapter(db,'guild-b','soyo',1),null);
});
test('truncation and unknown outcomes are not canon and require explicit release',async()=>{
 const {db,sqlite}=setup();await createNovel(db,'g','s');const {jobId}=await queueNovelChapter(db,'g','s');
 assert.equal(await rejectNovelDraft(db,'g','s',jobId),false);
 complete(sqlite,jobId,make(),'needs_revision');
 await assert.rejects(approveNovelChapter(db,'g','s',jobId,make()),/not_ready/);
 assert.equal(await rejectNovelDraft(db,'g','s',jobId),true);
 assert.notEqual((await queueNovelChapter(db,'g','s')).jobId,jobId);
 assert.equal((await listNovelChapters(db,'g','s')).length,0);
});
test('invalid model structure and mismatched chapter number never update canon',async()=>{
 const {db,sqlite}=setup();await createNovel(db,'g','s',SOYO_STARTER);const {jobId}=await queueNovelChapter(db,'g','s');
 assert.throws(()=>parseChapter('not json'),/invalid_chapter_json/);
 assert.throws(()=>parseChapter(JSON.stringify({...JSON.parse(make()),body:'太短'})),/invalid_body/);
 complete(sqlite,jobId,make(2));
 await assert.rejects(approveNovelChapter(db,'g','s',jobId,make(2)),/chapter_mismatch/);
 assert.equal((await listNovelChapters(db,'g','s')).length,0);
});

test('novel commands are disabled by default and only accept the configured developer in the test guild',async()=>{
 const user='123456789012345678',guild='987654321098765432';
 const i={guild_id:guild,member:{user:{id:user}},data:{options:[{name:'小说',options:[{name:'创建'}]}]}};
 const env={COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_TEST_GUILD_ID:guild,DEVELOPER_DISCORD_USER_ID:user};
 assert.equal(canUseNovel({},i),false);
 assert.equal(canUseNovel(env,{...i,guild_id:user}),false);
 assert.equal(canUseNovel(env,{...i,member:{user:{id:guild}}}),false);
 assert.equal(canUseNovel(env,i),true);
 assert.equal((await handleNovelCommand({},i)).data.flags,64);
 const {db}=setup();const result=await handleNovelCommand({...env,CHAT_DB:db},i);
 assert.match(result.data.content,/已就绪/);assert.equal(result.data.flags,64);
 assert.deepEqual(result.data.allowed_mentions,{parse:[]});
});

test('proposal voting is guild-isolated, editable, settled before generation and carried forward',async()=>{
 const {db,sqlite}=setup();await createNovel(db,'g','s');await createNovel(db,'other','s');
 const id=await submitNovelProposal(db,'g','s','author','让系统发布隐藏成就');
 await assert.rejects(submitNovelProposal(db,'g','s','author','再提交另一个提案'),/window_unavailable/);
 await assert.rejects(queueNovelChapter(db,'g','s'),/unsettled/);
 assert.equal(await voteNovelProposal(db,'other','s',id,'v1',1),false);
 for(let i=0;i<5;i++)assert.equal(await voteNovelProposal(db,'g','s',id,'v'+i,1),true);
 await voteNovelProposal(db,'g','s',id,'v0',0);await voteNovelProposal(db,'g','s',id,'v0',1);
 await voteNovelProposal(db,'g','s',id,'v5',0);
 assert.equal((await listNovelProposals(db,'g','s',1))[0].yes_count,5);
 assert.equal(await closeNovelProposals(db,'g','s'),1);
 assert.equal((await listNovelProposals(db,'g','s',1))[0].status,'approved');
 assert.equal(await voteNovelProposal(db,'g','s',id,'v6',0),false);
 const j=await queueNovelChapter(db,'g','s');
 const brief=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(j.jobId).brief);
 assert.deepEqual(brief.approved_proposals,[{id,idea:'让系统发布隐藏成就'}]);
 await assert.rejects(submitNovelProposal(db,'g','s','another','此时不得加入新提案'),/window_unavailable/);
 assert.equal((await listNovelProposals(db,'other','s',1)).length,0);
});
test('five yes votes alone do not pass when support is below sixty percent',async()=>{
 const {db}=setup();await createNovel(db,'g','s');const id=await submitNovelProposal(db,'g','s','author','挑战隐藏关卡');
 for(let i=0;i<9;i++)await voteNovelProposal(db,'g','s',id,'v'+i,i<5?1:0);
 await closeNovelProposals(db,'g','s');assert.equal((await listNovelProposals(db,'g','s',1))[0].status,'rejected');
});
const G='123456789012345678',F='234567890123456789',T='345678901234567890',M='456789012345678901';
async function forumSetup(){
 const {db,sqlite}=setup();await createNovel(db,G,'soyo');const j=await queueNovelChapter(db,G,'soyo');const raw=make();complete(sqlite,j.jobId,raw);await approveNovelChapter(db,G,'soyo',j.jobId,raw);
 const env={CHAT_DB:db,BOT_TOKEN:'fake-token',COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_PUBLISH_ENABLED:'1',COMMUNITY_NOVEL_TEST_GUILD_ID:G,COMMUNITY_NOVEL_FORUM_ID:F};
 return {env,sqlite};
}
test('forum publishes approved prose once and blocks another guild or missing chapter',async()=>{
 const {env}=await forumSetup();let posts=0;
 const fetcher=async(url,o)=>{assert.equal(o.headers.Authorization,'Bot fake-token');if(!o.method)return Response.json({id:F,guild_id:G,type:15});posts++;const data=JSON.parse(o.body);assert.equal(data.message.embeds.map(e=>e.description).join(''),JSON.parse(make()).body);assert.deepEqual(data.message.allowed_mentions,{parse:[]});return Response.json({id:T,parent_id:F,message:{id:M}});};
 await assert.rejects(publishNovelChapter(env,T,'soyo',1,fetcher),/disabled/);
 await assert.rejects(publishNovelChapter(env,G,'soyo',2,fetcher),/not_found/);
 const r=await publishNovelChapter(env,G,'soyo',1,fetcher);assert.equal(r.status,'published');assert.equal(r.thread_id,T);
 assert.equal((await publishNovelChapter(env,G,'soyo',1,fetcher)).thread_id,T);assert.equal(posts,1);
});
test('uncertain forum write is locked and a verified rejection can be explicitly retried',async()=>{
 let {env}=await forumSetup();let posts=0;
 const fake=async(url,o)=>{if(!o.method)return Response.json({id:F,guild_id:G,type:15});posts++;throw Error('timeout');};
 assert.equal((await publishNovelChapter(env,G,'soyo',1,fake)).status,'unknown');assert.equal(await resetRejectedPublication(env,G,'soyo',1),false);
 assert.equal((await publishNovelChapter(env,G,'soyo',1,fake)).status,'unknown');assert.equal(posts,1);
 ({env}=await forumSetup());const rejected=async(url,o)=>!o.method?Response.json({id:F,guild_id:G,type:15}):new Response('',{status:403});
 assert.equal((await publishNovelChapter(env,G,'soyo',1,rejected)).status,'rejected');assert.equal(await resetRejectedPublication(env,G,'soyo',1),true);
});
test('forum validates channel type and required tag before any write; oversized chapters keep full attachment',async()=>{
 const {env}=await forumSetup();let calls=0;const fake=async()=>{calls++;return Response.json({id:F,guild_id:G,type:15,flags:16});};
 await assert.rejects(publishNovelChapter(env,G,'soyo',1,fake),/tag_required/);assert.equal(calls,1);
 const body='长'.repeat(7000);const payload=forumPayload({chapter_no:1,title:'测试',body});assert.equal(await payload.body.get('files[0]').text(),'# 第001章 · 测试\n\n'+body);
});
test('community commands require separate enablement and a forum or its thread',()=>{
 const env={COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_PARTICIPATION_ENABLED:'1',COMMUNITY_NOVEL_TEST_GUILD_ID:G,COMMUNITY_NOVEL_FORUM_ID:F};
 const i={guild_id:G,channel_id:T,channel:{parent_id:F},member:{user:{id:M}}};
 assert.equal(canParticipateNovel(env,i),true);assert.equal(canParticipateNovel({...env,COMMUNITY_NOVEL_PARTICIPATION_ENABLED:'0'},i),false);
 assert.equal(canParticipateNovel(env,{...i,guild_id:T}),false);assert.equal(canParticipateNovel(env,{...i,channel:{parent_id:M}}),false);
});
