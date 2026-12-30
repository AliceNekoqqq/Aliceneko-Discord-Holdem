// Developer-only private test UI; deliberately disabled unless a single test guild is configured.
import {createNovel,queueNovelChapter,readNovelDraft,approveNovelChapter,rejectNovelDraft,listNovelChapters,readNovelChapter,parseChapter} from './community-novel.mjs';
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
 sub('阅读','私密阅读已审核的章节',[int('章节','章节序号',true),int('页码','从第1页开始')])
]};
const reply=content=>({type:4,data:{content,flags:64,allowed_mentions:{parse:[]}}});
export function canUseNovel(env,i){
 const uid=String(env.DEVELOPER_DISCORD_USER_ID||'').trim(),gid=String(env.COMMUNITY_NOVEL_TEST_GUILD_ID||'').trim();
 return env.COMMUNITY_NOVEL_ENABLED==='1'&&/^\d{17,20}$/.test(uid)&&/^\d{17,20}$/.test(gid)&&i.guild_id===gid&&i.member?.user?.id===uid;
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
 if(!canUseNovel(env,i))return reply('小说开发测试暂未向本服务器或账号开放。');
 const db=env.CHAT_DB;if(!db)return reply('小说数据库尚未配置。');
 const guild=i.guild_id,id='soyo',action=i.data?.options?.[0]?.options?.[0];
 const value=name=>action?.options?.find(o=>o.name===name)?.value;
 const page=value('页码')??1;
 try{
  switch(action?.name){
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
