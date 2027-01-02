# 角色兴趣授权的最小上线接入方案（仅本人自选）

这是 #150 的第二阶段：新增独立 `community-novel-character-memory-launch.mjs`。**只通过此 adapter 接入运行时，禁止直接连接原 prototype 的 personal_memory suggestion API。** 即使普通记忆表不存在，launch 全流程仍可工作；SQL 中不引用 ordinary memory、member settings、群聊/个人聊天或关系表。既有原型 legacy suggestion 分支仅保留为隔离审计，不可展示/调用。无生产变量、数据库、模型或 Discord 操作。

## 一、签名交互入口

独立配置 `COMMUNITY_NOVEL_CHARACTER_INTERESTS_ENABLED=1`（默认关闭，实际变量由管理员以后授权），先实现私下本人选择/确认/撤回界面。读取已验证签名的 `i.member.user.id`，不得从 option 传 owner。现有 `community-novel-panel.mjs` 的 `P/cid/parse` 私密 owner-bound custom_id 和 `authorized` 可复用：

- 在当前 `card` panel 的本人 active 卡下放“角色兴趣授权”。把 `interests`、分类选择、确认、撤回动作列为**本人专用**，不能落入 editor 代操作。必检 `canManageOwnCard`（指定 guild、真人 ID）+ 实际启用 feature + 当前操作本人。原 `handleNovelPublicInteraction` 不返回任何本人的事实或选项，只能打开私密入口。在论坛 participation 关闭时，应仍允许本人查看/撤回旧授权（与现有 withdraw 一致）。
- `npcMemoryChoices()` 纯固定标签目录；Discord menu 最多 25 项，按正向/负向或类别分页；最多 6 项，同类别不允许矛盾。不要读取旧昵称或普通记忆。本人反复选择仅改变未确认预览，不动活跃授权。
- 调 `previewLaunchNpcMemory(...,{cardRevision,selectedIds})`，返回过期 token 和明确选中的安全标签。confirm 按钮由独立交互触发，`ownLaunchNpcMemoryPreview(...,previewId)` 读取当前 revision，再 `confirmLaunchNpcMemory(...,{previewId,cardRevision,accepted:true})`；选择框不可隐式确认。使用现有原生 flags=64/allowed_mentions=[]；现有 parser arg 48 字符足够容纳 UUID，无需把完整 cardRevision 拼到 custom_id。取消 `cancelNpcMemoryPreview`。
- `ownLaunchNpcMemory` 和当前 grant id 的二次撤回，其他账号或旧按钮不能撤回新版。用 `revokeNpcMemory`；现有 pending/draft 及已公开文章不得批量删除，清晰提示“后续不再使用；此前已经写出或发出的内容不会自动回收”。如果功能开关被关闭，撤回入口仍需可用。
- private UI 尚未实现。先做实际 signed Worker + D1 mock：抢点/重复确认、跨账号、过期卡、未授权不可见、按钮 custom_id 唯一且≤100、普通 reader 不见兴趣、旧回调无副作用。真实 Discord 客户端另行验收。

## 二、初始化与同版本快照

在已有 `initNovelSchema` 的初始化路径新增 `initNpcMemorySchema(db)`、`initLaunchMemoryLineageSchema(db)`；不开启功能时不改变原端点。撤回已启用授予后仍需继续版本失效判断，不能靠关闭 feature 跳过安全 guard。避免在 `readNovelReviewSnapshot` 快速只读页面每次执行 DDL。

替换 `community-novel.mjs::queueNovelChapter`、`community-novel-planning.mjs::ensureDailyPlan` 及正在开发的手动策划入口中的 `readCastSnapshot`，使用 `readLaunchCastSnapshot(db,g,n,{initialized:true,includeGrantRefs:true})`。它先仅针对 self-selected 授权批处理失效/过期项，再在 **一个 SELECT** 返回 version、原 active/excluded、active 卡与 grant revision 一致的 `fictional_interest_hints`。默认不返回 grant refs；可选 `grantRefs` 是数据库专用的 UUID sidecar，**绝不把整个 snapshot 序列化给模型**。现有 buildNovelBrief/build planner 的 `npc_profiles:roster.active,excluded_aliases:roster.excluded` 保持此投影，并在 requirements 明示兴趣仅为本人许可的可选虚构素材，不是现实人物资料/新人物边界，也不要在 canon 或摘要逐项复述。

