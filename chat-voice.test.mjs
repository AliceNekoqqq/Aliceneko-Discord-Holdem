import test from 'node:test';
import assert from 'node:assert/strict';
import {redBeanVoiceRequested as want,redBeanSpeechXml as xml,redBeanVoicePost as post} from './chat-voice.mjs';
const env={AZURE_SPEECH_REGION:'eastasia',AZURE_SPEECH_KEY:'test',BOT_TOKEN:'test-bot'};
const msg={id:'100',channel_id:'123',content:'用语音回答我'};
test('opt in, veto and five percent boundary',()=>{
  assert.ok(want(msg.content,()=>1));
  assert.ok(!want('不要用语音回答',()=>0));
  assert.ok(want('你好',()=>.049));
  assert.ok(!want('你好',()=>.05));
});
test('styles, escaping, no mentions, stage directions or links',()=>{
  const body=xml('（脸红）**好呀** <@123> & <x>');
  assert.match(body,/embarrassed/);
  assert.match(body,/好呀 &amp; &lt;x&gt;/);
  assert.doesNotMatch(body,/脸红|123/);
  assert.equal(xml('https://example.com'),'');
  assert.equal(xml('啊'.repeat(181)),'');
});
test('missing config and bad region do not call network',async()=>{
  let calls=0;
  for(const e of [{},{...env,AZURE_SPEECH_REGION:'x.invalid/'}])assert.equal(await post(e,msg,'你好',()=>calls++),false);
  assert.equal(calls,0);
});
test('quota and timeout leave text path open',async()=>{
  for(const f of [()=>new Response('',{status:429}),()=>{throw Error()}])assert.equal(await post(env,msg,'你好',f),false);
});
for(const status of [200,403])test('multipart delivery '+status,async()=>{
  const calls=[];
  const ok=await post(env,msg,'好耶！',async(url,opts)=>{
    calls.push([url,opts]);
    return calls.length===1?new Response(new Uint8Array(128),{headers:{'content-type':'audio/mpeg'}}):new Response('',{status});
  });
  assert.equal(ok,status===200);
  assert.equal(calls.length,2);
  assert.match(calls[0][0],/^https:\/\/eastasia\.tts\.speech\.microsoft\.com\//);
  assert.match(calls[0][1].body,/cheerful/);
  const form=calls[1][1].body;
  assert.equal(form.get('files[0]').type,'audio/mpeg');
  assert.equal(JSON.parse(form.get('payload_json')).nonce,msg.id);
});
