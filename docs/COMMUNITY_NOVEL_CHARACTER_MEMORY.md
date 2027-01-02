# 小说人物卡：本人选择的角色兴趣提示（隔离原型）

此 PR **仅实现并验证独立的后端模块**，未注册 Discord 命令、未接入正文/策划/审稿、未开启生产开关，没有读取任何实际群聊或生产数据库。初期目标是兑现“角色记忆”最小安全边界，而不是让小说读取普通聊天记忆。

## 来源审计与隐私原则

- `relationship-memory.mjs` 的 `ai_relationship_notes` 包含共同经历摘要、逐字 evidence、消息/频道 ID；不适合小说跨用途使用。此模块完全不查询关系表、普通个人/群聊历史、共享记忆、其他用户资料或 Discord API。
- `chat-enrichment.mjs` 当前 `memoryChanges()` 的长期兴趣来自本人自述的有限模式，通常按 `guild_id + user_id + interest_<hash>` 写到 `ai_long_memory`；但迁移 `0004_ai_long_memory.sql` **没有来源消息、原始作者确认、独立用途同意或可验证 provenance**。不能靠旧行断言事实，也不能把普通聊天记忆许可当小说许可。
- 因此读取旧行仅限本人主动请求后、精确作用域的固定无害类别建议（比如“喜欢绘画”；全值精确匹配内置白名单），不读取自由文本值，不读取称呼、昵称、身份、关系、语气偏好、隐私或敏感信息。即使建议存在，也不会自动选中、导入、写卡或交给模型。本人须**主动选择具体类别**以自述该兴趣，再在独立私密预览确认“将这些兴趣用于虚构角色”。只能选择预设类别/极性，不接收任意记忆内容。
- 也提供完全自选来源 `self_selected`，无需读取任何普通个人记忆。自选授权与普通记忆开关无关；应在 UI 明示它属于独立的小说授权，可单独撤回。
- 不授权真实群友经历复述、身份推断、关系推断、角色边界变化、他人资料或昵称。角色卡已有边界仍按独立授权控制。模型只能获得已确认角色别名及有限兴趣提示，将其作为可选的**虚构角色素材**，而非现实人物事实。

## 模块与交互接入建议

`community-novel-character-memory.mjs`：

1. 单独设置默认关闭的功能开关（不能直接启用生产）；先验证 Discord 签名、指定小说 Guild/Forum 作用域和当前交互的账号；不能从 options、mentions、管理员指定目标账号等传入主人 ID。模块从 `interaction.guild_id` 与 `interaction.member.user.id` 取 Snowflake，与指定小说 ID 组成作用域。
2. 在自己角色卡已确认为 active 后开放“兴趣授权”入口。仅本人可见的回复 flags=64、allowed_mentions.parse=[]。读取 `getNpc` 得到当前 card revision。旧行建议需由本人主动发起 `ownNpcMemorySuggestions(db,interaction,novel,cardRevision)`；自选目录 `npcMemoryChoices()`。Discord 单个菜单最多 25 项，按类别分组或分页；每次授权选 1–6 项，禁止同类别矛盾选项，不自动选择。
3. 用户明确提交选项，调用 `previewNpcMemory(db,interaction,novel,{source:'personal_memory'|'self_selected',selectedIds,cardRevision})`，展示精确兴趣、虚构角色别名、用途、撤回影响、旧文章无法收回。预览保存 10 分钟，覆盖此前同一角色预览，但不修改当前授权或 cast version。
4. 单独按钮“确认以上兴趣用于小说角色”和“取消”。按钮只带有限 token（例如绑定账号与 previewId，长度约 80 字符；不要同时塞完整 card revision）。回调根据已验证交互调用 `ownNpcMemoryPreview(...,previewId)` 读取当前预览 revision，按当前仍有效的预览调用 `confirmNpcMemory(...,{previewId,cardRevision,accepted:true})`；只有同一账号、同一小说、未过期、仍 active 且 revision 一致、旧来源仍有效才原子生效。**accepted:true 只能由明确确认按钮触发，不允许选择菜单、打开预览或编辑操作隐式确认。** 取消 `cancelNpcMemoryPreview`。确认后原子提升 cast version、清空过时 queued job；不会修改既有正文或自动批准。
5. 私密现有授权 `ownNpcMemory(db,interaction,novel)`；用当前 grantId 显示二次撤回确认并调用 `revokeNpcMemory(...,grantId)`。旧按钮不能撤回更新后的授权。撤回清除该授权及待确认替换预览、提升 cast version、擦除待发送过时 brief/draft。角色卡修改/撤回也会让旧 revision 绑定失效。普通记忆来源的记录删除、精确值/更新时间改变、关闭个人记忆均会令该授权失效；重新开启或重新写入也不能恢复已经清除的授权。

## 运行时连接的必要条件（未完成前不得开启）

初始化 standard cast / writer schema 以及既有 ai_member_settings、ai_long_memory 迁移；另调用 `initNpcMemorySchema(db)`。新增两表按 guild+novel+user 唯一：preview 和 import；只保存选定枚举、当前角色 revision、短 token、时间戳、固定来源引用，不保存原聊天。数据库不可用/旧 schema 缺失应 fail closed。

- 策划、正文、独立审稿开始前 `readNpcMemorySnapshot(db,g,n)` 返回 `{version, profiles:[{alias,fictional_interest_hints}]}`，不含账号、source keys、原文或关系记录。将提示与同 version 的现有 `readCastSnapshot` active 角色按别名合并；版本不等则拒绝/重读，不得把提示视为真人信息或新的叙事情节指令。
- **关键**：把 `npcMemoryReconcileStatements(db,g,n)` 放在已有带 cast version 条件的 queue、writer job claim、plan/review enqueue、审批、论坛发布前的原子 D1 批处理中，在任何待发送提示或人工批准可见之前判定旧来源、个人记忆开关、角色版本是否失效。它先提升 cast version，再清除该范围 queued jobs 的 brief/draft，最后删失效 grant 与预览；后续已有版本谓词必须拒绝不匹配。纯读取可用 `reconcileNpcMemory`。不要仅把 reconcile 放在定时任务：中间窗口有过期授权风险。已经发出到模型的请求无法撤回，但生成结果应被版本校验拒绝入库或发布。
- 现有作者/审核流程仍应检查旧稿件/叙事摘录是否混入已撤回提示。已公开作品不承诺自动改写或删除；应在确认 UX 明示。本原型不触碰历史正文，也没有完成撤回后所有历史检索/出版路径的审计，故不能直接接上线环境。
- **无真实模型/论坛验收**：仅独立后端模拟；下一阶段需要把入口、原子 guards、模型上下文和已有历史检索整合并做签名 Worker + D1 mock 测试，检查撤回与生成并发、未知请求、隐私、custom_id 和实际客户端。

## 测试

`node --test community-novel-character-memory.test.mjs` (Node 24, sqlite memory fixture). 覆盖：源与账户/服务器/小说隔离、列值白名单且未查询关系/聊天表、无主动选择/未确认无效果、跨账号/过期/角色换版/重复确认失败、source revoke/个人记忆关闭/撤回导致版本变化与 queued brief 擦除、旧 revoke token、取消无副作用、原子 reconcile 与 claim guard 同批次。与 `createNovel`、`applyNpc`、`confirmNpc`、`withdrawNpc`、`queueNovelChapter` 现有模块联测。无生产数据或密钥。