现有章节/策划队列插入已比较 `COALESCE(cast_version)=roster.version`，保留这条 guard，不得简化。前置 `launchNpcMemoryReconcileStatements(db,g,n)` 同一 batch；后置 `launchGrantLineageStatements(db,g,n,jobId,roster.grantRefs)`（返回 marker 与完整 sidecar 两条语句），仅在已有 cast job 插入成功、版本匹配且传入精确 grant set 完整等于当前有效全体时写 marker/sidecar。即使 grant 为 0 也必须写 marker。首次插入预期 marker changes=1、sidecar changes=grantRefs.length；缺漏不得调用模型。重复操作必须严格核已有 marker 和版本；后续 claim 对完整性再次检查。手动策划、正文、每日策划要使用相同快照版本；计划已不匹配必须进入人工处理，不能沿用旧 outline。上游 cast revision 变动、撤回、授权内容变更均提高版本。

## 三、模型任务的真实入口必须补齐

以 ec278c4 基线符号为准，手动流水线合并后须逐一复查所有新入口，没有这些改动前不能把兴趣送给模型：

1. **`gemini-writing-jobs.mjs::runWritingJob`**：现有 SELECT queued brief 和 status-only claim 不够。对于通过 `community_novel_cast_jobs` 精确绑定到当前指定 guild/novel 的小说任务，使用同一 batch `...launchNpcMemoryReconcileStatements` + `launchNovelClaimStatement`，只在后者 changes===1 发 API。非小说任务仍原路径。发请求前尽量靠近 fetch 再核 `launchNovelRequestingCurrent`（不仅版本/lineage/history，还核状态仍是 requesting）（不可跨外部网络与 D1 完全原子化，已发请求无法收回）。响应写入不是原无条件 UPDATE：在同一 batch `...reconcile` + `launchNovelResultStatement` + `launchStaleNovelResultStatement`。后者如撤回或 lineage 失效发生在 flight 中，将旧任务 blocked 并记录 may-be-billed；不接收新返回的未授权文本，不覆盖已经存储的历史 brief/draft。unknown 仍保留 unknown，绝不重复调用。若版本一致且仍 requesting，结果一次性入库。
2. **`community-novel-editorial.mjs::runEditorialTick`**：独立审稿把整份 source_context 与 candidate 发给另一个模型，返修又复制原 brief，旧 grant 可能从这些路径复活。现有 source cast version guard 必保留；同一批次插入 review/rewrite cast job 后使用 `copyLaunchGrantLineageStatements`（返回完整源 marker+sidecar 复制语句，必须同批）。读取旧 `readEditorialStatus` report 前必须同时核 source job 与 review job 当前版本；无效只返回状态，无 raw/report。计划输出、手动版 review/revision 新增路径同理。
3. **`community-novel-ui.mjs::readNovelReviewSnapshot` 与 `readNovelReviewPage`**：现有 `castCurrent` 仅控制能否 approve，仍会 display stale raw 与 report（包括 needs_revision、invalid JSON）。改为 version 不匹配时**只返回“授权已变化，不能查看/继续审稿，主动退回后再重新生成”及必要任务状态**，不返回 draft/旧报告文本；同时 JOIN review_job 的 cast version，单独拒绝过期 report。编辑人员得到明确失效及退回按钮，不删除旧稿。所有查看入口（命令、按钮、控制台快速状态、`readNovelDraft` 上层、`readDailyPlan`、今日大纲和 `readEditorialStatus`）同样遮蔽。内部读取 raw 供版本检查不视为允许呈现；被拒绝后不得传新 AI provider。
4. **`community-novel.mjs::recoverCompleteNovelDraft/approveNovelChapter`**：已有 cast snapshot 检查和 version SQL guard 保持，将 reconcile 与实际恢复/批准插入放同 batch，不能让旧 role grant 被审批。已批准/已发布历史章不改、不删；新未批准稿由编辑明确退回。
5. **`community-novel-forum.mjs::publishNovelChapter`**：已有 version 检查和发布 claim version 条件，保留并把 reconcile 前置到同一 claim batch；claim 后再紧靠外部 API 检查。无法撤销已发请求或真实帖子；明确已发历史不删除、不重发，不取消 unknown/sending 锁。
6. **所有新增手动流水线路由/长篇大纲模块**：寻找任何 `ai_writing_jobs` INSERT/claim/update、`community_novel_cast_jobs` INSERT、`draft`/`brief` 输出调用，按以上同等处理。不可只改每日路线。

