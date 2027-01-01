// Discord-native visual system, intentionally independent of authorization and state.
const color=0xB7748A, caution=0xD6A36B;
const icons={
 home:'🏠',catalog:'📖',rewards:'🎁',community:'🧭',editor:'🛠️',card:'👤',
 branch:'🗳️',proposals:'💬',proposal_form:'✍️',npc_form:'✍️',npc_confirm:'✅',
 status:'📊',outline:'🗂️',draft:'📝',generate:'✒️',publish_list:'📤',
 forum_admin:'📊',forum_logs:'📋',forum_refresh:'▶️',forum_start:'▶️',forum_pause:'⏸️',
 approve:'✅',reject:'↩️',withdraw:'↩️',create:'✨',settle:'🔒',branch_open:'🗳️',
 branch_close:'🔒',forum_retry:'⚠️',retry:'⚠️'
};
const titles={home:'小说大厅',catalog:'章节目录',rewards:'系统奖励图鉴',community:'共创中心',
 branch:'主线抉择',proposals:'剧情提案',proposal_pick:'剧情提案',proposal_view:'剧情提案',
 branch_vote:'主线抉择',proposal_vote:'剧情提案',card:'我的角色',card_back:'我的角色',
 npc_confirm:'我的角色',editor:'编辑控制台',status:'连载状态',outline:'今日大纲',draft:'稿件审阅',
 publish_list:'发布管理',publish:'发布管理',forum_admin:'论坛维护',forum_logs:'运行日志'};
function actionOf(button){
 const id=button.custom_id||'';
 return id.startsWith('novel-panel:')?id.split(':')[2]:id.startsWith('novel-public:')?id.slice(13):'';
}
function styledButton(button){
 if(button.type!==2)return button;
 const action=actionOf(button),label=button.label||'';
 const emoji=/^刷新/.test(label)?'🔄':/^返回|^取消$/.test(label)?'↩️':
  button.style===5?'📖':/^投票 [ABC]$/.test(label)?null:/^确认$/.test(label)?'✅':icons[action];
 // Preserve the label, ID, disabled state, and danger/positive semantics exactly.
 return emoji&&Array.from(label).length<=8?{...button,emoji:{name:emoji}}:button;
}
const trimTitle=(s)=>Array.from(s).slice(0,120).join('');
export function styleNovelSurface(payload,{action='home',publicPost=false}={}){
 if(!payload||typeof payload.content!=='string')return payload;
 const rows=(payload.components||[]).map(r=>({...r,components:r.components.map(styledButton)}));
 const text=payload.content;
 // The body is moved, not copied. Explicit empty content clears the previous message on PATCH.
 // Every existing paragraph remains visible, including authorization warnings and failure details.
 const head=/^## ([^\n]+)\n?/.exec(text);
 const confirm=rows.some(r=>r.components.some(b=>b.label==='确认'&&b.style===4));
 const title=head?head[1]:confirm?'确认操作':titles[action]||'操作结果';
 const description=(head?text.slice(head[0].length):text).trim()||' ';
 const footer=publicPost?'群友共创连载 · 按钮打开私密个人终端':'个人终端 · 仅你可见';
 const embed={color:confirm?caution:color,author:{name:publicPost?'红小豆 / 系统终端':'红小豆 / 连载终端'},title:trimTitle(title),description,footer:{text:footer}};
 // The public lobby has real cards for key sections, not a wall of raw links.
 if(publicPost&&head?.[1].includes('系统终端')){
  const parts=description.split(/\n(?:\n)?(?=\*\*(?:连载档案|剧情回顾 · 已公开正文摘录|终端入口|近期章节|追更安排)\*\*)/);
  const fields=parts.slice(1).map(part=>{
   const match=/^\*\*([^*]+)\*\*\s*([\s\S]*)$/.exec(part);
   return match&&{name:match[1],value:match[2].trim()||'暂无内容',inline:false};
  });
  if(fields.length===4&&fields.every(f=>f&&f.value.length<=1024)){
   embed.description=parts[0].trim();
   embed.fields=fields;
  }
 }
 // Maintenance status stays readable at phone width, with full-width sections.
 if(!publicPost&&head?.[1]==='论坛初始化与维护'){
  const parts=description.split(/\n(?:\n)?(?=\*\*(?:常驻终端|运行记录)\*\*)/);
  const fields=parts.slice(1).map(part=>{
   const match=/^\*\*([^*]+)\*\*\s*([\s\S]*)$/.exec(part);
   return match&&{name:match[1],value:match[2].trim()||'暂无内容',inline:false};
  });
  if(fields.length===2&&fields.every(f=>f&&f.value.length<=1024)){
   embed.description=parts[0].trim();
   embed.fields=fields;
  }
 }
 return {...payload,content:'',embeds:[embed],components:rows};
}
