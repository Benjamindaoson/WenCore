// storage/assets.mjs — WenAsset 统一资产引擎（不可变原件 + 修订元数据）
// blobs/ 是按 SHA-256 寻址的原始字节；revisions/ 是权威元数据；index.json 只是派生缓存。
// 发布顺序为 blob(tmp+hard link) → revision(tmp+hard link) → index(tmp+rename)。
// 崩溃最多留下可由修订记录重建的索引或未被引用的 blob，不会覆盖已发布原件。
import {createHash,randomUUID} from 'node:crypto'
import {mkdirSync,readdirSync,readFileSync,writeFileSync,renameSync,linkSync,unlinkSync,rmdirSync,statSync} from 'node:fs'
import {join,extname,resolve} from 'node:path'

const ID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const SHA=/^[a-f0-9]{64}$/
const REV=/^(\d{12})\.json$/
const BLOB=/^[a-f0-9]{64}\.[a-z0-9]{1,16}$/
const SEGMENT=/[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u{20000}-\u{2A6DF}\u{2A700}-\u{2EBEF}]+|[A-Za-z0-9_]+/gu
const KINDS=new Set(['conversation','document','image','audio','video','code','webpage','diagram','data','prompt','file'])
const MAX_TAGS=20,MAX_TAG=40
export const MAX_ASSET_BYTES=20*1024*1024 // base64 约 26.7MB，为 server 的 32,000,000 字节请求留出元数据余量
const EXT_MIME={'.txt':'text/plain','.md':'text/markdown','.markdown':'text/markdown','.html':'text/html','.htm':'text/html','.css':'text/css','.csv':'text/csv','.js':'text/javascript','.mjs':'text/javascript','.ts':'text/typescript','.json':'application/json','.pdf':'application/pdf','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp','.svg':'image/svg+xml','.mp3':'audio/mpeg','.wav':'audio/wav','.mp4':'video/mp4','.webm':'video/webm','.zip':'application/zip'}
const MIME_EXT={'text/plain':'.txt','text/markdown':'.md','text/html':'.html','text/css':'.css','text/csv':'.csv','text/javascript':'.js','text/typescript':'.ts','application/json':'.json','application/pdf':'.pdf','image/png':'.png','image/jpeg':'.jpg','image/gif':'.gif','image/webp':'.webp','image/svg+xml':'.svg','audio/mpeg':'.mp3','audio/wav':'.wav','video/mp4':'.mp4','video/webm':'.webm','application/zip':'.zip'}
const CODE_EXT=new Set(['.js','.mjs','.cjs','.ts','.tsx','.jsx','.py','.java','.c','.h','.cc','.cpp','.cs','.go','.rs','.rb','.php','.sh','.ps1','.sql','.css','.vue','.svelte'])
const DOC_EXT=new Set(['.txt','.md','.markdown','.pdf','.doc','.docx','.rtf','.odt','.ppt','.pptx','.epub'])
const DATA_EXT=new Set(['.json','.jsonl','.csv','.tsv','.xml','.yaml','.yml','.parquet','.xlsx','.xls','.db','.sqlite'])
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k)
const digest=b=>createHash('sha256').update(b).digest('hex')
const safeUnlink=file=>{try{unlinkSync(file)}catch{}}
const byNewest=(a,b)=>b.at.localeCompare(a.at)||b.rev-a.rev||a.id.localeCompare(b.id)

