import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createNovel,queueNovelChapter,readNovelDraft,approveNovelChapter,rejectNovelDraft,recoverCompleteNovelDraft,listNovelChapters,readNovelChapter,readNovelBranchOptions,parseChapter,SOYO_STARTER,listNovelRewards,promptNovelBible} from './community-novel.mjs';
import {canUseNovel,canParticipateNovel,handleNovelCommand,handleNovelBranchButton,readNovelReviewSnapshot,readNovelReviewPage} from './community-novel-ui.mjs';
import {submitNovelProposal,voteNovelProposal,closeNovelProposals,listNovelProposals} from './community-novel-proposals.mjs';
import {chapterTitle,chapterStarterContent,footerContent,chapterVoteControls} from './community-novel-presentation.mjs';
import {runNovelNextLinkTick,readNovelNextLink,nextChapterText} from './community-novel-next-link.mjs';
import {publishNovelChapter,resetRejectedPublication,forumPayload,initPublicationSchema,FORUM_JSON_MAX_BYTES,splitPublishedText,readPublicationFloors,splitForumFloors} from './community-novel-forum.mjs';
import {applyNpc,confirmNpc,withdrawNpc,readCastSnapshot,getNpc,normalizeNpc} from './community-novel-cast.mjs';
import {readBranchPoll,openBranchPoll,voteBranchPoll,settleBranchPoll,resolveBranchTie} from './community-novel-branches.mjs';
import {runNovelDailyTick,dailySchedule,readDailyStatus} from './community-novel-daily.mjs';
import {runWritingJob} from './gemini-writing-jobs.mjs';
import {writingSkill,SOYO_WRITING_SKILL,SOYO_AUDIENCE,SOYO_IDENTITY_FACT,SOYO_SELF_INTRO,SOYO_SELF_INTRO_ID,obviousProseIssues} from './community-novel-writing-skill.mjs';
import {deltaReference,DELTA_REFERENCE_VERSION,fitGameReference} from './community-novel-delta-reference.mjs';
import {lookupDeltaForceFact,deltaForceSource,DELTA_FORCE_KB_VERSION} from './community-novel-deltaforce.mjs';
import {renderNovelPanel as rawRenderNovelPanel,handleNovelPanelInteraction as rawHandleNovelPanelInteraction,novelPanelModalResponse,isNovelPanelInteraction,handleNovelPublicInteraction as rawHandleNovelPublicInteraction,isNovelReviewClick,respondNovelReviewClick,respondNovelReviewSlash} from './community-novel-panel.mjs';
import {readerChapters,readerRewards,readPublishedChapterPage} from './community-novel-reader.mjs';
import {novelSystemScope,novelSystemPublicContext,novelSystemInput,novelSystemReply} from './community-novel-system-chat.mjs';
import {readForumProgress,mergeForumTags,setManagedForum,readManagedForum,runManagedForumTick,managedForumPayload as rawManagedForumPayload,resetManagedForumRejected,publicSerialStatus} from './community-novel-managed-forum.mjs';
import {retrieveNovelMemory,memoryTerms} from './community-novel-memory.mjs';
import {parseDailyPlan,readDailyPlan,PLAN_PURPOSE} from './community-novel-planning.mjs';
import {runEditorialTick,parseEditorialReview,readEditorialStatus,buildEditorialBrief,REVIEW_PURPOSE} from './community-novel-editorial.mjs';
import {readApprovedOutline,saveApprovedOutline,setContinuitySetting,readContinuitySetting,readForeshadowingLedger,readForeshadowingHistory} from './community-novel-continuity.mjs';
// Walkthrough assertions should read what Discord displays, not just the legacy content field.
function visiblePanel(p){
 assert.equal(p.content,'');
 assert.equal(p.embeds.length,1);
 const e=p.embeds[0];
 assert.ok(e.title.length<=256&&e.description.length<=4096);
 assert.ok(e.color===0xB7748A||e.color===0xD6A36B);
 assert.ok(e.author.name&&e.footer.text);
 const fields=e.fields||[];
 assert.ok(fields.length<=25&&fields.every(f=>f.name.length<=256&&f.value.length<=1024));
 assert.ok(p.components.length<=5);
 const ids=p.components.flatMap(r=>r.components.map(c=>c.custom_id).filter(Boolean));assert.equal(new Set(ids).size,ids.length,'duplicate Discord custom_id: '+JSON.stringify(ids));
 for(const r of p.components){
  assert.ok(r.components.length>=1&&r.components.length<=5);
  for(const c of r.components){
   if(c.type===2){assert.ok(c.label.length<=80);assert.ok(c.style===5?c.url.startsWith('https://discord.com/channels/'):c.custom_id.length<=100);}
  }
 }
 assert.deepEqual(p.allowed_mentions,{parse:[]});
 return {...p,content:[e.title,e.description,...fields.flatMap(f=>[f.name,f.value])].join('\n')};
}
const renderNovelPanel=async(...args)=>visiblePanel(await rawRenderNovelPanel(...args));
const handleNovelPanelInteraction=async(...args)=>visiblePanel(await rawHandleNovelPanelInteraction(...args));
const handleNovelPublicInteraction=async(...args)=>visiblePanel(await rawHandleNovelPublicInteraction(...args));
const managedForumPayload=async(...args)=>{const p=await rawManagedForumPayload(...args);return p&&visiblePanel(p);};
function setup(){
 const sqlite=new DatabaseSync(':memory:');
 const db={prepare(sql){let args=[];return {bind(...a){args=a;return this;},async first(){return sqlite.prepare(sql).get(...args)||null;},async all(){return {results:sqlite.prepare(sql).all(...args)};},async run(){return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}};}};},async batch(statements){sqlite.exec('BEGIN');try{const result=[];for(const s of statements)result.push(await s.run());sqlite.exec('COMMIT');return result;}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
 return {db,sqlite};
}
const make=(chapter=1)=>JSON.stringify({chapter,title:'觉醒',body:'SOYO睁开了眼睛。系统提示响起。'.repeat(180),canon:{summary:'SOYO获得系统，但还没有完成首个任务。',world:['首个任务尚未完成'],cast:['SOYO：系统宿主'],threads:['系统来历未知']},preview:'明日，首个任务。',reward_events:[],branch_options:['前往大坝查明系统任务','研究隐藏奖励的来源','返回群聊收集虚构情报']});
function complete(sqlite,id,raw=make(),status='draft'){sqlite.prepare('UPDATE ai_writing_jobs SET status=?,draft=? WHERE id=?').run(status,raw,id);}
test('approved canon and previous prose are carried into the next Gemini request',async()=>{
 const {db,sqlite}=setup();await createNovel(db,'guild-a','soyo');
 const {jobId}=await queueNovelChapter(db,'guild-a','soyo');
 assert.equal((await queueNovelChapter(db,'guild-a','soyo')).jobId,jobId);
 const raw=make();
 let request;
 const res=await runWritingJob({CHAT_DB:db,GEMINI_WRITER_API_KEY:'not-a-real-key',GEMINI_WRITER_BASE_URL:'https://example.test'},async(url,o)=>{request=JSON.parse(o.body);return Response.json({choices:[{message:{content:raw},finish_reason:'stop'}]});});
 assert.equal(res.status,'draft');assert.equal(request.model,'pggo-gemini-3.8-flash');
 assert.equal(JSON.parse(request.messages[1].content).target,1);
 assert.equal(request.max_tokens,24576);
 assert.match(request.messages[1].content,/正文质量优先/);
 assert.doesNotMatch(request.messages[1].content,/2500–3500/);
 assert.match(request.messages[1].content,/我们永远不知道soyo的系统奖励有多丰厚/);
 assert.match(request.messages[1].content,/整周不见/);
 assert.equal((await readNovelDraft(db,'guild-a','soyo')).raw,raw);
 assert.equal((await listNovelChapters(db,'guild-a','soyo')).length,0);
 await approveNovelChapter(db,'guild-a','soyo',jobId,raw);
 assert.equal((await readNovelChapter(db,'guild-a','soyo',1)).body,JSON.parse(raw).body);
 assert.equal((await readNovelChapter(db,'guild-a','soyo',1)).preview,JSON.parse(raw).preview);
 const second=await queueNovelChapter(db,'guild-a','soyo','继续第一个任务');
 const brief=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(second.jobId).brief);
 assert.equal(brief.target,2);assert.match(brief.canon.summary,/获得系统/);assert.match(brief.previous.tail,/SOYO/);assert.equal(brief.editor_directive,'继续第一个任务');assert.equal(brief.locked_facts.includes('主角：苏幽璃（SOYO）'),true);
});
test('guild isolation and approval cannot use another guild job or stale review',async()=>{
 const {db,sqlite}=setup();await createNovel(db,'guild-a','soyo');await createNovel(db,'guild-b','soyo');
 const a=await queueNovelChapter(db,'guild-a','soyo'),b=await queueNovelChapter(db,'guild-b','soyo');assert.notEqual(a.jobId,b.jobId);
 complete(sqlite,a.jobId);
 await assert.rejects(approveNovelChapter(db,'guild-b','soyo',a.jobId,make()),/mismatch/);
 await assert.rejects(approveNovelChapter(db,'guild-a','soyo',a.jobId,make(2)),/changed/);
 await approveNovelChapter(db,'guild-a','soyo',a.jobId,make());
 await assert.rejects(approveNovelChapter(db,'guild-a','soyo',a.jobId,make()),/mismatch/);
 assert.equal((await listNovelChapters(db,'guild-b','soyo')).length,0);
 assert.equal(await readNovelChapter(db,'guild-b','soyo',1),null);
});
test('truncation and unknown outcomes are not canon and require explicit release',async()=>{
 const {db,sqlite}=setup();await createNovel(db,'g','s');const {jobId}=await queueNovelChapter(db,'g','s');
 assert.equal(await rejectNovelDraft(db,'g','s',jobId),false);
 complete(sqlite,jobId,make(),'needs_revision');
 await assert.rejects(approveNovelChapter(db,'g','s',jobId,make()),/not_ready/);
 assert.equal(await rejectNovelDraft(db,'g','s',jobId),true);
 assert.notEqual((await queueNovelChapter(db,'g','s')).jobId,jobId);
 assert.equal((await listNovelChapters(db,'g','s')).length,0);
});
test('invalid model structure and mismatched chapter number never update canon',async()=>{
 const {db,sqlite}=setup();await createNovel(db,'g','s',SOYO_STARTER);const {jobId}=await queueNovelChapter(db,'g','s');
 assert.throws(()=>parseChapter('not json'),/invalid_chapter_json/);
 assert.throws(()=>parseChapter(JSON.stringify({...JSON.parse(make()),body:'太短'})),/invalid_body/);
 complete(sqlite,jobId,make(2));
 await assert.rejects(approveNovelChapter(db,'g','s',jobId,make(2)),/chapter_mismatch/);
 assert.equal((await listNovelChapters(db,'g','s')).length,0);
});

test('novel commands are disabled by default and only accept the configured developer in the test guild',async()=>{
 const user='123456789012345678',guild='987654321098765432';
 const i={guild_id:guild,member:{user:{id:user}},data:{options:[{name:'小说',options:[{name:'创建'}]}]}};
 const env={COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_TEST_GUILD_ID:guild,DEVELOPER_DISCORD_USER_ID:user};
 assert.equal(canUseNovel({},i),false);
 assert.equal(canUseNovel(env,{...i,guild_id:user}),false);
 assert.equal(canUseNovel(env,{...i,member:{user:{id:guild}}}),false);
 assert.equal(canUseNovel(env,i),true);
 assert.equal((await handleNovelCommand({},i)).data.flags,64);
 const {db}=setup();const result=await handleNovelCommand({...env,CHAT_DB:db},i);
 assert.match(result.data.content,/已就绪/);assert.equal(result.data.flags,64);
 assert.deepEqual(result.data.allowed_mentions,{parse:[]});
});

test('proposal voting is guild-isolated, editable, settled before generation and carried forward',async()=>{
 const {db,sqlite}=setup();await createNovel(db,'g','s');await createNovel(db,'other','s');
 const id=await submitNovelProposal(db,'g','s','author','让系统发布隐藏成就');
 await assert.rejects(submitNovelProposal(db,'g','s','author','再提交另一个提案'),/window_unavailable/);
 await assert.rejects(queueNovelChapter(db,'g','s'),/unsettled/);
 assert.equal(await voteNovelProposal(db,'other','s',id,'v1',1),false);
 for(let i=0;i<5;i++)assert.equal(await voteNovelProposal(db,'g','s',id,'v'+i,1),true);
 await voteNovelProposal(db,'g','s',id,'v0',0);await voteNovelProposal(db,'g','s',id,'v0',1);
 await voteNovelProposal(db,'g','s',id,'v5',0);
 assert.equal((await listNovelProposals(db,'g','s',1))[0].yes_count,5);
 assert.equal(await closeNovelProposals(db,'g','s'),1);
 assert.equal((await listNovelProposals(db,'g','s',1))[0].status,'approved');
 assert.equal(await voteNovelProposal(db,'g','s',id,'v6',0),false);
 const j=await queueNovelChapter(db,'g','s');
 const brief=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(j.jobId).brief);
 assert.deepEqual(brief.approved_proposals,[{id,idea:'让系统发布隐藏成就'}]);
 await assert.rejects(submitNovelProposal(db,'g','s','another','此时不得加入新提案'),/window_unavailable/);
 assert.equal((await listNovelProposals(db,'other','s',1)).length,0);
});
test('five yes votes alone do not pass when support is below sixty percent',async()=>{
 const {db}=setup();await createNovel(db,'g','s');const id=await submitNovelProposal(db,'g','s','author','挑战隐藏关卡');
 for(let i=0;i<9;i++)await voteNovelProposal(db,'g','s',id,'v'+i,i<5?1:0);
 await closeNovelProposals(db,'g','s');assert.equal((await listNovelProposals(db,'g','s',1))[0].status,'rejected');
});
const G='123456789012345678',F='234567890123456789',T='345678901234567890',M='456789012345678901';
async function forumSetup(){
 const {db,sqlite}=setup();await createNovel(db,G,'soyo');const j=await queueNovelChapter(db,G,'soyo');const raw=make();complete(sqlite,j.jobId,raw);await approveNovelChapter(db,G,'soyo',j.jobId,raw);
 const env={CHAT_DB:db,BOT_TOKEN:'fake-token',COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_PUBLISH_ENABLED:'1',COMMUNITY_NOVEL_TEST_GUILD_ID:G,COMMUNITY_NOVEL_FORUM_ID:F};
 return {env,sqlite};
}
test('forum publishes approved prose once and blocks another guild or missing chapter',async()=>{
 const {env}=await forumSetup();let posts=0,prose=[];
 const fetcher=async(url,o)=>{assert.equal(o.headers.Authorization,'Bot fake-token');if(!o.method)return Response.json({id:F,guild_id:G,type:15});const data=JSON.parse(o.body);if(url.endsWith('/messages')){prose.push(data.content);return Response.json({id:M,channel_id:T});}posts++;assert.deepEqual(data.message.embeds,[]);assert.deepEqual(data.message.allowed_mentions,{parse:[]});return Response.json({id:T,parent_id:F,message:{id:M}});};
 await assert.rejects(publishNovelChapter(env,T,'soyo',1,fetcher),/disabled/);
 await assert.rejects(publishNovelChapter(env,G,'soyo',2,fetcher),/not_found/);
 const r=await publishNovelChapter(env,G,'soyo',1,fetcher);assert.equal(r.status,'published');assert.equal(r.thread_id,T);assert.equal(prose.join(''),JSON.parse(make()).body);
 assert.equal((await publishNovelChapter(env,G,'soyo',1,fetcher)).thread_id,T);assert.equal(posts,1);
});
test('uncertain forum write is locked and a verified rejection can be explicitly retried',async()=>{
 let {env}=await forumSetup();let posts=0;
 const fake=async(url,o)=>{if(!o.method)return Response.json({id:F,guild_id:G,type:15});posts++;throw Error('timeout');};
 assert.equal((await publishNovelChapter(env,G,'soyo',1,fake)).status,'unknown');assert.equal(await resetRejectedPublication(env,G,'soyo',1),false);
 assert.equal((await publishNovelChapter(env,G,'soyo',1,fake)).status,'unknown');assert.equal(posts,1);
 ({env}=await forumSetup());const rejected=async(url,o)=>!o.method?Response.json({id:F,guild_id:G,type:15}):new Response('',{status:403});
 assert.equal((await publishNovelChapter(env,G,'soyo',1,rejected)).status,'rejected');assert.equal(await resetRejectedPublication(env,G,'soyo',1),true);
});
test('forum validates channel type and required tag before any write; all chapters use compact title-only starters and original prose floors',async()=>{
 const {env}=await forumSetup();let calls=0;const fake=async()=>{calls++;return Response.json({id:F,guild_id:G,type:15,flags:16});};
 await assert.rejects(publishNovelChapter(env,G,'soyo',1,fake),/tag_required/);assert.equal(calls,1);
 const body='长'.repeat(7000);const payload=forumPayload({chapter_no:1,title:'测试',body});const msg=JSON.parse(payload.body).message;assert.equal(payload.headers['Content-Type'],'application/json');assert.ok(new TextEncoder().encode(payload.body).length<=FORUM_JSON_MAX_BYTES);assert.deepEqual(msg.embeds,[]);assert.deepEqual(msg.components,[]);assert.equal(payload.floors.join(''),body);assert.equal(msg.attachments,undefined);assert.equal(splitPublishedText(body).join(''),body);
 const cjk='甲'.repeat(4490),compact=forumPayload({chapter_no:1,title:'字节边界',body:cjk});assert.ok(cjk.length<5400);assert.ok(new TextEncoder().encode(cjk).length>FORUM_JSON_MAX_BYTES);assert.deepEqual(JSON.parse(compact.body).message.embeds,[]);assert.equal(compact.floors.join(''),cjk);assert.ok(new TextEncoder().encode(compact.body).length<=FORUM_JSON_MAX_BYTES);
});
test('community commands require separate enablement and a forum or its thread',()=>{
 const env={COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_PARTICIPATION_ENABLED:'1',COMMUNITY_NOVEL_TEST_GUILD_ID:G,COMMUNITY_NOVEL_FORUM_ID:F};
 const i={guild_id:G,channel_id:T,channel:{parent_id:F},member:{user:{id:M}}};
 assert.equal(canParticipateNovel(env,i),true);assert.equal(canParticipateNovel({...env,COMMUNITY_NOVEL_PARTICIPATION_ENABLED:'0'},i),false);
 assert.equal(canParticipateNovel(env,{...i,guild_id:T}),false);assert.equal(canParticipateNovel(env,{...i,channel:{parent_id:M}}),false);
});

const npc={alias:'小鱼',personality:'冷静、嘴硬、重视队友',voice:'短句，不讲大道理',role:'虚构的后勤分析员',comedy:true};
test('NPC profile requires the owner to confirm an exact revision and defaults to conservative boundaries',async()=>{
 const {db,sqlite}=setup();await createNovel(db,'g','s');await createNovel(db,'other','s');
 assert.throws(()=>normalizeNpc({...npc,alias:'ＳＯＹＯ'}),/invalid_npc_alias/);assert.throws(()=>normalizeNpc({...npc,alias:'苏幽璃'}),/invalid_npc_alias/);
 const p=await applyNpc(db,'g','s','u',npc);assert.equal(p.status,'pending');
 assert.equal(await confirmNpc(db,'g','s','other',p.revision),false);
 assert.equal(await confirmNpc(db,'other','s','u',p.revision),false);
 assert.equal((await readCastSnapshot(db,'g','s')).active.length,0);
 assert.equal(await confirmNpc(db,'g','s','u',p.revision),true);
 assert.equal(await confirmNpc(db,'g','s','u',p.revision),false);
 const j=await queueNovelChapter(db,'g','s');
 const b=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(j.jobId).brief);
 assert.equal(b.npc_profiles[0].alias,'小鱼');assert.deepEqual(b.npc_profiles[0].boundaries,{comedy:true,defeat:false,antagonist:false,exit:false});
 assert.equal(b.npc_profiles[0].user_id,undefined);
 assert.equal((await readCastSnapshot(db,'other','s')).active.length,0);
});
test('withdrawal blocks queued jobs and stale drafts, excludes aliases from the next request',async()=>{
 const {db,sqlite}=setup();await createNovel(db,'g','s');
 const p=await applyNpc(db,'g','s','u',npc);await confirmNpc(db,'g','s','u',p.revision);
 let j=await queueNovelChapter(db,'g','s');
 assert.equal(await withdrawNpc(db,'g','s','u'),true);assert.equal((await getNpc(db,'g','s','u')).profile,'');
 assert.equal((await readNovelDraft(db,'g','s')).status,'blocked');
 assert.equal(await rejectNovelDraft(db,'g','s',j.jobId),true);
 j=await queueNovelChapter(db,'g','s');
 const b=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(j.jobId).brief);
 assert.deepEqual(b.npc_profiles,[]);assert.deepEqual(b.excluded_aliases,['小鱼']);assert(!JSON.stringify(b).includes(npc.personality));
 complete(sqlite,j.jobId);
 const p2=await applyNpc(db,'g','s','u',npc);await confirmNpc(db,'g','s','u',p2.revision);
 await assert.rejects(approveNovelChapter(db,'g','s',j.jobId,make()),/cast_changed/);
 assert.equal((await listNovelChapters(db,'g','s')).length,0);
});
test('reward events are recorded only after approval and included in later context',async()=>{
 const {db,sqlite}=setup();await createNovel(db,'g','s');const j=await queueNovelChapter(db,'g','s');
 const raw=JSON.stringify({...JSON.parse(make()),reward_events:[{kind:'成就',name:'舍小群，为大业',detail:'本章获得隐藏成就'}]});
 complete(sqlite,j.jobId,raw);assert.deepEqual(await listNovelRewards(db,'g','s'),[]);
 await approveNovelChapter(db,'g','s',j.jobId,raw);
 assert.equal((await listNovelRewards(db,'g','s'))[0].name,'舍小群，为大业');
 const second=await queueNovelChapter(db,'g','s');
 const b=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(second.jobId).brief);
 assert.equal(b.recent_rewards[0].name,'舍小群，为大业');
 assert.throws(()=>parseChapter(JSON.stringify({...JSON.parse(raw),reward_events:[{kind:'bad',name:'x',detail:'y'}]})),/invalid_reward_kind/);
});
test('unpublished chapters are held after a cast authorization change',async()=>{
 const {env}=await forumSetup();const p=await applyNpc(env.CHAT_DB,G,'soyo','user',npc);await confirmNpc(env.CHAT_DB,G,'soyo','user',p.revision);
 let called=false;await assert.rejects(publishNovelChapter(env,G,'soyo',1,async()=>{called=true;throw Error('unexpected');}),/cast_changed/);assert.equal(called,false);
});

