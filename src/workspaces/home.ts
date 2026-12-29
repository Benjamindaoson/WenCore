// 书房 Home：继续编辑缩略卡组 + 最近文档表格 + 本地文件夹树。
// 所有卡片预览均从真实 WenDoc 经 Editor API 只读渲染；整理态来自 shelf 端点。
import {icon,hydrateIcons} from '../ui/icons'
import {div,btn,fmtTime,type Ctx,type DocRow} from './types'

export type HomeView='recent'|'favs'|'docs'|'books'|'trash'
let ctx:Ctx
let books:{id:string,title:string,author:string,chapters:number}[]=[]
let activeBookId=''
let view:HomeView='recent'
let folderFilter=''
let renderSeq=0
const thumbObserver=new ResizeObserver(entries=>{for(const entry of entries)fitMiniPage(entry.target as HTMLElement)})

export function init(c:Ctx){
  ctx=c
  c.onRefresh(()=>{if(c.mode()==='home')void render()})
}

export async function refresh(){
  try{books=await ctx.api('books')}catch{books=[]}
  if(activeBookId&&!books.some(b=>b.id===activeBookId))activeBookId=''
  if(!activeBookId&&books.length)activeBookId=books[0].id
}

export function setView(next:HomeView){
  if(next!==view)folderFilter=''
  view=next
}

async function viewDocs():Promise<DocRow[]>{
  const shelf=ctx.shelf()
  if(view==='trash'){
    return Promise.all(Object.keys(shelf.trashed).filter(k=>k.startsWith('doc:')).map(async k=>{
      const id=k.slice(4)
      try{const d=await ctx.api('get',{id});return {id,title:String(d.title||'未命名文稿'),at:String(d.at||shelf.trashed[k])}}
      catch{return {id,title:'不可用文稿',at:shelf.trashed[k]}}
    }))
  }
  let docs=ctx.docs().filter(d=>!shelf.trashed['doc:'+d.id])
  if(view==='favs')docs=docs.filter(d=>Boolean(shelf.favorites['doc:'+d.id]))
  if(folderFilter)docs=docs.filter(d=>(shelf.folders['doc:'+d.id]||'')===folderFilter)
  return docs
}

export async function render(){
  const seq=++renderSeq
  await Promise.all([refresh(),ctx.refreshShelf()])
  const docs=await viewDocs()
  if(seq!==renderSeq||ctx.mode()!=='home')return
  const box=ctx.el('home-view') as unknown as HTMLElement
  thumbObserver.disconnect()
  box.replaceChildren()
  const head=div('home-head',box)
  const h1=document.createElement('h1');h1.className='home-title';h1.textContent='我的书房';head.append(h1)
  const search=div('home-search',head)
  search.innerHTML=icon('search',16)
  const si=document.createElement('input');si.id='home-search';si.placeholder='搜索全部文稿…';si.setAttribute('aria-label','搜索全部文稿')
  const results=div('home-results')
  let timer=0
  si.oninput=()=>{clearTimeout(timer);timer=window.setTimeout(()=>void runSearch(si.value.trim(),results),250)}
  search.append(si)
  const imp=btn('导入文稿',()=>ctx.el('file').click());imp.id='home-import';imp.innerHTML=icon('folder',15)+'<span>导入文稿</span>';head.append(imp)

  const layout=div('home-layout',box)
  const main=div('home-main',layout)
  main.append(results)
  if(view!=='books'&&view!=='trash'){
    const sec=div('home-section',main)
    const h=document.createElement('h2');h.textContent='继续编辑';sec.append(h)
    const grid=div('home-continue-grid',main);grid.id='home-continue-grid'
    grid.append(newCard())
    const recent=docs.filter(d=>!ctx.shelf().trashed['doc:'+d.id]).slice(0,3)
    recent.forEach(d=>grid.append(documentCardShell(d)))
    void fillDocumentPreviews(grid,recent,seq)
  }
  if(view==='books')renderBooks(main)
  else renderDocumentTable(main,docs)
  renderFolderTree(layout)
  hydrateIcons(box)
}

function newCard(){
  const card=div('home-doc-card home-new-card')
  card.setAttribute('role','button');card.tabIndex=0
  const inner=div('home-new-card-inner',card);inner.innerHTML=icon('plus',28)
  const title=document.createElement('strong');title.textContent='新建文档';inner.append(title)
  const hint=document.createElement('span');hint.textContent='从空白书稿开始';inner.append(hint)
  const open=()=>void ctx.openDoc('').then(()=>ctx.setMode('write')).catch(ctx.error)
  card.onclick=open;card.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open()}}
  return card
}

function documentCardShell(d:DocRow){
  const card=div('home-doc-card');card.dataset.docId=d.id
  const preview=div('home-card-preview',card);preview.dataset.previewFor=d.id
  thumbObserver.observe(preview)
  const loading=div('home-card-loading',preview);loading.textContent='正在读取正文…'
  const meta=div('home-card-meta',card)
  const open=btn(d.title||'未命名文稿',()=>void openDoc(d.id),'home-card-title',meta)
  open.title='继续编辑：'+d.title
  const star=starButton(d.id);meta.append(star)
  const time=div('home-card-time',card);time.textContent=fmtTime(d.at)
  card.onclick=e=>{if((e.target as HTMLElement).closest('button'))return;void openDoc(d.id)}
  return card
}

