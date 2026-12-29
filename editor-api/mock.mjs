// editor-api/mock.mjs — WenCore Editor API v1.0 runnable mock adapter.
// Kernel-independent: operates purely on WenDoc IR JSON. Lets WorkBuddy develop
// the six pages against a stable API before final kernel selection. Real kernels
// (ProseMirror / Canvas / Univer) implement the same contract via separate adapters.
// NO kernel-specific structures leak here; the document model is WenDoc IR only.

export const API_VERSION = '1.0.0'

export const CAPABILITIES = {
  math: true, tables: true, images: true, lists: true, blockquote: true, code: true,
  undoRedo: true, selection: true, drag: true, annotations: false, pagination: false,
  crossRef: true, numbering: true, focusMode: true,
}

const uid = () => 'w' + Array.from({length: 32}, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('')
const text = (t, marks = []) => ({type: 'text', text: t, ...(marks.length ? {marks} : {})})
const para = (children = []) => ({type: 'paragraph', content: children})
const emptyDoc = () => ({format: 1, id: uid(), rev: 0, title: '未命名文稿', notes: '', body: {type: 'doc', content: [para([text('')])]}, sources: [], loss: ''})

export function createMockEditor(initial) {
  let doc = initial ? structuredClone(initial) : emptyDoc()
  let cursor = {block: 0, offset: 0}     // block index in body.content, text offset
  let selection = null                    // {anchor:{block,offset}, head:{block,offset}} | null
  const undoStack = [], redoStack = []
  const listeners = new Map()
  let suspended = false

  const emit = (ev, payload) => { for (const fn of listeners.get(ev) || []) fn(payload) }
  const snapshot = () => structuredClone(doc)
  const pushHistory = () => { undoStack.push(snapshot()); if (undoStack.length > 200) undoStack.shift(); redoStack.length = 0 }
  const mutate = (fn, ev = 'change') => { pushHistory(); fn(); doc.rev++; emit(ev, {doc: snapshot()}); emit('change', {doc: snapshot()}) }

  const blocks = () => doc.body.content
  const clampBlock = i => Math.max(0, Math.min(blocks().length - 1, i))

  function insertText(t) {
    mutate(() => {
      const b = blocks()[clampBlock(cursor.block)]
      if (!b.content) b.content = []
      // append to last text node or create
      const last = b.content[b.content.length - 1]
      if (last && last.type === 'text') last.text += t
      else b.content.push(text(t))
      cursor.offset += t.length
    }, 'input')
  }
  function insertNode(node) {
    mutate(() => { blocks().splice(cursor.block + 1, 0, structuredClone(node)); cursor.block++ })
  }
  function insertMath(latex, display = false) {
    mutate(() => {
      const b = blocks()[clampBlock(cursor.block)]
      if (!b.content) b.content = []
      b.content.push({type: 'math', attrs: {latex, display, id: uid()}})
    })
  }
  function insertImage(src, alt = '') { insertNode(para([{type: 'image', attrs: {src, alt, id: uid()}}])) }
  function insertTable(rows = 3, cols = 3) {
    const cell = () => ({type: 'table_cell', attrs: {colspan: 1, rowspan: 1}, content: [para([text('')])]})
    const row = () => ({type: 'table_row', content: Array.from({length: cols}, cell)})
    insertNode({type: 'table', content: Array.from({length: rows}, row)})
  }
  function setHeading(level) {
    mutate(() => { const b = blocks()[clampBlock(cursor.block)]; blocks()[cursor.block] = {type: 'heading', attrs: {level}, content: b.content || [text('')]} })
  }
  function applyMark(mark, on = true) {
    mutate(() => {
      const b = blocks()[clampBlock(cursor.block)]
      for (const n of b.content || []) if (n.type === 'text') {
        const marks = (n.marks || []).filter(m => m.type !== mark)
        if (on) marks.push({type: mark})
        n.marks = marks
      }
    })
  }
  function moveBlock(from, to) {
    mutate(() => { const arr = blocks(); if (from < 0 || from >= arr.length) return; const [it] = arr.splice(from, 1); arr.splice(Math.max(0, Math.min(arr.length, to)), 0, it) }, 'reorder')
  }
  function deleteBlock(i) { mutate(() => { blocks().splice(i, 1); if (!blocks().length) blocks().push(para([text('')])) }) }
  function setTitle(t) { mutate(() => { doc.title = t }, 'meta') }
  function setNotes(t) { mutate(() => { doc.notes = t }, 'meta') }

  function undo() { if (!undoStack.length) return false; redoStack.push(snapshot()); doc = undoStack.pop(); emit('change', {doc: snapshot()}); emit('history', {canUndo: undoStack.length > 0, canRedo: true}); return true }
  function redo() { if (!redoStack.length) return false; undoStack.push(snapshot()); doc = redoStack.pop(); emit('change', {doc: snapshot()}); emit('history', {canUndo: true, canRedo: redoStack.length > 0}); return true }

  function getSelection() { return selection ? structuredClone(selection) : {anchor: {...cursor}, head: {...cursor}} }
  function setSelection(sel) { selection = structuredClone(sel); cursor = {...sel.head}; emit('selection', {selection: getSelection()}) }
  function setCursor(block, offset = 0) { cursor = {block: clampBlock(block), offset}; selection = null; emit('selection', {selection: getSelection()}) }

  function loadDocument(d) { doc = structuredClone(d); undoStack.length = 0; redoStack.length = 0; cursor = {block: 0, offset: 0}; selection = null; emit('load', {doc: snapshot()}); emit('change', {doc: snapshot()}) }

  const api = {
    apiVersion: API_VERSION,
    capabilities: () => ({...CAPABILITIES}),
    getDocument: () => snapshot(),
    loadDocument,
    insertText, insertNode, insertMath, insertImage, insertTable, setHeading, applyMark,
    moveBlock, deleteBlock, setTitle, setNotes,
    undo, redo, canUndo: () => undoStack.length > 0, canRedo: () => redoStack.length > 0,
    getSelection, setSelection, getCursor: () => ({...cursor}), setCursor,
    on(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, new Set()); listeners.get(ev).add(fn); return () => listeners.get(ev)?.delete(fn) },
    // command dispatch (stable command names; kernel adapters map to native ops)
    execCommand(cmd, args = {}) {
      const map = {insertText: () => insertText(args.text), insertMath: () => insertMath(args.latex, args.display), insertImage: () => insertImage(args.src, args.alt), insertTable: () => insertTable(args.rows, args.cols), heading: () => setHeading(args.level), mark: () => applyMark(args.mark, args.on), moveBlock: () => moveBlock(args.from, args.to), deleteBlock: () => deleteBlock(args.index), title: () => setTitle(args.title), undo, redo}
      const fn = map[cmd]; if (!fn) throw Error('未知命令: ' + cmd); return fn()
    },
    destroy() { listeners.clear() },
  }
  return api
}