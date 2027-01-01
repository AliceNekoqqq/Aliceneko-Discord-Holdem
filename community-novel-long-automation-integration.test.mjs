import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createNovel,queueNovelChapter,approveNovelChapter,readNovelChapter} from './community-novel.mjs';
import {setContinuitySetting,readApprovedOutline,readForeshadowingLedger} from './community-novel-continuity.mjs';
import {setOutlineAutomation,readOutlineAttempt} from './community-novel-outline-automation.mjs';
import {OUTLINE_PURPOSE} from './community-novel-outline-model.mjs';
import {BACKFILL_PURPOSE,readHistoricalBackfillStatus} from './community-novel-continuity-backfill.mjs';
import {runNovelDailyTick,readDailyStatus} from './community-novel-daily.mjs';
import {runWritingJob} from './gemini-writing-jobs.mjs';
import {renderNovelPanel,handleNovelPanelInteraction} from './community-novel-panel.mjs';
const G='987654321098765432', U='876543210987654321', F='765432109876543210';
const DAY=Date.UTC(2027,0,1,1);
const candidate={book_goal:'揭开虚构系统的来历与代价',volumes:[{number:1,title:'消失之谜',start_chapter:1,end_chapter:12,goal:'建立规则，保留悬念',beats:['观察奖励的条件','验证能力的代价','逐步揭开线索','兑现已有铺垫','保留下一阶段悬念']}]};
function memory(){
 const sqlite=new DatabaseSync(':memory:');
 const db={prepare(sql){let args=[];return {bind(...a){args=a;return this;},async first(){return sqlite.prepare(sql).get(...args)||null;},async all(){return {results:sqlite.prepare(sql).all(...args)};},async run(){return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}};}};},async batch(statements){sqlite.exec('BEGIN');try{const result=[];for(const s of statements)result.push(await s.run());sqlite.exec('COMMIT');return result;}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
 return {db,sqlite};
}
const visible=p=>[p.content,...(p.embeds||[]).flatMap(e=>[e.title,e.description,...(e.fields||[]).map(f=>f.value)])].join('\n');
const btn=(p,label)=>{const b=p.components.flatMap(r=>r.components).find(c=>c.label===label);assert.ok(b,label);assert.ok(!b.disabled);assert.ok(b.custom_id.length<=100);return b.custom_id;};
async function setup({approved=false}={}){
 const {db,sqlite}=memory();await createNovel(db,G,'soyo');
 await readDailyStatus(db,G,'soyo');
 let old=null;
 if(approved){
  const j=await queueNovelChapter(db,G,'soyo');
  const body='虚构系统的提示抵达。他需要决定是否继续等待。'.repeat(160)+'奖励礼盒仍未解封。';
  const raw=JSON.stringify({chapter:1,title:'静默',body,canon:{summary:'奖励礼盒仍未解封。',world:['奖励礼盒未解封'],cast:['主角：虚构系统宿主'],threads:['奖励礼盒内是什么？']},preview:'继续寻找答案。',reward_events:[],branch_options:['探索新的问题','了解礼盒规则','继续独立任务']});
  sqlite.prepare("UPDATE ai_writing_jobs SET status='draft',draft=? WHERE id=?").run(raw,j.jobId);await approveNovelChapter(db,G,'soyo',j.jobId,raw);old=await readNovelChapter(db,G,'soyo',1);
 }
 await setContinuitySetting(db,G,'soyo',{enabled:true,expectedRevision:0,expectedChapter:approved?1:0,editorApproved:true});
 await setOutlineAutomation(db,G,'soyo',{enabled:true,expectedRevision:0,expectedChapter:approved?1:0,editorApproved:true});
 const env={CHAT_DB:db,COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_DAILY_ENABLED:'1',COMMUNITY_NOVEL_DAILY_PLAN_ENABLED:'1',COMMUNITY_NOVEL_TEST_GUILD_ID:G,COMMUNITY_NOVEL_FORUM_ID:F,DEVELOPER_DISCORD_USER_ID:U,GEMINI_WRITER_API_KEY:'fake-provider-access-key',GEMINI_WRITER_BASE_URL:'https://example.test',GEMINI_NOVEL_PLAN_MODEL:'pg-gemini-helium',GEMINI_MODEL:'unrelated',COMMUNITY_NOVEL_DAILY_CHAPTERS:'1'};
 const i={type:3,guild_id:G,channel_id:F,member:{user:{id:U}}},click=custom_id=>handleNovelPanelInteraction(env,{...i,data:{custom_id}});
 return {db,sqlite,env,i,click,old};
}
function reply(content,finish_reason='stop'){return Response.json({choices:[{message:{content:JSON.stringify(content)},finish_reason}]});}
test('daily bootstrap queues one scoped Helium outline before cutoff and Discord owner reviews every candidate page before initial approval',async()=>{
 const {db,sqlite,env,i,click}=await setup();
 const tick=()=>runNovelDailyTick(env,{now:DAY});
 assert.equal((await tick()).status,'long_outline_pending');
 assert.equal((await tick()).status,'long_outline_pending');
 assert.equal(sqlite.prepare("SELECT count(*) n FROM ai_writing_jobs WHERE id LIKE 'novel-outline-%'").get().n,1);
 await assert.rejects(queueNovelChapter(db,G,'soyo'),/state_changed/);
 const result=await runWritingJob(env,async(url,o)=>{const x=JSON.parse(o.body);assert.equal(x.model,'pg-gemini-helium');assert.equal(JSON.parse(x.messages[1].content).purpose,OUTLINE_PURPOSE);assert.equal(x.max_tokens,8192);assert.ok(!o.body.includes(env.GEMINI_WRITER_API_KEY));return reply(candidate,'length');});
 assert.equal(result.status,'needs_revision');
 await tick();assert.equal((await readOutlineAttempt(db,G,'soyo',{basisChapter:0})).status,'candidate');assert.equal(await readApprovedOutline(db,G,'soyo'),null);
 const arc=await renderNovelPanel(env,i,'long_arc','0');assert.match(visible(arc),/待人工确认/);
 let p=await click(btn(arc,'大纲候选'));assert.match(visible(p),/揭开虚构系统的来历与代价/);
 p=await click(btn(p,'下一页'));assert.match(visible(p),/消失之谜/);p=await click(btn(p,'下一页'));assert.match(visible(p),/保留下一阶段悬念/);
 const confirmId=btn(p,'确认整份大纲');const hidden=await handleNovelPanelInteraction(env,{...i,member:{user:{id:'654321098765432109'}},data:{custom_id:confirmId}});assert.doesNotMatch(visible(hidden),/揭开虚构系统的来历与代价/);
 p=await click(confirmId);assert.match(visible(p),/确认整份大纲/);p=await click(btn(p,'确认'));assert.match(visible(p),/已确认长期大纲/);
 assert.deepEqual((await readApprovedOutline(db,G,'soyo')).outline,candidate);
 assert.equal((await readOutlineAttempt(db,G,'soyo',{basisChapter:0})).status,'committed');
 assert.equal(await readDailyStatus(db,G,'soyo'),null);
 assert.equal((await tick()).status,'before_cutoff');
 const later=await runNovelDailyTick(env,{now:Date.UTC(2027,0,1,10)});assert.equal(later.status,'plan_queued');
 const planner=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(later.jobId).brief);assert.equal(planner.continuity.outline_revision,1);
});
test('initial approved first chapter is never rewritten or published by historical bootstrap or outline job',async()=>{
 const {db,sqlite,env,i,click,old}=await setup({approved:true});const tick=()=>runNovelDailyTick(env,{now:DAY});
 const pending=await tick();assert.equal(pending.status,'long_backfill_pending');
 let purpose;const result=await runWritingJob(env,async(url,o)=>{const req=JSON.parse(o.body);assert.equal(req.model,'pg-gemini-helium');purpose=JSON.parse(req.messages[1].content).purpose;return reply({chapter:1,events:[{op:'introduce',label:'奖励礼盒',question:'奖励礼盒里有什么？',evidence:'奖励礼盒仍未解封。'}]});});
 assert.equal(result.status,'draft');assert.equal(purpose,BACKFILL_PURPOSE);await tick();
 assert.deepEqual(await readNovelChapter(db,G,'soyo',1),old);assert.equal(await readDailyStatus(db,G,'soyo'),null);
 const hist=await readHistoricalBackfillStatus(db,G,'soyo');
 assert.equal(hist.status,'human_review');assert.equal((await readForeshadowingLedger(db,G,'soyo')).rows.length,0);
 let page=await renderNovelPanel(env,i,'long_backfill','0');assert.match(visible(page),/奖励礼盒仍未解封/);
 page=await click(btn(page,'确认全部伏笔'));page=await click(btn(page,'确认'));assert.match(visible(page),/已处理第一章历史伏笔/);
 assert.equal((await readForeshadowingLedger(db,G,'soyo')).rows[0].label,'奖励礼盒');
 assert.equal((await tick()).status,'long_outline_pending');
 assert.equal(sqlite.prepare("SELECT count(*) n FROM ai_writing_jobs WHERE id LIKE 'novel-outline-%'").get().n,1);
 assert.equal(sqlite.prepare('SELECT chapter_no FROM community_novels WHERE guild_id=? AND id=?').get(G,'soyo').chapter_no,1);
});
test('reserved long-job prefix is fail-closed and cannot call an ordinary model',async()=>{
 const {sqlite,env}=await setup();
 sqlite.prepare("INSERT INTO ai_writing_jobs(id,brief,status,created_at,updated_at) VALUES(?,?,'queued',0,0)").run('novel-outline-00000000-0000-4000-8000-000000000001',JSON.stringify({purpose:OUTLINE_PURPOSE,requirements:'JSON',locked_facts:['scope']}));
 let calls=0;const r=await runWritingJob(env,async()=>{calls++;throw Error('must not fetch');});assert.equal(calls,0);assert.equal(r.status,'blocked');assert.equal(r.error,'invalid_outline_scope');
});

