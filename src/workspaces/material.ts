// 素材空间：真实筛选 + 可编辑/原始预览 + 当前文稿/章节插入。
// 数据只使用既有 materials/shelf/doc API；可编辑预览是本次插入草稿，不回写原始素材。
import {icon,hydrateIcons,sourceBadge,escapeHtml,SOURCE_META} from '../ui/icons'
import {div,btn,fmtTime,topBlocks,blockLabel,blockKind,KIND_LABEL,KIND_CHIP,type Ctx,type Material,type MatRow} from './types'

const MAT_MIME='application/x-wen-material'
const RECENT_MS=30*24*60*60*1000
const TYPES=[
  {id:'',label:'全部类型'},
  {id:'text',label:'正文'},
  {id:'table',label:'表格'},
  {id:'figure',label:'图片'},
  {id:'code',label:'代码'},
  {id:'list',label:'列表'},
  {id:'math',label:'公式'},
]
type MatMeta=MatRow&{at?:string,rev?:number}
type View='all'|'fav'|'recent'
let ctx:Ctx
let current:Material|null=null
let checked=new Set<number>()
let blocks:HTMLElement[]=[]
let draftBlocks:HTMLElement[]|null=null
let previewMode:'edit'|'raw'='edit'
let view:View='all'
let typeFilter=''
let allRows:MatMeta[]=[]
let typeCache=new Map<string,{rev:number,kinds:Set<string>}>()
let pendingTypes=new Set<string>()
let canvasHome:{parent:HTMLElement,next:Node|null,style:string}|null=null

export function init(c:Ctx){
  ctx=c
  const sel=c.el('material-source')
  sel.onchange=()=>void c.refreshMaterials()
  c.el('mat-add-to-book').onclick=()=>void addToBook()
  c.el('mat-target-chapter').onchange=()=>syncBar()
  for(const [id,v] of [['mat-nav-all','all'],['mat-nav-fav','fav'],['mat-nav-recent','recent']] as const){
    c.el(id).onclick=()=>{view=v;syncNav();void c.refreshMaterials()}
  }
  const search=c.el('material-search')
  if(!document.querySelector('label[for="material-search"]')){
    const label=document.createElement('label')
    label.htmlFor='material-search';label.textContent='搜索素材'
    label.style.cssText='display:block;font-size:12px;color:var(--fg-muted);margin:0 0 6px'
    search.parentElement?.insertBefore(label,search)
  }
  const canvas=document.getElementById('canvas') as HTMLElement|null
  if(canvas?.parentElement)canvasHome={parent:canvas.parentElement,next:canvas.nextSibling,style:canvas.style.cssText}
  c.onRefresh(()=>{if(c.mode()==='material')void renderView();else restoreCanvas()})
  void c.refreshShelf().then(()=>applyCardFilters()).catch(()=>{})
}

/** 主区中栏直接承载 app 的真实列表 DOM，右栏承载预览/插入，避免复制数据与事件。 */
function ensureLayout():HTMLElement{
  const root=ctx.el('material-view') as unknown as HTMLElement
  const existing=root.querySelector<HTMLElement>(':scope > .matv-workspace > .matv-preview-pane > .matv-preview-content')
  if(existing){syncCanvasLocation();return existing}
  const list=ctx.el('material-list') as unknown as HTMLElement
  const legacy=ctx.el('material-preview') as unknown as HTMLElement
  const bar=ctx.el('mat-actionbar') as unknown as HTMLElement
  list.remove();legacy.remove();bar.remove();root.replaceChildren()
  root.style.padding='0';root.style.bottom='0';root.style.overflow='hidden'
  const workspace=div('matv-workspace',root)
  workspace.style.cssText='display:grid;grid-template-columns:minmax(280px,42%) minmax(360px,58%);height:100%;min-height:0'
  const gallery=div('matv-gallery',workspace);gallery.id='matv-gallery'
  gallery.style.cssText='min-height:0;overflow:auto;padding:18px;background:var(--wc-warm);border-right:1px solid var(--border-default)'
  const head=div('matv-gallery-head',gallery)
  const title=document.createElement('strong');title.textContent='素材卡片'
  const count=document.createElement('span');count.id='matv-gallery-count';head.append(title,count)
  gallery.append(list);legacy.classList.add('matv-legacy-preview');gallery.append(legacy)
  const pane=div('matv-preview-pane',workspace)
  pane.style.cssText='display:flex;flex-direction:column;gap:10px;min-height:0;padding:20px 22px;overflow:hidden'
  const content=div('matv-preview-content',pane);content.id='matv-preview-content'
  content.style.cssText='flex:1;min-height:0;overflow:auto'
  pane.append(bar)
  syncCanvasLocation()
  return content
}

