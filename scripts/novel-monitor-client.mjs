// Node 20+; dedicated P-256 key, intentionally never use Discord or Gemini credentials.
import {readFile,writeFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
import {NOVEL_MONITOR_PATH,monitorSigningInput} from '../community-novel-monitor.mjs';
const {subtle}=webcrypto;
const [cmd,keyPath,base]=process.argv.slice(2);
const encode=x=>Buffer.from(x).toString('base64url');
if(cmd==='keygen'&&keyPath){
 const pair=await subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
 await writeFile(keyPath,Buffer.from(await subtle.exportKey('pkcs8',pair.privateKey)),{flag:'wx',mode:0o600});
 // Only the public verification key is printed. Private key stays in the designated local file.
 console.log(encode(await subtle.exportKey('spki',pair.publicKey)));
}else if(cmd==='check'&&keyPath&&base){
 const u=new URL(base);
 if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||(u.pathname!=='/'&&u.pathname!==NOVEL_MONITOR_PATH))throw Error('Expected HTTPS Worker origin');
 const url=u.origin+NOVEL_MONITOR_PATH;
 const key=await subtle.importKey('pkcs8',await readFile(keyPath),{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
 const time=String(Date.now()),sig=encode(await subtle.sign({name:'ECDSA',hash:'SHA-256'},key,new TextEncoder().encode(monitorSigningInput(url,time))));
 const r=await fetch(url,{method:'GET',redirect:'error',headers:{'X-Novel-Monitor-Time':time,'X-Novel-Monitor-Signature':sig},signal:AbortSignal.timeout(25000)});
 if(!r.ok){console.error('Monitor HTTP '+r.status);process.exitCode=1;}else{
  const result=await r.json();
  if(result.version!==1||result.scope!=='configured_soyo_novel')throw Error('Unexpected monitor response');
  console.log(JSON.stringify(result,null,2));
 }
}else{console.error('Usage: node scripts/novel-monitor-client.mjs keygen PRIVATE_KEY_FILE | check PRIVATE_KEY_FILE HTTPS_WORKER_ORIGIN');process.exitCode=2;}