## 四、精确 grant 及历史派生文本的安全边界

`community_novel_memory_job_grants` 为内部 job+grant UUID sidecar（无事实、用户名字或原消息）。`community_novel_memory_job_lineage` 为内部 job+版本+预期全体 grant 数的完整性 marker（包括空集），每个 launch-aware job 必须有 marker。`launchGrantLineageStatements` 只能在同版本 job 创建事务中绑定当前 grant，`copyLaunchGrantLineageStatements` 把真实 planner/reviewer/rewrite parent 的已确认 lineage 传给后续 job；不允许根据模型生成字串重建旧授权。现有 `community_novel_chapters.job_id` 连接已批准章节 lineage。即使以后另一 grant 恰巧同一兴趣文字，也不是先前 grant 的复活。

**被撤回的兴趣可能被模型写进正文、canon、累计摘要、长篇大纲、预告/分支、人类反馈或 review issues，不能只在文字里搜索“喜欢某物”。** 不能一刀切删除过去的已发布作品或现有历史数据。前置 `launchHistoryCurrent(db,g,n,throughChapter)`；在任意会读取/发送旧历史的队列事务拼入 `launchHistoryGuard(...).sql/args`。若已批准历史章曾使用的精确 grant 已不再活跃，或其已记录的 launch marker 与 sidecar 数量不一致，应进入明确人工处理，禁止把原累计 canon/tail/history/长期纲要直传新模型。当前独立原型未完成“经编辑验证的去授权素材连续性 checkpoint”；因此该阻塞不能自动绕过或假装已消除。可先仅启用用户自选/确认/撤回 UI 而禁止在 prompt 用兴趣，等完整历史安全续写机制做好再启用生成侧。公开旧作品保持原样（UI 明示），新草稿处理只遮蔽而不删除。旧正式章全部尚未经过此 sidecar，因此上线前不要误标历史来源，不用已有旧数据推断授权。预上线 job 沿用已有 cast-only guard，不追溯要求它们有 launch marker；launch-aware job 一旦标识启用，则发送/写入/读取须用严格 marker/lineage/history guard，不能把缺 marker 当默认安全，也不得将其降级到旧路径。若备份、数据库故障或人工操作同时丢失已记录 marker 和所有 sidecar 行，将无法仅靠历史正文重建来源，应人工核对，不承诺自动发现此类灾难性数据丢失。

如果独立计划还没落地历史章，也可能含已撤回 hint：核实际 plan job 的 cast version；审稿/返修前核原稿与上下文 job 的版本；不能仅靠历史 guard，因为它只检查已批准章节的 exact lineage。公开/人工确认属于独立权限，不能从 model verdict 推导。所有测试环节使用 fake API 与隔离 D1。

## 五、已验证

`node --test community-novel-character-memory.test.mjs community-novel-character-memory-launch.test.mjs`，Node 24 内存 SQLite（8 原型 + 11 launch；连续三轮独立内存 DB，各 19/19，共57/57）。launch 测试故意不创建旧 ordinary memory/settings/chat/relationships tables，并校验所有 SQL 不引用它们；只接受 self-selected 选择。包括同一 SQL version+角色兴趣快照、grantRefs 非模型字段、旧 version 无法队列、撤回旧 job 无法 atomic claim、撤回后 flight 返回不得覆盖已有 audit data、unknown 不被迟到响应覆盖、跨 scope claim 无效、精确 grant lineage 与已批准历史关联、同一文字重新授权不视为旧 grant 复活、历史正文不删除。新增对抗复现：原版传空 grantRefs 仍能 claim；现版缺标记、缺项、错误/跨服 grant 和缺源 marker 均拒绝；approved 历史 sidecar 缺漏 fail closed，pre-approval 旧稿保留并可主动退回，重复旧确认/撤回对新版无副作用，unknown/blocked 不接受新的 raw，late unknown 不覆盖。手动/日更真实入口和 Discord UI 未接入，不可把这些独立测试当作线上验收。
