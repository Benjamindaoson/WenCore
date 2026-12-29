// office/shared/wenasset.mjs — 共享 WenAsset/WenDoc 客户端（Word 插件、WPS 插件、官网在线工具唯一实现）。
// 对接 server.mjs 的既有路由（/material-*、/save、/get、/list、/search），不新增服务端协议。
// 安全口径与 src/app.ts api() 一致：POST + origin + x-wen 会话密钥；密钥来自用户主动粘贴的
// 文枢本地服务 URL（http://127.0.0.1:<port>/#<key>）。仅用户主动连接；本模块不自动发现、不轮询。
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

// parseServiceUrl：解析用户提供的文枢服务地址。只接受 127.0.0.1/localhost 的 http 地址。
export function parseServiceUrl(input) {
  let u
  try { u = new URL(String(input).trim()) } catch { throw Error('无效的文枢服务地址') }
  if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname))
    throw Error('文枢服务仅限本机 127.0.0.1 地址')
  const key = u.hash.slice(1)
  if (!UUID.test(key)) throw Error('地址缺少会话密钥（形如 http://127.0.0.1:端口/#密钥）')
  return {origin: u.origin, key}
}

// createWenAssetClient({origin,key,fetch,timeoutMs}) → 客户端。
// fetch 可注入（测试用 mock）；默认全局 fetch。所有请求带 origin/x-wen，与 server.mjs 鉴权一致。
export function createWenAssetClient({origin, key, fetch: f = globalThis.fetch, timeoutMs = 15000}) {
  if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(origin)) throw Error('文枢服务仅限本机地址')
  if (!UUID.test(String(key))) throw Error('无效会话密钥')
  async function call(action, arg = {}) {
    const r = await f(origin + '/' + action, {
      method: 'POST',
      headers: {'content-type': 'application/json', 'x-wen': key},
      body: JSON.stringify(arg),
      signal: AbortSignal.timeout(timeoutMs)
    })
    if (r.status === 403) throw Error('文枢服务拒绝访问：请重新复制服务地址（密钥可能已更换）')
    if (!r.ok) {
      let msg = '文枢服务请求失败（' + r.status + '）'
      try { const t = await r.text(); if (t && t.length < 300) msg = t } catch {}
      throw Error(msg)
    }
    return r.json()
  }
  return {
    origin,
    // WenAsset（素材）：搜索 / 列表 / 读取 / 新增 / 标签 / 删除
    searchMaterials: (q, opts = {}) => call('material-search', {q, ...opts}),
    listMaterials: (opts = {}) => call('materials', opts),
    getMaterial: id => call('material-get', {id}),
    addMaterial: m => call('material-add', m),
    updateTags: (id, tags) => call('material-tags', {id, tags}),
    removeMaterial: id => call('material-remove', {id}),
    // WenDoc（文稿）：保存 / 读取 / 列表 / 版本 / 全文搜索
    saveDoc: doc => call('save', doc),
    getDoc: (id, v) => call('get', v ? {id, v} : {id}),
    listDocs: () => call('list'),
    versions: id => call('versions', {id}),
    searchDocs: q => call('search', {q})
  }
}

// wenDocFromCapture：capture/v1 + 净化后的 WenDoc body → /save 可接受的文档对象。
// 与 server.mjs library.save 校验对齐（format:1、title 非空、body.type=doc、notes 字符串）。
// sources 记录来源（平台/URL/时间/素材 id），供来源回溯；loss 汇总质量告警。
export function wenDocFromCapture({title, body, notes = '', sources = [], losses = []}) {
  if (!body || body.type !== 'doc' || !Array.isArray(body.content)) throw Error('需要 WenDoc body（type:doc）')
  return {
    format: 1,
    title: String(title || '').trim() || '未命名文稿',
    notes: String(notes ?? ''),
    body,
    rev: 0,
    sources: sources.map(s => ({
      platform: String(s?.platform ?? '').slice(0, 80),
      url: String(s?.url ?? '').slice(0, 2000),
      at: typeof s?.at === 'string' ? s.at : new Date().toISOString(),
      ...(s?.material ? {material: String(s.material)} : {})
    })),
    loss: losses.map(String).join('\n')
  }
}