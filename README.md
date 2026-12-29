# WenCore 文枢

**复制AI生成内容，不再为排版烦恼。**

把一份回答里的活动安排、另一份回答里的预算表和自己的备注放到一起。表格里的金额可以直接修改，整理好后导出到本地。

[打开文枢官网](https://benjamindaoson.github.io/WenCore/) · [在线体验](https://benjamindaoson.github.io/WenCore/#app) · [使用帮助](https://benjamindaoson.github.io/WenCore/#help)

## 一分钟试用

1. 打开官网，选择「团队活动方案」「学习笔记」或「工作周报」。
2. 点击「观看演示」，观察三段示例素材如何组成一份文档。
3. 把素材拖到目标段落前，或点击素材追加到末尾。点击表格单元格即可修改数字。
4. 在右侧粘贴自己的内容，对照左侧的纯文本。通过「文件」导出 HTML 或 TXT。

试着复制下面的内容，看看表格能否继续编辑。

```markdown
## 活动预算

| 项目 | 金额 |
| --- | --- |
| 午餐 | ¥600 |
| 门票 | ¥300 |
```

## 当前版本

此仓库提供 **官网与浏览器交互体验版**。素材来自预设示例，未连接任何 AI 服务。支持基础富文本编辑、简单 Markdown 标题和表格、常规 HTML 表格。复杂公式、合并单元格、图片及网页样式可能无法完整还原。

编辑与导出在浏览器本地进行。刷新页面会清空编辑内容，请先导出。官网下载的是离线 HTML 体验版，Windows 客户端安装包尚未开放下载。

## 运行与部署

下载 [index.html](./index.html) 后在现代浏览器中打开即可，无需安装依赖。也可以在仓库根目录运行 `python -m http.server 8000`，访问 http://localhost:8000/ 。

页面使用原生 HTML、CSS 和 JavaScript。GitHub Pages 从 `main` 分支根目录自动发布。

---

**WenCore** is an interactive document editor demo. Combine excerpts from multiple AI answers, edit tables and text, and export the result as HTML or plain text. [Try it online](https://benjamindaoson.github.io/WenCore/).
