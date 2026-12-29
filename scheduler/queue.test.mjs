import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawn,execFileSync} from 'node:child_process'
import {setTimeout as sleep} from 'node:timers/promises'
import {once} from 'node:events'

test('drain, restart, review, feedback and automatic gated merge',async t=>{
  const cwd=mkdtempSync(join(tmpdir(),'wc-queue-'))
  const script=fileURLToPath(new URL('./queue.mjs',import.meta.url))
  const cli=(...args)=>execFileSync(process.execPath,[script,...args],{cwd,encoding:'utf8',stdio:'pipe'}).trim()
  const git=(dir,...args)=>execFileSync('git',['-c','user.name=WC','-c','user.email=test@localhost',...args],{cwd:dir,encoding:'utf8',stdio:'pipe'}).trim()
  const start=()=>spawn(process.execPath,[script,'serve'],{cwd,stdio:'pipe'})
  let daemon
  const stop=async()=>{ if (daemon?.exitCode===null && daemon.kill()) await once(daemon,'exit') }
  t.after(async()=>{ await stop(); rmSync(cwd,{recursive:true,force:true,maxRetries:4}) })
  const wait=async(id,state)=>{
    let job
    for(let i=0;i<40;i++) {
      job=JSON.parse(cli('list'))[id-1]
      if(job.state===state) return job
      if(job.state==='blocked') break
      await sleep(60)
    }
    assert.fail(JSON.stringify(job))
  }
  git(cwd,'init','-b','main')
  mkdirSync(join(cwd,'bench'))
  mkdirSync(join(cwd,'clients'))
  writeFileSync(join(cwd,'clients','dispatch.mjs'),`import {readFileSync} from 'node:fs'
console.log(JSON.stringify({session:process.argv[4] || "localfixture",answer:(process.argv[4] || "")+readFileSync(0,"utf8")}))\n`)
  writeFileSync(join(cwd,'bench','probe.test.mjs'),'import "node:test"\n')
  git(cwd,'add','.')
  git(cwd,'commit','-m','base')
  cli('add','check','initial')
  cli('add','codex','edit')
  daemon=start()
  await wait(1,'checked')
  const {path}=await wait(2,'ready')
  const duplicate=start()
  assert.notEqual((await once(duplicate,'exit'))[0],0)
  cli('add','check','live')
  await wait(3,'checked')
  await stop()
  writeFileSync(join(path,'note.txt'),'hello\n')
  git(path,'add','note.txt')
  git(path,'commit','-m','candidate')
  const sha=git(path,'rev-parse','HEAD')
  cli('submit','2',sha)
  assert.throws(()=>cli('approve','2','bad'))
  cli('feedback','2','recheck')
  assert.equal((await wait(2,'ready')).detail,'recheck')
  cli('submit','2',sha)
  cli('approve','2',sha)
  assert.notEqual(git(cwd,'rev-parse','HEAD'),sha)
  daemon=start()
  await wait(2,'merged')
  assert.equal(git(cwd,'rev-parse','HEAD'),sha)
  cli('add','deepseek','first')
  await wait(4,'ready')
  cli('send','4')
  await wait(4,'ready')
  assert.equal(JSON.parse(cli('reply','4')).answer,'first')
  cli('send','4','second')
  await wait(4,'ready')
  assert.equal(JSON.parse(cli('reply','4')).answer,'localfixturesecond')
  const marker=join(cwd,'.git','attempt')
  writeFileSync(join(cwd,'bench','interrupt.test.mjs'),`
import {existsSync,writeFileSync} from 'node:fs'
const marker=${JSON.stringify(marker)}
if (!existsSync(marker)) {
  writeFileSync(marker,'started')
  await new Promise(resolve=>setTimeout(resolve,1400))
}
`)
  git(cwd,'add','bench')
  git(cwd,'commit','-m','slow test')
  cli('add','check','interrupt')
  for (let i=0;i<100 && !existsSync(marker);i++) await sleep(60)
  assert.ok(existsSync(marker))
  await stop()
  await wait(5,'preparing')
  daemon=start()
  await wait(5,'checked')
  await sleep(1500)
})
