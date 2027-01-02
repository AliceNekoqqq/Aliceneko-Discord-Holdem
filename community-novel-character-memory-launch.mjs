// Launch-only adapter. Public UI/runtime imports ONLY this module, never the experimental
// personal-memory suggestion APIs. Every compiled SQL statement here is self-selected-only.
import {initNpcMemorySchema,npcMemoryChoices,showNpcMemoryFacts,previewNpcMemory,ownNpcMemoryPreview,confirmNpcMemory,cancelNpcMemoryPreview,ownNpcMemory,revokeNpcMemory,reconcileNpcMemory,npcMemoryReconcileStatements} from './community-novel-character-memory.mjs';
import {initCastSchema} from './community-novel-cast.mjs';
const SELF_ONLY=true;
const snow=v=>typeof v==='string'&&/^\d{17,20}$/.test(v);
const key=v=>typeof v==='string'&&/^[\w-]{1,80}$/.test(v);
function scope(g,n){if(!snow(g)||!key(n))throw Error('invalid_novel_memory_scope');}
function jobScope(g,n,job){scope(g,n);if(!key(job)||!job.startsWith('novel-'))throw Error('invalid_novel_memory_job');}
export {npcMemoryChoices,initNpcMemorySchema,cancelNpcMemoryPreview,revokeNpcMemory};
export function previewLaunchNpcMemory(db,i,n,{selectedIds,cardRevision,source='self_selected'}={}){
 if(source!=='self_selected')throw Error('invalid_novel_memory_source');
 return previewNpcMemory(db,i,n,{source:'self_selected',selectedIds,cardRevision},SELF_ONLY);
}
export const ownLaunchNpcMemoryPreview=(db,i,n,previewId)=>ownNpcMemoryPreview(db,i,n,previewId,SELF_ONLY);
export const confirmLaunchNpcMemory=(db,i,n,confirmation)=>confirmNpcMemory(db,i,n,confirmation,SELF_ONLY);
export const ownLaunchNpcMemory=(db,i,n)=>ownNpcMemory(db,i,n,SELF_ONLY);
export const launchNpcMemoryReconcileStatements=(db,g,n)=>npcMemoryReconcileStatements(db,g,n,SELF_ONLY);
export const reconcileLaunchNpcMemory=(db,g,n)=>reconcileNpcMemory(db,g,n,SELF_ONLY);
const versionSQL="COALESCE((SELECT version FROM community_novel_cast_versions WHERE guild_id=? AND novel_id=?),0)";
// Capture original authorized NPC profiles, exclusions, approved fictional hints and
// version in ONE SQL snapshot. The existing queue transaction must still bind that version.
export async function readLaunchCastSnapshot(db,g,n,{initialized=false,includeGrantRefs=false}={}){
 scope(g,n);if(!initialized){await initCastSchema(db);await initNpcMemorySchema(db);}await db.batch(launchNpcMemoryReconcileStatements(db,g,n));
 const rows=(await db.prepare(`SELECT ${versionSQL} AS version,c.alias,c.status,c.profile,EXISTS(SELECT 1 FROM community_novel_cast_consents a WHERE a.guild_id=c.guild_id AND a.novel_id=c.novel_id AND a.user_id=c.user_id) AS previously_confirmed,i.facts,i.grant_id
 FROM (SELECT 1) x LEFT JOIN community_novel_cast c ON c.guild_id=? AND c.novel_id=?
 LEFT JOIN community_novel_memory_imports i ON i.guild_id=c.guild_id AND i.novel_id=c.novel_id AND i.user_id=c.user_id AND c.status='active' AND i.card_revision=c.revision AND i.source='self_selected'
 ORDER BY c.alias`).bind(g,n,g,n).all()).results||[];
 return {version:Number(rows[0]?.version||0),
 active:rows.filter(r=>r.status==='active').map(r=>{const c=JSON.parse(r.profile);delete c.fictional_interest_hints;return r.facts?{...c,fictional_interest_hints:showNpcMemoryFacts(JSON.parse(r.facts)).map(x=>x.text)}:c;}),
 excluded:rows.filter(r=>r.previously_confirmed&&(r.status==='withdrawn'||r.status==='pending')).map(r=>r.alias),
 // This optional metadata is for a database-only lineage sidecar; NEVER serialize it to a model.
 ...(includeGrantRefs?{grantRefs:rows.filter(r=>r.status==='active'&&r.grant_id!=null).map(r=>({alias:r.alias,grantId:r.grant_id}))}:{})};
}
const currentGuard="EXISTS(SELECT 1 FROM community_novel_cast_jobs cj WHERE cj.job_id=? AND cj.guild_id=? AND cj.novel_id=? AND cj.version="+versionSQL+")";
const belongs="EXISTS(SELECT 1 FROM community_novel_cast_jobs cj WHERE cj.job_id=? AND cj.guild_id=? AND cj.novel_id=?)";
const currentArgs=(g,n,jobId)=>[jobId,g,n,g,n];
// Database-only exact-grant lineage. Every launch-aware job, including jobs with zero
// interests, needs a marker proving the entire observed grant set was recorded atomically.
const lineageSchema="CREATE TABLE IF NOT EXISTS community_novel_memory_job_grants(job_id TEXT NOT NULL,guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,grant_id TEXT NOT NULL,PRIMARY KEY(job_id,grant_id))";
const lineageIndex="CREATE INDEX IF NOT EXISTS community_novel_memory_job_grants_scope ON community_novel_memory_job_grants(guild_id,novel_id,job_id)";
const markerSchema="CREATE TABLE IF NOT EXISTS community_novel_memory_job_lineage(job_id TEXT PRIMARY KEY,guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,cast_version INTEGER NOT NULL,expected_grants INTEGER NOT NULL CHECK(expected_grants BETWEEN 0 AND 12))";
export async function initLaunchMemoryLineageSchema(db){await db.batch([db.prepare(lineageSchema),db.prepare(lineageIndex),db.prepare(markerSchema)]);}
const activeGrants=(g,n)=>`FROM community_novel_memory_imports i JOIN community_novel_cast c ON c.guild_id=i.guild_id AND c.novel_id=i.novel_id AND c.user_id=i.user_id WHERE i.guild_id=${g} AND i.novel_id=${n} AND i.source='self_selected' AND c.status='active' AND c.revision=i.card_revision`;
const grantCurrent=a=>`EXISTS(SELECT 1 ${activeGrants(a+'.guild_id',a+'.novel_id')} AND i.grant_id=${a}.grant_id)`;
const grantCount=a=>`(SELECT COUNT(*) FROM community_novel_memory_job_grants l WHERE l.guild_id=${a}.guild_id AND l.novel_id=${a}.novel_id AND l.job_id=${a}.job_id)`;
const noRevokedGrants=a=>`NOT EXISTS(SELECT 1 FROM community_novel_memory_job_grants l WHERE l.guild_id=${a}.guild_id AND l.novel_id=${a}.novel_id AND l.job_id=${a}.job_id AND NOT ${grantCurrent('l')})`;
const lineageComplete=a=>`(${grantCount(a)}=${a}.expected_grants AND ${noRevokedGrants(a)} AND ${a}.expected_grants=(SELECT COUNT(*) ${activeGrants(a+'.guild_id',a+'.novel_id')}))`;
const lineageGuard=`EXISTS(SELECT 1 FROM community_novel_memory_job_lineage m JOIN community_novel_cast_jobs cj ON cj.job_id=m.job_id AND cj.guild_id=m.guild_id AND cj.novel_id=m.novel_id AND cj.version=m.cast_version WHERE m.job_id=? AND m.guild_id=? AND m.novel_id=? AND ${lineageComplete('m')})`;
const historySQL=(limit='')=>`NOT EXISTS(SELECT 1 FROM community_novel_chapters c LEFT JOIN community_novel_memory_job_lineage m ON m.job_id=c.job_id AND m.guild_id=c.guild_id AND m.novel_id=c.novel_id WHERE c.guild_id=? AND c.novel_id=? ${limit}
 AND ((m.job_id IS NOT NULL AND ${grantCount('m')}<>m.expected_grants) OR NOT ${noRevokedGrants('c')}))`;
