// Opt-in novel character hints; never reads chat messages, relationship notes, or names.
// Source rows are exact, fixed, innocuous interest values, explicitly requested by their owner.
const CATEGORIES=Object.freeze({
 games:'游戏',music:'音乐',films:'电影',anime:'动漫',fiction:'小说',comics:'漫画',
 reading:'读书',drawing:'绘画',photography:'摄影',baking:'烘焙',
 sports:'运动',football:'足球',basketball:'篮球',cats:'猫',dogs:'狗',
 sweets:'甜食',coffee:'咖啡',tea:'茶',tabletop:'桌游',uno:'UNO'
});
const MAX_FACTS=6,PREVIEW_MS=10*60*1000;
const CATALOG=[];
for(const [category,label] of Object.entries(CATEGORIES)){
 CATALOG.push({id:'like:'+category,category,label,polarity:'like',sourceValue:'自述喜欢：'+label});
 CATALOG.push({id:'dislike:'+category,category,label,polarity:'dislike',sourceValue:'自述不喜欢：'+label});
 if(['games','tabletop','uno'].includes(category))CATALOG.push({id:'like:'+category,category,label,polarity:'like',sourceValue:'自述爱玩：'+label});
}
const byValue=new Map(CATALOG.map(x=>[x.sourceValue,x]));
const byId=new Map(CATALOG.map(x=>[x.id,x]));
const S=[
 "CREATE TABLE IF NOT EXISTS community_novel_memory_previews(guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,user_id TEXT NOT NULL,preview_id TEXT NOT NULL,card_revision TEXT NOT NULL,source TEXT NOT NULL CHECK(source IN ('personal_memory','self_selected')),facts TEXT NOT NULL,source_refs TEXT NOT NULL,expires_at INTEGER NOT NULL,PRIMARY KEY(guild_id,novel_id,user_id))",
 "CREATE TABLE IF NOT EXISTS community_novel_memory_imports(guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,user_id TEXT NOT NULL,grant_id TEXT NOT NULL,card_revision TEXT NOT NULL,source TEXT NOT NULL CHECK(source IN ('personal_memory','self_selected')),facts TEXT NOT NULL,source_refs TEXT NOT NULL,approved_at INTEGER NOT NULL,PRIMARY KEY(guild_id,novel_id,user_id))"
];
export async function initNpcMemorySchema(db){await db.batch(S.map(s=>db.prepare(s)));}
const scopeKey=v=>typeof v==='string'&&/^[\w-]{1,80}$/.test(v);
const snowflake=v=>typeof v==='string'&&/^\d{17,20}$/.test(v);
function scope(g,n){if(!snowflake(g)||!scopeKey(n))throw Error('invalid_novel_memory_scope');}
function self(i,n){const g=i?.guild_id,u=i?.member?.user?.id;scope(g,n);if(!snowflake(u)||i.member.user.bot)throw Error('invalid_novel_memory_owner');return {g,n,u};}
function opaque(v){if(typeof v!=='string'||!/^[a-z0-9-]{1,80}$/i.test(v))throw Error('invalid_novel_memory_token');return v;}
function safeFacts(ids){
 if(!Array.isArray(ids)||ids.length===0||ids.length>MAX_FACTS)throw Error('invalid_novel_memory_selection');
 const selected=new Set(),categories=new Set();
 for(const id of ids){const f=byId.get(id);if(!f||selected.has(id)||categories.has(f.category))throw Error('invalid_novel_memory_selection');selected.add(id);categories.add(f.category);}
 return [...selected].sort();
}
export function showNpcMemoryFacts(ids){return safeFacts(ids).map(id=>{const f=byId.get(id);return {id,text:(f.polarity==='like'?'喜欢':'不喜欢')+f.label};});}
export function npcMemoryChoices(){return [...byId.values()].map(({id,label,polarity})=>({id,text:(polarity==='like'?'喜欢':'不喜欢')+label}));}
async function activeCard(db,g,n,u,revision){
 const c=await db.prepare("SELECT alias,revision FROM community_novel_cast WHERE guild_id=? AND novel_id=? AND user_id=? AND status='active' AND revision=?").bind(g,n,u,revision).first();
 if(!c)throw Error('novel_memory_card_changed');return c;
}
const currentVersion="COALESCE((SELECT version FROM community_novel_cast_versions WHERE guild_id=? AND novel_id=?),0)";
const memberMemoryAllowed=a=>`NOT EXISTS(SELECT 1 FROM ai_member_settings m WHERE m.guild_id=${a}.guild_id AND m.user_id=${a}.user_id AND m.memory_enabled=0)`;
const refs=a=>`CASE WHEN json_valid(${a}.source_refs) THEN ${a}.source_refs ELSE '[]' END`;
// Each imported item remains dependent on the exact self-authored source and its revision;
// deleting/changing it or disabling ordinary personal memory invalidates the grant.
const validSource=(a,selfOnly=false)=>selfOnly?`${a}.source='self_selected'`:`(${a}.source='self_selected' OR (${a}.source='personal_memory' AND ${memberMemoryAllowed(a)}
 AND json_array_length(${refs(a)})>0
 AND NOT EXISTS(SELECT 1 FROM json_each(${refs(a)}) r WHERE NOT EXISTS(
 SELECT 1 FROM ai_long_memory m WHERE m.guild_id=${a}.guild_id AND m.user_id=${a}.user_id
 AND m.key=json_extract(r.value,'$.key') AND m.value=json_extract(r.value,'$.value')
 AND m.updated_at=json_extract(r.value,'$.updated_at')))))`;
