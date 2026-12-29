// editor-api/compose.mjs — WenCompose：纯 WenDoc IR 对象编排引擎。
// 不依赖 ProseMirror / DOM / Node 内置模块；浏览器与不同内核共享同一实现。
// 所有公开块操作均深克隆输入且不修改 rev；composeTransaction 才提交一个 rev。

export const COMPOSE_LIMITS = Object.freeze({maxDepth: 512, maxNodes: 50000})

const SPLITTABLE = new Set(['paragraph', 'heading', 'code_block'])
const MERGEABLE = new Set(['paragraph', 'heading'])
const clone = value => structuredClone(value)

function fail(code, message) {
  const error = new Error('WenCompose: ' + message)
  error.code = code
  return error
}

const nodeId = node => typeof node?.attrs?.id === 'string' && node.attrs.id.length > 0
  ? node.attrs.id
  : null

// 校验只遍历 WenDoc 节点树；深度以 body=0 计，节点数包含 body 根。
// 返回已有 id 集合，供新块/克隆块避免 id 冲突。
function validateDocument(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || doc.format !== 1) {
    throw fail('WEN_COMPOSE_DOC', '需要 format=1 的 WenDoc')
  }
  if (!doc.body || doc.body.type !== 'doc' || !Array.isArray(doc.body.content)) {
    throw fail('WEN_COMPOSE_DOC', '需要 body.type=doc 且 body.content 为数组')
  }
  if (doc.body.content.length === 0) {
    throw fail('WEN_COMPOSE_EMPTY', '空文档不可编排：body.content 不能为空')
  }

  const ids = new Set()
  const seen = new WeakSet()
  const stack = [{node: doc.body, depth: 0}]
  let count = 0
  while (stack.length) {
    const {node, depth} = stack.pop()
    if (!node || typeof node !== 'object' || Array.isArray(node) || typeof node.type !== 'string') {
      throw fail('WEN_COMPOSE_DOC', '节点必须是带 type 的 WenDoc 对象')
    }
    if (seen.has(node)) throw fail('WEN_COMPOSE_DOC', '节点树不能包含循环或共享对象引用')
    seen.add(node)
    count++
    if (count > COMPOSE_LIMITS.maxNodes) {
      throw fail('WEN_COMPOSE_NODES', `文档节点过多：上限 ${COMPOSE_LIMITS.maxNodes}`)
    }
    if (depth > COMPOSE_LIMITS.maxDepth) {
      throw fail('WEN_COMPOSE_DEPTH', `文档嵌套过深：上限 ${COMPOSE_LIMITS.maxDepth}`)
    }
    if (node.type === 'text' && typeof node.text !== 'string') {
      throw fail('WEN_COMPOSE_DOC', 'text 节点的 text 必须是字符串')
    }
    if (node.content !== undefined && !Array.isArray(node.content)) {
      throw fail('WEN_COMPOSE_DOC', `${node.type} 节点的 content 必须是数组`)
    }
    if (node.attrs !== undefined && node.attrs !== null &&
        (typeof node.attrs !== 'object' || Array.isArray(node.attrs))) {
      throw fail('WEN_COMPOSE_DOC', `${node.type} 节点的 attrs 必须是对象`)
    }
    const sources = node.attrs?.sourceBlockIds
    if (sources !== undefined && (!Array.isArray(sources) ||
        sources.some(id => typeof id !== 'string' || id.length === 0))) {
      throw fail('WEN_COMPOSE_DOC', 'attrs.sourceBlockIds 必须是字符串数组，且来源 id 不能为空')
    }
    const legacySources = node.sourceBlockIds
    if (legacySources !== undefined && (!Array.isArray(legacySources) ||
        legacySources.some(id => typeof id !== 'string' || id.length === 0))) {
      throw fail('WEN_COMPOSE_DOC', '节点顶层 sourceBlockIds 必须是字符串数组，且来源 id 不能为空')
    }
    const id = nodeId(node)
    if (id) ids.add(id)
    for (let i = (node.content?.length || 0) - 1; i >= 0; i--) {
      stack.push({node: node.content[i], depth: depth + 1})
    }
  }
  return ids
}

function prepare(doc) {
  const ids = validateDocument(doc)
  return {next: clone(doc), ids}
}

function finish(doc) {
  validateDocument(doc)
  return doc
}

function checkIndex(value, name, size, insertion = false) {
  const max = insertion ? size : size - 1
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw fail('WEN_COMPOSE_INDEX', `${name} 索引越界：${value}（允许 0..${max}）`)
  }
  return value
}