async function fillDocumentPreviews(grid:HTMLElement,docs:DocRow[],seq:number){
  await Promise.all(docs.map(async d=>{
    try{
      const full=await ctx.api('get',{id:d.id})
      if(seq!==renderSeq)return
      const preview=grid.querySelector('[data-preview-for="'+d.id+'"]')
      if(!preview)return
      const mini=document.createElement('div');mini.className='home-mini-page';mini.dataset.rendered='html'
      mini.append(ctx.editor.renderBody(full.body))
      preview.replaceChildren(mini);fitMiniPage(preview as HTMLElement)
    }catch(e){
      const preview=grid.querySelector('[data-preview-for="'+d.id+'"]')
      if(preview)preview.textContent='正文预览不可用：'+String(e)
    }
  }))
}

function fitMiniPage(preview:HTMLElement){
  const mini=preview.querySelector('.home-mini-page') as HTMLElement|null
  if(!mini)return
  const scale=Math.max(.08,Math.min((preview.clientWidth-8)/794,(preview.clientHeight-8)/1122))
  mini.style.transform='scale('+scale+')'
  mini.style.left=Math.max(0,(preview.clientWidth-794*scale)/2)+'px'
  mini.dataset.scale=scale.toFixed(4)
}

function starButton(id:string){
  const on=Boolean(ctx.shelf().favorites['doc:'+id])
  const b=btn('',()=>void toggleFavorite(id),'fav-btn'+(on?' fav-on':''))
  b.innerHTML=icon('star',16);b.setAttribute('aria-label',on?'取消收藏':'收藏');b.setAttribute('aria-pressed',String(on));b.title=on?'取消收藏':'收藏'
  return b
}

async function toggleFavorite(id:string){
  try{
    const on=!ctx.shelf().favorites['doc:'+id]
    await ctx.api('shelf-favorite',{kind:'doc',id,on})
    await ctx.refreshShelf();await render();ctx.say(on?'已收藏文稿':'已取消收藏')
  }catch(e){ctx.error(e)}
}

function renderDocumentTable(parent:HTMLElement,docs:DocRow[]){
  const sec=div('home-section',parent)
  const h=document.createElement('h2');h.textContent=view==='trash'?'回收站':view==='favs'?'我的收藏':folderFilter?'文件夹：'+folderFilter:'最近文档';sec.append(h)
  const wrap=div('home-table-wrap',parent)
  const table=document.createElement('table');table.className='home-doc-table';wrap.append(table)
  const thead=document.createElement('thead');thead.innerHTML='<tr><th>名称</th><th>位置</th><th>修改时间</th><th><span class="sr-only">收藏</span></th><th>操作</th></tr>';table.append(thead)
  const tbody=document.createElement('tbody');table.append(tbody)
  if(!docs.length){
    const tr=document.createElement('tr');const td=document.createElement('td');td.colSpan=5;td.className='home-table-empty'
    td.textContent=view==='trash'?'回收站为空。':view==='favs'?'暂无收藏文稿。':'暂无文档，点击上方新建文档开始写作。';tr.append(td);tbody.append(tr);return
  }
  docs.slice(0,30).forEach(d=>tbody.append(documentRow(d)))
}

function documentRow(d:DocRow){
  const tr=document.createElement('tr');tr.dataset.docId=d.id
  const name=document.createElement('td');name.className='home-table-name'
  const open=btn(d.title||'未命名文稿',()=>void openDoc(d.id));open.title='打开：'+d.title;name.append(open);tr.append(name)
  const folder=document.createElement('td');folder.textContent=ctx.shelf().folders['doc:'+d.id]||'未归类';tr.append(folder)
  const time=document.createElement('td');time.textContent=fmtTime(d.at);tr.append(time)
  const fav=document.createElement('td');fav.append(starButton(d.id));tr.append(fav)
  const actions=document.createElement('td');actions.className='home-table-actions'
  if(view==='trash')btn('恢复',()=>void restoreDoc(d.id),'',actions)
  else{
    btn('移动',()=>void moveDoc(d),'',actions)
    btn('回收站',()=>void trashDoc(d.id),'',actions)
  }
  tr.append(actions);return tr
}

async function openDoc(id:string){await ctx.openDoc(id);ctx.setMode('write')}
async function moveDoc(d:DocRow){
  const value=await ctx.ask('把「'+d.title+'」归入文件夹（留空取消归类）',ctx.shelf().folders['doc:'+d.id]||'')
  if(value===null)return
  try{await ctx.api('shelf-folder',{kind:'doc',id:d.id,folder:value.trim()});await ctx.refreshShelf();await render();ctx.say('文稿位置已更新')}catch(e){ctx.error(e)}
}
async function trashDoc(id:string){
  try{await ctx.api('shelf-trash',{kind:'doc',id});await ctx.refreshShelf();await ctx.refreshDocs();await render();ctx.say('已移入回收站')}catch(e){ctx.error(e)}
}
async function restoreDoc(id:string){
  try{await ctx.api('shelf-restore',{kind:'doc',id});await ctx.refreshShelf();await ctx.refreshDocs();await render();ctx.say('已恢复文稿')}catch(e){ctx.error(e)}
}

