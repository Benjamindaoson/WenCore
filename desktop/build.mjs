// Stage the standalone desktop app and optionally run electron-builder.
import {copyFileSync, mkdirSync, readdirSync, rmSync, existsSync, readFileSync, cpSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {execFileSync} from 'node:child_process'

const here = resolve('desktop')
const root = resolve('.')
const stage = join(here, 'stage')
rmSync(stage, {recursive: true, force: true})
mkdirSync(stage, {recursive: true})
const put = (rel, src = join(root, rel)) => {
  const target = join(stage, rel)
  mkdirSync(join(target, '..'), {recursive: true})
  copyFileSync(src, target)
}
put('server.mjs')
put('storage/fts.mjs')
put('storage/gc.mjs')
put('storage/materials.mjs')
put('storage/books.mjs')
put('storage/shelf.mjs')
put('storage/assets.mjs')
put('ai/adapter.mjs')
put('ai/diff.mjs')
put('ai/audit.mjs')
put('capture/cfhtml.mjs')
if (!existsSync(join(root, 'capture', 'WenPaste.exe'))) {
 execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -Path '${join(root, 'capture', 'WenPaste.cs')}' -OutputAssembly '${join(root, 'capture', 'WenPaste.exe')}' -OutputType ConsoleApplication`], {stdio: 'inherit'})
}
put('capture/WenPaste.exe')
cpSync(join(root, 'extension'), join(stage, 'extension'), {recursive: true})
cpSync(join(root, 'native-host'), join(stage, 'native-host'), {recursive: true})
execFileSync(process.execPath, [join(root, 'office', 'plugin-build.mjs')], {stdio: 'inherit'})
execFileSync(process.execPath, [join(root, 'office', 'site', 'build.mjs')], {stdio: 'inherit'})
cpSync(join(root, 'office'), join(stage, 'office'), {recursive: true})
put('src/index.html')
put('src/theme.css')
put('dist/app.js')
put('dist/app.css')
for (const f of readdirSync(join(root, 'dist')))
  if (/^[\w.-]+\.(woff2?|ttf)$/.test(f)) put('dist/' + f)
put('THIRD_PARTY_NOTICES.txt')
put('sbom.json', join(root, 'docs', 'sbom.json'))
put('pnpm-lock.yaml')
mkdirSync(join(stage, 'assets'), {recursive: true})
copyFileSync(join(here, 'assets', 'icon.ico'), join(stage, 'assets', 'icon.ico'))
copyFileSync(join(here, 'main.mjs'), join(stage, 'main.mjs'))
// PDF.js and @xmldom are runtime dependencies of the dynamically imported
// reading engine. Bundle them so the installed app needs no node_modules.
mkdirSync(join(stage, 'reading'), {recursive: true})
execFileSync(process.execPath, [
  join(root, 'node_modules', 'esbuild', 'bin', 'esbuild'),
  join(root, 'reading', 'engine.mjs'), '--bundle', '--platform=node',
  '--format=esm', '--target=node24', '--log-level=warning',
  '--outfile=' + join(stage, 'reading', 'engine.mjs')
], {stdio: 'inherit'})
copyFileSync(join(root, 'node_modules', 'pdfjs-dist', 'legacy', 'build', 'pdf.worker.min.mjs'), join(stage, 'reading', 'pdf.worker.mjs'))
cpSync(join(root, 'node_modules', 'pdfjs-dist', 'cmaps'), join(stage, 'reading', 'cmaps'), {recursive: true})
cpSync(join(root, 'node_modules', 'pdfjs-dist', 'standard_fonts'), join(stage, 'reading', 'standard_fonts'), {recursive: true})
mkdirSync(join(stage, 'verify'), {recursive: true})
execFileSync(process.execPath, [
  join(root, 'node_modules', 'esbuild', 'bin', 'esbuild'),
  join(root, 'verify', 'engine.mjs'), '--bundle', '--platform=node',
  '--format=esm', '--target=node24', '--log-level=warning',
  '--outfile=' + join(stage, 'verify', 'engine.mjs')
], {stdio: 'inherit'})
// Guard: every relative import of the staged server must exist in stage.
const srv = readFileSync(join(stage, 'server.mjs'), 'utf8')
for (const m of srv.matchAll(/(?:from\s+|import\()\s*'\.\/([^']+)'/g))
  if (!existsSync(join(stage, m[1]))) throw Error('stage missing module: ' + m[1])
const manifest = {
  name: 'wencore',
  productName: 'WenCore',
  version: '0.4.0',
  description: '文枢 WenCore —— 文档领域的剪映',
  main: 'main.mjs',
  author: 'WenCore',
  license: 'MIT'
}
import {writeFileSync} from 'node:fs'
writeFileSync(join(stage, 'package.json'), JSON.stringify(manifest, null, 2))
console.log('staged', stage)
if (process.argv.includes('--dist')) {
  const cli = join(here, 'node_modules', 'electron-builder', 'out', 'cli', 'cli.js')
  if (!existsSync(cli)) throw Error('electron-builder not installed; run pnpm install in desktop/')
  execFileSync(process.execPath, [cli, '--win', 'nsis', '--config', join(here, 'electron-builder.yml')],
    {cwd: here, stdio: 'inherit'})
}
