// 阅读空间：沉浸正文 + 选区浮条（高亮/写批注/剪入素材）+ 右批注面板 + 进度与翻页。
// 视觉权威 WenCore-Windows-UI-v1/05-阅读.png。高亮经 WenEditor.highlightSelection
// （schema mark，净化与出版白名单已支持，往返持久化）；批注/摘录/书签随文稿版本保存
// （/save 透传 reading 字段），锚点为 WenDoc 块下标，重开后可回到原文。
import {icon,hydrateIcons} from '../ui/icons'
import {div,btn,fmtTime,type Ctx,type Annotation} from './types'

let ctx:Ctx
let tab:'notes'|'excerpts'='notes'
let popBlock=-1

export function init(c:Ctx){
  ctx=c
  c.el('rp-tab-notes').onclick=()=>{tab='notes';renderPanel()}
  c.el('rp-tab-excerpts').onclick=()=>{tab='excerpts';renderPanel()}
  c.el('read-notes-save').onclick=()=>{
    const side=c.el('read-side-notes')
    side.value=c.el('read-notes').value
    side.dispatchEvent(new Event('input',{bubbles:true}))
    c.say('阅读笔记已保存')
  }
  c.el('read-font-plus').onclick=()=>bumpFont(1)
  c.el('read-font-minus').onclick=()=>bumpFont(-1)
  c.el('read-bookmark').onclick=()=>addBookmark()
  c.el('read-find').onclick=()=>{c.setMode('write');const s=c.el('search');s.focus();s.select()}
  c.el('read-annot-toggle').onclick=()=>{
    const off=document.body.classList.toggle('rp-off')
    c.el('read-annot-toggle').setAttribute('aria-pressed',String(!off))
  }
  c.el('read-prev').onclick=()=>gotoChapter(-1)
  c.el('read-next').onclick=()=>gotoChapter(1)
  c.el('read-restore').onclick=()=>{const id=c.docId();if(id)void c.openDoc(id,Number(c.el('read-versions').value))}
  c.el('sel-highlight').onclick=()=>highlight()
  c.el('sel-annotate').onclick=()=>void annotate()
  c.el('sel-clip').onclick=()=>void clip()
  document.addEventListener('selectionchange',()=>{if(c.mode()==='read')syncPop()})
  document.addEventListener('mousedown',e=>{
    const pop=c.el('sel-pop') as unknown as HTMLElement
    if(!pop.hidden&&!pop.contains(e.target as Node))hidePop()
  })
  c.onRefresh(()=>{if(c.mode()==='read'){renderPanel();renderSide();syncProgress()}})
  const canvas=c.el('canvas') as unknown as HTMLElement
  canvas.addEventListener('scroll',()=>{if(c.mode()==='read')syncProgress()},{passive:true})
}

export function enter(){
  hidePop()
  applyFont()
  renderPanel();renderSide();syncProgress()
}

/** 光标移动时的轻量同步（不重建面板，避免每次选区变化都重绘 DOM）。 */
export function syncCursor(){syncProgress()}

function applyFont(){
  const size=ctx.reading().fontSize||18
  document.documentElement.style.setProperty('--read-size',size+'px')
  ;(ctx.el('read-font-val') as unknown as HTMLElement).textContent=String(size)
}
function bumpFont(d:number){
  const r=ctx.reading()
  r.fontSize=Math.max(13,Math.min(28,(r.fontSize||18)+d))
  ctx.setReading(r);applyFont()
}

/** 选区浮条：仅阅读态、非空选区时出现，定位到选区上方（DOM 坐标由适配器给出）。 */
function syncPop(){
  const pop=ctx.el('sel-pop') as unknown as HTMLElement
  const rect=ctx.editor.selectionRect()
  if(!ctx.editor.hasSelection()||!rect){hidePop();return}
  popBlock=ctx.editor.selectionBlock()
  pop.hidden=false
  const w=pop.offsetWidth||240,h=pop.offsetHeight||36
  const left=Math.max(8,Math.min(window.innerWidth-w-8,rect.left+rect.width/2-w/2))
  const top=rect.top-h-8>8?rect.top-h-8:rect.bottom+8
  pop.style.left=left+'px';pop.style.top=top+'px'
}
function hidePop(){
  const pop=ctx.el('sel-pop') as unknown as HTMLElement
  pop.hidden=true;popBlock=-1
}

