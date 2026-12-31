import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {previewReaderArchive,readReaderArchivePreview,approveReaderArchive,hideReaderArchive,listReaderArchive,readReaderArchive} from './community-novel-reader-archive.mjs';

const gid='12345678901234567',forum='22345678901234567',editor='32345678901234567',reader='42345678901234567';
const otherGuild='12345678901234568',otherForum='22345678901234568';
function setup(){
 const sqlite=new DatabaseSync(':memory:'),log=[];
 sqlite.exec("CREATE TABLE community_novel_chapters(guild_id TEXT,novel_id TEXT,chapter_no INTEGER,job_id TEXT,title TEXT,body TEXT,PRIMARY KEY(guild_id,novel_id,chapter_no)); CREATE TABLE community_novel_publications(guild_id TEXT,novel_id TEXT,chapter_no INTEGER,forum_id TEXT,status TEXT,thread_id TEXT,message_id TEXT,updated_at INTEGER,PRIMARY KEY(guild_id,novel_id,chapter_no));");
 const db={prepare(sql){log.push(sql);let args=[];return {bind(...a){args=a;return this;},async first(){return sqlite.prepare(sql).get(...args)||null;},async all(){return {results:sqlite.prepare(sql).all(...args)};},async run(){return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}};}};}};
 const env={CHAT_DB:db,COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_PARTICIPATION_ENABLED:'1',COMMUNITY_NOVEL_TEST_GUILD_ID:gid,COMMUNITY_NOVEL_FORUM_ID:forum,DEVELOPER_DISCORD_USER_ID:editor};
 const interaction=(id=reader,options={})=>({guild_id:gid,channel_id:forum,member:{user:{id}},...options});
 const ed=interaction(editor),rd=interaction();
 function add(n,{g=gid,novel='soyo',f=forum,status='published',thread='52345678901234567',message='62345678901234567'}={}){
  sqlite.prepare('INSERT INTO community_novel_chapters VALUES(?,?,?,?,?,?)').run(g,novel,n,'job-'+n,'第'+n+'章','正文开始。'+quote(n)+'。正文结束。');
  sqlite.prepare('INSERT INTO community_novel_publications VALUES(?,?,?,?,?,?,?,?)').run(g,novel,n,f,status,thread,message,100+n);
 }
 return {sqlite,db,log,env,ed,rd,add,interaction};
}
const quote=n=>'苏幽璃目光坚定，迈出第'+n+'步。🪄';
const select=(n,q=quote(n))=>({chapterNo:n,quote:q});
const hi=(n,q)=>({kind:'highlight',selections:[select(n,q)]});
const recap=(...ns)=>({kind:'recap',selections:ns.map(n=>select(n))});

test('uninitialized reader routes are SELECT-only and no scope bypass',async()=>{
 const {env,rd,ed,log,interaction}=setup();
 assert.deepEqual(await listReaderArchive(env,rd),{total:0,rows:[]});
 assert.equal(await readReaderArchive(env,ed,'a-'+'a'.repeat(32)),null);
 assert.ok(log.every(sql=>sql.startsWith('SELECT')));
 await assert.rejects(listReaderArchive(env,interaction(reader,{guild_id:otherGuild})),/scope/);
 await assert.rejects(listReaderArchive(env,interaction(reader,{channel_id:otherForum})),/scope/);
 await assert.rejects(listReaderArchive({...env,COMMUNITY_NOVEL_PARTICIPATION_ENABLED:'0'},rd),/scope/);
 await assert.rejects(listReaderArchive({...env,COMMUNITY_NOVEL_ENABLED:'0'},ed),/scope/);
 await assert.rejects(listReaderArchive(env,interaction(reader,{member:{user:{id:reader,bot:true}}})),/scope/);
});

test('editor stages exact excerpts, explicit approval is required, public result exposes only safe metadata',async()=>{
 const {env,ed,rd,add,log}=setup();add(1);
 await assert.rejects(previewReaderArchive(env,rd,hi(1)),/scope/);
 const p=await previewReaderArchive(env,ed,hi(1));assert.equal(p.state,'preview');
 assert.deepEqual(await listReaderArchive(env,rd),{total:0,rows:[]});
 assert.equal(await readReaderArchive(env,rd,p.id),null);
 await assert.rejects(approveReaderArchive(env,rd,p.id),/scope/);
 assert.equal(await approveReaderArchive(env,ed,p.id),true);
 assert.equal(await approveReaderArchive(env,ed,p.id),true);
 const same=await previewReaderArchive(env,ed,hi(1));assert.equal(same.id,p.id);assert.equal(same.state,'approved');
 log.length=0;
 const {total,rows}=await listReaderArchive(env,rd);assert.equal(total,1);assert.equal(rows[0].id,p.id);
 const detail=await readReaderArchive(env,rd,p.id);assert.equal(detail.total,1);
 assert.deepEqual(detail.refs,[{chapterNo:1,title:'第1章',quote:quote(1),threadId:'52345678901234567'}]);
 assert.ok(log.every(sql=>sql.startsWith('SELECT')));
 assert.doesNotMatch(JSON.stringify(detail),/jobId|messageId|creator|bodyLength|publicationVersion|正文开始/);
});

