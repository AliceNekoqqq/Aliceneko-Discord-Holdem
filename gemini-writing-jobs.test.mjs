import test from 'node:test';
import assert from 'node:assert/strict';
import {runWritingJob} from './gemini-writing-jobs.mjs';
function fake(id='task',purpose='写作',max_tokens=3000,fields={}){const job={id,brief:JSON.stringify({purpose,requirements:'JSON',locked_facts:['事实'],max_tokens,...fields})},state={claimed:false,result:null};return {state,prepare(sql){return {bind(...args){this.args=args;return this;},async first(){return state.claimed?null:job;},async run(){if(sql.includes("SET status='requesting'")){if(state.claimed)return {meta:{changes:0}};state.claimed=true;return {meta:{changes:1}};}if(sql.includes('SET status=?,draft'))state.result=this.args;return {meta:{changes:1}};}};}};}
test('a privileged writing job uses protected key and saves only draft content',async()=>{const db=fake(),env={CHAT_DB:db,GEMINI_WRITER_API_KEY:'secret',GEMINI_WRITER_BASE_URL:'https://example.test'};const r=await runWritingJob(env,async(url,o)=>{assert.equal(url,'https://example.test/v1/chat/completions');assert(!o.body.includes('secret'));return Response.json({choices:[{message:{content:'正文'},finish_reason:'stop'}]});});assert.equal(r.status,'draft');assert.equal(db.state.result[1],'正文');assert((await runWritingJob(env)).idle);});
test('truncation and uncertain network outcomes are saved for review without automatic resubmission',async()=>{let db=fake();const env={GEMINI_WRITER_API_KEY:'secret',GEMINI_WRITER_BASE_URL:'https://example.test',CHAT_DB:db};assert.equal((await runWritingJob(env,async()=>Response.json({choices:[{message:{content:'半篇'},finish_reason:'length'}]}))).status,'needs_revision');db=fake();env.CHAT_DB=db;assert.equal((await runWritingJob(env,async()=>{throw Error('transport');})).status,'unknown');assert((await runWritingJob(env)).idle);});
test('credential echo is blocked instead of becoming a stored draft',async()=>{const db=fake();const r=await runWritingJob({CHAT_DB:db,GEMINI_WRITER_API_KEY:'secret',GEMINI_WRITER_BASE_URL:'https://example.test'},async()=>Response.json({choices:[{message:{content:'secret'},finish_reason:'stop'}]}));assert.equal(r.status,'blocked');assert.equal(db.state.result[1],'');});

test('ordinary writing retains its 4096 cap while novel jobs use the separate cap',async()=>{for(const [id,purpose,cap] of [['task','写作',4096],['novel-test','写作',4096],['novel-test','群友共创连载：只写下一章，不发布。',24576]]){const db=fake(id,purpose,32000);const result=await runWritingJob({CHAT_DB:db,GEMINI_WRITER_API_KEY:'secret',GEMINI_WRITER_BASE_URL:'https://example.test'},async(url,o)=>{assert.equal(JSON.parse(o.body).max_tokens,cap);return Response.json({choices:[{message:{content:'正文'},finish_reason:'stop'}]});});assert.equal(result.status,'draft');}});
test('novel truncation reports length limit without silently promoting the partial response',async()=>{
 const db=fake('novel-test','群友共创连载：只写下一章，不发布。',24576);
 const r=await runWritingJob({CHAT_DB:db,GEMINI_WRITER_API_KEY:'secret',GEMINI_WRITER_BASE_URL:'https://example.test'},async()=>Response.json({choices:[{message:{content:'{"body":"半篇'},finish_reason:'length'}]}));
 assert.equal(r.status,'needs_revision');assert.equal(r.error,'output_length_limit');assert.equal(db.state.result[1],'{"body":"半篇');
});

