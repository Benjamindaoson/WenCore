// 文枢前端应用层：六工作空间路由 + 资料库/素材/书籍交互 + 出版入口。
// 文档操作一律经统一 Editor API（editor-api/registry + src/editor/api 的 WenEditor 面）；
// 本文件与 workspaces/* 不 import 任何 prosemirror-*，内核实现只在 src/editor/adapter.ts。
import {registerAdapter,createEditor} from '../editor-api/registry.mjs'
import type {CreateOptions} from '../editor-api/registry'
import {createWenAdapter} from './editor/adapter'
import type {WenEditor,WenDoc,WenDocPersisted,Chapter} from './editor/api'
import {publish} from './publish'
import {hydrateIcons,sourceBadge,escapeHtml,icon} from './ui/icons'
import * as home from './workspaces/home'
import * as materialSpace from './workspaces/material'
import * as arrange from './workspaces/arrange'
import * as readSpace from './workspaces/read'
import * as publishSpace from './workspaces/publish-view'
import type {Ctx,Mode,Reading,MatRow,ShelfState} from './workspaces/types'
import {MODE_LABEL} from './workspaces/types'
const el=(id:string)=>document.getElementById(id) as HTMLInputElement
const title=el('title'),notes=el('notes'),status=el('status'),loss=el('loss')
const key=location.hash.slice(1)
async function api(action:string,arg:unknown={}){
 const r=await fetch('/'+action,{method:'POST',headers:{'x-wen':key},body:JSON.stringify(arg),signal:AbortSignal.timeout(15000)})
 if(!r.ok)throw Error(r.status===413?'超过本地版本大小限制':await r.text())
 return r.json()
}
function error(e:unknown){status.textContent=String(e);console.error(e)}
window.onunhandledrejection=e=>{e.preventDefault();error(e.reason)}
// Electron does not implement window.prompt; use an in-page modal everywhere.
function ask(message:string,value=''):Promise<string|null>{
 return new Promise(res=>{
  if(document.getElementById('wen-modal')){res(null);return}
  const prev=document.activeElement as HTMLElement|null
  const box=document.createElement('div');box.id='wen-modal'
  box.setAttribute('role','dialog');box.setAttribute('aria-modal','true');box.setAttribute('aria-labelledby','wen-modal-msg')
  box.style.cssText='position:fixed;inset:0;background:rgba(18,32,27,.45);display:flex;align-items:center;justify-content:center;z-index:99'
  const panel=document.createElement('div')
  panel.style.cssText='background:#FAF7F1;border-radius:10px;padding:20px 24px;min-width:380px;max-width:560px;box-shadow:0 12px 40px rgba(0,0,0,.25);font:14px/1.6 system-ui,"Microsoft YaHei",sans-serif;color:#20261f'
  const label=document.createElement('div');label.id='wen-modal-msg';label.style.cssText='margin-bottom:10px;white-space:pre-wrap';label.textContent=message
  const input=document.createElement('input');input.id='wen-modal-input';input.value=value
  input.style.cssText='width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid #c9c2b4;border-radius:6px;background:#fff'
  const row=document.createElement('div');row.style.cssText='display:flex;gap:8px;justify-content:flex-end;margin-top:14px'
  const ok=document.createElement('button');ok.id='wen-modal-ok';ok.textContent='确定'
  ok.style.cssText='padding:6px 18px;border:none;border-radius:6px;background:#173F35;color:#FAF7F1;cursor:pointer'
  const cancel=document.createElement('button');cancel.id='wen-modal-cancel';cancel.textContent='取消'
  cancel.style.cssText='padding:6px 18px;border:1px solid #c9c2b4;border-radius:6px;background:#fff;cursor:pointer'
  const done=(v:string|null)=>{box.remove();document.body.inert=false;(prev?.isConnected?prev:editor.dom).focus();res(v)}
  ok.onclick=()=>done(input.value);cancel.onclick=()=>done(null)
  box.onkeydown=e=>{if(e.isComposing||e.keyCode===229)return;if(e.key==='Escape'){e.preventDefault();done(null)}}
  // Qwen R1-2: IME composition Enter must not submit the modal.
  input.onkeydown=e=>{if(e.isComposing||e.keyCode===229)return;if(e.key==='Enter'){e.preventDefault();done(input.value)}}
  row.append(ok,cancel);panel.append(label,input,row);box.append(panel)
  // Qwen R1-1/3: modal is a sibling of <body>; inert background prevents
  // stale-position edits, reentry and focus escape.
  document.documentElement.append(box)
  document.body.inert=true
  input.focus();input.select()
 })
}
// ---- 统一 Editor API：生产内核适配器经 registry 注册（开发期可切 mock） ----
// 能力协商：产品必需能力缺失即显式失败（不静默降级）；pagination 由出版侧 Paged.js 提供。
registerAdapter('wen-pm',(options:CreateOptions)=>createWenAdapter(options as {mount:HTMLElement}))
const editor:WenEditor=createEditor('wen-pm',{
 mount:document.querySelector('article') as HTMLElement,
 requireCapabilities:{math:true,tables:true,images:true,lists:true,blockquote:true,code:true,undoRedo:true,selection:true,drag:true,annotations:true,crossRef:true,numbering:true,focusMode:true},
 negotiateWith:{pagination:true},
}) as WenEditor
const EMPTY_BODY={type:'doc',content:[{type:'paragraph'}]}
const blankDoc=():WenDoc=>({format:1,id:'',rev:0,title:'',notes:'',body:EMPTY_BODY as WenDoc['body'],sources:[],loss:''})
editor.loadDocument(blankDoc())
let id='',rev=0,dirty=false,timer=0,sources:{html:string,text:string,issues:string[],material?:string}[]=[]
/** /get 返回带 head（最新版本号）；回退版本时 rev 为所读版本号。 */
type FetchedDoc=WenDocPersisted&{head?:number}
// Team G 素材库：拖拽 MIME（正文落点高亮与阻止分支在适配器内，回调上报到状态栏）。
const MAT_MIME='application/x-wen-material'
const CH_MIME='application/x-wen-chapter'
function changed(){
 dirty=true;status.textContent='待保存';clearTimeout(timer)
 timer=window.setTimeout(()=>save().catch(error),900)
}
let outlineBlocks:string|null=null
function outline(){
 const hs=editor.getHeadings().filter(h=>h.level<=3)
 const sig=hs.map(h=>h.block+':'+h.level).join('|')
 const box=el('outline')
 if(sig!==outlineBlocks){box.replaceChildren();outlineBlocks=sig;for(const h of hs)button(box,h.label,()=>editor.scrollToBlock(h.block))}
 Array.from(box.children).forEach((b,i)=>{const h=hs[i];if(h&&b.textContent!==h.label)b.textContent=h.label})
}
// BUG-020: outline/track are O(doc) scans; keep them off the keystroke path.
let uiTimer=0
function scheduleUI(){clearTimeout(uiTimer);uiTimer=window.setTimeout(()=>{outline();track();syncEyebrow();syncPageInfo();runHooks()},120)}
/** 安全 ingest 经 EditorAPI；告警与原始来源仍由应用层记账（sources/loss 随版本保存）。 */
function ingest(html:string,text:string,warnings:string[]=[],atCoords?:{left:number,top:number},material?:string){
 editor.setPasteMode(el('paste').value==='纯文本')
 editor.ingest(html,text,warnings,atCoords)
 sources.push({html,text,issues:warnings,...(material?{material}:{})});loss.textContent+=[...warnings,''].join('\n');changed()
}
// 素材 chip 拖到正文：适配器给出落点视口坐标，ingest 素材 html（sources 记录素材 id，可撤销）。
editor.onMaterialDrop((mid,coords)=>{
 void (async()=>{
  try{
   const m=await api('material-get',{id:mid})
   ingest(m.html,m.text,[],coords,mid)
   status.textContent='已插入素材「'+m.title+'」'
   editor.focus()
  }catch(err){error(err)}
 })()
})
editor.onDropBlocked(()=>{status.textContent='已阻止拖放，请使用粘贴或导入'})
editor.onIngestError(error)
editor.onPasteIngest((html,text)=>ingest(html,text,[]))
editor.onMathEdit(latex=>ask('编辑 LaTeX',latex).then(v=>v||null))
// 文档事件 → 自动保存 / 表现层刷新（内核事务细节不出适配器）
editor.on('change',()=>{if(!switching)changed();scheduleUI()})
editor.on('selection',()=>{trackActive();syncPageInfo()})
editor.on('history',()=>syncHistoryButtons())
function button(box:HTMLElement,label:string,run:()=>unknown){
 const b=document.createElement('button');b.textContent=label;b.onclick=()=>{run()};box.append(b)
}
/** 工具命令：经 WenEditor 公共面执行（选区感知），执行后回到正文。 */
function command(label:string,run:()=>unknown){button(el('tools'),label,()=>{run();editor.focus()})}
command('撤销',()=>editor.undo());command('重做',()=>editor.redo())
command('正文',()=>editor.setParagraph())
for(const level of [1,2,3])command('H'+level,()=>editor.setHeading(level))
command('粗体',()=>editor.toggleMark('strong'));command('斜体',()=>editor.toggleMark('em'))
command('下划线',()=>editor.toggleMark('underline'));command('删除线',()=>editor.toggleMark('strike'))
command('引用',()=>editor.setBlockquote());command('代码',()=>editor.setCodeBlock())
button(el('tools'),'∑ 公式',async()=>{const latex=await ask('输入 LaTeX');if(latex)editor.insertMath(latex);editor.focus()})
button(el('tools'),'编号公式',async()=>{
 const latex=await ask('输入 LaTeX（块级公式，自动编号）')
 if(latex)editor.insertMath(latex,true)
 editor.focus()
})
/** 本地图片选择（3 MB 内 PNG/JPEG/WebP，createImageBitmap 真实解码校验）。 */
function pickImage(cb:(dataUrl:string,name:string)=>void){
 const input=document.createElement('input');input.type='file';input.accept='image/png,image/jpeg,image/webp'
 input.onchange=async()=>{
  const f=input.files?.[0];if(!f)return
  if(f.size>3000000||!/^image\/(png|jpeg|webp)$/.test(f.type))throw Error('请使用 3 MB 内的 PNG、JPEG 或 WebP')
  const image=await createImageBitmap(f);image.close()
  const reader=new FileReader()
  reader.onload=()=>cb(String(reader.result),f.name)
  reader.readAsDataURL(f)
 }
 input.click()
}
button(el('tools'),'插图（带题注）',()=>{
 pickImage(async(src,name)=>{
  const caption=await ask('输入图题（题注，自动编号）','插图')
  if(caption===null)return
  editor.insertFigure(src,name,caption)
 })
})
// 交叉引用 picker：复用 ask 模态契约（列表编号选择，同合并章节/书籍组装）。
button(el('tools'),'交叉引用',async()=>{
 const items=editor.listXrefTargets()
 if(!items.length){status.textContent='无可引用目标：请先插入编号公式、插图或标题';return}
 const sel=await ask('输入引用目标编号：\n'+items.map((it,i)=>(i+1)+' '+it.label).join('\n'))
 if(sel===null)return
 const it=items[Number(sel)-1]
 if(!it)throw Error('目标编号无效')
 editor.insertXrefByToken(it.token)
})
button(el('tools'),'表格',()=>{editor.insertTable(3,3);editor.focus()})
command('＋行',()=>editor.addRow());command('＋列',()=>editor.addColumn())
button(el('tools'),'原生粘贴',async()=>{
 const c=await api('paste')
 ingest(c.html,c.text,c.losses)
 editor.focus()
})
button(el('tools'),'合并章节',async()=>{
 const docs=(await api('list')).filter((d:{id:string})=>d.id!==id)
 if(!docs.length){status.textContent='请先保存另一篇文稿';return}
 const selection=await ask('按顺序输入章节编号，用逗号分隔。将追加到当前文稿末尾。\n'+docs.map((d:{title:string},i:number)=>(i+1)+' '+d.title).join('\n'))
 if(!selection)return
 const parts=selection.split(/[,，]/).map(s=>docs[Number(s.trim())-1])
 if(parts.some(d=>!d))throw Error('章节编号无效')
 document.body.inert=true
 try{
  const chapters=await Promise.all(parts.map(d=>api('get',{id:d.id})))
  editor.appendChapters(chapters.map(d=>({title:d.title,body:d.body})))
  loss.textContent+='已合并章节正文副本，笔记与原始来源保留在各自文稿中。\n'
 }finally{document.body.inert=false}
})
button(el('tools'),'图片',()=>{pickImage((src,name)=>editor.insertImageInline(src,name))})
button(el('tools'),'替换',async()=>{
 const from=await ask('查找文字（同一格式内）');if(!from)return
 const to=await ask('全部替换为');if(to===null)return
 editor.replaceAll(from,to)
})
let chain=Promise.resolve()
async function refresh(){
 const list=await api('list'),box=el('library');box.replaceChildren()
 docRows=list
 for(const d of list)button(box,d.title,()=>openDoc(d.id))
 const vs=await api('versions',{id});el('versions').replaceChildren(...vs.map((v:number)=>new Option('版本 '+v,String(v))))
 const rv=document.getElementById('read-versions') as HTMLSelectElement|null
 if(rv){rv.replaceChildren(...vs.map((v:number)=>new Option('版本 '+v,String(v))));rv.value=el('versions').value}
 const hb=document.getElementById('home-books'),hd=document.getElementById('home-docs')
 if(hb&&hd){
  hb.replaceChildren();hd.replaceChildren()
  try{const bs:{id:string,title:string,chapters:number}[]=await api('books')
   if(!bs.length)hb.textContent='暂无书籍项目'
   for(const b of bs)button(hb,b.title+'（'+b.chapters+'）',()=>{void openBook(b.id).then(()=>setMode('arrange'))})
  }catch{hb.textContent='书籍库不可用'}
  if(!list.length)hd.textContent='暂无文稿'
  for(const d of list.slice(0,20))button(hd,d.title,()=>{void openDoc(d.id).then(()=>setMode('write'))})
 }
 syncCrumb()
 syncHistoryButtons()
 runHooks()
}
function save(){
 chain=chain.catch(()=>{}).then(async()=>{
  if(!dirty)return
  dirty=false
  try{
   const r=await api('save',{...editor.getDocument(),id,rev,title:title.value,notes:notes.value,sources,loss:loss.textContent,reading})
   id=r.id;rev=r.rev;if(!dirty)status.textContent='已保存 · v'+rev
   await refresh()
  }catch(e){dirty=true;throw e}
 })
 return chain
}
let switching=false
function loadChecked(d:FetchedDoc){
 editor.loadDocument(d)
 if(editor.dom.querySelector('.wc-raw-block'))throw Error('存在未知节点，需要回退可读版本')
}
async function openDoc(target:string,v?:number){
 if(switching)return
 switching=true;document.body.inert=true
 try{
  await save()
  let d:FetchedDoc|null=target?await api('get',{id:target,v}):null
   try{loadChecked(d??blankDoc())}catch(e){
   if(v||!target)throw e
   const older:number[]=await api('versions',{id:target})
   let found=false
   for(const n of older.filter(n=>n<(d?.rev??0))){
     try{const previous:FetchedDoc=await api('get',{id:target,v:n});loadChecked(previous);d=previous;found=true;break}catch{}
   }
   if(!found)throw Error('所有版本均无法读取，请保留原始文件')
  }
  id=target;rev=d?.head||d?.rev||0
  title.value=d?.title||'未命名文稿';notes.value=d?.notes||'';sources=(d?.sources||[]) as typeof sources;loss.textContent=d?.loss||''
  // 阅读态数据（批注/摘录/书签/字号）随文稿版本往返；旧版本无该字段时回退空集。
  {const r=d?.reading
   reading={annotations:Array.isArray(r?.annotations)?r.annotations:[],bookmarks:Array.isArray(r?.bookmarks)?r.bookmarks:[],fontSize:Number(r?.fontSize)||18}}
  const rsn=document.getElementById('read-side-notes') as HTMLTextAreaElement|null
  if(rsn)rsn.value=notes.value
  status.textContent=d?(d.rev!==rev?'已回退至 v'+d.rev:'本地 · v'+rev):'新文稿'
  outline();track();await refresh()
  syncCrumb();syncEyebrow();syncPageInfo()
  if(mode==='read')readSpace.enter()
  if(mode==='arrange')arrange.render()
  if(v){changed();await save()}
 }finally{switching=false;document.body.inert=false}
}
// 新文稿默认标题：/save 校验 title 非空，面包屑输入必须有初值（否则自动保存全部失败）。
if(!title.value)title.value='未命名文稿'
title.oninput=notes.oninput=changed
// 阅读左栏笔记与素材面板笔记同源（同一 notes 字段，双向镜像）
{const rsn=document.getElementById('read-side-notes') as HTMLTextAreaElement|null
 if(rsn)rsn.oninput=()=>{notes.value=rsn.value;changed()}}
