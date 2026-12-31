# 长篇连载连续性基础：全书/卷级大纲与编号伏笔

**本分支已将独立连续性模块接入手动和每日写作、独立策划、审稿及编辑私密面板。** 新功能按作品默认关闭；编辑明确确认后仅影响后续新稿。已有待审稿不迁移、不覆盖、不要求新字段，不修改生产环境变量或自动发布配置。禁止未经编辑确认自动把任何 AI 规划写为正式大纲或已发生设定。

## 1. 数据与生命周期

- community_novel_long_outlines：按 (guild_id, novel_id, revision) 存储编辑明确确认的全书目标和卷计划 JSON、基于哪一已审核章号、创建时间。空记录意味着尚未有长期大纲，不影响写作。各卷顺序连续，从第一章开始，最多20卷。可以在未生成的未来方向有所调整时审批一份新版本，不改写过去版本。已完整写完的卷计划保留原记录；正在写的卷从原起点延续，允许根据群友投票调整未来目标/节拍/结束章号。
- community_novel_clue_events：按作品和章号、序号追加不可变证据事件。编号 F-000001、F-000002 等，由数据库范围内的最大编号确定，而不是模型分配。每条线首次是 introduced，后续可在不同章节 active（强化）或 resolved（真正回收）；可以从 introduced 直接回收，但不得在同一章重复更新、重复引入同名线或复活已回收的线。每章最多6个变化，不提及的线仍保留。
- 每个事件附实际已审核章号、对应任务编号及正文中的逐字证据。只有与已审核章节记录完全对应的事件可检索。正文片段能够被技术验证，但是否真的铺垫/回收某条线，必须由独立审稿和编辑判断。相同含义不同标题的语义重复仍需人工/AI审查。
- 私有数据：本模块不访问 Discord 普通群聊、真实账号记忆、未确认角色资料或 API Key。读写均按同一 Guild、作品隔离；新增文本拒绝常见可识别 Discord ID、邮箱、URL、显式凭据字段及当前排除别名。此校验不是隐私审查的替代。历史档案不篡改；已撤回角色关联的内容从后续模型上下文和伏笔查询过滤，编辑历史大纲仅允许私密查看。全文/未来大纲不放公开论坛、普通群聊、公共奖励图鉴、公开角色卡或公开书目。

## 2. 使用：编辑控制台 → 长篇档案

- 「全书/卷大纲」私密查看；首次「新建首卷」可填写全书方向、卷名、卷末章、卷目标、选填情节节拍，表单提供可修改的示例占位，不需要预先输入整本书。每次可调整全书方向、尚未完成的卷内容或追加下一卷，已完卷只读。非末卷不能单独移动边界（避免推移既有后续卷范围）；卷末可按实际剧情修订。
- 表单提交只产生候选预览，必须再次点「确认保存」。15分钟内、同一编辑、相同作品/章号/大纲修订/角色授权才可批准。取消或重新提交候选会使旧确认无效；最终大纲 INSERT 在同一 D1 事务中核对 exact 当前候选、编辑、版本、内容及数据库时钟有效期，成功后仅消耗该 token。正在处理正文/手动策划或每日批次期间不能改变正式大纲或追踪状态。
- 「启用追踪」须独立确认，不自动开启日更、AI审稿、自动批准或公开发布。未配置大纲也可启用伏笔追踪并正常写稿；关闭后保留历史。独立策划中不会直接保存候选大纲。
- 「伏笔账本」仅编辑可见，分未回收/已回收，显示编号、首见章与最近改变章、原句证据；详情中可逐章翻页。

## 3. 编辑确认的数据格式

新建或修改时先让编辑看到完整候选内容，可以亲自编辑或选择未来经明确确认的 AI 建议。下面只是数据格式的样例，**不是默认剧情或已批准的真实大纲**：

```json
{
  "book_goal": "从失踪群梗出发，在群友的共同选择下逐步揭开系统规则与代价",
  "volumes": [
    {
      "number": 1,
      "title": "起因",
      "start_chapter": 1,
      "end_chapter": 12,
      "goal": "建立群内日常、虚构系统规则和长期悬念，不提前决定全部谜底",
      "beats": ["由具体事件引出系统", "通过人物选择展示规则和代价"]
    },
    {
      "number": 2,
      "title": "回响",
      "start_chapter": 13,
      "end_chapter": 30,
      "goal": "延续已审批事实，并根据获胜提案调整推进方向",
      "beats": ["回查尚未解决的线索", "让之前选择产生结果"]
    }
  ]
}
```

