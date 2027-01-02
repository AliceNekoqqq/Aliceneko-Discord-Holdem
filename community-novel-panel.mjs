// Private, owner-bound novel navigation using native Discord components.
import {canUseNovel,canParticipateNovel,canManageOwnCard,handleNovelCommand,readNovelReviewPage,branchText,cardText} from './community-novel-ui.mjs';
import {readerChapters,readerRewards,readPublishedChapterPage} from './community-novel-reader.mjs';
import {readNovelWork,readNovelDraft,recoverCompleteNovelDraft,listNovelChapters,readNovelChapter,approveNovelChapter} from './community-novel.mjs';
import {readBranchPoll} from './community-novel-branches.mjs';
import {listNovelProposals,isProposalWindowClosed} from './community-novel-proposals.mjs';
import {getNpc,isCastJobCurrent} from './community-novel-cast.mjs';
import {initPublicationSchema,readNovelPublication,readPublicationFloors,publishNovelChapter} from './community-novel-forum.mjs';
import {readDailyStatus} from './community-novel-daily.mjs';
import {readNovelNextLink} from './community-novel-next-link.mjs';
import {readForumProgress,retiredLegacyPoll,setManagedForum,runManagedForumTick,verifiedPublicSlot,resetManagedForumRejected} from './community-novel-managed-forum.mjs';
import {styleNovelSurface} from './community-novel-appearance.mjs';
import {readEditorialStatus,canRetryReasoningOnlyReview,retryReasoningOnlyReview} from './community-novel-editorial.mjs';
import {readManualRun} from './community-novel-manual-state.mjs';
import {manualStartSnapshot,startManualEditor,readManualEditorStatus,formatManualEditorStatus} from './community-novel-manual-editor.mjs';
import {writerDiagnosticConfig,runWriterDiagnostic,formatWriterDiagnostic,parseProbeRole,probeRoleLabels} from './community-novel-writer-diagnostics.mjs';
import {continuityActions,continuityModal,renderContinuityPanel,submitContinuityForm} from './community-novel-continuity-panel.mjs';
import {isReaderArchiveAction,isReaderArchiveInteraction,renderReaderArchivePanel,readerArchiveModalResponse,handleReaderArchiveInteraction} from './community-novel-reader-archive-panel.mjs';
const publicationLabel=p=>({published:'已发布',sending:'发布中',rejected:'明确失败',ready:'待继续补楼',unknown:'结果未知'}[p?.status]||(p?'状态异常':'待发布'));
const P='novel-panel:',uid=i=>i.member?.user?.id;
const snow=v=>typeof v==='string'&&/^\d{17,20}$/.test(v);
const validPage=n=>Number.isSafeInteger(n)&&n>=1&&n<=100000;
const clip=(v,n)=>{let s=String(v??'').slice(0,n);if(/[\uD800-\uDBFF]$/.test(s))s=s.slice(0,-1);return s;};
const safe=(v,n)=>clip(v,n).replace(/[\r\n]/g,' ');
const cid=(i,action,arg='0')=>P+uid(i)+':'+action+':'+arg;
const row=(...components)=>({type:1,components});
const button=(i,label,action,arg='0',style=2,disabled=false)=>({type:2,style,label,custom_id:cid(i,action,arg),disabled});
const link=(label,url)=>({type:2,style:5,label,url});
const base=(content,components=[])=>({content:clip(content,1950),components,embeds:[],allowed_mentions:{parse:[]},flags:64});
const nav=(i,editor)=>row(button(i,'小说大厅','home'),button(i,'共创中心','community'),...(editor?[button(i,'编辑控制台','editor')]:[]));
const back=(i,page='home')=>row(button(i,'返回',''+page));
const pager=(i,action,page,total)=>row(button(i,'上一页',action,page-1,2,page<=1),button(i,page+'/'+total,'page_indicator',page,2,true),button(i,'下一页',action,page+1,2,page>=total));
const select=(i,action,options,placeholder)=>row({type:3,custom_id:cid(i,action),placeholder,min_values:1,max_values:1,options});
const option=(label,value,description)=>({label:safe(label,100),value:String(value),...(description?{description:safe(description,100)}:{})});
// Compact job-bound references keep Discord custom_id below 100 characters even for recovered job IDs.
async function draftRef(jobId){const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(jobId)));return 'j-'+Array.from(bytes.slice(0,12),b=>b.toString(16).padStart(2,'0')).join('');}
async function resolveDraftRef(db,g,n,arg){const j=await readNovelDraft(db,g,n);return j&&(arg===j.jobId||arg===await draftRef(j.jobId))?j:null;}
function parse(i){
 // Leave room for a 20-digit owner and approve_yes within Discord's 100-character limit.
 const m=/^novel-panel:(\d{17,20}):([a-z_]{1,24}):([a-zA-Z0-9_-]{1,55})$/.exec(i.data?.custom_id||'');
 if(m&&m[3].length>48&&!/^(approve|reject|recover)(_yes)?$/.test(m[2]))return null;
 return m&&m[1]===uid(i)?{action:m[2],arg:m[3]}:null;
}
export function isNovelReviewClick(i){return i.type===3&&parse(i)?.action==='draft';}
export function isNovelPanelInteraction(i){return [3,5].includes(i.type)&&typeof i.data?.custom_id==='string'&&i.data.custom_id.startsWith(P);}
const editorActions=new Set([...continuityActions,'manual_editor','manual_editor_yes','manual_status','approve_override_yes','writer_diag','writer_models','writer_generate','writer_generate_yes','editor','status','outline','draft','recover','review_retry','review_retry_yes','approve','approve_yes','reject','reject_yes','create','generate','generate_yes','settle','settle_yes','branch_open','branch_close','branch_close_yes','tie','publish_list','publish','publish_yes','publish_floors','publish_floors_yes','retry','retry_yes','forum_admin','forum_logs','forum_start','forum_start_yes','forum_pause','forum_pause_yes','forum_refresh','forum_retry','forum_retry_yes']);
function authorized(env,i,action){
 if(!snow(uid(i))||!snow(i.guild_id))return false;
 if(action==='reader_page')return env.COMMUNITY_NOVEL_ENABLED==='1'&&i.guild_id===env.COMMUNITY_NOVEL_TEST_GUILD_ID&&!i.member?.user?.bot;
 if(editorActions.has(action))return canUseNovel(env,i);
 if(['card','card_back','withdraw','withdraw_yes'].includes(action)&&canManageOwnCard(env,i))return true;
 return canUseNovel(env,i)||canParticipateNovel(env,i);
}
function command(env,i,name,values={}){
 return handleNovelCommand(env,{...i,data:{options:[{name:'小说',options:[{name,options:Object.entries(values).map(([name,value])=>({name,value}))}]}]}});
}
async function result(env,i,name,values={},destination='editor'){
 const r=await command(env,i,name,values);return base(r.data?.content||'操作未完成。',[back(i,destination)]);
}
function confirm(i,text,action,arg,destination='editor'){
 return base(text,[row(button(i,'确认',action,arg,4),button(i,'取消',destination))]);
}
function modal(i,action,title,fields,arg='0'){
 return {type:9,data:{custom_id:cid(i,action,arg),title,components:fields.map(f=>row({type:4,custom_id:f.id,label:f.label,style:f.style||1,required:f.required!==false,max_length:f.max,...(f.placeholder?{placeholder:clip(f.placeholder,100)}:{}),...(f.value!==undefined?{value:clip(f.value,f.max)}:{})}))}};
}
const fields=i=>Object.fromEntries((i.data?.components||[]).flatMap(r=>r.components||[]).filter(c=>c.type===4&&typeof c.value==='string').map(c=>[c.custom_id,c.value]));
function modalFor(i,action,arg){
 if(action==='proposal_form')return validPage(Number(arg))?modal(i,'proposal_submit','第 '+Number(arg)+' 章 · 剧情提案',[{id:'idea',label:'公开剧情提案（勿填写现实隐私）',style:2,max:240}],arg):null;
 if(action==='npc_form')return /^[a-zA-Z0-9_-]{1,48}$/.test(arg)?modal(i,'npc_submit','申请或修订小说人物卡',[{id:'alias',label:'角色名（首次确认后保持一致）',max:30},{id:'personality',label:'性格与行为倾向',style:2,max:120},{id:'voice',label:'语言风格与口头禅',style:2,max:100},{id:'role',label:'虚构身份及与主角关系',style:2,max:100},{id:'permissions',label:'允许项：搞笑 战败 反派 退场（空=否）',max:40,required:false}],arg==='0'?'new':arg):null;
 return continuityModal(i,action,arg,modal);
}
export function novelPanelModalResponse(env,i){
 if(isReaderArchiveInteraction(i))return readerArchiveModalResponse(env,i);
 const p=parse(i);if(i.type!==3||!p||!authorized(env,i,p.action))return null;
 return modalFor(i,p.action,p.arg);
}
const forumSlots={home:'小说大厅',cast:'参演登记处',proposals:'提案委员会',rewards:'系统奖励图鉴'};
function slotName(slot){
 return Object.hasOwn(forumSlots,slot)?forumSlots[slot]:/^poll-\d{1,6}$/.test(slot)?'第 '+slot.slice(5)+' 章投票':'';
}
const runLabels={
 forum_unavailable:'读取论坛失败',tags_blocked:'更新标签失败',tags_updated:'已补齐标签',
 refresh_blocked:'更新受阻',refreshed:'已更新',published:'已创建',rejected:'发帖被拒绝',
 unknown:'发送结果未知，已锁定',pin_blocked:'大厅置顶受阻',pin_preserved:'保留其他置顶',
 pinned:'大厅已置顶',up_to_date:'内容已同步',pending_attention:'有帖子待处理',retired_legacy_poll:'旧投票入口已退役',
 failed:'维护中断',claimed_elsewhere:'其他任务已接手',inactive_or_busy:'维护已暂停或正在执行',disabled:'维护未配置'
};
const forumReasons={
 novel_forum_mismatch:'请核对服务器、频道 ID 和论坛类型',
 novel_forum_tag_capacity:'标签空间不足，请为所需标签腾出位置',
 novel_forum_tag_moderated:'已有同名受限标签，请核对标签权限',
 novel_forum_tag_invalid:'标签不可用，请检查论坛标签',
 novel_forum_tags_invalid:'论坛标签数据异常',novel_forum_threads_invalid:'无法读取帖子列表',
 novel_forum_thread_mismatch:'已登记帖子与论坛不匹配',thread_locked:'帖子已锁定，请先解锁',
 network_or_response_unknown:'网络异常或响应不完整',database_error:'数据库异常，请查看 Worker 日志',
 query_limit:'本轮请求超限，请检查 Worker 日志',maintenance_failed:'请查看 Worker 日志'
};
function forumReason(error,stage){
 if(!error)return '';
 const http=/^discord_http_(\d{3})(?:_(\d{1,12}))?$/.exec(error);
 if(!http)return Object.hasOwn(forumReasons,error)?forumReasons[error]:'请检查维护日志';
 const [,status,code]=http;
 const permission=stage==='tags_blocked'?'检查管理频道权限':stage==='pin_blocked'?'检查管理帖子权限':
  stage==='forum_unavailable'?'检查查看频道权限':'检查查看频道、发帖及管理帖子权限';
 const note=({400:'请求被拒，请检查标签及频道设置',401:'请核对机器人凭据',403:permission,
  404:'请核对论坛或帖子是否存在',429:'Discord 限流，请稍后再试'})[status]||'Discord 服务异常';
 return 'HTTP '+status+(code?' / '+code:'')+' · '+note;
}
function forumResult(r){
 const name=slotName(r.slot),reason=forumReason(r.error,r.status);
 return [name,Object.hasOwn(runLabels,r.status)?runLabels[r.status]:'状态未知',reason].filter(Boolean).join(' · ');
}
const runTime=(r,style='R')=>'<t:'+Math.floor(r.started_at/1000)+':'+style+'>';
const runSource=r=>r.source==='manual'?'手动':'定时';
async function forumPanel(env,i,logs=false,notice=''){
 if(env.COMMUNITY_NOVEL_FORUM_MANAGEMENT_ENABLED!=='1')return base('论坛自动维护开关尚未配置。',[back(i,'editor')]);
 if(!snow(env.COMMUNITY_NOVEL_FORUM_ID)||!env.BOT_TOKEN)return base('请检查论坛频道 ID 和机器人凭据是否已配置。',[back(i,'editor')]);
 const s=await readForumProgress(env,i.guild_id),now=Date.now();
 const last=s.runs[0],cron=s.runs.find(r=>r.source==='cron'),busy=s.leaseUntil>now;
 if(logs){
  const lines=s.runs.slice(0,10).map(r=>runTime(r,'f')+' · '+runSource(r)+' · '+forumResult(r));
  return base(['## 论坛维护 · 运行日志','最近 10 轮，最新在前。时间按本地时区显示。','',...(
   lines.length?lines:['暂无记录。启用后的首轮维护结束时会写入结果。'])].join('\n'),[
   row(button(i,'刷新日志','forum_logs'),button(i,'返回进度','forum_admin'))]);
 }
 const map=new Map(s.posts.map(p=>[p.slot,p])),slots=Object.keys(forumSlots);
 const count=slots.filter(k=>map.get(k)?.status==='published').length;
 const issues=s.posts.filter(p=>!retiredLegacyPoll(p)&&(p.status!=='published'||p.error));
 const rejected=issues.filter(p=>p.status==='rejected').length;
 const uncertain=issues.some(p=>['unknown','sending'].includes(p.status));
 const pin=s.pinState==='pinned'?'已登记置顶':last?.status==='pin_preserved'?'保留已有置顶':last?.status==='pin_blocked'?'置顶受阻':'待检查';
 const lines=['## 论坛初始化与维护',...(notice?[notice,'']:[]),
  '**常驻帖 '+count+'/4**  '+'▰'.repeat(count)+'▱'.repeat(4-count)+'  '+count*25+'%',
  '自动维护 · '+(s.enabled?'已开启':'未开启')+(busy?' · 本轮执行中':'')+'\n大厅 · '+pin,'','**常驻终端**'];
 for(const slot of slots){
  const p=map.get(slot),published=p?.status==='published';
  const label=published?(p.error?'已创建，更新受阻':'已创建'):!p?'待创建':
   p.status==='rejected'?'被拒绝':p.status==='sending'?(busy?'发送中':'发送待核实'):'结果未知';
  const name=published&&snow(p.thread_id)?'['+forumSlots[slot]+'](https://discord.com/channels/'+i.guild_id+'/'+p.thread_id+')':forumSlots[slot];
  lines.push((!p?'○ ':published&&!p.error?'✓ ':'⚠ ')+name+' · '+label+(p?.error?' · '+forumReason(p.error,p.status):''));
 }
 const polls=s.posts.filter(p=>/^poll-\d+$/.test(p.slot));
 if(polls.length)lines.push('旧剧情投票帖 · 已保留 '+polls.filter(p=>p.status==='published').length+'，已退役 '+polls.filter(retiredLegacyPoll).length+'，待处理 '+polls.filter(p=>!retiredLegacyPoll(p)&&(p.status!=='published'||p.error)).length+'（不再单独新建）');
 lines.push('','**运行记录**',last?'**最近执行** '+runTime(last)+' · '+runSource(last)+' · '+forumResult(last):'**最近执行** 暂无记录，首轮结束后显示。');
 if(s.enabled){
  if(!cron)lines.push('最近 20 轮内暂无定时记录。首次启用可等一分钟后刷新，仍无记录请检查定时触发器。');
  else if(now-cron.started_at>180000)lines.push('⚠ 最近定时执行在 '+runTime(cron)+'，请检查定时触发器和 Worker 日志。');
  else if(last!==cron)lines.push('最近定时执行 '+runTime(cron));
  if(!busy&&!last?.error&&count<4&&slots.some(k=>!map.has(k)))lines.push('下一项常驻帖 · '+forumSlots[slots.find(k=>!map.has(k))]);
 }else lines.push('启用后会在指定论坛补充标签和常驻帖。');
 if(uncertain)lines.push('发送结果待核实，请先查看论坛。系统不会自动重发这些帖子。');
 if(rejected)lines.push('有 '+rejected+' 项被明确拒绝。修复后可解除失败锁，再执行维护。');
 lines.push('','-# 每分钟检查一次，每轮最多处理一个帖子。刷新只查看进度，立即维护可能公开发帖。');
 return base(lines.join('\n'),[
  row(button(i,'刷新进度','forum_admin',0,2),button(i,'立即维护','forum_refresh',0,s.enabled&&!busy?1:2,!s.enabled||busy),button(i,'查看运行日志','forum_logs')),
  row(button(i,'初始化／启用','forum_start',0,s.enabled?2:1,s.enabled),button(i,'暂停维护','forum_pause',0,2,!s.enabled)),
  row(button(i,'解除明确失败锁','forum_retry',0,2,!rejected)),
  back(i,'editor')]);
}

