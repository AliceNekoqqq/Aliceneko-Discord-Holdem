import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {initContinuitySchema,readApprovedOutline,saveApprovedOutline,normalizeLongOutline} from './community-novel-continuity.mjs';
import {initOutlineAutomationSchema,readOutlineAutomation,setOutlineAutomation,readOutlineAttempt,claimOutlineAttempt,finishOutlineAttempt,commitOutlineAttempt,scopedOutlineRole,outlineAutomationBlockGuard,runOutlineAutomationTick,cancelOutlineAttempt,classifyOutlineChange} from './community-novel-outline-automation.mjs';

const g='1554411807978819615',n='soyo',g2='1554411807978819616';
const initial=()=>({book_goal:'追查系统秘密，揭晓沉默代价',volumes:[{number:1,title:'静默契约',start_chapter:1,end_chapter:4,goal:'建立契约冲突',beats:['封存奖励','新的选择']} ]});
const appended=()=>({...initial(),volumes:[{...initial().volumes[0],beats:[...initial().volumes[0].beats,'继续探索']} ]});
const extension=()=>({...initial(),volumes:[...initial().volumes,{number:2,title:'裂隙',start_chapter:5,end_chapter:8,goal:'渐进探索',beats:['接续遗留难题']}]});
async function makeFixture(){
 const sql=new DatabaseSync(':memory:');
 const db={prepare(query){let args=[];const s={bind(...values){args=values;return s;},run(){return {meta:{changes:Number(sql.prepare(query).run(...args).changes)}};},first(){return sql.prepare(query).get(...args)??null;},all(){return {results:sql.prepare(query).all(...args)};}};return s;},async batch(stmts){sql.exec('BEGIN');try{const results=stmts.map(stmt=>stmt.run());sql.exec('COMMIT');return results;}catch(e){sql.exec('ROLLBACK');throw e;}}};
 sql.exec("CREATE TABLE community_novels(guild_id TEXT,id TEXT,chapter_no INTEGER NOT NULL,pending_job TEXT,PRIMARY KEY(guild_id,id)); CREATE TABLE ai_writing_jobs(id TEXT PRIMARY KEY,brief TEXT NOT NULL,status TEXT DEFAULT 'queued',draft TEXT NOT NULL DEFAULT '',error TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL); CREATE TABLE community_novel_cast_versions(guild_id TEXT,novel_id TEXT,version INTEGER,PRIMARY KEY(guild_id,novel_id)); CREATE TABLE community_novel_daily_runs(guild_id TEXT,novel_id TEXT,status TEXT); CREATE TABLE community_novel_branch_polls(guild_id TEXT,novel_id TEXT,chapter_no INTEGER,status TEXT,PRIMARY KEY(guild_id,novel_id,chapter_no))");
 sql.prepare("INSERT INTO community_novels VALUES (?,?,1,NULL),(?,?,1,NULL)").run(g,n,g2,n);
 await initContinuitySchema(db);await initOutlineAutomationSchema(db);
 sql.prepare("INSERT INTO community_novel_continuity_settings VALUES (?,?,1,1),(?,?,1,1)").run(g,n,g2,n);
 const provider={
  OUTLINE_PURPOSE:'test outline',OUTLINE_BRIEF_CHARS:24000,
  async buildOutlineBrief(db,guild,novel,{authorizedGuild}){
   if(authorizedGuild!==guild)return null;
   const w=sql.prepare("SELECT chapter_no,pending_job FROM community_novels WHERE guild_id=? AND id=?").get(guild,novel),p=await readApprovedOutline(db,guild,novel),tracking=sql.prepare("SELECT enabled,revision FROM community_novel_continuity_settings WHERE guild_id=? AND novel_id=?").get(guild,novel);
   if(w.pending_job||!tracking?.enabled||p?.basis_chapter===w.chapter_no||sql.prepare("SELECT 1 FROM community_novel_daily_runs WHERE guild_id=? AND novel_id=? AND status='active'").get(guild,novel))return null;
   return {purpose:this.OUTLINE_PURPOSE,basis_chapter:w.chapter_no,outline_mode:!p?'initial':p.outline.volumes.at(-1).end_chapter-w.chapter_no<=2?'extend':'revise',expected_revision:p?.revision??0,cast_version:sql.prepare("SELECT version FROM community_novel_cast_versions WHERE guild_id=? AND novel_id=?").get(guild,novel)?.version??0,tracking_revision:tracking.revision,source_fingerprint:'a'.repeat(64)};
  },
  async outlineContextCurrent(db,guild,novel,brief,{authorizedGuild}){const b=await this.buildOutlineBrief(db,guild,novel,{authorizedGuild});return JSON.stringify(b)===JSON.stringify(brief);},
  async readOutlineExcludedAliases(){return [];},
  parseOutlineCandidate(raw,brief,{excluded}){return normalizeLongOutline(JSON.parse(raw),{excluded});}
 };
 const env={CHAT_DB:db,COMMUNITY_NOVEL_TEST_GUILD_ID:g,COMMUNITY_NOVEL_ENABLED:'1',GEMINI_WRITER_API_KEY:'fake',GEMINI_WRITER_BASE_URL:'https://example.invalid'};
 const tick=()=>runOutlineAutomationTick(env,{model:provider});
 const enable=()=>setOutlineAutomation(db,g,n,{enabled:true,editorApproved:true,expectedRevision:0,expectedChapter:1});
 const advance=(chapter,settle=true)=>{sql.prepare("UPDATE community_novels SET chapter_no=? WHERE guild_id=? AND id=?").run(chapter,g,n);if(settle)sql.prepare("INSERT INTO community_novel_branch_polls VALUES (?,?,?,'settled')").run(g,n,chapter+1);};
 const queue=async()=>{const r=await tick();assert.equal(r.status,'outline_queued');return r.attempt;};
 const draft=(row,outline,status='draft',error='')=>sql.prepare("UPDATE ai_writing_jobs SET status=?,draft=?,error=? WHERE id=?").run(status,typeof outline==='string'?outline:JSON.stringify(outline),error,row.job_id);
 const canChapter=chapter=>{const guard=outlineAutomationBlockGuard(g,n,chapter);return !!sql.prepare("SELECT 1 AS allowed WHERE 1=1"+guard.sql).get(...guard.args);};
 const getAttempt=chapter=>readOutlineAttempt(db,g,n,{basisChapter:chapter});
 const confirm=async row=>commitOutlineAttempt(db,g,n,{basisChapter:row.basis_chapter,jobId:row.job_id,editorApproved:true,model:provider});
 const reject=async row=>cancelOutlineAttempt(db,g,n,{basisChapter:row.basis_chapter,jobId:row.job_id,editorApproved:true});
 const bootstrap=async()=>{await enable();const row=await queue();draft(row,initial());assert.equal((await tick()).status,'outline_candidate');await confirm(row);return row;};
 return {sql,db,provider,env,tick,enable,advance,queue,draft,canChapter,getAttempt,confirm,reject,bootstrap};
}

