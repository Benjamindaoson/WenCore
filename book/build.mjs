// 《动手学 AI Infra》研发样本构建器：
//   book/src/*.md（受限 Markdown 子集）→ WenDoc v1 JSON → library() 存入 data/book-aiinfra。
// 用法：node book/build.mjs   （在仓库根目录运行；可重复运行，按 docId 追加新版本）
// 校验：ProseMirror schema（与 src/app.ts 一致）nodeFromJSON + check()；KaTeX 逐公式渲染。
import {readFileSync, writeFileSync, existsSync, mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import katex from 'katex'
import {library} from '../server.mjs'
import {schema, katexOptions} from './schema.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const projectPath = join(root, 'book/project.json')
const project = JSON.parse(readFileSync(projectPath, 'utf8'))

// ---------- 受限 Markdown 子集 → ProseMirror JSON ----------
// 支持：# 标题、单行段落、``` 围栏代码、$$...$$ 单行块级公式（存为仅含 math 的段落，
// 因 WenDoc v1 的 math 是行内原子节点）、管道表格、> 引用、- / 1. 列表、--- 分隔线；
// 行内：**粗体**、*斜体*、`代码`、$公式$、~~删除线~~。不支持链接（schema 已移除 link）。
function inline(text, marks = []) {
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
  const re = /\*\*([\s\S]+?)\*\*|\*([^*]+?)\*|`([^`]+?)`|\$([^$]+?)\$|~~([\s\S]+?)~~/g
  while ((m = re.exec(text))) {
    buf += text.slice(last, m.index); last = re.lastIndex
    if (m[1] !== undefined) { flush(); out.push(...inline(m[1], [...marks, 'strong'])) }
    else if (m[2] !== undefined) { flush(); out.push(...inline(m[2], [...marks, 'em'])) }
    else if (m[3] !== undefined) { flush(); out.push({type: 'text', text: m[3], marks: [...markNodes(), {type: 'code'}]}) }
    else if (m[4] !== undefined) { flush(); out.push({type: 'math', attrs: {latex: m[4]}}) }
    else { flush(); out.push(...inline(m[5], [...marks, 'strike'])) }
  }
  buf += text.slice(last); flush()
  return out
}
const cell = (text, header) => ({
  type: header ? 'table_header' : 'table_cell',
  attrs: {colspan: 1, rowspan: 1, colwidth: null},
  content: [{type: 'paragraph', content: inline(text)}]
})
function parseBlocks(md) {
  const lines = md.replace(/\r\n/g, '\n').split('\n')
  const nodes = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }
    let m
    if ((m = /^```(\w*)\s*$/.exec(line))) {
      const buf = []; i++
      while (i < lines.length && !/^```\s*$/.test(lines[i])) { buf.push(lines[i]); i++ }
      if (i >= lines.length) throw Error('代码围栏未闭合')
      i++
      nodes.push({type: 'code_block', content: buf.length ? [{type: 'text', text: buf.join('\n')}] : []})
      continue
    }
    if (line.startsWith('$$') && line.endsWith('$$') && line.length > 4) {
      nodes.push({type: 'paragraph', content: [{type: 'math', attrs: {latex: line.slice(2, -2).trim()}}]})
      i++; continue
    }
    if ((m = /^(#{1,6})\s+(.+)$/.exec(line))) {
      nodes.push({type: 'heading', attrs: {level: m[1].length}, content: inline(m[2])})
      i++; continue
    }
    if (/^-{3,}\s*$/.test(line)) { nodes.push({type: 'horizontal_rule'}); i++; continue }
    if (line.startsWith('>')) {
      const buf = []
      while (i < lines.length && lines[i].startsWith('>')) { buf.push(lines[i].replace(/^>\s?/, '')); i++ }
      const inner = parseBlocks(buf.join('\n'))
      if (!inner.length) throw Error('空引用块')
      nodes.push({type: 'blockquote', content: inner})
      continue
    }
    if (line.startsWith('|') && i + 1 < lines.length && /^\|(\s*:?-{3,}:?\s*\|)+\s*$/.test(lines[i + 1])) {
      const rows = []
      while (i < lines.length && lines[i].startsWith('|')) {
        rows.push(lines[i].split('|').slice(1, -1).map(s => s.trim())); i++
      }
      const width = rows[0].length
      if (rows.some(r => r.length !== width)) throw Error('表格列数不一致')
      nodes.push({
        type: 'table',
        content: rows.map((r, y) => ({type: 'table_row', content: r.map(c => cell(c, y === 0))}))
      })
      continue
    }
    if ((m = /^[-*]\s+(.*)$/.exec(line)) || (m = /^\d+\.\s+(.*)$/.exec(line))) {
      const ordered = /^\d+\./.test(line)
      const items = []
      const itemRe = ordered ? /^\d+\.\s+(.*)$/ : /^[-*]\s+(.*)$/
      while (i < lines.length && (m = itemRe.exec(lines[i]))) {
        items.push({type: 'list_item', content: [{type: 'paragraph', content: inline(m[1])}]}); i++
      }
      nodes.push(ordered ? {type: 'ordered_list', attrs: {order: 1}, content: items} : {type: 'bullet_list', content: items})
      continue
    }
    nodes.push({type: 'paragraph', content: inline(line)})
    i++
  }
  return nodes
}

// ---------- 校验与统计 ----------
function validate(body, label) {
  const doc = schema.nodeFromJSON(body)
  doc.check()
  let math = 0
  doc.descendants(n => {
    if (n.type.name === 'math') {
      math++
      try { katex.renderToString(n.attrs.latex, katexOptions) }
      catch (e) { throw Error(`${label} 公式无法被 KaTeX 渲染：${n.attrs.latex}\n${e.message}`) }
    }
  })
  return doc
}
function stats(body) {
  let chars = 0, cjk = 0, math = 0, codeBlocks = 0, tables = 0
  const walk = n => {
    if (n.type === 'text') {
      chars += n.text.replace(/\s/g, '').length
      cjk += (n.text.match(/[\u4e00-\u9fff]/g) || []).length
    }
    if (n.type === 'math') math++
    if (n.type === 'code_block') codeBlocks++
    if (n.type === 'table') tables++
    ;(n.content || []).forEach(walk)
  }
  walk(body)
  return {chars, cjk, math, codeBlocks, tables}
}
function placeholderMd(ch) {
  return [
    `# 第${ch.no}章 ${ch.title}`,
    '',
    `> 摘要占位：${ch.summary}`,
    '',
    '【研发样本 · 框架占位】本章尚未撰写正文。以上摘要与下述小节规划仅用于搭建全书框架，将在后续创作轮次填充；所有实验数据必须真实运行后记录，不预填未验证结果。',
    '',
    '## 计划小节',
    '',
    ...ch.plan.map(p => `- ${p}`),
    ''
  ].join('\n')
}