可信编辑路由调用 readApprovedOutline(db,g,n) 得到最新 revision（无记录视为0）；编辑预览确认时绑定 expectedRevision 和 expectedChapter，并再次核验编辑权限和当前角色排除范围。调用 saveApprovedOutline(db,g,n,outline,{editorApproved:true,expectedRevision,expectedChapter,excluded})。直接保存 API 的同一已成功提交可安全重放；UI 确认 token 在成功时原子消耗，重复点击不会创建新版本。冲突版本、章号变化和任何正在等待处理的正文任务都会阻止新保存。旧版本保留供查阅（按 revision 读取）。

大纲是**未来可调整的路线图**；已审核剧情、锁定事实、当前授权、已结算的群友选择优先。不能因为大纲不同就拒绝合规的用户选择，也不能把未发生情节写入 canon。若当前卷超出旧计划终点，writer 的上下文标为 needs_extension，继续按实际已审核状态写作，提示编辑后续扩展，不强制阻塞。

## 4. 当前集成与维护约束

1. CONTINUITY_SCHEMA 随已有 initNovelSchema 批量初始化，新增大纲、伏笔、追踪设置、私密候选四张表和两个唯一索引，不增加逐项 DDL 请求。审稿分页仍走单一 read-only snapshot。数据库 opt-in 默认关闭；未启用不改变旧任务 brief 和审批条件。迁移与实机验收先在隔离 SQLite / D1 测试环境完成。
2. 写作任务：在 community-novel.mjs 的 queueNovelChapter 已取得 work、roster、实际通过的提案/主线与前章资料后，调用 readContinuityContext(db,guild,id,w.chapter_no+1,{excluded:roster.excluded,inputs:[directive,branchDecision?.idea,dailyPlan?.goal,...canon.threads],maxChars:2200})。把返回值写入可信 brief.continuity，追加 CONTINUITY_REQUIREMENTS 到 requirements。**在现有 24000 字符预算裁剪前插入**，如必要缩短不敏感的回顾、资料/大纲/证据摘要，但不要裁剪当前授权、编辑指令、采集到的 outline_revision、已结算选择或锁定事实。增加 outlineVersionGuard(guild,id,continuity.outline_revision) 的 sql/args 至现有 ai_writing_jobs INSERT 条件末尾，保持旧章号、授权版本、提案/投票数和 pending_job 并发检查。这样预读大纲后如编辑并发修改，旧上下文不会进入 writer。禁用或无记录时不创建虚假大纲。
3. 手动与每日策划：可以向策划 brief 提供同一个 scoped continuity 上下文，但只要求规划，不要求输出 foreshadowing_events。策划快照记录 outline_revision；真正排队 writer 时重新确认该版本。如果策划请求运行期间未来大纲被编辑，应暂停并由编辑决定重规划，而非继续旧计划。**策划建议不是大纲审批，不可直接调用 saveApprovedOutline**。
4. 新正文候选 JSON 新字段 foreshadowing_events（见模块 CONTINUITY_REQUIREMENTS）。解析时先用 normalizeForeshadowingOperations(events,body,{excluded:roster.excluded}) 验证字段、证据与敏感信息。旧 brief 没有 continuity 版本标记的稿件仍走原来的路径，不要求新字段。新稿经 parseChapter 的 continuity 模式保留严格校验后的事件。若模型完全漏填该字段，私密审稿明确显示漏填，AI 独立通过不能自动批准；编辑可风险确认后批准正文而不新增伏笔。若提供了无效字段、非法编号或虚假证据，拒绝候选，杜绝错误账本记录。模块已额外阻止一次性苏幽璃自介的标记进入伏笔和长期大纲；仍需沿用既有一次性彩蛋规则。
5. 独立审稿：buildEditorialBrief 应附 writer 的 continuity 及完整候选的 foreshadowing_events（保留模型字段格式），同时判断证据在正文中确实支持引入/强化/解决、标签并未重复已有线；若不确定，要求返修或人工判断。审稿预算现为 80000 字符，须测试超长篇幅和完整独立审稿；返修 brief 保留同一已批准大纲与伏笔状态，不得提前保存候选变更，不得泄漏被排除别名，也不能为了把摘要写完而忽略正文。
6. **关键事务**：community-novel.mjs 的 approveNovelChapter 在原有 jobId、reviewedRaw、cast 版本及章节验证后调用 prepareForeshadowingApproval(db,guild,id,{jobId,reviewedRaw,excluded:roster.excluded})。返回 guard.sql/args、statements。将 guard 追加到原本的 INSERT community_novel_chapters 尾部；在原 D1 db.batch 里面，**紧接章节 INSERT 后、且在推进 community_novels.chapter_no/pending_job 指针 UPDATE 前**，加入 ...statements；批准分支事项/奖励/一次性彩蛋及其它更新原封不动。原先 result[1] 的推进结果索引变为 result[1+statements.length]。除老稿无 continuity 版本标记的兼容路径外，必须校验实际提交的写作任务使用相同 outline_revision 和真实编号；拒绝未见过、已经回收、撤回角色关联、重复的编号，拒绝无真实证据的候选。禁止分开执行附加 statements；每条 SQL 同时验证 exact 已插入章节 + job + body、旧 pending 指针和 outline revision。若本批事务回滚，任何伏笔及正文都不生效；旧稿退回、请求失败、网络不明都不写账本；重放已提交请求不会产生重复。
7. UI 第一阶段只做作者私密视图：整卷/全书大纲（编辑+预览+二次确认+修订号）；伏笔列表（编号及 introduced/active/resolved、引入章、最后变化章、原句证据、历史分页）。readForeshadowingLedger(db,g,n,{beforeChapter,afterId,limit,excluded}) 返回 rows 和 nextId；readForeshadowingHistory(db,g,n,id,{beforeChapter,afterChapter,limit,excluded}) 返回真实章号与证据。隐藏记录可能让某页为空，仍要保留 nextId/nextChapter 的翻页动作。不要放到公开读者的入口，避免剧透。如果未配置大纲，显示明确的“尚未配置”而不是虚构计划。
8. 回归/上线：以现有独立主线、角色、审稿、日更功能为基准，在签名 Worker + mock Discord/API fixture 中验证 UI 真实路径、并行点击、D1 子请求/事务预算、超长稿件不丢字段、版本冲突、老稿兼容、私密/公开权限。新增每章最多6条 D1 statements、写作上下文最多4个读请求，旧流程曾有运行时 D1 查询上限问题，集成时必须实测总预算。

