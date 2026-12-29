// storage/materials.mjs — WenCore 素材库（JSON + 索引，内容寻址去重）
// 设计：资料库根下 materials/ 目录。每条素材一个 <sha256>.json（权威数据），
// materials/index.json 是派生索引（元数据缓存，可再生）。id = sha256(JSON.stringify({html,text}))，
// 因此相同 html+text 的捕获天然去重：addMaterial 命中已有文件即返回已有 id（dedup:true）。
// 写入一律 tmp+rename 原子发布（同 library.save 的崩溃安全思路）；打开时清扫崩溃残留 *.tmp。
// 索引与文件集合不一致（崩溃/并发写）时按权威文件全量重建。单服务语义：由 launch() 打开，
// library() 保持纯净，不感知 materials/。搜索复用 fts 的段切分思路（CJK 段 + 拉丁词，段间 AND），
// 但用大小写不敏感子串匹配（素材量级小，无需 SQLite；子串即保证 CJK 相邻性）。
// 局限见 docs/material-round-04.md。
import {createHash,randomUUID} from 'node:crypto'
import {mkdirSync,readdirSync,readFileSync,writeFileSync,renameSync,unlinkSync} from 'node:fs'
import {join} from 'node:path'

const ID=/^[a-f0-9]{64}$/
const FILE=/^[a-f0-9]{64}\.json$/
const MAX_CONTENT=6000000 // 与编辑器 ingest 上限一致
const MAX_TAGS=20
const MAX_TAG=40
const SEGMENT=/[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u{20000}-\u{2A6DF}\u{2A700}-\u{2EBEF}]+|[A-Za-z0-9_]+/gu

// 内容寻址：只对 html+text 取哈希，标题/标签/来源变化不影响去重。
export function materialSha(html,text){
 return createHash('sha256').update(JSON.stringify({html:String(html),text:String(text)})).digest('hex')
}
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
 const s=source&&typeof source==='object'?source:{}
 const at=typeof s.at==='string'&&!Number.isNaN(Date.parse(s.at))?s.at:new Date().toISOString()
 return {platform:String(s.platform??'').slice(0,80),url:String(s.url??'').slice(0,2000),at}
}
function deriveTitle(title,text,html){
 const t=typeof title==='string'?title.trim():''
 if(t)return t.slice(0,200)
 const line=String(text).split('\n').map(x=>x.trim()).find(Boolean)
 if(line)return line.slice(0,60)
 const stripped=String(html).replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim()
 return stripped.slice(0,60)||'未命名素材'
}
function meta(r){
 return {id:r.id,title:r.title,source:r.source,tags:r.tags,rev:r.rev,at:r.at,chars:String(r.html??'').length+String(r.text??'').length,snippet:String(r.text??'').replace(/\s+/g,' ').trim().slice(0,120)}
}
const byAt=(a,b)=>b.at.localeCompare(a.at)