function syncCanvasLocation(){
  const canvas=document.getElementById('canvas') as HTMLElement|null
  if(!canvas)return
  const pane=document.querySelector<HTMLElement>('#material-view .matv-preview-pane')
  if(ctx.mode()==='material'&&pane){
    if(canvas.parentElement!==pane)pane.append(canvas)
    canvas.classList.add('matv-cursor-canvas')
    canvas.style.cssText='position:relative;inset:auto;display:block;flex:0 0 140px;width:100%;height:140px;min-height:140px;padding:10px 14px;overflow:auto;opacity:1;pointer-events:auto;z-index:1;border:1px solid var(--border-default);background:var(--wc-warm)'
    canvas.setAttribute('aria-label','插入到光标区：当前文稿，可拖入素材')
  }else restoreCanvas()
}
function restoreCanvas(){
  const canvas=document.getElementById('canvas') as HTMLElement|null
  if(!canvas||!canvasHome)return
  if(canvas.parentElement!==canvasHome.parent){
    const next=canvasHome.next&&canvasHome.next.parentNode===canvasHome.parent?canvasHome.next:null
    canvasHome.parent.insertBefore(canvas,next)
  }
  canvas.style.cssText=canvasHome.style
  canvas.classList.remove('matv-cursor-canvas');canvas.removeAttribute('aria-label')
}

export function sourceFilter(){return ctx.el('material-source').value}

/** app.refreshMaterials 的唯一筛选入口：搜索/标签结果再与视图、来源、真实内容类型求交集。 */
export async function filterRows(rows:MatRow[],all:MatRow[]):Promise<MatRow[]>{
  allRows=all as MatMeta[]
  await ensureTypes(allRows)
  const source=sourceFilter()
  return rows.filter(r=>{
    const meta=rowMeta(r.id)||r
    const fav=Boolean(ctx.shelf().favorites['material:'+r.id])
    return (!source||(meta.source?.platform||'manual')===source)&&
      (view==='all'||view==='fav'&&fav||view==='recent'&&isRecent(meta))&&
      (!typeFilter||Boolean(typeCache.get(r.id)?.kinds.has(typeFilter)))
  })
}

/** app 只提供数据；筛选按钮的状态和事件全部由素材模块维护。 */
export function renderFilters(all:MatRow[]){syncSourceOptions(all)}

export function syncSourceOptions(all:{source?:{platform:string}}[]){
  allRows=all as MatMeta[]
  const sel=ctx.el('material-source'),keep=sel.value
  const platforms=[...new Set(allRows.map(m=>m.source?.platform||'manual'))].sort()
  sel.replaceChildren(new Option('全部来源',''),...platforms.map(p=>new Option(SOURCE_META[p]?.label||p,p)))
  sel.value=platforms.includes(keep)?keep:''
  const sourceBox=ctx.el('material-source-list') as unknown as HTMLElement
  sourceBox.replaceChildren()
  const sourceButton=(label:string,value:string,count:number)=>{
    const b=btn(label+(value?' '+count:''),()=>{sel.value=value;void ctx.refreshMaterials()},'',sourceBox)
    b.type='button';b.dataset.source=value;b.setAttribute('aria-pressed',String(sel.value===value))
    b.style.cssText='margin:0 5px 6px 0;padding:4px 8px;font-size:12px'
  }
  sourceButton('全部来源','',allRows.length)
  for(const p of platforms)sourceButton(SOURCE_META[p]?.label||p,p,allRows.filter(m=>(m.source?.platform||'manual')===p).length)
  renderTypeButtons();syncNav()
  void ensureTypes(allRows)
  // app.ts 在本函数返回后重建列表；微任务只装饰/过滤真实结果，不复制另一份列表状态。
  queueMicrotask(()=>{renderTypeButtons();applyCardFilters()})
}

function renderTypeButtons(){
  const box=ctx.el('material-type-list') as unknown as HTMLElement
  box.replaceChildren()
  for(const t of TYPES){
    const count=t.id?allRows.filter(r=>typeCache.get(r.id)?.kinds.has(t.id)).length:allRows.length
    const loading=t.id&&allRows.some(r=>!typeCache.has(r.id))
    const b=btn(t.label+(t.id&&loading?' …':' '+count),()=>{typeFilter=t.id;renderTypeButtons();void ctx.refreshMaterials()},'',box)
    b.dataset.type=t.id;b.setAttribute('aria-pressed',String(typeFilter===t.id))
    b.style.cssText='margin:0 5px 6px 0;padding:4px 8px;font-size:12px'
  }
}

