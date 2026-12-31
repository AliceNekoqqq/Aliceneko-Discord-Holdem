import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createNovel,queueNovelChapter,rejectNovelDraft,approveNovelChapter} from './community-novel.mjs';
import {applyNpc,confirmNpc,getNpc,readCastSnapshot,withdrawNpc} from './community-novel-cast.mjs';
import {initNpcMemorySchema,previewLaunchNpcMemory,ownLaunchNpcMemoryPreview,confirmLaunchNpcMemory,ownLaunchNpcMemory,revokeNpcMemory,readLaunchCastSnapshot,launchNpcMemoryReconcileStatements,launchNovelClaimStatement,launchNovelResultStatement,launchStaleNovelResultStatement,launchNovelJobCurrent,initLaunchMemoryLineageSchema,launchGrantLineageStatements,copyLaunchGrantLineageStatement,launchHistoryCurrent,launchHistoryGuard} from './community-novel-character-memory-launch.mjs';
const G='123456789012345678',H='223456789012345678',U='323456789012345678',V='423456789012345678',N='soyo';
const actor=(guild=G,user=U)=>({guild_id:guild,member:{user:{id:user}},user:{id:V}});
const npc={alias:'绘师',personality:'虚构性格',voice:'测试语气',role:'架空身份'};
function setup(){
 // Deliberately NO ai_long_memory, ai_member_settings, chat or relationship tables.
 const sqlite=new DatabaseSync(':memory:'),log=[];
 const db={prepare(sql){log.push(sql);let args=[];return {bind(...a){args=a;return this;},async first(){return sqlite.prepare(sql).get(...args)||null;},async all(){return {results:sqlite.prepare(sql).all(...args)};},async run(){return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}};}};},async batch(statements){sqlite.exec('BEGIN');try{const result=[];for(const s of statements)result.push(await s.run());sqlite.exec('COMMIT');return result;}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
 return {sqlite,db,log};
}
async function card(db,g=G,n=N,u=U,profile=npc){await createNovel(db,g,n);const p=await applyNpc(db,g,n,u,profile);assert(await confirmNpc(db,g,n,u,p.revision));return (await getNpc(db,g,n,u)).revision;}
async function grant(db,r,{i=actor(),ids=['like:drawing']}={}){
 const p=await previewLaunchNpcMemory(db,i,N,{cardRevision:r,selectedIds:ids});assert.deepEqual(await ownLaunchNpcMemoryPreview(db,i,N,p.previewId),p);
 const accepted=await confirmLaunchNpcMemory(db,i,N,{previewId:p.previewId,cardRevision:r,accepted:true});assert(accepted);return accepted;
}
function noLegacy(log){assert(log.every(sql=>!/ai_(?:long_memory|member_settings|chat_history|channel_chat_history|relationship_notes|relationships)\b/i.test(sql)));}
test('self-selected launch functions never touch ordinary memory schema and mask unrelated/old sources',async()=>{
 const {db,sqlite,log}=setup(),r=await card(db),r2=await card(db,H,N,U);
 await card(db,G,N,V,{...npc,alias:'玩家甲'});
 await assert.rejects(async()=>previewLaunchNpcMemory(db,actor(),N,{source:'personal_memory',cardRevision:r,selectedIds:['like:drawing']}),/invalid_novel_memory_source/);
 const p=await previewLaunchNpcMemory(db,actor(),N,{cardRevision:r,selectedIds:['like:drawing']});
 assert.equal(await ownLaunchNpcMemoryPreview(db,actor(G,V),N,p.previewId),null);
 assert.deepEqual((await readLaunchCastSnapshot(db,G,N)).active.map(x=>x.fictional_interest_hints),[undefined,undefined]);
 assert.equal(await confirmLaunchNpcMemory(db,actor(H,U),N,{previewId:p.previewId,cardRevision:r,accepted:true}),null);
 const a=await confirmLaunchNpcMemory(db,actor(),N,{previewId:p.previewId,cardRevision:r,accepted:true});assert(a);
 await grant(db,r2,{i:actor(H,U),ids:['like:music']});
 const roster=await readLaunchCastSnapshot(db,G,N),owner=await ownLaunchNpcMemory(db,actor(),N);
 assert.equal(owner.grantId,a.grantId);assert.deepEqual(roster.active.find(x=>x.alias===npc.alias).fictional_interest_hints,['喜欢绘画']);
 assert.equal(roster.active.find(x=>x.alias==='玩家甲').fictional_interest_hints,undefined);
 assert.deepEqual((await readLaunchCastSnapshot(db,H,N)).active[0].fictional_interest_hints,['喜欢音乐']);
 assert(!JSON.stringify(roster).includes(U));assert(!JSON.stringify(roster).includes(a.grantId));
 // Simulate an accidental prototype preview/record. The launch adapter never reads
 // the old ordinary source tables or permits this legacy preview to authorize.
 sqlite.prepare("UPDATE community_novel_memory_imports SET source='personal_memory' WHERE grant_id=?").run(a.grantId);
 const p2=await previewLaunchNpcMemory(db,actor(),N,{cardRevision:r,selectedIds:['like:music']});
 sqlite.prepare("UPDATE community_novel_memory_previews SET source='personal_memory' WHERE preview_id=?").run(p2.previewId);
 assert.equal(await ownLaunchNpcMemoryPreview(db,actor(),N,p2.previewId),null);
 assert.equal(await confirmLaunchNpcMemory(db,actor(),N,{previewId:p2.previewId,cardRevision:r,accepted:true}),null);
 assert.deepEqual((await readLaunchCastSnapshot(db,G,N)).active.map(x=>x.fictional_interest_hints),[undefined,undefined]);
 assert.equal(await ownLaunchNpcMemory(db,actor(),N),null);
 noLegacy(log);
});
test('one-query cast snapshot has exactly one observed version; old versions cannot queue after authorization change',async()=>{
 const {db,log}=setup(),r=await card(db);
 const before=await readLaunchCastSnapshot(db,G,N);assert.equal(before.active[0].fictional_interest_hints,undefined);
 const a=await grant(db,r),after=await readLaunchCastSnapshot(db,G,N,{initialized:true,includeGrantRefs:true});
 assert.deepEqual(after.grantRefs,[{alias:npc.alias,grantId:a.grantId}]);assert(!JSON.stringify(after.active).includes(a.grantId));
 assert.equal(after.version,before.version+1);assert.deepEqual(after.active[0].fictional_interest_hints,['喜欢绘画']);
 assert.equal(after.version,(await readCastSnapshot(db,G,N)).version);
 await assert.rejects(queueNovelChapter(db,G,N,'',{expectedCastVersion:before.version}),/novel_cast_changed/);
 const queries=log.filter(s=>s.includes('SELECT COALESCE((SELECT version FROM community_novel_cast_versions')&&s.includes('i.facts'));
 assert(queries.length>=2);assert(queries.every(s=>s.includes("i.card_revision=c.revision AND i.source='self_selected'")));
 assert(await revokeNpcMemory(db,actor(),N,a.grantId));
 const revoked=await readLaunchCastSnapshot(db,G,N,{initialized:true,includeGrantRefs:true});assert.deepEqual(revoked.grantRefs,[]);
 assert.equal(revoked.version,after.version+1);assert.equal(revoked.active[0].fictional_interest_hints,undefined);
 await assert.rejects(queueNovelChapter(db,G,N,'',{expectedCastVersion:after.version}),/novel_cast_changed/);
 noLegacy(log);
});
test('stale claim rejected; current claim works; stale in-flight response does not overwrite existing audit data',async()=>{
 const {db,sqlite,log}=setup(),r=await card(db),a=await grant(db,r);
 let j=await queueNovelChapter(db,G,N,'',{expectedCastVersion:(await readLaunchCastSnapshot(db,G,N)).version});
 assert(await revokeNpcMemory(db,actor(),N,a.grantId));
 let out=await db.batch([...launchNpcMemoryReconcileStatements(db,G,N),launchNovelClaimStatement(db,G,N,j.jobId)]);
 assert.equal(out.at(-1).meta.changes,0);
 assert.equal(sqlite.prepare('SELECT status,brief FROM ai_writing_jobs WHERE id=?').get(j.jobId).status,'blocked');
 assert(await rejectNovelDraft(db,G,N,j.jobId));
 const b=await grant(db,r);j=await queueNovelChapter(db,G,N,'',{expectedCastVersion:(await readLaunchCastSnapshot(db,G,N)).version});
 out=await db.batch([...launchNpcMemoryReconcileStatements(db,G,N),launchNovelClaimStatement(db,G,N,j.jobId)]);assert.equal(out.at(-1).meta.changes,1);
 assert(await launchNovelJobCurrent(db,G,N,j.jobId));
 // In-flight revoke: preserve previously stored audit payload, but suppress NEW model response.
 const old=sqlite.prepare('SELECT brief,draft FROM ai_writing_jobs WHERE id=?').get(j.jobId);
 assert(await revokeNpcMemory(db,actor(),N,b.grantId));
 assert.equal(await launchNovelJobCurrent(db,G,N,j.jobId),false);
 out=await db.batch([...launchNpcMemoryReconcileStatements(db,G,N),launchNovelResultStatement(db,G,N,j.jobId,{status:'draft',draft:'late response citing revoked hint',error:''}),launchStaleNovelResultStatement(db,G,N,j.jobId)]);
 assert.equal(out.at(-2).meta.changes,0);assert.equal(out.at(-1).meta.changes,1);
 const result=sqlite.prepare('SELECT status,brief,draft,error FROM ai_writing_jobs WHERE id=?').get(j.jobId);
 assert.equal(result.status,'blocked');assert.equal(result.brief,old.brief);assert.equal(result.draft,old.draft);assert.equal(result.error,'novel_cast_changed_request_may_be_billed');
 noLegacy(log);
});
test('successful scoped settlement writes once; foreign job, late unknown response and stale unpublished raw are not overwritten',async()=>{
 const {db,sqlite,log}=setup(),r=await card(db);await card(db,H,N,U);
 const a=await grant(db,r),j=await queueNovelChapter(db,G,N);
 let q=await launchNovelClaimStatement(db,H,N,j.jobId).run();assert.equal(q.meta.changes,0);
 q=await launchNovelClaimStatement(db,G,N,j.jobId).run();assert.equal(q.meta.changes,1);
 q=await launchNovelResultStatement(db,G,N,j.jobId,{status:'draft',draft:'prior draft',error:''}).run();assert.equal(q.meta.changes,1);
 q=await launchNovelResultStatement(db,G,N,j.jobId,{status:'draft',draft:'duplicate',error:''}).run();assert.equal(q.meta.changes,0);
 assert(await revokeNpcMemory(db,actor(),N,a.grantId));assert.equal(await launchNovelJobCurrent(db,G,N,j.jobId),false);
 assert.equal(sqlite.prepare('SELECT draft FROM ai_writing_jobs WHERE id=?').get(j.jobId).draft,'prior draft');
 assert(await rejectNovelDraft(db,G,N,j.jobId));
 const j2=await queueNovelChapter(db,G,N);assert.equal((await launchNovelClaimStatement(db,G,N,j2.jobId).run()).meta.changes,1);
 sqlite.prepare("UPDATE ai_writing_jobs SET status='unknown' WHERE id=?").run(j2.jobId);
 q=await launchNovelResultStatement(db,G,N,j2.jobId,{status:'draft',draft:'late unknown',error:''}).run();assert.equal(q.meta.changes,0);
 q=await launchStaleNovelResultStatement(db,G,N,j2.jobId).run();assert.equal(q.meta.changes,0);
 assert.equal(sqlite.prepare('SELECT status FROM ai_writing_jobs WHERE id=?').get(j2.jobId).status,'unknown');
 noLegacy(log);
});
test('exact grant lineage detects affected accepted history without deleting it or reading ordinary memory',async()=>{
 const {db,sqlite,log}=setup(),r=await card(db);
 await initLaunchMemoryLineageSchema(db);const a=await grant(db,r),snapshot=await readLaunchCastSnapshot(db,G,N,{includeGrantRefs:true});
 const j=await queueNovelChapter(db,G,N,'',{expectedCastVersion:snapshot.version});
 // In integration these statements append to the existing queue transaction.
 const tracked=await db.batch(launchGrantLineageStatements(db,G,N,j.jobId,snapshot.grantRefs));
 assert.equal(tracked[0].meta.changes,1);
 assert.equal(sqlite.prepare('SELECT grant_id FROM community_novel_memory_job_grants WHERE job_id=?').get(j.jobId).grant_id,a.grantId);
 // Simulate a scoped independent reviewer job. Only current lineage is copied.
 const review='novel-review-test';sqlite.prepare('INSERT INTO ai_writing_jobs(id,brief,status,created_at,updated_at) VALUES(?,?,?,?,?)').run(review,'{}','queued',1,1);
 sqlite.prepare('INSERT INTO community_novel_cast_jobs(job_id,guild_id,novel_id,version) VALUES(?,?,?,?)').run(review,G,N,snapshot.version);
 assert.equal((await copyLaunchGrantLineageStatement(db,G,N,j.jobId,review).run()).meta.changes,1);
 assert.equal(sqlite.prepare('SELECT grant_id FROM community_novel_memory_job_grants WHERE job_id=?').get(review).grant_id,a.grantId);
 const draft=JSON.stringify({chapter:1,title:'虚构测试章',body:'这里是模拟稿件，不涉及实际群友。'.repeat(170),canon:{summary:'虚构测试摘要',world:[],cast:[],threads:[]},preview:'测试预告',reward_events:[],branch_options:['继续探索模拟世界','返回测试地点调查','等待系统下一指示']});
 assert.equal((await launchNovelClaimStatement(db,G,N,j.jobId).run()).meta.changes,1);
 assert.equal((await launchNovelResultStatement(db,G,N,j.jobId,{status:'draft',draft,error:''}).run()).meta.changes,1);
 await approveNovelChapter(db,G,N,j.jobId,draft);
 assert(await launchHistoryCurrent(db,G,N,1));
 assert(await revokeNpcMemory(db,actor(),N,a.grantId));
 const replacement=await grant(db,r);assert.notEqual(replacement.grantId,a.grantId);
 assert.equal(await launchHistoryCurrent(db,G,N,1),false);
 assert(await launchHistoryCurrent(db,H,N,1));
 assert(await launchHistoryCurrent(db,G,N,0));
 // Same wording re-authorized with a different token does not silently reauthorize old canon.
 const guard=launchHistoryGuard(G,N,1);
 assert.equal(Number(sqlite.prepare('SELECT CASE WHEN '+guard.sql+' THEN 1 ELSE 0 END AS current').get(...guard.args).current),0);
 assert.equal(sqlite.prepare('SELECT title,body FROM community_novel_chapters WHERE guild_id=? AND novel_id=? AND chapter_no=1').get(G,N).title,'虚构测试章');
 assert.equal(sqlite.prepare('SELECT draft FROM ai_writing_jobs WHERE id=?').get(j.jobId).draft,draft);
 noLegacy(log);
});
