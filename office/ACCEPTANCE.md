# Word/WPS 插件与在线工具验收（WenCore 2.0）

## 实测通过

- 共享转换 `office/shared/convert.test.mjs`：**7/7 PASS**。Markdown/HTML→DOCX、表格修复、公式 OMML、多回答合并、危险输入净化；真实 python-docx/lxml 验证。
- 在线工具 `office/site/online.test.mjs`：**1/1 PASS**。真实 Chrome 依次点击 AI 回答转 Word、Markdown 转 Word、公式转换、表格修复、多回答合并，下载 DOCX 并解压断言原生 OMML/表格/正文。
- 宿主契约 `office/host-contract.test.mjs`：**3/3 PASS**。Office.js `Word.run` 选区 OOXML/text、WPS Application 对象模型、DOCX body 原生 OMML 拆取。
- 多回答合并缺陷已修复：含 HTML 的回答现在走 HTML 摄取通道，公式不再被当纯文本丢失。

## 真实宿主状态

- Microsoft Word：本机未安装，`Word.Application` 实为 WPS alias，未把 Word 标为通过。Office.js taskpane 实机 **NOT_RUN**。
- WPS：12.1.0.30321 已安装；真实 COM 文档基线见 `wc/wordops`（OMath/表格/图片打开修改保存）。WPS taskpane JS 实机 **NOT_RUN**，已完成对象模型契约测试。
- 在线工具：本地产物 `office/site/dist/index.html`，不发布生产官网；发行由 lead 执行。

## 限制

- WPS JS 插入为文本；原生公式/表格通过共享 DOCX 引擎导出后 Documents.Open 往返，未虚构 `insertOoxml` 等价物。
- Word/WPS taskpane 实机尚需有头宿主加载验收；不能用接口 mock 代替。
- LaTeX/OMML 结构经共享引擎校验，真实 Word 视觉复核待有 Word 环境。