function normTags(tags){
 if(!Array.isArray(tags))throw Error('无效标签：需要数组')
 const out=[]
 for(const t of tags){
  if(typeof t!=='string')throw Error('无效标签：需要字符串')
  const s=t.trim().slice(0,MAX_TAG)
  if(s&&!out.includes(s))out.push(s)
  if(out.length>=MAX_TAGS)break
 }
 return out
}
function normSource(source){
 const s=source&&typeof source==='object'&&!Array.isArray(source)?source:{}
 const at=typeof s.at==='string'&&!Number.isNaN(Date.parse(s.at))?s.at:new Date().toISOString()
 return {platform:String(s.platform??'').slice(0,80),url:String(s.url??'').slice(0,2000),at}
}
function normRelated(v){
 const s=String(v??'').trim()
 if(s.length>200||/[\0\r\n]/.test(s))throw Error('无效关联文档 id')
 return s
}
function normName(value,fallback){
 const s=String(value??fallback).trim()
 if(!s||s.length>240||s==='.'||s==='..'||/[/\\\0\r\n]/.test(s))throw Error('无效资产名称')
 return s
}
function normMime(value,fallback){
 const s=String(value??fallback).trim().toLowerCase()
 if(!/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(s)||s.length>120)throw Error('无效 MIME')
 return s
}
function strictBase64(s){
 const clean=s.replace(/\s/g,'')
 if(clean.length%4===1||!/^[A-Za-z0-9+/]*={0,2}$/.test(clean))throw Error('无效 base64 资产')
 const b=Buffer.from(clean,'base64')
 if(b.toString('base64').replace(/=+$/,'')!==clean.replace(/=+$/,''))throw Error('无效 base64 资产')
 return b
}
function bytesInput(value){
 if(Buffer.isBuffer(value))return Buffer.from(value)
 if(value instanceof Uint8Array)return Buffer.from(value.buffer,value.byteOffset,value.byteLength)
 if(value instanceof ArrayBuffer)return Buffer.from(value)
 if(typeof value==='string')return strictBase64(value)
 if(value&&typeof value==='object'&&typeof value.base64==='string')return strictBase64(value.base64)
 if(value&&typeof value==='object'&&value.type==='Buffer'&&Array.isArray(value.data)){
  if(value.data.length>MAX_ASSET_BYTES||value.data.some(n=>!Number.isInteger(n)||n<0||n>255))throw Error('无效资产字节')
  return Buffer.from(value.data)
 }
 throw Error('无效资产字节：需要 Buffer、Uint8Array 或 base64')
}
function stripHtml(html){return String(html).replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi,' ').replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi,' ').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim()}
function classify(mime,name,requested){
 if(requested!==undefined){
  const k=String(requested)
  if(!KINDS.has(k))throw Error('无效资产分类')
  return k
 }
 const ext=extname(name).toLowerCase(),lower=name.toLowerCase()
 if(/\.(chat|conversation)(\.json)?$/.test(lower)||mime==='application/x-wen-conversation')return 'conversation'
 if(/\.prompt(\.txt|\.md)?$/.test(lower)||mime==='text/x-prompt')return 'prompt'
 if(/\.(mmd|mermaid|drawio|excalidraw)$/.test(lower)||/\.chart\.json$/.test(lower)||ext==='.svg')return 'diagram'
 if(mime.startsWith('image/'))return 'image'
 if(mime.startsWith('audio/'))return 'audio'
 if(mime.startsWith('video/'))return 'video'
 if(mime==='text/html'||ext==='.html'||ext==='.htm')return 'webpage'
 if(CODE_EXT.has(ext)||/javascript|typescript|python|json\+xml|x-sh/.test(mime))return 'code'
 if(DATA_EXT.has(ext)||/json|csv|yaml|spreadsheet|parquet/.test(mime))return 'data'
 if(DOC_EXT.has(ext)||mime.startsWith('text/'))return 'document'
 return 'file'
}
function previewFor(bytes,kind,text){
 const p={type:kind,text:String(text??'').slice(0,500)}
 if(kind==='image'&&bytes.length>=24&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&bytes.toString('ascii',12,16)==='IHDR'){
  p.width=bytes.readUInt32BE(16);p.height=bytes.readUInt32BE(20)
 }
 return p
}
function validRecord(r,id,rev){
 return !!(r&&r.format===1&&r.id===id&&r.rev===rev&&Number.isSafeInteger(rev)&&rev>0&&
  SHA.test(r.sha256)&&typeof r.blob==='string'&&BLOB.test(r.blob)&&r.blob.startsWith(r.sha256+'.')&&
  typeof r.name==='string'&&r.name.length>0&&r.name.length<=240&&typeof r.mime==='string'&&
  KINDS.has(r.kind)&&r.category===r.kind&&Number.isSafeInteger(r.size)&&r.size>=0&&r.size<=MAX_ASSET_BYTES&&
  typeof r.ext==='string'&&r.blob===r.sha256+r.ext&&typeof r.at==='string'&&!Number.isNaN(Date.parse(r.at))&&
  Array.isArray(r.tags)&&r.tags.every(t=>typeof t==='string')&&r.source&&typeof r.source==='object'&&
  typeof r.relatedDocId==='string'&&typeof r.text==='string'&&typeof r.html==='string'&&r.preview&&typeof r.preview==='object')
}
function meta(r){
 return {id:r.id,rev:r.rev,sha256:r.sha256,name:r.name,mime:r.mime,kind:r.kind,category:r.category,size:r.size,ext:r.ext,
  source:{...r.source},tags:r.tags.slice(),relatedDocId:r.relatedDocId,at:r.at,preview:{...r.preview}}
}
function heads(records){
 const map=new Map()
 for(const r of records){const old=map.get(r.id);if(!old||r.rev>old.rev)map.set(r.id,r)}
 return [...map.values()].sort(byNewest).map(meta)
}

