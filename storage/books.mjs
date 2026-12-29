// storage/books.mjs — WenCore 书籍项目库（Team I-bookui，Round 08）
// 设计：资料库根下 books/ 目录，每本书一个 <uuid>.json（权威数据，同 library/materials 的
// 「文件即权威」思路）。写入一律 tmp+rename 原子发布；打开时清扫崩溃残留 *.tmp。
// 书籍只引用文稿 id（chapters[].docId），不复制正文：文稿权威仍在 library()，
// 装配（assembleBook）时按 docId 取最新 head 版本，重排/增删章节只改书籍项目文件。
// chapters[].level：1 = 篇（标题节点，docId 必须为空），2 = 章（必须引用现有文稿）。
// 单服务语义：由 launch() 打开，library() 保持纯净，不感知 books/。
// 局限见 docs/bookui-round-08.md。
import {randomUUID} from 'node:crypto'
import {mkdirSync,readdirSync,readFileSync,writeFileSync,renameSync,unlinkSync,rmdirSync,statSync} from 'node:fs'
import {join} from 'node:path'

const ID=/^[a-f0-9-]{36}$/ // 与 library() 的文稿 id 口径一致
const FILE=/^[a-f0-9-]{36}\.json$/
const MAX_TITLE=200
const MAX_CHAPTERS=1000
const MAX_FRONTMATTER=20000
const MAX_COVER=4500000 // 3 MB 图片的 base64 上限（与编辑器插图 3 MB 口径一致）
const COVER_RE=/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/]+=*$/
const MAX_BOOK_BYTES=24000000 // 与「合并章节」的合并结果上限一致

function normTitle(v,label){
 const s=typeof v==='string'?v.trim():''
 if(!s)throw Error(label+'不能为空')
 return s.slice(0,MAX_TITLE)
}
function normChapters(chapters){
 if(!Array.isArray(chapters))throw Error('无效章节：需要数组')
 if(chapters.length>MAX_CHAPTERS)throw Error('章节过多，请分卷')
 return chapters.map(c=>{
  const d=c&&typeof c==='object'?c:{}
  const level=d.level==null?2:Number(d.level)
  if(level!==1&&level!==2)throw Error('无效章节层级：1=篇，2=章')
  const title=normTitle(d.title,'章节标题')
  const docId=String(d.docId??'')
  if(level===1){
   if(docId)throw Error('篇标题不引用文稿，docId 必须为空')
   return {docId:'',title,level}
  }
  if(!ID.test(docId))throw Error('章节缺少有效文稿 id：'+title)
  return {docId,title,level}
 })
}
function normCover(v){
 const s=String(v??'')
 if(!s)return ''
 if(s.length>MAX_COVER||!COVER_RE.test(s))throw Error('封面须为 3 MB 内的 PNG/JPEG/WebP data URL')
 return s
}
function normFrontmatter(v){
 if(typeof v!=='string')throw Error('无效前言：需要文本')
 if(v.length>MAX_FRONTMATTER)throw Error('前言过长，请精简')
 return v
}
function normBook(input){
 const d=input&&typeof input==='object'?input:{}
 return {
  title:normTitle(d.title,'书名'),
  author:String(d.author??'').trim().slice(0,MAX_TITLE),
  chapters:normChapters(d.chapters??[]),
  cover:normCover(d.cover),
  frontmatter:normFrontmatter(d.frontmatter??'')
 }
}

// openBooks(root) → {createBook,listBooks,getBook,updateBook,deleteBook,stats,dir}
export function openBooks(root){
 const dir=join(root,'books')
 mkdirSync(dir,{recursive:true})
 // 单服务语义（同 launch 的 sweepTmp / openMaterials）：崩溃残留 tmp 都可安全删除。
 for(const f of readdirSync(dir).filter(x=>x.endsWith('.tmp'))){try{unlinkSync(join(dir,f))}catch{}}
 function atomicWrite(file,data){
  const tmp=join(dir,randomUUID()+'.tmp')
  try{
   writeFileSync(tmp,data,{flag:'wx',flush:true})
   renameSync(tmp,file) // Windows MoveFileEx REPLACE_EXISTING：覆盖也是原子的
  }finally{try{unlinkSync(tmp)}catch{}}
 }
 function fileOf(id){
  if(typeof id!=='string'||!ID.test(id))throw Error('无效书籍 id')
  return join(dir,id+'.json')
 }
 function readRecord(id){
  const file=fileOf(id) // id 校验在 try 外：非法 id 不得被误报为「书籍损坏」
  let r
  try{r=JSON.parse(readFileSync(file,'utf8'))}catch(e){
   if(e.code==='ENOENT')throw Error('未知书籍')
   throw Error('书籍损坏，无法读取')
  }
  if(!r||r.id!==id)throw Error('书籍损坏，校验失败')
  return r
 }
 function createBook(input){
  const norm=normBook(input)
  const id=randomUUID()
  const r={id,...norm,rev:1,at:new Date().toISOString()}
  atomicWrite(join(dir,id+'.json'),JSON.stringify(r))
  return r
 }
 function listBooks(){
  const items=[]
  for(const f of readdirSync(dir).filter(x=>FILE.test(x))){
   const id=f.slice(0,-5)
   try{
    const r=readRecord(id)
    items.push({id,title:r.title,author:r.author,chapters:r.chapters.length,parts:r.chapters.filter(c=>c.level===1).length,rev:r.rev,at:r.at})
   }catch{
    // 损坏文件不静默消失：列表给出显式占位，getBook 会报告损坏。
    items.push({id,title:'⚠ 书籍损坏',author:'',chapters:0,parts:0,rev:0,at:''})
   }
  }
  return items.sort((a,b)=>b.at.localeCompare(a.at))
 }
 function getBook(id){return readRecord(id)}
 function updateBook(id,patch){
  // R5-1: cross-process mutual exclusion via atomic mkdir lock (stale >30s reclaimed),
  // aligning with library()'s EEXIST conflict semantics for concurrent writers.
  const lock=join(dir,id+'.lock')
  const acquire=()=>{try{mkdirSync(lock);return true}catch(e){if(e.code!=='EEXIST')throw e;return false}}
  if(!acquire()){
   let stale=false;try{stale=Date.now()-statSync(lock).mtimeMs>30000}catch{}
   if(stale){try{rmdirSync(lock)}catch{};if(!acquire())throw Error('书籍正在被其他进程更新，请重试')}
   else throw Error('书籍正在被其他进程更新，请重试')
  }
  try{
   const r=readRecord(id)
   const d=patch&&typeof patch==='object'?patch:{}
   if(d.rev!=null&&Number(d.rev)!==r.rev)throw Error('版本冲突，请刷新书籍')
   const norm=normBook({
    title:d.title!=null?d.title:r.title,
    author:d.author!=null?d.author:r.author,
    chapters:d.chapters!=null?d.chapters:r.chapters,
    cover:d.cover!=null?d.cover:r.cover,
    frontmatter:d.frontmatter!=null?d.frontmatter:r.frontmatter
   })
   const next={id,...norm,rev:r.rev+1,at:new Date().toISOString()}
   atomicWrite(join(dir,id+'.json'),JSON.stringify(next))
   return next
  }finally{try{rmdirSync(lock)}catch{}}
 }
 function deleteBook(id){
  let removed=false
  try{unlinkSync(fileOf(id));removed=true}catch(e){if(e.code!=='ENOENT')throw e}
  return {removed}
 }
 function stats(){return {books:listBooks().length,dir}}
 return {createBook,listBooks,getBook,updateBook,deleteBook,stats,dir}
}