test('main poll only opens on a published latest chapter; tie blocks writing until a top choice is resolved',async()=>{
 const {env,sqlite}=await forumSetup(),db=env.CHAT_DB;
 await assert.rejects(queueNovelChapter(db,G,'soyo','',{maxChapter:1}),/daily_limit/);
 const mock=async(url,o)=>!o.method?Response.json({id:F,guild_id:G,type:15}):url.endsWith('/messages')?Response.json({id:M,channel_id:T}):Response.json({id:T,parent_id:F,message:{id:M}});
 // forumSetup has only approved the first chapter, not published it.
 await publishNovelChapter(env,G,'soyo',1,mock);
 const opened=await openBranchPoll(db,G,'soyo',1,1000);assert.equal(opened.created,true);
 assert.equal(await voteBranchPoll(db,T,'soyo',2,'v1',1),false);
 assert.equal(await voteBranchPoll(db,G,'soyo',2,'v1',1),true);
 await voteBranchPoll(db,G,'soyo',2,'v1',2);
 await voteBranchPoll(db,G,'soyo',2,'v2',1);
 assert.deepEqual((await readBranchPoll(db,G,'soyo',2)).counts,[1,1,0]);
 await assert.rejects(queueNovelChapter(db,G,'soyo'),/branch_unsettled/);
 assert.equal((await settleBranchPoll(db,G,'soyo',2,2000,6000)).status,'open');
 assert.equal((await settleBranchPoll(db,G,'soyo',2,10000)).status,'tie');
 assert.equal(await voteBranchPoll(db,G,'soyo',2,'v3',1),false);
 assert.equal(await resolveBranchTie(db,G,'soyo',2,3),false);
 assert.equal(await resolveBranchTie(db,G,'soyo',2,2),true);
 const j=await queueNovelChapter(db,G,'soyo');
 const brief=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(j.jobId).brief);
 assert.deepEqual(brief.main_branch_decision,{choice:2,idea:'研究隐藏奖励的来源'});
});
test('daily run queues only its fixed quota, waits for manual approvals, publishes in order, and opens next poll',async()=>{
 const {db,sqlite}=setup();await createNovel(db,G,'soyo');
 const env={CHAT_DB:db,BOT_TOKEN:'fake-token',GEMINI_WRITER_API_KEY:'key',GEMINI_WRITER_BASE_URL:'https://example.test',COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_DAILY_ENABLED:'1',COMMUNITY_NOVEL_PUBLISH_ENABLED:'1',COMMUNITY_NOVEL_AUTO_PUBLISH_ENABLED:'1',COMMUNITY_NOVEL_DAILY_CHAPTERS:'2',COMMUNITY_NOVEL_TEST_GUILD_ID:G,COMMUNITY_NOVEL_FORUM_ID:F};
 const cutoff=Date.UTC(2027,0,1,10),publish=Date.UTC(2027,0,1,12),posts=[];
 const fetcher=async(url,o)=>{if(!o.method)return Response.json({id:F,guild_id:G,type:15});if(url.endsWith('/messages'))return Response.json({id:M,channel_id:T});posts.push(JSON.parse(o.body));return Response.json({id:T,parent_id:F,message:{id:M}});};
 const tick=now=>runNovelDailyTick(env,{now,fetcher});
 assert.equal(dailySchedule(env,cutoff).day,'2027-01-01');
 assert.equal((await tick(cutoff-1)).status,'before_cutoff');
 const first=await tick(cutoff);assert.equal(first.status,'queued');
 assert.equal((await tick(cutoff+1000)).status,'awaiting_job');
 complete(sqlite,first.jobId,make(1));assert.equal((await tick(cutoff+2000)).status,'awaiting_review');
 await approveNovelChapter(db,G,'soyo',first.jobId,make(1));
 const second=await tick(cutoff+3000);assert.equal(second.chapter,2);
 complete(sqlite,second.jobId,make(2));await approveNovelChapter(db,G,'soyo',second.jobId,make(2));
 assert.equal((await tick(publish-1)).status,'awaiting_publish_time');assert.equal(posts.length,0);
 assert.equal((await runNovelDailyTick({...env,COMMUNITY_NOVEL_AUTO_PUBLISH_ENABLED:'0'},{now:publish,fetcher})).status,'awaiting_manual_publication');
 assert.equal((await tick(publish)).chapter,1);assert.equal((await tick(publish+1000)).chapter,2);
 assert.equal(posts.length,2);assert(!posts[0].message.content.includes('文末参与剧情投票'));assert.match(posts[1].message.content,/文末参与剧情投票/);assert.ok(posts.every(x=>!x.message.content.includes('明日剧情预告')&&x.message.embeds.length===0));
 assert.equal((await tick(publish+2000)).status,'completed');
 assert.equal(await readDailyStatus(db,G,'soyo'),null);
 assert.equal((await tick(publish+3000)).status,'day_already_completed');
 assert.equal((await readBranchPoll(db,G,'soyo',3)).status,'open');
 assert.deepEqual(posts[1].message.components,[]);
 const voteEnv={...env,COMMUNITY_NOVEL_PARTICIPATION_ENABLED:'1'},interaction={type:3,guild_id:G,channel_id:T,member:{user:{id:M}},message:{id:M},data:{custom_id:'novel-branch:3:3'}};
 assert.match((await handleNovelBranchButton(voteEnv,{...interaction,message:{id:F}})).data.content,/原始帖子/);
 assert.match((await handleNovelBranchButton(voteEnv,interaction)).data.content,/已选择 C/);
 assert.deepEqual((await readBranchPoll(db,G,'soyo',3)).counts,[0,0,1]);
 const next=await tick(cutoff+86400000);assert.equal(next.chapter,3);
 const brief=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(next.jobId).brief);
 assert.equal(brief.main_branch_decision.choice,3);
});
test('daily configuration fails closed and no-vote poll follows the original outline',async()=>{
 assert.throws(()=>dailySchedule({COMMUNITY_NOVEL_DAILY_CHAPTERS:'6'}),/invalid_daily_config/);
 assert.throws(()=>dailySchedule({COMMUNITY_NOVEL_DAILY_CUTOFF:'20:00',COMMUNITY_NOVEL_DAILY_PUBLISH_AT:'18:00'}),/invalid_daily_config/);
 const {env}=await forumSetup();const db=env.CHAT_DB;
 await publishNovelChapter(env,G,'soyo',1,async(url,o)=>!o.method?Response.json({id:F,guild_id:G,type:15}):url.endsWith('/messages')?Response.json({id:M,channel_id:T}):Response.json({id:T,parent_id:F,message:{id:M}}));
 await openBranchPoll(db,G,'soyo',1,1000);
 const p=await settleBranchPoll(db,G,'soyo',2,2000);
 assert.equal(p.status,'settled');assert.equal(p.winner,null);
});

const editorialChecks={continuity:true,characters:true,consent:true,decisions:true,prose:true,canon:true,preview:true};
const reviewPass=()=>JSON.stringify({verdict:'pass',checks:editorialChecks,issues:[],risk_flags:[]});
const reviewRevise=()=>JSON.stringify({verdict:'revise',checks:{...editorialChecks,prose:false},issues:['避免重复段落，增加完整情节推进。'],risk_flags:[]});
async function editorialSetup(){
 const {db,sqlite}=setup();await createNovel(db,G,'soyo');
 const env={CHAT_DB:db,COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_TEST_GUILD_ID:G,COMMUNITY_NOVEL_AUTO_REVIEW_ENABLED:'1',COMMUNITY_NOVEL_AUTO_APPROVE_ENABLED:'1',COMMUNITY_NOVEL_AUTO_REVISE_ENABLED:'1',GEMINI_WRITER_API_KEY:'fake-key',GEMINI_WRITER_BASE_URL:'https://example.test',GEMINI_NOVEL_REVIEW_MODEL:'review-model'};
 return {db,sqlite,env};
}
test('independent review uses a dedicated model, strict pass and explicit auto-approval',async()=>{
 const {db,sqlite,env}=await editorialSetup();const j=await queueNovelChapter(db,G,'soyo');complete(sqlite,j.jobId,make());
 assert.equal((await runEditorialTick(env,G,'soyo',j.jobId)).status,'review_queued');
 assert.equal((await runEditorialTick(env,G,'soyo',j.jobId)).status,'review_pending');
 const review=await readEditorialStatus(db,G,'soyo',j.jobId);
 assert.notEqual(review.reviewJobId,j.jobId);
 let request;
 await runWritingJob(env,async(url,o)=>{request=JSON.parse(o.body);return Response.json({choices:[{message:{content:reviewPass()},finish_reason:'stop'}]});});
 assert.equal(request.model,'review-model');assert.equal(request.temperature,0.2);assert.equal(request.max_tokens,8192);
 const brief=JSON.parse(request.messages[1].content);assert.equal(brief.purpose,REVIEW_PURPOSE);assert.equal(brief.candidate.body,JSON.parse(make()).body);
 assert.equal((await runEditorialTick({...env,COMMUNITY_NOVEL_AUTO_APPROVE_ENABLED:'0'},G,'soyo',j.jobId)).reason,'auto_approval_disabled');
 assert.deepEqual(await listNovelChapters(db,G,'soyo'),[]);
 assert.equal((await runEditorialTick(env,G,'soyo',j.jobId)).status,'auto_approved');
 assert.equal((await listNovelChapters(db,G,'soyo')).length,1);
 assert.equal((await runEditorialTick(env,G,'soyo',j.jobId)).status,'source_changed');
});
test('one automatic rewrite preserves locked facts and must pass a fresh review',async()=>{
 const {db,sqlite,env}=await editorialSetup();const j=await queueNovelChapter(db,G,'soyo');complete(sqlite,j.jobId,make());
 await runEditorialTick(env,G,'soyo',j.jobId);const first=await readEditorialStatus(db,G,'soyo',j.jobId);complete(sqlite,first.reviewJobId,reviewRevise());
 const rev=await runEditorialTick(env,G,'soyo',j.jobId);assert.equal(rev.status,'revision_queued');
 const context=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(rev.jobId).brief);
 assert.equal(context.target,1);assert.equal(context.editorial_revision.issues.length,1);assert.match(context.locked_facts.join(''),/SOYO/);
 assert.equal((await readNovelDraft(db,G,'soyo')).jobId,rev.jobId);
 complete(sqlite,rev.jobId,make());await runEditorialTick(env,G,'soyo',rev.jobId);
 const second=await readEditorialStatus(db,G,'soyo',rev.jobId);complete(sqlite,second.reviewJobId,reviewRevise());
 assert.equal((await runEditorialTick(env,G,'soyo',rev.jobId)).reason,'revision_limit');
 assert.equal((await listNovelChapters(db,G,'soyo')).length,0);
});
test('malformed review, risky NPC scenes and uncertain review results require a human',async()=>{
 assert.throws(()=>parseEditorialReview(JSON.stringify({verdict:'pass',checks:{...editorialChecks,consent:false},issues:[],risk_flags:[]})),/invalid_editorial_review/);
 const {db,sqlite,env}=await editorialSetup();
 const p=await applyNpc(db,G,'soyo','npc-user',npc);await confirmNpc(db,G,'soyo','npc-user',p.revision);
 const j=await queueNovelChapter(db,G,'soyo');complete(sqlite,j.jobId,make());await runEditorialTick(env,G,'soyo',j.jobId);
 const r=await readEditorialStatus(db,G,'soyo',j.jobId);complete(sqlite,r.reviewJobId,'','unknown');
 assert.equal((await runEditorialTick(env,G,'soyo',j.jobId)).status,'human_review');
 complete(sqlite,r.reviewJobId,reviewPass());
 assert.equal((await runEditorialTick(env,G,'soyo',j.jobId)).reason,'npc_consent_review');
 assert.equal((await listNovelChapters(db,G,'soyo')).length,0);
});
test('NPC consent withdrawal invalidates queued independent reviews; manual rejection cancels unsent review',async()=>{
 const {db,sqlite,env}=await editorialSetup();
 const p=await applyNpc(db,G,'soyo','npc-user',npc);await confirmNpc(db,G,'soyo','npc-user',p.revision);
 const j=await queueNovelChapter(db,G,'soyo');complete(sqlite,j.jobId,make());await runEditorialTick(env,G,'soyo',j.jobId);
 const r=await readEditorialStatus(db,G,'soyo',j.jobId);
 await withdrawNpc(db,G,'soyo','npc-user');
 assert.equal(sqlite.prepare('SELECT status FROM ai_writing_jobs WHERE id=?').get(r.reviewJobId).status,'blocked');
 assert.equal((await runEditorialTick(env,G,'soyo',j.jobId)).reason,'novel_cast_changed');
 await rejectNovelDraft(db,G,'soyo',j.jobId);const next=await queueNovelChapter(db,G,'soyo');complete(sqlite,next.jobId,make());
 await runEditorialTick(env,G,'soyo',next.jobId);const r2=await readEditorialStatus(db,G,'soyo',next.jobId);
 await rejectNovelDraft(db,G,'soyo',next.jobId);
 assert.equal(sqlite.prepare('SELECT status FROM ai_writing_jobs WHERE id=?').get(r2.reviewJobId).status,'blocked');
});

test('historical retrieval finds old relevant chapters and rewards, excludes other guilds and withdrawn aliases',async()=>{
 const {db,sqlite}=setup();await createNovel(db,G,'soyo');await createNovel(db,T,'soyo');
 const chapter=sqlite.prepare('INSERT INTO community_novel_chapters(guild_id,novel_id,chapter_no,job_id,title,body,canon,preview,created_at) VALUES(?,?,?,?,?,?,?,?,?)');
 const reward=sqlite.prepare('INSERT INTO community_novel_rewards(guild_id,novel_id,chapter_no,event_no,kind,name,detail) VALUES(?,?,?,?,?,?,?)');
 const state=JSON.stringify(JSON.parse(make()).canon);
 for(let i=1;i<=50;i++){chapter.run(G,'soyo',i,'hist-'+i,i===1?'Obsidian 隐藏成就':'普通章节','正文 '+(i===1?'Obsidian 线索':'其他剧情'),state,'预告',i);reward.run(G,'soyo',i,1,'成就',i===1?'Obsidian':'普通奖励','奖励内容');}
 chapter.run(T,'soyo',1,'other-hist','Obsidian 外服秘密','外服秘密',state,'预告',1);
 chapter.run(G,'soyo',51,'excluded-hist','Obsidian 小鱼','小鱼 退出角色',state,'预告',51);
 reward.run(G,'soyo',51,1,'成就','Obsidian 小鱼','退出角色奖励');
 const result=await retrieveNovelMemory(db,G,'soyo',{beforeChapter:52,inputs:['Obsidian'],excluded:['小鱼']});
 assert.equal(result.chapters[0].chapter,1);assert.equal(result.rewards[0].chapter_no,1);assert(result.chapters.length<=4);assert(result.rewards.length<=8);
 assert(!JSON.stringify(result).includes('小鱼'));assert(!JSON.stringify(result).includes('外服秘密'));
 assert.deepEqual(memoryTerms(['Obsidian Obsidian']),['Obsidian']);
});
function plannedRaw(start=0,target=2){return JSON.stringify({arc:'逐步揭晓系统的来源',chapters:Array.from({length:target-start},(_,i)=>({chapter:start+i+1,goal:'推进第'+(start+i+1)+'章的任务',beats:['铺垫新的线索','通过实际行动推进冲突'],hook:'奖励暂未揭晓'}))});}
test('daily planner creates one independent job, then injects the matching chapter outline without committing fiction',async()=>{
 const {db,sqlite,env:base}=await editorialSetup();
 const env={...base,COMMUNITY_NOVEL_DAILY_ENABLED:'1',COMMUNITY_NOVEL_DAILY_PLAN_ENABLED:'1',COMMUNITY_NOVEL_DAILY_CHAPTERS:'2',COMMUNITY_NOVEL_AUTO_REVIEW_ENABLED:'0',GEMINI_NOVEL_PLAN_MODEL:'plan-model'};
 const now=Date.UTC(2027,0,1,10),tick=()=>runNovelDailyTick(env,{now});
 const p=await tick();assert.equal(p.status,'plan_queued');
 assert.equal((await tick()).status,'plan_pending');assert.equal(await readNovelDraft(db,G,'soyo'),null);
 let request;await runWritingJob(env,async(url,o)=>{request=JSON.parse(o.body);return Response.json({choices:[{message:{content:plannedRaw()},finish_reason:'stop'}]});});
 assert.equal(request.model,'plan-model');assert.equal(JSON.parse(request.messages[1].content).purpose,PLAN_PURPOSE);assert.equal(JSON.parse(request.messages[1].content).game_reference.version,DELTA_FORCE_KB_VERSION);
 assert.equal(JSON.parse(request.messages[1].content).writing_skill.version,SOYO_WRITING_SKILL.version);assert.equal(JSON.parse(request.messages[1].content).audience_context.identity,SOYO_IDENTITY_FACT);assert.match(request.messages[0].content,/苏幽璃/);
 assert(JSON.parse(request.messages[1].content).game_reference.facts.length>=2);
 assert.equal((await readDailyPlan(db,G,'soyo','2027-01-01')).plan.chapters.length,2);
 assert.deepEqual(await listNovelChapters(db,G,'soyo'),[]);
 const first=await tick();assert.equal(first.status,'queued');
 const b=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(first.jobId).brief);
 assert.equal(b.daily_plan.chapter,1);assert.equal(b.daily_plan.arc,'逐步揭晓系统的来源');
 complete(sqlite,first.jobId,make(1));await approveNovelChapter(db,G,'soyo',first.jobId,make(1));
 const second=await tick();assert.equal(second.chapter,2);
 const b2=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(second.jobId).brief);
 assert.equal(b2.daily_plan.chapter,2);assert.equal(b2.historical_memory.chapters[0].chapter,1);
 assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM community_novel_daily_plans').get().n,1);
});
test('malformed or revoked planning output cannot start scheduled writing',async()=>{
 assert.throws(()=>parseDailyPlan(plannedRaw(0,2),0,3),/invalid_daily_plan/);
 const {db,sqlite,env:base}=await editorialSetup();
 const env={...base,COMMUNITY_NOVEL_DAILY_ENABLED:'1',COMMUNITY_NOVEL_DAILY_PLAN_ENABLED:'1',COMMUNITY_NOVEL_DAILY_CHAPTERS:'2'};
 const p=await applyNpc(db,G,'soyo','npc-user',npc);await confirmNpc(db,G,'soyo','npc-user',p.revision);
 const now=Date.UTC(2027,0,1,10),tick=()=>runNovelDailyTick(env,{now});
 const job=await tick();complete(sqlite,job.jobId,'{}');
 assert.equal((await tick()).reason,'invalid_daily_plan');
 complete(sqlite,job.jobId,plannedRaw());await withdrawNpc(db,G,'soyo','npc-user');
 assert.equal((await tick()).reason,'novel_cast_changed');assert.equal(await readNovelDraft(db,G,'soyo'),null);
});

test('reader lobby and legacy directory show published chapters only, never unpublished titles or rewards',async()=>{
 const {db,sqlite,env:base}=await editorialSetup();const env={...base,COMMUNITY_NOVEL_FORUM_ID:F,COMMUNITY_NOVEL_PARTICIPATION_ENABLED:'1',DEVELOPER_DISCORD_USER_ID:M};
 const reader={guild_id:G,channel_id:F,member:{user:{id:T}}};
 const first=await queueNovelChapter(db,G,'soyo');const raw=JSON.stringify({...JSON.parse(make(1)),title:'公开第一章',reward_events:[{kind:'成就',name:'公开奖励',detail:'已公开'}]});complete(sqlite,first.jobId,raw);await approveNovelChapter(db,G,'soyo',first.jobId,raw);
 const second=await queueNovelChapter(db,G,'soyo');const raw2=JSON.stringify({...JSON.parse(make(2)),title:'绝密下一章',reward_events:[{kind:'成就',name:'未公开奖励',detail:'不可剧透'}]});complete(sqlite,second.jobId,raw2);await approveNovelChapter(db,G,'soyo',second.jobId,raw2);
 await initPublicationSchema(db);sqlite.prepare("INSERT INTO community_novel_publications(guild_id,novel_id,chapter_no,forum_id,status,thread_id,message_id,updated_at) VALUES(?, 'soyo',1,?,'published',?,?,0)").run(G,F,T,M);
 assert.equal((await readerChapters(env,G)).total,1);assert.equal((await readerRewards(env,G)).total,1);
 const home=await renderNovelPanel(env,reader);assert.match(home.content,/公开第一章/);assert(!JSON.stringify(home).includes('绝密下一章'));assert(!JSON.stringify(home).includes('编辑控制台'));
 const rewards=await renderNovelPanel(env,reader,'rewards','1');assert.match(rewards.content,/公开奖励/);assert(!rewards.content.includes('未公开奖励'));
 const cmd=await handleNovelCommand(env,{...reader,data:{options:[{name:'小说',options:[{name:'目录'}]}]}});assert(!cmd.data.content.includes('绝密下一章'));
});
test('panel actions enforce owner, guild, editor permissions and participation before opening forms',async()=>{
 const {db,env:base}=await editorialSetup();const env={...base,COMMUNITY_NOVEL_FORUM_ID:F,COMMUNITY_NOVEL_PARTICIPATION_ENABLED:'1',DEVELOPER_DISCORD_USER_ID:M};
 const reader={type:3,guild_id:G,channel_id:F,member:{user:{id:T}},data:{custom_id:'novel-panel:'+T+':community:0'}};
 assert.equal(isNovelPanelInteraction(reader),true);
 assert.match((await handleNovelPanelInteraction(env,reader)).content,/共创中心/);
 assert.match((await handleNovelPanelInteraction(env,{...reader,data:{custom_id:'novel-panel:'+T+':editor:0'}})).content,/权限|未开放/);
 assert.match((await handleNovelPanelInteraction(env,{...reader,data:{custom_id:'novel-panel:'+M+':editor:0'}})).content,/不属于你/);
 const form={...reader,data:{custom_id:'novel-panel:'+T+':proposal_form:1'}};
 assert.equal(novelPanelModalResponse(env,form).type,9);
 assert.equal(novelPanelModalResponse({...env,COMMUNITY_NOVEL_PARTICIPATION_ENABLED:'0'},form),null);
 assert.equal(novelPanelModalResponse(env,{...form,guild_id:T}),null);
 const submit={...reader,type:5,data:{custom_id:'novel-panel:'+T+':proposal_submit:1',components:[{components:[{type:4,custom_id:'idea',value:'调查系统奖励的来历'}]}]}};
 assert.match((await handleNovelPanelInteraction(env,submit)).content,/提案已提交/);
 const list=await renderNovelPanel(env,reader,'proposals');assert.match(list.content,/调查系统奖励的来历/);
 const chosen=list.components[0].components[0].options[0].value;
 const ballot=await handleNovelPanelInteraction(env,{...reader,data:{custom_id:'novel-panel:'+T+':proposal_vote:'+chosen+'_1'}});
 assert.match(ballot.content,/赞成 1/);
});
test('NPC panel uses five-field modal, conservative default permissions and revision-bound confirmation',async()=>{
 const {db,env:base}=await editorialSetup();const env={...base,COMMUNITY_NOVEL_FORUM_ID:F,COMMUNITY_NOVEL_PARTICIPATION_ENABLED:'1',DEVELOPER_DISCORD_USER_ID:M};
 const reader={type:3,guild_id:G,channel_id:F,member:{user:{id:T}},data:{custom_id:'novel-panel:'+T+':npc_form:0'}};
 const form=novelPanelModalResponse(env,reader);assert.equal(form.data.components.length,5);
 const submit={...reader,type:5,data:{custom_id:'novel-panel:'+T+':npc_submit:0',components:Object.entries({alias:'虚构小鱼',personality:'冷静',voice:'短句',role:'情报员',permissions:''}).map(([custom_id,value])=>({components:[{type:4,custom_id,value}]}))}};
 const result=await handleNovelPanelInteraction(env,submit);assert.match(result.content,/待本人确认/);
 const pending=await getNpc(db,G,'soyo',T);assert.equal(pending.status,'pending');assert.deepEqual(JSON.parse(pending.profile).boundaries,{comedy:false,defeat:false,antagonist:false,exit:false});
 const confirm={...reader,data:{custom_id:'novel-panel:'+T+':npc_confirm:'+pending.revision}};
 assert.match((await handleNovelPanelInteraction(env,confirm)).content,/已确认/);assert.equal((await getNpc(db,G,'soyo',T)).status,'active');
});

test('SOYO writing skill is shared by all stages with role-specific guidance',()=>{
 const stages=['writer','planner','reviewer'].map(writingSkill);
 assert(stages.every(s=>s.version===SOYO_WRITING_SKILL.version));
 assert.equal(new Set(stages.map(s=>s.stage_guidance)).size,3);
 assert(stages[0].principles.some(s=>s.includes('系统奖励有多丰厚')));
 assert.throws(()=>writingSkill('unknown'),/invalid_writing_skill_stage/);
});
test('game reference uses the sourced Chinese-first corpus and hard context budget',()=>{
 const result=deltaReference(['零号大坝','航天基地','撤离点']);
 assert.equal(result.version,DELTA_FORCE_KB_VERSION);assert.equal(DELTA_REFERENCE_VERSION,DELTA_FORCE_KB_VERSION);
 assert(result.facts.some(f=>f.id==='map-dam'));assert(result.facts.some(f=>f.id==='map-space'));
 assert(result.facts.some(f=>f.id==='operation-extract'));assert(result.facts.length<=12);
 assert(JSON.stringify(result).length<=2400);assert.match(result.scope,/国服中文写作优先/);
 for(const f of result.facts)assert(lookupDeltaForceFact(f.id).source_ids.every(id=>deltaForceSource(id)?.url.startsWith('https://')));
 const precise=deltaReference(['赛伊德','深蓝']);
 assert(precise.facts.some(f=>f.id==='boss-saeed'));assert(precise.facts.some(f=>f.id==='op-shield'));
 const core=deltaReference([]);assert(core.facts.some(f=>f.id==='mode-operations'));assert(core.facts.some(f=>f.id==='mode-warfare'));
});
test('chapter and independent reviewer share skill context, reviewer retrieves newly introduced game entities',async()=>{
 const {db,sqlite,env}=await editorialSetup();
 const j=await queueNovelChapter(db,G,'soyo','前往零号大坝');
 const b=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(j.jobId).brief);
 assert.equal(b.writing_skill.version,SOYO_WRITING_SKILL.version);
 assert(b.game_reference.facts.some(f=>f.id==='map-dam'));assert.equal(b.game_reference.version,DELTA_FORCE_KB_VERSION);
 const raw=JSON.stringify({...JSON.parse(make()),title:'航天基地的谜团'});
 complete(sqlite,j.jobId,raw);await runEditorialTick(env,G,'soyo',j.jobId);
 const r=await readEditorialStatus(db,G,'soyo',j.jobId);
 const review=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(r.reviewJobId).brief);
 assert.equal(review.source_context.writing_skill.version,SOYO_WRITING_SKILL.version);
 assert(review.game_reference.facts.some(f=>f.id==='map-space'));assert.equal(review.game_reference.version,DELTA_FORCE_KB_VERSION);assert.match(review.review_guidance,/爽点铺垫/);
});


