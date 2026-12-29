// office/shared/convert.mjs — 共享转换入口：WenDoc / capture / Markdown → DOCX/HTML。
// 唯一导出引擎 = 本 worktree src/publish.ts renderPublication（不另写不兼容导出）。
// 本模块只在有 DOM 的环境运行；Node 侧测试经无头 Chrome 走同一 bundle（bench 已验证路径）。
import {renderPublication} from '../../src/publish.ts'
import {wenDocToDom, ingestCapture} from './ingest.mjs'
import {markdownToWenDoc} from './markdown.mjs'
import {captureFromText} from './capture.mjs'
import {checkQuality} from './quality.mjs'

// convertWenDoc({title, body, format}) → {bytes, losses, quality}
// format: 'docx' | 'html'（在线工具当前只需这两种；publish.ts 其余格式保持可用）。
export function convertWenDoc({title, body, format = 'docx'}) {
  const dom = wenDocToDom(body)
  const {bytes, losses} = renderPublication(format, title || '文枢文档', dom)
  const quality = checkQuality({body, warnings: losses, title})
  return {bytes, losses, quality}
}

// convertCapture(input, {title, format})：capture/v1 → 摄取 → 转换。
export function convertCapture(input, {title, format = 'docx'} = {}) {
  const {body, warnings} = ingestCapture(input)
  const r = convertWenDoc({title, body, format})
  return {...r, body, warnings, quality: checkQuality({body, warnings: [...warnings, ...r.losses], title})}
}

// convertMarkdown(md, {title, format})：Markdown → WenDoc → 转换。
export function convertMarkdown(md, {title, format = 'docx'} = {}) {
  const {body, warnings} = markdownToWenDoc(md)
  const r = convertWenDoc({title, body, format})
  return {...r, body, warnings, quality: checkQuality({body, warnings: [...warnings, ...r.losses], title})}
}

// mergeAnswers(answers)：多回答合并。answers: [{title?, text?, html?, md?, source?}]
// 每份回答独立摄取为 WenDoc 片段，按顺序拼接为一份文档；每份前插一个二级标题标注来源，
// 来源记入 sources（来源回溯）。返回 {body, sources, warnings}。
export function mergeAnswers(answers) {
  if (!Array.isArray(answers) || !answers.length) throw Error('没有可合并的回答')
  const content = [], sources = [], warnings = []
  answers.forEach((a, i) => {
    const label = String(a?.title || '回答 ' + (i + 1))
    let body, ws = []
    if (a?.md) { const r = markdownToWenDoc(a.md); body = r.body; ws = r.warnings }
    else if (a?.html) { const r = ingestCapture({version: 1, source: 'ai', text: a.text || '', html: a.html, losses: []}); body = r.body; ws = r.warnings }
    else if (a?.text) { const r = ingestCapture(captureFromText(a.text, 'ai')); body = r.body; ws = r.warnings }
    else throw Error('回答 ' + (i + 1) + ' 缺少内容（text/html/md 至少一项）')
    content.push({type: 'heading', attrs: {level: 2}, content: [{type: 'text', text: label}]})
    content.push(...body.content)
    sources.push({platform: String(a?.source || 'AI 回答'), url: String(a?.url || ''), at: new Date().toISOString(), label})
    warnings.push(...ws, ...(a?.losses || []).map(String))
  })
  return {body: {type: 'doc', content}, sources, warnings}
}

// downloadBytes：浏览器本地下载（不经过任何服务器）。
export function downloadBytes(bytes, filename, mime = 'application/octet-stream') {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([bytes], {type: mime}))
  a.download = String(filename).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 120)
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}