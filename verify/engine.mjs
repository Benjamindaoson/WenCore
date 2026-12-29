// WenVerify — WenDoc v1 只读内容质量验证。
// 不修改文档、不替代出版器：发现的问题带 JSON 路径与可执行建议返回给调用者。
import katex from 'katex'

export const VERIFY_LIMITS = Object.freeze({
  maxNodes: 50000,
  maxDepth: 512,
  maxTexChars: 100000,
  maxImageBytes: 3000000,
  maxImageUrlChars: 4000030,
  maxTotalImageBytes: 64000000,
  maxImages: 1000,
})

const WC_ID_RE = /^w[0-9a-f]{32}$/
const DISPLAY_RETRY = /\\tag\b|\\begin\{(align|equation|gather|multline|alignat|flalign|displaymath)/
const BLOCKS = new Set(['doc', 'paragraph', 'heading', 'blockquote', 'code_block', 'bullet_list', 'ordered_list',
  'list_item', 'table', 'table_row', 'table_cell', 'table_header', 'horizontal_rule', 'figure', 'figcaption', 'layout'])
const PLACEHOLDER_RE = [
  /\b(?:TODO|TBD|FIXME|XXX|LOREM\s+IPSUM|PLACEHOLDER)\b/i,
  /待补充|待完善|待填写|尚未撰写|此处(?:插入|填写)|框架占位|内容占位|摘要占位/,
  /[\[【](?:图片|svg|video|audio|canvas|iframe|object)(?:\s+[^\]】]*)?[\]】]/i,
]
const DEMO_RE = [
  /\b(?:dummy\s+data|sample\s+data|demo\s+data|john\s+doe|jane\s+doe)\b/i,
  /演示数据|示例数据|假数据|虚构数据|测试数据/,
  /\b[a-z0-9._%+-]+@example\.com\b/i,
]
const RULES = ['structure', 'math', 'numbers', 'tables', 'xrefs', 'headings', 'resources', 'content']
const HTML_ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' '}

const clip = (value, max = 160) => {
  const text = String(value ?? '')
  return text.length > max ? text.slice(0, max) + '…' : text
}
const pointer = (base, key) => base + '/' + String(key).replaceAll('~', '~0').replaceAll('/', '~1')

function decodeEntities(text) {
  return String(text).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
    const lower = name.toLowerCase()
    if (HTML_ENTITIES[lower] !== undefined) return HTML_ENTITIES[lower]
    if (!/^#/.test(lower)) return whole
    const hex = lower.startsWith('#x')
    const value = Number.parseInt(lower.slice(hex ? 2 : 1), hex ? 16 : 10)
    if (!Number.isInteger(value) || value < 0 || value > 0x10ffff) return whole
    try { return String.fromCodePoint(value) } catch { return whole }
  })
}

function attributes(source) {
  const out = {}
  const re = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
  let match
  while ((match = re.exec(source))) out[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '')
  return out
}

function tagEnd(html, start) {
  let quote = ''
  for (let i = start; i < html.length; i++) {
    const c = html[i]
    if (quote) { if (c === quote) quote = ''; continue }
    if (c === '"' || c === "'") { quote = c; continue }
    if (c === '>') return i
  }
  return -1
}

// 仅提取带边界的 span，不试图成为通用 HTML parser。嵌套 span 用深度配对，
// 因而 KaTeX 外层 data-latex 不会在内层 </span> 处被截断。
function spanElements(html) {
  const out = []
  const open = /<span(?=[\s>])/gi
  let match
  while ((match = open.exec(html))) {
    const openEnd = tagEnd(html, match.index + 5)
    if (openEnd < 0) continue
    const selfClosing = /\/\s*$/.test(html.slice(match.index, openEnd))
    if (selfClosing) continue
    const tokens = /<\/?span(?=[\s>])/gi
    tokens.lastIndex = openEnd + 1
    let token, depth = 1, closeEnd = -1, innerEnd = -1
    while ((token = tokens.exec(html))) {
      const end = tagEnd(html, token.index + 5)
      if (end < 0) break
      const closing = token[0].startsWith('</')
      const self = /\/\s*$/.test(html.slice(token.index, end))
      if (closing) depth--
      else if (!self) depth++
      if (depth === 0) { innerEnd = token.index; closeEnd = end + 1; break }
      tokens.lastIndex = end + 1
    }
    if (closeEnd < 0) continue
    out.push({start: match.index, end: closeEnd, attrs: attributes(html.slice(match.index + 5, openEnd)),
      inner: html.slice(openEnd + 1, innerEnd)})
    open.lastIndex = openEnd + 1
  }
  return out
}

