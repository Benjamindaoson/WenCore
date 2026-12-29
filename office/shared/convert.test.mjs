// office/shared/convert.test.mjs — 共享转换真实运行测试（无头 Chrome + bundled python-docx/lxml）。
// 运行：node --test office/shared/convert.test.mjs
// 路径：复杂 AI HTML/Markdown → WenDoc → src/publish.ts renderPublication → DOCX/HTML；
// 表格修复 / 公式转换 / 多回答合并；python-docx+lxml 独立重开验证原生 OMath/表格/正文；
// 所有降级必须进 warnings/losses（无静默丢失）。产物：reports/office-shared/*。
import {test, before, after} from 'node:test'
import assert from 'node:assert/strict'
import {existsSync, mkdirSync, writeFileSync, readFileSync} from 'node:fs'
import {join, dirname} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {execFileSync} from 'node:child_process'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
import {MD_COMPLEX, HTML_COMPLEX, HTML_BROKEN_TABLES, MERGE_ANSWERS, TEX_NATIVE, TEX_INVALID} from './samples.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '../..')
const outDir = join(root, 'reports/office-shared')
const python = process.env.WEN_PYTHON || join(process.env.USERPROFILE || '', '.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/python.exe')
mkdirSync(outDir, {recursive: true})

let browser, page
before(async () => {
  const bundle = await build({
    bundle: true, platform: 'browser', target: 'es2020', format: 'iife', globalName: 'WenOffice',
    write: false, entryPoints: [join(here, 'engine-entry.mjs')], logLevel: 'silent'
  })
  writeFileSync(join(outDir, 'engine.js'), bundle.outputFiles[0].text)
  writeFileSync(join(outDir, 'runner.html'), '<!doctype html><meta charset="utf-8"><body><script src="engine.js"></script></body>')
  browser = await chromium.launch({channel: 'chrome', headless: true})
  page = await browser.newPage()
  page.on('pageerror', e => { throw e })
  await page.goto(pathToFileURL(join(outDir, 'runner.html')).href)
  await page.waitForFunction(() => typeof WenOffice !== 'undefined' && typeof WenOffice.convertMarkdown === 'function')
})
after(async () => { await browser?.close() })

const b64 = bytes => Buffer.from(bytes).toString('base64')

// 在真实 Chrome 中执行共享管线，返回 {bytes(base64), losses, warnings, quality, body}。
async function runConvert (fn, arg, opts) {
  return page.evaluate(async ({fn, arg, opts}) => {
    const W = WenOffice
    const r = W[fn](arg, opts)
    return {b64: btoa(String.fromCharCode(...r.bytes)), losses: r.losses, warnings: r.warnings || [], quality: r.quality, body: r.body || null}
  }, {fn, arg, opts})
}
function saveDocx (name, r) {
  const file = join(outDir, name)
  writeFileSync(file, Buffer.from(r.b64, 'base64'))
  return file
}
function verify (manifest) {
  const mf = join(outDir, 'verify-manifest.json')
  writeFileSync(mf, JSON.stringify(manifest))
  const out = execFileSync(python, [join(here, 'verify_docx.py'), mf], {encoding: 'utf8', timeout: 120000, windowsHide: true})
  const r = JSON.parse(out)
  writeFileSync(join(outDir, 'verify-result.json'), JSON.stringify(r, null, 2))
  return r
}

