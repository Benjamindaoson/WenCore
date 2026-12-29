import {_electron} from 'playwright-core'
const app = await _electron.launch({
  executablePath: 'D:\\Wencore\\desktop\\release\\win-unpacked\\WenCore.exe',
  args: ['D:\\Wencore\\desktop\\stage'],
  env: {...process.env, WEN_DATA: 'D:\\Wencore\\data\\verify-lib'}
})
const win = await app.firstWindow()
win.on('dialog', async d => { console.log('DIALOG', d.type(), d.message()); await d.accept('E=mc^2') })
win.on('console', m => console.log('CONSOLE', m.type(), m.text()))
win.on('pageerror', e => console.log('PAGEERR', e.message))
await win.waitForSelector('#title')
await win.click('article')
await win.click('#tools button:has-text("∑ 公式")')
await new Promise(r => setTimeout(r, 2500))
console.log('ARTICLE', await win.evaluate(() => document.querySelector('article').innerHTML.slice(0, 400)))
console.log('STATUS', await win.textContent('#status'))
await app.close()