// openAssets(root) → {addAsset,list,get,search,updateTags,remove,revisions,versions,read,stats,dir}
export function openAssets(root){
 const dir=join(root,'assets'),blobDir=join(dir,'blobs'),revisionDir=join(dir,'revisions'),indexFile=join(dir,'index.json')
 for(const d of [dir,blobDir,revisionDir])mkdirSync(d,{recursive:true})
 // 只清扫本引擎私有目录；tmp 从未成为已发布修订或 blob 的依赖。
 for(const f of readdirSync(dir))if(f.endsWith('.tmp'))safeUnlink(join(dir,f))
 for(const f of readdirSync(blobDir))if(f.endsWith('.tmp'))safeUnlink(join(blobDir,f))
 for(const id of readdirSync(revisionDir)){
  if(!ID.test(id))continue
  const d=join(revisionDir,id)
  try{for(const f of readdirSync(d))if(f.endsWith('.tmp'))safeUnlink(join(d,f))}catch{}
 }
 function atomicReplace(file,data){
  const tmp=join(dir,randomUUID()+'.tmp')
  try{writeFileSync(tmp,data,{flag:'wx',flush:true});renameSync(tmp,file)}finally{safeUnlink(tmp)}
 }
 function scan(){
  const records=[]
  for(const id of readdirSync(revisionDir)){
   if(!ID.test(id))continue
   const d=join(revisionDir,id)
   let files=[];try{files=readdirSync(d)}catch{continue}
   for(const f of files){
    const m=REV.exec(f);if(!m)continue
    const rev=Number(m[1])
    try{const r=JSON.parse(readFileSync(join(d,f),'utf8'));if(validRecord(r,id,rev))records.push(r)}catch{}
   }
  }
  return records
 }
 function syncIndex(items){
  let same=false
  try{const old=JSON.parse(readFileSync(indexFile,'utf8'));same=old?.version===1&&JSON.stringify(old.items)===JSON.stringify(items)}catch{}
  if(!same)atomicReplace(indexFile,JSON.stringify({version:1,items}))
 }
 function readAll(){const records=scan(),items=heads(records);syncIndex(items);return {records,items}}
 function publish(r){
  const d=join(revisionDir,r.id);mkdirSync(d,{recursive:true})
  const tmp=join(d,randomUUID()+'.tmp'),file=join(d,String(r.rev).padStart(12,'0')+'.json')
  try{
   writeFileSync(tmp,JSON.stringify(r),{flag:'wx',flush:true})
   try{linkSync(tmp,file)}catch(e){if(e.code==='EEXIST')throw Error('版本冲突，请刷新后重试');throw e}
  }finally{safeUnlink(tmp)}
 }
 function readAt(id,rev){
  if(typeof id!=='string'||!ID.test(id))throw Error('无效资产 id')
  if(!Number.isSafeInteger(rev)||rev<1)throw Error('无效资产修订号')
  let r
  try{r=JSON.parse(readFileSync(join(revisionDir,id,String(rev).padStart(12,'0')+'.json'),'utf8'))}catch(e){
   if(e.code==='ENOENT')throw Error('未知资产')
   throw Error('资产元数据损坏，无法读取')
  }
  if(!validRecord(r,id,rev))throw Error('资产元数据损坏，校验失败')
  return r
 }
 function head(id,records=scan()){
  if(typeof id!=='string'||!ID.test(id))throw Error('无效资产 id')
  const r=records.filter(x=>x.id===id).sort((a,b)=>b.rev-a.rev)[0]
  if(!r)throw Error('未知资产')
  return r
 }
 function ensureBlob(bytes,sha,ext,records){
  const known=records.find(r=>r.sha256===sha)?.blob
  const candidates=[known,sha+ext,...readdirSync(blobDir).filter(f=>f.startsWith(sha+'.')&&BLOB.test(f))].filter(Boolean)
  for(const f of [...new Set(candidates)]){
   try{const old=readFileSync(join(blobDir,f));if(old.length===bytes.length&&digest(old)===sha)return {blob:f,reused:true}}catch{}
  }
  const blob=sha+ext,tmp=join(blobDir,randomUUID()+'.tmp')
  try{
   writeFileSync(tmp,bytes,{flag:'wx',flush:true})
   try{linkSync(tmp,join(blobDir,blob))}catch(e){if(e.code!=='EEXIST')throw e}
   const saved=readFileSync(join(blobDir,blob))
   if(saved.length!==bytes.length||digest(saved)!==sha)throw Error('资产原件损坏，校验失败')
   return {blob,reused:false}
  }finally{safeUnlink(tmp)}
 }
 function readBytes(r){
  let bytes
  try{bytes=readFileSync(join(blobDir,r.blob))}catch(e){if(e.code==='ENOENT')throw Error('资产原件缺失');throw e}
  if(bytes.length!==r.size||digest(bytes)!==r.sha256)throw Error('资产原件损坏，校验失败')
  return bytes
 }
 function addAsset(input){
  const d=input&&typeof input==='object'&&!Array.isArray(input)?input:{}
  if(own(d,'bytes')&&d.bytes!=null&&d.path)throw Error('资产内容来源冲突')
  let bytes,nameFallback='',original=''
  if(own(d,'bytes')&&d.bytes!=null){bytes=bytesInput(d.bytes);original='bytes'}
  else if(d.path!=null&&d.path!==''){
   if(typeof d.path!=='string'||d.path.split(/[\\/]+/).includes('..')||d.path.includes('\0'))throw Error('无效资产路径')
   const file=resolve(d.path),st=statSync(file)
   if(!st.isFile())throw Error('资产路径不是文件')
   if(st.size>MAX_ASSET_BYTES)throw Error('资产过大，请拆分导入')
   bytes=readFileSync(file);nameFallback=file.split(/[\\/]/).pop()||'';original='path'
  }else if(d.html!=null&&(String(d.html)!==''||d.text==null)){
   htmlCheck(d.html);bytes=Buffer.from(String(d.html));original='html'
  }else if(d.text!=null){htmlCheck(d.text);bytes=Buffer.from(String(d.text));original='text'}
  else throw Error('资产缺少内容')
  if(bytes.length>MAX_ASSET_BYTES)throw Error('资产过大，请拆分导入')
  let html=String(d.html??''),text=String(d.text??'')
  if(original==='text')html=''
  if(html&&!text)text=stripHtml(html)
  if(Buffer.byteLength(html)+Buffer.byteLength(text)>MAX_ASSET_BYTES)throw Error('资产预览文本过大')
  const inferredExt=extname(nameFallback||String(d.name??'')).toLowerCase()
  const mime=normMime(d.mime,original==='html'?'text/html':original==='text'?'text/plain':EXT_MIME[inferredExt]||'application/octet-stream')
  const name=normName(d.name,nameFallback||(original==='html'?'asset.html':original==='text'?'asset.txt':'asset'+(MIME_EXT[mime]||'.bin')))
  const ext=/^\.[a-z0-9]{1,16}$/.test(extname(name).toLowerCase())?extname(name).toLowerCase():(MIME_EXT[mime]||'.bin')
  const kind=classify(mime,name,d.kind??d.category),sha256=digest(bytes),relatedDocId=normRelated(d.relatedDocId)
  const {records}=readAll()
  const latest=new Map();for(const r of records){const h=latest.get(r.id);if(!h||r.rev>h.rev)latest.set(r.id,r)}
  let previous=null
  if(d.id!=null||d.versionOf!=null){
   const id=String(d.id??d.versionOf);if(!ID.test(id))throw Error('无效资产 id')
   previous=latest.get(id);if(!previous)throw Error('未知资产')
  }else if(relatedDocId){
   previous=[...latest.values()].filter(r=>r.relatedDocId===relatedDocId&&r.name===name).sort((a,b)=>b.rev-a.rev||b.at.localeCompare(a.at))[0]||null
  }
  if(previous?.sha256===sha256)return {id:previous.id,rev:previous.rev,sha256,dedup:true,kind:previous.kind,size:previous.size}
  if(!previous){
   const duplicate=records.filter(r=>r.sha256===sha256).sort(byNewest)[0]
   if(duplicate)return {id:duplicate.id,rev:duplicate.rev,sha256,dedup:true,kind:duplicate.kind,size:duplicate.size}
  }
  const saved=ensureBlob(bytes,sha256,ext,records),at=new Date().toISOString()
  const r={format:1,id:previous?.id||randomUUID(),rev:(previous?.rev||0)+1,sha256,blob:saved.blob,name,mime,kind,category:kind,size:bytes.length,ext,
   source:d.source===undefined&&previous?{...previous.source}:normSource(d.source),tags:d.tags===undefined&&previous?previous.tags.slice():normTags(d.tags??[]),
   relatedDocId:relatedDocId||previous?.relatedDocId||'',at,text,html,preview:previewFor(bytes,kind,text)}
  if(!validRecord(r,r.id,r.rev))throw Error('无效资产元数据')
  publish(r)
  syncIndex(heads(scan()))
  return {id:r.id,rev:r.rev,sha256,dedup:false,blobDedup:saved.reused,kind:r.kind,size:r.size}
 }
 function list(options={}){
  const {tag,kind,mime,relatedDocId,limit}=options||{}
  let items=readAll().items
  if(tag)items=items.filter(i=>i.tags.includes(String(tag)))
  if(kind)items=items.filter(i=>i.kind===String(kind))
  if(mime)items=items.filter(i=>i.mime===String(mime).toLowerCase())
  if(relatedDocId)items=items.filter(i=>i.relatedDocId===String(relatedDocId))
  const n=limit==null?items.length:Math.max(0,Math.min(1000,Number(limit)||0))
  return items.slice(0,n).map(i=>({...i,source:{...i.source},tags:i.tags.slice(),preview:{...i.preview}}))
 }
 function get(id,rev){
  const r=rev==null?head(id):readAt(id,rev),bytes=readBytes(r)
  return {...r,source:{...r.source},tags:r.tags.slice(),preview:{...r.preview},bytes}
 }
 function search(query,options={}){
  const segs=[...String(query).matchAll(SEGMENT)].map(m=>m[0].toLowerCase())
  if(!segs.length)return []
  const n=Math.max(1,Math.min(100,Number(options.limit)||20)),hits=[]
  const filters={tag:options.tag,kind:options.kind,mime:options.mime,relatedDocId:options.relatedDocId}
  for(const item of list(filters)){
   let r;try{r=head(item.id)}catch{continue}
   const originalText=r.text||stripHtml(r.html),name=r.name.toLowerCase(),text=originalText.toLowerCase(),tags=r.tags.join(' ').toLowerCase(),extra=(r.source.platform+' '+r.source.url+' '+r.relatedDocId+' '+r.kind).toLowerCase()
   if(!segs.every(s=>name.includes(s)||text.includes(s)||tags.includes(s)||extra.includes(s)))continue
   let score=0;for(const s of segs)score+=(name.includes(s)?3:0)+(text.includes(s)?1:0)+(tags.includes(s)?2:0)+(extra.includes(s)?1:0)
   const lower=text;let idx=-1
   for(const s of segs){const p=lower.indexOf(s);if(p>=0&&(idx<0||p<idx))idx=p}
   const from=Math.max(0,idx-30),to=Math.min(lower.length,idx+90)
   const snippet=idx<0?originalText.slice(0,100):(from>0?'…':'')+originalText.slice(from,to).replace(/\n/g,' ')+(to<originalText.length?'…':'')
   hits.push({...meta(r),snippet,score})
  }
  return hits.sort((a,b)=>b.score-a.score||byNewest(a,b)).slice(0,n)
 }
 function updateTags(id,tags){
  const old=head(id),r={...old,tags:normTags(tags),rev:old.rev+1,at:new Date().toISOString()}
  publish(r);syncIndex(heads(scan()))
  return {id:r.id,rev:r.rev,tags:r.tags.slice(),sha256:r.sha256}
 }
 function remove(id){
  if(typeof id!=='string'||!ID.test(id))throw Error('无效资产 id')
  const before=scan(),target=before.filter(r=>r.id===id)
  if(!target.length)return {removed:false}
  for(const r of target)safeUnlink(join(revisionDir,id,String(r.rev).padStart(12,'0')+'.json'))
  try{rmdirSync(join(revisionDir,id))}catch{}
  const remaining=scan(),used=new Set(remaining.map(r=>r.blob))
  for(const blob of new Set(target.map(r=>r.blob)))if(!used.has(blob))safeUnlink(join(blobDir,blob))
  syncIndex(heads(remaining))
  return {removed:true}
 }
 function revisions(id){
  if(typeof id!=='string'||!ID.test(id))throw Error('无效资产 id')
  return scan().filter(r=>r.id===id).sort((a,b)=>b.rev-a.rev).map(meta)
 }
 function stats(){const {records,items}=readAll();return {assets:items.length,revisions:records.length,blobs:readdirSync(blobDir).filter(f=>BLOB.test(f)).length,dir}}
 // 启动即校验/重建索引；后续读取也能修复运行中的人工损坏或多实例漂移。
 readAll()
 return {addAsset,list,get,search,updateTags,remove,revisions,versions:id=>revisions(id).map(r=>r.rev),read:(id,rev)=>get(id,rev).bytes,
  listAssets:list,getAsset:get,searchAssets:search,removeAsset:remove,stats,dir,blobDir,revisionDir}
}
function htmlCheck(v){if(typeof v!=='string')throw Error('资产文本必须是字符串')}