test('shared game reference fits the exact remaining budget without dropping consent or locked decisions',()=>{
 const payload={locked_facts:['固定事实'],npc_profiles:[{alias:'虚构群友',boundaries:{defeat:false}}],approved_proposals:[{id:'p-test',idea:'调查零号大坝'}],game_reference:deltaReference(['零号大坝','赛伊德','深蓝'])};
 const full=JSON.stringify(payload).length,limit=full-300;
 const fit=fitGameReference(payload,['零号大坝','赛伊德','深蓝'],limit);
 assert(fit);assert(JSON.stringify(fit).length<=limit);
 assert.deepEqual(fit.locked_facts,payload.locked_facts);assert.deepEqual(fit.npc_profiles,payload.npc_profiles);assert.deepEqual(fit.approved_proposals,payload.approved_proposals);
 assert.deepEqual(fit.game_reference.rules,payload.game_reference.rules);
 assert(fit.game_reference.facts.length<payload.game_reference.facts.length);
 assert.equal(fitGameReference(payload,[],100),null);
 assert.equal(JSON.stringify(payload).length,full);
});

test('managed forum tags preserve existing tag ids and refuse capacity or moderated conflicts',()=>{
 const old={id:'111111111111111111',name:'已有标签',moderated:true,emoji_id:null,emoji_name:'🌟'};
 const m=mergeForumTags([old]);assert.deepEqual(m.available[0],old);assert.equal(m.missing.length,6);
 assert.throws(()=>mergeForumTags([{...old,name:'小说大厅'}]),/moderated/);
 assert.throws(()=>mergeForumTags(Array.from({length:20},(_,i)=>({...old,id:String(100000000000000000n+BigInt(i)),name:'其他'+i}))),/capacity/);
});
async function managedSetup(){
 const {db,sqlite,env:base}=await editorialSetup();
 const env={...base,BOT_TOKEN:'fake',COMMUNITY_NOVEL_FORUM_ID:F,COMMUNITY_NOVEL_FORUM_MANAGEMENT_ENABLED:'1',COMMUNITY_NOVEL_PARTICIPATION_ENABLED:'1',DEVELOPER_DISCORD_USER_ID:M};
 const forum={id:F,guild_id:G,type:15,available_tags:[{id:'111111111111111111',name:'旧标签',moderated:false,emoji_name:'🌟'}]};
 const threads=new Map(),sent=[],edits=[];let reject=false,unknown=false,foreignPin=false;
 const fetcher=async(url,o)=>{
  const path=url.replace('https://discord.com/api/v10',''),method=o.method||'GET',body=o.body?JSON.parse(o.body):null;
  if(path==='/channels/'+F&&method==='GET')return Response.json(forum);
  if(path==='/channels/'+F&&method==='PATCH'){
   forum.available_tags=body.available_tags.map((t,i)=>({...t,id:t.id||String(200000000000000000n+BigInt(i))}));return Response.json(forum);
  }
  if(path==='/channels/'+F+'/threads'&&method==='POST'){
   sent.push(body);if(unknown)throw Error('timeout');if(reject)return new Response('',{status:403});
   const id=String(300000000000000000n+BigInt(sent.length)),t={id,parent_id:F,guild_id:G,flags:0,thread_metadata:{archived:false,locked:false},message:{id:String(400000000000000000n+BigInt(sent.length))}};
   threads.set(id,t);return Response.json(t);
  }
  if(path==='/guilds/'+G+'/threads/active')return Response.json({threads:[...threads.values(),...(foreignPin?[{id:T,parent_id:F,flags:2}]:[])]});
  const m=/^\/channels\/(\d+)(?:\/messages\/(\d+))?$/.exec(path),t=m&&threads.get(m[1]);
  if(t&&m[2]&&method==='PATCH'){edits.push({thread:t.id,body});return Response.json({id:m[2]});}
  if(t&&method==='GET')return Response.json(t);
  if(t&&method==='PATCH'){Object.assign(t,body);return Response.json(t);}
  throw Error('unexpected '+method+' '+path);
 };
 return {env,db,sqlite,forum,threads,sent,edits,fetcher,setReject:v=>reject=v,setUnknown:v=>unknown=v,setForeignPin:v=>foreignPin=v};
}
test('forum initialization is explicit and idempotent, preserves existing pin, and updates registered posts only',async()=>{
 const s=await managedSetup(),{env,forum,sent,edits,fetcher}=s;
 const tick=()=>runManagedForumTick(env,{fetcher});
 assert.equal((await tick()).status,'inactive_or_busy');assert.equal(sent.length,0);
 await setManagedForum(env,G,true);assert.equal((await tick()).status,'tags_updated');assert.equal(forum.available_tags.length,7);
 s.setForeignPin(true);
 for(const slot of ['home','cast','proposals','rewards']){
  const created=await tick();assert.equal(created.slot,slot);assert.equal(created.status,'published');
 }
 for(let i=0;i<8;i++)await tick();
 const state=await readManagedForum(env,G);assert.equal(state.posts.length,4);assert.equal(sent.length,4);
 assert.equal((await tick()).status,'pin_preserved');assert(edits.length>0);
 assert.equal(state.posts.find(p=>p.slot==='home').status,'published');
 assert.equal(forum.available_tags[0].name,'旧标签');
 s.setForeignPin(false);assert.equal((await tick()).status,'pinned');
 await setManagedForum(env,G,true);assert.equal((await tick()).status,'up_to_date');assert.equal(sent.length,4);
 await setManagedForum(env,G,false);assert.equal((await tick()).status,'inactive_or_busy');
});
test('unknown forum create never repeats; explicit rejection can be reset',async()=>{
 const s=await managedSetup(),{env,fetcher,sent}=s;const tick=()=>runManagedForumTick(env,{fetcher});
 await setManagedForum(env,G,true);await tick();
 s.setUnknown(true);assert.equal((await tick()).status,'unknown');s.setUnknown(false);
 assert.equal(await resetManagedForumRejected(env,G),0);
 s.setReject(true);assert.equal((await tick()).status,'rejected');s.setReject(false);
 assert.equal(await resetManagedForumRejected(env,G),1);
 for(let i=0;i<10;i++)await tick();
 const state=await readManagedForum(env,G);assert.equal(state.posts.find(p=>p.slot==='home').status,'unknown');
 assert.equal(sent.filter(p=>p.name.includes('连载总目录')).length,1);
 assert.equal(state.posts.filter(p=>p.status==='published').length,3);
});
test('daily poll stays in the chapter footer; no standalone poll is created, and an existing legacy post becomes a redirect without losing votes',async()=>{
 const s=await managedSetup(),{env,db,sqlite,fetcher,sent,threads,edits}=s;
 const j=await queueNovelChapter(db,G,'soyo');complete(sqlite,j.jobId,make());await approveNovelChapter(db,G,'soyo',j.jobId,make());
 await initPublicationSchema(db);sqlite.prepare("INSERT INTO community_novel_publications(guild_id,novel_id,chapter_no,forum_id,status,thread_id,message_id,updated_at) VALUES(?, 'soyo',1,?,'published',?,?,0)").run(G,F,T,M);
 await openBranchPoll(db,G,'soyo',1,1000);await setManagedForum(env,G,true);
 for(let i=0;i<14;i++)await runManagedForumTick(env,{fetcher});
 assert.equal(sent.length,4);assert(!(await readManagedForum(env,G)).posts.some(x=>x.slot.startsWith('poll-')));
 // Simulate the real continuation of a previously registered legacy poll.
 const oldThread='600000000000000001',oldMessage='600000000000000002',footer='600000000000000003';
 threads.set(oldThread,{id:oldThread,parent_id:F,guild_id:G,flags:0,thread_metadata:{archived:false,locked:false},message:{id:oldMessage}});
 sqlite.prepare("INSERT INTO community_novel_forum_posts(guild_id,forum_id,slot,status,thread_id,message_id,rendered,updated_at) VALUES(?,?,'poll-2','published',?,?,'legacy',0)").run(G,F,oldThread,oldMessage);
 const i={type:3,guild_id:G,channel_id:oldThread,message:{id:oldMessage},member:{user:{id:T}},data:{custom_id:'novel-public:vote-2-2'}};
 assert.match((await handleNovelPublicInteraction(env,{...i,message:{id:F}})).content,/无效/);
 assert.match((await handleNovelPublicInteraction(env,i)).content,/已记录/);assert.deepEqual((await readBranchPoll(db,G,'soyo',2)).counts,[0,1,0]);
 await readNovelNextLink(db,G,'soyo',1);
 sqlite.prepare("INSERT INTO community_novel_next_links(guild_id,novel_id,chapter_no,forum_id,thread_id,starter_id,status,message_id,attempts,updated_at) VALUES(?,?,?,?,?,?,'created',?,1,0)").run(G,'soyo',1,F,T,M,footer);
 sqlite.prepare("INSERT INTO community_novel_layout_receipts(guild_id,novel_id,chapter_no,thread_id,starter_id,footer_id,updated_at) VALUES(?,?,?,?,?,?,0)").run(G,'soyo',1,T,M,footer);
 for(let i=0;i<10;i++)await runManagedForumTick(env,{fetcher});
 assert.equal(sent.length,4);
 const legacy=(await readManagedForum(env,G)).posts.find(x=>x.slot==='poll-2');assert.equal(legacy.thread_id,oldThread);assert.match(legacy.rendered,/投票入口已迁移/);assert.match(legacy.rendered,new RegExp(footer));assert(!legacy.rendered.includes('novel-public:vote-2-'));
 const home=await managedForumPayload(env,G,'home');assert.ok(home.components.flatMap(r=>r.components).some(c=>c.label==='文末投票'&&c.url.endsWith('/'+T+'/'+footer)));assert(!JSON.stringify(home).includes(oldThread));
 assert.match((await handleNovelBranchButton(env,{type:3,guild_id:G,channel_id:T,message:{id:footer},member:{user:{id:T}},data:{custom_id:'novel-branch:2:1'}})).data.content,/已选择 A/);
 assert.deepEqual((await readBranchPoll(db,G,'soyo',2)).counts,[1,0,0]);
 await settleBranchPoll(db,G,'soyo',2,2000);
 const closed=await managedForumPayload(env,G,'poll-2');assert.match(closed.content,/已结算/);assert(!JSON.stringify(closed.components).includes('vote-2-'));
});


test('locked registered forum lobby does not starve other independent posts and recovers after unlock',async()=>{
 const s=await managedSetup(),{env,threads,fetcher,sent}=s;let now=1000;
 const tick=()=>runManagedForumTick(env,{fetcher,now});
 await setManagedForum(env,G,true);await tick();await tick();
 let home=(await readManagedForum(env,G)).posts.find(p=>p.slot==='home');
 threads.get(home.thread_id).thread_metadata.locked=true;
 for(let i=0;i<10;i++)await tick();
 let posts=(await readManagedForum(env,G)).posts;
 assert.equal(posts.filter(p=>p.status==='published').length,4);
 assert.equal(posts.find(p=>p.slot==='home').error,'thread_locked');
 assert.equal(sent.length,4);
 threads.get(home.thread_id).thread_metadata.locked=false;now+=300001;
 for(let i=0;i<6;i++)await tick();
 posts=(await readManagedForum(env,G)).posts;home=posts.find(p=>p.slot==='home');
 assert.equal(home.error,null);assert.equal(sent.length,4);
 assert.match(home.rendered,/群友参演登记处/);assert.match(home.rendered,/群友提案委员会/);
});
test('monitor: stale chapter confirmations cannot mutate next chapter',async()=>{
 const {db,sqlite,env:base}=await editorialSetup();const env={...base,COMMUNITY_NOVEL_FORUM_ID:F,COMMUNITY_NOVEL_PARTICIPATION_ENABLED:'1',DEVELOPER_DISCORD_USER_ID:M};
 const editor={type:3,guild_id:G,channel_id:F,member:{user:{id:M}}};
 const generate=await renderNovelPanel(env,editor,'generate'),settle=await renderNovelPanel(env,editor,'settle');
 const genId=generate.components[0].components[0].custom_id,settleId=settle.components[0].components[0].custom_id;
 const first=await queueNovelChapter(db,G,'soyo');complete(sqlite,first.jobId,make(1));await approveNovelChapter(db,G,'soyo',first.jobId,make(1));
 assert.match((await handleNovelPanelInteraction(env,{...editor,data:{custom_id:genId}})).content,/章节已经变化/);
 assert.equal(await readNovelDraft(db,G,'soyo'),null);
 assert.match((await handleNovelPanelInteraction(env,{...editor,data:{custom_id:settleId}})).content,/章节已经变化/);
 assert.ok(await submitNovelProposal(db,G,'soyo',T,'新一轮依然可以提交提案'));
});
test('monitor: an old proposal modal cannot submit into next chapter',async()=>{
 const {db,sqlite,env:base}=await editorialSetup();const env={...base,COMMUNITY_NOVEL_FORUM_ID:F,COMMUNITY_NOVEL_PARTICIPATION_ENABLED:'1',DEVELOPER_DISCORD_USER_ID:M};
 const reader={type:3,guild_id:G,channel_id:F,member:{user:{id:T}}};
 const community=await renderNovelPanel(env,reader,'community');const formButton=community.components.flatMap(r=>r.components).find(b=>b.label==='提交提案');
 const form=await novelPanelModalResponse(env,{...reader,data:{custom_id:formButton.custom_id}});
 const first=await queueNovelChapter(db,G,'soyo');complete(sqlite,first.jobId,make(1));await approveNovelChapter(db,G,'soyo',first.jobId,make(1));
 await handleNovelPanelInteraction(env,{...reader,type:5,data:{custom_id:form.data.custom_id,components:[{components:[{type:4,custom_id:'idea',value:'这是旧章节的提案内容'}]}]}});
 assert.equal((await listNovelProposals(db,G,'soyo',2)).length,0);
 await assert.rejects(submitNovelProposal(db,G,'soyo',T,'旧章节的并发提交',1),/novel_proposal_window_unavailable/);
 assert.ok(await submitNovelProposal(db,G,'soyo',T,'新章节的有效提案',2));
});

test('closed empty proposal window is clearly labelled and disables both submission entries',async()=>{
 const {db,env:base}=await editorialSetup();const env={...base,COMMUNITY_NOVEL_FORUM_ID:F,COMMUNITY_NOVEL_PARTICIPATION_ENABLED:'1',DEVELOPER_DISCORD_USER_ID:M};
 const reader={type:3,guild_id:G,channel_id:F,member:{user:{id:T}}};
 await closeNovelProposals(db,G,'soyo');
 for(const action of ['community','proposals']){
  const panel=await renderNovelPanel(env,reader,action);
  assert.match(panel.content,/提案已截止/);
  assert.equal(panel.components.flatMap(r=>r.components).find(b=>b.label==='提交提案').disabled,true);
 }
 const submit=await handleNovelPanelInteraction(env,{...reader,type:5,data:{custom_id:'novel-panel:'+T+':proposal_submit:1',components:[{components:[{type:4,custom_id:'idea',value:'过期提案不得写入'}]}]}});
 assert.match(submit.content,/提案已截止/);
 assert.equal((await listNovelProposals(db,G,'soyo',1)).length,0);
});

test('publish panel separates ready, published, rejected and unknown statuses and offers only matching actions',async()=>{
 const {db,sqlite,env:base}=await editorialSetup();
 const env={...base,COMMUNITY_NOVEL_FORUM_ID:F,COMMUNITY_NOVEL_PUBLISH_ENABLED:'1',BOT_TOKEN:'fake-token',DEVELOPER_DISCORD_USER_ID:M};
 const editor={type:3,guild_id:G,channel_id:F,member:{user:{id:M}}};
 for(let i=1;i<=4;i++){const j=await queueNovelChapter(db,G,'soyo');complete(sqlite,j.jobId,make(i));await approveNovelChapter(db,G,'soyo',j.jobId,make(i));}
 await initPublicationSchema(db);
 const insert=sqlite.prepare('INSERT INTO community_novel_publications(guild_id,novel_id,chapter_no,forum_id,status,thread_id,message_id,updated_at) VALUES(?,?,?,?,?,?,?,0)');
 insert.run(G,'soyo',1,F,'published',T,M);
 insert.run(G,'soyo',2,F,'rejected',null,null);
 insert.run(G,'soyo',3,F,'unknown',null,null);
 const list=await renderNovelPanel(env,editor,'publish_list');assert.match(list.content,/第 1 章.*已发布/);assert.match(list.content,/第 2 章.*明确失败/);assert.match(list.content,/第 3 章.*结果未知/);assert.match(list.content,/第 4 章.*待发布/);
 for(const [chapter,want,not] of [[1,'阅读已发布章节',['确认发布','解除明确失败锁']],[2,'解除明确失败锁',['确认发布']],[3,'刷新状态',['确认发布','解除明确失败锁']],[4,'确认发布',['解除明确失败锁']]]){
  const panel=await renderNovelPanel(env,editor,'publish',String(chapter));const labels=panel.components.flatMap(r=>r.components).map(c=>c.label);assert(labels.includes(want));for(const bad of not)assert(!labels.includes(bad));
 }
});

test('NPC self-service navigation remains usable when participation closes or the member leaves the forum',async()=>{
 const {db}=setup();await createNovel(db,G,'soyo');
 const env={CHAT_DB:db,COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_TEST_GUILD_ID:G,COMMUNITY_NOVEL_FORUM_ID:F,COMMUNITY_NOVEL_PARTICIPATION_ENABLED:'1',DEVELOPER_DISCORD_USER_ID:M};
 const reader={type:3,guild_id:G,channel_id:F,member:{user:{id:T}}};
 const pending=await applyNpc(db,G,'soyo',T,npc);assert.equal(await confirmNpc(db,G,'soyo',T,pending.revision),true);
 const find=(panel,label)=>panel.components.flatMap(r=>r.components).find(b=>b.label===label);
 const click=(e,i,b)=>{assert.ok(b);return handleNovelPanelInteraction(e,{...i,data:{custom_id:b.custom_id}});};
 const card=await renderNovelPanel(env,reader,'card');
 const back=find(card,'返回共创')||find(card,'返回');assert.match((await click(env,reader,back)).content,/共创中心/);
 const closed={...env,COMMUNITY_NOVEL_PARTICIPATION_ENABLED:'0'};
 for(const [e,i] of [[closed,reader],[env,{...reader,channel_id:M}]]){
  const self=await renderNovelPanel(e,i,'card');
  assert.match(self.content,/当前只能管理自己的角色/);
  assert.ok(!find(self,'返回共创'));assert.ok(!find(self,'修订人物卡'));
  assert.match((await click(e,i,find(self,'刷新角色'))).content,/我的角色/);
  assert.match((await click(e,i,back)).content,/我的角色/);
  const confirm=await click(e,i,find(self,'退出参演'));
  assert.match((await click(e,i,find(confirm,'取消'))).content,/我的角色/);
  assert.equal((await getNpc(db,G,'soyo',T)).status,'active');
 }
 const self=await renderNovelPanel(closed,reader,'card');
 const confirm=await click(closed,reader,find(self,'退出参演'));
 const result=await click(closed,reader,find(confirm,'确认'));
 assert.match(result.content,/已撤回授权/);
 const after=await click(closed,reader,find(result,'返回'));
 assert.match(after.content,/已撤回后续使用授权/);assert.ok(!find(after,'退出参演'));assert.ok(find(after,'刷新角色'));
 assert.equal((await getNpc(db,G,'soyo',T)).status,'withdrawn');
 assert.match((await click(closed,{...reader,guild_id:F},back)).content,/不属于你|未开放/);
});


test('live system lobby shows only published chapter links and actual daily publication progress',async()=>{
 const s=await managedSetup(),{env,db,sqlite}=s;
 const now=Date.parse('2026-12-31T12:00:00+08:00');
 const first=await queueNovelChapter(db,G,'soyo');const raw=JSON.stringify({...JSON.parse(make(1)),title:'公开大坝篇',body:'公开正文第一段。'.repeat(300),canon:{summary:'内部伏笔不公开',world:[],cast:[],threads:[]},preview:'未公开的预告标记'});complete(sqlite,first.jobId,raw);await approveNovelChapter(db,G,'soyo',first.jobId,raw);
 const second=await queueNovelChapter(db,G,'soyo');const raw2=JSON.stringify({...JSON.parse(make(2)),title:'秘密第二章'});complete(sqlite,second.jobId,raw2);await approveNovelChapter(db,G,'soyo',second.jobId,raw2);
 await initPublicationSchema(db);sqlite.prepare("INSERT INTO community_novel_publications(guild_id,novel_id,chapter_no,forum_id,status,thread_id,message_id,updated_at) VALUES(?, 'soyo',1,?,'published',?,?,?)").run(G,F,T,M,now);
 const home=await managedForumPayload(env,G,'home',[],now);
 assert.match(home.content,/系统终端/);assert.match(home.content,/最新：第 1 章 · 公开大坝篇/);assert.match(home.content,/今日已公开 1 章 · 手动连载/);assert.doesNotMatch(home.content,/公开正文第一段/);assert.match(home.content,/近期章节/);
 assert(!home.content.includes('秘密第二章'));assert(!home.content.includes('内部伏笔不公开'));assert(!home.content.includes('未公开的预告标记'));
 const context=await novelSystemPublicContext(env,G,now);assert.equal(context.published,1);assert.equal(context.publicPreview,'');assert(!JSON.stringify(context).includes('内部伏笔不公开'));assert(!JSON.stringify(context).includes('秘密第二章'));
 const next=await publicSerialStatus({...env,COMMUNITY_NOVEL_DAILY_ENABLED:'1',COMMUNITY_NOVEL_AUTO_PUBLISH_ENABLED:'1',COMMUNITY_NOVEL_PUBLISH_ENABLED:'1'},G,now,{status:'open',opened_at:now});
 assert.match(next.progress,/今日已公开 1 章 · 计划 3 章/);assert.match(next.schedule,/计划更新 <t:/);assert.match(next.ballot,/最早自动结算 <t:/);assert.match(next.ballot,/管理员可提前结算/);
 const single={...env,COMMUNITY_NOVEL_DAILY_ENABLED:'1',COMMUNITY_NOVEL_AUTO_PUBLISH_ENABLED:'1',COMMUNITY_NOVEL_PUBLISH_ENABLED:'1',COMMUNITY_NOVEL_DAILY_CHAPTERS:'1'};const singleStatus=await publicSerialStatus(single,G,now,{status:'open',opened_at:now});assert.ok(singleStatus.schedule.includes(String(Math.floor(dailySchedule(single,now+86400000).publishAt/1000))));
 const manual=await publicSerialStatus(env,G,now,{status:'open',opened_at:now});assert.match(manual.ballot,/无固定截止/);
 const tomorrow=await publicSerialStatus(env,G,now+86400000);assert.match(tomorrow.progress,/今日已公开 0 章/);
});
test('system persona is scoped to verified forum threads and sanitizes identifiers',async()=>{
 const s=await managedSetup(),{env}=s;
 const channel='711111111111111111',outside='722222222222222222',bad='733333333333333333';
 const message={guild_id:G,channel_id:channel};
 const mock=async(url)=>Response.json({id:url.split('/').at(-1),guild_id:G,type:11,parent_id:F});
 assert.equal(await novelSystemScope(env,message,mock,1000),'inside');
 assert.equal(await novelSystemScope(env,{...message,guild_id:outside},()=>{throw Error('must not fetch')},1000),'outside');
 assert.equal(await novelSystemScope({...env,COMMUNITY_NOVEL_SYSTEM_CHAT_ENABLED:'0'},message,()=>{throw Error('must not fetch')},1000),'outside');
 assert.equal(await novelSystemScope(env,{...message,channel_id:outside},async()=>Response.json({id:outside,guild_id:G,type:0,parent_id:F}),1000),'outside');
 assert.equal(await novelSystemScope(env,{...message,channel_id:bad},async()=>new Response('',{status:403}),1000),'unknown');
 assert(!novelSystemInput('测试 <@'+T+'> '+M).includes(T));assert(!novelSystemReply('测试 '+M).includes(M));
 assert.match(novelSystemReply('奖励暂未解锁。'),/系统 · 红小豆/);
});

