import {unzipSync} from 'fflate/browser';
import {MAX_IMAGE_BYTES} from './novelai-v5.mjs';

// Leave room for base64 and a small JSON envelope. Enforce the cap even without Content-Length.
const MAX_BODY_BYTES=Math.ceil(MAX_IMAGE_BYTES*4/3)+262144;
async function boundedBody(response){
 const reader=response.body?.getReader();
 if(!reader)throw Error('empty_image_response');
 const chunks=[];let size=0;
 try{
  while(true){
   const {done,value}=await reader.read();
   if(done)break;
   size+=value.byteLength;
   if(size>MAX_BODY_BYTES)throw Error('image_response_too_large');
   chunks.push(value);
  }
 }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 if(chunks.length===1)return chunks[0];
 const data=new Uint8Array(size);
 let offset=0;
 for(const chunk of chunks){data.set(chunk,offset);offset+=chunk.length;}
 return data;
}

const starts=(bytes,...signature)=>signature.every((b,i)=>bytes[i]===b);
export function imageExtension(bytes){
 if(starts(bytes,137,80,78,71,13,10,26,10))return 'png';
 if(starts(bytes,255,216,255))return 'jpeg';
 if(starts(bytes,82,73,70,70)&&starts(bytes.subarray(8),87,69,66,80))return 'webp';
 throw Error('invalid_image_response');
}

function batchImages(data,count){
 let entries=0,total=0;
 const names=[];
 const files=unzipSync(data,{filter({name,originalSize,size,compression}){
  if(++entries>32)throw Error('invalid_image_archive');
  if(!/\.(png|jpe?g|webp)$/i.test(name))return false;
  total+=originalSize;
  if(names.length>=count||names.includes(name)||originalSize<1||total>MAX_IMAGE_BYTES||
     (compression===0&&size!==originalSize))throw Error('invalid_image_archive');
  names.push(name);
  return true;
 }});
 return names.sort((a,b)=>a.localeCompare(b,'en',{numeric:true})).map(name=>files[name]);
}

export async function readImageBatch(response,count){
 const data=await boundedBody(response);
 if(starts(data,80,75,3,4))return batchImages(data,count);
 // Some gateways use application/octet-stream for both PNG and ZIP.
 if(starts(data,137,80,78,71)||starts(data,255,216,255)||starts(data,82,73,70,70))return [data];
 const {images}=JSON.parse(new TextDecoder().decode(data));
 if(!Array.isArray(images)||images.length!==count)throw Error('invalid_image_response');
 return images.map(item=>{
  if(typeof item?.image!=='string')throw Error('invalid_image_response');
  const binary=atob(item.image);
  const bytes=new Uint8Array(binary.length);
  for(let i=0;i<bytes.length;i++)bytes[i]=binary.charCodeAt(i);
  return bytes;
 });
}
