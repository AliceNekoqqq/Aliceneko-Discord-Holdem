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
 boundaries:'其余现实人物、性格、性别、口头禅、真实群聊原话与经历未知，不擅自补全为事实。真实群友的昵称只能取自本人确认的人物卡或明确提供并允许使用的资料；当前未授权账号不点名。没有真实素材时宁可用群体反应、有人问或几条无署名短消息，不造网名、假群友或假现实往事。游戏世界的原创人物可有合理名字，但不能冒充群友。虚构声明留在作品说明，不写进正文。'
});
export const SOYO_WRITING_SKILL=Object.freeze({
 version:'soyo-writing-v4-natural-community',
 voice:'日常口语与中二史诗的反差：群友在乎的是熟人消失和真实群梗，主角在乎的是眼前处境。叙述自然克制，嘉豪来自情势、行动和反差，不是每句话都装逼，也不是旁白反复宣布服主排面。',
 principles:[
  '先认人再立爽点：首章自然交代苏幽璃是群友熟悉的服主、SOYO是同一人；不把群友认得的主体改成泛化网文角色。后续名称自然变化，保持身份与现有剧情一致。',
  '每章设置具体目标、可见阻力、主动选择及结果；以行动证明实力，避免凭空宣布无敌。',
  '爽点先蓄后爆：建立规则与困难，留下可观察的异常，再兑现反转或奖励；奖励有成本和边界。',
  '现实群聊与虚构战场可以交错，但视角切换应清晰；不得冒充真实群友的发言或经历。',
  '群聊像真人接话：短句、截断、反问、歪楼、没回复和留白自然交错；不让每个人轮流解释背景、补全设定或接同一个包袱。少数关键消息就够，不编造完整假聊天记录。',
  '名字是真实锚点：仅原样使用已确认的群内昵称，不擅自译名、改名或新造群友网名；没有授权人名就写不署名的自然反应。人物卡之外不编造具体身份、口癖、事故或与服主的关系。',
  '少用套路化形容词、倒吸凉气、邪魅一笑、全场死寂、三连震惊、机械排比；不要把禁词列表当作绝对词汇禁令。',
  '系统提示仅在改变剧情时出现。奖励的实际作用通过情节体现，不逐章堆属性面板；保留“我们永远不知道soyo的系统奖励有多丰厚”的长期悬念。',
  '写成小说而非提示词执行报告：用有限视角、当下动作和感受推进，长短句随场景起伏；不写“虚构匿名群友”“小说专属外挂”“虚构设定中”等出戏的作者注释，保密与虚构声明放作品说明。',
  '不要把百科检索直接复述给读者。游戏规则应在角色遇到阻碍、选择或付出代价时被看见；系统提示简短，留一些疑问让剧情回答。',
  '伏笔有可追溯的来源；新设定不得推翻已审核事实；当游戏机制与小说原创系统并存时明确区分。',
  '结尾给出由本章因果自然产生的变化或选择，不以固定的“殊不知”“一切才刚刚开始”收尾。'
 ],
 planning:'先设计群友能认出的失踪趣事，再安排系统经历的因果推进；首章可以用几条短消息或群友反应快速切入，只用授权昵称及客串范围，不虚构其他具名群友、服务器事故或真实聊天记录，不把SOYO当另一个角色。没有真实素材就减少群聊场景。不固定每章都出现群聊。当天各章应分别承担铺垫、推进、兑现或余波等不同功能；少于三章时合并功能，多于三章时安排新的因果链。不要把一个场景人为拆成多章；安排一处可被群友记住的反差名场面，但不要提前写死未获投票的明日剧情。',
 review:'先检查苏幽璃和 SOYO 的对应、服主身份、首章现实梗是否自然融入、群友是否能认出这就是本服的故事。区分用户已提供事实与原创虚构，不把缺少真实群友细节误判为错误。篇幅和群聊出现频次本身不扣分；只有具体脱离身份或剧情的证据才指出返修。逐项对照 npc_profiles 与 group_chat_cameos：真实群友原样使用已授权昵称并遵守各自范围；新造群友网名或“路人甲”等假名字、排队念台词、正文出现作者安全注释或游戏百科式说教均为可修复文笔问题，不能判 pass。没有授权昵称时可用不署名自然反应，不能要求模型硬补名字。用具体段落指出删什么、改什么，评估叙事推进、爽点铺垫、角色声音、重复套路与章节独立价值；不要只给空泛的“文风不错”。审查游戏设定是否有资料支持，不确定的版本数值不得当成官方事实；虚构奖励只要符合小说档案，不因不存在于游戏而判错。'
});
export function writingSkill(stage){
 if(!['writer','planner','reviewer'].includes(stage))throw Error('invalid_writing_skill_stage');
 return {version:SOYO_WRITING_SKILL.version,voice:SOYO_WRITING_SKILL.voice,principles:SOYO_WRITING_SKILL.principles,...(stage==='planner'?{stage_guidance:SOYO_WRITING_SKILL.planning}:stage==='reviewer'?{stage_guidance:SOYO_WRITING_SKILL.review}:{stage_guidance:'用群友熟悉的服主苏幽璃与已提供的失踪梗建立代入感。别把匿名写成“虚构匿名群友”，别用假昵称；用已授权真实昵称或无署名短消息。场景衔接靠事件、动作和视角，不靠解释。正文至少兑现一个实际情节进展，预告和奖励档案分开；不模仿已有作品的具体文本。'})};
}

// Only flag unmistakable author-facing meta prose; general terms such as “小说” or “虚构”
// remain valid in natural dialogue. Review and bounded rewrite never discard the existing draft.
export function obviousProseIssues(body){
 if(typeof body!=='string')return [];
 const meta=/(?:虚构匿名(?:群友|水友|成员|角色)|小说专属(?:外挂|系统)|(?:这里|此处)是虚构设定中)/u;
 return meta.test(body)?['正文混入了作者面向提示词的解释（例如虚构匿名群友、小说专属外挂）。改为沉浸式自然叙述，取消假群友网名，不在正文标注虚构或授权状态。']:[];
}
