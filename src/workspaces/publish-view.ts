// 出版空间：真实整书双页预览（Paged.js 分页，非截图/非静态假页）+ 导出抽屉。
// 视觉权威 ref-5046371c。预览与导出共享同一装配结果（/book-assemble）与同一出版适配器
// （renderPublication），因此「所见」与「所得」一致；格式差异由适配器 losses 真实给出。
import {icon,hydrateIcons} from '../ui/icons'
import {publish,previewPaged,renderPublication} from '../publish'
import {strFromU8} from 'fflate'
import {div,btn,type Ctx} from './types'

let ctx:Ctx
let fmt='PDF'
let pages:HTMLElement[]=[]
let spread=0
let busy=false
let lastTitle=''
let rebuildQueued=false
let filenameDirty=false
let headerText='{title}'
let footerText='{page} / {pages}'
let headerEnabled=true
let footerEnabled=true

const FORMATS=[
  {id:'PDF',label:'PDF',icon:'file',hint:'打印级排版，分页与页码由 Paged.js 计算'},
  {id:'DOCX',label:'Word',icon:'file',hint:'原生样式/表格/公式（OMML），可在 Word/WPS 继续编辑'},
  {id:'EPUB',label:'EPUB',icon:'book',hint:'流式电子书，字体与分页由阅读器决定'},
  {id:'HTML',label:'HTML',icon:'code',hint:'单文件网页，保留结构与内联样式'},
  {id:'Markdown',label:'MD',icon:'pen',hint:'纯文本标记，公式转 $…$，复杂样式降级'},
]

export function init(c:Ctx){
  ctx=c
  const box=c.el('pub-formats') as unknown as HTMLElement
  for(const f of FORMATS){
    const b=document.createElement('button');b.type='button';b.className='pub-fmt';b.dataset.fmt=f.id
    b.setAttribute('aria-pressed',String(f.id===fmt));b.title=f.hint
    b.innerHTML=icon(f.icon,20)+'<span>'+f.label+'</span>'
    b.onclick=()=>{fmt=f.id;syncFormats();void lint();syncExportLabel()}
    box.append(b)
  }
  c.el('pub-scope').onchange=()=>void build()
  c.el('pub-paper').onchange=()=>void build()
  c.el('pub-orient').onchange=()=>void build()
  c.el('pub-margin').onchange=()=>void build()
  c.el('pub-bookmarks').onchange=()=>void build()
  c.el('pub-cover').onchange=()=>void build()
  c.el('pub-toc').onchange=()=>void build()
  c.el('pub-filename').oninput=()=>{filenameDirty=true}
  c.el('pub-export').onclick=()=>void doExport()
  c.el('pub-export-doc').onclick=()=>{
    const f=c.el('pub-format-compat').value
    void publish(f,c.docTitle(),c.editor.dom,fileBase()).catch(c.error)
  }
  c.el('pub-prev-sb').onclick=()=>previousSpread()
  c.el('pub-next-sb').onclick=()=>nextSpread()
  c.onRefresh(()=>{if(c.mode()==='publish')void lint()})
  hydrateIcons(box)
  syncFormats()
}

function syncFormats(){
  document.querySelectorAll('#pub-formats .pub-fmt').forEach(b=>b.setAttribute('aria-pressed',String((b as HTMLElement).dataset.fmt===fmt)))
}
function syncExportLabel(){
  const b=ctx.el('pub-export') as unknown as HTMLElement
  b.innerHTML=icon('export',16)+'<span>导出 '+(FORMATS.find(f=>f.id===fmt)?.label||fmt)+'</span>'
}

export async function enter(){
  syncFormats();syncExportLabel()
  await build()
}