function highlight(){
  if(popBlock<0)return
  ctx.editor.highlightSelection()
  hidePop()
  ctx.say('已高亮（随文稿保存，可撤销）')
}

async function annotate(){
  if(popBlock<0)return
  const quote=ctx.editor.selectedText()
  const block=popBlock
  const text=await ctx.ask('为选中文字写批注：\n「'+quote.slice(0,120)+'」')
  if(text===null)return
  const reading=ctx.reading()
  reading.annotations.unshift({id:crypto.randomUUID(),kind:'note',quote,text,at:new Date().toISOString(),pos:block})
  ctx.setReading(reading)
  // 批注锚点同时高亮，便于回到原文定位
  ctx.editor.highlightSelection()
  hidePop();tab='notes';renderPanel()
  ctx.say('批注已保存')
}

async function clip(){
  if(popBlock<0)return
  const quote=ctx.editor.selectedText()
  const html=ctx.editor.selectedHtml()
  const block=popBlock
  try{
    const m=await ctx.api('material-add',{title:quote.slice(0,60)||'阅读摘录',source:{platform:'reading',url:'',at:new Date().toISOString()},html,text:quote,tags:['摘录']})
    const reading=ctx.reading()
    reading.annotations.unshift({id:crypto.randomUUID(),kind:'excerpt',quote,text:m.dedup?'已存在（内容去重）':'已剪入素材库',at:new Date().toISOString(),pos:block})
    ctx.setReading(reading)
    await ctx.refreshMaterials()
    hidePop();tab='excerpts';renderPanel()
    ctx.say(m.dedup?'摘录已存在（内容去重）':'已剪入素材库')
  }catch(e){ctx.error(e)}
}

function addBookmark(){
  const cs=ctx.chapters()
  const block=ctx.editor.selectionBlock()
  const label=cs.find(c=>block>=c.block&&block<c.endBlock)?.label||ctx.docTitle()||'当前位置'
  const reading=ctx.reading()
  if(reading.bookmarks.some(b=>b.pos===block)){ctx.say('此处已有书签');return}
  reading.bookmarks.unshift({id:crypto.randomUUID(),label,pos:block,at:new Date().toISOString()})
  ctx.setReading(reading)
  renderSide()
  ctx.say('已添加书签「'+label+'」')
}

function gotoChapter(d:number){
  const cs=ctx.chapters()
  if(!cs.length){
    const canvas=ctx.el('canvas') as unknown as HTMLElement
    canvas.scrollBy({top:d*canvas.clientHeight*0.9,behavior:'smooth'})
    return
  }
  const cur=Math.max(0,ctx.activeChapter())
  const next=Math.max(0,Math.min(cs.length-1,cur+d))
  ctx.editor.scrollToBlock(cs[next].block,'start')
  syncProgress()
}

function renderPanel(){
  const reading=ctx.reading()
  const notes=reading.annotations.filter(a=>a.kind==='note')
  const excerpts=reading.annotations.filter(a=>a.kind==='excerpt')
  ctx.el('rp-tab-notes').setAttribute('aria-pressed',String(tab==='notes'))
  ctx.el('rp-tab-excerpts').setAttribute('aria-pressed',String(tab==='excerpts'))
  ;(ctx.el('rp-excerpt-count') as unknown as HTMLElement).textContent=String(excerpts.length)
  const nBox=ctx.el('rp-notes') as unknown as HTMLElement
  const eBox=ctx.el('rp-excerpts') as unknown as HTMLElement
  nBox.hidden=tab!=='notes';eBox.hidden=tab!=='excerpts'
  fill(nBox,notes,'暂无批注：在阅读正文中选中文字，点击浮条「写批注」。')
  fill(eBox,excerpts,'暂无摘录：选中文字后点击「剪入素材」，摘录会同时进入素材库。')
  hydrateIcons(nBox);hydrateIcons(eBox)
}