test('NPC modal is revision-bound: stale applications cannot overwrite active cards or invalidate queued writing',async()=>{
 const {db,sqlite,env:base}=await editorialSetup();
 const env={...base,COMMUNITY_NOVEL_FORUM_ID:F,COMMUNITY_NOVEL_PARTICIPATION_ENABLED:'1',DEVELOPER_DISCORD_USER_ID:M};
 const reader={type:3,guild_id:G,channel_id:F,member:{user:{id:T}}};
 const btn=(p,label)=>p.components.flatMap(r=>r.components).find(b=>b.label===label);
 const open=(p,label)=>novelPanelModalResponse(env,{...reader,data:{custom_id:btn(p,label).custom_id}});
 const submit=(form,personality)=>handleNovelPanelInteraction(env,{...reader,type:5,data:{custom_id:form.data.custom_id,components:Object.entries({alias:npc.alias,personality,voice:npc.voice,role:npc.role,permissions:'搞笑'}).map(([custom_id,value])=>({components:[{type:4,custom_id,value}]}))}});
 const initial=await renderNovelPanel(env,reader,'card'),first=open(initial,'申请参演'),duplicate=open(initial,'申请参演');
 await submit(first,'首次申请');const pending=await getNpc(db,G,'soyo',T);assert.equal(await confirmNpc(db,G,'soyo',T,pending.revision),true);
 const active=await renderNovelPanel(env,reader,'card'),old=open(active,'修订人物卡'),newer=open(active,'修订人物卡');
 await submit(newer,'最新确认版');const next=await getNpc(db,G,'soyo',T);assert.equal(next.status,'pending');assert.equal(await confirmNpc(db,G,'soyo',T,next.revision),true);
 const latest=await getNpc(db,G,'soyo',T),job=await queueNovelChapter(db,G,'soyo');
 for(const stale of [duplicate,old]){
  const response=await submit(stale,'过期的内容');
  assert.match(response.content,/旧表单未保存/);
  assert.deepEqual(await getNpc(db,G,'soyo',T),latest);
  assert.equal(sqlite.prepare('SELECT status FROM ai_writing_jobs WHERE id=?').get(job.jobId).status,'queued');
 }
});
test('button walkthrough: a new editor initializes, generates, reviews, publishes, opens and settles voting',async()=>{
 const {db,sqlite}=setup();
 const env={CHAT_DB:db,COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_TEST_GUILD_ID:G,COMMUNITY_NOVEL_PARTICIPATION_ENABLED:'1',COMMUNITY_NOVEL_FORUM_ID:F,COMMUNITY_NOVEL_PUBLISH_ENABLED:'1',COMMUNITY_NOVEL_FORUM_MANAGEMENT_ENABLED:'1',BOT_TOKEN:'fake-token',DEVELOPER_DISCORD_USER_ID:M,GEMINI_WRITER_API_KEY:'fake-key',GEMINI_WRITER_BASE_URL:'https://example.test'};
 const editor={type:3,guild_id:G,channel_id:F,member:{user:{id:M}}};
 const reader={...editor,member:{user:{id:T}}};
 const tags=['小说大厅','小说正文','剧情投票','群友提案','人物档案','系统图鉴'].map((name,i)=>({name,id:String(100000000000000000n+BigInt(i)),moderated:false}));
 const clicks=[];let postCount=0;const realFetch=globalThis.fetch;
 globalThis.fetch=async(url,o={})=>{assert.ok(url.startsWith('https://discord.com/api/v10'));assert.equal(o.headers.Authorization,'Bot fake-token');
 if(url.endsWith('/channels/'+F)&&(!o.method||o.method==='GET'))return Response.json({id:F,guild_id:G,type:15,available_tags:tags});
 if(url.endsWith('/channels/'+F+'/threads')&&o.method==='POST'){postCount++;return Response.json({id:String(300000000000000000n+BigInt(postCount)),parent_id:F,message:{id:String(400000000000000000n+BigInt(postCount))}});}
 if(url.endsWith('/channels/'+String(300000000000000000n+BigInt(postCount))+'/messages')&&o.method==='POST')return Response.json({id:'500000000000000001',channel_id:String(300000000000000000n+BigInt(postCount))});
 throw Error('unapproved mock endpoint: '+url);};
 const pick=(p,label)=>{const a=p.components.flatMap(r=>r.components).find(b=>b.label===label||(b.type===3&&b.placeholder===label));assert.ok(a,label+' missing');return a;};
 const click=async(p,label,i=editor,values)=>{let b=pick(p,label);assert.ok(!b.disabled,label+' disabled');clicks.push(label);if(b.style===5){assert.ok(b.url.startsWith('https://discord.com/channels/'));return b;}const a=await handleNovelPanelInteraction(env,{...i,data:{custom_id:b.custom_id,...(values?{values}: {})}});assert.equal(a.flags,64);assert.ok(!/操作未完成|此面板不属于你|此页面未开放|页面不存在/.test(a.content),label+': '+a.content);return a;};
 const form=async(p,label,i,fields)=>{const b=pick(p,label);assert.ok(!b.disabled);clicks.push(label);const m=novelPanelModalResponse(env,{...i,data:{custom_id:b.custom_id}});assert.equal(m.type,9);return handleNovelPanelInteraction(env,{...i,type:5,data:{custom_id:m.data.custom_id,components:Object.entries(fields).map(([custom_id,value])=>({components:[{type:4,custom_id,value}]}))}});};
 try{
 let home=await renderNovelPanel(env,editor);let e=await click(home,'编辑控制台');
 for(const label of ['连载状态','今日大纲','审稿']){const p=await click(e,label);e=await click(p,'返回控制台');}
 let empty=await click(e,'生成下一章');assert.match(empty.content,/初始化/);let init=await click(e,'初始化');assert.match(init.content,/已就绪/);e=await click(init,'返回');
 let admin=await click(e,'论坛初始化与维护');assert.ok(pick(admin,'暂停维护').disabled);let start=await click(admin,'初始化／启用');admin=await click(start,'取消');assert.equal((await readManagedForum(env,G)).enabled,false);
 start=await click(admin,'初始化／启用');admin=await click(start,'确认');
 assert.equal((await readManagedForum(env,G)).enabled,true);assert.ok(pick(admin,'初始化／启用').disabled);
 assert.match(admin.content,/常驻帖 0\/4/);assert.match(admin.content,/暂无记录/);
 admin=await click(admin,'刷新进度');assert.equal(postCount,0);
 admin=await click(admin,'立即维护');assert.match(admin.content,/常驻帖 1\/4/);assert.match(admin.content,/手动 · 小说大厅 · 已创建/);
 let logs=await click(admin,'查看运行日志');assert.match(logs.content,/手动 · 小说大厅 · 已创建/);
 logs=await click(logs,'刷新日志');admin=await click(logs,'返回进度');assert.equal(postCount,1);
 const pause=await click(admin,'暂停维护');admin=await click(pause,'确认');assert.equal((await readManagedForum(env,G)).enabled,false);
 assert.ok(pick(admin,'立即维护').disabled);assert.ok(pick(admin,'解除明确失败锁').disabled);e=await click(admin,'返回');
 let gen=await click(e,'生成下一章');e=await click(gen,'取消');assert.equal(await readNovelDraft(db,G,'soyo'),null);
 gen=await click(e,'生成下一章');const queued=await click(gen,'确认');assert.match(queued.content,/已排队/);let j=await readNovelDraft(db,G,'soyo');assert.equal(j.status,'queued');
 e=await click(queued,'返回');let draft=await click(e,'审稿');assert.match(draft.content,/queued/);assert.ok(!draft.components.flatMap(r=>r.components).some(b=>b.label==='批准当前稿件'));
 complete(sqlite,j.jobId,make());draft=await click(draft,'刷新');assert.match(draft.content,/审稿/);let second=await click(draft,'下一页');assert.ok(pick(second,'上一页'));draft=await click(second,'上一页');
 let approve=await click(draft,'批准当前稿件');draft=await click(approve,'取消');assert.equal((await listNovelChapters(db,G,'soyo')).length,0);
 let reject=await click(draft,'退回');draft=await click(reject,'取消');assert.equal((await readNovelDraft(db,G,'soyo')).status,'draft');
 approve=await click(draft,'批准当前稿件');let approved=await click(approve,'确认');assert.match(approved.content,/已写入正式小说档案/);assert.equal((await listNovelChapters(db,G,'soyo')).length,1);
 e=await click(await click(approved,'返回'),'返回控制台');let list=await click(e,'发布管理');let details=await click(list,'选择章节',editor,['1']);assert.match(details.content,/待发布/);let published=await click(details,'确认发布');assert.match(published.content,/章节已发布/);
 list=await click(published,'返回');details=await click(list,'选择章节',editor,['1']);assert.match(details.content,/已发布/);await click(details,'阅读已发布章节');assert.equal(postCount,2);details=await click(details,'刷新状态');list=await click(details,'返回发布列表');e=await click(list,'返回');
 const open=await click(e,'开启主线');assert.match(open.content,/开放/);e=await click(open,'返回');
 const rhome=await renderNovelPanel(env,reader);await click(rhome,'阅读最新章',reader);const cat=await click(rhome,'章节目录',reader);assert.match(cat.content,/觉醒/);const rewards=await click(await click(cat,'小说大厅',reader),'系统奖励图鉴',reader);assert.match(rewards.content,/公开奖励图鉴/);
 let com=await click(rewards,'共创中心',reader);let branch=await click(com,'主线投票',reader);branch=await click(branch,'投票 A',reader);assert.deepEqual((await readBranchPoll(db,G,'soyo',2)).counts,[1,0,0]);branch=await click(branch,'投票 B',reader);assert.deepEqual((await readBranchPoll(db,G,'soyo',2)).counts,[0,1,0]);branch=await click(branch,'刷新',reader);com=await click(branch,'返回共创',reader);
 let proposals=await click(com,'剧情提案',reader);const submitted=await form(proposals,'提交提案',reader,{idea:'让虚构系统发布一则隐藏公告'});assert.match(submitted.content,/提案已提交/);proposals=await click(submitted,'返回',reader);
 let choice=pick(proposals,'选择提案查看及投票').options[0].value;let proposal=await click(proposals,'选择提案查看及投票',reader,[choice]);proposal=await click(proposal,'赞成',reader);assert.match(proposal.content,/赞成 1/);proposal=await click(proposal,'反对',reader);assert.match(proposal.content,/反对 1/);proposals=await click(proposal,'返回',reader);com=await click(proposals,'返回共创',reader);
 let card=await click(com,'我的角色',reader);const cardNew=await form(card,'申请参演',reader,{alias:'虚构鱼',personality:'冷静',voice:'短句',role:'虚构档案员',permissions:'搞笑'});assert.match(cardNew.content,/待本人确认/);card=await click(cardNew,'确认参演',reader);assert.match(card.content,/已确认/);com=await click(card,'返回共创',reader);
 let settle=await click(e,'结算提案');e=await click(settle,'取消');settle=await click(e,'结算提案');e=await click(await click(settle,'确认'),'返回');proposals=await click(com,'剧情提案',reader);assert.ok(pick(proposals,'提交提案').disabled);
 let close=await click(e,'结算主线');close=await click(close,'确认');assert.match(close.content,/已结算/);e=await click(close,'返回控制台');
 assert.equal((await readBranchPoll(db,G,'soyo',2)).winner,2);
 console.log('CLICK_PATH',clicks.length,'clicks',new Set(clicks).size,'unique labels');
 }finally{globalThis.fetch=realFetch;}
});
test('public walkthrough: fixed forum entrances, chapter ballot, linked private panels and pause state',async()=>{
 const s=await managedSetup(),{env,db,sqlite,fetcher}=s;
 const j=await queueNovelChapter(db,G,'soyo');complete(sqlite,j.jobId,make());await approveNovelChapter(db,G,'soyo',j.jobId,make());
 await initPublicationSchema(db);sqlite.prepare("INSERT INTO community_novel_publications(guild_id,novel_id,chapter_no,forum_id,status,thread_id,message_id,updated_at) VALUES(?, 'soyo',1,?,'published',?,?,0)").run(G,F,T,M);
 await openBranchPoll(db,G,'soyo',1,1000);await setManagedForum(env,G,true);
 for(let i=0;i<20;i++)await runManagedForumTick(env,{fetcher});
 const posts=(await readManagedForum(env,G)).posts;assert.equal(posts.length,4);
 let checked=0;
 for(const p of posts){
 const payload=await managedForumPayload(env,G,p.slot,posts);
 for(const b of payload.components.flatMap(r=>r.components)){
  if(b.style===5){assert.ok(b.url.endsWith('/'+T));checked++;continue}
  const i={type:3,guild_id:G,channel_id:p.thread_id,channel:{parent_id:F},message:{id:p.message_id},member:{user:{id:T}},data:{custom_id:b.custom_id}};
  const out=await handleNovelPublicInteraction(env,i);assert.equal(out.flags,64);assert.ok(!/无效|未开放|暂时不可用|权限/.test(out.content),p.slot+' '+b.label+' '+out.content);checked++;
  const wrong=await handleNovelPublicInteraction(env,{...i,message:{id:F}});assert.match(wrong.content,/无效/);
  const next=out.components.flatMap(r=>r.components).find(b=>b.label==='小说大厅'||b.label==='返回'||b.label==='返回共创'||b.label==='返回控制台');
  if(next){const follow=await handleNovelPanelInteraction(env,{...i,data:{custom_id:next.custom_id}});assert.ok(!/无效|未开放|权限/.test(follow.content));}
 }
 }
 assert.equal(checked,10);
 assert.deepEqual((await readBranchPoll(db,G,'soyo',2)).counts,[0,0,0]);
 const direct=await handleNovelBranchButton(env,{type:3,guild_id:G,channel_id:T,message:{id:M},member:{user:{id:T}},data:{custom_id:'novel-branch:2:1'}});
 assert.match(direct.data.content,/已选择 A/);assert.deepEqual((await readBranchPoll(db,G,'soyo',2)).counts,[1,0,0]);
 const p=posts.find(p=>p.slot==='home');
 await setManagedForum(env,G,false);
 const still=await handleNovelPublicInteraction(env,{type:3,guild_id:G,channel_id:p.thread_id,channel:{parent_id:F},message:{id:p.message_id},member:{user:{id:T}},data:{custom_id:'novel-public:home'}});
 console.log('PUBLIC_WALKTHROUGH',checked,'entrances; pause:',still.content);
 assert.deepEqual((await readBranchPoll(db,G,'soyo',2)).counts,[1,0,0]);
 assert.match(still.content,/已暂停/);
});
test('edge walkthrough: failed vs uncertain publish, retry lock, tie, stale NPC revision',async()=>{
 const {env,db,sqlite,fetcher}=await managedSetup();env.COMMUNITY_NOVEL_PUBLISH_ENABLED='1';
 const editor={type:3,guild_id:G,channel_id:F,member:{user:{id:M}}},reader={...editor,member:{user:{id:T}}};
 const actions=[];const buttons=p=>p.components.flatMap(r=>r.components);const get=(p,l)=>buttons(p).find(b=>b.label===l||b.placeholder===l);
 const click=async(p,l,i=editor,values)=>{let b=get(p,l);assert.ok(b,l);assert.ok(!b.disabled,l);actions.push(l);return handleNovelPanelInteraction(env,{...i,data:{custom_id:b.custom_id,...(values?{values}:{})}});};
 const j=await queueNovelChapter(db,G,'soyo');complete(sqlite,j.jobId,make());await approveNovelChapter(db,G,'soyo',j.jobId,make());
 const original=globalThis.fetch;let outcome='rejected',writes=0;
 globalThis.fetch=async(url,o={})=>{assert.ok(url.startsWith('https://discord.com/api/v10'));assert.equal(o.headers.Authorization,'Bot fake');if(!o.method)return Response.json({id:F,guild_id:G,type:15,available_tags:[{name:'小说正文',id:'111111111111111111',moderated:false}]});assert.equal(o.method,'POST');writes++;if(outcome==='rejected')return new Response('',{status:403});if(outcome==='unknown')throw Error('timeout');return Response.json({id:T,parent_id:F,message:{id:M}});};
 try{
 let list=await renderNovelPanel(env,editor,'publish_list');let p=await click(list,'选择章节',editor,['1']);let rejected=await click(p,'确认发布');assert.match(rejected.content,/rejected/);list=await click(rejected,'返回');p=await click(list,'选择章节',editor,['1']);assert.ok(get(p,'解除明确失败锁'));assert.ok(!get(p,'确认发布'));
 let confirm=await click(p,'解除明确失败锁');list=await click(confirm,'取消');p=await click(list,'选择章节',editor,['1']);assert.match(p.content,/明确失败/);
 confirm=await click(p,'解除明确失败锁');list=await click(await click(confirm,'确认'),'返回');p=await click(list,'选择章节',editor,['1']);assert.match(p.content,/待发布/);outcome='unknown';let uncertain=await click(p,'确认发布');assert.match(uncertain.content,/unknown/);list=await click(uncertain,'返回');p=await click(list,'选择章节',editor,['1']);assert.match(p.content,/结果未知/);assert.ok(!get(p,'确认发布'));assert.ok(!get(p,'解除明确失败锁'));assert.equal(writes,2);
 // Simulate human reconciliation of the uncertain mock publication, then test tied voting.
 sqlite.prepare("UPDATE community_novel_publications SET status='published',thread_id=?,message_id=? WHERE guild_id=? AND chapter_no=1").run(T,M,G);
 await openBranchPoll(db,G,'soyo',1);await voteBranchPoll(db,G,'soyo',2,T,1);await voteBranchPoll(db,G,'soyo',2,M,2);
 let e=await renderNovelPanel(env,editor,'editor');let d=await click(e,'结算主线');d=await click(d,'确认');assert.match(d.content,/平票/);d=await click(d,'查看\/裁决结果');assert.ok(get(d,'裁决 C').disabled);assert.ok(!get(d,'裁决 A').disabled);assert.ok(!get(d,'裁决 B').disabled);const resolved=await click(d,'裁决 B');assert.match(resolved.content,/已结算/);assert.equal((await readBranchPoll(db,G,'soyo',2)).winner,2);
 // Two open revision modals can overwrite each other; the old form is not revision-bound.
 const pending=await applyNpc(db,G,'soyo',T,npc);await confirmNpc(db,G,'soyo',T,pending.revision);
 const card=await renderNovelPanel(env,reader,'card'),btn=get(card,'修订人物卡');const oldForm=novelPanelModalResponse(env,{...reader,data:{custom_id:btn.custom_id}});assert.ok(oldForm.data.components.every(r=>!('value' in r.components[0])));
 const newVersion=await applyNpc(db,G,'soyo',T,{...npc,personality:'最新版本'});await confirmNpc(db,G,'soyo',T,newVersion.revision);
 const overwritten=await handleNovelPanelInteraction(env,{...reader,type:5,data:{custom_id:oldForm.data.custom_id,components:Object.entries({alias:npc.alias,personality:'过期表单内容',voice:npc.voice,role:npc.role,permissions:''}).map(([custom_id,value])=>({components:[{type:4,custom_id,value}]}))}});
 const now=await getNpc(db,G,'soyo',T);assert.equal(now.status,'active');assert.match(now.profile,/最新版本/);assert.match(overwritten.content,/旧表单未保存/);assert.notEqual(now.revision,pending.revision);
 console.log('EDGE_WALKTHROUGH',actions.length,'clicks; stale NPC form rejected');
 }finally{globalThis.fetch=original;}
});

const forumEditor={type:3,guild_id:G,channel_id:F,member:{user:{id:M}}};
const monitor=(env,action='forum_admin')=>renderNovelPanel(env,forumEditor,action);
test('maintenance diagnostics capture pre-post failures without response text or cross-forum data',async()=>{
 const {env,fetcher,forum}=await managedSetup();await setManagedForum(env,G,true);
 const deny=async(url,o)=>o.method==='GET'?fetcher(url,o):Response.json({code:50013,message:'sensitive detail'},{status:403});
 const r=await runManagedForumTick(env,{fetcher:deny});
 assert.equal(r.status,'tags_blocked');assert.equal(r.error,'discord_http_403_50013');
 let view=await monitor(env);assert.match(view.content,/0\/4/);assert.match(view.content,/更新标签失败.*403.*50013.*管理频道/);
 assert.equal(view.flags,64);assert.deepEqual(view.allowed_mentions.parse,[]);
 const other={...env,COMMUNITY_NOVEL_FORUM_ID:T};
 assert.equal((await readForumProgress(other,G)).runs.length,0);
 const forbidden=await renderNovelPanel(env,{...forumEditor,member:{user:{id:T}}},'forum_logs');
 assert.match(forbidden.content,/权限/);
 const forged=await handleNovelPanelInteraction(env,{...forumEditor,member:{user:{id:T}},data:{custom_id:'novel-panel:'+M+':forum_logs:0'}});
 assert.match(forged.content,/不属于你/);
 forum.type=0;await runManagedForumTick(env,{fetcher});
 assert.match((await monitor(env)).content,/论坛类型/);
 await runManagedForumTick(env,{fetcher:async()=>{throw Error('sensitive detail')}});
 const state=await readForumProgress(env,G);assert.equal(state.leaseUntil,0);assert.equal(state.runs.length,3);
 assert.doesNotMatch(JSON.stringify(state.runs),/sensitive detail/);
 assert.match((await monitor(env,'forum_logs')).content,/维护中断/);
});
test('maintenance log is bounded and scoped, stale cron is visible even after manual ticks',async()=>{
 const {env,fetcher,sqlite}=await managedSetup();await setManagedForum(env,G,true);
 const now=Date.now()-400000;
 for(let j=0;j<23;j++)await runManagedForumTick(env,{now:now+j,fetcher,manual:j===22});
 const s=await readForumProgress(env,G);
 assert.equal(s.runs.length,20);assert.equal(s.runs[0].started_at,now+22);
 assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM community_novel_forum_runs').get().n,20);
 sqlite.prepare("INSERT INTO community_novel_forum_posts(guild_id,forum_id,slot,status,updated_at) VALUES(?,?,'poll-9','published',?)").run(G,F,now);
 const page=await monitor(env);assert.match(page.content,/常驻帖 4\/4.*100%/);assert.match(page.content,/旧剧情投票帖 · 已保留 1/);
 assert.match(page.content,/最近定时执行.*触发器/);assert.match(page.content,/discord.com\/channels/);
 assert.equal((await monitor(env,'forum_logs')).content.match(/<t:/g).length,10);
});
test('busy forum refuses a competing maintenance run, unknown delivery stays protected after retry',async()=>{
 const s=await managedSetup(),{env,fetcher,sent}=s;await setManagedForum(env,G,true);
 await runManagedForumTick(env,{fetcher});
 let observed=false;s.setUnknown(true);
 await runManagedForumTick(env,{fetcher:async(url,o)=>{
  if(o.method==='POST'){
   const page=await monitor(env);
   assert.ok(page.components.flatMap(r=>r.components).find(b=>b.label==='立即维护').disabled);
   assert.equal((await runManagedForumTick(env,{fetcher})).status,'inactive_or_busy');observed=true;
  }
  return fetcher(url,o);
 }});
 assert.ok(observed);s.setUnknown(false);s.setReject(true);await runManagedForumTick(env,{fetcher});
 const page=await monitor(env);assert.match(page.content,/不会自动重发/);assert.match(page.content,/403/);
 const retry=await monitor(env,'forum_retry');
 const id=retry.components.flatMap(r=>r.components).find(b=>b.label==='确认').custom_id;
 const done=await handleNovelPanelInteraction(env,{...forumEditor,data:{custom_id:id}});
 assert.match(done.content,/已解除 1 项/);assert.match(done.content,/结果未知/);
 assert.equal(sent.length,2);assert.equal((await readForumProgress(env,G)).runs.length,3);
});

