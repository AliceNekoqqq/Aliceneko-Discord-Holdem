// Private editor UI for optional long-form continuity. The panel's owner and editor
// permissions are rechecked at every entry; no public forum or model side effects.
import {canUseNovel} from './community-novel-ui.mjs';
import {readNovelWork} from './community-novel.mjs';
import {readDailyStatus} from './community-novel-daily.mjs';
import {readCastSnapshot} from './community-novel-cast.mjs';
import {initOutlineAutomationSchema,readOutlineAutomation,setOutlineAutomation,readOutlineAttempt,commitOutlineAttempt,cancelOutlineAttempt} from './community-novel-outline-automation.mjs';
import {readHistoricalBackfillStatus,confirmHistoricalBackfillAttempt,rejectHistoricalBackfillAttempt} from './community-novel-continuity-backfill.mjs';
import {readContinuitySetting,setContinuitySetting,readApprovedOutline,stageOutlineCandidate,confirmOutlineCandidate,cancelOutlineCandidate,readForeshadowingLedger,readForeshadowingHistory} from './community-novel-continuity.mjs';

export const continuityActions=['long_arc','long_outline','long_new','long_book','long_edit','long_append','long_new_submit','long_book_submit','long_edit_submit','long_append_submit','long_confirm','long_cancel','long_clues_mode','long_toggle','long_toggle_yes','long_clues','long_history','long_auto','long_auto_toggle','long_auto_yes','long_candidate','long_cand_confirm','long_cand_yes','long_cand_cancel','long_cand_cancel_yes','long_backfill','long_bf_confirm','long_bf_yes','long_bf_skip','long_bf_skip_yes'];
const autoStatus={running:'AI 策划中',candidate:'待人工确认',ready_auto:'待自动保存',unchanged:'无需调整',committed:'已保存',failed:'模型或状态异常，未改动大纲',rejected:'已拒绝，未改动大纲'};
const candidateRef=a=>String(a.basis_chapter)+'_'+String(a.job_id).replace(/^novel-outline-/,'');
const parseCandidateRef=s=>/^(\d{1,6})_([a-f0-9-]{36})(?:_(\d{1,2}))?$/.exec(String(s));
const modes={open:'未回收',resolved:'已回收'},states={introduced:'已引入',active:'推进中',resolved:'已回收'};
const clip=(v,n)=>{let s=String(v??'').slice(0,n);return /[\uD800-\uDBFF]$/.test(s)?s.slice(0,-1):s;};
const short=(v,n)=>String(v??'').length>n?clip(v,n-1)+'…':String(v??'');
const scope=i=>[i.guild_id,'soyo'];
const numbers=arg=>/^(\d{1,6})_(\d{1,6})(?:_(\d{1,2}))?$/.exec(String(arg));
const editToken=(revision,chapter,volume)=>revision+'_'+chapter+(volume===undefined?'':'_'+volume);
function pageNum(v){const n=Number(v);return Number.isSafeInteger(n)&&n>=1&&n<=100000?n:0;}
function endNumber(s){if(!/^\d{1,6}$/.test(s||''))throw Error('invalid_volume_end');return Number(s);}
function fieldsForVolume(optional){return [
 {id:'title',label:'卷名',max:80,required:!optional,placeholder:'例如：消失之谜'},
 {id:'end',label:optional?'卷末章（仅末卷可改）':'卷末章号',max:6,required:!optional,placeholder:optional?'留空保留现值':'例如：12'},
 {id:'goal',label:'本卷方向（非既定事实）',max:220,style:2,required:!optional,placeholder:'例如：建立系统规则与代价，保留悬念'},
 {id:'beats',label:optional?'情节节拍（留空不变，- 清空）':'情节节拍（每行一项）',max:600,style:2,required:false,placeholder:'由群友察觉异样引出虚构系统\n让人物选择产生明确代价'}
];}
const goalField={id:'book',label:'全书方向（非最终剧情）',max:400,style:2,placeholder:'例如：从服主失踪群梗出发，逐渐揭开系统规则与代价'};
export function continuityModal(i,action,arg,modal){
 const m=numbers(arg);if(!m)return null;
 if(action==='long_new'&&!m[3])return modal(i,'long_new_submit','新建全书与首卷',[goalField,...fieldsForVolume(false)],arg);
 if(action==='long_book'&&!m[3])return modal(i,'long_book_submit','调整全书方向',[goalField],arg);
 if(action==='long_append'&&!m[3])return modal(i,'long_append_submit','添加下一卷',fieldsForVolume(false),arg);
 if(action==='long_edit'&&Number(m[3])>=1)return modal(i,'long_edit_submit','调整本卷未来方向',fieldsForVolume(true),arg);
 return null;
}
function beats(text){const xs=String(text||'').trim();return xs==='-'?[]:xs.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);}
function formatVolume(v,{heading=true}={}){
 return (heading?'**第 '+v.number+' 卷 · '+v.title+'**\n':'')+'第 '+v.start_chapter+'–'+v.end_chapter+' 章\n方向：'+v.goal+(v.beats.length?'\n节拍：\n'+v.beats.map(b=>'· '+b).join('\n'):'\n节拍：暂未设定');
}
function failure(e){
 const messages={outline_revision_changed:'大纲已被其他操作更新，请重新打开。',outline_confirmation_stale:'确认已过期、版本或人物授权改变，请重新填写。',outline_state_changed_or_busy:'有待审稿、进行中的每日批次，或进度已改变。请处理后重新编辑。',continuity_state_changed_or_busy:'有待审稿、进行中的每日批次，或进度已改变。追踪设置未改变。',continuity_setting_changed:'追踪状态已变化，请重新打开。',outline_completed_volume_changed:'已完卷不能改写，只能新增或调整未来卷。',outline_started_volume_changed:'不能移动已开始卷的起点或覆盖已批准章节。',outline_must_cover_future:'新大纲至少应覆盖下一章。',invalid_long_outline:'请填写有效的大纲。',invalid_volume_end:'请输入有效且连续的卷末章节号。',invalid_volume_order:'卷与卷之间须连续，不能重叠或跳章。',invalid_excluded_outline_text:'新计划含不允许的私人信息或已撤回角色，请检查。',invalid_book_goal:'请检查全书方向，不能包含私人信息。',outline_confirmation_invalid:'确认编号无效，请重新打开。',outline_volume_boundary:'非末卷不能单独改变卷末章号。请先调整未来目标和节拍。'};
 return messages[e?.message]||'操作未完成，请检查字段长度、数字、隐私和当前状态。未改动正文稿件。';
}
export async function renderContinuityPanel(env,i,action,arg,h){
 const {base,row,button,back,confirm}=h;
 if(!canUseNovel(env,i))return base('长篇档案仅编辑本人可见。');
 const db=env.CHAT_DB,[g,n]=scope(i);
 try{
  const w=await readNovelWork(db,g,n);if(!w)return base('先在编辑控制台初始化作品。',[back(i,'editor')]);
  await initOutlineAutomationSchema(db);
  const [setting,record,automation]=await Promise.all([readContinuitySetting(db,g,n),readApprovedOutline(db,g,n),readOutlineAutomation(db,g,n)]);
  const busy=!!w.pending_job,revision=record?.revision??0,token=editToken(revision,w.chapter_no);
  if(action==='long_arc'){
   const attempt=automation.enabled?await readOutlineAttempt(db,g,n,{basisChapter:w.chapter_no}):null;
   return base('## 长篇档案 · 私密\nAI 长线自动维护：'+(automation.enabled?'已启用':'未启用')+(attempt?' · '+(autoStatus[attempt.status]||'处理中'):'')+'\n伏笔与长篇规划接入：'+(setting.enabled?'已启用':'未启用')+'\n'+(record?'已批准大纲 v'+record.revision+' · '+record.outline.volumes.length+' 卷':'尚未配置全书/卷大纲，写稿不受影响。')+'\n累计审核 '+w.chapter_no+' 章'+(busy?' · 当前有待处理稿件，暂不可更改追踪/大纲。':'')+'\n\n大纲是可调整的未来方向，服从已审核剧情、授权与群友决议。只有明确启用后，新写稿才会携带这些私密资料；不会变更旧稿、日更或发布。',[
    row(button(i,'全书/卷大纲','long_outline',1,1),button(i,'伏笔账本','long_clues','open_1',1)),
    row(button(i,'AI 长线自动化','long_auto',0,1),button(i,'大纲候选','long_candidate',0,2,!attempt||attempt.status!=='candidate')),
    row(button(i,setting.enabled?'暂停追踪':'启用追踪','long_toggle',Number(!setting.enabled)+'_'+setting.revision+'_'+w.chapter_no,setting.enabled?2:1,busy),button(i,'返回控制台','editor'))
   ]);
  }
  if(action==='long_auto'){
   const attempt=await readOutlineAttempt(db,g,n,{basisChapter:w.chapter_no}),history=await readHistoricalBackfillStatus(db,g,n);
   const historyLabel=history?.blocking?'待处理（点进伏笔补录）':history?.status==='completed'?'已完成'+(Number.isInteger(history.count)?' · '+history.count+' 条':''):history?.status==='skipped'?'已跳过':history?.status==='not_applicable'?'旧章无法按当前证据规则补录':'暂无待处理';
   return base('## AI 长线自动化 · 私密\n自动维护：'+(automation.enabled?'开启':'关闭')+'\n追踪：'+(setting.enabled?'开启':'关闭')+'\n大纲：'+(record?'v'+record.revision:'未配置')+'\n首章伏笔：'+historyLabel+'\n当前规划：'+(attempt?(autoStatus[attempt.status]||'处理中'):'尚未开始')+'\n\n首份大纲及重大剧情调整需要你确认；安全的未来情节调整和追加新卷自动保存，已完成卷不改写。计划失败不会覆盖已批准大纲或重复请求。',[
    row(button(i,'刷新状态','long_auto'),button(i,'查看候选','long_candidate',0,1,!attempt||attempt.status!=='candidate'),button(i,'首章伏笔补录','long_backfill',0,history?.blocking?1:2)),
    row(button(i,automation.enabled?'暂停 AI 长线':'启用 AI 长线','long_auto_toggle',Number(!automation.enabled)+'_'+automation.revision+'_'+w.chapter_no,automation.enabled?2:1,busy||(!automation.enabled&&!setting.enabled))),
    row(button(i,'返回长篇档案','long_arc'))
   ]);
  }
  if(['long_backfill','long_bf_confirm','long_bf_yes','long_bf_skip','long_bf_skip_yes'].includes(action)){
   const history=await readHistoricalBackfillStatus(db,g,n),ref=arg==='0'?null:/^([a-zA-Z0-9-]{1,40})(?:_(\d{1,2}))?$/.exec(String(arg));
   if(arg!=='0'&&(!ref||ref[1]!==history?.candidateRef))return base('这份伏笔候选已经变化，请重新打开。',[back(i,'long_auto')]);
   const ready=!!history?.candidateRef&&['ready','failure','ready_auto','human_review'].includes(history.status),events=history?.events??[];
   if(action==='long_bf_confirm'&&ready&&events.length)return confirm(i,'保存这份基于第一章原句的待回收伏笔？不会更改原文，也不会把尚未揭晓的内容当作既定事实。','long_bf_yes',history.candidateRef,'long_auto');
   if(action==='long_bf_skip'&&ready)return confirm(i,'跳过此次历史补录？原文和既有伏笔均保留，不会自动重新请求模型。','long_bf_skip_yes',history.candidateRef,'long_auto');
   if(action==='long_bf_yes'||action==='long_bf_skip_yes'){
    if(!ready||!ref)return base('没有可确认的补录候选。',[back(i,'long_auto')]);
    const fn=action==='long_bf_yes'?confirmHistoricalBackfillAttempt:rejectHistoricalBackfillAttempt;
    const done=await fn(db,g,n,{jobId:history.jobId??null,candidateRef:history.candidateRef,editorApproved:true,editorId:i.member.user.id});
    if(!['completed','skipped','already_applied'].includes(done?.status))return base('补录状态已改变，请刷新。原文未改动。',[back(i,'long_auto')]);
    return base(action==='long_bf_yes'?'已处理第一章历史伏笔，长线大纲策划将继续。':'已跳过历史补录，长线大纲策划将继续。',[back(i,'long_auto')]);
   }
   if(!ready)return base('## 第一章伏笔补录\n'+(history?.blocking?'系统正在处理或等待模型。':history?.status==='not_applicable'?'旧章未满足精确归档证据要求，本次不自动补录；后续新章仍可追踪。':history?.status==='completed'?'已完成历史补录。':history?.status==='skipped'?'已明确跳过本次补录。':'暂无待人工处理的补录。')+'\n原文及既有档案不会被改动。',[row(button(i,'刷新状态','long_backfill'),button(i,'返回长线自动化','long_auto'))]);
   const pages=Math.max(1,Math.ceil(events.length/2)),page=ref?.[2]?pageNum(ref[2]):1;if(!page||page>pages)return base('候选页码无效。',[back(i,'long_auto')]);
   const nav=[];if(page>1)nav.push(button(i,'上一页','long_backfill',history.candidateRef+'_'+(page-1)));if(page<pages)nav.push(button(i,'下一页','long_backfill',history.candidateRef+'_'+(page+1)));
   const lines=events.slice((page-1)*2,page*2).map(v=>'**'+v.label+'**\n待揭晓：'+v.question+'\n原文：「'+v.evidence+'」').join('\n\n');
   return base('## 首章伏笔补录 · 第 '+page+'/'+pages+' 页\n'+(lines||'模型没有可保存的明确候选。你可以跳过本次补录后继续长线生成。')+'\n\n仅记录原句支持的未解问题，不改变正文。',[
    ...(nav.length?[row(...nav)]:[]),
    row(button(i,'确认全部伏笔','long_bf_confirm',history.candidateRef,1,!events.length),button(i,'跳过本次','long_bf_skip',history.candidateRef,2),button(i,'返回','long_auto'))
   ]);
  }
  if(action==='long_auto_toggle'||action==='long_auto_yes'){
   const m=/^([01])_(\d{1,6})_(\d{1,6})$/.exec(arg);if(!m)return base('设置确认已失效。',[back(i,'long_auto')]);
   const desired=m[1]==='1',rev=Number(m[2]),chapter=Number(m[3]);
   if(busy||automation.revision!==rev||w.chapter_no!==chapter||automation.enabled===desired||desired&&!setting.enabled)return base('状态已变化或伏笔追踪尚未启用，请重新打开。',[back(i,'long_auto')]);
   if(action==='long_auto_toggle')return confirm(i,desired?'启用 AI 长线维护：系统使用独立策划模型生成历史伏笔候选和未来大纲。首份及重大修改需你确认，安全调整自动保存。不会更改旧正文或发布稿件。':'暂停后，不再自动创建或保存长篇计划；已批准大纲和伏笔继续保留。','long_auto_yes',arg,'long_auto');
   await readDailyStatus(db,g,n);
   const changed=await setOutlineAutomation(db,g,n,{enabled:desired,editorApproved:true,expectedRevision:rev,expectedChapter:chapter});
   return base(changed.enabled?'已启用 AI 长线维护。定时任务将生成候选，请在此刷新查看。':'已暂停 AI 长线维护，历史档案保留。',[back(i,'long_auto')]);
  }
  if(['long_candidate','long_cand_confirm','long_cand_yes','long_cand_cancel','long_cand_cancel_yes'].includes(action)){
   const ref=arg==='0'?null:parseCandidateRef(arg),basis=ref?Number(ref[1]):w.chapter_no;
   if((arg!=='0'||action!=='long_candidate')&&!ref)return base('候选编号无效。',[back(i,'long_auto')]);
   const attempt=await readOutlineAttempt(db,g,n,{basisChapter:basis});
   if(!attempt||attempt.status!=='candidate'||basis!==w.chapter_no||ref&&attempt.job_id!=='novel-outline-'+ref[2])return base('当前没有可确认的候选，或候选已失效。',[back(i,'long_auto')]);
   const key=candidateRef(attempt),candidate=JSON.parse(attempt.outline_json);
   if(action==='long_cand_confirm')return confirm(i,'确认整份大纲（共 '+candidate.volumes.length+' 卷）作为未来参考？此操作不修改批准正文、真实授权或已结算投票。','long_cand_yes',key,'long_auto');
   if(action==='long_cand_cancel')return confirm(i,'拒绝该候选？既有正式大纲不变，此次模型任务不会自动重试。','long_cand_cancel_yes',key,'long_auto');
   if(action==='long_cand_yes'||action==='long_cand_cancel_yes'){
    const roster=await readCastSnapshot(db,g,n);await readDailyStatus(db,g,n);
    if(action==='long_cand_yes'){
     await commitOutlineAttempt(db,g,n,{basisChapter:basis,jobId:attempt.job_id,editorApproved:true,excluded:roster.excluded});
     return base('已确认长期大纲。后续日更将参考该版本，自动继续安全维护。',[row(button(i,'查看正式大纲','long_outline',1),button(i,'返回长篇档案','long_arc'))]);
    }
    await cancelOutlineAttempt(db,g,n,{basisChapter:basis,jobId:attempt.job_id,editorApproved:true});
    return base('已拒绝候选，正式大纲未改变。',[back(i,'long_auto')]);
   }
   // Every field is available exactly as staged; split long beat lists so Discord never clips them.
   const pages=[['全书方向',candidate.book_goal],...candidate.volumes.flatMap(v=>[
    ['第 '+v.number+' 卷 · '+v.title,'第 '+v.start_chapter+'–'+v.end_chapter+' 章\n方向：'+v.goal+(v.beats.length?'\n节拍：\n'+v.beats.slice(0,4).map(b=>'· '+b).join('\n'):'\n暂无节拍')],
    ...(v.beats.length>4?[['第 '+v.number+' 卷 · 后续节拍',v.beats.slice(4).map(b=>'· '+b).join('\n')]]:[])
   ])];
   const page=ref?.[3]?pageNum(ref[3]):1;if(!page||page>pages.length)return base('候选页码无效。',[back(i,'long_auto')]);
   const nav=[];if(page>1)nav.push(button(i,'上一页','long_candidate',key+'_'+(page-1)));if(page<pages.length)nav.push(button(i,'下一页','long_candidate',key+'_'+(page+1)));
   // Confirm token binds exact persisted candidate, including chapter basis and job ID.
   return base('## AI 大纲候选 · 第 '+page+'/'+pages.length+' 页\n**'+pages[page-1][0]+'**\n'+pages[page-1][1]+'\n\n待确认 · 基于第 '+basis+' 章。仅为未来安排。',[
    ...(nav.length?[row(...nav)]:[]),
    row(button(i,'确认整份大纲','long_cand_confirm',key,1),button(i,'拒绝候选','long_cand_cancel',key,4),button(i,'返回','long_auto'))
   ]);
  }
  if(action==='long_toggle'||action==='long_toggle_yes'){
   const m=/^([01])_(\d{1,6})_(\d{1,6})$/.exec(arg);
   if(!m)return base('追踪设置确认失效。',[back(i,'long_arc')]);
   const desired=m[1]==='1',rev=Number(m[2]),chapter=Number(m[3]);
   if(action==='long_toggle'){
    if(busy||setting.revision!==rev||w.chapter_no!==chapter||setting.enabled===desired)return base('当前状态已变化或有待审稿，请重新打开。',[back(i,'long_arc')]);
    return confirm(i,desired?'启用后，新写稿会参考私密长期大纲（如尚未配置则继续正常写作），并记录经审核批准的伏笔原文证据。不会重新生成、读取群聊、批准或发布现有稿件。':'暂停后，新写稿不再附加长篇资料/新增伏笔。已批准大纲与历史证据仍保留，不影响现有存档。','long_toggle_yes',arg,'long_arc');
   }
   await readDailyStatus(db,g,n);const changed=await setContinuitySetting(db,g,n,{enabled:desired,expectedRevision:rev,expectedChapter:chapter,editorApproved:true,blockDaily:true});
   return base(changed.enabled?'已启用长篇接入。仅后续新稿生效，未配置大纲也可正常写作。':'已暂停长篇接入，历史资料仍保留。',[back(i,'long_arc')]);
  }
  if(action==='long_outline'){
   if(!record)return base('## 全书/卷大纲 · 暂无\n不必一次填完整本书。先设置全书方向和首卷范围，之后可追加未来卷。\n\n参考思路（不是已定剧情）：\n· 全书方向：从失踪趣事切入，逐步揭开虚构系统规则与代价。\n· 首卷：建立群友熟悉的身份与系统反差，保留长期悬念。\n· 篇幅：例如首卷到第12章，可按实际剧情调整。',[
    row(button(i,'AI 大纲候选','long_candidate',0,1),button(i,'手动新建首卷','long_new',token,2,busy)),
    row(button(i,'AI 自动化状态','long_auto'),button(i,'返回长篇档案','long_arc'))
   ]);
   const page=pageNum(arg);if(!page||page>record.outline.volumes.length)return base('卷页码已经变化。',[row(button(i,'回到首卷','long_outline',1),button(i,'返回长篇档案','long_arc'))]);
   const v=record.outline.volumes[page-1],finished=v.end_chapter<=w.chapter_no;
   const details='## 全书/卷大纲 · v'+record.revision+'\n全书方向：'+record.outline.book_goal+'\n\n'+formatVolume(v)+'\n'+(finished?'已完卷 · 只读':'未来/当前卷 · 可调整')+'\n已批准大纲是未来参考，不代表这些情节已经发生。';
   const nav=[];if(page>1)nav.push(button(i,'上一卷','long_outline',page-1));if(page<record.outline.volumes.length)nav.push(button(i,'下一卷','long_outline',page+1));
   return base(details,[
    ...(nav.length?[row(...nav)]:[]),
    row(button(i,'调整全书','long_book',token,2,busy),button(i,'调整本卷','long_edit',editToken(revision,w.chapter_no,page),2,busy||finished),button(i,'追加下一卷','long_append',token,1,busy||record.outline.volumes.length>=20)),
    row(button(i,'返回长篇档案','long_arc'))
   ]);
  }
  if(action==='long_cancel'){const ok=await cancelOutlineCandidate(db,g,n,i.member.user.id,arg);return base(ok?'已取消候选修改，正式大纲未改变。':'此候选已失效、已保存或已更换；未取消新的候选。',[back(i,'long_arc')]);}
  if(action==='long_confirm'){
   const roster=await readCastSnapshot(db,g,n);await readDailyStatus(db,g,n);
   const next=await confirmOutlineCandidate(db,g,n,i.member.user.id,arg,{excluded:roster.excluded,expectedCastVersion:roster.version});
   return base('已确认长期大纲 v'+next.revision+'。这只是未来写作参考，不更改已审核篇章、当前稿件或已结算投票。'+(setting.enabled?'后续新稿会使用此版本。':'当前尚未启用长篇接入，可在长篇档案中选择启用。'),[row(button(i,'查看大纲','long_outline',1),button(i,'返回长篇档案','long_arc'))]);
  }
  if(action==='long_clues'){
   const m=/^(open|resolved)_(\d{1,6})$/.exec(arg),page=m&&pageNum(m[2]);if(!page)return base('伏笔页码无效。',[back(i,'long_arc')]);
   const mode=m[1],roster=await readCastSnapshot(db,g,n);
   const info=await readForeshadowingLedger(db,g,n,{state:mode,page,limit:3,excluded:roster.excluded});
   const lines=info.rows.map(v=>'**'+v.id+' · '+v.label+'**　'+states[v.state]+'\n引入第 '+v.introduced_chapter+' 章 · 最近第 '+v.last_chapter+' 章\n'+short(v.question,150)+'\n证据：「'+short(v.last_evidence,110)+'」').join('\n\n');
   const nav=[];if(page>1)nav.push(button(i,'上一页','long_clues',mode+'_'+(page-1)));if(info.nextId)nav.push(button(i,'下一页','long_clues',mode+'_'+(page+1)));
   return base('## 伏笔账本 · '+modes[mode]+' · 第 '+page+' 页\n'+(lines||'本页暂无可显示的伏笔。'+(setting.enabled?'只记录正式批准章节中的证据。':'追踪尚未启用或已暂停。'))+'\n\n未回收的线索不会因本章未出现而消失。',[
    row(button(i,'未回收',mode==='open'?'long_clues_mode':'long_clues',mode==='open'?'open':'open_1',mode==='open'?1:2,mode==='open'),button(i,'已回收',mode==='resolved'?'long_clues_mode':'long_clues',mode==='resolved'?'resolved':'resolved_1',mode==='resolved'?1:2,mode==='resolved')),
    ...(info.rows.length?[row(...info.rows.map(v=>button(i,v.id+' 详情','long_history',mode+'_'+v.id+'_1')))]:[]),
    ...(nav.length?[row(...nav)]:[]),
    row(button(i,'返回长篇档案','long_arc'))
   ]);
  }
  if(action==='long_history'){
   const m=/^(open|resolved)_(F-\d{6})_(\d{1,6})$/.exec(arg),page=m&&pageNum(m[3]);if(!page)return base('伏笔编号无效。',[back(i,'long_arc')]);
   const mode=m[1],id=m[2],roster=await readCastSnapshot(db,g,n);
   const info=await readForeshadowingHistory(db,g,n,id,{page,limit:5,excluded:roster.excluded});
   const nav=[];if(page>1)nav.push(button(i,'上一页','long_history',mode+'_'+id+'_'+(page-1)));if(info.nextChapter)nav.push(button(i,'下一页','long_history',mode+'_'+id+'_'+(page+1)));
   return base('## '+id+' · 证据历史 · 第 '+page+' 页\n'+(info.rows.map(r=>'**第 '+r.chapter_no+' 章 · '+states[r.state]+'**\n「'+r.evidence+'」').join('\n\n')||'暂无可显示的已批准证据。'),[...(nav.length?[row(...nav)]:[]),row(button(i,'返回伏笔列表','long_clues',mode+'_1'),button(i,'返回长篇档案','long_arc'))]);
  }
  return base('长篇档案页面无效。',[back(i,'long_arc')]);
 }catch(e){return base(failure(e),[back(i,'long_arc')]);}
}
export async function submitContinuityForm(env,i,action,arg,fields,h){
 const {base,row,button,back}=h;
 if(!canUseNovel(env,i))return base('长篇档案仅编辑本人可见。');
 const db=env.CHAT_DB,[g,n]=scope(i);
 try{
  const m=numbers(arg);if(!m)throw Error('outline_confirmation_invalid');
  const revision=Number(m[1]),chapter=Number(m[2]),number=m[3]?Number(m[3]):null,w=await readNovelWork(db,g,n);
  if(!w||w.chapter_no!==chapter||w.pending_job)throw Error('outline_state_changed_or_busy');
  const [old,roster,daily]=await Promise.all([readApprovedOutline(db,g,n),readCastSnapshot(db,g,n),readDailyStatus(db,g,n)]);
  if(daily||(old?.revision??0)!==revision)throw Error('outline_state_changed_or_busy');
  let candidate,changed;
  if(action==='long_new_submit'){
   if(old||number!==null)throw Error('outline_revision_changed');
   candidate={book_goal:fields.book,volumes:[{number:1,title:fields.title,start_chapter:1,end_chapter:endNumber(fields.end),goal:fields.goal,beats:beats(fields.beats)}]};changed=1;
  }else{
   if(!old)throw Error('outline_revision_changed');candidate=structuredClone(old.outline);
   if(action==='long_book_submit'){if(number!==null)throw Error('outline_confirmation_invalid');candidate.book_goal=fields.book;}
   else if(action==='long_append_submit'){if(number!==null)throw Error('outline_confirmation_invalid');const prior=candidate.volumes.at(-1);changed=prior.number+1;candidate.volumes.push({number:changed,title:fields.title,start_chapter:prior.end_chapter+1,end_chapter:endNumber(fields.end),goal:fields.goal,beats:beats(fields.beats)});}
   else if(action==='long_edit_submit'){
    const v=candidate.volumes[number-1];if(!v||v.end_chapter<=chapter)throw Error('outline_completed_volume_changed');changed=number;
    if(fields.title?.trim())v.title=fields.title;if(fields.goal?.trim())v.goal=fields.goal;if(fields.beats?.trim())v.beats=beats(fields.beats);
    if(fields.end?.trim()){const end=endNumber(fields.end);if(number!==candidate.volumes.length&&end!==v.end_chapter)throw Error('outline_volume_boundary');v.end_chapter=end;}
   }else throw Error('outline_confirmation_invalid');
  }
  const preview=action==='long_book_submit'?'新全书方向：'+candidate.book_goal:action==='long_new_submit'?'全书方向：'+candidate.book_goal+'\n\n'+formatVolume(candidate.volumes[0]):formatVolume(candidate.volumes[changed-1]);
  if(preview.length>1670)throw Error('invalid_long_outline');
  const staged=await stageOutlineCandidate(db,g,n,i.member.user.id,candidate,{expectedRevision:revision,expectedChapter:chapter,expectedCastVersion:roster.version,excluded:roster.excluded});
  const summary=action==='long_book_submit'?'新全书方向：'+staged.outline.book_goal:action==='long_new_submit'?'全书方向：'+staged.outline.book_goal+'\n\n'+formatVolume(staged.outline.volumes[0]):formatVolume(staged.outline.volumes[changed-1]);
  // Preview exact proposed edits (max modal input under Discord limits). Nothing approved until
  // a separate owner-bound confirmation; stale/expired/cross-editor tokens are rejected.
  if(summary.length>1670)throw Error('invalid_long_outline');
  return base('## 长篇大纲 · 候选预览\n'+summary+'\n\n尚未批准 · 当前版本 v'+revision+' · 15分钟内可确认。未来安排须服从实际剧情及群友决议。',[row(button(i,'确认保存','long_confirm',staged.token,4),button(i,'取消','long_cancel',staged.token))]);
 }catch(e){return base(failure(e),[back(i,'long_arc')]);}
}
