// office/shared/samples.mjs — 复杂 AI 样本（测试与站点实测共用，唯一数据源）。
// 覆盖：多级标题/粗斜体/上下标/行内与块级公式/矩阵/求和/积分/管道表格缺列多列/
// 围栏代码/引用/有序无序列表/链接降级/HTML 危险内容/游离表格内容/非法合并/多回答。

// 复杂 Markdown（AI 回答常见形态，含需要修复的表格与多种公式）。
export const MD_COMPLEX = `# 梯度下降与正则化综述

## 1. 损失函数

均方误差定义为 $J(\\theta) = \\frac{1}{2m}\\sum_{i=1}^{m}(h_\\theta(x^{(i)}) - y^{(i)})^2$，其中 **学习率** $\\alpha$ 控制步长，*特征缩放* 可加速收敛。

$$
\\nabla_\\theta J = \\frac{1}{m} X^T (X\\theta - y)
$$

行内公式 \\(e^{i\\pi} + 1 = 0\\) 与 $\\sqrt{a^2+b^2}$ 混排；化学式 H<sub>2</sub>O 不适用 Markdown，改用普通文本 H2O。

## 2. 对比表（故意缺列 / 多列）

| 方法 | 收敛速度 | 内存 | 备注 |
| --- | --- | --- | --- |
| 批量梯度下降 | 慢 | 高 | 全量数据 |
| 随机梯度下降 | 快 | 低 |
| 小批量 | 中 | 中 | 常用 | 额外列应截断 |

## 3. 实现

\`\`\`python
def gd(X, y, alpha=0.01, steps=1000):
    theta = np.zeros(X.shape[1])
    for _ in range(steps):
        theta -= alpha * X.T @ (X @ theta - y) / len(y)
    return theta
\`\`\`

> 引用：正则化项 $\\lambda\\|\\theta\\|_2^2$ 抑制过拟合。
> 参见 [官方文档](https://example.com/docs) 与 [危险链接](javascript:alert(1))。

- 优点：实现简单
- 缺点：
  需要调参
1. 第一步：标准化
2. 第二步：初始化 $\\theta=0$

---

## 4. 矩阵与求和

$$\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}^{-1} = \\frac{1}{ad-bc}\\begin{pmatrix} d & -b \\\\ -c & a \\end{pmatrix}$$

积分 $\\int_0^1 x^2 dx = \\frac{1}{3}$，求和 $\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}$。
`

// 复杂 HTML（AI 网页回答形态）：KaTeX 容器、危险脚本/样式、表格缺陷、svg、图片。
export const HTML_COMPLEX = `<h1>模型评估报告</h1>
<p><strong>准确率</strong>与<em>召回率</em>需同时考察；F1 为调和平均 <span class="katex" data-tex="F_1 = \\frac{2PR}{P+R}"><span class="katex-html">F1=2PR/(P+R)</span></span>。</p>
<p>块级公式：<span class="katex-display" data-tex="\\sum_{i=1}^{n} i^2 = \\frac{n(n+1)(2n+1)}{6}">求和展示文本</span></p>
<script>alert('xss')</script>
<p style="position:fixed;top:0" onclick="alert(1)">带危险样式与事件的段落</p>
<table border="1">
<caption>混淆矩阵（表题应保留为表前段落）</caption>
<thead><tr><th>实际\\预测</th><th>正</th><th>负</th></tr></thead>
<tbody>
<tr><td>正</td><td>TP=80</td></tr>
<tr><td>负</td><td>FP=10</td><td>TN=90</td><td>多余列</td></tr>
</tbody>
游离文本应移出表格
</table>
<table><tr><td colspan="999">非法合并</td><td>B</td></tr><tr><td>C</td><td>D</td></tr></table>
<img src="https://evil.example/track.png" alt="远程追踪图">
<svg aria-label="趋势图"><title>损失随迭代下降</title><text>epoch 100</text></svg>
<blockquote><p>结论：模型可用，但需补充 <u>置信区间</u>。</p></blockquote>
<pre><code class="language-js">console.log("评估完成")</code></pre>
<ul><li>查全率优先场景</li><li>查准率优先场景</li></ul>`

// 表格修复专用 HTML（缺列、行内游离内容、非法合并、空表）。
// 游离内容用 DOM 构造注入（见 convert.test.mjs）：HTML 解析器会把表内游离文本/元素
// 提升到表前（foster parenting），只有程序化 DOM 才能形成真正的表内游离节点。
export const HTML_BROKEN_TABLES = `<p>下表来自 AI 粘贴，存在多处缺陷：</p>
<table>
<thead><tr><th>城市</th><th>销量</th><th>环比</th></tr></thead>
<tbody>
<tr><td>北京</td><td>1200</td></tr>
<tr><td>上海</td><td>980</td><td>+5%</td></tr>
</tbody>
</table>
<table><tr><td rowspan="0">非法跨度</td><td>X</td></tr><tr><td>Y</td><td>Z</td></tr></table>
<table><tr><td></td><td></td></tr></table>`

// 多回答合并样本（三种形态：纯文本 / Markdown / HTML）。
export const MERGE_ANSWERS = [
  {title: 'ChatGPT', source: 'ChatGPT', text: 'transformer 的核心是自注意力机制。\n\n它允许模型在处理每个词时关注整个序列，从而捕捉长距离依赖。'},
  {title: 'DeepSeek', source: 'DeepSeek', md: '## 补充\n\n注意力公式 $\\mathrm{Attention}(Q,K,V)=\\mathrm{softmax}\\left(\\frac{QK^T}{\\sqrt{d_k}}\\right)V$。\n\n| 组件 | 作用 |\n| --- | --- |\n| Q | 查询 |\n| K | 键 |'},
  {title: 'Gemini', source: 'Gemini', html: '<p>多头注意力将表示拆分为 <strong>h 个子空间</strong>：</p><p><span data-latex="\\mathrm{MultiHead}(Q,K,V)=\\mathrm{Concat}(head_1,\\dots,head_h)W^O">多头公式</span></p>'}
]

// 公式转换样本：应原生转换（OMML）。
export const TEX_NATIVE = [
  '\\frac{a^2}{\\sqrt{b}}',
  '\\sum_{i=1}^{n} i^2',
  '\\int_0^1 x^2 dx',
  '\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}',
  'x^{2}+y_{i}',
  '\\hat{x}'
]
// 不可渲染 TeX：应回退为源码文本并显式告警（不静默丢失）。
export const TEX_INVALID = '\\frac{1}{\\unknownmacroxyz'

// 简单 AI 纯文本（站点 AI 回答转 Word 用）。
export const AI_PLAIN = `关于周末团建的几点建议：

1. 时间建议周六上午 10 点集合，避免早高峰。
2. 预算控制在人均 150 元以内，含午餐与门票。
3. 请携带身份证和饮用水，穿运动鞋。

备选方案：若下雨改为室内桌游与观影，费用不变。`