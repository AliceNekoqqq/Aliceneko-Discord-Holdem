// Local, deterministic retrieval for the community novel. No requests, dependencies or D1 writes.
import database from './data/community-novel-deltaforce.json' with {type:'json'};

export const DELTA_FORCE_KB_VERSION=database.id+'@'+database.snapshot_date;
const byId=new Map(database.entries.map(x=>[x.id,x]));
const normalize=x=>x.normalize('NFKC').toLowerCase();
const ascii=/^[a-z0-9][a-z0-9 ._-]*$/i;
const esc=x=>x.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
function hits(text,alias){
 const key=normalize(alias);
 if(!key)return false;
 // ASCII terms and identifiers should not match inside unrelated words.
 if(ascii.test(key))return new RegExp('(^|[^a-z0-9])'+esc(key)+'($|[^a-z0-9])','i').test(text);
 return text.includes(key);
}
function flattenHints(input){
 // Accept strings/arrays of strings or explicit story fields. Never return the user's words.
 const out=[];
 function add(v,depth=0){
  if(depth>4||out.length>=80||v==null)return;
  if(typeof v==='string'){out.push(v.slice(0,4000));return;}
  if(Array.isArray(v)){for(const x of v.slice(0,32))add(x,depth+1);return;}
  if(typeof v==='object')for(const x of ['directive','previousTitle','previousTail','canon','summary','world','cast','threads','approvedProposals','approved_proposals','mainBranchDecision','main_branch_decision','candidate','title','body','preview','idea','name','detail','recentRewards','reward_events','branch_options'])if(Object.prototype.hasOwnProperty.call(v,x))add(v[x],depth+1);
 }
 add(input);
 return normalize(out.join('\n').slice(0,16000));
}
function compact(entry){
 const fact={id:entry.id,type:entry.category,name:entry.name,fact:entry.fact,stability:entry.stability};
 if(entry.note)fact.note=entry.note;
 return fact;
}
/**
 * Select bounded reference facts; pass a chapter direction, prior canon, recent prose, approved proposals
 * and/or candidate text as hints. Data can guide fictional narrative, not dictate real-world actions.
 * maxChars measures the returned JSON's UTF-16 length. Returns null when budget cannot fit all guardrails.
 */
export function selectDeltaForceContext(hints='',{maxChars=2400,maxEntries=12}={}){
 if(!Number.isSafeInteger(maxChars)||maxChars<0||maxChars>10000||!Number.isSafeInteger(maxEntries)||maxEntries<0||maxEntries>32)throw Error('invalid_delta_reference_budget');
 const payload={version:DELTA_FORCE_KB_VERSION,scope:database.scope,rules:[...database.rules],facts:[]};
 if(JSON.stringify(payload).length>maxChars)return null;
 const text=flattenHints(hints),scores=new Map();
 for(const entry of database.entries){
  let best=0;
  for(const a of new Set([entry.name,...entry.aliases])){
   if(hits(text,a)){const len=Array.from(a).length;best=Math.max(best,Math.min(20,len*2)+(entry.category==='map'||entry.category==='boss'?4:0));}
  }
  if(best)scores.set(entry.id,best);
 }
 const matched=[...scores.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
 // Prioritize specifically named entities; related map/boss facts follow direct hits.
 const ids=[...matched.map(([id])=>id),...matched.flatMap(([id])=>byId.get(id).related??[]),...database.entries.filter(x=>x.core).map(x=>x.id)];
 const used=new Set();
 for(const id of ids){
  if(used.has(id)||!byId.has(id))continue;
  used.add(id);if(payload.facts.length>=maxEntries)break;
  const item=compact(byId.get(id));payload.facts.push(item);
  if(JSON.stringify(payload).length>maxChars)payload.facts.pop();
 }
 return payload;
}
export function lookupDeltaForceFact(id){
 const entry=byId.get(id);return entry?{...entry,aliases:[...entry.aliases],source_ids:[...entry.source_ids],...(entry.related?{related:[...entry.related]}:{})}:null;
}
export function deltaForceSource(id){
 const source=database.sources[id];return source?{...source}:null;
}
