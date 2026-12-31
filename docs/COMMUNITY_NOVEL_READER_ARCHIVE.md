# 群友共创连载：已公开章节的名场面与卷末回顾（基础）

## 当前交付

独立模块 community-novel-reader-archive.mjs 与独立 Discord 面板 helper community-novel-reader-archive-panel.mjs 已实现，当前 stacked integration 分支已接共享面板入口和签名 Worker mock；未启用生产数据或定时任务。它不是自动生成摘要，也不会自行给真实群友分配关系、战斗力或标签。当前只支持人工精选已公开小说正文中的原句：

- **名场面 · 编辑精选原文**：一章一条逐字摘录（8–320 UTF-16 单元），从已审核、已确认发布的原帖选择，不自行编造标题或内容。
- **卷末回顾 · 编辑精选串读**：1–30 个连续且全部已公开的章号，每章一条原文摘录，按章号排序；这不是全量剧情或 AI 总结，也不读取后续大纲。卷界由编辑明确选择，暂不依赖尚未集成的卷级故事规划。
- 每条内容随章节号、原标题、目标论坛原帖链接展示。回顾采用分页的逐章原文选摘，读者不能看到候选稿、剧情档案、未公开预告、选角用户身份、系统私密记录等。

## 调用顺序

API 接收已通过 Discord 签名校验的 interaction；直接复用 canUseNovel / canParticipateNovel 检查指定服务器、论坛与管理员或普通参与权限。不得从任意外部参数拼造此对象；当前作用域只允许配置的 guild + forum + soyo 小说。无 Discord 发帖请求，无 AI 或外部接口，无新 Cloudflare 配置。

1. 运行 `previewReaderArchive(env, interaction, {kind:'highlight',selections:[{chapterNo:1,quote:'从第 1 章已公开正文选取的逐字原句'}]})`，或 `kind:'recap'`，selections 逐章连续提供。仅当前编辑可调用；从已审核和 publication.status=published 的章节校验字面一致性及原帖标识后保存私密预览。返回 id、起止章、已选摘录及 state；同一编辑与完全相同的素材重复提交为同一 id。它不把内容公开。当前预览初始化独立归档表、私有来源证明表与索引；来源证明及预览在同一 D1 batch 内条件写入，不改现有表。所有选定来源通过同一匹配数量闸门后才插入任何证明；如果双源中后章在批次前撤下，前章也不留下孤儿证明，不删除既有共享证明。若初次读取后章节变化，则不创建可批准预览。
2. 编辑使用 `readReaderArchivePreview(env,interaction,id,{offset:0,limit:3})` 私密逐页查看同一预览（原创建者权限与所有证据重新核验，失效/他人预览返回 null），确认已审阅所有预览页（明确告诉用户是摘录而不是自动总结）后，运行 `approveReaderArchive(env,interaction,id)`。只允许原预览创建者在当前合法编辑权限内确认，绑定精确 id，不信任下一次传入的文本、章节或身份。重复成功确认不会多建记录。章节/原帖发生变化、未公开、内容无证据时返回 false，不公开。
3. `listReaderArchive(env,interaction,{kind:'highlight',offset:0,limit:8})` / `kind:'recap'`：只读分页目录，limit 1–10，默认同时展示两种。
4. `readReaderArchive(env,interaction,id,{offset:0,limit:3})`：同一 SQL 快照重新核对内容和来源后返回公开摘录页，limit 1–3；失效或未批准条目返回 null。对外只包含章节号、章节原标题、摘录、原帖 threadId 等公开元数据，不包含 jobId、creatorId 或 messageId。目录与详情均为 SELECT-only，尚未创建归档表时返回空目录/空详情，不触发迁移。另有 `listReaderArchivePreviews(env,interaction,{offset,limit})` 私密列出当前编辑本人有效未批准预览，不能读其他编辑的预览。
5. `hideReaderArchive(env,interaction,id)`：当前授权编辑可隐藏本作用域条目，包括来源已失效的记录；隐藏后该完全相同预览 id 不得重新启用（防止旧确认按钮复活）。要恢复展示需重新选择内容；后续可在 UI 新增显式编辑/重新确认流程。普通读者不可创建、批准、隐藏。