test('native terminal styling preserves clicks, visibility, mobile rows and public message identity',async()=>{
 const {env,db,sqlite,fetcher,edits,sent}=await managedSetup();
 const reader={type:3,guild_id:G,channel_id:F,member:{user:{id:T}}};
 const editor={...reader,member:{user:{id:M}}};
 const privateHome=await rawRenderNovelPanel(env,reader,'home');
 visiblePanel(privateHome);assert.equal(privateHome.flags,64);assert.match(privateHome.embeds[0].footer.text,/仅你可见/);
 const catalog=privateHome.components.flatMap(r=>r.components).find(b=>b.label==='章节目录');
 assert.equal(catalog.custom_id,'novel-panel:'+T+':catalog:1');assert.ok(catalog.emoji?.name);
 const opened=await rawHandleNovelPanelInteraction(env,{...reader,data:{custom_id:catalog.custom_id}});
 assert.match(opened.embeds[0].title,/章节目录/);
 const dashboard=await rawRenderNovelPanel(env,editor,'forum_admin');visiblePanel(dashboard);
 assert.equal(dashboard.embeds[0].fields.length,2);
 const start=dashboard.components.flatMap(r=>r.components).find(b=>b.label==='初始化／启用');
 assert.equal(start.style,1);
 const confirmation=await rawHandleNovelPanelInteraction(env,{...editor,data:{custom_id:start.custom_id}});
 assert.equal(confirmation.embeds[0].color,0xD6A36B);
 assert.equal(confirmation.components[0].components[0].style,4);
 const publicHome=await rawManagedForumPayload(env,G,'home',[],1000);
 visiblePanel(publicHome);assert.equal(publicHome.flags,undefined);assert.equal(publicHome.embeds[0].fields.length,4);
 assert.ok(publicHome.embeds[0].fields.every(f=>!f.inline));
 assert.ok(!JSON.stringify(publicHome).includes('仅你可见'));
 // A legacy starter message with a registered identity is edited in place, never recreated.
 await setManagedForum(env,G,true);
 for(let j=0;j<6;j++)await runManagedForumTick(env,{fetcher,now:1000+j});
 const state=await readManagedForum(env,G),home=state.posts.find(p=>p.slot==='home');
 const count=sent.length;
 sqlite.prepare("UPDATE community_novel_forum_posts SET rendered=? WHERE guild_id=? AND forum_id=? AND slot='home'").run(JSON.stringify({content:'legacy home',components:[]}),G,F);
 for(let j=0;j<8;j++)await runManagedForumTick(env,{fetcher,now:2000+j});
 assert.equal(sent.length,count);
 assert.equal((await readManagedForum(env,G)).posts.find(p=>p.slot==='home').thread_id,home.thread_id);
 assert.ok(edits.some(e=>e.thread===home.thread_id&&e.body.content===''&&e.body.embeds?.length===1));
});

test('long chapters survive the writing queue, full editorial input, approval and paged forum publication',async()=>{
 const {db,sqlite,env}=await editorialSetup();
 const {jobId}=await queueNovelChapter(db,G,'soyo');
 const body='甲乙\n'.repeat(6665)+'月光照进来';
 const raw=JSON.stringify({...JSON.parse(make()),body,canon:{...JSON.parse(make()).canon,summary:'剧情'.repeat(1400)}});
 assert.equal(body.length,20000);
 assert.throws(()=>parseChapter(JSON.stringify({...JSON.parse(raw),body:body+'字'})),/invalid_body/);
 const brief=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(jobId).brief);
 brief.context='旧'.repeat(23950-JSON.stringify(brief).length);
 sqlite.prepare('UPDATE ai_writing_jobs SET brief=? WHERE id=?').run(JSON.stringify(brief),jobId);
 assert.ok(raw.length>24000);
 assert.equal((await runWritingJob(env,async()=>Response.json({choices:[{message:{content:raw},finish_reason:'stop'}]}))).status,'draft');
 assert.equal((await runEditorialTick(env,G,'soyo',jobId)).status,'review_queued');
 let review;
 await runWritingJob(env,async(url,o)=>{review=JSON.parse(o.body).messages[1].content;return Response.json({choices:[{message:{content:reviewPass()},finish_reason:'stop'}]});});
 assert.ok(review.length>48000);
 assert.equal(JSON.parse(review).candidate.body,body);
 assert.match(JSON.parse(review).requirements,/篇幅长本身不扣分/);
 await approveNovelChapter(db,G,'soyo',jobId,raw);
 const chapter=await readNovelChapter(db,G,'soyo',1);
 assert.equal(chapter.body,body);
 const publishedPayload=JSON.parse(forumPayload(chapter).body);assert.deepEqual(publishedPayload.message.embeds,[]);assert.deepEqual(publishedPayload.message.components,[]);assert.equal(splitPublishedText(chapter.body).join(''),body);
});
test('editor distinguishes truncated output and can page and confirm a recovered draft',async()=>{
 const {db,sqlite,env:base}=await editorialSetup();
 const env={...base,COMMUNITY_NOVEL_FORUM_ID:F,DEVELOPER_DISCORD_USER_ID:M};
 const editor={type:3,guild_id:G,channel_id:F,member:{user:{id:M}}};
 const {jobId}=await queueNovelChapter(db,G,'soyo');
 const raw=JSON.stringify({...JSON.parse(make()),body:'夜'.repeat(11000)+'清晨'});
 complete(sqlite,jobId,raw.slice(0,4000),'needs_revision');
 const halted=await renderNovelPanel(env,editor,'draft',1);
 assert.match(halted.content,/模型输出达到上限/);
 assert.doesNotMatch(JSON.stringify(halted.components),/:approve:/);
 const saved='novel-recovered-'+crypto.randomUUID();
 sqlite.prepare('UPDATE ai_writing_jobs SET id=? WHERE id=?').run(saved,jobId);
 sqlite.prepare('UPDATE community_novel_cast_jobs SET job_id=? WHERE job_id=?').run(saved,jobId);
 sqlite.prepare('UPDATE community_novels SET pending_job=? WHERE pending_job=?').run(saved,jobId);
 complete(sqlite,saved,raw);
 const panel=await renderNovelPanel(env,editor,'draft',1);
 const total=Number(panel.content.match(/第 1\/(\d+) 页/)[1]);
 assert.ok(total>7);
 assert.match((await renderNovelPanel(env,editor,'draft',total)).content,/主线候选方向/);
 const approve=panel.components.flatMap(r=>r.components).find(b=>b.label==='批准当前稿件');
 assert.equal(approve.disabled,false);
 const click=custom_id=>handleNovelPanelInteraction(env,{...editor,data:{custom_id}});
 const confirmation=await click(approve.custom_id);
 assert.match(confirmation.content,/确认已审阅/);
 assert.equal((await listNovelChapters(db,G,'soyo')).length,0);
 await click(confirmation.components[0].components[0].custom_id);
 assert.equal((await readNovelChapter(db,G,'soyo',1)).body,JSON.parse(raw).body);
});
test('length-marked complete JSON has a manual recovery path, but partial or stale jobs cannot be approved',async()=>{
 const {db,sqlite}=setup();await createNovel(db,G,'soyo');await createNovel(db,F,'soyo');
 const {jobId}=await queueNovelChapter(db,G,'soyo');
 const raw=JSON.stringify({...JSON.parse(make()),body:'甲'.repeat(9500)});
 complete(sqlite,jobId,raw.slice(0,-1),'needs_revision');
 assert.equal(await recoverCompleteNovelDraft(db,G,'soyo',jobId),false);
 assert.equal((await readNovelDraft(db,G,'soyo')).status,'needs_revision');
 complete(sqlite,jobId,raw,'needs_revision');
 assert.equal(await recoverCompleteNovelDraft(db,F,'soyo',jobId),false);
 const env={CHAT_DB:db,COMMUNITY_NOVEL_ENABLED:'1',DEVELOPER_DISCORD_USER_ID:M,COMMUNITY_NOVEL_TEST_GUILD_ID:G};
 const i={guild_id:G,member:{user:{id:M}}},panel=await rawRenderNovelPanel(env,i,'draft','1');
 const button=panel.components.flatMap(r=>r.components).find(c=>c.label==='恢复完整稿');assert.ok(button&&!button.disabled);
 const denied=await rawHandleNovelPanelInteraction(env,{...i,type:3,member:{user:{id:T}},data:{custom_id:button.custom_id}});assert.equal((await readNovelDraft(db,G,'soyo')).status,'needs_revision');
 await rawHandleNovelPanelInteraction(env,{...i,type:3,data:{custom_id:button.custom_id}});
 assert.equal((await readNovelDraft(db,G,'soyo')).status,'draft');
 assert.equal((await readNovelDraft(db,G,'soyo')).raw,raw);
 assert.equal(await recoverCompleteNovelDraft(db,G,'soyo',jobId),false);
 assert.equal((await listNovelChapters(db,G,'soyo')).length,0);
 await approveNovelChapter(db,G,'soyo',jobId,raw);assert.equal((await readNovelChapter(db,G,'soyo',1)).body.length,9500);
});

test('review buttons and original draft preview stay within Worker free-plan subrequest limit',async()=>{
 const {db,sqlite}=setup();await createNovel(db,G,'soyo');const {jobId}=await queueNovelChapter(db,G,'soyo');
 let count=0,inBatch=false;const prepare=db.prepare,batch=db.batch;const charge=()=>{if(++count>50)throw Error('D1_ERROR: Too many API requests by single worker invocation');};
 db.prepare=function(sql){const s=prepare(sql);for(const k of ['first','all','run']){const f=s[k];s[k]=function(...args){if(!inBatch)charge();return f.apply(this,args);};}return s;};
 db.batch=async function(stmts){charge();inBatch=true;try{return await batch.call(this,stmts);}finally{inBatch=false;}};
 const env={CHAT_DB:db,COMMUNITY_NOVEL_ENABLED:'1',DEVELOPER_DISCORD_USER_ID:M,COMMUNITY_NOVEL_TEST_GUILD_ID:G};
 const click=async(custom_id)=>{count=0;const r=await rawHandleNovelPanelInteraction(env,{guild_id:G,member:{user:{id:M}},type:3,data:{custom_id}});assert.ok(count<=1,'expected single snapshot D1 query, got '+count);return r;};
 const id='novel-panel:'+M+':draft:1',raw=JSON.stringify({...JSON.parse(make()),body:'保留原文'.repeat(2000)});
 complete(sqlite,jobId,raw,'needs_revision');
 let panel=await click(id);let buttons=panel.components.flatMap(r=>r.components);
 assert.ok(buttons.some(c=>c.label==='恢复完整稿'&&!c.disabled));assert.ok(buttons.some(c=>c.label==='下一页'&&!c.disabled));assert.match(panel.embeds[0].description,/保留原文/);
 complete(sqlite,jobId,raw.slice(0,-1),'needs_revision');panel=await click(id);buttons=panel.components.flatMap(r=>r.components);
 assert.ok(buttons.some(c=>c.label==='恢复完整稿'&&c.disabled));assert.match(panel.embeds[0].description,/保留原文/);assert.equal((await readNovelDraft(db,G,'soyo')).status,'needs_revision');
 complete(sqlite,jobId,raw,'draft');panel=await click(id);buttons=panel.components.flatMap(r=>r.components);
 assert.ok(buttons.some(c=>c.label==='批准当前稿件'&&!c.disabled));assert.ok(buttons.some(c=>c.label==='下一页'&&!c.disabled));
});

test('existing SOYO bible gets confirmed server identity and audience in new writer and reviewer prompts without mutating drafts or stored canon',async()=>{
 const {db,sqlite,env}=await editorialSetup();
 const legacy={...SOYO_STARTER,protagonist:'SOYO',premise:'以群友提供的现实趣事为灵感：服主 SOYO 自从开始玩三角洲后消失。虚构 SOYO 觉醒。',rules:['主角固定为SOYO','保持其他已确认设定']};
 sqlite.prepare('UPDATE community_novels SET bible=? WHERE guild_id=? AND id=?').run(JSON.stringify(legacy),G,'soyo');
 const work=sqlite.prepare('SELECT * FROM community_novels WHERE guild_id=? AND id=?').get(G,'soyo');
 assert.equal(promptNovelBible(work).protagonist,'苏幽璃（SOYO）');
 const {jobId}=await queueNovelChapter(db,G,'soyo');
 const stored=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(jobId).brief);
 assert.equal(stored.audience_context.identity,SOYO_IDENTITY_FACT);
 assert.ok(stored.locked_facts.includes('保持其他已确认设定'));
 assert.ok(stored.locked_facts.includes('主角：苏幽璃（SOYO）'));
 assert.match(stored.audience_context.known_community_anchor,/我们永远不知道soyo的系统奖励有多丰厚/);
 assert.match(stored.audience_context.boundaries,/未授权账号/);
 let prompt;const raw=make();await runWritingJob(env,async(url,o)=>{prompt=JSON.parse(o.body);return Response.json({choices:[{message:{content:raw},finish_reason:'stop'}]});});
 assert.match(prompt.messages[0].content,/苏幽璃/);assert.match(prompt.messages[0].content,/群友/);
 const review=JSON.parse(buildEditorialBrief({...stored,audience_context:undefined,locked_facts:['主角：SOYO']},raw));
 assert.equal(review.audience_context.identity,SOYO_IDENTITY_FACT);
 assert.match(review.requirements,/首章是否自然让本服群友认出/);
 assert.equal((await readNovelDraft(db,G,'soyo')).raw,raw);
 assert.equal(sqlite.prepare('SELECT bible FROM community_novels WHERE guild_id=? AND id=?').get(G,'soyo').bible,JSON.stringify(legacy));
});

test('optional self-introduction is offered until one approved chapter uses it, then never offered again or archived twice',async()=>{
 const {db,sqlite}=setup();await createNovel(db,G,'soyo');
 const {jobId}=await queueNovelChapter(db,G,'soyo');
 const brief=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(jobId).brief);
 assert.equal(brief.optional_self_intro.quote,SOYO_SELF_INTRO);assert.match(brief.optional_self_intro.instruction,/不要用它羞辱、霸凌/);
 const candidate=JSON.parse(make());candidate.body+='\n'+SOYO_SELF_INTRO;
 const duplicate=JSON.stringify({...candidate,body:candidate.body+'\n'+SOYO_SELF_INTRO});
 complete(sqlite,jobId,duplicate);
 await assert.rejects(approveNovelChapter(db,G,'soyo',jobId,duplicate),/novel_cameo_repeated/);
 const metadata=JSON.stringify({...candidate,preview:'下章'+SOYO_SELF_INTRO});
 complete(sqlite,jobId,metadata);
 await assert.rejects(approveNovelChapter(db,G,'soyo',jobId,metadata),/novel_cameo_wrong_field/);
 const intended=JSON.stringify(candidate);complete(sqlite,jobId,intended);
 await approveNovelChapter(db,G,'soyo',jobId,intended);
 const saved=sqlite.prepare('SELECT chapter_no FROM community_novel_cameos WHERE guild_id=? AND novel_id=? AND cameo_id=?').get(G,'soyo',SOYO_SELF_INTRO_ID);
 assert.equal(saved.chapter_no,1);
 const {jobId:next}=await queueNovelChapter(db,G,'soyo');
 const b2=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(next).brief);
 assert.equal(b2.optional_self_intro.quote,undefined);assert.match(b2.optional_self_intro.instruction,/已使用/);
 const bad=JSON.stringify({...JSON.parse(make(2)),body:JSON.parse(make(2)).body+SOYO_SELF_INTRO});
 complete(sqlite,next,bad);await assert.rejects(approveNovelChapter(db,G,'soyo',next,bad),/novel_cameo_already_used/);
 assert.equal((await listNovelChapters(db,G,'soyo')).length,1);
});
test('omitting the one-off self-introduction keeps it available without forcing it into chapter one',async()=>{
 const {db,sqlite}=setup();await createNovel(db,G,'soyo');const {jobId}=await queueNovelChapter(db,G,'soyo');complete(sqlite,jobId,make());await approveNovelChapter(db,G,'soyo',jobId,make());
 const {jobId:next}=await queueNovelChapter(db,G,'soyo');const b=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(next).brief);
 assert.equal(b.optional_self_intro.quote,SOYO_SELF_INTRO);
});

test('review uses one joined read-only snapshot with immediate private acknowledgement and compact native buttons',async()=>{
 const {db,sqlite}=setup();await createNovel(db,G,'soyo');const {jobId}=await queueNovelChapter(db,G,'soyo');
 const longId='novel-recovered-'+('a'.repeat(58));
 sqlite.prepare('UPDATE ai_writing_jobs SET id=? WHERE id=?').run(longId,jobId);
 sqlite.prepare('UPDATE community_novel_cast_jobs SET job_id=? WHERE job_id=?').run(longId,jobId);
 sqlite.prepare('UPDATE community_novels SET pending_job=? WHERE pending_job=?').run(longId,jobId);
 complete(sqlite,longId,JSON.stringify({...JSON.parse(make()),body:'原稿正文'.repeat(3000)}));
 let issued=0;const prepare=db.prepare;db.prepare=function(sql){issued++;assert.match(sql,/^SELECT /);return prepare(sql);};db.batch=()=>{throw Error('no schema writes expected')};
 const env={CHAT_DB:db,COMMUNITY_NOVEL_ENABLED:'1',DEVELOPER_DISCORD_USER_ID:M,COMMUNITY_NOVEL_TEST_GUILD_ID:G};
 const i={guild_id:G,member:{user:{id:M}},type:3,message:{flags:64},data:{custom_id:'novel-panel:'+M+':draft:1'}};
 let work,patched;assert.ok(isNovelReviewClick(i));
 const result=await respondNovelReviewClick(env,i,{waitUntil(p){work=p;}},async data=>{patched=data;return true;});
 assert.equal(result.type,4);assert.match(result.data.content,/正在读取原稿/);assert.equal(result.data.flags,64);
 await work;assert.equal(issued,1);assert.match(patched.content,/原稿正文/);assert.match(patched.content,new RegExp(longId));assert.equal(patched.embeds.length,0);
 const approve=patched.components.flatMap(r=>r.components).find(c=>c.label==='批准当前稿件');assert.ok(approve&&!approve.disabled);assert.ok(approve.custom_id.length<100);assert.doesNotMatch(approve.custom_id,new RegExp(longId));
});
test('slow review click immediately acknowledges with plain text and bounded retry instead of a rejected callback or indefinite spinner',async()=>{
 const env={COMMUNITY_NOVEL_ENABLED:'1',DEVELOPER_DISCORD_USER_ID:M,COMMUNITY_NOVEL_TEST_GUILD_ID:G},i={guild_id:G,member:{user:{id:M}},type:3,message:{flags:64},data:{custom_id:'novel-panel:'+M+':draft:2'}};
 let work,patched;const ctx={waitUntil(p){work=p;}};
 const resp=await respondNovelReviewClick(env,i,ctx,async data=>{patched=data;return true;},{render:()=>new Promise(()=>{}),slowMs:5});
 assert.equal(resp.type,4);assert.match(resp.data.content,/正在读取原稿/);
 await work;assert.match(patched.content,/读取超时/);assert.ok(patched.components.flatMap(r=>r.components).some(b=>b.label==='重试读取'&&!b.disabled));
});
test('slash review uses private callback, retries without rejected components, and unauthorized actor cannot read',async()=>{
 const env={COMMUNITY_NOVEL_ENABLED:'1',DEVELOPER_DISCORD_USER_ID:M,COMMUNITY_NOVEL_TEST_GUILD_ID:G},i={guild_id:G,member:{user:{id:M}},type:2};
 const actual={content:'private draft',components:[{type:1,components:[{type:2,style:1,label:'测试按钮',custom_id:'fixture'}]}],embeds:[],flags:64};
 let work;const patched=[];const ctx={waitUntil(p){work=p;}};
 const resp=await respondNovelReviewSlash(env,i,1,ctx,async data=>{patched.push(data);return patched.length!==1;},{render:async()=>actual});
 assert.equal(resp.type,5);assert.equal(resp.data.flags,64);await work;
 assert.equal(patched.length,2);assert.equal(patched[0].components.length,1);assert.equal(patched[1].components.length,0);assert.match(patched[1].content,/private draft/);
 const denied=await respondNovelReviewSlash(env,{...i,member:{user:{id:T}}},1,{waitUntil(){throw Error('no unauthorized read')}},async()=>true,{render:async()=>{throw Error('not authorized')}});
 assert.equal(denied.type,4);assert.doesNotMatch(JSON.stringify(denied),/private draft/);
});


test('all review pagination controls including disabled indicators use distinct Discord custom_ids',async()=>{
 const {db,sqlite}=setup();await createNovel(db,G,'soyo');const j=await queueNovelChapter(db,G,'soyo');const raw=JSON.stringify({...JSON.parse(make()),body:'完整原稿'.repeat(2200)});
 complete(sqlite,j.jobId,raw);const env={CHAT_DB:db,COMMUNITY_NOVEL_ENABLED:'1',DEVELOPER_DISCORD_USER_ID:M,COMMUNITY_NOVEL_TEST_GUILD_ID:G};
 const i={guild_id:G,member:{user:{id:M}},type:3};
 for(const page of [1,2,5]){
  const panel=await rawRenderNovelPanel(env,i,'draft',page),buttons=panel.components.flatMap(r=>r.components),ids=buttons.map(c=>c.custom_id).filter(Boolean);
  assert.equal(new Set(ids).size,ids.length);assert.ok(buttons.some(b=>b.custom_id.includes(':page_indicator:')&&b.disabled));
  assert.ok(buttons.some(b=>b.label==='刷新'&&b.custom_id.endsWith(':draft:'+page)));
  assert.ok(buttons.some(b=>b.label==='批准当前稿件'&&!b.disabled));
 }
});

test('explicit manual editor button runs plan, writer, independent review, at most one revision and human decision even with automatic flags off',async()=>{
 const {db,sqlite,env:base}=await editorialSetup();
 const env={...base,DEVELOPER_DISCORD_USER_ID:M,COMMUNITY_NOVEL_DAILY_ENABLED:'0',COMMUNITY_NOVEL_DAILY_PLAN_ENABLED:'0',COMMUNITY_NOVEL_AUTO_REVIEW_ENABLED:'0',COMMUNITY_NOVEL_AUTO_REVISE_ENABLED:'0',COMMUNITY_NOVEL_AUTO_APPROVE_ENABLED:'0',GEMINI_NOVEL_PLAN_MODEL:'planner-model',GEMINI_WRITER_MODEL:'writer-model'};
 const {runManualEditorTick,readManualEditorStatus}=await import('./community-novel-manual-editor.mjs');
 const i={type:3,guild_id:G,channel_id:F,member:{user:{id:M}}};
 const button=(p,label)=>{const b=p.components.flatMap(r=>r.components).find(b=>b.label===label);assert.ok(b,label);return b;};
 const click=async(p,label,who=i)=>handleNovelPanelInteraction(env,{...who,data:{custom_id:button(p,label).custom_id}});
 let e=await renderNovelPanel(env,i,'editor');let confirm=await click(e,'完整写稿');
 assert.match(confirm.content,/最多六次模型请求/);assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM ai_writing_jobs').get().n,0);
 const oldConfirm=confirm;
 const obsolete=button(confirm,'确认').custom_id.replace(':v2_',':');
 const stale=await handleNovelPanelInteraction(env,{...i,data:{custom_id:obsolete}});assert.match(stale.content,/写稿确认已经失效/);
 assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM ai_writing_jobs').get().n,0);
 await click(confirm,'取消');assert.equal(await readNovelDraft(db,G,'soyo'),null);
 // Other user cannot start editor workflow even using an owner-bound custom ID.
 await click(confirm,'确认',{...i,member:{user:{id:T}}});assert.equal(await readNovelDraft(db,G,'soyo'),null);
 const started=await click(confirm,'确认');assert.match(started.content,/已确认本章完整写稿|完整写稿/);
 let job=await readNovelDraft(db,G,'soyo');const source=job.jobId;assert.equal(job.status,'planning');
 assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM ai_writing_jobs WHERE status='queued'").get().n,1);
 await click(oldConfirm,'确认');assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM ai_writing_jobs').get().n,2);
 assert.equal((await runNovelDailyTick(env)).status,'disabled');
 assert.equal((await runManualEditorTick(env)).status,'plan_pending');
 assert.equal(await rejectNovelDraft(db,G,'soyo',source),false);
 const calls=[];const plan=JSON.stringify({arc:'失踪怪事',chapters:[{chapter:1,goal:'苏幽璃的服主身份',beats:['群友察觉服主消失','进入小说虚构系统任务'],hook:'任务奖励仍有秘密'}]});
 const fetcher=async(url,o)=>{const req=JSON.parse(o.body),brief=JSON.parse(req.messages[1].content);calls.push({model:req.model,brief});const raw=brief.purpose===PLAN_PURPOSE?plan:brief.purpose===REVIEW_PURPOSE?(calls.length===3?reviewRevise():reviewPass()):make();return Response.json({choices:[{message:{content:raw},finish_reason:'stop'}]});};
 assert.equal((await runWritingJob(env,fetcher)).status,'draft');
 assert.equal(calls[0].model,'planner-model');assert.equal(calls[0].brief.writing_skill.version,SOYO_WRITING_SKILL.version);
 assert.equal((await readNovelDraft(db,G,'soyo')).status,'planning');assert.equal((await runWritingJob(env,fetcher)).idle,true);
 assert.equal((await runManualEditorTick(env)).status,'writer_queued');assert.equal((await runManualEditorTick(env)).status,'writer_queued');
 assert.equal((await runWritingJob(env,fetcher)).status,'draft');
 assert.equal(calls[1].model,'writer-model');assert.equal(calls[1].brief.daily_plan.goal,'苏幽璃的服主身份');
 assert.equal((await readNovelReviewPage(db,G,'soyo')).valid,false);
 await assert.rejects(approveNovelChapter(db,G,'soyo',source,make()),/manual_editor_review_pending/);
 const slash=await handleNovelCommand(env,{...i,type:2,data:{options:[{name:'小说',options:[{name:'通过',options:[{name:'任务',value:source}]}]}]}});assert.match(slash.data.content,/独立审稿流程尚未结束/);assert.equal((await listNovelChapters(db,G,'soyo')).length,0);
 assert.equal((await runManualEditorTick(env)).status,'review_queued');
 assert.equal((await runManualEditorTick(env)).status,'review_pending');
 assert.equal((await runWritingJob(env,fetcher)).status,'draft');assert.equal(calls[2].model,'review-model');
 assert.equal((await runManualEditorTick(env)).status,'revision_queued');job=await readNovelDraft(db,G,'soyo');assert.notEqual(job.jobId,source);
 assert.equal((await runWritingJob(env,fetcher)).status,'draft');assert.equal(calls[3].model,'writer-model');assert.ok(calls[3].brief.editorial_revision);
 assert.equal((await runManualEditorTick(env)).status,'review_queued');
 assert.equal((await runWritingJob(env,fetcher)).status,'draft');assert.equal(calls[4].model,'review-model');
 assert.equal((await runManualEditorTick(env)).reason,'manual_review_pass');
 assert.equal((await runManualEditorTick(env)).status,'human_review');assert.equal((await runWritingJob(env,fetcher)).idle,true);assert.equal(calls.length,5);
 assert.equal((await readManualEditorStatus(env,G)).phase,'human');
 assert.equal((await listNovelChapters(db,G,'soyo')).length,0);
 e=await renderNovelPanel(env,i,'editor');const draft=await click(e,'审稿');assert.equal(button(draft,'批准当前稿件').disabled,false);
 const yes=await click(draft,'批准当前稿件');await click(yes,'确认');
 assert.equal((await listNovelChapters(db,G,'soyo')).length,1);assert.equal(await readNovelDraft(db,G,'soyo'),null);
 assert.equal((await runManualEditorTick(env)).status,'idle');assert.equal((await readDailyStatus(db,G,'soyo')),null);
});

