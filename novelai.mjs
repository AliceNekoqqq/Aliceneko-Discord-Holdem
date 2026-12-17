// One dedicated PokerTable object owns the account-wide queue, across all guilds.
import {DEFAULT_POSITIVE_PREFIX,DEFAULT_POSITIVE_SUFFIX,DEFAULT_NEGATIVE_PROMPT} from './novelai-default-prompts.mjs';
import {HONGXIAODOU_IMAGE_INSTRUCTION} from './novelai-character-profile.mjs';
import {openImagePreferences,handleImagePreferences,IMAGE_MODEL_CHOICES} from './novelai-preferences-ui.mjs';
import {imageExtension,readImageBatch} from './novelai-images.mjs';
import {imageApi,MAX_IMAGE_BYTES,isV5Model,readV5Images,readV5Quota} from './novelai-v5.mjs';
import {APPEARANCE_MAX_LENGTH,loadAppearanceCaptions,manageAppearance,manageAppearanceDraft} from './novelai-appearance.mjs';
import {appearanceEditorEntry} from './novelai-appearance-ui.mjs';
export {imagePreferencesInteraction} from './novelai-preferences-ui.mjs';
export const NOVELAI_OBJECT='system-novelai-images-v1';
export const BATCH_INTERVAL=35000;
const RATE_LIMIT_WAIT=65000;
const RATE_LIMIT_RETRIES=1;
const JOB_TTL=30*60000;
const LEASE=150000;
export const IMAGE_DEFAULTS=Object.freeze({enabled:true,model:'nai-diffusion-4-5-full',width:832,height:1216,steps:28,scale:5,sampler:'k_euler_ancestral',noise_schedule:'karras',cfg_rescale:0.15,seed:-1,n_samples:1,quality:false,prompt_prefix:DEFAULT_POSITIVE_PREFIX,prompt_suffix:DEFAULT_POSITIVE_SUFFIX,negative_prompt:DEFAULT_NEGATIVE_PROMPT});
const MODELS=IMAGE_MODEL_CHOICES.map(([,id])=>id);
const SAMPLERS=['k_euler','k_euler_ancestral','k_dpmpp_2m','k_dpmpp_2s_ancestral','k_dpmpp_sde'];
const RANGES={width:[64,1536],height:[64,1536],steps:[1,50],scale:[0,10],cfg_rescale:[0,1],seed:[-1,4294967295],n_samples:[1,4]};
const TEXTS=['prompt_prefix','prompt_suffix','negative_prompt'];
const clean=s=>typeof s==='string'?s.trim():'';
const imageRequestBody=s=>clean(s).replace(/```[\s\S]*?```|^[ \t]*>.*$|`[^`\n]*`/gm,' ');
const imageQuotes=/“[^”]*”|「[^」]*」|"[^"]*"/g;
const directImageText=(s,placeholder=' ')=>imageRequestBody(s).replace(imageQuotes,placeholder);
const validReply=s=>typeof s==='string'&&s.trim()&&s.length<=1700&&!/"(?:image|artistNote|parameterEvidence|relationship)"\s*:/.test(s);
const DEFAULT_ARTIST_NOTE='画好啦～我照着你给的方向画了一版，你看看是不是你想象中的感觉？';

function cleanArtistNote(value){
 const note=clean(value).replace(/\s+/gu,' ');
 if(!note||note.length>160||/^[{\[]|[<>`]|https?:\/\/|@(?:everyone|here)\b/iu.test(note))return '';
 return note;
}
function rateLimitDeadline(response,now){
 const header=response.headers.get('Retry-After')?.trim();
 const supplied=/^\d+$/.test(header||'')?now+Number(header)*1000:Date.parse(header||'');
 const deadline=Number.isSafeInteger(supplied)&&supplied<=8640000000000000?supplied:0;
 return Math.max(now+RATE_LIMIT_WAIT,deadline);
}
const privateReply=content=>({type:4,data:{content:content.length>1950?content.slice(0,1900)+'\n（较长内容已截断）':content,flags:64,allowed_mentions:{parse:[]}}});
export function imageParameters(input={},admin=false){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('参数须为 JSON 对象。');
 const out={};
 for(const [k,v]of Object.entries(input)){
  if(k==='enabled'&&admin){if(typeof v!=='boolean')throw Error('enabled 须为 true 或 false。');out[k]=v;}
  else if(k==='model'){if(!MODELS.includes(v))throw Error('请选择支持的 NovelAI 模型：V5 Full/Curated、V4.5 Full/Curated、V4 Full 或 V3。');out[k]=v;}
  else if(k==='sampler'){if(!SAMPLERS.includes(v))throw Error('不支持此采样器。');out[k]=v;}
  else if(k==='noise_schedule'){if(!['karras','exponential','polyexponential','native'].includes(v))throw Error('不支持此噪声调度。');out[k]=v;}
  else if(k==='quality'){if(typeof v!=='boolean')throw Error('quality 须为 true 或 false。');out[k]=v;}
  else if(TEXTS.includes(k)){if(typeof v!=='string'||v.length>4000)throw Error(k+' 须为最多4000字的文本。');out[k]=v;}
  else if(RANGES[k]){const [min,max]=RANGES[k];if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max||(!['scale','cfg_rescale'].includes(k)&&!Number.isInteger(v)))throw Error(k+' 超出可用范围。');if(['width','height'].includes(k)&&v%64)throw Error('宽高须为64的倍数。');out[k]=v;}
  else throw Error('不支持的参数：'+k);
 }
 return out;
}
export function resolveImageParameters(defaults,prefs={},once={}){
 const p={...IMAGE_DEFAULTS,...imageParameters(defaults,true),...imageParameters(prefs),...imageParameters(once)};
 if(p.width*p.height>1048576)throw Error('单张最多1048576像素，请调小宽高。');
 return p;
}
export function imageRequest(prompt,p,appearanceCaptions=[]){
 const v5=isV5Model(p.model),v4=p.model.startsWith('nai-diffusion-4');
 const input=[p.prompt_prefix,clean(prompt),...(!v4&&!v5?appearanceCaptions:[]),p.prompt_suffix].filter(Boolean).join(', ');
 if(!clean(prompt)||input.length>12000)throw Error('请提供画面描述，完整提示词最多12000字。');
 const seed=p.seed===-1?crypto.getRandomValues(new Uint32Array(1))[0]:p.seed;
 const parameters={params_version:3,width:p.width,height:p.height,steps:p.steps,scale:p.scale,sampler:p.sampler,noise_schedule:p.noise_schedule,cfg_rescale:p.cfg_rescale,seed,n_samples:p.n_samples,negative_prompt:p.negative_prompt,qualityToggle:false,ucPreset:3,sm:false,sm_dyn:false,dynamic_thresholding:false,legacy:false,legacy_v3_extend:false,deliberate_euler_ancestral_bug:false,prefer_brownian:true};
 if(v5||v4){
  const charCaptions=appearanceCaptions.map((char_caption,index)=>({
   char_caption,centers:[{x:(index+0.5)/appearanceCaptions.length,y:0.5}]
  }));
  const negativeCaptions=charCaptions.map(({centers})=>({char_caption:'',centers}));
  const useCoords=v5||charCaptions.length>1;
  parameters.v4_prompt={caption:{base_caption:input,char_captions:charCaptions},use_coords:useCoords,use_order:true};
  parameters.v4_negative_prompt={caption:{base_caption:p.negative_prompt,char_captions:negativeCaptions},legacy_uc:false};
 }
 if(v5){
  return {input,model:p.model,action:'generate',use_new_shared_trial:true,parameters:{
   ...parameters,params_version:4,stream:'msgpack',image_format:'png',straight_alpha:true,
   ucPresetId:'none',qualityPresetId:'none',legacy_uc:false,use_coords:true,
   controlnet_strength:1,add_original_image:true,autoSmea:false,normalize_reference_strength_multiple:true
  }};
 }
 return {input,model:p.model,action:'generate',parameters};
}
export const IMAGE_INSTRUCTION='生图工具：只在当前用户亲自要求画图、生成图片、自拍或想看具体画面时调用，结合对话理解要画的内容；引用、历史、示例、假设、否定、仅询问功能不调用。保留其他JSON字段，额外输出image:null或image:{"prompt":"详细英文画面提示词","evidence":"逐字复制本轮用户表达生图意图的片段","parameters":{},"parameterEvidence":{}}。无其他结构时输出{"reply":"自然回复","image":null}。引号外已有明确画图要求时，引号中的题名或意境是画面内容。例如「画一个“无人知我”意境下的你」应绘制，evidence填“画一个”，在prompt中表现该意境。仅转述他人的画图请求时仍填image:null。人物外貌依据可信人设和本轮要求，不混淆姐姐与妹妹。提示词结构固定为：前置正面模板 → image.prompt中的本次画面描述 → 后置正面模板；负面模板独立发送。你只生成中间的本次画面描述，优先按主体身份/人数、外貌与表情、服装和动作、场景、构图视角、光影排列，通常用50–100个英文词；不要复述固定模板、追加画师串/年份/通用质量词，也不要把尺寸/步数等参数写进prompt。三栏模板由程序按本次覆盖、个人偏好、默认值拼接，只有用户明确更换某栏时才在parameters输出prompt_prefix/prompt_suffix/negative_prompt，不能为了补充场景而擅自覆盖整栏。parameters仅放本轮明确指定的参数，不自行填默认值；每一项parameterEvidence须逐字复制表达该值的本轮片段，支持中文数字和口语表达，由你转换成API需要的数值、布尔值或枚举；无明确参数则两者为空对象。是否调用、是否否定、参数归属和后文修改均由你理解语义判断，程序不通过关键词或正则提取。可用字段model,width,height,steps,scale,sampler,noise_schedule,cfg_rescale,seed,n_samples,prompt_prefix,prompt_suffix,negative_prompt。尺寸可写1024*1024、1024×1024、1024x1024，分别提取width和height；步数、CFG、rescale、种子、张数等本轮明确要求也只覆盖本次。比如“我要一张猫咪图，1024*1024，24步，CFG 6”应调用生图并提取width=1024,height=1024,steps=24,scale=6；不能因未使用“画”字而漏掉请求。不能改默认设置或个人偏好。本轮提供的新外貌词写进对应主体的 appearanceSubjects.detail；未使用分角色描述时写进 image.prompt。若同一用户正在回应上一轮对尚未提交的画图请求所询问的外貌或画面细节，补充说明本身就是本轮证据，即使没有重复说“画图”。逐字复制本轮说明中未置于引号或代码块内的一段；仅分享外貌、介绍角色或请求保存外貌时不调用。信息齐全时必须输出完整image对象，reply只写简短应答，勿承诺正在整理、即将提交、已排队或已出图。需要补充时直接问缺少的信息。image为后台数据，不能出现在reply。'+'\n'+HONGXIAODOU_IMAGE_INSTRUCTION+'\n如果用户明确要求 NovelAI V5 或 V5 Full，model 填 nai-diffusion-5-full；如果明确要求 V5 Curated，填 nai-diffusion-5-curated。仅询问 V5 余额时，引导使用 /ai 生图 额度，不触发生图。';
export const ARTIST_NOTE_INSTRUCTION='image 有值时，在其中增加 "artistNote"。用红小豆的第一人称写一小段中文，1–2句，最多120字。假设红小豆刚把画递给客人，随口回聊一处这次已经做过的画面设计。直接说选了什么、为什么这么处理，比如“窗边那盏灯我特意选了暖色，雨夜看着就没那么冷清了。”避免“我想画”“我想让”“本来想”“打算”“准备用”等构思或预告句式。开头和说法随画面变化。只取本次请求及 image.prompt 里的光线、动作、构图、配色等设计，不声称检查过成图，也不确认成图里未经核实的细节。别提聊天记忆、个人外貌标签原文、英文关键词、参数、链接或艾特。artistNote 由程序在发图成功后另发，别写进 reply。';
export function isUnconfirmedImageReply(reply){
 const drawing=/(?:正在|这就|马上|现在|稍后|已经|已|立刻|接下来)[^。！？!?\n]{0,60}(?:整理(?:你的)?(?:画面描述|生图提示词)|提交(?:这次|本次)?生图|开始(?:生图|生成图片)|生成(?:好|完)?(?:一张|图片|画面)|出图)/u;
 const queued=/(?:送|放|加|排)(?:进|到|入|去)生图队列|画[^。！？!?\n]{0,40}(?:送|放|加|排)(?:进|到|入|去)队列|生图[^。！？!?\n]{0,12}(?:已排队|排队[了啦])|(?:画像|照片|合照|生图|画作)[^。！？!?\n]{0,28}安排上/u;
 return drawing.test(reply)||queued.test(reply);
}

