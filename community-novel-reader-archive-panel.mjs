// Standalone native Discord panel for editor-approved, already published original-text excerpts.
// The existing signed Worker owns acknowledgement and delivery. These helpers return raw private panels.
import {canUseNovel,canParticipateNovel} from './community-novel-ui.mjs';
import {previewReaderArchive,readReaderArchivePreview,listReaderArchivePreviews,approveReaderArchive,
 hideReaderArchive,listReaderArchive,readReaderArchive} from './community-novel-reader-archive.mjs';

const prefix='novel-panel:',uid=i=>i?.member?.user?.id;
const snow=v=>typeof v==='string'&&/^\d{17,20}$/.test(v);
const idOK=v=>typeof v==='string'&&/^a-[a-f0-9]{32}$/.test(v);
const pageOK=v=>Number.isSafeInteger(v)&&v>=1&&v<=20000;
const chapterOK=v=>Number.isSafeInteger(v)&&v>=1&&v<=100000;
const PAGE_SIZE=5;
const editorActions=new Set(['arc_manage','arc_pending','arc_pick_preview','arc_form_h','arc_form_r',
 'arc_submit_h','arc_submit_r','arc_preview','arc_approve','arc_approve_yes','arc_hide','arc_hide_yes']);
const actions=new Set(['arc_home','arc_list_h','arc_list_r','arc_pick','arc_detail',...editorActions]);
const uidOK=i=>snow(uid(i))&&snow(i?.guild_id)&&!i.member.user.bot;
const isEditor=(env,i)=>uidOK(i)&&canUseNovel(env,i);
function authorized(env,i,action){
 return actions.has(action)&&uidOK(i)&&snow(env.COMMUNITY_NOVEL_FORUM_ID)&&
  (editorActions.has(action)?isEditor(env,i):isEditor(env,i)||canParticipateNovel(env,i));
}
function cid(i,action,arg='0'){
 const v=prefix+uid(i)+':'+action+':'+arg;
 if(v.length>100)throw Error('archive_custom_id_limit');return v;
}
const row=(...components)=>({type:1,components});
const button=(i,label,action,arg='0',style=2,disabled=false)=>({type:2,style,label,custom_id:cid(i,action,arg),disabled});
const link=(label,url)=>({type:2,style:5,label,url});
const base=(content,components=[])=>{
 // All dynamic fields have already been bounded. Never silently clip a source excerpt.
 if(content.length>1950||components.length>5||components.some(r=>r.components.length<1||r.components.length>5))throw Error('archive_panel_limit');
 const ids=components.flatMap(r=>r.components.map(c=>c.custom_id).filter(Boolean));
 if(new Set(ids).size!==ids.length)throw Error('archive_duplicate_id');
 return {content,components,embeds:[],allowed_mentions:{parse:[]},flags:64};
};
const denied=()=>base('此精选档案入口无效，或你没有相应权限。');
const homeBack=i=>row(button(i,'故事回顾','arc_home'));
const manageBack=i=>row(button(i,'精选档案管理','arc_manage'));
const pageArg=(id,page)=>id+'_'+page;
const parsePageArg=v=>{
 const m=/^(a-[a-f0-9]{32})_(\d{1,5})$/.exec(v||'');
 return m&&pageOK(Number(m[2]))?{id:m[1],page:Number(m[2])}:null;
};
const kindName=k=>k==='highlight'?'名场面 · 编辑精选原文':'卷末回顾 · 逐章精选';
const listAction=k=>k==='highlight'?'arc_list_h':'arc_list_r';
const clamp=(v,n)=>{let s=String(v??'').slice(0,n);return /[\uD800-\uDBFF]$/.test(s)?s.slice(0,-1):s;};
const label=r=>(r.startChapter===r.endChapter?'第 '+r.startChapter+' 章':'第 '+r.startChapter+'–'+r.endChapter+' 章')+' · '+(r.kind==='highlight'?'名场面':'卷末回顾');
// Keep literal original-text evidence visible without activating mentions, embedding fake Markdown
// links, or auto-linking URLs from the original prose. Original raw excerpts remain stored unchanged.
function safeText(value){
 return String(value??'').replace(/([\\*_~\x60>|#\[\]()!<])/g,'\\$1')
  .replace(/@/g,'@\u200b').replace(/(https?):\/\//gi,'$1:\u200b//').replace(/www\./gi,'www.\u200b');
}
function pager(i,action,page,total,argFor=n=>String(n)){
 return row(button(i,'上一页',action,argFor(Math.max(1,page-1)),2,page<=1),
 button(i,page+'/'+total,'arc_page_indicator',String(page),2,true),
 // Disabled boundary controls still need unique IDs. At a single page, use distinct inert actions.
 button(i,'下一页',action,argFor(page+1),2,page>=total));
}
// Avoid duplicate with disabled previous/next when the current page is 1 and total 1;
// previous uses page 1, next page 2; refresh is not included in the same row.
function menu(i,action,arg,rows){
 return row({type:3,custom_id:cid(i,action,arg),placeholder:'选择一条档案',min_values:1,max_values:1,
 options:rows.map(r=>({label:clamp(label(r)+' · '+String(r.sampleTitle||'原文精选').replace(/[\r\n]/g,' '),100),value:r.id,
 description:clamp(String(r.sampleQuote||'已公开原文').replace(/[\r\n]/g,' '),100)}))});
}
function parse(i){
 const m=/^novel-panel:(\d{17,20}):(arc_[a-z_]{1,20}):([a-zA-Z0-9_-]{1,48})$/.exec(i?.data?.custom_id||'');
 return m&&m[1]===uid(i)&&actions.has(m[2])?{action:m[2],arg:m[3]}:null;
}
export function isReaderArchiveInteraction(i){
 return [3,5].includes(i?.type)&&typeof i.data?.custom_id==='string'&&/^novel-panel:[^:]*:arc_/.test(i.data.custom_id);
}
export function isReaderArchiveAction(action){return actions.has(action);}
const modalInput=(id,label,max,style=1,placeholder)=>row({type:4,custom_id:id,label,style,required:true,max_length:max,...(placeholder?{placeholder}:{})});
export function readerArchiveModalResponse(env,i){
 if(i?.type!==3)return null;
 const p=parse(i);if(!p||!authorized(env,i,p.action)||p.arg!=='0')return null;
 if(p.action==='arc_form_h')return {type:9,data:{custom_id:cid(i,'arc_submit_h'),title:'新建名场面 · 仅选已公开原文',
  components:[modalInput('chapter','已公开章号',6,1,'例如 1'),modalInput('quote','从正文逐字复制的原句（8–320字）',320,2)]}};
 if(p.action==='arc_form_r')return {type:9,data:{custom_id:cid(i,'arc_submit_r'),title:'新建卷末回顾 · 逐章精选原文',
  components:[modalInput('selections','每行：章号|原句（连续章节最多30章）',4000,2,'1|已公开第一章原句（8–320字）\n2|已公开第二章原句（8–320字）')] }};
 return null;
}
function extractFields(i){
 const result=Object.create(null);
 for(const outer of i?.data?.components||[])for(const field of outer.components||[]){
  if(field.type!==4||typeof field.custom_id!=='string'||typeof field.value!=='string'||Object.hasOwn(result,field.custom_id))throw Error('archive_form_invalid');
  result[field.custom_id]=field.value;
 }
 return result;
}
function selectionInput(i,kind){
 const values=extractFields(i);
 if(kind==='highlight'){
  if(Object.keys(values).length!==2||!/^\d{1,6}$/.test(values.chapter||'')||!chapterOK(Number(values.chapter))||typeof values.quote!=='string')throw Error('archive_form_invalid');
  return {kind,selections:[{chapterNo:Number(values.chapter),quote:values.quote}]};
 }
 if(Object.keys(values).length!==1||typeof values.selections!=='string'||values.selections.length>4000)throw Error('archive_form_invalid');
 const lines=values.selections.split(/\r?\n/);if(lines.length<1||lines.length>30)throw Error('archive_form_invalid');
 const selections=lines.map(line=>{
  const m=/^(\d{1,6})\|(.+)$/.exec(line);if(!m||!chapterOK(Number(m[1])))throw Error('archive_form_invalid');
  return {chapterNo:Number(m[1]),quote:m[2]};
 });
 return {kind,selections};
}
function feedback(i,text,editor=false){return base(text,[editor?manageBack(i):homeBack(i)]);}
const unavailable=(i,editor=false)=>feedback(i,'这条档案已失效、已隐藏，或相关章节尚未公开。未修改原文。',editor);
const safeError=(i,e,editor)=>feedback(i,({
 archive_sources_not_public:'未能验证选摘原文。请检查每个章号是否已公开，并从原正文逐字复制。',
 archive_source_invalid:'章节或原帖资料无效，暂不可精选。',
 archive_proof_budget:'本次回顾所选章节的证据体积过大，请拆成较短的连续章段后重试。没有保存预览。',
 archive_range_not_contiguous:'卷末回顾须使用连续章号，每章一条原句。',
 invalid_archive_quote:'每条原句必须为 8–320 字，且不含无效控制字符。',
 invalid_archive_selection:'请选择 1–30 个连续章节；名场面只能选一个章节。',
 archive_form_invalid:'输入格式无效。卷末回顾每行使用「章号|原句」，不要添加说明或空行。'
}[e?.message]||'精选档案操作未完成，请返回后重试。没有自动批准或公开发帖。'),editor);
function publicHome(env,i){
 return base('## 故事回顾\n已公开章节的编辑精选。\n\n**名场面**：已发布小说正文的逐字摘录。\n**卷末回顾**：每章一段的连续原文串读，不是 AI 摘要或完整剧情总结。\n\n仅展示通过编辑批准、所有来源仍公开的档案。',[
  row(button(i,'名场面','arc_list_h',1,1),button(i,'卷末回顾','arc_list_r',1,1)),
  ...(isEditor(env,i)?[row(button(i,'精选档案管理','arc_manage'))]:[]),
  row(button(i,'返回小说大厅','home'))
 ]);
}
function editorHome(i){
 return base('## 精选档案管理\n只允许从已审核、已公开的小说正文选择逐字原句。创建后为私密预览，必须另行批准，才能在故事回顾展示。\n\n卷末回顾为连续章节逐章精选，不会自动写总结、展示未发布章节或重新发帖。',[
  row(button(i,'选择名场面','arc_form_h',0,1),button(i,'选择卷末回顾','arc_form_r',0,1)),
  row(button(i,'我的待确认精选','arc_pending',1),button(i,'查看公开档案','arc_home')),
  row(button(i,'返回编辑控制台','editor'))
 ]);
}
async function archiveList(env,i,action,page){
 const kind=action==='arc_list_h'?'highlight':'recap',data=await listReaderArchive(env,i,{kind,offset:(page-1)*PAGE_SIZE,limit:PAGE_SIZE});
 const pages=Math.max(1,Math.ceil(data.total/PAGE_SIZE));
 if(page>pages)return feedback(i,'该页不存在或档案已更新，请重新打开目录。');
 return base('## '+kindName(kind)+'\n'+(data.rows.length?data.rows.map(r=>'• '+label(r)+'：'+safeText(clamp(r.sampleQuote||'已公开原文',56))).join('\n'):'暂无编辑精选。')+'\n\n第 '+page+' / '+pages+' 页',[
  ...(data.rows.length?[menu(i,'arc_pick',(kind==='highlight'?'h':'r')+'_'+page,data.rows)]:[]),
  pager(i,action,page,pages),homeBack(i)
 ]);
}
async function pendingList(env,i,page){
 const data=await listReaderArchivePreviews(env,i,{offset:(page-1)*PAGE_SIZE,limit:PAGE_SIZE}),pages=Math.max(1,Math.ceil(data.total/PAGE_SIZE));
 if(page>pages)return feedback(i,'该页不存在或档案已更新，请重新打开管理页。',true);
 return base('## 我的待确认精选 · 私密\n'+(data.rows.length?data.rows.map(r=>'• '+label(r)+'：'+safeText(clamp(r.sampleQuote||'已公开原文',56))).join('\n'):'暂无有效待确认精选。')+'\n\n第 '+page+' / '+pages+' 页',[
  ...(data.rows.length?[menu(i,'arc_pick_preview',String(page),data.rows)]:[]),
  pager(i,'arc_pending',page,pages),manageBack(i)
 ]);
}
function selectedId(i){
 if(i.type!==3||!Array.isArray(i.data.values)||i.data.values.length!==1||!idOK(i.data.values[0]))throw Error('archive_form_invalid');
 return i.data.values[0];
}
async function detail(env,i,id,page,preview=false){
 const r=await (preview?readReaderArchivePreview:readReaderArchive)(env,i,id,{offset:page-1,limit:1});
 if(!r||!r.refs.length)return unavailable(i,preview);
 const ref=r.refs[0],pages=r.total,action=preview?'arc_preview':'arc_detail';
 const controls=[row(link('阅读已公开原帖','https://discord.com/channels/'+i.guild_id+'/'+ref.threadId)),
  pager(i,action,page,pages,n=>pageArg(id,n))];
 if(preview)controls.push(row(button(i,'批准精选','arc_approve',id,3,r.state==='approved'||page!==pages),
  button(i,'隐藏精选','arc_hide',id,4)));
 else if(isEditor(env,i))controls.push(row(button(i,'隐藏精选','arc_hide',id,4)));
 controls.push(row(button(i,'返回目录',preview?'arc_pending':listAction(r.kind),1)));
 const head=preview?'## 私密预览 · '+(r.state==='approved'?'已批准':'未公开'):'## '+kindName(r.kind);
 return base(head+'\n'+label(r)+'\n第 '+page+' / '+pages+' 段\n\n**第 '+ref.chapterNo+' 章　'+safeText(ref.title)+'**\n\n'+safeText(ref.quote)+'\n\n'+(preview?'以上为已公开原文；请逐页审阅后，明确批准该档案。':'以上为编辑精选原文，不是完整章节或 AI 总结。'),controls);
}
async function confirmApprove(env,i,id){
 const p=await readReaderArchivePreview(env,i,id,{limit:1});if(!p)return unavailable(i,true);
 if(p.state==='approved')return feedback(i,'该档案已经批准，不会重复创建。',true);
 return base('## 确认批准精选\n'+label(p)+' · 共 '+p.total+' 条原文摘录。\n\n确认已逐页审阅全部原文，并允许它出现在故事回顾的公开目录。不会生成新小说、摘要或发送论坛帖子。',[
  row(button(i,'确认批准','arc_approve_yes',id,3),button(i,'暂不批准','arc_preview',pageArg(id,1)))
 ]);
}
function confirmHide(i,id){
 return base('## 确认隐藏精选\n隐藏的仅是这条精选档案，不会修改小说正文或删除原帖。原确认按钮不能重新启用它。',[
  row(button(i,'确认隐藏','arc_hide_yes',id,4),button(i,'取消','arc_manage'))
 ]);
}
async function render(env,i,action,arg){
 if(!authorized(env,i,action))return denied();
 if(action==='arc_home'&&arg==='0')return publicHome(env,i);
 if(action==='arc_manage'&&arg==='0')return editorHome(i);
 if(['arc_list_h','arc_list_r','arc_pending'].includes(action)){
  if(!/^\d{1,5}$/.test(arg)||!pageOK(Number(arg)))return unavailable(i,action==='arc_pending');
  return action==='arc_pending'?pendingList(env,i,Number(arg)):archiveList(env,i,action,Number(arg));
 }
 if(['arc_detail','arc_preview'].includes(action)){
  const p=parsePageArg(arg);return p?detail(env,i,p.id,p.page,action==='arc_preview'):unavailable(i,action==='arc_preview');
 }
 if(action==='arc_pick'&&/^[hr]_\d{1,5}$/.test(arg))return detail(env,i,selectedId(i),1);
 if(action==='arc_pick_preview'&&/^\d{1,5}$/.test(arg))return detail(env,i,selectedId(i),1,true);
 if(['arc_approve','arc_approve_yes','arc_hide','arc_hide_yes'].includes(action)){
  if(!idOK(arg))return unavailable(i,true);
  if(action==='arc_approve')return confirmApprove(env,i,arg);
  if(action==='arc_approve_yes')return feedback(i,await approveReaderArchive(env,i,arg)?'精选档案已批准。可在公开目录查看。':'审批失败：原文证据或发布状态已变化，没有公开档案。',true);
  if(action==='arc_hide')return confirmHide(i,arg);
  return feedback(i,await hideReaderArchive(env,i,arg)?'精选档案已隐藏，小说原文与原帖未改动。':'该档案不存在或已隐藏。',true);
 }
 if(['arc_submit_h','arc_submit_r'].includes(action)&&i.type===5&&arg==='0'){
  const p=await previewReaderArchive(env,i,selectionInput(i,action==='arc_submit_h'?'highlight':'recap'));
  return detail(env,i,p.id,1,true);
 }
 return denied();
}
// For a trusted entrypoint e.g. renderPanel(...,'arc_home'). Never call with mutation actions.
export async function renderReaderArchivePanel(env,i,action='arc_home',arg='0'){
 if(!['arc_home','arc_manage','arc_list_h','arc_list_r','arc_pending','arc_detail','arc_preview'].includes(action))return denied();
 try{return await render(env,i,action,String(arg));}catch(e){return safeError(i,e,isEditor(env,i));}
}
export async function handleReaderArchiveInteraction(env,i){
 const p=parse(i);if(!p||!authorized(env,i,p.action))return denied();
 // Actual mutation buttons are type 3; only modal submissions can be type 5.
 const submit=['arc_submit_h','arc_submit_r'].includes(p.action);
 if((submit&&i.type!==5)||(!submit&&i.type!==3))return denied();
 try{return await render(env,i,p.action,p.arg);}catch(e){return safeError(i,e,isEditor(env,i));}
}