function randomHex32() {
  const crypto = globalThis.crypto
  if (typeof crypto?.randomUUID === 'function') return crypto.randomUUID().replaceAll('-', '')
  if (typeof crypto?.getRandomValues === 'function') {
    const bytes = new Uint8Array(16)
    crypto.getRandomValues(bytes)
    return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('')
  }
  // 与现有 editor-api/mock.mjs 同格式；id 是稳定身份，不作为密码学来源证明。
  return Array.from({length: 32}, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('')
}

function freshId(ids) {
  let id
  do {
    id = 'w' + randomHex32()
  } while (ids.has(id))
  ids.add(id)
  return id
}

function sourceIds(node) {
  return [...new Set([...(node.sourceBlockIds || []), ...(node.attrs?.sourceBlockIds || [])])]
}

function appendSources(node, additions) {
  const previous = sourceIds(node)
  const combined = [...new Set([...previous, ...additions.filter(Boolean)])]
  // 没有真实来源时不创建空 provenance，更不写入新生成的 id 冒充来源。
  if (!combined.length && node.attrs?.sourceBlockIds === undefined && node.sourceBlockIds === undefined) return
  // 新节点统一写 attrs；历史节点已有顶层字段时原位置续写，避免迁移即改形。
  if (node.sourceBlockIds !== undefined) node.sourceBlockIds = combined
  else node.attrs = {...(node.attrs || {}), sourceBlockIds: combined}
  if (node.sourceBlockIds !== undefined && node.attrs?.sourceBlockIds !== undefined) {
    node.attrs = {...node.attrs, sourceBlockIds: combined}
  }
}

function ensureIdentity(node, ids) {
  if (!nodeId(node)) node.attrs = {...(node.attrs || {}), id: freshId(ids)}
}

function nestedTextLength(node) {
  if (node.type === 'text') return node.text.length
  let length = 0
  for (const child of node.content || []) length += nestedTextLength(child)
  return length
}

// offset 与 Editor API 一致，是 UTF-16 文本偏移；atom/图片/换行不占文本长度。
// 含嵌套文本的未知行内对象无法安全二分，显式拒绝而非丢弃其内容。
function splitInline(content, offset) {
  let total = 0
  for (const node of content) {
    if (node.type === 'text') total += node.text.length
    else if (nestedTextLength(node) > 0) {
      throw fail('WEN_COMPOSE_UNSUPPORTED', `含嵌套文本的 ${node.type} 行内对象不可拆分`)
    }
  }
  if (!Number.isInteger(offset) || offset < 0 || offset > total) {
    throw fail('WEN_COMPOSE_OFFSET', `offset 越界：${offset}（允许 0..${total}）`)
  }

  const left = [], right = []
  let remaining = offset
  let divided = false
  for (const node of content) {
    if (divided) { right.push(node); continue }
    if (node.type !== 'text') {
      ;(remaining === 0 ? right : left).push(node)
      continue
    }
    if (remaining === 0) { right.push(node); continue }
    if (remaining >= node.text.length) {
      left.push(node)
      remaining -= node.text.length
      continue
    }
    const a = clone(node), b = clone(node)
    a.text = node.text.slice(0, remaining)
    b.text = node.text.slice(remaining)
    left.push(a)
    right.push(b)
    remaining = 0
    divided = true
  }
  return {left, right}
}

export function splitBlock(doc, {block, offset} = {}) {
  const {next, ids} = prepare(doc)
  checkIndex(block, 'block', next.body.content.length)
  const original = next.body.content[block]
  if (!SPLITTABLE.has(original.type)) {
    throw fail('WEN_COMPOSE_UNSUPPORTED', `${original.type} 是不可拆分对象`)
  }
  const parts = splitInline(original.content || [], offset)
  const left = clone(original), right = clone(original)
  left.content = parts.left
  right.content = parts.right

  const originalId = nodeId(original)
  // 左块延续原身份，保留指向它的 xref；右块获得新身份并记录真实来源。
  ensureIdentity(left, ids)
  right.attrs = {...(right.attrs || {}), id: freshId(ids)}
  if (originalId) appendSources(right, [originalId])
  next.body.content.splice(block, 1, left, right)
  return finish(next)
}

// 仅消除拼接缝两侧的重复空白：保留左侧空白与 marks，移除右侧前导空白。
// 不做全文 trim/normalize，也不自动在无缝处添加空格。
function joinInline(left, right) {
  let li = left.length - 1
  while (li >= 0 && left[li].type === 'text' && left[li].text === '') li--
  let ri = 0
  while (ri < right.length && right[ri].type === 'text' && right[ri].text === '') ri++
  const a = left[li], b = right[ri]
  if (a?.type === 'text' && b?.type === 'text' && /\s$/u.test(a.text) && /^\s/u.test(b.text)) {
    b.text = b.text.replace(/^\s+/u, '')
    if (b.text === '') right.splice(ri, 1)
  }
  return [...left, ...right]
}

export function mergeBlocks(doc, {from, to} = {}) {
  const {next, ids} = prepare(doc)
  checkIndex(from, 'from', next.body.content.length)
  checkIndex(to, 'to', next.body.content.length)
  if (Math.abs(from - to) !== 1) {
    throw fail('WEN_COMPOSE_INDEX', `mergeBlocks 需要相邻块：from=${from}, to=${to}`)
  }
  const leftIndex = Math.min(from, to)
  const rightIndex = leftIndex + 1
  const left = next.body.content[leftIndex]
  const right = next.body.content[rightIndex]
  if (!MERGEABLE.has(left.type) || !MERGEABLE.has(right.type)) {
    throw fail('WEN_COMPOSE_UNSUPPORTED', `仅支持合并相邻 paragraph/heading，收到 ${left.type}/${right.type}`)
  }

  const rightId = nodeId(right)
  const rightSources = sourceIds(right)
  left.content = joinInline(left.content || [], right.content || [])
  // 结果延续左块类型、attrs 与 id；被消费的右块身份进入来源链。
  appendSources(left, [...rightSources, ...(rightId ? [rightId] : [])])
  ensureIdentity(left, ids)
  next.body.content.splice(rightIndex, 1)
  return finish(next)
}

export function moveBlock(doc, {from, to} = {}) {
  const {next} = prepare(doc)
  checkIndex(from, 'from', next.body.content.length)
  checkIndex(to, 'to', next.body.content.length)
  if (from !== to) {
    const [block] = next.body.content.splice(from, 1)
    next.body.content.splice(to, 0, block)
  }
  return finish(next)
}

// 克隆会更新所有原本带 attrs.id 的节点，避免公式/标题等 id 重复。
// 只有输入中真实存在的旧 id 才进入 sourceBlockIds；无 id 对象不伪造来源。
function renewCloneIdentities(node, ids, root = false) {
  const oldId = nodeId(node)
  if (root || oldId) node.attrs = {...(node.attrs || {}), id: freshId(ids)}
  if (oldId) appendSources(node, [oldId])
  for (const child of node.content || []) renewCloneIdentities(child, ids)
}

export function cloneBlock(doc, args = {}) {
  const {next, ids} = prepare(doc)
  const block = args.block ?? args.from
  checkIndex(block, 'block', next.body.content.length)
  const to = args.to ?? block + 1
  checkIndex(to, 'to', next.body.content.length, true)
  const copy = clone(next.body.content[block])
  renewCloneIdentities(copy, ids, true)
  next.body.content.splice(to, 0, copy)
  return finish(next)
}

export function deleteBlock(doc, position = {}) {
  const {next} = prepare(doc)
  const block = typeof position === 'number' ? position : position.block ?? position.index
  checkIndex(block, 'block', next.body.content.length)
  if (next.body.content.length === 1) {
    throw fail('WEN_COMPOSE_EMPTY', '删除最后一块会产生空文档，操作已拒绝')
  }
  next.body.content.splice(block, 1)
  return finish(next)
}

// 与 src/app.ts 章节轨道一致：H1 到下一 H1 前为一章，导言不参与移动。
export function moveChapter(doc, {from, to, toEnd = false} = {}) {
  const {next} = prepare(doc)
  const blocks = next.body.content
  const ranges = []
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]
    if (block.type === 'heading' && block.attrs?.level === 1) ranges.push({start: i, end: blocks.length})
  }
  if (!ranges.length) throw fail('WEN_COMPOSE_UNSUPPORTED', '没有可移动的 H1 章节')
  for (let i = 0; i + 1 < ranges.length; i++) ranges[i].end = ranges[i + 1].start
  checkIndex(from, 'from', ranges.length)
  if (typeof toEnd !== 'boolean') throw fail('WEN_COMPOSE_INDEX', 'toEnd 必须是布尔值')
  if (!toEnd) checkIndex(to, 'to', ranges.length)

  const introEnd = ranges[0].start
  const chapters = ranges.map(range => blocks.slice(range.start, range.end))
  const [chapter] = chapters.splice(from, 1)
  chapters.splice(toEnd ? chapters.length : to, 0, chapter)
  next.body.content = [...blocks.slice(0, introEnd), ...chapters.flat()]
  return finish(next)
}

