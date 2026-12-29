// editor-api/prosemirror-adapter.mjs — WenCore Editor API v1.0.0 ProseMirror 适配器。
// 浏览器专用（PM EditorView 需要 DOM）。公共面只暴露 WenDoc IR：
// PM Node/Transaction/ResolvedPos 等私有结构一律不出本模块（getDocument 返回纯 JSON）。
//
// 保真机制（fidelity ledger）：PM 节点是持久化不可变对象，未编辑子树在事务后保持
// 同一对象引用。loadDocument 时为每个构建出的 PM 节点登记「原始 WenDoc JSON」；
// getDocument 遍历 PM doc，凡引用未变的节点逐字还原原始 JSON（含空 text 节点、
// colwidth:null、未知节点/标记等 PM 无法原生表示的细节），被编辑的节点才从 PM
// toJSON 重新映射。由此历史文档 load→get 往返 body 逐字保留（deepEqual）。
import {Schema, Fragment} from 'prosemirror-model'
import {EditorState, TextSelection} from 'prosemirror-state'
import {EditorView} from 'prosemirror-view'
import {undo as pmUndo, redo as pmRedo, undoDepth, redoDepth, closeHistory} from 'prosemirror-history'
import {exampleSetup} from 'prosemirror-example-setup'
import {schema as basic} from 'prosemirror-schema-basic'
import {addListNodes} from 'prosemirror-schema-list'
import {tableNodes} from 'prosemirror-tables'

export const API_VERSION = '1.0.0'

// 能力声明（诚实口径）：PM 内核 + 本适配器 v1 实际支持集。
// drag=PM 原生选区拖拽（example-setup dropCursor）；外部拖放/批注/分页/聚焦模式未接入。
// crossRef=xref 节点可插入/持久化/渲染占位（编号解析引擎在应用层，适配器不重算）。
export const CAPABILITIES = {
  math: true, tables: true, images: true, lists: true, blockquote: true, code: true,
  undoRedo: true, selection: true, drag: true, annotations: false, pagination: false,
  crossRef: true, numbering: false, focusMode: false,
}

