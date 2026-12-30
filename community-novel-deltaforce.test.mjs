import test from 'node:test';
import assert from 'node:assert/strict';
import data from './data/community-novel-deltaforce.json' with {type:'json'};
import {selectDeltaForceContext,lookupDeltaForceFact,deltaForceSource,DELTA_FORCE_KB_VERSION} from './community-novel-deltaforce.mjs';
test('database has unique IDs, validated sources and links between related entries',()=>{
 const ids=new Set(data.entries.map(x=>x.id));assert.equal(ids.size,data.entries.length);
 for(const e of data.entries){
  assert(typeof e.name==='string'&&e.fact&&Array.isArray(e.source_ids)&&e.source_ids.length);
  assert(e.source_ids.every(id=>data.sources[id]&&new URL(data.sources[id].url).protocol==='https:'));
  assert((e.related??[]).every(id=>ids.has(id)));
 }
 assert.match(DELTA_FORCE_KB_VERSION,/2026-12-31/);
 assert.equal(lookupDeltaForceFact('boss-reis').name,'雷斯');
 assert(deltaForceSource('cn-reis')?.url.startsWith('https://'));
});
test('specific map lookup prioritizes the map and related boss, without unrelated maps',()=>{
 const c=selectDeltaForceContext({directive:'SOYO去长弓溪谷，遇到雷斯'},{maxChars:2200});
 const ids=c.facts.map(x=>x.id);
 assert(ids.includes('map-grove'));assert(ids.includes('boss-reis'));assert(!ids.includes('map-space'));
 assert(ids.indexOf('boss-reis')<ids.indexOf('mode-operations')||ids.indexOf('mode-operations')===-1);
 assert(JSON.stringify(c).length<=2200);
});
test('map-only, operator, currency and fictional items recall their relevant facts',()=>{
 const c=selectDeltaForceContext('AZ3 核电站，蜂医与非洲之心、哈夫币',{maxChars:3000});
 const ids=c.facts.map(x=>x.id);
 for(const id of ['map-az3','boss-h1000','op-medic','loot-heart','economy-haaf'])assert(ids.includes(id),id);
});
test('normalization and ASCII boundaries work; unknown hints retain guardrails and do not leak text',()=>{
 const c=selectDeltaForceContext('SOYO凭空获得虚构道具 TEST_PRIVATE_UNRELATED');
 assert(c.rules.length>=4);assert(!JSON.stringify(c).includes('TEST_PRIVATE_UNRELATED'));
 assert(c.facts.some(x=>x.id==='mode-operations'));
 assert(!selectDeltaForceContext('XAZ3X').facts.some(x=>x.id==='map-az3'));
 assert(selectDeltaForceContext('ＡＺ３').facts.some(x=>x.id==='map-az3'));
});
test('budgets are hard limits, references omit verbose sources and do not mutate database',()=>{
 for(const limit of [1000,1600,2400,3500]){
  const c=selectDeltaForceContext({candidate:{body:'长弓溪谷赛伊德雷斯航天基地德穆兰'.repeat(800)}},{maxChars:limit,maxEntries:8});
  assert(JSON.stringify(c).length<=limit);if(c)assert(c.facts.length<=8&&c.rules.length===data.rules.length);
 }
 assert.equal(selectDeltaForceContext('',{maxChars:10}),null);
 assert.throws(()=>selectDeltaForceContext('',{maxChars:-1}),/budget/);
 const f=lookupDeltaForceFact('map-dam');f.aliases.push('假测试');assert(!lookupDeltaForceFact('map-dam').aliases.includes('假测试'));
});