## 防剧透与失效策略

预览只接受逐字引文，不接受额外自由标题、剧情摘要或人物评级。每个证据固定章节 jobId、章节原标题、正文字符长度、逐字引文、论坛、已确认原帖和消息 ID、publication.updated_at，以及精确正文证明 ID。第二轮对抗测试证明仅绑定长度和原句不足：同一章 jobId 不变、正文等长修改但保留原句时旧档案仍会显示。为此新增 `community_novel_archive_source_proofs`，只在编辑明确选择已经公开的来源时，保存该章/正文版本唯一一份私有精确正文快照（同一来源供所有摘录复用；不将全文复制进归档 JSON 或响应）。批准和每次读目录/详情时均在同一 SQL 查询检查完整正文与证明逐字一致。任一卷内章节丢失、已撤下、重新发布（原帖、消息或版本变化）、章节替换、等长篡改或证据不再一致，则整个条目不显示，包括读者已持有的详情 id。公示记录仅依赖现有数据库的 confirmed-published 状态、章节正文及原帖版本；无法独立核验 Discord 侧在首次预览前或之后手动编辑原帖、外部删除等变更。若这些操作未同步数据库发布元数据，本模块不会声称发现或验证了 Discord 原帖的真实内容。已有正式公开章节的作者授权规则仍由原有系统管理；正式撤下章节时应同步修改 publication 状态，使该摘录即刻无法读取。

本模块仅给公开章节附加摘录，不抓取 Discord 聊天记录，不导出全部正文，不推断真实群友关系，也不把尚未出版的角色、设定和卷大纲混入公共视图。所有 SQL 绑定参数；只有编辑主动创建预览时读取至多30章的已公开正文（每章最多20000 UTF-16 单元），用于生成独立精确证明；数据库原子写入且同一完整来源不重复保存。匹配时至多30章按每6章拆成5个JSON绑定，单值保守限制1MB、聚合JSON参数估算含固定SQL开销不超过2MB；异常转义密集的大体积内容在任何归档写入前拒绝，提示编辑拆分为较短连续章段。Cloudflare D1 官方限制见 https://developers.cloudflare.com/d1/platform/limits/（单值2,000,000 bytes、100参数、单SQL100KB、结果50MB；未给单独聚合批次体积上限），因此该聚合限制为本模块保守估算，并非实际生产D1验收。读者接口仅 SELECT 公开摘录与元数据，在数据库内部比较证明，既不加载整卷正文也不输出 proofId/证明全文。证明表或证据缺失立即隐藏，未创建时不进行读者侧迁移；早期未含 proofId 的原型记录需重新预览批准。证明表属于私有数据库完整性记录，不对能任意改写数据库的管理员提供密码学防篡改承诺。当前公开查询不依赖任何新后台轮询。

## 已实现的面板 helper 与共享路由接入（stacked integration）

