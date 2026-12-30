// Provisional official-source game reference, intentionally replaceable by the full knowledge base.
// International edition sources, NOT a current CN-server patch snapshot. Never infer patch numbers.
export const DELTA_REFERENCE_VERSION='delta-official-baseline-2026-12-31';
const S={
 universe:'https://www.playdeltaforce.com/act/wikimap/index.html',
 modes:'https://www.playdeltaforce.com/en/m_detail.html?content_id=398acb0aa0a65a4552a824eaf4b25e64fe1e&father_content_id=398acb0aa0a65a4552a824eaf4b25e64fe1e',
 map:'https://www.playdeltaforce.com/act/mapswiki/?lang=en',
 dam:'https://www.playdeltaforce.com/en/detail.html?content_id=3749e8a7a5924a4b89aa126a98458ca798b8&father_content_id=3749e8a7a5924a4b89aa126a98458ca798b8',
 grove:'https://www.playdeltaforce.com/en/detail.html?content_id=e9af809ea8dfda4a02abfe7afc4555bd405e&father_content_id=e9af809ea8dfda4a02abfe7afc4555bd405e'
};
export const DELTA_BASELINE=[
 {id:'modes',aliases:['烽火地带','全面战场','Operations','Warfare','撤离','搜打撤'],fact:'烽火地带是搜集物资并争取成功撤离的模式；全面战场是另一种团队对抗模式。不要混用两种模式的胜利目标。',source:S.modes},
 {id:'factions',aliases:['哈夫克','阿萨拉','G.T.I.','GTI','Haavk','Ahsarah'],fact:'阿萨拉是虚构国家；哈夫克是跨国企业势力；阿萨拉卫队与G.T.I.是不同阵营，不能默认所有当地人都是哈夫克成员。',source:S.universe},
 {id:'dam',aliases:['零号大坝','Zero Dam','大坝'],fact:'零号大坝是阿萨拉水电工程及重要烽火地带地图。国际服官方2026年4月开发日志说明该地图曾改造，旧撤离路线和条件不应直接视为当前版本。',source:S.dam},
 {id:'grove',aliases:['长弓溪谷','Layali Grove','溪谷'],fact:'长弓溪谷具有林地、水域及旅游设施的背景；国际服2026年9月开发日志公布了2.0改造。具体开放模式和路线须核实版本。',source:S.grove},
 {id:'space',aliases:['航天基地','Space City'],fact:'航天基地是阿萨拉的航天设施，哈夫克参与其开发并研究太空资源技术；不应把它写成普通民用机场。',source:S.universe},
 {id:'brakkesh',aliases:['巴克什','Brakkesh'],fact:'巴克什是阿萨拉地区之一，也是烽火地带地图名；具体地标及首领机制应按版本资料核实。',source:S.universe},
 {id:'loot',aliases:['保险箱','物资','容器','红色物资','红装','撤离点','撤离条件'],fact:'官方地图工具列有不同物资容器及撤离点类型；不是所有撤离点都无条件开放，物资刷新和具体要求可能随地图、难度与版本变化。',source:S.map},
 {id:'operators',aliases:['干员','突击','支援','侦察','工程','Operator'],fact:'官方干员分类包括突击、支援、侦察和工程；不同干员拥有不同能力，不应默认人人都有相同技能。',source:S.modes}
];
export function deltaReference(inputs=[]){
 const text=inputs.filter(x=>typeof x==='string').join(' ').slice(0,10000).toLowerCase();
 const ranked=DELTA_BASELINE.map((r,i)=>({r,i,score:r.aliases.reduce((n,a)=>n+(text.includes(a.toLowerCase())?1:0),0)})).sort((a,b)=>b.score-a.score||a.i-b.i);
 const chosen=[DELTA_BASELINE[0],DELTA_BASELINE[1]];
 for(const {r,score} of ranked){if(score>0&&!chosen.includes(r))chosen.push(r);if(chosen.length===6)break;}
 return {version:DELTA_REFERENCE_VERSION,scope:'国际服官方资料中的保守基础事实，不是国服当前版本完整数据库。',rules:['游戏原设、版本特定机制、小说自创系统三者分开。','未收录的具体干员技能、枪械数值、地图条件、物价、奖励掉率、赛季活动不得凭空写成官方事实。','小说独有奖励或超自然能力可创作，但应明确属于SOYO的虚构系统，遵循小说canon。','资料未覆盖不代表不存在；必要时省略具体数值或标记为小说化设定。'],facts:chosen.map(({id,fact,source})=>({id,fact,source}))};
}
