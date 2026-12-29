// office/wps/host.mjs — WPS JS API 宿主适配（复用与 Word 插件相同的共享业务逻辑）。
// 对象模型与本机已验证的 KWPS.Application COM 路径一致（reports/wps-verification.md）：
//   Application.ActiveDocument / Documents.Open / Content.InsertAfter / Tables / OMaths /
//   InlineShapes / SaveAs2 / Selection.Text / Selection.Range。
// WPS 加载项 JS 全局 `wps` 暴露同一对象模型（wps.Application）；本适配只调用上述已验证成员，
// 不虚构 API。JS 侧额外能力（如 Ribbon 回调）在 taskpane.js 中按 WPS 加载项规范接入。
// 分层验证：接口契约用 mock（office/wps/host.test 注入）；真实文档往返用 COM 实机
// （office/wps/roundtrip.ps1 + bench/wps-roundtrip.test.mjs），JS taskpane 实机 NOT_RUN。
import {ingestCapture} from '../shared/ingest.mjs'
import {wenDocFromCapture} from '../shared/wenasset.mjs'
import {sourceFromCapture} from '../shared/trace.mjs'
import {checkQuality} from '../shared/quality.mjs'
import {wpsHost} from './wps-host-api.mjs'
export {wpsHost}

// saveSelectionWps(host, client, {title, source})：保存 WPS 选区到文枢（与 Word 同一共享管线）。
export function saveSelectionWps(host, client, {title, source = {}} = {}) {
  const text = host.getSelectionText()
  if (!text || !text.trim()) throw Error('选区为空，请先在 WPS 中选择内容')
  const {body, warnings} = ingestCapture({version: 1, source: 'selection', text, html: '', losses: ['WPS 选区以纯文本保存，字体/段落样式不保留']})
  const quality = checkQuality({body, warnings, title})
  const doc = wenDocFromCapture({
    title: title || text.trim().split('\n')[0].slice(0, 60),
    body,
    sources: [sourceFromCapture({version: 1, source: 'selection', text, html: ''}, {platform: 'WPS 插件', ...source})],
    losses: warnings
  })
  return client.saveDoc(doc).then(r => ({...r, quality, warnings}))
}

// insertMaterialWps(host, client, id)：素材 → 共享摄取 → 文本插入。
// WPS JS 侧无 insertOoxml 等价物（不虚构）；原生公式/表格往返由共享引擎导出 DOCX 后
// 经 Documents.Open 打开（COM 实机已验证 OMaths/Tables 原生保留），见 roundtrip 测试。
export async function insertMaterialWps(host, client, id) {
  const m = await client.getMaterial(id)
  const {body, warnings} = ingestCapture({version: 1, source: 'selection', text: m.text, html: m.html, losses: []})
  const text = body.content.map(b => blockText(b)).join('\n')
  host.insertText(text)
  return {title: m.title, warnings: [...warnings, 'WPS JS 插入为文本；原生公式/表格请经 DOCX 往返（共享引擎导出）'], material: id}
}
function blockText(node) {
  if (node.type === 'text') return node.text || ''
  if (node.type === 'math') return node.attrs?.latex || ''
  return (node.content || []).map(blockText).join(node.type === 'paragraph' || node.type === 'heading' ? '' : '\n')
}
