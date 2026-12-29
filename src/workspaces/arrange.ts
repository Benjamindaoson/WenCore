// 编排空间 =「文档领域的剪映」：左章节树 + 主区内容故事板卡片栈。
// 视觉权威 WenCore-Windows-UI-v1/04-编排.png。全部操作经 WenEditor（单一权威），
// 一次拖拽/拆分/拼接 = 一个独立撤销步（适配器内 closeHistory），正文与故事板双向联动。
// 拖拽用原生 HTML5 + 专用 MIME（与既有章节轨道/素材拖拽同一已验证路径，CDP 真实鼠标可驱动）。
import {icon,hydrateIcons} from '../ui/icons'
import {div,btn,blockLabel,blockKind,KIND_LABEL,KIND_CHIP,type Ctx,type Chapter} from './types'

const SB_MIME='application/x-wen-block'
let ctx:Ctx
let openChapter=-1
let activeBlock=-1
let boardView:'cards'|'list'='cards'
/** 故事板作用的章节序号（顶层 h1 划分）；-1 = 显式全文，-2 = 尚未初始化。 */
let scope=-2
type CrossUndo={targetId:string,afterRev:number,before:{title:string,notes:string,body:unknown,sources:unknown[],loss:string,reading?:unknown}}
let crossUndo:CrossUndo|null=null

export function init(c:Ctx){
  ctx=c
  c.onRefresh(()=>{if(c.mode()==='arrange')render()})
}

/** 当前作用范围内的顶层块区间（WenDoc 块下标）。 */
function range():{from:number,to:number}{
  const cs=ctx.chapters()
  if(scope>=0&&scope<cs.length)return {from:cs[scope].block,to:cs[scope].endBlock}
  return {from:0,to:ctx.editor.getBlocks().length}
}
type Block={block:number}
function blocks():Block[]{
  const {from,to}=range()
  return ctx.editor.getBlocks(from,to)
}

export function render(){
  const cs=ctx.chapters()
  if(scope>=cs.length)scope=cs.length-1
  if(scope===-2)scope=cs.length?Math.max(0,ctx.activeChapter()):-1
  renderTree(cs)
  renderBoard(cs)
  renderOutline()
}

/** 右侧文档结构由同一 WenDoc 标题树填充；计数是各标题真实管辖的顶层块数。 */
function renderOutline(){
  const box=document.getElementById('arrange-outline-list')
  if(!box)return
  box.replaceChildren()
  const heads=ctx.editor.getHeadings()
  const total=ctx.editor.getBlocks().length
  if(!heads.length){
    const e=div('rp-empty',box as HTMLElement);e.textContent=total?'全文 '+total+' 个内容块（暂无标题）':'暂无文档结构'
    return
  }
  heads.forEach((h,i)=>{
    let end=total
    for(let j=i+1;j<heads.length;j++)if(heads[j].level<=h.level){end=heads[j].block;break}
    const row=btn('',()=>{
      const cs=ctx.chapters(),chapter=cs.findIndex(c=>h.block>=c.block&&h.block<c.endBlock)
      scope=chapter
      const base=chapter>=0?cs[chapter].block:0
      activeBlock=Math.max(0,h.block-base)
      render()
    },'',box as HTMLElement)
    row.style.paddingLeft=(8+Math.max(0,h.level-1)*12)+'px'
    row.title='定位到 '+h.label
    const no=document.createElement('span');no.className='ao-no';no.textContent=String(i+1)
    const label=document.createElement('span');label.textContent=h.label||'无标题'
    const n=document.createElement('span');n.className='ao-n';n.textContent=Math.max(0,end-h.block)+' 块'
    row.append(no,label,n)
  })
}

