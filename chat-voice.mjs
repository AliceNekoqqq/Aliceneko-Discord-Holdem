// Configure only with the dedicated Azure Speech F0 resource. No secondary paid endpoint.
export function redBeanVoiceRequested(input, random = Math.random) {
  const s=String(input||'').replace(/\s/g,'');
  if(/(?:不|别|禁止|取消|关闭|停止|无需|不想).{0,8}(?:语音|朗读|念出来)|(?:只|用)文字|语音.{0,4}(?:关掉|关闭|不要)/.test(s))return false;
  if(/(?:发|来|用|给|回|听|说|转成).{0,6}语音|语音(?:回|说|讲|读|念|聊)|朗读|念给我听|读给我听|念出来/.test(s))return true;
  return random()<0.05;
}

export function redBeanSpeechXml(reply) {
  const raw=String(reply||'');
  if(!raw||raw.length>340||/https?:|\x60|生图请求|未提交生图|生图参数|<t:/.test(raw))return '';
  const line=raw.replaceAll("**","").replace(/<[@#:][^>]+>|<a:[^>]+>|\*[^*\n]+\*(?!\*)|（[^）]*）|\([^)]*\)/gu,' ')
    .replace(/[\p{Extended_Pictographic}\p{Cc}\u200d\ufe0f*_~|#]/gu,' ').replace(/\s+/g,' ').trim();
  if(!/[\p{L}\p{N}]/u.test(line)||Array.from(line).length>180)return '';
  const style=[[/害羞|脸红|不好意思/,'embarrassed'],[/委屈|难过|呜呜|伤心/,'sad'],[/气死|生气|可恶/,'angry'],[/哼|不高兴/,'disgruntled'],[/喜欢你|抱抱|想你/,'affectionate'],[/开心|太好|好耶|哈哈|嘿嘿|！/,'cheerful']].find(([re])=>re.test(raw))?.[1]||'gentle';
  const safe=line.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  return '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="zh-CN"><voice name="zh-CN-XiaoyiNeural"><mstts:express-as style="'+style+'"><prosody pitch="+5%" rate="+3%">'+safe+'</prosody></mstts:express-as></voice></speak>';
}

export async function redBeanVoicePost(env,message,reply,fetcher=fetch) {
  const region=String(env.AZURE_SPEECH_REGION||'').trim().toLowerCase();
  if(!env.AZURE_SPEECH_KEY||!/^[a-z][a-z0-9]{2,35}$/.test(region)||!redBeanVoiceRequested(message.content))return false;
  try {
    const body=redBeanSpeechXml(reply);
    if(!body)return false;
    const audio=await fetcher('https://'+region+'.tts.speech.microsoft.com/cognitiveservices/v1',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(6500),body,
      headers:{'Ocp-Apim-Subscription-Key':env.AZURE_SPEECH_KEY,'Content-Type':'application/ssml+xml',
        'X-Microsoft-OutputFormat':'audio-24khz-48kbitrate-mono-mp3','User-Agent':'RedBeanVoice'}
    });
    if(!audio.ok||!/^audio\//i.test(audio.headers.get('content-type')||'')){
      console.warn('chat_voice_unavailable',{status:audio.status});
      return false;
    }
    const bytes=await audio.arrayBuffer();
    if(bytes.byteLength<64||bytes.byteLength>1500000)return false;
    const form=new FormData();
    form.append('payload_json',JSON.stringify({content:reply,nonce:message.id,enforce_nonce:true,
      message_reference:{message_id:message.id,fail_if_not_exists:false},allowed_mentions:{parse:[]}}));
    form.append('files[0]',new Blob([bytes],{type:'audio/mpeg'}),'hongxiaodou.mp3');
    const sent=await fetcher('https://discord.com/api/v10/channels/'+message.channel_id+'/messages',{
      method:'POST',headers:{Authorization:'Bot '+env.BOT_TOKEN},body:form,signal:AbortSignal.timeout(8000)
    });
    return sent.ok;
  }catch{console.warn('chat_voice_unavailable');return false;}
}