test('manual planner accepts a complete length-marked plan only after exact schema validation, without resubmitting',async()=>{
 const {startManualEditor,manualStartSnapshot,runManualEditorTick,readManualEditorStatus}=await import('./community-novel-manual-editor.mjs');
 const {db,sqlite,env}=await editorialSetup(),s=await manualStartSnapshot(env,G),j=await startManualEditor(env,G,s.chapter,s.jobCount);
 const plan=JSON.stringify({arc:'第一章',chapters:[{chapter:1,goal:'展现社区梗',beats:['引入服主','虚构经历'],hook:'系统谜团'}]});
 let calls=0;const f=async(url,o)=>{calls++;assert.equal(JSON.parse(o.body).max_tokens,8192);return Response.json({choices:[{message:{content:plan},finish_reason:'length'}]});};
 assert.equal((await runWritingJob(env,f)).error,'output_length_limit');
 assert.equal((await runManualEditorTick(env)).status,'writer_queued');
 assert.equal((await runManualEditorTick(env)).status,'writer_queued');
 assert.equal(calls,1);assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM ai_writing_jobs').get().n,2);
 assert.equal((await readNovelDraft(db,G,'soyo')).status,'queued');
 assert.equal((await readManualEditorStatus(env,G)).plan.chapters[0].goal,'展现社区梗');
 assert.equal(sqlite.prepare('SELECT draft FROM ai_writing_jobs WHERE id=?').get(j.planId).draft,plan);
 assert.equal((await listNovelChapters(db,G,'soyo')).length,0);
});
test('manual planner retries one known incomplete response, preserves original and queues original writer only when valid',async()=>{
 const {startManualEditor,manualStartSnapshot,runManualEditorTick,readManualEditorStatus}=await import('./community-novel-manual-editor.mjs');
 const {db,sqlite,env:base}=await editorialSetup(),env={...base,DEVELOPER_DISCORD_USER_ID:M},s=await manualStartSnapshot(env,G),j=await startManualEditor(env,G,s.chapter,s.jobCount);
 const plan=JSON.stringify({arc:'第一章',chapters:[{chapter:1,goal:'展现社区梗',beats:['引入服主','虚构经历'],hook:'系统谜团'}]});
 const partial=plan.slice(0,-8),calls=[];
 const f=async(url,o)=>{const req=JSON.parse(o.body);calls.push(req.max_tokens);return Response.json({choices:[{message:{content:calls.length===1?partial:plan},finish_reason:calls.length===1?'length':'stop'}]});};
 assert.equal((await runWritingJob(env,f)).status,'needs_revision');
 assert.equal((await runManualEditorTick(env)).status,'plan_retry_queued');
 assert.equal((await runManualEditorTick(env)).status,'plan_pending');
 const panel=await renderNovelPanel(env,{type:3,guild_id:G,channel_id:F,member:{user:{id:M}}},'manual_status');
 assert.match(panel.content,/补救 1\/1/);assert.match(panel.content,/唯一一次补救请求/);
 assert.equal((await readNovelDraft(db,G,'soyo')).status,'planning');
 assert.equal(sqlite.prepare('SELECT draft FROM ai_writing_jobs WHERE id=?').get(j.planId).draft,partial);
 assert.equal((await runWritingJob(env,f)).status,'draft');
 assert.deepEqual(calls,[8192,16384]);
 assert.equal((await runManualEditorTick(env)).status,'writer_queued');
 assert.equal((await readNovelDraft(db,G,'soyo')).jobId,j.jobId);
 assert.equal((await readManualEditorStatus(env,G)).planRetried,true);
 assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM ai_writing_jobs').get().n,3);
 assert.equal((await listNovelChapters(db,G,'soyo')).length,0);
});
test('manual planner stops after its one repair attempt; legacy confirmation does not silently authorize extra request',async()=>{
 const {startManualEditor,manualStartSnapshot,runManualEditorTick,readManualEditorStatus}=await import('./community-novel-manual-editor.mjs');
 for(const legacy of [false,true]){
  const {db,sqlite,env:base}=await editorialSetup(),env={...base,DEVELOPER_DISCORD_USER_ID:M},s=await manualStartSnapshot(env,G),j=await startManualEditor(env,G,s.chapter,s.jobCount);
  if(legacy){const prior=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(j.planId).brief);delete prior.manual_plan_retry_limit;prior.max_tokens=4096;sqlite.prepare('UPDATE ai_writing_jobs SET brief=? WHERE id=?').run(JSON.stringify(prior),j.planId);}
  let calls=0;
  const f=async()=>{calls++;return Response.json({choices:[{message:{content:'{"arc":"不完整'},finish_reason:'length'}]});};
  await runWritingJob(env,f);
  if(!legacy){assert.equal((await runManualEditorTick(env)).status,'plan_retry_queued');await runWritingJob(env,f);}
  assert.equal((await runManualEditorTick(env)).status,'manual_plan_failed');
  assert.equal((await runManualEditorTick(env)).status,'manual_plan_failed');
  assert.equal((await runWritingJob(env,f)).idle,true);assert.equal(calls,legacy?1:2);
  assert.equal((await readManualEditorStatus(env,G)).phase,'failed');
  const panel=await renderNovelPanel(env,{type:3,guild_id:G,channel_id:F,member:{user:{id:M}}},'manual_status');
  assert.match(panel.content,/正文：尚未开始（策划未通过）/);assert.doesNotMatch(panel.content,/正文接口错误/);assert.match(panel.content,/策划输出达到 token 上限/);
  assert.equal((await readNovelDraft(db,G,'soyo')).status,'blocked');assert.equal(await rejectNovelDraft(db,G,'soyo',j.jobId),true);
 }
});
test('manual planner retries only non-sensitive known response shape failures, never filter or credential errors',async()=>{
 const {startManualEditor,manualStartSnapshot,runManualEditorTick}=await import('./community-novel-manual-editor.mjs');
 for(const [data,retry] of [
  [{choices:[{message:{content:'{"arc":"missing fields"}'},finish_reason:'stop'}]},true],
  [{choices:[{message:{content:null,reasoning_content:'thought'},finish_reason:'length'}]},true],
  [{choices:[{message:{content:'refused'},finish_reason:'content_filter'}]},false],
  [{choices:[{message:{content:'fake-key'},finish_reason:'stop'}]},false]
 ]){
  const {db,env}=await editorialSetup(),s=await manualStartSnapshot(env,G);await startManualEditor(env,G,s.chapter,s.jobCount);
  await runWritingJob(env,async()=>Response.json(data));
  assert.equal((await runManualEditorTick(env)).status,retry?'plan_retry_queued':'manual_plan_failed');
  assert.equal((await listNovelChapters(db,G,'soyo')).length,0);
 }
});

test('failed and unknown manual planner outcomes only permit explicit exact-job release; old confirmation cannot start again',async()=>{
 const {startManualEditor,manualStartSnapshot,runManualEditorTick}=await import('./community-novel-manual-editor.mjs');
 for(const failure of ['503','unknown']){
  const {db,sqlite,env:base}=await editorialSetup(),env={...base,COMMUNITY_NOVEL_DAILY_PLAN_ENABLED:'0',COMMUNITY_NOVEL_AUTO_REVIEW_ENABLED:'0'};
  const snapshot=await manualStartSnapshot(env,G);
  const started=await startManualEditor(env,G,snapshot.chapter,snapshot.jobCount);assert.ok(started.planId);
  let requests=0;const f=async()=>{requests++;if(failure==='unknown')throw Error('timeout');return new Response('unavailable',{status:503});};
  const r=await runWritingJob(env,f);assert.equal(r.status,failure==='unknown'?'unknown':'blocked');
  assert.equal((await runManualEditorTick(env)).status,'manual_plan_failed');assert.equal((await runManualEditorTick(env)).status,'manual_plan_failed');
  const job=await readNovelDraft(db,G,'soyo');assert.equal(job.status,r.status);assert.match(job.error,/manual_plan_/);
  assert.equal(await rejectNovelDraft(db,G,'soyo',started.planId),false);assert.equal(await rejectNovelDraft(db,G,'soyo',started.jobId),true);
  assert.equal((await startManualEditor(env,G,snapshot.chapter,snapshot.jobCount)).status,'stale_or_busy');
  assert.equal((await runWritingJob(env,f)).idle,true);assert.equal(requests,1);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM ai_writing_jobs').get().n,2);
  assert.ok((await manualStartSnapshot(env,G)).jobCount>snapshot.jobCount);
 }
});
test('manual editor never adopts existing pending manuscript, hijacks daily batches or sells a stale authorization',async()=>{
 const {startManualEditor,manualStartSnapshot,runManualEditorTick}=await import('./community-novel-manual-editor.mjs');
 const {db,sqlite,env:base}=await editorialSetup(),env={...base,COMMUNITY_NOVEL_DAILY_PLAN_ENABLED:'0',COMMUNITY_NOVEL_AUTO_REVIEW_ENABLED:'0'};
 let s=await manualStartSnapshot(env,G);const legacy=await queueNovelChapter(db,G,'soyo');complete(sqlite,legacy.jobId,make());
 assert.equal((await startManualEditor(env,G,s.chapter,s.jobCount)).status,'stale_or_busy');
 assert.equal((await runManualEditorTick(env)).status,'idle');assert.equal((await readNovelDraft(db,G,'soyo')).raw,make());
 await rejectNovelDraft(db,G,'soyo',legacy.jobId);
 // An active daily batch with no pending job must still reject manual entry.
 sqlite.prepare("INSERT INTO community_novel_daily_runs(guild_id,novel_id,day,start_chapter,target_chapter,publish_at,created_at,status) VALUES(?,?,?,?,?,?,?,'active')").run(G,'soyo','2027-01-01',0,3,Date.now(),Date.now());
 assert.equal((await manualStartSnapshot(env,G)).status,'daily_active');
 sqlite.prepare("UPDATE community_novel_daily_runs SET status='complete'").run();
 s=await manualStartSnapshot(env,G);const m=await startManualEditor(env,G,s.chapter,s.jobCount);
 const card=await applyNpc(db,G,'soyo',T,{alias:'授权群友',personality:'谨慎',voice:'直率',role:'协作者'});await confirmNpc(db,G,'soyo',T,card.revision);
 let calls=0;assert.equal((await runWritingJob(env,async()=>{calls++;throw Error('forbidden');})).idle,true);
 assert.equal((await runManualEditorTick(env)).status,'manual_plan_failed');
 assert.equal((await readNovelDraft(db,G,'soyo')).status,'blocked');assert.equal(calls,0);
 assert.equal(await rejectNovelDraft(db,G,'soyo',m.jobId),true);
});
test('manual independent review failures preserve the exact manuscript and never trigger automatic approval or another request',async()=>{
 const {startManualEditor,manualStartSnapshot,runManualEditorTick,readManualEditorStatus}=await import('./community-novel-manual-editor.mjs');
 const {db,sqlite,env}=await editorialSetup(); // even ALL auto-review/approve/revise flags on, manual means no auto approval
 const s=await manualStartSnapshot(env,G),j=await startManualEditor(env,G,s.chapter,s.jobCount);
 const plan=JSON.stringify({arc:'第一章',chapters:[{chapter:1,goal:'呈现社区梗',beats:['引入服主','虚构经历'],hook:'系统谜团'}]});
 let calls=0;const f=async()=>{calls++;if(calls===3)return new Response('unavailable',{status:503});return Response.json({choices:[{message:{content:calls===1?plan:make()},finish_reason:'stop'}]});};
 await runWritingJob(env,f);await runManualEditorTick(env);
 await runWritingJob(env,f);await runManualEditorTick(env);
 await runWritingJob(env,f);assert.equal((await runManualEditorTick(env)).reason,'http_503');
 assert.equal((await readManualEditorStatus(env,G)).writerStatus,'draft');
 assert.equal((await readManualEditorStatus(env,G)).phase,'human');
 assert.equal((await readNovelDraft(db,G,'soyo')).raw,make());
 assert.equal((await runWritingJob(env,f)).idle,true);assert.equal(calls,3);
 assert.equal((await listNovelChapters(db,G,'soyo')).length,0);
 const owner={...env,DEVELOPER_DISCORD_USER_ID:M},i={type:3,guild_id:G,channel_id:F,member:{user:{id:M}}};
 await assert.rejects(approveNovelChapter(db,G,'soyo',j.jobId,make()),/manual_editor_override_required/);
 await assert.rejects(approveNovelChapter(db,G,'soyo',j.jobId,make(),{manualOverrideReason:'wrong_reason'}),/manual_editor_override_required/);
 const slash=await handleNovelCommand(owner,{...i,type:2,data:{options:[{name:'小说',options:[{name:'通过',options:[{name:'任务',value:j.jobId}]}]}]}});assert.match(slash.data.content,/必须从「审稿」按钮/);
 const pick=(p,label)=>p.components.flatMap(r=>r.components).find(b=>b.label===label);
 const click=async(custom_id)=>handleNovelPanelInteraction(owner,{...i,data:{custom_id}});
 const draft=await renderNovelPanel(owner,i,'draft',1),approve=pick(draft,'批准当前稿件');assert.ok(approve&&!approve.disabled);
 const warning=await click(approve.custom_id);assert.match(warning.content,/此次批准是人工决定/);
 const confirm=pick(warning,'确认');assert.match(confirm.custom_id,/approve_override_yes/);
 const normal=await click(approve.custom_id.replace(':approve:',':approve_yes:'));assert.doesNotMatch(normal.content,/已写入正式小说档案/);
 assert.equal((await listNovelChapters(db,G,'soyo')).length,0);
 const result=await click(confirm.custom_id);assert.match(result.content,/已人工批准/);assert.equal((await listNovelChapters(db,G,'soyo')).length,1);
 const repeat=await click(confirm.custom_id);assert.match(repeat.content,/稿件或风险提示已变化/);
 assert.equal((await listNovelChapters(db,G,'soyo')).length,1);
 assert.equal((await runManualEditorTick(env)).status,'idle');
});
test('manual revision lineage cannot generate a second revision even when the second reviewer requests it',async()=>{
 const {startManualEditor,manualStartSnapshot,runManualEditorTick,readManualEditorStatus}=await import('./community-novel-manual-editor.mjs');
 const {db,env}=await editorialSetup();
 const s=await manualStartSnapshot(env,G);await startManualEditor(env,G,s.chapter,s.jobCount);
 const plan=JSON.stringify({arc:'第一章',chapters:[{chapter:1,goal:'群梗',beats:['引入服主','虚构经历'],hook:'系统谜团'}]});
 let calls=0;const f=async()=>{calls++;return Response.json({choices:[{message:{content:calls===1?plan:[3,5].includes(calls)?reviewRevise():make()},finish_reason:'stop'}]});};
 for(let k=0;k<5;k++){await runWritingJob(env,f);await runManualEditorTick(env);}
 assert.equal((await readManualEditorStatus(env,G)).reason,'revision_limit');
 assert.equal((await runManualEditorTick(env)).status,'human_review');assert.equal((await runWritingJob(env,f)).idle,true);assert.equal(calls,5);
 assert.equal((await listNovelChapters(db,G,'soyo')).length,0);
});

test('continuity opt-in does not mutate or require metadata from a legacy pending draft',async()=>{
 const {db,sqlite}=setup();const G='987654321098765432';
 await createNovel(db,G,'soyo');const old=await queueNovelChapter(db,G,'soyo');
 const before=sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(old.jobId).brief;
 assert.equal(JSON.parse(before).continuity,undefined);
 await assert.rejects(setContinuitySetting(db,G,'soyo',{enabled:true,expectedRevision:0,expectedChapter:0,editorApproved:true}),/busy/);
 assert.equal(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(old.jobId).brief,before);
 complete(sqlite,old.jobId);await approveNovelChapter(db,G,'soyo',old.jobId,make());
 assert.equal((await readForeshadowingLedger(db,G,'soyo')).rows.length,0);
 const enabled=await setContinuitySetting(db,G,'soyo',{enabled:true,expectedRevision:0,expectedChapter:1,editorApproved:true});assert.equal(enabled.enabled,true);
 assert.equal(await readApprovedOutline(db,G,'soyo'),null);
 const next=await queueNovelChapter(db,G,'soyo');const brief=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(next.jobId).brief);
 assert.equal(brief.continuity.outline,null);assert.equal(brief.continuity.outline_revision,0);assert.match(brief.requirements,/foreshadowing_events/);
 // Missing metadata is explicit to human reviewers, but never invents ledger entries.
 complete(sqlite,next.jobId,make(2));const review=await readNovelReviewPage(db,G,'soyo',1);assert.equal(review.valid,true);
 assert.equal((await approveNovelChapter(db,G,'soyo',next.jobId,make(2))).foreshadowing_missing,true);
 assert.equal((await readForeshadowingLedger(db,G,'soyo')).rows.length,0);
});
test('tracked candidate stores only proven approval events; next writer uses approved clue, not planning fact',async()=>{
 const {db,sqlite}=setup();const G='987654321098765432';await createNovel(db,G,'soyo');
 const outline={book_goal:'先建立群友熟悉的身份反差',volumes:[{number:1,title:'消失之谜',start_chapter:1,end_chapter:12,goal:'逐步揭开系统规则',beats:['预告某个长期问题']}]};
 await saveApprovedOutline(db,G,'soyo',outline,{editorApproved:true,expectedRevision:0,expectedChapter:0});
 await setContinuitySetting(db,G,'soyo',{enabled:true,expectedRevision:0,expectedChapter:0,editorApproved:true});
 const source=await queueNovelChapter(db,G,'soyo');const brief=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(source.jobId).brief);
 assert.equal(brief.continuity.outline_revision,1);assert.equal(brief.continuity.outline.volume.title,'消失之谜');assert.doesNotMatch(JSON.stringify(brief.canon),/预告某个长期问题/);
 const p=JSON.parse(make());p.foreshadowing_events=[{op:'introduce',label:'无名徽章',question:'它来自何处？',evidence:'正文不含这一段'}];let raw=wrapNovelJson(JSON.stringify(p));complete(sqlite,source.jobId,raw);
 await assert.rejects(approveNovelChapter(db,G,'soyo',source.jobId,raw),/evidence_not_in_body/);
 assert.equal((await listNovelChapters(db,G,'soyo')).length,0);assert.equal((await readForeshadowingLedger(db,G,'soyo')).rows.length,0);
 p.foreshadowing_events[0].evidence='系统提示响起。';raw=wrapNovelJson(JSON.stringify(p));complete(sqlite,source.jobId,raw);
 const editorial=JSON.parse(buildEditorialBrief(brief,raw));assert.equal(editorial.candidate.foreshadowing_events[0].label,'无名徽章');
 await approveNovelChapter(db,G,'soyo',source.jobId,raw);
 const ledger=(await readForeshadowingLedger(db,G,'soyo')).rows;assert.equal(ledger[0].id,'F-000001');assert.equal(ledger[0].introduced_chapter,1);
 const next=await queueNovelChapter(db,G,'soyo');const nextBrief=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(next.jobId).brief);
 assert.ok(nextBrief.continuity.ledger.some(v=>v.id==='F-000001'));
 const p2=JSON.parse(make(2));p2.foreshadowing_events=[{op:'resolve',id:'F-000001',evidence:'系统提示响起。'}];raw=JSON.stringify(p2);complete(sqlite,next.jobId,raw);
 await approveNovelChapter(db,G,'soyo',next.jobId,raw);
 assert.deepEqual((await readForeshadowingHistory(db,G,'soyo','F-000001')).rows.map(x=>x.state),['introduced','resolved']);
 assert.equal((await readForeshadowingLedger(db,'other','soyo')).rows.length,0);
});

test('tracked daily plan remains advice and next chapter sees real approved clue while active batch forbids outline changes',async()=>{
 const {db,sqlite,env:base}=await editorialSetup();
 const env={...base,COMMUNITY_NOVEL_DAILY_ENABLED:'1',COMMUNITY_NOVEL_DAILY_PLAN_ENABLED:'1',COMMUNITY_NOVEL_DAILY_CHAPTERS:'2',COMMUNITY_NOVEL_AUTO_REVIEW_ENABLED:'0'};
 const outline={book_goal:'先建立群友熟悉的身份反差',volumes:[{number:1,title:'消失之谜',start_chapter:1,end_chapter:12,goal:'逐步揭开系统规则',beats:['预告某个长期问题']}]};
 await saveApprovedOutline(db,G,'soyo',outline,{editorApproved:true,expectedRevision:0,expectedChapter:0});
 await setContinuitySetting(db,G,'soyo',{enabled:true,expectedRevision:0,expectedChapter:0,editorApproved:true});
 const now=Date.UTC(2027,0,1,10),tick=()=>runNovelDailyTick(env,{now});
 const plan=await tick();assert.equal(plan.status,'plan_queued');
 const b=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(plan.jobId).brief);
 assert.equal(b.continuity.outline_revision,1);assert.match(b.requirements,/长期大纲/);
 await assert.rejects(setContinuitySetting(db,G,'soyo',{enabled:false,expectedRevision:1,expectedChapter:0,editorApproved:true,blockDaily:true}),/busy/);
 await assert.rejects(saveApprovedOutline(db,G,'soyo',{...outline,book_goal:'另一个未来方向'},{editorApproved:true,expectedRevision:1,expectedChapter:0,blockDaily:true}),/busy/);
 complete(sqlite,plan.jobId,plannedRaw());const first=await tick();assert.equal(first.status,'queued');
 const writer=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(first.jobId).brief);
 assert.equal(writer.continuity.outline_revision,1);assert.equal(writer.daily_plan.chapter,1);
 const p=JSON.parse(make(1));p.foreshadowing_events=[{op:'introduce',label:'系统提示来源',question:'谁最早发出提示？',evidence:'系统提示响起。'}];const raw=JSON.stringify(p);
 complete(sqlite,first.jobId,raw);await approveNovelChapter(db,G,'soyo',first.jobId,raw);
 const second=await tick();assert.equal(second.status,'queued');
 const next=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(second.jobId).brief);
 assert.equal(next.daily_plan.chapter,2);assert.equal(next.continuity.outline_revision,1);assert.ok(next.continuity.ledger.some(v=>v.id==='F-000001'));
 assert.equal((await readApprovedOutline(db,G,'soyo')).revision,1);
});