- 普通读者：从小说大厅/阅读目录的次级按钮“故事回顾”进入，分为“名场面 · 精选原文”“卷末回顾 · 逐章精选”。保持现有 Discord 行/按钮总数、返回键、分页约束和 actor-bound custom_id，不增加新顶层斜杠指令（已有子命令上限）。
- 目录列表显示“第 N 章 · 名场面”或“第 N–M 章 · 卷末精选回顾”；每页详情 1 段，确保完整摘录不被 Discord 限制截断。最多五条目录记录/页，原句短摘录便于区分同章多个精选。标题、摘录作为普通文本转义 Discord Markdown，逐条显示“第 N 章 原标题”及经已校验 guild/threadId 构造的 `https://discord.com/channels/<guild>/<thread>` 链接。始终 `allowed_mentions:{parse:[]}`，遵守 embed 4096/6000 等尺寸限制；摘录可自然换行。没有公开记录时展示“暂无编辑精选”，不能向读者透露私密候选数或失效原因。
- 编辑控制台：“精选档案”页：名场面单次 modal 输入章号及原文；短卷回顾可使用多行表单，提交“章号|原句”的逐章摘录，解析为 selections。现有 helper 的 recap modal 支持 4000 字符内、最多30行，格式为“章号|原句”，不支持多行原句；原文按逐行逐字核验。超过容量的长卷另做 owner-bound 持久草稿、追加/删除章节的后续功能，不能把整卷文本塞入 custom_id 或单次消息。
- 预览页必须私密、逐页可读；明确显示“**原文摘录，不是 AI 总结**”，审批按钮载荷包含目标 id（长度 34 字符）、操作者绑定字段及页码。批准/隐藏二次确认；批准确认页“暂不批准”回到私密预览并保留候选，不会公开。只有显式隐藏才废弃条目并使旧确认不可复活。回调重校验编辑身份与 id；预览最后一页才启用批准按钮，另有“我的待确认精选”恢复迷失的私密预览；按模块返回 true/false 显示结果。不能让旧按钮误确认另一条精选；隐藏操作可从编辑管理页或已批准详情发起。尚未批准的预览仅发起编辑可见，不通过公共目录泄露。
- 后续可将同一批准预览机制用于编辑亲自撰写的回顾说明，但需设计证据关联、防剧透审核和人类确认，不可利用模型自动发布。不建议现在接入战力排行榜/真实人物关系推断；虚构关系/能力也需本人授权、明确剧情证据与单独编辑批准。
- 本 stacked integration 的共享面板接入仅使用以下插入点（基线为长篇规划 #155 的 e31cb921）：
  1. 在 `community-novel-panel.mjs` import `isReaderArchiveAction,isReaderArchiveInteraction,renderReaderArchivePanel,readerArchiveModalResponse,handleReaderArchiveInteraction`。
  2. `novelPanelModalResponse(env,i)` 首行：若 `isReaderArchiveInteraction(i)`，直接返回 `readerArchiveModalResponse(env,i)`。这样原签名 Worker 的 type9 modal 走原有即时回调。
  3. 内部 `handlePanel(env,i)` 首行：若 `isReaderArchiveInteraction(i)`，返回 `handleReaderArchiveInteraction(env,i)`；helper 独立检查 owner/当前 Guild、论坛、编辑与读者权限，并明确区分 type3 按钮和 type5 表单，不能绕过现有授权检查。原 `handleNovelPanelInteraction` 交付边界仍使用 `styleNovelSurface`，不得二次装饰。
  4. 内部 `renderPanel(env,i,action,arg)` 首行：若 `isReaderArchiveAction(action)`，可调用 `renderReaderArchivePanel(env,i,action,String(arg??'0'))`。此入口仅承接只读渲染；批准/隐藏须经合法交互 helper。
  5. 小说大厅原“章节目录 / 系统奖励图鉴”行加入 `button(i,'故事回顾','arc_home')`，共三按钮。编辑从故事回顾中的“精选档案管理”进入；编辑控制台若还有空间可加入 `button(i,'精选档案','arc_manage')`，但需与长篇规划入口协调，保持最多5行、手机端每行2–3个按钮。
  6. 真实 Worker mock 回归：用签名 interaction 从大厅到详情；在编辑端开启 modal、提交 type5、待确认页、翻页及确认，检查 ACK 类型、唯一 custom_id ≤100 字符、私密 flags、普通参与者/跨账号拒绝、原帖失效即时隐藏。当前 helper 已接实际 Worker 路由，并通过签名 interaction + SQLite + mock Discord webhook 的回归；不声称完成真实 Discord 验收。