async function renderPanel(env,i,action='home',arg='0'){
 if(isReaderArchiveAction(action))return renderReaderArchivePanel(env,i,action,String(arg));
 const editor=canUseNovel(env,i),db=env.CHAT_DB,g=i.guild_id,n='soyo';
 if(!authorized(env,i,action))return base('此页面未开放，或你没有相应权限。');
 if(!db)return base('小说数据库尚未配置。');
 if(action==='reader_page'){const m=/^(\d{1,6})-(\d{1,6})$/.exec(arg);return m?renderPublishedReading(env,i,Number(m[1]),Number(m[2])):base('阅读页码无效。');}
 if(continuityActions.includes(action))return renderContinuityPanel(env,i,action,arg,{base,row,button,back,confirm});
 const page=Number(arg)||1;
 if(action==='home'){
  let latest=null;try{latest=await readerChapters(env,g,{limit:1});}catch(e){if(!editor)throw e;}
  return base('## 身为服主的我，竟然觉醒了三角洲行动系统\n我们永远不知道 SOYO 的系统奖励有多丰厚。\n\n'+(latest?.rows.length?'最新公开：第 '+latest.rows[0].chapter_no+' 章 · '+latest.rows[0].title+'\n累计公开 '+latest.total+' 章':'暂无公开章节。'),[
   ...(latest?.rows.length?[row(link('阅读最新章','https://discord.com/channels/'+g+'/'+latest.rows[0].thread_id))]:[]),
   row(button(i,'章节目录','catalog',1,2),button(i,'系统奖励图鉴','rewards',1),button(i,'故事回顾','arc_home')),
   row(button(i,'共创中心','community',0,1),...(editor?[button(i,'编辑控制台','editor')]:[]),button(i,'刷新','home'))
  ]);
 }
 if(action==='catalog'||action==='rewards'){
  if(!validPage(page))return base('页码无效。',[back(i)]);
  const size=action==='catalog'?6:5;
  const data=await (action==='catalog'?readerChapters:readerRewards)(env,g,{offset:(page-1)*size,limit:size});
  const total=Math.max(1,Math.ceil(data.total/size));
  if(page>total)return renderPanel(env,i,action,String(total));
  const text=action==='catalog'?data.rows.map(r=>'**[第 '+r.chapter_no+' 章 · '+safe(r.title,100).replace(/[\[\]]/g,'')+'](https://discord.com/channels/'+g+'/'+r.thread_id+')**'):data.rows.map(r=>'第 '+r.chapter_no+' 章 · '+r.kind+' · **'+safe(r.name,80)+'**\n'+safe(r.detail,180));
  return base('## '+(action==='catalog'?'公开章节目录':'公开奖励图鉴')+'\n'+(text.join('\n\n')||'暂无公开内容。'),[pager(i,action,page,total),nav(i,editor)]);
 }
 if(action==='community'){
  const w=await readNovelWork(db,g,n),chapter=(w?.chapter_no||0)+1;
  const closed=!w||!!w.pending_job||await isProposalWindowClosed(db,g,n,chapter),own=await getNpc(db,g,n,uid(i));
  return base('## 共创中心\n第 '+chapter+' 章 · '+(!w?'等待初始化':w.pending_job?'正在创作，提案已关闭':closed?'提案已截止':'提案开放中')+'\n\n主线三选一决定大方向；自定义提案需至少 5 票赞成且赞成率达到 60%。参演需本人确认人物卡。',[
   row(button(i,'主线投票','branch',0,1),button(i,'剧情提案','proposals',0,2)),row(button(i,'提交提案','proposal_form',chapter,2,closed),button(i,'我的角色','card'),...(!own?[button(i,'申请参演','npc_form','new')]:[])),nav(i,editor)]);
 }
 if(action==='branch'){
  const w=await readNovelWork(db,g,n),chapter=(w?.chapter_no||0)+1,p=await readBranchPoll(db,g,n,chapter);
  const components=[];if(p?.status==='open')components.push(row(...[1,2,3].map(k=>button(i,'投票 '+['A','B','C'][k-1],'branch_vote',chapter+'_'+k,1))));
  components.push(row(button(i,'刷新','branch'),button(i,'返回共创','community')));
  return base(branchText(p),components);
 }
 if(action==='branch_vote'){
  const m=/^(\d{1,6})_([123])$/.exec(arg);if(!m)return base('选项无效。',[back(i,'branch')]);
  const r=await command(env,i,'主线投票',{'章节':Number(m[1]),'选择':Number(m[2])});
  const next=await renderPanel(env,i,'branch');return {...next,content:clip(r.data.content+'\n\n'+next.content,1950)};
 }
 if(action==='proposal_form')return base('提案表单入口已过期，请重新打开。',[back(i,'proposals')]);
 if(action==='proposals'){
  const w=await readNovelWork(db,g,n),chapter=(w?.chapter_no||0)+1,items=await listNovelProposals(db,g,n,chapter);
  const closed=!w||!!w.pending_job||await isProposalWindowClosed(db,g,n,chapter);
  const components=[];if(items.length)components.push(select(i,'proposal_pick',items.map(p=>option(p.idea,p.id,({'open':'开放','approved':'通过','rejected':'未通过'}[p.status]||p.status)+' · '+p.yes_count+' 赞成 / '+p.no_count+' 反对')),'选择提案查看及投票'));
  components.push(row(button(i,'提交提案','proposal_form',chapter,1,closed),button(i,'刷新','proposals'),button(i,'返回共创','community')));
  return base('## 第 '+chapter+' 章 · 群友提案\n'+(!w?'等待初始化':w.pending_job?'正在创作，提案已关闭':closed?'提案已截止，请等下一轮。':'提案开放中 · 至少5票赞成且赞成率60%方可通过。')+'\n\n'+(items.map(p=>'**'+safe(p.idea,100)+'**\n'+({'open':'开放','approved':'通过','rejected':'未通过'}[p.status]||p.status)+' · 赞成 '+p.yes_count+' / 反对 '+p.no_count).join('\n\n')||'暂无提案。'),components);
 }
 if(action==='proposal_pick'||action==='proposal_view'){
  const id=action==='proposal_pick'?i.data?.values?.[0]:arg;
  if(!/^p-[\da-f]{8}$/.test(id||''))return base('提案无效。',[back(i,'proposals')]);
  const w=await readNovelWork(db,g,n),items=await listNovelProposals(db,g,n,(w?.chapter_no||0)+1),p=items.find(p=>p.id===id);
  if(!p)return base('提案已不在当前轮次。',[back(i,'proposals')]);
  return base('## 剧情提案\n'+p.idea+'\n\n赞成 '+p.yes_count+' / 反对 '+p.no_count+' · '+({open:'开放',approved:'通过',rejected:'未通过'}[p.status]||'已结算'),[
   row(button(i,'赞成','proposal_vote',id+'_1',3,p.status!=='open'),button(i,'反对','proposal_vote',id+'_0',4,p.status!=='open')),back(i,'proposals')]);
 }
 if(action==='proposal_vote'){
  const m=/^(p-[\da-f]{8})_([01])$/.exec(arg);if(!m)return base('提案无效。',[back(i,'proposals')]);
  const r=await command(env,i,'投票',{'编号':m[1],'选择':Number(m[2])});const next=await renderPanel(env,i,'proposal_view',m[1]);
  return {...next,content:clip(r.data.content+'\n\n'+next.content,1950)};
 }
 if(action==='card_back')return renderPanel(env,i,editor||canParticipateNovel(env,i)?'community':'card');
 if(action==='card'){
  const card=await getNpc(db,g,n,uid(i));const components=[],canJoin=editor||canParticipateNovel(env,i);
  if(canJoin){
   const buttons=[button(i,card?'修订人物卡':'申请参演','npc_form',card?.revision||'new')];
   if(card?.status==='pending')buttons.push(button(i,'确认参演','npc_confirm',card.revision,3));
   components.push(row(...buttons));
  }
  if(card&&card.status!=='withdrawn')components.push(row(button(i,'退出参演','withdraw',card.revision,4)));
  components.push(row(canJoin?button(i,'返回共创','card_back'):button(i,'刷新角色','card')));
  return base('## 我的角色\n'+cardText(card)+(canJoin?'':'\n\n当前只能管理自己的角色。共创恢复开放后，请在小说论坛进入共创中心。'),components);
 }
 if(action==='npc_confirm'){
  const r=await command(env,i,'确认参演',{'编号':arg});const next=await renderPanel(env,i,'card');return {...next,content:clip(r.data.content+'\n\n'+next.content,1950)};
 }
 if(action==='withdraw')return confirm(i,'确定撤回后续演绎授权？已发布的旧章节不会自动删除。','withdraw_yes',arg,'card');
 if(action==='withdraw_yes'){
  const card=await getNpc(db,g,n,uid(i));if(!card||card.revision!==arg)return base('人物卡已更新，请重新查看。',[back(i,'card')]);
  return result(env,i,'退出参演',{},'card');
 }
 if(action==='editor'){
  const w=await readNovelWork(db,g,n),run=await readDailyStatus(db,g,n);
  return base('## 编辑控制台\n'+(w?'累计审核 '+w.chapter_no+' 章 · '+(w.pending_job?'有待处理稿件':'暂无待处理稿件'):'作品尚未初始化。')+(run?'\n每日批次：'+run.day+' · 第 '+(run.start_chapter+1)+'–'+run.target_chapter+' 章':'\n当前无每日批次。')+'\n\n**连载流程**　快速生成／完整写稿 → 审稿 → 发布\n**群友共创**　提案结算 / 主线投票\n**论坛维护**　查看公开终端同步进度\n**长篇档案**　私密大纲与伏笔',[
   row(button(i,'连载状态','status'),button(i,'今日大纲','outline',1),button(i,'初始化','create')),
   row(button(i,'生成下一章','generate',0,w&&!w.pending_job?1:2),button(i,'审稿','draft',1,w?.pending_job?1:2),button(i,'发布管理','publish_list',1)),
   row(button(i,'结算提案','settle'),button(i,'开启主线','branch_open'),button(i,'结算主线','branch_close')),
   row(button(i,'完整写稿','manual_editor',0,1),button(i,'论坛初始化与维护','forum_admin'),button(i,'写作 API 诊断','writer_diag')),row(button(i,'小说大厅','home'),button(i,'共创中心','community'),button(i,'长篇档案','long_arc',0,1))]);
 }
 if(action==='manual_editor'||action==='manual_status'||action==='manual_editor_yes'){
  let status=await readManualEditorStatus(env,g);
  const controls=[row(button(i,'刷新写稿进度','manual_status'),button(i,'查看审稿','draft',1),button(i,'返回控制台','editor'))];
  if(action==='manual_editor_yes'){
   const m=/^v2_(\d{1,6})_(\d{1,9})$/.exec(arg);
   if(!m)return base('写稿确认已经失效，请重新打开完整写稿。',[back(i,'editor')]);
   if(status)return base('已有完整写稿任务，不会重复创建。\n\n'+formatManualEditorStatus(status),controls);
   let r;try{r=await startManualEditor(env,g,Number(m[1]),Number(m[2]));}catch(e){return base('未启动完整写稿：'+({novel_proposals_unsettled:'先结算提案',novel_branch_unsettled:'先结算主线投票',novel_state_changed:'任务状态已变化，请重新确认'}[e.message]||'请查看连载状态与配置。'),[back(i,'editor')]);}
   if(!r.jobId||r.existing||r.status==='stale_or_busy')return base('已有任务、批次或进度发生变化，请重新确认。没有新建写稿任务。',[back(i,'editor')]);
   status=await readManualEditorStatus(env,g);
   return base('已确认本章完整写稿。\n\n'+formatManualEditorStatus(status),controls);
  }
  if(status)return base(formatManualEditorStatus(status),controls);
  const start=await manualStartSnapshot(env,g);
  if(start.status!=='ready')return base('## 完整写稿\n'+({pending:'已有待处理稿件，完整写稿不会覆盖或接管它。请先处理当前稿件。',daily_active:'每日批次正在运行，不能启动独立手动写稿。',novel_missing:'先初始化作品。',writer_unconfigured:'写作 API 尚未配置。'}[start.status]||'当前不可用。'),controls);
  return confirm(i,'## 第 '+start.chapter+' 章 · 完整写稿\n独立策划 → 正文 → 独立 AI 审稿 → 必要时自动返修一次并重新审稿 → 人工决定。策划输出截断或格式错误时最多自动重试一次；最多六次模型请求。结果未知或服务不可用时不自动重试；不会自动批准、公开发布或开启日更。确认后开始，已有稿件不会被覆盖。','manual_editor_yes','v2_'+start.chapter+'_'+start.jobCount,'editor');
 }
 if(action==='writer_diag'||action==='writer_models'||action==='writer_generate_yes'){
  const config=writerDiagnosticConfig(env);
  const role=action==='writer_generate_yes'?parseProbeRole(arg):'chapter';
  if(!role)return base('无效测试阶段，请重新打开诊断。',[back(i,'writer_diag')]);
  const result=action==='writer_diag'?null:await runWriterDiagnostic(env,g,action==='writer_models'?'models':'generate',{role});
  return base(formatWriterDiagnostic(config,result),[
   row(...Object.entries(probeRoleLabels).map(([role,label])=>button(i,'测试'+label,'writer_generate',role,role==='chapter'?1:2,!config.keyConfigured||!config.endpointConfigured))),
   row(button(i,'检测模型列表','writer_models',0,2,!config.keyConfigured||!config.endpointConfigured)),
   row(button(i,'刷新配置','writer_diag'),button(i,'返回控制台','editor'))]);
 }
 if(action==='writer_generate'){
  const role=parseProbeRole(arg);if(!role)return base('无效测试阶段，请重新打开诊断。',[back(i,'writer_diag')]);
  return confirm(i,'确认使用当前'+probeRoleLabels[role]+'模型发起一次连通测试？最多 32 输出 token，可能产生少量费用。不生成或修改小说稿件；只验证所选模型的短文本接口。','writer_generate_yes',role,'writer_diag');
 }
 if(action==='forum_admin'||action==='forum_logs')return forumPanel(env,i,action==='forum_logs');
 if(action==='forum_start')return confirm(i,'确认在配置的真实论坛新增所需标签及公开功能帖，并启用周期维护？不会删除现有内容。','forum_start_yes',0,'forum_admin');
 if(action==='forum_start_yes'){await setManagedForum(env,g,true);return forumPanel(env,i,false,'已启用论坛维护，定时任务将逐项处理。');}
 if(action==='forum_pause')return confirm(i,'确认暂停后续论坛维护及常驻功能帖按钮？现有帖子不会删除，已开始的请求不能撤销；章节正文内的投票仍受群友参与开关控制。','forum_pause_yes',0,'forum_admin');
 if(action==='forum_pause_yes'){await setManagedForum(env,g,false);return forumPanel(env,i,false,'已暂停后续维护和常驻功能帖按钮。重新启用可恢复入口。');}
 if(action==='forum_refresh'){
  const r=await runManagedForumTick(env,{manual:true});
  return forumPanel(env,i,false,r.logFailed?'本轮未能写入日志 · '+forumResult(r):r.status==='inactive_or_busy'?'本轮未启动 · '+forumResult(r):'');
 }
 if(action==='forum_retry')return confirm(i,'仅解除明确被 Discord 拒绝的功能帖任务。发送结果不明或仍发送中的记录不会解除。','forum_retry_yes',0,'forum_admin');
 if(action==='forum_retry_yes'){const n=await resetManagedForumRejected(env,g);return forumPanel(env,i,false,'已解除 '+n+' 项明确失败记录。');}
 if(action==='status'){const r=await command(env,i,'连载状态');return base(r.data.content,[row(button(i,'刷新','status'),button(i,'返回控制台','editor'))]);}
 if(action==='outline'||action==='draft'){
  if(!validPage(page))return base('页码无效。',[back(i,'editor')]);
  let review=null,r;
  if(action==='draft'){review=await readNovelReviewPage(db,g,n,page);r=review.reply;}
  else{
   if(!await readNovelWork(db,g,n))return base('作品尚未初始化，请先回到编辑控制台点击「初始化」。',[row(button(i,'返回控制台','editor'))]);
   r=await command(env,i,'今日大纲',{'页码':page});
  }
  const m=/第 (\d+)\/(\d+) 页/.exec(r.data.content),components=[];
  if(m)components.push(pager(i,action,Number(m[1]),Number(m[2])));
  if(review){
   const j=review.job,ref=j?await draftRef(j.jobId):null;
   if(j?.status==='draft'&&r.data.content.includes(j.jobId))components.push(row(button(i,'批准当前稿件','approve',ref,3,!review.valid),...(review.retryReviewId&&env.COMMUNITY_NOVEL_AUTO_REVIEW_ENABLED==='1'?[button(i,'仅重试 AI 审稿','review_retry',await draftRef(j.jobId+'\0'+review.retryReviewId),1)]:[]),button(i,'退回','reject',ref,4)));
   else if(j?.status==='needs_revision')components.push(row(button(i,'恢复完整稿','recover',ref,1,!review.valid),button(i,'退回截断稿','reject',ref,4)));
   else if(j&&['blocked','unknown'].includes(j.status))components.push(row(button(i,'退回失败任务','reject',ref,4)));
  }
  components.push(row(button(i,'刷新',action,page),...(review?.job?.manualPhase?[button(i,'完整写稿进度','manual_status')]:[]),button(i,'返回控制台','editor')));
  return base(r.data.content,components);
 }
 if(action==='review_retry'||action==='review_retry_yes'){
  const j=await readNovelDraft(db,g,n),old=j?await readEditorialStatus(db,g,n,j.jobId):null;
  if(j?.status!=='draft'||await readManualRun(db,g,n,j.jobId)||!canRetryReasoningOnlyReview(old)||arg!==await draftRef(j.jobId+'\0'+old.reviewJobId))return base('审稿任务已变化或不允许重试，请刷新。',[back(i,'draft')]);
  if(action==='review_retry')return confirm(i,'前次模型返回了思考内容，但没有给出有效审稿报告。确认仅对同一原稿额外请求一次独立 AI 审稿？不会重写正文；风险仍需人工批准，未知结果不会重试。','review_retry_yes',arg,'draft');
  const ok=await retryReasoningOnlyReview(env,g,n,j.jobId,old.reviewJobId);
  return base(ok?'同一原稿的补审已排队，正文保留。稍后刷新审稿；不会重复请求。':'补审未排队，任务或授权已变化，请刷新。',[back(i,'draft')]);
 }
 if(action==='recover'){
  const j=await resolveDraftRef(db,g,n,arg);const ok=j?await recoverCompleteNovelDraft(db,g,n,j.jobId):false;
  return base(ok?'完整稿已恢复为待审状态，无需重新生成；请审阅完整正文及档案后批准。':'稿件仍不完整、已变化或授权已更新，未恢复；请刷新审稿。',[back(i,'draft')]);
 }
 if(action==='create')return result(env,i,'创建');
 if(action==='generate'){
  const w=await readNovelWork(db,g,n);if(!w)return base('请先初始化作品。',[back(i,'editor')]);
  return confirm(i,'确认排队生成第 '+(w.chapter_no+1)+' 章？会消耗写作 API 额度。','generate_yes',w.chapter_no+1);
 }
 if(action==='generate_yes'){
  const w=await readNovelWork(db,g,n);if(!w||w.chapter_no+1!==Number(arg))return base('章节已经变化，请重新确认。',[back(i,'editor')]);
  return result(env,i,'生成',{'预期章节':Number(arg)});
 }
 if(action==='approve'||action==='reject'){
  const j=await resolveDraftRef(db,g,n,arg);if(!j)return base('稿件已经变化，请重新打开审稿。',[back(i,'draft')]);
  const manual=action==='approve'?await readManualRun(db,g,n,j.jobId):null;
  if(manual&&manual.phase!=='human')return base('完整写稿尚未结束，不能批准。请等待独立审稿。',[back(i,'draft')]);
  const warning=manual&&manual.reason!=='manual_review_pass'?'\n注意：独立审稿未给出无风险通过结论（'+manual.reason+'）。此次批准是人工决定，不代表 AI 审稿通过。':'';
  return confirm(i,(action==='approve'?'确认已审阅当前稿件的全部正文、人物授权和剧情档案，批准写入正式存档？'+warning:'确认退回此任务？未确定的网络请求可能已计费。')+'\n任务：'+j.jobId,warning?'approve_override_yes':action+'_yes',await draftRef(warning?j.jobId+'\0'+manual.reason:j.jobId),'draft');
 }
 if(action==='approve_override_yes'){
  // Only this owner-bound button is emitted with an explicit human-risk warning.
  // Bind the acknowledgement to the exact current job and terminal reason; never pass
  // a generic override through the public slash command or accept an old confirmation.
  const j=await readNovelDraft(db,g,n),manual=j?await readManualRun(db,g,n,j.jobId):null;
  if(!j||manual?.phase!=='human'||manual.reason==='manual_review_pass'||arg!==await draftRef(j.jobId+'\0'+manual.reason))return base('稿件或风险提示已变化；请重新打开审稿并确认。',[back(i,'draft')]);
  try{const p=await approveNovelChapter(db,g,n,j.jobId,j.raw,{manualOverrideReason:manual.reason});return base('第 '+p.chapter+' 章已人工批准并写入正式小说档案，未向群友发布。',[back(i,'draft')]);}
  catch(e){return base(/^(clue_|duplicate_clue_|invalid_clue_|invalid_foreshadowing_|invalid_continuity_|outline_revision_changed|continuity_setting_changed)/.test(e?.message)?'本章伏笔或大纲核验未通过；现有稿件及旧档案保留，请退回重写。':'稿件或授权已变化，不能批准；请重新审稿。',[back(i,'draft')]);}
 }
 if(action==='approve_yes'||action==='reject_yes'){
  const j=await resolveDraftRef(db,g,n,arg);if(!j)return base('稿件已经变化，请重新打开审稿。',[back(i,'draft')]);
  return result(env,i,action==='approve_yes'?'通过':'退回',{'任务':j.jobId},'draft');
 }
 if(action==='settle'){
  const w=await readNovelWork(db,g,n);if(!w)return base('请先初始化作品。',[back(i,'editor')]);
  return confirm(i,'确认关闭第 '+(w.chapter_no+1)+' 章全部提案并结算？群友将不能继续修改。','settle_yes',w.chapter_no+1);
 }
 if(action==='settle_yes'){
  const w=await readNovelWork(db,g,n);if(!w||w.chapter_no+1!==Number(arg))return base('章节已经变化，请重新确认。',[back(i,'editor')]);
  return result(env,i,'结算',{'预期章节':Number(arg)});
 }
 if(action==='branch_open')return result(env,i,'主线开启');
 if(action==='branch_close'){
  const w=await readNovelWork(db,g,n),chapter=(w?.chapter_no||0)+1,p=await readBranchPoll(db,g,n,chapter);
  if(!p)return base('当前没有主线投票。',[back(i,'editor')]);
  if(p.status==='tie')return base(branchText(p),[row(...[1,2,3].map(k=>button(i,'裁决 '+['A','B','C'][k-1],'tie',chapter+'_'+k,2,p.counts[k-1]!==Math.max(...p.counts)))),back(i,'editor')]);
  if(p.status==='open')return confirm(i,branchText(p)+'\n\n确认提前结算？','branch_close_yes',chapter);
  return base(branchText(p),[back(i,'editor')]);
 }
 if(action==='branch_close_yes'){const r=await command(env,i,'主线结算',{'章节':Number(arg)});return base(r.data.content,[row(button(i,'查看/裁决结果','branch_close'),button(i,'返回控制台','editor'))]);}
 if(action==='tie'){const m=/^(\d{1,6})_([123])$/.exec(arg);return m?result(env,i,'主线结算',{'章节':Number(m[1]),'裁决':Number(m[2])}):base('选项无效。',[back(i,'editor')]);}
 if(action==='publish_list'){
  if(!validPage(page))return base('页码无效。',[back(i,'editor')]);
  const all=(await listNovelChapters(db,g,n)).reverse(),total=Math.max(1,Math.ceil(all.length/10));
  if(page>total)return renderPanel(env,i,action,String(total));
  const items=all.slice((page-1)*10,page*10);
  await initPublicationSchema(db);
  const records=items.length?(await db.prepare('SELECT chapter_no,status FROM community_novel_publications WHERE guild_id=? AND novel_id=? AND chapter_no IN ('+items.map(()=>'?').join(',')+')').bind(g,n,...items.map(c=>c.chapter_no)).all()).results:[];
  const states=new Map(records.map(p=>[p.chapter_no,p]));
  const summary=items.map(c=>'第 '+c.chapter_no+' 章 · '+safe(c.title,85)+' · '+publicationLabel(states.get(c.chapter_no))).join('\n');
  return base('## 发布管理\n选择章节查看发布状态与相应操作。\n\n'+(summary||'暂无已审核章节。'),[...(items.length?[select(i,'publish',items.map(c=>option('第 '+c.chapter_no+' 章 · '+c.title,c.chapter_no,publicationLabel(states.get(c.chapter_no)))),'选择章节')]:[]),pager(i,action,page,total),back(i,'editor')]);
 }
 if(action==='publish'){
  const num=Number(i.data?.values?.[0]||arg);if(!validPage(num))return base('章节无效。',[back(i,'publish_list')]);
  const chapter=await readNovelChapter(db,g,n,num);
  if(!chapter)return base('未找到已审核章节。',[back(i,'publish_list')]);
  const p=await readNovelPublication(db,g,n,num),floors=p?await readPublicationFloors(db,g,n,num):null,header='## 第 '+num+' 章 · '+safe(chapter.title,100)+'\n状态：'+publicationLabel(p)+(floors?'\n正文楼层：'+floors.next_index+'/'+floors.total:'')+'\n\n';
  const controls=[row(button(i,'刷新状态','publish',num),button(i,'返回发布列表','publish_list'))];
  if(p?.status==='published'){
   if(p.forum_id===env.COMMUNITY_NOVEL_FORUM_ID&&snow(p.thread_id))controls.unshift(row(link('阅读已发布章节','https://discord.com/channels/'+g+'/'+p.thread_id)));
   if(!floors&&p.forum_id===env.COMMUNITY_NOVEL_FORUM_ID&&snow(p.thread_id)&&(chapter.body.length>5400||new TextEncoder().encode(chapter.body).length>8500))controls.unshift(row(button(i,'在原帖补发正文楼层','publish_floors',num,1)));
   const nav=await readNovelNextLink(db,g,n,num);
   const navState=({created:nav?.linked_thread_id?'已链接下一章':'已创建 · 等待下一章',creating:'发送中，禁止重复发楼',updating:'更新中',create_retry:'等待限流恢复',edit_retry:'等待限流恢复',create_unknown:'发送结果未知，禁止重发',edit_unknown:'等待核对已发导航',create_rejected:'发送被拒绝',edit_rejected:'链接更新被拒绝',blocked:'内容或范围异常'}[nav?.status]||'等待自动创建');
   return base(header+'本章已有发布记录，不会重复创建帖子。\n追更导航：'+navState+(nav?.error?'（'+nav.error+'）':''),controls);
  }
  if(p?.status==='rejected'){
   controls.unshift(row(button(i,'解除明确失败锁','retry',num,2)));
   return base(header+'Discord 明确拒绝了发布请求。'+(p.error==='discord_http_413'?'请求体过大（413）。正文将按段落在原帖发布楼层。':'')+(p.thread_id?'已发布楼层保留，只会继续失败楼层。':'原稿完整保留；解除锁后须重新确认发布。'),controls);
  }
  if(p?.status==='ready'){controls.unshift(row(button(i,'继续发布剩余楼层','publish_yes',num,4)));return base(header+'已明确解除失败锁，只继续未成功的楼层，不会另发新帖。',controls);}
  if(p)return base(header+'请求发送中或结果不明确，请核对真实论坛，不可盲目重试。',controls);
  if(!await isCastJobCurrent(db,g,n,chapter.job_id))return base(header+'人物演绎授权已变化，当前稿件暂停发布，请回到审稿处理。',controls);
  if(env.COMMUNITY_NOVEL_PUBLISH_ENABLED!=='1'||!env.BOT_TOKEN||!snow(env.COMMUNITY_NOVEL_FORUM_ID))return base(header+'公开发布尚未启用或未完成配置。',controls);
  controls.unshift(row(button(i,'确认发布','publish_yes',num,4)));
  return base(header+'确认后将向配置的真实论坛发送本章。',controls);
 }
 if(action==='publish_floors')return confirm(i,'在第 '+arg+' 章已发布的原帖补发完整正文楼层？不会新建帖子或重复已经完成的楼层。','publish_floors_yes',arg,'publish_list');
 if(action==='publish_floors_yes'){
  if(!validPage(Number(arg)))return base('章节无效。',[back(i,'publish_list')]);
  const r=await publishNovelChapter(env,g,n,Number(arg),fetch,{appendFloors:true});
  return base(r.status==='published'?'正文楼层已发布或此前已经完成。':'正文楼层发布状态：'+publicationLabel(r)+'。'+(r.error||'')+'。请查看发布管理；结果不明禁止重试。',[back(i,'publish_list')]);
 }
 if(action==='publish_yes')return result(env,i,'发布',{'章节':Number(arg)},'publish_list');
 if(action==='retry'){
  const p=await readNovelPublication(db,g,n,Number(arg));
  if(p?.status!=='rejected')return renderPanel(env,i,'publish',arg);
  return confirm(i,'确认解除第 '+arg+' 章的明确失败记录？不会直接重新发送。','retry_yes',arg,'publish_list');
 }
 if(action==='retry_yes')return result(env,i,'发布重试',{'章节':Number(arg)},'publish_list');
 return base('页面不存在。',[back(i)]);
}
async function handlePanel(env,i){
 if(isReaderArchiveInteraction(i))return handleReaderArchiveInteraction(env,i);
 const p=parse(i);if(!p||!authorized(env,i,p.action))return base('此面板不属于你，或功能未开放。请使用 /ai 小说 大厅。');
 try{
  if(i.type===5){
   const v=fields(i);
   if(['long_new_submit','long_book_submit','long_edit_submit','long_append_submit'].includes(p.action))return submitContinuityForm(env,i,p.action,p.arg,v,{base,row,button,back,confirm});
   if(p.action==='proposal_submit'){
    const chapter=Number(p.arg),w=await readNovelWork(env.CHAT_DB,i.guild_id,'soyo');
    if(!validPage(chapter)||!w||w.chapter_no+1!==chapter)return base('提案轮次已变化，请重新打开表单。',[back(i,'proposals')]);
    if(w.pending_job||await isProposalWindowClosed(env.CHAT_DB,i.guild_id,'soyo',chapter))return base('本轮提案已截止，请等待下一轮。',[back(i,'proposals')]);
    return result(env,i,'提案',{'内容':v.idea,'预期章节':chapter},'proposals');
   }
   if(p.action==='npc_submit'){
    const allowed=['搞笑','战败','反派','退场'],tokens=(v.permissions||'').trim().split(/[\s,，、]+/).filter(Boolean);
    if(tokens.some(t=>!allowed.includes(t)))return base('演绎许可只能填写：搞笑、战败、反派、退场。留空表示全部不允许。',[back(i,'card')]);
    const values={'角色名':v.alias,'性格':v.personality,'语气':v.voice,'身份':v.role,'预期版本':p.arg==='0'?'new':p.arg};for(const t of allowed)values[t]=tokens.includes(t);
    const r=await command(env,i,'参演',values);
    const next=await renderPanel(env,i,'card');const text=r.data.content.includes('novel_npc_revision_changed')?'人物卡已更新，这份旧表单未保存。请重新打开修订。':r.data.content;return {...next,content:clip(text+'\n\n'+next.content,1950)};
   }
   return base('无效表单。',[back(i)]);
  }
  if(i.type!==3||['proposal_submit','npc_submit','long_new_submit','long_book_submit','long_edit_submit','long_append_submit'].includes(p.action))return base('无效操作。',[back(i)]);
  return await renderPanel(env,i,p.action,p.arg);
 }catch(e){return base('操作未完成，请返回后重试。错误：'+(/^(novel_[a-z_]+|invalid_[a-z_]+)$/.test(e?.message)?e.message:'novel_panel_failed'),[back(i)]);}
}

