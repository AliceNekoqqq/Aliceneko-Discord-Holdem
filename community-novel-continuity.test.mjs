import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {initContinuitySchema,normalizeLongOutline,saveApprovedOutline,readApprovedOutline,outlineVersionGuard,readContinuityContext,readForeshadowingLedger,readForeshadowingHistory,prepareForeshadowingApproval,normalizeForeshadowingOperations,readContinuitySetting,setContinuitySetting,stageOutlineCandidate,confirmOutlineCandidate,cancelOutlineCandidate} from './community-novel-continuity.mjs';

function fixture(){
 const sql=new DatabaseSync(':memory:');
 const db={prepare(query){let args=[];const stmt={bind(...values){args=values;return stmt;},run(){return Promise.resolve({meta:{changes:Number(sql.prepare(query).run(...args).changes)}});},first(){return Promise.resolve(sql.prepare(query).get(...args)??null);},all(){return Promise.resolve({results:sql.prepare(query).all(...args)});}};return stmt;},
 async batch(stmts){sql.exec('BEGIN');try{const results=[];for(const stmt of stmts)results.push(await stmt.run());sql.exec('COMMIT');return results;}catch(e){sql.exec('ROLLBACK');throw e;}}};
 sql.exec("CREATE TABLE community_novels(guild_id TEXT,id TEXT,chapter_no INTEGER NOT NULL DEFAULT 0,pending_job TEXT,PRIMARY KEY(guild_id,id)); CREATE TABLE ai_writing_jobs(id TEXT PRIMARY KEY,status TEXT,brief TEXT,draft TEXT); CREATE TABLE community_novel_chapters(guild_id TEXT,novel_id TEXT,chapter_no INTEGER,job_id TEXT UNIQUE,body TEXT,PRIMARY KEY(guild_id,novel_id,chapter_no)); CREATE TABLE community_novel_cast_versions(guild_id TEXT,novel_id TEXT,version INTEGER,PRIMARY KEY(guild_id,novel_id)); CREATE TABLE community_novel_daily_runs(guild_id TEXT,novel_id TEXT,day TEXT,status TEXT); INSERT INTO community_novels(guild_id,id) VALUES ('g1','soyo'),('g2','soyo'),('g1','other');");
 return {db,sql};
}
const g='g1',n='soyo';
const plan=()=>({book_goal:'揭开系统秘密，群友一起见证代价。',volumes:[{number:1,title:'消失之谜',start_chapter:1,end_chapter:2,goal:'建立系统与现实冲突',beats:['寻找失踪原因','逐渐了解代价']},{number:2,title:'回响',start_chapter:3,end_chapter:40,goal:'回收矛盾',beats:['转折与选择']}]});
const line='苏幽璃发现那枚没有署名的徽章。';
const body=(s=line)=>s+'他知道这不是答案。'.repeat(220);
const intro=(label='无名徽章',question='徽章来自何处？',evidence=line)=>({op:'introduce',label,question,evidence});
const advance=(id='F-000001',evidence=line)=>({op:'advance',id,evidence});
const resolve=(id='F-000001',evidence=line)=>({op:'resolve',id,evidence});
async function setup(){const f=fixture();await initContinuitySchema(f.db);return f;}
function approvedOpts(revision=0,chapter=0){return {editorApproved:true,expectedRevision:revision,expectedChapter:chapter};}
async function chapter(db,sql,chapterNo,ops,{jobId='job-'+chapterNo,content=body(),guild=g,novel=n,legacy=false,context}={}){
 context=context??await readContinuityContext(db,guild,novel,chapterNo);
 const brief=JSON.stringify(legacy?{target:chapterNo}:{target:chapterNo,continuity:context});
 const reviewedRaw=JSON.stringify({chapter:chapterNo,body:content,...(legacy?{}:{foreshadowing_events:ops})});
 sql.prepare("INSERT INTO ai_writing_jobs VALUES (?,'draft',?,?)").run(jobId,brief,reviewedRaw);
 sql.prepare("UPDATE community_novels SET pending_job=? WHERE guild_id=? AND id=?").run(jobId,guild,novel);
 return {jobId,reviewedRaw,chapterNo,content,guild,novel};
}
async function approvalStatements(db,c,prepared){
 const {jobId,reviewedRaw,chapterNo,content,guild,novel}=c;
 return [
  db.prepare("INSERT INTO community_novel_chapters(guild_id,novel_id,chapter_no,job_id,body) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM community_novels WHERE guild_id=? AND id=? AND chapter_no=? AND pending_job=?) AND EXISTS(SELECT 1 FROM ai_writing_jobs WHERE id=? AND status='draft' AND draft=?)"+prepared.guard.sql).bind(guild,novel,chapterNo,jobId,content,guild,novel,chapterNo-1,jobId,jobId,reviewedRaw,...prepared.guard.args),
  ...prepared.statements,
  db.prepare("UPDATE community_novels SET pending_job=NULL,chapter_no=? WHERE guild_id=? AND id=? AND pending_job=? AND EXISTS(SELECT 1 FROM community_novel_chapters WHERE guild_id=? AND novel_id=? AND chapter_no=? AND job_id=?)").bind(chapterNo,guild,novel,jobId,guild,novel,chapterNo,jobId)
 ];
}
async function commit(db,c,{excluded=[]}={}){
 const x=await prepareForeshadowingApproval(db,c.guild,c.novel,{jobId:c.jobId,reviewedRaw:c.reviewedRaw,excluded});
 const r=await db.batch(await approvalStatements(db,c,x));
 assert.equal(r[0].meta.changes,1);assert.equal(r.at(-1).meta.changes,1);return x;
}
test('outline explicit approval, CAS and same-operation replay; scope and revision history',async()=>{
 const {db,sql}=await setup();
 await assert.rejects(saveApprovedOutline(db,g,n,plan(),{expectedRevision:0,expectedChapter:0}),/confirmation_required/);
 const first=await saveApprovedOutline(db,g,n,plan(),approvedOpts());assert.equal(first.revision,1);assert.equal(first.existing,false);
 assert.equal((await saveApprovedOutline(db,g,n,plan(),approvedOpts())).existing,true);
 const edited=plan();edited.book_goal='揭晓，但服从群友决议。';
 await assert.rejects(saveApprovedOutline(db,g,n,edited,approvedOpts()),/revision_changed/);
 const second=await saveApprovedOutline(db,g,n,edited,approvedOpts(1));assert.equal(second.revision,2);
 assert.equal((await readApprovedOutline(db,g,n,1)).outline.book_goal,plan().book_goal);
 assert.equal(await readApprovedOutline(db,'g2',n),null);assert.equal(await readApprovedOutline(db,g,'other'),null);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM community_novel_long_outlines").get().n,2);
});
test('outline rejects malformed ranges, extra fields, secrets and withdrawn names',async()=>{
 const {db}=await setup();let p=plan();p.volumes[1].start_chapter=4;
 assert.throws(()=>normalizeLongOutline(p),/volume_order/);
 p=plan();p.secret='not allowed';assert.throws(()=>normalizeLongOutline(p),/invalid_long_outline/);
 p=plan();p.book_goal='A user <@123456789012345678>';assert.throws(()=>normalizeLongOutline(p),/invalid_book_goal/);
 p=plan();p.volumes[0].beats=['保留小雪这个旧设定'];await assert.rejects(saveApprovedOutline(db,g,n,p,{...approvedOpts(),excluded:['小雪']}),/invalid_excluded_outline_text/);
});
test('future outline edits disabled during pending requests, keep completed volume unchanged',async()=>{
 const {db,sql}=await setup();
 const p=plan();p.volumes[0].beats.push('小雪当时出现');
 await saveApprovedOutline(db,g,n,p,approvedOpts());
 sql.exec("UPDATE community_novels SET pending_job='x' WHERE guild_id='g1' AND id='soyo'");
 const changed=plan();changed.book_goal='新的终极目标。';
 await assert.rejects(saveApprovedOutline(db,g,n,changed,approvedOpts(1)),/busy/);
 sql.exec("UPDATE community_novels SET pending_job=NULL,chapter_no=2 WHERE guild_id='g1' AND id='soyo'");
 await assert.rejects(saveApprovedOutline(db,g,n,changed,approvedOpts(1,2)),/completed_volume_changed/);
 changed.volumes[0]=p.volumes[0];
 const next=await saveApprovedOutline(db,g,n,changed,{...approvedOpts(1,2),excluded:['小雪']});
 assert.equal(next.revision,2);assert.equal(next.outline.volumes[0].beats.at(-1),'小雪当时出现');
 assert.equal(JSON.stringify(await readContinuityContext(db,g,n,3,{excluded:['小雪']})).includes('小雪'),false);
});
test('outline version guard rejects stale writer claim after outline CAS',async()=>{
 const {db,sql}=await setup();const guard=outlineVersionGuard(g,n,0);
 await saveApprovedOutline(db,g,n,plan(),approvedOpts());
 const r=await db.prepare("UPDATE community_novels SET pending_job='stale' WHERE guild_id=? AND id=? AND pending_job IS NULL"+guard.sql).bind(g,n,...guard.args).run();
 assert.equal(r.meta.changes,0);assert.equal(sql.prepare("SELECT pending_job FROM community_novels WHERE guild_id='g1' AND id='soyo'").get().pending_job,null);
});
test('introduced, active, resolved persist numbered chapter evidence; scope and idempotence',async()=>{
 const {db,sql}=await setup();
 let c=await chapter(db,sql,1,[intro()]);let p=await prepareForeshadowingApproval(db,g,n,c);
 // Merely preparing or accidentally executing guarded append without approved chapter is inert.
 assert.equal((await readForeshadowingLedger(db,g,n)).rows.length,0);
 assert.equal((await db.batch(p.statements))[0].meta.changes,0);
 p=await commit(db,c);assert.equal(p.events[0].id,'F-000001');assert.equal(p.events[0].state,'introduced');
 assert.equal((await db.batch(p.statements))[0].meta.changes,0);
 const lead='那枚徽章上的轨迹和失踪事件逐渐重合。',answer='徽章原来是系统留给他的回程凭证。';
 c=await chapter(db,sql,2,[advance('F-000001',lead)],{content:body(lead)});p=await commit(db,c);assert.equal(p.events[0].state,'active');
 c=await chapter(db,sql,3,[resolve('F-000001',answer)],{content:body(answer)});p=await commit(db,c);assert.equal(p.events[0].state,'resolved');
 const rows=(await readForeshadowingLedger(db,g,n)).rows;assert.equal(rows.length,1);assert.equal(rows[0].state,'resolved');assert.equal(rows[0].introduced_chapter,1);assert.equal(rows[0].last_chapter,3);
 const history=await readForeshadowingHistory(db,g,n,'F-000001');assert.deepEqual(history.rows.map(r=>[r.chapter_no,r.state,r.evidence]),[[1,'introduced',line],[2,'active',lead],[3,'resolved',answer]]);
 assert.deepEqual((await readForeshadowingLedger(db,'g2',n)).rows,[]);assert.deepEqual((await readForeshadowingLedger(db,g,'other')).rows,[]);
 c=await chapter(db,sql,4,[advance()]);await assert.rejects(commit(db,c),/clue_not_in_prompt/);
 assert.equal((await readForeshadowingLedger(db,g,n)).rows[0].state,'resolved');
});
test('candidate requires exact body evidence and safe unique operation shape',()=>{
 assert.throws(()=>normalizeForeshadowingOperations([intro('甲','问题？','正文不存在')],body()),/evidence_not_in_body/);
 assert.throws(()=>normalizeForeshadowingOperations([advance('F-000000')],body()),/invalid_clue_id/);
 assert.throws(()=>normalizeForeshadowingOperations([advance(),resolve()],body()),/duplicate_clue_operation/);
 assert.throws(()=>normalizeForeshadowingOperations([intro('徽章'),intro('徽章 ')],body()),/duplicate_clue_label/);
 assert.throws(()=>normalizeForeshadowingOperations([{...intro(),id:'F-000666'}],body()),/invalid_clue_operation/);
 assert.throws(()=>normalizeForeshadowingOperations([intro('绝 对只挥拳之入')],body()),/invalid_clue_label/);
 assert.throws(()=>normalizeForeshadowingOperations([intro('秘密小雪')],body(),{excluded:['小雪']}),/invalid_clue_label/);
});
test('rejected, stale and altered candidate never modifies ledger; exact repeat label blocked',async()=>{
 const {db,sql}=await setup();
 let c=await chapter(db,sql,1,[intro()]);const p=await prepareForeshadowingApproval(db,g,n,c);
 sql.prepare("UPDATE community_novels SET pending_job=NULL WHERE guild_id='g1' AND id='soyo'").run();
 const r=await db.batch(await approvalStatements(db,c,p));assert.equal(r[0].meta.changes,0);assert.equal(r[1].meta.changes,0);
 assert.deepEqual((await readForeshadowingLedger(db,g,n)).rows,[]);
 c=await chapter(db,sql,1,[intro()],{jobId:'retry-book'});await assert.rejects(prepareForeshadowingApproval(db,g,n,{...c,reviewedRaw:c.reviewedRaw+' '}),/draft_changed/);await commit(db,c);
 c=await chapter(db,sql,2,[intro()]);await assert.rejects(commit(db,c),/duplicate_clue_label/);
 assert.equal((await readForeshadowingLedger(db,g,n)).rows.length,1);
});
test('ledger changes roll back together with chapter and pending pointer on batch error',async()=>{
 const {db,sql}=await setup();
 const c=await chapter(db,sql,1,[intro()]);const p=await prepareForeshadowingApproval(db,g,n,c);
 const stmts=await approvalStatements(db,c,p);stmts.push(db.prepare("INSERT INTO community_novel_chapters VALUES ('g1','soyo',1,'duplicate','bad')"));
 await assert.rejects(db.batch(stmts));
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM community_novel_chapters").get().n,0);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM community_novel_clue_events").get().n,0);
 assert.equal(sql.prepare("SELECT pending_job FROM community_novels WHERE guild_id='g1' AND id='soyo'").get().pending_job,c.jobId);
});
test('legacy pending draft remains valid with no events and no additional version guard',async()=>{
 const {db,sql}=await setup();
 const c=await chapter(db,sql,1,undefined,{legacy:true});const p=await commit(db,c);
 assert.equal(p.guard.sql,'');assert.equal(p.statements.length,0);
 const d=await chapter(db,sql,2,[intro()]);await commit(db,d);assert.equal((await readForeshadowingLedger(db,g,n)).rows[0].introduced_chapter,2);
});
test('prompt retrieval bounded, old clue retained, revoked alias never returned',async()=>{
 const {db,sql}=await setup();
 const p=plan();p.book_goal='小雪原本有安排，后续服从实际批准';p.volumes[0].beats.push('小雪的约定');
 await saveApprovedOutline(db,g,n,p,approvedOpts());
 let c=await chapter(db,sql,1,[intro('小雪的秘密'),intro('旧日徽章'),intro('第三个线索')]);await commit(db,c);
 for(let i=2;i<=56;i++){c=await chapter(db,sql,i,[intro('后续线索'+i)]);await commit(db,c);}
 const context=await readContinuityContext(db,g,n,57,{excluded:['小雪'],inputs:['旧日徽章'],maxChars:1200});
 const json=JSON.stringify(context);
 assert.ok(json.length<=1200);assert.equal(context.outline.needs_extension,true);assert.ok(!json.includes('小雪'));assert.ok(context.ledger.some(v=>v.label==='旧日徽章'));
 const ledger=await readForeshadowingLedger(db,g,n,{limit:2,excluded:['小雪']});assert.equal(ledger.rows.length,1);assert.equal(ledger.nextId,'F-000002');
 const next=await readForeshadowingLedger(db,g,n,{afterId:ledger.nextId,limit:2,excluded:['小雪']});assert.equal(next.rows[0].id,'F-000003');
 assert.deepEqual((await readForeshadowingHistory(db,g,n,'F-000001',{excluded:['小雪']})).rows,[]);
});
test('reviewing cannot mutate unseen ID or stale outline',async()=>{
 const {db,sql}=await setup();
 let c=await chapter(db,sql,1,[intro()]);await commit(db,c);
 const context=await readContinuityContext(db,g,n,2);
 c=await chapter(db,sql,2,[advance()],{context:{...context,ledger:[]}});
 await assert.rejects(commit(db,c),/clue_not_in_prompt/);
 sql.exec("UPDATE community_novels SET pending_job=NULL WHERE guild_id='g1' AND id='soyo'");
 await saveApprovedOutline(db,g,n,plan(),approvedOpts(0,1));
 c=await chapter(db,sql,2,[advance()],{context,jobId:'stale-outline-job'});
 await assert.rejects(commit(db,c),/outline_revision_changed/);
});

