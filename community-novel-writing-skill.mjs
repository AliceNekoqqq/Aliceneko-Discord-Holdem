// Versioned, compact writing skill for the SOYO community serial.
export const SOYO_IDENTITY_FACT='本服服主苏幽璃与 SOYO 是同一位人物；小说主角在叙事中通常称苏幽璃，SOYO 是昵称/别称，不是另一人物。';
export const SOYO_SELF_INTRO_ID='soyo-self-intro-once';
export const SOYO_SELF_INTRO='奶奶的入，最奶的入，请多多关照奶入· 哪里有死斗，哪里就有咱，不挥拳就无法生存，绝 对只挥拳之入，展示纯度';
const normalizeIntro=s=>String(s??'').normalize('NFKC').replace(/[\p{P}\p{Z}\s]/gu,'');
const introMarkers=['奶奶的入','最奶的入','绝对只挥拳之入'];
export function selfIntroUsage(candidate){
 const body=normalizeIntro(candidate.body),metadata=normalizeIntro(JSON.stringify({title:candidate.title,canon:candidate.canon,preview:candidate.preview,reward_events:candidate.reward_events,branch_options:candidate.branch_options}));
 if(introMarkers.some(m=>metadata.includes(m)))throw Error('novel_cameo_wrong_field');
 const counts=introMarkers.map(m=>body.split(m).length-1);
 if(counts.some(n=>n>1))throw Error('novel_cameo_repeated');
 if(counts.some(n=>n===1)&&!body.includes(normalizeIntro(SOYO_SELF_INTRO)))throw Error('novel_cameo_incomplete');
 return counts.some(n=>n===1);
}
export const SOYO_AUDIENCE=Object.freeze({
 readers:'本 Discord 服务器的群友，认识服主苏幽璃，也理解 SOYO 这个称呼；这是群内共创娱乐连载，不是面向陌生读者的泛化系统网文。',
 identity:SOYO_IDENTITY_FACT,
 known_community_anchor:'已提供的现实灵感仅有：服主苏幽璃开始玩三角洲行动后，从偶尔消失到整天、整周不见；群友的原梗是「我们永远不知道soyo的系统奖励有多丰厚。」原梗按原句保留，作为长期悬念，不要求每章复读。',
 narrative_contract:'首章让群友通过苏幽璃的中文名、服主身份与失踪趣事认出主角，再自然进入虚构系统经历。后续按实际剧情选择群聊日常、游戏经历与服主身份的反差，关键回响要由情节产生，不贴标签或机械套梗。叙事默认苏幽璃，群友对话可自然使用 SOYO。',
 boundaries:'其余现实人物、性格、性别、口头禅、真实群聊原话与经历未知，不擅自补全为事实。仅使用本人授权的人物卡；其余群友以虚构匿名角色呈现，不影射具体未授权账号。小说系统奖励与战场均属虚构。'
});
export const SOYO_WRITING_SKILL=Object.freeze({
 version:'soyo-writing-v3-community-cameo',
 voice:'群内嘉豪：把熟悉的服主失踪趣事写成一本正经的宏大史诗。苏幽璃在场时以行动和选择显示实力，群友的熟悉感与虚构经历之间的反差自然生笑；不要靠旁白反复吹捧或写成陌生网文男主。',
 principles:[
  '先认人再立爽点：首章自然交代苏幽璃是群友熟悉的服主、SOYO是同一人；不把群友认得的主体改成泛化网文角色。后续名称自然变化，保持身份与现有剧情一致。',
  '每章设置具体目标、可见阻力、主动选择及结果；以行动证明实力，避免凭空宣布无敌。',
  '爽点先蓄后爆：建立规则与困难，留下可观察的异常，再兑现反转或奖励；奖励有成本和边界。',
  '现实群聊与虚构战场可以交错，但视角切换应清晰；不得冒充真实群友的发言或经历。',
  '人物对白有各自目的和语气；群友可以质疑、吐槽、保持沉默，不是统一震惊的背景板。',
  '少用套路化形容词、倒吸凉气、邪魅一笑、全场死寂、三连震惊、机械排比；不要把禁词列表当作绝对词汇禁令。',
  '系统提示仅在改变剧情时出现。奖励的实际作用通过情节体现，不逐章堆属性面板；保留“我们永远不知道soyo的系统奖励有多丰厚”的长期悬念。',
  '章节正文以完整场景推进，长短句交替，不写作者解释、免责声明堆叠、章节小结式复述或下一章预告混入正文。',
  '伏笔有可追溯的来源；新设定不得推翻已审核事实；当游戏机制与小说原创系统并存时明确区分。',
  '结尾给出由本章因果自然产生的变化或选择，不以固定的“殊不知”“一切才刚刚开始”收尾。'
 ],
 planning:'先设计群友能认出的社区情境，再安排系统经历的因果推进；首章从群友察觉苏幽璃消失到虚构系统揭幕，不能把SOYO当另一个角色。不固定每章都出现群聊。当天各章应分别承担铺垫、推进、兑现或余波等不同功能；少于三章时合并功能，多于三章时安排新的因果链。不要把一个场景人为拆成多章；安排一处可被群友记住的反差名场面，但不要提前写死未获投票的明日剧情。',
 review:'先检查苏幽璃和 SOYO 的对应、服主身份、首章现实梗是否自然融入、群友是否能认出这就是本服的故事。区分用户已提供事实与原创虚构，不把缺少真实群友细节误判为错误。篇幅和群聊出现频次本身不扣分；只有具体脱离身份或剧情的证据才指出返修。用候选正文中的具体证据评估叙事推进、爽点铺垫、角色声音、重复套路、章节独立价值；不要只给空泛的“文风不错”。审查游戏设定是否有资料支持，不确定的版本数值不得当成官方事实；虚构奖励只要符合小说档案，不因不存在于游戏而判错。'
});
export function writingSkill(stage){
 if(!['writer','planner','reviewer'].includes(stage))throw Error('invalid_writing_skill_stage');
 return {version:SOYO_WRITING_SKILL.version,voice:SOYO_WRITING_SKILL.voice,principles:SOYO_WRITING_SKILL.principles,...(stage==='planner'?{stage_guidance:SOYO_WRITING_SKILL.planning}:stage==='reviewer'?{stage_guidance:SOYO_WRITING_SKILL.review}:{stage_guidance:'先从群友熟悉的服主苏幽璃和具体情境建立代入感；坚持中文名与SOYO别称是同一人，保留已提供群梗但勿虚构新的现实梗。正文必须兑现至少一个实际情节进展，章末预告和奖励档案分开输出；不要模仿已有作品或作者的具体文本。'})};
}
