// storage/fts.mjs — WenCore 全文索引（node:sqlite FTS5）
// 设计：资料库目录下 index.sqlite（WAL）。中文用 unicode61 + 简易 bigram：
// 索引侧把连续 CJK 字符段展开为单字(unigram)+重叠二元组（"全文搜索"→"全 文 搜 索 全文 文搜 搜索"），
// 查询侧把 CJK 段构造为 bigram 短语匹配保证相邻性，等价于 CJK 段内子串匹配；unigram 支持单字查询。
// 局限见 docs/storage-round-02.md。
import {DatabaseSync} from 'node:sqlite'
import {mkdirSync,rmSync} from 'node:fs'
import {join} from 'node:path'

const CJK_RANGES=[[0x3400,0x4DBF],[0x4E00,0x9FFF],[0xF900,0xFAFF],[0x20000,0x2A6DF],[0x2A700,0x2EBEF]]
const isCJK=cp=>CJK_RANGES.some(([a,b])=>cp>=a&&cp<=b)
const CJK_RUN=/[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u{20000}-\u{2A6DF}\u{2A700}-\u{2EBEF}]+/gu
const SEGMENT=/[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u{20000}-\u{2A6DF}\u{2A700}-\u{2EBEF}]+|[A-Za-z0-9_]+/gu

function bigrams(chars){
 const out=[]
 for(let i=0;i+1<chars.length;i++)out.push(chars[i]+chars[i+1])
 return out
}
// 索引侧分词：CJK 段 → 单字(unigram) + 重叠 bigram，两组各自空格分隔；
// bigram 连续排列保证查询侧短语相邻性；unigram 支持单字查询。其余交给 unicode61。
export function tokenizeText(s){
 return String(s).replace(CJK_RUN,run=>{
  const chars=[...run]
  if(chars.length===1)return ' '+run+' '
  return ' '+chars.join(' ')+' '+bigrams(chars).join(' ')+' '
 })
}
// 查询侧：CJK 段 → 短语（bigram 相邻），拉丁/数字词 → 精确词元；段间 AND。
export function buildMatch(q){
 const parts=[]
 for(const m of String(q).matchAll(SEGMENT)){
  const s=m[0],chars=[...s]
  if(isCJK(chars[0].codePointAt(0))){
   parts.push(chars.length===1?'"'+s+'"':'"'+bigrams(chars).join(' ')+'"')
  }else parts.push('"'+s+'"')
 }
 return parts.length?parts.join(' AND '):null
}
// 从文档 body JSON 提取纯文本：递归收集字符串叶子，跳过结构/样式键。
const SKIP_KEYS=new Set(['type','id','rev','at','format','url','src','href','style','align','width','height','level','language'])
export function extractText(v){
 if(typeof v==='string')return v
 if(Array.isArray(v))return v.map(extractText).filter(Boolean).join('\n')
 if(v&&typeof v==='object')return Object.entries(v).filter(([k])=>!SKIP_KEYS.has(k)).map(([,x])=>extractText(x)).filter(Boolean).join('\n')
 return ''
}
function initSchema(db){
 db.exec('PRAGMA journal_mode=WAL')
 db.exec('PRAGMA synchronous=NORMAL')
 db.exec('PRAGMA user_version=1')
 db.exec('CREATE TABLE IF NOT EXISTS docs(id TEXT PRIMARY KEY, rev INTEGER NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, at TEXT NOT NULL)')
 db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(id UNINDEXED, rev UNINDEXED, title, body, tokenize='unicode61 remove_diacritics 2')")
}
function openDb(file){
 const db=new DatabaseSync(file)
 try{
  const check=db.prepare('PRAGMA quick_check').get()
  if(Object.values(check)[0]!=='ok')throw Error('索引损坏：'+JSON.stringify(check))
  initSchema(db)
  return db
 }catch(e){try{db.close()}catch{};throw e} // Windows 下必须释放句柄才能删除损坏文件
}
// openFts(root) → {indexDoc,search,removeDoc,rebuild,close,stats,file,recovered}
// 打开时做 quick_check；损坏则删除 index.sqlite(-wal/-shm) 重建空库并置 recovered=true，
// 调用方应随后用 rebuild(所有文档) 恢复索引（索引是可再生的派生数据，资料 JSON 才是权威）。
export function openFts(root){
 mkdirSync(root,{recursive:true})
 const file=join(root,'index.sqlite')
 let db,recovered=false
 try{db=openDb(file)}catch{
  try{db?.close()}catch{}
  for(const suffix of ['','-wal','-shm'])rmSync(file+suffix,{force:true})
  db=openDb(file)
  recovered=true
 }
 const tx=fn=>{db.exec('BEGIN');try{fn();db.exec('COMMIT')}catch(e){try{db.exec('ROLLBACK')}catch{};throw e}}
 const delStmt=()=>db.prepare('DELETE FROM fts WHERE id=?')
 function indexInner(id,rev,title,bodyJson){
  if(typeof id!=='string'||!id)throw Error('无效文档 id')
  const body=extractText(bodyJson),at=new Date().toISOString()
  delStmt().run(id)
  db.prepare('DELETE FROM docs WHERE id=?').run(id)
  db.prepare('INSERT INTO docs(id,rev,title,body,at) VALUES(?,?,?,?,?)').run(id,rev,title,body,at)
  db.prepare('INSERT INTO fts(id,rev,title,body) VALUES(?,?,?,?)').run(id,rev,tokenizeText(title),tokenizeText(body))
 }
 function indexDoc(id,rev,title,bodyJson){tx(()=>indexInner(id,rev,title,bodyJson))}
 function removeDoc(id){tx(()=>{delStmt().run(id);db.prepare('DELETE FROM docs WHERE id=?').run(id)})}
  function rebuild(entries){tx(()=>{
   db.exec('DELETE FROM fts');db.exec('DELETE FROM docs')
   for(const e of entries){try{indexInner(e.id,e.rev,e.title,e.bodyJson)}catch(err){console.warn('fts: skip unindexable doc',e.id,String(err&&err.message||err))}} // L-1: one poison doc must not block startup
  })}
 function snippet(title,body,q){
  const text=title+'\n'+body,lower=text.toLowerCase()
  let idx=-1
  for(const m of String(q).matchAll(SEGMENT)){
   const i=lower.indexOf(m[0].toLowerCase())
   if(i>=0&&(idx<0||i<idx))idx=i
  }
  if(idx<0)return text.slice(0,80)
  const from=Math.max(0,idx-30),to=Math.min(text.length,idx+60)
  return (from>0?'…':'')+text.slice(from,to).replace(/\n/g,' ')+(to<text.length?'…':'')
 }
 function search(query,{limit=20}={}){
  const expr=buildMatch(query)
  if(!expr)return []
  const rows=db.prepare('SELECT id,rev,rank FROM fts WHERE fts MATCH ? ORDER BY rank LIMIT ?').all(expr,limit)
  const get=db.prepare('SELECT title,body FROM docs WHERE id=?')
  return rows.map(r=>{
   const d=get.get(r.id)
   return {id:r.id,rev:r.rev,title:d?.title??'',score:r.rank,snippet:d?snippet(d.title,d.body,query):''}
  })
 }
  function stats(){
   return {docs:db.prepare('SELECT COUNT(*) AS n FROM docs').get().n,file,journal:'wal',recovered}
  }
  function listRevs(){return db.prepare('SELECT id,rev FROM docs').all().map(r=>[r.id,r.rev])}
  return {indexDoc,search,removeDoc,rebuild,stats,listRevs,close:()=>db.close(),file,recovered}
}
