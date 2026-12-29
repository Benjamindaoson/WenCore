import {test} from 'node:test'
import assert from 'node:assert/strict'
import {decode} from './dispatch.mjs'
const sessionId='session-12345678-1234-5678-1234-123456789abc'
const stream = [{type:'session',sessionId},{type:'thinking',text:'private'},{type:'final',sessionId,reason:{kind:'completed'},text:'hello'}].map(e=>JSON.stringify(e)).join('\n')
test('DSH completed session returns only final answer',()=>assert.deepEqual(decode(0,stream,sessionId),{session:sessionId,answer:'hello'}))
test('DSH rejects errors, truncation and session mixups',()=>{
  assert.throws(()=>decode(1,stream))
  assert.throws(()=>decode(0,stream.replace('completed','error')))
  assert.throws(()=>decode(0,stream.slice(0,-1)))
  assert.throws(()=>decode(0,stream,sessionId+'1'))
})