function renderTree(cs:Chapter[]){
  const box=ctx.el('arrange-tree') as unknown as HTMLElement
  box.replaceChildren()
  if(!cs.length){
    const e=div('rp-empty',box);e.textContent='暂无章节（H1）。在写作空间用工具栏 H1 划分章节后，可在此拖拽编排。'
    const all=btn('全文故事板',()=>{scope=-1;openChapter=-1;render()},'at-chapter',box)
    all.classList.toggle('at-active',scope===-1)
    return
  }
  const all=btn('全文故事板',()=>{scope=-1;openChapter=-1;render()},'at-chapter',box)
  all.classList.toggle('at-active',scope===-1)
  cs.forEach((c,i)=>{
    const row=btn('',()=>{scope=i;openChapter=openChapter===i?-1:i;render()},'at-chapter',box)
    row.classList.toggle('at-active',scope===i)
    row.classList.toggle('at-open',openChapter===i)
    const caret=document.createElement('span');caret.className='at-caret';caret.innerHTML=icon('chevron',13);row.append(caret)
    const label=document.createElement('span');label.textContent=(i+1)+' · '+(c.label||'无标题');label.style.cssText='flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';row.append(label)
    row.title='展开内容块：'+c.label
    row.draggable=true
    row.ondragstart=e=>{e.dataTransfer?.setData('application/x-wen-chapter',String(i));if(e.dataTransfer)e.dataTransfer.effectAllowed='move';row.classList.add('dragging')}
    row.ondragend=()=>row.classList.remove('dragging')
    row.ondragover=e=>{if(e.dataTransfer?.types.includes('application/x-wen-chapter')){e.preventDefault();e.dataTransfer.dropEffect='move';row.classList.add('chip-over')}}
    row.ondragleave=()=>row.classList.remove('chip-over')
    row.ondrop=e=>{
      row.classList.remove('chip-over')
      const raw=e.dataTransfer?.getData('application/x-wen-chapter')
      if(raw==null||raw==='')return
      e.preventDefault();e.stopPropagation()
      crossUndo=null
      ctx.editor.moveChapter(Number(raw),i)
      scope=i
      ctx.say('已重排章节「'+c.label+'」')
      render()
    }
    if(openChapter===i){
      const sub=div('at-blocks',box)
      const bs=ctx.editor.getBlocks(c.block,c.endBlock)
      bs.forEach((b,k)=>{
        const dom=blockDOM(b.block)
        const item=btn(KIND_LABEL[blockKind(dom)]+' · '+blockLabel(dom),()=>{scope=i;activeBlock=k;render();ctx.editor.scrollToBlock(b.block)},'at-block',sub)
        item.classList.toggle('at-active',scope===i&&activeBlock===k)
      })
      if(!bs.length){const e=div('rp-empty',sub);e.textContent='（本章暂无内容块）'}
    }
  })
  hydrateIcons(box)
}

/** WenDoc 块 → 与写作/阅读相同的净化 + KaTeX 只读预览（不改编辑器）。 */
function blockDOM(block:number):HTMLElement{
  const host=ctx.safeFragment(ctx.editor.blockHtml(block))
  return (host.firstElementChild as HTMLElement)||host
}

function spacedLabel(value:string){
  return value.replace(/([\u3400-\u9fff])([A-Za-z0-9])/g,'$1 $2').replace(/([A-Za-z0-9])([\u3400-\u9fff])/g,'$1 $2')
}

/** 标题不读取 KaTeX/MathML 文本；公式由媒体区单独渲染，避免原文/占位/渲染三重拼接。 */
function cardLabel(dom:HTMLElement,kind:string){
  if(kind!=='math')return spacedLabel(blockLabel(dom))
  const plain=dom.cloneNode(true) as HTMLElement
  plain.querySelectorAll('[data-latex]').forEach(el=>el.remove())
  return spacedLabel((plain.textContent||'').replace(/\s+/g,' ').trim()||'公式')
}

