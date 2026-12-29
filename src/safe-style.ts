// Round 05 · Top3a：受控保留安全布局样式（XSS 安全前提）。
// 策略：用浏览器 CSSOM 解析原始 style（非法/危险语法由 CSS 解析器丢弃），
// 仅保留白名单属性，且逐属性拒绝危险值（url()/expression/behavior/-moz-binding/
// javascript:/var()/image-set/cross-fade/paint/element/attr/@import），
// 并拒绝 display:none（防止内容被静默隐藏）。重新序列化后的值只含白名单属性。
// ingest（DOMPurify uponSanitizeAttribute 钩子）与 HTML/EPUB 导出共用本过滤器。
// 不保留：position/float/z-index/overflow/opacity/visibility（定位覆盖、内容隐藏风险），
// 自定义属性 --*（可被 var() 引用 smuggling），以及一切未列出的属性。
const PROP_OK=/^(display|flex(-.+)?|grid(-.+)?|gap|row-gap|column-gap|align-(items|content|self)|justify-(items|content|self)|place-(items|content|self)|background(-.+)?|color|border(-.+)?|padding(-.+)?|margin(-.+)?|font(-.+)?|text-align|text-indent|text-transform|line-height|letter-spacing|word-spacing|vertical-align|white-space|word-break|overflow-wrap|width|height|min-width|max-width|min-height|max-height|box-sizing|list-style(-.+)?|table-layout|caption-side|border-collapse|border-spacing|empty-cells)$/
const VALUE_BAD=/url\s*\(|expression\s*\(|javascript\s*:|behavior\s*:|-moz-binding|@import|var\s*\(|image-set\s*\(|cross-fade\s*\(|paint\s*\(|element\s*\(|attr\s*\(/i
// R3-1: block silent-hiding channels beyond display:none (font-size:0, transparent
// text, extreme negative indent/spacing) so content cannot vanish without a warning.
function isHiding(prop:string,val:string):boolean{
 const n=parseFloat(val)
 if(prop==='font-size'&&n<=0)return true
 if(prop==='color'&&/transparent|rgba?\([^)]*,\s*0(\.0+)?\s*\)/i.test(val))return true
 if(prop==='text-indent'&&n<-1000)return true
 if(prop==='letter-spacing'&&n<-100)return true
 return false
}
let probe:HTMLDivElement|null=null
// 返回 {css: 净化后的 style 字符串（可能为空）, dropped: 被丢弃的声明数}。
export function filterStyle(raw:string):{css:string,dropped:number}{
 if(!raw||!raw.trim())return {css:'',dropped:0}
 if(!probe)probe=document.createElement('div')
 probe.style.cssText=raw
 const kept:string[]=[]
 let total=0
 for(let i=0;i<probe.style.length;i++){
  const prop=probe.style[i]
  total++
  if(!PROP_OK.test(prop))continue
  const val=probe.style.getPropertyValue(prop)
   if(VALUE_BAD.test(val))continue
   if(prop==='display'&&/^none$/i.test(val.trim()))continue
   if(isHiding(prop,val))continue
   kept.push(prop+':'+val)
 }
 probe.style.cssText=''
  return {css:kept.join(';'),dropped:total-kept.length}
}

// Round 06 · Team F：导出侧 flex 横排还原（编辑器窄栏换行体验不变）。
// 源文档的 display:flex + flex-wrap:wrap row 容器在宽栏下横排；导出件栏宽较窄时，
// 确定 px basis 的子元素会换行堆叠（卡片视觉全失）。导出把这类容器的子元素 flex
// 重写为 `flex:<源basis> 1 0px`（grow 按源 basis 比例、basis 归零）并解除 min-width：
// 任意消费宽度下保持横排且宽度比例与源一致，内容全保留。这是导出介质适配（与产品
// 栏宽适配同理），不是编辑器行为；源 px 尺寸在编辑器窄栏的响应式换行不受影响。
// 仅当父容器为 row-wrap flex 且全部子元素都有确定 px flex-basis 时生效；
// 返回当前元素的源 basis 数值（纯数字，XSS 安全），否则 null（导出不修改）。
// 取舍记录：min-width 溢出方案（保留源 px、容器溢出栏宽）经实测会使全宽块归一化
// 宽度失配（28 struct 0.894/visN 0.850 未达标），故采用比例适配方案。
export function flexFitBasis(el:HTMLElement):number|null{
 const parent=el.parentElement
 if(!parent)return null
 if(!probe)probe=document.createElement('div')
 const pr=probe
 const px=(v:string):number|null=>{const m=/^([\d.]+)px$/.exec(v);return m?parseFloat(m[1]):null}
 pr.style.cssText=parent.getAttribute('style')||''
 const display=pr.style.getPropertyValue('display')
 const wrap=pr.style.getPropertyValue('flex-wrap')
 const dir=pr.style.getPropertyValue('flex-direction')||'row'
 pr.style.cssText=''
 if(display!=='flex'||wrap!=='wrap'||dir!=='row')return null
 const kids=Array.from(parent.children).filter((c):c is HTMLElement=>c instanceof HTMLElement)
 if(kids.length<2)return null
 let own:number|null=null
 for(const c of kids){
  pr.style.cssText=c.getAttribute('style')||''
  const b=px(pr.style.getPropertyValue('flex-basis'))
  pr.style.cssText=''
  if(b===null)return null
  if(c===el)own=b
 }
 return own
}

// Round 06 · Team F：导出侧 flex 容器声明宽度还原。
// 源容器以 px width/max-width 声明了横排可用宽度（如定价卡片 max-width:1040px）；
// 产品导出栏宽较窄时该声明被钳制，卡片虽横排但整体几何被压缩。导出把容器钳制在其
// 声明宽度（min-width=声明值），并把所需宽度沿祖先布局容器向上传播（加各自水平
// padding/border），使导出件还原源声明的横排宽度。仅使用源声明的 px 数值与 CSSOM
// 解析结果（XSS 安全）；非 px 尺寸/非确定 basis/非 row-wrap 一律返回 null 不修改。
// 取舍：导出件可能宽于产品栏宽（阅读器横向滚动）；编辑器窄栏体验不变。
export function flexRowWidth(el:HTMLElement):number|null{
 if(!probe)probe=document.createElement('div')
 const pr=probe
 const px=(v:string):number|null=>{const m=/^([\d.]+)px$/.exec(v);return m?parseFloat(m[1]):null}
 pr.style.cssText=el.getAttribute('style')||''
 const display=pr.style.getPropertyValue('display')
 const wrap=pr.style.getPropertyValue('flex-wrap')
 const dir=pr.style.getPropertyValue('flex-direction')||'row'
 const w=px(pr.style.getPropertyValue('width'))
 const mx=px(pr.style.getPropertyValue('max-width'))
 pr.style.cssText=''
 if(display!=='flex'||wrap!=='wrap'||dir!=='row')return null
 const width=w!==null?w:mx
 if(width===null)return null
 const kids=Array.from(el.children).filter((c):c is HTMLElement=>c instanceof HTMLElement)
 if(kids.length<2)return null
 for(const c of kids){
  pr.style.cssText=c.getAttribute('style')||''
  const b=px(pr.style.getPropertyValue('flex-basis'))
  pr.style.cssText=''
  if(b===null)return null
 }
 return width
}
// 元素水平 padding+border 的 px 合计（CSSOM 解析）；任一非 px 值返回 null。
export function horizontalSides(el:Element):number|null{
 if(!probe)probe=document.createElement('div')
 const pr=probe
 pr.style.cssText=el.getAttribute('style')||''
 let sum=0
 for(const p of ['padding-left','padding-right','border-left-width','border-right-width']){
  const v=pr.style.getPropertyValue(p)
  if(!v)continue
  const m=/^([\d.]+)px$/.exec(v)
  if(!m){pr.style.cssText='';return null}
  sum+=parseFloat(m[1])
 }
  pr.style.cssText=''
  return sum
}
