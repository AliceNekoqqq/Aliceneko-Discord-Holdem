// Mobile reading order: title only in the opening post, original prose in replies,
// then preview, optional community ballot and the persistent next-chapter navigation.
export const chapterTitle=chapter=>'第'+String(chapter.chapter_no).padStart(3,'0')+'章 · '+chapter.title;
const voteMarker='文末参与剧情投票';
export function chapterStarterContent(chapter,withVote,{floors=true}={}){
 return '## '+chapterTitle(chapter)+'\n-# 虚构连载 · '+(floors?'正文在下方楼层':'正文如下')+(withVote?' · '+voteMarker:'');
}
export function chapterVoteControls(number,options,{closed=false}={}){
 return !closed&&options.length===3?[{type:1,components:options.map((_,i)=>({type:2,style:2,label:'投票 '+['A','B','C'][i],custom_id:'novel-branch:'+(number+1)+':'+(i+1)}))}]:[];
}
export function starterHasVote(starter,number){
 const allowed=new Set([1,2,3].map(i=>'novel-branch:'+(number+1)+':'+i));
 return typeof starter?.content==='string'&&(starter.content.includes(voteMarker)||starter.components?.some(row=>row.components?.some(c=>allowed.has(c.custom_id))));
}
export function footerContent(chapter,options,navigation,{closed=false,unopened=false}={}){
 const quote=String(chapter.preview||'').trim().split(/\r?\n/).map(line=>'> '+line).join('\n');
 return '## 下一章预告\n'+quote+(options.length===3?'\n\n**'+(closed?'共创记录 · 本轮已结束':unopened?'共创投票 · 尚未开放':'共创投票 · 选一个剧情方向')+'**\n'+options.map((x,i)=>'**'+['A','B','C'][i]+'** · '+x).join('\n\n')+(closed||unopened?'':'\n-# 投票开放期间可修改选择。'):'')+'\n\n'+navigation;
}
export function starterCanClean(starter,chapter,floors){
 if(!starter||typeof starter.content!=='string')return false;
 const title=chapterTitle(chapter);
 if(!starter.content.startsWith('**'+title+'**')&&!starter.content.startsWith('## '+title))return false;
 const valid=new Set(['novel-public:read-'+chapter.chapter_no,...[1,2,3].map(i=>'novel-branch:'+(chapter.chapter_no+1)+':'+i)]);
 if((starter.components||[]).some(row=>!Array.isArray(row.components)||row.components.some(c=>!valid.has(c.custom_id))))return false;
 const embeds=starter.embeds||[];
 if(embeds.some(e=>typeof e.description!=='string'||e.image||e.thumbnail||e.fields?.length))return false;
 const text=embeds.map(e=>e.description).join('');
 return floors?chapter.body.startsWith(text):text===chapter.body;
}
