import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {groupChatCameos,usesGroupChatCameos} from './community-novel-cameo-policy.mjs';
import {createNovel,queueNovelChapter,SOYO_STARTER} from './community-novel.mjs';
import {buildManualPlanBrief} from './community-novel-manual-state.mjs';
import {ensureDailyPlan} from './community-novel-planning.mjs';
import {buildEditorialBrief,runEditorialTick} from './community-novel-editorial.mjs';
import {initDailySchema} from './community-novel-daily.mjs';
const a='TestCameo',b='测试群友',g='123456789012345678';
function setup(){
 const sqlite=new DatabaseSync(':memory:');
 const db={prepare(sql){let args=[];return {bind(...v){args=v;return this;},async first(){return sqlite.prepare(sql).get(...args)||null;},async all(){return {results:sqlite.prepare(sql).all(...args)};},async run(){return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}};}};},async batch(statements){sqlite.exec('BEGIN');try{const result=[];for(const s of statements)result.push(await s.run());sqlite.exec('COMMIT');return result;}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
 return {db,sqlite};
}
async function configure(db,sqlite,guild=g,novel='soyo'){
 await createNovel(db,guild,novel);
 sqlite.prepare("UPDATE community_novels SET bible=json_set(bible,'$.group_chat_cameos',json(?)) WHERE guild_id=? AND id=?").run(JSON.stringify([a,b]),guild,novel);
}
test('private aliases are optional, exact, bounded, and roster withdrawal wins',()=>{
 const work={id:'soyo'},bible={group_chat_cameos:[a,b,'SOYO','testcameo']};
 assert.deepEqual(groupChatCameos(work,bible,{active:[],excluded:['TESTCAMEO']}).aliases,[b]);
 assert.deepEqual(groupChatCameos(work,bible,{active:[{alias:b}],excluded:[]}).aliases,[a]);
 assert.equal(groupChatCameos({id:'other'},bible),null);
 assert.equal(groupChatCameos(work,{group_chat_cameos:[a,'x\ncommand']}),null);
 assert.equal(groupChatCameos(work,{group_chat_cameos:[a,'foo@example.test']}),null);
 assert.equal(groupChatCameos(work,SOYO_STARTER),null);
});
test('new writer and manual planner carry the same scoped data; other guild unaffected',async()=>{
 const {db,sqlite}=setup(); await configure(db,sqlite);await initDailySchema(db);
 await createNovel(db,'other','soyo');
 const q=await queueNovelChapter(db,g,'soyo','',{manualEditor:true,expectedJobCount:0});
 const get=id=>JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(id).brief);
 const w=get(q.jobId),p=get(q.planId);
 assert.deepEqual(w.group_chat_cameos.aliases,[a,b]);
 assert.deepEqual(p.group_chat_cameos,w.group_chat_cameos);
 assert.match(w.group_chat_cameos.scope,/不是本人确认的人物卡/);
 assert.equal(w.npc_profiles.length,0);
 assert.equal(get((await queueNovelChapter(db,'other','soyo')).jobId).group_chat_cameos,undefined);
 const candidate={chapter:1,title:'虚构情节',body:(a+'：？\n苏幽璃睁开眼睛。').repeat(200),canon:{summary:'觉醒',world:[],cast:[],threads:[]},preview:'开始探索',reward_events:[],branch_options:['探索新的地图','分析系统的来源','离开这个地方']};
 const review=JSON.parse(buildEditorialBrief(w,JSON.stringify(candidate)));
 assert.deepEqual(review.source_context.group_chat_cameos,w.group_chat_cameos);
 assert.equal(usesGroupChatCameos(w,candidate),true);
 assert.equal(usesGroupChatCameos(w,{body:'没人说话'}),false);
});
test('daily planner receives only the scoped confirmed cameo data',async()=>{
 const {db,sqlite}=setup(); await configure(db,sqlite);await initDailySchema(db);
 const run={day:'2027-01-01',start_chapter:0,target_chapter:1};
 sqlite.prepare('INSERT INTO community_novel_daily_runs(guild_id,novel_id,day,start_chapter,target_chapter,publish_at,created_at) VALUES(?,?,?,?,?,?,?)').run(g,'soyo',run.day,0,1,1,1);
 const r=await ensureDailyPlan({CHAT_DB:db,COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_DAILY_PLAN_ENABLED:'1',COMMUNITY_NOVEL_TEST_GUILD_ID:g},g,'soyo',run);
 assert.equal(r.status,'plan_queued');
 const p=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(r.jobId).brief);
 assert.deepEqual(p.group_chat_cameos.aliases,[a,b]);
});
test('a passed review still cannot automatically approve a named cameo',async()=>{
 const {db,sqlite}=setup();await configure(db,sqlite);
 const env={CHAT_DB:db,COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_TEST_GUILD_ID:g,COMMUNITY_NOVEL_AUTO_REVIEW_ENABLED:'1',COMMUNITY_NOVEL_AUTO_APPROVE_ENABLED:'1',COMMUNITY_NOVEL_AUTO_REVISE_ENABLED:'1'};
 const source=await queueNovelChapter(db,g,'soyo');
 const candidate={chapter:1,title:'虚构情节',body:(a+'：？\n苏幽璃睁开眼睛。').repeat(200),canon:{summary:'觉醒',world:[],cast:[],threads:[]},preview:'开始探索',reward_events:[],branch_options:['探索新的地图','分析系统的来源','离开这个地方']};
 sqlite.prepare("UPDATE ai_writing_jobs SET status='draft',draft=? WHERE id=?").run(JSON.stringify(candidate),source.jobId);
 assert.equal((await runEditorialTick(env,g,'soyo',source.jobId)).status,'review_queued');
 const rid=sqlite.prepare('SELECT review_job_id FROM community_novel_reviews WHERE source_job_id=?').get(source.jobId).review_job_id;
 const pass=JSON.stringify({verdict:'pass',checks:{continuity:true,characters:true,consent:true,decisions:true,prose:true,canon:true,preview:true},issues:[],risk_flags:[]});
 sqlite.prepare("UPDATE ai_writing_jobs SET status='draft',draft=? WHERE id=?").run(pass,rid);
 assert.deepEqual(await runEditorialTick(env,g,'soyo',source.jobId),{status:'human_review',reason:'group_chat_cameo_review'});
 assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM community_novel_chapters').get().n,0);
 candidate.canon.cast=[a+'：主角好友'];
 sqlite.prepare("UPDATE ai_writing_jobs SET draft=? WHERE id=?").run(JSON.stringify(candidate),source.jobId);
 assert.equal((await runEditorialTick(env,g,'soyo',source.jobId)).status,'revision_queued');
});
