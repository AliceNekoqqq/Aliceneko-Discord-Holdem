import {describeWritingError} from './community-novel-writer-response.mjs';
// Explicit single-chapter workflow. Advances only a stored editor request on the existing worker tick.
// Never creates a daily run, approves a chapter, posts to Discord, or retries unknown requests.
import {readNovelWork,queueNovelChapter,initNovelSchema,recoverCompleteNovelDraft} from './community-novel.mjs';
import {readDailyStatus} from './community-novel-daily.mjs';
import {readManualRun,MANUAL_PLAN_RETRY_TOKENS} from './community-novel-manual-state.mjs';
import {parseDailyPlan} from './community-novel-planning.mjs';
import {readEditorialStatus,runEditorialTick} from './community-novel-editorial.mjs';
import {isCastJobCurrent} from './community-novel-cast.mjs';
import {fitGameReference} from './community-novel-delta-reference.mjs';
import {trimContinuityForBudget} from './community-novel-continuity.mjs';
const ENABLED=(env,g)=>env.COMMUNITY_NOVEL_ENABLED==='1'&&env.CHAT_DB&&g===env.COMMUNITY_NOVEL_TEST_GUILD_ID&&/^\d{17,20}$/.test(g||'');
const scopeCount=(db,g,n)=>db.prepare('SELECT COUNT(*) AS count FROM community_novel_cast_jobs WHERE guild_id=? AND novel_id=?').bind(g,n).first();
const sourceRow=(db,job)=>db.prepare('SELECT id,brief,status,draft,error FROM ai_writing_jobs WHERE id=?').bind(job).first();
export async function manualStartSnapshot(env,g){
 if(!ENABLED(env,g))return {status:'disabled'};
 const db=env.CHAT_DB,n='soyo',w=await readNovelWork(db,g,n);if(!w)return {status:'novel_missing'};
 const daily=await readDailyStatus(db,g,n);
 if(w.pending_job)return {status:'pending',jobId:w.pending_job};
 if(daily)return {status:'daily_active'};
 if(!env.GEMINI_WRITER_API_KEY||!env.GEMINI_WRITER_BASE_URL)return {status:'writer_unconfigured'};
 return {status:'ready',chapter:w.chapter_no+1,jobCount:Number((await scopeCount(db,g,n)).count)};
}
export async function startManualEditor(env,g,chapter,jobCount){
 if(!Number.isSafeInteger(chapter)||chapter<1||!Number.isSafeInteger(jobCount)||jobCount<0)throw Error('manual_editor_confirmation_invalid');
 const snapshot=await manualStartSnapshot(env,g);
 if(snapshot.status!=='ready'||snapshot.chapter!==chapter||snapshot.jobCount!==jobCount)return {...snapshot,status:'stale_or_busy'};
 return queueNovelChapter(env.CHAT_DB,g,'soyo','',{manualEditor:true,expectedChapter:chapter,expectedJobCount:jobCount});
}
export async function readManualEditorStatus(env,g){
 if(!ENABLED(env,g))return null;
 const db=env.CHAT_DB,n='soyo',w=await readNovelWork(db,g,n);
 if(!w?.pending_job)return null;
 const m=await readManualRun(db,g,n,w.pending_job);if(!m)return null;
 const j=await sourceRow(db,w.pending_job),p=await sourceRow(db,m.plan_job_id);
 let plan=null;if(p?.status==='draft'){try{plan=parseDailyPlan(p.draft,m.chapter_no-1,m.chapter_no);}catch{}}
 const editorial=await readEditorialStatus(db,g,n,w.pending_job);
 return {phase:m.phase,reason:m.reason,chapter:m.chapter_no,jobId:w.pending_job,planStatus:p?.status,planError:p?.error,plan,planRetried:p?.id.startsWith('novel-plan-manual-retry-'),writerStatus:j?.status,writerError:j?.error,reviewStatus:editorial?.status,reviewError:editorial?.error,reviewVerdict:editorial?.report?.verdict,revised:w.pending_job!==m.source_job_id};
}
async function stopPlan(db,g,n,m,p,status,reason){
 const now=Date.now();
 // Plan failed or was invalid. Preserve original brief and model result, never manufacture a draft.
 const r=await db.batch([
  db.prepare("UPDATE ai_writing_jobs SET status=?,error=?,updated_at=? WHERE id=? AND status='planning' AND EXISTS(SELECT 1 FROM community_novels WHERE guild_id=? AND id=? AND chapter_no=? AND pending_job=?) AND EXISTS(SELECT 1 FROM ai_writing_jobs WHERE id=? AND status=? AND draft=? AND error=?) AND EXISTS(SELECT 1 FROM community_novel_manual_edits WHERE source_job_id=? AND plan_job_id=? AND phase='planning')").bind(status,reason,now,m.source_job_id,g,n,m.chapter_no-1,m.source_job_id,m.plan_job_id,p.status,p.draft,p.error,m.source_job_id,p.id),
  db.prepare("UPDATE community_novel_manual_edits SET phase='failed',reason=? WHERE source_job_id=? AND plan_job_id=? AND phase='planning' AND EXISTS(SELECT 1 FROM ai_writing_jobs WHERE id=? AND status=? AND error=?)").bind(reason,m.source_job_id,p.id,m.source_job_id,status,reason)
 ]);
 return {status:r[0].meta?.changes===1?'manual_plan_failed':'source_changed',reason};
}
// Re-queue at most one explicitly authorized planning attempt. Retain the original job/result.
// A returned, known response can be repaired; ambiguous transport, HTTP, consent and filtering failures cannot.
async function retryPlan(db,g,n,m,p,j){
 let brief;try{brief=JSON.parse(p.brief);}catch{return null;}
 if(brief.manual_plan_retry_limit!==1||p.id.startsWith('novel-plan-manual-retry-'))return null;
 const payload=JSON.stringify({...brief,max_tokens:MANUAL_PLAN_RETRY_TOKENS,manual_plan_retry_limit:0});
 if(payload.length>24000)return null;
 const job='novel-plan-manual-retry-'+crypto.randomUUID(),now=Date.now();
 const r=await db.batch([
  db.prepare("UPDATE community_novel_manual_edits SET plan_job_id=?,reason='manual_plan_retrying' WHERE guild_id=? AND novel_id=? AND source_job_id=? AND plan_job_id=? AND phase='planning' AND chapter_no=? AND EXISTS(SELECT 1 FROM community_novels WHERE guild_id=? AND id=? AND chapter_no=? AND pending_job=?) AND EXISTS(SELECT 1 FROM ai_writing_jobs WHERE id=? AND status='planning' AND brief=?) AND EXISTS(SELECT 1 FROM ai_writing_jobs WHERE id=? AND status=? AND brief=? AND draft=? AND error=?) AND (SELECT COUNT(*) FROM community_novel_cast_jobs c WHERE c.job_id IN (?,?) AND c.guild_id=? AND c.novel_id=? AND c.version=COALESCE((SELECT version FROM community_novel_cast_versions WHERE guild_id=? AND novel_id=?),0))=2").bind(job,g,n,j.id,p.id,m.chapter_no,g,n,m.chapter_no-1,j.id,j.id,j.brief,p.id,p.status,p.brief,p.draft,p.error,j.id,p.id,g,n,g,n),
  db.prepare("INSERT INTO ai_writing_jobs(id,brief,status,created_at,updated_at) SELECT ?,?,'queued',?,? WHERE EXISTS(SELECT 1 FROM community_novel_manual_edits WHERE source_job_id=? AND plan_job_id=? AND phase='planning')").bind(job,payload,now,now,j.id,job),
  db.prepare('INSERT INTO community_novel_cast_jobs(job_id,guild_id,novel_id,version) SELECT ?,guild_id,novel_id,version FROM community_novel_cast_jobs WHERE job_id=? AND EXISTS(SELECT 1 FROM ai_writing_jobs WHERE id=?)').bind(job,p.id,job)
 ]);
 return {status:r[0].meta?.changes===1?'plan_retry_queued':'source_changed'};
}
export async function runManualEditorTick(env){
 const g=env.COMMUNITY_NOVEL_TEST_GUILD_ID,n='soyo';if(!ENABLED(env,g))return {status:'disabled'};
 const db=env.CHAT_DB;
 // Avoid creating tables on all ordinary ticks where the novel has never been initialized.
 let w;try{w=await db.prepare("SELECT chapter_no,pending_job FROM community_novels WHERE guild_id=? AND id='soyo'").bind(g).first();}catch(e){if(/no such table/i.test(String(e.message)))return {status:'idle'};throw e;}
 if(!w?.pending_job)return {status:'idle'};
 let m;try{m=await readManualRun(db,g,n,w.pending_job);}catch(e){if(!/no such table/i.test(String(e.message)))throw e;await initNovelSchema(db);m=await readManualRun(db,g,n,w.pending_job);}
 if(!m)return {status:'idle'};
 if(m.chapter_no!==w.chapter_no+1)return {status:'source_changed'};
 if(m.phase==='human'||m.phase==='failed')return {status:m.phase==='human'?'human_review':'manual_plan_failed',reason:m.reason};
 const j=await sourceRow(db,w.pending_job);if(!j)return {status:'source_changed'};
 if(m.phase==='planning'){
  const p=await sourceRow(db,m.plan_job_id);if(!p||j.status!=='planning'||w.pending_job!==m.source_job_id)return {status:'source_changed'};
  if(['queued','requesting'].includes(p.status))return {status:'plan_pending'};
  if(!await isCastJobCurrent(db,g,n,p.id)||!await isCastJobCurrent(db,g,n,j.id))return stopPlan(db,g,n,m,p,'blocked','novel_cast_changed');
  const lengthMarked=p.status==='needs_revision'&&(!p.error||p.error==='output_length_limit');
  if(p.status!=='draft'&&!lengthMarked){
   if(p.status==='blocked'&&['invalid_response_reasoning_only','invalid_response_empty'].includes(p.error)){
    const retry=await retryPlan(db,g,n,m,p,j);if(retry)return retry;
   }
   return stopPlan(db,g,n,m,p,p.status==='unknown'?'unknown':'blocked','manual_plan_'+(p.error||p.status));
  }
  // A length marker may accompany a fully closed object; consume it only after strict schema/target validation.
  let plan;try{plan=parseDailyPlan(p.draft,m.chapter_no-1,m.chapter_no);}catch{
   const retry=await retryPlan(db,g,n,m,p,j);if(retry)return retry;
   return stopPlan(db,g,n,m,p,'blocked',lengthMarked?'manual_plan_output_length_limit':'invalid_manual_plan');
  }
  let payload;try{
   const brief=JSON.parse(j.brief);
   if(brief.target!==m.chapter_no||brief.manual_editor!==true)throw Error('invalid_manual_source');
   const data={...brief,daily_plan:{...plan.chapters[0],arc:plan.arc}},hints=[data.editor_directive,data.daily_plan.goal,...data.daily_plan.beats,...(data.canon?.world||[])];
   payload=JSON.stringify(data);
   if(payload.length>24000){data.historical_memory={chapters:[],rewards:[]};payload=JSON.stringify(data);}
   if(payload.length>24000&&data.previous){data.previous={...data.previous,tail:''};payload=JSON.stringify(data);}
   if(payload.length>24000){data.recent_rewards=[];payload=JSON.stringify(data);}
   if(payload.length>24000&&data.continuity){trimContinuityForBudget(data,23700);payload=JSON.stringify(data);}
   if(payload.length>24000){const fitted=fitGameReference(data,hints,24000);if(!fitted)throw Error('invalid_manual_budget');payload=JSON.stringify(fitted);}
  }catch{return stopPlan(db,g,n,m,p,'blocked','invalid_manual_plan');}
  const r=await db.batch([
   db.prepare("UPDATE ai_writing_jobs SET status='queued',brief=?,updated_at=? WHERE id=? AND status='planning' AND brief=? AND EXISTS(SELECT 1 FROM community_novels WHERE guild_id=? AND id=? AND chapter_no=? AND pending_job=?) AND EXISTS(SELECT 1 FROM ai_writing_jobs WHERE id=? AND status=? AND draft=? AND error=?) AND EXISTS(SELECT 1 FROM community_novel_manual_edits WHERE source_job_id=? AND plan_job_id=? AND phase='planning') AND (SELECT COUNT(*) FROM community_novel_cast_jobs c WHERE c.job_id IN (?,?) AND c.guild_id=? AND c.novel_id=? AND c.version=COALESCE((SELECT version FROM community_novel_cast_versions WHERE guild_id=? AND novel_id=?),0))=2").bind(payload,Date.now(),j.id,j.brief,g,n,w.chapter_no,j.id,p.id,p.status,p.draft,p.error,j.id,p.id,j.id,p.id,g,n,g,n),
   db.prepare("UPDATE community_novel_manual_edits SET phase='writing',reason='' WHERE source_job_id=? AND plan_job_id=? AND phase='planning' AND EXISTS(SELECT 1 FROM ai_writing_jobs WHERE id=? AND status='queued' AND brief=?)").bind(j.id,p.id,j.id,payload),
   ...(lengthMarked?[db.prepare("UPDATE ai_writing_jobs SET status='draft',error='',updated_at=? WHERE id=? AND status='needs_revision' AND draft=? AND error=? AND EXISTS(SELECT 1 FROM community_novel_manual_edits WHERE source_job_id=? AND plan_job_id=? AND phase='writing')").bind(Date.now(),p.id,p.draft,p.error,j.id,p.id)]:[])
  ]);
  return {status:r[0].meta?.changes===1?'writer_queued':'source_changed'};
 }
 if(m.phase!=='writing')return {status:'source_changed'};
 // Recover only known length-marked output that fully validates; the normal independent review still runs next tick.
 if(j.status==='needs_revision'&&await recoverCompleteNovelDraft(db,g,n,j.id,{automatic:true}))return {status:'writer_recovered'};
 // Other failures and unknown outcomes retain the existing explicit UI.
 if(j.status!=='draft')return {status:'writer_'+j.status,error:j.error};
 const result=await runEditorialTick(env,g,n,j.id,{manual:true});
 if(result.status==='human_review'){
  await db.prepare("UPDATE community_novel_manual_edits SET phase='human',reason=? WHERE source_job_id=? AND phase='writing' AND EXISTS(SELECT 1 FROM community_novels WHERE guild_id=? AND id=? AND chapter_no=? AND pending_job=?)").bind(result.reason||'manual_review_complete',m.source_job_id,g,n,w.chapter_no,j.id).run();
 }
 return result;
}
const states={queued:'已排队',requesting:'正在请求',draft:'已返回',planning:'等待策划',blocked:'明确失败',unknown:'结果未知（请勿自动重试）',needs_revision:'截断待处理'};
const label=s=>states[s]||s||'尚未开始';
export function formatManualEditorStatus(s){
 if(!s)return '当前没有完整写稿任务。';
 const reason={manual_plan_retrying:'策划返回不完整，正在进行唯一一次补救请求。',manual_plan_output_length_limit:'策划输出达到 token 上限，仍未取得完整大纲。',invalid_manual_plan:'策划没有返回符合要求的完整大纲。',manual_plan_invalid_response_reasoning_only:'策划模型只返回了思考，没有正式大纲。',manual_plan_invalid_response_empty:'策划模型没有返回有效大纲。',manual_plan_needs_revision:'策划输出达到 token 上限，未取得完整大纲。',manual_review_pass:'独立审稿通过，请人工检查并决定。',revision_limit:'已达一次自动返修上限，请人工决定。',editorial_risk:'审稿发现必须由人工决定的风险。',npc_consent_review:'涉及 NPC 授权，必须人工检查演绎。',novel_cast_changed:'人物授权已经变化，旧稿不得批准。',invalid_candidate:'正文结构无效，请人工处理。',continuity_metadata_missing:'模型漏填伏笔字段；人工通过将仅保存正文及原档案，不新增伏笔。',continuity_candidate_invalid:'本章伏笔编号、证据或版本核验未通过，请退回重写；稿件与旧账本保留。'};
 const lines=['## 第 '+s.chapter+' 章 · 完整写稿','策划：'+label(s.planStatus)+(s.planRetried?'（补救 1/1）':''),'正文：'+(s.phase==='failed'?'尚未开始（策划未通过）':label(s.writerStatus)+(s.revised?'（返修稿）':'')),'独立审稿：'+label(s.reviewStatus)+(s.reviewVerdict?' / '+({pass:'通过',revise:'建议返修',human:'人工决定'}[s.reviewVerdict]||s.reviewVerdict):''),s.phase==='human'?'等待人工决定 · 不会自动批准或发布。':s.phase==='failed'?'策划失败 · 原任务与返回内容已保留。请在审稿中退回任务，再重新完整写稿。':'按已确认步骤推进 · 排队或请求中须等待结果，不会自动批准或发布。'];
 if(s.reason)lines.push(reason[s.reason]||'处理原因：'+s.reason);
 if(s.planError||s.writerError||s.reviewError)for(const [role,error] of [['策划',s.planError],['正文',s.phase==='failed'?null:s.writerError],['独立审稿',s.reviewError]])if(error)lines.push(role+'接口错误：'+describeWritingError(error));
 if(s.plan){const c=s.plan.chapters[0];lines.push('','**本章大纲**',s.plan.arc,'目标：'+c.goal,...c.beats.map(b=>'· '+b),'结尾钩子：'+c.hook);}
 return lines.join('\n');
}
