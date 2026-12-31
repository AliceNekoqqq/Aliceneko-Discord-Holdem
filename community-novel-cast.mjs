// Fiction-only, self-authored NPC cards. Never reads ordinary chat or relationship memory.
const S=[
 "CREATE TABLE IF NOT EXISTS community_novel_cast(guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,user_id TEXT NOT NULL,alias TEXT NOT NULL,profile TEXT NOT NULL,status TEXT NOT NULL,revision TEXT NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(guild_id,novel_id,user_id))",
 "CREATE UNIQUE INDEX IF NOT EXISTS community_novel_cast_alias ON community_novel_cast(guild_id,novel_id,alias COLLATE NOCASE)",
 "CREATE TABLE IF NOT EXISTS community_novel_cast_versions(guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,version INTEGER NOT NULL,PRIMARY KEY(guild_id,novel_id))",
 "CREATE TABLE IF NOT EXISTS community_novel_cast_jobs(job_id TEXT PRIMARY KEY,guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,version INTEGER NOT NULL)",
 "CREATE TABLE IF NOT EXISTS community_novel_cast_consents(guild_id TEXT NOT NULL,novel_id TEXT NOT NULL,user_id TEXT NOT NULL,PRIMARY KEY(guild_id,novel_id,user_id))"
];
export async function initCastSchema(db){await db.batch(S.map(s=>db.prepare(s)));}
const key=v=>typeof v==='string'&&/^[\w-]{1,80}$/.test(v);
function scope(g,n,u){if(!key(g)||!key(n)||(u!==undefined&&!key(u)))throw Error('invalid_scope');}
function field(v,max,min=1){if(typeof v!=='string'||v.trim().length<min||v.length>max||/[\u0000-\u001f\u007f]/.test(v))throw Error('invalid_npc_profile');return v.trim();}
export function normalizeNpc(card){
 const alias=field(card.alias,30).normalize('NFKC');if(!/^[\p{L}\p{N} _·-]+$/u.test(alias)||/^(?:soyo|苏幽璃)$/i.test(alias.replace(/[ _·-]/g,'')))throw Error('invalid_npc_alias');
 return {alias,personality:field(card.personality,120),voice:field(card.voice,100),role:field(card.role,100),boundaries:{comedy:card.comedy===true,defeat:card.defeat===true,antagonist:card.antagonist===true,exit:card.exit===true}};
}
const versionSQL="COALESCE((SELECT version FROM community_novel_cast_versions WHERE guild_id=? AND novel_id=?),0)";
export async function castVersion(db,g,n){scope(g,n);await initCastSchema(db);return Number((await db.prepare('SELECT '+versionSQL+' AS version').bind(g,n).first()).version);}
// Pending-only profiles are not yet authorized for the writer. Track successful consent
// separately so only previously confirmed aliases are sent as exclusions after revocation.
const activeGuard=alias=>({sql:"status='active' AND (? IS NULL OR alias=?)",args:[alias,alias]});
const confirmedGuard=revision=>({sql:"status='active' AND revision=?",args:[revision]});
const eligible=(guard)=>"EXISTS(SELECT 1 FROM community_novel_cast WHERE guild_id=? AND novel_id=? AND user_id=? AND "+guard.sql+")";
const remember=(db,g,n,u,guard)=>db.prepare("INSERT INTO community_novel_cast_consents(guild_id,novel_id,user_id) SELECT ?,?,? WHERE "+eligible(guard)+" ON CONFLICT(guild_id,novel_id,user_id) DO NOTHING").bind(g,n,u,g,n,u,...guard.args);
const bump=(db,g,n,u,guard)=>db.prepare("INSERT INTO community_novel_cast_versions(guild_id,novel_id,version) SELECT ?,?,1 WHERE "+eligible(guard)+" ON CONFLICT(guild_id,novel_id) DO UPDATE SET version=version+1").bind(g,n,g,n,u,...guard.args);
const invalidate=(db,g,n,u,guard)=>db.prepare("UPDATE ai_writing_jobs SET status='blocked',brief='{}',draft='',error='novel_cast_changed',updated_at=? WHERE status='queued' AND id IN (SELECT job_id FROM community_novel_cast_jobs WHERE guild_id=? AND novel_id=?) AND "+eligible(guard)).bind(Date.now(),g,n,g,n,u,...guard.args);
export async function getNpc(db,g,n,u){scope(g,n,u);await initCastSchema(db);return db.prepare('SELECT alias,profile,status,revision FROM community_novel_cast WHERE guild_id=? AND novel_id=? AND user_id=?').bind(g,n,u).first();}
export async function applyNpc(db,g,n,u,card,expectedRevision=null){
 scope(g,n,u);await initCastSchema(db);
 if(expectedRevision!==null&&!key(expectedRevision))throw Error('invalid_revision');
 const p=normalizeNpc(card),rev=crypto.randomUUID(),now=Date.now(),baseGuard=activeGuard(p.alias);
 const guard={sql:baseGuard.sql+' AND (? IS NULL OR revision=?)',args:[...baseGuard.args,expectedRevision,expectedRevision]};
 // Restrict total cards, including withdrawn aliases, so the suppression list stays bounded.
 const w=await db.prepare('SELECT 1 AS found FROM community_novels WHERE guild_id=? AND id=?').bind(g,n).first();if(!w)throw Error('novel_not_found');
 const r=await db.batch([
 db.prepare("INSERT INTO community_novel_cast(guild_id,novel_id,user_id,alias,profile,status,revision,updated_at) SELECT ?,?,?,?,?, 'pending',?,? WHERE (SELECT COUNT(*) FROM community_novel_cast WHERE guild_id=? AND novel_id=?)<24 AND NOT EXISTS(SELECT 1 FROM community_novel_cast WHERE guild_id=? AND novel_id=? AND user_id=?) AND (? IS NULL OR ?='new') ON CONFLICT(guild_id,novel_id,user_id) DO NOTHING").bind(g,n,u,p.alias,JSON.stringify(p),rev,now,g,n,g,n,u,expectedRevision,expectedRevision),
 // Only active -> pending changes what the writer can use; a never-confirmed application cannot cancel another chapter.
 remember(db,g,n,u,guard),bump(db,g,n,u,guard),invalidate(db,g,n,u,guard),
 db.prepare("UPDATE community_novel_cast SET profile=?,status='pending',revision=?,updated_at=? WHERE guild_id=? AND novel_id=? AND user_id=? AND alias=? AND revision<>? AND (? IS NULL OR revision=?)").bind(JSON.stringify(p),rev,now,g,n,u,p.alias,rev,expectedRevision,expectedRevision)]);
 if(!(r[0].meta?.changes||r[4].meta?.changes)){
  const current=expectedRevision===null?null:await getNpc(db,g,n,u);
  if(expectedRevision!==null&&(expectedRevision==='new'?!!current:current?.revision!==expectedRevision))throw Error('novel_npc_revision_changed');
  throw Error('novel_npc_alias_locked_or_full');
 }
 return getNpc(db,g,n,u);
}
export async function confirmNpc(db,g,n,u,revision){
 scope(g,n,u);if(!key(revision))throw Error('invalid_revision');await initCastSchema(db);const rev=crypto.randomUUID(),guard=confirmedGuard(rev);
 const r=await db.batch([
 db.prepare("UPDATE community_novel_cast SET status='active',revision=?,updated_at=? WHERE guild_id=? AND novel_id=? AND user_id=? AND revision=? AND status='pending' AND (SELECT COUNT(*) FROM community_novel_cast WHERE guild_id=? AND novel_id=? AND status='active')<12").bind(rev,Date.now(),g,n,u,revision,g,n),
 remember(db,g,n,u,guard),bump(db,g,n,u,guard),invalidate(db,g,n,u,guard)]);
 return r[0].meta?.changes===1;
}
export async function withdrawNpc(db,g,n,u){
 scope(g,n,u);await initCastSchema(db);const rev=crypto.randomUUID(),guard=activeGuard(null);
 const r=await db.batch([
 remember(db,g,n,u,guard),bump(db,g,n,u,guard),invalidate(db,g,n,u,guard),
 db.prepare("UPDATE community_novel_cast SET status='withdrawn',profile='',revision=?,updated_at=? WHERE guild_id=? AND novel_id=? AND user_id=? AND status<>'withdrawn'").bind(rev,Date.now(),g,n,u)]);
 return r[3].meta?.changes===1;
}
export async function readCastSnapshot(db,g,n){
 scope(g,n);await initCastSchema(db);
 // Snapshot the roster and its version in a single query, including the empty roster.
 const rows=(await db.prepare("SELECT "+versionSQL+" AS version,c.alias,c.status,c.profile,EXISTS(SELECT 1 FROM community_novel_cast_consents a WHERE a.guild_id=c.guild_id AND a.novel_id=c.novel_id AND a.user_id=c.user_id) AS previously_confirmed FROM (SELECT 1) x LEFT JOIN community_novel_cast c ON c.guild_id=? AND c.novel_id=? ORDER BY c.alias").bind(g,n,g,n).all()).results;
 return {version:Number(rows[0]?.version||0),active:rows.filter(r=>r.status==='active').map(r=>JSON.parse(r.profile)),excluded:rows.filter(r=>r.previously_confirmed&&(r.status==='withdrawn'||r.status==='pending')).map(r=>r.alias)};
}
export async function isCastJobCurrent(db,g,n,job){
 await initCastSchema(db);
 const r=await db.prepare('SELECT version FROM community_novel_cast_jobs WHERE job_id=? AND guild_id=? AND novel_id=?').bind(job,g,n).first();
 return !!r&&Number(r.version)===await castVersion(db,g,n);
}