test('only contiguous scoped, approved/published chapter evidence; invalid quote and limits fail closed',async()=>{
 const {env,ed,add}=setup();add(1);add(2,{status:'sending'});add(3);add(4,{f:otherForum});add(5,{g:otherGuild});add(6,{novel:'different'});add(7,{thread:'bad'});
 await assert.rejects(previewReaderArchive(env,ed,hi(2)),/sources_not_public/);
 await assert.rejects(previewReaderArchive(env,ed,hi(4)),/sources_not_public/);
 await assert.rejects(previewReaderArchive(env,ed,hi(5)),/sources_not_public/);
 await assert.rejects(previewReaderArchive(env,ed,hi(6)),/sources_not_public/);
 await assert.rejects(previewReaderArchive(env,ed,hi(7)),/source_invalid/);
 await assert.rejects(previewReaderArchive(env,ed,hi(1,'并不是已发布正文内的句子。')),/sources_not_public/);
 await assert.rejects(previewReaderArchive(env,ed,recap(1,3)),/not_contiguous/);
 await assert.rejects(previewReaderArchive(env,ed,recap(1,2,3)),/sources_not_public/);
 await assert.rejects(previewReaderArchive(env,ed,recap(3,3)),/not_contiguous/);
 await assert.rejects(previewReaderArchive(env,ed,hi(1,'x'.repeat(321))),/invalid_archive_quote/);
 await assert.rejects(previewReaderArchive(env,ed,hi(1,'乱码禁止\u0000控制字符')),/invalid_archive_quote/);
 await assert.rejects(previewReaderArchive(env,ed,{kind:'recap',selections:Array.from({length:31},(_,i)=>select(i+1))}),/invalid_archive_selection/);
});

test('a volume recap references all published chapters; paging and type filters are bounded',async()=>{
 const {env,ed,rd,add}=setup();for(let j=1;j<=5;j++)add(j);
 const p=await previewReaderArchive(env,ed,recap(1,2,3,4,5));assert.equal(p.refs.length,5);
 assert.equal(await approveReaderArchive(env,ed,p.id),true);
 const h=await previewReaderArchive(env,ed,hi(4));await approveReaderArchive(env,ed,h.id);
 assert.equal((await listReaderArchive(env,rd,{kind:'recap'})).total,1);
 assert.equal((await listReaderArchive(env,rd,{kind:'highlight'})).rows[0].id,h.id);
 assert.deepEqual((await readReaderArchive(env,rd,p.id)).refs.map(r=>r.chapterNo),[1,2,3]);
 assert.deepEqual((await readReaderArchive(env,rd,p.id,{offset:3})).refs.map(r=>r.chapterNo),[4,5]);
 assert.deepEqual((await readReaderArchive(env,rd,p.id,{offset:10})).refs,[]);
 await assert.rejects(readReaderArchive(env,rd,p.id,{limit:4}),/invalid_archive_page/);
 await assert.rejects(listReaderArchive(env,rd,{limit:11}),/invalid_archive_page/);
 await assert.rejects(listReaderArchive(env,rd,{kind:'rank'}),/invalid_archive_kind/);
});

test('changed draft identity, changed public message, missing chapter or lost evidence invalidates approval or removes all recap pages',async()=>{
 const {env,ed,rd,add,sqlite}=setup();add(1);add(2);add(3);
 const p=await previewReaderArchive(env,ed,recap(1,2,3));sqlite.prepare('UPDATE community_novel_chapters SET job_id=? WHERE chapter_no=2').run('changed');
 assert.equal(await approveReaderArchive(env,ed,p.id),false);
 const p2=await previewReaderArchive(env,ed,recap(1,2,3));assert.equal(await approveReaderArchive(env,ed,p2.id),true);
 sqlite.prepare('UPDATE community_novel_publications SET status=? WHERE chapter_no=1').run('unknown');
 assert.equal((await listReaderArchive(env,rd)).total,0);
 assert.equal(await readReaderArchive(env,rd,p2.id,{offset:2}),null);
 sqlite.prepare('UPDATE community_novel_publications SET status=?,message_id=? WHERE chapter_no=1').run('published','62345678901234568');
 assert.equal(await readReaderArchive(env,rd,p2.id),null);
 const p3=await previewReaderArchive(env,ed,recap(1,2,3));assert.equal(await approveReaderArchive(env,ed,p3.id),true);
 sqlite.prepare('UPDATE community_novel_chapters SET body=? WHERE chapter_no=2').run('未公开的新正文。');
 assert.equal(await readReaderArchive(env,rd,p3.id),null);
});

