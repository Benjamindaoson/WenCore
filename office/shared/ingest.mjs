// office/shared/ingest.mjs — 共享摄取管线：capture/v1 → 净化 HTML → WenDoc v1 body。
// 唯一实现，供 Word 插件 / WPS 插件 / 官网在线工具复用；净化白名单、样式钩子、表格安全网
// 与 src/app.ts ingest 同口径（DOMPurify + safe-style + prosemirror schema），不另起炉灶。
// 本模块只在有 DOM 的环境运行（浏览器 taskpane / 官网页 / 无头 Chrome 测试）。
import {Schema, DOMParser as PMParser, DOMSerializer} from 'prosemirror-model'
import {schema as basic} from 'prosemirror-schema-basic'
import {addListNodes} from 'prosemirror-schema-list'
import {tableNodes} from 'prosemirror-tables'
import katex from 'katex'
import clean from 'dompurify'
import {filterStyle} from '../../src/safe-style.ts'
import {validateCapture} from './capture.mjs'

// WenDoc v1 schema —— 与 src/app.ts / book/schema.mjs 逐字一致（math 行内原子节点）。
export const schema = new Schema({
  nodes: addListNodes(basic.spec.nodes, 'paragraph block*', 'block')
    .append(tableNodes({tableGroup: 'block', cellContent: 'block+', cellAttributes: {}}))
    .addToEnd('math', {
      group: 'inline', inline: true, atom: true, attrs: {latex: {}},
      parseDOM: [{tag: 'span[data-latex]', getAttrs: d => ({latex: d.getAttribute('data-latex')})}],
      toDOM(n) {
        const span = document.createElement('span')
        span.dataset.latex = n.attrs.latex
        try { katex.render(n.attrs.latex, span, {trust: false, maxExpand: 300, maxSize: 20}) }
        catch { span.textContent = n.attrs.latex; span.title = '无法渲染，双击修订' }
        return span
      }
    }),
  marks: basic.spec.marks.remove('link')
    .addToEnd('underline', {parseDOM: [{tag: 'u'}], toDOM: () => ['u', 0]})
    .addToEnd('strike', {parseDOM: [{tag: 's'}, {tag: 'del'}], toDOM: () => ['s', 0]})
    .addToEnd('sup', {parseDOM: [{tag: 'sup'}], toDOM: () => ['sup', 0]})
    .addToEnd('sub', {parseDOM: [{tag: 'sub'}], toDOM: () => ['sub', 0]})
})

// 与 src/app.ts 相同的净化钩子：style 走 safe-style；表格呈现属性按标签+数值白名单。
const PRESENT_RE = {border: /^\d{1,2}$/, cellspacing: /^\d{1,3}$/, cellpadding: /^\d{1,3}$/, align: /^(left|center|right|justify)$/, width: /^(\d{1,4}|\d{1,3}%)$/}
clean.addHook('uponSanitizeAttribute', (node, data) => {
  const name = data.attrName
  if (name === 'style') {
    const f = filterStyle(String(data.attrValue ?? ''))
    if (f.css) data.attrValue = f.css
    else data.keepAttr = false
    return
  }
  if (name === 'border' || name === 'cellspacing' || name === 'cellpadding') {
    if (node.nodeName !== 'TABLE' || !PRESENT_RE[name].test(String(data.attrValue ?? ''))) data.keepAttr = false
    return
  }
  if (name === 'align') {
    if (!/^(TD|TH)$/.test(node.nodeName) || !PRESENT_RE.align.test(String(data.attrValue ?? ''))) data.keepAttr = false
    return
  }
  if (name === 'width') {
    if (!/^(TD|TH)$/.test(node.nodeName) || !PRESENT_RE.width.test(String(data.attrValue ?? ''))) data.keepAttr = false
  }
})

const ALLOWED_TAGS = 'img p div span strong b em i u s del sub sup br blockquote pre code h1 h2 h3 h4 h5 h6 ul ol li table tbody thead tfoot tr td th hr section article main header footer aside'.split(' ')
const ALLOWED_ATTR = ['src', 'alt', 'rowspan', 'colspan', 'data-latex', 'start', 'style', 'aria-label', 'border', 'cellspacing', 'cellpadding', 'align', 'width']