/** 装配预览源：全书（/book-assemble）或当前文稿；包含封面/目录开关真实生效。 */
async function source():Promise<{main:HTMLElement,title:string,warnings:string[]}>{
  const scope=ctx.el('pub-scope').value
  if(scope==='book'&&ctx.book()){
    const r=await ctx.assembleBook()
    const main=r.main
    // 装配结构权威（storage/books.mjs assembleBook）：
    // [封面段落] → h1 书名 → [作者段] → [h1 前言 + 段落…] → [h1 目录 + ordered_list] → hr → 篇/章…
    if(!ctx.el('pub-cover').checked){
      const first=main.firstElementChild
      if(first&&first.localName==='p'&&first.querySelector('img[alt="封面"]'))first.remove()
    }
    if(!ctx.el('pub-toc').checked){
      const toc=Array.from(main.querySelectorAll('h1')).find(h=>(h.textContent||'').trim()==='目录')
      if(toc){
        const next=toc.nextElementSibling
        if(next&&next.localName==='ol')next.remove()
        toc.remove()
      }
    }
    // 装配正文章节从 hr 后开始；保留为导出锚，默认预览可直接跳到真实章节而非前言/目录。
    const chapter=main.querySelector('hr')?.nextElementSibling
    if(chapter instanceof HTMLElement)chapter.setAttribute('data-wc-id','wc-body-start')
    return {main:stripReviewStyles(main),title:r.title,warnings:r.warnings}
  }
  const main=stripReviewStyles(ctx.serializeDoc())
  return {main,title:ctx.docTitle()||'未命名文稿',warnings:[]}
}

/** 出版只保留正文语义，不带阅读高亮、批注视图或审阅背景进入任何导出格式。 */
function stripReviewStyles(main:HTMLElement){
  main.querySelectorAll('mark,[data-wc-annotation],[data-annotation],.wc-annotation,.wc-comment,.wc-review').forEach(el=>{
    const parent=el.parentNode
    if(!parent)return
    while(el.firstChild)parent.insertBefore(el.firstChild,el)
    el.remove()
  })
  main.querySelectorAll<HTMLElement>('span[style]').forEach(el=>{
    el.style.removeProperty('background');el.style.removeProperty('background-color')
    if(!el.getAttribute('style'))el.removeAttribute('style')
  })
  return main
}

async function build(){
  if(busy){rebuildQueued=true;return}
  busy=true
  const view=ctx.el('publish-view') as unknown as HTMLElement
  view.replaceChildren()
  const loading=div('pub-loading',view);loading.textContent='正在分页排版…'
  try{
    const {main,title,warnings}=await source()
    lastTitle=title
    syncFilename(title)
    const host=document.createElement('div')
    host.append(main)
    const html=pagedHtml(title,host)
    const render=document.createElement('div')
    render.className='pub-paged-host'
    view.replaceChildren()
    view.append(render)
    await previewPaged(html,render)
    // Paged.js 产出 .pagedjs_page；两两成对为双页展开（真实分页，非静态图）。
    pages=Array.from(render.querySelectorAll('.pagedjs_page')) as HTMLElement[]
    for(const page of pages){
      const content=page.querySelector('.pagedjs_page_content') as HTMLElement|null
      const rect=content?.getBoundingClientRect()
      page.dataset.wcContentWidth=String(rect?.width||0)
      page.dataset.wcContentHeight=String(rect?.height||0)
    }
    render.remove()
    if(!pages.length){
      const e=div('pub-loading',view);e.textContent='无可分页内容：请先写入正文或选择书籍。'
      spread=0;await lint();return
    }
    const bodyPage=firstBodyPage()
    spread=bodyPage>0?Math.floor(bodyPage/2):0
    paint()
    await lint(warnings)
  }catch(e){
    view.replaceChildren()
    const err=div('pub-loading',view)
    err.textContent='分页预览失败：'+String(e instanceof Error?e.message:e)
    ctx.error(e)
  }finally{
    busy=false
    document.querySelectorAll('style[data-pagedjs-inserted-styles]').forEach(s=>s.remove())
    if(rebuildQueued){rebuildQueued=false;await build()}
  }
}

