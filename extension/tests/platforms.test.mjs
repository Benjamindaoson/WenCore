// Platform fixture tests: real headless-browser DOM, extension's exact engine +
// adapter files, genuine Range selection, ingest-equivalent sanitize replay.
// Fixtures simulate each platform's public DOM hooks (no logged-in real pages
// available here — recorded in reports/wb-extension-evidence.json).
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,readFileSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {createRequire} from 'node:module'
import {findPurify,ingestReplica} from '../../capture/fixtures.mjs'
import {platforms} from './platform-fixtures.mjs'
const require = createRequire(import.meta.url)

const here = fileURLToPath(new URL('.',import.meta.url))
const extDir = join(here,'..')
const edge = process.env.WEN_EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const chrome = process.env.WEN_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const browser = existsSync(edge) ? edge : (existsSync(chrome) ? chrome : null)
const purifyPath = findPurify()
const purifyCode = purifyPath ? readFileSync(purifyPath,'utf8') : ''
const engineSelection = readFileSync(join(extDir,'engine','selection.js'),'utf8')
const engineMessage = readFileSync(join(extDir,'engine','message.js'),'utf8')
const adapterIds = ['chatgpt','gemini','deepseek','kimi','qwen','claude','doubao','generic']
const adapterCode = adapterIds.map(id=>readFileSync(join(extDir,'adapters',id+'.js'),'utf8')).join('\n')

function runPage({hostname='fixture.test', body, selectScript, engine='both'}){
  const dir = mkdtempSync(join(tmpdir(),'wen-plat-'))
  const page = `<!doctype html><meta charset="utf-8">
<div id="fixture">${body}</div>
<script>${purifyCode}</script>
<script>${adapterCode}</script>
<script>${engineSelection}</script>
<script>${engineMessage}</script>
<script>${ingestReplica}</script>
<script>
// Adapter detect() reads location.hostname; file:// has none, so tests inject a
// stub location for detect only. Engines use the real document/Range.
const stubLocation = {hostname:${JSON.stringify(hostname)}, href:'https://'+${JSON.stringify(hostname)}+'/chat/test'}
for (const a of Object.values(WenAdapters)) {
  const d = a.detect.bind(a)
  a.detect = (loc,doc) => d(stubLocation,doc)
}
const adapter = Object.values(WenAdapters).find(a=>{try{return a.detect(stubLocation,document)}catch{return false}}) || WenAdapters.generic
// Engines record origin from this explicit test location when present;
// window.location itself is non-configurable; declaring location at classic-script
// top level is illegal in Chrome.
globalThis.__WEN_LOCATION__ = stubLocation
${selectScript}
const out = {adapterId: adapter.id}
if (${JSON.stringify(engine)} !== 'message') {
  const x = captureSelection(adapter)
  out.selection = x
  if (!x.error) { const w=[]; try { out.selectionSanitized = ingestReplica(x.html,w) } catch(e){ w.push('REPLICA_ERROR:'+e.message) }; out.selectionWarnings = w }
}
if (${JSON.stringify(engine)} !== 'selection') {
  const m = captureMessage(adapter,'selection-message')
  out.message = m
  if (!m.error) { const w=[]; try { out.messageSanitized = ingestReplica(m.html,w) } catch(e){ w.push('REPLICA_ERROR:'+e.message) }; out.messageWarnings = w }
  out.last = captureMessage(adapter,'last')
}
const o=document.createElement('script'); o.id='out'; o.type='application/json'
o.textContent=JSON.stringify(out).replace(/<\\//g,'<\\\\/')
document.body.append(o)
</script>`
  try {
    const pagePath = join(dir,'page.html')
    writeFileSync(pagePath,page)
    const output = execFileSync(browser,['--headless','--no-first-run','--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND','--user-data-dir='+dir,'--dump-dom',
      pathToFileURL(pagePath).href],
      {encoding:'utf8',timeout:30000,windowsHide:true,stdio:['ignore','pipe','pipe']})
    const m = output.match(/<script[^>]*id="out"[^>]*>([\s\S]*?)<\/script>/)
    if (!m && process.env.WEN_DEBUG_PAGE) writeFileSync(join(process.env.WEN_DEBUG_PAGE,'page-debug.html'),page), writeFileSync(join(process.env.WEN_DEBUG_PAGE,'dom-debug.html'),output)
    assert.ok(m,'output script not found in dumped DOM')
    return JSON.parse(m[1])
  } finally {
    rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200})
  }
}

const selectAssistant = `
const msgs = adapter.messages(document)
const target = msgs[msgs.length-1]
const r=document.createRange(); r.selectNodeContents(target)
getSelection().addRange(r)
`

