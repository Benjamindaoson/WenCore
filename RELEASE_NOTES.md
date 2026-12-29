# WenCore 0.4.0 — 文枢 Windows 桌面版（发行候选）

「文档领域的剪映」：从多个 AI 回答中挑选段落、表格、公式，拖进同一份文档自由编排，Word 级排版，多格式出版。完全离线，用户文件始终是数据权威。

## 安装
双击 `WenCore-0.4.0-Setup.exe`，按向导安装。无需预装 Node.js/开发环境。安装后桌面与开始菜单出现「文枢 WenCore」快捷方式，双击启动。卸载保留全部文稿（资料库 `%LOCALAPPDATA%\WenCore\Library`）。

## 本版纳入
- 书房、AI 素材库、写作、编排、阅读、出版六工作空间；模块级 Ribbon、写作纸页/厘米标尺、阅读单双页与页宽模式。
- ProseMirror 增强内核：canonical7 实测 **96.42**，真实 WPS 57/57 原生 OMath、12/12 表格、1/1 图片往返；唯一通过发行许可证/商业/离线数据硬门槛。
- WenAsset：任意 AI 原件与二进制资产、去重、标签、来源、版本与搜索。
- WenVerify：公式、数字、表格、交叉引用、图片与占位符质量检查。
- WenCompose：块拆分/合并/移动/复制、章节事务、一次撤销与跨文档双文稿恢复。
- 书房收藏、文件夹归类、回收站与恢复；素材原始内容/可编辑预览、组合筛选和光标插入。
- MV3 浏览器扩展 + Native Messaging；内嵌 Electron Node 运行，无开发环境依赖。
- Word/WPS 插件宿主适配与官网离线在线工具（AI 回答转 Word、Markdown、公式、表格修复、多回答合并）。
- PDF.js/EPUB 阅读、公式/插图编号与交叉引用、书籍项目、多格式出版、全文搜索、版本与崩溃恢复。

## 验证基线
- 主线完整回归 157/157；六页面 browser、Electron 10/10 + 18/18、安装运行时 smoke。
- WenCoreBench：Pilot36 / Development100 / Holdout240 / 安全压力40 真实样本。
- MV3 平台 fixture 10/10、Native Host 5/5、真实安装卸载 1/1；共享 Office 转换 7/7、在线工具 1/1、宿主契约 3/3。

## 已知限制
- 发行采用 `WenCore-Windows-UI-v1` 六页原生视觉最低分 ≥90 的硬门禁；未通过则不发布本候选。
- 真实中文 IME 仍需有头人工/系统输入验收；合成 composition 守卫不等同物理 IME。
- Microsoft Word 本机未安装；WPS COM 已实测，不能冒充 Word 通过。
- LaTeX/Typst/Quarto 本机无编译器，仅结构校验；朗读未做扬声器听感验收。

## 源码
发行时上传独立源码 zip，保护贡献者私人邮箱；官网与下载页保留现有内容。构建：`pnpm install && pnpm build && node desktop/build.mjs --dist`。