function fill(box:HTMLElement,items:Annotation[],emptyText:string){
  box.replaceChildren()
  if(!items.length){const e=div('rp-empty',box);e.textContent=emptyText;return}
  for(const a of items){
    const card=div('rp-card',box)
    const q=div('rp-quote',card);q.textContent=a.quote
    if(a.kind==='note'&&a.text){const t=div('rp-note-text',card);t.textContent=a.text}
    const meta=div('rp-meta',card);meta.textContent=fmtTime(a.at)
    const acts=div('rp-card-actions',card)
    btn('定位原文',()=>{ctx.editor.scrollToBlock(a.pos);ctx.editor.setSelectionBlock(a.pos)},'',acts)
    if(a.kind==='excerpt')btn('打开素材库',()=>ctx.setMode('material'),'',acts)
    btn('删除',()=>{
      const r=ctx.reading()
      r.annotations=r.annotations.filter(x=>x.id!==a.id)
      ctx.setReading(r);renderPanel()
      ctx.say('已删除'+(a.kind==='note'?'批注':'摘录记录'))
    },'',acts)
  }
}

function renderSide(){
  const info=ctx.el('read-doc-info') as unknown as HTMLElement
  const chars=ctx.editor.docTextLength()
  const cs=ctx.chapters()
  info.textContent=(ctx.docTitle()||'未命名文稿')+' · '+chars+' 字 · '+cs.length+' 章'
  const ob=ctx.el('read-outline') as unknown as HTMLElement
  ob.replaceChildren()
  if(!cs.length){const e=div('rp-empty',ob);e.textContent='（无 H1 章节）'}
  cs.forEach((c,i)=>{const b=btn((i+1)+' · '+c.label,()=>{ctx.editor.scrollToBlock(c.block,'start');syncProgress()});ob.append(b)})
  const bb=ctx.el('read-bookmarks') as unknown as HTMLElement
  bb.replaceChildren()
  const marks=ctx.reading().bookmarks
  if(!marks.length){const e=div('rp-empty',bb);e.textContent='暂无书签：点击阅读工具栏「书签」。'}
  for(const b of marks){
    const row=div('rp-card',bb)
    const t=div('rp-quote',row);t.textContent=b.label
    const acts=div('rp-card-actions',row)
    btn('跳转',()=>ctx.editor.scrollToBlock(b.pos),'',acts)
    btn('移除',()=>{const r=ctx.reading();r.bookmarks=r.bookmarks.filter(x=>x.id!==b.id);ctx.setReading(r);renderSide() },'',acts)
  }
  // 版本/笔记镜像（与素材面板同一权威字段）
  const vs=ctx.el('versions') as unknown as HTMLSelectElement
  const rv=ctx.el('read-versions') as unknown as HTMLSelectElement
  rv.replaceChildren(...Array.from(vs.options).map(o=>new Option(o.text,o.value)))
  rv.value=vs.value
  ctx.el('read-side-notes').value=ctx.el('notes').value
  ;(ctx.el('read-loss') as unknown as HTMLElement).textContent=(ctx.el('loss') as unknown as HTMLElement).textContent||'（无转换提示）'
  hydrateIcons(ob);hydrateIcons(bb)
}

function syncProgress(){
  const canvas=ctx.el('canvas') as unknown as HTMLElement
  const max=Math.max(1,canvas.scrollHeight-canvas.clientHeight)
  const pct=Math.max(0,Math.min(1,canvas.scrollTop/max))
  const box=ctx.el('read-progress') as unknown as HTMLElement
  box.replaceChildren()
  const bar=div('rp-bar',box)
  const fillEl=div('rp-fill',bar);fillEl.style.width=(pct*100).toFixed(1)+'%'
  const label=document.createElement('span');label.textContent=Math.round(pct*100)+'%';box.append(label)
  const cs=ctx.chapters()
  const cur=Math.max(0,ctx.activeChapter())
  ;(ctx.el('read-pos') as unknown as HTMLElement).textContent=cs.length?(cur+1)+' / '+cs.length+' 章':'第 '+Math.max(1,Math.round(pct*100))+' 屏'
}