import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as sleep} from 'node:timers/promises'

test('batch limits active reviews, resumes pending work, never retries blocked reviews',{timeout:30000},async t=>{
  const cwd=mkdtempSync(join(tmpdir(),'wc-batch-'))
  const queue=fileURLToPath(new URL('./queue.mjs',import.meta.url))
  const batch=fileURLToPath(new URL('./batch.mjs',import.meta.url))
  const children=[]
  const run=(...args)=>{
    const child=spawn(process.execPath,args,{cwd,stdio:'pipe'})
    children.push(child)
    child.stderr.on('data',s=>process.stderr.write(s))
    return child
  }
  const stop=async c=>{if(c.exitCode===null&&!c.signalCode&&c.kill()) await once(c,'exit')}
  t.after(async()=>{for(const c of children) await stop(c);rmSync(cwd,{recursive:true,force:true,maxRetries:4})})
  const git=(...args)=>execFileSync('git',['-c','user.name=WC','-c','user.email=test@localhost',...args],{cwd,stdio:'pipe'})
  git('init','-b','main')
  mkdirSync(join(cwd,'clients'))
  writeFileSync(join(cwd,'clients','dispatch.mjs'),`
import {readFileSync,appendFileSync} from 'node:fs'
import {setTimeout as sleep} from 'node:timers/promises'
if(process.argv[2]!=='codex') process.exit(3)
const p=readFileSync(0,'utf8')
appendFileSync('events','+'+p+'\\n')
await sleep(650)
appendFileSync('events','-'+p+'\\n')
if(p==='bad')process.exit(1)
console.log(JSON.stringify({session:'fake',answer:p}))
`)
  git('add','.')
  git('commit','-m','fixture')
  const daemon=run(queue,'serve')
  await once(daemon.stdout,'data')
  const prompts=['first','second','bad','last']
  const file=join(cwd,'reviews.json')
  writeFileSync(file,JSON.stringify(prompts))
  const first=run(batch,'enqueue','2',file)
  await once(first.stdout,'data')
  await sleep(100)
  await stop(first)
  const resume=run(batch,'resume')
  assert.equal((await once(resume,'exit'))[0],2)
  const events=readFileSync(join(cwd,'events'),'utf8').trim().split('\n')
  let active=0,peak=0
  for(const e of events){
    active+=e[0]==='+'?1:-1
    peak=Math.max(peak,active)
  }
  assert.equal(active,0)
  assert.equal(peak,2)
  assert.deepEqual(events.filter(e=>e[0]==='+').map(e=>e.slice(1)).sort(),prompts.sort())
  const list=JSON.parse(execFileSync(process.execPath,[queue,'list'],{cwd}))
  assert.deepEqual(list.map(j=>j.state),['ready','ready','blocked','ready'])
  for(const args of [['resume'],['enqueue','5',file]]){
    assert.throws(()=>execFileSync(process.execPath,[batch,...args],{cwd,stdio:'pipe'}))
  }
})