function fileBase(){
  const input=ctx.el('pub-filename').value.trim()
  return (input.replace(/\.[a-z0-9]{1,8}$/i,'')||lastTitle||ctx.docTitle()||'文枢文档').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,100)
}
function syncFilename(title:string){
  const input=ctx.el('pub-filename')
  if(!filenameDirty||!input.value.trim())input.value=(title||ctx.docTitle()||'文枢文档').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,100)
}
function pageSpec(){
  const paper=ctx.el('pub-paper').value
  let w=paper.startsWith('B5')?176:paper.startsWith('Letter')?216:210
  let h=paper.startsWith('B5')?250:paper.startsWith('Letter')?279:297
  const orientation=ctx.el('pub-orient').value==='landscape'?'landscape':'portrait'
  if(orientation==='landscape')[w,h]=[h,w]
  const margin=ctx.el('pub-margin').value
  const margins=margin==='narrow'?[12.7,12.7,12.7,12.7]:margin==='wide'?[25.4,22,25.4,22]:[20,18,20,18]
  return {paper,w,h,orientation,margin,margins}
}

function runningText(template:string,page:HTMLElement,index:number,total:number,all:HTMLElement[]){
  return template.split('{title}').join(lastTitle).split('{chapter}').join(chapterAt(page,index,all)).split('{page}').join(String(index+1)).split('{pages}').join(String(total)).trim()
}
function pageHeader(page:HTMLElement,index:number,total:number,all:HTMLElement[]=pages){return headerEnabled?runningText(headerText||'{title}',page,index,total,all):''}
function pageFooter(page:HTMLElement,index:number,total:number,all:HTMLElement[]=pages){return footerEnabled?runningText(footerText||'{page} / {pages}',page,index,total,all):''}

/** 打印页与屏幕共用逐页模板；清空 Paged 默认 margin boxes，避免两套页眉页脚并存。 */
function preparePrintPages(input:HTMLElement[]){
  input.forEach((page,index)=>{
    page.querySelectorAll('.pagedjs_margin-content').forEach(el=>{el.textContent=''})
    page.querySelectorAll('.wc-print-running').forEach(el=>el.remove())
    const header=pageHeader(page,index,input.length,input),footer=pageFooter(page,index,input.length,input)
    if(header){
      const el=document.createElement('div');el.className='wc-print-running wc-print-header';el.textContent=header
      el.style.cssText='position:absolute;top:3mm;left:12mm;right:12mm;text-align:center;font:9pt "Microsoft YaHei",sans-serif;color:#666'
      page.append(el)
    }
    if(footer){
      const el=document.createElement('div');el.className='wc-print-running wc-print-footer';el.textContent=footer
      el.style.cssText='position:absolute;bottom:3mm;left:12mm;right:12mm;text-align:center;font:9pt "Microsoft YaHei",sans-serif;color:#666'
      page.append(el)
    }
  })
}
/** 预览、PDF 打印共用同一 @page；纸张/方向/页边距不是只改标签。 */
function pagedHtml(title:string,host:HTMLElement){
  host.dataset.wcToc=ctx.el('pub-toc').checked?'1':'0'
  host.dataset.wcBookmarks=ctx.el('pub-bookmarks').checked?'1':'0'
  const {w,h,margins}=pageSpec()
  const {bytes}=renderPublication('pdf-paged',title,host)
  return strFromU8(bytes).replace('@page{size:A4;margin:20mm 18mm;','@page{size:'+w+'mm '+h+'mm;margin:'+margins.map(n=>n+'mm').join(' ')+';')
}
function firstBodyPage(){
  const marked=pages.findIndex(p=>p.querySelector('#wc-body-start'))
  if(marked>=0)return marked
  return pages.findIndex(p=>Boolean(p.querySelector('.wc-body')&&(p.querySelector('.wc-body')?.textContent||'').trim()))
}
function jumpTo(kind:'body'|'toc'){
  const index=kind==='body'?firstBodyPage():pages.findIndex(p=>p.querySelector('.wc-toc'))
  if(index<0){ctx.say(kind==='toc'?'当前预览没有目录':'当前预览没有正文');return}
  spread=Math.floor(index/2);paint()
}
function previousSpread(){if(spread>0){spread--;paint()}}
function nextSpread(){if((spread+1)*2<pages.length){spread++;paint()}}

