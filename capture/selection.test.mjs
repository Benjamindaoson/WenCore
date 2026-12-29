import {test} from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'
import {findPurify,selectionCode,ingestReplica,richFixture,fixtureStyle,assertFidelity} from './fixtures.mjs'

const edge = process.env.WEN_EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const chrome = process.env.WEN_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const browser = existsSync(edge) ? edge : (existsSync(chrome) ? chrome : null)
const purifyPath = findPurify()
const purifyCode = purifyPath ? readFileSync(purifyPath,'utf8') : ''

// Run a fixture body in headless browser, select #fixture contents, capture, and
// (when DOMPurify is available) replay ingest. Returns {capture, sanitized, warnings}.
function runFixture(fixtureBody, selectScript) {
  const dir = mkdtempSync(join(tmpdir(),'wen-cap-'))
  const page = `<!doctype html><meta charset="utf-8">
<style>${fixtureStyle}</style>
<div id="fixture">${fixtureBody}</div>
<script>${purifyCode}</script>
<script>${selectionCode}</script>
<script>${ingestReplica}</script>
<script>
${selectScript || `
const f=document.getElementById('fixture')
const r=document.createRange(); r.selectNodeContents(f)
getSelection().addRange(r)
`}
const x=captureSelection()
let sanitized=null, warnings=[]
if (typeof DOMPurify!=='undefined' && !x.error) {
  try { sanitized=ingestReplica(x.html, warnings) } catch(e){ warnings.push('REPLICA_ERROR:'+e.message) }
}
const out=document.createElement('script')
out.id='out'; out.type='application/json'
out.textContent=JSON.stringify({capture:x,sanitized,warnings}).replace(/<\\//g,'<\\\\/')
document.body.append(out)
</script>`
  try {
    const pagePath = join(dir,'page.html')
    writeFileSync(pagePath,page)
    const output = execFileSync(browser,['--headless','--no-first-run','--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND','--user-data-dir='+dir,'--dump-dom',
      pathToFileURL(pagePath).href],
      {encoding:'utf8',timeout:30000,windowsHide:true,stdio:['ignore','pipe','pipe']})
    const m = output.match(/<script[^>]*id="out"[^>]*>([\s\S]*?)<\/script>/)
    assert.ok(m,'capture output script not found in dumped DOM')
    return JSON.parse(m[1])
  } finally {
    rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200})
  }
}

test('MV3 privileges',()=>{
  const manifest = JSON.parse(readFileSync(new URL('./extension/manifest.json',import.meta.url)))
  assert.equal(manifest.manifest_version,3)
  assert.deepEqual(manifest.permissions,['activeTab','scripting'])
  assert.equal(manifest.host_permissions,undefined)
})

test('Edge selection boundaries, TeX, formatting and unsafe elements',{skip:!existsSync(edge)},()=>{
  const dir=mkdtempSync(join(tmpdir(),'wen-edge-'))
  const page=`<!doctype html><meta charset="utf-8"><p>外部<b onclick="bad()">选中</b><span data-latex="x^2">x²</span><a href="javascript:bad()">链接</a><i hidden>隐藏</i>末尾</p>
  <script>
  ${selectionCode}
  const p=document.querySelector('p')
  const range=document.createRange()
  range.setStart(p.firstChild,2)
  range.setEnd(p.lastChild,1)
  getSelection().addRange(range)
  const x=captureSelection()
  document.body.textContent=x.html.includes('data-latex="x^2"') && x.html.includes('font-weight: 700') &&
    !/外部|尾|onclick|javascript:|隐藏/.test(x.html) && x.text.includes('选中') && x.html.includes('末') &&
    x.losses.length>=2 ? 'PASS_CAPTURE' : JSON.stringify(x)
  </script>`
  try {
    const output=execFileSync(edge,['--headless','--no-first-run','--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND','--user-data-dir='+dir,'--dump-dom',
      'data:text/html;base64,'+Buffer.from(page).toString('base64')],
      {encoding:'utf8',timeout:20000,windowsHide:true,stdio:['ignore','pipe','pipe']})
    assert.match(output,/<body>PASS_CAPTURE<\/body>/)
  } finally {
    rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200})
  }
})

test('rich fidelity survives ingest-equivalent sanitize',{skip:!browser||!purifyPath},()=>{
  const {capture,sanitized,warnings} = runFixture(richFixture)
  assertFidelity(assert,capture,sanitized,warnings)
})

test('partial and TeX-less math report losses',{skip:!browser},()=>{
  const fixture = `<p>前<span class="katex"><span class="katex-mathml"><math><semantics><annotation encoding="application/x-tex">z^2</annotation></semantics></math></span><span class="katex-html">z²</span></span>后</p>
  <p><span class="katex"><span class="katex-html">无源码</span></span></p>`
  const select = `
const f=document.getElementById('fixture')
const html=f.querySelector('.katex-html')
const r=document.createRange()
r.setStart(html.firstChild,0); r.setEnd(html.firstChild,1)
getSelection().addRange(r)
`
  const partial = runFixture(fixture, select)
  assert.ok(!partial.capture.error)
  assert.ok(partial.capture.losses.includes('部分公式仅保留选中文本'))
  const whole = runFixture(fixture)
  assert.ok(!whole.capture.error)
  assert.ok(whole.capture.losses.includes('公式缺少 TeX 源码，仅保留文本'))
})