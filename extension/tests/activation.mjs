// Real MV3 activation in branded Chrome with isolated profile.
// Uses the official CDP Extensions.loadUnpacked + Target.createTarget path in one
// browser session (Playwright navigation to chrome-extension:// is not reliable).
import {spawn} from 'node:child_process'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:net'

const chrome = process.env.WEN_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const profile = mkdtempSync(join(tmpdir(), 'wen-ext-profile-'))
const port = await new Promise(resolve => {
  const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)) })
})
const args = [
  `--user-data-dir=${profile}`,
  `--remote-debugging-port=${port}`,
  '--no-first-run',
  'about:blank'
]
const child = spawn(chrome, args, {stdio: 'ignore'})
let ready = false
for (let i = 0; i < 40 && !ready; i++) {
  try { const r = await fetch(`http://127.0.0.1:${port}/json/version`); ready = r.ok } catch { await new Promise(r => setTimeout(r, 500)) }
}
if (!ready) { child.kill(); throw Error('Chrome debug endpoint not ready') }
process.env.WEN_CDP_PORT = String(port)
await import('../../scripts/cdp-load-open-extension.mjs')
child.kill()