const uid = () => 'w' + Array.from({length: 32}, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('')
const clone = x => structuredClone(x)

// ---- WenDoc 兼容 schema（与 Harness 工程 src/app.ts 的节点名/属性对齐，独立构建）----
export function createWenSchema() {
  let nodes = addListNodes(basic.spec.nodes, 'block+', 'block')
  nodes = nodes.append(tableNodes({tableGroup: 'block', cellContent: 'block+', cellAttributes: {}}))
  const image = nodes.get('image')
  nodes = nodes.update('image', {...image, attrs: {...image.attrs, id: {default: null}}})
  const heading = nodes.get('heading')
  nodes = nodes.update('heading', {...heading, attrs: {...heading.attrs, id: {default: null}}})
  nodes = nodes.addToEnd('math', {
    group: 'inline', inline: true, atom: true,
    attrs: {latex: {}, display: {default: false}, id: {default: null}, number: {default: null}},
    parseDOM: [{tag: 'span[data-latex]', getAttrs: d => ({
      latex: d.getAttribute('data-latex'), display: d.getAttribute('data-display') === '1',
      id: d.getAttribute('data-wc-id') || null,
    })}],
    // 适配器只做内核映射；KaTeX 视觉渲染属前端表现层，此处以源码文本占位。
    toDOM: n => ['span', {'data-latex': n.attrs.latex, ...(n.attrs.display ? {'data-display': '1'} : {}), ...(n.attrs.id ? {'data-wc-id': n.attrs.id} : {})}, n.attrs.latex],
  })
  nodes = nodes.addToEnd('figure', {
    group: 'block', content: 'paragraph figcaption', defining: true,
    attrs: {id: {default: null}, number: {default: null}},
    parseDOM: [{tag: 'figure[data-wc-figure]'}], toDOM: () => ['figure', {'data-wc-figure': '1'}, 0],
  })
  nodes = nodes.addToEnd('figcaption', {
    group: 'block', content: 'inline*',
    parseDOM: [{tag: 'figcaption'}], toDOM: () => ['figcaption', 0],
  })
  nodes = nodes.addToEnd('xref', {
    group: 'inline', inline: true, atom: true,
    attrs: {target: {}, label: {default: null}},
    parseDOM: [{tag: 'span[data-wc-xref]', getAttrs: d => ({target: d.getAttribute('data-target') || '', label: d.textContent || null})}],
    toDOM: n => ['span', {'data-wc-xref': '1', 'data-target': n.attrs.target}, typeof n.attrs.label === 'string' && n.attrs.label ? n.attrs.label : '??'],
  })
  // 未知节点兜底：原样保存 WenDoc JSON，往返不丢（渲染为占位文本）。
  nodes = nodes.addToEnd('wen_raw_block', {
    group: 'block', atom: true, attrs: {json: {}},
    parseDOM: [{tag: 'div[data-wen-raw-block]', getAttrs: d => ({json: d.getAttribute('data-json') || '{}'})}],
    toDOM: n => ['div', {'data-wen-raw-block': '1', 'data-json': n.attrs.json}, n.attrs.json],
  })
  nodes = nodes.addToEnd('wen_raw_inline', {
    group: 'inline', inline: true, atom: true, attrs: {json: {}},
    parseDOM: [{tag: 'span[data-wen-raw-inline]', getAttrs: d => ({json: d.getAttribute('data-json') || '{}'})}],
    toDOM: n => ['span', {'data-wen-raw-inline': '1', 'data-json': n.attrs.json}, n.attrs.json],
  })
  let marks = basic.spec.marks
  for (const [name, tag] of [['underline', 'u'], ['strike', 's'], ['sup', 'sup'], ['sub', 'sub']]) {
    marks = marks.addToEnd(name, {parseDOM: [{tag}], toDOM: () => [tag, 0]})
  }
  marks = marks.addToEnd('wen_raw_mark', {
    attrs: {json: {}},
    parseDOM: [{tag: 'span[data-wen-raw-mark]', getAttrs: d => ({json: d.getAttribute('data-json') || '{}'})}],
    toDOM: m => ['span', {'data-wen-raw-mark': '1', 'data-json': m.attrs.json}, 0],
  })
  return new Schema({nodes, marks})
}

const flatten = n => n.type === 'text' ? (n.text || '') : (n.content || []).map(flatten).join('')
const stripNulls = obj => {
  const out = {}
  for (const k of Object.keys(obj)) if (obj[k] !== null) out[k] = obj[k]
  return out
}

// 子节点内容上下文（决定未知兜底节点放 block 还是 inline 槽位）
function childCtx(type) {
  switch (type) {
    case 'doc': case 'blockquote': case 'table_cell': case 'table_header':
    case 'figure': case 'list_item': return 'block'
    case 'paragraph': case 'heading': case 'figcaption': return 'inline'
    case 'code_block': return 'text'
    case 'table': return 'row'
    case 'table_row': return 'cell'
    case 'bullet_list': case 'ordered_list': return 'listitem'
    default: return 'block'
  }
}

// ---- WenDoc → PM（构建 + 登记保真账本）----
function makeBuilder(schema, ledger) {
  const filterAttrs = (spec, attrs) => {
    const out = {}
    const declared = spec.attrs || {}
    for (const k of Object.keys(attrs || {})) if (k in declared) out[k] = attrs[k]
    return out
  }
  const toMark = m => {
    const mt = schema.marks[m.type]
    if (mt) return mt.create(filterAttrs(mt.spec, m))
    return schema.marks.wen_raw_mark.create({json: JSON.stringify(m)})
  }
  const raw = (json, ctx) => {
    if (ctx === 'text') {
      const t = flatten(json)
      if (!t) return null
      const tn = schema.text(t)
      ledger.set(tn, json)
      return tn
    }
    if (ctx === 'inline') {
      const n = schema.nodes.wen_raw_inline.create({json: JSON.stringify(json)})
      ledger.set(n, json)
      return n
    }
    const rb = schema.nodes.wen_raw_block.create({json: JSON.stringify(json)})
    ledger.set(rb, json)
    if (ctx === 'cell') {
      const w = schema.nodes.table_cell.createAndFill(null, [rb])
      if (w) { ledger.set(w, json); return w }
    }
    if (ctx === 'row') {
      const cell = schema.nodes.table_cell.createAndFill(null, [rb])
      const w = cell && schema.nodes.table_row.create(null, [cell])
      if (w) { ledger.set(w, json); return w }
    }
    if (ctx === 'listitem') {
      const ri = schema.nodes.wen_raw_inline.create({json: JSON.stringify(json)})
      ledger.set(ri, json)
      const w = schema.nodes.list_item.createAndFill(null, [schema.nodes.paragraph.create(null, [ri])])
      if (w) { ledger.set(w, json); return w }
    }
    return rb
  }
  function build(json, ctx) {
    if (!json || typeof json.type !== 'string') return null
    if (json.type === 'text') {
      // PM 不允许空 text 节点：PM 侧略过，账本保留原始 JSON（未编辑即逐字还原）。
      if (typeof json.text !== 'string' || json.text === '') return null
      const tn = schema.text(json.text, (json.marks || []).map(toMark))
      ledger.set(tn, json)
      return tn
    }
    const nt = schema.nodes[json.type]
    if (!nt) return raw(json, ctx)
    const cctx = childCtx(json.type)
    const kids = (json.content || []).map(c => build(c, cctx)).filter(Boolean)
    let pm = null
    try { pm = nt.createAndFill(filterAttrs(nt.spec, json.attrs), Fragment.from(kids), (json.marks || []).map(toMark)) } catch { pm = null }
    if (!pm) return raw(json, ctx)
    ledger.set(pm, json)
    return pm
  }
  return build
}

// ---- PM → WenDoc（账本优先，逐节点递归；绝不返回 PM 对象）----
// 注意：必须按 PM 节点递归而非整体 toJSON——被编辑父节点下的未编辑子树仍要保持
// 对象引用命中账本，逐字还原原始 JSON。
function makeMapper(ledger) {
  const mapMark = m => m.type.name === 'wen_raw_mark'
    ? JSON.parse(m.attrs.json)
    : (Object.keys(stripNulls(m.attrs)).length ? {type: m.type.name, attrs: stripNulls(m.attrs)} : {type: m.type.name})
  return function toWen(pmNode) {
    const orig = ledger.get(pmNode)
    if (orig) return clone(orig)
    const name = pmNode.type.name
    if (name === 'wen_raw_block' || name === 'wen_raw_inline') return JSON.parse(pmNode.attrs.json)
    if (pmNode.isText) {
      const out = {type: 'text', text: pmNode.text}
      if (pmNode.marks.length) out.marks = pmNode.marks.map(mapMark)
      return out
    }
    const out = {type: name}
    const attrs = stripNulls(pmNode.attrs)
    if (Object.keys(attrs).length) out.attrs = attrs
    if (pmNode.childCount) {
      const content = []
      pmNode.forEach(child => content.push(toWen(child)))
      out.content = content
    }
    if (pmNode.marks.length) out.marks = pmNode.marks.map(mapMark)
    return out
  }
}

// ---- WenDoc {block,offset} ↔ PM pos 双向映射 ----
// block = body.content 顶层块下标；offset = 块内扁平文本字符偏移（与契约 flatten 同口径）。
function blockRange(doc, i) {
  const idx = Math.max(0, Math.min(doc.childCount - 1, i))
  let start = 0
  for (let k = 0; k < idx; k++) start += doc.child(k).nodeSize
  const node = doc.child(idx)
  return {idx, start, end: start + node.nodeSize, node}
}
function wenToPos(doc, block, offset) {
  const {start, node} = blockRange(doc, block)
  const contentStart = start + 1
  let remaining = Math.max(0, Math.floor(offset) || 0)
  let found = null
  node.descendants((n, p) => {
    if (found !== null) return false
    if (n.isText) {
      if (remaining <= n.nodeSize) { found = contentStart + p + remaining; return false }
      remaining -= n.nodeSize
    }
    return true
  })
  return found === null ? contentStart + node.content.size : found
}
function pmToWen(doc, pos) {
  const p = Math.max(0, Math.min(pos, doc.content.size))
  const $p = doc.resolve(p)
  const block = Math.max(0, Math.min(doc.childCount - 1, $p.index(0)))
  const {start, node} = blockRange(doc, block)
  const contentStart = start + 1
  const end = Math.min(p, contentStart + node.content.size)
  let offset = 0
  if (end > contentStart) doc.nodesBetween(contentStart, end, (n, np) => {
    if (n.isText) offset += Math.max(0, Math.min(n.nodeSize, end - np))
  })
  return {block, offset}
}
function textSelAt(doc, pos) {
  const $p = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)))
  try { return TextSelection.create(doc, $p.pos) } catch { return TextSelection.near($p, 1) }
}

