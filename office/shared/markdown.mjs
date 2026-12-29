// office/shared/markdown.mjs — 共享 Markdown → WenDoc v1 解析器（唯一实现）。
// 与 book/build.mjs 的受限子集同源并扩展 AI 回答常见形态：
//   # 标题、段落、``` 围栏代码、$$…$$（单行或多行）块级公式、$…$ / \(…\) 行内公式、
//   管道表格（含缺列/多列修复）、> 引用、- / 1. 列表、--- 分隔线、**粗体** *斜体* `代码` ~~删除线~~。
// 不支持链接（schema 无 link）：[文字](url) 保留文字并告警。所有降级都进 warnings，不静默。
const MARKS = {strong: 'strong', em: 'em', code: 'code', strike: 'strike'}

function inline(text, marks = [], warnings = []) {
  const out = []
  let buf = '', last = 0, m
  const markNodes = () => marks.map(t => ({type: t}))
  const flush = () => {
    if (buf) {
      const n = {type: 'text', text: buf}
      if (marks.length) n.marks = markNodes()
      out.push(n); buf = ''
    }
  }
  // 行内公式优先（$…$ 与 \(…\)），其次链接降级，再粗体/斜体/代码/删除线。
  const re = /\$([^$\n]+?)\$|\\\((.+?)\\\)|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([\s\S]+?)\*\*|\*([^*\n]+?)\*|`([^`]+?)`|~~([\s\S]+?)~~/g
  while ((m = re.exec(text))) {
    buf += text.slice(last, m.index); last = re.lastIndex
    if (m[1] !== undefined) { flush(); out.push({type: 'math', attrs: {latex: m[1]}}) }
    else if (m[2] !== undefined) { flush(); out.push({type: 'math', attrs: {latex: m[2]}}) }
    else if (m[3] !== undefined) { flush(); out.push(...inline(m[3], marks, warnings)); warnings.push('链接地址已移除，仅保留链接文字') }
    else if (m[5] !== undefined) { flush(); out.push(...inline(m[5], [...marks, 'strong'], warnings)) }
    else if (m[6] !== undefined) { flush(); out.push(...inline(m[6], [...marks, 'em'], warnings)) }
    else if (m[7] !== undefined) { flush(); out.push({type: 'text', text: m[7], marks: [...markNodes(), {type: 'code'}]}) }
    else { flush(); out.push(...inline(m[8], [...marks, 'strike'], warnings)) }
  }
  buf += text.slice(last); flush()
  return out
}

const cell = (text, header, warnings) => ({
  type: header ? 'table_header' : 'table_cell',
  attrs: {colspan: 1, rowspan: 1, colwidth: null},
  content: [{type: 'paragraph', content: inline(text, [], warnings)}]
})

// splitPipeRow：拆管道行；容忍首尾缺失的 |。
function splitPipeRow(line) {
  let s = line.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|')) s = s.slice(0, -1)
  return s.split('|').map(x => x.trim())
}
const isSepRow = line => /^\s*\|?(\s*:?-{3,}:?\s*\|)*\s*:?-{3,}:?\s*\|?\s*$/.test(line) && line.includes('-')

// parseMarkdown(md) → {content, warnings}。表格列数不一致时按首行宽度补齐/截断并告警（表格修复）。
export function parseMarkdown(md, warnings = []) {
  const lines = String(md ?? '').replace(/\r\n/g, '\n').split('\n')
  const nodes = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }
    let m
    if ((m = /^```(\w*)\s*$/.exec(line))) {
      const buf = []; i++
      while (i < lines.length && !/^```\s*$/.test(lines[i])) { buf.push(lines[i]); i++ }
      if (i >= lines.length) { warnings.push('代码围栏未闭合，已按现有内容收尾'); }
      else i++
      nodes.push({type: 'code_block', content: buf.length ? [{type: 'text', text: buf.join('\n')}] : []})
      continue
    }
    // 块级公式：$$…$$ 单行，或 $$ 起、$$ 止的多行。
    if (line.trim().startsWith('$$')) {
      const t = line.trim()
      if (t.length > 4 && t.endsWith('$$')) {
        nodes.push({type: 'paragraph', content: [{type: 'math', attrs: {latex: t.slice(2, -2).trim()}}]})
        i++; continue
      }
      const buf = [t.slice(2)]; i++
      while (i < lines.length && !lines[i].trim().endsWith('$$')) { buf.push(lines[i]); i++ }
      if (i < lines.length) { buf.push(lines[i].trim().slice(0, -2)); i++ }
      else warnings.push('块级公式 $$ 未闭合，已按现有内容收尾')
      const latex = buf.join('\n').trim()
      if (latex) nodes.push({type: 'paragraph', content: [{type: 'math', attrs: {latex}}]})
      continue
    }
    if ((m = /^(#{1,6})\s+(.+)$/.exec(line))) {
      nodes.push({type: 'heading', attrs: {level: m[1].length}, content: inline(m[2], [], warnings)})
      i++; continue
    }
    if (/^-{3,}\s*$/.test(line)) { nodes.push({type: 'horizontal_rule'}); i++; continue }
    if (line.startsWith('>')) {
      const buf = []
      while (i < lines.length && lines[i].startsWith('>')) { buf.push(lines[i].replace(/^>\s?/, '')); i++ }
      const inner = parseMarkdown(buf.join('\n'), warnings)
      if (inner.length) nodes.push({type: 'blockquote', content: inner})
      continue
    }
    // 管道表格：当前行含 | 且下一行是分隔行。
    if (line.includes('|') && i + 1 < lines.length && isSepRow(lines[i + 1])) {
      const rows = [splitPipeRow(line)]
      i += 2
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) { rows.push(splitPipeRow(lines[i])); i++ }
      const width = rows[0].length
      const fixed = rows.map((r, y) => {
        if (r.length === width) return r
        warnings.push('表格第 ' + (y + 1) + ' 行列数 ' + r.length + ' 与表头 ' + width + ' 不一致，已' + (r.length < width ? '补齐空单元格' : '截断多余列'))
        return r.length < width ? [...r, ...Array(width - r.length).fill('')] : r.slice(0, width)
      })
      nodes.push({type: 'table', content: fixed.map((r, y) => ({type: 'table_row', content: r.map(c => cell(c, y === 0, warnings))}))})
      continue
    }
    if ((m = /^[-*]\s+(.*)$/.exec(line)) || (m = /^\d+\.\s+(.*)$/.exec(line))) {
      const ordered = /^\d+\./.test(line)
      const items = []
      const itemRe = ordered ? /^\d+\.\s+(.*)$/ : /^[-*]\s+(.*)$/
      const contRe = /^\s{2,}(\S.*)$/
      while (i < lines.length) {
        if ((m = itemRe.exec(lines[i]))) {
          items.push({type: 'list_item', content: [{type: 'paragraph', content: inline(m[1], [], warnings)}]}); i++
        } else if (items.length && (m = contRe.exec(lines[i]))) {
          // 缩进续行并入上一项（AI 回答列表常见折行），不静默丢行。
          const p = items[items.length - 1].content[0]
          p.content.push({type: 'text', text: ' ' + m[1]}); i++
        } else break
      }
      nodes.push(ordered ? {type: 'ordered_list', attrs: {order: 1}, content: items} : {type: 'bullet_list', content: items})
      continue
    }
    // 段落：连续非空行合并（AI 回答常见硬换行）。
    const buf = [line]; i++
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|>|\$\$|[-*]\s|\d+\.\s|-{3,}\s*$)/.test(lines[i]) && !(lines[i].includes('|') && i + 1 < lines.length && isSepRow(lines[i + 1]))) {
      buf.push(lines[i]); i++
    }
    nodes.push({type: 'paragraph', content: inline(buf.join('\n'), [], warnings)})
  }
  return nodes
}

// markdownToWenDoc：Markdown → WenDoc v1 body（含告警）。
export function markdownToWenDoc(md) {
  const warnings = []
  const content = parseMarkdown(md, warnings)
  if (!content.length) throw Error('缺少可编辑内容，已取消导入')
  return {body: {type: 'doc', content}, warnings}
}