test('AI pass cannot auto-approve missing or invalid tracked metadata, while legacy does not require the field',async()=>{
 for(const mode of ['missing','unknown-id','unknown-schema']){
  const {db,sqlite,env:base}=await editorialSetup();
  const env={...base,COMMUNITY_NOVEL_AUTO_REVIEW_ENABLED:'1',COMMUNITY_NOVEL_AUTO_APPROVE_ENABLED:'1'};
  await setContinuitySetting(db,G,'soyo',{enabled:true,expectedRevision:0,expectedChapter:0,editorApproved:true});
  const q=await queueNovelChapter(db,G,'soyo'),candidate=JSON.parse(make());
  if(mode==='unknown-id')candidate.foreshadowing_events=[{op:'advance',id:'F-999999',evidence:'系统提示响起。'}];
  const raw=JSON.stringify(candidate);complete(sqlite,q.jobId,raw);
  if(mode==='unknown-schema'){
   const brief=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(q.jobId).brief);brief.continuity.schema_version=2;
   sqlite.prepare('UPDATE ai_writing_jobs SET brief=? WHERE id=?').run(JSON.stringify(brief),q.jobId);
   await assert.rejects(approveNovelChapter(db,G,'soyo',q.jobId,raw),/invalid_continuity_brief/);continue;
  }
  const r=await runEditorialTick(env,G,'soyo',q.jobId);assert.equal(r.status,'review_queued');
  const status=await readEditorialStatus(db,G,'soyo',q.jobId);
  const review=JSON.stringify({verdict:'pass',checks:{continuity:true,characters:true,consent:true,decisions:true,prose:true,canon:true,preview:true},issues:[],risk_flags:[]});
  complete(sqlite,status.reviewJobId,review);
  const result=await runEditorialTick(env,G,'soyo',q.jobId);
  assert.equal(result.status,'human_review');assert.equal(result.reason,mode==='missing'?'continuity_metadata_missing':'continuity_candidate_invalid');
  assert.equal((await listNovelChapters(db,G,'soyo')).length,0);assert.equal((await readForeshadowingLedger(db,G,'soyo')).rows.length,0);
 }
});

test('v4 novel style uses verified display names, avoids fake chat and checks immersive prose',async()=>{
 const {db,sqlite}=await editorialSetup(),j=await queueNovelChapter(db,G,'soyo');
 const brief=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(j.jobId).brief);
 assert.equal(brief.writing_skill.version,'soyo-writing-v4-natural-community');
 assert.match(brief.audience_context.boundaries,/不造网名/);assert.match(brief.requirements,/不得新造实际服务器的群友网名/);
 for(const stage of ['planner','writer','reviewer'])assert.match(JSON.stringify(writingSkill(stage)),/假昵称|假名字|假聊天|新造群友/);
 const plain=JSON.parse(make());plain.body='苏幽璃看了一眼聊天界面。'+plain.body;
 assert.deepEqual(obviousProseIssues(plain.body),[]);assert.deepEqual(obviousProseIssues('他说这小说有点虚构。'),[]);
 plain.body='发消息的是个虚构匿名群友“值班打字机”。'+plain.body;
 assert.equal(obviousProseIssues(plain.body).length,1);
 const raw=JSON.stringify(plain),review=JSON.parse(buildEditorialBrief(brief,raw));assert.equal(review.local_prose_warnings.length,1);assert.match(review.review_guidance,/不能判 pass/);
});
test('explicit meta prose cannot auto-approve even if the independent model incorrectly passes; bounded rewrite preserves original',async()=>{
 const {db,sqlite,env}=await editorialSetup(),q=await queueNovelChapter(db,G,'soyo'),bad=JSON.parse(make());
 bad.body='发消息的是虚构匿名群友。'+bad.body;const raw=JSON.stringify(bad);
 complete(sqlite,q.jobId,raw);await runEditorialTick(env,G,'soyo',q.jobId);
 const r=await readEditorialStatus(db,G,'soyo',q.jobId);complete(sqlite,r.reviewJobId,reviewPass());
 const result=await runEditorialTick(env,G,'soyo',q.jobId);assert.equal(result.status,'revision_queued');
 assert.equal(sqlite.prepare('SELECT draft FROM ai_writing_jobs WHERE id=?').get(q.jobId).draft,raw);
 const next=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(result.jobId).brief);assert.match(next.editorial_revision.issues[0],/取消假群友网名/);
 complete(sqlite,result.jobId,raw);await runEditorialTick(env,G,'soyo',result.jobId);
 const r2=await readEditorialStatus(db,G,'soyo',result.jobId);complete(sqlite,r2.reviewJobId,reviewPass());
 assert.equal((await runEditorialTick(env,G,'soyo',result.jobId)).reason,'revision_limit');assert.equal((await listNovelChapters(db,G,'soyo')).length,0);
});

const wrapNovelJson=raw=>'\ufeff  '+String.fromCharCode(96,96,96)+'json\n'+raw+'\n'+String.fromCharCode(96,96,96)+'  ';
test('all novel roles accept only exact bare or singly fenced valid JSON and never extract from prose',()=>{
 const chapter=make(),plan=plannedRaw(),review=reviewPass();
 assert.deepEqual(parseChapter(wrapNovelJson(chapter)),parseChapter(chapter));
 assert.deepEqual(parseDailyPlan(wrapNovelJson(plan),0,2),parseDailyPlan(plan,0,2));
 assert.deepEqual(parseEditorialReview(wrapNovelJson(review)),parseEditorialReview(review));
 const tick=String.fromCharCode(96,96,96);
 for(const bad of [raw=>'解释：'+raw,raw=>raw+'\n后续说明',raw=>tick+'json\n'+raw,raw=>wrapNovelJson(raw)+'\nignored',raw=>raw+raw,raw=>wrapNovelJson(raw)+'\n'+wrapNovelJson(raw),raw=>raw.slice(0,-1),raw=>'['+raw+']']){
  assert.throws(()=>parseChapter(bad(chapter)));
  assert.throws(()=>parseDailyPlan(bad(plan),0,2));
  assert.throws(()=>parseEditorialReview(bad(review)));
 }
 const misleading=JSON.parse(review);misleading.checks.prose=false;
 assert.throws(()=>parseEditorialReview(wrapNovelJson(JSON.stringify(misleading))),/invalid_editorial_review/);
});
test('daily planner raises old queued cap by chapter count, recovers exact complete length result without re-request',async()=>{
 for(const [count,cap] of [[2,8192],[5,12288]]){
  const {db,sqlite,env:base}=await editorialSetup(),env={...base,COMMUNITY_NOVEL_DAILY_ENABLED:'1',COMMUNITY_NOVEL_DAILY_PLAN_ENABLED:'1',COMMUNITY_NOVEL_DAILY_CHAPTERS:String(count),COMMUNITY_NOVEL_AUTO_REVIEW_ENABLED:'0',GEMINI_NOVEL_PLAN_MODEL:'planner-model'};
  const now=Date.UTC(2027,0,1,10),tick=()=>runNovelDailyTick(env,{now}),p=await tick();assert.equal(p.status,'plan_queued');
  // Simulate a queued job made by the old version.
  const brief=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(p.jobId).brief);assert.equal(brief.max_tokens,cap);
  brief.max_tokens=4096;sqlite.prepare('UPDATE ai_writing_jobs SET brief=? WHERE id=?').run(JSON.stringify(brief),p.jobId);
  const raw=wrapNovelJson(plannedRaw(0,count));let calls=0;
  const f=async(url,o)=>{calls++;const req=JSON.parse(o.body);assert.equal(req.max_tokens,cap);assert.equal(req.model,'planner-model');return Response.json({choices:[{message:{content:raw},finish_reason:'length'}]});};
  assert.equal((await runWritingJob(env,f)).error,'output_length_limit');
  assert.equal((await tick()).status,'plan_recovered');assert.equal(await readNovelDraft(db,G,'soyo'),null);
  const next=await tick();assert.equal(next.status,'queued');assert.equal(calls,1);
  const prior=sqlite.prepare('SELECT status,draft,error FROM ai_writing_jobs WHERE id=?').get(p.jobId);
  assert.equal(prior.status,'draft');assert.equal(prior.draft,raw);assert.equal(prior.error,'');
  assert.equal(JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(next.jobId).brief).daily_plan.chapter,1);
  assert.deepEqual(await listNovelChapters(db,G,'soyo'),[]);
 }
});
test('daily planner rejects partial, mismatched and revoked length-marked plan results without extra requests',async()=>{
 for(const mode of ['partial','wrong_target','revoked']){
  const {db,sqlite,env:base}=await editorialSetup(),env={...base,COMMUNITY_NOVEL_DAILY_ENABLED:'1',COMMUNITY_NOVEL_DAILY_PLAN_ENABLED:'1',COMMUNITY_NOVEL_DAILY_CHAPTERS:'2'};
  if(mode==='revoked'){const p=await applyNpc(db,G,'soyo','npc-user',npc);await confirmNpc(db,G,'soyo','npc-user',p.revision);}
  const now=Date.UTC(2027,0,1,10),tick=()=>runNovelDailyTick(env,{now}),p=await tick(),raw=mode==='partial'?plannedRaw().slice(0,-1):mode==='wrong_target'?plannedRaw(0,1):wrapNovelJson(plannedRaw());
  let calls=0;const f=async()=>{calls++;return Response.json({choices:[{message:{content:raw},finish_reason:'length'}]});};await runWritingJob(env,f);
  if(mode==='revoked')await withdrawNpc(db,G,'soyo','npc-user');
  assert.equal((await tick()).status,'plan_human_review');
  assert.equal(await readNovelDraft(db,G,'soyo'),null);assert.equal((await runWritingJob(env,f)).idle,true);assert.equal(calls,1);
  assert.equal(sqlite.prepare('SELECT draft FROM ai_writing_jobs WHERE id=?').get(p.jobId).draft,raw);
 }
});
test('manual pipeline recovers complete fenced chapter and strict review length results, preserves raw, waits for human',async()=>{
 const {startManualEditor,manualStartSnapshot,runManualEditorTick,readManualEditorStatus}=await import('./community-novel-manual-editor.mjs');
 const {db,sqlite,env}=await editorialSetup(),s=await manualStartSnapshot(env,G),j=await startManualEditor(env,G,s.chapter,s.jobCount);
 const plan=wrapNovelJson(plannedRaw(0,1)),chapter=wrapNovelJson(make()),review=wrapNovelJson(reviewPass()),calls=[];
 const f=async(url,o)=>{const req=JSON.parse(o.body);calls.push(req.max_tokens);return Response.json({choices:[{message:{content:[plan,chapter,review][calls.length-1]},finish_reason:calls.length===1?'stop':'length'}]});};
 await runWritingJob(env,f);assert.equal((await runManualEditorTick(env)).status,'writer_queued');
 assert.equal((await runWritingJob(env,f)).status,'needs_revision');assert.equal((await runManualEditorTick(env)).status,'writer_recovered');
 assert.equal((await readNovelDraft(db,G,'soyo')).raw,chapter);assert.equal((await readNovelDraft(db,G,'soyo')).status,'draft');
 assert.equal((await runManualEditorTick(env)).status,'review_queued');
 const r=await readEditorialStatus(db,G,'soyo',j.jobId);const reviewBrief=JSON.parse(sqlite.prepare('SELECT brief FROM ai_writing_jobs WHERE id=?').get(r.reviewJobId).brief);assert.equal(reviewBrief.max_tokens,8192);
 reviewBrief.max_tokens=2048;sqlite.prepare('UPDATE ai_writing_jobs SET brief=? WHERE id=?').run(JSON.stringify(reviewBrief),r.reviewJobId);
 assert.equal((await runWritingJob(env,f)).status,'needs_revision');assert.equal((await runManualEditorTick(env)).status,'review_recovered');
 assert.equal(sqlite.prepare('SELECT draft FROM ai_writing_jobs WHERE id=?').get(r.reviewJobId).draft,review);
 assert.equal((await readEditorialStatus(db,G,'soyo',j.jobId)).report.verdict,'pass');
 assert.deepEqual(await listNovelChapters(db,G,'soyo'),[]);
 assert.equal((await runManualEditorTick(env)).reason,'manual_review_pass');
 assert.equal((await readManualEditorStatus(env,G)).phase,'human');
 assert.deepEqual(calls,[8192,24576,8192]);assert.equal((await runWritingJob(env,f)).idle,true);
 await approveNovelChapter(db,G,'soyo',j.jobId,chapter);
 assert.equal((await readNovelChapter(db,G,'soyo',1)).body,JSON.parse(make()).body);
});
test('automatic chapter recovery keeps partial, wrong-target and non-length errors held and never approves',async()=>{
 for(const mode of ['complete','partial','wrong_target','filtered']){
  const {db,sqlite,env:base}=await editorialSetup(),env={...base,COMMUNITY_NOVEL_DAILY_ENABLED:'1',COMMUNITY_NOVEL_DAILY_CHAPTERS:'1',COMMUNITY_NOVEL_AUTO_REVIEW_ENABLED:'0'};
  const now=Date.UTC(2027,0,1,10),tick=()=>runNovelDailyTick(env,{now}),j=await tick();
  const raw=mode==='partial'?make().slice(0,-1):mode==='wrong_target'?make(2):wrapNovelJson(make());
  let calls=0;const f=async()=>{calls++;return Response.json({choices:[{message:{content:raw},finish_reason:'length'}]});};await runWritingJob(env,f);
  if(mode==='filtered')sqlite.prepare("UPDATE ai_writing_jobs SET error='invalid_response_filtered' WHERE id=?").run(j.jobId);
  const state=await tick();assert.equal(state.status,mode==='complete'?'writer_recovered':'awaiting_job');
  assert.equal((await readNovelDraft(db,G,'soyo')).status,mode==='complete'?'draft':'needs_revision');
  assert.equal((await readNovelDraft(db,G,'soyo')).raw,raw);assert.equal((await runWritingJob(env,f)).idle,true);assert.equal(calls,1);
  assert.deepEqual(await listNovelChapters(db,G,'soyo'),[]);
 }
});
test('length-marked reviews never bypass strict pass, current authorization or approval stage',async()=>{
 for(const mode of ['valid','wrong_pass','partial','withdrawn']){
  const {db,sqlite,env}=await editorialSetup();
  if(mode==='withdrawn'){const p=await applyNpc(db,G,'soyo','npc-user',npc);await confirmNpc(db,G,'soyo','npc-user',p.revision);}
  const j=await queueNovelChapter(db,G,'soyo');complete(sqlite,j.jobId,make());await runEditorialTick(env,G,'soyo',j.jobId);
  let raw=wrapNovelJson(reviewPass());if(mode==='wrong_pass'){const x=JSON.parse(reviewPass());x.checks.prose=false;raw=wrapNovelJson(JSON.stringify(x));}if(mode==='partial')raw=reviewPass().slice(0,-1);
  let calls=0;const f=async()=>{calls++;return Response.json({choices:[{message:{content:raw},finish_reason:'length'}]});};await runWritingJob(env,f);
  if(mode==='withdrawn')await withdrawNpc(db,G,'soyo','npc-user');
  const result=await runEditorialTick(env,G,'soyo',j.jobId);
  assert.equal(result.status,mode==='valid'?'review_recovered':'human_review');
  assert.deepEqual(await listNovelChapters(db,G,'soyo'),[]);assert.equal((await runWritingJob(env,f)).idle,true);assert.equal(calls,1);
  if(mode==='valid'){assert.equal((await runEditorialTick({...env,COMMUNITY_NOVEL_AUTO_APPROVE_ENABLED:'0'},G,'soyo',j.jobId)).reason,'auto_approval_disabled');assert.deepEqual(await listNovelChapters(db,G,'soyo'),[]);}
 }
});