const KNOWN_META = new Set(['format', 'id', 'rev', 'title', 'notes', 'body', 'sources', 'loss'])

// ---- 适配器工厂 ----
export function createProseMirrorAdapter(options = {}) {
  if (typeof document === 'undefined') throw Error('ProseMirror 适配器需要浏览器 DOM（mount 为页面元素）')
  const mount = typeof options.mount === 'string' ? document.querySelector(options.mount) : options.mount
  if (!mount || mount.nodeType !== 1) throw Error('createProseMirrorAdapter 需要 mount 元素（或选择器）')
  const schema = options.schema || createWenSchema()
  const ledger = new WeakMap()
  const build = makeBuilder(schema, ledger)
  const toWen = makeMapper(ledger)
  const listeners = new Map()
  // 惰性载荷：无订阅者时不构建 getDocument 快照（避免每次事务全量克隆）。
  const emit = (ev, make) => {
    const set = listeners.get(ev)
    if (!set || !set.size) return
    const payload = typeof make === 'function' ? make() : make
    for (const fn of [...set]) fn(payload)
  }

  let meta = {id: uid(), rev: 0, title: '未命名文稿', notes: '', sources: [], loss: ''}
  let extras = {}
  const makePlugins = () => exampleSetup({schema, menuBar: false})

  const getDocument = () => ({
    format: 1, id: meta.id, rev: meta.rev, title: meta.title, notes: meta.notes,
    body: toWen(view.state.doc), sources: clone(meta.sources), loss: meta.loss, ...clone(extras),
  })
  const getSelection = () => {
    const sel = view.state.selection
    return {anchor: pmToWen(view.state.doc, sel.anchor), head: pmToWen(view.state.doc, sel.head)}
  }
  const cursorBlock = () => pmToWen(view.state.doc, view.state.selection.head).block

  const view = new EditorView(mount, {
    state: EditorState.create({schema, plugins: makePlugins()}),
    dispatchTransaction(tr) {
      const next = view.state.apply(tr)
      view.updateState(next)
      if (tr.docChanged) {
        meta.rev++
        let docCache
        const doc = () => (docCache ??= getDocument())
        if (tr.getMeta('wen:input') || tr.getMeta('uiEvent') === 'paste') emit('input', () => ({doc: doc()}))
        if (tr.getMeta('wen:reorder')) emit('reorder', () => ({doc: doc()}))
        emit('change', () => ({doc: doc()}))
        emit('history', () => ({canUndo: undoDepth(next) > 0, canRedo: redoDepth(next) > 0}))
      } else if (tr.selectionSet) {
        emit('selection', () => ({selection: getSelection()}))
      }
    },
  })

  // 程序化命令各自成组：一次命令 = 一个撤销步（closeHistory 强制分组边界）。
  const run = (tr, kind) => {
    if (kind === 'input') tr.setMeta('wen:input', true)
    if (kind === 'reorder') tr.setMeta('wen:reorder', true)
    view.dispatch(closeHistory(tr))
  }

  function insertText(t) {
    if (typeof t !== 'string') throw Error('insertText 需要字符串')
    run(view.state.tr.insertText(t), 'input')
  }
  function insertNode(node) {
    if (!node || typeof node.type !== 'string') throw Error('insertNode 需要 WenDoc 节点')
    const pm = build(node, 'block')
    if (!pm) return
    if (pm.isInline) { run(view.state.tr.replaceSelectionWith(pm)); return }
    const {end} = blockRange(view.state.doc, cursorBlock())
    const tr = view.state.tr.insert(end, pm)
    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(end + 1, tr.doc.content.size)), 1))
    run(tr)
  }
  function insertMath(latex, display = false) {
    const json = {type: 'math', attrs: {latex, display, id: uid()}}
    const pm = build(json, 'inline')
    const {end, node} = blockRange(view.state.doc, cursorBlock())
    // 与 mock 同口径：追加到当前块内容末尾；块不接受行内公式时另起段落。
    if (node.contentMatchAt(node.childCount).matchType(schema.nodes.math)) run(view.state.tr.insert(end - 1, pm))
    else insertNode({type: 'paragraph', content: [json]})
  }
  function insertImage(src, alt = '') {
    insertNode({type: 'paragraph', content: [{type: 'image', attrs: {src, alt, id: uid()}}]})
  }
  function insertTable(rows = 3, cols = 3) {
    const cell = () => ({type: 'table_cell', attrs: {colspan: 1, rowspan: 1}, content: [{type: 'paragraph', content: [{type: 'text', text: ''}]}]})
    const row = () => ({type: 'table_row', content: Array.from({length: cols}, cell)})
    insertNode({type: 'table', content: Array.from({length: rows}, row)})
  }
  function setHeading(level) {
    const {start, end, node} = blockRange(view.state.doc, cursorBlock())
    if (!node.isTextblock) return // 非文本块（表格/列表容器）不做标题化，与 PM setBlockType 语义一致
    run(view.state.tr.setBlockType(start + 1, end - 1, schema.nodes.heading, {level}))
  }
  function applyMark(mark, on = true) {
    const mt = schema.marks[mark]
    const instance = mt ? mt.create() : schema.marks.wen_raw_mark.create({json: JSON.stringify({type: mark})})
    const sel = view.state.selection
    let from, to
    if (sel.empty) { const r = blockRange(view.state.doc, cursorBlock()); from = r.start + 1; to = r.end - 1 }
    else { from = sel.from; to = sel.to }
    run(on ? view.state.tr.addMark(from, to, instance) : view.state.tr.removeMark(from, to, instance))
  }
  function moveBlock(from, to) {
    const doc = view.state.doc
    if (from < 0 || from >= doc.childCount) return
    const {start, end, node} = blockRange(doc, from)
    const tr = view.state.tr.delete(start, end)
    const idx = Math.max(0, Math.min(tr.doc.childCount, to))
    let pos = 0
    for (let k = 0; k < idx; k++) pos += tr.doc.child(k).nodeSize
    tr.insert(pos, node)
    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(pos + 1, tr.doc.content.size)), 1))
    run(tr, 'reorder')
  }
  function deleteBlock(index) {
    const doc = view.state.doc
    if (index < 0 || index >= doc.childCount) return
    const {start, end} = blockRange(doc, index)
    const tr = view.state.tr.delete(start, end)
    if (!tr.doc.childCount) tr.insert(0, schema.nodes.paragraph.create())
    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.max(0, Math.min(tr.mapping.map(view.state.selection.head), tr.doc.content.size))), 1))
    run(tr)
  }
  function metaChange(key, value) {
    meta[key] = value
    meta.rev++
    emit('meta', () => ({doc: getDocument()}))
    emit('change', () => ({doc: getDocument()}))
  }
  const setTitle = t => metaChange('title', t)
  const setNotes = t => metaChange('notes', t)

  function undo() { return pmUndo(view.state, view.dispatch) }
  function redo() { return pmRedo(view.state, view.dispatch) }

  function setSelection(sel) {
    if (!sel || !sel.anchor || !sel.head) throw Error('setSelection 需要 {anchor,head}')
    const doc = view.state.doc
    const a = wenToPos(doc, sel.anchor.block, sel.anchor.offset)
    const h = wenToPos(doc, sel.head.block, sel.head.offset)
    let s
    try { s = TextSelection.create(doc, a, h) } catch { s = textSelAt(doc, h) }
    view.dispatch(view.state.tr.setSelection(s))
  }
  function setCursor(block, offset = 0) {
    view.dispatch(view.state.tr.setSelection(textSelAt(view.state.doc, wenToPos(view.state.doc, block, offset))))
  }
  function loadDocument(d) {
    if (!d || !d.body || d.body.type !== 'doc') throw Error('loadDocument 需要 WenDoc（body.type=doc）')
    meta = {id: d.id ?? uid(), rev: d.rev ?? 0, title: d.title ?? '', notes: d.notes ?? '', sources: clone(d.sources || []), loss: d.loss ?? ''}
    extras = {}
    for (const k of Object.keys(d)) if (!KNOWN_META.has(k)) extras[k] = clone(d[k])
    const body = build(d.body, 'block')
    if (!body) throw Error('loadDocument：body 构建失败')
    body.check()
    view.updateState(EditorState.create({schema, doc: body, plugins: makePlugins()}))
    emit('load', () => ({doc: getDocument()}))
    emit('change', () => ({doc: getDocument()}))
  }

  const api = {
    apiVersion: API_VERSION,
    capabilities: () => ({...CAPABILITIES}),
    getDocument,
    loadDocument,
    insertText, insertNode, insertMath, insertImage, insertTable, setHeading, applyMark,
    moveBlock, deleteBlock, setTitle, setNotes,
    undo, redo,
    canUndo: () => undoDepth(view.state) > 0,
    canRedo: () => redoDepth(view.state) > 0,
    getSelection, setSelection,
    getCursor: () => pmToWen(view.state.doc, view.state.selection.head),
    setCursor,
    on(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, new Set())
      listeners.get(ev).add(fn)
      return () => listeners.get(ev)?.delete(fn)
    },
    execCommand(cmd, args = {}) {
      const map = {
        insertText: () => insertText(args.text), insertMath: () => insertMath(args.latex, args.display),
        insertImage: () => insertImage(args.src, args.alt), insertTable: () => insertTable(args.rows, args.cols),
        heading: () => setHeading(args.level), mark: () => applyMark(args.mark, args.on),
        moveBlock: () => moveBlock(args.from, args.to), deleteBlock: () => deleteBlock(args.index),
        title: () => setTitle(args.title), undo, redo,
      }
      const fn = map[cmd]
      if (!fn) throw Error('未知命令: ' + cmd)
      return fn()
    },
    destroy() { view.destroy(); listeners.clear() },
  }
  return api
}