test('prepared event cannot add a late ledger entry to already approved legacy chapter',async()=>{
 const {db,sql}=await setup();
 const c=await chapter(db,sql,1,[intro()]);const p=await prepareForeshadowingApproval(db,g,n,c);
 const full=await approvalStatements(db,c,p);
 await db.batch([full[0],full.at(-1)]); // simulate code rollback approval without ledger support
 assert.equal(sql.prepare("SELECT chapter_no FROM community_novels WHERE guild_id='g1' AND id='soyo'").get().chapter_no,1);
 assert.equal((await db.batch(p.statements))[0].meta.changes,0);
 assert.deepEqual((await readForeshadowingLedger(db,g,n)).rows,[]);
});

test('conflicting concurrent editor revisions can produce only one next revision',async()=>{
 const {db}=await setup();const a=plan(),b=plan();b.book_goal='另一份待审批方向';
 const settled=await Promise.allSettled([saveApprovedOutline(db,g,n,a,approvedOpts()),saveApprovedOutline(db,g,n,b,approvedOpts())]);
 assert.equal(settled.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(settled.filter(x=>x.status==='rejected').length,1);
 assert.equal((await readApprovedOutline(db,g,n)).revision,1);
});

test('opt-in is explicit and versioned; stale or duplicate control cannot change pending or daily work',async()=>{
 const {db,sql}=await setup();
 assert.deepEqual(await readContinuitySetting(db,g,n),{enabled:false,revision:0});
 await assert.rejects(setContinuitySetting(db,g,n,{enabled:true,expectedRevision:0,expectedChapter:0}),/confirmation_required/);
 const first=await setContinuitySetting(db,g,n,{enabled:true,expectedRevision:0,expectedChapter:0,editorApproved:true,blockDaily:true});
 assert.equal(first.revision,1);assert.equal((await setContinuitySetting(db,g,n,{enabled:true,expectedRevision:0,expectedChapter:0,editorApproved:true,blockDaily:true})).existing,true);
 sql.exec("INSERT INTO community_novel_daily_runs VALUES ('g1','soyo','fixture','active')");
 await assert.rejects(setContinuitySetting(db,g,n,{enabled:false,expectedRevision:1,expectedChapter:0,editorApproved:true,blockDaily:true}),/busy/);
 sql.exec("UPDATE community_novel_daily_runs SET status='complete'");
 sql.exec("UPDATE community_novels SET pending_job='busy' WHERE guild_id='g1' AND id='soyo'");
 await assert.rejects(setContinuitySetting(db,g,n,{enabled:false,expectedRevision:1,expectedChapter:0,editorApproved:true,blockDaily:true}),/busy/);
 sql.exec("UPDATE community_novels SET pending_job=NULL WHERE guild_id='g1' AND id='soyo'");
 assert.equal((await setContinuitySetting(db,g,n,{enabled:false,expectedRevision:1,expectedChapter:0,editorApproved:true,blockDaily:true})).revision,2);
 await assert.rejects(setContinuitySetting(db,g,n,{enabled:true,expectedRevision:0,expectedChapter:0,editorApproved:true,blockDaily:true}),/setting_changed/);
 assert.equal((await readContinuitySetting(db,'g2',n)).enabled,false);
});
test('outline candidate token cannot be guessed, replayed after cancel, shared, or confirmed after cast change',async()=>{
 const {db,sql}=await setup(),opts={expectedRevision:0,expectedChapter:0,expectedCastVersion:0,excluded:[]},editor='editor';
 let p=await stageOutlineCandidate(db,g,n,editor,plan(),opts);assert.equal(await readApprovedOutline(db,g,n),null);
 // Different candidates from same editor replace confirmation only, not the approved outline.
 await cancelOutlineCandidate(db,g,n,editor,p.token);await assert.rejects(confirmOutlineCandidate(db,g,n,editor,p.token,opts),/stale/);
 p=await stageOutlineCandidate(db,g,n,editor,plan(),opts);
 for(let i=0;i<80;i++){
  const token=i%3===0?crypto.randomUUID().replace(/-/g,''):i%3===1?'invalid-'+i:'';
  await assert.rejects(confirmOutlineCandidate(db,g,n,editor,token,opts),/stale|invalid/);
 }
 await assert.rejects(confirmOutlineCandidate(db,g,n,'other',p.token,opts),/stale/);
 await assert.rejects(confirmOutlineCandidate(db,'g2',n,editor,p.token,opts),/stale/);
 sql.exec("INSERT INTO community_novel_cast_versions VALUES ('g1','soyo',1)");
 await assert.rejects(confirmOutlineCandidate(db,g,n,editor,p.token,{...opts,expectedCastVersion:1}),/stale/);
 await assert.rejects(confirmOutlineCandidate(db,g,n,editor,p.token,opts),/stale/); // SQL guard catches mismatched current cast even if caller passed stale snapshot
 const nextOpts={...opts,expectedCastVersion:1};
 p=await stageOutlineCandidate(db,g,n,editor,plan(),nextOpts);
 sql.exec("UPDATE community_novel_outline_candidates SET expires_at=0");
 await assert.rejects(confirmOutlineCandidate(db,g,n,editor,p.token,nextOpts),/stale/);
 p=await stageOutlineCandidate(db,g,n,editor,plan(),nextOpts);
 const final=await confirmOutlineCandidate(db,g,n,editor,p.token,nextOpts);assert.equal(final.revision,1);
 await assert.rejects(confirmOutlineCandidate(db,g,n,editor,p.token,nextOpts),/stale/);assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM community_novel_outline_candidates').get().n,0);
 assert.equal((await readApprovedOutline(db,g,n)).revision,1);
});
test('random malformed and duplicate clue operations never produce an approval event',()=>{
 let rejected=0;
 for(let i=0;i<150;i++){
  const invalids=[
   [{op:'advance',id:'F-'+String(i),evidence:line}],
   [advance(),advance()],
   [{op:'resolve',id:'X-'+String(i).padStart(6,'0'),evidence:line}],
   [{op:'introduce',label:'问题'+i,question:'安全问题？',evidence:'不存在的引用'+i}],
   [{op:'introduce',label:'安全线索',question:'问题？',evidence:line,extra:crypto.randomUUID()}]
  ];
  assert.throws(()=>normalizeForeshadowingOperations(invalids[i%invalids.length],body()));rejected++;
 }
 assert.equal(rejected,150);
});
test('two exact approval preflights serialize: only first transaction commits clue and chapter',async()=>{
 const {db,sql}=await setup();
 const c=await chapter(db,sql,1,[intro()]);const a=await prepareForeshadowingApproval(db,g,n,c),b=await prepareForeshadowingApproval(db,g,n,c);
 const first=await db.batch(await approvalStatements(db,c,a));assert.equal(first[0].meta.changes,1);
 const second=await db.batch(await approvalStatements(db,c,b));assert.equal(second[0].meta.changes,0);assert.equal(second[1].meta.changes,0);assert.equal(second.at(-1).meta.changes,0);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM community_novel_clue_events').get().n,1);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM community_novel_chapters').get().n,1);
});

