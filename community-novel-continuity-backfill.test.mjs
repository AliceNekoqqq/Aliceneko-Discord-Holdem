import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createNovel,queueNovelChapter,approveNovelChapter,readNovelChapter} from './community-novel.mjs';
import {setContinuitySetting,readForeshadowingLedger} from './community-novel-continuity.mjs';
import {BACKFILL_PURPOSE,BACKFILL_TOKENS,prepareHistoricalBackfill,stageHistoricalBackfill,confirmHistoricalBackfill,cancelHistoricalBackfill,runHistoricalBackfillTick,readHistoricalBackfillStatus,scopedHistoricalBackfillRole,confirmHistoricalBackfillAttempt,rejectHistoricalBackfillAttempt} from './community-novel-continuity-backfill.mjs';
const G='900000000000000001',N='soyo',E='900000000000000002';
function dbFixture(){
 const sqlite=new DatabaseSync(':memory:');
 const db={prepare(sql){let args=[];return {bind(...a){args=a;return this;},async first(){return sqlite.prepare(sql).get(...args)||null;},async all(){return {results:sqlite.prepare(sql).all(...args)};},async run(){return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}};}};},async batch(statements){sqlite.exec('BEGIN');try{const results=[];for(const x of statements)results.push(await x.run());sqlite.exec('COMMIT');return results;}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
 return {db,sqlite};
}
const wrap=raw=>'\ufeff '+String.fromCharCode(96,96,96)+'json\n'+raw+'\n'+String.fromCharCode(96,96,96);
const body=(ending='封存箱仍未开启，内容未知。',prefix='')=>prefix+'苏幽璃来到虚构任务区域，观察四周的变化。'.repeat(140)+'\n'+ending;
const rawChapter=(b,chapter=1,foreshadowing_events)=>JSON.stringify({chapter,title:'失踪之谜',body:b,canon:{summary:'苏幽璃尚未揭晓系统规则。',world:['系统初次启动'],cast:['苏幽璃：系统宿主'],threads:['奖励未知']},preview:'开始下一次任务。',reward_events:[],branch_options:['探索新的区域','返回群聊休整','研究任务奖励'],...(foreshadowing_events===undefined?{}:{foreshadowing_events})});
async function fixture({ending,prefix='',cameos=[],enabled=true,tracked=false}={}){
 const {db,sqlite}=dbFixture();await createNovel(db,G,N);
 const w=sqlite.prepare('SELECT bible FROM community_novels WHERE guild_id=? AND id=?').get(G,N),bible=JSON.parse(w.bible);if(cameos.length)bible.group_chat_cameos=cameos;sqlite.prepare('UPDATE community_novels SET bible=? WHERE guild_id=? AND id=?').run(JSON.stringify(bible),G,N);
 sqlite.exec("CREATE TABLE IF NOT EXISTS community_novel_outline_automation(guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),revision INTEGER NOT NULL CHECK(revision>0),PRIMARY KEY(guild_id,novel_id)); CREATE TABLE IF NOT EXISTS community_novel_outline_attempts(guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,basis_chapter INTEGER NOT NULL CHECK(basis_chapter>=0),job_id TEXT NOT NULL UNIQUE,mode TEXT NOT NULL CHECK(mode IN ('initial','revise','extend')),expected_revision INTEGER NOT NULL,cast_version INTEGER NOT NULL,tracking_revision INTEGER NOT NULL,automation_revision INTEGER NOT NULL,status TEXT NOT NULL CHECK(status IN ('running','candidate','ready_auto','unchanged','committed','failed','rejected')),outline_json TEXT,reason TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(guild_id,novel_id,basis_chapter));");
 if(tracked)await setContinuitySetting(db,G,N,{enabled:true,editorApproved:true,expectedRevision:0,expectedChapter:0});
 const job=await queueNovelChapter(db,G,N),b=body(ending,prefix),raw=rawChapter(b,1,tracked?[{op:'introduce',label:'封存箱',question:'封存箱里是什么？',evidence:'封存箱仍未开启，内容未知。'}]:undefined);
 sqlite.prepare("UPDATE ai_writing_jobs SET status='draft',draft=? WHERE id=?").run(raw,job.jobId);
 await approveNovelChapter(db,G,N,job.jobId,raw);
 if(!tracked)await setContinuitySetting(db,G,N,{enabled:true,editorApproved:true,expectedRevision:0,expectedChapter:1});
 sqlite.prepare("INSERT INTO community_novel_outline_automation(guild_id,novel_id,enabled,revision) VALUES (?,?,?,1) ON CONFLICT(guild_id,novel_id) DO UPDATE SET enabled=excluded.enabled,revision=1").run(G,N,Number(enabled));
 const env={CHAT_DB:db,COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_TEST_GUILD_ID:G,GEMINI_WRITER_API_KEY:'fake-key',GEMINI_WRITER_BASE_URL:'https://example.test'};
 return {db,sqlite,env,source:job.jobId,b};
}
const events=(evidence='封存箱仍未开启，内容未知。',question='封存箱的内容是什么？',label='封存箱')=>[{op:'introduce',label,question,evidence}];
const proposal=e=>JSON.stringify({chapter:1,events:e});
async function queue(f){
 const q=await runHistoricalBackfillTick(f.env);
 assert.equal(q.status,'queued');assert.equal(q.blocking,true);
 const j=f.sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(q.jobId),brief=JSON.parse(j.brief);
 assert.equal(brief.purpose,BACKFILL_PURPOSE);assert.equal(brief.max_tokens,BACKFILL_TOKENS);
 assert.equal(await scopedHistoricalBackfillRole(f.env,q.jobId,brief),true);
 assert.equal(await scopedHistoricalBackfillRole(f.env,q.jobId,{...brief,requirements:'changed'}),false);
 assert.equal((await runHistoricalBackfillTick(f.env)).status,'awaiting');return {id:q.jobId,brief};
}
function complete(f,id,raw,status='draft',error=''){
 f.sqlite.prepare('UPDATE ai_writing_jobs SET status=?,draft=?,error=? WHERE id=?').run(status,raw,error,id);
}
const ledger=f=>readForeshadowingLedger(f.db,G,N);
test('disabled automation and preexisting first-chapter events do not queue backfill',async()=>{
 for(const mode of ['disabled','tracked']){
  const f=await fixture({enabled:mode!=='disabled',tracked:mode==='tracked'});
  const s=await runHistoricalBackfillTick(f.env);assert.equal(s.status,mode==='disabled'?'disabled':'completed');assert.equal(s.blocking,false);
  assert.equal(f.sqlite.prepare("SELECT COUNT(*) AS n FROM ai_writing_jobs WHERE id LIKE 'novel-backfill-%'").get().n,0);
 }
});
test('atomic queued job scoped preflight, explicit literal question commits once without changing approved chapter',async()=>{
 const f=await fixture({ending:'封存箱里是什么？'}),before=await readNovelChapter(f.db,G,N,1),q=await queue(f);
 assert.equal(await scopedHistoricalBackfillRole({...f.env,COMMUNITY_NOVEL_TEST_GUILD_ID:E},q.id,q.brief),false);
 const e=events('封存箱里是什么？','封存箱里是什么？'),result=wrap(proposal(e));
 complete(f,q.id,result,'needs_revision','output_length_limit');
 assert.equal((await readHistoricalBackfillStatus(f.db,G,N)).status,'ready_auto');
 assert.deepEqual(await runHistoricalBackfillTick(f.env),{status:'completed',blocking:false,chapter:1,count:1});
 assert.deepEqual(await readNovelChapter(f.db,G,N,1),before);
 const details=(await ledger(f)).rows;assert.equal(details.length,1);assert.equal(details[0].state,'introduced');assert.equal(details[0].id,'F-000001');assert.equal(details[0].introduced_evidence,e[0].evidence);
 assert.equal((await runHistoricalBackfillTick(f.env)).count,1);
 assert.equal(f.sqlite.prepare("SELECT COUNT(*) AS n FROM ai_writing_jobs WHERE id LIKE 'novel-backfill-%'").get().n,1);
 assert.equal((await readHistoricalBackfillStatus(f.db,G,N)).blocking,false);
 // Isolate writer-memory proof from the separate outline gate; pause automation in fixture only.
 f.sqlite.prepare('UPDATE community_novel_outline_automation SET enabled=0 WHERE guild_id=? AND novel_id=?').run(G,N);
 const next=await queueNovelChapter(f.db,G,N),b=JSON.parse(f.sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(next.jobId).brief);assert.equal(b.continuity.ledger[0].label,'封存箱');
});
test('late explicitly undisclosed clue with neutral question may auto-insert but ambiguous question needs editor',async()=>{
 const a=await fixture(),qa=await queue(a);complete(a,qa.id,proposal(events()));assert.equal((await runHistoricalBackfillTick(a.env)).status,'completed');
 const f=await fixture(),q=await queue(f);const e=events(undefined,'封存箱最终会改变什么？');complete(f,q.id,proposal(e));
 const s=await runHistoricalBackfillTick(f.env);assert.equal(s.status,'human_review');assert.equal(s.blocking,true);assert.match(s.candidateRef,/^[a-f0-9]{32}$/);assert.deepEqual(s.events,e);assert.equal((await ledger(f)).rows.length,0);
 await assert.rejects(confirmHistoricalBackfillAttempt(f.db,G,N,{jobId:q.id,candidateRef:'0'.repeat(32),editorApproved:true,editorId:E}),/preview_changed/);
 const confirmed=await confirmHistoricalBackfillAttempt(f.db,G,N,{jobId:q.id,candidateRef:s.candidateRef,editorApproved:true,editorId:E});assert.equal(confirmed.count,1);
 assert.equal((await confirmHistoricalBackfillAttempt(f.db,G,N,{jobId:q.id,candidateRef:s.candidateRef,editorApproved:true,editorId:E})).status,'already_applied');
 assert.equal((await ledger(f)).rows.length,1);
});
test('ordinary cameo lines are never sent for backfill or recorded, and exact skip does not modify ledger',async()=>{
 const f=await fixture({cameos:['客串甲'],prefix:'客串甲说，谁知道隐藏箱？\n'}),q=await queue(f);
 assert.doesNotMatch(JSON.stringify(q.brief),/客串甲|谁知道隐藏箱/);
 const invalid=proposal(events('客串甲说，谁知道隐藏箱？','隐藏箱是什么？','隐藏箱'));complete(f,q.id,invalid);
 const s=await readHistoricalBackfillStatus(f.db,G,N);assert.equal(s.status,'failure');assert.equal(s.blocking,true);assert.equal(s.events,undefined);assert.doesNotMatch(JSON.stringify(s),/客串甲/);
 const skipped=await rejectHistoricalBackfillAttempt(f.db,G,N,{jobId:q.id,candidateRef:s.candidateRef,editorApproved:true,editorId:E});assert.equal(skipped.status,'skipped');assert.equal((await ledger(f)).rows.length,0);
 assert.equal((await runHistoricalBackfillTick(f.env)).status,'skipped');
 assert.equal((await rejectHistoricalBackfillAttempt(f.db,G,N,{jobId:q.id,candidateRef:s.candidateRef,editorApproved:true,editorId:E})).status,'already_applied');
});
test('invalid, duplicate, nonliteral or resolved events remain blocked without resubmitting',async()=>{
 for(const bad of [
  [{op:'resolve',id:'F-000001',evidence:'封存箱仍未开启，内容未知。'}],
  events('另一个正文没有的句子'),
  [...events(),...events()],
  events(undefined,'封存箱？她的真实身份？'),
  events(undefined,'其他主题是什么？'),
  events('封存箱仍未开启，内容未知。','未知物的含义是什么？','未知物')
 ]){
  const f=await fixture(),q=await queue(f);complete(f,q.id,proposal(bad));const s=await runHistoricalBackfillTick(f.env);
  assert.equal(s.status,'failure');assert.equal(s.blocking,true);assert.equal((await ledger(f)).rows.length,0);assert.equal((await runHistoricalBackfillTick(f.env)).status,'failure');
  assert.equal(f.sqlite.prepare("SELECT COUNT(*) AS n FROM ai_writing_jobs WHERE id LIKE 'novel-backfill-%'").get().n,1);
 }
});
test('job authorization or bible changes invalidate exact preflight and candidate, terminal skip is explicit',async()=>{
 const f=await fixture(),q=await queue(f);
 await assert.rejects(rejectHistoricalBackfillAttempt(f.db,G,N,{jobId:q.id,candidateRef:'0'.repeat(32),editorApproved:true,editorId:E}),/preview_changed/);
 const w=f.sqlite.prepare('SELECT bible FROM community_novels WHERE guild_id=? AND id=?').get(G,N),bible=JSON.parse(w.bible);bible.group_chat_cameos=['其他成员'];f.sqlite.prepare('UPDATE community_novels SET bible=? WHERE guild_id=? AND id=?').run(JSON.stringify(bible),G,N);
 assert.equal(await scopedHistoricalBackfillRole(f.env,q.id,q.brief),false);complete(f,q.id,proposal(events()));
 const s=await runHistoricalBackfillTick(f.env);assert.equal(s.status,'failure');assert.equal(s.reason,'backfill_state_changed');
 await assert.rejects(confirmHistoricalBackfillAttempt(f.db,G,N,{jobId:q.id,candidateRef:s.candidateRef,editorApproved:true,editorId:E}),/preview_changed/);
 assert.equal((await rejectHistoricalBackfillAttempt(f.db,G,N,{jobId:q.id,candidateRef:s.candidateRef,editorApproved:true,editorId:E})).status,'skipped');
 assert.equal((await ledger(f)).rows.length,0);
});
test('human preview staging binds exact editor, snapshot, token and expires; cancellation keeps ledger empty',async()=>{
 const f=await fixture(),p=await prepareHistoricalBackfill(f.db,G,N,1);
 await assert.rejects(prepareHistoricalBackfill(f.db,G,N,2),/first_chapter/);
 const s=await stageHistoricalBackfill(f.db,G,N,E,{snapshot:p.snapshot,raw:proposal(events(undefined,'封存箱最终会改变什么？'))});
 assert.equal(s.autoEligible,false);assert.equal((await ledger(f)).rows.length,0);
 await assert.rejects(confirmHistoricalBackfill(f.db,G,N,'other',s.token,{editorApproved:true}),/expired/);
 await assert.rejects(confirmHistoricalBackfill(f.db,G,N,E,s.token),/confirmation_required/);
 assert.equal(await cancelHistoricalBackfill(f.db,G,N,E,s.token),true);
 await assert.rejects(confirmHistoricalBackfill(f.db,G,N,E,s.token,{editorApproved:true}),/expired/);
 const next=await stageHistoricalBackfill(f.db,G,N,E,{snapshot:p.snapshot,raw:proposal(events())});
 f.sqlite.prepare('UPDATE community_novel_continuity_backfill_candidates SET expires_at=0').run();
 await assert.rejects(confirmHistoricalBackfill(f.db,G,N,E,next.token,{editorApproved:true}),/expired/);
 const final=await stageHistoricalBackfill(f.db,G,N,E,{snapshot:p.snapshot,raw:proposal(events())});
 assert.equal((await confirmHistoricalBackfill(f.db,G,N,E,final.token,{editorApproved:true})).count,1);
 assert.equal((await confirmHistoricalBackfill(f.db,G,N,E,final.token,{editorApproved:true})).status,'already_applied');
});
test('pending writer and outline attempt prevent new queue, stale approval has no events',async()=>{
 const f=await fixture();f.sqlite.prepare("INSERT INTO community_novel_outline_attempts(guild_id,novel_id,basis_chapter,job_id,mode,expected_revision,cast_version,tracking_revision,automation_revision,status,created_at,updated_at) VALUES(?,?,1,'outline-fixture','initial',0,0,1,1,'running',0,0)").run(G,N);
 assert.equal((await runHistoricalBackfillTick(f.env)).status,'busy');f.sqlite.prepare('DELETE FROM community_novel_outline_attempts').run();
 const p=await prepareHistoricalBackfill(f.db,G,N),stage=await stageHistoricalBackfill(f.db,G,N,E,{snapshot:p.snapshot,raw:proposal(events())});
 f.sqlite.prepare('UPDATE community_novel_outline_automation SET enabled=0 WHERE guild_id=? AND novel_id=?').run(G,N);
 await queueNovelChapter(f.db,G,N);
 f.sqlite.prepare('UPDATE community_novel_outline_automation SET enabled=1 WHERE guild_id=? AND novel_id=?').run(G,N);
 assert.equal((await runHistoricalBackfillTick(f.env)).status,'busy');
 await assert.rejects(confirmHistoricalBackfill(f.db,G,N,E,stage.token,{editorApproved:true}),/busy/);
 assert.equal((await ledger(f)).rows.length,0);
});
test('unknown outcome stays blocked and skip leaves original failed request, no repeat',async()=>{
 const f=await fixture(),q=await queue(f);complete(f,q.id,'','unknown','network_result_unknown_may_be_billed');
 const s=await runHistoricalBackfillTick(f.env);assert.equal(s.status,'failure');assert.equal(s.reason,'network_result_unknown_may_be_billed');
 assert.equal((await runHistoricalBackfillTick(f.env)).jobId,q.id);
 assert.equal((await rejectHistoricalBackfillAttempt(f.db,G,N,{jobId:q.id,candidateRef:s.candidateRef,editorApproved:true,editorId:E})).status,'skipped');
 assert.equal(f.sqlite.prepare('SELECT status FROM ai_writing_jobs WHERE id=?').get(q.id).status,'unknown');
 assert.equal((await ledger(f)).rows.length,0);
});
