// Popup controller — all capture is user-initiated (button click → activeTab grant).
// No background service worker, no content scripts, no network except the optional
// user-configured local desktop endpoint (HTTP fallback) or the native host.
const $ = id => document.getElementById(id)
const HOST_NAME = 'com.wencore.capture'
const ADAPTER_FILES = ['chatgpt','gemini','deepseek','kimi','qwen','claude','doubao','generic']
let payload = null
let tabId = null

function setStatus(s){ $('status').textContent = s }
function setLosses(list){
  $('losses').textContent = Array.isArray(list) && list.length ? '保真提示：\n' + list.join('\n') : ''
}
function enableActions(on){
  for (const id of ['copy','word','send','save']) $(id).disabled = !on
}

async function activeTab(){
  const [tab] = await chrome.tabs.query({active:true,currentWindow:true})
  if (!tab || tab.id == null) throw Error('没有可用标签页')
  if (/^(chrome|edge|chrome-extension|devtools|about|view-source):/i.test(tab.url || '')) throw Error('浏览器内部页面不可采集')
  return tab
}

// Inject adapter registry + engine files into the page (isolated world), then run
// the engine by name. No eval anywhere; the injected files are the exact code the
// DOM tests execute. Adapters supply selectors only; conversion lives in engine/.
async function injectAndCapture(mode){
  const tab = await activeTab()
  tabId = tab.id
  await chrome.scripting.executeScript({
    target:{tabId},
    files:[...ADAPTER_FILES.map(f=>'adapters/'+f+'.js'),
      mode === 'message' ? 'engine/message.js' : 'engine/selection.js'],
  })
  const modeArg = mode === 'message' ? 'selection-message' : undefined
  const [{result}] = await chrome.scripting.executeScript({
    target:{tabId},
    func:(engineName, modeArg) => {
      const reg = globalThis.WenAdapters || {}
      const adapter = Object.values(reg).find(a => {
        try { return a.detect(location, document) } catch { return false }
      }) || reg.generic
      const engine = globalThis[engineName]
      return typeof engine === 'function' ? engine(adapter, modeArg) : {error:'engine'}
    },
    args:[mode === 'message' ? 'captureMessage' : 'captureSelection', modeArg],
  })
  if (result && result.error === 'engine') throw Error('采集引擎注入失败')
  return result
}

function accept(result){
  if (!result || result.error) {
    const why = {selection:'请先在页面正文中选中一段内容',size:'内容过大，请缩小选区',
      adapter:'当前页面没有可识别的消息结构',
      'no-message':'当前页面没有可识别的消息，请先选中内容后用「采集选区」',
      empty:'该消息没有可采集的可见内容'}[result && result.error] || '采集失败'
    throw Error(why)
  }
  payload = result
  enableActions(true)
  setLosses(result.losses)
  const o = result.origin || {}
  setStatus('已采集 ' + result.text.length + ' 字符（' + (o.platform || 'generic') +
    (o.messageIndex != null ? ' · 第' + (o.messageIndex+1) + '条消息' : '') + '）。' +
    (result.losses.length ? '有保真提示，见下。' : '三层保真完整。'))
}

$('capture').onclick = async () => {
  try { accept(await injectAndCapture('selection')) }
  catch(e){ enableActions(false); payload=null; setLosses([]); setStatus(String(e.message||e)) }
}
$('message').onclick = async () => {
  try { accept(await injectAndCapture('message')) }
  catch(e){ enableActions(false); payload=null; setLosses([]); setStatus(String(e.message||e)) }
}

// ---- 原样复制：editable html + plain text, clipboard written from the user gesture ----
$('copy').onclick = async () => {
  if (!payload) return
  try {
    const item = new ClipboardItem({
      'text/html': new Blob([payload.html],{type:'text/html'}),
      'text/plain': new Blob([payload.text],{type:'text/plain'}),
    })
    await navigator.clipboard.write([item])
    setStatus('已复制可编辑富文本与纯文本（非截图）。')
  } catch(e){ setStatus('复制失败：'+String(e.message||e)) }
}

// ---- 保存 JSON（WenCapture v1 + v2 metadata layers）----
$('save').onclick = () => {
  if (!payload) return
  const a = $('dl')
  a.href = URL.createObjectURL(new Blob([JSON.stringify(payload)],{type:'application/json'}))
  a.hidden = false
  a.click()
  setStatus('已导出 .wencapture.json（含原始HTML/样式快照/来源）。')
}

