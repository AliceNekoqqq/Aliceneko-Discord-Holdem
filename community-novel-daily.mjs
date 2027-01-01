// Daily batches are persisted, sequential, and deliberately require human chapter approval.
// No catch-up flood: at most one newly created batch per configured local calendar day.
import {readNovelWork,queueNovelChapter,readNovelDraft,recoverCompleteNovelDraft} from './community-novel.mjs';
import {runEditorialTick} from './community-novel-editorial.mjs';
import {ensureDailyPlan} from './community-novel-planning.mjs';
import {closeNovelProposals} from './community-novel-proposals.mjs';
import {readBranchPoll,openBranchPoll,settleBranchPoll} from './community-novel-branches.mjs';
import {initPublicationSchema,readNovelPublication,publishNovelChapter} from './community-novel-forum.mjs';
import {readApprovedOutline,readContinuitySetting} from './community-novel-continuity.mjs';
import {initOutlineAutomationSchema,readOutlineAutomation,readOutlineAttempt,runOutlineAutomationTick,outlineAutomationBlockGuard} from './community-novel-outline-automation.mjs';
import {runHistoricalBackfillTick} from './community-novel-continuity-backfill.mjs';
const S=[
 "CREATE TABLE IF NOT EXISTS community_novel_daily_runs(guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,day TEXT NOT NULL,start_chapter INTEGER NOT NULL,target_chapter INTEGER NOT NULL,publish_at INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'active',created_at INTEGER NOT NULL,completed_at INTEGER,PRIMARY KEY(guild_id,novel_id,day))",
 "CREATE UNIQUE INDEX IF NOT EXISTS community_novel_one_active_daily ON community_novel_daily_runs(guild_id,novel_id) WHERE status='active'"
];
export async function initDailySchema(db){for(const sql of S)await db.prepare(sql).run();}
function integer(raw,def,min,max){const v=raw===undefined||raw===''?def:Number(raw);if(!Number.isInteger(v)||v<min||v>max)throw Error('invalid_daily_config');return v;}
function minutes(raw,def){const v=String(raw||def);if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(v))throw Error('invalid_daily_config');return Number(v.slice(0,2))*60+Number(v.slice(3));}
export function dailySchedule(env,now=Date.now()){
 const offset=integer(env.COMMUNITY_NOVEL_TZ_OFFSET_MIN,480,-720,840),count=integer(env.COMMUNITY_NOVEL_DAILY_CHAPTERS,3,1,5);
 const cutoff=minutes(env.COMMUNITY_NOVEL_DAILY_CUTOFF,'18:00'),publish=minutes(env.COMMUNITY_NOVEL_DAILY_PUBLISH_AT,'20:00');
 if(publish<cutoff)throw Error('invalid_daily_config');
 const shifted=now+offset*60000,d=new Date(shifted),day=d.toISOString().slice(0,10),midnight=Math.floor(shifted/86400000)*86400000-offset*60000;
 return {day,count,cutoffAt:midnight+cutoff*60000,publishAt:midnight+publish*60000};
}
const active=(db,g,n)=>db.prepare("SELECT * FROM community_novel_daily_runs WHERE guild_id=? AND novel_id=? AND status='active'").bind(g,n).first();
export async function readDailyStatus(db,g,n){await initDailySchema(db);return active(db,g,n)||null;}
export async function runNovelDailyTick(env,{now=Date.now(),fetcher=fetch}={}){
 const guild=String(env.COMMUNITY_NOVEL_TEST_GUILD_ID||''),id='soyo',db=env.CHAT_DB;
 if(env.COMMUNITY_NOVEL_ENABLED!=='1'||env.COMMUNITY_NOVEL_DAILY_ENABLED!=='1'||!/^\d{17,20}$/.test(guild)||!db)return {status:'disabled'};
 if(!env.GEMINI_WRITER_API_KEY||!env.GEMINI_WRITER_BASE_URL)return {status:'writer_unconfigured'};
 const plan=dailySchedule(env,now);
 await initDailySchema(db);await initPublicationSchema(db);await initOutlineAutomationSchema(db);
 let work=await readNovelWork(db,guild,id);
 if(!work)return {status:'novel_missing'};
 let run=await active(db,guild,id);
 if(!run){
  // Initial bootstrap runs independently of the release window, but never against an in-flight chapter.
  // Future planning waits for the settled next-chapter vote; old approved outlines stay intact.
  const long=await readOutlineAutomation(db,guild,id),tracking=await readContinuitySetting(db,guild,id);
  const longEnabled=long.enabled&&tracking.enabled;
  const privateSeed=()=>{try{return JSON.parse(work.bible).long_outline_seed??null;}catch{return null;}};
  if(longEnabled&&!work.pending_job){
   // After an attempt has been claimed, process it instead of re-entering backfill.
   // Legacy chapters without exact source proof may legitimately skip historical extraction;
   // the backfill module then reports busy once outline owns this basis.
   if(!await readOutlineAttempt(db,guild,id,{basisChapter:work.chapter_no})){
    const history=await runHistoricalBackfillTick(env);
    if(history?.blocking)return {status:'long_backfill_pending',backfillStatus:history.status};
   }
   if(!await readApprovedOutline(db,guild,id)){
    const outline=await runOutlineAutomationTick(env,{seed:privateSeed()});
    if(!await readApprovedOutline(db,guild,id))return {status:'long_outline_pending',outlineStatus:outline.status};
   }
  }
  if(now<plan.cutoffAt)return {status:'before_cutoff'};
  const today=await db.prepare('SELECT status FROM community_novel_daily_runs WHERE guild_id=? AND novel_id=? AND day=?').bind(guild,id,plan.day).first();
  if(today)return {status:'day_already_completed'};
  if(work.pending_job)return {status:'manual_job_pending'};
  if(work.chapter_no>0){
   const last=await readNovelPublication(db,guild,id,work.chapter_no);
   if(last?.status!=='published')return {status:'prior_chapter_not_published'};
   let poll=await readBranchPoll(db,guild,id,work.chapter_no+1);
   if(!poll){const opened=await openBranchPoll(db,guild,id,work.chapter_no,now);poll=opened.poll;if(!poll)return {status:'next_poll_missing'};}
   if(poll.status==='open')poll=await settleBranchPoll(db,guild,id,work.chapter_no+1,now,6*3600000);
   if(poll?.status==='open')return {status:'voting_window'};
   if(poll?.status==='tie')return {status:'branch_tie'};
   if(poll?.status!=='settled')return {status:'branch_unsettled'};
  }
  if(longEnabled){
   // The cutoff locks proposal results before the long-horizon model samples the decisions.
   await closeNovelProposals(db,guild,id,work.chapter_no+1);
   const outline=await runOutlineAutomationTick(env,{seed:privateSeed()});
   if(outline?.allowChapter===false)return {status:'long_outline_pending',outlineStatus:outline.status};
  }
  const longGuard=outlineAutomationBlockGuard(guild,id,work.chapter_no);
  await db.prepare("INSERT INTO community_novel_daily_runs(guild_id,novel_id,day,start_chapter,target_chapter,publish_at,created_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM community_novels WHERE guild_id=? AND id=? AND chapter_no=? AND pending_job IS NULL)"+longGuard.sql+" ON CONFLICT DO NOTHING").bind(guild,id,plan.day,work.chapter_no,work.chapter_no+plan.count,plan.publishAt,now,guild,id,work.chapter_no,...longGuard.args).run();
  run=await active(db,guild,id);if(!run)return {status:'batch_not_claimed'};
 }
 work=await readNovelWork(db,guild,id);
 if(work.chapter_no<run.target_chapter){
  if(work.pending_job){const draft=await readNovelDraft(db,guild,id);
   if(draft?.status==='needs_revision'&&await recoverCompleteNovelDraft(db,guild,id,work.pending_job,{automatic:true}))return {status:'writer_recovered',day:run.day,chapter:work.chapter_no+1};
   if(draft?.status==='draft'&&env.COMMUNITY_NOVEL_AUTO_REVIEW_ENABLED==='1'){
    const result=await runEditorialTick(env,guild,id,work.pending_job);return {...result,day:run.day,chapter:work.chapter_no+1};
   }
   return {status:draft?.status==='draft'?'awaiting_review':'awaiting_job',jobStatus:draft?.status,day:run.day,chapter:work.chapter_no+1};}
  // One queue action per tick. An explicit human rejection allows regeneration; no automatic retry of uncertain jobs.
  await closeNovelProposals(db,guild,id,work.chapter_no+1);
  let dailyPlan=null,expectedCastVersion,expectedContinuity;
  if(env.COMMUNITY_NOVEL_DAILY_PLAN_ENABLED==='1'){
   const planning=await ensureDailyPlan(env,guild,id,run);
   if(planning.status!=='plan_ready')return {...planning,day:run.day,chapter:work.chapter_no+1};
   const chapterPlan=planning.plan.chapters.find(c=>c.chapter===work.chapter_no+1);
   if(!chapterPlan)return {status:'plan_human_review',reason:'chapter_plan_missing'};
   dailyPlan={...chapterPlan,arc:planning.plan.arc};expectedCastVersion=planning.version;expectedContinuity=planning.continuityVersion||undefined;
  }
  const j=await queueNovelChapter(db,guild,id,'',{maxChapter:run.target_chapter,expectedChapter:work.chapter_no+1,dailyPlan,expectedCastVersion,expectedContinuity});
  return {status:'queued',jobId:j.jobId,day:run.day,chapter:work.chapter_no+1};
 }
 if(work.chapter_no!==run.target_chapter||work.pending_job)return {status:'manual_progress_conflict'};
 if(now<run.publish_at)return {status:'awaiting_publish_time',day:run.day};
 for(let i=run.start_chapter+1;i<=run.target_chapter;i++){
  const p=await readNovelPublication(db,guild,id,i);
  if(p?.status==='published')continue;
  if(p)return {status:'publication_blocked',chapter:i,publicationStatus:p.status};
  if(env.COMMUNITY_NOVEL_AUTO_PUBLISH_ENABLED!=='1'||env.COMMUNITY_NOVEL_PUBLISH_ENABLED!=='1')return {status:'awaiting_manual_publication',chapter:i};
  const published=await publishNovelChapter(env,guild,id,i,fetcher,{includeBranchOptions:i===run.target_chapter});
  return {status:published.status==='published'?'published_one':'publication_blocked',chapter:i,publicationStatus:published.status};
 }
 const opened=await openBranchPoll(db,guild,id,run.target_chapter,now);
 if(!opened.poll)return {status:'next_poll_missing'};
 await db.prepare("UPDATE community_novel_daily_runs SET status='complete',completed_at=? WHERE guild_id=? AND novel_id=? AND day=? AND status='active'").bind(now,guild,id,run.day).run();
 return {status:'completed',day:run.day,nextChapter:run.target_chapter+1};
}