function renderBooks(parent:HTMLElement){
  const sec=div('home-section',parent);const h=document.createElement('h2');h.textContent='书籍项目';sec.append(h)
  const grid=div('home-books-grid',parent)
  if(!books.length){const e=div('rp-empty',grid);e.textContent='暂无书籍项目。用主页 Ribbon「新建书籍」开始。'}
  for(const b of books){
    const card=div('home-book-card'+(b.id===activeBookId?' home-book-active':''),grid);card.setAttribute('role','button');card.tabIndex=0
    const t=div('home-book-title',card);t.textContent=b.title
    const m=div('home-book-meta',card);m.textContent=(b.author?b.author+' · ':'')+b.chapters+' 个条目'
    const open=()=>{activeBookId=b.id;void ctx.openBook(b.id).then(()=>ctx.setMode('arrange'))}
    card.onclick=open;card.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open()}}
  }
}

type FolderNode={name:string,path:string,count:number,docs:DocRow[],children:Map<string,FolderNode>}
function folderNode(name:string,path:string):FolderNode{return {name,path,count:0,docs:[],children:new Map()}}
function renderFolderTree(parent:HTMLElement){
  const side=document.createElement('aside');side.className='home-folder-panel';side.setAttribute('aria-label','本地文档文件夹树');parent.append(side)
  const head=div('home-folder-head',side);head.innerHTML=icon('folder',16)
  const title=document.createElement('strong');title.textContent='本地文档';head.append(title)
  const count=document.createElement('span');count.textContent=String(ctx.docs().length);head.append(count)
  const tree=div('home-folder-tree',side)
  const all=btn('全部文稿',()=>{folderFilter='';view='docs';void render()},'home-folder-row',tree);all.setAttribute('aria-pressed',String(!folderFilter&&view==='docs'))
  const root=folderNode('','')
  for(const d of ctx.docs()){
    const raw=ctx.shelf().folders['doc:'+d.id]||''
    if(!raw)continue
    let node=root
    for(const part of raw.split(/[\\/]/).map(s=>s.trim()).filter(Boolean)){
      const path=node.path?node.path+'/'+part:part
      if(!node.children.has(part))node.children.set(part,folderNode(part,path))
      node=node.children.get(part)!;node.count++
    }
    node.docs.push(d)
  }
  for(const node of root.children.values())renderFolderNode(tree,node,0)
  const unfiled=ctx.docs().filter(d=>!ctx.shelf().folders['doc:'+d.id]).length
  const meta=div('home-folder-meta',side);meta.textContent='未归类 '+unfiled+' 篇 · 文件夹 '+root.children.size+' 个'
}

function renderFolderNode(parent:HTMLElement,node:FolderNode,depth:number){
  const wrap=div('home-folder-node',parent)
  const row=btn(node.name,()=>{folderFilter=node.path;view='docs';void render()},'home-folder-row',wrap)
  row.style.paddingLeft=(8+depth*16)+'px';row.setAttribute('aria-pressed',String(folderFilter===node.path));row.title='筛选文件夹：'+node.path
  const count=document.createElement('span');count.textContent=String(node.count);row.append(count)
  for(const d of node.docs.slice(0,5)){
    const doc=btn(d.title||'未命名文稿',()=>void openDoc(d.id),'home-folder-doc',wrap);doc.style.paddingLeft=(24+depth*16)+'px';doc.title='打开：'+d.title
  }
  for(const child of node.children.values())renderFolderNode(wrap,child,depth+1)
}

async function runSearch(q:string,box:HTMLElement){
  box.replaceChildren();if(!q)return
  try{
    const hits:{id:string,title:string,snippet?:string}[]=await ctx.api('search',{q})
    if(!hits.length){const e=div('rp-empty',box);e.textContent='无结果：「'+q+'」';return}
    const sec=div('home-section',box);const h=document.createElement('h2');h.textContent='搜索结果（'+hits.length+'）';sec.append(h)
    for(const hit of hits.slice(0,20)){
      const row=div('home-search-hit',box);row.setAttribute('role','button');row.tabIndex=0
      const t=div('home-row-title',row);t.textContent=hit.title
      const m=div('home-row-meta',row);m.textContent=String(hit.snippet||'').replace(/\s+/g,' ').slice(0,90)
      const open=()=>void openDoc(hit.id);row.onclick=open;row.onkeydown=e=>{if(e.key==='Enter')open()}
    }
  }catch(e){ctx.error(e)}
}

export function activeBook(){return activeBookId}
export function setActiveBook(id:string){activeBookId=id}
