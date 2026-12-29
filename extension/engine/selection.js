// WenCore capture/v1 selection engine (MV3 injected function).
// Serialized by chrome.scripting — must stay self-contained, never dereference URLs.
// Contract (WenCapture v1 core, unchanged): {version:1,source:'selection',text,html,losses:string[]}.
// v2 optional additions (importers on v1 ignore them safely):
//   rawHtml    — exact Range serialization from the live DOM (untrusted, never rendered as-is)
//   styleMap   — computed-style deltas + geometry for the captured subtree (serializable metadata)
//   visual     — viewport/rect snapshot metadata ONLY; never a screenshot passed off as editable
//   origin     — {url,title,platform,at,messageIndex} provenance for source traceback
// `adapter` (from extension/adapters/*) supplies selectors ONLY; all conversion lives here.
function captureSelection(adapter) {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || sel.rangeCount !== 1) return {error:'selection'}
  const range = sel.getRangeAt(0)
  const doc = document.implementation.createHTMLDocument()
  const losses = new Set()
  const tags = new Set('p div span b strong i em u s del sub sup mark pre code kbd blockquote ul ol li br hr h1 h2 h3 h4 h5 h6 table thead tbody tfoot th td tr caption figure figcaption section article main header footer aside details summary'.split(' '))
  const denied = 'script,style,template,noscript,textarea,input,select,iframe,object,embed'
  // Mirrors the importer's embedded-image rule (data:image/png|jpeg|webp;base64 only).
  const dataImg = /^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/]+=*$/
  let remaining = 10000
  let chars = 0
  // TeX source recovery: explicit attributes, MathML annotation, MathJax v2 script,
  // MathML alttext. KaTeX/MathJax v3 expose the annotation inside their containers.
  function texOf(node) {
    const tex = node.getAttribute('data-tex') || node.getAttribute('data-latex') ||
      node.querySelector('annotation[encoding="application/x-tex"]')?.textContent ||
      node.querySelector('script[type="math/tex"],script[type="math/tex; mode=display"]')?.textContent ||
      (node.localName === 'math' && node.getAttribute('alttext')) || ''
    return tex.trim() ? tex : ''
  }
  const styleMap = []
  let styleBudget = 600
  function recordStyle(node, depth) {
    // Computed-style deltas + rect for traceback/visual metadata. Bounded; overflow is a loss.
    if (styleBudget <= 0) { losses.add('样式快照超出预算，部分节点未记录'); return }
    styleBudget--
    const cs = getComputedStyle(node)
    const r = node.getBoundingClientRect()
    styleMap.push({
      tag: node.localName, depth,
      color: cs.color, backgroundColor: cs.backgroundColor,
      fontWeight: cs.fontWeight, fontStyle: cs.fontStyle, fontSize: cs.fontSize,
      fontFamily: cs.fontFamily.slice(0,120), textAlign: cs.textAlign,
      textDecorationLine: cs.textDecorationLine, whiteSpace: cs.whiteSpace,
      rect: {x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height)}
    })
  }
  function walk(node, parent, depth) {
    if (--remaining < 0 || depth > 80) throw Error('Selection too complex')
    if (!range.intersectsNode(node)) return
    if (node.nodeType === Node.TEXT_NODE) {
      const part = node.data.slice(node===range.startContainer ? range.startOffset : 0,
        node===range.endContainer ? range.endOffset : undefined)
      chars += part.length
      if (chars > 1000000) throw Error('Selection too large')
      parent.append(part)
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const style = getComputedStyle(node)
    if (node.matches(denied) || node.hidden || style.display==='none' || style.visibility!=='visible') {
      losses.add('已跳过隐藏或受限内容')
      return
    }
    const tag = node.localName
    const math = node.matches('math,.katex,mjx-container,.MathJax,[data-latex],[data-tex]')
    if (math) {
      const whole = range.comparePoint(node,0)===0 && range.comparePoint(node,node.childNodes.length)===0
      const latex = whole && texOf(node)
      if (latex && latex.length <= 65536) {
        const span = doc.createElement('span')
        span.setAttribute('data-latex',latex)
        span.textContent = latex
        parent.append(span)
        return
      }
      losses.add(whole ? '公式缺少 TeX 源码，仅保留文本' : '部分公式仅保留选中文本')
    }
    if (tag === 'img') {
      const src = node.getAttribute('src') || ''
      if (dataImg.test(src) && src.length <= 2097152) {
        const img = doc.createElement('img')
        img.setAttribute('src',src)
        const alt = node.getAttribute('alt')
        if (alt) img.setAttribute('alt',alt.slice(0,200))
        parent.append(img)
        return
      }
      parent.append('[图片 ' + (node.getAttribute('alt') || '') + ']')
      losses.add('外部图片未嵌入')
      return
    }
    if (['svg','video','audio','canvas'].includes(tag)) {
      parent.append('[' + tag + ']')
      losses.add(tag==='svg' ? 'SVG 图形未嵌入' : '未嵌入媒体')
      return
    }
    if (!tags.has(tag)) losses.add(tag==='a' ? '已移除链接地址' : '已简化非标准元素')
    if (tag==='caption') losses.add('表格标题已简化为文本')
    if (tag==='details'||tag==='summary') losses.add('折叠结构已展开为普通内容')
    let name = tags.has(tag) ? tag : 'span'
    if (tag==='kbd') name = 'code'
    const out = doc.createElement(name)
    for (const key of ['colspan','rowspan','start']) {
      const value = node.getAttribute(key)
      if (!value || !/^\d{1,3}$/.test(value)) continue
      // The importer rejects merges outside 1..99; drop them here with a warning
      // instead of emitting an attribute that would abort the whole import.
      if ((key==='colspan'||key==='rowspan') && !(+value>=1 && +value<=99)) {
        losses.add('表格合并范围超出支持，已忽略合并')
        continue
      }
      out.setAttribute(key,value)
    }
    for (const key of ['color','backgroundColor','fontWeight','fontStyle','fontSize','textAlign','whiteSpace','textDecorationLine']) {
      out.style[key] = style[key]
    }
    recordStyle(node, depth)
    // Rows directly under <table> get a normalized <tbody> so table structure
    // survives the importer's ProseMirror table parsing.
    let host = parent
    if (name==='tr' && parent.localName==='table') {
      let tbody = parent.lastElementChild
      if (!tbody || tbody.localName!=='tbody') { tbody = doc.createElement('tbody'); parent.append(tbody) }
      host = tbody
    }
    host.append(out)
    // Semantic restoration from computed styles. The importer strips style attributes,
    // so bold/italic/underline/strike must exist as real tags to survive.
    let inner = out
    const decoration = style.textDecorationLine || ''
    const bold = (Number(style.fontWeight)>=600 || style.fontWeight==='bold') &&
      !['strong','b','h1','h2','h3','h4','h5','h6','th'].includes(name)
    const italic = style.fontStyle==='italic' && !['em','i'].includes(name)
    const underline = decoration.includes('underline') && name!=='u'
    const strike = decoration.includes('line-through') && !['s','del'].includes(name)
    for (const [flag,mark] of [[bold,'strong'],[italic,'em'],[underline,'u'],[strike,'s']]) {
      if (flag) { const m = doc.createElement(mark); inner.append(m); inner = m }
    }
    for (const child of node.childNodes) walk(child,inner,depth+1)
  }
  let root = range.commonAncestorContainer
  if (root.nodeType===Node.TEXT_NODE) root = root.parentElement
  if (!root || root.nodeType!==Node.ELEMENT_NODE || root.closest(denied)) return {error:'selection'}
  root = root.closest('table,pre,ul,ol,p,h1,h2,h3,h4,h5,h6,blockquote') || root
  walk(root,doc.body,0)
  const payload = {version:1,source:'selection',text:sel.toString(),html:doc.body.innerHTML,losses:[...losses]}
  // Layer 1: raw HTML — exact clone of the live Range (untrusted; importers must sanitize).
  // Budget: total JSON stays ≤4 MiB; rawHtml itself ≤2 MB chars. Trim with a loss if over.
  payload.styleMap = styleMap
  payload.visual = {
    kind: 'metadata',
    viewport: {w: innerWidth, h: innerHeight, dpr: devicePixelRatio || 1,
      scrollX: Math.round(scrollX), scrollY: Math.round(scrollY)},
    selectionRects: [...range.getClientRects()].slice(0,50).map(r =>
      ({x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}))
  }
  // Provenance for source traceback. Adapter supplies selectors only (no conversion).
  let platform = 'generic', messageIndex = null
  try {
    if (adapter && typeof adapter.detect === 'function' && adapter.detect(location, document)) {
      platform = String(adapter.id || 'generic')
      if (typeof adapter.messageIndexOf === 'function') {
        const idx = adapter.messageIndexOf(root, document)
        if (Number.isInteger(idx)) messageIndex = idx
      }
    }
  } catch { payload.losses.push('平台适配器识别失败，按通用页面记录来源') }
  payload.origin = {url: (globalThis.__WEN_LOCATION__?.href || location.href).slice(0,2000), title: document.title.slice(0,200),
    platform, at: new Date().toISOString(), ...(messageIndex!=null ? {messageIndex} : {})}
  try {
    const raw = document.createElement('div')
    raw.append(range.cloneContents())
    const rawHtml = raw.innerHTML
    if (rawHtml.length <= 2000000) payload.rawHtml = rawHtml
    else payload.losses.push('原始HTML超出2MB上限，未附原始层')
  } catch { payload.losses.push('原始HTML克隆失败，未附原始层') }
  const size = p => new TextEncoder().encode(JSON.stringify(p)).length
  if (!payload.html) return {error:'size'}
  if (size(payload) > 4194304) {
    delete payload.rawHtml
    payload.losses.push('总量超限，已丢弃原始HTML层')
    if (size(payload) > 4194304) {
      payload.styleMap = []
      payload.losses.push('总量超限，已丢弃样式快照')
      if (size(payload) > 4194304) return {error:'size'}
    }
  }
  return payload
}
