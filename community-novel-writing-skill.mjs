// Versioned, compact writing skill for the SOYO community serial.
export const SOYO_WRITING_SKILL=Object.freeze({
 version:'soyo-writing-v1',
 voice:'高浓度嘉豪：宏大叙述与群聊琐事反差；主角越一本正经，读者越能发现荒诞。人物认真行动，不靠旁白反复夸他。',
 principles:[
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
 planning:'当天各章应分别承担铺垫、推进、兑现或余波等不同功能；少于三章时合并功能，多于三章时安排新的因果链。不要把一个场景人为拆成多章；安排一处可被群友记住的反差名场面，但不要提前写死未获投票的明日剧情。',
 review:'用候选正文中的具体证据评估叙事推进、爽点铺垫、角色声音、重复套路、章节独立价值；不要只给空泛的“文风不错”。审查游戏设定是否有资料支持，不确定的版本数值不得当成官方事实；虚构奖励只要符合小说档案，不因不存在于游戏而判错。'
});
export function writingSkill(stage){
 if(!['writer','planner','reviewer'].includes(stage))throw Error('invalid_writing_skill_stage');
 return {version:SOYO_WRITING_SKILL.version,voice:SOYO_WRITING_SKILL.voice,principles:SOYO_WRITING_SKILL.principles,...(stage==='planner'?{stage_guidance:SOYO_WRITING_SKILL.planning}:stage==='reviewer'?{stage_guidance:SOYO_WRITING_SKILL.review}:{stage_guidance:'正文必须兑现至少一个实际情节进展，章末预告和奖励档案分开输出；不要模仿已有作品或作者的具体文本。'})};
}
