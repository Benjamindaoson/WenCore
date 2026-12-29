// office/serve.mjs — 插件本地静态服务（仅 127.0.0.1，开发侧载用，不发布）。
// 用法：node office/serve.mjs [word|wps] [port]（默认 word 8081，与 manifest.xml 一致）。
// 根目录 = office/<kind>/dist（office/plugin-build.mjs 产物）。只读、无目录穿越。
import {createServer} from 'node:http'
import {readFileSync, existsSync} from 'node:fs'
import {join, extname, normalize, sep} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))
const kind = process.argv[2] === 'wps' ? 'wps' : 'word'
const port = Number(process.argv[3] || 8081)
const dir = join(root, kind, 'dist')
if (!existsSync(join(dir, 'taskpane.html'))) {
  console.error('缺少 ' + dir + '/taskpane.html，请先运行 node office/plugin-build.mjs')
  process.exit(1)
}
const mime = {'.html': 'text/html', '.js': 'text/javascript', '.xml': 'application/xml', '.png': 'image/png'}
createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0])
  const rel = normalize(url === '/' ? '/taskpane.html' : url).replace(/^([/\\])+/, '')
  const file = join(dir, rel)
  if (!file.startsWith(dir + sep) || !existsSync(file) || !mime[extname(file)]) return res.writeHead(404).end()
  res.writeHead(200, {'Content-Type': mime[extname(file)] + '; charset=utf-8', 'Cache-Control': 'no-store'})
  res.end(readFileSync(file))
}).listen(port, '127.0.0.1', () => console.log('http://127.0.0.1:' + port + '/taskpane.html（' + kind + ' 插件，Ctrl+C 停止）'))