## 5. 回滚

关闭长期连续性功能只停止新任务使用它，不删除任何已审批章或伏笔记录。已经启用的新版本待审稿在完成/退回前不要切换旧代码；旧代码无法识别新字段，若不得不回滚而旧代码批准了某章，历史账本可能缺这一章的事件，禁止静默臆造补写。准备好的附加 SQL 也不能在旧版已批准并推进状态后迟补。手动核对与未来明确编辑批准的修复另行设计。

## 6. 验证

运行 node --test community-novel-continuity.test.mjs。使用 Node 24 内存 SQLite/D1 风格事务适配器，不接触生产、不联网请求模型/Discord。项目现有专项 CI 的 community-novel*.test.mjs glob 会覆盖该文件。覆盖大纲权限确认、版本竞争与幂等、旧卷保留、候选证据和编号、introduced/active/resolved、跨服隔离、撤回别名过滤、预算（56章跨度的旧线索）、过期请求、拒稿、原事务回滚、老稿兼容及防止迟写已批准旧章。

集成回归入口：node --test community-novel*.test.mjs gemini-writing-jobs.test.mjs；node --test --test-name-pattern='signed (Discord|private continuity)' worker.test.mjs。后者走真实签名 Worker 路由及 mock Discord PATCH、mock Writer 模型、内存 SQLite；覆盖旧数据库冷启动、立即 ACK、私密预览/取消/确认/权限、手动策划→正文→独立审稿→明确人工风险批准、原子记录、伏笔前后翻页和证据历史。实际生产 D1/Discord/AI 未实测。
