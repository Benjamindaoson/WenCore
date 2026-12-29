// office/shared/repair.mjs — 共享表格修复（唯一实现，DOM 侧）。
// 修复对象：AI 粘贴常见破损表格——缺列/多列、表内游离文本、非法合并跨度、空表。
// 修复一律显式告警；无法安全修复时拒绝（与 ingest 的「宁可拒绝不静默损坏」口径一致）。
// 输入输出都是 DOM 片段；修复后的表格仍须过 ingest.sanitizeHtml 才能进入 WenDoc。
export function repairTables(root, warnings = []) {
  const tables = Array.from(root.querySelectorAll('table'))
  let repaired = 0
  for (const table of tables) {
    let touched = false
    // 1) 非法合并跨度（>99 或 <1）→ 移除合并属性并告警。
    table.querySelectorAll('[rowspan],[colspan]').forEach(c => {
      for (const a of ['rowspan', 'colspan']) {
        const v = c.getAttribute(a)
        if (v !== null && !/^(?:[1-9]|[1-9]\d)$/.test(v)) {
          c.removeAttribute(a)
          warnings.push('表格合并跨度非法（' + a + '=' + v + '），已忽略合并')
          touched = true
        }
      }
    })
    // 2) 表/节/行内游离内容 → 表前段落（与 ingest 安全网同口径，但提前修复以便预览）。
    // 含 table 自身直接子节点（HTML 解析器会把表内游离文本提升到 table 层级）。
    for (const sec of [table, ...table.querySelectorAll('thead,tbody,tfoot,tr')]) {
      const ok = sec.tagName === 'TABLE' ? /^(THEAD|TBODY|TFOOT|TR|CAPTION)$/ : sec.tagName === 'TR' ? /^(TD|TH)$/ : /^TR$/
      const stray = []
      sec.childNodes.forEach(n => {
        if (n.nodeType === 1) { if (!ok.test(n.tagName)) stray.push(n) }
        else if (n.nodeType === 3 && /\S/.test(n.textContent || '')) stray.push(n)
      })
      if (!stray.length) continue
      const p = document.createElement('p')
      stray.forEach(n => p.append(n))
      table.parentNode.insertBefore(p, table)
      warnings.push('表格内游离内容已移至表前段落，请复核')
      touched = true
    }
    // 3) 行宽不齐：按最大行宽补齐空单元格（保留已有 rowspan/colspan 语义，不重排合并）。
    const rows = Array.from(table.rows)
    if (rows.length) {
      const width = Math.max(...rows.map(r => Array.from(r.cells).reduce((s, c) => s + (c.colSpan || 1), 0)))
      for (const r of rows) {
        const w = Array.from(r.cells).reduce((s, c) => s + (c.colSpan || 1), 0)
        if (w < width) {
          for (let k = w; k < width; k++) {
            const td = document.createElement('td')
            td.append(document.createElement('p')) // 空单元格含空段落，保证 PM schema 可解析
            r.append(td)
          }
          warnings.push('表格行缺 ' + (width - w) + ' 列，已补齐空单元格')
          touched = true
        }
      }
    }
    // 4) 空表（无任何单元格文本）→ 保留结构但告警。
    if (!table.textContent.trim()) warnings.push('存在空表格，请确认是否需要')
    if (touched) repaired++
  }
  return {repaired, tables: tables.length}
}