test('hide is editor-only, stale preview cannot revive, forum scope is pinned',async()=>{
 const {env,ed,rd,add,sqlite}=setup();add(1);
 const p=await previewReaderArchive(env,ed,hi(1));await approveReaderArchive(env,ed,p.id);
 const changedForum={...env,COMMUNITY_NOVEL_FORUM_ID:otherForum};
 assert.equal((await listReaderArchive(changedForum,ed)).total,0);
 assert.equal(await approveReaderArchive(changedForum,ed,p.id),false);
 await assert.rejects(hideReaderArchive(env,rd,p.id),/scope/);
 assert.equal(await hideReaderArchive(env,ed,p.id),true);
 assert.equal(await approveReaderArchive(env,ed,p.id),false);
 assert.equal(await readReaderArchive(env,rd,p.id),null);
 await assert.rejects(previewReaderArchive(env,ed,hi(1)),/preview_unavailable/);
 assert.equal(sqlite.prepare('SELECT state FROM community_novel_reader_archive').get().state,'hidden');
});

test('authorized new editor cannot confirm a prior editor preview, but may hide it',async()=>{
 const {env,ed,rd,add,interaction}=setup();add(1);
 const p=await previewReaderArchive(env,ed,hi(1));
 const env2={...env,DEVELOPER_DISCORD_USER_ID:reader};
 assert.equal(await approveReaderArchive(env2,rd,p.id),false);
 assert.equal(await hideReaderArchive(env2,rd,p.id),true);
 assert.equal(await approveReaderArchive(env,ed,p.id),false);
});

test('withdrawn or removed chapter source suppresses its entire public archive; alternate guild editor context cannot touch it',async()=>{
 const {env,ed,rd,add,sqlite,interaction}=setup();add(1);add(2);
 const p=await previewReaderArchive(env,ed,recap(1,2));await approveReaderArchive(env,ed,p.id);
 const foreignEd=interaction(editor,{guild_id:otherGuild,channel_id:otherForum});
 await assert.rejects(approveReaderArchive(env,foreignEd,p.id),/scope/);
 await assert.rejects(hideReaderArchive(env,foreignEd,p.id),/scope/);
 const foreignEnv={...env,COMMUNITY_NOVEL_TEST_GUILD_ID:otherGuild,COMMUNITY_NOVEL_FORUM_ID:otherForum};
 assert.equal(await approveReaderArchive(foreignEnv,foreignEd,p.id),false);
 assert.equal(await hideReaderArchive(foreignEnv,foreignEd,p.id),false);
 assert.equal((await listReaderArchive(foreignEnv,foreignEd)).total,0);
 assert.equal(await readReaderArchive(foreignEnv,foreignEd,p.id),null);
 assert.notEqual(await readReaderArchive(env,rd,p.id),null);
 sqlite.prepare('UPDATE community_novel_publications SET status=? WHERE chapter_no=1').run('withdrawn');
 assert.equal((await listReaderArchive(env,rd)).total,0);
 assert.equal(await readReaderArchive(env,rd,p.id,{offset:1}),null);
 sqlite.prepare('UPDATE community_novel_publications SET status=? WHERE chapter_no=1').run('published');
 sqlite.prepare('DELETE FROM community_novel_chapters WHERE chapter_no=2').run();
 assert.equal(await readReaderArchive(env,rd,p.id),null);
});
test('private preview paging is owner-bound and rechecks every source, distinct from public read',async()=>{
 const {env,ed,rd,add,sqlite}=setup();for(let j=1;j<=4;j++)add(j);
 const p=await previewReaderArchive(env,ed,recap(1,2,3,4));
 assert.deepEqual((await readReaderArchivePreview(env,ed,p.id,{offset:3})).refs.map(r=>r.chapterNo),[4]);
 assert.equal(await readReaderArchive(env,rd,p.id),null);
 await assert.rejects(readReaderArchivePreview(env,rd,p.id),/scope/);
 assert.equal(await readReaderArchivePreview({...env,DEVELOPER_DISCORD_USER_ID:reader},rd,p.id),null);
 sqlite.prepare('UPDATE community_novel_publications SET status=? WHERE chapter_no=1').run('withdrawn');
 assert.equal(await readReaderArchivePreview(env,ed,p.id,{offset:3}),null);
 assert.equal(await approveReaderArchive(env,ed,p.id),false);
});