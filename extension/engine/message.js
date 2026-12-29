// WenCore capture/v1 whole-message engine (MV3 injected function).
// Serialized by chrome.scripting — self-contained, never dereferences URLs or fetches.
// Produces the same WenCapture v1 core + v2 metadata layers as captureSelection,
// with source:'message'. `adapter` supplies selectors ONLY; conversion lives here
// (shared algorithm duplicated intentionally: injected functions cannot import).
// Adapter contract:
//   {id, detect(location,document), messages(document) -> Element[],
//    messageIndexOf(el,document) -> int|null, roleOf(el) -> 'user'|'assistant'|''}
// mode: 'selection-message' (message containing the selection) | 'last' | {index:n}
function captureMessage(adapter, mode) {
  const a = adapter && typeof adapter.messages === 'function' ? adapter : null
  if (!a) return {error:'adapter'}
  let list
  try { list = a.messages(document).filter(el => el && el.nodeType === 1) } catch { return {error:'adapter'} }
  if (!list.length) return {error:'no-message'}
  let target = null
  if (mode === 'last') target = list[list.length-1]
  else if (mode && typeof mode === 'object' && Number.isInteger(mode.index)) target = list[mode.index] || null
  else {
    const sel = window.getSelection()
    if (sel && !sel.isCollapsed && sel.rangeCount === 1) {
      let n = sel.getRangeAt(0).commonAncestorContainer
      if (n.nodeType === Node.TEXT_NODE) n = n.parentElement
      while (n && n.nodeType === 1) { const i = list.indexOf(n); if (i >= 0) { target = n; break } n = n.parentElement }
    }
    if (!target) target = list[list.length-1]
  }
  if (!target) return {error:'no-message'}
  const messageIndex = list.indexOf(target)
  const range = document.createRange()
  range.selectNodeContents(target)
  const doc = document.implementation.createHTMLDocument()
  const losses = new Set()
  const tags = new Set('p div span b strong i em u s del sub sup mark pre code kbd blockquote ul ol li br hr h1 h2 h3 h4 h5 h6 table thead tbody tfoot th td tr caption figure figcaption section article main header footer aside details summary'.split(' '))
  const denied = 'script,style,template,noscript,textarea,input,select,iframe,object,embed,button,nav,form'
  const dataImg = /^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/]+=*$/
  let remaining = 10000
  let chars = 0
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
  function textOf(node) {
    // Plain-text layer mirrors visible structure: block boundaries become newlines.
    const blocks = /^(p|div|h[1-6]|li|tr|pre|blockquote|table|section|article|ul|ol)$/
    let s = ''
    for (const c of node.childNodes) {
      if (c.nodeType === Node.TEXT_NODE) s += c.data
      else if (c.nodeType === Node.ELEMENT_NODE) {
        if (c.matches(denied) || c.hidden) continue
        const st = getComputedStyle(c)
        if (st.display === 'none' || st.visibility !== 'visible') continue
        if (c.localName === 'br') { s += '\n'; continue }
        const inner = textOf(c)
        s += blocks.test(c.localName) ? '\n' + inner + '\n' : inner
      }
    }
    return s
  }
  function walk(node, parent, depth) {
    if (--remaining < 0 || depth > 80) throw Error('Message too complex')
    if (node.nodeType === Node.TEXT_NODE) {
      chars += node.data.length
      if (chars > 1000000) throw Error('Message too large')
      parent.append(node.data)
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
      const latex = texOf(node)
      if (latex && latex.length <= 65536) {
        const span = doc.createElement('span')
        span.setAttribute('data-latex',latex)
        span.textContent = latex
        parent.append(span)
        return
      }
      losses.add('公式缺少 TeX 源码，仅保留文本')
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
    let host = parent
    if (name==='tr' && parent.localName==='table') {
      let tbody = parent.lastElementChild
      if (!tbody || tbody.localName!=='tbody') { tbody = doc.createElement('tbody'); parent.append(tbody) }
      host = tbody
    }
    host.append(out)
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
  try { walk(target,doc.body,0) } catch (e) { return {error:'size',reason:String(e.message||e)} }
  const text = textOf(target).replace(/\n{3,}/g,'\n\n').trim()
  const payload = {version:1,source:'message',text,html:doc.body.innerHTML,losses:[...losses]}
  payload.styleMap = styleMap
  payload.visual = {
    kind: 'metadata',
    viewport: {w: innerWidth, h: innerHeight, dpr: devicePixelRatio || 1,
      scrollX: Math.round(scrollX), scrollY: Math.round(scrollY)},
    selectionRects: [...range.getClientRects()].slice(0,50).map(r =>
      ({x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}))
  }
  let role = ''
  try { if (typeof a.roleOf === 'function') role = String(a.roleOf(target) || '') } catch {}
  payload.origin = {url: (globalThis.__WEN_LOCATION__?.href || location.href).slice(0,2000), title: document.title.slice(0,200),
    platform: String(a.id || 'generic'), at: new Date().toISOString(), messageIndex,
    ...(role ? {role} : {})}
  try {
    const raw = document.createElement('div')
    raw.append(range.cloneContents())
    const rawHtml = raw.innerHTML
    if (rawHtml.length <= 2000000) payload.rawHtml = rawHtml
    else payload.losses.push('原始HTML超出2MB上限，未附原始层')
  } catch { payload.losses.push('原始HTML克隆失败，未附原始层') }
  const size = p => new TextEncoder().encode(JSON.stringify(p)).length
  if (!payload.html || !payload.text) return {error:'empty'}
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