test('novel final text array is joined, while reasoning and refusal are never persisted',async()=>{
 const db=fake('novel-test','群友共创连载：只写下一章，不发布。',24576),env={CHAT_DB:db,GEMINI_WRITER_API_KEY:'secret',GEMINI_WRITER_BASE_URL:'https://example.test'};
 const r=await runWritingJob(env,async()=>Response.json({choices:[{message:{content:[{type:'text',text:'甲'},{type:'text',text:'乙'}],reasoning_content:'private reasoning'},finish_reason:'stop'}]}));
 assert.equal(r.status,'draft');assert.equal(db.state.result[1],'甲乙');assert(!JSON.stringify(db.state.result).includes('private reasoning'));
});
test('novel provider failures have bounded reason codes and never persist raw content',async()=>{
 const cases=[
  [{error:{message:'private secret'}},'invalid_provider_response'],
  [{choices:[]},'invalid_response_choices'],
  [{choices:[{message:{content:null},finish_reason:'stop'}]},'invalid_response_empty'],
  [{choices:[{message:{content:'',reasoning_content:'private reasoning'},finish_reason:'length'}]},'invalid_response_reasoning_only'],
  [{choices:[{message:{content:[{type:'image',url:'private'}]},finish_reason:'stop'}]},'invalid_response_format'],
  [{choices:[{message:{content:'draft',refusal:'private secret'},finish_reason:'stop'}]},'invalid_response_filtered'],
  [{choices:[{message:{content:'draft'},finish_reason:'content_filter'}]},'invalid_response_filtered'],
  [{choices:[{message:{content:[{type:'text',text:'sec'},{type:'text',text:'ret'}]},finish_reason:'stop'}]},'invalid_response_credential'],
  [{choices:[{message:{content:'文'.repeat(48001)},finish_reason:'stop'}]},'invalid_response_oversize'],
 ];
 for(const [data,expected] of cases){
  const db=fake('novel-test','群友共创连载：只写下一章，不发布。',24576);
  const r=await runWritingJob({CHAT_DB:db,GEMINI_WRITER_API_KEY:'secret',GEMINI_WRITER_BASE_URL:'https://example.test'},async()=>Response.json(data));
  assert.equal(r.status,'blocked',expected);assert.equal(r.error,expected);assert.equal(db.state.result[1],'');assert(!JSON.stringify(db.state.result).includes('private'));
 }
 const db=fake('novel-test','群友共创连载：只写下一章，不发布。',24576);
 const env={CHAT_DB:db,GEMINI_WRITER_API_KEY:'secret',GEMINI_WRITER_BASE_URL:'https://example.test'};
 const r=await runWritingJob(env,async()=>new Response('not json'));
 assert.equal(r.status,'blocked');assert.equal(r.error,'invalid_response_json');assert.equal(db.state.result[1],'');
});

test('role-specific output budgets stay bounded for old queued jobs and ordinary writing stays unchanged',async()=>{
 const plan='群友共创连载：规划当日章节，不写正文。',review='群友共创连载：独立审稿，不写正文。';
 for(const [id,purpose,max,fields,cap] of [['task','写作',32000,{},4096],['novel-test','群友共创连载：只写下一章，不发布。',32000,{},24576],['novel-review-a',review,2048,{},8192],['novel-plan-a',plan,4096,{start_chapter:1,target_chapter:1},8192],['novel-plan-a',plan,4096,{start_chapter:2,target_chapter:4},8192],['novel-plan-a',plan,4096,{start_chapter:2,target_chapter:6},12288]]){
  const db=fake(id,purpose,max,fields),env={CHAT_DB:db,GEMINI_WRITER_API_KEY:'secret',GEMINI_WRITER_BASE_URL:'https://example.test',COMMUNITY_NOVEL_ENABLED:'1',COMMUNITY_NOVEL_DAILY_PLAN_ENABLED:'1',COMMUNITY_NOVEL_AUTO_REVIEW_ENABLED:'1'};
  const r=await runWritingJob(env,async(url,o)=>{assert.equal(JSON.parse(o.body).max_tokens,cap);return Response.json({choices:[{message:{content:'{}'},finish_reason:'stop'}]});});
  assert.equal(r.status,'draft');
 }
});
