import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {initContinuitySchema,saveApprovedOutline} from './community-novel-continuity.mjs';
import {initCastSchema} from './community-novel-cast.mjs';
import {OUTLINE_PURPOSE,OUTLINE_TOKENS,OUTLINE_BRIEF_CHARS,outlineGenerationMode,buildOutlineBrief,parseOutlineCandidate,outlineContextCurrent,readOutlineExcludedAliases,readOutlineJobCandidate} from './community-novel-outline-model.mjs';

const g='g1',other='g2',n='soyo';
const options={authorizedGuild:g};
const plan=()=>({book_goal:'找到静默背后的原因，但群友决议优先。',volumes:[{number:1,title:'约定',start_chapter:1,end_chapter:4,goal:'铺垫与代价',beats:['已经发生的事件','向前提出选择']},{number:2,title:'回响',start_chapter:5,end_chapter:12,goal:'验证规则',beats:['保留长线悬念']}]});
async function fixture(){
 const sql=new DatabaseSync(':memory:');
 const db={prepare(query){let args=[];const stmt={bind(...values){args=values;return stmt;},run(){return Promise.resolve({meta:{changes:Number(sql.prepare(query).run(...args).changes)}});},first(){return Promise.resolve(sql.prepare(query).get(...args)??null);},all(){return Promise.resolve({results:sql.prepare(query).all(...args)});}};return stmt;},async batch(stmts){sql.exec('BEGIN');try{const results=[];for(const stmt of stmts)results.push(await stmt.run());sql.exec('COMMIT');return results;}catch(e){sql.exec('ROLLBACK');throw e;}}};
 sql.exec(`CREATE TABLE community_novels(guild_id TEXT,id TEXT,title TEXT NOT NULL,bible TEXT NOT NULL,canon TEXT NOT NULL,chapter_no INTEGER NOT NULL,pending_job TEXT,PRIMARY KEY(guild_id,id));
 CREATE TABLE community_novel_chapters(guild_id TEXT,novel_id TEXT,chapter_no INTEGER,job_id TEXT UNIQUE,title TEXT NOT NULL,body TEXT NOT NULL,canon TEXT NOT NULL,PRIMARY KEY(guild_id,novel_id,chapter_no));
 CREATE TABLE community_novel_daily_runs(guild_id TEXT,novel_id TEXT,status TEXT);
 CREATE TABLE community_novel_branch_polls(guild_id TEXT,novel_id TEXT,chapter_no INTEGER,options_json TEXT,status TEXT,winner INTEGER);
 CREATE TABLE community_novel_proposals(guild_id TEXT,novel_id TEXT,chapter_no INTEGER,id TEXT,idea TEXT,status TEXT,created_at INTEGER);
 CREATE TABLE ai_writing_jobs(id TEXT PRIMARY KEY,status TEXT,brief TEXT,draft TEXT);`);
 await initContinuitySchema(db);await initCastSchema(db);
 const canon=JSON.stringify({summary:'CameoAlias 路过，WithdrawnAlias 不纳入规划。',world:['系统有代价'],cast:['主角'],threads:['礼盒未开']});
 const bible=JSON.stringify({protagonist:'主角',premise:'系统与生活的反差',style:'热血与喜剧',rules:['不能虚构现实群友'],group_chat_cameos:['CameoAlias'],long_outline_seed:'编辑确认的方向'});
 for(const gid of [g,other])sql.prepare("INSERT INTO community_novels VALUES (?,?,?,?,?,1,NULL)").run(gid,n,'故事',bible,canon);
 const chapter=sql.prepare("INSERT INTO community_novel_chapters VALUES (?,?,?,?,?,?,?)");
 chapter.run(g,n,1,'approved-job','已批准首章','正文：封存礼盒。CameoAlias、WithdrawnAlias、PendingAlias 都不是规划的人物。邮件 mailbox@example.invalid；Authorization: Bearer SecretTokenForTest；https://evil.invalid/secret；<@123456789012345678>。',canon);
 chapter.run(other,n,1,'other-job','别的小说','CROSS_SCOPE_SECRET',canon);
 chapter.run(g,n,2,'not-approved-pointer','越界章','FUTURE_UNAPPROVED_CHAPTER',canon);
 sql.prepare("INSERT INTO community_novel_continuity_settings VALUES (?,?,1,1)").run(g,n);
 sql.prepare("INSERT INTO community_novel_continuity_settings VALUES (?,?,1,1)").run(other,n);
 const profile=JSON.stringify({alias:'ConfirmedNPC',personality:'安静',voice:'简洁',role:'游戏向导',boundaries:{comedy:false,defeat:false,antagonist:false,exit:true},ignored_private:'PRIVATE_FIELD'});
 const cast=sql.prepare("INSERT INTO community_novel_cast VALUES (?,?,?,?,?,?,?,?)");
 cast.run(g,n,'uid-confirmed','ConfirmedNPC',profile,'active','revision',0);
 cast.run(g,n,'uid-withdrawn','WithdrawnAlias','','withdrawn','revision',0);
 cast.run(g,n,'uid-pending','PendingAlias',profile,'pending','revision',0);
 sql.prepare("INSERT INTO community_novel_cast_consents VALUES (?,?,?)").run(g,n,'uid-withdrawn');
 sql.prepare("INSERT INTO community_novel_cast_versions VALUES (?,?,1)").run(g,n);
 const poll=sql.prepare("INSERT INTO community_novel_branch_polls VALUES (?,?,?,?,?,?)");
 poll.run(g,n,1,JSON.stringify(['不选甲','已结算乙','不选丙']),'settled',2);
 poll.run(g,n,2,JSON.stringify(['未结算甲','未结算乙','未结算丙']),'open',1);
 const prop=sql.prepare("INSERT INTO community_novel_proposals VALUES (?,?,?,?,?,?,?)");
 prop.run(g,n,2,'p1','通过的提案','approved',1);
 prop.run(g,n,2,'p2','未通过提案','rejected',2);
 prop.run(other,n,2,'p3','他服提案','approved',3);
 sql.prepare("INSERT INTO community_novel_clue_events VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").run(g,n,1,1,1,'approved-job','introduced','礼盒','礼盒何时打开？','封存礼盒。','礼盒何在',0);
 // correct evidence row uses label/normalized_label/question/evidence
 sql.prepare("UPDATE community_novel_clue_events SET normalized_label='礼盒',question='礼盒何时打开？',evidence='封存礼盒。' WHERE guild_id=?").run(g);
 return {db,sql};
}
test('eligibility is deterministic; only one accepted basis and extend within two chapters',()=>{
 const prior={basis_chapter:1,outline:plan()};
 assert.equal(outlineGenerationMode({enabled:true,chapter:1}), 'initial');
 assert.equal(outlineGenerationMode({enabled:true,chapter:1,prior}),null);
 assert.equal(outlineGenerationMode({enabled:true,chapter:2,prior}), 'revise');
 assert.equal(outlineGenerationMode({enabled:true,chapter:10,prior}), 'extend');
 assert.equal(outlineGenerationMode({enabled:true,chapter:12,prior}), 'extend');
 for(const opts of [{activeBatch:true},{pending:true},{enabled:false}])assert.equal(outlineGenerationMode({enabled:true,chapter:2,prior,...opts}),null);
});
test('initial prompt contains only bounded approved, authorized and settled data',async()=>{
 const {db}=await fixture(),brief=await buildOutlineBrief(db,g,n,options);
 assert.equal(brief.purpose,OUTLINE_PURPOSE);assert.equal(brief.max_tokens,OUTLINE_TOKENS);
 assert.equal(brief.basis_chapter,1);assert.equal(brief.expected_revision,0);assert.equal(brief.cast_version,1);assert.equal(brief.tracking_revision,1);assert.equal(brief.outline_mode,'initial');
 assert.equal(brief.seed_direction,'编辑确认的方向');
 assert.equal(brief.approved_chapters.length,1);assert.equal(brief.foreshadowing.open[0].id,'F-000001');
 assert.deepEqual(brief.settled_mainline,[{chapter:1,decision:'已结算乙'}]);assert.deepEqual(brief.approved_proposals,[{chapter:2,idea:'通过的提案'}]);
 assert.equal(brief.npc_profiles[0].alias,'ConfirmedNPC');assert.equal(brief.npc_profiles[0].boundaries.comedy,false);
 const text=JSON.stringify(brief);assert.ok(text.length<=OUTLINE_BRIEF_CHARS);assert.match(brief.source_fingerprint,/^[a-f0-9]{64}$/);
 for(const denied of ['CROSS_SCOPE_SECRET','FUTURE_UNAPPROVED_CHAPTER','mailbox@example.invalid','SecretTokenForTest','evil.invalid','123456789012345678','CameoAlias','WithdrawnAlias','PendingAlias','PRIVATE_FIELD','uid-confirmed','未结算甲','未通过提案','他服提案','approved-job'])assert.ok(!text.includes(denied),denied);
 assert.equal(await outlineContextCurrent(db,g,n,brief,options),true);
 assert.deepEqual(new Set(await readOutlineExcludedAliases(db,g,n,options)),new Set(['CameoAlias','WithdrawnAlias','PendingAlias']));
});
test('wrong guild/novel refused before ANY DB read; disabled or busy source yields no brief',async()=>{
 const {db,sql}=await fixture();
 const never={prepare(){throw Error('unexpected query')}};
 await assert.rejects(buildOutlineBrief(never,other,n,options),/invalid_outline_scope/);
 await assert.rejects(buildOutlineBrief(never,g,'other',options),/invalid_outline_scope/);
 assert.equal(await outlineContextCurrent(never,other,n,{purpose:OUTLINE_PURPOSE},options),false);
 sql.prepare("UPDATE community_novels SET pending_job='x' WHERE guild_id=?").run(g);
 assert.equal(await buildOutlineBrief(db,g,n,options),null);
 sql.prepare("UPDATE community_novels SET pending_job=NULL WHERE guild_id=?").run(g);
 sql.prepare("INSERT INTO community_novel_daily_runs VALUES (?,?,'active')").run(g,n);
 assert.equal(await buildOutlineBrief(db,g,n,options),null);
 sql.exec("DELETE FROM community_novel_daily_runs; UPDATE community_novel_continuity_settings SET enabled=0 WHERE guild_id='g1'");
 assert.equal(await buildOutlineBrief(db,g,n,options),null);
});
test('fingerprint catches changed canon, votes, ledger and caller-tampered seed',async()=>{
 const {db,sql}=await fixture();
 const orig=await buildOutlineBrief(db,g,n,options);
 assert.equal(await outlineContextCurrent(db,g,n,{...orig,seed_direction:'伪造方向'},options),false);
 sql.exec("UPDATE community_novel_branch_polls SET status='settled' WHERE guild_id='g1' AND chapter_no=2");
 assert.equal(await outlineContextCurrent(db,g,n,orig,options),false);
 const next=await buildOutlineBrief(db,g,n,options);
 sql.exec("UPDATE community_novel_clue_events SET question='另一个问题' WHERE guild_id='g1'");
 assert.equal(await outlineContextCurrent(db,g,n,next,options),false);
 const next2=await buildOutlineBrief(db,g,n,options);
 sql.exec("UPDATE community_novel_cast_versions SET version=2 WHERE guild_id='g1'");
 assert.equal(await outlineContextCurrent(db,g,n,next2,options),false);
});
test('strict complete JSON only, output excludes known aliases and private credentials',async()=>{
 const {db}=await fixture(),brief=await buildOutlineBrief(db,g,n,options),excluded=await readOutlineExcludedAliases(db,g,n,options);
 const raw=JSON.stringify(plan());
 assert.deepEqual(parseOutlineCandidate(raw,brief,{excluded}),plan());
 assert.deepEqual(parseOutlineCandidate('\x60\x60\x60json\n'+raw+'\n\x60\x60\x60',brief,{excluded}),plan());
 for(const bad of ['prefix '+raw,raw+' trailer',raw.slice(0,-1),JSON.stringify({...plan(),body:'不允正文'})])assert.throws(()=>parseOutlineCandidate(bad,brief,{excluded}));
 assert.throws(()=>parseOutlineCandidate(raw,brief),/excluded_aliases/);
 for(const field of ['CameoAlias','WithdrawnAlias','PendingAlias','Bearer fakeapikey','Authorization: Bearer fakeapikey','https://example.invalid','<@123456789012345678>']){
  const p=plan();p.volumes[0].goal=field;
  assert.throws(()=>parseOutlineCandidate(JSON.stringify(p),brief,{excluded}),undefined,field);
 }
 assert.deepEqual(readOutlineJobCandidate({status:'needs_revision',error:'output_length_limit',draft:raw},brief,{excluded}),plan());
 assert.throws(()=>readOutlineJobCandidate({status:'unknown',error:'network_result_unknown_may_be_billed',draft:raw},brief,{excluded}),/job_result/);
 assert.throws(()=>readOutlineJobCandidate({status:'blocked',error:'http_503',draft:raw},brief,{excluded}),/job_result/);
 assert.throws(()=>readOutlineJobCandidate({status:'needs_revision',error:'output_length_limit',draft:raw.slice(0,-2)},brief,{excluded}));
});
test('rolling preserves completed volumes and started boundaries; extension appends bounded future volumes',async()=>{
 const {db,sql}=await fixture();
 await saveApprovedOutline(db,g,n,plan(),{editorApproved:true,expectedRevision:0,expectedChapter:1,expectedCastVersion:1,blockDaily:true});
 assert.equal(await buildOutlineBrief(db,g,n,options),null);
 // Approve chapter progress in the fixture, rather than treating queued raw drafts as canon.
 sql.prepare("UPDATE community_novels SET chapter_no=5 WHERE guild_id=?").run(g);
 sql.prepare("INSERT INTO community_novel_chapters VALUES (?,?,?,?,?,?,?)").run(g,n,5,'job5','第5章','五章正文。','{}');
 const brief=await buildOutlineBrief(db,g,n,options),excluded=await readOutlineExcludedAliases(db,g,n,options);
 assert.equal(brief.outline_mode,'revise');
 assert.equal(brief.seed_direction,null);
 const p=plan();p.volumes[1].goal='根据第5章调整未来目标';
 assert.deepEqual(parseOutlineCandidate(JSON.stringify(p),brief,{excluded}),p);
 p.volumes[0].beats=['重写历史'];assert.throws(()=>parseOutlineCandidate(JSON.stringify(p),brief,{excluded}),/completed_volume/);
 const changed=plan();changed.volumes[1].end_chapter=13;assert.throws(()=>parseOutlineCandidate(JSON.stringify(changed),brief,{excluded}),/volume_boundary/);
 sql.prepare("UPDATE community_novels SET chapter_no=10 WHERE guild_id=?").run(g);
 sql.prepare("INSERT INTO community_novel_chapters VALUES (?,?,?,?,?,?,?)").run(g,n,10,'job10','第10章','十章正文。','{}');
 const extend=await buildOutlineBrief(db,g,n,options);assert.equal(extend.outline_mode,'extend');
 assert.throws(()=>parseOutlineCandidate(JSON.stringify(plan()),extend,{excluded}),/extension/);
 const add=plan();add.volumes.push({number:3,title:'后续',start_chapter:13,end_chapter:20,goal:'承接悬念',beats:['继续故事']});
 assert.deepEqual(parseOutlineCandidate(JSON.stringify(add),extend,{excluded}),add);
 assert.equal(sql.prepare("SELECT COUNT(*) c FROM community_novel_long_outlines").get().c,1);
});
test('historical outline containing revoked metadata fails closed rather than transmitting it',async()=>{
 const {db,sql}=await fixture();
 const unsafe=plan();unsafe.volumes[0].goal='WithdrawnAlias';
 await saveApprovedOutline(db,g,n,unsafe,{editorApproved:true,expectedRevision:0,expectedChapter:1});
 sql.prepare("UPDATE community_novels SET chapter_no=2 WHERE guild_id=?").run(g);
 await assert.rejects(buildOutlineBrief(db,g,n,options),/invalid_outline_prior_sensitive/);
});
test('outline prompt budget is enforced and oversized seed rejected',async()=>{
 const {db,sql}=await fixture();
 sql.prepare("UPDATE community_novel_chapters SET body=? WHERE chapter_no=1 AND guild_id=?").run('长文'.repeat(10000),g);
 const brief=await buildOutlineBrief(db,g,n,options);
 assert.equal(brief.approved_chapters[0].excerpt,true);
 assert.ok(JSON.stringify(brief).length<=OUTLINE_BRIEF_CHARS);
 await assert.rejects(buildOutlineBrief(db,g,n,{...options,seed:'字'.repeat(2401)}),/invalid_outline_seed/);
});