// openMaterials(root) → {addMaterial,listMaterials,getMaterial,searchMaterials,removeMaterial,updateTags,stats,dir}
export function openMaterials(root){
 const dir=join(root,'materials')
 mkdirSync(dir,{recursive:true})
 // 单服务语义（同 launch 的 sweepTmp）：崩溃残留的 tmp 都可安全删除。
 for(const f of readdirSync(dir).filter(x=>x.endsWith('.tmp'))){try{unlinkSync(join(dir,f))}catch{}}
 const indexFile=join(dir,'index.json')
 function atomicWrite(file,data){
  const tmp=join(dir,randomUUID()+'.tmp')
  try{
   writeFileSync(tmp,data,{flag:'wx',flush:true})
   renameSync(tmp,file) // Windows MoveFileEx REPLACE_EXISTING：覆盖也是原子的
  }finally{try{unlinkSync(tmp)}catch{}}
 }
 function scan(){ // 权威重建：逐文件解析，损坏文件跳过（素材 JSON 才是权威，索引可再生）
  const items=[]
  for(const f of readdirSync(dir).filter(x=>FILE.test(x))){
   try{
    const r=JSON.parse(readFileSync(join(dir,f),'utf8'))
    if(r&&r.id===f.slice(0,-5)&&r.sha256===r.id)items.push(meta(r))
   }catch{}
  }
  return items.sort(byAt)
 }
 function readIndex(){
  let idx=null
  try{const p=JSON.parse(readFileSync(indexFile,'utf8'));if(p&&p.version===1&&Array.isArray(p.items))idx=p}catch{}
  const files=new Set(readdirSync(dir).filter(x=>FILE.test(x)).map(x=>x.slice(0,-5)))
  if(!idx||idx.items.length!==files.size||idx.items.some(i=>!files.has(i.id))){
   const items=scan()
   atomicWrite(indexFile,JSON.stringify({version:1,items}))
   return items
  }
  return idx.items
 }
 function writeIndex(items){atomicWrite(indexFile,JSON.stringify({version:1,items:items.slice().sort(byAt)}))}
 function commit(r){ // 素材文件已原子发布后，增量更新索引
  const items=readIndex().filter(i=>i.id!==r.id)
  items.push(meta(r))
  writeIndex(items)
 }
 function readRecord(id){
  if(typeof id!=='string'||!ID.test(id))throw Error('无效素材 id')
  let r
  try{r=JSON.parse(readFileSync(join(dir,id+'.json'),'utf8'))}catch(e){
   if(e.code==='ENOENT')throw Error('未知素材')
   throw Error('素材损坏，无法读取')
  }
  if(!r||r.id!==id||r.sha256!==id)throw Error('素材损坏，校验失败')
  return r
 }
 function addMaterial(input){
  const d=input&&typeof input==='object'?input:{}
  const html=String(d.html??''),text=String(d.text??'')
  if(!html&&!text)throw Error('素材缺少内容')
  if(html.length+text.length>MAX_CONTENT)throw Error('素材过大，请分章导入')
  const sha=materialSha(html,text),id=sha,file=join(dir,id+'.json')
  let existing=null
  try{existing=JSON.parse(readFileSync(file,'utf8'))}catch{}
  if(existing&&existing.id===id&&existing.sha256===sha)return {id,rev:existing.rev,dedup:true}
  const now=new Date().toISOString()
  const r={id,title:deriveTitle(d.title,text,html),source:normSource(d.source),html,text,tags:normTags(d.tags??[]),sha256:sha,rev:1,at:now}
  atomicWrite(file,JSON.stringify(r))
  commit(r)
  return {id,rev:1,dedup:false}
 }
 function listMaterials({tag}={}){
  let items=readIndex()
  if(tag)items=items.filter(i=>Array.isArray(i.tags)&&i.tags.includes(tag))
  return items.map(i=>({...i,source:{...i.source},tags:i.tags.slice()}))
 }
 function getMaterial(id){return readRecord(id)}
 function searchMaterials(query,{tag,limit=20}={}){
  const segs=[...String(query).matchAll(SEGMENT)].map(m=>m[0].toLowerCase())
  if(!segs.length)return []
  const n=Math.max(1,Math.min(100,Number(limit)||20))
  const hits=[]
  for(const i of listMaterials(tag?{tag}:{})){
   let r
   try{r=readRecord(i.id)}catch{continue}
   const title=r.title.toLowerCase(),text=r.text.toLowerCase(),tags=r.tags.join(' ').toLowerCase()
   if(!segs.every(s=>title.includes(s)||text.includes(s)||tags.includes(s)))continue
   let score=0
   for(const s of segs)score+=(title.includes(s)?2:0)+(text.includes(s)?1:0)+(tags.includes(s)?1:0)
   const lower=r.text.toLowerCase()
   let idx=-1
   for(const s of segs){const p=lower.indexOf(s);if(p>=0&&(idx<0||p<idx))idx=p}
   const from=Math.max(0,idx-30),to=Math.min(r.text.length,idx+60)
   const snippet=idx<0?r.text.slice(0,80):(from>0?'…':'')+r.text.slice(from,to).replace(/\n/g,' ')+(to<r.text.length?'…':'')
   hits.push({id:r.id,title:r.title,snippet,score,tags:r.tags.slice(),rev:r.rev,at:r.at})
  }
  return hits.sort((a,b)=>b.score-a.score||byAt(a,b)).slice(0,n)
 }
 function removeMaterial(id){
  if(typeof id!=='string'||!ID.test(id))throw Error('无效素材 id')
  let removed=false
  try{unlinkSync(join(dir,id+'.json'));removed=true}catch(e){if(e.code!=='ENOENT')throw e}
  writeIndex(readIndex().filter(i=>i.id!==id))
  return {removed}
 }
 function updateTags(id,tags){
  const r=readRecord(id)
  const next={...r,tags:normTags(tags),rev:r.rev+1}
  atomicWrite(join(dir,id+'.json'),JSON.stringify(next))
  commit(next)
  return {id,rev:next.rev,tags:next.tags.slice()}
 }
 function stats(){return {materials:readIndex().length,dir}}
 return {addMaterial,listMaterials,getMaterial,searchMaterials,removeMaterial,updateTags,stats,dir}
}