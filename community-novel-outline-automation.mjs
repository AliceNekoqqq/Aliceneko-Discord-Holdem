// Private, opt-in orchestration for long-outline candidates.
// The caller must enforce editor permission and the exact novel guild. No model calls here:
// requests use the existing durable writing queue and a scoped, exact job mapping.
import {normalizeLongOutline,readApprovedOutline} from './community-novel-continuity.mjs';
export const OUTLINE_AUTOMATION_SCHEMA=[
 "CREATE TABLE IF NOT EXISTS community_novel_outline_automation(guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),revision INTEGER NOT NULL CHECK(revision>0),PRIMARY KEY(guild_id,novel_id))",
 "CREATE TABLE IF NOT EXISTS community_novel_outline_attempts(guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,basis_chapter INTEGER NOT NULL CHECK(basis_chapter>=0),job_id TEXT NOT NULL UNIQUE,mode TEXT NOT NULL CHECK(mode IN ('initial','revise','extend')),expected_revision INTEGER NOT NULL,cast_version INTEGER NOT NULL,tracking_revision INTEGER NOT NULL,automation_revision INTEGER NOT NULL,status TEXT NOT NULL CHECK(status IN ('running','candidate','ready_auto','unchanged','committed','failed','rejected')),outline_json TEXT,reason TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(guild_id,novel_id,basis_chapter))"
];
const TABLE='community_novel_outline_attempts', SETTING='community_novel_outline_automation';
const MODELS=()=>import('./community-novel-outline-model.mjs');
const MAX_CHAPTER=99999;
const scope=(g,n)=>{if(typeof g!=='string'||typeof n!=='string'||!/^[\w-]{1,80}$/.test(g)||!/^[\w-]{1,80}$/.test(n))throw Error('invalid_outline_scope');};
const isInt=(v,min=0)=>Number.isSafeInteger(v)&&v>=min;
function guardBrief(b){if(!b||!['initial','revise','extend'].includes(b.outline_mode)||!isInt(b.basis_chapter)||b.basis_chapter>MAX_CHAPTER||!isInt(b.expected_revision)||!isInt(b.cast_version)||!isInt(b.tracking_revision,1)||typeof b.source_fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(b.source_fingerprint))throw Error('invalid_outline_brief');}
const exact=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export async function initOutlineAutomationSchema(db){await db.batch(OUTLINE_AUTOMATION_SCHEMA.map(s=>db.prepare(s)));}
export async function readOutlineAutomation(db,g,n){scope(g,n);const r=await db.prepare("SELECT enabled,revision FROM "+SETTING+" WHERE guild_id=? AND novel_id=?").bind(g,n).first();return {enabled:r?.enabled===1,revision:Number(r?.revision??0)};}
function idleGuard(g,n,chapter){return {sql:" AND EXISTS(SELECT 1 FROM community_novels WHERE guild_id=? AND id=? AND chapter_no=? AND pending_job IS NULL) AND NOT EXISTS(SELECT 1 FROM community_novel_daily_runs WHERE guild_id=? AND novel_id=? AND status='active')",args:[g,n,chapter,g,n]};}
function currentGuard(g,n,row){const idle=idleGuard(g,n,row.basis_chapter);const rolling=(row.mode??row.outline_mode)!=="initial";return {sql:idle.sql+" AND COALESCE((SELECT MAX(revision) FROM community_novel_long_outlines WHERE guild_id=? AND novel_id=?),0)=? AND COALESCE((SELECT version FROM community_novel_cast_versions WHERE guild_id=? AND novel_id=?),0)=? AND EXISTS(SELECT 1 FROM community_novel_continuity_settings WHERE guild_id=? AND novel_id=? AND enabled=1 AND revision=?) AND EXISTS(SELECT 1 FROM "+SETTING+" WHERE guild_id=? AND novel_id=? AND enabled=1 AND revision=?)"+(rolling?" AND EXISTS(SELECT 1 FROM community_novel_branch_polls WHERE guild_id=? AND novel_id=? AND chapter_no=? AND status=\'settled\')":""),args:[...idle.args,g,n,row.expected_revision,g,n,row.cast_version,g,n,row.tracking_revision,g,n,row.automation_revision,...(rolling?[g,n,row.basis_chapter+1]:[])]};}
export async function setOutlineAutomation(db,g,n,{enabled,editorApproved,expectedRevision,expectedChapter}={}){
 scope(g,n);if(editorApproved!==true||typeof enabled!=='boolean'||!isInt(expectedRevision)||!isInt(expectedChapter))throw Error('outline_automation_confirmation_required');
 const prev=await readOutlineAutomation(db,g,n);if(prev.revision!==expectedRevision)throw Error('outline_automation_setting_changed');if(prev.enabled===enabled)return prev;
 const idle=idleGuard(g,n,expectedChapter),track=enabled?" AND EXISTS(SELECT 1 FROM community_novel_continuity_settings WHERE guild_id=? AND novel_id=? AND enabled=1)":"";
 const result=await db.prepare("INSERT INTO "+SETTING+"(guild_id,novel_id,enabled,revision) SELECT ?,?,?,? WHERE COALESCE((SELECT revision FROM "+SETTING+" WHERE guild_id=? AND novel_id=?),0)=?"+idle.sql+track+" ON CONFLICT(guild_id,novel_id) DO UPDATE SET enabled=excluded.enabled,revision=excluded.revision WHERE "+SETTING+".revision=?").bind(g,n,Number(enabled),expectedRevision+1,g,n,expectedRevision,...idle.args,...(enabled?[g,n]:[]),expectedRevision).run();
 if(result.meta?.changes!==1)throw Error('outline_automation_state_changed_or_busy');return {enabled,revision:expectedRevision+1};
}
export async function readOutlineAttempt(db,g,n,{basisChapter}={}){
 scope(g,n);if(basisChapter!==undefined&&!isInt(basisChapter))throw Error('invalid_outline_basis');
 return db.prepare("SELECT * FROM "+TABLE+" WHERE guild_id=? AND novel_id=?"+(basisChapter===undefined?" ORDER BY basis_chapter DESC LIMIT 1":" AND basis_chapter=?")).bind(g,n,...(basisChapter===undefined?[]:[basisChapter])).first();
}
// Append this predicate to both chapter-queue and daily-batch insertion. No model may
// run against a changing outline; failed/rejected revisions can use the previous
// approved horizon, but missing/exhausted horizons always require editor attention.
export function outlineAutomationBlockGuard(g,n,chapter){
 scope(g,n);if(!isInt(chapter)||chapter>MAX_CHAPTER)throw Error('invalid_outline_basis');
 const latest="(SELECT MAX(revision) FROM community_novel_long_outlines WHERE guild_id=? AND novel_id=?)";
 return {sql:" AND (COALESCE((SELECT enabled FROM "+SETTING+" WHERE guild_id=? AND novel_id=?),0)=0 OR COALESCE((SELECT enabled FROM community_novel_continuity_settings WHERE guild_id=? AND novel_id=?),0)=0 OR (EXISTS(SELECT 1 FROM community_novel_long_outlines WHERE guild_id=? AND novel_id=? AND revision="+latest+" AND CAST(json_extract(outline_json,'$.volumes[#-1].end_chapter') AS INTEGER)>? AND (basis_chapter=? OR EXISTS(SELECT 1 FROM "+TABLE+" WHERE guild_id=? AND novel_id=? AND basis_chapter=? AND status IN ('unchanged','committed','failed','rejected')))) AND NOT EXISTS(SELECT 1 FROM "+TABLE+" WHERE guild_id=? AND novel_id=? AND basis_chapter=? AND status IN ('running','candidate','ready_auto'))))",args:[g,n,g,n,g,n,g,n,chapter,chapter,g,n,chapter,g,n,chapter]};
}
// Major edits are intentionally conservative. A started volume's old beats must
// remain in the exact order; no model is allowed to rewrite completed volumes.
// Stable goals/titles/boundaries permit revising only not-started volume beats,
// append-only beats in a started volume, and append-only volumes.
export function classifyOutlineChange(prior,input,basis,{excluded=[]}={}){
 const candidate=normalizeLongOutline(input,{excluded});if(!isInt(basis)||candidate.volumes.at(-1).end_chapter<=basis)throw Error('outline_must_cover_future');
 if(!prior)return {status:'candidate',reason:'initial_outline_confirmation',outline:candidate};
 const prev=normalizeLongOutline(prior);if(exact(prev,candidate))return {status:'unchanged',reason:'outline_unchanged',outline:candidate};
 let major=prev.book_goal!==candidate.book_goal||candidate.volumes.length<prev.volumes.length;
 for(const old of prev.volumes){
  const next=candidate.volumes[old.number-1];
  if(old.end_chapter<=basis){if(!exact(old,next))throw Error('outline_completed_volume_changed');continue;}
  if(old.start_chapter<=basis&&(!next||next.start_chapter!==old.start_chapter||next.end_chapter<basis))throw Error('outline_started_volume_changed');
  if(!next){major=true;continue;}
  if(old.title!==next.title||old.goal!==next.goal||old.start_chapter!==next.start_chapter||old.end_chapter!==next.end_chapter)major=true;
  if(old.start_chapter<=basis&&!old.beats.every((beat,i)=>next.beats[i]===beat))major=true;
 }
 return {status:major?'candidate':'ready_auto',reason:major?'outline_major_change':'outline_future_only',outline:candidate};
}
// An attempt and its exact queue row are one transaction. Duplicate attempts, even
// unknown provider outcomes, can never enqueue another provider call for this basis.
export async function claimOutlineAttempt(db,g,n,brief,{model,jobId}={}){
 scope(g,n);guardBrief(brief);const provider=model||await MODELS(),setting=await readOutlineAutomation(db,g,n);if(!setting.enabled)return null;
 if(!await provider.outlineContextCurrent(db,g,n,brief,{authorizedGuild:g}))return null;
 jobId=jobId||'novel-outline-'+crypto.randomUUID();
 if(!/^novel-outline-[a-f0-9-]{36}$/.test(jobId))throw Error('invalid_outline_job');
 const row={...brief,automation_revision:setting.revision},guard=currentGuard(g,n,row),now=Date.now(),serialized=JSON.stringify(brief);
 if(serialized.length>provider.OUTLINE_BRIEF_CHARS||brief.purpose!==provider.OUTLINE_PURPOSE)throw Error('invalid_outline_brief');
 const [claimed,queued]=await db.batch([
  db.prepare("INSERT INTO "+TABLE+"(guild_id,novel_id,basis_chapter,job_id,mode,expected_revision,cast_version,tracking_revision,automation_revision,status,created_at,updated_at) SELECT ?,?,?,?,?,?,?,?,?,'running',?,? WHERE 1=1"+guard.sql+" ON CONFLICT DO NOTHING").bind(g,n,brief.basis_chapter,jobId,brief.outline_mode,brief.expected_revision,brief.cast_version,brief.tracking_revision,setting.revision,now,now,...guard.args),
  db.prepare("INSERT INTO ai_writing_jobs(id,brief,status,created_at,updated_at) SELECT ?,?,'queued',?,? WHERE changes()=1 AND EXISTS(SELECT 1 FROM "+TABLE+" WHERE guild_id=? AND novel_id=? AND basis_chapter=? AND job_id=? AND status='running')").bind(jobId,serialized,now,now,g,n,brief.basis_chapter,jobId)
 ]);
 if(claimed.meta?.changes!==1)return null;if(queued.meta?.changes!==1)throw Error('outline_job_not_queued');
 return readOutlineAttempt(db,g,n,{basisChapter:brief.basis_chapter});
}
async function readAttemptJob(db,g,n,row){
 return db.prepare("SELECT j.id,j.brief,j.status,j.draft,j.error FROM ai_writing_jobs j JOIN "+TABLE+" a ON a.job_id=j.id WHERE a.guild_id=? AND a.novel_id=? AND a.basis_chapter=? AND a.job_id=?").bind(g,n,row.basis_chapter,row.job_id).first();
}
function matches(row,brief){return row&&brief&&row.basis_chapter===brief.basis_chapter&&row.mode===brief.outline_mode&&row.expected_revision===brief.expected_revision&&row.cast_version===brief.cast_version&&row.tracking_revision===brief.tracking_revision;}
async function isCurrent(db,g,n,row,brief,provider){
 const setting=await readOutlineAutomation(db,g,n);
 if(!setting.enabled||setting.revision!==row.automation_revision||!matches(row,brief))return false;
 if(row.mode!=='initial'&&!await db.prepare("SELECT 1 AS settled FROM community_novel_branch_polls WHERE guild_id=? AND novel_id=? AND chapter_no=? AND status='settled'").bind(g,n,row.basis_chapter+1).first())return false;
 return !!await provider.outlineContextCurrent(db,g,n,brief,{authorizedGuild:g});
}
export async function scopedOutlineRole(env,jobId,brief,{model}={}){
 const g=String(env.COMMUNITY_NOVEL_TEST_GUILD_ID||''),n='soyo',db=env.CHAT_DB;
 if(env.COMMUNITY_NOVEL_ENABLED!=='1'||!/^\d{17,20}$/.test(g)||!db||typeof jobId!=='string'||!/^novel-outline-[a-f0-9-]{36}$/.test(jobId))return false;
 try{guardBrief(brief);const provider=model||await MODELS();if(brief.purpose!==provider.OUTLINE_PURPOSE)return false;
  const row=await readOutlineAttempt(db,g,n,{basisChapter:brief.basis_chapter});if(row?.status!=='running'||row.job_id!==jobId)return false;
  const j=await readAttemptJob(db,g,n,row);if(j?.status!=='requesting'||j.brief!==JSON.stringify(brief))return false;
  return !!await isCurrent(db,g,n,row,brief,provider);
 }catch{return false;}
}
const eligibleJob=j=>j?.status==='draft'&&(j.error===undefined||j.error==='')||j?.status==='needs_revision'&&j.error==='output_length_limit';
const FAILURE=new Set(['outline_context_changed','outline_invalid_response','outline_job_missing','outline_provider_blocked','outline_provider_unknown','outline_not_configured']);
export async function failOutlineAttempt(db,g,n,{basisChapter,jobId,reason}={}){
 scope(g,n);if(!isInt(basisChapter)||typeof jobId!=='string'||!FAILURE.has(reason))throw Error('invalid_outline_failure');
 await db.prepare("UPDATE "+TABLE+" SET status='failed',outline_json=NULL,reason=?,updated_at=? WHERE guild_id=? AND novel_id=? AND basis_chapter=? AND job_id=? AND status IN ('running','candidate','ready_auto')").bind(reason,Date.now(),g,n,basisChapter,jobId).run();
 return readOutlineAttempt(db,g,n,{basisChapter});
}
// Model output is read from the exact mapped queue row, not accepted from UI text.
// A valid complete object at a length stop is usable; actual truncation is terminal.
export async function finishOutlineAttempt(db,g,n,{basisChapter,jobId,model}={}){
 scope(g,n);const provider=model||await MODELS(),row=await readOutlineAttempt(db,g,n,{basisChapter});
 if(!row||row.job_id!==jobId)throw Error('outline_attempt_missing');if(row.status!=='running')return row;
 const fail=reason=>failOutlineAttempt(db,g,n,{basisChapter,jobId,reason}),j=await readAttemptJob(db,g,n,row);
 if(!j)return fail('outline_job_missing');
 if(j.status==='queued'||j.status==='requesting')return row;
 if(j.status==='unknown')return fail('outline_provider_unknown');
 if(!eligibleJob(j))return fail('outline_provider_blocked');
 let brief,classified;try{
  brief=JSON.parse(j.brief);
  if(!await isCurrent(db,g,n,row,brief,provider))return fail('outline_context_changed');
  const excluded=await provider.readOutlineExcludedAliases(db,g,n,{authorizedGuild:g});
  const normalized=provider.parseOutlineCandidate(j.draft,brief,{excluded});
  const before=await readApprovedOutline(db,g,n);
  classified=classifyOutlineChange(before?.outline??null,normalized,basisChapter,{excluded});
 }catch(e){if(e instanceof SyntaxError||/^invalid_|^outline_|^duplicate_/.test(e?.message||''))return fail('outline_invalid_response');throw e;}
 const guard=currentGuard(g,n,row),candidate=classified.status==='unchanged'?null:JSON.stringify(classified.outline);
 const result=await db.prepare("UPDATE "+TABLE+" SET status=?,outline_json=?,reason=?,updated_at=? WHERE guild_id=? AND novel_id=? AND basis_chapter=? AND job_id=? AND status='running' AND EXISTS(SELECT 1 FROM ai_writing_jobs WHERE id=? AND status=? AND brief=? AND draft=? AND error=?)"+guard.sql).bind(classified.status,candidate,classified.reason,Date.now(),g,n,basisChapter,jobId,jobId,j.status,j.brief,j.draft,j.error,...guard.args).run();
 if(result.meta?.changes!==1){const latest=await readOutlineAttempt(db,g,n,{basisChapter});if(latest?.status!=='running')return latest;return fail('outline_context_changed');}
 return readOutlineAttempt(db,g,n,{basisChapter});
}
// Exact candidate/job/status persisted under the same CAS as the outline revision.
// Unlike normal editor drafts, automated revisions do not need a Discord modal token;
// a human confirmation still identifies the immutable candidate's unique job ID.
export async function commitOutlineAttempt(db,g,n,{basisChapter,jobId,editorApproved=false,model}={}){
 scope(g,n);const provider=model||await MODELS(),row=await readOutlineAttempt(db,g,n,{basisChapter});
 if(!row||row.job_id!==jobId)throw Error('outline_attempt_missing');if(row.status==='committed')return row;
 if(row.status!=='ready_auto'&&!(row.status==='candidate'&&editorApproved===true))throw Error('outline_editor_confirmation_required');
 const job=await readAttemptJob(db,g,n,row);if(!job)throw Error('outline_attempt_missing');if(!eligibleJob(job))throw Error('outline_candidate_changed');
 const brief=JSON.parse(job.brief);
 if(!await isCurrent(db,g,n,row,brief,provider))throw Error('outline_context_changed');
 const excluded=await provider.readOutlineExcludedAliases(db,g,n,{authorizedGuild:g}),before=await readApprovedOutline(db,g,n);
 // Re-parse and compare to the immutable staged row before authorizing a revision.
 const classified=classifyOutlineChange(before?.outline??null,provider.parseOutlineCandidate(job.draft,brief,{excluded}),basisChapter,{excluded});
 if(classified.status!==row.status||JSON.stringify(classified.outline)!==row.outline_json)throw Error('outline_candidate_changed');
 if(classified.status==='candidate'&&editorApproved!==true)throw Error('outline_editor_confirmation_required');
 const guard=currentGuard(g,n,row),revision=row.expected_revision+1,now=Date.now();
 const [insert,update]=await db.batch([
  db.prepare("INSERT INTO community_novel_long_outlines(guild_id,novel_id,revision,basis_chapter,outline_json,created_at) SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM "+TABLE+" WHERE guild_id=? AND novel_id=? AND basis_chapter=? AND job_id=? AND status=? AND outline_json=?) AND EXISTS(SELECT 1 FROM ai_writing_jobs WHERE id=? AND status=? AND brief=? AND draft=? AND error=?)"+guard.sql+" ON CONFLICT DO NOTHING").bind(g,n,revision,basisChapter,row.outline_json,now,g,n,basisChapter,jobId,row.status,row.outline_json,jobId,job.status,job.brief,job.draft,job.error,...guard.args),
  db.prepare("UPDATE "+TABLE+" SET status='committed',reason='',updated_at=? WHERE guild_id=? AND novel_id=? AND basis_chapter=? AND job_id=? AND status=? AND outline_json=? AND changes()=1 AND EXISTS(SELECT 1 FROM community_novel_long_outlines WHERE guild_id=? AND novel_id=? AND revision=? AND basis_chapter=? AND outline_json=?)").bind(now,g,n,basisChapter,jobId,row.status,row.outline_json,g,n,revision,basisChapter,row.outline_json)
 ]);
 if(insert.meta?.changes!==1||update.meta?.changes!==1){const latest=await readOutlineAttempt(db,g,n,{basisChapter});if(latest?.status==='committed'&&latest.job_id===jobId)return latest;throw Error('outline_context_changed');}
 return readOutlineAttempt(db,g,n,{basisChapter});
}
export async function rejectOutlineAttempt(db,g,n,{basisChapter,jobId,editorApproved}={}){
 scope(g,n);if(editorApproved!==true)throw Error('outline_editor_confirmation_required');
 const r=await db.prepare("UPDATE "+TABLE+" SET status='rejected',outline_json=NULL,reason='outline_editor_rejected',updated_at=? WHERE guild_id=? AND novel_id=? AND basis_chapter=? AND job_id=? AND status='candidate'").bind(Date.now(),g,n,basisChapter,jobId).run();
 if(r.meta?.changes!==1)throw Error('outline_candidate_changed');return readOutlineAttempt(db,g,n,{basisChapter});
}
export async function cancelOutlineAttempt(db,g,n,{basisChapter,jobId,editorApproved}={}){
 scope(g,n);if(editorApproved!==true)throw Error('outline_editor_confirmation_required');
 const now=Date.now();
 const [cancelled]=await db.batch([
  db.prepare("UPDATE "+TABLE+" SET status='rejected',outline_json=NULL,reason='outline_editor_rejected',updated_at=? WHERE guild_id=? AND novel_id=? AND basis_chapter=? AND job_id=? AND status IN ('running','candidate','ready_auto')").bind(now,g,n,basisChapter,jobId),
  db.prepare("UPDATE ai_writing_jobs SET status='blocked',error='outline_editor_cancelled',updated_at=? WHERE id=? AND status='queued' AND changes()=1 AND EXISTS(SELECT 1 FROM "+TABLE+" WHERE guild_id=? AND novel_id=? AND basis_chapter=? AND job_id=? AND status='rejected')").bind(now,jobId,g,n,basisChapter,jobId)
 ]);
 if(cancelled.meta?.changes!==1)throw Error('outline_candidate_changed');return readOutlineAttempt(db,g,n,{basisChapter});
}
// Run between batches (before a chapter/daily batch claim). One operation per tick.
// Callers still append outlineAutomationBlockGuard to atomically close the race.
export async function runOutlineAutomationTick(env,{seed=null,model}={}){
 const db=env.CHAT_DB,g=String(env.COMMUNITY_NOVEL_TEST_GUILD_ID||''),n='soyo';
 if(env.COMMUNITY_NOVEL_ENABLED!=='1'||!/^\d{17,20}$/.test(g)||!db)return {status:'outline_disabled',allowChapter:true};
 await initOutlineAutomationSchema(db);
 const setting=await readOutlineAutomation(db,g,n);
 const tracking=await db.prepare("SELECT enabled FROM community_novel_continuity_settings WHERE guild_id=? AND novel_id=?").bind(g,n).first();
 if(!setting.enabled||tracking?.enabled!==1)return {status:'outline_disabled',allowChapter:true};
 const work=await db.prepare("SELECT chapter_no,pending_job FROM community_novels WHERE guild_id=? AND id=?").bind(g,n).first();
 if(!work)return {status:'outline_work_missing',allowChapter:false};
 const basisChapter=work.chapter_no,active=await db.prepare("SELECT 1 AS active FROM community_novel_daily_runs WHERE guild_id=? AND novel_id=? AND status='active'").bind(g,n).first();
 if(work.pending_job||active)return {status:'outline_busy',allowChapter:false};
 const provider=model||await MODELS(),prior=await readApprovedOutline(db,g,n);
 const enough=!!prior&&prior.outline.volumes.at(-1).end_chapter>basisChapter;
 const attempt=await readOutlineAttempt(db,g,n,{basisChapter});
 if(attempt){
  const key={basisChapter,jobId:attempt.job_id,model:provider};
  if(attempt.status==='running'){const result=await finishOutlineAttempt(db,g,n,key);return {status:'outline_'+result.status,allowChapter:false,attempt:result};}
  if(attempt.status==='candidate'){
   const job=await readAttemptJob(db,g,n,attempt);
   if(!job||!await isCurrent(db,g,n,attempt,JSON.parse(job.brief),provider)){const result=await failOutlineAttempt(db,g,n,{...key,reason:'outline_context_changed'});return {status:'outline_failed',allowChapter:false,attempt:result};}
   return {status:'outline_awaiting_editor',allowChapter:false,attempt};
  }
  if(attempt.status==='ready_auto'){
   try{const result=await commitOutlineAttempt(db,g,n,key);return {status:'outline_'+result.status,allowChapter:false,attempt:result};}
   catch(e){if(!['outline_context_changed','outline_candidate_changed'].includes(e.message))throw e;const result=await failOutlineAttempt(db,g,n,{...key,reason:'outline_context_changed'});return {status:'outline_failed',allowChapter:false,attempt:result};}
  }
  return {status:enough?'outline_ready':'outline_editor_required',allowChapter:enough,attempt};
 }
 if(prior?.basis_chapter===basisChapter&&enough)return {status:'outline_ready',allowChapter:true};
 if(prior&&!await db.prepare("SELECT 1 AS settled FROM community_novel_branch_polls WHERE guild_id=? AND novel_id=? AND chapter_no=? AND status='settled'").bind(g,n,basisChapter+1).first())return {status:'outline_waiting_settled_vote',allowChapter:false};
 if(!env.GEMINI_WRITER_API_KEY||!env.GEMINI_WRITER_BASE_URL)return {status:'outline_writer_unconfigured',allowChapter:false};
 const brief=await provider.buildOutlineBrief(db,g,n,{authorizedGuild:g,seed});
 if(!brief)return {status:'outline_unavailable',allowChapter:enough&&prior?.basis_chapter===basisChapter};
 const queued=await claimOutlineAttempt(db,g,n,brief,{model:provider});
 return {status:queued?'outline_queued':'outline_not_claimed',allowChapter:false,attempt:queued};
}
