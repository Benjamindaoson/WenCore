// office/site/tools.js — 官网在线工具（AI回答转Word / Markdown转Word / 公式转换 / 表格修复 / 多回答合并）。
// 由 office/site/build.mjs 与共享 bundle 一起注入官网交互体验版（base.html，结构与示例数据原样保留）。
// 转换全部复用共享引擎（src/publish.ts renderPublication + office/shared/*），浏览器本地处理，
// 直接下载 DOCX/HTML；「发送到文枢」仅在用户主动粘贴本地服务地址后连接 127.0.0.1 共享服务。
/* global WenOffice, samples, current, d, msg, $, resetDoc, tab, menus */
(function () {
  const W = WenOffice
  const esc = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

  // ---- 工具面板（追加在交互体验区之后，不改动原有结构与数据）----
  const panel = document.createElement('section')
  panel.id = 'tools'
  panel.innerHTML =
    '<h2>在线工具 · 本地转换，直接下载</h2>' +
    '<p style="text-align:center;color:#54605a">转换在浏览器本地完成，复用文枢出版引擎；不上传任何内容。仅当你主动连接本机文枢服务时才会发送。</p>' +
    '<div class="tool-tabs" role="tablist">' +
    ['AI 回答转 Word', 'Markdown 转 Word', '公式转换', '表格修复', '多回答合并', '发送到文枢'].map((t, i) =>
      '<button role="tab" aria-selected="' + (i === 0) + '" data-tool="' + i + '">' + t + '</button>').join('') +
    '</div>' +
    '<div class="tool-body">' +
    '<div class="tool-pane" data-pane="0">' +
    '<textarea id="ai-input" rows="8" placeholder="粘贴 AI 回答（支持 HTML 或纯文本 / 简单 Markdown）…"></textarea>' +
    '<div class="tool-row"><input id="ai-title" placeholder="文档标题" value="AI 回答整理">' +
    '<button class="btn" id="ai-docx">下载 DOCX</button><button class="btn outline" id="ai-html">下载 HTML</button></div></div>' +
    '<div class="tool-pane" data-pane="1" hidden>' +
    '<textarea id="md-input" rows="8" placeholder="粘贴 Markdown（标题 / 列表 / 表格 / $公式$ / ```代码```）…"></textarea>' +
    '<div class="tool-row"><input id="md-title" placeholder="文档标题" value="Markdown 文稿">' +
    '<button class="btn" id="md-docx">下载 DOCX</button><button class="btn outline" id="md-html">下载 HTML</button></div></div>' +
    '<div class="tool-pane" data-pane="2" hidden>' +
    '<textarea id="tex-input" rows="4" placeholder="输入 LaTeX 公式，例如 \\frac{a^2}{\\sqrt{b}} 或 \\sum_{i=1}^{n} i^2"></textarea>' +
    '<div class="tool-row"><button class="btn" id="tex-preview">预览</button>' +
    '<button class="btn" id="tex-docx">下载公式 DOCX</button><button class="btn outline" id="tex-insert">插入上方文档</button></div>' +
    '<div id="tex-out" aria-live="polite"></div></div>' +
    '<div class="tool-pane" data-pane="3" hidden>' +
    '<textarea id="fix-input" rows="8" placeholder="粘贴含表格的 HTML（缺列 / 游离内容 / 非法合并会自动修复并告警）…"></textarea>' +
    '<div class="tool-row"><button class="btn" id="fix-run">修复并预览</button>' +
    '<button class="btn" id="fix-docx">下载修复后 DOCX</button><button class="btn outline" id="fix-insert">替换上方文档</button></div>' +
    '<div id="fix-out" aria-live="polite"></div></div>' +
    '<div class="tool-pane" data-pane="4" hidden>' +
    '<div id="merge-list"></div>' +
    '<div class="tool-row"><button class="btn outline" id="merge-add">＋ 添加回答</button>' +
    '<input id="merge-title" placeholder="合并后标题" value="多回答合并">' +
    '<button class="btn" id="merge-docx">合并并下载 DOCX</button><button class="btn outline" id="merge-insert">合并到上方文档</button></div></div>' +
    '<div class="tool-pane" data-pane="5" hidden>' +
    '<p>文枢桌面版运行时会启动一个本机服务。在文枢中复制服务地址（形如 <code>http://127.0.0.1:端口/#密钥</code>），粘贴到下方并点击连接。仅用户主动连接；密钥只在本页内存中使用。</p>' +
    '<div class="tool-row"><input id="wen-url" placeholder="http://127.0.0.1:端口/#密钥" style="flex:1">' +
    '<button class="btn" id="wen-connect">连接</button><button class="btn outline" id="wen-disconnect" hidden>断开</button></div>' +
    '<div class="tool-row"><input id="wen-search" placeholder="搜索素材…" disabled>' +
    '<button class="btn outline" id="wen-search-btn" disabled>搜索素材</button>' +
    '<button class="btn" id="wen-send" disabled>把上方文档发送到文枢</button></div>' +
    '<div id="wen-out" aria-live="polite"></div></div>' +
    '<div id="tool-status" role="status"></div>' +
    '<details id="tool-warnings" hidden><summary>转换告警与质量检查</summary><pre id="tool-warn-text"></pre></details>' +
    '</div>'
  const stage = document.querySelector('.stage')
  stage.parentNode.insertBefore(panel, stage.nextSibling)

  const style = document.createElement('style')
  style.textContent = '#tools .tool-tabs{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin:18px 0}' +
    '#tools .tool-tabs button{border:1px solid #c8d7ce;border-radius:9px;padding:10px 16px;background:white}' +
    '#tools .tool-tabs button[aria-selected=true]{background:var(--g);color:white;border-color:var(--g)}' +
    '#tools .tool-body{max-width:860px;margin:auto;background:white;border:1px solid #dbe2dd;border-radius:13px;padding:20px}' +
    '#tools textarea{width:100%;font:14px/1.6 Consolas,monospace;border:1px solid #ccd5d0;border-radius:8px;padding:10px;resize:vertical}' +
    '#tools .tool-row{display:flex;gap:10px;align-items:center;margin-top:12px;flex-wrap:wrap}' +
    '#tools .tool-row input{border:1px solid #ccd5d0;border-radius:8px;padding:9px 12px;min-width:180px}' +
    '#tools .btn{padding:9px 18px;font-size:14px}' +
    '#tool-status{margin-top:12px;color:#005537;min-height:1.4em}' +
    '#tool-warnings pre{white-space:pre-wrap;font:12px/1.6 Consolas,monospace;background:#f6f8f7;padding:10px;border-radius:8px;max-height:220px;overflow:auto}' +
    '#tex-out,#fix-out,#wen-out{margin-top:12px}' +
    '#tex-out table,#fix-out table{border-collapse:collapse}#tex-out td,#tex-out th,#fix-out td,#fix-out th{border:1px solid #aaa;padding:6px}' +
    '.merge-item{border:1px solid #dbe2dd;border-radius:8px;padding:10px;margin-top:10px}' +
    '.merge-item input{width:100%;border:1px solid #ccd5d0;border-radius:6px;padding:6px;margin-bottom:6px}' +
    '.merge-item textarea{width:100%;font:13px/1.5 Consolas,monospace;border:1px solid #ccd5d0;border-radius:6px;padding:8px}' +
    '.wen-hit{border:1px solid #dbe2dd;border-radius:8px;padding:8px 10px;margin-top:8px;display:flex;gap:10px;align-items:center;justify-content:space-between}'
  document.head.append(style)

  const status = document.getElementById('tool-status')
  const warnBox = document.getElementById('tool-warnings')
  const warnText = document.getElementById('tool-warn-text')
  const say = t => { status.textContent = t }
  function showWarnings (warnings, quality) {
    const lines = [...(warnings || [])]
    if (quality && quality.issues.length) lines.push('— 质量检查 —', ...quality.issues.map(i => (i.level === 'error' ? '⛔ ' : '⚠ ') + '[' + i.rule + '] ' + i.message))
    if (lines.length) { warnBox.hidden = false; warnText.textContent = lines.join('\n') } else { warnBox.hidden = true; warnText.textContent = '' }
  }

  // ---- 选项卡 ----
  panel.querySelectorAll('[data-tool]').forEach(btn => {
    btn.onclick = () => {
      panel.querySelectorAll('[data-tool]').forEach(b => b.setAttribute('aria-selected', b === btn))
      panel.querySelectorAll('[data-pane]').forEach(p => { p.hidden = p.dataset.pane !== btn.dataset.tool })
    }
  })

  // ---- 当前编辑器内容 → WenDoc（复用共享摄取管线）----
  function docBody () {
    const r = W.ingestCapture({version: 1, source: 'selection', text: d.innerText, html: d.innerHTML, losses: []})
    return r
  }
  function docTitle () { return (document.getElementById('name').textContent || '文枢文档').replace(/ - 文枢$/, '') }

  // ---- AI 回答转 Word / Markdown 转 Word ----
  async function runConvert (kind, format) {
    const input = document.getElementById(kind + '-input').value
    const title = document.getElementById(kind + '-title').value.trim() || '文枢文档'
    if (!input.trim()) return say('请先粘贴内容')
    try {
      say('转换中…')
      const r = kind === 'md'
        ? W.convertMarkdown(input, {title, format})
        : W.convertCapture({version: 1, source: 'ai', text: input, html: /<[a-z][\s\S]*>/i.test(input) ? input : '', losses: []}, {title, format})
      const ext = format === 'docx' ? 'docx' : 'html'
      W.downloadBytes(r.bytes, title + '.' + ext, format === 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'text/html')
      showWarnings([...(r.warnings || []), ...r.losses], r.quality)
      say('已下载 ' + title + '.' + ext + '（' + r.bytes.length + ' 字节）' + (r.quality.ok ? '' : ' · 存在质量问题，请查看告警'))
    } catch (e) { say('转换失败：' + e.message) }
  }
  document.getElementById('ai-docx').onclick = () => runConvert('ai', 'docx')
  document.getElementById('ai-html').onclick = () => runConvert('ai', 'html')
  document.getElementById('md-docx').onclick = () => runConvert('md', 'docx')
  document.getElementById('md-html').onclick = () => runConvert('md', 'html')

  // ---- 公式转换 ----
  const texOut = document.getElementById('tex-out')
  function texSpan (latex) {
    const span = document.createElement('span')
    span.dataset.latex = latex
    try { W.katex.render(latex, span, {trust: false, maxExpand: 300, maxSize: 20, throwOnError: true}) }
    catch (e) { span.textContent = latex; span.title = '无法渲染：' + e.message; return {span, ok: false} }
    return {span, ok: true}
  }
  document.getElementById('tex-preview').onclick = () => {
    const latex = document.getElementById('tex-input').value.trim()
    if (!latex) return say('请输入公式')
    const {span, ok} = texSpan(latex)
    texOut.replaceChildren(span)
    say(ok ? '公式可渲染，可下载为 Word 原生公式（OMML）' : '公式无法渲染，请检查 TeX 语法')
  }
  document.getElementById('tex-docx').onclick = () => {
    const latex = document.getElementById('tex-input').value.trim()
    if (!latex) return say('请输入公式')
    try {
      const body = {type: 'doc', content: [{type: 'paragraph', content: [{type: 'math', attrs: {latex}}]}]}
      const r = W.convertWenDoc({title: '公式', body, format: 'docx'})
      W.downloadBytes(r.bytes, '公式.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
      showWarnings(r.losses, r.quality)
      say('已下载 公式.docx')
    } catch (e) { say('转换失败：' + e.message) }
  }
  document.getElementById('tex-insert').onclick = () => {
    const latex = document.getElementById('tex-input').value.trim()
    if (!latex) return say('请输入公式')
    const {span, ok} = texSpan(latex)
    if (!ok) return say('公式无法渲染，未插入')
    const p = document.createElement('p')
    p.append(span)
    d.append(p)
    d.dispatchEvent(new Event('input', {bubbles: true}))
    say('公式已插入上方文档')
  }

  // ---- 表格修复 ----
  const fixOut = document.getElementById('fix-out')
  let fixedHtml = ''
  document.getElementById('fix-run').onclick = () => {
    const html = document.getElementById('fix-input').value
    if (!html.trim()) return say('请粘贴含表格的 HTML')
    try {
      const tpl = document.createElement('template')
      tpl.innerHTML = html
      const warnings = []
      const r = W.repairTables(tpl.content, warnings)
      fixedHtml = tpl.innerHTML
      fixOut.innerHTML = W.sanitizeHtml(fixedHtml, []).innerHTML
      showWarnings(warnings, null)
      say('已修复 ' + r.repaired + ' / ' + r.tables + ' 个表格')
    } catch (e) { say('修复失败：' + e.message) }
  }
  document.getElementById('fix-docx').onclick = () => {
    if (!fixedHtml) return say('请先点击「修复并预览」')
    try {
      const r = W.convertCapture({version: 1, source: 'ai', text: '', html: fixedHtml, losses: []}, {title: '表格修复', format: 'docx'})
      W.downloadBytes(r.bytes, '表格修复.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
      showWarnings([...r.warnings, ...r.losses], r.quality)
      say('已下载 表格修复.docx')
    } catch (e) { say('转换失败：' + e.message) }
  }
  document.getElementById('fix-insert').onclick = () => {
    if (!fixedHtml) return say('请先点击「修复并预览」')
    const safe = W.sanitizeHtml(fixedHtml, [])
    d.replaceChildren(...safe.childNodes)
    d.dispatchEvent(new Event('input', {bubbles: true}))
    say('修复后的内容已替换上方文档')
  }

  // ---- 多回答合并 ----
  const mergeList = document.getElementById('merge-list')
  let mergeSeq = 0
  function addMergeItem (preset) {
    const i = mergeSeq++
    const box = document.createElement('div')
    box.className = 'merge-item'
    box.innerHTML = '<input placeholder="来源名称（如 ChatGPT）" value="' + esc(preset?.title || '回答 ' + (i + 1)) + '">' +
      '<textarea rows="4" placeholder="粘贴该回答（纯文本 / HTML / Markdown 均可）">' + esc(preset?.text || '') + '</textarea>' +
      '<button class="btn outline" style="padding:4px 12px;font-size:12px">移除</button>'
    box.querySelector('button').onclick = () => box.remove()
    mergeList.append(box)
  }
  document.getElementById('merge-add').onclick = () => addMergeItem()
  addMergeItem({title: 'ChatGPT'}); addMergeItem({title: 'DeepSeek'})
  function collectAnswers () {
    return Array.from(mergeList.children).map(box => {
      const raw = box.querySelector('textarea').value
      const html = /<[a-z][\s\S]*>/i.test(raw) ? raw : ''
      return {
        title: box.querySelector('input').value.trim(),
        html,
        text: html ? '' : raw,
        source: box.querySelector('input').value.trim() || 'AI 回答'
      }
    }).filter(a => (a.html || a.text).trim())
  }
  document.getElementById('merge-docx').onclick = () => {
    const answers = collectAnswers()
    if (!answers.length) return say('请至少填写一份回答')
    try {
      const m = W.mergeAnswers(answers)
      const title = document.getElementById('merge-title').value.trim() || '多回答合并'
      const r = W.convertWenDoc({title, body: m.body, format: 'docx'})
      W.downloadBytes(r.bytes, title + '.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
      showWarnings([...m.warnings, ...r.losses], r.quality)
      say('已合并 ' + answers.length + ' 份回答并下载 ' + title + '.docx')
    } catch (e) { say('合并失败：' + e.message) }
  }
  document.getElementById('merge-insert').onclick = () => {
    const answers = collectAnswers()
    if (!answers.length) return say('请至少填写一份回答')
    try {
      const m = W.mergeAnswers(answers)
      const dom = W.wenDocToDom(m.body)
      d.append(...dom.childNodes)
      d.dispatchEvent(new Event('input', {bubbles: true}))
      showWarnings(m.warnings, null)
      say('已合并 ' + answers.length + ' 份回答到上方文档')
    } catch (e) { say('合并失败：' + e.message) }
  }

  // ---- 发送到文枢（仅用户主动连接本机服务）----
  let client = null
  const wenOut = document.getElementById('wen-out')
  const setConnected = on => {
    document.getElementById('wen-disconnect').hidden = !on
    for (const id of ['wen-search', 'wen-search-btn', 'wen-send']) document.getElementById(id).disabled = !on
  }
  document.getElementById('wen-connect').onclick = async () => {
    try {
      const {origin, key} = W.parseServiceUrl(document.getElementById('wen-url').value)
      const c = W.createWenAssetClient({origin, key})
      await c.listDocs() // 验证密钥有效
      client = c
      setConnected(true)
      wenOut.textContent = '已连接本机文枢服务 ' + origin
      say('已连接文枢（仅本机）')
    } catch (e) { client = null; setConnected(false); wenOut.textContent = '连接失败：' + e.message }
  }
  document.getElementById('wen-disconnect').onclick = () => {
    client = null; setConnected(false); wenOut.textContent = '已断开'
  }
  document.getElementById('wen-search-btn').onclick = async () => {
    if (!client) return
    try {
      const hits = await client.searchMaterials(document.getElementById('wen-search').value)
      wenOut.replaceChildren()
      if (!hits.length) { wenOut.textContent = '没有匹配的素材'; return }
      for (const h of hits) {
        const row = document.createElement('div')
        row.className = 'wen-hit'
        const label = document.createElement('span')
        label.textContent = h.title + ' — ' + (h.snippet || '')
        const btn = document.createElement('button')
        btn.className = 'btn outline'
        btn.style.cssText = 'padding:4px 12px;font-size:12px'
        btn.textContent = '插入文档'
        btn.onclick = async () => {
          try {
            const m = await client.getMaterial(h.id)
            const r = W.ingestCapture({version: 1, source: 'selection', text: m.text, html: m.html, losses: []})
            const dom = W.wenDocToDom(r.body)
            d.append(...dom.childNodes)
            d.dispatchEvent(new Event('input', {bubbles: true}))
            say('已插入素材「' + m.title + '」')
          } catch (e) { say('插入失败：' + e.message) }
        }
        row.append(label, btn)
        wenOut.append(row)
      }
    } catch (e) { wenOut.textContent = '搜索失败：' + e.message }
  }
  document.getElementById('wen-send').onclick = async () => {
    if (!client) return
    try {
      const {body, warnings} = docBody()
      const title = docTitle()
      const quality = W.checkQuality({body, warnings, title})
      showWarnings(warnings, quality)
      if (!quality.ok) return say('存在质量问题（⛔），已阻止发送，请查看告警')
      const doc = W.wenDocFromCapture({title, body, sources: [W.sourceFromCapture({version: 1, source: 'selection', text: '', html: ''}, {platform: '官网在线工具', label: title})], losses: warnings})
      const r = await client.saveDoc(doc)
      wenOut.textContent = '已保存到文枢：' + title + '（id ' + r.id.slice(0, 8) + '… v' + r.rev + '）'
      say('已发送到文枢')
    } catch (e) { say('发送失败：' + e.message) }
  }

  // ---- 顶部工具条：把当前文档经共享引擎导出 DOCX（原「导出」仍为 HTML/TXT，保持不变）----
  const fileMenu = menus['文件']
  fileMenu.splice(1, 0, ['导出 DOCX（文枢引擎）', async () => {
    try {
      const {body, warnings} = docBody()
      const title = docTitle()
      const r = W.convertWenDoc({title, body, format: 'docx'})
      W.downloadBytes(r.bytes, title + '.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
      showWarnings([...warnings, ...r.losses], r.quality)
      msg('已下载 ' + title + '.docx（文枢引擎）')
    } catch (e) { msg('导出失败：' + e.message) }
  }])
  // 若当前正显示「文件」选项卡，刷新工具条。
  if (document.querySelector('#tabs .active')?.textContent === '文件') tab('文件')
})()