// ---------- 整书装配（纯 JSON 变换，Node/测试可直接调用；浏览器经 /book-assemble 复用） ----------
// 层级约定（同 book/export.mjs 思路）：书名/篇/前言/目录 = h1；章标题 = h2；
// 章内标题整体降一级（h1→h2 已被章标题占用时跳过文稿自带的首个 h1，h2→h3…），形成 篇—章—节。
// getDoc(docId) 由调用方注入（server 侧为 lib.get）；读取失败显式抛错，不静默丢章。
export function assembleBook(book,getDoc){
 const b=book&&typeof book==='object'?book:{}
 const chapters=Array.isArray(b.chapters)?b.chapters:[]
 const h=(level,text)=>({type:'heading',attrs:{level},content:[{type:'text',text}]})
 const p=text=>({type:'paragraph',content:[{type:'text',text}]})
 const shift=nodes=>nodes.map(n=>{
  const c={...n}
  if(c.type==='heading')c.attrs={...c.attrs,level:Math.min(6,(Number(c.attrs?.level)||1)+1)}
  if(c.content)c.content=shift(c.content)
  return c
 })
 const warnings=[]
 const content=[]
 // image 在 WenDoc 中是行内节点：封面须包在段落内才通过 schema.check()。
 if(b.cover)content.push({type:'paragraph',content:[{type:'image',attrs:{src:b.cover,alt:'封面'}}]})
 content.push(h(1,String(b.title||'未命名书籍')))
 if(b.author)content.push(p('作者：'+b.author))
 const front=String(b.frontmatter??'').trim()
 if(front){
  content.push(h(1,'前言'))
  for(const line of front.split(/\n+/).map(s=>s.trim()).filter(Boolean))content.push(p(line))
 }
 if(chapters.length){
  // 自动目录：篇为顶层有序项，章嵌套在其后的无序子列表；无篇时章直接顶层。
  content.push(h(1,'目录'))
  const items=[]
  let lastPart=null
  for(const c of chapters){
   const li={type:'list_item',content:[p(String(c.title||'无标题'))]}
   if(c.level===1){items.push(li);lastPart=li}
   else if(lastPart){
    let sub=lastPart.content.find(n=>n.type==='bullet_list')
    if(!sub){sub={type:'bullet_list',content:[]};lastPart.content.push(sub)}
    sub.content.push(li)
   }else items.push(li)
  }
  content.push({type:'ordered_list',attrs:{order:1},content:items})
 }else warnings.push('书籍尚无章节，仅导出书名页')
 content.push({type:'horizontal_rule'})
 let bytes=JSON.stringify(content).length
 for(const c of chapters){
  if(c.level===1){content.push(h(1,String(c.title)));continue}
  let doc
  try{doc=getDoc(c.docId)}catch(e){throw Error('章节「'+c.title+'」文稿无法读取：'+(e&&e.message||e))}
  const nodes=Array.isArray(doc?.body?.content)?doc.body.content:[]
  if(!nodes.length)warnings.push('章节「'+c.title+'」文稿为空')
  content.push(h(2,String(c.title)))
  // 文稿自带的首个 h1 视为章标题副本，由书籍项目的章标题取代，避免重复。
  const rest=nodes[0]?.type==='heading'&&nodes[0].attrs?.level===1?nodes.slice(1):nodes
  const shifted=shift(rest)
  // R5-3: incremental size guard so a huge book is rejected before full residence.
  bytes+=JSON.stringify(shifted).length
  if(bytes>MAX_BOOK_BYTES)throw Error('全书过大，请分卷导出')
  content.push(...shifted)
 }
 const body={type:'doc',content}
 if(JSON.stringify(body).length>MAX_BOOK_BYTES)throw Error('全书过大，请分卷导出')
 return {title:String(b.title||'未命名书籍'),body,warnings}
}
