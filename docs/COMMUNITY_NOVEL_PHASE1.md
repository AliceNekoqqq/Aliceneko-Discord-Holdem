# 群友共创连载 · Phase 1 开发测试

## 当前范围

首部作品：《身为服主的我，竟然觉醒了三角洲行动系统》。主角 SOYO，嘉豪热血、中二反差风格。测试只使用虚构故事设定，不读私人记忆、不向群友发布；在公开连载前须确认本人同意。自动连载、投票、提案、NPC 注册与审批属于后续阶段。

## 测试环境配置

使用独立测试 Worker、测试 D1、Discord 测试应用与指定测试 Guild，避免共用生产定时器、机器人 token、全局指令注册和数据库。不要将本分支直接部署到生产。

- COMMUNITY_NOVEL_ENABLED=1：默认未配置即关闭。
- COMMUNITY_NOVEL_TEST_GUILD_ID：唯一允许测试的服务器 ID。
- DEVELOPER_DISCORD_USER_ID：复用现有开发者账号 ID，仅该账号可操作。
- CHAT_DB：测试环境的 D1 绑定。
- GEMINI_WRITER_API_KEY：现有安全 Secret；不要放入源码、工单或聊天。
- GEMINI_WRITER_BASE_URL：现有 HTTPS OpenAI-compatible API 地址。
- GEMINI_WRITER_MODEL：可选，默认沿用现有 writer 的模型解析顺序（GEMINI_WRITER_MODEL、GEMINI_MODEL、pggo-gemini-3.8-flash）。

沿用 scheduled() 中的 runWritingJob 轮询，每次处理一个队列任务。生产的 writer 配置、代理实际模型可用性和定时频率都必须实测，不能由仓库推断。

## 验收

1. 在指定测试 Guild 使用 /ai 小说 创建；不会重复覆盖存档。
2. /ai 小说 生成，可选额外方向；重复提交只返回同一任务。
3. /ai 小说 审稿 页码，逐页查看正文、预告与候选剧情状态。待请求完成才能通过。
4. /ai 小说 通过 任务，确认已经审阅全部内容。写入正式小说存档，但不会对外发送。
5. /ai 小说 目录、/ai 小说 阅读 章节 页码，验证存档完整。
6. 再生成第 2 章，核对前章尾段、累计剧情、人物和伏笔是否延续。
7. 失败、截断或不合格草稿可用 /ai 小说 退回 任务；网络结果未知可能已经计费，明确决定是否重新生成。
8. 在其他 Guild、普通用户和开关关闭时验证全部命令被拒绝。测试环境配置不得泄露。

运行 node --test community-novel.test.mjs；完整 CI 通过 npm run test:worker 纳入既有流程。

## 数据与边界

新增 community_novels、community_novel_chapters，按 guild_id + novel_id 隔离，惰性初始化，旧表不修改。复用 ai_writing_jobs 的已有队列和密钥配置。每个作品只有一个待审任务；创建任务和推进已审核章号通过 D1 batch 与条件更新协调。未批准的模型输出不进入 canon。章节保存原正文、候选 canon 的审核结果及预告。下一章上下文使用作品圣经、累计摘要、世界状态、角色状态、伏笔和前章末尾；超出既有 16,000 字符输入上限时优先缩减前章尾段，不能容纳核心状态则明确报错。现有输出上限 4096 tokens，首版目标约 1200–1600 中文字，输出为 JSON 结构；真实代理能力需实测。长篇知识检索和更细粒度的锁定事实校验仍需后续开发。

生产尚未部署，测试完成后仍须单独确认生产开关、迁移、回滚方案及公开发布授权。代码回滚不应删除小说数据。阶段 1 暂时没有自动审稿模型、自动发布或现实记忆提取。