const launchGuard=`${currentGuard} AND ${lineageGuard} AND ${historySQL()}`;
const launchArgs=(g,n,jobId)=>[...currentArgs(g,n,jobId),jobId,g,n,g,n];
// Only for scoped launch-aware jobs, not generic or pre-launch writing jobs. Include
// reconcile statements first in the SAME batch; invoke provider only if changes===1.
// The marker prevents a missing/partial lineage sidecar from silently allowing a claim.
export function launchNovelClaimStatement(db,g,n,jobId,now=Date.now()){
 jobScope(g,n,jobId);
 return db.prepare("UPDATE ai_writing_jobs SET status='requesting',updated_at=? WHERE id=? AND status='queued' AND "+launchGuard).bind(now,jobId,...launchArgs(g,n,jobId));
}
export function launchNovelResultStatement(db,g,n,jobId,{status,draft,error,now=Date.now()}){
 jobScope(g,n,jobId);
 if(!['draft','needs_revision','blocked','unknown'].includes(status)||typeof draft!=='string'||typeof error!=='string'||(['draft','needs_revision'].includes(status)?!draft.trim():draft!==''))throw Error('invalid_novel_memory_result');
 return db.prepare("UPDATE ai_writing_jobs SET status=?,draft=?,error=?,updated_at=? WHERE id=? AND status='requesting' AND "+launchGuard).bind(status,draft,error,now,jobId,...launchArgs(g,n,jobId));
}
// Preserve previously stored audit text; do NOT store a response that first arrives after
// invalidation. Existing unknown requests remain unknown; no blind resend.
export function launchStaleNovelResultStatement(db,g,n,jobId,now=Date.now()){
 jobScope(g,n,jobId);
 return db.prepare("UPDATE ai_writing_jobs SET status='blocked',error='novel_cast_or_lineage_changed_request_may_be_billed',updated_at=? WHERE id=? AND status='requesting' AND "+belongs+" AND NOT ("+launchGuard+")").bind(now,jobId,jobId,g,n,...launchArgs(g,n,jobId));
}
// Use on launch-aware editor/read surfaces: false means mask raw/derived text, not delete it.
// Pre-launch jobs retain the existing cast-only path; never require a marker retroactively.
export async function launchNovelJobCurrent(db,g,n,jobId){
 jobScope(g,n,jobId);
 const r=await db.prepare("SELECT CASE WHEN "+launchGuard+" THEN 1 ELSE 0 END AS current").bind(...launchArgs(g,n,jobId)).first();return Number(r?.current)===1;
}
// Final pre-fetch check: an interrupted/unknown/blocked job may still have the same roster.
export async function launchNovelRequestingCurrent(db,g,n,jobId){
 jobScope(g,n,jobId);
 const r=await db.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM ai_writing_jobs WHERE id=? AND status='requesting') AND "+launchGuard+" THEN 1 ELSE 0 END AS current").bind(jobId,...launchArgs(g,n,jobId)).first();return Number(r?.current)===1;
}
export function launchGrantLineageStatements(db,g,n,jobId,grantRefs){
 jobScope(g,n,jobId);
 if(!Array.isArray(grantRefs)||grantRefs.length>12||grantRefs.some(r=>!key(r?.grantId))||new Set(grantRefs.map(r=>r.grantId)).size!==grantRefs.length)throw Error('invalid_novel_memory_lineage');
 const ids=grantRefs.map(r=>r.grantId),size=ids.length;
 const exactSet=size?` AND NOT EXISTS(SELECT 1 ${activeGrants('?','?')} AND i.grant_id NOT IN (${ids.map(()=>'?').join(',')}))`:'';
 // Append AFTER the existing guarded writing job + cast job inserts in the SAME batch.
 // The snapshot's cast version must be bound to that job and refs must be EXACTLY the
 // whole active set, even when empty. Without a marker the sending guard denies claim.
 return [
 db.prepare(`INSERT INTO community_novel_memory_job_lineage(job_id,guild_id,novel_id,cast_version,expected_grants)
 SELECT job_id,guild_id,novel_id,version,? FROM community_novel_cast_jobs WHERE job_id=? AND guild_id=? AND novel_id=? AND version=${versionSQL}
 AND (SELECT COUNT(*) ${activeGrants('?','?')})=?${exactSet}
 ON CONFLICT(job_id) DO NOTHING`).bind(size,jobId,g,n,g,n,g,n,size,...(size?[g,n,...ids]:[])),
 db.prepare(`INSERT INTO community_novel_memory_job_grants(job_id,guild_id,novel_id,grant_id)
 SELECT ?,?,?,i.grant_id ${activeGrants('?','?')} AND ${currentGuard}
 AND EXISTS(SELECT 1 FROM community_novel_memory_job_lineage m JOIN community_novel_cast_jobs cj ON cj.job_id=m.job_id AND cj.guild_id=m.guild_id AND cj.novel_id=m.novel_id AND cj.version=m.cast_version WHERE m.job_id=? AND m.guild_id=? AND m.novel_id=? AND m.expected_grants=?)
 ON CONFLICT(job_id,grant_id) DO NOTHING`).bind(jobId,g,n,g,n,...currentArgs(g,n,jobId),jobId,g,n,size)];
}
export function copyLaunchGrantLineageStatements(db,g,n,sourceJobId,targetJobId){
 jobScope(g,n,sourceJobId);jobScope(g,n,targetJobId);
 // Append after any independently guarded reviewer/revision cast-job insertion. Source
 // must have complete current metadata, even if its interest set is empty.
 return [
 db.prepare(`INSERT INTO community_novel_memory_job_lineage(job_id,guild_id,novel_id,cast_version,expected_grants)
 SELECT ?,m.guild_id,m.novel_id,m.cast_version,m.expected_grants FROM community_novel_memory_job_lineage m WHERE m.guild_id=? AND m.novel_id=? AND m.job_id=? AND ${currentGuard} AND ${currentGuard} AND ${lineageGuard}
 ON CONFLICT(job_id) DO NOTHING`).bind(targetJobId,g,n,sourceJobId,...currentArgs(g,n,sourceJobId),...currentArgs(g,n,targetJobId),sourceJobId,g,n),
 db.prepare(`INSERT INTO community_novel_memory_job_grants(job_id,guild_id,novel_id,grant_id)
 SELECT ?,l.guild_id,l.novel_id,l.grant_id FROM community_novel_memory_job_grants l WHERE l.guild_id=? AND l.novel_id=? AND l.job_id=? AND ${currentGuard} AND ${currentGuard} AND ${lineageGuard}
 AND EXISTS(SELECT 1 FROM community_novel_memory_job_lineage m WHERE m.job_id=? AND m.guild_id=? AND m.novel_id=?) AND ${grantCurrent('l')}
 ON CONFLICT(job_id,grant_id) DO NOTHING`).bind(targetJobId,g,n,sourceJobId,...currentArgs(g,n,sourceJobId),...currentArgs(g,n,targetJobId),sourceJobId,g,n,targetJobId,g,n)];
}
// Cumulative canon/tail/history derived from an accepted chapter with a revoked grant or
// incomplete recorded launch sidecar is unsafe to forward as-is: model prose can paraphrase
// interests beyond keywords. Pre-launch chapters without markers stay untouched; do not
// retrofit an invented lineage. An editor-reviewed sanitized checkpoint is future work.
export function launchHistoryGuard(g,n,throughChapter){
 scope(g,n);if(!Number.isSafeInteger(throughChapter)||throughChapter<0)throw Error('invalid_novel_memory_history');
 return {sql:historySQL('AND c.chapter_no<=?'),args:[g,n,throughChapter]};
}
export async function launchHistoryCurrent(db,g,n,throughChapter){
 const guard=launchHistoryGuard(g,n,throughChapter);
 const r=await db.prepare("SELECT CASE WHEN "+guard.sql+" THEN 1 ELSE 0 END AS current").bind(...guard.args).first();return Number(r?.current)===1;
}