const validCard=a=>`EXISTS(SELECT 1 FROM community_novel_cast c WHERE c.guild_id=${a}.guild_id AND c.novel_id=${a}.novel_id AND c.user_id=${a}.user_id AND c.status='active' AND c.revision=${a}.card_revision)`;
// Caller MUST verify Discord's signature and authorize this novel scope before using these helpers.
// IDs come only from the verified current member, never options or the mentioned user.
async function eligiblePersonalInterests(db,g,u){
  // SQL itself restricts to innocuous fixed values, so even private preview never reads arbitrary text.
  const values=[...byValue.keys()],rows=(await db.prepare(`SELECT key,value,updated_at FROM ai_long_memory WHERE guild_id=? AND user_id=? AND key GLOB 'interest_[0-9a-f]*' AND value IN (${values.map(()=>'?').join(',')})
  AND NOT EXISTS(SELECT 1 FROM ai_member_settings WHERE guild_id=? AND user_id=? AND memory_enabled=0) ORDER BY updated_at DESC,key LIMIT 12`).bind(g,u,...values,g,u).all()).results||[];
  const eligible=new Map(),usedCategories=new Set();
  for(const row of rows){const f=byValue.get(row.value);if(!f||!/^interest_[0-9a-f]{1,8}$/.test(row.key)||!Number.isSafeInteger(row.updated_at)||usedCategories.has(f.category))continue;
   eligible.set(f.id,{key:row.key,value:row.value,updated_at:row.updated_at});usedCategories.add(f.category);
  }

 return eligible;
}
// Legacy rows do not carry provenance: a suggestion is NOT an authorized fact. Only a
// separate explicit selection, private preview, and affirmative consent make it usable.
export async function ownNpcMemorySuggestions(db,i,n,cardRevision){
 const {g,u}=self(i,n);opaque(cardRevision);await activeCard(db,g,n,u,cardRevision);
 const eligible=await eligiblePersonalInterests(db,g,u);
 return [...eligible.keys()].map(id=>showNpcMemoryFacts([id])[0]);
}
export async function previewNpcMemory(db,i,n,{source='personal_memory',selectedIds,cardRevision}={},selfOnly=false){
 const {g,u}=self(i,n);opaque(cardRevision);await initNpcMemorySchema(db);
 const card=await activeCard(db,g,n,u,cardRevision);
 let facts,sourceRefs=[];
 if(source==='personal_memory'){
  if(selfOnly)throw Error('invalid_novel_memory_source');
  const eligible=await eligiblePersonalInterests(db,g,u);
  if(!eligible.size)throw Error('no_eligible_novel_memory');
  facts=safeFacts(selectedIds); // Never auto-select suggestions from legacy memory.
  if(facts.some(id=>!eligible.has(id)))throw Error('invalid_novel_memory_selection');
  sourceRefs=facts.map(id=>eligible.get(id));
 }else if(source==='self_selected'){facts=safeFacts(selectedIds);}
 else throw Error('invalid_novel_memory_source');
 const previewId=crypto.randomUUID(),expiresAt=Date.now()+PREVIEW_MS;
 const result=await db.prepare(`INSERT INTO community_novel_memory_previews(guild_id,novel_id,user_id,preview_id,card_revision,source,facts,source_refs,expires_at)
 SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM community_novel_cast WHERE guild_id=? AND novel_id=? AND user_id=? AND status='active' AND revision=?)
 ON CONFLICT(guild_id,novel_id,user_id) DO UPDATE SET preview_id=excluded.preview_id,card_revision=excluded.card_revision,source=excluded.source,facts=excluded.facts,source_refs=excluded.source_refs,expires_at=excluded.expires_at`).bind(g,n,u,previewId,cardRevision,source,JSON.stringify(facts),JSON.stringify(sourceRefs),expiresAt,g,n,u,cardRevision).run();
 if(result.meta?.changes!==1)throw Error('novel_memory_card_changed');
 return {previewId,cardRevision,alias:card.alias,source,facts:showNpcMemoryFacts(facts),expiresAt};
}
function bump(db,g,n,where,args){
 return db.prepare(`INSERT INTO community_novel_cast_versions(guild_id,novel_id,version) SELECT ?,?,1 WHERE ${where}
 ON CONFLICT(guild_id,novel_id) DO UPDATE SET version=version+1`).bind(g,n,...args);
}
function invalidate(db,g,n,where,args){
 return db.prepare(`UPDATE ai_writing_jobs SET status='blocked',brief='{}',draft='',error='novel_cast_changed',updated_at=? WHERE status='queued' AND id IN(SELECT job_id FROM community_novel_cast_jobs WHERE guild_id=? AND novel_id=?) AND ${where}`).bind(Date.now(),g,n,...args);
}
const grantExists="EXISTS(SELECT 1 FROM community_novel_memory_imports WHERE guild_id=? AND novel_id=? AND user_id=? AND grant_id=?)";
export async function ownNpcMemoryPreview(db,i,n,previewId,selfOnly=false){
 const {g,u}=self(i,n);opaque(previewId);await initNpcMemorySchema(db);
 const row=await db.prepare("SELECT p.preview_id,p.card_revision,p.source,p.facts,p.expires_at,c.alias FROM community_novel_memory_previews p JOIN community_novel_cast c ON c.guild_id=p.guild_id AND c.novel_id=p.novel_id AND c.user_id=p.user_id WHERE p.guild_id=? AND p.novel_id=? AND p.user_id=? AND p.preview_id=? AND p.expires_at>? AND "+validCard('p')+" AND "+validSource('p',selfOnly)).bind(g,n,u,previewId,Date.now()).first();
 return row?{previewId:row.preview_id,cardRevision:row.card_revision,source:row.source,alias:row.alias,facts:showNpcMemoryFacts(JSON.parse(row.facts)),expiresAt:row.expires_at}:null;
}
export async function confirmNpcMemory(db,i,n,{previewId,cardRevision,accepted}={},selfOnly=false){
 const {g,u}=self(i,n);opaque(previewId);opaque(cardRevision);if(accepted!==true)throw Error('novel_memory_confirmation_required');await initNpcMemorySchema(db);
 // No new data may be substituted at confirmation. Source, expiry and card checked inside transaction.
 const grantId=crypto.randomUUID(),now=Date.now(),args=[g,n,u,grantId];
 const r=await db.batch([
 db.prepare(`INSERT INTO community_novel_memory_imports(guild_id,novel_id,user_id,grant_id,card_revision,source,facts,source_refs,approved_at)
 SELECT p.guild_id,p.novel_id,p.user_id,?,p.card_revision,p.source,p.facts,p.source_refs,?
 FROM community_novel_memory_previews p WHERE p.guild_id=? AND p.novel_id=? AND p.user_id=? AND p.preview_id=? AND p.card_revision=? AND p.expires_at>?
 AND ${validCard('p')} AND ${validSource('p',selfOnly)}
 ON CONFLICT(guild_id,novel_id,user_id) DO UPDATE SET grant_id=excluded.grant_id,card_revision=excluded.card_revision,source=excluded.source,facts=excluded.facts,source_refs=excluded.source_refs,approved_at=excluded.approved_at`).bind(grantId,now,g,n,u,previewId,cardRevision,now),
 bump(db,g,n,grantExists,args),invalidate(db,g,n,grantExists,args),
 db.prepare("DELETE FROM community_novel_memory_previews WHERE guild_id=? AND novel_id=? AND user_id=? AND preview_id=? AND "+grantExists).bind(g,n,u,previewId,...args)
 ]);
 return r[0].meta?.changes===1?{grantId}:null;
}
export async function cancelNpcMemoryPreview(db,i,n,previewId){
 const {g,u}=self(i,n);opaque(previewId);await initNpcMemorySchema(db);
 return (await db.prepare("DELETE FROM community_novel_memory_previews WHERE guild_id=? AND novel_id=? AND user_id=? AND preview_id=?").bind(g,n,u,previewId).run()).meta?.changes===1;
}
export async function revokeNpcMemory(db,i,n,grantId){
 const {g,u}=self(i,n);opaque(grantId);await initNpcMemorySchema(db);const args=[g,n,u,grantId];
 const r=await db.batch([
 bump(db,g,n,grantExists,args),invalidate(db,g,n,grantExists,args),
 db.prepare("DELETE FROM community_novel_memory_previews WHERE guild_id=? AND novel_id=? AND user_id=? AND "+grantExists).bind(g,n,u,...args),
 db.prepare("DELETE FROM community_novel_memory_imports WHERE guild_id=? AND novel_id=? AND user_id=? AND grant_id=?").bind(...args)
 ]);
 return r[3].meta?.changes===1;
}
const stale=selfOnly=>`NOT (${validCard('i')} AND ${validSource('i',selfOnly)})`;
// Include these statements BEFORE any version-guarded atomic queue/claim/approve operation.
// The caller must initialize the standard cast, ordinary memory & import schema beforehand.
export function npcMemoryReconcileStatements(db,g,n,selfOnly=false){
 scope(g,n);const args=[g,n],where="EXISTS(SELECT 1 FROM community_novel_memory_imports i WHERE i.guild_id=? AND i.novel_id=? AND "+stale(selfOnly)+")";
 return [bump(db,g,n,where,args),invalidate(db,g,n,where,args),
 db.prepare("DELETE FROM community_novel_memory_imports AS i WHERE i.guild_id=? AND i.novel_id=? AND "+stale(selfOnly)).bind(g,n),
 db.prepare("DELETE FROM community_novel_memory_previews AS p WHERE p.guild_id=? AND p.novel_id=? AND (p.expires_at<=? OR NOT ("+validCard('p')+" AND "+validSource('p',selfOnly)+"))").bind(g,n,Date.now())];
}
export async function reconcileNpcMemory(db,g,n,selfOnly=false){await initNpcMemorySchema(db);const r=await db.batch(npcMemoryReconcileStatements(db,g,n,selfOnly));return Number(r[2].meta?.changes||0);}
export async function ownNpcMemory(db,i,n,selfOnly=false){
 const {g,u}=self(i,n);await reconcileNpcMemory(db,g,n,selfOnly);
 const row=await db.prepare("SELECT i.grant_id,i.card_revision,i.source,i.facts,c.alias FROM community_novel_memory_imports i JOIN community_novel_cast c ON c.guild_id=i.guild_id AND c.novel_id=i.novel_id AND c.user_id=i.user_id WHERE i.guild_id=? AND i.novel_id=? AND i.user_id=? AND "+validCard('i')+" AND "+validSource('i',selfOnly)).bind(g,n,u).first();
 return row?{grantId:row.grant_id,cardRevision:row.card_revision,source:row.source,alias:row.alias,facts:showNpcMemoryFacts(JSON.parse(row.facts))}:null;
}
// Writer-facing projection: only currently active fictional aliases and expressly approved,
// categorical hints. No Discord IDs, source keys, biographies or raw text.
export async function readNpcMemorySnapshot(db,g,n,selfOnly=false){
 scope(g,n);await reconcileNpcMemory(db,g,n,selfOnly);
 const rows=(await db.prepare(`SELECT ${currentVersion} AS version,c.alias,i.facts FROM (SELECT 1) x LEFT JOIN community_novel_memory_imports i ON i.guild_id=? AND i.novel_id=? AND ${validCard('i')} AND ${validSource('i',selfOnly)} LEFT JOIN community_novel_cast c ON c.guild_id=i.guild_id AND c.novel_id=i.novel_id AND c.user_id=i.user_id ORDER BY c.alias`).bind(g,n,g,n).all()).results||[];
 return {version:Number(rows[0]?.version||0),profiles:rows.filter(r=>r.alias!=null).map(r=>({alias:r.alias,fictional_interest_hints:showNpcMemoryFacts(JSON.parse(r.facts)).map(x=>x.text)}))};
}
