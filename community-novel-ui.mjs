import {describeWritingError} from './community-novel-writer-response.mjs';
// Developer-only private test UI; deliberately disabled unless a single test guild is configured.
import {createNovel,queueNovelChapter,readNovelDraft,approveNovelChapter,rejectNovelDraft,listNovelChapters,readNovelChapter,parseChapter,listNovelRewards,readNovelWork,initNovelSchema} from './community-novel.mjs';
import {readNovelNextLink} from './community-novel-next-link.mjs';
import {publishNovelChapter,resetRejectedPublication,initPublicationSchema,readNovelPublication} from './community-novel-forum.mjs';
import {submitNovelProposal,voteNovelProposal,closeNovelProposals,listNovelProposals} from './community-novel-proposals.mjs';
import {applyNpc,confirmNpc,withdrawNpc,getNpc} from './community-novel-cast.mjs';
import {readBranchPoll,openBranchPoll,voteBranchPoll,settleBranchPoll,resolveBranchTie} from './community-novel-branches.mjs';
import {readDailyStatus,dailySchedule} from './community-novel-daily.mjs';
import {readEditorialStatus,parseEditorialReview,canRetryReasoningOnlyReview} from './community-novel-editorial.mjs';
import {readDailyPlan} from './community-novel-planning.mjs';
import {readManualRun} from './community-novel-manual-state.mjs';
import {readContinuitySetting,readApprovedOutline} from './community-novel-continuity.mjs';
import {readOutlineAutomation,readOutlineAttempt} from './community-novel-outline-automation.mjs';
import {readHistoricalBackfillStatus} from './community-novel-continuity-backfill.mjs';
import {readerChapters,readerRewards} from './community-novel-reader.mjs';
const str=(name,description,required=false,max_length=80)=>({type:3,name,description,required,max_length});
const int=(name,description,required=false)=>({type:4,name,description,required,min_value:1,max_value:100000});
const bool=(name,description)=>({type:5,name,description,required:false});
const sub=(name,description,options=[])=>({type:1,name,description,options});
export const novelCommandGroup={type:2,name:'小说',description:'共创小说开发测试',options:[
 sub('创建','初始化本服务器的SOYO小说'),
 sub('生成','排队生成下一章',[str('方向','本章额外创作方向',false,600)]),
 sub('审稿','查看当前草稿和完整剧情状态（分多页）',[int('页码','从第1页开始')]),
 sub('通过','确认已审阅全部草稿，保存为正式剧情',[str('任务','审稿中展示的任务编号',true)]),
 sub('退回','释放失败或不合格草稿，保留历史记录',[str('任务','审稿中展示的任务编号',true)]),
 sub('目录','查看已审核章节目录',[int('页码','从第1页开始')]),
 sub('阅读','私密阅读已审核的章节',[int('章节','章节序号',true),int('页码','从第1页开始')]),
 sub('发布','手动将已审核章节发布到指定论坛',[int('章节','章节序号',true)]),
 sub('发布重试','仅解除明确失败的发布任务',[int('章节','章节序号',true)]),
 sub('提案','提交下一章剧情提案',[str('内容','剧情建议（请勿填写现实隐私）',true,240)]),
 sub('投票','为某个提案投票，可修改',[str('编号','提案编号',true),{type:4,name:'选择',description:'赞成或反对',required:true,choices:[{name:'赞成',value:1},{name:'反对',value:0}]}]),
 sub('提案列表','查看指定章节的提案和票数',[int('章节','章节序号',true),int('页码','从第1页开始')]),
 sub('结算','关闭下一章的全部提案并统计结果'),
 sub('参演','申请或修订自己的小说人物卡，提交后需本人确认',[
 str('角色名','虚构角色名（首次申请后固定）',true,30),
 str('性格','性格、习惯与行为倾向；勿填写真实隐私',true,120),
 str('语气','口头禅及语言风格；勿填写真实隐私',true,100),
 str('身份','期望的虚构身份及与主角的关系',true,100),
 bool('搞笑','允许搞笑吃瘪（默认否）'),bool('战败','允许战败（默认否）'),bool('反派','允许反派化（默认否）'),bool('退场','允许重大退场（默认否）')]),
 sub('我的角色','私密查看自己的角色档案及确认编号'),
 sub('确认参演','确认将当前人物卡用于小说和 Gemini 创作',[str('编号','我的角色中显示的确认编号',true,80)]),
 sub('退出参演','撤回后续使用授权，停止新剧情演绎'),
 sub('奖励图鉴','查看已审核的系统奖励档案（编辑私密）',[int('页码','从第1页开始')]),
 sub('主线开启','开启最近已发布章节的三选一剧情投票'),
 sub('主线查看','查看当前或指定章节的主线投票',[int('章节','下一章的序号，可不填')]),
 sub('主线投票','选择下一章剧情方向，结算前可修改',[int('章节','投票对应的下一章序号',true),{type:4,name:'选择',description:'剧情选项',required:true,choices:[{name:'A',value:1},{name:'B',value:2},{name:'C',value:3}]}]),
 sub('主线结算','关闭投票，或为平票选择票数最高的方向',[int('章节','投票对应的下一章序号',true),{type:4,name:'裁决',description:'仅平票时选择',required:false,choices:[{name:'A',value:1},{name:'B',value:2},{name:'C',value:3}]}]),
 sub('连载状态','查看每日批次、进度和自动发布开关'),
 sub('今日大纲','私密查看当前每日批次的剧情策划',[int('页码','从第1页开始')]),
 sub('大厅','打开小说大厅与共创中心')
]};
const reply=content=>({type:4,data:{content,flags:64,allowed_mentions:{parse:[]}}});
export function canUseNovel(env,i){
 const uid=String(env.DEVELOPER_DISCORD_USER_ID||'').trim(),gid=String(env.COMMUNITY_NOVEL_TEST_GUILD_ID||'').trim();
 return env.COMMUNITY_NOVEL_ENABLED==='1'&&/^\d{17,20}$/.test(uid)&&/^\d{17,20}$/.test(gid)&&i.guild_id===gid&&i.member?.user?.id===uid;
}
export function canParticipateNovel(env,i){
 const gid=String(env.COMMUNITY_NOVEL_TEST_GUILD_ID||'').trim(),forum=String(env.COMMUNITY_NOVEL_FORUM_ID||'').trim();
 return env.COMMUNITY_NOVEL_ENABLED==='1'&&env.COMMUNITY_NOVEL_PARTICIPATION_ENABLED==='1'&&/^\d{17,20}$/.test(gid)&&/^\d{17,20}$/.test(forum)&&i.guild_id===gid&&/^\d{17,20}$/.test(i.member?.user?.id||'')&&!i.member.user.bot&&(i.channel_id===forum||i.channel?.parent_id===forum);
}
function pageText(text,page,header){
 // Use UTF-16 lengths (Discord limit) without splitting surrogate pairs.
 const pages=[];
 for(let start=0;start<text.length;){let end=Math.min(start+1450,text.length);if(end<text.length&&/[\uD800-\uDBFF]/.test(text[end-1]))end--;pages.push(text.slice(start,end));start=end;}
 if(!pages.length)pages.push('');
 if(!Number.isInteger(page)||page<1||page>pages.length)return reply('页码超出范围。共 '+pages.length+' 页。');
 return reply(header+'\n第 '+page+'/'+pages.length+' 页\n\n'+pages[page-1]);
}
// Single read-only snapshot: current chapter, pending draft, exact cast authorization and editorial result.
// Initialized novels never issue DDL or a series of separate database calls merely to render a page.
export async function readNovelReviewSnapshot(db,guild,id){
 const query=()=>db.prepare(`SELECT w.chapter_no,w.pending_job,j.id AS job_id,j.status,j.draft,j.error,CASE WHEN json_valid(j.brief) THEN json_extract(j.brief,'$.continuity.schema_version') ELSE NULL END AS continuity_version,cj.version AS job_cast_version,COALESCE(cv.version,0) AS cast_version,rv.review_job_id,rj.status AS review_status,rj.draft AS review_draft,rj.error AS review_error,rv.revision_job_id,me.phase AS manual_phase,me.reason AS manual_reason FROM community_novels w LEFT JOIN ai_writing_jobs j ON j.id=w.pending_job LEFT JOIN community_novel_cast_jobs cj ON cj.job_id=j.id AND cj.guild_id=w.guild_id AND cj.novel_id=w.id LEFT JOIN community_novel_cast_versions cv ON cv.guild_id=w.guild_id AND cv.novel_id=w.id LEFT JOIN community_novel_reviews rv ON rv.source_job_id=j.id AND rv.guild_id=w.guild_id AND rv.novel_id=w.id LEFT JOIN ai_writing_jobs rj ON rj.id=rv.review_job_id LEFT JOIN community_novel_manual_edits me ON me.guild_id=w.guild_id AND me.novel_id=w.id AND (me.source_job_id=j.id OR EXISTS(SELECT 1 FROM community_novel_reviews mr WHERE mr.guild_id=me.guild_id AND mr.novel_id=me.novel_id AND mr.source_job_id=me.source_job_id AND mr.revision_job_id=j.id)) WHERE w.guild_id=? AND w.id=?`).bind(guild,id).first();
 let r;try{r=await query();}catch(e){if(!/no such table/i.test(String(e?.message||'')))throw e;if(/no such table:\s*community_novels\b/i.test(String(e.message)))return {initialized:false,job:null,editorial:null};await initNovelSchema(db);r=await query();}
 if(!r)return {initialized:false,job:null,editorial:null};
 if(!r.pending_job)return {initialized:true,job:null,editorial:null};
 if(!r.job_id)throw Error('novel_job_missing');
 let report=null;if(r.review_status==='draft'){try{report=parseEditorialReview(r.review_draft);}catch{}}
 const editorial=r.review_job_id?{status:r.review_status||'unknown',report,error:r.review_error,reviewJobId:r.review_job_id,revisionJobId:r.revision_job_id}:null;
 return {initialized:true,job:{jobId:r.job_id,status:r.status,raw:r.draft,error:r.error,chapterNo:Number(r.chapter_no)+1,manualPhase:r.manual_phase||null,manualReason:r.manual_reason||null,tracked:Number(r.continuity_version)===1,castCurrent:r.job_cast_version!=null&&Number(r.job_cast_version)===Number(r.cast_version)},editorial};
}
// Read and render the exact same pending job snapshot for slash commands and buttons.
// No repeated schema initialization or re-reading the draft just to decide which buttons to show.
export async function readNovelReviewPage(db,guild,id,page=1){
 const snapshot=await readNovelReviewSnapshot(db,guild,id),j=snapshot.job;
 if(!snapshot.initialized)return {reply:reply('作品尚未初始化，请先回到编辑控制台点击「初始化」。'),job:null,valid:false};
 if(!j)return {reply:reply('没有待审核任务。'),job:null,valid:false};
 let p=null,valid=false;
 if(['draft','needs_revision'].includes(j.status)){
  try{p=parseChapter(j.raw,{continuity:j.tracked});}catch{}
  if(p&&p.chapter===j.chapterNo)valid=j.castCurrent&&(j.status==='needs_revision'||!j.manualPhase||j.manualPhase==='human')&&j.manualReason!=='continuity_candidate_invalid';
 }
 if(j.status==='needs_revision'){
  const header='任务：'+j.jobId+'\n模型输出达到上限，原稿已保存。'+(valid?'完整结构可恢复为待审稿件，无需重新生成。':'尚不能批准；原稿保留供核对，勿急于退回。');
  return {reply:pageText(j.raw||'暂无返回正文。',page,header),job:j,valid};
 }
 if(j.status==='planning')return {reply:reply('任务：'+j.jobId+'\n独立策划中，正文尚未生成。请到完整写稿查看进度。'),job:j,valid:false};
 if(j.status!=='draft')return {reply:reply('任务：'+j.jobId+'\n状态：'+j.status+'\n'+(j.error?'错误类型：'+describeWritingError(j.error)+'\n':'')+'失败可退回。排队或请求中请勿重复生成。'),job:j,valid:false};
 if(!p)return {reply:pageText(j.raw,page,'草稿结构无效，不能通过。任务：'+j.jobId),job:j,valid:false};
 const editorial=snapshot.editorial;
 const manualText=j.manualPhase?'\n\n完整写稿：'+(j.manualPhase==='human'?'等待人工决定 · '+(j.manualReason||'审稿完成'):'独立审稿流程未结束，暂不可批准。'):'';
 const clueText=j.tracked?'\n\n本章伏笔候选：\n'+(p.foreshadowing_missing?'模型未返回伏笔字段。本章如人工批准，只存正文与原有档案，不新增伏笔。需补记录可以退回/返修。':p.foreshadowing_events.length?JSON.stringify(p.foreshadowing_events,null,2):'本章无新增、推进或回收；既有伏笔仍保留。')+'\n批准时会再次核对真实编号、权限与证据。':'';
 const reviewText=editorial?'\n\n独立审稿：'+editorial.status+(editorial.error?' · '+describeWritingError(editorial.error):'')+(editorial.report?'\n'+JSON.stringify(editorial.report,null,2):''):'\n\n尚无独立审稿报告。';
 return {reply:pageText('第 '+p.chapter+' 章 '+p.title+'\n\n'+p.body+'\n\n次章预告：'+p.preview+'\n\n待确认剧情档案：\n'+JSON.stringify(p.canon,null,2)+'\n\n本章系统奖励：\n'+JSON.stringify(p.reward_events,null,2)+'\n\n主线候选方向：\n'+p.branch_options.map((x,k)=>['A','B','C'][k]+' · '+x).join('\n')+clueText+reviewText+manualText,page,'审稿 · '+j.jobId+(!valid?(j.manualReason==='continuity_candidate_invalid'?' · 伏笔核验未通过，请退回重写':j.manualPhase&&j.manualPhase!=='human'?' · 等待独立审稿':' · 任务或授权已变化，不能批准'):'')),job:j,valid,retryReviewId:valid&&!j.manualPhase&&canRetryReasoningOnlyReview(editorial)?editorial.reviewJobId:null};
}
export function canManageOwnCard(env,i){return /^\d{17,20}$/.test(env.COMMUNITY_NOVEL_TEST_GUILD_ID||'')&&i.guild_id===env.COMMUNITY_NOVEL_TEST_GUILD_ID&&/^\d{17,20}$/.test(i.member?.user?.id||'')&&!i.member.user.bot;}
export function branchText(p){if(!p)return '当前没有主线投票。';return '**第 '+p.chapter+' 章 · 主线剧情投票**\n'+p.options.map((o,k)=>['A','B','C'][k]+' · '+o+'（'+p.counts[k]+' 票）').join('\n')+'\n状态：'+({open:'开放',tie:'平票待裁决',settled:'已结算'}[p.status]||p.status)+(p.status==='settled'?'\n结果：'+(p.winner?['A','B','C'][p.winner-1]:'无人投票，按原大纲推进'):'');}
export function cardText(r){if(!r)return '尚未申请参演。';if(r.status==='withdrawn')return '已撤回后续使用授权；旧章节及已传输的请求不会因此自动删除。';const p=JSON.parse(r.profile);const b=p.boundaries;return '**'+p.alias+'** · '+(r.status==='active'?'已确认':'待本人确认')+'\n性格：'+p.personality+'\n语气：'+p.voice+'\n虚构身份：'+p.role+'\n演绎许可：搞笑吃瘪 '+(b.comedy?'允许':'不允许')+' / 战败 '+(b.defeat?'允许':'不允许')+' / 反派 '+(b.antagonist?'允许':'不允许')+' / 退场 '+(b.exit?'允许':'不允许')+'\n'+(r.status==='pending'?'确认编号：'+r.revision+'\n确认后，人物卡会交给 Gemini 用于小说创作，相关情节可能公开到论坛。仅填写愿意公开的虚构资料；不会读取私人聊天。':'');}
export async function handleNovelCommand(env,i){
 const editor=canUseNovel(env,i),participant=canParticipateNovel(env,i),actionName=i.data?.options?.[0]?.options?.[0]?.name;
 const selfService=['我的角色','退出参演'].includes(actionName)&&canManageOwnCard(env,i);
 if(!editor&&!selfService&&!(participant&&['提案','投票','提案列表','目录','参演','确认参演','主线查看','主线投票','大厅','奖励图鉴'].includes(actionName)))return reply('小说功能暂未向本服务器或账号开放。');
 const db=env.CHAT_DB;if(!db)return reply('小说数据库尚未配置。');
 const guild=i.guild_id,id='soyo',action=i.data?.options?.[0]?.options?.[0];
 const value=name=>action?.options?.find(o=>o.name===name)?.value;
 const page=value('页码')??1;
 try{
  switch(action?.name){
   case '大厅': {const {renderNovelPanel}=await import('./community-novel-panel.mjs');return {type:4,data:await renderNovelPanel(env,i,'home')};}
   case '今日大纲': {const run=await readDailyStatus(db,guild,id);if(!run)return reply('暂无进行中的每日批次。');const p=await readDailyPlan(db,guild,id,run.day);if(!p)return reply('当前批次暂无独立剧情计划。');if(!p.plan)return reply('策划状态：'+p.status+(p.error?' / '+p.error:'')+'。失败或过期时需要人工处理。');return pageText('主线目标：'+p.plan.arc+'\n\n'+p.plan.chapters.map(c=>'第 '+c.chapter+' 章\n目标：'+c.goal+'\n情节点：\n'+c.beats.map(b=>'· '+b).join('\n')+'\n结尾钩子：'+c.hook).join('\n\n'),page,'今日剧情大纲 · 私密');}
   case '连载状态': {const plan=dailySchedule(env),run=await readDailyStatus(db,guild,id),w=await readNovelWork(db,guild,id);const j=w?.pending_job?await readNovelDraft(db,guild,id):null;const editorial=j?await readEditorialStatus(db,guild,id,j.jobId):null;const manual=j?await readManualRun(db,guild,id,j.jobId):null;let longText='';if(w){const tracking=await readContinuitySetting(db,guild,id),automation=await readOutlineAutomation(db,guild,id);if(tracking.enabled){const approved=await readApprovedOutline(db,guild,id);longText='\n长篇追踪：开启 / AI 长线维护：'+(automation.enabled?'开启':'关闭')+'\n长期大纲：'+(approved?'v'+approved.revision:'尚未配置');if(automation.enabled){const history=await readHistoricalBackfillStatus(db,guild,id),attempt=await readOutlineAttempt(db,guild,id,{basisChapter:w.chapter_no});if(history?.blocking)longText+='\n首章伏笔：待处理（长篇档案）';if(attempt)longText+='\n大纲任务：'+({running:'策划中',candidate:'待编辑确认',ready_auto:'待自动保存',committed:'已保存',unchanged:'无需调整',failed:'失败，旧大纲保留',rejected:'已拒绝'}[attempt.status]||'处理中');}}if(!run&&w.chapter_no>0){const published=await readNovelPublication(db,guild,id,w.chapter_no);if(published?.status!=='published')longText+='\n首次或上一章尚未公开，正常日更将等待发布。';}}return reply('每日连载：'+(env.COMMUNITY_NOVEL_DAILY_ENABLED==='1'?'开启':'关闭')+'\n独立剧情策划：'+(env.COMMUNITY_NOVEL_DAILY_PLAN_ENABLED==='1'?'开启':'关闭')+'\nAI审稿：'+(env.COMMUNITY_NOVEL_AUTO_REVIEW_ENABLED==='1'?'开启':'关闭')+' / 自动返修：'+(env.COMMUNITY_NOVEL_AUTO_REVISE_ENABLED==='1'?'开启':'关闭')+' / 自动批准：'+(env.COMMUNITY_NOVEL_AUTO_APPROVE_ENABLED==='1'?'开启':'关闭')+'\n自动公开发布：'+(env.COMMUNITY_NOVEL_AUTO_PUBLISH_ENABLED==='1'&&env.COMMUNITY_NOVEL_PUBLISH_ENABLED==='1'?'开启':'关闭')+'\n今日计划 '+plan.count+' 章；结算 '+(env.COMMUNITY_NOVEL_DAILY_CUTOFF||'18:00')+'，发布 '+(env.COMMUNITY_NOVEL_DAILY_PUBLISH_AT||'20:00')+'（固定时区偏移 '+(env.COMMUNITY_NOVEL_TZ_OFFSET_MIN||'480')+' 分钟）\n'+(run?'批次 '+run.day+' · 第 '+(run.start_chapter+1)+'–'+run.target_chapter+' 章\n':'当前无进行中批次\n')+'累计审核 '+(w?.chapter_no||0)+' 章'+(j?'\n当前任务：'+j.status:'')+(editorial?'\nAI 审稿：'+editorial.status+(editorial.report?' / '+editorial.report.verdict:''):'')+(manual?'\n完整写稿：'+({planning:'独立策划中',writing:'写稿／独立审稿中',human:'等待人工决定',failed:'策划失败'}[manual.phase]||manual.phase):'')+longText);}
   case '主线开启': {const w=await readNovelWork(db,guild,id);if(!w||!w.chapter_no)return reply('暂无已审核并发布的章节。');const run=await readDailyStatus(db,guild,id);if(run&&w.chapter_no<run.target_chapter)return reply('本日批次尚未写完。');await initPublicationSchema(db);const p=await openBranchPoll(db,guild,id,w.chapter_no);return reply(branchText(p.poll));}
   case '主线查看': {const w=await readNovelWork(db,guild,id);const chapter=value('章节')??((w?.chapter_no||0)+1);return reply(branchText(await readBranchPoll(db,guild,id,chapter)));}
   case '主线投票': return reply(await voteBranchPoll(db,guild,id,value('章节'),i.member.user.id,value('选择'))?'主线投票已记录，结算前可修改。':'投票尚未开放、已经结算或对应章节不正确。');
   case '主线结算': {const chapter=value('章节'),choice=value('裁决');if(choice!==undefined){if(!await resolveBranchTie(db,guild,id,chapter,choice))return reply('仅可裁决已结算为平票且得票最高的选项。');return reply(branchText(await readBranchPoll(db,guild,id,chapter)));}return reply(branchText(await settleBranchPoll(db,guild,id,chapter)));}
   case '奖励图鉴': {if(!editor){const p=await readerRewards(env,guild,{offset:(page-1)*5,limit:5});return reply('已公开奖励 · 第 '+page+' / '+Math.max(1,Math.ceil(p.total/5))+' 页\n'+(p.rows.map(r=>'第 '+r.chapter_no+' 章 · '+r.kind+' · '+r.name+'\n'+r.detail).join('\n\n')||'暂无公开奖励。'));}const rows=await listNovelRewards(db,guild,id);return pageText(rows.map(r=>'第 '+r.chapter_no+' 章 · '+r.kind+' · '+r.name+'\n'+r.detail).join('\n\n')||'系统奖励仍然是个谜。',page,'SOYO · 系统奖励图鉴');}
   case '参演': {const p=await applyNpc(db,guild,id,i.member.user.id,{alias:value('角色名'),personality:value('性格'),voice:value('语气'),role:value('身份'),comedy:value('搞笑'),defeat:value('战败'),antagonist:value('反派'),exit:value('退场')},value('预期版本')??null);return reply(cardText(p));}
   case '我的角色': return reply(cardText(await getNpc(db,guild,id,i.member.user.id)));
   case '确认参演': return reply(await confirmNpc(db,guild,id,i.member.user.id,value('编号'))?'人物卡已确认，可用于后续创作。':'编号无效、已确认，或活跃角色名额已满。');
   case '退出参演': return reply(await withdrawNpc(db,guild,id,i.member.user.id)?'已撤回授权。后续生成不再使用该人物卡；旧草稿不能直接通过，旧章节及已传输请求不会自动删除。':'没有可撤回的人物卡。');
   case '发布': {const number=value('章节'),run=await readDailyStatus(db,guild,id);const r=await publishNovelChapter(env,guild,id,number,fetch,{includeBranchOptions:!run||number===run.target_chapter});return reply(r.status==='published'?'章节已发布：https://discord.com/channels/'+guild+'/'+r.thread_id:r.status==='rejected'?'发布状态：rejected（明确被拒绝：'+(r.error||'Discord 拒绝')+'）。原稿完整保留；可在发布管理解除明确失败锁，再重新确认发布；已有楼层不会重复发送。':'发布状态：'+r.status+'。'+(r.error||'')+'。结果不明或发送中禁止盲目重试。');}
   case '发布重试': return reply(await resetRejectedPublication(env,guild,id,value('章节'))?'已解除明确失败的任务，请重新使用发布。':'未解除：只有明确被 Discord 拒绝的任务可以重试。');
   case '提案': {const p=await submitNovelProposal(db,guild,id,i.member.user.id,value('内容'),value('预期章节')??null);return reply('提案已提交：'+p+'。群友可用 /ai 小说 投票；每人一票，允许修改。');}
   case '投票': return reply(await voteNovelProposal(db,guild,id,value('编号'),i.member.user.id,value('选择'))?'投票已记录，可在结算前修改。':'提案不存在、已结算或本章已开始生成。');
   case '提案列表': {const rows=await listNovelProposals(db,guild,id,value('章节'));return pageText(rows.map(p=>p.id+' · '+p.status+' · 赞成 '+p.yes_count+' / 反对 '+p.no_count+'\n'+p.idea).join('\n\n')||'暂无提案。',page,'剧情提案');}
   case '结算': return reply('已结算 '+await closeNovelProposals(db,guild,id,value('预期章节')??null)+' 项。通过条件：至少5人赞成且赞成率达到60%。');
   case '创建': {const w=await createNovel(db,guild,id);return reply('已就绪：《'+w.title+'》\n已审核 '+w.chapter_no+' 章。使用 /ai 小说 生成。');}
   case '生成': {if(!env.GEMINI_WRITER_API_KEY||!env.GEMINI_WRITER_BASE_URL)return reply('Gemini 独立写作配置尚未就绪。');const run=await readDailyStatus(db,guild,id),w=await readNovelWork(db,guild,id);if(run&&env.COMMUNITY_NOVEL_DAILY_PLAN_ENABLED==='1'&&!w?.pending_job)return reply('当前批次由独立剧情策划及每日调度接管，请查看 /ai 小说 今日大纲 和 连载状态。');if(run&&w?.chapter_no>=run.target_chapter&&!w.pending_job)return reply('当前批次已达到章节上限，先完成发布与下一轮投票。');const j=await queueNovelChapter(db,guild,id,value('方向')??'',{...(run?{maxChapter:run.target_chapter,expectedChapter:w.chapter_no+1}:{}),...(value('预期章节')!==undefined?{expectedChapter:value('预期章节')}:{} )});return reply((j.existing?'已有待处理任务：':'已排队，等待现有定时写作服务：')+j.jobId+'\n使用 /ai 小说 审稿 查看，不会自动发布。');}
   case '审稿': return (await readNovelReviewPage(db,guild,id,page)).reply;
   case '通过': {const j=await readNovelDraft(db,guild,id);if(!j||j.jobId!==value('任务'))return reply('任务编号不匹配，请重新审稿。');const p=await approveNovelChapter(db,guild,id,j.jobId,j.raw);return reply('第 '+p.chapter+' 章已写入正式小说档案，未向群友发布。');}
   case '退回': {return reply(await rejectNovelDraft(db,guild,id,value('任务'))?'已释放草稿，可重新生成。':'任务不匹配，或仍在排队/请求中。');}
   case '目录': {if(!editor){const p=await readerChapters(env,guild,{offset:(page-1)*8,limit:8});return reply('已公开目录 · 第 '+page+' / '+Math.max(1,Math.ceil(p.total/8))+' 页\n'+(p.rows.map(r=>'第 '+r.chapter_no+' 章 '+r.title+' · https://discord.com/channels/'+guild+'/'+r.thread_id).join('\n')||'暂无公开章节。'));}const rows=await listNovelChapters(db,guild,id);return pageText(rows.map(r=>'第 '+r.chapter_no+' 章 '+r.title).join('\n')||'暂无章节。',page,'SOYO · 章节目录');}
   case '阅读': {const r=await readNovelChapter(db,guild,id,value('章节'));return r?pageText(r.body,page,'第 '+r.chapter_no+' 章 '+r.title):reply('未找到已审核章节。');}
   default:return reply('请选择小说测试操作。');
  }
 }catch(e){if(/^(clue_|duplicate_clue_|invalid_clue_|invalid_foreshadowing_|invalid_continuity_|outline_revision_changed|continuity_setting_changed)/.test(e.message))return reply('本章长期档案或伏笔核验未通过，稿件和已批准档案均保留。请检查伏笔记录，必要时退回重写。');if(e.message==='manual_editor_override_required')return reply('独立审稿没有给出无风险通过结论。必须从「审稿」按钮进入并确认明确风险提示，不能直接使用通过命令。');if(e.message==='manual_editor_review_pending')return reply('完整写稿的独立审稿流程尚未结束，暂不能批准。请查看完整写稿进度。');const msg=/^(novel_[a-z_]+|invalid_[a-z_]+)$/.test(e.message)?e.message:'novel_operation_failed';return reply('小说操作未完成：'+msg+'。未自动重试。');}
}