function assertLayers(a, cap, sanitized, warnings, {platform, role, messageIndex}){
  a.ok(!cap.error, 'capture error: '+JSON.stringify(cap))
  a.equal(cap.version,1)
  a.ok(typeof cap.text==='string' && cap.text.length>0)
  a.ok(!warnings.some(w=>w.startsWith('REPLICA_ERROR')), warnings.join('|'))
  // editable layer survives ingest-equivalent sanitize
  a.ok(sanitized.includes('<h2>'), 'missing h2')
  a.match(sanitized,/<strong>加粗<\/strong>/)
  a.match(sanitized,/<em>斜体<\/em>/)
  a.match(sanitized,/<u>下划线<\/u>/)
  a.ok(sanitized.includes('data-latex="E=mc^2"'), 'missing tex')
  a.match(sanitized,/rowspan="2"/)
  a.match(sanitized,/<pre><code>def f\(\):\n    return 42<\/code><\/pre>/)
  a.ok(sanitized.includes('[图片 外部图]'))
  a.ok(!/example\.test|隐藏/.test(sanitized))
  // losses are explicit, never silent
  a.ok(cap.losses.includes('外部图片未嵌入'))
  a.ok(cap.losses.includes('已移除链接地址'))
  a.ok(cap.losses.includes('已跳过隐藏或受限内容'))
  // v2 layers: raw HTML + style metadata + visual metadata + origin
  a.ok(typeof cap.rawHtml==='string' && cap.rawHtml.includes('katex'), 'rawHtml missing katex source')
  a.ok(Array.isArray(cap.styleMap) && cap.styleMap.length>0)
  a.ok(cap.styleMap.every(s=>s.rect && typeof s.rect.w==='number'))
  a.equal(cap.visual.kind,'metadata')
  a.ok(Array.isArray(cap.visual.selectionRects))
  a.equal(cap.origin.platform,platform)
  a.equal(cap.origin.url,'https://'+platforms.find(p=>p.id===platform).hostname+'/chat/test')
  if (messageIndex != null) a.equal(cap.origin.messageIndex,messageIndex)
  if (role) a.equal(cap.origin.role,role)
}

for (const p of platforms) {
  test(`platform ${p.id}: selection + whole-message capture with real DOM`,{skip:!browser||!purifyPath},()=>{
    const out = runPage({hostname:p.hostname, body:p.body, selectScript:selectAssistant})
    assert.equal(out.adapterId,p.id,'adapter detect mismatch')
    assertLayers(assert,out.selection,out.selectionSanitized,out.selectionWarnings,
      {platform:p.id, messageIndex:p.targetIndex})
    assertLayers(assert,out.message,out.messageSanitized,out.messageWarnings,
      {platform:p.id, role:p.role, messageIndex:p.targetIndex})
    assert.equal(out.message.source,'message')
    // 'last' mode picks the final message without any selection
    assert.ok(!out.last.error)
    assert.equal(out.last.origin.messageIndex,p.targetIndex)
  })
}

test('generic fallback on unknown site: selection works, message degrades to main block',{skip:!browser||!purifyPath},()=>{
  const body = `<main><h2>普通文章</h2><p>正文<span style="font-weight:700">加粗</span>。</p></main>`
  const out = runPage({hostname:'example.org', body, selectScript:`
const r=document.createRange(); r.selectNodeContents(document.querySelector('main'))
getSelection().addRange(r)
`})
  assert.equal(out.adapterId,'generic')
  assert.ok(!out.selection.error)
  assert.equal(out.selection.origin.platform,'generic')
  assert.ok(out.selectionSanitized.includes('<strong>加粗</strong>'))
  assert.ok(!out.message.error)
  assert.equal(out.message.origin.messageIndex,0)
  assert.ok(out.message.text.includes('普通文章'))
})

test('adapter failure never loses selection data (R14)',{skip:!browser||!purifyPath},()=>{
  const out = runPage({hostname:'chatgpt.com', body:platforms[0].body, selectScript:`
// Simulate a broken adapter: detect throws, messages throws.
const broken = {id:'chatgpt', detect(){throw Error('DOM changed')}, messages(){throw Error('DOM changed')}}
const r=document.createRange(); r.selectNodeContents(document.querySelector('[data-message-author-role="assistant"]'))
getSelection().addRange(r)
const brokenResult = captureSelection(broken)
const outEl=document.createElement('script');outEl.id='out';outEl.type='application/json'
outEl.textContent=JSON.stringify({adapterId:'broken',selection:brokenResult}).replace(/<\\//g,'<\\\\/')
document.body.append(outEl)
`})
  // runPage appends its own out script too; the first one wins in the regex.
  assert.ok(!out.selection.error, JSON.stringify(out.selection))
  assert.equal(out.selection.origin.platform,'generic')
  assert.ok(out.selection.losses.includes('平台适配器识别失败，按通用页面记录来源'))
  assert.ok(out.selection.html.includes('data-latex="E=mc^2"'))
})

test('MV3 manifest: minimal permissions, fixed key, no host_permissions',()=>{
  const manifest = JSON.parse(readFileSync(join(extDir,'manifest.json'),'utf8'))
  assert.equal(manifest.manifest_version,3)
  assert.deepEqual(manifest.permissions,['activeTab','scripting','nativeMessaging','storage'])
  assert.equal(manifest.host_permissions,undefined)
  assert.equal(manifest.background,undefined)
  assert.equal(manifest.content_scripts,undefined)
  assert.ok(typeof manifest.key==='string' && manifest.key.length>100)
  // fixed extension id derives from the pinned public key
  const {createHash} = require('node:crypto')
  const der = Buffer.from(manifest.key,'base64')
  const id = [...createHash('sha256').update(der).digest().subarray(0,16)]
    .map(b=>String.fromCharCode(97+(b>>4))+String.fromCharCode(97+(b&15))).join('')
  assert.equal(id,'nphofclldjadeebjpjkhobmebakijdbn')
})