async function ensureTypes(rows:MatMeta[]){
  const missing=rows.filter(r=>{
    const cached=typeCache.get(r.id)
    return (!cached||(r.rev!=null&&cached.rev!==r.rev))&&!pendingTypes.has(r.id)
  })
  if(!missing.length){renderTypeButtons();applyCardFilters();return}
  for(const r of missing)pendingTypes.add(r.id)
  renderTypeButtons()
  await Promise.all(missing.map(async r=>{
    try{
      const m=await ctx.api('material-get',{id:r.id}) as Material
      typeCache.set(r.id,{rev:Number(m.rev)||0,kinds:classify(m)})
    }catch{/* 损坏项不参与类型匹配，仍可在全部/来源/搜索中打开查看错误。 */}
    finally{pendingTypes.delete(r.id)}
  }))
  renderTypeButtons();applyCardFilters()
}

function classify(m:Material){
  const host=ctx.safeFragment(m.html||'<p>'+escapeHtml(m.text||'')+'</p>')
  const kinds=new Set<string>()
  for(const b of topBlocks(host)){
    const kind=blockKind(b)
    kinds.add(kind==='heading'||kind==='quote'?'text':kind)
  }
  if(!kinds.size&&(m.text||'').trim())kinds.add('text')
  return kinds
}

function syncNav(){
  for(const [id,v] of [['mat-nav-all','all'],['mat-nav-fav','fav'],['mat-nav-recent','recent']] as const)
    ctx.el(id).setAttribute('aria-pressed',String(view===v))
}

function rowMeta(id:string){return allRows.find(r=>r.id===id)}
function isRecent(r?:MatMeta){
  if(!r)return false
  const at=Date.parse(r.source?.at||r.at||'')
  return Number.isFinite(at)&&Date.now()-at<=RECENT_MS
}

/** 对 app 已按搜索/标签/来源筛选的真实卡片再做视图/类型过滤，并补拖拽柄和预览。 */
function applyCardFilters(){
  if(!ctx)return
  syncNav()
  const box=ctx.el('material-list') as unknown as HTMLElement
  let visible=0,total=0
  box.querySelectorAll<HTMLElement>('.mat-item').forEach(item=>{
    total++
    const id=item.dataset.id||'',r=rowMeta(id)
    const fav=Boolean(ctx.shelf().favorites['material:'+id])
    const kinds=typeCache.get(id)?.kinds
    const show=(view==='all'||view==='fav'&&fav||view==='recent'&&isRecent(r))&&(!typeFilter||Boolean(kinds?.has(typeFilter)))
    item.hidden=!show
    if(show)visible++
    item.dataset.kinds=kinds?[...kinds].join(' '):''
    decorateCard(item,id,r,fav)
  })
  box.querySelector('.mat-filter-empty')?.remove()
  if(total&&visible===0){
    const e=div('rp-empty mat-filter-empty',box)
    e.textContent=view==='fav'?'当前筛选下没有收藏素材':view==='recent'?'近 30 天没有匹配素材':'当前来源/类型下没有匹配素材'
  }
  const count=document.getElementById('matv-gallery-count');if(count)count.textContent=visible+' / '+total+' 条'
}

function decorateCard(item:HTMLElement,id:string,r:MatMeta|undefined,fav:boolean){
  if(!item.querySelector('.mat-drag-handle')){
    const meta=item.querySelector<HTMLElement>('.mat-meta')
    if(meta){
      const at=r?.source?.at||r?.at||''
      meta.innerHTML=sourceBadge(r?.source?.platform||'manual')
      const date=document.createElement('span');date.className='mat-date';date.textContent=at?fmtTime(at):'本地素材';meta.append(date)
    }
    const grip=document.createElement('span')
    grip.className='mat-drag-handle';grip.draggable=true;grip.tabIndex=0
    grip.setAttribute('role','button');grip.setAttribute('aria-label','拖拽素材到正文')
    grip.title='拖拽到正文（也可用“插入正文”按钮）';grip.innerHTML=icon('grip',16)
    grip.style.cssText='float:left;cursor:grab;padding:4px 7px 0 0;color:var(--fg-muted);touch-action:none'
    grip.ondragstart=e=>{
      e.stopPropagation()
      e.dataTransfer?.setData(MAT_MIME,id)
      if(e.dataTransfer){e.dataTransfer.effectAllowed='copy';e.dataTransfer.setData('text/plain',r?.title||'素材')}
      item.classList.add('dragging')
    }
    grip.ondragend=()=>item.classList.remove('dragging')
    item.prepend(grip)
    if(r?.snippet){
      const preview=div('mat-card-preview',item)
      preview.textContent=r.snippet
      preview.style.cssText='clear:both;padding:7px 4px 2px;font-size:12px;line-height:1.55;color:var(--fg-muted);overflow-wrap:anywhere'
    }
    const actions=item.querySelector<HTMLElement>('.mat-actions')
    if(actions){
      const open=btn('预览',()=>{void preview(id)},'',actions)
      open.className='mat-preview-btn';actions.prepend(open)
      const star=btn('',()=>void toggleFavorite(id),'fav-btn mat-fav-btn',actions)
      star.setAttribute('aria-label','收藏素材');star.title='收藏 / 取消收藏'
    }
    hydrateIcons(item)
  }
  const star=item.querySelector<HTMLButtonElement>('.mat-fav-btn')
  if(star){
    star.innerHTML=icon('star',14);star.classList.toggle('fav-on',fav)
    star.setAttribute('aria-pressed',String(fav));star.title=fav?'取消收藏':'收藏素材'
  }
}

