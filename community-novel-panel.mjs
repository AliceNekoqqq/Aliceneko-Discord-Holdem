// Private, owner-bound novel navigation using native Discord components.
import {canUseNovel,canParticipateNovel,canManageOwnCard,handleNovelCommand,branchText,cardText} from './community-novel-ui.mjs';
import {readerChapters,readerRewards} from './community-novel-reader.mjs';
import {readNovelWork,readNovelDraft,parseChapter,listNovelChapters,readNovelChapter} from './community-novel.mjs';
import {readBranchPoll} from './community-novel-branches.mjs';
import {listNovelProposals,isProposalWindowClosed} from './community-novel-proposals.mjs';
import {getNpc,isCastJobCurrent} from './community-novel-cast.mjs';
import {initPublicationSchema,readNovelPublication} from './community-novel-forum.mjs';
import {readDailyStatus} from './community-novel-daily.mjs';
import {readManagedForum,setManagedForum,runManagedForumTick,verifiedPublicSlot,resetManagedForumRejected} from './community-novel-managed-forum.mjs';
const publicationLabel=p=>({published:'已发布',sending:'发布中',rejected:'明确失败',unknown:'结果未知'}[p?.status]||(p?'状态异常':'待发布'));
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
const pager=(i,action,page,total)=>row(button(i,'上一页',action,page-1,2,page<=1),button(i,page+'/'+total,action,page,2,true),button(i,'下一页',action,page+1,2,page>=total));
const select=(i,action,options,placeholder)=>row({type:3,custom_id:cid(i,action),placeholder,min_values:1,max_values:1,options});
const option=(label,value,description)=>({label:safe(label,100),value:String(value),...(description?{description:safe(description,100)}:{})});
function parse(i){
 const m=/^novel-panel:(\d{17,20}):([a-z_]{1,24}):([a-zA-Z0-9_-]{1,48})$/.exec(i.data?.custom_id||'');
 return m&&m[1]===uid(i)?{action:m[2],arg:m[3]}:null;
}
export function isNovelPanelInteraction(i){return [3,5].includes(i.type)&&typeof i.data?.custom_id==='string'&&i.data.custom_id.startsWith(P);}
const editorActions=new Set(['editor','status','outline','draft','approve','approve_yes','reject','reject_yes','create','generate','generate_yes','settle','settle_yes','branch_open','branch_close','branch_close_yes','tie','publish_list','publish','publish_yes','retry','retry_yes','forum_admin','forum_start','forum_start_yes','forum_pause','forum_pause_yes','forum_refresh','forum_retry','forum_retry_yes']);
function authorized(env,i,action){
 if(!snow(uid(i))||!snow(i.guild_id))return false;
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
 return {type:9,data:{custom_id:cid(i,action,arg),title,components:fields.map(f=>row({type:4,custom_id:f.id,label:f.label,style:f.style||1,required:f.required!==false,max_length:f.max,...(f.value!==undefined?{value:clip(f.value,f.max)}:{})}))}};
}
const fields=i=>Object.fromEntries((i.data?.components||[]).flatMap(r=>r.components||[]).filter(c=>c.type===4&&typeof c.value==='string').map(c=>[c.custom_id,c.value]));
function modalFor(i,action,arg){
 if(action==='proposal_form')return validPage(Number(arg))?modal(i,'proposal_submit','第 '+Number(arg)+' 章 · 剧情提案',[{id:'idea',label:'公开剧情提案（勿填写现实隐私）',style:2,max:240}],arg):null;
 if(action==='npc_form')return /^[a-zA-Z0-9_-]{1,48}$/.test(arg)?modal(i,'npc_submit','申请或修订小说人物卡',[{id:'alias',label:'角色名（首次确认后保持一致）',max:30},{id:'personality',label:'性格与行为倾向',style:2,max:120},{id:'voice',label:'语言风格与口头禅',style:2,max:100},{id:'role',label:'虚构身份及与主角关系',style:2,max:100},{id:'permissions',label:'允许项：搞笑 战败 反派 退场（空=否）',max:40,required:false}],arg==='0'?'new':arg):null;
 return null;
}
export function novelPanelModalResponse(env,i){
 const p=parse(i);if(i.type!==3||!p||!authorized(env,i,p.action))return null;
 return modalFor(i,p.action,p.arg);
}
export async function renderNovelPanel(env,i,action='home',arg='0'){
 const editor=canUseNovel(env,i),db=env.CHAT_DB,g=i.guild_id,n='soyo';
 if(!authorized(env,i,action))return base('此页面未开放，或你没有相应权限。');
 if(!db)return base('小说数据库尚未配置。');
 const page=Number(arg)||1;
 if(action==='home'){
  let latest=null;try{latest=await readerChapters(env,g,{limit:1});}catch(e){if(!editor)throw e;}
  return base('## 身为服主的我，竟然觉醒了三角洲行动系统\n我们永远不知道 SOYO 的系统奖励有多丰厚。\n\n'+(latest?.rows.length?'最新公开：第 '+latest.rows[0].chapter_no+' 章 · '+latest.rows[0].title+'\n累计公开 '+latest.total+' 章':'暂无公开章节。'),[
   row(button(i,'章节目录','catalog',1,1),button(i,'系统奖励图鉴','rewards',1),...(latest?.rows.length?[link('阅读最新章','https://discord.com/channels/'+g+'/'+latest.rows[0].thread_id)]:[])),
   row(button(i,'共创中心','community',0,1),...(editor?[button(i,'编辑控制台','editor')]:[])),row(button(i,'刷新','home'))
  ]);
 }
 if(action==='catalog'||action==='rewards'){
  if(!validPage(page))return base('页码无效。',[back(i)]);
  const size=action==='catalog'?6:5;
  const data=await (action==='catalog'?readerChapters:readerRewards)(env,g,{offset:(page-1)*size,limit:size});
  const total=Math.max(1,Math.ceil(data.total/size));
  if(page>total)return renderNovelPanel(env,i,action,String(total));
  const text=action==='catalog'?data.rows.map(r=>'**第 '+r.chapter_no+' 章 · '+safe(r.title,100)+'**\nhttps://discord.com/channels/'+g+'/'+r.thread_id):data.rows.map(r=>'第 '+r.chapter_no+' 章 · '+r.kind+' · **'+safe(r.name,80)+'**\n'+safe(r.detail,180));
  return base('## '+(action==='catalog'?'公开章节目录':'公开奖励图鉴')+'\n'+(text.join('\n\n')||'暂无公开内容。'),[pager(i,action,page,total),nav(i,editor)]);
 }
 if(action==='community'){
  const w=await readNovelWork(db,g,n),chapter=(w?.chapter_no||0)+1;
  const closed=!w||!!w.pending_job||await isProposalWindowClosed(db,g,n,chapter),own=await getNpc(db,g,n,uid(i));
  return base('## 共创中心\n第 '+chapter+' 章 · '+(!w?'等待初始化':w.pending_job?'正在创作，提案已关闭':closed?'提案已截止':'提案开放中')+'\n\n主线三选一决定大方向；自定义提案需至少 5 票赞成且赞成率达到 60%。参演需本人确认人物卡。',[
   row(button(i,'主线投票','branch',0,1),button(i,'剧情提案','proposals',0,1)),row(button(i,'提交提案','proposal_form',chapter,2,closed),button(i,'我的角色','card'),...(!own?[button(i,'申请参演','npc_form','new')]:[])),nav(i,editor)]);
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
  const next=await renderNovelPanel(env,i,'branch');return {...next,content:clip(r.data.content+'\n\n'+next.content,1950)};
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
  return base('## 剧情提案\n'+p.idea+'\n\n赞成 '+p.yes_count+' / 反对 '+p.no_count+' · '+p.status,[
   row(button(i,'赞成','proposal_vote',id+'_1',3,p.status!=='open'),button(i,'反对','proposal_vote',id+'_0',4,p.status!=='open')),back(i,'proposals')]);
 }
 if(action==='proposal_vote'){
  const m=/^(p-[\da-f]{8})_([01])$/.exec(arg);if(!m)return base('提案无效。',[back(i,'proposals')]);
  const r=await command(env,i,'投票',{'编号':m[1],'选择':Number(m[2])});const next=await renderNovelPanel(env,i,'proposal_view',m[1]);
  return {...next,content:clip(r.data.content+'\n\n'+next.content,1950)};
 }
 if(action==='card_back')return renderNovelPanel(env,i,editor||canParticipateNovel(env,i)?'community':'card');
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
  const r=await command(env,i,'确认参演',{'编号':arg});const next=await renderNovelPanel(env,i,'card');return {...next,content:clip(r.data.content+'\n\n'+next.content,1950)};
 }
 if(action==='withdraw')return confirm(i,'确定撤回后续演绎授权？已发布的旧章节不会自动删除。','withdraw_yes',arg,'card');
 if(action==='withdraw_yes'){
  const card=await getNpc(db,g,n,uid(i));if(!card||card.revision!==arg)return base('人物卡已更新，请重新查看。',[back(i,'card')]);
  return result(env,i,'退出参演',{},'card');
 }
 if(action==='editor'){
  const w=await readNovelWork(db,g,n),run=await readDailyStatus(db,g,n);
  return base('## 编辑控制台\n'+(w?'累计审核 '+w.chapter_no+' 章 · '+(w.pending_job?'有待处理稿件':'暂无待处理稿件'):'作品尚未初始化。')+(run?'\n每日批次：'+run.day+' · 第 '+(run.start_chapter+1)+'–'+run.target_chapter+' 章':'\n当前无每日批次。'),[
   row(button(i,'连载状态','status'),button(i,'今日大纲','outline',1),button(i,'审稿','draft',1,1)),
   row(button(i,'初始化','create'),button(i,'生成下一章','generate'),button(i,'发布管理','publish_list',1)),
   row(button(i,'结算提案','settle'),button(i,'开启主线','branch_open'),button(i,'结算主线','branch_close')),
   row(button(i,'论坛初始化与维护','forum_admin')),nav(i,true)]);
 }
 if(action==='forum_admin'){
  if(env.COMMUNITY_NOVEL_FORUM_MANAGEMENT_ENABLED!=='1')return base('论坛自动维护开关尚未配置。',[back(i,'editor')]);
  const s=await readManagedForum(env,g);
  return base('## 论坛初始化与维护\n自动维护：'+(s.enabled?'已开启':'未开启')+'\n大厅置顶：'+(s.pinState==='pinned'?'已登记':'待处理或保留现有置顶')+'\n'+(s.posts.slice(-12).map(p=>p.slot+' · '+p.status+(p.error?' · '+p.error:'')).join('\n')||'尚无已登记功能帖。')+'\n初始化将补充缺少的标签及功能帖；保留已有标签、帖子与置顶。每次最多处理一个帖子，定时任务继续维护。',[
   row(button(i,'初始化／启用','forum_start',0,1,s.enabled),button(i,'暂停维护','forum_pause',0,2,!s.enabled)),
   row(button(i,'执行一次维护','forum_refresh',0,2,!s.enabled),button(i,'解除明确失败锁','forum_retry')),
   back(i,'editor')]);
 }
 if(action==='forum_start')return confirm(i,'确认在配置的真实论坛新增所需标签及公开功能帖，并启用周期维护？不会删除现有内容。','forum_start_yes',0,'forum_admin');
 if(action==='forum_start_yes'){await setManagedForum(env,g,true);return base('已启用论坛维护。定时任务将逐项初始化；也可手动执行一次维护。',[back(i,'forum_admin')]);}
 if(action==='forum_pause')return confirm(i,'确认暂停后续论坛维护及常驻功能帖按钮？现有帖子不会删除，已开始的请求不能撤销；章节正文内的投票仍受群友参与开关控制。','forum_pause_yes',0,'forum_admin');
 if(action==='forum_pause_yes'){await setManagedForum(env,g,false);return base('已暂停后续维护和常驻功能帖按钮。重新启用可恢复入口。',[back(i,'forum_admin')]);}
 if(action==='forum_refresh'){const s=await runManagedForumTick(env);return base('维护结果：'+s.status+(s.slot?' · '+s.slot:'')+(s.error?' · '+s.error:''),[back(i,'forum_admin')]);}
 if(action==='forum_retry')return confirm(i,'仅解除明确被 Discord 拒绝的功能帖任务。发送结果不明或仍发送中的记录不会解除。','forum_retry_yes',0,'forum_admin');
 if(action==='forum_retry_yes'){const n=await resetManagedForumRejected(env,g);return base('已解除 '+n+' 项明确失败记录。',[back(i,'forum_admin')]);}
 if(action==='status'){const r=await command(env,i,'连载状态');return base(r.data.content,[row(button(i,'刷新','status'),button(i,'返回控制台','editor'))]);}
 if(action==='outline'||action==='draft'){
  if(!await readNovelWork(db,g,n))return base('作品尚未初始化，请先回到编辑控制台点击「初始化」。',[row(button(i,'返回控制台','editor'))]);
  if(!validPage(page))return base('页码无效。',[back(i,'editor')]);
  const r=await command(env,i,action==='outline'?'今日大纲':'审稿',{'页码':page});
  const m=/第 (\d+)\/(\d+) 页/.exec(r.data.content),components=[];
  if(m)components.push(pager(i,action,Number(m[1]),Number(m[2])));
  if(action==='draft'){
   const j=await readNovelDraft(db,g,n).catch(()=>null);
   if(j?.status==='draft'&&r.data.content.includes(j.jobId)){let valid=false;try{parseChapter(j.raw);valid=true;}catch{}
    components.push(row(button(i,'批准当前稿件','approve',j.jobId,3,!valid),button(i,'退回','reject',j.jobId,4)));
   }else if(j&&['blocked','unknown','needs_revision'].includes(j.status))components.push(row(button(i,'退回失败任务','reject',j.jobId,4)));
  }
  components.push(row(button(i,'刷新',action,page),button(i,'返回控制台','editor')));
  return base(r.data.content,components);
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
 if(action==='approve'||action==='reject')return confirm(i,(action==='approve'?'确认已审阅当前稿件的全部正文、人物授权和剧情档案，批准写入正式存档？':'确认退回此任务？未确定的网络请求可能已计费。')+'\n任务：'+arg,action+'_yes',arg,'draft');
 if(action==='approve_yes'||action==='reject_yes')return result(env,i,action==='approve_yes'?'通过':'退回',{'任务':arg},'draft');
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
  if(page>total)return renderNovelPanel(env,i,action,String(total));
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
  const p=await readNovelPublication(db,g,n,num),header='## 第 '+num+' 章 · '+safe(chapter.title,100)+'\n状态：'+publicationLabel(p)+'\n\n';
  const controls=[row(button(i,'刷新状态','publish',num),button(i,'返回发布列表','publish_list'))];
  if(p?.status==='published'){
   if(p.forum_id===env.COMMUNITY_NOVEL_FORUM_ID&&snow(p.thread_id))controls.unshift(row(link('阅读已发布章节','https://discord.com/channels/'+g+'/'+p.thread_id)));
   return base(header+'本章已有发布记录，不会重复发送。',controls);
  }
  if(p?.status==='rejected'){
   controls.unshift(row(button(i,'解除明确失败锁','retry',num,2)));
   return base(header+'Discord 明确拒绝了发布请求。解除锁后须重新确认发布。',controls);
  }
  if(p)return base(header+'请求发送中或结果不明确，请核对真实论坛，不可盲目重试。',controls);
  if(!await isCastJobCurrent(db,g,n,chapter.job_id))return base(header+'人物演绎授权已变化，当前稿件暂停发布，请回到审稿处理。',controls);
  if(env.COMMUNITY_NOVEL_PUBLISH_ENABLED!=='1'||!env.BOT_TOKEN||!snow(env.COMMUNITY_NOVEL_FORUM_ID))return base(header+'公开发布尚未启用或未完成配置。',controls);
  controls.unshift(row(button(i,'确认发布','publish_yes',num,4)));
  return base(header+'确认后将向配置的真实论坛发送本章。',controls);
 }
 if(action==='publish_yes')return result(env,i,'发布',{'章节':Number(arg)},'publish_list');
 if(action==='retry'){
  const p=await readNovelPublication(db,g,n,Number(arg));
  if(p?.status!=='rejected')return renderNovelPanel(env,i,'publish',arg);
  return confirm(i,'确认解除第 '+arg+' 章的明确失败记录？不会直接重新发送。','retry_yes',arg,'publish_list');
 }
 if(action==='retry_yes')return result(env,i,'发布重试',{'章节':Number(arg)},'publish_list');
 return base('页面不存在。',[back(i)]);
}
export async function handleNovelPanelInteraction(env,i){
 const p=parse(i);if(!p||!authorized(env,i,p.action))return base('此面板不属于你，或功能未开放。请使用 /ai 小说 大厅。');
 try{
  if(i.type===5){
   const v=fields(i);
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
    const next=await renderNovelPanel(env,i,'card');const text=r.data.content.includes('novel_npc_revision_changed')?'人物卡已更新，这份旧表单未保存。请重新打开修订。':r.data.content;return {...next,content:clip(text+'\n\n'+next.content,1950)};
   }
   return base('无效表单。',[back(i)]);
  }
  if(i.type!==3||['proposal_submit','npc_submit'].includes(p.action))return base('无效操作。',[back(i)]);
  return await renderNovelPanel(env,i,p.action,p.arg);
 }catch(e){return base('操作未完成，请返回后重试。错误：'+(/^(novel_[a-z_]+|invalid_[a-z_]+)$/.test(e?.message)?e.message:'novel_panel_failed'),[back(i)]);}
}

export async function handleNovelPublicInteraction(env,i){
 try{
  if(i.type!==3||!snow(uid(i))||i.member.user.bot)return base('请在服务器内使用。');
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
  return await renderNovelPanel(env,interaction,action,action==='catalog'||action==='rewards'?'1':'0');
 }catch{return base('公开入口暂时不可用，请使用 /ai 小说 大厅。');}
}

