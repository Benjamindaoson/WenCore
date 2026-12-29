// office/shared/engine-entry.mjs — 共享引擎唯一清单（WenOffice 全局）。
// office/site/build.mjs（官网在线工具）与 office/plugin-build.mjs（Word/WPS 插件）
// 都从这里打包，保证三端函数集合一致；导出引擎 = src/publish.ts renderPublication。
import katex from 'katex'
export {katex}
export {validateCapture, captureFromText, captureFromHtml} from './capture.mjs'
export {parseServiceUrl, createWenAssetClient, wenDocFromCapture} from './wenasset.mjs'
export {schema, sanitizeHtml, htmlToWenDoc, textToWenDoc, ingestCapture, wenDocToDom} from './ingest.mjs'
export {parseMarkdown, markdownToWenDoc} from './markdown.mjs'
export {checkQuality, formatIssues} from './quality.mjs'
export {convertWenDoc, convertCapture, convertMarkdown, mergeAnswers, downloadBytes} from './convert.mjs'
export {repairTables} from './repair.mjs'
export {sourceFromCapture, traceText, findMaterialProvenance} from './trace.mjs'
export {renderPublication} from '../../src/publish.ts'