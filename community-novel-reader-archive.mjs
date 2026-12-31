// Public, extractive reader archive. No model/API or Discord calls; never reads pending drafts.
// The entry is exposed only when every exact source remains approved and confirmed published.
import {canUseNovel,canParticipateNovel} from './community-novel-ui.mjs';

const NOVEL='soyo', MAX_RECAP_CHAPTERS=30, MAX_QUOTE=320;
const MAX_PROOF_PARAMETER_BYTES=1000000,MAX_PROOF_BATCH_ESTIMATE_BYTES=2000000;
const snow=v=>typeof v==='string'&&/^\d{17,20}$/.test(v);
const entryId=v=>typeof v==='string'&&/^a-[a-f0-9]{32}$/.test(v);
const chapter=v=>Number.isSafeInteger(v)&&v>=1&&v<=100000;
const plain=v=>typeof v==='string'&&!/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(v);
const bounded=(v,min,max)=>plain(v)&&v.length>=min&&v.length<=max&&v.trim().length>=min;
const table='community_novel_reader_archive',proofs='community_novel_archive_source_proofs';
const schema='CREATE TABLE IF NOT EXISTS '+table+'(guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,forum_id TEXT NOT NULL,archive_id TEXT NOT NULL,creator_id TEXT NOT NULL,kind TEXT NOT NULL,start_chapter INTEGER NOT NULL,end_chapter INTEGER NOT NULL,refs_json TEXT NOT NULL,state TEXT NOT NULL,created_at INTEGER NOT NULL,approved_at INTEGER,PRIMARY KEY(guild_id,novel_id,forum_id,archive_id))';
const index='CREATE INDEX IF NOT EXISTS community_novel_archive_public ON '+table+'(guild_id,novel_id,forum_id,state,end_chapter,archive_id)';
// One exact already-public body per source version, reused across excerpts and recaps.
// This private proof table is never selected by a reader API.
const proofSchema='CREATE TABLE IF NOT EXISTS '+proofs+'(guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,forum_id TEXT NOT NULL,proof_id TEXT NOT NULL,body_snapshot TEXT NOT NULL,PRIMARY KEY(guild_id,novel_id,forum_id,proof_id))';
const scopeWhere="a.guild_id=? AND a.novel_id=? AND a.forum_id=?";
const missingArchive=e=>/no such table:\s*(?:main\.)?(?:community_novel_reader_archive|community_novel_archive_source_proofs)\b/i.test(String(e?.message||''));
const safePage=(offset,limit,max)=>{if(!Number.isSafeInteger(offset)||offset<0||offset>100000||!Number.isSafeInteger(limit)||limit<1||limit>max)throw Error('invalid_archive_page');};
function scope(env,i,editorOnly=false){
 if(!env.CHAT_DB||!i||!snow(env.COMMUNITY_NOVEL_TEST_GUILD_ID)||!snow(env.COMMUNITY_NOVEL_FORUM_ID)||
    !(editorOnly?canUseNovel(env,i):(canUseNovel(env,i)||canParticipateNovel(env,i)))||
    i.member?.user?.bot)throw Error('novel_archive_scope');
 return {db:env.CHAT_DB,args:[i.guild_id,NOVEL,env.COMMUNITY_NOVEL_FORUM_ID],owner:i.member.user.id};
}
// Validate every source in one SQL snapshot. A recap includes exactly one selected
// quote per chapter, in a contiguous range; unpublished/missing/replaced chapters hide the whole entry.
const validSources="json_valid(a.refs_json) AND json_array_length(a.refs_json)=a.end_chapter-a.start_chapter+1"+
 " AND ((a.kind='highlight' AND a.start_chapter=a.end_chapter) OR (a.kind='recap' AND a.end_chapter-a.start_chapter BETWEEN 0 AND 29))"+
 " AND NOT EXISTS(SELECT 1 FROM json_each(a.refs_json) e WHERE NOT EXISTS("+
 " SELECT 1 FROM community_novel_chapters c JOIN community_novel_publications p ON p.guild_id=c.guild_id AND p.novel_id=c.novel_id AND p.chapter_no=c.chapter_no"+
 " WHERE c.guild_id=a.guild_id AND c.novel_id=a.novel_id AND c.chapter_no=a.start_chapter+CAST(e.key AS INTEGER)"+
 " AND c.chapter_no=json_extract(e.value,'$.chapterNo') AND c.job_id=json_extract(e.value,'$.jobId') AND c.title=json_extract(e.value,'$.title')"+
 " AND length(c.body)=json_extract(e.value,'$.bodyLength') AND instr(c.body,json_extract(e.value,'$.quote'))>0"+
 " AND EXISTS(SELECT 1 FROM "+proofs+" s WHERE s.guild_id=a.guild_id AND s.novel_id=a.novel_id AND s.forum_id=a.forum_id AND s.proof_id=json_extract(e.value,'$.proofId') AND s.body_snapshot=c.body COLLATE BINARY)"+
 " AND p.forum_id=a.forum_id AND p.status='published' AND p.thread_id=json_extract(e.value,'$.threadId')"+
 " AND p.message_id=json_extract(e.value,'$.messageId') AND p.updated_at=json_extract(e.value,'$.publicationVersion')))";
