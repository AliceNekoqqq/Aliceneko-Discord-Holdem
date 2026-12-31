# 小说只读监工接口（红小豆）
默认未启用。此接口不是通用 Discord 代理，也不提供任何写操作。

## 启用与撤销
1. 在监工客户端生成独立密钥：`node scripts/novel-monitor-client.mjs keygen /secure/local/novel-monitor.pk8`。该文件权限 0600，禁止提交 Git、传到聊天、上传或与其他应用共享。客户端只输出公开验证密钥。
2. 经服主确认，在 Cloudflare Worker 的变量中设置 `COMMUNITY_NOVEL_MONITOR_PUBLIC_KEY` 为输出的公开密钥（base64url SPKI），再设置 `COMMUNITY_NOVEL_MONITOR_ENABLED=1`。保留原有小说、论坛和所有其他变量；不需要新增 Discord 权限或提供 Bot Token。
3. 客户端运行 `node scripts/novel-monitor-client.mjs check /secure/local/novel-monitor.pk8 https://<your-worker-origin>`。只输出脱敏 JSON。错误 HTTP 404 代表未启用，401 代表认证失败（或请求时间相差过大），503 代表既有小说范围配置缺失。
4. 撤销访问时，将 ENABLED 置 0 或删除公钥。需要轮换时生成新密钥、替换公开密钥并安全删除旧私钥。

## 边界
- 只接受 HTTPS GET `/internal/novel-monitor/v1`，不接受 query、自由参数或请求体操作。使用 P-256/SHA-256 的短时签名，绑定 HTTPS origin、固定路径和毫秒时间，允许 ±60 秒时钟偏差。短期重放仅可执行相同的无副作用读取；无写入 nonce/日志。无缓存、无重定向。
- 只读取既有 `COMMUNITY_NOVEL_TEST_GUILD_ID`、`COMMUNITY_NOVEL_FORUM_ID` 与固定作品 soyo。D1 仅 SELECT，缺表时报告不可用，不初始化或自动维护。包括写作/审核状态、日更轮次、维护最近 5 次结果、四个常驻帖、发布计数与最近一章。无原文、未发布稿、人物卡、投票人、用户或帖子 ID、模型密钥、任意错误明文。
- Discord 只以既有 Bot 凭据发 GET，且仅限指定论坛、该服务器的 Bot 自身成员/权限角色以及数据库登记的四个常驻帖和最新公开章。核对论坛和每个帖子父级、首条消息身份后，只比较固定按钮及最新章链接是否存在，不返回原始消息或角色数据；未验证的记录不视作实机通过。权限为角色和频道覆盖推算，不是一次真实写入测试。实际历史失败码与当前推算独立报告。
- 客户端无 Bot Token、Gemini Key、Cloudflare Token；没有代发消息、发帖、按钮点击、写 D1 或改变配置的路由。现有系统维护照常运行。不同源和过期签名拒绝，启用前后均不公开给无签名请求。默认关闭时不会查询 D1 或 Discord。

## 验收
`node --test community-novel-monitor.test.mjs`：认证/关闭/过期/跨源/方法限制、跨服务器隔离、只读 SELECT 和 GET、权限覆盖与真实按钮链接比较、错误码脱敏、错误父级不读消息、缺表不写。Worker 集成测试验证原生路由在其他网站处理之前拒绝未授权请求。待管理员启用后，再在指定论坛验证只读返回；不能以模拟测试声称真实发帖成功。
