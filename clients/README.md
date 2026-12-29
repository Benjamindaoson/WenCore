# 本机模型接入记录

在 Windows 本机只执行了帮助、运行状态、已安装提供方、离线解码测试。未读取对话、凭据、邮件或剪贴板，未使用付费 API。未将三模型闭环计入通过。

| 客户端 | 可复核入口 | 结论 |
| --- | --- | --- |
| Codex | `codex --version`，`codex exec --help` | CLI 0.180.0-alpha.5.1，当前 Codex 会话已派发并收到子智能体反馈。外部 CLI 任务未跑 |
| Orca | `%LOCALAPPDATA%\Programs\orca\resources\bin\orca.exe`，`status`，`agent installed` | 实测应用运行、运行时已连接、图状态 ready，注册 claude、codex、antigravity、dsh。提供 agent launch/send/wait/read，未列 WorkBuddy |
| DeepSeek Harness | `%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd headless --help` | 0.3.0-rc.4，已验证 CLI 和其 Electron 启动入口。配置选择 deepseek-official / deepseek-flash，配置有 API key 环境变量，尚不能确认仅用已登录额度，推理 BLOCKED |
| WorkBuddy | 运行进程 WorkBuddy-app 5.13.2，安装包中的 agently-cli --help | 该工具用于消息与附件，不能当 Qwen 推理接口。发现 workbuddy URI 注册，未找到受支持的双向外部任务协议。Qwen 版本、反馈与恢复均未验证 |

[WorkBuddy 连接器说明](https://www.codebuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Connector)描述从软件内调用外部工具。[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的本机包 dsh-headless/README.md 和 src/json-stream.ts 定义了本适配器使用的事件。

## 只读审查适配器

`node clients/dispatch.mjs deepseek <queue-worktree> [session-id]` 从标准输入取单条任务。仅接受本仓库 .git/wencore/job-数字 路径，仅在调度进程已明确配置 WENCORE_DSH_QUOTA_CONFIRMED=1 时调用。该开关是操作员对计费核查的声明，本身无法限制服务商计费。当前未开启。确认无需新增付费并复核任务和工作树可向提供方披露后方可开启。避免把私有书稿纳入工作树。使用只读权限并拒绝需要审批的操作，未授权改代码。

以独立参数传入会话 ID，复用官方 dsh.cmd 的 Electron 启动方式，绕开 cmd 解析任务正文。只在退出码 0、首尾会话一致、终态 completed 且有文本时返回 JSON。超时、中断和未确认状态须检查上游会话，禁止自动重发。测试命令 `node --test clients/dispatch.test.mjs` 仅覆盖合成事件解码和拒绝路径。

## 后续现场验证

上述表格记录初筛时状态。后续已用本机 Codex ChatGPT 登录态测试只读 CLI 派发，任务 3 收到首轮与同会话反馈，任务 4 生成原创 Dev01。WorkBuddy 通过桌面连接确认 qwen/qwen4-max 模型选择器并完成两轮独立测试设计，尚无常驻适配器。原始私人历史未扫描，DeepSeek 推理仍未启用。
