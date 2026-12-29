// Pure WPS Application host adapter: no DOM/editor/shared-conversion imports.
export function wpsHost(app) {
  if (!app || typeof app !== 'object') throw Error('需要 WPS Application 对象')
  const doc = () => {
    const d = app.ActiveDocument
    if (!d) throw Error('WPS 中没有打开的文档')
    return d
  }
  return {
    kind: 'wps',
    insertText(text) { doc().Content.InsertAfter('\r' + text) },
    getSelectionText() { const sel = app.Selection; return sel ? String(sel.Text ?? '') : '' },
    snapshot() {
      const d = doc()
      const r = {paragraphs: d.Paragraphs.Count, tables: d.Tables.Count}
      try { r.omaths = d.OMaths.Count } catch { r.omaths = 'UNAVAILABLE' }
      try { r.inlineshapes = d.InlineShapes.Count } catch { r.inlineshapes = 'UNAVAILABLE' }
      return r
    },
    editFirstCell(text) {
      const d = doc()
      if (d.Tables.Count < 1) throw Error('文档没有表格')
      d.Tables.Item(1).Cell(1, 1).Range.InsertAfter(text)
    },
    saveAs(path) { doc().SaveAs2(path, 12) },
    open(path) { return app.Documents.Open(path, false, false) }
  }
}
