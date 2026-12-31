import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createNovel,queueNovelChapter,rejectNovelDraft} from './community-novel.mjs';
import {applyNpc,confirmNpc,withdrawNpc,readCastSnapshot} from './community-novel-cast.mjs';
function setup(){
 const sqlite=new DatabaseSync(':memory:');
 const db={prepare(sql){let args=[];return {bind(...a){args=a;return this;},async first(){return sqlite.prepare(sql).get(...args)||null;},async all(){return {results:sqlite.prepare(sql).all(...args)};},async run(){return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}};}};},async batch(statements){sqlite.exec('BEGIN');try{const result=[];for(const s of statements)result.push(await s.run());sqlite.exec('COMMIT');return result;}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
 return {db,sqlite};
}
const npc={alias:'未授权测试名',personality:'仅本人尚未确认的资料',voice:'测试语气',role:'测试身份'};
test('unconfirmed and never-confirmed withdrawn aliases are not sent in the Gemini brief',async()=>{
 const {db,sqlite}=setup();await createNovel(db,'g','s');
 const p=await applyNpc(db,'g','s','u',npc);
 const j=await queueNovelChapter(db,'g','s');
 const b=sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(j.jobId).brief;
 assert(!b.includes(npc.alias),'pending nickname leaked into writer brief before consent');
 assert(!b.includes(npc.personality));
 assert.equal(await withdrawNpc(db,'g','s','u'),true);
 assert.equal(sqlite.prepare('SELECT status FROM ai_writing_jobs WHERE id=?').get(j.jobId).status,'queued');
 // Never-confirmed withdrawal must not invalidate another chapter. Simulate later rejection explicitly.
 sqlite.prepare('UPDATE ai_writing_jobs SET status=? WHERE id=?').run('blocked',j.jobId);
 assert.equal(await rejectNovelDraft(db,'g','s',j.jobId),true);
 const next=await queueNovelChapter(db,'g','s');
 assert(!sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(next.jobId).brief.includes(npc.alias));
});
test('previously confirmed aliases remain suppressed after edit or withdrawal, without profile reuse',async()=>{
 const {db}=setup();await createNovel(db,'g','s');await createNovel(db,'other','s');
 const p=await applyNpc(db,'g','s','u',npc);
 assert.equal(await confirmNpc(db,'g','s','wrong-user',p.revision),false);
 assert.equal(await confirmNpc(db,'g','s','u',p.revision),true);
 assert.equal((await readCastSnapshot(db,'g','s')).active[0].alias,npc.alias);
 const update=await applyNpc(db,'g','s','u',{...npc,personality:'新版本尚未确认'});
 const revised=await readCastSnapshot(db,'g','s');assert.deepEqual(revised.active,[]);assert.deepEqual(revised.excluded,[npc.alias]);assert(!JSON.stringify(revised).includes('新版本尚未确认'));
 assert.equal(await withdrawNpc(db,'g','s','u'),true);
 assert.deepEqual((await readCastSnapshot(db,'g','s')).excluded,[npc.alias]);
 assert.deepEqual((await readCastSnapshot(db,'other','s')).excluded,[]);
});
test('never-confirmed repeated applications cannot invalidate a queued chapter',async()=>{
 const {db,sqlite}=setup();await createNovel(db,'g','s');
 const j=await queueNovelChapter(db,'g','s');
 const a=await applyNpc(db,'g','s','u',npc);
 const b=await applyNpc(db,'g','s','u',{...npc,personality:'修订'});
 assert.equal(await confirmNpc(db,'g','s','u',a.revision),false);
 assert.equal(sqlite.prepare('SELECT status FROM ai_writing_jobs WHERE id=?').get(j.jobId).status,'queued');
 assert.equal(await confirmNpc(db,'g','s','u',b.revision),true);
 assert.equal(sqlite.prepare('SELECT status FROM ai_writing_jobs WHERE id=?').get(j.jobId).status,'blocked');
});
