import {_electron} from 'playwright-core'
import {readdirSync, existsSync} from 'node:fs'
import {join} from 'node:path'
const app = await _electron.launch({
  executablePath: 'D:\\Wencore\\desktop\\release\\win-unpacked\\WenCore.exe',
  args: ['D:\\Wencore\\desktop\\stage'],
  env: {...process.env, WEN_DATA: 'D:\\Wencore\\data\\verify-lib'}
})
const win = await app.firstWindow()
win.on('console', m => console.log('CONSOLE', m.type(), m.text()))
win.on('pageerror', e => console.log('PAGEERR', e.message))
win.on('download', d => console.log('DOWNLOAD EVENT', d.suggestedFilename()))
await win.waitForSelector('#title')
await win.click('article')
await win.keyboard.type('导出调试')
await win.selectOption('#format', 'DOCX')
await win.click('#export')
await new Promise(r => setTimeout(r, 6000))
console.log('STATUS', await win.textContent('#status'))
console.log('LOSS', (await win.textContent('#loss')).slice(0, 300))
const dir = join(process.env.USERPROFILE, 'Downloads', 'WenCore')
console.log('EXPORTDIR', existsSync(dir) ? readdirSync(dir) : 'missing')
await app.close()