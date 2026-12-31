import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createNovel,queueNovelChapter,approveNovelChapter,rejectNovelDraft} from './community-novel.mjs';
import {submitNovelProposal,voteNovelProposal,closeNovelProposals,listNovelProposals} from './community-novel-proposals.mjs';

function setup(){
 const sqlite=new DatabaseSync(':memory:');
 const db={prepare(sql){let args=[];return {bind(...a){args=a;return this;},async first(){return sqlite.prepare(sql).get(...args)||null;},async all(){return {results:sqlite.prepare(sql).all(...args)};},async run(){return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}};}};},async batch(statements){sqlite.exec('BEGIN');try{const result=[];for(const s of statements)result.push(await s.run());sqlite.exec('COMMIT');return result;}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
 return {db,sqlite};
}
test('settling closes the whole chapter, not just proposals that existed at settlement',async()=>{
 const {db,sqlite}=setup();await createNovel(db,'g','s');await createNovel(db,'other','s');await createNovel(db,'g','other');
 const id=await submitNovelProposal(db,'g','s','author','一个正常的剧情提案');
 for(let i=0;i<5;i++)await voteNovelProposal(db,'g','s',id,'v'+i,1);
 assert.equal(await closeNovelProposals(db,'g','s'),1);
 assert.equal(await closeNovelProposals(db,'g','s'),0);
 await assert.rejects(submitNovelProposal(db,'g','s','late','结算后提交的提案'),/window_unavailable/);
 assert.equal(await voteNovelProposal(db,'g','s',id,'late',0),false);
 assert.equal((await listNovelProposals(db,'g','s',1))[0].status,'approved');
 await submitNovelProposal(db,'other','s','late','其他服务器仍然开放');
 await submitNovelProposal(db,'g','other','late','其他小说仍然开放');
 const j=await queueNovelChapter(db,'g','s');
 // A rejected draft may be generated again, but cannot reopen the settled voting window.
 sqlite.prepare('UPDATE ai_writing_jobs SET status=? WHERE id=?').run('blocked',j.jobId);
 assert.equal(await rejectNovelDraft(db,'g','s',j.jobId),true);
 await assert.rejects(submitNovelProposal(db,'g','s','late','退稿后也不能重新提交'),/window_unavailable/);
 const next=await queueNovelChapter(db,'g','s');
 const raw=JSON.stringify({chapter:1,title:'测试',body:'测试正文。'.repeat(600),canon:{summary:'已完成首章',world:[],cast:[],threads:[]},reward_events:[],branch_options:['继续探索未知区域','先回据点整理线索','调查新的系统提示'],preview:'下一章'});
 sqlite.prepare('UPDATE ai_writing_jobs SET status=?,draft=? WHERE id=?').run('draft',raw,next.jobId);
 await approveNovelChapter(db,'g','s',next.jobId,raw);
 assert.ok(await submitNovelProposal(db,'g','s','late','下一章重新开启提案'));
});
test('settling an empty chapter still prevents new proposals',async()=>{
 const {db}=setup();await createNovel(db,'g','s');
 assert.equal(await closeNovelProposals(db,'g','s'),0);
 await assert.rejects(submitNovelProposal(db,'g','s','late','空窗口结算后提交'),/window_unavailable/);
 assert.ok((await queueNovelChapter(db,'g','s')).jobId);
});