async function toggleFavorite(id:string){
  try{
    const on=!ctx.shelf().favorites['material:'+id]
    await ctx.api('shelf-favorite',{kind:'material',id,on})
    await ctx.refreshShelf();await ctx.refreshMaterials();applyCardFilters()
    ctx.say(on?'已收藏素材':'已取消收藏')
  }catch(e){ctx.error(e)}
}

/** 左栏列表项选中态（与主区预览同步）。 */
export function markActive(id:string){
  document.querySelectorAll('#material-list .mat-item').forEach(n=>n.classList.toggle('mat-active',(n as HTMLElement).dataset.id===id))
}

export async function preview(id:string){
  try{
    current=await ctx.api('material-get',{id})
    checked=new Set();draftBlocks=null;previewMode='edit'
    markActive(id)
    await renderView()
  }catch(e){ctx.error(e)}
}

export async function renderView(){
  const box=ensureLayout()
  box.replaceChildren()
  const bar=ctx.el('mat-actionbar') as unknown as HTMLElement
  if(!current){
    const e=div('matv-empty',box)
    e.innerHTML=icon('layers',30)
    const p=document.createElement('p');p.textContent='从左侧素材库选择一条素材，查看原文并按片段加入书稿。';e.append(p)
    const p2=document.createElement('p');p2.className='settings-note';p2.textContent='导入 WenCapture JSON 会自动存入素材库；阅读时「剪入素材」同样落库。';e.append(p2)
    bar.hidden=true;applyCardFilters();hydrateIcons(box);return
  }
  const m=current
  const head=div('matv-head',box)
  const t=div('matv-title',head);t.textContent=m.title||'未命名素材'
  head.insertAdjacentHTML('beforeend',sourceBadge(m.source?.platform||'manual'))
  const meta=div('matv-src',head)
  meta.textContent=[m.source?.url,m.source?.at?fmtTime(m.source.at):'','rev '+m.rev,(m.tags||[]).map(x=>'#'+x).join(' ')].filter(Boolean).join(' · ')
  if(m.source?.url){
    const link=btn('复制来源链接',()=>{void navigator.clipboard?.writeText(m.source.url).then(()=>ctx.say('来源链接已复制')).catch(()=>ctx.say(m.source.url))},'matv-src-link',head)
    link.type='button'
  }
  const ins=btn('插入整篇',()=>void insertWhole(),'primary',head);ins.id='matv-insert'

  const modes=div('matv-modes',box);modes.setAttribute('role','group');modes.setAttribute('aria-label','素材预览方式')
  const edit=btn('可编辑预览',()=>{previewMode='edit';void renderView()},'',modes)
  edit.id='mat-mode-edit';edit.setAttribute('aria-pressed',String(previewMode==='edit'))
  const raw=btn('原始内容',()=>{previewMode='raw';void renderView()},'',modes)
  raw.id='mat-mode-raw';raw.setAttribute('aria-pressed',String(previewMode==='raw'))
  if(previewMode==='raw'){
    const pre=document.createElement('pre');pre.className='matv-raw';pre.id='mat-raw-content'
    pre.textContent=m.text||m.html||'（空素材）';box.append(pre)
    const note=div('settings-note',box);note.textContent='原始内容只读；切回可编辑预览可继续修改本次插入草稿。'
    bar.hidden=true;hydrateIcons(box);applyCardFilters();return
  }

  if(!draftBlocks){
    const host=ctx.safeFragment(m.html||'<p>'+escapeHtml(m.text||'')+'</p>')
    draftBlocks=topBlocks(host)
  }
  blocks=draftBlocks
  if(m.html.includes('<table')||blocks.some(b=>b.localName==='table'||b.querySelector('table'))){
    const recognized=div('matv-recognized',box);recognized.id='mat-table-recognized'
    recognized.innerHTML=icon('check',15)+'<span>已识别为可编辑表格</span>'
  }
  const hint=div('settings-note',box);hint.textContent='可直接修改预览内容；修改仅用于本次插入，不改写原始素材。'
  if(!blocks.length){const e=div('rp-empty',box);e.textContent='该素材没有可插入的片段。';bar.hidden=true;return}
  const list=div('matv-blocks',box)
  blocks.forEach((b,i)=>{
    const row=div('matv-block',list)
    const cb=document.createElement('input');cb.type='checkbox';cb.className='matv-check';cb.checked=checked.has(i)
    cb.setAttribute('aria-label','选择片段 '+(i+1)+'：'+blockLabel(b))
    cb.onchange=()=>{if(cb.checked)checked.add(i);else checked.delete(i);row.classList.toggle('matv-checked',cb.checked);syncBar()}
    row.append(cb)
    const kind=blockKind(b)
    const content=div('matv-content',row)
    const chip=document.createElement('span');chip.className='chip '+KIND_CHIP[kind];chip.textContent=KIND_LABEL[kind];chip.style.cssText='font-size:11px;padding:2px 8px;margin-bottom:6px;display:inline-block'
    content.append(chip)
    const inner=div('matv-editable',content)
    inner.contentEditable='true';inner.spellcheck=false
    inner.setAttribute('aria-label','可编辑片段 '+(i+1)+'：'+blockLabel(b))
    inner.append(b)
    row.classList.toggle('matv-checked',cb.checked)
    row.onclick=e=>{
      const target=e.target as HTMLElement
      if(target.tagName==='INPUT'||target.closest('[contenteditable="true"]'))return
      cb.checked=!cb.checked;cb.onchange!(new Event('change'))
    }
  })
  bar.hidden=false;syncBar();hydrateIcons(box);applyCardFilters()
}

