import {spawnSync} from 'node:child_process'
import {readFileSync,realpathSync,readdirSync,existsSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'

const sessionId = /^session-[a-f0-9-]{36}$/i
export function decode(status, stdout, expected) {
  if (status !== 0) throw Error('DSH exited unsuccessfully')
  const events = stdout.trim().split(/\r?\n/).map(line=>JSON.parse(line))
  const first = events[0], end = events.at(-1)
  if (first.type !== 'session' || end.type !== 'final' || end.reason?.kind !== 'completed'
    || !sessionId.test(first.sessionId) || first.sessionId !== end.sessionId
    || (expected && expected !== end.sessionId) || typeof end.text !== 'string' || !end.text.trim())
    throw Error('Missing completed DSH result for session')
  return {session:end.sessionId, answer:end.text}
}

const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
export function decodeCodex(status,stdout,expected){
  const events=stdout.trim().split(/\r?\n/).map(line=>JSON.parse(line))
  const session=events.find(e=>e.type==='thread.started')?.thread_id
  const answer=events.filter(e=>e.type==='item.completed'&&e.item?.type==='agent_message').at(-1)?.item.text
  if(status!==0||!uuid.test(session)||(expected&&session!==expected)||!answer?.trim()||events.at(-1)?.type!=='turn.completed')throw Error('Incomplete turn')
  return {session,answer}
}
export function decodeWorkBuddy(status,stdout,expected){
  const events=JSON.parse(stdout)
  const end=events.filter(e=>e.type==='result').at(-1)
  if(status!==0||!Array.isArray(events)||!end||end.subtype!=='success'||end.is_error||typeof end.result!=='string'||!end.result.trim()||!uuid.test(end.session_id)||(expected&&expected!==end.session_id))throw Error('Incomplete WorkBuddy turn')
  return {session:end.session_id,answer:end.result}
}
function workbuddyCli(){
  const base=join(process.env.LOCALAPPDATA,'Programs','WorkBuddy','versions')
  const ver=readdirSync(base).filter(v=>/^\d+\.\d+\.\d+$/.test(v)).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})).at(-1)
  if(!ver)throw Error('WorkBuddy not installed')
  const nbase=join(process.env.USERPROFILE,'.workbuddy','binaries','node','versions')
  const nver=readdirSync(nbase).filter(v=>/^\d+\.\d+\.\d+/.test(v)).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})).at(-1)
  if(!nver)throw Error('WorkBuddy node runtime not installed')
  return {
    node:join(nbase,nver,'node.exe'),
    bin:join(base,ver,'resources','app.asar.unpacked','cli','bin','codebuddy')
  }
}
function main([provider,directory,session,...extra]) {
  if(!['codex','deepseek','workbuddy'].includes(provider) || extra.length || (session && !(provider==='deepseek'?sessionId:uuid).test(session)))
    throw Error('Unsupported worker or invalid session')
  const root = dirname(dirname(fileURLToPath(import.meta.url)))
  if(provider==='codex' && existsSync(join(root,'.no-codex'))) throw Error('Codex disabled for this project (.no-codex)')
  const cwd = realpathSync(directory)
  if(dirname(cwd)!==realpathSync(join(root,'.git','wencore')) || !/^job-\d+$/.test(cwd.slice(dirname(cwd).length+1)))
    throw Error('Expected a local queue worktree')
  const prompt = readFileSync(0,'utf8')
  if(!prompt.trim() || Buffer.byteLength(prompt)>65536) throw Error('Invalid task')
  if(provider==='workbuddy'){
    const {node,bin}=workbuddyCli()
    const proxy=process.env.HTTPS_PROXY||'http://127.0.0.1:7890'
    const r=spawnSync(node,[bin,'-p','--output-format','json','--model','custom-local:qwen/qwen4-max',
      '--tools','Read,Glob,Grep','--max-turns','12'],
      {cwd,input:prompt,encoding:'utf8',windowsHide:true,timeout:900000,maxBuffer:16*1024*1024,
       env:{...process.env,CODEBUDDY_FORCE_LITE_WB_BUNDLE:'1',HTTP_PROXY:proxy,HTTPS_PROXY:proxy}})
    console.log(JSON.stringify(decodeWorkBuddy(r.status,r.stdout,session)))
    return
  }
  if(provider==='codex'){
    const auth=spawnSync('codex.exe',['login','status'],{cwd,encoding:'utf8',windowsHide:true,timeout:15000})
    if(auth.status!==0||!/(logged in using ChatGPT)/i.test(auth.stdout+auth.stderr))throw Error('ChatGPT login required')
    const args=['exec','--sandbox','read-only','--ignore-user-config','--json']
    if(session)args.push('resume',session)
    const r=spawnSync('codex.exe',[...args,'-'],{cwd,input:prompt,encoding:'utf8',windowsHide:true,timeout:480000,maxBuffer:4194304})
    console.log(JSON.stringify(decodeCodex(r.status,r.stdout,session)))
    return
  }
  if(process.env.WENCORE_DSH_QUOTA_CONFIRMED !== '1') throw Error('Quota unverified. No task sent.')
  const home = join(process.env.LOCALAPPDATA,'Programs','DeepSeek Harness')
  const cli = join(home,'resources','app.asar','dsh','node_modules','@deepseek-ai','dsh-desktop-host','lib','cli.js')
  const args = ['--expose-internals',cli,'headless','--json','--permission-mode','read-only','--approval-policy','never']
  if(session) args.push('--session-id',session)
  const result = spawnSync(join(home,'DeepSeek Harness.exe'),[...args,'-'],{cwd,
    input:prompt,encoding:'utf8',windowsHide:true,timeout:510000,maxBuffer:8*1024*1024,
    env:{...process.env,ELECTRON_RUN_AS_NODE:'1'}})
  console.log(JSON.stringify(decode(result.status,result.stdout,session)))
}
if(process.argv[1] && realpathSync(process.argv[1])===fileURLToPath(import.meta.url)){
  try{main(process.argv.slice(2))}catch{console.error('DSH dispatch unavailable, unconfirmed or incomplete. Check quota, worktree and session before retry.');process.exitCode=1}
}
