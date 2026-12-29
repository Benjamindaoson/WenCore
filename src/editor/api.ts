// 文枢 EditorAPI 公共面（内核无关）——前端六页面与 app.ts 只依赖本文件类型。
// 核心契约复用 editor-api/contract.d.ts（EditorAPI v1.0.0）；扩展面只暴露
// WenDoc IR / 纯 JSON / DOM / 数字坐标，绝不出现 PM Node/Transaction/ResolvedPos。
// 唯一 import prosemirror-* 的模块是 src/editor/adapter.ts（内核边界适配器）。
import type {EditorAPI,WenDoc,WenDocNode,Capabilities,Selection,Pos,EditorEvent,Command} from '../../editor-api/contract'

export type {EditorAPI,WenDoc,WenDocNode,Capabilities,Selection,Pos,EditorEvent,Command}
export type {AdapterOptions} from './adapter'

/** WenDoc = Editor API v1 文档 IR + 文枢持久化扩展字段（/save 透传，/get 原样返回）。
 * reading：阅读批注/摘录/书签/字号（块坐标锚点，重开可定位）。 */
export interface WenDocPersisted extends WenDoc{reading?:{annotations:{id:string,kind:'note'|'excerpt',quote:string,text:string,at:string,pos:number}[],bookmarks:{id:string,label:string,pos:number,at:string}[],fontSize:number}}

/** 章节（顶层 h1 划分），坐标为 WenDoc 顶层块下标（非内核 pos）。 */
export interface Chapter{block:number,endBlock:number,label:string}
/** 顶层内容块信息（故事板/轨道用），block 为顶层块下标。 */
export interface BlockInfo{block:number}
/** 交叉引用候选：token 为适配器内部候选表下标（不透明，非内核坐标）。 */
export interface XrefTarget{token:number,label:string}
/** 选区矩形（DOM 坐标，用于浮条定位）。 */
export interface SelRect{left:number,top:number,width:number,height:number,bottom:number}
/** 块统计（轨道 chips）：counts 按类别计数，firstBlock 为各类别首个顶层块下标。 */
export interface BlockStats{counts:Record<string,number>,firstBlock:Record<string,number>}
export interface Heading{block:number,level:number,label:string}

/**
 * WenEditor = EditorAPI v1.0.0 + 文枢产品扩展面。
 * 扩展面覆盖契约未命名但产品必需的能力（安全 ingest/编号/章节/故事板/阅读选区/
 * 序列化），全部以 WenDoc 坐标或 DOM/纯 JSON 表达，内核结构不出适配器。
 */
export interface WenEditor extends EditorAPI{
  /** 编辑器可编辑 DOM（article 内 .ProseMirror），供出版/序列化/滚动。 */
  readonly dom:HTMLElement
  focus():void
  /** 安全 ingest（净化+表格防御+落点插入），返回告警；触发 change 事件。 */
  ingest(html:string,text:string,warnings?:string[],atCoords?:{left:number,top:number},plainText?:boolean):string[]
  /** 章节（顶层 h1），WenDoc 块坐标。 */
  getChapters():Chapter[]
  activeChapter():number
  moveChapter(from:number,to:number,toEnd?:boolean):void
  /** 顶层块（可选范围 [fromBlock,toBlock)）。 */
  getBlocks(fromBlock?:number,toBlock?:number):BlockInfo[]
  blockHtml(block:number):string
  scrollToBlock(block:number,align?:'start'|'center'):void
  /** 故事板：拆分/拼接（一次操作=一个撤销步）。cut 由调用方先经模态询问后传入。 */
  splitBlock(block:number,cut?:number):void
  mergeBlocks(a:number,b:number):void
  /** 块元信息（纯 JSON）：类型/子节点数/文本/标题层级，供故事板决定拆分交互。 */
  blockMeta(block:number):{type:string,childCount:number,text:string,level:number|null}
  /** 全文替换（同一格式内，单事务可撤销）。 */
  replaceAll(from:string,to:string):void
  /** 合并章节：把多篇文稿（标题+body）追加到当前文稿末尾，单事务；过大显式拒绝。 */
  appendChapters(chapters:{title:string,body:unknown}[]):void
  /** 粘贴模式（保留结构/纯文本），由设置控件同步；内部 paste 事件遵循该模式。 */
  setPasteMode(plainText:boolean):void
  /** 阅读选区操作（作用于当前选区，无需传内核坐标）。 */
  hasSelection():boolean
  selectionRect():SelRect|null
  highlightSelection():void
  selectedText():string
  selectedHtml():string
  selectionBlock():number
  setSelectionBlock(block:number):void
  /** 工具栏（选区感知，区别于 applyMark 的整块语义）。 */
  toggleMark(mark:string):void
  setParagraph():void
  /** 段落对齐/缩进/字色/高亮/清除格式/格式刷（03 母版 Ribbon；单事务可撤销）。 */
  setAlign(align:'left'|'center'|'right'|'justify'):void
  indent(delta:1|-1):void
  setTextColor(color:string|null):void
  setHighlight(color:string|null):void
  clearFormatting():void
  captureFormat():boolean
  applyCapturedFormat():boolean
  setBlockquote():void
  setCodeBlock():void
  addRow():void
  addColumn():void
  insertFigure(src:string,alt:string,caption:string):void
  /** 交叉引用 picker：列候选 → 按 token 插入（适配器内部确保目标 id）。 */
  listXrefTargets():XrefTarget[]
  insertXrefByToken(token:number):void
  /** 序列化/渲染（只读 DOM 输出，不触碰编辑器状态）。 */
  serializeDoc():HTMLElement
  renderBody(body:unknown):HTMLElement
  /** 在独立文稿上追加 HTML（不触碰当前编辑器/撤销栈），返回新 body JSON。 */
  appendHtml(body:unknown,html:string):unknown
  /** 素材原文预览：净化（同一白名单）+ KaTeX 渲染，返回只读容器（不改编辑器）。 */
  safeFragment(html:string):HTMLElement
  /** 全文文本（阅读进度/字数统计）。 */
  docText():string
  /** 在光标处插入行内图片（工具栏「图片」，与旧 replaceSelectionWith(image) 同语义）。 */
  insertImageInline(src:string,alt:string):void
  /** 块统计与标题导航。 */
  stats():BlockStats
  getHeadings():Heading[]
  docTextLength():number
  /** 产品交互钩子（适配器内部事件 → app 回调，内核坐标不外泄）。 */
  onMathEdit(cb:(latex:string)=>Promise<string|null>):void
  onMaterialDrop(cb:(mid:string,coords:{left:number,top:number})=>void):void
  onDropBlocked(cb:()=>void):void
  /** 内部 paste 事件 ingest 失败时回调（app 显示错误状态；不静默）。 */
  onIngestError(cb:(e:unknown)=>void):void
  /** 粘贴捕获回调：应用统一记录原始来源与告警；未注册时适配器自行摄取。 */
  onPasteIngest(cb:(html:string,text:string)=>void):void
}