async function sourceRows(db,args,list){
 return (await db.prepare("SELECT c.chapter_no,c.job_id,c.title,c.body,length(c.body) AS body_length,p.thread_id,p.message_id,p.updated_at FROM json_each(?) e JOIN community_novel_chapters c ON c.chapter_no=json_extract(e.value,'$.chapterNo') JOIN community_novel_publications p ON p.guild_id=c.guild_id AND p.novel_id=c.novel_id AND p.chapter_no=c.chapter_no WHERE c.guild_id=? AND c.novel_id=? AND p.forum_id=? AND p.status='published' AND instr(c.body,json_extract(e.value,'$.quote'))>0 ORDER BY c.chapter_no").bind(JSON.stringify(list),...args).all()).results;
}
async function digest(v){
 const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v)));
 return 'a-'+Array.from(bytes.slice(0,16),b=>b.toString(16).padStart(2,'0')).join('');
}
function parseSelection(input){
 if(!input||!['highlight','recap'].includes(input.kind)||!Array.isArray(input.selections)||
    !input.selections.length||input.selections.length>(input.kind==='highlight'?1:MAX_RECAP_CHAPTERS))throw Error('invalid_archive_selection');
 const list=input.selections.map(s=>{
  if(!s||!chapter(s.chapterNo)||!bounded(s.quote,8,MAX_QUOTE))throw Error('invalid_archive_quote');
  return {chapterNo:s.chapterNo,quote:s.quote};
 });
 for(let i=1;i<list.length;i++)if(list[i].chapterNo!==list[i-1].chapterNo+1)throw Error('archive_range_not_contiguous');
 return {kind:input.kind,list,start:list[0].chapterNo,end:list.at(-1).chapterNo};
}
function summary(row){
 return {id:row.archive_id,kind:row.kind,startChapter:Number(row.start_chapter),endChapter:Number(row.end_chapter),
  approvedAt:row.approved_at==null?null:Number(row.approved_at)};
}
function listSummary(row){return {...summary(row),sampleTitle:row.sample_title,sampleQuote:Array.from(row.sample_quote||'').slice(0,28).join('')};}
function displayRef(r){return {chapterNo:r.chapterNo,title:r.title,quote:r.quote,threadId:r.threadId};}
async function init(db){await db.batch([schema,index,proofSchema].map(s=>db.prepare(s)));}
// Called only after an authorized editor intentionally selects verbatim excerpts.
// Preview is not public; explicit approval of the exact preview id is required.
export async function previewReaderArchive(env,i,input){
 const {db,args,owner}=scope(env,i,true),{kind,list,start,end}=parseSelection(input);
 const rows=await sourceRows(db,args,list);
 if(rows.length!==list.length)throw Error('archive_sources_not_public');
 const refs=await Promise.all(rows.map(async(r,j)=>{
  const s=list[j];
  if(Number(r.chapter_no)!==s.chapterNo||typeof r.job_id!=='string'||!r.job_id||
     !bounded(r.title,1,160)||!Number.isSafeInteger(r.body_length)||r.body_length<1||typeof r.body!=='string'||r.body.length>20000||
     !snow(r.thread_id)||!snow(r.message_id)||!Number.isSafeInteger(r.updated_at))throw Error('archive_source_invalid');
  const proofId=await digest(JSON.stringify([r.job_id,r.body]));
  return {chapterNo:s.chapterNo,jobId:r.job_id,title:r.title,bodyLength:r.body_length,proofId,
    quote:s.quote,threadId:r.thread_id,messageId:r.message_id,publicationVersion:r.updated_at};
 }));
 const refsJson=JSON.stringify(refs),id=await digest(JSON.stringify([args,owner,kind,refs]));
 const chunks=Array.from({length:5},(_,k)=>JSON.stringify(refs.slice(k*6,(k+1)*6).map((ref,j)=>({...ref,body:rows[k*6+j].body}))));
 const encoder=new TextEncoder();
 // Conservative JSON-binding estimate including the two refs_json values and fixed SQL overhead.
 // D1 documents per-value limits, not a separate aggregate batch payload cap. Oversized selections
 // fail before schema/proof writes and can be split into shorter consecutive recaps.
 if(chunks.some(v=>encoder.encode(v).byteLength>MAX_PROOF_PARAMETER_BYTES)||
    encoder.encode(JSON.stringify([...chunks,refsJson,refsJson])).byteLength+10000>MAX_PROOF_BATCH_ESTIMATE_BYTES)throw Error('archive_proof_budget');
 await init(db);
 // Stage exact sources and a private preview atomically. Store each already-public body
 // only once per source fingerprint; never send it to the UI or a model. SQL compares
 // the full proof on every approval/read, catching same-length edits outside the quote.
 // Five bounded JSON parameters, at most six 20k-character bodies each, keep any
 // individual D1 binding below its 2MB limit (even escaped control characters).
 // The count gate must match *every* selection before inserting any proof. A stale
 // second chapter cannot commit a first-chapter orphan, and shared proofs are never deleted.
 const saveProof=db.prepare("WITH parts(data) AS (VALUES (?),(?),(?),(?),(?)),"+
  " wanted(value) AS (SELECT j.value FROM parts u JOIN json_each(u.data) j),"+
  " matched(proof_id,chapter_no) AS (SELECT json_extract(w.value,'$.proofId'),c.chapter_no FROM wanted w"+
  " JOIN community_novel_chapters c ON c.chapter_no=json_extract(w.value,'$.chapterNo')"+
  " JOIN community_novel_publications p ON p.guild_id=c.guild_id AND p.novel_id=c.novel_id AND p.chapter_no=c.chapter_no"+
  " WHERE c.guild_id=? AND c.novel_id=? AND p.forum_id=? AND p.status='published'"+
  " AND c.job_id=json_extract(w.value,'$.jobId') AND c.title=json_extract(w.value,'$.title')"+
  " AND length(c.body)=json_extract(w.value,'$.bodyLength') AND instr(c.body,json_extract(w.value,'$.quote'))>0"+
  " AND c.body=json_extract(w.value,'$.body') COLLATE BINARY"+
  " AND p.thread_id=json_extract(w.value,'$.threadId') AND p.message_id=json_extract(w.value,'$.messageId') AND p.updated_at=json_extract(w.value,'$.publicationVersion')"+
  " AND NOT EXISTS(SELECT 1 FROM "+proofs+" s WHERE s.guild_id=c.guild_id AND s.novel_id=c.novel_id AND s.forum_id=p.forum_id"+
  " AND s.proof_id=json_extract(w.value,'$.proofId') AND s.body_snapshot<>c.body COLLATE BINARY))"+
  " INSERT INTO "+proofs+"(guild_id,novel_id,forum_id,proof_id,body_snapshot) SELECT ?,?,?,m.proof_id,c.body FROM matched m JOIN community_novel_chapters c ON c.guild_id=? AND c.novel_id=? AND c.chapter_no=m.chapter_no"+
  " WHERE (SELECT COUNT(*) FROM matched)=? AND NOT EXISTS(SELECT 1 FROM "+table+" a WHERE "+scopeWhere+
  " AND a.archive_id=? AND (a.state='hidden' OR a.creator_id<>? OR a.refs_json<>?))"+
  " ON CONFLICT(guild_id,novel_id,forum_id,proof_id) DO NOTHING")
  .bind(...chunks,...args,...args,args[0],args[1],refs.length,...args,id,owner,refsJson);
 const stage=db.prepare("INSERT INTO "+table+"(guild_id,novel_id,forum_id,archive_id,creator_id,kind,start_chapter,end_chapter,refs_json,state,created_at)"+
  " SELECT a.guild_id,a.novel_id,a.forum_id,a.archive_id,a.creator_id,a.kind,a.start_chapter,a.end_chapter,a.refs_json,'preview',a.created_at"+
  " FROM (SELECT ? AS guild_id,? AS novel_id,? AS forum_id,? AS archive_id,? AS creator_id,? AS kind,? AS start_chapter,? AS end_chapter,? AS refs_json,? AS created_at) a"+
  " WHERE "+validSources+" ON CONFLICT(guild_id,novel_id,forum_id,archive_id) DO NOTHING").bind(...args,id,owner,kind,start,end,refsJson,Date.now());
 await db.batch([saveProof,stage]);
 const row=await db.prepare("SELECT archive_id,kind,start_chapter,end_chapter,refs_json,state,approved_at FROM "+table+" a WHERE "+scopeWhere+" AND a.archive_id=? AND a.creator_id=? AND "+validSources).bind(...args,id,owner).first();
 if(!row||row.refs_json!==refsJson||row.state==='hidden')throw Error('archive_preview_unavailable');
 return {...summary(row),state:row.state,refs:refs.map(displayRef)};
}
// Private, owner-bound preview pagination for a multi-page confirmation UI.
// No other editor can read a previous editor's staged preview, even if authorized now.
export async function readReaderArchivePreview(env,i,id,{offset=0,limit=3}={}){
 const {db,args,owner}=scope(env,i,true);safePage(offset,limit,3);if(!entryId(id))throw Error('invalid_archive_id');
 try{
  const row=await db.prepare("SELECT a.archive_id,a.kind,a.start_chapter,a.end_chapter,a.approved_at,a.state,a.refs_json FROM "+table+" a WHERE "+scopeWhere+" AND a.archive_id=? AND a.creator_id=? AND a.state IN ('preview','approved') AND "+validSources).bind(...args,id,owner).first();
  if(!row)return null;
  const refs=JSON.parse(row.refs_json);
  return {...summary(row),state:row.state,total:refs.length,refs:refs.slice(offset,offset+limit).map(displayRef)};
 }catch(e){if(missingArchive(e))return null;throw e;}
}
// Confirm exactly the staged id. No approval on pending/unpublished, changed jobs,
// changed publication location/version, missing evidence or a different server/account.
export async function approveReaderArchive(env,i,id){
 const {db,args,owner}=scope(env,i,true);if(!entryId(id))throw Error('invalid_archive_id');
 try{
  const result=await db.prepare("UPDATE "+table+" AS a SET state='approved',approved_at=? WHERE "+scopeWhere+
   " AND a.archive_id=? AND a.creator_id=? AND a.state='preview' AND "+validSources).bind(Date.now(),...args,id,owner).run();
  if(result.meta?.changes===1)return true;
  return !!await db.prepare("SELECT 1 FROM "+table+" a WHERE "+scopeWhere+" AND a.archive_id=? AND a.creator_id=? AND a.state='approved' AND "+validSources).bind(...args,id,owner).first();
 }catch(e){if(missingArchive(e))return false;throw e;}
}
// A currently authorized editor can always hide an entry in this configured scope,
// even if its sources are stale or the original creator is no longer the editor.
export async function hideReaderArchive(env,i,id){
 const {db,args}=scope(env,i,true);if(!entryId(id))throw Error('invalid_archive_id');
 try{
  const r=await db.prepare("UPDATE "+table+" AS a SET state='hidden' WHERE "+scopeWhere+" AND a.archive_id=? AND a.state IN ('preview','approved')").bind(...args,id).run();
  return r.meta?.changes===1;
 }catch(e){if(missingArchive(e))return false;throw e;}
}
// Private editor management list: exact creator, current authority, valid source snapshots only.
export async function listReaderArchivePreviews(env,i,{offset=0,limit=5}={}){
 const {db,args,owner}=scope(env,i,true);safePage(offset,limit,10);
 const where=scopeWhere+" AND a.creator_id=? AND a.state='preview' AND "+validSources;
 try{
  const count=await db.prepare("SELECT COUNT(*) AS total FROM "+table+" a WHERE "+where).bind(...args,owner).first();
  const rows=(await db.prepare("SELECT a.archive_id,a.kind,a.start_chapter,a.end_chapter,a.approved_at,json_extract(a.refs_json,'$[0].title') AS sample_title,json_extract(a.refs_json,'$[0].quote') AS sample_quote FROM "+table+" a WHERE "+where+" ORDER BY a.created_at DESC,a.archive_id LIMIT ? OFFSET ?").bind(...args,owner,limit,offset).all()).results;
  return {total:Number(count?.total||0),rows:rows.map(listSummary)};
 }catch(e){if(missingArchive(e))return {total:0,rows:[]};throw e;}
}
// Public-facing list/detail are SELECT-only. On an uninitialized archive, return empty/null.
// No draft/canon/preview/story planning/author identity/hidden archive metadata is exposed.
export async function listReaderArchive(env,i,{kind=null,offset=0,limit=8}={}){
 const {db,args}=scope(env,i);safePage(offset,limit,10);
 if(kind!==null&&!['highlight','recap'].includes(kind))throw Error('invalid_archive_kind');
 const where=scopeWhere+" AND a.state='approved' AND "+validSources+(kind===null?'':' AND a.kind=?'),bind=kind===null?args:[...args,kind];
 try{
  const count=await db.prepare("SELECT COUNT(*) AS total FROM "+table+" a WHERE "+where).bind(...bind).first();
  const rows=(await db.prepare("SELECT a.archive_id,a.kind,a.start_chapter,a.end_chapter,a.approved_at,json_extract(a.refs_json,'$[0].title') AS sample_title,json_extract(a.refs_json,'$[0].quote') AS sample_quote FROM "+table+" a WHERE "+where+" ORDER BY a.end_chapter DESC,a.approved_at DESC,a.archive_id LIMIT ? OFFSET ?").bind(...bind,limit,offset).all()).results;
  return {total:Number(count?.total||0),rows:rows.map(listSummary)};
 }catch(e){if(missingArchive(e))return {total:0,rows:[]};throw e;}
}
export async function readReaderArchive(env,i,id,{offset=0,limit=3}={}){
 const {db,args}=scope(env,i);safePage(offset,limit,3);if(!entryId(id))throw Error('invalid_archive_id');
 try{
  // Metadata and references come from one validated statement, then private identity fields are removed.
  const row=await db.prepare("SELECT a.archive_id,a.kind,a.start_chapter,a.end_chapter,a.approved_at,a.refs_json FROM "+table+" a WHERE "+scopeWhere+" AND a.archive_id=? AND a.state='approved' AND "+validSources).bind(...args,id).first();
  if(!row)return null;
  const refs=JSON.parse(row.refs_json);
  return {...summary(row),total:refs.length,refs:refs.slice(offset,offset+limit).map(displayRef)};
 }catch(e){if(missingArchive(e))return null;throw e;}
}
