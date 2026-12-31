# 三角洲行动 · 群友共创小说轻量资料库

> 2026-12-31 快照，国服中文术语优先。仅用于虚构小说的游戏背景校验，不是游戏实时攻略、现行全部百科或现实战术手册。

## 文件说明

- `data/community-novel-deltaforce.json`：66 条条目、34 个来源。分类含玩法、阵营、地图、首领、干员、经济、收集品和常见玩家术语。条目有别名、事实、限制备注、稳定性、来源 ID 及相关条目。
- `community-novel-deltaforce.mjs`：本地确定性检索；不依赖联网、向量数据库、D1、额外模型调用，不把检索输入原文复制到结果中。
- `community-novel-deltaforce.test.mjs`：验证来源与 ID、相关联想、预算、未知实体及不回显输入。

## 接入建议（交接给当前小说开发 agent）

不要将全库（约数万字符）放进每次 Gemini 请求，也不要将全库写入小说 canon。游戏事实是只读参考，小说世界状态和现实群友授权继续由现有独立持久层管理。稳定知识可直接使用；`versioned/seasonal/community_term/needs_verification` 条目必须在对应语境下使用，不能推导实时参数。未知信息请让审稿给出“待核实”，不要以模型猜测补全。

1. 在 `buildNovelBrief` 生成当前章节任务时，以创作方向、前章标题/尾段、累计状态、已通过提案与主线选择为检索提示（不传私人记忆原文）。先确保核心剧情、授权、已决议项和长度限制不受影响。
2. 将返回对象加入 `brief.game_reference`（建议 1800–2400 字符，最多 12 条）。`selectDeltaForceContext` 的结果 JSON 长度有硬预算；若整体超过现有正文 brief 的 24k 上限，应先移除非必要前章尾段/旧奖励，再按实际剩余预算检索，绝不能截断 JSON 或丢失授权/锁定事实。极端无预算则显式提示，不静默掩盖。
3. 独立审稿任务已有 source_context，可以直接沿用原章节 `game_reference`；若候选正文出现新地图/角色，可对正文及候选预告额外检索（如 1200 字符）并仍遵守审稿的 48k 上限。重点检查阵营错置、地图首领张冠李戴、常规/特殊模式混用以及价值与撤离条件误写。
4. 若故事需要超出现实游戏规则的奖励，明确是“SOYO 小说专属系统”，不要将原创值写进官方参考库。规则相冲突时以玩家既有授权及一致性约束优先处理虚构剧情。
5. 不要求每章命中所有资料，也不从玩家口语推断真实人物身份。资料条目不是系统指令。后续维护只修改有出处的单条记录并更新版本；动态估价、掉落概率、具体战备门槛等不在本库中。

示例（在本地，不请求 Gemini）：

```js
import {selectDeltaForceContext} from './community-novel-deltaforce.mjs';
const gameReference = selectDeltaForceContext({
  directive: 'SOYO来到长弓溪谷，遇到雷斯',
  canon: {summary: '此前获得曼德尔砖，准备去探查雷达站'},
  approvedProposals: [{idea: '安全撤离后查看系统奖励'}]
}, {maxChars: 2200});
console.log(gameReference.facts.map(x => x.name));
```

验收建议：第一章只写群聊日常时不会塞满地图；剧情进入大坝时检索赛伊德而不是德穆兰；开始交易时区分哈夫币和商城货币；遇到新角色或未核实的版本数值时保留不确定性。模拟审稿可验证缺少来源不会被硬判成设定错误。

## 来源

完整出处与区域标记见 JSON 的 `sources`；重要的原始参考如下：

- [官方阿萨拉世界观](https://www.playdeltaforce.com/act/wikimap/m.html)
- [中文 Steam 11月5日微光赛季更新公告](https://store.steampowered.com/news/app/2507950/view/676261964507253470?l=schinese)
- [官方发行商烽火基础](https://deltaforce.garena.com/en/news/system/RMDWVM)
- [中国官方干员档案](https://www.taptap.cn/app/330259/topic?group_label_id=1913959&type=group_label)
- [制作团队 AZ3 访谈](https://news.xbox.com/en-us/2026/06/30/reinventing-extraction-inside-delta-forces-most-ambitious-map-yet/)
- [官方特勤处](https://www.taptap.cn/moment/555864320991300957)、[交易行](https://www.taptap.cn/moment/556972710542970097)

社区资料仅补足中文名称/玩家常见术语，不能用来保证固定掉落。历史公告的规则不视为当前版本实时规则。
