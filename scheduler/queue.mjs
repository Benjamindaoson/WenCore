import { DatabaseSync } from 'node:sqlite'
import { execFileSync } from 'node:child_process'
import { watch, mkdirSync, existsSync, writeFileSync, globSync } from 'node:fs'
import { createServer } from 'node:net'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import assert from 'node:assert/strict'

function git(cwd, ...args) {
  return execFileSync('git', args, {cwd, encoding:'utf8', stdio:'pipe'}).trim()
}
const root = git(process.cwd(), 'rev-parse','--show-toplevel')
const dir = join(git(root,'rev-parse','--absolute-git-dir'), 'wencore')
mkdirSync(dir,{recursive:true})
const noCodex = existsSync(join(root,'.no-codex'))
const db = new DatabaseSync(join(dir,'queue.sqlite'),{timeout:5000})
db.exec(`CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY, worker TEXT, task TEXT, state TEXT DEFAULT 'queued',
  base TEXT, sha TEXT, detail TEXT DEFAULT '', updated TEXT DEFAULT CURRENT_TIMESTAMP
)`)
const tree = id => join(dir,'job-'+id)
const head = cwd => git(cwd,'rev-parse','HEAD')
const lookup = id => db.prepare('SELECT * FROM jobs WHERE id=?').get(id)
db.exec(`CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY, job INTEGER, prompt TEXT, session TEXT, answer TEXT,
  created TEXT DEFAULT CURRENT_TIMESTAMP
)`)
const latest = id => db.prepare('SELECT * FROM messages WHERE job=? ORDER BY id DESC LIMIT 1').get(id)
async function dispatch(job) {
  if (job.worker==='codex' && noCodex) return move(job,'blocked','Codex disabled for this project (.no-codex).')
  const msg = latest(job.id)
  try {
    const adapter = join(root,'clients','dispatch.mjs')
    assert.ok(existsSync(adapter),'Missing clients/dispatch.mjs')
    const {execFile} = await import('node:child_process')
    const raw = await new Promise((resolve,reject)=>{
      const args = [adapter,job.worker,tree(job.id)]
      if (msg.session) args.push(msg.session)
      const child = execFile(process.execPath,args,{cwd:root,windowsHide:true,timeout:600000,maxBuffer:4194304},
        (err,out)=>err ? reject(Error('Adapter failed or timed out. Inspect provider session before retry.')) : resolve(out))
      child.stdin.on('error',()=>{})
      child.stdin.end(msg.prompt)
    })
    const {session,answer} = JSON.parse(raw)
    if (!session || !answer) throw Error('Missing adapter fields')
    db.prepare('UPDATE messages SET session=?,answer=? WHERE id=?').run(session,answer,msg.id)
    move(job,'ready','reply stored')
  } catch {
    move(job,'blocked','Dispatch not confirmed. Inspect provider session before retry.')
  }
}
function move(job,state,detail='',sha=job.sha) {
  const result = db.prepare(`UPDATE jobs SET state=?, detail=?, sha=?, updated=CURRENT_TIMESTAMP
    WHERE id=? AND state=? AND sha IS ?`).run(state,detail,sha,job.id,job.state,job.sha)
  assert.equal(result.changes,1,'Conflict, refresh list')
}
function verify(job,sha) {
  const cwd = tree(job.id)
  assert.match(sha,/^[a-f0-9]{40}$/)
  assert.notEqual(job.base,sha)
  assert.equal(head(cwd),sha)
  assert.equal(git(cwd,'branch','--show-current'),'wc/job-'+job.id)
  assert.equal(git(cwd,'status','--porcelain'),'')
  git(cwd,'merge-base','--is-ancestor',job.base,sha)
  git(cwd,'diff','--check',job.base,sha)
}
function bench(cwd) {
  const tests = globSync('bench/*.test.mjs',{cwd})
  assert.ok(tests.length,'No bench tests')
  const env = {...process.env}
  delete env.NODE_TEST_CONTEXT // The queue may itself be under node --test.
  execFileSync(process.execPath,['--test',...tests],{cwd,env,timeout:120000,stdio:'pipe'})
  assert.equal(git(cwd,'status','--porcelain'),'')
  return tests.length+' bench files passed'
}
function processJob(job) {
  const cwd = tree(job.id)
  if (job.state === 'integrating') {
    assert.equal(git(root,'branch','--show-current'),'main')
    assert.equal(git(root,'status','--porcelain'),'')
    if (head(root) !== job.sha) {
      assert.equal(head(root),job.base,'Main diverged')
      verify(job,job.sha)
      bench(cwd)
      verify(job,job.sha)
      assert.equal(git(root,'branch','--show-current'),'main')
      assert.equal(head(root),job.base)
      assert.equal(git(root,'status','--porcelain'),'')
      git(root,'merge','--ff-only',job.sha)
    }
    move(job,'merged')
    return
  }
  if (!existsSync(cwd)) {
    const branch = 'wc/job-'+job.id
    if (git(root,'branch','--list',branch)) git(root,'worktree','add',cwd,branch)
    else git(root,'worktree','add','-b',branch,cwd,job.base)
  }
  assert.equal(git(cwd,'branch','--show-current'),'wc/job-'+job.id)
  assert.equal(head(cwd),job.base)
  if (job.worker === 'check') move(job,'checked',bench(cwd))
  else move(job,'ready')
}
function drain() {
  for (;;) {
    const job = db.prepare("SELECT * FROM jobs WHERE state IN ('queued','preparing','approved','integrating','authorized') ORDER BY id LIMIT 1").get()
    if (!job) return
    if (job.state === 'authorized') {
      move(job,'sending')
      job.state='sending'
      void dispatch(job)
      continue
    }
    if (['queued','approved'].includes(job.state)) {
      const next = job.state === 'queued' ? 'preparing' : 'integrating'
      move(job,next)
      job.state=next
    }
    try { processJob(job) }
    catch (err) { move(job,'blocked',err.message.slice(0,360)) }
  }
}
const [cmd,a,b,...rest] = process.argv.slice(2)
if (cmd === 'serve') {
  const key = createHash('sha256').update(dir).digest('hex').slice(0,24)
  const lock = process.platform === 'win32' ? '\\\\.\\pipe\\wc-'+key : join(dir,'lock.sock')
  createServer(s => s.destroy()).listen(lock,()=>{
    db.exec("UPDATE jobs SET state='blocked',detail='Interrupted dispatch. Check provider before retry.' WHERE state='sending'")
    watch(dir,(_,file)=>{ if (!file || file==='wake') drain() })
    drain()
    console.log('ready',process.pid)
  })
} else if (cmd === 'reply') {
  console.log(JSON.stringify(latest(Number(a))??null))
} else if (cmd === 'list') {
  console.log(JSON.stringify(db.prepare('SELECT * FROM jobs ORDER BY id').all().map(j=>({...j,path:tree(j.id)}))))
} else {
  if (cmd === 'add') {
    assert.ok(['codex','deepseek','workbuddy','check'].includes(a))
    if (a==='codex' && noCodex) throw Error('Codex dispatch is disabled for this project (.no-codex).')
    const task = [b,...rest].join(' ').trim()
    assert.ok(task.length && task.length <= 4096)
    console.log(db.prepare('INSERT INTO jobs(worker,task,base) VALUES(?,?,?)').run(a,task,head(root)).lastInsertRowid)
  } else {
    const job = lookup(Number(a))
    if (cmd==='send' && job?.state==='ready' && ['deepseek','codex','workbuddy'].includes(job.worker)) {
      if (job.worker==='codex' && noCodex) throw Error('Codex dispatch is disabled for this project (.no-codex).')
      db.exec('BEGIN IMMEDIATE')
      move(job,'authorized')
      db.prepare('INSERT INTO messages(job,prompt,session) VALUES(?,?,?)')
        .run(job.id,b?[b,...rest].join(' '):job.task,latest(job.id)?.session??null)
      db.exec('COMMIT')
    } else if (cmd==='submit' && job?.state==='ready') {
      verify(job,b)
      move(job,'review','',b)
    } else if (cmd==='approve' && job?.state==='review' && job.sha===b) {
      verify(job,b)
      move(job,'approved')
    } else if (cmd==='feedback' && job?.state==='review' && b) {
      move(job,'ready',[b,...rest].join(' '),null)
    } else throw Error('Invalid operation, task state or commit')
  }
  writeFileSync(join(dir,'wake'),String(Date.now()))
}