// ---- 导出 Word：复用桌面同一出版引擎（vendor/wen-publish.js，esbuild 自 src/publish.ts）----
$('word').onclick = async () => {
  if (!payload) return
  try {
    setStatus('正在生成 Word…')
    await new Promise((res,rej)=>{const s=document.createElement('script');s.src='vendor/wen-publish.js';s.onload=res;s.onerror=()=>rej(Error('出版引擎加载失败'));document.head.append(s)})
    // Sanitize with the same whitelist family as the desktop importer before publication.
    const safe = DOMPurify.sanitize(payload.html,{RETURN_DOM:true,RETURN_DOM_FRAGMENT:true,
      ALLOWED_TAGS:'img p div span strong b em i u s del sub sup br blockquote pre code h1 h2 h3 h4 h5 h6 ul ol li table tbody thead tfoot tr td th hr section article'.split(' '),
      ALLOWED_ATTR:['src','alt','rowspan','colspan','data-latex','start'],ALLOW_DATA_ATTR:false,ADD_URI_SAFE_ATTR:['data-latex']})
    const holder = document.createElement('div')
    holder.append(safe)
    document.body.append(holder)
    let out
    try {
      const title = (payload.origin && payload.origin.title) || '文枢采集'
      out = WenPublish.renderPublication('docx', title, holder)
    } finally { holder.remove() }
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([out.bytes],{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}))
    a.download = ((payload.origin && payload.origin.title) || '文枢采集').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,80)+'.docx'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),60000)
    setLosses([...payload.losses, ...out.losses])
    setStatus('已导出 Word（可编辑文本，非截图）。'+(out.losses.length?'出版提示见下。':''))
  } catch(e){ setStatus('Word 导出失败：'+String(e.message||e)) }
}

// ---- 发送至当前项目 ----
// Route 1: native messaging host (installed per-user, allowlisted extension id).
// Route 2: user-entered desktop loopback endpoint (url#session-key), same /material-add
//          contract as the desktop UI. Key lives in chrome.storage.local only if the
//          user explicitly saves it; never written to disk by the host.
function wenAsset(){
  const o = payload.origin || {}
  return {
    title: (o.title || payload.text.split('\n').find(Boolean) || '文枢采集').slice(0,200),
    source: {platform:o.platform || 'capture', url:o.url || '', at:o.at || new Date().toISOString()},
    html: payload.html, text: payload.text,
    tags: ['捕获', ...(o.platform && o.platform!=='generic' ? [o.platform] : [])],
  }
}
// Full capture/v1 envelope (all fidelity layers) — used by the native-host route,
// which persists it as a sidecar for loss audit / source traceback.
function fullEnvelope(){
  return {v:1, id:'cap-'+Date.now(), action:'material-add',
    payload:{...wenAsset(),
      capture:{version:1, source:payload.source, losses:payload.losses,
        origin:payload.origin || {}, styleMap:payload.styleMap, visual:payload.visual,
        ...(payload.rawHtml != null ? {rawHtml:payload.rawHtml} : {})}}}
}

async function sendNative(){
  return new Promise((res,rej)=>{
    let port
    try { port = chrome.runtime.connectNative(HOST_NAME) }
    catch(e){ return rej(Error('未安装 native host：'+String(e.message||e))) }
    const timer = setTimeout(()=>{try{port.disconnect()}catch{};rej(Error('native host 超时'))},15000)
    port.onMessage.addListener(msg=>{
      clearTimeout(timer)
      try{port.disconnect()}catch{}
      if (msg && msg.ok) res(msg.result)
      else rej(Error(msg && msg.error || 'native host 拒绝'))
    })
    port.onDisconnect.addListener(()=>{
      clearTimeout(timer)
      rej(Error(chrome.runtime.lastError ? chrome.runtime.lastError.message : 'native host 断开'))
    })
    port.postMessage(fullEnvelope())
  })
}

async function sendHttp(conn){
  const u = new URL(conn)
  if (u.protocol!=='http:' || !['127.0.0.1','localhost','[::1]'].includes(u.hostname)) throw Error('桌面连接必须是本机回环地址')
  const key = u.hash.slice(1)
  if (!key) throw Error('桌面连接缺少 #会话码')
  const base = u.origin
  const r = await fetch(base+'/material-add',{method:'POST',headers:{'x-wen':key},
    body:JSON.stringify(wenAsset()),signal:AbortSignal.timeout(15000)})
  if (!r.ok) throw Error('桌面拒绝（'+r.status+'）：'+(await r.text()).slice(0,200))
  return r.json()
}

$('send').onclick = async () => {
  if (!payload) return
  setStatus('正在发送…')
  const conn = $('conn').value.trim()
  try {
    let result
    if (conn) result = await sendHttp(conn)
    else result = await sendNative()
    setStatus(result && result.dedup ? '已发送：素材已存在（内容去重）。' : '已发送至文枢素材库。')
  } catch(e){
    setStatus('发送失败：'+String(e.message||e)+'。可先「保存 JSON」再在文枢中导入。')
  }
}

// Restore saved desktop connection (user-entered, local only).
chrome.storage?.local?.get?.(['wenConn'],r=>{ if (r && r.wenConn) $('conn').value = r.wenConn })
$('conn').addEventListener('change',()=>{
  const v = $('conn').value.trim()
  if (v) chrome.storage?.local?.set?.({wenConn:v})
  else chrome.storage?.local?.remove?.('wenConn')
})