async function insertWhole(){
  if(!current)return
  if(previewMode==='raw')previewMode='edit'
  if(!draftBlocks)await renderView()
  checked=new Set(blocks.map((_,i)=>i))
  await addToBook()
}

function syncBar(){
  if(!ctx)return
  const n=checked.size
  const count=ctx.el('mat-sel-count') as unknown as HTMLElement
  count.innerHTML=icon('check',15)+'<span>已选 '+n+' 个片段</span>'
  const sel=ctx.el('mat-target-chapter')
  const keep=sel.value||'__current__'
  const b=ctx.book()
  const opts:HTMLOptionElement[]=[new Option('当前文稿：'+(ctx.docTitle()||'未命名文稿'),'__current__')]
  if(b)for(const c of b.chapters)if(c.docId)opts.push(new Option('章节：'+c.title,c.docId))
  sel.replaceChildren(...opts)
  sel.value=opts.some(o=>o.value===keep)?keep:'__current__'
  const add=ctx.el('mat-add-to-book') as unknown as HTMLButtonElement
  add.disabled=!n;add.textContent=sel.value==='__current__'?'插入到光标处':'追加到所选章节'
  hydrateIcons(count)
}

async function addToBook(){
  if(!current||!checked.size)return
  const target=ctx.el('mat-target-chapter').value
  const picked=[...checked].sort((a,b)=>a-b).map(i=>blocks[i]).filter(Boolean)
  if(!picked.length)return
  const frag=document.createElement('div')
  picked.forEach(b=>frag.append(b.cloneNode(true)))
  const html=frag.innerHTML
  const text=picked.map(b=>b.textContent||'').join('\n')
  try{
    if(!target||target==='__current__'){
      ctx.ingest(html,text,[],undefined,current.id)
      ctx.say('已把 '+picked.length+' 个片段加入当前文稿')
    }else{
      const d=await ctx.api('get',{id:target})
      const body=ctx.editor.appendHtml(d.body,html)
      const r=await ctx.api('save',{format:1,id:target,rev:d.head||d.rev,title:d.title,notes:d.notes||'',body,sources:[...(d.sources||[]),{html,text,issues:[],material:current.id}],loss:d.loss||'',reading:d.reading})
      ctx.say('已把 '+picked.length+' 个片段加入章节 · v'+r.rev)
    }
    checked=new Set()
    await ctx.refreshDocs()
    await renderView()
  }catch(e){ctx.error(e)}
}

export function currentId(){return current?.id||''}
