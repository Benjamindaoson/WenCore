// office/site/build.mjs — 官网在线工具构建（本地生成，不发布）。
// 基线 = origin/main:index.html（官网交互体验版，结构与示例数据原样保留，固化于 base.html）。
// 注入：1) 共享引擎 bundle（src/publish.ts + office/shared/*，esbuild 打包为 IIFE 全局 WenOffice）；
//       2) office/site/tools.js（工具 UI）。产物 office/site/dist/index.html 单文件可双击离线打开。
// 发行由 Kimi 负责；本脚本只写本 worktree 的 dist，不触碰生产官网。
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'

const root = fileURLToPath(new URL('../..', import.meta.url))
const siteDir = join(root, 'office/site')
const outDir = join(siteDir, 'dist')
mkdirSync(outDir, {recursive: true})

// 共享引擎入口：office/shared/engine-entry.mjs 是唯一引擎清单，
// 插件构建（office/plugin-build.mjs）复用同一份，保证三端函数集合一致。
const bundle = await build({
  bundle: true, platform: 'browser', target: 'es2020', format: 'iife', globalName: 'WenOffice',
  write: false, entryPoints: [join(root, 'office/shared/engine-entry.mjs')],
  logLevel: 'silent'
})
const engineJs = bundle.outputFiles[0].text
const toolsJs = readFileSync(join(siteDir, 'tools.js'), 'utf8')
const base = readFileSync(join(siteDir, 'base.html'), 'utf8').replace(/\s+$/, '')

// base.html 以 </script></html> 结尾（原页脚本闭合）。在闭合前插入引擎与工具脚本。
const marker = '</script></html>'
if (!base.endsWith(marker)) throw Error('base.html 结构与预期不符，拒绝注入')
const inject = '<\/script>\n<script>\n' + engineJs + '\n<\/script>\n<script>\n' + toolsJs + '\n<\/script></html>'
const html = base.slice(0, -marker.length) + inject
writeFileSync(join(outDir, 'index.html'), html)
console.log('office/site/dist/index.html', html.length, '字节（引擎', engineJs.length, '+ 工具', toolsJs.length, '）')