// WenCore Native Messaging host (Chrome/Edge MV3 ↔ desktop shared WenAsset store).
// Security model:
//   - Origin allowlist: only chrome-extension://<allowlisted-id>/ may talk to us.
//     The fixed id derives from the public key pinned in extension/manifest.json.
//   - Frame limits: 4-byte LE length prefix; inbound frame ≤4 MiB, outbound ≤1 MiB
//     (Chrome's host→browser hard limit). Oversize is rejected, never truncated.
//   - Loopback only: the optional HTTP route accepts http://127.0.0.1|localhost|[::1]
//     endpoints supplied per-message; keys live in memory for that request only.
//   - No secrets on disk: nothing here writes keys, tokens or payload content to
//     logs. stderr carries only error codes, never content.
//   - Direct mode shares the desktop's WenAsset store through the SAME module the
//     server uses (storage/materials.mjs → openMaterials.addMaterial), so captures
//     dedup and appear in the desktop library identically to /material-add.
// Run: node host.mjs chrome-extension://<id>/   (Chrome passes the origin itself)
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {writeFileSync,renameSync,unlinkSync,readFileSync,existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {openMaterials} from '../storage/materials.mjs'

export const HOST_VERSION = '2.0.0'
export const MAX_IN = 4 * 1024 * 1024   // inbound frame cap (capture JSON ≤4 MiB)
export const MAX_OUT = 1024 * 1024      // Chrome host→browser hard limit
export const DEFAULT_EXT_IDS = ['nphofclldjadeebjpjkhobmebakijdbn']
const ACTIONS = new Set(['ping','material-add','material-get','materials'])

export function allowedIds(env = process.env){
  const extra = String(env.WEN_EXT_IDS || '').split(',').map(s=>s.trim()).filter(Boolean)
  return new Set([...DEFAULT_EXT_IDS, ...extra])
}
export function originAllowed(origin, env = process.env){
  if (typeof origin !== 'string') return false
  const m = origin.match(/^chrome-extension:\/\/([a-p]{32})\/$/)
  return !!m && allowedIds(env).has(m[1])
}

export function libraryRoot(env = process.env){
  return env.WEN_DATA || join(env.LOCALAPPDATA || join(env.USERPROFILE || '.', 'AppData', 'Local'), 'WenCore', 'Library')
}

// Sidecar: full capture/v1 envelope (rawHtml/styleMap/visual/losses/origin) kept next
// to the content-addressed asset for loss audit + source traceback. Named <id>.capture.json
// so materials.mjs's /^[a-f0-9]{64}\.json$/ scan never mistakes it for an asset.
function sidecarPath(dir, id){ return join(dir, id + '.capture.json') }
function writeSidecar(dir, id, capture){
  const json = JSON.stringify({version:1, id, capture})
  if (json.length > MAX_IN) throw Error('capture envelope too large')
  const tmp = join(dir, randomUUID() + '.tmp')
  writeFileSync(tmp, json, {flag:'wx', flush:true})
  try { renameSync(tmp, sidecarPath(dir, id)) } finally { try{unlinkSync(tmp)}catch{} }
}
function readSidecar(dir, id){
  try {
    const s = JSON.parse(readFileSync(sidecarPath(dir, id), 'utf8'))
    if (s && s.version === 1 && s.id === id) return s.capture
  } catch {}
  return null
}

function validEndpoint(ep){
  if (!ep || typeof ep !== 'object') return null
  let u
  try { u = new URL(String(ep.url)) } catch { return null }
  if (u.protocol !== 'http:') return null
  if (!['127.0.0.1','localhost','[::1]'].includes(u.hostname)) return null
  const key = String(ep.key || '')
  if (!key || key.length > 200) return null
  return {base: u.origin, key}
}

// Handle one decoded request. ctx: {root, materials?, fetchImpl?, env?}
// Returns the response object (never throws; errors become {ok:false,error}).
export async function handleMessage(msg, ctx = {}){
  const id = msg && typeof msg.id === 'string' ? msg.id.slice(0,80) : ''
  const fail = error => ({v:1, id, ok:false, error})
  try {
    if (!msg || typeof msg !== 'object' || msg.v !== 1) return fail('bad-envelope')
    if (typeof msg.action !== 'string' || !ACTIONS.has(msg.action)) return fail('unknown-action')
    const p = msg.payload && typeof msg.payload === 'object' ? msg.payload : {}
    if (msg.action === 'ping') return {v:1, id, ok:true, result:{version:HOST_VERSION, mode: p.endpoint ? 'http' : 'direct'}}
    // Optional HTTP route: forward to a running desktop's loopback server.
    const ep = p.endpoint != null ? validEndpoint(p.endpoint) : null
    if (p.endpoint != null && !ep) return fail('endpoint-not-loopback')
    if (ep) {
      const body = {...p}
      delete body.endpoint
      const doFetch = ctx.fetchImpl || fetch
      const r = await doFetch(ep.base + '/' + msg.action, {
        method:'POST', headers:{'x-wen': ep.key},
        body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
      })
      if (!r.ok) return fail('desktop-' + r.status)
      return {v:1, id, ok:true, result: await r.json()}
    }
    // Direct route: same WenAsset store/module as server /material-add.
    const root = ctx.root || libraryRoot(ctx.env)
    const materials = ctx.materials || openMaterials(root)
    if (msg.action === 'material-add') {
      if (typeof p.html !== 'string' && typeof p.text !== 'string') return fail('bad-payload')
      const result = materials.addMaterial(p)
      if (p.capture && typeof p.capture === 'object') {
        try { writeSidecar(materials.dir, result.id, p.capture) }
        catch { result.sidecar = false }
      }
      return {v:1, id, ok:true, result}
    }
    if (msg.action === 'material-get') {
      const r = materials.getMaterial(String(p.id ?? ''))
      const capture = readSidecar(materials.dir, r.id)
      return {v:1, id, ok:true, result: capture ? {...r, capture} : r}
    }
    if (msg.action === 'materials') {
      return {v:1, id, ok:true, result: materials.listMaterials(p.tag ? {tag:String(p.tag)} : {})}
    }
    return fail('unknown-action')
  } catch (e) {
    // Surface validation messages (they contain no content), never stack traces.
    return fail(String(e && e.message || e).slice(0,200))
  }
}

// ---- stdio framing (Chrome native messaging: uint32 LE length + UTF-8 JSON) ----
export function encodeFrame(obj){
  const json = Buffer.from(JSON.stringify(obj), 'utf8')
  if (json.length > MAX_OUT) throw Error('response-too-large')
  const head = Buffer.alloc(4)
  head.writeUInt32LE(json.length, 0)
  return Buffer.concat([head, json])
}

export function runStdio({input = process.stdin, output = process.stdout, origin = process.argv[2], ctx = {}, exit = process.exit} = {}){
  if (!originAllowed(origin)) {
    try { output.write(encodeFrame({v:1, id:'', ok:false, error:'origin-not-allowed'})) } catch {}
    exit(1)
    return
  }
  let buf = Buffer.alloc(0)
  let busy = Promise.resolve()
  let failed = false
  input.on('data', chunk => {
    if (failed) return
    buf = Buffer.concat([buf, chunk])
    while (buf.length >= 4) {
      const n = buf.readUInt32LE(0)
      if (n > MAX_IN) {
        failed = true
        try { output.write(encodeFrame({v:1, id:'', ok:false, error:'message-too-large'})) } catch {}
        exit(1)
        return
      }
      if (buf.length < 4 + n) break
      const frame = buf.subarray(4, 4 + n)
      buf = buf.subarray(4 + n)
      // Parse errors are reported inside the serialized queue so responses stay
      // ordered even when a bad frame is followed by good ones.
      busy = busy.then(async () => {
        let resp
        try { resp = await handleMessage(JSON.parse(frame.toString('utf8')), ctx) }
        catch { resp = {v:1, id:'', ok:false, error:'bad-json'} }
        try { output.write(encodeFrame(resp)) }
        catch { try { output.write(encodeFrame({v:1, id: resp.id || '', ok:false, error:'response-too-large'})) } catch {} }
      })
    }
  })
  input.on('end', () => { busy.then(() => exit(0)) })
  input.on('error', () => exit(1))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  runStdio({})
}
