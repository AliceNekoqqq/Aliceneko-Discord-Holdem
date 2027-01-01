// Reader-safe queries: only chapters with a confirmed publication in the configured forum.
import {initNovelSchema} from './community-novel.mjs';
import {initPublicationSchema,splitPublishedText} from './community-novel-forum.mjs';
const snow=v=>typeof v==='string'&&/^\d{17,20}$/.test(v);
async function scope(env,g){if(!env.CHAT_DB||!snow(g)||g!==env.COMMUNITY_NOVEL_TEST_GUILD_ID||!snow(env.COMMUNITY_NOVEL_FORUM_ID))throw Error('novel_reader_scope');await initNovelSchema(env.CHAT_DB);await initPublicationSchema(env.CHAT_DB);return env.CHAT_DB;}
export async function readerChapters(env,g,{offset=0,limit=8}={}){
 const db=await scope(env,g);if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>20)throw Error('invalid_page');
 const where="p.guild_id=? AND p.novel_id='soyo' AND p.forum_id=? AND p.status='published'";
 const args=[g,env.COMMUNITY_NOVEL_FORUM_ID];
 const count=await db.prepare('SELECT COUNT(*) AS total FROM community_novel_publications p JOIN community_novel_chapters c ON c.guild_id=p.guild_id AND c.novel_id=p.novel_id AND c.chapter_no=p.chapter_no WHERE '+where).bind(...args).first();
 const rows=(await db.prepare('SELECT c.chapter_no,c.title,p.thread_id FROM community_novel_publications p JOIN community_novel_chapters c ON c.guild_id=p.guild_id AND c.novel_id=p.novel_id AND c.chapter_no=p.chapter_no WHERE '+where+' ORDER BY c.chapter_no DESC LIMIT ? OFFSET ?').bind(...args,limit,offset).all()).results;
 return {total:Number(count.total),rows:rows.filter(r=>snow(r.thread_id))};
}
export async function readerRewards(env,g,{offset=0,limit=5}={}){
 const db=await scope(env,g);if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>10)throw Error('invalid_page');
 const from=" FROM community_novel_rewards r JOIN community_novel_publications p ON p.guild_id=r.guild_id AND p.novel_id=r.novel_id AND p.chapter_no=r.chapter_no WHERE p.guild_id=? AND p.novel_id='soyo' AND p.forum_id=? AND p.status='published'";
 const args=[g,env.COMMUNITY_NOVEL_FORUM_ID];
 const count=await db.prepare('SELECT COUNT(*) AS total'+from).bind(...args).first();
 const rows=(await db.prepare('SELECT r.chapter_no,r.kind,r.name,r.detail'+from+' ORDER BY r.chapter_no DESC,r.event_no DESC LIMIT ? OFFSET ?').bind(...args,limit,offset).all()).results;
 return {total:Number(count.total),rows};
}

// Public thread starter is the anchor for the initial read; later pages are owner-bound
// ephemeral controls in that same confirmed thread. This is read-only and intentionally
// does not require the separate contribution/voting switch.
export async function readPublishedChapterPage(env,i,chapter,page,{starter=false}={}){
 const uid=i.member?.user?.id,g=i.guild_id,thread=i.channel_id;
 if(env.COMMUNITY_NOVEL_ENABLED!=='1'||!snow(uid)||i.member?.user?.bot||!snow(thread)||!Number.isSafeInteger(chapter)||chapter<1||chapter>100000||!Number.isSafeInteger(page)||page<1||page>100000)return null;
 if(starter&&!snow(i.message?.id))return null;
 const db=await scope(env,g);
 const record=await db.prepare("SELECT c.chapter_no,c.title,c.body,p.thread_id,p.message_id FROM community_novel_publications p JOIN community_novel_chapters c ON c.guild_id=p.guild_id AND c.novel_id=p.novel_id AND c.chapter_no=p.chapter_no WHERE p.guild_id=? AND p.novel_id='soyo' AND p.forum_id=? AND p.status='published' AND p.chapter_no=? AND p.thread_id=?").bind(g,env.COMMUNITY_NOVEL_FORUM_ID,chapter,thread).first();
 if(!record||!snow(record.message_id)||starter&&record.message_id!==i.message.id)return null;
 const pages=splitPublishedText(record.body,1800);if(!pages.length||page>pages.length)return null;
 return {chapter:record.chapter_no,title:record.title,body:pages[page-1],page,total:pages.length,thread:record.thread_id};
}