function renderBoard(cs:Chapter[]){
  const box=ctx.el('arrange-view') as unknown as HTMLElement
  box.replaceChildren()
  const head=div('arrange-head',box)
  const title=div('arrange-title',head)
  title.textContent=scope>=0&&cs[scope]?cs[scope].label:'全文故事板'
  const views=div('arrange-view-modes',head);views.setAttribute('role','group');views.setAttribute('aria-label','故事板视图')
  const list=btn('列表',()=>{boardView='list';render()},'',views);list.id='arrange-board-list';list.setAttribute('aria-pressed',String(boardView==='list'))
  const cards=btn('卡片',()=>{boardView='cards';render()},'',views);cards.id='arrange-board-cards';cards.setAttribute('aria-pressed',String(boardView==='cards'))
  const undo=btn('撤销',()=>void undoLast());undo.id='arrange-undo';undo.title='撤销上一步；跨文档移动同时恢复目标文稿';head.append(undo)
  const cross=btn('跨文档移动',()=>void moveActiveCrossDoc());cross.id='arrange-move-cross';head.append(cross)
  const preview=btn('正文预览',()=>ctx.setMode('write'));preview.id='arrange-preview-btn';preview.innerHTML=icon('eye',15)+'<span>正文预览</span>';head.append(preview)
  const splitAll=btn('按标题拆分',()=>void splitByHeadings());splitAll.id='arrange-split-all';splitAll.title='把本章按 H2/H3 拆成独立内容块卡片';head.append(splitAll)

  const bs=blocks()
  const board=div('')
  board.id='storyboard'
  board.dataset.view=boardView
  board.setAttribute('aria-label','本节故事板：内容块拆分与重排')
  box.append(board)
  if(!bs.length){
    const e=div('rp-empty',board);e.textContent='本章暂无内容块。回到写作空间添加正文，或从素材空间加入片段。'
    renderChips(bs)
    return
  }
  bs.forEach((b,i)=>{
    board.append(dropLine(i))
    board.append(card(b,i))
  })
  board.append(dropLine(bs.length))
  // 拖到故事板空白 = 移到末尾
  board.ondragover=e=>{if(e.dataTransfer?.types.includes(SB_MIME)){e.preventDefault();e.dataTransfer.dropEffect='move'}}
  board.ondrop=e=>{
    if(e.target!==board)return
    const raw=e.dataTransfer?.getData(SB_MIME)
    if(raw==null||raw==='')return
    e.preventDefault()
    moveBlock(Number(raw),bs.length)
  }
  renderChips(bs)
  hydrateIcons(box)
}

function dropLine(index:number){
  const line=div('sb-drop-slot')
  line.dataset.index=String(index)
  line.ondragover=e=>{
    if(!e.dataTransfer?.types.includes(SB_MIME))return
    e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect='move'
    line.classList.add('sb-drop-on')
    if(!line.firstElementChild){const l=document.createElement('div');l.className='sb-drop-line';line.append(l)}
  }
  line.ondragleave=()=>{line.classList.remove('sb-drop-on');line.replaceChildren()}
  line.ondrop=e=>{
    const raw=e.dataTransfer?.getData(SB_MIME)
    line.classList.remove('sb-drop-on');line.replaceChildren()
    if(raw==null||raw==='')return
    e.preventDefault();e.stopPropagation()
    moveBlock(Number(raw),index)
  }
  return line
}