const OPERATIONS = {splitBlock, mergeBlocks, moveBlock, cloneBlock, deleteBlock, moveChapter}

// ops 规范形：{type:'splitBlock', args:{block,offset}}；也接受把 args 平铺在 op 上。
// 每一步的索引都基于上一步结果；任一步失败则不返回部分事务，输入始终不变。
export function composeTransaction(doc, ops) {
  validateDocument(doc)
  if (!Number.isSafeInteger(doc.rev) || doc.rev < 0 || doc.rev >= Number.MAX_SAFE_INTEGER) {
    throw fail('WEN_COMPOSE_DOC', 'composeTransaction 需要可递增的非负安全整数 rev')
  }
  if (!Array.isArray(ops) || ops.length === 0) {
    throw fail('WEN_COMPOSE_OPERATION', 'ops 必须是非空操作数组')
  }
  const undoSnapshot = clone(doc)
  let next = doc
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i]
    const name = op?.type ?? op?.op ?? op?.name
    const fn = OPERATIONS[name]
    if (typeof fn !== 'function') {
      throw fail('WEN_COMPOSE_OPERATION', `未知操作[${i}]：${name}`)
    }
    const args = op.args === undefined ? op : op.args
    if (!args || typeof args !== 'object' || Array.isArray(args)) {
      throw fail('WEN_COMPOSE_OPERATION', `操作[${i}] 的 args 必须是对象`)
    }
    next = fn(next, args)
  }
  next = {...next, rev: doc.rev + 1}
  return {doc: next, rev: next.rev, undoSnapshot}
}
