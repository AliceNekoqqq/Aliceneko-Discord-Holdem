// Developer-only private test UI; deliberately disabled unless a single test guild is configured.
import {createNovel,queueNovelChapter,readNovelDraft,approveNovelChapter,rejectNovelDraft,listNovelChapters,readNovelChapter,parseChapter} from './community-novel.mjs';
import {publishNovelChapter,resetRejectedPublication} from './community-novel-forum.mjs';
import {submitNovelProposal,voteNovelProposal,closeNovelProposals,listNovelProposals} from './community-novel-proposals.mjs';
const str=(name,description,required=false,max_length=80)=>({type:3,name,description,required,max_length});
const int=(name,description,required=false)=>({type:4,name,description,required,min_value:1,max_value:100000});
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
 sub('结算','关闭下一章的全部提案并统计结果')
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
 const pages=[];let part='';
 for(const ch of text){if(part.length+ch.length>1450){pages.push(part);part='';}part+=ch;}
 if(part||!pages.length)pages.push(part);
 if(!Number.isInteger(page)||page<1||page>pages.length)return reply('页码超出范围。共 '+pages.length+' 页。');
 return reply(header+'\n第 '+page+'/'+pages.length+' 页\n\n'+pages[page-1]);
}
export async function handleNovelCommand(env,i){
 const editor=canUseNovel(env,i),participant=canParticipateNovel(env,i),actionName=i.data?.options?.[0]?.options?.[0]?.name;
 if(!editor&&!(participant&&['提案','投票','提案列表','目录'].includes(actionName)))return reply('小说功能暂未向本服务器或账号开放。');
 const db=env.CHAT_DB;if(!db)return reply('小说数据库尚未配置。');
 const guild=i.guild_id,id='soyo',action=i.data?.options?.[0]?.options?.[0];
 const value=name=>action?.options?.find(o=>o.name===name)?.value;
 const page=value('页码')??1;
 try{
  switch(action?.name){
   case '发布': {const r=await publishNovelChapter(env,guild,id,value('章节'));return reply(r.status==='published'?'章节已发布：https://discord.com/channels/'+guild+'/'+r.thread_id:'发布状态：'+r.status+'。'+(r.error||'')+'。结果不明时禁止自动重试。');}
   case '发布重试': return reply(await resetRejectedPublication(env,guild,id,value('章节'))?'已解除明确失败的任务，请重新使用发布。':'未解除：只有明确被 Discord 拒绝的任务可以重试。');
   case '提案': {const p=await submitNovelProposal(db,guild,id,i.member.user.id,value('内容'));return reply('提案已提交：'+p+'。群友可用 /ai 小说 投票；每人一票，允许修改。');}
   case '投票': return reply(await voteNovelProposal(db,guild,id,value('编号'),i.member.user.id,value('选择'))?'投票已记录，可在结算前修改。':'提案不存在、已结算或本章已开始生成。');
   case '提案列表': {const rows=await listNovelProposals(db,guild,id,value('章节'));return pageText(rows.map(p=>p.id+' · '+p.status+' · 赞成 '+p.yes_count+' / 反对 '+p.no_count+'\n'+p.idea).join('\n\n')||'暂无提案。',page,'剧情提案');}
   case '结算': return reply('已结算 '+await closeNovelProposals(db,guild,id)+' 项。通过条件：至少5人赞成且赞成率达到60%。');
   case '创建': {const w=await createNovel(db,guild,id);return reply('已就绪：《'+w.title+'》\n已审核 '+w.chapter_no+' 章。使用 /ai 小说 生成。');}
   case '生成': {if(!env.GEMINI_WRITER_API_KEY||!env.GEMINI_WRITER_BASE_URL)return reply('Gemini 独立写作配置尚未就绪。');const j=await queueNovelChapter(db,guild,id,value('方向')??'');return reply((j.existing?'已有待处理任务：':'已排队，等待现有定时写作服务：')+j.jobId+'\n使用 /ai 小说 审稿 查看，不会自动发布。');}
   case '审稿': {const j=await readNovelDraft(db,guild,id);if(!j)return reply('没有待审核任务。');if(j.status!=='draft')return reply('任务：'+j.jobId+'\n状态：'+j.status+'\n'+(j.error?'错误类型：'+j.error+'\n':'')+'失败或截断可退回；排队或请求中请勿重复生成。');let p;try{p=parseChapter(j.raw);}catch{return pageText(j.raw,page,'草稿结构无效，不能通过。任务：'+j.jobId);}
    return pageText('第 '+p.chapter+' 章 '+p.title+'\n\n'+p.body+'\n\n次章预告：'+p.preview+'\n\n待确认剧情档案：\n'+JSON.stringify(p.canon,null,2),page,'审稿 · '+j.jobId);}
   case '通过': {const j=await readNovelDraft(db,guild,id);if(!j||j.jobId!==value('任务'))return reply('任务编号不匹配，请重新审稿。');const p=await approveNovelChapter(db,guild,id,j.jobId,j.raw);return reply('第 '+p.chapter+' 章已写入正式小说档案，未向群友发布。');}
   case '退回': {return reply(await rejectNovelDraft(db,guild,id,value('任务'))?'已释放草稿，可重新生成。':'任务不匹配，或仍在排队/请求中。');}
   case '目录': {const rows=await listNovelChapters(db,guild,id);return pageText(rows.map(r=>'第 '+r.chapter_no+' 章 '+r.title).join('\n')||'暂无章节。',page,'SOYO · 章节目录');}
   case '阅读': {const r=await readNovelChapter(db,guild,id,value('章节'));return r?pageText(r.body,page,'第 '+r.chapter_no+' 章 '+r.title):reply('未找到已审核章节。');}
   default:return reply('请选择小说测试操作。');
  }
 }catch(e){const msg=/^(novel_[a-z_]+|invalid_[a-z_]+)$/.test(e.message)?e.message:'novel_operation_failed';return reply('小说操作未完成：'+msg+'。未自动重试。');}
}