// Preserve every character of the approved chapter page, including whitespace.
// Do not run these prose embeds through the generic panel formatting/trimming pass.
async function renderPublishedReading(env,i,chapter,page,{starter=false}={}){
 const p=await readPublishedChapterPage(env,i,chapter,page,{starter});
 if(!p)return base('此章节尚未公开、入口不匹配或页码已失效。');
 const previous=button(i,'上一页','reader_page',chapter+'-'+(page-1),2,page===1),next=button(i,'下一页','reader_page',chapter+'-'+(page+1),1,page===p.total);
 const controls=[row(previous,next),row(...(page>2?[button(i,'回到第一页','reader_page',chapter+'-1')]:[]),link('返回章节原帖','https://discord.com/channels/'+i.guild_id+'/'+p.thread))];
 return {content:'',flags:64,allowed_mentions:{parse:[]},embeds:[{color:0xB7748A,author:{name:'红小豆 / 连载阅读'},title:'第 '+chapter+' 章 · '+safe(p.title,100),description:p.body,footer:{text:'原文 · 第 '+page+'/'+p.total+' 页 · 仅你可见'}}],components:controls};
}
async function handlePublic(env,i){
 try{
  if(i.type!==3||!snow(uid(i))||i.member.user.bot)return base('请在服务器内使用。');
  const read=/^novel-public:read-(\d{1,6})$/.exec(i.data?.custom_id||'');
  if(read)return await renderPublishedReading(env,i,Number(read[1]),1,{starter:true});
  const slot=await verifiedPublicSlot(env,i);if(!slot)return base('公开入口无效或已暂停。');
  const interaction={...i,channel:{...i.channel,parent_id:env.COMMUNITY_NOVEL_FORUM_ID}};
  if(!canUseNovel(env,interaction)&&!canParticipateNovel(env,interaction))return base('小说参与功能未开放。');
  const action=String(i.data?.custom_id||'').slice('novel-public:'.length);
  const vote=/^vote-(\d{1,6})-([123])$/.exec(action);
  if(vote){
   if(slot!=='poll-'+vote[1])return base('投票轮次不匹配。');
   const r=await command(env,interaction,'主线投票',{'章节':Number(vote[1]),'选择':Number(vote[2])});
   return base(r.data.content,[row(button(interaction,'共创中心','community'),button(interaction,'小说大厅','home'))]);
  }
  if(!['home','catalog','community','rewards','card','proposals'].includes(action))return base('无效入口。');
  return await renderPanel(env,interaction,action,action==='catalog'||action==='rewards'?'1':'0');
 }catch{return base('公开入口暂时不可用，请使用 /ai 小说 大厅。');}
}