function card(b:Block,i:number){
  const dom=blockDOM(b.block)
  const kind=blockKind(dom)
  const c=div('sb-card')
  c.dataset.index=String(i);c.dataset.view=boardView;c.dataset.kind=kind;c.draggable=true
  c.classList.toggle('sb-active',activeBlock===i)
  const grip=document.createElement('span');grip.className='sb-grip';grip.innerHTML=icon('grip',16);c.append(grip)
  const body=div('sb-body',c)
  const head=div('sb-head',body)
  const chip=document.createElement('span');chip.className='chip '+KIND_CHIP[kind];chip.textContent=KIND_LABEL[kind];chip.style.cssText='font-size:11px;padding:2px 8px'
  head.append(chip)
  const t=div('sb-title',head);t.textContent=cardLabel(dom,kind)
  const text=div('sb-text',body)
  if(kind==='math'||kind==='code'||kind==='table'||kind==='figure'){
    const media=div('sb-media',body);media.append(dom.cloneNode(true))
    // 公式、代码、表格与图形只在媒体区出现一次，不再生成重复的纯文本摘要。
    text.textContent=''
    text.hidden=true
  }else{
    text.textContent=(dom.textContent||'').replace(/\s+/g,' ').trim()
  }
  const acts=div('sb-actions',body)
  const up=btn('上移',()=>{activeBlock=i;moveActive(-1)},'',acts);up.disabled=i===0;up.setAttribute('aria-label','上移第 '+(i+1)+' 块')
  const down=btn('下移',()=>{activeBlock=i;moveActive(1)},'',acts);down.disabled=i===blocks().length-1;down.setAttribute('aria-label','下移第 '+(i+1)+' 块')
  btn('查看原稿',()=>{activeBlock=i;ctx.editor.scrollToBlock(b.block);ctx.setMode('write')},'',acts)
  btn('移动',()=>{activeBlock=i;void moveActiveCrossDoc()},'',acts).title='移动到其他已保存文稿'
  btn('拆分',()=>void splitBlock(b),'',acts).title='在此块内按段落/句子拆成多张卡片'
  if(i>0)btn('与上一块拼接',()=>mergeBlock(i),'',acts).title='把本块内容并入上一块（可撤销）'
  btn('复制为素材',()=>void clipBlock(dom),'',acts)
  btn('删除',()=>removeBlock(b,i),'',acts)
  c.onclick=e=>{if((e.target as HTMLElement).closest('button'))return;activeBlock=i;render()}
  c.ondragstart=e=>{e.dataTransfer?.setData(SB_MIME,String(i));if(e.dataTransfer){e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',blockLabel(dom))}c.classList.add('dragging')}
  c.ondragend=()=>c.classList.remove('dragging')
  c.ondragover=e=>{if(e.dataTransfer?.types.includes(SB_MIME)){e.preventDefault();e.dataTransfer.dropEffect='move';c.classList.add('sb-over')}}
  c.ondragleave=()=>c.classList.remove('sb-over')
  c.ondrop=e=>{
    c.classList.remove('sb-over')
    const raw=e.dataTransfer?.getData(SB_MIME)
    if(raw==null||raw==='')return
    e.preventDefault();e.stopPropagation()
    // 落在卡片上半 = 插到其前，下半 = 插到其后（真实剪映式落点语义）
    const rect=c.getBoundingClientRect()
    const after=e.clientY>rect.top+rect.height/2
    moveBlock(Number(raw),i+(after?1:0))
  }
  if(boardView==='list'){
    c.style.cssText='display:grid;grid-template-columns:22px minmax(0,1fr);padding:8px 12px;gap:8px;align-items:center'
    body.style.cssText='display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:center'
    head.style.marginBottom='0';text.style.display='none';acts.style.marginTop='0';acts.style.flexWrap='wrap'
    c.querySelectorAll<HTMLElement>('.sb-media').forEach(m=>m.style.display='none')
  }
  return c
}

function renderChips(bs:Block[]){
  // 底部四色统计 chip（对齐效果图「本节故事板」）
  let bar=document.getElementById('sb-summary')
  if(!bar){bar=div('sb-summary');bar.id='sb-summary';ctx.el('arrange-view').append(bar)}
  bar.replaceChildren()
  const counts:Record<string,number>={}
  for(const b of bs){const k=blockKind(blockDOM(b.block));counts[k]=(counts[k]||0)+1}
  for(const k of ['heading','math','code','table','figure','text']){
    if(!counts[k])continue
    const chip=document.createElement('span');chip.className='chip '+KIND_CHIP[k];chip.textContent=KIND_LABEL[k]+' '+counts[k];bar.append(chip)
  }
}

/** 一次移动 = 一个独立撤销步（适配器 moveBlock 内 closeHistory）。
 * from/to 为作用范围内卡片序号，换算为 WenDoc 全局块下标。 */
function moveBlock(from:number,to:number){
  const bs=blocks()
  if(!Number.isInteger(from)||from<0||from>=bs.length)return
  if(to===from||to===from+1)return
  const {from:base}=range()
  const label=blockLabel(blockDOM(bs[from].block))
  crossUndo=null
  // 删除源块后目标下标平移：to>from 时目标减一（与 PM 版同一语义）。
  ctx.editor.moveBlock(base+from,to>from?base+to-1:base+to)
  activeBlock=to>from?to-1:to
  // H1 是章节边界；跨越边界后留在原章节会误隐藏刚移动的块，自动切到全文并保持选中。
  if(scope>=0&&(from===0||to===0))scope=-1
  ctx.say('已重排内容块「'+label+'」')
  render()
}

/** 拆分：块内多子块/代码按行/文本按字，交互询问后经适配器（一次撤销步）。 */
async function splitBlock(b:Block){
  crossUndo=null
  const meta=ctx.editor.blockMeta(b.block)
  if(meta.childCount>1&&meta.type!=='code_block'){
    ctx.editor.splitBlock(b.block)
    ctx.say('已拆分为 '+meta.childCount+' 个内容块')
    render();return
  }
  if(meta.type==='code_block'){
    const lines=meta.text.split('\n')
    if(lines.length<2){ctx.say('该代码块只有一行，无需拆分');return}
    const cut=await ctx.ask('在第几行后拆分？（1–'+(lines.length-1)+'）',String(Math.floor(lines.length/2)))
    if(cut===null)return
    const k=Number(cut)
    if(!Number.isInteger(k)||k<1||k>=lines.length)throw Error('行号无效')
    ctx.editor.splitBlock(b.block,k)
    ctx.say('代码块已拆分为 2 块');render();return
  }
  const text=meta.text
  if(text.length<2){ctx.say('该块内容过短，无法拆分');return}
  const cut=await ctx.ask('在第几个字后拆分？（1–'+(text.length-1)+'）',String(Math.floor(text.length/2)))
  if(cut===null)return
  const k=Number(cut)
  if(!Number.isInteger(k)||k<1||k>=text.length)throw Error('位置无效')
  ctx.editor.splitBlock(b.block,k)
  ctx.say('已拆分为 2 个内容块');render()
}

/** 拼接：把本块内容并入上一块（适配器单事务，异类型降级 layout 容器）。 */
function mergeBlock(i:number){
  const bs=blocks()
  if(i<1||i>=bs.length)return
  crossUndo=null
  ctx.editor.mergeBlocks(bs[i-1].block,bs[i].block)
  activeBlock=i-1
  ctx.say('已拼接 2 个内容块')
  render()
}

function removeBlock(b:Block,i:number){
  crossUndo=null
  ctx.editor.deleteBlock(b.block)
  activeBlock=Math.max(0,i-1)
  ctx.say('已删除内容块（可撤销）')
  render()
}

async function clipBlock(dom:HTMLElement){
  try{
    const html=dom.outerHTML,text=dom.textContent||''
    await ctx.api('material-add',{title:blockLabel(dom).slice(0,60)||'编排片段',source:{platform:'manual',url:'',at:new Date().toISOString()},html,text,tags:['编排']})
    await ctx.refreshMaterials()
    ctx.say('已复制为素材')
  }catch(e){ctx.error(e)}
}

async function splitByHeadings(){
  const bs=blocks()
  const idx=bs.filter(b=>{const m=ctx.editor.blockMeta(b.block);return m.type==='heading'&&Number(m.level)>1})
  if(!idx.length){ctx.say('本章没有 H2/H3 小节标题可拆分');return}
  ctx.say('本章已按 '+idx.length+' 个小节标题划分为内容块')
  openChapter=scope
  render()
}

export function setScope(i:number){scope=i;render()}
export function currentScope(){return scope}

function selectedBlock():Block|null{
  const bs=blocks()
  if(!bs.length){ctx.say('当前范围没有可操作的内容块');return null}
  if(activeBlock<0||activeBlock>=bs.length)activeBlock=0
  return bs[activeBlock]
}

export function activeBlockGlobal():number|null{return selectedBlock()?.block??null}

/** Ribbon 与卡片共用一个移动实现；一次上下移动只产生一个编辑器撤销步。 */
export function moveActive(delta:number){
  const b=selectedBlock();if(!b)return
  const bs=blocks(),from=bs.findIndex(x=>x.block===b.block)
  if(delta<0){if(from<=0){ctx.say('已经是第一块');return}moveBlock(from,from-1)}
  else{if(from<0||from>=bs.length-1){ctx.say('已经是最后一块');return}moveBlock(from,from+2)}
}

export async function splitActive(){const b=selectedBlock();if(b)await splitBlock(b)}
export function mergeActive(){
  const b=selectedBlock();if(!b)return
  const i=blocks().findIndex(x=>x.block===b.block)
  if(i<1){ctx.say('第一块之前没有可拼接内容');return}
  mergeBlock(i)
}
export async function clipActive(){const b=selectedBlock();if(b)await clipBlock(blockDOM(b.block))}

/** 跨文档移动：目标文稿经 /save 生成新版本，当前文稿删除只产生一个编辑器撤销步。 */
export async function moveActiveCrossDoc(){
  const b=selectedBlock();if(!b)return
  const docs=ctx.docs().filter(d=>d.id!==ctx.docId())
  if(!docs.length){ctx.say('没有其他已保存文稿可作为移动目标');return}
  const dom=blockDOM(b.block),label=blockLabel(dom)
  const answer=await ctx.ask('把「'+label+'」移动到哪个文稿？输入编号：\n'+docs.map((d,i)=>(i+1)+' '+d.title).join('\n'),'1')
  if(answer===null)return
  const target=docs[Number(answer)-1]
  if(!target){ctx.say('目标编号无效');return}
  try{
    const d=await ctx.api('get',{id:target.id})
    const before={title:d.title,notes:d.notes||'',body:d.body,sources:d.sources||[],loss:d.loss||'',reading:d.reading}
    const body=ctx.editor.appendHtml(d.body,dom.outerHTML)
    const r=await ctx.api('save',{format:1,id:target.id,rev:d.head||d.rev,title:d.title,notes:d.notes||'',body,sources:d.sources||[],loss:d.loss||'',reading:d.reading})
    crossUndo={targetId:target.id,afterRev:r.rev,before}
    const i=blocks().findIndex(x=>x.block===b.block)
    ctx.editor.deleteBlock(b.block)
    activeBlock=Math.max(0,i-1)
    await ctx.refreshDocs()
    ctx.say('已跨文档移动「'+label+'」到「'+target.title+'」（可一次撤销）')
    render()
  }catch(e){ctx.error(e)}
}

/** 模块内撤销也覆盖跨文档移动：目标恢复为移动前正文，源文稿恢复被删除块。 */
async function undoLast(){
  if(crossUndo){
    const record=crossUndo
    try{
      const d=await ctx.api('get',{id:record.targetId})
      if(Number(d.head||d.rev)!==record.afterRev)throw Error('目标文稿已有新版本，请先处理版本冲突')
      await ctx.api('save',{format:1,id:record.targetId,rev:d.head||d.rev,...record.before})
      ctx.editor.undo()
      crossUndo=null
      await ctx.refreshDocs();render()
      ctx.say('已撤销跨文档移动，源文稿与目标文稿均已恢复')
    }catch(e){ctx.error(e)}
    return
  }
  if(ctx.editor.undo())ctx.say('已撤销上一步编排操作')
  else ctx.say('没有可撤销的编排操作')
  render()
}

export async function undoActive(){await undoLast()}
