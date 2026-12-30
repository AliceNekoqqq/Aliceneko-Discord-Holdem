// Proposals are bounded per next chapter and closed before a writing job is queued.
const schema=[
 "CREATE TABLE IF NOT EXISTS community_novel_proposals(guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,chapter_no INTEGER NOT NULL,id TEXT NOT NULL,author_id TEXT NOT NULL,idea TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'open',yes_count INTEGER NOT NULL DEFAULT 0,no_count INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL,PRIMARY KEY(guild_id,novel_id,id))",
 "CREATE TABLE IF NOT EXISTS community_novel_votes(guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,proposal_id TEXT NOT NULL,user_id TEXT NOT NULL,choice INTEGER NOT NULL CHECK(choice IN (0,1)),PRIMARY KEY(guild_id,novel_id,proposal_id,user_id))",
 "CREATE TABLE IF NOT EXISTS community_novel_proposal_windows(guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,chapter_no INTEGER NOT NULL,closed_at INTEGER NOT NULL,PRIMARY KEY(guild_id,novel_id,chapter_no))"
];
export async function initProposalSchema(db){for(const s of schema)await db.prepare(s).run();}
const key=v=>typeof v==='string'&&/^[\w-]{1,80}$/.test(v);
function scope(guild,id){if(!key(guild)||!key(id))throw Error('invalid_scope');}
export async function submitNovelProposal(db,guild,id,user,idea,expectedChapter=null){
 scope(guild,id);if(!key(user)||typeof idea!=='string'||idea.trim().length<5||idea.length>240)throw Error('invalid_proposal');
 if(expectedChapter!==null&&(!Number.isSafeInteger(expectedChapter)||expectedChapter<1))throw Error('invalid_chapter_number');
 await initProposalSchema(db);
 const proposal='p-'+crypto.randomUUID().slice(0,8),now=Date.now();
 const r=await db.prepare("INSERT INTO community_novel_proposals(guild_id,novel_id,chapter_no,id,author_id,idea,created_at) SELECT guild_id,id,chapter_no+1,?,?,?,? FROM community_novels w WHERE guild_id=? AND id=? AND pending_job IS NULL AND (? IS NULL OR w.chapter_no+1=?) AND NOT EXISTS(SELECT 1 FROM community_novel_proposal_windows x WHERE x.guild_id=w.guild_id AND x.novel_id=w.id AND x.chapter_no=w.chapter_no+1) AND (SELECT COUNT(*) FROM community_novel_proposals p WHERE p.guild_id=w.guild_id AND p.novel_id=w.id AND p.chapter_no=w.chapter_no+1)<8 AND NOT EXISTS(SELECT 1 FROM community_novel_proposals p WHERE p.guild_id=w.guild_id AND p.novel_id=w.id AND p.chapter_no=w.chapter_no+1 AND p.author_id=?)").bind(proposal,user,idea.trim(),now,guild,id,expectedChapter,expectedChapter,user).run();
 if(r.meta?.changes!==1)throw Error('novel_proposal_window_unavailable');
 return proposal;
}
export async function voteNovelProposal(db,guild,id,proposal,user,choice){
 scope(guild,id);if(!key(proposal)||!key(user)||![0,1].includes(choice))throw Error('invalid_vote');
 await initProposalSchema(db);
 const r=await db.prepare("INSERT INTO community_novel_votes(guild_id,novel_id,proposal_id,user_id,choice) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM community_novel_proposals p JOIN community_novels w ON w.guild_id=p.guild_id AND w.id=p.novel_id WHERE p.guild_id=? AND p.novel_id=? AND p.id=? AND p.status='open' AND p.chapter_no=w.chapter_no+1 AND w.pending_job IS NULL AND NOT EXISTS(SELECT 1 FROM community_novel_proposal_windows x WHERE x.guild_id=w.guild_id AND x.novel_id=w.id AND x.chapter_no=w.chapter_no+1)) ON CONFLICT(guild_id,novel_id,proposal_id,user_id) DO UPDATE SET choice=excluded.choice").bind(guild,id,proposal,user,choice,guild,id,proposal).run();
 return r.meta?.changes===1;
}
export async function closeNovelProposals(db,guild,id,expectedChapter=null){
 scope(guild,id);if(expectedChapter!==null&&(!Number.isSafeInteger(expectedChapter)||expectedChapter<1))throw Error('invalid_chapter_number');await initProposalSchema(db);
 // Counts and threshold are taken from the same statement/snapshot. A tie never passes.
 const yes="(SELECT COUNT(*) FROM community_novel_votes v WHERE v.guild_id=community_novel_proposals.guild_id AND v.novel_id=community_novel_proposals.novel_id AND v.proposal_id=community_novel_proposals.id AND v.choice=1)";
 const no=yes.replace("v.choice=1","v.choice=0");
 // Close the chapter even with zero proposals. The lock and settlement are one D1 batch.
 const r=await db.batch([
  db.prepare("INSERT INTO community_novel_proposal_windows(guild_id,novel_id,chapter_no,closed_at) SELECT guild_id,id,chapter_no+1,? FROM community_novels WHERE guild_id=? AND id=? AND pending_job IS NULL AND (? IS NULL OR chapter_no+1=?) ON CONFLICT(guild_id,novel_id,chapter_no) DO NOTHING").bind(Date.now(),guild,id,expectedChapter,expectedChapter),
  db.prepare("UPDATE community_novel_proposals SET yes_count="+yes+",no_count="+no+",status=CASE WHEN "+yes+">=5 AND "+yes+"*5>=("+yes+"+"+no+")*3 THEN 'approved' ELSE 'rejected' END WHERE guild_id=? AND novel_id=? AND status='open' AND chapter_no=(SELECT chapter_no+1 FROM community_novels WHERE guild_id=? AND id=? AND pending_job IS NULL AND (? IS NULL OR chapter_no+1=?))").bind(guild,id,guild,id,expectedChapter,expectedChapter)
 ]);
 return r[1].meta?.changes||0;
}
export async function listNovelProposals(db,guild,id,chapter){
 scope(guild,id);await initProposalSchema(db);
 if(!Number.isSafeInteger(chapter)||chapter<1)throw Error('invalid_chapter_number');
 return (await db.prepare("SELECT p.id,p.idea,p.status,p.chapter_no,CASE WHEN p.status='open' THEN (SELECT COUNT(*) FROM community_novel_votes v WHERE v.guild_id=p.guild_id AND v.novel_id=p.novel_id AND v.proposal_id=p.id AND v.choice=1) ELSE p.yes_count END AS yes_count,CASE WHEN p.status='open' THEN (SELECT COUNT(*) FROM community_novel_votes v WHERE v.guild_id=p.guild_id AND v.novel_id=p.novel_id AND v.proposal_id=p.id AND v.choice=0) ELSE p.no_count END AS no_count FROM community_novel_proposals p WHERE p.guild_id=? AND p.novel_id=? AND p.chapter_no=? ORDER BY p.created_at,p.id").bind(guild,id,chapter).all()).results;
}


export async function isProposalWindowClosed(db,guild,id,chapter){
 scope(guild,id);if(!Number.isSafeInteger(chapter)||chapter<1)throw Error('invalid_chapter_number');
 await initProposalSchema(db);
 return !!await db.prepare('SELECT 1 AS closed FROM community_novel_proposal_windows WHERE guild_id=? AND novel_id=? AND chapter_no=?').bind(guild,id,chapter).first();
}
