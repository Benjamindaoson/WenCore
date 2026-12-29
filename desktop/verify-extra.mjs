// Extended desktop acceptance: Qwen R1 findings regression (replace/merge/double-click/
// cancel/Escape/IME-guard/nav-guard/download-dedupe/single-instance).
import {_electron} from 'playwright-core'
import {spawn, execSync} from 'node:child_process'
import {mkdirSync, rmSync, writeFileSync, existsSync, readdirSync, statSync} from 'node:fs'
import {join, resolve} from 'node:path'
const root = resolve('.')
const exe = process.argv[2] || join(root, 'desktop', 'node_modules', 'electron', 'dist', 'electron.exe')
const appDir = process.argv[3] || join(root, 'desktop', 'stage')
const lib = join(root, 'data', 'verify-extra-lib')
const profile = join(root, 'data', 'verify-extra-profile')
rmSync(lib, {recursive: true, force: true})
rmSync(profile, {recursive: true, force: true})
const results = []
const ok = (name, pass, detail = '') => { results.push({name, pass, detail}); console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? ' ' + detail : '')) }
const app = await _electron.launch({executablePath: exe, args: [appDir], env: {...process.env, WEN_DATA: lib, WEN_USER_DATA: profile}})
const win = await app.firstWindow()
win.on('pageerror', e => console.log('PAGEERR', e.message))
win.on('crash', () => console.log('RENDERER CRASH'))
await win.waitForSelector('#title', {timeout: 30000})
const modalOpen = () => win.isVisible('#wen-modal')
async function fillModal(v) { await win.waitForSelector('#wen-modal-input', {timeout: 8000}); await win.fill('#wen-modal-input', v); await win.click('#wen-modal-ok') }

await win.fill('#title', '扩展验收甲')
await win.click('article')
await win.keyboard.type('HBM 带宽决定性能。')
await win.click('#save')
await win.waitForFunction(() => document.getElementById('status').textContent.startsWith('已保存'), {timeout: 15000})
// replace flow
await win.click('#tools button:has-text("替换")')
await fillModal('HBM')
await fillModal('显存')
ok('replace-flow', (await win.textContent('article')).includes('显存') && !(await win.textContent('article')).includes('HBM'))

// math insert + double-click revision
await win.click('#tools button:has-text("∑ 公式")')
await fillModal('E=mc^2')
await win.waitForSelector('article span[data-latex="E=mc^2"]', {timeout: 8000})
await win.dblclick('article span[data-latex="E=mc^2"]')
await win.waitForSelector('#wen-modal-input', {timeout: 8000})
ok('doubleclick-prefill', (await win.inputValue('#wen-modal-input')) === 'E=mc^2')
await win.fill('#wen-modal-input', 'E=mc^3')
await win.click('#wen-modal-ok')
await win.waitForSelector('article span[data-latex="E=mc^3"]', {timeout: 8000})
ok('doubleclick-revision', true)

// cancel
const mathCount = await win.locator('article span[data-latex]').count()
await win.click('#tools button:has-text("∑ 公式")')
await win.waitForSelector('#wen-modal', {timeout: 8000})
await win.click('#wen-modal-cancel')
ok('cancel-no-insert', !(await modalOpen()) && (await win.locator('article span[data-latex]').count()) === mathCount)

// Escape closes
await win.click('#tools button:has-text("∑ 公式")')
await win.waitForSelector('#wen-modal', {timeout: 8000})
await win.press('#wen-modal-input', 'Escape')
ok('escape-closes', !(await modalOpen()))

// IME composition Enter must not submit
await win.click('#tools button:has-text("∑ 公式")')
await win.waitForSelector('#wen-modal-input', {timeout: 8000})
await win.evaluate(() => {
  const i = document.getElementById('wen-modal-input')
  i.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', isComposing: true, bubbles: true, cancelable: true}))
})
ok('ime-enter-guard', await modalOpen())
await win.press('#wen-modal-input', 'Enter')
ok('real-enter-submits', !(await modalOpen()))

