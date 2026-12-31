import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createNovel,queueNovelChapter,rejectNovelDraft} from './community-novel.mjs';
import {applyNpc,confirmNpc,withdrawNpc,readCastSnapshot,isCastJobCurrent,getNpc} from './community-novel-cast.mjs';
import {initNpcMemorySchema,npcMemoryChoices,ownNpcMemorySuggestions,previewNpcMemory,ownNpcMemoryPreview,confirmNpcMemory,cancelNpcMemoryPreview,ownNpcMemory,revokeNpcMemory,reconcileNpcMemory,readNpcMemorySnapshot,npcMemoryReconcileStatements} from './community-novel-character-memory.mjs';

const G='123456789012345678',H='223456789012345678',U='323456789012345678',V='423456789012345678',N='soyo';
const actor=(guild=G,user=U)=>({guild_id:guild,member:{user:{id:user}},user:{id:V}});
const npc={alias:'测试绘师',personality:'虚构性格',voice:'测试语气',role:'架空身份'};
function setup(){
 const sqlite=new DatabaseSync(':memory:'),log=[];
 sqlite.exec(readFileSync(new URL('./migrations/0001_ai.sql',import.meta.url),'utf8'));
 sqlite.exec(readFileSync(new URL('./migrations/0004_ai_long_memory.sql',import.meta.url),'utf8'));
 const db={prepare(sql){log.push(sql);let args=[];return {bind(...a){args=a;return this;},async first(){return sqlite.prepare(sql).get(...args)||null;},async all(){return {results:sqlite.prepare(sql).all(...args)};},async run(){return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}};}};},async batch(statements){sqlite.exec('BEGIN');try{const result=[];for(const s of statements)result.push(await s.run());sqlite.exec('COMMIT');return result;}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
 return {sqlite,db,log};
}
async function card(db,g=G,n=N,u=U,profile=npc){await createNovel(db,g,n);const p=await applyNpc(db,g,n,u,profile);assert(await confirmNpc(db,g,n,u,p.revision));return (await getNpc(db,g,n,u)).revision;}
function remember(sqlite,g,u,key,value,time=1){sqlite.prepare('INSERT INTO ai_long_memory(guild_id,user_id,key,value,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(guild_id,user_id,key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at').run(g,u,key,value,time);}
const options=(cardRevision,source='personal_memory',selectedIds=['like:drawing'])=>({cardRevision,source,selectedIds});
const accept=(p,accepted=true)=>({previewId:p.previewId,cardRevision:p.cardRevision,accepted});
async function confirm(db,p,i=actor(),n=N){const v=await confirmNpcMemory(db,i,n,accept(p));assert(v);return v;}
test('suggestions are exact fixed own-guild own-member facts only; no raw messages or relationship records queried',async()=>{
 const {db,sqlite,log}=setup(),r=await card(db);
 remember(sqlite,G,U,'interest_123','自述喜欢：绘画');
 remember(sqlite,G,U,'interest_456','自述喜欢：绘画，真实住址私密内容');
 remember(sqlite,G,U,'address','希望被称呼为：不能导入的名字');
 remember(sqlite,G,U,'alias_abc','自述别名：另一个名字');
 remember(sqlite,G,U,'interest_badq','自述喜欢：茶');
 remember(sqlite,H,U,'interest_a','自述喜欢：摄影');
 remember(sqlite,G,V,'interest_b','自述喜欢：电影');
 assert.deepEqual(await ownNpcMemorySuggestions(db,actor(),N,r),[{id:'like:drawing',text:'喜欢绘画'}]);
 await assert.rejects(previewNpcMemory(db,actor(),N,{source:'personal_memory',cardRevision:r}),/invalid_novel_memory_selection/);
 assert.equal((await readNpcMemorySnapshot(db,G,N)).profiles.length,0);
 assert(log.every(s=>!/ai_(?:chat_history|channel_chat_history|relationship_notes|relationships)/.test(s)));
 assert(npcMemoryChoices().every(x=>!x.text.includes('住址')));
});
test('private preview requires affirmative independent authorization, does not alter cast version until approval',async()=>{
 const {db,sqlite}=setup(),r=await card(db),version=(await readCastSnapshot(db,G,N)).version;
 remember(sqlite,G,U,'interest_1a','自述喜欢：绘画');
 const p=await previewNpcMemory(db,actor(),N,options(r));
 assert.deepEqual(p.facts,[{id:'like:drawing',text:'喜欢绘画'}]);assert.equal(p.alias,npc.alias);assert.deepEqual(await ownNpcMemoryPreview(db,actor(),N,p.previewId),p);assert.equal(await ownNpcMemoryPreview(db,actor(G,V),N,p.previewId),null);
 assert.deepEqual((await readNpcMemorySnapshot(db,G,N)).profiles,[]);
 assert.equal((await readCastSnapshot(db,G,N)).version,version);
 await assert.rejects(confirmNpcMemory(db,actor(),N,accept(p,false)),/confirmation_required/);
 const j=await queueNovelChapter(db,G,N),grant=await confirm(db,p);
 assert.equal((await readCastSnapshot(db,G,N)).version,version+1);
 assert.equal(sqlite.prepare('SELECT status,brief FROM ai_writing_jobs WHERE id=?').get(j.jobId).status,'blocked');
 assert.equal(sqlite.prepare('SELECT status,brief FROM ai_writing_jobs WHERE id=?').get(j.jobId).brief,'{}');
 assert.equal(await isCastJobCurrent(db,G,N,j.jobId),false);
 assert.equal(await confirmNpcMemory(db,actor(),N,accept(p)),null);
 assert.deepEqual((await readNpcMemorySnapshot(db,G,N)).profiles,[{alias:npc.alias,fictional_interest_hints:['喜欢绘画']}]);
 const own=await ownNpcMemory(db,actor(),N);assert.equal(own.grantId,grant.grantId);assert(!JSON.stringify(own).includes(U));
 assert.equal((await readCastSnapshot(db,G,N)).version,version+1);
});
test('cross-account, cross-guild, cross-novel, stale card, expired and replaced previews cannot consent',async()=>{
 const {db,sqlite}=setup(),r=await card(db);
 await card(db,G,N,V,{...npc,alias:'另一角色'});await card(db,H,N,U);
 await card(db,G,'other',U);
 const p=await previewNpcMemory(db,actor(),N,options(r,'self_selected'));
 assert.equal(await confirmNpcMemory(db,actor(G,V),N,accept(p)),null);
 assert.equal(await confirmNpcMemory(db,actor(H,U),N,accept(p)),null);
 assert.equal(await confirmNpcMemory(db,actor(), 'other',accept(p)),null);
 await assert.rejects(previewNpcMemory(db,{guild_id:G,user:{id:U}},N,options(r,'self_selected')),/invalid_novel_memory_owner/);
 const newer=await previewNpcMemory(db,actor(),N,options(r,'self_selected',['like:music']));
 assert.equal(await confirmNpcMemory(db,actor(),N,accept(p)),null);
 sqlite.prepare('UPDATE community_novel_memory_previews SET expires_at=1 WHERE preview_id=?').run(newer.previewId);
 assert.equal(await confirmNpcMemory(db,actor(),N,accept(newer)),null);
 const third=await previewNpcMemory(db,actor(),N,options(r,'self_selected'));
 const edited=await applyNpc(db,G,N,U,{...npc,voice:'新版'});
 assert(await confirmNpc(db,G,N,U,edited.revision));
 assert.equal(await confirmNpcMemory(db,actor(),N,accept(third)),null);
});
test('rejects arbitrary input, fake source, contradictory facts and disabled personal memory',async()=>{
 const {db,sqlite}=setup(),r=await card(db);
 remember(sqlite,G,U,'interest_123','自述喜欢：绘画');
 for(const selectedIds of [['我的真实姓名'],['like:drawing','dislike:drawing'],['like:drawing','like:drawing'],[],['like:drawing','like:music','like:reading','like:baking','like:games','like:coffee','like:tea']]){
  await assert.rejects(previewNpcMemory(db,actor(),N,options(r,'self_selected',selectedIds)),/invalid_novel_memory_selection/);
 }
 await assert.rejects(previewNpcMemory(db,actor(),N,options(r,'relationship_notes')),/invalid_novel_memory_source/);
 sqlite.prepare('INSERT INTO ai_member_settings(guild_id,user_id,memory_enabled,updated_at) VALUES(?,?,0,?)').run(G,U,2);
 assert.deepEqual(await ownNpcMemorySuggestions(db,actor(),N,r),[]);
 await assert.rejects(previewNpcMemory(db,actor(),N,options(r)),/no_eligible_novel_memory/);
 const p=await previewNpcMemory(db,actor(),N,options(r,'self_selected'));
 await confirm(db,p);assert.equal((await readNpcMemorySnapshot(db,G,N)).profiles.length,1);
});
test('source changes between preview and confirmation block approval; revoked source after consent invalidates stale usage',async()=>{
 const {db,sqlite}=setup(),r=await card(db);
 remember(sqlite,G,U,'interest_123','自述喜欢：绘画');
 let p=await previewNpcMemory(db,actor(),N,options(r));
 remember(sqlite,G,U,'interest_123','自述喜欢：绘画',2);
 assert.equal(await confirmNpcMemory(db,actor(),N,accept(p)),null);
 p=await previewNpcMemory(db,actor(),N,options(r));await confirm(db,p);
 const j=await queueNovelChapter(db,G,N),v=(await readCastSnapshot(db,G,N)).version;
 sqlite.prepare('DELETE FROM ai_long_memory WHERE guild_id=? AND user_id=?').run(G,U);
 assert.deepEqual((await readNpcMemorySnapshot(db,G,N)).profiles,[]);
 assert.equal((await readCastSnapshot(db,G,N)).version,v+1);
 assert.equal(sqlite.prepare('SELECT status FROM ai_writing_jobs WHERE id=?').get(j.jobId).status,'blocked');
 assert.equal(await isCastJobCurrent(db,G,N,j.jobId),false);
 assert.equal(await reconcileNpcMemory(db,G,N),0);
 assert.equal((await readCastSnapshot(db,G,N)).version,v+1);
});
test('memory disabled after grant, or cast withdrawal, makes previous hints inaccessible and stale jobs invalid',async()=>{
 const {db,sqlite}=setup(),r=await card(db);
 remember(sqlite,G,U,'interest_a','自述喜欢：绘画');
 const p=await previewNpcMemory(db,actor(),N,options(r));await confirm(db,p);
 let j=await queueNovelChapter(db,G,N);
 sqlite.prepare('INSERT INTO ai_member_settings(guild_id,user_id,memory_enabled,updated_at) VALUES(?,?,0,?)').run(G,U,3);
 const rec=await readNpcMemorySnapshot(db,G,N);assert.equal(rec.profiles.length,0);
 assert.equal(await isCastJobCurrent(db,G,N,j.jobId),false);
 assert(await rejectNovelDraft(db,G,N,j.jobId));
 const p2=await previewNpcMemory(db,actor(),N,options(r,'self_selected'));await confirm(db,p2);
 j=await queueNovelChapter(db,G,N);assert(await withdrawNpc(db,G,N,U));
 assert.equal((await readNpcMemorySnapshot(db,G,N)).profiles.length,0);assert.equal(await isCastJobCurrent(db,G,N,j.jobId),false);
});
test('explicit withdrawal clears current grant and pending replacement; old token and another actor cannot revoke new grant',async()=>{
 const {db}=setup(),r=await card(db);
 let p=await previewNpcMemory(db,actor(),N,options(r,'self_selected')),a=await confirm(db,p);
 p=await previewNpcMemory(db,actor(),N,options(r,'self_selected',['like:music']));
 let b=await confirm(db,p);
 assert.notEqual(b.grantId,a.grantId);
 assert.equal(await revokeNpcMemory(db,actor(),N,a.grantId),false);
 assert.equal(await revokeNpcMemory(db,actor(G,V),N,b.grantId),false);
 assert.deepEqual((await readNpcMemorySnapshot(db,G,N)).profiles.map(x=>x.fictional_interest_hints),[['喜欢音乐']]);
 const pending=await previewNpcMemory(db,actor(),N,options(r,'self_selected'));
 assert(await revokeNpcMemory(db,actor(),N,b.grantId));
 assert.equal(await confirmNpcMemory(db,actor(),N,accept(pending)),null);
 assert.equal(await ownNpcMemory(db,actor(),N),null);
 assert.equal(await revokeNpcMemory(db,actor(),N,b.grantId),false);
});
test('cancel preview affects no grant, and reconcile statements fit version-guarded atomic transaction',async()=>{
 const {db,sqlite}=setup(),r=await card(db);
 remember(sqlite,G,U,'interest_123','自述喜欢：绘画');
 const p=await previewNpcMemory(db,actor(),N,options(r));await confirm(db,p);
 const pending=await previewNpcMemory(db,actor(),N,options(r,'self_selected',['like:reading']));
 assert.equal(await cancelNpcMemoryPreview(db,actor(G,V),N,pending.previewId),false);
 assert(await cancelNpcMemoryPreview(db,actor(),N,pending.previewId));
 assert.equal((await readNpcMemorySnapshot(db,G,N)).profiles.length,1);
 const j=await queueNovelChapter(db,G,N);
 sqlite.prepare("UPDATE ai_long_memory SET value='自述不喜欢：绘画' WHERE guild_id=? AND user_id=?").run(G,U);
 let result=await db.batch([...npcMemoryReconcileStatements(db,G,N),db.prepare("UPDATE ai_writing_jobs SET status='requesting' WHERE id=? AND status='queued' AND EXISTS(SELECT 1 FROM community_novel_cast_jobs j JOIN community_novel_cast_versions v ON v.guild_id=j.guild_id AND v.novel_id=j.novel_id AND v.version=j.version WHERE j.job_id=?)").bind(j.jobId,j.jobId)]);
 assert.equal(result.at(-1).meta.changes,0);
 assert.equal(sqlite.prepare('SELECT status FROM ai_writing_jobs WHERE id=?').get(j.jobId).status,'blocked');
});
