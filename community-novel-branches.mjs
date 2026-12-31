// Main storyline ballot: one vote per member, one round for the next chapter.
const schema=[
 "CREATE TABLE IF NOT EXISTS community_novel_branch_options(guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,chapter_no INTEGER NOT NULL,options_json TEXT NOT NULL,PRIMARY KEY(guild_id,novel_id,chapter_no))",
 "CREATE TABLE IF NOT EXISTS community_novel_branch_polls(guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,chapter_no INTEGER NOT NULL,options_json TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'open',winner INTEGER,opened_at INTEGER NOT NULL,closed_at INTEGER,PRIMARY KEY(guild_id,novel_id,chapter_no))",
 "CREATE TABLE IF NOT EXISTS community_novel_branch_votes(guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,chapter_no INTEGER NOT NULL,user_id TEXT NOT NULL,choice INTEGER NOT NULL CHECK(choice BETWEEN 1 AND 3),PRIMARY KEY(guild_id,novel_id,chapter_no,user_id))"
];
export async function initBranchSchema(db){for(const sql of schema)await db.prepare(sql).run();}
const validId=v=>typeof v==='string'&&/^[\w-]{1,80}$/.test(v);
function scope(g,n){if(!validId(g)||!validId(n))throw Error('invalid_scope');}
export function normalizeBranchOptions(v){
 if(!Array.isArray(v)||v.length!==3)throw Error('invalid_branch_options');
 const options=v.map(x=>{if(typeof x!=='string'||x.trim().length<5||x.length>150||/[\u0000-\u001f\u007f]/.test(x))throw Error('invalid_branch_option');return x.trim();});
 if(new Set(options).size!==3)throw Error('invalid_branch_options');
 return options;
}
const counts=[1,2,3].map(i=>"(SELECT COUNT(*) FROM community_novel_branch_votes v WHERE v.guild_id=community_novel_branch_polls.guild_id AND v.novel_id=community_novel_branch_polls.novel_id AND v.chapter_no=community_novel_branch_polls.chapter_no AND v.choice="+i+")");
const sum=counts.join('+');
const winners=counts.map((x,i)=>x+'>'+counts[(i+1)%3]+' AND '+x+'>'+counts[(i+2)%3]);
const winnerCase='CASE '+winners.map((x,i)=>'WHEN '+x+' THEN '+(i+1)).join(' ')+' ELSE NULL END';
export async function readBranchPoll(db,g,n,chapter){
 scope(g,n);if(!Number.isSafeInteger(chapter)||chapter<1)throw Error('invalid_chapter_number');await initBranchSchema(db);
 const r=await db.prepare('SELECT *, '+counts.map((c,i)=>c+' AS count'+(i+1)).join(',')+' FROM community_novel_branch_polls WHERE guild_id=? AND novel_id=? AND chapter_no=?').bind(g,n,chapter).first();
 return r?{chapter:r.chapter_no,status:r.status,winner:r.winner,opened_at:r.opened_at,closed_at:r.closed_at,options:JSON.parse(r.options_json),counts:[r.count1,r.count2,r.count3]}:null;
}
export async function openBranchPoll(db,g,n,source,now=Date.now()){
 scope(g,n);if(!Number.isSafeInteger(source)||source<1)throw Error('invalid_chapter_number');await initBranchSchema(db);
 // Only approved AND published chapters supply the next public storyline poll.
 const r=await db.prepare("INSERT INTO community_novel_branch_polls(guild_id,novel_id,chapter_no,options_json,opened_at) SELECT o.guild_id,o.novel_id,o.chapter_no+1,o.options_json,? FROM community_novel_branch_options o JOIN community_novels w ON w.guild_id=o.guild_id AND w.id=o.novel_id WHERE o.guild_id=? AND o.novel_id=? AND o.chapter_no=? AND w.chapter_no=o.chapter_no AND w.pending_job IS NULL AND EXISTS(SELECT 1 FROM community_novel_publications p WHERE p.guild_id=o.guild_id AND p.novel_id=o.novel_id AND p.chapter_no=o.chapter_no AND p.status='published') ON CONFLICT(guild_id,novel_id,chapter_no) DO NOTHING").bind(now,g,n,source).run();
 return {created:r.meta?.changes===1,poll:await readBranchPoll(db,g,n,source+1)};
}
export async function voteBranchPoll(db,g,n,chapter,user,choice){
 scope(g,n);if(!validId(user)||!Number.isSafeInteger(chapter)||chapter<1||![1,2,3].includes(choice))throw Error('invalid_vote');await initBranchSchema(db);
 const r=await db.prepare("INSERT INTO community_novel_branch_votes(guild_id,novel_id,chapter_no,user_id,choice) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM community_novel_branch_polls p JOIN community_novels w ON w.guild_id=p.guild_id AND w.id=p.novel_id WHERE p.guild_id=? AND p.novel_id=? AND p.chapter_no=? AND p.status='open' AND p.chapter_no=w.chapter_no+1 AND w.pending_job IS NULL) ON CONFLICT(guild_id,novel_id,chapter_no,user_id) DO UPDATE SET choice=excluded.choice").bind(g,n,chapter,user,choice,g,n,chapter).run();
 return r.meta?.changes===1;
}
export async function settleBranchPoll(db,g,n,chapter,now=Date.now(),minAge=0){
 scope(g,n);if(!Number.isSafeInteger(chapter)||chapter<1)throw Error('invalid_chapter_number');await initBranchSchema(db);
 await db.prepare("UPDATE community_novel_branch_polls SET status=CASE WHEN ("+sum+")=0 OR ("+winnerCase+") IS NOT NULL THEN 'settled' ELSE 'tie' END,winner="+winnerCase+",closed_at=? WHERE guild_id=? AND novel_id=? AND chapter_no=? AND status='open' AND opened_at<=? AND EXISTS(SELECT 1 FROM community_novels w WHERE w.guild_id=? AND w.id=? AND w.chapter_no+1=? AND w.pending_job IS NULL)").bind(now,g,n,chapter,now-minAge,g,n,chapter).run();
 return readBranchPoll(db,g,n,chapter);
}
export async function resolveBranchTie(db,g,n,chapter,choice){
 scope(g,n);if(!Number.isSafeInteger(chapter)||chapter<1||![1,2,3].includes(choice))throw Error('invalid_vote');await initBranchSchema(db);
 const c=counts[choice-1],max=counts.filter((_,i)=>i!==choice-1).map(x=>c+'>='+x).join(' AND ');
 const r=await db.prepare("UPDATE community_novel_branch_polls SET status='settled',winner=? WHERE guild_id=? AND novel_id=? AND chapter_no=? AND status='tie' AND "+max).bind(choice,g,n,chapter).run();
 return r.meta?.changes===1;
}
