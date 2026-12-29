// reading/engine.mjs — Team H-reading（Round 10，goal 四.4 阅读与知识管理底层）
// 阅读引擎：把 PDF/EPUB 真实解析为统一可阅读结构（文本层，不做渲染；阅读 UI 归 WorkBuddy）。
//
// PDF：pdfjs-dist（Mozilla PDF.js，Apache-2.0）legacy build 的 Node 无渲染文本提取。
//   - 仅 getTextContent/getMetadata/getOutline，不触碰 canvas：@napi-rs/canvas 是 optional
//     渲染依赖，文本层无需安装（本机未安装也验证通过）。
//   - cMapUrl/standardFontDataUrl 指向包内 cmaps/standard_fonts，保证 CJK/标准字体文本映射。
// EPUB：fflate（MIT，已有依赖）解包 + @xmldom/xmldom（MIT）解析
//   container.xml → OPF(metadata/manifest/spine) → nav(EPUB3)/NCX(EPUB2) → XHTML 正文。
//   取舍：epub.js 面向浏览器（import 即需 window/document/DOMParser），纯 Node 不可直接用，
//   引入 jsdom 代价大且与本仓库无头测试口径不符，故自研等效解析（详见 docs/reading-round-10.md）。
//
// 统一结构：{kind:'pdf'|'epub', title, text, meta, toc, pages?/chapters?}
//   parsePdf(file)  → {kind,title,text,pages:[{n,text}],toc,meta}
//   parseEpub(file) → {kind,title,text,chapters:[{id,href,title,html,text}],toc,meta}
//   toc 节点：{label, page?(PDF 1 基), href?(EPUB zip 内路径,可含#片段), children:[...]}
import {readFileSync, statSync, realpathSync, existsSync} from 'node:fs'
import {join, dirname, extname, basename, resolve, sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {unzipSync, strFromU8} from 'fflate'
import {DOMParser, XMLSerializer} from '@xmldom/xmldom'
import {getDocument, GlobalWorkerOptions} from 'pdfjs-dist/legacy/build/pdf.mjs'

export const MAX_READ_BYTES = 128 * 1024 * 1024   // 单文件上限（路由层）
const MAX_PAGES = 5000                            // PDF 页数上限（防 DoS）
const MAX_EPUB_UNPACKED = 256 * 1024 * 1024       // EPUB 解压后总量上限（zip 炸弹缓解）
const MAX_EPUB_ENTRIES = 20000

// pdf.js 资源目录（cmaps/standard_fonts 随包分发，Node 侧按文件路径读取）
// 注意：pdf.js 校验工厂 URL 必须以 '/' 结尾，Windows 下统一转正斜杠。
const bundledRoot = dirname(fileURLToPath(import.meta.url))
const hasBundledPdfjs = existsSync(join(bundledRoot, 'pdf.worker.mjs'))
if (hasBundledPdfjs) GlobalWorkerOptions.workerSrc = new URL('pdf.worker.mjs', import.meta.url).href
const pdfjsRoot = hasBundledPdfjs ? bundledRoot : dirname(dirname(dirname(fileURLToPath(import.meta.resolve('pdfjs-dist/legacy/build/pdf.mjs')))))
const pdfDir = p => join(pdfjsRoot, p).replace(/\\/g, '/') + '/'
const PDF_OPTS = {
  cMapUrl: pdfDir('cmaps'),
  cMapPacked: true,
  standardFontDataUrl: pdfDir('standard_fonts'),
  useWorkerFetch: false,
  useSystemFonts: true,
  disableFontFace: true,
  isEvalSupported: false,
  verbosity: 0,
}

function readBytes(file) {
  if (typeof file !== 'string' || !file.trim()) throw Error('缺少文件路径')
  const st = statSync(file)
  if (!st.isFile()) throw Error('不是文件')
  if (st.size > MAX_READ_BYTES) throw Error('文件过大')
  return new Uint8Array(readFileSync(file))
}

// PDF 日期 D:YYYYMMDDHHmmSS+HH'mm' → ISO（无法解析时原样返回）
function pdfDate(s) {
  if (typeof s !== 'string') return null
  const m = /^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/.exec(s)
  if (!m) return s
  const [, Y, Mo = '01', D = '01', h = '00', mi = '00', se = '00'] = m
  let iso = `${Y}-${Mo}-${D}T${h}:${mi}:${se}`
  const tz = /([Z+-])(\d{2})?'?(\d{2})?'?\s*$/.exec(s.slice(m[0].length))
  if (tz) iso += tz[1] === 'Z' ? 'Z' : `${tz[1]}${tz[2] ?? '00'}:${tz[3] ?? '00'}`
  else iso += 'Z'
  return iso
}

async function outlineNodes(doc, items, depth = 0) {
  if (!Array.isArray(items) || depth > 8) return []
  const out = []
  for (const it of items.slice(0, 1000)) {
    if (!it || typeof it !== 'object') continue
    let page = null
    try {
      const dest = typeof it.dest === 'string' ? await doc.getDestination(it.dest) : it.dest
      if (Array.isArray(dest) && dest[0] != null) {
        page = typeof dest[0] === 'number' ? dest[0] + 1 : (await doc.getPageIndex(dest[0])) + 1
      }
    } catch {}
    out.push({label: String(it.title ?? ''), page, children: await outlineNodes(doc, it.items, depth + 1)})
  }
  return out
}

// parsePdf(file)：文本层提取（页码 1 基），无 canvas 渲染。
export async function parsePdf(file) {
  const data = readBytes(file)
  const task = getDocument({data, ...PDF_OPTS})
  try {
    const doc = await task.promise
    if (doc.numPages > MAX_PAGES) throw Error('页数过多')
    const md = await doc.getMetadata().catch(() => null)
    const info = md?.info ?? {}
    const pages = []
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n)
      const tc = await page.getTextContent()
      const text = tc.items.map(it => it.str + (it.hasEOL ? '\n' : '')).join('')
        .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
      pages.push({n, text})
      page.cleanup()
    }
    const toc = await outlineNodes(doc, await doc.getOutline().catch(() => null))
    const title = (typeof info.Title === 'string' && info.Title.trim()) ? info.Title.trim() : basename(file, extname(file))
    const meta = {
      pageCount: doc.numPages,
      pdfVersion: info.PDFFormatVersion ?? null,
      author: info.Author || null,
      subject: info.Subject || null,
      keywords: info.Keywords || null,
      creator: info.Creator || null,
      producer: info.Producer || null,
      creationDate: pdfDate(info.CreationDate),
      modDate: pdfDate(info.ModDate),
      language: info.Language || null,
      encrypted: !!info.EncryptFilterName,
      outline: toc,
    }
    return {kind: 'pdf', title, text: pages.map(p => p.text).join('\n\n'), pages, toc, meta}
  } finally {
    await task.destroy().catch(() => {})
  }
}

