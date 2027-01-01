// Normalize only the final answer in OpenAI-compatible novel responses.
// Never persist reasoning, refusal text, raw error payloads, or credential echoes.
export const writerResponseErrors={
 invalid_or_sensitive_draft:'旧版响应校验失败（空回复、格式异常、超长或密钥拦截；无法追溯具体原因）',
 invalid_response_json:'上游返回的不是有效 JSON',
 invalid_provider_response:'上游返回异常响应（HTTP 成功但含错误对象）',
 invalid_response_choices:'上游未返回可用的 choices',
 invalid_response_format:'上游正文格式不受支持',
 invalid_response_empty:'上游未返回有效正文',
 invalid_response_reasoning_only:'上游只返回了思考内容，没有最终正文',
 invalid_response_filtered:'上游拒绝或过滤了本次输出',
 invalid_response_oversize:'上游完整响应超过安全存储上限',
 invalid_response_credential:'响应触发凭据保护，内容未保存',
 output_length_limit:'模型输出 token 达上限，稿件可能截断'
};
export const describeWritingError=code=>writerResponseErrors[code]?writerResponseErrors[code]+'（'+code+'）':code;
export function extractNovelResponse(data,key,limit){
 if(data&&typeof data==='object'&&data.error!=null)throw Error('invalid_provider_response');
 const choice=Array.isArray(data?.choices)?data.choices[0]:null;
 if(!choice||typeof choice!=='object'||!choice.message||typeof choice.message!=='object')throw Error('invalid_response_choices');
 const msg=choice.message;
 if(choice.finish_reason==='content_filter'||(typeof msg.refusal==='string'&&msg.refusal.trim()))throw Error('invalid_response_filtered');
 let content=msg.content;
 if(Array.isArray(content)){
  if(!content.every(p=>p&&p.type==='text'&&typeof p.text==='string'))throw Error('invalid_response_format');
  content=content.map(p=>p.text).join('');
 }else if(content!=null&&typeof content!=='string')throw Error('invalid_response_format');
 if(typeof content!=='string'||!content.trim()){
  if((typeof msg.reasoning_content==='string'&&msg.reasoning_content.trim())||(typeof msg.reasoning==='string'&&msg.reasoning.trim()))throw Error('invalid_response_reasoning_only');
  throw Error('invalid_response_empty');
 }
 if(key&&content.includes(key))throw Error('invalid_response_credential');
 if(content.length>limit)throw Error('invalid_response_oversize');
 return {content,finishReason:choice.finish_reason};
}

// Only a single complete JSON object, either bare or in one whole Markdown fence, is accepted.
// This does not search for braces, extract from prose, complete broken JSON, or alter the saved raw text.
export function parseNovelJson(raw){
 if(typeof raw!=='string')throw Error('invalid_novel_json');
 const text=raw.trim();const fence=/^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/i.exec(text);
 const value=JSON.parse(fence?fence[1]:text);
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('invalid_novel_json');return value;
}
// Thinking/reasoning may share the provider's output-token allowance, even for short JSON.
export const NOVEL_REVIEW_TOKENS=8192;
export const dailyPlanTokenBudget=(start,target)=>Number.isSafeInteger(start)&&Number.isSafeInteger(target)&&target-start>=3&&target-start<=4?12288:8192;
export const knownLengthResult=(status,error)=>status==='needs_revision'&&(error===''||error==='output_length_limit');