test('Markdown 复杂样本 → DOCX：原生公式/表格修复/正文无静默丢失', async () => {
  const r = await runConvert('convertMarkdown', MD_COMPLEX, {title: '梯度下降综述', format: 'docx'})
  assert.equal(r.quality.ok, true, '质量检查应通过：' + JSON.stringify(r.quality.issues))
  // 表格修复必须显式告警（缺列补齐 + 多列截断）
  assert.ok(r.warnings.some(w => w.includes('补齐空单元格')), '缺列修复告警缺失')
  assert.ok(r.warnings.some(w => w.includes('截断多余列')), '多列截断告警缺失')
  // 链接降级告警
  assert.ok(r.warnings.some(w => w.includes('链接地址已移除')), '链接降级告警缺失')
  const file = saveDocx('md-complex.docx', r)
  const v = verify([{
    file,
    headings_include: ['梯度下降与正则化综述', '损失函数', '对比表', '实现', '矩阵与求和'],
    paragraphs_include: ['学习率', '特征缩放', '批量梯度下降', '随机梯度下降', '小批量', 'def gd(X, y', '正则化项', '第一步：标准化', '第二步：初始化', '需要调参', '优点：实现简单'],
    cells_include: ['方法', '收敛速度', '备注', '常用'],
    tables: 1,
    math_min: 8,
    omath_tags: ['f', 'rad', 'nary', 'sSup', 'sSub', 'm'],
    forbid: ['alert(', 'javascript:', '额外列应截断']
  }])
  assert.equal(v.ok, true, JSON.stringify(v.results))
  // 多列截断：第 4 行只保留前 4 列，第 5 列内容被截断且已告警（上方断言）。
  // 表格行宽修复后一致（3 数据行 + 表头 = 4 行 4 列）
  const rowCheck = verify([{file, table_rows: [{table: 0, row: 0, cells: ['方法', '收敛速度', '内存', '备注']}, {table: 0, row: 2, cells: ['随机梯度下降', '快', '低', '']}, {table: 0, row: 3, cells: ['小批量', '中', '中', '常用']}]}])
  assert.equal(rowCheck.ok, true, JSON.stringify(rowCheck.results))
  writeFileSync(join(outDir, 'md-complex.report.json'), JSON.stringify({warnings: r.warnings, losses: r.losses, quality: r.quality}, null, 2))
})

test('Markdown → HTML：公式 MathML/表格/代码保留，危险内容不出现', async () => {
  const r = await runConvert('convertMarkdown', MD_COMPLEX, {title: '梯度下降综述', format: 'html'})
  const html = Buffer.from(r.b64, 'base64').toString('utf8')
  writeFileSync(join(outDir, 'md-complex.html'), html)
  assert.ok(html.includes('<table>'), 'HTML 表格缺失')
  assert.ok(html.includes('def gd'), '代码内容缺失')
  assert.ok(!html.includes('javascript:'), '危险链接泄漏')
  assert.ok(html.includes('梯度下降与正则化综述'), '标题缺失')
})

test('HTML 复杂样本：非法合并先拒绝，经表格修复后 → DOCX 原生公式/净化/修复', async () => {
  // 直接摄取含非法合并的 HTML 必须明确拒绝（宁可拒绝不静默损坏）。
  const rejected = await page.evaluate(html => {
    try { WenOffice.convertCapture({version: 1, source: 'ai', text: '', html, losses: []}, {title: 'x', format: 'docx'}); return null }
    catch (e) { return e.message }
  }, HTML_COMPLEX)
  assert.match(rejected, /合并范围异常/)
  // 修复路径：repairTables 移除非法合并后再走同一摄取/导出管线。
  const r = await page.evaluate(html => {
    const tpl = document.createElement('template')
    tpl.innerHTML = html
    const warnings = []
    WenOffice.repairTables(tpl.content, warnings)
    const conv = WenOffice.convertCapture({version: 1, source: 'ai', text: '', html: tpl.innerHTML, losses: []}, {title: '模型评估报告', format: 'docx'})
    return {b64: btoa(String.fromCharCode(...conv.bytes)), losses: conv.losses, warnings: [...warnings, ...conv.warnings], quality: conv.quality}
  }, HTML_COMPLEX)
  assert.ok(r.warnings.some(w => w.includes('图片') && w.includes('未嵌入')), '远程图片告警缺失')
  assert.ok(r.warnings.some(w => w.includes('svg')), 'svg 降级告警缺失')
  assert.ok(r.warnings.some(w => w.includes('caption')), 'caption 降级告警缺失')
  assert.ok(r.warnings.some(w => w.includes('游离内容')), '游离内容告警缺失')
  assert.ok(r.warnings.some(w => w.includes('补齐空单元格')), '缺列修复告警缺失')
  assert.ok(r.warnings.some(w => w.includes('合并跨度非法')), '非法合并修复告警缺失')
  const file = saveDocx('html-complex.docx', r)
  const v = verify([{
    file,
    headings_include: ['模型评估报告'],
    paragraphs_include: ['准确率', '召回率', '带危险样式与事件的段落', '混淆矩阵', '损失随迭代下降', 'epoch 100', '结论：模型可用', '置信区间', 'console.log', '查全率优先场景', '游离文本应移出表格'],
    cells_include: ['TP=80', 'FP=10', 'TN=90', '多余列'],
    tables: 2,
    math_min: 2,
    omath_tags: ['f', 'nary'],
    forbid: ['alert(', 'onclick', 'evil.example', '<script']
  }])
  assert.equal(v.ok, true, JSON.stringify(v.results))
  writeFileSync(join(outDir, 'html-complex.report.json'), JSON.stringify({warnings: r.warnings, losses: r.losses, quality: r.quality}, null, 2))
})