test('413 long-chapter retry creates one starter followed by unnumbered Markdown prose floors; backup reader returns every original character',async()=>{
 const {db,sqlite}=setup();await createNovel(db,G,'soyo');const j=await queueNovelChapter(db,G,'soyo');
 const body='序幕。🌙\n'+('雨声铺满街道，苏幽璃停下思考。\n'.repeat(400))+'尾声。';
 const raw=JSON.stringify({...JSON.parse(make(1)),body});complete(sqlite,j.jobId,raw);await approveNovelChapter(db,G,'soyo',j.jobId,raw);
 const env={CHAT_DB:db,BOT_TOKEN:'fake-token',COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_PUBLISH_ENABLED:'1',COMMUNITY_NOVEL_TEST_GUILD_ID:G,COMMUNITY_NOVEL_FORUM_ID:F};
 let posts=0,request,received=[];const fetcher=async(url,o)=>{if(!o.method)return Response.json({id:F,guild_id:G,type:15});assert.equal(o.headers['Content-Type'],'application/json');assert.ok(new TextEncoder().encode(o.body).length<=FORUM_JSON_MAX_BYTES);
 if(url.endsWith('/messages')){const data=JSON.parse(o.body);assert.ok(data.content.length<=2000);assert.deepEqual(data.allowed_mentions,{parse:[]});received.push(data.content);return Response.json({id:M,channel_id:T});}
 posts++;request=JSON.parse(o.body);assert.equal(request.message.attachments,undefined);return posts===1?new Response('',{status:413}):Response.json({id:T,parent_id:F,message:{id:M}});};
 const first=await publishNovelChapter(env,G,'soyo',1,fetcher,{includeBranchOptions:true});assert.equal(first.status,'rejected');assert.equal(first.error,'discord_http_413');
 const i={type:3,guild_id:G,channel_id:T,message:{id:M},member:{user:{id:M}},data:{custom_id:'novel-public:read-1'}};
 assert.equal(await readPublishedChapterPage(env,i,1,1,{starter:true}),null);
 await publishNovelChapter(env,G,'soyo',1,fetcher);assert.equal(posts,1);assert.equal(await resetRejectedPublication(env,G,'soyo',1),true);
 const published=await publishNovelChapter(env,G,'soyo',1,fetcher,{includeBranchOptions:true});assert.equal(published.status,'published');assert.equal(posts,2);assert.equal(received.join(''),body);assert.equal((await readPublicationFloors(db,G,'soyo',1)).next_index,received.length);
 assert.deepEqual(request.message.embeds,[]);assert.deepEqual(request.message.components,[]);assert.match(request.message.content,/文末参与剧情投票/);assert.doesNotMatch(request.message.content,/明日剧情预告/);
 assert.equal(await readPublishedChapterPage(env,{...i,message:{id:F}},1,1,{starter:true}),null);assert.equal(await readPublishedChapterPage(env,{...i,channel_id:F},1,1,{starter:true}),null);
 assert.equal(await readPublishedChapterPage(env,{...i,guild_id:F},1,1,{starter:true}).catch(()=>null),null);
 let page=await rawHandleNovelPublicInteraction(env,i);assert.match(page.embeds[0].footer.text,/第 1\//);
 let combined=page.embeds[0].description,steps=0;
 while(true){const next=page.components.flatMap(r=>r.components).find(c=>c.label==='下一页');assert.ok(next);if(next.disabled)break;const ids=page.components.flatMap(r=>r.components).map(c=>c.custom_id).filter(Boolean);assert.equal(new Set(ids).size,ids.length);assert.ok(ids.every(id=>id.length<=100));page=await rawHandleNovelPanelInteraction(env,{...i,message:{id:F},data:{custom_id:next.custom_id}});combined+=page.embeds[0].description;assert.ok(++steps<30);}
 assert.equal(combined,body);assert.equal((await readNovelChapter(db,G,'soyo',1)).body,body);
 const denied=await rawHandleNovelPublicInteraction(env,{...i,message:{id:F}});assert.doesNotMatch(denied.content,/序幕/);assert.notEqual(denied.embeds?.[0]?.description,splitPublishedText(body)[0]);
 const other=await rawHandleNovelPanelInteraction(env,{...i,member:{user:{id:F}},data:{custom_id:'novel-panel:'+M+':reader_page:1-1'}});assert.doesNotMatch(other.content,/序幕/);
});

test('long chapter floor rejection resumes only the next unposted floor; unknown floor stays locked and duplicate clicks never repost',async()=>{
 for(const mode of ['rejected','unknown']){
  const {db,sqlite}=setup();await createNovel(db,G,'soyo');const j=await queueNovelChapter(db,G,'soyo');
  const body=('**系统奖励**\n'+('雨声铺满街道，苏幽璃停下思考。🌙\n'.repeat(50))+'\n').repeat(6);
  const raw=JSON.stringify({...JSON.parse(make(1)),body});complete(sqlite,j.jobId,raw);await approveNovelChapter(db,G,'soyo',j.jobId,raw);
  const env={CHAT_DB:db,BOT_TOKEN:'fake-token',COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_PUBLISH_ENABLED:'1',COMMUNITY_NOVEL_TEST_GUILD_ID:G,COMMUNITY_NOVEL_FORUM_ID:F};
  let starters=0,calls=0,sent=[];
  const mock=async(url,o)=>{
   if(!o.method)return Response.json(url.endsWith('/'+T)?{id:T,guild_id:G,parent_id:F,type:11}:{id:F,guild_id:G,type:15});
   if(url.endsWith('/threads')){starters++;return Response.json({id:T,parent_id:F,message:{id:M}});}
   assert.ok(url.endsWith('/'+T+'/messages'));calls++;
   if(calls===2){if(mode==='unknown')throw Error('timeout');return new Response('',{status:429});}
   sent.push(JSON.parse(o.body).content);return Response.json({id:M,channel_id:T});
  };
  const failed=await publishNovelChapter(env,G,'soyo',1,mock);assert.equal(failed.status,mode);assert.equal(failed.thread_id,T);
  assert.equal((await readPublicationFloors(db,G,'soyo',1)).next_index,1);
  await publishNovelChapter(env,G,'soyo',1,mock);assert.equal(calls,2);assert.equal(starters,1);
  assert.equal(await resetRejectedPublication(env,G,'soyo',1),mode==='rejected');
  if(mode==='rejected'){const r=await publishNovelChapter(env,G,'soyo',1,mock);assert.equal(r.status,'published');assert.equal(sent.join(''),body);assert.equal(starters,1);await publishNovelChapter(env,G,'soyo',1,mock);assert.equal(sent.length,splitForumFloors(body).length);}
  else{await publishNovelChapter(env,G,'soyo',1,mock);assert.equal(calls,2);}
 }
});
test('existing compact publication can append full Markdown floors only in its verified original thread',async()=>{
 const {db,sqlite}=setup();await createNovel(db,G,'soyo');const j=await queueNovelChapter(db,G,'soyo');
 const body='**正文**\n'+('正文保留。🌙\n'.repeat(850));const raw=JSON.stringify({...JSON.parse(make(1)),body});complete(sqlite,j.jobId,raw);await approveNovelChapter(db,G,'soyo',j.jobId,raw);
 const env={CHAT_DB:db,BOT_TOKEN:'fake-token',COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_PUBLISH_ENABLED:'1',COMMUNITY_NOVEL_TEST_GUILD_ID:G,COMMUNITY_NOVEL_FORUM_ID:F};
 await initPublicationSchema(db);sqlite.prepare("INSERT INTO community_novel_publications(guild_id,novel_id,chapter_no,forum_id,status,thread_id,message_id,updated_at) VALUES(?,?,?,?,?,?,?,0)").run(G,'soyo',1,F,'published',T,M);
 let sent=[],wrong=true;
 const mock=async(url,o)=>{if(!o.method){if(url.endsWith('/messages/'+M))return Response.json({id:M,channel_id:T,components:[{components:[{custom_id:'novel-public:read-1'}]}]});return Response.json({id:T,parent_id:wrong?T:F,guild_id:G,type:11});}assert.ok(url.endsWith('/'+T+'/messages'));sent.push(JSON.parse(o.body).content);return Response.json({id:M,channel_id:T});};
 await assert.rejects(publishNovelChapter(env,G,'soyo',1,mock,{appendFloors:true}),/mismatch/);assert.equal(sent.length,0);wrong=false;
 assert.equal((await publishNovelChapter(env,G,'soyo',1,mock,{appendFloors:true})).status,'published');assert.equal(sent.join(''),body);
 await publishNovelChapter(env,G,'soyo',1,mock,{appendFloors:true});assert.equal(sent.join(''),body);
});

const T2='567890123456789012',M2='678901234567890123',N1='789012345678901234',N2='890123456789012345';
async function nextLinkFixture(){
 const {env,sqlite}=await forumSetup(),db=env.CHAT_DB;await initPublicationSchema(db);
 const insert=sqlite.prepare('INSERT INTO community_novel_publications(guild_id,novel_id,chapter_no,forum_id,status,thread_id,message_id,updated_at) VALUES(?,?,?,?,?,?,?,0)');
 insert.run(G,'soyo',1,F,'published',T,M);
 return {env,db,sqlite,insert};
}
async function approveSecond(f){
 const j=await queueNovelChapter(f.db,G,'soyo');complete(f.sqlite,j.jobId,make(2));await approveNovelChapter(f.db,G,'soyo',j.jobId,make(2));
 f.insert.run(G,'soyo',2,F,'published',T2,M2);
}
function navMock({failPost=null,failPatch=null,legacy=false,wrongThread=false}={}){
 let posts=0,patches=0,records=new Map(),mode={failPost,failPatch,legacy,wrongThread};
 const fetcher=async(url,o)=>{
  const path=url.split('/api/v10')[1],parts=path.split('/'),thread=parts[2];
  if(!o.method){
   if(parts.length===3)return Response.json({id:thread,guild_id:G,type:11,parent_id:mode.wrongThread?G:F});
   const id=parts[4];
   if(records.has(id)){const value=records.get(id);return Response.json(value);}
   return Response.json({id,channel_id:thread,author:{bot:true},content:'原帖',components:mode.legacy?[{components:[{custom_id:'novel-public:read-1'}]}]:[]});
  }
  assert.equal(o.headers.Authorization,'Bot fake-token');const data=JSON.parse(o.body);assert.deepEqual(data.allowed_mentions,{parse:[]});assert.equal(data.flags,4);
  if(o.method==='POST'){posts++;if(mode.failPost==='timeout')throw Error('timeout');if(mode.failPost===429)return new Response('',{status:429});const id=thread===T?N1:N2;const row={id,channel_id:thread,author:{bot:true},content:data.content,components:data.components||[]};records.set(id,row);return Response.json(row);}
  assert.equal(o.method,'PATCH');patches++;const id=parts[4];assert.equal(id,thread===T?N1:N2);const row={id,channel_id:thread,author:{bot:true},content:data.content,components:data.components||[]};if(mode.failPatch==='lost'){records.set(id,row);throw Error('response lost');}if(mode.failPatch==='timeout')throw Error('timeout');records.set(id,row);return Response.json(row);
 };
 return {fetcher,records,mode,get posts(){return posts;},get patches(){return patches;}};
}
test('automatic last-floor navigation creates one footer then edits its exact message when the next chapter is published',async()=>{
 const f=await nextLinkFixture(),mock=navMock();
 assert.equal((await runNovelNextLinkTick({...f.env,COMMUNITY_NOVEL_PUBLISH_ENABLED:'0'},{fetcher:mock.fetcher})).status,'disabled');
 // Concurrent scheduled invocations share a durable claim.
 await Promise.all([runNovelNextLinkTick(f.env,{now:1000,fetcher:mock.fetcher}),runNovelNextLinkTick(f.env,{now:1000,fetcher:mock.fetcher})]);
 assert.equal(mock.posts,1);assert.match(mock.records.get(N1).content,/当前已是最新章节/);
 assert.equal((await readNovelNextLink(f.db,G,'soyo',1)).message_id,N1);
 await runNovelNextLinkTick(f.env,{now:2000,fetcher:mock.fetcher});assert.equal(mock.posts,1);assert.equal(mock.patches,0);
 await approveSecond(f);
 await runNovelNextLinkTick(f.env,{now:3000,fetcher:mock.fetcher});
 assert.equal(mock.posts,2);assert.equal(mock.patches,1);assert.ok(mock.records.get(N1).content.endsWith(nextChapterText(G,T2)));assert.match(mock.records.get(N2).content,/当前已是最新章节/);
 assert.equal((await readNovelNextLink(f.db,G,'soyo',1)).linked_thread_id,T2);
 await runNovelNextLinkTick(f.env,{now:4000,fetcher:mock.fetcher});assert.equal(mock.posts,2);assert.equal(mock.patches,1);
});
test('navigation waits for complete prose and verified original thread; legacy reader-only starter waits for migration',async()=>{
 const f=await nextLinkFixture(),mock=navMock({legacy:true,wrongThread:true});
 await runNovelNextLinkTick(f.env,{now:1000,fetcher:mock.fetcher});assert.equal(mock.posts,0);mock.mode.wrongThread=false;
 await runNovelNextLinkTick(f.env,{now:2000,fetcher:mock.fetcher});assert.equal(mock.posts,0);
 f.sqlite.prepare('INSERT INTO community_novel_publication_floors(guild_id,novel_id,chapter_no,thread_id,digest,total,next_index) VALUES(?,?,?,?,?,?,?)').run(G,'soyo',1,T,'hash',3,2);
 await runNovelNextLinkTick(f.env,{now:3000,fetcher:mock.fetcher});assert.equal(mock.posts,0);
 f.sqlite.prepare("UPDATE community_novel_publication_floors SET next_index=3 WHERE guild_id=? AND novel_id='soyo'").run(G);
 await runNovelNextLinkTick(f.env,{now:4000,fetcher:mock.fetcher});assert.equal(mock.posts,1);
});
test('unknown next-navigation POST never repeats, whereas explicit 429 can recover at the next bounded tick',async()=>{
 for(const mode of ['timeout',429]){
  const f=await nextLinkFixture(),mock=navMock({failPost:mode});
  await runNovelNextLinkTick(f.env,{now:1000,fetcher:mock.fetcher});assert.equal(mock.posts,1);
  assert.equal((await readNovelNextLink(f.db,G,'soyo',1)).status,mode===429?'create_retry':'create_unknown');
  mock.mode.failPost=null;await runNovelNextLinkTick(f.env,{now:1200,fetcher:mock.fetcher});assert.equal(mock.posts,1);
  await runNovelNextLinkTick(f.env,{now:62000,fetcher:mock.fetcher});assert.equal(mock.posts,mode===429?2:1);
 }
});
test('lost navigation edit response is reconciled in-place without reposting or an extra PATCH',async()=>{
 const f=await nextLinkFixture(),mock=navMock();await runNovelNextLinkTick(f.env,{now:1000,fetcher:mock.fetcher});await approveSecond(f);
 mock.mode.failPatch='lost';await runNovelNextLinkTick(f.env,{now:2000,fetcher:mock.fetcher});
 assert.equal(mock.posts,2);assert.equal(mock.patches,1);assert.equal((await readNovelNextLink(f.db,G,'soyo',1)).status,'edit_unknown');
 await runNovelNextLinkTick(f.env,{now:123000,fetcher:mock.fetcher});assert.equal(mock.posts,2);assert.equal(mock.patches,1);assert.equal((await readNovelNextLink(f.db,G,'soyo',1)).status,'created');
});

test('mobile layout upgrades existing compact chapter in place: preview and ballot move after prose, old body excerpt removed only after footer confirmation',async()=>{
 const f=await nextLinkFixture(),chapter=await readNovelChapter(f.db,G,'soyo',1),options=await readNovelBranchOptions(f.db,G,'soyo',1);
 await openBranchPoll(f.db,G,'soyo',1,1000);
 await readNovelNextLink(f.db,G,'soyo',1);
 f.sqlite.prepare('INSERT INTO community_novel_publication_floors(guild_id,novel_id,chapter_no,thread_id,digest,total,next_index) VALUES(?,?,?,?,?,?,?)').run(G,'soyo',1,T,'hash',3,3);
 f.sqlite.prepare("INSERT INTO community_novel_next_links(guild_id,novel_id,chapter_no,forum_id,thread_id,starter_id,status,message_id,attempts,updated_at) VALUES(?,?,?,?,?,?,'created',?,1,0)").run(G,'soyo',1,F,T,M,N1);
 const records=new Map([
 [M,{id:M,channel_id:T,author:{bot:true},content:'**'+chapterTitle(chapter)+'**\n【系统公告】本章档案已解锁。\n明日剧情预告\n'+chapter.preview,components:[{components:[{custom_id:'novel-public:read-1'}]},...chapterVoteControls(1,options)],embeds:[{description:chapter.body.slice(0,900)}]}],
 [N1,{id:N1,channel_id:T,author:{bot:true},content:nextChapterText(G,null),components:[],embeds:[]}]
 ]);
 const patches=[];
 const fetcher=async(url,o)=>{
  const tail=url.split('/').at(-1);if(!o.method){if(tail===T)return Response.json({id:T,guild_id:G,parent_id:F,type:11});return Response.json(records.get(tail));}
  assert.equal(o.method,'PATCH');assert.ok(records.has(tail));patches.push(tail);const data=JSON.parse(o.body),old=records.get(tail),row={...old,...data};records.set(tail,row);return Response.json(row);
 };
 await runNovelNextLinkTick(f.env,{now:5000,fetcher});
 assert.deepEqual(patches,[N1,M]);assert.equal(records.get(M).content,chapterStarterContent(chapter,true));assert.deepEqual(records.get(M).embeds,[]);assert.deepEqual(records.get(M).components,[]);
 assert.equal(records.get(N1).content,footerContent(chapter,options,nextChapterText(G,null)));assert.deepEqual(records.get(N1).components,chapterVoteControls(1,options));assert.match(footerContent(chapter,options,nextChapterText(G,T2),{closed:true}),/本轮已结束/);assert.deepEqual(chapterVoteControls(1,options,{closed:true}),[]);
 assert.equal(f.sqlite.prepare("SELECT count(*) AS n FROM community_novel_layout_receipts WHERE guild_id=? AND novel_id='soyo' AND chapter_no=1").get(G).n,1);
 const voteEnv={...f.env,COMMUNITY_NOVEL_PARTICIPATION_ENABLED:'1'},i={type:3,guild_id:G,channel_id:T,member:{user:{id:M}},message:{id:N1},data:{custom_id:'novel-branch:2:2'}};
 assert.match((await handleNovelBranchButton(voteEnv,i)).data.content,/已选择 B/);
 assert.match((await handleNovelBranchButton(voteEnv,{...i,message:{id:F}})).data.content,/原始帖子/);
 assert.deepEqual((await readBranchPoll(f.db,G,'soyo',2)).counts,[0,1,0]);
 await runNovelNextLinkTick(f.env,{now:6000,fetcher});assert.deepEqual(patches,[N1,M]);
 // A settled ballot must update this exact footer even without a published next chapter.
 const closed=await settleBranchPoll(f.db,G,'soyo',2,7000,0);assert.equal(closed.status,'settled');
 await runNovelNextLinkTick(f.env,{now:8000,fetcher});
 assert.deepEqual(patches,[N1,M,N1]);
 assert.equal(records.get(N1).content,footerContent(chapter,options,nextChapterText(G,null),{closed:true}));
 assert.deepEqual(records.get(N1).components,[]);
 assert.equal((await readNovelNextLink(f.db,G,'soyo',1)).linked_thread_id,null);
 await runNovelNextLinkTick(f.env,{now:9000,fetcher});assert.deepEqual(patches,[N1,M,N1]);
});

test('footer waits for a real open ballot, closes on a tie, and later links the published chapter without new old-thread replies',async()=>{
 const f=await nextLinkFixture(),chapter=await readNovelChapter(f.db,G,'soyo',1),options=await readNovelBranchOptions(f.db,G,'soyo',1),mock=navMock();
 mock.records.set(M,{id:M,channel_id:T,author:{bot:true},content:chapterStarterContent(chapter,true),components:[],embeds:[{description:chapter.body}]});
 await runNovelNextLinkTick(f.env,{now:1000,fetcher:mock.fetcher});
 assert.match(mock.records.get(N1).content,/尚未开放/);assert.deepEqual(mock.records.get(N1).components,[]);
 await openBranchPoll(f.db,G,'soyo',1,2000);
 await runNovelNextLinkTick(f.env,{now:3000,fetcher:mock.fetcher});assert.equal(mock.posts,1);assert.deepEqual(mock.records.get(N1).components,chapterVoteControls(1,options));
 await voteBranchPoll(f.db,G,'soyo',2,T,1);await voteBranchPoll(f.db,G,'soyo',2,M,2);
 assert.equal((await settleBranchPoll(f.db,G,'soyo',2,4000,0)).status,'tie');
 await runNovelNextLinkTick(f.env,{now:5000,fetcher:mock.fetcher});assert.equal(mock.posts,1);assert.deepEqual(mock.records.get(N1).components,[]);assert.match(mock.records.get(N1).content,/本轮已结束/);
 assert.equal((await readNovelNextLink(f.db,G,'soyo',1)).linked_thread_id,null);
 // Resolve the tie explicitly within the fake database, then publish the second chapter.
 await resolveBranchTie(f.db,G,'soyo',2,1);
 await approveSecond(f);
 await runNovelNextLinkTick(f.env,{now:6000,fetcher:mock.fetcher});assert.equal(mock.posts,2);assert.ok(mock.records.get(N1).content.endsWith(nextChapterText(G,T2)));assert.deepEqual(mock.records.get(N1).components,[]);
 const count=mock.patches;await runNovelNextLinkTick(f.env,{now:7000,fetcher:mock.fetcher});assert.equal(mock.patches,count);
});

test('real-D1-shaped batch rejects application wrappers; enabled pinned catalog refreshes published chapter in-place',async()=>{
 const s=await managedSetup(),{db,sqlite,fetcher,edits,sent}=s;
 // D1 uses native D1PreparedStatement instances. The permissive old SQLite
 // mock accidentally accepted a wrapper with only run(), masking the live error.
 const native=new WeakSet();
 const strict={prepare(sql){const st=db.prepare(sql);native.add(st);return st;},async batch(items){if(items.some(st=>!native.has(st)))throw Error('D1_ERROR non-native batch statement');return db.batch(items);}};
 const env={...s.env,CHAT_DB:strict},now=Date.parse('2027-01-01T20:39:00+08:00');
 await setManagedForum(env,G,true);
 const tick=()=>runManagedForumTick(env,{now,fetcher});
 for(let i=0;i<10;i++){const r=await tick();assert.notEqual(r.status,'failed');}
 const home=(await readManagedForum(env,G)).posts.find(p=>p.slot==='home');
 assert.equal(home.status,'published');assert.equal((await readManagedForum(env,G)).pinState,'pinned');assert.equal(sent.length,4);
 const j=await queueNovelChapter(db,G,'soyo');complete(sqlite,j.jobId,make());await approveNovelChapter(db,G,'soyo',j.jobId,make());
 await initPublicationSchema(db);sqlite.prepare("INSERT INTO community_novel_publications(guild_id,novel_id,chapter_no,forum_id,status,thread_id,message_id,updated_at) VALUES(?,'soyo',1,?,'published',?,?,?)").run(G,F,T,M,now);
 assert.equal((await tick()).status,'refreshed');
 const latest=(await readManagedForum(env,G)).posts.find(p=>p.slot==='home');
 assert.equal(latest.thread_id,home.thread_id);assert.equal(latest.message_id,home.message_id);assert.equal(latest.error,null);assert.match(latest.rendered,/已公开 1 章/);assert.match(latest.rendered,new RegExp(T));assert.doesNotMatch(latest.rendered,/剧情回顾 · 已公开正文摘录/);assert.equal(sent.length,4);
 assert.equal(edits.at(-1).thread,home.thread_id);
});

test('only explicitly missing legacy polls with a verified chapter footer retire; no repeated GET or POST',async()=>{
 const {env,db,sqlite,fetcher,sent,edits}=await managedSetup();
 const j=await queueNovelChapter(db,G,'soyo');complete(sqlite,j.jobId,make());await approveNovelChapter(db,G,'soyo',j.jobId,make());
 await initPublicationSchema(db);sqlite.prepare("INSERT INTO community_novel_publications(guild_id,novel_id,chapter_no,forum_id,status,thread_id,message_id,updated_at) VALUES(?,'soyo',1,?,'published',?,?,0)").run(G,F,T,M);
 await openBranchPoll(db,G,'soyo',1,1000);await voteBranchPoll(db,G,'soyo',2,T,2);
 await setManagedForum(env,G,true);
 let now=Date.now(),oldGets=0,error=404,code=10003,homeMissing=false;
 const oldThread='600000000000000011',oldMessage='600000000000000012',footer='600000000000000013';
 let homeThread;
 const requests=async(url,o)=>{
  if(url.endsWith('/channels/'+oldThread)){
   assert.equal(o.method,'GET');oldGets++;return Response.json({code},{status:error});
  }
  if(homeMissing&&url.endsWith('/channels/'+homeThread)&&o.method==='GET')return Response.json({code:10003},{status:404});
  return fetcher(url,o);
 };
 const tick=()=>runManagedForumTick(env,{fetcher:requests,now});
 for(let k=0;k<14;k++)await tick();
 homeThread=(await readManagedForum(env,G)).posts.find(p=>p.slot==='home').thread_id;
 assert.equal(sent.length,4);
 sqlite.prepare("INSERT INTO community_novel_forum_posts(guild_id,forum_id,slot,status,thread_id,message_id,rendered,updated_at) VALUES(?,?,'poll-2','published',?,?,'legacy',0)").run(G,F,oldThread,oldMessage);
 const old=async()=>(await readManagedForum(env,G)).posts.find(p=>p.slot==='poll-2');
 assert.equal((await tick()).status,'refresh_blocked');assert.equal((await old()).status,'published');assert.equal((await old()).error,'discord_http_404_10003');
 await readNovelNextLink(db,G,'soyo',1);
 sqlite.prepare("INSERT INTO community_novel_next_links(guild_id,novel_id,chapter_no,forum_id,thread_id,starter_id,status,message_id,attempts,updated_at) VALUES(?,?,?,?,?,?,'created',?,1,0)").run(G,'soyo',1,F,T,M,footer);
 sqlite.prepare("INSERT INTO community_novel_layout_receipts(guild_id,novel_id,chapter_no,thread_id,starter_id,footer_id,updated_at) VALUES(?,?,?,?,?,?,0)").run(G,'soyo',1,T,M,footer);
 now+=301000;error=403;code=50013;
 for(let k=0;k<8;k++)await tick();
 assert.equal((await old()).status,'published');assert.equal((await old()).error,'discord_http_403_50013');
 now+=301000;error=404;code=10003;
 let result;
 for(let k=0;k<8;k++){result=await tick();if(result.status==='retired_legacy_poll')break;}
 assert.equal(result.status,'retired_legacy_poll');
 const retired=await old();assert.equal(retired.status,'retired');assert.equal(retired.error,'discord_http_404_10003');assert.equal(retired.thread_id,oldThread);assert.equal(retired.message_id,oldMessage);
 const tries=oldGets;
 for(let k=0;k<8;k++){now+=301000;assert.equal((await tick()).status,'up_to_date');}
 assert.equal(oldGets,tries);assert.equal(sent.length,4);assert(!edits.some(x=>x.thread===oldThread));
 assert.deepEqual((await readBranchPoll(db,G,'soyo',2)).counts,[0,1,0]);
 const home=await managedForumPayload(env,G,'home');assert.ok(home.components.flatMap(r=>r.components).some(c=>c.label==='文末投票'&&c.url.endsWith('/'+T+'/'+footer)));
 assert.match((await monitor(env)).content,/已退役 1，待处理 0/);
 // A permanent post with the same HTTP response must still be a visible error.
 homeMissing=true;sqlite.prepare("UPDATE community_novel_forum_posts SET rendered='stale' WHERE guild_id=? AND forum_id=? AND slot='home'").run(G,F);
 assert.equal((await tick()).status,'refresh_blocked');
 const homeState=(await readManagedForum(env,G)).posts.find(p=>p.slot==='home');
 assert.equal(homeState.status,'published');assert.equal(homeState.error,'discord_http_404_10003');
});

test('editor can explicitly re-review the unchanged draft once after a definite reasoning-only response, never unknown or repeated',async()=>{
 const {db,sqlite,env:base}=await editorialSetup(),env={...base,COMMUNITY_NOVEL_FORUM_ID:F,DEVELOPER_DISCORD_USER_ID:M},editor={type:3,guild_id:G,channel_id:F,member:{user:{id:M}}};
 const {jobId}=await queueNovelChapter(db,G,'soyo');complete(sqlite,jobId,make());
 await runEditorialTick(env,G,'soyo',jobId);
 const old=await readEditorialStatus(db,G,'soyo',jobId);
 const pick=(p,label)=>p.components.flatMap(r=>r.components).find(b=>b.label===label);
 let calls=0;
 const reasoning=async()=>{calls++;return Response.json({choices:[{message:{content:'',reasoning_content:'private thought'},finish_reason:'length'}]});};
 await runWritingJob(env,reasoning);
 assert.equal((await readEditorialStatus(db,G,'soyo',jobId)).error,'invalid_response_reasoning_only');
 assert.equal((await runEditorialTick(env,G,'soyo',jobId)).reason,'invalid_response_reasoning_only');
 assert.equal((await runWritingJob(env,reasoning)).idle,true);
 const panel=await renderNovelPanel(env,editor,'draft',1),button=pick(panel,'仅重试 AI 审稿');assert.ok(button);
 const click=custom_id=>handleNovelPanelInteraction(env,{...editor,data:{custom_id}});
 const confirm=await click(button.custom_id);assert.match(confirm.content,/同一原稿额外请求一次/);
 assert.equal((await readEditorialStatus(db,G,'soyo',jobId)).reviewJobId,old.reviewJobId);
 const yes=pick(confirm,'确认');assert.ok(yes);
 const denied=await handleNovelPanelInteraction(env,{...editor,member:{user:{id:T}},data:{custom_id:yes.custom_id}});assert.match(denied.content,/不属于你|权限|未开放/);
 assert.match((await click(yes.custom_id)).content,/同一原稿的补审已排队/);
 const retry=await readEditorialStatus(db,G,'soyo',jobId);assert.match(retry.reviewJobId,/^novel-review-retry-/);assert.equal(retry.status,'queued');
 assert.equal((await readNovelDraft(db,G,'soyo')).raw,make());
 assert.equal(sqlite.prepare('SELECT error FROM ai_writing_jobs WHERE id=?').get(old.reviewJobId).error,'invalid_response_reasoning_only');
 assert.match((await click(yes.custom_id)).content,/已变化|不允许重试/);
 let request;await runWritingJob(env,async(url,o)=>{request=JSON.parse(o.body);return reasoning();});
 assert.equal(request.model,'review-model');assert.equal(request.max_tokens,16384);assert.equal(JSON.parse(request.messages[1].content).candidate.body,JSON.parse(make()).body);
 assert.equal(calls,2);assert.equal((await runEditorialTick(env,G,'soyo',jobId)).reason,'invalid_response_reasoning_only');
 assert.equal(pick(await renderNovelPanel(env,editor,'draft',1),'仅重试 AI 审稿'),undefined);
 assert.equal((await runWritingJob(env,reasoning)).idle,true);
 assert.equal((await listNovelChapters(db,G,'soyo')).length,0);
 const other=await editorialSetup();const j=await queueNovelChapter(other.db,G,'soyo');complete(other.sqlite,j.jobId,make());await runEditorialTick(other.env,G,'soyo',j.jobId);
 const r=await readEditorialStatus(other.db,G,'soyo',j.jobId);
 other.sqlite.prepare("UPDATE ai_writing_jobs SET status='unknown',error='network_result_unknown_may_be_billed' WHERE id=?").run(r.reviewJobId);
 assert.equal(pick(await renderNovelPanel({...other.env,DEVELOPER_DISCORD_USER_ID:M},editor,'draft',1),'仅重试 AI 审稿'),undefined);
});
test('confirmed reasoning-only re-review still follows strict independent review and risk gates',async()=>{
 const {db,sqlite,env}=await editorialSetup();const j=await queueNovelChapter(db,G,'soyo');complete(sqlite,j.jobId,make());
 await runEditorialTick(env,G,'soyo',j.jobId);const old=await readEditorialStatus(db,G,'soyo',j.jobId);
 await runWritingJob(env,async()=>Response.json({choices:[{message:{content:'',reasoning_content:'thought'},finish_reason:'length'}]}));
 const {retryReasoningOnlyReview}=await import('./community-novel-editorial.mjs');
 assert.equal(await retryReasoningOnlyReview(env,F,'soyo',j.jobId,old.reviewJobId),false);
 assert.equal(await retryReasoningOnlyReview(env,G,'soyo',j.jobId,old.reviewJobId),true);
 await runWritingJob(env,async()=>Response.json({choices:[{message:{content:JSON.stringify({verdict:'human',checks:editorialChecks,issues:[],risk_flags:['需要人工确认']})},finish_reason:'stop'}]}));
 assert.equal((await runEditorialTick(env,G,'soyo',j.jobId)).reason,'editorial_risk');
 assert.equal((await listNovelChapters(db,G,'soyo')).length,0);
 assert.equal((await readNovelDraft(db,G,'soyo')).raw,make());
});