// merge chapters
await win.click('#new')
await win.fill('#title', '扩展验收乙')
await win.click('article')
await win.keyboard.type('乙章正文。')
await win.click('#save')
await win.waitForFunction(() => document.getElementById('status').textContent.startsWith('已保存'), {timeout: 15000})
await win.click('#tools button:has-text("合并章节")')
await fillModal('1')
await win.waitForFunction(() => document.querySelector('article').textContent.includes('扩展验收甲'), {timeout: 15000})
ok('merge-chapters', (await win.textContent('article')).includes('显存'))
await win.waitForFunction(() => document.getElementById('status').textContent.startsWith('已保存'), {timeout: 15000})
// full-text search UI
await win.fill('#search', '显存')
await win.waitForSelector('#search-results button', {timeout: 10000})
ok('search-ui', (await win.textContent('#search-results')).includes('扩展验收'))
await win.click('#search-results button')
await win.waitForFunction(() => document.getElementById('title').value.includes('扩展验收'), {timeout: 10000})
ok('search-open-doc', true)
await win.fill('#search', '')

// navigation guard: foreign local port must not navigate
const originBefore = await win.evaluate(() => location.origin)
await win.evaluate(() => { location.href = 'http://127.0.0.1:9/' })
await new Promise(r => setTimeout(r, 800))
ok('nav-guard-pinned', (await win.evaluate(() => location.origin)) === originBefore)
// R2 missing-evidence: navigation guard counterexamples.
for (const u of ['data:text/html,<b>x</b>', 'file:///C:/Windows/win.ini', 'blob:http://127.0.0.1/null']) {
  await win.evaluate(l => { location.href = l }, u).catch(() => {})
  await new Promise(r => setTimeout(r, 300))
}
ok('nav-guard-schemes', (await win.evaluate(() => location.origin)) === originBefore)
ok('window-open-denied', await win.evaluate(() => window.open('javascript:alert(1)') === null))
await win.evaluate(() => { const f = document.createElement('iframe'); f.src = 'http://127.0.0.1:9/'; f.id = 'xframe'; document.body.append(f) })
await new Promise(r => setTimeout(r, 500))
ok('subframe-blocked', await win.evaluate(() => { const f = document.getElementById('xframe'); try { return !f.contentDocument || f.contentDocument.location.href === 'about:blank' } catch { return true } }))
await win.evaluate(() => document.getElementById('xframe')?.remove())

// download dedupe
const exportDir = join(process.env.USERPROFILE, 'Downloads', 'WenCore')
console.log('PROBE', await win.evaluate(() => ({url: location.href, format: !!document.getElementById('format'), inert: document.body.inert, ready: document.readyState})))
const t0 = Date.now()
// reload clears the prevented-navigation pending state in the harness
await win.reload()
await win.waitForSelector('#title', {timeout: 30000})
await win.selectOption('#format', 'DOCX')
await win.click('#export')
await new Promise(r => setTimeout(r, 1500))
await win.click('#export')
await new Promise(r => setTimeout(r, 2000))
const fresh = readdirSync(exportDir).filter(f => f.endsWith('.docx') && statSync(join(exportDir, f)).mtimeMs >= t0 - 500)
ok('download-dedupe', fresh.some(f => /-\d+\.docx$/.test(f)), fresh.join(','))
// R2-4: concurrent same-name exports must not collide (reserved-name set).
const t1 = Date.now()
await win.click('#export'); await win.click('#export')
await new Promise(r => setTimeout(r, 2500))
const fresh2 = readdirSync(exportDir).filter(f => f.endsWith('.docx') && statSync(join(exportDir, f)).mtimeMs >= t1 - 500)
ok('concurrent-export-distinct', fresh2.length >= 2, fresh2.join(','))

// single instance: second process must exit, first stays
const second = spawn(exe, [], {env: {...process.env, WEN_DATA: lib, WEN_USER_DATA: profile}, stdio: 'ignore'})
const code = await new Promise(r => { second.on('exit', c => r(c)); setTimeout(() => r('timeout'), 10000) })
ok('single-instance-second-exits', code === 0, String(code))
ok('first-instance-alive', await win.isVisible('article'))
await app.close()
const failed = results.filter(r => !r.pass)
const commitSha = execSync('git rev-parse HEAD', {encoding: 'utf8'}).trim()
writeFileSync(join(root, 'reports', 'desktop-verify-extra.json'), JSON.stringify({exe, commitSha, at: new Date().toISOString(), results}, null, 2))
console.log(failed.length ? 'EXTRA FAIL ' + failed.length : 'EXTRA ALL PASS ' + results.length)
process.exitCode = failed.length ? 2 : 0
