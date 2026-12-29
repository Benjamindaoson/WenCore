// Create or restore a marker doc in the REAL user library (default WEN_DATA).
// Usage: node desktop/marker.mjs create|restore <electronExe>
import {_electron} from 'playwright-core'
const mode = process.argv[2]
const exe = process.argv[3]
const app = await _electron.launch({executablePath: exe, env: {...process.env}})
const win = await app.firstWindow()
await win.waitForSelector('#title', {timeout: 30000})
if (mode === 'create') {
  await win.fill('#title', '卸载保留验证样本·可删除')
  await win.click('article')
  await win.keyboard.type('本文件用于验证卸载保留用户资料库，可删除。')
  await win.click('#save')
  await win.waitForFunction(() => document.getElementById('status').textContent.startsWith('已保存'), {timeout: 15000})
  console.log('MARKER CREATED', await win.textContent('#status'))
} else {
  await win.waitForSelector('#library button:has-text("卸载保留验证样本")', {timeout: 15000})
  await win.click('#library button:has-text("卸载保留验证样本")')
  await win.waitForFunction(() => document.getElementById('title').value.includes('卸载保留验证样本'), {timeout: 15000})
  const text = await win.textContent('article')
  if (!text.includes('卸载保留用户资料库')) throw Error('marker content lost')
  console.log('MARKER RESTORED OK')
}
await app.close()