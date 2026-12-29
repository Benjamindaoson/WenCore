// office/shared/capture.mjs — capture/v1 唯一校验/归一化入口（浏览器与 Node 同源）。
// 契约与 capture/README.md、capture/extension/selection.js、capture/cfhtml.mjs 一致：
//   {version:1, source:'selection'|'clipboard'|'ai'|'markdown', text:string, html:string, losses:string[]}
// 所有入口（Word 插件 / WPS 插件 / 官网在线工具 / 文枢前端）导入外部内容都必须先过这里；
// 字段一律视为不可信数据。本模块不执行、不展示原始 HTML，只做结构校验与限额。
export const CAPTURE_VERSION = 1
export const CAPTURE_SOURCES = new Set(['selection', 'clipboard', 'ai', 'markdown'])
export const MAX_CAPTURE_BYTES = 4194304 // 与扩展 4 MiB 上限一致
export const MAX_CONTENT_CHARS = 6000000 // 与编辑器 ingest / materials MAX_CONTENT 一致

// validateCapture：返回 {ok:true,payload} 或 {ok:false,error}。不抛异常，便于 UI 分支。
export function validateCapture(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {ok: false, error: '捕获内容不是对象'}
  if (input.version !== CAPTURE_VERSION) return {ok: false, error: '不支持的 capture 版本（需要 version:1）'}
  if (!CAPTURE_SOURCES.has(input.source)) return {ok: false, error: '未知 capture 来源'}
  if (typeof input.text !== 'string' || typeof input.html !== 'string') return {ok: false, error: 'capture 缺少 text/html 字符串'}
  if (!input.html && !input.text) return {ok: false, error: 'capture 内容为空'}
  if (input.html.length + input.text.length > MAX_CONTENT_CHARS) return {ok: false, error: '内容过大，请分章导入'}
  const losses = Array.isArray(input.losses) ? input.losses.map(String) : []
  const payload = {version: 1, source: input.source, text: input.text, html: input.html, losses}
  if (new TextEncoder().encode(JSON.stringify(payload)).length > MAX_CAPTURE_BYTES) return {ok: false, error: 'capture 超过 4 MiB 上限'}
  return {ok: true, payload}
}

// captureFromText：纯文本（AI 回答 / Markdown 原文）→ capture/v1。不做结构解析，
// 解析由 ingest.mjs（HTML）或 markdown.mjs 负责；这里只保证协议一致。
export function captureFromText(text, source = 'ai', losses = []) {
  return {version: 1, source, text: String(text ?? ''), html: '', losses: losses.map(String)}
}

// captureFromHtml：HTML 片段 → capture/v1（text 缺省时由调用方提供纯文本对照）。
export function captureFromHtml(html, text = '', source = 'ai', losses = []) {
  return {version: 1, source, text: String(text ?? ''), html: String(html ?? ''), losses: losses.map(String)}
}