// sanitizeHtml：净化任意 HTML 片段为可解析 DOM（不插入正文）。warnings 收集降级告警。
export function sanitizeHtml(html, warnings = []) {
  const inert = document.createElement('template')
  inert.innerHTML = html
  if (inert.content.querySelectorAll('*').length > 50000) throw Error('节点过多，请分章导入')
  // 公式容器 → span[data-latex]（TeX 源码优先；无源码保留文本并告警）。
  inert.content.querySelectorAll('.katex,math,mjx-container,[data-tex]').forEach((m, i) => {
    if (!inert.content.contains(m)) return
    const tex = m.getAttribute('data-tex') || m.getAttribute('data-latex') || m.querySelector('annotation[encoding="application/x-tex"]')?.textContent
    if (tex) { const span = document.createElement('span'); span.dataset.latex = tex; m.replaceWith(span) }
    else {
      warnings.push('公式 ' + (i + 1) + ' 缺少 TeX，已保留文本或占位符')
      m.replaceWith('[公式 ' + (i + 1) + '：' + (m.textContent || '无可用文本') + ']')
    }
  })
  inert.content.querySelectorAll('svg').forEach((m, i) => {
    if (!inert.content.contains(m)) return
    const frag = document.createDocumentFragment()
    const label = m.getAttribute('aria-label')
    let count = 0
    m.querySelectorAll('title,desc,text').forEach(t => {
      if (t.parentElement?.closest('text')) return
      const txt = (t.textContent || '').replace(/\s+/g, ' ').trim()
      if (!txt) return
      const p = document.createElement('p'); p.textContent = txt
      if (!count && label) p.setAttribute('aria-label', label)
      count++
      frag.append(p)
    })
    if (count) { warnings.push('svg ' + (i + 1) + ' 已提取图内文本为段落，图形结构丢失'); m.replaceWith(frag) }
    else { warnings.push('svg ' + (i + 1) + ' 无图内文本，已保留占位符与原始输入'); m.replaceWith('[svg ' + (i + 1) + ']') }
  })
  inert.content.querySelectorAll('video,audio,canvas,iframe,object').forEach((m, i) => {
    const label = m.localName + ' ' + (i + 1)
    warnings.push(label + ' 已保留占位符与原始输入')
    m.replaceWith('[' + label + ']')
  })
  inert.content.querySelectorAll('details,summary').forEach((m, i) => {
    warnings.push(m.localName + ' ' + (i + 1) + ' 已保留内容，折叠结构丢失')
  })
  // caption → 表前段落（否则 DOMPurify 剥壳留文会破坏表格解析）。
  inert.content.querySelectorAll('caption').forEach((m, i) => {
    const p = document.createElement('p')
    p.append(...m.childNodes)
    const table = m.closest('table')
    if (table && table.parentNode) table.parentNode.insertBefore(p, table)
    else m.replaceWith(p)
    m.remove()
    warnings.push('caption ' + (i + 1) + ' 已保留为表前段落，表题语义丢失')
  })
  inert.content.querySelectorAll('span[style]').forEach(s => {
    const css = s.style
    const wrap = tag => { const mark = document.createElement(tag); mark.append(...s.childNodes); s.append(mark) }
    if (Number(css.fontWeight) >= 600 || css.fontWeight === 'bold') wrap('strong')
    if (css.fontStyle === 'italic') wrap('em')
    if (css.textDecorationLine.includes('underline')) wrap('u')
    if (css.textDecorationLine.includes('line-through')) wrap('s')
  })
  const safe = clean.sanitize(inert.innerHTML, {RETURN_DOM: true, ALLOWED_TAGS, ALLOWED_ATTR, ALLOW_DATA_ATTR: false, ADD_URI_SAFE_ATTR: ['data-latex']})
  if (!safe) throw Error('无法安全解析输入')
  safe.querySelectorAll('img').forEach((img, i) => {
    if (!/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/]+=*$/.test(img.getAttribute('src') || '')) {
      img.replaceWith('[图片 ' + (img.alt || i + 1) + ']')
      warnings.push('图片 ' + (i + 1) + ' 未嵌入，请从本地插入')
    }
  })
  safe.querySelectorAll('[rowspan],[colspan]').forEach(d => {
    for (const a of ['rowspan', 'colspan']) if (d.hasAttribute(a) && !/^(?:[1-9]|[1-9]\d)$/.test(d.getAttribute(a))) throw Error('合并范围异常，已拒绝导入')
  })
  // 缺列行补齐（表格修复的摄取侧安全网）：publish.ts 的 DOCX 表格模型对缺失单元格
  // 抛错拒导（宁可拒绝不静默损坏）。这里把短行显式补空单元格并告警，保证修复后的
  // 表格可导出；补齐不改变已有单元格内容，长行不截断（后续解析仍按各行实际列数）。
  safe.querySelectorAll('table').forEach(table => {
    const rows = Array.from(table.rows)
    if (!rows.length) return
    const width = Math.max(...rows.map(r => Array.from(r.cells).reduce((s, c) => s + (c.colSpan || 1), 0)))
    for (const r of rows) {
      const w = Array.from(r.cells).reduce((s, c) => s + (c.colSpan || 1), 0)
      if (w < width) {
        for (let k = w; k < width; k++) {
          const td = document.createElement('td')
          td.append(document.createElement('p')) // cellContent 为 block+，空单元格也须含段落
          r.append(td)
        }
        warnings.push('表格行缺 ' + (width - w) + ' 列，已补齐空单元格')
      }
    }
  })
  // 空单元格补段落：PM table_cell 的 cellContent 为 block+，净化后的 <td></td>
  // （含补齐的空单元格）解析为空节点会被 node.check() 拒绝；统一补一个空段落。
  safe.querySelectorAll('td,th').forEach(c => {
    if (!c.childNodes.length) c.append(document.createElement('p'))
  })
  // 表格安全网：table/thead/tbody/tfoot/tr 直接子节点只允许行/节/单元格；游离内容移到表前段落。
  // 净化后 body 的根级游离节点（文本/行内元素，如被剥壳的包装标签或表外残留文本）
  // 同样包进段落：ProseMirror doc 只接受块级子节点，否则 node.check() 拒绝整篇。
  const rootStray = []
  safe.childNodes.forEach(n => {
    if (n.nodeType === 3 && /\S/.test(n.textContent || '')) rootStray.push(n)
    else if (n.nodeType === 1 && !/^(P|DIV|H[1-6]|UL|OL|TABLE|BLOCKQUOTE|PRE|HR|SECTION|ARTICLE|MAIN|HEADER|FOOTER|ASIDE)$/.test(n.tagName)) rootStray.push(n)
  })
  if (rootStray.length) {
    const p = document.createElement('p')
    rootStray.forEach(n => p.append(n))
    safe.insertBefore(p, safe.firstChild)
    warnings.push('根级游离内容已包为段落，请复核')
  }
  safe.querySelectorAll('table,thead,tbody,tfoot,tr').forEach(sec => {
    const tag = sec.tagName
    const ok = tag === 'TABLE' ? /^(THEAD|TBODY|TFOOT|TR)$/ : tag === 'TR' ? /^(TD|TH)$/ : /^TR$/
    const stray = []
    sec.childNodes.forEach(n => {
      if (n.nodeType === 1) { if (!ok.test(n.tagName)) stray.push(n) }
      else if (n.nodeType === 3 && /\S/.test(n.textContent || '')) stray.push(n)
    })
    if (!stray.length) return
    const table = tag === 'TABLE' ? sec : sec.closest('table')
    const p = document.createElement('p')
    stray.forEach(n => p.append(n))
    if (table && table.parentNode) table.parentNode.insertBefore(p, table)
    else if (sec.parentNode) sec.parentNode.insertBefore(p, sec)
    warnings.push('表格内游离内容已移至表前段落，请复核')
  })
  safe.querySelectorAll('[data-latex]').forEach(d => {
    if (d.tagName === 'SPAN' && d.textContent?.trim() && d.textContent.trim() !== d.getAttribute('data-latex')?.trim()) {
      d.after(document.createTextNode('〔原文：' + d.textContent + '〕'))
      warnings.push('公式源码与展示文本不同，已在公式后保留原文，请复核')
    }
    if (d.tagName !== 'SPAN') {
      const span = document.createElement('span'); span.dataset.latex = d.getAttribute('data-latex')
      d.removeAttribute('data-latex'); d.append(span)
      warnings.push('非行内数学属性已追加为公式，请核对重复内容')
    }
  })
  return safe
}

