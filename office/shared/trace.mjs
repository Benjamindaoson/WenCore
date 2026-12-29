// office/shared/trace.mjs — 共享来源回溯（唯一实现）。
// 来源链：capture/v1(source) → WenDoc.sources[{platform,url,at,material?,label?}] → 本地服务版本。
// 插件「保存选区」与在线工具「发送到文枢」都经这里构造 sources；读取侧提供回溯展示文本。
import {CAPTURE_SOURCES} from './capture.mjs'

// sourceFromCapture(payload, extra)：capture/v1 → 一条来源记录。
export function sourceFromCapture(payload, extra = {}) {
  if (!payload || payload.version !== 1 || !CAPTURE_SOURCES.has(payload.source)) throw Error('需要 capture/v1 载荷')
  return {
    platform: String(extra.platform || payload.source),
    url: String(extra.url || '').slice(0, 2000),
    at: typeof extra.at === 'string' && !Number.isNaN(Date.parse(extra.at)) ? extra.at : new Date().toISOString(),
    ...(extra.material ? {material: String(extra.material)} : {}),
    ...(extra.label ? {label: String(extra.label).slice(0, 200)} : {})
  }
}

// traceText(doc)：把 WenDoc.sources 渲染为可读回溯文本（UI/插件提示用）。
export function traceText(doc) {
  const sources = Array.isArray(doc?.sources) ? doc.sources : []
  if (!sources.length) return '无来源记录（本地新建内容）'
  return sources.map((s, i) => {
    const parts = [(s.label || s.platform || '未知来源')]
    if (s.url) parts.push(s.url)
    if (s.at) parts.push(s.at)
    if (s.material) parts.push('素材 ' + String(s.material).slice(0, 12) + '…')
    return (i + 1) + '. ' + parts.join(' · ')
  }).join('\n')
}

// findMaterialProvenance(doc, materialId)：判断文档是否引用某素材（素材插入回溯）。
export function findMaterialProvenance(doc, materialId) {
  return (Array.isArray(doc?.sources) ? doc.sources : []).filter(s => s.material === materialId)
}