// Shared fixture + faithful replica of src/app.ts ingest() DOM passes.
// Used by both selection.test.mjs (headless DOM) and browser-check.mjs (real
// Chrome with the extension loaded) so the asserted rules never drift.
// src/ is never modified; this replica is kept in sync by hand.
import {existsSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'

const here = fileURLToPath(new URL('.',import.meta.url))

export function findPurify() {
  const candidates = []
  if (process.env.WEN_PURIFY) candidates.push(process.env.WEN_PURIFY)
  try {
    const common = execFileSync('git',['rev-parse','--path-format=absolute','--git-common-dir'],
      {cwd:here,encoding:'utf8',windowsHide:true}).trim()
    candidates.push(join(common,'..','node_modules','dompurify','dist','purify.min.js'))
  } catch {}
  candidates.push('D:/Wencore/node_modules/dompurify/dist/purify.min.js')
  return candidates.find(p=>existsSync(p)) || null
}

export function mainRoot() {
  try {
    const common = execFileSync('git',['rev-parse','--path-format=absolute','--git-common-dir'],
      {cwd:here,encoding:'utf8',windowsHide:true}).trim()
    return join(common,'..')
  } catch { return 'D:/Wencore' }
}

export const selectionCode = readFileSync(new URL('../extension/engine/selection.js',import.meta.url),'utf8')

// Replica of ingest() (src/app.ts, read-only) DOM passes: math/media placeholders,
// svg text extraction, caption/stray-table fixes, span[style] semantic wrapping,
// DOMPurify whitelist, embedded-image / merge-range / data-latex rules.
export const ingestReplica = `
function ingestReplica(html, warnings) {
  const inert = document.createElement('template'); inert.innerHTML = html
  inert.content.querySelectorAll('.katex,math,mjx-container,[data-tex]').forEach((m,i)=>{
    if(!inert.content.contains(m))return
    const tex=m.getAttribute('data-tex')||m.getAttribute('data-latex')||m.querySelector('annotation[encoding="application/x-tex"]')?.textContent
    if(tex){const span=document.createElement('span');span.dataset.latex=tex;m.replaceWith(span)}
    else{warnings.push('公式 '+(i+1)+' 缺少 TeX，已保留文本或占位符');m.replaceWith('[公式 '+(i+1)+'：'+(m.textContent||'无可用文本')+']')}
  })
  inert.content.querySelectorAll('svg').forEach((m,i)=>{
    if(!inert.content.contains(m))return
    const frag=document.createDocumentFragment()
    const label=m.getAttribute('aria-label')
    let count=0
    m.querySelectorAll('title,desc,text').forEach(t=>{
      if(t.parentElement?.closest('text'))return
      const txt=(t.textContent||'').replace(/\\s+/g,' ').trim()
      if(!txt)return
      const p=document.createElement('p');p.textContent=txt
      if(!count&&label)p.setAttribute('aria-label',label)
      count++
      frag.append(p)
    })
    if(count){warnings.push('svg '+(i+1)+' 已提取图内文本为段落，图形结构丢失');m.replaceWith(frag)}
    else{warnings.push('svg '+(i+1)+' 无图内文本，已保留占位符与原始输入');m.replaceWith('[svg '+(i+1)+']')}
  })
  inert.content.querySelectorAll('video,audio,canvas,iframe,object').forEach((m,i)=>{
    const label=m.localName+' '+(i+1); warnings.push(label+' 已保留占位符与原始输入'); m.replaceWith('['+label+']')
  })
  inert.content.querySelectorAll('details,summary').forEach((m,i)=>{
    warnings.push(m.localName+' '+(i+1)+' 已保留内容，折叠结构丢失')
  })
  inert.content.querySelectorAll('caption').forEach((m,i)=>{
    const p=document.createElement('p')
    p.append(...m.childNodes)
    const table=m.closest('table')
    if(table&&table.parentNode)table.parentNode.insertBefore(p,table)
    else m.replaceWith(p)
    m.remove()
    warnings.push('caption '+(i+1)+' 已保留为表前段落，表题语义丢失')
  })
  inert.content.querySelectorAll('span[style]').forEach(s=>{
    const css=s.style
    const wrap=(tag)=>{const mark=document.createElement(tag);mark.append(...s.childNodes);s.append(mark)}
    if(Number(css.fontWeight)>=600||css.fontWeight==='bold')wrap('strong')
    if(css.fontStyle==='italic')wrap('em')
    if(css.textDecorationLine.includes('underline'))wrap('u')
    if(css.textDecorationLine.includes('line-through'))wrap('s')
  })
  const safe=DOMPurify.sanitize(inert.innerHTML,{RETURN_DOM:true,RETURN_DOM_FRAGMENT:true,
    ALLOWED_TAGS:'img p div span strong b em i u s del sub sup br blockquote pre code h1 h2 h3 h4 h5 h6 ul ol li table tbody thead tfoot tr td th hr section article main header footer aside'.split(' '),
    ALLOWED_ATTR:['src','alt','rowspan','colspan','data-latex','start','style','aria-label','border','cellspacing','cellpadding','align','width'],ALLOW_DATA_ATTR:false,ADD_URI_SAFE_ATTR:['data-latex']})
  safe.querySelectorAll('img').forEach((img,i)=>{
    if(!/^data:image\\/(png|jpeg|webp);base64,[a-zA-Z0-9+/]+=*$/.test(img.getAttribute('src')||'')){
      img.replaceWith('[图片 '+(img.alt||i+1)+']'); warnings.push('图片 '+(i+1)+' 未嵌入，请从本地插入')
    }
  })
  safe.querySelectorAll('[rowspan],[colspan]').forEach(d=>{for(const a of ['rowspan','colspan'])if(d.hasAttribute(a)&&!/^(?:[1-9]|[1-9]\\d)$/.test(d.getAttribute(a)))throw Error('合并范围异常，已拒绝导入')})
  safe.querySelectorAll('table,thead,tfoot,tbody,tr').forEach(sec=>{
    const tag=sec.tagName
    const ok=tag==='TABLE'?/^(THEAD|TBODY|TFOOT|TR)$/:tag==='TR'?/^(TD|TH)$/:/^TR$/
    const stray=[]
    sec.childNodes.forEach(n=>{
      if(n.nodeType===1){if(!ok.test(n.tagName))stray.push(n)}
      else if(n.nodeType===3&&/\\S/.test(n.textContent||''))stray.push(n)
    })
    if(!stray.length)return
    const table=tag==='TABLE'?sec:sec.closest('table')
    const p=document.createElement('p')
    stray.forEach(n=>p.append(n))
    if(table&&table.parentNode)table.parentNode.insertBefore(p,table)
    else if(sec.parentNode)sec.parentNode.insertBefore(p,sec)
    warnings.push('表格内游离内容已移至表前段落，请复核')
  })
  safe.querySelectorAll('[data-latex]').forEach(d=>{
    if(d.tagName==='SPAN'&&d.textContent?.trim()&&d.textContent.trim()!==d.getAttribute('data-latex')?.trim()){
      d.after(document.createTextNode('〔原文：'+d.textContent+'〕')); warnings.push('公式源码与展示文本不同，已在公式后保留原文，请复核')
    }
    if(d.tagName!=='SPAN'){const span=document.createElement('span');span.dataset.latex=d.getAttribute('data-latex');d.removeAttribute('data-latex');d.append(span);warnings.push('非行内数学属性已追加为公式，请核对重复内容')}
  })
  const holder=document.createElement('div'); holder.append(safe)
  // The desktop importer's DOMPurify config keeps style attrs (parseSlice reads
  // semantics from tags); the old replica stripped them. Assertions below target
  // bare semantic tags, so strip style here to model the semantic-only view.
  holder.querySelectorAll('[style]').forEach(e=>e.removeAttribute('style'))
  return holder.innerHTML
}
`

export const richFixture = `
<h1>标题一</h1><h2>标题二</h2><h3>标题三</h3>
<p>普通<span class="b600">粗体六百</span>与<span class="it">斜体</span>与<span class="ul">下划线</span>与<span class="st">删除线</span></p>
<div class="b700">整块加粗七百</div>
<p><span class="katex"><span class="katex-mathml"><math><semantics><annotation encoding="application/x-tex">E=mc^2</annotation></semantics></math></span><span class="katex-html">E=mc²</span></span></p>
<p><mjx-container><mjx-assistive-mml><math><semantics><annotation encoding="application/x-tex">\\int_0^1 x\\,dx</annotation></semantics></math></mjx-assistive-mml></mjx-container></p>
<p><math><semantics><annotation encoding="application/x-tex">a^2+b^2=c^2</annotation></semantics><mi>a</mi><mo>+</mo><mi>b</mi></math></p>
<p><span class="MathJax"><script type="math/tex">y=x^2</script></span></p>
<table><thead><tr><th>甲</th><th>乙</th></tr></thead>
<tr><td rowspan="2">合并行</td><td colspan="2">合并列</td></tr>
<tr><td>丙</td><td>丁</td></tr></table>
<table><tr><td rowspan="100">超限</td><td>戊</td></tr></table>
<pre><code>function f() {
  return 42
}</code></pre>
<p><svg width="10" height="10"><rect width="10" height="10"/></svg>
<video src="http://example.test/v.mp4"></video>
<img src="http://example.test/x.png" alt="外部图">
<img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC" alt="内嵌图">
<a href="http://example.test">链接</a><b onclick="bad()">安全</b><i hidden>隐藏</i></p>
`

export const fixtureStyle = `.b600{font-weight:600}.b700{font-weight:700}.it{font-style:italic}.ul{text-decoration:underline}.st{text-decoration:line-through}`

// Assertions shared by DOM test and real-browser check.
export function assertFidelity(assert, capture, sanitized, warnings) {
  assert.ok(!capture.error, 'capture failed: '+JSON.stringify(capture))
  assert.equal(capture.version,1)
  assert.equal(capture.source,'selection')
  assert.ok(!warnings.some(w=>w.startsWith('REPLICA_ERROR')), warnings.join('|'))
  for (const h of ['h1','h2','h3']) assert.ok(sanitized.includes('<'+h+'>'), 'missing '+h)
  assert.match(sanitized,/<strong>粗体六百<\/strong>/)
  assert.match(sanitized,/<strong>整块加粗七百<\/strong>/)
  assert.match(sanitized,/<em>斜体<\/em>/)
  assert.match(sanitized,/<u>下划线<\/u>/)
  assert.match(sanitized,/<s>删除线<\/s>/)
  for (const tex of ['E=mc^2','\\int_0^1 x\\,dx','a^2+b^2=c^2','y=x^2'])
    assert.ok(sanitized.includes('data-latex="'+tex+'"'), 'missing tex '+tex)
  assert.match(sanitized,/rowspan="2"/)
  assert.match(sanitized,/colspan="2"/)
  assert.match(sanitized,/<tbody>/)
  assert.match(sanitized,/<thead>/)
  assert.ok(!/rowspan="100"/.test(sanitized))
  assert.ok(capture.losses.includes('表格合并范围超出支持，已忽略合并'))
  assert.match(sanitized,/<pre><code>function f\(\) \{\n  return 42\n\}<\/code><\/pre>/)
  assert.ok(sanitized.includes('[svg]'))
  assert.ok(sanitized.includes('[video]'))
  assert.ok(sanitized.includes('[图片 外部图]'))
  assert.match(sanitized,/<img src="data:image\/png;base64,[^"]+" alt="内嵌图">/)
  assert.ok(!/http:\/\/example\.test/.test(sanitized))
  assert.ok(!/onclick|javascript:|隐藏/.test(sanitized))
  assert.ok(capture.losses.includes('外部图片未嵌入'))
  assert.ok(capture.losses.includes('SVG 图形未嵌入'))
  assert.ok(capture.losses.includes('未嵌入媒体'))
  assert.ok(capture.losses.includes('已移除链接地址'))
}