// ---------- 构建 ----------
const lib = library(join(root, project.storage))
mkdirSync(join(root, 'book/src'), {recursive: true})
const report = []
for (const ch of project.chapters) {
  const file = join(root, ch.file)
  if (!existsSync(file)) {
    if (ch.status === 'complete') throw Error(`第${ch.no}章标记 complete 但缺少源文件 ${ch.file}`)
    writeFileSync(file, placeholderMd(ch))
  }
  const md = readFileSync(file, 'utf8')
  const content = parseBlocks(md)
  if (!content.length || content[0].type !== 'heading') throw Error(`第${ch.no}章必须以标题开头`)
  const body = {type: 'doc', content}
  const label = `第${ch.no}章`
  validate(body, label)
  const st = stats(body)
  const title = `第${ch.no}章 ${ch.title}`
  const doc = {format: 1, title, notes: project.disclaimer, body, rev: 0, sources: [], loss: ''}
  if (ch.docId && lib.versions(ch.docId).length) { doc.id = ch.docId; doc.rev = lib.get(ch.docId).head }
  else delete ch.docId
  const saved = lib.save(doc)
  ch.docId = saved.id; ch.rev = saved.rev; ch.stats = st
  report.push({no: ch.no, title, status: ch.status, ...st, docId: saved.id, rev: saved.rev})
  console.log(`${label} ${ch.status === 'complete' ? '完整' : '占位'} | 字符 ${st.chars}（汉字 ${st.cjk}）| 公式 ${st.math} | 代码块 ${st.codeBlocks} | 表格 ${st.tables} | v${saved.rev} ${saved.id}`)
}
project.build.builtAt = new Date().toISOString()
writeFileSync(projectPath, JSON.stringify(project, null, 2) + '\n')
writeFileSync(join(root, 'book/stats.json'), JSON.stringify({builtAt: project.build.builtAt, chapters: report}, null, 2) + '\n')
console.log(`已保存 ${report.length} 章到 ${project.storage}；project.json 与 book/stats.json 已更新。`)
