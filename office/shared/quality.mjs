// office/shared/quality.mjs — 共享质量告警规则（唯一实现）。
// 所有入口（Word/WPS 插件、官网在线工具、发送到文枢前检查）共用同一规则集；
// 规则只读取 WenDoc body / 告警文本，不修改内容。级别：error（应阻止发送）/ warn（提示复核）。
export const QUALITY_RULES_VERSION = 1

const walk = (node, fn) => { fn(node); for (const c of node.content || []) walk(c, fn) }
const textOf = node => {
  let s = ''
  walk(node, n => { if (n.type === 'text') s += n.text || ''; if (n.type === 'math') s += n.attrs?.latex || '' })
  return s
}

// checkQuality({body, warnings, title}) → {issues:[{rule,level,message}], ok}
// ok=false 当且仅当存在 error 级问题。warn 不阻止，但必须在 UI 呈现。
export function checkQuality({body, warnings = [], title = ''} = {}) {
  const issues = []
  const add = (rule, level, message) => issues.push({rule, level, message})
  if (!body || body.type !== 'doc' || !Array.isArray(body.content)) {
    add('doc.shape', 'error', '文档结构无效（需要 WenDoc body type:doc）')
    return {issues, ok: false}
  }
  if (!body.content.length) add('doc.empty', 'error', '文档为空，没有可保存内容')
  if (!String(title).trim()) add('doc.title', 'warn', '文档缺少标题，将使用「未命名文稿」')

  let chars = 0, math = 0, tables = 0, emptyCells = 0, cells = 0, headings = 0, mathFail = 0
  const latexSeen = new Map()
  walk(body, n => {
    if (n.type === 'text') chars += (n.text || '').replace(/\s/g, '').length
    if (n.type === 'heading') headings++
    if (n.type === 'math') {
      math++
      const tex = String(n.attrs?.latex ?? '')
      if (!tex.trim()) { mathFail++; add('math.empty', 'warn', '存在空公式（无 TeX 源码）') }
      else {
        // 括号配平粗检：仅统计未转义的 { }，避免对 \{ \} 误报。
        const clean = tex.replace(/\\[{}]/g, '')
        const open = (clean.match(/{/g) || []).length, close = (clean.match(/}/g) || []).length
        if (open !== close) { mathFail++; add('math.braces', 'warn', '公式括号不配平：' + tex.slice(0, 60)) }
        if (/\\begin\{(\w+)\}[\s\S]*$/.test(tex) && !new RegExp('\\\\end\\{' + /\\begin\{(\w+)\}/.exec(tex)[1] + '\\}').test(tex)) {
          mathFail++; add('math.env', 'warn', '公式环境未闭合：' + tex.slice(0, 60))
        }
        latexSeen.set(tex, (latexSeen.get(tex) || 0) + 1)
      }
    }
    if (n.type === 'table') {
      tables++
      const rows = (n.content || []).filter(r => r.type === 'table_row')
      const widths = rows.map(r => (r.content || []).reduce((s, c) => s + (c.attrs?.colspan || 1), 0))
      if (widths.length && new Set(widths).size > 1) add('table.width', 'warn', '表格各行宽度不一致（合并单元格已展开仍不齐），请复核')
      for (const r of rows) for (const c of r.content || []) {
        cells++
        if (!textOf(c).trim()) emptyCells++
      }
    }
    if (n.type === 'code_block' && !(n.content || []).length) add('code.empty', 'warn', '存在空代码块')
  })
  if (!chars && !math && !tables) add('doc.nocontent', 'error', '文档没有文字、公式或表格')
  if (chars > 0 && chars < 20) add('doc.short', 'warn', '正文不足 20 字，可能只粘贴了片段')
  if (cells && emptyCells / cells > 0.5) add('table.manyempty', 'warn', '表格超过一半单元格为空，可能粘贴错列')
  for (const [tex, n] of latexSeen) if (n >= 3) add('math.repeat', 'warn', '同一公式重复 ' + n + ' 次：' + tex.slice(0, 40))
  if (!headings && chars > 800) add('doc.noheading', 'warn', '长文没有任何标题，建议补充结构')

  // 摄取/导出管线告警透传：含「未嵌入/丢失/拒绝/回退/源码」等关键词的提示必须呈现。
  for (const w of warnings) {
    const s = String(w)
    if (/拒绝|异常|无法|失败/.test(s)) add('pipeline.reject', 'error', s)
    else if (/丢失|未嵌入|回退|保留 LaTeX|占位|简化|移除|不同/.test(s)) add('pipeline.loss', 'warn', s)
  }
  return {issues, ok: !issues.some(i => i.level === 'error')}
}

// formatIssues：UI 呈现用文本（级别 + 规则 + 说明）。
export function formatIssues(issues) {
  return issues.map(i => (i.level === 'error' ? '⛔ ' : '⚠ ') + '[' + i.rule + '] ' + i.message).join('\n')
}