test('a replaced or cancelled confirmation cannot win after reading its old candidate; exact new token survives',async()=>{
 for(const mode of ['replace','cancel']){
  const {db,sql}=await setup(),opts={expectedRevision:0,expectedChapter:0,expectedCastVersion:0,excluded:[]},editor='editor';
  const original=await stageOutlineCandidate(db,g,n,editor,plan(),opts);
  // Pause only the final two-statement transaction after all preflight reads, before either write.
  let entered,unblock;const reached=new Promise(r=>{entered=r;}),gate=new Promise(r=>{unblock=r;});
  const oldBatch=db.batch;let paused=false;
  db.batch=async stmts=>{if(!paused&&stmts.length===2){paused=true;entered();await gate;}return oldBatch.call(db,stmts);};
  const pending=confirmOutlineCandidate(db,g,n,editor,original.token,opts);pending.catch(()=>{});
  await reached;let replacement=null;
  try{
   if(mode==='replace'){
    const next=plan();next.book_goal='候选B的新方向';replacement=await stageOutlineCandidate(db,g,n,editor,next,opts);
    assert.equal(await cancelOutlineCandidate(db,g,n,editor,original.token),false);
   }else assert.equal(await cancelOutlineCandidate(db,g,n,editor,original.token),true);
  }finally{unblock();}
  await assert.rejects(pending,/outline_confirmation_stale/);assert.equal(await readApprovedOutline(db,g,n),null);
  if(replacement){assert.equal(sql.prepare('SELECT token FROM community_novel_outline_candidates').get().token,replacement.token);assert.equal((await confirmOutlineCandidate(db,g,n,editor,replacement.token,opts)).outline.book_goal,'候选B的新方向');}
  else assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM community_novel_outline_candidates').get().n,0);
 }
});
test('confirmation that expires after preflight cannot approve or consume the expired token',async()=>{
 const {db,sql}=await setup(),opts={expectedRevision:0,expectedChapter:0,expectedCastVersion:0,excluded:[]},editor='editor';
 const original=await stageOutlineCandidate(db,g,n,editor,plan(),opts),expires=Date.now()+1200;
 sql.prepare('UPDATE community_novel_outline_candidates SET expires_at=? WHERE token=?').run(expires,original.token);
 let entered,unblock;const reached=new Promise(r=>{entered=r;}),gate=new Promise(r=>{unblock=r;});
 const oldBatch=db.batch;db.batch=async stmts=>{if(stmts.length===2){entered();await gate;}return oldBatch.call(db,stmts);};
 const pending=confirmOutlineCandidate(db,g,n,editor,original.token,opts);pending.catch(()=>{});
 await Promise.race([reached,pending.then(()=>{throw Error('expired candidate unexpectedly succeeded before gate');},e=>{throw e;})]);try{await new Promise(r=>setTimeout(r,Math.max(0,expires-Date.now()+30)));}finally{unblock();}
 await assert.rejects(pending,/outline_confirmation_stale/);assert.equal(await readApprovedOutline(db,g,n),null);
 const row=sql.prepare('SELECT token,expires_at FROM community_novel_outline_candidates').get();assert.equal(row.token,original.token);assert.equal(row.expires_at,expires);
});
