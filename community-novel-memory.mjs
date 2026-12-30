// Bounded retrieval over approved fiction only; no personal chat memory access.
const key=v=>typeof v==='string'&&/^[\w-]{1,80}$/.test(v);
const stop=new Set(['剧情','系统','主角','下一章','本章','当前','已经','尚未','进行','一个','这个','可以','不能','需要','获得','发现','继续','SOYO','soyo']);
export function memoryTerms(inputs){
 const text=inputs.filter(x=>typeof x==='string').join(' ').slice(0,6000);
 const tokens=typeof Intl.Segmenter==='function'?Array.from(new Intl.Segmenter('zh',{granularity:'word'}).segment(text)).filter(s=>s.isWordLike).map(s=>s.segment):text.match(/[\p{L}\p{N}]{2,12}/gu)||[];
 const seen=new Set(),out=[];
 for(const raw of tokens){const t=raw.trim().normalize('NFKC');if(t.length<2||t.length>24||stop.has(t)||seen.has(t.toLowerCase())||!/^\p{L}[\p{L}\p{N}·_-]*$/u.test(t))continue;seen.add(t.toLowerCase());out.push(t);if(out.length===8)break;}
 return out;
}
function snippet(body,terms){
 const lower=body.toLowerCase();let at=-1;
 for(const t of terms){const i=lower.indexOf(t.toLowerCase());if(i>=0){at=i;break;}}
 const start=Math.max(0,at-100);return body.slice(start,start+420);
}
function allowed(text,excluded){const s=text.normalize('NFKC').toLowerCase();return !excluded.some(a=>a&&s.includes(a.normalize('NFKC').toLowerCase()));}
export async function retrieveNovelMemory(db,g,n,{beforeChapter,inputs=[],excluded=[]}={}){
 if(!key(g)||!key(n)||!Number.isSafeInteger(beforeChapter)||beforeChapter<1)throw Error('invalid_memory_scope');
 const terms=memoryTerms(inputs);
 const matches=terms.map(()=>"(instr(lower(title||' '||body||' '||canon),lower(?))>0)");
 const score=matches.length?matches.join('+'):'0';
 // Scan approved chapters only. Ranking prefers matching terms and recent chapters on ties.
 const rows=(await db.prepare('SELECT chapter_no,title,body,canon,('+score+') AS relevance FROM community_novel_chapters WHERE guild_id=? AND novel_id=? AND chapter_no<? ORDER BY relevance DESC,chapter_no DESC LIMIT 16').bind(...terms,g,n,beforeChapter).all()).results;
 const history=[];
 for(const r of rows){
  if(!allowed(r.title+' '+r.body+' '+r.canon,excluded))continue;
  let state={};try{state=JSON.parse(r.canon);}catch{}
  const entry={chapter:r.chapter_no,title:r.title,excerpt:snippet(r.body,terms),historical_state:{world:(state.world||[]).slice(0,3),threads:(state.threads||[]).slice(0,3)}};
  if(allowed(JSON.stringify(entry),excluded))history.push(entry);
  if(history.length===4)break;
 }
 const rewardScore=terms.length?terms.map(()=>"(instr(lower(name||' '||detail),lower(?))>0)").join('+'):'0';
 const rewards=(await db.prepare('SELECT chapter_no,kind,name,detail,('+rewardScore+') AS relevance FROM community_novel_rewards WHERE guild_id=? AND novel_id=? AND chapter_no<? ORDER BY relevance DESC,chapter_no DESC,event_no DESC LIMIT 24').bind(...terms,g,n,beforeChapter).all()).results;
 const relevantRewards=rewards.filter(r=>allowed(JSON.stringify(r),excluded)).slice(0,8).map(({relevance,...r})=>r);
 return {chapters:history,rewards:relevantRewards};
}