notes.addEventListener('input',()=>{const rsn=document.getElementById('read-side-notes') as HTMLTextAreaElement|null;if(rsn&&rsn.value!==notes.value)rsn.value=notes.value})
// Full-text search across the library (FTS5 via /search).
let searchTimer=0
el('search').oninput=()=>{clearTimeout(searchTimer);searchTimer=window.setTimeout(async()=>{
 const q=el('search').value.trim(),box=el('search-results');box.replaceChildren()
 if(!q)return
 try{const hits=await api('search',{q})
  for(const h of hits)button(box,h.title+'｜'+String(h.snippet||'').slice(0,40),()=>openDoc(h.id))
  if(!hits.length)box.textContent='无结果'
 }catch(e){error(e)}
},250)}
el('save').onclick=()=>{changed();save().catch(error)}
el('copy').onclick=async()=>{await chain.catch(()=>{});id='';rev=0;title.value+=' · 副本';changed();await save().catch(error)}
el('restore').onclick=()=>{if(id)openDoc(id,Number(el('versions').value)).catch(error)}
el('new').onclick=()=>openDoc('').catch(error)
el('export').onclick=()=>publish(el('format').value,title.value,editor.dom)
el('import').onclick=()=>el('file').click()
el('file').onchange=async()=>{
 const f=el('file').files?.[0];if(!f)return
 el('file').value=''
 if(f.size>12000000)throw Error('请分章导入')
 const s=await f.text()
 if(/\.json$/i.test(f.name)){
  const c=JSON.parse(s)
  if(c.version!==1||typeof c.html!=='string'||typeof c.text!=='string')throw Error('需要 WenCapture v1')
  ingest(c.html,c.text,Array.isArray(c.losses)?c.losses.map(String):[])
  // Team G: 捕获导入同时落入素材库（内容寻址去重）；素材库失败不影响正文导入。
  try{
   const m=await api('material-add',{title:typeof c.title==='string'?c.title:'',source:{platform:'capture',url:typeof c.url==='string'?c.url:'',at:new Date().toISOString()},html:c.html,text:c.text,tags:['捕获']})
   status.textContent=m.dedup?'素材已存在（内容去重）':'捕获已存为素材'
   await refreshMaterials()
  }catch(e){loss.textContent+='素材库保存失败：'+String(e)+'\n'}
 }else if(/\.html$/i.test(f.name))ingest(s,'')
 else ingest('',s)
}
// ---- 表现层：sidebar 目录/素材 toggle, focus mode, orchestration track, zoom ----
// Presentational only; derives from the WenEditor state, adds no backend contract.
function track(){
 const box=el('track-chips');box.replaceChildren()
 const {counts,firstBlock}=editor.stats()
 for(const [label,cls] of [['章节','chip-teal'],['公式','chip-lavender'],['代码','chip-blue'],['表格','chip-warm'],['图片','chip-amber']] as [string,string][]){
  const b=document.createElement('button');b.className='chip '+cls;b.type='button'
  b.textContent=label+' '+(counts[label]||0);b.title='跳转到首个'+label
  b.onclick=()=>{const p=firstBlock[label];if(p!=null)editor.scrollToBlock(p)}
  box.append(b)
 }
 trackChapters()
}
function setTab(tab:'toc'|'material'|'book'){
 // 兼容入口：既有测试点击 #tab-toc/#tab-material/#tab-book 仍驱动真实工作空间。
 if(tab==='book'){
  mode='write';document.body.dataset.mode='write'
  document.body.classList.remove('toc-off')
  for(const id of ['panel-home','panel-toc','panel-material','panel-arrange','panel-read','panel-settings'])el(id).hidden=true
  el('panel-book').hidden=false
  for(const id of ['home-view','material-view','arrange-view','publish-view'])el(id).hidden=true
  el('canvas').hidden=false
  el('toolbar').hidden=false;el('read-toolbar').hidden=true;el('read-panel').hidden=true
  el('publish-drawer').hidden=true;el('read-progress').hidden=true;el('read-pager').hidden=true
  el('mat-actionbar').hidden=true;el('back-write').hidden=true;el('track').hidden=false
  el('tab-toc').setAttribute('aria-pressed','false');el('tab-material').setAttribute('aria-pressed','false');el('tab-book').setAttribute('aria-pressed','true')
  document.querySelectorAll('#rail .rail-btn[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String((b as HTMLElement).dataset.mode==='write')))
  syncCrumb()
  return
 }
 setMode(tab==='material'?'material':'write')
 // 写作态目录按需：#tab-toc 打开目录栏（母版默认收起，03 无目录栏）。
 if(tab==='toc')document.body.classList.remove('toc-off')
}
el('tab-toc').onclick=()=>setTab('toc');el('tab-material').onclick=()=>{setTab('material');void refreshMaterials()}
el('tab-book').onclick=()=>{setTab('book');void refreshBooks()}
function setFocus(on:boolean){document.body.classList.toggle('focus',on);el('focus').setAttribute('aria-pressed',String(on))}
el('focus').onclick=()=>setFocus(!document.body.classList.contains('focus'))
el('track-toggle').onclick=()=>{const c=el('track-chips'),open=c.hidden;c.hidden=!open;el('track-chapters').hidden=!open;el('track-toggle').setAttribute('aria-expanded',String(open));el('track-toggle').textContent=open?'编排轨道 ▾':'编排轨道 ▴'}
el('zoom').onchange=()=>applyZoom(Number(el('zoom').value.replace('%',''))/100)
// 缺陷修复（compat-round-09 B1）：全局 Ctrl+S 必须带 IME 组合守卫，
// 否则中文组合中按 Ctrl+S 会提前保存半成品版本（v3→v4）。keyCode 229 覆盖旧 IME 事件。
window.addEventListener('keydown',e=>{
 if(e.isComposing||e.keyCode===229)return
 if(e.ctrlKey&&e.key==='s'){e.preventDefault();save().catch(error)}
 else if(e.key==='Escape'&&document.body.classList.contains('focus'))setFocus(false)
 else if(e.ctrlKey&&e.key==='f'&&mode!=='read'){e.preventDefault();setMode('write');el('search').focus();el('search').select()}
})
window.onbeforeunload=e=>{if(dirty||status.textContent==='待保存')e.preventDefault()}
// ---- Team G 章节轨道：chips 与正文共享同一 WenDoc，拖拽重排 h1 章节，单事务可撤销 ----
function chapters():Chapter[]{return editor.getChapters()}
function trackChapters(){
 const box=el('track-chapters');box.replaceChildren()
 const cs=chapters()
 if(!cs.length){box.textContent='暂无章节（H1）：用工具栏 H1 划分章节后，可拖拽芯片重排';return}
 cs.forEach((c,i)=>{
  const b=document.createElement('button');b.className='chip chip-teal chip-chapter';b.type='button';b.draggable=true
  b.textContent=(i+1)+' · '+(c.label.length>18?c.label.slice(0,18)+'…':c.label)
  b.title='拖拽重排章节：'+c.label
  b.onclick=()=>editor.scrollToBlock(c.block)
  b.ondragstart=e=>{e.dataTransfer?.setData(CH_MIME,String(i));if(e.dataTransfer)e.dataTransfer.effectAllowed='move';b.classList.add('dragging')}
  b.ondragend=()=>b.classList.remove('dragging')
  b.ondragover=e=>{if(e.dataTransfer?.types.includes(CH_MIME)){e.preventDefault();e.dataTransfer.dropEffect='move';b.classList.add('chip-over')}}
  b.ondragleave=()=>b.classList.remove('chip-over')
  b.ondrop=e=>{
   b.classList.remove('chip-over')
   const raw=e.dataTransfer?.getData(CH_MIME)
   if(raw==null||raw==='')return
   e.preventDefault();e.stopPropagation()
   editor.moveChapter(Number(raw),i)
   status.textContent='已重排章节「'+c.label+'」'
  }
  box.append(b)
 })
 // 拖到轨道空白处 = 移到全文末尾
 box.ondragover=e=>{if(e.dataTransfer?.types.includes(CH_MIME)){e.preventDefault();e.dataTransfer.dropEffect='move'}}
 box.ondrop=e=>{
  if(e.target!==box)return
  const raw=e.dataTransfer?.getData(CH_MIME)
  if(raw==null||raw==='')return
  e.preventDefault()
  editor.moveChapter(Number(raw),cs.length-1,true)
  status.textContent='已重排章节到末尾'
 }
 trackActive()
}
// 正文光标 → 轨道高亮（双向同步的另一半；编辑/重排后 track() 全量重建）
function trackActive(){
 const box=el('track-chapters'),active=editor.activeChapter()
 Array.from(box.children).forEach((b,i)=>b.classList.toggle('chip-active',i===active))
 syncEyebrow()
 if(mode==='read')readSpace.syncCursor()
}
// ---- Team G 素材面板：列表 + 标签过滤 + 搜索 + 预览 + 拖拽/插入 ----
let matTag='',matQuery='',matSelected=''
function matItemRow(r:MatRow){
 const item=document.createElement('div');item.className='mat-item';item.draggable=true;item.dataset.id=r.id
 const open=document.createElement('button');open.className='mat-open';open.type='button';open.textContent=r.title;open.title='预览素材'
 open.onclick=()=>{void previewMaterial(r.id);void materialSpace.preview(r.id);if(mode!=='material')setMode('material')}
 const meta=document.createElement('span');meta.className='mat-meta'
 meta.innerHTML=sourceBadge(r.source?.platform||'manual')+'<span>'+escapeHtml(r.snippet??(r.chars!=null?r.chars+' 字':''))+'</span>'
 const tags=document.createElement('span');tags.className='mat-item-tags';tags.textContent=(r.tags??[]).map(t=>'#'+t).join(' ')
 const actions=document.createElement('div');actions.className='mat-actions'
 const insert=document.createElement('button');insert.type='button';insert.textContent='插入正文'
 insert.onclick=async()=>{try{const m=await api('material-get',{id:r.id});ingest(m.html,m.text,[],undefined,m.id);editor.focus()}catch(e){error(e)}}
 const tagBtn=document.createElement('button');tagBtn.type='button';tagBtn.textContent='标签'
 tagBtn.onclick=async()=>{
  try{
   const m=await api('material-get',{id:r.id})
   const v=await ask('编辑标签（逗号分隔）',m.tags.join(','))
   if(v===null)return
   await api('material-tags',{id:r.id,tags:v.split(/[,，]/).map(s=>s.trim()).filter(Boolean)})
   await refreshMaterials()
  }catch(e){error(e)}
 }
 const del=document.createElement('button');del.type='button';del.textContent='删除'
 del.onclick=async()=>{
  if(!confirm('删除素材「'+r.title+'」？正文中已插入的内容不受影响。'))return
  try{await api('material-remove',{id:r.id});if(matSelected===r.id){matSelected='';el('material-preview').hidden=true}await refreshMaterials()}catch(e){error(e)}
 }
 actions.append(insert,tagBtn,del)
 item.append(open,meta,tags,actions)
 item.ondragstart=e=>{e.dataTransfer?.setData(MAT_MIME,r.id);if(e.dataTransfer){e.dataTransfer.effectAllowed='copy';e.dataTransfer.setData('text/plain',r.title)}item.classList.add('dragging')}
 item.ondragend=()=>item.classList.remove('dragging')
 return item
}
function renderMaterials(rows:MatRow[],all:MatRow[]){
 matRows=all
 const tagBox=el('material-tags');tagBox.replaceChildren()
 const mk=(label:string,tag:string)=>{const b=document.createElement('button');b.type='button';b.textContent=label;b.setAttribute('aria-pressed',String(matTag===tag));b.onclick=()=>{matTag=tag;void refreshMaterials()};tagBox.append(b)}
 mk('全部','')
 for(const t of [...new Set(all.flatMap(i=>i.tags??[]))])mk('#'+t,t)
 const box=el('material-list');box.replaceChildren()
 if(!rows.length)box.textContent=all.length?'无匹配素材':'暂无素材：导入捕获 JSON 会自动存入素材库'
 for(const r of rows)box.append(matItemRow(r))
  materialSpace.markActive(materialSpace.currentId())
  materialSpace.renderFilters(all)
  if(mode==='material')void materialSpace.renderView()
}
async function refreshMaterials(){
 try{
  const all=await api('materials')
   let rows:MatRow[]=all
   if(matQuery.trim())rows=await api('material-search',{q:matQuery.trim(),...(matTag?{tag:matTag}:{})})
   else if(matTag)rows=await api('materials',{tag:matTag})
   rows=await materialSpace.filterRows(rows,all)
   renderMaterials(rows,all)
 }catch(e){el('material-list').textContent='素材库不可用：'+String(e)}
}
async function previewMaterial(id:string){
 try{
  const m=await api('material-get',{id})
  matSelected=id
  const box=el('material-preview');box.replaceChildren();box.hidden=false
  const h=document.createElement('h5');h.textContent=m.title
  const src=document.createElement('div');src.className='mat-src'
  src.textContent=[m.source.platform,m.source.url,m.source.at].filter(Boolean).join(' · ')
  const tags=document.createElement('div');tags.className='mat-src';tags.textContent='标签：'+(m.tags.join('、')||'无')+' · rev '+m.rev
  const pre=document.createElement('pre');pre.textContent=(m.text||m.html.replace(/<[^>]*>/g,' ')).slice(0,1200)
  const insert=document.createElement('button');insert.type='button';insert.textContent='插入正文（当前光标处）'
  insert.onclick=()=>{ingest(m.html,m.text,[],undefined,m.id);editor.focus()}
  const close=document.createElement('button');close.type='button';close.textContent='关闭预览'
  close.onclick=()=>{box.hidden=true;matSelected=''}
  box.append(h,src,tags,pre,insert,close)
 }catch(e){error(e)}
}
let matTimer=0
el('material-search').oninput=()=>{clearTimeout(matTimer);matTimer=window.setTimeout(()=>{matQuery=el('material-search').value;void refreshMaterials()},250)}
// ---- Team I-bookui 书籍创作：书籍项目面板 + 章节树拖拽重排 + 整书装配预览/导出 ----
// 书籍只引用文稿 id（storage/books.mjs），正文权威仍在 library()；装配经 /book-assemble
// 在服务端完成（纯 JSON 变换，Node 可测），浏览器经 WenEditor.renderBody 序列化。
const BK_MIME='application/x-wen-book-chapter'
type BookChapter={docId:string,title:string,level:number}
type Book={id:string,title:string,author:string,chapters:BookChapter[],cover:string,frontmatter:string,rev:number,at:string}
let bookId='',book:Book|null=null
async function refreshBooks(){
 try{
  const list:{id:string,title:string,author:string,chapters:number}[]=await api('books')
  const box=el('book-list');box.replaceChildren()
  if(!list.length){box.textContent='暂无书籍：点击「＋ 新建书籍」开始';return}
  for(const b of list){
   const row=document.createElement('div');row.className='book-item'+(b.id===bookId?' book-active':'')
   const open=document.createElement('button');open.type='button';open.className='book-open';open.textContent=b.title;open.title='打开书籍项目'
   open.onclick=()=>void openBook(b.id)
   const meta=document.createElement('span');meta.className='book-meta';meta.textContent=(b.author?b.author+' · ':'')+b.chapters+' 个条目'
   row.append(open,meta);box.append(row)
  }
 }catch(e){el('book-list').textContent='书籍库不可用：'+String(e)}
}
async function openBook(id:string){
 try{
  book=await api('book-get',{id});bookId=id
  home.setActiveBook(id)
  renderBook();await refreshBooks()
  status.textContent='书籍 · '+book!.title+' · v'+book!.rev
  syncCrumb()
  if(mode==='arrange')arrange.render()
  if(mode==='home')void home.render()
 }catch(e){error(e)}
}
// 书籍更新串行化（同 save() 的 chain 思路）：连续编辑/拖拽不会以过期 rev 互相冲突。
// patch 可为函数，在队列执行时基于最新 book 计算，避免快速连续重排覆盖前一次结果。
let bookChain:Promise<unknown>=Promise.resolve()
function mutateBook(patch:Partial<Book>|((b:Book)=>Partial<Book>),msg:string){
 bookChain=bookChain.catch(()=>{}).then(async()=>{
  if(!book)return
  const p=typeof patch==='function'?patch(book):patch
  book=await api('book-update',{id:book.id,rev:book.rev,...p})
  renderBook();await refreshBooks()
  status.textContent=msg+' · v'+book!.rev
 })
 return bookChain
}
function renderBook(){
 const ed=el('book-editor')
 if(!book){ed.hidden=true;return}
 ed.hidden=false
 el('book-title').value=book.title
 el('book-author').value=book.author
 el('book-frontmatter').value=book.frontmatter
 const img=document.getElementById('book-cover-img') as HTMLImageElement
 if(book.cover){img.src=book.cover;img.hidden=false}else{img.removeAttribute('src');img.hidden=true}
 renderBookChapters()
 if(!el('book-toc-view').hidden)renderBookToc()
}
// 章节树拖拽重排：复用章节轨道的 HTML5 拖拽契约（专用 MIME + 单步提交）。
// 书籍侧的「一次重排 = 一个原子更新」：整表提交 /book-update，服务端 tmp+rename 原子发布。
function renderBookChapters(){
 const box=el('book-chapters');box.replaceChildren()
 if(!book)return
 if(!book.chapters.length){box.textContent='暂无章节：用「＋ 篇 / ＋ 章节」从现有文稿组装';return}
 book.chapters.forEach((c,i)=>{
  const row=document.createElement('div');row.className='book-chapter'+(c.level===1?' book-part':'');row.draggable=true;row.dataset.index=String(i)
  const grip=document.createElement('span');grip.className='book-grip';grip.textContent=c.level===1?'篇':'章'
  const label=document.createElement('button');label.type='button';label.className='book-chapter-title'
  label.textContent=(i+1)+' · '+(c.title.length>20?c.title.slice(0,20)+'…':c.title)
  label.title=c.level===1?'篇标题（不引用文稿）':'打开文稿：'+c.title
  label.onclick=()=>{if(c.docId)void openDoc(c.docId).catch(error)}
  const del=document.createElement('button');del.type='button';del.className='book-chapter-del';del.textContent='移除';del.title='从书籍移除（不删除文稿）'
  // R5-2: match by chapter identity (docId+title+level), not stale render-time index.
  del.onclick=()=>void mutateBook(b=>{const k=bkey(c);const j=b.chapters.findIndex(x=>bkey(x)===k);return {chapters:j<0?b.chapters:b.chapters.filter((_,idx)=>idx!==j)}},'已移除「'+c.title+'」')
  row.append(grip,label,del)
  row.ondragstart=e=>{e.dataTransfer?.setData(BK_MIME,bkey(c));if(e.dataTransfer)e.dataTransfer.effectAllowed='move';row.classList.add('dragging')}
  row.ondragend=()=>row.classList.remove('dragging')
  row.ondragover=e=>{if(e.dataTransfer?.types.includes(BK_MIME)){e.preventDefault();e.dataTransfer.dropEffect='move';row.classList.add('book-over')}}
  row.ondragleave=()=>row.classList.remove('book-over')
  row.ondrop=e=>{
   row.classList.remove('book-over')
   const raw=e.dataTransfer?.getData(BK_MIME)
   if(raw==null||raw==='')return
   e.preventDefault();e.stopPropagation()
   void moveBookChapterByKey(raw,bkey(c))
  }
  box.append(row)
 })
 // 拖到章节树空白处 = 移到全书末尾（同章节轨道语义）
 box.ondragover=e=>{if(e.dataTransfer?.types.includes(BK_MIME)){e.preventDefault();e.dataTransfer.dropEffect='move'}}
 box.ondrop=e=>{
  if(e.target!==box)return
  const raw=e.dataTransfer?.getData(BK_MIME)
  if(raw==null||raw==='')return
  e.preventDefault()
  void moveBookChapterByKey(raw,null,true)
 }
}
// R5-2: resolve source/target by identity inside the patch (latest book), immune to
// stale render-time indices under fast clicks / queued mutations.
const bkey=(x:{docId?:string,title:string,level:number})=>JSON.stringify({d:x.docId||'',t:x.title,l:x.level})
async function moveBookChapterByKey(src:string,target:string|null,toEnd=false){
 if(!book)return
 await mutateBook(b=>{
  const next=b.chapters.slice()
  const from=next.findIndex(x=>bkey(x)===src)
  if(from<0)return {chapters:b.chapters}
  const [item]=next.splice(from,1)
  if(toEnd||target==null)next.push(item)
  else{const to=next.findIndex(x=>bkey(x)===target);if(to<0){next.splice(from,0,item);return {chapters:b.chapters}}next.splice(to,0,item)}
  return {chapters:next}
 },'已重排章节')
}
function renderBookToc(){
 const box=el('book-toc-view');box.replaceChildren()
 if(!book||!book.chapters.length){box.textContent='（尚无章节）';return}
 const ol=document.createElement('ol')
 let lastPart:HTMLLIElement|null=null
 for(const c of book.chapters){
  const li=document.createElement('li');li.textContent=c.title
  if(c.level===1){ol.append(li);lastPart=li}
  else if(lastPart){
   let sub=lastPart.querySelector('ul')
   if(!sub){sub=document.createElement('ul');lastPart.append(sub)}
   sub.append(li)
  }else ol.append(li)
 }
 box.append(ol)
}
el('book-new').onclick=async()=>{
 const t=await ask('输入书名','未命名书籍')
 if(!t||!t.trim())return
 try{
  const r=await api('book-create',{title:t.trim(),author:'',chapters:[],cover:'',frontmatter:''})
  await openBook(r.id)
 }catch(e){error(e)}
}
el('book-title').onchange=()=>void mutateBook({title:el('book-title').value},'书籍设置已更新')
el('book-author').onchange=()=>void mutateBook({author:el('book-author').value},'书籍设置已更新')
el('book-frontmatter').onchange=()=>void mutateBook({frontmatter:el('book-frontmatter').value},'前言已更新')
el('book-cover').onclick=()=>{pickImage(src=>void mutateBook({cover:src},'封面已更新'))}
el('book-cover-clear').onclick=()=>void mutateBook({cover:''},'封面已移除')
el('book-add-part').onclick=async()=>{
 if(!book)return
 const t=await ask('输入篇标题（篇为分隔标题，不引用文稿）')
 if(!t||!t.trim())return
 await mutateBook(b=>({chapters:[...b.chapters,{docId:'',title:t.trim(),level:1}]}),'已添加篇「'+t.trim()+'」')
 el('book-chapters').lastElementChild?.scrollIntoView({block:'nearest'})
}
el('book-add-chapter').onclick=async()=>{
 if(!book)return
 try{
  const docs:{id:string,title:string}[]=await api('list')
  if(!docs.length){status.textContent='请先创建文稿，再组装书籍';return}
  const selection=await ask('按顺序输入文稿编号，用逗号分隔，追加为章。\n'+docs.map((d,i)=>(i+1)+' '+d.title).join('\n'))
  if(!selection)return
  const parts=selection.split(/[,，]/).map(s=>docs[Number(s.trim())-1])
  if(parts.some(d=>!d))throw Error('文稿编号无效')
 await mutateBook(b=>({chapters:[...b.chapters,...parts.map(d=>({docId:d.id,title:d.title,level:2}))]}),'已添加 '+parts.length+' 章')
 el('book-chapters').lastElementChild?.scrollIntoView({block:'nearest'})
 }catch(e){error(e)}
}
el('book-toc').onclick=()=>{
 const box=el('book-toc-view'),open=box.hidden
 box.hidden=!open
 el('book-toc').setAttribute('aria-expanded',String(open))
 if(open)renderBookToc()
}
el('book-delete').onclick=async()=>{
 if(!book)return
 if(!confirm('删除书籍项目「'+book.title+'」？文稿本身不受影响。'))return
 try{
  await api('book-delete',{id:book.id})
  bookId='';book=null;renderBook();await refreshBooks()
  status.textContent='书籍项目已删除（文稿保留）'
 }catch(e){error(e)}
}
// 整书装配：服务端 /book-assemble 返回 WenDoc JSON（封面/书名/前言/自动目录/篇—章—节），
// 浏览器经 WenEditor.renderBody 校验并序列化，预览与导出共享同一装配结果。
async function assembleCurrentBook(){
 if(!book)throw Error('请先选择书籍')
 const r=await api('book-assemble',{id:book.id})
 return {main:editor.renderBody(r.body),title:String(r.title),warnings:(r.warnings||[]) as string[]}
}
let bookPreviewBox:HTMLElement|null=null
function closeBookPreview(){
 bookPreviewBox?.remove();bookPreviewBox=null
 if(!document.getElementById('wen-modal'))document.body.inert=false
}
el('book-preview').onclick=async()=>{
 try{
  const {main,title,warnings}=await assembleCurrentBook()
  closeBookPreview()
  const box=document.createElement('div');box.id='book-preview-modal'
  box.setAttribute('role','dialog');box.setAttribute('aria-modal','true');box.setAttribute('aria-label','整书预览：'+title)
  const bar=document.createElement('div');bar.className='book-preview-bar'
  const h=document.createElement('strong');h.textContent='整书预览 · '+title+'（只读）'
  const close=document.createElement('button');close.id='book-preview-close';close.type='button';close.textContent='关闭预览'
  close.onclick=closeBookPreview
  bar.append(h,close)
  const page=document.createElement('div');page.className='book-page ProseMirror';page.append(main)
  box.append(bar,page)
  box.onkeydown=e=>{if(e.isComposing||e.keyCode===229)return;if(e.key==='Escape'){e.preventDefault();closeBookPreview()}}
  document.documentElement.append(box)
  document.body.inert=true
  bookPreviewBox=box
  if(warnings.length)loss.textContent+=warnings.join('\n')+'\n'
  close.focus()
 }catch(e){error(e)}
}
// PDF：publish('PDF') 打印的是当前页面文稿，整书需临时挂载装配结果作为唯一打印主体
//（同 publishPaged 的 guard 思路），打印后恢复，不触碰编辑器状态。
async function printBookPdf(title:string,main:HTMLElement){
 const host=document.createElement('div');host.id='book-print-host';host.className='ProseMirror';host.append(main)
 const guard=document.createElement('style')
 guard.textContent='@media screen{#book-print-host{position:fixed;inset:0;z-index:2147483647;overflow:auto;background:#fff;padding:48px 64px}}@media print{body>*:not(#book-print-host){display:none!important}#book-print-host{position:static;overflow:visible;padding:0}}'
 const prevTitle=document.title
 document.head.append(guard);document.body.append(host);document.title=title
 try{await document.fonts.ready;window.print()}finally{host.remove();guard.remove();document.title=prevTitle}
}
el('book-export').onclick=async()=>{
 try{
  if(!book)throw Error('请先选择书籍')
  const fmt=el('book-format').value
  const {main,title,warnings}=await assembleCurrentBook()
  if(warnings.length)loss.textContent+=warnings.join('\n')+'\n'
  if(fmt==='PDF'){await printBookPdf(title,main);return}
  await publish(fmt,title,main)
 }catch(e){error(e)}
}
// ================= 六工作空间路由与共享上下文（WorkBuddy 前端重构 v3） =================
// 单一权威：WenEditor（Editor API v1）是正文唯一真相；工作空间模块只做表现层与交互，
// 数据全部经既有端点（/list /get /save /books /book-* /materials /material-*）。
let mode:Mode=(document.body.dataset.mode as Mode)||'write'
type DocRow={id:string,title:string,at:string}
let docRows:DocRow[]=[]
let matRows:MatRow[]=[]
let reading:Reading={annotations:[],bookmarks:[],fontSize:18}
let shelfState:ShelfState={favorites:{},trashed:{},folders:{}}
async function refreshShelf(){
 try{shelfState=await api('shelf')}catch{shelfState={favorites:{},trashed:{},folders:{}}}
}
const refreshHooks:(()=>void)[]=[]
const MODE_PANEL:Record<Mode,string>={home:'panel-home',material:'panel-material',write:'panel-toc',arrange:'panel-arrange',read:'panel-read',publish:'panel-toc'}
const MODE_VIEW:Record<Mode,string>={home:'home-view',material:'material-view',write:'canvas',arrange:'arrange-view',read:'canvas',publish:'publish-view'}

const ctx:Ctx={
  el,api,editor,
  safeFragment:html=>editor.safeFragment(html),
  ingest:(html,text,warnings=[],at,material)=>ingest(html,text,warnings,at,material),
  ask,error,
  say:(msg:string)=>{status.textContent=msg},
  mode:()=>mode,
  setMode,
  openDoc:(id,v)=>openDoc(id,v),
  save:()=>save(),
  docId:()=>id,
  docTitle:()=>title.value,
  serializeDoc:()=>editor.serializeDoc(),
  chapters,
  activeChapter:()=>editor.activeChapter(),
  book:()=>book,
  openBook,
  refreshBooks,
  refreshMaterials,
  refreshDocs:async()=>{await refresh()},
  docs:()=>docRows,
  materials:()=>matRows,
  assembleBook:assembleCurrentBook,
  reading:()=>reading,
  setReading:(r:Reading)=>{reading=r;changed()},
  shelf:()=>shelfState,
  refreshShelf,
  onRefresh:(fn:()=>void)=>{refreshHooks.push(fn)},
}
function runHooks(){for(const fn of refreshHooks){try{fn()}catch(e){console.error(e)}}}

function setMode(next:Mode){
  if(!MODE_LABEL[next])return
  const prev=mode
  mode=next
  document.body.dataset.mode=next
  document.querySelectorAll('#rail .rail-btn[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String((b as HTMLElement).dataset.mode===next)))
  el('rail-settings').setAttribute('aria-pressed','false')
  // 面板与主视图按模式切换（canvas 在 write/read 共用，保持编辑器实例与滚动状态）
  for(const id of ['panel-home','panel-toc','panel-material','panel-book','panel-arrange','panel-read','panel-settings'])el(id).hidden=true
  el(MODE_PANEL[next]).hidden=false
  for(const id of ['home-view','material-view','arrange-view','publish-view'])el(id).hidden=true
  el(MODE_VIEW[next]).hidden=false
  // 编辑器常驻挂载：canvas 绝对叠放于工作区，非写作/阅读态仅视觉隐藏（opacity+pointer-events），
  // 不卸载编辑器、不丢选区/撤销栈；素材态仍能把素材拖入正文落点（既有契约），
  // 编排态故事板与正文共享同一 WenDoc。活动空间视图叠在其上。
  const canvas=el('canvas') as unknown as HTMLElement
  const editorVisible=next==='write'||next==='read'
  canvas.hidden=false
  canvas.classList.toggle('canvas-off',!editorVisible)
  canvas.setAttribute('aria-hidden',String(!editorVisible))
  // 旧契约工具条在写作态保留；视觉样式把它收敛成 Ribbon 下方的一行兼容命令。
  // 不使用 hidden/visibility，既有浏览器与 Electron 自动化仍可真实点击全部控件。
  el('toolbar').hidden=next!=='write'&&next!=='material'
  // 阅读命令集中在阅读 Ribbon；旧工具行仅保留 DOM 契约，不再占用正文上方一层。
  el('read-toolbar').hidden=true
  el('read-panel').hidden=next!=='read'
  el('publish-drawer').hidden=next!=='publish'
  el('read-progress').hidden=next!=='read'
  el('read-pager').hidden=next!=='read'
  const pubPager=document.getElementById('pub-status-pager')
  if(pubPager)pubPager.hidden=next!=='publish'
  el('mat-actionbar').hidden=next!=='material'
  el('back-write').hidden=true
  el('track').hidden=next!=='write'&&next!=='material'
  // 写作态目录按需（03 母版无目录栏）；编排/阅读左栏常显；出版无左栏。
  if(next==='write'&&prev!=='write')document.body.classList.add('toc-off')
  if(next==='read'||next==='arrange')document.body.classList.remove('side-off')
  // 编排态故事板常驻主视图；写作态保留可折叠轨道（既有契约）
  el('storyboard-legacy').hidden=true
  setReaderActive(next==='read')
  syncSeg(next)
  syncCrumb()
  syncRibbon(next,prev)
  syncRuler()
  if(next!=='read')document.getElementById('sel-pop')!.hidden=true
  try{
    if(next==='home')void showHomeView(homeView)
    else if(next==='material'){void refreshMaterials();void materialSpace.renderView()}
    else if(next==='arrange')arrange.render()
    else if(next==='read'){readSpace.enter();scheduleReaderRefresh(true)}
    else if(next==='publish')void publishSpace.enter()
    else{outline();track();requestAnimationFrame(syncRuler)}
  }catch(e){error(e)}
  syncPageInfo()
  runHooks()
}
/** 兼容 seg（目录/素材/书籍）与 rail 的双向映射：既有测试点击 #tab-* 仍驱动真实空间。 */
function syncSeg(next:Mode){
  const tab=next==='material'?'material':'toc'
  el('tab-toc').setAttribute('aria-pressed',String(tab==='toc'&&next!=='arrange'))
  el('tab-material').setAttribute('aria-pressed',String(tab==='material'))
  el('tab-book').setAttribute('aria-pressed','false')
  const stm=document.getElementById('side-tab-material')
  if(stm)stm.setAttribute('aria-pressed',String(next==='material'))
}
function syncCrumb(){
  const bookLabel=book?book.title:(mode==='home'?'我的书房':'本地文稿')
  el('crumb-book').textContent=mode==='home'?'我的书房':bookLabel
  const sep=document.querySelector('.crumb-sep') as HTMLElement|null
  if(sep)sep.hidden=mode==='home'
  title.hidden=mode==='home'
  document.title=(title.value||'未命名文稿')+' · 文枢 WenCore'
}
document.querySelectorAll('#rail .rail-btn[data-mode]').forEach(b=>{
  b.addEventListener('click',()=>setMode((b as HTMLElement).dataset.mode as Mode))
})
el('rail-settings').onclick=()=>{
  document.body.classList.remove('toc-off','material-side-off','arrange-side-off','read-side-off')
  for(const id of ['panel-home','panel-toc','panel-material','panel-book','panel-arrange','panel-read'])el(id).hidden=true
  el('panel-settings').hidden=false
  document.querySelectorAll('#rail .rail-btn[data-mode]').forEach(b=>b.setAttribute('aria-pressed','false'))
  el('rail-settings').setAttribute('aria-pressed','true')
}
el('back-write').onclick=()=>setMode('write')
// 侧栏浅色双 tab（目录/素材）→ 真实空间切换
for(const id of ['side-tab-toc','side-tab-toc2'])document.getElementById(id)?.addEventListener('click',()=>setMode('write'))
for(const id of ['side-tab-material','side-tab-material2'])document.getElementById(id)?.addEventListener('click',()=>setMode('material'))
// 设置面板：字体/字号/粘贴/专注（与工具栏控件同源，双向同步）
function applyFont(){
  const fam=el('font-family').value==='sans'?'var(--font-sans)':'var(--font-serif)'
  document.documentElement.style.setProperty('--body-font',fam)
  const size=Number(el('font-size').value)||16
  document.documentElement.style.setProperty('--body-size',size+'px')
  el('set-font').value=el('font-family').value
  el('set-size').value=String(size)
}
el('font-family').onchange=applyFont
el('font-size').onchange=applyFont
el('set-font').onchange=()=>{el('font-family').value=el('set-font').value;applyFont()}
el('set-size').onchange=()=>{el('font-size').value=el('set-size').value;applyFont()}
el('set-paste').onchange=()=>{el('paste').value=el('set-paste').value}
el('paste').onchange=()=>{el('set-paste').value=el('paste').value}
el('set-focus').onclick=()=>{setFocus(true);setMode(mode==='read'?'read':'write')}
el('home-new-book').onclick=()=>{el('tab-book').click();el('book-new').click()}
el('home-side-import').onclick=()=>el('file').click()
// 文稿标题：面包屑内真实输入，回车失焦提交（IME 组合中不提交）
title.addEventListener('keydown',e=>{if(e.isComposing||e.keyCode===229)return;if(e.key==='Enter'){e.preventDefault();title.blur()}})
title.addEventListener('blur',()=>{syncCrumb()})
// 眉题：写作/编排态显示当前章节上下文
function syncEyebrow(){
  const box=el('eyebrow') as unknown as HTMLElement
  const cs=chapters(),i=ctx.activeChapter()
  if((mode==='write')&&cs.length&&i>=0){box.hidden=false;box.textContent=(book?book.title+' · ':'')+'第 '+(i+1)+' 章 · '+cs[i].label}
  else box.hidden=true
}

// ================= 模块级 Ribbon / 标题栏 / 状态栏（视觉权威 WenCore-Windows-UI-v1） =================
// 每个模块有自己的 Ribbon 标签与命令组（书房=文件管理 / 素材=采集整理使用 /
// 编排=顺序与块操作 / 阅读=页模式朗读标注 / 出版=导出页面预览检查 / 写作=编辑）。
// 所有按钮都调用真实 WenEditor / 存储端点命令；#tools 契约按钮保留在隐藏工具条。
type RibbonTab=[string,string]
const RIBBON_TABS:Record<Mode,RibbonTab[]>={
 home:[['file','文件'],['home','主页'],['insert','插入'],['layout','布局'],['refs','引用'],['review','审阅'],['view','视图'],['material','AI素材']],
 material:[['material','AI 素材'],['file','文件']],
 write:[['home','开始'],['insert','插入'],['layout','布局'],['refs','引用'],['review','审阅'],['view','视图']],
 arrange:[['arrange','编排'],['file','文件']],
 read:[['read','阅读'],['view','视图']],
 publish:[['publish','出版'],['file','文件']],
}
const MODE_DEFAULT_TAB:Record<Mode,string>={home:'home',material:'material',write:'home',arrange:'arrange',read:'read',publish:'publish'}
let ribbonTab='home'
let brushBtn:HTMLButtonElement|null=null
function ribbonBtn(group:HTMLElement,label:string,ico:string,run:()=>unknown,big=false){
 const b=document.createElement('button');b.type='button';b.className='rb-btn'+(big?' rb-big':'')
 b.innerHTML=icon(ico,big?22:16)+'<span>'+escapeHtml(label)+'</span>'
 b.onclick=()=>{try{run()}catch(e){error(e)}}
 group.append(b);return b
}
/** 下拉式 Ribbon 按钮：点按展开真实选项菜单（全部选项对应真实命令）。 */
function ribbonMenu(group:HTMLElement,label:string,ico:string,items:[string,()=>unknown][],big=false){
 const b=ribbonBtn(group,label,ico,()=>{},big)
 const caret=document.createElement('i');caret.className='rb-caret';caret.textContent='▾';b.append(caret)
 b.setAttribute('aria-haspopup','true');b.setAttribute('aria-expanded','false')
 const menu=document.createElement('div');menu.className='rb-menu';menu.hidden=true
 for(const [t,run] of items){
  const it=document.createElement('button');it.type='button';it.textContent=t
  it.onclick=e=>{e.stopPropagation();closeMenus();try{run()}catch(err){error(err)}}
  menu.append(it)
 }
 b.onclick=e=>{
  e.stopPropagation()
  const open=menu.hidden
  closeMenus()
  if(open){
   menu.hidden=false;b.setAttribute('aria-expanded','true')
   const r=b.getBoundingClientRect()
   menu.style.left=Math.max(8,Math.min(window.innerWidth-220,r.left))+'px'
   menu.style.top=(r.bottom+4)+'px'
  }
 }
 document.body.append(menu)
 return b
}
function closeMenus(){
 document.querySelectorAll('.rb-menu').forEach(m=>{(m as HTMLElement).hidden=true})
 document.querySelectorAll('.rb-btn[aria-expanded="true"]').forEach(b=>b.setAttribute('aria-expanded','false'))
}
document.addEventListener('click',e=>{if(!(e.target as HTMLElement).closest('.rb-menu'))closeMenus()})
function ribbonGroup(box:HTMLElement,name:string){
 const g=document.createElement('div');g.className='rb-group'
 const body=document.createElement('div');body.className='rb-body';g.append(body)
 const cap=document.createElement('div');cap.className='rb-caption';cap.textContent=name;g.append(cap)
 box.append(g);return body
}
function ribbonSelect(group:HTMLElement,label:string,opts:[string,string][],on:(v:string)=>void,width=120){
 const wrap=document.createElement('label');wrap.className='rb-select';wrap.textContent=label
 const sel=document.createElement('select');sel.setAttribute('aria-label',label)
 for(const [t,v] of opts)sel.append(new Option(t,v))
 sel.onchange=()=>{try{on(sel.value)}catch(e){error(e)}}
 sel.style.width=width+'px'
 wrap.append(sel);group.append(wrap);return sel
}
// ---- 写作页面几何（03 母版）：纸张宽高 / 页边距，真实作用于版心与厘米标尺 ----
const PAPERS:Record<string,[number,number]>={A4:[210,297],B5:[176,250],Letter:[216,279]}
let paperW=210,paperH=297,marginMM=25
function setPaper(name:string){
 const p=PAPERS[name];if(!p)throw Error('仅支持 A4 / B5 / Letter')
 const portrait=paperH>=paperW
 paperW=portrait?p[0]:p[1];paperH=portrait?p[1]:p[0]
 applyPaper()
}
function setOrientation(landscape:boolean){
 if(landscape===(paperW>paperH))return
 const w=paperW;paperW=paperH;paperH=w
 applyPaper()
 status.textContent=landscape?'纸张：横向':'纸张：纵向'
}
function applyPaper(){
 const root=document.documentElement
 root.style.setProperty('--paper-w',paperW+'mm')
 root.style.setProperty('--paper-h',paperH+'mm')
 root.style.setProperty('--page-margin',marginMM+'mm')
 syncRuler()
}
/** 厘米标尺：按纸张实际渲染宽度计算（含窄屏钳制），数字仅在整厘米且空间足够时显示。 */
function syncRuler(){
 const ruler=document.getElementById('ruler')
 const article=document.querySelector('#canvas article') as HTMLElement|null
 const canvas=el('canvas') as unknown as HTMLElement
 if(!ruler||!article||!canvas)return
 if(mode!=='write'){ruler.hidden=true;return}
 ruler.hidden=false
  const cr=canvas.getBoundingClientRect(),ar=article.getBoundingClientRect()
  const pad=parseFloat(getComputedStyle(article).paddingLeft)||0
  const zoom=Number(getComputedStyle(document.documentElement).getPropertyValue('--zoom'))||1
  const expectedPaperWidth=paperW*(96/25.4)*zoom
  const renderedScale=expectedPaperWidth>0?ar.width/expectedPaperWidth:1
  const pxPerCm=(96/2.54)*zoom*renderedScale
  if(ar.width<40||!Number.isFinite(pxPerCm)||pxPerCm<1){requestAnimationFrame(syncRuler);return}
  const left=ar.left-cr.left+pad
  const width=Math.max(40,ar.width-pad*2)
  ruler.style.setProperty('--ruler-left',left+'px')
  ruler.style.setProperty('--ruler-width',width+'px')
  ruler.dataset.pxPerCm=pxPerCm.toFixed(4)
  const ticks=document.createElement('div')
  const cms=Math.max(0,Math.min(60,Math.floor(width/pxPerCm)))
  const labelEvery=Math.max(1,Math.ceil(28/pxPerCm))
  for(let i=0;i<=cms;i++){
   const major=i%labelEvery===0
   const t=document.createElement('span');t.className='ruler-tick'+(major?' ruler-major':'');t.style.left=(i*pxPerCm)+'px';t.dataset.cm=String(i)
   if(major&&(i===0||width-i*pxPerCm>16)){const n=document.createElement('i');n.textContent=String(i);n.dataset.cm=String(i);t.append(n)}
   ticks.append(t)
  }
 ruler.replaceChildren(ticks)
}
window.addEventListener('resize',()=>{syncRuler()})
// ---- 书房命令（收藏/回收站/归类，storage/shelf.mjs 真实持久化） ----
async function toggleFavDoc(docId:string){
 const on=!shelfState.favorites['doc:'+docId]
 shelfState=await api('shelf-favorite',{kind:'doc',id:docId,on})
 status.textContent=on?'已收藏当前文稿':'已取消收藏'
 runHooks()
}
// ---- 书房真实筛选与文件管理（app 外壳层，不依赖 workspace 私有导出） ----
type HomeView='recent'|'favs'|'docs'|'books'|'trash'
let homeView:HomeView='recent',homeRenderSeq=0
async function moveDocToFolder(docId:string){
 const v=await ask('把文稿归入文件夹（留空取消归类）',shelfState.folders['doc:'+docId]||'')
 if(v===null)return
 shelfState=await api('shelf-folder',{kind:'doc',id:docId,folder:v.trim()})
 status.textContent=v.trim()?'已归入「'+v.trim()+'」':'已取消归类'
 await showHomeView(homeView)
}
async function trashDoc(docId:string){
 shelfState=await api('shelf-trash',{kind:'doc',id:docId})
 await refresh();await showHomeView(homeView)
}
function managedHomeRow(d:DocRow){
 const trashed=Boolean(shelfState.trashed['doc:'+d.id])
 const row=document.createElement('div');row.className='home-row home-managed-row';row.dataset.id=d.id
 const thumb=document.createElement('div');thumb.className='home-thumb-fallback';thumb.textContent=(d.title||'文稿').slice(0,6);row.append(thumb)
 const body=document.createElement('div');body.className='home-row-body';row.append(body)
 const name=document.createElement('div');name.className='home-row-title';name.textContent=d.title||'未命名文稿';body.append(name)
 const meta=document.createElement('div');meta.className='home-row-meta'
 const folder=shelfState.folders['doc:'+d.id]
 meta.textContent=[folder?'文件夹：'+folder:'本地文稿',new Date(d.at).toLocaleString(),trashed?'回收站':''].filter(Boolean).join(' · ');body.append(meta)
 const actions=document.createElement('div');actions.className='home-row-actions';row.append(actions)
 const act=(label:string,run:()=>unknown,primary=false)=>{
  const b=document.createElement('button');b.type='button';b.textContent=label;b.className=primary?'primary':''
  b.onclick=e=>{e.stopPropagation();try{run()}catch(err){error(err)}};actions.append(b);return b
 }
 if(trashed){
  act('恢复',()=>void (async()=>{shelfState=await api('shelf-restore',{kind:'doc',id:d.id});await refreshShelf();await refresh();status.textContent='已恢复「'+d.title+'」';await showHomeView(homeView)})().catch(error),true)
 }else{
  act('打开',()=>void openDoc(d.id).then(()=>setMode('write')).catch(error),true)
  act(shelfState.favorites['doc:'+d.id]?'取消收藏':'收藏',()=>void toggleFavDoc(d.id).then(()=>showHomeView(homeView)).catch(error))
  act('移动',()=>void moveDocToFolder(d.id).catch(error))
  act('移到回收站',()=>void trashDoc(d.id).then(()=>showHomeView(homeView)).catch(error))
 }
 return row
}
async function showHomeView(view:HomeView){
 homeView=view
 const seq=++homeRenderSeq
 for(const [id,v] of [['home-nav-recent','recent'],['home-nav-favs','favs'],['home-nav-docs','docs'],['home-nav-books','books'],['home-nav-trash','trash']] as [string,HomeView][])
  document.getElementById(id)?.setAttribute('aria-pressed',String(v===view))
 home.setView(view)
 await home.render()
 if(seq!==homeRenderSeq||mode!=='home')return
 syncPageInfo()
}

// ---- 阅读：真实分页画布 / 单页 / 双页 / 适合页宽 / 朗读 / 标注 ----
// 只读副本与 PM 分离：排版不修改编辑器状态。选区通过 WenDoc {block,offset}
// 映回 Editor API，标注仍落到唯一文稿权威，可在写作态继续编辑与撤销。
type ReaderMode='single'|'double'|'width'
let readerMode:ReaderMode='single',readerPage=0,readerPages:HTMLElement[]=[],readerBuild=0,readerRefreshTimer=0
let readerUtterance:SpeechSynthesisUtterance|null=null
function setReaderActive(on:boolean){
 const article=document.querySelector('#canvas article') as HTMLElement|null
 const view=document.getElementById('reader-view')
 if(article)article.hidden=on
 if(view)view.hidden=!on
 document.body.classList.toggle('reader-active',on)
 if(!on&&readerUtterance){speechSynthesis.cancel();readerUtterance=null;syncSpeechButton()}
}
function setReaderMode(next:ReaderMode){
 readerMode=next;readerPage=0;syncRibbon(mode);scheduleReaderRefresh(true)
 status.textContent=next==='single'?'单页阅读':next==='double'?'双页阅读':'适合页宽阅读'
}
function readerStepCount(){return readerMode==='double'?Math.max(1,Math.ceil(readerPages.length/2)):Math.max(1,readerPages.length)}
function readerVisibleRange(){
 const start=readerMode==='double'?readerPage*2:readerPage
 const count=readerMode==='double'?Math.min(2,Math.max(0,readerPages.length-start)):Math.min(1,Math.max(0,readerPages.length-start))
 return {start,end:Math.min(readerPages.length,start+count),count}
}
function updateReaderProgress(){
 if(mode!=='read'||!readerPages.length)return
 const {start,end}=readerVisibleRange(),pct=Math.max(1,Math.round(end/readerPages.length*100))
 const progress=document.getElementById('read-progress');if(progress){
  progress.replaceChildren()
  const bar=document.createElement('span');bar.className='rp-bar'
  const fill=document.createElement('span');fill.className='rp-fill';fill.style.width=pct+'%';bar.append(fill)
  const label=document.createElement('span');label.textContent='阅读进度 '+pct+'%';progress.append(bar,label)
  progress.setAttribute('aria-label','已读至第 '+end+' 页，共 '+readerPages.length+' 页，阅读进度 '+pct+'%')
 }
 const pos=document.getElementById('read-pos');if(pos)pos.textContent=readerMode==='double'?(start+1)+'–'+Math.max(start+1,end)+' / '+readerPages.length+' 页':(start+1)+' / '+readerPages.length+' 页'
 const page=document.getElementById('page-info');if(page)page.textContent='第 '+(start+1)+(end>start+1?'–'+end:'')+' 页，共 '+readerPages.length+' 页'
 const words=document.getElementById('word-count');if(words)words.textContent='共 '+readerPages.length+' 页'
 const prev=document.getElementById('read-prev') as HTMLButtonElement|null,next=document.getElementById('read-next') as HTMLButtonElement|null
 if(prev)prev.disabled=readerPage<=0
 if(next)next.disabled=readerPage>=readerStepCount()-1
 document.querySelectorAll('#read-thumbs [data-page]').forEach(b=>b.classList.toggle('read-thumb-active',Number((b as HTMLElement).dataset.page)===start))
}
function showReaderPage(resetScroll=true){
 const steps=readerStepCount();readerPage=Math.max(0,Math.min(steps-1,readerPage))
 const {start,end}=readerVisibleRange()
 readerPages.forEach((p,i)=>{p.hidden=i<start||i>=end})
 const view=document.getElementById('reader-view');if(view)view.dataset.mode=readerMode
 if(resetScroll)(el('canvas') as unknown as HTMLElement).scrollTo({top:0})
 updateReaderProgress();renderReaderThumbs()
}
function goReaderStep(delta:number){
 const next=Math.max(0,Math.min(readerStepCount()-1,readerPage+delta))
 if(next===readerPage){status.textContent=delta<0?'已经是第一页':'已经是最后一页';return}
 readerPage=next;showReaderPage()
}
function goToReaderBlock(block:number){
 const i=readerPages.findIndex(p=>p.querySelector('[data-wc-read-block="'+block+'"]'))
 if(i<0){status.textContent='当前内容尚未分页';return}
 readerPage=readerMode==='double'?Math.floor(i/2):i;showReaderPage()
 const target=readerPages[i].querySelector('[data-wc-read-block="'+block+'"]')
 target?.scrollIntoView({block:'center'})
}
function renderReaderThumbs(){
 const box=document.getElementById('read-thumbs');if(!box)return
 box.replaceChildren()
 readerPages.forEach((page,i)=>{
  const b=document.createElement('button');b.type='button';b.className='read-thumb';b.dataset.page=String(i)
  const n=document.createElement('span');n.className='read-thumb-no';n.textContent='第 '+(i+1)+' 页'
  const text=document.createElement('span');text.className='read-thumb-text';text.textContent=(page.textContent||'').replace(/\s+/g,' ').trim().slice(0,54)||'空白页'
  b.append(n,text);b.setAttribute('aria-label','跳到第 '+(i+1)+' 页')
  b.onclick=()=>{readerPage=readerMode==='double'?Math.floor(i/2):i;showReaderPage()};box.append(b)
 })
 updateReaderProgress()
}
function wireReaderSideNavigation(){
 const cs=chapters()
 document.querySelectorAll('#read-outline button').forEach((b,i)=>{const c=cs[i];if(c)(b as HTMLButtonElement).onclick=()=>goToReaderBlock(c.block)})
 const marks=reading.bookmarks
 document.querySelectorAll('#read-bookmarks .rp-card').forEach((card,i)=>{
  const mark=marks[i];if(!mark)return
  const jump=card.querySelector('.rp-card-actions button') as HTMLButtonElement|null;if(jump)jump.onclick=()=>goToReaderBlock(mark.pos)
 })
}
async function buildReader(){
 if(mode!=='read')return
 const seq=++readerBuild,view=document.getElementById('reader-view') as HTMLElement|null
 if(!view)return
 view.setAttribute('aria-busy','true');view.classList.add('reader-building')
 await document.fonts.ready
 if(seq!==readerBuild||mode!=='read')return
 const source=editor.serializeDoc(),blocks=Array.from(source.children) as HTMLElement[]
 const canvas=el('canvas') as unknown as HTMLElement
 const zoom=Number(document.documentElement.style.getPropertyValue('--zoom'))||1
 const available=Math.max(300,canvas.clientWidth-64)
 let pageW=readerMode==='width'?available:readerMode==='double'?Math.min(620*zoom,(available-28)/2):720*zoom
 pageW=Math.max(readerMode==='double'?260:320,Math.round(pageW))
 const pageH=Math.round(pageW*297/210),padX=Math.round(pageW*.085),padY=Math.round(pageW*.075)
 const bodyH=Math.max(160,pageH-padY*2-26)
 view.replaceChildren();readerPages=[]
 const makePage=()=>{
  const page=document.createElement('section');page.className='reader-page';page.style.width=pageW+'px';page.style.height=pageH+'px';page.style.padding=padY+'px '+padX+'px '+(padY+24)+'px'
  const body=document.createElement('div');body.className='reader-page-body';body.style.height=bodyH+'px';page.append(body)
  const folio=document.createElement('footer');folio.className='reader-folio';page.append(folio)
  view.append(page);readerPages.push(page)
  return {page,body:body as HTMLElement}
 }
 let current=makePage()
 blocks.forEach((block,i)=>{
  const clone=block.cloneNode(true) as HTMLElement;clone.dataset.wcReadBlock=String(i)
  current.body.append(clone)
  if(current.body.scrollHeight>current.body.clientHeight+2&&current.body.childElementCount>1){
   clone.remove();current=makePage();current.body.append(clone)
  }
  // 极端长单块不裁切：仅该页正文可滚动，其它页仍按统一纸张几何分页。
  if(current.body.scrollHeight>current.body.clientHeight+2)current.body.classList.add('reader-page-overflow')
 })
 if(!readerPages.length)makePage()
 readerPages.forEach((p,i)=>{const f=p.querySelector('.reader-folio');if(f)f.textContent=String(i+1)+' / '+readerPages.length})
 readerPage=Math.max(0,Math.min(readerStepCount()-1,readerPage))
 view.classList.remove('reader-building');view.removeAttribute('aria-busy')
 showReaderPage(false);wireReaderSideNavigation()
}
function scheduleReaderRefresh(immediate=false){
 if(mode!=='read')return
 clearTimeout(readerRefreshTimer)
 readerRefreshTimer=window.setTimeout(()=>{void buildReader().catch(error)},immediate?0:90)
}
function readerSelectionPoint(node:Node,offset:number){
 const element=node.nodeType===1?node as Element:node.parentElement
 const host=element?.closest('[data-wc-read-block]') as HTMLElement|null
 if(!host)return null
 const range=document.createRange();range.selectNodeContents(host)
 try{range.setEnd(node,offset)}catch{return null}
 return {block:Number(host.dataset.wcReadBlock),offset:range.toString().length}
}
function syncReaderSelection(){
 if(mode!=='read')return
 const sel=window.getSelection(),view=document.getElementById('reader-view')
 if(!sel||sel.isCollapsed||!sel.rangeCount||!view?.contains(sel.anchorNode)||!view.contains(sel.focusNode))return
 const anchor=readerSelectionPoint(sel.anchorNode!,sel.anchorOffset),head=readerSelectionPoint(sel.focusNode!,sel.focusOffset)
 if(!anchor||!head)return
 editor.setSelection({anchor,head})
 const rect=sel.getRangeAt(0).getBoundingClientRect(),pop=document.getElementById('sel-pop') as HTMLElement|null
 if(!pop)return
 pop.hidden=false
 const w=pop.offsetWidth||300,h=pop.offsetHeight||38
 pop.style.left=Math.max(8,Math.min(window.innerWidth-w-8,rect.left+rect.width/2-w/2))+'px'
 pop.style.top=(rect.top-h-8>8?rect.top-h-8:rect.bottom+8)+'px'
}
function requireReaderSelection(){
 if(!editor.hasSelection()||!editor.selectedText()){status.textContent='请先在阅读页面选择文字';return false}
 return true
}
function markReaderSelection(kind:'highlight'|'underline',color?:string|null){
 if(!requireReaderSelection())return
 if(kind==='underline')editor.applyMark('underline',color===null?false:true)
 else if(color===null){editor.applyMark('mark',false);editor.setHighlight(null)}
 else if(color)editor.setHighlight(color)
 else editor.highlightSelection()
 status.textContent=kind==='underline'?(color===null?'已清除下划线':'已添加下划线'):(color===null?'已清除高亮':'已添加高亮')
 const pop=document.getElementById('sel-pop');if(pop)pop.hidden=true
 scheduleReaderRefresh()
}
async function annotateReaderSelection(){
 if(!requireReaderSelection())return
 const quote=editor.selectedText(),block=editor.selectionBlock()
 const text=await ask('为选中文字写批注：\n「'+quote.slice(0,120)+'」');if(text===null)return
 reading.annotations.unshift({id:crypto.randomUUID(),kind:'note',quote,text,at:new Date().toISOString(),pos:block})
 ctx.setReading(reading);editor.highlightSelection();readSpace.enter();scheduleReaderRefresh();status.textContent='批注已保存'
}
async function clipReaderSelection(){
 if(!requireReaderSelection())return
 const quote=editor.selectedText(),html=editor.selectedHtml(),block=editor.selectionBlock()
 const m=await api('material-add',{title:quote.slice(0,60)||'阅读摘录',source:{platform:'reading',url:'',at:new Date().toISOString()},html,text:quote,tags:['摘录']})
 reading.annotations.unshift({id:crypto.randomUUID(),kind:'excerpt',quote,text:m.dedup?'已存在（内容去重）':'已剪入素材库',at:new Date().toISOString(),pos:block})
 ctx.setReading(reading);await refreshMaterials();readSpace.enter();scheduleReaderRefresh();status.textContent=m.dedup?'摘录已存在（内容去重）':'已剪入素材库'
}
function addReaderBookmark(){
 const block=editor.selectionBlock(),cs=chapters(),label=cs.find(c=>block>=c.block&&block<c.endBlock)?.label||title.value||'当前位置'
 if(reading.bookmarks.some(b=>b.pos===block)){status.textContent='此处已有书签';return}
 reading.bookmarks.unshift({id:crypto.randomUUID(),label,pos:block,at:new Date().toISOString()});ctx.setReading(reading)
 readSpace.enter();wireReaderSideNavigation();status.textContent='已添加书签「'+label+'」'
}
function syncSpeechButton(){
 const b=document.getElementById('rb-read-speak');if(!b)return
 const label=b.querySelector('span');if(label)label.textContent=readerUtterance?'停止朗读':'朗读'
 b.classList.toggle('rb-on',Boolean(readerUtterance));b.setAttribute('aria-pressed',String(Boolean(readerUtterance)))
}
function toggleReaderSpeech(){
 if(readerUtterance){speechSynthesis.cancel();readerUtterance=null;syncSpeechButton();status.textContent='已停止朗读';return}
 if(!('speechSynthesis' in window)||typeof SpeechSynthesisUtterance==='undefined'){status.textContent='当前运行环境不支持语音朗读';return}
 const selected=editor.hasSelection()?editor.selectedText():''
 const text=(selected||editor.docText()).replace(/\s+/g,' ').trim()
 if(!text){status.textContent='当前没有可朗读的文字';return}
 speechSynthesis.cancel()
 const utterance=new SpeechSynthesisUtterance(text);utterance.lang='zh-CN';utterance.rate=1
 utterance.onend=utterance.onerror=()=>{readerUtterance=null;syncSpeechButton();status.textContent=selected?'选段朗读结束':'全文朗读结束'}
 readerUtterance=utterance;syncSpeechButton();speechSynthesis.speak(utterance)
 status.textContent=selected?'正在朗读选段':'正在朗读当前文档'
}
function buildRibbon(){
 const pages=document.getElementById('ribbon-pages')!
  const mkPage=(tab:string,modes:Mode[])=>{const page=document.createElement('div');page.className='ribbon-page';page.dataset.tab=tab;page.dataset.modes=modes.join(' ');pages.append(page);return page}
 // ---- 书房 · 主页：新建与打开 / 管理 / 查找（01 母版） ----
 {
  const page=mkPage('home',['home'])
  const g=ribbonGroup(page,'新建与打开')
  ribbonBtn(g,'新建文档','plus',()=>openDoc('').then(()=>setMode('write')).catch(error),true)
  ribbonBtn(g,'打开','folder',()=>{void showHomeView('docs')},true)
  ribbonBtn(g,'导入','folder',()=>el('file').click(),true)
  ribbonBtn(g,'新建书籍','book',()=>el('book-new').click(),true)
  const m=ribbonGroup(page,'管理')
  ribbonBtn(m,'移动','move',async()=>{
   if(!id){status.textContent='请先打开一篇文稿';return}
   const v=await ask('把当前文稿归入文件夹（留空取消归类）',shelfState.folders['doc:'+id]||'')
   if(v===null)return
   shelfState=await api('shelf-folder',{kind:'doc',id,folder:v.trim()})
   status.textContent=v.trim()?'已归入「'+v.trim()+'」':'已取消归类'
   runHooks()
  },true)
  ribbonBtn(m,'重命名','pen',()=>{setMode('write');title.focus();title.select()},true)
  const fav=ribbonBtn(m,'收藏','star',()=>{if(id)void toggleFavDoc(id).catch(error);else status.textContent='请先打开一篇文稿'},true)
  fav.id='rb-home-fav'
  ribbonBtn(m,'回收站','trash',()=>{void showHomeView('trash')},true)
  const f=ribbonGroup(page,'查找')
  ribbonBtn(f,'搜索','search',()=>{setMode('write');document.body.classList.remove('toc-off');el('search').focus();el('search').select()},true)
 }
 // ---- 素材 · AI 素材：采集与导入 / 整理与标记 / 使用（02 母版） ----
 {
  const page=mkPage('material',['material','home'])
  const cap=ribbonGroup(page,'采集与导入')
  ribbonBtn(cap,'从剪贴板粘贴','file',async()=>{const c=await api('paste');ingest(c.html,c.text,c.losses);editor.focus()},true)
  ribbonBtn(cap,'网页采集','globe',()=>{status.textContent='用浏览器 WenCapture 扩展采集网页；导入捕获 JSON 会自动存入素材库';el('file').click()},true)
  ribbonBtn(cap,'导入文件','folder',()=>el('file').click(),true)
  const org=ribbonGroup(page,'整理与标记')
  ribbonBtn(org,'拆分素材','split',async()=>{
   const cur=materialSpace.currentId()
   if(!cur){status.textContent='请先选择一条素材';return}
   const m=await api('material-get',{id:cur})
   const host=editor.safeFragment(m.html||'<p>'+escapeHtml(m.text||'')+'</p>')
   const bs=Array.from(host.children) as HTMLElement[]
   if(bs.length<2){status.textContent='该素材只有一个片段，无需拆分';return}
   for(const b of bs){
    await api('material-add',{title:(b.textContent||m.title).replace(/\s+/g,' ').trim().slice(0,60)||m.title,source:m.source,html:b.outerHTML,text:b.textContent||'',tags:[...(m.tags||[]),'拆分']})
   }
   await refreshMaterials()
   status.textContent='已拆分为 '+bs.length+' 条素材'
  },true)
  ribbonBtn(org,'添加标签','tag',async()=>{
   const cur=materialSpace.currentId()
   if(!cur){status.textContent='请先选择一条素材';return}
   const m=await api('material-get',{id:cur})
   const v=await ask('编辑标签（逗号分隔）',(m.tags||[]).join(','))
   if(v===null)return
   await api('material-tags',{id:cur,tags:v.split(/[,，]/).map(s=>s.trim()).filter(Boolean)})
   await refreshMaterials()
  },true)
  ribbonBtn(org,'收藏','star',async()=>{
   const cur=materialSpace.currentId()
   if(!cur){status.textContent='请先选择一条素材';return}
   const on=!shelfState.favorites['material:'+cur]
   shelfState=await api('shelf-favorite',{kind:'material',id:cur,on})
   status.textContent=on?'已收藏素材':'已取消收藏'
   runHooks()
  },true)
  const use=ribbonGroup(page,'使用')
  ribbonBtn(use,'插入文档','export',()=>{const cur=materialSpace.currentId();if(!cur){status.textContent='请先在素材库选择素材';return}void (async()=>{const m=await api('material-get',{id:cur});ingest(m.html,m.text,[],undefined,m.id);editor.focus();status.textContent='已插入素材「'+m.title+'」'})().catch(error)},true)
  ribbonBtn(use,'素材列表','layers',()=>{document.body.classList.toggle('material-side-off')},true)
 }
 // ---- 编排 · 编排：顺序调整 / 内容处理 / 文档操作 / 查阅（04 母版） ----
 {
  const page=mkPage('arrange',['arrange'])
  const ord=ribbonGroup(page,'顺序调整')
  ribbonBtn(ord,'上移','arrow-up',()=>arrange.moveActive(-1),true)
  ribbonBtn(ord,'下移','arrow-down',()=>arrange.moveActive(1),true)
  const proc=ribbonGroup(page,'内容处理')
  ribbonBtn(proc,'拆分','split',()=>void arrange.splitActive().catch(error),true)
  ribbonBtn(proc,'合并','merge',()=>arrange.mergeActive(),true)
  const doc=ribbonGroup(page,'文档操作')
  ribbonBtn(doc,'复制','file',()=>void arrange.clipActive().catch(error),true)
  ribbonBtn(doc,'跨文档移动','move',()=>void arrange.moveActiveCrossDoc().catch(error),true)
  ribbonBtn(doc,'撤销操作','undo',()=>void arrange.undoActive().catch(error),true)
  const view=ribbonGroup(page,'查阅')
  ribbonBtn(view,'查看原稿','file-text',()=>{const b=arrange.activeBlockGlobal();if(b==null){status.textContent='请先选择内容块';return}setMode('write');editor.setSelectionBlock(b);editor.scrollToBlock(b)},true)
  ribbonBtn(view,'章节栏','book',()=>{document.body.classList.toggle('arrange-side-off')},true)
 }
 // ---- 阅读 · 阅读：阅读方式 / 朗读 / 标注 / 批注与工具（05 母版） ----
 {
  const page=mkPage('read',['read'])
  const modeG=ribbonGroup(page,'阅读方式')
  const single=ribbonBtn(modeG,'单页','single-page',()=>setReaderMode('single'),true);single.id='rb-read-single'
  const dbl=ribbonBtn(modeG,'双页','double-page',()=>setReaderMode('double'),true);dbl.id='rb-read-double'
  ribbonMenu(modeG,'适合页宽','page-width',[['适合页宽',()=>setReaderMode('width')],['实际大小',()=>setReaderMode('single')]],true)
  ribbonBtn(modeG,'减小字号','file-text',()=>{el('read-font-minus').click();scheduleReaderRefresh()}).id='rb-read-font-minus'
  ribbonBtn(modeG,'增大字号','file-text',()=>{el('read-font-plus').click();scheduleReaderRefresh()}).id='rb-read-font-plus'
  const speak=ribbonGroup(page,'朗读')
  const sp=ribbonBtn(speak,'朗读','speaker',()=>toggleReaderSpeech(),true);sp.id='rb-read-speak'
  const mark=ribbonGroup(page,'标注')
  ribbonMenu(mark,'高亮','highlighter',[['黄色高亮',()=>markReaderSelection('highlight')],['绿色高亮',()=>markReaderSelection('highlight','#E3F1E6')],['清除高亮',()=>markReaderSelection('highlight',null)]],true)
  ribbonMenu(mark,'下划线','pen',[['添加下划线',()=>markReaderSelection('underline')],['清除下划线',()=>markReaderSelection('underline',null)]],true)
  const tools=ribbonGroup(page,'批注与工具')
  ribbonBtn(tools,'添加批注','message',()=>void annotateReaderSelection().catch(error),true)
  ribbonBtn(tools,'摘录到素材','layers',()=>void clipReaderSelection().catch(error),true)
  ribbonBtn(tools,'书签','bookmark',()=>addReaderBookmark(),true)
  ribbonBtn(tools,'目录栏','book',()=>{document.body.classList.toggle('read-side-off')},true)
  ribbonBtn(tools,'批注面板','message',()=>{el('read-annot-toggle').click()},true)
  const find=ribbonGroup(page,'查找')
  ribbonBtn(find,'搜索','search',()=>{setMode('write');document.body.classList.remove('toc-off');el('search').focus();el('search').select()},true)
 }
 // ---- 出版 · 出版：导出 / 页面设置 / 预览 / 检查（06 母版） ----
 {
  const page=mkPage('publish',['publish'])
  const ex=ribbonGroup(page,'导出')
  ribbonMenu(ex,'导出','export',[['导出 PDF',()=>{publishSpace.setFormat('PDF');el('pub-export').click()}],['导出 Word',()=>{publishSpace.setFormat('DOCX');el('pub-export').click()}],['导出 EPUB',()=>{publishSpace.setFormat('EPUB');el('pub-export').click()}],['导出 HTML',()=>{publishSpace.setFormat('HTML');el('pub-export').click()}],['导出 Markdown',()=>{publishSpace.setFormat('Markdown');el('pub-export').click()}]],true)
  ribbonBtn(ex,'打印','print',()=>void publishSpace.print().catch(error),true)
  const setup=ribbonGroup(page,'页面设置')
  ribbonBtn(setup,'页面设置','settings',()=>{document.body.classList.remove('pub-off');el('pub-paper').focus()},true)
  ribbonMenu(setup,'纸张方向','single-page',[['纵向',()=>{el('pub-orient').value='portrait';el('pub-orient').dispatchEvent(new Event('change'))}],['横向',()=>{el('pub-orient').value='landscape';el('pub-orient').dispatchEvent(new Event('change'))}]],true)
  ribbonMenu(setup,'页边距','file-text',[['普通（20 mm）',()=>{el('pub-margin').value='normal';el('pub-margin').dispatchEvent(new Event('change'))}],['窄（12.7 mm）',()=>{el('pub-margin').value='narrow';el('pub-margin').dispatchEvent(new Event('change'))}],['宽（25.4 mm）',()=>{el('pub-margin').value='wide';el('pub-margin').dispatchEvent(new Event('change'))}]],true)
  const prev=ribbonGroup(page,'预览')
  ribbonBtn(prev,'预览','eye',()=>void publishSpace.enter().catch(error),true)
  const chk=ribbonGroup(page,'检查文档')
  ribbonBtn(chk,'检查文档','check',()=>{(document.getElementById('pub-diagnostics') as HTMLDetailsElement).open=true;void publishSpace.check().catch(error)},true)
  const hf=ribbonGroup(page,'页眉页脚')
  ribbonBtn(hf,'页眉','file-text',()=>void publishSpace.editHeader().catch(error),true).id='rb-pub-header'
  ribbonBtn(hf,'页脚','file-text',()=>void publishSpace.editFooter().catch(error),true).id='rb-pub-footer'
  ribbonBtn(hf,'显示页眉','eye',()=>publishSpace.toggleHeader()).id='rb-pub-header-toggle'
  ribbonBtn(hf,'显示页脚','eye',()=>publishSpace.toggleFooter()).id='rb-pub-footer-toggle'
 }
 // ---- 写作 · 开始：剪贴板 / 字体 / 段落 / 样式 / 编辑（03 母版） ----
 {
  const page=mkPage('home',['write'])
  const clip=ribbonGroup(page,'剪贴板')
  ribbonBtn(clip,'粘贴','file',async()=>{const c=await api('paste');ingest(c.html,c.text,c.losses);editor.focus()},true)
  brushBtn=ribbonBtn(clip,'格式刷','brush',()=>{
   if(brushBtn!.classList.contains('rb-armed')){
    if(editor.applyCapturedFormat())status.textContent='已应用格式（可撤销）'
    else status.textContent='请先选中要应用格式的文字'
    brushBtn!.classList.remove('rb-armed')
   }else{
    editor.captureFormat();brushBtn!.classList.add('rb-armed')
    status.textContent='已捕获格式：选中目标文字后再点格式刷'
   }
   editor.focus()
  })
  ribbonBtn(clip,'清除格式','eraser',()=>{editor.clearFormatting();status.textContent='已清除格式（可撤销）'})
  const font=ribbonGroup(page,'字体')
  const fam=document.createElement('select');fam.id='rb-font';fam.setAttribute('aria-label','字体')
  fam.append(new Option('宋体（书稿）','serif'),new Option('微软雅黑','sans'))
  fam.value=el('font-family').value
  fam.onchange=()=>{el('font-family').value=fam.value;applyFont()}
  const size=document.createElement('select');size.id='rb-size';size.setAttribute('aria-label','字号')
  for(const s of [12,14,15,16,17,18,19,20,22,24])size.append(new Option(String(s),String(s)))
  size.value=el('font-size').value
  size.onchange=()=>{el('font-size').value=size.value;applyFont()}
  const row1=document.createElement('div');row1.className='rb-row';row1.append(fam,size);font.append(row1)
  const row2=document.createElement('div');row2.className='rb-row'
  const mk=(label:string,mark:string,style:string,title:string)=>{const b=document.createElement('button');b.type='button';b.className='rb-mark';b.innerHTML='<span style="'+style+'">'+label+'</span>';b.title=title;b.setAttribute('aria-label',title);b.onclick=()=>{editor.toggleMark(mark);editor.focus()};row2.append(b)}
  mk('B','strong','font-weight:700','粗体');mk('I','em','font-style:italic','斜体');mk('U','underline','text-decoration:underline','下划线');mk('abc','strike','text-decoration:line-through','删除线');mk('x₂','sub','font-size:11px','下标');mk('x²','sup','font-size:11px','上标')
  // 字色 / 高亮色：真实色板（textColor / highlightColor mark，导出 HTML/EPUB 保留）
  const colorWrap=document.createElement('span');colorWrap.className='rb-color'
  const colorIn=document.createElement('input');colorIn.type='color';colorIn.value='#B3261E';colorIn.title='字色';colorIn.setAttribute('aria-label','字色')
  colorIn.oninput=()=>{editor.setTextColor(colorIn.value);editor.focus()}
  const colorBtn=document.createElement('button');colorBtn.type='button';colorBtn.className='rb-mark';colorBtn.title='字色';colorBtn.innerHTML='<span style="border-bottom:3px solid #B3261E;font-weight:700">A</span>'
  colorBtn.onclick=()=>colorIn.click()
  const hlIn=document.createElement('input');hlIn.type='color';hlIn.value='#FEF6AD';hlIn.title='高亮色';hlIn.setAttribute('aria-label','高亮色')
  hlIn.oninput=()=>{editor.setHighlight(hlIn.value);editor.focus()}
  const hlBtn=document.createElement('button');hlBtn.type='button';hlBtn.className='rb-mark';hlBtn.title='高亮色';hlBtn.innerHTML='<span style="background:#FEF6AD;padding:0 3px;font-weight:700">A</span>'
  hlBtn.onclick=()=>hlIn.click()
  colorWrap.append(colorBtn,colorIn,hlBtn,hlIn);row2.append(colorWrap)
  font.append(row2)
  const para=ribbonGroup(page,'段落')
  const prow1=document.createElement('div');prow1.className='rb-row'
  ribbonBtn(prow1,'项目符号','list',()=>{editor.insertNode({type:'bullet_list',content:[{type:'list_item',content:[{type:'paragraph'}]}]});editor.focus()})
  ribbonBtn(prow1,'编号','list',()=>{editor.insertNode({type:'ordered_list',attrs:{order:1},content:[{type:'list_item',content:[{type:'paragraph'}]}]});editor.focus()})
  ribbonBtn(prow1,'引用','quote',()=>{editor.setBlockquote();editor.focus()})
  para.append(prow1)
  const prow2=document.createElement('div');prow2.className='rb-row'
  for(const [al,ico,label] of [['left','align-left','左对齐'],['center','align-center','居中'],['right','align-right','右对齐'],['justify','align-justify','两端对齐']] as [string,string,string][]){
   const b=document.createElement('button');b.type='button';b.className='rb-mark';b.title=label;b.setAttribute('aria-label',label)
   b.innerHTML=icon(ico,15);b.onclick=()=>{editor.setAlign(al as 'left'|'center'|'right'|'justify');editor.focus()}
   prow2.append(b)
  }
  const dec=document.createElement('button');dec.type='button';dec.className='rb-mark';dec.title='减少缩进';dec.innerHTML=icon('indent-dec',15);dec.onclick=()=>{editor.indent(-1);editor.focus()}
  const inc=document.createElement('button');inc.type='button';inc.className='rb-mark';inc.title='增加缩进';inc.innerHTML=icon('indent-inc',15);inc.onclick=()=>{editor.indent(1);editor.focus()}
  prow2.append(dec,inc)
  para.append(prow2)
  const styles=ribbonGroup(page,'样式')
  for(const [label,run,cls] of [['正文',()=>editor.setParagraph(),'rb-style-p'],['标题 1',()=>editor.setHeading(1),'rb-style-h1'],['标题 2',()=>editor.setHeading(2),'rb-style-h2'],['标题 3',()=>editor.setHeading(3),'rb-style-h3']] as [string,()=>void,string][]){
   const b=document.createElement('button');b.type='button';b.className='rb-style '+cls;b.textContent=label
   b.onclick=()=>{run();editor.focus()}
   styles.append(b)
  }
  const edit=ribbonGroup(page,'编辑')
  ribbonBtn(edit,'查找','search',()=>{document.body.classList.remove('toc-off');el('search').focus();el('search').select()},true)
  ribbonBtn(edit,'替换','search',async()=>{const from=await ask('查找文字（同一格式内）');if(!from)return;const to=await ask('全部替换为');if(to===null)return;editor.replaceAll(from,to)})
  const tocBtn=ribbonBtn(edit,'目录','book',()=>toggleWriteToc(),true);tocBtn.id='rb-write-toc'
 }
 // ---- 写作 · 插入：表格 / 插图 / 公式 / 文本 ----
 {
  const page=mkPage('insert',['write','home'])
  const tb=ribbonGroup(page,'表格')
  ribbonBtn(tb,'表格','board',()=>{editor.insertTable(3,3);editor.focus()},true)
  ribbonBtn(tb,'＋行','plus',()=>{editor.addRow();editor.focus()})
  ribbonBtn(tb,'＋列','plus',()=>{editor.addColumn();editor.focus()})
  const media=ribbonGroup(page,'插图')
  ribbonBtn(media,'图片','image',()=>{pickImage((src,name)=>editor.insertImageInline(src,name))},true)
  ribbonBtn(media,'插图（带题注）','image',()=>{pickImage(async(src,name)=>{const caption=await ask('输入图题（题注，自动编号）','插图');if(caption===null)return;editor.insertFigure(src,name,caption)})})
  const math=ribbonGroup(page,'公式')
  ribbonBtn(math,'∑ 公式','sigma',async()=>{const latex=await ask('输入 LaTeX');if(latex)editor.insertMath(latex);editor.focus()},true)
  ribbonBtn(math,'编号公式','sigma',async()=>{const latex=await ask('输入 LaTeX（块级公式，自动编号）');if(latex)editor.insertMath(latex,true);editor.focus()})
  const obj=ribbonGroup(page,'文本')
  ribbonBtn(obj,'引用','quote',()=>{editor.setBlockquote();editor.focus()},true)
  ribbonBtn(obj,'代码','code',()=>{editor.setCodeBlock();editor.focus()},true)
 }
 // ---- 写作 · 布局：页面设置（真实作用于纸张 CSS 变量与厘米标尺） ----
 {
  const page=mkPage('layout',['write','home'])
  const setup=ribbonGroup(page,'页面设置')
  ribbonMenu(setup,'页边距','file-text',[['普通（25 mm）',()=>{marginMM=25;applyPaper()}],['窄（12.7 mm）',()=>{marginMM=12.7;applyPaper()}],['宽（31.8 mm）',()=>{marginMM=31.8;applyPaper()}],['自定义…',async()=>{const v=await ask('页边距（mm，四边相同）',String(marginMM));if(v===null)return;const n=Number(v);if(!Number.isFinite(n)||n<5||n>60)throw Error('页边距需在 5–60 mm');marginMM=n;applyPaper()}]],true)
  ribbonMenu(setup,'纸张方向','single-page',[['纵向 A4',()=>setOrientation(false)],['横向 A4',()=>setOrientation(true)]],true)
  ribbonMenu(setup,'纸张大小','file',[['A4（210 × 297 mm）',()=>setPaper('A4')],['B5（176 × 250 mm）',()=>setPaper('B5')],['Letter（216 × 279 mm）',()=>setPaper('Letter')]],true)
 }
 // ---- 写作 · 引用：交叉引用 / 目录 / 合并 ----
 {
  const page=mkPage('refs',['write','home'])
  const xr=ribbonGroup(page,'交叉引用')
  ribbonBtn(xr,'交叉引用','link',async()=>{
   const items=editor.listXrefTargets()
   if(!items.length){status.textContent='无可引用目标：请先插入编号公式、插图或标题';return}
   const sel=await ask('输入引用目标编号：\n'+items.map((it,i)=>(i+1)+' '+it.label).join('\n'))
   if(sel===null)return
   const it=items[Number(sel)-1]
   if(!it)throw Error('目标编号无效')
   editor.insertXrefByToken(it.token)
  },true)
  const toc=ribbonGroup(page,'目录')
  ribbonBtn(toc,'目录栏','book',toggleWriteToc,true)
  const merge=ribbonGroup(page,'文稿')
  ribbonBtn(merge,'合并章节','file',async()=>{
   const docs=(await api('list')).filter((d:{id:string})=>d.id!==id)
   if(!docs.length){status.textContent='请先保存另一篇文稿';return}
   const selection=await ask('按顺序输入章节编号，用逗号分隔。将追加到当前文稿末尾。\n'+docs.map((d:{title:string},i:number)=>(i+1)+' '+d.title).join('\n'))
   if(!selection)return
   const parts=selection.split(/[,，]/).map(s=>docs[Number(s.trim())-1])
   if(parts.some(d=>!d))throw Error('章节编号无效')
   const chapters=await Promise.all(parts.map(d=>api('get',{id:d.id})))
   editor.appendChapters(chapters.map(d=>({title:d.title,body:d.body})))
  },true)
 }
 // ---- 写作 · 审阅：字数 / 替换 / 阅读 ----
 {
  const page=mkPage('review',['write','home'])
  const proof=ribbonGroup(page,'校对')
  ribbonBtn(proof,'字数统计','file-text',()=>{status.textContent='字数：'+editor.docTextLength()},true)
  const notesG=ribbonGroup(page,'批注')
  ribbonBtn(notesG,'阅读笔记','message',()=>{setMode('read')},true)
 }
 // ---- 视图（写作/阅读共用）：专注 / 缩放 / 素材栏 / 目录 ----
 {
  const page=mkPage('view',['write','read','home'])
  const zoomG=ribbonGroup(page,'显示比例')
  ribbonBtn(zoomG,'专注模式','eye',()=>setFocus(!document.body.classList.contains('focus')),true)
  ribbonBtn(zoomG,'100%','page-width',()=>applyZoom(1),true)
  const side=ribbonGroup(page,'显示')
  ribbonBtn(side,'AI 素材栏','layers',()=>{if(mode==='home')setMode('material');else toggleAiSide()},true)
  ribbonBtn(side,'目录栏','book',()=>{if(mode==='home')void showHomeView('docs');else toggleWriteToc()},true)
 }
 // ---- 文件（书房/素材/编排/出版共用）：新建 / 打开 / 保存 / 导出 ----
 {
  const page=mkPage('file',['home','material','arrange','publish'])
  const g=ribbonGroup(page,'文稿')
  ribbonBtn(g,'新建文档','plus',()=>openDoc('').catch(error),true)
  ribbonBtn(g,'打开','folder',()=>setMode('home'),true)
  ribbonBtn(g,'导入','folder',()=>el('file').click(),true)
  ribbonBtn(g,'保存','check',()=>{changed();save().catch(error)},true)
  ribbonBtn(g,'另存副本','file',async()=>{await chain.catch(()=>{});id='';rev=0;title.value+=' · 副本';changed();await save().catch(error)},true)
  const ex=ribbonGroup(page,'导出')
  ribbonBtn(ex,'导出','export',()=>publish(el('format').value,title.value,editor.dom),true)
  ribbonBtn(ex,'出版','book',()=>setMode('publish'),true)
  }
 // 书房的编辑类标签复用写作命令；点击时进入真实纸页后再执行同一处理器。
 for(const tab of ['insert','layout','refs']){
  const page=pages.querySelector('.ribbon-page[data-tab="'+tab+'"]')
  page?.addEventListener('click',()=>{if(mode==='home')setMode('write')},true)
 }
}
function syncRibbon(next:Mode,prev?:Mode){
 // 模块级 Ribbon：切换工作区 → 该模块的标签集与默认页；同模块内手动选页保持。
 const tabs=document.getElementById('ribbon-tabs')!
 tabs.replaceChildren()
 for(const [id,label] of RIBBON_TABS[next]){
  const b=document.createElement('button');b.type='button';b.className='ribbon-tab';b.dataset.tab=id;b.textContent=label
  b.setAttribute('aria-pressed',String(id===ribbonTab))
  b.onclick=()=>{ribbonTab=id;syncRibbon(mode)}
  tabs.append(b)
 }
 const legacy=document.createElement('button');legacy.type='button';legacy.id='legacy-toggle';legacy.className='legacy-toggle';legacy.textContent='更多命令'
 legacy.setAttribute('aria-expanded',String(document.body.classList.contains('legacy-open')))
 legacy.onclick=()=>{const open=document.body.classList.toggle('legacy-open');legacy.setAttribute('aria-expanded',String(open));if(open)el('toolbar').focus()}
 tabs.append(legacy)
 if(prev===undefined||next!==prev||!RIBBON_TABS[next].some(([id])=>id===ribbonTab))ribbonTab=MODE_DEFAULT_TAB[next]
 document.querySelectorAll('.ribbon-tab').forEach(b=>b.setAttribute('aria-pressed',String((b as HTMLElement).dataset.tab===ribbonTab)))
  document.querySelectorAll('.ribbon-page').forEach(p=>{
   const page=p as HTMLElement
   page.hidden=page.dataset.tab!==ribbonTab||!(page.dataset.modes||'').split(' ').includes(next)
  })
 // 收藏按钮状态（书房）
 const fav=document.getElementById('rb-home-fav')
 if(fav)fav.classList.toggle('rb-on',Boolean(id&&shelfState.favorites['doc:'+id]))
 const single=document.getElementById('rb-read-single'),dbl=document.getElementById('rb-read-double')
  if(single&&dbl){single.classList.toggle('rb-on',readerMode==='single');dbl.classList.toggle('rb-on',readerMode==='double')}
  document.getElementById('rb-write-toc')?.classList.toggle('rb-on',!document.body.classList.contains('toc-off'))
}
// 缩放：状态栏 +/- 与滑杆、Ribbon 100% 共用（真实 CSS 变量，纸张等比缩放）。
function applyZoom(z:number){
 const pct=Math.max(50,Math.min(200,Math.round(z*100)))
 document.documentElement.style.setProperty('--zoom',String(pct/100))
 const sel=el('zoom') as unknown as HTMLSelectElement
 const opt=[...sel.options].find(o=>o.value===pct+'%')
 if(opt)sel.value=pct+'%'
 const val=document.getElementById('zoom-val');if(val)val.textContent=pct+'%'
  const slider=document.getElementById('zoom-slider') as HTMLInputElement|null
  if(slider)slider.value=String(pct)
  requestAnimationFrame(syncRuler)
  if(mode==='read')scheduleReaderRefresh()
}
function toggleWriteToc(){
 if(mode!=='write')setMode('write')
 const closed=document.body.classList.toggle('toc-off')
 status.textContent=closed?'目录栏已收起':'目录栏已展开'
 document.getElementById('rb-write-toc')?.setAttribute('aria-pressed',String(!closed))
 requestAnimationFrame(syncRuler)
}
// 状态栏：页码 / 字数 / 保存态（全部真实数据）。
function syncPageInfo(){
 if(mode==='read'){updateReaderProgress();return}
  const words=document.getElementById('word-count');if(words)words.textContent='字数：'+editor.docTextLength()
  const pg=document.getElementById('page-info')
 if(mode==='home'){
  const trashed=Object.keys(shelfState.trashed).filter(k=>k.startsWith('doc:')).length
  if(pg)pg.textContent='共 '+docRows.length+' 个文稿'
  if(words)words.textContent=homeView==='trash'?'回收站 '+trashed+' 项':'本地项目'
  return
 }
 if(mode==='material'){
  if(pg)pg.textContent='素材 '+matRows.length+' 条'
  if(words)words.textContent='本地素材库'
  return
 }
 if(mode==='arrange'){
  if(pg)pg.textContent=chapters().length+' 章 · '+editor.getBlocks().length+' 块'
  if(words)words.textContent='字数：'+editor.docTextLength()
  return
 }
  if(pg){
  const canvas=el('canvas') as unknown as HTMLElement
  const pageH=(canvas.querySelector('.ProseMirror') as HTMLElement|null)?.clientHeight||1
  const pages=Math.max(1,Math.ceil((editor.dom.scrollHeight||pageH)/Math.max(1,pageH)))
  const cur=Math.max(1,Math.min(pages,Math.floor(canvas.scrollTop/Math.max(1,pageH))+1))
  pg.textContent='第 '+cur+' 页，共 '+pages+' 页'
 }
}
function syncHistoryButtons(){
 const u=document.getElementById('tb-undo') as HTMLButtonElement|null
 const r=document.getElementById('tb-redo') as HTMLButtonElement|null
 if(u)u.disabled=!editor.canUndo()
 if(r)r.disabled=!editor.canRedo()
}
// 左侧 AI 素材栏（写作/编排/阅读母版）：可收起，列表与素材空间同源。
let aiSideOpen=true
function toggleAiSide(force?:boolean){
 aiSideOpen=force??!aiSideOpen
 document.body.classList.toggle('ai-side-off',!aiSideOpen)
 const b=document.getElementById('ai-side-toggle');if(b)b.setAttribute('aria-pressed',String(aiSideOpen))
}
function renderAiSide(){
 const box=document.getElementById('ai-side-list');if(!box)return
 box.replaceChildren()
 const rows=matRows
 if(!rows.length){const e=document.createElement('div');e.className='rp-empty';e.textContent='暂无素材：导入捕获或从阅读摘录';box.append(e);return}
 for(const r of rows.slice(0,20)){
  const card=document.createElement('div');card.className='ai-side-card';card.draggable=true;card.dataset.id=r.id
  const head=document.createElement('div');head.className='ai-side-head'
  head.innerHTML=sourceBadge(r.source?.platform||'manual')
  const t=document.createElement('div');t.className='ai-side-title';t.textContent=r.title;card.append(head,t)
  const sn=document.createElement('div');sn.className='ai-side-snippet';sn.textContent=r.snippet??(r.chars!=null?r.chars+' 字':'');card.append(sn)
  card.ondragstart=e=>{e.dataTransfer?.setData(MAT_MIME,r.id);if(e.dataTransfer){e.dataTransfer.effectAllowed='copy';e.dataTransfer.setData('text/plain',r.title)}card.classList.add('dragging')}
  card.ondragend=()=>card.classList.remove('dragging')
  card.onclick=()=>{void previewMaterial(r.id);void materialSpace.preview(r.id);setMode('material')}
  box.append(card)
 }
}
// 标题栏快速访问：保存 / 撤销 / 重做（真实命令 + 保存态徽标）。
function wireTitlebar(){
 const saveBtn=document.getElementById('tb-save');if(saveBtn)saveBtn.onclick=()=>{changed();save().catch(error)}
 const u=document.getElementById('tb-undo');if(u)u.onclick=()=>{editor.undo();editor.focus()}
 const r=document.getElementById('tb-redo');if(r)r.onclick=()=>{editor.redo();editor.focus()}
 const minus=document.getElementById('zoom-minus');if(minus)minus.onclick=()=>applyZoom((Number(document.documentElement.style.getPropertyValue('--zoom'))||1)-0.1)
 const plus=document.getElementById('zoom-plus');if(plus)plus.onclick=()=>applyZoom((Number(document.documentElement.style.getPropertyValue('--zoom'))||1)+0.1)
 const slider=document.getElementById('zoom-slider') as HTMLInputElement|null
 if(slider)slider.oninput=()=>applyZoom(Number(slider.value)/100)
 const tog=document.getElementById('ai-side-toggle');if(tog)tog.onclick=()=>toggleAiSide()
 const close=document.getElementById('ai-side-close');if(close)close.onclick=()=>toggleAiSide(false)
 const homeClose=document.getElementById('home-side-close');if(homeClose)homeClose.onclick=()=>setMode('write')
 // 保存态徽标：随 status 文本同步（已保存/待保存）。
 const badge=document.getElementById('save-state')
 if(badge){
  const sync=()=>{const t=status.textContent||'';badge.textContent=t.startsWith('已保存')?'已保存':(t==='待保存'?'待保存':'本地');badge.classList.toggle('dirty',t==='待保存')}
  new MutationObserver(sync).observe(status,{childList:true,characterData:true,subtree:true})
  sync()
 }
}

function initShellFeatures(){
 // 书房侧栏视图与 Ribbon 共用同一真实筛选器。
 for(const [id,view] of [['home-nav-recent','recent'],['home-nav-favs','favs'],['home-nav-docs','docs'],['home-nav-books','books'],['home-nav-trash','trash']] as [string,HomeView][])
  document.getElementById(id)!.addEventListener('click',()=>{void showHomeView(view).catch(error)})
 document.getElementById('toc-side-close')!.onclick=toggleWriteToc
 document.getElementById('read-side-close')!.onclick=()=>{document.body.classList.add('read-side-off')}
 document.getElementById('arrange-side-close')!.onclick=()=>{document.body.classList.add('arrange-side-off')}
 document.getElementById('material-side-close')!.onclick=()=>{document.body.classList.add('material-side-off')}
 document.getElementById('pub-side-close')!.onclick=()=>{document.body.classList.add('pub-off')}
 // 阅读侧栏目录 / 缩略图、真实页导航与标注。
 document.getElementById('read-tab-toc')!.onclick=()=>{
  document.getElementById('read-toc-pane')!.hidden=false;document.getElementById('read-thumbs')!.hidden=true
  document.getElementById('read-tab-toc')!.setAttribute('aria-pressed','true');document.getElementById('read-tab-thumbs')!.setAttribute('aria-pressed','false')
 }
 document.getElementById('read-tab-thumbs')!.onclick=()=>{
  document.getElementById('read-toc-pane')!.hidden=true;document.getElementById('read-thumbs')!.hidden=false
  document.getElementById('read-tab-toc')!.setAttribute('aria-pressed','false');document.getElementById('read-tab-thumbs')!.setAttribute('aria-pressed','true');renderReaderThumbs()
 }
 document.getElementById('read-prev')!.onclick=()=>goReaderStep(-1)
 document.getElementById('read-next')!.onclick=()=>goReaderStep(1)
 document.getElementById('sel-highlight')!.onclick=()=>markReaderSelection('highlight')
 document.getElementById('sel-underline')!.onclick=()=>markReaderSelection('underline')
 document.getElementById('sel-annotate')!.onclick=()=>void annotateReaderSelection().catch(error)
 document.getElementById('sel-clip')!.onclick=()=>void clipReaderSelection().catch(error)
 document.addEventListener('selectionchange',syncReaderSelection)
 const canvas=el('canvas') as unknown as HTMLElement
 canvas.addEventListener('scroll',updateReaderProgress,{passive:true})
 for(const id of ['read-font-plus','read-font-minus'])document.getElementById(id)!.addEventListener('click',()=>scheduleReaderRefresh())
 window.addEventListener('resize',()=>{if(mode==='read')scheduleReaderRefresh()})
 // 出版状态栏翻页复用主预览的真实分页器（按钮由 publish-view 动态生成）。
 document.getElementById('pub-prev-sb')!.onclick=()=>document.getElementById('pub-prev')?.click()
 document.getElementById('pub-next-sb')!.onclick=()=>document.getElementById('pub-next')?.click()
 const pubPosSb=document.getElementById('pub-pos-sb'),publishView=document.getElementById('publish-view')
 if(pubPosSb&&publishView){
  const syncPubPos=()=>{pubPosSb.textContent=document.getElementById('pub-pos')?.textContent||'1 / 1'}
  new MutationObserver(syncPubPos).observe(publishView,{childList:true,characterData:true,subtree:true});syncPubPos()
 }
 // 模块刷新后的外壳同步；素材/编排 DOM 由各自 workspace 负责，外壳不覆盖。
 ctx.onRefresh(()=>{
  if(mode==='home')void showHomeView(homeView).catch(error)
  if(mode==='read'){scheduleReaderRefresh();window.setTimeout(wireReaderSideNavigation,0)}
 })
}

// 工作空间模块初始化（表现层，全部依赖既有能力）
home.init(ctx);materialSpace.init(ctx);arrange.init(ctx);readSpace.init(ctx);publishSpace.init(ctx)
buildRibbon()
wireTitlebar()
initShellFeatures()
hydrateIcons()
applyFont()
applyPaper()
outline();track()
setMode(mode)
void refresh()
void refreshMaterials().then(()=>renderAiSide())
void refreshBooks()
void refreshShelf().then(()=>{runHooks();syncPageInfo()}).catch(error)
// 素材库变化 → AI 素材栏同步（refreshHooks 由 refresh/refreshMaterials 触发）
ctx.onRefresh(()=>renderAiSide())
