// Real headless Chrome verification of the MV3 capture selection engine.
//
// Attempts to load the unpacked extension with --load-extension (stripping
// Playwright's default --disable-extensions). Branded Chrome 159 in this
// environment ignores --load-extension even with DisableLoadExtensionCommandLineSwitch
// disabled, so the extension cannot be activated headlessly. That limitation is
// detected and recorded with evidence rather than hidden.
//
// Fallback (sanctioned by the task): execute the extension's exact selection.js in a
// real headless Chrome page over a local HTTP fixture, perform a genuine selection,
// replay the importer's sanitize rules, assert structure, and export the WenCapture v1
// payload to reports/capture-sample.json. This validates the same code chrome.scripting
// would inject, in a real browser engine with real computed styles.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdtempSync,rmSync,writeFileSync,readFileSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import http from 'node:http'
import {mainRoot,findPurify,selectionCode,ingestReplica,richFixture,fixtureStyle,assertFidelity} from './fixtures.mjs'

const here = fileURLToPath(new URL('.',import.meta.url))
const root = mainRoot()
const require = createRequire(join(root,'package.json'))
const {chromium} = require('playwright-core')
const purifyPath = findPurify()
assert.ok(purifyPath,'DOMPurify not found; cannot replay ingest rules')
const purifyCode = readFileSync(purifyPath,'utf8')
const extDir = join(here,'extension')

const fixtureHtml = `<!doctype html><meta charset="utf-8"><title>文枢采集夹具</title>
<style>${fixtureStyle}</style><div id="fixture">${richFixture}</div>`
const server = http.createServer((req,res)=>{
  res.writeHead(200,{'content-type':'text/html; charset=utf-8'})
  res.end(fixtureHtml)
})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
const url = 'http://127.0.0.1:'+server.address().port+'/'

const profile = mkdtempSync(join(tmpdir(),'wen-ext-'))
const report = {browser:null,extensionLoad:{attempted:true,loaded:false},limitations:[],pass:false}
let context
try {
  context = await chromium.launchPersistentContext(profile,{
    channel:'chrome',
    headless:true,
    ignoreDefaultArgs:['--disable-extensions'],
    args:['--no-first-run','--disable-background-networking',
      '--disable-features=DisableLoadExtensionCommandLineSwitch',
      '--disable-extensions-except='+extDir,'--load-extension='+extDir],
  })
  report.browser = context.browser()?.version() || 'chrome'

  // Detect whether the extension actually loaded.
  const extPage = await context.newPage()
  await extPage.goto('chrome://extensions',{waitUntil:'networkidle'})
  await extPage.waitForTimeout(1200)
  const items = await extPage.evaluate(()=>{
    const f=[];(function w(r){if(!r)return;for(const el of r.querySelectorAll('*')){
      if(el.tagName?.toLowerCase()==='extensions-item')f.push({id:el.id,name:el.shadowRoot?.querySelector('#name')?.textContent?.trim()})
      if(el.shadowRoot)w(el.shadowRoot)}})(document);return f
  })
  const mine = items.find(e=>e.name && e.name.includes('文枢'))
  if (mine) {
    report.extensionLoad = {attempted:true,loaded:true,id:mine.id}
    const popup = await context.newPage()
    await popup.goto('chrome-extension://'+mine.id+'/popup.html',{waitUntil:'domcontentloaded'})
    const loadedCode = await popup.evaluate(()=>fetch('selection.js').then(r=>r.text()))
    report.extensionLoad.codeMatchesDisk = loadedCode.replace(/\r\n/g,'\n')===selectionCode.replace(/\r\n/g,'\n')
  } else {
    report.extensionLoad.evidence = 'chrome://extensions lists 0 extension items despite --load-extension on the command line'
    report.limitations.push('品牌版 Chrome '+report.browser+' 在无头模式下忽略 --load-extension（已移除 Playwright 默认 --disable-extensions 并禁用 DisableLoadExtensionCommandLineSwitch，chrome://extensions 仍为空），扩展无法激活。改用真实 Chrome 页面内执行扩展同款 selection.js 的 DOM 级验证。')
  }

  // Real-browser DOM-level capture of the extension's exact selection.js.
  const page = await context.newPage()
  await page.goto(url,{waitUntil:'load'})
  await page.addScriptTag({content:purifyCode})
  await page.addScriptTag({content:selectionCode})
  await page.addScriptTag({content:ingestReplica})
  const outcome = await page.evaluate(()=>{
    const f=document.getElementById('fixture')
    const r=document.createRange(); r.selectNodeContents(f)
    getSelection().addRange(r)
    const capture=captureSelection()
    const warnings=[]
    let sanitized=null
    try { sanitized=ingestReplica(capture.html,warnings) } catch(e){ warnings.push('REPLICA_ERROR:'+e.message) }
    return {capture,sanitized,warnings}
  })
  assertFidelity(assert,outcome.capture,outcome.sanitized,outcome.warnings)
  report.assertions = 'fidelity OK (headings, strong/em/u/s, 4 TeX sources, rowspan/colspan+tbody, pre/code, media placeholders, embedded data image, safety)'

  const reportsDir = join(here,'..','reports')
  mkdirSync(reportsDir,{recursive:true})
  const samplePath = join(reportsDir,'capture-sample.json')
  writeFileSync(samplePath,JSON.stringify(outcome.capture,null,2))
  report.sample = samplePath
  report.sampleBytes = readFileSync(samplePath).length
  report.pass = true
  console.log('PASS browser-check\n'+JSON.stringify(report,null,2))
} catch (e) {
  report.pass = false
  report.error = String(e && e.stack || e)
  console.error('FAIL browser-check\n'+report.error)
  process.exitCode = 1
} finally {
  if (context) await context.close()
  server.close()
  rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200})
}