// htmlToWenDoc：净化 HTML → WenDoc v1 body（ProseMirror parseSlice + 深度/表格防御）。
export function htmlToWenDoc(html, warnings = []) {
  const safe = sanitizeHtml(html, warnings)
  const slice = PMParser.fromSchema(schema).parseSlice(safe)
  { let max = 0; (function walk(v, dep) { if (dep > max) max = dep; if (dep > 512) throw Error('内容嵌套过深，请分章导入'); if (Array.isArray(v)) { for (const x of v) walk(x, dep + 1) } else if (v && typeof v === 'object') { for (const k in v) walk(v[k], dep + 1) } })(slice.content.toJSON(), 0) }
  if (!slice.size) throw Error('缺少可编辑内容，已取消导入')
  let brokenTable = false
  slice.content.forEach(n => { const role = n.type.spec.tableRole; if (role && role !== 'table') brokenTable = true })
  if (brokenTable) throw Error('表格结构异常，已拒绝导入')
  warnings.push('仅转换支持的结构，图片、链接、样式及未标注的数学语义可能丢失。原始输入保存在本地版本中。')
  return {type: 'doc', content: slice.content.toJSON()}
}

// textToWenDoc：纯文本 → WenDoc body（每段一个 paragraph，空行分段）。
export function textToWenDoc(text) {
  const paras = String(text ?? '').replace(/\r\n/g, '\n').split(/\n{2,}/).map(s => s.trim()).filter(Boolean)
  if (!paras.length) throw Error('缺少可编辑内容，已取消导入')
  return {type: 'doc', content: paras.map(p => ({type: 'paragraph', content: p.split('\n').flatMap((line, i) => i ? [{type: 'hard_break'}, {type: 'text', text: line}] : [{type: 'text', text: line}])}))}
}

// ingestCapture：capture/v1 → {body, warnings, payload}。所有入口的统一摄取函数。
export function ingestCapture(input) {
  const v = validateCapture(input)
  if (!v.ok) throw Error(v.error)
  const payload = v.payload
  const warnings = [...payload.losses]
  const body = payload.html ? htmlToWenDoc(payload.html, warnings) : textToWenDoc(payload.text)
  return {body, warnings, payload}
}

// wenDocToDom：WenDoc body → 可编辑 DOM 片段（KaTeX 渲染公式），供 publish.ts 导出与插件插入。
export function wenDocToDom(body) {
  const node = schema.nodeFromJSON(body)
  node.check()
  const frag = DOMSerializer.fromSchema(schema).serializeFragment(node.content)
  const host = document.createElement('main')
  host.append(frag)
  return host
}