// ---------- EPUB ----------
const DC_NS = 'http://purl.org/dc/elements/1.1/'
const OPS_NS = 'http://www.idpf.org/2007/ops'
const BLOCK = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote', 'section',
  'article', 'figure', 'figcaption', 'pre', 'tr', 'table', 'ul', 'ol', 'nav', 'header', 'footer',
  'aside', 'main', 'dt', 'dd', 'address'])

// XHTML 里常见的 HTML 命名实体在纯 XML 解析器中未定义，先转数值引用（保真且避免解析中断）
const HTML_ENTITIES = {nbsp: 160, iexcl: 161, cent: 162, pound: 163, curren: 164, yen: 165, brvbar: 166, sect: 167, uml: 168, copy: 169, ordf: 170, laquo: 171, not: 172, shy: 173, reg: 174, macr: 175, deg: 176, plusmn: 177, sup2: 178, sup3: 179, acute: 180, micro: 181, para: 182, middot: 183, cedil: 184, sup1: 185, ordm: 186, raquo: 187, frac14: 188, frac12: 189, frac34: 190, iquest: 191, times: 215, divide: 247, fnof: 402, hellip: 8230, mdash: 8212, ndash: 8211, lsquo: 8216, rsquo: 8217, ldquo: 8220, rdquo: 8221, bull: 8226, dagger: 8224, permil: 8240, prime: 8242, Prime: 8243, larr: 8592, rarr: 8594, uarr: 8593, darr: 8595, harr: 8596, trade: 8482}
const xmlNormalize = s => s.replace(/&([a-zA-Z][a-zA-Z0-9]*);/g, (m, n) => HTML_ENTITIES[n] != null ? '&#' + HTML_ENTITIES[n] + ';' : m)
function parseXml(text, what) {
  // xmldom 0.9：fatalError 自动抛 ParseError（error/warning 可恢复，如未定义实体）
  try {
    const doc = new DOMParser().parseFromString(xmlNormalize(text), 'application/xml')
    if (!doc?.documentElement) throw Error('empty document')
    return doc
  } catch { throw Error('EPUB XML 解析失败：' + what) }
}
const local = n => (n.localName || n.nodeName.split(':').pop()).toLowerCase()
function* walk(n) {
  for (let c = n.firstChild; c; c = c.nextSibling) {
    if (c.nodeType === 1) { yield c; yield* walk(c) }
  }
}
const find = (root, name) => { for (const e of walk(root)) if (local(e) === name) return e; return null }
const findAll = (root, name) => { const out = []; for (const e of walk(root)) if (local(e) === name) out.push(e); return out }