test('legacy approved source mismatch skips unsafe backfill without starving the initial approved-outline candidate',async()=>{
 const {db,sqlite,env,old}=await setup({approved:true});const tick=()=>runNovelDailyTick(env,{now:DAY});
 // A legacy archive can lack matching source proof. Never backfill from different prose.
 sqlite.prepare("UPDATE ai_writing_jobs SET draft=? WHERE id=(SELECT job_id FROM community_novel_chapters WHERE guild_id=? AND novel_id='soyo' AND chapter_no=1)").run('{}',G);
 assert.equal((await tick()).status,'long_outline_pending');
 assert.equal(sqlite.prepare("SELECT count(*) n FROM ai_writing_jobs WHERE id LIKE 'novel-backfill-%'").get().n,0);
 const r=await runWritingJob(env,async(url,o)=>{assert.equal(JSON.parse(JSON.parse(o.body).messages[1].content).purpose,OUTLINE_PURPOSE);return reply(candidate);});assert.equal(r.status,'draft');
 await tick();assert.equal((await readOutlineAttempt(db,G,'soyo',{basisChapter:1})).status,'candidate');
 assert.deepEqual(await readNovelChapter(db,G,'soyo',1),old);assert.equal((await readForeshadowingLedger(db,G,'soyo')).rows.length,0);
});
