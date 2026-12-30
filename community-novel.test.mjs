import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createNovel,queueNovelChapter,readNovelDraft,approveNovelChapter,rejectNovelDraft,listNovelChapters,readNovelChapter,parseChapter,SOYO_STARTER} from './community-novel.mjs';
import {canUseNovel,handleNovelCommand} from './community-novel-ui.mjs';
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
