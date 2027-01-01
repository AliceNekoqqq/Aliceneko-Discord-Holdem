// Private per-novel editor-approved display aliases. No ordinary chat messages,
// accounts, profiles, or history are read here. Empty/malformed configuration is inert.
export function groupChatCameos(work,bible,roster={active:[],excluded:[]}){
 if(work?.id!=='soyo'||!Array.isArray(bible?.group_chat_cameos)||bible.group_chat_cameos.length>12)return null;
 const norm=s=>s.normalize('NFKC').toLowerCase();
 const banned=new Set(['soyo','苏幽璃',...(roster.excluded||[]),...(roster.active||[]).map(p=>p.alias)].filter(s=>typeof s==='string').map(norm));
 const aliases=[];
 for(const a of bible.group_chat_cameos){
  if(typeof a!=='string'||a!==a.trim()||!/^\p{L}[\p{L}\p{M}\p{N}_. -]{0,47}$/u.test(a))return null;
  const key=norm(a);if(banned.has(key))continue;
  banned.add(key);aliases.push(a);
 }
 if(!aliases.length)return null;
 return {aliases,scope:'经编辑确认的公开昵称，仅限虚构群聊日常短句、普通反应；不是本人确认的人物卡，不代表真实发言。可选，不强塞所有名字，不赋予性格、关系、身份、私事、战斗行为、羞辱或关键剧情；不用于剧情档案、奖励、投票、预告。退出或未授权人物不得出现。群聊取短句连发、打断、反问、歪楼与留白的节奏，不复述实际聊天。'};
}
export function usesGroupChatCameos(brief,candidate){
 const aliases=brief?.group_chat_cameos?.aliases;
 if(!Array.isArray(aliases)||!aliases.length)return false;
 const text=JSON.stringify(candidate).normalize('NFKC').toLowerCase();
 return aliases.some(a=>typeof a==='string'&&a&&text.includes(a.normalize('NFKC').toLowerCase()));
}
export function groupChatCameoIssues(brief,candidate){
 if(!candidate)return [];
 const {body,...outside}=candidate;
 return usesGroupChatCameos(brief,outside)?['普通群聊客串昵称仅可出现于正文日常互动，不可进入标题、剧情档案、奖励、投票、预告或伏笔；移除这些字段中的客串昵称。']:[];
}
