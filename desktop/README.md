# WenCore 桌面壳（Electron）

独立 Windows 桌面客户端：Electron 主进程内嵌本地服务（复用 server.mjs 的存储/出版/原生粘贴），
渲染器加载同一 Web 编辑器，无需用户安装 Node 或浏览器。资料库默认 %LOCALAPPDATA%\WenCore\Library，
与 0.1 Preview 共享，用户文件始终是数据权威。

构建：在 desktop/ 内 `pnpm install`，回根目录 `pnpm build` 后 `node desktop/build.mjs --dist`。
输出 desktop/release/WenCore-0.2.0-Setup.exe（NSIS，含桌面/开始菜单快捷方式与卸载入口）。
启动日志：%APPDATA%\WenCore\logs\startup.log。
