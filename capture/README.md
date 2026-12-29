# 文枢采集

## 网页正文

在 Chrome 或 Edge 的扩展管理页启用开发人员模式，加载已解压的 `capture/extension` 文件夹。在有权保存的网页中选中正文，点击文枢扩展，再点“保存到本地”。在文枢中导入下载的 `.wencapture.json`。

仅请求 activeTab 和 scripting 权限。没有常驻内容脚本、站点列表、网络请求或剪贴板监听。保存前请核对选区，文件可能包含私人文字及所选公式的源码。单次支持主框架内的一个选区，JSON 上限 4 MiB。跨域框架、图片原件、媒体、链接地址、完整 CSS 和任意数学渲染器不在保证范围内。没有隐藏记录，也不访问浏览器聊天历史。

文件使用 UTF-8，字段为 `version:1`、`source:"selection"`、`text`、`html` 和 `losses:string[]`。DOM 是白名单重建的结构片段，公式源码放在 `data-latex` 属性。导入端必须继续将所有字段视为不可信数据，禁止直接执行或展示原始 HTML。剪贴板解析结果使用相同字段和 `source:"clipboard"`，其中 HTML 片段未经清洗。

## Windows 原生适配器

在仓库根目录运行以下 PowerShell 命令构建原生辅助程序并执行测试。

```powershell
& "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /out:capture\WenPaste.exe capture\WenPaste.cs
node --test capture/*.test.mjs
```

仅在用户主动粘贴时，从受信任的本地主进程调用 `capture/cfhtml.mjs` 的 `readWindowsPaste()`。辅助程序收到 `--paste` 才读取 HTML Format 和 CF_UNICODETEXT，每种格式限制 8 MiB。不得将原始输出写入日志。无 HTML 时退回纯文本并提示，HTML 偏移非法则拒绝解析。浏览器普通粘贴与该原生通道相互独立。

测试通过临时 C# 入口传输合成数据，未触碰系统剪贴板。Edge 使用独立临时配置，仅在测试页执行采集函数。扩展弹窗授权、Chrome 下载、多平台真实选区及真实系统剪贴板仍需另行验证。
