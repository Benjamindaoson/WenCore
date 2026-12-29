// Serialized as a function by chrome.scripting. Never dereference URLs.
// Export contract (WenCapture v1): {version:1,source:'selection',text,html,losses:string[]}.
// html is a whitelist-rebuilt fragment; semantic marks (strong/em/u/s) are restored
// from computed styles so the importer keeps them after its style-stripping sanitize.
function captureSelection() {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || sel.rangeCount !== 1) return {error:'selection'}
  const range = sel.getRangeAt(0)
  const doc = document.implementation.createHTMLDocument()
  const losses = new Set()
  const tags = new Set('p div span b strong i em u s del sub sup mark pre code kbd blockquote ul ol li br hr h1 h2 h3 h4 h5 h6 table thead tbody tfoot th td tr caption figure figcaption'.split(' '))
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
  if (!payload.html || new TextEncoder().encode(JSON.stringify(payload)).length > 4194304) return {error:'size'}
  return payload
}