- 不增加斜杠指令，不修改公共常驻帖/cron/现役待审稿、不发任何真实 Discord 请求。若要让已登记论坛公开大厅可直接打开故事回顾，应单独加入公开入口白名单并沿用现有 verifiedPublicSlot 校验，不能跳过帖子身份验证。
 
## 验证

`node --test community-novel-reader-archive.test.mjs` 使用内存 SQLite/D1 mock，覆盖读者 SELECT-only、审批权限、编辑预览与重复确认、跨 guild/forum/novel、未公开/非连续范围、恶意/超长引文、公开分页、撤下/删除/替换来源全条失效、隐藏后旧确认不复活、编辑身份变化。无需生产数据库或密钥。纳入现有 community-novel*.test.mjs 的专项 CI。追加 `node --test community-novel-reader-archive-panel.test.mjs` 8 个 native 交互 helper 测试：角色门槛、modal 与 type 审核、审批/隐藏/重复确认、跨页私密预览、撤下源失效、格式与边界、唯一按钮 ID、Markdown/链接和禁用 mention 保护。基础 17 项、面板 8 项，总计 25 项通过。新增对抗覆盖：等长改文保留原句、选择与事务之间篡改、并发重复预览/批准/隐藏、缺失证明只读 fail closed、30章×20000 UTF-16、4000字符×30行 modal、20位 owner、180个无效/伪造/错owner回调、Unicode/Markdown 最大边界以及全文/私有元数据不外泄。额外复现双源撤下竞态：修复前预览虽拒绝但残留一个孤儿证明，修复后无孤儿且保留既有共享证明；冲突证明 fail closed。最大30章×20000 UTF16中文/emoji的内存 SQLite 监测：单最大绑定363319 bytes，20个参数，参数JSON1844119 bytes，SQL1701 bytes；病态转义超过保守预算时不写任何归档。真实 Discord 展示与生产 CF/D1 未验收。


## Stacked integration 联合验证

仅在 #155 的 e31cb9213bea604d8fea37ce3338d54d950b5f9c 基线上加入独立归档模块/面板及其测试、文档，并在 community-novel-panel.mjs 增加三个 helper 分流、小说大厅“故事回顾”按钮；编辑管理通过故事回顾进入，不占用长篇档案与手动写稿已有入口。worker.test.mjs 追加真实签名 Worker mock：

- 读者实际 /ai 小说 大厅 → 既有目录/奖励 → 故事回顾；编辑长篇档案、手动写稿、现待审稿等旧路径维持。
- 编辑签名 modal → 私密回顾逐页 → 精确批准；错账号、跨 Guild、伪造 modal 批准、未公开素材拒绝；普通读者可查看已批准回顾、点击正确数据库已确认原帖链接。“暂不批准”保留私密预览。
- 等长正文变化导致整个回顾不可读；旧确认不能复活已隐藏档案；现待审稿原文与任务数量、已批准长篇大纲不变；无 AI/真实 Discord 请求，所有出站仅为 mock webhook PATCH。
- 原小说专项 116/116 + archive 25/25 = 141/141；Worker 签名相关回归 5/5，包括旧交互、审稿、手动、长篇、档案。新增档案单次交互 D1 请求最大 15 次，长篇手动启动最复杂路径 44 次。
- 完整 Worker 本地 fixture 37/40：三项非小说测试失败（桌游 hand alarm、单人拍卖 modal、拍卖素材/atlas），在未改动的同一 e31cb921 fixture 单独重跑三项均失败。当地 fixture 未完整构建实际素材，因此不将完整 Worker 本地检查宣称通过；需等会生成真实素材的正式 PR CI 完成后再判断。
- 本堆叠 PR 保持独立，不修改/合并 #155 或 main，不部署生产。若 #155 后续变更，应基于其最终准确 SHA 重新复核共享文件后更新堆叠集成。