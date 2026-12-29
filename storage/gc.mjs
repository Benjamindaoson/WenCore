// storage/gc.mjs — 崩溃残留清理（建议由 server.mjs 启动时调用；本团队不改 server.mjs）。
// save() 的发布点是 linkSync(tmp→rev)；tmp 只作为硬链接源，发布后任何已提交版本都不依赖
// tmp 文件名，因此进程被强杀遗留的 *.tmp（写一半或已写完未 unlink）都可安全删除。
import {readdirSync,readFileSync,unlinkSync,existsSync} from 'node:fs'
import {join} from 'node:path'
export function sweepTmp(root){
  let removed=0,partial=0
  if(!existsSync(root))return {removed,partial}
  for(const id of readdirSync(root).filter(x=>/^[a-f0-9-]{36}$/.test(x))){
   const dir=join(root,id)
   // R3-5: a concurrent process may remove the dir between enumeration and read.
   try{
    for(const f of readdirSync(dir).filter(x=>/^[a-f0-9-]{36}\.tmp$/.test(x))){
     const p=join(dir,f)
     try{JSON.parse(readFileSync(p,'utf8'))}catch{partial++}
     // R2-2: AV/indexer may hold the handle (EBUSY); skip rather than fail startup.
     try{unlinkSync(p);removed++}catch{}
    }
   }catch{}
  }
 return {removed,partial}
}