test('表格修复 repairTables：缺列/游离/非法合并/空表全部显式告警', async () => {
  const r = await page.evaluate(html => {
    const tpl = document.createElement('template')
    tpl.innerHTML = html
    // HTML 解析器会把表内游离内容提升到表前（foster parenting）；
    // 真实破损 DOM（AI 粘贴经编辑器序列化/程序化构造）用 DOM 注入模拟。
    const tbody = tpl.content.querySelector('tbody')
    const stray = document.createElement('span')
    stray.textContent = '游离说明文字'
    tbody.insertBefore(stray, tbody.lastElementChild)
    const warnings = []
    const stat = WenOffice.repairTables(tpl.content, warnings)
    // 修复后再过摄取安全网 → WenDoc → DOCX（完整管线）
    const cap = {version: 1, source: 'ai', text: '', html: tpl.innerHTML, losses: []}
    const conv = WenOffice.convertCapture(cap, {title: '表格修复', format: 'docx'})
    return {stat, warnings, b64: btoa(String.fromCharCode(...conv.bytes)), losses: conv.losses, ingestWarnings: conv.warnings, quality: conv.quality}
  }, HTML_BROKEN_TABLES)
  assert.equal(r.stat.tables, 3)
  assert.equal(r.stat.repaired, 2, '应修复 2 个表格（第 3 个空表只告警）')
  assert.ok(r.warnings.some(w => w.includes('合并跨度非法')), '非法合并告警缺失')
  assert.ok(r.warnings.some(w => w.includes('游离内容')), '游离内容告警缺失')
  assert.ok(r.warnings.some(w => w.includes('缺') && w.includes('列')), '缺列告警缺失')
  assert.ok(r.warnings.some(w => w.includes('空表格')), '空表告警缺失')
  const file = join(outDir, 'repair-tables.docx')
  writeFileSync(file, Buffer.from(r.b64, 'base64'))
  const v = verify([{
    file,
    tables: 3,
    cells_include: ['城市', '销量', '环比', '北京', '1200', '+5%', '非法跨度', 'X'],
    paragraphs_include: ['游离说明文字', '下表来自 AI 粘贴'],
    table_rows: [{table: 0, row: 1, cells: ['北京', '1200', '']}]
  }])
  assert.equal(v.ok, true, JSON.stringify(v.results))
  writeFileSync(join(outDir, 'repair-tables.report.json'), JSON.stringify(r.stat && {stat: r.stat, warnings: r.warnings, ingestWarnings: r.ingestWarnings, losses: r.losses}, null, 2))
})