// 块级边界补 \n，script/style 丢弃；再压缩空白 → 可阅读正文
function textOf(node) {
  if (node.nodeType === 3 || node.nodeType === 4) return node.nodeValue ?? ''
  if (node.nodeType !== 1) return ''
  const tag = local(node)
  if (tag === 'script' || tag === 'style') return ''
  if (tag === 'br' || tag === 'hr') return '\n'
  let s = ''
  for (let c = node.firstChild; c; c = c.nextSibling) s += textOf(c)
  return BLOCK.has(tag) ? s + '\n' : s
}
const tidy = s => s.replace(/\r/g, '').replace(/[ \t\f\v]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim()

// zip 内 POSIX 路径拼接 + 归一化，拒绝 .. 越界（zip-slip 防护）
function zipJoin(dir, href) {
  let p = String(href)
  try { p = decodeURIComponent(p) } catch {}
  const parts = [...(dir ? dir.split('/') : []), ...p.replace(/\\/g, '/').split('/')]
  const out = []
  for (const seg of parts) {
    if (!seg || seg === '.') continue
    if (seg === '..') { if (!out.length) throw Error('EPUB 路径越界'); out.pop(); continue }
    out.push(seg)
  }
  return out.join('/')
}
const splitFrag = h => { const i = h.indexOf('#'); return i < 0 ? [h, ''] : [h.slice(0, i), h.slice(i)] }

function dcTexts(metaEl) {
  const out = {}
  for (const e of walk(metaEl)) {
    const ns = e.namespaceURI, tag = local(e)
    if (ns === DC_NS) (out[tag] ??= []).push(tidy(e.textContent ?? ''))
    else if (tag === 'meta' && e.getAttribute('property') === 'dcterms:modified') out.modified = [tidy(e.textContent ?? '')]
  }
  return out
}

// EPUB3 nav（epub:type=toc）→ 目录树；href 相对 nav 文档解析为 zip 内路径
function navToc(navDoc, navPath) {
  const dir = navPath.includes('/') ? navPath.slice(0, navPath.lastIndexOf('/')) : ''
  const navs = findAll(navDoc.documentElement, 'nav')
  const tocNav = navs.find(n => (n.getAttribute('epub:type') || n.getAttributeNS(OPS_NS, 'type') || '').split(/\s+/).includes('toc'))
  if (!tocNav) return []
  const ol = find(tocNav, 'ol')
  const build = (list, depth) => {
    if (!list || depth > 16) return []
    const out = []
    for (const li of list.childNodes ? Array.from(list.childNodes) : []) {
      if (li.nodeType !== 1 || local(li) !== 'li') continue
      const a = find(li, 'a') ?? find(li, 'span')
      const label = tidy(a?.textContent ?? li.textContent ?? '')
      const href = a?.getAttribute?.('href')
      const [p, frag] = href ? splitFrag(zipJoin(dir, href)) : ['', '']
      const sub = Array.from(li.childNodes ?? []).find(c => c.nodeType === 1 && local(c) === 'ol')
      out.push({label, href: p ? p + frag : null, children: build(sub, depth + 1)})
      if (out.length >= 5000) break
    }
    return out
  }
  return build(ol, 0)
}

// EPUB2 NCX 兜底
function ncxToc(ncxDoc, ncxPath) {
  const dir = ncxPath.includes('/') ? ncxPath.slice(0, ncxPath.lastIndexOf('/')) : ''
  const navMap = find(ncxDoc.documentElement, 'navmap')
  const build = (parent, depth) => {
    if (!parent || depth > 16) return []
    const out = []
    for (const np of Array.from(parent.childNodes ?? [])) {
      if (np.nodeType !== 1 || local(np) !== 'navpoint') continue
      const label = tidy(find(np, 'navlabel')?.textContent ?? '')
      const src = find(np, 'content')?.getAttribute('src')
      const [p, frag] = src ? splitFrag(zipJoin(dir, src)) : ['', '']
      out.push({label, href: p ? p + frag : null, children: build(np, depth + 1)})
      if (out.length >= 5000) break
    }
    return out
  }
  return build(navMap, 0)
}

// parseEpub(file)：container.xml → OPF → spine 章节 + nav/NCX 目录 + dc 元数据。
export async function parseEpub(file) {
  const zip = unzipSync(readBytes(file))
  const names = Object.keys(zip)
  if (names.length > MAX_EPUB_ENTRIES) throw Error('EPUB 条目过多')
  let total = 0
  for (const k of names) { total += zip[k].length; if (total > MAX_EPUB_UNPACKED) throw Error('EPUB 解压内容过大') }
  const entries = new Map(names.map(k => [k.replace(/\\/g, '/').replace(/^\.\//, ''), k]))
  const readEntry = p => {
    const key = entries.get(p)
    if (key == null) throw Error('EPUB 缺少文件：' + p)
    return strFromU8(zip[key])
  }

  const container = parseXml(readEntry('META-INF/container.xml'), 'container.xml')
  const rootfile = find(container.documentElement, 'rootfile')
  const opfPath = rootfile?.getAttribute('full-path')
  if (!opfPath) throw Error('EPUB 缺少 OPF 入口')
  const opfNorm = zipJoin('', opfPath)
  const opf = parseXml(readEntry(opfNorm), 'OPF')
  const pkg = opf.documentElement
  const opfDir = opfNorm.includes('/') ? opfNorm.slice(0, opfNorm.lastIndexOf('/')) : ''

  const metaEl = find(pkg, 'metadata')
  const dc = metaEl ? dcTexts(metaEl) : {}
  const first = k => dc[k]?.[0] ?? null
  const title = first('title') || basename(file, extname(file))

  const manifest = new Map()
  const manifestEl = find(pkg, 'manifest')
  for (const it of manifestEl ? findAll(manifestEl, 'item') : []) {
    const id = it.getAttribute('id')
    if (id) manifest.set(id, {href: it.getAttribute('href') ?? '', type: it.getAttribute('media-type') ?? '', props: it.getAttribute('properties') ?? ''})
  }
  const spineEl = find(pkg, 'spine')
  const itemrefs = spineEl ? findAll(spineEl, 'itemref') : []

  // 目录：EPUB3 nav 优先，EPUB2 NCX（spine@toc 或 manifest 类型）兜底
  let toc = []
  const navItem = [...manifest.values()].find(m => m.props.split(/\s+/).includes('nav'))
  if (navItem) {
    const navPath = zipJoin(opfDir, navItem.href)
    toc = navToc(parseXml(readEntry(navPath), 'nav'), navPath)
  }
  if (!toc.length) {
    const ncxId = spineEl?.getAttribute('toc')
    const ncxItem = (ncxId && manifest.get(ncxId)) || [...manifest.values()].find(m => m.type === 'application/x-dtbncx+xml')
    if (ncxItem) {
      const ncxPath = zipJoin(opfDir, ncxItem.href)
      toc = ncxToc(parseXml(readEntry(ncxPath), 'NCX'), ncxPath)
    }
  }
  const tocLabel = href => {
    const [p] = splitFrag(href)
    const hit = nodes => { for (const n of nodes) { if (n.href && splitFrag(n.href)[0] === p) return n.label; const c = hit(n.children ?? []); if (c) return c } return null }
    return hit(toc)
  }

  const ser = new XMLSerializer()
  const chapters = []
  for (const ref of itemrefs) {
    const id = ref.getAttribute('idref')
    const item = id && manifest.get(id)
    if (!item) continue
    if (!/xhtml|html/.test(item.type) && item.type) continue
    const href = zipJoin(opfDir, item.href)
    if (navItem && href === zipJoin(opfDir, navItem.href)) continue // nav 文档不当正文
    const doc = parseXml(readEntry(href), href)
    const body = find(doc.documentElement, 'body') ?? doc.documentElement
    let html = ''
    for (let c = body.firstChild; c; c = c.nextSibling) html += ser.serializeToString(c)
    // xmldom 逐片段序列化会在每个顶层子元素重复附加 XHTML 默认命名空间声明；去掉冗余（内容不变）。
    html = html.replace(/ xmlns="http:\/\/www\.w3\.org\/1999\/xhtml"/g, '')
    const text = tidy(textOf(body))
    const heading = ['h1', 'h2', 'h3'].map(h => find(body, h)).find(Boolean)
    const headTitle = find(doc.documentElement, 'title')
    const chTitle = tidy(heading?.textContent ?? '') || tocLabel(href) || tidy(headTitle?.textContent ?? '') || id
    chapters.push({id, href, title: chTitle, html, text, linear: ref.getAttribute('linear') !== 'no'})
  }

  const meta = {
    identifier: first('identifier'),
    language: first('language'),
    creator: dc.creator?.join('; ') || null,
    publisher: first('publisher'),
    description: first('description'),
    subject: dc.subject?.join('; ') || null,
    rights: first('rights'),
    date: first('date'),
    modified: first('modified'),
    epubVersion: pkg.getAttribute('version') || null,
    opfPath: opfNorm,
    chapterCount: chapters.length,
  }
  return {kind: 'epub', title, text: chapters.map(c => c.text).join('\n\n'), chapters, toc, meta}
}

// 统一入口：按扩展名分发，未知扩展名按魔数嗅探（%PDF- / PK+epub mimetype）
export async function parseReading(file) {
  const ext = extname(String(file)).toLowerCase()
  if (ext === '.pdf') return parsePdf(file)
  if (ext === '.epub') return parseEpub(file)
  const head = readFileSync(file).subarray(0, 8)
  if (head.subarray(0, 5).toString('latin1') === '%PDF-') return parsePdf(file)
  if (head[0] === 0x50 && head[1] === 0x4b) {
    const zip = unzipSync(new Uint8Array(readFileSync(file)), {filter: f => f.name === 'mimetype'})
    if (zip.mimetype && strFromU8(zip.mimetype).trim() === 'application/epub+zip') return parseEpub(file)
  }
  throw Error('不支持的阅读格式')
}

// 路由层路径白名单：绝对化 → 扩展名 → realpath 包含性（防 .. 穿越与符号链接逃逸）→ 大小。
// roots 由调用方（server.mjs）给定；任何一步失败都抛错，走 server 统一 400 口径。
export function resolveReadingPath(p, roots) {
  if (typeof p !== 'string' || !p.trim()) throw Error('缺少文件路径')
  const abs = resolve(p)
  const ext = extname(abs).toLowerCase()
  if (ext !== '.pdf' && ext !== '.epub') throw Error('仅支持 PDF/EPUB')
  let real
  try { real = realpathSync(abs) } catch { throw Error('文件不存在') }
  const inside = roots.some(r => {
    let rr
    try { rr = realpathSync(r) } catch { return false }
    return real === rr || real.startsWith(rr + sep)
  })
  if (!inside) throw Error('路径不在允许范围')
  const st = statSync(real)
  if (!st.isFile()) throw Error('不是文件')
  if (st.size > MAX_READ_BYTES) throw Error('文件过大')
  return real
}