function paint(){
  const view=ctx.el('publish-view') as unknown as HTMLElement
  view.replaceChildren()
  const spreadBox=div('pub-spread',view)
  const tools=div('pub-preview-modes',view)
  tools.style.cssText='display:flex;align-items:center;justify-content:center;gap:8px;margin:0 0 16px;order:-1'
  const body=btn('正文',()=>jumpTo('body'),'',tools);body.id='pub-view-body'
  const toc=btn('目录',()=>jumpTo('toc'),'',tools);toc.id='pub-view-toc'
  const spec=pageSpec()
  const setup=document.createElement('span');setup.id='pub-page-setup-summary'
  setup.textContent=(spec.orientation==='landscape'?'横向':'纵向')+' · '+spec.w+' × '+spec.h+' mm · '+({normal:'普通页边距',narrow:'窄页边距',wide:'宽页边距'} as Record<string,string>)[spec.margin]
  setup.style.cssText='font-size:12px;color:var(--fg-muted);margin-left:8px';tools.append(setup)
  const total=pages.length
  const left=spread*2,right=left+1
  body.setAttribute('aria-pressed',String(Boolean(pages[left]?.querySelector('.wc-body')||pages[right]?.querySelector('.wc-body'))))
  toc.setAttribute('aria-pressed',String(Boolean(pages[left]?.querySelector('.wc-toc')||pages[right]?.querySelector('.wc-toc'))))
  toc.disabled=!pages.some(p=>p.querySelector('.wc-toc'))
  for(const idx of [left,right]){
    if(idx>=total){
      const blank=div('pub-page pub-page-blank',spreadBox)
      blank.setAttribute('aria-hidden','true')
      continue
    }
    const page=div('pub-page',spreadBox)
    page.dataset.page=String(idx+1);page.dataset.orientation=spec.orientation;page.dataset.margin=spec.margin
    const width=spec.orientation==='landscape'?Math.round(430*spec.w/spec.h):430
    const height=spec.orientation==='landscape'?430:Math.round(430*spec.h/spec.w)
    page.style.width=width+'px';page.style.height=height+'px';page.style.minHeight=height+'px';page.style.padding='0'
    const running=div('pub-running',page)
    running.textContent=pageHeader(pages[idx],idx,total)
    running.style.width='100%';running.style.textAlign='center'
    const area=div('pub-page-area',page)
    const scale=width/spec.w,[mt,mr,mb,ml]=spec.margins
    const inset=[mt,mr,mb,ml].map(n=>Math.round(n*scale))
    area.style.inset=inset.map(n=>n+'px').join(' ')
    running.style.left=running.style.right=Math.round(ml*scale)+'px'
    running.style.top=Math.max(8,Math.round(mt*scale/2)-6)+'px'
    const content=(pages[idx].querySelector('.pagedjs_page_content')||pages[idx]) as HTMLElement
    const clone=content.cloneNode(true) as HTMLElement
    const availableW=width-inset[1]-inset[3],availableH=height-inset[0]-inset[2]
    const originalW=Number(pages[idx].dataset.wcContentWidth)||availableW
    const originalH=Number(pages[idx].dataset.wcContentHeight)||availableH
    const fit=Math.max(.1,Math.min(availableW/originalW,availableH/originalH))
    const scaler=div('pub-page-scale',area)
    scaler.style.position='absolute';scaler.style.top='0';scaler.style.left=Math.max(0,(availableW-originalW*fit)/2)+'px'
    scaler.style.width=originalW+'px';scaler.style.height=originalH+'px'
    scaler.style.transform='scale('+fit+')';scaler.style.transformOrigin='top left'
    clone.style.setProperty('width',originalW+'px','important');clone.style.setProperty('height',originalH+'px','important')
    clone.style.setProperty('transform','none','important');scaler.append(clone)
    area.querySelectorAll('a').forEach(a=>{a.style.color='inherit';a.style.textDecoration='none'})
    const folio=div('pub-folio',page);folio.textContent=pageFooter(pages[idx],idx,total)
    folio.style.left=folio.style.right=Math.round(ml*scale)+'px';folio.style.textAlign='center'
  }
  const pager=div('pub-pager',view)
  const prev=btn('← 上一页',previousSpread);prev.id='pub-prev';pager.append(prev)
  const pos=document.createElement('span');pos.id='pub-pos'
  pos.textContent=(left+1)+'–'+Math.min(right+1,total)+' / '+total
  pager.append(pos)
  const next=btn('下一页 →',nextSpread);next.id='pub-next';pager.append(next)
  const zoomOut=btn('−',()=>zoom(-10));zoomOut.id='pub-zoom-out';pager.append(zoomOut)
  const zv=document.createElement('span');zv.id='pub-zoom-val';zv.textContent=zoomPct+'%';pager.append(zv)
  const zoomIn=btn('＋',()=>zoom(10));zoomIn.id='pub-zoom-in';pager.append(zoomIn)
  const fit=btn('⛶',()=>{zoomPct=100;applyZoom();paint()});fit.id='pub-fit';fit.title='恢复 100%';pager.append(fit)
  ;(prev as HTMLButtonElement).disabled=spread===0
  ;(next as HTMLButtonElement).disabled=(spread+1)*2>=total
  const statusPos=document.getElementById('pub-pos-sb');if(statusPos)statusPos.textContent=(left+1)+'–'+Math.min(right+1,total)+' / '+total
  const statusPrev=document.getElementById('pub-prev-sb') as HTMLButtonElement|null;if(statusPrev)statusPrev.disabled=spread===0
  const statusNext=document.getElementById('pub-next-sb') as HTMLButtonElement|null;if(statusNext)statusNext.disabled=(spread+1)*2>=total
  hydrateIcons(view)
}