test('公式转换：6 个复杂 TeX → 原生 OMML；非法 TeX 回退源码并告警', async () => {
  const r = await page.evaluate(texList => {
    const body = {type: 'doc', content: texList.map(latex => ({type: 'paragraph', content: [{type: 'math', attrs: {latex}}]}))}
    const conv = WenOffice.convertWenDoc({title: '公式集', body, format: 'docx'})
    return {b64: btoa(String.fromCharCode(...conv.bytes)), losses: conv.losses, quality: conv.quality}
  }, TEX_NATIVE)
  assert.equal(r.quality.ok, true)
  const file = join(outDir, 'tex-native.docx')
  writeFileSync(file, Buffer.from(r.b64, 'base64'))
  const v = verify([{file, math_min: 6, omath_tags: ['f', 'rad', 'nary', 'm', 'sSup', 'sSub', 'acc'], paragraphs_include: []}])
  assert.equal(v.ok, true, JSON.stringify(v.results))
  // 非法 TeX：KaTeX 渲染失败 → toDOM 回退源码文本；导出必须保留源码且告警，不静默。
  const bad = await page.evaluate(tex => {
    const body = {type: 'doc', content: [{type: 'paragraph', content: [{type: 'math', attrs: {latex: tex}}]}]}
    const conv = WenOffice.convertWenDoc({title: '非法公式', body, format: 'docx'})
    return {b64: btoa(String.fromCharCode(...conv.bytes)), losses: conv.losses}
  }, TEX_INVALID)
  const badFile = join(outDir, 'tex-invalid.docx')
  writeFileSync(badFile, Buffer.from(bad.b64, 'base64'))
  const bv = verify([{file: badFile, paragraphs_include: ['\\unknownmacroxyz']}])
  assert.equal(bv.ok, true, '非法公式源码必须保留：' + JSON.stringify(bv.results))
  assert.ok(bad.losses.some(w => w.includes('LaTeX') || w.includes('公式')), '非法公式降级告警缺失')
})

test('多回答合并：三份回答按序拼接，来源标题与回溯齐全，公式表格保留', async () => {
  const r = await page.evaluate(answers => {
    const m = WenOffice.mergeAnswers(answers)
    const conv = WenOffice.convertWenDoc({title: '多回答合并', body: m.body, format: 'docx'})
    return {b64: btoa(String.fromCharCode(...conv.bytes)), losses: conv.losses, warnings: m.warnings, sources: m.sources, quality: conv.quality}
  }, MERGE_ANSWERS)
  assert.equal(r.sources.length, 3)
  assert.deepEqual(r.sources.map(s => s.platform), ['ChatGPT', 'DeepSeek', 'Gemini'])
  assert.equal(r.quality.ok, true)
  const file = saveDocx('merge-answers.docx', r)
  const v = verify([{
    file,
    headings_include: ['ChatGPT', 'DeepSeek', 'Gemini', '补充'],
    paragraphs_include: ['自注意力机制', '长距离依赖', '多头注意力', 'h 个子空间'],
    cells_include: ['组件', '作用', '查询', '键'],
    tables: 1,
    math_min: 2,
    omath_tags: ['f', 'rad']
  }])
  assert.equal(v.ok, true, JSON.stringify(v.results))
  // 合并顺序：ChatGPT 段落在 DeepSeek 之前
  const order = await page.evaluate(answers => {
    const m = WenOffice.mergeAnswers(answers)
    const heads = m.body.content.filter(n => n.type === 'heading').map(h => h.content[0].text)
    return heads
  }, MERGE_ANSWERS)
  assert.deepEqual(order, ['ChatGPT', 'DeepSeek', '补充', 'Gemini'])
  writeFileSync(join(outDir, 'merge-answers.report.json'), JSON.stringify({sources: r.sources, warnings: r.warnings, losses: r.losses}, null, 2))
})

test('摄取安全：危险 HTML 拒绝/净化，无静默丢失（告警或抛错）', async () => {
  const r = await page.evaluate(() => {
    const out = {}
    // 空内容 → 抛错
    try { WenOffice.ingestCapture({version: 1, source: 'ai', text: '', html: '', losses: []}); out.empty = 'no-throw' } catch (e) { out.empty = e.message }
    // 纯脚本 → 无可编辑内容抛错
    try { WenOffice.ingestCapture({version: 1, source: 'ai', text: '', html: '<script>alert(1)</script>', losses: []}); out.script = 'no-throw' } catch (e) { out.script = e.message }
    // 隐藏样式 → safe-style 丢弃并告警
    const w = []
    const body = WenOffice.htmlToWenDoc('<p style="display:none">隐藏内容</p><p>可见内容</p>', w)
    out.hidden = {text: JSON.stringify(body), warnings: w}
    return out
  })
  assert.match(r.empty, /为空/)
  assert.match(r.script, /缺少可编辑内容/)
  assert.ok(r.hidden.text.includes('隐藏内容'), 'display:none 内容不得静默消失')
  assert.ok(r.hidden.text.includes('可见内容'))
})