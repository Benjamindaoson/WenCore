// Platform fixture bodies for capture/v1 adapter tests.
// These are structural simulations of each platform's PUBLIC DOM hooks
// (data-testid / custom elements / semantic class names) — NOT logged-in real
// pages (no accounts in this environment; recorded honestly in the evidence).
// Each fixture carries: headings, CSS-bold/italic/underline/strike, KaTeX-style
// TeX annotation, merged table, code block, external image, link, hidden node.
const katex = tex => `<span class="katex"><span class="katex-mathml"><math><semantics><annotation encoding="application/x-tex">${tex}</annotation></semantics></math></span><span class="katex-html">${tex}</span></span>`
const rich = `
<h2>回答标题</h2>
<p>普通<span style="font-weight:600">加粗</span>与<span style="font-style:italic">斜体</span>与<span style="text-decoration:underline">下划线</span>。</p>
<p>公式 ${katex('E=mc^2')} 结束</p>
<table><thead><tr><th>甲</th><th>乙</th></tr></thead><tbody>
<tr><td rowspan="2">合并行</td><td>丙</td></tr><tr><td>丁</td></tr></tbody></table>
<pre><code>def f():
    return 42</code></pre>
<p><img src="https://example.test/x.png" alt="外部图"><a href="https://example.test">链接</a><span hidden>隐藏</span></p>`

export const platforms = [
  {
    id: 'chatgpt', hostname: 'chatgpt.com',
    body: `<div><article data-testid="conversation-turn-1"><div data-message-author-role="user"><p>用户提问：什么是质能方程？</p></div></article>
<article data-testid="conversation-turn-2"><div data-message-author-role="assistant"><div class="markdown">${rich}</div></div></article></div>`,
    messageCount: 2, targetIndex: 1, role: 'assistant',
  },
  {
    id: 'gemini', hostname: 'gemini.google.com',
    body: `<chat-window><div class="conversation-container"><user-query><p>用户提问：解释积分。</p></user-query>
<model-response><div class="markdown">${rich}</div></model-response></div></chat-window>`,
    messageCount: 2, targetIndex: 1, role: 'assistant',
  },
  {
    id: 'deepseek', hostname: 'chat.deepseek.com',
    body: `<div><div data-role="user"><p>用户提问。</p></div>
<div data-role="assistant"><div class="ds-markdown">${rich}</div></div></div>`,
    messageCount: 2, targetIndex: 1, role: 'assistant',
  },
  {
    id: 'kimi', hostname: 'kimi.moonshot.cn',
    body: `<div class="chat-content-list"><div class="chat-content-item chat-content-item-user"><p>用户提问。</p></div>
<div class="chat-content-item chat-content-item-assistant"><div class="markdown">${rich}</div></div></div>`,
    messageCount: 2, targetIndex: 1, role: 'assistant',
  },
  {
    id: 'qwen', hostname: 'tongyi.aliyun.com',
    body: `<div><div class="questionItem"><p>用户提问。</p></div>
<div class="answerItem"><div class="markdown-body">${rich}</div></div></div>`,
    messageCount: 2, targetIndex: 1, role: 'assistant',
  },
  {
    id: 'claude', hostname: 'claude.ai',
    body: `<div><div data-testid="user-message"><p>用户提问。</p></div>
<div data-testid="assistant-message"><div class="font-claude-message">${rich}</div></div></div>`,
    messageCount: 2, targetIndex: 1, role: 'assistant',
  },
  {
    id: 'doubao', hostname: 'doubao.com',
    body: `<div><div data-testid="send-message"><p>用户提问。</p></div>
<div data-testid="receive-message"><div class="message-content">${rich}</div></div></div>`,
    messageCount: 2, targetIndex: 1, role: 'assistant',
  },
]