export async function handleNovelBranchButton(env,i){
 const match=/^novel-branch:(\d{1,6}):([123])$/.exec(i.data?.custom_id||'');
 if(!match||i.type!==3||!env.CHAT_DB||!canParticipateNovel(env,{...i,channel:{parent_id:env.COMMUNITY_NOVEL_FORUM_ID}}))return reply('投票入口无效或未开放。');
 const chapter=Number(match[1]),choice=Number(match[2]);if(chapter<2)return reply('投票入口无效。');
 try{
  const source=await readNovelPublication(env.CHAT_DB,i.guild_id,'soyo',chapter-1);
  if(source?.status!=='published'||source.forum_id!==env.COMMUNITY_NOVEL_FORUM_ID||source.thread_id!==i.channel_id)return reply('请在正式章节原始帖子的文末共创入口投票。');
  if(source.message_id!==i.message?.id){
   const footer=await readNovelNextLink(env.CHAT_DB,i.guild_id,'soyo',chapter-1);
   if(!footer||footer.forum_id!==source.forum_id||footer.thread_id!==source.thread_id||footer.starter_id!==source.message_id||footer.message_id!==i.message?.id)return reply('请在正式章节原始帖子的文末共创入口投票。');
  }
  if(!await voteBranchPoll(env.CHAT_DB,i.guild_id,'soyo',chapter,i.member.user.id,choice))return reply('该轮投票尚未开放或已经结束。');
  const poll=await readBranchPoll(env.CHAT_DB,i.guild_id,'soyo',chapter);
  return reply('已选择 '+['A','B','C'][choice-1]+'，结算前可修改。\n\n'+branchText(poll));
 }catch{return reply('投票暂时不可用，请稍后重试。');}
}

