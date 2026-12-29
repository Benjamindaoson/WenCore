// 复用 src/publish.ts 的 renderPublication 出版适配器导出整书与第 2 章。
// renderPublication 依赖真实 DOM（el.rows、classList、KaTeX MathML 等），Node 侧无 DOM，
// 故沿用 bench/publish.test.mjs 的已验证路径：esbuild 打包 → 无头 Edge 渲染 → --dump-dom 取回字节。
// 用法：node book/export.mjs   （先运行 node book/build.mjs）
import {readFileSync, writeFileSync, mkdirSync, existsSync, rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'
import {pathToFileURL, fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {unzipSync, strFromU8} from 'fflate'
import {library} from '../server.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const project = JSON.parse(readFileSync(join(root, 'book/project.json'), 'utf8'))
const lib = library(join(root, project.storage))
const chapters = project.chapters.map(ch => ({...ch, doc: lib.get(ch.docId)}))
const cn = ['一', '二', '三', '四', '五', '六']

// 整书装配：书题 + 研发样本声明 + 篇标题（h1）；章内标题整体降一级，形成 篇—章—节 层级。
const shift = nodes => nodes.map(n => {
  const c = {...n}
  if (c.type === 'heading') c.attrs = {...c.attrs, level: Math.min(6, c.attrs.level + 1)}
  if (c.content) c.content = shift(c.content)
  return c
})
const p = text => ({type: 'paragraph', content: [{type: 'text', text}]})
const h1 = text => ({type: 'heading', attrs: {level: 1}, content: [{type: 'text', text}]})
const bookContent = [
  h1('动手学 AI Infra（研发样本）'),
  {type: 'blockquote', content: [p(project.disclaimer)]},
  p(`构建时间：${project.build.builtAt}；存储：${project.storage}；共 6 篇 26 章，第 2 章为完整样章，其余为框架占位。`),
  {type: 'horizontal_rule'}
]
for (const part of project.parts) {
  bookContent.push(h1(`第${cn[part.no - 1]}篇　${part.title}`))
  for (const no of part.chapters) bookContent.push(...shift(chapters.find(c => c.no === no).doc.body.content))
}
const ch02 = chapters.find(c => c.no === 2)
const targets = [
  {key: 'aiinfra-dev-sample', title: '动手学 AI Infra（研发样本）', body: {type: 'doc', content: bookContent}},
  {key: 'ch02-dev-sample', title: '第2章 计算机如何存储和处理神经网络（研发样本）', body: ch02.doc.body}
]

const tmp = join(tmpdir(), 'wen-book-export-' + Date.now())
mkdirSync(tmp, {recursive: true})
mkdirSync(join(root, 'book/out'), {recursive: true})
const entry = `
import {DOMSerializer} from 'prosemirror-model'
import {schema} from './book/schema.mjs'
import {renderPublication} from './src/publish.ts'
const targets = ${JSON.stringify(targets)}
function b64(bytes){let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode.apply(null,bytes.subarray(i,i+8192));return btoa(s)}
try{
  const out=[]
  for(const t of targets){
    const node=schema.nodeFromJSON(t.body);node.check()
    const main=document.createElement('main')
    main.append(DOMSerializer.fromSchema(schema).serializeFragment(node.content))
    for(const format of ['docx','epub','html','md']){
      const {bytes,losses}=renderPublication(format,t.title,main)
      out.push({key:t.key,format,b64:b64(bytes),losses})
    }
  }
  const pre=document.createElement('pre');pre.id='result'
  pre.textContent=JSON.stringify(out)
  const status=document.createElement('div');status.id='status';status.textContent='OK'
  document.body.replaceChildren(pre,status)
}catch(e){
  const status=document.createElement('div');status.id='status';status.textContent='ERR'
  const pre=document.createElement('pre');pre.id='error';pre.textContent=String(e&&e.stack||e)
  document.body.replaceChildren(status,pre)
}
`
try {
  await build({
    bundle: true, platform: 'browser', target: 'es2020', format: 'iife',
    outfile: join(tmp, 'bundle.js'),
    stdin: {resolveDir: root, contents: entry, loader: 'js'}
  })
  writeFileSync(join(tmp, 'page.html'), '<!doctype html><meta charset="utf-8"><body><script src="bundle.js"></script></body>')
  const edge = process.env.WEN_EDGE || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(existsSync)
  if (!edge) throw Error('未找到 Edge/Chrome，无法运行出版适配器')
  const dump = execFileSync(edge, ['--headless', '--no-first-run', '--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND', '--user-data-dir=' + join(tmp, 'profile'),
    '--dump-dom', pathToFileURL(join(tmp, 'page.html')).href],
  {encoding: 'utf8', timeout: 90000, maxBuffer: 256 * 1024 * 1024, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']})
  if (!/<div id="status">OK<\/div>/.test(dump)) {
    const err = /<pre id="error">([\s\S]*?)<\/pre>/.exec(dump)
    throw Error('页面导出失败：' + (err ? err[1] : dump.slice(0, 2000)))
  }
  const m = /<pre id="result">([\s\S]*?)<\/pre>/.exec(dump)
  if (!m) throw Error('未找到导出结果')
  const unescape = s => s.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&')
  const results = JSON.parse(unescape(m[1]))
  const checks = []
  const ok = (name, cond, detail = '') => { checks.push({name, pass: !!cond, detail}); if (!cond) console.error('FAIL ' + name + ' ' + detail) }
  for (const r of results) {
    const file = join(root, 'book/out', r.key + '.' + r.format)
    const bytes = Buffer.from(r.b64, 'base64')
    writeFileSync(file, bytes)
    console.log(`导出 ${r.key}.${r.format}：${bytes.length} 字节；差异 ${r.losses.length} 项`)
    const text = bytes.toString('utf8')
    if (r.format === 'docx') {
      const zip = unzipSync(new Uint8Array(bytes))
      const doc = strFromU8(zip['word/document.xml'])
      ok(r.key + '.docx 包结构', ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/_rels/document.xml.rels'].every(k => zip[k]))
      ok(r.key + '.docx 表格', doc.includes('<w:tbl>'))
      ok(r.key + '.docx 代码文本', doc.includes('np.arange') && doc.includes('np.finfo'))
      ok(r.key + '.docx 正文', doc.includes('行主序') && doc.includes('HBM'))
      const omml = (doc.match(/<m:oMath/g) || []).length
      const fallback = (doc.match(/\\\(/g) || []).length
      ok(r.key + '.docx 公式', omml + fallback > 0, `OMML ${omml} 个，LaTeX 回退 ${fallback} 处`)
    } else if (r.format === 'epub') {
      ok(r.key + '.epub mimetype 未压缩在首位', bytes[8] === 0 && strFromU8(new Uint8Array(bytes.slice(30, 58))) === 'mimetypeapplication/epub+zip')
      const zip = unzipSync(new Uint8Array(bytes))
      const opf = strFromU8(zip['book.opf']), body = strFromU8(zip['body.xhtml'])
      ok(r.key + '.epub container→OPF', strFromU8(zip['META-INF/container.xml']).includes('book.opf'))
      ok(r.key + '.epub OPF 元数据', opf.includes('<dc:title>') && opf.includes('<spine>') && opf.includes('properties="nav"'))
      ok(r.key + '.epub 正文代码/公式', body.includes('np.arange') && (body.includes('<math') || body.includes('\\(')))
    } else if (r.format === 'html') {
      ok(r.key + '.html 内容', text.includes('np.arange') && (text.includes('<math') || text.includes('\\(')) && /<h[12]/.test(text))
    } else {
      ok(r.key + '.md 内容', text.includes('```') && text.includes('$') && /^#{1,2} /m.test(text))
    }
  }
  writeFileSync(join(root, 'book/out/verify-node.json'), JSON.stringify({
    at: new Date().toISOString(),
    exports: results.map(r => ({file: r.key + '.' + r.format, losses: r.losses})),
    checks
  }, null, 2) + '\n')
  const failed = checks.filter(c => !c.pass)
  console.log(`Node 侧检查 ${checks.length - failed.length}/${checks.length} 通过；详见 book/out/verify-node.json`)
  if (failed.length) process.exitCode = 1
} finally {
  rmSync(tmp, {recursive: true, force: true, maxRetries: 6, retryDelay: 200})
}
