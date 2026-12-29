import {test} from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {pathToFileURL} from 'node:url'
import {resolve, join} from 'node:path'
import {mkdirSync, readFileSync} from 'node:fs'
import {unzipSync, strFromU8} from 'fflate'

const root = resolve('.')
const out = join(root, 'reports', 'online')
mkdirSync(out, {recursive: true})
const pageUrl = pathToFileURL(join(root, 'office', 'site', 'dist', 'index.html')).href

async function download(page, selector, name) {
  const [dl] = await Promise.all([page.waitForEvent('download', {timeout: 30000}), page.click(selector)])
  const file = join(out, name)
  await dl.saveAs(file)
  const xml = strFromU8(unzipSync(readFileSync(file))['word/document.xml'])
  return {file, xml}
}

test('online tools real click → DOCX download → native OOXML checks', async () => {
  const browser = await chromium.launch({channel: 'chrome'})
  const page = await browser.newPage({acceptDownloads: true})
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const results = []
  try {
    await page.goto(pageUrl)
    await page.waitForSelector('#ai-input')
    await page.fill('#ai-input', '<h2>AI标题</h2><p>关键文本 <span data-latex="E=mc^2">E=mc^2</span></p><table><tr><td>128</td></tr></table>')
    const ai = await download(page, '#ai-docx', 'ai.docx')
    assert.match(ai.xml, /AI标题/)
    assert.match(ai.xml, /<m:oMath/)
    assert.match(ai.xml, /128/)
    results.push({tool: 'ai', pass: true})

    await page.click('[data-tool="1"]')
    await page.fill('#md-input', '# MD标题\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n$\\frac{a}{b}$')
    const md = await download(page, '#md-docx', 'md.docx')
    assert.match(md.xml, /MD标题/)
    assert.match(md.xml, /<m:oMath/)
    assert.match(md.xml, /<w:tbl>/)
    results.push({tool: 'markdown', pass: true})

    await page.click('[data-tool="2"]')
    await page.fill('#tex-input', '\\frac{a^2}{\\sqrt{b}}')
    await page.click('#tex-preview')
    assert.match(await page.textContent('#tool-status'), /可渲染/)
    const tex = await download(page, '#tex-docx', 'tex.docx')
    assert.match(tex.xml, /<m:oMath/)
    results.push({tool: 'formula', pass: true})

    await page.click('[data-tool="3"]')
    await page.fill('#fix-input', '<table><tr><td colspan="99">坏表</td></tr></table>')
    await page.click('#fix-run')
    assert.match(await page.textContent('#tool-status'), /已修复/)
    const fix = await download(page, '#fix-docx', 'fix.docx')
    assert.match(fix.xml, /坏表/)
    results.push({tool: 'repair', pass: true})

    await page.click('[data-tool="4"]')
    const items = page.locator('.merge-item')
    await items.nth(0).locator('textarea').fill('<p>第一份 <span data-latex="x^2">x^2</span></p>')
    await items.nth(1).locator('textarea').fill('<table><tr><td>第二份</td></tr></table>')
    const merged = await download(page, '#merge-docx', 'merge.docx')
    assert.match(merged.xml, /ChatGPT/)
    assert.match(merged.xml, /DeepSeek/)
    assert.match(merged.xml, /<m:oMath/)
    assert.match(merged.xml, /第二份/)
    results.push({tool: 'merge', pass: true})
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
  const {writeFileSync} = await import('node:fs')
  writeFileSync(join(out, 'online-results.json'), JSON.stringify({results, errors}, null, 2))
})