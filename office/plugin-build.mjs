// office/plugin-build.mjs — Word/WPS 插件构建（本地生成，不发布）。
// 产物（office/<kind>/dist/，gitignore 不忽略，随分支提交供实机侧载）：
//   engine.js            共享引擎 IIFE（WenOffice 全局，与官网在线工具同一清单）
//   taskpane.bundle.js   taskpane.js + 宿主适配（host.mjs）打包
//   taskpane.html        原样复制（引用上述两个脚本）
//   manifest.xml / ribbon.xml / assets/* 原样复制
// 用法：node office/plugin-build.mjs
import {readFileSync, writeFileSync, mkdirSync, copyFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'

const root = fileURLToPath(new URL('..', import.meta.url))
const engine = await build({
  bundle: true, platform: 'browser', target: 'es2020', format: 'iife', globalName: 'WenOffice',
  write: false, entryPoints: [join(root, 'office/shared/engine-entry.mjs')],
  logLevel: 'silent'
})
const engineJs = engine.outputFiles[0].text

for (const kind of ['word', 'wps']) {
  const srcDir = join(root, 'office', kind)
  const outDir = join(srcDir, 'dist')
  mkdirSync(join(outDir, 'assets'), {recursive: true})
  const pane = await build({
    bundle: true, platform: 'browser', target: 'es2020', format: 'iife',
    write: false, entryPoints: [join(srcDir, 'taskpane.js')],
    // 共享业务逻辑只经 WenOffice 全局（engine.js）调用，host.mjs 里的同名 import
    // 由插件映射到全局，避免同一引擎被打进 taskpane 两份（与官网在线工具同构）。
    plugins: [{
      name: 'shared-via-wenoffice',
      setup(b) {
        b.onResolve({filter: /^\.\.\/shared\/.*\.mjs$/}, () => ({path: 'wenoffice', namespace: 'wenoffice-global'}))
        b.onLoad({filter: /.*/, namespace: 'wenoffice-global'}, () => ({
          contents: 'const W = globalThis.WenOffice; export const ingestCapture=W.ingestCapture, wenDocToDom=W.wenDocToDom, convertWenDoc=W.convertWenDoc, wenDocFromCapture=W.wenDocFromCapture, sourceFromCapture=W.sourceFromCapture, traceText=W.traceText, checkQuality=W.checkQuality;',
          loader: 'js'
        }))
      }
    }],
    logLevel: 'silent'
  })
  writeFileSync(join(outDir, 'engine.js'), engineJs)
  writeFileSync(join(outDir, 'taskpane.bundle.js'), pane.outputFiles[0].text)
  copyFileSync(join(srcDir, 'taskpane.html'), join(outDir, 'taskpane.html'))
  for (const f of kind === 'word' ? ['manifest.xml'] : ['ribbon.xml']) copyFileSync(join(srcDir, f), join(outDir, f))
  for (const icon of ['icon-16.png', 'icon-32.png', 'icon-80.png']) copyFileSync(join(root, 'office/assets', icon), join(outDir, 'assets', icon))
  console.log('office/' + kind + '/dist：engine', engineJs.length, '+ taskpane', pane.outputFiles[0].text.length, '字节')
}