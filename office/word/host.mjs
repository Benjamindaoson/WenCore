// office/word/host.mjs — Office.js Word 宿主适配（真实 Word Online/桌面可运行结构）。
// 只使用 Word.run / context.document / range.insertOoxml / getOoxml / select 等真实 Office.js API；
// 业务逻辑全部来自 office/shared/*（与 WPS 插件、官网工具同一实现）。
// 本机无 Word：宿主接口以契约测试（mock Word 全局）验证；实机标注 NOT_RUN（见 office/README.md）。
import {ingestCapture, wenDocToDom} from '../shared/ingest.mjs'
import {wenDocFromCapture} from '../shared/wenasset.mjs'
import {sourceFromCapture, traceText} from '../shared/trace.mjs'
import {checkQuality} from '../shared/quality.mjs'
import {docxBodyOoxml} from './ooxml.mjs'
import {wordHost} from './word-host-api.mjs'
export {wordHost}

// insertWenDoc(host, {title, body})：WenDoc → DOCX → 抽取 body OOXML → 插入 Word。
// 复用共享出版引擎：公式为原生 OMML、表格为原生 w:tbl（可编辑，非图片）。
export async function insertWenDoc(host, {title, body}) {
  const {convertWenDoc} = await import('../shared/convert.mjs')
  const {bytes, losses} = convertWenDoc({title, body, format: 'docx'})
  const ooxml = await docxBodyOoxml(bytes)
  await host.insertOoxml(ooxml)
  return {losses}
}

// saveSelection(host, client, {title, source})：保存当前选区到文枢（WenAsset 客户端）。
// 选区 OOXML 无法直接进 WenDoc（schema 是 PM 子集），故同时取纯文本；HTML 由 OOXML 的
// 文本/结构降级而来时显式告警。来源回溯记录平台=Word 插件。
export async function saveSelection(host, client, {title, source = {}} = {}) {
  const text = await host.getSelectionText()
  if (!text || !text.trim()) throw Error('选区为空，请先在 Word 中选择内容')
  const {body, warnings} = ingestCapture({version: 1, source: 'selection', text, html: '', losses: ['Word 选区以纯文本保存，字体/段落样式不保留']})
  const quality = checkQuality({body, warnings, title})
  const doc = wenDocFromCapture({
    title: title || text.trim().split('\n')[0].slice(0, 60),
    body,
    sources: [sourceFromCapture({version: 1, source: 'selection', text, html: ''}, {platform: 'Word 插件', ...source})],
    losses: warnings
  })
  const r = await client.saveDoc(doc)
  return {...r, quality, warnings}
}

// insertMaterial(host, client, id)：从文枢素材库取素材 → 共享摄取 → 原生插入。
export async function insertMaterial(host, client, id) {
  const m = await client.getMaterial(id)
  const {body, warnings} = ingestCapture({version: 1, source: 'selection', text: m.text, html: m.html, losses: []})
  const r = await insertWenDoc(host, {title: m.title, body})
  return {title: m.title, warnings: [...warnings, ...r.losses], material: id}
}

// traceDoc(doc)：来源回溯展示（共享 trace）。
export {traceText}
