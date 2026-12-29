import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {execFileSync} from 'node:child_process'
import {readFileSync,watch,writeFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'

const [op,width,file,...extra]=process.argv.slice(2)
assert.ok((op==='resume' && !width) || (op==='enqueue' && /^[1-4]$/.test(width) && file && !extra.length),
  'Usage: batch.mjs enqueue <1..4> reviews.json | resume')
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim()
const dir=join(git('rev-parse','--absolute-git-dir'),'wencore')
if(existsSync(join(git('rev-parse','--show-toplevel'),'.no-codex'))) throw Error('Codex reviews are disabled for this project (.no-codex).')
const path=join(dir,'queue.sqlite')
assert.ok(existsSync(path),'Start queue.mjs serve first')
const db=new DatabaseSync(path,{timeout:5000})
db.exec(`CREATE TABLE IF NOT EXISTS review_batches(
 id INTEGER PRIMARY KEY, width INTEGER, base TEXT, finished INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS one_live_batch ON review_batches(finished) WHERE finished=0;
CREATE TABLE IF NOT EXISTS review_tasks(
 id INTEGER PRIMARY KEY, batch INTEGER, prompt TEXT, job INTEGER UNIQUE
)`)
if(op==='enqueue'){
  const prompts=JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''))
  assert.ok(Array.isArray(prompts)&&prompts.length>0&&prompts.length<=32)
  assert.ok(prompts.every(p=>typeof p==='string' && p.trim() && p.length<=4096 && !p.includes('\0')))
  assert.equal(new Set(prompts.map(p=>p.trim())).size,prompts.length,'Duplicate prompt')
  const base=git('rev-parse','HEAD')
  db.exec('BEGIN IMMEDIATE')
  const id=db.prepare('INSERT INTO review_batches(width,base) VALUES(?,?)').run(Number(width),base).lastInsertRowid
  const add=db.prepare('INSERT INTO review_tasks(batch,prompt) VALUES(?,?)')
  for(const p of prompts) add.run(id,p)
  db.exec('COMMIT')
}
const batch=db.prepare('SELECT * FROM review_batches WHERE finished=0').get()
assert.ok(batch,'No unfinished batch')
const items=()=>db.prepare(`SELECT t.id,t.job,t.prompt,j.state,
  (SELECT id FROM messages WHERE job=t.job ORDER BY id LIMIT 1) AS sent,
  (SELECT answer IS NOT NULL FROM messages WHERE job=t.job ORDER BY id LIMIT 1) AS answered
  FROM review_tasks t LEFT JOIN jobs j ON t.job=j.id WHERE t.batch=? ORDER BY t.id`).all(batch.id)
const wake=()=>writeFileSync(join(dir,'wake'),String(Date.now()))
let scheduled=false
function update(){
  scheduled=false
  db.exec('BEGIN IMMEDIATE')
  const rows=items()
  const sending=db.prepare("SELECT count(*) AS n FROM jobs WHERE state IN ('sending','authorized')").get().n
  let free=Math.max(0,batch.width-sending)
  let pending=rows.filter(r=>['queued','preparing'].includes(r.state)).length
  let changed=false
  for(const r of rows){
    if(!free) break
    if(r.state==='ready' && !r.sent){
      db.prepare("UPDATE jobs SET state='authorized',updated=CURRENT_TIMESTAMP WHERE id=?").run(r.job)
      db.prepare('INSERT INTO messages(job,prompt) VALUES(?,?)').run(r.job,r.prompt)
      changed=true
      free--
    }
  }
  for(const r of rows){
    if(pending>=free) break
    if(r.job===null){
      const job=db.prepare("INSERT INTO jobs(worker,task,base) VALUES('codex',?,?)").run(r.prompt,batch.base).lastInsertRowid
      db.prepare('UPDATE review_tasks SET job=? WHERE id=?').run(job,r.id)
      changed=true
      pending++
    }
  }
  const done=rows.every(r=>r.state==='blocked'||(r.state==='ready'&&r.sent))
  if(done) db.prepare('UPDATE review_batches SET finished=1 WHERE id=?').run(batch.id)
  db.exec('COMMIT')
  if(changed) wake()
  if(done){
    watcher.close()
    const report=rows.map(r=>({job:r.job,status:r.state==='ready'&&r.answered?'answered':'blocked'}))
    console.log(JSON.stringify({batch:batch.id,report}))
    if(report.some(r=>r.status==='blocked')) process.exitCode=2
  }
}
const watcher=watch(dir,(_,file)=>{
  if(!scheduled && (!file||file.startsWith('queue.sqlite'))){
    scheduled=true
    setImmediate(update)
  }
})
console.log(JSON.stringify({batch:batch.id,width:batch.width,base:batch.base}))
wake()
update()
