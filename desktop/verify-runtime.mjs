// Runtime integration smoke on a staged/packaged app: reading + AI authorization.
import {_electron} from 'playwright-core'
import {writeFileSync, mkdirSync, copyFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
const root = resolve('.')
const exe = process.argv[2] || join(root, 'desktop', 'node_modules', 'electron', 'dist', 'electron.exe')
const appDir = process.argv[3] || join(root, 'desktop', 'stage')
const libDir = join(root, 'data', 'runtime-lib')
mkdirSync(libDir, {recursive: true})
copyFileSync(join(root, 'examples', 'Dev01', 'Dev01.pdf'), join(libDir, 'Dev01.pdf'))
copyFileSync(join(root, 'book', 'out', 'ch02-dev-sample.epub'), join(libDir, 'ch02.epub'))
const app = await _electron.launch({executablePath: exe, args: [appDir], env: {...process.env, WEN_DATA: join(root, 'data', 'runtime-lib'), WEN_USER_DATA: join(root, 'data', 'runtime-profile')}})
const results = []
const ok = (name, pass, detail='') => {results.push({name,pass,detail});console.log((pass?'PASS ':'FAIL ')+name+' '+detail)}
try {
  const win = await app.firstWindow()
  await win.waitForSelector('#title', {timeout: 30000})
  const u = new URL(await win.url())
  const base = u.origin, key = u.hash.slice(1)
  console.log('RUNTIME BASE', base, 'window', await win.url())
  const post = async (path, body) => {
    const r = await fetch(base + path, {method:'POST',headers:{'x-wen':key,origin:base,'content-type':'application/json'},body:JSON.stringify(body)})
    return {status:r.status,body:await r.text()}
  }
  const parsed = await post('/read-parse', {path: join(libDir, 'Dev01.pdf')})
  console.log('PDF RESPONSE', parsed.status, parsed.body.slice(0,120))
  let data = {}; try { data = JSON.parse(parsed.body) } catch {}
  ok('read-parse-pdf', parsed.status === 200 && data.kind === 'pdf' && data.pages?.length === 1 && data.text?.includes('KV Cache'), parsed.body.slice(0,160))
  const epub = await post('/read-parse', {path: join(libDir, 'ch02.epub')})
  let edata = {}; try { edata = JSON.parse(epub.body) } catch {}
  ok('read-parse-epub', epub.status === 200 && edata.kind === 'epub' && edata.chapters?.length >= 1, epub.body.slice(0,160))
  const denied = await post('/ai-suggest', {action:'polish',text:'test'})
  console.log('AI RESPONSE', denied.status, denied.body.slice(0,120))
  ok('ai-authz-denied', denied.status === 403, denied.status + ' ' + denied.body.slice(0,120))
  const added = await post('/asset-add', {name:'验证资产.txt',text:'神经网络资产',mime:'text/plain',tags:['验证']})
  let asset = {}; try { asset = JSON.parse(added.body) } catch {}
  ok('asset-add', added.status === 200 && typeof asset.id === 'string', added.body.slice(0,120))
  const found = await post('/asset-search', {q:'神经网络'})
  ok('asset-search', found.status === 200 && found.body.includes(asset.id || '__missing__'), found.body.slice(0,120))
  const verified = await post('/verify-doc', {body:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'公式 '},{type:'math',attrs:{latex:'E=mc^2'}}]}]}})
  let report = {}; try { report = JSON.parse(verified.body) } catch {}
  ok('verify-doc', verified.status === 200 && Array.isArray(report.errors) && !report.errors.some(e=>e.code==='DOCUMENT_INVALID'), verified.body.slice(0,120))
  const saved = await post('/save', {format:1,title:'运行时整理',notes:'',rev:0,body:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'整理态'}]}]}})
  let shelfDoc = {}; try { shelfDoc = JSON.parse(saved.body) } catch {}
  const fav = await post('/shelf-favorite', {kind:'doc',id:shelfDoc.id,on:true})
  const trash = await post('/shelf-trash', {kind:'doc',id:shelfDoc.id})
  const listAfterTrash = await post('/list', {})
  const restore = await post('/shelf-restore', {kind:'doc',id:shelfDoc.id})
  const purged = await post('/shelf-trash', {kind:'doc',id:shelfDoc.id}).then(()=>post('/shelf-purge', {id:shelfDoc.id}))
  ok('shelf-runtime', saved.status===200 && fav.status===200 && trash.status===200 && listAfterTrash.body==='[]' && restore.status===200 && purged.status===200, JSON.stringify({saved:saved.status,fav:fav.status,trash:trash.status,list:listAfterTrash.body,restore:restore.status,purged:purged.status}))
} finally { await app.close() }
const commitSha = (await import('node:child_process')).execSync('git rev-parse HEAD',{encoding:'utf8'}).trim()
writeFileSync(join(root,'reports','runtime-smoke.json'),JSON.stringify({exe,commitSha,at:new Date().toISOString(),results},null,2))
process.exitCode = results.every(r=>r.pass)?0:1
