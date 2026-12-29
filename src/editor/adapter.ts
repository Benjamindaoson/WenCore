// 文枢生产内核适配器（唯一 import prosemirror-* 的前端模块）。
// 实现 EditorAPI v1.0.0 + 文枢扩展面（src/editor/api.ts WenEditor），经 registry 注册。
// 公共面只返回 WenDoc IR / 纯 JSON / DOM / WenDoc 块坐标；PM Node/Transaction/ResolvedPos
// 一律不出本模块。保真账本（fidelity ledger）：loadDocument 为每个构建出的 PM 节点登记
// 原始 WenDoc JSON；getDocument 遍历 PM doc，未编辑子树（对象引用未变）逐字还原原始 JSON，
// 被编辑节点才从 PM toJSON 重映射 → 历史文档 load→get 往返 body 逐字保留。
import {Schema,DOMParser as PMParser,DOMSerializer,Fragment,type NodeSpec,type MarkSpec,type TagParseRule,type Node as PMNode,type Mark} from 'prosemirror-model'
import {EditorState,TextSelection,Plugin,type Transaction} from 'prosemirror-state'
import {keymap} from 'prosemirror-keymap'
import {EditorView} from 'prosemirror-view'
import {schema as basic} from 'prosemirror-schema-basic'
import {addListNodes} from 'prosemirror-schema-list'
import {tableNodes,tableEditing,addRowAfter,addColumnAfter,goToNextCell} from 'prosemirror-tables'
import {exampleSetup} from 'prosemirror-example-setup'
import {toggleMark,setBlockType,wrapIn} from 'prosemirror-commands'
import {undo,redo,closeHistory,undoDepth,redoDepth} from 'prosemirror-history'
import katex from 'katex'
import clean from 'dompurify'
import {filterStyle} from '../safe-style'
import type {WenEditor,WenDoc,WenDocNode,Capabilities,Selection,Chapter,BlockInfo,XrefTarget,SelRect,BlockStats,Heading} from './api'
// 内核表现层样式随适配器一起打包（前端页面不 import 内核 CSS）。
import 'katex/dist/katex.min.css'
import 'prosemirror-view/style/prosemirror.css'
import 'prosemirror-tables/style/tables.css'

// style 进入白名单但逐属性过滤为安全布局样式；表格呈现属性按标签 + 数值/枚举白名单校验。
// DOMPurify 钩子在此注册（净化只发生在本模块内），非法声明整体丢弃。
clean.addHook('uponSanitizeAttribute',(node,data)=>{
 const name=data.attrName
 if(name==='style'){
  const f=filterStyle(String(data.attrValue??''))
  if(f.css)data.attrValue=f.css
  else data.keepAttr=false
  return
 }
 if(name==='border'||name==='cellspacing'||name==='cellpadding'){
  if(node.nodeName!=='TABLE'||!PRESENT_RE[name].test(String(data.attrValue??'')))data.keepAttr=false
  return
 }
 if(name==='align'){
  if(!/^(TD|TH)$/.test(node.nodeName)||!PRESENT_RE.align.test(String(data.attrValue??'')))data.keepAttr=false
  return
 }
 if(name==='width'){
  if(!/^(TD|TH)$/.test(node.nodeName)||!PRESENT_RE.width.test(String(data.attrValue??'')))data.keepAttr=false
  return
 }
})

export const API_VERSION='1.0.0'
export const CAPABILITIES:Capabilities={
 math:true,tables:true,images:true,lists:true,blockquote:true,code:true,
 undoRedo:true,selection:true,drag:true,annotations:true,pagination:false,
 crossRef:true,numbering:true,focusMode:true,
}
const MAT_MIME='application/x-wen-material'
const WC_ID_RE=/^w[0-9a-f]{32}$/
const wcId=()=>'w'+crypto.randomUUID().replaceAll('-','')
const clone=<T,>(x:T):T=>structuredClone(x)
const PRESENT_RE:Record<string,RegExp>={border:/^\d{1,2}$/,cellspacing:/^\d{1,3}$/,cellpadding:/^\d{1,3}$/,align:/^(left|center|right|justify)$/,width:/^(\d{1,4}|\d{1,3}%)$/}

