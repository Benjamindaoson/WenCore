import {strToU8,strFromU8,zipSync} from 'fflate'
import {filterStyle,flexFitBasis,flexRowWidth,horizontalSides} from './safe-style'

function xml(s:string) {
  if (/[\x00-\x08\x0B\x0C\x0E-\x1F\uD800-\uDFFF\uFFFE\uFFFF]/u.test(s)) throw Error('含无效 XML 字符，已中止导出')
  return s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
}
const rel='http://schemas.openxmlformats.org/package/2006/relationships'
const xhtml='http://www.w3.org/1999/xhtml'
const w='http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const m='http://schemas.openxmlformats.org/officeDocument/2006/math'
const blocks=/^(p|h[1-6]|pre|div|blockquote|li|ul|ol|table|hr|figure|figcaption)$/
const heading=/^h[1-6]$/
const allowed=/^(p|div|span|h[1-6]|b|strong|i|em|s|u|del|code|pre|blockquote|sub|sup|ul|ol|li|table|thead|tbody|tfoot|tr|td|th|br|hr|figure|figcaption|mark)$/
// Round 05 · Top3a：HTML/EPUB 导出对块级元素受控保留净化后的安全布局样式；
// 行内元素样式仍按原契约简化并告警。其他格式（DOCX/ODT/RTF/LaTeX/Typst/Quarto/MD）不变。
const styleBlocks=/^(p|h[1-6]|pre|div|blockquote|li|ul|ol|table|thead|tbody|tfoot|tr|td|th|figure|figcaption)$/

// Accept only complete, supported presentation trees with matching TeX.
// Unknown nodes cause the whole expression to fall back to its exact source.
const naryOps=new Set(['∑','∏','∐','⋀','⋁','⋂','⋃','⨀','⨁','⨂','⨄','⨆','∫','∬','∭','∮','∯','∰'])
// MathML accent glyph (spacing or combining form) -> OMML combining accent character.
const accents:Record<string,string>={'^':'\u0302','\u02C6':'\u0302','\u0302':'\u0302','~':'\u0303','\u02DC':'\u0303','\u0303':'\u0303','\u02D9':'\u0307','\u0307':'\u0307','\u00A8':'\u0308','\u0308':'\u0308','\u2192':'\u20D7','\u20D7':'\u20D7','\u00AF':'\u0305','\u02C9':'\u0305','\u203E':'\u0305','\u0305':'\u0305','\u00B4':'\u0301','\u0301':'\u0301','\u0060':'\u0300','\u0300':'\u0300','\u02C7':'\u030C','\u030C':'\u030C','\u02D8':'\u0306','\u0306':'\u0306','\u02DA':'\u030A','\u030A':'\u030A','\u2190':'\u20D6','\u20D6':'\u20D6','\u2194':'\u20E1','\u20E1':'\u20E1'}
const moAttr=/^(stretchy|fence|separator|movablelimits|largeop|accent|accentunder|lspace|rspace)$/
// Whitespace and invisible MathML operators (ApplyFunction, InvisibleTimes, separators) carry no glyphs.
const invisible=/^[\s\u2061\u2062\u2063\u200B\uFEFF]*$/
const variants=/^(normal|bold|italic|bold-italic|double-struck|script|fraktur|monospace|sans-serif)$/
// A script/limit node whose base is a single big operator becomes an OMML n-ary.
function naryBase(node:Element):Element|null {
  let b=node.firstElementChild
  if(b&&b.localName==='mrow'&&b.children.length===1)b=b.firstElementChild
  return b&&b.localName==='mo'&&!b.children.length&&naryOps.has(b.textContent||'')?b:null
}
function nativeMath(el:HTMLElement,tex:string,word:boolean):string|null {
  const sem=el.querySelector('math > semantics')
  if(!sem||sem.children.length!==2||sem.lastElementChild?.localName!=='annotation'||
      sem.lastElementChild.textContent!==tex||!sem.firstElementChild) return null
  function convert(node:Element):string|null {
    const tag=node.localName
    if(/^(mi|mn|mo|mtext)$/.test(tag)&&!node.children.length) {
      const text=xml(node.textContent||'')
      const variant=node.getAttribute('mathvariant')
      if(word) {
        // Qwen R1-7: never silently drop delimiter semantics we cannot represent.
        // stretchy accents/arrows are consumed by acc/lim/nary structures elsewhere.
        // Round 06：逗号/分号 separator（KaTeX cases/aligned/元组）在 Word 中以普通
        // 文本 run 呈现（字形保留，Word 公式逗号即普通 run）；其余 separator 字形与
        // fence 仍整体回退，不静默丢弃定界语义（见 qwen-round-02 观察 7 的 m:sepChr 建议）。
        if(tag==='mo'){
          const moText=node.textContent||''
          for(const a of Array.from(node.attributes)){
            if(a.name==='fence'&&a.value==='true')return null
            if(a.name==='separator'&&a.value==='true'){
              if(!((moText===','||moText===';')&&node.attributes.length===1))return null
            }
          }
        }
        const scr:Record<string,string>={'double-struck':'double-struck',script:'script',fraktur:'fraktur',monospace:'monospace','sans-serif':'sans-serif'}
        const sty:Record<string,string>={normal:'p',bold:'b',italic:'i','bold-italic':'bi'}
        let rpr=''
        if(variant) {
          if(scr[variant])rpr+='<m:scr m:val="'+scr[variant]+'"/>'
          else if(sty[variant])rpr+='<m:sty m:val="'+sty[variant]+'"/>'
          else return null
        } else if(tag==='mtext')rpr+='<m:sty m:val="p"/>'
        return '<m:r>'+(rpr?'<m:rPr>'+rpr+'</m:rPr>':'')+'<m:t xml:space="preserve">'+text+'</m:t></m:r>'
      }
      if(variant&&!variants.test(variant))return null
      let attr=variant?' mathvariant="'+variant+'"':''
      if(tag==='mo')for(const a of Array.from(node.attributes))if(moAttr.test(a.name)&&/^[\w.\-]+$/.test(a.value))attr+=' '+a.name+'="'+a.value+'"'
      return '<'+tag+attr+'>'+text+'</'+tag+'>'
    }
    if(tag==='mspace'&&!node.children.length) {
      const width=node.getAttribute('width')
      if(!word)return '<mspace'+(width&&/^[\d.]+em$/.test(width)?' width="'+width+'"':'')+'/>'
      if(!width)return ''
      const em=/^([\d.]+)em$/.exec(width)
      if(!em)return null
      const n=Math.round(parseFloat(em[1])*2)
      return n>0?'<m:r><m:t xml:space="preserve">'+'\u2002'.repeat(n)+'</m:t></m:r>':''
    }
    // Round 06 · Team F：KaTeX 数组环境（pmatrix/bmatrix/Bmatrix/vmatrix/cases/aligned/
    // gathered/array）与 \tag 编号在 MathML 中输出 mtable/mtr/mtd/mstyle（结构经无头
    // Chrome 实测确认）。mstyle 仅 scriptlevel=0 时作透明包装；mtable → OMML m:m
    // （逐列 m:mc/m:mcJc 对齐），EPUB 透传 mtable 并只保留安全数值/对齐属性。
    // mtr/mtd 只在 mtable 内转换；未知属性/非矩形网格一律整体回退，不静默丢弃。
    if(tag==='mstyle') {
      const sl=node.getAttribute('scriptlevel'),ds=node.getAttribute('displaystyle')
      if((sl!==null&&sl!=='0')||(ds!==null&&ds!=='true'&&ds!=='false'))return null
      if(node.attributes.length!==(sl!==null?1:0)+(ds!==null?1:0))return null
      if(Array.from(node.childNodes).some(n=>n.nodeType===3&&!invisible.test(n.textContent||'')))return null
      const mk=Array.from(node.children).map(convert)
      if(mk.includes(null))return null
      if(word)return mk.join('')
      return '<mstyle'+(sl!==null?' scriptlevel="0"':'')+(ds!==null?' displaystyle="'+ds+'"':'')+'>'+mk.join('')+'</mstyle>'
    }
    if(tag==='mtable') {
      if(Array.from(node.childNodes).some(n=>n.nodeType===3&&!invisible.test(n.textContent||'')))return null
      const known=new Set(['columnalign','rowspacing','columnspacing','width'])
      for(const a of Array.from(node.attributes))if(!known.has(a.name))return null
      const rows=Array.from(node.children)
      if(!rows.length||rows.some(r=>r.localName!=='mtr'||r.attributes.length>0))return null
      const grid=rows.map(r=>{
        if(Array.from(r.childNodes).some(n=>n.nodeType===3&&!invisible.test(n.textContent||'')))return null
        const cells=Array.from(r.children)
        return cells.length&&cells.every(c=>c.localName==='mtd')?cells:null
      })
      if(grid.includes(null))return null
      const cols=grid[0]!.length
      if(grid.some(r=>r!.length!==cols))return null
      const ca=node.getAttribute('columnalign')
      let aligns:string[]
      if(ca===null)aligns=Array(cols).fill('center')
      else{
        if(!/^(left|center|right)( (left|center|right))*$/.test(ca))return null
        aligns=ca.split(' ')
        // KaTeX 单列 cases 仍输出 columnalign="left left"（对齐声明多于实际列数）：
        // 截断/末值补齐到实际列数；对齐属呈现属性，不因此回退整式。
        if(aligns.length>cols)aligns=aligns.slice(0,cols)
        while(aligns.length<cols)aligns.push(aligns[aligns.length-1])
      }
      const spacing:string[]=[]
      for(const name of ['rowspacing','columnspacing']){
        const v=node.getAttribute(name)
        if(v!==null){if(!/^[\d.]+(em|ex|px)$/.test(v))return null;spacing.push(name+'="'+v+'"')}
      }
      const tw=node.getAttribute('width')
      if(tw!==null&&!/^[\d.]+(em|ex|px|%)$/.test(tw))return null
      const cells=grid.map(r=>r!.map(c=>{
        for(const a of Array.from(c.attributes))if(a.name!=='width'||!/^[\d.]+(em|ex|px|%)$/.test(a.value))return null
        if(Array.from(c.childNodes).some(n=>n.nodeType===3&&!invisible.test(n.textContent||'')))return null
        const inner=Array.from(c.children).map(convert)
        if(inner.includes(null))return null
        return{inner:inner.join(''),width:c.getAttribute('width')}
      }))
      if(cells.some(r=>r.includes(null)))return null
      if(word){
        const mcs='<m:mcs>'+aligns.map(al=>'<m:mc><m:mcPr><m:count m:val="1"/><m:mcJc m:val="'+al+'"/></m:mcPr></m:mc>').join('')+'</m:mcs>'
        const body=cells.map(r=>'<m:mr>'+r.map(c=>c!.inner?'<m:e>'+c!.inner+'</m:e>':'<m:e/>').join('')+'</m:mr>').join('')
        return '<m:m><m:mPr>'+mcs+'</m:mPr>'+body+'</m:m>'
      }
      const body=cells.map(r=>'<mtr>'+r.map(c=>'<mtd'+(c!.width?' width="'+c!.width+'"':'')+'>'+c!.inner+'</mtd>').join('')+'</mtr>').join('')
      return '<mtable'+(ca!==null?' columnalign="'+ca+'"':'')+(spacing.length?' '+spacing.join(' '):'')+(tw!==null?' width="'+tw+'"':'')+'>'+body+'</mtable>'
    }
    if(tag==='mtr'||tag==='mtd')return null
    if(!/^(mrow|mfrac|msup|msub|msubsup|msqrt|mroot|munder|mover|munderover)$/.test(tag)) return null
    if(tag==='mfrac'&&node.hasAttribute('linethickness')) return null
    if(tag==='mfrac'&&node.hasAttribute('bevelled')) return null
    if(Array.from(node.childNodes).some(n=>n.nodeType===3&&!invisible.test(n.textContent||''))) return null
    const els=Array.from(node.children)
    const op=naryBase(node)
    // Qwen R1-7: fenced \left...\right rows become growing OMML delimiters (m:d),
    // consuming the fence operators instead of dropping their semantics.
    if(word&&tag==='mrow'&&els.length>=2){
      const f=els[0],l=els[els.length-1]
      if(f.localName==='mo'&&l.localName==='mo'&&f.getAttribute('fence')==='true'&&l.getAttribute('fence')==='true'){
        const inner=els.slice(1,-1).map(convert)
        if(inner.includes(null))return null
        return '<m:d><m:dPr><m:begChr m:val="'+xml(f.textContent||'')+'"/><m:endChr m:val="'+xml(l.textContent||'')+'"/><m:grow m:val="1"/></m:dPr><m:e>'+inner.join('')+'</m:e></m:d>'
      }
      // Round 06：cases = 单侧左大括号 fence + 左对齐 mtable（KaTeX 不输出右 fence）。
      // 映射为 endChr 为空的 m:d，保留大括号语义而非回退裸 TeX。
      if(els.length===2&&f.localName==='mo'&&f.getAttribute('fence')==='true'&&f.textContent==='{'&&els[1].localName==='mtable'){
        const inner=convert(els[1])
        if(inner===null)return null
        return '<m:d><m:dPr><m:begChr m:val="{"/><m:endChr m:val=""/><m:grow m:val="1"/></m:dPr><m:e>'+inner+'</m:e></m:d>'
      }
    }
    const kids=els.map((e,idx)=>(word&&op&&idx===0)?'':convert(e))
    if(kids.includes(null)) return null
    const expected:Record<string,number>={mfrac:2,msub:2,msup:2,msubsup:3,mroot:2,munder:2,mover:2,munderover:3}
    if(expected[tag]&&kids.length!==expected[tag]) return null
    if(tag==='mrow'&&!kids.length) return word?'':'<mrow/>'
    if(!kids.length) return null
    if(!word) {
      if(tag==='mrow') {
        let inner=''
        for(const n of Array.from(node.childNodes)) {
          if(n.nodeType===3){const t=n.textContent||'';if(!invisible.test(t))return null;
            // EPUBCheck RSC-005: raw spacing/invisible text is invalid in mrow;
            // thin space becomes mspace, zero-width operators are dropped.
            if(/[   ]/.test(t))inner+='<mspace width="0.167em"/>'}
          else if(n.nodeType===1){const k=convert(n as Element);if(k===null)return null;inner+=k}
        }
        return '<mrow>'+inner+'</mrow>'
      }
      let attr=''
      if((tag==='mover'||tag==='munderover')&&node.getAttribute('accent')==='true')attr+=' accent="true"'
      if((tag==='munder'||tag==='munderover')&&node.getAttribute('accentunder')==='true')attr+=' accentunder="true"'
      return '<'+tag+attr+'>'+kids.join('')+'</'+tag+'>'
    }
    if(tag==='mrow') return kids.join('')
    if(tag==='mfrac') return '<m:f><m:num>'+kids[0]+'</m:num><m:den>'+kids[1]+'</m:den></m:f>'
    if(tag==='msqrt') return '<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>'+kids.join('')+'</m:e></m:rad>'
    if(tag==='mroot') return '<m:rad><m:deg>'+kids[1]+'</m:deg><m:e>'+kids[0]+'</m:e></m:rad>'
    if(op) {
      const under=tag==='msub'||tag==='munder'||tag==='msubsup'||tag==='munderover'
      const over=tag==='msup'||tag==='mover'||tag==='msubsup'||tag==='munderover'
      const loc=(tag==='munder'||tag==='mover'||tag==='munderover')?'undOvr':'subSup'
      return '<m:nary><m:naryPr><m:chr m:val="'+xml(op.textContent||'')+'"/><m:limLoc m:val="'+loc+'"/></m:naryPr>'+
        (under?'<m:sub>'+kids[1]+'</m:sub>':'<m:sub/>')+(over?'<m:sup>'+kids[kids.length-1]+'</m:sup>':'<m:sup/>')+'<m:e/></m:nary>'
    }
    const emptyBase=els[0].localName==='mrow'&&!els[0].children.length
    if(tag==='msub'||tag==='msup'||tag==='msubsup') {
      if(emptyBase) {
        const sub=tag==='msup'?'<m:sub/>':'<m:sub>'+kids[1]+'</m:sub>'
        const sup=tag==='msub'?'<m:sup/>':'<m:sup>'+kids[kids.length-1]+'</m:sup>'
        return '<m:sPre><m:e/>'+sub+sup+'</m:sPre>'
      }
      const name=tag==='msup'?'sSup':tag==='msub'?'sSub':'sSubSup'
      const sub=tag==='msup'?'':'<m:sub>'+kids[1]+'</m:sub>'
      const sup=tag==='msub'?'':'<m:sup>'+kids[kids.length-1]+'</m:sup>'
      return '<m:'+name+'><m:e>'+kids[0]+'</m:e>'+sub+sup+'</m:'+name+'>'
    }
    const limb=els[1].textContent||''
    const groupTop=limb==='\u23DE'||limb==='\u23B4'
    const groupBot=limb==='\u23DF'||limb==='\u23B5'
    if(tag==='mover') {
      if(node.getAttribute('accent')==='true') {
        const ch=accents[limb]
        if(ch)return '<m:acc><m:accPr><m:chr m:val="'+xml(ch)+'"/></m:accPr><m:e>'+kids[0]+'</m:e></m:acc>'
        if(!groupTop)return null
      }
      if(groupTop)return '<m:groupChr><m:groupChrPr><m:chr m:val="'+xml(limb)+'"/><m:pos m:val="top"/><m:vertJc m:val="bot"/></m:groupChrPr><m:e>'+kids[0]+'</m:e></m:groupChr>'
      return '<m:limUpp><m:e>'+kids[0]+'</m:e><m:lim>'+kids[1]+'</m:lim></m:limUpp>'
    }
    if(tag==='munder') {
      if(node.getAttribute('accentunder')==='true'||groupBot)
        return '<m:groupChr><m:groupChrPr><m:chr m:val="'+xml(limb)+'"/><m:pos m:val="bot"/><m:vertJc m:val="top"/></m:groupChrPr><m:e>'+kids[0]+'</m:e></m:groupChr>'
      return '<m:limLow><m:e>'+kids[0]+'</m:e><m:lim>'+kids[1]+'</m:lim></m:limLow>'
    }
    return '<m:limUpp><m:e><m:limLow><m:e>'+kids[0]+'</m:e><m:lim>'+kids[1]+'</m:lim></m:limLow></m:e><m:lim>'+kids[2]+'</m:lim></m:limUpp>'
  }
  const inner=convert(sem.firstElementChild)
  if(!inner) return null
  return word?'<m:oMath xmlns:m="'+m+'">'+inner+'</m:oMath>':
    '<math xmlns="http://www.w3.org/1998/Math/MathML"><semantics>'+inner+
    '<annotation encoding="application/x-tex">'+xml(tex)+'</annotation></semantics></math>'
}