test('disabled by default; exact opt-in confirmation and tracking required',async()=>{
 const f=await makeFixture();
 assert.deepEqual(await readOutlineAutomation(f.db,g,n),{enabled:false,revision:0});
 assert.deepEqual(await f.tick(),{status:'outline_disabled',allowChapter:true});assert.equal(f.canChapter(1),true);
 await assert.rejects(setOutlineAutomation(f.db,g,n,{enabled:true,expectedRevision:0,expectedChapter:1}),/confirmation/);
 f.sql.prepare("UPDATE community_novel_continuity_settings SET enabled=0 WHERE guild_id=?").run(g);
 await assert.rejects(f.enable(),/changed_or_busy/);
 f.sql.prepare("UPDATE community_novel_continuity_settings SET enabled=1 WHERE guild_id=?").run(g);
 assert.deepEqual(await f.enable(),{enabled:true,revision:1});
 assert.deepEqual(await readOutlineAutomation(f.db,g2,n),{enabled:false,revision:0});
 assert.equal(f.canChapter(1),false);
});
test('initial queue and exact scope, candidate only until explicit human confirmation',async()=>{
 const f=await makeFixture();await f.enable();const a=await f.queue();
 assert.equal((await f.tick()).status,'outline_running');
 assert.equal(a.mode,'initial');assert.equal(a.basis_chapter,1);assert.equal(f.canChapter(1),false);
 const j=f.sql.prepare("SELECT * FROM ai_writing_jobs WHERE id=?").get(a.job_id),brief=JSON.parse(j.brief);
 assert.equal(await scopedOutlineRole(f.env,a.job_id,brief,{model:f.provider}),false);
 f.sql.prepare("UPDATE ai_writing_jobs SET status='requesting' WHERE id=?").run(a.job_id);
 assert.equal(await scopedOutlineRole(f.env,a.job_id,brief,{model:f.provider}),true);
 assert.equal(await scopedOutlineRole({...f.env,COMMUNITY_NOVEL_TEST_GUILD_ID:g2},a.job_id,brief,{model:f.provider}),false);
 assert.equal(await scopedOutlineRole(f.env,a.job_id,{...brief,source_fingerprint:'b'.repeat(64)},{model:f.provider}),false);
 assert.equal(await claimOutlineAttempt(f.db,g,n,brief,{model:f.provider}),null);
 assert.equal(f.sql.prepare("SELECT COUNT(*) c FROM ai_writing_jobs").get().c,1);
 f.draft(a,initial());assert.equal((await f.tick()).status,'outline_candidate');
 assert.equal(await readApprovedOutline(f.db,g,n),null);assert.equal(f.canChapter(1),false);
 assert.equal((await f.tick()).status,'outline_awaiting_editor');
 await assert.rejects(commitOutlineAttempt(f.db,g,n,{basisChapter:1,jobId:a.job_id,model:f.provider}),/editor_confirmation/);
 assert.equal((await f.confirm(a)).status,'committed');
 assert.deepEqual((await readApprovedOutline(f.db,g,n)).outline,initial());assert.equal((await f.tick()).allowChapter,true);assert.equal(f.canChapter(1),true);
 assert.equal((await f.confirm(a)).status,'committed');assert.equal(f.sql.prepare("SELECT COUNT(*) c FROM community_novel_long_outlines").get().c,1);
});
test('unknown initial result is terminal, no same chapter retry, no unsupported horizon',async()=>{
 const f=await makeFixture();await f.enable();const a=await f.queue();
 f.draft(a,'','unknown','network_result_unknown_may_be_billed');
 assert.equal((await f.tick()).status,'outline_failed');
 assert.equal((await f.getAttempt(1)).reason,'outline_provider_unknown');
 assert.equal((await f.tick()).status,'outline_editor_required');assert.equal(f.canChapter(1),false);
 assert.equal(f.sql.prepare("SELECT COUNT(*) c FROM ai_writing_jobs").get().c,1);
});
test('rolling requires settled target vote before queue; no changes during active daily batch',async()=>{
 const f=await makeFixture();await f.bootstrap();f.advance(2,false);
 assert.equal((await f.tick()).status,'outline_waiting_settled_vote');assert.equal(f.canChapter(2),false);
 f.sql.prepare("INSERT INTO community_novel_branch_polls VALUES (?,?,3,'settled')").run(g,n);
 f.sql.prepare("INSERT INTO community_novel_daily_runs VALUES (?,?,'active')").run(g,n);
 assert.equal((await f.tick()).status,'outline_busy');
 await assert.rejects(setOutlineAutomation(f.db,g,n,{enabled:false,editorApproved:true,expectedRevision:1,expectedChapter:2}),/busy/);
 f.sql.exec("DELETE FROM community_novel_daily_runs");
 const a=await f.queue();assert.equal(a.mode,'extend');
 f.draft(a,extension(),'needs_revision','output_length_limit');
 assert.equal((await f.tick()).status,'outline_ready_auto');assert.equal(f.canChapter(2),false);
 assert.equal((await f.tick()).status,'outline_committed');assert.equal(f.canChapter(2),true);
 assert.equal((await readApprovedOutline(f.db,g,n)).revision,2);assert.deepEqual((await readApprovedOutline(f.db,g,n)).outline,extension());
});
test('safe append to started volume, major rewrites require review, completed volumes immutable',async()=>{
 assert.equal(classifyOutlineChange(initial(),appended(),2).status,'ready_auto');
 assert.equal(classifyOutlineChange(initial(),{...initial(),book_goal:'另一个目标'},2).status,'candidate');
 const changed=initial();changed.volumes[0].beats.reverse();
 assert.equal(classifyOutlineChange(initial(),changed,2).status,'candidate');
 const past=extension();past.volumes[0].beats.reverse();
 assert.throws(()=>classifyOutlineChange(extension(),past,4),/completed_volume_changed/);
 const future=extension();future.volumes[1].beats=['修改未开始的节拍'];
 assert.equal(classifyOutlineChange(extension(),future,3).status,'ready_auto');
});
test('major candidate rejected by editor keeps prior horizon and never retries automatically',async()=>{
 const f=await makeFixture();await f.bootstrap();f.advance(2);const a=await f.queue();
 const changed=appended();changed.volumes[0].title='不同标题';f.draft(a,changed);
 assert.equal((await f.tick()).status,'outline_candidate');
 assert.equal((await f.getAttempt(2)).reason,'outline_major_change');assert.equal(f.canChapter(2),false);
 await assert.rejects(cancelOutlineAttempt(f.db,g,n,{basisChapter:2,jobId:a.job_id}),/editor_confirmation/);
 assert.equal((await f.reject(a)).status,'rejected');assert.equal(f.canChapter(2),true);
 assert.equal((await f.tick()).allowChapter,true);assert.equal(f.sql.prepare("SELECT COUNT(*) c FROM ai_writing_jobs").get().c,2);
 assert.equal((await readApprovedOutline(f.db,g,n)).revision,1);
});
test('cast or settled target vote changes invalidate the exact pending attempt',async()=>{
 const f=await makeFixture();await f.bootstrap();f.advance(2);const a=await f.queue();
 f.sql.prepare("INSERT INTO community_novel_cast_versions VALUES (?,?,1)").run(g,n);
 f.draft(a,extension());
 assert.equal((await f.tick()).status,'outline_failed');assert.equal((await f.getAttempt(2)).reason,'outline_context_changed');
 assert.equal(f.canChapter(2),true);assert.equal((await readApprovedOutline(f.db,g,n)).revision,1);
 const f2=await makeFixture();await f2.bootstrap();f2.advance(2);const b=await f2.queue();
 f2.draft(b,extension());assert.equal((await f2.tick()).status,'outline_ready_auto');
 f2.sql.prepare("UPDATE community_novel_branch_polls SET status='tie' WHERE guild_id=?").run(g);
 assert.equal((await f2.tick()).status,'outline_failed');
 assert.equal((await readApprovedOutline(f2.db,g,n)).revision,1);
});
test('exact persisted draft and candidate must match; stale auto opt-in revision fails closed',async()=>{
 const f=await makeFixture();await f.enable();const a=await f.queue();f.draft(a,initial());
 assert.equal((await f.tick()).status,'outline_candidate');
 f.draft(a,appended());await assert.rejects(f.confirm(a),/candidate_changed/);
 f.draft(a,initial(),'unknown','network_result_unknown_may_be_billed');await assert.rejects(f.confirm(a),/candidate_changed/);
 f.draft(a,initial());
 await setOutlineAutomation(f.db,g,n,{enabled:false,editorApproved:true,expectedRevision:1,expectedChapter:1});
 await assert.rejects(f.confirm(a),/context_changed/);assert.equal(await readApprovedOutline(f.db,g,n),null);
 assert.equal(f.canChapter(1),true);
});
test('cancellation of running queued job leaves no further API work',async()=>{
 const f=await makeFixture();await f.enable();const a=await f.queue();
 assert.equal((await f.reject(a)).status,'rejected');
 assert.equal(f.sql.prepare("SELECT status FROM ai_writing_jobs WHERE id=?").get(a.job_id).status,'blocked');
 assert.equal((await f.tick()).status,'outline_editor_required');assert.equal(f.canChapter(1),false);
 assert.equal(f.sql.prepare("SELECT COUNT(*) c FROM ai_writing_jobs").get().c,1);
});
test('malformed provider output is terminal; no regeneration from truncated length output',async()=>{
 const f=await makeFixture();await f.enable();const a=await f.queue();
 f.draft(a,'{"book_goal":','needs_revision','output_length_limit');
 assert.equal((await f.tick()).status,'outline_failed');assert.equal((await f.getAttempt(1)).reason,'outline_invalid_response');
 assert.equal(await readApprovedOutline(f.db,g,n),null);assert.equal((await f.tick()).allowChapter,false);
});
test('expired approved horizon blocks chapter even if extension attempt fails',async()=>{
 const f=await makeFixture();await f.bootstrap();f.advance(4);const a=await f.queue();
 f.draft(a,'','blocked','http_503');
 assert.equal((await f.tick()).status,'outline_failed');assert.equal((await f.tick()).status,'outline_editor_required');assert.equal(f.canChapter(4),false);
});

test('pausing continuity tracking disables automation guard without changing the saved outline',async()=>{
 const f=await makeFixture();await f.bootstrap();f.advance(2,false);
 assert.equal(f.canChapter(2),false);
 f.sql.prepare("UPDATE community_novel_continuity_settings SET enabled=0,revision=revision+1 WHERE guild_id=?").run(g);
 assert.equal((await f.tick()).status,'outline_disabled');assert.equal(f.canChapter(2),true);
 assert.equal((await readApprovedOutline(f.db,g,n)).revision,1);
});

test('a human-approved outline already based on current chapter does not trigger redundant generation',async()=>{
 const f=await makeFixture();
 await saveApprovedOutline(f.db,g,n,initial(),{editorApproved:true,expectedRevision:0,expectedChapter:1,expectedCastVersion:0,blockDaily:true});
 await f.enable();
 assert.equal((await f.tick()).status,'outline_ready');
 assert.equal(f.canChapter(1),true);
 assert.equal(f.sql.prepare("SELECT COUNT(*) c FROM ai_writing_jobs").get().c,0);
});
