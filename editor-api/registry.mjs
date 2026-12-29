// editor-api/registry.mjs — WenCore Editor API 适配器注册 / 能力协商 / 版本门禁。
// 内核无关：本模块不 import 任何内核包；适配器经 registerAdapter 注入工厂。
// 前端（WorkBuddy）只依赖 registry + 契约，不 import prosemirror-*/lexical/univer 私有 API。

export const API_VERSION = '1.0.0'

const registry = new Map()

// registerAdapter(name, factory, meta?)：factory(options)→EditorAPI。
// 重复注册默认抛错（防静默覆盖）；meta.replace===true 时允许替换（内核切换开关）。
export function registerAdapter(name, factory, meta = {}) {
  if (typeof name !== 'string' || !name) throw Error('适配器名称无效')
  if (typeof factory !== 'function') throw Error('registerAdapter：factory 必须是函数')
  if (registry.has(name) && !meta.replace) throw Error('适配器已注册: ' + name + '（如需替换传 meta.replace=true）')
  registry.set(name, {factory, meta})
}

export function unregisterAdapter(name) { return registry.delete(name) }

export function listAdapters() {
  return [...registry.entries()].map(([name, {meta}]) => ({name, ...meta}))
}

// apiVersion 兼容检查：major 不符抛错（契约 §8：major 不变向后兼容）。
export function checkApiVersion(version) {
  const major = String(version ?? '').split('.')[0]
  const want = API_VERSION.split('.')[0]
  if (!/^\d+$/.test(major) || major !== want) {
    throw Error('API 主版本不兼容: ' + version + '（需要 ' + API_VERSION + ' 同 major）')
  }
  return true
}

// 能力协商：任意多份能力表取交集（缺失键按 false）。前端以自身需求表与适配器
// capabilities() 协商，缺失能力降级而非崩溃（契约 §1）。
export function negotiateCapabilities(...capsList) {
  const keys = [...new Set(capsList.flatMap(c => Object.keys(c || {})))]
  const out = {}
  for (const k of keys) out[k] = capsList.every(c => !!(c && c[k]))
  return out
}

// createEditor(name, options?)：实例化适配器并过版本门禁。
// options.requireCapabilities：关键能力需求表，缺失即抛错（替换内核门禁③能力不降级）。
// options.negotiateWith：额外能力表；协商结果经 ed.__negotiated 只读附注（不改契约面）。
export function createEditor(name, options = {}) {
  const entry = registry.get(name)
  if (!entry) throw Error('未注册适配器: ' + name)
  const ed = entry.factory(options)
  checkApiVersion(ed.apiVersion)
  const caps = ed.capabilities()
  if (options.requireCapabilities) {
    const missing = Object.entries(options.requireCapabilities).filter(([k, v]) => v && !caps[k]).map(([k]) => k)
    if (missing.length) throw Error('适配器 ' + name + ' 能力不满足: ' + missing.join(','))
  }
  if (options.negotiateWith) {
    Object.defineProperty(ed, '__negotiated', {value: negotiateCapabilities(caps, options.negotiateWith), enumerable: false})
  }
  return ed
}