function annotationText(html) {
  const re = /<annotation\b([^>]*)>([\s\S]*?)<\/annotation>/gi
  let match
  while ((match = re.exec(html))) {
    if (attributes(match[1]).encoding === 'application/x-tex') return decodeEntities(match[2].replace(/<[^>]*>/g, ''))
  }
  return null
}

function stripHtml(html) {
  return decodeEntities(String(html)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(?:br|hr)\b[^>]*>/gi, '\n')
    .replace(/<\/(?:p|div|h[1-6]|li|tr|table|blockquote|pre|section|figure|figcaption)>/gi, '\n')
    .replace(/<\/(?:td|th)>/gi, '\t')
    .replace(/<[^>]*>/g, ''))
}

// 数字对照前把公式折叠成一份 TeX，避免 KaTeX/MathML 的可见文本与 annotation 双计。
function htmlText(html) {
  let source = String(html)
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
  const spans = spanElements(source)
  for (let i = spans.length - 1; i >= 0; i--) {
    const span = spans[i]
    if (span.attrs['data-latex'] !== undefined) {
      source = source.slice(0, span.start) + ' ' + span.attrs['data-latex'] + ' ' + source.slice(span.end)
    }
  }
  source = source.replace(/<math\b[^>]*>([\s\S]*?)<\/math>/gi, (_whole, inner) => ' ' + (annotationText(inner) ?? stripHtml(inner)) + ' ')
  return stripHtml(source)
}

function plainNodeText(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > VERIFY_LIMITS.maxDepth) return ''
  if (node.type === 'text') return typeof node.text === 'string' ? node.text : ''
  if (node.type === 'math') {
    const latex = node.attrs?.latex ?? node.attrs?.['data-latex']
    return typeof latex === 'string' ? latex : ''
  }
  if (node.type === 'image') return typeof node.attrs?.alt === 'string' ? node.attrs.alt : ''
  if (node.type === 'xref') return '' // label 是编号缓存，不是独立正文
  if (node.type === 'hard_break') return '\n'
  const children = Array.isArray(node.content) ? node.content.map(child => plainNodeText(child, depth + 1)).join('') : ''
  return children + (BLOCKS.has(node.type) ? '\n' : '')
}

function sourceText(original) {
  if (original == null) return null
  if (typeof original === 'string') return /<[a-z][\s\S]*>/i.test(original) ? htmlText(original) : original
  if (Array.isArray(original)) return original.map(item => sourceText(item) ?? '').join('\n')
  if (typeof original !== 'object') throw TypeError('original 仅支持 WenDoc、正文 body、HTML/文本或 sources 数组')
  if (original.type === 'doc') return plainNodeText(original)
  if (original.body?.type === 'doc') return plainNodeText(original.body)
  if (original.doc) return sourceText(original.doc)
  if (original.original) return sourceText(original.original)
  if (typeof original.html === 'string' && original.html.trim()) return htmlText(original.html)
  if (typeof original.text === 'string') return original.text
  if (Array.isArray(original.sources)) return sourceText(original.sources)
  throw TypeError('original 缺少可识别的 WenDoc body、html 或 text')
}

function originalHtml(original, out = []) {
  if (original == null) return out
  if (typeof original === 'string') { if (/<[a-z][\s\S]*>/i.test(original)) out.push(original); return out }
  if (Array.isArray(original)) { for (const item of original) originalHtml(item, out); return out }
  if (typeof original !== 'object') return out
  if (typeof original.html === 'string') out.push(original.html)
  if (Array.isArray(original.sources)) originalHtml(original.sources, out)
  // original.doc/original.original 是路由/调用方包装；完整 WenDoc 的 sources 也用于公式契约检查。
  if (original.doc) originalHtml(original.doc, out)
  if (original.original) originalHtml(original.original, out)
  return out
}