// ---- schema（与 Harness 工程节点名/属性对齐；KaTeX 视觉渲染属表现层） ----
const STYLE_NODES=new Set(['paragraph','heading','blockquote','code_block','bullet_list','ordered_list','list_item','table','table_row','table_cell','table_header'])
function withStyle(spec:NodeSpec,present:string[]=[]):NodeSpec{
 const readAttrs=(d:HTMLElement)=>{
  const out:Record<string,string>={}
  const s=filterStyle(d.getAttribute('style')||'').css
  if(s)out.style=s
  for(const name of present){const v=d.getAttribute(name);if(v&&PRESENT_RE[name].test(v))out[name]=v}
  return out
 }
 const parseDOM=(spec.parseDOM||[]).map((r):TagParseRule=>{
  const getAttrs=r.getAttrs
  return {...r,getAttrs:(d:HTMLElement)=>{
   const base=getAttrs?getAttrs(d):(r.attrs||{})
   if(base===false||base===null)return false
   return {...base,...readAttrs(d)}
  }}
 })
 const toDOM=spec.toDOM
 const extraAttrs:Record<string,{default:null}>={style:{default:null}}
 for(const name of present)extraAttrs[name]={default:null}
 return {...spec,attrs:{...spec.attrs,...extraAttrs},parseDOM,
  toDOM:toDOM?(n=>{
    const extra:Record<string,string>={}
    for(const name of ['style',...present]){const v=n.attrs[name];if(typeof v==='string'&&v)extra[name]=v}
    if(!Object.keys(extra).length)return toDOM(n)
    const out=toDOM(n)
    if(typeof out==='string')return [out,extra]
    if(Array.isArray(out)){
     const second=out[1]
     const isAttrs=second!=null&&typeof second==='object'&&!Array.isArray(second)&&!(second instanceof Node)
     return isAttrs?[out[0],{...(second as object),...extra},...out.slice(2)]:[out[0],extra,...out.slice(1)]
    }
    if(out instanceof Element){for(const [k,v] of Object.entries(extra))out.setAttribute(k,v);return out}
    return out
  }):undefined}
}
// ---- 字色/高亮色 mark（03 母版 Ribbon）：#RRGGBB 白名单；DOM 用 span style（safe-style 已允许 color/background-color） ----
const COLOR_RE=/^#[0-9a-fA-F]{6}$/
function toHex(v:string):string|null{
 if(COLOR_RE.test(v))return v.toLowerCase()
 const m=/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(v)
 if(!m)return null
 const h=(x:string)=>Number(x).toString(16).padStart(2,'0')
 return '#'+h(m[1])+h(m[2])+h(m[3])
}
function colorMarkSpec(cssProp:'color'|'background-color'):MarkSpec{
 return {
  attrs:{color:{default:null}},
  parseDOM:[{tag:'span',getAttrs:(d:HTMLElement)=>{
   const hex=toHex((d.style.getPropertyValue(cssProp)||'').trim())
   return hex?{color:hex}:false
  }}],
  toDOM(n){const span=document.createElement('span');span.style.setProperty(cssProp,String(n.attrs.color));return span}
 }
}
function buildSchema():Schema{
 const nodeSpecs:Record<string,NodeSpec>={}
 addListNodes(basic.spec.nodes,'block+','block').forEach((name,spec)=>{nodeSpecs[name]=STYLE_NODES.has(name)?withStyle(spec):spec})
 const tNodes=tableNodes({tableGroup:'block',cellContent:'block+',cellAttributes:{}}) as unknown as Record<string,NodeSpec>
 for(const k of ['table','table_row','table_cell','table_header'])nodeSpecs[k]=withStyle(tNodes[k],k==='table'?['border','cellspacing','cellpadding']:(k==='table_cell'||k==='table_header')?['align','width']:[])
 nodeSpecs.math={
  group:'inline',inline:true,atom:true,
  attrs:{latex:{},display:{default:false},id:{default:null},number:{default:null}},
  parseDOM:[{tag:'span[data-latex]',getAttrs:d=>{
   const id=d.getAttribute('data-wc-id'),num=d.getAttribute('data-number')
   return {latex:d.getAttribute('data-latex'),display:d.getAttribute('data-display')==='1',
    id:id&&WC_ID_RE.test(id)?id:null,number:num&&/^\d{1,9}$/.test(num)?Number(num):null}
  }}],
  toDOM(n){const span=document.createElement('span');span.dataset.latex=n.attrs.latex
   if(n.attrs.display)span.dataset.display='1'
   if(typeof n.attrs.id==='string')span.dataset.wcId=n.attrs.id
   if(n.attrs.display&&n.attrs.number!=null)span.dataset.number=String(n.attrs.number)
   try{katex.render(n.attrs.latex,span,{trust:false,maxExpand:300,maxSize:20,displayMode:!!n.attrs.display})}catch{
    if(/\\tag\b|\\begin\{(align|equation|gather|multline|alignat|flalign|displaymath)/.test(n.attrs.latex)){
     try{katex.render(n.attrs.latex,span,{trust:false,maxExpand:300,maxSize:20,displayMode:true})}
     catch{span.textContent=n.attrs.latex;span.title='无法渲染，双击修订'}
    }else{span.textContent=n.attrs.latex;span.title='无法渲染，双击修订'}
   }
   if(n.attrs.display&&n.attrs.number!=null){
    const num=document.createElement('span');num.className='wc-eq-num';num.textContent='('+n.attrs.number+')'
    span.append(num)
   }
   return span}
 }
 nodeSpecs.figure={
  group:'block',content:'paragraph figcaption',defining:true,
  attrs:{id:{default:null},number:{default:null}},
  parseDOM:[{tag:'figure[data-wc-figure]',getAttrs:d=>{
   const id=d.getAttribute('data-wc-id'),num=d.getAttribute('data-number')
   return {id:id&&WC_ID_RE.test(id)?id:null,number:num&&/^\d{1,9}$/.test(num)?Number(num):null}
  }}],
  toDOM:n=>{
   const attrs:Record<string,string>={'data-wc-figure':'1'}
   if(typeof n.attrs.id==='string')attrs['data-wc-id']=n.attrs.id
   if(n.attrs.number!=null)attrs['data-number']=String(n.attrs.number)
   return ['figure',attrs,0]
  }
 }
 nodeSpecs.figcaption={group:'block',content:'inline*',parseDOM:[{tag:'figcaption'}],toDOM:()=>['figcaption',0]}
 nodeSpecs.xref={
  group:'inline',inline:true,atom:true,
  attrs:{target:{},label:{default:null}},
  parseDOM:[{tag:'span[data-wc-xref]',getAttrs:d=>({target:d.getAttribute('data-target')||'',label:d.textContent||null})}],
  toDOM:n=>{
   const span=document.createElement('span')
   span.dataset.wcXref='1';span.dataset.target=n.attrs.target
   const missing=n.attrs.label==='??'||n.attrs.label==null
   span.className='wc-xref'+(missing?' wc-xref-missing':'')
   span.textContent=typeof n.attrs.label==='string'&&n.attrs.label?n.attrs.label:'??'
   if(missing)span.title='交叉引用目标缺失'
   return span
  }
 }
 {
  const h=nodeSpecs.heading
  const parseDOM=(h.parseDOM||[]).map((r):TagParseRule=>{
   const getAttrs=r.getAttrs
   return {...r,getAttrs:(d:HTMLElement)=>{
    const base=getAttrs?getAttrs(d):(r.attrs||{})
    if(base===false||base===null)return false
    const id=d.getAttribute('data-wc-id')
    return {...base,id:id&&WC_ID_RE.test(id)?id:null}
   }}
  })
  const toDOM=h.toDOM!
  nodeSpecs.heading={...h,attrs:{...h.attrs,id:{default:null}},parseDOM,
   toDOM:n=>{
    const out=toDOM(n)
    const id=n.attrs.id
    if(typeof id!=='string'||!id)return out
    if(Array.isArray(out)){
     const second=out[1]
     const isAttrs=second!=null&&typeof second==='object'&&!Array.isArray(second)&&!(second instanceof Node)
     return isAttrs?[out[0],{...(second as object),'data-wc-id':id},...out.slice(2)]:[out[0],{'data-wc-id':id},...out.slice(1)]
    }
    if(out instanceof Element){out.setAttribute('data-wc-id',id);return out}
    return out
   }}
 }
 nodeSpecs.layout={
  group:'block',content:'block+',defining:true,attrs:{style:{default:null}},
  parseDOM:[{tag:'div,section,article,main,header,footer,aside',getAttrs:d=>{
   const s=filterStyle(d.getAttribute('style')||'').css
   return s?{style:s}:false
  }}],
  toDOM:n=>{const s=n.attrs.style as string|null;return s?['div',{style:s},0]:['div',0]}
 }
 // 未知节点兜底（保真）：加载不认识的 JSON 节点不丢弃、不报错——存原始 JSON，
 // 渲染为可辨识占位；getDocument 经账本逐字还原。编辑占位块视为整体删除。
 nodeSpecs.wen_raw_block={
  group:'block',atom:true,attrs:{json:{}},
  parseDOM:[{tag:'div[data-wen-raw-block]',getAttrs:d=>({json:d.getAttribute('data-json')||'{}'})}],
  toDOM:n=>{const d=document.createElement('div');d.className='wc-raw-block';d.setAttribute('data-wen-raw-block','1');d.setAttribute('data-json',String(n.attrs.json));d.textContent='〔未支持的内容块（原文已保留）〕';return d}
 }
 nodeSpecs.wen_raw_inline={
  group:'inline',inline:true,atom:true,attrs:{json:{}},
  parseDOM:[{tag:'span[data-wen-raw-inline]',getAttrs:d=>({json:d.getAttribute('data-json')||'{}'})}],
  toDOM:n=>{const s=document.createElement('span');s.className='wc-raw-inline';s.setAttribute('data-wen-raw-inline','1');s.setAttribute('data-json',String(n.attrs.json));try{const j=JSON.parse(String(n.attrs.json)) as WenDocNode;s.textContent=flatten(j)||'〔未支持内容〕'}catch{s.textContent='〔未支持内容〕'}return s}
 }
 return new Schema({
  nodes:nodeSpecs,marks:basic.spec.marks.remove('link').addToEnd('underline',{parseDOM:[{tag:'u'}],toDOM:()=>['u',0]})
   .addToEnd('strike',{parseDOM:[{tag:'s'},{tag:'del'}],toDOM:()=>['s',0]})
   .addToEnd('sup',{parseDOM:[{tag:'sup'}],toDOM:()=>['sup',0]})
   .addToEnd('sub',{parseDOM:[{tag:'sub'}],toDOM:()=>['sub',0]})
   .addToEnd('mark',{parseDOM:[{tag:'mark'}],toDOM:()=>['mark',0]})
   .addToEnd('textColor',colorMarkSpec('color'))
   .addToEnd('highlightColor',colorMarkSpec('background-color'))
   .addToEnd('wen_raw_mark',{toDOM(n){const s=document.createElement('span');s.className='wc-raw-mark';s.setAttribute('data-wen-raw-mark','1');s.setAttribute('data-json',String(n.attrs.json));return s},parseDOM:[{tag:'span[data-wen-raw-mark]',getAttrs:d=>({json:d.getAttribute('data-json')||'{}'})}],attrs:{json:{}}})
 })
}
const schema=buildSchema()

// ---- 编号引擎（块级公式/figure 顺序编号 + xref 解析；addToHistory:false） ----
function renumber(state:EditorState):Transaction|null{
 let tr:Transaction|null=null
 const map=new Map<string,{kind:'eq'|'fig'|'head',number:number,label:string}>()
 let eq=0,fig=0
 state.doc.descendants((n,pos)=>{
  if(n.type.name==='math'&&n.attrs.display){
   let id=n.attrs.id as string|null
   const number=++eq
   if(typeof id!=='string'||!WC_ID_RE.test(id)){id=wcId();(tr??=state.tr).setNodeMarkup(pos,undefined,{...n.attrs,id,number})}
   else if(n.attrs.number!==number)(tr??=state.tr).setNodeMarkup(pos,undefined,{...n.attrs,number})
   map.set(id,{kind:'eq',number,label:'式 ('+number+')'})
  }else if(n.type.name==='figure'){
   let id=n.attrs.id as string|null
   const number=++fig
   if(typeof id!=='string'||!WC_ID_RE.test(id)){id=wcId();(tr??=state.tr).setNodeMarkup(pos,undefined,{...n.attrs,id,number})}
   else if(n.attrs.number!==number)(tr??=state.tr).setNodeMarkup(pos,undefined,{...n.attrs,number})
   map.set(id,{kind:'fig',number,label:'图 '+number})
  }else if(n.type.name==='heading'&&typeof n.attrs.id==='string'&&WC_ID_RE.test(n.attrs.id)){
   map.set(n.attrs.id,{kind:'head',number:0,label:n.textContent||'无标题'})
  }
 })
 state.doc.descendants((n,pos)=>{
  if(n.type.name!=='xref')return
  const t=map.get(n.attrs.target)
  const label=t?t.label:'??'
  if(n.attrs.label!==label)(tr??=state.tr).setNodeMarkup(pos,undefined,{...n.attrs,label})
 })
 return tr
}
const numbering=new Plugin({
 appendTransaction(trs,_old,newState){
  if(!trs.some(t=>t.docChanged&&!t.getMeta('wcNumbers')))return null
  const tr=renumber(newState)
  if(tr){tr.setMeta('wcNumbers',true);tr.setMeta('addToHistory',false)}
  return tr
 }
})
function makeState(doc?:PMNode):EditorState{
 const tableKeys=keymap({Tab:goToNextCell(1),'Shift-Tab':goToNextCell(-1)})
 return EditorState.create({schema,doc,plugins:[tableKeys,...exampleSetup({schema,menuBar:false}),tableEditing(),numbering]})
}

// ---- 保真账本：WenDoc JSON ↔ PM 节点 ----
function childCtx(type:string):string{
 switch(type){
  case 'doc':case 'blockquote':case 'table_cell':case 'table_header':case 'figure':case 'list_item':case 'layout':return 'block'
  case 'paragraph':case 'heading':case 'figcaption':return 'inline'
  case 'code_block':return 'text'
  case 'table':return 'row'
  case 'table_row':return 'cell'
  case 'bullet_list':case 'ordered_list':return 'listitem'
  default:return 'block'
 }
}
const flatten=(n:WenDocNode):string=>n.type==='text'?(n.text||''):(n.content||[]).map(flatten).join('')
function makeBuilder(ledger:WeakMap<PMNode,WenDocNode>){
 const filterAttrs=(spec:NodeSpec,attrs:Record<string,unknown>|undefined)=>{
  const out:Record<string,unknown>={}
  const declared=spec.attrs||{}
  for(const k of Object.keys(attrs||{}))if(k in declared)out[k]=attrs![k]
  return out
 }
 const toMark=(m:{type:string,attrs?:Record<string,unknown>}):Mark=>{
  const mt=schema.marks[m.type]
  if(mt)return mt.create(filterAttrs(mt.spec as NodeSpec,m.attrs))
  // 未知标记：存原始 JSON（wen_raw_mark），文本保留、导出占位；账本保证往返逐字还原。
  return schema.marks.wen_raw_mark.create({json:JSON.stringify(m)})
 }
 function build(json:WenDocNode,ctx:string):PMNode|null{
  if(!json||typeof json.type!=='string')return null
  if(json.type==='text'){
   if(typeof json.text!=='string'||json.text==='')return null
   const tn=schema.text(json.text,(json.marks||[]).map(toMark))
   ledger.set(tn,json)
   return tn
  }
  const nt=schema.nodes[json.type]
  if(!nt){
   // 未知节点：按内容上下文放入兜底原子节点，原始 JSON 经账本保留（不丢数据）。
   if(ctx==='text'){
    const t=flatten(json);if(!t)return null
    const tn=schema.text(t);ledger.set(tn,json);return tn
   }
   if(ctx==='inline'){
    const n=schema.nodes.wen_raw_inline.create({json:JSON.stringify(json)});ledger.set(n,json);return n
   }
   const rb=schema.nodes.wen_raw_block.create({json:JSON.stringify(json)});ledger.set(rb,json)
   if(ctx==='cell'){const w=schema.nodes.table_cell.createAndFill(null,[rb]);if(w){ledger.set(w,json);return w}}
   if(ctx==='row'){const cell=schema.nodes.table_cell.createAndFill(null,[rb]);const w=cell&&schema.nodes.table_row.create(null,[cell]);if(w){ledger.set(w,json);return w}}
   if(ctx==='listitem'){const w=schema.nodes.list_item.createAndFill(null,[schema.nodes.paragraph.create(null,[schema.nodes.wen_raw_inline.create({json:JSON.stringify(json)})])]);if(w){ledger.set(w,json);return w}}
   return rb
  }
  const cctx=childCtx(json.type)
  const kids=(json.content||[]).map(c=>build(c,cctx)).filter((x):x is PMNode=>!!x)
  let pm:PMNode|null=null
  try{pm=nt.createAndFill(filterAttrs(nt.spec,json.attrs),Fragment.from(kids),(json.marks||[]).map(toMark))}catch{pm=null}
  if(!pm)return null
  ledger.set(pm,json)
  return pm
 }
 return build
}
const stripNulls=(obj:Record<string,unknown>)=>{const out:Record<string,unknown>={};for(const k of Object.keys(obj))if(obj[k]!==null)out[k]=obj[k];return out}
function makeMapper(ledger:WeakMap<PMNode,WenDocNode>){
 const mapMark=(m:Mark)=>{const a=stripNulls(m.attrs);return Object.keys(a).length?{type:m.type.name,attrs:a}:{type:m.type.name}}
 return function toWen(pmNode:PMNode):WenDocNode{
  const orig=ledger.get(pmNode)
  if(orig)return clone(orig)
  if(pmNode.isText){
   const out:WenDocNode={type:'text',text:pmNode.text||''}
   if(pmNode.marks.length)out.marks=pmNode.marks.map(mapMark)
   return out
  }
  const out:WenDocNode={type:pmNode.type.name}
  const attrs=stripNulls(pmNode.attrs)
  if(Object.keys(attrs).length||pmNode.type.name==='table')out.attrs=attrs
  if(pmNode.childCount){const content:WenDocNode[]=[];pmNode.forEach(child=>content.push(toWen(child)));out.content=content}
  if(pmNode.marks.length)out.marks=pmNode.marks.map(mapMark)
  return out
 }
}

// ---- WenDoc {block,offset} ↔ PM pos ----
function blockRange(doc:PMNode,i:number){
 const idx=Math.max(0,Math.min(doc.childCount-1,i))
 let start=0
 for(let k=0;k<idx;k++)start+=doc.child(k).nodeSize
 const node=doc.child(idx)
 return {idx,start,end:start+node.nodeSize,node}
}
function wenToPos(doc:PMNode,block:number,offset:number):number{
 const {start,node}=blockRange(doc,block)
 const contentStart=start+1
 let remaining=Math.max(0,Math.floor(offset)||0)
 let found:number|null=null
 node.descendants((n,p)=>{
  if(found!==null)return false
  if(n.isText){if(remaining<=n.nodeSize){found=contentStart+p+remaining;return false}remaining-=n.nodeSize}
  return true
 })
 return found===null?contentStart+node.content.size:found
}
function pmToWen(doc:PMNode,pos:number):{block:number,offset:number}{
 const p=Math.max(0,Math.min(pos,doc.content.size))
 const $p=doc.resolve(p)
 const block=Math.max(0,Math.min(doc.childCount-1,$p.index(0)))
 const {start,node}=blockRange(doc,block)
 const contentStart=start+1
 const end=Math.min(p,contentStart+node.content.size)
 let offset=0
 if(end>contentStart)doc.nodesBetween(contentStart,end,(n,np)=>{if(n.isText)offset+=Math.max(0,Math.min(n.nodeSize,end-np))})
 return {block,offset}
}
function textSelAt(doc:PMNode,pos:number){
 const $p=doc.resolve(Math.max(0,Math.min(pos,doc.content.size)))
 try{return TextSelection.create(doc,$p.pos)}catch{return TextSelection.near($p,1)}
}

const KNOWN_META=new Set(['format','id','rev','title','notes','body','sources','loss'])

export interface AdapterOptions{mount:HTMLElement|string,initial?:WenDoc}
export function createWenAdapter(options:AdapterOptions):WenEditor{
 const mount=typeof options.mount==='string'?document.querySelector(options.mount):options.mount
 if(!mount||mount.nodeType!==1)throw Error('createWenAdapter 需要 mount 元素（或选择器）')
 const ledger=new WeakMap<PMNode,WenDocNode>()
 const build=makeBuilder(ledger)
 const toWen=makeMapper(ledger)
 const listeners=new Map<string,Set<(p:unknown)=>void>>()
 let meta={id:'',rev:0,title:'未命名文稿',notes:'',sources:[] as unknown[],loss:''}
 let extras:Record<string,unknown>={}
 let xrefTokens:{pos:number,node:PMNode}[]=[]
 let onMathEditCb:((latex:string)=>Promise<string|null>)|null=null
 let onMaterialDropCb:((mid:string,coords:{left:number,top:number})=>void)|null=null
 let onDropBlockedCb:(()=>void)|null=null
 let onIngestErrorCb:((e:unknown)=>void)|null=null
 let onPasteIngestCb:((html:string,text:string)=>void)|null=null
 let pastePlain=false
 const emit=(ev:string,make:()=>unknown)=>{const set=listeners.get(ev);if(!set||!set.size)return;const p=make();for(const fn of [...set])fn(p)}

 const getDocument=():WenDoc=>({format:1,id:meta.id,rev:meta.rev,title:meta.title,notes:meta.notes,body:toWen(view.state.doc) as WenDoc['body'],sources:clone(meta.sources),loss:meta.loss,...clone(extras)})
 const getSelection=():Selection=>{const s=view.state.selection;return {anchor:pmToWen(view.state.doc,s.anchor),head:pmToWen(view.state.doc,s.head)}}
 const cursorBlock=()=>pmToWen(view.state.doc,view.state.selection.head).block

 let dragDepth=0
 const articleEl=(mount as HTMLElement).closest('article')||(mount as HTMLElement)
 const view:EditorView=new EditorView(mount as HTMLElement,{
  state:makeState(),
  dispatchTransaction(tr){
   const next=view.state.apply(tr);view.updateState(next)
    if(tr.docChanged){
    let docCache:WenDoc|undefined
    const doc=()=>(docCache??=getDocument())
    const withDoc=()=>({get doc(){return doc()}})
    if(tr.getMeta('wen:input')||tr.getMeta('uiEvent')==='paste')emit('input',withDoc)
    if(tr.getMeta('wen:reorder'))emit('reorder',withDoc)
    emit('change',withDoc)
    emit('history',()=>({canUndo:undoDepth(next)>0,canRedo:redoDepth(next)>0}))
    }else if(tr.selectionSet){emit('selection',()=>({selection:getSelection()}))}
  },
  handleDOMEvents:{
   drop(v,e){
    dragDepth=0;articleEl.classList.remove('mat-over')
    const mid=e.dataTransfer?.getData(MAT_MIME)
    if(mid){e.preventDefault();onMaterialDropCb?.(mid,{left:e.clientX,top:e.clientY});return true}
    e.preventDefault();onDropBlockedCb?.();return true
   },
   dragover(_,e){if(e.dataTransfer?.types.includes(MAT_MIME)){e.preventDefault();e.dataTransfer.dropEffect='copy';articleEl.classList.add('mat-over');return true}return false},
   dragenter(_,e){if(e.dataTransfer?.types.includes(MAT_MIME)){dragDepth++;articleEl.classList.add('mat-over')}return false},
   dragleave(_,e){if(e.dataTransfer?.types.includes(MAT_MIME)){dragDepth=Math.max(0,dragDepth-1);if(!dragDepth)articleEl.classList.remove('mat-over')}return false},
    paste(_,e){e.preventDefault();try{const html=e.clipboardData?.getData('text/html')||'',text=e.clipboardData?.getData('text/plain')||'';if(onPasteIngestCb)onPasteIngestCb(html,text);else ingest(html,text)}catch(err){onIngestErrorCb?onIngestErrorCb(err):console.error(err)}return true}
  },
  handleDoubleClickOn(v,_pos,node,pos){
   if(node.type!==schema.nodes.math)return false
   // 修订 TeX 保留 display/id/number（编号不随修订丢失）。
   void onMathEditCb?.(node.attrs.latex).then(latex=>{if(latex!=null)v.dispatch(v.state.tr.setNodeMarkup(pos,undefined,{...node.attrs,latex}))})
   return true
  }
 })
 const run=(tr:Transaction,kind?:string)=>{if(kind==='input')tr.setMeta('wen:input',true);if(kind==='reorder')tr.setMeta('wen:reorder',true);view.dispatch(closeHistory(tr))}

 // ---- 安全 ingest（净化+表格防御+落点插入；一次拖入/粘贴=一个撤销步） ----
 function ingest(html:string,text:string,warnings:string[]=[],atCoords?:{left:number,top:number},plainText=pastePlain):string[]{
  if(html.length+text.length>6000000)throw Error('内容过大，请分章导入')
  if(html&&!plainText){
   const inert=document.createElement('template');inert.innerHTML=html
   if(inert.content.querySelectorAll('*').length>50000)throw Error('节点过多，请分章导入')
   inert.content.querySelectorAll('.katex,math,mjx-container,[data-tex]').forEach((m,i)=>{
    if(!inert.content.contains(m))return
    const tex=m.getAttribute('data-tex')||m.getAttribute('data-latex')||m.querySelector('annotation[encoding="application/x-tex"]')?.textContent
    if(tex){const span=document.createElement('span');span.dataset.latex=tex;m.replaceWith(span)}
    else{warnings.push('公式 '+(i+1)+' 缺少 TeX，已保留文本或占位符');m.replaceWith('[公式 '+(i+1)+'：'+(m.textContent||'无可用文本')+']')}
   })
   inert.content.querySelectorAll('svg').forEach((m,i)=>{
    if(!inert.content.contains(m))return
    const frag=document.createDocumentFragment();const label=m.getAttribute('aria-label');let count=0
    m.querySelectorAll('title,desc,text').forEach(t=>{
     if(t.parentElement?.closest('text'))return
     const txt=(t.textContent||'').replace(/\s+/g,' ').trim();if(!txt)return
     const p=document.createElement('p');p.textContent=txt;if(!count&&label)p.setAttribute('aria-label',label);count++;frag.append(p)
    })
    if(count){warnings.push('svg '+(i+1)+' 已提取图内文本为段落，图形结构丢失');m.replaceWith(frag)}
    else{warnings.push('svg '+(i+1)+' 无图内文本，已保留占位符与原始输入');m.replaceWith('[svg '+(i+1)+']')}
   })
   inert.content.querySelectorAll('video,audio,canvas,iframe,object').forEach((m,i)=>{const label=m.localName+' '+(i+1);warnings.push(label+' 已保留占位符与原始输入');m.replaceWith('['+label+']')})
   inert.content.querySelectorAll('details,summary').forEach((m,i)=>{warnings.push(m.localName+' '+(i+1)+' 已保留内容，折叠结构丢失')})
   inert.content.querySelectorAll('caption').forEach((m,i)=>{
    const p=document.createElement('p');p.append(...m.childNodes)
    const table=m.closest('table');if(table&&table.parentNode)table.parentNode.insertBefore(p,table);else m.replaceWith(p)
    m.remove();warnings.push('caption '+(i+1)+' 已保留为表前段落，表题语义丢失')
   })
   inert.content.querySelectorAll<HTMLElement>('span[style]').forEach(s=>{
    const css=s.style
    const wrap=(tag:string)=>{const mark=document.createElement(tag);mark.append(...s.childNodes);s.append(mark)}
    if(Number(css.fontWeight)>=600||css.fontWeight==='bold')wrap('strong')
    if(css.fontStyle==='italic')wrap('em')
    if(css.textDecorationLine.includes('underline'))wrap('u')
    if(css.textDecorationLine.includes('line-through'))wrap('s')
   })
   const safe=clean.sanitize(inert.innerHTML,{RETURN_DOM:true,ALLOWED_TAGS:'img p div span strong b em i u s del sub sup br blockquote pre code h1 h2 h3 h4 h5 h6 ul ol li table tbody thead tfoot tr td th hr section article main header footer aside mark figure figcaption'.split(' '),ALLOWED_ATTR:['src','alt','rowspan','colspan','data-latex','start','style','aria-label','border','cellspacing','cellpadding','align','width','data-wc-figure','data-wc-id','data-display','data-number','data-wc-xref','data-target'],ALLOW_DATA_ATTR:false,ADD_URI_SAFE_ATTR:['data-latex']})
   if(!safe)throw Error('无法安全解析输入')
   safe.querySelectorAll('img').forEach((img,i)=>{
    if(!/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/]+=*$/.test(img.getAttribute('src')||'')){img.replaceWith('[图片 '+(img.alt||i+1)+']');warnings.push('图片 '+(i+1)+' 未嵌入，请从本地插入')}
   })
   safe.querySelectorAll('[rowspan],[colspan]').forEach(d=>{for(const a of ['rowspan','colspan'])if(d.hasAttribute(a)&&!/^(?:[1-9]|[1-9]\d)$/.test(d.getAttribute(a)!))throw Error('合并范围异常，已拒绝导入')})
   safe.querySelectorAll('table,thead,tbody,tfoot,tr').forEach(sec=>{
    const tag=sec.tagName
    const ok=tag==='TABLE'?/^(THEAD|TBODY|TFOOT|TR)$/:tag==='TR'?/^(TD|TH)$/:/^TR$/
    const stray:Node[]=[]
    sec.childNodes.forEach(n=>{if(n.nodeType===1){if(!ok.test((n as Element).tagName))stray.push(n)}else if(n.nodeType===3&&/\S/.test(n.textContent||''))stray.push(n)})
    if(!stray.length)return
    const table=tag==='TABLE'?sec:sec.closest('table');const p=document.createElement('p')
    stray.forEach(n=>p.append(n))
    if(table&&table.parentNode)table.parentNode.insertBefore(p,table);else if(sec.parentNode)sec.parentNode.insertBefore(p,sec)
    warnings.push('表格内游离内容已移至表前段落，请复核')
   })
   safe.querySelectorAll('[data-latex]').forEach(d=>{
    if(d.tagName==='SPAN'&&d.textContent?.trim()&&d.textContent.trim()!==d.getAttribute('data-latex')?.trim()){d.after(document.createTextNode('〔原文：'+d.textContent+'〕'));warnings.push('公式源码与展示文本不同，已在公式后保留原文，请复核')}
    if(d.tagName!=='SPAN'){const span=document.createElement('span');span.dataset.latex=d.getAttribute('data-latex')!;d.removeAttribute('data-latex');d.append(span);warnings.push('非行内数学属性已追加为公式，请核对重复内容')}
   })
   const slice=PMParser.fromSchema(schema).parseSlice(safe)
   {let max=0;(function walk(v:unknown,dep:number){if(dep>max)max=dep;if(dep>512)throw Error('内容嵌套过深，请分章导入');if(Array.isArray(v)){for(const x of v)walk(x,dep+1)}else if(v&&typeof v==='object'){for(const k in v)walk((v as Record<string,unknown>)[k],dep+1)}})(slice.content.toJSON(),0)}
   if(!slice.size)throw Error('缺少可编辑内容，已取消导入')
   let brokenTable=false
   slice.content.forEach(n=>{const role=(n.type.spec as {tableRole?:string}).tableRole;if(role&&role!=='table')brokenTable=true})
   if(brokenTable)throw Error('表格结构异常，已拒绝导入')
   warnings.push('仅转换支持的结构，图片、链接、样式及未标注的数学语义可能丢失。原始输入保存在本地版本中。')
   let tr=view.state.tr
   if(atCoords){
    const coords=view.posAtCoords(atCoords)
    tr=closeHistory(tr)
    const $pos=tr.doc.resolve(Math.max(0,Math.min(coords?coords.pos:0,tr.doc.content.size)))
    tr.setSelection(TextSelection.near($pos))
   }
   tr.replaceSelection(slice)
   view.dispatch(tr)
  }else if(text){view.pasteText(text);if(html)warnings.push('纯文本模式已移除格式')}
  else throw Error('无可导入文本')
  view.focus()
  // BUG-008：ingest 后立即强制内核消费挂起的 DOM 变更并同步选区，使紧随其后的
  // 键盘输入不会与异步选区重定位竞态。用真实 Shift keydown（内核 keydown 处理器
  // 内部执行 forceFlush，且 Shift 不触发任何编辑命令），只经公开 dispatchEvent。
  view.dispatchEvent(new KeyboardEvent('keydown',{key:'Shift',keyCode:16,bubbles:true}))
  view.focus()
  // F4：结束本次导入的撤销分组，紧随的编辑不会与整次导入一起被撤销。
  view.dispatch(view.state.tr.setMeta('closeHistory',true))
  return warnings
 }

 // ---- EditorAPI 命令 ----
 function insertText(t:string){if(typeof t!=='string')throw Error('insertText 需要字符串');run(view.state.tr.insertText(t),'input')}
 function insertNode(node:WenDocNode){
  if(!node||typeof node.type!=='string')throw Error('insertNode 需要 WenDoc 节点')
  const pm=build(node,'block');if(!pm)return
  if(pm.isInline){run(view.state.tr.replaceSelectionWith(pm));return}
  const {end}=blockRange(view.state.doc,cursorBlock())
  const tr=view.state.tr.insert(end,pm)
  tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(end+1,tr.doc.content.size)),1))
  run(tr)
 }
 function insertMath(latex:string,display=false){
  const json:WenDocNode={type:'math',attrs:{latex,display,id:wcId()}}
  const pm=build(json,'inline')!
  if(display){const tr=view.state.tr.replaceSelectionWith(pm);run(tr);return}
  const {end,node}=blockRange(view.state.doc,cursorBlock())
  if(node.contentMatchAt(node.childCount).matchType(schema.nodes.math))run(view.state.tr.insert(end-1,pm))
  else insertNode({type:'paragraph',content:[json]})
 }
 function insertImage(src:string,alt=''){insertNode({type:'paragraph',content:[{type:'image',attrs:{src,alt,id:wcId()}}]})}
 /** 工具栏「图片」：与旧版 replaceSelectionWith(image) 完全同语义（行内落点插入）。 */
 function insertImageInline(src:string,alt:string){
  run(view.state.tr.replaceSelectionWith(schema.nodes.image.create({src,alt})));view.focus()
 }
 function insertTable(rows=3,cols=3){
  const cell=():WenDocNode=>({type:'table_cell',attrs:{colspan:1,rowspan:1},content:[{type:'paragraph'}]})
  const row=():WenDocNode=>({type:'table_row',content:Array.from({length:cols},cell)})
  insertNode({type:'table',content:Array.from({length:rows},row)})
 }
 function setHeading(level:number){
  const {start,end,node}=blockRange(view.state.doc,cursorBlock())
  if(!node.isTextblock)return
  run(view.state.tr.setBlockType(start+1,end-1,schema.nodes.heading,{level}))
 }
 function applyMark(mark:string,on=true){
  const mt=schema.marks[mark];if(!mt)return
  const sel=view.state.selection
  let from:number,to:number
  if(sel.empty){const r=blockRange(view.state.doc,cursorBlock());from=r.start+1;to=r.end-1}else{from=sel.from;to=sel.to}
  run(on?view.state.tr.addMark(from,to,mt.create()):view.state.tr.removeMark(from,to,mt.create()))
 }
 function moveBlock(from:number,to:number){
  const doc=view.state.doc
  if(from<0||from>=doc.childCount)return
  const {start,end,node}=blockRange(doc,from)
  const tr=view.state.tr.delete(start,end)
  const idx=Math.max(0,Math.min(tr.doc.childCount,to))
  let pos=0;for(let k=0;k<idx;k++)pos+=tr.doc.child(k).nodeSize
  tr.insert(pos,node)
  tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(pos+1,tr.doc.content.size)),1))
  run(tr,'reorder')
 }
 function deleteBlock(index:number){
  const doc=view.state.doc
  if(index<0||index>=doc.childCount)return
  const {start,end}=blockRange(doc,index)
  const tr=view.state.tr.delete(start,end)
  if(!tr.doc.childCount)tr.insert(0,schema.nodes.paragraph.create())
  tr.setSelection(TextSelection.near(tr.doc.resolve(Math.max(0,Math.min(tr.mapping.map(view.state.selection.head),tr.doc.content.size))),1))
  run(tr)
 }
 const setTitle=(t:string)=>{meta.title=t;emit('meta',()=>({doc:getDocument()}));emit('change',()=>({doc:getDocument()}))}
 const setNotes=(t:string)=>{meta.notes=t;emit('meta',()=>({doc:getDocument()}));emit('change',()=>({doc:getDocument()}))}
 function loadDocument(d:WenDoc){
  if(!d||!d.body||d.body.type!=='doc')throw Error('loadDocument 需要 WenDoc（body.type=doc）')
  const prevDoc=view.state.doc
  meta={id:d.id??'',rev:d.rev??0,title:d.title??'',notes:d.notes??'',sources:clone(d.sources||[]),loss:d.loss??''}
  extras={};for(const k of Object.keys(d))if(!KNOWN_META.has(k))extras[k]=clone((d as unknown as Record<string,unknown>)[k])
  const body=build(d.body as WenDocNode,'block')
  if(!body)throw Error('loadDocument：body 构建失败')
  body.check()
  view.updateState(makeState(body))
  // 打开/回退后重算编号与 xref 解析（旧版本可能缺 id/number）；账本保留原始 JSON，
  // 被编号引擎更新的节点从 PM 重映射，未编辑子树逐字还原。
  const nr=renumber(view.state)
  if(nr){nr.setMeta('wcNumbers',true);nr.setMeta('addToHistory',false);view.dispatch(nr)}
  emit('load',()=>({doc:getDocument()}))
  // 初始化装载（空文档）不算编辑；真实换文档发 change（与契约测试口径一致）。
  if(prevDoc.childCount||prevDoc.textContent)emit('change',()=>({doc:getDocument()}))
 }
 function setSelection(sel:Selection){
  if(!sel||!sel.anchor||!sel.head)throw Error('setSelection 需要 {anchor,head}')
  const doc=view.state.doc
  const a=wenToPos(doc,sel.anchor.block,sel.anchor.offset),h=wenToPos(doc,sel.head.block,sel.head.offset)
  let s;try{s=TextSelection.create(doc,a,h)}catch{s=textSelAt(doc,h)}
  view.dispatch(view.state.tr.setSelection(s))
 }
 function setCursor(block:number,offset=0){view.dispatch(view.state.tr.setSelection(textSelAt(view.state.doc,wenToPos(view.state.doc,block,offset))))}

 // ---- 扩展面：章节 / 块 / 故事板 ----
 function getChapters():Chapter[]{
  const out:Chapter[]=[]
  view.state.doc.forEach((n,off)=>{if(n.type.name==='heading'&&n.attrs.level===1)out.push({block:pmToWen(view.state.doc,off).block,endBlock:0,label:n.textContent||'无标题'})})
  for(let i=0;i<out.length;i++)out[i].endBlock=i+1<out.length?out[i+1].block:view.state.doc.childCount
  return out
 }
 function activeChapter():number{
  const b=cursorBlock(),cs=getChapters()
  let a=-1;for(let i=0;i<cs.length;i++)if(b>=cs[i].block&&b<cs[i].endBlock)a=i
  return a
 }
 function moveChapter(from:number,to:number,toEnd=false){
  const cs=getChapters()
  if(!Number.isInteger(from)||from<0||from>=cs.length)return
  if(toEnd){if(from===cs.length-1)return}else if(!Number.isInteger(to)||to<0||to>=cs.length||from===to)return
  const doc=view.state.doc
  const posOf=(b:number)=>b>=doc.childCount?doc.content.size:blockRange(doc,b).start
  const s=posOf(cs[from].block),e=posOf(cs[from].endBlock)
  const tr=closeHistory(view.state.tr)
  const frag=tr.doc.slice(s,e).content
  tr.delete(s,e)
  const target=toEnd?tr.doc.content.size:tr.mapping.map(from<to?posOf(cs[to].endBlock):posOf(cs[to].block))
  tr.insert(target,frag)
  view.dispatch(tr)
 }
 function getBlocks(fromBlock=0,toBlock=view.state.doc.childCount):BlockInfo[]{
  const out:BlockInfo[]=[]
  view.state.doc.forEach((n,off)=>{const b=pmToWen(view.state.doc,off).block;if(b>=fromBlock&&b<toBlock)out.push({block:b})})
  return out
 }
 function blockHtml(block:number):string{
  const {node}=blockRange(view.state.doc,block)
  const host=document.createElement('div');host.append(DOMSerializer.fromSchema(schema).serializeNode(node))
  return host.innerHTML
 }
 function scrollToBlock(block:number,align:'start'|'center'='center'){
  const {start}=blockRange(view.state.doc,block)
  const dom=view.nodeDOM(start) as HTMLElement|null
  if(!dom)return
  // 滚动容器 = 最近的可滚动祖先（#canvas），不依赖 window 滚动（窗口本身不滚）。
  let sc:HTMLElement|null=dom.parentElement
  while(sc&&sc.scrollHeight<=sc.clientHeight+1)sc=sc.parentElement
  if(sc){
   const dr=dom.getBoundingClientRect(),sr=sc.getBoundingClientRect()
   const top=sc.scrollTop+(dr.top-sr.top)-(align==='start'?12:Math.max(12,(sc.clientHeight-dr.height)/2))
   sc.scrollTo({top:Math.max(0,top),behavior:'smooth'})
  }else try{dom.scrollIntoView({block:align})}catch{}
 }
 function splitBlock(block:number,cut?:number){
  const {start,node}=blockRange(view.state.doc,block)
  const size=node.nodeSize
  if(node.childCount>1&&node.type.name!=='code_block'){
   const tr=closeHistory(view.state.tr);const parts:PMNode[]=[]
   node.forEach(child=>{if(child.isBlock)parts.push(child);else parts.push(schema.nodes.paragraph.create(null,child))})
   tr.replaceWith(start,start+size,parts);view.dispatch(tr);return
  }
  if(node.type.name==='code_block'){
   const lines=(node.textContent||'').split('\n');if(lines.length<2)return
   const k=cut??Math.floor(lines.length/2)
   if(!Number.isInteger(k)||k<1||k>=lines.length)throw Error('行号无效')
   const tr=closeHistory(view.state.tr)
   tr.replaceWith(start,start+size,[schema.nodes.code_block.create(null,schema.text(lines.slice(0,k).join('\n'))),schema.nodes.code_block.create(null,schema.text(lines.slice(k).join('\n')))])
   view.dispatch(tr);return
  }
  const text=node.textContent||'';if(text.length<2)return
  const k=cut??Math.floor(text.length/2)
  if(!Number.isInteger(k)||k<1||k>=text.length)throw Error('位置无效')
  const tr=closeHistory(view.state.tr)
  const type=node.type.name==='heading'?schema.nodes.paragraph:node.type
  const attrs=node.type.name==='heading'?null:node.attrs
  tr.replaceWith(start,start+size,[type.create(attrs,schema.text(text.slice(0,k))),schema.nodes.paragraph.create(null,schema.text(text.slice(k)))])
  view.dispatch(tr)
 }
 function mergeBlocks(a:number,b:number){
  const A=blockRange(view.state.doc,a),B=blockRange(view.state.doc,b)
  const tr=closeHistory(view.state.tr)
  if(A.node.type.name===B.node.type.name&&A.node.type.name!=='code_block'){
   const merged=A.node.type.create(A.node.attrs,A.node.content.append(B.node.content))
   tr.replaceWith(A.start,B.end,merged)
  }else if(A.node.type.name==='code_block'&&B.node.type.name==='code_block'){
   const merged=schema.nodes.code_block.create(null,schema.text((A.node.textContent||'')+'\n'+(B.node.textContent||'')))
   tr.replaceWith(A.start,B.end,merged)
  }else{
   const merged=schema.nodes.layout.create(null,[A.node,B.node])
   tr.replaceWith(A.start,B.end,merged)
  }
  view.dispatch(tr)
 }
 function blockMeta(block:number){
  const {node}=blockRange(view.state.doc,block)
  return {type:node.type.name,childCount:node.childCount,text:node.textContent||'',level:node.type.name==='heading'?Number(node.attrs.level):null}
 }
 /** 全文替换（同一格式内）：收集全部命中位置后倒序替换，单事务=一个撤销步。 */
 function replaceAll(from:string,to:string){
  if(!from)return
  const tr=view.state.tr,positions:number[]=[]
  tr.doc.descendants((n,p)=>{if(n.text)for(let i=n.text.indexOf(from);i>=0;i=n.text.indexOf(from,i+from.length))positions.push(p+i)})
  for(const p of positions.reverse())tr.insertText(to,p,p+from.length)
  view.dispatch(tr)
 }
 /** 合并章节：标题(h1)+正文逐篇追加到文末；结果过大显式拒绝（与 /save 同口径）。 */
 function appendChapters(chapters:{title:string,body:unknown}[]){
  const tr=view.state.tr
  for(const c of chapters){
   const doc=schema.nodeFromJSON(c.body);doc.check()
   tr.insert(tr.doc.content.size,schema.nodes.heading.create({level:1},schema.text(c.title)))
   tr.insert(tr.doc.content.size,doc.content)
  }
  if(new Blob([JSON.stringify(tr.doc.toJSON())]).size>24000000)throw Error('合并结果过大，请分卷')
  view.dispatch(tr)
 }

 // ---- 扩展面：阅读选区 ----
 const hasSelection=()=>!view.state.selection.empty
 function selectionRect():SelRect|null{
  const domSel=window.getSelection();if(!domSel||domSel.rangeCount===0||domSel.isCollapsed)return null
  const r=domSel.getRangeAt(0).getBoundingClientRect();if(!r.width&&!r.height)return null
  return {left:r.left,top:r.top,width:r.width,height:r.height,bottom:r.bottom}
 }
 function highlightSelection(){const s=view.state.selection;if(s.empty)return;view.dispatch(view.state.tr.addMark(s.from,s.to,schema.marks.mark.create()))}
 const selectedText=()=>{const s=view.state.selection;return view.state.doc.textBetween(s.from,s.to,' ').trim()}
 function selectedHtml():string{
  const s=view.state.selection;const slice=view.state.doc.slice(s.from,s.to)
  const host=document.createElement('div');host.append(DOMSerializer.fromSchema(schema).serializeFragment(slice.content))
  return host.innerHTML
 }
 const selectionBlock=()=>pmToWen(view.state.doc,view.state.selection.from).block
 function setSelectionBlock(block:number){const {start}=blockRange(view.state.doc,block);view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(start))))}

 // ---- 扩展面：工具栏（选区感知） ----
 function toggleMarkCmd(mark:string){const mt=schema.marks[mark];if(mt){toggleMark(mt)(view.state,view.dispatch);view.focus()}}
 function setParagraph(){setBlockType(schema.nodes.paragraph)(view.state,view.dispatch);view.focus()}
 // ---- 03 母版段落/字体命令（经样式 attrs / marks，单事务可撤销） ----
 function mergeStyle(old:string|null,patch:Record<string,string|null>):string|null{
  const decls=new Map<string,string>()
  for(const part of filterStyle(old||'').css.split(';')){
   const i=part.indexOf(':');if(i>0)decls.set(part.slice(0,i).trim(),part.slice(i+1).trim())
  }
  for(const [k,v] of Object.entries(patch)){if(v===null)decls.delete(k);else decls.set(k,v)}
  const css=[...decls].map(([k,v])=>k+':'+v).join(';')
  return filterStyle(css).css||null
 }
 function setAlign(align:'left'|'center'|'right'|'justify'){
  const tr=view.state.tr
  let changed=false
  view.state.doc.nodesBetween(view.state.selection.from,view.state.selection.to,(n,pos)=>{
   if(!n.isTextblock)return
   const style=mergeStyle(n.attrs.style as string|null,{'text-align':align})
   tr.setNodeMarkup(pos,undefined,{...n.attrs,style})
   changed=true
  })
  if(changed)view.dispatch(tr)
  view.focus()
 }
 function indent(delta:1|-1){
  const tr=view.state.tr
  let changed=false
  view.state.doc.nodesBetween(view.state.selection.from,view.state.selection.to,(n,pos)=>{
   if(!n.isTextblock)return
   const cur=parseFloat(/(?:^|;)\s*margin-left:\s*([\d.]+)px/.exec(String(n.attrs.style||''))?.[1]||'0')
   const next=Math.max(0,Math.min(240,cur+delta*32))
   const style=mergeStyle(n.attrs.style as string|null,{'margin-left':next?next+'px':null})
   tr.setNodeMarkup(pos,undefined,{...n.attrs,style})
   changed=true
  })
  if(changed)view.dispatch(tr)
  view.focus()
 }
 function setColorMark(mark:'textColor'|'highlightColor',color:string|null){
  const mt=schema.marks[mark]
  const sel=view.state.selection
  let from:number,to:number
  if(sel.empty){const r=blockRange(view.state.doc,cursorBlock());from=r.start+1;to=r.end-1}else{from=sel.from;to=sel.to}
  if(from>=to)return
  const tr=view.state.tr.removeMark(from,to,mt)
  if(color!==null){
   if(!COLOR_RE.test(color))throw Error('颜色格式无效')
   view.dispatch(tr.addMark(from,to,mt.create({color:color.toLowerCase()})))
  }else view.dispatch(tr)
  view.focus()
 }
 const setTextColor=(c:string|null)=>setColorMark('textColor',c)
 const setHighlight=(c:string|null)=>setColorMark('highlightColor',c)
 function clearFormatting(){
  const sel=view.state.selection
  let from:number,to:number
  if(sel.empty){const r=blockRange(view.state.doc,cursorBlock());from=r.start+1;to=r.end-1}else{from=sel.from;to=sel.to}
  const tr=view.state.tr
  for(const name of Object.keys(schema.marks))if(name!=='wen_raw_mark')tr.removeMark(from,to,schema.marks[name])
  view.state.doc.nodesBetween(from,to,(n,pos)=>{
   if(n.isTextblock&&n.attrs.style){
    const style=mergeStyle(n.attrs.style as string|null,{'text-align':null,'margin-left':null,'text-indent':null})
    tr.setNodeMarkup(pos,undefined,{...n.attrs,style})
   }
  })
  view.dispatch(tr);view.focus()
 }
 // 格式刷：捕获光标/选区首字符的 marks + 所在块样式，应用到目标选区（单事务）。
 let brush:{marks:readonly Mark[],style:string|null}|null=null
 function captureFormat():boolean{
  const sel=view.state.selection
  const $from=sel.$from
  const nodeAfter=view.state.doc.resolve(sel.from).nodeAfter
  const marks=nodeAfter?.marks.length?nodeAfter.marks:$from.marks()
  const block=$from.depth>0?$from.node(-1):null
  brush={marks:marks||[],style:block&&'style' in block.attrs?(block.attrs.style as string|null):null}
  return true
 }
 function applyCapturedFormat():boolean{
  if(!brush)return false
  const sel=view.state.selection
  if(sel.empty)return false
  const tr=view.state.tr
  for(const name of Object.keys(schema.marks))if(name!=='wen_raw_mark')tr.removeMark(sel.from,sel.to,schema.marks[name])
  for(const m of brush.marks)tr.addMark(sel.from,sel.to,m)
  view.state.doc.nodesBetween(sel.from,sel.to,(n,pos)=>{
   if(n.isTextblock&&'style' in n.attrs)tr.setNodeMarkup(pos,undefined,{...n.attrs,style:brush!.style})
  })
  view.dispatch(tr);view.focus()
  brush=null
  return true
 }
 function setBlockquote(){wrapIn(schema.nodes.blockquote)(view.state,view.dispatch);view.focus()}
 function setCodeBlock(){setBlockType(schema.nodes.code_block)(view.state,view.dispatch);view.focus()}
 function addRow(){addRowAfter(view.state,view.dispatch);view.focus()}
 function addColumn(){addColumnAfter(view.state,view.dispatch);view.focus()}
 function insertFigure(src:string,alt:string,caption:string){
  const n=schema.nodes
  const fig=n.figure.create({id:wcId()},[n.paragraph.create(null,n.image.create({src,alt})),n.figcaption.createAndFill(null,caption?schema.text(caption):undefined)!])
  const tr=view.state.tr.replaceSelectionWith(fig)
  let pos=-1;tr.doc.descendants((nd,p)=>{if(nd===fig){pos=p;return false}})
  if(pos>=0){const after=pos+fig.nodeSize;if(after>=tr.doc.content.size)tr.insert(tr.doc.content.size,n.paragraph.create());tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(after,tr.doc.content.size)),1))}
  view.dispatch(tr);view.focus()
 }
 function listXrefTargets():XrefTarget[]{
  xrefTokens=[];const out:XrefTarget[]=[]
  view.state.doc.descendants((n,pos)=>{
   if(n.type.name==='math'&&n.attrs.display){xrefTokens.push({pos,node:n});out.push({token:xrefTokens.length-1,label:'式 ('+(n.attrs.number??'?')+')　'+String(n.attrs.latex).slice(0,30)})}
   else if(n.type.name==='figure'){xrefTokens.push({pos,node:n});out.push({token:xrefTokens.length-1,label:'图 '+(n.attrs.number??'?')+'　'+(n.textContent||'').slice(0,30)})}
   else if(n.type.name==='heading'){xrefTokens.push({pos,node:n});out.push({token:xrefTokens.length-1,label:'H'+n.attrs.level+'　'+(n.textContent||'无标题').slice(0,30)})}
  })
  return out
 }
 function insertXrefByToken(token:number){
  const it=xrefTokens[token];if(!it)throw Error('目标编号无效')
  let tr=view.state.tr
  let target=it.node.attrs.id as string|null
  if(typeof target!=='string'||!WC_ID_RE.test(target)){target=wcId();tr=tr.setNodeMarkup(it.pos,undefined,{...it.node.attrs,id:target})}
  view.dispatch(tr.replaceSelectionWith(schema.nodes.xref.create({target})));view.focus()
 }

 // ---- 扩展面：序列化 / 渲染 / 追加 ----
 function serializeDoc():HTMLElement{const main=document.createElement('main');main.append(DOMSerializer.fromSchema(schema).serializeFragment(view.state.doc.content));return main}
 function renderBody(body:unknown):HTMLElement{const node=schema.nodeFromJSON(body);node.check();const main=document.createElement('main');main.append(DOMSerializer.fromSchema(schema).serializeFragment(node.content));return main}
 /** 素材原文预览：与 ingest 同一净化白名单 + KaTeX 表现层渲染（只读，不改编辑器）。 */
 function safeFragment(html:string):HTMLElement{
  const host=document.createElement('div')
  host.innerHTML=String(clean.sanitize(html,{ALLOWED_TAGS:'img p div span strong b em i u s del sub sup br blockquote pre code h1 h2 h3 h4 h5 h6 ul ol li table tbody thead tfoot tr td th hr section article main header footer aside mark figure figcaption'.split(' '),ALLOWED_ATTR:['src','alt','rowspan','colspan','data-latex','start','style','aria-label','border','cellspacing','cellpadding','align','width','data-wc-figure','data-wc-id','data-display','data-number','data-wc-xref','data-target'],ALLOW_DATA_ATTR:false,ADD_URI_SAFE_ATTR:['data-latex']}))
  host.querySelectorAll('img').forEach(img=>{if(!/^data:image\/(png|jpeg|webp);base64,/.test(img.getAttribute('src')||''))img.remove()})
  host.querySelectorAll('[data-latex]').forEach(d=>{
   try{katex.render(String(d.getAttribute('data-latex')),d as HTMLElement,{trust:false,maxExpand:300,maxSize:20,displayMode:d.getAttribute('data-display')==='1',throwOnError:false})}catch{}
  })
  return host
 }
 function appendHtml(body:unknown,html:string):unknown{
  const node=schema.nodeFromJSON(body);node.check()
  const host=document.createElement('div');host.innerHTML=String(clean.sanitize(html,{ALLOWED_TAGS:'img p div span strong b em i u s del sub sup br blockquote pre code h1 h2 h3 h4 h5 h6 ul ol li table tbody thead tfoot tr td th hr section article main header footer aside mark figure figcaption'.split(' '),ALLOWED_ATTR:['src','alt','rowspan','colspan','data-latex','start','style','aria-label','border','cellspacing','cellpadding','align','width','data-wc-figure','data-wc-id','data-display','data-number','data-wc-xref','data-target'],ALLOW_DATA_ATTR:false,ADD_URI_SAFE_ATTR:['data-latex']}))
  const slice=PMParser.fromSchema(schema).parseSlice(host)
  const st=EditorState.create({schema,doc:node})
  const tr=st.tr.insert(st.doc.content.size,slice.content)
  return tr.doc.toJSON()
 }
 function stats():BlockStats{
  const meta:[string,string][]=[['章节','heading'],['公式','math'],['代码','code_block'],['表格','table'],['图片','image']]
  const counts:Record<string,number>={},firstBlock:Record<string,number>={}
  view.state.doc.descendants((n,pos)=>{for(const[label,type]of meta)if(n.type.name===type){counts[label]=(counts[label]||0)+1;if(!(label in firstBlock))firstBlock[label]=pmToWen(view.state.doc,pos).block}})
  return {counts,firstBlock}
 }
 function getHeadings():Heading[]{
  const out:Heading[]=[]
  view.state.doc.descendants((n,pos)=>{if(n.type.name==='heading')out.push({block:pmToWen(view.state.doc,pos).block,level:Number(n.attrs.level),label:n.textContent||'无标题'})})
  return out
 }

 const api:WenEditor={
  apiVersion:API_VERSION,
  capabilities:()=>({...CAPABILITIES}),
  getDocument,loadDocument,
  insertText,insertNode,insertMath,insertImage,insertTable,setHeading,applyMark,
  moveBlock,deleteBlock,setTitle,setNotes,
  undo:()=>undo(view.state,view.dispatch),redo:()=>redo(view.state,view.dispatch),
  canUndo:()=>undoDepth(view.state)>0,canRedo:()=>redoDepth(view.state)>0,
  getSelection,setSelection,getCursor:()=>pmToWen(view.state.doc,view.state.selection.head),setCursor,
  on(ev,fn){if(!listeners.has(ev))listeners.set(ev,new Set());listeners.get(ev)!.add(fn);return ()=>listeners.get(ev)?.delete(fn)},
  execCommand(cmd,args={}){
   const map:Record<string,()=>unknown>={insertText:()=>insertText(args.text as string),insertMath:()=>insertMath(args.latex as string,args.display as boolean),insertImage:()=>insertImage(args.src as string,args.alt as string),insertTable:()=>insertTable(args.rows as number,args.cols as number),heading:()=>setHeading(args.level as number),mark:()=>applyMark(args.mark as string,args.on as boolean),moveBlock:()=>moveBlock(args.from as number,args.to as number),deleteBlock:()=>deleteBlock(args.index as number),title:()=>setTitle(args.title as string),undo:()=>undo(view.state,view.dispatch),redo:()=>redo(view.state,view.dispatch)}
   const fn=map[cmd];if(!fn)throw Error('未知命令: '+cmd);return fn()
  },
  destroy(){view.destroy();listeners.clear()},
  dom:view.dom,
  focus:()=>view.focus(),
  ingest,
  getChapters,activeChapter,moveChapter,
  getBlocks,blockHtml,scrollToBlock,splitBlock,mergeBlocks,blockMeta,replaceAll,appendChapters,
  setPasteMode:(plainText:boolean)=>{pastePlain=plainText},
  hasSelection,selectionRect,highlightSelection,selectedText,selectedHtml,selectionBlock,setSelectionBlock,
  toggleMark:toggleMarkCmd,setParagraph,setBlockquote,setCodeBlock,addRow,addColumn,insertFigure,
  setAlign,indent,setTextColor,setHighlight,clearFormatting,captureFormat,applyCapturedFormat,
  listXrefTargets,insertXrefByToken,
  serializeDoc,renderBody,appendHtml,safeFragment,
  stats,getHeadings,docTextLength:()=>view.state.doc.textContent.length,
  docText:()=>view.state.doc.textContent,
  insertImageInline,
  onMathEdit:cb=>{onMathEditCb=cb},onMaterialDrop:cb=>{onMaterialDropCb=cb},onDropBlocked:cb=>{onDropBlockedCb=cb},
  onIngestError:cb=>{onIngestErrorCb=cb},
  onPasteIngest:cb=>{onPasteIngestCb=cb},
 }
 if(options.initial)loadDocument(options.initial)
 return api
}