// A clear imperative can request one more model pass, but cannot authorize a queue entry by itself.
export function isExplicitImageRequest(text){
 // A quoted subject can fill the object slot, but never supply the drawing verb.
 const direct=directImageText(text,'□').trim();
 if (/[?？]|(?:举例|示例|怎么|写法|如果)/u.test(direct)) return false;
 const request=direct.replace(/^(?:(?:请(?:你)?|帮我|给我|麻烦你?)[ \t]*)*/u,'');
 return /^(?:用(?:这个|这些|这段|这套|我的|你的)?(?:外貌|描述|提示词|设定)[ \t]*)?(?:(?:画|生成)(?:一?[张幅组]|一个|一下)\s*\S|画(?:我|你|<@!?\d{1,20}>))/u.test(request)
  || /^(?:我想要|我要|我想看)[ \t]*一?[张幅组][^，。！？!?；;\n]{0,30}(?:图(?:片|像)?|照(?:片)?|画)(?=$|[，。！!；;、\s])/u.test(request);
}

export function isImageCancellation(text){
 return /(?:^|[，。！？!?；;\s])\s*(?:算了(?:吧)?|取消(?:这次|本次)?生图|(?:别|不用|不必|不要)(?:再|继续)?(?:画|生图|生成图片)了)\s*[。！!~～]*$/u.test(directImageText(text).trim());
}
function matchesImageEvidence(source,direct,evidence){
 if(direct.includes(evidence))return true;
 // Only a separate, explicit request permits evidence spanning a quoted topic.
 if(isImageCancellation(source)||!(isExplicitImageRequest(source)||source.startsWith('请画图：')))return false;
 return imageRequestBody(source).includes(evidence);
}
export function decodeImageReply(raw,text){
 const rawText=String(raw).trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
 if(!rawText.startsWith('{')){if(!validReply(rawText))throw Error('invalid_image_reply');return {reply:rawText,image:null};}
 let parsed;try{parsed=JSON.parse(rawText);}catch{
  const match=rawText.match(/^\s*\{\s*"reply"\s*:\s*("(?:[^"\\]|\\.)*")/);
  if(match&&validReply(JSON.parse(match[1])))return {reply:JSON.parse(match[1]),image:null};
  throw Error('invalid_image_reply');
 }
 if(!validReply(parsed.reply))throw Error('invalid_image_reply');
 const i=parsed.image,e=clean(i?.evidence),source=clean(text);
 const direct=directImageText(source);
 if(!i||e.length<2||!matchesImageEvidence(source,direct,e))return {reply:parsed.reply,image:null};
 const prompt=clean(i.prompt);if(!prompt||prompt.length>4000)return {reply:parsed.reply,image:null};
 const parameters={};
 for(const [k,value]of Object.entries(i.parameters||{})){const evidence=clean(i.parameterEvidence?.[k]);if(evidence&&direct.includes(evidence))parameters[k]=value;}
 try{return {reply:parsed.reply,image:{prompt,parameters:imageParameters(parameters),artistNote:cleanArtistNote(i.artistNote)||DEFAULT_ARTIST_NOTE,...(Array.isArray(i.appearanceSubjects)?{appearanceSubjects:i.appearanceSubjects}: {})}};}
 catch(e){return {reply:'生图参数有误：'+e.message,image:null};}
}
export async function imageRpc(env,payload){
 if(!env.TABLES)throw Error('生图服务尚未就绪。');
 const r=await env.TABLES.get(env.TABLES.idFromName(NOVELAI_OBJECT)).fetch('https://internal',{method:'POST',body:JSON.stringify({op:'novelai',...payload})});
 const data=await r.json();if(data.error)throw Error(data.error);return data;
}
const JSON_OPTION={type:3,name:'参数',description:'高级JSON参数（可选），如 {"cfg_rescale":0.2,"prompt_suffix":"soft lighting"}',max_length:6000};
const settingOptions=[
 {type:3,name:'模型',description:'生图模型',choices:IMAGE_MODEL_CHOICES.map(([name,value])=>({name,value}))},
 {type:3,name:'尺寸',description:'图片宽高',choices:[{name:'竖图 832×1216',value:'832x1216'},{name:'横图 1216×832',value:'1216x832'},{name:'方图 1024×1024',value:'1024x1024'},{name:'小方图 640×640',value:'640x640'}]},
 {type:4,name:'步数',description:'生成步数，1–50',min_value:1,max_value:50},
 {type:10,name:'引导强度',description:'CFG，引导模型遵循提示词的强度，0–10',min_value:0,max_value:10},
 {type:4,name:'数量',description:'每批图片数量，1–4',min_value:1,max_value:4},
 {type:3,name:'采样器',description:'生成算法',choices:SAMPLERS.map(value=>({name:value,value}))},
 {type:4,name:'种子',description:'-1为随机；固定数字可辅助复现',min_value:-1,max_value:4294967295},
 {type:3,name:'前置正面',description:'替换前置正面提示词；留空不填则沿用默认',max_length:4000},
 {type:3,name:'后置正面',description:'替换AI画面描述之后的正面提示词；不填则沿用默认',max_length:4000},
 {type:3,name:'负面提示',description:'替换独立负面提示词；不填则沿用默认',max_length:4000},
 JSON_OPTION
];
const directOptions={模型:'model',步数:'steps',引导强度:'scale',数量:'n_samples',采样器:'sampler',种子:'seed',前置正面:'prompt_prefix',后置正面:'prompt_suffix',负面提示:'negative_prompt',风格前缀:'prompt_prefix',反向提示:'negative_prompt',质量词:'quality',开放:'enabled'};
const personOption={type:6,name:'人物',description:'选择要画的本人或同服成员，使用对方的生图外貌'};
export const imageCommandGroup={type:2,name:'生图',description:'NovelAI 生图与个人偏好',options:[
 {type:1,name:'额度',description:'私密查看红小豆共享账号的 NovelAI V5 生图额度'},
 {type:1,name:'外貌',description:'查看我的生图外貌，或打开 AI 标签助手',options:[
  {type:3,name:'提示词',description:'直接保存英文标签。不填可打开私密外貌面板。',min_length:1,max_length:APPEARANCE_MAX_LENGTH},
  {type:5,name:'清除',description:'清除自己保存的本服外貌'}
 ]},
 {type:1,name:'查看',description:'私密查看参数、队列或完整提示词',options:[{type:3,name:'范围',description:'选择默认、个人覆盖或当前生效配置',choices:[{name:'当前生效',value:'effective'},{name:'默认参数',value:'defaults'},{name:'个人覆盖',value:'preferences'}]},{type:3,name:'提示词',description:'选择一栏查看完整内容',choices:[{name:'前置正面',value:'prompt_prefix'},{name:'后置正面',value:'prompt_suffix'},{name:'负面提示',value:'negative_prompt'}]}]},
 {type:1,name:'偏好',description:'打开独立私密面板，填写我的生图参数和提示词'},
 {type:1,name:'重置',description:'清除我的生图偏好，重新跟随默认值'},
 {type:1,name:'绘制',description:'使用默认参数或个人偏好生成图片',options:[{type:3,name:'描述',description:'画面提示词（建议英文，也可在聊天中请红小豆整理）',required:true,max_length:4000},personOption,...settingOptions]},
 {type:1,name:'默认',description:'开发者调整全局默认参数和开放开关',options:[{type:5,name:'开放',description:'是否接受玩家生图请求'},...settingOptions]},
 {type:1,name:'试画',description:'开发者在开放前用当前默认参数试画',options:[{type:3,name:'描述',description:'画面提示词',required:true,max_length:4000},...settingOptions]}
]};
export async function handleImageCommand(env,i,action,preparePrompt){
 try{
  const user=String(i.member?.user?.id||i.user?.id||'');
  const guild=String(i.guild_id||i.guild?.id||'');
  if(action.name==='额度')return privateReply(await readV5Quota(env.NOVELAI_API_KEY,fetch,env.NOVELAI_API_BASE_URL));
  const admin=Boolean(env.DEVELOPER_DISCORD_USER_ID)&&user===String(env.DEVELOPER_DISCORD_USER_ID);
  if(['默认','试画'].includes(action.name)&&!admin)return privateReply('只有开发者可以调整默认参数或开放前试画。');
  if(action.name==='偏好'&&!(action.options||[]).length)return openImagePreferences(i,payload=>imageRpc(env,payload));
  const values=Object.fromEntries((action.options||[]).map(o=>[o.name,o.value]));
  if(action.name==='外貌'){
   const result=await imageRpc(env,{action:'外貌',guild,user,appearance:values.提示词,clear:values.清除});
   const reply=privateReply(result.notice);
   if(values.提示词===undefined&&values.清除!==true)reply.data.components=[appearanceEditorEntry(guild,user)];
   return reply;
  }
  const params=values.参数?JSON.parse(values.参数):{};
  for(const [name,key]of Object.entries(directOptions))if(Object.hasOwn(values,name))params[key]=values[name];
  if(values.尺寸){const [width,height]=values.尺寸.split('x').map(Number);params.width=width;params.height=height;}
  let prompt=values.描述,once=params,appearanceSubjects,artistNote;
  if(['绘制','试画'].includes(action.name)){
   if(!clean(prompt))throw Error('请提供画面描述。');
   if(!env.NOVELAI_API_KEY)throw Error('NovelAI 密钥尚未配置。');
   const settings=await imageRpc(env,{action:'查看',user});
   if(!settings.defaults.enabled&&action.name!=='试画')return privateReply('生图功能当前未开放。');
   resolveImageParameters(settings.defaults,action.name==='试画'?{}:settings.preferences,params);
   if(!preparePrompt)throw Error('画面描述整理服务尚未就绪。');
   const person=values.人物;
   const chosen=person&&i.data?.resolved?.users?.[person];
   if(person&&(chosen?.id!==person||chosen.bot))throw Error('请选择本服务器内要画的真人成员。');
   const prepared=await preparePrompt(prompt,person);
   prompt=prepared.prompt;once={...prepared.parameters,...params};appearanceSubjects=prepared.appearanceSubjects;artistNote=prepared.artistNote;
  }
  const result=await imageRpc(env,{action:action.name,user,admin,params:once,prompt,artistNote,id:String(i.id),channel:String(i.channel_id),...(appearanceSubjects?.length?{guild,appearanceSubjects}:{})});
  if(action.name==='查看')return imageSettingsReply(result,values);
  return privateReply(result.notice||JSON.stringify(result,null,2));
 }catch(e){return privateReply(e instanceof SyntaxError?'参数JSON格式有误。':e.message);}
}
export const handleImagePreferencesInteraction=(env,i)=>handleImagePreferences(i,payload=>imageRpc(env,payload));
export function imageSettingsReply(result,values={}){
 const labels={prompt_prefix:'前置正面',prompt_suffix:'后置正面',negative_prompt:'负面提示'},scope=values.范围||'effective';
 const config=scope==='defaults'?result.defaults:scope==='preferences'?result.preferences:{...result.defaults,...result.preferences};
 const names={effective:'当前生效',defaults:'默认参数',preferences:'个人覆盖'};
 if(TEXTS.includes(values.提示词)){
  const field=values.提示词,text=config[field];
  return {type:4,data:{flags:64,allowed_mentions:{parse:[]},content:'正面顺序：前置正面 → AI本次画面描述 → 后置正面；负面独立发送。',embeds:[{title:names[scope]+' · '+labels[field],description:text===undefined?'未设置，沿用默认。':text===''?'（空）':'```\n'+text+'\n```',color:0xe8a0b7}]}};
 }
 const scalar=Object.fromEntries(Object.entries(config).filter(([key])=>!TEXTS.includes(key)&&key!=='quality'));
 return privateReply(names[scope]+'\n'+JSON.stringify(scalar,null,2)+'\n'+TEXTS.map(k=>labels[k]+'：'+(Object.hasOwn(config,k)?config[k]===''?'空':config[k].length+'字':'沿用默认')).join('\n')+'\n正面顺序：前置正面 → AI本次画面描述 → 后置正面；负面独立。\n用 /ai 生图 查看 的「提示词」选项查看任意一栏全文。\n队列等待'+result.queued+'批；每批间隔35秒。');
}
export class NovelAIService{
 constructor(host,fetcher=fetch,now=()=>Date.now()){this.host=host;this.storage=host.ctx.storage;this.env=host.env;this.fetcher=(...args)=>fetcher(...args);this.now=now;}
 async state(){
  const s=await this.storage.get('novelaiState');
  if(!s)return {defaults:{...IMAGE_DEFAULTS},defaultsRevision:5,queue:[],recent:[],notBefore:0,inflight:null};
  if((s.defaultsRevision||1)<2){s.defaults.cfg_rescale=0.15;s.defaultsRevision=2;await this.storage.put('novelaiState',s);}
  if(s.defaultsRevision<3){s.defaults={...s.defaults,prompt_prefix:DEFAULT_POSITIVE_PREFIX,prompt_suffix:DEFAULT_POSITIVE_SUFFIX,negative_prompt:DEFAULT_NEGATIVE_PROMPT,quality:false};s.defaultsRevision=3;await this.storage.put('novelaiState',s);}
  if(s.defaultsRevision<4){s.defaults.enabled=true;s.defaultsRevision=4;await this.storage.put('novelaiState',s);}
  // Apply newly supplied global prompt templates once without altering personal preferences or active jobs.
  if(s.defaultsRevision<5){s.defaults={...s.defaults,prompt_prefix:DEFAULT_POSITIVE_PREFIX,prompt_suffix:DEFAULT_POSITIVE_SUFFIX,negative_prompt:DEFAULT_NEGATIVE_PROMPT};s.defaultsRevision=5;await this.storage.put('novelaiState',s);}
  return s;
 }
 async save(s){
  await this.storage.put('novelaiState',s);
  if(s.inflight)await this.storage.setAlarm(s.inflight.expires);
  else if(s.queue.length){
   const headExpiry=s.queue[0].created+JOB_TTL;
   await this.storage.setAlarm(Math.max(this.now()+1,Math.min(s.notBefore,headExpiry)));
  }else await this.storage.deleteAlarm();
 }
 async dispatch(p){
  if(p.action==='外貌')return manageAppearance(this.storage,p);
  if(p.action==='appearanceDraft')return manageAppearanceDraft(this.storage,p,this.now());
  const s=await this.state(),key='imagePreferences:'+p.user;
  if(p.action==='status')return {configured:Boolean(this.env.NOVELAI_API_KEY),enabled:s.defaults.enabled,model:s.defaults.model,cfg_rescale:s.defaults.cfg_rescale,promptStructure:'prefix-ai-body-suffix',defaultsRevision:s.defaultsRevision,defaultPromptLengths:TEXTS.map(k=>({field:k,length:s.defaults[k].length})),queued:s.queue.length,busy:!!s.inflight,intervalSeconds:35,rateLimitRetries:RATE_LIMIT_RETRIES,transport:'fetch-wrapper-v1',preferencesUi:'native-panel-v1',recent:s.recent.slice(-5).map(({status,at,stage,errorCode,providerStatus,deliveryStatus,noticeDelivered})=>({status,at,stage,errorCode,providerStatus,deliveryStatus,noticeDelivered}))};
  if(p.action==='查看')return {defaults:s.defaults,preferences:await this.storage.get(key)||{},queued:s.queue.length,busy:!!s.inflight,intervalSeconds:35};
  if(p.action==='默认'){
   if(!p.admin)throw Error('只有开发者可以调整默认参数。');
   s.defaults=resolveImageParameters({...s.defaults,...imageParameters(p.params,true)});await this.save(s);return {notice:'默认参数已更新。使用 /ai 生图 查看 可查看参数或三栏提示词全文。'};
  }
  if(p.action==='偏好'||p.action==='偏好编辑'){
   const prefs={...await this.storage.get(key)||{},...imageParameters(p.params)};
   if(p.action==='偏好编辑'){
    if(!Array.isArray(p.unset)||p.unset.some(k=>!Object.hasOwn(IMAGE_DEFAULTS,k)||k==='enabled'))throw Error('无效的个人参数项。');
    for(const field of p.unset)delete prefs[field];
   }
   resolveImageParameters(s.defaults,prefs);
   await this.storage.put(key,prefs);return {notice:'个人生图偏好已保存；只对你生效。提示词按前置正面 → AI本次画面描述 → 后置正面拼接，负面独立发送。使用 /ai 生图 查看 可看全文。'};
  }
  if(p.action==='重置'){await this.storage.delete(key);return {notice:'已清除个人生图偏好，之后跟随默认参数。'};}
  if(!['绘制','试画'].includes(p.action))throw Error('未知生图操作。');
  if(p.action==='试画'&&!p.admin)throw Error('只有开发者可以开放前试画。');
  if(!s.defaults.enabled&&p.action!=='试画')return {notice:'生图功能已接入，正在等待开发者调整默认参数后开放。',accepted:false};
  if(!this.env.NOVELAI_API_KEY)throw Error('NovelAI 密钥尚未配置。');
  if(!/^\d{1,20}$/.test(p.user)||!/^\d{1,20}$/.test(p.id)||!/^\d{1,20}$/.test(p.channel))throw Error('生图请求来源无效。');
  if(s.recent.some(x=>x.id===p.id)||s.queue.some(x=>x.id===p.id)||s.inflight?.job.id===p.id)return {notice:'这条请求已经受理，不会重复生图。',accepted:false};
  if(s.queue.length+(s.inflight?1:0)>=20)throw Error('生图队列已满，请稍后再试。');
  if(s.queue.some(x=>x.user===p.user)||s.inflight?.job.user===p.user)throw Error('你还有生图请求在排队或生成，请等完成后再发起。');
  const prefs=p.action==='试画'?{}:await this.storage.get(key)||{};
  const params=resolveImageParameters(s.defaults,prefs,p.params||{});
  const appearanceCaptions=await loadAppearanceCaptions(this.storage,p.guild,p.appearanceSubjects);
  const request=imageRequest(p.prompt,params,appearanceCaptions);
  const artistNote=cleanArtistNote(p.artistNote);
  s.queue.push({id:p.id,user:p.user,channel:p.channel,reference:p.reference||null,request,created:this.now(),...(artistNote?{artistNote}:{})});
  await this.save(s);return {accepted:true,notice:`已加入生图队列：${params.width}×${params.height}，${params.steps}步，CFG ${params.scale}，rescale ${params.cfg_rescale}，${params.n_samples}张。前面有${s.queue.length-1+(s.inflight?1:0)}批。触发限流时可能延后，完成后会发到本频道。`};
 }
 async claim(){
  const s=await this.state(),now=this.now();
  if(s.inflight){
   if(s.inflight.expires>now){await this.save(s);return null;}
   const job=s.inflight.job;s.inflight=null;s.recent.push({id:job.id,status:'unknown',at:now});s.recent=s.recent.slice(-500);s.notBefore=now+BATCH_INTERVAL;await this.save(s);return {expired:job};
  }
  const job=s.queue[0];
  if(!job){await this.save(s);return null;}
  if(now-job.created>=JOB_TTL){s.queue.shift();s.recent.push({id:job.id,status:'expired',at:now});s.recent=s.recent.slice(-500);await this.save(s);return {expired:job};}
  if(s.notBefore>now){await this.save(s);return null;}
  s.queue.shift();
  s.inflight={job,expires:now+LEASE};await this.save(s);return {job};
 }
 async alarm(){
  const claim=await this.host.ctx.blockConcurrencyWhile(()=>this.claim());
  if(!claim)return;
  if(claim.expired){await this.notice(claim.expired,'这次生图已过期或结果无法确认，没有自动重试，请检查频道后重新发起。');return;}
  const {job}=claim;let status='failed',stage='provider_request',providerStatus=null,deliveryStatus=null,errorCode=null,noticeDelivered=null;
  let limitUntil=0,retryRateLimit=false,sentImage;
  try{
   const base=imageApi(this.env.NOVELAI_API_BASE_URL);
   const gateway=base==='https://nai.tiaoshu.de';
   const count=job.request.parameters.n_samples;
   const v5=isV5Model(job.request.model),streaming=v5&&!gateway;
   let path=streaming?'/ai/generate-image-stream':'/ai/generate-image';
   const headers={Authorization:'Bearer '+this.env.NOVELAI_API_KEY,Accept:streaming?'application/msgpack':'application/json'};
   let body=JSON.stringify(job.request);
   if(gateway){
    // This gateway serves completed images for both model families on the synchronous route.
    path+=count===1?'?raw=1&format=image&compress=off':'?compress=off';
    headers.Accept='image/png, application/zip, application/octet-stream, application/json';
    headers['X-No-Compress']='1';
    if(v5)body=JSON.stringify({...job.request,parameters:{...job.request.parameters,stream:undefined}});
   }
   if(streaming){
    const form=new FormData();
    form.append('request',new Blob([body],{type:'application/json'}));
    body=form;
   }else headers['Content-Type']='application/json';
   // Workers supports manual redirects. The HTTP check below rejects 3xx without forwarding the token.
   const response=await this.fetcher(base+path,{method:'POST',headers,body,redirect:'manual',signal:AbortSignal.timeout(100000)});
   providerStatus=response.status;
   if(providerStatus===429){
    limitUntil=rateLimitDeadline(response,this.now());
    retryRateLimit=(job.rateLimitRetries??0)<RATE_LIMIT_RETRIES&&limitUntil<job.created+JOB_TTL&&response.headers.get('cf-mitigated')!=='challenge';
   }
   if(!response.ok){const e=Error('novelai_http');e.status=response.status;throw e;}
   stage='provider_decode';
   const images=streaming?await readV5Images(response,count):await readImageBatch(response,count);
   if(!Array.isArray(images)||images.length!==count)throw Error('invalid_image_response');
   const form=new FormData(),attachments=[];let total=0;
   for(const [index,bytes]of images.entries()){
    total+=bytes.length;
    if(total>MAX_IMAGE_BYTES)throw Error('image_response_too_large');
    const ext=imageExtension(bytes),filename=`novelai-${index+1}.${ext}`;
    form.append(`files[${index}]`,new Blob([bytes],{type:'image/'+ext}),filename);attachments.push({id:index,filename});
   }
   const p=job.request.parameters;
   const modelName=v5?IMAGE_MODEL_CHOICES.find(([,id])=>id===job.request.model)[0]:'NovelAI';
   form.append('payload_json',JSON.stringify({content:`🎨 <@${job.user}> · ${modelName} · ${p.width}×${p.height} · ${p.steps}步 · CFG ${p.scale} · 种子 ${p.seed}`,attachments,nonce:job.id,enforce_nonce:true,allowed_mentions:{parse:[]},...(job.reference?{message_reference:{message_id:job.reference,fail_if_not_exists:false}}:{})}));
   stage='discord_upload';status='delivery_failed';
   const sent=await this.fetcher('https://discord.com/api/v10/channels/'+job.channel+'/messages',{method:'POST',headers:{Authorization:'Bot '+this.env.BOT_TOKEN},body:form,signal:AbortSignal.timeout(15000)});
   deliveryStatus=sent.status;
   if(!sent.ok)throw Error('image_delivery_failed');
   status='sent';
   sentImage=sent;
  }catch(e){
   if(retryRateLimit){
    console.info('novelai_job_rate_limit_wait',{providerStatus,retryAt:limitUntil});
   }else{
    errorCode=/Illegal invocation/.test(e.message||'')?'fetch_binding':['TimeoutError','AbortError'].includes(e.name)?'timeout':e.status?'http':stage==='provider_decode'?'response_format':'request_failed';
    console.warn('novelai_job_failed',{stage,errorCode,providerStatus,deliveryStatus});
    noticeDelivered=await this.notice(job,status==='delivery_failed'?'图片已生成，但发送失败；没有自动重新生图。':stage==='provider_decode'?'生图服务已返回结果，但图片格式、大小或数量不符合要求，未发送到频道。为避免重复扣费，未自动重试。':e.status===401||e.status===403?'NovelAI 凭证无效或没有访问权限，请联系开发者。':e.status===402?'NovelAI 额度不足，请联系开发者。':e.status===429?`NovelAI 限流，这批已结束。请在 <t:${Math.ceil(limitUntil/1000)}:R> 后再试。`:'本次生图失败或结果无法确认，没有自动重试。若频道已出现图片，请勿重复发起。');
   }
  }
  finally{
   await this.host.ctx.blockConcurrencyWhile(async()=>{
    const s=await this.state();
    if(s.inflight?.job.id!==job.id)return;
    const now=this.now();
    s.inflight=null;
    s.notBefore=Math.max(now+BATCH_INTERVAL,limitUntil);
    if(retryRateLimit)s.queue.unshift({...job,rateLimitRetries:(job.rateLimitRetries??0)+1});
    else{
     s.recent.push({id:job.id,status,at:now,stage,errorCode,providerStatus,deliveryStatus,noticeDelivered});
     s.recent=s.recent.slice(-500);
    }
    await this.save(s);
   });
  }
  if(sentImage&&job.artistNote){
   const message=await sentImage.json().catch(()=>null);
   const reference=message?.id;
   if(typeof reference==='string'&&/^\d{1,20}$/.test(reference)){
    const delivered=await this.notice(job,job.artistNote,{reference,nonce:'note-'+job.id,failIfNotExists:true});
    if(!delivered)console.warn('novelai_artist_note_delivery_failed');
   }
  }
 }
 async notice(job,content,{reference=job.reference,nonce=job.id,failIfNotExists=false}={}){
  try{
   const response=await this.fetcher('https://discord.com/api/v10/channels/'+job.channel+'/messages',{
    method:'POST',headers:{Authorization:'Bot '+this.env.BOT_TOKEN,'Content-Type':'application/json'},
    body:JSON.stringify({content,allowed_mentions:{parse:[]},nonce,enforce_nonce:true,...(reference?{message_reference:{message_id:reference,fail_if_not_exists:failIfNotExists}}:{})}),
    signal:AbortSignal.timeout(8000)
   });
   return response.ok;
  }catch{return false;}
 }
}
