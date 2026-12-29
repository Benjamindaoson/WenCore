import {createServer} from 'node:http'
import {randomUUID} from 'node:crypto'
import {existsSync,readFileSync,readdirSync,mkdirSync,writeFileSync,linkSync,unlinkSync} from 'node:fs'
import {spawn} from 'node:child_process'
import {join,extname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {readWindowsPaste} from './capture/cfhtml.mjs'
import {openFts} from './storage/fts.mjs'
import {openMaterials} from './storage/materials.mjs'
import {openAssets} from './storage/assets.mjs'
import {openBooks,assembleBook} from './storage/books.mjs'
import {openShelf} from './storage/shelf.mjs'
import {sweepTmp} from './storage/gc.mjs'
import {suggest as aiSuggest} from './ai/adapter.mjs'
export function library(root,onSave){
 mkdirSync(root,{recursive:true})
  const ids=()=>readdirSync(root).filter(x=>/^[a-f0-9-]{36}$/.test(x))
 function versions(id){
  if(!ids().includes(id))return []
  return readdirSync(join(root,id)).filter(x=>/^\d{12}\.json$/.test(x)).sort().reverse().map(x=>Number(x.slice(0,12)))
 }
 const path=(id,n)=>join(root,id,String(n).padStart(12,'0')+'.json')
 function get(id,v){
  const all=versions(id)
  for(const n of all){
   if(v&&n!==v)continue
   try{const doc=JSON.parse(readFileSync(path(id,n),'utf8'))
    if(doc.id===id&&doc.rev===n&&doc.body?.type==='doc')return {...doc,head:all[0]}
   }catch{}
  }
  throw Error('无法打开版本')
 }
 function save(d){
  if(d.format!==1||typeof d.title!=='string'||!d.title.trim()||d.body?.type!=='doc'||!Array.isArray(d.body.content)||typeof d.notes!=='string')throw Error('无效文档')
  // L-1: bound depth/nodes so a poison document cannot DoS startup rebuild.
  let nodes=0,max=0
  ;(function walk(v,dep){if(dep>max)max=dep;if(dep>512)throw Error('文档嵌套过深');if(Array.isArray(v)){nodes+=v.length;for(const x of v)walk(x,dep+1)}else if(v&&typeof v==='object'){nodes++;for(const k in v)walk(v[k],dep+1)}})(d.body,0)
  if(nodes>50000)throw Error('文档节点过多')
  const id=d.id||randomUUID()
  if(d.id&&!ids().includes(id))throw Error('未知文档')
  const rev=versions(id)[0]||0
  if(rev!==d.rev)throw Error('版本冲突，请另存副本')
  const dir=join(root,id)
  mkdirSync(dir,{recursive:true})
  const tmp=join(dir,randomUUID()+'.tmp')
  const doc={...d,id,rev:rev+1,at:new Date().toISOString()}
  delete doc.head
  writeFileSync(tmp,JSON.stringify(doc),{flag:'wx',flush:true})
  // Publish only if the target revision does not already exist, even across processes.
  try{linkSync(tmp,path(id,doc.rev))}catch(e){
   if(e.code==='EEXIST')throw Error('版本冲突，请另存副本')
   throw e
  }finally{try{unlinkSync(tmp)}catch{}} // Qwen R1-4: AV/indexer EBUSY must not fail a published save; launch() sweeps leftovers.
  try{onSave?.(doc)}catch{}
  return {id,rev:doc.rev}
 }
 return {save,get,versions,list:()=>ids().flatMap(id=>{try{const {title,at}=get(id);return [{id,title,at}]}catch{return [{id,title:'⚠ 无可用版本',at:''}]}}).sort((a,b)=>b.at.localeCompare(a.at))}
}
export function launch(root,paste=readWindowsPaste,ai=aiSuggest){
 // Single-service entry: crash-leftover sweep and the FTS index live here, not
 // in library(), so concurrent library() writers never delete live tmp files.
 sweepTmp(root)
 const fts=openFts(root)
 // 素材库与 FTS 同为单服务派生层：只在 launch() 打开，library() 保持纯净。
 const materials=openMaterials(root)
 // WenAsset 与 materials 并存：独立目录、独立契约，不迁移也不改写既有素材。
 const assets=openAssets(root)
 // 书籍项目库同为单服务派生层：只引用文稿 id，不复制正文（Team I-bookui）。
 const books=openBooks(root)
 const lib=library(root,d=>{try{fts.indexDoc(d.id,d.rev,d.title,d.body)}catch{}})
 // 书房整理态（收藏/回收站/归类）：单服务派生层，只存标记；文稿权威仍在 library()。
 const shelf=openShelf(root,id=>lib.versions(String(id)).length>0)
 // 回收站是软删除：/list /search 排除已回收文稿（版本仍在，恢复即回）。
 const libList=()=>{const t=shelf.state().trashed;return lib.list().filter(d=>!t['doc:'+d.id])}
 const libSearch=q=>{const t=shelf.state().trashed;return fts.search(q).filter(h=>!t['doc:'+h.id])}
 // 章节引用的文稿必须真实存在：拒绝悬空 docId，避免装配时静默丢章。
 const checkDocs=d=>{
  if(d&&Array.isArray(d.chapters))for(const c of d.chapters){
   if(c&&c.level!==1&&c.docId&&!lib.versions(String(c.docId)).length)throw Error('未知文稿：'+c.docId)
  }
  return d
 }
 if(fts.recovered||(fts.stats().docs===0&&lib.list().length)){
  fts.rebuild(lib.list().map(({id})=>{try{const d=lib.get(id);return {id,rev:d.rev,title:d.title,bodyJson:d.body}}catch{return null}}).filter(Boolean))
 }
 // R2-6: incrementally reindex docs whose latest rev is missing/stale in the index
 // (onSave is best-effort; a swallowed index error must not leave a permanent gap).
 else{
  const indexed=new Map(fts.listRevs?.()??[])
  for(const {id} of lib.list()){
   try{const d=lib.get(id);if(indexed.get(id)!==d.rev)fts.indexDoc(id,d.rev,d.title,d.body)}catch{}
  }
 }
 const key=randomUUID()
 const server=createServer(async(req,res)=>{
  const origin='http://127.0.0.1:'+server.address().port
  res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Cache-Control','no-store')
  try{
   if(req.headers.host!==origin.slice(7))return res.writeHead(403).end()
   if(req.method==='POST'){
    if(req.headers.origin!==origin||req.headers['x-wen']!==key)return res.writeHead(403).end()
    let size=0;const parts=[]
    for await(const b of req){if((size+=b.length)>32000000)return res.writeHead(413).end();parts.push(b)}
    const d=JSON.parse(Buffer.concat(parts).toString())
    if(req.url==='/paste'){const payload=JSON.stringify(paste());return res.writeHead(200,{'Content-Type':'application/json'}).end(payload)}
    if(req.url==='/verify-doc'){
      // WenVerify（Round 16）：接收完整 WenDoc/正文、{doc,original} 或资料库 {id,v?,original}。
      // 质量错误以 200 报告返回；只有无法识别的文档/请求沿用统一 400，鉴权/CSP 与其它 POST 路由一致。
      const {verifyDocument}=await import('./verify/engine.mjs')
      let doc=d?.doc
      if(!doc&&d?.type==='doc')doc=d
      if(!doc&&d?.body?.type==='doc')doc=(d.format!==undefined||d.title!==undefined||d.notes!==undefined)?d:d.body
      if(!doc&&d?.body?.body?.type==='doc')doc=d.body
      if(!doc&&typeof d?.id==='string')doc=lib.get(d.id,d.v)
      const report=verifyDocument(doc,{original:d?.original})
      if(report.errors.some(e=>e.code==='DOCUMENT_INVALID'))return res.writeHead(400).end('无效文档')
      return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(report))
    }
    if(req.url==='/read-parse'){
     // Team H-reading（Round 10）：阅读引擎 PDF.js/EPUB 文本层解析。动态 import 使 pdfjs 不进启动路径。
     // 路径白名单 = 进程 cwd + 数据根 + 用户资料库（%LOCALAPPDATA%\WenCore）；realpath 包含性检查
     // 防 .. 穿越与符号链接逃逸。鉴权（host/origin/x-wen）、CSP、错误口径与其它路由完全一致。
     const {resolveReadingPath,parseReading}=await import('./reading/engine.mjs')
     const roots=[process.cwd(),root]
     if(process.env.LOCALAPPDATA)roots.push(join(process.env.LOCALAPPDATA,'WenCore'))
     const body=JSON.stringify(await parseReading(resolveReadingPath(String(d.path??''),roots)))
     return res.writeHead(200,{'Content-Type':'application/json'}).end(body)
    }
    // 可选 AI 辅助（goal 四.6）：双重主动授权——请求体 consent:true 且环境 WEN_AI_AUTHORIZED=1，缺一即 403。
    // 无授权/离线时核心路由完全不受影响；AI 失败仅使本请求 400，不波及其余功能。
    if(req.url==='/ai-suggest'){
     if(d.consent!==true||process.env.WEN_AI_AUTHORIZED!=='1')return res.writeHead(403).end()
     const r=await ai({action:d.action,text:d.text,context:d.context},{auditFile:join(root,'ai-audit.jsonl')})
     return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(r))
    }
    const fn=new Map([['/list',()=>libList()],['/get',()=>lib.get(d.id,d.v)],['/versions',()=>lib.versions(d.id)],['/save',()=>lib.save(d)],['/search',()=>libSearch(String(d.q??''))],
     ['/materials',()=>materials.listMaterials(d.tag?{tag:String(d.tag)}:{})],
     ['/material-add',()=>materials.addMaterial(d)],
     ['/material-get',()=>materials.getMaterial(String(d.id??''))],
     ['/material-search',()=>materials.searchMaterials(String(d.q??''),{tag:d.tag?String(d.tag):undefined,limit:d.limit})],
     ['/material-tags',()=>materials.updateTags(String(d.id??''),d.tags)],
     ['/material-remove',()=>materials.removeMaterial(String(d.id??''))],
     ['/asset-add',()=>assets.addAsset(d)],
     ['/asset-list',()=>assets.list({tag:d.tag,kind:d.kind,mime:d.mime,relatedDocId:d.relatedDocId,limit:d.limit})],
     ['/asset-get',()=>{const r=assets.get(String(d.id??''),d.rev??undefined);return {...r,bytes:r.bytes.toString('base64'),encoding:'base64'}}],
     ['/asset-search',()=>assets.search(String(d.q??''),{tag:d.tag,kind:d.kind,mime:d.mime,relatedDocId:d.relatedDocId,limit:d.limit})],
     ['/asset-tags',()=>assets.updateTags(String(d.id??''),d.tags)],
     ['/asset-remove',()=>assets.remove(String(d.id??''))],
     ['/asset-revisions',()=>assets.revisions(String(d.id??''))],
     ['/books',()=>books.listBooks()],
     ['/book-create',()=>books.createBook(checkDocs(d))],
     ['/book-get',()=>books.getBook(String(d.id??''))],
     ['/book-update',()=>books.updateBook(String(d.id??''),checkDocs(d))],
     ['/book-delete',()=>books.deleteBook(String(d.id??''))],
     ['/book-assemble',()=>assembleBook(books.getBook(String(d.id??'')),docId=>lib.get(docId))],
     ['/shelf',()=>shelf.state()],
     ['/shelf-favorite',()=>shelf.favorite(String(d.kind??'doc'),String(d.id??''),d.on!==false)],
     ['/shelf-trash',()=>shelf.trash(String(d.kind??'doc'),String(d.id??''))],
     ['/shelf-restore',()=>shelf.restore(String(d.kind??'doc'),String(d.id??''))],
     ['/shelf-folder',()=>shelf.folder(String(d.kind??'doc'),String(d.id??''),d.folder??'')],
     ['/shelf-purge',()=>shelf.purge(String(d.id??''))]]).get(req.url)
    if(!fn)return res.writeHead(404).end()
    // M-1: evaluate before writing headers so a throwing route cannot leave
    // the response half-sent and the request hung.
    const body=JSON.stringify(fn())
    return res.writeHead(200,{'Content-Type':'application/json'}).end(body)
   }
   const path=req.url==='/'?'src/index.html':req.url==='/theme.css'?'src/theme.css':'dist'+req.url
   const mime={'.js':'text/javascript','.html':'text/html','.css':'text/css','.woff2':'font/woff2','.ttf':'font/ttf','.woff':'font/woff'}[extname(path)]
   if(!mime||!/^\/[\w.-]*$/.test(req.url))return res.writeHead(404).end()
   const bytes=readFileSync(path)
   res.writeHead(200,{'Content-Type':mime+'; charset=utf-8'}).end(bytes)
  }catch(e){if(res.headersSent){res.destroy()}else{res.writeHead(400).end(e.message.includes('冲突')||e.message.includes('过深')||e.message.includes('过多')?e.message:'无法读写，请检查路径、内容或磁盘空间')}}
 })
  server.listen(0,'127.0.0.1')
  server.on('close',()=>{try{fts.close()}catch{};try{materials.close?.()}catch{};try{assets.close?.()}catch{}})
  return {server,url:()=> 'http://127.0.0.1:'+server.address().port+'/#'+key}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 // L-5 (security audit): independent browser mode delivers the session key via
 // URL hash, which enters browser history / process command line. The shipped
 // desktop form delivers it via loadURL (no such exposure). Prefer desktop.
 const {server,url}=launch(process.env.WEN_DATA||'data')
 server.on('listening',()=>{
  const browser=['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync)
  if(browser)spawn(browser,['--app='+url()],{stdio:'ignore'})
  else console.error('需要 Chrome 或 Edge')
 })
}
