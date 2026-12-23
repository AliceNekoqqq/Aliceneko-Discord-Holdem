// The button carries only IDs and a per-attempt nonce. Discord retains the original text and attachments.
export function chatRetryButtons(message){
  return [{type:1,components:[{type:2,style:1,label:'重试',
    custom_id:`chat-retry:${message.author.id}:${message.id}:${crypto.randomUUID()}`}]}];
}

export function chatRetryRequest(i){
  const match=/^chat-retry:(\d{1,20}):(\d{1,20}):[a-f0-9-]{36}$/.exec(i.data?.custom_id);
  const notice=i.message;
  if(!match||i.type!==3||i.data.component_type!==2||!/^\d{1,20}$/.test(notice?.id)||
    notice.author?.id!==i.application_id||notice.channel_id!==i.channel_id||
    notice.message_reference?.message_id!==match[2])throw Error('这条重试按钮已失效。');
  if(match[1]!==i.member?.user?.id)throw Error('只有原消息的发送者可以重试。');
  return {guild:i.guild_id,channel:i.channel_id,user:match[1],source:match[2],notice:notice.id,
    button:i.data.custom_id,bot:i.application_id};
}

export async function retryChat(env,request,generate){
  const {guild,channel,user,source,notice,button,bot}=request;
  const base='https://discord.com/api/v10/channels/'+channel+'/messages/';
  const headers={Authorization:'Bot '+env.BOT_TOKEN,'Content-Type':'application/json'};
  const get=id=>fetch(base+id,{headers,signal:AbortSignal.timeout(6000)});
  // A queued click must still match the live button. Success removes it, failure rotates it.
  const current=await get(notice);
  if(!current.ok)return;
  const reply=await current.json();
  if(reply.author?.id!==bot||reply.message_reference?.message_id!==source||
    !reply.components?.some(row=>row.components?.some(c=>c.custom_id===button)))return;
  const original=await get(source);
  if(!original.ok&&original.status!==404)throw Error('chat_retry_source_unavailable');
  const message=original.ok?await original.json():null;
  if(!message||message.channel_id!==channel||message.id!==source||message.author?.id!==user||
    message.author.bot||message.edited_timestamp||(!message.content?.trim()&&!message.attachments?.length)){
    await fetch(base+notice,{method:'PATCH',headers,signal:AbortSignal.timeout(6000),
      body:JSON.stringify({content:'原消息已修改、删除或无法读取，请重新发送。',components:[],allowed_mentions:{parse:[]}})});
    return;
  }
  await generate({...message,guild_id:guild},bot,notice);
}