function numberTokens(text) {
  const normalized = String(text).normalize('NFKC').replaceAll('−', '-').replace(/\{\s*,\s*\}/g, ',')
  const re = /(?<![\p{L}\p{N}_])[-+]?(?:(?:\d{1,3}(?:,\d{3})+)|\d+)(?:\.\d+)*(?:e[-+]?\d+)?%?/giu
  const out = []
  let match
  while ((match = re.exec(normalized))) {
    const raw = match[0]
    out.push({raw, key: raw.replaceAll(',', '').replace(/^\+/, ''), context: clip(normalized.slice(Math.max(0, match.index - 36), match.index + raw.length + 36).replace(/\s+/g, ' '), 100)})
  }
  return out
}

function imageSignature(kind, bytes) {
  if (kind === 'png') return [137, 80, 78, 71, 13, 10, 26, 10].every((value, i) => bytes[i] === value)
  if (kind === 'jpeg') return [255, 216, 255].every((value, i) => bytes[i] === value)
  return bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP'
}

export function verifyDocument(doc, {original} = {}) {
  const errors = [], warnings = []
  const metrics = {
    nodes: 0, textNodes: 0, textChars: 0,
    math: 0, invalidMath: 0, mathTextMismatches: 0, originalMath: 0, skippedRenderedMath: 0,
    originalProvided: original !== undefined && original !== null,
    originalNumberTokens: 0, currentNumberTokens: 0, preservedNumberTokens: 0, missingNumbers: 0,
    tables: 0, tableRows: 0, tableCells: 0, tableConflicts: 0,
    headings: 0, headingJumps: 0,
    targets: 0, xrefs: 0, duplicateIds: 0, missingXrefs: 0, staleCaches: 0,
    images: 0, imageBytes: 0, invalidImages: 0,
    placeholders: 0, demoRisks: 0, emptyHeadings: 0,
  }
  const add = (severity, rule, code, path, message, action, details = {}) => {
    const issue = {code, rule, severity, path, message, action, ...details}
    ;(severity === 'error' ? errors : warnings).push(issue)
  }
  const fail = (...args) => add('error', ...args)
  const warn = (...args) => add('warning', ...args)
  const finish = () => {
    const checks = {}
    for (const rule of RULES) {
      const errorCount = errors.filter(issue => issue.rule === rule).length
      const warningCount = warnings.filter(issue => issue.rule === rule).length
      checks[rule] = {status: errorCount ? 'fail' : warningCount ? 'warn' : 'pass', errors: errorCount, warnings: warningCount}
    }
    if (!metrics.originalProvided && !checks.numbers.errors && !checks.numbers.warnings) {
      checks.numbers.status = 'skip'
      checks.numbers.reason = '未提供 original，未执行跨版本/导出前数字对照'
    }
    const score = errors.some(issue => issue.code === 'DOCUMENT_INVALID') ? 0 :
      Math.max(0, 100 - Math.min(80, errors.length * 10) - Math.min(20, warnings.length * 2))
    return {score, errors, warnings, checks, metrics}
  }

  const root = doc?.type === 'doc' ? doc : doc?.body
  if (!root || root.type !== 'doc' || !Array.isArray(root.content)) {
    fail('structure', 'DOCUMENT_INVALID', '/body', '输入不是有效 WenDoc：需要 body.type="doc" 且 content 为数组。',
      '传入完整 WenDoc 或正文 doc 节点；不要传入 HTML 字符串作为 doc。')
    return finish()
  }
  const rootPath = doc?.type === 'doc' ? '' : '/body'
  if (doc?.type !== 'doc') {
    if (doc.format !== 1) fail('structure', 'DOCUMENT_FORMAT', '/format', 'WenDoc format 必须为 1。', '按 WenDoc IR v1 提供文档信封。', {actual: doc.format})
    if (typeof doc.title !== 'string' || !doc.title.trim()) fail('structure', 'DOCUMENT_TITLE_EMPTY', '/title', '文稿标题为空或类型无效。', '填写非空文稿标题。')
    if (typeof doc.notes !== 'string') fail('structure', 'DOCUMENT_NOTES_INVALID', '/notes', 'notes 必须为字符串。', '将阅读笔记序列化为纯文本字符串。')
  }

  const headings = [], targets = new Map(), xrefs = []
  let equationNumber = 0, figureNumber = 0, stopped = false, depthReported = false
  const registerTarget = (id, kind, number, label, path) => {
    if (id == null) return
    if (typeof id !== 'string' || !WC_ID_RE.test(id)) {
      fail('xrefs', 'XREF_ID_INVALID', pointer(path, 'attrs/id'), '引用目标 id 不符合 w+32 位小写十六进制契约。',
        '通过编辑器重新分配稳定 id，并同步更新 xref target。', {actual: clip(id)})
      if (typeof id !== 'string' || !id) return
    }
    const target = {id, kind, number, label, path}
    if (!targets.has(id)) targets.set(id, [])
    targets.get(id).push(target)
  }

  const verifyMath = (node, path) => {
    metrics.math++
    const attrs = node.attrs ?? {}
    if (attrs.display === true) {
      const number = ++equationNumber
      registerTarget(attrs.id, 'eq', number, '式 (' + number + ')', path)
      if (attrs.number != null && attrs.number !== number) {
        metrics.staleCaches++
        warn('xrefs', 'NUMBER_CACHE_STALE', pointer(path, 'attrs/number'), '块级公式的缓存编号与文档顺序不一致；导出时会重算。',
          '在编辑器中触发编号刷新，保存新的缓存值。', {expected: number, actual: attrs.number})
      }
    }
    const latex = attrs.latex ?? attrs['data-latex']
    if (attrs.latex !== undefined && attrs['data-latex'] !== undefined && attrs.latex !== attrs['data-latex']) {
      fail('math', 'MATH_SOURCE_CONFLICT', path, '公式 attrs.latex 与 attrs.data-latex 同时存在但内容不同。',
        '保留唯一权威 TeX 源，重新渲染公式。', {expected: clip(attrs['data-latex']), actual: clip(attrs.latex)})
    }
    if (typeof latex !== 'string' || !latex.trim()) {
      metrics.invalidMath++
      fail('math', 'MATH_TEX_MISSING', pointer(path, 'attrs/latex'), '公式缺少非空 TeX 源。', '补齐 TeX 源；若无法恢复，显式保留原文并记录转换损失。')
      return
    }
    if (latex.length > VERIFY_LIMITS.maxTexChars) {
      metrics.invalidMath++
      fail('math', 'MATH_TEX_TOO_LARGE', pointer(path, 'attrs/latex'), '单条 TeX 超过验证上限。', '拆分过长公式后再验证。', {actual: latex.length, limit: VERIFY_LIMITS.maxTexChars})
      return
    }
    const options = {trust: false, maxExpand: 300, maxSize: 20, displayMode: attrs.display === true,
      output: 'htmlAndMathml', throwOnError: true, strict: 'ignore'}
    let rendered = false, lastError = ''
    try { katex.renderToString(latex, options); rendered = true } catch (error) {
      lastError = error?.message ?? String(error)
      if (attrs.display !== true && DISPLAY_RETRY.test(latex)) {
        try { katex.renderToString(latex, {...options, displayMode: true}); rendered = true } catch (retryError) { lastError = retryError?.message ?? String(retryError) }
      }
    }
    if (!rendered) {
      metrics.invalidMath++
      fail('math', 'MATH_INVALID', pointer(path, 'attrs/latex'), 'TeX 无法由 KaTeX 安全渲染：' + clip(lastError, 220),
        '修正 TeX 语法或改用受支持命令；不要把源码回退当作验证通过。', {actual: clip(latex)})
    }
    const displayText = attrs.displayText ?? attrs.text ?? node.displayText ?? node.text
    if (typeof displayText === 'string' && displayText.trim() && displayText.trim() !== latex.trim()) {
      metrics.mathTextMismatches++
      fail('math', 'MATH_TEXT_MISMATCH', path, '公式 TeX 源与展示文本不一致。',
        '以权威 TeX 重新渲染，或修正 TeX 以匹配原展示文本；不要静默覆盖任一版本。',
        {expected: clip(latex), actual: clip(displayText)})
    }
  }

  const verifyImage = (node, path) => {
    metrics.images++
    const src = node.attrs?.src
    const imagePath = pointer(path, 'attrs/src')
    const invalid = (code, message, action, details = {}) => {
      metrics.invalidImages++
      fail('resources', code, imagePath, message, action, details)
    }
    if (typeof src !== 'string' || !src) {
      invalid('IMAGE_SRC_MISSING', '图片缺少 data URL。', '重新嵌入 PNG/JPEG/WebP 图片，或保留显式缺失占位与说明。')
      return
    }
    const match = /^data:image\/(png|jpeg|webp);base64,([a-zA-Z0-9+/]+={0,2})$/.exec(src)
    if (!match) {
      invalid('IMAGE_SRC_UNSUPPORTED', '图片不是受支持的严格 Base64 data:image/png、jpeg 或 webp URL。',
        '重新嵌入本地图片；外部 URL、非图片 data URL 与非 Base64 编码均不接受。', {actual: clip(src, 100)})
      return
    }
    if (src.length > VERIFY_LIMITS.maxImageUrlChars) {
      invalid('IMAGE_URL_TOO_LARGE', '图片 data URL 超过导出器长度上限。', '压缩图片或拆章后重试。', {actual: src.length, limit: VERIFY_LIMITS.maxImageUrlChars})
      return
    }
    const payload = match[2]
    if (payload.length % 4 !== 0) {
      invalid('IMAGE_BASE64_INVALID', '图片 Base64 长度不是 4 的倍数。', '重新编码图片，不要手工截断 data URL。')
      return
    }
    const bytes = Buffer.from(payload, 'base64')
    metrics.imageBytes += bytes.length
    if (!bytes.length) {
      invalid('IMAGE_EMPTY', '图片 Base64 解码后为空。', '重新嵌入包含实际像素数据的图片。')
      return
    }
    if (bytes.length > VERIFY_LIMITS.maxImageBytes) {
      invalid('IMAGE_TOO_LARGE', '单张图片超过 3,000,000 字节上限。', '压缩图片以满足导出限制。', {actual: bytes.length, limit: VERIFY_LIMITS.maxImageBytes})
      return
    }
    if (!imageSignature(match[1], bytes)) {
      invalid('IMAGE_SIGNATURE_MISMATCH', '图片字节签名与声明的 MIME 类型不符或文件已损坏。',
        '重新导出/嵌入真实图片；仅修改 MIME 前缀不能修复内容。', {expected: 'image/' + match[1]})
      return
    }
    if (match[1] === 'webp') {
      warn('resources', 'IMAGE_WEBP_EXPORT_LIMIT', imagePath, 'WebP 在 WenDoc/HTML 中可用，但多种出版格式会按既有 losses 降级为占位。',
        '交付 DOCX/EPUB/ODT/RTF 前转换为 PNG/JPEG，并核对导出 losses。')
    }
    const width = node.attrs?.width, height = node.attrs?.height
    if (width !== undefined || height !== undefined) {
      const w = Number(width), h = Number(height)
      if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0 || w * h > 40000000) {
        invalid('IMAGE_DIMENSIONS_INVALID', '图片声明尺寸无效或像素总量超过 40,000,000。', '使用真实自然尺寸，或压缩/重采样图片。', {actual: {width, height}})
      }
    }
  }

  const verifyTable = (node, path) => {
    metrics.tables++
    const rows = Array.isArray(node.content) ? node.content : []
    if (!rows.length) fail('tables', 'TABLE_EMPTY', path, '表格没有任何行。', '删除空表格或补齐表头与数据行。')
    const occupied = new Map()
    rows.forEach((row, y) => {
      const rowPath = pointer(pointer(path, 'content'), y)
      if (row?.type !== 'table_row') {
        fail('tables', 'TABLE_ROW_INVALID', rowPath, 'table 的直接子节点不是 table_row。', '按 WenDoc table/table_row/table_cell 结构重建该表格。')
        return
      }
      metrics.tableRows++
      const cells = Array.isArray(row.content) ? row.content : []
      if (!cells.length) fail('tables', 'TABLE_ROW_EMPTY', rowPath, '表格行没有单元格。', '删除空行或补齐单元格。')
      let x = 0
      cells.forEach((cell, cellIndex) => {
        const cellPath = pointer(pointer(rowPath, 'content'), cellIndex)
        if (cell?.type !== 'table_cell' && cell?.type !== 'table_header') {
          fail('tables', 'TABLE_CELL_INVALID', cellPath, 'table_row 的子节点不是 table_cell/table_header。', '把单元格包装为合法 WenDoc 节点。')
          return
        }
        metrics.tableCells++
        while (occupied.has(y + ':' + x)) x++
        const rawColspan = cell.attrs?.colspan ?? 1, rawRowspan = cell.attrs?.rowspan ?? 1
        const colspan = Number(rawColspan), rowspan = Number(rawRowspan)
        const validSpan = value => Number.isInteger(value) && value >= 1 && value <= 99
        if (typeof rawColspan !== 'number' || !validSpan(colspan) || typeof rawRowspan !== 'number' || !validSpan(rowspan)) {
          fail('tables', 'TABLE_SPAN_INVALID', pointer(cellPath, 'attrs'), 'rowspan/colspan 必须是 1–99 的整数数值。',
            '修正跨度属性后重新验证网格。', {actual: {rowspan: rawRowspan, colspan: rawColspan}})
        }
        const cs = validSpan(colspan) ? colspan : 1, rs = validSpan(rowspan) ? rowspan : 1
        let conflict = null
        for (let yy = y; yy < Math.min(rows.length, y + rs) && !conflict; yy++) {
          for (let xx = x; xx < x + cs; xx++) {
            const other = occupied.get(yy + ':' + xx)
            if (other) { conflict = {row: yy, column: xx, origin: other}; break }
          }
        }
        if (conflict) {
          metrics.tableConflicts++
          fail('tables', 'TABLE_SPAN_OVERLAP', cellPath, '单元格合并区域与已有 rowspan/colspan 占用冲突。',
            '调整该单元格或冲突来源的跨度，确保同一网格坐标只由一个单元格覆盖。',
            {row: y, column: x, rowspan: rs, colspan: cs, conflict})
        } else {
          for (let yy = y; yy < Math.min(rows.length, y + rs); yy++) {
            for (let xx = x; xx < x + cs; xx++) occupied.set(yy + ':' + xx, {row: y, column: x, path: cellPath})
          }
        }
        if (y + rs > rows.length) {
          metrics.tableConflicts++
          fail('tables', 'TABLE_ROWSPAN_OVERFLOW', cellPath, 'rowspan 跨出表格最后一行。',
            '缩短 rowspan 或补齐被合并的数据行。', {row: y, rowspan: rs, tableRows: rows.length})
        }
        x += cs
      })
    })
  }

  const walk = (node, path, depth) => {
    if (stopped) return
    if (depth > VERIFY_LIMITS.maxDepth) {
      if (!depthReported) {
        depthReported = true
        fail('structure', 'DOCUMENT_TOO_DEEP', path, '文档嵌套超过 512 层。', '拆分过深容器后重新验证。')
      }
      stopped = true
      return
    }
    if (!node || typeof node !== 'object' || Array.isArray(node) || typeof node.type !== 'string' || !node.type) {
      fail('structure', 'NODE_INVALID', path, '节点必须是带非空 type 的对象。', '按 WenDoc IR 修复该节点。')
      return
    }
    metrics.nodes++
    if (metrics.nodes > VERIFY_LIMITS.maxNodes) {
      fail('structure', 'DOCUMENT_TOO_LARGE', path, '文档节点超过 50,000 上限。', '拆分文档后重新验证。')
      stopped = true
      return
    }
    if (node.content !== undefined && !Array.isArray(node.content)) {
      fail('structure', 'NODE_CONTENT_INVALID', pointer(path, 'content'), '节点 content 存在但不是数组。', '将子节点放入 content 数组。')
    }
    if (node.type === 'text') {
      metrics.textNodes++
      if (typeof node.text !== 'string') {
        fail('structure', 'TEXT_INVALID', pointer(path, 'text'), 'text 节点的 text 必须为字符串。', '修复文本节点类型。')
      } else {
        metrics.textChars += node.text.replace(/\s/g, '').length
        if (PLACEHOLDER_RE.some(re => re.test(node.text))) {
          metrics.placeholders++
          warn('content', 'PLACEHOLDER_PRESENT', pointer(path, 'text'), '正文仍含占位符、TODO 或导入降级占位。',
            '交付前替换为真实内容；若为有意保留的降级占位，须在交付说明中披露。', {actual: clip(node.text)})
        }
        if (DEMO_RE.some(re => re.test(node.text))) {
          metrics.demoRisks++
          warn('content', 'DEMO_DATA_RISK', pointer(path, 'text'), '正文含演示/示例数据泄漏风险标记。',
            '确认这些示例是否允许交付；用已核验真实数据替换，或明确标注示例性质。', {actual: clip(node.text)})
        }
      }
    } else if (node.type === 'math') verifyMath(node, path)
    else if (node.type === 'image') verifyImage(node, path)
    else if (node.type === 'table') verifyTable(node, path)
    else if (node.type === 'heading') {
      const level = node.attrs?.level
      headings.push({node, path, level})
      registerTarget(node.attrs?.id, 'head', 0, plainNodeText(node).trim() || '无标题', path)
    } else if (node.type === 'figure') {
      const number = ++figureNumber
      registerTarget(node.attrs?.id, 'fig', number, '图 ' + number, path)
      if (node.attrs?.number != null && node.attrs.number !== number) {
        metrics.staleCaches++
        warn('xrefs', 'NUMBER_CACHE_STALE', pointer(path, 'attrs/number'), '插图缓存编号与文档顺序不一致；导出时会重算。',
          '在编辑器中刷新自动编号。', {expected: number, actual: node.attrs.number})
      }
    } else if (node.type === 'xref') xrefs.push({node, path})

    if (Array.isArray(node.content)) node.content.forEach((child, index) => walk(child, pointer(pointer(path, 'content'), index), depth + 1))
  }
  root.content.forEach((node, index) => walk(node, pointer(pointer(rootPath, 'content'), index), 0))

  let previousHeading = null
  for (const item of headings) {
    metrics.headings++
    if (!Number.isInteger(item.level) || item.level < 1 || item.level > 6) {
      fail('headings', 'HEADING_LEVEL_INVALID', pointer(item.path, 'attrs/level'), '标题 level 必须为 1–6 的整数。', '设置合法标题层级。', {actual: item.level})
    } else {
      if (previousHeading && item.level > previousHeading.level + 1) {
        metrics.headingJumps++
        warn('headings', 'HEADING_LEVEL_SKIP', item.path, `标题层级从 H${previousHeading.level} 跳到 H${item.level}。`,
          '补齐中间层级或调整当前标题；纯视觉字号不属于此检查。', {expected: previousHeading.level + 1, actual: item.level})
      }
      previousHeading = item
    }
    if (!plainNodeText(item.node).trim()) {
      metrics.emptyHeadings++
      warn('content', 'EMPTY_HEADING', item.path, '标题没有文本内容。', '填写标题或删除空标题。')
    }
  }

  for (const [id, list] of targets) {
    if (list.length > 1) {
      metrics.duplicateIds++
      fail('xrefs', 'XREF_DUPLICATE_ID', list[1].path, `稳定 id "${id}" 被 ${list.length} 个引用目标重复使用。`,
        '为重复目标分配新的稳定 id，并把相应 xref target 指向正确目标。',
        {id, targets: list.map(item => ({kind: item.kind, path: item.path}))})
    }
  }
  for (const {node, path} of xrefs) {
    metrics.xrefs++
    const targetId = node.attrs?.target
    if (typeof targetId !== 'string' || !targetId || !targets.has(targetId)) {
      metrics.missingXrefs++
      fail('xrefs', 'XREF_TARGET_MISSING', pointer(path, 'attrs/target'), '交叉引用指向不存在或为空的 id。',
        '重新选择现存公式、插图或标题目标；不要以 ?? 作为通过验证的文本。', {actual: clip(targetId)})
      continue
    }
    const target = targets.get(targetId)[0]
    if (node.attrs?.label != null && node.attrs.label !== target.label) {
      metrics.staleCaches++
      warn('xrefs', 'XREF_LABEL_STALE', pointer(path, 'attrs/label'), 'xref 的 label 缓存与目标当前编号/标题不一致；目标本身有效。',
        '刷新编号与引用缓存；出版器会在导出时权威重算。', {expected: target.label, actual: node.attrs.label})
    }
  }
  metrics.targets = [...targets.values()].reduce((sum, list) => sum + list.length, 0)

  if (metrics.images > VERIFY_LIMITS.maxImages) {
    fail('resources', 'IMAGE_COUNT_TOO_LARGE', '/body', '图片数量超过导出器 1000 张上限。', '拆章交付或减少图片数量。', {actual: metrics.images, limit: VERIFY_LIMITS.maxImages})
  }
  if (metrics.imageBytes > VERIFY_LIMITS.maxTotalImageBytes) {
    fail('resources', 'IMAGE_TOTAL_TOO_LARGE', '/body', '图片解码总量超过导出器 64,000,000 字节上限。', '压缩图片或拆章交付。', {actual: metrics.imageBytes, limit: VERIFY_LIMITS.maxTotalImageBytes})
  }
  if (!metrics.textChars && !metrics.math && !metrics.images) {
    fail('content', 'EMPTY_DOCUMENT', rootPath || '/body', '文档没有可交付的正文、公式或图片。', '补充真实内容；空段落和空表格不算有效正文。')
  }

  if (metrics.originalProvided) {
    const before = numberTokens(sourceText(original))
    const after = numberTokens(plainNodeText(root))
    metrics.originalNumberTokens = before.length
    metrics.currentNumberTokens = after.length
    const remaining = new Map()
    for (const token of after) remaining.set(token.key, (remaining.get(token.key) ?? 0) + 1)
    const missing = []
    const seen = new Map()
    for (const token of before) {
      const available = remaining.get(token.key) ?? 0
      if (available > 0) {
        remaining.set(token.key, available - 1)
        metrics.preservedNumberTokens++
      } else {
        metrics.missingNumbers++
        if (!seen.has(token.key)) seen.set(token.key, {...token, count: 0})
        seen.get(token.key).count++
      }
    }
    for (const token of seen.values()) missing.push(token)
    for (const token of missing.slice(0, 50)) {
      fail('numbers', 'NUMBER_MISSING', '/body', `原始数字 "${token.raw}" 在编辑/导出结果中缺失 ${token.count} 次。`,
        '恢复原始数字及其单位/上下文；若这是有意改写，更新 original 基线并人工确认数值。',
        {expected: token.raw, normalized: token.key, missing: token.count, context: token.context})
    }
    if (missing.length > 50) {
      fail('numbers', 'NUMBER_MISSING_MORE', '/body', `另有 ${missing.length - 50} 种原始数字缺失。`, '按完整 token 对照逐项复核。')
    }
    const htmlSources = originalHtml(original)
    htmlSources.forEach((html, htmlIndex) => {
      for (const span of spanElements(html)) {
        const latex = span.attrs['data-latex']
        if (latex === undefined) continue
        metrics.originalMath++
        const path = '/original/html/' + htmlIndex
        const annotation = annotationText(span.inner)
        if (annotation !== null) {
          if (annotation.trim() !== latex.trim()) {
            metrics.mathTextMismatches++
            fail('math', 'MATH_TEXT_MISMATCH', path, 'data-latex 与 KaTeX MathML annotation 中的 TeX 不一致。',
              '以同一权威 TeX 重新生成展示层和 data-latex。', {expected: clip(latex), actual: clip(annotation)})
          }
        } else if (/<math\b|\bkatex(?:\s|["'])/i.test(span.inner)) metrics.skippedRenderedMath++
        else {
          const display = stripHtml(span.inner).trim()
          if (display && display !== latex.trim()) {
            metrics.mathTextMismatches++
            fail('math', 'MATH_TEXT_MISMATCH', path, '原始 HTML 的 data-latex 与展示文本不一致。',
              '核对两个版本并保留权威内容；不要静默用其中一个覆盖另一个。',
              {expected: clip(latex), actual: clip(display)})
          }
        }
      }
    })
  }
  return finish()
}