function chapterOf(page:HTMLElement){
  const marked=page.querySelector('#wc-body-start')
  if(marked)return (marked.textContent||'').slice(0,28)
  const heads=Array.from(page.querySelectorAll('h1,h2')).filter(h=>{
    const text=(h.textContent||'').trim()
    return text&&text!==lastTitle&&text!=='目录'&&text!=='前言'
  })
  const h=heads[heads.length-1]
  return h?(h.textContent||'').trim().slice(0,28):''
}
function chapterAt(page:HTMLElement,index:number,all:HTMLElement[]){
  const own=chapterOf(page);if(own)return own
  for(let i=index-1;i>=0;i--){const previous=chapterOf(all[i]);if(previous)return previous}
  return ''
}

let zoomPct=100
function zoom(d:number){
  zoomPct=Math.max(50,Math.min(200,zoomPct+d))
  applyZoom()
  const v=document.getElementById('pub-zoom-val');if(v)v.textContent=zoomPct+'%'
}
function applyZoom(){
  document.documentElement.style.setProperty('--pub-zoom',String(zoomPct/100))
}

/** 排版检查：真实扫描装配结果（缺失引用/空标题/超宽表格/未嵌入图片/格式降级）。 */
async function lint(extra:string[]=[]){
  const box=ctx.el('pub-lint') as unknown as HTMLElement
  const diff=ctx.el('pub-diff') as unknown as HTMLElement
  try{
    const {main,title,warnings}=await source()
    const host=document.createElement('div');host.append(main)
    host.dataset.wcToc=ctx.el('pub-toc').checked?'1':'0'
    host.dataset.wcBookmarks=ctx.el('pub-bookmarks').checked?'1':'0'
    const issues:string[]=[...warnings,...extra]
    if(main.querySelectorAll('.wc-xref-missing').length)issues.push('存在 '+main.querySelectorAll('.wc-xref-missing').length+' 处交叉引用目标缺失（显示 ??）')
    main.querySelectorAll('h1,h2,h3').forEach(h=>{if(!(h.textContent||'').trim())issues.push('存在空标题，目录与书签将失效')})
    main.querySelectorAll('img').forEach(img=>{if(!/^data:image\//.test(img.getAttribute('src')||''))issues.push('存在未嵌入图片，导出后可能丢失')})
    main.querySelectorAll('table').forEach(t=>{if(t.querySelectorAll('tr').length>60)issues.push('存在超长表格（>60 行），分页可能截断')})
    if(!main.textContent?.trim())issues.push('内容为空，无法导出')
    const ext=fmt.toLowerCase().replace(/^markdown$/,'md')
    const losses=ext==='pdf'?renderPublication('pdf-paged',title,host).losses:renderPublication(ext==='pdf-paged'?'pdf-paged':ext,title,host).losses
    box.replaceChildren()
    box.classList.toggle('pub-lint-warn',issues.length>0)
    const ico=document.createElement('span');ico.innerHTML=icon(issues.length?'x':'check',16);box.append(ico)
    const wrap=document.createElement('div')
    const head=document.createElement('strong');head.textContent=issues.length?'排版检查发现 '+issues.length+' 项问题':'排版检查通过'
    wrap.append(head)
    const sub=document.createElement('span');sub.className='pub-lint-sub'
    sub.textContent=issues.length?issues.slice(0,4).join('；'):'未发现错误，可导出。'
    wrap.append(sub);box.append(wrap)
    diff.textContent=losses.length?'该格式的差异与降级：\n· '+losses.join('\n· '):'该格式无已知降级。'
    hydrateIcons(box)
  }catch(e){
    box.replaceChildren();box.textContent='排版检查不可用：'+String(e)
    diff.textContent=''
  }
}

async function doExport(){
  if(fmt==='PDF'){await print();return}
  try{
    const {main,title,warnings}=await source()
    if(warnings.length)ctx.say('装配提示：'+warnings.join('；'))
    const host=document.createElement('div');host.append(main)
    await publish(fmt,title,host,fileBase())
    ctx.say('已导出 '+fmt+' · '+fileBase())
  }catch(e){ctx.error(e)}
}

/** 打印/PDF 与屏幕预览共用 Paged.js 和当前页面设置；文件名用于打印任务标题。 */
export async function print(){
  let printHost:HTMLElement|null=null,guard:HTMLStyleElement|null=null
  const prevTitle=document.title
  try{
    const {main,title,warnings}=await source()
    lastTitle=title;syncFilename(title)
    if(warnings.length)ctx.say('装配提示：'+warnings.join('；'))
    const host=document.createElement('div');host.append(main)
    const html=pagedHtml(title,host)
    printHost=document.createElement('div');printHost.id='wc-paged-host'
    guard=document.createElement('style')
    guard.textContent='@media screen{#wc-paged-host{position:fixed;inset:0;z-index:2147483647;overflow:auto;background:#fff}}@media print{body>*:not(#wc-paged-host){display:none!important}}'
    document.head.append(guard);document.body.append(printHost)
    await previewPaged(html,printHost)
    preparePrintPages(Array.from(printHost.querySelectorAll('.pagedjs_page')) as HTMLElement[])
    document.title=fileBase()
    await document.fonts.ready
    window.print()
    ctx.say('已发送打印（PDF）· '+fileBase())
  }catch(e){ctx.error(e)}
  finally{
    printHost?.remove();guard?.remove();document.title=prevTitle
    document.querySelectorAll('style[data-pagedjs-inserted-styles]').forEach(s=>s.remove())
  }
}

export function setFormat(next:string){
  if(!FORMATS.some(f=>f.id===next))return
  fmt=next;syncFormats();syncExportLabel();void lint()
}
export async function check(){await lint()}

export async function editHeader(){
  const value=await ctx.ask('页眉模板：{title}=书名，{chapter}=当前章，{page}=页码，{pages}=总页数。留空禁用页眉。',headerText)
  if(value===null)return
  headerText=value.trim();headerEnabled=Boolean(headerText)
  await build()
}
export async function editFooter(){
  const value=await ctx.ask('页脚模板：{title}=书名，{chapter}=当前章，{page}=页码，{pages}=总页数。留空禁用页脚。',footerText)
  if(value===null)return
  footerText=value.trim();footerEnabled=Boolean(footerText)
  await build()
}
export async function toggleHeader(){headerEnabled=!headerEnabled;ctx.say(headerEnabled?'已显示页眉':'已隐藏页眉');await build()}
export async function toggleFooter(){footerEnabled=!footerEnabled;ctx.say(footerEnabled?'已显示页脚':'已隐藏页脚');await build()}

export function pageCount(){return pages.length}
export function currentFormat(){return fmt}
