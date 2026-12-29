# WenCore（文枢）研发公约

本仓库由 DeepSeek Harness 主导研发；WorkBuddy 中的 Qwen 4 Max 负责独立审查与验收。
**严禁调用 Codex CLI/API/子智能体**。仓库根 `.no-codex` 标记已在 scheduler/clients 全路径生效，仅约束本仓库。

## 环境
- 系统 PATH 无 node。构建用 bundled Node 24：
  `C:\Users\Admin（无密码）\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe`
  （pwsh 先把它加入 PATH）。pnpm 用 `.tools/package/bin/pnpm.cjs` 或 bundled pnpm.mjs。
- bundled Python（Pillow/python-docx/lxml）：同 runtime 下 `dependencies/python/python.exe`。
- 根构建：`pnpm build`（tsc + esbuild → dist/）。桌面构建：`node desktop/build.mjs --dist`。
- 测试：`node --test bench/*.test.mjs capture/*.test.mjs clients/*.test.mjs scheduler/*.test.mjs`。

## 目录所有权（避免并发冲突）
- lead：desktop/、packaging/、server.mjs、scheduler/、clients/、根管理文档、集成与 main 提交。
- design（worktree `.git/wencore/design`，分支 wc/design）：src/、docs/design-*。
- bench：reports/、bench/*.results.json（只读其余）。
- book：book/、data/book-aiinfra/、reports/book-*。
- 其余团队按 TASKS.md 分配；未分配目录默认 lead 所有。
- 只有 lead 向 main 提交；子智能体在自有分支提交或留下未提交改动由 lead 集成。

## WenCore 2.0 当前分工（2026-12-29）
- WorkBuddy Qwen4-Max：wc/frontend 六页面、wc/wb-extension 扩展、wc/wb-office-online 插件与在线工具。
- Harness lead：main 集成、内核评分、desktop 发行、storage/verify/reading/editor-api/native-host、原生WPS COM验证。
- 原型隔离：wc/proto-onlyoffice、wc/proto-superdoc、wc/proto-pm；共享协议 bench/kernel-competition/PROTOCOL.md。
- 新增模块：storage/assets.mjs（WenAsset）、verify/（WenVerify）、editor-api/compose.mjs（WenCompose）、office/（四入口共享宿主与在线工具）。
- 未提交工作检查点：wc/main-wip-checkpoint（仅有效源码，不含浏览器私人配置）。

## 安全基线
- tag `baseline-20261229` = aff15f3（接管时状态）。任何重构可回滚到此。
- 用户资料库 `%LOCALAPPDATA%\WenCore\Library` 是数据权威，卸载/重构不得删除。

## 验收口径
见 WenCore_Benchmark_Protocol.md 与 ACCEPTANCE.md。禁止改口径、删困难样本、伪造统计、以静态截图冒充交互。
