// Real-interaction acceptance of the desktop client via Playwright (Electron).
// Usage: node desktop/verify.mjs [electronExe] [appDir]
import {_electron} from 'playwright-core'
import {mkdirSync, rmSync, writeFileSync, existsSync, readdirSync, copyFileSync, statSync} from 'node:fs'
import {execSync} from 'node:child_process'
import {join, resolve} from 'node:path'

const root = resolve('.')
const exe = process.argv[2] || join(root, 'desktop', 'node_modules', 'electron', 'dist', 'electron.exe')
const appDir = process.argv[3] || join(root, 'desktop', 'stage')
const lib = join(root, 'data', 'verify-lib')
const profile = join(root, 'data', 'verify-profile')
rmSync(lib, {recursive: true, force: true})
rmSync(profile, {recursive: true, force: true})
mkdirSync(join(root, 'screenshots'), {recursive: true})
mkdirSync(join(root, 'artifacts'), {recursive: true})
const results = []
const ok = (name, pass, detail = '') => { results.push({name, pass, detail}); console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? ' ' + detail : '')) }
let dialogAnswer = null
async function launch() {
  const app = await _electron.launch({executablePath: exe, args: [appDir], env: {...process.env, WEN_DATA: lib, WEN_USER_DATA: profile}})
  const win = await app.firstWindow()
  win.on('dialog', d => d.accept(dialogAnswer ?? ''))
  await win.waitForSelector('#title', {timeout: 30000})
  return {app, win}
}
const shot = (win, name) => win.screenshot({path: join(root, 'screenshots', name)})

// Round A: create / edit / save
let {app, win} = await launch()
ok('launch-main-window', await win.isVisible('article'))
await shot(win, 'desktop-01-initial.png')
await win.fill('#title', '验收文稿·Round1')
await win.click('article')
await win.keyboard.type('计算机如何存储和处理神经网络：张量以行主序连续存储。')
await win.click('#tools button:has-text("H1")')
await win.keyboard.type('内存层次与带宽')
await win.keyboard.press('Enter')
await win.keyboard.type('HBM 带宽决定算子性能上限。')
await win.click('#tools button:has-text("∑ 公式")')
await win.waitForSelector('#wen-modal-input', {timeout: 10000})
await win.fill('#wen-modal-input', 'E=mc^2')
await win.click('#wen-modal-ok')
await win.waitForSelector('article span[data-latex="E=mc^2"]', {timeout: 10000})
ok('math-insert', true)
await win.click('#tools button:has-text("表格")')
await win.waitForSelector('article table', {timeout: 10000})
ok('table-insert', true)
await win.click('#save')
await win.waitForFunction(() => document.getElementById('status').textContent.startsWith('已保存'), {timeout: 15000})
ok('save', await win.textContent('#status'))
await shot(win, 'desktop-02-edited.png')
// export DOCX (app auto-saves to Downloads\WenCore; poll for a freshly written file)
await win.selectOption('#format', 'DOCX')
const exportDir = join(process.env.USERPROFILE, 'Downloads', 'WenCore')
const t0 = Date.now()
await win.click('#export')
let docxName = ''
for (let i = 0; i < 40 && !docxName; i++) {
  await new Promise(r => setTimeout(r, 500))
  docxName = (existsSync(exportDir) ? readdirSync(exportDir) : [])
    .find(f => f.endsWith('.docx') && statSync(join(exportDir, f)).mtimeMs >= t0 - 500) || ''
}
const docxPath = join(root, 'artifacts', 'verify-export.docx')
if (docxName) copyFileSync(join(exportDir, docxName), docxPath)
ok('export-docx', !!docxName && existsSync(docxPath), docxName)
await app.close()
ok('graceful-close', true)

// Round B: restart / restore
;({app, win} = await launch())
await win.waitForSelector('#library button', {timeout: 15000})
await win.click('#library button:has-text("验收文稿·Round1")')
await win.waitForFunction(() => document.getElementById('title').value.includes('验收文稿'), {timeout: 15000})
const bodyText = await win.textContent('article')
ok('restart-restore-text', bodyText.includes('行主序') && bodyText.includes('HBM'))
ok('restart-restore-math', await win.isVisible('article span[data-latex="E=mc^2"]'))
ok('restart-restore-table', await win.isVisible('article table'))
await shot(win, 'desktop-03-restored.png')
// version restore
const versions = await win.locator('#versions option').count()
ok('versions-listed', versions >= 1, String(versions))
await app.close()

const failed = results.filter(r => !r.pass)
const commitSha = execSync('git rev-parse HEAD', {encoding: 'utf8'}).trim()
writeFileSync(join(root, 'reports', 'desktop-verify.json'), JSON.stringify({exe, appDir, commitSha, at: new Date().toISOString(), results}, null, 2))
console.log(failed.length ? 'VERIFY FAIL ' + failed.length : 'VERIFY ALL PASS ' + results.length)
process.exitCode = failed.length ? 2 : 0
