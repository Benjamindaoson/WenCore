import test from 'node:test'
import assert from 'node:assert/strict'
import {parseCFHTML,decodeWindowsPaste} from './cfhtml.mjs'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,rmSync,existsSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
const prefix = '<body>汉🙂<!--StartFragment-->'
const fragment = '<b>中📖</b>'
const suffix = '<!--EndFragment--></body>'
function header(hs, he, start, end) {
  return ['Version:1.0','StartHTML:'+hs,'EndHTML:'+he,'StartFragment:'+String(start).padStart(10,'0'),'EndFragment:'+String(end).padStart(10,'0'),''].join('\r\n')
}
const hs = header(99,200,0,0).length
const start = hs + Buffer.byteLength(prefix)
const end = start + Buffer.byteLength(fragment)
const he = end + suffix.length
const fixture = (s=start,e=end) => Buffer.from(header(hs,he,s,e)+prefix+fragment+suffix+'\0')
const csc=process.env.SystemRoot+'/Microsoft.NET/Framework64/v4.0.30319/csc.exe'
test('C# to Node binary framing using synthetic data only',{skip:!existsSync(csc)},()=>{
  const dir=mkdtempSync(join(tmpdir(),'wen-frame-'))
  try {
    const source=fileURLToPath(new URL('./WenPaste.cs',import.meta.url))
    writeFileSync(join(dir,'Fixture.cs'),'class Fixture { public static void Main(){ WenPaste.Write(System.Convert.FromBase64String("'+fixture().toString('base64')+'"),new byte[] {135,101,0,0,0,216}); }}')
    execFileSync(csc,['/nologo','/main:Fixture','/out:Fixture.exe',source,'Fixture.cs'],{cwd:dir,windowsHide:true})
    const bytes=execFileSync(join(dir,'Fixture.exe'),[],{windowsHide:true})
    const result=decodeWindowsPaste(bytes)
    assert.equal(result.html,fragment)
    assert.equal(result.text,'文')
    assert.throws(()=>decodeWindowsPaste(bytes.subarray(0,-1)))
  } finally {
    rmSync(dir,{recursive:true,force:true})
  }
})
test('CF_HTML Chinese and supplementary bytes',()=>{
  assert.equal(parseCFHTML(fixture()).html,fragment)
  assert.equal(parseCFHTML(fixture(),'test').text,'test')
})
test('CF_HTML bare fragment',()=>{
  const n=header(-1,-1,0,0).length
  assert.equal(parseCFHTML(Buffer.from(header(-1,-1,n,n+3)+'文')).html,'文')
})
test('CF_HTML fails closed on malformed offset, encoding or length',()=>{
  for (const bytes of [fixture(0),fixture(start+4),fixture(end,start),fixture(start,he+1),fixture().subarray(0,end),Buffer.alloc(8388609)]) {
    assert.throws(()=>parseCFHTML(bytes))
  }
})