type Picture={id:number,path:string,mime:string,bytes:Uint8Array}
const office='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
function drawing(id:number,width:number,height:number,alt:string) {
  const scale=Math.min(1,576/width,816/height)*9525
  const size='cx="'+Math.max(1,Math.round(width*scale))+'" cy="'+Math.max(1,Math.round(height*scale))+'"'
  return '<w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:r="'+office+'">'+
    '<wp:extent '+size+'/><wp:docPr id="'+id+'" name="Image '+id+'" descr="'+alt+'"/>'+
    '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'+
    '<pic:pic><pic:nvPicPr><pic:cNvPr id="'+id+'" name="Image '+id+'"/><pic:cNvPicPr/></pic:nvPicPr>'+
    '<pic:blipFill><a:blip r:embed="img'+id+'"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'+
    '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext '+size+'/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>'+
    '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>'
}

function bookZip(title:string,body:string,pictures:Picture[]) {
  const manifest=pictures.map(p=>'<item id="img'+p.id+'" href="'+p.path+'" media-type="'+p.mime+'"/>').join('')
  const now=new Date().toISOString().slice(0,19)+'Z'
  const page=(inner:string)=>'<html xmlns="'+xhtml+'" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="zh-CN"><head><title>'+title+'</title></head><body>'+inner+'</body></html>'
  return zipSync({
    mimetype:[strToU8('application/epub+zip'),{level:0}],
    'META-INF/container.xml':strToU8('<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    'book.opf':strToU8('<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:uuid:'+crypto.randomUUID()+'</dc:identifier><dc:title>'+title+'</dc:title><dc:language>zh-CN</dc:language><meta property="dcterms:modified">'+now+'</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="body" href="body.xhtml" media-type="application/xhtml+xml"'+(body.includes('<math ')?' properties="mathml"':'')+'/>'+manifest+'</manifest><spine><itemref idref="body"/></spine></package>'),
    'nav.xhtml':strToU8(page('<nav epub:type="toc"><ol><li><a href="body.xhtml">'+title+'</a></li></ol></nav>')),
    'body.xhtml':strToU8(page(body)),
    ...Object.fromEntries(pictures.map(p=>[p.path,p.bytes]))
  })
}

function wordZip(body:string,pictures:Picture[]) {
  const types=[...new Set(pictures.map(p=>p.mime))].map(mime=>'<Default Extension="'+mime.slice(6)+'" ContentType="'+mime+'"/>').join('')
  const links=pictures.map(p=>'<Relationship Id="img'+p.id+'" Type="'+office+'/image" Target="'+p.path+'"/>').join('')
  return zipSync({
    '[Content_Types].xml':strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+types+'<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    '_rels/.rels':strToU8('<Relationships xmlns="'+rel+'"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/document.xml':strToU8('<w:document xmlns:w="'+w+'"><w:body>'+body+'</w:body></w:document>'),
    'word/_rels/document.xml.rels':strToU8('<Relationships xmlns="'+rel+'">'+links+'</Relationships>'),
    ...Object.fromEntries(pictures.map(p=>['word/'+p.path,p.bytes]))
  })
}

// ---- Round 04 (pubext): ODT / RTF / LaTeX / Typst / Quarto / pdf-paged ----
// Every format reports unsupported or downgraded objects through losses; nothing is dropped silently.
const textModes=new Set(['latex','typst','quarto','odt','rtf'])
function displayMath(el:HTMLElement){return el.classList.contains('katex-display')||el.querySelector('.katex-display')!==null}
function safeHref(el:HTMLElement):string|null{
  const h=(el.getAttribute('href')||'').trim()
  return /^(https?:\/\/|mailto:|#)/i.test(h)?h:null
}
// Same validation as the original DOCX/EPUB image path, factored out for ODT/RTF/Quarto reuse.
function decodeImage(el:HTMLImageElement):{mime:string,bytes:Uint8Array,width:number,height:number}|null{
  const src=el.getAttribute('src')||''
  const width=el.naturalWidth,height=el.naturalHeight
  const data=src.length<=4000030&&/^data:image\/(png|jpeg);base64,([a-zA-Z0-9+/]+={0,2})$/.exec(src)
  if(data&&width&&height&&width*height<=40000000&&data[2].length%4===0){
    const bytes=Uint8Array.from(atob(data[2]),c=>c.charCodeAt(0))
    const signature=data[1]==='png'?[137,80,78,71,13,10,26,10]:[255,216,255]
    if(bytes.length<=3000000&&signature.every((b,i)=>bytes[i]===b))return{mime:'image/'+data[1],bytes,width,height}
  }
  return null
}
type Slot={kind:'cell',cell:HTMLTableCellElement,colspan:number,rowspan:number}|{kind:'cc'}|{kind:'cr'}|{kind:'pad'}
// Grid model with colspan/rowspan occupancy, mirroring the DOCX merge rules.
function tableModel(el:HTMLTableElement):{cols:number,rows:Slot[][]}{
  const active=new Map<number,{width:number,end:number}>()
  let cols=1
  const rows=Array.from(el.rows).map((row,y)=>{
    let x=0
    const slots:Slot[]=[]
    const carry=()=>{
      while(active.has(x)){
        const old=active.get(x)!
        if(old.end===y)active.delete(x)
        for(let j=0;j<old.width;j++)slots.push({kind:'cr'})
        x+=old.width
      }
    }
    for(const c of Array.from(row.cells)){
      carry()
      for(let j=1;j<c.colSpan;j++)if(active.has(x+j))throw Error('表格合并区域重叠')
      if(c.rowSpan>1)active.set(x,{width:c.colSpan,end:y+c.rowSpan-1})
      slots.push({kind:'cell',cell:c,colspan:c.colSpan,rowspan:c.rowSpan})
      x+=c.colSpan
      for(let j=1;j<c.colSpan;j++)slots.push({kind:'cc'})
    }
    carry()
    if([...active.keys()].some(k=>k>=x))throw Error('表格存在缺失单元格')
    cols=Math.max(cols,x)
    return slots
  })
  if(active.size)throw Error('合并单元格跨出表格范围')
  for(const r of rows)while(r.length<cols)r.push({kind:'pad'})
  return{cols,rows}
}
function codeLang(el:HTMLElement):string{
  const code=el.localName==='pre'?el.querySelector('code'):el
  const m=code?/language-([\w+-]+)/.exec(code.className):null
  return m?m[1]:''
}
function fenceFor(raw:string,min:number){
  let n=min
  for(const m of raw.match(/\x60+/g)||[])n=Math.max(n,m.length+1)
  return '\x60'.repeat(n)
}

// LaTeX: escape the ten special characters in one pass.
const latexSpecial:Record<string,string>={'\\':'\\textbackslash{}','{':'\\{','}':'\\}','$':'\\$','&':'\\&','#':'\\#','%':'\\%','_':'\\_','^':'\\textasciicircum{}','~':'\\textasciitilde{}'}
function latexText(s:string){return s.replace(/[\\{}$&#%_^~]/g,c=>latexSpecial[c])}
function latexUrl(s:string){return s.replace(/%/g,'\\%').replace(/#/g,'\\#').replace(/&/g,'\\&').replace(/ /g,'%20')}

// Typst content-mode escaping; line-initial list markers are escaped separately.
function typstText(s:string){
  return s.replace(/[#$\\*_`<>\=@\[\]~\-+/]/g,'\\$&').replace(/(^|\n)(\d+)\./g,'$1$2\\.')
}
// Quarto / Pandoc markdown escaping.
function quartoText(s:string){
  return s.replace(/[\\`*_{}\[\]()<>$|~^#&=]/g,'\\$&')
    .replace(/(^|\n)([-+!])/g,'$1\\$2')
    .replace(/(^|\n)(\d+)([.)])/g,'$1$2\\$3')
}
// RTF: ASCII with \uN? escapes for every non-ASCII UTF-16 unit (reader-independent CJK).
function rtfText(s:string){
  let out=''
  for(let i=0;i<s.length;i++){
    const c=s.charCodeAt(i)
    if(c===92||c===123||c===125)out+='\\'+s[i]
    else if(c===10)out+='\\line '
    else if(c===9)out+='\\tab '
    else if(c===13){/* skip CR */}
    else if(c<128)out+=s[i]
    else out+='\\u'+(c>32767?c-65536:c)+'?'
  }
  return out
}
// ODF collapses whitespace: emit text:s / text:tab / text:line-break explicitly.
function odtText(s:string){
  return xml(s).replace(/ +/g,m=>'<text:s text:c="'+m.length+'"/>').replace(/\t/g,'<text:tab/>').replace(/\r?\n/g,'<text:line-break/>')
}

// Best-effort TeX -> Typst math translation. Anything outside the covered subset
// returns null so the caller keeps the exact TeX source and warns (no silent loss).
const typstSymbols:Record<string,string>={
  alpha:'alpha',beta:'beta',gamma:'gamma',delta:'delta',epsilon:'epsilon',varepsilon:'epsilon.alt',zeta:'zeta',eta:'eta',theta:'theta',vartheta:'theta.alt',iota:'iota',kappa:'kappa',lambda:'lambda',mu:'mu',nu:'nu',xi:'xi',omicron:'omicron',pi:'pi',varpi:'pi.alt',rho:'rho',varrho:'rho.alt',sigma:'sigma',varsigma:'sigma.alt',tau:'tau',upsilon:'upsilon',phi:'phi',varphi:'phi.alt',chi:'chi',psi:'psi',omega:'omega',
  Gamma:'Gamma',Delta:'Delta',Theta:'Theta',Lambda:'Lambda',Xi:'Xi',Pi:'Pi',Sigma:'Sigma',Upsilon:'Upsilon',Phi:'Phi',Psi:'Psi',Omega:'Omega',
  infty:'infinity',sum:'sum',prod:'product',coprod:'product.co',int:'integral',iint:'integral.double',iiint:'integral.triple',oint:'integral.cont',
  partial:'diff',nabla:'nabla',cdot:'dot',times:'times',div:'div',pm:'plus.minus',mp:'minus.plus',
  leq:'<=',le:'<=',geq:'>=',ge:'>=',neq:'!=',ne:'!=',equiv:'equiv',approx:'approx',sim:'tilde.op',simeq:'tilde.op.eq',propto:'prop',
  to:'arrow.r',rightarrow:'arrow.r',leftarrow:'arrow.l',Rightarrow:'arrow.r.double',Leftarrow:'arrow.l.double',leftrightarrow:'arrow.l.r',Leftrightarrow:'arrow.l.r.double',
  in:'in',notin:'in.not',ni:'in.rev',subset:'subset',subseteq:'subset.eq',supset:'supset',supseteq:'supset.eq',cup:'union',cap:'sect',setminus:'without',
  forall:'forall',exists:'exists',nexists:'exists.not',emptyset:'nothing',varnothing:'nothing',
  ldots:'dots',cdots:'dots.c',vdots:'dots.v',ddots:'dots.d',dots:'dots',
  quad:'quad',qquad:'wide',land:'and',lor:'or',neg:'not',lnot:'not',
  sin:'sin',cos:'cos',tan:'tan',cot:'cot',sec:'sec',csc:'csc',arcsin:'arcsin',arccos:'arccos',arctan:'arctan',sinh:'sinh',cosh:'cosh',tanh:'tanh',log:'log',ln:'ln',exp:'exp',lim:'lim',max:'max',min:'min',sup:'sup',inf:'inf',det:'det',dim:'dim',ker:'ker',deg:'deg',gcd:'gcd',
  langle:'angle.l',rangle:'angle.r',lbrace:'lbrace',rbrace:'rbrace',vert:'bar.v',Vert:'bar.v.double',
  prime:'prime',circ:'compose',bullet:'bullet',star:'star.op',ast:'ast.op',
  hbar:'planck.reduce',ell:'ell',Re:'Re',Im:'Im',aleph:'aleph',degree:'degree',angle:'angle',perp:'perp',parallel:'parallel'
}
const typstAccents:Record<string,string>={hat:'hat',widehat:'hat',tilde:'tilde',widetilde:'tilde',bar:'bar',overline:'overline',underline:'underline',dot:'dot',ddot:'ddot',vec:'arrow',check:'caron',breve:'breve',acute:'acute',grave:'grave',mathring:'circle'}
const typstStyles:Record<string,string>={mathbb:'bb',mathcal:'cal',mathfrak:'frak',mathbf:'bold',mathit:'italic',mathrm:'upright',mathtt:'mono',mathsf:'sans',boldsymbol:'bold'}
function texToTypst(tex:string):string|null{
  let i=0
  const n=tex.length
  function space(){while(i<n&&/\s/.test(tex[i]))i++}
  function rawGroup():string|null{
    if(tex[i]!=='{')return null
    let depth=0
    const start=i
    while(i<n){
      const c=tex[i]
      if(c==='\\'){i+=2;continue}
      if(c==='{')depth++
      else if(c==='}'){depth--;if(depth===0){i++;return tex.slice(start+1,i-1)}}
      i++
    }
    return null
  }
  function group():string|null{
    if(tex[i]!=='{')return null
    i++
    const r=seq('}')
    if(r===null||tex[i]!=='}')return null
    i++
    return r
  }
  function arg():string|null{
    space()
    if(tex[i]==='{')return group()
    return atom()
  }
  function command():string|null{
    i++
    if(i>=n)return null
    if(!/[a-zA-Z]/.test(tex[i])){
      const c=tex[i++]
      if(c===','||c===' ')return 'thin'
      if(c===';')return 'med'
      if(c==='{')return 'lbrace'
      if(c==='}')return 'rbrace'
      if(c==='|')return 'bar.v.double'
      if(c==='%'||c==='$'||c==='&'||c==='#'||c==='_')return c
      return null
    }
    let name=''
    while(i<n&&/[a-zA-Z]/.test(tex[i]))name+=tex[i++]
    if(name==='frac'||name==='dfrac'||name==='tfrac'){
      const a=arg(),b=arg()
      return a===null||b===null?null:'frac('+a+', '+b+')'
    }
    if(name==='sqrt'){
      space()
      let deg:string|null=null
      if(tex[i]==='['){
        i++
        let d=''
        while(i<n&&tex[i]!==']')d+=tex[i++]
        if(tex[i]!==']')return null
        i++
        deg=d
      }
      const a=arg()
      if(a===null)return null
      return deg!==null?'root('+deg+', '+a+')':'sqrt('+a+')'
    }
    if(name==='text'||name==='textrm'||name==='textnormal'){
      space()
      const raw=rawGroup()
      return raw===null?null:'"'+raw.replace(/["\\]/g,'\\$&')+'"'
    }
    if(typstStyles[name]){const a=arg();return a===null?null:typstStyles[name]+'('+a+')'}
    if(typstAccents[name]){const a=arg();return a===null?null:typstAccents[name]+'('+a+')'}
    if(name==='left'||name==='right'){
      space()
      if(i>=n)return null
      let d:string
      if(tex[i]==='\\'){
        i++
        if(i>=n)return null
        if(tex[i]==='{'){i++;d='lbrace'}
        else if(tex[i]==='}'){i++;d='rbrace'}
        else{
          let dn=''
          while(i<n&&/[a-zA-Z]/.test(tex[i]))dn+=tex[i++]
          const map:Record<string,string>={langle:'angle.l',rangle:'angle.r',vert:'bar.v',Vert:'bar.v.double'}
          if(!(dn in map))return null
          d=map[dn]
        }
      } else {
        d=tex[i++]
        if(!'()[]|'.includes(d))return null
        if(d==='|')d='bar.v'
      }
      return name==='left'?'lr('+d+' ':' '+d+')'
    }
    if(name==='displaystyle'||name==='textstyle'||name==='limits'||name==='nolimits')return ''
    if(typstSymbols[name])return typstSymbols[name]
    return null
  }
  function atom():string|null{
    if(i>=n)return null
    const c=tex[i]
    if(/\s/.test(c)){i++;return ' '}
    if(c==='\\')return command()
    if(c==='{')return group()
    if(c==='^'||c==='_'){
      i++
      space()
      let a:string|null
      if(tex[i]==='{'){
        a=group()
        if(a!==null&&!/^[a-zA-Z0-9]$/.test(a))a='('+a+')'
      } else a=atom()
      if(a===null)return null
      return c==='^'?'^'+a:'_'+a
    }
    if(c==='}')return null
    if(/[a-zA-Z0-9]/.test(c)){let s='';while(i<n&&/[a-zA-Z0-9]/.test(tex[i]))s+=tex[i++];return s}
    i++
    if(c==='~')return ' '
    if('+=-*/(),.!<>|:;\'"?'.includes(c))return c
    return null
  }
  function seq(stop:string):string|null{
    let out=''
    while(i<n&&tex[i]!==stop){
      const a=atom()
      if(a===null)return null
      out+=a
    }
    return out
  }
  const r=seq('')
  if(r===null||i<n)return null
  const trimmed=r.replace(/ +/g,' ').trim()
  return trimmed||null
}

// ODT (ODF 1.2) package pieces.
const odtNs={
  office:'urn:oasis:names:tc:opendocument:xmlns:office:1.0',
  style:'urn:oasis:names:tc:opendocument:xmlns:style:1.0',
  text:'urn:oasis:names:tc:opendocument:xmlns:text:1.0',
  table:'urn:oasis:names:tc:opendocument:xmlns:table:1.0',
  draw:'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0',
  fo:'urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0',
  svg:'urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0',
  meta:'urn:oasis:names:tc:opendocument:xmlns:meta:1.0'
}
const odtRootNs='xmlns:office="'+odtNs.office+'" xmlns:style="'+odtNs.style+'" xmlns:text="'+odtNs.text+'" xmlns:table="'+odtNs.table+'" xmlns:draw="'+odtNs.draw+'" xmlns:fo="'+odtNs.fo+'" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:svg="'+odtNs.svg+'" xmlns:math="http://www.w3.org/1998/Math/MathML" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="'+odtNs.meta+'"'
function odtListLevels(kind:'bullet'|'number'){
  let out=''
  const bullets=['•','◦','▪']
  for(let l=1;l<=10;l++){
    out+=kind==='bullet'
      ?'<text:list-level-style-bullet text:level="'+l+'" text:bullet-char="'+bullets[(l-1)%3]+'"><style:list-level-properties text:min-label-width="0.6cm"/></text:list-level-style-bullet>'
      :'<text:list-level-style-number text:level="'+l+'" style:num-format="1"><style:list-level-properties text:min-label-width="0.6cm"/></text:list-level-style-number>'
  }
  return out
}
const odtStaticStyles=(()=>{
  const sizes=[20,16,14,12,11,10.5]
  let out='<style:style style:name="Pn" style:family="paragraph"/>'
  out+='<style:style style:name="Ptitle" style:family="paragraph"><style:paragraph-properties fo:text-align="center" fo:margin-bottom="0.4cm"/><style:text-properties fo:font-size="20pt" fo:font-weight="bold"/></style:style>'
  for(let l=1;l<=6;l++)out+='<style:style style:name="H'+l+'" style:family="paragraph"><style:paragraph-properties fo:margin-top="0.4cm" fo:margin-bottom="0.2cm"/><style:text-properties fo:font-size="'+sizes[l-1]+'pt" fo:font-weight="bold"/></style:style>'
  out+='<style:style style:name="Tb" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style>'
  out+='<style:style style:name="Ti" style:family="text"><style:text-properties fo:font-style="italic"/></style:style>'
  out+='<style:style style:name="Tu" style:family="text"><style:text-properties style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"/></style:style>'
  out+='<style:style style:name="Ts" style:family="text"><style:text-properties style:text-line-through-style="solid"/></style:style>'
  out+='<style:style style:name="Tcode" style:family="text"><style:text-properties style:font-name="Consolas"/></style:style>'
  out+='<style:style style:name="Tsub" style:family="text"><style:text-properties style:text-position="sub 58%"/></style:style>'
  out+='<style:style style:name="Tsup" style:family="text"><style:text-properties style:text-position="super 58%"/></style:style>'
  out+='<style:style style:name="Tmark" style:family="text"><style:text-properties fo:background-color="#ffff00"/></style:style>'
  out+='<style:style style:name="Pquote" style:family="paragraph"><style:paragraph-properties fo:margin-left="1cm" fo:margin-right="1cm"/></style:style>'
  out+='<style:style style:name="Pcode" style:family="paragraph"><style:paragraph-properties fo:background-color="#f5f5f5" fo:padding="0.15cm"/><style:text-properties style:font-name="Consolas" fo:font-size="9.5pt"/></style:style>'
  out+='<style:style style:name="Pth" style:family="paragraph"><style:text-properties fo:font-weight="bold"/></style:style>'
  out+='<style:style style:name="Phr" style:family="paragraph"><style:paragraph-properties fo:border-bottom="0.5pt solid #999999" fo:padding-bottom="0.1cm"/></style:style>'
  out+='<style:style style:name="Pcap" style:family="paragraph"><style:text-properties fo:font-style="italic" fo:font-size="9pt"/></style:style>'
  out+='<text:list-style style:name="Lbul">'+odtListLevels('bullet')+'</text:list-style>'
  out+='<text:list-style style:name="Lnum">'+odtListLevels('number')+'</text:list-style>'
  out+='<style:style style:name="frM" style:family="graphic"><style:graphic-properties style:wrap="none" style:vertical-pos="middle" style:vertical-rel="text"/></style:style>'
  return out
})()
function odtImageFrame(id:number,width:number,height:number,path:string,alt:string){
  const scale=Math.min(1,576/width,816/height)
  const w=(width*scale*2.54/96).toFixed(3)+'cm',h=(height*scale*2.54/96).toFixed(3)+'cm'
  return '<draw:frame draw:style-name="frI'+id+'" text:anchor-type="as-char" svg:width="'+w+'" svg:height="'+h+'" draw:z-index="0"><draw:image xlink:href="'+path+'" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"><svg:title>'+xml(alt)+'</svg:title></draw:image></draw:frame>'
}
// ODF 1.2 embeds formulas as MathML inside draw:object; the TeX annotation is kept.
function odtMathFrame(math:string){
  // Keep the default MathML namespace so unprefixed children stay in the MathML namespace.
  const m=math.replace('<math xmlns="http://www.w3.org/1998/Math/MathML">','<math:math xmlns:math="http://www.w3.org/1998/Math/MathML" xmlns="http://www.w3.org/1998/Math/MathML">').replace('</math>','</math:math>')
  return '<draw:frame draw:style-name="frM" text:anchor-type="as-char" svg:width="4cm" svg:height="0.8cm" draw:z-index="0"><draw:object>'+m+'</draw:object></draw:frame>'
}
function odtZip(title:string,body:string,dynStyles:string,pictures:Picture[]){
  const manifest=pictures.map(p=>'<manifest:file-entry manifest:full-path="'+p.path+'" manifest:media-type="'+p.mime+'"/>').join('')
  const now=new Date().toISOString().slice(0,19)+'Z'
  const content='<office:document-content '+odtRootNs+' office:version="1.2"><office:automatic-styles>'+odtStaticStyles+dynStyles+'</office:automatic-styles><office:body><office:text>'+body+'<text:p text:style-name="Pn"/></office:text></office:body></office:document-content>'
  const styles='<office:document-styles '+odtRootNs+' office:version="1.2"><office:font-face-decls><style:font-face style:name="Consolas" svg:font-family="Consolas"/><style:font-face style:name="CJK" svg:font-family="Microsoft YaHei"/></office:font-face-decls><office:styles><style:default-style style:family="paragraph"><style:paragraph-properties fo:line-height="150%"/><style:text-properties style:font-name="CJK" style:font-name-asian="CJK" fo:font-size="11pt" fo:language="zh" fo:country="CN"/></style:default-style><style:style style:name="Standard" style:family="paragraph" style:class="text"/></office:styles><office:automatic-styles><style:page-layout style:name="pm1"><style:page-layout-properties fo:page-width="21cm" fo:page-height="29.7cm" fo:margin-top="2cm" fo:margin-bottom="2cm" fo:margin-left="2cm" fo:margin-right="2cm"/></style:page-layout></office:automatic-styles><office:master-styles><style:master-page style:name="Standard" style:page-layout-name="pm1"/></office:master-styles></office:document-styles>'
  const meta='<office:document-meta xmlns:office="'+odtNs.office+'" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="'+odtNs.meta+'" office:version="1.2"><office:meta><dc:title>'+title+'</dc:title><meta:generator>WenCore pubext</meta:generator><meta:creation-date>'+now+'</meta:creation-date></office:meta></office:document-meta>'
  return zipSync({
    mimetype:[strToU8('application/vnd.oasis.opendocument.text'),{level:0}],
    'META-INF/manifest.xml':strToU8('<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:version="1.2" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/>'+manifest+'</manifest:manifest>'),
    'content.xml':strToU8(content),
    'styles.xml':strToU8(styles),
    'meta.xml':strToU8(meta),
    ...Object.fromEntries(pictures.map(p=>[p.path,p.bytes]))
  })
}

// pdf-paged: standalone print HTML with Paged.js CSS (running header/footer, TOC page numbers).
const pagedCss='@page{size:A4;margin:20mm 18mm;@top-center{content:string(wctitle);font-size:9pt;color:#666}@bottom-center{content:counter(page) " / " counter(pages);font-size:9pt;color:#666}}@page:first{@top-center{content:none}}html{font-family:"Microsoft YaHei","Noto Sans CJK SC",sans-serif}body{margin:0;font-size:11pt;line-height:1.8;color:#111}.wc-title{text-align:center;font-size:22pt;margin:0 0 1em;string-set:wctitle content()}h1{font-size:20pt}h2{font-size:16pt}h3{font-size:13pt}h1,h2,h3,h4,h5,h6{break-after:avoid}p{orphans:2;widows:2}pre,blockquote,table,figure{break-inside:avoid}pre{white-space:pre-wrap;font-family:Consolas,monospace;background:#f5f5f5;padding:8px;font-size:9.5pt}code{font-family:Consolas,monospace}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:4px 6px}blockquote{margin:.5em 1em;color:#444;border-left:3px solid #ccc;padding-left:.8em}img{max-width:100%}.wc-toc{break-after:page}.wc-toc-title{font-size:16pt;font-weight:bold}.wc-toc ol{list-style:none;padding-left:0}.wc-toc li.l2{padding-left:1.5em}.wc-toc li.l3{padding-left:3em}.wc-toc a{text-decoration:none;color:inherit}.wc-toc a::after{content:target-counter(attr(href),page)}'
function pagedDoc(title:string,dom:HTMLElement,body:string,warn:(s:string)=>void,opts:{toc?:boolean,bookmarks?:boolean}={}):string{
  const withToc=opts.toc!==false,withBookmarks=opts.bookmarks!==false
  const heads=Array.from(dom.querySelectorAll('h1,h2,h3,h4,h5,h6'))
  // Round 09：标题可能已携带 xref 书签 id（data-wc-id → id 属性）；保留已有 id，
  // 仅为无 id 标题分配 wc-sec-N，目录锚点与正文 id 一一对应。
  const ids=heads.map(h=>h.getAttribute('data-wc-id')||'')
  let k=0,hi=0
  const withIds=body.replace(/<h([1-6])([^>]*)>/g,(m,l,attrs)=>{
    const i=hi++
    if(/\bid=/.test(attrs))return m
    const id='wc-sec-'+(++k);ids[i]=id
    return '<h'+l+' id="'+id+'"'+attrs+'>'
  })
  if(hi!==heads.length)warn('目录页码锚点与标题数量不一致，目录页码可能失效')
  const toc=(withToc||withBookmarks)?heads.map((h,idx)=>({level:Number(h.localName.slice(1)),text:h.textContent||'',id:ids[idx]})).filter(x=>x.level<=3&&x.id):[]
  // 包含书签：PDF 大纲（bookmark-level/label 由 Paged.js/打印引擎消费）；关闭时显式抑制。
  const bmCss=withBookmarks&&toc.length?'h1{bookmark-level:1;bookmark-label:content(text)}h2{bookmark-level:2;bookmark-label:content(text)}h3{bookmark-level:3;bookmark-label:content(text)}':'h1,h2,h3,h4,h5,h6{bookmark-level:none}'
  const tocHtml=withToc&&toc.length?'<nav class="wc-toc"><p class="wc-toc-title">目录</p><ol>'+toc.map(x=>'<li class="l'+x.level+'"><a href="#'+x.id+'">'+xml(x.text)+'</a></li>').join('')+'</ol></nav>':''
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>'+xml(title)+'</title><style>'+pagedCss+bmCss+'</style></head><body><p class="wc-title">'+xml(title)+'</p>'+tocHtml+'<div class="wc-body">'+withIds+'</div></body></html>'
}
// Runs the bundled Paged.js polyfill (CSP-safe: no eval, inline styles only) against generated HTML.
export async function previewPaged(html:string,renderTo:HTMLElement):Promise<{pages:number}>{
  const parsed=new DOMParser().parseFromString(html,'text/html')
  const css=Array.from(parsed.querySelectorAll('style'),s=>s.textContent||'')
  // @ts-ignore pagedjs ships without type declarations
  const {Previewer}=await import('pagedjs')
  await document.fonts.ready
  // pagedjs fetches plain strings as URLs; object maps are treated as inline CSS (CSP-safe).
  const sheets=css.map(text=>({[location.href]:text}))
  const flow=await new Previewer().preview(parsed.body.innerHTML,sheets,renderTo)
  return {pages:flow.total}
}
async function publishPaged(title:string,dom:HTMLElement){
  const {bytes,losses}=renderPublication('pdf-paged',title,dom)
  if(losses.length&&!window.confirm('导出差异\n'+losses.join('\n')+'\n继续打印？'))return
  const host=document.createElement('div')
  host.id='wc-paged-host'
  const guard=document.createElement('style')
  guard.textContent='@media screen{#wc-paged-host{position:fixed;inset:0;z-index:2147483647;overflow:auto;background:#fff}}@media print{body>*:not(#wc-paged-host){display:none!important}}'
  document.head.append(guard)
  document.body.append(host)
  try{
    await previewPaged(strFromU8(bytes),host)
    window.print()
  }finally{
    host.remove()
    guard.remove()
    document.querySelectorAll('style[data-pagedjs-inserted-styles]').forEach(s=>s.remove())
  }
}

export function renderPublication(format:string,title:string,dom:HTMLElement) {
  const losses=new Set<string>()
  const pictures:Picture[]=[]
  let imageBytes=0
  let tableCounter=0
  const odtDynStyles:string[]=[]
  const docx=format==='docx', md=format==='md'
  const warn=(s:string)=>losses.add(s)
  if(format==='pdf-paged')warn('pdf-paged 为实验性导出：公式以 MathML 或 TeX 文本呈现，分页与页码以浏览器打印结果为准')
  // Round 06 · Team F：flex 横排声明宽度还原（仅 HTML/EPUB）。
  // 确定 px basis 的 row-wrap 容器若声明了 px width/max-width，导出钳制容器于声明宽度，
  // 并把所需宽度沿祖先向上传播（加各自水平 padding/border），还原源声明的横排几何。
  // 预计算是因为 visit 自顶向下发射样式，祖先须先知道后代需求。
  const flexWidths=new Map<Element,number>()
  if(format==='html'||format==='epub'){
    for(const el of Array.from(dom.querySelectorAll('*'))){
      if(!(el instanceof HTMLElement))continue
      const W=flexRowWidth(el)
      if(W===null)continue
      flexWidths.set(el,Math.max(W,flexWidths.get(el)||0))
      let need=W
      let cur:Element|null=el.parentElement
      while(cur&&cur!==dom){
        const extra=horizontalSides(cur)
        if(extra===null)break
        need+=extra
        flexWidths.set(cur,Math.max(need,flexWidths.get(cur)||0))
        cur=cur.parentElement
      }
    }
  }
  // ---- Round 09 (Team F-xref)：编号引擎（只读，不改编辑器 DOM）----
  // 按文档顺序给块级公式（span[data-latex][data-display="1"]）与 figure[data-wc-figure]
  // 编号 1,2,3…；标题凭 data-wc-id 成为书签目标。导出/整书装配在此权威重算，
  // 不依赖 attrs 缓存（重排/合并后编号始终连续）。xref 按稳定 id 解析编号文本。
  type WcTarget={kind:'eq'|'fig'|'head',id:string,number:number,label:string}
  const wcByEl=new Map<Element,WcTarget>()
  const wcById=new Map<string,WcTarget>()
  {
    let eq=0,fig=0
    for(const el of Array.from(dom.querySelectorAll('span[data-latex][data-display="1"],figure[data-wc-figure],h1,h2,h3,h4,h5,h6'))){
      const rawId=el.getAttribute('data-wc-id')
      if(el.localName==='span'){
        const n=++eq,id=rawId||'wc-auto-eq-'+n
        const t:WcTarget={kind:'eq',id,number:n,label:'式 ('+n+')'}
        wcByEl.set(el,t);wcById.set(id,t)
      }else if(el.localName==='figure'){
        const n=++fig,id=rawId||'wc-auto-fig-'+n
        const t:WcTarget={kind:'fig',id,number:n,label:'图 '+n}
        wcByEl.set(el,t);wcById.set(id,t)
      }else if(rawId){
        const t:WcTarget={kind:'head',id:rawId,number:0,label:el.textContent||'无标题'}
        wcByEl.set(el,t);wcById.set(rawId,t)
      }
    }
  }
  let wcBookmarkSeq=0
  const wcBookmark=(id:string)=>{const n=++wcBookmarkSeq;return{start:'<w:bookmarkStart w:id="'+n+'" w:name="'+xml(id)+'"/>',end:'<w:bookmarkEnd w:id="'+n+'"/>'}}
  function run(s:string,props=''):string {
    return '<w:r><w:rPr>'+props+'</w:rPr><w:t xml:space="preserve">'+xml(s).replace(/\r?\n/g,'</w:t><w:br/><w:t xml:space="preserve">')+'</w:t></w:r>'
  }
  function content(node:Node,mode:string,props=''):string {
    return Array.from(node.childNodes,n=>visit(n,mode,props)).join('')
  }
  function visit(n:Node,mode:string,props:string):string {
    function literal(text:string) {
      if(mode==='docx') return run(text,props)
      if(mode==='md') return text.replace(/([\\*_\x60~#\[\]<>$|])/g,'\\$1')
      if(mode==='latex') return latexText(text)
      if(mode==='typst') return typstText(text)
      if(mode==='quarto') return quartoText(text)
      if(mode==='rtf') return rtfText(text)
      if(mode==='odt') return odtText(text)
      return xml(text)
    }
    if(n.nodeType===3) return literal(n.textContent||'')
    if(n.nodeType!==1) return ''
    const el=n as HTMLElement, t=el.localName
    if(el.classList.contains('ProseMirror-trailingBreak')||el.classList.contains('ProseMirror-separator')) return ''
    // xref：原生 REF 域（DOCX）/锚链接（HTML/EPUB）/\ref（LaTeX）/@eq-（Quarto）；
    // 其余格式降级为纯文本编号并显式告警。目标缺失一律「??」+告警，不静默。
    if(el.hasAttribute('data-wc-xref')){
      const target=el.getAttribute('data-target')||''
      const wt=wcById.get(target)
      if(!wt){
        warn('交叉引用目标缺失（'+(target||'空')+'），已显示 ??')
        if(mode==='docx')return run('??',props)
        if(mode==='html'||mode==='epub')return '<span class="wc-xref-missing">??</span>'
        if(mode==='latex')return '\\textbf{??}'
        return literal('??')
      }
      if(mode==='docx')return '<w:fldSimple w:instr=" REF '+xml(target)+' \\h "><w:r><w:t xml:space="preserve">'+xml(wt.label)+'</w:t></w:r></w:fldSimple>'
      if(mode==='html'||mode==='epub')return '<a class="wc-xref" href="#'+xml(target)+'">'+xml(wt.label)+'</a>'
      if(mode==='latex')return '\\ref{'+target+'}'
      if(mode==='quarto')return wt.kind==='eq'?'@eq-'+target:wt.kind==='fig'?'@fig-'+target:'@sec-'+target
      warn(mode.toUpperCase()+' 交叉引用降级为纯文本编号（无原生域/锚链接）')
      return literal(wt.label)
    }
    const tex=el.getAttribute('data-latex')
    if(tex!==null) {
      const wt=wcByEl.get(el) // 块级编号公式目标（行内公式无目标，行为不变）
      if(mode==='md') {
        if(wt){warn('Markdown 公式编号以纯文本呈现');return '$$'+tex+'$$ ('+wt.number+')'}
        return '$'+tex+'$'
      }
      if(mode==='latex'||mode==='quarto') {
        if(wt&&mode==='quarto')return '\n$$'+tex+'$$ {#eq-'+wt.id+'}\n\n'
        if(wt){
          if(/\\tag\b|\\begin\{/.test(tex)){
            warn('LaTeX 公式含自带环境/编号，改用 \\tag 手动编号并保留 \\label')
            return '\n\\[\\tag{'+wt.number+'}\\label{'+wt.id+'}'+tex+'\\]\n\n'
          }
          return '\n\\begin{equation}\\label{'+wt.id+'}\n'+tex+'\n\\end{equation}\n\n'
        }
        return displayMath(el)?'\n$$'+tex+'$$\n':'$'+tex+'$'
      }
      if(mode==='typst') {
        const ty=texToTypst(tex)
        const num=wt?' ('+wt.number+')':''
        if(wt)warn('Typst 公式编号降级为纯文本（无原生 equation 编号）')
        if(ty!==null) return (displayMath(el)?'\n$ '+ty+' $\n':'$'+ty+'$')+num
        warn('Typst 数学语法与 TeX 不同，该公式保留 TeX 源码文本，需人工转换')
        return typstText(tex)+num
      }
      if(mode==='odt') {
        const math=nativeMath(el,tex,false)
        if(wt)warn('ODT 公式编号降级为纯文本（无原生 SEQ 编号）')
        if(math) {
          warn('ODT 公式以 MathML 对象嵌入（ODF 1.2），LibreOffice 渲染未经本机验证')
          return odtMathFrame(math)+(wt?odtText(' ('+wt.number+')'):'')
        }
        warn('部分数学公式保留 LaTeX 源码，未转换为原生公式')
        return odtText('\\('+tex+'\\)'+(wt?' ('+wt.number+')':''))
      }
      if(mode==='rtf') {
        warn('RTF 无原生数学对象，公式保留 LaTeX 源码文本')
        if(wt)warn('RTF 公式编号降级为纯文本')
        return rtfText('\\('+tex+'\\)'+(wt?' ('+wt.number+')':''))
      }
      if(mode==='docx'||mode==='html'||format==='epub') {
        const math=nativeMath(el,tex,mode==='docx')
        if(math) {
          if(mode==='docx') {
            warn('基础公式转换为 Word 数学对象，排版及源码往返未经 Word 验证')
            if(wt){
              // 公式编号：SEQ 域（Word 原生自动编号，F9 刷新）+ 书签供 REF 引用。
              const bm=wcBookmark(wt.id)
              return bm.start+math+'<w:r><w:t xml:space="preserve">(</w:t></w:r><w:fldSimple w:instr=" SEQ wcEq \\* ARABIC "><w:r><w:t>'+wt.number+'</w:t></w:r></w:fldSimple><w:r><w:t xml:space="preserve">)</w:t></w:r>'+bm.end
            }
            return math
          }
          if(wt)return '<span class="wc-eq" id="'+xml(wt.id)+'">'+math+'<span class="wc-eq-num">('+wt.number+')</span></span>'
          return math
        }
      }
      warn('部分数学公式保留 LaTeX 源码，未转换为原生公式')
      if(wt){
        const numText=' ('+wt.number+')'
        if(mode==='docx'){const bm=wcBookmark(wt.id);return bm.start+run('\\('+tex+'\\)'+numText,props)+bm.end}
        if(mode==='html'||mode==='epub')return '<span class="wc-eq" id="'+xml(wt.id)+'">'+literal('\\('+tex+'\\)')+'<span class="wc-eq-num">('+wt.number+')</span></span>'
        return literal('\\('+tex+'\\)'+numText)
      }
      return literal('\\('+tex+'\\)')
    }
    if(t==='img') {
      const src=el.getAttribute('src')||''
      if(mode==='html'&&/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/]+=*$/.test(src))return '<img style="max-width:100%" src="'+src+'" alt="'+xml(el.getAttribute('alt')||'')+'">'
      if(docx||format==='epub'||format==='odt') {
        const img=el as HTMLImageElement
        const dec=decodeImage(img)
        if(dec) {
          imageBytes+=dec.bytes.length
          if(imageBytes>64000000||pictures.length>=1000) throw Error('图像总量超限，请分章导出')
          const id=pictures.length+1,path=(format==='odt'?'Pictures/':'media/')+'image'+id+'.'+dec.mime.slice(6)
          pictures.push({id,path,mime:dec.mime,bytes:dec.bytes})
          if(format==='odt') {
            odtDynStyles.push('<style:style style:name="frI'+id+'" style:family="graphic"><style:graphic-properties style:wrap="none" style:vertical-pos="middle" style:vertical-rel="text"/></style:style>')
            return odtImageFrame(id,dec.width,dec.height,path,img.alt)
          }
          return docx?drawing(id,dec.width,dec.height,xml(img.alt)):
            '<img src="'+path+'" alt="'+xml(img.alt)+'" style="max-width:100%;height:auto"/>'
        }
      }
      if(format==='rtf') {
        const dec=decodeImage(el as HTMLImageElement)
        if(dec) {
          imageBytes+=dec.bytes.length
          if(imageBytes>64000000||pictures.length>=1000) throw Error('图像总量超限，请分章导出')
          const scale=Math.min(1,576/dec.width,816/dec.height)
          let hex=''
          for(const b of dec.bytes)hex+=b.toString(16).padStart(2,'0')
          return '{\\pict\\'+(dec.mime==='image/png'?'pngblip':'jpegblip')+'\\picwgoal'+Math.max(1,Math.round(dec.width*scale*15))+'\\pichgoal'+Math.max(1,Math.round(dec.height*scale*15))+' '+hex+'}'
        }
      }
      if(format==='quarto') {
        const dec=decodeImage(el as HTMLImageElement)
        if(dec) {
          warn('Quarto 图像以 data URI 内嵌，HTML/DOCX 输出可用，PDF 输出需另行提取图像')
          return '!['+quartoText(el.getAttribute('alt')||'')+']('+src+')'
        }
      }
      warn(src.startsWith('data:image/webp;')?'WebP 图像替换为文字占位符':
        md?'Markdown 图像替换为文字占位符':
        format==='latex'||format==='typst'?'单文件 '+format.toUpperCase()+' 导出无法内嵌图像，已替换为文字占位符':
        '图片未加载、格式不支持或过大，已替换为文字占位符')
      return literal('[图片 '+(el.getAttribute('alt')||'')+']')
    }
    if(t==='a'&&textModes.has(mode)) {
      if(el.hasAttribute('style')) warn('未保留全部内联样式')
      const href=safeHref(el)
      if(href===null) {
        warn('链接协议不支持，仅保留链接文字')
        return content(el,mode)
      }
      const inner=content(el,mode)
      if(mode==='latex')return '\\href{'+latexUrl(href)+'}{'+inner+'}'
      if(mode==='typst')return '#link("'+href.replace(/["\\]/g,'\\$&')+'")['+inner+']'
      if(mode==='quarto')return '['+inner+']('+(/[()\s]/.test(href)?'<'+href+'>':href)+')'
      if(mode==='odt')return '<text:a xlink:type="simple" xlink:href="'+xml(href)+'">'+inner+'</text:a>'
      return '{\\field{\\*\\fldinst HYPERLINK "'+href.replace(/["\\]/g,'\\$&')+'"}{\\fldrslt '+inner+'}}'
    }
    // figure（带题注自动编号）：HTML/EPUB 编号题注+锚；DOCX 题注 SEQ 域+书签；
    // LaTeX figure 环境+\caption/\label；Quarto {#fig-…} 原生编号；其余降级纯文本+告警。
    if(t==='figure'&&el.hasAttribute('data-wc-figure')){
      const f=wcByEl.get(el)!
      const capPrefix='图 '+f.number+'　'
      const kids=Array.from(el.childNodes)
      const isCap=(c:Node)=>c.nodeType===1&&(c as Element).localName==='figcaption'
      if(mode==='html'||mode==='epub'){
        return '<figure id="'+xml(f.id)+'" class="wc-figure">'+kids.map(c=>isCap(c)?'<figcaption>'+capPrefix+content(c,mode)+'</figcaption>':visit(c,mode,props)).join('')+'</figure>'
      }
      if(mode==='docx'){
        const bm=wcBookmark(f.id)
        return kids.map(c=>{
          if(!isCap(c))return visit(c,mode,props)
          return '<w:p><w:pPr><w:jc w:val="center"/></w:pPr>'+bm.start+'<w:r><w:t xml:space="preserve">图 </w:t></w:r><w:fldSimple w:instr=" SEQ wcFig \\* ARABIC "><w:r><w:t>'+f.number+'</w:t></w:r></w:fldSimple><w:r><w:t xml:space="preserve">　</w:t></w:r>'+content(c,'docx',props)+bm.end+'</w:p>'
        }).join('')
      }
      if(mode==='latex'){
        const img=el.querySelector('img')
        const cap=el.querySelector('figcaption')
        const inner=img?visit(img,'latex',''):'\\textbf{[图片缺失]}'
        return '\\begin{figure}[htbp]\\centering\n'+inner+'\n\\caption{'+(cap?content(cap,'latex'):'')+'}\\label{'+f.id+'}\n\\end{figure}\n\n'
      }
      if(mode==='quarto'){
        const img=el.querySelector('img') as HTMLImageElement|null
        const cap=el.querySelector('figcaption')
        const capText=cap?content(cap,'quarto'):''
        if(img&&decodeImage(img)){
          warn('Quarto 图像以 data URI 内嵌，HTML/DOCX 输出可用，PDF 输出需另行提取图像')
          return '\n!['+capText+']('+img.getAttribute('src')+'){#fig-'+f.id+'}\n\n'
        }
        warn('Quarto 插图图像不可用，降级为纯文本题注')
        return '\n'+capPrefix+capText+'\n\n'
      }
      warn((mode==='md'?'Markdown':mode.toUpperCase())+' 插图编号降级为纯文本题注（无原生自动编号）')
      if(mode==='odt')return kids.map(c=>isCap(c)?'<text:p text:style-name="Pcap">'+odtText(capPrefix)+content(c,'odt')+'</text:p>':visit(c,'odt','Pn')).join('')
      if(mode==='rtf')return kids.map(c=>isCap(c)?'\\pard\\plain\\i '+rtfText(capPrefix)+content(c,'rtf')+'\\i0\\par':visit(c,'rtf','0')).join('')
      if(mode==='typst')return kids.map(c=>isCap(c)?'#emph['+capPrefix+content(c,'typst')+']\n\n':visit(c,'typst','')).join('')
      return kids.map(c=>isCap(c)?capPrefix+content(c,'md')+'\n\n':visit(c,'md','')).join('')
    }
    if(!allowed.test(t)) warn('已简化元素 '+t+'，仅保留子内容')
    const rawStyle=el.getAttribute('style')
    if(rawStyle!==null){
     if((mode==='html'||mode==='epub')&&styleBlocks.test(t)){
      if(filterStyle(rawStyle).dropped)warn('未保留全部内联样式')
     }else warn('未保留全部内联样式')
    }
    if(mode==='docx') {
      if(t==='sub'||t==='sup')return content(el,mode,props+'<w:vertAlign w:val="'+(t==='sup'?'superscript':'subscript')+'"/>')
      if(t==='br') return '<w:r><w:br/></w:r>'
      if(t==='hr') return '<w:p>'+run('────────')+'</w:p>'
      if(t==='table') {
        const rows=Array.from((el as HTMLTableElement).rows)
        const spans=new Map<number,{width:number,end:number}>()
        let cols=1
        // Round 06 · Team F：源表格呈现属性 → DOCX 表格边框/单元格边距/间距与单元格宽度/对齐。
        // 数值白名单与 ingest/HTML 导出一致；border=0 不产生边框（DOCX 默认无边框）。
        const border=el.getAttribute('border'),cellspacing=el.getAttribute('cellspacing'),cellpadding=el.getAttribute('cellpadding')
        let tblPr=''
        if(cellspacing&&/^\d{1,3}$/.test(cellspacing))tblPr+='<w:tblCellSpacing w:w="'+(Number(cellspacing)*15)+'" w:type="dxa"/>'
        if(border&&/^\d{1,2}$/.test(border)&&Number(border)>0){
          const sz=Math.min(96,Number(border)*6)
          const edge=(name:string)=>'<w:'+name+' w:val="single" w:sz="'+sz+'" w:space="0" w:color="auto"/>'
          tblPr+='<w:tblBorders>'+edge('top')+edge('left')+edge('bottom')+edge('right')+edge('insideH')+edge('insideV')+'</w:tblBorders>'
        }
        if(cellpadding&&/^\d{1,3}$/.test(cellpadding)){
          const m=Number(cellpadding)*15
          const side=(name:string)=>'<w:'+name+' w:w="'+m+'" w:type="dxa"/>'
          tblPr+='<w:tblCellMar>'+side('top')+side('left')+side('bottom')+side('right')+'</w:tblCellMar>'
        }
        const jcVal:Record<string,string>={left:'left',center:'center',right:'right',justify:'both'}
        const alignCell=(s:string,align:string|null)=>{
          if(!align||!jcVal[align])return s
          const j='<w:jc w:val="'+jcVal[align]+'"/>'
          // R4-1: merge jc into paragraphs that already have pPr (heading/list styles)
          // instead of silently skipping them; then handle pPr-less and empty paragraphs.
          let out=s.replace(/<w:pPr>([\s\S]*?)<\/w:pPr>/g,(m,inner)=>/<w:jc[ />]/.test(inner)?m:'<w:pPr>'+inner+j+'</w:pPr>')
          out=out.replace(/<w:p>(?!<w:pPr>)/g,'<w:p><w:pPr>'+j+'</w:pPr>')
          out=out.replaceAll('<w:p/>','<w:p><w:pPr>'+j+'</w:pPr></w:p>')
          return out
        }
        const cellWidth=(c:HTMLTableCellElement):string=>{
          const v=c.getAttribute('width')
          if(!v)return ''
          if(/^\d{1,4}$/.test(v))return '<w:tcW w:w="'+(Number(v)*15)+'" w:type="dxa"/>'
          if(/^\d{1,3}%$/.test(v))return '<w:tcW w:w="'+(Number(v.slice(0,-1))*50)+'" w:type="pct"/>'
          return ''
        }
        const xmlRows=rows.map((row,y)=>{
          let x=0, cells=''
          const emit=(width:number,merge:string,inner='',tcExtra='',align:string|null=null)=>{
            const span=width>1?'<w:gridSpan w:val="'+width+'"/>':''
            cells+='<w:tc><w:tcPr>'+span+merge+tcExtra+'</w:tcPr>'+alignCell(inner,align)+alignCell('<w:p/>',align)+'</w:tc>'
            x+=width
          }
          const carry=()=>{
            while(spans.has(x)){
              const old=spans.get(x)!
              if(old.end===y)spans.delete(x)
              emit(old.width,'<w:vMerge w:val="continue"/>')
            }
          }
          for(const c of Array.from(row.cells)){
            carry()
            for(let j=1;j<c.colSpan;j++)if(spans.has(x+j))throw Error('表格合并区域重叠')
            if(c.rowSpan>1)spans.set(x,{width:c.colSpan,end:y+c.rowSpan-1})
            const align=c.getAttribute('align')
            emit(c.colSpan,c.rowSpan>1?'<w:vMerge w:val="restart"/>':'',wordBlocks(c,c.localName==='th'?'<w:b/>':''),cellWidth(c),align&&/^(left|center|right|justify)$/.test(align)?align:null)
          }
          carry()
          if([...spans.keys()].some(k=>k>=x))throw Error('表格存在缺失单元格')
          cols=Math.max(cols,x)
          return '<w:tr>'+cells+'</w:tr>'
        })
        if(spans.size)throw Error('合并单元格跨出表格范围')
        const grid='<w:gridCol w:w="'+Math.floor(9000/cols)+'"/>'.repeat(cols)
        return '<w:tbl><w:tblPr>'+tblPr+'</w:tblPr><w:tblGrid>'+grid+'</w:tblGrid>'+xmlRows.join('')+'</w:tbl>'
      }
      if(t==='ul'||t==='ol') {
        warn('列表标记转为普通文本')
        return Array.from(el.children,(li,i)=>wordBlocks(li,props,run(t==='ul'?'• ':String(Number(el.getAttribute('start')||1)+i)+'. '))).join('')
      }
      if(heading.test(t)) {
        const level=Number(t.slice(1))
        const hid=el.getAttribute('data-wc-id')
        const bm=hid?wcBookmark(hid):null
        return '<w:p><w:pPr><w:outlineLvl w:val="'+(level-1)+'"/></w:pPr>'+(bm?bm.start:'')+content(el,mode,'<w:b/><w:sz w:val="'+(42-3*level)+'"/>')+(bm?bm.end:'')+'</w:p>'
      }
      if(blocks.test(t)) return wordBlocks(el,props)
      const styles:Record<string,string>={b:'<w:b/>',strong:'<w:b/>',em:'<w:i/>',i:'<w:i/>',u:'<w:u w:val="single"/>',s:'<w:strike/>',code:'<w:rFonts w:ascii="Consolas"/>'}
      if(!styles[t]&&t!=='span') warn('DOCX 简化格式 '+t)
      return content(el,mode,props+(styles[t]||''))
    }
    if(mode==='md') {
      if(t==='sup'||t==='sub')return '<'+t+'>'+content(el,mode)+'</'+t+'>'
      if(t==='pre'||t==='code') {
        const raw=el.textContent||''
        const fence='\x60'.repeat(Math.max(t==='pre'?3:1,...(raw.match(/\x60+/g)||[]).map(s=>s.length+1)))
        return t==='pre'?fence+'\n'+raw+'\n'+fence+'\n\n':fence+raw+fence
      }
      if(t==='table'||t==='ul'||t==='ol') {
        warn('表格和列表使用内嵌 HTML')
        return visit(n,'html','')+'\n\n'
      }
      const text=content(n,mode)
      if(heading.test(t)) return '#'.repeat(Number(t[1]))+' '+text+'\n\n'
      if(t==='br') return '  \n'
      if(t==='hr') return '---\n\n'
      if(t==='blockquote') return text.trimEnd().replace(/^/gm,'> ')+'\n\n'
      if(blocks.test(t)) return text+'\n\n'
      const marks:Record<string,string>={b:'**',strong:'**',i:'*',em:'*',s:'~~'}
      const mark=marks[t]||''
      if(!mark&&t!=='span') warn('Markdown 简化格式 '+t)
      return mark+text+mark
    }
    if(textModes.has(mode)) {
      const inner=()=>content(el,mode)
      if(t==='br') return mode==='odt'?'<text:line-break/>':mode==='rtf'?'\\line ':mode==='latex'?'\\\\':mode==='typst'?'\\\n':'  \n'
      if(t==='hr') {
        if(mode==='odt')return '<text:p text:style-name="Phr"/>'
        if(mode==='rtf')return '\\pard\\plain\\brdrb\\brdrs\\brdrw10\\brsp20 \\par'
        if(mode==='latex')return '\\par\\noindent\\rule{\\linewidth}{0.4pt}\\par\n\n'
        if(mode==='typst')return '#line(length: 100%)\n\n'
        return '---\n\n'
      }
      if(t==='sub'||t==='sup') {
        const v=inner()
        if(mode==='latex')return t==='sub'?'\\textsubscript{'+v+'}':'\\textsuperscript{'+v+'}'
        if(mode==='typst')return t==='sub'?'#sub['+v+']':'#super['+v+']'
        if(mode==='quarto')return t==='sub'?'~'+v+'~':'^'+v+'^'
        if(mode==='odt')return '<text:span text:style-name="'+(t==='sub'?'Tsub':'Tsup')+'">'+v+'</text:span>'
        return t==='sub'?'{\\sub '+v+'}':'{\\super '+v+'}'
      }
      if(t==='b'||t==='strong'||t==='i'||t==='em'||t==='u'||t==='s'||t==='del'||t==='mark'||t==='span'||t==='code') {
        if(t==='span'){
          // 字色/高亮色 mark（textColor/highlightColor → span style）：HTML/EPUB 经
          // safe-style 白名单保留；其余格式显式降级（不静默丢失）。
          const hex=(p:string)=>{const v=el.style.getPropertyValue(p).trim();return /^#[0-9a-fA-F]{6}$/.test(v)?v.toLowerCase():null}
          const tc=hex('color'),hc=hex('background-color')
          if(tc||hc){
            const v=inner()
            if(mode==='html'||mode==='epub')return '<span style="'+(tc?'color:'+tc+';':'')+(hc?'background-color:'+hc:'')+'">'+v+'</span>'
            warn((mode||format).toUpperCase()+' 字色/高亮色降级为纯文本')
            return v
          }
          return inner()
        }
        if(t==='code') {
          const raw=el.textContent||''
          if(mode==='typst'||mode==='quarto') {const f=fenceFor(raw,1);return f+raw+f}
          if(mode==='latex')return '\\texttt{'+inner()+'}'
          if(mode==='odt')return '<text:span text:style-name="Tcode">'+inner()+'</text:span>'
          return '{\\f1 '+inner()+'}'
        }
        const v=inner()
        const bold=t==='b'||t==='strong',ital=t==='i'||t==='em',under=t==='u',strike=t==='s'||t==='del',mark=t==='mark'
        if(mode==='latex')return bold?'\\textbf{'+v+'}':ital?'\\emph{'+v+'}':under?'\\underline{'+v+'}':strike?'\\sout{'+v+'}':'\\colorbox{yellow}{'+v+'}'
        if(mode==='typst')return bold?'*'+v+'*':ital?'_'+v+'_':under?'#underline['+v+']':strike?'#strike['+v+']':'#highlight['+v+']'
        if(mode==='quarto')return bold?'**'+v+'**':ital?'*'+v+'*':under?'['+v+']{.underline}':strike?'~~'+v+'~~':'=='+v+'=='
        if(mode==='odt')return '<text:span text:style-name="'+(bold?'Tb':ital?'Ti':under?'Tu':strike?'Ts':'Tmark')+'">'+v+'</text:span>'
        return bold?'{\\b '+v+'}':ital?'{\\i '+v+'}':under?'{\\ul '+v+'}':strike?'{\\strike '+v+'}':'{\\highlight1 '+v+'}'
      }
      if(heading.test(t)) {
        const level=Number(t.slice(1)),v=inner()
        const hid=el.getAttribute('data-wc-id')
        if(mode==='latex') {
          const cmds=['section','subsection','subsubsection','paragraph','subparagraph']
          if(level<=5)return '\\'+cmds[level-1]+'{'+v+'}'+(hid?'\\label{'+hid+'}':'')+'\n\n'
          warn('LaTeX 标题层级超过 subparagraph，h6 以粗体段落表示')
          return '\\par\\textbf{'+v+'}\\par\n\n'
        }
        if(mode==='typst')return '='.repeat(level)+' '+v+'\n\n'
        if(mode==='quarto')return '#'.repeat(level)+' '+v+(hid?' {#sec-'+hid+'}':'')+'\n\n'
        if(mode==='odt')return '<text:h text:style-name="H'+level+'" text:outline-level="'+level+'">'+v+'</text:h>'
        return '\\pard\\plain\\outlinelevel'+(level-1)+'\\b\\fs'+[36,30,26,24,22,21][level-1]+' '+v+'\\b0\\fs22\\par'
      }
      if(t==='p'||t==='div') return mode==='odt'?odtBlocks(el,props||'Pn'):mode==='rtf'?rtfBlocks(el,Number(props)||0):inner()+'\n\n'
      if(t==='blockquote') {
        if(mode==='odt')return odtBlocks(el,'Pquote')
        if(mode==='rtf')return rtfBlocks(el,(Number(props)||0)+720)
        const v=inner()
        if(mode==='latex')return '\\begin{quote}\n'+v+'\\end{quote}\n\n'
        if(mode==='typst')return '#quote(block: true)[\n'+v.trim()+'\n]\n\n'
        return v.trimEnd().replace(/^/gm,'> ')+'\n\n'
      }
      if(t==='pre') {
        const raw=el.textContent||''
        if(mode==='odt')return raw.split('\n').map(l=>'<text:p text:style-name="Pcode">'+odtText(l)+'</text:p>').join('')
        if(mode==='rtf')return '\\pard\\plain\\f1 '+rtfText(raw)+'\\par'
        if(mode==='latex') {
          if(raw.includes('\\end{verbatim}')) {
            warn('代码块含 \\end{verbatim}，已改用逐行文本表示')
            return raw.split('\n').map(l=>'\\texttt{'+latexText(l)+'}\\\\\n').join('')+'\n'
          }
          return '\\begin{verbatim}\n'+raw+'\n\\end{verbatim}\n\n'
        }
        const f=fenceFor(raw,3),lang=codeLang(el)
        return f+lang+'\n'+raw+'\n'+f+'\n\n'
      }
      if(t==='ul'||t==='ol') {
        const items=Array.from(el.children).filter(c=>c.localName==='li')
        if(mode==='odt') {
          const start=el.getAttribute('start')
          return '<text:list text:style-name="'+(t==='ul'?'Lbul':'Lnum')+'">'+items.map((li,idx)=>
            '<text:list-item'+(t==='ol'&&idx===0&&start&&/^\d{1,9}$/.test(start)?' text:start-value="'+start+'"':'')+'>'+odtBlocks(li)+'</text:list-item>').join('')+'</text:list>'
        }
        if(mode==='rtf') {
          warn('RTF 列表标记转为普通文本')
          const start=Number(el.getAttribute('start')||1)
          return items.map((li,idx)=>rtfBlocks(li,(Number(props)||0)+360,rtfText(t==='ul'?'• ':String(start+idx)+'. '))).join('')
        }
        if(mode==='latex') {
          const env=t==='ul'?'itemize':'enumerate'
          const start=el.getAttribute('start')
          const opt=t==='ol'&&start&&/^\d{1,9}$/.test(start)?'[start='+start+']':''
          return '\\begin{'+env+'}'+opt+'\n'+items.map(li=>'\\item '+content(li,mode).replace(/\n+$/,'')+'\n').join('')+'\\end{'+env+'}\n\n'
        }
        const ordered=t==='ol'
        const start=Number(el.getAttribute('start')||1)
        const indent=mode==='typst'?'  ':ordered?'   ':'  '
        return '\n'+items.map((li,idx)=>{
          const body=content(li,mode).replace(/\n+$/,'')
          const lines=body.split('\n')
          const marker=ordered?String(start+idx)+'. ':'- '
          return marker+lines[0]+(lines.length>1?'\n'+lines.slice(1).map(l=>l?indent+l:l).join('\n'):'')
        }).join('\n')+'\n\n'
      }
      if(t==='table') {
        const model=tableModel(el as HTMLTableElement)
        if(mode==='odt') {
          const n=++tableCounter
          odtDynStyles.push(
            '<style:style style:name="Tb'+n+'" style:family="table"><style:table-properties table:align="margins" style:width="16cm"/></style:style>',
            '<style:style style:name="Tc'+n+'" style:family="table-column"><style:table-column-properties style:column-width="'+(16/model.cols).toFixed(3)+'cm"/></style:style>',
            '<style:style style:name="Td'+n+'" style:family="table-cell"><style:table-cell-properties fo:border="0.5pt solid #999999" fo:padding="0.1cm"/></style:style>')
          const rows=model.rows.map(slots=>'<table:table-row>'+slots.map(s=>{
            if(s.kind==='cc'||s.kind==='cr')return '<table:covered-table-cell/>'
            if(s.kind==='pad')return '<table:table-cell table:style-name="Td'+n+'" office:value-type="string"><text:p text:style-name="Pn"/></table:table-cell>'
            const span=(s.colspan>1?' table:number-columns-spanned="'+s.colspan+'"':'')+(s.rowspan>1?' table:number-rows-spanned="'+s.rowspan+'"':'')
            return '<table:table-cell table:style-name="Td'+n+'" office:value-type="string"'+span+'>'+odtBlocks(s.cell,s.cell.localName==='th'?'Pth':'Pn')+'</table:table-cell>'
          }).join('')+'</table:table-row>').join('')
          return '<table:table table:name="Table'+n+'" table:style-name="Tb'+n+'"><table:table-column table:style-name="Tc'+n+'" table:number-columns-repeated="'+model.cols+'"/>'+rows+'</table:table>'
        }
        if(mode==='rtf') {
          const cw=Math.floor(9000/model.cols)
          return model.rows.map(slots=>{
            let defs='',cells='',x=0
            for(const s of slots){
              const width=s.kind==='cell'?s.colspan:1
              for(let j=0;j<width;j++){
                x++
                let flags=''
                if(s.kind==='cell'){if(s.colspan>1)flags+=j===0?'\\clmgf':'\\clmrg';if(s.rowspan>1&&j===0)flags+='\\clvmgf'}
                else if(s.kind==='cc')flags='\\clmrg'
                else if(s.kind==='cr')flags='\\clvmrg'
                defs+='\\clbrdrt\\brdrs\\brdrw10\\clbrdrl\\brdrs\\brdrw10\\clbrdrb\\brdrs\\brdrw10\\clbrdrr\\brdrs\\brdrw10'+flags+'\\cellx'+(x*cw)
              }
              if(s.kind==='cell'){
                const c=s.cell
                if(c.querySelector('table,ul,ol,pre')){
                  warn('RTF 表格单元格内的嵌套块级结构已简化为文本')
                  cells+='\\pard\\intbl '+rtfText(c.textContent||'')+'\\cell'
                } else cells+='\\pard\\intbl '+(c.localName==='th'?'{\\b '+rtfCell(c)+'}':rtfCell(c))+'\\cell'
              } else cells+='\\cell'
            }
            return '\\trowd\\trgaph108\\trleft0'+defs+cells+'\\row'
          }).join('')
        }
        if(mode==='latex') {
          const spec='|'+Array(model.cols).fill('l|').join('')
          const rows=model.rows.map(slots=>{
            const cells:string[]=[]
            for(const s of slots){
              if(s.kind==='cc')continue
              if(s.kind==='cr'||s.kind==='pad'){cells.push('');continue}
              let txt=latexCell(s.cell)
              if(s.cell.localName==='th')txt='\\textbf{'+txt+'}'
              if(s.rowspan>1)txt='\\multirow{'+s.rowspan+'}{*}{'+txt+'}'
              if(s.colspan>1)txt='\\multicolumn{'+s.colspan+'}{|l|}{'+txt+'}'
              cells.push(txt)
            }
            return cells.join(' & ')+' \\\\\\hline'
          })
          return '\\begin{tabular}{'+spec+'}\\hline\n'+rows.join('\n')+'\n\\end{tabular}\n\n'
        }
        if(mode==='typst') {
          const cells:string[]=[]
          model.rows.forEach((slots,ri)=>{
            const rowCells:string[]=[]
            for(const s of slots){
              if(s.kind==='cc'||s.kind==='cr')continue
              if(s.kind==='pad'){rowCells.push('[]');continue}
              let txt=content(s.cell,mode).trim()
              if(s.cell.localName==='th')txt='*'+txt+'*'
              const attrs=(s.colspan>1?'colspan: '+s.colspan:'')+(s.rowspan>1?(s.colspan>1?', ':'')+'rowspan: '+s.rowspan:'')
              rowCells.push(attrs?'table.cell('+attrs+')['+txt+']':'['+txt+']')
            }
            if(ri===0&&slots.some(s=>s.kind==='cell'&&s.cell.localName==='th'))cells.push('table.header('+rowCells.join(', ')+')')
            else cells.push(...rowCells)
          })
          return '#table(columns: '+model.cols+',\n  '+cells.join(',\n  ')+',\n)\n\n'
        }
        // quarto
        if(model.rows.some(r=>r.some(s=>s.kind==='cell'&&(s.colspan>1||s.rowspan>1)))) {
          warn('Quarto 管道表格不支持合并单元格，保留内嵌 HTML 表格（仅 HTML 输出有效）')
          return visit(el,'html','')+'\n\n'
        }
        const firstRow=(el as HTMLTableElement).rows[0]
        const hasHead=(el as HTMLTableElement).tHead!==null||(firstRow?Array.from(firstRow.cells).some(c=>c.localName==='th'):false)
        if(!hasHead)warn('Quarto 管道表格以首行为表头（原表无表头）')
        const cellText=(c:HTMLTableCellElement)=>content(c,'quarto').replace(/\n{2,}/g,'<br>').replace(/\n/g,' ').trim()
        const lines=model.rows.map(r=>'| '+r.map(s=>s.kind==='cell'?cellText(s.cell):'').join(' | ')+' |')
        const align='|'+Array(model.cols).fill('---|').join('')
        return (lines[0]||'| |')+'\n'+align+'\n'+lines.slice(1).join('\n')+'\n\n'
      }
      if(t==='figure')return mode==='odt'?odtBlocks(el):mode==='rtf'?rtfBlocks(el):inner()+'\n\n'
      if(t==='figcaption') {
        const v=inner()
        if(mode==='odt')return '<text:p text:style-name="Pcap">'+v+'</text:p>'
        if(mode==='rtf')return '\\pard\\plain\\i '+v+'\\i0\\par'
        if(mode==='latex')return '{\\small '+v+'}\\par\n\n'
        if(mode==='typst')return '#emph['+v+']\n\n'
        return '*'+v+'*\n\n'
      }
      return inner()
    }
    if(!allowed.test(t)) return content(el,mode)
    if(t==='hr'||t==='br') return '<'+t+'/>'
    let attributes=''
    for(const key of ['colspan','rowspan','start']) {
      const v=el.getAttribute(key)
      if(v&&/^\d{1,5}$/.test(v)) attributes+=' '+key+'="'+v+'"'
    }
    // Round 06 · Team F：表格呈现属性受控还原（安全数值/枚举白名单，与 ingest 同口径）。
    // 仅 table 的 border/cellspacing/cellpadding 与 td/th 的 align/width；其余标签不携带。
    const presentRe:Record<string,RegExp>={border:/^\d{1,2}$/,cellspacing:/^\d{1,3}$/,cellpadding:/^\d{1,3}$/,align:/^(left|center|right|justify)$/,width:/^(\d{1,4}|\d{1,3}%)$/}
    const presentKeys=t==='table'?['border','cellspacing','cellpadding']:(t==='td'||t==='th')?['align','width']:[]
    for(const key of presentKeys){
      const v=el.getAttribute(key)
      if(v&&presentRe[key].test(v))attributes+=' '+key+'="'+v+'"'
    }
    // 标题书签锚（HTML/EPUB）：xref 锚链接的目标。
    if(heading.test(t)){const hid=el.getAttribute('data-wc-id');if(hid)attributes+=' id="'+xml(hid)+'"'}
    if(styleBlocks.test(t)){
     let s=filterStyle(el.getAttribute('style')||'').css
     // Round 06：确定 px basis 的 row-wrap flex 子元素导出侧比例横排还原
     // （仅 HTML/EPUB；编辑器与 pdf-paged 不变；见 safe-style.ts 取舍记录）。
     if((format==='html'||format==='epub')&&s){
       const basis=flexFitBasis(el)
       if(basis!==null){
         const parts=s.split(';').filter(p=>!/^flex-(grow|shrink|basis):/.test(p)&&!/^min-width:/.test(p))
         parts.push('flex:'+basis+' 1 0px','min-width:0px')
         s=parts.join(';')
       }
     }
     // Round 06：容器/祖先声明宽度还原（min-width 覆盖，数值来自源声明与 CSSOM）。
      const mw=flexWidths.get(el)
      if(mw!==undefined){
        // R4-2: never drop a larger source min-width; take the max of source + need.
        const srcMin=/(?:^|;)\s*min-width:\s*([\d.]+)px/.exec(s)
        const need=Math.max(mw,srcMin?parseFloat(srcMin[1]):0)
        const parts=s.split(';').filter(p=>p&&!/^min-width:/.test(p))
        parts.push('min-width:'+need+'px')
        s=parts.join(';')
      }
     if(s)attributes+=' style="'+xml(s)+'"'
    }
    return '<'+t+attributes+'>'+content(n,mode)+'</'+t+'>'
  }
  function wordBlocks(node:Node,props='',prefix=''):string {
    let result='',inline=prefix
    for(const child of Array.from(node.childNodes)) {
      if(child.nodeType===1&&blocks.test((child as Element).localName)) {
        if(inline&&((child as Element).localName==='p')) {
          inline+=content(child,'docx',props)
          result+='<w:p>'+inline+'</w:p>'
          inline=''
          continue
        }
        if(inline) result+='<w:p>'+inline+'</w:p>'
        inline=''
        result+=visit(child,'docx',props)
      } else inline+=visit(child,'docx',props)
    }
    return result+(inline||!result?'<w:p>'+inline+'</w:p>':'')
  }
  // ODT block assembly: paragraph style carried through props so nested blocks keep their style.
  function odtBlocks(node:Node,para='Pn'):string {
    let result='',inline=''
    for(const child of Array.from(node.childNodes)) {
      if(child.nodeType===1&&blocks.test((child as Element).localName)) {
        const ct=(child as Element).localName
        if(inline&&ct==='p') {
          inline+=content(child,'odt')
          result+='<text:p text:style-name="'+para+'">'+inline+'</text:p>'
          inline=''
          continue
        }
        if(inline)result+='<text:p text:style-name="'+para+'">'+inline+'</text:p>'
        inline=''
        result+=visit(child,'odt',para)
      } else inline+=visit(child,'odt','')
    }
    return result+(inline||!result?'<text:p text:style-name="'+para+'">'+inline+'</text:p>':'')
  }
  // RTF block assembly: props carries the paragraph indent (twips).
  function rtfBlocks(node:Node,indent=0,prefix=''):string {
    const pard='\\pard\\plain'+(indent?'\\li'+indent:'')+' '
    let result='',inline=prefix
    for(const child of Array.from(node.childNodes)) {
      if(child.nodeType===1&&blocks.test((child as Element).localName)) {
        const ct=(child as Element).localName
        if(inline&&ct==='p') {
          inline+=content(child,'rtf')
          result+=pard+inline+'\\par'
          inline=''
          continue
        }
        if(inline)result+=pard+inline+'\\par'
        inline=''
        result+=visit(child,'rtf',String(indent))
      } else inline+=visit(child,'rtf','')
    }
    return result+(inline||!result?pard+inline+'\\par':'')
  }
  function rtfCell(cell:HTMLTableCellElement):string {
    const parts:string[]=[]
    for(const n of Array.from(cell.childNodes)) {
      if(n.nodeType===1&&blocks.test((n as Element).localName))parts.push(content(n,'rtf'))
      else parts.push(visit(n,'rtf',''))
    }
    return parts.join('\\line ')
  }
  function latexCell(cell:HTMLTableCellElement):string {
    if(cell.querySelector('table,ul,ol,pre')) {
      warn('LaTeX 表格单元格内的嵌套块级结构已简化为文本')
      return latexText(cell.textContent||'')
    }
    return Array.from(cell.childNodes,n=>n.nodeType===1&&blocks.test((n as Element).localName)?content(n,'latex').replace(/\n+/g,' '):visit(n,'latex','')).join('').trim()
  }
  const rawTitle=title||'文枢文档'
  const body=docx?wordBlocks(dom):format==='rtf'?rtfBlocks(dom):format==='pdf-paged'?content(dom,'html'):content(dom,format)
  const name=xml(rawTitle)
  let bytes:Uint8Array
  if(docx)bytes=wordZip(body,pictures)
  else if(format==='epub')bytes=bookZip(name,body,pictures)
  else if(format==='odt')bytes=odtZip(name,body,odtDynStyles.join(''),pictures)
  else if(format==='rtf')bytes=strToU8('{\\rtf1\\ansi\\ansicpg1252\\uc1\\deff0{\\fonttbl{\\f0\\fswiss\\fcharset134 Microsoft YaHei;}{\\f1\\fmodern\\fcharset0 Consolas;}}{\\colortbl;\\red255\\green255\\blue0;}\\viewkind4'+'\\pard\\plain\\qc\\b\\fs36 '+rtfText(rawTitle)+'\\b0\\fs22\\par'+body+'}')
  else if(format==='latex')bytes=strToU8('\\documentclass[UTF8]{ctexart}\n\\usepackage{amsmath,amssymb}\n\\usepackage{graphicx}\n\\usepackage{hyperref}\n\\usepackage[normalem]{ulem}\n\\usepackage{multirow}\n\\usepackage{enumitem}\n\\usepackage{xcolor}\n\\hypersetup{colorlinks=true,linkcolor=blue,urlcolor=blue}\n\\title{'+latexText(rawTitle)+'}\n\\begin{document}\n\\maketitle\n'+body+'\\end{document}\n')
  else if(format==='typst')bytes=strToU8('#set page(paper: "a4", margin: (x: 2.2cm, y: 2.2cm))\n#set text(font: ("Microsoft YaHei", "Noto Sans CJK SC"), size: 11pt, lang: "zh")\n#set par(justify: true, leading: 0.9em)\n#set heading(numbering: none)\n\n#align(center)[#text(size: 20pt, weight: "bold")['+typstText(rawTitle)+']]\n\n'+body)
  else if(format==='quarto')bytes=strToU8('---\ntitle: "'+rawTitle.replace(/\\/g,'\\\\').replace(/"/g,'\\"')+'"\nformat:\n  html:\n    toc: true\n  pdf:\n    documentclass: ctexart\n    pdf-engine: xelatex\n  docx: default\n---\n\n'+body)
  else if(format==='pdf-paged')bytes=strToU8(pagedDoc(rawTitle,dom,body,warn,{toc:(dom as HTMLElement).dataset.wcToc!=='0',bookmarks:(dom as HTMLElement).dataset.wcBookmarks!=='0'}))
  else bytes=strToU8(md?body:
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>'+name+'</title><style>body{max-width:48rem;margin:3rem auto;line-height:1.8}table{border-collapse:collapse}td,th{border:1px solid #aaa;padding:6px}pre{white-space:pre-wrap}.wc-eq{display:flex;align-items:center;justify-content:center;gap:.6em;margin:.8em 0}.wc-eq-num{color:#555;font-size:.9em}.wc-figure{text-align:center;margin:1.2em 0}.wc-figure figcaption{font-size:.9em;color:#555;margin-top:.4em}.wc-xref-missing{color:#b3261e;font-weight:bold}</style><body>'+body+'</body></html>')
  return {bytes,losses:[...losses]}
}

export async function publish(format:string,title:string,dom:HTMLElement,fileName?:string):Promise<void> {
  const ext=format.toLowerCase().replace(/^markdown$/,'md')
  if(ext==='pdf') {
    await document.fonts.ready
    window.print()
    return
  }
  if(ext==='pdf-paged') {
    await publishPaged(title,dom)
    return
  }
  if(!['docx','epub','html','md','odt','rtf','latex','typst','quarto'].includes(ext)) throw Error('不支持该出版格式')
  if(['docx','epub','odt','rtf'].includes(ext)) {
    await Promise.allSettled(Array.from(dom.querySelectorAll('img[src^="data:image/"]'),img=>(img as HTMLImageElement).decode()))
  }
  const {bytes,losses}=renderPublication(ext,title,dom)
  if(losses.length&&!window.confirm('导出差异\n'+losses.join('\n')+'\n继续保存？')) return
  const fileExt=ext==='latex'?'tex':ext==='typst'?'typ':ext==='quarto'?'qmd':ext
  // 文件名：用户输入优先（出版抽屉「文件名」），缺省用标题；去除路径非法字符与已有扩展名。
  const base=((fileName||'').trim().replace(/\.[a-z0-9]{1,8}$/i,'')||title||'文枢文档').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,100)
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([new Uint8Array(bytes)]))
  a.download=base+'.'+fileExt
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),60000)
}
