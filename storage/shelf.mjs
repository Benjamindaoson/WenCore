// storage/shelf.mjs — WenCore 书房整理态（收藏 / 回收站 / 文稿归类）
// 设计：资料库根下 shelf.json（权威数据，文件即权威，同 library/materials/books）。
// 只存整理标记与归类，不复制/删除正文：回收站是软删除（trashed 映射），文稿全部版本
// 与内容仍由 library() 保管；恢复/彻底删除都只改本文件与（彻底删除时）library 目录。
// 写入一律 tmp+rename 原子发布；打开时清扫崩溃残留 *.tmp。单服务语义：由 launch() 打开。
import {randomUUID} from 'node:crypto'
import {mkdirSync,readFileSync,writeFileSync,renameSync,unlinkSync,existsSync,readdirSync,rmSync} from 'node:fs'
import {join} from 'node:path'

const ID=/^[a-f0-9-]{36}$/ // 与 library() 的文稿 id 口径一致
const KINDS=['doc','material','book']
const MAX_FOLDER=60
const MAX_ITEMS=20000

function normKey(kind,id){
 if(!KINDS.includes(kind))throw Error('无效对象类型：'+kind)
 const s=String(id??'')
 // 文稿/书籍为 uuid；素材为 sha256（内容寻址）
 const ok=kind==='material'?/^[a-f0-9]{64}$/.test(s):ID.test(s)
 if(!ok)throw Error('无效对象 id')
 return kind+':'+s
}
function normFolder(v){
 if(typeof v!=='string')throw Error('无效归类：需要文本')
 return v.trim().slice(0,MAX_FOLDER)
}
function norm(input){
 const d=input&&typeof input==='object'?input:{}
 const map=(src,fn)=>{
  const out={}
  if(src&&typeof src==='object')for(const [k,v] of Object.entries(src)){
   if(Object.keys(out).length>=MAX_ITEMS)throw Error('整理标记过多')
   const [kind,...rest]=k.split(':')
   try{out[normKey(kind,rest.join(':'))]=fn(v)}catch{}
  }
  return out
 }
 return {
  favorites:map(d.favorites,v=>typeof v==='string'&&!Number.isNaN(Date.parse(v))?v:new Date().toISOString()),
  trashed:map(d.trashed,v=>typeof v==='string'&&!Number.isNaN(Date.parse(v))?v:new Date().toISOString()),
  folders:map(d.folders,normFolder),
 }
}

// openShelf(root) → {state,favorite,trash,restore,folder,purge,stats}
// exists(id) 由调用方注入（server 侧为 library().versions(id).length>0），
// 保证收藏/回收站只作用于真实存在的文稿；purge 只删除真实文稿目录。
export function openShelf(root,exists){
 mkdirSync(root,{recursive:true})
 const file=join(root,'shelf.json')
 for(const f of readdirSync(root).filter(x=>/^shelf-[\w-]+\.tmp$/.test(x))){try{unlinkSync(join(root,f))}catch{}}
 let state={favorites:{},trashed:{},folders:{}}
 if(existsSync(file)){
  try{state=norm(JSON.parse(readFileSync(file,'utf8')))}catch{state={favorites:{},trashed:{},folders:{}}}
 }
 function commit(){
  const tmp=join(root,'shelf-'+randomUUID()+'.tmp')
  try{
   writeFileSync(tmp,JSON.stringify(state),{flag:'wx',flush:true})
   renameSync(tmp,file)
  }finally{try{unlinkSync(tmp)}catch{}}
  return publicState()
 }
 function publicState(){
  // 只返回仍存在的文稿标记（被外部删除的文稿不产生幽灵条目）
  const keep=o=>Object.fromEntries(Object.entries(o).filter(([k])=>{
   const [kind,id]=k.split(':')
   return kind==='doc'?Boolean(exists?.(id)):true
  }))
  return {favorites:keep(state.favorites),trashed:keep(state.trashed),folders:keep(state.folders)}
 }
 function favorite(kind,id,on){
  const k=normKey(kind,id)
  if(on)state.favorites[k]=new Date().toISOString()
  else delete state.favorites[k]
  return commit()
 }
 function trash(kind,id){
  const k=normKey(kind,id)
  state.trashed[k]=new Date().toISOString()
  delete state.favorites[k]
  return commit()
 }
 function restore(kind,id){
  delete state.trashed[normKey(kind,id)]
  return commit()
 }
 function folder(kind,id,name){
  const k=normKey(kind,id)
  const v=normFolder(name)
  if(v)state.folders[k]=v
  else delete state.folders[k]
  return commit()
 }
 /** 彻底删除：仅文稿支持（删除全部版本目录，不可恢复，调用方须先确认）。 */
 function purge(id){
  const s=String(id??'')
  if(!ID.test(s))throw Error('无效文稿 id')
  const k='doc:'+s
  if(!state.trashed[k])throw Error('只能彻底删除回收站中的文稿')
  const dir=join(root,s)
  if(existsSync(dir))rmSync(dir,{recursive:true,force:true})
  delete state.trashed[k];delete state.favorites[k];delete state.folders[k]
  return commit()
 }
 return {state:publicState,favorite,trash,restore,folder,purge,stats:()=>({favorites:Object.keys(state.favorites).length,trashed:Object.keys(state.trashed).length})}
}