// Decorate only the delivery boundary, keeping internal text assembly and action routing intact.
export async function renderNovelPanel(env,i,action='home',arg='0'){
 const p=await renderPanel(env,i,action,arg);return action==='reader_page'?p:styleNovelSurface(p,{action});
}
export async function handleNovelPanelInteraction(env,i){
 const action=parse(i)?.action,p=await handlePanel(env,i);return action==='reader_page'?p:styleNovelSurface(p,{action});
}
// Use the same known-working private slash-message callback for review buttons.
// Initial acknowledgement has no database dependency; send plain text and compact native controls.
// If Discord rejects component validation, degrade to the manuscript text, never an endless spinner.
function within(promise,ms){return new Promise(resolve=>{const t=setTimeout(()=>resolve(null),ms);promise.then(v=>{clearTimeout(t);resolve(v);},()=>{clearTimeout(t);resolve(null);});});}
async function beginNovelReview(env,i,page,ctx,patch,{render=(e,x,p)=>renderPanel(e,x,'draft',p),slowMs=7500,slash=false}={}){
 if(!authorized(env,i,'draft'))return {type:4,data:base('此面板不属于你，或功能未开放。')};
 if(!validPage(page))page=1;
 const fallback=text=>base(text,[row(button(i,'重试读取','draft',page,1),button(i,'返回控制台','editor'))]);
 const task=Promise.resolve().then(()=>render(env,i,page)).catch(()=>fallback('审稿读取失败，原稿未改动。请重试读取。'));
 ctx.waitUntil((async()=>{
  const timely=await within(task,slowMs);if(!timely)console.warn('novel_review_read_timeout');
  const payload=timely||fallback('审稿读取超时，原稿未改动。请重试读取。');
  const {flags,...data}=payload;
  try{
   if(await patch(data)===false){
    console.warn('novel_review_components_rejected');
    const text=clip(data.content||data.embeds?.[0]?.description||'审稿加载失败。',1900);
    await patch({content:text+'\n\n按钮暂不可用，可直接使用 /ai 小说 审稿。',embeds:[],components:[],allowed_mentions:{parse:[]}});
   }
  }catch{console.warn('novel_review_patch_failed');}
 })());
 return slash?{type:5,data:{flags:64}}:{type:4,data:{content:'正在读取原稿。若未能自动显示，请使用 /ai 小说 审稿 重试；不会重新生成或改动稿件。',flags:64,allowed_mentions:{parse:[]}}};
}
export async function respondNovelReviewClick(env,i,ctx,patch,options={}){
 const parsed=parse(i);
 if(!parsed||parsed.action!=='draft')return {type:4,data:base('此面板不属于你，或功能未开放。')};
 return beginNovelReview(env,i,Number(parsed.arg),ctx,patch,options);
}
export async function respondNovelReviewSlash(env,i,page,ctx,patch,options={}){
 return beginNovelReview(env,i,Number(page)||1,ctx,patch,{...options,slash:true});
}
export async function handleNovelPublicInteraction(env,i){
 const action=String(i.data?.custom_id||'').slice('novel-public:'.length),p=await handlePublic(env,i);return /^read-\d{1,6}$/.test(action)?p:styleNovelSurface(p,{action});
}
