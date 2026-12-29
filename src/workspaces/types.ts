// 六大工作空间的共享上下文契约（WorkBuddy 前端重构 · wc/frontend）
// 设计原则：工作空间模块只做表现层与交互，文档操作一律经 WenEditor（Editor API v1
// + 文枢扩展面），坐标为 WenDoc 顶层块下标；不 import 任何 prosemirror-*。
import type {WenEditor,Chapter,WenDocPersisted} from '../editor/api'

export type Mode='home'|'material'|'write'|'arrange'|'read'|'publish'

/** 书房整理态（storage/shelf.mjs，/shelf*）：键为 kind:id（doc/material/book）。 */
export type ShelfState={favorites:Record<string,string>,trashed:Record<string,string>,folders:Record<string,string>}

export type BookChapter={docId:string,title:string,level:number}
export type Book={id:string,title:string,author:string,chapters:BookChapter[],cover:string,frontmatter:string,rev:number,at:string}
export type DocRow={id:string,title:string,at:string}
export type MatRow={id:string,title:string,snippet?:string,chars?:number,tags?:string[],source?:{platform:string,url:string,at:string}}
export type Material=MatRow&{html:string,text:string,rev:number,at:string,source:{platform:string,url:string,at:string},tags:string[]}
export type {Chapter}
export type Reading=NonNullable<WenDocPersisted['reading']>
/** 阅读批注/摘录/书签：随文稿版本持久化（/save 透传 reading 字段，/get 原样返回）。
 * pos 为 WenDoc 顶层块下标（重开后可定位）。 */
export type Annotation=Reading['annotations'][number]
export type Bookmark=Reading['bookmarks'][number]

export interface Ctx{
  el(id:string):HTMLInputElement
  api(action:string,arg?:unknown):Promise<any>
  /** 文档唯一入口：Editor API v1 + WenEditor 扩展面（内核私有结构不出适配器）。 */
  editor:WenEditor
  /** 净化后的 HTML 片段容器（与 ingest 同一白名单），用于素材原文预览。 */
  safeFragment(html:string):HTMLElement
  /** 既有 ingest：落点插入 / 光标插入，单事务可撤销，sources 记录素材 id。 */
  ingest(html:string,text:string,warnings?:string[],at?:{left:number,top:number},material?:string):void
  ask(message:string,value?:string):Promise<string|null>
  error(e:unknown):void
  say(msg:string):void
  mode():Mode
  setMode(m:Mode):void
  openDoc(id:string,v?:number):Promise<void>
  save():Promise<unknown>
  docId():string
  docTitle():string
  /** 当前文稿的只读序列化副本（出版/预览用，不触碰编辑器 DOM）。 */
  serializeDoc():HTMLElement
  chapters():Chapter[]
  activeChapter():number
  book():Book|null
  openBook(id:string):Promise<void>
  refreshBooks():Promise<void>
  refreshMaterials():Promise<void>
  refreshDocs():Promise<void>
  docs():DocRow[]
  materials():MatRow[]
  assembleBook():Promise<{main:HTMLElement,title:string,warnings:string[]}>
  reading():Reading
  setReading(r:Reading):void
  /** 书房整理态（收藏/回收站/归类）：本地权威 storage/shelf.mjs，随资料库持久。 */
  shelf():ShelfState
  refreshShelf():Promise<void>
  /** 文档变化/模式切换后的重绘钩子（由 app.ts 的 scheduleUI 与 setMode 调用）。 */
  onRefresh(fn:()=>void):void
}

export const MODE_LABEL:Record<Mode,string>={home:'书房',material:'素材',write:'写作',arrange:'编排',read:'阅读',publish:'出版'}

export function div(cls:string,parent?:HTMLElement){
  const d=document.createElement('div');if(cls)d.className=cls;parent?.append(d);return d
}
export function btn(label:string,run:()=>unknown,cls='',parent?:HTMLElement){
  const b=document.createElement('button');b.type='button';b.textContent=label;b.className=cls
  b.onclick=()=>{run()};parent?.append(b);return b
}
export function empty(box:HTMLElement,text:string){box.replaceChildren();const d=div('rp-empty',box);d.textContent=text;return d}
export function fmtTime(at:string){
  if(!at)return ''
  const d=new Date(at);if(Number.isNaN(d.getTime()))return at
  const p=(n:number)=>String(n).padStart(2,'0')
  return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate())+' '+p(d.getHours())+':'+p(d.getMinutes())
}
/** 顶层内容块（故事板/素材片段共用）：跳过空文本节点。 */
export function topBlocks(root:HTMLElement):HTMLElement[]{
  return Array.from(root.children).filter((c):c is HTMLElement=>c instanceof HTMLElement)
}
export function blockLabel(n:HTMLElement){
  const tag=n.localName
  if(/^h[1-6]$/.test(tag))return n.textContent||'无标题'
  if(tag==='pre')return '代码片段'
  if(tag==='table')return '表格'
  if(tag==='figure')return n.querySelector('figcaption')?.textContent||'插图'
  if(tag==='blockquote')return '引用'
  if(tag==='ul'||tag==='ol')return '列表'
  if(n.querySelector('img'))return '图片'
  if(n.querySelector('[data-latex]'))return '公式'
  return (n.textContent||'').replace(/\s+/g,' ').trim().slice(0,42)||'空段落'
}
export function blockKind(n:HTMLElement):'heading'|'code'|'table'|'figure'|'quote'|'list'|'math'|'text'{
  const tag=n.localName
  if(/^h[1-6]$/.test(tag))return 'heading'
  if(tag==='pre')return 'code'
  if(tag==='table')return 'table'
  if(tag==='figure'||n.querySelector('img'))return 'figure'
  if(tag==='blockquote')return 'quote'
  if(tag==='ul'||tag==='ol')return 'list'
  if(n.querySelector('[data-latex]'))return 'math'
  return 'text'
}
export const KIND_CHIP:Record<string,string>={heading:'chip-teal',math:'chip-lavender',code:'chip-blue',table:'chip-warm',figure:'chip-amber',quote:'chip-lavender',list:'chip-blue',text:'chip-teal'}
export const KIND_LABEL:Record<string,string>={heading:'章节',math:'公式',code:'代码',table:'表格',figure:'图片',quote:'引用',list:'列表',text:'正文'}